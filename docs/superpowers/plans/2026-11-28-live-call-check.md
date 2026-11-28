# Live-call check (Plan 4 of the roadmap) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the real-Meet test rig into the repo, then measure on real Meet calls what the roadmap could only guess, and hand Plans 5 to 7 fixtures and written facts: caption language codes, the language switch-over, a non-English Meet UI, Chinese, Japanese and Thai captions, audio node counts on a long call, caption channel open and close order, replies to duplicate requests, updates after a final, overlay placement, the cost of the mute observer, and which tile `selfName()` picks.

**Architecture:** Ten tasks. Tasks 1 to 3 are code and run offline: three test-tooling faults, a pure analysis library with the recorded call of 2026-11-28 as its first fixture, and the rig itself (`test/live/`) with a headless self-test. Tasks 4 to 7 are live calls hosted on Sahaj's Google account in a background window of his Chrome, each a fixed timeline the rig plays and logs. Task 8 is the Save-dialog check in a visible test browser. Task 9 is one read-only look at a real call with other people and needs Sahaj. Task 10 writes the findings into the docs, commits the fixtures, runs every gate and asks for the merge. Nothing under `src/` changes.

**Tech Stack:** Plain MV3 Chrome extension JS, no build step, no dependencies. Rig: Node ES modules over raw CDP (`ws://127.0.0.1:9222`), PipeWire through `pactl`, ffmpeg. Unit tests: `node --test` (557 at the start, `npm test`). e2e: headless Chromium 145 and Chrome for Testing 157 (`node test/e2e/all.mjs`).

**Spec:** `docs/superpowers/plans/2026-11-28-callscribe-roadmap.md`: the P4 row, items 2, 4, 44, 47, 48, 49, the measurements for items 1, 3, 8, 11, 25 and 77, the optional look of item 13, and every "To P4" line of "Carried forward". Also the rows of `docs/open-issues.md` and the "Not yet verified" entries of `docs/known-gaps.md` each task names. The rig recipes are in the live-speech-pipelines skill (`~/.hermes/skills/software-development/live-speech-pipelines/`: `SKILL.md` items 14, 18 to 20, `references/web-call-extensions.md` "Real-Meet test rig", `references/meet-caption-channel.md`, `scripts/`). Where this plan and the skill differ, the plan wins.

**Planner's prototype (optional reading):** `/home/acer/repos/callscribe/.worktrees/subagent-work-default-w88-e38c6e/.superpowers/plan4-prototype/` (gitignored; it may be gone): the logs of the two earlier live calls, the analysis and the headless probe behind "Verified" below. Task 2 needs two files from it and names a second place to find them.

## Global Constraints

