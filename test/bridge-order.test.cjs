// src/content/bridge.js + the MAIN-world scripts: the private channel comes up whichever side
// Chrome runs first. Chrome doesn't keep manifest order between the MAIN and the isolated world;
// in one real browser session the bridge ran first in every Meet tab, the one-shot handshake
// went unheard, and calls had no caption feed and no audio.
// (Both worlds share one fake page here; in Chrome they share the DOM, which is all the
// handshake uses.)
const test = require("node:test")
const assert = require("node:assert/strict")
const { createPage } = require("./helpers/page-env.cjs")

const PAGE_SCRIPTS = ["src/page/render-keepalive.js", "src/page/audio-hook.js", "src/page/meet-channels.js"]

async function statusReplies(p) {
  const got = []
  const off = p.win.CallScribe.bridge.onMessage((m) => got.push(m.type))
  p.win.CallScribe.bridge.send({ type: "status" })
  p.win.CallScribe.bridge.send({ type: "keepalive-status" })
  p.win.CallScribe.bridge.send({ type: "dc-hello" })
  await p.flush()
  off()
  return got
}

test("bridge after the MAIN-world scripts (manifest order): channel up", async () => {
  const p = createPage()
  for (const f of PAGE_SCRIPTS) p.load(f)
  p.load("src/content/bridge.js")
  const got = await statusReplies(p)
  assert.ok(got.includes("status"), "audio-hook did not answer: " + JSON.stringify(got))
  assert.ok(got.includes("keepalive-status"), "render-keepalive did not answer")
  assert.ok(p.win.CallScribe.bridge.connected())
})

test("bridge BEFORE the MAIN-world scripts (seen in Chrome): channel still up for every script", async () => {
  const p = createPage()
  p.load("src/content/bridge.js")
  for (const f of PAGE_SCRIPTS) p.load(f)
  const got = await statusReplies(p)
  assert.ok(got.includes("status"), "audio-hook missed the handshake: " + JSON.stringify(got))
  assert.ok(got.includes("keepalive-status"), "render-keepalive missed the handshake: " + JSON.stringify(got))
  assert.ok(p.win.CallScribe.bridge.connected())
})

test("a page script asking for the handshake later gets nothing (the node is never handed out once scripts exist)", async () => {
  const p = createPage()
  p.load("src/content/bridge.js")
  p.doc._scripts = [{}] // the page has started running its own scripts
  const seen = []
  p.win.addEventListener("__callscribe_bridge", (e) => seen.push(e.relatedTarget))
  p.win.dispatchEvent(new Event("__callscribe_bridge_ready"))
  assert.equal(seen.length, 0, "the bridge re-sent the handshake to page code")
  // and it no longer listens at all, even if scripts vanish again
  p.doc._scripts = []
  p.win.dispatchEvent(new Event("__callscribe_bridge_ready"))
  assert.equal(seen.length, 0)
})

test("no handshake once the page has any element (inline handlers and SVG scripts need one)", async () => {
  const p = createPage()
  p.load("src/content/bridge.js")
  p.doc._elements = [{}] // e.g. <img onerror=...>, no <script> yet
  const seen = []
  p.win.addEventListener("__callscribe_bridge", (e) => seen.push(e.relatedTarget))
  p.win.dispatchEvent(new Event("__callscribe_bridge_ready"))
  assert.equal(seen.length, 0, "the bridge re-sent the handshake with page content present")
})

test("the bridge answers at most one READY per MAIN-world script", async () => {
  const p = createPage()
  p.load("src/content/bridge.js")
  const seen = []
  p.win.addEventListener("__callscribe_bridge", (e) => seen.push(e.relatedTarget))
  for (let i = 0; i < 6; i++) p.win.dispatchEvent(new Event("__callscribe_bridge_ready"))
  assert.equal(seen.length, 3)
})

test("bridge first: meet-channels is connected too (its open caption channel is reported)", async () => {
  const p = createPage()
  p.load("src/content/bridge.js")
  for (const f of PAGE_SCRIPTS) p.load(f)
  new p.win.RTCPeerConnection().createDataChannel("captions_v2")
  const got = []
  const off = p.win.CallScribe.bridge.onMessage((m) => got.push(m.type + ":" + m.label))
  p.win.CallScribe.bridge.send({ type: "dc-hello" })
  await p.flush()
  off()
  assert.ok(got.includes("dc-open:captions_v2"), "meet-channels missed the handshake: " + JSON.stringify(got))
})

test("after DOMContentLoaded the bridge stops answering handshake requests", async () => {
  const p = createPage()
  p.load("src/content/bridge.js")
  p.doc.dispatchEvent(new Event("DOMContentLoaded"))
  const seen = []
  p.win.addEventListener("__callscribe_bridge", (e) => seen.push(e.relatedTarget))
  p.win.dispatchEvent(new Event("__callscribe_bridge_ready"))
  assert.equal(seen.length, 0)
})
