import { getChunks } from "../shared/db.js"

// Every URL handed out is freed 15 minutes after it was made, on its own timer, unless the
// worker asks sooner: a worker Chrome suspended or restarted never asks.
const REVOKE_AFTER_MS = 15 * 60 * 1000
const timers = new Map() // url -> its revoke timer

function revoke(url) {
  clearTimeout(timers.get(url))
  timers.delete(url)
  URL.revokeObjectURL(url)
}

// Only the service worker talks to this page: nothing from a tab (content scripts), nothing
// from another extension.
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || msg.target !== "offscreen" || sender.tab || sender.id !== chrome.runtime.id) return false
  if (msg.type === "make-url") {
    getChunks(msg.id)
      .then((rows) => {
        if (!rows.length) return reply({ error: "no chunks" })
        const mime = (rows[0].mime || "audio/webm").split(";")[0]
        const blob = new Blob(rows.map((r) => r.bytes), { type: mime })
        const url = URL.createObjectURL(blob)
        timers.set(url, setTimeout(() => revoke(url), REVOKE_AFTER_MS))
        reply({ url, mime, size: blob.size })
      })
      .catch((e) => reply({ error: String(e) }))
    return true
  }
  if (msg.type === "revoke") {
    revoke(msg.url)
    reply({ ok: true })
  }
  return false
})
