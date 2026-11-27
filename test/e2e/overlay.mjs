// runtime I3 + overlay minors, measured in a real browser: the overlay (src/content/overlay.js)
// on a plain page in headless Chromium, fed a 2,000-line call the way main.js feeds it.
// - expanding mounts a bounded window of rows, and expanding, refreshing and each wheel step
//   while scrolling back stay within a main-thread CPU budget (wall times are only reported)
// - the whole call can still be scrolled back to (the rendered window extends on scroll-up),
//   with follow-latest and "↓ latest"; a new line or older lines loading keep the view, and
//   rows on screen update in place
// - the card fits a 240x200 CSS px viewport and 300% zoom (426x219 CSS px), default top-centre
// - RTL pages: the overlay chrome stays ltr, caption text and names are dir=auto
// - a press on the transcript's scrollbar drags it and still keeps focus on the page
// No extension, no network. Screenshots go to <work>/*.png (path printed).
import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { preflight, sleep, waitFor } from "./lib.mjs"

const chrome = preflight()

const repo = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..")
const work = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "callscribe-overlay-"))
const N = Number(process.env.LINES || 2000)
const page = path.join(work, "call.html")
// attachShadow is opened for the test only, so the test can read the transcript it renders.
fs.writeFileSync(page, `<!doctype html><meta charset="utf-8">
<body style="margin:0; background:#123; height:3000px">
<input id="probe" placeholder="page input (focus probe)" style="margin:300px 20px">
<script>
  const real = Element.prototype.attachShadow
  Element.prototype.attachShadow = function (o) { const r = real.call(this, { ...o, mode: "open" }); window.__shadow = r; return r }
</script>
<script src="file://${repo}/src/content/overlay.js"></script>
`)

const proc = spawn(chrome, ["--headless=new", `--user-data-dir=${path.join(work, "profile")}`, "--no-first-run", "--window-size=1280,720",
  "--allow-file-access-from-files", "--remote-debugging-port=0", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] })
