#!/usr/bin/env bash
# reading.sh — take one reading of AppKit beside slak.
#
# Usage:
#   reading.sh <Rn>          take the reading
#   reading.sh --list        print the readings
#
# A reading is a gesture made by hand, once in AppKit's own controls and once
# in slak's, with each side writing down what it saw in the same line
# vocabulary. This opens tugslim-reference with the gesture in its title and
# leaves tugslim/build/readings/<Rn>-native.log when its window closes, then
# opens the slak gallery page the reading names with SLAK_EVENT_TRACE set and
# leaves <Rn>-slak.log. A reading taken in both scroll modes opens the
# reference a second time with --legacy-scroll and leaves
# <Rn>-native-legacy.log. A slak-only reading opens no reference window.
#
# The windows take the screen and wait for a person: make the gesture, then
# close the window. Nothing here sends an event. What a reading showed is
# written by hand into tugslim/READING.md under "AppKit beside slak".
#
# The table: name | native | slak page | gesture.
#   native   default   one reference window, responsive scrolling
#            both      a second one with --legacy-scroll
#            none      slak only
#   page     scroll    600 rows in an NSScrollView
#            live      the controls and a short list
set -u

SLIM="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUILD="$SLIM/build"

readings() {
    cat <<'TABLE'
R0|default|scroll|Any two-finger scroll
R1|both|scroll|Two fingers, scroll slowly, lift with no flick
R2|both|scroll|Flick and let it stop
R3|both|scroll|Flick, then rest two fingers on the trackpad without moving
R4|both|scroll|Flick on the trackpad, then press a button of a separate mouse
R5|both|scroll|Turn a mouse wheel several notches alone; then flick on the trackpad and turn it one notch
R6|both|scroll|Flick into the end of the list
R7|none|scroll|Flick with the pointer resting on a row
R8|default|scroll|In the list: Up, Down, Page Down, End, Home, Option-Down, a letter, Space, Return, Escape
R9|default|live|Tab, Shift-Tab, Control-Tab and Command-A; then again with Keyboard navigation on in System Settings
R10|default|live|Click a row; click it again; double-click it
R11|default|live|Press the button, drag off, release; press, drag off, drag back, release
R12|default|live|Press the first segment, drag to the third, release
R13|default|live|Right-click a row; Control-click a row; right-click the button
R14|default|live|With another app in front, click the button once; then the same on a row
R15|default|live|Touch nothing, then close; then again with Keyboard navigation on
R16|default|live|Select a row, click another window of the app (File > New Window), click back; then click another app, click back
R17|default|live|Move the pointer over the hover view with the window key; with another window of the app key; with another app in front
R18|default|live|Hold Down in the list for two seconds; hold Space on the button; hold Return on the button
R19|default|live|With Keyboard navigation on: Space on the button, slowly, down and then up; the same on the switch
R20|default|live|Drag the window's corner for two seconds
R21|default|live|Miniaturize and restore; hide the app and show it; cover the window wholly with another and uncover it
R22|default|live|Press the button and hold; press Escape; release. Then press and hold, switch apps with Command-Tab, release
R23|default|live|Double-click the button; triple-click it; double-click a segment
R24|default|live|Drag the window to a display of another scale, or change the display's scaling in System Settings
R25|default|live|Turn on Reduce motion in System Settings with the window open
R26|none|scroll|Scroll slowly, stop, wait two seconds, scroll again
TABLE
}

list() {
    echo "readings:"
    readings | while IFS='|' read -r name native page gesture; do
        case "$native" in
            both) how="native twice, slak $page" ;;
            none) how="slak $page only" ;;
            *) how="native, slak $page" ;;
        esac
        printf '  %-4s %s  (%s)\n' "$name" "$gesture" "$how"
    done
}

if [ "$#" -ne 1 ]; then
    echo "usage: reading.sh <Rn> | --list" >&2
    list >&2
    exit 2
fi
if [ "$1" = "--list" ]; then
    list
    exit 0
fi

row="$(readings | awk -F'|' -v want="$1" '$1 == want')"
if [ -z "$row" ]; then
    echo "reading.sh: no reading called $1" >&2
    list >&2
    exit 2
fi
IFS='|' read -r name native page gesture <<<"$row"

for tool in tugslim-reference tugslim-gallery; do
    if [ ! -x "$BUILD/$tool" ]; then
        echo "reading.sh: $BUILD/$tool is not built (just slim-build)" >&2
        exit 1
    fi
done

OUT="$BUILD/readings"
mkdir -p "$OUT"
title="$name: $gesture"

# One window, open until a person closes it; its log is whole when it has.
take() {
    local log="$1" what="$2"
    shift 2
    rm -f "$log"
    echo
    echo "$name, $what: $gesture"
    echo "  Make the gesture, then close the window."
    "$@" || echo "reading.sh: $what exited with status $?" >&2
    if [ -s "$log" ]; then
        echo "  wrote $log"
    else
        echo "reading.sh: $what wrote nothing to $log" >&2
    fi
}

if [ "$native" != "none" ]; then
    take "$OUT/$name-native.log" "AppKit" \
        "$BUILD/tugslim-reference" --log "$OUT/$name-native.log" --title "$title"
fi
if [ "$native" = "both" ]; then
    take "$OUT/$name-native-legacy.log" "AppKit with --legacy-scroll" \
        "$BUILD/tugslim-reference" --legacy-scroll --log "$OUT/$name-native-legacy.log" --title "$title (legacy scroll)"
fi
take "$OUT/$name-slak.log" "slak, the $page page" \
    env SLAK_EVENT_TRACE="$OUT/$name-slak.log" \
    "$BUILD/tugslim-gallery" --backend slak --page "$page" --title "$title"
