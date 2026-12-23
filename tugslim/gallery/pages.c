/*
 * pages.c — the gallery's pages.
 *
 * `pipelines` exercises each of the renderer's three pipelines once: a quad
 * with a gradient and a border, a card casting a shadow, and a line of text.
 * Every other page is one primitive across its states, a row per axis, each
 * state drawn under an id named for it (`push-button/outlined/hover`), so the
 * oracle and the tests find a state by name rather than by position.
 *
 * Each state is also recorded, when the caller asks, under the same name with
 * the box its draw returned and a JSON spec of the web component's props:
 * the pixel oracle renders the web side from that record, so the two sides
 * cannot disagree about which states exist or where they stand.
 */
#include "pages.h"

#include <math.h>
#include <stdarg.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "slim_components.h"
#include "slim_icons.h"

static const float kMargin = 24;
static const float kGap = 16;

/* ---- the states a page records -------------------------------------------- */

void slim_page_states_free(slim_page_states *states) {
    free(states->items);
    states->items = NULL;
    states->count = states->capacity = 0;
}

/* Records the state named by `fmt` at `rect` with `spec`; nothing when `states` is NULL. */
static void mark(slim_page_states *states, slim_rect rect, const char *spec, const char *fmt, ...)
    __attribute__((format(printf, 4, 5)));

static void mark(slim_page_states *states, slim_rect rect, const char *spec, const char *fmt, ...) {
    if (!states) {
        return;
    }
    if (states->count == states->capacity) {
        size_t capacity = states->capacity ? states->capacity * 2 : 32;
        slim_page_state *items = realloc(states->items, capacity * sizeof(*items));
        if (!items) {
            return;
        }
        states->items = items;
        states->capacity = capacity;
    }
    slim_page_state *s = &states->items[states->count++];
    va_list args;
    va_start(args, fmt);
    vsnprintf(s->name, sizeof(s->name), fmt, args);
    va_end(args);
    s->rect = rect;
    snprintf(s->spec, sizeof(s->spec), "%s", spec);
}

/* `text` as a JSON string, or `null`, into `out`. */
static const char *json_text(char *out, size_t n, const char *text) {
    if (!text) {
        snprintf(out, n, "null");
        return out;
    }
    size_t at = 0;
    out[at++] = '"';
    for (const char *c = text; *c && at + 3 < n; c++) {
        if (*c == '"' || *c == '\\' || *c == '\n' || *c == '\t') {
            out[at++] = '\\';
        }
        out[at++] = *c == '\n' ? 'n' : *c == '\t' ? 't' : *c;
    }
    out[at++] = '"';
    out[at] = 0;
    return out;
}

static const char *json_bool(bool b) {
    return b ? "true" : "false";
}

static const char *pointer_name(slim_pointer p) {
    return p == SLIM_POINTER_HOVER ? "hover" : p == SLIM_POINTER_ACTIVE ? "active" : "rest";
}

static const char *spec_push_button(char *out, size_t n, const slim_push_button *b) {
    char label[64], icon[40];
    snprintf(out, n,
             "{\"c\":\"push-button\",\"label\":%s,\"icon\":%s,\"stroke\":%g,\"emphasis\":\"%s\","
             "\"role\":\"%s\",\"size\":\"%s\",\"pointer\":\"%s\",\"disabled\":%s,\"toggle\":%s,"
             "\"on\":%s,\"plain\":%s}",
             json_text(label, sizeof(label), b->label), json_text(icon, sizeof(icon), b->icon),
             (double)(b->icon_stroke > 0 ? b->icon_stroke : SLIM_ICON_STROKE),
             slim_emphasis_name(b->emphasis), slim_role_name(b->role), slim_size_name(b->size),
             pointer_name(b->pointer), json_bool(b->disabled), json_bool(b->toggle),
             json_bool(b->on), json_bool(b->plain_case));
    return out;
}

static const char *spec_popup_button(char *out, size_t n, const slim_popup_button *b) {
    char label[64], text[64];
    int at = snprintf(out, n, "{\"c\":\"popup-button\",\"label\":%s,\"size\":\"%s\",\"pointer\":\"%s\",\"disabled\":%s,\"labels\":[",
                      json_text(label, sizeof(label), b->label), slim_size_name(b->size),
                      pointer_name(b->pointer), json_bool(b->disabled));
    for (int i = 0; i < b->label_count && at < (int)n; i++) {
        at += snprintf(out + at, n - (size_t)at, "%s%s", i ? "," : "", json_text(text, sizeof(text), b->labels[i]));
    }
    if (at < (int)n) {
        snprintf(out + at, n - (size_t)at, "]}");
    }
    return out;
}

static const char *spec_switch(char *out, size_t n, const slim_switch *sw) {
    char label[64], role[32];
    snprintf(out, n,
             "{\"c\":\"switch\",\"label\":%s,\"size\":\"%s\",\"on\":%s,\"pointer\":\"%s\","
             "\"disabled\":%s,\"role\":%s}",
             json_text(label, sizeof(label), sw->label), slim_size_name(sw->size), json_bool(sw->on),
             pointer_name(sw->pointer), json_bool(sw->disabled),
             json_text(role, sizeof(role), sw->tone));
    return out;
}

static const char *spec_chip(char *out, size_t n, const slim_chip *c) {
    char label[64];
    snprintf(out, n, "{\"c\":\"chip\",\"label\":%s,\"removable\":%s,\"pointer\":\"%s\"}",
             json_text(label, sizeof(label), c->label), json_bool(c->removable),
             pointer_name(c->remove_pointer));
    return out;
}

static const char *spec_badge(char *out, size_t n, const slim_badge *b) {
    char label[64], icon[40];
    snprintf(out, n,
             "{\"c\":\"badge\",\"label\":%s,\"icon\":%s,\"emphasis\":\"%s\",\"role\":\"%s\","
             "\"size\":\"%s\",\"disabled\":%s}",
             json_text(label, sizeof(label), b->label), json_text(icon, sizeof(icon), b->icon),
             slim_emphasis_name(b->emphasis),
             slim_role_name(b->role), slim_size_name(b->size), json_bool(b->disabled));
    return out;
}

static const char *spec_list_row(char *out, size_t n, const slim_list_row *row) {
    char title[96], subtitle[96], icon[40];
    snprintf(out, n,
             "{\"c\":\"list-row\",\"title\":%s,\"subtitle\":%s,\"icon\":%s,\"iconSize\":%g,"
             "\"variant\":\"%s\",\"selected\":%s,\"pointer\":\"%s\"}",
             json_text(title, sizeof(title), row->title),
             json_text(subtitle, sizeof(subtitle), row->subtitle),
             json_text(icon, sizeof(icon), row->icon),
             (double)(row->icon_size > 0 ? row->icon_size : 16),
             row->variant == SLIM_LIST_ROW_PILL ? "pill" : "flush", json_bool(row->selected),
             pointer_name(row->pointer));
    return out;
}

static const char *spec_segmented(char *out, size_t n, const slim_segmented_control *c) {
    static const char *const at[] = {"left", "right", "both"};
    char items[224] = "", item[32], icon[40];
    for (int i = 0; i < c->count; i++) {
        const slim_segment_icon none = {0}, *mark = c->icons ? &c->icons[i] : &none;
        size_t used = strlen(items);
        snprintf(items + used, sizeof(items) - used, "%s{\"label\":%s,\"icon\":%s,\"at\":\"%s\"}",
                 i ? "," : "", json_text(item, sizeof(item), c->items[i]),
                 json_text(icon, sizeof(icon), mark->name), at[mark->position]);
    }
    snprintf(out, n,
             "{\"c\":\"segmented-control\",\"items\":[%s],\"selected\":%d,\"hovered\":%d,"
             "\"size\":\"%s\",\"disabled\":%s}",
             items, (int)c->selected, (int)c->hovered, slim_size_name(c->size),
             json_bool(c->disabled));
    return out;
}

/* `ink` is the token the line's ink was read from: the web side paints with
 * the token, not the colour. The line is written only for a field that reads
 * one. */
static const char *spec_text_field(char *out, size_t n, const slim_text_field *f, const char *ink) {
    char value[96], placeholder[64], line[160] = "null";
    if (f->ghost || f->in_line) {
        snprintf(line, sizeof(line),
                 "{\"size\":%g,\"weight\":%d,\"lineHeight\":%g,\"tracking\":%g,\"ink\":\"%s\"}",
                 (double)f->line.size, f->line.weight, (double)f->line.line_height,
                 (double)f->line.tracking, ink);
    }
    snprintf(out, n,
             "{\"c\":\"text-field\",\"value\":%s,\"placeholder\":%s,\"size\":\"%s\","
             "\"validation\":\"%s\",\"pointer\":\"%s\",\"focused\":%s,\"disabled\":%s,"
             "\"readOnly\":%s,\"border\":%s,\"ghost\":%s,\"inline\":%s,\"weight\":%d,\"line\":%s}",
             json_text(value, sizeof(value), f->value),
             json_text(placeholder, sizeof(placeholder), f->placeholder), slim_size_name(f->size),
             slim_validation_name(f->validation), pointer_name(f->pointer), json_bool(f->focused),
             json_bool(f->disabled), json_bool(f->read_only), json_bool(!f->borderless),
             json_bool(f->ghost), json_bool(f->in_line), f->weight, line);
    return out;
}

