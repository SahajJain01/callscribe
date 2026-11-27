// A fake page for unit-testing the MAIN-world scripts (src/page/*.js) in Node's vm.
// It models only what those scripts touch: window events, timers, rAF, WebRTC peer
// connections and tracks, getUserMedia, Web Audio nodes and MediaRecorder.
// The test plays the extension's side of the private channel (src/content/bridge.js):
// connect() hands over a detached node with the bridge's handshake event, then
// toPage()/fromPage collect the traffic on that node.
const vm = require("node:vm")
const fs = require("node:fs")
const path = require("node:path")

const ROOT = path.join(__dirname, "../..")
const HANDSHAKE = "__callscribe_bridge"
const TO_PAGE = "__callscribe_to_page"
const TO_EXT = "__callscribe_to_ext"

// Events the fake browser fires carry this (module-private) mark; everything a test (playing
// the page) constructs and dispatches itself is untrusted, as in Chrome.
const TRUSTED = Symbol("trusted")
const blobArrayBuffer = Blob.prototype.arrayBuffer // the fake FileReader's own (native) reader
const promiseThen = Promise.prototype.then // ...and its own then (a test patching the page's built-ins must not see the fake browser)
// The fake browser's own bookkeeping (native code in Chrome, invisible to page scripts) uses Map
// methods captured here and index writes instead of push(), so a test that patches the page's
// Map/Array prototypes sees only CallScribe's calls.
const mapSet = Map.prototype.set
const mapDelete = Map.prototype.delete
const mapClear = Map.prototype.clear
const M = {
  set: (m, k, v) => Reflect.apply(mapSet, m, [k, v]),
  delete: (m, k) => Reflect.apply(mapDelete, m, [k]),
  clear: (m) => Reflect.apply(mapClear, m, []),
}
const append = (arr, v) => { arr[arr.length] = v }
class FakeEvent extends Event {
  get isTrusted() { return this[TRUSTED] === true }
}

class MouseEvent extends Event {
  constructor(type, init = {}) {
    super(type, init)
    this._related = init.relatedTarget || null
  }
  get relatedTarget() {
    return this._related
  }
}

class BlobEvent extends FakeEvent {
  constructor(type, init = {}) {
    super(type, init)
    this._data = init.data
  }
  get data() {
    return this._data
  }
}

