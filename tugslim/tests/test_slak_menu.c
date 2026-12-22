/*
 * test_slak_menu.c — the rules of an open menu, with no window. Each case
 * names the reading it comes from, under *Menus* in tugslim/READING.md.
 *
 * The menu is the reference window's: an item of every kind, two submenus,
 * and a second menu of 80 items, on a screen the size of the lab's.
 */
#include "slak_menu.h"
#include "slim_test.h"

#include <math.h>
#include <string.h>

enum { OPEN, CHECKED, PICTURED, REFUSED, LINE, SECTION, MORE, SHARE, DUPLICATE, DELETE, DETAILS, CONTEXT_COUNT };
enum { MAIL, MESSAGES, LOCKED, NOTES, ARCHIVE, PRINT, MORE_COUNT };
#define TALL_COUNT 80

static const slim_menu_item kMoreItems[MORE_COUNT] = {
    {.label = "Mail"},  {.label = "Messages"}, {.label = "Locked", .disabled = true, .shortcut = "⌘L"},
    {.label = "Notes"}, {.label = "Archive"},  {.label = "Print", .shortcut = "⌘P"},
};
static const slim_menu kMore = {kMoreItems, MORE_COUNT};
static const slim_menu_item kShareItems[] = {{.label = "Link"}, {.label = "File"}};
static const slim_menu kShare = {kShareItems, 2};
static const slim_menu_item kContextItems[CONTEXT_COUNT] = {
    [OPEN] = {.label = "Open", .shortcut = "⌘O"},
    [CHECKED] = {.label = "Checked", .check = SLIM_MENU_CHECK_ON},
    [PICTURED] = {.label = "Pictured", .icon = "Folder"},
    [REFUSED] = {.label = "Refused", .disabled = true, .shortcut = "⌘R"},
    [LINE] = {.kind = SLIM_MENU_SEPARATOR},
    [SECTION] = {.kind = SLIM_MENU_LABEL, .label = "Section"},
    [MORE] = {.label = "More", .submenu = &kMore},
    [SHARE] = {.label = "Share", .submenu = &kShare},
    [DUPLICATE] = {.label = "Duplicate"},
    [DELETE] = {.label = "Delete", .shortcut = "⌘⌫"},
    [DETAILS] = {.label = "Details"},
};
static const slim_menu kContext = {kContextItems, CONTEXT_COUNT};

/* Items 24 tall from 5 down, as the panel's padding and border put them. */
static const slak_menu_extent kContextExtents[CONTEXT_COUNT] = {
    {5, 24},   {29, 24},  {53, 24},  {77, 24},  {105, 1},  {110, 24},
    {134, 24}, {158, 24}, {182, 24}, {206, 24}, {230, 24},
};
static const float kContextHeight = 259;

/* The first of these also serve the submenus, whose items are plain. */
static slak_menu_extent gTallExtents[TALL_COUNT];
static slim_menu_item gTallItems[TALL_COUNT];
static const slim_menu kTall = {gTallItems, TALL_COUNT};
static const float kTallHeight = 5 + 24 * TALL_COUNT + 5;

static const slak_menu_screen kScreen = {{0, 0, 1024, 768}, {0, 58, 1024, 680}};

static void fill_extents(void) {
    for (int i = 0; i < TALL_COUNT; i++) {
        gTallExtents[i] = (slak_menu_extent){5 + 24 * (float)i, 24};
        gTallItems[i] = (slim_menu_item){.label = "Item"};
    }
}

static bool is_rect(slim_rect r, float x, float y, float w, float h) {
    return fabsf(r.x - x) < 0.01f && fabsf(r.y - y) < 0.01f && fabsf(r.w - w) < 0.01f && fabsf(r.h - h) < 0.01f;
}

/* The context menu open at 100,100, by a press down since 0 when `pressed`. */
static slak_menu_track open_context(bool pressed) {
    fill_extents();
    const slak_menu_place at = {{100, 100, 200, kContextHeight}, 100};
    return slak_menu_opened(slak_menu_view_make(&kContext, kContextExtents, kContextHeight, at),
                            (slim_point){99, 105}, pressed, 0.5, 0);
}

/* What the window does when a submenu is asked for. */
static void show_submenu(slak_menu_track *t) {
    const slim_menu *menu = t->views[1].menu;
    const float h = 10 + 24 * (float)menu->count;
    const slak_menu_place at = slak_menu_place_submenu(
        t->views[0].frame, slak_menu_entry_frame(&t->views[0], t->submenu), 200, h, 5, kScreen);
    slak_menu_submenu_opened(t, slak_menu_view_make(menu, gTallExtents, h, at));
}

static slim_point middle(const slak_menu_track *t, int level, int entry) {
    const slim_rect r = slak_menu_entry_frame(&t->views[level], entry);
    return (slim_point){r.x + r.w / 2, r.y + r.h / 2};
}

