#!/usr/bin/env bash
# reading.sh — take one reading of AppKit beside slak.
#
# Usage:
#   reading.sh <Rn>            take the reading, the gesture made by tugslim-drive
#   reading.sh <Rn>-<section>  take one section of it alone, as readings.drive names it
#   reading.sh <Rn> --by-hand  take it with the gesture made by a person
#   reading.sh --list          print the readings
#
# A reading is a gesture made once in AppKit's own controls and once in
# slak's, with each side writing down what it saw in the same line
# vocabulary. This opens tugslim-reference with the gesture in its title and
# leaves tugslim/build/readings/<Rn>-native.log when its window closes, then
# opens the slak gallery page the reading names with SLAK_EVENT_TRACE set and
# leaves <Rn>-slak.log. A reading taken in both scroll modes opens the
# reference a second time with --legacy-scroll and leaves
# <Rn>-native-legacy.log. A slak-only reading opens no reference window.
#
# Driven, which is the default, tugslim-drive opens each window, posts the
# gesture's input as a device would have sent it (tugslim/drive/readings.drive
# says what, tugslim/drive/main.m how and what that can and cannot show) and
# closes the window. It takes the pointer and the keyboard for a few seconds
# a window and puts the pointer back. A reading taken again with Keyboard
# navigation on leaves <Rn>-kbd-native.log and <Rn>-kbd-slak.log. R24 and R25
# need a setting of the whole machine changed and have no driven form.
#
# By hand, the windows wait for a person: make the gesture, then close the
# window. What a reading showed is written into tugslim/READING.md under
# "AppKit beside slak".
#
# The table: name | native | slak page | gesture.
#   native   default   one reference window, responsive scrolling
#            both      a second one with --legacy-scroll
#            none      slak only
#   page     scroll    600 rows in an NSScrollView
#            live      the controls and a short list
#            fields    text fields and a list, as the reference has them under
#                      SLIM_READING_FIELDS, which is set for both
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
R12|default|live|Press the first segment, drag to the third, release; again, dragging back to the first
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
R27|default|live|Hold a press while pressing Down and Escape: on the button, a row, a segment, the switch, the background
R28|default|live|With nothing selected and Keyboard navigation on: Tab or Shift-Tab to the segmented control, then Right, Left or nothing, then Space
R29|default|scroll|In the list, type-select: d, Space, x, y, then Space after 1.5 s; Shift-B after 1.5 s, Down, d; d and Space 1 s apart, then 1.5 s apart
R30|default|live|Click the button, a segment, the switch and the background, each followed by Down; then a row and Down; then again with Keyboard navigation on
R31|default|scroll|Press a row, drag to another row and release; press a row, drag past the list's bottom edge and hold there, then release
R32|default|live|The census of looks: hover, press, drag off and release off each control and a row; Space held on each with Keyboard navigation on; the same pointer gesture on the disabled controls
R33|default|live|The search's first pass: the switch released off it to each side; the list's and the controls' keys under modifiers; what ends a type-select search; a press and Tab during a glide; a key held across a switch of apps
R34|default|scroll|The search's second pass: an empty list and a list of one row under keys and a click; a type-select letter the delegate refuses inside a held search; an accented title found by its plain letter and by its own; Keyboard navigation switched with the keyboard on a control
R35|default|scroll|Lists that change: each NSTableView verb singly and inside begin/end pairs, from the Rows menu, with the selection, the cursor, a held type-select search, a held press and the scroll position across them
R36|default|scroll|Lists that change: which rows keep a view at rest and through scrolls, and when a delegate that gives heights is asked them
R37|default|scroll|Lists that change: each animation option on an insert and a remove, the moves and a pair, the row views sampled through each
R38|default|fields|A text field: what a click, a double and a triple click, a drag, a Tab and an owner's select leave selected on arrival, and the order of the editing moments
R39|default|fields|A text field: Return, Tab, Shift-Tab, Escape and the arrows, untouched and after typing, the movement each reports; the fields' place in the Tab order with Keyboard navigation off and on
R40|default|fields|A text field: what ends an edit and what does not: a click on a row, the background and the button, the window losing key, the field disabled, hidden, removed or set, and an end its owner refuses
R41|default|fields|A text field: undo, a line longer than its field, pasted line breaks, composed text over the placeholder, the I-beam's rect, and the context menu, shown and refused
R42|default|live|Menus: opened by a right-click, a Control-click and a press on a popup and a pull-down; picked by a click, and by a press dragged and released; released in place, off the menu, and on what cannot be picked
R43|default|live|Menus: what is highlighted on opening, by the pointer and by the keyboard, over each kind of item, and off the menu
R44|default|live|Menus: the delay before a submenu opens and closes, and the pointer's path toward an open one
R45|default|live|Menus: the arrows, Home, End, the page keys, Tab, Return, Space, Escape, type-select and Command chords in an open menu
R46|default|live|Menus: what a pick looks like, and when its action is sent
R47|default|live|Menus: what closes one: a press outside, the wheel, another app, its window closed
R48|default|live|Menus: where one goes near each edge of the screen, and one too tall for it
R49|default|live|Tooltips: the delay from rest, and what moving inside the control does to it
R50|default|live|Tooltips: the next one, from a control beside it and after a while away
R51|default|live|Tooltips: how long one stays, and moving inside its control
R52|default|live|Tooltips: what closes one: a press, a right press, the wheel, a key, a menu, another app, its window closed
R53|default|live|Tooltips: what lets one open: another window key, another app active, the keyboard alone, a disabled control, a press held
R54|default|live|Tooltips: where one stands against the pointer and the control, near each edge of the screen, and one long enough to wrap
R55|default|live|Tooltips: how one arrives and how it leaves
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

