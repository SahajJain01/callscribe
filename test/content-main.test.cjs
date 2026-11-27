// src/content/main.js with a fake adapter, chrome.* and page channel: recorder ownership across
// settings changes and calls, the mic gate, the orphaned-after-update path and input checks
// on what the MAIN world sends.
const test = require("node:test")
const assert = require("node:assert/strict")
const { createContent } = require("./helpers/content-env.cjs")

const ORPHAN_TEXT = "CallScribe was updated. Reload this tab to keep recording"

async function joined(opts) {
  const c = createContent(opts)
  await c.flush()
  c.state.inCall = true
  c.advance(1000)
  await c.flush()
  const start = c.ofType(c.sent, "session-start")[0]
  return { c, id: start && start.session.id }
}
async function leave(c) {
  c.state.inCall = false
  c.advance(6000)
  await c.flush()
}

test("recordAudio off mid-call pauses this session's recorder; leaving still stops it by id (lifecycle F1 / runtime C1)", async () => {
  const { c, id } = await joined()
  assert.deepEqual(c.ofType(c.toPage, "start").map((m) => m.id), [id])
  await c.setSettings({ recordAudio: false })
  assert.deepEqual(c.ofType(c.toPage, "pause").map((m) => m.id), [id], "recorder not paused when audio was turned off")
  await leave(c)
  assert.deepEqual(c.ofType(c.toPage, "stop").map((m) => m.id), [id], "recorder not stopped at hang-up")
})

test("audio back on mid-call resumes the same recorder; never a second one for the session", async () => {
  const { c, id } = await joined()
  await c.setSettings({ recordAudio: false })
  await c.setSettings({ recordAudio: true })
  assert.deepEqual(c.ofType(c.toPage, "resume").map((m) => m.id), [id])
  assert.equal(c.ofType(c.toPage, "start").length, 1)
})

test("audio off at join, turned on mid-call: the recorder starts for the current session", async () => {
  const { c, id } = await joined({ settings: { recordAudio: false } })
  assert.equal(c.ofType(c.toPage, "start").length, 0)
  await c.setSettings({ recordAudio: true })
  assert.deepEqual(c.ofType(c.toPage, "start").map((m) => m.id), [id])
  await leave(c)
  assert.deepEqual(c.ofType(c.toPage, "stop").map((m) => m.id), [id])
})

test("on -> off -> hang up -> on -> next call: the next call gets its own recorder start", async () => {
  const { c, id } = await joined()
  await c.setSettings({ recordAudio: false })
  await leave(c)
  await c.setSettings({ recordAudio: true })
  c.state.inCall = true
  c.advance(1000)
  await c.flush()
  const starts = c.ofType(c.toPage, "start").map((m) => m.id)
  assert.equal(starts.length, 2)
  assert.notEqual(starts[1], id)
  assert.equal(c.ofType(c.sent, "session-start").at(-1).session.id, starts[1])
})

test("audio still off at the next call: no recorder, and the old one was stopped", async () => {
  const { c, id } = await joined()
  await c.setSettings({ recordAudio: false })
  await leave(c)
  c.state.inCall = true
  c.advance(1000)
  await c.flush()
  assert.equal(c.ofType(c.toPage, "start").length, 1)
  assert.deepEqual(c.ofType(c.toPage, "stop").map((m) => m.id), [id])
})

test("includeMic changes mid-call reconfigure the recorder and the overlay follows the recorder", async () => {
  const { c, id } = await joined()
  await c.setSettings({ includeMic: false })
  assert.deepEqual(c.ofType(c.toPage, "config").map((m) => [m.id, m.includeMic]), [[id, false]])
  c.advance(1000)
  assert.equal(c.overlays[0].updates.at(-1).micRecorded, false)
  await c.setSettings({ includeMic: true })
  assert.deepEqual(c.ofType(c.toPage, "config").map((m) => [m.id, m.includeMic]), [[id, false], [id, true]])
})

test("without languages.js the stored settings still apply", async () => {
  const { c } = await joined({ languages: false, settings: { includeMic: false } })
  const start = c.ofType(c.toPage, "start")[0]
  assert.ok(start, "recorder never started")
  assert.equal(start.includeMic, false)
  assert.deepEqual(c.errors, [])
})

// LC-4: audio turned on mid-call starts its file late; the worker needs to know when.
test("audio-started carries the time the recorder started", async () => {
  const { c, id } = await joined({ settings: { recordAudio: false } })
  c.advance(12 * 60 * 1000)
  await c.setSettings({ recordAudio: true })
  assert.deepEqual(c.ofType(c.toPage, "start").map((m) => m.id), [id])
  c.advance(300)
  const at = c.now
  c.fromPage({ type: "started", id, mime: "audio/webm;codecs=opus" })
  await c.flush()
  const msgs = c.ofType(c.sent, "audio-started")
  assert.equal(msgs.length, 1)
  assert.equal(msgs[0].id, id)
  assert.equal(msgs[0].at, at, "audio-started doesn't say when the recorder started")
  assert.equal(msgs[0].detail.mime, "audio/webm;codecs=opus")
  // Only 'started' carries it: an error or log line says nothing about the file's start.
  c.fromPage({ type: "log", id, message: "attach failed" })
  await c.flush()
  assert.equal(c.ofType(c.sent, "audio-log")[0].at, undefined)
})

test("late chunks of an ended session are still saved; chunks for other ids are dropped", async () => {
  const { c, id } = await joined()
  c.fromPage({ type: "started", id })
  await leave(c)
  const buf = new Uint8Array([1, 2]).buffer
  c.fromPage({ type: "chunk", id, seq: 0, mime: "audio/webm", buf })
  c.fromPage({ type: "chunk", id: "slack-huddle-made-up", seq: 0, mime: "audio/webm", buf })
  const chunks = c.ofType(c.sent, "audio-chunk")
  assert.deepEqual(chunks.map((m) => m.id), [id])
})

test("chunk checks: ArrayBuffer only, size cap, strictly increasing seq (security I1/M6)", async () => {
  const { c, id } = await joined()
  c.fromPage({ type: "chunk", id, seq: 0, mime: "audio/webm", buf: 2e9 })
  c.fromPage({ type: "chunk", id, seq: 0, mime: "audio/webm", buf: { byteLength: 4 } })
  c.fromPage({ type: "chunk", id, seq: 0, mime: "audio/webm", buf: new ArrayBuffer(64 * 1024 * 1024) })
  c.fromPage({ type: "chunk", id, seq: 0, mime: "audio/webm", buf: new Uint8Array([1]).buffer })
  c.fromPage({ type: "chunk", id, seq: 0, mime: "audio/webm", buf: new Uint8Array([2]).buffer })
  c.fromPage({ type: "chunk", id, seq: 1, mime: "text/html", buf: new Uint8Array([3]).buffer })
  c.fromPage({ type: "chunk", id, seq: 2, mime: "audio/webm", buf: new Uint8Array([4]).buffer })
  assert.deepEqual(c.ofType(c.sent, "audio-chunk").map((m) => m.seq), [0, 2])
})

test("a chunk over 2 MB is dropped in the tab; one of exactly 2 MB is sent", async () => {
  const { c, id } = await joined()
  c.fromPage({ type: "chunk", id, seq: 0, mime: "audio/webm", buf: new ArrayBuffer(2 * 1024 * 1024 + 1) })
  assert.equal(c.ofType(c.sent, "audio-chunk").length, 0)
  c.fromPage({ type: "chunk", id, seq: 0, mime: "audio/webm", buf: new ArrayBuffer(2 * 1024 * 1024) })
  assert.equal(c.ofType(c.sent, "audio-chunk").length, 1)
})

