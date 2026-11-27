// src/page/render-keepalive.js and src/page/meet-channels.js in a fake page: private channel
// only, no page-visible globals, no rAF bookkeeping outside calls. Then all three MAIN-world
// scripts together: no page code runs while window.event points at the private node (SEC-01).
// Page replies come from a microtask, so each test flushes before reading them.
const test = require("node:test")
const assert = require("node:assert/strict")
const vm = require("node:vm")
const { createPage } = require("./helpers/page-env.cjs")

const of = (p, type) => p.fromPage.filter((m) => m.type === type)

function keepalive() {
  const p = createPage()
  const native = p.win.requestAnimationFrame
  p.load("src/page/render-keepalive.js")
  p.connect()
  return { p, native }
}

test("render keepalive: no writable __csRafFallbacks global (security M4)", () => {
  const { p } = keepalive()
  assert.equal("__csRafFallbacks" in p.win, false)
})

test("render keepalive: outside a call rAF goes straight to the native one, nothing is tracked", () => {
  const { p } = keepalive()
  const cb = () => {}
  const id = p.win.requestAnimationFrame(cb)
  assert.equal(p.rafs.get(id), cb, "the page's own callback must be handed to the native rAF unwrapped")
  p.win.cancelAnimationFrame(id)
  assert.equal(p.rafs.size, 0)
  assert.equal(p.timers.size, 0, "no fallback timers outside a call")
})

test("render keepalive: a frame requested in a hidden tab before the call is run once the call starts", async () => {
  const { p } = keepalive()
  p.doc._visibility = "hidden"
  let ran = 0
  p.win.requestAnimationFrame(() => ran++)
  p.advance(1000)
  assert.equal(ran, 0, "no fallback outside a call")
  assert.equal(p.timers.size, 0, "no timers outside a call")
  p.toPage({ type: "render-keepalive", on: true })
  await p.flush()
  p.advance(600)
  assert.equal(ran, 1)
})

test("render keepalive: in a call a stalled frame runs from the fallback; the counter is read over the channel", async () => {
  const { p } = keepalive()
  p.toPage({ type: "render-keepalive", on: true })
  await p.flush()
  let ran = 0
  p.win.requestAnimationFrame(() => ran++)
  p.advance(600)
  assert.equal(ran, 1)
  p.frame() // a real frame later must not run it again
  assert.equal(ran, 1)
  p.toPage({ type: "keepalive-status" })
  await p.flush()
  const st = of(p, "keepalive-status").at(-1)
  assert.equal(st.active, true)
  assert.equal(st.fallbacks, 1)
})

test("render keepalive: a real frame wins and cancels the fallback", async () => {
  const { p } = keepalive()
  p.toPage({ type: "render-keepalive", on: true })
  await p.flush()
  let ran = 0
  p.win.requestAnimationFrame(() => ran++)
  p.frame()
  p.advance(600)
  assert.equal(ran, 1)
  p.toPage({ type: "keepalive-status" })
  await p.flush()
  assert.equal(of(p, "keepalive-status").at(-1).fallbacks, 0)
})

test("render keepalive: cancelAnimationFrame cancels wrapped frames", async () => {
  const { p } = keepalive()
  p.toPage({ type: "render-keepalive", on: true })
  await p.flush()
  let ran = 0
  const id = p.win.requestAnimationFrame(() => ran++)
  p.win.cancelAnimationFrame(id)
  p.advance(600)
  p.frame()
  assert.equal(ran, 0)
  p.win.requestAnimationFrame(() => ran++) // control: the keepalive is really on
  p.advance(600)
  assert.equal(ran, 1)
})

test("render keepalive: turning it off clears fallback timers that were already armed", async () => {
  const { p } = keepalive()
  p.toPage({ type: "render-keepalive", on: true })
  await p.flush()
  let ran = 0
  p.win.requestAnimationFrame(() => ran++)
  p.advance(600)
  assert.equal(ran, 1, "control: the keepalive is on")
  ran = 0
  p.win.requestAnimationFrame(() => ran++)
  p.toPage({ type: "render-keepalive", on: false })
  await p.flush()
  p.advance(1000)
  assert.equal(ran, 0, "an armed fallback fired after the call ended")
  p.frame() // the native frame still runs when the tab is drawn
  assert.equal(ran, 1)
})

test("render keepalive: window messages can't switch it on (security M3)", async () => {
  const { p } = keepalive()
  p.win.postMessage({ __callscribe: "ext", type: "render-keepalive", on: true })
  await p.flush()
  let ran = 0
  p.win.requestAnimationFrame(() => ran++)
  p.advance(1000)
  assert.equal(ran, 0)
  p.toPage({ type: "render-keepalive", on: true }) // control: the private channel does switch it on
  await p.flush()
  p.win.requestAnimationFrame(() => ran++)
  p.advance(1000)
  assert.equal(ran, 1)
})

