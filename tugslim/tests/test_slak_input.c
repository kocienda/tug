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

/* A press during a glide drops the rest of it and lets its end through; a
 * touch before the press keeps the glide stoppable; moving fingers and the
 * glide's end clear the stop; a press with no glide stops nothing. */
static void press_stops_a_glide(void) {
    slak_glide g = {0};
    SLIM_CHECK_MSG(!slak_glide_press(&g), "a press with nothing gliding stops nothing");
    SLIM_CHECK(slak_glide_scroll(&g, SLAK_PHASE_BEGAN, SLAK_PHASE_NONE));
    SLIM_CHECK(slak_glide_scroll(&g, SLAK_PHASE_CHANGED, SLAK_PHASE_NONE));
    SLIM_CHECK(slak_glide_scroll(&g, SLAK_PHASE_ENDED, SLAK_PHASE_NONE));
    SLIM_CHECK_MSG(!slak_glide_press(&g), "the fingers' run alone is no glide");
    SLIM_CHECK(slak_glide_scroll(&g, SLAK_PHASE_NONE, SLAK_PHASE_BEGAN));
    SLIM_CHECK(slak_glide_scroll(&g, SLAK_PHASE_NONE, SLAK_PHASE_CHANGED));

    SLIM_CHECK_MSG(slak_glide_scroll(&g, SLAK_PHASE_MAY_BEGIN, SLAK_PHASE_NONE),
                   "the click's touch passes");
    SLIM_CHECK_MSG(slak_glide_press(&g), "and its press stops the glide the touch left running");
    SLIM_CHECK_MSG(!slak_glide_scroll(&g, SLAK_PHASE_NONE, SLAK_PHASE_CHANGED),
                   "the rest of the glide is dropped");
    SLIM_CHECK_MSG(slak_glide_scroll(&g, SLAK_PHASE_NONE, SLAK_PHASE_ENDED),
                   "its end goes through, so a stretched list springs back");
    SLIM_CHECK_MSG(slak_glide_scroll(&g, SLAK_PHASE_NONE, SLAK_PHASE_BEGAN),
                   "the next glide is passed");

    SLIM_CHECK(slak_glide_press(&g));
    SLIM_CHECK(!slak_glide_scroll(&g, SLAK_PHASE_NONE, SLAK_PHASE_CHANGED));
    SLIM_CHECK_MSG(slak_glide_scroll(&g, SLAK_PHASE_BEGAN, SLAK_PHASE_NONE),
                   "fingers moving again begin a gesture of their own");
    SLIM_CHECK_MSG(!slak_glide_press(&g), "and leave nothing gliding to stop");

    SLIM_CHECK_MSG(slak_glide_scroll(&g, SLAK_PHASE_NONE, SLAK_PHASE_NONE),
                   "a wheel with no phases always passes");
}

const slim_test_case slak_input_tests[] = {
    {"slak input: a point hits the topmost target", hit_takes_the_topmost_rect},
    {"slak input: pointer state follows hover and press", pointer_state_follows_hover_and_press},
    {"slak input: a release activates only where the press began",
     release_activates_only_where_the_press_began},
    {"slak input: Tab walks the stops and leaves past the ends", tab_walks_the_stops_and_leaves},
    {"slak input: the arrow-key cursor moves over a list", cursor_moves_over_the_list},
    {"slak input: the focus marks wrap the box", focus_marks_wrap_the_box},
    {"slak input: a press stops a glide", press_stops_a_glide},
    {NULL, NULL},
};
