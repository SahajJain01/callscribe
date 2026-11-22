# Audit Fixes, Round 2 (November 22 audit) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the seven "fix first" findings of the 2026-11-22 audit of CallScribe 0.3.4 (HEAD 5b2fb17).

**Architecture:** Six tasks, one subsystem each, run one after another (several touch `src/content/main.js` or `src/shared/merge.js`). Each finding is specified by its audit report and ID; the report holds the evidence, the `file:line` anchors at 5b2fb17, and a probe that reproduces it. Where this plan states a design, the plan wins over the report's suggested fix.

**Tech Stack:** Plain MV3 Chrome extension JS, no build step, no dependencies. Tests: `npm test` (node --test, 370 tests), `npm run e2e` (headless Chromium + fixture pages, about 6 min), `npm run e2e:crash` (about 5 min). Headless Chromium: `~/.hermes/tools/chromium-1208/chrome-linux64/chrome`.

**Spec:** the audit reports, gitignored, on this machine: `.superpowers/audit/2026-11-22/{security,transcript,runtime,lifecycle}.md`, with probes under `.superpowers/audit/2026-11-22/probes/`. Finding IDs used below: SEC-01, TR-01, TR-02, TR-03, RT-1, RT-2, RT-3, LC-1, LC-2, LC-4.

## Global Constraints

- **User decisions that stand:** the mic is not recorded while the mute state is unknown (gate fails closed). A call is deleted from browser storage 30 days after both downloads are confirmed complete; never-exported calls are kept. A canceled download is not retried. The CC fallback only presses CC on and reads it (no hiding or restyling), and keeps pressing every 5 s for as long as CC is off and the feed is down, with no try cap.
- No new permissions in `manifest.json`, no dependencies, no network calls.
- Every fix gets an automated test that fails before the fix and passes after: a unit test, or an e2e check where only a browser can prove it. The report shows the failing run and the passing run.
- Existing tests are not weakened. An existing assertion may change only where this plan changes the behaviour it pins; each such change is listed in the report with the reason.
- All of `npm test` stays green. Each task runs the e2e suites it names; `npm run e2e:crash` runs in Task 5.
- The overlay must never be able to break capture or saving (existing constraint).
- Style: IIFE content files, ES modules in background/shared where already used, 2-space indent, no semicolons, double quotes. Match neighbouring code.
- MAIN-world scripts (`src/page/*.js`) call only built-ins captured at load, through `Reflect.apply`; nothing page-patchable runs on CallScribe's private objects.
- Don't bump the version, don't touch `store/*.zip`, don't push.
- Docs change with the behaviour: when a task changes something `README.md`, `PRIVACY.md`, `store/listing.md` or `docs/known-gaps.md` states, the same task corrects that statement.

## Review Focus

