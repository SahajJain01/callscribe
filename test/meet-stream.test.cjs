// Meet caption stream (google-meet.js createCaptionStream) + UtteranceTracker with hand-encoded
// captions_v2 messages: resubscriptions while our feed is flowing (transcript I4 / M3).
const test = require("node:test")
const assert = require("node:assert/strict")
const P = require("../src/shared/meet-proto.js")
require("../src/content/adapters/google-meet.js")
const { UtteranceTracker } = require("../src/shared/merge.js")
const meet = globalThis.CallScribe.adapters.find((a) => a.id === "google-meet")

const vb = (n) => { const o = []; while (n > 127) { o.push((n % 128) | 128); n = Math.floor(n / 128) } o.push(n); return o }
const ld = (f, b) => [(f << 3) | 2, ...vb(b.length), ...b]
const vi = (f, n) => [(f << 3) | 0, ...vb(n)]
const s = (x) => [...Buffer.from(x, "utf8")]
function caption(id, version, text, device, final) {
  const cap = [...(final ? vi(2, 1) : []), ...ld(3, s(text)), ...ld(6, s(device))]
  return new Uint8Array(ld(1, ld(1, [...vi(1, id), ...vi(2, version), ...ld(3, cap)]))).buffer
}
const reply = (seq) => new Uint8Array(ld(1, ld(2, [...vi(1, seq), ...ld(3, [])]))).buffer
const D = "spaces/s/devices/1"

function flowing() {
  const tr = new UtteranceTracker(() => 0)
  const sent = []
  const st = meet.createCaptionStream({ toPage: (m) => sent.push(m), onUtterance: (u, t) => tr.add(u, t), onName: () => {} })
  let t = 0
  const msg = (dir, buf) => st.handle({ type: "dc-msg", label: "captions_v2", dir, t: (t += 100), buf })
  st.handle({ type: "dc-open", label: "captions_v2" })
  st.start()
  msg("in", reply(P.decodeOutgoing(new Uint8Array(sent.find((m) => m.type === "dc-send").buf)).seq))
  return { tr, msg }
}

test("I4: ids restarting at the same version after Meet's own CC request don't overwrite the old line", () => {
  const { tr, msg } = flowing()
  msg("in", caption(1, 1, "Good morning", D, true))
  msg("out", P.encodeLanguage(4, "en-US").buffer) // the user pressed CC in Meet
  msg("in", reply(4))
  msg("in", caption(1, 1, "Next topic", D, true)) // the new subscription starts ids again
  assert.deepEqual(tr.snapshot().map((e) => e.text), ["Good morning", "Next topic"])
})

test("M3: if ids continue across that request, the unfinished utterance is not split", () => {
  const { tr, msg } = flowing()
  msg("in", caption(7, 3, "So the plan", D, false))
  msg("out", P.encodeLanguage(4, "en-US").buffer)
  msg("in", reply(4))
  msg("in", caption(7, 4, "So the plan is to ship Friday.", D, true))
  assert.deepEqual(tr.snapshot().map((e) => e.text), ["So the plan is to ship Friday."])
})

// --- caption language (docs/superpowers/specs/2026-11-10-caption-language-design.md)
function tagged(id, version, text, lang, final) {
  const cap = [...(final ? vi(2, 1) : []), ...ld(3, s(text)), ...(lang ? ld(4, s(lang)) : []), ...ld(6, s(D))]
  return new Uint8Array(ld(1, ld(1, [...vi(1, id), ...vi(2, version), ...ld(3, cap)]))).buffer
}
function withLanguage(initial) {
  let lang = initial
  const got = []
  const sent = []
  const st = meet.createCaptionStream({ toPage: (m) => sent.push(m), onUtterance: (u) => got.push(u.text), onName: () => {}, language: () => lang })
  let t = 0
  const msg = (dir, buf) => st.handle({ type: "dc-msg", label: "captions_v2", dir, t: (t += 100), buf })
  const requests = () => sent.filter((m) => m.type === "dc-send").map((m) => P.decodeOutgoing(new Uint8Array(m.buf)))
  const replyLast = () => msg("in", reply(requests().at(-1).seq))
  st.handle({ type: "dc-open", label: "captions_v2" })
  st.start()
  replyLast()
  return { st, msg, got, requests, replyLast, set: (l) => (lang = l) }
}