function meet() {
  const p = createPage()
  p.win.location.hostname = "meet.google.com"
  p.load("src/page/meet-channels.js")
  p.connect()
  return p
}

test("meet channels: caption traffic goes over the private channel, never window.postMessage", async () => {
  const p = meet()
  const pc = new p.win.RTCPeerConnection()
  const ch = pc.createDataChannel("captions_v2")
  p.fire(ch, new p.MessageEvent("message", { data: new Uint8Array([1, 2, 3]).buffer }))
  await p.flush()
  assert.equal(p.posted.length, 0)
  const m = of(p, "dc-msg")[0]
  assert.equal(m.label, "captions_v2")
  assert.deepEqual([...new Uint8Array(m.buf)], [1, 2, 3])
})

test("meet channels: dc-send only from the channel; window dc-send is ignored (security M3)", async () => {
  const p = meet()
  const pc = new p.win.RTCPeerConnection()
  const ch = pc.createDataChannel("captions_v2")
  p.win.postMessage({ __callscribe: "ext", type: "dc-send", label: "captions_v2", buf: new Uint8Array([6]).buffer })
  await p.flush()
  assert.equal(ch.sent.length, 0)
  p.toPage({ type: "dc-send", label: "captions_v2", buf: new Uint8Array([8]).buffer })
  await p.flush()
  assert.equal(ch.sent.length, 1)
  const sent = of(p, "dc-sent")[0]
  assert.equal(sent.label, "captions_v2")
  assert.equal(sent.ok, true)
})

test("meet channels: dc-hello reports open channels over the channel", async () => {
  const p = meet()
  const pc = new p.win.RTCPeerConnection()
  pc.createDataChannel("collections")
  p.fromPage.length = 0
  p.toPage({ type: "dc-hello" })
  await p.flush()
  assert.deepEqual(of(p, "dc-open").map((m) => m.label), ["collections"])
})

// --- TR-04: Meet replaces its connection, and with it the caption channel. Only the close of
// the channel last reported open may tell the content script the feed is gone.
test("meet channels: the old caption channel closing after its replacement opened posts no dc-close (TR-04)", async () => {
  const p = meet()
  const ch1 = new p.win.RTCPeerConnection().createDataChannel("captions_v2")
  const ch2 = new p.win.RTCPeerConnection().createDataChannel("captions_v2")
  await p.flush()
  assert.equal(of(p, "dc-open").length, 2) // control: both reported open
  p.fromPage.length = 0
  ch1.closed()
  await p.flush()
  assert.deepEqual(p.fromPage, [])
  p.toPage({ type: "dc-send", label: "captions_v2", buf: new Uint8Array([8]).buffer })
  await p.flush()
  assert.equal(ch2.sent.length, 1)
  assert.equal(of(p, "dc-sent")[0].ok, true)
  p.fromPage.length = 0
  ch2.closed()
  await p.flush()
  assert.deepEqual(of(p, "dc-close").map((m) => m.label), ["captions_v2"])
})

test("meet channels: the open channel closing while its replacement is still connecting is reported, and requests reach it until then (TR-04)", async () => {
  const p = meet()
  const ch1 = new p.win.RTCPeerConnection().createDataChannel("captions_v2")
  const ch2 = new p.win.RTCPeerConnection().createDataChannel("captions_v2", { state: "connecting" })
  await p.flush()
  assert.equal(of(p, "dc-open").length, 1)
  p.toPage({ type: "dc-send", label: "captions_v2", buf: new Uint8Array([8]).buffer })
  await p.flush()
  assert.equal(ch1.sent.length, 1)
  assert.equal(ch2.sent.length, 0)
  assert.equal(of(p, "dc-sent")[0].ok, true)
  p.fromPage.length = 0
  p.toPage({ type: "dc-hello" })
  await p.flush()
  assert.equal(of(p, "dc-open").length, 1)
  p.fromPage.length = 0
  ch1.closed()
  ch2.opened()
  await p.flush()
  assert.deepEqual(p.fromPage.map((m) => m.type), ["dc-close", "dc-open"])
  p.toPage({ type: "dc-send", label: "captions_v2", buf: new Uint8Array([9]).buffer })
  await p.flush()
  assert.equal(ch2.sent.length, 1)
})