test("window messages are not listened to at all (security I1)", async () => {
  const { c, id } = await joined()
  const ev = new Event("message")
  Object.defineProperty(ev, "data", { value: { __callscribe: "page", type: "chunk", id, seq: 0, mime: "audio/webm", buf: new ArrayBuffer(4) } })
  Object.defineProperty(ev, "source", { value: c.win })
  c.win.dispatchEvent(ev)
  await c.flush()
  assert.equal(c.ofType(c.sent, "audio-chunk").length, 0)
})

test("mic gate: unknown mute state never opens the mic (security I3)", async () => {
  const { c } = await joined({ muted: undefined })
  c.advance(5000)
  assert.equal(c.ofType(c.toPage, "mic").filter((m) => m.on).length, 0)
})

test("mic gate: opens only on an explicit unmuted reading, closes when muted", async () => {
  const { c } = await joined({ muted: false })
  assert.deepEqual(c.ofType(c.toPage, "mic").map((m) => m.on), [true])
  c.state.muted = true
  c.advance(1000)
  assert.deepEqual(c.ofType(c.toPage, "mic").map((m) => m.on), [true, false])
  c.state.muted = undefined
  c.state.mutedThrows = true
  c.advance(1000)
  assert.deepEqual(c.ofType(c.toPage, "mic").map((m) => m.on), [true, false])
})

test("mic gate: going from unmuted to unknown closes the mic", async () => {
  const { c } = await joined({ muted: false })
  c.state.muted = undefined
  c.advance(1000)
  assert.deepEqual(c.ofType(c.toPage, "mic").map((m) => m.on), [true, false])
})

test("mic gate closes at once on a click on the mic toggle, not on the next heartbeat", async () => {
  const { c } = await joined({ muted: false })
  for (const type of ["pointerdown", "keydown"]) {
    c.toPage.length = 0
    c.state.muted = false
    c.advance(1000) // heartbeat sees unmuted again
    c.toPage.length = 0
    const ev = new Event(type, { bubbles: true })
    Object.defineProperty(ev, "target", { value: c.micEl })
    c.doc.dispatchEvent(ev)
    assert.deepEqual(c.ofType(c.toPage, "mic").map((m) => m.on), [false], type + " on the mic toggle did not close the gate synchronously")
  }
})

test("mic gate re-reads the mute state as soon as the toggle's attributes change", async () => {
  const { c } = await joined({ muted: false })
  c.toPage.length = 0
  c.state.muted = true
  const mo = c.observers.find((o) => o.connected && o.targets.some((t) => t.o && t.o.attributes))
  assert.ok(mo, "no attribute observer for the mute state")
  mo.fire([{ type: "attributes" }])
  assert.deepEqual(c.ofType(c.toPage, "mic").map((m) => m.on), [false])
})

test("orphaned after an extension update: recorder and keepalive stop, warning pill, nothing throws (runtime I1 / lifecycle F7)", async () => {
  const { c, id } = await joined()
  c.fromPage({ type: "started", id })
  c.runtime.id = undefined
  c.runtime.throwSync = true
  c.advance(1000)
  await c.flush()
  assert.deepEqual(c.ofType(c.toPage, "stop").map((m) => m.id), [id])
  const ka = c.ofType(c.toPage, "render-keepalive")
  assert.equal(ka.at(-1).on, false)
  const ov = c.overlays.at(-1)
  assert.ok(ov && !ov.removed, "overlay removed instead of showing the warning")
  assert.equal(ov.updates.at(-1).orphan, ORPHAN_TEXT)
  // later ticks: no more work, no throws
  const before = c.toPage.length
  c.advance(5000)
  assert.ok(c.ofType(c.toPage.slice(before), "start").length === 0)
  // leaving the call removes the warning
  c.state.inCall = false
  c.advance(2000)
  assert.ok(c.overlays.at(-1).removed)
})

test("a synchronous throw from runtime.sendMessage is treated as orphaned (runtime I1)", async () => {
  const { c, id } = await joined()
  c.runtime.throwSync = true // chrome.runtime.id still set
  assert.doesNotThrow(() => c.advance(16000)) // the next periodic save calls sendMessage
  await c.flush()
  assert.deepEqual(c.ofType(c.toPage, "stop").map((m) => m.id), [id])
  assert.equal(c.overlays.at(-1).updates.at(-1).orphan, ORPHAN_TEXT)
})

test("orphaned with no call running: joining a call later shows the warning instead of recording", async () => {
  const c = createContent()
  await c.flush()
  c.runtime.id = undefined
  c.advance(1000)
  c.state.inCall = true
  c.advance(2000)
  assert.equal(c.ofType(c.toPage, "start").length, 0)
  assert.equal(c.overlays.at(-1).updates.at(-1).orphan, ORPHAN_TEXT)
})

test("session creation is rate-limited per tab (security M6)", async () => {
  const c = createContent()
  await c.flush()
  for (let i = 0; i < 20; i++) {
    c.state.inCall = true
    c.advance(1000)
    c.state.inCall = false
    c.advance(6000)
  }
  await c.flush()
  const n = c.ofType(c.sent, "session-start").length
  assert.ok(n >= 1 && n <= 6, `${n} sessions created by a flapping call UI in ${20 * 7} s`)
})

// ---- durable saves: every write is acknowledged, failures are retried (lifecycle F5, F10)
const chunkMsg = (id, seq) => ({ type: "chunk", id, seq, mime: "audio/webm;codecs=opus", buf: new Uint8Array([1, 2, 3]).buffer })

test("a failed chunk write is retried until the service worker acknowledges it (F10)", async () => {
  let fails = 2
  const { c, id } = await joined({ reply: (m) => (m.type === "audio-chunk" && fails-- > 0 ? { error: "QuotaExceededError" } : { ok: true }) })
  c.fromPage({ type: "started", id })
  c.fromPage(chunkMsg(id, 0))
  for (let i = 0; i < 10; i++) { await c.flush(); c.advance(1000) }
  await c.flush()
  assert.deepEqual(c.ofType(c.sent, "audio-chunk").map((m) => m.seq), [0, 0, 0])
  assert.notEqual(c.overlays.at(-1).updates.at(-1).audio, "save-failed")
})

test("a rejected send (worker restarting) is retried too", async () => {
  let fails = 1
  const { c, id } = await joined({ reply: (m) => { if (m.type === "audio-chunk" && fails-- > 0) throw new Error("Could not establish connection"); return { ok: true } } })
  c.fromPage(chunkMsg(id, 0))
  for (let i = 0; i < 5; i++) { await c.flush(); c.advance(1000) }
  assert.equal(c.ofType(c.sent, "audio-chunk").length, 2)
})

test("a chunk that keeps failing shows Audio 'save failed' in the overlay (F10)", async () => {
  const { c, id } = await joined({ reply: (m) => (m.type === "audio-chunk" ? { error: "QuotaExceededError" } : { ok: true }) })
  c.fromPage({ type: "started", id })
  c.fromPage(chunkMsg(id, 0))
  for (let i = 0; i < 40; i++) { await c.flush(); c.advance(1000) }
  await c.flush()
  c.advance(1000)
  assert.equal(c.overlays.at(-1).updates.at(-1).audio, "save-failed")
  const n = c.ofType(c.sent, "audio-chunk").length
  assert.ok(n > 2 && n < 12, `bounded retries (${n})`)
})

test("a refusal the worker marks fatal (deleted or unknown session) is not retried", async () => {
  const { c, id } = await joined({ reply: (m) => (m.type === "audio-chunk" ? { error: "no such session", fatal: true } : { ok: true }) })
  c.fromPage({ type: "started", id })
  c.fromPage(chunkMsg(id, 0))
  for (let i = 0; i < 20; i++) { await c.flush(); c.advance(1000) }
  assert.equal(c.ofType(c.sent, "audio-chunk").length, 1)
  assert.equal(c.overlays.at(-1).updates.at(-1).audio, "save-failed")
})

