# CallScribe roadmap: what is left after 0.3.5

Written 2026-11-28 from `main` at 066f309 (0.3.5). It sorts every open item into a bucket, puts the buildable ones into plans, and fixes the order. Each plan gets its own planning workstream (superpowers:writing-plans) and its own build workstream. The first plan is `docs/superpowers/plans/2026-11-28-groundwork.md`.

Sources read: `docs/open-issues.md`, `docs/known-gaps.md`, the two specs and four plans in `docs/superpowers/`, the 2026-11-22 audit reports and the 0.3.5 review files (gitignored, in the main checkout: `/home/acer/repos/callscribe/.superpowers/audit/2026-11-22/` and `.superpowers/sdd/2026-11-22-audit-fixes-round-2/`), and `src/` (no TODO or FIXME in it).

## Facts every CallScribe workstream needs

- **The extension in Sahaj's Chrome is the main checkout.** Chrome loads it unpacked from `/home/acer/repos/callscribe` (extension id `endbjeocgmfoobgcjpdnfknahkondnmm`, read from the profile's Preferences on 2026-11-28). A merge to `main` therefore reaches his real calls at the next extension reload or Chrome restart, before any Web Store release. Work only in a worktree; never edit, check out or reset the main checkout. Merge a plan's branch only when its gates are green and Sahaj has said so, then run that plan's live check straight away.
- **Web Store:** 0.3.3 is the published version; 0.3.5 was submitted on 2026-11-27 and is in Google's review. A new upload cancels a pending review.
- **Unit tests:** 557 pass at `main` b79e47f (Plans 1 to 3 merged) on Node 22.15.0, 24.11.0 and 26.12 (`npm test`, about 5 s on a quiet machine). At 0.3.5 it was 442, four of them failing before Node 26 (item N1, fixed by P1).
- **e2e:** since P1, `npm run e2e` runs every suite (nine since P3) and stretches its waits on a busy machine. The `export` suite's settings race (its first settings write crossing the worker's install handler; 2 of 3 runs failed under load on 2026-11-28) is fixed on `main` by P3's first task: 3 of 3 runs passed. One fault is left, in `meet-timing`: in a full run under load its one read of the fixture tab's visibility can land while the tab is still navigating (`fixture tab visibility: undefined`), and the precondition then fails; it passes alone. P4's first task fixes it; until then rerun `meet-timing` once alone.
- **The real-Meet rig** lives in the live-speech-pipelines skill (`scripts/with-virtual-mic.sh`, `meet-cc-toggle.mjs`, `read-callscribe-db.mjs`, `ext-errors.mjs`), not in this repo, until P4 brings it in as `test/live/`. It drives the installed extension, so it tests whatever `main` holds. A tab opened over CDP lands in Chrome's last-used profile, which is not always Sahaj's: P4's rig picks his profile and checks the signed-in account before it hosts a call.

## Sahaj's decisions (his picks on the cards of 27 and 28 Nov 2026)

| Question | His pick |
|---|---|
| Build order | "Groundwork first (tests that pass on a busy machine, CI, packaging, docs), then transcript fixes, export/storage fixes, live-call check, audio tap fixes, overlay" |
| Features the docs name as not built | "All of them: put both feature groups on the roadmap after the fixes" |
| Web Store releases | "One when everything is built" |
| Test calls | "Meet test calls OK; Slack stays on the fake page" |
| Incognito windows | "Keep it working and say so in PRIVACY.md and the README" |
| P4's long test call, which holds the PC's microphone for about 45 minutes (28 Nov) | "Any time no call is open; stop if I join one" |
| An automated guest on P4's test calls (28 Nov) | "Yes, one automated test guest" |
| The check of Chrome's "Ask where to save" dialog in a visible test browser (28 Nov) | "Include it" |

Publishing and pushing still need his word each time, and the store upload needs his sign-in.

## Buckets

- **a**: a fix or hardening worth building.
- **b**: needs one live call to settle (what to build depends on what the call shows).
- **c**: won't fix, or an accepted gap. It stays documented.
- **d**: a feature a doc already names.

