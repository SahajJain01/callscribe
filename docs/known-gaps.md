# Known gaps

These were found or deferred during the November 2026 audit and fixes (0.3.0). None loses data in normal use. The full audit reports were kept outside git, in `.superpowers/audit/`. The plan is `docs/superpowers/plans/2026-11-07-audit-fixes.md`. Defects and debt still open after the 2026-11-22 audit and 0.3.5 are listed in `docs/open-issues.md`.

## Not yet verified

- **Real calls.** Every test so far used fake Meet/Slack pages in headless Chromium. Nothing has been tested on a live Meet call or a live Slack huddle. Check on the first real calls:
  - the new mute selectors on Slack and Meet, including a non-English UI;
  - that Meet's caption feed and its on-page captions merge without lines lost or doubled;
  - overlay placement against the real Meet and Slack controls;
  - the cost of the body-wide mute observer (`watchMute`, `src/content/main.js`) on a busy Meet page.
- **Web Store update mid-call.** Only a reload of the unpacked extension has been tested. The tab should show "CallScribe was updated. Reload this tab to keep recording" and give Meet its captions and layout back.
- **Caption language codes.** The menu's codes (`src/shared/languages.js`) follow the `en-US` form Meet's CC request uses, but only `en-US` has been seen on a live call. Check `vi-VN` first (the Web Store review that asked for it), then the `cmn-Hans-CN` / `cmn-Hant-TW` Chinese codes. A code Meet rejects gets no reply; after five tries CallScribe stops holding back captions in Meet's own language. Not covered: Meet replying to a code and then sending nothing (the feed counts as live, so the CC fallback never starts), and a rejected code with "Turn captions on automatically" off (no captions at all). To limit this, the browser language is mapped only onto well-known codes (`vi` → `vi-VN`); any other browser tag is sent as-is, as in 0.3.0.
- **Caption language switch-over.** When Meet's CC asks for another language, captions tagged with that language are dropped until Meet answers CallScribe's request. Not checked on a live call: how long the overlap lasts, and whether Meet's CC menu then shows the wrong language. With Meet's CC on screen, the on-page reader still records those few old-language lines, so they can appear in the transcript. If Meet's client re-asks for its own language after ours takes effect, the two would keep trading requests (uncapped: one of CallScribe's per request of Meet's, and up to two when Meet's replies arrive out of order).
- **Merge thresholds.** The rules that remove lines both caption sources caught were tuned on synthetic cases and two recorded fixtures. They have not been tuned on real Chinese, Japanese or Thai captions.

## Behaviour gaps

- **Dead page link (seen live 2026-11-10, cause unknown).** On one real 2h15 Meet call, CallScribe's page scripts never answered on the private channel: no audio and no caption feed, so only on-page CC captions were recorded, and that transcript came out with speakers mixed, one line repeated for 25 minutes, and one block duplicated under both names. Reloading the extension fixed it, and it hasn't happened since (12 of 12 calls fine, Chrome 157). Since 0.3.1 the overlay says "Audio isn't recording in this tab. Reload the tab" 5 s into such a call. The repeated line was found and fixed in 0.3.2. Once a speaker's caption row passed about 5,000 characters, Meet started trimming its front. If the row's new first words also appeared earlier, the reader anchored on the latest copy and added the whole row again on every read, so the line grew without limit (594k characters in a 40-minute test call, after which the tab froze). The mixed speakers were not reproduced: on a scripted 36-minute replay, no line held another speaker's words. The test rig is Chrome for Testing guests with fake mics playing TTS speech into a solo Meet you host, with CC on. Meet admits only one or two anonymous guests at a time.

