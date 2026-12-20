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
 * A press, tracked by the three mouse methods with no modal loop: the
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
 * the view is its first responder; lit for the pointer while the view is
 * shown and the app active, in any of the app's windows, as a tracking area
 * active in the active app reports. Whether the window is main says nothing.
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
} slak_stop_kind;

/* Whether Tab reaches a stop of `kind`, given the user's Keyboard
 * navigation setting (`NSApp.isFullKeyboardAccessEnabled`). A disabled part
 * is never a stop, and is left out before this is asked. */
bool slak_stop_reachable(slak_stop_kind kind, bool full_keyboard_access);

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
    /* A space typed: what holds the keyboard acts, as `NSWindow` turns an
     * untaken Space into `performClick:`. Return (`insertNewline:`) is NONE:
     * it does nothing on a native list or on a button that is not a
     * window's default. */
    SLAK_COMMAND_ACTIVATE,
} slak_command;

/* The command a selector named `selector` (with its colon) is. */
slak_command slak_command_named(const char *selector);

/* The command a run of typed text is: a lone space activates, and a lone
 * back-tab character (U+0019) is the previous stop; anything else is NONE.
 * The binding table binds U+0019 to `insertBacktab:` with no modifier, and
 * a real Shift-Tab carries the Shift that typed it, so the table misses it
 * and AppKit hands the character on as text. */
slak_command slak_command_typed(const char *text);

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
 * `command`: Left and Right move it one segment and stop at either end, and
 * nothing else moves it. The mark selects nothing; Space selects the marked
 * segment.
 */
int slak_segment_mark(int mark, int count, slak_command command);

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
