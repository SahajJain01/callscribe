// End-to-end: src/shared/db.js on Chromium's real IndexedDB (DT-15), and a connection Chrome
// closed on its own (LC-7). The data functions run in the popup page, as the popup's own
// module would; then the extension origin's IndexedDB is cleared (Chrome closes every open
// connection) and the popup page, the worker and the offscreen document must each open a new one.
// Usage: node test/e2e/storage.mjs   (CALLSCRIBE_EXT=<dir> tests a build from elsewhere)
import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { preflight, sleep, waitFor } from "./lib.mjs"

const chromeBin = preflight()

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..")
const ext = process.env.CALLSCRIBE_EXT ? path.resolve(process.env.CALLSCRIBE_EXT) : root
if (ext !== root) console.log("testing the build in", ext)
let ok = true
const check = (cond, label) => { console.log((cond ? "PASS " : "FAIL ") + label); ok = ok && Boolean(cond) }
const j = (v) => JSON.stringify(v)
const same = (a, b) => j(a) === j(b)

const work = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "callscribe-storage-"))
const downloads = path.join(work, "downloads")
fs.mkdirSync(downloads)
fs.mkdirSync(path.join(work, "profile/Default"), { recursive: true })
fs.writeFileSync(path.join(work, "profile/Default/Preferences"), j({ download: { default_directory: downloads, prompt_for_download: false, directory_upgrade: true } }))