/* The context menu with More's submenu open beside it, at time 1.5, the
 * pointer resting on More since 1. */
static slak_menu_track open_more(void) {
    slak_menu_track t = open_context(false);
    slak_menu_pointer_moved(&t, middle(&t, 0, MORE), 1);
    slak_menu_tick(&t, 1.5);
    show_submenu(&t);
    return t;
}

static slak_menu_result press_key(slak_menu_track *t, unsigned int character, double now) {
    return slak_menu_key_down(t, &(slak_menu_key){.character = character}, now);
}

static slak_menu_result press_command(slak_menu_track *t, unsigned int character, double now) {
    return slak_menu_key_down(t, &(slak_menu_key){.character = character, .command = true}, now);
}

static void press_text(slak_menu_track *t, const char *text, double now) {
    slak_menu_key_down(t, &(slak_menu_key){.character = (unsigned char)text[0], .typed = text}, now);
}

enum { UP = 0xF700, DOWN, LEFT, RIGHT, HOME = 0xF729, END = 0xF72B, PAGE_UP, PAGE_DOWN };

/* ---- R48: where a menu goes ------------------------------------------------ */

static void context_goes_beside_the_pointer(void) {
    slak_menu_place at = slak_menu_place_context((slim_point){430, 267}, 195, 275, 5, kScreen);
    SLIM_CHECK(is_rect(at.frame, 431, 261, 195, 275));
    /* No room to the right: its right edge is at the pointer. */
    at = slak_menu_place_context((slim_point){900, 267}, 195, 275, 5, kScreen);
    SLIM_CHECK(is_rect(at.frame, 705, 261, 195, 275));
    /* None below: moved up, and with nothing cut there is nothing to grow. */
    at = slak_menu_place_context((slim_point){430, 700}, 195, 275, 5, kScreen);
    SLIM_CHECK(is_rect(at.frame, 431, 457, 195, 275));
    SLIM_CHECK(at.grow_top == at.frame.y);
}

static void tall_context_is_cut_at_the_bottom(void) {
    slak_menu_place at = slak_menu_place_context((slim_point){430, 136}, 76, 1930, 5, kScreen);
    SLIM_CHECK(is_rect(at.frame, 431, 130, 76, 602));
    /* It may grow to 6 from the top of the screen, over the menu bar. */
    SLIM_CHECK(at.grow_top == 6);
    at = slak_menu_place_context((slim_point){430, 730}, 76, 1930, 5, kScreen);
    SLIM_CHECK(is_rect(at.frame, 431, 732 - SLAK_MENU_LEAST_CUT, 76, SLAK_MENU_LEAST_CUT));
}

/* R43: from the keyboard. */
static void keyboard_context_goes_under_the_row(void) {
    slak_menu_place at = slak_menu_place_under_row((slim_rect){20, 300, 420, 20}, 195, 275, kScreen);
    SLIM_CHECK(is_rect(at.frame, 21, 319, 195, 275));
    at = slak_menu_place_under_row((slim_rect){20, 900, 420, 20}, 195, 275, kScreen);
    SLIM_CHECK(is_rect(at.frame, 21, 457, 195, 275));
}

static void submenu_goes_beside_its_parent(void) {
    const slim_rect parent = {431, 262, 195, 275}, entry = {431, 396, 195, 24};
    slak_menu_place at = slak_menu_place_submenu(parent, entry, 93, 154, 5, kScreen);
    SLIM_CHECK(is_rect(at.frame, 621, 391, 93, 154));
    /* On the left, overlapping as much, with no room on the right. */
    at = slak_menu_place_submenu((slim_rect){800, 262, 195, 275}, (slim_rect){800, 396, 195, 24}, 93, 154, 5, kScreen);
    SLIM_CHECK(is_rect(at.frame, 712, 391, 93, 154));
    at = slak_menu_place_submenu(parent, (slim_rect){431, 700, 195, 24}, 93, 154, 5, kScreen);
    SLIM_CHECK(is_rect(at.frame, 621, 578, 93, 154));
    at = slak_menu_place_submenu(parent, entry, 93, 1930, 5, kScreen);
    SLIM_CHECK(is_rect(at.frame, 621, 6, 93, 726));
    SLIM_CHECK(at.grow_top == 6);
}

