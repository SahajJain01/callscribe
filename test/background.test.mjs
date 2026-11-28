// src/background/index.js run against a fake chrome.* and an in-memory db
// (helpers/background-env.mjs): the per-tab REC badge and the order of a tab's last writes.
import test from "node:test"
import assert from "node:assert/strict"
import { loadBackground } from "./helpers/background-env.mjs"

const MIN = 60 * 1000
const startMsg = (id, startedAt = Date.now()) => ({
  type: "session-start",
  session: { id, platform: "google-meet", platformName: "Google Meet", title: "Standup", url: "https://meet.google.com/abc-defg-hij", startedAt },
})
const lastBadge = (bg, tabId) => bg.badgeTexts(tabId).at(-1)

// A reloaded tab (or a new meeting opened in it): the old session A never ended, the new
// session B records in the same tab.
async function twoInOneTab(tabId = 5) {
  let live = null
  const bg = await loadBackground({ tabs: new Map([[tabId, () => ({ platform: "Google Meet", inCall: true, session: live })]]) })
  const A = "google-meet-aaa-a1111"
  const B = "google-meet-bbb-b2222"
  assert.deepEqual(await bg.send(startMsg(A, Date.now() - 10 * MIN), bg.fromTab(tabId)), { ok: true })
  assert.deepEqual(await bg.send(startMsg(B), bg.fromTab(tabId)), { ok: true })
  live = { id: B, lines: 0, startedAt: Date.now() }
  return { bg, A, B }
}

test("harness: each loadBackground() is a fresh worker with its own db and chrome", async () => {
  const one = await loadBackground()
  const two = await loadBackground()
  assert.deepEqual(await one.send(startMsg("google-meet-iso-11111"), one.fromTab(3)), { ok: true })
  assert.ok(one.store.sessions.has("google-meet-iso-11111"))
  assert.equal(two.store.sessions.size, 0, "the second worker sees the first one's rows")
  assert.deepEqual(two.badgeTexts(3), [], "the first worker's badge went to the second one's chrome")
  assert.deepEqual(one.badgeTexts(3), ["REC"])
})

test("ending a stale session keeps the REC badge of the live session in the same tab (LC-1)", async () => {
  const { bg, A, B } = await twoInOneTab(5)
  bg.store.sessions.get(A).updatedAt = Date.now() - 3 * MIN // A's last save is over 2 minutes old
  await bg.sweep()
  assert.equal(bg.store.sessions.get(A).endReason, "stale", "control: A was ended by the sweep")
  assert.ok(!bg.store.sessions.get(B).endedAt, "control: B is still live")
  assert.equal(lastBadge(bg, 5), "REC", JSON.stringify(bg.badgeTexts(5)))
})

test("session-end for one of two sessions in a tab keeps the badge (LC-1)", async () => {
  const { bg, A, B } = await twoInOneTab(5)
  assert.deepEqual(await bg.send({ type: "session-end", id: A, reason: "page-closed", at: Date.now() }, bg.fromTab(5)), { ok: true })
  assert.equal(bg.store.sessions.get(A).endReason, "page-closed", "control: A ended")
  assert.ok(!bg.store.sessions.get(B).endedAt, "control: B is still live")
  assert.equal(lastBadge(bg, 5), "REC", JSON.stringify(bg.badgeTexts(5)))
})

test("deleting one of two live sessions keeps the badge (LC-1)", async () => {
  const { bg, A, B } = await twoInOneTab(5)
  assert.deepEqual(await bg.send({ type: "delete", id: A }, bg.popup), { ok: true })
  assert.ok(!bg.store.sessions.has(A), "control: A was deleted")
  assert.ok(bg.store.sessions.has(B), "control: B is still there")
  assert.equal(lastBadge(bg, 5), "REC", JSON.stringify(bg.badgeTexts(5)))
})

