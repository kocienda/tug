/*
 * test_slak_tooltip.c — the rules of a surface's tooltip, with no window. A
 * case of what happens by default names the reading it comes from, under
 * *Tooltips* in tugslim/READING.md; the others are what an owner can choose.
 */
#include "slak_tooltip.h"
#include "slim_test.h"

#include <math.h>

/* Two neighbours, and a third. */
enum { SAVE = 1, OPEN = 2, PRINT = 3 };

static const slim_rect kScreen = {0, 0, 1024, 768};

static bool near(double a, double b) {
    return fabs(a - b) < 1e-3;
}

static bool is_rect(slim_rect r, float x, float y, float w, float h) {
    return near(r.x, x) && near(r.y, y) && near(r.w, w) && near(r.h, h);
}

/* What the surface does as time passes to `now`: each tick as it is due, and
 * every tooltip asked for put on the screen. */
static void run_to(slak_tooltip_track *t, double now) {
    for (double due = slak_tooltip_deadline(t); due <= now; due = slak_tooltip_deadline(t)) {
        slak_tooltip_tick(t, due);
        if (t->wanted) {
            slak_tooltip_opened(t, due);
        }
    }
}

static void point_at(slak_tooltip_track *t, slim_id part, double now) {
    const slak_tooltip_choices c = slak_tooltip_native();
    run_to(t, now);
    slak_tooltip_pointer(t, part, &c, now);
}

/* Save's tooltip, opened by a pointer that entered at 0 and is still there
 * at 2. */
static slak_tooltip_track standing(void) {
    slak_tooltip_track t = slak_tooltip_track_make(true);
    point_at(&t, SAVE, 0);
    run_to(&t, 2);
    return t;
}

/* When the tooltip of the part pointed at opens, or INFINITY. */
static double opens_at(const slak_tooltip_track *t) {
    return t->waiting ? t->due_at : INFINITY;
}

/* ---- By default ------------------------------------------------------------ */

static void opens_after_its_delay(void) {
    slak_tooltip_track t = slak_tooltip_track_make(true);
    SLIM_CHECK(isinf(slak_tooltip_deadline(&t)));
    point_at(&t, SAVE, 10);
    /* Moving inside the part does not start the wait again. */
    for (double now = 10.4; now < 11.5; now += 0.4) {
        point_at(&t, SAVE, now);
    }
    SLIM_CHECK(near(slak_tooltip_deadline(&t), 11.5));
    slak_tooltip_tick(&t, 11.499);
    SLIM_CHECK(!t.wanted && !t.part);
    slak_tooltip_tick(&t, 11.5);
    SLIM_CHECK(t.wanted == SAVE && !t.part);
    slak_tooltip_opened(&t, 11.5);
    SLIM_CHECK(t.part == SAVE && !t.wanted && !t.by_focus);
}

static void leaving_first_opens_none(void) {
    slak_tooltip_track t = slak_tooltip_track_make(true);
    point_at(&t, SAVE, 0);
    point_at(&t, 0, 1.4);
    SLIM_CHECK(isinf(slak_tooltip_deadline(&t)));
    /* A neighbour pays its own delay in full when none has stood. */
    point_at(&t, SAVE, 2);
    point_at(&t, OPEN, 3);
    SLIM_CHECK(near(opens_at(&t), 4.5));
}

static void neighbour_takes_over_sooner(void) {
    slak_tooltip_track t = standing();
    point_at(&t, OPEN, 2);
    SLIM_CHECK(near(opens_at(&t), 2.3) && t.part == SAVE);
    /* One crossed on the way shows nothing. */
    point_at(&t, PRINT, 2.2);
    SLIM_CHECK(near(opens_at(&t), 2.5));
    run_to(&t, 2.5);
    SLIM_CHECK(t.part == PRINT && !t.leaving);
    SLIM_CHECK(slak_tooltip_looks(&t, 2.5).opacity == 1 && isinf(slak_tooltip_deadline(&t)));
}

static void quicker_wait_lapses(void) {
    slak_tooltip_track t = standing();
    point_at(&t, 0, 2);
    slak_tooltip_track late = t;
    point_at(&t, OPEN, 2.48);
    SLIM_CHECK(near(opens_at(&t), 2.78));
    /* The old one is still fading. */
    point_at(&late, OPEN, 2.53);
    SLIM_CHECK(late.part == SAVE && near(opens_at(&late), 4.03));
    /* After a press the half second is the same. */
    t = standing();
    slak_tooltip_press(&t, 2);
    slak_tooltip_release(&t);
    late = t;
    point_at(&t, OPEN, 2.4);
    point_at(&late, OPEN, 2.6);
    SLIM_CHECK(near(opens_at(&t), 2.7) && near(opens_at(&late), 4.1));
}