Counts: **a 48, b 7, c 19, d 4** (78 items; item 77 was added on 2026-11-28 from Plan 2's live call). Two entries that appear in both docs are counted once (REC left on, the test warning).

## Inventory

`OI` = `docs/open-issues.md`, `KG` = `docs/known-gaps.md`. "P1" to "P7", "F1", "F2" are the plans below.

### From open-issues.md

| # | Item | Bucket | Where it goes |
|---|---|---|---|
| 1 | TR-04: a late close of the old caption channel marks the new one closed | a | P2. The fix is safe without seeing the trigger; P4 logs whether Meet ever opens before it closes. |
| 2 | TR-05: `selfName()` may pick another participant's tile | b | P4 reads the tiles on a call with two or more people; the fix lands in P6. |
| 3 | RT-4: the speaker tap keeps every finished source; tap dropped at 5,000 nodes | a | P5. P4 measures Meet's real node count over a long call first, which sets how urgent it is. |
| 4 | Model: 24 of 3,000 orderings end live on a dead subscription | b | P4 records real request and reply order; then its own design (P7). |
| 5 | TR-06: a stream restart between two utterances exports the older one twice | a | P2 |
| 6 | TR-07: alignment cache overflows past about 4,100 page lines | a | P2 |
| 7 | LC-8: lines from before a carried-on session stamped `00:00:00`, not marked estimated | a | P2 |
| 8 | Updates after an utterance's final: doubled line, or a lost final | a | P2, tests first. P4 logs whether Meet ever sends one. |
| 9 | A carried-on session re-sends a doubled-id line the first session stored | a | P2 |
| 10 | A phrase held twice, or a fully repetitive row, exported two or three times | c | Synthetic input only; repeats, no loss. |
| 11 | Meet answering both of two duplicate requests shows a doubled fragment | c | Never seen. P4's channel log would show it; reopen if it does. |
| 12 | LC-3: deleting a call during its export still writes its files | a | P3 |
| 13 | LC-5: a download left in progress uses up every attempt | a | P3. The "Ask where to save" trigger was checked with a profile setting on 2026-11-28: Chrome does ask although CallScribe requests no dialog (headless Chromium dismisses it at once, so the download ends as canceled). What a windowed Chrome reports while the dialog is open is P4's Task 8 (his word on 28 Nov: "Include it"). |
| 14 | LC-6: audio blob URLs freed only by worker timers | a | P3 |
| 15 | LC-7: a force-closed IndexedDB connection is cached for good | a | P3 |
| 16 | DT-10: two chunk limits, dead code, the stale `hideCaptions` key | a | P1 |
| 17 | A page-closed session end is sent once; bfcache restore refuses the last chunk | c | By design; the stale sweep covers it. |
| 18 | SEC-02: `disconnect(null)` leaves the tap's bookkeeping out of step | a | P5 |
| 19 | SEC-03: a remote track with a silent Web Audio path is recorded as silence | a | P5. Slack's path can't be checked live (his choice), so the plan picks the rule from the fixture: doubled audio is better than silence. |
| 20 | SEC-04: prototype swaps route the muted mic into the recording | a | P5 (brand checks). The iframe route can't be closed; known-gaps gets the honest wording. |
| 21 | SEC-05: a track added to a page destination's stream passes as its own output | a | P5 |
| 22 | SEC-06: wrapped constructors fail `x.constructor === RTCPeerConnection` | a | P5 |
| 23 | SEC-07: a same-origin opener might catch the handshake | a | P5, browser test first. |
| 24 | SEC-08: `paramFeeders` never pruned for closed contexts | a | P5 |
| 25 | RT-5: the CC fallback opens and closes Meet's captions tray every 5 s | a | P6. P4 checks the tray in a non-English Meet UI (`?hl=`). |
| 26 | RT-6: the closed language menu keeps focus; arrow keys change the language | a | P6 |
| 27 | RT-7: the overlay has no keyboard or screen-reader support | a | P6 |
| 28 | REC stays on 2 to 4 minutes when an earlier session of the tab was never ended (also in KG) | a | P3 |
| 29 | DT-01: README and comments describe receiver-track capture | a | P1 |
| 30 | DT-02: README recipe omits `languages.js`; without it settings are ignored | a | P1 |
| 31 | DT-03: `test/live/meet-live.mjs` cannot record audio or start the feed | a | P1 removes it (dead since 0.3.0, and it cannot run next to the installed extension). P4 brings the working rig into the repo. |
| 32 | DT-04: stale entries in known-gaps | a | P1 |
| 33 | DT-05: known-gaps says nothing about the speaker tap's limits | a | P1 |
| 34 | DT-06: tests for the removed caption hiding cannot fail | a | P1 |
| 35 | DT-07: stale install, test and e2e lines in the README | a | P1 |
| 36 | DT-08: store screenshots show old file names and an old popup heading | a | P1 fixes the HTML and re-renders; the upload waits for the release. |
| 37 | DT-09: comments and dated specs describe the removed caption hiding | a | P1 |
| 38 | DT-11: "throwaway" header and two test titles that say the opposite | a | P1 |
| 39 | DT-12, DT-13: test script, `engines`, the typeless-package warning (also in KG) | a | P1 |
| 40 | DT-14: no `minimum_chrome_version`; incognito not decided | a | P1. Incognito: decided, documented only. |
| 41 | DT-15: no CI; `db.js`, popup, offscreen untested | a | CI for unit tests in P1. In P3, where that code changes: unit tests for the offscreen document and for `db.js`'s connection handling, and a browser suite (`storage`) for `db.js`'s data functions on real IndexedDB. Popup unit tests and e2e in CI: not planned yet. |
| 42 | DT-16: `package.sh` zips the working tree; e2e helpers repeated | a | P1 |
| 43 | e2e suites fail on a busy machine; a silent poll; ffmpeg-less skip | a | P1. Includes `npm run e2e` stopping at the first failing suite. |

### From known-gaps.md

| # | Item | Bucket | Where it goes |
|---|---|---|---|
| 44 | Real calls, Meet: mute selectors (also non-English), feed and page captions merging, overlay placement, cost of the mute observer | b | P4 |
| 45 | Real calls, Slack huddle: never tested live | c | His choice: Slack stays on the fixture. The README already says so. |
| 46 | Web Store update during a call | b | Checked at the release: a test call stays open while the update installs. |
| 47 | Caption language codes (`vi-VN`, `cmn-Hans-CN`, `cmn-Hant-TW`) | b | P4 |
| 48 | Caption language switch-over (overlap, Meet re-asking) | b | P4 |
| 49 | Merge thresholds on real Chinese, Japanese, Thai captions | b | P4 records fixtures; tuning, if they fail, goes to P7. |
| 50 | Dead page link (2026-11-10) | c | One cause found and fixed in 0.3.4; the overlay warns. P1 corrects the entry. |
| 51 | Feed lines delivered twice, trigger unknown | c | Folded since 0.3.3. Watch real calls. |
| 52 | Feed/CC flip-flopping | c | Fixed 0.3.3 to 0.3.5; the documented cost stays. |
| 53 | Feed dying mid-speech: 38 to 39 s until CC is pressed | c | |
| 54 | Sleep or a frozen tab: second session, a few seconds of audio lost | c | |
| 55 | Clock changes | c | A redesign. |
| 56 | Storage is not incremental | c | A redesign; retention bounds it. |
| 57 | Long calls scrolled back: 70 to 100 ms hitch | a | P6 |
| 58 | Very long calls: the merge is not incremental | c | The cache part is item 6. |
| 59 | A long turn exported as one paragraph | c | |
| 60 | Same short word from two people as the feed dies | c | |
| 61 | "Save again" after a cancelled audio download saves the transcript twice | a | P3 |
| 62 | Transcript header after a late audio save | c | Fixing it would mean a second transcript file. |
| 63 | Session limit: a 7th rejoin is not recorded and nothing says so | a | P6 (the overlay says it). |
| 64 | Captions picked up up to 1 s late | c | |
| 65 | The page can still detect CallScribe | c | |
| 66 | Render keepalive costs CPU while hidden | c | By design. |
| 67 | Script order verified only in Chromium 145 | a | P1 runs the attacker e2e on the newest local Chrome for Testing and records the versions. |
| 68 | Not built: onboarding or consent screen | d | F2 |
| 69 | Not built: "announce in chat" | d | F2 |
| 70 | Not built: overlay in fullscreen and picture-in-picture | d | F1 |
| 71 | Not built: overlay hidden from screen shares | d | F1, feasibility first: a page cannot hide part of itself from a tab or screen capture. |
| 72 | Not built: native-looking `toString` on wrappers | c | Low value; detection is accepted (item 65). |
| 73 | No e2e for the view staying put, or rows updating in place | a | P1 |
| 74 | The e2e "new line keeps the view" check runs at the top, so it cannot fail | a | P1 |
| 75 | Not browser-tested: offscreen sender check, frozen-tab probe, "(1)" download adoption, suspended AudioContext, audio off without ffmpeg | a | P3 (first three), P5 (suspended context), P1 (ffmpeg). |
| 76 | Minor diagnostics: `send` logged before it is sent; FileReader error drops a chunk silently | a | P5 |

### Found while taking this inventory

| # | Item | Bucket | Where it goes |
|---|---|---|---|
| N1 | Four unit tests fail on Node 22.15.0 and 24.11.0 (`test/audio-hook.test.cjs` two, `test/bridge-order.test.cjs` two). Node's `EventTarget.removeEventListener(type, fn, true)` leaves the listener there before Node 26; the product code is right, the test helper leans on Node. | a | P1 |

### Found on Plan 2's live call (2026-11-28)

| # | Item | Bucket | Where it goes |
|---|---|---|---|
| 77 | When Meet's captions (CC) come on mid-call, the sentence the feed had just finished is exported twice: once as its feed line and again at the start of the first page row. The timed feed lines the row covers are dropped as well, so that stretch is one paragraph with one timestamp. No speech is lost. The same on 447ee6c, so it predates Plan 2. | a | P7, no longer conditional for this item. Not P3: the rule is in `mergeSources` (`src/shared/merge.js`), and P3 touches no transcript code. P4 records one more switch (also the CC fallback's, after the feed dies) to see how far back a row can reach. |

