// The offscreen document (src/offscreen/offscreen.js): it builds a blob URL of a call's audio for
// the service worker and frees it, on the worker's request or on its own after 15 minutes.
import { test } from "node:test"
import assert from "node:assert/strict"
import { resolveObjectURL } from "node:buffer"
import { loadOffscreen } from "./helpers/offscreen-env.mjs"

const ID = "google-meet-off-a1111"
const MIN = 60 * 1000
const makeUrl = (id = ID) => ({ target: "offscreen", type: "make-url", id })
const revoke = (url) => ({ target: "offscreen", type: "revoke", url })
const resolves = (url) => resolveObjectURL(url) !== undefined
// Every test mocks setTimeout: a URL left unfreed by a fault would otherwise hold Node open for
// the document's 15 minutes instead of failing the test.
const mockTimers = (t) => t.mock.timers.enable({ apis: ["setTimeout"] })

test("make-url: one blob from the session's chunks in seq order, typed by the first chunk without its codec", async (t) => {
  mockTimers(t)
  const off = await loadOffscreen()
  await off.putChunk(ID, 1, [3, 4])
  await off.putChunk(ID, 0, [1, 2])
  await off.putChunk("google-meet-off-b2222", 0, [9, 9, 9])
  const r = await off.send(makeUrl(), off.worker)
  assert.equal(r.replied, true)
  assert.equal(r.value.mime, "audio/webm")
  assert.equal(r.value.size, 4)
  const blob = resolveObjectURL(r.value.url)
  assert.ok(blob, "the URL resolves")
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [1, 2, 3, 4])
  assert.equal(blob.type, "audio/webm")
  assert.deepEqual(await off.send(revoke(r.value.url), off.worker), { replied: true, value: { ok: true } })
})

test("make-url for a session without chunks answers an error and makes no URL", async (t) => {
  mockTimers(t)
  const off = await loadOffscreen()
  await off.putChunk("google-meet-off-b2222", 0, [9, 9, 9])
  assert.deepEqual(await off.send(makeUrl(), off.worker), { replied: true, value: { error: "no chunks" } })
})

test("revoke frees the URL", async (t) => {
  mockTimers(t)
  const off = await loadOffscreen()
  await off.putChunk(ID, 0, [1, 2])
  const { value } = await off.send(makeUrl(), off.worker)
  assert.equal(resolves(value.url), true)
  assert.deepEqual(await off.send(revoke(value.url), off.worker), { replied: true, value: { ok: true } })
  assert.equal(resolves(value.url), false)
})

test("LC-6: a URL the worker never frees is freed by the document after 15 minutes, each URL on its own clock", async (t) => {
  mockTimers(t)
  const off = await loadOffscreen()
  await off.putChunk(ID, 0, [1, 2])
  const first = (await off.send(makeUrl(), off.worker)).value.url
  t.mock.timers.tick(10 * MIN)
  const second = (await off.send(makeUrl(), off.worker)).value.url
  const third = (await off.send(makeUrl(), off.worker)).value.url
  assert.deepEqual(await off.send(revoke(third), off.worker), { replied: true, value: { ok: true } })
  assert.equal(resolves(third), false)
  assert.equal(resolves(first), true)
  assert.equal(resolves(second), true)
  t.mock.timers.tick(5 * MIN - 1)
  assert.equal(resolves(first), true, "first still resolves 1 ms before its 15 minutes")
  t.mock.timers.tick(1)
  assert.equal(resolves(first), false, "first is freed at 15 minutes")
  assert.equal(resolves(second), true, "second keeps its own clock")
  t.mock.timers.tick(10 * MIN)
  assert.equal(resolves(second), false, "second is freed 15 minutes after it was made")
})

test("only the service worker is answered: nothing from a tab, another extension, or without the offscreen target", async (t) => {
  mockTimers(t)
  const off = await loadOffscreen()
  await off.putChunk(ID, 0, [1, 2])
  const { value } = await off.send(makeUrl(), off.worker)
  for (const sender of [off.tab, off.stranger]) {
    assert.deepEqual(await off.send(makeUrl(), sender), { replied: false })
    assert.deepEqual(await off.send(revoke(value.url), sender), { replied: false })
  }
  assert.deepEqual(await off.send({ type: "make-url", id: ID }, off.worker), { replied: false })
  assert.deepEqual(await off.send(null, off.worker), { replied: false })
  assert.equal(resolves(value.url), true, "the worker's URL still resolves")
  assert.deepEqual(await off.send(revoke(value.url), off.worker), { replied: true, value: { ok: true } })
})
