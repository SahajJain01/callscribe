// Runs the e2e suites one after another and reports each: a failing suite never stops the run.
// Usage: node test/e2e/all.mjs [suite...]   (no names: every suite but crash; see SUITES in lib.mjs)
// Environment: CHROME=/path/to/chrome, E2E_SLOW=<1..> (how much longer polls may wait; default
// the load average per core, 1 to 4). The environment is passed to each suite unchanged.
import { spawn } from "node:child_process"
import os from "node:os"
import path from "node:path"
import { chromePath, pickSuites, requireTools, slowFactor } from "./lib.mjs"

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..")

let suites, chrome, factor
try {
  suites = pickSuites(process.argv.slice(2))
  chrome = chromePath()
  requireTools([...new Set(suites.flatMap((s) => s.tools))])
  factor = slowFactor()
} catch (e) {
  console.error(e.message)
  process.exit(2)
}
console.log("Chromium:", chrome)
console.log("slow factor:", process.env.E2E_SLOW !== undefined ? `${factor} (E2E_SLOW)` : `${factor.toFixed(2)} (load ${os.loadavg()[0].toFixed(1)} on ${os.availableParallelism()} cores; each poll re-reads it)`)

const results = []
for (const s of suites) {
  console.log(`\n==== ${s.name}: node ${s.script}${Object.entries(s.env).map(([k, v]) => ` ${k}=${v}`).join("")}\n`)
  const t0 = Date.now()
  const code = await new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(root, s.script)], { stdio: "inherit", env: { ...process.env, ...s.env } })
    child.on("error", (e) => { console.error(e.message); resolve(1) })
    child.on("exit", (c, signal) => resolve(signal ? signal : c))
  })
  results.push({ name: s.name, pass: code === 0, secs: Math.round((Date.now() - t0) / 1000) })
}

console.log("")
for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name}  (${r.secs} s)`)
const passed = results.filter((r) => r.pass).length
console.log(`E2E: ${passed} of ${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
