// TR-01 / TR-02 (audit 2026-11-22): with Meet's CC on while the feed works, one person's long
// turn is one growing page line. mergeSources must find each short feed line inside it (not
// scattered over its common words), export that speech once, and cost linear time per pass.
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
const STOP = "the to we and of that a in it is for on this so you i be with".split(" ")
// About 400 words: frequent stopwords plus made-up content words, sentence ends every 8 to 20 words.
function vocabulary(rand) {
  const syl = "ka ri to me lo sa vin dor pel mu ta ne ro ba li su fe go".split(" ")
  const out = new Set()
  while (out.size < 380) out.add(syl[Math.floor(rand() * syl.length)] + syl[Math.floor(rand() * syl.length)] + (rand() < 0.5 ? syl[Math.floor(rand() * syl.length)] : ""))
  return [...out]
}
function prose(count, seed = 1) {
  const rand = prng(seed)
  const vocab = vocabulary(rand)
  const words = []
  let sentence = 8 + Math.floor(rand() * 13)
  for (let i = 0; i < count; i++) {
    let w = rand() < 0.45 ? STOP[Math.floor(rand() * STOP.length)] : vocab[Math.floor(rand() * vocab.length)]
    if (sentence === 0 || i === 0) w = w[0].toUpperCase() + w.slice(1)
    if (--sentence === 0) {
      w += "."
      sentence = 8 + Math.floor(rand() * 13)
    }
    words.push(w)
  }
  return words
}
// Feed lines: consecutive 12-word slices from word `from`, 400 ms a word. Page line: the words joined.
function turn(words, { from = 0, size = 12, joiner = " ", tail = [] } = {}) {
  const feed = []
  for (let i = from; i < words.length; i += size) {
    const j = Math.min(words.length, i + size)
    feed.push({ speaker: "Alice", device: "d1", text: words.slice(i, j).join(joiner), start: i * 400, end: j * 400 })
  }
  const all = words.concat(tail)
  const page = { speaker: "Alice", text: all.join(joiner), start: 0, end: all.length * 400 }
  return { feed, page }
}
const pageKept = (out, page) => out.some((l) => l.text === page.text)
const feedKept = (out) => out.filter((l) => l.device).length

test("a 1,500-word turn both sources hold is exported from the feed only", () => {
  const { feed, page } = turn(prose(1500))
  const out = mergeSources(feed, [page])
  assert.equal(pageKept(out, page), false, "the page line is exported next to the feed lines that hold it")
  assert.equal(feed.length, 125)
  assert.equal(out.length, 125)
  assert.equal(feedKept(out), 125)
})

test("a 500-word page line with a 7-word tail the feed lacks is exported once", () => {
  const { feed, page } = turn(prose(500, 2), { tail: "and that is all from me today".split(" ") })
  const out = mergeSources(feed, [page])
  assert.equal(out.length, 1, `${feedKept(out)} feed lines exported next to the page line`)
  assert.equal(out[0].text, page.text)
})

test("the feed started 100 words late into a 1,000-word turn", () => {
  const { feed, page } = turn(prose(1000, 3), { from: 100 })
  const out = mergeSources(feed, [page])
  assert.ok(pageKept(out, page), "the page line (the only source of the first 100 words) was dropped")
  assert.equal(feedKept(out), 0, "feed lines the kept page line holds are exported twice")
})

test("one pass over a 3,000-word turn stays linear", () => {
  const { feed, page } = turn(prose(3000, 4))
  const stats = { cells: 0 }
  const out = mergeSources(feed, [page], stats)
  assert.ok(stats.cells > 0, "no alignment counted")
  assert.ok(stats.cells <= 600000, `${stats.cells} alignment cells in one pass`)
  assert.equal(pageKept(out, page), false)
  assert.equal(feedKept(out), feed.length)
})

test("200 passes over a growing turn", () => {
  const words = prose(1400, 5)
  const stats = { cells: 0 }
  for (let pass = 0, n = 1000; pass < 200; pass++, n += 2) {
    const { feed, page } = turn(words.slice(0, n))
    mergeSources(feed, [page], stats)
  }
  assert.ok(stats.cells > 0, "no alignment counted")
  assert.ok(stats.cells <= 200 * 250000, `${stats.cells} alignment cells in 200 passes`)
})

test("a 600-character Japanese turn both sources hold is exported from the feed only", () => {
  const rand = prng(6)
  const chars = "のはがをにてでですますこれそれ私たち会議明日今日問題確認資料予定時間話しました思いますけど".split("")
  const toks = []
  let sentence = 8 + Math.floor(rand() * 13)
  while (toks.length < 600) {
    let c = rand() < 0.35 ? "のはがをにてで"[Math.floor(rand() * 7)] : chars[Math.floor(rand() * chars.length)]
    if (--sentence === 0) {
      c += "。"
      sentence = 8 + Math.floor(rand() * 13)
    }
    toks.push(c)
  }
  const { feed, page } = turn(toks, { joiner: "" })
  assert.equal(feed.length, 50)
  const out = mergeSources(feed, [page])
  assert.equal(pageKept(out, page), false, "the page line is exported next to the feed lines that hold it")
  assert.equal(feedKept(out), 50)
  assert.equal(out.length, 50)
})

test("a 12-word feed line inside a 150-word page line with a tail is dropped", () => {
  const words = prose(150, 7)
  const page = { speaker: "Alice", text: words.join(" "), start: 0, end: 60000 }
  for (const at of [0, 40, 69, 120]) {
    const feed = [{ speaker: "Alice", device: "d1", text: words.slice(at, at + 12).join(" "), start: at * 400, end: (at + 12) * 400 }]
    const out = mergeSources(feed, [page])
    assert.deepEqual(out.map((l) => l.text), [page.text], `feed line at word ${at} exported twice`)
  }
})
