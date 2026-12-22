/*
 * slak_menu.c — the rules of an open menu, with no window.
 */
#include "slak_menu.h"

#include <CoreFoundation/CoreFoundation.h>
#include <math.h>
#include <string.h>

/* Room for the rounding of a sum of heights. */
static const float kSlack = 0.01f;

static bool within(slim_rect r, slim_point p) {
    return p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;
}

/* ---- Where a menu goes ----------------------------------------------------- */

/* A left edge held on the screen, the left end of the menu before the right. */
static float held_across(float left, float w, const slak_menu_screen *s) {
    return fmaxf(fminf(left, s->visible.x + s->visible.w - w), s->visible.x);
}

/* A panel at `left` with its top at `top` if it fits there, and moved up if
 * not. One taller than the screen is cut: from `top` down when it `grows`,
 * and otherwise to the screen's height. */
static slak_menu_place placed(float left, float top, float w, float h, bool grows,
                              const slak_menu_screen *s) {
    const float highest = s->full.y + SLAK_MENU_SCREEN_MARGIN;
    const float lowest = s->visible.y + s->visible.h - SLAK_MENU_SCREEN_MARGIN;
    if (h <= lowest - highest) {
        top = fmaxf(fminf(top, lowest - h), highest);
        return (slak_menu_place){{left, top, w, h}, top};
    }
    if (!grows) {
        return (slak_menu_place){{left, highest, w, lowest - highest}, highest};
    }
    top = fmaxf(fminf(top, lowest - SLAK_MENU_LEAST_CUT), highest);
    return (slak_menu_place){{left, top, w, lowest - top}, highest};
}

slak_menu_place slak_menu_place_context(slim_point p, float w, float h, float first_top,
                                        slak_menu_screen screen) {
    float left = p.x + 1;
    if (left + w > screen.visible.x + screen.visible.w) {
        left = p.x - w;
    }
    return placed(held_across(left, w, &screen), p.y - 1 - first_top, w, h, true, &screen);
}

slak_menu_place slak_menu_place_under_row(slim_rect row, float w, float h, slak_menu_screen screen) {
    return placed(held_across(row.x + 1, w, &screen), row.y + row.h - 1, w, h, true, &screen);
}

slak_menu_place slak_menu_place_submenu(slim_rect parent, slim_rect entry, float w, float h,
                                        float first_top, slak_menu_screen screen) {
    const float right = parent.x + parent.w - SLAK_MENU_SUBMENU_OVERLAP;
    float left = right;
    if (right + w > screen.visible.x + screen.visible.w) {
        left = parent.x + SLAK_MENU_SUBMENU_OVERLAP - w;
        if (left < screen.visible.x) {
            left = right;
        }
    }
    return placed(held_across(left, w, &screen), entry.y - first_top, w, h, false, &screen);
}

slak_menu_place slak_menu_place_popup(slim_rect button, float w, float h, slak_menu_screen screen) {
    const float left = held_across(button.x, w, &screen);
    const float top = button.y + button.h + SLAK_MENU_POPUP_GAP;
    const float bottom = button.y - SLAK_MENU_POPUP_GAP;
    const float below = screen.visible.y + screen.visible.h - SLAK_MENU_SCREEN_MARGIN - top;
    const float above = bottom - (screen.visible.y + SLAK_MENU_SCREEN_MARGIN);
    const bool under = h <= below || (h > above && below >= above);
    const float shown = fminf(h, under ? below : above);
    const float y = under ? top : bottom - shown;
    return (slak_menu_place){{left, y, w, shown}, y};
}

/* ---- A menu as shown ------------------------------------------------------- */

slak_menu_view slak_menu_view_make(const slim_menu *menu, const slak_menu_extent *extents, float full_h,
                                   slak_menu_place place) {
    return (slak_menu_view){.menu = menu,
                            .extents = extents,
                            .full_h = full_h,
                            .frame = place.frame,
                            .grow_top = place.grow_top};
}

static float farthest(const slak_menu_view *v) {
    return fmaxf(v->full_h - v->frame.h, 0);
}

