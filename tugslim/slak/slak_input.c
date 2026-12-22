/*
 * slak_input.c — the pointer and key rules of a slak surface, with no window.
 */
#include "slak_input.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

int slak_hit_index(const slim_rect *rects, int count, slim_point p) {
    for (int i = count - 1; i >= 0; i--) {
        const slim_rect *r = &rects[i];
        if (p.x >= r->x && p.x < r->x + r->w && p.y >= r->y && p.y < r->y + r->h) {
            return i;
        }
    }
    return -1;
}

slim_pointer slak_pointer_state(int index, int hovered, int pressed) {
    if (index < 0) {
        return SLIM_POINTER_REST;
    }
    if (pressed >= 0) {
        return pressed == index && hovered == index ? SLIM_POINTER_ACTIVE : SLIM_POINTER_REST;
    }
    return hovered == index ? SLIM_POINTER_HOVER : SLIM_POINTER_REST;
}

int slak_release_target(int hovered, int pressed) {
    return pressed >= 0 && hovered == pressed ? pressed : -1;
}

slak_press slak_press_none(void) {
    return (slak_press){.target = -1, .over = false, .click_count = 0, .down = false};
}

slak_press slak_press_begin(int target, int click_count) {
    return (slak_press){.target = target, .over = target >= 0, .click_count = click_count, .down = true};
}

void slak_press_move(slak_press *press, int hovered) {
    if (press->down) {
        press->over = press->target >= 0 && hovered == press->target;
    }
}

int slak_press_release(slak_press *press, int hovered) {
    if (!press->down) {
        return -1;
    }
    int target = slak_release_target(hovered, press->target);
    int count = press->click_count;
    *press = slak_press_none();
    /* The count stays with the press that ended, for what reads it after. */
    press->click_count = count;
    return target;
}

void slak_press_cancel(slak_press *press) {
    *press = slak_press_none();
}

int slak_press_target(const slak_press *press) {
    return press->down ? press->target : -1;
}

slak_tracking slak_press_tracking(const slak_press *press, bool on_list) {
    if (!press->down || press->target < 0) {
        return SLAK_TRACK_NONE;
    }
    if (on_list) {
        return SLAK_TRACK_LIST;
    }
    return press->over ? SLAK_TRACK_OVER : SLAK_TRACK_OFF;
}

slak_discard slak_press_discard(slak_tracking was, slak_tracking now) {
    if (was == SLAK_TRACK_OVER && now != SLAK_TRACK_OVER) {
        return SLAK_DISCARD_ALL;
    }
    if (was == SLAK_TRACK_LIST && now == SLAK_TRACK_NONE) {
        return SLAK_DISCARD_SCROLLS;
    }
    return SLAK_DISCARD_NOTHING;
}

slak_lit slak_lit_from(slak_lit_facts facts) {
    bool keyboard = facts.window_key && facts.first_responder;
    return (slak_lit){
        .keyboard = keyboard,
        .pointer = facts.shown && facts.app_active,
        .emphasized = keyboard,
    };
}

bool slak_lit_facts_equal(slak_lit_facts a, slak_lit_facts b) {
    return a.shown == b.shown && a.app_active == b.app_active && a.window_key == b.window_key &&
           a.first_responder == b.first_responder;
}

int slak_focus_step(int current, int count, bool backward) {
    if (count <= 0) {
        return -1;
    }
    if (current < 0 || current >= count) {
        return backward ? count - 1 : 0;
    }
    int next = backward ? current - 1 : current + 1;
    return next >= 0 && next < count ? next : -1;
}

int slak_cursor_move(int cursor, int count, slak_move move) {
    if (count <= 0) {
        return -1;
    }
    switch (move) {
    case SLAK_MOVE_HOME:
        return 0;
    case SLAK_MOVE_END:
        return count - 1;
    case SLAK_MOVE_UP:
        if (cursor < 0 || cursor >= count) {
            return count - 1;
        }
        return cursor > 0 ? cursor - 1 : 0;
    case SLAK_MOVE_DOWN:
        if (cursor < 0 || cursor >= count) {
            return 0;
        }
        return cursor < count - 1 ? cursor + 1 : count - 1;
    }
    return cursor;
}

