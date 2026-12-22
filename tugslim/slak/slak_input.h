/*
 * slak_input.h — what a slak surface decides about the pointer and the keys,
 * with no window: which target a point is over, the pointer state each
 * target shows, what a key's command means, where a Tab goes, where an arrow
 * moves a list's cursor or a segmented control's mark, and the marks the
 * keyboard leaves, drawn as slim elements.
 *
 * `SlakView` delivers the events; a surface keeps its own state and asks
 * these functions what the state becomes, so every rule here is read by a
 * unit test rather than by a person at a window.
 */
#ifndef SLAK_INPUT_H
#define SLAK_INPUT_H

#include <stdbool.h>
#include <stdint.h>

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
 * A press, followed by the view's tracking loop inside `mouseDown:`: the
 * target it began on (-1 for none, as a press on nothing), whether the
 * pointer is over that target now, and the click count AppKit gave the
 * mouse-down, which is never recomputed. A press ends in one of two ways:
 * a release, which activates only over the target the press began on, or a
 * cancel, which activates nothing. Three things cancel, all through the one
 * call: `mouseCancelled:`, the view hidden or taken from its window, and the
 * pressed part disabled or removed. Escape is not one, and neither is the
 * app ceasing to be active: a native button has no cancel for either.
 */
typedef struct {
    int target;
    bool over;
    int click_count;
    /* Whether a press is down. */
    bool down;
} slak_press;

/* No press down. */
slak_press slak_press_none(void);

/* A press down on `target`, the pointer over it. */
slak_press slak_press_begin(int target, int click_count);

/* The pointer moved to `hovered` during the press. */
void slak_press_move(slak_press *press, int hovered);

/* The release over `hovered`: the target activated, or -1. The press is
 * over either way. */
int slak_press_release(slak_press *press, int hovered);

/* The press ends with no activation. */
void slak_press_cancel(slak_press *press);

/* The target a press down began on, for `slak_pointer_state`, or -1. */
int slak_press_target(const slak_press *press);

/*
 * How a press down is followed, read from AppKit's own controls (R11, R12,
 * R14, R22). Each native control pulls the press's events itself, in the
 * event-tracking run loop mode, until the release, and what it asks for
 * depends on where the pointer is:
 *
 *   over      a control's press with the pointer over the part it began
 *             on: left down, up and dragged, flags changed, periodic and
 *             tablet point, and after each drag the drags already queued
 *             are drained, the newest kept
 *   off       a control's press dragged off its part: left up and dragged,
 *             right down and up, and pressure
 *   list      a press on a list's row: left up and dragged, and pressure
 *   none      a press on nothing, which no part tracks: its events come to
 *             the view's `mouseDragged:` and `mouseUp:` as any view's do
 */
typedef enum {
    SLAK_TRACK_NONE,
    SLAK_TRACK_OVER,
    SLAK_TRACK_OFF,
    SLAK_TRACK_LIST,
} slak_tracking;

/* How `press` is followed now, the press's target being a list's row when
 * `on_list`. */
slak_tracking slak_press_tracking(const slak_press *press, bool on_list);

/*
 * A row's press moves with the pointer, as `NSTableView`'s does on macOS 15,
 * 26 and 27 (R31): each row the pointer reaches is asked for and, granted,
 * selected, and the press then acts on that row at its release, wherever the
 * pointer is. This is the row at `y`, measured down from the list's top, its
 * rows `row_height` tall: by height alone, the pointer's left and right not
 * read, and clamped to the first and last rows. -1 for a list of no rows.
 */
int slak_list_row_at(float y, float row_height, int count);

/* The press now acts on `target`, the pointer over it: a row's press moved
 * to the row it selected. Nothing when no press is down. */
void slak_press_retarget(slak_press *press, int target);

/*
 * A row's press wakes on a deadline of its own, as the table's loop does
 * (R14, R31): it asks for its next event until a tick, and at each tick that
 * passes with no event it autoscrolls from the last drag, so a list scrolls
 * under a still pointer held past its edge. The ticks are this far apart,
 * each the last one's plus the period, the next from `now` when the loop has
 * fallen a whole period behind.
 */
#define SLAK_LIST_TICK 0.05

