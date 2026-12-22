#!/usr/bin/env bash
# replay.sh — the changes' readings replayed against slak on this Mac, each
# set beside AppKit's frozen side.
#
# Usage:
#   replay.sh                 every section with a frozen side
#   replay.sh <section>...    the named sections (R35-verbs, R37-effects)
#
# A pre-check, never a verdict: it opens no window, posts no input and takes
# no pointer (tugslim/tests/slak_replay.m), so it runs here in seconds, and
# it says nothing of macOS 15 or 26. The lab's take is the verdict
# (`just slim-reading`, then `just slim-compare`). AppKit's side of each
# section is tugslim/readings/<section>.expected, frozen from a lab take by
# `bun tugslim/tools/transcript.ts freeze`.
set -u

SLIM="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUILD="$SLIM/build"
OUT="$BUILD/replay"
mkdir -p "$OUT"

sections=("$@")
if [ ${#sections[@]} -eq 0 ]; then
    for f in "$SLIM"/readings/*.expected; do
        [ -e "$f" ] && sections+=("$(basename "$f" .expected)")
    done
fi

status=0
agreed=0
differed=0
skipped=0
for section in "${sections[@]}"; do
    log="$OUT/$section-slak.log"
    rm -f "$log"
    "$BUILD/tugslim-tests" --replay "$section" "$SLIM/drive/readings.drive" "$log" 2>"$OUT/$section.err"
    code=$?
    if [ $code -eq 3 ]; then
        echo "lab-only $section  ($(sed -e 's/^replay: //' "$OUT/$section.err"))"
        skipped=$((skipped + 1))
        continue
    fi
    if [ $code -ne 0 ]; then
        echo "FAILED  $section"
        cat "$OUT/$section.err"
        status=1
        differed=$((differed + 1))
        continue
    fi
    if bun "$SLIM/tools/transcript.ts" compare "$section" "$log"; then
        agreed=$((agreed + 1))
    else
        status=1
        differed=$((differed + 1))
    fi
done

echo "replay: $agreed agree, $differed differ, $skipped lab-only — a pre-check on this Mac, not a verdict"
exit $status