bool slak_menu_more_above(const slak_menu_view *view) {
    return view->scroll > kSlack;
}

bool slak_menu_more_below(const slak_menu_view *view) {
    return view->scroll < farthest(view) - kSlack;
}

slim_rect slak_menu_entry_frame(const slak_menu_view *view, int i) {
    return (slim_rect){view->frame.x, view->frame.y + view->extents[i].y - view->scroll, view->frame.w,
                       view->extents[i].h};
}

slak_menu_part slak_menu_part_at(const slak_menu_view *view, slim_point p, int *entry) {
    *entry = -1;
    if (!within(view->frame, p)) {
        return SLAK_MENU_OUTSIDE;
    }
    const float y = p.y - view->frame.y;
    if (slak_menu_more_above(view) && y < SLAK_MENU_ARROW) {
        return SLAK_MENU_ON_UP_ARROW;
    }
    if (slak_menu_more_below(view) && y >= view->frame.h - SLAK_MENU_ARROW) {
        return SLAK_MENU_ON_DOWN_ARROW;
    }
    for (int i = 0; i < view->menu->count; i++) {
        const slak_menu_extent e = view->extents[i];
        if (y + view->scroll >= e.y && y + view->scroll < e.y + e.h) {
            *entry = i;
            return SLAK_MENU_ON_ENTRY;
        }
    }
    return SLAK_MENU_ON_PANEL;
}

/* The scroll that puts entry `i` first under the upper arrow. */
static float scroll_to(const slak_menu_view *v, int i) {
    return fminf(fmaxf(v->extents[i].y - SLAK_MENU_ARROW, 0), farthest(v));
}

/* The first scroll past `from` that has an item first in view, or the end. */
static float next_scroll(const slak_menu_view *v, float from, bool down) {
    float best = down ? farthest(v) : 0;
    for (int i = 0; i < v->menu->count; i++) {
        if (v->menu->items[i].kind != SLIM_MENU_ITEM) {
            continue;
        }
        const float at = scroll_to(v, i);
        if (down ? at > from + kSlack && at < best : at < from - kSlack && at > best) {
            best = at;
        }
    }
    return best;
}

bool slak_menu_scroll_item(slak_menu_view *view, bool down) {
    if (down ? !slak_menu_more_below(view) : !slak_menu_more_above(view)) {
        return false;
    }
    view->scroll = next_scroll(view, view->scroll, down);
    return true;
}

bool slak_menu_arrow_step(slak_menu_view *view, bool down) {
    const float room = view->frame.y - view->grow_top;
    if (!down || room <= kSlack || !slak_menu_more_below(view)) {
        return slak_menu_scroll_item(view, down);
    }
    /* By the height of the first item hidden below. */
    const float seen = view->scroll + view->frame.h - SLAK_MENU_ARROW;
    float by = SLAK_MENU_ARROW;
    for (int i = 0; i < view->menu->count; i++) {
        const slak_menu_extent e = view->extents[i];
        if (view->menu->items[i].kind == SLIM_MENU_ITEM && e.y + e.h > seen + kSlack) {
            by = e.h;
            break;
        }
    }
    by = fminf(by, fminf(room, farthest(view) - view->scroll));
    view->frame.y -= by;
    view->frame.h += by;
    return true;
}

bool slak_menu_scroll_page(slak_menu_view *view, bool down) {
    if (down ? !slak_menu_more_below(view) : !slak_menu_more_above(view)) {
        return false;
    }
    const float page = view->frame.h - 2 * SLAK_MENU_ARROW;
    const float to = view->scroll + (down ? page : -page);
    /* The farthest whole item within the page, and one item at the least. */
    float at = next_scroll(view, view->scroll, down);
    while (down ? at < farthest(view) - kSlack : at > kSlack) {
        const float next = next_scroll(view, at, down);
        if (down ? next > to + kSlack : next < to - kSlack) {
            break;
        }
        at = next;
    }
    view->scroll = at;
    return true;
}

