// TR-07 (audit 2026-11-22): the token-key cache (8,192 texts) and the alignment cache (4,096
// alignments) emptied inside every pass over a long call, so every pass repeated all the work.
// A file of its own: the caches start empty.
const test = require("node:test")
const assert = require("node:assert/strict")
const { mergeSources } = require("../src/shared/merge.js")

// Seeded PRNG (mulberry32): the same text on every run.
function prng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const WORDS = "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november oscar papa quebec romeo sierra tango uniform victor whiskey xray yankee zulu".split(" ")
// A call of n lines per source, three named speakers; the page writes each line without its full stop.
function call(n, seed = 1) {
  const rand = prng(seed), feed = [], page = []
  let t = 0
  for (let i = 0; i < n; i++) {
    const words = Array.from({ length: 8 + Math.floor(rand() * 10) }, () => WORDS[Math.floor(rand() * WORDS.length)]).join(" ")
    const speaker = ["Alice", "Bob", "Carol"][i % 3], dur = 400 * words.split(" ").length
    feed.push({ speaker, device: "d" + (i % 3), text: words + ".", start: t, end: t + dur })
    page.push({ speaker, text: words, start: t + 300, end: t + dur + 500 })
    t += dur + 800
  }
  return { feed, page, end: t }
}
const oneMore = (c, words) => ({ // the same call one line later
  feed: [...c.feed, { speaker: "Alice", device: "d0", text: words + ".", start: c.end, end: c.end + 2000 }],
  page: [...c.page, { speaker: "Alice", text: words, start: c.end + 300, end: c.end + 2500 }] })
const pass = (c) => { const stats = { cells: 0 }; const out = mergeSources(c.feed, c.page, stats); return { stats, out } }

test("TR-07: on a 4,500-line call a pass repeats no work, and a new line costs only itself", () => {
  const c = call(4500)
  const first = pass(c)
  assert.equal(first.out.length, 4500, "control: the page holds nothing the feed lacks")
  assert.ok(first.stats.cells > 100000, `control: the first pass aligned (${first.stats.cells} cells)`)
  pass(c)
  const third = pass(c)
  assert.equal(third.stats.cells, 0, "the third pass aligned again")
  assert.equal(third.stats.keyed, 0, "the third pass tokenised again")
  const more = pass(oneMore(c, "one more line said after all of that")).stats
  assert.equal(more.keyed, 2, "only the new line's two texts are tokenised")
  assert.ok(more.cells > 0 && more.cells <= 2000, `only the new line is aligned (${more.cells} cells)`)
})

test("TR-07: after a long call the alignment cache goes back to its floor", () => {
  const c = call(4500, 9)
  pass(c)
  pass(c)
  const third = pass(c).stats
  assert.ok(third.cacheCap > 4096, `control: the long call raised the limit (${third.cacheCap})`)
  assert.ok(third.cacheSize > 4096, `control: the long call filled past the floor (${third.cacheSize})`)
  pass(call(20, 2))
  const short = pass(call(20, 3)).stats
  assert.equal(short.cacheCap, 4096)
  assert.ok(short.cacheSize < 200, `the long call's alignments were let go (${short.cacheSize})`)
})