function createPage(opts = {}) {
  // --- fake clock
  let now = 0
  let nextTimer = 1
  const timers = new Map() // id -> { at, fn, every }
  const setTimeout = (fn, ms) => { const id = nextTimer++; M.set(timers, id, { at: now + (ms || 0), fn }); return id }
  const clearTimeout = (id) => { M.delete(timers, id) }
  const setInterval = (fn, ms) => { const id = nextTimer++; M.set(timers, id, { at: now + ms, fn, every: ms }); return id }
  const clearInterval = clearTimeout
  function advance(ms) {
    const end = now + ms
    for (;;) {
      let first = null
      for (const [id, t] of timers) if (t.at <= end && (!first || t.at < first[1].at)) first = [id, t]
      if (!first) break
      const [id, t] = first
      now = t.at
      if (t.every) t.at += t.every
      else M.delete(timers, id)
      t.fn()
    }
    now = end
  }

  // --- rAF that never runs on its own (a tab that isn't drawn) unless the test calls frame()
  const rafs = new Map()
  let nextRaf = 1
  const nativeRAF = (cb) => { const id = nextRaf++; M.set(rafs, id, cb); return id }
  const nativeCancel = (id) => { M.delete(rafs, id) }
  function frame() {
    const due = [...rafs]
    M.clear(rafs)
    for (const [, cb] of due) cb(now)
  }

  // --- media. Like Chrome, methods and accessors live on the prototypes (so a test can patch
  // them the way a page script would), and only events the "browser" fires are trusted.
  const contexts = []
  const recorders = []
  const readers = [] // every FileReader made in the page (in the hook's tests, the hook's)
  const fire = (target, ev) => { ev[TRUSTED] = true; return target.dispatchEvent(ev) }
  class Track extends EventTarget {
    constructor(kind = "audio") {
      super()
      this._kind = kind
      this._state = "live"
      this.listeners = 0
    }
    get kind() { return this._kind }
    get readyState() { return this._state }
    addEventListener(type, fn, o) { if (type === "ended") this.listeners++; return super.addEventListener(type, fn, o) }
    removeEventListener(type, fn, o) { if (type === "ended") this.listeners--; return super.removeEventListener(type, fn, o) }
    stop() { this._state = "ended" } // like Chrome: a local stop() fires no "ended" event
    clone() { const t = new Track(this._kind); t.clonedFrom = this; return t }
    end() { this._state = "ended"; fire(this, new FakeEvent("ended")) } // the remote side went away
  }
  class RTCRtpReceiver {
    constructor(track) { this._track = track }
    get track() { return this._track }
  }
  class RTCTrackEvent extends FakeEvent {
    constructor(type, init = {}) { super(type, init); this._track = init.track }
    get track() { return this._track }
  }
  class MessageEvent extends FakeEvent {
    constructor(type, init = {}) { super(type, init); this._data = init.data }
    get data() { return this._data }
  }
  class RTCDataChannelEvent extends FakeEvent {
    constructor(type, init = {}) { super(type, init); this._channel = init.channel }
    get channel() { return this._channel }
  }
  class RTCDataChannel extends EventTarget {
    constructor(label, state = "open") {
      super()
      this._label = label
      this._state = state
      this.sent = []
    }
    get label() { return this._label }
    get readyState() { return this._state }
    send(d) { append(this.sent, d) }
    opened() { this._state = "open"; fire(this, new FakeEvent("open")) } // the connection came up
    closed() { this._state = "closed"; fire(this, new FakeEvent("close")) } // ...or went away
  }
  class PeerConnection extends EventTarget {
    constructor() {
      super()
      this._conn = "new"
      this._sig = "stable"
      this.receivers = []
      this.channels = []
    }
    get connectionState() { return this._conn }
    get signalingState() { return this._sig }
    getReceivers() { return this.receivers.slice() }
    addRemoteTrack(track) {
      append(this.receivers, new RTCRtpReceiver(track))
      fire(this, new RTCTrackEvent("track", { track }))
    }
    close() { this._conn = "closed"; this._sig = "closed" } // no event, like Chrome
    createDataChannel(label, init) {
      const ch = new RTCDataChannel(label, init && init.state)
      append(this.channels, ch)
      return ch
    }
    remoteChannel(label) { // a channel the other side opened
      const ch = new RTCDataChannel(label)
      fire(this, new RTCDataChannelEvent("datachannel", { channel: ch }))
      return ch
    }
  }
  class AudioParam {
    constructor(v) { this._v = v }
    get value() { return this._v }
    set value(v) { this._v = v }
    setValueAtTime(v) { this._v = v }
    setTargetAtTime(v) { this._v = v }
    cancelScheduledValues() {}
  }
  // Connections are kept per (output, input) and disconnect() mirrors every native overload,
  // including their errors, so the speaker tap's bookkeeping is tested against real semantics.
  const InvalidAccess = (m) => new Error("InvalidAccessError: " + m)
  class AudioNode {
    constructor(ctx, outputs = 1) { this.ctx = ctx; this.conns = []; this.disconnected = false; this._outputs = outputs }
    get context() { return this.ctx }
    get numberOfOutputs() { return this._outputs }
    get out() { return this.conns.map((c) => c.to) }
    connect(n, output = 0, input = 0) {
      if (n instanceof AudioParam) {
        if (n.ctx && n.ctx !== this.ctx) throw InvalidAccess("different contexts")
      } else if (!(n instanceof AudioNode)) throw new TypeError("not an AudioNode or AudioParam")
      else if (n.ctx !== this.ctx) throw InvalidAccess("different contexts")
      if (output >= this._outputs) throw new Error("IndexSizeError: output")
      const param = n instanceof AudioParam
      if (!this.conns.some((c) => c.to === n && c.o === output && c.i === (param ? -1 : input))) append(this.conns, { to: n, o: output, i: param ? -1 : input })
      return param ? undefined : n
    }
    disconnect(...a) {
      if (a.length === 0) { this.conns = []; this.disconnected = true; return }
      if (typeof a[0] !== "object") {
        if (a[0] >= this._outputs) throw new Error("IndexSizeError: output")
        this.conns = this.conns.filter((c) => c.o !== a[0])
        if (!this.conns.length) this.disconnected = true
        return
      }
      const [to, o, i] = a
      const hit = (c) => c.to === to && (o === undefined || c.o === o) && (i === undefined || c.i === i)
      if (!this.conns.some(hit)) throw InvalidAccess("not connected")
      this.conns = this.conns.filter((c) => !hit(c))
    }
  }
  class AudioDestinationNode extends AudioNode {}
  class GainNode extends AudioNode {
    constructor(ctx) { super(ctx); this._gain = new AudioParam(1); this._gain.ctx = ctx }
    get gain() { return this._gain }
  }
  class ConstantSourceNode extends AudioNode {
    constructor(ctx) { super(ctx); this._offset = new AudioParam(1); this._offset.ctx = ctx; this.started = false }
    get offset() { return this._offset }
    start() { this.started = true }
  }
  class ChannelSplitterNode extends AudioNode {}
  class OscillatorNode extends AudioNode {}
  class MediaStreamAudioDestinationNode extends AudioNode {
    constructor(ctx) { super(ctx); const t = new Track("audio"); t.fromDest = this; this._stream = new MediaStream([t]) }
    get stream() { return this._stream }
  }
  class MediaStreamAudioSourceNode extends AudioNode {
    constructor(ctx, o) {
      super(ctx)
      if (!o || !(o.mediaStream instanceof MediaStream)) throw new TypeError("mediaStream required")
      this.track = o.mediaStream.tracks[0]
    }
  }
  class MediaStreamTrackAudioSourceNode extends AudioNode {
    constructor(ctx, o) {
      super(ctx)
      if (!o || !(o.mediaStreamTrack instanceof Track)) throw new TypeError("mediaStreamTrack required")
      this.track = o.mediaStreamTrack
    }
  }
  class MediaElementAudioSourceNode extends AudioNode {}
  class AudioContext {
    constructor() {
      this._state = opts.ctxState || "running"
      this.closed = false
      this.sources = []
      this.gains = []
      this.resumeCalls = 0
      this._destination = new AudioDestinationNode(this)
      append(contexts, this)
    }
    get destination() { return this._destination }
    get state() { return this._state }
    get currentTime() { return 0 }
    createMediaStreamDestination() { return (this.dest = new MediaStreamAudioDestinationNode(this)) }
    createConstantSource() { return new ConstantSourceNode(this) }
    createGain() { const n = new GainNode(this); append(this.gains, n); return n }
    createMediaStreamSource(stream) { const n = new MediaStreamAudioSourceNode(this, { mediaStream: stream }); append(this.sources, n); return n }
    createMediaStreamTrackSource(track) { return new MediaStreamTrackAudioSourceNode(this, { mediaStreamTrack: track }) }
    createMediaElementSource() { return new MediaElementAudioSourceNode(this) }
    createChannelSplitter(n = 6) { return new ChannelSplitterNode(this, n) }
    createOscillator() { return new OscillatorNode(this) }
    resume() {
      this.resumeCalls++
      if (opts.resumeRejects) return Promise.reject(new Error("resume refused"))
      return Promise.resolve()
    }
    close() { this.closed = true; this._state = "closed"; return Promise.resolve() }
  }
  class MediaStream {
    constructor(tracks) { this.tracks = tracks ? [...tracks] : [] }
    addTrack(t) { append(this.tracks, t) }
    getAudioTracks() { return this.tracks.filter((t) => t.kind === "audio") }
    // Like the browser: the tracks are cloned natively, not through MediaStreamTrack#clone.
    clone() { return new MediaStream(this.tracks.map((t) => { const c = new Track(t._kind); c.clonedFrom = t; return c })) }
  }
  class MediaRecorder extends EventTarget {
    constructor(stream, o) {
      if (opts.recorderThrows) throw new Error("no recorder")
      super()
      this.stream = stream
      this.mimeType = o && o.mimeType
      this._state = "inactive"
      append(recorders, this)
    }
    static isTypeSupported(m) { return m === "audio/webm;codecs=opus" }
    get state() { return this._state }
    start(ms) { this._state = "recording"; this.timeslice = ms }
    pause() { if (this._state === "recording") this._state = "paused" }
    resume() { if (this._state === "paused") this._state = "recording" }
    stop() {
      if (this._state === "inactive") return
      this._state = "inactive"
      this.emit(new Uint8Array([9, 9]))
      queueMicrotask(() => fire(this, new FakeEvent("stop")))
    }
    emit(bytes) { fire(this, new BlobEvent("dataavailable", { data: new Blob([bytes], { type: "audio/webm" }) })) }
  }
  class FileReader extends EventTarget {
    constructor() { super(); this._result = null; append(readers, this) }
    get result() { return this._result }
    readAsArrayBuffer(blob) {
      if (!(blob instanceof Blob)) throw new TypeError("not a Blob")
      // Outside the caller's listener, like the native read (no page code sees it start).
      queueMicrotask(() => Reflect.apply(promiseThen, Reflect.apply(blobArrayBuffer, blob, []), [(buf) => { this._result = buf; fire(this, new FakeEvent("load")) }]))
    }
  }

  // --- window.event, as in Chrome: while a listener that page-world code added runs, the
  // window's `event` is the event being dispatched (DOM "inner invoke" sets the listener realm's
  // current event), and its target is whatever the event was dispatched on. The MAIN-world scripts
  // capture EventTarget.prototype.addEventListener from this window at load, so their listeners
  // (and the test's own, when it plays page code through win.EventTarget) get it. The extension
  // side (connect(), src/content/bridge.js) adds listeners with the host's own method: another
  // world, whose current event the page can't see.
  // Before Node 26, removeEventListener(type, fn, true) does not remove a listener added with
  // `true` (an options object works on every Node), so a boolean third argument goes to Node as
  // { capture: <it> }. Every way a loaded script reaches Node's methods passes through these two.
  const nodeAdd = EventTarget.prototype.addEventListener
  const nodeRemove = EventTarget.prototype.removeEventListener
  const captureOptions = (o) => (typeof o === "boolean" ? { capture: o } : o)
  const hostAdd = function addEventListener(type, fn, o) { return Reflect.apply(nodeAdd, this, [type, fn, captureOptions(o)]) }
  const hostRemove = function removeEventListener(type, fn, o) { return Reflect.apply(nodeRemove, this, [type, fn, captureOptions(o)]) }
  const inPageWorld = new WeakMap() // listener -> its wrapper
  const pageListener = (fn) => {
    if (typeof fn !== "function") return fn
    let w = inPageWorld.get(fn)
    if (!w) {
      w = function (ev) {
        const prev = win.event
        win.event = ev
        try { return Reflect.apply(fn, this, [ev]) } finally { win.event = prev }
      }
      inPageWorld.set(fn, w)
    }
    return w
  }
  class PageEventTarget extends EventTarget {}
  Object.defineProperties(PageEventTarget.prototype, {
    addEventListener: { writable: true, configurable: true, value: function addEventListener(type, fn, o) { return Reflect.apply(hostAdd, this, [type, pageListener(fn), o]) } },
    removeEventListener: { writable: true, configurable: true, value: function removeEventListener(type, fn, o) { return Reflect.apply(hostRemove, this, [type, pageListener(fn), o]) } },
  })
  Object.defineProperty(PageEventTarget, "name", { value: "EventTarget" })

  // --- window / document
  // The extension side (src/content/bridge.js) calls window's and document's own methods.
  class HostEventTarget extends EventTarget {}
  Object.defineProperties(HostEventTarget.prototype, {
    addEventListener: { writable: true, configurable: true, value: hostAdd },
    removeEventListener: { writable: true, configurable: true, value: hostRemove },
  })
  Object.defineProperty(HostEventTarget, "name", { value: "EventTarget" })
  const win = new HostEventTarget()
  class Document extends HostEventTarget {
    get visibilityState() { return this._visibility || "visible" }
    get scripts() { return this._scripts || [] }
    getElementsByTagName(tag) { return tag === "*" ? [{}, ...(this._elements || [])] : [] } // <html>, plus any the test adds
    createElement() { return new EventTarget() } // enough for src/content/bridge.js's detached node
  }
  const doc = new Document()
  const posted = [] // anything sent with window.postMessage
  win.postMessage = (data) => {
    append(posted, data)
    const ev = new Event("message")
    Object.defineProperty(ev, "data", { value: data })
    Object.defineProperty(ev, "source", { value: globalProxy })
    queueMicrotask(() => win.dispatchEvent(ev))
  }
  const gumTracks = []
  const navigator = {
    mediaDevices: {
      async getUserMedia() {
        const t = new Track("audio")
        append(gumTracks, t)
        return new MediaStream([t])
      },
    },
  }
  Object.assign(win, {
    window: win, document: doc, navigator, location: { origin: "https://app.slack.com", hostname: "app.slack.com" },
    setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask, performance: { now: () => now },
    requestAnimationFrame: nativeRAF, cancelAnimationFrame: nativeCancel,
    Document, RTCPeerConnection: PeerConnection, RTCRtpReceiver, RTCTrackEvent, RTCDataChannel, RTCDataChannelEvent, MessageEvent,
    AudioContext, AudioNode, AudioDestinationNode, AudioParam, GainNode, ConstantSourceNode, MediaStreamAudioDestinationNode, MediaStreamAudioSourceNode,
    MediaStreamTrackAudioSourceNode, MediaElementAudioSourceNode, ChannelSplitterNode, OscillatorNode,
    MediaStream, MediaStreamTrack: Track, MediaRecorder, FileReader, Blob, BlobEvent,
    Event, EventTarget: PageEventTarget, CustomEvent, MouseEvent, Promise, Reflect, Object, Map, Set, WeakMap, WeakSet, Array, ArrayBuffer, DataView,
    Uint8Array, Number, String, Boolean, Error, Date, Math, JSON, console,
  })
  vm.createContext(win)
  // Inside the vm, `window` is the context's global proxy, not `win` itself.
  const globalProxy = vm.runInContext("globalThis", win)
  win.top = globalProxy

  function load(file) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), win, { filename: file })
  }

  // --- the extension side of the private channel
  const fromPage = []
  let node = null
  function connect(target) {
    node = target || new EventTarget()
    // No push(): this side plays the extension's world, which a test patching the page's
    // Array.prototype must not reach.
    node.addEventListener(TO_EXT, (e) => { fromPage[fromPage.length] = e.detail })
    win.dispatchEvent(new MouseEvent(HANDSHAKE, { relatedTarget: node }))
    return node
  }
  function toPage(msg, via) {
    ;(via || node).dispatchEvent(new CustomEvent(TO_PAGE, { detail: msg }))
  }
  const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)) }

  return {
    win, doc, load, connect, toPage, fromPage, posted, advance, frame, flush, rafs, timers, contexts, recorders, readers, gumTracks,
    Track, PeerConnection, MouseEvent, MessageEvent, BlobEvent, FakeEvent, fire, HANDSHAKE, TO_PAGE, TO_EXT,
    get now() { return now },
  }
}

module.exports = { createPage, HANDSHAKE, TO_PAGE, TO_EXT }