static const char *spec_menu(char *out, size_t n, const slim_menu *menu, int highlighted) {
    static const char *const kinds[] = {"item", "separator", "label"};
    static const char *const checks[] = {"null", "false", "true"};
    char label[96], icon[40], shortcut[32], reason[96];
    int at = snprintf(out, n, "{\"c\":\"menu\",\"highlighted\":%d,\"items\":[", highlighted);
    for (int i = 0; i < menu->count && at < (int)n; i++) {
        const slim_menu_item *item = &menu->items[i];
        at += snprintf(out + at, n - (size_t)at,
                       "%s{\"kind\":\"%s\",\"label\":%s,\"icon\":%s,\"iconSize\":%g,\"check\":%s,"
                       "\"shortcut\":%s,\"disabled\":%s,\"reason\":%s,\"submenu\":%s}",
                       i ? "," : "", kinds[item->kind], json_text(label, sizeof(label), item->label),
                       json_text(icon, sizeof(icon), item->icon),
                       (double)(item->icon_size > 0 ? item->icon_size : 12), checks[item->check],
                       json_text(shortcut, sizeof(shortcut), item->shortcut),
                       json_bool(item->disabled), json_text(reason, sizeof(reason), item->reason),
                       json_bool(item->submenu != NULL));
    }
    if (at < (int)n) {
        snprintf(out + at, n - (size_t)at, "]}");
    }
    return out;
}

static const char *spec_tooltip(char *out, size_t n, const slim_tooltip *tip, slim_tooltip_arrow arrow) {
    static const char *const sides[] = {"null", "\"top\"", "\"right\"", "\"bottom\"", "\"left\""};
    static const char *const kinds[] = {"title", "secondary", "mono", "summary", "files"};
    static const char *const states[] = {"created", "modified", "deleted"};
    char text[320], shortcut[32];
    int at = snprintf(out, n, "{\"c\":\"tooltip\",\"side\":%s,\"at\":%g,\"text\":%s,\"shortcut\":%s,\"facts\":[",
                      sides[arrow.side], (double)arrow.at, json_text(text, sizeof(text), tip->text),
                      json_text(shortcut, sizeof(shortcut), tip->shortcut));
    for (int i = 0; i < tip->fact_count && at < (int)n; i++) {
        const slim_fact *fact = &tip->facts[i];
        at += snprintf(out + at, n - (size_t)at, "%s{\"kind\":\"%s\",\"text\":%s,\"more\":%d,\"files\":[",
                       i ? "," : "", kinds[fact->kind], json_text(text, sizeof(text), fact->text), fact->more);
        for (int f = 0; f < fact->file_count && at < (int)n; f++) {
            const slim_tooltip_file *file = &fact->files[f];
            at += snprintf(out + at, n - (size_t)at, "%s{\"state\":\"%s\",\"path\":%s,\"added\":%d,\"removed\":%d}",
                           f ? "," : "", states[file->mark], json_text(text, sizeof(text), file->path),
                           file->added, file->removed);
        }
        if (at < (int)n) {
            at += snprintf(out + at, n - (size_t)at, "]}");
        }
    }
    if (at < (int)n) {
        snprintf(out + at, n - (size_t)at, "]}");
    }
    return out;
}

/* ---- pipelines ------------------------------------------------------------ */

static void build_pipelines(slim_display_list *list, slim_ui *ui, float width, float height,
                            slim_page_states *states) {
    (void)states;
    (void)width;
    (void)height;
    slim_id page = slim_id_child(slim_id_root(), "pipelines");
    slim_quad gradient = {
        .rect = {24, 24, 160, 72},
        .radii = {12, 12, 12, 12},
        .fill = slim_rgba(0.29f, 0.47f, 0.93f, 1),
        .fill_end = slim_rgba(0.13f, 0.25f, 0.62f, 1),
        .border_width = 2,
        .border = slim_rgba(1, 1, 1, 0.6f),
    };
    slim_dl_quad(list, slim_id_child(page, "gradient"), &gradient);
    slim_shadow shadow = {
        .rect = {216, 24, 160, 72},
        .radius = 8,
        .offset = {0, 6},
        .blur = 16,
        .spread = 0,
        .color = slim_rgba(0, 0, 0, 0.55f),
    };
    slim_dl_shadow(list, slim_id_child(page, "card-shadow"), &shadow);
    slim_quad card = {
        .rect = {216, 24, 160, 72},
        .radii = {8, 8, 8, 8},
        .fill = slim_rgba(0.93f, 0.93f, 0.95f, 1),
        .fill_end = slim_rgba(0.93f, 0.93f, 0.95f, 1),
    };
    slim_dl_quad(list, slim_id_child(page, "card"), &card);
    slim_color ink = slim_token_color(ui->theme, "tug7-element-global-text-normal-default-rest",
                                      slim_rgba(0.92f, 0.92f, 0.94f, 1));
    slim_dl_text(list, slim_id_child(page, "label"), (slim_point){24, 140}, "system", 15, 500,
                 ink, "Slim draws this line with Core Text.");
}

/* ---- push-button ---------------------------------------------------------- */

/* `b` at `x`, `y`, as the state `row`/`state`. Returns the x after it. */
static float put_button(slim_display_list *list, slim_ui *ui, slim_page_states *states, const char *row,
                        const char *state, float x, float y, const slim_push_button *b) {
    slim_id page = slim_id_child(slim_id_root(), "push-button");
    slim_id id = slim_id_child(slim_id_child(page, row), state);
    slim_rect box = slim_push_button_draw(list, ui, id, (slim_point){x, y}, b);
    char spec[320];
    mark(states, box, spec_push_button(spec, sizeof(spec), b), "push-button/%s/%s", row, state);
    return x + box.w + kGap;
}

/* ---- popup-button --------------------------------------------------------- */

/* Every size across, in each state down; then one held to its widest label,
 * showing each. */
static void build_popup_button(slim_display_list *list, slim_ui *ui, float width, float height,
                               slim_page_states *states) {
    (void)width;
    (void)height;
    slim_id page = slim_id_child(slim_id_root(), "popup-button");
    float y = kMargin;
    char spec[512];
    for (int s = 0; s < 4; s++) {
        const char *state = s < 3 ? pointer_name((slim_pointer)s) : "disabled";
        slim_id row = slim_id_child(page, state);
        float x = kMargin;
        for (int z = SLIM_SIZE_2XS; z <= SLIM_SIZE_LG; z++) {
            const slim_popup_button b = {
                .label = "Ironclad",
                .size = (slim_size)z,
                .pointer = s < 3 ? (slim_pointer)s : SLIM_POINTER_REST,
                .disabled = s == 3,
            };
            const char *size = slim_size_name(b.size);
            slim_rect box = slim_popup_button_draw(list, ui, slim_id_child(row, size), (slim_point){x, y}, &b);
            mark(states, box, spec_popup_button(spec, sizeof(spec), &b), "popup-button/%s/%s", state, size);
            x += box.w + kGap;
        }
        y += 36 + kGap;
    }
    static const char *const labels[] = {"Off", "Every hour", "Once a day"};
    slim_id row = slim_id_child(page, "stable");
    float x = kMargin;
    for (int i = 0; i < 3; i++) {
        const slim_popup_button b = {.label = labels[i], .size = SLIM_SIZE_MD, .labels = labels, .label_count = 3};
        slim_rect box = slim_popup_button_draw(list, ui, slim_id_index(row, i), (slim_point){x, y}, &b);
        mark(states, box, spec_popup_button(spec, sizeof(spec), &b), "popup-button/stable/%d", i);
        x += box.w + kGap;
    }
}

/* The buttons with icons, from `y` down: alone and before a label. */
static void build_push_button_icons(slim_display_list *list, slim_ui *ui, slim_page_states *states, float y) {
    char state[64];
    for (int e = SLIM_EMPHASIS_FILLED; e <= SLIM_EMPHASIS_TINTED; e++) {
        float x = kMargin;
        for (int labelled = 0; labelled < 2; labelled++) {
            for (int s = 0; s < 4; s++) {
                slim_push_button b = {
                    .label = labelled ? "Save" : NULL,
                    .icon = labelled ? "Save" : "Settings",
                    .emphasis = (slim_emphasis)e,
                    .role = SLIM_ROLE_ACTION,
                    .size = SLIM_SIZE_MD,
                    .pointer = s < 3 ? (slim_pointer)s : SLIM_POINTER_REST,
                    .disabled = s == 3,
                };
                snprintf(state, sizeof(state), "%s-%s", slim_emphasis_name(b.emphasis),
                         s < 3 ? pointer_name(b.pointer) : "disabled");
                x = put_button(list, ui, states, labelled ? "icon-label" : "icon", state, x, y, &b);
            }
        }
        y += 32 + kGap;
    }
    /* Every role, in the filled look and the ghost, whose icons have inks of
     * their own. */
    float x = kMargin;
    for (int r = SLIM_ROLE_ACCENT; r <= SLIM_ROLE_DANGER; r++) {
        for (int ghost = 0; ghost < 2; ghost++) {
            slim_push_button b = {
                .icon = "Trash2",
                .emphasis = ghost ? SLIM_EMPHASIS_GHOST : SLIM_EMPHASIS_FILLED,
                .role = (slim_role)r,
                .size = SLIM_SIZE_MD,
            };
            snprintf(state, sizeof(state), "%s-%s", slim_emphasis_name(b.emphasis), slim_role_name(b.role));
            x = put_button(list, ui, states, "icon-roles", state, x, y, &b);
        }
    }
    y += 32 + kGap;
    x = kMargin;
    for (int s = SLIM_SIZE_2XS; s <= SLIM_SIZE_LG; s++) {
        slim_push_button b = {
            .icon = "Plus",
            .emphasis = SLIM_EMPHASIS_OUTLINED,
            .role = SLIM_ROLE_ACTION,
            .size = (slim_size)s,
        };
        snprintf(state, sizeof(state), "%s", slim_size_name(b.size));
        x = put_button(list, ui, states, "icon-sizes", state, x, y, &b);
        b.label = "Run";
        snprintf(state, sizeof(state), "%s-label", slim_size_name(b.size));
        x = put_button(list, ui, states, "icon-sizes", state, x, y, &b);
    }
    y += 36 + kGap;
    /* Lit toggles, a plain-case label, and strokes other than lucide's own. */
    const slim_push_button more[] = {
        {.icon = "Pin", .emphasis = SLIM_EMPHASIS_GHOST, .role = SLIM_ROLE_ACTION, .size = SLIM_SIZE_MD, .toggle = true, .on = true},
        {.label = "Pin", .icon = "Pin", .emphasis = SLIM_EMPHASIS_OUTLINED, .role = SLIM_ROLE_ACTION, .size = SLIM_SIZE_MD, .toggle = true, .on = true},
        {.label = "Open file", .icon = "FileText", .emphasis = SLIM_EMPHASIS_OUTLINED, .role = SLIM_ROLE_ACTION, .size = SLIM_SIZE_SM, .plain_case = true},
        {.icon = "Check", .icon_stroke = 3, .emphasis = SLIM_EMPHASIS_FILLED, .role = SLIM_ROLE_ACTION, .size = SLIM_SIZE_XS},
        {.icon = "Bot", .icon_stroke = 1.5f, .emphasis = SLIM_EMPHASIS_OUTLINED, .role = SLIM_ROLE_ACTION, .size = SLIM_SIZE_LG},
    };
    static const char *const names[] = {"lit", "lit-label", "plain", "stroke-3", "stroke-1.5"};
    x = kMargin;
    for (size_t i = 0; i < sizeof(more) / sizeof(more[0]); i++) {
        x = put_button(list, ui, states, "icon-more", names[i], x, y, &more[i]);
    }
}

