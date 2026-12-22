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

#include <stdarg.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "slim_components.h"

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
        if (*c == '"' || *c == '\\') {
            out[at++] = '\\';
        }
        out[at++] = *c;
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
    char label[64];
    snprintf(out, n,
             "{\"c\":\"push-button\",\"label\":%s,\"emphasis\":\"%s\",\"role\":\"%s\","
             "\"size\":\"%s\",\"pointer\":\"%s\",\"disabled\":%s,\"toggle\":%s,\"on\":%s,"
             "\"plain\":%s}",
             json_text(label, sizeof(label), b->label), slim_emphasis_name(b->emphasis),
             slim_role_name(b->role), slim_size_name(b->size), pointer_name(b->pointer),
             json_bool(b->disabled), json_bool(b->toggle), json_bool(b->on),
             json_bool(b->plain_case));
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
    snprintf(out, n, "{\"c\":\"chip\",\"label\":%s}", json_text(label, sizeof(label), c->label));
    return out;
}

static const char *spec_badge(char *out, size_t n, const slim_badge *b) {
    char label[64];
    snprintf(out, n,
             "{\"c\":\"badge\",\"label\":%s,\"emphasis\":\"%s\",\"role\":\"%s\",\"size\":\"%s\","
             "\"disabled\":%s}",
             json_text(label, sizeof(label), b->label), slim_emphasis_name(b->emphasis),
             slim_role_name(b->role), slim_size_name(b->size), json_bool(b->disabled));
    return out;
}

static const char *spec_list_row(char *out, size_t n, const slim_list_row *row) {
    char title[96], subtitle[96];
    snprintf(out, n,
             "{\"c\":\"list-row\",\"title\":%s,\"subtitle\":%s,\"variant\":\"%s\",\"selected\":%s,"
             "\"pointer\":\"%s\"}",
             json_text(title, sizeof(title), row->title),
             json_text(subtitle, sizeof(subtitle), row->subtitle),
             row->variant == SLIM_LIST_ROW_PILL ? "pill" : "flush", json_bool(row->selected),
             pointer_name(row->pointer));
    return out;
}

static const char *spec_segmented(char *out, size_t n, const slim_segmented_control *c) {
    char items[128] = "", item[32];
    for (int i = 0; i < c->count; i++) {
        size_t used = strlen(items);
        snprintf(items + used, sizeof(items) - used, "%s%s", i ? "," : "",
                 json_text(item, sizeof(item), c->items[i]));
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
    }
}

/* ---- segmented-control ---------------------------------------------------- */

static void build_segmented_control(slim_display_list *list, slim_ui *ui, float width,
                                    float height, slim_page_states *marks) {
    (void)width;
    (void)height;
    slim_id page = slim_id_child(slim_id_root(), "segmented-control");
    static const char *const items[] = {"Day", "Week", "Month"};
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
        y += r.h + 12;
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

const slim_page slim_pages[] = {
    {"pipelines", "one quad, one shadow and one line of text", 400, 170,
     "tug7-surface-global-primary-normal-default-rest", build_pipelines},
    {"push-button", "emphasis × pointer, roles, sizes, a toggle and plain case", 560, 360,
     "tug7-surface-global-primary-normal-default-rest", build_push_button},
    {"switch", "off and on at rest, hovered and disabled, sizes, labels", 560, 190,
     "tug7-surface-global-primary-normal-default-rest", build_switch},
    {"chip", "four chips", 420, 72, "tug7-surface-global-primary-normal-default-rest", build_chip},
    {"badge", "emphasis × role, sizes and disabled", 560, 270,
     "tug7-surface-global-primary-normal-default-rest", build_badge},
    {"list-row", "flush and pill, at rest, hovered, pressed and selected", 760, 420,
     "tug7-surface-global-primary-normal-default-rest", build_list_row},
    {"segmented-control", "rest, hovered, disabled and every size", 820, 330,
     "tug7-surface-global-primary-normal-default-rest", build_segmented_control},
    {"text-field", "every look in every state, sizes, a long value and the weight knob", 1040, 400,
     "tug7-surface-global-primary-normal-default-rest", build_text_field},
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
