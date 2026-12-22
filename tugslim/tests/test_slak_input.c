/*
 * test_slak_input.c — the pointer and key rules of a slak surface, with no
 * window: hit to target, target to pointer state, Tab stops, the list's
 * cursor, and the keyboard's marks.
 */
#include "slak_input.h"
#include "slim_test.h"

#include <math.h>

static bool near(float a, float b) {
    return fabsf(a - b) < 1e-4f;
}

/* The last rect listed is on top; a point in none is -1; the right and
 * bottom edges belong to the next box, as a pixel grid's do. */
static void hit_takes_the_topmost_rect(void) {
    slim_rect rects[] = {{0, 0, 100, 100}, {50, 50, 20, 20}, {200, 0, 10, 10}};
    SLIM_CHECK(slak_hit_index(rects, 3, (slim_point){10, 10}) == 0);
    SLIM_CHECK(slak_hit_index(rects, 3, (slim_point){55, 55}) == 1);
    SLIM_CHECK(slak_hit_index(rects, 3, (slim_point){150, 5}) == -1);
    SLIM_CHECK(slak_hit_index(rects, 3, (slim_point){100, 5}) == -1);
    SLIM_CHECK(slak_hit_index(rects, 3, (slim_point){200, 0}) == 2);
    SLIM_CHECK(slak_hit_index(rects, 0, (slim_point){1, 1}) == -1);
}

/* Hover shows on the target under the pointer; a press shows active only
 * while the pointer stays on the target it began on, and silences hover
 * everywhere else while it is held. */
static void pointer_state_follows_hover_and_press(void) {
    SLIM_CHECK(slak_pointer_state(0, -1, -1) == SLIM_POINTER_REST);
    SLIM_CHECK(slak_pointer_state(0, 0, -1) == SLIM_POINTER_HOVER);
    SLIM_CHECK(slak_pointer_state(1, 0, -1) == SLIM_POINTER_REST);
    SLIM_CHECK(slak_pointer_state(0, 0, 0) == SLIM_POINTER_ACTIVE);
    /* Dragged off the pressed target: it lets go of its look. */
    SLIM_CHECK(slak_pointer_state(0, 1, 0) == SLIM_POINTER_REST);
    /* …and the target now under the pointer does not light. */
    SLIM_CHECK(slak_pointer_state(1, 1, 0) == SLIM_POINTER_REST);
    /* A press that began on nothing lights nothing. */
    SLIM_CHECK(slak_pointer_state(-1, -1, -1) == SLIM_POINTER_REST);
}

/* A release activates only where the press began. */
static void release_activates_only_where_the_press_began(void) {
    SLIM_CHECK(slak_release_target(2, 2) == 2);
    SLIM_CHECK(slak_release_target(3, 2) == -1);
    SLIM_CHECK(slak_release_target(-1, 2) == -1);
    SLIM_CHECK(slak_release_target(2, -1) == -1);
}

/* Tab enters at the first stop and Shift-Tab at the last, walks the stops in
 * order, and leaves past either end; a surface with no stops is passed by. */
static void tab_walks_the_stops_and_leaves(void) {
    SLIM_CHECK(slak_focus_step(-1, 4, false) == 0);
    SLIM_CHECK(slak_focus_step(-1, 4, true) == 3);
    SLIM_CHECK(slak_focus_step(0, 4, false) == 1);
    SLIM_CHECK(slak_focus_step(2, 4, true) == 1);
    SLIM_CHECK(slak_focus_step(3, 4, false) == -1);
    SLIM_CHECK(slak_focus_step(0, 4, true) == -1);
    SLIM_CHECK(slak_focus_step(-1, 0, false) == -1);
    /* A stop past the end, as after the stops shrank, re-enters. */
    SLIM_CHECK(slak_focus_step(9, 4, false) == 0);
}

/* The cursor moves a row at a time and stops at the ends; Home and End jump
 * there; from no cursor, Down lands first and Up last, as the table's do in
 * the reference's own pass. */
static void cursor_moves_over_the_list(void) {
    SLIM_CHECK(slak_cursor_move(0, 5, SLAK_MOVE_DOWN) == 1);
    SLIM_CHECK(slak_cursor_move(4, 5, SLAK_MOVE_DOWN) == 4);
    SLIM_CHECK(slak_cursor_move(3, 5, SLAK_MOVE_UP) == 2);
    SLIM_CHECK(slak_cursor_move(0, 5, SLAK_MOVE_UP) == 0);
    SLIM_CHECK(slak_cursor_move(2, 5, SLAK_MOVE_HOME) == 0);
    SLIM_CHECK(slak_cursor_move(2, 5, SLAK_MOVE_END) == 4);
    SLIM_CHECK(slak_cursor_move(-1, 5, SLAK_MOVE_DOWN) == 0);
    SLIM_CHECK(slak_cursor_move(-1, 5, SLAK_MOVE_UP) == 4);
    SLIM_CHECK(slak_cursor_move(7, 5, SLAK_MOVE_DOWN) == 0);
    SLIM_CHECK(slak_cursor_move(0, 0, SLAK_MOVE_DOWN) == -1);
}

/* The ring stands the offset plus its width outside the box, follows the
 * radius of the quad that is the box, and is one bordered quad with no fill;
 * the caret is a stripe down the row's leading edge. */
