import test from "node:test"
import assert from "node:assert/strict"

// The connection handling in src/shared/db.js on a stub of indexedDB.open. The data functions
// run on Chromium's real IndexedDB in the storage e2e suite (test/e2e/storage.mjs).

let n = 0
async function fresh() { // a new copy of db.js on a stub indexedDB.open; opened[] are its connections
  const opened = [], fail = { next: false }
  globalThis.indexedDB = { open() {
    const req = {}
    queueMicrotask(() => {
      if (fail.next) { fail.next = false; req.error = new Error("open failed"); return req.onerror() }
      req.result = { n: opened.length + 1, closed: false, close() { this.closed = true } }
      opened.push(req.result)
      req.onsuccess()
    })
    return req
  } }
  const m = await import(`../src/shared/db.js?fresh=${++n}`)
  return { db: m.db, opened, fail }
}

test("db() opens one connection and hands it out again", async () => {
  const { db, opened } = await fresh()
  const [a, b] = await Promise.all([db(), db()])
  assert.equal(a, b)
  assert.equal(await db(), a)
  assert.equal(opened.length, 1)
})

test("LC-7: after Chrome closes the connection on its own, the next call opens a new one", async () => {
  const { db, opened } = await fresh()
  const first = await db()
  assert.equal(typeof first.onclose, "function")
  first.onclose()
  const second = await db()
  assert.notEqual(second, first)
  assert.equal(opened.length, 2)
  assert.equal(await db(), second)
})

test("a version change closes the connection and the next call opens a new one", async () => {
  const { db, opened } = await fresh()
  const first = await db()
  first.onversionchange()
  assert.equal(first.closed, true)
  const second = await db()
  assert.notEqual(second, first)
  assert.equal(opened.length, 2)
})

test("a late close of an old connection does not drop the current one", async () => {
  const { db, opened } = await fresh()
  const first = await db()
  first.onversionchange()
  const second = await db()
  first.onclose && first.onclose()
  assert.equal(await db(), second)
  assert.equal(opened.length, 2)
})

test("a failed open is not cached", async () => {
  const { db, fail } = await fresh()
  fail.next = true
  await assert.rejects(db(), /open failed/)
  assert.equal((await db()).n, 1)
})
