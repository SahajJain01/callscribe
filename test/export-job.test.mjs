// The export job in src/background/index.js, run against a fake chrome.* and an in-memory db
// (helpers/background-env.mjs): what the worker does while Chrome keeps a download in progress.
import test from "node:test"
import assert from "node:assert/strict"
import { loadBackground } from "./helpers/background-env.mjs"

const MIN = 60 * 1000
const startMsg = (id, startedAt = Date.now() - MIN) => ({ type: "session-start",
  session: { id, platform: "google-meet", platformName: "Google Meet", title: "Private", url: "https://meet.google.com/abc-defg-hij", startedAt } })
const chunk = (id, seq = 0) => ({ type: "audio-chunk", id, seq, mime: "audio/webm", b64: Buffer.from([1, 2, 3, 4]).toString("base64") })
const endMsg = (id) => ({ type: "session-end", id, reason: "left", at: Date.now() })
const quiet = async (n = 40) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)) } // lets the worker's chains run
const exts = (bg) => bg.log.downloads.map((d) => d.filename.split(".").pop())
// A worker whose downloads stay in progress until the test finishes them: held[i](state, error).
async function holding(opts = {}) {
  const held = []
  const bg = await loadBackground({ tabs: new Map([[5, () => ({ session: null })]]), finishDownload: (item, done) => held.push(done), ...opts })
  return { bg, held }
}
// p, or a failure if it is still unsettled once the worker's chains have had their turn: with
// setTimeout mocked, a wait the test did not tick through fails the test instead of hanging it.
const settled = (p, what) => Promise.race([p, quiet(2000).then(() => { throw new Error(what + " is still waiting") })])

const jobOf = (bg, id) => {
  const job = bg.store.sessions.get(id).export
  return [job.state, job.waiting, job.attempts]
}

// A call with no audio whose transcript download Chrome keeps in progress, past the first 60 s wait.
async function waitingCall(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const { bg, held } = await holding()
  const id = "google-meet-wait-a1111"
  assert.deepEqual(await bg.send(startMsg(id), bg.fromTab(5)), { ok: true })
  const reply = bg.send(endMsg(id), bg.fromTab(5))
  await quiet()
  assert.deepEqual(exts(bg), ["md"], "control: the transcript download started")
  t.mock.timers.tick(60 * 1000)
  assert.deepEqual(await settled(reply, "the session-end reply"), { ok: true })
  await quiet()
  return { bg, held, id }
}

test("LC-5: a download Chrome keeps in progress costs no attempt, sets no retry alarm, and the call is saved when it completes", async (t) => {
  const { bg, held, id } = await waitingCall(t)
  assert.deepEqual(jobOf(bg, id), ["pending", true, 0])
  assert.equal(bg.store.sessions.get(id).todo, 1)
  assert.equal(bg.alarms.has("retry"), false, "no retry alarm for a job waiting on Chrome")
  for (let i = 0; i < 6; i++) {
    const p = bg.sweep()
    await quiet()
    t.mock.timers.tick(2000)
    await settled(p, "sweep " + (i + 1))
  }
  assert.deepEqual(jobOf(bg, id), ["pending", true, 0])
  assert.equal(bg.log.downloads.length, 1, "no second download of a file still downloading")
  held[0]("complete")
  await quiet()
  const s = bg.store.sessions.get(id)
  assert.equal(s.export.state, "done")
  assert.ok(s.exportDoneAt, "exportDoneAt is set")
  assert.equal(bg.log.downloads.length, 1)
  const listed = (await bg.send({ type: "list" }, bg.popup)).sessions.find((x) => x.id === id)
  assert.equal(listed.exportWaiting, false)
})

