# Open issues

What is planned next, and in which order: `docs/superpowers/plans/2026-11-28-callscribe-roadmap.md`.

What the 2026-11-22 audit and the fixes that followed (released as 0.3.5) left open. The seven findings fixed in 0.3.5 are not listed; the plan is `docs/superpowers/plans/2026-11-22-audit-fixes-round-2.md`. Behaviour that is accepted as it is lives in `docs/known-gaps.md`. The ids (TR-04, LC-3, ...) are the audit's; its full reports and probes were kept outside git, in `.superpowers/audit/2026-11-22/`.

"Reproduced" means a probe showed it against the real code. "Suspected" means the code path was traced but the trigger was not seen.

## Needs one live call to settle

| Id | What could happen | Where | Status |
|---|---|---|---|
| TR-04 | Meet replaces its caption channel and the new one opens before the old one's close event: the adapter believes no channel is open, sends no more requests, and after a caption-language change every caption is dropped while the CC fallback stays blocked. | `src/page/meet-channels.js` (close is posted for any tapped channel), `src/content/adapters/google-meet.js` (`open = false` on any close) | State machine reproduced; the open-before-close order has not been seen on Meet. Fix: tag channel messages with a channel id and ignore a close that is not the current channel's. |
| TR-05 | Your own on-page captions are filed under another participant's name, and the same speech is exported twice under two names. `selfName()` takes the first "More options for ..." button on the page, which other tiles probably carry too. | `src/content/adapters/google-meet.js` `selfName()` | Suspected. Fix: read the name from something only your tile has (`[data-self-name]`, or the tile of your own device id). |
| RT-4 | The speaker tap keeps every Web Audio source the page ever connected. At about 5,000 nodes the tap is dropped and the call's audio stops being recorded, with no warning. Important if Meet creates source nodes continuously, harmless if it does not. | `src/page/audio-hook.js` (`addEdge`, the 5,000-node cap) | Mechanism reproduced; Meet's real node count over a long call not measured. |
| Model | In 24 of 3,000 modelled orderings of Meet's own "captions on" and "captions off" requests, the feed is believed live on a subscription the server has ended: no captions and no CC fallback. Present in 0.3.4 too. | `src/content/adapters/google-meet.js` (Meet's own on-request sets the feed live before any reply) | Seen only in the reviewer's model of the server. A "the latest reply decides" rule closed all 24 in the model but breaks five tests that encode today's send-order rules: needs its own design. |

## Transcript

| Id | What happens | Where | Status |
|---|---|---|---|
| TR-06 | A stream restart that falls between two of one person's utterances exports the older utterance twice. `_continued` looks only at the speaker's latest line. | `src/shared/merge.js` `UtteranceTracker._continued` | Reproduced. Fix: scan the speaker's recent non-final lines from earlier epochs. |
| TR-07 | Past about 4,100 on-page caption lines (5 to 6 hours with CC on) the alignment cache overflows and clears on every pass, so every merge is a cold one (150 to 200 ms at 10,000 lines per source). | `src/shared/merge.js` (4,096-entry cache) | Reproduced. Fix: size the cache from the input. |
| LC-8 | In a session that carries a call on after sleep, lines that began before it are stamped `00:00:00` and not marked as estimates. | `src/content/main.js` `startSession`, `src/shared/format.js` | Traced. |
| 0.3.5 | If Meet ever sends an update after an utterance's final, a real doubled copy can end as two identical lines, and in one replay a final is lost once the per-id texts were released. | `src/shared/merge.js` (`_decideFinals`, `_release`) | Reproduced on synthetic input only; the recorded fixture has no update after a final. Needs a test before any change. |
| 0.3.5 | A session that carries a call on can re-send a doubled-id line the previous session already stored (its start moves when a copy is split off or folded back), so the two exports overlap by that line. | `src/content/main.js` (the skip key), `src/shared/merge.js` | Traced. Overlap only, never a gap. |
| 0.3.5 | A phrase a short on-page line holds twice is exported three times; with the feed starting late on a row that repeats one phrase, whole blocks are exported twice (1,000 words in one probe). | `src/shared/merge.js` `mergeSources` | Reproduced on synthetic input. Repeats, no loss. |
| 0.3.5 | If Meet answers both of two duplicate caption requests, a sentence revised after the second answer shows as a doubled fragment. | `src/content/adapters/google-meet.js` | Only if Meet answers a duplicate, which it has not been seen to do. |

## Recording, export and storage