/* The deck's placement, not a native popup's. */
static void popup_drops_below_its_button(void) {
    slak_menu_place at = slak_menu_place_popup((slim_rect){20, 500, 130, 26}, 140, 154, kScreen);
    SLIM_CHECK(is_rect(at.frame, 20, 529, 140, 154));
    at = slak_menu_place_popup((slim_rect){20, 650, 130, 26}, 140, 154, kScreen);
    SLIM_CHECK(is_rect(at.frame, 20, 493, 140, 154));
    /* Too tall for either side: the roomier, cut to it, and never grown. */
    at = slak_menu_place_popup((slim_rect){20, 500, 130, 26}, 140, 1930, kScreen);
    SLIM_CHECK(is_rect(at.frame, 20, 64, 140, 433));
    SLIM_CHECK(at.grow_top == at.frame.y);
    at = slak_menu_place_popup((slim_rect){950, 500, 60, 26}, 140, 154, kScreen);
    SLIM_CHECK(is_rect(at.frame, 884, 529, 140, 154));
}

/* ---- R43: the highlight ---------------------------------------------------- */

static void highlight_follows_the_pointer(void) {
    slak_menu_track t = open_context(false);
    SLIM_CHECK(t.highlighted[0] == -1);
    slak_menu_pointer_moved(&t, middle(&t, 0, OPEN), 1);
    SLIM_CHECK(t.highlighted[0] == OPEN);
    const int none[] = {REFUSED, LINE, SECTION};
    for (int i = 0; i < 3; i++) {
        slak_menu_pointer_moved(&t, middle(&t, 0, CHECKED), 1);
        SLIM_CHECK(t.highlighted[0] == CHECKED);
        slak_menu_pointer_moved(&t, middle(&t, 0, none[i]), 1);
        SLIM_CHECK(t.highlighted[0] == -1);
    }
    /* Off the menu, and Down starts again from the first item. */
    slak_menu_pointer_moved(&t, middle(&t, 0, DELETE), 1);
    slak_menu_pointer_moved(&t, (slim_point){50, 50}, 1);
    SLIM_CHECK(t.highlighted[0] == -1);
    press_key(&t, DOWN, 1);
    SLIM_CHECK(t.highlighted[0] == OPEN);
}

/* ---- R42: the press -------------------------------------------------------- */

static void opening_press_let_go_in_place(void) {
    const slim_point at = {99, 105};
    slak_menu_track t = open_context(true);
    SLIM_CHECK(slak_menu_release(&t, at, 0.4).outcome == SLAK_MENU_STAYS);
    t = open_context(true);
    slak_menu_result r = slak_menu_release(&t, at, 0.6);
    SLIM_CHECK(r.outcome == SLAK_MENU_FADES && !r.item);
    /* With an item under the pointer, the longer hold picks it. */
    t = open_context(true);
    t.pointer = t.pressed_from = t.heading_from = middle(&t, 0, OPEN);
    SLIM_CHECK(slak_menu_release(&t, t.pointer, 0.4).outcome == SLAK_MENU_STAYS);
    t = open_context(true);
    t.pointer = t.pressed_from = t.heading_from = middle(&t, 0, OPEN);
    r = slak_menu_release(&t, t.pointer, 0.6);
    SLIM_CHECK(r.outcome == SLAK_MENU_PICKS && r.entry == OPEN);
}

static void opening_press_dragged(void) {
    slak_menu_track t = open_context(true);
    slak_menu_result r = slak_menu_release(&t, middle(&t, 0, DUPLICATE), 0.175);
    SLIM_CHECK(r.outcome == SLAK_MENU_PICKS && r.item == &kContextItems[DUPLICATE]);
    SLIM_CHECK(r.entry == DUPLICATE && r.sub_entry == -1);
    t = open_context(true);
    SLIM_CHECK(slak_menu_release(&t, (slim_point){40, 300}, 0.175).outcome == SLAK_MENU_FADES);
    /* Out and back to where it began is still a drag. */
    t = open_context(true);
    slak_menu_pointer_moved(&t, middle(&t, 0, OPEN), 0.1);
    SLIM_CHECK(slak_menu_release(&t, (slim_point){99, 105}, 0.2).outcome == SLAK_MENU_FADES);
}

static void click_in_the_menu(void) {
    const int nothing[] = {REFUSED, LINE, SECTION, MORE};
    for (int i = 0; i < 4; i++) {
        slak_menu_track t = open_context(false);
        const slim_point p = middle(&t, 0, nothing[i]);
        SLIM_CHECK(slak_menu_press(&t, p, SLAK_MENU_PRESS_LEFT, 1).outcome == SLAK_MENU_STAYS);
        const slak_menu_result r = slak_menu_release(&t, p, 1.1);
        SLIM_CHECK(r.outcome == SLAK_MENU_STAYS && r.spent);
    }
    slak_menu_track t = open_context(false);
    slak_menu_press(&t, middle(&t, 0, DELETE), SLAK_MENU_PRESS_LEFT, 1);
    slak_menu_result r = slak_menu_release(&t, middle(&t, 0, DELETE), 1.1);
    SLIM_CHECK(r.outcome == SLAK_MENU_PICKS && r.entry == DELETE);
    /* In a submenu. */
    t = open_more();
    slak_menu_press(&t, middle(&t, 1, NOTES), SLAK_MENU_PRESS_LEFT, 2);
    r = slak_menu_release(&t, middle(&t, 1, NOTES), 2.1);
    SLIM_CHECK(r.outcome == SLAK_MENU_PICKS && r.item == &kMoreItems[NOTES]);
    SLIM_CHECK(r.entry == MORE && r.sub_entry == NOTES);
    /* A release with no press of the menu's is nothing. */
    t = open_context(false);
    SLIM_CHECK(slak_menu_release(&t, middle(&t, 0, DELETE), 1).outcome == SLAK_MENU_STAYS);
}

