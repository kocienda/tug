#!/usr/bin/env bash
# build-burse.sh — build the burse that Tug.app carries.
#
# Usage:
#   build-burse.sh <OUTFILE>
#
# Burse is the one place every project on a Mac asks how much of the machine
# it may use. Its source is in burse/, copied from its own repository at one
# commit and never changed here (burse/VENDORED.md). It is C and needs only
# Apple's clang, so it is built by its own Makefile, which is told to put
# everything it makes under tugrust/target/burse/ and nothing in burse/.
#
# The deployment target is the app's LSMinimumSystemVersion, so a burse built
# on a newer macOS still runs on every Mac that Tug does. make leaves alone
# what is newer than its source, and the output is replaced only when it has
# changed, so an unchanged burse costs nothing and moves no timestamp.
#
# The build is itself a fan-out, so it asks the burse this Mac already has,
# when it has one.

set -euo pipefail

if [ "$#" -ne 1 ]; then
    echo "usage: $(basename "$0") <OUTFILE>" >&2
    exit 2
fi

OUTFILE="$1"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
BUILD_DIR="$REPO_ROOT/tugrust/target/burse"

# shellcheck source=tugrust/scripts/burse.sh
. "$SCRIPT_DIR/burse.sh"

MACOSX_DEPLOYMENT_TARGET="$(/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' "$REPO_ROOT/tugapp/Info.plist")"
export MACOSX_DEPLOYMENT_TARGET

mkdir -p "$BUILD_DIR"
if ! burse_run --jobs "$(sysctl -n hw.ncpu)" --what "building burse" -- \
    make -C "$REPO_ROOT/burse" OUT="$BUILD_DIR" all > "$BUILD_DIR/make.log" 2>&1; then
    echo "==> burse did not build — full log:" >&2
    cat "$BUILD_DIR/make.log" >&2
    exit 1
fi

mkdir -p "$(dirname "$OUTFILE")"
if ! cmp -s "$BUILD_DIR/burse" "$OUTFILE"; then
    # Renamed into place, never copied over, as the bundle's copy phase does.
    cp "$BUILD_DIR/burse" "$OUTFILE.new"
    mv -f "$OUTFILE.new" "$OUTFILE"
fi
