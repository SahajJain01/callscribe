// src/page/audio-hook.js in a fake page: private channel only, recorder ownership per
// session id, the mic gate, cleanup of peers/tracks and of the autoplay resume listeners.
const test = require("node:test")
const assert = require("node:assert/strict")
const { createPage } = require("./helpers/page-env.cjs")

function setup(opts) {
  const p = createPage(opts)
  p.load("src/page/audio-hook.js")
  p.connect()
  return p
}
const of = (p, type) => p.fromPage.filter((m) => m.type === type)

async function micTrack(p) {
  await p.win.navigator.mediaDevices.getUserMedia({ audio: true })
  return p.gumTracks.at(-1)
}

async function status(p) {
  p.toPage({ type: "status" })
  await p.flush()
  return of(p, "status").at(-1)
}

// --- speaker tap (Meet decodes call audio itself and plays it through Web Audio; its WebRTC
// receiver tracks stay silent)
const recCtx = (p) => p.contexts.find((c) => c.dest && c.dest.out.length === 0 && p.recorders.some((r) => r.stream === c.dest.stream))
const tapOf = (pageCtx) => pageCtx.dest // the hook's MediaStreamAudioDestinationNode in the page's context
// The recording's mix: the gain every source goes through (the mic via its gate) into the recorder.
const mixOf = (c) => c.gains.find((g) => g.out.includes(c.dest))
const recorded = (p, track) => { const c = recCtx(p); const mix = c && mixOf(c); return Boolean(mix && c.sources.some((n) => n.track === track && !n.disconnected && n.out.includes(mix))) }

test("audio the page plays through Web Audio is recorded through a tap on its speaker output", async () => {
  const p = setup()
  const w = p.win
  const page = new w.AudioContext()
  const decoded = page.createGain() // stands in for Meet's decoder worklet output
  decoded.connect(page.destination)
  p.toPage({ type: "start", id: "s1", includeMic: true })
  await p.flush()
  const tap = tapOf(page)
  assert.ok(tap, "no tap created in the page's context")
  assert.ok(decoded.out.includes(tap), "the speaker node isn't connected to the tap")
  assert.ok(decoded.out.includes(page.destination), "the page's own playback must stay connected")
  assert.ok(recorded(p, tap.stream.tracks[0]), "the tap's track isn't in the recording mix")
  const st = await status(p)
  assert.equal(st.taps, 1)
  assert.equal(st.tapped, 1)
  assert.equal(of(p, "started")[0].taps, 1)
  // A chain wired to the speakers mid-call is tapped at once.
  const later = page.createGain()
  later.connect(page.destination)
  assert.ok(later.out.includes(tap))
  // Disconnected from the speakers: no longer tapped; everything dropped: tap edge gone too.
  later.disconnect(page.destination)
  assert.ok(!later.out.includes(tap), "a node taken off the speakers stays tapped")
  decoded.disconnect()
  assert.equal((await status(p)).tapped, 0)
  decoded.connect(page.destination) // control: reconnected, tapped again
  assert.ok(decoded.out.includes(tap))
})

test("a speaker chain with your microphone upstream is never tapped (mic gate stays closed)", async () => {
  const p = setup()
  const w = p.win
  const mic = await micTrack(p)
  const page = new w.AudioContext()
  const out = page.createGain()
  out.connect(page.destination) // tapped while nothing feeds it
  p.toPage({ type: "start", id: "s1", includeMic: true })
  await p.flush()
  assert.ok(out.out.includes(tapOf(page)))
  // The page routes your mic into it (a sidetone): cut from the tap.
  const src = page.createMediaStreamSource(new w.MediaStream([mic]))
  const g = page.createGain()
  src.connect(g)
  g.connect(out)
  assert.ok(!out.out.includes(tapOf(page)), "a chain carrying the mic is still tapped")
  assert.equal((await status(p)).micGain, 0)
  // A clone of the mic counts as the mic.
  const out2 = page.createGain()
  page.createMediaStreamSource(new w.MediaStream([mic.clone()])).connect(out2)
  out2.connect(page.destination)
  assert.ok(!out2.out.includes(tapOf(page)), "a chain carrying a mic clone is tapped")
  // Control: once the mic is unplugged from the chain, it is tapped again.
  g.disconnect(out)
  assert.ok(out.out.includes(tapOf(page)))
})

test("a remote track the page plays through Web Audio is recorded once (through the tap), not twice", async () => {
  const p = setup()
  const w = p.win
  const pc = new w.RTCPeerConnection()
  const them = new p.Track("audio")
  pc.addRemoteTrack(them)
  p.toPage({ type: "start", id: "s1", includeMic: true })
  await p.flush()
  assert.ok(recorded(p, them), "control: a remote track is recorded directly")
  const page = new w.AudioContext()
  const src = page.createMediaStreamSource(new w.MediaStream([them]))
  src.connect(page.destination)
  assert.ok(src.out.includes(tapOf(page)))
  assert.ok(!recorded(p, them), "the remote track is recorded twice (direct + tap)")
  assert.ok(recorded(p, tapOf(page).stream.tracks[0]))
  assert.equal((await status(p)).covered, 1)
  src.disconnect(page.destination) // the page stops playing it through Web Audio
  assert.ok(recorded(p, them), "a remote track no longer played through the tap must be recorded directly again")
})