test("LC-5: a waiting download Chrome no longer knows (the browser was restarted) is started again, once", async () => {
  const bg = await loadBackground({ tabs: new Map([[5, () => ({ session: null })]]) })
  const id = "google-meet-gone-b2222"
  assert.deepEqual(await bg.send(startMsg(id), bg.fromTab(5)), { ok: true })
  Object.assign(bg.store.sessions.get(id), {
    endedAt: Date.now(), todo: 1,
    export: { state: "pending", waiting: true, attempts: 0, nextAttemptAt: 0, folder: "CallScribe", base: "b", files: { transcript: { state: "in_progress", downloadId: 77, name: "CallScribe/b.md" } }, log: [] },
  })
  await bg.sweep()
  await bg.sweep()
  assert.deepEqual(exts(bg), ["md"])
  const job = bg.store.sessions.get(id).export
  assert.equal(job.state, "done")
  assert.equal(job.waiting, undefined)
  assert.equal(job.attempts, 1)
  assert.equal(job.files.transcript.downloadId, 1)
})

test("LC-5: the popup's list says a job is waiting on Chrome", async (t) => {
  const { bg, id } = await waitingCall(t)
  const listed = (await bg.send({ type: "list" }, bg.popup)).sessions.find((x) => x.id === id)
  assert.equal(listed.exportState, "pending")
  assert.equal(listed.exportWaiting, true)
  assert.deepEqual(listed.exportErrors, ["transcript: still downloading"])
})

test("LC-5: a download that finishes while the job waits on its other file wakes the job again: the call is saved without a sweep", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const { bg, held } = await holding()
  const id = "google-meet-late-c3333"
  assert.deepEqual(await bg.send(startMsg(id), bg.fromTab(5)), { ok: true })
  assert.deepEqual(await bg.send(chunk(id), bg.fromTab(5)), { ok: true })
  const reply = bg.send(endMsg(id), bg.fromTab(5))
  await quiet()
  assert.deepEqual(exts(bg), ["webm"], "control: the audio download started first")
  t.mock.timers.tick(60 * 1000) // the audio's 60 s wait ends with it still in progress
  await quiet()
  assert.deepEqual(exts(bg), ["webm", "md"], "control: the transcript started while the audio is still in progress")
  held[0]("complete") // the audio's Save dialog is answered while the job waits on the transcript
  await quiet()
  held[1]("complete")
  assert.deepEqual(await settled(reply, "the session-end reply"), { ok: true })
  await quiet()
  const s = bg.store.sessions.get(id)
  assert.equal(s.export.state, "done", JSON.stringify({ export: s.export, errors: s.exportErrors }))
  assert.equal(s.export.waiting, undefined)
  assert.ok(s.exportDoneAt, "exportDoneAt is set")
  assert.deepEqual(exts(bg), ["webm", "md"], "no second download")
})

test("LC-5: the wait on a download just started is still 60 s, not the 2 s of a second look", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const { bg } = await holding()
  const id = "google-meet-first-d4444"
  assert.deepEqual(await bg.send(startMsg(id), bg.fromTab(5)), { ok: true })
  let replied = false
  const reply = bg.send(endMsg(id), bg.fromTab(5)).then((r) => ((replied = true), r))
  await quiet()
  assert.deepEqual(exts(bg), ["md"], "control: the transcript download started")
  t.mock.timers.tick(2000)
  await quiet()
  assert.equal(replied, false, "settled after 2 s")
  assert.equal(bg.store.sessions.get(id).export.state, "running")
  t.mock.timers.tick(57 * 1000)
  await quiet()
  assert.equal(replied, false, "settled after 59 s")
  assert.equal(bg.store.sessions.get(id).export.state, "running")
  t.mock.timers.tick(1000)
  assert.deepEqual(await settled(reply, "the session-end reply"), { ok: true })
  assert.deepEqual(jobOf(bg, id), ["pending", true, 0])
})