/* The deadline after a tick at `last`, at `now`. */
double slak_list_next_tick(double last, double now);

/*
 * What a press's loop throws away from the queue as it moves on, read from
 * AppKit's own controls (R11, R12, R27). A control's loop, leaving its part
 * by the drag that takes the pointer off or by the release over it, throws
 * away every event queued before that one but the pointer's crossings,
 * AppKit's own and a gesture's ends: a key pressed during the press never
 * reaches the app. A row's loop throws away only the queued scrolls,
 * at the release, so a key pressed during a row's press acts after it. A
 * press on nothing runs no loop, and a key during it acts at once.
 */
typedef enum {
    SLAK_DISCARD_NOTHING,
    SLAK_DISCARD_ALL,
    SLAK_DISCARD_SCROLLS,
} slak_discard;

/* What a loop throws away as the press's tracking goes from `was` to `now`
 * (`SLAK_TRACK_NONE` once released). */
slak_discard slak_press_discard(slak_tracking was, slak_tracking now);

/*
 * What AppKit reports of a surface's place, read afresh from the window,
 * the application and the view at each report, never inferred from the
 * order the reports came in: active and key arrive in one order at launch
 * and in another on return from another app.
 */
typedef struct {
    /* In a window, neither hidden nor under a hidden ancestor, and the
     * window's occlusion state visible. */
    bool shown;
    bool app_active;
    bool window_key;
    /* The view is the window's first responder, or the editor of one of its
     * fields is. */
    bool first_responder;
} slak_lit_facts;

/* What the facts make of a surface. */
typedef struct {
    /* The keyboard's marks show. */
    bool keyboard;
    /* Hover shows. */
    bool pointer;
    /* Told to each component as a native row view is told `emphasized`: a
     * selection drawn as in the foreground. */
    bool emphasized;
} slak_lit;

/*
 * The rule: lit for the keyboard and emphasized while the window is key and
 * the view, or the editor over it, is its first responder; lit for the
 * pointer while the view is shown and the app active, in any of the app's
 * windows, as a tracking area active in the active app reports. Whether the
 * window is main says nothing.
 */
slak_lit slak_lit_from(slak_lit_facts facts);

bool slak_lit_facts_equal(slak_lit_facts a, slak_lit_facts b);

/*
 * The Tab stop after `current` among `count` stops, going backward when
 * `backward`. `current` is -1 when the keyboard is entering from outside:
 * forward enters at the first stop, backward at the last. -1 means the walk
 * has left the surface, and the window's key-view loop takes it on.
 */
int slak_focus_step(int current, int count, bool backward);

/*
 * The same walk over stops some of which Tab does not reach: `reachable[i]`
 * says whether stop `i` is one. An unreachable stop is stepped over, and
 * `current` may be one (a click put the keyboard there): the walk goes on
 * from its place. -1 when no reachable stop lies that way.
 */
int slak_focus_step_among(int current, const bool *reachable, int count, bool backward);

/* What a stop is, for the one question of whether Tab reaches it. */
typedef enum {
    /* A list, which Tab always reaches, as it reaches a table. */
    SLAK_STOP_LIST,
    /* A button, a switch, a chip or a segmented control, which Tab reaches
     * only while macOS's Keyboard navigation is on. */
    SLAK_STOP_CONTROL,
    /* A text field that can be edited, which Tab always reaches (R39-order).
     * A read-only one is no stop. */
    SLAK_STOP_FIELD,
} slak_stop_kind;

/* Whether Tab reaches a stop of `kind`, given the user's Keyboard
 * navigation setting (`NSApp.isFullKeyboardAccessEnabled`). A disabled part
 * is never a stop, and is left out before this is asked. */
bool slak_stop_reachable(slak_stop_kind kind, bool full_keyboard_access);

/* Whether a click on a stop of `kind` takes the keyboard to it. A click on
 * a table makes it first responder, and one on a text field begins an edit
 * (R38-click); a click on a button, a segmented
 * control or a switch leaves the keyboard where it was, with Keyboard
 * navigation on or off (R30). */
bool slak_click_takes_keyboard(slak_stop_kind kind);