/* ---- R44: submenus --------------------------------------------------------- */

static void submenu_opens_after_its_delay(void) {
    slak_menu_track t = open_context(false);
    slak_menu_pointer_moved(&t, middle(&t, 0, MORE), 1);
    SLIM_CHECK(fabs(slak_menu_deadline(&t) - 1.2) < 1e-6);
    slak_menu_tick(&t, 1.19);
    SLIM_CHECK(t.submenu == -1);
    slak_menu_tick(&t, 1.21);
    SLIM_CHECK(t.submenu == MORE && t.level == 0 && t.highlighted[1] == -1);
    show_submenu(&t);
    /* On to the next parent: this one closes at once, the next after its own
     * delay; an ordinary item opens nothing. */
    slak_menu_pointer_moved(&t, middle(&t, 0, SHARE), 2);
    SLIM_CHECK(t.submenu == -1 && t.highlighted[0] == SHARE);
    slak_menu_tick(&t, 2.21);
    SLIM_CHECK(t.submenu == SHARE);
    show_submenu(&t);
    slak_menu_pointer_moved(&t, middle(&t, 0, DUPLICATE), 3);
    SLIM_CHECK(t.submenu == -1 && slak_menu_deadline(&t) == INFINITY);
    /* By the keys, after the same delay, which stay in the menu. */
    t = open_context(false);
    press_key(&t, DOWN, 1);
    press_command(&t, DOWN, 1);
    SLIM_CHECK(t.highlighted[0] == MORE && t.submenu == -1);
    slak_menu_tick(&t, 1.21);
    SLIM_CHECK(t.submenu == MORE && t.level == 0);
}

/* From More's middle toward Print, across Share and Duplicate. */
static void submenu_waits_for_a_pointer_heading_for_it(void) {
    slak_menu_track t = open_more();
    const slim_point from = middle(&t, 0, MORE), to = middle(&t, 1, PRINT);
    for (int i = 1; i <= 10; i++) {
        const float part = (float)i / 10;
        slak_menu_pointer_moved(&t, (slim_point){from.x + part * (to.x - from.x), from.y + part * (to.y - from.y)},
                                2 + 0.035 * i);
        SLIM_CHECK(t.submenu == MORE && t.highlighted[0] == MORE);
    }
    SLIM_CHECK(t.level == 1 && t.highlighted[1] == PRINT);
    SLIM_CHECK(slak_menu_deadline(&t) == INFINITY);
    /* Halfway there and at rest: it closes, and the item under the pointer is
     * highlighted. */
    t = open_more();
    slak_menu_pointer_moved(&t, (slim_point){239, 270}, 2);
    SLIM_CHECK(t.submenu == MORE && t.highlighted[0] == MORE);
    slak_menu_tick(&t, 2.39);
    SLIM_CHECK(t.submenu == MORE);
    slak_menu_tick(&t, 2.41);
    SLIM_CHECK(t.submenu == -1 && t.highlighted[0] == SHARE);
    /* Still moving when the wait ends. */
    t = open_more();
    slak_menu_pointer_moved(&t, (slim_point){239, 270}, 2);
    slak_menu_pointer_moved(&t, (slim_point){259, 283}, 2.41);
    SLIM_CHECK(t.submenu == -1 && t.highlighted[0] == DUPLICATE);
    /* A slow diagonal, a point at a time along each axis in turn. */
    t = open_more();
    slim_point p = from;
    for (int i = 0; i < 80; i++) {
        *(i % 2 ? &p.y : &p.x) += 1;
        slak_menu_pointer_moved(&t, p, 2 + 0.004 * i);
        SLIM_CHECK(t.submenu == MORE && t.highlighted[0] == MORE);
    }
}

