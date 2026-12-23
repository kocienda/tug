/*
 * slak_tooltip.h — what a surface's tooltip does, with no window: when one
 * opens, when the next opens sooner, what closes it, how it comes and goes,
 * and where it stands on a screen.
 *
 * What happens when an owner asks for nothing is a native tooltip's, read on
 * macOS 15, 26 and 27: R49 to R55 under *Tooltips* in tugslim/READING.md.
 * What an owner can ask for instead is the deck's tooltip and more.
 *
 * The surface carries each event here with its time, and shows what the state
 * has become. All points and rects are in one space, the screen's, in points
 * with y growing downward. Times are in seconds, on any one clock; the
 * lengths an owner gives are in milliseconds.
 */
#ifndef SLAK_TOOLTIP_H
#define SLAK_TOOLTIP_H

#include <stdbool.h>

#include "slim.h"
#include "slim_components.h"

#ifdef __cplusplus
extern "C" {
#endif

/* ---- What an owner chooses ------------------------------------------------- */

/* From the pointer's entering a part to its tooltip (R49). */
#define SLAK_TOOLTIP_DELAY_MS 1500.0
/* A delay that shows none, by the pointer or by focus. */
#define SLAK_TOOLTIP_NEVER (-1.0)
/* The delay when a tooltip stood this lately (R50): it is quicker, and never
 * longer than the part's own. */
#define SLAK_TOOLTIP_NEXT_MS 300.0
#define SLAK_TOOLTIP_NEXT_WITHIN_MS 500.0
/* After the pointer has left, it stands this long and then fades this long
 * (R55). */
#define SLAK_TOOLTIP_LINGER_MS 500.0
#define SLAK_TOOLTIP_FADE_MS 700.0

typedef enum {
    SLAK_TOOLTIP_CENTER,
    SLAK_TOOLTIP_START, /* left edges level, or top ones */
    SLAK_TOOLTIP_END,
} slak_tooltip_align;

/* Where it stands: by the pointer when `side` is `SLIM_SIDE_NONE`, and the
 * rest is not read; or on a side of its part, `distance` from it, with an
 * arrow or without. The distance is from the arrow's tip when it has one. */
typedef struct {
    slim_side side;
    slak_tooltip_align align;
    float distance;
    bool arrow;
} slak_tooltip_placement;

typedef enum {
    SLAK_TOOLTIP_CUT,  /* in one step */
    SLAK_TOOLTIP_FADE, /* evenly */
    SLAK_TOOLTIP_GROW, /* the deck's: a fade and a change of size, eased */
} slak_tooltip_motion;

/* One part's tooltip, or a whole surface's. */
typedef struct {
    double delay_ms; /* or SLAK_TOOLTIP_NEVER */
    slak_tooltip_placement place;
    slak_tooltip_motion arrival;
    double arrival_ms;
    /* What it does when the pointer or the focus leaves: it stands for
     * `linger_ms`, and then goes. Everything else takes it away at once. */
    double linger_ms;
    slak_tooltip_motion departure;
    double departure_ms;
    /* Keyboard focus opens it, with no delay. */
    bool on_focus;
} slak_tooltip_choices;

/* A native tooltip's. */
slak_tooltip_choices slak_tooltip_native(void);
/* The deck's: centred 6 points above its part with an arrow, 200 ms after the
 * pointer enters, growing in over 100 ms and out over 80, and on focus. */
slak_tooltip_choices slak_tooltip_deck(void);
/* The same with motion reduced: it comes and goes in one step, when it would
 * have begun to. */
slak_tooltip_choices slak_tooltip_reduced(slak_tooltip_choices choices);

/* ---- Where it stands (R54) ------------------------------------------------- */

/* The bubble's top-left corner against the pointer: below it, or its bottom
 * edge above it. */
#define SLAK_TOOLTIP_BELOW_POINTER 19.0f
#define SLAK_TOOLTIP_ABOVE_POINTER 17.0f
/* How far one by the pointer keeps from the screen's right edge. */
#define SLAK_TOOLTIP_RIGHT_MARGIN 1.0f
/* How far one that would go by the pointer stands from its part when no
 * pointer opened it. */
#define SLAK_TOOLTIP_PART_GAP 6.0f
/* The nearest an arrow's middle comes to a corner: clear of the rounding. */
#define SLAK_TOOLTIP_ARROW_INSET 11.0f

typedef struct {
    slim_rect bubble; /* on whole points */
    slim_tooltip_arrow arrow;
} slak_tooltip_place;

/*
 * Where a bubble `w` by `h` goes. `pointer` is NULL when focus opened it or
 * it is pinned: it then stands by `part`, below it with left edges level if
 * its placement would have it by the pointer.
 *
 * With no room on its side it takes the other one, or the roomier when it
 * fits neither, and it is moved along that side to stay on `screen`, which is
 * all of the screen and not what the Dock leaves. An arrow that could not
 * point at the part after that is left out.
 */
slak_tooltip_place slak_tooltip_put(slak_tooltip_placement placement, const slim_point *pointer,
                                    slim_rect part, float w, float h, slim_rect screen);

/* ---- A surface's tooltip --------------------------------------------------- */

/*
 * One surface's tooltip: at most one, standing, waiting, or both, as when a
 * neighbour is about to take over. Zeroed but for `active`, it is ready. Read
 * `part`, `choices`, `by_focus` and `wanted`; the rest is the rules' own.
 *
 * A part is any number but 0 that is its own: a row and a segment each have
 * theirs. `part` is the one whose tooltip is on the screen, or 0. After every
 * call the caller takes away a window whose part is no longer there.
 */
typedef struct {
    slim_id part;
    slak_tooltip_choices choices;
    bool by_focus;
    /* The part whose tooltip is to open now, or 0, set by a tick. The caller
     * answers before its next event, with `slak_tooltip_opened` once it is on
     * the screen or with `slak_tooltip_declined`. */
    slim_id wanted;

    double opened_at;
    /* The pointer or the focus has left it, and then it has begun to go. */
    bool leaving, departing;
    double left_at;
    /* When one last stood with the pointer in its part. */
    bool stood;
    double stood_at;
    /* The part under the pointer, and whether it is to have none until the
     * pointer has left it. */
    slim_id over;
    slak_tooltip_choices over_choices;
    bool spent;
    /* The one that waits. */
    slim_id waiting;
    slak_tooltip_choices waiting_choices;
    bool waiting_focus;
    double due_at;
    /* What lets one open at all. */
    bool active, held, menu;
} slak_tooltip_track;

slak_tooltip_track slak_tooltip_track_make(bool app_active);

/* When `slak_tooltip_tick` is next due, or INFINITY: one opening, or the start
 * or the end of one's going. While `slak_tooltip_looks` says one is moving, its
 * frames are due as well. */
double slak_tooltip_deadline(const slak_tooltip_track *t);
void slak_tooltip_tick(slak_tooltip_track *t, double now);
/* The answers to `wanted`. One declined leaves its part with none until the
 * pointer comes again. */
void slak_tooltip_opened(slak_tooltip_track *t, double now);
void slak_tooltip_declined(slak_tooltip_track *t);

/* The pointer is over `part`, or over nothing with a tooltip when it is 0.
 * Said at every move, and when what is under a still pointer changes; only a
 * change of part does anything, so a part's choices are read as the pointer
 * enters it. A disabled part is a part (R53). */
void slak_tooltip_pointer(slak_tooltip_track *t, slim_id part, const slak_tooltip_choices *choices,
                          double now);
/* The keyboard moved the focus to `part`, or to nothing with a tooltip. One it
 * opens is due at once, so a tick follows. */
void slak_tooltip_focus(slak_tooltip_track *t, slim_id part, const slak_tooltip_choices *choices,
                        double now);

/* What closes one at once (R52). */

/* Any button went down, and the last one down came up. */
void slak_tooltip_press(slak_tooltip_track *t, double now);
void slak_tooltip_release(slak_tooltip_track *t);
/* A key went down: any but a modifier alone. */
void slak_tooltip_key(slak_tooltip_track *t, double now);
/* What the parts are in moved. Said before the part now under the pointer is,
 * and not for a wheel that scrolls nothing. */
void slak_tooltip_scrolled(slak_tooltip_track *t, double now);
void slak_tooltip_menu(slak_tooltip_track *t, bool open, double now);
/* The app became active, or is no longer. Another window being key makes no
 * difference (R53). One made active under a still pointer opens none, as on
 * macOS 26 and 27, so the pointer's part is said before that it is active. */
void slak_tooltip_app(slak_tooltip_track *t, bool active, double now);
/* `part` is no longer there, or no longer has a tooltip; or its window is
 * closing, when a native tooltip is left behind (R52) and slak's is not. */
void slak_tooltip_part_gone(slak_tooltip_track *t, slim_id part, double now);

/* ---- How it comes and goes (R55) ------------------------------------------- */

typedef struct {
    float opacity;
    /* Its size against its own, about the middle of the edge that faces its
     * part, or of the whole when it stands by the pointer. */
    float scale;
    /* The next frame will differ. */
    bool moving;
} slak_tooltip_look;

/* The one on the screen at `now`; nothing seen when there is none. */
slak_tooltip_look slak_tooltip_looks(const slak_tooltip_track *t, double now);

#ifdef __cplusplus
}
#endif

#endif /* SLAK_TOOLTIP_H */