test("an export a download event starts that fails (a storage error) is logged once, with no unhandled rejection", async (t) => {
  const rejections = []
  const onRejection = (e) => rejections.push(e)
  process.on("unhandledRejection", onRejection)
  t.after(() => process.off("unhandledRejection", onRejection))
  const { bg, held, id } = await waitingCall(t)
  const warn = t.mock.method(console, "warn", () => {})
  // The row reads once for the download event's lookup, then fails as storage would on the claim.
  const row = bg.store.sessions.get(id)
  let reads = 0
  const broken = { ...row }
  Object.defineProperty(broken, "export", { enumerable: true, get() { if (++reads > 1) throw new Error("storage failed"); return row.export } })
  bg.store.sessions.set(id, broken)
  held[0]("complete")
  await quiet()
  assert.ok(reads > 1, "control: the export's claim read the row and failed")
  assert.deepEqual(rejections.map(String), [])
  const logged = warn.mock.calls.filter((c) => /export failed/.test(String(c.arguments[0])))
  assert.equal(logged.length, 1, JSON.stringify(warn.mock.calls.map((c) => c.arguments.map(String))))
})

// ---- LC-3: deleting a call stops its export; LC-6: the worker frees audio URLs without a timer of its own
const made = (bg) => bg.log.offscreen.filter((m) => m.type === "make-url").length
const revoked = (bg) => bg.log.offscreen.filter((m) => m.type === "revoke").length
const del = (bg, id) => bg.send({ type: "delete", id }, bg.popup)
const filesOf = (bg, id) => bg.store.sessions.get(id).export.files
// A call with one audio chunk whose end is sent but not awaited: { bg, held, id, reply }.
async function endingCall(t, opts, id) {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const { bg, held } = await holding(opts)
  assert.deepEqual(await bg.send(startMsg(id), bg.fromTab(5)), { ok: true })
  assert.deepEqual(await bg.send(chunk(id), bg.fromTab(5)), { ok: true })
  const reply = bg.send(endMsg(id), bg.fromTab(5))
  await quiet()
  return { bg, held, reply }
}

test("LC-3: deleting a call while its audio downloads cancels that download and starts no other", async (t) => {
  const id = "google-meet-del-c3333"
  const { bg, held, reply } = await endingCall(t, {}, id)
  assert.deepEqual(exts(bg), ["webm"], "control: the audio download started")
  assert.equal(bg.store.sessions.get(id).export.state, "running", "control: the job is running")
  assert.deepEqual(await del(bg, id), { ok: true })
  await quiet()
  held[0]("complete")
  await quiet()
  assert.deepEqual(exts(bg), ["webm"], "no transcript download after the delete")
  assert.deepEqual(bg.log.canceled, [1])
  assert.equal(bg.downloads.get(1).state, "interrupted")
  assert.equal(revoked(bg), made(bg), "every audio URL made is freed")
  assert.equal(bg.store.sessions.has(id), false)
  assert.deepEqual(await settled(reply, "the session-end reply"), { ok: true })
})

test("LC-3: a call deleted between asking Chrome for a download and getting its id: that download is canceled", async (t) => {
  let release
  const gate = new Promise((r) => { release = r })
  const id = "google-meet-del-d4444"
  const { bg, reply } = await endingCall(t, { beforeDownload: () => gate }, id)
  assert.equal(filesOf(bg, id).audio.state, "starting", "control: Chrome has not returned the id yet")
  assert.deepEqual(await del(bg, id), { ok: true })
  release()
  await quiet()
  assert.deepEqual(exts(bg), ["webm"])
  assert.deepEqual(bg.log.canceled, [1])
  assert.equal(revoked(bg), 1)
  assert.deepEqual(await settled(reply, "the session-end reply"), { ok: true })
})

