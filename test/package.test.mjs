import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, existsSync, rmSync, readFileSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { tmpdir } from "node:os"
import { join, dirname } from "node:path"

// store/package.sh run in a throwaway git repo that holds this repo's script and a tiny extension.
const script = fileURLToPath(new URL("../store/package.sh", import.meta.url))
const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t",
  GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
}
// A git hook running npm test sets these; they would point the temp repos at the caller's repo.
for (const k of ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE", "GIT_OBJECT_DIRECTORY", "GIT_COMMON_DIR"]) delete gitEnv[k]

const run = (cwd, cmd, args, env = {}) => spawnSync(cmd, args, { cwd, encoding: "utf8", env: { ...gitEnv, ...env } })
const git = (cwd, ...args) => {
  const r = run(cwd, "git", args)
  assert.equal(r.status, 0, r.stderr)
  return r.stdout
}

function makeRepo(t, { pkgVersion = "9.9.9", init = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "callscribe-package-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const d of ["icons", "src", "store"]) mkdirSync(join(dir, d))
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ manifest_version: 3, version: "9.9.9" }))
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "x", version: pkgVersion }))
  writeFileSync(join(dir, "icons/16.png"), "png")
  writeFileSync(join(dir, "src/a.js"), "const a = 1\n")
  writeFileSync(join(dir, "LICENSE"), "MIT\n")
  copyFileSync(script, join(dir, "store/package.sh"))
  if (!init) return dir
  git(dir, "init", "-q")
  git(dir, "add", ".")
  git(dir, "commit", "-qm", "init")
  return dir
}

const pack = (dir, env) => run(dir, "sh", ["store/package.sh"], env)
const zipFiles = (zip) => {
  const r = spawnSync("unzip", ["-Z1", zip], { encoding: "utf8" })
  assert.equal(r.status, 0, r.stderr)
  return r.stdout.split("\n").filter((l) => l && !l.endsWith("/")).sort()
}

test("packages exactly the committed runtime files", (t) => {
  const dir = makeRepo(t)
  const r = pack(dir)
  assert.equal(r.status, 0, r.stderr)
  const zip = join(dir, "store/callscribe-9.9.9.zip")
  assert.deepEqual(zipFiles(zip), ["LICENSE", "icons/16.png", "manifest.json", "src/a.js"])
  assert.match(r.stdout, new RegExp(git(dir, "rev-parse", "--short", "HEAD").trim()))
  assert.match(r.stdout, /store\/callscribe-9\.9\.9\.zip/)
})

test("an untracked file is not shipped", (t) => {
  const dir = makeRepo(t)
  writeFileSync(join(dir, "src/stray.js"), "stray\n")
  const r = pack(dir)
  assert.equal(r.status, 0, r.stderr)
  assert.ok(!zipFiles(join(dir, "store/callscribe-9.9.9.zip")).includes("src/stray.js"))
})

test("an uncommitted edit stops the build", (t) => {
  const dir = makeRepo(t)
  writeFileSync(join(dir, "src/a.js"), "const a = 2\n")
  const r = pack(dir)
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /uncommitted/)
  assert.ok(!existsSync(join(dir, "store/callscribe-9.9.9.zip")))
})

test("manifest and package.json versions must match", (t) => {
  const dir = makeRepo(t, { pkgVersion: "9.9.8" })
  const r = pack(dir)
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /version/)
  assert.ok(!existsSync(join(dir, "store/callscribe-9.9.9.zip")))
})

test("OUT chooses where the zip goes", (t) => {
  const dir = makeRepo(t)
  const out = join(dir, "elsewhere")
  const r = pack(dir, { OUT: out })
  assert.equal(r.status, 0, r.stderr)
  assert.ok(existsSync(join(out, "callscribe-9.9.9.zip")))
  assert.ok(!existsSync(join(dir, "store/callscribe-9.9.9.zip")))
  assert.match(r.stdout, /elsewhere\/callscribe-9\.9\.9\.zip/)
})

test("a staged but uncommitted edit stops the build", (t) => {
  const dir = makeRepo(t)
  writeFileSync(join(dir, "src/a.js"), "const a = 2\n")
  git(dir, "add", "src/a.js")
  const r = pack(dir)
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /uncommitted/)
  assert.ok(!existsSync(join(dir, "store/callscribe-9.9.9.zip")))
})

test("the versions are read from the commit, not the working tree", (t) => {
  const dir = makeRepo(t, { pkgVersion: "9.9.8" })
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "x", version: "9.9.9" }))
  const r = pack(dir)
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /version/)
  assert.ok(!existsSync(join(dir, "store/callscribe-9.9.9.zip")))
})

test("a failed archive leaves the existing zip alone and no temporary file", (t) => {
  const dir = makeRepo(t)
  git(dir, "rm", "-q", "LICENSE")
  git(dir, "commit", "-qm", "drop LICENSE")
  const zip = join(dir, "store/callscribe-9.9.9.zip")
  writeFileSync(zip, "last good build")
  const r = pack(dir)
  assert.notEqual(r.status, 0)
  assert.equal(readFileSync(zip, "utf8"), "last good build")
  assert.ok(!existsSync(`${zip}.tmp`))
})

test("a failed archive with no earlier zip leaves no zip", (t) => {
  const dir = makeRepo(t)
  git(dir, "rm", "-q", "LICENSE")
  git(dir, "commit", "-qm", "drop LICENSE")
  const r = pack(dir)
  assert.notEqual(r.status, 0)
  assert.ok(!existsSync(join(dir, "store/callscribe-9.9.9.zip")))
  assert.ok(!existsSync(join(dir, "store/callscribe-9.9.9.zip.tmp")))
})

test("outside a git checkout it stops with one line", (t) => {
  const dir = makeRepo(t, { init: false })
  const r = pack(dir, { GIT_CEILING_DIRECTORIES: dirname(dir) })
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /not a git checkout/)
  assert.equal(r.stderr.trim().split("\n").length, 1, r.stderr)
  assert.ok(!existsSync(join(dir, "store/callscribe-9.9.9.zip")))
})
