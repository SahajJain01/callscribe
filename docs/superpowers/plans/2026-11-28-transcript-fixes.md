# Transcript and caption feed fixes (Plan 2 of the roadmap) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the six transcript defects the roadmap gives Plan 2: a replaced caption channel, a stream restart between two utterances, caches that stop working on very long calls, updates after an utterance's final, and the two faults of a session that carries a call on (lines sent again, lines stamped `00:00:00`).

**Architecture:** Eight tasks, run one after another. Task 1 is in the page script. Tasks 2 to 5 are in `src/shared/merge.js` and must not overlap. Task 6 is in `src/shared/format.js`. Each of the six has its failing tests first and its docs in the same task. Task 7 runs every gate once. Task 8 merges to `main`, which is live in Sahaj's Chrome, and needs his word.

**Tech Stack:** Plain MV3 Chrome extension JS, no build step, no dependencies. Unit tests: `node --test` (484 tests at the start, `npm test`). e2e: headless Chromium 145 and Chrome for Testing 157 over CDP (`npm run e2e` = `node test/e2e/all.mjs`).

**Spec:** `docs/superpowers/plans/2026-11-28-callscribe-roadmap.md` (items 1, 5, 6, 7, 8, 9) and the rows of `docs/open-issues.md` each task names. The findings are argued in the audit reports, gitignored, on this machine: `/home/acer/repos/callscribe/.superpowers/audit/2026-11-22/transcript.md` (TR-04, TR-06, TR-07), `lifecycle.md` (LC-8), and `/home/acer/repos/callscribe/.superpowers/sdd/2026-11-22-audit-fixes-round-2/task-3-review-r1.md` (N1, N2: updates after a final). Where this plan and a report differ, the plan wins.

**Planner's prototype (optional reading):** every rule below was applied to a scratch copy of 447ee6c and run with every new test: 516 tests green on Node 22.15.0, 24.11.0 and 26.12.1, and each new test fails on 447ee6c unless this plan calls it a guard. The diff, the tests and the probes that reproduced each item are in `/home/acer/repos/callscribe/.worktrees/subagent-work-default-w77-8fe95f/.superpowers/plan2-prototype/` (gitignored; it may be gone). The plan does not depend on it, and the build still goes test first.

## Global Constraints

- **Work only in your worktree.** `/home/acer/repos/callscribe` (the main checkout) is the unpacked extension Sahaj's Chrome runs: never edit, check out, reset or package there before Task 8. Don't touch `~/Downloads/CallScribe` or his Chrome profile before Task 8.
- **User decisions that stand:** the mic is not recorded while the mute state is unknown. A call is deleted 30 days after both downloads complete; never-exported calls are kept. A canceled download is not retried. The CC fallback only presses CC on and reads it, every 5 s, with no try cap.
- No new permissions in `manifest.json`, no dependencies, no network calls from the extension.
- Don't bump the version, don't write a zip into `store/`, don't push, don't publish. One Web Store release follows the whole roadmap.
- **Losing speech is worse than repeating it.** No rule here may drop a line to avoid a repeat; where a case is unsure, both lines are kept.
- Behaviour a user could notice changes in exactly these places, each named in its task: the caption feed keeps working after Meet replaces its caption channel (Task 1); fewer doubled lines in the cases of Tasks 2, 3 and 5; a second transcript of a carried-on call marks its early lines `~00:00:00` with one header line (Task 6); merging on calls past about 1,500 lines costs less (Task 4). Anything else that changes behaviour is out of scope: stop and report.
- Nothing new is stored: the utterances sent to the service worker keep exactly the fields they have today (Task 5 pins it).
- Existing tests are not weakened. One existing assertion changes, in Task 6 (`F6`, which pins the fault being fixed). Any other change to an existing assertion: stop and report.
- A guard test (one that passes on today's code) counts only once its mutant has failed it. Each task names its mutants; put them in a scratch copy (`git ls-files | xargs cp --parents -t <dir>`), never in the worktree.
- `src/page/meet-channels.js` runs in Meet's own JS world: it calls only the natives it captured at the top of the file (`call(map.get, ...)`, never `channels.get(...)`), and adds no global.
- Line numbers are from 447ee6c. Tasks 2 to 5 edit one file, so later ones shift: match by content.
- e2e suites run one invocation per background terminal call, with notify. No real-Meet rig and no virtual microphone before Task 8.
- When an e2e suite a task did not touch fails, rerun it once alone. If it fails again, run the same suite from a `git archive main` copy at the same load: a failure the base shares is reported, not fixed here.
- Style: IIFE content files, ES modules in `background/`, `shared/format.js` and `test/e2e/`, 2-space indent, no semicolons, double quotes. Match neighbouring code.
- Docs change with the behaviour, in the same task. A fixed item leaves `docs/open-issues.md`; an accepted one moves to `docs/known-gaps.md`.

## Decisions

| Decision | Whose | Value |
|---|---|---|
| Build order: transcript fixes second | Sahaj (card, 27 Nov) | This plan follows groundwork (merged, `main` 447ee6c). |
| Web Store releases | Sahaj (card, 28 Nov) | "One when everything is built". Nothing here is packaged for upload. |
| Test calls | Sahaj (card, 27 Nov) | "Meet test calls OK; Slack stays on the fake page". Task 8 is one solo Meet call. |
| Merge to `main`, reload his extension, run the test call | **Pending: Sahaj** | Asked on a card at Task 8. Only his answer counts. |
| TR-04: where the fix lives | Planner | In the page script only: a channel counts as current from the moment it is reported open, and only the current channel's close is reported. The audit's one-line fix (report the close only for the newest channel created) hides the close of the open channel while its replacement is still connecting; Task 1's mutant shows it. The adapter's subscription rules are not touched: they are roadmap item 4 (P7). |
| TR-06: how far to look | Planner | The speaker's latest four lines. The latest keeps today's rule (same opening). An older one is carried on only by the same utterance id: a plain scan would let a new sentence that opens like an old unfinished line overwrite it. |
| TR-07: which caches | Planner | Both. The audit names the alignment cache; the token-key cache (8,192 texts) overflows the same way past about 4,100 lines per source, and with only the alignment cache sized a pass over 5,000 lines per source still cost 190 ms. Each cache keeps its floor and its clear-when-full rule. |
| Updates after a final | Planner | Built now, tests first, although Meet has not been seen to send one (roadmap item 8). Rule: equal finals are one line and differing finals are two, judged on the finals as they stand now, not as they first arrived. |
| A carried-on session's skip key | Planner | A per-line `ref` from the trackers plus the text, instead of speaker, start and text. Start and speaker can change after a line was stored (a copy split off, "You" given its name); the `ref` cannot. Not sent to the worker. |
| Early lines in a second transcript | Planner | `~00:00:00` and this header line, exactly: `- Lines marked ~00:00:00 were said before this part of the call began. The first part is in an earlier transcript.` A line counts as early from one full second before the session start. |
| Live check after the merge | Planner | The skill's real-Meet rig, feed checks only. Its CC press has done nothing since 2026-11-28 (Meet's captions tray moved), so no check here depends on page captions. Plan 4 repairs the rig. |