- **Feed lines delivered twice (seen live 2026-11-12, trigger unknown).** For two stretches of one call (35–44 and 55–64 min, with screen sharing and CC on), every caption-feed utterance arrived twice under two ids and was stored twice; the export then showed each phrase doubled ("X. X."). Since 0.3.3 a second copy from the same speaker that starts within 2 s of a live line with the same opening is folded into it (`UtteranceTracker.twins` counts them). Ruled out by live tests on 2026-11-13: CC turned on alone, a second language request on the caption channel, and presenting from this tab (it adds a connection with no caption channel). Not tested: someone else presenting (test guests are refused by Meet). The fold is undone in the first two cases below; the id that leaves becomes its own line from when it was first heard:
  - **Different words.** Neither text starts the way the other does, the shorter has at least 2 words and the longer at least 4, and at most half the shorter one's words recur in order in the other (the first 40 words of each are compared). Such a line folds back once the two start the same way again.
  - **Different finals.** Both ids have sent Meet's final text and the finals' letters differ. The id that went final last leaves for good; a third id with the same final joins it. So real copies whose final texts differ by even one letter are exported as two lines.
  - **Still merged:** two utterances whose finals have the same letters (a one-word answer such as "Yeah." said twice within 2 s while the first is still live is kept once), and an utterance whose final never arrives and whose words never diverge as above (e.g. "Yes." followed by "Yes, we can do that" when the "Yes." id is cut off by a stream restart). Ids of a stream that a new one carried on are no longer compared at all.
  - **Briefly wrong on screen:** two different utterances that open the same way ("Yes." / "Yes, we can…", "No." / "Now let's…", "I think so." / "I think we should…") show as one line, usually with the longer text, until the second one's final arrives. Then the id that went final last becomes its own line at its own start time (above or below the other), and the other line's text and start go back to those of the ids left on it.

- **Feed/CC flip-flopping (fixed in 0.3.3).** Meet doesn't answer a caption request made while a subscription is already live, so the feed could keep flowing while CallScribe still waited for an answer; any silence over 30 s then looked like a dead feed and CC was forced on (seen on the 2026-11-12 call after 59 s and 53 s pauses). Captions arriving now count as the answer. The same silence also made CC come back on within a second of the user turning it off, picking a caption language, or the caption channel reopening: the feed pauses while Meet answers the new request. CC is now turned on only once the feed has been down for 8 s (counted from when it was first seen down; on Slack, which has no feed, 1 s from the start of the huddle), and an answer from Meet counts when it is to one of CallScribe's requests on the current caption channel, in the language now wanted, sent after Meet's latest captions-off or request for another language (not only to the latest retry). A reply to a request for another language that arrives while the feed counts as live means Meet switched away, so CallScribe asks again; in rare orderings of the replies the feed is then taken for down while Meet is in fact serving the wanted language. If nobody speaks, CC is then pressed once after the grace and stays on; the first caption marks the feed live again.
- **Feed dying mid-speech.** The feed counts as running for 30 s after its last caption, and CC is pressed 8 s after it is seen down, so when the caption channel dies while people are talking the first press comes about 38 to 39 s after the last caption (it was 30 s before the 8 s grace was counted from the feed). Unless Meet's CC was already on, speech in that gap is not in the transcript; the audio, if recorded, has it.

- **Sleep or a frozen tab mid-call.**
  - When the tab wakes, the rest of the call is recorded as a second session.
  - A few seconds of audio are lost: everything from waking until the first write is refused.
  - With auto-save off, or while an export is waiting to retry, the rest of the call goes into the first entry instead, which keeps its early end time.