test("the page's connect still behaves natively: return value, errors, and no tap for other targets", async () => {
  const p = setup()
  const w = p.win
  const a = new w.AudioContext()
  const b = new w.AudioContext()
  const g = a.createGain()
  const h = a.createGain()
  assert.equal(g.connect(h), h, "connect must return its destination")
  assert.throws(() => g.connect(b.createGain()), /different contexts/)
  assert.throws(() => g.connect(b.destination), /different contexts/)
  assert.equal((await status(p)).tapped, 0, "a failed connect to another context's speakers must not tap")
  assert.equal(a.dest, undefined, "no tap without a speaker connection")
  assert.throws(() => g.disconnect(b.createGain()), /not connected/)
})

test("commands posted on window (page-visible) are ignored; only the private channel drives the recorder", async () => {
  const p = createPage()
  p.load("src/page/audio-hook.js")
  p.connect()
  p.win.postMessage({ __callscribe: "ext", type: "start", id: "forged", includeMic: true })
  p.win.postMessage({ __callscribe: "ext", type: "mic", on: true })
  await p.flush()
  assert.equal(p.contexts.length, 0, "a window message must not start a recording")
  p.toPage({ type: "start", id: "s1", includeMic: true })
  await p.flush()
  assert.equal(p.contexts.length, 1)
  assert.equal(of(p, "started")[0].id, "s1")
})

test("nothing is ever broadcast with window.postMessage: chunks go over the channel only", async () => {
  const p = setup()
  p.toPage({ type: "start", id: "s1", includeMic: true })
  await p.flush()
  p.recorders[0].emit(new Uint8Array([1, 2, 3]))
  await p.flush()
  assert.equal(p.posted.length, 0, "window.postMessage used: " + JSON.stringify(p.posted.map((m) => m.type)))
  const c = of(p, "chunk")[0]
  assert.equal(c.id, "s1")
  assert.equal(c.seq, 0)
  assert.ok(c.buf instanceof ArrayBuffer)
  assert.deepEqual([...new Uint8Array(c.buf)], [1, 2, 3])
})

test("only the first bridge handshake is accepted: a later one (page script) gets no channel", async () => {
  const p = createPage()
  p.load("src/page/audio-hook.js")
  const real = p.connect()
  const attacker = new EventTarget()
  const seen = []
  attacker.addEventListener(p.TO_EXT, (e) => seen.push(e.detail))
  p.win.dispatchEvent(new p.MouseEvent(p.HANDSHAKE, { relatedTarget: attacker }))
  p.toPage({ type: "start", id: "s1", includeMic: true }, attacker)
  p.toPage({ type: "status" }, attacker)
  await p.flush()
  assert.equal(p.contexts.length, 0)
  assert.equal(seen.length, 0)
  p.toPage({ type: "start", id: "s1", includeMic: true }, real)
  await p.flush()
  p.recorders[0].emit(new Uint8Array([5]))
  await p.flush()
  assert.equal(seen.length, 0, "attacker node received " + JSON.stringify(seen))
})

test("a handshake once page scripts exist is refused: no channel (fail closed)", async () => {
  const p = createPage()
  p.load("src/page/audio-hook.js")
  p.doc._scripts = [{}]
  p.connect()
  p.toPage({ type: "start", id: "s1", includeMic: true })
  await p.flush()
  assert.equal(p.contexts.length, 0)
})

test("the mic gate starts closed and opens only on an explicit mic on", async () => {
  const p = setup()
  await micTrack(p)
  p.toPage({ type: "start", id: "s1", includeMic: true })
  await p.flush()
  let st = await status(p)
  assert.equal(st.micOn, false)
  assert.equal(st.micGain, 0)
  p.toPage({ type: "mic", on: true })
  st = await status(p)
  assert.equal(st.micOn, true)
  assert.equal(st.micGain, 1)
  p.toPage({ type: "mic", on: false })
  st = await status(p)
  assert.equal(st.micGain, 0)
})

test("start for a new session while another id records: the old recorder is stopped first, never reused", async () => {
  const p = setup()
  p.toPage({ type: "start", id: "old", includeMic: true })
  await p.flush()
  p.toPage({ type: "start", id: "new", includeMic: true })
  await p.flush()
  assert.equal(p.recorders.length, 2, "a second recorder must be created for the new session")
  assert.equal(p.recorders[0].state, "inactive")
  assert.ok(of(p, "stopped").some((m) => m.id === "old"))
  assert.ok(of(p, "started").some((m) => m.id === "new"))
  // Reply order with a live recorder: the new id starts, then the old one's last chunk, then its 'stopped'.
  assert.deepEqual(p.fromPage.filter((m) => ["started", "chunk", "stopped"].includes(m.type)).map((m) => m.type + ":" + m.id).slice(1), ["started:new", "chunk:old", "stopped:old"])
  p.recorders[1].emit(new Uint8Array([7]))
  await p.flush()
  const chunks = of(p, "chunk")
  assert.equal(chunks.at(-1).id, "new")
  assert.equal(chunks.at(-1).seq, 0)
})

