#!/bin/sh
# Build the Web Store upload from the checked-out commit: only what the extension needs at runtime.
# OUT (default store, relative to the repo root) is the directory the zip goes to.
set -e
cd "$(dirname "$0")/.."
files="manifest.json icons src LICENSE"
if ! git diff --quiet HEAD -- $files; then
  echo "package.sh: uncommitted changes in $files; commit or stash them first" >&2
  exit 1
fi
v=$(node -p "require('./manifest.json').version")
pv=$(node -p "require('./package.json').version")
if [ "$v" != "$pv" ]; then
  echo "package.sh: manifest.json version $v and package.json version $pv differ" >&2
  exit 1
fi
out=${OUT:-store}
zip="$out/callscribe-$v.zip"
mkdir -p "$out"
git archive --format=zip -o "$zip" HEAD $files
echo "commit $(git rev-parse --short HEAD)"
echo "$(git ls-tree -r --name-only HEAD $files | wc -l | tr -d ' ') files"
echo "$zip"
