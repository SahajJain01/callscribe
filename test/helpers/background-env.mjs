// Runs the real src/background/index.js in Node against a fake chrome.* and an in-memory
// copy of src/shared/db.js (fake-db.mjs). A module hook, registered when this file is
// imported (no node flags), gives each loaded worker its own module instance, its own fake db
// and its own chrome, so loadBackground() calls never share state.
//
//   const bg = await loadBackground({ tabs, settings })
//   await bg.send(msg, bg.fromTab(5))     // a content script message; resolves to the reply
//   await bg.sweep()                       // one full sweep, settled
//   bg.log.badge / bg.log.downloads / bg.log.canceled   // what the worker did
//   bg.db.store.sessions                   // the rows
//   bg.alarms                              // the fake's alarms by name (a Map)
//
// opts.tabs: Map tabId -> () => tab-status reply (a tab missing from it doesn't exist).
// opts.settings: stored settings. opts.offscreen(msg, { store, db }), opts.beforeDownload(o),
// opts.finishDownload(item, done(state, error)): override the fake offscreen document and
// downloads (by default every download completes 5 ms after it starts). The offscreen hook gets
// this worker's db (and its store), e.g. to see which chunks an export reads.
import { registerHooks } from "node:module"
import { readFileSync } from "node:fs"

const ROOT = new URL("../../", import.meta.url)
const WORKER = new URL("src/background/index.js", ROOT).href
const FAKE_DB = new URL("./fake-db.mjs", import.meta.url).href
// The worker's own ES modules: loaded as modules outright (no "type" guess, no warning).
const WORKER_MODULES = new Set([WORKER, new URL("src/shared/format.js", ROOT).href, new URL("src/shared/lifecycle.js", ROOT).href])
const instances = new Map() // instance key -> { chrome }
const KEY = "__callscribeBackground"
globalThis[KEY] = instances

const instanceOf = (url) => (url && url.startsWith(WORKER + "?") ? new URL(url).searchParams.get("instance") : null)

registerHooks({
  resolve(specifier, context, next) {
    const inst = instanceOf(context.parentURL)
    if (inst !== null && specifier === "../shared/db.js") return { url: `${FAKE_DB}?instance=${inst}`, format: "module", shortCircuit: true }
    return next(specifier, context)
  },
  load(url, context, next) {
    const inst = instanceOf(url)
    if (inst !== null) {
      // The worker reads the global `chrome`; this instance's is bound in front of line 1 (line numbers stay).
      const source = `const chrome = globalThis.${KEY}.get(${JSON.stringify(inst)}).chrome; ` + readFileSync(new URL(WORKER), "utf8")
      return { format: "module", source, shortCircuit: true }
    }
    if (WORKER_MODULES.has(url)) return next(url, { ...context, format: "module" })
    return next(url, context)
  },
})

let nextInstance = 1

export async function loadBackground(opts = {}) {
  const listeners = { message: [], installed: [], startup: [], alarm: [], removed: [], dlChanged: [] }
  const ev = (k) => ({
    addListener: (f) => listeners[k].push(f),
    removeListener: (f) => { const i = listeners[k].indexOf(f); if (i >= 0) listeners[k].splice(i, 1) },
  })
  const log = { badge: [], downloads: [], offscreen: [], canceled: [] }
  const downloads = new Map()
  let nextDl = 1
  const alarms = new Map()
  const tabs = opts.tabs || new Map()
  const settings = { settings: { autoDownload: true, folder: "CallScribe", ...(opts.settings || {}) } }
  const EXT = "extid"
  const chrome = {
    runtime: {
      id: EXT,
      getURL: (p) => `chrome-extension://${EXT}/${p}`,
      onMessage: ev("message"), onInstalled: ev("installed"), onStartup: ev("startup"),
      async sendMessage(msg) {
        log.offscreen.push(msg)
        if (msg.target !== "offscreen") return undefined
        if (opts.offscreen) return opts.offscreen(msg, { store: db.store, db })
        return { url: "blob:x/" + msg.id, mime: "audio/webm" }
      },
    },
    storage: { local: { async get() { return structuredClone(settings) }, async set(v) { Object.assign(settings, v) } } },
    alarms: {
      async get(n) { return alarms.get(n) },
      async create(n, o) { alarms.set(n, { name: n, scheduledTime: o.when || Date.now() + 60000, ...o }) },
      onAlarm: ev("alarm"),
    },
    downloads: {
      async download(o) {
        if (opts.beforeDownload) await opts.beforeDownload(o)
        const id = nextDl++
        const item = { id, filename: "/home/u/Downloads/" + o.filename, url: o.url, state: "in_progress", startTime: new Date().toISOString(), byExtensionId: EXT }
        downloads.set(id, item)
        log.downloads.push({ id, filename: o.filename, url: o.url, at: Date.now() })
        const fin = opts.finishDownload || ((it, done) => setTimeout(() => done("complete"), 5))
        fin(item, (state, error) => {
          if (item.state !== "in_progress") return // canceled meanwhile: Chrome reports nothing more
          item.state = state
          if (error) item.error = error
          for (const f of [...listeners.dlChanged]) f({ id, state: { current: state } })
        })
        return id
      },
      async search(q) {
        if (q.id != null) return downloads.has(q.id) ? [structuredClone(downloads.get(q.id))] : []
        return [...downloads.values()].filter((d) => (q.query || []).every((t) => d.filename.includes(t))).map((d) => structuredClone(d))
      },
      // Chrome's cancel: an in-progress download becomes interrupted (USER_CANCELED) and says so;
      // a finished one is left as it is.
      async cancel(id) {
        log.canceled.push(id)
        const item = downloads.get(id)
        if (!item || item.state !== "in_progress") return
        item.state = "interrupted"
        item.error = "USER_CANCELED"
        for (const f of [...listeners.dlChanged]) f({ id, state: { current: "interrupted" }, error: { current: "USER_CANCELED" } })
      },
      onChanged: ev("dlChanged"),
    },
    tabs: {
      onRemoved: ev("removed"),
      async sendMessage(tabId) { const f = tabs.get(tabId); if (!f) throw new Error("Could not establish connection. Receiving end does not exist."); return f() },
      async get(tabId) { if (!tabs.has(tabId)) throw new Error("No tab with id: " + tabId); return { id: tabId } },
    },
    action: {
      async setBadgeText(o) { log.badge.push({ ...o, at: Date.now() }) },
      async setBadgeBackgroundColor() {},
    },
    offscreen: { async hasDocument() { return true }, async createDocument() {} },
  }
  const instance = String(nextInstance++)
  instances.set(instance, { chrome })
  const db = await import(`${FAKE_DB}?instance=${instance}`)
  await import(`${WORKER}?instance=${instance}`)

  const send = (msg, sender) => new Promise((resolve) => {
    const r = listeners.message[0](msg, sender, resolve)
    if (r !== true) resolve(undefined)
  })
  const fromTab = (tabId, url = "https://meet.google.com/abc-defg-hij") => ({ id: EXT, tab: { id: tabId }, url })
  const popup = { id: EXT, url: `chrome-extension://${EXT}/src/popup/popup.html` }
  const fireAlarm = (name) => { for (const f of listeners.alarm) f({ name }) }
  // The startup listener is the worker's sweep(): awaiting it waits for the whole sweep.
  const sweep = () => Promise.all(listeners.startup.map((f) => f()))
  const badgeTexts = (tabId) => log.badge.filter((b) => b.tabId === tabId).map((b) => b.text)
  return { chrome, listeners, log, db, store: db.store, downloads, send, sweep, fromTab, popup, fireAlarm, tabs, settings, badgeTexts, alarms }
}