static void back_in_time_it_stays(void) {
    slak_tooltip_track t = standing();
    point_at(&t, 0, 2);
    slak_tooltip_track late = t;
    point_at(&t, SAVE, 2.45);
    run_to(&t, 30);
    SLIM_CHECK(t.part == SAVE && !t.leaving && near(t.opened_at, 1.5));
    /* Once it fades, it opens again after the full wait. */
    point_at(&late, SAVE, 2.6);
    SLIM_CHECK(near(opens_at(&late), 4.1));
}

static void stays_as_long_as_the_pointer(void) {
    slak_tooltip_track t = standing();
    SLIM_CHECK(isinf(slak_tooltip_deadline(&t)));
    run_to(&t, 3600);
    SLIM_CHECK(t.part == SAVE && slak_tooltip_looks(&t, 3600).opacity == 1);
}

/* It is gone at once, and does not come back while the pointer stays. */
static bool closed_for_the_stay(slak_tooltip_track *t) {
    if (t->part || t->waiting || !isinf(slak_tooltip_deadline(t)) || slak_tooltip_looks(t, 3).opacity != 0) {
        return false;
    }
    point_at(t, SAVE, 4);
    if (t->waiting) {
        return false;
    }
    point_at(t, 0, 5);
    point_at(t, SAVE, 6);
    return near(opens_at(t), 7.5);
}

static void press_or_key_closes_it(void) {
    slak_tooltip_track t = standing();
    slak_tooltip_press(&t, 3);
    slak_tooltip_release(&t);
    SLIM_CHECK(closed_for_the_stay(&t));
    t = standing();
    slak_tooltip_key(&t, 3);
    SLIM_CHECK(closed_for_the_stay(&t));
    /* One that lingers goes at once too. */
    t = standing();
    point_at(&t, 0, 2);
    slak_tooltip_press(&t, 2.1);
    SLIM_CHECK(!t.part);
}

static void menu_or_another_app_closes_it(void) {
    slak_tooltip_track t = standing();
    slak_tooltip_menu(&t, true, 3);
    slak_tooltip_menu(&t, false, 3.5);
    SLIM_CHECK(closed_for_the_stay(&t));
    /* Made active again under a still pointer, none opens. */
    t = standing();
    slak_tooltip_app(&t, false, 3);
    slak_tooltip_app(&t, true, 3.5);
    SLIM_CHECK(closed_for_the_stay(&t));
}

static void scroll_closes_it_and_the_next_waits(void) {
    slak_tooltip_track t = standing();
    slak_tooltip_scrolled(&t, 3);
    SLIM_CHECK(!t.part);
    point_at(&t, OPEN, 3);
    slak_tooltip_track longer = t;
    run_to(&t, 3.3);
    SLIM_CHECK(t.part == OPEN);
    /* A longer scroll: the wait is a full one, from its end. */
    for (int i = 1; i <= 10; i++) {
        slak_tooltip_scrolled(&longer, 3 + 0.1 * i);
        point_at(&longer, OPEN + (slim_id)i, 3 + 0.1 * i);
    }
    SLIM_CHECK(!longer.part && near(opens_at(&longer), 5.5));
}

static void part_gone_takes_it(void) {
    slak_tooltip_track t = standing();
    slak_tooltip_part_gone(&t, OPEN, 3);
    SLIM_CHECK(t.part == SAVE);
    slak_tooltip_part_gone(&t, SAVE, 3);
    SLIM_CHECK(!t.part && !t.over);
    point_at(&t, OPEN, 10);
    slak_tooltip_part_gone(&t, OPEN, 10.5);
    SLIM_CHECK(!t.waiting && isinf(slak_tooltip_deadline(&t)));
}