/* Whether all of entry `i` is seen, clear of the arrows. */
static bool in_view(const slak_menu_view *v, int i) {
    const float top = v->extents[i].y - v->scroll;
    const float first = slak_menu_more_above(v) ? SLAK_MENU_ARROW : 0;
    const float last = v->frame.h - (slak_menu_more_below(v) ? SLAK_MENU_ARROW : 0);
    return top >= first - kSlack && top + v->extents[i].h <= last + kSlack;
}

void slak_menu_reveal(slak_menu_view *view, int i) {
    if (!view->extents || i < 0 || i >= view->menu->count || in_view(view, i)) {
        return;
    }
    const slak_menu_extent e = view->extents[i];
    if (e.y - view->scroll < SLAK_MENU_ARROW) {
        view->scroll = scroll_to(view, i);
    } else {
        view->scroll = fminf(fmaxf(e.y + e.h - view->frame.h + SLAK_MENU_ARROW, 0), farthest(view));
    }
}

/* ---- What the keys find ---------------------------------------------------- */

bool slak_menu_highlightable(const slim_menu *menu, int i) {
    return i >= 0 && i < menu->count && menu->items[i].kind == SLIM_MENU_ITEM && !menu->items[i].disabled;
}

int slak_menu_step(const slim_menu *menu, int from, bool down) {
    const int by = down ? 1 : -1;
    const bool none = from < 0 || from >= menu->count;
    for (int i = none ? (down ? 0 : menu->count - 1) : from + by; i >= 0 && i < menu->count; i += by) {
        if (slak_menu_highlightable(menu, i)) {
            return i;
        }
    }
    return none ? -1 : from;
}

int slak_menu_first(const slim_menu *menu) {
    return slak_menu_step(menu, -1, true);
}

int slak_menu_last(const slim_menu *menu) {
    return slak_menu_step(menu, -1, false);
}

int slak_menu_next_group(const slim_menu *menu, int from) {
    if (from < 0) {
        return slak_menu_first(menu);
    }
    bool past = false;
    for (int i = from + 1; i < menu->count; i++) {
        past = past || menu->items[i].kind != SLIM_MENU_ITEM;
        if (past && slak_menu_highlightable(menu, i)) {
            return i;
        }
    }
    return slak_menu_last(menu);
}

static CFStringRef string_of(const char *text) {
    return CFStringCreateWithCString(NULL, text ? text : "", kCFStringEncodingUTF8);
}

int slak_menu_type_select(const slim_menu *menu, const char *search) {
    CFStringRef wanted = string_of(search);
    if (!wanted) {
        return -1;
    }
    const CFStringCompareFlags order = kCFCompareCaseInsensitive | kCFCompareLocalized;
    int begins = -1, after = -1, last = -1;
    CFStringRef after_label = NULL, last_label = NULL;
    for (int i = 0; i < menu->count && begins < 0; i++) {
        CFStringRef label = slak_menu_highlightable(menu, i) ? string_of(menu->items[i].label) : NULL;
        if (!label) {
            continue;
        }
        if (CFStringFindWithOptions(label, wanted, CFRangeMake(0, CFStringGetLength(label)),
                                    kCFCompareCaseInsensitive | kCFCompareAnchored, NULL)) {
            begins = i;
        }
        if (CFStringCompare(label, wanted, order) == kCFCompareGreaterThan &&
            (!after_label || CFStringCompare(label, after_label, order) == kCFCompareLessThan)) {
            if (after_label) {
                CFRelease(after_label);
            }
            after_label = CFRetain(label);
            after = i;
        }
        if (!last_label || CFStringCompare(label, last_label, order) == kCFCompareGreaterThan) {
            if (last_label) {
                CFRelease(last_label);
            }
            last_label = CFRetain(label);
            last = i;
        }
        CFRelease(label);
    }
    if (after_label) {
        CFRelease(after_label);
    }
    if (last_label) {
        CFRelease(last_label);
    }
    CFRelease(wanted);
    return begins >= 0 ? begins : after >= 0 ? after : last;
}

