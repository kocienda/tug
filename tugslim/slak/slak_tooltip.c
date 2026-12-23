/*
 * slak_tooltip.c — the rules of a surface's tooltip, with no window.
 */
#include "slak_tooltip.h"

#include <math.h>

static const float kDeckScale = 0.96f;

/* ---- What an owner chooses ------------------------------------------------- */

slak_tooltip_choices slak_tooltip_native(void) {
    return (slak_tooltip_choices){
        .delay_ms = SLAK_TOOLTIP_DELAY_MS,
        .place = {.side = SLIM_SIDE_NONE},
        .arrival = SLAK_TOOLTIP_CUT,
        .linger_ms = SLAK_TOOLTIP_LINGER_MS,
        .departure = SLAK_TOOLTIP_FADE,
        .departure_ms = SLAK_TOOLTIP_FADE_MS,
    };
}

slak_tooltip_choices slak_tooltip_deck(void) {
    return (slak_tooltip_choices){
        .delay_ms = 200,
        .place = {.side = SLIM_SIDE_TOP, .align = SLAK_TOOLTIP_CENTER, .distance = 6, .arrow = true},
        .arrival = SLAK_TOOLTIP_GROW,
        .arrival_ms = 100,
        .departure = SLAK_TOOLTIP_GROW,
        .departure_ms = 80,
        .on_focus = true,
    };
}

slak_tooltip_choices slak_tooltip_reduced(slak_tooltip_choices choices) {
    choices.arrival = SLAK_TOOLTIP_CUT;
    choices.departure = SLAK_TOOLTIP_CUT;
    return choices;
}

/* ---- Where it stands ------------------------------------------------------- */

/* A span of `length` from `at`, moved to stay between `low` and `high`, its
 * start before its end. */
static float held(float at, float length, float low, float high) {
    return fmaxf(fminf(at, high - length), low);
}

/* A pointer on a whole point that arithmetic has left a hair short of it is
 * still on it. */
static const float kSamePoint = 0.01f;

static slak_tooltip_place by_pointer(slim_point p, float w, float h, slim_rect screen) {
    const float right = screen.x + screen.w - SLAK_TOOLTIP_RIGHT_MARGIN;
    const float bottom = screen.y + screen.h;
    const float under = p.y + SLAK_TOOLTIP_BELOW_POINTER;
    const float over = p.y - SLAK_TOOLTIP_ABOVE_POINTER - h;
    const bool below = under + h <= bottom || (over < screen.y && bottom - under >= over + h - screen.y);
    const float x = held(p.x, w, screen.x, right), y = held(below ? under : over, h, screen.y, bottom);
    return (slak_tooltip_place){
        /* One above is no nearer the pointer for being on a whole point. */
        .bubble = {floorf(x + kSamePoint), below ? roundf(y) : floorf(y + kSamePoint), w, h},
    };
}

static slim_side opposite(slim_side side) {
    switch (side) {
    case SLIM_SIDE_TOP: return SLIM_SIDE_BOTTOM;
    case SLIM_SIDE_BOTTOM: return SLIM_SIDE_TOP;
    case SLIM_SIDE_LEFT: return SLIM_SIDE_RIGHT;
    case SLIM_SIDE_RIGHT: return SLIM_SIDE_LEFT;
    case SLIM_SIDE_NONE: break;
    }
    return SLIM_SIDE_NONE;
}

/* What is free between the part and the screen's edge on `side`. */
static float room(slim_side side, slim_rect part, slim_rect screen) {
    switch (side) {
    case SLIM_SIDE_TOP: return part.y - screen.y;
    case SLIM_SIDE_BOTTOM: return screen.y + screen.h - (part.y + part.h);
    case SLIM_SIDE_LEFT: return part.x - screen.x;
    case SLIM_SIDE_RIGHT: return screen.x + screen.w - (part.x + part.w);
    case SLIM_SIDE_NONE: break;
    }
    return 0;
}