static void what_lets_one_open(void) {
    /* Not in an app that is not active, nor beside a menu. */
    slak_tooltip_track t = slak_tooltip_track_make(false);
    point_at(&t, SAVE, 0);
    SLIM_CHECK(!t.waiting);
    slak_tooltip_app(&t, true, 1);
    SLIM_CHECK(!t.waiting);
    slak_tooltip_menu(&t, true, 1);
    point_at(&t, OPEN, 2);
    SLIM_CHECK(!t.waiting);
    slak_tooltip_menu(&t, false, 3);
    /* A press held opens none, during it or after. */
    slak_tooltip_press(&t, 3);
    point_at(&t, SAVE, 4);
    SLIM_CHECK(!t.waiting);
    slak_tooltip_release(&t);
    point_at(&t, SAVE, 5);
    SLIM_CHECK(!t.waiting);
    point_at(&t, OPEN, 10);
    SLIM_CHECK(near(opens_at(&t), 11.5));
    /* A click before one is due cancels it for that stay. */
    slak_tooltip_press(&t, 11);
    slak_tooltip_release(&t);
    run_to(&t, 20);
    SLIM_CHECK(!t.part);
}

static void focus_opens_none(void) {
    slak_tooltip_track t = slak_tooltip_track_make(true);
    const slak_tooltip_choices c = slak_tooltip_native();
    slak_tooltip_focus(&t, SAVE, &c, 0);
    SLIM_CHECK(!t.waiting && isinf(slak_tooltip_deadline(&t)));
}

static void stands_by_the_pointer(void) {
    const slak_tooltip_placement place = slak_tooltip_native().place;
    /* The part counts for nothing. */
    const slim_rect part = {200, 80, 300, 60};
    slim_point p = {300, 100};
    slak_tooltip_place at = slak_tooltip_put(place, &p, part, 80, 28, kScreen);
    SLIM_CHECK(is_rect(at.bubble, 300, 119, 80, 28) && at.arrow.side == SLIM_SIDE_NONE);
    /* No room on the right, then none below; it may stand over the Dock. */
    p = (slim_point){1000, 100};
    SLIM_CHECK(is_rect(slak_tooltip_put(place, &p, part, 80, 28, kScreen).bubble, 943, 119, 80, 28));
    p = (slim_point){300, 721};
    SLIM_CHECK(is_rect(slak_tooltip_put(place, &p, part, 80, 28, kScreen).bubble, 300, 740, 80, 28));
    p = (slim_point){300, 722};
    SLIM_CHECK(is_rect(slak_tooltip_put(place, &p, part, 80, 28, kScreen).bubble, 300, 677, 80, 28));
    SLIM_CHECK(is_rect(slak_tooltip_put(place, &p, part, 80, 81.5f, kScreen).bubble, 300, 623, 80, 81.5f));
    /* On a screen that is not at 0,0, and between whole points. */
    p = (slim_point){-20.4f, -900.4f};
    at = slak_tooltip_put(place, &p, part, 80, 28, (slim_rect){-1440, -900.4f, 1440, 900});
    SLIM_CHECK(is_rect(at.bubble, -81, -881, 80, 28));
    /* Never to the right of the pointer (R50-gap). */
    p = (slim_point){335.6f, 92};
    SLIM_CHECK(is_rect(slak_tooltip_put(place, &p, part, 80, 28, kScreen).bubble, 335, 111, 80, 28));
    p = (slim_point){433.9999f, 92};
    SLIM_CHECK(is_rect(slak_tooltip_put(place, &p, part, 80, 28, kScreen).bubble, 434, 111, 80, 28));
    /* Too tall for either side, it is on the screen from its top. */
    p = (slim_point){300, 300};
    SLIM_CHECK(slak_tooltip_put(place, &p, part, 80, 900, kScreen).bubble.y == 0);
}

static void comes_at_once_and_fades(void) {
    slak_tooltip_track t = standing();
    slak_tooltip_look look = slak_tooltip_looks(&t, 1.5);
    SLIM_CHECK(look.opacity == 1 && look.scale == 1 && !look.moving);
    point_at(&t, 0, 2);
    SLIM_CHECK(near(slak_tooltip_deadline(&t), 2.5));
    /* Whole from its first moment, and asked before it, so a neighbour taking
     * over leaves no frame with nothing in it (R50-gap). */
    SLIM_CHECK(slak_tooltip_looks(&t, 1.49).opacity == 1);
    look = slak_tooltip_looks(&t, 2.49);
    SLIM_CHECK(look.opacity == 1 && !look.moving);
    slak_tooltip_tick(&t, 2.5);
    look = slak_tooltip_looks(&t, 2.5);
    SLIM_CHECK(look.opacity == 1 && look.moving && near(slak_tooltip_deadline(&t), 3.2));
    look = slak_tooltip_looks(&t, 2.675);
    SLIM_CHECK(near(look.opacity, 0.75) && look.scale == 1 && look.moving);
    SLIM_CHECK(near(slak_tooltip_looks(&t, 3.025).opacity, 0.25));
    run_to(&t, 3.3);
    SLIM_CHECK(!t.part && slak_tooltip_looks(&t, 3.3).opacity == 0 && isinf(slak_tooltip_deadline(&t)));
}