test("session-end waits until the last chunk is stored (F5)", async () => {
  let release
  const held = new Promise((r) => (release = r))
  const { c, id } = await joined({ reply: (m) => (m.type === "audio-chunk" ? held : { ok: true }) })
  c.fromPage({ type: "started", id })
  c.state.inCall = false
  c.advance(6000)
  await c.flush()
  c.fromPage(chunkMsg(id, 0)) // the final chunk, then 'stopped'
  c.fromPage({ type: "stopped", id })
  await c.flush()
  c.advance(2000)
  await c.flush()
  assert.equal(c.ofType(c.sent, "session-end").length, 0, "session-end sent while the last chunk was still being stored")
  release({ ok: true })
  await c.flush()
  assert.equal(c.ofType(c.sent, "session-end").length, 1)
})

test("a failed caption save is retried, not left until the next 15 s resend (F10)", async () => {
  let fails = 1
  const { c } = await joined({ reply: (m) => (m.type === "session-update" && fails-- > 0 ? { error: "boom" } : { ok: true }) })
  assert.equal(c.ofType(c.sent, "session-update").length, 1, "the first save (at join) fails")
  for (let i = 0; i < 4; i++) { c.advance(1000); await c.flush() }
  assert.ok(c.ofType(c.sent, "session-update").length >= 2, "no retry within 4 s")
})

test("caption saves carry an increasing revision, so a late retry can't overwrite newer text", async () => {
  const { c } = await joined()
  for (let i = 0; i < 40; i++) { c.advance(1000); await c.flush() }
  const revs = c.ofType(c.sent, "session-update").map((m) => m.rev)
  assert.ok(revs.length >= 2 && revs.every((r, i) => Number.isInteger(r) && (i === 0 || r > revs[i - 1])), JSON.stringify(revs))
})

test("a failed session-start is retried before anything else for that session is sent", async () => {
  let fails = 1
  const c = createContent({ reply: (m) => (m.type === "session-start" && fails-- > 0 ? { error: "boom" } : { ok: true }) })
  await c.flush()
  c.state.inCall = true
  c.advance(1000)
  await c.flush()
  const id = c.ofType(c.sent, "session-start")[0].session.id
  c.fromPage(chunkMsg(id, 0))
  assert.equal(c.ofType(c.sent, "audio-chunk").length, 0, "chunk sent before the session was stored")
  for (let i = 0; i < 4; i++) { c.advance(1000); await c.flush() }
  assert.equal(c.ofType(c.sent, "session-start").length, 2)
  assert.equal(c.ofType(c.sent, "audio-chunk").length, 1)
})

test("session-end carries when the call was last seen, not when the end was noticed (M1)", async () => {
  const { c } = await joined({ settings: { recordAudio: false } })
  c.advance(10000)
  const lastSeen = c.now
  c.state.inCall = false
  c.advance(6000)
  await c.flush()
  const end = c.ofType(c.sent, "session-end")[0]
  assert.ok(end, "no session-end")
  assert.equal(end.at, lastSeen)
})

// --- runtime "Body observer and heartbeat duplication" and I3 (overlay refresh cost)

// A Meet-like caption feed the test drives: state.feed says whether it is healthy.
function feedAdapter(extra = {}) {
  const hooks = {}
  const reads = { n: 0 }
  return {
    hooks,
    reads,
    adapter: {
      captionContainer: ".captions",
      captionRows: () => { reads.n++; return hooks.rows ? hooks.rows() : [] },
      createCaptionStream(cb) {
        Object.assign(hooks, cb)
        return { active: () => Boolean(hooks.state && hooks.state.feed), start() {}, stop() {}, tick() {}, handle() {} }
      },
      ...extra,
    },
  }
}
const childObservers = (c) => c.observers.filter((o) => o.connected && o.targets.some((t) => t.o && (t.o.childList || t.o.characterData)))

test("the caption observer watches the caption container once it is on the page, never all of document.body", async () => {
  const f = feedAdapter()
  const { c } = await joined({ adapter: f.adapter })
  f.hooks.state = c.state
  assert.deepEqual(childObservers(c).filter((o) => o.targets.some((t) => t.target === c.doc.body)), [], "observing document.body")
  const container = { nodeName: "DIV", isConnected: true }
  c.state.container = container
  c.advance(1000)
  const obs = childObservers(c)
  assert.equal(obs.length, 1)
  assert.equal(obs[0].targets.at(-1).target, container)
  // A mutation in it schedules a read.
  c.state.feed = true // feed healthy: only the observer reads
  c.advance(1000)
  const before = f.reads.n
  obs[0].fire()
  c.advance(300)
  assert.equal(f.reads.n, before + 1)
  // The container is replaced: the observer moves to the new one.
  const next = { nodeName: "DIV", isConnected: true }
  container.isConnected = false
  c.state.container = next
  c.advance(1000)
  assert.deepEqual(childObservers(c).map((o) => o.targets.at(-1).target), [next])
})

test("while the caption feed is healthy the heartbeat doesn't poll page captions; it does when the feed is down", async () => {
  const f = feedAdapter()
  const { c } = await joined({ adapter: f.adapter })
  f.hooks.state = c.state
  c.state.feed = true
  c.advance(1000)
  let n = f.reads.n
  c.advance(5000)
  assert.equal(f.reads.n, n, "page captions polled while the feed is healthy")
  c.state.feed = false
  n = f.reads.n
  c.advance(5000)
  assert.ok(f.reads.n - n >= 4, `fallback polling stopped (${f.reads.n - n} reads in 5 s)`)
})

test("a quiet heartbeat refreshes the overlay once, reusing the merged lines", async () => {
  const f = feedAdapter()
  const { c } = await joined({ adapter: f.adapter })
  f.hooks.state = c.state
  c.state.feed = true
  f.hooks.onUtterance({ id: 1, version: 1, text: "hello there", device: "d1", final: true })
  c.advance(2000)
  const ov = c.overlays.at(-1)
  const n = ov.updates.length
  c.advance(3000)
  assert.equal(ov.updates.length - n, 3, `${ov.updates.length - n} overlay refreshes in 3 quiet seconds`)
  const ls = ov.updates.slice(n).map((u) => u.lines)
  assert.ok(ls.every((l) => l === ls[0]), "lines re-merged although nothing changed")
  assert.equal(ls[0].length, 1)
})

test("merged overlay lines follow every change: new text, finality, names, page rows", async () => {
  const f = feedAdapter()
  const { c } = await joined({ adapter: f.adapter })
  f.hooks.state = c.state
  c.state.feed = true
  const last = () => c.overlays.at(-1).updates.at(-1).lines
  f.hooks.onUtterance({ id: 1, version: 1, text: "hello", device: "d1", final: false })
  c.advance(1000)
  assert.deepEqual(last().map((l) => [l.text, l.live]), [["hello", true]])
  f.hooks.onUtterance({ id: 1, version: 2, text: "hello", device: "d1", final: true })
  c.advance(1000)
  assert.deepEqual(last().map((l) => [l.text, l.live]), [["hello", false]], "finality change not shown")
  f.hooks.onName("d1", "Priya")
  c.advance(1000)
  assert.equal(last()[0].speaker, "Priya", "late name not shown")
  // CC on: a page row the feed doesn't hold joins the transcript, then turns final when it goes.
  const container = { nodeName: "DIV", isConnected: true }
  c.state.container = container
  c.advance(1000)
  const row = { key: {}, speaker: "Sam", text: "a completely different page caption here" }
  f.hooks.rows = () => [row]
  childObservers(c)[0].fire()
  c.advance(1000)
  assert.deepEqual(last().map((l) => [l.text, l.live]), [["hello", false], [row.text, true]])
  f.hooks.rows = () => []
  childObservers(c)[0].fire()
  c.advance(1000)
  assert.deepEqual(last().map((l) => [l.text, l.live]), [["hello", false], [row.text, false]], "page row stayed live")
})

