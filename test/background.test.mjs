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