/*
 * Whether the keyboard brought the first responder to a view. A window
 * choosing its first responder as it opens reports a direction of next
 * with no key pressed, so a direction alone says nothing: the keyboard
 * brought it only when the window is selecting next or previous
 * (`selecting`) and the application's current event is a key-down.
 */
bool slak_arrived_by_keyboard(bool selecting, bool current_event_is_key_down);

/*
 * The commands a key becomes. `SlakView` passes a key to AppKit's
 * `interpretKeyEvents:`, which turns it into named commands by the key
 * binding table (the user's own bindings included) and into text where the
 * table binds nothing; each is read here into one of these. NONE is a
 * command no slak surface takes, which goes up the responder chain.
 */
typedef enum {
    SLAK_COMMAND_NONE,
    /* `insertTab:`, `insertBacktab:`: the next or previous stop. */
    SLAK_COMMAND_NEXT_STOP,
    SLAK_COMMAND_PREVIOUS_STOP,
    /* `moveUp:` and its siblings: a list's cursor, a segmented control's
     * keyboard mark. */
    SLAK_COMMAND_UP,
    SLAK_COMMAND_DOWN,
    SLAK_COMMAND_LEFT,
    SLAK_COMMAND_RIGHT,
    /* ⌥Up and ⌥Down, which the table binds to `moveBackward:` then
     * `moveToBeginningOfParagraph:`, and `moveForward:` then
     * `moveToEndOfParagraph:`: a list's first or last row. The paragraph
     * command carries it; `moveBackward:` and `moveForward:` are NONE, so
     * ⌃B and ⌃F, bound to them alone, go up the chain. */
    SLAK_COMMAND_FIRST_ROW,
    SLAK_COMMAND_LAST_ROW,
    /* `scrollToBeginningOfDocument:`, `scrollToEndOfDocument:` (Home, End):
     * scrolled at once, the selection unchanged. */
    SLAK_COMMAND_SCROLL_TOP,
    SLAK_COMMAND_SCROLL_BOTTOM,
    /* `scrollPageUp:`, `pageUp:` and their downward pair: the enclosing
     * scroll view's own animated page. */
    SLAK_COMMAND_PAGE_UP,
    SLAK_COMMAND_PAGE_DOWN,
    /* `performClick:`, which `NSWindow` sends its first responder for a
     * Space no control took: what holds the keyboard acts. A list takes it
     * and does nothing, as `-[NSTableView performClick:]` sends no action
     * (R8). Return (`insertNewline:`) is NONE: it does nothing on a native
     * list or on a button that is not a window's default. */
    SLAK_COMMAND_ACTIVATE,
} slak_command;

/* The command a selector named `selector` (with its colon) is. */
slak_command slak_command_named(const char *selector);

/* The command a run of typed text is: a lone back-tab character (U+0019)
 * is the previous stop; anything else is NONE. A space is no control's: a
 * native control's `keyDown:` passes it up to the window, which sends
 * `performClick:` (R8, R9-kbd).
 * The binding table binds U+0019 to `insertBacktab:` with no modifier, and
 * a real Shift-Tab carries the Shift that typed it, so the table misses it
 * and AppKit hands the character on as text. */
slak_command slak_command_typed(const char *text);

/*
 * The command a key is to a list, read from the key itself as a table reads
 * it: a table answers its arrows, Home and End inside its own `keyDown:`,
 * never through the binding table, and whatever modifiers are held. Up and
 * Down move a row, or with Option held jump to the first or last row; Home
 * and End scroll to the top or the bottom; Page Up and Page Down page, with
 * Shift, Option or Control held as without (R33), where the binding table
 * would have made them `pageDownAndModifySelection:` or `noop:`. Any other
 * key is NONE, and goes on to the binding table. `character` is the key's first character with
 * modifiers ignored (R8, and the sweep the events brief names).
 */
slak_command slak_list_key(unsigned int character, bool option);

/*
 * Whether a list hands a key up as the key itself, as a table's `keyDown:`
 * passes it to `super` and on to the window, which sends `moveLeft:` or
 * `moveRight:` whatever modifier is held (R33): Left and Right. The binding
 * table would have made them `moveWordRight:`, `moveToLeftEndOfLine:` and the
 * like.
 */
bool slak_list_passes_key(unsigned int character);

