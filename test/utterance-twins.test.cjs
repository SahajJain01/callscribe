// The same utterance delivered twice under two ids (seen live 2026-11-12: for two stretches of a
// call, every feed line was stored twice). Copies start together while the first is still live.
const test = require("node:test")
const assert = require("node:assert/strict")
const { UtteranceTracker } = require("../src/shared/merge.js")

const texts = (tr) => tr.snapshot().map((e) => e.text)

test("a copy under another id, interleaved with the original, is kept once", () => {
  let t = 1000
  const tr = new UtteranceTracker(() => t)
  tr.add({ id: 41, version: 1, text: "So here,", device: "d2" })
  t += 300
  tr.add({ id: 7, version: 1, text: "So here,", device: "d2" })
  t += 400
  tr.add({ id: 41, version: 2, text: "So here, this key.", device: "d2" })
  t += 200
  tr.add({ id: 7, version: 2, text: "So here, this", device: "d2" })
  t += 200
  tr.add({ id: 7, version: 3, text: "So here, this key.", device: "d2", final: true })
  tr.add({ id: 41, version: 3, text: "So here, this key.", device: "d2", final: true })
  assert.deepEqual(texts(tr), ["So here, this key."])
  assert.equal(tr.twins, 1)
})

test("a lagging copy never shortens the line", () => {
  let t = 0
  const tr = new UtteranceTracker(() => t)
  tr.add({ id: 1, version: 1, text: "Okay, that makes sense", device: "d" })
  t += 500
  tr.add({ id: 2, version: 1, text: "Okay,", device: "d" })
  assert.deepEqual(texts(tr), ["Okay, that makes sense"])
  t += 500
  tr.add({ id: 2, version: 2, text: "Okay, that makes sense that they also work upon.", device: "d", final: true })
  assert.deepEqual(texts(tr), ["Okay, that makes sense that they also work upon."])
})

test("the next utterance by the same person is not a copy", () => {
  let t = 0
  const tr = new UtteranceTracker(() => t)
  tr.add({ id: 1, version: 1, text: "Yeah.", device: "d", final: true })
  t += 800
  tr.add({ id: 2, version: 1, text: "Yeah, and also there's one more.", device: "d" })
  assert.deepEqual(texts(tr), ["Yeah.", "Yeah, and also there's one more."])
  assert.equal(tr.twins, 0)
})

test("the same words from another person are not a copy", () => {
  let t = 0
  const tr = new UtteranceTracker(() => t)
  tr.add({ id: 1, version: 1, text: "Ah, okay.", device: "a" })
  t += 300
  tr.add({ id: 2, version: 1, text: "Ah, okay.", device: "b" })
  assert.equal(tr.snapshot().length, 2)
})

test("an utterance starting well after the live one is not a copy", () => {
  let t = 0
  const tr = new UtteranceTracker(() => t)
  tr.add({ id: 1, version: 1, text: "We did.", device: "d" })
  t += 4000
  tr.add({ id: 2, version: 1, text: "We did.", device: "d" })
  assert.equal(tr.snapshot().length, 2)
})

// Folding is eager, so a new id that only opens like a live line is folded at first; once the two
// texts turn out to be different speech, the copy is split off again (audit TR-03).
const play = (seq) => {
  const tr = new UtteranceTracker(() => 0)
  for (const [t, id, version, text, final] of seq) tr.add({ id, version, text, final, device: "d", epoch: 1 }, t)
  return tr
}

test("a short sentence and the next one that opens with the same word are two lines", () => {
  const tr = play([
    [0, 3, 1, "I.", false], [300, 3, 2, "I think.", false], [700, 3, 3, "I think so.", false],
    [1500, 4, 1, "I.", false], [1800, 4, 2, "I mean.", false], [2200, 4, 3, "I mean we could ship it.", false],
    [2300, 3, 4, "I think so.", true], [3500, 4, 4, "I mean we could ship it on Friday.", true],
  ])
  assert.deepEqual(texts(tr), ["I think so.", "I mean we could ship it on Friday."])
  assert.equal(tr.twins, 0)
  assert.deepEqual(tr.snapshot().map((e) => e.start), [0, 1500])
})

test("a late revision of the older utterance does not replace the newer sentence", () => {
  const tr = play([
    [0, 5, 1, "So.", false], [900, 6, 1, "So.", false], [1300, 6, 2, "So the plan is to ship.", false],
    [2000, 6, 3, "So the plan is to ship on Friday.", true], [2100, 5, 2, "Sorry, so.", true],
  ])
  assert.deepEqual(texts(tr), ["Sorry, so.", "So the plan is to ship on Friday."])
  assert.deepEqual(tr.snapshot().map((e) => e.start), [0, 900])
})

test("a copy split off during a revision is folded back", () => {
  const tr = play([
    [0, 1, 1, "I think so and", false], [200, 2, 1, "I think", false], [400, 1, 2, "I thought so and then", false],
    [500, 2, 2, "Eye fought", false], [900, 2, 3, "I thought so and then we left.", true],
    [950, 1, 3, "I thought so and then we left.", true],
  ])
  assert.deepEqual(texts(tr), ["I thought so and then we left."])
})
