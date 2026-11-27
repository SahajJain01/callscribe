# CallScribe privacy policy

_Last updated: 28 November 2026_

CallScribe is a browser extension that saves transcripts and audio recordings of your
Google Meet calls and Slack huddles **on your own computer**. This policy explains what it
handles and where that data goes.

## What CallScribe handles

While you are in a call on meet.google.com or app.slack.com, CallScribe reads:

- **Caption text** with the speaker names attached to it: in Google Meet, the live captions
  Meet's own servers send to your browser during the call (CallScribe asks Meet for them the
  same way Meet's CC button does); in Slack, the captions shown on the page.
  Participant names come from the call page.
- **Call audio**: the audio of the other participants that your browser already receives,
  and your own microphone only while the call page shows you are unmuted. If CallScribe can't
  tell whether you are muted, your microphone is not recorded.
- **Call details**: the meeting or huddle title, the page address, and start/end times.

It does not read any other websites, your browsing history, emails, messages, or files.

## Where the data goes

- Everything is stored **locally in your browser** (extension storage on your device) and,
  when a call ends, saved as files in your **Downloads/CallScribe** folder.
- A call is deleted from the browser 30 days after all of its files (the transcript, and the
  audio if there is any) were saved to Downloads. A call whose files were not saved
  (automatic saving off, a failed or canceled download) stays in the browser until you
  delete it.
- CallScribe has **no server**. It does not send call content, transcripts, audio,
  analytics, or any other data to the developer or to any third party.
- It does not use cookies, trackers, or advertising, and it does not sell or share data.
- If you allow CallScribe in incognito windows (Chrome leaves it off there unless you switch it
  on), a call made in an incognito window is stored and saved like any other call: in the same
  browser storage and the same Downloads folder. It is still there after the incognito window
  is closed.

## Your control

- You can turn audio recording, microphone recording, and automatic saving on or off in the
  extension's popup. Audio switched off during a call leaves silence in the audio file for
  that span: none of the call's audio or your microphone is captured while it is off (the
  recorder keeps running and records silence, so the file still grows a little).
- The popup lists every call stored in the browser, and you can delete any of them there.
  Uninstalling the extension deletes everything it stored inside the browser. Files already
  saved to your Downloads folder are ordinary files that you manage yourself.

## Recording other people

Recording calls may require the consent of everyone in the call where you live. You are
responsible for telling participants and getting any consent the law requires.

## Changes and contact

Changes to this policy will be published at
https://github.com/SahajJain01/callscribe/blob/main/PRIVACY.md.
Questions: open an issue at https://github.com/SahajJain01/callscribe/issues.