- **Work only in your worktree.** `/home/acer/repos/callscribe` (the main checkout) is the unpacked extension Sahaj's Chrome runs: never edit, check out or reset it before Task 10's merge.
- **Nothing shipped changes.** `git diff --stat b79e47f..HEAD -- src manifest.json icons` stays empty for the whole plan. A measurement that seems to need a change in `src/`: stop and report; fixes belong to P5, P6 and P7.
- **The live calls test what `main` holds** (b79e47f), through his installed extension (id `endbjeocgmfoobgcjpdnfknahkondnmm`). The rig runs from the worktree and only drives his Chrome over CDP. No reload of his extension in this plan.
- **His Chrome, his profile.** Every tab the rig opens is created in the browser context of his profile (`jainsahaj@gmail.com`, `Default`) and the rig checks the signed-in account before it hosts anything; `Target.createTarget` otherwise lands in the last-used profile, often another person's. Windows are opened in the background; never bring Chrome to the front.
- **His microphone.** A live run replaces the PC's default microphone with a virtual one. Before every run: no Meet or Slack call tab is open, and the coordinator has said the PC's audio is free. Note the default source, its volume and its mute before, and compare all three after. During a run the rig stops at once if another Meet or Slack tab opens or another program starts recording (Sahaj, 28 Nov: "Any time no call is open; stop if I join one").
- **His settings.** A run that changes CallScribe's stored `settings` (the caption language) restores them, and the stored `settings` and `overlayPos` after the last run of a task equal the snapshot taken before its first. Meet's own CC is left off after every run.
- **One rig run per background terminal call**, with notify, through `test/live/with-virtual-mic.sh`. Wait for a run by its PID or by the `RIG DONE` / `RIG ABORT` line in its log, with a timeout; never `while pgrep -f`, never a chain of runs in one call. Don't run `npm run e2e` while a rig run is going.
- **Test calls are silent.** The rig mutes its own tab's sound output, so the guest's speech and Meet's chimes do not play on his speakers.
- **Test calls leave nothing behind.** After each run: copy the call's exported files into the run directory, then delete from `~/Downloads/CallScribe` exactly the files named in that session's `export.files` whose names contain the run's meeting code, delete that session, and clear the extension's error list. Never a date glob.
- **Calls allowed:** solo Meet calls on his account, plus one automated guest (Sahaj, 28 Nov: "Yes, one automated test guest"). Slack stays on the fixture page. A call with real people is Task 9 only, read-only, with his word on a card.
- **Fixtures come only from test calls.** Nothing from a call with a real participant is committed: no name, no caption text, no screenshot. Screenshots and raw run directories stay under the worktree's gitignored `.superpowers/live/`. A committed fixture is at most 300 KB; all new fixtures together at most 2 MB.
- **A run that did not work is not a finding.** Each run has validity checks (Task 3, `run.json` `valid`). An invalid run is rerun once and otherwise reported as not measured, never as "not seen".
- No new permissions, no dependencies, no network calls from the extension. The rig's only network use is Google's text-to-speech endpoint for the speech files, and Meet itself.
- Don't bump the version, don't write a zip into `store/`, don't push, don't publish.
- Existing tests are not weakened. Existing assertions change in two places only, both in `test/e2e-lib.test.mjs` and both named in Task 3. Any other change to an existing assertion: stop and report.
- A guard test (one that passes on today's code) counts only once its mutant has failed it; mutants go in a scratch copy, never in the worktree.
- Style: ES modules (`.mjs`) under `test/live/`, 2-space indent, no semicolons, double quotes, as `test/e2e/`. Commit messages: one plain sentence of what the user gets, ending `(Plan 4 Task N)`, with explicit `git add <paths>`.
- Docs change with what was measured, in Task 10, not before: an entry is rewritten only from a valid run.

## Decisions

| Decision | Whose | Value |
|---|---|---|
| Build order: the live-call check fourth | Sahaj (card, 27 Nov) | After groundwork, transcript and export fixes (all merged, `main` b79e47f). |
| Test calls | Sahaj (card, 27 Nov) | "Meet test calls OK; Slack stays on the fake page". |
| The 45-minute call that holds the microphone | Sahaj (card, 28 Nov) | "Any time no call is open; stop if I join one". No further card for it. |
| A guest on the test calls | Sahaj (card, 28 Nov) | "Yes, one automated test guest": one headless test browser named `CallScribe test guest` that plays recorded speech. |
| The Save-dialog check | Sahaj (card, 28 Nov) | "Include it": Task 8, required. It opens a visible Chrome for Testing window on his desktop for about two minutes. |
| The real call with other people (TR-05) | **Pending: Sahaj** | Asked on a card in Task 9. Only his answer counts. |
| Merge to `main` | **Pending: Sahaj** | Asked on a card in Task 10. No reload is needed: nothing shipped changes. |
| Where the rig lives | Planner | `test/live/` (the path groundwork freed when it removed the dead `meet-live.mjs`). Its unit tests are flat in `test/` as `live-*.test.mjs`, so `npm test` runs them; its self-test is the e2e suite `rig`, run by name only, like `crash`. |
| A logger in the page | Planner | Measurement runs add one script with `Page.addScriptToEvaluateOnNewDocument` that logs caption-channel traffic and channel events from document start. The old rig warned that such a script kills the page bridge; on b79e47f it does not (Verified). Task 4 proves it on real Meet before any other run relies on it, and one call runs without it as the control. |
| How CC is switched | Planner | By Meet's `c` shortcut first, then by the captions tray. A press counts as landed only when Meet's own language request shows in the wire log; what the page then draws is recorded separately. So no check assumes a press worked. |
| Audio node counts | Planner | Counted from outside with `Runtime.queryObjects` on `AudioNode.prototype`, by constructor name, each minute, handles released each time. No counter is added to the extension. With the extension loaded every source the page leaves connected stays alive, so this count is what the tap holds (Verified). |
| CPU cost | Planner | The tab's sampling CPU profile (`Profiler`), frames grouped by the extension's URL and function, against the tab's `TaskDuration` in thread ticks. Wall time is not used. |
| Fixtures in a public repo | Planner | Raw caption-channel frames and page caption rows of test calls, as `test/fixtures/meet-captions-v2.json` already holds. They carry the test sentences, a meeting-space id and Sahaj's own name. Nothing else. |
| Speech | Planner | Sentences in `test/live/speech/<code>.txt`, spoken by Google's text-to-speech endpoint, one WAV per file, longer than the call it is for (the 45-minute call loops a 6-minute file). |
| What "urgent" means for the audio node count (item 3) | Planner | Urgent if the measured growth reaches 5,000 nodes within 3 hours of call; routine if within 24 hours; otherwise not time-critical. Task 10 writes which, with the figures. |
| TR-05 before the real call | Planner | The guest's tile gives a first look in Task 7. The real call still happens: a test guest is not a real participant's tile (camera, pin, presentation). |

## Verified against b79e47f (2026-11-28, offline: no Meet call was made)

| What | How | Result |
|---|---|---|
| The roadmap and open-issues edits of the Plan 2 and Plan 3 planners | `git merge-base --is-ancestor` for both planning branches | Both are ancestors of `main`: the section on the rig's CC fault and Plan 2's live questions, and item 77 with its unit test, are on `main`. This plan's commit brings the roadmap up to date (unit count, the `export` race, the corrections below). |
| The `export` e2e settings race | `test/e2e/export.mjs:115`; the Plan 3 build's three runs | Fixed on `main` by Plan 3 Task 1 ("control: the worker stored its default settings"); 3 of 3 runs passed at `E2E_SLOW=3`. Task 10 runs the suite again. |
| "The rig's `c` press is intermittent" | The caption-channel logs of both calls that pressed `c` (prototype, `calls/`) | Wrong. On both calls Meet sent its own CC request (seq 3, `en-US`) 0.2 s after the press and the server answered within 50 ms. On the groundwork call no caption region appeared and no page line was stored in the 40 s that followed; on Plan 2's call the first page row was read 3.6 s after the request. So the fault is after the press: the region not drawn in the rig's window, or not read. Task 4 finds which. |
| The 3.6 s | Same logs | It is why item 77 showed: the row opened with a sentence that had ended more than 3 s before the row was first read. Task 5 measures this delay over many switches. |
| Meet answering a request made while a subscription is live | Same logs | Meet's own request was answered while CallScribe's subscription was live. The skill's "Meet never replies to a request made while a subscription is live" has only been seen for CallScribe's own repeats. Task 5 tabulates every request. |
| Utterance ids across a resubscription, updates after a final | Same logs | Ids ran 1 to 11 before Meet's request and 11 to 18 (11 to 19) after: they continued. No update after a final in 524 caption updates. Two short calls only. |
| A script injected at document start | Headless Chromium 145, the extension, a Meet-like page with a real `captions_v2` channel (prototype, `probe/`) | The bridge comes up, `status` is answered, the recorder runs and feed lines arrive, with the old rig's logger and with a new one. The new one sees every frame both ways, CallScribe's own requests included (CallScribe captures `RTCDataChannel.prototype.send` after the logger wrapped it). |
| RT-4's mechanism in a browser | Same probe, with and without the extension | A page that starts a short source every 300 ms and never disconnects it: without the extension 1 or 2 of 103 are alive; with it 88 of 87 (all). `Runtime.queryObjects` counts them. `WebAudio.enable` sent mid-call reports contexts but not the nodes that exist. |
| The CPU profiler and extension code | Same probe | Frames carry `chrome-extension://<id>/src/...` and the function name. |
| `preflight()` and `E2E_SLOW` | `E2E_SLOW=abc`, `preflight([])`, then `waitFor` | `preflight` returns; the first `waitFor` throws with a stack trace. |
| `store/package.sh` without a version | Reading `version()` | `String(undefined)`: both files without `version` give `callscribe-undefined.zip`, exit 0. |
| `meet-timing` failing in a full run | The Plan 3 build's Chromium 145 gate log | `fixture tab visibility: undefined`: the one evaluate landed while the tab was still navigating. The precondition failed, not the product. |

## Review Focus

1. **He opens a call while a run holds his microphone.** The run must end within 5 s and the real microphone be back before he can join (Task 3, self-test "another call tab ends the run", and the wrapper's restore).
2. **A run is killed** (a tool timeout, a crash). The microphone, its volume and mute, and his caption language must come back from the state files without anyone remembering the values (Task 3, "restore after a kill").
3. **The rig's window opens in another person's Chrome profile.** Nothing may be hosted there (Task 3, self-test "the wrong account is refused").
4. **Cleanup next to real calls.** A real call's files from the same day sit beside the test call's (Task 3, `cleanupTargets` and the self-test's decoy file).
5. **A broken run read as a result.** No speech reached Meet, or the logger was not installed, and "no update after a final" is written down (Task 3, `valid`; Task 2, `afterFinal` on an empty log returns `null`, not `[]`).

## Not in this plan

- Any fix. TR-05, RT-4, RT-5, item 77 and the feed model are fixed in P5, P6 and P7 from what this plan writes down.
- Slack huddles on a live call (his choice).
- The Web Store update during a call (item 46): the release's.
- Whether a Save dialog left open for over 15 minutes still saves the audio: Task 8 keeps the window open for about two minutes. The known-gaps sentence stays.
- e2e in CI, popup unit tests (DT-15).
- The groundwork ledger's other tooling minors (the order of `preflight`'s checks, `store/render.mjs` without `preflight`): no user of either has been bitten.

---

### Task 1: Three test-tooling faults (roadmap "Carried forward", groundwork minors)

**Files:**
- Modify: `test/e2e/lib.mjs` (`preflight`), `store/package.sh` (`version`), `test/e2e/meet-timing.mjs` (the `vis` read, about line 78)
- Test: `test/e2e-lib.test.mjs`, `test/package.test.mjs`

- [ ] **Step 1: failing tests.**
  - `test/e2e-lib.test.mjs`, "preflight: a bad E2E_SLOW is one line and exit 2": spawn `node --input-type=module -e "const m = await import('<lib.mjs url>'); m.preflight([])"` with `E2E_SLOW=abc` and `CHROME=<process.execPath>`: status 2, stderr exactly `E2E_SLOW must be a number of 1 or more, got "abc"\n`.
  - `test/package.test.mjs`, "a manifest without a version stops the build": `makeRepo`, then rewrite `manifest.json` and `package.json` without `version` and commit; `pack` exits 1, stderr has `package.sh: no version in manifest.json at HEAD`, and `store/` holds no `.zip` and no `.tmp`.
- [ ] **Step 2:** `npm test`: both fail (the first exits 0 with no output; the second builds `callscribe-undefined.zip`).
- [ ] **Step 3: fixes.** `preflight` also calls `slowFactor()` inside its `try`. `version()` in `package.sh` fails unless the field is a non-empty string. In `meet-timing.mjs` the visibility read becomes a poll: every 500 ms for at most 15 s until `document.visibilityState` at `location.pathname === "/fix-ture-tst"` is a string, then the existing 1.5 s wait and check.
- [ ] **Step 4:** `npm test`: 559 pass. `node test/e2e/all.mjs meet-timing` three times, each under `systemd-run --user --scope -q -p CPUQuota=50%`, one background call each: `E2E: 1 of 1 passed` every time and `fixture tab visibility: hidden` in each log.
- [ ] **Step 5: commit.**

### Task 2: The analysis library and the first recorded call (items 1, 4, 8, 11, 77)

**Files:**
- Create: `test/live/lib/analyze.mjs`, `test/live/lib/replay.mjs`
- Create: `test/fixtures/live/2026-11-28-feed-cc-switch.json`
- Test: `test/live-analyze.test.mjs`, `test/live-replay.test.mjs`

**Interfaces (produced; Tasks 4 to 10 use these names):**

- `decodeLog(rows) -> Event[]`. `rows` are the logger's (`{ t, ev, c, label?, b? }`, Task 3) or the old rig's (`{ t, dir, b }`). Events, in log order: `{ t, c, kind: "request", seq, lang, who }` with `who` `"meet"` for `seq < 100000`, `"callscribe"` below 900000, `"rig"` from 900000; `{ t, c, kind: "reply", seq }`; `{ t, c, kind: "caption", id, version, final, lang, device, text }` (one per utterance in a frame); `{ t, c, kind: "channel", ev, label }` for `seen`, `open`, `closing`, `close`, `error`. Frames are decoded with `src/shared/meet-proto.js` (loaded with `createRequire`); acknowledgements and anything else are dropped.
- `requestTable(events) -> Row[]`: one row per request, `{ order, t, who, seq, lang, replyMs, replyOrder, liveBefore }` (`replyMs` and `replyOrder` `null` when no reply came; `order` counts requests and replies together; `liveBefore` is true when a caption arrived in the 3 s before it), plus `{ order, t, seq, orphan: true }` for a reply to no logged request.
- `inversions(rows) -> number`: pairs of answered requests whose replies came in the opposite order to the requests.
- `duplicates(rows) -> { pairs, bothAnswered }`: consecutive requests with the same `who` and `lang` and no caption gap over 3 s between them; `bothAnswered` counts pairs where both have a reply.
- `afterFinal(events) -> Hit[] | null`: per channel and device, any caption for an utterance id whose final was already seen: `{ id, t, kind }` with `kind` `"later-version"`, `"same-version-same-text"`, `"same-version-new-text"` or `"older-version"`. `null` when the log holds no final at all.
- `idsAcross(events) -> [{ t, seq, who, before, after, continues }]`: for each answered request, the highest utterance id before the reply, the lowest after, and whether `after >= before`.
- `channelOverlaps(events) -> { opened: { [label]: number }, openBeforeClose: [...], lateClose: [...] }`: `openBeforeClose` lists a channel that opened while an earlier one of the same label had not closed; `lateClose` a close of a channel that was not the newest open one of its label.
- `captionGaps(events, minMs) -> [{ from, to, ms }]`.
- `langSwitch(events, code) -> { requestAt, firstNewAt, overlapMs, oldAfterRequest, traded: { meet, callscribe } } | null`: from CallScribe's first request for `code` to the first caption tagged `code`; `oldAfterRequest` counts captions tagged otherwise in between; `traded` counts requests of each side from `requestAt` to the end.
- `switchReach({ events, rows, lines }) -> [{ requestAt, rowFirstAt, renderMs, opensWithLine, reachMs, linesCovered }]`: for each Meet request with a non-empty `lang`, the first page row read after it (`rows`: `[{ t, rows: [{ id, speaker, text }] }]`, Task 3), which feed line (`lines`: replayed feed lines with `start`, `end`, `text`) the row's text opens with, `reachMs = rowFirstAt - that line's end`, and how many feed lines the row's first reading holds.
- `nodeTrend(samples) -> { perType: { [name]: { first, last, perMin } }, total: { first, last, perMin }, minutesTo5000 }` from `[{ t, nodes: { [name]: n } }]`; a least-squares line; `minutesTo5000` is the minute, counted from the first sample and rounded, at which that line reaches 5,000, or `null` when the slope is not above 0.
- `profileShare(profile, extId) -> { windowMs, extMs, byFunction: [[name, ms]], underMs(fnName) }` from a CDP `Profiler.stop` profile: self time of frames whose URL starts `chrome-extension://<extId>/`, keyed `<file under src/>:<function>:<line>`; `underMs` is the time of all samples whose stack holds that function.
- `replay({ repo, rows, pageRows, page, names, lang = "en-US" }) -> { feed, page, merged }` (`names`: device id to speaker name, as the tiles would give it; without it feed lines are "Unknown speaker 1"): plays the frames through the tree's `createCaptionStream` and `UtteranceTracker` with the clock set to each row's `t`, `pageRows` through `CaptionTracker` (or takes `page`, stored page lines, ready-made), and returns `mergeSources(feed, page)` as `merged`.

- [ ] **Step 1: the fixture.** From `calls/plan2-aub-wpmq-mgs/` in the prototype (or `feed-cc/` in `/home/acer/repos/callscribe/.worktrees/subagent-work-default-w82-e55bd0/.superpowers/plan3-prototype/`; both are copies of the Plan 2 live call): write `test/fixtures/live/2026-11-28-feed-cc-switch.json` as `{ _note, t0, presses, wire, session }` with `wire` the `cs` array of `live.json` unchanged and `session` `{ startedAt, endedAt, utterances }` from `session.json`. `_note` says: real solo test call `aub-wpmq-mgs`, 2026-11-28, `main` 7afa745, Meet's `c` pressed at 60 s, log taken on CallScribe's side after the join. If both directories are gone, skip the three tests that read this file, say so in the report, and build the same fixture from Task 5's `toggles` run.
- [ ] **Step 2: failing tests,** `test/live-analyze.test.mjs` (15 tests). Hand-built frames come from `CallScribe.MeetProto.encodeLanguage` and, for captions and replies, a ten-line encoder in the test file (the wire format is in `src/shared/meet-proto.js`'s header).

  | Test | Asserts |
  |---|---|
  | decodeLog: requests, replies and captions | one of each from three frames; `who` is `meet`, `callscribe`, `rig` for seq 3, 100001, 900001 |
  | decodeLog: the old rig's rows | `{ dir: "in" }` and `{ dir: "out" }` decode as `ev` rows do |
  | requestTable: a reply names its request | `replyMs` 41, `replyOrder` 2; an unanswered request has both `null` |
  | requestTable: liveBefore | true with a caption 1 s before, false with one 4 s before |
  | inversions | requests A, B answered B, A: 1; answered A, B: 0 |
  | duplicates: both answered | two `callscribe` requests for `en-US` 1 s apart, both answered: `{ pairs: 1, bothAnswered: 1 }`; second unanswered: `bothAnswered` 0 |
  | afterFinal: the four kinds | version 5 final, then version 6, version 5 same text, version 5 new text, version 4: one hit of each kind, in that order |
  | afterFinal: no final in the log | `null`; a log with finals and nothing after them gives `[]` |
  | idsAcross | ids 1 to 11, an answered request, ids 11 to 18: `{ before: 11, after: 11, continues: true }`; ids restarting at 1: `continues: false` |
  | channelOverlaps | channel 2 opens before channel 1 closes: one `openBeforeClose`; channel 1 then closes: one `lateClose`; close then open: neither |
  | langSwitch | three `en-US` captions after CallScribe's `vi-VN` request, then a `vi-VN` one 2,400 ms after it: `overlapMs` 2400, `oldAfterRequest` 3 |
  | switchReach | a Meet request at 60,200, a row first read at 63,800 that opens with a line that ended at 60,572: `renderMs` 3600, `reachMs` 3228 |
  | nodeTrend | 100 nodes at minute 0 and 400 at minute 10: `perMin` 30, `minutesTo5000` 163; flat counts: `null` |
  | profileShare | a hand-built profile of three nodes, one of them `syncMute` in `chrome-extension://abc/src/content/main.js` with a native child: `extMs` is that node's self time, the `byFunction` key is `content/main.js:syncMute:<line>`, and `underMs("syncMute")` also counts the child's samples |
  | the recorded call | on the fixture: 249 events, 247 of them captions; one request row `{ who: "meet", seq: 3, lang: "en-US", replyMs: 41, liveBefore: true }`; `afterFinal` is `[]`; `idsAcross` is one entry with `before: 11, after: 11, continues: true` |

  `test/live-replay.test.mjs` (3 tests, the fixture again): "the replay gives the feed lines the extension stored" (the 11 stored feed lines' texts equal the first 11 replayed feed lines' texts); "today's merge of the recorded call is what was stored" (`merged` texts equal the stored session's 12 texts); and, with `{ todo: "roadmap item 77, P7" }`, "the sentence at the switch is exported once" (no text of `merged` contains `14 the coffee shop` except one).
- [ ] **Step 3:** `npm test`: the 18 new tests fail (module not found).
- [ ] **Step 4: implement** both modules.
- [ ] **Step 5:** `npm test`: 577 tests, 576 pass, 1 todo, 0 fail, on Node 26, 22.15.0 and 24.11.0.
- [ ] **Step 6: commit.**

### Task 3: The rig in the repo, and its self-test

**Files:**
- Create: `test/live/lib/cdp.mjs`, `test/live/lib/browser.mjs`, `test/live/lib/ext.mjs`, `test/live/lib/meet.mjs`, `test/live/lib/page-scripts.mjs`, `test/live/lib/safety.mjs`
- Create: `test/live/run.mjs`, `test/live/timelines.mjs`, `test/live/report.mjs`, `test/live/guest.mjs`, `test/live/make-speech.mjs`, `test/live/with-virtual-mic.sh`, `test/live/speech/en.txt`
- Create: `test/live/fixture.html`, `test/e2e/rig.mjs`, `test/live/README.md`
- Modify: `test/e2e/lib.mjs` (`SUITES`), `test/e2e-lib.test.mjs` (two assertions), `README.md` ("Tests"), `.gitignore` is not touched (`.superpowers/` is already ignored)
- Test: `test/live-rig.test.mjs`

The skill's `scripts/` (`meet-cc-toggle.mjs`, `with-virtual-mic.sh`, `read-callscribe-db.mjs`, `ext-errors.mjs`, `callscribe-incall.mjs`, `dump-callscribe-audio.mjs`, `decode-cc-log.cjs`) are the starting point; read them first. They stay in the skill untouched (later plans' merge steps use `callscribe-reload.mjs`).

**Interfaces (produced):**

- `cdp.mjs`: `connect({ port = 9222 } = {}) -> { send(method, params, sessionId), on(method, fn), close() }`; every command rejects after 30 s.
- `browser.mjs`: `pickContext(cdp, email) -> browserContextId` (for each distinct `browserContextId` of the open page targets, opens `https://meet.google.com/` as a background tab there, reads the account control's label, closes the tab; returns the context whose label contains `email`, throws `No Chrome profile signed in as <email>` otherwise); `openPage(cdp, { url, context, newWindow }) -> { targetId, sid }`, always `background: true`; `extensionWorld(cdp, sid) -> contextId` of CallScribe's isolated world.
- `ext.mjs`, all through the popup page opened in `context`: `sessions(re)`, `session(id)`, `deleteSession(id)`, `readStore(keys)`, `writeStore(obj)`, `tabStatus(tabId)`, `errors({ clear })`, `callTabs(cdp) -> [{ targetId, url, inCall }]`, and the pure `cleanupTargets(session, code) -> string[]` (file names from `session.export.files` whose base name contains `code`).
- `page-scripts.mjs`: strings. `WIRE_LOGGER` (new-document script: wraps `RTCDataChannel.prototype.send` and `RTCPeerConnection.prototype.createDataChannel`, listens for `datachannel`; for labels `captions_v2` and `collections` logs `seen`, `open`, `closing`, `close`, `error` with a per-channel number `c`, and for `captions_v2` every frame as `{ t, ev: "in"|"out", c, b }` into `window.__rigWire`; keeps the native `send` so `window.__rigSend(b64)` can send a frame on the newest open `captions_v2` without going through the channel's own `send`, and `window.__rigClose()` can close it). `ROW_LOGGER` (run in a world made with `Page.createIsolatedWorld`: every 200 ms, when they changed, the caption region's rows as `{ t, where: "page"|"pip", rows: [{ id, speaker, text }] }`, rows being direct children with two or more children and no button, in the document and in `documentPictureInPicture.window`'s). `SURVEY`, `TILES`, `RECTS` (below).
- `meet.mjs`: `host(cdp, { context, hl, logger }) -> call` (`{ targetId, sid, tabId, code, t0 }`: a new background window at 1280×800 with focus emulation and a running screencast, `https://meet.google.com/new` plus `?hl=` when given, waits for the call, mutes the tab's sound output (`chrome.tabs.update(tabId, { muted: true })` from the popup page), closes the "meeting's ready" dialog, unmutes the microphone with a trusted click, `t0` is then); `attach(cdp, code) -> call` for a call tab that is already open (nothing is created or changed); `host` and `leave` find Meet's controls by icon name or `data-is-muted` first and by English label second, so they work under `--hl`, and `leave` closes the tab if it cannot find the leave menu within 3 s; `setCc(call, on) -> { route, landed, requestAt, regionAt, where, firstRowAt, cls }`; `keyC(call)`; `setMute(call, on) -> { clickedAt, readAt, gateAt }`; `bridgeStatus(call)` (CallScribe's `status` and `keepalive-status` replies and `connected()`); `countNodes(call) -> { [constructor]: n }`; `profile(call, secs)`; `survey(call)`; `tiles(call, selfName)`; `rects(call)`; `leave(call)`.
- `safety.mjs`: `snapshot(dir)` and `restore(dir)` for `settings` and `overlayPos` (a state file `rig-state.json` in `dir`, removed by a clean restore), `watch({ cdp, ownTargets, onTrip })` (every 3 s: a Meet or Slack page target that is not the rig's, or a `pactl` source-output whose `application.process.binary` is not the Chrome's; trips once), and the pure `seededGaps(seed, n, minMs, maxMs)`.
- `run.mjs`: `node test/live/run.mjs <timeline> --out <dir> [--logger] [--hl <code>] [--lang <code>] [--seed <n>] [--guest <wav>] [--attach <meeting code>] [--self <name>] [--port <n>] [--ext <id>] [--email <address>]` (defaults: `Sahaj Jain`, 9222, `endbjeocgmfoobgcjpdnfknahkondnmm`, `jainsahaj@gmail.com`), and `node test/live/run.mjs restore --out <dir>`. A timeline with `needsLogger` run without `--logger` is refused in one line. With `--attach` the run uses an open call tab instead of hosting one: it sends no input, never leaves, writes no setting and cleans up nothing. Writes `<dir>/run.json` (`{ timeline, code, t0, actions: [{ at, do, t, result }], samples, valid: { ok, why: [] } }`), `wire.json`, `rows.json`, `session.json`, the exported files, `shots/`. Prints `RIG DONE <dir>` or `RIG ABORT <why>` as its last line; exit 0, 3 for an abort, 1 otherwise.
- `report.mjs`: `node test/live/report.mjs <run dir>...` prints, for those runs together, every table of Task 2's functions that their files allow; `--fixture <name>` also writes `test/fixtures/live/<date>-<name>.json` (`{ _note, t0, actions, wire, rows, session }`, acknowledgement frames dropped) from one run directory and refuses a file over 300 KB.
- `make-speech.mjs <tts language> <sentences.txt> <out.wav> [--repeat-to <secs>] [--pad <secs>]`: one WAV, 48 kHz mono, a sentence per request to Google's text-to-speech endpoint (chunks under 200 characters), 1 s of silence between sentences; `--repeat-to` repeats the sentences up to that length, `--pad` adds silence after. `guest.mjs <meeting url> <wav> [--name <name>]`: the guest of Task 7; prints `GUEST IN`, `GUEST REFUSED <why>` and its browser's PID.
- `timelines.mjs`: `TIMELINES[name] -> { secs, sampleEvery, needsLogger, steps: [{ at, do, ...args }] }` (`storm` is a function of the seed that returns one) and `ACTIONS`, the vocabulary. No step evaluates anything in the page while a `freeze` lasts.

  | `do` | What it does |
  |---|---|
  | `cc` `{ on }` | `setCc`: the shortcut, then the tray; waits 8 s for Meet's request and the region |
  | `key-c` | Escape and `c`, as a user's shortcut, then records the same facts without retrying |
  | `lang` `{ code }` | writes `settings.captionLang`, as the popup does |
  | `mute` `{ on }` | `setMute` |
  | `sample` | `bridgeStatus`, `countNodes`, the tab's `TaskDuration`, `tabStatus` |
  | `profile` `{ secs }` | a sampling profile, kept as `profileShare`'s input |
  | `survey`, `tiles`, `shot` `{ name }` | the page scripts; `shot` also saves `rects` |
  | `overlay` `{ expand }` | a trusted click on the pill (as `clickShadow` in `test/e2e/run.mjs`) |
  | `enable-captions` | calls the Meet adapter's own `enableCaptions()` in CallScribe's world and records region, tray and clicks for 10 s |
  | `raw-request` `{ lang, seq }` | `__rigSend` of `encodeLanguage(seq, lang)`; CallScribe does not see it go out |
  | `close-channel`, `offline` `{ secs }`, `freeze` `{ secs }`, `hidden` `{ on }`, `size` `{ w, h }` | `__rigClose`; `Network.emulateNetworkConditions`; `Page.setWebLifecycleState`; screencast and focus emulation off or on; the viewport |
  | `admit` | admit the guest from the host tab (polls for Meet's admit control for 60 s) |

- `valid` rules: the virtual microphone's level (`RIG_MIC_LEVEL`, from the wrapper) is above -60 dB; the call was joined and unmuted; with `--logger`, `wire.json` holds an `open` of `captions_v2`; at least 5 final captions, or 5 stored lines without the logger (timelines that speak); `bridgeStatus().connected`. Each failed rule adds a line to `why`. `--attach` runs have their own rule: the tab was in the call at every step.
- `with-virtual-mic.sh <speech.wav> <command...>`: as the skill's, and it also writes the default source, its volume and its mute to `${RIG_STATE:-$PWD}/mic-state` before changing anything, exports the measured level as `RIG_MIC_LEVEL`, restores all three on exit and prints `MIC RESTORED ok` (or `MIC RESTORE MISMATCH <what>` and a non-zero exit) as its last line, runs the speech loop in its own process group and ends it by that group's id (no `pgrep`), and with `--restore` restores from the state file and unloads `cs_` modules.
- `SURVEY` returns `{ lang, bar: [{ label, icon, isMuted, pressed, rect }], tray: [...], region: { byLabel, byFallback, where, rect }, moreOptions, participantIds, selfNameAttrs, adapter: { inCall, selfMuted, captionsOn, title, micToggle, names } }` (`adapter` read in CallScribe's world). `TILES` returns, with every name that is not `selfName` replaced in the page by `P1`, `P2`, …: `{ moreOptions: [{ name, participantId, inTile }], tiles: [{ participantId, name, attrs: [attribute names of the tile and three ancestors], hasSelfName }], dataSelfName: [...], selfNamePick }` (`selfNamePick` is the first "More options for" label, as `selfName()` reads it). `RECTS` returns the rectangles of `#callscribe-overlay`, the caption region, every call-bar button and the top corners' controls, plus `{ vw, vh }`.

- [ ] **Step 1: failing unit tests,** `test/live-rig.test.mjs` (6 tests):
  - `cleanupTargets`: a session with `export.files` `{ transcript: { name: "CallScribe/2026-11-28_0637_Google-Meet_aub-wpmq-mgs_20p9j.md" }, audio: { name: "CallScribe/2026-11-28_0637_Google-Meet_aub-wpmq-mgs_20p9j.webm" } }` and code `aub-wpmq-mgs` gives those two names; with code `xyz-abcd-efg` gives `[]`; a session without `export` gives `[]`.
  - `seededGaps(1, 40, 300, 4000)` has 40 numbers, each from 300 to 4000, equals a second call with seed 1 and differs from seed 2.
  - every timeline: steps sorted by `at`, each `do` in `ACTIONS`, the last step's `at` below `secs`, and a `cc`, `close-channel` or `raw-request` step only in a timeline with `needsLogger` (`key-c` needs none).
  - `storm`: `TIMELINES.storm(seed)` has 40 `key-c` steps starting at 20 s and at least 45 s without a step before `secs`.
  - the classifier behind `setCc`'s `cls`: no Meet request `"no-request"`; a request and no region `"request-no-region"`; a region and no row `"region-no-rows"`; all three `"ok"`.
  - `restore` on a directory without a state file changes nothing and says so.
- [ ] **Step 2: the self-test suite, written first.** `test/live/fixture.html` is served as `https://meet.google.com/…` and `https://meet.google.com/` (the landing page: an account control labelled `Google Account: Rig Tester (rig@example.com)`, and `/new` redirects to `/rig-test-call`). The call page has a loopback `captions_v2` channel (negotiated, id 125) whose far end answers language requests, streams the `subscribed` frames of `test/fixtures/meet-captions-v2.json` and stops on an empty language; a mic button with `data-is-muted`; a tray button (`Captions and translation`, icon `translate_cc`) whose `Turn on captions` button appears 1.5 s after the tray opens; `c` and that button both send a request with a small seq and show or hide a `[role=region][aria-label="Captions"]` with one growing row (`?nokey` makes the page ignore `c`; `?noregion` sends the request and draws nothing); a Web Audio graph that starts a short source every 300 ms and never disconnects it; two participant tiles; a `Leave call` button. `test/e2e/rig.mjs` loads the extension in headless Chromium with a downloads folder holding a decoy `2026-11-28_0000_Google-Meet_other-call_zzzzz.md`, runs `run.mjs` against it (`--port`, `--ext`, `--email`, no microphone wrapper: `RIG_NO_MIC=1` skips the microphone rule of `valid`) and checks:
  1. the wrong account is refused: `--email other@example.com` exits 1 with `No Chrome profile signed in as other@example.com` and no call page was opened;
  2. with `--logger`: `connected` is true, `status` was answered, the stored session has an `audioLog` entry `started`;
  3. `wire.json` has `seen` and `open` for `captions_v2`, a `callscribe` request and its reply, and captions;
  4. `cc on` lands by the shortcut with `cls: "ok"`; with `?nokey` it lands by the tray; with `?noregion` it is `"request-no-region"`;
  5. two `sample`s 10 s apart: `AudioBufferSourceNode` grew by at least 15;
  6. `lang vi-VN` is in the stored settings during the run and the settings equal the snapshot afterwards, with no state file left;
  7. restore after a kill: the run is sent SIGKILL after its `lang` step; `run.mjs restore` puts the settings back;
  8. another call tab ends the run: a second `https://meet.google.com/abc-defg-hij` tab opened mid-run gives `RIG ABORT another call tab opened` and exit 3 within 5 s;
  9. after a clean run the call's session is deleted, its two files are gone from the downloads folder, copies are in the run directory, and the decoy file is still there;
  10. `profile 5`: `windowMs` between 4,000 and 6,500 and `byFunction` is an array;
  11. `tiles-real --attach rig-test-call` on a tab already in the fixture call (which has two tiles, the first one `Dana Other`'s, each with a "More options for" button): no target was created, the tab is still in the call, `selfNamePick` is `P1`, and the run directory does not contain `Dana Other`.
- [ ] **Step 3:** `SUITES` in `test/e2e/lib.mjs` gains `{ name: "rig", script: "test/e2e/rig.mjs", env: {}, tools: ["openssl"], optional: true }` after `crash`. In `test/e2e-lib.test.mjs` the unknown-suite message's list ends `…, storage, crash, rig`, and "every suite's script exists" also names `rig`. These are the two changed assertions.
- [ ] **Step 4:** `npm test`: the 6 new tests fail; `node test/e2e/all.mjs rig` fails at its first check.
- [ ] **Step 5: implement** until `npm test` gives 583 tests (582 pass, 1 todo) and `node test/e2e/all.mjs rig` gives `E2E: 1 of 1 passed` on Chromium 145 and on `CHROME=$HOME/.hermes/tools/cft-157/chrome-linux64/chrome`.
- [ ] **Step 6: mutants,** in a scratch copy, one at a time, `node test/e2e/all.mjs rig` from there: (a) `pickContext` returning the first context: check 1 fails; (b) `watch` never tripping: check 8 fails; (c) `cleanupTargets` returning every `.md` in the folder: check 9 fails; (d) `restore` a no-op: checks 6 and 7 fail; (e) `TILES` without the name replacement: check 11 fails.
- [ ] **Step 7: the microphone wrapper, on this machine.** Ask the coordinator whether the PC's audio is free; when it is, one background call: `bash test/live/with-virtual-mic.sh <any 10 s wav> sleep 20`, killed with SIGKILL after 5 s by its PID. Then `pactl get-default-source` is `cs_mic` (the fault a kill leaves); `bash test/live/with-virtual-mic.sh --restore` brings back the source, volume and mute of `mic-state`, and `pactl list short modules` shows no `cs_`. A second, unkilled run ends restored by itself.
- [ ] **Step 8: speech and docs.** `test/live/speech/en.txt`: 60 numbered, distinct sentences of 10 to 16 words (about 6 minutes). `node test/live/make-speech.mjs en-US test/live/speech/en.txt <scratch>/en.wav` gives a 48 kHz mono WAV of 330 s or more (chunks under 200 characters, 1 s of silence between sentences). `test/live/README.md`: what each file is, the run command, every Global Constraint above that binds a run, and how to recover after a kill. `README.md` "Tests" names `test/live/` and the `rig` suite in three lines.
- [ ] **Step 9: commit.**

### Task 4: The calibration calls (the rig's CC fault; items 44 and 77's delay)

Live. Two calls, about 7 minutes in all. From here on the controller runs the calls itself; a subagent may do the analysis of a finished run directory.

**Timelines** (seconds after the host is unmuted; English speech):

| Name | Flags | Steps |
|---|---|---|
| `control` (100 s) | no logger | 60 `key-c` |
| `calibrate` (260 s) | `--logger` | 0 `survey`, `shot start`; 20 `cc on`; 40 `cc off`; 55 `key-c`; 75 `key-c`; 85 `cc on`; 92 `hidden on`; 112 `key-c`; 118 `key-c`; 135 `hidden off`; 140 `cc off`; 150 `mute on`; 160 `mute off`; 170 `overlay expand`, `shot expanded`; 180 `cc on`, `shot expanded-cc`; 195 `overlay collapse`, `shot pill-cc`; 205 `cc off`; 215 `size 800×600`, `shot small`; 225 `size 1280×800`; 240 `survey` |

- [ ] **Step 1: before the first call.** No call tab (`callTabs`); the coordinator says the audio is free; note the default source, volume and mute; `sessions(".")` count and the newest id; `errors({ clear: true })`.
- [ ] **Step 2: `control`, then `calibrate`,** one background call each. Both must be `valid`. If `calibrate` shows a selector of `setCc`, `SURVEY` or `RECTS` missing Meet's present markup (`route` never `"key"` or `"tray"`, an empty `bar`), correct it from the `survey` output, rerun the `rig` self-test, commit, and run `calibrate` again; at most three rounds, then stop and report what Meet's markup is.
- [ ] **Step 3: the logger is harmless on real Meet.** `calibrate`'s stored session has an `audioLog` `started` with the same `taps` and `tapped` as `control`'s (1 and 3 on the earlier calls), feed lines, `bridgeStatus().connected` true, and the extension's error list is empty after both. If not: run `control` once more to show the difference is the logger and not the day, then stop and report. Every later task needs the logger.
- [ ] **Step 4: the CC fault, classified.** For each CC press of `calibrate` (and `control`'s one, by region only) write: did Meet's request appear (`landed`), after how long did a region appear and in which document (`page` or `pip`), after how long did CallScribe store a page line, and `cls`. Separately for the undrawn stretch (92 to 135 s): do page rows keep arriving, in which document, and do the two presses land. This answers what happened on the groundwork call: the press not landing, the region not drawn, the region drawn in the picture-in-picture document, or rows not read.
- [ ] **Step 5: placement and mute.** From the five `shot`s: every overlap in pixels between the overlay's rectangle and the caption region, a call-bar button or a top-corner control, per shot. From `mute`: milliseconds from the click to `selfMuted()` reading true and to `status.micOn` false.
- [ ] **Step 6: clean up** as the Global Constraints say; compare the microphone's three values and the stored settings with Step 1.
- [ ] **Step 7: commit** any selector corrections. Keep both run directories; write the facts of Steps 3 to 5 into `.superpowers/live/findings.md` (the working notes Task 10 turns into docs).

### Task 5: The caption channel (items 1, 4, 8, 11 and 77; Plan 2's questions)

Live, `--logger`, English speech. Seven calls, about 25 minutes.

| Name | Steps |
|---|---|
| `toggles` (200 s) | `cc on` at 30, 70, 110, 150; `cc off` at 50, 90, 130, 170 |
| `storm` (about 170 s), seeds 1, 2, 3 | 40 `key-c` from 20 s at `seededGaps(seed, 40, 300, 4000)`; then 45 s untouched; a `sample` every 5 s of those; a last `cc off` |
| `dead-feed` (170 s) | 40 `raw-request { lang: "", seq: 900001 }`; `sample` every 5 s to 85; 85 `key-c`; 120 `cc off`; 130 `raw-request { lang: "zz-ZZ", seq: 900002 }`; `sample` at 140 and 150 |
| `channel` (240 s) | 40 `offline 15`; 90 `close-channel`; `sample` every 5 s to 150; 160 `cc on`; 200 `cc off` |
| `freeze` (460 s) | 60 `freeze 330`; then speech to the end |

- [ ] **Step 1: run them,** one background call each, cleaning up after each. All `valid` (for `freeze`: two sessions for the one meeting code are expected, and both are cleaned up).
- [ ] **Step 2: requests and replies (items 4 and 11).** `requestTable` for every run; over all of them: how many requests were made while a subscription was live and how many of those were answered, by `who`; `duplicates` (`bothAnswered` above 0 reopens item 11); `inversions`; the reply delay's median and maximum.
- [ ] **Step 3: a feed believed live on a dead subscription (item 4).** In each storm's last 45 s and in `dead-feed` from 40 to 85 s, a state counts as "dead and believed live" when for over 35 s no caption frame arrives while speech plays, `tabStatus().captionsOn` is true and no caption region is on screen. Write the count out of four, and for each the requests and replies of the 20 s before it (that ordering is P7's test case). `dead-feed` makes the state on purpose: write how long it lasted and that the CC fallback did not press (expected from the code; the run shows what the user gets).
- [ ] **Step 4: updates after a final, and ids (item 8, Plan 2).** `afterFinal` and `idsAcross` over every `wire.json` of Tasks 4 to 7 so far; write the totals with the number of finals looked at.
- [ ] **Step 5: the channel (item 1, Plan 2).** `channelOverlaps` for every run: how many channels of each label a call opens, and every `openBeforeClose` and `lateClose` with what preceded it (`offline`, `close-channel`, the thaw after `freeze`, nothing). For `close-channel`: does Meet open a new `captions_v2`, after how long, and does the CC fallback press CC in between (first press 8 s after the close is expected).
- [ ] **Step 6: the switch (item 77).** `switchReach` for every `cc on` and landed `key-c` of `toggles`, the storms, `dead-feed` and Task 4: `renderMs` and `reachMs` (minimum, median, maximum), `linesCovered`, and for each whether the stored transcript holds a sentence twice. The `dead-feed` switch is the one after a dead feed: write what its first row holds (only speech after the press, or earlier speech too). The CC fallback's own press happens in `channel`, 8 s after `close-channel`: if Meet then draws captions, that is the fallback's switch and gets the same figures; if Meet draws none without its channel, write that the fallback's own switch cannot be made on a live call without changing the extension.
- [ ] **Step 7: the carried-on call (Plan 2).** `freeze`'s two stored sessions and their two transcripts: the second begins with a header line and `~00:00:00` lines for what the first had not stored; no line of the first is repeated except one that was still being spoken; how many seconds of audio the second lacks after the thaw. If Meet dropped the call on the thaw, write that instead; it is the answer.
- [ ] **Step 8: the bad code.** After `raw-request zz-ZZ`: was it answered, did captions go on in `en-US`, stop, or change. (CallScribe does not see this request leave, so its own state is not what is measured.)
- [ ] **Step 9: fixtures.** Commit as `test/fixtures/live/<date>-<name>.json` (`{ _note, t0, actions, wire, rows, session }`): `toggles`, the storm with the most inversions (or seed 1), `dead-feed`, and `channel` if it shows an overlap. Add to `test/live-replay.test.mjs`, for each: "the replay of `<name>` gives the merge the extension stored" (texts equal). A fixture whose replay differs is committed with that test marked `{ todo }` and the difference written into `findings.md`. Commit.

### Task 6: Languages and a non-English Meet (items 25, 44, 47, 48, 49)

Live, `--logger`. Ten calls, about 20 minutes.

**Files:** Create `test/live/speech/vi-VN.txt`, `cmn-Hans-CN.txt`, `cmn-Hant-TW.txt`, `ja-JP.txt`, `th-TH.txt` (each 20 distinct sentences in that language and script, 15 to 30 syllables or characters, no digits, no Latin words; about 150 s spoken), and `en-vi.txt` (the first 10 lines of `en.txt`, then the 20 Vietnamese ones). The text-to-speech language codes are `vi`, `zh-CN`, `zh-TW`, `ja`, `th`.

| Name | Flags | Steps |
|---|---|---|
| `lang` (150 s), once per code `vi-VN`, `cmn-Hans-CN`, `cmn-Hant-TW`, `ja-JP`, `th-TH` | `--lang <code>` (written before the call is hosted), that language's speech | 60 `cc on`; 110 `cc off` |
| `switch` (190 s) | `en-vi` speech | 70 `lang vi-VN` (the English part of the file ends at about 70 s; note the real time); 120 `cc on`; 165 `cc off` |
| `ui` (80 s), once per `--hl` `vi`, `ja`, `de`, `th` | English speech | 5 `survey`; 15 `mute on`; 25 `mute off`; 35 `enable-captions`; 50 `cc off`; 60 `enable-captions`; 75 `survey` |

- [ ] **Step 1: run them.** A `ui` run counts only if `survey.lang` starts with its `--hl`; if `/new?hl=` alone does not give that language, host once more with `Network.setExtraHTTPHeaders` (`Accept-Language: <hl>`) and `Emulation.setLocaleOverride` set on the tab before it navigates; if that fails too, record that language as not surveyed. All settings restored after each run.
- [ ] **Step 2: codes (item 47).** For each code: the request CallScribe sent (the exact string), answered or not and after how long, the `lang` tag on the captions that followed, the delay from the request to the first caption, and whether the text is in that language's script (a Unicode-range test: Vietnamese diacritics, Han, kana, Thai). A code that is answered and then gets no caption in 60 s of speech is its own finding.
- [ ] **Step 3: the switch-over (item 48).** From `switch`: `langSwitch(events, "vi-VN")` (the overlap, the old-language captions after the request). From 120 s, with Meet's CC on: `traded` (how many requests each side sent in 45 s; more than two each means they keep trading), what language the page rows are in, and the same from each `lang` run's 60 to 110 s (there Meet's CC asks for its own language while CallScribe's is the run's code).
- [ ] **Step 4: Chinese, Japanese, Thai (item 49).** For each of the four `lang` runs in those scripts and the Vietnamese one as the spaced-script control: `replay` it; in the stretch where both sources ran (60 to 110 s) count merged lines that have no `device` (page lines the merge kept) and the ratio of merged characters to feed characters. Expected when the thresholds hold: 0 kept page lines, a ratio from 0.95 to 1.05. Commit each run as a fixture (as Task 5 Step 9) with two tests in `test/live-replay.test.mjs`: "the replay of `<name>` gives the merge the extension stored", and "`<name>`: the page adds nothing the feed has" asserting those two figures; where it fails today, mark it `{ todo: "roadmap item 49, P7" }` and write the figures.
- [ ] **Step 5: the non-English UI (items 25 and 44).** Per UI language, from the two `survey`s and the steps between: is the mic button found by `data-is-muted` and does `selfMuted()` go true then false with the clicks; is the caption region found by its label or only by the fallback selector; is the tray button found by label or only by icon; and for each `enable-captions`: did captions come on within 10 s, how many clicks, was the tray left open, did it open and close (RT-5). The first `enable-captions` runs with the tray never opened; the second after it was.
- [ ] **Step 6: clean up, commit** the speech files and fixtures.

### Task 7: The long call (items 3 and 44; a first look for TR-05)

Live, `--logger`, 45 minutes, with the guest. One call.

**Speech:** the host loops `en.wav`. The guest's file, made with `make-speech.mjs` from `test/live/speech/guest.txt` (40 other English sentences, a second voice: `en-IN`): 15 minutes of those sentences repeated, then 31 minutes of silence, so it never loops.

| Name | Flags | Steps |
|---|---|---|
| `long` (2,700 s) | `--guest <wav>`, `sampleEvery: 60` | 30 `admit`; 200 `mute on`; 220 `mute off`; 300 `profile 30`; 720 `tiles`, `shot tiles`; 900 `cc on`; 1,500 `profile 30`; 2,640 `cc off` |

- [ ] **Step 1: the guest.** `guest.mjs <meeting url> <wav>`: a headless Chrome for Testing with the flags of the skill's rig recipe (step 3), named `CallScribe test guest`, asks to join; the host tab admits it; it unmutes itself every 15 s until 900 s. If Meet refuses it ("You can't join this video call", or the knock never reaches the host), try once more with a fresh profile, then run the call solo and say so: the node count then covers a call where nobody else speaks, and the tiles look waits for Task 9. Its process is ended by PID afterwards.
- [ ] **Step 2: run it,** one background call with a timeout of 3,300 s. `valid` also needs 40 or more samples. The watch of Global Constraints is live the whole time; an abort is not a failure: report it and ask the coordinator when to run again.
- [ ] **Step 3: audio nodes (item 3).** `nodeTrend(samples)`: per constructor the first and last count and the growth per minute, separately for 0 to 15 minutes (the guest speaking) and 15 to 45; `minutesTo5000`; whether `status.tapped` and `taps` stayed what they were at the start; whether the exported audio's last 5 minutes still hold the call (`volumedetect` on that stretch above -50 dB while the host spoke); and, with the guest, whether the audio from 202 to 218 s (the host muted, only the guest speaking) is above -50 dB, which is the first proof on a live call that the other side is recorded. If that stretch is silent, the muted tab may be the cause and not the tap: say so, and ask the coordinator for a time when sound from the speakers is fine to rerun the first 240 s with the tab not muted before writing either conclusion. Then the Decisions row's verdict: urgent, routine or not time-critical.
- [ ] **Step 4: the channel over 45 minutes.** `channelOverlaps`, `afterFinal`, `idsAcross`, `captionGaps(events, 10000)` as in Task 5, added to its totals.
- [ ] **Step 5: CPU (item 44).** For each profile: `profileShare`: the extension's share of the tab's main-thread time, the ten heaviest functions, and `underMs` for the mute observer's callback (`watchMute`'s observer in `src/content/main.js`) and for `syncMute`. From the minute samples: the tab's `TaskDuration` per minute with CC off and with CC on.
- [ ] **Step 6: the long row.** From `rows.json`, 900 s on: the host's row length over time; the first time its start changed (Meet trimming it) with the renderings just before and after, saved as `test/fixtures/live/<date>-row-trim.json` in the shape of `test/fixtures/meet-row-trim.json` if the trim happened; the longest line in the stored session (a line over 6,000 characters would be the runaway re-append the 0.3.2 fix closed: report it at once).
- [ ] **Step 7: tiles with a guest (TR-05, first look).** From `tiles` at 720 s: how many "More options for" buttons there are and whose name each carries, which one `selfName()` would take, and what only the host's own tile has (a `data-self-name`, an attribute, its participant id equal to the `device` of the host's feed lines).
- [ ] **Step 8: clean up, commit** the row-trim fixture if there is one. The long call's `wire.json` is not committed (size).

### Task 8: Chrome asking where to save (item 13's open question)

Not a Meet call. A visible Chrome for Testing 157 window on Sahaj's desktop for about two minutes (his word, 28 Nov: "Include it"). The controller does this task itself.

**Files:** Create `test/live/save-dialog.mjs`.

- [ ] **Step 1: the script.** `node test/live/save-dialog.mjs --out <dir>` starts Chrome for Testing without `--headless`, `--window-size=900,700`, a fresh profile whose Preferences have `download.prompt_for_download: true`, the extension loaded from the worktree, and `test/e2e/slack-fixture.html` served as in `test/e2e/run.mjs` (a 10 s huddle that ends by itself). From the service worker it logs every 500 ms each download's `{ id, state, filename, error }` and the session's `export` (`state`, `attempts`, `waiting`, `files`) to `<dir>/dialog.json`, prints `DIALOG OPEN <n>` when a download has been `in_progress` for 2 s, and ends 10 s after the export leaves `pending`, or after 240 s. No nested window manager and no private D-Bus.
- [ ] **Step 2: tell Sahaj in one line** in this chat that a test browser window will show on his desktop for about two minutes, then start the script in the background.
- [ ] **Step 3: first pass, both saved.** On each `DIALOG OPEN`, look at the screen (computer use), note whether one dialog or two are open, wait 20 s, then confirm the dialog with its default name. Expected, as Plan 3 Task 4 assumed: while a dialog is open its download is `in_progress`, the export stays `pending` with `waiting: true` and `attempts` does not grow; after both are answered the export is `done` with `attempts: 1`, exactly two files, no `(1)`.
- [ ] **Step 4: second pass, the audio canceled.** Run again; save the transcript, cancel the audio's dialog. Expected: that download ends `interrupted` with `USER_CANCELED`, the export says the audio was canceled, and nothing is asked again (a canceled download is not retried).
- [ ] **Step 5:** write what was seen, with the `dialog.json` lines that show it, into `findings.md`; close the window; commit the script.

### Task 9: One look at a real call with other people (item 2, TR-05). Needs Sahaj.

Read-only, in a call he is already in. The controller does this task itself; it can run any time after Task 4 and does not hold up Tasks 5 to 8 or 10.

- [ ] **Step 1: ask, on one card.** "For CallScribe I need one look at a real Google Meet call with other people in it, to see which participant tile carries your name. I only read the page: no clicks, no typing, nothing sent, and other people's names are replaced by P1, P2 before anything leaves the tab. Tell me when you are in such a call." Choices: "I'm in one now: look at the tiles only" / "I'm in one now: tiles, plus an audio and CPU sample (pauses the tab for a moment, twice)" / "Not now, I'll say when" / "Skip it: use the test guest's result". If the card times out or he picks "Not now": end the turn with the question under "Waiting on Sahaj"; Task 10 goes ahead without this task.
- [ ] **Step 2: the look.** `node test/live/run.mjs tiles-real --attach <meeting code> --out <dir>` (the timeline: `tiles` at 0, 60 and 120 s): finds his open tab with that code (`callTabs`), attaches, and creates nothing. No input events, no navigation, no screenshot, no logger, no microphone wrapper. Each time: `TILES` with his name as `selfName`, and how many names CallScribe's own `participantNames()` holds. With his second choice only: a `sample` at the start and the end (`countNodes` forces a garbage collection) and one `profile 30`.
- [ ] **Step 3: what to write.** How many "More options for" buttons the page holds and whether the first is his; so whether `selfName()` is wrong on a real call, and in which layout. What marks his own tile and nothing else (`data-self-name`, an attribute, the participant id of his feed lines), which is P6's fix. With the samples: the audio node counts by constructor against the solo and guest figures of Task 7, and the extension's CPU share on a busy page. No participant's name, no caption text.
- [ ] **Step 4:** check `<dir>` holds no name but his; write the facts into `findings.md`.

### Task 10: The findings in the docs, every gate, the merge

- [ ] **Step 1: `docs/live-check.md`** (new): what was measured, dated, one table per group, each row `id | question | answer | runs it comes from | what the next plan should assume`. The rows, at least:

  | Id | Question | For |
  |---|---|---|
  | L1 | Does a CC press land, and what happens after it, drawn and undrawn (Task 4 Step 4) | every later live check; P6 |
  | L2 | Does the document-start logger disturb CallScribe on real Meet | every later live check |
  | L3 | Overlay overlaps, per layout | P6, F1 |
  | L4 | Mute: click to gate closed | P5 |
  | C1 | Requests made while a subscription is live: answered or not, by sender | P7 (item 4) |
  | C2 | Two duplicate requests both answered | item 11 |
  | C3 | Replies out of send order | P7 |
  | C4 | A feed believed live on a dead subscription: seen or not, with the ordering | P7 (item 4): build "the latest reply decides" if seen in a storm, else record as accepted with this evidence |
  | C5 | Updates after a final; the same version twice | item 8 |
  | C6 | Utterance ids across a resubscription | known-gaps "Caption stream restarts" |
  | C7 | A second `captions_v2` before the first closed; a late close; what Meet does when its channel closes | item 1; known-gaps "Caption channel replaced mid-call" |
  | C8 | The carried-on call's second transcript | Plan 2's check |
  | C9 | A code Meet does not know | known-gaps "Caption language codes" |
  | S1 | CC on: request to first row read; how far back the row reaches; lines covered | P7 (item 77): the window a page row needs |
  | G1 | Each language code: accepted, tagged, first caption | item 47 |
  | G2 | The switch-over's overlap; do the two sides keep trading | item 48 |
  | G3 | Chinese, Japanese, Thai: page lines the merge kept, character ratio | P7 (item 49): tune if a test is `todo`, else accepted |
  | U1 | Per UI language: mic button, caption region, tray, `enableCaptions()` | P6 (item 25), item 44 |
  | A1 | Audio nodes per minute by constructor, minutes to 5,000, solo, with the guest, and on the real call if sampled | P5 (item 3): urgent, routine or not time-critical |
  | A2 | The extension's CPU share; the mute observer's part | item 44; P6 |
  | R1 | The long row: trimmed or not, the longest stored line | P7 |
  | T1 | Which tile `selfName()` picks; what marks your own | P6 (item 2) |
  | D1 | The Save dialog: states while open, after Save, after Cancel | item 13; known-gaps "Chrome asking where to save" |

  A question no valid run answered says "not measured" and why.
- [ ] **Step 2: the other docs, from valid runs only.**
  - `docs/known-gaps.md`, "Not yet verified": rewrite "Live coverage is partial", "Caption language codes", "Caption language switch-over", "Caption channel replaced mid-call", "Caption stream restarts", "Merge thresholds" and "Chrome asking where to save" to what was seen, each pointing at its row of `docs/live-check.md`; an entry fully answered moves out of "Not yet verified" into "Behaviour gaps" or goes. "Meet answering two duplicate caption requests" and "Web Audio speaker copy" gain their measured sentence.
  - `docs/open-issues.md`, "Needs one live call to settle": TR-05, RT-4 and Model each get their measured status and stay until their fix; RT-5 gets U1's result. If Task 9 did not happen, TR-05 says so and keeps the guest's result.
  - The roadmap: a section "What P4 measured, and what P5 to P7 should assume" (one line per row above that changes a plan), the P4 row marked done with the task count, "The real-Meet rig" fact now naming `test/live/`, and any item whose bucket changed (11 reopened or kept, 4 and 49 built or accepted) with the counts line corrected.
  - `README.md` "Limits" where a limit was measured.
- [ ] **Step 3: the skill.** In live-speech-pipelines: the rig is `test/live/` in the repo (its `scripts/` copies of the moved files get a first line saying so and are otherwise left), and the lessons of this plan that a later live check needs. Its "CallScribe: planning and building" section names this plan.
- [ ] **Step 4: gates,** each its own background call with notify, none while a rig run is going: `npm test` on Node 26, 22.15.0 and 24.11.0 (state the count; it is 583 plus the fixture tests of Tasks 5 and 6, with each `todo` named); `npm run e2e` on Chromium 145 (`E2E: 9 of 9 passed`), a failed suite once more alone; `node test/e2e/all.mjs rig`; `npm run e2e:crash`; `CHROME=$HOME/.hermes/tools/cft-157/chrome-linux64/chrome npm run e2e`; the packaged build (`OUT=<scratch> sh store/package.sh`, unzip, `CALLSCRIBE_EXT=<that> node test/e2e/all.mjs slack export storage upgrade`: 4 of 4; the zip holds nothing under `test/`).
- [ ] **Step 5: what changed.** `git diff --stat b79e47f..HEAD -- src manifest.json icons` is empty. `du -ch test/fixtures/live` is under 2 MB and no file over 300 KB. `grep -rIhoE '"speaker": *"[^"]+"' test/fixtures/live | sort -u` lists only `Sahaj Jain`, `You` and `CallScribe test guest`, and `docs/live-check.md` names no other person. His stored `settings` and `overlayPos`, the default source, its volume and mute equal Task 4 Step 1's notes; `sessions(".")` has the count noted there; `~/Downloads/CallScribe` holds no file with any of this plan's meeting codes; the extension's error list is empty.
- [ ] **Step 6: a final whole-branch review,** then **ask on one card:** "The live-call check (Plan 4) is done: the test rig is in the repo and the measurements are written down. May I merge it to main? It changes no file the extension runs, so nothing is reloaded and your calls behave as before." Choices: "Yes, merge" / "Not now". On yes: no call tab open, then `git -C /home/acer/repos/callscribe merge --ff-only <branch>` (a merge commit if `main` moved). On a timeout: end the turn with the question under "Waiting on Sahaj".
- [ ] **Step 7: report:** the branch and commits, each gate, every row of `docs/live-check.md` in one line, what was not measured and why, which items changed bucket, what P5, P6 and P7 should read first, and whether Task 9 is still owed.

## For the later plans

- **P5 (audio tap):** row A1 sets how soon item 3 matters; the probe in the prototype (a page that never disconnects its sources) is the browser test for the fix: with the extension every finished source stays alive, without it one or two do.
- **P6 (overlay and fallback):** rows L1, U1, T1 and L3. If L1 shows captions drawn only in the picture-in-picture document while the tab is hidden, the CC fallback reads nothing there: a new item for P6 or F1, to be placed by that plan's planner.
- **P7 (feed model and merge):** rows C1 to C4, S1 and G3, the fixtures under `test/fixtures/live/`, and the `todo` tests of `test/live-replay.test.mjs`, which are the failing tests to start from. Item 77's synthetic test is in the roadmap.
- **Every later live check** uses `test/live/run.mjs control` (or a timeline of its own) instead of the skill's `meet-cc-toggle.mjs`.