**Item 77, the cause and the test.** `mergeSources` compares a page row only with feed lines that ended no more than `NEAR_MS` (3 s) before the row was first read. Meet's caption row begins with the whole current utterance, which can have ended longer ago than that: on the call (meeting `aub-wpmq-mgs`) line 14 ended 3,228 ms before the row was first read. So line 14 is not compared with the row, the row then "has speech the feed lacks", it is kept whole, and the feed lines it does hold (15 to 21) are dropped. With the row read 3,000 ms after line 14's end, the same input gives the right result (the control below). A fix has to let a page row reach back to the feed line it opens with; it needs its own tests for a row that merely repeats an old sentence. The reproduction, which fails on 7afa745 and on 447ee6c (times are the call's, in ms from line 13's start; lines 15 and 16 end at made-up times):

```js
const { mergeSources } = require("../src/shared/merge.js")
const S = "Sahaj Jain", D = "spaces/XH55gXVleFUB/devices/430"
const feed = [
  { speaker: S, device: D, text: "13 is about a red kite flying high over the beach.", start: 0, end: 2604 },
  { speaker: S, device: D, text: "14 the coffee shop on the corner closes early on Mondays.", start: 5370, end: 9008 },
  { speaker: S, device: D, text: "15 mentions a small bridge that crosses the river near the mill.", start: 11949, end: 16500 },
  { speaker: S, device: D, text: "16, the children build a sand castle with three tall towers.", start: 18349, end: 22500 },
]
const page = [{ speaker: S, start: 12236, end: 23000, text: feed.slice(1).map((f) => f.text).join(" ") }]

test("item 77: a CC row that opens with the feed's last sentence adds nothing", () => {
  assert.deepEqual(mergeSources(feed, page).map((u) => u.text), feed.map((f) => f.text)) // today: lines 13 and 14, then the whole row
})
test("control: the same row first read 3 s after line 14 ended is dropped today", () => {
  assert.deepEqual(mergeSources(feed, [{ ...page[0], start: 9008 + 3000 }]).map((u) => u.text), feed.map((f) => f.text))
})
```