test("the last session of a tab ending clears the badge", async () => {
  // One call per tab, each ended a different way: session-end (tab 5), deleted (tab 6), stale (tab 7).
  const bg = await loadBackground({ tabs: new Map([[5, () => ({ session: null })], [6, () => ({ session: null })], [7, () => ({ session: null })]]) })
  for (const [tab, id] of [[5, "google-meet-end-55555"], [6, "google-meet-del-66666"], [7, "google-meet-old-77777"]]) {
    assert.deepEqual(await bg.send(startMsg(id), bg.fromTab(tab)), { ok: true })
    assert.equal(lastBadge(bg, tab), "REC", "control: REC while recording")
  }
  assert.deepEqual(await bg.send({ type: "session-end", id: "google-meet-end-55555", reason: "left", at: Date.now() }, bg.fromTab(5)), { ok: true })
  assert.deepEqual(await bg.send({ type: "delete", id: "google-meet-del-66666" }, bg.popup), { ok: true })
  bg.store.sessions.get("google-meet-old-77777").updatedAt = Date.now() - 3 * MIN
  await bg.sweep()
  assert.equal(bg.store.sessions.get("google-meet-old-77777").endReason, "stale", "control: the tab-7 call was ended by the sweep")
  for (const tab of [5, 6, 7]) assert.equal(lastBadge(bg, tab), "", `tab ${tab}: ${JSON.stringify(bg.badgeTexts(tab))}`)
})

// Item 28: another session of the tab holds REC only while it saved within the last
// 2 minutes, and a transcript save the worker takes shows REC again.
test("leaving a call clears REC when the tab's earlier, never-ended session has not saved for over 2 minutes", async () => {
  const { bg, A, B } = await twoInOneTab(5)
  bg.store.sessions.get(A).updatedAt = Date.now() - 3 * MIN
  assert.deepEqual(await bg.send({ type: "session-end", id: B, reason: "left", at: Date.now() }, bg.fromTab(5)), { ok: true })
  assert.ok(!bg.store.sessions.get(A).endedAt, "control: A is still not ended")
  assert.equal(lastBadge(bg, 5), "", JSON.stringify(bg.badgeTexts(5)))
})

test("an earlier session that saved within the last 2 minutes still holds REC when another one of the tab ends", async () => {
  const { bg, A, B } = await twoInOneTab(5)
  bg.store.sessions.get(A).updatedAt = Date.now() - 1 * MIN
  assert.deepEqual(await bg.send({ type: "session-end", id: B, reason: "left", at: Date.now() }, bg.fromTab(5)), { ok: true })
  assert.ok(!bg.store.sessions.get(A).endedAt, "control: A is still not ended")
  assert.equal(lastBadge(bg, 5), "REC", JSON.stringify(bg.badgeTexts(5)))
})

test("a transcript save the worker takes shows REC again; one it refuses does not", async () => {
  const bg = await loadBackground({ tabs: new Map([[5, () => ({ session: null })]]) })
  const id = "google-meet-rec-r5555"
  assert.deepEqual(await bg.send(startMsg(id), bg.fromTab(5)), { ok: true })
  await bg.chrome.action.setBadgeText({ text: "", tabId: 5 })
  const update = (rev) => ({ type: "session-update", id, rev, title: "Standup", utterances: [], captionsOn: true })
  assert.deepEqual(await bg.send(update(1), bg.fromTab(5)), { ok: true })
  assert.equal(lastBadge(bg, 5), "REC", JSON.stringify(bg.badgeTexts(5)))
  const n = bg.log.badge.length
  assert.equal((await bg.send(update(2), bg.fromTab(6))).fatal, true, "control: another tab's update is refused")
  assert.deepEqual(await bg.send({ type: "delete", id }, bg.popup), { ok: true })
  assert.equal((await bg.send(update(3), bg.fromTab(5))).fatal, true, "control: an update of a deleted call is refused")
  assert.deepEqual(bg.log.badge.slice(n).map((b) => b.text), [""], JSON.stringify(bg.log.badge.slice(n)))
})

