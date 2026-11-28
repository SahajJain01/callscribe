# Export and storage fixes (Plan 3 of the roadmap) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the export and storage items the roadmap gives Plan 3: a call deleted while it is being saved, a download Chrome keeps in progress, audio URLs nobody frees, a database connection Chrome closed, REC left on after a call, and "Save again" writing a file twice; and give `db.js` and the offscreen document their first tests.

**Architecture:** Nine tasks, run one after another. Task 1 repairs the export e2e suite and adds the three browser tests the docs owe. Tasks 2 and 3 are storage (`db.js`, the offscreen document). Tasks 4 to 7 are the export job in the service worker and its state machine, each with failing tests first and its docs in the same task. Task 8 runs every gate once. Task 9 merges to `main`, which is live in Sahaj's Chrome, and needs his word.

**Tech Stack:** Plain MV3 Chrome extension JS, no build step, no dependencies. Unit tests: `node --test` (519 tests at the start, `npm test`). e2e: headless Chromium 145 and Chrome for Testing 157 over CDP (`npm run e2e` = `node test/e2e/all.mjs`).

**Spec:** `docs/superpowers/plans/2026-11-28-callscribe-roadmap.md` (items 12, 13, 14, 15, 28, 61, the `db.js` and offscreen part of 41, three of the browser tests of 75) and the rows of `docs/open-issues.md` each task names. The findings are argued in the lifecycle audit, gitignored, on this machine: `/home/acer/repos/callscribe/.superpowers/audit/2026-11-22/lifecycle.md` (LC-3, LC-5, LC-6, LC-7). Where this plan and the audit differ, the plan wins.

**Planner's prototype (optional reading):** every rule below was applied to a scratch copy of 7afa745 and run with every new test: 552 unit tests green on Node 22.15.0, 24.11.0 and 26.12.1; `npm run e2e` 9 of 9 and `e2e:crash` 1 of 1 on Chromium 145; `export` and `storage` on Chrome for Testing 157. Each new test fails on 7afa745 unless this plan calls it a guard, and each guard's mutant was run. The diff, the tests, the probes and the logs are in `/home/acer/repos/callscribe/.worktrees/subagent-work-default-w82-e55bd0/.superpowers/plan3-prototype/` (gitignored; it may be gone). The plan does not depend on it, and the build still goes test first.

## Global Constraints

- **Work only in your worktree.** `/home/acer/repos/callscribe` (the main checkout) is the unpacked extension Sahaj's Chrome runs: never edit, check out, reset or package there before Task 9. Don't touch `~/Downloads/CallScribe` or his Chrome profile before Task 9.
- **User decisions that stand:** the mic is not recorded while the mute state is unknown. A call is deleted 30 days after both downloads complete; never-exported calls are kept. A canceled download is not retried. The CC fallback only presses CC on and reads it, every 5 s, with no try cap.
- No new permissions in `manifest.json` (`chrome.downloads.cancel` is covered by `downloads`), no dependencies, no network calls from the extension.
- Don't bump the version, don't write a zip into `store/`, don't push, don't publish. One Web Store release follows the whole roadmap.
- **A file is written once, and never for a call the user deleted.** No rule here may start a second download of a file that is saved or still downloading, and none may delete or overwrite a file in Downloads.
- **The database stays as it is:** no `VERSION` change in `src/shared/db.js`, no new store or index. One new field on a stored call: `export.waiting` (`true`, present only while it is). The build before this plan ignores it, so rolling back is safe.
- Behaviour a user could notice changes in exactly these places, each named in its task: a call waiting on Chrome shows "Saving to Downloads…" with its own line and is not counted as failed (Task 4); deleting a call cancels its unfinished downloads (Task 5); "Save again" saves only what is missing (Task 6); REC goes off sooner after a call and comes back with the next save if it was lost (Task 7); storage works again after Chrome closed the database connection (Task 2). Anything else that changes behaviour is out of scope: stop and report.
- `git diff --stat 7afa745..HEAD -- src manifest.json` may list only `src/background/index.js`, `src/shared/lifecycle.js`, `src/shared/db.js`, `src/offscreen/offscreen.js`, `src/popup/popup.js`. Nothing in `src/content/`, `src/page/`, `src/shared/merge.js` or `src/shared/format.js`.
- Existing tests are not weakened. Existing assertions change in two places only: `test/e2e-lib.test.mjs` (the suite list, Task 2) and the three repairs to `test/e2e/export.mjs` that Task 1 names. Any other change to an existing assertion: stop and report.
- A guard test (one that passes on today's code) counts only once its mutant has failed it. Each task names its mutants; put them in a scratch copy (`git ls-files | xargs cp --parents -t <dir>`), never in the worktree. An e2e mutant runs as `CALLSCRIBE_EXT=<scratch copy> node test/e2e/all.mjs <suite>` from the worktree.
- A unit test that holds a download in progress enables `t.mock.timers.enable({ apis: ["setTimeout"] })` and asserts before it awaits the held `session-end` or `export` reply, so a fault fails the test instead of hanging it.
- Line numbers are from 7afa745. Tasks 4 to 7 edit the same two files, so later ones shift: match by content.
- e2e suites run one invocation per background terminal call, with notify. No real-Meet rig and no virtual microphone before Task 9.
- When an e2e suite a task did not touch fails, rerun it once alone. If it fails again, run the same suite from a `git archive main` copy at the same load: a failure the base shares is reported, not fixed here.
- Style: ES modules in `background/`, `shared/lifecycle.js`, `shared/db.js`, `offscreen/`, `popup/` and `test/e2e/`, 2-space indent, no semicolons, double quotes. Match neighbouring code.
- Docs change with the behaviour, in the same task. A fixed item leaves `docs/open-issues.md`; an accepted one moves to `docs/known-gaps.md`.

## Decisions

| Decision | Whose | Value |
|---|---|---|
| Build order: export and storage third | Sahaj (card, 27 Nov) | This plan follows the transcript fixes (merged, `main` 7afa745). |
| Web Store releases | Sahaj (card, 28 Nov) | "One when everything is built". Nothing here is packaged for upload. |
| Test calls | Sahaj (card, 27 Nov) | "Meet test calls OK; Slack stays on the fake page". Task 9 is one solo Meet call. |
| Merge to `main`, reload his extension, run the test call | **Pending: Sahaj** | Asked on a card at Task 9. Only his answer counts. |
| LC-5: what a download in progress means | Planner | Not a failure. The job stays `pending` with `waiting: true`, the attempt is given back, it is due at once, and no retry alarm is set: the download finishing (`downloads.onChanged`) or the 2-minute sweep looks again. It waits for as long as Chrome reports the download in progress. The audit's alternative (let `failed` jobs be found again) leaves "Not saved" on screen while the file lands. |
| LC-5: how long a second look waits | Planner | 2 s (`CHECK_WAIT_MS`), not the first attempt's 60 s: a sweep must not sit a minute on every waiting file. |
| LC-3: what Delete does to downloads | Planner | It cancels this call's downloads that Chrome has not finished (the ones recorded on the row, and the one the running job is waiting on) and the job starts nothing more. A file Chrome already finished stays: the popup's confirm text says "Files already in Downloads stay". Downloads started with the popup's Transcript or Audio button are not tracked and not canceled. |
| LC-6: who frees an audio URL | Planner | The offscreen document, 15 minutes after it made it, unless the worker asked sooner. The worker's own 10-minute timer goes (Chrome suspends the worker, so it never ran reliably). The document is not closed: a close can race a URL request, and Task 2 removes the other reason to close it. |
| LC-7: which connections | Planner | Every context that uses `db.js` (worker, offscreen document, popup): the fix is in `db()`. The cached connection is dropped only when the event is about that connection, so a late event from an old one cannot drop its replacement. |
| `db.js` tests | Planner | The connection handling gets Node unit tests on a stub of `indexedDB.open`. The data functions get a browser suite (`storage`) on Chromium's real IndexedDB: their behaviour is IndexedDB's (transactions, indexes, cursors), and a hand-written fake would only test the fake. CI still runs unit tests only. |
| Item 61: what "Save again" keeps | Planner | Every file that is saved or still downloading. Only the rest is started. The transcript already in Downloads is not rewritten, so after a late audio save its header still says the audio was not saved (roadmap item 62, accepted); the popup's Transcript button writes a current one. |
| Item 28: when another session of the tab holds REC | Planner | Only while it is live and saved within the last 2 minutes (`STALE_MS`), the sweep's own limit for a session that does not answer. And an accepted transcript save shows REC again, so a badge lost for any reason is back within one save (3 s while captions arrive, 15 s otherwise). Asking the tab instead was tried on paper and dropped: the wait for its answer opens a window in which a new session's REC can be cleared. |
| "Ask where to save each file" | Planner | Checked with the profile setting, as the roadmap says: Chrome does ask although the request says `saveAs: false`. Headless Chromium dismisses the dialog at once (`USER_CANCELED`), so the waiting state is tested with a slow download, and a windowed Chrome is not part of this plan. |
| The feed and CC repeat from Plan 2's live call | Planner | Not this plan: it is a rule in `mergeSources` (`src/shared/merge.js`). Reproduced in a unit test and recorded as roadmap item 77 for P7. |

## Verified against 7afa745 (2026-11-28)

| Item | How | Result |
|---|---|---|
| 12, LC-3 | Worker harness: a held audio download, popup Delete, then the download completes. Browser: a slow download recorded on a row, Delete, then the server finishes | Reproduced: the transcript download starts after the delete; in the browser the deleted call's file lands in Downloads. |
| 13, LC-5 | `settleExport` with both files in progress; browser: a slow download recorded on a row at its fifth attempt | Reproduced: `failed` with `attempts: 5`, off the sweep's list; the popup says "Not saved: transcript: still downloading" with Save again, and the file lands afterwards while the call stays failed. |
| 13, the trigger | A profile with `download.prompt_for_download: true`, then `chrome.downloads.download({ saveAs: false })` | Chrome asks: in headless Chromium 145 the item is `interrupted`, `USER_CANCELED` within 0.5 s (the dialog cannot show), and completes with the setting off. What a windowed Chrome reports while the dialog is open was not observed. |
| 14, LC-6 | Offscreen unit harness; worker harness with mocked timers | Reproduced: a URL is never freed unless the worker asks; the worker's only fallback is a `setTimeout` of 10 minutes. |
| 15, LC-7 | Browser: `Storage.clearDataForOrigin` (IndexedDB) on the extension's origin closes every open connection, as a disk error does | Reproduced, and wider than the audit says: afterwards every `db.js` call fails with `InvalidStateError` in the popup page, the offscreen document and the service worker, each until that context restarts. |
| 28 | Worker harness: two live rows in one tab, the newer one leaves | Reproduced: REC stays. |
| 61 | Worker harness and browser: audio canceled, transcript saved, Save again | Reproduced: a second transcript, `… (1).md`. The mirror case (audio saved, transcript failed) saves the audio twice. |
| 75, three browser tests | Browser probes | All three behave as the code intends on 7afa745 (a tab gets no audio URL and cannot free one; a frozen tab leaves `tabs.sendMessage` unanswered; a download Chrome renamed `… (1).md` is adopted). They are guards; Task 1 names their mutants. |
| `export` e2e, a fault of its own | Three runs at a load of about 6 on 8 cores | 2 of 3 failed "choosing saves captionLang and keeps other settings" with `{"autoDownload":true,"captionLang":"vi-VN"}`: the suite's first settings write crosses the worker's install handler. Same on 7afa745; likely the one-off `export` failure in Plan 2's Task 5. |

## Review Focus

1. **Chrome was restarted while a call waited on a download.** The recorded download is gone; the file must be started again, once, and the call end as saved (Task 4, "no longer knows").
2. **Save again while a download of that call is still in progress** (a second click, a popup left open). No second copy of that file (Task 6, "still in progress").
3. **The computer wakes after a long sleep with a leftover session in the call's tab.** REC may go when the leftover is swept and must be back at the live session's next save (Task 7, "after a long sleep").
4. **Delete arrives between the two files.** The audio is saved, the transcript just asked for: the audio stays, the transcript is canceled, nothing else starts (Task 5, "between its two files").
5. **The same call's audio is asked for twice at once** (the job and the popup's Audio button). Each URL has its own life: freeing one leaves the other (Task 3, "each URL on its own clock").