static void build_push_button(slim_display_list *list, slim_ui *ui, float width, float height,
                              slim_page_states *states) {
    (void)width;
    (void)height;
    slim_id page = slim_id_child(slim_id_root(), "push-button");
    float y = kMargin;
    /* Emphasis × pointer, then disabled, in the action role. */
    for (int e = SLIM_EMPHASIS_FILLED; e <= SLIM_EMPHASIS_TINTED; e++) {
        slim_id row = slim_id_child(page, slim_emphasis_name((slim_emphasis)e));
        float x = kMargin, h = 0;
        for (int s = 0; s < 4; s++) {
            slim_push_button b = {
                .label = "Save",
                .emphasis = (slim_emphasis)e,
                .role = SLIM_ROLE_ACTION,
                .size = SLIM_SIZE_MD,
                .pointer = s < 3 ? (slim_pointer)s : SLIM_POINTER_REST,
                .disabled = s == 3,
            };
            slim_id id = slim_id_child(row, s < 3 ? pointer_name(b.pointer) : "disabled");
            slim_rect r = slim_push_button_draw(list, ui, id, (slim_point){x, y}, &b);
            char spec[320];
            mark(states, r, spec_push_button(spec, sizeof(spec), &b), "push-button/%s/%s",
                 slim_emphasis_name(b.emphasis), s < 3 ? pointer_name(b.pointer) : "disabled");
            x += r.w + kGap;
            h = r.h;
        }
        y += h + kGap;
    }
    /* Every role, filled. */
    {
        slim_id row = slim_id_child(page, "roles");
        float x = kMargin, h = 0;
        for (int r = SLIM_ROLE_ACCENT; r <= SLIM_ROLE_DANGER; r++) {
            slim_push_button b = {
                .label = slim_role_name((slim_role)r),
                .emphasis = SLIM_EMPHASIS_FILLED,
                .role = (slim_role)r,
                .size = SLIM_SIZE_MD,
            };
            slim_rect box = slim_push_button_draw(
                list, ui, slim_id_child(row, slim_role_name((slim_role)r)), (slim_point){x, y}, &b);
            char spec[320];
            mark(states, box, spec_push_button(spec, sizeof(spec), &b), "push-button/roles/%s",
                 slim_role_name((slim_role)r));
            x += box.w + kGap;
            h = box.h;
        }
        y += h + kGap;
    }
    /* Every size, bottoms aligned. */
    {
        slim_id row = slim_id_child(page, "sizes");
        float x = kMargin;
        float base = y + 36;
        for (int s = SLIM_SIZE_2XS; s <= SLIM_SIZE_LG; s++) {
            slim_push_button b = {
                .label = "Run",
                .emphasis = SLIM_EMPHASIS_OUTLINED,
                .role = SLIM_ROLE_ACTION,
                .size = (slim_size)s,
            };
            slim_ui probe = *ui;
            slim_display_list scratch;
            slim_dl_init(&scratch);
            slim_rect m = slim_push_button_draw(&scratch, &probe, 0, (slim_point){0, 0}, &b);
            slim_dl_free(&scratch);
            slim_rect box = slim_push_button_draw(
                list, ui, slim_id_child(row, slim_size_name((slim_size)s)),
                (slim_point){x, base - m.h}, &b);
            char spec[320];
            mark(states, box, spec_push_button(spec, sizeof(spec), &b), "push-button/sizes/%s",
                 slim_size_name((slim_size)s));
            x += box.w + kGap;
        }
        y = base + kGap;
    }
    /* A toggle off and on, and a plain-case label. */
    {
        slim_id row = slim_id_child(page, "toggle");
        float x = kMargin;
        for (int on = 0; on < 2; on++) {
            slim_push_button b = {
                .label = "Wrap",
                .emphasis = SLIM_EMPHASIS_OUTLINED,
                .role = SLIM_ROLE_ACTION,
                .size = SLIM_SIZE_MD,
                .toggle = true,
                .on = on,
            };
            slim_rect box = slim_push_button_draw(list, ui, slim_id_child(row, on ? "on" : "off"),
                                                  (slim_point){x, y}, &b);
            char spec[320];
            mark(states, box, spec_push_button(spec, sizeof(spec), &b), "push-button/toggle/%s",
                 on ? "on" : "off");
            x += box.w + kGap;
        }
        slim_push_button plain = {
            .label = "Plain case",
            .emphasis = SLIM_EMPHASIS_OUTLINED,
            .role = SLIM_ROLE_ACTION,
            .size = SLIM_SIZE_MD,
            .plain_case = true,
        };
        slim_rect box =
            slim_push_button_draw(list, ui, slim_id_child(row, "plain"), (slim_point){x, y}, &plain);
        char spec[320];
        mark(states, box, spec_push_button(spec, sizeof(spec), &plain), "push-button/toggle/plain");
    }
    build_push_button_icons(list, ui, states, y + 32 + kGap);
}

/* ---- switch --------------------------------------------------------------- */

static void build_switch(slim_display_list *list, slim_ui *ui, float width, float height,
                         slim_page_states *states) {
    (void)width;
    (void)height;
    slim_id page = slim_id_child(slim_id_root(), "switch");
    float y = kMargin;
    /* Off and on, each at rest, under the pointer and disabled. */
    for (int on = 0; on < 2; on++) {
        slim_id row = slim_id_child(page, on ? "on" : "off");
        float x = kMargin, h = 0;
        for (int s = 0; s < 3; s++) {
            slim_switch sw = {
                .size = SLIM_SIZE_MD,
                .on = on,
                .pointer = s == 1 ? SLIM_POINTER_HOVER : SLIM_POINTER_REST,
                .disabled = s == 2,
            };
            const char *name = s == 0 ? "rest" : s == 1 ? "hover" : "disabled";
            slim_rect r = slim_switch_draw(list, ui, slim_id_child(row, name), (slim_point){x, y}, &sw);
            char spec[320];
            mark(states, r, spec_switch(spec, sizeof(spec), &sw), "switch/%s/%s", on ? "on" : "off",
                 name);
            x += r.w + 24;
            h = r.h;
        }
        y += h + kGap;
    }
    /* Every size, on. */
    {
        slim_id row = slim_id_child(page, "sizes");
        float x = kMargin, h = 0;
        for (int s = SLIM_SIZE_XS; s <= SLIM_SIZE_LG; s++) {
            slim_switch sw = {.size = (slim_size)s, .on = true};
            slim_rect r = slim_switch_draw(list, ui, slim_id_child(row, slim_size_name((slim_size)s)),
                                           (slim_point){x, y}, &sw);
            char spec[320];
            mark(states, r, spec_switch(spec, sizeof(spec), &sw), "switch/sizes/%s",
                 slim_size_name((slim_size)s));
            x += r.w + 24;
            h = r.h > h ? r.h : h;
        }
        y += h + kGap;
    }
    /* Labelled, off and on, and a role tone. */
    {
        slim_id row = slim_id_child(page, "labelled");
        float x = kMargin;
        slim_switch a = {.label = "Wrap long lines", .size = SLIM_SIZE_MD};
        slim_rect r = slim_switch_draw(list, ui, slim_id_child(row, "off"), (slim_point){x, y}, &a);
        char spec[320];
        mark(states, r, spec_switch(spec, sizeof(spec), &a), "switch/labelled/off");
        x += r.w + 32;
        slim_switch b = {.label = "Show hidden files", .size = SLIM_SIZE_MD, .on = true};
        r = slim_switch_draw(list, ui, slim_id_child(row, "on"), (slim_point){x, y}, &b);
        mark(states, r, spec_switch(spec, sizeof(spec), &b), "switch/labelled/on");
        x += r.w + 32;
        slim_switch c = {.label = "Danger", .size = SLIM_SIZE_MD, .on = true, .tone = "danger"};
        r = slim_switch_draw(list, ui, slim_id_child(row, "danger"), (slim_point){x, y}, &c);
        mark(states, r, spec_switch(spec, sizeof(spec), &c), "switch/labelled/danger");
    }
}