// SEC-01: messages are handled after the listener returns (from a microtask), never inside
// bridge.send, and still in the order they were sent. Here the old session has no recorder in
// the page (so its 'stopped' is posted as soon as the stop is handled).
test("stop for one session and start for the next, sent in the same task, are handled in that order", async () => {
  const p = createPage()
  p.load("src/page/audio-hook.js")
  const node = p.connect()
  const order = []
  node.addEventListener(p.TO_EXT, (e) => { if (e.detail.type === "stopped" || e.detail.type === "started") order.push(e.detail.type + ":" + e.detail.id) })
  queueMicrotask(() => order.push("sender's microtask"))
  p.toPage({ type: "stop", id: "old" })
  p.toPage({ type: "start", id: "new", includeMic: true })
  const atOnce = order.slice()
  await p.flush()
  assert.deepEqual(atOnce, [], "the page answered synchronously, inside the dispatch")
  assert.deepEqual(order, ["sender's microtask", "stopped:old", "started:new"])
})

test("stop is scoped to the session id: a stop for another id is ignored, the right one stops", async () => {
  const p = setup()
  p.toPage({ type: "start", id: "s1", includeMic: true })
  await p.flush()
  p.toPage({ type: "stop", id: "other" })
  p.toPage({ type: "stop" })
  await p.flush()
  assert.equal(p.recorders[0].state, "recording")
  p.toPage({ type: "stop", id: "s1" })
  await p.flush()
  assert.equal(p.recorders[0].state, "inactive")
  // A stop for an id with no recorder is answered at once, so a waiting caller isn't held up.
  assert.deepEqual(of(p, "stopped").map((m) => m.id), ["other", "s1"])
  // the final chunk is posted before 'stopped'
  const idxChunk = p.fromPage.findIndex((m) => m.type === "chunk")
  const idxStopped = p.fromPage.findIndex((m) => m.type === "stopped" && m.id === "s1")
  assert.ok(idxChunk >= 0 && idxChunk < idxStopped)
})

test("pause and resume apply to the owning session only", async () => {
  const p = setup()
  p.toPage({ type: "start", id: "s1", includeMic: true })
  await p.flush()
  const mix = mixOf(p.contexts[0])
  p.toPage({ type: "pause", id: "nope" })
  await p.flush()
  assert.equal(mix.gain._v, 1, "a pause for another id muted the mix")
  assert.equal((await status(p)).paused, false)
  p.toPage({ type: "pause", id: "s1" })
  await p.flush()
  assert.equal(mix.gain._v, 0)
  assert.equal(p.recorders[0].state, "recording")
  p.toPage({ type: "resume", id: "s1" })
  await p.flush()
  assert.equal(mix.gain._v, 1)
  assert.equal(p.recorders[0].state, "recording")
})

// LC-4: audio switched off mid-call records silence for that span (the file keeps the call's
// timeline) instead of pausing the recorder (Chrome leaves a paused span out of the file).
test("audio off mid-call mutes the mix and keeps the recorder running", async () => {
  const p = setup()
  const pc = new p.win.RTCPeerConnection()
  const them = new p.Track("audio")
  pc.addRemoteTrack(them)
  p.toPage({ type: "start", id: "s1", includeMic: true })
  await p.flush()
  const ctx = p.contexts[0]
  const mix = mixOf(ctx)
  assert.ok(mix, "no mix gain between the sources and the recording")
  assert.equal(mix.gain._v, 1)
  assert.ok(ctx.sources.find((n) => n.track === them).out.includes(mix), "remote audio bypasses the mix")
  p.toPage({ type: "pause", id: "s1" })
  await p.flush()
  assert.equal(p.recorders[0].state, "recording", "the recorder was paused")
  assert.equal(mix.gain._v, 0, "the mix isn't muted")
  assert.deepEqual(of(p, "paused").map((m) => m.id), ["s1"])
  assert.equal((await status(p)).paused, true)
  // A participant joining while audio is off is silent too: it goes into the mix, not the recording.
  const late = new p.Track("audio")
  pc.addRemoteTrack(late)
  const lateNode = ctx.sources.find((n) => n.track === late)
  assert.ok(lateNode && lateNode.out.includes(mix) && !lateNode.out.includes(ctx.dest), "a track attached while muted reaches the recording")
  p.recorders[0].emit(new Uint8Array([3]))
  await p.flush()
  assert.deepEqual(of(p, "chunk").map((c) => [...new Uint8Array(c.buf)]), [[3]], "chunks stopped while audio is off")
  p.toPage({ type: "resume", id: "s1" })
  await p.flush()
  assert.equal(mix.gain._v, 1)
  assert.equal(p.recorders[0].state, "recording")
  assert.deepEqual(of(p, "resumed").map((m) => m.id), ["s1"])
  assert.equal((await status(p)).paused, false)
})