/* ---- What an owner chooses -------------------------------------------------- */

static void custom_delay(void) {
    slak_tooltip_track t = slak_tooltip_track_make(true);
    slak_tooltip_choices c = slak_tooltip_native();
    c.delay_ms = 200;
    slak_tooltip_pointer(&t, SAVE, &c, 0);
    SLIM_CHECK(near(opens_at(&t), 0.2));
    /* A changed one reaches the next hover, and not this one. */
    c.delay_ms = 800;
    slak_tooltip_pointer(&t, SAVE, &c, 0.1);
    SLIM_CHECK(near(opens_at(&t), 0.2));
    run_to(&t, 1);
    /* The next is sooner than a long delay, and never later than a short. */
    slak_tooltip_pointer(&t, OPEN, &c, 1);
    SLIM_CHECK(near(opens_at(&t), 1.3));
    c.delay_ms = 0;
    slak_tooltip_pointer(&t, PRINT, &c, 1.1);
    SLIM_CHECK(near(opens_at(&t), 1.1));
}

static void never_shows_none(void) {
    slak_tooltip_track t = standing();
    slak_tooltip_choices c = slak_tooltip_deck();
    c.delay_ms = SLAK_TOOLTIP_NEVER;
    slak_tooltip_pointer(&t, OPEN, &c, 2);
    SLIM_CHECK(!t.waiting && t.leaving);
    slak_tooltip_focus(&t, OPEN, &c, 2);
    SLIM_CHECK(!t.waiting);
}

static void declined_shows_none(void) {
    slak_tooltip_track t = standing();
    point_at(&t, OPEN, 2);
    slak_tooltip_tick(&t, 2.3);
    SLIM_CHECK(t.wanted == OPEN);
    slak_tooltip_declined(&t);
    point_at(&t, OPEN, 2.4);
    /* The one before it leaves as it would have. */
    SLIM_CHECK(!t.wanted && !t.waiting && t.part == SAVE && near(slak_tooltip_deadline(&t), 2.5));
}

static void placed_on_a_side(void) {
    slak_tooltip_placement place = slak_tooltip_deck().place;
    const slim_rect part = {400, 300, 100, 24};
    const slim_point p = {410, 310};
    /* Six points from the arrow's tip, and the pointer counts for nothing. */
    slak_tooltip_place at = slak_tooltip_put(place, &p, part, 60, 30, kScreen);
    SLIM_CHECK(is_rect(at.bubble, 420, 259, 60, 30));
    SLIM_CHECK(at.arrow.side == SLIM_SIDE_TOP && near(at.arrow.at, 30));
    place.side = SLIM_SIDE_RIGHT;
    place.align = SLAK_TOOLTIP_START;
    at = slak_tooltip_put(place, &p, part, 60, 30, kScreen);
    SLIM_CHECK(is_rect(at.bubble, 511, 300, 60, 30));
    SLIM_CHECK(at.arrow.side == SLIM_SIDE_RIGHT && near(at.arrow.at, 12));
    place.side = SLIM_SIDE_LEFT;
    place.align = SLAK_TOOLTIP_END;
    SLIM_CHECK(is_rect(slak_tooltip_put(place, &p, part, 60, 30, kScreen).bubble, 329, 294, 60, 30));
    place.side = SLIM_SIDE_BOTTOM;
    place.arrow = false;
    at = slak_tooltip_put(place, &p, part, 60, 30, kScreen);
    SLIM_CHECK(is_rect(at.bubble, 440, 330, 60, 30) && at.arrow.side == SLIM_SIDE_NONE);
}