test("a save that lands after its call ended does not show REC", async () => {
  // autoDownload off: the ended call's export is "off", so ownWrite still accepts a late save.
  const bg = await loadBackground({ tabs: new Map([[5, () => ({ session: null })]]), settings: { autoDownload: false } })
  const id = "google-meet-late-l5555"
  assert.deepEqual(await bg.send(startMsg(id), bg.fromTab(5)), { ok: true })
  assert.deepEqual(await bg.send({ type: "session-end", id, reason: "left", at: Date.now() }, bg.fromTab(5)), { ok: true })
  assert.equal(bg.store.sessions.get(id).export.state, "off", "control: the ended call's export is off")
  assert.deepEqual(await bg.send({ type: "session-update", id, rev: 1, title: "Standup", utterances: [], captionsOn: true }, bg.fromTab(5)), { ok: true },
    "control: the late save is accepted")
  assert.equal(lastBadge(bg, 5), "", JSON.stringify(bg.badgeTexts(5)))
})

test("after a long sleep the live session of a tab can lose REC when a leftover one is swept, and has it back at its next save", async () => {
  const { bg, A, B } = await twoInOneTab(5)
  bg.store.sessions.get(A).updatedAt = Date.now() - 12 * MIN
  bg.store.sessions.get(B).updatedAt = Date.now() - 10 * MIN
  await bg.sweep()
  assert.equal(bg.store.sessions.get(A).endReason, "stale", "control: A was ended by the sweep")
  assert.ok(!bg.store.sessions.get(B).endedAt, "control: B is still live")
  assert.deepEqual(await bg.send({ type: "session-update", id: B, rev: 1, title: "Standup", utterances: [], captionsOn: true }, bg.fromTab(5)), { ok: true })
  assert.equal(lastBadge(bg, 5), "REC", JSON.stringify(bg.badgeTexts(5)))
})

// LC-4: a recorder started after the call did (audio turned on mid-call) makes a file that
// starts that late; the worker keeps when, once, and the transcript header says so.
test("the worker stores the recorder's start once, within the session", async () => {
  const reads = []
  const bg = await loadBackground({
    tabs: new Map([[5, () => ({ session: null })]]),
    // The fake offscreen document: which of the session's chunks the audio export would read.
    offscreen: (msg, { store }) => {
      if (msg.type === "make-url") reads.push([...store.chunks.values()].filter((c) => c.session === msg.id).map((c) => c.seq))
      return { url: "blob:x/" + msg.id, mime: "audio/webm" }
    },
  })
  const t0 = Date.now() - 20 * MIN
  const id = "google-meet-late-a1111"
  await bg.send(startMsg(id, t0), bg.fromTab(5))
  const started = (at) => bg.send({ type: "audio-started", id, at, detail: { type: "started", id, mime: "audio/webm" } }, bg.fromTab(5))
  assert.deepEqual(await started(t0 + 12 * MIN), { ok: true })
  assert.equal(bg.store.sessions.get(id).audio.startedAt, t0 + 12 * MIN)
  // A second start for the session (the recorder restarted after an error) doesn't move it.
  assert.deepEqual(await started(t0 + 15 * MIN), { ok: true })
  assert.equal(bg.store.sessions.get(id).audio.startedAt, t0 + 12 * MIN, "a second audio-started moved the file's start")
  assert.equal(bg.store.sessions.get(id).audioLog.length, 2, "control: both starts are logged")

  // Clamped to the session: not before it started, not in the future; no usable time: now.
  const cases = [["google-meet-early-b2222", t0 - 5 * MIN, () => t0], ["google-meet-ahead-c3333", Date.now() + 60 * MIN, (now) => now],
    ["google-meet-nan-d4444", "soon", (now) => now], ["google-meet-none-e5555", undefined, (now) => now], ["google-meet-inf-f6666", Infinity, (now) => now]]
  for (const [sid, at, want] of cases) {
    await bg.send(startMsg(sid, t0), bg.fromTab(5))
    const before = Date.now()
    assert.deepEqual(await bg.send({ type: "audio-started", id: sid, at, detail: {} }, bg.fromTab(5)), { ok: true })
    const got = bg.store.sessions.get(sid).audio.startedAt
    if (want(0) === t0) assert.equal(got, t0, `${sid}: ${got - t0} ms from the session start`)
    else assert.ok(got >= before && got <= Date.now(), `${sid}: ${got} not now (${before})`)
  }
  // Another tab can't set it.
  const other = "google-meet-other-g7777"
  await bg.send(startMsg(other, t0), bg.fromTab(5))
  assert.equal((await bg.send({ type: "audio-started", id: other, at: t0 + MIN, detail: {} }, bg.fromTab(6))).error !== undefined, true)
  assert.equal(bg.store.sessions.get(other).audio.startedAt, undefined)

  // The exported transcript says where the file starts.
  assert.deepEqual(await bg.send({ type: "audio-chunk", id, seq: 0, mime: "audio/webm", b64: Buffer.from([1, 2, 3]).toString("base64") }, bg.fromTab(5)), { ok: true })
  assert.deepEqual(await bg.send({ type: "session-end", id, reason: "left", at: Date.now() }, bg.fromTab(5)), { ok: true })
  assert.deepEqual(reads, [[0]], "control: the audio export read the session's chunk")
  const md = bg.log.downloads.find((d) => d.filename.endsWith(".md"))
  const text = Buffer.from(md.url.split("base64,")[1], "base64").toString("utf8")
  assert.match(text, /^- Audio backup: .+\.webm \(starts 00:12:00 into the call: subtract that from the times below\)$/m)
})