// RT-3 (audit 2026-11-22): with Meet's CC on while the feed works, both views change on every
// caption update; the overlay must not re-merge the whole transcript 4 times a second.
test("with page captions and the feed both live, the overlay re-merges at most once a second", async () => {
  const merge = require("../src/shared/merge.js")
  const real = merge.mergeSources
  let calls = 0
  merge.mergeSources = (...a) => { calls++; return real(...a) }
  try {
    const f = feedAdapter()
    const { c } = await joined({ adapter: f.adapter })
    f.hooks.state = c.state
    c.state.feed = true
    c.state.container = { nodeName: "DIV", isConnected: true }
    const row = { key: {}, speaker: "Sam", text: "" }
    f.hooks.rows = () => [row]
    c.advance(1000)
    const words = []
    const say = (k) => {
      words.push("word" + k)
      const text = words.join(" ")
      f.hooks.onUtterance({ id: 1, version: k + 1, text, device: "d1", final: false })
      row.text = text
      childObservers(c)[0].fire()
    }
    for (let k = 0; k < 8; k++) { say(k); c.advance(250) } // both sources live before counting
    calls = 0
    for (let k = 8; k < 48; k++) { say(k); c.advance(250) } // 10 s, an update every 250 ms
    assert.ok(calls <= 14, `${calls} merges in 10 s`)
    const lines = c.overlays.at(-1).updates.at(-1).lines
    assert.ok(lines.length >= 1, "the overlay shows no lines")
    // Updates stop (at every phase of the 1 s merge window): the latest text reaches the overlay
    // within 1,100 ms.
    for (let burst = 1, k = 48; burst <= 4; burst++) {
      for (let b = 0; b < burst; b++, k++) { say(k); c.advance(250) }
      const latest = words.join(" ")
      c.advance(850) // 1,100 ms after the last update
      const shown = c.overlays.at(-1).updates.at(-1).lines
      assert.ok(shown.some((l) => l.text === latest), `stopped after ${burst} more updates: latest text not shown 1,100 ms later: ${JSON.stringify(shown.map((l) => l.text.slice(-20)))}`)
    }
  } finally {
    merge.mergeSources = real
  }
})

test("a backwards clock step does not freeze the overlay lines", async () => {
  const f = feedAdapter()
  const { c } = await joined({ adapter: f.adapter })
  f.hooks.state = c.state
  c.state.feed = true
  c.state.container = { nodeName: "DIV", isConnected: true }
  const row = { key: {}, speaker: "Sam", text: "" }
  f.hooks.rows = () => [row]
  c.advance(1000)
  const words = []
  const say = (k) => {
    words.push("word" + k)
    const text = words.join(" ")
    f.hooks.onUtterance({ id: 1, version: k + 1, text, device: "d1", final: false })
    row.text = text
    childObservers(c)[0].fire()
  }
  for (let k = 0; k < 8; k++) { say(k); c.advance(250) }
  c.stepClock(-60000) // the system clock goes back a minute; both sources keep changing
  for (let k = 8; k < 20; k++) { say(k); c.advance(250) }
  const latest = words.join(" ")
  c.advance(1100)
  const shown = c.overlays.at(-1).updates.at(-1).lines
  assert.ok(shown.some((l) => l.text === latest), `overlay frozen after the clock step: ${JSON.stringify(shown.map((l) => l.text.slice(-20)))}`)
})

// ---- final review M-A: a final refusal for the whole session ends it quietly in the tab
const GONE = { error: "session deleted", fatal: true, closed: "deleted" }

test("the worker says the live call is gone (deleted in the popup): no more saves or audio, no 'save failed' (final review M-A)", async () => {
  let deleted = false
  let refused = 0
  const { c, id } = await joined({ reply: (m) => (deleted && m.id === id ? (m.type === "session-update" && refused++, GONE) : { ok: true }) })
  c.fromPage({ type: "started", id })
  c.advance(1000)
  await c.flush()
  deleted = true
  for (let i = 0; i < 20 && !refused; i++) { c.advance(1000); await c.flush() } // the next periodic save gets the refusal
  assert.equal(refused, 1, "control: a transcript save was refused")
  const updates = c.ofType(c.sent, "session-update").length
  for (let i = 0; i < 30; i++) { c.advance(1000); await c.flush() }
  assert.equal(c.ofType(c.sent, "session-update").length - updates, 0, "the transcript is still being resent")
  assert.deepEqual(c.ofType(c.toPage, "stop").map((m) => m.id), [id], "the recorder was not stopped")
  const chunks = c.ofType(c.sent, "audio-chunk").length
  c.fromPage(chunkMsg(id, 0))
  await c.flush()
  assert.equal(c.ofType(c.sent, "audio-chunk").length, chunks, "audio is still sent for the deleted call")
  assert.equal(c.ofType(c.sent, "session-end").length, 0)
  const ov = c.overlays.at(-1)
  assert.ok(ov.removed, "the overlay still shows the deleted call")
  assert.ok(!ov.updates.some((u) => u.audio === "save-failed" || u.transcript === "save-failed"), "'save failed' shown for a call the user deleted")
  // Still on the same call: it isn't recorded again behind the user's back.
  assert.equal(c.ofType(c.sent, "session-start").length, 1, "the deleted call was started again")
  // The next call is recorded as usual.
  await leave(c)
  c.state.inCall = true
  c.advance(1000)
  await c.flush()
  assert.equal(c.ofType(c.sent, "session-start").length, 2, "the next call wasn't recorded")
})

test("a final refusal of one audio chunk for a deleted call ends the session too (M-A)", async () => {
  const { c, id } = await joined({ reply: (m) => (m.type === "audio-chunk" ? GONE : { ok: true }) })
  c.fromPage({ type: "started", id })
  c.fromPage(chunkMsg(id, 0))
  await c.flush()
  const updates = c.ofType(c.sent, "session-update").length
  for (let i = 0; i < 20; i++) { c.advance(1000); await c.flush() }
  assert.equal(c.ofType(c.sent, "session-update").length, updates)
  assert.deepEqual(c.ofType(c.toPage, "stop").map((m) => m.id), [id])
  assert.equal(c.ofType(c.sent, "session-start").length, 1)
})

// ---- a call the worker already finalised as stale (the tab was frozen or the laptop slept) keeps
// recording into a new session; only what the first session didn't store goes into the new one.
const FINALIZED = { error: "session closed", fatal: true, closed: "finalized" }
const final = (id, text, device = "d1") => ({ id, version: 1, text, device, final: true })
async function finalisedMidCall(opts = {}) {
  const f = feedAdapter()
  let finalized = false
  const { c, id } = await joined({ adapter: f.adapter, reply: (m) => (finalized && m.id === id && m.type === (opts.on || "session-update") ? FINALIZED : { ok: true }), ...opts.join })
  f.hooks.state = c.state
  c.state.feed = true
  c.fromPage({ type: "started", id })
  f.hooks.onUtterance(final(1, "stored before the sleep"))
  for (let i = 0; i < 4; i++) { c.advance(1000); await c.flush() }
  assert.ok(c.ofType(c.sent, "session-update").some((m) => m.id === id && m.utterances.some((u) => u.text === "stored before the sleep")), "control: saved in the first session")
  finalized = true
  f.hooks.onUtterance(final(2, "said while the worker finalised it"))
  if (opts.on === "audio-chunk") c.fromPage(chunkMsg(id, 0))
  for (let i = 0; i < 6; i++) { c.advance(1000); await c.flush() }
  return { c, f, id }
}