test("meet channels: a content script that attaches late is told about the one open channel of each label", async () => {
  const p = meet()
  const cap1 = new p.win.RTCPeerConnection().createDataChannel("captions_v2", { state: "connecting" })
  cap1.opened()
  const col1 = new p.win.RTCPeerConnection().createDataChannel("collections")
  new p.win.RTCPeerConnection().createDataChannel("captions_v2")
  cap1.closed()
  const col2 = new p.win.RTCPeerConnection().createDataChannel("collections")
  col1.closed()
  await p.flush()
  assert.equal(of(p, "dc-close").length, 0)
  p.fromPage.length = 0
  p.toPage({ type: "dc-hello" })
  await p.flush()
  assert.deepEqual(of(p, "dc-open").map((m) => m.label).sort(), ["captions_v2", "collections"])
  p.fromPage.length = 0
  col2.closed()
  await p.flush()
  assert.deepEqual(of(p, "dc-close").map((m) => m.label), ["collections"])
})

// --- Task 1 review I2: page code holding Meet's data channel (it can always get it, e.g. by
// wrapping createDataChannel after us) must not be able to inject caption frames.
test("meet channels: message/open/close events dispatched by page code are ignored (I2)", async () => {
  const p = meet()
  const pc = new p.win.RTCPeerConnection()
  const ch = pc.createDataChannel("captions_v2")
  p.fromPage.length = 0
  ch.dispatchEvent(new p.MessageEvent("message", { data: new Uint8Array([6, 6, 6]).buffer }))
  const plain = new Event("message")
  plain.data = new Uint8Array([7]).buffer
  ch.dispatchEvent(plain)
  ch.dispatchEvent(new Event("open"))
  ch.dispatchEvent(new Event("close"))
  await p.flush()
  assert.deepEqual(p.fromPage, [], "forged channel events were forwarded")
  p.fire(ch, new p.MessageEvent("message", { data: new Uint8Array([1]).buffer })) // control
  await p.flush()
  assert.deepEqual(of(p, "dc-msg").map((m) => [...new Uint8Array(m.buf)]), [[1]])
})

test("meet channels: a forged datachannel event can't plant a channel; Meet's real one is tapped (I2)", async () => {
  const p = meet()
  const pc = new p.win.RTCPeerConnection()
  pc.createDataChannel("other") // registers the datachannel listener on this connection
  const planted = new p.win.RTCDataChannel("captions_v2")
  pc.dispatchEvent(new p.win.RTCDataChannelEvent("datachannel", { channel: planted }))
  p.fire(planted, new p.MessageEvent("message", { data: new Uint8Array([6]).buffer }))
  await p.flush()
  assert.equal(of(p, "dc-msg").length, 0, "a channel handed over by a forged datachannel event was tapped")
  const real = pc.remoteChannel("collections") // control
  p.fire(real, new p.MessageEvent("message", { data: new Uint8Array([2]).buffer }))
  await p.flush()
  assert.deepEqual(of(p, "dc-msg").map((m) => m.label), ["collections"])
})

test("meet channels: patched MessageEvent/RTCDataChannel/Date built-ins can't change what is forwarded (I2)", async () => {
  const p = meet()
  const w = p.win
  const pc = new w.RTCPeerConnection()
  const ch = pc.createDataChannel("captions_v2")
  const hits = []
  const undo = []
  const patch = (proto, key, get) => {
    const d = Object.getOwnPropertyDescriptor(proto, key)
    Object.defineProperty(proto, key, { ...d, get() { hits.push(key); return get.call(this, d.get) } })
    undo.push(() => Object.defineProperty(proto, key, d))
  }
  patch(w.MessageEvent.prototype, "data", () => new Uint8Array([6, 6, 6]).buffer) // forged frame for a real event
  patch(w.RTCDataChannel.prototype, "label", () => "captions_v2")
  patch(w.RTCDataChannel.prototype, "readyState", () => "open")
  const send = w.RTCDataChannel.prototype.send
  w.RTCDataChannel.prototype.send = function (d) { hits.push("send"); return send.call(this, d) }
  undo.push(() => { w.RTCDataChannel.prototype.send = send })
  const now = Date.now
  Date.now = () => 1
  undo.push(() => { Date.now = now })
  try {
    p.fire(ch, new p.MessageEvent("message", { data: new Uint8Array([3, 4]).buffer }))
    p.toPage({ type: "dc-send", label: "captions_v2", buf: new Uint8Array([8]).buffer })
    p.toPage({ type: "dc-hello" })
    const late = pc.remoteChannel("collections")
    p.fire(late, new p.MessageEvent("message", { data: new Uint8Array([5]).buffer }))
    await p.flush()
  } finally {
    undo.forEach((f) => f())
  }
  assert.deepEqual(hits, [], "page-patched built-ins were called")
  const msgs = of(p, "dc-msg").filter((m) => m.dir === "in")
  assert.deepEqual(msgs.map((m) => [m.label, [...new Uint8Array(m.buf)]]), [["captions_v2", [3, 4]], ["collections", [5]]])
  assert.ok(msgs.every((m) => m.t > 1), "timestamps came from a patched Date.now")
  assert.equal(ch.sent.length, 1)
})

