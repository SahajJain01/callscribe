// Updates after an utterance's final on a line fed under several ids (roadmap item 8). Meet has
// not been seen to send one; the rule is that equal finals are one line and differing finals two,
// judged on the finals as they stand now, and that releasing per-id texts is memory only.
const test = require("node:test")
const assert = require("node:assert/strict")
const { UtteranceTracker } = require("../src/shared/merge.js")

// Seeded PRNG (mulberry32), as in merge-long.test.cjs.
function prng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Steps are [t, id, version, text, final], all from device "d", epoch 0.
function play(steps, Tracker = UtteranceTracker) {
  const tr = new Tracker(() => 0)
  for (const [t, id, version, text, final] of steps) tr.add({ id, version, text, final, device: "d", epoch: 0 }, t)
  return tr
}
const texts = (tr) => tr.snapshot().map((e) => e.text)

const GO = "I think we should go."
const HOME = "I think we should go home now."
const OPENING = [[0, "A", 1, "I think", false], [100, "B", 1, "I think", false]]

test("a copy that repeats a second final one step behind ends as one line", () => {
  const tr = play([...OPENING, [300, "A", 2, GO, true], [400, "B", 2, "I think we should", false], [500, "A", 3, HOME, true],
    [600, "B", 3, GO, true], [700, "B", 4, HOME, true]])
  assert.deepEqual(texts(tr), [HOME])
  assert.equal(tr.view()[0].live, false)
})

test("an id reopened after its final, and its copy, end as one line", () => {
  const tr = play([...OPENING, [300, "A", 2, GO, true], [400, "A", 3, "I think we should go home", false], [500, "B", 2, GO, true],
    [600, "A", 4, HOME, true], [700, "B", 3, "I think we should go home", false], [800, "B", 4, HOME, true]])
  assert.deepEqual(texts(tr), [HOME])
})

test("a final corrected to a shorter one, and its copy, end on the shorter text once", () => {
  const tr = play([...OPENING, [300, "A", 2, HOME, true], [400, "A", 3, GO, true], [500, "B", 2, HOME, true], [600, "B", 3, GO, true]])
  assert.deepEqual(texts(tr), [GO])
})

test("a later version that is not final makes a doubled-id line live again", () => {
  const tr = play([...OPENING, [300, "A", 2, GO, true], [350, "B", 2, GO, true], [400, "A", 3, "I think we should go home", false],
    [450, "B", 3, "I think we should go home", false]])
  const v = tr.view()
  assert.equal(v.length, 1)
  assert.equal(v[0].text, "I think we should go home")
  assert.equal(v[0].live, true)
})

test("an id rewritten after both copies went final does not take the other id's final with it", () => {
  const tr = play([[0, "A", 1, "I more", false], [100, "B", 1, "I more", false], [300, "A", 2, "I more.", true],
    [400, "B", 2, "I more.", true], [600, "A", 3, "I different.", true]])
  assert.deepEqual(texts(tr), ["I different.", "I more."])
})

test("an entry split off by finals rejoins its line when the line's final changes, after a third id took its place", () => {
  // B leaves with HOME, then goes final STAY; C leaves with HOME as a new entry (B's no longer has
  // those letters). When A goes final STAY, A and B are one line again; C's HOME stays its own.
  const STAY = "I think we should stay."
  const tr = play([...OPENING, [200, "C", 1, "I think", false], [300, "A", 2, GO, true], [400, "B", 2, HOME, true],
    [500, "B", 3, STAY, true], [600, "C", 2, HOME, true], [700, "A", 3, STAY, true]])
  assert.deepEqual(texts(tr), [STAY, HOME])
})

test("a final delivered again at the same version changes nothing", () => {
  const tr = play([...OPENING, [300, "A", 2, GO, true], [400, "B", 2, GO, true], [500, "A", 2, GO, false], [600, "B", 2, GO, false]])
  const v = tr.view()
  assert.equal(v.length, 1)
  assert.equal(v[0].text, GO)
  assert.equal(v[0].live, false)
})

test("without an update after a final, differing finals still split for good", () => {
  const tr = play([[0, "A", 1, "Yes", false], [100, "B", 1, "Yes", false], [300, "A", 2, "Yes.", true],
    [400, "B", 2, "Yes, we can do that.", true], [500, "B", 2, "Yes, we can do that.", true]])
  assert.deepEqual(texts(tr), ["Yes.", "Yes, we can do that."])
})

// One utterance as Meet might send it: it grows, is sometimes revised shorter, goes final, and may go on after that.
const WORDS = "I think we should go home now and then call them back tomorrow morning about it".split(" ")
function utterance(seed) {
  const rand = prng(seed), out = []
  let n = 1 + Math.floor(rand() * 2)
  const steps = 4 + Math.floor(rand() * 6)
  for (let i = 0; i < steps; i++) {
    const final = i >= 2 && (i === steps - 1 || rand() < 0.3)
    out.push([WORDS.slice(0, n).join(" ") + (final ? "." : ""), final])
    n = Math.max(1, Math.min(WORDS.length, n + (rand() < 0.2 ? -1 : 1 + Math.floor(rand() * 3))))
  }
  return out
}
function delivered(u, lag) { // lag null: one id. Else a copy under id B, lag updates behind
  const steps = []
  for (let i = 0; i < u.length + (lag || 0); i++) {
    if (i < u.length) steps.push([150 * i, "A", i + 1, ...u[i]])
    if (lag !== null && i >= lag && i - lag < u.length) steps.push([150 * i, "B", i - lag + 1, ...u[i - lag]])
  }
  return steps
}

test("1,000 utterances, each with a copy 0 to 3 updates behind, end exactly as without the copy", () => {
  let afterFinal = 0, runs = 0
  for (let seed = 1; seed <= 1000; seed++) {
    const u = utterance(seed)
    const firstFinal = u.findIndex((x) => x[1])
    if (firstFinal < u.length - 1) afterFinal++
    const alone = texts(play(delivered(u, null)))
    for (let lag = 0; lag <= 3 && lag < firstFinal; lag++) {
      assert.deepEqual(texts(play(delivered(u, lag))), alone, `seed ${seed}, lag ${lag}`)
      runs++
    }
  }
  assert.ok(afterFinal >= 500, `${afterFinal} utterances had an update after their first final`)
  assert.ok(runs >= 2500, `${runs} runs compared`)
})

test("3,000 random three-id sequences with updates after finals: releasing texts never changes the letters exported", () => {
  class Unreleased extends UtteranceTracker {
    _release() {}
  }
  const TEXTS = ["I", "I more", "I more words", "I more words here.", "I different.", "I different thing now.", "I more."]
  const letters = (tr) => texts(tr).map((s) => s.toLowerCase().replace(/[^a-z]/g, ""))
  for (let seed = 1; seed <= 3000; seed++) {
    const rand = prng(seed)
    const n = 4 + Math.floor(rand() * 8)
    const versions = new Map(), steps = []
    let t = 0
    for (let i = 0; i < n; i++) {
      const id = "k" + (1 + Math.floor(rand() * 3))
      t += Math.floor(rand() * 300)
      const version = (versions.get(id) || 0) + 1
      versions.set(id, version)
      const text = TEXTS[Math.floor(rand() * TEXTS.length)]
      const final = rand() < 0.45
      steps.push([t, id, version, text, final])
    }
    assert.deepEqual(letters(play(steps)), letters(play(steps, Unreleased)), `seed ${seed}`)
  }
})
