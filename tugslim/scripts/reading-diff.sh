#!/usr/bin/env bash
# reading-diff.sh — compare the readings two systems took, log by log.
#
# Usage:
#   reading-diff.sh [--core] <system-a> <system-b> [Rn…]   e.g. reading-diff.sh --core golden-gate tahoe R8
#   reading-diff.sh [--core] --side <system> [Rn…]         native beside slak, on one system
#
# Reads the logs `just slim-reading` brought back under
# tugslim/build/lab/<system>/readings/ (or under $READING_LAB/<system>/readings/)
# and reads nothing else, so it runs on the host. Each log is normalized before
# it is compared: the time column goes, as do positions (`at=`, `size=`,
# `rect=` and the like), the stable ids of slak's parts, every draw, drop,
# layout, tracking-area and frame-size line, the scroll notifications and the
# pointer's moves and drags, whose counts follow the driver's timing, and a
# press's common-mode timer, which a press shorter than its period never sees
# fire, on either side; and a run
# of identical lines becomes one. The diff of what is left is printed per log,
# and the last line counts the logs that differ.
#
# `--core` keeps only the lines a reading's verdict rests on: the owner's and
# the controls' actions (not the window's own close and gesture sends), the
# delegate's questions and notices, the live-scroll start and end, the
# selection and value states, a press's tracking-loop summary, the key calls
# (`keyDown:`, `performClick:`, the command selectors) and every press entering
# `mouseDown:`. Without it every line but the noise above is compared.
#
# `--side` compares a system's native log with its slak log the same way, after
# making each side's names for one call one (`table`, `button`, `segments`,
# `switch` and `slak` become `view`; `event app` and `event monitor` become
# `event`). That diff is a starting point for reading, never a verdict: the two
# windows hold different parts, so it is read by eye.
set -u

SLIM="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LAB="${READING_LAB:-$SLIM/build/lab}"

usage() { sed -n 4,6p "$0" | sed 's/^# //' >&2; exit 2; }

CORE=0
if [ "${1:-}" = "--core" ]; then CORE=1; shift; fi

core_lines() {
    grep -E ' (delegate |note [a-z]+ NS(ScrollViewWillStartLiveScroll|ScrollViewDidEndLiveScroll|TableViewSelection)|state [a-z0-9]+ (selection|selectedSegment|value|state|press|keySegment)|call [a-z0-9]+ (keyDown:|performClick:|mouseDown: enter|rightMouseDown:|menuForEvent:|cancelOperation:|moveLeft:|moveRight:|moveUp:|moveDown:|pageDown:|pageUp:|scrollToBeginningOfDocument:|scrollToEndOfDocument:|selectNextKeyView:|selectPreviousKeyView:|insertText:)|action (owner|table|button|segments|switch|list|slak[0-9]*) )' \
        | grep -vE 'selector=(_gestureRecognizerTrackingAction:|stateDidChange|\(null\)|_close:)'
}

normalize() {
    if [ "$CORE" = 1 ]; then core_lines < "$1"; else cat "$1"; fi | sed -E \
        -e 's/^ *[0-9.]+ //' \
        -e '/^call [a-z0-9]+ (draw|drop|layout|updateTrackingAreas|setFrameSize:|viewDidChangeBackingProperties)( |$)/d' \
        -e '/^note [a-z]+ (NSViewBoundsDidChangeNotification|NSScrollViewDidLiveScrollNotification)/d' \
        -e '/^(event [a-z]+|call [a-z0-9]+) (mouseMoved|mouseDragged|leftMouseDragged|scrollWheel)/d' \
        -e 's/ (at|size|rect|origin|location|frame|bounds|delta[XY]?|clip|y|x|count|timestamp|t)=[^ ]+//g' \
        -e 's/ id=[0-9]+//g' \
        -e 's/ until=[^ ]+/ until=*/g' \
        -e 's/ timer\.common=[a-z]+//' \
        | uniq
}

side_names() {
    sed -E \
        -e 's/^(call|state|action|delegate|note) (table|button|segments|switch|slak2?) /\1 view /' \
        -e 's/^event (app|monitor) /event /'
}

compare() { # <label> <file-a> <file-b> [filter]
    local filter="${4:-cat}" a b
    a="$(normalize "$2" | $filter)"
    b="$(normalize "$3" | $filter)"
    if [ "$a" = "$b" ]; then
        echo "same  $1"
        return 0
    fi
    echo "DIFF  $1"
    diff -U2 <(printf '%s\n' "$a") <(printf '%s\n' "$b") | sed -n '3,$p' | sed 's/^/      /'
    return 1
}

[ $# -ge 1 ] || usage
DIFFS=0
LOGS=0
if [ "$1" = "--side" ]; then
    [ $# -ge 2 ] || usage
    DIR="$LAB/$2/readings"; shift 2
    [ -d "$DIR" ] || { echo "error: no readings at $DIR" >&2; exit 1; }
    for native in "$DIR"/R*-native.log; do
        [ -f "$native" ] || continue
        rn="$(basename "$native" | sed -E 's/-.*//')"
        if [ $# -gt 0 ] && [[ " $* " != *" $rn "* ]]; then continue; fi
        slak="${native/-native.log/-slak.log}"
        [ -f "$slak" ] || continue
        LOGS=$((LOGS + 1))
        compare "$(basename "$native" .log) ~ slak" "$native" "$slak" side_names || DIFFS=$((DIFFS + 1))
    done
else
    [ $# -ge 2 ] || usage
    A="$LAB/$1/readings"; B="$LAB/$2/readings"; shift 2
    for d in "$A" "$B"; do [ -d "$d" ] || { echo "error: no readings at $d" >&2; exit 1; }; done
    for fa in "$A"/R*.log; do
        name="$(basename "$fa")"
        rn="${name%%-*}"
        if [ $# -gt 0 ] && [[ " $* " != *" $rn "* ]]; then continue; fi
        fb="$B/$name"
        if [ ! -f "$fb" ]; then echo "only  ${name%.log} (in $(basename "$(dirname "$A")"))"; DIFFS=$((DIFFS + 1)); continue; fi
        LOGS=$((LOGS + 1))
        compare "${name%.log}" "$fa" "$fb" || DIFFS=$((DIFFS + 1))
    done
fi
echo "reading-diff: $DIFFS of $LOGS logs differ"
