# Groundwork (Plan 1 of the roadmap) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make CallScribe's tests, packaging and docs trustworthy before the fix plans build on them: the unit suite passes on Node 22.15 and later and runs in CI, the e2e suites pass on a busy machine and always all run, the store zip is built from a commit, and every doc says what the code does.

**Architecture:** Ten tasks, run one after another. Tasks 1 to 3 fix the test tooling, so every later task has gates it can trust. Tasks 4 to 7 are small code and test clean-ups, each with its own failing test first. Task 8 is docs. Task 9 runs every gate once on the finished branch. Task 10 is the check on a real Meet call, after the merge, and needs Sahaj's word.

**Tech Stack:** Plain MV3 Chrome extension JS, no build step, no dependencies. Unit tests: `node --test` (442 tests at the start). e2e: headless Chromium 145 (`~/.hermes/tools/chromium-1208/chrome-linux64/chrome`) and Chrome for Testing 157 (`~/.hermes/tools/cft-157/chrome-linux64/chrome`), driven over CDP by the scripts in `test/e2e/`. `openssl`, `ffmpeg`, `ffprobe`, `git`, `unzip` are on PATH here.

**Spec:** `docs/superpowers/plans/2026-11-28-callscribe-roadmap.md` (items 16, 29 to 43, 67, 73, 74, 75 in part, N1) and `docs/open-issues.md`. Each DT finding is argued in the audit report, gitignored, on this machine: `/home/acer/repos/callscribe/.superpowers/audit/2026-11-22/docs-tests.md`. Where this plan and the report differ, the plan wins.

## Global Constraints

- **Work only in your worktree.** `/home/acer/repos/callscribe` (the main checkout) is the unpacked extension Sahaj's Chrome runs: never edit, check out, reset or package there. Don't touch `~/Downloads/CallScribe` or his Chrome profile before Task 10.
- **User decisions that stand:** the mic is not recorded while the mute state is unknown. A call is deleted 30 days after both downloads complete; never-exported calls are kept. A canceled download is not retried. The CC fallback only presses CC on and reads it, every 5 s, with no try cap.
- No new permissions in `manifest.json`, no dependencies, no network calls from the extension.
- Don't bump the version, don't write a zip into `store/`, don't push, don't publish, don't upload screenshots. One Web Store release follows the whole roadmap.
- Behaviour a user could notice changes in exactly four places, each named in its task: a chunk over 2 MB is dropped in the tab (Task 4), removed setting keys leave storage (Task 4), stored settings apply without `languages.js` (Task 5), `minimum_chrome_version` 111 (Task 7). Anything else that changes behaviour is out of scope: stop and report.
- Existing tests are not weakened. An assertion may change only where this plan says so; each change is listed in the report with what replaced it.
- e2e suites run one invocation per background terminal call, with notify. Don't run the real-Meet rig or a virtual microphone before Task 10.
- When an e2e suite other than the one a task changes fails, rerun it once alone. If it fails again, run the same suite from a `git archive main` copy at the same load: a failure the base shares is reported, not fixed here.
- Style: IIFE content files, ES modules in `background/`, `shared/` and `test/e2e/`, 2-space indent, no semicolons, double quotes. Match neighbouring code.
- Docs change with the behaviour, in the same task.

## Decisions

| Decision | Whose | Value |
|---|---|---|
| Build order: groundwork first | Sahaj (card, 27 Nov) | This plan is first. |
| Incognito windows | Sahaj (card, 28 Nov) | "Keep it working and say so in PRIVACY.md and the README". No manifest key. Task 8. |
| Web Store releases | Sahaj (card, 28 Nov) | "One when everything is built". Nothing here is packaged for upload. |
| Test calls | Sahaj (card, 27 Nov) | "Meet test calls OK; Slack stays on the fake page". Task 10 is one solo Meet call. |
| Merge to `main`, reload his extension, run the test call | **Pending: Sahaj** | Asked on a card at Task 10. Only his answer counts. |
| `test/live/meet-live.mjs` | Planner | Deleted. Dead since 0.3.0 (never injects the bridge), and it cannot run in a browser that has CallScribe installed. The live-call plan (P4) brings the working rig into the repo. |
| Node floor | Planner | 22.15 (`node:module` `registerHooks`). The four tests that fail below Node 26 are fixed in the test helper, not by raising the floor. |
| CI | Planner | GitHub Actions, unit tests and the packaging test, on push and pull request. It first runs when the branch is pushed, which is Sahaj's call. e2e in CI is not built here. |
| `npm run e2e` | Planner | Runs every suite, reports each, exits non-zero if any failed. |
| Busy machine | Planner | Poll deadlines stretch with load (`E2E_SLOW`, or load average per core, 1 to 4 times). Overlay limits are counts and main-thread CPU time, not wall-clock. |
| Recorder e2e without ffmpeg | Planner | Fails at once instead of skipping. |
| Store screenshots | Planner | HTML fixed and PNGs re-rendered in the repo. Uploaded at the release. |

## Review Focus

