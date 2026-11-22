// Runs in the page's own JS world at document_start (before the call app captures
// requestAnimationFrame).
//
// Why: Meet applies caption updates to the page from requestAnimationFrame callbacks.
// Chrome stops running rAF whenever the tab isn't being drawn: a background tab, a
// minimized or fully covered window, a Companion-mode tab left behind. visibilityState can
// even say "visible" while rAF is stalled. The caption DOM then freezes and the whole backlog
// is applied the moment the tab is drawn again, so every line looked like it arrived then
// (2026-11-05 Companion-mode call: 61 turns all stamped 01:02:25).
//
// Fix: while a call is being recorded, each requestAnimationFrame also arms a fallback timer.
// If the browser hasn't run the callback within FALLBACK_MS, the timer runs it (once). When
// the tab is drawn normally, real frames win and the timer is cancelled. Outside a call, in a
// visible tab, the page's callback goes straight to the native rAF: nothing is wrapped or
// tracked. Outside a call in a hidden tab, frames are tracked (no timers) so that a frame
// already stuck when the call starts can still be run; a stalled tab requests few frames.
// Switching off clears the fallback timers already armed.
//
// Controlled only over the private channel (src/content/bridge.js):
//   render-keepalive {on}   switch the fallback on (call started) or off (call ended)
//   keepalive-status        -> keepalive-status {active, fallbacks, pending}
;(function () {
  "use strict"
  if (window.__callscribeRenderKeepalive) return
  Object.defineProperty(window, "__callscribeRenderKeepalive", { value: true })

  const HANDSHAKE = "__callscribe_bridge"
  const READY = "__callscribe_bridge_ready" // see src/content/bridge.js, "Order"
  const NativeEvent = Event
  const TO_PAGE = "__callscribe_to_page"
  const TO_EXT = "__callscribe_to_ext"
  const FALLBACK_MS = 500
  // Ids for wrapped frames live far above the native ones, so cancelAnimationFrame can tell them apart.
  const ID_BASE = 0x40000000

  // --- natives, captured before any page script can patch them
  const apply = Reflect.apply
  const addListener = EventTarget.prototype.addEventListener
  const removeListener = EventTarget.prototype.removeEventListener
  const dispatch = EventTarget.prototype.dispatchEvent
  const relatedTargetOf = Object.getOwnPropertyDescriptor(MouseEvent.prototype, "relatedTarget").get
  const detailOf = Object.getOwnPropertyDescriptor(CustomEvent.prototype, "detail").get
  const hasOwn = Object.prototype.hasOwnProperty
  const NativeCustomEvent = CustomEvent
  const own = (m, k) => (apply(hasOwn, m, [k]) ? m[k] : undefined)
  const scriptsOf = Object.getOwnPropertyDescriptor(Document.prototype, "scripts").get
  const setTimer = window.setTimeout
  const clearTimer = window.clearTimeout
  const later = (fn, ms) => apply(setTimer, window, [fn, ms])
  const cancelTimer = (id) => apply(clearTimer, window, [id])
  const perf = window.performance
  const perfNow = perf.now
  const now = () => apply(perfNow, perf, [])
  // Runs fn once the current listener has returned (see src/content/bridge.js, "No work in the listener").
  const queueTask = window.queueMicrotask
  const soon = queueTask ? (fn) => apply(queueTask, window, [fn]) : (fn) => later(fn, 0)
  const map = {
    get: Map.prototype.get, set: Map.prototype.set, has: Map.prototype.has, delete: Map.prototype.delete,
    forEach: Map.prototype.forEach, size: Object.getOwnPropertyDescriptor(Map.prototype, "size").get,
  }
  const NativeMap = Map

  // --- private channel (see src/content/bridge.js)
  let port = null
  const post = (msg) => {
    if (port) apply(dispatch, port, [new NativeCustomEvent(TO_EXT, { __proto__: null, detail: msg })])
  }
  function onHandshake(ev) {
    apply(removeListener, window, [HANDSHAKE, onHandshake, true])
    const node = apply(relatedTargetOf, ev, [])
    // Fail closed: the genuine handshake comes at document_start, before the page has any
    // <script>. One arriving later could only come from page code.
    // The HTMLCollection's .length is read without a captured getter, and window.event is the
    // handshake here. That is safe: no page script can exist while a genuine handshake is
    // answered (bridge.js answers only while the document is bare), and one that did exist
    // could read the node from the handshake's relatedTarget anyway. Don't copy this elsewhere.
    if (port || !node || apply(scriptsOf, document, []).length) return
    port = node
    apply(addListener, port, [TO_PAGE, (e) => {
      const m = apply(detailOf, e, [])
      if (m && typeof m === "object") soon(() => handle(m))
    }])
  }
  apply(addListener, window, [HANDSHAKE, onHandshake, true])
  // The bridge may have run before us (Chrome doesn't keep order between worlds): ask it again.
  try { apply(dispatch, window, [new NativeEvent(READY)]) } catch {}

  const visibilityOf = Object.getOwnPropertyDescriptor(Document.prototype, "visibilityState").get
  const hidden = () => apply(visibilityOf, document, []) === "hidden"
  const nativeRAF = window.requestAnimationFrame.bind(window)
  const nativeCancel = window.cancelAnimationFrame.bind(window)
  // Map methods, timers and the clock are the ones captured above, called with Reflect.apply,
  // as in audio-hook.js: nothing a page script patches runs on our bookkeeping.
  const pending = new NativeMap() // our id -> { rafId, timer, run }
  let next = ID_BASE
  let active = false
  let fallbacks = 0

  function arm(entry) {
    if (!entry.timer) entry.timer = later(() => entry.run(now(), true), FALLBACK_MS)
  }

  window.requestAnimationFrame = function requestAnimationFrame(cb) {
    if (!active && !hidden()) return nativeRAF(cb)
    const id = next++
    const entry = { __proto__: null, rafId: 0, timer: 0, run: null }
    entry.run = (ts, viaFallback) => {
      if (!apply(map.has, pending, [id])) return
      apply(map.delete, pending, [id])
      if (viaFallback) {
        nativeCancel(entry.rafId)
        fallbacks++
      } else if (entry.timer) {
        cancelTimer(entry.timer)
      }
      cb(ts)
    }
    entry.rafId = nativeRAF((ts) => entry.run(ts, false))
    apply(map.set, pending, [id, entry])
    if (active) arm(entry)
    return id
  }

  window.cancelAnimationFrame = function cancelAnimationFrame(id) {
    const entry = apply(map.get, pending, [id])
    if (!entry) return nativeCancel(id)
    apply(map.delete, pending, [id])
    nativeCancel(entry.rafId)
    if (entry.timer) cancelTimer(entry.timer)
  }

  function setActive(on) {
    active = on
    apply(map.forEach, pending, [(entry) => {
      if (on) arm(entry)
      else if (entry.timer) {
        cancelTimer(entry.timer)
        entry.timer = 0
      }
    }])
  }

  function handle(m) {
    const type = own(m, "type")
    if (type === "render-keepalive") setActive(own(m, "on") === true)
    else if (type === "keepalive-status") post({ type: "keepalive-status", active, fallbacks, pending: apply(map.size, pending, []) })
  }
})()