static void focus_marks_wrap_the_box(void) {
    slim_rect box = {20, 30, 80, 24};
    slim_rect ring = slak_focus_ring_rect(box);
    SLIM_CHECK(near(ring.x, 16.5f) && near(ring.y, 26.5f));
    SLIM_CHECK(near(ring.w, 87) && near(ring.h, 31));

    slim_display_list dl;
    slim_dl_init(&dl);
    slim_quad label = {.rect = {24, 34, 40, 16}, .radii = slim_radius(2)};
    slim_quad outer = {.rect = box, .radii = slim_radius(4)};
    slim_dl_quad(&dl, 1, &label);
    slim_dl_quad(&dl, 2, &outer);
    SLIM_CHECK(near(slak_box_radius(&dl, box), 4));
    SLIM_CHECK(near(slak_box_radius(&dl, (slim_rect){0, 0, 5, 5}), SLAK_FOCUS_RING_RADIUS));

    slim_dl_reset(&dl);
    slim_color accent = {0.2f, 0.5f, 1, 1};
    SLIM_CHECK(slak_focus_ring_draw(&dl, 7, ring.w, ring.h, 4, accent));
    SLIM_CHECK(dl.count == 1);
    const slim_element *e = &dl.elements[0];
    SLIM_CHECK(e->kind == SLIM_EL_QUAD && e->id == 7);
    SLIM_CHECK(near(e->quad.rect.w, ring.w) && near(e->quad.rect.h, ring.h));
    SLIM_CHECK(near(e->quad.border_width, SLAK_FOCUS_RING_WIDTH));
    SLIM_CHECK(near(e->quad.radii.tl, 4 + SLAK_FOCUS_RING_OFFSET + SLAK_FOCUS_RING_WIDTH));
    SLIM_CHECK(e->quad.fill.a == 0 && e->quad.border.b == 1);
    /* A square box keeps a square ring. */
    slim_dl_reset(&dl);
    slak_focus_ring_draw(&dl, 7, ring.w, ring.h, 0, accent);
    SLIM_CHECK(near(dl.elements[0].quad.radii.tl, 0));
    slim_dl_free(&dl);

    slim_rect caret = slak_focus_caret_rect((slim_rect){24, 128, 320, 32});
    SLIM_CHECK(near(caret.x, 24) && near(caret.y, 128));
    SLIM_CHECK(near(caret.w, SLAK_FOCUS_CARET_WIDTH) && near(caret.h, 32));
}

/* The binding table's commands, read into a surface's: ⌥Up's paragraph
 * command carries it and its `moveBackward:` does not; Return and Escape
 * are no command of a surface's; a typed space is none either, and a lone back-tab character
 * steps back. */
static void commands_are_read_from_their_names(void) {
    SLIM_CHECK(slak_command_named("insertTab:") == SLAK_COMMAND_NEXT_STOP);
    SLIM_CHECK(slak_command_named("insertBacktab:") == SLAK_COMMAND_PREVIOUS_STOP);
    SLIM_CHECK(slak_command_named("moveUp:") == SLAK_COMMAND_UP);
    SLIM_CHECK(slak_command_named("moveDown:") == SLAK_COMMAND_DOWN);
    SLIM_CHECK(slak_command_named("moveLeft:") == SLAK_COMMAND_LEFT);
    SLIM_CHECK(slak_command_named("moveRight:") == SLAK_COMMAND_RIGHT);
    SLIM_CHECK(slak_command_named("moveToBeginningOfParagraph:") == SLAK_COMMAND_FIRST_ROW);
    SLIM_CHECK(slak_command_named("moveToEndOfParagraph:") == SLAK_COMMAND_LAST_ROW);
    SLIM_CHECK(slak_command_named("moveBackward:") == SLAK_COMMAND_NONE);
    SLIM_CHECK(slak_command_named("moveForward:") == SLAK_COMMAND_NONE);
    SLIM_CHECK(slak_command_named("scrollToBeginningOfDocument:") == SLAK_COMMAND_SCROLL_TOP);
    SLIM_CHECK(slak_command_named("scrollToEndOfDocument:") == SLAK_COMMAND_SCROLL_BOTTOM);
    SLIM_CHECK(slak_command_named("scrollPageUp:") == SLAK_COMMAND_PAGE_UP);
    SLIM_CHECK(slak_command_named("pageUp:") == SLAK_COMMAND_PAGE_UP);
    SLIM_CHECK(slak_command_named("scrollPageDown:") == SLAK_COMMAND_PAGE_DOWN);
    SLIM_CHECK(slak_command_named("pageDown:") == SLAK_COMMAND_PAGE_DOWN);
    SLIM_CHECK_MSG(slak_command_named("insertNewline:") == SLAK_COMMAND_NONE, "Return is not taken");
    SLIM_CHECK_MSG(slak_command_named("cancelOperation:") == SLAK_COMMAND_NONE, "Escape is not taken");
    SLIM_CHECK_MSG(slak_command_named("moveToBeginningOfDocument:") == SLAK_COMMAND_NONE,
                   "⌘Up is no command: a list reads its arrows from the key (slak_list_key)");
    SLIM_CHECK(slak_command_named("moveDownAndModifySelection:") == SLAK_COMMAND_NONE);
    SLIM_CHECK(slak_command_named("selectNextKeyView:") == SLAK_COMMAND_NONE);
    SLIM_CHECK(slak_command_named(NULL) == SLAK_COMMAND_NONE);
    SLIM_CHECK_MSG(slak_command_named("performClick:") == SLAK_COMMAND_ACTIVATE,
                   "the window's performClick:, which it sends for a Space no control took, activates");
    SLIM_CHECK_MSG(slak_command_typed(" ") == SLAK_COMMAND_NONE,
                   "a space typed is no control's: it goes up to the window (R8, R9-kbd)");
    SLIM_CHECK_MSG(slak_command_typed("\x19") == SLAK_COMMAND_PREVIOUS_STOP,
                   "Shift-Tab's character, which the table misses with Shift held, is back-tab");
    SLIM_CHECK(slak_command_typed("j") == SLAK_COMMAND_NONE);
    SLIM_CHECK(slak_command_typed("  ") == SLAK_COMMAND_NONE);
    SLIM_CHECK(slak_command_typed(NULL) == SLAK_COMMAND_NONE);
}