int slak_focus_step_among(int current, const bool *reachable, int count, bool backward) {
    if (count <= 0) {
        return -1;
    }
    int step = backward ? -1 : 1;
    int i = current < 0 || current >= count ? (backward ? count - 1 : 0) : current + step;
    for (; i >= 0 && i < count; i += step) {
        if (reachable[i]) {
            return i;
        }
    }
    return -1;
}

bool slak_stop_reachable(slak_stop_kind kind, bool full_keyboard_access) {
    return kind != SLAK_STOP_CONTROL || full_keyboard_access;
}

bool slak_click_takes_keyboard(slak_stop_kind kind) {
    return kind != SLAK_STOP_CONTROL;
}

bool slak_arrived_by_keyboard(bool selecting, bool current_event_is_key_down) {
    return selecting && current_event_is_key_down;
}

static const struct {
    const char *selector;
    slak_command command;
} kCommands[] = {
    {"insertTab:", SLAK_COMMAND_NEXT_STOP},
    {"insertBacktab:", SLAK_COMMAND_PREVIOUS_STOP},
    {"moveUp:", SLAK_COMMAND_UP},
    {"moveDown:", SLAK_COMMAND_DOWN},
    {"moveLeft:", SLAK_COMMAND_LEFT},
    {"moveRight:", SLAK_COMMAND_RIGHT},
    {"moveToBeginningOfParagraph:", SLAK_COMMAND_FIRST_ROW},
    {"moveToEndOfParagraph:", SLAK_COMMAND_LAST_ROW},
    {"scrollToBeginningOfDocument:", SLAK_COMMAND_SCROLL_TOP},
    {"scrollToEndOfDocument:", SLAK_COMMAND_SCROLL_BOTTOM},
    {"scrollPageUp:", SLAK_COMMAND_PAGE_UP},
    {"pageUp:", SLAK_COMMAND_PAGE_UP},
    {"scrollPageDown:", SLAK_COMMAND_PAGE_DOWN},
    {"pageDown:", SLAK_COMMAND_PAGE_DOWN},
    {"performClick:", SLAK_COMMAND_ACTIVATE},
};

slak_command slak_command_named(const char *selector) {
    if (!selector) {
        return SLAK_COMMAND_NONE;
    }
    for (size_t i = 0; i < sizeof kCommands / sizeof kCommands[0]; i++) {
        if (strcmp(selector, kCommands[i].selector) == 0) {
            return kCommands[i].command;
        }
    }
    return SLAK_COMMAND_NONE;
}

slak_command slak_command_typed(const char *text) {
    if (!text) {
        return SLAK_COMMAND_NONE;
    }
    if (strcmp(text, "\x19") == 0) {
        return SLAK_COMMAND_PREVIOUS_STOP;
    }
    return SLAK_COMMAND_NONE;
}

slak_command slak_list_key(unsigned int character, bool option) {
    switch (character) {
    case 0xF700: /* NSUpArrowFunctionKey */
        return option ? SLAK_COMMAND_FIRST_ROW : SLAK_COMMAND_UP;
    case 0xF701: /* NSDownArrowFunctionKey */
        return option ? SLAK_COMMAND_LAST_ROW : SLAK_COMMAND_DOWN;
    case 0xF729: /* NSHomeFunctionKey */
        return SLAK_COMMAND_SCROLL_TOP;
    case 0xF72B: /* NSEndFunctionKey */
        return SLAK_COMMAND_SCROLL_BOTTOM;
    case 0xF72C: /* NSPageUpFunctionKey */
        return SLAK_COMMAND_PAGE_UP;
    case 0xF72D: /* NSPageDownFunctionKey */
        return SLAK_COMMAND_PAGE_DOWN;
    default:
        return SLAK_COMMAND_NONE;
    }
}

bool slak_list_passes_key(unsigned int character) {
    return character == 0xF702 || character == 0xF703; /* NSLeft/RightArrowFunctionKey */
}

slak_command slak_control_key(unsigned int character) {
    switch (character) {
    case 0xF702: /* NSLeftArrowFunctionKey */
        return SLAK_COMMAND_LEFT;
    case 0xF703: /* NSRightArrowFunctionKey */
        return SLAK_COMMAND_RIGHT;
    default:
        return SLAK_COMMAND_NONE;
    }
}