test("LC-3: a call deleted between its two files: the saved audio stays, the transcript just asked for is canceled", async (t) => {
  let release
  const gate = new Promise((r) => { release = r })
  const id = "google-meet-del-e5555"
  const { bg, reply } = await endingCall(t, {
    beforeDownload: (o) => (o.filename.endsWith(".md") ? gate : undefined),
    finishDownload: (item, done) => { if (item.filename.endsWith(".webm")) setImmediate(() => done("complete")) },
  }, id)
  const f = filesOf(bg, id)
  assert.deepEqual([f.audio.state, f.transcript.state], ["complete", "starting"], "control: audio saved, transcript asked for")
  assert.deepEqual(await del(bg, id), { ok: true })
  release()
  await quiet()
  assert.deepEqual(exts(bg), ["webm", "md"])
  assert.deepEqual(bg.log.canceled, [2])
  assert.equal(bg.downloads.get(1).state, "complete")
  assert.deepEqual(await settled(reply, "the session-end reply"), { ok: true })
})

test("LC-3: deleting a call cancels a download an earlier attempt left in progress, and leaves finished files alone", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const { bg } = await holding()
  const id = "google-meet-del-f6666"
  assert.deepEqual(await bg.send(startMsg(id), bg.fromTab(5)), { ok: true })
  Object.assign(bg.store.sessions.get(id), {
    endedAt: Date.now(), todo: 1, audio: { chunks: 1, bytes: 4 },
    export: { state: "pending", waiting: true, attempts: 0, nextAttemptAt: 0, folder: "CallScribe", base: "b", files: { audio: { state: "complete", downloadId: 41, filename: "b.webm" }, transcript: { state: "in_progress", downloadId: 42, name: "CallScribe/b.md" } }, log: [] },
  })
  assert.deepEqual(await del(bg, id), { ok: true })
  assert.deepEqual(bg.log.canceled, [42])
})

test("deleting a call that is not being exported cancels nothing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const { bg } = await holding()
  const id = "google-meet-del-g7777"
  assert.deepEqual(await bg.send(startMsg(id), bg.fromTab(5)), { ok: true })
  assert.deepEqual(await del(bg, id), { ok: true })
  assert.deepEqual(bg.log.canceled, [])
})

test("LC-6: the worker sets no timer of its own to free an audio URL: a finished download frees it at once, one in progress is left to the offscreen document", async (t) => {
  const id = "google-meet-url-h8888"
  const { bg, held, reply } = await endingCall(t, {}, id)
  t.mock.timers.tick(60 * 1000)
  await quiet()
  t.mock.timers.tick(60 * 1000)
  assert.deepEqual(await settled(reply, "the session-end reply"), { ok: true })
  await quiet()
  assert.deepEqual(exts(bg), ["webm", "md"])
  assert.equal(revoked(bg), 0, "an audio download still in progress keeps its URL")
  t.mock.timers.tick(20 * MIN)
  await quiet()
  assert.equal(revoked(bg), 0, "the worker frees no URL on a timer")
  held[0]("complete")
  held[1]("complete")
  await quiet()
  assert.equal(bg.store.sessions.get(id).export.state, "done")
})

test("LC-3: a call deleted while a resumed export looks for the download an earlier worker started: that download is canceled and nothing else starts", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const { bg } = await holding()
  const id = "google-meet-find-i9999"
  const name = "CallScribe/b.md"
  // The earlier worker asked Chrome for the transcript and died before recording the id.
  const dl = await bg.chrome.downloads.download({ url: "data:x", filename: name, conflictAction: "uniquify", saveAs: false })
  assert.deepEqual(await bg.send(startMsg(id), bg.fromTab(5)), { ok: true })
  Object.assign(bg.store.sessions.get(id), {
    endedAt: Date.now(), todo: 1, audio: { chunks: 0, bytes: 0 },
    export: { state: "running", owner: "dead-worker", attempts: 1, nextAttemptAt: 0, folder: "CallScribe", base: "b", files: { transcript: { state: "starting", name, requestedAt: 0 } }, log: [] },
  })
  let release
  const gate = new Promise((r) => { release = r })
  const search = bg.chrome.downloads.search
  let searching = false
  bg.chrome.downloads.search = async (q) => { if (q.query && !searching) { searching = true; await gate } return search(q) }
  const swept = bg.sweep()
  await quiet()
  assert.equal(searching, true, "control: the resumed export is looking for the earlier download")
  assert.deepEqual(await del(bg, id), { ok: true })
  release()
  await quiet()
  assert.deepEqual(bg.log.canceled, [dl])
  assert.equal(bg.downloads.get(dl).state, "interrupted")
  assert.equal(bg.log.downloads.length, 1, "nothing else is started")
  assert.equal(bg.store.sessions.has(id), false)
  await settled(swept, "the sweep")
})