static void submenu_closes_on_a_pointer_going_elsewhere(void) {
    slak_menu_track t = open_more();
    slak_menu_pointer_moved(&t, (slim_point){200, 270}, 2);
    SLIM_CHECK(t.submenu == -1 && t.highlighted[0] == SHARE);
    t = open_more();
    slak_menu_pointer_moved(&t, (slim_point){150, 294}, 2);
    SLIM_CHECK(t.submenu == -1 && t.highlighted[0] == DUPLICATE);
    /* Off the menus, away from the submenu. */
    t = open_more();
    slak_menu_pointer_moved(&t, (slim_point){40, 500}, 2);
    SLIM_CHECK(t.submenu == -1 && t.highlighted[0] == -1);
    /* From the submenu back over the menu. */
    t = open_more();
    slak_menu_pointer_moved(&t, middle(&t, 1, PRINT), 2);
    slak_menu_pointer_moved(&t, (slim_point){280, 315}, 2.1);
    SLIM_CHECK(t.submenu == -1 && t.highlighted[0] == DELETE);
    /* Back to its parent, it stays. */
    t = open_more();
    slak_menu_pointer_moved(&t, middle(&t, 1, MAIL), 2);
    slak_menu_pointer_moved(&t, middle(&t, 0, MORE), 2.1);
    SLIM_CHECK(t.submenu == MORE && t.highlighted[1] == -1 && t.level == 0);
}

/* ---- R45: keys ------------------------------------------------------------- */

static void arrows_walk_the_items(void) {
    slak_menu_track t = open_context(false);
    press_key(&t, UP, 1);
    SLIM_CHECK(t.highlighted[0] == DETAILS);
    press_key(&t, DOWN, 1);
    SLIM_CHECK(t.highlighted[0] == DETAILS);
    t = open_context(false);
    const int down[] = {OPEN, CHECKED, PICTURED, MORE, SHARE, DUPLICATE, DELETE, DETAILS, DETAILS};
    for (int i = 0; i < 9; i++) {
        press_key(&t, DOWN, 1);
        SLIM_CHECK(t.highlighted[0] == down[i]);
    }
    press_key(&t, HOME, 1);
    SLIM_CHECK(t.highlighted[0] == OPEN);
    press_key(&t, UP, 1);
    SLIM_CHECK(t.highlighted[0] == OPEN);
    press_key(&t, END, 1);
    SLIM_CHECK(t.highlighted[0] == DETAILS);
    press_key(&t, PAGE_UP, 1);
    SLIM_CHECK(t.highlighted[0] == OPEN);
    press_key(&t, PAGE_DOWN, 1);
    SLIM_CHECK(t.highlighted[0] == DETAILS);
    slak_menu_key_down(&t, &(slak_menu_key){.character = UP, .option = true}, 1);
    SLIM_CHECK(t.highlighted[0] == OPEN);
    slak_menu_key_down(&t, &(slak_menu_key){.character = DOWN, .option = true}, 1);
    SLIM_CHECK(t.highlighted[0] == DETAILS);
    press_command(&t, UP, 1);
    SLIM_CHECK(t.highlighted[0] == OPEN);
    press_command(&t, DOWN, 1);
    SLIM_CHECK(t.highlighted[0] == MORE);
    press_command(&t, DOWN, 1);
    SLIM_CHECK(t.highlighted[0] == DETAILS);
}

static void right_and_left_enter_and_leave_a_submenu(void) {
    slak_menu_track t = open_context(false);
    press_key(&t, HOME, 1);
    press_key(&t, RIGHT, 1);
    press_key(&t, LEFT, 1);
    SLIM_CHECK(t.submenu == -1 && t.highlighted[0] == OPEN);
    press_command(&t, DOWN, 1);
    /* Before the delay is over: it opens at once. */
    press_key(&t, RIGHT, 1.05);
    SLIM_CHECK(t.submenu == MORE && t.level == 1 && t.highlighted[1] == MAIL);
    show_submenu(&t);
    press_key(&t, DOWN, 1.1);
    press_key(&t, DOWN, 1.1);
    SLIM_CHECK(t.highlighted[1] == NOTES && t.highlighted[0] == MORE);
    press_key(&t, RIGHT, 1.1);
    SLIM_CHECK(t.level == 1 && t.highlighted[1] == NOTES);
    /* Left closes it, and it does not open again by itself. */
    press_key(&t, LEFT, 1.2);
    SLIM_CHECK(t.submenu == -1 && t.level == 0 && t.highlighted[0] == MORE);
    SLIM_CHECK(slak_menu_deadline(&t) == INFINITY);
    SLIM_CHECK(press_key(&t, 0x0D, 2).outcome == SLAK_MENU_STAYS);
    SLIM_CHECK(t.submenu == MORE && t.level == 1 && t.highlighted[1] == MAIL);
    slak_menu_result r = press_key(&t, 0x0D, 2);
    SLIM_CHECK(r.outcome == SLAK_MENU_PICKS && r.entry == MORE && r.sub_entry == MAIL);
    SLIM_CHECK(press_key(&t, 0x1B, 2).outcome == SLAK_MENU_FADES);
    /* One the pointer opened is entered. */
    t = open_more();
    press_key(&t, RIGHT, 2);
    SLIM_CHECK(t.submenu == MORE && t.submenu_shown && t.highlighted[1] == MAIL);
}

