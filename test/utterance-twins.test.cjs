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

// Fix round 1 (task 3 review): refold both ways, finals decide, late old-id finals, end times,
// the write rule, and bounded comparison work.
const one = (seq, epoch = 1) => seq.map(([t, id, version, text, final, ep = epoch]) => [t, id, version, text, final, ep])
const playE = (seq) => {
  const tr = new UtteranceTracker(() => 0)
  for (const [t, id, version, text, final, epoch] of one(seq)) tr.add({ id, version, text, final, device: "d", epoch }, t)
  return tr
}

test("a copy that leads through an early-word revision ends as one line", () => {
  const tr = playE([
    [0, 1, 1, "I.", false], [250, 1, 2, "I think.", false], [500, 1, 3, "I think we", false],
    [600, 2, 1, "I.", false], [750, 1, 4, "I think we should", false], [850, 2, 2, "I think.", false],
    [1000, 1, 5, "I thought we should go", false], [1100, 2, 3, "I think we", false],
    [1250, 1, 6, "I thought we should go home now.", true], [1350, 2, 4, "I think we should", false],
    [1600, 2, 5, "I thought we should go", false], [1850, 2, 6, "I thought we should go home now.", true],
  ])
  assert.deepEqual(texts(tr), ["I thought we should go home now."])
  assert.equal(tr.twins, 1)
})

test("both copies rewritten shorter end on the shorter text", () => {
  const tr = playE([
    [0, 1, 1, "Then.", false], [100, 2, 1, "Then.", false],
    [400, 1, 2, "Then we go over the river and the boat goes", false], [500, 2, 2, "Then we go over the river and the boat goes", false],
    [900, 1, 3, "Ten, we go.", true], [1000, 2, 3, "Ten, we go.", true],
  ])
  assert.deepEqual(texts(tr), ["Ten, we go."])
})

// Two different utterances that open the same way stay one line until the second one's final.
function finalsDecide(first, partial, rest, last) {
  const seq = [[0, 1, 1, first, false], [900, 2, 1, partial, false], [1400, 2, 2, rest, false], [1700, 1, 2, first, true]]
  const tr = playE(seq)
  assert.equal(tr.snapshot().length, 1, "one line before the second final")
  tr.add({ id: 2, version: 3, text: last, final: true, device: "d", epoch: 1 }, 2600)
  assert.deepEqual(texts(tr), [first, last])
  assert.deepEqual(tr.snapshot().map((e) => e.start), [0, 900])
  assert.equal(tr.twins, 0)
  assert.deepEqual(tr.view().map((e) => e.live), [false, false])
}

test("a short answer and a longer sentence opening with it are two lines once both are final", () => {
  finalsDecide("Yes.", "Yes,", "Yes, we can do that", "Yes, we can do that.")
})

test("a one-word answer whose letters open the next sentence is its own line once both are final", () => {
  finalsDecide("No.", "No", "Now let's start", "Now let's start.")
})

test("a short sentence and a longer one sharing its first words are two lines once both are final", () => {
  finalsDecide("I think so.", "I think", "I think we should wait", "I think we should wait until Monday.")
})

test("with three ids, the two whose finals are equal end on one line", () => {
  const tr = playE([
    [0, 1, 1, "Yes.", false], [900, 2, 1, "Yes,", false], [1000, 3, 1, "Yes,", false],
    [1400, 2, 2, "Yes, we can do that", false], [1500, 3, 2, "Yes, we can do that", false],
    [1700, 1, 2, "Yes.", true], [2600, 2, 3, "Yes, we can do that.", true], [2800, 3, 3, "Yes, we can do that.", true],
  ])
  assert.deepEqual(texts(tr), ["Yes.", "Yes, we can do that."])
  assert.deepEqual(tr.snapshot().map((e) => e.start), [0, 900])
  assert.equal(tr.twins, 1)
})

