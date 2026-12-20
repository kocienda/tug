/*
 * slak_input.h — what a slak surface decides about the pointer and the keys,
 * with no window: which target a point is over, the pointer state each
 * target shows, where a Tab goes, where an arrow moves a list's cursor, and
 * the marks the keyboard leaves, drawn as slim elements.
 *
 * `SlakView` delivers the events; a surface keeps its own state and asks
 * these functions what the state becomes, so every rule here is read by a
 * unit test rather than by a person at a window.
 */
#ifndef SLAK_INPUT_H
#define SLAK_INPUT_H

#include <stdbool.h>

#include "slim.h"
#include "slim_components.h"

#ifdef __cplusplus
extern "C" {
#endif

/* The topmost of `count` rects containing `p` (the last one listed, as the
 * last drawn is on top), or -1 when none does. */
int slak_hit_index(const slim_rect *rects, int count, slim_point p);

/*
 * The pointer state target `index` shows, given the target the pointer is
 * over (`hovered`) and the one a press began on (`pressed`), each -1 for
 * none. A press shows active only while the pointer is still over the target
 * it began on, so a press dragged off lets go of its look, as a release there
 * does nothing; while a press is held, no other target shows hover.
 */
slim_pointer slak_pointer_state(int index, int hovered, int pressed);

/* What a release does: it activates the target the press began on only when
 * the pointer is over that same target. The target activated, or -1. */
int slak_release_target(int hovered, int pressed);

/*
 * The Tab stop after `current` among `count` stops, going backward when
 * `backward`. `current` is -1 when the keyboard is entering from outside:
 * forward enters at the first stop, backward at the last. -1 means the walk
 * has left the surface, and the window's key-view loop takes it on.
 */
int slak_focus_step(int current, int count, bool backward);

/* The moves an arrow-key cursor takes over a list. */
typedef enum {
    SLAK_MOVE_UP,
    SLAK_MOVE_DOWN,
    SLAK_MOVE_HOME,
    SLAK_MOVE_END,
} slak_move;

/*
 * The cursor after `move` over a list of `count` rows. The cursor stops at
 * either end rather than wrapping. From no cursor (-1), Down and Home land on
 * the first row and Up and End on the last. An empty list has no cursor.
 */
int slak_cursor_move(int cursor, int count, slak_move move);

/*
 * A scroll's glide, and a click that stops it. A trackpad's scroll arrives
 * as events in two runs: the fingers' run (`phase`), then the glide after
 * they lift (`momentumPhase`), each Began, Changed and Ended. AppKit has no
 * call that stops a glide, so a surface stops one by not passing it on: a
 * press while a glide runs drops the rest of that glide, and its end still
 * goes through, so a list stretched past an end springs back. Only fingers
 * that move begin a new gesture: a touch alone (MayBegin), which is how a
 * trackpad click starts, leaves a glide as it was. The values are
 * `NSEventPhase`'s.
 */
enum {
    SLAK_PHASE_NONE = 0,
    SLAK_PHASE_BEGAN = 1 << 0,
    SLAK_PHASE_STATIONARY = 1 << 1,
    SLAK_PHASE_CHANGED = 1 << 2,
    SLAK_PHASE_ENDED = 1 << 3,
    SLAK_PHASE_CANCELLED = 1 << 4,
    SLAK_PHASE_MAY_BEGIN = 1 << 5,
};

typedef struct {
    /* A glide is running: its Began came and its end has not. */
    bool gliding;
    /* A press stopped it; its remaining events are dropped. */
    bool stopped;
} slak_glide;

/* A scroll event with these phases arrives. True: pass it to what
 * scrolls. False: drop it, as part of a glide a press stopped. */
bool slak_glide_scroll(slak_glide *g, unsigned phase, unsigned momentum_phase);

/* A press lands. True when it stopped a running glide. */
bool slak_glide_press(slak_glide *g);

/* The deck's focus marks, from `tugdeck/styles/focus-ring.css`. */
#define SLAK_FOCUS_RING_WIDTH 1.5f
#define SLAK_FOCUS_RING_OFFSET 2.0f
#define SLAK_FOCUS_RING_RADIUS 6.0f
#define SLAK_FOCUS_CARET_WIDTH 5.0f

/*
 * The radius the ring follows for a control drawn into `list` with outer box
 * `box`: the radius of the first quad whose rect is that box, as an outline
 * follows its element's `border-radius`, or the deck's default ring radius
 * when no quad matches.
 */
float slak_box_radius(const slim_display_list *list, slim_rect box);

/*
 * The ring the keyboard leaves on a leaf control with outer box `box` and
 * corner `radius`: an outline `SLAK_FOCUS_RING_WIDTH` thick, standing
 * `SLAK_FOCUS_RING_OFFSET` outside the box, its corners the box's radius
 * grown by the offset, as CSS rounds an outline. This is the ring's outer
 * rect, which is where its layer stands.
 */
slim_rect slak_focus_ring_rect(slim_rect box);

/* Draws that ring under `id`, filling a `w` × `h` list (the ring's outer
 * rect at the origin) around a box of corner `radius`, in `color`. False
 * when the list could not grow. */
bool slak_focus_ring_draw(slim_display_list *dl, slim_id id, float w, float h, float radius,
                          slim_color color);

/* The caret a full-width row under the cursor wears while its list holds the
 * keyboard: a stripe `SLAK_FOCUS_CARET_WIDTH` wide down the row's leading
 * edge, its full height. */
slim_rect slak_focus_caret_rect(slim_rect row);

#ifdef __cplusplus
}
#endif

#endif /* SLAK_INPUT_H */