test("the worker stores a chunk of exactly 2 MB", async () => {
  const bg = await loadBackground()
  const id = "google-meet-two-m2222"
  assert.deepEqual(await bg.send(startMsg(id), bg.fromTab(5)), { ok: true })
  const b64 = Buffer.alloc(2097152).toString("base64")
  assert.deepEqual(await bg.send({ type: "audio-chunk", id, seq: 0, mime: "audio/webm", b64 }, bg.fromTab(5)), { ok: true })
  assert.equal(bg.store.chunks.size, 1)
})

test("an install or update keeps the known settings and drops keys the extension no longer has", async () => {
  const bg = await loadBackground({ settings: { hideCaptions: true, recordAudio: false, captionLang: "vi-VN" } })
  await Promise.all(bg.listeners.installed.map((f) => f({ reason: "update" })))
  assert.deepEqual(bg.settings.settings, { recordAudio: false, includeMic: true, autoCaptions: true, showOverlay: true, autoDownload: true, folder: "CallScribe", captionLang: "vi-VN" })
})

test("chunks-for is not a message any more", async () => {
  const bg = await loadBackground()
  assert.deepEqual(await bg.send({ type: "chunks-for", id: "x" }, bg.popup), { error: "not allowed", fatal: true })
})

test("a session-update followed at once by session-end (page closing) is stored before the session is ended (LC-2)", async () => {
  const bg = await loadBackground({ tabs: new Map([[5, () => ({ session: null })]]) })
  const id = "google-meet-zzz-z9999"
  await bg.send(startMsg(id, Date.now() - MIN), bg.fromTab(5))
  const utterances = [{ speaker: "Alice", text: "Last words before the reload", start: Date.now() - 2000, end: Date.now() - 1000 }]
  // Both go out before either is answered, as on pagehide.
  const update = bg.send({ type: "session-update", id, rev: 1, title: "Standup", utterances, captionsOn: true }, bg.fromTab(5))
  const end = bg.send({ type: "session-end", id, reason: "page-closed", at: Date.now() }, bg.fromTab(5))
  assert.deepEqual(await update, { ok: true }, "the update was refused: the session was ended before it was stored")
  assert.deepEqual(await end, { ok: true })
  const row = bg.store.sessions.get(id)
  assert.equal(row.endReason, "page-closed")
  assert.deepEqual(row.utterances.map((u) => u.text), ["Last words before the reload"])
  const md = bg.log.downloads.find((d) => d.filename.endsWith(".md"))
  assert.ok(md, "no transcript exported")
  const text = Buffer.from(md.url.split("base64,")[1], "base64").toString("utf8")
  assert.ok(text.includes("Last words before the reload"), "the exported transcript misses the last update")
})