static float aligned(slak_tooltip_align align, float start, float length, float bubble) {
    switch (align) {
    case SLAK_TOOLTIP_START: return start;
    case SLAK_TOOLTIP_END: return start + length - bubble;
    case SLAK_TOOLTIP_CENTER: break;
    }
    return start + (length - bubble) / 2;
}

static slak_tooltip_place by_part(slak_tooltip_placement placement, slim_rect part, float w, float h,
                                  slim_rect screen) {
    slim_side side = placement.side;
    const bool upright = side == SLIM_SIDE_TOP || side == SLIM_SIDE_BOTTOM;
    const float off = placement.distance + (placement.arrow ? SLIM_TOOLTIP_ARROW_LENGTH : 0);
    const float needed = off + (upright ? h : w);
    const float here = room(side, part, screen), there = room(opposite(side), part, screen);
    if (here < needed && there > here) {
        side = opposite(side);
    }

    slim_rect r = {0, 0, w, h};
    switch (side) {
    case SLIM_SIDE_TOP: r.y = part.y - off - h; break;
    case SLIM_SIDE_BOTTOM: r.y = part.y + part.h + off; break;
    case SLIM_SIDE_LEFT: r.x = part.x - off - w; break;
    case SLIM_SIDE_RIGHT: r.x = part.x + part.w + off; break;
    case SLIM_SIDE_NONE: break;
    }
    if (upright) {
        r.x = aligned(placement.align, part.x, part.w, w);
    } else {
        r.y = aligned(placement.align, part.y, part.h, h);
    }
    r.x = roundf(held(r.x, w, screen.x, screen.x + screen.w));
    r.y = roundf(held(r.y, h, screen.y, screen.y + screen.h));

    slak_tooltip_place place = {.bubble = r};
    if (placement.arrow) {
        /* Along the edge that faces the part. */
        const float edge = upright ? w : h;
        const float start = (upright ? part.x - r.x : part.y - r.y);
        const float length = upright ? part.w : part.h;
        const float inset = fminf(SLAK_TOOLTIP_ARROW_INSET, edge / 2);
        const float at = fmaxf(fminf(start + length / 2, edge - inset), inset);
        /* Moved off its part by the screen's edge, on its side or along it,
         * it has nothing to point at. */
        const float gap = side == SLIM_SIDE_TOP      ? part.y - (r.y + h)
                          : side == SLIM_SIDE_BOTTOM ? r.y - (part.y + part.h)
                          : side == SLIM_SIDE_LEFT   ? part.x - (r.x + w)
                                                     : r.x - (part.x + part.w);
        if (at >= start && at <= start + length && gap >= SLIM_TOOLTIP_ARROW_LENGTH) {
            place.arrow = (slim_tooltip_arrow){side, at};
        }
    }
    return place;
}

slak_tooltip_place slak_tooltip_put(slak_tooltip_placement placement, const slim_point *pointer,
                                    slim_rect part, float w, float h, slim_rect screen) {
    if (placement.side != SLIM_SIDE_NONE) {
        return by_part(placement, part, w, h, screen);
    }
    if (pointer) {
        return by_pointer(*pointer, w, h, screen);
    }
    const slak_tooltip_placement under = {
        .side = SLIM_SIDE_BOTTOM, .align = SLAK_TOOLTIP_START, .distance = SLAK_TOOLTIP_PART_GAP};
    return by_part(under, part, w, h, screen);
}

/* ---- A surface's tooltip --------------------------------------------------- */

static double seconds(double ms) {
    return ms / 1000;
}

/* How long a motion takes: a cut takes no time, whatever it was given. */
static double lasts(slak_tooltip_motion motion, double ms) {
    return motion == SLAK_TOOLTIP_CUT ? 0 : seconds(ms);
}

static double departs_at(const slak_tooltip_track *t) {
    return t->left_at + seconds(t->choices.linger_ms);
}

static double gone_at(const slak_tooltip_track *t) {
    return departs_at(t) + lasts(t->choices.departure, t->choices.departure_ms);
}