test("copies with equal finals stay one line when the first goes final 1.5 s before the second", () => {
  const grow = ["I.", "I think.", "I think we", "I think we should", "I think we should go", "I think we should go home now."]
  const seq = []
  grow.forEach((x, k) => {
    const last = k === grow.length - 1
    seq.push([k * 250, 1, k + 1, x, last], [k * 250 + 100 + (last ? 1500 : 0), 2, k + 1, x, last])
  })
  const tr = playE(seq.sort((a, b) => a[0] - b[0]))
  assert.deepEqual(texts(tr), ["I think we should go home now."])
  assert.equal(tr.twins, 1)
  assert.equal(tr.view()[0].live, false)
})

test("a late final under an old id still completes a line a new stream carried on", () => {
  const tr = playE([
    [0, 1, 1, "So here", false, 1], [100, 2, 1, "So here", false, 1], [400, 1, 2, "So here this", false, 1],
    [600, 9, 1, "So here this key", false, 2],
    [700, 1, 3, "So here this key and more today.", true, 1], [800, 2, 3, "So here this key and more today.", true, 1],
  ])
  assert.deepEqual(texts(tr), ["So here this key and more today."])
  assert.equal(tr.view()[0].live, false)
})

test("a line's end never precedes its start after a split", () => {
  const tr = playE([
    [0, 1, 1, "Okay so we", false], [100, 1, 2, "Okay so we will", false],
    [1500, 2, 1, "Okay so.", true], [1700, 1, 3, "Okay, the river is wide here today.", false],
  ])
  assert.deepEqual(texts(tr), ["Okay, the river is wide here today.", "Okay so."])
  for (const e of tr.snapshot()) assert.ok(e.end >= e.start, JSON.stringify(e))
})

test("a stray short revision under the lagging id does not replace a long line", () => {
  const tr = playE([
    [0, 1, 1, "Okay.", false], [100, 2, 1, "Okay.", false],
    [400, 1, 2, "Okay so we will go over the river now", false], [500, 2, 2, "Okey.", false],
  ])
  assert.deepEqual(texts(tr), ["Okay so we will go over the river now"])
})

test("a long doubled utterance with one revised word costs bounded work", () => {
  const tr = new UtteranceTracker(() => 0)
  tr.stats = { cells: 0 }
  const w = Array.from({ length: 300 }, (_, i) => `w${i}`)
  const revised = (n) => (n < 20 ? w.slice(0, n) : [...w.slice(0, 10), "zzz", ...w.slice(11, n)]).join(" ")
  let t = 0
  for (let n = 2; n <= 300; n++) {
    tr.add({ id: 1, version: n, text: w.slice(0, n).join(" "), device: "d", epoch: 1 }, (t += 125))
    tr.add({ id: 2, version: n, text: revised(n), device: "d", epoch: 1 }, (t += 125))
  }
  assert.equal(tr.snapshot().length, 1)
  assert.ok(tr.stats.cells > 0, "no comparison counted")
  assert.ok(tr.stats.cells < 2000000, `${tr.stats.cells} comparison steps`)
})

test("the id a twin line's text came from may rewrite it shorter", () => {
  const tr = playE([
    [0, 1, 1, "Then.", false], [100, 2, 1, "Then.", false],
    [400, 1, 2, "Then we go over the river and the boat goes", false], [500, 2, 2, "Then we go over the river", false],
    [900, 1, 3, "Ten, we go.", false],
  ])
  assert.deepEqual(texts(tr), ["Ten, we go."])
})

test("the only live id of a line a new stream carried on may rewrite it shorter", () => {
  const tr = playE([
    [0, 1, 1, "So here", false, 1], [100, 2, 1, "So here", false, 1], [400, 1, 2, "So here this key and more", false, 1],
    [600, 9, 1, "So here this", false, 2], [900, 9, 2, "So, hero.", false, 2],
  ])
  assert.deepEqual(texts(tr), ["So, hero."])
})