| Id | What happens | Where | Status |
|---|---|---|---|
| LC-3 | Deleting a call while its export is running still writes its transcript (and possibly audio) to Downloads afterwards. | `src/background/index.js` (`saveFile`, `ensureOutput`, `delete`) | Reproduced. Fix: stop the job when the row is gone. |
| LC-5 | A download that stays in progress (for example Chrome's "Ask where to save each file") uses up all five attempts in about 26 minutes; the call is then shown as not saved although the files land, and "Save again" duplicates them. | `src/shared/lifecycle.js` `settleExport`, `src/background/index.js` (`downloads.onChanged`) | State machine reproduced; the Save As trigger not confirmed. |
| LC-6 | Audio blob URLs in the offscreen document are freed only by timers in the service worker, which Chrome suspends; a blob the size of the call's audio can stay in memory until the browser restarts. | `src/background/index.js`, `src/offscreen/offscreen.js` | Traced. |
| LC-7 | An IndexedDB connection Chrome force-closed (disk error) is cached for good; audio exports then fail until the browser restarts. | `src/shared/db.js` (no `onclose`) | Suspected. One-line fix. |
| Groundwork | `chrome.storage.local.get("settings").then((r) => onSettings(r.settings), () => {})` catches only a failed read: an error thrown inside `onSettings` on the first read escapes as an unhandled rejection, and the tab keeps its defaults for whatever `onSettings` had not done yet (applying the stored settings, the recorder, the overlay) until the settings next change. Found in groundwork Task 5; fix in a later plan. | `src/content/main.js` | Traced. |
| 0.3.5 | A page-closed session end is sent once and not retried; if it is lost the 2-minute sweep ends the session, as before 0.3.5. On a back/forward-cache restore the old recorder's last chunk is refused. | `src/content/main.js` `endSession` | By design; listed so it is not rediscovered. |

## Audio capture against an unusual or hostile page

None of these matters on Meet or Slack as they are today. A hostile page on those origins already has the call's audio and the microphone.

| Id | What happens | Where | Status |
|---|---|---|---|
| SEC-02 | `node.disconnect(null)` by the page leaves the tap's bookkeeping out of step; that chain's audio is missing from the recording for the rest of the call. | `src/page/audio-hook.js` (disconnect wrapper) | Reproduced. |
| SEC-03 | A remote track that also runs through a silent Web Audio path (a gain-0 level meter) is recorded as silence. Slack's huddle audio path has not been checked for this. | `src/page/audio-hook.js` (`nowCovered`) | Reproduced on a synthetic graph. |
| SEC-04 | A page that swaps node prototypes or uses natives from an iframe can route the microphone into the recording while it is muted. | `src/page/audio-hook.js` (prototype-based node checks) | Reproduced. Fix: brand checks instead of prototype walks. |
| SEC-05 | A track added by hand to a page's `MediaStreamAudioDestinationNode` stream is treated as that node's own output, so an unknown microphone track can pass as safe. | `src/page/audio-hook.js` `notePageDest` | Reproduced. |
| SEC-06 | `new RTCPeerConnection().constructor === RTCPeerConnection` is false with CallScribe installed (same for the two MediaStream source node constructors): a page can tell, and code that compares constructors behaves differently. | `src/page/audio-hook.js` (Proxy-wrapped constructors) | Reproduced. |
| SEC-07 | A same-origin opener window might catch the private channel's handshake while the new document is still bare. | `src/content/bridge.js` `onReady` | Suspected; needs a browser test with an opener. |
| SEC-08 | Entries for nodes that modulate an AudioParam are never dropped when their AudioContext closes: a leak, and extra graph walks, across leave and rejoin in one tab. | `src/page/audio-hook.js` `paramFeeders` | Traced. |

## Overlay and fallback

| Id | What happens | Where | Status |
|---|---|---|---|
| RT-5 | When the CC fallback cannot find "Turn on captions" inside Meet's captions tray (non-English UI, slow tray), it opens and closes the tray every 5 s for as long as the feed is down. | `src/content/adapters/google-meet.js` `enableCaptions` | Traced. |
| RT-6 | The caption-language menu keeps keyboard focus when closed without a change; arrow keys then switch the caption language. | `src/content/overlay.js` | Traced. |
| RT-7 | The overlay cannot be used from the keyboard or by a screen reader (no roles, tabindex or key handling). | `src/content/overlay.js` | Traced. |
| 0.3.5 | REC stays on for 2 to 4 minutes after leaving a call when an earlier session of the same tab was never ended. | `src/background/index.js` `clearBadgeIfIdle` | By design (also in known-gaps); could clear when the other session is older than the stale limit. |

## Docs, tests and packaging

| Id | What is wrong | Where |
|---|---|---|
| DT-08 | Upload the re-rendered store screenshots with the next release (the listing still shows the old ones). | `store/out/shot1.png`, `store/out/shot2.png` |
| DT-15 | `db.js`, the popup and the offscreen document have no unit tests; the e2e suites do not run in CI. | `src/shared/db.js`, `src/popup/`, `src/offscreen/`, `.github/workflows/test.yml` |
| Node | The unit suite is run on Node 22.15 and later; older Node fails its module hooks. | `package.json` (`engines`), `test/helpers/` |