// A call whose sessions the worker finalises one after another: finalise() ends the live one.
async function carried(adapterExtra = {}) {
  const hooks = {}
  const dead = new Set()
  const c = createContent({
    adapter: { captionContainer: ".captions", captionRows: () => [],
      createCaptionStream(cb) { Object.assign(hooks, cb); return { active: () => true, start() {}, stop() {}, tick() {}, handle() {} } }, ...adapterExtra },
    reply: (m) => (dead.has(m.id) && m.type === "session-update" ? FINALIZED : { ok: true }),
  })
  await c.flush()
  c.state.inCall = true
  c.advance(1000); await c.flush()
  const ids = () => c.ofType(c.sent, "session-start").map((m) => m.session.id)
  const wait = async (s) => { for (let i = 0; i < s; i++) { c.advance(1000); await c.flush() } }
  const last = (id) => c.ofType(c.sent, "session-update").filter((m) => m.id === id).at(-1).utterances
  const finalise = async () => { dead.add(ids().at(-1)); await wait(6) }
  const say = (id, version, text, final) => hooks.onUtterance({ id, version, text, device: "d1", final: !!final })
  return { c, ids, wait, last, finalise, say }
}

test("a doubled-id line the first session stored is not sent again when its start moves", async () => {
  const { c, ids, wait, last, finalise, say } = await carried()
  say(1, 1, "I think we should ship")
  c.advance(300)
  say(2, 1, "I think we should ship")
  c.advance(300)
  say(2, 2, "I think we should ship it.", true)
  await wait(4)
  assert.deepEqual(last(ids()[0]).map((u) => u.text), ["I think we should ship it."], "control: the first session stored the line")
  const pending = finalise()
  say(1, 2, "I think we should ship it on Friday.", true)
  await pending
  assert.equal(ids().length, 2, "control: the call was carried on")
  assert.deepEqual(last(ids()[1]).map((u) => u.text), ["I think we should ship it on Friday."])
})

test("page lines stored as 'You' are not sent again once Meet shows your name", async () => {
  const rows = []
  const { ids, wait, last, finalise } = await carried({ captionsOn: () => true, createCaptionStream: undefined, captionRows: () => rows })
  rows.push({ key: {}, speaker: "You", text: "First thing I said." })
  await wait(2)
  const live = { key: {}, speaker: "You", text: "Second thing" }
  rows.push(live)
  await wait(4)
  assert.deepEqual(last(ids()[0]).map((u) => [u.speaker, u.text]), [["You", "First thing I said."], ["You", "Second thing"]], "control: both stored under 'You'")
  const pending = finalise()
  live.speaker = "Sahaj"
  live.text = "Second thing I said."
  await pending
  assert.equal(ids().length, 2, "control: the call was carried on")
  assert.deepEqual(last(ids()[1]).map((u) => [u.speaker, u.text]), [["Sahaj", "Second thing I said."]])
})

test("a call carried on twice: the third session sends nothing the first two stored", async () => {
  const { ids, wait, last, finalise, say } = await carried()
  say(1, 1, "Stored by the first session.", true)
  await wait(4)
  let pending = finalise()
  say(2, 1, "Stored by the second session.", true)
  await pending
  await wait(4)
  pending = finalise()
  say(3, 1, "Only the third session has this.", true)
  await pending
  assert.equal(ids().length, 3, "control: the call was carried on twice")
  assert.deepEqual(last(ids()[2]).map((u) => u.text), ["Only the third session has this."])
})

test("a line still growing when the first session ended is sent again in full; the same words said again later are sent", async () => {
  const { ids, wait, last, finalise, say } = await carried()
  say(1, 1, "Yes.", true)
  say(2, 1, "So the plan")
  await wait(4)
  const pending = finalise()
  say(2, 2, "So the plan is to ship on Friday.", true)
  await pending
  await wait(1)
  say(3, 1, "Yes.", true)
  await wait(4)
  assert.equal(ids().length, 2, "control: the call was carried on")
  assert.deepEqual(last(ids()[1]).map((u) => u.text), ["So the plan is to ship on Friday.", "Yes."])
})

test("what the worker stores has no ref field", async () => {
  const { ids, wait, last, say } = await carried()
  say(1, 1, "Hello.", true)
  await wait(4)
  assert.deepEqual(Object.keys(last(ids()[0])[0]).sort(), ["device", "end", "speaker", "start", "text"])
})

test("a call finalised as stale while the tab still records it carries on in a new session: new id, new recorder, overlay stays", async () => {
  const { c, f, id } = await finalisedMidCall()
  const starts = c.ofType(c.sent, "session-start")
  assert.equal(starts.length, 2, "no new session for the rest of the call")
  const id2 = starts[1].session.id
  assert.notEqual(id2, id)
  assert.deepEqual(c.ofType(c.toPage, "stop").map((m) => m.id), [id], "the first recorder was not stopped")
  assert.deepEqual(c.ofType(c.toPage, "start").map((m) => m.id), [id, id2], "no recorder for the new session")
  assert.equal(c.ofType(c.sent, "session-end").length, 0, "session-end sent for the finalised session")
  const ov = c.overlays.at(-1)
  assert.equal(c.overlays.length, 1)
  assert.ok(!ov.removed, "the overlay was removed although the call is still recorded")
  assert.equal(ov.updates.at(-1).startedAt, ov.updates[0].startedAt, "the overlay's call clock restarted")
  assert.ok(!ov.updates.some((u) => u.transcript === "save-failed"), "'save failed' shown although nothing was lost")
  // The rest of the call: lines the first session never stored, and new ones; not the stored ones.
  f.hooks.onUtterance(final(3, "after the wake"))
  c.fromPage({ type: "started", id: id2 })
  c.fromPage(chunkMsg(id2, 0))
  for (let i = 0; i < 4; i++) { c.advance(1000); await c.flush() }
  const texts = c.ofType(c.sent, "session-update").filter((m) => m.id === id2).at(-1).utterances.map((u) => u.text)
  assert.deepEqual(texts, ["said while the worker finalised it", "after the wake"], "the new session's transcript isn't the remainder")
  assert.deepEqual(c.ofType(c.sent, "audio-chunk").filter((m) => m.id === id2).map((m) => m.seq), [0], "the new recorder's audio isn't sent")
  await leave(c)
  c.advance(7000) // no 'stopped' from this fake page: session-end goes after the stop timeout
  await c.flush()
  assert.deepEqual(c.ofType(c.sent, "session-end").map((m) => m.id), [id2])
})

test("a refused audio chunk of a call finalised as stale also carries on in a new session", async () => {
  const { c, id } = await finalisedMidCall({ on: "audio-chunk" })
  const starts = c.ofType(c.sent, "session-start")
  assert.equal(starts.length, 2)
  assert.deepEqual(c.ofType(c.toPage, "stop").map((m) => m.id), [id])
})

test("the per-tab session limit doesn't block carrying on a finalised call", async () => {
  const f = feedAdapter()
  let finalized = false
  let live = null
  const c = createContent({ adapter: f.adapter, reply: (m) => (finalized && m.id === live ? FINALIZED : { ok: true }) })
  await c.flush()
  for (let i = 0; i < 6; i++) { // six calls in a few minutes: the most a tab may start in 10 minutes
    c.state.inCall = true
    c.advance(1000)
    await c.flush()
    if (i < 5) await leave(c)
  }
  assert.equal(c.ofType(c.sent, "session-start").length, 6, "control: six sessions")
  live = c.ofType(c.sent, "session-start").at(-1).session.id
  finalized = true
  for (let i = 0; i < 20; i++) { c.advance(1000); await c.flush() }
  assert.equal(c.ofType(c.sent, "session-start").length, 7, "the rest of the call was blocked by the session limit")
})

test("a fatal refusal of one transcript save that doesn't close the call isn't resent every heartbeat (M-A)", async () => {
  const { c } = await joined({ reply: (m) => (m.type === "session-update" ? { error: "bad thing", fatal: true } : { ok: true }) })
  for (let i = 0; i < 30; i++) { c.advance(1000); await c.flush() }
  const n = c.ofType(c.sent, "session-update").length
  assert.ok(n <= 4, `${n} transcript saves in 30 s after a fatal refusal`)
  assert.equal(c.overlays.at(-1).updates.at(-1).transcript, "save-failed")
})