/* A list reads its arrows, Home and End from the key, as a table does,
 * whatever modifiers are held: Option on an arrow jumps to an end, any
 * other modifier moves a row as the bare arrow does, and Home and End
 * scroll. The sweep the events brief names read each combination of ⇧, ⌃,
 * ⌥ and ⌘ on a native table, and the reference's pass reads several. */
static void list_reads_its_keys_as_the_table(void) {
    SLIM_CHECK(slak_list_key(0xF700, false) == SLAK_COMMAND_UP);
    SLIM_CHECK(slak_list_key(0xF701, false) == SLAK_COMMAND_DOWN);
    SLIM_CHECK_MSG(slak_list_key(0xF700, true) == SLAK_COMMAND_FIRST_ROW, "Option-Up selects the first row");
    SLIM_CHECK_MSG(slak_list_key(0xF701, true) == SLAK_COMMAND_LAST_ROW, "Option-Down selects the last row");
    SLIM_CHECK(slak_list_key(0xF729, false) == SLAK_COMMAND_SCROLL_TOP);
    SLIM_CHECK_MSG(slak_list_key(0xF72B, true) == SLAK_COMMAND_SCROLL_BOTTOM, "End scrolls, whatever is held");
    SLIM_CHECK_MSG(slak_list_key(0xF702, false) == SLAK_COMMAND_NONE, "Left goes on to the binding table");
    SLIM_CHECK_MSG(slak_list_key(0xF72C, false) == SLAK_COMMAND_PAGE_UP &&
                       slak_list_key(0xF72D, true) == SLAK_COMMAND_PAGE_DOWN,
                   "the page keys page whatever is held, as the table hands them to the window (R33)");
    SLIM_CHECK_MSG(slak_list_passes_key(0xF702) && slak_list_passes_key(0xF703) && !slak_list_passes_key(0xF701) &&
                       !slak_list_passes_key('a'),
                   "Left and Right go up as the key");
    SLIM_CHECK_MSG(slak_control_key(0xF702) == SLAK_COMMAND_LEFT && slak_control_key(0xF703) == SLAK_COMMAND_RIGHT,
                   "a control reads Left and Right from the key, whatever is held (R33)");
    SLIM_CHECK(slak_control_key(0xF700) == SLAK_COMMAND_NONE && slak_control_key(' ') == SLAK_COMMAND_NONE);
    SLIM_CHECK(slak_list_key('a', false) == SLAK_COMMAND_NONE);
}

/* A list's cursor walks by command and stops at its ends; the first and
 * last row are ⌥Up and ⌥Down; Left, Right and the scrolling commands leave
 * it. A segmented control's mark moves Left and Right, stops at the ends,
 * and nothing else moves it. */
static void commands_move_the_cursor_and_the_mark(void) {
    SLIM_CHECK_MSG(slak_list_command(-1, 600, SLAK_COMMAND_DOWN) == 0,
                   "Down with nothing selected lands on the first row");
    SLIM_CHECK(slak_list_command(3, 600, SLAK_COMMAND_DOWN) == 4);
    SLIM_CHECK(slak_list_command(3, 600, SLAK_COMMAND_UP) == 2);
    SLIM_CHECK(slak_list_command(0, 600, SLAK_COMMAND_UP) == 0);
    SLIM_CHECK(slak_list_command(3, 600, SLAK_COMMAND_LAST_ROW) == 599);
    SLIM_CHECK(slak_list_command(300, 600, SLAK_COMMAND_FIRST_ROW) == 0);
    SLIM_CHECK_MSG(slak_list_command(3, 600, SLAK_COMMAND_SCROLL_BOTTOM) == 3,
                   "End scrolls and leaves the cursor");
    SLIM_CHECK(slak_list_command(3, 600, SLAK_COMMAND_PAGE_DOWN) == 3);
    SLIM_CHECK(slak_list_command(3, 600, SLAK_COMMAND_LEFT) == 3);

    SLIM_CHECK(slak_segment_mark(1, 3, SLAK_COMMAND_RIGHT) == 2);
    SLIM_CHECK_MSG(slak_segment_mark(2, 3, SLAK_COMMAND_RIGHT) == 0, "Right from the last segment wraps to the first (R28)");
    SLIM_CHECK(slak_segment_mark(1, 3, SLAK_COMMAND_LEFT) == 0);
    SLIM_CHECK_MSG(slak_segment_mark(0, 3, SLAK_COMMAND_LEFT) == 2, "Left from the first wraps to the last (R28)");
    SLIM_CHECK(slak_segment_mark(1, 3, SLAK_COMMAND_DOWN) == 1);
    SLIM_CHECK(slak_segment_mark(1, 3, SLAK_COMMAND_ACTIVATE) == 1);
    SLIM_CHECK(slak_segment_mark(-1, 3, SLAK_COMMAND_RIGHT) == 1);
    SLIM_CHECK(slak_segment_mark(-1, 3, SLAK_COMMAND_LEFT) == 2);
    SLIM_CHECK(slak_segment_mark(0, 0, SLAK_COMMAND_RIGHT) == -1);

    /* A selection set moves the mark onto it, and a selection cleared
     * leaves the mark where it was, as `setSelectedSegment:` does. */
    SLIM_CHECK_MSG(slak_segment_mark_selected(0, 2, 3) == 2, "onto the selected segment");
    SLIM_CHECK_MSG(slak_segment_mark_selected(1, -1, 3) == 1, "with nothing selected, where it was");
    SLIM_CHECK_MSG(slak_segment_mark_selected(5, -1, 3) == 0, "on the first segment when it was past the end");
    SLIM_CHECK(slak_segment_mark_selected(0, -1, 0) == -1);
}