enum {
    KEY_ENTER = 0x03,
    KEY_RETURN = 0x0D,
    KEY_ESCAPE = 0x1B,
    KEY_UP = 0xF700,
    KEY_DOWN = 0xF701,
    KEY_LEFT = 0xF702,
    KEY_RIGHT = 0xF703,
    KEY_HOME = 0xF729,
    KEY_END = 0xF72B,
    KEY_PAGE_UP = 0xF72C,
    KEY_PAGE_DOWN = 0xF72D,
};

/* The character at `*text`, which moves past it; 0 at the end. The text is
 * well-formed UTF-8 of up to three bytes a character, as a shortcut's is. */
static unsigned int next_character(const char **text) {
    const unsigned char *s = (const unsigned char *)*text;
    if (s[0] < 0x80) {
        *text += s[0] ? 1 : 0;
        return s[0];
    }
    if ((s[0] & 0xE0) == 0xC0 && s[1]) {
        *text += 2;
        return (s[0] & 0x1Fu) << 6 | (s[1] & 0x3Fu);
    }
    if ((s[0] & 0xF0) == 0xE0 && s[1] && s[2]) {
        *text += 3;
        return (s[0] & 0x0Fu) << 12 | (s[1] & 0x3Fu) << 6 | (s[2] & 0x3Fu);
    }
    *text += strlen(*text);
    return 0;
}

static unsigned int lower(unsigned int c) {
    return c >= 'A' && c <= 'Z' ? c + ('a' - 'A') : c;
}

/* The key a shortcut's last character stands for. */
static unsigned int key_shown_as(unsigned int c) {
    switch (c) {
    case 0x232B: return 0x7F;       /* ⌫ */
    case 0x2326: return 0xF728;     /* ⌦ */
    case 0x21A9: return KEY_RETURN; /* ↩ */
    case 0x23CE: return KEY_RETURN; /* ⏎ */
    case 0x238B: return KEY_ESCAPE; /* ⎋ */
    case 0x21E5: return '\t';       /* ⇥ */
    case 0x2191: return KEY_UP;
    case 0x2193: return KEY_DOWN;
    case 0x2190: return KEY_LEFT;
    case 0x2192: return KEY_RIGHT;
    default: return lower(c);
    }
}

bool slak_menu_is_chord(const char *shortcut, const slak_menu_key *key) {
    if (!shortcut || !key->command) {
        return false;
    }
    bool command = false, option = false, control = false, shift = false;
    for (;;) {
        const unsigned int c = next_character(&shortcut);
        switch (c) {
        case 0x2318: command = true; continue; /* ⌘ */
        case 0x2325: option = true; continue;  /* ⌥ */
        case 0x2303: control = true; continue; /* ⌃ */
        case 0x21E7: shift = true; continue;   /* ⇧ */
        default: break;
        }
        return c && !*shortcut && command && option == key->option && control == key->control &&
               shift == key->shift && key_shown_as(c) == lower(key->character);
    }
}

/* ---- A menu being tracked --------------------------------------------------- */

static const slak_menu_result kStays = {.outcome = SLAK_MENU_STAYS, .spent = true, .entry = -1, .sub_entry = -1};

static slak_menu_result ends(slak_menu_outcome outcome, bool spent) {
    slak_menu_result r = kStays;
    r.outcome = outcome;
    r.spent = spent;
    return r;
}

/* Entry `entry` of the menu picked, or of its submenu at `parent`. */
static slak_menu_result picks(const slim_menu *menu, int parent, int entry) {
    slak_menu_result r = ends(SLAK_MENU_PICKS, true);
    r.item = &menu->items[entry];
    r.entry = parent >= 0 ? parent : entry;
    r.sub_entry = parent >= 0 ? entry : -1;
    return r;
}

static bool is_parent(const slim_menu *menu, int i) {
    return slak_menu_highlightable(menu, i) && menu->items[i].submenu;
}

static void close_submenu(slak_menu_track *t) {
    t->submenu = -1;
    t->submenu_shown = false;
    t->highlighted[1] = -1;
    t->level = 0;
    t->grace_until = INFINITY;
    if (t->arrow_level == 1) {
        t->arrow_at = INFINITY;
    }
}