static bool may_open(const slak_tooltip_track *t) {
    return t->active && !t->held && !t->menu;
}

static void stop_waiting(slak_tooltip_track *t) {
    t->waiting = 0;
    t->wanted = 0;
    t->waiting_focus = false;
}

/* The one standing begins to leave. One already leaving goes on as it was. */
static void leave(slak_tooltip_track *t, double now) {
    if (t->part && !t->leaving) {
        t->leaving = true;
        t->departing = false;
        t->left_at = now;
        t->stood = true;
        t->stood_at = now;
    }
}

static void vanish(slak_tooltip_track *t, double now) {
    leave(t, now);
    t->part = 0;
}

/* Closed by an act: none again for this part until the pointer has left. */
static void close_and_spend(slak_tooltip_track *t, double now) {
    vanish(t, now);
    stop_waiting(t);
    t->spent = true;
}

/* The part under the pointer begins its wait. */
static void wait_for_pointer(slak_tooltip_track *t, double now) {
    const slak_tooltip_choices *c = &t->over_choices;
    if (!t->over || t->spent || c->delay_ms < 0) {
        return;
    }
    const bool standing = t->part && !t->leaving;
    const bool lately = t->stood && now - t->stood_at <= seconds(SLAK_TOOLTIP_NEXT_WITHIN_MS);
    t->waiting = t->over;
    t->waiting_choices = *c;
    t->waiting_focus = false;
    t->due_at = now + seconds(standing || lately ? fmin(c->delay_ms, SLAK_TOOLTIP_NEXT_MS) : c->delay_ms);
}

slak_tooltip_track slak_tooltip_track_make(bool app_active) {
    return (slak_tooltip_track){.active = app_active};
}

double slak_tooltip_deadline(const slak_tooltip_track *t) {
    const double due = t->waiting ? t->due_at : INFINITY;
    return t->part && t->leaving ? fmin(due, t->departing ? gone_at(t) : departs_at(t)) : due;
}

void slak_tooltip_tick(slak_tooltip_track *t, double now) {
    t->departing = t->part && t->leaving && now >= departs_at(t);
    if (t->part && t->leaving && now >= gone_at(t)) {
        t->part = 0;
    }
    if (t->waiting && now >= t->due_at) {
        t->wanted = t->waiting;
    }
}

void slak_tooltip_opened(slak_tooltip_track *t, double now) {
    if (!t->wanted) {
        return;
    }
    t->part = t->wanted;
    t->choices = t->waiting_choices;
    t->by_focus = t->waiting_focus;
    t->opened_at = now;
    t->leaving = false;
    stop_waiting(t);
}

void slak_tooltip_declined(slak_tooltip_track *t) {
    stop_waiting(t);
}

void slak_tooltip_pointer(slak_tooltip_track *t, slim_id part, const slak_tooltip_choices *choices,
                          double now) {
    if (part == t->over) {
        return;
    }
    if (!t->waiting_focus) {
        stop_waiting(t);
    }
    if (!t->by_focus) {
        leave(t, now);
    }
    t->over = part;
    if (!part) {
        return;
    }
    t->over_choices = *choices;
    t->spent = !may_open(t);
    if (t->part == part) {
        if (!t->leaving) {
            return;
        }
        /* Back before it began to go: it stands where it stood (R50). */
        if (!t->spent && now < departs_at(t)) {
            t->leaving = false;
            t->by_focus = false;
            return;
        }
    }
    wait_for_pointer(t, now);
}

void slak_tooltip_focus(slak_tooltip_track *t, slim_id part, const slak_tooltip_choices *choices,
                        double now) {
    if (t->waiting_focus) {
        stop_waiting(t);
    }
    if (t->part && t->by_focus && t->part != part) {
        if (t->part == t->over) {
            /* The pointer is in it, and has it now. */
            t->by_focus = false;
        } else {
            leave(t, now);
        }
    }
    if (!part || !choices->on_focus || choices->delay_ms < 0 || !may_open(t)) {
        return;
    }
    if (t->part == part && !t->leaving) {
        t->by_focus = true;
        return;
    }
    t->waiting = part;
    t->waiting_choices = *choices;
    t->waiting_focus = true;
    t->due_at = now;
}