static void side_without_room_flips(void) {
    slak_tooltip_placement place = slak_tooltip_deck().place;
    slak_tooltip_place at = slak_tooltip_put(place, NULL, (slim_rect){400, 20, 100, 24}, 60, 30, kScreen);
    SLIM_CHECK(is_rect(at.bubble, 420, 55, 60, 30) && at.arrow.side == SLIM_SIDE_BOTTOM);
    /* Moved along the edge, the arrow still points at the part's middle. */
    at = slak_tooltip_put(place, NULL, (slim_rect){980, 300, 40, 24}, 120, 30, kScreen);
    SLIM_CHECK(is_rect(at.bubble, 904, 259, 120, 30) && near(at.arrow.at, 96));
    /* At the very corner it comes no nearer than the rounding lets it, and
     * with nothing there to point at it is left out. */
    at = slak_tooltip_put(place, NULL, (slim_rect){1004, 300, 20, 24}, 120, 30, kScreen);
    SLIM_CHECK(at.arrow.side == SLIM_SIDE_TOP && near(at.arrow.at, 109));
    at = slak_tooltip_put(place, NULL, (slim_rect){1016, 300, 8, 24}, 120, 30, kScreen);
    SLIM_CHECK(is_rect(at.bubble, 904, 259, 120, 30) && at.arrow.side == SLIM_SIDE_NONE);
    /* With room on neither side it takes the roomier, held on the screen. */
    at = slak_tooltip_put(place, NULL, (slim_rect){400, 300, 100, 24}, 60, 500, kScreen);
    SLIM_CHECK(is_rect(at.bubble, 420, 268, 60, 500) && at.arrow.side == SLIM_SIDE_NONE);
}

static void without_a_pointer_it_stands_by_its_part(void) {
    const slak_tooltip_placement place = slak_tooltip_native().place;
    const slak_tooltip_place at = slak_tooltip_put(place, NULL, (slim_rect){400, 300, 100, 24}, 60, 30, kScreen);
    SLIM_CHECK(is_rect(at.bubble, 400, 330, 60, 30) && at.arrow.side == SLIM_SIDE_NONE);
}

static void focus_opens_one_when_asked(void) {
    slak_tooltip_track t = slak_tooltip_track_make(true);
    slak_tooltip_choices c = slak_tooltip_native();
    c.on_focus = true;
    slak_tooltip_focus(&t, SAVE, &c, 1);
    SLIM_CHECK(near(slak_tooltip_deadline(&t), 1));
    run_to(&t, 1);
    SLIM_CHECK(t.part == SAVE && t.by_focus);
    /* The pointer passing through takes nothing away. */
    point_at(&t, SAVE, 2);
    point_at(&t, 0, 3);
    SLIM_CHECK(t.part == SAVE && !t.leaving);
    /* Tab: the key closes it, and the next part's opens. */
    slak_tooltip_key(&t, 4);
    SLIM_CHECK(!t.part);
    slak_tooltip_focus(&t, OPEN, &c, 4);
    run_to(&t, 4);
    SLIM_CHECK(t.part == OPEN);
    /* One stands at a time: the pointer's takes its place. */
    point_at(&t, PRINT, 5);
    SLIM_CHECK(t.part == OPEN && !t.leaving);
    run_to(&t, 5.3);
    SLIM_CHECK(t.part == PRINT && !t.by_focus);
    /* The focus leaving it leaves the pointer's alone. */
    slak_tooltip_focus(&t, 0, NULL, 6);
    SLIM_CHECK(t.part == PRINT && !t.leaving);
    /* A focus that a press gave opens none. */
    slak_tooltip_press(&t, 7);
    slak_tooltip_focus(&t, PRINT, &c, 7);
    SLIM_CHECK(!t.waiting);
}

static void focus_leaving_takes_its_own(void) {
    slak_tooltip_track t = slak_tooltip_track_make(true);
    const slak_tooltip_choices c = slak_tooltip_deck();
    slak_tooltip_focus(&t, SAVE, &c, 1);
    run_to(&t, 1);
    slak_tooltip_track under = t;
    slak_tooltip_focus(&t, 0, NULL, 2);
    SLIM_CHECK(t.leaving);
    run_to(&t, 2.1);
    SLIM_CHECK(!t.part);
    /* With the pointer in the part it is the pointer's now. */
    slak_tooltip_pointer(&under, SAVE, &c, 1.5);
    slak_tooltip_focus(&under, 0, NULL, 2);
    SLIM_CHECK(under.part == SAVE && !under.leaving && !under.by_focus);
}

