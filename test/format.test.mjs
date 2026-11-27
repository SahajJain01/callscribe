import test from "node:test"
import assert from "node:assert/strict"
import { formatTranscript, fileBase, turns, clock } from "../src/shared/format.js"

const start = new Date(2026, 10, 4, 16, 5, 0).getTime()

// LC-4: the header says where the audio file starts when it started after the call did.
const withAudio = (audio) => ({
  platformName: "Google Meet", title: "x", startedAt: start, endedAt: start + 30 * 60000, audio: { chunks: 3, bytes: 9, mime: "audio/webm", ...audio },
  utterances: [{ speaker: "A", text: "hi", start: start + 13 * 60000, end: start + 13 * 60000 + 1000 }],
})
const audioLine = (md) => md.split("\n").filter((l) => l.startsWith("- Audio backup"))

test("audio that started 12 minutes into the call says so", () => {
  const md = formatTranscript(withAudio({ startedAt: start + 12 * 60000 }), { audioFile: "a.webm" })
  assert.deepEqual(audioLine(md), ["- Audio backup: a.webm (starts 00:12:00 into the call: subtract that from the times below)"])
})

test("audio that started with the call keeps the old line", () => {
  const old = "- Audio backup: a.webm (timestamps below match it)"
  for (const audio of [{}, { startedAt: start }, { startedAt: start + 1999 }]) {
    assert.deepEqual(audioLine(formatTranscript(withAudio(audio), { audioFile: "a.webm" })), [old], JSON.stringify(audio))
  }
  // From 2 s on the offset is stated.
  assert.deepEqual(audioLine(formatTranscript(withAudio({ startedAt: start + 2000 }), { audioFile: "a.webm" })),
    ["- Audio backup: a.webm (starts 00:00:02 into the call: subtract that from the times below)"])
  assert.deepEqual(audioLine(formatTranscript(withAudio({ startedAt: start + 12 * 60000 }), { audioFile: null })), ["- Audio backup: not saved"])
})

test("clock", () => {
  assert.equal(clock(3723000), "01:02:03")
})

test("file name is date, platform, title", () => {
  assert.equal(fileBase({ startedAt: start, platformName: "Google Meet", title: "Weekly sync: Q3/Q4" }), "2026-11-04_1605_Google-Meet_Weekly-sync-Q3Q4")
})

test("consecutive lines by one speaker merge into a turn", () => {
  const t = turns([
    { speaker: "A", text: "one", start: 0, end: 1000 },
    { speaker: "A", text: "two", start: 2000, end: 3000 },
    { speaker: "B", text: "three", start: 3500, end: 4000 },
  ])
  assert.deepEqual(t.map((x) => [x.speaker, x.text]), [["A", "one two"], ["B", "three"]])
})

test("estimated times are marked with ~ and explained; live times are not", () => {
  const md = formatTranscript({
    platformName: "Google Meet", title: "x", startedAt: start, endedAt: start + 600000,
    utterances: [
      { speaker: "A", text: "live", start: start + 5000, end: start + 6000 },
      { speaker: "B", text: "batched", start: start + 300000, end: start + 310000, estimated: true },
    ],
  })
  assert.match(md, /\*\*A\*\* `00:00:05`/)
  assert.match(md, /\*\*B\*\* `~00:05:00`/)
  assert.match(md, /Times marked ~ are estimates/)
})

test("transcript markdown", () => {
  const md = formatTranscript({
    platformName: "Slack huddle",
    title: "#design",
    startedAt: start,
    endedAt: start + 65000,
    audio: { chunks: 3 },
    utterances: [{ speaker: "Sahaj", text: "Hello", start: start + 5000, end: start + 6000 }],
  })
  assert.match(md, /^# #design/)
  assert.match(md, /Duration: 00:01:05/)
  assert.match(md, /Audio backup: 2026-11-04_1605_Slack-huddle_design\.webm/)
  assert.match(md, /\*\*Sahaj\*\* `00:00:05`\nHello/)
})

test("the audio line names the file that was actually saved (lifecycle F9)", () => {
  const s = { platformName: "Slack huddle", title: "#design", startedAt: start, endedAt: start + 65000, audio: { chunks: 3 }, utterances: [] }
  assert.match(formatTranscript(s, { audioFile: "2026-11-04_1605_Slack-huddle_design_ab3cd (1).ogg" }),
    /^- Audio backup: 2026-11-04_1605_Slack-huddle_design_ab3cd \(1\)\.ogg \(timestamps below match it\)$/m)
  const none = formatTranscript(s, { audioFile: null })
  assert.match(none, /^- Audio backup: not saved$/m)
  assert.doesNotMatch(none, /\.webm/)
})

// LC-8: a session that carries a call on starts its clock at the wake-up; lines the earlier
// session had not stored keep their real start, before this session's.
const S = Date.UTC(2026, 10, 28, 3, 0, 0)
const md = (utterances) => formatTranscript({ platformName: "Google Meet", startedAt: S, endedAt: S + 60000, utterances })
const u = (speaker, text, start, extra) => ({ speaker, device: speaker, text, start: S + start, end: S + start + 1000, ...extra })
const BATCH = "- Times marked ~ are estimates: those captions reached the page in a batch, not live."
const EARLY_NOTE = "- Lines marked ~00:00:00 were said before this part of the call began. The first part is in an earlier transcript."

test("LC-8: lines from before the session start are marked ~00:00:00 and explained", () => {
  const out = md([u("Ann", "two minutes before", -120000), u("Bob", "live across the wake", -3000), u("Ann", "after", 10000)])
  assert.ok(out.includes("**Ann** `~00:00:00`\ntwo minutes before"), out)
  assert.ok(out.includes("**Bob** `~00:00:00`\nlive across the wake"), out)
  assert.ok(out.includes("**Ann** `00:00:10`\nafter"), out)
  const ls = out.split("\n")
  assert.equal(ls.filter((l) => l === EARLY_NOTE).length, 1, out)
  assert.ok(ls.indexOf(EARLY_NOTE) < ls.indexOf("---"), out)
  assert.ok(!ls.includes(BATCH), out)
})

test("LC-8: a line that starts under a second before the session is a normal first line", () => {
  const out = md([u("Ann", "first words", -999), u("Bob", "next", 5000)])
  assert.ok(out.includes("**Ann** `00:00:00`\nfirst words"), out)
  assert.ok(!out.includes("~"), out)
  assert.ok(!out.split("\n").includes(EARLY_NOTE), out)
  assert.ok(md([u("Ann", "one second early", -1000)]).includes("`~00:00:00`"))
})

test("LC-8: batch estimates keep their own note; both notes show when both kinds are there", () => {
  const both = md([u("Ann", "before", -60000), u("Bob", "batch", 20000, { estimated: true })])
  const ls = both.split("\n")
  assert.ok(ls.includes(BATCH), both)
  assert.ok(ls.includes(EARLY_NOTE), both)
  assert.ok(both.includes("**Bob** `~00:00:20`"), both)
  const batchOnly = md([u("Bob", "batch", 20000, { estimated: true })]).split("\n")
  assert.ok(batchOnly.includes(BATCH))
  assert.ok(!batchOnly.includes(EARLY_NOTE))
})

test("LC-8: a turn that begins before the session and runs into it is one paragraph at ~00:00:00", () => {
  const out = md([u("Ann", "started before", -2000), u("Ann", "and went on", 500)])
  assert.ok(out.includes("**Ann** `~00:00:00`\nstarted before and went on"), out)
})