## Verified against 447ee6c (2026-11-28)

| Item | How | Result |
|---|---|---|
| 1, TR-04 | The audit's two adapter probes; a page probe with two tapped channels | Reproduced: no request after Meet's CC off; after a language change 0 of 24 captions kept and `active()` true. The page posts `dc-close` for the replaced channel. |
| 5, TR-06 | The audit's probe | Reproduced: three lines, the older utterance twice. |
| 6, TR-07 | Warm passes of `mergeSources`, CPU time, load 24 | Reproduced: 212 ms per pass at 5,000 lines per source and 463 ms at 10,000 (9.5 ms at 1,000). With both caches sized: 27 ms and 58 ms. |
| 7, LC-8 | `formatTranscript` with lines 2 min and 3 s before `startedAt` | Reproduced: both `00:00:00`, no mark. `test/transcript-audit-format.test.mjs:40` asserts exactly that. |
| 8, after a final | The round-2 reviewer's three sequences; 20,000 random sequences with and without `_release` | Reproduced: two identical lines in all three; 267 of 20,000 differ, 204 of them lose a text. With no update after a final, 0 of 20,000 differ. |
| 9, re-sent line | `main.js` in the content harness, a finalised session, a doubled-id line whose first id leaves | Reproduced: the second session sends the stored line again, 300 ms later in time. Same fault, wider: every page line stored as "You" is sent again once Meet shows the name. |

## Review Focus

1. **A normal call's first caption arrives a fraction of a second before the session's clock.** It must stay a plain `00:00:00` line with no new header line (Task 6, "under a second"; Task 8 checks a real export has no `~00:00:00`).
2. **The tab attaches late** (extension or tab reloaded mid-call) after caption channels came and went. It must be told about exactly the open channel of each label (Task 1, "attaches late").
3. **A short call in the same tab after a very long one.** The long call's caches must be let go (Task 4, "back to its floor").
4. **A call carried on twice** (two sleeps). The third session must send nothing the first two stored (Task 5, "carried on twice").
5. **Captions in a script without spaces across a stream restart.** The older utterance is still completed, not doubled (Task 2, "Japanese").

## Not in this plan

- Roadmap items 10 and 11 (a phrase held twice; Meet answering a duplicate request): accepted. Task 7 moves their rows to known-gaps.
- Item 4 (24 modelled orderings) and anything in `createCaptionStream`: P7, after P4's recorded orderings.
- TR-05 `selfName()`: P4 reads the tiles, P6 fixes.
- The `onSettings` row of `docs/open-issues.md` ("Groundwork": an error thrown inside it escapes as an unhandled rejection): not a transcript fault and owned by no plan yet. It stays in open-issues.
- A caption channel that outlives its replacement (the newer one closes first): never seen, and the same as today. Task 1 documents it; P4 logs whether Meet does it.

---

### Task 1: A replaced caption channel's late close is not reported (item 1, TR-04)

**Files:**
- Modify: `src/page/meet-channels.js:106` (comment), `:135-160` (`tap`)
- Modify: `test/helpers/page-env.cjs:129-139` (fake `RTCDataChannel`), `:156-160` (`createDataChannel`)
- Test: `test/page-hooks.test.cjs`, `test/meet-stream.test.cjs`
- Docs: `docs/open-issues.md` (TR-04 row), `docs/known-gaps.md`

**Problem.** `tap` puts every tapped channel into `channels` as soon as it is created, and posts `dc-close` for any tapped channel that closes. When Meet replaces its connection and the old channel's `close` comes after the new one's `open`, the adapter sets `open = false` (`google-meet.js:156-162`) while captions flow on the new channel: no request can go out again.

**Rule.** `channels` holds, per label, the channel last reported open. A channel enters it when the browser fires its `open` event, or in `tap` when it is already open; never while it is not open. On a trusted `close`: if the channel is the one in `channels`, it is removed and `dc-close` is posted; otherwise nothing is posted. `dc-send` and `dc-hello` keep reading `channels`, so a request goes to the open channel while a replacement is still connecting.

**Interfaces:**
- Produces (test harness only): fake `RTCDataChannel(label, state = "open")` with `opened()` (state `"open"`, fires a trusted `open`) and `closed()` (state `"closed"`, fires a trusted `close`); `createDataChannel(label, init)` passes `init && init.state`.
- The messages on the private channel do not change.