int slak_list_command(int cursor, int count, slak_command command) {
    switch (command) {
    case SLAK_COMMAND_UP:
        return slak_cursor_move(cursor, count, SLAK_MOVE_UP);
    case SLAK_COMMAND_DOWN:
        return slak_cursor_move(cursor, count, SLAK_MOVE_DOWN);
    case SLAK_COMMAND_FIRST_ROW:
        return slak_cursor_move(cursor, count, SLAK_MOVE_HOME);
    case SLAK_COMMAND_LAST_ROW:
        return slak_cursor_move(cursor, count, SLAK_MOVE_END);
    default:
        return cursor;
    }
}

int slak_segment_mark(int mark, int count, slak_command command) {
    if (count <= 0) {
        return -1;
    }
    int next = mark < 0 || mark >= count ? 0 : mark;
    if (command == SLAK_COMMAND_LEFT) {
        next = (next + count - 1) % count;
    } else if (command == SLAK_COMMAND_RIGHT) {
        next = (next + 1) % count;
    }
    return next;
}

int slak_segment_mark_selected(int mark, int selected, int count) {
    if (count <= 0) {
        return -1;
    }
    if (selected >= 0 && selected < count) {
        return selected;
    }
    return mark >= 0 && mark < count ? mark : 0;
}

int slak_list_row_at(float y, float row_height, int count) {
    if (count <= 0) {
        return -1;
    }
    if (row_height <= 0) {
        return 0;
    }
    int row = (int)floorf(y / row_height);
    return row < 0 ? 0 : row >= count ? count - 1 : row;
}

void slak_press_retarget(slak_press *press, int target) {
    if (press->down) {
        press->target = target;
        press->over = target >= 0;
    }
}

double slak_list_next_tick(double last, double now) {
    double next = last + SLAK_LIST_TICK;
    return next < now - SLAK_LIST_TICK ? now + SLAK_LIST_TICK : next;
}

bool slak_segment_press_follows_pointer(int os_major) {
    return os_major >= 26;
}

int slak_segment_press_over(int pressed, int under, bool follows) {
    if (follows || under == pressed) {
        return under;
    }
    return -1;
}

bool slak_switch_released_off(float x, float mid) {
    return x >= mid;
}

bool slak_type_select_extends(bool searching, double last, double now) {
    return searching && now - last < SLAK_TYPE_SELECT_TIMEOUT;
}

void slak_type_select_range(bool extending, int selected, int stop, int count, int *from, int *to) {
    bool in = count > 0 && selected >= 0 && selected < count;
    if (extending) {
        *from = in ? selected : stop;
        *to = stop;
        return;
    }
    *from = in ? (selected + 1) % count : 0;
    *to = in ? selected : 0;
}

int slak_type_select_next(int from, int to, int count, bool (*try_row)(int row, void *ctx), void *ctx) {
    if (count <= 0 || from < 0 || from >= count) {
        return -1;
    }
    int row = from;
    do {
        if (try_row(row, ctx)) {
            return row;
        }
        row = (row + 1) % count;
    } while (row != to);
    return -1;
}

static bool same_rect(slim_rect a, slim_rect b) {
    return fabsf(a.x - b.x) < 0.5f && fabsf(a.y - b.y) < 0.5f && fabsf(a.w - b.w) < 0.5f &&
           fabsf(a.h - b.h) < 0.5f;
}

float slak_box_radius(const slim_display_list *list, slim_rect box) {
    for (size_t i = 0; i < list->count; i++) {
        const slim_element *e = &list->elements[i];
        if (e->kind == SLIM_EL_QUAD && same_rect(e->quad.rect, box)) {
            return e->quad.radii.tl;
        }
    }
    return SLAK_FOCUS_RING_RADIUS;
}

slim_rect slak_focus_ring_rect(slim_rect box) {
    float out = SLAK_FOCUS_RING_OFFSET + SLAK_FOCUS_RING_WIDTH;
    return (slim_rect){box.x - out, box.y - out, box.w + 2 * out, box.h + 2 * out};
}

