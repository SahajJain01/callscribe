// Private channel between this content script (isolated world) and CallScribe's MAIN-world
// scripts (src/page/*.js). Runs at document_start, before any page script.
//
// Handover: each MAIN-world script registers a one-shot listener on window for HANDSHAKE.
// This script creates a detached element (never inserted into the document) and dispatches
// HANDSHAKE, synchronously, with that element as relatedTarget. DOM nodes are shared between
// worlds, so every MAIN-world script receives the same element, removes its listener and from
// then on talks only through events dispatched on that element. No page script has run yet,
// so none can see the handshake, and none ever gets a reference to the element: events on a
// detached node don't propagate to window or document. A page script that later dispatches
// its own HANDSHAKE finds no listener left. The MAIN-world side calls natives captured at
// document_start, so prototypes patched later by the page don't see the traffic either.
// CustomEvent detail is structured-cloned between worlds (ArrayBuffers included).
//
// Order: Chrome does not keep manifest order between worlds. This script can run before the
// MAIN-world scripts (seen in a real browser session: every Meet tab then had a dead channel,
// so no caption feed and no audio). So each MAIN-world script, once its listener is in place,
// dispatches READY on window, and this script answers with the same HANDSHAKE again. It
// answers only while the document has no element but <html> (no page code can exist yet: a
// <script>, an SVG script and an inline handler all need an element), at most once per
// MAIN-world script, and stops listening once the page has content or has loaded.
//
// No work in the listener: a MAIN-world listener for TO_PAGE only reads detail (captured
// getter) and queues the message (a queueMicrotask captured at load; setTimeout 0 if missing);
// it is handled once the listener has returned. While a listener runs, Chrome sets that world's
// window.event to the event being dispatched, whose target is the private element. Any
// page-patchable function called from inside the listener (a Map method, a timer, a promise's
// species lookup) would let page code read window.event.target and own the channel. The same
// holds for MAIN-world listeners on CallScribe's other objects (recorder, FileReader): they
// call only captured natives. Messages keep their order; replies come after send() returns.
//
// API (globalThis.CallScribe.bridge, isolated world only):
//   send(msg)        -> deliver msg ({ type, ... }) to the MAIN world. Dispatched at once;
//                       handled, and answered, from a microtask after send() returns
//   onMessage(fn)    -> fn(msg) for every message from the MAIN world; returns an unsubscribe fn
//   connected()      -> true once a MAIN-world script has spoken on the channel
//
// Event names on the private element:
//   "__callscribe_to_page"  extension -> MAIN world (detail = msg)
//   "__callscribe_to_ext"   MAIN world -> extension (detail = msg)
// Message types:
//   to the page:  start {id, includeMic} | pause {id} | resume {id} | config {id, includeMic}
//                 | stop {id} | mic {on} | status | render-keepalive {on} | keepalive-status
//                 | dc-hello | dc-send {label, buf}
//   from the page: started {id, mime, remote, mic, taps, tapped, state} | paused {id} | resumed {id}
//                 | chunk {id, seq, mime, buf} | stopped {id} | error {id, message} | log {id, message}
//                 | status {recording, id, paused, state, remote, mic, peers, sources, micOn,
//                   includeMic, micGain, taps, tapped, covered} | keepalive-status {active, fallbacks, pending}
//                 | dc-open {label} | dc-close {label} | dc-msg {label, dir, t, buf} | dc-sent {label, ok}
;(function () {
  "use strict"
  const HANDSHAKE = "__callscribe_bridge"
  const READY = "__callscribe_bridge_ready"
  const TO_PAGE = "__callscribe_to_page"
  const TO_EXT = "__callscribe_to_ext"
  const CS = (globalThis.CallScribe = globalThis.CallScribe || {})
  if (CS.bridge || window.top !== window) return

  const node = document.createElement("span")
  const listeners = new Set()
  let heard = false
  node.addEventListener(TO_EXT, (ev) => {
    const msg = ev.detail
    if (!msg || typeof msg !== "object" || typeof msg.type !== "string") return
    heard = true
    for (const fn of [...listeners]) {
      try {
        fn(msg)
      } catch (e) {
        console.debug("[CallScribe] bridge listener failed", e)
      }
    }
  })
  const handshake = () => window.dispatchEvent(new MouseEvent(HANDSHAKE, { relatedTarget: node }))
  handshake()
  // A MAIN-world script that loaded after us asks for the handshake (see "Order" above).
  const stopAnswering = () => {
    window.removeEventListener(READY, onReady, true)
    document.removeEventListener("DOMContentLoaded", stopAnswering, true)
  }
  // At most one answer per MAIN-world script that can ask (render-keepalive, audio-hook,
  // meet-channels), whichever site this is.
  let answers = 3
  const pageContent = () => document.scripts.length > 0 || document.getElementsByTagName("*").length > 1
  function onReady() {
    if (pageContent() || answers <= 0) return stopAnswering() // never hand the node out again
    answers--
    handshake()
  }
  window.addEventListener(READY, onReady, true)
  document.addEventListener("DOMContentLoaded", stopAnswering, true)

  CS.bridge = {
    send(msg) {
      node.dispatchEvent(new CustomEvent(TO_PAGE, { detail: msg }))
    },
    onMessage(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    connected: () => heard,
  }
})()