test("language: the first request asks for the chosen language", () => {
  const { requests } = withLanguage("vi-VN")
  assert.deepEqual(requests().map((r) => [r.kind, r.lang]), [["language", "vi-VN"]])
})

test("language: Meet's CC asking for another language is answered with ours, once; the same language isn't", () => {
  const { msg, requests, replyLast } = withLanguage("vi-VN")
  msg("out", P.encodeLanguage(4, "en-US").buffer)
  assert.deepEqual(requests().map((r) => r.lang), ["vi-VN", "vi-VN"])
  replyLast()
  msg("out", P.encodeLanguage(5, "vi-VN").buffer)
  msg("in", reply(5))
  assert.equal(requests().length, 2)
})

test("language: wrong-language captions are dropped during the switch; ours and untagged ones are kept after", () => {
  const { msg, got, replyLast } = withLanguage("vi-VN")
  msg("out", P.encodeLanguage(4, "en-US").buffer)
  msg("in", reply(4))
  msg("in", tagged(1, 1, "hello there", "en-US", true))
  msg("in", tagged(2, 1, "xin chào sớm", "vi-VN", true))
  replyLast()
  msg("in", tagged(3, 1, "xin chào", "vi-VN", true))
  msg("in", tagged(4, 1, "no tag", "", true))
  assert.deepEqual(got, ["xin chào sớm", "xin chào", "no tag"])
})

test("language: changing the menu mid-call asks again, once", () => {
  const { st, requests, set } = withLanguage("vi-VN")
  set("ja-JP")
  st.languageChanged()
  st.languageChanged()
  assert.deepEqual(requests().map((r) => r.lang), ["vi-VN", "ja-JP"])
})

test("language: after a menu change, captions still in the old language are dropped until our reply", () => {
  const { st, msg, got, set, replyLast } = withLanguage("vi-VN")
  set("ja-JP")
  st.languageChanged()
  msg("in", tagged(1, 1, "còn tiếng Việt", "vi-VN", true))
  replyLast()
  msg("in", tagged(2, 1, "こんにちは", "ja-JP", true))
  assert.deepEqual(got, ["こんにちは"])
})

test("language: Meet turning CC off is answered in the chosen language", async () => {
  const { msg, requests } = withLanguage("vi-VN")
  msg("out", P.encodeLanguage(6, "").buffer)
  await new Promise((r) => setTimeout(r, 350))
  assert.deepEqual(requests().map((r) => r.lang), ["vi-VN", "vi-VN"])
})

test("CC turned off in Meet: an unanswered resubscription is retried within seconds, not after 5 s (feed gap when toggling CC)", (t) => {
  // Live on Meet: right after Meet's own "captions off", the server can take our request first
  // (still live, so no reply) and then Meet's off, which stops the stream. Waiting the normal
  // 5 s reply timeout lost ~5 s of captions per CC toggle (17 s in a real call).
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 })
  const { st, msg, requests, replyLast } = withLanguage("en-US")
  msg("out", P.encodeLanguage(6, "").buffer) // the user turned CC off in Meet
  t.mock.timers.tick(300)
  assert.equal(requests().length, 2, "resubscribed right after Meet's off")
  t.mock.timers.tick(1000)
  st.tick()
  assert.equal(requests().length, 3, "no reply after 1 s: asked again")
  t.mock.timers.tick(2000)
  st.tick()
  assert.equal(requests().length, 4, "still no reply: asked again, backing off")
  replyLast()
  t.mock.timers.tick(10000)
  st.tick()
  assert.equal(requests().length, 4, "answered: no more requests")
  assert.ok(st.active())
})