bool slak_focus_ring_draw(slim_display_list *dl, slim_id id, float w, float h, float radius,
                          slim_color color) {
    /* The outline's inner edge curves at the box's radius grown by the
     * offset, and its outer edge, which is this quad's, by the width too. A
     * square box keeps a square ring, as an outline around one does. */
    float outer = radius > 0 ? radius + SLAK_FOCUS_RING_OFFSET + SLAK_FOCUS_RING_WIDTH : 0;
    slim_quad ring = {.rect = {0, 0, w, h},
                      .radii = slim_radius(outer),
                      .border_width = SLAK_FOCUS_RING_WIDTH,
                      .border = color};
    return slim_dl_quad(dl, id, &ring);
}

slim_rect slak_focus_caret_rect(slim_rect row) {
    return (slim_rect){row.x, row.y, SLAK_FOCUS_CARET_WIDTH, row.h};
}

int slak_row_index_after(slak_row_change change, int a, int b, int index) {
    if (index < 0) {
        return index;
    }
    switch (change) {
    case SLAK_ROW_INSERT:
        return index >= a ? index + 1 : index;
    case SLAK_ROW_REMOVE:
        return index == a ? -1 : index > a ? index - 1 : index;
    case SLAK_ROW_MOVE:
        if (index == a) {
            return b;
        }
        if (a < b && index > a && index <= b) {
            return index - 1;
        }
        if (b < a && index >= b && index < a) {
            return index + 1;
        }
        return index;
    }
    return index;
}

void slak_row_keys_init(slak_row_keys *rk, int count) {
    count = count < 0 ? 0 : count;
    rk->keys = count > 0 ? malloc(sizeof *rk->keys * (size_t)count) : NULL;
    rk->capacity = rk->keys ? count : 0;
    rk->count = rk->capacity;
    for (int i = 0; i < rk->count; i++) {
        rk->keys[i] = (uint32_t)i;
    }
    rk->next = (uint32_t)rk->count;
}

void slak_row_keys_free(slak_row_keys *rk) {
    free(rk->keys);
    *rk = (slak_row_keys){0};
}

bool slak_row_keys_reset(slak_row_keys *rk, int count) {
    count = count < 0 ? 0 : count;
    if (count > rk->capacity) {
        uint32_t *keys = realloc(rk->keys, sizeof *keys * (size_t)count);
        if (!keys) {
            return false;
        }
        rk->keys = keys;
        rk->capacity = count;
    }
    for (int i = 0; i < count; i++) {
        rk->keys[i] = rk->next++;
    }
    rk->count = count;
    return true;
}

uint32_t slak_row_keys_key(const slak_row_keys *rk, int row) {
    return rk->keys[row];
}

uint32_t slak_row_keys_insert(slak_row_keys *rk, int row) {
    if (row < 0 || row > rk->count || rk->next == UINT32_MAX) {
        return UINT32_MAX;
    }
    if (rk->count == rk->capacity) {
        int capacity = rk->capacity > 0 ? rk->capacity * 2 : 8;
        uint32_t *keys = realloc(rk->keys, sizeof *keys * (size_t)capacity);
        if (!keys) {
            return UINT32_MAX;
        }
        rk->keys = keys;
        rk->capacity = capacity;
    }
    memmove(&rk->keys[row + 1], &rk->keys[row], sizeof *rk->keys * (size_t)(rk->count - row));
    uint32_t key = rk->next++;
    rk->keys[row] = key;
    rk->count += 1;
    return key;
}

bool slak_row_keys_remove(slak_row_keys *rk, int row) {
    if (row < 0 || row >= rk->count) {
        return false;
    }
    memmove(&rk->keys[row], &rk->keys[row + 1], sizeof *rk->keys * (size_t)(rk->count - row - 1));
    rk->count -= 1;
    return true;
}

bool slak_row_keys_move(slak_row_keys *rk, int from, int to) {
    if (from < 0 || from >= rk->count || to < 0 || to >= rk->count) {
        return false;
    }
    uint32_t key = rk->keys[from];
    if (from < to) {
        memmove(&rk->keys[from], &rk->keys[from + 1], sizeof *rk->keys * (size_t)(to - from));
    } else if (to < from) {
        memmove(&rk->keys[to + 1], &rk->keys[to], sizeof *rk->keys * (size_t)(from - to));
    }
    rk->keys[to] = key;
    return true;
}

void slak_row_heights_free(slak_row_heights *rh) {
    free(rh->heights);
    free(rh->tops);
    *rh = (slak_row_heights){0};
}