/* A segmented press follows the pointer on macOS 26 and later and belongs
 * to the segment it began on on macOS 15 (R12). */
static void segment_press_follows_the_system(void) {
    SLIM_CHECK_MSG(!slak_segment_press_follows_pointer(15), "macOS 15 keeps a press with its segment");
    SLIM_CHECK(slak_segment_press_follows_pointer(26));
    SLIM_CHECK(slak_segment_press_follows_pointer(27));

    SLIM_CHECK_MSG(slak_segment_press_over(0, 2, true) == 2, "on 26 and 27 the third segment is selected");
    SLIM_CHECK_MSG(slak_segment_press_over(0, 2, false) == -1, "on 15 the third segment is off the press");
    SLIM_CHECK_MSG(slak_segment_press_over(0, 0, false) == 0, "on 15 dragged back to the first, the press is over it");
    SLIM_CHECK(slak_segment_press_over(1, -1, false) == -1);
    SLIM_CHECK(slak_segment_press_over(1, -1, true) == -1);
}

/* A switch released off it takes the side of its track's middle the pointer
 * is on, as NSSwitch's knob does (R33): the middle itself is on. */
static void switch_release_off_takes_the_side(void) {
    SLIM_CHECK_MSG(!slak_switch_released_off(10, 18), "left of the middle is off");
    SLIM_CHECK_MSG(slak_switch_released_off(18, 18), "the middle is on, as native's release straight below it");
    SLIM_CHECK_MSG(slak_switch_released_off(80, 18), "right of the middle is on");
}

/* Tab reaches a list always and a control only with Keyboard navigation on;
 * the walk steps over what it does not reach, from wherever a click left
 * the keyboard; a direction with no key-down is not the keyboard. */
static void tab_reaches_what_the_setting_says(void) {
    SLIM_CHECK(slak_stop_reachable(SLAK_STOP_LIST, false));
    SLIM_CHECK(slak_stop_reachable(SLAK_STOP_LIST, true));
    SLIM_CHECK(!slak_stop_reachable(SLAK_STOP_CONTROL, false));
    SLIM_CHECK(slak_stop_reachable(SLAK_STOP_CONTROL, true));
    SLIM_CHECK_MSG(slak_stop_reachable(SLAK_STOP_FIELD, false) && slak_stop_reachable(SLAK_STOP_FIELD, true),
                   "a field is a stop either way (R39-order)");

    /* Four controls and a list, as the gallery's live page; the setting off. */
    bool off[] = {false, false, false, false, true};
    SLIM_CHECK_MSG(slak_focus_step_among(-1, off, 5, false) == 4, "forward enters at the list");
    SLIM_CHECK_MSG(slak_focus_step_among(-1, off, 5, true) == 4, "and so does backward");
    SLIM_CHECK_MSG(slak_focus_step_among(4, off, 5, false) == -1, "and Tab leaves from it");
    SLIM_CHECK(slak_focus_step_among(4, off, 5, true) == -1);
    SLIM_CHECK_MSG(slak_focus_step_among(1, off, 5, false) == 4,
                   "from a control a click put the keyboard on, Tab goes on to the list");
    SLIM_CHECK(slak_focus_step_among(1, off, 5, true) == -1);
    bool on[] = {true, true, true, true, true};
    SLIM_CHECK(slak_focus_step_among(-1, on, 5, false) == 0);
    SLIM_CHECK(slak_focus_step_among(0, on, 5, false) == 1);
    SLIM_CHECK(slak_focus_step_among(-1, on, 5, true) == 4);
    SLIM_CHECK(slak_focus_step_among(0, on, 5, true) == -1);
    bool none[] = {false, false};
    SLIM_CHECK(slak_focus_step_among(-1, none, 2, false) == -1);
    SLIM_CHECK(slak_focus_step_among(-1, NULL, 0, false) == -1);

    SLIM_CHECK_MSG(slak_click_takes_keyboard(SLAK_STOP_LIST), "a click on a list takes the keyboard, as on a table");
    SLIM_CHECK_MSG(!slak_click_takes_keyboard(SLAK_STOP_CONTROL),
                   "a click on a control leaves it, Keyboard navigation on or off (R30)");

    SLIM_CHECK_MSG(slak_click_takes_keyboard(SLAK_STOP_FIELD), "a click on a field edits it (R38-click)");

    SLIM_CHECK(slak_arrived_by_keyboard(true, true));
    SLIM_CHECK_MSG(!slak_arrived_by_keyboard(true, false), "a window opening is not the keyboard");
    SLIM_CHECK_MSG(!slak_arrived_by_keyboard(false, true), "a direct selection is not the keyboard");
    SLIM_CHECK(!slak_arrived_by_keyboard(false, false));
}