## Not in this plan

- Roadmap item 62 (the transcript header after a late audio save): accepted. Tasks 4 and 6 widen its known-gaps entry, since both add ways to get there.
- Roadmap item 77 (a sentence exported twice when CC comes on mid-call): `src/shared/merge.js`, P7. Its row in `docs/open-issues.md` ("Transcript") stays.
- The `onSettings` row of `docs/open-issues.md`: `src/content/main.js`, moved to P6 in the roadmap. It stays in open-issues.
- Closing the offscreen document when idle, and incremental storage (roadmap item 56).
- Unit tests for the popup, and e2e in CI: the DT-15 row keeps both.
- A windowed-Chrome check of the Save dialog: listed for P4 in the roadmap, as optional.
- `preflight()` not validating `E2E_SLOW`, and `store/package.sh` with a missing version field (groundwork minors): moved to P4 in the roadmap.

---

### Task 1: The export suite's own faults, and the three browser tests owed (item 75, groundwork minors)

**Files:**
- Modify: `test/e2e/export.mjs:1-30` (the list in the header), `:91` (first settings write), `:103-106` (`kickSweep`), `:253-257` (the size check of scenario 3), after `:301` (new scenario 5c), `:459-470` (scenario 12), before `:522` (new scenario 16)
- Docs: `docs/known-gaps.md` ("Test debt")

No product code. Everything this task adds passes on 7afa745, so its checks are guards.

- [ ] **Step 1: the three repairs** (the only existing lines of this suite that change):
  - **Settings.** Before the suite's first settings write (`:91`), wait up to 10 s, polling every 100 ms, until the stored settings have a `recordAudio` key (the worker's install handler has written its defaults); if they never do, print `FAIL control: the worker stored its default settings` through `check`. Then write as today.
  - **`kickSweep`.** A `waitFor(periodicSweep, …)` that returns null is a failed `check` ("the worker's periodic sweep alarm exists before a test fires it early"), not ignored.
  - **Scenario 3.** The fixed `sleep(1500)` before the exact size check goes: wait (same 15 s) until the `.webm` of `tailend` exists with size 5000, then assert as today.
- [ ] **Step 2: scenario 5c, "resume adopts a download Chrome renamed with (1)".** Write a plain file `CallScribe/renamedjob_bb2.md` into the downloads directory with `fs`. Note `requestedAt = now() - 50`, then from the worker start a download of a `data:text/markdown` URL to `CallScribe/renamedjob_bb2.md` (`conflictAction: "uniquify"`); control: `renamedjob_bb2 (1).md` appears. Put a row `slack-huddle-rs-bb2`, title `renamedjob`, ended, `todo: 1`, `tabId: 999999`, with `export: { state: "running", owner: "dead-worker", attempts: 1, nextAttemptAt: 0, folder: "CallScribe", base: "renamedjob_bb2", files: { transcript: { state: "starting", name: "CallScribe/renamedjob_bb2.md", requestedAt } }, log: [] }`. `kickSweep`, wait for `done`, sleep 2 s. Check: the job's transcript record has that download's id and `filename === "renamedjob_bb2 (1).md"`, and `filesFor("renamedjob").length === 2`.
- [ ] **Step 3: scenario 12, the frozen tab's probe.** `callRows` also returns `tabId`. Right after the tab is frozen, in the worker: race `chrome.tabs.sendMessage(tabId, { type: "tab-status" })` (answered or refused) against a 4 s timer; check it is the timer ("a frozen tab leaves the liveness probe unanswered for 4 s"). Note the time before `kickSweep`; after the row is `done`, check `export.claimedAt - thatTime >= 3000` ("the sweep gave the frozen tab its 3 s to answer, then went on").
- [ ] **Step 4: scenario 16, "the offscreen document answers only the service worker",** placed last. Start a call `slack-huddle-e2e-offs1` titled `offscreencall`, one 4,000-byte chunk, end it; control: its two files appear (so the offscreen document exists). Then:
  - from the tab's content-script world, `{ target: "offscreen", type: "make-url", id }` gets no `url`;
  - control: the same message from the worker gets `{ url: "blob:chrome-extension://…", size: 4000 }`, and `fetch(url)` in the worker reads 4,000 bytes;
  - the tab sends `{ target: "offscreen", type: "revoke", url }`: the worker's fetch still reads 4,000 bytes;
  - the worker sends the revoke: its fetch now fails.
