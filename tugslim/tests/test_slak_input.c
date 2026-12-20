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
 * there; from no cursor, Down lands first and Up last. */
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
 * command carries it and its `moveBackward:` does not; Return, Escape and
 * ⌘Up are no command of a surface's; only a lone space activates, and a
 * lone back-tab character steps back. */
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
    SLIM_CHECK(slak_command_named("moveToBeginningOfDocument:") == SLAK_COMMAND_NONE);
    SLIM_CHECK(slak_command_named("selectNextKeyView:") == SLAK_COMMAND_NONE);
    SLIM_CHECK(slak_command_named(NULL) == SLAK_COMMAND_NONE);
    SLIM_CHECK(slak_command_typed(" ") == SLAK_COMMAND_ACTIVATE);
    SLIM_CHECK_MSG(slak_command_typed("\x19") == SLAK_COMMAND_PREVIOUS_STOP,
                   "Shift-Tab's character, which the table misses with Shift held, is back-tab");
    SLIM_CHECK(slak_command_typed("j") == SLAK_COMMAND_NONE);
    SLIM_CHECK(slak_command_typed("  ") == SLAK_COMMAND_NONE);
    SLIM_CHECK(slak_command_typed(NULL) == SLAK_COMMAND_NONE);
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
    SLIM_CHECK(slak_segment_mark(2, 3, SLAK_COMMAND_RIGHT) == 2);
    SLIM_CHECK(slak_segment_mark(1, 3, SLAK_COMMAND_LEFT) == 0);
    SLIM_CHECK(slak_segment_mark(0, 3, SLAK_COMMAND_LEFT) == 0);
    SLIM_CHECK(slak_segment_mark(1, 3, SLAK_COMMAND_DOWN) == 1);
    SLIM_CHECK(slak_segment_mark(1, 3, SLAK_COMMAND_ACTIVATE) == 1);
    SLIM_CHECK(slak_segment_mark(-1, 3, SLAK_COMMAND_RIGHT) == 1);
    SLIM_CHECK(slak_segment_mark(0, 0, SLAK_COMMAND_RIGHT) == -1);
}

/* Tab reaches a list always and a control only with Keyboard navigation on;
 * the walk steps over what it does not reach, from wherever a click left
 * the keyboard; a direction with no key-down is not the keyboard. */
static void tab_reaches_what_the_setting_says(void) {
    SLIM_CHECK(slak_stop_reachable(SLAK_STOP_LIST, false));
    SLIM_CHECK(slak_stop_reachable(SLAK_STOP_LIST, true));
    SLIM_CHECK(!slak_stop_reachable(SLAK_STOP_CONTROL, false));
    SLIM_CHECK(slak_stop_reachable(SLAK_STOP_CONTROL, true));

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
    {"slak input: Tab reaches what the Keyboard navigation setting says",
     tab_reaches_what_the_setting_says},
    {"slak input: the press record tracks one press", press_record_tracks_one_press},
    {"slak input: the lit state follows its rule", lit_follows_the_rule},
    {NULL, NULL},
};
