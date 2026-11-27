// A caption stream restart (a new epoch) that falls between two of one person's utterances: Meet
// keeps an utterance unfinished for about 1.6 s after the next one starts, so the new stream's
// first update for the older one must still find it, not only the speaker's latest line (TR-06).
const test = require("node:test")
const assert = require("node:assert/strict")
const { UtteranceTracker } = require("../src/shared/merge.js")

const D = "spaces/s/devices/1"
const LONG = "Now, we are checking the second phase. Bananas are yellow, and the boat goes"
function tracker() {
  const tr = new UtteranceTracker(() => 0)
  const add = (t, id, version, text, final, epoch) => tr.add({ id, version, text, final, device: D, epoch }, t)
  return { add, texts: () => tr.snapshot().map((e) => e.text) }
}
function twoLive() { // the recorded fixture's u3 and u4: u3 is still unfinished when u4 starts
  const x = tracker()
  x.add(-5000, 3, 1, "Now!", false, 1)
  x.add(0, 3, 17, LONG, false, 1)
  x.add(100, 4, 1, "over.", false, 1)
  x.add(500, 4, 3, "over the river.", false, 1)
  return x
}

test("TR-06: a restart between two live utterances: each final completes its own line", () => {
  const x = twoLive()
  x.add(1600, 3, 18, LONG + ".", true, 2)
  x.add(1600, 4, 4, "over the river.", true, 2)
  assert.deepEqual(x.texts(), [LONG + ".", "over the river."])
})

test("TR-06: the same when the newer utterance's update comes first", () => {
  const x = twoLive()
  x.add(1600, 4, 4, "over the river.", true, 2)
  x.add(1700, 3, 18, LONG + ".", true, 2)
  assert.deepEqual(x.texts(), [LONG + ".", "over the river."])
})

test("TR-06: Japanese, where one character is one token", () => {
  const x = tracker()
  x.add(0, 3, 9, "今日は新しい計画について話します", false, 1)
  x.add(3000, 4, 1, "はい", false, 1)
  x.add(4000, 3, 10, "今日は新しい計画について話します。", true, 2)
  x.add(4100, 4, 2, "はい。", true, 2)
  assert.deepEqual(x.texts(), ["今日は新しい計画について話します。", "はい。"])
})

test("TR-06: only the speaker's latest four lines are looked at", () => {
  const five = tracker()
  five.add(0, 3, 5, "So the plan is good", false, 1)
  for (let i = 0; i <= 3; i++) five.add(100 + i, 10 + i, 1, "Line " + i, false, 1)
  five.add(5000, 3, 6, "So the plan is good for now.", true, 2)
  assert.equal(five.texts().length, 6)
  assert.equal(five.texts()[0], "So the plan is good")
  const four = tracker()
  four.add(0, 3, 5, "So the plan is good", false, 1)
  for (let i = 0; i <= 2; i++) four.add(100 + i, 10 + i, 1, "Line " + i, false, 1)
  four.add(5000, 3, 6, "So the plan is good for now.", true, 2)
  assert.equal(four.texts().length, 4)
  assert.equal(four.texts()[0], "So the plan is good for now.")
})

test("after a restart, a new utterance that opens like an older unfinished line of another id is its own line", () => {
  const x = tracker()
  x.add(0, 3, 5, "So the plan is good", false, 1)
  x.add(3000, 4, 1, "Yes.", false, 1)
  x.add(4000, 9, 1, "So", false, 2)
  x.add(4500, 9, 2, "So what about lunch today then?", true, 2)
  assert.deepEqual(x.texts(), ["So the plan is good", "Yes.", "So what about lunch today then?"])
})

test("after a restart, an update of another id that continues an older unfinished line is its own line", () => {
  const x = tracker()
  x.add(0, 3, 5, "So the plan is good", false, 1)
  x.add(3000, 4, 1, "Yes.", false, 1)
  x.add(4000, 9, 1, "So the plan is good for now.", true, 2)
  assert.deepEqual(x.texts(), ["So the plan is good", "Yes.", "So the plan is good for now."])
})

test("after a restart, an id reused for a new sentence does not overwrite an older unfinished line", () => {
  const x = tracker()
  x.add(0, 3, 5, "So the plan is good", false, 1)
  x.add(3000, 4, 1, "Yes.", false, 1)
  x.add(4000, 3, 1, "So", false, 2)
  x.add(4500, 3, 2, "So what about lunch today then?", true, 2)
  assert.deepEqual(x.texts(), ["So the plan is good", "Yes.", "So what about lunch today then?"])
})

test("an older line of the same id is not carried on once it is final, or 15 s after its last update", () => {
  const a = tracker()
  a.add(0, 3, 5, "So the plan is good.", true, 1)
  a.add(1000, 4, 1, "Yes.", false, 1)
  a.add(3000, 3, 1, "So", false, 2)
  assert.equal(a.texts().length, 3)
  assert.equal(a.texts()[2], "So")
  const b = tracker()
  b.add(0, 3, 5, "So the plan is good", false, 1)
  b.add(1000, 4, 1, "Yes.", false, 1)
  b.add(15001, 3, 6, "So the plan is good for now.", true, 2)
  assert.equal(b.texts().length, 3)
})