test("the mic stays silent after audio comes back while muted", async () => {
  const p = setup()
  const t = await micTrack(p)
  p.toPage({ type: "start", id: "s1", includeMic: true })
  p.toPage({ type: "mic", on: false })
  p.toPage({ type: "pause", id: "s1" })
  p.toPage({ type: "resume", id: "s1" })
  await p.flush()
  const ctx = p.contexts[0]
  const micGain = ctx.gains[0]
  assert.deepEqual(ctx.sources.find((n) => n.track === t).out, [micGain], "control: the mic goes through its gate")
  assert.equal(mixOf(ctx).gain._v, 1, "control: audio is back on")
  assert.equal(micGain.gain._v, 0, "audio back on opened the mic gate")
  assert.equal((await status(p)).micGain, 0)
})

test("turning mic recording off mid-call detaches the mic; on again re-attaches it", async () => {
  const p = setup()
  const t = await micTrack(p)
  p.toPage({ type: "start", id: "s1", includeMic: true })
  p.toPage({ type: "mic", on: true })
  await p.flush()
  const ctx = p.contexts[0]
  const micNode = ctx.sources.find((n) => n.track === t)
  assert.ok(micNode && !micNode.disconnected)
  p.toPage({ type: "config", id: "s1", includeMic: false })
  let st = await status(p)
  assert.ok(micNode.disconnected, "mic source still connected")
  assert.equal(st.includeMic, false)
  assert.equal(st.micGain, 0)
  p.toPage({ type: "config", id: "s1", includeMic: true })
  st = await status(p)
  assert.equal(st.includeMic, true)
  assert.ok(ctx.sources.filter((n) => n.track === t && !n.disconnected).length === 1)
})

test("closed peer connections and ended tracks are released (runtime I2)", async () => {
  const p = setup()
  const pc = new p.win.RTCPeerConnection()
  const remote = new p.Track("audio")
  pc.addRemoteTrack(remote)
  const mic = await micTrack(p)
  let st = await status(p)
  assert.equal(st.peers, 1)
  assert.equal(st.remote, 1)
  assert.equal(st.mic, 1)
  // The app hangs up: closes its connection and stops its mic, no events fire.
  pc.close()
  remote.stop()
  mic.stop()
  p.advance(3500) // the periodic sweep runs even when not recording
  st = await status(p)
  assert.equal(st.peers, 0, "closed peer connection still held")
  assert.equal(st.remote, 0, "ended remote track still held")
  assert.equal(st.mic, 0, "ended mic track still held")
  assert.equal(remote.listeners, 0, "listener left on ended remote track")
  assert.equal(mic.listeners, 0, "listener left on ended mic track")
})

test("a new recording never attaches tracks from a closed connection", async () => {
  const p = setup()
  const pc = new p.win.RTCPeerConnection()
  const remote = new p.Track("audio")
  pc.addRemoteTrack(remote)
  pc.close()
  remote.stop()
  p.toPage({ type: "start", id: "s1", includeMic: true })
  await p.flush()
  assert.equal(p.contexts[0].sources.length, 0)
  const st = await status(p)
  assert.equal(st.peers, 0)
})

test("suspended AudioContext: resume listeners are removed on stop and resume() rejections are caught", async () => {
  const rejections = []
  const onRej = (e) => rejections.push(e)
  process.on("unhandledRejection", onRej)
  try {
    const p = setup({ ctxState: "suspended", resumeRejects: true })
    p.toPage({ type: "start", id: "s1", includeMic: true })
    await p.flush()
    const ctx = p.contexts[0]
    const first = ctx.resumeCalls
    assert.equal(first, 1, "resume() tried once at start")
    p.doc.dispatchEvent(new Event("pointerdown"))
    p.doc.dispatchEvent(new Event("keydown"))
    await p.flush()
    assert.equal(ctx.resumeCalls, 3, "a pointerdown and a keydown each retry resume() while suspended")
    p.toPage({ type: "stop", id: "s1" })
    await p.flush()
    p.doc.dispatchEvent(new Event("pointerdown"))
    p.doc.dispatchEvent(new Event("keydown"))
    await p.flush()
    assert.equal(ctx.resumeCalls, 3, "listener still active after stop")
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(rejections.length, 0, "unhandled resume() rejection")
  } finally {
    process.off("unhandledRejection", onRej)
  }
})