/* ---- chip ----------------------------------------------------------------- */

static void build_chip(slim_display_list *list, slim_ui *ui, float width, float height,
                       slim_page_states *states) {
    (void)width;
    (void)height;
    slim_id page = slim_id_child(slim_id_root(), "chip");
    static const char *const labels[] = {"main", "src/app.ts", "tugarc/slim-spike", "⌘K"};
    float x = kMargin;
    for (uint32_t i = 0; i < 4; i++) {
        slim_chip c = {.label = labels[i]};
        slim_rect r = slim_chip_draw(list, ui, slim_id_index(page, i), (slim_point){x, kMargin}, &c);
        char spec[320];
        mark(states, r, spec_chip(spec, sizeof(spec), &c), "chip/%u", i);
        x += r.w + 8;
    }
    /* With a ✕, under each pointer. Short labels: the deck elides a chip
     * past 20ch, its ✕ counted. */
    static const char *const removable[] = {"main", "src/app.ts", "notes.md"};
    x = kMargin;
    for (int s = 0; s < 3; s++) {
        slim_chip c = {.label = removable[s], .removable = true, .remove_pointer = (slim_pointer)s};
        const char *state = pointer_name(c.remove_pointer);
        slim_rect r = slim_chip_draw(list, ui, slim_id_child(slim_id_child(page, "removable"), state),
                                     (slim_point){x, kMargin + 36}, &c);
        char spec[320];
        mark(states, r, spec_chip(spec, sizeof(spec), &c), "chip/removable/%s", state);
        x += r.w + kGap;
    }
}

/* ---- badge ---------------------------------------------------------------- */

static void build_badge(slim_display_list *list, slim_ui *ui, float width, float height,
                        slim_page_states *states) {
    (void)width;
    (void)height;
    slim_id page = slim_id_child(slim_id_root(), "badge");
    float y = kMargin;
    /* Emphasis × role. */
    for (int e = SLIM_EMPHASIS_FILLED; e <= SLIM_EMPHASIS_TINTED; e++) {
        slim_id row = slim_id_child(page, slim_emphasis_name((slim_emphasis)e));
        float x = kMargin, h = 0;
        for (int r = SLIM_ROLE_ACCENT; r <= SLIM_ROLE_DANGER; r++) {
            slim_badge b = {
                .label = slim_role_name((slim_role)r),
                .emphasis = (slim_emphasis)e,
                .role = (slim_role)r,
                .size = SLIM_SIZE_MD,
            };
            slim_rect box = slim_badge_draw(
                list, ui, slim_id_child(row, slim_role_name((slim_role)r)), (slim_point){x, y}, &b);
            char spec[320];
            mark(states, box, spec_badge(spec, sizeof(spec), &b), "badge/%s/%s",
                 slim_emphasis_name(b.emphasis), slim_role_name((slim_role)r));
            x += box.w + 8;
            h = box.h;
        }
        y += h + kGap;
    }
    /* Every size, and a disabled one. */
    {
        slim_id row = slim_id_child(page, "sizes");
        float x = kMargin, h = 0;
        for (int s = SLIM_SIZE_2XS; s <= SLIM_SIZE_2XL; s++) {
            slim_badge b = {
                .label = "Ready",
                .emphasis = SLIM_EMPHASIS_TINTED,
                .role = SLIM_ROLE_ACTION,
                .size = (slim_size)s,
            };
            slim_rect box = slim_badge_draw(
                list, ui, slim_id_child(row, slim_size_name((slim_size)s)), (slim_point){x, y}, &b);
            char spec[320];
            mark(states, box, spec_badge(spec, sizeof(spec), &b), "badge/sizes/%s",
                 slim_size_name((slim_size)s));
            x += box.w + 8;
            h = box.h > h ? box.h : h;
        }
        slim_badge off = {
            .label = "Disabled",
            .emphasis = SLIM_EMPHASIS_TINTED,
            .role = SLIM_ROLE_ACTION,
            .size = SLIM_SIZE_MD,
            .disabled = true,
        };
        slim_rect box =
            slim_badge_draw(list, ui, slim_id_child(row, "disabled"), (slim_point){x, y}, &off);
        char spec[320];
        mark(states, box, spec_badge(spec, sizeof(spec), &off), "badge/sizes/disabled");
        y += h + kGap;
    }
    /* With an icon: every size, then each emphasis, and a disabled one. */
    {
        slim_id row = slim_id_child(page, "icon-sizes");
        float x = kMargin, h = 0;
        for (int s = SLIM_SIZE_2XS; s <= SLIM_SIZE_2XL; s++) {
            slim_badge b = {
                .label = "Ready",
                .icon = "Star",
                .emphasis = SLIM_EMPHASIS_TINTED,
                .role = SLIM_ROLE_ACTION,
                .size = (slim_size)s,
            };
            slim_rect box = slim_badge_draw(
                list, ui, slim_id_child(row, slim_size_name((slim_size)s)), (slim_point){x, y}, &b);
            char spec[320];
            mark(states, box, spec_badge(spec, sizeof(spec), &b), "badge/icon-sizes/%s",
                 slim_size_name((slim_size)s));
            x += box.w + 8;
            h = box.h > h ? box.h : h;
        }
        y += h + kGap;
    }
    {
        slim_id row = slim_id_child(page, "icon");
        float x = kMargin;
        for (int e = SLIM_EMPHASIS_FILLED; e <= SLIM_EMPHASIS_TINTED + 1; e++) {
            const bool off = e > SLIM_EMPHASIS_TINTED;
            slim_badge b = {
                .label = "Branch",
                .icon = "GitBranch",
                .emphasis = off ? SLIM_EMPHASIS_TINTED : (slim_emphasis)e,
                .role = SLIM_ROLE_DANGER,
                .size = SLIM_SIZE_MD,
                .disabled = off,
            };
            const char *name = off ? "disabled" : slim_emphasis_name(b.emphasis);
            slim_rect box =
                slim_badge_draw(list, ui, slim_id_child(row, name), (slim_point){x, y}, &b);
            char spec[320];
            mark(states, box, spec_badge(spec, sizeof(spec), &b), "badge/icon/%s", name);
            x += box.w + 8;
        }
    }
}

/* ---- list-row ------------------------------------------------------------- */

static void build_list_row(slim_display_list *list, slim_ui *ui, float width, float height,
                           slim_page_states *marks) {
    (void)height;
    slim_id page = slim_id_child(slim_id_root(), "list-row");
    float row_w = (width - 3 * kMargin) / 2;
    for (int v = 0; v < 2; v++) {
        slim_id column = slim_id_child(page, v ? "pill" : "flush");
        float x = kMargin + v * (row_w + kMargin);
        float y = kMargin;
        static const struct {
            const char *name;
            bool selected;
            slim_pointer pointer;
        } states[] = {
            {"rest", false, SLIM_POINTER_REST},
            {"hover", false, SLIM_POINTER_HOVER},
            {"active", false, SLIM_POINTER_ACTIVE},
            {"selected", true, SLIM_POINTER_REST},
            {"selected-hover", true, SLIM_POINTER_HOVER},
        };
        for (size_t i = 0; i < sizeof(states) / sizeof(states[0]); i++) {
            slim_list_row row = {
                .title = "tugslim/core/slim.h",
                .subtitle = "The display list, slim's one boundary",
                .variant = v ? SLIM_LIST_ROW_PILL : SLIM_LIST_ROW_FLUSH,
                .selected = states[i].selected,
                .pointer = states[i].pointer,
            };
            slim_rect r = slim_list_row_draw(list, ui, slim_id_child(column, states[i].name),
                                             (slim_point){x, y}, row_w, &row);
            char spec[320];
            mark(marks, r, spec_list_row(spec, sizeof(spec), &row), "list-row/%s/%s",
                 v ? "pill" : "flush", states[i].name);
            y += r.h + (v ? 6 : 0);
        }
        slim_list_row one = {
            .title = "A one-line row",
            .variant = v ? SLIM_LIST_ROW_PILL : SLIM_LIST_ROW_FLUSH,
        };
        slim_rect r = slim_list_row_draw(list, ui, slim_id_child(column, "one-line"),
                                         (slim_point){x, y + 6}, row_w, &one);
        char spec[320];
        mark(marks, r, spec_list_row(spec, sizeof(spec), &one), "list-row/%s/one-line",
             v ? "pill" : "flush");
        y += 6 + r.h;
        /* With a leading icon, the last one taller than the row's text. */
        static const struct {
            const char *name;
            const char *icon;
            float size;
            bool two_lines, selected;
            slim_pointer pointer;
        } led[] = {
            {"icon", "Folder", 0, true, false, SLIM_POINTER_REST},
            {"icon-selected-hover", "Folder", 0, true, true, SLIM_POINTER_HOVER},
            {"icon-one-line", "GitBranch", 0, false, false, SLIM_POINTER_REST},
            {"icon-tall", "GitBranch", 24, false, false, SLIM_POINTER_REST},
        };
        for (size_t i = 0; i < sizeof(led) / sizeof(led[0]); i++) {
            slim_list_row row = {
                .title = "tugslim/core/components",
                .subtitle = led[i].two_lines ? "One file for each component" : NULL,
                .icon = led[i].icon,
                .icon_size = led[i].size,
                .variant = v ? SLIM_LIST_ROW_PILL : SLIM_LIST_ROW_FLUSH,
                .selected = led[i].selected,
                .pointer = led[i].pointer,
            };
            y += 6;
            slim_rect box = slim_list_row_draw(list, ui, slim_id_child(column, led[i].name),
                                               (slim_point){x, y}, row_w, &row);
            char led_spec[320];
            mark(marks, box, spec_list_row(led_spec, sizeof(led_spec), &row), "list-row/%s/%s",
                 v ? "pill" : "flush", led[i].name);
            y += box.h;
        }
    }
}