1. **Leave and rejoin in one tab after Task 1.** Page messages are now handled a microtask later. `stop` for the old session and `start` for the new one, sent in one task, must still run in that order, and the last audio chunk must still be stored before export (Task 1: order test; `test/e2e/recorder.mjs` and `export.mjs` stay green).
2. **Scripts without spaces on the long-line path.** A 600-character Japanese monologue with the feed holding the same speech must export the feed lines only, as an English one does (Task 2 test).
3. **The feed never comes back.** After CC goes off and the feed stays down, CC is still pressed after the grace and then every 5 s; Slack still gets its first press about a second into the huddle (Task 4 tests).
4. **The last transcript save on reload.** `session-end` sent from `pagehide` must not end the session before the final `session-update` is stored (Task 5 test asserts send order; the worker's per-session queue does the rest).
5. **Mic gate after "audio off, then on".** With the recorder muted instead of paused, the mic must still be silent while muted or unknown after audio comes back (Task 6 test).

---

### Task 1: The private page channel is not readable through `window.event` (SEC-01)

**Files:**
- Modify: `src/page/render-keepalive.js`, `src/page/audio-hook.js`, `src/page/meet-channels.js`
- Modify: `test/helpers/page-env.cjs`, `test/e2e/attacker.js`, `test/e2e/attacker-checks.mjs`
- Test: `test/page-hooks.test.cjs`, `test/audio-hook.test.cjs`, `test/bridge-order.test.cjs` (whichever own the affected behaviour), `test/e2e/run.mjs`, `test/e2e/meet-timing.mjs`
- Docs: `src/content/bridge.js` header comment, `docs/known-gaps.md` ("Page can still detect CallScribe")

**Problem (read `.superpowers/audit/2026-11-22/security.md`, SEC-01).** While a MAIN-world listener for `__callscribe_to_page` runs, `window.event.target` in the page's world is the private node. Any page-patchable function called synchronously from that listener hands the node to page code. Confirmed in real Chromium: `.superpowers/audit/2026-11-22/probes/security/sec01-real-chromium-attacker-addon.js` appended to `test/e2e/attacker.js` read the whole recording.

**Design.**
- In all three MAIN scripts the `TO_PAGE` listener does no work: it reads `detail` with the captured getter and hands `handle(m)` to a `queueMicrotask` captured at load (`const defer = window.queueMicrotask`, called with `Reflect.apply`; if it is missing, the captured `setTimeout` with 0). Messages keep their order.
- `render-keepalive.js` follows the same rule as `audio-hook.js`: `Map.prototype.{get,set,has,delete,forEach}`, the `size` getter, `setTimeout`, `clearTimeout` and `performance.now` are captured at load and called through `Reflect.apply`.
- Every other MAIN-world listener on a private object (`dataavailable`, `stop`, FileReader `load`/`error`/`abort`, the handshake) is checked by reading: nothing page-patchable is called synchronously inside it. Anything found is fixed the same way and listed in the report.

**Interfaces:**
- Produces: page replies (`started`, `stopped`, `status`, `keepalive-status`, `dc-sent`, `dc-open`) now arrive after the current task's microtasks, never synchronously inside `bridge.send`. Later tasks' tests flush microtasks before asserting on replies.

- [ ] **Step 1: page-env models `window.event`.** In `test/helpers/page-env.cjs`, while an event is dispatched to a listener, the fake window's `event` is that event (with `target`), restored afterwards (the audit probe `probes/security/p1-window-event-port-leak.cjs` shows one way).
- [ ] **Step 2: failing unit test** "no page-patchable built-in runs while a private-channel event is dispatched". Page code patches `Map.prototype.{forEach,get,set,has,delete}`, `Set.prototype.{forEach,add,has,delete}`, `Array.prototype.{forEach,push}`, `Promise.prototype.then`, a `constructor` getter on `Promise.prototype`, `setTimeout`, `clearTimeout` and `performance.now`; each patch records `window.event && window.event.target`. Send every page-bound message: `render-keepalive` on and off, `keepalive-status`, `start` (with the AudioContext suspended), `pause`, `resume`, `config`, `mic`, `status`, `stop`, `dc-hello`, `dc-send`. Assert no recorded target is the private node.
- [ ] **Step 3: failing unit test** "stop for one session and start for the next, sent in the same task, are handled in that order": `stopped` for the old id is posted before `started` for the new id, and both arrive only after the sending task's microtasks ran.
- [ ] **Step 4:** run both; they fail on the current code for the reason above.
- [ ] **Step 5: implement** the design. Update existing tests that asserted a synchronous reply to flush microtasks first (list each in the report).
- [ ] **Step 6: e2e attacker route.** In `test/e2e/attacker.js` add a route named `window.event`: the patches of Step 2, each reading `window.event`; an event whose type starts with `__callscribe` counts in `atk.nodes`, and the attacker listens on its target for `__callscribe_to_ext`, feeding what it sees to the existing `note()`. A self-test dispatches the attacker's own CustomEvent on its own node, with a listener that calls `new Map().forEach`, and records `atk.selfTest["window.event"]`. Add `"window.event"` to `OBJECT_HOOKS` handling in `attacker-checks.mjs` so the check is not vacuous. The existing assertions (`atk.nodes === 0`, `audioBytes === 0`, `sessionIds.length === 0`) then cover it.
- [ ] **Step 7: positive control.** Run `CALLSCRIBE_EXT=<a checkout of 5b2fb17> node test/e2e/run.mjs` with the new attacker: it must FAIL on "attacker could not obtain the private channel". Then on the fixed tree it passes. Both outputs go in the report.
- [ ] **Step 8:** `npm test` green; `npm run e2e` green (if only timing checks in `overlay.mjs` fail, rerun that suite once alone and report both runs).
- [ ] **Step 9: docs.** `bridge.js` header: add the rule (no work inside the listener, and why). `docs/known-gaps.md`: the "Page can still detect CallScribe" entry stays true; no other text claims more than the code does.
- [ ] **Step 10: commit.**

### Task 2: Long caption rows merge in linear time and are exported once (TR-01, TR-02, RT-3)

**Files:**
- Modify: `src/shared/merge.js` (`mergeSources` and its helpers only), `src/content/main.js` (`overlayLines` only)
- Test: create `test/merge-long.test.cjs`; add to `test/content-main.test.cjs`
- Docs: `docs/known-gaps.md` ("Very long calls")

**Problem (read `transcript.md` TR-01, TR-02, TR-07 and `runtime.md` RT-3).** With Meet's CC on while the feed works, one person's long turn is one growing page line. Each `mergeSources` pass then (a) aligns every near feed line against the whole page line, (b) caches token keys and alignments for every version of the growing line, and (c) fails to see that a short feed line sits inside a long page line, because `align` backtracks to the latest match of each token. Measured on natural prose (`probes/verify-tr01.cjs`): 48 ms a pass at 1,350 words, 111 ms at 3,000; past about 1,400 words the page line is kept and 130 of 188 feed lines with it. `overlayLines` re-merges on every caption change, about 4 times a second.

**Design.**
- `mergeSources(feed, dom, stats)`: `stats` is optional, `{ cells: number }`; every alignment actually computed adds `n * m` to `stats.cells` (cache hits add nothing). Production callers pass nothing.
- **Windowed containment.** Aligning a line `a` (n tokens) inside a much longer line `b` (`b.length > 4 * n + 32`) is done inside a window of `b`, not all of it: a bigram index of `b` (built once per long line per pass) gives candidate starts by votes from `a`'s bigrams; the window is `[start - (n + 8), start + 2 * n + 8]`. Candidates within one vote of the best go to the one closest to the cursor, which is the end of the previous feed line's match. No bigram hit: nothing is held. Inside the window the existing `align` and `holds` rules apply unchanged.
- **Long page lines.** When `pageTokens * nearFeedTokens > 40000`, the page line is not aligned against the joined feed text. Each near feed line, in start order, is aligned into the page line with the windowed containment; its matched pairs mark page tokens as covered by that feed line. The page line is "held by the feed" when `holds` is true for that cover (first and last token covered, at most one token in ten uncovered); then it is dropped and the covering feed lines are the owners for the existing renaming rule. Otherwise the page line is kept whole and exactly the feed lines it holds are dropped. Below the threshold nothing changes.
- **Short feed line in a longer page line, any size.** The "keep the page line, drop the feed lines it holds" branch uses the windowed containment whenever the size rule above is met, so a 12-word feed line inside a 150-word page line is found.
- **Caches.** A text longer than 2,000 characters never enters `keyCache` or `alignCache`; its token keys are kept in a 16-entry first-in-first-out map instead.
- **Overlay.** In `main.js`, while both the feed view and the page view are non-empty, `overlayLines` re-merges at most once per 1,000 ms (`OVERLAY_MERGE_MS`); inside that window a changed view returns the last merged lines. With one source empty it merges every time, as now. `save()` is unchanged.

**Interfaces:**
- Produces: `mergeSources(feed, dom, stats?)`. Nothing else changes shape.

Test text: a deterministic generator in the test file (seeded PRNG, about 400 words with a frequent set of stopwords such as "the", "to", "we", "and", "of", "that", sentence ends every 8 to 20 words). Feed lines are consecutive 12-word slices, 400 ms a word; the page line is the same words joined.

- [ ] **Step 1: failing tests in `test/merge-long.test.cjs`:**
  - "a 1,500-word turn both sources hold is exported from the feed only": no output line is the page line; 125 feed lines.
  - "a 500-word page line with a 7-word tail the feed lacks is exported once": output length 1, the page line.
  - "the feed started 100 words late into a 1,000-word turn": the page line is kept and no feed line is.
  - "one pass over a 3,000-word turn stays linear": `stats.cells <= 600000`.
  - "200 passes over a growing turn": from 1,000 words, 2 more words a pass; total `stats.cells <= 200 * 250000`.
  - "a 600-character Japanese turn both sources hold is exported from the feed only" (feed lines of 12 characters).
  - "a 12-word feed line inside a 150-word page line with a tail is dropped".
- [ ] **Step 2: failing test in `test/content-main.test.cjs`:** "with page captions and the feed both live, the overlay re-merges at most once a second": 10 s of caption updates every 250 ms on both sources; `mergeSources` is called at most 14 times (10 overlay, 4 saves).
- [ ] **Step 3:** run them; each fails for the reason in the problem statement.
- [ ] **Step 4: implement** the design.
- [ ] **Step 5:** `npm test` green (every existing merge, union and audit test unchanged). Run `node --expose-gc .superpowers/audit/2026-11-22/probes/verify-tr01.cjs` and `node --expose-gc .superpowers/audit/2026-11-22/probes/transcript/p5b-heap-keycache.cjs` before and after; both sets of numbers go in the report.
- [ ] **Step 6:** `node test/e2e/run.mjs && node test/e2e/meet-timing.mjs && node test/e2e/overlay.mjs` green.
- [ ] **Step 7: docs.** Rewrite the "Very long calls" entry of `docs/known-gaps.md` with the measured cost after the fix and what is still not incremental.
- [ ] **Step 8: commit.**

### Task 3: A folded copy that turns out to be other speech is split off again (TR-03)

**Files:**
- Modify: `src/shared/merge.js` (`UtteranceTracker` only)
- Test: `test/utterance-twins.test.cjs`
- Docs: `docs/known-gaps.md` ("Feed lines delivered twice")

**Problem (read `transcript.md` TR-03; probe `probes/transcript/p1-twin-false-fold.cjs`).** A new id is folded into a live line of the same device that began within 2 s when one text's letters are a prefix of the other's, and one shared letter is enough. "I think so." followed by "I mean we could ship it" becomes one line and the first sentence is lost.

**Design.** The fold stays eager (real copies must never show twice), and becomes reversible:
- A twin line remembers each of its keys: `{ text, first }` (latest text under that key, arrival time of its first update).
- **Write rule.** An update under key K with text T that neither continues the line nor is a shorter prefix of it replaces the line's text only if T has at least half as many letters as the line.
- **Split.** After recording T for K, compare T with the latest text O of each other key of the line. They are different speech when neither is a letter-prefix of the other, the shorter has at least 2 tokens, the longer at least 4, and the longest common subsequence of their tokens is at most half the shorter one's length. Then K leaves the line: a new entry `{ device, epoch, text: T, start: K's first, end: now, version, final }` is inserted so that `entries` stays ordered by `start`; it remembers `splitFrom` (the line). The line shows the longest remaining key text, its `start` becomes the earliest `first` among its remaining keys, and `twins` goes down by one.
- **Refold.** An entry with `splitFrom` whose new text is letter-prefix-related to `splitFrom`'s text again is folded back into it (removed from `entries`, key restored to the line, `twins` up by one). Nothing else is ever folded after first sight.

**Interfaces:** `UtteranceTracker` API unchanged (`add`, `setName`, `snapshot`, `view`, `twins`).

- [ ] **Step 1: failing tests in `test/utterance-twins.test.cjs`:**
  - "a short sentence and the next one that opens with the same word are two lines": updates at t = 0, 300, 700 under id 3 ("I.", "I think.", "I think so."), 1500, 1800, 2200 under id 4 ("I.", "I mean.", "I mean we could ship it."), 2300 id 3 final "I think so.", 3500 id 4 final "I mean we could ship it on Friday." Expect `["I think so.", "I mean we could ship it on Friday."]`, `twins === 0`, starts 0 and 1500.
  - "a late revision of the older utterance does not replace the newer sentence": id 5 "So." at 0; id 6 "So." at 900, "So the plan is to ship." at 1300, final "So the plan is to ship on Friday." at 2000; id 5 final "Sorry, so." at 2100. Expect `["Sorry, so.", "So the plan is to ship on Friday."]`, starts 0 and 900.
  - "a copy split off during a revision is folded back": id 1 "I think so and" at 0; id 2 "I think" at 200; id 1 "I thought so and then" at 400; id 2 "Eye fought" at 500; id 2 final "I thought so and then we left." at 900; id 1 final the same at 950. Expect one line, that text.
  - the five existing tests still pass unchanged.
- [ ] **Step 2:** run; the three new tests fail (one line where two are expected, wrong text in the second).
- [ ] **Step 3: implement** the design.
- [ ] **Step 4:** `npm test` green, including `test/meet-stream.test.cjs` and the fixture tests.
- [ ] **Step 5: docs.** In `docs/known-gaps.md`, "Feed lines delivered twice": state the new cost exactly (what is still merged: a sentence restarted with the same words while the first is live and never diverging).
- [ ] **Step 6: commit.**

### Task 4: CC is not forced back on while the feed is only re-subscribing; no false "Reload the tab" on Slack (RT-1, RT-2)

**Files:**
- Modify: `src/content/main.js` (heartbeat CC fallback, `startSession`)
- Test: `test/content-main.test.cjs`, `test/bridge-order.test.cjs`
- Docs: `README.md` and `docs/known-gaps.md` where they describe the CC fallback timing

**Problem (read `runtime.md` RT-1 and RT-2; probes `probes/runtime/cc-reforce*.cjs`, `slack-audio-off-linkdead.cjs`).** (1) The CC fallback presses "Turn on captions" the moment `captionsOn()` is false. After 30 s without speech, the second it takes Meet to answer a re-subscription (CC turned off, language changed, channel reopened) is enough. (2) `bridge.connected()` turns true only when a MAIN-world script has posted something; on Slack with audio recording off nothing ever does, so 5 s into every huddle the overlay says the tab must be reloaded.

**Design.**
- `session.ccOffSince`: the time captions were first seen off, 0 while they are on. It starts as `startedAt` and is carried over by a session that carries a call on. Each heartbeat: `captionsOn()` true sets it to 0; false with 0 sets it to now. CC is pressed only when `now - ccOffSince >= grace` (and the existing 5 s spacing since the last press), where `grace` is `STREAM_GRACE_MS` (8,000) with a caption stream and 1,000 without. This replaces the `now - session.startedAt` condition.
- `startSession` sends `{ type: "keepalive-status" }` right after `render-keepalive` on. `render-keepalive.js` answers on both sites, which makes `bridge.connected()` true; `onPageMessage` already ignores the answer.

**Interfaces:**
- Consumes (Task 1): page replies arrive after microtasks.

- [ ] **Step 1: failing tests in `test/content-main.test.cjs`** (Meet tests use the real caption stream as the audit probes do):
  - "Meet: CC turned off after 40 s of silence is not pressed back on when the feed answers": feed live, 40 s without captions, Meet's "off" frame, CC region gone, the reply to the re-subscription arrives within 1 s. Over the next 20 s `enableCaptions` is called 0 times.
  - "Meet: with the feed down after CC goes off, CC is pressed after 8 s and then every 5 s": no reply ever. Presses by 7 s: 0; by 9 s: 1; by 19 s: 3.
  - "Meet: a caption-language change during silence presses nothing when Meet answers".
  - "Slack: the first CC press still comes about a second into the huddle".
  - "Slack with audio recording off: no dead-link warning": the fake bridge reports `connected()` only after a page message; 6 s into the huddle `pageLinkDead` is false in the overlay state. And "a page that never answers still gets the warning" stays true.
- [ ] **Step 2: failing test in `test/bridge-order.test.cjs`:** real `bridge.js`, `render-keepalive.js` and `audio-hook.js`; the messages `startSession` sends with `recordAudio: false`; after microtasks `bridge.connected()` is true.
- [ ] **Step 3:** run; they fail (a press at 0 to 1 s after the off; `connected()` false).
- [ ] **Step 4: implement.**
- [ ] **Step 5:** `npm test` green; `node test/e2e/run.mjs && SCENARIO=muted-alone node test/e2e/run.mjs && node test/e2e/overlay.mjs` green.
- [ ] **Step 6: docs** as listed.
- [ ] **Step 7: commit.**

### Task 5: A reloaded tab ends its session at once and keeps the REC badge of the new one (LC-1, LC-2)

**Files:**
- Modify: `src/content/main.js` (`endSession`), `src/background/index.js` (badge clearing)
- Create: `test/helpers/background-env.mjs`, `test/background.test.mjs`
- Test: `test/content-main.test.cjs`, `test/e2e/export.mjs`

**Problem (read `lifecycle.md` LC-1 and LC-2; probes `probes/lifecycle/p2-badge-cleared.mjs`, `p3-pagehide-no-end.cjs`).** With audio on, `endSession("page-closed")` waits for the recorder's `stopped` or a 6 s timer; an unloading page gets neither, so no `session-end` is sent. After a reload the old session stays live until the stale sweep (2 to 4 min), and ending it clears the tab's badge while the new session records.

**Design.**
- `endSession("page-closed")`: after `save(s, true)`, if the session's `session-start` is stored and the session is not closed, `session-end` is sent immediately with `request()` (same message shape as today, `at` = now). `stop` still goes to the page; no stop waiter is registered for this reason.
- `src/background/index.js`: `async function clearBadgeIfIdle(tabId, endedId)` clears the tab's badge only when no other session of that tab is live (`db.todoSessions()`, same `tabId`, no `endedAt`, another id). `finalize`, the `session-end` handler and the `delete` handler use it; the unconditional `badge(null, tabId)` before `finalize` in the `session-end` handler goes.
- `test/helpers/background-env.mjs`: loads the real `src/background/index.js` against a fake `chrome.*` and an in-memory copy of `db.js` through a module hook. Adapt the audit harness in `.superpowers/audit/2026-11-22/probes/lifecycle/harness/` (it is not in git; copy what is needed into `test/helpers/`).

**Interfaces:**
- Produces: `loadBackground(opts)` from `test/helpers/background-env.mjs` returning at least `{ send(msg, sender), sweep(), log: { badge, downloads }, db }`.

- [ ] **Step 1: failing tests in `test/content-main.test.cjs`:**
  - "a page closing with audio on sends session-end at once": join with audio on, dispatch `pagehide`, run microtasks only (no timers). Exactly one `session-end` with reason `page-closed` was sent, after the last `session-update`.
  - "a page closing with audio off sends session-end exactly once".
- [ ] **Step 2: failing tests in `test/background.test.mjs`:**
  - "ending a stale session keeps the REC badge of the live session in the same tab": sessions A and B on tab 5, A made stale, sweep; the last badge text for tab 5 is `"REC"`.
  - "session-end for one of two sessions in a tab keeps the badge"; "deleting one of two live sessions keeps the badge".
  - "the last session of a tab ending clears the badge".
- [ ] **Step 3:** run; they fail (0 session-end sent; last badge text `""`).
- [ ] **Step 4: implement.**
- [ ] **Step 5: e2e in `test/e2e/export.mjs`:** reload the call tab mid-call with audio on. Within 5 s the first session is ended with `endReason` `page-closed`; its files are exported; the second session is live and `chrome.action.getBadgeText({ tabId })` is `"REC"` 10 s later.
- [ ] **Step 6:** `npm test` green; `node test/e2e/export.mjs && node test/e2e/recorder.mjs && node test/e2e/upgrade.mjs` green; `npm run e2e:crash` green.
- [ ] **Step 7: docs.** `README.md` crash/reload wording if it describes the 2-minute wait for a reloaded tab.
- [ ] **Step 8: commit.**

### Task 6: Transcript times keep matching the audio (LC-4)

**Files:**
- Modify: `src/page/audio-hook.js` (`start`, `attach`, `pause`), `src/content/main.js` (`onPageMessage` for `started`), `src/background/index.js` (`audio-started` handler), `src/shared/format.js` (audio header line)
- Test: `test/audio-hook.test.cjs`, `test/content-main.test.cjs`, `test/format.test.mjs`, `test/background.test.mjs`, `test/e2e/recorder.mjs`
- Docs: `README.md`, `PRIVACY.md`, `store/listing.md`, `docs/known-gaps.md` wherever they say the recorder pauses

**Problem (read `lifecycle.md` LC-4; probe `probes/lifecycle/p5-pause-timestamps.cjs`).** Turning audio off mid-call pauses the MediaRecorder; the paused span is not in the file, so every later transcript time is off by its length, and the header still says "timestamps below match it". A recorder started mid-call has the same problem from its first line.

**Design.**
- **Mute instead of pause.** The recorder never pauses. `start` adds a mix GainNode: remote sources and `micGain` connect to the mix, the mix and the silent keep-alive constant connect to the destination. `pause {id}` sets the mix gain to 0 at once, `resume {id}` sets it to 1; `paused`/`resumed` are posted and `status.paused` reports as today. Nothing is captured while muted, and the file's timeline is the call's.
- **Late start.** `main.js` adds `at: Date.now()` to the `audio-started` message when the page reports `started`. The worker stores `session.audio.startedAt` once: `at` clamped to `[session.startedAt, now]`, or now when `at` is not a finite number.
- **Header.** `formatTranscript`: `offset = audio.startedAt - startedAt` (0 when absent). Under 2,000 ms the line is unchanged: `- Audio backup: <file> (timestamps below match it)`. Otherwise: `- Audio backup: <file> (starts <hh:mm:ss> into the call: subtract that from the times below)`.

**Interfaces:**
- Consumes (Task 5): `test/helpers/background-env.mjs`.
- Produces: `session.audio.startedAt` (ms since epoch) on stored sessions.

- [ ] **Step 1: failing tests:**
  - `test/audio-hook.test.cjs`: "audio off mid-call mutes the mix and keeps the recorder running": after `pause`, the recorder's state is `recording`, the mix gain is 0, chunks keep coming; after `resume` the gain is 1. "the mic stays silent after audio comes back while muted": `mic {on:false}`, `pause`, `resume`: mic gain is 0.
  - `test/content-main.test.cjs`: "audio-started carries the time the recorder started".
  - `test/background.test.mjs`: "the worker stores the recorder's start once, within the session".
  - `test/format.test.mjs`: "audio that started 12 minutes into the call says so": header is exactly `- Audio backup: a.webm (starts 00:12:00 into the call: subtract that from the times below)`; "audio that started with the call keeps the old line".
- [ ] **Step 2:** run; they fail.
- [ ] **Step 3: implement.** Existing tests that assert `MediaRecorder.pause`/`resume` calls change to the mute behaviour (list them in the report).
- [ ] **Step 4: e2e in `test/e2e/recorder.mjs`:** a call with a steady tone; audio off for about 6 s mid-call, then on. The saved file's duration is within 2 s of the session's duration, and `volumedetect` over the muted span reports silence (mean below -60 dB) while the spans around it are not silent.
- [ ] **Step 5:** `npm test` green; `npm run e2e` green.
- [ ] **Step 6: docs** as listed: audio switched off mid-call leaves silence in the file for that span; the file covers the call from the recorder's start.
- [ ] **Step 7: commit.**