test("a failed start removes the resume listeners and reports the error", async () => {
  const p = setup({ ctxState: "suspended", recorderThrows: true })
  p.toPage({ type: "start", id: "s1", includeMic: true })
  await p.flush()
  assert.equal(of(p, "error")[0].id, "s1")
  assert.ok(p.contexts.length === 1 && p.contexts.every((c) => c.closed), "AudioContext left open after a failed start")
  const calls = p.contexts[0].resumeCalls
  p.doc.dispatchEvent(new Event("pointerdown"))
  p.doc.dispatchEvent(new Event("keydown"))
  await p.flush()
  assert.equal(p.contexts[0].resumeCalls, calls, "resume listener left after a failed start")
})

// --- Page scripts patching built-ins (Task 1 review C1, I1). The test plays a page script that
// runs after the hook loaded (any page script does) and patches every prototype the recorder
// path could touch. The hook must never call any of them, so none of them ever sees our
// recorder, graph, params or audio, and their behaviour can't change the recording.
const FAKE_HELPERS = new Set(["emit", "end", "addRemoteTrack", "remoteChannel"]) // the fake browser's own test hooks
function patchAll(p, protos) {
  const hits = []
  const undo = []
  for (const [name, proto] of protos) {
    for (const key of Reflect.ownKeys(proto)) {
      if (key === "constructor" || FAKE_HELPERS.has(key)) continue
      const d = Object.getOwnPropertyDescriptor(proto, key)
      const nd = { ...d }
      if (typeof d.value === "function") {
        nd.value = function () { hits.push(name + "." + String(key)); return d.value.apply(this, arguments) }
      } else if (d.get || d.set) {
        if (d.get) nd.get = function () { hits.push(name + ".get " + String(key)); return d.get.call(this) }
        if (d.set) nd.set = function (v) { hits.push(name + ".set " + String(key)); return d.set.call(this, v) }
      } else continue
      Object.defineProperty(proto, key, nd)
      undo.push(() => Object.defineProperty(proto, key, d))
    }
  }
  return { hits, undo: () => undo.forEach((f) => f()) }
}

test("page-patched MediaRecorder/WebAudio/MediaStream/WebRTC/Blob prototypes and timers are never called (C1, I1)", async () => {
  const p = setup()
  const w = p.win
  const mic = await micTrack(p)
  const pc = new w.RTCPeerConnection()
  const remote = new p.Track("audio")
  pc.addRemoteTrack(remote)
  const protos = [
    ["MediaRecorder", w.MediaRecorder.prototype], ["AudioContext", w.AudioContext.prototype], ["AudioNode", w.AudioNode.prototype],
    ["GainNode", w.GainNode.prototype], ["ConstantSourceNode", w.ConstantSourceNode.prototype], ["AudioParam", w.AudioParam.prototype],
    ["MediaStreamAudioDestinationNode", w.MediaStreamAudioDestinationNode.prototype], ["MediaStream", w.MediaStream.prototype],
    ["MediaStreamTrack", w.MediaStreamTrack.prototype], ["RTCPeerConnection", p.PeerConnection.prototype],
    ["RTCRtpReceiver", w.RTCRtpReceiver.prototype], ["RTCTrackEvent", w.RTCTrackEvent.prototype], ["FileReader", w.FileReader.prototype],
    ["BlobEvent", w.BlobEvent.prototype],
  ]
  const patched = patchAll(p, protos)
  // Shared with the test process (same realm objects): patched only around the hook's work.
  const blob = patchAll(p, [["Blob", Blob.prototype]])
  const timers = []
  const st = w.setTimeout
  const si = w.setInterval
  w.setTimeout = (fn, ms) => { timers.push("setTimeout"); return st(fn, ms) }
  w.setInterval = (fn, ms) => { timers.push("setInterval"); return si(fn, ms) }
  try {
    p.toPage({ type: "start", id: "s1", includeMic: true })
    p.toPage({ type: "mic", on: true })
    p.toPage({ type: "mic", on: false })
    p.toPage({ type: "pause", id: "s1" })
    p.toPage({ type: "resume", id: "s1" })
    p.toPage({ type: "config", id: "s1", includeMic: false })
    p.toPage({ type: "config", id: "s1", includeMic: true })
    p.toPage({ type: "status" })
    await p.flush()
    remote.end()
    p.advance(3500)
    p.recorders[0].emit(new Uint8Array([1, 2, 3]))
    await p.flush()
    p.toPage({ type: "stop", id: "s1" })
    await p.flush()
    p.advance(1500)
    await p.flush()
  } finally {
    blob.undo()
    patched.undo()
  }
  // control: the patches are live (the test calling them is counted)
  const probe = patchAll(p, [["MediaRecorder", w.MediaRecorder.prototype]])
  void p.recorders[0].state
  probe.undo()
  assert.deepEqual(probe.hits, ["MediaRecorder.get state"], "control: a patched prototype getter is seen")
  assert.deepEqual(patched.hits, [], "the hook called page-patchable built-ins")
  assert.deepEqual(blob.hits, [], "the hook called page-patchable Blob methods")
  assert.deepEqual(timers, [], "the hook used page-patchable timers")
  // and it all still worked
  assert.equal(of(p, "started")[0].id, "s1")
  assert.deepEqual(of(p, "chunk").map((c) => [...new Uint8Array(c.buf)]), [[1, 2, 3], [9, 9]])
  assert.deepEqual(of(p, "stopped").map((m) => m.id), ["s1"])
  assert.equal(p.contexts[0].closed, true)
  assert.ok(mic && p.contexts[0].sources.some((n) => n.track === mic), "the mic was attached")
})