1. **The whole unit suite on the oldest supported Node.** Node 22.15.0 and 24.11.0 must run all of it green, not only 26 (Task 1 gate, repeated in Task 9).
2. **An old settings object.** Stored settings with keys from every past version (`hideCaptions`, a `captionLang`, a setting switched off) come through an update with the known keys unchanged and the unknown ones gone (Task 4 test).
3. **A 2 MB chunk exactly.** The tab forwards it and the worker stores it; one byte more is dropped in the tab and never reaches the worker (Task 4 tests).
4. **Packaging with a dirty tree.** An untracked file under `src/` is not in the zip; an edited tracked file stops the build; mismatched versions stop the build (Task 7 tests).
5. **e2e on a machine that lacks something.** No Chromium at the default path, or no ffmpeg: one clear line and a non-zero exit, never a stack trace from `spawn` or a silent skip (Task 2 tests).

---

### Task 1: The unit suite runs clean on Node 22.15 and later; CI runs it (DT-12, DT-13, DT-15 in part, N1)

**Files:**
- Modify: `package.json`, `test/helpers/page-env.cjs:312-313` and `:336-337`
- Create: `test/repo.test.mjs`, `.github/workflows/test.yml`
- Docs: `docs/known-gaps.md:66` (the warning line goes)

**Problem.** `npm test` is `node --test test/`, prints `MODULE_TYPELESS_PACKAGE_JSON` warnings (5 lines on Node 26), and has no `engines`. Measured on 2026-11-28: on Node 22.15.0 and 24.11.0 four tests fail ("suspended AudioContext: resume listeners are removed on stop and resume() rejections are caught", "a failed start removes the resume listeners and reports the error", "a page script asking for the handshake later gets nothing ...", "after DOMContentLoaded the bridge stops answering handshake requests"). Cause: before Node 26, `EventTarget.removeEventListener(type, fn, true)` does not remove a listener added with `true`; an options object works on all three. The product code is right; `page-env.cjs` hands scripts Node's `EventTarget` as it is.

**Interfaces:**
- Produces: `npm test` = `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test test/*.test.cjs test/*.test.mjs`. `test/repo.test.mjs`, which Task 7 adds to.

- [ ] **Step 1: get the two old Nodes.** Into your scratch dir: `curl -sfL https://nodejs.org/dist/v22.15.0/node-v22.15.0-linux-x64.tar.xz | tar xJ` and the same for `v24.11.0`. Call their `bin/node` N22 and N24 below.
- [ ] **Step 2: see the four fail.** `$N24 --test test/*.test.cjs test/*.test.mjs; echo exit=$?` prints the four names above and `exit=1`. Same with N22 (it prints TAP: `not ok`).
- [ ] **Step 3: failing tests in `test/repo.test.mjs`:**
  - "package.json: the test script names the test files and silences the typeless-package warning": `scripts.test === "node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test test/*.test.cjs test/*.test.mjs"`.
  - "package.json: engines.node is >=22.15": `engines.node === ">=22.15"`.
  - "manifest.json and package.json carry the same version".
  - "every file manifest.json names exists": each `content_scripts[].js`, `background.service_worker`, `action.default_popup`, every icon path.
  - "every src file parses": `node --check` (via `process.execPath`) exits 0 for each `src/**/*.js`.