/*
 * The command a key is to a control, read from the key whatever is held: a
 * native control's `keyDown:` passes Left and Right to the window, which
 * sends `moveLeft:` and `moveRight:` with Shift, Option or Command held as
 * without, and a segmented control moves its mark by them (R33). Any other
 * key is NONE.
 */
slak_command slak_control_key(unsigned int character);

/* How long a control a key activated shows its pressed look, from the last
 * press: a native button's `performClick:` holds its highlight this long
 * and lets it go whether or not the key is still down. */
#define SLAK_KEY_PRESS_SECONDS 0.1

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

/* The cursor after `command` over a list of `count` rows: Up, Down, and the
 * first and last row move it as `slak_cursor_move`; every other command
 * leaves it. */
int slak_list_command(int cursor, int count, slak_command command);

/*
 * The keyboard's mark among a segmented control's `count` segments after
 * `command`, as `NSSegmentedControl` moves its own (R28): Left and Right
 * move it one segment and wrap at either end, and nothing else moves it. A
 * mark that stands on no segment moves as from the first. The mark selects
 * nothing; Space selects the marked segment.
 */
int slak_segment_mark(int mark, int count, slak_command command);

/*
 * Where the mark stands once the control's selection is set to `selected`,
 * as `-[NSSegmentedControl setSelectedSegment:]` moves the cell's own: onto
 * a selected segment, and left where it was (`mark`) when nothing is. The
 * mark is the control's, and the keyboard arriving or leaving does not move
 * it (R28): it is the first segment until an arrow or a selection moves
 * it. -1 when there are no segments.
 */
int slak_segment_mark_selected(int mark, int selected, int count);

/*
 * Whether a segmented control's press follows the pointer from segment to
 * segment, as `NSSegmentedControl`'s does on macOS 26 and later, selecting
 * the segment under the pointer at the release (R12). On macOS 15 the press
 * belongs to the segment it began on: it is over the control only while the
 * pointer is over that segment, and a release over any other selects
 * nothing and sends nothing. `os_major` is the running system's major
 * version.
 */
bool slak_segment_press_follows_pointer(int os_major);

/*
 * The segment a pointer over `under` counts as for a segmented press that
 * began on `pressed`: `under` itself where the press follows the pointer,
 * and otherwise `under` only when it is `pressed`, -1 (off the control)
 * when it is any other.
 */
int slak_segment_press_over(int pressed, int under, bool follows);

/*
 * A switch's value after a press released off it (R33). The knob follows the
 * pointer across the track, so the release leaves it on whichever side of the
 * track's middle the pointer is: on at the middle or to its right, off to its
 * left, wherever the pointer is above or below. `x` and `mid` are in one
 * coordinate space. A release that leaves the value as it was sends nothing.
 */
bool slak_switch_released_off(float x, float mid);

/* Type-select, as NSTableView's (read by probe on macOS 27). Typing on a
 * list builds a search string and selects the first row whose string
 * begins with it, case aside. A key extends the held search when it comes
 * within this many seconds of the last key, matched or not; otherwise it
 * begins a new one. The table's timeout is fixed: neither the key-repeat
 * delay nor the double-click interval moves it. */
#define SLAK_TYPE_SELECT_TIMEOUT 1.25

/* Whether a key at `now` extends a search whose last key came at `last`. */
bool slak_type_select_extends(bool searching, double last, double now);

/* The rows a search tries: from `*from`, wrapping, up to and not including
 * `*to`, or every row when the two are equal. A new search starts after
 * the selected row and ends at it (from the first row round to it, with
 * nothing selected), and `*to` is the search's end until it times out. An
 * extended search starts at the selected row and ends at `stop`, where the
 * search it extends ended. */
void slak_type_select_range(bool extending, int selected, int stop, int count, int *from, int *to);

/* The first row from `from` to `to` (as above) that `try_row` accepts, or
 * -1. Each row is tried once, in order. */
int slak_type_select_next(int from, int to, int count, bool (*try_row)(int row, void *ctx), void *ctx);