- [ ] **Step 5:** `node test/e2e/all.mjs export`: `E2E: 1 of 1 passed`. Run it three times; the settings check must pass every time.
- [ ] **Step 6: mutants,** all three in one scratch copy, one run: (a) `src/offscreen/offscreen.js` without `sender.tab ||`; (b) `adoptable` in `src/shared/lifecycle.js` with `sameName = got === want`; (c) `PROBE_MS = 300` in `src/background/index.js`. Must FAIL: "a tab asking the offscreen document for an audio URL gets none", "a tab asking to free that URL changes nothing", "the renamed download is the job's transcript", "the sweep gave the frozen tab its 3 s". Nothing else may fail.
- [ ] **Step 7: docs.** `docs/known-gaps.md`, "Test debt", "Not browser-tested": remove the offscreen sender check, the frozen tab's probe and the "(1)" adoption. "an audio context suspended by autoplay rules" stays.
- [ ] **Step 8: commit.**

### Task 2: A database connection Chrome closed is opened again (item 15, LC-7), and `db.js` gets its tests (item 41)

**Files:**
- Modify: `src/shared/db.js:14-51` (`db`)
- Create: `test/db.test.mjs`, `test/e2e/storage.mjs`
- Modify: `test/e2e/lib.mjs:77-87` (`SUITES`), `test/e2e-lib.test.mjs:89-91` and `:99-101`
- Docs: `docs/open-issues.md` (LC-7 row, DT-15 row), `README.md` (the test section)