test("CC off answered AFTER our resubscription (server took ours first): we ask again at once instead of staying frozen", (t) => {
  // Seen live: OUT meet "" seq 7, OUT ours seq 100004, IN reply 100004, IN reply 7. The off was
  // applied last, so the stream stopped although our request had been answered; the feed then
  // looked live with nothing coming, until the user toggled CC again (a 37 s freeze in a test).
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 })
  const { st, msg, requests } = withLanguage("en-US")
  msg("out", P.encodeLanguage(7, "").buffer)
  t.mock.timers.tick(300)
  const ours = requests().at(-1)
  assert.equal(requests().length, 2)
  msg("in", reply(ours.seq)) // ours answered first...
  msg("in", reply(7)) // ...then Meet's off: it overrode ours
  assert.equal(requests().length, 3, "the overridden subscription must be renewed")
  msg("in", reply(requests().at(-1).seq))
  t.mock.timers.tick(10000)
  st.tick()
  assert.equal(requests().length, 3)
})

test("CC off answered BEFORE our resubscription (normal order): no extra request", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 })
  const { st, msg, requests } = withLanguage("en-US")
  msg("out", P.encodeLanguage(7, "").buffer)
  msg("in", reply(7))
  t.mock.timers.tick(300)
  assert.equal(requests().length, 2)
  msg("in", reply(requests().at(-1).seq))
  t.mock.timers.tick(10000)
  st.tick()
  assert.equal(requests().length, 2)
})

test("CC off then on again quickly, replies in order: Meet's own subscription stands, nothing extra", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 })
  const { st, msg, requests } = withLanguage("en-US")
  msg("out", P.encodeLanguage(7, "").buffer)
  msg("out", P.encodeLanguage(8, "en-US").buffer)
  msg("in", reply(7))
  msg("in", reply(8))
  t.mock.timers.tick(10000)
  st.tick()
  assert.equal(requests().length, 1, "Meet's CC request in our language is live: no request of ours needed")
})

test("CC off then captions arrive (our request was taken without a reply): no further retries", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 })
  const { st, msg, got, requests } = withLanguage("en-US")
  msg("out", P.encodeLanguage(6, "").buffer)
  msg("in", reply(6)) // the server applied Meet's off
  t.mock.timers.tick(300)
  msg("in", tagged(1, 1, "still talking", "en-US", false))
  t.mock.timers.tick(8000)
  st.tick()
  assert.equal(requests().length, 2)
  assert.deepEqual(got, ["still talking"])
})

test("captions still in flight when Meet turns CC off don't count as a live feed (the freeze after the last CC off)", (t) => {
  // Seen live (twice, final toggle = off): OUT meet "", then a caption that was already on its
  // way, which marked the feed live, so our resubscription 300 ms later was skipped; the server
  // then applied the off and nothing came for the rest of the test (37 s).
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 })
  const { st, msg, got, requests } = withLanguage("en-US")
  msg("out", P.encodeLanguage(9, "").buffer)
  msg("in", tagged(1, 1, "in flight", "en-US", false))
  t.mock.timers.tick(300)
  assert.equal(requests().length, 2, "the resubscription was skipped because of an in-flight caption")
  assert.deepEqual(got, ["in flight"], "the in-flight caption itself is still kept")
  msg("in", reply(9))
  msg("in", reply(requests().at(-1).seq))
  t.mock.timers.tick(10000)
  st.tick()
  assert.equal(requests().length, 2)
})

test("a leftover caption arriving just AFTER the reply to Meet's off still doesn't skip our resubscription", (t) => {
  // Seen live: OUT meet "" 66.0, IN reply 66.1, IN caption 66.1, then nothing: no request of ours.
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 })
  const { msg, requests } = withLanguage("en-US")
  msg("out", P.encodeLanguage(11, "").buffer)
  msg("in", reply(11))
  msg("in", tagged(1, 1, "leftover", "en-US", false))
  t.mock.timers.tick(300)
  assert.equal(requests().length, 2, "no resubscription after Meet's CC off")
})

test("Meet turning CC back on before our resubscription goes out: Meet's subscription stands", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 })
  const { msg, requests } = withLanguage("en-US")
  msg("out", P.encodeLanguage(11, "").buffer)
  msg("out", P.encodeLanguage(12, "en-US").buffer)
  t.mock.timers.tick(300)
  assert.equal(requests().length, 1)
})

