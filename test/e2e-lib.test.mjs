import test from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { X509Certificate } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { DEFAULT_CHROME, chromePath, requireTools, slowFactor, waitFor, selfSignedCert, pickSuites } from "./e2e/lib.mjs"

// The shared e2e helpers (test/e2e/lib.mjs) and the runner (test/e2e/all.mjs), without a browser.
const root = fileURLToPath(new URL("..", import.meta.url))

test("DEFAULT_CHROME is the Chromium under ~/.hermes/tools", () => {
  assert.equal(DEFAULT_CHROME, path.join(os.homedir(), ".hermes/tools/chromium-1208/chrome-linux64/chrome"))
})

test("chromePath: CHROME set and present is returned", () => {
  assert.equal(chromePath({ env: { CHROME: "/x/chrome" }, exists: (p) => p === "/x/chrome" }), "/x/chrome")
})

test("chromePath: CHROME set but absent throws naming it", () => {
  assert.throws(() => chromePath({ env: { CHROME: "/x/chrome" }, exists: () => false }), /CHROME=\/x\/chrome does not exist/)
})

test("chromePath: CHROME unset uses the default when it is there", () => {
  assert.equal(chromePath({ env: {}, exists: (p) => p === DEFAULT_CHROME }), DEFAULT_CHROME)
})

test("chromePath: CHROME unset and no default Chromium throws, telling how to set CHROME", () => {
  assert.throws(() => chromePath({ env: {}, exists: () => false }), (e) =>
    e.message === `No Chromium at ${DEFAULT_CHROME}. Set CHROME=/path/to/chrome (Chromium or Chrome for Testing; branded Chrome 137+ ignores --load-extension).`)
})

test("requireTools names every missing tool in one message", () => {
  assert.throws(() => requireTools(["openssl", "ffmpeg", "ffprobe"], { has: (n) => n === "openssl" }), (e) => e.message === "Missing on PATH: ffmpeg, ffprobe")
})

test("requireTools returns when everything is there", () => {
  assert.equal(requireTools(["openssl", "ffmpeg", "ffprobe"], { has: () => true }), undefined)
})

test("requireTools looks tools up on PATH by default", () => {
  assert.equal(requireTools(["node"]), undefined)
  assert.throws(() => requireTools(["callscribe-no-such-tool"]), (e) => e.message === "Missing on PATH: callscribe-no-such-tool")
})

test("slowFactor: load per core, clamped to 1..4", () => {
  assert.equal(slowFactor({ env: {}, load: 2, cpus: 8 }), 1)
  assert.equal(slowFactor({ env: {}, load: 24, cpus: 8 }), 3)
  assert.equal(slowFactor({ env: {}, load: 80, cpus: 8 }), 4)
})

test("slowFactor: E2E_SLOW wins, and must be a number of 1 or more", () => {
  assert.equal(slowFactor({ env: { E2E_SLOW: "2.5" }, load: 80, cpus: 8 }), 2.5)
  assert.throws(() => slowFactor({ env: { E2E_SLOW: "0" } }), (e) => e.message === 'E2E_SLOW must be a number of 1 or more, got "0"')
  assert.throws(() => slowFactor({ env: { E2E_SLOW: "abc" } }), (e) => e.message === 'E2E_SLOW must be a number of 1 or more, got "abc"')
})

test("waitFor returns the first truthy value", async () => {
  let n = 0
  assert.equal(await waitFor(() => (++n >= 3 ? "ready" : 0), 5000, 1, 1), "ready")
  assert.equal(n, 3)
  assert.deepEqual(await waitFor(async () => ({ ok: true }), 100, 10, 1), { ok: true })
})

test("waitFor stretches its deadline by the factor, then returns null", async () => {
  let calls = 0
  const t0 = Date.now()
  const v = await waitFor(() => { calls++; return false }, 40, 10, 3)
  const took = Date.now() - t0
  assert.equal(v, null)
  assert.ok(took >= 119, `gave up after ${took} ms; a 40 ms deadline stretched 3 times is 120 ms`)
  assert.ok(calls > 4, `${calls} calls in ${took} ms`)
})

test("selfSignedCert writes a key and certificate for the name", () => {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "callscribe-cert-"))
  try {
    const { key, cert } = selfSignedCert(dir, "app.slack.com")
    assert.match(fs.readFileSync(key, "utf8"), /PRIVATE KEY/)
    assert.match(fs.readFileSync(cert, "utf8"), /BEGIN CERTIFICATE/)
    assert.match(new X509Certificate(fs.readFileSync(cert)).subject, /CN=app\.slack\.com/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("pickSuites: no names gives the nine default suites in order", () => {
  assert.deepEqual(pickSuites([]).map((s) => s.name), ["slack", "muted-alone", "webaudio", "meet-timing", "overlay", "recorder", "export", "upgrade", "storage"])
})

test("pickSuites: crash is picked only by name", () => {
  const s = pickSuites(["crash"])
  assert.equal(s.length, 1)
  assert.equal(s[0].name, "crash")
})

test("pickSuites: an unknown name throws and lists the suites", () => {
  assert.throws(() => pickSuites(["nope"]), /Unknown e2e suite "nope"\. Suites: slack, muted-alone, webaudio, meet-timing, overlay, recorder, export, upgrade, storage, crash/)
})

test("every suite's script exists", () => {
  for (const s of pickSuites([...pickSuites([]).map((x) => x.name), "crash"])) assert.ok(fs.existsSync(path.join(root, s.script)), s.script)
})

test("package.json: npm run e2e and e2e:crash go through all.mjs", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"))
  assert.equal(pkg.scripts.e2e, "node test/e2e/all.mjs")
  assert.equal(pkg.scripts["e2e:crash"], "node test/e2e/all.mjs crash")
})

// all.mjs checks before any suite starts: one line and exit 2, no stack trace.
const runAll = (args, env) => spawnSync(process.execPath, [path.join(root, "test/e2e/all.mjs"), ...args], { env: { ...process.env, ...env }, encoding: "utf8", timeout: 20000 })

test("all.mjs: no Chromium is one line and exit 2, before any suite starts", () => {
  const r = runAll([], { CHROME: "/nonexistent/chrome" })
  assert.equal(r.status, 2)
  assert.equal(r.stderr.trim(), "CHROME=/nonexistent/chrome does not exist")
  assert.doesNotMatch(r.stdout, /PASS|FAIL/)
})

test("all.mjs: a missing tool is one line and exit 2, before any suite starts", () => {
  const empty = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "callscribe-path-"))
  try {
    const r = runAll(["slack"], { CHROME: process.execPath, PATH: empty })
    assert.equal(r.status, 2)
    assert.equal(r.stderr.trim(), "Missing on PATH: openssl, ffmpeg, ffprobe")
    assert.doesNotMatch(r.stdout, /PASS|FAIL/)
  } finally {
    fs.rmSync(empty, { recursive: true, force: true })
  }
})

test("all.mjs: an unknown suite is one line and exit 2", () => {
  const r = runAll(["nope"], { CHROME: process.execPath })
  assert.equal(r.status, 2)
  assert.match(r.stderr.trim(), /^Unknown e2e suite "nope"\. Suites: /)
})