static void open_submenu(slak_menu_track *t, int i) {
    close_submenu(t);
    t->submenu = i;
    t->submenu_at = INFINITY;
    t->heading_in = false;
    t->views[1] = (slak_menu_view){.menu = t->views[0].menu->items[i].submenu};
}

/* Highlights entry `i` of the menu, -1 for none. The submenu of the entry it
 * leaves closes, and one of its own is due after the delay. */
static void highlight(slak_menu_track *t, int i, double now) {
    if (i == t->highlighted[0]) {
        return;
    }
    t->highlighted[0] = i;
    if (t->submenu >= 0) {
        close_submenu(t);
    }
    t->submenu_at = is_parent(t->views[0].menu, i) ? now + SLAK_MENU_SUBMENU_DELAY : INFINITY;
}

/* Whether the line from `a` through `b` meets the submenu ahead. */
static bool heads_for_submenu(const slak_menu_track *t, slim_point a, slim_point b) {
    if (t->submenu < 0 || !t->submenu_shown) {
        return false;
    }
    const slim_rect menu = t->views[0].frame, sub = t->views[1].frame;
    const bool right = sub.x + sub.w / 2 > menu.x + menu.w / 2;
    const float dx = right ? b.x - a.x : a.x - b.x;
    if (dx <= 0) {
        return false;
    }
    const float slope = (b.y - a.y) / dx;
    const float near = fmaxf(right ? sub.x - a.x : a.x - (sub.x + sub.w), 0);
    const float far = right ? sub.x + sub.w - a.x : a.x - sub.x;
    const float y0 = a.y + slope * near, y1 = a.y + slope * far;
    return far > 0 && fmaxf(y0, y1) >= sub.y && fminf(y0, y1) <= sub.y + sub.h;
}

static void rest_on(slak_menu_track *t, int level, slak_menu_part part, double now) {
    const bool down = part == SLAK_MENU_ON_DOWN_ARROW;
    if (!down && part != SLAK_MENU_ON_UP_ARROW) {
        t->arrow_at = INFINITY;
    } else if (t->arrow_at == INFINITY || t->arrow_level != level || t->arrow_down != down) {
        t->arrow_at = now + SLAK_MENU_ARROW_PERIOD;
        t->arrow_level = level;
        t->arrow_down = down;
    }
}

/* The menu `p` is on, the submenu being over its parent, or -1; and what of
 * it. */
static int level_at(const slak_menu_track *t, slim_point p, slak_menu_part *part, int *entry) {
    for (int level = t->submenu >= 0 && t->submenu_shown ? 1 : 0; level >= 0; level--) {
        *part = slak_menu_part_at(&t->views[level], p, entry);
        if (*part != SLAK_MENU_OUTSIDE) {
            return level;
        }
    }
    return -1;
}

/* The highlight follows the pointer, which is at `t->pointer`. */
static void follow_pointer(slak_menu_track *t, double now) {
    slak_menu_part part;
    int entry;
    const int level = level_at(t, t->pointer, &part, &entry);
    if (level == 1) {
        t->level = 1;
        t->highlighted[1] = slak_menu_highlightable(t->views[1].menu, entry) ? entry : -1;
        t->grace_until = INFINITY;
        rest_on(t, 1, part, now);
        return;
    }
    if (t->submenu >= 0) {
        t->arrow_at = INFINITY;
        if (level == 0 && entry == t->submenu) {
            t->level = 0;
            t->highlighted[1] = -1;
            t->grace_until = INFINITY;
            return;
        }
        if (level < 0 && t->level == 1) {
            /* Out of the submenu and over neither: it stays, with nothing
             * highlighted in it. */
            t->highlighted[1] = -1;
            return;
        }
        if (t->heading_in) {
            if (t->grace_until == INFINITY) {
                t->grace_until = now + SLAK_MENU_SUBMENU_GRACE;
            }
            return;
        }
    }
    rest_on(t, 0, part, now);
    highlight(t, slak_menu_highlightable(t->views[0].menu, entry) ? entry : -1, now);
}