test("CC off: our request answered inside the 300 ms window stands (no retries, feed stays active)", (t) => {
  // Review A1: a heartbeat tick inside the window sent ours, it was answered, and the timer
  // then marked the live feed dead: 5 unanswered requests, active() false after 30 s of quiet,
  // and main.js would turn CC back on against the user's choice.
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 })
  const { st, msg, requests } = withLanguage("en-US")
  msg("out", P.encodeLanguage(7, "").buffer)
  t.mock.timers.tick(100)
  st.tick()
  msg("in", reply(7))
  msg("in", reply(requests().at(-1).seq))
  const n = requests().length
  t.mock.timers.tick(200)
  for (let i = 0; i < 40; i++) { t.mock.timers.tick(1000); st.tick() }
  assert.equal(requests().length, n, "no requests after ours was answered")
  assert.equal(st.active(), true)
})

test("CC off then the channel reopens within 300 ms: the old timer does nothing", (t) => {
  // Review A2.
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 })
  const { st, msg, requests } = withLanguage("en-US")
  const handle = (m) => st.handle(m)
  msg("out", P.encodeLanguage(7, "").buffer)
  handle({ label: "captions_v2", type: "dc-close" })
  handle({ label: "captions_v2", type: "dc-open" })
  msg("in", reply(requests().at(-1).seq))
  const n = requests().length
  for (let i = 0; i < 20; i++) { t.mock.timers.tick(1000); st.tick() }
  assert.equal(requests().length, n)
  assert.equal(st.active(), true)
})

test("language: Meet re-asking repeatedly still respects the retry limit", () => {
  const { msg, requests } = withLanguage("vi-VN")
  for (let i = 0; i < 20; i++) msg("out", P.encodeLanguage(10 + i, "en-US").buffer)
  // exactly one answer per Meet request
  assert.equal(requests().length, 21)
})

test("language: a code Meet never answers stops blocking Meet's own captions once retries run out", () => {
  const realNow = Date.now
  let now = realNow()
  Date.now = () => now
  try {
    const { st, msg, got, requests } = withLanguage("vi-VN")
    msg("out", P.encodeLanguage(4, "en-US").buffer) // Meet's CC; our re-request gets no reply
    msg("in", reply(4))
    for (let i = 0; i < 6; i++) {
      now += 6000
      st.tick()
    }
    assert.ok(requests().length <= 7, String(requests().length))
    msg("in", tagged(1, 1, "hello there", "en-US", true))
    assert.deepEqual(got, ["hello there"])
  } finally {
    Date.now = realNow
  }
})

test("M2: Meet asking for our language mid-switch ends the switch, even if our reply never comes", () => {
  const { st, msg, got, set } = withLanguage("vi-VN")
  set("ja-JP")
  st.languageChanged() // our ja-JP request is pending
  msg("out", P.encodeLanguage(4, "ja-JP").buffer) // Meet's CC asks for ja-JP too; our reply is lost
  msg("in", reply(4))
  msg("in", tagged(1, 1, "mixed-language line", "en-US", true))
  assert.deepEqual(got, ["mixed-language line"])
})

// Live 2026-11-12/13: Meet doesn't answer a request made while a subscription is already live, so
// our "flowing" flag could stay off while captions arrived; every silence over 30 s then looked
// like a dead feed and CC was forced on (the overlay flipped between Meet feed and CC).
test("captions arriving confirm the feed even if our request was never answered", () => {
  const realNow = Date.now
  let now = realNow()
  Date.now = () => now
  try {
    const sent = []
    const st = meet.createCaptionStream({ toPage: (m) => sent.push(m), onUtterance: () => {}, onName: () => {}, language: () => "en-US" })
    st.handle({ type: "dc-open", label: "captions_v2" })
    st.start() // no reply ever comes
    st.handle({ type: "dc-msg", label: "captions_v2", dir: "in", t: now, buf: tagged(1, 1, "Can you see it?", "en-US", true) })
    const asked = sent.filter((m) => m.type === "dc-send").length
    for (let i = 0; i < 8; i++) {
      now += 5000 // 40 s of silence
      st.tick()
    }
    assert.equal(st.active(), true)
    assert.equal(sent.filter((m) => m.type === "dc-send").length, asked, "no re-requests while captions flow")
  } finally {
    Date.now = realNow
  }
})