/* A press keeps the target it began on and the count AppKit gave it. Over
 * the target at the release it activates; dragged off, it does not, and
 * dragged back, it does again. A cancel activates nothing, and a release
 * after a cancel is no release. */
static void press_record_tracks_one_press(void) {
    slak_press p = slak_press_none();
    SLIM_CHECK(!p.down && slak_press_target(&p) == -1);
    SLIM_CHECK_MSG(slak_press_release(&p, 3) == -1, "a release with no press down activates nothing");

    p = slak_press_begin(3, 2);
    SLIM_CHECK(p.down && p.over && p.click_count == 2 && slak_press_target(&p) == 3);
    slak_press_move(&p, 5);
    SLIM_CHECK_MSG(!p.over && slak_press_target(&p) == 3, "dragged off, the press keeps its target");
    SLIM_CHECK_MSG(slak_press_release(&p, 5) == -1, "a release off the target activates nothing");
    SLIM_CHECK(!p.down);

    p = slak_press_begin(3, 1);
    slak_press_move(&p, -1);
    slak_press_move(&p, 3);
    SLIM_CHECK_MSG(p.over, "dragged back, it is over its target again");
    SLIM_CHECK_MSG(slak_press_release(&p, 3) == 3, "released there, it activates");
    SLIM_CHECK_MSG(!p.down && p.click_count == 1 && slak_press_target(&p) == -1,
                   "the press is over, and its count stays for what reads it after");

    p = slak_press_begin(3, 1);
    slak_press_cancel(&p);
    SLIM_CHECK_MSG(!p.down && slak_press_target(&p) == -1, "a cancel ends the press");
    SLIM_CHECK_MSG(slak_press_release(&p, 3) == -1, "a release after a cancel activates nothing");

    p = slak_press_begin(-1, 1);
    SLIM_CHECK_MSG(p.down && !p.over && slak_press_release(&p, -1) == -1,
                   "a press on nothing activates nothing");
}

/* A row's press follows the pointer by its height alone, clamped to the
 * rows, and acts on the row it reached; its loop wakes on the table's ticks
 * (R31). */
static void row_press_follows_the_pointer(void) {
    SLIM_CHECK(slak_list_row_at(0, 24, 600) == 0);
    SLIM_CHECK(slak_list_row_at(23.9f, 24, 600) == 0);
    SLIM_CHECK(slak_list_row_at(24, 24, 600) == 1);
    SLIM_CHECK_MSG(slak_list_row_at(-40, 24, 600) == 0, "above the list, the first row");
    SLIM_CHECK_MSG(slak_list_row_at(99999, 24, 600) == 599, "below the list, the last row");
    SLIM_CHECK(slak_list_row_at(10, 24, 0) == -1);

    slak_press p = slak_press_begin(2, 1);
    slak_press_retarget(&p, 5);
    SLIM_CHECK_MSG(slak_press_target(&p) == 5 && p.over, "the press moves to the row it selected");
    SLIM_CHECK_MSG(slak_press_release(&p, 5) == 5, "and acts on it at the release");
    slak_press_retarget(&p, 7);
    SLIM_CHECK_MSG(slak_press_target(&p) == -1, "with no press down, nothing moves");

    SLIM_CHECK(slak_list_next_tick(10.0, 10.01) == 10.0 + SLAK_LIST_TICK);
    SLIM_CHECK_MSG(slak_list_next_tick(10.0, 10.07) == 10.0 + SLAK_LIST_TICK,
                   "a tick a little late keeps the period's beat");
    SLIM_CHECK_MSG(slak_list_next_tick(10.0, 11.0) == 11.0 + SLAK_LIST_TICK,
                   "a loop a whole period behind starts again from now");
}

/* How a press is followed is AppKit's own controls' (R11, R12, R14): a
 * control over its part, off it, and a list's row each ask for their own
 * events, and a press on nothing, or no press, is followed by no loop. */
static void press_tracking_follows_the_native_loops(void) {
    slak_press p = slak_press_none();
    SLIM_CHECK_MSG(slak_press_tracking(&p, false) == SLAK_TRACK_NONE, "no press, no loop");
    p = slak_press_begin(-1, 1);
    SLIM_CHECK_MSG(slak_press_tracking(&p, false) == SLAK_TRACK_NONE, "a press on nothing, no loop");

    p = slak_press_begin(2, 1);
    SLIM_CHECK_MSG(slak_press_tracking(&p, false) == SLAK_TRACK_OVER, "a control's press over its part");
    slak_press_move(&p, -1);
    SLIM_CHECK_MSG(slak_press_tracking(&p, false) == SLAK_TRACK_OFF, "dragged off, the off loop");
    slak_press_move(&p, 2);
    SLIM_CHECK_MSG(slak_press_tracking(&p, false) == SLAK_TRACK_OVER, "dragged back, the over loop again");
    slak_press_release(&p, 2);
    SLIM_CHECK_MSG(slak_press_tracking(&p, false) == SLAK_TRACK_NONE, "released, no loop");

    p = slak_press_begin(4, 1);
    SLIM_CHECK_MSG(slak_press_tracking(&p, true) == SLAK_TRACK_LIST, "a row's press is the list's loop");
    slak_press_move(&p, -1);
    SLIM_CHECK_MSG(slak_press_tracking(&p, true) == SLAK_TRACK_LIST, "wherever the pointer goes");
}

/* What a press's loop throws away as it moves on (R11, R12, R27): a control
 * leaving its part, by the drag that takes it off or by the release over
 * it, throws away every queued event; a row's release, the queued scrolls;
 * nothing else throws anything away. */