/* ---- segmented-control ---------------------------------------------------- */

static void build_segmented_control(slim_display_list *list, slim_ui *ui, float width,
                                    float height, slim_page_states *marks) {
    (void)width;
    (void)height;
    slim_id page = slim_id_child(slim_id_root(), "segmented-control");
    static const char *const items[] = {"Day", "Week", "Month"};
    static const slim_segment_icon left[] = {{"Calendar", SLIM_ICON_LEFT},
                                             {"CalendarDays", SLIM_ICON_LEFT},
                                             {"CalendarRange", SLIM_ICON_LEFT}};
    float y = kMargin;
    static const struct {
        const char *name;
        int hovered;
        bool disabled;
    } states[] = {{"rest", -1, false}, {"hover", 2, false}, {"disabled", -1, true}};
    {
        float x = kMargin, h = 0;
        for (size_t i = 0; i < 3; i++) {
            slim_segmented_control c = {
                .items = items,
                .count = 3,
                .selected = 1,
                .hovered = states[i].hovered,
                .pressed = -1,
                .size = SLIM_SIZE_MD,
                .disabled = states[i].disabled,
            };
            slim_rect r = slim_segmented_control_draw(
                list, ui, slim_id_child(page, states[i].name), (slim_point){x, y}, &c);
            char spec[320];
            mark(marks, r, spec_segmented(spec, sizeof(spec), &c), "segmented-control/%s",
                 states[i].name);
            x += r.w + 24;
            h = r.h;
        }
        y += h + kGap;
    }
    slim_id row = slim_id_child(page, "sizes");
    for (int s = SLIM_SIZE_2XS; s <= SLIM_SIZE_LG; s++) {
        slim_segmented_control c = {
            .items = items,
            .count = 3,
            .selected = 0,
            .hovered = -1,
            .pressed = -1,
            .size = (slim_size)s,
        };
        slim_rect r = slim_segmented_control_draw(
            list, ui, slim_id_child(row, slim_size_name((slim_size)s)), (slim_point){kMargin, y}, &c);
        char spec[320];
        mark(marks, r, spec_segmented(spec, sizeof(spec), &c), "segmented-control/sizes/%s",
             slim_size_name((slim_size)s));
        /* Beside it, the same with icons before the labels, and icons alone. */
        static const char *const unlabelled[] = {NULL, NULL, NULL};
        for (int bare = 0; bare < 2; bare++) {
            const char *group = bare ? "icon-only" : "icon-left";
            c.icons = left;
            c.items = bare ? unlabelled : items;
            slim_rect with = slim_segmented_control_draw(
                list, ui, slim_id_child(slim_id_child(page, group), slim_size_name((slim_size)s)),
                (slim_point){bare ? 700 : 320, y}, &c);
            mark(marks, with, spec_segmented(spec, sizeof(spec), &c), "segmented-control/%s/%s",
                 group, slim_size_name((slim_size)s));
        }
        y += r.h + 12;
    }
    /* The other positions, and icons in each state. A control may mix
     * segments that have a label, an icon or both. */
    static const char *const mixed_items[] = {"Day", NULL, "Month"};
    static const slim_segment_icon
        right[] = {{"Calendar", SLIM_ICON_RIGHT}, {"CalendarDays", SLIM_ICON_RIGHT}, {"CalendarRange", SLIM_ICON_RIGHT}},
        both[] = {{"Calendar", SLIM_ICON_BOTH}, {"CalendarDays", SLIM_ICON_BOTH}, {"CalendarRange", SLIM_ICON_BOTH}},
        mixed[] = {{NULL, SLIM_ICON_LEFT}, {"CalendarDays", SLIM_ICON_LEFT}, {"CalendarRange", SLIM_ICON_RIGHT}};
    static const struct {
        const char *name;
        const char *const *items;
        const slim_segment_icon *icons;
        int hovered;
        bool disabled;
    } led[] = {{"icon-right", items, right, -1, false},
               {"icon-both", items, both, -1, false},
               {"icon-hover", items, left, 2, false},
               {"icon-disabled", items, left, -1, true},
               {"icon-mixed", mixed_items, mixed, -1, false}};
    float x = kMargin;
    for (size_t i = 0; i < sizeof(led) / sizeof(led[0]); i++) {
        slim_segmented_control c = {
            .items = led[i].items,
            .icons = led[i].icons,
            .count = 3,
            .selected = 1,
            .hovered = led[i].hovered,
            .pressed = -1,
            .size = i < 2 ? SLIM_SIZE_MD : SLIM_SIZE_SM,
            .disabled = led[i].disabled,
        };
        if (i == 2) {
            x = kMargin;
            y += 36 + 12;
        }
        slim_rect r = slim_segmented_control_draw(list, ui, slim_id_child(page, led[i].name),
                                                  (slim_point){x, y}, &c);
        char spec[320];
        mark(marks, r, spec_segmented(spec, sizeof(spec), &c), "segmented-control/%s", led[i].name);
        x += r.w + 24;
    }
}

/* ---- text-field ----------------------------------------------------------- */

/* A focused field is drawn empty: what the editor puts in the box, its text,
 * selection and caret, is not the look's, and the pixel oracle judges the box
 * without them. */
static void build_text_field(slim_display_list *list, slim_ui *ui, float width, float height,
                             slim_page_states *marks) {
    (void)width;
    (void)height;
    static const char *const ink = "tug7-element-global-text-normal-default-rest";
    static const float kField = 128;
    slim_id page = slim_id_child(slim_id_root(), "text-field");
    const slim_type_line line = {
        .size = 14,
        .weight = 500,
        .line_height = 14 * 1.4f,
        .tracking = 0.14f,
        .ink = slim_token_color(ui->theme, ink, slim_rgba(1, 0, 1, 1)),
    };
    enum { REST, HOVER, FOCUS, DISABLED, READ_ONLY, READ_ONLY_FOCUS, PLACEHOLDER, STATES };
    static const char *const names[STATES] = {"rest",      "hover",           "focus",      "disabled",
                                              "read-only", "read-only-focus", "placeholder"};
    /* A row per look, each in every state. */
    const struct {
        const char *name;
        slim_text_field field;
    } looks[] = {
        {"plain", {.size = SLIM_SIZE_MD}},
        {"invalid", {.size = SLIM_SIZE_MD, .validation = SLIM_VALIDATION_INVALID}},
        {"valid", {.size = SLIM_SIZE_MD, .validation = SLIM_VALIDATION_VALID}},
        {"warning", {.size = SLIM_SIZE_MD, .validation = SLIM_VALIDATION_WARNING}},
        {"borderless", {.size = SLIM_SIZE_MD, .borderless = true}},
        {"ghost", {.size = SLIM_SIZE_MD, .ghost = true, .line = line}},
        {"inline", {.size = SLIM_SIZE_MD, .in_line = true, .line = line}},
    };
    char spec[512];
    float y = kMargin;
    for (size_t l = 0; l < sizeof(looks) / sizeof(looks[0]); l++) {
        slim_id row = slim_id_child(page, looks[l].name);
        float h = 0;
        for (int s = 0; s < STATES; s++) {
            slim_text_field f = looks[l].field;
            f.focused = s == FOCUS || s == READ_ONLY_FOCUS;
            f.value = f.focused || s == PLACEHOLDER ? NULL : "Main thread";
            f.placeholder = s == PLACEHOLDER ? "Search files" : NULL;
            f.pointer = s == HOVER ? SLIM_POINTER_HOVER : SLIM_POINTER_REST;
            f.disabled = s == DISABLED;
            f.read_only = s == READ_ONLY || s == READ_ONLY_FOCUS;
            slim_point at = {kMargin + (float)s * (kField + kGap), y};
            slim_rect r = slim_text_field_draw(list, ui, slim_id_child(row, names[s]), at, kField, &f);
            mark(marks, r, spec_text_field(spec, sizeof(spec), &f, ink), "text-field/%s/%s",
                 looks[l].name, names[s]);
            h = r.h;
        }
        y += h + kGap;
    }
    /* Every size, a value too long for its box, the weight knob, and an empty
     * disabled and read-only field's placeholder. */
    const struct {
        const char *name;
        slim_text_field field;
    } rest[] = {
        {"sm", {.value = "Main thread", .size = SLIM_SIZE_SM}},
        {"md", {.value = "Main thread", .size = SLIM_SIZE_MD}},
        {"lg", {.value = "Main thread", .size = SLIM_SIZE_LG}},
        {"long", {.value = "A value longer than the field it stands in", .size = SLIM_SIZE_MD}},
        {"semibold", {.value = "Main thread", .size = SLIM_SIZE_MD, .weight = 600}},
        {"disabled-placeholder", {.placeholder = "Search files", .size = SLIM_SIZE_MD, .disabled = true}},
        {"read-only-placeholder", {.placeholder = "Search files", .size = SLIM_SIZE_MD, .read_only = true}},
    };
    slim_id row = slim_id_child(page, "sizes");
    for (size_t i = 0; i < sizeof(rest) / sizeof(rest[0]); i++) {
        slim_point at = {kMargin + (float)i * (kField + kGap), y};
        slim_rect r =
            slim_text_field_draw(list, ui, slim_id_child(row, rest[i].name), at, kField, &rest[i].field);
        mark(marks, r, spec_text_field(spec, sizeof(spec), &rest[i].field, ink), "text-field/sizes/%s",
             rest[i].name);
    }
}