slak_menu_track slak_menu_opened(slak_menu_view view, slim_point pointer, bool pressed,
                                 double click_seconds, double now) {
    return (slak_menu_track){
        .views = {view},
        .highlighted = {-1, -1},
        .submenu = -1,
        .submenu_at = INFINITY,
        .grace_until = INFINITY,
        .arrow_at = INFINITY,
        .pointer = pointer,
        .heading_from = pointer,
        .pressed = pressed,
        .opening = pressed,
        .pressed_at = now,
        .click_seconds = click_seconds,
        .pressed_from = pointer,
        .typed_at = -INFINITY,
    };
}

void slak_menu_submenu_opened(slak_menu_track *t, slak_menu_view view) {
    if (t->submenu >= 0) {
        t->views[1] = view;
        t->submenu_shown = true;
    }
}

double slak_menu_deadline(const slak_menu_track *t) {
    return fmin(t->submenu_at, fmin(t->grace_until, t->arrow_at));
}

void slak_menu_tick(slak_menu_track *t, double now) {
    if (t->submenu_at <= now) {
        open_submenu(t, t->highlighted[0]);
    }
    if (t->grace_until <= now) {
        close_submenu(t);
        follow_pointer(t, now);
    }
    if (t->arrow_at <= now) {
        slak_menu_arrow_step(&t->views[t->arrow_level], t->arrow_down);
        const double next = t->arrow_at + SLAK_MENU_ARROW_PERIOD;
        t->arrow_at = next <= now ? now + SLAK_MENU_ARROW_PERIOD : next;
        follow_pointer(t, now);
    }
}

void slak_menu_pointer_moved(slak_menu_track *t, slim_point p, double now) {
    slak_menu_tick(t, now);
    t->pointer = p;
    if (hypotf(p.x - t->heading_from.x, p.y - t->heading_from.y) >= SLAK_MENU_HEADING_STEP) {
        t->heading_in = heads_for_submenu(t, t->heading_from, p);
        t->heading_from = p;
    }
    if (t->pressed && hypotf(p.x - t->pressed_from.x, p.y - t->pressed_from.y) > SLAK_MENU_DRAG_SLOP) {
        t->dragged = true;
    }
    follow_pointer(t, now);
}

slak_menu_result slak_menu_press(slak_menu_track *t, slim_point p, slak_menu_press_kind kind, double now) {
    slak_menu_pointer_moved(t, p, now);
    slak_menu_part part;
    int entry;
    if (level_at(t, p, &part, &entry) < 0) {
        /* A left press outside is spent. The others act on what they fell on,
         * so the menu is gone before they do. */
        return kind == SLAK_MENU_PRESS_LEFT ? ends(SLAK_MENU_FADES, true) : ends(SLAK_MENU_VANISHES, false);
    }
    t->pressed = true;
    t->opening = false;
    t->dragged = false;
    t->pressed_at = now;
    t->pressed_from = p;
    return kStays;
}

slak_menu_result slak_menu_release(slak_menu_track *t, slim_point p, double now) {
    if (!t->pressed) {
        return kStays;
    }
    slak_menu_pointer_moved(t, p, now);
    const bool click = t->opening && !t->dragged && now - t->pressed_at < t->click_seconds;
    t->pressed = false;
    t->opening = false;
    if (click) {
        return kStays;
    }
    slak_menu_part part;
    int entry;
    const int level = level_at(t, p, &part, &entry);
    if (level < 0) {
        return ends(SLAK_MENU_FADES, true);
    }
    /* What is picked is what is highlighted: an item the pointer only crosses
     * on its way to a submenu is not. */
    const slim_menu *menu = t->views[level].menu;
    if (entry < 0 || t->highlighted[level] != entry || menu->items[entry].submenu) {
        return kStays;
    }
    return picks(menu, level == 1 ? t->submenu : -1, entry);
}