- [ ] **Step 4:** run `node --test test/repo.test.mjs`: the first two fail, the other three pass.
- [ ] **Step 5: implement.** `package.json`: the `test` script above and `"engines": { "node": ">=22.15" }`. `page-env.cjs`: every path by which a loaded script reaches Node's `addEventListener`/`removeEventListener` turns a boolean third argument into `{ capture: <it> }` first. That is `hostAdd`/`hostRemove` (:312-313, used by `PageEventTarget`) and the `win` and `Document` objects (:336-337), which `src/content/bridge.js:77-78,89-90` call directly. Nothing in `src/` changes.
- [ ] **Step 6: verify.** `npm test; echo exit=$?` on Node 26: `exit=0`, at least 447 tests, and `npm test 2>&1 | grep -c MODULE_TYPELESS` prints 0. `$N22 --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test test/*.test.cjs test/*.test.mjs; echo exit=$?` and the same with N24: `exit=0`. (N22 prints one `ExperimentalWarning` for MockTimers; that is Node's, leave it.)
- [ ] **Step 7: CI.** `.github/workflows/test.yml`, exactly:

```yaml
name: test
on: [push, pull_request]
jobs:
  unit:
    runs-on: ubuntu-latest
    strategy:
      matrix:
        node: [22, 24, 26]
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: ${{ matrix.node }}
      - run: npm test
```

  Check it parses: `uv run --no-project --with pyyaml python -c "import yaml; print(yaml.safe_load(open('.github/workflows/test.yml'))['jobs']['unit']['strategy'])"`. It cannot be run here; say so in the report.
- [ ] **Step 8: docs.** Delete `docs/known-gaps.md:66`.
- [ ] **Step 9: commit.**

### Task 2: e2e helpers in one place; every suite always runs; deadlines stretch on a busy machine (DT-16 in part, item 43)

**Files:**
- Create: `test/e2e/lib.mjs`, `test/e2e/all.mjs`, `test/e2e-lib.test.mjs`
- Modify: `test/e2e/{run,meet-timing,overlay,recorder,export,upgrade,crash}.mjs`, `store/render.mjs:11`, `package.json` (`e2e`, `e2e:crash`)

**Problem.** Seven suites and `store/render.mjs` each repeat the Chromium path, the certificate and the wait helpers. `npm run e2e` is an `&&` chain, so the first failure hides every later suite. `upgrade.mjs` waits a fixed 20 to 30 s that a busy machine overruns. `export.mjs:500` gives up on a readiness poll without saying so. `recorder.mjs:159-163` skips its audio-off checks when ffmpeg is missing. `run.mjs:59` and `crash.mjs` `send` never time out, so a wedge hangs the run.

**Interfaces:**
- Produces, from `test/e2e/lib.mjs` (importing it has no side effects):
  - `DEFAULT_CHROME: string` (`~/.hermes/tools/chromium-1208/chrome-linux64/chrome`)
  - `chromePath({ env = process.env, exists = fs.existsSync } = {}): string`. `env.CHROME` when set, else `DEFAULT_CHROME`. Throws `Error("CHROME=<path> does not exist")`, or `Error("No Chromium at <DEFAULT_CHROME>. Set CHROME=/path/to/chrome (Chromium or Chrome for Testing; branded Chrome 137+ ignores --load-extension).")`.
  - `requireTools(names: string[], { has } = {}): void`. Throws `Error("Missing on PATH: ffmpeg, ffprobe")` naming every missing one; `has(name) -> boolean` defaults to a PATH lookup.
  - `slowFactor({ env = process.env, load = os.loadavg()[0], cpus = os.availableParallelism() } = {}): number`. `env.E2E_SLOW` when set (a finite number of 1 or more, else throws `Error('E2E_SLOW must be a number of 1 or more, got "<value>"')`); otherwise `load / cpus` clamped to 1..4.
  - `sleep(ms): Promise<void>` (never stretched).
  - `waitFor(fn, ms, step = 500, factor = slowFactor()): Promise<any | null>`: polls `fn` until it returns something truthy, for at most `ms * factor`.
  - `selfSignedCert(dir, commonName): { key: string, cert: string }` (file paths; the `openssl` call the suites make today).
  - `SUITES`: in order `slack` (`run.mjs`), `muted-alone` (`run.mjs`, `SCENARIO=muted-alone`), `webaudio` (`run.mjs`, `SCENARIO=webaudio`), `meet-timing`, `overlay`, `recorder`, `export`, `upgrade`, and `crash` (not in the default set).
  - `pickSuites(names: string[]): suite[]`: no names gives the eight defaults in order; an unknown name throws `Error('Unknown e2e suite "<name>". Suites: slack, muted-alone, ...')`.
- `node test/e2e/all.mjs [names...]`: prints the Chromium path and the slow factor, runs the picked suites one after another with their output passed through, never stops early, then prints one line per suite (`PASS  overlay  (41 s)`) and `E2E: 7 of 8 passed`. Exit 0 only if all passed. Missing Chromium or tools: the lib's one-line message and exit 2, before any suite starts.

- [ ] **Step 1: failing tests in `test/e2e-lib.test.mjs`:**
  - `chromePath`: `CHROME` set and present returns it; set and absent throws `/CHROME=\/x\/chrome does not exist/`; unset with the default present returns `DEFAULT_CHROME`; unset with it absent throws `/Set CHROME=/`.
  - `requireTools(["openssl", "ffmpeg", "ffprobe"], { has: (n) => n === "openssl" })` throws a message that equals `"Missing on PATH: ffmpeg, ffprobe"`; with everything present it returns.
  - `slowFactor`: `{ env: {}, load: 2, cpus: 8 }` is 1; `{ env: {}, load: 24, cpus: 8 }` is 3; `{ env: {}, load: 80, cpus: 8 }` is 4; `{ env: { E2E_SLOW: "2.5" } }` is 2.5; `"0"` and `"abc"` throw.
  - `waitFor`: returns the first truthy value; `waitFor(() => { calls++; return false }, 40, 10, 3)` returns `null` after at least 8 calls (unstretched it would be about 4).
  - `pickSuites([])` names are `["slack", "muted-alone", "webaudio", "meet-timing", "overlay", "recorder", "export", "upgrade"]`; `pickSuites(["crash"])` has one entry; `pickSuites(["nope"])` throws `/Unknown e2e suite "nope"/`.
- [ ] **Step 2:** run it: fails, no `lib.mjs`.
- [ ] **Step 3: implement `lib.mjs` and `all.mjs`.**
- [ ] **Step 4: move the suites onto the lib.** In each: the Chromium path comes from `chromePath()`; the certificate from `selfSignedCert`; local `sleep` and `waitFor` definitions go, the lib's are imported; the first lines call `requireTools` for what that suite runs (`run`: openssl, ffmpeg, ffprobe; `recorder`: openssl, ffmpeg; `meet-timing`, `export`, `crash`: openssl; `overlay`, `upgrade`: none). Also:
  - `run.mjs:258-264`, `meet-timing.mjs:103-109` and the Downloads poll in `crash.mjs:88-94`: their hand-rolled deadline loops become `waitFor` with the same milliseconds.
  - `run.mjs:59` and the `send` in `crash.mjs`: a 30 s timeout that rejects, as `overlay.mjs:45-50` has.
  - `export.mjs:500`: the loop's result is asserted with `check(ready, "the reloaded page is ready")`.
  - `recorder.mjs:159-163`: the ffmpeg probe and its SKIP branch go; the checks always run.
  - `store/render.mjs:11`: `chromePath()` imported from `../test/e2e/lib.mjs`.
  - `package.json`: `"e2e": "node test/e2e/all.mjs"`, `"e2e:crash": "node test/e2e/all.mjs crash"`.
- [ ] **Step 5:** `npm test` green.
- [ ] **Step 6: each suite once.** `node test/e2e/all.mjs` (background, notify). Every suite passes except, possibly, `overlay` on its millisecond limits (Task 3 replaces them). Then `node test/e2e/all.mjs crash`.
- [ ] **Step 7: the busy-machine gate for `upgrade`.** Positive control first: a `git archive main` copy in scratch, `systemd-run --user --scope -q -p CPUQuota=100% node <copy>/test/e2e/upgrade.mjs` must FAIL. If it passes, use `CPUQuota=50%` for both runs; if it passes there too, say in the report that throttling did not reproduce the failure, and go on with 50 %. Then, three times: `E2E_SLOW=4 systemd-run --user --scope -q -p CPUQuota=<same>% node test/e2e/all.mjs upgrade`: `E2E: 1 of 1 passed` each time. If it still fails with the deadlines stretched four times, stop: print the row every 5 s for 120 s and report what it shows (a migration that never runs is a finding, not a deadline).
- [ ] **Step 8: commit.**

### Task 3: The overlay e2e measures work and CPU time, and checks the scroll anchor (items 43, 73, 74)

**Files:**
- Modify: `test/e2e/overlay.mjs`
- Docs: `docs/known-gaps.md:64-65` (both test-debt lines go)

**Problem.** `overlay.mjs` asserts wall-clock limits (`:118` p95 under 2 ms, `:133` handler under 40 ms, `:134` and `:180` no long task over 50 ms, `:155` re-expand under 16 ms, `:158-159`). Under load those measure the scheduler. Its "a new line keeps the view" check (`:185-189`) runs at `scrollTop === 0`, so it cannot fail, and nothing checks that loading older lines keeps the view or that mounted rows update in place.

**Design.**
- **CPU time.** After attaching, `Performance.enable { timeDomain: "threadTicks" }` on the page session. `cpuMs()` reads `TaskDuration` from `Performance.getMetrics`, times 1,000. Measured on 2026-11-28 in Chromium 145, a fixed loop: 245 to 279 ms of `TaskDuration` both unthrottled at load 23 and under `CPUQuota=25%`, while its wall time ran from 255 to 1,688 ms. A cost is the `cpuMs()` difference around an action plus a 300 ms settle.
- **Budgets** (main-thread CPU): first expand 50 ms; each re-expand 25 ms; quiet refresh, mean of 40, 2 ms; refresh with a growing live line, mean of 40, 8 ms; each wheel step while scrolling back 50 ms. The old wall figures are still printed and written to `results.json`, and no longer asserted.
- **Counts.** After the first expand and after each re-expand, mounted rows equal `Math.min(N, 60)` (`WINDOW` in `src/content/overlay.js:18`). The existing "rows stay bounded" check stays.
- **New checks**, each with a control that makes it able to fail:
  - "scrolled to the middle, a new line keeps the view": with every row mounted, set `scrollTop` to half of `scrollHeight - clientHeight`; control `scrollTop > 0`. Append a line: `scrollTop` is unchanged, the first row inside the log's box is the same element at the same top (within 1 px), "↓ latest" shows. The check at `:185-189` is replaced by this one.
  - "loading older lines keeps the row you were reading in place": collapse, expand (60 rows mounted), set `scrollTop = 400`, note the first row inside the log's box and its top, then set `scrollTop = 290`. Rows are now 120 (control: older lines were loaded) and the noted row is 110 px lower, within 2 px.
  - "rows on screen update in place": expanded and following. A new lines array whose last line goes from `live: true` to `false`: the last `.row` is the same element and its class is `row`. One whose third-from-last line has another speaker: that row's `<b>` reads the new name, same element. One with the fifth-from-last line removed: one row fewer, and the last ten rows' texts are the last ten lines in order.

- [ ] **Step 1: calibrate before changing a limit.** Add the CPU measurements next to the existing checks, printing only. Run `node test/e2e/overlay.mjs` five times as the machine is (wall-clock FAILs in these runs don't matter). If any budget's worst measured figure is above 60 % of the budget, stop and report the figures. Don't pick new budgets yourself.
- [ ] **Step 2: write the new assertions** (budgets, counts, three new checks) and remove the wall-clock ones listed under Problem.
- [ ] **Step 3: show the new checks can fail.** Copy the tracked files to scratch (`git ls-files | xargs cp --parents -t <dir>`). In the copy's `src/content/overlay.js`: (a) delete the line `log.scrollTop += log.scrollHeight - h` in `extendUp`: "loading older lines keeps the row ..." must FAIL; (b) restore, make `renderList` call `toBottom()` whether or not `follow` is set: "scrolled to the middle ..." must FAIL; (c) restore, make `toggle` mount from line 0 (`from = 0`): the row count after expanding must FAIL. Each run is `node <dir>/test/e2e/overlay.mjs`. Report which other checks, if any, failed with each change.
- [ ] **Step 4: the busy-machine gate.** Positive control: `git show main:test/e2e/overlay.mjs` into the scratch copy, `systemd-run --user --scope -q -p CPUQuota=50% node <dir>/test/e2e/overlay.mjs` must FAIL a millisecond check (if it passes, use 25 % for both and say so). Then the new suite under the same quota, three times: `OVERLAY OK` each time.
- [ ] **Step 5: docs.** Delete `docs/known-gaps.md:64-65`.
- [ ] **Step 6: commit.**

### Task 4: One chunk limit, no dead code, removed setting keys leave storage (DT-10)

**Files:**
- Modify: `src/content/main.js:40`, `src/shared/db.js:72-76`, `src/background/index.js:32-36`, `:252`, `:285`, `test/helpers/fake-db.mjs:17`
- Test: `test/content-main.test.cjs`, `test/background.test.mjs`

**Problem.** The tab accepts audio chunks up to 16 MB (`main.js:40`); the worker refuses anything over 2 MB as fatal (`lifecycle.js:25`, `index.js:315`). `db.putSession` and the `chunks-for` library message have no caller. `onInstalled` merges stored settings over the defaults and never drops a key, so `hideCaptions` (removed in 0.3.1) stays for good.

**Interfaces:** none change for other tasks.

- [ ] **Step 1: failing tests.**
  - `test/content-main.test.cjs`, "a chunk over 2 MB is dropped in the tab; one of exactly 2 MB is sent": after `joined()`, a `chunk` message with `seq: 0`, mime `audio/webm` and `new ArrayBuffer(2 * 1024 * 1024 + 1)` sends no `audio-chunk`; the same with `new ArrayBuffer(2 * 1024 * 1024)` sends exactly one.
  - `test/background.test.mjs`, "the worker stores a chunk of exactly 2 MB": after a `session-start` from tab 5, an `audio-chunk` whose `b64` is 2,097,152 zero bytes is answered `{ ok: true }` and `bg.store.chunks.size === 1`.
  - "an install or update keeps the known settings and drops keys the extension no longer has": `loadBackground({ settings: { hideCaptions: true, recordAudio: false, captionLang: "vi-VN" } })`, run every `bg.listeners.installed` listener, then `bg.settings.settings` deep-equals `{ recordAudio: false, includeMic: true, autoCaptions: true, showOverlay: true, autoDownload: true, folder: "CallScribe", captionLang: "vi-VN" }`.
  - "chunks-for is not a message any more": `bg.send({ type: "chunks-for", id: "x" }, bg.popup)` resolves to `{ error: "not allowed", fatal: true }`.
- [ ] **Step 2:** run them: the first, third and fourth fail (one chunk sent; `hideCaptions` still there; `{ chunks: 0 }`). The second passes today and pins the boundary.
- [ ] **Step 3: implement.** `main.js:40`: `2 * 1024 * 1024`, with a comment naming `MAX_CHUNK_BYTES` in `src/shared/lifecycle.js`. `index.js` `onInstalled`: keep only the keys of `DEFAULTS` plus `captionLang`. Remove `"chunks-for"` from `LIBRARY` and its `case`. Remove `putSession` from `db.js` and `fake-db.mjs`.
- [ ] **Step 4:** `npm test` green; `git grep -nw -e putSession -e chunks-for -- src test` prints only the new test's line.
- [ ] **Step 5:** `node test/e2e/all.mjs slack recorder export upgrade`: `E2E: 4 of 4 passed`.
- [ ] **Step 6: commit.**

### Task 5: Stored settings apply without `languages.js` (DT-02)

**Files:**
- Modify: `src/content/main.js:219`, `test/helpers/content-env.cjs:146`, `README.md:132-135`
- Test: `test/content-main.test.cjs`

**Problem.** `onSettings` calls `captionLanguage()` first, which calls `CS.resolveCaptionLanguage`. A platform whose manifest entry leaves out `src/shared/languages.js` (the README recipe does) throws there, the rejection is swallowed at `main.js:649`, and the tab keeps its hard-coded defaults: "Include my microphone" off is ignored.

- [ ] **Step 1: harness.** `createContent({ languages: false })` leaves the `languages.js` exports off `CallScribe`.
- [ ] **Step 2: failing test**, "without languages.js the stored settings still apply": `createContent({ languages: false, settings: { includeMic: false } })`, join; the first `start` sent to the page has `includeMic === false` and `c.errors` is empty.
- [ ] **Step 3:** run it: `includeMic` is `true`.
- [ ] **Step 4: implement.** `captionLanguage()` returns `undefined` when `CS.resolveCaptionLanguage` is not a function. (`CS.CAPTION_LANGUAGES` and `CS.isCaptionLanguage` are reached only with a caption stream, which needs `languages.js` anyway.)
- [ ] **Step 5: docs.** README "Adding a platform": the script list reads `merge.js`, `languages.js`, your adapter, `overlay.js`, `main.js`, and `meet-proto.js` only if the adapter decodes a data channel.
- [ ] **Step 6:** `npm test` green. Commit.

### Task 6: Tests that cannot fail, titles that say the opposite, comments about removed features (DT-06, DT-09, DT-11, DT-01 comments)

**Files:**
- Modify: `test/content-main.test.cjs:734-743`, `test/overlay.test.cjs:224-227`, `test/e2e/run.mjs:111`, `:211-212`, `:228`, `test/helpers/content-env.cjs:63-69`, `test/transcript-audit-probe.test.cjs:1`, `:160`, `test/transcript-audit-probe2.test.cjs:34`
- Modify (comments only): `src/content/main.js:27-30`, `:647`, `src/page/audio-hook.js:2-3`, `:18`, `src/content/bridge.js:45-47`
- Modify (one line at the top of each): `docs/superpowers/specs/2026-11-07-call-overlay-design.md`, `docs/superpowers/specs/2026-11-10-caption-language-design.md`, `docs/superpowers/plans/2026-11-07-call-overlay.md`, `docs/superpowers/plans/2026-11-10-caption-language.md`

**Problem.** `main.js` never creates an element, so `getElementById("callscribe-hide-captions") === null` passes whatever the code does; so do the `captionToggle`, `captionsHidden`, `onToggleCaptions` and `data-cc` assertions. Two test titles state the opposite of what they assert. Comments still describe caption hiding and receiver-track capture.

- [ ] **Step 1: one test that can fail** replaces `content-main.test.cjs:734-743`: "CC fallback: nothing is added to the page and the caption container is never written to". The call has a caption container (`adapter.captionContainer` set, `c.state.container` a `Proxy` that records every property set); after 3 s in the call, `c.head.size === 0` and no set was recorded. `content-env.cjs` keeps `head` as "anything main.js appends to the page" (new comment) and loses `getElementById`.
- [ ] **Step 2: show it can fail.** Temporarily add `document.documentElement.appendChild(document.createElement("style"))` to `startSession`: the test fails on `c.head.size`. Remove it again.
- [ ] **Step 3: delete** `overlay.test.cjs:224-227`, the `cc` attribute read at `run.mjs:111`, and the checks at `run.mjs:211-212` and `:228`. `run.mjs:213` and `:227` (the caption box stays on screen) stay.
- [ ] **Step 4: titles.** `transcript-audit-probe.test.cjs:1`: "Regression tests from the 2026-11-07 transcript audit (ids M, C, U, D are its report's)". U4: "U4 two unnamed devices get different 'Unknown speaker' names". D4: "D4 a re-rendering that shares the opening words keeps the earlier sentence".
- [ ] **Step 5: comments.** `main.js:27-30`: an orphaned script stops the recorder and the render keepalive, drops the session and shows the pill as a warning while a call is on screen. `main.js:647`: "(popup, overlay language menu)". `audio-hook.js:2-3`: it collects the call's audio (remote WebRTC tracks, the page's own Web Audio playback of them, your microphone). `audio-hook.js:18` and `bridge.js:45-47`: the `status` list gains `taps, tapped, covered`, and `started` gains `taps, tapped` (what `audio-hook.js:816` and `:875-878` send).
- [ ] **Step 6: dated docs.** First line under the title of each of the four files: "Historical. Caption hiding and the overlay's Hide/Show button were removed in 0.3.1."
- [ ] **Step 7:** `npm test` green; `node test/e2e/all.mjs slack muted-alone`: `E2E: 2 of 2 passed`. Commit, listing each removed assertion and its replacement in the message body.

### Task 7: The store zip is built from a commit; the manifest states its minimum Chrome (DT-16 in part, DT-14 in part)

**Files:**
- Modify: `store/package.sh`, `manifest.json`, `test/repo.test.mjs`, `store/listing.md` (the "Package" line), `README.md:35`
- Create: `test/package.test.mjs`

**Problem.** `store/package.sh` zips the working tree, so an uncommitted edit or a stray file ships. `manifest.json` has no `minimum_chrome_version`: MAIN-world content scripts need Chrome 111, and an older browser would load the extension and record nothing.

**Interfaces:**
- `sh store/package.sh`: env `OUT` (default `store`) is the directory the zip goes to. It stops with a message on stderr and a non-zero exit when `manifest.json`, `icons`, `src` or `LICENSE` differ from `HEAD` ("uncommitted changes"), or when the versions in `manifest.json` and `package.json` differ ("version"). Otherwise it writes `$OUT/callscribe-<version>.zip` with `git archive --format=zip HEAD manifest.json icons src LICENSE` and prints the commit's short hash, the file count and the path.

- [ ] **Step 1: failing tests in `test/package.test.mjs`.** Each builds a throwaway git repo in a temp dir (a `manifest.json` and `package.json` at version 9.9.9, `icons/16.png`, `src/a.js`, `LICENSE`, and this repo's `store/package.sh`), commits, and runs `sh store/package.sh`:
  - "packages exactly the committed runtime files": exit 0; the zip's files (`unzip -Z1`, directories left out) are `LICENSE`, `icons/16.png`, `manifest.json`, `src/a.js`.
  - "an untracked file is not shipped": with `src/stray.js` created and not added, exit 0 and the zip does not hold it.
  - "an uncommitted edit stops the build": with `src/a.js` edited, exit non-zero, stderr matches `/uncommitted/`, no zip is written.
  - "manifest and package.json versions must match": with `package.json` committed at 9.9.8, exit non-zero, stderr matches `/version/`.
  - "OUT chooses where the zip goes".
- [ ] **Step 2: failing test in `test/repo.test.mjs`,** "manifest.json declares minimum_chrome_version 111": `manifest.minimum_chrome_version === "111"`.
- [ ] **Step 3:** run both files: the untracked-file, uncommitted-edit, version and OUT tests fail, and the manifest test fails.
- [ ] **Step 4: implement** `store/package.sh` and add `"minimum_chrome_version": "111"` to `manifest.json`.
- [ ] **Step 5: docs.** `README.md:35`: "Works in Chrome 111 or later, and in Edge, Brave and other Chromium browsers built on it." `store/listing.md` "Package" line: `store/package.sh` builds the zip from the commit that is checked out and refuses a tree with uncommitted changes.
- [ ] **Step 6:** `npm test` green. Commit, then `OUT=<scratch> sh store/package.sh` on the clean tree prints the commit you just made.

### Task 8: The docs say what the code does (DT-01, DT-03, DT-04, DT-05, DT-07, DT-08, DT-14 incognito)

**Files:**
- Modify: `README.md`, `PRIVACY.md`, `docs/known-gaps.md`, `docs/open-issues.md`, `store/shot1.html:25`, `store/shot2.html:15-18`, `store/out/shot1.png`, `store/out/shot2.png`
- Delete: `test/live/meet-live.mjs`

No code changes. Re-read every changed sentence against the code before committing.

- [ ] **Step 1: PRIVACY.md, incognito** (Sahaj's decision; this wording is binding). A new bullet at the end of "Where the data goes": "If you allow CallScribe in incognito windows (Chrome leaves it off there unless you switch it on), a call made in an incognito window is stored and saved like any other call: in the same browser storage and the same Downloads folder. It is still there after the incognito window is closed." `_Last updated_` becomes the date of the commit.
- [ ] **Step 2: README.**
  - Incognito: the same statement in the README's own words, under "Keeping and deleting calls".
  - `:27`: the store link without "(live once Google's review finishes)".
  - `:104` (How it works, Audio hook): it records what the call app plays: every incoming WebRTC audio track and, when the app plays the call through Web Audio (Google Meet does), a copy of each Web Audio chain that reaches the speakers and is fed only by call audio. To find those chains it wraps the page's Web Audio `connect` and `disconnect`, its MediaStream source factories and constructors, and track and stream `clone()`. It changes nothing the app sends or plays. A chain that the microphone, a screen capture or a media element feeds is never copied. Keep the cell's sentences on the mic gate and on Opus chunks.
  - `:169-171` (Limits): Meet's audio is recorded through the Web Audio copy, because Meet's WebRTC receiver tracks are silent; seen working on real calls since 0.3.4. The e2e test covers Meet-style Web Audio playback (`webaudio`) and plain WebRTC playback (`slack`).
  - Tests section (`:137-152`): what `npm test` covers (merge and the feed/page union, the Meet caption feed, the content script, the page audio hook and bridge, the overlay, the worker, export state, formatting, packaging); `npm run e2e` runs every suite and prints a result per suite, and `node test/e2e/all.mjs <names>` runs some; it needs `openssl`, `ffmpeg` and `ffprobe`; `E2E_SLOW`; Node 22.15 or later. The words "timing/layout" become "timing". The three `test/live/meet-live.mjs` lines go.
- [ ] **Step 3: delete `test/live/meet-live.mjs`** (see Decisions).
- [ ] **Step 4: `docs/known-gaps.md`.**
  - `:7`: "**Live coverage is partial.** Meet has been tested on real calls since 2026-11-10 (solo calls hosted for the purpose, some with test guests). Slack huddles have never been tested live. Still to check on Meet:" and the four points stay.
  - `:12`: ends at "Reload this tab to keep recording"; the words about captions and layout go.
  - `:19`: "(seen live 2026-11-10; one cause found and fixed in 0.3.4: Chrome ran the isolated bridge before the MAIN-world scripts, see `src/content/bridge.js`, \"Order\")".
  - A new entry under "Behaviour gaps": "**Web Audio speaker copy (since 0.3.4).** On Meet, remote audio is recorded by copying what the page plays through Web Audio. Sounds the call app makes itself (join chimes, notification sounds) are recorded too. The copy fails closed: if a microphone or screen-capture chain drives any parameter in the same AudioContext, or the graph has more than 5,000 nodes, nothing in that context is copied and the backup has no remote audio. The overlay does not say so."
  - "Not browser-tested": the ffmpeg line goes (Task 2 made it a failure).
- [ ] **Step 5: store screenshots.** `shot2.html:15-18`: the four names gain a call id (`..._Weekly-design-review_k3x9q.md` and `.webm`, `..._design-team_q1w2e.md` and `.webm`). `shot1.html:25`: `<h2>Calls <span>2 stored</span></h2>`, matching `src/popup/popup.html:39`. Run `node store/render.mjs`. It rewrites the icons and promo tiles too: `git checkout -- icons store/out/promo-small.png store/out/promo-marquee.png`, so only `shot1.png` and `shot2.png` change. Look at both PNGs: no file name clipped or overlapping in the 600 px card, no text cut off. Fix the HTML and render again if so.
- [ ] **Step 6: `docs/open-issues.md`.** Under the title, a line pointing to `docs/superpowers/plans/2026-11-28-callscribe-roadmap.md`. Remove the DT-10 row and every row of "Docs, tests and packaging" this plan closed. Keep, reworded: "DT-08: upload the re-rendered screenshots with the next release"; "DT-15: `db.js`, the popup and the offscreen document have no unit tests; the e2e suites do not run in CI". Add: "The unit suite is run on Node 22.15 and later; older Node fails its module hooks."
- [ ] **Step 7: commit.**

### Task 9: Every gate, once, on the finished branch (item 67)

No code. Each run is its own background terminal call with notify. Report the output's last lines for each.

- [ ] **Step 1:** `npm test` on Node 26, N22 and N24: exit 0 on all three.
- [ ] **Step 2:** `npm run e2e`: `E2E: 8 of 8 passed`. Then `npm run e2e:crash`: `E2E: 1 of 1 passed`.
- [ ] **Step 3: newest local Chrome for Testing.** `CHROME=$HOME/.hermes/tools/cft-157/chrome-linux64/chrome npm run e2e`: `E2E: 8 of 8 passed`. The `slack` and `meet-timing` suites carry the hostile page script, so this is the check that page scripts still cannot get in front of CallScribe's on that version.
- [ ] **Step 4: the packaged build.** `OUT=<scratch> sh store/package.sh`, unzip it to `<scratch>/pkg`, then `CALLSCRIBE_EXT=<scratch>/pkg node test/e2e/all.mjs slack webaudio meet-timing export upgrade`: `E2E: 5 of 5 passed`. Delete the scratch zip.
- [ ] **Step 5: docs.** `docs/known-gaps.md` "Version mismatch": name the versions Steps 2 and 3 passed on (Chromium 145 and Chrome for Testing 157), with the date.
- [ ] **Step 6: commit.** Report: branch, commits, each gate's result, every assertion changed and why, anything not done as written.

### Task 10: One real Meet call on the new build (after the merge; needs Sahaj's word)

This task changes what Sahaj's Chrome runs. Do nothing in it until he has answered the card in Step 1.

**Files:** none in the repo. Scripts: the live-speech-pipelines skill's `scripts/` (`with-virtual-mic.sh`, `meet-cc-toggle.mjs`, `read-callscribe-db.mjs`, `ext-errors.mjs`). Extension id in his Chrome: `endbjeocgmfoobgcjpdnfknahkondnmm`.

- [ ] **Step 1: ask, on one card.** "Groundwork is built and its tests pass. May I merge it to main, reload CallScribe in your Chrome and run one 2-minute solo test call on your Google account? The call runs in a background window. Your real microphone is switched out for a virtual one that plays test speech, and switched back afterwards. I delete the call's two test files from Downloads/CallScribe when done." Choices: "Yes, go ahead" / "Merge only, no call" / "Not now". If the card times out, end the turn with the question under "Waiting on Sahaj". Don't merge.
- [ ] **Step 2: before touching anything.** No tab in his Chrome is in a call (no `meet.google.com` or `app.slack.com` target with a Leave button). Note `pactl get-default-source`.
- [ ] **Step 3: merge and reload.** Note `main`'s commit, then merge the branch in the main checkout (`git -C /home/acer/repos/callscribe merge --ff-only <branch>`, or a merge commit if `main` has moved; the checkout has one uncommitted `.gitignore` line, which the merge leaves alone). Open the popup page as a background target over raw CDP, run `chrome.runtime.reload()`, open it again: `chrome.runtime.getManifest().minimum_chrome_version === "111"` proves the new build is loaded. `node ext-errors.mjs <id> --clear`.
- [ ] **Step 4: the call.** A 48 kHz mono WAV of continuous speech (text-to-speech, about 60 s). As one background terminal call with notify: `NOINJECT=1 bash with-virtual-mic.sh speech.wav node meet-cc-toggle.mjs <scratch>/live.json 60 100`. It hosts a solo Meet, speaks for 100 s, presses CC on at 60 s (so both caption sources run for the last 40 s), turns CC off again, leaves and closes the tab. Note the meeting code from its log.
- [ ] **Step 5: what must be true.** With `node read-callscribe-db.mjs <id> <meeting code> <scratch>/session.json`: one session for that code; feed lines (they carry `device`) and, from the last 40 s, page lines; `audio.chunks` above 10; `audioLog` holds a `started` entry; `export.state` is `done`. In `~/Downloads/CallScribe`: the transcript and the audio file named in that session's `export.files`, both present; the transcript has the spoken sentences once each and an "Audio backup:" header line; `ffmpeg -i <webm> -af volumedetect -f null -` reports a mean above -50 dB. `node ext-errors.mjs <id>` lists no error from this call. `pactl get-default-source` equals the value noted in Step 2 and no `cs_` module is loaded.
- [ ] **Step 6: clean up.** Delete exactly those two files and that one session (the popup page's `{ type: "delete", id }`). Clear the extension's error list.
- [ ] **Step 7: if anything in Step 5 is false.** `git -C /home/acer/repos/callscribe revert --no-edit <main's commit from Step 3>..HEAD` (with `-m 1` for a merge commit), reload the extension, confirm `minimum_chrome_version` is gone from `getManifest()`, and report what failed with the evidence. Don't fix forward on `main`.
- [ ] **Step 8: report** to Sahaj in one short message: merged or not, what the call showed, what was cleaned up.