const proc = spawn(chromeBin, ["--headless=new", `--user-data-dir=${path.join(work, "profile")}`, "--no-first-run", "--no-default-browser-check",
  `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--remote-debugging-port=0", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] })
const wsUrl = await new Promise((res, rej) => { let b = ""; proc.stderr.on("data", (d) => { b += d; const m = b.match(/DevTools listening on (ws:\S+)/); if (m) res(m[1]) }); setTimeout(() => rej(new Error(b)), 20000) })
const ws = new WebSocket(wsUrl)
await new Promise((r) => (ws.onopen = r))
let msgId = 0
const pending = new Map()
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } }
const send = (method, params = {}, sessionId) => new Promise((res) => {
  const i = ++msgId
  const t = setTimeout(() => { pending.delete(i); console.log("  (no reply to " + method + ")"); res({}) }, 20000)
  pending.set(i, (m) => { clearTimeout(t); res(m) })
  ws.send(JSON.stringify({ id: i, method, params, sessionId }))
})
const evalIn = async (sid, expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sid)).result?.result?.value

async function attachWorker() {
  for (let i = 0; i < 60; i++) {
    const { result } = await send("Target.getTargets")
    const t = result && result.targetInfos.find((x) => x.type === "service_worker" && x.url.endsWith("/src/background/index.js"))
    if (t) return { sid: (await send("Target.attachToTarget", { targetId: t.targetId, flatten: true })).result.sessionId, base: t.url.split("/").slice(0, 3).join("/") }
    await sleep(250)
  }
  throw new Error("no service worker")
}

async function finish() {
  await send("Browser.close")
  await Promise.race([new Promise((r) => proc.once("exit", r)), sleep(10000)])
  proc.kill()
  console.log("  (work dir " + work + ")")
  console.log(ok ? "\nSTORAGE E2E PASS" : "\nSTORAGE E2E FAIL")
  process.exit(ok ? 0 : 1)
}

const sw = await attachWorker()
// The worker's 2-minute sweep would finalize and export these rows (they look like stale
// calls) and collect the orphan chunks mid-check: once its install sweep has set the alarm,
// it is cleared. Nothing in this suite sets it again (ensureAlarm runs on worker start and
// after a sweep).
check(await waitFor(() => evalIn(sw.sid, `chrome.alarms.get("sweep").then((a) => Boolean(a && a.periodInMinutes))`), 10000, 100), "control: the worker set its sweep alarm")
await sleep(1000)
await evalIn(sw.sid, `chrome.alarms.clearAll()`)
await sleep(500)
check(same(await evalIn(sw.sid, `chrome.alarms.getAll().then((a) => a.length)`), 0), "control: no alarm left to sweep during the suite")

const { result: { targetId } } = await send("Target.createTarget", { url: sw.base + "/src/popup/popup.html" })
const { result: { sessionId: popup } } = await send("Target.attachToTarget", { targetId, flatten: true })
check(await waitFor(() => evalIn(popup, `document.readyState === "complete"`), 10000, 100), "control: the popup page loaded")

const t0 = Date.now() - 3600 * 1000
await evalIn(popup, `(() => {
  globalThis.t0 = ${t0}
  globalThis.row = (id, at = 0, extra = {}) => ({ id, platform: "slack-huddle", platformName: "Slack huddle", title: id, startedAt: t0 + at, updatedAt: t0 + at, utterances: [], audio: { chunks: 0, bytes: 0 }, ...extra })
  globalThis.MIME = "audio/webm;codecs=opus"
  globalThis.put = async (m, store, value) => { const tx = (await m.db()).transaction(store, "readwrite"); tx.objectStore(store).put(value); await new Promise((r, e) => { tx.oncomplete = r; tx.onerror = () => e(tx.error) }) }
  globalThis.count = async (m, store) => new Promise(async (r, e) => { const q = (await m.db()).transaction(store).objectStore(store).count(); q.onsuccess = () => r(q.result); q.onerror = () => e(q.error) })
  return true
})()`)

// Runs body(m) in the popup page with m = db.js: its JSON result, or { threw: "<name>: <message>" }.
async function inPage(body) {
  const r = await evalIn(popup, `import("/src/shared/db.js").then((m) => (${body})(m)).then((v) => ({ v: JSON.stringify(v) }), (e) => ({ threw: e.name + ": " + e.message }))`)
  if (!r) return { threw: "no reply" }
  if (r.threw) return { threw: r.threw }
  return r.v === undefined ? undefined : JSON.parse(r.v)
}
const MIME = "audio/webm;codecs=opus"

{
  const r = await inPage(`async (m) => {
    const created = await m.createSession(row("st-a", 0, { todo: 1 }))
    const again = await m.createSession({ ...row("st-a"), title: "another" })
    const got = await m.getSession("st-a")
    const renamed = await m.updateSession("st-a", (s) => { s.title = "renamed" })
    const refused = await m.updateSession("st-a", (s) => { s.title = "refused"; return false })
    const after = await m.getSession("st-a")
    const missing = await m.updateSession("st-missing", (s) => { s.title = "x" })
    return { created: created.result, again: [again.result, again.session.id, again.session.title], got: got && got.title, renamed: renamed.title, refused: refused.title, after: after.title, missing: missing === undefined }
  }`)
  check(r && r.created === "created" && same(r.again.slice(0, 2), ["exists", "st-a"]) && r.again[2] === "st-a" && r.got === "st-a" && r.renamed === "renamed"
    && r.refused === "refused" && r.after === "renamed" && r.missing === true, `create, exists, update, update refused, missing (${j(r)})`)
}

{
  const r = await inPage(`async (m) => {
    for (let i = 1; i <= 5; i++) await m.createSession(row("st-l" + i, i * 1000, i % 2 ? { todo: 1 } : { exportDoneAt: t0 + i * 10 }))
    const l = await m.listSessions({ map: (s) => s.id })
    return [l.sessions, l.total]
  }`)
  check(same(r, [["st-l5", "st-l4", "st-l3", "st-l2", "st-l1", "st-a"], 6]), `listSessions: newest first, with the total (${j(r)})`)
}

{
  const r = await inPage(`async (m) => [(await m.listSessions({ offset: 2, limit: 2, map: (s) => s.id })).sessions, (await m.listSessions({ offset: 50, limit: 5, map: (s) => s.id })).sessions]`)
  check(same(r, [["st-l3", "st-l2"], []]), `listSessions: offset and limit (${j(r)})`)
}

{
  const r = await inPage(`async (m) => {
    const ids = async () => (await m.todoSessions()).map((s) => s.id).sort()
    const before = await ids()
    await m.updateSession("st-l1", (s) => { delete s.todo })
    return [before, await ids()]
  }`)
  check(same(r, [["st-a", "st-l1", "st-l3", "st-l5"], ["st-a", "st-l3", "st-l5"]]), `todoSessions (${j(r)})`)
}

{
  const r = await inPage(`async (m) => [await m.exportedBefore(t0 + 20), await m.exportedBefore(t0 + 19)]`)
  check(same(r, [["st-l2"], []]), `exportedBefore (${j(r)})`)
}

{
  const r = await inPage(`async (m) => {
    const yes = () => ({ ok: true })
    const out = []
    for (const [seq, n] of [[2, 30], [0, 10], [1, 20]]) out.push(await m.addChunk("st-a", seq, new Uint8Array(n).fill(seq + 1), MIME, yes))
    return [out, (await m.getSession("st-a")).audio]
  }`)
  check(same(r, [[{ ok: true }, { ok: true }, { ok: true }], { chunks: 3, bytes: 60, mime: MIME }]), `addChunk counts each chunk (${j(r)})`)
}

{
  const r = await inPage(`async (m) => {
    const before = (await m.getSession("st-a")).updatedAt
    await new Promise((res) => setTimeout(res, 20))
    const v = await m.addChunk("st-a", 1, new Uint8Array(25).fill(9), MIME, () => ({ ok: true }))
    const s = await m.getSession("st-a")
    return [v, s.audio, s.updatedAt > before]
  }`)
  check(same(r, [{ ok: true }, { chunks: 3, bytes: 65, mime: MIME }, true]), `replaced, not counted twice (${j(r)})`)
}

{
  const r = await inPage(`async (m) => {
    let saw = null
    const v = await m.addChunk("st-a", 3, new Uint8Array(40), MIME, (s, deleted) => { saw = [s && s.id, deleted]; return { error: "no", fatal: true } })
    return [v, saw, (await m.getSession("st-a")).audio]
  }`)
  check(same(r, [{ error: "no", fatal: true }, ["st-a", false], { chunks: 3, bytes: 65, mime: MIME }]), `a refused chunk (${j(r)})`)
}

{
  const r = await inPage(`async (m) => {
    await m.addChunk("st-l5", 0, new Uint8Array(7), MIME, () => ({ ok: true }))
    const rows = await m.getChunks("st-a")
    return [rows.map((x) => x.seq), rows.map((x) => x.bytes.length)]
  }`)
  check(same(r, [[0, 1, 2], [10, 25, 30]]), `getChunks (${j(r)})`)
}

{
  const r = await inPage(`async (m) => m.addChunk("st-ghost", 0, new Uint8Array(5), MIME, (s, deleted) => ({ error: String(s) + deleted }))`)
  check(same(r, { error: "undefinedfalse" }), `a chunk for an unknown session (${j(r)})`)
}

{
  const r = await inPage(`async (m) => {
    await m.deleteSession("st-a")
    const gone = (await m.getSession("st-a")) === undefined
    const chunks = (await m.getChunks("st-a")).length
    const again = (await m.createSession(row("st-a"))).result
    let saw = null
    await m.addChunk("st-a", 0, new Uint8Array(5), MIME, (s, deleted) => { saw = [s === undefined ? "undefined" : s, deleted]; return { error: "deleted", fatal: true } })
    return [gone, chunks, again, saw]
  }`)
  check(same(r, [true, 0, "deleted", ["undefined", true]]), `deleteSession (${j(r)})`)
}

{
  const r = await inPage(`async (m) => { await m.deleteSession("st-l5", { tombstone: false }); return (await m.createSession(row("st-l5", 5000))).result }`)
  check(r === "created", `deleted without a tombstone (${j(r)})`)
}

{
  const r = await inPage(`async (m) => {
    for (const [session, seq] of [["st-orphan1", 0], ["st-orphan1", 1], ["st-orphan2", 0]]) await put(m, "chunks", { session, seq, bytes: new Uint8Array(3), mime: MIME })
    await m.addChunk("st-l4", 0, new Uint8Array(4), MIME, () => ({ ok: true }))
    const orphans = (await m.collectOrphanChunks()).sort()
    return [orphans, (await m.getChunks("st-orphan1")).length, (await m.getChunks("st-orphan2")).length, (await m.getChunks("st-l4")).length]
  }`)
  check(same(r, [["st-orphan1", "st-orphan2"], 0, 0, 1]), `collectOrphanChunks (${j(r)})`)
}

{
  const r = await inPage(`async (m) => {
    const day = 24 * 3600 * 1000
    await put(m, "tombstones", { id: "st-old", at: Date.now() - 8 * day })
    const before = [(await m.createSession(row("st-old"))).result, await count(m, "tombstones")]
    await m.pruneTombstones(Date.now() - 7 * day)
    const after = [(await m.createSession(row("st-old"))).result, (await m.createSession(row("st-a"))).result, await count(m, "tombstones")]
    return [before, after]
  }`)
  check(same(r, [["deleted", 2], ["created", "deleted", 1]]), `pruneTombstones (${j(r)})`)
}

// Every context that uses db.js holds a connection: the popup page (above), the worker and
// the offscreen document (an audio export reads the chunks in both).
const makeUrl = () => evalIn(sw.sid, `chrome.runtime.sendMessage({ target: "offscreen", type: "make-url", id: "st-l3" }).then((r) => r, (e) => ({ threw: String(e) }))`)
{
  await inPage(`async (m) => m.addChunk("st-l3", 0, new Uint8Array(600).fill(3), MIME, () => ({ ok: true }))`)
  const exp = await evalIn(popup, `chrome.runtime.sendMessage({ type: "export-audio", id: "st-l3" })`)
  const url = await makeUrl()
  check(same(exp, { ok: true }) && url && url.size === 600, `control: the worker and the offscreen document read the database (${j(exp)}, ${j(url && { size: url.size, error: url.error, threw: url.threw })})`)
}

{
  await inPage(`async (m) => { const d = await m.db(); globalThis.closes = 0; d.addEventListener("close", () => globalThis.closes++); return true }`)
  const cleared = await send("Storage.clearDataForOrigin", { origin: sw.base, storageTypes: "indexeddb" }, popup)
  const closed = await waitFor(() => evalIn(popup, `globalThis.closes > 0`), 10000, 100)
  await sleep(300)
  const closes = await evalIn(popup, `globalThis.closes`)
  check(closed && closes === 1, `control: Chrome closed the popup page's connection (close events: ${closes}${cleared.error ? ", " + j(cleared.error) : ""})`)
}

{
  const r = await inPage(`async (m) => (await m.listSessions()).total`)
  check(r === 0, `the popup page opens a new connection (${j(r)})`)
}

{
  const r = await evalIn(popup, `chrome.runtime.sendMessage({ type: "list" })`)
  check(j(r) === `{"sessions":[],"total":0}`, `the worker opens a new connection (${j(r)})`)
}

{
  const r = await makeUrl()
  check(j(r) === `{"error":"no chunks"}`, `the offscreen document opens a new connection (${j(r)})`)
}

{
  const r = await inPage(`async (m) => [(await m.createSession({ id: "st-new", startedAt: 1, todo: 1 })).result, (await m.todoSessions()).length]`)
  check(same(r, ["created", 1]), `the new database has its stores and indexes (${j(r)})`)
}

await finish()