/* The keys take entry `i` of the menu they act in. */
static void take(slak_menu_track *t, int i, double now) {
    if (i < 0) {
        return;
    }
    if (t->level == 1) {
        t->highlighted[1] = i;
    } else {
        highlight(t, i, now);
    }
    /* An arrow under a still pointer does not carry the item off again. */
    t->arrow_at = INFINITY;
    slak_menu_reveal(&t->views[t->level], i);
}

/* Home and End, and the keys that do the same: the menu goes to its very end,
 * whatever stands past the last item. */
static void take_end(slak_menu_track *t, bool down, double now) {
    slak_menu_view *v = &t->views[t->level];
    take(t, down ? slak_menu_last(v->menu) : slak_menu_first(v->menu), now);
    v->scroll = down ? farthest(v) : 0;
}

static void take_page(slak_menu_track *t, bool down, double now) {
    slak_menu_view *v = &t->views[t->level];
    if (!v->extents) {
        return;
    }
    slak_menu_scroll_page(v, down);
    int found = -1;
    for (int i = 0; i < v->menu->count; i++) {
        if (slak_menu_highlightable(v->menu, i) && in_view(v, i) && (down || found < 0)) {
            found = i;
        }
    }
    take(t, found, now);
}

static void enter_submenu(slak_menu_track *t) {
    const int parent = t->highlighted[0];
    if (t->submenu != parent) {
        open_submenu(t, parent);
    }
    t->level = 1;
    t->grace_until = INFINITY;
    take(t, slak_menu_first(t->views[1].menu), 0);
}

static void type(slak_menu_track *t, const char *typed, double now) {
    const unsigned char c = typed ? (unsigned char)typed[0] : 0;
    /* Tab and Shift-Tab are characters of a search as any other is; the other
     * control characters, and AppKit's function keys (U+F700 on), are not. */
    if ((c < 0x20 && c != '\t' && c != 0x19) || c == 0x7F || (c == 0xEF && (unsigned char)typed[1] >= 0x9C &&
                                                             (unsigned char)typed[1] <= 0x9F)) {
        return;
    }
    if (now - t->typed_at >= SLAK_MENU_TYPE_TIMEOUT) {
        t->search[0] = 0;
    }
    t->typed_at = now;
    if (strlen(t->search) + strlen(typed) < sizeof t->search) {
        strlcat(t->search, typed, sizeof t->search);
    }
    take(t, slak_menu_type_select(t->views[t->level].menu, t->search), now);
    /* A parent a search lands on keeps its submenu shut until Right or Return
     * opens it, where one the arrows land on opens it after the delay. */
    if (t->level == 0) {
        t->submenu_at = INFINITY;
    }
}

/* The item whose chord `key` is, in the menu or in any of its submenus. */
static slak_menu_result chord(slak_menu_track *t, const slak_menu_key *key) {
    const slim_menu *menu = t->views[0].menu;
    for (int i = 0; i < menu->count; i++) {
        if (!slak_menu_highlightable(menu, i)) {
            continue;
        }
        const slim_menu *sub = menu->items[i].submenu;
        if (!sub) {
            if (slak_menu_is_chord(menu->items[i].shortcut, key)) {
                return picks(menu, -1, i);
            }
            continue;
        }
        for (int j = 0; j < sub->count; j++) {
            if (slak_menu_highlightable(sub, j) && slak_menu_is_chord(sub->items[j].shortcut, key)) {
                return picks(sub, i, j);
            }
        }
    }
    return kStays;
}