static void custom_coming_and_going(void) {
    slak_tooltip_track t = slak_tooltip_track_make(true);
    slak_tooltip_choices c = slak_tooltip_deck();
    slak_tooltip_pointer(&t, SAVE, &c, 0);
    run_to(&t, 0.2);
    /* CSS's `ease` is 0.8024 of the way at half its time. */
    slak_tooltip_look look = slak_tooltip_looks(&t, 0.2);
    SLIM_CHECK(look.opacity == 0 && near(look.scale, 0.96) && look.moving);
    look = slak_tooltip_looks(&t, 0.25);
    SLIM_CHECK(near(look.opacity, 0.8024) && near(look.scale, 0.9921) && look.moving);
    look = slak_tooltip_looks(&t, 0.301);
    SLIM_CHECK(look.opacity == 1 && look.scale == 1 && !look.moving);
    slak_tooltip_pointer(&t, 0, NULL, 1);
    slak_tooltip_tick(&t, 1);
    look = slak_tooltip_looks(&t, 1.04);
    SLIM_CHECK(near(look.opacity, 0.1976) && near(look.scale, 0.9679) && look.moving);
    run_to(&t, 1.08);
    SLIM_CHECK(!t.part);
    /* Left as it arrives, it goes from where it was. */
    c.arrival = c.departure = SLAK_TOOLTIP_FADE;
    slak_tooltip_pointer(&t, SAVE, &c, 5);
    run_to(&t, 5.2);
    slak_tooltip_pointer(&t, 0, NULL, 5.25);
    SLIM_CHECK(near(slak_tooltip_looks(&t, 5.25).opacity, 0.5));
    SLIM_CHECK(near(slak_tooltip_looks(&t, 5.29).opacity, 0.25));
}

static void reduced_motion_cuts(void) {
    slak_tooltip_track t = slak_tooltip_track_make(true);
    const slak_tooltip_choices c = slak_tooltip_reduced(slak_tooltip_native());
    slak_tooltip_pointer(&t, SAVE, &c, 0);
    run_to(&t, 1.5);
    SLIM_CHECK(slak_tooltip_looks(&t, 1.5).opacity == 1);
    slak_tooltip_pointer(&t, 0, NULL, 2);
    SLIM_CHECK(near(slak_tooltip_deadline(&t), 2.5) && slak_tooltip_looks(&t, 2.4).opacity == 1);
    run_to(&t, 2.5);
    SLIM_CHECK(!t.part && slak_tooltip_looks(&t, 2.5).opacity == 0);
    const slak_tooltip_choices deck = slak_tooltip_reduced(slak_tooltip_deck());
    slak_tooltip_pointer(&t, SAVE, &deck, 9);
    run_to(&t, 9.2);
    const slak_tooltip_look look = slak_tooltip_looks(&t, 9.2);
    SLIM_CHECK(look.opacity == 1 && look.scale == 1 && !look.moving);
}

const slim_test_case slak_tooltip_tests[] = {
    {"slak tooltip: R49, one opens 1.5 s after the pointer enters", opens_after_its_delay},
    {"slak tooltip: R49, a pointer gone sooner opens none", leaving_first_opens_none},
    {"slak tooltip: R50, a neighbour's takes over in 0.3 s", neighbour_takes_over_sooner},
    {"slak tooltip: R50, the quicker wait lapses in half a second", quicker_wait_lapses},
    {"slak tooltip: R50, back in time, it stays where it stood", back_in_time_it_stays},
    {"slak tooltip: R51, it stays as long as the pointer does", stays_as_long_as_the_pointer},
    {"slak tooltip: R52, a press or a key closes it for the stay", press_or_key_closes_it},
    {"slak tooltip: R52, a menu or another app closes it", menu_or_another_app_closes_it},
    {"slak tooltip: R52, a scroll closes it, and the next waits from its end", scroll_closes_it_and_the_next_waits},
    {"slak tooltip: it goes with its part", part_gone_takes_it},
    {"slak tooltip: R53, what lets one open", what_lets_one_open},
    {"slak tooltip: R53, focus opens none", focus_opens_none},
    {"slak tooltip: R54, it stands by the pointer", stands_by_the_pointer},
    {"slak tooltip: R55, it comes at once, lingers and fades", comes_at_once_and_fades},
    {"slak tooltip: a delay of the owner's", custom_delay},
    {"slak tooltip: Never shows none", never_shows_none},
    {"slak tooltip: one declined is not asked for again", declined_shows_none},
    {"slak tooltip: on a side of its part", placed_on_a_side},
    {"slak tooltip: a side with no room gives way", side_without_room_flips},
    {"slak tooltip: with no pointer it stands by its part", without_a_pointer_it_stands_by_its_part},
    {"slak tooltip: focus opens one when asked", focus_opens_one_when_asked},
    {"slak tooltip: the focus leaving takes its own", focus_leaving_takes_its_own},
    {"slak tooltip: comings and goings of the owner's", custom_coming_and_going},
    {"slak tooltip: reduced motion comes and goes in one step", reduced_motion_cuts},
    {NULL, NULL},
};
