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