test("a transcript save that keeps failing shows 'save failed' in the overlay, and clears once one is stored (M-A)", async () => {
  let failing = true
  const { c } = await joined({ reply: (m) => (m.type === "session-update" && failing ? { error: "QuotaExceededError" } : { ok: true }) })
  for (let i = 0; i < 20; i++) { c.advance(1000); await c.flush() }
  assert.equal(c.overlays.at(-1).updates.at(-1).transcript, "save-failed")
  failing = false
  for (let i = 0; i < 20; i++) { c.advance(1000); await c.flush() }
  assert.notEqual(c.overlays.at(-1).updates.at(-1).transcript, "save-failed")
})

// ---- final review M-B: 'stopped' answered at once (no live recorder) ends the session at once
test("the page answers 'stop' synchronously (recorder never started): session-end isn't held for the 6 s timeout (M-B)", async () => {
  const { c, id } = await joined()
  c.fromPage({ type: "error", id, message: "no audio" })
  const push = c.toPage.push.bind(c.toPage)
  c.toPage.push = (m) => { const r = push(m); if (m.type === "stop") c.fromPage({ type: "stopped", id: m.id }); return r }
  c.state.inCall = false
  c.advance(5000) // the end is noticed after the 4 s grace
  await c.flush()
  assert.equal(c.ofType(c.sent, "session-end").length, 1, "session-end waited for the stop timeout")
  c.advance(6000)
  await c.flush()
  assert.equal(c.ofType(c.sent, "session-end").length, 1)
})

// ---- lifecycle LC-2: an unloading page runs microtasks only (no timers, no 'stopped' from MAIN)
async function closePage(c) {
  c.win.dispatchEvent(new Event("pagehide"))
  await c.flush() // microtasks and replies only: no c.advance()
}
function assertEndedOnceAfterLastSave(c, id) {
  const ends = c.ofType(c.sent, "session-end")
  assert.equal(ends.length, 1, `session-end sent ${ends.length} times`)
  assert.equal(ends[0].id, id)
  assert.equal(ends[0].reason, "page-closed")
  const endAt = c.sent.indexOf(ends[0])
  const lastSave = c.sent.findLastIndex((m) => m.type === "session-update" && m.id === id)
  assert.ok(lastSave >= 0 && lastSave < endAt, `session-end (#${endAt}) not after the last session-update (#${lastSave})`)
}

test("a page closing with audio on sends session-end at once (LC-2)", async () => {
  const { c, id } = await joined()
  c.fromPage({ type: "started", id })
  c.advance(4000) // a few heartbeat saves
  await c.flush()
  const saves = c.ofType(c.sent, "session-update").length
  await closePage(c)
  assert.deepEqual(c.ofType(c.toPage, "stop").map((m) => m.id), [id], "the recorder is still told to stop")
  assert.equal(c.ofType(c.sent, "session-update").length, saves + 1, "the transcript is saved one last time")
  assertEndedOnceAfterLastSave(c, id)
  // Should the page live on ('stopped', the old 6 s stop timeout): still one session-end.
  c.fromPage({ type: "stopped", id })
  c.advance(10000)
  await c.flush()
  assertEndedOnceAfterLastSave(c, id)
})

test("a page closing with audio off sends session-end exactly once (LC-2)", async () => {
  const { c, id } = await joined({ settings: { recordAudio: false } })
  await closePage(c)
  assert.equal(c.ofType(c.toPage, "stop").length, 0)
  assertEndedOnceAfterLastSave(c, id)
  c.advance(10000)
  await c.flush()
  assertEndedOnceAfterLastSave(c, id)
})

test("a page closing before its session-start was stored sends no session-end", async () => {
  const { c } = await joined({ reply: (m) => (m.type === "session-start" ? new Promise(() => {}) : { ok: true }) })
  await closePage(c)
  assert.equal(c.ofType(c.sent, "session-start").length, 1, "control: session-start was sent")
  assert.equal(c.ofType(c.sent, "session-end").length, 0)
})

// ---- CC fallback: just force CC on and read it; nothing on the page is hidden or moved
test("CC fallback: nothing is added to the page and the caption container is never written to", async () => {
  const { c } = await joined({ settings: { hideCaptions: true }, adapter: { captionContainer: ".captions" } })
  // The caption container records every write to it (a property set, defined or deleted).
  const writes = []
  c.state.container = new Proxy({ nodeName: "DIV", isConnected: true }, {
    set: (t, k, v) => { writes.push(["set", String(k)]); return Reflect.set(t, k, v) },
    defineProperty: (t, k, d) => { writes.push(["define", String(k)]); return Reflect.defineProperty(t, k, d) },
    deleteProperty: (t, k) => { writes.push(["delete", String(k)]); return Reflect.deleteProperty(t, k) },
  })
  c.advance(3000)
  await c.flush()
  assert.ok(c.observers.some((o) => o.targets.some((t) => t.target === c.state.container)), "control: main.js found the caption container")
  assert.equal(c.head.size, 0, "elements added to the page")
  assert.deepEqual(writes, [], "the caption container was written to")
  await leave(c)
})

test("CC fallback: CC keeps being turned on while the feed is down, not just three times", async () => {
  let clicks = 0
  const adapter = {
    id: "google-meet",
    enableCaptions: () => clicks++,
    createCaptionStream: () => ({ handle() {}, start() {}, stop() {}, tick() {}, active: () => false, languageChanged() {} }),
  }
  const { c } = await joined({ adapter, settings: { autoCaptions: true } })
  for (let i = 0; i < 60; i++) c.advance(1000)
  await c.flush()
  assert.ok(clicks >= 6, `CC turned on ${clicks} times in a minute`)
  assert.ok(clicks <= 12, `CC turned on ${clicks} times in a minute (too often)`)
  await leave(c)
})

test("CC fallback: once CC is on, it isn't pressed again", async () => {
  let clicks = 0
  const state = { on: false }
  const adapter = {
    id: "google-meet",
    captionsOn: () => state.on,
    enableCaptions: () => { clicks++; state.on = true },
    createCaptionStream: () => ({ handle() {}, start() {}, stop() {}, tick() {}, active: () => false, languageChanged() {} }),
  }
  const { c } = await joined({ adapter, settings: { autoCaptions: true } })
  for (let i = 0; i < 60; i++) c.advance(1000)
  await c.flush()
  assert.equal(clicks, 1)
  await leave(c)
})

// --- caption language (docs/superpowers/specs/2026-11-10-caption-language-design.md)
function meetStream() {
  const calls = { changed: 0, opts: null }
  const adapter = {
    id: "google-meet",
    createCaptionStream: (o) => {
      calls.opts = o
      return { handle() {}, start() {}, stop() {}, tick() {}, active: () => false, languageChanged: () => calls.changed++ }
    },
  }
  return { calls, adapter }
}

test("caption language: the stream asks for the saved choice, else the browser's; a change re-asks once", async () => {
  const { calls, adapter } = meetStream()
  const { c } = await joined({ adapter, navigator: { language: "vi", languages: ["vi"] } })
  assert.equal(calls.opts.language(), "vi-VN")
  await c.setSettings({ captionLang: "ja-JP" })
  assert.equal(calls.opts.language(), "ja-JP")
  assert.equal(calls.changed, 1)
  await c.setSettings({ includeMic: false })
  assert.equal(calls.changed, 1, "a setting that doesn't change the language re-asked")
  await leave(c)
})

test("caption language: Meet's overlay gets the menu state, and choosing writes the setting", async () => {
  const { adapter } = meetStream()
  const { c } = await joined({ adapter, settings: { captionLang: "vi-VN" } })
  c.advance(1000)
  await c.flush()
  const ov = c.overlays.at(-1)
  const st = ov.updates.at(-1)
  assert.equal(st.captionLanguage.code, "vi-VN")
  assert.ok(st.captionLanguage.options.some(([code]) => code === "vi-VN"))
  assert.equal(st.captionHint, null)
  await ov.opts.onCaptionLanguage("ko-KR")
  await c.flush()
  assert.equal((await c.chrome.storage.local.get("settings")).settings.captionLang, "ko-KR")
  assert.equal((await c.chrome.storage.local.get("settings")).settings.recordAudio, true, "other settings kept")
  await leave(c)
})

