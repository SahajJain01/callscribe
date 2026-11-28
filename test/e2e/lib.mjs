// Helpers every e2e suite shares: where Chromium is, which tools must be on PATH, the
// self-signed certificate for the fixture servers, and polling that stretches on a busy
// machine. Importing this file does nothing by itself.
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

export const DEFAULT_CHROME = path.join(os.homedir(), ".hermes/tools/chromium-1208/chrome-linux64/chrome")

// CHROME when set, else the default Chromium. Either must exist.
export function chromePath({ env = process.env, exists = fs.existsSync } = {}) {
  if (env.CHROME) {
    if (!exists(env.CHROME)) throw new Error(`CHROME=${env.CHROME} does not exist`)
    return env.CHROME
  }
  if (!exists(DEFAULT_CHROME)) throw new Error(`No Chromium at ${DEFAULT_CHROME}. Set CHROME=/path/to/chrome (Chromium or Chrome for Testing; branded Chrome 137+ ignores --load-extension).`)
  return DEFAULT_CHROME
}

function onPath(name) {
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    if (!dir) continue
    try { fs.accessSync(path.join(dir, name), fs.constants.X_OK); return true } catch {}
  }
  return false
}

// Throws one message naming every tool that is not on PATH.
export function requireTools(names, { has = onPath } = {}) {
  const missing = names.filter((n) => !has(n))
  if (missing.length) throw new Error(`Missing on PATH: ${missing.join(", ")}`)
}

// How many times longer polls may wait: E2E_SLOW, else the load average per core, 1 to 4.
export function slowFactor({ env = process.env, load = os.loadavg()[0], cpus = os.availableParallelism() } = {}) {
  if (env.E2E_SLOW !== undefined) {
    const f = Number(env.E2E_SLOW)
    if (!Number.isFinite(f) || f < 1) throw new Error(`E2E_SLOW must be a number of 1 or more, got "${env.E2E_SLOW}"`)
    return f
  }
  return Math.min(4, Math.max(1, load / cpus))
}

// A plain delay: never stretched (it paces a scenario, it does not wait for one).
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Polls fn until it returns something truthy, for at most ms * factor; null if it never does.
export async function waitFor(fn, ms, step = 500, factor = slowFactor()) {
  for (const end = Date.now() + ms * factor; Date.now() < end; await sleep(step)) { const v = await fn(); if (v) return v }
  return null
}

// A one-day self-signed certificate for commonName, written to dir: { key, cert } file paths.
export function selfSignedCert(dir, commonName) {
  const key = path.join(dir, "key.pem")
  const cert = path.join(dir, "cert.pem")
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", `/CN=${commonName}`,
    "-keyout", key, "-out", cert], { stdio: "ignore" })
  return { key, cert }
}

// For a suite's first lines: the Chromium to use, after checking it and the tools the suite runs.
// A missing one prints its one-line message and exits 2 (no stack trace).
export function preflight(tools = []) {
  try {
    requireTools(tools)
    return chromePath()
  } catch (e) {
    console.error(e.message)
    process.exit(2)
  }
}

// Every e2e suite, in the order npm run e2e runs them. crash takes about 5 minutes and runs
// only by name. tools: what the suite runs besides Chromium (all.mjs checks them up front).
export const SUITES = [
  { name: "slack", script: "test/e2e/run.mjs", env: {}, tools: ["openssl", "ffmpeg", "ffprobe"] },
  { name: "muted-alone", script: "test/e2e/run.mjs", env: { SCENARIO: "muted-alone" }, tools: ["openssl", "ffmpeg", "ffprobe"] },
  { name: "webaudio", script: "test/e2e/run.mjs", env: { SCENARIO: "webaudio" }, tools: ["openssl", "ffmpeg", "ffprobe"] },
  { name: "meet-timing", script: "test/e2e/meet-timing.mjs", env: {}, tools: ["openssl"] },
  { name: "overlay", script: "test/e2e/overlay.mjs", env: {}, tools: [] },
  { name: "recorder", script: "test/e2e/recorder.mjs", env: {}, tools: ["openssl", "ffmpeg"] },
  { name: "export", script: "test/e2e/export.mjs", env: {}, tools: ["openssl"] },
  { name: "upgrade", script: "test/e2e/upgrade.mjs", env: {}, tools: [] },
  { name: "storage", script: "test/e2e/storage.mjs", env: {}, tools: [] },
  { name: "crash", script: "test/e2e/crash.mjs", env: {}, tools: ["openssl"], optional: true },
]

// The suites named, in the order given; none named: every suite but the optional ones.
export function pickSuites(names) {
  if (!names.length) return SUITES.filter((s) => !s.optional)
  return names.map((n) => {
    const s = SUITES.find((x) => x.name === n)
    if (!s) throw new Error(`Unknown e2e suite "${n}". Suites: ${SUITES.map((x) => x.name).join(", ")}`)
    return s
  })
}