static bool row_heights_reserve(slak_row_heights *rh, int count) {
    if (count <= rh->capacity) {
        return true;
    }
    int capacity = rh->capacity > 0 ? rh->capacity * 2 : 8;
    capacity = capacity < count ? count : capacity;
    float *heights = realloc(rh->heights, sizeof *heights * (size_t)capacity);
    if (!heights) {
        return false;
    }
    rh->heights = heights;
    double *tops = realloc(rh->tops, sizeof *tops * (size_t)(capacity + 1));
    if (!tops) {
        return false;
    }
    rh->tops = tops;
    rh->capacity = capacity;
    return true;
}

/* Every row from `row` on starts somewhere new. */
static void row_heights_stale_from(slak_row_heights *rh, int row) {
    if (rh->valid > row) {
        rh->valid = row;
    }
}

bool slak_row_heights_reset(slak_row_heights *rh, int count) {
    count = count < 0 ? 0 : count;
    if (!row_heights_reserve(rh, count)) {
        return false;
    }
    for (int i = 0; i < count; i++) {
        rh->heights[i] = -1;
    }
    rh->count = count;
    rh->valid = -1;
    return true;
}

bool slak_row_heights_set(slak_row_heights *rh, int row, float height) {
    if (row < 0 || row >= rh->count) {
        return false;
    }
    rh->heights[row] = height;
    row_heights_stale_from(rh, row);
    return true;
}

bool slak_row_heights_insert(slak_row_heights *rh, int row, float height) {
    if (row < 0 || row > rh->count || !row_heights_reserve(rh, rh->count + 1)) {
        return false;
    }
    memmove(&rh->heights[row + 1], &rh->heights[row], sizeof *rh->heights * (size_t)(rh->count - row));
    rh->heights[row] = height;
    rh->count += 1;
    row_heights_stale_from(rh, row);
    return true;
}

bool slak_row_heights_remove(slak_row_heights *rh, int row) {
    if (row < 0 || row >= rh->count) {
        return false;
    }
    memmove(&rh->heights[row], &rh->heights[row + 1], sizeof *rh->heights * (size_t)(rh->count - row - 1));
    rh->count -= 1;
    row_heights_stale_from(rh, row);
    return true;
}

bool slak_row_heights_move(slak_row_heights *rh, int from, int to) {
    if (from < 0 || from >= rh->count || to < 0 || to >= rh->count) {
        return false;
    }
    float height = rh->heights[from];
    if (from < to) {
        memmove(&rh->heights[from], &rh->heights[from + 1], sizeof *rh->heights * (size_t)(to - from));
    } else if (to < from) {
        memmove(&rh->heights[to + 1], &rh->heights[to], sizeof *rh->heights * (size_t)(from - to));
    }
    rh->heights[to] = height;
    row_heights_stale_from(rh, from < to ? from : to);
    return true;
}

void slak_row_heights_set_fallback(slak_row_heights *rh, float height) {
    if (rh->fallback != height) {
        rh->fallback = height;
        rh->valid = -1;
    }
}

float slak_row_heights_height(const slak_row_heights *rh, int row) {
    float h = row >= 0 && row < rh->count ? rh->heights[row] : -1;
    return h < 0 ? rh->fallback : h;
}

double slak_row_heights_top(slak_row_heights *rh, int row) {
    row = row < 0 ? 0 : row > rh->count ? rh->count : row;
    if (!rh->tops) {
        return 0;
    }
    if (rh->valid < 0) {
        rh->tops[0] = 0;
        rh->valid = 0;
    }
    for (int i = rh->valid; i < row; i++) {
        rh->tops[i + 1] = rh->tops[i] + slak_row_heights_height(rh, i);
    }
    if (row > rh->valid) {
        rh->valid = row;
    }
    return rh->tops[row];
}

int slak_row_heights_row_at(slak_row_heights *rh, double y) {
    if (rh->count <= 0) {
        return -1;
    }
    /* The last row whose top is at or above `y`. */
    int lo = 0, hi = rh->count - 1;
    slak_row_heights_top(rh, rh->count);
    while (lo < hi) {
        int mid = lo + (hi - lo + 1) / 2;
        if (rh->tops[mid] <= y) {
            lo = mid;
        } else {
            hi = mid - 1;
        }
    }
    return lo;
}