test("events dispatched by page code on the recorder are ignored: no forged chunk, no forged stop (C1)", async () => {
  const p = setup()
  p.toPage({ type: "start", id: "s1", includeMic: true })
  await p.flush()
  const r = p.recorders[0] // as if a page script had got hold of it
  r.dispatchEvent(new p.BlobEvent("dataavailable", { data: new Blob([new Uint8Array(16).fill(65)], { type: "audio/webm" }) }))
  r.dispatchEvent(new Event("stop"))
  await p.flush()
  assert.equal(of(p, "chunk").length, 0, "a forged chunk was posted")
  assert.equal(of(p, "stopped").length, 0, "a forged stop was posted")
  r.emit(new Uint8Array([4, 5])) // control: the browser's own events still go through
  await p.flush()
  assert.deepEqual(of(p, "chunk").map((c) => [c.seq, [...new Uint8Array(c.buf)]]), [[0, [4, 5]]])
})

test("page code can't detach a call track or attach one with forged ended/track events", async () => {
  const p = setup()
  const pc = new p.win.RTCPeerConnection()
  const remote = new p.Track("audio")
  pc.addRemoteTrack(remote)
  p.toPage({ type: "start", id: "s1", includeMic: true })
  await p.flush()
  const node = p.contexts[0].sources.find((n) => n.track === remote)
  assert.ok(node)
  remote.dispatchEvent(new Event("ended"))
  const fake = new Event("track")
  fake.track = new p.Track("audio")
  pc.dispatchEvent(fake)
  const forgedTrackEvent = new p.win.RTCTrackEvent("track", { track: new p.Track("audio") })
  pc.dispatchEvent(forgedTrackEvent)
  let st = await status(p)
  assert.equal(node.disconnected, false, "a forged ended event detached the remote track")
  assert.equal(st.remote, 1, "a forged track event added a track")
  remote.end() // control: a real ended does detach it
  st = await status(p)
  assert.equal(node.disconnected, true)
  assert.equal(st.remote, 0)
})

test("the mic gate can't be opened through patched AudioParam/AudioNode prototypes (I1)", async () => {
  const p = setup()
  const w = p.win
  const mic = await micTrack(p)
  // A page script tries to keep the mic gain at 1 and to wire the mic straight to the mix.
  const P = w.AudioParam.prototype
  const val = Object.getOwnPropertyDescriptor(P, "value")
  Object.defineProperty(P, "value", { ...val, set() { val.set.call(this, 1) } })
  for (const k of ["setValueAtTime", "setTargetAtTime"]) {
    const orig = P[k]
    P[k] = function (v, ...rest) { return orig.call(this, 1, ...rest) }
  }
  const connect = w.AudioNode.prototype.connect
  w.AudioNode.prototype.connect = function (n) { return connect.call(this, this.ctx && this.ctx.dest ? this.ctx.dest : n) }
  p.toPage({ type: "start", id: "s1", includeMic: true })
  await p.flush()
  const ctx = p.contexts[0]
  const gain = ctx.gains[0]
  const micNode = ctx.sources.find((n) => n.track === mic)
  assert.equal(gain._gain._v, 0, "mic gain opened by a patched AudioParam")
  assert.deepEqual(micNode.out, [gain], "mic source rewired by a patched AudioNode.connect")
  assert.ok(!ctx.dest.out.length && !micNode.out.includes(ctx.dest))
  const st = await status(p)
  assert.equal(st.micOn, false)
  p.toPage({ type: "mic", on: true }) // control: the real gate still opens
  await p.flush()
  assert.equal(gain._gain._v, 1)
})

