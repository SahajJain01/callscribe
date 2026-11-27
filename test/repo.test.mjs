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

test("manifest.json declares minimum_chrome_version 111", () => {
  assert.equal(manifest.minimum_chrome_version, "111")
})

test("every file manifest.json names exists", () => {
  const sections = {
    content_scripts: manifest.content_scripts.flatMap((cs) => cs.js),
    "background.service_worker": [manifest.background.service_worker],
    "action.default_popup": [manifest.action.default_popup],
    icons: Object.values(manifest.icons),
    "action.default_icon": Object.values(manifest.action.default_icon),
  }
  for (const [name, paths] of Object.entries(sections)) assert.ok(paths.length > 0 && paths.every(Boolean), `no paths read from ${name}`)
  const missing = Object.values(sections).flat().filter((p) => !existsSync(join(root, p)))
  assert.deepEqual(missing, [])
})

// ES modules (the worker, offscreen, popup and the shared files they import) begin a line with
// import or export; content and page scripts never do. Each file goes to Node on stdin with its
// type named: with a file path, Node 22 and 24 accept a broken module in this typeless package.
const isModule = (source) => /^(import|export)[\s{*]/m.test(source)
const syntaxError = (source) => {
  const type = isModule(source) ? "module" : "commonjs"
  const r = spawnSync(process.execPath, [`--input-type=${type}`, "--check"], { input: source, encoding: "utf8" })
  return r.status === 0 ? null : r.stderr.split("\n").filter(Boolean).slice(0, 4).join("\n")
}

test("the syntax check rejects a broken module and a broken script, and passes good ones", () => {
  assert.ok(syntaxError("export const a = 1\nconst b = ;\n"))
  assert.ok(syntaxError("import { x } from \"./x.js\"\nconst b = ;\n"))
  assert.ok(syntaxError("(() => {\n  const b = ;\n})()\n"))
  assert.equal(syntaxError("export const a = 1\n"), null)
  assert.equal(syntaxError("(() => {\n  const a = 1\n})()\n"), null)
})

test("every src file parses", () => {
  const files = readdirSync(join(root, "src"), { recursive: true }).filter((f) => f.endsWith(".js"))
  assert.ok(files.length > 0)
  const failed = []
  for (const f of files) {
    const err = syntaxError(readFileSync(join(root, "src", f), "utf8"))
    if (err) failed.push(`${f}: ${err}`)
  }
  assert.deepEqual(failed, [])
})
