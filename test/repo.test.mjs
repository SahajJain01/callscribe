import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync, existsSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { join } from "node:path"

// Checks on the repository itself: package.json, manifest.json and the files they name.
const root = fileURLToPath(new URL("..", import.meta.url))
const readJson = (name) => JSON.parse(readFileSync(join(root, name), "utf8"))
const pkg = readJson("package.json")
const manifest = readJson("manifest.json")

test("package.json: the test script names the test files and silences the typeless-package warning", () => {
  assert.equal(pkg.scripts.test, "node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test test/*.test.cjs test/*.test.mjs")
})

test("package.json: engines.node is >=22.15", () => {
  assert.equal(pkg.engines?.node, ">=22.15")
})

test("manifest.json and package.json carry the same version", () => {
  assert.equal(manifest.version, pkg.version)
})

test("every file manifest.json names exists", () => {
  const named = [
    ...manifest.content_scripts.flatMap((cs) => cs.js),
    manifest.background.service_worker,
    manifest.action.default_popup,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
  ]
  assert.ok(named.length > 10, `only ${named.length} paths found`)
  const missing = named.filter((p) => !existsSync(join(root, p)))
  assert.deepEqual(missing, [])
})

test("every src file parses", () => {
  const files = readdirSync(join(root, "src"), { recursive: true }).filter((f) => f.endsWith(".js"))
  assert.ok(files.length > 0)
  const failed = []
  for (const f of files) {
    const r = spawnSync(process.execPath, ["--check", join(root, "src", f)], { encoding: "utf8" })
    if (r.status !== 0) failed.push(`${f}: ${r.stderr}`)
  }
  assert.deepEqual(failed, [])
})
