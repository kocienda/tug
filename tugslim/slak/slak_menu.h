/*
 * slak_menu.h — what an open menu decides, with no window: what is
 * highlighted, what a key does, when a submenu opens and closes, where a menu
 * goes on a screen, how one too tall for it scrolls, and how a menu leaves.
 *
 * The behaviour is `NSMenu`'s, read on macOS 15, 26 and 27: R42 to R48 under
 * *Menus* in tugslim/READING.md. The two exceptions are a popup button's
 * placement, which is the deck's, and submenus one level deep.
 *
 * The loop that tracks a menu carries each event here with its time, and
 * shows what the state has become. All points and rects are in one space, the
 * screen's, in points with y growing downward. Times are in seconds, on any
 * one clock.
 */
#ifndef SLAK_MENU_H
#define SLAK_MENU_H

#include <stdbool.h>

#include "slim.h"
#include "slim_components.h"

#ifdef __cplusplus
extern "C" {
#endif

/* ---- Where a menu goes (R48) ---------------------------------------------- */

/* The screen a menu opens on: all of it, and the part the menu bar and the
 * Dock leave. */
typedef struct {
    slim_rect full, visible;
} slak_menu_screen;

/* A placed menu: its panel's frame, no taller than its room, and how high its
 * top may still go. `grow_top` is above the frame's top only for a context
 * menu cut at the bottom of the screen, which grows before it scrolls. */
typedef struct {
    slim_rect frame;
    float grow_top;
} slak_menu_place;

/* How far a menu stays from the screen's top and its visible bottom. */
#define SLAK_MENU_SCREEN_MARGIN 6.0f
/* How far a submenu's panel overlaps its parent's. */
#define SLAK_MENU_SUBMENU_OVERLAP 5.0f
/* How far a popup button's menu stands off it, above or below: the deck's. */
#define SLAK_MENU_POPUP_GAP 3.0f
/* The least a menu cut at the bottom of the screen shows, so one opened at
 * the very bottom is more than its arrow. No reading: slak's own. */
#define SLAK_MENU_LEAST_CUT 72.0f

/*
 * A context menu opened by a press at `p`, its panel `w` by `h` with its
 * first entry `first_top` below the panel's top. The first entry's top edge
 * is 1 point above the pointer and the panel 1 point to its right; with no room
 * to the right, the panel's right edge is at the pointer; with none below, it
 * is moved up. One too tall for the screen opens at the pointer and is cut.
 */
slak_menu_place slak_menu_place_context(slim_point p, float w, float h, float first_top,
                                        slak_menu_screen screen);

/* A context menu opened by the keyboard under the selected row (R43): 1 point
 * in from the row's left edge, its top 1 above the row's bottom, and held on
 * the screen when the row is out of view. */
slak_menu_place slak_menu_place_under_row(slim_rect row, float w, float h, slak_menu_screen screen);

/* A submenu whose first entry is `first_top` below its panel's top, opened by
 * the entry at `entry` (as shown, on the screen) of the menu at `parent`: to
 * the right, the first entry level with the one that opened it, or to the
 * left when there is no room, and moved up when there is none below. */
slak_menu_place slak_menu_place_submenu(slim_rect parent, slim_rect entry, float w, float h,
                                        float first_top, slak_menu_screen screen);

/* A popup button's menu: below the button, left edges aligned, or above when
 * there is no room below. One too tall for either takes the roomier side and
 * is cut to it. */
slak_menu_place slak_menu_place_popup(slim_rect button, float w, float h, slak_menu_screen screen);

/* ---- A menu as shown, and how a tall one scrolls (R48) --------------------- */

/* Where an entry stands: its top below the uncut panel's top, and its
 * height. */
typedef struct {
    float y, h;
} slak_menu_extent;

/* An open menu as it is shown. The panel is `full_h` tall uncut, and
 * `frame.h` of it is seen, from `scroll` down. `extents` has one for each of
 * the menu's entries; both are the caller's, and outlive this. */
typedef struct {
    const slim_menu *menu;
    const slak_menu_extent *extents;
    float full_h;
    slim_rect frame;
    float grow_top;
    float scroll;
} slak_menu_view;

/* The arrow that stands at an end with more beyond it, over the entries. */
#define SLAK_MENU_ARROW SLIM_MENU_ARROW
/* A pointer resting on an arrow moves the menu an item this often. */
#define SLAK_MENU_ARROW_PERIOD 0.075
/* A two-finger scroll moves it an item for each of these many points. */
#define SLAK_MENU_SCROLL_POINTS 12.0f

slak_menu_view slak_menu_view_make(const slim_menu *menu, const slak_menu_extent *extents, float full_h,
                                   slak_menu_place place);

/* Whether there is more above, or below, so that end shows its arrow. */
bool slak_menu_more_above(const slak_menu_view *view);
bool slak_menu_more_below(const slak_menu_view *view);

/* Where entry `i` stands on the screen as the menu is scrolled now, whether or
 * not it is in view. */
slim_rect slak_menu_entry_frame(const slak_menu_view *view, int i);

/* What of a menu a point is on. */
typedef enum {
    /* Outside the panel; the shadow's margin is outside. */
    SLAK_MENU_OUTSIDE,
    SLAK_MENU_ON_ENTRY,
    /* In the panel, on no entry: its padding. */
    SLAK_MENU_ON_PANEL,
    SLAK_MENU_ON_UP_ARROW,
    SLAK_MENU_ON_DOWN_ARROW,
} slak_menu_part;

/* The part at `p`, with `*entry` the entry it is on, or -1. */
slak_menu_part slak_menu_part_at(const slak_menu_view *view, slim_point p, int *entry);

/* One item toward the end (`down`) or the start. False at that end. */
bool slak_menu_scroll_item(slak_menu_view *view, bool down);
/* One step of a pointer resting on an arrow: down, a menu with room above
 * grows into it by an item before it scrolls. False with nowhere to go. */
bool slak_menu_arrow_step(slak_menu_view *view, bool down);
/* A screenful, keeping whole items. False at that end. */
bool slak_menu_scroll_page(slak_menu_view *view, bool down);
/* The least scroll that shows entry `i`. */
void slak_menu_reveal(slak_menu_view *view, int i);

/* ---- What the keys find (R43, R45) ----------------------------------------- */

/* Whether an entry is ever highlighted: an item, and enabled. */
bool slak_menu_highlightable(const slim_menu *menu, int i);

/* The entry the arrows go to from `from` (-1 for none highlighted): past
 * disabled items, separators and labels, and never round the end, where it is
 * `from` again. -1 in a menu with nothing to highlight. */
int slak_menu_step(const slim_menu *menu, int from, bool down);
int slak_menu_first(const slim_menu *menu);
int slak_menu_last(const slim_menu *menu);
/* ⌘Down: the first item of the next group, and from the last group the last
 * item. A separator ends a group, and so does a label. */
int slak_menu_next_group(const slim_menu *menu, int from);

/* A search's keys come less than this far apart. */
#define SLAK_MENU_TYPE_TIMEOUT 1.0

/* The item a search takes: the first beginning with `search`, case aside; or
 * else the one that follows it most nearly in the alphabet; or else the last
 * in the alphabet. -1 with nothing to highlight. */
int slak_menu_type_select(const slim_menu *menu, const char *search);

/* A key pressed while a menu is open. `character` is the key's own with no
 * modifier applied (AppKit's function-key values for the arrows and their
 * neighbours), and `typed` the text it types, in UTF-8. */
typedef struct {
    unsigned int character;
    const char *typed;
    bool command, option, control, shift;
} slak_menu_key;

/* Whether `key` is the chord an item shows as `shortcut` ("⇧⌘D"). Only a
 * chord with ⌘ in it is one. */
bool slak_menu_is_chord(const char *shortcut, const slak_menu_key *key);

/* ---- A menu being tracked -------------------------------------------------- */

/* A submenu opens this long after its parent is highlighted (R44). */
#define SLAK_MENU_SUBMENU_DELAY 0.2
/* An open submenu whose parent the pointer has left, heading for it, waits
 * this long for the pointer to arrive (R44). */
#define SLAK_MENU_SUBMENU_GRACE 0.4
/* The pointer's heading is read each time it has moved this far: less, and a
 * slow diagonal of whole points reads as straight down. */
#define SLAK_MENU_HEADING_STEP 5.0f
/* A press that has moved further than this is a drag. The readings have no
 * press between still and 30 points, so this is slak's own. */
#define SLAK_MENU_DRAG_SLOP 3.0f

/* What an event does to the menu as a whole. */
typedef enum {
    SLAK_MENU_STAYS,
    /* An item is picked: the menu leaves as a pick does, and the action is
     * sent once it is gone. */
    SLAK_MENU_PICKS,
    /* It closes with nothing picked: with the fade, or at once. */
    SLAK_MENU_FADES,
    SLAK_MENU_VANISHES,
} slak_menu_outcome;

typedef struct {
    slak_menu_outcome outcome;
    /* The event goes no further. When false it is the app's to handle, as if
     * the menu had not been open. */
    bool spent;
    /* The item picked, or NULL: entry `entry` of the menu, or entry
     * `sub_entry` of that entry's submenu when it is not -1. */
    const slim_menu_item *item;
    int entry, sub_entry;
} slak_menu_result;

/*
 * A menu and its submenu while they are open. Read `views`, `highlighted`,
 * `submenu` and `level`; the rest is the rules' own.
 *
 * `submenu` is the entry of the menu whose submenu is to be open, or -1. When
 * it changes, the caller closes the window it had and, for a new one, lays
 * the submenu out and gives it back through `slak_menu_submenu_opened`,
 * before its next event.
 */
typedef struct {
    /* The menu, then its submenu, which is shown while `submenu` is not -1. */
    slak_menu_view views[2];
    int highlighted[2];
    int submenu;
    /* The one the keys act in: 0, or 1 in the submenu. */
    int level;

    bool submenu_shown;
    double submenu_at, grace_until, arrow_at;
    int arrow_level;
    bool arrow_down;
    slim_point pointer, heading_from;
    bool heading_in;
    float scrolled;
    bool pressed, opening, dragged;
    double pressed_at, click_seconds;
    slim_point pressed_from;
    char search[64];
    double typed_at;
} slak_menu_track;

/* A menu just opened, with nothing highlighted, the pointer at `pointer`. By
 * a press still down when `pressed`: let go in place in less than
 * `click_seconds`, the double-click interval, that press leaves the menu open
 * (R42). */
slak_menu_track slak_menu_opened(slak_menu_view view, slim_point pointer, bool pressed,
                                 double click_seconds, double now);

/* The submenu asked for is on the screen. */
void slak_menu_submenu_opened(slak_menu_track *t, slak_menu_view view);

/* When `slak_menu_tick` is next due, or INFINITY: a submenu's opening, the
 * end of its grace, or a step of an arrow the pointer rests on. */
double slak_menu_deadline(const slak_menu_track *t);
void slak_menu_tick(slak_menu_track *t, double now);

/* The pointer moved, with or without a button down. */
void slak_menu_pointer_moved(slak_menu_track *t, slim_point p, double now);

/* What a press fell on, for one outside the menu (R47). */
typedef enum {
    SLAK_MENU_PRESS_LEFT,
    SLAK_MENU_PRESS_RIGHT,
    /* The left button, on the close button of the window under the menu. */
    SLAK_MENU_PRESS_CLOSE_BUTTON,
} slak_menu_press_kind;

slak_menu_result slak_menu_press(slak_menu_track *t, slim_point p, slak_menu_press_kind kind, double now);
slak_menu_result slak_menu_release(slak_menu_track *t, slim_point p, double now);
slak_menu_result slak_menu_key_down(slak_menu_track *t, const slak_menu_key *key, double now);

/* The wheel or two fingers, with AppKit's `scrollingDeltaY`: below 0 goes
 * toward the menu's end. A notch (not `precise`) is an item. It is spent
 * outside the menu too, which stays (R47). */
slak_menu_result slak_menu_wheel(slak_menu_track *t, slim_point p, float delta, bool precise, double now);

/* What ends a menu from outside it (R47). */
typedef enum {
    /* Another app is becoming active. */
    SLAK_MENU_APP_LEAVES,
    /* The window it was opened from is closing. */
    SLAK_MENU_WINDOW_CLOSES,
} slak_menu_end;

slak_menu_result slak_menu_ended(slak_menu_end end);

/* ---- How a menu leaves (R46) ----------------------------------------------- */

/* After a pick the highlight is off until the first of these, and the fade
 * starts at the second. With no pick the fade starts at once. */
#define SLAK_MENU_BLINK_BACK 0.08
#define SLAK_MENU_PICK_FADE 0.13
#define SLAK_MENU_FADE 0.2
/* A native menu's opacity falls fast and then slowly: 0.71, 0.42, 0.22, 0.10
 * and 0.04 at a seventh, a third, a half, two thirds and three quarters of
 * the fade. This power of what is left of it follows those within 0.05. */
#define SLAK_MENU_FADE_POWER 2.2

typedef struct {
    /* The highlight is drawn. */
    bool lit;
    float opacity;
    /* The windows are gone, and a pick's action is now to be sent. */
    bool gone;
} slak_menu_leaving;

/* A menu and its submenu, together, `since` seconds after `outcome`. */
slak_menu_leaving slak_menu_leave(slak_menu_outcome outcome, double since);

#ifdef __cplusplus
}
#endif

#endif /* SLAK_MENU_H */