test("a session-end and a new session-start for one tab in the same tick leave REC on", async () => {
  // A reload: the old page's session-end and the new page's session-start reach the worker
  // together, in either order.
  for (const order of ["end first", "start first"]) {
    const bg = await loadBackground({ tabs: new Map([[5, () => ({ session: null })]]) })
    const A = "google-meet-aaa-a1111"
    const C = "google-meet-ccc-c3333"
    assert.deepEqual(await bg.send(startMsg(A), bg.fromTab(5)), { ok: true })
    const end = () => bg.send({ type: "session-end", id: A, reason: "page-closed", at: Date.now() }, bg.fromTab(5))
    const start = () => bg.send(startMsg(C), bg.fromTab(5))
    const replies = await Promise.all(order === "end first" ? [end(), start()] : [start(), end()])
    assert.deepEqual(replies, [{ ok: true }, { ok: true }], order)
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(bg.store.sessions.get(A).endReason, "page-closed", `${order}: control: A ended`)
    assert.ok(!bg.store.sessions.get(C).endedAt, `${order}: control: C is live`)
    assert.equal(lastBadge(bg, 5), "REC", `${order}: ${JSON.stringify(bg.badgeTexts(5))}`)
  }
})

test("an audio chunk in flight at a page-closed end is stored or refused, never attached to an exported session twice", async () => {
  const b64 = Buffer.from([1, 2, 3, 4]).toString("base64")
  const chunk = (id, seq) => ({ type: "audio-chunk", id, seq, mime: "audio/webm", b64 })
  const settle = () => new Promise((r) => setTimeout(r, 50))
  const stored = (bg, id) => [...bg.store.chunks.values()].filter((c) => c.session === id).length
  {
    // The last chunk, the last save and the session-end go out together as the page closes.
    const reads = []
    const bg = await loadBackground({
      tabs: new Map([[5, () => ({ session: null })]]),
      offscreen: (msg, { store }) => {
        if (msg.type === "make-url") reads.push([...store.chunks.values()].filter((c) => c.session === msg.id).length)
        return { url: "blob:x/" + msg.id, mime: "audio/webm" }
      },
    })
    const id = "google-meet-ccc-c1111"
    await bg.send(startMsg(id, Date.now() - MIN), bg.fromTab(5))
    const replies = await Promise.all([
      bg.send(chunk(id, 0), bg.fromTab(5)),
      bg.send({ type: "session-update", id, rev: 1, utterances: [], captionsOn: true }, bg.fromTab(5)),
      bg.send({ type: "session-end", id, reason: "page-closed", at: Date.now() }, bg.fromTab(5)),
    ])
    await settle()
    assert.deepEqual(replies, [{ ok: true }, { ok: true }, { ok: true }])
    assert.deepEqual(reads, [1], "the audio export did not read the chunk sent with the end, or read twice")
    assert.equal(bg.store.sessions.get(id).audio.chunks, 1)
    assert.deepEqual(bg.log.downloads.map((d) => d.filename.split(".").pop()).sort(), ["md", "webm"])
    // A chunk arriving after the export is refused for good, not stored, nothing exported again.
    const late = await bg.send(chunk(id, 1), bg.fromTab(5))
    await settle()
    assert.equal(late.fatal, true, JSON.stringify(late))
    assert.equal(stored(bg, id), 1)
    assert.equal(bg.store.sessions.get(id).audio.chunks, 1)
    assert.equal(bg.log.downloads.length, 2, "exported again")
    assert.deepEqual(reads, [1])
  }
  {
    // A chunk arriving while the export is running is refused too.
    let release
    const gate = new Promise((r) => (release = r))
    const bg = await loadBackground({ tabs: new Map([[5, () => ({ session: null })]]), beforeDownload: () => gate })
    const id = "google-meet-ddd-d1111"
    await bg.send(startMsg(id, Date.now() - MIN), bg.fromTab(5))
    const end = bg.send({ type: "session-end", id, reason: "page-closed", at: Date.now() }, bg.fromTab(5))
    await settle()
    const late = await bg.send(chunk(id, 0), bg.fromTab(5))
    release()
    await end
    await settle()
    assert.equal(late.fatal, true, JSON.stringify(late))
    assert.equal(stored(bg, id), 0)
    assert.equal(bg.log.downloads.length, 1, "control: the transcript only (no audio was stored)")
  }
})
