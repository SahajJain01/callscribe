// Runs the real src/offscreen/offscreen.js in Node against a fake chrome.runtime and an in-memory
// copy of src/shared/db.js (fake-db.mjs), the way background-env.mjs runs the worker: a module
// hook gives each loaded document its own module instance, its own fake db and its own chrome.
//
//   const off = await loadOffscreen()
//   await off.putChunk(id, 0, [1, 2])                                      // a chunk row
//   await off.send({ target: "offscreen", type: "make-url", id }, off.worker)
//     // -> { replied: true, value } when the listener replied, { replied: false } when it
//     //    returned without keeping the channel open
//
// Senders: off.worker (the service worker), off.tab (a content script), off.stranger (another
// extension). Blobs and blob URLs are Node's own (Blob, URL.createObjectURL).
import { registerHooks } from "node:module"
import { readFileSync } from "node:fs"

const ROOT = new URL("../../", import.meta.url)
const DOC = new URL("src/offscreen/offscreen.js", ROOT).href
const FAKE_DB = new URL("./fake-db.mjs", import.meta.url).href
const instances = new Map() // instance key -> { chrome }
const KEY = "__callscribeOffscreen"
globalThis[KEY] = instances

const instanceOf = (url) => (url && url.startsWith(DOC + "?") ? new URL(url).searchParams.get("instance") : null)

registerHooks({
  resolve(specifier, context, next) {
    const inst = instanceOf(context.parentURL)
    if (inst !== null && specifier === "../shared/db.js") return { url: `${FAKE_DB}?instance=offscreen-${inst}`, format: "module", shortCircuit: true }
    return next(specifier, context)
  },
  load(url, context, next) {
    const inst = instanceOf(url)
    if (inst !== null) {
      // The document reads the global `chrome`; this instance's is bound in front of line 1 (line numbers stay).
      const source = `const chrome = globalThis.${KEY}.get(${JSON.stringify(inst)}).chrome; ` + readFileSync(new URL(DOC), "utf8")
      return { format: "module", source, shortCircuit: true }
    }
    return next(url, context)
  },
})

let nextInstance = 1

export async function loadOffscreen() {
  const listeners = []
  const EXT = "extid"
  const chrome = {
    runtime: {
      id: EXT,
      onMessage: { addListener: (f) => listeners.push(f) },
    },
  }
  const instance = String(nextInstance++)
  instances.set(instance, { chrome })
  const db = await import(`${FAKE_DB}?instance=offscreen-${instance}`)
  await import(`${DOC}?instance=${instance}`)

  const send = (msg, sender) => new Promise((resolve) => {
    const r = listeners[0](msg, sender, (value) => resolve({ replied: true, value }))
    if (r !== true) resolve({ replied: false })
  })
  const putChunk = async (session, seq, bytes, mime = "audio/webm;codecs=opus") => {
    db.store.chunks.set(session + "\u0000" + seq, { session, seq, bytes: Uint8Array.from(bytes), mime })
  }
  const worker = { id: EXT }
  const tab = { id: EXT, tab: { id: 7 } }
  const stranger = { id: "another-extension" }
  return { send, putChunk, store: db.store, worker, tab, stranger }
}
