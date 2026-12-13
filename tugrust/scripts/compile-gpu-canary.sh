#!/usr/bin/env bash
# compile-gpu-canary.sh — compile the app-test runner's GPU canary helper with swiftc.
#
# Usage:
#   compile-gpu-canary.sh <OUTFILE>
#
# The helper, `tug-gpu-canary`, runs one GPU canary in a process of its own
# for `tests/app-test/scripts/gpu-health.ts canary`. It is checkout-only, like
# the runner, and never placed in the bundle. Its sources are every file under
# tugapp/tuggpucanary/ plus the two app sources the canary shares with the app:
# GpuCanary.swift, which drives the web view, and PageLoadStallWatch.swift,
# which holds the canary's pure verdict. `app-test.sh` and the `build-app`
# recipe both call this; an output newer than every source is left alone.
#
# The target pins the app's LSMinimumSystemVersion, as compile-tugembed.sh does.

set -euo pipefail

if [ "$#" -ne 1 ]; then
    echo "usage: $(basename "$0") <OUTFILE>" >&2
    exit 2
fi

OUTFILE="$1"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
SOURCES=("$REPO_ROOT"/tugapp/tuggpucanary/*.swift
    "$REPO_ROOT/tugapp/Sources/GpuCanary.swift"
    "$REPO_ROOT/tugapp/Sources/PageLoadStallWatch.swift")
MIN_MACOS="$(/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' "$REPO_ROOT/tugapp/Info.plist")"

stale=0
for source in "${SOURCES[@]}"; do
    if ! [ "$OUTFILE" -nt "$source" ]; then
        stale=1
        break
    fi
done
[ "$stale" = 0 ] && exit 0

mkdir -p "$(dirname "$OUTFILE")"
swiftc -O -swift-version 5 -target "$(uname -m)-apple-macos$MIN_MACOS" \
    -framework AppKit -framework WebKit -o "$OUTFILE" "${SOURCES[@]}"