if [ "$#" -lt 1 ] || [ "$#" -gt 2 ] || { [ "$#" -eq 2 ] && [ "$2" != "--by-hand" ]; }; then
    echo "usage: reading.sh <Rn> [--by-hand] | --list" >&2
    list >&2
    exit 2
fi
if [ "$1" = "--list" ]; then
    list
    exit 0
fi

row="$(readings | awk -F'|' -v want="${1%%-*}" '$1 == want')"
if [ -z "$row" ]; then
    echo "reading.sh: no reading called $1" >&2
    list >&2
    exit 2
fi
IFS='|' read -r name native page gesture <<<"$row"

for tool in tugslim-reference tugslim-gallery tugslim-drive; do
    if [ ! -x "$BUILD/$tool" ]; then
        echo "reading.sh: $BUILD/$tool is not built (just slim-build)" >&2
        exit 1
    fi
done

OUT="$BUILD/readings"
mkdir -p "$OUT"
title="$name: $gesture"

if [ "$#" -eq 1 ]; then
    case "$name" in
        R24 | R25)
            echo "reading.sh: $name has no driven form: it needs a setting of the whole machine changed." >&2
            echo "  Take it by hand: reading.sh $name --by-hand" >&2
            exit 2
            ;;
    esac
    echo "$name: $gesture"
    drive="$BUILD/tugslim-drive"
    script="$SLIM/drive/readings.drive"
    plan="$("$drive" --plan "$1" --script "$script")" || exit 2

    # Each window is a unit on the calling block's report panel, so a reading
    # that opens several shows which one it is on. A machine with no tugtool
    # takes the reading all the same.
    report() {
        command -v tugtool >/dev/null 2>&1 && tugtool report unit "$@" >/dev/null 2>&1
        return 0
    }
    units=()
    while IFS=$'\t' read -r section side _; do
        units+=("$section-$side")
    done <<<"$plan"
    report plan "reading-$name" --unit window --of ${units[@]+"${units[@]}"}

    # macOS's Keyboard navigation is read by an app as it starts. A reading
    # that wants it on has it on while its window is open, and it is put back
    # whatever happens.
    kbd_was="$(defaults read -g AppleKeyboardUIMode 2>/dev/null || echo unset)"
    kbd_changed=0
    restore_kbd() {
        if [ "$kbd_changed" = 1 ]; then
            if [ "$kbd_was" = unset ]; then
                defaults delete -g AppleKeyboardUIMode
            else
                defaults write -g AppleKeyboardUIMode -int "$kbd_was"
            fi
            kbd_changed=0
        fi
    }
    trap restore_kbd EXIT

    status=0
    while IFS=$'\t' read -r section side page other kbd none looks disabled envs text; do
        # The section's `env` directive, for both windows.
        envs_set=()
        [ "$envs" != - ] && read -r -a envs_set <<<"$envs"
        case "$side" in
            legacy) stem="$OUT/$section-native-legacy" ;;
            *) stem="$OUT/$section-$side" ;;
        esac
        rm -f "$stem.log" "$stem.parts" "$stem.steps"
        report start "reading-$name" "$section-$side"
        if [ "$kbd" = 1 ]; then
            defaults write -g AppleKeyboardUIMode -int 2
            kbd_changed=1
        fi
        # The window is opened here, by a shell, and never by the driver: see
        # the top of tugslim/drive/main.m.
        case "$side" in
            native)
                start=()
                [ "$none" = 1 ] && start=(--segments-none)
                [ "$looks" = 1 ] && start+=(--looks)
                [ "$disabled" = 1 ] && start+=(--disabled)
                env ${envs_set[@]+"${envs_set[@]}"} "$BUILD/tugslim-reference" --log "$stem.log" \
                    --title "$section: $text" --parts "$stem.parts" \
                    ${start[@]+"${start[@]}"} </dev/null &
                ;;
            legacy)
                "$BUILD/tugslim-reference" --legacy-scroll --log "$stem.log" --title "$section: $text" \
                    --parts "$stem.parts" </dev/null &
                ;;
            *)
                extra=()
                [ "$other" = 1 ] && extra=(--other-window)
                [ "$none" = 1 ] && extra+=(--segments-none)
                env ${envs_set[@]+"${envs_set[@]}"} SLAK_EVENT_TRACE="$stem.log" "$BUILD/tugslim-gallery" \
                    --backend slak --page "$page" \
                    --title "$section: $text" --parts "$stem.parts" ${extra[@]+"${extra[@]}"} </dev/null &
                ;;
        esac
        pid=$!
        "$drive" --run "$section" --side "$side" --pid "$pid" --parts "$stem.parts" --steps "$stem.steps" \
            --log "$stem.log" --script "$script" </dev/null || status=1
        kill "$pid" 2>/dev/null
        wait "$pid" 2>/dev/null
        restore_kbd
        rm -f "$stem.parts"
        if [ -s "$stem.log" ]; then
            printf '  %-8s %-7s %5d lines  %s\n' "$section" "$side" "$(wc -l <"$stem.log")" "$stem.log"
            report "done" "reading-$name" "$section-$side" pass
        else
            echo "reading.sh: $section $side wrote nothing to $stem.log" >&2
            report "done" "reading-$name" "$section-$side" fail --message "wrote nothing to $stem.log"
            status=1
        fi
        sleep 0.5
    done <<<"$plan"
    report finish "reading-$name"
    exit "$status"
fi

# A driven section says this for itself (readings.drive, `env`).
[ "$page" = fields ] && export SLIM_READING_FIELDS=1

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