static void keys_pick_and_close(void) {
    const unsigned int picking[] = {0x0D, 0x03, ' '};
    for (int i = 0; i < 3; i++) {
        slak_menu_track t = open_context(false);
        SLIM_CHECK(press_key(&t, picking[i], 1).outcome == SLAK_MENU_FADES);
        press_key(&t, DOWN, 1);
        const slak_menu_result r = press_key(&t, picking[i], 1);
        SLIM_CHECK(r.outcome == SLAK_MENU_PICKS && r.item == &kContextItems[OPEN]);
    }
    slak_menu_track t = open_context(false);
    SLIM_CHECK(press_key(&t, 0x1B, 1).outcome == SLAK_MENU_FADES);
    SLIM_CHECK(press_command(&t, '.', 1).outcome == SLAK_MENU_FADES);
}

static void chords_pick_their_items(void) {
    slak_menu_track t = open_context(false);
    slak_menu_result r = press_command(&t, 'o', 1);
    SLIM_CHECK(r.outcome == SLAK_MENU_PICKS && r.entry == OPEN && t.highlighted[0] == OPEN);
    r = press_command(&t, 0x7F, 1);
    SLIM_CHECK(r.outcome == SLAK_MENU_PICKS && r.entry == DELETE);
    r = press_command(&t, 'p', 1);
    SLIM_CHECK(r.outcome == SLAK_MENU_PICKS && r.entry == MORE && r.sub_entry == PRINT);
    /* A disabled item's, the menu bar's, and one nothing has. */
    const unsigned int nothing[] = {'r', 'l', 'a', 'j'};
    for (int i = 0; i < 4; i++) {
        t = open_context(false);
        r = press_command(&t, nothing[i], 1);
        SLIM_CHECK(r.outcome == SLAK_MENU_STAYS && r.spent && t.highlighted[0] == -1);
    }
    const slak_menu_key all = {.character = 'd', .command = true, .shift = true, .option = true, .control = true};
    SLIM_CHECK(slak_menu_is_chord("⌃⌥⇧⌘D", &all));
    SLIM_CHECK(!slak_menu_is_chord("⌘D", &all));
    SLIM_CHECK(!slak_menu_is_chord("⌘", &all));
    SLIM_CHECK(!slak_menu_is_chord(NULL, &all));
    SLIM_CHECK(!slak_menu_is_chord("D", &(slak_menu_key){.character = 'd'}));
}

static void type_select_takes_the_nearest(void) {
    const struct {
        const char *search;
        int takes;
    } cases[] = {{"d", DUPLICATE}, {"e", MORE},        {"de", DELETE},   {"DET", DETAILS}, {"z", SHARE},
                 {"r", SHARE},     {"s", SHARE},       {"m", MORE},      {"\t", CHECKED},  {"\x19", CHECKED}};
    for (size_t i = 0; i < sizeof cases / sizeof cases[0]; i++) {
        SLIM_CHECK_MSG(slak_menu_type_select(&kContext, cases[i].search) == cases[i].takes, cases[i].search);
    }
}

static void type_select_lapses(void) {
    slak_menu_track t = open_context(false);
    press_text(&t, "d", 1);
    SLIM_CHECK(t.highlighted[0] == DUPLICATE);
    press_text(&t, "e", 1.99);
    SLIM_CHECK(t.highlighted[0] == DELETE);
    press_text(&t, "t", 2.9);
    SLIM_CHECK(t.highlighted[0] == DETAILS);
    /* The same letter again stays where it is. */
    press_text(&t, "d", 5);
    press_text(&t, "d", 7);
    SLIM_CHECK(t.highlighted[0] == DUPLICATE);
    press_text(&t, "e", 8.04);
    /* A parent a search lands on does not open by itself. */
    SLIM_CHECK(t.highlighted[0] == MORE && isinf(slak_menu_deadline(&t)));
    /* A function key's own character is not text. */
    press_text(&t, "\xEF\x9C\x84", 12);
    SLIM_CHECK(t.highlighted[0] == MORE);
    /* In the submenu the keys act in, passing over what is disabled. */
    press_key(&t, RIGHT, 13);
    press_text(&t, "l", 13);
    SLIM_CHECK(t.highlighted[1] == MAIL);
}

/* ---- R46: how a menu leaves ------------------------------------------------ */