The call's stored session, its caption-channel log and a replay script are in Plan 3's prototype directory (`.superpowers/plan3-prototype/feed-cc/` in the Plan 3 planning worktree, gitignored; it may be gone).

No TODO or FIXME in `src/`. No unfinished item in the two specs: every goal of the overlay spec is built (a muted mic is amber in the status row; the collapsed dot stays red for it, by a later decision), and the caption-language spec's unverified part is items 47 and 48.

## Plan sequence

Sizes are tasks in the plan, as a guess before each plan is written.

| Plan | What | Items | Size | Needs |
|---|---|---|---|---|
| **P1 Groundwork** | Unit suite on Node 22.15+, CI for it, e2e that passes on a busy machine and always runs every suite, packaging from a commit, minimum Chrome version, dead code, vacuous tests, docs that match the code | 16, 29 to 43, 67, 73, 74, part of 75, N1 | 10 tasks | Nothing. Written: `2026-11-28-groundwork.md`. |
| **P2 Transcript and caption feed** | Channel replaced under one label, stream restart between utterances, cache sizing, carried-on session times and re-sends, updates after a final | 1, 5 to 9 | 8 tasks (six fixes, the gates, the merge and live call) | P1 (merged, `main` 447ee6c). Written: `2026-11-28-transcript-fixes.md`. All in `merge.js`, `format.js`, `meet-channels.js`, `main.js` `save`; `google-meet.js` is not touched. |
| **P3 Export and storage** | Delete during export, downloads left in progress, blob cleanup, dead IndexedDB connection, REC badge, "Save again" saving only what is missing, tests for `db.js` and the offscreen document, three browser tests, and the `export` suite's own faults | 12 to 15, 28, 61, part of 41, part of 75, two of the groundwork test minors | 9 tasks (the suite, two storage fixes, four export fixes, the gates, the merge and live call) | P1 and P2 (merged, `main` 7afa745). Written: `2026-11-28-export-storage.md`. All in `src/background/index.js`, `src/shared/lifecycle.js`, `src/shared/db.js`, `src/offscreen/offscreen.js` and `src/popup/popup.js`: no file P2 changed, and nothing in `main.js` or `format.js`. |
| **P4 Live-call check** | Bring the rig into the repo, then solo Meet calls on `main`: language codes, switch-over, non-English UI, CJK and Thai fixtures, tap node counts on a long call, channel open/close order, replies to duplicates, updates after a final, overlay placement, mute-observer cost. One read-only look at the tiles on a real call with other people (TR-05). Output: fixtures, measured facts in known-gaps, and what P5 to P7 should assume | 2, 4, 44, 47, 48, 49; measurements for 1, 3, 8, 11, 25, 77 | 10 tasks: three of code (test tooling, the analysis library, the rig and its self-test), four of live calls, the Save-dialog check, the real-call look, the findings and gates | P2 and P3 merged (`main` b79e47f). Written: `2026-11-28-live-call-check.md`. Nothing under `src/` changes. A quiet machine, Sahaj not in a call; the real-call look and the merge need his word. Meet only. |
| **P5 Audio tap and page hooks** | Brand checks, WebIDL overloads, own-track rule, covered rule, constructor identity, handshake timing bound, pruning, finished sources forgotten, suspended-context test, two diagnostics | 3, 18 to 24, part of 75, 76 | 8 tasks | P4's node counts and Slack fixture decisions. Security-sensitive: the mic gate must keep failing closed; attacker e2e with a positive control for each fix. |
| **P6 Overlay and fallback** | Captions tray flapping, language-menu focus, keyboard and screen-reader support, session-limit notice, scrolled-back hitch, `selfName()`, an error inside `onSettings` | 25 to 27, 57, 63, the fix for 2, and the `onSettings` row of open-issues | 6 tasks | P4 (tray in a non-English UI, the tiles). P1's overlay e2e. |
| **P7 Feed model and merge tuning** | A page row that opens with a feed line from before its window (item 77, always). Only if P4 says so: "the latest reply decides" for the caption subscription; merge thresholds for scripts without spaces. Also Plan 2's deferred merge minors (below) | 77; 4, 49 | Design first, then 3 to 4 tasks | P4's recorded orderings and fixtures. Items 4 and 49 may end as "accepted" with the evidence written down; item 77 is built. |
| **F1 Overlay in fullscreen and picture-in-picture, hidden from screen shares** | Items 70, 71 | Design with Sahaj (mockups), then a plan | Medium | After the fix plans. Start with a spike: Meet moves a hidden tab's call into a Document Picture-in-Picture window, and no web API hides part of a page from capture. |
| **F2 First-run consent screen and "announce in chat"** | Items 68, 69 | Design with Sahaj, then a plan | Medium | After the fix plans. Touches the store listing and PRIVACY.md, so the wording is his. |
| **Release** | One Web Store release with everything: full e2e and crash suite on a quiet machine, a live Meet call, zip from the release commit, listing text, the two new screenshots, the update-during-a-call check (item 46) | 36 (upload), 46 | 1 task list | Everything above. His sign-in and his word. |