/*
 * A list's row keys. Each row has a key that does not change when its index
 * does, so what the view keeps for a row (its state, its layer, its bitmap)
 * follows the row through an insert, a remove or a move above it, as a
 * table's row view follows its row. A key is never given twice: a row
 * inserted takes the next unused one. The keys are slak's own; the host
 * speaks in indexes, as a table's does.
 */
typedef struct {
    uint32_t *keys;
    int count, capacity;
    uint32_t next;
} slak_row_keys;

/* `count` rows keyed 0 to `count` - 1, so a list that never changes keys
 * each row by its index. */
void slak_row_keys_init(slak_row_keys *rk, int count);
void slak_row_keys_free(slak_row_keys *rk);
/* `count` rows made anew, as a full reload makes them: each under a key
 * never given before, so no row keeps what the view held for an old one.
 * False when the record could not grow. */
bool slak_row_keys_reset(slak_row_keys *rk, int count);
/* Row `row`'s key; `row` must be in range. */
uint32_t slak_row_keys_key(const slak_row_keys *rk, int row);
/* A new row at `row` (0 to count), under a key never given before; the rows
 * from `row` on move down one, keeping theirs. Its key, or UINT32_MAX when
 * the record could not grow or `row` is out of range. */
uint32_t slak_row_keys_insert(slak_row_keys *rk, int row);
/* Row `row` leaves, and the rows below it move up one, keeping their keys.
 * False when `row` is out of range. */
bool slak_row_keys_remove(slak_row_keys *rk, int row);
/* Row `from` takes index `to`, keeping its key, and the rows between close
 * up behind it. False when either is out of range. */
bool slak_row_keys_move(slak_row_keys *rk, int from, int to);

/* One change of a list's rows: a row inserted at `a`, the row at `a`
 * removed, or the row at `a` moved to `b`. */
typedef enum {
    SLAK_ROW_INSERT,
    SLAK_ROW_REMOVE,
    SLAK_ROW_MOVE,
} slak_row_change;

/* Where the row at `index` before `change` stands after it, or -1 when it
 * is the row removed. A selection, a press and a search follow their rows
 * by it, one change at a time, as the table takes its verbs. */
int slak_row_index_after(slak_row_change change, int a, int b, int index);

/*
 * A list's row heights, as a table's delegate gives them through
 * `tableView:heightOfRow:` (R36). Each row holds its delegate's answer, -1
 * for the list's own height (`fallback`), and follows its row through an
 * insert, a remove and a move as its key does. Where each row starts is
 * summed from the first row as it is asked for, and summed again from the
 * first row whose height changed, so a change re-tiles only below it.
 */
typedef struct {
    float *heights;
    double *tops;
    int count, capacity;
    /* `tops[0]` to `tops[valid]` are summed; -1 for none. */
    int valid;
    float fallback;
} slak_row_heights;

void slak_row_heights_free(slak_row_heights *rh);
/* `count` rows, each at the list's height until it is set. False when the
 * record could not grow. */
bool slak_row_heights_reset(slak_row_heights *rh, int count);
/* Row `row`'s answer, -1 for the list's height. False out of range. */
bool slak_row_heights_set(slak_row_heights *rh, int row, float height);
/* A new row at `row` (0 to count) with `height`; the rows from `row` on
 * move down one, keeping theirs. False when it could not grow or `row` is
 * out of range. */
bool slak_row_heights_insert(slak_row_heights *rh, int row, float height);
/* Row `row` leaves with its height. False out of range. */
bool slak_row_heights_remove(slak_row_heights *rh, int row);
/* Row `from` takes index `to`, keeping its height. False out of range. */
bool slak_row_heights_move(slak_row_heights *rh, int from, int to);
/* The list's own height, which every row answered -1 takes. */
void slak_row_heights_set_fallback(slak_row_heights *rh, float height);
/* Row `row`'s height as drawn: its answer, or the list's for -1 or for an
 * answer below 0. */
float slak_row_heights_height(const slak_row_heights *rh, int row);
/* Where row `row` (0 to count) starts, from the first row's top; row
 * `count`'s is the rows' whole height. */
double slak_row_heights_top(slak_row_heights *rh, int row);
/* The row at height `y` from the first row's top, clamped to the rows, as
 * `slak_list_row_at`; -1 with no rows. */
int slak_row_heights_row_at(slak_row_heights *rh, double y);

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
