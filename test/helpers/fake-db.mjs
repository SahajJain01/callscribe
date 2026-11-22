// In-memory stand-in for src/shared/db.js with the same exports and the same per-call
// atomicity (each function is one "transaction"). Rows are deep-copied in and out, like
// IndexedDB's structured clone. background-env.mjs loads one copy per worker instance.
const clone = (v) => (v === undefined ? v : structuredClone(v))
export const store = { sessions: new Map(), chunks: new Map(), tombstones: new Map() }
// Each call settles a macrotask later, as an IndexedDB request does.
const tick = () => new Promise((r) => setImmediate(r))

export async function getSession(id) { await tick(); return clone(store.sessions.get(id)) }
export async function createSession(s) {
  await tick()
  if (store.tombstones.has(s.id)) return { result: "deleted", session: clone(s) }
  if (store.sessions.has(s.id)) return { result: "exists", session: clone(store.sessions.get(s.id)) }
  store.sessions.set(s.id, clone(s))
  return { result: "created", session: clone(s) }
}
export async function putSession(s) { await tick(); store.sessions.set(s.id, clone(s)) }
export async function updateSession(id, fn) {
  await tick()
  const cur = clone(store.sessions.get(id))
  if (!cur) return undefined
  const next = fn(cur)
  if (next !== false) store.sessions.set(id, clone(next || cur))
  return next === false ? cur : next || cur
}
export async function listSessions({ offset = 0, limit = 50, map = (s) => s } = {}) {
  await tick()
  const all = [...store.sessions.values()].sort((a, b) => b.startedAt - a.startedAt)
  return { sessions: all.slice(offset, offset + limit).map((s) => map(clone(s))), total: all.length }
}
export async function todoSessions() { await tick(); return [...store.sessions.values()].filter((s) => s.todo === 1).map(clone) }
export async function exportedBefore(before) { await tick(); return [...store.sessions.values()].filter((s) => s.exportDoneAt != null && s.exportDoneAt <= before).map((s) => s.id) }
export async function addChunk(id, seq, bytes, mime, check) {
  await tick()
  const s = clone(store.sessions.get(id))
  const verdict = check(s, store.tombstones.has(id))
  if (!verdict.ok) return verdict
  const key = id + "\u0000" + seq
  const old = store.chunks.get(key)
  store.chunks.set(key, { session: id, seq, bytes, mime })
  s.audio = s.audio || { chunks: 0, bytes: 0 }
  if (old) s.audio.bytes += bytes.length - old.bytes.length
  else { s.audio.chunks++; s.audio.bytes += bytes.length }
  s.audio.mime = mime
  s.updatedAt = Date.now()
  store.sessions.set(id, s)
  return { ok: true }
}
export async function getChunks(session) { await tick(); return [...store.chunks.values()].filter((c) => c.session === session).sort((a, b) => a.seq - b.seq) }
export async function deleteSession(id, { tombstone = true } = {}) {
  await tick()
  store.sessions.delete(id)
  if (tombstone) store.tombstones.set(id, { id, at: Date.now() })
  for (const [k, c] of store.chunks) if (c.session === id) store.chunks.delete(k)
}
export async function collectOrphanChunks() { await tick() }
export async function pruneTombstones() { await tick() }
export function db() { throw new Error("not in the fake") }