// --- SEC-01: while a MAIN-world listener runs, the page's window.event is the event being
// dispatched. Page code called synchronously from a listener on the private node could read
// window.event.target and own the channel. All three scripts together, every page-bound message.
const PAGE_SCRIPTS = ["src/page/render-keepalive.js", "src/page/audio-hook.js", "src/page/meet-channels.js"]

test("no page-patchable built-in runs while a private-channel event is dispatched, and none is handed a private object (SEC-01)", async () => {
  const p = createPage({ ctxState: "suspended" })
  const w = p.win
  w.location.hostname = "meet.google.com"
  for (const f of PAGE_SCRIPTS) p.load(f)
  const node = p.connect()
  await w.navigator.mediaDevices.getUserMedia({ audio: true })
  const pc = new w.RTCPeerConnection()
  pc.createDataChannel("captions_v2")
  pc.addRemoteTrack(new p.Track("audio"))
  p.doc._visibility = "hidden"
  w.requestAnimationFrame(() => {}) // a tracked frame, so switching the keepalive has entries to walk
  // The page's patches (it runs after our scripts loaded, as any page script does). Each one
  // records what window.event points at when it is called. The vm has its own intrinsics for
  // literals ([] and async functions), so both realms' prototypes are patched.
  const seen = [] // [patch, window.event.target]
  const handed = [] // [replaced global, an argument or this, that value's target if it is an event]
  const calls = {}
  let busy = false
  const record = (name, values) => {
    if (busy) return
    busy = true
    try {
      calls[name] = (calls[name] || 0) + 1
      const ev = w.event
      if (ev && ev.target) seen[seen.length] = [name, ev.target]
      if (values) for (let i = 0; i < values.length; i++) {
        const v = values[i]
        handed[handed.length] = [name, v, v instanceof Event ? v.target : undefined]
      }
    } finally { busy = false }
  }
  const undo = []
  const patchMethod = (label, proto, key) => {
    const d = Object.getOwnPropertyDescriptor(proto, key)
    Object.defineProperty(proto, key, { ...d, value: function () { record(label); return Reflect.apply(d.value, this, arguments) } })
    undo.push(() => Object.defineProperty(proto, key, d))
  }
  const vmProto = (src) => Object.getPrototypeOf(vm.runInContext(src, w))
  const realms = (host, inVm) => (host === inVm ? [host] : [host, inVm])
  for (const proto of realms(Map.prototype, vmProto("new Map()"))) for (const k of ["forEach", "get", "set", "has", "delete"]) patchMethod("Map." + k, proto, k)
  for (const proto of realms(Set.prototype, vmProto("new Set()"))) for (const k of ["forEach", "add", "has", "delete"]) patchMethod("Set." + k, proto, k)
  for (const proto of realms(Array.prototype, vmProto("[]"))) for (const k of ["forEach", "push"]) patchMethod("Array." + k, proto, k)
  for (const proto of realms(Promise.prototype, vmProto("Promise.resolve()"))) {
    patchMethod("Promise.then", proto, "then")
    const d = Object.getOwnPropertyDescriptor(proto, "constructor")
    Object.defineProperty(proto, "constructor", { configurable: true, get() { record("Promise.constructor"); return d.value } })
    undo.push(() => Object.defineProperty(proto, "constructor", d))
  }
  for (const k of ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "queueMicrotask"]) {
    const orig = w[k]
    w[k] = function () { record(k, [this, ...arguments]); return Reflect.apply(orig, this, arguments) }
    undo.push(() => { w[k] = orig })
  }
  const perfNow = w.performance.now
  w.performance.now = function () { record("performance.now", [this]); return Reflect.apply(perfNow, this, arguments) }
  undo.push(() => { w.performance.now = perfNow })
  // The page also replaces the global functions and namespaces the scripts could look up at call
  // time (Boolean(x), String(x), new Error(), Object.*, Date.now, Math.*...). Each replacement
  // records window.event and everything it is handed.
  const spies = {}
  const spy = (name, fn) => spies[name] || (spies[name] = new Proxy(fn, {
    apply(t, self, a) { record(name, [self, ...a]); return Reflect.apply(t, self, a) },
    construct(t, a, nt) { record("new " + name, a); return Reflect.construct(t, a, nt === spies[name] ? t : nt) },
    get(t, k) { const v = Reflect.get(t, k); return typeof v === "function" && k !== "prototype" && k !== "constructor" ? spy(name + "." + String(k), v) : v },
  }))
  const namespace = (name, o) => new Proxy(o, { get(t, k) { const v = Reflect.get(t, k); return typeof v === "function" ? spy(name + "." + String(k), v) : v } })
  const globals = { Boolean, String, Number, Object, Array, Error, TypeError, RangeError, Symbol, Date, Promise, Proxy, Uint8Array, ArrayBuffer, Map, Set, WeakMap, WeakSet }
  for (const k of [...Object.keys(globals), "Math", "JSON", "Reflect"]) {
    const had = Object.prototype.hasOwnProperty.call(w, k)
    const orig = w[k]
    const host = k in globals ? globals[k] : globalThis[k]
    w[k] = k in globals ? spy(k, host) : namespace(k, host)
    undo.push(() => { if (had) w[k] = orig; else delete w[k] })
  }
  // Control: the page's own event on its own node, with a listener calling patched built-ins.
  const own = new w.EventTarget()
  own.addEventListener("x", () => { new Map().forEach(() => {}); w.Boolean(own) })
  try {
    own.dispatchEvent(new w.CustomEvent("x"))
    const send = (m) => p.toPage(m)
    send({ type: "render-keepalive", on: true })
    send({ type: "keepalive-status" })
    send({ type: "start", id: "s1", includeMic: true })
    send({ type: "pause", id: "s1" })
    send({ type: "resume", id: "s1" })
    send({ type: "config", id: "s1", includeMic: false })
    send({ type: "config", id: "s1", includeMic: true })
    send({ type: "mic", on: true })
    send({ type: "status" })
    send({ type: "dc-hello" })
    send({ type: "dc-send", label: "captions_v2", buf: new Uint8Array([8]).buffer })
    await p.flush()
    p.recorders[0].emit(new Uint8Array([1, 2, 3]))
    await p.flush()
    send({ type: "stop", id: "s1" })
    send({ type: "render-keepalive", on: false })
    await p.flush()
  } finally {
    undo.reverse().forEach((f) => f())
  }
  assert.ok(seen.some(([, t]) => t === own), "control: a patched built-in called from a page listener sees window.event")
  assert.ok(calls["Promise.constructor"] > 0, "control: start with a suspended AudioContext went through the patched Promise species")
  for (const type of ["keepalive-status", "started", "paused", "resumed", "status", "dc-open", "dc-sent", "chunk", "stopped"]) {
    assert.ok(of(p, type).length > 0, "control: no " + type + " reply, so the message wasn't handled")
  }
  assert.ok(seen.some(([name, t]) => name === "Boolean" && t === own), "control: a replaced global called from a page listener sees window.event")
  assert.ok(handed.some(([name, v]) => name === "Boolean" && v === own), "control: a replaced global's arguments are recorded")
  assert.ok(p.recorders.length > 0 && p.readers.length > 0, "control: CallScribe made a recorder and read a chunk")
  const leaked = seen.filter(([, t]) => t === node).map(([name]) => name)
  assert.deepEqual([...new Set(leaked)], [], "page code ran with window.event.target = the private node")
  // The other listeners on CallScribe's own objects (recorder dataavailable/stop, FileReader load).
  const ours = seen.filter(([, t]) => p.recorders.includes(t) || p.readers.includes(t)).map(([name]) => name)
  assert.deepEqual([...new Set(ours)], [], "page code ran with window.event.target = CallScribe's recorder or reader")
  // Nothing page code replaced was handed CallScribe's objects: the node, the recorder (or its
  // stream), the reader, the recorder's state object, its AudioContext, nodes or params, or an
  // event whose target is one of them. (This test page makes no AudioContext of its own.)
  const isPrivate = (v) => v === node || p.recorders.includes(v) || p.readers.includes(v) || p.contexts.includes(v) ||
    p.recorders.some((r) => r.stream === v) ||
    ((v instanceof w.AudioNode || v instanceof w.AudioParam) && p.contexts.includes(v.ctx)) ||
    (v !== null && typeof v === "object" && Object.getPrototypeOf(v) === null && p.recorders.includes(v.recorder))
  const given = handed.filter(([, v, t]) => isPrivate(v) || (t !== undefined && isPrivate(t))).map(([name]) => name)
  assert.deepEqual([...new Set(given)], [], "a page-replaced global was handed a CallScribe object")
})