test("captions in another language don't confirm the feed while we switch", () => {
  const realNow = Date.now
  let now = realNow()
  Date.now = () => now
  try {
    const { st, msg } = withLanguage("vi-VN")
    msg("out", P.encodeLanguage(4, "en-US").buffer) // Meet's CC wants English; our vi-VN re-request is pending
    msg("in", tagged(1, 1, "hello there", "en-US", true))
    now += 40000
    assert.equal(st.active(), false)
  } finally {
    Date.now = realNow
  }
})

test("Meet: a late reply to a request sent before Meet's CC asked for another language does not end the switch back", (t) => {
  // Our request A is outstanding when Meet's CC asks for fr-FR; we ask again (C). The server
  // applies A, then C (a duplicate: no reply), then Meet's fr-FR: A's reply arrives after fr-FR
  // went out. Meet's request overrode A, so its reply must not end the switch back to ours.
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 })
  const got = []
  const sent = []
  const st = meet.createCaptionStream({ toPage: (m) => sent.push(m), onUtterance: (u) => got.push(u.text), onName: () => {}, language: () => "en-US" })
  let at = 0
  const msg = (dir, buf) => st.handle({ type: "dc-msg", label: "captions_v2", dir, t: (at += 100), buf })
  const requests = () => sent.filter((m) => m.type === "dc-send").map((m) => P.decodeOutgoing(new Uint8Array(m.buf)))
  st.handle({ type: "dc-open", label: "captions_v2" })
  st.start()
  const a = requests().at(-1)
  msg("out", P.encodeLanguage(4, "fr-FR").buffer) // Meet's CC asks for another language
  assert.equal(requests().length, 2, "ours was not asked for again")
  msg("in", reply(a.seq)) // A applied first (answered), C a duplicate (no reply)...
  msg("in", reply(4)) // ...then Meet's fr-FR
  msg("in", tagged(1, 1, "bonjour", "fr-FR", true))
  assert.deepEqual(got, [], "captions in Meet's language recorded: the switch back ended")
  t.mock.timers.tick(5000)
  st.tick()
  const d = requests().at(-1)
  assert.equal(requests().length, 3, "the stream did not ask again")
  assert.equal(d.lang, "en-US")
  msg("in", reply(d.seq))
  msg("in", tagged(2, 1, "hello", "en-US", true))
  assert.deepEqual(got, ["hello"])
  assert.ok(st.active())
})

// ---- final fix wave M1: a reply to a request in a language other than the wanted one, applied
// after the wanted one was answered, proves the server switched away: ask again.
test("a late reply to our own request for the previous language asks again in the wanted one", () => {
  const { st, msg, got, requests, set } = withLanguage("vi-VN")
  set("ja-JP")
  st.languageChanged()
  const ja = requests().at(-1)
  set("ko-KR") // the user changes again within 2 s
  st.languageChanged()
  const ko = requests().at(-1)
  assert.deepEqual([ja.lang, ko.lang], ["ja-JP", "ko-KR"])
  msg("in", reply(ko.seq)) // the server applies ko first...
  assert.ok(st.active())
  msg("in", reply(ja.seq)) // ...and the earlier ja request last: it now serves ja
  assert.equal(requests().length, 4, "the stream did not ask again")
  const again = requests().at(-1)
  assert.equal(again.lang, "ko-KR")
  msg("in", tagged(1, 1, "こんにちは", "ja-JP", true))
  msg("in", reply(again.seq))
  msg("in", tagged(2, 1, "안녕하세요", "ko-KR", true))
  assert.deepEqual(got, ["안녕하세요"])
  assert.ok(st.active())
})

test("Meet's other-language request applied after ours is answered asks again in the wanted one", () => {
  const { st, msg, got, requests } = withLanguage("en-US")
  msg("out", P.encodeLanguage(4, "fr-FR").buffer) // Meet's CC asks for fr-FR; we ask for ours again
  const ours = requests().at(-1)
  assert.equal(requests().length, 2)
  msg("in", reply(ours.seq)) // the server applies ours first...
  msg("in", reply(4)) // ...then Meet's fr-FR, which it now serves
  assert.equal(requests().length, 3, "the stream did not ask again")
  const again = requests().at(-1)
  assert.equal(again.lang, "en-US")
  msg("in", tagged(1, 1, "bonjour", "fr-FR", true))
  msg("in", reply(again.seq))
  msg("in", tagged(2, 1, "hello", "en-US", true))
  assert.deepEqual(got, ["hello"])
  assert.ok(st.active())
})