static void pick_blinks_then_fades(void) {
    slak_menu_leaving l = slak_menu_leave(SLAK_MENU_PICKS, 0);
    SLIM_CHECK(!l.lit && l.opacity == 1 && !l.gone);
    l = slak_menu_leave(SLAK_MENU_PICKS, 0.1);
    SLIM_CHECK(l.lit && l.opacity == 1 && !l.gone);
    /* Half way, a native menu's windows are at 0.22. */
    l = slak_menu_leave(SLAK_MENU_PICKS, 0.23);
    SLIM_CHECK(l.lit && fabsf(l.opacity - 0.22f) < 0.01f && !l.gone);
    l = slak_menu_leave(SLAK_MENU_PICKS, 0.36);
    SLIM_CHECK(l.opacity == 0 && l.gone);
    l = slak_menu_leave(SLAK_MENU_FADES, 0.1);
    SLIM_CHECK(l.lit && fabsf(l.opacity - 0.22f) < 0.01f && !l.gone);
    SLIM_CHECK(slak_menu_leave(SLAK_MENU_FADES, 0.21).gone);
    SLIM_CHECK(slak_menu_leave(SLAK_MENU_VANISHES, 0).gone);
}

/* ---- R47: what closes one -------------------------------------------------- */

static void what_happens_outside_closes_it(void) {
    const slim_point outside = {500, 600};
    slak_menu_track t = open_context(false);
    slak_menu_result r = slak_menu_press(&t, outside, SLAK_MENU_PRESS_LEFT, 1);
    SLIM_CHECK(r.outcome == SLAK_MENU_FADES && r.spent);
    r = slak_menu_press(&t, outside, SLAK_MENU_PRESS_RIGHT, 1);
    SLIM_CHECK(r.outcome == SLAK_MENU_VANISHES && !r.spent);
    r = slak_menu_press(&t, outside, SLAK_MENU_PRESS_CLOSE_BUTTON, 1);
    SLIM_CHECK(r.outcome == SLAK_MENU_VANISHES && !r.spent);
    r = slak_menu_wheel(&t, outside, -3, false, 1);
    SLIM_CHECK(r.outcome == SLAK_MENU_STAYS && r.spent);
    SLIM_CHECK(slak_menu_ended(SLAK_MENU_APP_LEAVES).outcome == SLAK_MENU_FADES);
    SLIM_CHECK(slak_menu_ended(SLAK_MENU_WINDOW_CLOSES).outcome == SLAK_MENU_VANISHES);
}

/* ---- R48: too tall --------------------------------------------------------- */

/* The menu of 80 opened by a press at 430,136, its lower end cut. */
static slak_menu_track open_tall(void) {
    fill_extents();
    const slim_point p = {430, 136};
    const slak_menu_place at = slak_menu_place_context(p, 76, kTallHeight, 5, kScreen);
    return slak_menu_opened(slak_menu_view_make(&kTall, gTallExtents, kTallHeight, at), p, false, 0.5, 0);
}

static void resting_on_an_arrow_grows_then_scrolls(void) {
    slak_menu_track t = open_tall();
    slak_menu_view *v = &t.views[0];
    SLIM_CHECK(!slak_menu_more_above(v) && slak_menu_more_below(v));
    slak_menu_pointer_moved(&t, (slim_point){440, 727}, 1);
    SLIM_CHECK(t.highlighted[0] == -1);
    SLIM_CHECK(fabs(slak_menu_deadline(&t) - 1.075) < 1e-6);
    slak_menu_tick(&t, slak_menu_deadline(&t));
    SLIM_CHECK(is_rect(v->frame, 431, 106, 76, 626) && v->scroll == 0);
    for (int i = 0; i < 5; i++) {
        slak_menu_tick(&t, slak_menu_deadline(&t));
    }
    SLIM_CHECK(is_rect(v->frame, 431, 6, 76, 726) && v->scroll == 0);
    slak_menu_tick(&t, slak_menu_deadline(&t));
    SLIM_CHECK(v->frame.y == 6 && v->scroll == 9 && slak_menu_more_above(v));
    slak_menu_tick(&t, slak_menu_deadline(&t));
    SLIM_CHECK(v->scroll == 33 && t.highlighted[0] == -1);
    /* Off the arrow it stops; on the upper one it goes back, to the start,
     * where the arrow gives way to the first item. The next step was due at
     * 1.675. */
    slak_menu_pointer_moved(&t, (slim_point){440, 300}, 1.65);
    SLIM_CHECK(slak_menu_deadline(&t) == INFINITY && t.highlighted[0] >= 0);
    slak_menu_pointer_moved(&t, (slim_point){440, 15}, 1.65);
    slak_menu_tick(&t, slak_menu_deadline(&t));
    SLIM_CHECK(v->scroll == 9);
    slak_menu_tick(&t, slak_menu_deadline(&t));
    SLIM_CHECK(v->scroll == 0 && t.highlighted[0] == 0 && slak_menu_deadline(&t) == INFINITY);
}