test("caption language: Slack's overlay gets a hint instead of a menu", async () => {
  const { c } = await joined()
  c.advance(1000)
  await c.flush()
  const st = c.overlays.at(-1).updates.at(-1)
  assert.equal(st.captionLanguage, null)
  assert.match(st.captionHint, /Slack/)
  await leave(c)
})

// ---- dead page link: the MAIN-world scripts never answered (no audio, no caption feed)
test("dead page link: a few seconds into a call the overlay says to reload the tab", async () => {
  const { c } = await joined({ pageDead: true })
  assert.notEqual(c.overlays.at(-1).updates.at(-1).pageLinkDead, true, "warned before giving the page time to answer")
  c.advance(6000)
  await c.flush()
  assert.equal(c.overlays.at(-1).updates.at(-1).pageLinkDead, true)
  await leave(c)
})

test("dead page link: no warning when the page scripts answer", async () => {
  const { c } = await joined()
  c.advance(6000)
  await c.flush()
  assert.notEqual(c.overlays.at(-1).updates.at(-1).pageLinkDead, true)
  await leave(c)
})

test("Slack with audio recording off: no dead-link warning (runtime RT-2)", async () => {
  // Nothing the page sends for a huddle without audio asks for a reply but keepalive-status.
  const { c } = await joined({ settings: { recordAudio: false }, muted: false })
  c.advance(6000)
  await c.flush()
  assert.equal(c.overlays.at(-1).updates.at(-1).pageLinkDead, false)
  await leave(c)
})

// ---- CC fallback with the real Meet caption stream (runtime RT-1): CC is pressed only after the
// feed has been down for the grace, not while Meet answers a resubscription.
const P = require("../src/shared/meet-proto.js")
require("../src/shared/languages.js")
require("../src/content/adapters/google-meet.js")
const meetAdapter = globalThis.CallScribe.adapters.find((a) => a.id === "google-meet")
const pv = (n) => { const o = []; while (n > 127) { o.push((n % 128) | 128); n = Math.floor(n / 128) } o.push(n); return o }
const pld = (f, b) => [(f << 3) | 2, ...pv(b.length), ...b]
const pvi = (f, n) => [(f << 3) | 0, ...pv(n)]
const dcCaption = (id, v, text, dev) => new Uint8Array(pld(1, pld(1, [...pvi(1, id), ...pvi(2, v), ...pld(3, [...pvi(2, 1), ...pld(3, [...Buffer.from(text)]), ...pld(6, [...Buffer.from(dev)])])]))).buffer
const dcReply = (seq) => new Uint8Array(pld(1, pld(2, [...pvi(1, seq), ...pld(3, [])]))).buffer

// A Meet call with the feed live after 40 s without speech (opts.feedDown: the channel opens but
// our request is never answered, returned right away). The stream (loaded outside the vm) runs on
// the env's fake clock and timers until the test ends. A press turns CC on unless opts.ccSticks
// is false; opts.captionsOn(c, cc) overrides what the page reports.
const REAL_CLOCK = { now: Date.now, setTimeout: globalThis.setTimeout }
async function meetCall(t, opts = {}) {
  const presses = []
  const cc = { on: false }
  const c = createContent({
    settings: { autoCaptions: true, ...(opts.settings || {}) },
    adapter: {
      id: "google-meet", name: "Google Meet", createCaptionStream: meetAdapter.createCaptionStream,
      captionsOn: () => (opts.captionsOn ? opts.captionsOn(c, cc) : cc.on),
      enableCaptions: () => { presses.push(c.now); if (opts.ccSticks !== false) cc.on = true },
    },
  })
  Date.now = () => c.now
  globalThis.setTimeout = c.setTimeout
  t.after(() => { Date.now = REAL_CLOCK.now; globalThis.setTimeout = REAL_CLOCK.setTimeout })
  const dc = (dir, buf) => c.fromPage({ type: "dc-msg", label: "captions_v2", dir, t: c.now, buf })
  // Our request's seq: every request the stream sends counts up from 100001.
  const ourSeq = () => 100000 + c.ofType(c.toPage, "dc-send").length
  await c.flush()
  c.state.inCall = true
  c.advance(1000)
  const started = c.now
  c.fromPage({ type: "dc-open", label: "captions_v2" })
  if (opts.feedDown) return { c, cc, dc, presses, ourSeq, started }
  dc("in", dcReply(ourSeq())) // our request answered: the feed flows
  if (opts.meetCc) {
    dc("out", P.encodeLanguage(4, "en-US").buffer) // the user has Meet's CC on too, same language
    cc.on = true
    dc("in", dcReply(4))
  }
  dc("in", dcCaption(1, 1, "hello there", "spaces/s/devices/1"))
  c.advance(40000)
  await c.flush()
  assert.equal(presses.length, 0, "CC pressed while the feed was live")
  return { c, cc, dc, presses, ourSeq, started }
}

test("Meet: CC turned off after 40 s of silence is not pressed back on when the feed answers", async (t) => {
  const { c, cc, dc, presses, ourSeq } = await meetCall(t, { meetCc: true })
  const off = c.now
  dc("out", P.encodeLanguage(5, "").buffer) // the user turns CC off in Meet
  cc.on = false
  c.advance(200)
  dc("in", dcReply(5)) // Meet's off applied
  c.advance(1100) // our resubscription went out 300 ms after the off; its reply comes 1 s later
  assert.ok(ourSeq() > 100001, "the stream did not ask again")
  dc("in", dcReply(ourSeq()))
  for (let i = 0; i < 20; i++) c.advance(1000)
  await c.flush()
  assert.deepEqual(presses.map((at) => at - off), [], "CC pressed while Meet answered the resubscription")
  assert.equal(c.overlays.at(-1).updates.at(-1).source, "feed")
  await leave(c)
})

test("Meet: with the feed down after CC goes off, CC is pressed after 8 s and then every 5 s", async (t) => {
  const { c, cc, dc, presses } = await meetCall(t, { meetCc: true })
  const off = c.now
  dc("out", P.encodeLanguage(5, "").buffer) // the user turns CC off in Meet; nothing answers again
  cc.on = false
  const by = (s) => presses.filter((at) => at - off <= s * 1000).length
  const ccOff = () => { cc.on = false } // CC is turned off again after each press
  for (let i = 0; i < 19; i++) {
    c.advance(1000)
    ccOff()
  }
  await c.flush()
  assert.equal(by(7), 0, "pressed within the grace: " + presses.map((at) => at - off))
  assert.equal(by(9), 1, "not pressed after the grace: " + presses.map((at) => at - off))
  assert.equal(by(19), 3, "not pressed every 5 s: " + presses.map((at) => at - off))
  await leave(c)
})

test("Meet: a caption-language change during silence presses nothing when Meet answers", async (t) => {
  const { c, dc, presses, ourSeq } = await meetCall(t)
  const before = ourSeq()
  const changed = c.now
  await c.setSettings({ captionLang: "vi-VN" }) // e.g. picked in the overlay
  assert.equal(ourSeq(), before + 1, "the new language was not asked for")
  c.advance(1200) // Meet answers a little over a second later
  dc("in", dcReply(ourSeq()))
  for (let i = 0; i < 20; i++) c.advance(1000)
  await c.flush()
  assert.deepEqual(presses.map((at) => at - changed), [], "CC pressed while Meet answered the language change")
  await leave(c)
})

test("Slack: the first CC press still comes about a second into the huddle", async () => {
  let presses = 0
  const { c } = await joined({ settings: { autoCaptions: true }, adapter: { enableCaptions: () => presses++ } })
  assert.equal(presses, 0, "pressed as the huddle was seen")
  c.advance(1000)
  assert.equal(presses, 1, "no press a second into the huddle")
  await leave(c)
})