- [ ] **Step 1: harness.** The three additions above in `page-env.cjs`. `npm test` stays at 484.
- [ ] **Step 2: failing tests in `test/page-hooks.test.cjs`** (the file's `meet()` and `of`):
  - "meet channels: the old caption channel closing after its replacement opened posts no dc-close (TR-04)": `ch1` and `ch2` are `captions_v2` channels from two connections; control: two `dc-open`. Clear `p.fromPage`, `ch1.closed()`: `p.fromPage` is `[]`. A `dc-send` then lands on `ch2` (`ch2.sent.length === 1`, `dc-sent` `ok: true`). `ch2.closed()`: one `dc-close`, label `captions_v2`.
  - "meet channels: the open channel closing while its replacement is still connecting is reported, and requests reach it until then (TR-04)": `ch1` open, `ch2` created with `{ state: "connecting" }`: one `dc-open` in all. A `dc-send` lands on `ch1`, `ok: true`. After clearing, `dc-hello` gives one `dc-open`. After clearing, `ch1.closed()` then `ch2.opened()`: the message types are `["dc-close", "dc-open"]`, and a `dc-send` lands on `ch2`.
  - "meet channels: a content script that attaches late is told about the one open channel of each label": `captions_v2` created connecting then `opened()`; a `collections` channel; a second `captions_v2`, then the first `closed()`; a second `collections`, then the first `closed()`. No `dc-close` was posted. After clearing, `dc-hello` gives `dc-open` for `["captions_v2", "collections"]` (sorted), one each. The second `collections` `closed()`: one `dc-close`, label `collections`.
- [ ] **Step 3: failing tests in `test/meet-stream.test.cjs`,** the page script and the real stream wired together (`createPage` from `./helpers/page-env.cjs`; `meet` here is the file's adapter, and `reply` and `tagged` are its encoders). Helper `wired(t)`: `t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1e12 })`; a page from `createPage()` with `hostname` `meet.google.com`, `src/page/meet-channels.js` loaded and connected; `st = meet.createCaptionStream({ toPage: (m) => p.toPage(m), onUtterance: (u) => got.push(u.text), onName() {}, language: () => lang.v })` with `lang.v = "en-US"`; `pump()` does five rounds of `await p.flush()` then hands every new `p.fromPage` message to `st.handle`; `requests(ch)` decodes `ch.sent` with `P.decodeOutgoing` and keeps language requests with `seq >= 100000`; `receive(ch, buf)` is `p.fire(ch, new p.MessageEvent("message", { data: buf }))`. Helper `replaced(t)`: create `ch1`, pump, `st.start()`, pump, answer `ch1`'s request on `ch1`, pump (control: `st.active()`); create `ch2`, pump (control: `requests(ch2).length === 1`), answer it on `ch2`, pump; `ch1.closed()`, pump.
  - "TR-04: after Meet replaced its caption channel, Meet's CC off is still answered with a new request": `ch2.send(P.encodeLanguage(9, "").buffer)`, pump, `receive(ch2, reply(9))`, pump, `t.mock.timers.tick(1000)`, pump: `requests(ch2)` grew.
  - "TR-04: after Meet replaced its caption channel, a caption-language change is requested and captions come through": `lang.v = "vi-VN"`, `st.languageChanged()`, pump: the new requests on `ch2` ask for `["vi-VN"]`. Answer it, `receive(ch2, tagged(5, 1, "xin chào", "vi-VN"))`, pump: `got` is `["xin chào"]`.
- [ ] **Step 4:** run both files: all five fail (a `dc-close` in `p.fromPage`; `ch1.sent.length` 0; no new request).
- [ ] **Step 5: implement the rule** in `tap`; the comment at `:106` becomes "label -> the channel last reported open".
- [ ] **Step 6:** `npm test`: 489 pass, among them "no page-patchable built-in runs while a private-channel event is dispatched".
- [ ] **Step 7: mutant.** In a scratch copy, undo Step 5 and instead only move `post({ type: "dc-close", label })` inside the existing `if (... === ch)`: "the open channel closing while its replacement is still connecting" must FAIL and the other four pass.
- [ ] **Step 8:** `node test/e2e/all.mjs meet-timing slack`: `E2E: 2 of 2 passed`.
- [ ] **Step 9: docs.** Remove the TR-04 row from `docs/open-issues.md`. `docs/known-gaps.md`, "Not yet verified", a new entry: "**Caption channel replaced mid-call.** If Meet opens a new caption channel before the old one closes, CallScribe goes on with the new one. This has not been seen on a live call. Not handled: the newer channel closing while the older one is still open; the feed then counts as closed until a channel opens again, and the CC fallback takes over."
- [ ] **Step 10: commit.**

### Task 2: A stream restart between two utterances no longer doubles the older one (item 5, TR-06)

**Files:**
- Modify: `src/shared/merge.js:710-713` (constant), `:794` (call), `:871-882` (`_continued`)
- Create: `test/utterance-restart.test.cjs`
- Docs: `docs/open-issues.md` (TR-06 row), `docs/known-gaps.md`

**Problem.** After a restart, the first update under a new key is matched only against the speaker's latest line. Meet keeps an utterance unfinished for about 1.6 s after the next one starts; a restart in that window makes the older one's final a new line.

**Interfaces:**
- `_continued(device, epoch, id, text, t)`: `id` is the update's utterance id (`u.id`).
- `const CONTINUE_SCAN = 4`, next to `TWIN_MS`.

**Rule.** Walk the speaker's lines from the newest, at most `CONTINUE_SCAN` of them. Skip a line that is of this epoch, final, or last updated more than `RESTART_CONTINUE_MS` ago. A line that is left is the one carried on when its letters and the new text's start the same way (today's test: both at least 2 letters, one a prefix of the other) and, unless it is the speaker's newest line, the line is the one stored under this id in its own epoch (`this.byKey.get(`${e.epoch}|${device}|${id}`) === e`). The first such line wins; none: `undefined`.

- [ ] **Step 1: failing tests** in `test/utterance-restart.test.cjs`:

```js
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
```

  - "TR-06: a restart between two live utterances: each final completes its own line": on `twoLive()`, `add(1600, 3, 18, LONG + ".", true, 2)`, `add(1600, 4, 4, "over the river.", true, 2)`: texts are `[LONG + ".", "over the river."]`.
  - "TR-06: the same when the newer utterance's update comes first": `add(1600, 4, 4, ...)` then `add(1700, 3, 18, ...)`: the same two texts.
  - "TR-06: Japanese, where one character is one token": `add(0, 3, 9, "今日は新しい計画について話します", false, 1)`, `add(3000, 4, 1, "はい", false, 1)`, `add(4000, 3, 10, "今日は新しい計画について話します。", true, 2)`, `add(4100, 4, 2, "はい。", true, 2)`: texts are `["今日は新しい計画について話します。", "はい。"]`.
  - "TR-06: only the speaker's latest four lines are looked at": `add(0, 3, 5, "So the plan is good", false, 1)`, then `add(100 + i, 10 + i, 1, "Line " + i, false, 1)` for `i` 0 to 3, then `add(5000, 3, 6, "So the plan is good for now.", true, 2)`: 6 lines. With `i` 0 to 2 instead: 4 lines, the first `"So the plan is good for now."`.
  - Guard, "after a restart, a new utterance that opens like an older unfinished line of another id is its own line": `add(0, 3, 5, "So the plan is good", false, 1)`, `add(3000, 4, 1, "Yes.", false, 1)`, `add(4000, 9, 1, "So", false, 2)`, `add(4500, 9, 2, "So what about lunch today then?", true, 2)`: texts are `["So the plan is good", "Yes.", "So what about lunch today then?"]`.
  - Guard, "an older line of the same id is not carried on once it is final, or 15 s after its last update": (a) `add(0, 3, 5, "So the plan is good.", true, 1)`, `add(1000, 4, 1, "Yes.", false, 1)`, `add(3000, 3, 1, "So", false, 2)`: three lines, the last `"So"`. (b) `add(0, 3, 5, "So the plan is good", false, 1)`, `add(1000, 4, 1, "Yes.", false, 1)`, `add(15001, 3, 6, "So the plan is good for now.", true, 2)`: three lines.
- [ ] **Step 2:** run it: the first four fail (three lines; five lines), the two guards pass.
- [ ] **Step 3: implement.**
- [ ] **Step 4:** `npm test`: 495 pass.
- [ ] **Step 5: mutants.** (a) Drop the same-id condition: the first guard must FAIL. (b) Drop the `e.final` skip: the second guard must FAIL.
- [ ] **Step 6: docs.** Remove the TR-06 row. `docs/known-gaps.md`, "Not yet verified", a new entry: "**Caption stream restarts.** When Meet restarts the caption stream (CC pressed in Meet, a new request answered), an unfinished line is carried on by the new stream: the speaker's latest line when the next update starts the same way, an older one (up to four back) only when the update has the same utterance id. Whether Meet keeps utterance ids across a restart has not been checked on a live call; if it does not, an older unfinished line stays as it was and its last words are missing."
- [ ] **Step 7: commit.**

### Task 3: An update after a final neither doubles a line nor loses a final (item 8)

**Files:**
- Modify: `src/shared/merge.js:759-773` (`add`, the several-ids branch), `:887-908` (`_update`), `:932-939` (`_settle`), `:962-990` (`_split`), `:1004-1036` (`_refold`), plus a new `_rejoin`
- Create: `test/utterance-after-final.test.cjs`
- Docs: `docs/open-issues.md` (the row "If Meet ever sends an update after an utterance's final"), `docs/known-gaps.md` ("Feed lines delivered twice")

**Problem.** On a line fed under several ids (`e.keys`): (N1) an id's final flag is set once and never cleared, and a split by differing finals is for good, so a copy that repeats a second final one step behind ends as a second, identical line; (N2) once every id is final the per-id texts are released and read as the line's text, so a later rewrite under one id silently rewrites the others' finals too, and a final is lost. A line with one id already takes updates after its final (`merge.js:783-789`); that path is not touched.

**Interfaces:**
- `_update(e, key, text, final, t, higher)`: `higher` is true when this version is above the last one seen under `key`.
- An entry split off by finals carries `finalFrom` (the line it left). New `_rejoin(s) -> boolean`.

**Rules.**
1. **The final flag follows the latest version.** A higher version that is not final clears the id's `final` and its `finalOrder`; a later final sets both anew. The same version delivered again never clears it.
2. **Release is memory only.** Before an update changes a released line (its text differs from the line's, or rule 1 clears a flag), every id gets its own text back (`_unrelease`). An update that changes nothing leaves the line released and writes no per-id text.
3. **A split by finals is judged on the finals as they stand.** After every settle of the split-off entry or of the line it left, the entry rejoins the line when each of the two has at least one live final and all live finals of both have the same letters. Rejoining does what `_refold` does today from `this._unrelease(s)` on; share that code. In it, the line's `finalSplits` entry for the rejoined entry goes, and every entry that moves to the line (`splits`, `finalSplits`) points at the line (`splitFrom`, `finalFrom`).
4. **Joining a finals split.** A later id with the same final joins an existing split-off entry only while that entry's text still has those letters.
5. Without an update after a final nothing changes: `test/utterance-twins.test.cjs` and the fixture replay in `test/meet-proto.test.cjs` pass untouched.

- [ ] **Step 1: failing tests** in `test/utterance-after-final.test.cjs`. Steps are `[t, id, version, text, final]`, device `"d"`, epoch 0, `play(steps, Tracker = UtteranceTracker)` feeds them to `new Tracker(() => 0)` with `tr.add(u, t)`, `texts(tr)` is the snapshot's texts. `GO = "I think we should go."`, `HOME = "I think we should go home now."`. Every sequence opens with `[0, "A", 1, "I think", false], [100, "B", 1, "I think", false]` unless shown.

| Test | Steps after the opening | Expected |
|---|---|---|
| "a copy that repeats a second final one step behind ends as one line" | `[300,"A",2,GO,true] [400,"B",2,"I think we should",false] [500,"A",3,HOME,true] [600,"B",3,GO,true] [700,"B",4,HOME,true]` | texts `[HOME]`; `view()[0].live === false` |
| "an id reopened after its final, and its copy, end as one line" | `[300,"A",2,GO,true] [400,"A",3,"I think we should go home",false] [500,"B",2,GO,true] [600,"A",4,HOME,true] [700,"B",3,"I think we should go home",false] [800,"B",4,HOME,true]` | texts `[HOME]` |
| "a final corrected to a shorter one, and its copy, end on the shorter text once" | `[300,"A",2,HOME,true] [400,"A",3,GO,true] [500,"B",2,HOME,true] [600,"B",3,GO,true]` | texts `[GO]` |
| "a later version that is not final makes a doubled-id line live again" | `[300,"A",2,GO,true] [350,"B",2,GO,true] [400,"A",3,"I think we should go home",false] [450,"B",3,"I think we should go home",false]` | `view()` is one line, that text, `live: true` |
| "an id rewritten after both copies went final does not take the other id's final with it" | opening `[0,"A",1,"I more",false] [100,"B",1,"I more",false]`, then `[300,"A",2,"I more.",true] [400,"B",2,"I more.",true] [600,"A",3,"I different.",true]` | texts `["I different.", "I more."]` |
| Guard, "a final delivered again at the same version changes nothing" | `[300,"A",2,GO,true] [400,"B",2,GO,true] [500,"A",2,GO,false] [600,"B",2,GO,false]` | `view()` is one line, `GO`, `live: false` |
| Guard, "without an update after a final, differing finals still split for good" | opening `[0,"A",1,"Yes",false] [100,"B",1,"Yes",false]`, then `[300,"A",2,"Yes.",true] [400,"B",2,"Yes, we can do that.",true] [500,"B",2,"Yes, we can do that.",true]` | texts `["Yes.", "Yes, we can do that."]` |

  Two seeded property tests (`prng` is the mulberry32 of `test/merge-long.test.cjs:9-16`):

```js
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
```

  - "1,000 utterances, each with a copy 0 to 3 updates behind, end exactly as without the copy": for `seed` 1 to 1000, `u = utterance(seed)`, `firstFinal = u.findIndex((x) => x[1])`; for each `lag` from 0 to 3 that is below `firstFinal` (the copy starts while the original is live), `texts(play(delivered(u, lag)))` deep-equals `texts(play(delivered(u, null)))`. Control at the end: at least 500 of the utterances had an update after their first final, and at least 2,500 runs were compared.
  - "3,000 random three-id sequences with updates after finals: releasing texts never changes the letters exported": `class Unreleased extends UtteranceTracker { _release() {} }`; `TEXTS = ["I", "I more", "I more words", "I more words here.", "I different.", "I different thing now.", "I more."]`. For `seed` 1 to 3000 with `rand = prng(seed)`: `n = 4 + Math.floor(rand() * 8)` steps; each step draws, in this order, the id `"k" + (1 + Math.floor(rand() * 3))`, `t += Math.floor(rand() * 300)`, the id's next version (from 1), the text `TEXTS[Math.floor(rand() * TEXTS.length)]`, and `final = rand() < 0.45`. The snapshot texts, each lowercased with everything but `a-z` removed, are deep-equal for `play(steps)` and `play(steps, Unreleased)`. (Letters, not exact text: a released id reads with the line's punctuation, which is accepted.)
- [ ] **Step 2:** run it: the five fixed tests and both property tests fail, the two guards pass.
- [ ] **Step 3: implement rules 1 to 4.**
- [ ] **Step 4:** `npm test`: 504 pass. `test/utterance-twins.test.cjs` is unchanged (`git diff --stat` shows no line of it).
- [ ] **Step 5: mutants.** (a) Clear the final flag on any non-final update, whatever its version: the first guard must FAIL. (b) Let `_rejoin` accept whenever the two texts start the same way, without the equal-finals condition: the second guard must FAIL.
- [ ] **Step 6: docs.** Remove the row from `docs/open-issues.md`. `docs/known-gaps.md`, "Feed lines delivered twice", "Different finals": after "exported as two lines" add that if Meet later sends another final under one of them and the finals then agree, the two become one line again, and that Meet has not been seen to send an update after a final. Add one sentence to "Still merged" or after it: a later version that is not final makes a line live again, as on a line with one id.
- [ ] **Step 7: commit.**

### Task 4: The merge caches hold one pass of a very long call (item 6, TR-07)

**Files:**
- Modify: `src/shared/merge.js:191` (the `stats` comment), `:206-223` (`lineKeys`), `:290-306` (`alignTexts`), `:407-512` (`mergeSources`)
- Create: `test/merge-cache.test.cjs`
- Docs: `docs/open-issues.md` (TR-07 row), `docs/known-gaps.md` ("Very long calls")

**Problem.** `keyCache` clears at 8,192 texts and `alignCache` at 4,096 alignments. A pass over a long call needs more than that, so each cache empties inside every pass and every pass repeats all the work.

**Interfaces:**
- `const KEY_CACHE_MIN = 8192`, `const ALIGN_CACHE_MIN = 4096`.
- `mergeSources(feed, dom, stats)`: a `stats` object also gets `keyed` (texts tokenised in this pass, added to what it holds), `cacheSize` and `cacheCap` (the alignment cache's entries and limit when the pass ended). `cells` is unchanged.

**Rule.** Only a pass that has both sources (past the two early returns) touches the limits. At its start the key cache's limit becomes `max(KEY_CACHE_MIN, 2 * (feed.length + dom.length))`. At its end the alignment cache's limit becomes `max(ALIGN_CACHE_MIN, 2 * lookups)`, where `lookups` counts this pass's `alignTexts` calls for cacheable texts, hits and misses alike. Each cache still clears whole when a new entry finds it at its limit. `longKeys` is not touched.

- [ ] **Step 1: failing tests** in `test/merge-cache.test.cjs` (a file of its own, so the caches start empty):

```js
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
```

  - "TR-07: on a 4,500-line call a pass repeats no work, and a new line costs only itself": `c = call(4500)`. First pass: 4,500 lines out and `stats.cells > 100000` (controls). A second pass. Third pass: `cells === 0` and `keyed === 0`. Then `pass(oneMore(c, "one more line said after all of that"))`: `keyed === 2` and `0 < cells <= 2000`.
  - "TR-07: after a long call the alignment cache goes back to its floor": `c = call(4500, 9)`, three passes; the third has `cacheCap > 4096` and `cacheSize > 4096` (control). `pass(call(20, 2))`, then `pass(call(20, 3))`: `cacheCap === 4096` and `cacheSize < 200`.
- [ ] **Step 2:** run it: the first fails on "the third pass aligned again", the second on its control.
- [ ] **Step 3: implement.**
- [ ] **Step 4:** `npm test`: 506 pass. `test/merge-long.test.cjs` is unchanged and still green (its `cells` and `votes` bounds).
- [ ] **Step 5: measure for the docs.** A throwaway script outside the worktree: with `call(n)` as above for `n` of 1,000, 2,000, 5,000 and 10,000, three passes, then `process.cpuUsage()` around ten more; print CPU ms per pass and `os.loadavg()[0]`. Run it on the branch and on a `git archive main` copy. The planner's figures at load 24: `main` 9.5, 16.6, 212 and 463 ms; with the fix 11, 21, 27 and 58 ms. If yours at 5,000 is above 80 ms, stop and report.
- [ ] **Step 6: docs.** Remove the TR-07 row. `docs/known-gaps.md`, "Very long calls": the sub-bullet that begins "The alignment cache holds 4,096 entries" is replaced by what is true now: both caches grow with the call (token keys: twice the lines; alignments: twice what the last pass looked up), so a pass repeats only what changed; your measured figures at the four sizes with the date and load; when a cache fills with old versions of lines that changed, it is emptied and the next pass does all the work once (the first-pass cost, measured at the same sizes); the merge is still not incremental, so a pass costs time in proportion to the call. Keep the other sub-bullets.
- [ ] **Step 7: commit.**

### Task 5: A session that carries a call on sends only what the earlier ones did not store (item 9)

**Files:**
- Modify: `src/shared/merge.js` (`CaptionTracker`: constructor `:538-546`, the new entry at `:572`; `UtteranceTracker`: constructor `:730-740`, the new entry at `:827`, `_split` at `:973`, `snapshot` at `:1085-1090`)
- Modify: `src/content/main.js:410-411` (`lineKey`), `:463-468` (`save`)
- Test: `test/content-main.test.cjs`, `test/transcript-merge.test.cjs`
- Docs: `docs/open-issues.md` (the row "A session that carries a call on can re-send a doubled-id line")

**Problem.** `lineKey` is speaker or device, start and text. A doubled-id line's start moves when a copy is split off or folded back, and a page line's speaker changes when "You" gets its name, so the next session takes a stored line for a new one and sends it again.

**Interfaces:**
- `CaptionTracker.snapshot()` and `UtteranceTracker.snapshot()` lines carry `ref`, a string: `"p1"`, `"p2"`, ... for page lines and `"f1"`, `"f2"`, ... for feed lines, counted per tracker. It never changes for a line. An entry split off a feed line (`_split`, both kinds) has the line's `ref`. `view()` lines carry none.
- `lineKey(u)` is `` `${u.ref}\u0000${u.text}` ``.
- The `utterances` of a `session-update` carry no `ref`; `s.stored` keeps them (the next session builds its skip set from it).

- [ ] **Step 1: failing tests in `test/content-main.test.cjs`,** after `finalisedMidCall`:

```js
// A call whose sessions the worker finalises one after another: finalise() ends the live one.
async function carried(adapterExtra = {}) {
  const hooks = {}
  const dead = new Set()
  const c = createContent({
    adapter: { captionContainer: ".captions", captionRows: () => [],
      createCaptionStream(cb) { Object.assign(hooks, cb); return { active: () => true, start() {}, stop() {}, tick() {}, handle() {} } }, ...adapterExtra },
    reply: (m) => (dead.has(m.id) && m.type === "session-update" ? FINALIZED : { ok: true }),
  })
  await c.flush()
  c.state.inCall = true
  c.advance(1000); await c.flush()
  const ids = () => c.ofType(c.sent, "session-start").map((m) => m.session.id)
  const wait = async (s) => { for (let i = 0; i < s; i++) { c.advance(1000); await c.flush() } }
  const last = (id) => c.ofType(c.sent, "session-update").filter((m) => m.id === id).at(-1).utterances
  const finalise = async () => { dead.add(ids().at(-1)); await wait(6) }
  const say = (id, version, text, final) => hooks.onUtterance({ id, version, text, device: "d1", final: !!final })
  return { c, ids, wait, last, finalise, say }
}
```

  - "a doubled-id line the first session stored is not sent again when its start moves": `say(1, 1, "I think we should ship")`, `c.advance(300)`, `say(2, 1, "I think we should ship")`, `c.advance(300)`, `say(2, 2, "I think we should ship it.", true)`, `wait(4)`; control: the first session's last update holds `["I think we should ship it."]`. `const pending = finalise()`, `say(1, 2, "I think we should ship it on Friday.", true)`, `await pending`: two sessions (control), and the second one's last update holds `["I think we should ship it on Friday."]`.
  - "page lines stored as 'You' are not sent again once Meet shows your name": `carried({ captionsOn: () => true, createCaptionStream: undefined, captionRows: () => rows })`; push `{ key: {}, speaker: "You", text: "First thing I said." }`, `wait(2)`, push `live = { key: {}, speaker: "You", text: "Second thing" }`, `wait(4)` (control: both stored under "You"). `finalise()` started, then `live.speaker = "Sahaj"`, `live.text = "Second thing I said."`, awaited: the second session's last update is `[["Sahaj", "Second thing I said."]]` as `[speaker, text]`.
  - Guard, "a call carried on twice: the third session sends nothing the first two stored": `say(1, 1, "Stored by the first session.", true)`, `wait(4)`; finalise with `say(2, 1, "Stored by the second session.", true)` in between; `wait(4)`; finalise with `say(3, 1, "Only the third session has this.", true)` in between: three sessions, and the third one's last update holds `["Only the third session has this."]`.
  - Guard, "a line still growing when the first session ended is sent again in full; the same words said again later are sent": `say(1, 1, "Yes.", true)`, `say(2, 1, "So the plan")`, `wait(4)`; finalise with `say(2, 2, "So the plan is to ship on Friday.", true)` in between; `wait(1)`, `say(3, 1, "Yes.", true)`, `wait(4)`: the second session's last update holds `["So the plan is to ship on Friday.", "Yes."]`.
  - Guard, "what the worker stores has no ref field": after `say(1, 1, "Hello.", true)` and `wait(4)`, the keys of the first stored utterance, sorted, are `["device", "end", "speaker", "start", "text"]`.
- [ ] **Step 2: failing test in `test/transcript-merge.test.cjs`,** "snapshot lines carry a ref that outlives splits, renames and text changes": a feed tracker on a settable clock: id 1 `"I think we should ship"` at 0, id 2 the same at 300 (`ref` of the one line noted), id 2 final `"I think we should ship it."` at 600, id 1 final `"I think we should ship it on Friday."` at 900: both snapshot lines have that `ref`. Id 3 final `"Next."` at 5000: its `ref` differs. A page tracker: a row `"You"`, `"Hello"`, then the same row as `"Sahaj"`, `"Hello there"`: the `ref` is the same, and it is not the feed line's. Neither tracker's `view()[0]` has a `ref` key. `mergeSources([{ ref: "f9", speaker: "Unknown speaker 1", device: "d", text: "Hello there everyone", start: 0, end: 1000 }], [{ ref: "p9", speaker: "Bob", text: "Hello there everyone", start: 100, end: 1100 }])` gives `[["f9", "Bob"]]` as `[ref, speaker]`.
- [ ] **Step 3:** run both files: the three guards pass (nothing has a `ref` yet), the other three fail.
- [ ] **Step 4: implement.** The trackers' `ref`; `lineKey`; in `save`, the message's `utterances` are copies without `ref`, and `s.stored` gets the lines with it.
- [ ] **Step 5:** `npm test`: 512 pass.
- [ ] **Step 6: mutants.** (a) Build the skip set from `prev.stored` alone, without `prev.skip`: "carried on twice" must FAIL. (b) `lineKey` returns the text alone: "the same words said again later are sent" must FAIL. (c) Send the lines as they are: "no ref field" must FAIL.
- [ ] **Step 7:** `node test/e2e/all.mjs slack meet-timing export`: `E2E: 3 of 3 passed`.
- [ ] **Step 8: docs.** Remove the row from `docs/open-issues.md`. In `main.js`, the comment above `lineKey` says what the key is made of and why (start and speaker can change after a line was stored).
- [ ] **Step 9: commit.**

### Task 6: Lines from before a carried-on session are marked, not stamped `00:00:00` (item 7, LC-8)

**Files:**
- Modify: `src/shared/format.js:94-121` (`formatTranscript`)
- Test: `test/format.test.mjs`, `test/transcript-audit-format.test.mjs:40-43`
- Docs: `docs/open-issues.md` (LC-8 row), `docs/known-gaps.md` ("Sleep or a frozen tab mid-call"), `README.md:93-96`

**Problem.** A session that carries a call on starts its clock at the wake-up, but the lines the first session had not stored keep their real start. `clock()` clamps them to `00:00:00`, which reads as the start of the second audio file.

**Interfaces:**
- In `format.js`: `const EARLY_MS = 1000` and `const EARLY_NOTE = "- Lines marked ~00:00:00 were said before this part of the call began. The first part is in an earlier transcript."`
- A turn is early when `session.startedAt - turn.start >= EARLY_MS`. An early turn is written `~00:00:00`. When any turn is early, `EARLY_NOTE` is one header line, after the batch-estimate line when that is there and before the blank line and `---`. `turns()` and its signature do not change.

- [ ] **Step 1: failing tests in `test/format.test.mjs`.** `S = Date.UTC(2026, 10, 28, 3, 0, 0)`; `md(utterances)` formats `{ platformName: "Google Meet", startedAt: S, endedAt: S + 60000, utterances }`; `u(speaker, text, start, extra)` is `{ speaker, device: speaker, text, start: S + start, end: S + start + 1000, ...extra }`; `BATCH` is the existing line `"- Times marked ~ are estimates: those captions reached the page in a batch, not live."`
  - "LC-8: lines from before the session start are marked ~00:00:00 and explained": `[u("Ann", "two minutes before", -120000), u("Bob", "live across the wake", -3000), u("Ann", "after", 10000)]`: the output includes ``"**Ann** `~00:00:00`\ntwo minutes before"``, ``"**Bob** `~00:00:00`\nlive across the wake"`` and ``"**Ann** `00:00:10`\nafter"``; exactly one line equals `EARLY_NOTE`, it comes before `---`; `BATCH` is absent.
  - "LC-8: a line that starts under a second before the session is a normal first line": `[u("Ann", "first words", -999), u("Bob", "next", 5000)]`: includes ``"**Ann** `00:00:00`\nfirst words"``, no `~` anywhere, no `EARLY_NOTE`. And `[u("Ann", "one second early", -1000)]` includes ``"`~00:00:00`"``.
  - "LC-8: batch estimates keep their own note; both notes show when both kinds are there": `[u("Ann", "before", -60000), u("Bob", "batch", 20000, { estimated: true })]`: both notes, and ``"**Bob** `~00:00:20`"``. `[u("Bob", "batch", 20000, { estimated: true })]` alone: `BATCH`, no `EARLY_NOTE`.
  - "LC-8: a turn that begins before the session and runs into it is one paragraph at ~00:00:00": `[u("Ann", "started before", -2000), u("Ann", "and went on", 500)]`: includes ``"**Ann** `~00:00:00`\nstarted before and went on"``.
- [ ] **Step 2: the one changed assertion.** `test/transcript-audit-format.test.mjs:40-43` pins the fault: its title becomes "F6 an utterance from before the session start renders ~00:00:00" and its regex ``/`~00:00:00`/``.
- [ ] **Step 3:** run both files: the four new tests and F6 fail.
- [ ] **Step 4: implement.**
- [ ] **Step 5:** `npm test`: 516 pass.
- [ ] **Step 6:** `node test/e2e/all.mjs meet-timing export`: `E2E: 2 of 2 passed` (`meet-timing` asserts that no time of a normal call is marked `~`).
- [ ] **Step 7: docs.** Remove the LC-8 row. `docs/known-gaps.md`, "Sleep or a frozen tab mid-call", first sub-bullet: add that the second session's transcript begins with whatever the first had not stored, shown as `~00:00:00` with a header line saying so, and repeats nothing the first stored except a line that was still being spoken (written again in full). `README.md`, "If Chrome or the tab crashes", after "the rest becomes a new entry with its own files": one sentence with the same fact in the README's words. In `README.md` "Limits", the `~` point stays as it is.
- [ ] **Step 8: commit.**

### Task 7: Every gate, once, on the finished branch

No code. Each run is its own background terminal call with notify. Report the last lines of each.

- [ ] **Step 1: the two accepted rows.** `docs/open-issues.md`, "Transcript": the two rows left ("A phrase a short on-page line holds twice", "If Meet answers both of two duplicate caption requests") move to `docs/known-gaps.md`, "Behaviour gaps", one entry each with the same facts; the "Transcript" heading and its empty table go. Check `docs/open-issues.md` no longer names TR-04, TR-06, TR-07 or LC-8.
- [ ] **Step 2:** `npm test` on Node 26, 22.15.0 and 24.11.0 (binaries from `https://nodejs.org/dist/`, as in the groundwork plan, Task 1 Step 1): exit 0 on all three, 516 tests.
- [ ] **Step 3:** `npm run e2e`: `E2E: 8 of 8 passed`. Then `npm run e2e:crash`: `E2E: 1 of 1 passed`.
- [ ] **Step 4:** `CHROME=$HOME/.hermes/tools/cft-157/chrome-linux64/chrome npm run e2e`: `E2E: 8 of 8 passed`.
- [ ] **Step 5: the packaged build.** `OUT=<scratch> sh store/package.sh`, unzip to `<scratch>/pkg`, `CALLSCRIBE_EXT=<scratch>/pkg node test/e2e/all.mjs slack meet-timing export`: `E2E: 3 of 3 passed`. Delete the scratch zip.
- [ ] **Step 6: what changed.** `git diff --stat 447ee6c..HEAD -- src manifest.json` lists `src/page/meet-channels.js`, `src/shared/merge.js`, `src/shared/format.js`, `src/content/main.js` and nothing else.
- [ ] **Step 7: commit** the docs of Step 1. Report: branch, commits, each gate's result, the one changed assertion, each mutant's result, anything not done as written.

### Task 8: Merge to `main` and one real Meet call (needs Sahaj's word)

This task changes what Sahaj's Chrome runs. Do nothing in it until he has answered the card in Step 1. It is never handed to a subagent.

**Files:** none in the repo. Scripts: the live-speech-pipelines skill's `scripts/` (`with-virtual-mic.sh`, `meet-cc-toggle.mjs`, `read-callscribe-db.mjs`, `ext-errors.mjs`). Extension id in his Chrome: `endbjeocgmfoobgcjpdnfknahkondnmm`.

- [ ] **Step 1: ask, on one card.** "The transcript fixes (Plan 2) are built and their tests pass. May I merge them to main, reload CallScribe in your Chrome and run one 2-minute solo test call on your Google account? The call runs in a background window. Your real microphone is switched out for a virtual one that plays test speech, and switched back afterwards. I delete the call's two test files from Downloads/CallScribe when done." Choices: "Yes, go ahead" / "Merge only, no call" / "Not now". If the card times out, end the turn with the question under "Waiting on Sahaj". Don't merge.
- [ ] **Step 2: before touching anything.** No tab in his Chrome is in a call (no `meet.google.com` or `app.slack.com` target with a Leave button). No other job is using the PC's microphone or speakers (ask the coordinator; wait for "audio is free"). Note `pactl get-default-source`, and that source's volume and mute.
- [ ] **Step 3: merge and reload.** Note `main`'s commit. `git -C /home/acer/repos/callscribe merge --ff-only <branch>` (a merge commit if `main` has moved; the checkout's one uncommitted `.gitignore` line stays). Open the popup page as a background target over raw CDP, run `setTimeout(() => chrome.runtime.reload(), 50)`, open it again. This plan changes no manifest field, so prove the new build by its code: in the popup page, `fetch(chrome.runtime.getURL("src/shared/merge.js")).then((r) => r.text()).then((t) => t.includes("CONTINUE_SCAN"))` is `true`. `node ext-errors.mjs <id> --clear`.
- [ ] **Step 4: the call.** A 48 kHz mono WAV of at least 150 s of distinct sentences (text-to-speech), longer than the call so no sentence plays twice. One background terminal call with notify: `NOINJECT=1 bash with-virtual-mic.sh speech.wav node meet-cc-toggle.mjs <scratch>/live.json 60 100`. It hosts a solo Meet and speaks for 100 s. Its CC press at 60 s does nothing at present (its log says `cc at start {"button":"?","region":false}`): expected, and no check below needs it. Note the meeting code from its log.
- [ ] **Step 5: what must be true.** With `node read-callscribe-db.mjs <id> <meeting code> <scratch>/session.json`: one session for that code; at least 5 feed lines (they carry `device`) and no two of them with the same device, text and start; `audio.chunks` above 10; `audioLog` holds a `started` entry; `export.state` is `done`. In `~/Downloads/CallScribe`: the transcript and the audio file named in that session's `export.files`, both there; the transcript has no spoken sentence twice, an "Audio backup:" header line, no `~00:00:00` and no "said before this part of the call"; `ffmpeg -i <webm> -af volumedetect -f null -` reports a mean above -50 dB. `node ext-errors.mjs <id>` lists no error from this call. The default source, its volume and its mute equal Step 2's, and no `cs_` module is loaded.
- [ ] **Step 6: clean up.** Delete exactly those two files and that one session (the popup page's `{ type: "delete", id }`). Clear the extension's error list.
- [ ] **Step 7: if anything in Step 5 is false.** `git -C /home/acer/repos/callscribe revert --no-edit <main's commit from Step 3>..HEAD` (with `-m 1` for a merge commit), reload, confirm the `CONTINUE_SCAN` check is now `false`, and report what failed with the evidence. Don't fix forward on `main`. One exception: if the rig never got into the call (its log shows no join, or no speech reached Meet), that is the rig, not the build: retry once, then leave the merge in place and say plainly in the report that the build has had no live call yet and Plan 4's is the first.
- [ ] **Step 8: report** to Sahaj in one short message: merged or not, what the call showed, what was cleaned up.

## For the later plans

- **P4 (live-call check), from Plan 1's live call:** the rig's `meet-cc-toggle.mjs` no longer finds Meet's CC button (`cc at start {"button":"?","region":false}`, 2026-11-28), so the DOM/CC fallback has not been tested live since before groundwork. Repair its selectors (Meet's lazily loaded captions tray) before anything else, and rerun the page-caption half of groundwork Task 10.
- **P4, to measure for this plan:** whether Meet ever opens a second `captions_v2` before closing the first, and whether a replaced channel ever outlives its replacement (Task 1); whether utterance ids continue across a resubscription (Task 2 rests on it); whether Meet ever sends a version after a final, or the same version again (Task 3); one carried-on call (freeze the tab past the stale limit) to see the second transcript's `~00:00:00` lines and no repeats (Tasks 5 and 6).
- **P3 (export and storage):** this plan adds no stored field and does not touch `src/background/`, `src/shared/db.js`, `src/shared/lifecycle.js` or `src/offscreen/`. It does change `formatTranscript`'s header by one optional line.
- **Unowned:** the `onSettings` row in `docs/open-issues.md`, and the groundwork ledger's deferred minors (`test/e2e/export.mjs:254` fixed sleep before an exact size check, `:513` `kickSweep` ignoring its wait; `preflight()` not validating `E2E_SLOW`; `store/package.sh` with a missing version field). None is a transcript fault.