static void wheel_moves_whole_items(void) {
    slak_menu_track t = open_tall();
    slak_menu_view *v = &t.views[0];
    const slim_point p = {440, 300};
    slak_menu_wheel(&t, p, -1, false, 1);
    SLIM_CHECK(v->scroll == 9);
    slak_menu_wheel(&t, p, -3, false, 1);
    SLIM_CHECK(v->scroll == 81);
    /* The item under the pointer is highlighted as it passes: 170 down the
     * panel, 251 down the whole. */
    SLIM_CHECK(t.highlighted[0] == 10);
    slak_menu_wheel(&t, p, 0.1f, false, 1);
    SLIM_CHECK(v->scroll == 57 && t.highlighted[0] == 9);
    slak_menu_wheel(&t, p, -6, true, 1);
    SLIM_CHECK(v->scroll == 57);
    slak_menu_wheel(&t, p, -6, true, 1);
    SLIM_CHECK(v->scroll == 81);
    slak_menu_wheel(&t, p, -36, true, 1);
    SLIM_CHECK(v->scroll == 153);
    slak_menu_wheel(&t, p, 500, true, 1);
    SLIM_CHECK(v->scroll == 0 && v->frame.y == 130);
}

static void keys_scroll_a_tall_menu(void) {
    slak_menu_track t = open_tall();
    slak_menu_view *v = &t.views[0];
    v->frame = (slim_rect){431, 6, 76, 726};
    v->grow_top = 6;
    press_key(&t, END, 1);
    SLIM_CHECK(v->scroll == 1204 && t.highlighted[0] == 79 && !slak_menu_more_below(v));
    press_key(&t, HOME, 1);
    SLIM_CHECK(v->scroll == 0 && t.highlighted[0] == 0);
    press_key(&t, PAGE_DOWN, 1);
    SLIM_CHECK(v->scroll == 681 && t.highlighted[0] == 56);
    press_key(&t, PAGE_DOWN, 1);
    SLIM_CHECK(v->scroll == 1204 && t.highlighted[0] == 79);
    press_key(&t, PAGE_UP, 1);
    SLIM_CHECK(v->scroll == 537 && t.highlighted[0] == 23);
    /* The arrow keys keep their item clear of the arrows. */
    press_key(&t, UP, 1);
    SLIM_CHECK(v->scroll == 513 && t.highlighted[0] == 22);
    press_key(&t, HOME, 1);
    for (int i = 0; i < 40; i++) {
        press_key(&t, DOWN, 1);
        const slim_rect r = slak_menu_entry_frame(v, t.highlighted[0]);
        SLIM_CHECK(r.y >= v->frame.y && r.y + r.h <= v->frame.y + v->frame.h - SLAK_MENU_ARROW + 0.01f);
    }
    SLIM_CHECK(t.highlighted[0] == 40);
}

const slim_test_case slak_menu_tests[] = {
    {"slak menu: R48, a context menu goes beside the pointer", context_goes_beside_the_pointer},
    {"slak menu: R48, one too tall is cut at the bottom of the screen", tall_context_is_cut_at_the_bottom},
    {"slak menu: R43, from the keyboard it goes under the row", keyboard_context_goes_under_the_row},
    {"slak menu: R48, a submenu goes beside its parent", submenu_goes_beside_its_parent},
    {"slak menu: a popup's menu drops below its button", popup_drops_below_its_button},
    {"slak menu: R43, the highlight follows the pointer", highlight_follows_the_pointer},
    {"slak menu: R42, the opening press let go in place", opening_press_let_go_in_place},
    {"slak menu: R42, the opening press dragged", opening_press_dragged},
    {"slak menu: R42, a click in the menu", click_in_the_menu},
    {"slak menu: R44, a submenu opens after its delay", submenu_opens_after_its_delay},
    {"slak menu: R44, a submenu waits for a pointer heading for it", submenu_waits_for_a_pointer_heading_for_it},
    {"slak menu: R44, a submenu closes on a pointer going elsewhere", submenu_closes_on_a_pointer_going_elsewhere},
    {"slak menu: R45, the arrows walk the items", arrows_walk_the_items},
    {"slak menu: R45, Right and Left enter and leave a submenu", right_and_left_enter_and_leave_a_submenu},
    {"slak menu: R45, keys pick and close", keys_pick_and_close},
    {"slak menu: R45, a chord picks its item", chords_pick_their_items},
    {"slak menu: R45, type-select takes the nearest item", type_select_takes_the_nearest},
    {"slak menu: R45, a search lapses after a second", type_select_lapses},
    {"slak menu: R46, a pick blinks, then fades", pick_blinks_then_fades},
    {"slak menu: R47, what happens outside closes it", what_happens_outside_closes_it},
    {"slak menu: R48, resting on an arrow grows the menu, then scrolls it", resting_on_an_arrow_grows_then_scrolls},
    {"slak menu: R48, the wheel moves whole items", wheel_moves_whole_items},
    {"slak menu: R48, keys scroll a tall menu", keys_scroll_a_tall_menu},
    {NULL, NULL},
};