// ---- Task 4 fix round 1: the grace counts from when the feed went down, and a reply to any of
// our outstanding requests (in the language wanted, sent after Meet's latest off) counts.
const rel = (presses, from) => presses.map((at) => at - from)

test("Meet: a reply to our first request that arrives after we retried still counts", async (t) => {
  {
    const { c, cc, dc, presses, ourSeq } = await meetCall(t, { meetCc: true })
    const off = c.now
    const sentBefore = ourSeq()
    dc("out", P.encodeLanguage(5, "").buffer) // the user turns CC off in Meet
    cc.on = false
    c.advance(200)
    dc("in", dcReply(5)) // Meet's off applied
    c.advance(100) // our resubscription goes out 300 ms after the off
    const first = sentBefore + 1
    assert.equal(ourSeq(), first, "the stream did not ask again")
    c.advance(3000) // Meet answers only that first request, 3 s after it was sent
    assert.ok(ourSeq() > first, "the stream did not retry before the answer")
    dc("in", dcReply(first))
    for (let i = 0; i < 30; i++) c.advance(1000)
    await c.flush()
    assert.deepEqual(rel(presses, off), [], "CC off: pressed although Meet answered our first request")
    await leave(c)
  }
  {
    const { c, dc, presses, ourSeq } = await meetCall(t)
    const changed = c.now
    await c.setSettings({ captionLang: "vi-VN" })
    const first = ourSeq()
    c.advance(7000) // Meet answers only our first request, 7 s after it was sent
    assert.ok(ourSeq() > first, "the stream did not retry before the answer")
    dc("in", dcReply(first))
    for (let i = 0; i < 30; i++) c.advance(1000)
    await c.flush()
    assert.deepEqual(rel(presses, changed), [], "language change: pressed although Meet answered our first request")
    await leave(c)
  }
})

test("Meet: a late reply to a request for the previous language does not mark the feed live", async (t) => {
  const { c, dc, presses, ourSeq, started } = await meetCall(t, { feedDown: true })
  const old = ourSeq() // asked for the browser's language as the channel opened; no answer yet
  assert.equal(old, 100001)
  c.advance(1000)
  await c.setSettings({ captionLang: "vi-VN" })
  assert.equal(ourSeq(), old + 1, "the new language was not asked for")
  c.advance(1000)
  dc("in", dcReply(old)) // the answer to the old-language request; the new one is never answered
  for (let i = 0; i < 10; i++) c.advance(1000)
  await c.flush()
  assert.equal(c.overlays.at(-1).updates.at(-1).source !== "feed", true, "the feed counts as live")
  assert.ok(presses.length >= 1 && presses[0] - started <= 9000, "CC not pressed after the grace: " + rel(presses, started))
  await leave(c)
})

test("Meet: a late reply to a request sent before Meet's captions-off does not mark the feed live", async (t) => {
  const { c, dc, presses, ourSeq, started } = await meetCall(t, { feedDown: true })
  const before = ourSeq() // sent as the channel opened; no answer yet
  c.advance(500)
  dc("out", P.encodeLanguage(5, "").buffer) // Meet's captions-off goes out after it
  c.advance(1000)
  assert.ok(ourSeq() > before, "the stream did not ask again after the off")
  dc("in", dcReply(before)) // the answer to the request sent before the off; nothing else answers
  for (let i = 0; i < 10; i++) c.advance(1000)
  await c.flush()
  assert.equal(c.overlays.at(-1).updates.at(-1).source !== "feed", true, "the feed counts as live")
  assert.ok(presses.length >= 1 && presses[0] - started <= 9000, "CC not pressed after the grace: " + rel(presses, started))
  await leave(c)
})

test("Meet: the caption channel closing and reopening during silence presses nothing when Meet answers", async (t) => {
  const { c, presses, ourSeq } = await meetCall(t)
  const reopened = c.now
  c.fromPage({ type: "dc-close", label: "captions_v2" })
  c.fromPage({ type: "dc-open", label: "captions_v2" })
  const first = ourSeq()
  c.advance(7000) // Meet answers our first request on the new channel 7 s later, after a retry
  assert.ok(ourSeq() > first, "the stream did not retry before the answer")
  c.fromPage({ type: "dc-msg", label: "captions_v2", dir: "in", t: c.now, buf: dcReply(first) })
  for (let i = 0; i < 13; i++) c.advance(1000)
  await c.flush()
  assert.deepEqual(rel(presses, reopened), [], "CC pressed although Meet answered on the reopened channel")
  await leave(c)
})

test("Meet: with the feed down, CC turned off again is pressed again 5 s after the last press", async (t) => {
  const { c, cc, presses, started } = await meetCall(t, { feedDown: true })
  // Each press shows captions; the user turns them off 2 s later.
  for (let i = 0; i < 20; i++) {
    c.advance(1000)
    if (cc.on && c.now - presses.at(-1) >= 2000) cc.on = false
  }
  await c.flush()
  assert.deepEqual(rel(presses, started).slice(0, 3), [8000, 13000, 18000])
  await leave(c)
})

test("a caption region that flickers does not hold back the fallback", async (t) => {
  {
    // Meet with the feed down: the page reports captions on for one heartbeat in five.
    const flicker = (c) => Math.floor(c.now / 1000) % 5 === 0
    const { c, presses } = await meetCall(t, { feedDown: true, ccSticks: false, captionsOn: flicker })
    for (let i = 0; i < 60; i++) c.advance(1000)
    await c.flush()
    assert.ok(presses.length >= 5, `Meet: ${presses.length} presses in 60 s`)
    await leave(c)
  }
  {
    // Slack: one heartbeat in two.
    let presses = 0
    let c
    const adapter = { enableCaptions: () => presses++, captionsOn: () => Boolean(c) && Math.floor(c.now / 1000) % 2 === 0 }
    ;({ c } = await joined({ settings: { autoCaptions: true }, adapter }))
    for (let i = 0; i < 60; i++) c.advance(1000)
    await c.flush()
    assert.ok(presses >= 5, `Slack: ${presses} presses in 60 s`)
    await leave(c)
  }
})

test("a backwards clock step does not hold back the fallback", async () => {
  let presses = 0
  const adapter = {
    id: "google-meet",
    enableCaptions: () => presses++,
    createCaptionStream: () => ({ handle() {}, start() {}, stop() {}, tick() {}, active: () => false, languageChanged() {} }),
  }
  const { c } = await joined({ adapter, settings: { autoCaptions: true } })
  c.advance(3000)
  assert.equal(presses, 0)
  c.stepClock(-10 * 60 * 1000) // the system clock goes 10 minutes back before the first press
  for (let i = 0; i < 10; i++) c.advance(1000)
  assert.ok(presses >= 1, "not pressed within 10 s of the clock step")
  await leave(c)
})

test("Meet: a reply from a closed channel does not mark the new channel's feed live", async (t) => {
  const { c, dc, presses, ourSeq, started } = await meetCall(t, { feedDown: true })
  const old = ourSeq() // asked as the channel opened; no answer yet
  c.advance(500)
  c.fromPage({ type: "dc-close", label: "captions_v2" })
  c.fromPage({ type: "dc-open", label: "captions_v2" })
  assert.equal(ourSeq(), old + 1, "the new channel was not asked")
  c.advance(500)
  dc("in", dcReply(old)) // the old channel's reply arrives; the new request is never answered
  for (let i = 0; i < 10; i++) c.advance(1000)
  await c.flush()
  assert.notEqual(c.overlays.at(-1).updates.at(-1).source, "feed", "the feed counts as live")
  assert.ok(presses.length >= 1 && presses[0] - started <= 9000, "CC not pressed after the grace: " + rel(presses, started))
  await leave(c)
})