test("a reply to a request for another language while the feed is down changes nothing", () => {
  {
    const { st, msg, requests, set } = withLanguage("vi-VN")
    set("ja-JP")
    st.languageChanged()
    const ja = requests().at(-1)
    set("ko-KR")
    st.languageChanged()
    const n = requests().length
    msg("in", reply(ja.seq)) // the old request's reply before the new one's: the feed is down
    assert.equal(requests().length, n, "asked again on a reply while the feed was down")
    assert.equal(st.active(), false)
  }
  {
    const { msg, requests } = withLanguage("en-US")
    msg("out", P.encodeLanguage(4, "fr-FR").buffer)
    const n = requests().length
    msg("in", reply(4)) // Meet's fr-FR applied before ours was answered
    assert.equal(requests().length, n, "asked again before ours was answered")
  }
})

// --- TR-04: the page script (src/page/meet-channels.js) and the stream wired together. Meet
// replaces its connection; the old caption channel's close comes after the new one opened.
const { createPage } = require("./helpers/page-env.cjs")

function wired(t) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1e12 })
  const p = createPage()
  p.win.location.hostname = "meet.google.com"
  p.load("src/page/meet-channels.js")
  p.connect()
  const got = []
  const lang = { v: "en-US" }
  const st = meet.createCaptionStream({ toPage: (m) => p.toPage(m), onUtterance: (u) => got.push(u.text), onName() {}, language: () => lang.v })
  let seen = 0
  async function pump() {
    for (let i = 0; i < 5; i++) {
      await p.flush()
      while (seen < p.fromPage.length) st.handle(p.fromPage[seen++])
    }
  }
  const requests = (ch) => ch.sent.map((b) => P.decodeOutgoing(new Uint8Array(b))).filter((d) => d && d.kind === "language" && d.seq >= 100000)
  const receive = (ch, buf) => p.fire(ch, new p.MessageEvent("message", { data: buf }))
  return { p, st, got, lang, pump, requests, receive }
}

async function replaced(t) {
  const w = wired(t)
  const { p, st, pump, requests, receive } = w
  const ch1 = new p.win.RTCPeerConnection().createDataChannel("captions_v2")
  await pump()
  st.start()
  await pump()
  receive(ch1, reply(requests(ch1).at(-1).seq))
  await pump()
  assert.ok(st.active()) // control: the feed is live on the first channel
  const ch2 = new p.win.RTCPeerConnection().createDataChannel("captions_v2")
  await pump()
  assert.equal(requests(ch2).length, 1) // control: the new channel is asked
  receive(ch2, reply(requests(ch2)[0].seq))
  await pump()
  ch1.closed()
  await pump()
  return { ...w, ch1, ch2 }
}

test("TR-04: after Meet replaced its caption channel, Meet's CC off is still answered with a new request", async (t) => {
  const { ch2, pump, requests, receive } = await replaced(t)
  const n = requests(ch2).length
  ch2.send(P.encodeLanguage(9, "").buffer) // the user turns CC off in Meet
  await pump()
  receive(ch2, reply(9))
  await pump()
  t.mock.timers.tick(1000)
  await pump()
  assert.ok(requests(ch2).length > n, "no request after Meet's CC off")
})

test("TR-04: after Meet replaced its caption channel, a caption-language change is requested and captions come through", async (t) => {
  const { ch2, st, got, lang, pump, requests, receive } = await replaced(t)
  const n = requests(ch2).length
  lang.v = "vi-VN"
  st.languageChanged()
  await pump()
  const asked = requests(ch2).slice(n)
  assert.deepEqual(asked.map((r) => r.lang), ["vi-VN"])
  receive(ch2, reply(asked[0].seq))
  receive(ch2, tagged(5, 1, "xin chào", "vi-VN"))
  await pump()
  assert.deepEqual(got, ["xin chào"])
})