// ---- item 61: Save again saves only what is missing
test("item 61: Save again after a canceled audio download saves the audio only", async () => {
  let cancel = true
  const bg = await loadBackground({
    tabs: new Map([[5, () => ({ session: null })]]),
    finishDownload: (item, done) => setTimeout(() => (cancel && item.filename.endsWith(".webm") ? done("interrupted", "USER_CANCELED") : done("complete")), 5),
  })
  const id = "google-meet-again-j1010"
  assert.deepEqual(await bg.send(startMsg(id), bg.fromTab(5)), { ok: true })
  assert.deepEqual(await bg.send(chunk(id), bg.fromTab(5)), { ok: true })
  assert.deepEqual(await bg.send(endMsg(id), bg.fromTab(5)), { ok: true })
  assert.equal(bg.store.sessions.get(id).export.state, "canceled", "control: the audio download was canceled")
  assert.deepEqual(exts(bg), ["webm", "md"], "control")
  cancel = false
  assert.deepEqual(await bg.send({ type: "export", id }, bg.popup), { ok: true })
  assert.deepEqual(exts(bg), ["webm", "md", "webm"], "only the audio is saved again")
  const job = bg.store.sessions.get(id).export
  assert.equal(job.state, "done")
  assert.equal(job.files.transcript.downloadId, 2, "the transcript already saved is kept")
})

test("item 61: Save again while a download is still in progress starts no second copy of it", async (t) => {
  const { bg, held, id } = await waitingCall(t)
  assert.deepEqual(jobOf(bg, id), ["pending", true, 0], "control: the job waits on Chrome")
  const reply = bg.send({ type: "export", id }, bg.popup)
  await quiet()
  t.mock.timers.tick(2000)
  await quiet()
  assert.deepEqual(exts(bg), ["md"], "no second download of the transcript still downloading")
  assert.deepEqual(await settled(reply, "the export reply"), { ok: true })
  held[0]("complete")
  await quiet()
  assert.equal(bg.store.sessions.get(id).export.state, "done")
  assert.equal(bg.log.downloads.length, 1)
})

test("item 61: Save again after the transcript failed saves a transcript that names the audio file already saved", async () => {
  let fail = true
  const bg = await loadBackground({
    tabs: new Map([[5, () => ({ session: null })]]),
    finishDownload: (item, done) => setTimeout(() => (fail && item.filename.endsWith(".md") ? done("interrupted", "FILE_FAILED") : done("complete")), 5),
  })
  const id = "google-meet-again-k1111"
  assert.deepEqual(await bg.send(startMsg(id), bg.fromTab(5)), { ok: true })
  assert.deepEqual(await bg.send(chunk(id), bg.fromTab(5)), { ok: true })
  assert.deepEqual(await bg.send(endMsg(id), bg.fromTab(5)), { ok: true })
  const row = bg.store.sessions.get(id)
  assert.equal(row.export.files.audio.state, "complete", "control: the audio is saved")
  Object.assign(row.export, { state: "failed", attempts: 5 })
  delete row.todo
  fail = false
  assert.deepEqual(await bg.send({ type: "export", id }, bg.popup), { ok: true })
  assert.deepEqual(exts(bg), ["webm", "md", "md"], "only the transcript is saved again")
  assert.equal(bg.store.sessions.get(id).export.state, "done")
  const last = bg.log.downloads[bg.log.downloads.length - 1]
  const text = Buffer.from(last.url.split("base64,")[1], "base64").toString("utf8")
  assert.match(text, /^- Audio backup: .+\.webm /m)
})