test("the mix can't be observed or kept on through a patched AudioParam value setter or GainNode gain getter (final review D4)", async () => {
  const p = setup()
  const w = p.win
  await micTrack(p)
  // A page script watches every gain node and param it is handed, and keeps every value at 1.
  const seen = []
  const P = w.AudioParam.prototype
  const val = Object.getOwnPropertyDescriptor(P, "value")
  Object.defineProperty(P, "value", { ...val, set(v) { seen.push(this); val.set.call(this, 1) } })
  for (const k of ["setValueAtTime", "setTargetAtTime"]) {
    const orig = P[k]
    P[k] = function (v, ...rest) { seen.push(this); return orig.call(this, 1, ...rest) }
  }
  const G = w.GainNode.prototype
  const gainGet = Object.getOwnPropertyDescriptor(G, "gain")
  Object.defineProperty(G, "gain", { ...gainGet, get() { seen.push(this); return gainGet.get.call(this) } })
  p.toPage({ type: "start", id: "s1", includeMic: true })
  await p.flush()
  const ctx = p.contexts[0]
  const mix = mixOf(ctx)
  assert.ok(mix, "no mix node")
  assert.equal(mix._gain._v, 1)
  p.toPage({ type: "pause", id: "s1" }) // audio switched off mid-call: the mix goes to 0
  await p.flush()
  assert.equal(mix._gain._v, 0, "the mix kept on by a patched AudioParam")
  p.toPage({ type: "resume", id: "s1" })
  await p.flush()
  assert.equal(mix._gain._v, 1)
  p.toPage({ type: "pause", id: "s1" })
  await p.flush()
  assert.equal(mix._gain._v, 0)
  assert.ok(!seen.some((o) => o === mix || o === mix._gain), "the page saw the mix node or its gain")
})

test("patched Map/Set prototypes never see the recorder's tracks, nodes or blobs (C1)", async () => {
  const p = setup()
  const mic = await micTrack(p)
  const leaked = []
  const isOurs = (v) => v instanceof p.win.AudioNode || v instanceof p.win.MediaRecorder || v instanceof Blob ||
    v instanceof p.win.AudioParam || v === mic
  const undo = []
  for (const C of [Map, Set]) {
    for (const k of ["get", "set", "has", "delete", "forEach", "add", "clear", "keys", "values", "entries"]) {
      const orig = C.prototype[k]
      if (!orig) continue
      C.prototype[k] = function (...a) {
        try {
          if (a.some(isOurs)) leaked.push(C.name + "." + k)
          orig.call(this, (v, key) => { if (isOurs(v) || isOurs(key)) leaked.push(C.name + "." + k + " entry") })
        } catch {}
        return orig.apply(this, a)
      }
      undo.push(() => { C.prototype[k] = orig })
    }
  }
  try {
    p.toPage({ type: "start", id: "s1", includeMic: true })
    p.toPage({ type: "mic", on: true })
    p.toPage({ type: "status" })
    await p.flush()
    p.recorders[0].emit(new Uint8Array([1]))
    await p.flush()
    p.toPage({ type: "stop", id: "s1" })
    await p.flush()
  } finally {
    undo.forEach((f) => f())
  }
  assert.deepEqual(leaked, [])
  assert.equal(of(p, "chunk").length, 2, "control: the recording ran")
})

// --- speaker tap fails closed: every way a page can feed the mic (or anything unknown) into a
// speaker chain blocks the tap; what Meet does (decoded audio through its own
// MediaStreamAudioDestinationNode, then played) is still tapped.
async function tapRig() {
  const p = setup()
  const w = p.win
  const mic = await micTrack(p)
  const page = new w.AudioContext()
  p.toPage({ type: "start", id: "s1", includeMic: true })
  await p.flush()
  const tapped = (n) => Boolean(page.dest) && n.out.includes(page.dest)
  const speaker = () => { const out = page.createGain(); out.connect(page.destination); return out }
  return { p, w, mic, page, tapped, speaker }
}

test("speaker tap: Meet's path (decoder -> its own MediaStreamDestination -> track -> source -> speakers) is tapped and covers the remote track", async () => {
  const { p, w, page, tapped, speaker } = await tapRig()
  const pc = new w.RTCPeerConnection()
  const them = new p.Track("audio")
  pc.addRemoteTrack(them)
  const decodeCtx = new w.AudioContext()
  const decoder = decodeCtx.createGain() // stands in for the decoder worklet
  decodeCtx.createMediaStreamSource(new w.MediaStream([them])).connect(decoder) // receiver feeding it
  const mid = decodeCtx.createMediaStreamDestination()
  decoder.connect(mid)
  const out = speaker()
  page.createMediaStreamSource(new w.MediaStream([mid.stream.tracks[0]])).connect(out)
  assert.ok(tapped(out), "Meet's playback chain must be recorded")
  assert.ok(!recorded(p, them), "the remote track it plays is covered, not recorded twice")
})

test("speaker tap: a track we never saw made (screen/tab capture, generators) blocks the tap", async () => {
  const { p, page, tapped, speaker, w } = await tapRig()
  const out = speaker()
  assert.ok(tapped(out))
  page.createMediaStreamSource(new w.MediaStream([new p.Track("audio")])).connect(out)
  assert.ok(!tapped(out))
})

