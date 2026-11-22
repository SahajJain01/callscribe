// Google Meet adapter. Captions come from Meet's caption data channel with CC left off
// (createCaptionStream); the captions panel Meet renders when CC is on is the fallback.
// DOM hooks verified against meet.google.com on 2026-11-04 (English UI; icon-name fallbacks are
// locale-free); caption channel verified 2026-11-07.
;(function () {
  "use strict"
  const CS = (globalThis.CallScribe = globalThis.CallScribe || {})
  const text = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "")
  const icon = (name) => [...document.querySelectorAll(".google-symbols, .material-icons-extended, i")].find((e) => e.textContent.trim() === name)

  function captionRegion() {
    return (
      document.querySelector('[role="region"][aria-label="Captions"]') ||
      document.querySelector('div[role="region"][tabindex="0"]:has(img)') ||
      null
    )
  }

  function micButton() {
    for (const b of document.querySelectorAll("button[data-is-muted]")) {
      for (const i of b.querySelectorAll(".google-symbols, .material-icons-extended, i")) if (/^mic(_off|_none)?$/.test(i.textContent.trim())) return b
    }
    return null
  }

  // Your name, from your tile's menu button. That button comes and goes with the layout, so the
  // last name seen is kept: "You" captions stay under your name (transcript M4).
  let lastSelfName = ""
  function selfName() {
    const b = document.querySelector("button[aria-label^='More options for ']")
    const name = b ? b.getAttribute("aria-label").replace("More options for ", "").trim() : ""
    if (name) lastSelfName = name
    return lastSelfName
  }

  async function gunzip(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  }
  const isGzip = (b, at) => b.length > at + 2 && b[at] === 0x1f && b[at + 1] === 0x8b && b[at + 2] === 8

  // The caption language to ask for when the content script doesn't pass one: the browser's.
  function browserLanguage() {
    const nav = typeof navigator !== "undefined" ? navigator : {}
    if (typeof CS.resolveCaptionLanguage !== "function") return "en-US" // languages.js not loaded
    return CS.resolveCaptionLanguage(undefined, nav.languages && nav.languages.length ? [...nav.languages] : [nav.language])
  }

  /**
   * Captions straight from Meet's captions_v2 data channel (see src/shared/meet-proto.js),
   * with CC left off: the page tap (src/page/meet-channels.js) forwards channel traffic here and
   * sends the "captions on" request we build. Meet's own code keeps acknowledging updates.
   * If the user turns CC off in Meet, that request stops the stream, so we ask again.
   * The language is CallScribe's choice (language()): when Meet's CC asks for another one, we
   * ask for ours again, and captions in the other language are dropped until our reply.
   */
  const sameLang = (a, b) => String(a || "").toLowerCase() === String(b || "").toLowerCase()

  function createCaptionStream({ toPage, onUtterance, onName, language }) {
    const P = CS.MeetProto
    const OWN_SEQ = 100000 // far above Meet's own request numbers, so replies can't be confused
    let seq = OWN_SEQ
    let want = false
    let open = false
    const wanted = () => {
      try {
        const l = language && language()
        if (l && typeof l === "string") return l
      } catch {}
      return browserLanguage()
    }
    let asked = "" // the language of our last request
    let switching = false // a request in another language than ours is (or may be) live until our reply
    let pending = 0 // seq of our request awaiting a reply
    let sentAt = 0
    let tries = 0
    let flowing = false // the server is streaming captions to this page
    let epoch = 0 // bumped whenever the stream restarts; utterance ids may restart with it
    let lastCaptionAt = 0
    // After Meet turns CC off, Meet's server sometimes takes our resubscription first (still
    // live, so it never replies) and then Meet's off, which stops the stream. Seen live: ~5 s
    // of captions lost per CC toggle with the normal reply timeout. So for a while after an
    // off, an unanswered request is retried after 1 s, 2 s, 4 s (a duplicate request is
    // harmless: Meet neither replies to it nor doubles the captions).
    let quickUntil = 0
    const QUICK_MS = 20000
    const replyTimeout = () => (Date.now() < quickUntil ? Math.min(1000 * 2 ** Math.max(0, tries - 1), 5000) : 5000)
    // The server applies language requests in the order it answers them, which is not always
    // the order they were sent. Seen live: Meet's "captions off", then our resubscription, then
    // the reply to ours, then the reply to Meet's off. The off was applied last and stopped the
    // stream, but our reply said live, so the feed sat frozen until the user toggled CC again.
    // So: remember when each Meet request was sent, and when Meet's off is answered after a
    // later-sent request was already answered, that later request was overridden: ask again.
    // (A send counter, not a clock: ours can go out in the same millisecond as Meet's off.)
    const meetSent = new Map() // Meet's request seq -> { off, lang, at: send order }
    let sends = 0 // send order of every language request seen (ours and Meet's)
    let ourSend = 0 // send order of our pending request
    let answeredSentAt = 0 // newest send order among answered requests
    let offAt = 0 // Meet's "captions off" sent and not yet answered (see the captions handler)
    let meetOnOrder = 0 // send order of Meet's latest CC request in our language
    let ourAnsweredOrder = 0 // send order of our latest answered request
    let channel = 0 // bumped on every dc-open/dc-close: timers from an older channel do nothing
    // Our requests on this channel not answered yet: seq -> { at: send order, lang }. Meet may
    // answer an earlier one after we retried (and never the retry), so a reply to any of them
    // counts, if it asked for the language wanted now and went out after Meet's latest
    // "captions off" or CC request in another language (either overrides anything sent before it).
    const ours = new Map()
    let overrideOrder = 0 // send order of Meet's latest "captions off" or other-language request

    function request() {
      // Out of tries with no reply (e.g. a code Meet doesn't take): stop holding back captions
      // in Meet's own language, so a bad choice can't leave the call with nothing.
      if (tries >= 5 && !pending) switching = false
      if (!want || !open || flowing || pending || tries >= 5) return
      pending = ++seq
      sentAt = Date.now()
      ourSend = ++sends
      tries++
      asked = wanted()
      ours.set(pending, { at: ourSend, lang: asked })
      if (ours.size > 20) ours.delete(ours.keys().next().value)
      const buf = P.encodeLanguage(pending, asked).buffer
      toPage({ type: "dc-send", label: "captions_v2", buf })
    }

    function stopped() {
      if (flowing) epoch++
      flowing = false
      pending = 0
    }

    async function names(bytes) {
      try {
        if (isGzip(bytes, 0)) bytes = await gunzip(bytes)
        else if (isGzip(bytes, 3)) bytes = await gunzip(bytes.subarray(3))
        for (const [device, name] of P.findDeviceNames(bytes)) onName(device, name)
      } catch {}
    }

    return {
      handle(m) {
        if (m.label === "collections") {
          if (m.type === "dc-msg" && m.dir === "in") names(new Uint8Array(m.buf))
          return
        }
        if (m.label !== "captions_v2") return
        if (m.type === "dc-open") {
          open = true
          channel++
          ours.clear()
          offAt = 0
          quickUntil = 0
          stopped()
          tries = 0
          request()
        } else if (m.type === "dc-close") {
          open = false
          channel++
          ours.clear()
          offAt = 0
          quickUntil = 0
          stopped()
        } else if (m.type === "dc-sent") {
          if (!m.ok) pending = 0
        } else if (m.type === "dc-msg") {
          const bytes = new Uint8Array(m.buf)
          if (m.dir === "out") {
            const d = P.decodeOutgoing(bytes)
            if (!d || d.kind !== "language" || d.seq >= OWN_SEQ) return
            meetSent.set(d.seq, { off: !d.lang, lang: d.lang, at: ++sends })
            if (meetSent.size > 50) meetSent.delete(meetSent.keys().next().value)
            if (d.lang) {
              // A new subscription, even while ours flows: its utterance ids may start again (I4).
              epoch++
              if (sameLang(d.lang, wanted())) {
                meetOnOrder = sends
                flowing = true
                switching = false // the live subscription is in our language now (review M2)
              } else {
                // Meet's CC wants another language: ours wins, ask again.
                overrideOrder = sends
                switching = true
                flowing = false
                pending = 0
                tries = 0
                request()
              }
            } else {
              // Meet turned CC off, which stops the stream for this page too: ask again.
              stopped()
              tries = 0
              quickUntil = Date.now() + QUICK_MS
              offAt = Date.now()
              const offOrder = sends
              overrideOrder = sends
              const offChannel = channel
              setTimeout(() => {
                if (channel !== offChannel) return // the channel closed or reopened since
                // Unless Meet turned CC back on since, or a request of ours sent after the off
                // was answered (either subscription is then live), a "live" feed since the off
                // can only come from leftover captions, which also trail the server's reply to
                // the off (seen live): ask regardless.
                if (meetOnOrder < offOrder && ourAnsweredOrder < offOrder) flowing = false
                request()
              }, 300)
            }
          } else {
            const d = P.decodeIncoming(bytes)
            if (!d) return
            if (d.kind === "reply" && ours.has(d.seq)) {
              const req = ours.get(d.seq)
              ours.delete(d.seq)
              if (!sameLang(req.lang, wanted())) {
                // Replies come in the order the server applied the requests: one for another
                // language while ours is live means the server switched away from ours. Ask again.
                if (flowing) {
                  stopped()
                  switching = true
                  tries = 0
                  request()
                }
                return
              }
              if (req.at < overrideOrder) return
              pending = 0
              tries = 0
              epoch++
              flowing = true
              switching = false
              answeredSentAt = Math.max(answeredSentAt, req.at)
              ourAnsweredOrder = req.at
            } else if (d.kind === "reply" && meetSent.has(d.seq)) {
              const req = meetSent.get(d.seq)
              meetSent.delete(d.seq)
              if (req.off) offAt = 0 // the server has applied it
              const otherLang = !req.off && !sameLang(req.lang, wanted())
              if ((req.off || otherLang) && answeredSentAt > req.at) {
                // Meet's off, or its request for another language, was applied after a request
                // sent later (see meetSent above): it overrode ours.
                if (otherLang) switching = true
                stopped()
                tries = 0
                quickUntil = Date.now() + QUICK_MS
                request()
              }
              answeredSentAt = Math.max(answeredSentAt, req.at)
            } else if (d.kind === "captions") {
              lastCaptionAt = m.t
              const lang = wanted()
              for (const u of d.utterances) {
                if (switching && u.lang && !sameLang(u.lang, lang)) continue
                // Captions we keep prove the stream is live, even if our request was never
                // answered (Meet doesn't answer one made while a subscription is already live).
                // Without this, every silence over 30 s looked like a dead feed and forced CC on.
                // Not between Meet's "captions off" and the server's reply to it: captions then
                // were already on their way, and the stream is about to stop (seen live: one
                // marked the feed live, our resubscription was skipped, and the feed froze).
                const offInFlight = offAt && Date.now() - offAt < 5000
                if (!flowing && !offInFlight && (!switching || (u.lang && sameLang(u.lang, lang)))) {
                  flowing = true
                  switching = false
                  pending = 0
                  tries = 0
                }
                onUtterance({ ...u, epoch }, m.t)
              }
            }
          }
        }
      },
      start() {
        want = true
        tries = 0
        request()
      },
      stop() {
        want = false
      },
      // The chosen language changed: ask for it now, even while captions flow.
      languageChanged() {
        if (sameLang(asked, wanted())) return
        switching = true
        flowing = false
        pending = 0
        tries = 0
        request()
      },
      tick() {
        if (pending && Date.now() - sentAt >= replyTimeout()) pending = 0 // no reply: try again
        request()
      },
      active: () => flowing || Date.now() - lastCaptionAt < 30000,
    }
  }

  // Name on each participant tile, keyed by the same device id the caption stream uses. One
  // person can have several tiles (camera and "Alice (Presentation)"): one name per id, the
  // shortest, so it doesn't flip between tiles (transcript M10). Only a presentation suffix is
  // removed; "Alice (she/her)" or "Bob (Acme)" is the person's name as shown and is kept.
  const PRESENTING = /\s*\((?:[^()]*\s)?(?:presentation|presenting|präsentation|présentation|presentación|apresentação|presentazione|presentatie|prezentacja|презентация|bản trình bày|đang trình bày|プレゼンテーション|演示|簡報|简报|프레젠테이션|발표|การนำเสนอ)(?:\s[^()]*)?\)$/i
  function participantNames() {
    const byId = new Map()
    for (const tile of document.querySelectorAll("[data-participant-id]")) {
      const id = tile.getAttribute("data-participant-id")
      const span = [...tile.querySelectorAll("span.notranslate")].find((s) => !s.children.length && text(s))
      if (!id || !span) continue
      const name = text(span).replace(PRESENTING, "") || text(span)
      const had = byId.get(id)
      if (!had || name.length < had.length || (name.length === had.length && name < had)) byId.set(id, name)
    }
    return [...byId]
  }

  const adapter = {
    id: "google-meet",
    name: "Google Meet",
    matches: (loc) => loc.hostname === "meet.google.com",
    captionContainer: '[role="region"][aria-label="Captions"]',
    // The element main.js watches for caption changes (also found in non-English UIs).
    captionRoot: captionRegion,
    createCaptionStream,
    participantNames,

    inCall() {
      return Boolean(document.querySelector('button[aria-label="Leave call"]') || icon("call_end"))
    },

    title() {
      const named = document.querySelector("[data-meeting-title]")?.getAttribute("data-meeting-title")
      if (named) return named
      const t = document.title.replace(/^Meet\s*[-–]\s*/, "").trim()
      if (t && t !== "Meet") return t
      const code = location.pathname.match(/([a-z]{3}-[a-z]{4}-[a-z]{3})/)
      return code ? code[1] : ""
    },

    /**
     * true = muted, false = live, undefined = can't tell (the mic is then not recorded).
     * Meet's mic button carries data-is-muted and a "mic"/"mic_off" icon in every UI language
     * (the camera button has data-is-muted too, so the icon picks the right one). The English
     * labels are only a fallback.
     */
    selfMuted() {
      const v = micButton()?.getAttribute("data-is-muted")
      if (v === "true" || v === "false") return v === "true"
      if (document.querySelector('button[aria-label^="Turn on microphone"]')) return true
      if (document.querySelector('button[aria-label^="Turn off microphone"]')) return false
      return undefined
    },

    /** The control that mutes/unmutes you (a press on it closes the mic gate at once). */
    micToggle() {
      return micButton() || document.querySelector('button[aria-label^="Turn on microphone"], button[aria-label^="Turn off microphone"]')
    },

    captionsOn() {
      return Boolean(captionRegion())
    },

    // CC on. Meet's call bar has a "Captions and translation" tray (2026-11) holding "Turn on
    // captions"; older bars have that button directly. Last resort: Meet's "c" shortcut.
    enableCaptions() {
      const turnOn = () => document.querySelector('button[aria-label^="Turn on captions"]') || icon("closed_caption_off")?.closest("button")
      const direct = turnOn()
      if (direct) return direct.click()
      const tray = document.querySelector('button[aria-label="Captions and translation"]') || icon("translate_cc")?.closest("button")
      if (!tray) return document.dispatchEvent(new KeyboardEvent("keydown", { key: "c", code: "KeyC", bubbles: true }))
      tray.click()
      // The tray's content loads lazily (about 2 s the first time): wait for the button.
      let tries = 0
      const press = () => {
        const btn = turnOn()
        if (btn) btn.click()
        else if (++tries < 20) setTimeout(press, 250)
      }
      setTimeout(press, 250)
    },

    captionRows() {
      const region = captionRegion()
      if (!region) return []
      const me = selfName()
      const rows = []
      // Each spoken block is a direct child holding [avatar + name] and [caption text].
      for (const row of region.children) {
        if (row.querySelector("button") || row.children.length < 2) continue
        const nameEl = row.firstElementChild
        const textEl = row.lastElementChild
        let speaker = text(nameEl.querySelector("span") || nameEl)
        const said = text(textEl)
        if (!said) continue
        if (me && speaker === "You") speaker = me
        rows.push({ key: row, speaker, text: said })
      }
      return rows
    },

    hints: {
      captionsOff: "Turn on captions in Meet (CC button, or press c) so the transcript can be captured.",
    },
  }

  CS.adapters = CS.adapters || []
  CS.adapters.push(adapter)
})()