- **Clock changes.** Sleep and clock changes aren't mapped onto a monotonic clock, so timestamps can be off across a sleep or a system clock change (lifecycle audit M2, a redesign). A backwards clock step can no longer give a negative duration.
- **Storage is not incremental.** Each save rewrites the whole transcript (lifecycle audit M3, a redesign). The 30-day retention bounds how much is kept.
- **Long calls, scrolled back.** If the user scrolls the expanded overlay all the way back on a call of about 2,000 lines, a line inserted or dropped near the top re-renders every row below it, a 70–100 ms hitch. The fix is to trim rows far below the view while not following the latest line, or to detect a single splice (`src/content/overlay.js`).
- **Very long calls.** The transcript is not merged incrementally: every save (each 3 s) and every overlay refresh after a caption change merges the whole call again.
  - With Meet's CC on while the feed works, the overlay re-merges at most once a second; with one source only, on every change.
  - A warm pass costs about 10–17 ms at 1,000 lines per source, 19–28 ms at 2,000 and about 9–13 ms on a 90-minute call with about 1,200 feed lines and CC on (final review, load average 6–13). The first two were measured on a shared 8-core machine with a load average of 10–20.
  - The alignment cache holds 4,096 entries, and a pass needs one to three of them per page line that has feed lines near it: one in a call where the feed leaves speakers unnamed, about three in a call where it names them (2,762 entries for 1,000 lines in a named 3-speaker test call). Once a pass needs more than 4,096, the cache overflows within that pass and every pass is cold. In a named 3-speaker call that starts at about 1,500 lines per source; with unnamed speakers, at about 4,100 page lines (5–6 hours with CC on). At 10,000 lines per source a cold pass takes about 200 ms.
  - One person's long turn with CC on is one growing page line. Each feed line is looked for only in a window of it, and the tests bound one pass over a 3,000-word turn to 600,000 alignment cells, and over a row of 3,000 repeats of one word to 200,000 votes. Measured under the same load: 6–8 ms at 450 words, 10–57 ms at 1,350, 32–195 ms at 3,000 and 31–45 ms for a first pass at 4,500 words. The versions of the growing line are not cached, so the heap stays flat: +7 MB after a 30-minute monologue.
- **A long turn exported as one paragraph.** When the page writes four or more words in a row that the feed writes differently (a number written out, a dictated address), a long turn is exported as one paragraph with one timestamp instead of as timed feed lines. No speech is lost.
- **REC left on after a call.** If an earlier session of the same tab was never ended, the toolbar's REC can stay on for 2 to 4 minutes after leaving a call, until that session is ended as stale.
- **Same short word from two people right as the feed dies.** Suppose Meet's caption feed has just stopped and an unidentified speaker says the same short word as a named person a moment later, e.g. "Yes". The word is exported once.
- **"Save again" after a cancelled audio download** also saves the transcript a second time, as `… (1).md`.
- **Transcript header after a late audio save.** If the audio save fails and a later retry succeeds, the transcript header still says "Audio backup: not saved".
- **Session limit.** At most 6 new sessions per tab per 10 minutes. A 7th rejoin within 10 minutes isn't recorded, and nothing tells the user.
- **Captions picked up up to 1 s late.**
  - Until the page's caption box exists, on-page captions are picked up by a 1 s poll.
  - A replaced caption box is read at its next change.
  - Slack caption rows outside the container are also read every 1 s.
- **Page can still detect CallScribe.** Page scripts can see the overlay's `data-latest` attribute (the latest caption, which the page already has), the guard globals, and the wrapper functions' `toString`. They cannot read or change the recording.
- **Render keepalive while hidden.** During a call in a hidden tab, the keepalive also runs the page's own animation callbacks. This is by design, so captions keep arriving, and it costs some CPU.
- **Version mismatch.** The guarantee that a page can't interfere relies on Chrome running CallScribe's page scripts before any page script. This was verified only in Chromium 145. If that order changes, recording stops; nothing leaks.

## Not built (features)

- An onboarding/consent screen and an "announce in chat" option (security audit M7).
- Overlay support in fullscreen and picture-in-picture (Meet now moves the call into its own picture-in-picture window when the tab is hidden), and hiding the overlay from screen shares.
- Native-looking `toString` on CallScribe's page-script wrappers (security audit M4, low value).

## Test debt

- No e2e test checks that the view stays put when older lines load, or that rows already on screen update when a line goes final, is renamed or is dropped. The reviewers' probes showed all of these work.
- The e2e check that a new line keeps the view runs at the top of the transcript, so it can't fail.
- `npm test` prints `MODULE_TYPELESS_PACKAGE_JSON` warnings. Removing them needs a file-layout change.
- Not browser-tested:
  - the offscreen document's sender check;
  - a frozen tab's liveness probe timing out;
  - adopting a download that Chrome renamed with "(1)";
  - an audio context suspended by autoplay rules;
  - audio switched off mid-call, when ffmpeg is not on PATH: the recorder e2e (`test/e2e/recorder.mjs`) then skips its file-duration and silence (volumedetect) checks instead of running them.
- Minor diagnostics: Meet's data-channel `send` wrapper logs outgoing frames before they are actually sent, and a FileReader error drops a chunk without logging.