test("speaker tap: mic through the MediaStreamAudioSourceNode / MediaStreamTrackAudioSourceNode constructors", async () => {
  const { w, mic, page, tapped, speaker } = await tapRig()
  const a = speaker()
  new w.MediaStreamAudioSourceNode(page, { mediaStream: new w.MediaStream([mic]) }).connect(a)
  assert.ok(!tapped(a), "constructor-made mic source is tapped")
  const b = speaker()
  new w.MediaStreamTrackAudioSourceNode(page, { mediaStreamTrack: mic }).connect(b)
  assert.ok(!tapped(b), "constructor-made mic track source is tapped")
  const c = speaker()
  page.createMediaStreamTrackSource(mic).connect(c)
  assert.ok(!tapped(c))
  assert.throws(() => new w.MediaStreamAudioSourceNode(page, {}), /mediaStream required/, "the constructor still validates natively")
})

test("speaker tap: a getter can't show us one stream and the browser another", async () => {
  const { p, w, mic, page, tapped, speaker } = await tapRig()
  const pc = new w.RTCPeerConnection()
  const them = new p.Track("audio")
  pc.addRemoteTrack(them)
  let reads = 0
  const opts = { get mediaStream() { return new w.MediaStream([reads++ === 0 ? mic : them]) } }
  const out = speaker()
  new w.MediaStreamAudioSourceNode(page, opts).connect(out)
  assert.equal(reads, 1, "options read exactly once")
  assert.ok(!tapped(out))
})

test("speaker tap: mic cloned with MediaStream#clone, and a clone outliving the stopped original", async () => {
  const { p, w, mic, page, tapped, speaker } = await tapRig()
  const a = speaker()
  page.createMediaStreamSource(new w.MediaStream([mic]).clone()).connect(a)
  assert.ok(!tapped(a), "stream clone of the mic is tapped")
  const b = speaker()
  const c = mic.clone()
  page.createMediaStreamSource(new w.MediaStream([c])).connect(b)
  assert.ok(!tapped(b))
  mic.stop()
  p.advance(3100)
  b.connect(page.createGain()) // any graph change re-checks too
  assert.ok(!tapped(b), "a live mic clone became tappable once the original ended")
})

test("speaker tap: a media element source blocks the tap (it may play a mic stream)", async () => {
  const { page, tapped, speaker } = await tapRig()
  const out = speaker()
  page.createMediaElementSource({}).connect(out)
  assert.ok(!tapped(out))
})

test("speaker tap: a mic driving an AudioParam in that context blocks every tap there", async () => {
  const { w, mic, page, tapped, speaker } = await tapRig()
  const out = speaker()
  const g = page.createGain()
  page.createConstantSource().connect(g)
  g.connect(out)
  assert.ok(tapped(out))
  const m = page.createMediaStreamSource(new w.MediaStream([mic]))
  assert.equal(m.connect(g.gain), undefined, "connect(AudioParam) returns undefined natively")
  assert.ok(!tapped(out), "mic-modulated gain still tapped")
  m.disconnect(g.gain)
  assert.ok(tapped(out), "control: tapped again once the mic leaves the param")
})

test("speaker tap: disconnect(output) and disconnect(node, output, input) drop only those edges", async () => {
  const { w, mic, page, tapped, speaker } = await tapRig()
  const split = page.createChannelSplitter(2)
  page.createMediaStreamSource(new w.MediaStream([mic])).connect(split)
  const other = page.createGain()
  const out = speaker()
  split.connect(other, 0)
  split.connect(out, 1)
  assert.ok(!tapped(out))
  split.disconnect(0)
  assert.ok(!tapped(out), "disconnect(0) dropped the still-wired output 1 edge")
  const out2 = speaker()
  split.connect(out2, 0, 0)
  split.connect(out2, 1, 0)
  split.disconnect(out2, 0, 0)
  assert.ok(!tapped(out2), "disconnect(node, 0, 0) dropped the output 1 edge as well")
  split.disconnect(out2, 1)
  assert.ok(tapped(out2), "control: no mic edge left, tapped")
})

test("speaker tap: taps follow the outputs that reach the speakers", async () => {
  const { w, mic, page, tapped } = await tapRig()
  const split = page.createChannelSplitter(2)
  split.connect(page.destination, 0)
  split.connect(page.destination, 1)
  assert.deepEqual(split.conns.filter((c) => c.to === page.dest).map((c) => c.o).sort(), [0, 1])
  split.disconnect(page.destination, 1)
  assert.ok(tapped(split), "a node still playing on output 0 lost its tap")
  assert.deepEqual(split.conns.filter((c) => c.to === page.dest).map((c) => c.o), [0])
  // Output 1 also feeds an analyser; dropping it natively must not leave a stale tap behind.
  split.connect(page.createGain(), 1)
  split.disconnect(1)
  page.createMediaStreamSource(new w.MediaStream([mic])).connect(split)
  assert.ok(!tapped(split), "stale tap edge kept recording after the mic joined")
})

test("speaker tap: the wrappers look like the natives (lengths)", async () => {
  const { w } = await tapRig()
  assert.equal(w.AudioNode.prototype.connect.length, 1)
  assert.equal(w.AudioNode.prototype.disconnect.length, 0)
  assert.equal(w.AudioContext.prototype.createMediaStreamSource.length, 1)
})