/* ---- menu ----------------------------------------------------------------- */

#define MENU(entries) \
    { .items = (entries), .count = (int)(sizeof(entries) / sizeof((entries)[0])) }

/* Open menus, standing still: every entry and part a menu can hold, each
 * highlighted, disabled and at rest somewhere. Each stands clear of the next
 * one's shadow. */
static void build_menu(slim_display_list *list, slim_ui *ui, float width, float height,
                       slim_page_states *marks) {
    (void)width;
    (void)height;
    static const slim_menu_item plain[] = {
        {.label = "Rename"}, {.label = "Duplicate"}, {.kind = SLIM_MENU_SEPARATOR}, {.label = "Delete"}};
    static const slim_menu_item full[] = {
        {.label = "Open", .icon = "FolderOpen", .shortcut = "⌘O"},
        {.label = "Rename", .icon = "Pencil", .shortcut = "⌘R"},
        {.label = "Find in files", .icon = "Search", .icon_size = 16, .shortcut = "⇧⌘F"},
        {.kind = SLIM_MENU_SEPARATOR},
        {.label = "Move to Trash", .icon = "Trash2", .icon_size = 14, .shortcut = "⌘⌫"},
        {.label = "Print", .icon = "Printer", .shortcut = "⌘P", .disabled = true},
    };
    static const slim_menu_item checked[] = {
        {.kind = SLIM_MENU_LABEL, .label = "Sort by"},
        {.label = "Name", .check = SLIM_MENU_CHECK_ON},
        {.label = "Date modified", .check = SLIM_MENU_CHECK_OFF},
        {.label = "Size", .check = SLIM_MENU_CHECK_OFF, .disabled = true},
        {.kind = SLIM_MENU_SEPARATOR},
        {.kind = SLIM_MENU_LABEL, .label = "Group by", .icon = "Layers"},
        {.label = "Folder", .icon = "Folder", .check = SLIM_MENU_CHECK_ON, .disabled = true},
        {.label = "Kind", .icon = "Tag", .check = SLIM_MENU_CHECK_OFF},
    };
    static const slim_menu_item refused[] = {
        {.label = "Move left", .disabled = true, .reason = "Already first"},
        {.label = "Move right"},
        {.label = "Pin", .icon = "Pin", .shortcut = "⌘P", .disabled = true, .reason = "Not on a shared sidebar"},
        {.kind = SLIM_MENU_SEPARATOR},
        {.kind = SLIM_MENU_SEPARATOR},
        {.label = "Close", .shortcut = "⌘W", .reason = "Drawn only while disabled"},
    };
    static const slim_menu sub = MENU(plain);
    static const slim_menu_item parents[] = {
        {.label = "Copy"},
        {.label = "Share", .icon = "Share2", .submenu = &sub},
        {.label = "Theme", .submenu = &sub},
        {.label = "Move to workspace", .submenu = &sub, .disabled = true},
    };
    static const struct {
        const char *name;
        slim_menu menu;
        int highlighted;
        slim_point at;
    } menus[] = {
        {"plain", MENU(plain), -1, {32, 32}},
        {"plain-highlighted", MENU(plain), 1, {180, 32}},
        {"parts", MENU(full), -1, {328, 32}},
        {"parts-highlighted", MENU(full), 1, {580, 32}},
        {"checked", MENU(checked), -1, {32, 264}},
        {"checked-highlighted", MENU(checked), 1, {230, 264}},
        {"reasons", MENU(refused), -1, {428, 264}},
        /* A disabled item is not highlighted, whoever asks. */
        {"disabled-highlighted", MENU(refused), 0, {740, 264}},
        {"submenus", MENU(parents), -1, {32, 520}},
        {"submenu-open", MENU(parents), 1, {270, 520}},
        /* Off the whole point, as a menu opened at a pointer may be. */
        {"placed", MENU(parents), 2, {508.375f, 520.625f}},
    };
    slim_id page = slim_id_child(slim_id_root(), "menu");
    for (size_t i = 0; i < sizeof(menus) / sizeof(menus[0]); i++) {
        slim_rect r = slim_menu_draw(list, ui, slim_id_child(page, menus[i].name), menus[i].at,
                                     &menus[i].menu, menus[i].highlighted);
        char spec[2048];
        mark(marks, r, spec_menu(spec, sizeof(spec), &menus[i].menu, menus[i].highlighted), "menu/%s",
             menus[i].name);
    }
}

/* ---- icon ----------------------------------------------------------------- */

/* What the icon page's helper draws onto, and records in. */
typedef struct {
    slim_display_list *list;
    slim_ui *ui;
    slim_page_states *marks;
    slim_id page;
} icon_page;

/* One bare icon at `at`, `size` square, its ink read from `token`, as the
 * state `row`/`state`. */
static void put_icon(const icon_page *p, const char *row, const char *state, slim_point at,
                     const char *icon, float size, float stroke, const char *token) {
    slim_rect box = {at.x, at.y, size, size};
    slim_color ink = slim_token_color(p->ui->theme, token, slim_rgba(1, 0, 1, 1));
    slim_dl_icon(p->list, slim_id_child(slim_id_child(p->page, row), state), box, icon, stroke, ink);
    char spec[320];
    snprintf(spec, sizeof(spec),
             "{\"c\":\"icon\",\"name\":\"%s\",\"size\":%g,\"stroke\":%g,\"ink\":\"%s\"}", icon,
             (double)size, (double)stroke, token);
    mark(p->marks, box, spec, "icon/%s/%s", row, state);
}

/* Bare icons, by the names the deck writes. */
static void build_icon(slim_display_list *list, slim_ui *ui, float width, float height,
                       slim_page_states *marks) {
    (void)width;
    (void)height;
    static const char *const plain = "tug7-element-global-text-normal-default-rest";
    /* An ink with an alpha, which shows where two parts overlap. */
    static const char *const sheer = "tug7-element-control-border-tinted-action-rest";
    const icon_page page = {list, ui, marks, slim_id_child(slim_id_root(), "icon")};
    char state[64];
    float y = kMargin;
    /* Every size, in two icons. */
    static const char *const sized[] = {"FileText", "CircleAlert"};
    static const float sizes[] = {10, 12, 13, 14, 15, 16, 18, 20, 24, 32};
    for (size_t i = 0; i < 2; i++) {
        float x = kMargin;
        for (size_t s = 0; s < sizeof(sizes) / sizeof(sizes[0]); s++) {
            snprintf(state, sizeof(state), "%s-%g", sized[i], (double)sizes[s]);
            put_icon(&page, "sizes", state, (slim_point){x, y}, sized[i], sizes[s], SLIM_ICON_STROKE,
                     plain);
            x += sizes[s] + kGap;
        }
        y += 32 + kGap;
    }
    /* Every stroke width in use, small and at the commonest size. */
    static const char *const stroked[] = {"X", "CircleAlert", "Settings"};
    static const float strokes[] = {1.5f, 2, 2.5f, 3};
    float x = kMargin;
    for (size_t i = 0; i < 3; i++) {
        for (size_t s = 0; s < 4; s++) {
            for (float size = 12; size <= 16; size += 4) {
                snprintf(state, sizeof(state), "%s-%g-%g", stroked[i], (double)strokes[s], (double)size);
                put_icon(&page, "strokes", state, (slim_point){x, y}, stroked[i], size, strokes[s], plain);
                x += size + kGap;
            }
        }
    }
    y += 16 + kGap;
    /* Lines, arcs, both kinds of Bézier curve and every tag lucide uses, then
     * the shapes with a fill of their own, a stroke off the grid, and the
     * deck's own glyph: in a solid ink and in a sheer one. */
    static const char *const shapes[] = {
        "Check",    "X",       "ChevronRight", "Settings", "Bot",      "Pencil",   "GitBranch",
        "Folder",   "Flame",   "Database",     "Package",  "Inbox",    "Navigation", "SprayCan",
        "Search",   "Feather", "Ellipsis",     "Palette",  "Tag",      "KeyRound", "SaveOff",
        "operator",
    };
    for (int ink = 0; ink < 2; ink++) {
        x = kMargin;
        for (size_t i = 0; i < sizeof(shapes) / sizeof(shapes[0]); i++) {
            put_icon(&page, ink ? "sheer" : "shapes", shapes[i], (slim_point){x, y}, shapes[i], 16,
                     SLIM_ICON_STROKE, ink ? sheer : plain);
            x += 16 + kGap;
        }
        y += 16 + kGap;
    }
    /* Boxes off the whole point, as an icon centred in a control's is. */
    static const slim_point off[] = {{0.25f, 0}, {0.5f, 0}, {0.75f, 0}, {0, 0.25f}, {0, 0.5f}, {0.375f, 0.625f}};
    x = kMargin;
    for (size_t i = 0; i < sizeof(off) / sizeof(off[0]); i++) {
        snprintf(state, sizeof(state), "%g-%g", (double)off[i].x, (double)off[i].y);
        put_icon(&page, "placed", state, (slim_point){x + off[i].x, y + off[i].y}, "Folder", 14,
                 SLIM_ICON_STROKE, plain);
        x += 14 + kGap;
    }
}