void slak_tooltip_press(slak_tooltip_track *t, double now) {
    t->held = true;
    close_and_spend(t, now);
}

void slak_tooltip_release(slak_tooltip_track *t) {
    t->held = false;
}

void slak_tooltip_key(slak_tooltip_track *t, double now) {
    close_and_spend(t, now);
}

void slak_tooltip_scrolled(slak_tooltip_track *t, double now) {
    vanish(t, now);
    stop_waiting(t);
    wait_for_pointer(t, now);
}

void slak_tooltip_menu(slak_tooltip_track *t, bool open, double now) {
    t->menu = open;
    close_and_spend(t, now);
}

void slak_tooltip_app(slak_tooltip_track *t, bool active, double now) {
    if (active == t->active) {
        return;
    }
    t->active = active;
    close_and_spend(t, now);
}

void slak_tooltip_part_gone(slak_tooltip_track *t, slim_id part, double now) {
    if (!part) {
        return;
    }
    if (t->part == part) {
        vanish(t, now);
    }
    if (t->waiting == part) {
        stop_waiting(t);
    }
    if (t->over == part) {
        t->over = 0;
    }
}

/* ---- How it comes and goes ------------------------------------------------- */

/* CSS's `ease`, cubic-bezier(0.25, 0.1, 0.25, 1): how far along it is at `x`
 * of its time. Both of its curves rise all the way, so halving finds the
 * place. */
static double ease(double x) {
    double low = 0, high = 1;
    for (int i = 0; i < 24; i++) {
        const double s = (low + high) / 2, r = 1 - s;
        const double at = 3 * r * r * s * 0.25 + 3 * r * s * s * 0.25 + s * s * s;
        if (at < x) {
            low = s;
        } else {
            high = s;
        }
    }
    const double s = (low + high) / 2, r = 1 - s;
    return 3 * r * r * s * 0.1 + 3 * r * s * s + s * s * s;
}

/* How far a motion has gone `since` its start, from 0 to 1. */
static double progress(slak_tooltip_motion motion, double since, double length) {
    /* One with no length is there from its first moment, whatever the time it
     * is asked at: a takeover must not leave a frame with nothing in it. */
    if (length <= 0 || since >= length) {
        return 1;
    }
    if (since <= 0) {
        return 0;
    }
    const double x = since / length;
    return motion == SLAK_TOOLTIP_GROW ? ease(x) : x;
}

static float scale_of(slak_tooltip_motion motion, double shown) {
    return motion == SLAK_TOOLTIP_GROW ? kDeckScale + (1 - kDeckScale) * (float)shown : 1;
}

slak_tooltip_look slak_tooltip_looks(const slak_tooltip_track *t, double now) {
    if (!t->part || (t->leaving && now >= gone_at(t))) {
        return (slak_tooltip_look){.opacity = 0, .scale = 1};
    }
    const slak_tooltip_choices *c = &t->choices;
    const bool departing = t->leaving && now >= departs_at(t);
    /* One that departs before it has all arrived goes from where it was. */
    const double until = departing ? departs_at(t) : now;
    const double arriving = lasts(c->arrival, c->arrival_ms);
    const double in = progress(c->arrival, until - t->opened_at, arriving);
    double out = 0;
    if (departing) {
        out = progress(c->departure, now - departs_at(t), lasts(c->departure, c->departure_ms));
    }
    return (slak_tooltip_look){
        .opacity = (float)(in * (1 - out)),
        .scale = scale_of(c->arrival, in) * scale_of(c->departure, 1 - out),
        .moving = departing || now - t->opened_at < arriving,
    };
}
