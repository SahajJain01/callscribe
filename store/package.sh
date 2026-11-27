#!/bin/sh
# Build the Web Store upload from the checked-out commit: only what the extension needs at runtime.
# OUT (default store) is the directory the zip goes to; a relative OUT is resolved against the
# repo root, not the directory the script is run from.
set -e
cd "$(dirname "$0")/.."
files="manifest.json icons src LICENSE"
if ! git rev-parse --verify -q HEAD >/dev/null 2>&1; then
  echo "package.sh: not a git checkout with a commit" >&2
  exit 1
fi
if ! git diff --quiet HEAD -- $files; then
  echo "package.sh: uncommitted changes in $files; commit or stash them first" >&2
  exit 1
fi
# The version of a JSON file as committed at HEAD.
version() {
  git show "HEAD:$1" 2>/dev/null | node -e 'try { process.stdout.write(String(JSON.parse(require("fs").readFileSync(0, "utf8")).version)) } catch { process.exit(1) }' || {
    echo "package.sh: no version in $1 at HEAD" >&2
    exit 1
  }
}
v=$(version manifest.json)
pv=$(version package.json)
if [ "$v" != "$pv" ]; then
  echo "package.sh: manifest.json version $v and package.json version $pv differ at HEAD" >&2
  exit 1
fi
out=${OUT:-store}
zip="$out/callscribe-$v.zip"
tmp="$zip.tmp"
mkdir -p "$out"
# git archive truncates its output file before it checks the paths: build beside the zip, then
# move it in, so a failed build leaves the last good zip in place.
trap 'rm -f "$tmp"' EXIT
trap 'exit 1' INT TERM
git archive --format=zip -o "$tmp" HEAD $files
mv -f "$tmp" "$zip"
echo "commit $(git rev-parse --short HEAD)"
echo "$(git ls-tree -r --name-only HEAD $files | wc -l | tr -d ' ') files"
echo "$zip"