/* ---- wrapped-text --------------------------------------------------------- */

/* A text style a page sets, its font by the token that names it or by its own name. */
typedef struct {
    const char *name, *family;
    float size;
    int weight;
    float tracking, line_height;
} wrap_style;

/* Wraps `text` in `s` at `width`, draws it at `at` and records it. */
static slim_rect put_wrapped(slim_display_list *list, slim_ui *ui, slim_page_states *states, const char *name,
                             slim_point at, const wrap_style *s, float width, const char *text) {
    static const char *const ink = "tug7-element-global-text-normal-default-rest";
    const slim_token *family = slim_token_get(ui->theme, s->family);
    const slim_text_style style = {family ? family->string : s->family, s->size, s->weight, s->tracking,
                                   s->line_height};
    slim_wrapped_text wrapped;
    if (!slim_wrap(ui, &style, text, width, &wrapped)) {
        return (slim_rect){at.x, at.y, 0, 0};
    }
    const slim_id id = slim_id_index(slim_id_child(slim_id_child(slim_id_root(), "wrapped-text"), name),
                                     (uint32_t)width);
    const slim_rect box = slim_wrapped_text_draw(list, id, at, &style,
                                                 slim_token_color(ui->theme, ink, slim_rgba(1, 0, 1, 1)), &wrapped);
    slim_wrapped_text_free(&wrapped);
    char spec[1024], json[512];
    snprintf(spec, sizeof(spec),
             "{\"c\":\"wrapped-text\",\"text\":%s,\"max\":%g,\"family\":\"%s\",\"size\":%g,\"weight\":%d,"
             "\"tracking\":%g,\"lineHeight\":%g,\"ink\":\"%s\"}",
             json_text(json, sizeof(json), text), (double)width, s->family, (double)s->size, s->weight,
             (double)s->tracking, (double)s->line_height, ink);
    mark(states, box, spec, "wrapped-text/%s/%g", name, (double)width);
    return box;
}

/* Text broken into lines as WebKit breaks it: each kind of text at a tooltip's
 * width, at a narrow one and at one most words are too long for, then one text
 * in each style a tooltip sets. */
static void build_wrapped_text(slim_display_list *list, slim_ui *ui, float width, float height,
                               slim_page_states *states) {
    (void)width;
    (void)height;
    static const struct {
        const char *name, *text;
    } texts[] = {
        {"words", "Commit every change in this project, with the message drafted from the conversation"},
        {"path", "/Users/me/src/tug/tugdeck/src/components/tugways/tug-tooltip.tsx"},
        {"command", "just app-test tests/app-test/at0287-copy.test.ts --theme=ironclad -v -1 (or 2-3)"},
        {"url", "https://example.com/docs/search?q=line-breaking&lang=en#top"},
        {"forced", "First line\nSecond line, long enough to wrap again\n\nAfter an empty line\n"},
        {"spaces", "  Runs   of \t spaces  collapse \n  and the ends of lines  are trimmed "},
        {"beyond-ascii", "Déjà vu — naïve café-crème… “quoted” (déjà/vu)—50\u00a0% – übermäßig"},
        {"japanese", "変更をすべて記録します。「引用」も、句読点も行頭に来ません。"},
    };
    static const float widths[] = {278, 120, 47.3f};
    static const wrap_style body = {"body", "tug-font-family-sans", 12, 400, 0, 16.8f};
    /* The deck draws Japanese in IBM Plex Sans JP, from web fonts cut into
     * pieces slim does not load. This one is the system's, so both sides have
     * it and what is judged is where the lines break. It is not Hiragino,
     * whose descent WebKit replaces with one of its own. */
    static const wrap_style japanese = {"japanese", "Arial Unicode MS", 12, 400, 0, 16.8f};
    float y = kMargin;
    for (size_t t = 0; t < sizeof(texts) / sizeof(texts[0]); t++) {
        float x = kMargin, tallest = 0;
        for (size_t w = 0; w < sizeof(widths) / sizeof(widths[0]); w++) {
            const slim_rect box =
                put_wrapped(list, ui, states, texts[t].name, (slim_point){x, y},
                            strcmp(texts[t].name, "japanese") == 0 ? &japanese : &body, widths[w], texts[t].text);
            tallest = box.h > tallest ? box.h : tallest;
            x += roundf(widths[w]) + kGap;
        }
        y += tallest + kGap;
    }
    static const wrap_style styles[] = {
        {"title", "tug-font-family-sans", 13, 600, 0, 18.2f},
        {"small", "tug-font-family-sans", 11, 400, 0, 15.4f},
        {"mono", "tug-font-family-mono", 11, 400, 0, 15.4f},
        {"tracked", "tug-font-family-sans", 12, 500, 0.72f, 14},
    };
    y = kMargin;
    for (size_t s = 0; s < sizeof(styles) / sizeof(styles[0]); s++) {
        const slim_rect box = put_wrapped(list, ui, states, styles[s].name, (slim_point){540, y}, &styles[s], 200,
                                          "Rename the file src/lib/first-official-draft.ts to match what it holds");
        y += box.h + kGap;
    }
}

/* ---- tooltip -------------------------------------------------------------- */

#define FACTS(rows) \
    { .facts = (rows), .fact_count = (int)(sizeof(rows) / sizeof((rows)[0])) }

/* Tooltips standing still: text, badges and blocks of facts, wrapped and not,
 * with the arrow on every side and at an edge's middle and either end. */
static void build_tooltip(slim_display_list *list, slim_ui *ui, float width, float height,
                          slim_page_states *marks) {
    (void)width;
    (void)height;
    static const char *const long_text =
        "Commit every change in this project, with the message drafted from the conversation";
    static const slim_fact session[] = {
        {.kind = SLIM_FACT_TITLE, .text = "tug:mighty-cabin"},
        {.kind = SLIM_FACT_SECONDARY, .text = "Tooltips drawn by slak"},
        {.kind = SLIM_FACT_MONO, .text = "048e4155-f644-46f7-a839-d22ac02a564f"},
    };
    static const slim_fact file[] = {
        {.kind = SLIM_FACT_MONO, .text = "src/lib/digest-store.ts → src/lib/model-store.ts"},
        {.kind = SLIM_FACT_SECONDARY, .text = "renamed"},
    };
    static const slim_tooltip_file few[] = {
        {SLIM_FILE_NEW, "tugslim/core/components/slim_tooltip.c", 340, 0},
        {SLIM_FILE_CHANGED, "Justfile", 4, 12},
        {SLIM_FILE_DELETED, "tugslim/old.c", 0, 1208},
    };
    static const slim_fact commit[] = {
        {.kind = SLIM_FACT_TITLE, .text = "Draw a tooltip in slim"},
        {.kind = SLIM_FACT_SECONDARY, .text = "Ada Lovelace · 2026-12-22 18:02:10"},
        {.kind = SLIM_FACT_MONO, .text = "ee78030fb271d6da184d89ab067c3dfa3c976107"},
        {.kind = SLIM_FACT_SUMMARY, .text = "3 files changed, +344 −1220"},
        {.kind = SLIM_FACT_FILES, .files = few, .file_count = 3},
    };
    static const slim_tooltip_file wide[] = {
        {SLIM_FILE_CHANGED, "tugdeck/src/components/tugways/cards/blocks/ask-user-question-tool-block.tsx", 12, 3},
        {SLIM_FILE_CHANGED, "tugdeck/src/slim-oracle.tsx", 1, 1},
        {SLIM_FILE_NEW, "tests/app-test/at0287-copy-a-long-selection-from-the-transcript.test.ts", 1040, 0},
    };
    static const slim_fact wrapped[] = {
        {.kind = SLIM_FACT_TITLE,
         .text = "Keep every edit in long diff lines, and say how many were left out of the message it drafts"},
        {.kind = SLIM_FACT_SECONDARY,
         .text = "A description longer than the block is wide, which goes on to a second line of its own"},
        {.kind = SLIM_FACT_SUMMARY, .text = "14 files changed, +1053 −4"},
        {.kind = SLIM_FACT_FILES, .files = wide, .file_count = 3, .more = 11},
    };
    /* `along` is where the arrow stands: a share of its edge, or when over 1
     * the points from the edge's start. */
    static const struct {
        const char *name;
        slim_tooltip tip;
        slim_side side;
        float along;
        slim_point at;
    } tips[] = {
        {"text", {.text = "Close"}, SLIM_SIDE_NONE, 0, {32, 32}},
        {"shortcut", {.text = "Save document", .shortcut = "⌘S"}, SLIM_SIDE_NONE, 0, {130, 32}},
        {"shortcut-alone", {.shortcut = "⇧⌘F"}, SLIM_SIDE_NONE, 0, {330, 32}},
        {"top", {.text = "New workspace"}, SLIM_SIDE_TOP, 0.5f, {430, 32}},
        {"right", {.text = "New workspace"}, SLIM_SIDE_RIGHT, 0.5f, {590, 32}},
        {"bottom", {.text = "New workspace"}, SLIM_SIDE_BOTTOM, 0.5f, {750, 32}},
        {"left", {.text = "New workspace"}, SLIM_SIDE_LEFT, 0.5f, {910, 32}},
        {"wrapped", {.text = long_text}, SLIM_SIDE_NONE, 0, {32, 110}},
        {"wrapped-shortcut", {.text = long_text, .shortcut = "⌘K"}, SLIM_SIDE_TOP, 0.5f, {390, 110}},
        {"path",
         {.text = "/Users/me/src/tug/tugdeck/src/components/tugways/tug-tooltip.tsx"},
         SLIM_SIDE_BOTTOM, 0.5f, {750, 110}},
        {"top-start", {.text = "Move to workspace"}, SLIM_SIDE_TOP, 14, {32, 200}},
        {"bottom-end", {.text = "Move to workspace"}, SLIM_SIDE_BOTTOM, 100, {200, 200}},
        {"right-start", {.text = long_text}, SLIM_SIDE_RIGHT, 13, {390, 200}},
        {"left-end", {.text = long_text}, SLIM_SIDE_LEFT, 30, {750, 200}},
        {"session", FACTS(session), SLIM_SIDE_NONE, 0, {32, 290}},
        {"file", FACTS(file), SLIM_SIDE_TOP, 0.5f, {350, 290}},
        /* Off the whole point, as one placed against a part may be. */
        {"placed", {.text = "Pin the sidebar", .shortcut = "⌘P"}, SLIM_SIDE_TOP, 40, {830.375f, 290.625f}},
        {"commit", FACTS(commit), SLIM_SIDE_NONE, 0, {32, 400}},
        {"facts-wrapped", FACTS(wrapped), SLIM_SIDE_RIGHT, 0.5f, {520, 400}},
    };
    const slim_id page = slim_id_child(slim_id_root(), "tooltip");
    for (size_t i = 0; i < sizeof(tips) / sizeof(tips[0]); i++) {
        const slim_rect box = slim_tooltip_measure(ui, &tips[i].tip, tips[i].side).bubble;
        const bool across = tips[i].side == SLIM_SIDE_TOP || tips[i].side == SLIM_SIDE_BOTTOM;
        const float edge = across ? box.w : box.h, along = tips[i].along;
        const slim_tooltip_arrow arrow = {tips[i].side, along > 1 ? along : edge * along};
        const slim_rect r =
            slim_tooltip_draw(list, ui, slim_id_child(page, tips[i].name), tips[i].at, &tips[i].tip, arrow);
        char spec[2048];
        mark(marks, r, spec_tooltip(spec, sizeof(spec), &tips[i].tip, arrow), "tooltip/%s", tips[i].name);
    }
}