static void press_discard_follows_the_native_loops(void) {
    SLIM_CHECK_MSG(slak_press_discard(SLAK_TRACK_OVER, SLAK_TRACK_NONE) == SLAK_DISCARD_ALL,
                   "released over its part, a control throws away every queued event");
    SLIM_CHECK_MSG(slak_press_discard(SLAK_TRACK_OVER, SLAK_TRACK_OFF) == SLAK_DISCARD_ALL,
                   "dragged off its part, the same");
    SLIM_CHECK_MSG(slak_press_discard(SLAK_TRACK_OVER, SLAK_TRACK_OVER) == SLAK_DISCARD_NOTHING,
                   "a drag over its part throws nothing away");
    SLIM_CHECK_MSG(slak_press_discard(SLAK_TRACK_OFF, SLAK_TRACK_NONE) == SLAK_DISCARD_NOTHING,
                   "released off its part, nothing");
    SLIM_CHECK_MSG(slak_press_discard(SLAK_TRACK_OFF, SLAK_TRACK_OVER) == SLAK_DISCARD_NOTHING,
                   "dragged back over it, nothing");
    SLIM_CHECK_MSG(slak_press_discard(SLAK_TRACK_LIST, SLAK_TRACK_NONE) == SLAK_DISCARD_SCROLLS,
                   "a row's release throws away the queued scrolls");
    SLIM_CHECK_MSG(slak_press_discard(SLAK_TRACK_LIST, SLAK_TRACK_LIST) == SLAK_DISCARD_NOTHING,
                   "a row's drag, nothing");
    SLIM_CHECK_MSG(slak_press_discard(SLAK_TRACK_NONE, SLAK_TRACK_NONE) == SLAK_DISCARD_NOTHING,
                   "a press on nothing runs no loop and throws nothing away");
}

/* A row type-select tries, recorded; a match is the row given. */
typedef struct {
    int tried[16];
    int n;
    int match;
} tried_rows;

static bool try_row(int row, void *ctx) {
    tried_rows *t = ctx;
    if (t->n < 16) {
        t->tried[t->n] = row;
    }
    t->n++;
    return row == t->match;
}

/* Type-select as NSTableView's, read by probe: a new search starts after
 * the selected row and ends before it, wrapping; an extended search starts
 * at the selected row and ends where the search began; a search with
 * nothing selected tries every row from the first; a key extends the held
 * search within 1.25 s of the last key, failed or not. */
static void type_select_follows_the_table(void) {
    int from, to;
    slak_type_select_range(false, 3, 0, 600, &from, &to);
    SLIM_CHECK_MSG(from == 4 && to == 3, "a new search: after the selection, ending before it");
    slak_type_select_range(false, 599, 0, 600, &from, &to);
    SLIM_CHECK_MSG(from == 0 && to == 599, "after the last row it wraps to the first");
    slak_type_select_range(false, -1, 0, 600, &from, &to);
    SLIM_CHECK_MSG(from == 0 && to == 0, "with nothing selected, from the first round to it");
    slak_type_select_range(true, 16, 3, 600, &from, &to);
    SLIM_CHECK_MSG(from == 16 && to == 3, "an extended search: from the selection to where the search began");
    slak_type_select_range(true, -1, 0, 600, &from, &to);
    SLIM_CHECK_MSG(from == 0 && to == 0, "an extended search with nothing selected starts where it ends");

    tried_rows t = {.match = 2};
    SLIM_CHECK(slak_type_select_next(0, 0, 5, try_row, &t) == 2 && t.n == 3);
    t = (tried_rows){.match = -1};
    SLIM_CHECK_MSG(slak_type_select_next(0, 0, 5, try_row, &t) == -1 && t.n == 5,
                   "from a row round to itself, every row is tried once");
    t = (tried_rows){.match = -1};
    SLIM_CHECK_MSG(slak_type_select_next(4, 3, 6, try_row, &t) == -1 && t.n == 5 && t.tried[0] == 4 &&
                       t.tried[1] == 5 && t.tried[2] == 0 && t.tried[4] == 2,
                   "the end row is not tried, and the search wraps");
    t = (tried_rows){.match = 1};
    SLIM_CHECK_MSG(slak_type_select_next(1, 0, 6, try_row, &t) == 1 && t.n == 1, "the start row is tried first");
    t = (tried_rows){.match = 0};
    SLIM_CHECK(slak_type_select_next(0, 0, 0, try_row, &t) == -1 && t.n == 0);

    SLIM_CHECK(SLAK_TYPE_SELECT_TIMEOUT == 1.25);
    SLIM_CHECK_MSG(!slak_type_select_extends(false, 10.0, 10.1), "with no search held, a key begins one");
    SLIM_CHECK(slak_type_select_extends(true, 10.0, 11.2));
    SLIM_CHECK_MSG(!slak_type_select_extends(true, 10.0, 11.25), "1.25 s after the last key, a new search");
}

/* Lit for the keyboard and emphasized: window key and first responder.
 * Lit for the pointer: shown and app active. Every one of the sixteen
 * records, against the rule written out. */