slak_menu_result slak_menu_key_down(slak_menu_track *t, const slak_menu_key *key, double now) {
    slak_menu_tick(t, now);
    const slim_menu *menu = t->views[t->level].menu;
    const int at = t->highlighted[t->level];
    if (key->command) {
        const slak_menu_result picked = chord(t, key);
        if (picked.outcome == SLAK_MENU_PICKS) {
            /* The pick's blink is on the item, where it is shown. */
            if (picked.sub_entry < 0) {
                highlight(t, picked.entry, now);
                slak_menu_reveal(&t->views[0], picked.entry);
            } else if (picked.entry == t->submenu) {
                t->highlighted[1] = picked.sub_entry;
                slak_menu_reveal(&t->views[1], picked.sub_entry);
            }
            return picked;
        }
        switch (key->character) {
        case '.': return ends(SLAK_MENU_FADES, true);
        case KEY_UP: take_end(t, false, now); break;
        case KEY_DOWN: take(t, slak_menu_next_group(menu, at), now); break;
        default: break;
        }
        return kStays;
    }
    switch (key->character) {
    case KEY_ESCAPE:
        return ends(SLAK_MENU_FADES, true);
    case KEY_UP:
    case KEY_DOWN:
        if (key->option) {
            take_end(t, key->character == KEY_DOWN, now);
        } else {
            take(t, slak_menu_step(menu, at, key->character == KEY_DOWN), now);
        }
        break;
    case KEY_HOME:
    case KEY_END:
        take_end(t, key->character == KEY_END, now);
        break;
    case KEY_PAGE_UP:
    case KEY_PAGE_DOWN:
        take_page(t, key->character == KEY_PAGE_DOWN, now);
        break;
    case KEY_RIGHT:
        if (t->level == 0 && is_parent(menu, at)) {
            enter_submenu(t);
        }
        break;
    case KEY_LEFT:
        if (t->level == 1) {
            close_submenu(t);
        }
        break;
    case KEY_RETURN:
    case KEY_ENTER:
    case ' ':
        if (at < 0) {
            return ends(SLAK_MENU_FADES, true);
        }
        if (t->level == 0 && is_parent(menu, at)) {
            enter_submenu(t);
            break;
        }
        return picks(menu, t->level == 1 ? t->submenu : -1, at);
    default:
        if (!key->control) {
            type(t, key->typed, now);
        }
        break;
    }
    return kStays;
}

slak_menu_result slak_menu_wheel(slak_menu_track *t, slim_point p, float delta, bool precise, double now) {
    slak_menu_pointer_moved(t, p, now);
    slak_menu_part part;
    int entry;
    const int level = level_at(t, p, &part, &entry);
    if (level < 0 || delta == 0) {
        return kStays;
    }
    int items;
    if (precise) {
        /* What is left of the last item's travel counts, unless the fingers
         * have turned back. */
        t->scrolled = t->scrolled * delta < 0 ? delta : t->scrolled + delta;
        items = (int)(fabsf(t->scrolled) / SLAK_MENU_SCROLL_POINTS);
        t->scrolled -= copysignf((float)items * SLAK_MENU_SCROLL_POINTS, delta);
    } else {
        items = (int)fmaxf(roundf(fabsf(delta)), 1);
    }
    bool moved = false;
    while (items-- > 0 && slak_menu_scroll_item(&t->views[level], delta < 0)) {
        moved = true;
    }
    if (moved) {
        if (level == 0 && t->submenu >= 0) {
            /* Its parent has moved from beside it. */
            highlight(t, -1, now);
        }
        follow_pointer(t, now);
    }
    return kStays;
}

slak_menu_result slak_menu_ended(slak_menu_end end) {
    return ends(end == SLAK_MENU_APP_LEAVES ? SLAK_MENU_FADES : SLAK_MENU_VANISHES, false);
}

/* ---- How a menu leaves ------------------------------------------------------ */

slak_menu_leaving slak_menu_leave(slak_menu_outcome outcome, double since) {
    if (outcome == SLAK_MENU_STAYS) {
        return (slak_menu_leaving){.lit = true, .opacity = 1};
    }
    if (outcome == SLAK_MENU_VANISHES) {
        return (slak_menu_leaving){.gone = true};
    }
    const bool picked = outcome == SLAK_MENU_PICKS;
    const double faded = (since - (picked ? SLAK_MENU_PICK_FADE : 0)) / SLAK_MENU_FADE;
    return (slak_menu_leaving){
        .lit = !picked || since >= SLAK_MENU_BLINK_BACK,
        .opacity = (float)pow(1 - fmin(fmax(faded, 0), 1), SLAK_MENU_FADE_POWER),
        .gone = faded >= 1,
    };
}