/* ---- symbols -------------------------------------------------------------- */

/* The box a symbol takes where an icon would stand in `icon`. */
static slim_rect symbol_box(slim_rect icon) {
    const float side = icon.w * SLIM_SYMBOL_BOX, out = (side - icon.w) / 2;
    return (slim_rect){icon.x - out, icon.y - out, side, side};
}

/* The system's symbols, each beneath the lucide icon that says the same, at
 * every size, then in every weight. The deck draws no symbols, so this page is
 * for looking at and the pixel oracle leaves it out. */
static void build_symbols(slim_display_list *list, slim_ui *ui, float width, float height,
                          slim_page_states *marks) {
    (void)width;
    (void)height;
    static const struct {
        const char *icon, *symbol;
    } pairs[] = {
        {"X", "xmark"},
        {"Check", "checkmark"},
        {"Plus", "plus"},
        {"ChevronRight", "chevron.right"},
        {"Ellipsis", "ellipsis"},
        {"Search", "magnifyingglass"},
        {"Eye", "eye"},
        {"Pencil", "pencil"},
        {"Trash2", "trash"},
        {"Folder", "folder"},
        {"FolderPlus", "folder.badge.plus"},
        {"File", "doc"},
        {"Settings", "gearshape"},
        {"Star", "star"},
        {"Heart", "heart"},
        {"Bell", "bell"},
        {"Lock", "lock"},
        {"Info", "info.circle"},
        {"CircleAlert", "exclamationmark.circle"},
        {"Globe", "globe"},
    };
    static const float sizes[] = {12, 14, 16, 20, 24, 32};
    const size_t pair_count = sizeof(pairs) / sizeof(pairs[0]);
    static const char *const kLabelFont = "IBM Plex Sans";
    const float label = 80, cell = 44;
    slim_id page = slim_id_child(slim_id_root(), "symbols");
    slim_color ink = slim_token_color(ui->theme, "tug7-element-global-text-normal-default-rest",
                                      slim_rgba(1, 0, 1, 1));
    char state[64], spec[320];
    float y = kMargin;
    for (size_t s = 0; s < sizeof(sizes) / sizeof(sizes[0]); s++) {
        const float size = sizes[s];
        slim_id row = slim_id_index(slim_id_child(page, "sizes"), (uint32_t)s);
        snprintf(state, sizeof(state), "%g pt", (double)size);
        slim_dl_text(list, slim_id_child(row, "label"), (slim_point){kMargin, y + size + 6}, kLabelFont, 12,
                     400, ink, state);
        for (size_t i = 0; i < pair_count; i++) {
            const float x = kMargin + label + (float)i * cell;
            slim_rect above = {x, y, size, size};
            slim_rect below = symbol_box((slim_rect){x, y + size + 6, size, size});
            slim_dl_icon(list, slim_id_child(row, pairs[i].icon), above, pairs[i].icon, SLIM_ICON_STROKE, ink);
            slim_dl_symbol(list, slim_id_child(row, pairs[i].symbol), below, pairs[i].symbol,
                           size * SLIM_SYMBOL_SIZE, SLIM_SYMBOL_WEIGHT, ink);
            snprintf(spec, sizeof(spec), "{\"c\":\"symbols\",\"name\":\"%s\",\"box\":%g}", pairs[i].symbol,
                     (double)size);
            mark(marks, below, spec, "symbols/%g/%s", (double)size, pairs[i].symbol);
        }
        y += 2 * size + 6 + kGap;
    }
    for (int weight = 100; weight <= 900; weight += 100) {
        slim_id row = slim_id_index(slim_id_child(page, "weights"), (uint32_t)weight);
        snprintf(state, sizeof(state), "weight %d", weight);
        slim_dl_text(list, slim_id_child(row, "label"), (slim_point){kMargin, y + 12}, kLabelFont, 12, 400, ink,
                     state);
        for (size_t i = 0; i < pair_count; i++) {
            slim_rect box = symbol_box((slim_rect){kMargin + label + (float)i * cell, y, 16, 16});
            slim_dl_symbol(list, slim_id_child(row, pairs[i].symbol), box, pairs[i].symbol,
                           16 * SLIM_SYMBOL_SIZE, weight, ink);
            snprintf(spec, sizeof(spec), "{\"c\":\"symbols\",\"name\":\"%s\",\"weight\":%d}", pairs[i].symbol,
                     weight);
            mark(marks, box, spec, "symbols/weight-%d/%s", weight, pairs[i].symbol);
        }
        y += 16 + 8;
    }
}

const slim_page slim_pages[] = {
    {"pipelines", "one quad, one shadow and one line of text", 400, 170,
     "tug7-surface-global-primary-normal-default-rest", build_pipelines},
    {"push-button", "emphasis × pointer, roles, sizes, a toggle and plain case, then with icons", 800, 720,
     "tug7-surface-global-primary-normal-default-rest", build_push_button},
    {"popup-button", "every size at rest, hovered, pressed and disabled, and held to its widest label", 700, 270,
     "tug7-surface-global-primary-normal-default-rest", build_popup_button},
    {"switch", "off and on at rest, hovered and disabled, sizes, labels", 560, 190,
     "tug7-surface-global-primary-normal-default-rest", build_switch},
    {"chip", "four chips, and three with a ✕ under each pointer", 420, 108, "tug7-surface-global-primary-normal-default-rest", build_chip},
    {"badge", "emphasis × role, sizes, disabled and with an icon", 600, 380,
     "tug7-surface-global-primary-normal-default-rest", build_badge},
    {"list-row", "flush and pill, at rest, hovered, pressed, selected and with an icon", 760, 640,
     "tug7-surface-global-primary-normal-default-rest", build_list_row},
    {"segmented-control", "rest, hovered, disabled, every size and with icons", 900, 430,
     "tug7-surface-global-primary-normal-default-rest", build_segmented_control},
    {"text-field", "every look in every state, sizes, a long value and the weight knob", 1040, 400,
     "tug7-surface-global-primary-normal-default-rest", build_text_field},
    {"menu", "open menus at rest: every part, highlighted, disabled, checked and with submenus", 1060, 680,
     "tug7-surface-global-primary-normal-default-rest", build_menu},
    {"tooltip", "tooltips at rest: text, badges and blocks of facts, with the arrow on every side", 1100, 660,
     "tug7-surface-global-primary-normal-default-rest", build_tooltip},
    {"icon", "bare icons: sizes, stroke widths, every shape, a sheer ink, places off the point", 800, 300,
     "tug7-surface-global-primary-normal-default-rest", build_icon},
    {"wrapped-text", "words, a path, a command, forced lines and text beyond ASCII, at three widths", 770, 2000,
     "tug7-surface-global-primary-normal-default-rest", build_wrapped_text},
    {"symbols", "the system's symbols beneath lucide's icons at each size, and in each weight", 1000, 640,
     "tug7-surface-global-primary-normal-default-rest", build_symbols},
    {0},
};

const slim_page *slim_page_named(const char *name) {
    for (const slim_page *p = slim_pages; p->name; p++) {
        if (strcmp(p->name, name) == 0) {
            return p;
        }
    }
    return NULL;
}