Order as he chose it: P1, P2, P3, P4, P5, P6, P7 (item 77; the rest of it if needed), F1, F2, the release.

## Carried forward from P1, P2 and P3

- **To P4, from P1's live call (2026-11-28):** the rig's `meet-cc-toggle.mjs` no longer finds Meet's CC button (its log: `cc at start {"button":"?","region":false}`; the `c` press opened no caption region), so that call had feed lines only and the DOM/CC fallback has not been tested live since before groundwork. Repair the rig's CC selectors (Meet's lazily loaded captions tray) first, then rerun the page-caption half of the groundwork check. P2 does not rely on the rig's CC press. **Corrected by P2's live call the same day:** there the same press did open the captions (`pressed c at 60 -> {"button":"?","region":true}`; the call had one page row), while the button probe still read `?`. **Corrected again by P4's planner from the two calls' caption-channel logs:** the press landed on both calls. Meet sent its own CC request (seq 3, `en-US`) 0.2 s after each press and the server answered within 50 ms. On the groundwork call no caption region appeared and no page line was stored in the 40 s that followed; on P2's call the first page row was read 3.6 s after the request (which is why item 77 showed: the row opened with a sentence that had ended over 3 s earlier). So the open question is what happens after a press that worked (the region not drawn in the rig's background window, drawn in Meet's picture-in-picture document, or not read), and P4's first live task classifies it. No check may assume a caption region follows a press until then.
- **To P4, asked by P2:** whether Meet ever opens a second `captions_v2` before closing the first, and whether a replaced channel ever outlives its replacement; whether utterance ids continue across a resubscription; whether Meet ever sends a version after a final, or the same version again; one carried-on call (the tab frozen past the stale limit) to read the second transcript's `~00:00:00` lines and check that nothing is repeated.
- **Found by P2, now placed (2026-11-28, by P3's planner):** the `onSettings` row of `docs/open-issues.md` (an error thrown inside it escapes as an unhandled rejection) goes to P6, which works in `src/content/main.js`. Of the groundwork ledger's deferred test minors, the two in `test/e2e/export.mjs` (a fixed sleep before an exact size check; `kickSweep` ignoring its wait) are in P3's Task 1; `preflight()` not validating `E2E_SLOW` and `store/package.sh` with a missing version field go to P4, which brings test tooling into the repo.
- **To P7, from P2's build (its final review, kept only in a gitignored ledger):** `lineKey` in `src/content/main.js` has no fallback for a line without a `ref` (no path makes one today); a doubled-id line across a stream restart gives one extra line (a repeat); an update after a final with a short unrelated text can replace a doubled-id line's final (Meet has not been seen to send one); no test that the token-key cache lets a long call go.
- **To P4, from P3:** one more feed-to-CC switch recorded for item 77, including the CC fallback's own (the feed dies, CC is pressed). With Sahaj's word, because it shows a window on his desktop (given on 28 Nov, so it is a task of P4): a windowed Chrome for Testing with "Ask where to save each file" on, to see a download stay in progress while the dialog is open and the call end as saved once it is answered.
- **To P5, from P3:** the suspended-AudioContext browser test is the last "Not browser-tested" bullet in known-gaps.
- **Found by P4's planner, offline (2026-11-28, headless Chromium 145, no Meet call):** RT-4's mechanism holds in a real browser: on a page that starts a short source every 300 ms and never disconnects it, every finished source stays alive with the extension loaded (88 of 87 made) and one or two without it (of 103). So counting live `AudioNode` objects on a real call measures what the tap holds, and the same page is P5's browser test. A script injected at document start does not stop the page bridge on b79e47f, so P4 can log the caption channel from its first frame. In the two earlier calls' logs, utterance ids continued across Meet's own CC request (1 to 11, then 11 to 18), there was no update after a final in 524 caption updates, and Meet answered its own request while CallScribe's subscription was live.

## Rules each later plan carries

- Tests first; every fix has a test that fails on the commit before it. A guard test that passes on old code needs a mutant that fails it (`references/capture-extension-defect-classes.md` in the live-speech-pipelines skill lists the classes and their tests).
- The standing user decisions: the mic is not recorded while the mute state is unknown; a call is deleted 30 days after both downloads complete; a canceled download is not retried; the CC fallback only presses CC on and reads it, with no try cap.
- No new permissions, no dependencies, no network calls.
- No version bump, no zip for upload, no push, no publish before the release step.
- e2e suites run one per background terminal call. From P1 on, `npm run e2e` runs them all and reports each.
- Live checks follow the rig rules in the skill: one rig run per background terminal call through `with-virtual-mic.sh`, restore the default microphone, delete test exports by exact meeting code, clear the extension's error list afterwards. Slack is tested on the fixture only.
- Docs change with the behaviour, in the same task. An item that is fixed leaves `docs/open-issues.md`; an item that is accepted moves to `docs/known-gaps.md`.