**Problem.** `db()` caches its connection for the life of the context and forgets it only on `versionchange`. When Chrome closes a connection on its own (a disk error, the extension's data cleared) it fires `close`; every later call then throws `InvalidStateError` until the context restarts. The worker restarts by itself after half a minute idle; the offscreen document and an open popup never do.

**Rule.** The cached promise is dropped when its own connection gets `versionchange` (after closing it), gets `close`, or fails to open, and only while it is still the cached one.

**Interfaces:**
- `db()` is unchanged for callers.
- `SUITES` gains `{ name: "storage", script: "test/e2e/storage.mjs", env: {}, tools: [] }` after `upgrade`. `npm run e2e` then runs nine suites.

- [ ] **Step 1: failing tests in `test/db.test.mjs`.** The stub decides what can be asserted, so it is given:

```js
let n = 0
async function fresh() { // a new copy of db.js on a stub indexedDB.open; opened[] are its connections
  const opened = [], fail = { next: false }
  globalThis.indexedDB = { open() {
    const req = {}
    queueMicrotask(() => {
      if (fail.next) { fail.next = false; req.error = new Error("open failed"); return req.onerror() }
      req.result = { n: opened.length + 1, closed: false, close() { this.closed = true } }
      opened.push(req.result)
      req.onsuccess()
    })
    return req
  } }
  const m = await import(`../src/shared/db.js?fresh=${++n}`)
  return { db: m.db, opened, fail }
}
```

  - "db() opens one connection and hands it out again": two calls at once and a third later give the same object; `opened.length === 1`.
  - "LC-7: after Chrome closes the connection on its own, the next call opens a new one": `typeof first.onclose === "function"`; after `first.onclose()`, `db()` gives another object, `opened.length === 2`, and the next call gives that one again.
  - Guard, "a version change closes the connection and the next call opens a new one": after `first.onversionchange()`, `first.closed === true`, `db()` gives another object, `opened.length === 2`.
  - Guard, "a late close of an old connection does not drop the current one": `first.onversionchange()`, `second = await db()`, then `first.onclose && first.onclose()`: `db()` is still `second`, `opened.length === 2`.
  - Guard, "a failed open is not cached": `fail.next = true`, `db()` rejects with `/open failed/`; the next `db()` resolves with `n === 1`.
- [ ] **Step 2:** run it: "LC-7" fails, the other four pass.
- [ ] **Step 3: failing browser suite `test/e2e/storage.mjs`.** Launch as `upgrade.mjs` does (headless, a fresh profile with the downloads directory set, the extension from `CALLSCRIBE_EXT` or the repo, no fixture server). Attach to the service worker and open `src/popup/popup.html` as a page. Helper `inPage(body)`: evaluates in the popup page `import("/src/shared/db.js").then((m) => body(m))`, returns the JSON result, and returns `{ threw: "<name>: <message>" }` when the body rejects. Rows are `{ id, platform: "slack-huddle", platformName: "Slack huddle", title: id, startedAt: t0 + at, updatedAt: t0 + at, utterances: [], audio: { chunks: 0, bytes: 0 }, ...extra }` with `t0` one hour ago. The checks, in order:

| Check | Steps | Expected |
|---|---|---|
| create, exists, update, update refused, missing | `createSession(st-a, todo 1)`; `createSession` of the same id with another title; `getSession`; `updateSession` setting `title = "renamed"`; `updateSession` setting a title and returning `false`; `getSession`; `updateSession("st-missing")` | results `"created"`, `["exists", "st-a"]`; the refused update returns its changed copy but `getSession` still says `"renamed"`; the missing one gives `undefined` |
| listSessions: newest first, with the total | rows `st-l1` to `st-l5` at `i * 1000`, odd ones `todo: 1`, even ones `exportDoneAt: t0 + i * 10`; `listSessions({ map: (s) => s.id })` | `["st-l5","st-l4","st-l3","st-l2","st-l1","st-a"]`, total 6 |
| listSessions: offset and limit | `{ offset: 2, limit: 2 }`; `{ offset: 50, limit: 5 }` | `["st-l3","st-l2"]`; `[]` |
| todoSessions | ids sorted; then `delete s.todo` on `st-l1` | `["st-a","st-l1","st-l3","st-l5"]`, then without `st-l1` |
| exportedBefore | `t0 + 20`; `t0 + 19` | `["st-l2"]`; `[]` |
| addChunk counts each chunk | to `st-a`: seq 2 (30 bytes), 0 (10), 1 (20), mime `audio/webm;codecs=opus`, check `() => ({ ok: true })` | all `{ ok: true }`; `audio` is `{ chunks: 3, bytes: 60, mime }` |
| replaced, not counted twice | seq 1 again with 25 bytes | `{ chunks: 3, bytes: 65, mime }`, `updatedAt` moved |
| a refused chunk | seq 3 with a check returning `{ error: "no", fatal: true }` | that verdict; the check saw `("st-a" row, false)`; `audio` unchanged |
| getChunks | after one chunk on `st-l5` too | `st-a`'s seqs `[0, 1, 2]`, sizes `[10, 25, 30]` |
| a chunk for an unknown session | `addChunk("st-ghost", …)` with a check returning `{ error: String(s) + deleted }` | `{ error: "undefinedfalse" }` |
| deleteSession | `deleteSession("st-a")`; `createSession(st-a)`; an `addChunk` whose check records its arguments | row gone, 0 chunk rows for it, `"deleted"`, the check saw `(undefined, true)` |
| deleted without a tombstone | `deleteSession("st-l5", { tombstone: false })`, create it again | `"created"` |
| collectOrphanChunks | chunk rows put directly for `st-orphan1` (two) and `st-orphan2` (one); one real chunk on `st-l4` | returns both orphan ids; 0, 0 and 1 chunk rows left |
| pruneTombstones | a tombstone `st-old` put directly, 8 days old; `pruneTombstones(now - 7 days)` | before: `createSession(st-old)` is `"deleted"`, 2 tombstones; after: `"created"`, `st-a` still `"deleted"`, 1 tombstone |
| control: the worker and the offscreen document read the database | one 600-byte chunk on `st-l3`; popup `{ type: "export-audio", id: "st-l3" }`; then from the worker `{ target: "offscreen", type: "make-url", id: "st-l3" }` | `{ ok: true }`; `size: 600` |
| control: Chrome closed the popup page's connection | a `close` listener on the page's `db()` connection; `Storage.clearDataForOrigin { origin: <extension origin>, storageTypes: "indexeddb" }` sent on the popup page's CDP session | the listener ran once (wait up to 10 s) |
| the popup page opens a new connection | `listSessions()` in the page | total 0 |
| the worker opens a new connection | popup `{ type: "list" }` | `{"sessions":[],"total":0}` |
| the offscreen document opens a new connection | the worker's `make-url` again | `{"error":"no chunks"}` |
| the new database has its stores and indexes | `createSession({ id: "st-new", startedAt: 1, todo: 1 })`, `todoSessions()` | `"created"`, 1 row |

  The suite ends `STORAGE E2E PASS` or `STORAGE E2E FAIL` and exits 0 or 1.
- [ ] **Step 4:** `node test/e2e/storage.mjs`: the last four checks fail (`InvalidStateError`), every other one passes.
- [ ] **Step 5: implement the rule** in `db()`.
- [ ] **Step 6: the suite list.** Add `storage` to `SUITES`. In `test/e2e-lib.test.mjs` the test "pickSuites: no names gives the eight default suites in order" becomes "… the nine default suites in order" with `"storage"` last, and the unknown-suite message lists `… export, upgrade, storage, crash`.
- [ ] **Step 7:** `npm test`: 524 pass. `node test/e2e/all.mjs storage upgrade`: `E2E: 2 of 2 passed`.
- [ ] **Step 8: mutants.** Unit: `forget` drops the cache whatever connection it is about: "a late close of an old connection" must FAIL. Browser, each alone with `CALLSCRIBE_EXT`: `addChunk` counting a chunk even when one is stored under its seq: "replaced, not counted twice" must FAIL; `listSessions` without the `advance(offset)`: "offset and limit" must FAIL.
- [ ] **Step 9: docs.** Remove the LC-7 row from `docs/open-issues.md`. Its DT-15 row becomes: the popup has no unit tests; `db.js`'s data functions are tested only in the `storage` e2e suite; the e2e suites do not run in CI. `README.md`, the test section: the `npm test` comment names the database connection; the `npm run e2e` comment names the storage checks.
- [ ] **Step 10: commit.**

### Task 3: The offscreen document frees the audio URLs it made (item 14, LC-6, the document's half), and gets its tests (item 41)

**Files:**
- Modify: `src/offscreen/offscreen.js`
- Create: `test/helpers/offscreen-env.mjs`, `test/offscreen.test.mjs`
- Docs: `README.md` (the test section)

**Problem.** A blob URL holding a call's whole audio lives in the offscreen document until the service worker asks to free it. A worker that Chrome suspended or restarted never asks.

**Rule.** Every URL `make-url` hands out gets its own timer of `REVOKE_AFTER_MS = 15 * 60 * 1000`; when it fires the URL is revoked. `revoke` revokes the URL and clears its timer. The sender check does not change.

**Interfaces:**
- `loadOffscreen()` from `test/helpers/offscreen-env.mjs`: a fresh copy of the real `src/offscreen/offscreen.js` per call, loaded the way `background-env.mjs` loads the worker (a `registerHooks` module hook; `chrome` bound in front of line 1; `../shared/db.js` resolved to `fake-db.mjs?instance=offscreen-<n>`). It returns `{ send, putChunk, store, worker, tab, stranger }`:
  - `send(msg, sender)` resolves `{ replied: true, value }` when the listener replied, `{ replied: false }` when it returned without keeping the channel open;
  - `putChunk(session, seq, bytes, mime = "audio/webm;codecs=opus")` writes a chunk row;
  - senders: `worker = { id: "extid" }`, `tab = { id: "extid", tab: { id: 7 } }`, `stranger = { id: "another-extension" }`.
- The tests use Node's own `Blob` and `URL.createObjectURL`, and `resolveObjectURL` from `node:buffer` to see whether a URL still resolves.

- [ ] **Step 1: the harness and failing tests** in `test/offscreen.test.mjs` (`ID = "google-meet-off-a1111"`):
  - "make-url: one blob from the session's chunks in seq order, typed by the first chunk without its codec": chunks seq 1 `[3, 4]` and seq 0 `[1, 2]`, another session's `[9, 9, 9]`: the reply has `mime: "audio/webm"`, `size: 4`; the URL's bytes are `[1, 2, 3, 4]` and its blob's type `audio/webm`. Revoke it at the end.
  - "make-url for a session without chunks answers an error and makes no URL": `{ replied: true, value: { error: "no chunks" } }`.
  - "revoke frees the URL": it resolves before; the reply is `{ ok: true }`; it no longer resolves.
  - "LC-6: a URL the worker never frees is freed by the document after 15 minutes, each URL on its own clock" (mocked `setTimeout`): make `first`; tick 10 min; make `second` and `third`, revoke `third`: `first` and `second` still resolve. Tick 5 min less 1 ms: `first` resolves. Tick 1 ms: `first` is gone, `second` resolves. Tick 10 min: `second` is gone.
  - "only the service worker is answered: nothing from a tab, another extension, or without the offscreen target": `make-url` and `revoke` from `tab` and from `stranger` give `{ replied: false }`; so do `{ type: "make-url", id }` and `null` from the worker; a URL the worker made still resolves afterwards. Revoke it at the end.
- [ ] **Step 2:** run it: "LC-6" fails, the other four pass.
- [ ] **Step 3: implement the rule.**
- [ ] **Step 4:** `npm test`: 529 pass.
- [ ] **Step 5: mutants.** (a) One timer shared by all URLs: "LC-6" must FAIL. (b) The sender check without `sender.tab ||`: "only the service worker is answered" must FAIL.
- [ ] **Step 6: docs.** `README.md`, the `npm test` comment names the offscreen document. The LC-6 row stays in open-issues until Task 5.
- [ ] **Step 7: commit.**

### Task 4: A download Chrome has not finished is waited for, not counted as a failure (item 13, LC-5)

**Files:**
- Modify: `src/shared/lifecycle.js:1-19` (the header comment), `:145-155` (next to `outputAction`), `:171-203` (`settleExport`), `:206-214` (`nextRetryAt`)
- Modify: `src/background/index.js:22` (constants), `:138-141` (`ensureOutput`, the look at a recorded download), `:359-367` (`summary`)
- Modify: `src/popup/popup.js:39-40` (`status`)
- Modify: `test/helpers/background-env.mjs:129` (return value)
- Create: `test/export-job.test.mjs`
- Test: `test/export-state.test.mjs`, `test/e2e/export.mjs` (the fixture server at `:50-51`, new scenario 14)
- Docs: `docs/open-issues.md` (LC-5 row), `docs/known-gaps.md`, `README.md` ("Keeping and deleting calls")

**Problem.** `settleExport` counts a file that is still downloading as a failed attempt. A download that stays in progress (Chrome asking where to save) uses up all five; the call ends as `failed`, leaves the sweep's list, and is never looked at again although the file lands.

**Interfaces:**
- `export const isDownloading = (f) => Boolean(f && f.state === "in_progress" && f.downloadId != null)` in `lifecycle.js`.
- `job.waiting`: `true` while the job waits on Chrome; the key is absent otherwise.
- `const CHECK_WAIT_MS = 2000` in `index.js`.
- `summary(s)` gains `exportWaiting: Boolean(job.waiting)`.
- `loadBackground()` also returns `alarms` (the fake's `Map` of alarms by name).

**Rules.**
1. In `settleExport`, an output that is not complete is *waiting* when `isDownloading`, *canceled* when `isCanceled`, else *failed*. `job.waiting` is deleted at the start of every settle.
2. Some output waiting and none failed: `state = "pending"`, `waiting = true`, the attempt is given back (`attempts` one lower, not below 0), `nextAttemptAt = 0`, `exportErrors` lists the outputs as today ("transcript: still downloading"), nothing is added to `job.log`, `todo` stays 1.
3. Any output failed: exactly as today. Only canceled ones left: `canceled`, as today.
4. `nextRetryAt` skips a job with `waiting`.
5. In `ensureOutput`, the look at a download recorded as in progress (after "check" or "find") waits `CHECK_WAIT_MS`, not `DOWNLOAD_WAIT_MS`. The wait on a download just started stays 60 s.
6. The popup: a `pending` or `running` call with `exportWaiting` shows exactly `Saving to Downloads… Chrome has not finished the download. If Chrome is asking where to save it, answer that.` in the `muted` style, with no retry button.

- [ ] **Step 1: failing tests in `test/export-state.test.mjs`** (the file's `ended`, `canceledFile`, `start`, `min`; `inProgress = (downloadId) => ({ state: "in_progress", name: "CallScribe/b.x", downloadId })`):
  - "LC-5: an attempt that found only downloads still in progress is not counted, however often it is looked at": eight times: `claimExport` is true, both files `inProgress`, `settleExport`: `state "pending"`, `waiting true`, `attempts 0`, `todo 1`, `nextAttemptAt <= now`; `now` moves on 2 min. Then `exportErrors` is `["audio: still downloading", "transcript: still downloading"]`, `log` is `[]`, no `exportDoneAt`. Both files complete, claim, settle: `done`, `waiting` undefined, `exportDoneAt === now`.
  - Guard, "LC-5: a failed file beside one still in progress is a failed attempt, retried with the usual delay": audio `interrupted` `FILE_FAILED`, transcript `inProgress(5)`: `pending`, `waiting` undefined, `attempts 1`, `nextAttemptAt === now + RETRY_DELAYS[0]`.
  - "LC-5: a canceled file beside one still in progress waits; when that one completes the job is canceled": audio canceled, transcript in progress: `pending`, `waiting true`; claim again, transcript complete, settle: `canceled`, `waiting` undefined.
  - "LC-5: no retry alarm is set for a waiting job, also one that had failed before": a transcript-only call fails once (control: `nextRetryAt([s])` is `now + RETRY_DELAYS[0]`); claim at that time, the transcript `inProgress(6)`, settle: `waiting true`, `attempts 1`, `nextRetryAt([s]) === null`.
  - Guard, "an output marked in progress without a download id is not waiting: it is started again": `{ state: "in_progress" }`: `outputAction` is `"start"`; after settle `waiting` undefined, `attempts 1`.
- [ ] **Step 2: failing tests in the new `test/export-job.test.mjs`.** Its helpers, used by Tasks 5 and 6 too:

```js
const MIN = 60 * 1000
const startMsg = (id, startedAt = Date.now() - MIN) => ({ type: "session-start",
  session: { id, platform: "google-meet", platformName: "Google Meet", title: "Private", url: "https://meet.google.com/abc-defg-hij", startedAt } })
const chunk = (id, seq = 0) => ({ type: "audio-chunk", id, seq, mime: "audio/webm", b64: Buffer.from([1, 2, 3, 4]).toString("base64") })
const endMsg = (id) => ({ type: "session-end", id, reason: "left", at: Date.now() })
const quiet = async (n = 40) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)) } // lets the worker's chains run
const exts = (bg) => bg.log.downloads.map((d) => d.filename.split(".").pop())
// A worker whose downloads stay in progress until the test finishes them: held[i](state, error).
async function holding(opts = {}) {
  const held = []
  const bg = await loadBackground({ tabs: new Map([[5, () => ({ session: null })]]), finishDownload: (item, done) => held.push(done), ...opts })
  return { bg, held }
}
```

  - "LC-5: a download Chrome keeps in progress costs no attempt, sets no retry alarm, and the call is saved when it completes" (mocked `setTimeout`, `holding()`): start a call with no audio, send `endMsg` without awaiting, `quiet()`; control: `exts` is `["md"]`. Tick 60 s; the end reply is `{ ok: true }`; `quiet()`. The job is `["pending", true, 0]` (state, waiting, attempts), `todo 1`, `bg.alarms.has("retry") === false`. Six times: `bg.sweep()` not awaited, `quiet()`, tick 2 s, await it. Still `["pending", true, 0]` and one download. `held[0]("complete")`, `quiet()`: `done`, `exportDoneAt` set, still one download, and the popup's `list` gives `exportWaiting: false`.
  - Guard, "LC-5: a waiting download Chrome no longer knows (the browser was restarted) is started again, once": a started call whose row is set to `endedAt: now, todo: 1, export: { state: "pending", waiting: true, attempts: 0, nextAttemptAt: 0, folder: "CallScribe", base: "b", files: { transcript: { state: "in_progress", downloadId: 77, name: "CallScribe/b.md" } }, log: [] }` (the fake has no download 77); `bg.sweep()` twice: `exts` is `["md"]`, the job is `done` with `waiting` undefined, `attempts 1`, and the transcript's `downloadId` 1.
  - "LC-5: the popup's list says a job is waiting on Chrome": as the first test up to the reply; the listed call has `exportState "pending"`, `exportWaiting true`, `exportErrors ["transcript: still downloading"]`.
- [ ] **Step 3:** run both files: the two guards of Step 1 pass; everything else fails (`attempts` 1; no `waiting`; no `bg.alarms`). The "no longer knows" guard fails here only because today's code never removes the `waiting` key its row was given; its mutant is in Step 8.
- [ ] **Step 4: implement rules 1 to 6,** and `alarms` in the harness's return value. The header comment of `lifecycle.js` gains `waiting`.
- [ ] **Step 5:** `npm test`: 537 pass.
- [ ] **Step 6: the browser check.** In `test/e2e/export.mjs`, the fixture server answers `GET /slow/<name>` with status 200, `content-type: text/markdown`, `content-length: 10`, writes 5 bytes and keeps the response in a `Map` `slow` by name; `finishSlow(name)` ends it with the other 5. Scenario 14, "a download Chrome keeps in progress": from the worker start a download of `https://app.slack.com/slow/wait1` to `CallScribe/waitjob_wait1.md`; control: `slow.has("wait1")` and the download is `in_progress`. Put a row `slack-huddle-e2e-wait1`, title `waitjob`, ended, `todo: 1`, `tabId: 999999`, one utterance, with `export: { state: "pending", attempts: 4, nextAttemptAt: 0, folder: "CallScribe", base: "waitjob_wait1", files: { transcript: { state: "in_progress", name: "CallScribe/waitjob_wait1.md", downloadId } }, log: [] }` (its last attempt). `kickSweep`; wait up to 80 s for `pending` with `waiting`, or `failed`. Checks: `pending`, `waiting === true`, `attempts === 4`, `todo === 1`; the popup's entry matches `/Chrome has not finished the download/` and has no `export:` button. `finishSlow("wait1")`; wait for `done`; sleep 2 s; check the transcript record still has that download's id and `filesFor("waitjob").length === 1`.
- [ ] **Step 7:** `node test/e2e/all.mjs export`: `E2E: 1 of 1 passed`. (On 7afa745 scenario 14 fails three checks: `failed` with `attempts 5`; "Not saved … still downloading" with Save again; never `done`.)
- [ ] **Step 8: mutants.** (a) `waiting` also when a file failed: the first guard of Step 1 must FAIL. (b) `isDownloading` without the id: the second guard must FAIL. (c) The look at a recorded download keeps a `missing` outcome instead of starting again: "no longer knows" must FAIL.
- [ ] **Step 9: docs.** Remove the LC-5 row from `docs/open-issues.md`. `README.md`, "Keeping and deleting calls", a new point: "If Chrome's **Ask where to save each file before downloading** is on, Chrome asks for every file CallScribe saves. Until you answer, the call shows **Saving to Downloads…**; nothing is retried or counted as failed meanwhile. Closing the dialog without saving counts as a canceled download." `docs/known-gaps.md`:
  - "Not yet verified", a new entry: "**Chrome asking where to save.** With "Ask where to save each file before downloading" on, Chrome asks for each file although CallScribe requests no dialog (headless Chromium 145, 2026-11-28: the dialog cannot show there and the download ends as canceled at once). A windowed Chrome should keep the download in progress until the dialog is answered; that state is tested with a slow download, not with a real dialog. Not checked: whether a dialog left open for over 15 minutes still saves the audio (its URL is freed by then; if the download fails it is started again)."
  - "Transcript header after a late audio save" becomes: "If the audio is saved after the transcript was written (a retry that succeeds, **Save again**, or a Save dialog answered more than a minute after the call ended), the transcript already in Downloads still says "Audio backup: not saved". The popup's Transcript button writes one that names the audio file."
- [ ] **Step 10: commit.**

### Task 5: Deleting a call stops its export, and the worker frees audio URLs without a timer (item 12, LC-3; item 14, LC-6, the worker's half)

**Files:**
- Modify: `src/background/index.js:120-166` (`saveFile`, `ensureOutput`), `:181-183` (`runExport`'s catch), `:285-290` (`delete`)
- Modify: `test/helpers/background-env.mjs:57` (`log`), `:82-102` (fake `downloads`)
- Test: `test/export-job.test.mjs`, `test/e2e/export.mjs` (new scenario 15)
- Docs: `docs/open-issues.md` (LC-3 and LC-6 rows), `docs/known-gaps.md`, `README.md`

**Problem.** The job runs on its own copy of the row. After the popup's Delete, `saveFile` writes nothing and says nothing, and `ensureOutput` goes on to ask Chrome for the next download. And when a download outlasts the 60 s wait, the audio's URL is freed only by a 10-minute `setTimeout` in a worker Chrome suspends after 30 s.

**Interfaces:**
- `class ExportStopped extends Error`, thrown by `saveFile` when the row is gone or its claim is not this instance's; `deleted` is true when the row is gone.
- `const exporting = new Map()`: session id to the download id the running job is waiting on, set once Chrome returned the id and deleted when `ensureOutput` leaves.
- Harness: `chrome.downloads.cancel(id)` pushes `id` to `log.canceled`; an `in_progress` item becomes `interrupted` with `USER_CANCELED` and the `onChanged` listeners hear it; any other item is left alone. The `done` callback given to `finishDownload` does nothing once the item is no longer `in_progress`.

**Rules.**
1. `saveFile` throws `ExportStopped` instead of returning when it could not write. `runExport` does not log an `ExportStopped`; its settle step is a no-op on a missing or foreign row, as today.
2. In `ensureOutput`, from the "starting" write to the last write is one `try`. If it leaves by an `ExportStopped` with `deleted`, and Chrome had returned a download id, and no outcome for that download was seen yet, the download is canceled. On every way out the audio URL is revoked, except when the download is still in progress (Task 3's timer frees that one). The `setTimeout(src.revoke, 10 * 60 * 1000)` goes.
3. The popup's `delete`: after the row is deleted, cancel every download recorded on it for which `isDownloading` is true, and the one in `exporting` for that id; each id once. Rejections of `cancel` are swallowed.
4. Nothing else is canceled: not a file that is `complete`, not a download of another call.

- [ ] **Step 1: the harness additions** above. `npm test` stays at 537.
- [ ] **Step 2: failing tests in `test/export-job.test.mjs`** (`made`/`revoked` count the `make-url`/`revoke` messages in `bg.log.offscreen`; every test here mocks `setTimeout`):
  - "LC-3: deleting a call while its audio downloads cancels that download and starts no other" (`holding()`): a call with one chunk, `endMsg` not awaited, `quiet()`; controls: `exts` is `["webm"]`, the job is `running`. Popup `delete` is `{ ok: true }`; `quiet()`; `held[0]("complete")`; `quiet()`. Then: `exts` is still `["webm"]`; `bg.log.canceled` is `[1]`; download 1 is `interrupted`; `revoked === made`; the row is gone; and only now the end reply, `{ ok: true }`.
  - "LC-3: a call deleted between asking Chrome for a download and getting its id: that download is canceled": `holding({ beforeDownload: () => gate })`; control: `files.audio.state === "starting"`. Delete, release the gate, `quiet()`: `exts` `["webm"]`, `canceled` `[1]`, one revoke; then the end reply.
  - "LC-3: a call deleted between its two files: the saved audio stays, the transcript just asked for is canceled": `beforeDownload` holds only `.md`; `finishDownload` completes `.webm` on `setImmediate` and never finishes anything else. Control: the files are `["complete", "starting"]`. Delete, release, `quiet()`: `exts` `["webm", "md"]`, `canceled` `[2]`, download 1 still `complete`.
  - "LC-3: deleting a call cancels a download an earlier attempt left in progress, and leaves finished files alone": a started call whose row is set to ended, `todo: 1`, `audio: { chunks: 1, bytes: 4 }`, `export: { state: "pending", waiting: true, attempts: 0, nextAttemptAt: 0, folder: "CallScribe", base: "b", files: { audio: { state: "complete", downloadId: 41, filename: "b.webm" }, transcript: { state: "in_progress", downloadId: 42, name: "CallScribe/b.md" } }, log: [] }`. Delete: `canceled` is `[42]`.
  - Guard, "deleting a call that is not being exported cancels nothing": a live call, delete: `canceled` is `[]`.
  - "LC-6: the worker sets no timer of its own to free an audio URL: a finished download frees it at once, one in progress is left to the offscreen document" (`holding()`): a call with one chunk, end not awaited, `quiet()`, tick 60 s, `quiet()`, tick 60 s, await the end, `quiet()`: `exts` `["webm", "md"]`, `revoked === 0`. Tick 20 min, `quiet()`: `revoked === 0`. `held[0]("complete")`, `held[1]("complete")`, `quiet()`: the job is `done`.
- [ ] **Step 3:** run it: the guard passes, the other five fail (a `.md` download after the delete; nothing canceled; one revoke after 20 minutes).
- [ ] **Step 4: implement rules 1 to 4.**
- [ ] **Step 5:** `npm test`: 543 pass.
- [ ] **Step 6: the browser check,** scenario 15, "delete cancels a download in progress": a slow download `/slow/delx1` to `CallScribe/deljob_delx1.md` (control: in progress); a row `slack-huddle-e2e-delx1`, title `deljob`, ended, `todo: 1`, with `export: { state: "pending", waiting: true, attempts: 0, nextAttemptAt: now() + 3600 * 1000, folder: "CallScribe", base: "deljob_delx1", files: { transcript: { state: "in_progress", name: "CallScribe/deljob_delx1.md", downloadId } }, log: [] }`. Popup `delete`: within 5 s the download is `interrupted` with `USER_CANCELED`. `finishSlow("delx1")`, sleep 2.5 s: `filesFor("deljob").length === 0` and the row is gone.
- [ ] **Step 7:** `node test/e2e/all.mjs export recorder`: `E2E: 2 of 2 passed`.
- [ ] **Step 8: mutants.** (a) Delete cancels every recorded download id, finished or not: "leaves finished files alone" must FAIL. (b) Delete cancels `exporting.get(id)` without checking it is there: the guard must FAIL. (c) The job cancels its download even after it saw its outcome: "while its audio downloads" must FAIL (`canceled` is `[1, 1]`).
- [ ] **Step 9: docs.** Remove the LC-3 and LC-6 rows from `docs/open-issues.md`. `README.md`, where it describes Delete in the popup: deleting a call also cancels any of its downloads Chrome has not finished; files already in Downloads stay. `docs/known-gaps.md`, "Behaviour gaps", a new entry: "**Deleting a call while it is being saved.** Its downloads that Chrome has not finished are canceled and nothing more is started. A file Chrome finished a moment before the delete stays in Downloads, and a download started with the popup's Transcript or Audio button is not canceled."
- [ ] **Step 10: commit.**

### Task 6: "Save again" saves what is missing (item 61)

**Files:**
- Modify: `src/shared/lifecycle.js:95-104` (`resetExport`)
- Test: `test/export-state.test.mjs`, `test/export-job.test.mjs`, `test/e2e/export.mjs:203-222` (scenario 1b)
- Docs: `docs/known-gaps.md`, `README.md`

**Problem.** `resetExport` starts a new job with no files, so every output is downloaded again: after a canceled audio download the transcript is written a second time as `… (1).md`, and after a failed transcript the audio is.

**Rule.** The new job keeps the file records that are `complete` or `isDownloading`. Folder, base, attempts and log as today.

- [ ] **Step 1: failing test in `test/export-state.test.mjs`,** "Save again keeps the files already saved and starts only the rest": with `saved = { state: "complete", name: "CallScribe/b.md", downloadId: 8, filename: "b.md" }`:
  - a `canceled` job, files `{ audio: canceledFile, transcript: saved }`: after `resetExport(s, { folder: "Other", base: "other" })`: `pending`, `attempts 0`, `files` deep-equals `{ transcript: saved }`, `outputAction` is `"start"` for the audio and `"keep"` for the transcript, `base === "b"`, `todo 1`;
  - a `failed` job, audio complete as `"b (1).webm"`, transcript `interrupted`: `files` is the audio alone, and `transcriptAudioRef` is `"b (1).webm"`;
  - a waiting job, audio canceled, transcript `inProgress(5)`: `files` is `{ transcript: inProgress(5) }`, and its `outputAction` is `"check"`.
- [ ] **Step 2: failing tests in `test/export-job.test.mjs`:**
  - "item 61: Save again after a canceled audio download saves the audio only": `finishDownload` ends `.webm` as `interrupted`, `USER_CANCELED` while a flag is set, everything else `complete`, 5 ms after it starts. A call with one chunk, ended (awaited): controls: `canceled`, `exts` `["webm", "md"]`. Clear the flag; popup `{ type: "export", id }` is `{ ok: true }`: `exts` is `["webm", "md", "webm"]`, the job is `done`, and the transcript's `downloadId` is still 2.
  - "item 61: Save again while a download is still in progress starts no second copy of it" (`holding()`, mocked `setTimeout`): a call with no audio, end, tick 60 s; control: `waiting`. Send `export` without awaiting, `quiet()`, tick 2 s, `quiet()`: `exts` is `["md"]`; then the reply is `{ ok: true }`. `held[0]("complete")`, `quiet()`: `done`, one download.
  - "item 61: Save again after the transcript failed saves a transcript that names the audio file already saved": `.md` ends `interrupted`, `FILE_FAILED` while a flag is set. After the end (control: audio `complete`), set the job to `state: "failed", attempts: 5` and delete the row's `todo`; clear the flag; `export`: `exts` is `["webm", "md", "md"]`, `done`, and the last download's text matches `/^- Audio backup: .+\.webm /m`.
- [ ] **Step 3:** run both files: all four fail (a second `.md`; a second `.webm`).
- [ ] **Step 4: implement the rule.**
- [ ] **Step 5:** `npm test`: 547 pass. "a manual retry restarts a failed job from scratch" still passes untouched.
- [ ] **Step 6: the browser check.** Scenario 1b, after its last check: click the entry's **Save again**; wait for `done`; sleep 2 s; check `filesFor("cancelaudio")` has exactly one `.webm` and one `.md`, none with `(`.
- [ ] **Step 7:** `node test/e2e/all.mjs export upgrade`: `E2E: 2 of 2 passed`.
- [ ] **Step 8: mutant.** Keep only `complete` records: "still in progress starts no second copy" and the unit test's third part must FAIL.
- [ ] **Step 9: docs.** `docs/known-gaps.md`: remove ""Save again" after a cancelled audio download". `README.md`, "Keeping and deleting calls": **Save again** saves only the files that are not in Downloads yet; for another copy of a file, use its **Transcript** or **Audio** button.
- [ ] **Step 10: commit.**

### Task 7: REC goes off when the call is left, and comes back with the next save (item 28)

**Files:**
- Modify: `src/shared/lifecycle.js` (after `isStale`, `:222-226`)
- Modify: `src/background/index.js:243-251` (`clearBadgeIfIdle` and its comment), `:310-318` (`session-update`)
- Test: `test/export-state.test.mjs`, `test/background.test.mjs`
- Docs: `docs/open-issues.md` (the REC row under "Overlay and fallback"), `docs/known-gaps.md` ("REC left on after a call")

**Problem.** A tab's REC is cleared only when no other session of that tab is live in the database. A session whose page was reloaded and whose goodbye was lost stays "live" there until the sweep ends it, 2 to 4 minutes later, and holds REC for that long after the user left the call.

**Interfaces:**
- `export function savedLately(s, now)` in `lifecycle.js`: `!s.endedAt && now - (s.updatedAt || s.startedAt) <= STALE_MS`.

**Rules.**
1. In `clearBadgeIfIdle`, another session of the tab holds the badge only while `savedLately`. The read and the clear stay in one step, with no wait between them.
2. A `session-update` the worker accepted (`ownWrite` answered `{ ok: true }`) sets REC on the sender's tab. A refused one touches no badge.

- [ ] **Step 1: failing tests.** In `test/export-state.test.mjs`, "a live session holds its tab's badge while it saved within the stale window": with `now = start + 20 * min`: true at `updatedAt = now - STALE_MS`, false 1 ms older, true with no `updatedAt` and `startedAt = now - 1000`, false for an ended one saved now. In `test/background.test.mjs` (its `twoInOneTab`, `lastBadge`, `MIN`):
  - "leaving a call clears REC when the tab's earlier, never-ended session has not saved for over 2 minutes": A's `updatedAt` 3 min ago; `session-end` for B, reason `left`: A is still not ended (control), and the last badge of tab 5 is `""`.
  - Guard, "an earlier session that saved within the last 2 minutes still holds REC when another one of the tab ends": A's `updatedAt` 1 min ago: the last badge is `"REC"`.
  - "a transcript save the worker takes shows REC again; one it refuses does not": one call in tab 5; `bg.chrome.action.setBadgeText({ text: "", tabId: 5 })`; `session-update` rev 1 is `{ ok: true }` and the last badge is `"REC"`. Then note `bg.log.badge.length`: the same update from tab 6 is `fatal`; popup `delete`; the tab's update rev 3 is `fatal`: the badge texts logged since are `[""]` (the delete's).
  - Guard, "after a long sleep the live session of a tab can lose REC when a leftover one is swept, and has it back at its next save": `twoInOneTab`, A's `updatedAt` 12 min ago, B's 10 min ago; `bg.sweep()`: A ended `stale`, B not ended (controls); B's `session-update` rev 1 is `{ ok: true }`: the last badge is `"REC"`.
- [ ] **Step 2:** run both files: the two guards pass, the other three fail.
- [ ] **Step 3: implement rules 1 and 2.** The comment above `clearBadgeIfIdle` says which sessions hold the badge and why a save sets it.
- [ ] **Step 4:** `npm test`: 552 pass, the five LC-1 tests among them, untouched.
- [ ] **Step 5: mutants.** (a) No other session ever holds the badge: the first guard and the LC-1 tests must FAIL. (b) REC set on every `session-update`, refused or not: "one it refuses does not" must FAIL. (c) No REC on a save: the second guard must FAIL (and "shows REC again" with it).
- [ ] **Step 6:** `node test/e2e/all.mjs export slack`: `E2E: 2 of 2 passed` (scenario 13 reads the real badge after a reload).
- [ ] **Step 7: docs.** Remove the REC row from `docs/open-issues.md`. `docs/known-gaps.md`, "REC left on after a call" becomes: "**REC after a call, and after a sleep.** If an earlier session of the same tab was never ended (its page was reloaded and its goodbye was lost) and it saved within the last 2 minutes, REC stays on after you leave the call until that session is ended as stale, at most 4 minutes after its last save. The other way round: when the computer wakes after more than 2 minutes asleep and such a leftover session is ended, REC can be off for up to 15 seconds, until the live call's next save."
- [ ] **Step 8: commit.**

### Task 8: Every gate, once, on the finished branch

No code. Each run is its own background terminal call with notify. Report the last lines of each.

- [ ] **Step 1: the docs agree.** `docs/open-issues.md` no longer names LC-3, LC-5, LC-6 or LC-7, and has no REC row; its "Recording, export and storage" table holds the `onSettings` row and the page-closed row only, and its "Transcript" table the item 77 row. `docs/known-gaps.md` has no "Save again" entry and no "Not browser-tested" bullet but the suspended audio context. `README.md` names the nine e2e suites' checks and the new unit tests.
- [ ] **Step 2:** `npm test` on Node 26, 22.15.0 and 24.11.0 (binaries from `https://nodejs.org/dist/`, as in the groundwork plan, Task 1 Step 1; on 22 pass `--test-reporter=spec` to read the summary): exit 0 on all three, 552 tests.
- [ ] **Step 3:** `npm run e2e`: `E2E: 9 of 9 passed`. Then `npm run e2e:crash`: `E2E: 1 of 1 passed`.
- [ ] **Step 4:** `CHROME=$HOME/.hermes/tools/cft-157/chrome-linux64/chrome npm run e2e`: `E2E: 9 of 9 passed`.
- [ ] **Step 5: the packaged build.** `OUT=<scratch> sh store/package.sh`, unzip to `<scratch>/pkg`, `CALLSCRIBE_EXT=<scratch>/pkg node test/e2e/all.mjs slack export storage upgrade`: `E2E: 4 of 4 passed`. Delete the scratch zip.
- [ ] **Step 6: what changed.** `git diff --stat 7afa745..HEAD -- src manifest.json` lists `src/background/index.js`, `src/shared/lifecycle.js`, `src/shared/db.js`, `src/offscreen/offscreen.js`, `src/popup/popup.js` and nothing else. `git diff 7afa745..HEAD -- src/shared/db.js` shows no change to `VERSION` or to `onupgradeneeded`.
- [ ] **Step 7: commit** anything Step 1 corrected. Report: branch, commits, each gate's result, each changed existing assertion, each mutant's result, anything not done as written.

### Task 9: Merge to `main` and one real Meet call (needs Sahaj's word)

This task changes what Sahaj's Chrome runs. Do nothing in it until he has answered the card in Step 1. It is never handed to a subagent.

**Files:** none in the repo. Scripts: the live-speech-pipelines skill's `scripts/` (`callscribe-incall.mjs`, `callscribe-reload.mjs`, `with-virtual-mic.sh`, `meet-cc-toggle.mjs`, `read-callscribe-db.mjs`, `ext-errors.mjs`). Extension id in his Chrome: `endbjeocgmfoobgcjpdnfknahkondnmm`.

- [ ] **Step 1: ask, on one card.** "The export and storage fixes (Plan 3) are built and their tests pass. May I merge them to main, reload CallScribe in your Chrome and run one 2-minute solo test call on your Google account? The call runs in a background window. Your real microphone is switched out for a virtual one that plays test speech, and switched back afterwards. I delete the call's two test files from Downloads/CallScribe when done." Choices: "Yes, go ahead" / "Merge only, no call" / "Not now". If the card times out, end the turn with the question under "Waiting on Sahaj". Don't merge.
- [ ] **Step 2: before touching anything.** `node callscribe-incall.mjs`: no tab is in a call. No other job is using the PC's microphone or speakers (ask the coordinator; wait for "audio is free"). Note `pactl get-default-source`, and that source's volume and mute. With `read-callscribe-db.mjs`, note how many calls are stored and the newest one's id and `export.state`.
- [ ] **Step 3: merge and reload.** Note `main`'s commit. `git -C /home/acer/repos/callscribe merge --ff-only <branch>` (a merge commit if `main` has moved; the checkout's one uncommitted `.gitignore` line stays). `node callscribe-reload.mjs endbjeocgmfoobgcjpdnfknahkondnmm savedLately reload src/shared/lifecycle.js`: `has` is `true`. `read-callscribe-db.mjs` again: the same number of calls, and the newest one as noted (this plan migrates nothing). `node ext-errors.mjs <id> --clear`.
- [ ] **Step 4: the call.** A 48 kHz mono WAV of at least 150 s of distinct sentences (text-to-speech), longer than the call. One background terminal call with notify: `NOINJECT=1 bash with-virtual-mic.sh speech.wav node meet-cc-toggle.mjs <scratch>/live.json 60 100`. It hosts a solo Meet and speaks for 100 s; its `c` press at 60 s sometimes opens Meet's captions and sometimes does not (see the roadmap). About 30 s into the call, from the popup page over raw CDP (as `callscribe-reload.mjs` opens it): `list` gives one call without `endedAt`; `get` gives its `tabId`; `chrome.action.getBadgeText({ tabId })` is `REC`. Note the meeting code from the rig's log.
- [ ] **Step 5: what must be true.** With `node read-callscribe-db.mjs <id> <meeting code> <scratch>/session.json` (under Node 26): one session for that code; `export.state` is `done`, `export.attempts` is 1 and `export.waiting` is absent; at least 5 feed lines (they carry `device`), no two with the same device, text and start; `audio.chunks` above 10; `audioLog` holds a `started` entry. In `~/Downloads/CallScribe`: exactly the transcript and the audio file named in `export.files`, no `(1)` beside them; the transcript has an "Audio backup:" line naming that audio file; `ffmpeg -i <webm> -af volumedetect -f null -` reports a mean above -50 dB. `node ext-errors.mjs <id>` lists no error from this call. The default source, its volume and its mute equal Step 2's, and no `cs_` module is loaded. If the `c` press opened the captions, the sentence spoken at that moment may be in the transcript twice, once as a feed line and once at the start of a page row: that is roadmap item 77, the same before this plan, and not a failure here. Keep `<scratch>/live.json` and `session.json` for P7 in that case and say so in the report.
- [ ] **Step 6: clean up.** Delete exactly those two files and that one session (the popup page's `{ type: "delete", id }`; the reply is `{ ok: true }`). Clear the extension's error list.
- [ ] **Step 7: if anything in Step 5 is false.** `git -C /home/acer/repos/callscribe revert --no-edit <main's commit from Step 3>..HEAD` (with `-m 1` for a merge commit), reload, confirm the `savedLately` check is now `false`, and report what failed with the evidence. Don't fix forward on `main`. One exception: if the rig never got into the call (its log shows no join, or no speech reached Meet), that is the rig, not the build: retry once, then leave the merge in place and say plainly in the report that the build has had no live call yet.
- [ ] **Step 8: report** to Sahaj in one short message: merged or not, what the call showed, what was cleaned up.

## For the later plans

- **P4 (live-call check):** the rig's `c` press is intermittent, not dead: on 2026-11-28 it opened no caption region on the groundwork call and did open one on Plan 2's (`pressed c at 60 -> {"button":"?","region":true}`), while its button probe read `?` both times. Repair the detection before relying on either outcome. Optional, with Sahaj's word because it shows a window on his desktop: a windowed Chrome for Testing with "Ask where to save each file" on, to see the download stay in progress while the dialog is open and the call end as saved once it is answered (Task 4).
- **P5:** the suspended-AudioContext browser test is the one "Not browser-tested" bullet left.
- **P6:** the `onSettings` row of `docs/open-issues.md` (`src/content/main.js`).
- **P7:** roadmap item 77, with its unit test in the roadmap and the recorded call in this plan's prototype directory.
- **The release:** the README's new "Ask where to save" point and the changed "Save again" wording belong in the store listing's notes if the listing describes either.