let ok = true
const check = (cond, label) => { console.log((cond ? "PASS " : "FAIL ") + label); ok = ok && cond }
const results = {}
try {
  const wsUrl = await new Promise((res, rej) => { let b = ""; proc.stderr.on("data", (d) => { b += d; const m = b.match(/DevTools listening on (ws:\S+)/); if (m) res(m[1]) }); setTimeout(() => rej(new Error(b)), 20000) })
  const ws = new WebSocket(wsUrl)
  await new Promise((r) => (ws.onopen = r))
  let id = 0
  const pending = new Map()
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } }
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
    const i = ++id
    const t = setTimeout(() => { pending.delete(i); rej(new Error(`CDP ${method} timed out after 30s`)) }, 30000)
    pending.set(i, (v) => { clearTimeout(t); res(v) })
    ws.send(JSON.stringify({ id: i, method, params, sessionId }))
  })
  const { result: { targetId } } = await send("Target.createTarget", { url: "file://" + page })
  const { result: { sessionId } } = await send("Target.attachToTarget", { targetId, flatten: true })
  const metrics = (width, height, deviceScaleFactor = 1) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor, mobile: false }, sessionId)
  await metrics(1280, 720)
  // Main-thread CPU time of the page (TaskDuration in thread ticks), in ms: unlike wall time, it
  // doesn't grow when a busy machine leaves the renderer waiting. A cost is the difference
  // around an action plus a settle, so the layout and paint it causes are counted.
  await send("Performance.enable", { timeDomain: "threadTicks" }, sessionId)
  const cpuMs = async () => {
    const r = await send("Performance.getMetrics", {}, sessionId)
    return r.result.metrics.find((m) => m.name === "TaskDuration").value * 1000
  }
  const SETTLE = 300
  // Budgets, ms of main-thread CPU. Calibrated 2026-11-28 at load 20-30 on 8 cores: worst of 5
  // runs 32 (first expand), 20 (re-expand), 50 (wheel step), 0.09 (quiet refresh), 0.83 (growing
  // live line). A wheel step's cost grows with the rows already mounted (11-19 ms at <= 300 rows,
  // 28-49 ms at 1,500-2,000): that is roadmap item 57 (scrolled-back hitch, Plan 6), which
  // tightens the wheel budget when it fixes it.
  const BUDGET = { expand: 60, reexpand: 35, quiet: 2, grown: 8, wheel: 90 }
  const WINDOW = 60 // src/content/overlay.js: the rows mounted on expanding
  const cpuCost = async (action) => {
    const a = await cpuMs()
    await action()
    await sleep(SETTLE)
    return +((await cpuMs()) - a).toFixed(2)
  }
  results.cpu = {}
  const ev = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId)
    if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails))
    return r.result && r.result.result && r.result.result.value
  }
  const shot = async (name) => {
    const s = await send("Page.captureScreenshot", { format: "png" }, sessionId)
    const f = path.join(work, name)
    fs.writeFileSync(f, Buffer.from(s.result.data, "base64"))
    console.log("screenshot:", f)
    return f
  }
  const mouse = async (x, y, kinds = ["mouseMoved", "mousePressed", "mouseReleased"]) => {
    for (const type of kinds) {
      await send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: type === "mouseMoved" ? 0 : 1 }, sessionId)
    }
  }
  for (let i = 0; i < 40 && !(await ev("Boolean(window.CallScribe && CallScribe.createOverlay && document.readyState === 'complete')")); i++) await sleep(250)

  // A 2,000-line call, ~17 s apart (about 9.5 hours of lines at that rate; it's the count that matters).
  await ev(`(() => {
    const T0 = Date.now() - ${N} * 17000 - 5000
    const who = ["Priya Raman", "Sam Okafor", "Alice", "Bob (Acme)"]
    const words = "we should ship the export fix today and keep the overlay cheap while the call runs for two hours".split(" ")
    const lines = []
    for (let i = 0; i < ${N}; i++) {
      const w = []
      for (let k = 0; k < 14 + (i % 9); k++) w.push(words[(i * 7 + k * 3) % words.length])
      lines.push({ speaker: who[i % who.length], text: "line " + i + " " + w.join(" "), start: T0 + i * 17000, end: T0 + i * 17000 + 9000, live: false })
    }
    lines[lines.length - 1].live = true
    window.__T0 = T0
    window.__lines = lines
    window.__state = (ls) => ({ platform: "google-meet", startedAt: T0, source: "feed", audio: "recording", micMuted: false, micRecorded: true, lines: ls, lastCaptionAt: Date.now() })
    window.__long = []
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push({ at: e.startTime, ms: e.duration }) }).observe({ type: "longtask", buffered: true })
    // Times the click handler that expands the card, including the layout it forces.
    window.__handler = []
    let t = 0
    addEventListener("pointerup", () => { t = performance.now() }, true)
    addEventListener("pointerup", () => { if (t) window.__handler.push(performance.now() - t); t = 0 })
    document.getElementById("probe").focus()
    window.__ov = CallScribe.createOverlay({ doc: document, storage: null, onCaptionLanguage: (code) => { window.__picked = code } })
    window.__ov.update(window.__state(lines))
    return true
  })()`)
  await sleep(300)
  // Per-update cost: same lines (a quiet heartbeat), then a new array with the live line grown
  // (what main.js passes when a caption changes).
  // Each kind is 40 updates in one task; its CPU cost is reported per update (the mean).
  // The wall-clock figures are reported too, not asserted.
  await ev(`(() => {
    window.__runs = (fn, n) => { const ts = []; for (let i = 0; i < n; i++) { const a = performance.now(); fn(i); document.body.offsetHeight; ts.push(performance.now() - a) } ts.sort((a, b) => a - b); return { mean: +(ts.reduce((s, x) => s + x, 0) / n).toFixed(3), p95: +ts[Math.floor(n * 0.95)].toFixed(3), max: +ts[n - 1].toFixed(3) } }
    return true
  })()`)
  const UPDATES = 40
  const timeUpdates = async () => {
    let same, grown
    const sameCpu = await cpuCost(async () => { same = await ev(`(() => { const ls = window.__lines; return window.__runs(() => window.__ov.update(window.__state(ls)), ${UPDATES}) })()`) })
    const grownCpu = await cpuCost(async () => {
      grown = await ev(`(() => {
        const ls = window.__lines
        return window.__runs((i) => {
          const next = ls.slice()
          next[next.length - 1] = { ...ls[ls.length - 1], text: ls[ls.length - 1].text + " more" + i }
          window.__lines = next
          window.__ov.update(window.__state(next))
        }, ${UPDATES})
      })()`)
    })
    return { same, grown, cpu: { same: +(sameCpu / UPDATES).toFixed(3), grown: +(grownCpu / UPDATES).toFixed(3) } }
  }
  results.collapsed = await timeUpdates()
  console.log("collapsed update ms (wall):", JSON.stringify({ same: results.collapsed.same, grown: results.collapsed.grown }))
  console.log("collapsed update CPU ms, mean of 40:", JSON.stringify(results.collapsed.cpu))
  check(results.collapsed.cpu.same < BUDGET.quiet, `collapsed refresh with ${N} lines is cheap (CPU ${results.collapsed.cpu.same} ms per update < ${BUDGET.quiet})`)

  // Expand with a real click on the pill.
  await ev("window.__long.length = 0, true")
  const pill = await ev(`(() => { const b = document.getElementById("callscribe-overlay").getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } })()`)
  results.cpu.expand = await cpuCost(() => mouse(pill.x, pill.y))
  console.log("first expand CPU ms:", results.cpu.expand)
  await sleep(500)
  const exp = await ev(`({ state: document.getElementById("callscribe-overlay").getAttribute("data-state"), handler: window.__handler.slice(), long: window.__long.slice(), focus: document.activeElement && document.activeElement.id, rows: __shadow.querySelectorAll(".row").length })`)
  results.expand = exp
  console.log("expand:", JSON.stringify(exp))
  check(exp.state === "expanded", "pill click expands the card")
  check(exp.focus === "probe", "expanding keeps focus on the page")
  // The first expansion also pays the card's one-off first layout. Re-expanding is the per-line part.
  check(exp.rows === Math.min(N, WINDOW), `expanding ${N} lines mounts ${Math.min(N, WINDOW)} rows (${exp.rows})`)
  check(results.cpu.expand < BUDGET.expand, `expanding ${N} lines the first time is cheap (CPU ${results.cpu.expand} ms < ${BUDGET.expand})`)
  const tailShown = await ev(`__shadow.querySelector(".log").textContent.includes("line ${N - 1} ")`)
  check(tailShown, "expanded card shows the latest line")
  const atBottom = await ev(`(() => { const l = __shadow.querySelector(".log"); return l.scrollHeight - l.scrollTop - l.clientHeight <= 24 })()`)
  check(atBottom, "expanded card follows the latest line")

  // Collapse and expand again, twice: collapsing unmounts the rows, re-expanding is short.
  const reexpand = []
  for (let r = 0; r < 2; r++) {
    const hd = await ev(`(() => { const b = __shadow.querySelector(".hd").getBoundingClientRect(); return { x: b.left + 40, y: b.top + 10 } })()`)
    await mouse(hd.x, hd.y)
    await sleep(300)
    const gone = await ev(`({ state: document.getElementById("callscribe-overlay").getAttribute("data-state"), rows: __shadow.querySelectorAll(".row").length })`)
    check(gone.state === "collapsed" && gone.rows === 0, `collapsing unmounts the transcript rows (${JSON.stringify(gone)})`)
    const p2 = await ev(`(() => { const b = document.getElementById("callscribe-overlay").getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } })()`)
    await ev("window.__handler.length = 0, true")
    const c = await cpuCost(() => mouse(p2.x, p2.y))
    ;(results.cpu.reexpand ||= []).push(c)
    reexpand.push(...(await ev("window.__handler")))
    const rows = await ev(`__shadow.querySelectorAll(".row").length`)
    check(rows === Math.min(N, WINDOW), `re-expanding mounts ${Math.min(N, WINDOW)} rows (${rows})`)
  }
  results.reexpand = reexpand
  console.log("re-expand CPU ms:", JSON.stringify(results.cpu.reexpand))
  console.log("re-expand handler ms (wall):", JSON.stringify(reexpand))
  check(results.cpu.reexpand.length === 2 && results.cpu.reexpand.every((ms) => ms < BUDGET.reexpand), `re-expanding ${N} lines is cheap (CPU ${results.cpu.reexpand.join(", ")} ms < ${BUDGET.reexpand})`)
  results.expanded = await timeUpdates()
  console.log("expanded update ms (wall):", JSON.stringify({ same: results.expanded.same, grown: results.expanded.grown }))
  console.log("expanded update CPU ms, mean of 40:", JSON.stringify(results.expanded.cpu))
  check(results.expanded.cpu.same < BUDGET.quiet, `expanded quiet refresh is cheap (CPU ${results.expanded.cpu.same} ms per update < ${BUDGET.quiet})`)
  check(results.expanded.cpu.grown < BUDGET.grown, `expanded refresh with a growing live line is cheap (CPU ${results.expanded.cpu.grown} ms per update < ${BUDGET.grown})`)

  // Scroll back through the whole call with the mouse wheel; every step stays cheap.
  await ev("window.__long.length = 0, true")
  const logBox = await ev(`(() => { const b = __shadow.querySelector(".log").getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, left: b.left, right: b.right, top: b.top, bottom: b.bottom } })()`)
  let reachedFirst = false
  let midShot = null
  const t0 = Date.now()
  for (let i = 0; i < 400 && !reachedFirst; i++) {
    const c = await cpuCost(() => send("Input.dispatchMouseEvent", { type: "mouseWheel", x: logBox.x, y: logBox.y, deltaX: 0, deltaY: -3000 }, sessionId))
    ;(results.cpu.wheel ||= []).push(c)
    ;(results.cpu.wheelRows ||= []).push(await ev(`__shadow.querySelectorAll(".row").length`))
    reachedFirst = await ev(`(() => { const l = __shadow.querySelector(".log"); return l.textContent.includes("line 0 ") && l.scrollTop === 0 })()`)
    if (!midShot && (await ev(`__shadow.querySelector(".log").textContent.includes("line ${Math.floor(N / 2)} ")`))) {
      await ev(`(() => { const r = [...__shadow.querySelectorAll(".row")].find((r) => r.textContent.includes("line ${Math.floor(N / 2)} ")); r.scrollIntoView({ block: "center" }); return true })()`)
      await sleep(100)
      midShot = await shot("expanded-2000-mid-call.png")
    }
  }
  results.scrollBack = { reachedFirst, ms: Date.now() - t0, long: await ev("window.__long.slice()") }
  console.log("scroll back:", JSON.stringify(results.scrollBack))
  console.log(`wheel step CPU ms: max ${Math.max(...results.cpu.wheel)} over ${results.cpu.wheel.length} steps`, JSON.stringify(results.cpu.wheel.map((c, i) => [c, results.cpu.wheelRows[i]])))
  check(reachedFirst, "the whole call can be scrolled back to its first line")
  const wheelMax = Math.max(...results.cpu.wheel)
  check(wheelMax < BUDGET.wheel, `each wheel step while scrolling back is cheap (CPU max ${wheelMax} ms over ${results.cpu.wheel.length} steps < ${BUDGET.wheel})`)
  const order = await ev(`(() => { const rs = [...__shadow.querySelectorAll(".row")].map((r) => +r.textContent.match(/line (\\d+) /)[1]); return rs.every((v, i) => v === rs[0] + i) && rs[0] === 0 && rs.at(-1) === ${N - 1} })()`)
  check(order, "rendered rows are the call in order, first to latest, no gaps")

  // The first row starting inside the log's box, and its top (page context).
  await ev(`(() => {
    window.__firstInView = () => { const l = __shadow.querySelector(".log"); const top = l.getBoundingClientRect().top + l.clientTop; const r = [...__shadow.querySelectorAll(".row")].find((r) => r.getBoundingClientRect().top >= top); return r && { row: r, top: r.getBoundingClientRect().top } }
    return true
  })()`)

  // Scrolled to the middle: a new line doesn't move the view, "↓ latest" shows and jumps back.
  const mid = await ev(`(() => { const l = __shadow.querySelector(".log"); l.scrollTop = Math.round((l.scrollHeight - l.clientHeight) / 2); return { top: l.scrollTop, rows: __shadow.querySelectorAll(".row").length } })()`)
  await sleep(200) // the scroll event (follow off) lands before the new line
  const midAnchor = await ev(`(() => { const a = window.__firstInView(); window.__anchor = a.row; return { top: a.top, text: a.row.textContent.slice(0, 40) } })()`)
  check(mid.top > 0 && mid.rows === N, `control: scrolled to the middle with every row mounted (scrollTop ${mid.top}, ${mid.rows} rows)`)
  await ev(`(() => { window.__lines = window.__lines.concat({ speaker: "Sam Okafor", text: "line ${N} new while scrolled up", start: Date.now(), end: Date.now(), live: true }); window.__ov.update(window.__state(window.__lines)); return true })()`)
  await sleep(100)
  const after = await ev(`(() => { const a = window.__firstInView(); return { top: __shadow.querySelector(".log").scrollTop, same: a.row === window.__anchor, rowTop: a.top, jump: !__shadow.querySelector(".jump").hidden } })()`)
  check(after.top === mid.top && after.same && Math.abs(after.rowTop - midAnchor.top) <= 1 && after.jump, `scrolled to the middle, a new line keeps the view (scrollTop ${mid.top} -> ${after.top}, first row "${midAnchor.text}" same: ${after.same}, top ${midAnchor.top} -> ${after.rowTop}) and shows "↓ latest"`)
  const jb = await ev(`(() => { const b = __shadow.querySelector(".jump").getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } })()`)
  await mouse(jb.x, jb.y)
  await sleep(200)
  const back = await ev(`(() => { const l = __shadow.querySelector(".log"); return { bottom: l.scrollHeight - l.scrollTop - l.clientHeight <= 24, latest: l.textContent.includes("line ${N} new"), jump: !__shadow.querySelector(".jump").hidden, focus: document.activeElement.id } })()`)
  check(back.bottom && back.latest && !back.jump && back.focus === "probe", `"↓ latest" jumps to the new line and keeps page focus (${JSON.stringify(back)})`)

  // Following again: the DOM doesn't keep growing with the call.
  await ev(`(() => { for (let i = 1; i <= 400; i++) { window.__lines = window.__lines.concat({ speaker: "Alice", text: "line " + (${N} + i) + " more talk", start: Date.now(), end: Date.now(), live: false }); window.__ov.update(window.__state(window.__lines)) } return true })()`)
  const follow = await ev(`(() => { const l = __shadow.querySelector(".log"); return { rows: __shadow.querySelectorAll(".row").length, bottom: l.scrollHeight - l.scrollTop - l.clientHeight <= 24, latest: l.textContent.includes("line ${N + 400} ") } })()`)
  results.followRows = follow.rows
  check(follow.bottom && follow.latest, "following: new lines keep the latest in view")
  check(follow.rows <= 400, `following: rows mounted stay bounded (${follow.rows} <= 400)`)

  // Rows on screen update in place (following): the live line goes final, a speaker is renamed,
  // a line is dropped.
  const inPlace = await ev(`(() => {
    const rows = () => [...__shadow.querySelectorAll(".row")]
    const push = (ls) => { window.__lines = ls; window.__ov.update(window.__state(ls)) }
    let ls = window.__lines.slice()
    ls[ls.length - 1] = { ...ls[ls.length - 1], live: true }
    push(ls)
    const lastRow = rows().at(-1)
    const liveCls = lastRow.className
    ls = ls.slice()
    ls[ls.length - 1] = { ...ls[ls.length - 1], live: false }
    push(ls)
    const final = { same: rows().at(-1) === lastRow, before: liveCls, cls: rows().at(-1).className }
    const third = rows().at(-3)
    ls = ls.slice()
    ls[ls.length - 3] = { ...ls[ls.length - 3], speaker: "Renamed Person" }
    push(ls)
    const renamed = { same: rows().at(-3) === third, name: third.querySelector("b").textContent }
    const n = rows().length
    ls = ls.slice()
    ls.splice(ls.length - 5, 1)
    push(ls)
    const texts = rows().slice(-10).map((r) => r.querySelector("span:not(.t)").textContent)
    const dropped = { before: n, after: rows().length, tail: texts.length === 10 && texts.every((t, i) => t === ls[ls.length - 10 + i].text) }
    return { final, renamed, dropped }
  })()`)
  results.inPlace = inPlace
  check(inPlace.final.before === "row live" && inPlace.final.same && inPlace.final.cls === "row", `rows on screen update in place: the live line going final keeps its row (${JSON.stringify(inPlace.final)})`)
  check(inPlace.renamed.same && inPlace.renamed.name === "Renamed Person:", `rows on screen update in place: a renamed speaker shows in the same row (${JSON.stringify(inPlace.renamed)})`)
  check(inPlace.dropped.after === inPlace.dropped.before - 1 && inPlace.dropped.tail, `rows on screen update in place: a dropped line leaves one row fewer, the last ten in order (${JSON.stringify(inPlace.dropped)})`)

  // Loading older lines keeps the row being read in place: re-expanded (WINDOW rows), scrolled
  // to 400 px, then to 290 px (near the top), which mounts the previous lines above it.
  for (const sel of [".hd", null]) {
    const b = await ev(sel ? `(() => { const b = __shadow.querySelector("${sel}").getBoundingClientRect(); return { x: b.left + 40, y: b.top + 10 } })()`
      : `(() => { const b = document.getElementById("callscribe-overlay").getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } })()`)
    await mouse(b.x, b.y)
    await sleep(300)
  }
  const older0 = await ev(`(() => { const l = __shadow.querySelector(".log"); l.scrollTop = 400; return { state: document.getElementById("callscribe-overlay").getAttribute("data-state"), rows: __shadow.querySelectorAll(".row").length, top: l.scrollTop } })()`)
  await sleep(200)
  const olderAnchor = await ev(`(() => { const a = window.__firstInView(); window.__anchor = a.row; return { top: a.top, text: a.row.textContent.slice(0, 40), rows: __shadow.querySelectorAll(".row").length } })()`)
  await ev(`(() => { __shadow.querySelector(".log").scrollTop = 290; return true })()`)
  const loaded = await waitFor(() => ev(`__shadow.querySelectorAll(".row").length > ${Math.min(N, WINDOW)}`), 5000, 100)
  await sleep(200)
  const older = await ev(`({ rows: __shadow.querySelectorAll(".row").length, connected: window.__anchor.isConnected, top: window.__anchor.getBoundingClientRect().top, scrollTop: __shadow.querySelector(".log").scrollTop })`)
  results.older = { older0, olderAnchor, older }
  check(older0.state === "expanded" && older0.rows === Math.min(N, WINDOW) && older0.top === 400 && olderAnchor.rows === older0.rows, `control: re-expanded with ${Math.min(N, WINDOW)} rows, scrolled to 400 px (${JSON.stringify(older0)})`)
  check(Boolean(loaded) && older.rows === Math.min(N, 2 * WINDOW), `control: scrolling near the top loads older lines (${older.rows} rows)`)
  const moved = +(older.top - olderAnchor.top).toFixed(2)
  check(older.connected && Math.abs(moved - 110) <= 2, `loading older lines keeps the row you were reading in place ("${olderAnchor.text}" moved ${moved} px for a 110 px scroll, scrollTop now ${older.scrollTop})`)

  // The transcript scrollbar: a press-drag on it scrolls and keeps page focus.
  // Scrolled to the middle first; aim at the middle of the thumb and drag it down.
  const sb = await ev(`(() => { const l = __shadow.querySelector(".log"); l.scrollTop = (l.scrollHeight - l.clientHeight) / 2; const b = l.getBoundingClientRect(); const th = Math.max(20, l.clientHeight * l.clientHeight / l.scrollHeight); return { x: b.left + l.clientLeft + l.clientWidth + (l.offsetWidth - l.clientWidth - l.clientLeft) / 2, y: b.top + l.clientTop + (l.clientHeight - th) * (l.scrollTop / (l.scrollHeight - l.clientHeight)) + th / 2, w: l.offsetWidth - l.clientWidth, top: l.scrollTop } })()`)
  await sleep(300) // let the compositor move the thumb before pressing it
  if (sb.w > 0) {
    await mouse(sb.x, sb.y, ["mouseMoved", "mousePressed"])
    for (let k = 1; k <= 5; k++) await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: sb.x, y: sb.y + k * 10, button: "left", buttons: 1 }, sessionId)
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: sb.x, y: sb.y + 50, button: "left", buttons: 0, clickCount: 1 }, sessionId)
    await sleep(200)
    const r = await ev(`({ top: __shadow.querySelector(".log").scrollTop, focus: document.activeElement.id, hit: window.__sbHit })`)
    check(r.top > sb.top && r.focus === "probe", `scrollbar drag scrolls the transcript (${sb.top} -> ${r.top}) and keeps page focus`)
  } else console.log("note: overlay scrollbars in this Chromium take no layout width; scrollbar drag not checked")

  // Fits small viewports and 300% zoom (1280x657 at 300% is 426x219 CSS px), default top-centre.
  const card = () => ev(`(() => { const c = __shadow.querySelector(".card").getBoundingClientRect(); return { left: c.left, right: c.right, top: c.top, bottom: c.bottom, vw: document.documentElement.clientWidth, vh: document.documentElement.clientHeight } })()`)
  const inside = (c) => c.left >= 0 && c.top >= 0 && c.right <= c.vw && c.bottom <= c.vh
  for (const [w, h, dsf, name] of [[240, 200, 1, "card-240x200.png"], [426, 219, 3, "card-300pct-zoom.png"]]) {
    await metrics(w, h, dsf)
    await sleep(300)
    const c = await card()
    results[name] = c
    check(inside(c), `card fits ${w}x${h} CSS px${dsf > 1 ? " at 300% zoom" : ""} (${JSON.stringify(c)})`)
    await shot(name)
  }
  await metrics(1280, 720)
  await sleep(200)

  // RTL page: the overlay's own layout stays ltr; captions and names pick their direction.
  await ev(`(() => { document.documentElement.dir = "rtl"; window.__lines = window.__lines.concat({ speaker: "مريم", text: "line ${N + 401} مرحبا بالجميع", start: Date.now(), end: Date.now(), live: false }); window.__ov.update(window.__state(window.__lines)); return true })()`)
  await sleep(100)
  const rtl = await ev(`(() => {
    const rows = [...__shadow.querySelectorAll(".row")]
    const last = rows.at(-1)
    return {
      card: getComputedStyle(__shadow.querySelector(".card")).direction,
      pill: getComputedStyle(__shadow.querySelector(".pill")).direction,
      log: getComputedStyle(__shadow.querySelector(".log")).direction,
      text: last.querySelector("span:not(.t)").getAttribute("dir"),
      name: last.querySelector("b").getAttribute("dir"),
      textBidi: getComputedStyle(last.querySelector("span:not(.t)")).unicodeBidi,
      pillText: __shadow.querySelector(".tail > span").getAttribute("dir"),
      pillName: __shadow.querySelector(".pill .sp").getAttribute("dir"),
    }
  })()`)
  results.rtl = rtl
  check(rtl.card === "ltr" && rtl.pill === "ltr" && rtl.log === "ltr", `RTL page: overlay chrome stays ltr (${JSON.stringify(rtl)})`)
  check(rtl.text === "auto" && rtl.name === "auto" && rtl.pillText === "auto" && rtl.pillName === "auto" && /isolate/.test(rtl.textBidi), "caption text and names are dir=auto, isolated")

  // Dead page link: the card's status row and (collapsed) the pill say to reload the tab.
  const dead = await ev(`(() => {
    window.__ov.update({ ...window.__state(window.__lines), pageLinkDead: true })
    const st = __shadow.querySelector(".st").textContent
    return { st: st.includes("audio broken: reload this tab"), pill: __shadow.querySelector(".pill .tail").textContent }
  })()`)
  check(dead.st && dead.pill === "Audio isn't recording in this tab. Reload the tab", `dead page link: status row and pill say to reload (${JSON.stringify(dead)})`)
  await shot("dead-link-card.png")

  // Caption language menu (Meet) and hint (Slack), in the Captions status row.
  await ev(`(() => {
    document.documentElement.dir = ""
    const langs = [["en-US", "English (US)"], ["vi-VN", "Tiếng Việt"], ["ja-JP", "日本語"]]
    const base = window.__state
    window.__state = (ls) => ({ ...base(ls), captionLanguage: { code: "vi-VN", options: langs }, captionHint: null })
    window.__ov.update(window.__state(window.__lines))
    return true
  })()`)
  await sleep(100)
  const menu = await ev(`(() => { const s = __shadow.querySelector(".st select"); if (!s) return null; window.__sel = s; const b = s.getBoundingClientRect(); return { value: s.value, n: s.options.length, label: s.options[s.selectedIndex].textContent, x: b.left + b.width / 2, y: b.top + b.height / 2 } })()`)
  check(Boolean(menu) && menu.value === "vi-VN" && menu.n === 3 && menu.label === "Tiếng Việt", `Meet: language menu in the status row shows the chosen language (${JSON.stringify(menu)})`)
  if (menu) {
    await mouse(menu.x, menu.y)
    await sleep(300)
    const after = await ev(`({ state: document.getElementById("callscribe-overlay").getAttribute("data-state"), focused: __shadow.activeElement === window.__sel })`)
    check(after.state === "expanded", `clicking the menu doesn't collapse the card (${JSON.stringify(after)})`)
    check(after.focused, "clicking the menu focuses it, so the dropdown can open (mousedown isn't cancelled)")
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }, sessionId)
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }, sessionId)
    const kept = await ev(`(() => { window.__ov.update(window.__state(window.__lines)); window.__ov.update(window.__state(window.__lines)); return __shadow.querySelector(".st select") === window.__sel })()`)
    check(kept, "overlay refreshes keep the same menu element (an open dropdown isn't torn down)")
    // I1: while the menu is in use, refreshes that change the status (a new line) leave it alone.
    await ev(`(() => { window.__sel.focus(); return true })()`)
    const busy = await ev(`(() => {
      for (let i = 0; i < 3; i++) {
        window.__lines = window.__lines.concat({ speaker: "Alice", text: "status change " + i, start: Date.now(), end: Date.now(), live: false })
        window.__ov.update(window.__state(window.__lines))
      }
      return { same: __shadow.querySelector(".st select") === window.__sel, connected: window.__sel.isConnected, focused: __shadow.activeElement === window.__sel }
    })()`)
    check(busy.same && busy.connected && busy.focused, `status changes while the menu is open don't detach or unfocus it (${JSON.stringify(busy)})`)
    const picked = await ev(`(() => { window.__sel.value = "ja-JP"; window.__sel.dispatchEvent(new Event("change", { bubbles: true })); return window.__picked })()`)
    check(picked === "ja-JP", `choosing a language calls onCaptionLanguage (${picked})`)
    // I2: after choosing, keyboard focus leaves the overlay (Meet's Space-to-unmute keeps working).
    const after2 = await ev(`({ shadowFocus: Boolean(__shadow.activeElement), active: document.activeElement && document.activeElement.id })`)
    check(!after2.shadowFocus && after2.active !== "callscribe-overlay", `choosing a language gives focus back to the page (${JSON.stringify(after2)})`)
    await ev(`(() => { window.__sel.focus(); return true })()`)
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }, sessionId)
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }, sessionId)
    check(!(await ev(`Boolean(__shadow.activeElement)`)), "Escape on the menu gives focus back to the page")
    const stale = await ev(`(() => { const st = __shadow.querySelector(".st").textContent; return st.includes(String(window.__lines.length)) })()`)
    check(stale, "the status row catches up once the menu is no longer in use")
    await shot("language-meet.png")
  }
  const odd = await ev(`(() => {
    const base = window.__state
    window.__ov.update({ ...base(window.__lines), captionLanguage: { code: "zh-TW", options: base(window.__lines).captionLanguage.options } })
    const s = __shadow.querySelector(".st select")
    return s && { value: s.value, label: s.options[s.selectedIndex] && s.options[s.selectedIndex].textContent }
  })()`)
  check(odd && odd.value === "zh-TW" && odd.label === "zh-TW", `a browser code outside the list is shown, not a blank menu (${JSON.stringify(odd)})`)
  await ev(`(() => {
    const base = window.__state
    window.__state = (ls) => ({ ...base(ls), platform: "slack-huddle", source: "cc", captionLanguage: null, captionHint: "Caption language: change it in Slack's huddle caption settings" })
    window.__ov.update(window.__state(window.__lines))
    return true
  })()`)
  await sleep(100)
  const slack = await ev(`({ select: Boolean(__shadow.querySelector(".st select")), hint: __shadow.querySelector(".st").textContent.includes("Slack's huddle caption settings") })`)
  check(!slack.select && slack.hint, `Slack: a hint, no menu (${JSON.stringify(slack)})`)
  await shot("language-slack.png")
} catch (e) {
  console.log("FAIL", e.stack || e)
  ok = false
} finally {
  proc.kill()
}
fs.writeFileSync(path.join(work, "results.json"), JSON.stringify(results, null, 2))
console.log("results:", path.join(work, "results.json"))
console.log(ok ? "OVERLAY OK" : "OVERLAY FAILED")
process.exit(ok ? 0 : 1)