static void lit_follows_the_rule(void) {
    for (int bits = 0; bits < 16; bits++) {
        slak_lit_facts f = {
            .shown = bits & 1, .app_active = bits & 2, .window_key = bits & 4, .first_responder = bits & 8};
        slak_lit lit = slak_lit_from(f);
        bool keyboard = f.window_key && f.first_responder;
        SLIM_CHECK_MSG(lit.keyboard == keyboard && lit.emphasized == keyboard,
                       "keyboard and emphasis: key and first responder");
        SLIM_CHECK_MSG(lit.pointer == (f.shown && f.app_active), "pointer: shown and active");
    }
    slak_lit_facts a = {true, false, true, false};
    slak_lit_facts b = a;
    SLIM_CHECK(slak_lit_facts_equal(a, b));
    b.first_responder = true;
    SLIM_CHECK(!slak_lit_facts_equal(a, b));
}

/* A row keeps its key through an insert, a remove and a move around it; an
 * inserted row takes a key never given before, so a key once removed is
 * never seen again; and an index out of range changes nothing. */
static void row_keys_follow_their_rows(void) {
    slak_row_keys rk;
    slak_row_keys_init(&rk, 4);
    SLIM_CHECK_MSG(rk.count == 4 && slak_row_keys_key(&rk, 0) == 0 && slak_row_keys_key(&rk, 3) == 3,
                   "a list that never changed keys each row by its index");
    SLIM_CHECK(slak_row_keys_insert(&rk, 0) == 4);
    SLIM_CHECK_MSG(rk.count == 5 && slak_row_keys_key(&rk, 0) == 4 && slak_row_keys_key(&rk, 1) == 0 &&
                       slak_row_keys_key(&rk, 4) == 3,
                   "an insert at 0 moves every row down one with its key");
    SLIM_CHECK(slak_row_keys_remove(&rk, 2));
    SLIM_CHECK_MSG(rk.count == 4 && slak_row_keys_key(&rk, 2) == 2 && slak_row_keys_key(&rk, 3) == 3,
                   "a remove closes the rows below up with their keys");
    SLIM_CHECK(slak_row_keys_insert(&rk, 4) == 5);
    SLIM_CHECK_MSG(slak_row_keys_key(&rk, 4) == 5, "an insert at the end takes the next key, not the removed one");
    SLIM_CHECK(slak_row_keys_move(&rk, 4, 0));
    SLIM_CHECK_MSG(slak_row_keys_key(&rk, 0) == 5 && slak_row_keys_key(&rk, 1) == 4 && slak_row_keys_key(&rk, 4) == 3,
                   "a move up carries its key and pushes the rows between down");
    SLIM_CHECK(slak_row_keys_move(&rk, 0, 3));
    SLIM_CHECK_MSG(slak_row_keys_key(&rk, 3) == 5 && slak_row_keys_key(&rk, 0) == 4 && slak_row_keys_key(&rk, 2) == 2,
                   "a move down carries its key and pulls the rows between up");
    SLIM_CHECK(slak_row_keys_insert(&rk, 6) == UINT32_MAX && !slak_row_keys_remove(&rk, 5) &&
               !slak_row_keys_remove(&rk, -1) && !slak_row_keys_move(&rk, 0, 5) && rk.count == 5);
    for (int i = 0; i < 20; i++) {
        SLIM_CHECK(slak_row_keys_insert(&rk, 0) != UINT32_MAX);
    }
    SLIM_CHECK_MSG(rk.count == 25 && slak_row_keys_key(&rk, 24) == 3, "the record grows and keeps its keys");
    uint32_t next = rk.next;
    SLIM_CHECK(slak_row_keys_reset(&rk, 30));
    SLIM_CHECK_MSG(rk.count == 30 && slak_row_keys_key(&rk, 0) == next && slak_row_keys_key(&rk, 29) == next + 29,
                   "a reset makes every row anew under keys never given before");
    SLIM_CHECK(slak_row_keys_reset(&rk, 0) && rk.count == 0);
    slak_row_keys_free(&rk);
    slak_row_keys empty;
    slak_row_keys_init(&empty, 0);
    SLIM_CHECK(empty.count == 0 && slak_row_keys_insert(&empty, 0) == 0 && slak_row_keys_key(&empty, 0) == 0);
    slak_row_keys_free(&empty);
}

/* A row's index through each change, as the table's selection follows its
 * row (R35): pushed down by an insert at or above it, pulled up by a remove
 * above it, gone with its own remove, carried by its own move, and shifted
 * one by a move across it. */
static void row_index_follows_its_row(void) {
    SLIM_CHECK(slak_row_index_after(SLAK_ROW_INSERT, 2, 0, 3) == 4);
    SLIM_CHECK(slak_row_index_after(SLAK_ROW_INSERT, 3, 0, 3) == 4);
    SLIM_CHECK(slak_row_index_after(SLAK_ROW_INSERT, 4, 0, 3) == 3);
    SLIM_CHECK(slak_row_index_after(SLAK_ROW_REMOVE, 2, 0, 3) == 2);
    SLIM_CHECK(slak_row_index_after(SLAK_ROW_REMOVE, 3, 0, 3) == -1);
    SLIM_CHECK(slak_row_index_after(SLAK_ROW_REMOVE, 4, 0, 3) == 3);
    SLIM_CHECK_MSG(slak_row_index_after(SLAK_ROW_MOVE, 3, 0, 3) == 0, "a moved row goes where it is moved");
    SLIM_CHECK(slak_row_index_after(SLAK_ROW_MOVE, 5, 1, 3) == 4);
    SLIM_CHECK(slak_row_index_after(SLAK_ROW_MOVE, 1, 5, 3) == 2);
    SLIM_CHECK(slak_row_index_after(SLAK_ROW_MOVE, 1, 5, 6) == 6);
    SLIM_CHECK(slak_row_index_after(SLAK_ROW_MOVE, 5, 1, 0) == 0);
    SLIM_CHECK_MSG(slak_row_index_after(SLAK_ROW_INSERT, 0, 0, -1) == -1, "nothing stays nothing");
}

