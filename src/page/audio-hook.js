// Runs in the page's own JS world at document_start, before the call app loads.
// Collects the call's audio (remote WebRTC tracks, the page's own Web Audio playback of them,
// your microphone) without changing what the app sends or plays, and records a mix of them on request.
//
// Talks to the extension's content script only over the private channel set up by
// src/content/bridge.js (all message types are listed there); nothing is posted on window.
// The recorder belongs to one session id at a time:
//   start {id, includeMic}  starts a recorder for id; if another id still owns one, that one
//                           is stopped first (it posts its last chunk and 'stopped')
//   pause/resume {id}       audio switched off/on mid-call for id: the mix is muted (gain 0 at once)
//                           or unmuted. The recorder keeps running, so the file holds silence for
//                           that span and keeps the call's timeline (MediaRecorder.pause would
//                           leave the span out and shift every later transcript time).
//   config {id, includeMic} attach or detach your mic mid-call
//   stop {id}               stop the recorder of id; 'stopped' {id} follows its last chunk.
//                           For an id with no recorder, 'stopped' is posted straight away.
//   mic {on}                mute gate for your mic. Starts closed; only an explicit on opens it.
//   status                  -> status {recording, id, paused, state, remote, mic, peers, sources, micOn, includeMic, micGain,
//                                     taps, tapped, covered}
// Closed peer connections and ended tracks are dropped every few seconds and before each start.
//
// Page scripts must not reach the recording: the recorder, the AudioContext, its nodes and
// params, the blobs and buffers never pass through anything a page script can patch. Every
// built-in used here is captured when this file loads (before any page script exists) and only
// those captured functions are called, with Reflect.apply. That covers prototype methods and
// accessors (MediaRecorder, WebAudio, MediaStream/Track, RTCPeerConnection, Blob/FileReader),
// Map/Set methods (their entries are our tracks and nodes), timers and event listening.
// No array iteration, spread or promise chaining touches our objects (those consult
// patchable built-ins). Events are acted on only when the browser fired them (isTrusted,
// an unforgeable own property), so dispatchEvent() from page code changes nothing.
// Channel messages are handled from a microtask once the listener has returned, never inside it
// (window.event; see src/content/bridge.js, "No work in the listener").
// What a page script can still do: feed its own media into the call (e.g. a WebRTC connection
// of its own whose remote audio we record like any other), or stop its own tracks.
;(function () {
  "use strict"
  if (window.__callscribeAudioHook) return
  Object.defineProperty(window, "__callscribeAudioHook", { value: true })

  const HANDSHAKE = "__callscribe_bridge"
  const READY = "__callscribe_bridge_ready" // see src/content/bridge.js, "Order"
  const NativeEvent = Event
  const TO_PAGE = "__callscribe_to_page"
  const TO_EXT = "__callscribe_to_ext"
  const CHUNK_MS = 5000

  // --- natives, captured before any page script can patch them
  const apply = Reflect.apply
  const construct = Reflect.construct
  const getOwn = Object.getOwnPropertyDescriptor
  const getProto = Object.getPrototypeOf
  const call = (fn, self, ...args) => apply(fn, self, args)
  // A prototype member (method, getter or setter), looked up along the chain now, at load.
  function member(C, key, kind) {
    for (let o = C && C.prototype; o; o = getProto(o)) {
      const d = getOwn(o, key)
      if (d) return kind === "get" ? d.get : kind === "set" ? d.set : d.value
    }
  }
  const addListener = EventTarget.prototype.addEventListener
  const removeListener = EventTarget.prototype.removeEventListener
  const dispatch = EventTarget.prototype.dispatchEvent
  const listen = (target, type, fn, capture) => call(addListener, target, type, fn, capture === true)
  const unlisten = (target, type, fn, capture) => call(removeListener, target, type, fn, capture === true)
  // isTrusted is an unforgeable own property of every Event: false for dispatchEvent() from script.
  // No global function (Boolean, String, Error...) is looked up after load: the page can replace
  // them, and one called from a listener on our recorder or reader would see it as
  // window.event.target (see src/content/bridge.js, "No work in the listener").
  const trusted = (ev) => ev !== null && typeof ev === "object" && ev.isTrusted === true
  const relatedTargetOf = member(MouseEvent, "relatedTarget", "get")
  const detailOf = member(CustomEvent, "detail", "get")
  const hasOwn = Object.prototype.hasOwnProperty
  const NativeCustomEvent = CustomEvent
  const own = (m, k) => (apply(hasOwn, m, [k]) ? m[k] : undefined)
  const scriptsOf = member(Document, "scripts", "get")
  const setTimer = window.setTimeout
  const setRepeat = window.setInterval
  const later = (fn, ms) => call(setTimer, window, fn, ms)
  // Runs fn once the current listener has returned (see src/content/bridge.js, "No work in the listener").
  const queueTask = window.queueMicrotask
  const soon = queueTask ? (fn) => call(queueTask, window, fn) : (fn) => later(fn, 0)
  const noop = () => {}
  const NativeError = Error
  // An error's name or message, read without running page code: the captured DOMException
  // accessors, else data properties only (getters are never called).
  const domError = { __proto__: null, name: member(window.DOMException, "name", "get"), message: member(window.DOMException, "message", "get") }
  function errText(e, key) {
    try {
      if (domError[key]) {
        try {
          const v = call(domError[key], e)
          if (typeof v === "string") return v
        } catch {}
      }
      for (let o = e; o !== null && (typeof o === "object" || typeof o === "function"); o = getProto(o)) {
        const d = getOwn(o, key)
        if (d) return apply(hasOwn, d, ["value"]) && typeof d.value === "string" ? d.value : ""
      }
    } catch {}
    return typeof e === "string" ? e : ""
  }
  const promiseThen = Promise.prototype.then
  const settle = (p) => { try { call(promiseThen, p, noop, noop) } catch {} }
  const map = {
    get: Map.prototype.get, set: Map.prototype.set, has: Map.prototype.has, delete: Map.prototype.delete,
    forEach: Map.prototype.forEach, clear: Map.prototype.clear, size: member(Map, "size", "get"),
  }
  const set = { add: Set.prototype.add, has: Set.prototype.has, delete: Set.prototype.delete, forEach: Set.prototype.forEach, size: member(Set, "size", "get") }
  set.clear = Set.prototype.clear
  const weak = { get: WeakMap.prototype.get, set: WeakMap.prototype.set, has: WeakMap.prototype.has, delete: WeakMap.prototype.delete }
  const weakSet = { add: WeakSet.prototype.add, has: WeakSet.prototype.has }
  const NativeMap = Map
  const NativeSet = Set
  const NativeWeakMap = WeakMap
  const NativeWeakSet = WeakSet

  // Recording
  const NativeMediaRecorder = window.MediaRecorder
  const isTypeSupported = NativeMediaRecorder && NativeMediaRecorder.isTypeSupported
  const R = {
    start: member(NativeMediaRecorder, "start"), stop: member(NativeMediaRecorder, "stop"),
    state: member(NativeMediaRecorder, "state", "get"),
  }
  const blobDataOf = member(window.BlobEvent, "data", "get")
  const blobSize = member(Blob, "size", "get")
  const NativeFileReader = window.FileReader
  const readAsArrayBuffer = member(NativeFileReader, "readAsArrayBuffer")
  const readerResult = member(NativeFileReader, "result", "get")
  // Web Audio
  const NativeAudioContext = window.AudioContext
  const A = {
    source: member(NativeAudioContext, "createMediaStreamSource"), dest: member(NativeAudioContext, "createMediaStreamDestination"),
    constant: member(NativeAudioContext, "createConstantSource"), gain: member(NativeAudioContext, "createGain"),
    resume: member(NativeAudioContext, "resume"), close: member(NativeAudioContext, "close"),
    time: member(NativeAudioContext, "currentTime", "get"), state: member(NativeAudioContext, "state", "get"),
    connect: member(window.AudioNode, "connect"), disconnect: member(window.AudioNode, "disconnect"),
    offset: member(window.ConstantSourceNode, "offset", "get"), startSource: member(window.ConstantSourceNode, "start"),
    gainParam: member(window.GainNode, "gain", "get"), stream: member(window.MediaStreamAudioDestinationNode, "stream", "get"),
    setValue: member(window.AudioParam, "value", "set"), setValueAtTime: member(window.AudioParam, "setValueAtTime"),
    setTargetAtTime: member(window.AudioParam, "setTargetAtTime"), cancel: member(window.AudioParam, "cancelScheduledValues"),
  }
  // Media streams and WebRTC (the app's objects: read through captured accessors so a patched
  // getter can't lie to us about them)
  const NativeMediaStream = window.MediaStream
  const streamAddTrack = member(NativeMediaStream, "addTrack")
  const streamAudioTracks = member(NativeMediaStream, "getAudioTracks")
  const trackKind = member(window.MediaStreamTrack, "kind", "get")
  const trackState = member(window.MediaStreamTrack, "readyState", "get")
  const NativePC = window.RTCPeerConnection
  const pcConnState = member(NativePC, "connectionState", "get")
  const pcSigState = member(NativePC, "signalingState", "get")
  const pcReceivers = member(NativePC, "getReceivers")
  const receiverTrack = member(window.RTCRtpReceiver, "track", "get")
  const trackEventTrack = member(window.RTCTrackEvent, "track", "get")
  // The page's own Web Audio graph (for the speaker tap below)
  const NativeAudioNode = window.AudioNode
  const nodeContext = member(NativeAudioNode, "context", "get")
  const SpeakersProto = window.AudioDestinationNode && window.AudioDestinationNode.prototype
  const AudioNodeProto = NativeAudioNode && NativeAudioNode.prototype
  const pageSource = member(NativeAudioContext, "createMediaStreamSource")
  const pageTrackSource = member(NativeAudioContext, "createMediaStreamTrackSource")
  const trackClone = member(window.MediaStreamTrack, "clone")
  // Everything the recorder needs. If any of it is missing, starting reports an error instead.
  const canRecord = !!(NativeMediaRecorder && isTypeSupported && R.start && R.stop && R.state &&
    blobDataOf && blobSize && NativeFileReader && readAsArrayBuffer && readerResult && NativeAudioContext &&
    A.source && A.dest && A.constant && A.gain && A.resume && A.close && A.time && A.state && A.connect && A.disconnect &&
    A.offset && A.startSource && A.gainParam && A.stream && A.setValue && A.setValueAtTime && A.setTargetAtTime && A.cancel &&
    NativeMediaStream && streamAddTrack && trackKind && trackState)

  // --- private channel (see src/content/bridge.js)
  let port = null
  const post = (msg) => {
    if (port) apply(dispatch, port, [new NativeCustomEvent(TO_EXT, { __proto__: null, detail: msg })])
  }
  function onHandshake(ev) {
    unlisten(window, HANDSHAKE, onHandshake, true)
    const node = apply(relatedTargetOf, ev, [])
    // Fail closed: the genuine handshake comes at document_start, before the page has any
    // <script>. One arriving later could only come from page code.
    // The HTMLCollection's .length is read without a captured getter, and window.event is the
    // handshake here. That is safe: no page script can exist while a genuine handshake is
    // answered (bridge.js answers only while the document is bare), and one that did exist
    // could read the node from the handshake's relatedTarget anyway. Don't copy this elsewhere.
    if (port || !node || apply(scriptsOf, document, []).length) return
    port = node
    listen(port, TO_PAGE, (e) => {
      const m = apply(detailOf, e, [])
      if (m && typeof m === "object") soon(() => handle(m))
    })
  }
  listen(window, HANDSHAKE, onHandshake, true)
  // The bridge may have run before us (Chrome doesn't keep order between worlds): ask it again.
  try { call(dispatch, window, new NativeEvent(READY)) } catch {}

  const remote = new NativeMap() // track -> its "ended" listener
  const mic = new NativeMap()
  const peers = new NativeSet()
  let covered = new NativeSet() // remote tracks heard through the speaker tap (see below)
  // The recording graph: remote sources -> mix; mic sources -> micGain (the mute gate) -> mix;
  // mix (muted while audio is off) and a silent keep-alive -> dest -> recorder.
  let rec = null // { id, ctx, dest, mix, mixParam, micGain, micLevel, recorder, sources: Map<track, node>, includeMic, seq, mime, paused, unkick, queue... }
  let micOn = false // follows the call app's own mute button; closed until the content script says unmuted

  const kindOf = (t) => { try { return call(trackKind, t) } catch { return "" } }
  const stateOf = (t) => { try { return call(trackState, t) } catch { return "ended" } }

  function attach(track) {
    if (!rec || call(map.has, rec.sources, track) || stateOf(track) === "ended") return
    if (call(set.has, covered, track)) return // the page plays it through the speaker tap already
    const isMic = call(map.has, mic, track)
    if (isMic && !rec.includeMic) return
    try {
      const stream = new NativeMediaStream()
      call(streamAddTrack, stream, track)
      const node = call(A.source, rec.ctx, stream)
      call(A.connect, node, isMic ? rec.micGain : rec.mix)
      call(map.set, rec.sources, track, node)
    } catch (e) {
      post({ type: "log", id: rec.id, message: "attach failed: " + errText(e, "name") })
    }
  }

  function detach(track) {
    const node = rec && call(map.get, rec.sources, track)
    if (node) {
      try { call(A.disconnect, node) } catch {}
      call(map.delete, rec.sources, track)
    }
  }

  function forget(track, from) {
    const onEnded = call(map.get, from, track)
    if (!onEnded) return
    call(map.delete, from, track)
    try { unlisten(track, "ended", onEnded) } catch {}
    detach(track)
  }

  function addTrack(track, to) {
    if (!track || kindOf(track) !== "audio" || call(map.has, to, track) || stateOf(track) === "ended") return
    const onEnded = (ev) => { if (trusted(ev)) forget(track, to) }
    call(map.set, to, track, onEnded)
    try { listen(track, "ended", onEnded) } catch {}
    attach(track)
  }

  // A local pc.close() or track.stop() fires no event: drop them by their state.
  function prune() {
    call(set.forEach, peers, (pc) => {
      let closed = true
      try { closed = call(pcConnState, pc) === "closed" || call(pcSigState, pc) === "closed" } catch {}
      if (closed) call(set.delete, peers, pc)
    })
    call(map.forEach, remote, (_, track) => { if (stateOf(track) === "ended") forget(track, remote) })
    call(map.forEach, mic, (_, track) => { if (stateOf(track) === "ended") forget(track, mic) })
    // Speaker taps of page AudioContexts that were closed.
    call(map.forEach, taps, (tap, ctx) => {
      let closed = true
      try { closed = call(A.state, ctx) === "closed" } catch {}
      if (closed) {
        call(map.delete, taps, ctx)
        forget(tap.track, remote)
      }
    })
  }

  // --- capture remote tracks from every peer connection the app creates
  if (NativePC) {
    const watch = (pc) => {
      call(set.add, peers, pc)
      listen(pc, "track", (ev) => {
        if (!trusted(ev) || !trackEventTrack) return
        const t = call(trackEventTrack, ev)
        try { call(weakSet.add, remoteEver, t) } catch {}
        addTrack(t, remote)
      })
      listen(pc, "connectionstatechange", (ev) => {
        if (trusted(ev) && call(pcConnState, pc) === "closed") call(set.delete, peers, pc)
      })
    }
    const Wrapped = new Proxy(NativePC, {
      __proto__: null, // no traps inherited from a patched Object.prototype
      construct(target, args, newTarget) {
        const pc = construct(target, args, newTarget)
        try { watch(pc) } catch {}
        return pc
      },
    })
    window.RTCPeerConnection = Wrapped
    if (window.webkitRTCPeerConnection) window.webkitRTCPeerConnection = Wrapped
  }

  // --- capture the microphone the app opens
  const md = navigator.mediaDevices
  const nativeGUM = md && md.getUserMedia
  if (nativeGUM) {
    const onStream = (stream) => {
      try {
        const tracks = call(streamAudioTracks, stream)
        for (let i = 0; i < tracks.length; i++) { call(weakSet.add, micEver, tracks[i]); addTrack(tracks[i], mic) }
      } catch {}
      return stream
    }
    md.getUserMedia = function (constraints) {
      const p = call(nativeGUM, md, constraints)
      try { settle(call(promiseThen, p, onStream)) } catch {}
      return p
    }
  }

  // --- speaker tap: record what the page plays through Web Audio
  // Google Meet no longer plays the WebRTC receiver tracks: it takes their encoded frames
  // (createEncodedStreams), decodes them itself and plays the result through Web Audio, so the
  // receiver tracks above carry silence. What reaches the speakers is the call as the user
  // hears it, so a node the page connects to an AudioContext's destination is also connected
  // (natively) to a MediaStreamAudioDestinationNode of ours in that context, whose track is
  // recorded like a remote track.
  // - Fail closed for the mic gate: a speaker chain is tapped only when every media input
  //   upstream of it is known to be safe: a remote call track (or a clone of one), or a track of
  //   a page MediaStreamAudioDestinationNode whose own inputs are safe. Anything else (the mic or
  //   a clone of it, screen or tab capture, a media element, a track we never saw made) blocks
  //   the tap, and so does an AudioContext where an unsafe chain drives any AudioParam (a mic can
  //   modulate a gain into a copy of itself). Synthetic sources (oscillators, buffers, worklets)
  //   carry whatever the page computes; a page can add such audio to a call through WebRTC too.
  // - No doubling: a remote track the page itself plays into a tapped chain is "covered" and
  //   not recorded directly as well.
  // Edges are kept per (output, input) so every disconnect() overload is mirrored exactly. The
  // page's connect/disconnect, its MediaStream source factories and constructors, and
  // track/stream clone() are wrapped (page-facing; our own graph work only calls the natives).
  const AudioParamProto = window.AudioParam && window.AudioParam.prototype
  const protoOf = (C) => (C && C.prototype) || null
  const MSSourceProto = protoOf(window.MediaStreamAudioSourceNode)
  const MSTSourceProto = protoOf(window.MediaStreamTrackAudioSourceNode)
  const ElementSourceProto = protoOf(window.MediaElementAudioSourceNode)
  const PageDestProto = protoOf(window.MediaStreamAudioDestinationNode)
  const streamClone = member(NativeMediaStream, "clone")
  const speakers = new NativeMap() // page node -> its AudioContext (some output reaches that context's destination)
  const tapped = new NativeMap() // page node -> { tap, outs: Set of outputs connected to the tap }
  const taps = new NativeMap() // page AudioContext -> { dest, track }
  const paramFeeders = new NativeMap() // page node -> its AudioContext (some output drives an AudioParam)
  const outs = new NativeWeakMap() // page node -> Map(target node/param -> Set of edge keys (output, input))
  const ups = new NativeWeakMap() // page node -> Set of page nodes connected into it
  const srcTracks = new NativeWeakMap() // page MediaStream source node -> array of the tracks it may play
  const cloneOf = new NativeWeakMap() // track clone -> original
  const fromPageDest = new NativeWeakMap() // track of a page MediaStreamAudioDestinationNode -> that node
  const micEver = new NativeWeakSet() // every mic track the page opened (kept after it ends: clones outlive it)
  const remoteEver = new NativeWeakSet() // every receiver track
  const protoChain = (o, P) => { try { for (let x = o; x; x = getProto(x)) if (x === P) return true } catch {} return false }
  const isObj = (d) => d !== null && typeof d === "object"
  const isSpeakers = (d) => !!SpeakersProto && isObj(d) && protoChain(d, SpeakersProto)
  const isNode = (d) => !!AudioNodeProto && isObj(d) && protoChain(d, AudioNodeProto)
  const isParam = (d) => !!AudioParamProto && isObj(d) && protoChain(d, AudioParamProto)
  const rootTrack = (t) => { for (let i = 0; i < 50 && call(weak.has, cloneOf, t); i++) t = call(weak.get, cloneOf, t); return t }
  // WebIDL unsigned long (what the browser makes of an output/input index).
  const u32 = (v) => { const n = +v; return n === n && n !== Infinity && n !== -Infinity ? (n - (n % 1)) >>> 0 : 0 }
  // An edge key: output and input in one number (input -1 for an AudioParam).
  const edgeKey = (o, i) => o * 4096 + (i + 1)
  const keyOut = (k) => (k - (k % 4096)) / 4096
  const keyIn = (k) => (k % 4096) - 1
  const ctxOf = (n) => { try { return call(nodeContext, n) } catch { return null } }

  function tapFor(ctx) {
    let tap = call(map.get, taps, ctx)
    if (tap) return tap
    if (!A.dest || !A.stream || !streamAudioTracks) return null
    try {
      const dest = call(A.dest, ctx)
      const track = call(streamAudioTracks, call(A.stream, dest))[0]
      if (!track) return null
      tap = { __proto__: null, dest, track }
      call(map.set, taps, ctx, tap)
      addTrack(track, remote)
      return tap
    } catch {
      return null
    }
  }

  // A page MediaStreamAudioDestinationNode: remember its tracks, so a source playing one of them
  // is judged by what feeds that node.
  function notePageDest(node) {
    if (!PageDestProto || !protoChain(node, PageDestProto)) return
    try {
      const ts = call(streamAudioTracks, call(A.stream, node))
      for (let i = 0; i < ts.length; i++) call(weak.set, fromPageDest, ts[i], node)
    } catch {}
  }

  // Is everything that feeds `node` known to be safe to record? Also collects the remote tracks
  // it plays. Fails closed on anything unknown, and when the graph is too big to walk.
  function upstream(node, poisoned) {
    const seen = new NativeSet()
    const todo = new NativeMap() // used as a stack: index -> node
    let top = 0
    call(map.set, todo, top++, node)
    const remotes = new NativeSet()
    const bad = { __proto__: null, ok: false, remotes }
    const track = (t) => {
      const r = rootTrack(t)
      if (call(weakSet.has, micEver, r) || call(weakSet.has, micEver, t)) return false
      if (call(weakSet.has, remoteEver, r)) { call(set.add, remotes, r); return true }
      const d = call(weak.get, fromPageDest, r)
      if (d) { call(map.set, todo, top++, d); return true }
      return false
    }
    while (top > 0) {
      if (call(set.size, seen) >= 5000) return bad
      const n = call(map.get, todo, --top)
      call(map.delete, todo, top)
      if (call(set.has, seen, n)) continue
      call(set.add, seen, n)
      if (poisoned && call(set.has, poisoned, ctxOf(n))) return bad
      const ts = call(weak.get, srcTracks, n)
      if (ts) {
        for (let i = 0; i < ts.length; i++) if (!track(ts[i])) return bad
      } else if ((ElementSourceProto && protoChain(n, ElementSourceProto)) ||
        (MSSourceProto && protoChain(n, MSSourceProto)) || (MSTSourceProto && protoChain(n, MSTSourceProto))) {
        return bad // a media source whose input we never saw
      }
      const u = call(weak.get, ups, n)
      if (u) call(set.forEach, u, (x) => { if (!call(set.has, seen, x)) call(map.set, todo, top++, x) })
    }
    return { __proto__: null, ok: true, remotes }
  }

  // Outputs of `node` that reach a destination (speakers).
  function speakerOutputs(node) {
    const res = new NativeSet()
    const m = call(weak.get, outs, node)
    if (m) call(map.forEach, m, (keys, target) => {
      if (isSpeakers(target)) call(set.forEach, keys, (k) => call(set.add, res, keyOut(k)))
    })
    return res
  }

  function untap(node, keep) {
    const t = call(map.get, tapped, node)
    if (!t) return
    call(set.forEach, t.outs, (o) => {
      if (keep && call(set.has, keep, o)) return
      try { call(A.disconnect, node, t.tap.dest, o) } catch {}
      call(set.delete, t.outs, o)
    })
    if (!call(set.size, t.outs)) call(map.delete, tapped, node)
  }

  function reconcile() {
    // AudioContexts where an unsafe chain drives an AudioParam: nothing in them is tapped.
    const poisoned = new NativeSet()
    for (let round = 0, changed = true; changed && round < 100; round++) {
      changed = false
      call(map.forEach, paramFeeders, (ctx, n) => {
        if (!call(set.has, poisoned, ctx) && !upstream(n, poisoned).ok) { call(set.add, poisoned, ctx); changed = true }
      })
    }
    const nowCovered = new NativeSet()
    call(map.forEach, speakers, (ctx, node) => {
      let closed = false
      try { closed = call(A.state, ctx) === "closed" } catch {}
      if (closed) {
        call(map.delete, speakers, node)
        untap(node)
        return
      }
      const up = upstream(node, poisoned)
      if (!up.ok) return untap(node)
      const want = speakerOutputs(node)
      untap(node, want)
      const tap = tapFor(ctx)
      if (!tap) return
      let t = call(map.get, tapped, node)
      call(set.forEach, want, (o) => {
        if (t && call(set.has, t.outs, o)) return
        try {
          call(A.connect, node, tap.dest, o)
          if (!t) { t = { __proto__: null, tap, outs: new NativeSet() }; call(map.set, tapped, node, t) }
          call(set.add, t.outs, o)
        } catch {}
      })
      call(set.forEach, up.remotes, (x) => call(set.add, nowCovered, x))
    })
    call(map.forEach, tapped, (_, node) => { if (!call(map.has, speakers, node)) untap(node) })
    covered = nowCovered
    if (rec) call(map.forEach, remote, (_, t) => { if (call(set.has, covered, t)) detach(t); else attach(t) })
  }
  // Fail closed: if the check itself breaks, nothing stays tapped.
  const settleGraph = () => {
    try { reconcile() } catch { try { call(map.forEach, tapped, (_, node) => untap(node)) } catch {} }
  }

  // Mirror of the page's connections, by node -> target -> (output, input) (input -1 for params).
  function refresh(from) {
    const m = call(weak.get, outs, from)
    let toSpeakers = null
    let toParams = false
    if (m) call(map.forEach, m, (_, target) => {
      if (isSpeakers(target)) toSpeakers = target
      else if (isParam(target)) toParams = true
    })
    if (toSpeakers) { if (!call(map.has, speakers, from)) call(map.set, speakers, from, ctxOf(toSpeakers)) }
    else call(map.delete, speakers, from)
    if (toParams) call(map.set, paramFeeders, from, ctxOf(from))
    else call(map.delete, paramFeeders, from)
  }
  function addEdge(from, target, key) {
    let m = call(weak.get, outs, from)
    if (!m) { m = new NativeMap(); call(weak.set, outs, from, m) }
    let keys = call(map.get, m, target)
    if (!keys) { keys = new NativeSet(); call(map.set, m, target, keys) }
    if (call(set.has, keys, key)) return false
    call(set.add, keys, key)
    if (isNode(target) && !isSpeakers(target)) {
      let u = call(weak.get, ups, target)
      if (!u) { u = new NativeSet(); call(weak.set, ups, target, u) }
      call(set.add, u, from)
    }
    refresh(from)
    return true
  }
  // Drop the edges of `from` that `match(target, output, input)` selects.
  function dropEdges(from, match) {
    const m = call(weak.get, outs, from)
    if (!m) return
    call(map.forEach, m, (keys, target) => {
      call(set.forEach, keys, (k) => {
        if (match(target, keyOut(k), keyIn(k))) call(set.delete, keys, k)
      })
      if (!call(set.size, keys)) {
        call(map.delete, m, target)
        const u = isNode(target) && call(weak.get, ups, target)
        if (u) call(set.delete, u, from)
      }
    })
    refresh(from)
  }

  if (AudioNodeProto && A.connect && A.disconnect && nodeContext && SpeakersProto) {
    const nativeConnect = A.connect
    const nativeDisconnect = A.disconnect
    const wrappedConnect = function connect(destination) {
      let undo = null
      try {
        const from = this
        const o = arguments.length > 1 ? u32(arguments[1]) : 0
        let key = null
        if (isParam(destination)) key = edgeKey(o, -1)
        else if (isNode(destination) && isNode(from)) key = edgeKey(o, arguments.length > 2 ? u32(arguments[2]) : 0)
        if (key !== null && isNode(from) && addEdge(from, destination, key)) {
          if (isNode(destination)) notePageDest(destination)
          undo = () => dropEdges(from, (t, oo, ii) => t === destination && edgeKey(oo, ii) === key)
          // Before the real connect, so a chain that becomes unsafe is cut from the tap first.
          settleGraph()
        }
      } catch {}
      try {
        return apply(nativeConnect, this, arguments)
      } catch (e) {
        if (undo) { try { undo() } catch {} settleGraph() }
        throw e
      }
    }
    const wrappedDisconnect = function disconnect() {
      const r = apply(nativeDisconnect, this, arguments)
      try {
        const from = this
        const n = arguments.length
        const a0 = arguments[0]
        const t = call(map.get, tapped, from)
        if (n === 0 || (typeof a0 !== "object" && typeof a0 !== "function")) {
          // disconnect() / disconnect(output): our tap edges on those outputs went natively too.
          const o = n === 0 ? -1 : u32(a0)
          dropEdges(from, (_, oo) => o < 0 || oo === o)
          if (t) {
            if (o < 0) call(set.clear, t.outs)
            else call(set.delete, t.outs, o)
            if (!call(set.size, t.outs)) call(map.delete, tapped, from)
          }
        } else {
          const o = n > 1 ? u32(arguments[1]) : -1
          const i = n > 2 ? u32(arguments[2]) : -1
          dropEdges(from, (target, oo, ii) => target === a0 && (o < 0 || oo === o) && (i < 0 || ii === i))
        }
        settleGraph()
      } catch {}
      return r
    }
    try {
      Object.defineProperty(AudioNodeProto, "connect", { __proto__: null, value: wrappedConnect, writable: true, configurable: true, enumerable: true })
      Object.defineProperty(AudioNodeProto, "disconnect", { __proto__: null, value: wrappedDisconnect, writable: true, configurable: true, enumerable: true })
    } catch {}

    const audioTracksOf = (stream) => { try { return call(streamAudioTracks, stream) } catch { return [] } }
    const noteSource = (node, tracks) => { try { call(weak.set, srcTracks, node, tracks) } catch {} }
    const ACProto = NativeAudioContext.prototype
    const BaseProto = getProto(ACProto)
    const factoryHome = (name) => (ACProto && Object.prototype.hasOwnProperty.call(ACProto, name) ? ACProto : BaseProto)
    const wrapFactory = (name, native, tracksOf) => {
      if (!native) return
      try {
        Object.defineProperty(factoryHome(name), name, { __proto__: null, writable: true, configurable: true, enumerable: true, value: { [name](arg) {
          const node = apply(native, this, arguments)
          noteSource(node, tracksOf(arg))
          return node
        } }[name] })
      } catch {}
    }
    wrapFactory("createMediaStreamSource", pageSource, audioTracksOf)
    wrapFactory("createMediaStreamTrackSource", pageTrackSource, (t) => [t])
    // The constructors: the options are read once, here, and handed on as a fresh object, so a
    // getter can't show us one stream and the browser another.
    const wrapCtor = (name, field, tracksOf) => {
      const Native = window[name]
      if (typeof Native !== "function") return
      window[name] = new Proxy(Native, {
        __proto__: null,
        construct(target, args, newTarget) {
          const ctx = args[0]
          const opt = args[1]
          const v = isObj(opt) ? opt[field] : undefined
          const node = construct(target, [ctx, { __proto__: null, [field]: v }], newTarget)
          noteSource(node, tracksOf(v))
          return node
        },
      })
    }
    wrapCtor("MediaStreamAudioSourceNode", "mediaStream", audioTracksOf)
    wrapCtor("MediaStreamTrackAudioSourceNode", "mediaStreamTrack", (t) => [t])
    if (trackClone) {
      try {
        Object.defineProperty(window.MediaStreamTrack.prototype, "clone", { __proto__: null, writable: true, configurable: true, enumerable: true, value: function clone() {
          const c = apply(trackClone, this, arguments)
          try { call(weak.set, cloneOf, c, this) } catch {}
          return c
        } })
      } catch {}
    }
    if (streamClone) {
      try {
        Object.defineProperty(NativeMediaStream.prototype, "clone", { __proto__: null, writable: true, configurable: true, enumerable: true, value: function clone() {
          const c = apply(streamClone, this, arguments)
          try {
            // The browser clones the tracks in order; pair them up (a mismatch stays unknown).
            const a = call(streamAudioTracks, this)
            const b = call(streamAudioTracks, c)
            if (a.length === b.length) for (let i = 0; i < a.length; i++) call(weak.set, cloneOf, b[i], a[i])
          } catch {}
          return c
        } })
      } catch {}
    }
  }

  function sweepPeers() {
    if (!pcReceivers || !receiverTrack) return
    call(set.forEach, peers, (pc) => {
      try {
        const rs = call(pcReceivers, pc)
        for (let i = 0; i < rs.length; i++) {
          const t = call(receiverTrack, rs[i])
          if (t && stateOf(t) === "live") { call(weakSet.add, remoteEver, t); addTrack(t, remote) }
        }
      } catch {}
    })
  }

  function attachAll() {
    call(map.forEach, remote, (_, t) => attach(t))
    call(map.forEach, mic, (_, t) => attach(t))
  }

  // Mic gain follows the gate. Closing is immediate; opening ramps in over ~20 ms.
  function setMicLevel() {
    if (!rec) return
    const level = micOn && rec.includeMic ? 1 : 0
    if (rec.micLevel === level) return
    rec.micLevel = level
    const g = rec.micParam
    try {
      const t = call(A.time, rec.ctx)
      call(A.cancel, g, t)
      if (level) call(A.setTargetAtTime, g, 1, t, 0.02)
      else call(A.setValueAtTime, g, 0, t)
    } catch {
      try { call(A.setValue, g, level) } catch {}
    }
  }

  function teardown(state) {
    if (state.unkick) {
      try { state.unkick() } catch {}
      state.unkick = null
    }
    call(map.forEach, state.sources, (n) => { try { call(A.disconnect, n) } catch {} })
    call(map.clear, state.sources)
    if (state.ctx) {
      try { settle(call(A.close, state.ctx)) } catch {}
    }
  }

  // Chunks are read and posted strictly in order, 'stopped' after the last one. A FileReader of
  // our own (captured methods, trusted events only) reads each Blob: no promise chain that a
  // patched Promise.prototype could observe or stall.
  function enqueue(state, item) {
    call(map.set, state.queue, state.tail++, item)
    pump(state)
  }
  function pump(state) {
    while (!state.busy && call(map.has, state.queue, state.head)) {
      const item = call(map.get, state.queue, state.head)
      call(map.delete, state.queue, state.head++)
      if (item.stop) {
        post({ type: "stopped", id: state.id })
        continue
      }
      let reader
      try {
        reader = new NativeFileReader()
      } catch {
        continue
      }
      let done = false
      const finish = (ev, ok) => {
        if (done || !trusted(ev)) return
        done = true
        state.busy = false
        if (ok) {
          let buf = null
          try { buf = call(readerResult, reader) } catch {}
          if (buf) post({ type: "chunk", id: state.id, seq: item.seq, mime: state.mime, buf })
        }
        pump(state)
      }
      listen(reader, "load", (ev) => finish(ev, true))
      listen(reader, "error", (ev) => finish(ev, false))
      listen(reader, "abort", (ev) => finish(ev, false))
      state.busy = true
      try {
        call(readAsArrayBuffer, reader, item.blob)
      } catch {
        state.busy = false
      }
    }
  }

  function start(id, includeMic) {
    if (rec && rec.id === id) return
    if (rec) stop(rec.id)
    prune()
    const state = {
      __proto__: null, id, ctx: null, dest: null, mix: null, mixParam: null, micGain: null, micParam: null, micLevel: -1, recorder: null,
      sources: new NativeMap(), includeMic, seq: 0, mime: "", paused: false, unkick: null,
      queue: new NativeMap(), head: 0, tail: 0, busy: false,
    }
    try {
      if (!canRecord) throw new NativeError("audio recording is not available in this browser")
      const ctx = (state.ctx = new NativeAudioContext({ __proto__: null, sampleRate: 48000 }))
      // Autoplay policy can leave the graph suspended until the user interacts with the page.
      if (call(A.state, ctx) !== "running") {
        const resumed = () => { if (call(A.state, ctx) === "running") unkick() }
        const kick = () => {
          try { call(promiseThen, call(A.resume, ctx), resumed, noop) } catch {}
        }
        const unkick = () => {
          unlisten(document, "pointerdown", kick, true)
          unlisten(document, "keydown", kick, true)
        }
        listen(document, "pointerdown", kick, true)
        listen(document, "keydown", kick, true)
        state.unkick = unkick
        try { settle(call(A.resume, ctx)) } catch {}
      }
      state.dest = call(A.dest, ctx)
      // A silent constant keeps the recording continuous even before anyone speaks.
      const keepAlive = call(A.constant, ctx)
      call(A.setValue, call(A.offset, keepAlive), 0)
      call(A.connect, keepAlive, state.dest)
      call(A.startSource, keepAlive)
      state.micGain = call(A.gain, ctx)
      state.micParam = call(A.gainParam, state.micGain)
      call(A.setValue, state.micParam, 0)
      // Everything recorded goes through the mix; audio off mid-call mutes it (see pause).
      state.mix = call(A.gain, ctx)
      state.mixParam = call(A.gainParam, state.mix)
      call(A.setValue, state.mixParam, 1)
      call(A.connect, state.micGain, state.mix)
      call(A.connect, state.mix, state.dest)
      const mimes = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"]
      for (let i = 0; i < mimes.length && !state.mime; i++) if (call(isTypeSupported, NativeMediaRecorder, mimes[i])) state.mime = mimes[i]
      state.recorder = new NativeMediaRecorder(call(A.stream, state.dest), { __proto__: null, mimeType: state.mime, audioBitsPerSecond: 48000 })
    } catch (e) {
      teardown(state)
      post({ type: "error", id, message: errText(e, "message") || errText(e, "name") || "error" })
      return
    }
    const recorder = state.recorder
    listen(recorder, "dataavailable", (ev) => {
      if (!trusted(ev)) return
      const blob = call(blobDataOf, ev)
      if (!blob || !call(blobSize, blob)) return
      enqueue(state, { __proto__: null, blob, seq: state.seq++, stop: false })
    })
    listen(recorder, "stop", (ev) => {
      if (trusted(ev)) enqueue(state, { __proto__: null, blob: null, seq: -1, stop: true })
    })
    rec = state
    setMicLevel()
    sweepPeers()
    attachAll()
    try {
      call(R.start, recorder, CHUNK_MS)
    } catch (e) {
      rec = null
      teardown(state)
      post({ type: "error", id, message: errText(e, "message") || errText(e, "name") || "error" })
      return
    }
    post({ type: "started", id, mime: state.mime, remote: call(map.size, remote), mic: call(map.size, mic), taps: call(map.size, taps), tapped: call(map.size, tapped), state: call(A.state, state.ctx) })
  }

  function stop(id) {
    if (!rec || rec.id !== id) return post({ type: "stopped", id })
    const r = rec
    rec = null
    if (r.unkick) {
      try { r.unkick() } catch {}
      r.unkick = null
    }
    try {
      if (call(R.state, r.recorder) !== "inactive") call(R.stop, r.recorder)
      else enqueue(r, { __proto__: null, blob: null, seq: -1, stop: true })
    } catch {
      enqueue(r, { __proto__: null, blob: null, seq: -1, stop: true })
    }
    // Let the final dataavailable fire before closing the graph.
    later(() => teardown(r), 1000)
  }

  // Audio off/on mid-call: mute or unmute the mix at once (no ramp: nothing audible may get in
  // after off). The recorder never pauses, so the file keeps the call's timeline. The mic gate
  // (micGain) is separate: unmuting the mix doesn't open a closed mic.
  function pause(id, on) {
    if (!rec || rec.id !== id) return
    try {
      call(A.setValue, rec.mixParam, on ? 0 : 1)
      rec.paused = on
      post({ type: on ? "paused" : "resumed", id })
    } catch (e) {
      post({ type: "log", id, message: "pause/resume failed: " + errText(e, "name") })
    }
  }

  function configure(id, includeMic) {
    if (!rec || rec.id !== id) return
    rec.includeMic = includeMic
    if (includeMic) call(map.forEach, mic, (_, t) => attach(t))
    else call(map.forEach, mic, (_, t) => detach(t))
    setMicLevel()
  }

  function handle(m) {
    const type = own(m, "type")
    const id = own(m, "id")
    if (type === "start") {
      if (typeof id === "string" && id) start(id, own(m, "includeMic") !== false)
    } else if (type === "stop") {
      if (typeof id === "string") stop(id)
    } else if (type === "pause" || type === "resume") {
      pause(id, type === "pause")
    } else if (type === "config") {
      configure(id, own(m, "includeMic") !== false)
    } else if (type === "mic") {
      micOn = own(m, "on") === true
      setMicLevel()
    } else if (type === "status") {
      post({
        type: "status", recording: rec !== null, id: rec ? rec.id : null, paused: rec !== null && rec.paused === true, state: rec ? call(A.state, rec.ctx) : null,
        remote: call(map.size, remote), mic: call(map.size, mic), peers: call(set.size, peers), sources: rec ? call(map.size, rec.sources) : 0,
        micOn, includeMic: rec ? rec.includeMic : null, micGain: rec ? rec.micLevel : null,
        taps: call(map.size, taps), tapped: call(map.size, tapped), covered: call(set.size, covered),
      })
    }
  }

  // Tracks that appear mid-call (new participants, mic switches); drop closed ones.
  call(setRepeat, window, () => {
    prune()
    settleGraph()
    if (rec) {
      sweepPeers()
      attachAll()
    }
  }, 3000)
})()