/* A row's height follows it through each change, as its key does, and
 * where each row starts is summed again below the first that changed. */
static void row_heights_follow_their_rows(void) {
    slak_row_heights rh = {0};
    SLIM_CHECK_MSG(slak_row_heights_row_at(&rh, 0) == -1 && slak_row_heights_top(&rh, 0) == 0,
                   "no rows: no row at any height, and nothing tall");
    SLIM_CHECK(slak_row_heights_reset(&rh, 4));
    slak_row_heights_set_fallback(&rh, 20);
    SLIM_CHECK_MSG(slak_row_heights_top(&rh, 4) == 80 && slak_row_heights_height(&rh, 2) == 20,
                   "a row never set takes the list's height");
    SLIM_CHECK(slak_row_heights_set(&rh, 1, 50));
    SLIM_CHECK_MSG(slak_row_heights_top(&rh, 2) == 70 && slak_row_heights_top(&rh, 4) == 110,
                   "a row set re-tiles the rows below it");
    SLIM_CHECK(slak_row_heights_set(&rh, 3, -1));
    SLIM_CHECK_MSG(slak_row_heights_height(&rh, 3) == 20, "-1 is the list's height");
    SLIM_CHECK_MSG(slak_row_heights_row_at(&rh, -5) == 0 && slak_row_heights_row_at(&rh, 19.5) == 0 &&
                       slak_row_heights_row_at(&rh, 20) == 1 && slak_row_heights_row_at(&rh, 69.9) == 1 &&
                       slak_row_heights_row_at(&rh, 70) == 2 && slak_row_heights_row_at(&rh, 500) == 3,
                   "the row at a height is the one it falls in, clamped to the rows");
    SLIM_CHECK(slak_row_heights_insert(&rh, 0, 30));
    SLIM_CHECK_MSG(rh.count == 5 && slak_row_heights_height(&rh, 2) == 50 && slak_row_heights_top(&rh, 2) == 50 &&
                       slak_row_heights_top(&rh, 5) == 140,
                   "an insert above pushes the rows and their heights down");
    SLIM_CHECK(slak_row_heights_move(&rh, 2, 4));
    SLIM_CHECK_MSG(slak_row_heights_height(&rh, 4) == 50 && slak_row_heights_height(&rh, 2) == 20 &&
                       slak_row_heights_top(&rh, 4) == 90,
                   "a move carries its height");
    SLIM_CHECK(slak_row_heights_remove(&rh, 4));
    SLIM_CHECK_MSG(rh.count == 4 && slak_row_heights_top(&rh, 4) == 90, "a remove takes its height with it");
    slak_row_heights_set_fallback(&rh, 10);
    SLIM_CHECK_MSG(slak_row_heights_top(&rh, 4) == 60, "a new list height re-tiles every row that takes it");
    SLIM_CHECK(!slak_row_heights_set(&rh, 4, 1) && !slak_row_heights_insert(&rh, 5, 1) &&
               !slak_row_heights_remove(&rh, -1) && !slak_row_heights_move(&rh, 0, 4) && rh.count == 4);
    for (int i = 0; i < 20; i++) {
        SLIM_CHECK(slak_row_heights_insert(&rh, rh.count, 2));
    }
    SLIM_CHECK_MSG(rh.count == 24 && slak_row_heights_top(&rh, 24) == 100, "the record grows and keeps its heights");
    slak_row_heights_free(&rh);
}

const slim_test_case slak_input_tests[] = {
    {"slak input: a point hits the topmost target", hit_takes_the_topmost_rect},
    {"slak input: pointer state follows hover and press", pointer_state_follows_hover_and_press},
    {"slak input: a release activates only where the press began",
     release_activates_only_where_the_press_began},
    {"slak input: Tab walks the stops and leaves past the ends", tab_walks_the_stops_and_leaves},
    {"slak input: the arrow-key cursor moves over a list", cursor_moves_over_the_list},
    {"slak input: the focus marks wrap the box", focus_marks_wrap_the_box},
    {"slak input: commands are read from their names", commands_are_read_from_their_names},
    {"slak input: commands move a list's cursor and a segmented mark",
     commands_move_the_cursor_and_the_mark},
    {"slak input: a segmented press follows the pointer as its system's does", segment_press_follows_the_system},
    {"slak input: a switch released off it takes the side its pointer is on", switch_release_off_takes_the_side},
    {"slak input: a list reads its keys as the table does", list_reads_its_keys_as_the_table},
    {"slak input: Tab reaches what the Keyboard navigation setting says",
     tab_reaches_what_the_setting_says},
    {"slak input: the press record tracks one press", press_record_tracks_one_press},
    {"slak input: a row's press follows the pointer as the table's does", row_press_follows_the_pointer},
    {"slak input: a press is followed by the loop its native control runs", press_tracking_follows_the_native_loops},
    {"slak input: a press's loop throws away what its native control's does", press_discard_follows_the_native_loops},
    {"slak input: the lit state follows its rule", lit_follows_the_rule},
    {"slak input: type-select tries the rows the table tries", type_select_follows_the_table},
    {"slak input: a row keeps its key as its index changes", row_keys_follow_their_rows},
    {"slak input: a row's index follows it through a change", row_index_follows_its_row},
    {"slak input: a row's height follows it through a change", row_heights_follow_their_rows},
    {NULL, NULL},
};
