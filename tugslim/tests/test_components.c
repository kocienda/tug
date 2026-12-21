/*
 * test_components.c — the six primitives, read back from their lists.
 *
 * A fixed-advance measurer (every character half an em wide, plus its
 * tracking; ascent 0.8 em, descent 0.2 em) makes each primitive's geometry
 * exact, so a case states the box the stylesheet's rules give and the tokens
 * each part is painted with, and checks the list says the same.
 */
#include <math.h>
#include <stdio.h>
#include <string.h>

#include "pages.h"
#include "slim_components.h"
#include "slim_test.h"

static slim_text_metrics fixed_measure(void *ctx, const char *family, float size, int weight,
                                       float tracking, const char *utf8) {
    (void)ctx;
    (void)family;
    (void)weight;
    float n = (float)strlen(utf8);
    return (slim_text_metrics){n * (0.5f * size + tracking), 0.8f * size, 0.2f * size, 0, 0};
}

static const slim_measurer kFixed = {fixed_measure, NULL};

static bool close_to(float a, float b) { return fabsf(a - b) < 0.01f; }

/* A length as a laid-out box holds it: in 1/64 px, truncated. */
static float unit(float v) { return truncf(v * 64) / 64; }

/* A text width as a box holds it: in 1/64 px, rounded up. */
static float laid(float w) { return ceilf(w * 64) / 64; }

static bool same_color(slim_color a, slim_color b) {
    return close_to(a.r, b.r) && close_to(a.g, b.g) && close_to(a.b, b.b) && close_to(a.a, b.a);
}

/* A theme colour as the table holds it: extended sRGB, what a mix reads. */
static slim_color raw_token(const slim_theme *t, const char *name) {
    return slim_token_color(t, name, slim_rgba(1, 0, 1, 1));
}

/* A theme colour as a display list holds it once drawn: clipped to sRGB. */
static slim_color token(const slim_theme *t, const char *name) {
    slim_color c = raw_token(t, name);
    c.r = fminf(fmaxf(c.r, 0), 1);
    c.g = fminf(fmaxf(c.g, 0), 1);
    c.b = fminf(fmaxf(c.b, 0), 1);
    return c;
}

static const slim_theme *ironclad(void) { return slim_theme_named("ironclad"); }

static void push_button_geometry_and_paint(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    slim_push_button b = {
        .label = "Save",
        .emphasis = SLIM_EMPHASIS_OUTLINED,
        .role = SLIM_ROLE_ACTION,
        .size = SLIM_SIZE_MD,
    };
    slim_id id = slim_id_child(slim_id_root(), "save");
    slim_rect r = slim_push_button_draw(&dl, &ui, id, (slim_point){10, 20}, &b);
    SLIM_CHECK(ui.missing == 0);
    /* 12px label, 0.06em tracking: 4 × (6 + 0.72); 20px padding each side; 1px border. */
    float label_w = laid(4 * (6 + 0.72f));
    SLIM_CHECK_MSG(close_to(r.w, label_w + 40 + 2), "width is label + padding + border");
    SLIM_CHECK_MSG(close_to(r.h, 32), "height is the md token, border-box");
    const slim_element *q = slim_dl_find(&dl, id);
    SLIM_CHECK(q && q->kind == SLIM_EL_QUAD);
    SLIM_CHECK(close_to(q->quad.radii.tl, 8));
    SLIM_CHECK(same_color(q->quad.fill,
                          token(ironclad(), "tug7-surface-control-primary-outlined-action-rest")));
    SLIM_CHECK(same_color(q->quad.border,
                          token(ironclad(), "tug7-element-control-border-outlined-action-rest")));
    const slim_element *t = slim_dl_find(&dl, slim_id_child(id, "label"));
    SLIM_CHECK(t && t->kind == SLIM_EL_TEXT);
    SLIM_CHECK_MSG(strcmp(slim_dl_string(&dl, t->text.text), "SAVE") == 0, "uppercased");
    SLIM_CHECK(close_to(t->text.tracking, 0.72f));
    SLIM_CHECK(t->text.weight == 600);
    SLIM_CHECK_MSG(close_to(t->text.origin.x, 10 + 1 + 20), "label starts after border and padding");
    /* Centred: the content box is 30 tall from y=21; the line is 12 (9.6 up, 2.4 down). */
    SLIM_CHECK(close_to(t->text.origin.y, 21 + (30 - 12) / 2.0f + 9.6f));
    slim_dl_free(&dl);
}

static void push_button_disabled_filled_falls_back(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    slim_push_button b = {
        .label = "Go",
        .emphasis = SLIM_EMPHASIS_FILLED,
        .role = SLIM_ROLE_ACCENT,
        .size = SLIM_SIZE_MD,
        .pointer = SLIM_POINTER_HOVER,
        .disabled = true,
    };
    slim_push_button_draw(&dl, &ui, 7, (slim_point){0, 0}, &b);
    SLIM_CHECK(ui.missing == 0);
    float opacity = slim_token_number(ironclad(), "tugx-control-disabled-opacity", -1);
    slim_color want = token(ironclad(), "tug7-surface-control-primary-outlined-accent-rest");
    want.a *= opacity;
    SLIM_CHECK_MSG(same_color(slim_dl_find(&dl, 7)->quad.fill, want),
                   "a disabled filled button rests in its role's outlined look, faded");
    slim_dl_free(&dl);
}

static void push_button_toggle_on_is_tinted_accent(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    slim_push_button b = {
        .label = "Wrap",
        .emphasis = SLIM_EMPHASIS_OUTLINED,
        .role = SLIM_ROLE_ACTION,
        .size = SLIM_SIZE_SM,
        .toggle = true,
        .on = true,
    };
    slim_rect r = slim_push_button_draw(&dl, &ui, 3, (slim_point){0, 0}, &b);
    SLIM_CHECK(close_to(r.h, 28));
    SLIM_CHECK(same_color(slim_dl_find(&dl, 3)->quad.fill,
                          token(ironclad(), "tug7-surface-control-primary-tinted-accent-rest")));
    slim_dl_free(&dl);
}

static void switch_track_and_thumb(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    for (int on = 0; on < 2; on++) {
        slim_dl_reset(&dl);
        slim_switch sw = {.size = SLIM_SIZE_MD, .on = on};
        slim_rect r = slim_switch_draw(&dl, &ui, 9, (slim_point){100, 50}, &sw);
        SLIM_CHECK(ui.missing == 0);
        SLIM_CHECK_MSG(close_to(r.w, 36) && close_to(r.h, 22), "36 wide, thumb + padding + border tall");
        const slim_element *track = slim_dl_find(&dl, 9);
        const slim_element *thumb = slim_dl_find(&dl, slim_id_child(9, "thumb"));
        SLIM_CHECK(track && thumb);
        SLIM_CHECK(close_to(track->quad.radii.tl, 11));
        SLIM_CHECK_MSG(close_to(thumb->quad.rect.x, 103 + (on ? 16 : 0)),
                       "the thumb sits at the padding edge and slides its own width");
        SLIM_CHECK(close_to(thumb->quad.rect.y, 53) && close_to(thumb->quad.rect.w, 16));
        if (on) {
            SLIM_CHECK(same_color(track->quad.fill,
                                  token(ironclad(), "tug7-surface-toggle-track-normal-on-rest")));
            SLIM_CHECK(same_color(thumb->quad.fill,
                                  token(ironclad(), "tug7-element-toggle-thumb-normal-on-rest")));
        } else {
            SLIM_CHECK_MSG(track->quad.fill.a == 0, "an off track is transparent");
            SLIM_CHECK(same_color(track->quad.border,
                                  token(ironclad(), "tug7-surface-toggle-track-normal-off-rest")));
        }
    }
    slim_dl_free(&dl);
}

/* A press over the switch draws its pressed look, on and off, from the
 * pressed tokens: the census found NSSwitch draws one (READING.md). */
static void switch_draws_its_press(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    slim_switch on = {.size = SLIM_SIZE_MD, .on = true, .pointer = SLIM_POINTER_ACTIVE};
    slim_switch_draw(&dl, &ui, 9, (slim_point){0, 0}, &on);
    SLIM_CHECK(ui.missing == 0);
    SLIM_CHECK(same_color(slim_dl_find(&dl, 9)->quad.fill,
                          token(ironclad(), "tug7-surface-toggle-track-normal-on-active")));
    slim_dl_reset(&dl);
    slim_switch danger = {.size = SLIM_SIZE_MD, .on = true, .tone = "danger", .pointer = SLIM_POINTER_ACTIVE};
    slim_switch_draw(&dl, &ui, 9, (slim_point){0, 0}, &danger);
    SLIM_CHECK_MSG(same_color(slim_dl_find(&dl, 9)->quad.fill,
                              token(ironclad(), "tug7-surface-toggle-track-normal-danger-active")),
                   "a role's track has its own pressed colour");
    slim_dl_reset(&dl);
    slim_switch off = {.size = SLIM_SIZE_MD, .pointer = SLIM_POINTER_ACTIVE};
    slim_switch_draw(&dl, &ui, 9, (slim_point){0, 0}, &off);
    SLIM_CHECK(same_color(slim_dl_find(&dl, 9)->quad.border,
                          token(ironclad(), "tug7-surface-toggle-track-normal-off-active")));
    slim_dl_reset(&dl);
    slim_switch hover = {.size = SLIM_SIZE_MD, .pointer = SLIM_POINTER_HOVER};
    slim_switch_draw(&dl, &ui, 9, (slim_point){0, 0}, &hover);
    SLIM_CHECK_MSG(same_color(slim_dl_find(&dl, 9)->quad.border,
                              token(ironclad(), "tug7-surface-toggle-track-normal-off-hover")),
                   "a pointer over the switch, not pressing, draws hover");
    slim_dl_reset(&dl);
    slim_switch disabled = {.size = SLIM_SIZE_MD, .on = true, .disabled = true, .pointer = SLIM_POINTER_ACTIVE};
    slim_switch_draw(&dl, &ui, 9, (slim_point){0, 0}, &disabled);
    SLIM_CHECK_MSG(same_color(slim_dl_find(&dl, 9)->quad.fill,
                              token(ironclad(), "tug7-surface-toggle-track-normal-on-disabled")),
                   "a disabled switch draws disabled, pressed or not");
    slim_dl_free(&dl);
}

static void switch_label_sits_beside(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    slim_switch sw = {.label = "Wrap", .size = SLIM_SIZE_MD};
    slim_rect r = slim_switch_draw(&dl, &ui, 4, (slim_point){0, 0}, &sw);
    const slim_element *label = slim_dl_find(&dl, slim_id_child(4, "label"));
    SLIM_CHECK(label && label->kind == SLIM_EL_TEXT);
    SLIM_CHECK_MSG(close_to(label->text.origin.x, 36 + 8), "an 8px gap after the track");
    SLIM_CHECK(close_to(r.w, 36 + 8 + laid(4 * (6.5f + 0.13f))));
    SLIM_CHECK_MSG(close_to(r.h, 22), "a 13px label's 18.2px line is shorter than the track");
    slim_dl_free(&dl);
}

static void chip_wash_and_hairline(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    slim_chip c = {.label = "main"};
    slim_rect r = slim_chip_draw(&dl, &ui, 5, (slim_point){0, 0}, &c);
    SLIM_CHECK(ui.missing == 0);
    SLIM_CHECK_MSG(close_to(r.w, 4 * 6.5f + 12) && close_to(r.h, 13 + 2),
                   "1px by 6px of padding around a normal line");
    const slim_element *q = slim_dl_find(&dl, 5);
    slim_color bg = raw_token(ironclad(), "tugx-chip-bg");
    slim_color wash = raw_token(ironclad(), "tugx-chip-wash");
    /* color-mix(in srgb) interpolates premultiplied: the surface may be
     * translucent, and its alpha weights its hue. */
    float a = wash.a * 0.09f + bg.a * 0.91f;
    slim_color want = {
        (wash.r * wash.a * 0.09f + bg.r * bg.a * 0.91f) / a,
        (wash.g * wash.a * 0.09f + bg.g * bg.a * 0.91f) / a,
        (wash.b * wash.a * 0.09f + bg.b * bg.a * 0.91f) / a,
        a,
    };
    SLIM_CHECK_MSG(same_color(q->quad.fill, want), "a 9% wash over the atom surface");
    SLIM_CHECK(close_to(q->quad.border.a, token(ironclad(), "tugx-chip-border").a * 0.32f));
    SLIM_CHECK(close_to(q->quad.radii.tl, 3));
    slim_dl_free(&dl);
}

static void badge_slots_and_box(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    slim_badge tinted = {
        .label = "ok",
        .emphasis = SLIM_EMPHASIS_TINTED,
        .role = SLIM_ROLE_ACTION,
        .size = SLIM_SIZE_MD,
    };
    slim_rect r = slim_badge_draw(&dl, &ui, 1, (slim_point){0, 0}, &tinted);
    SLIM_CHECK_MSG(close_to(r.h, 26 + 2), "content-box: the md height plus the border");
    SLIM_CHECK(close_to(r.w, 2 * 6 + 20 + 2));
    SLIM_CHECK(same_color(slim_dl_find(&dl, 1)->quad.fill,
                          token(ironclad(), "tug7-surface-badge-primary-tinted-action-rest")));
    slim_badge filled = tinted;
    filled.emphasis = SLIM_EMPHASIS_FILLED;
    slim_badge_draw(&dl, &ui, 2, (slim_point){0, 40}, &filled);
    SLIM_CHECK_MSG(same_color(slim_dl_find(&dl, 2)->quad.fill,
                              token(ironclad(), "tug7-surface-control-primary-filled-action-rest")),
                   "a filled badge reads the control slot");
    SLIM_CHECK(ui.missing == 0);
    slim_dl_free(&dl);
}

static void list_row_layers(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    slim_list_row row = {
        .title = "Title",
        .subtitle = "Subtitle",
        .variant = SLIM_LIST_ROW_FLUSH,
    };
    slim_rect r = slim_list_row_draw(&dl, &ui, 8, (slim_point){0, 0}, 300, &row);
    SLIM_CHECK(ui.missing == 0);
    /* Each label's 1.4 em line is held in layout units: 19.6 is 19.59375, 18.2 is 18.1875. */
    SLIM_CHECK_MSG(r.h == 8 + unit(14 * 1.4f) + 2 + unit(13 * 1.4f) + 8, "padding, title, gap, subtitle");
    SLIM_CHECK_MSG(r.h == 8 + 19.59375f + 2 + 18.1875f + 8, "each label's height truncated to 1/64 px");
    SLIM_CHECK_MSG(slim_dl_find(&dl, 8)->quad.fill.a == 0, "a flush row at rest paints nothing");
    SLIM_CHECK(slim_dl_find(&dl, slim_id_child(8, "selection")) == NULL);
    const slim_element *title = slim_dl_find(&dl, slim_id_child(8, "title"));
    SLIM_CHECK_MSG(title->text.origin.x == unit(14 + 3.2f), "inline padding plus the gutter, on layout units");
    const slim_element *sub = slim_dl_find(&dl, slim_id_child(8, "subtitle"));
    SLIM_CHECK(same_color(sub->text.color,
                          token(ironclad(), "tug7-element-global-text-normal-muted-rest")));

    slim_dl_reset(&dl);
    row.selected = true;
    row.variant = SLIM_LIST_ROW_PILL;
    r = slim_list_row_draw(&dl, &ui, 8, (slim_point){0, 0}, 300, &row);
    SLIM_CHECK_MSG(same_color(slim_dl_find(&dl, 8)->quad.fill, token(ironclad(), "tugx-list-row-ground")),
                   "a selected row lays its ground");
    const slim_element *wash = slim_dl_find(&dl, slim_id_child(8, "selection"));
    SLIM_CHECK(wash && same_color(wash->quad.fill, token(ironclad(), "tugx-list-row-selected-bg")));
    SLIM_CHECK(close_to(slim_dl_find(&dl, 8)->quad.border_width, 1));
    SLIM_CHECK(r.h == 2 + 8 + unit(14 * 1.4f) + 2 + unit(13 * 1.4f) + 8);
    slim_dl_free(&dl);
}

static void segmented_control_equal_columns(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    static const char *const items[] = {"A", "Week", "Mo"};
    slim_segmented_control c = {
        .items = items,
        .count = 3,
        .selected = 1,
        .hovered = -1,
        .pressed = -1,
        .size = SLIM_SIZE_MD,
    };
    slim_id id = 77;
    slim_rect r = slim_segmented_control_draw(&dl, &ui, id, (slim_point){0, 0}, &c);
    SLIM_CHECK(ui.missing == 0);
    /* The widest label is 4 × 6.5; with 16px a side every column is 58. */
    float col = 4 * 6.5f + 32;
    SLIM_CHECK(close_to(r.w, 3 * col + 2 * 4 + 6));
    SLIM_CHECK(close_to(r.h, 30 + 6));
    const slim_element *pill = slim_dl_find(&dl, slim_id_child(slim_id_index(id, 1), "pill"));
    SLIM_CHECK_MSG(pill != NULL, "the selected segment paints its pill");
    SLIM_CHECK(close_to(pill->quad.rect.x, 3 + col + 4) && close_to(pill->quad.rect.w, col));
    SLIM_CHECK(close_to(pill->quad.radii.tl, 5));
    SLIM_CHECK(same_color(pill->quad.fill, token(ironclad(), "tug7-surface-toggle-primary-normal-on-rest")));
    SLIM_CHECK(slim_dl_find(&dl, slim_id_child(slim_id_index(id, 0), "pill")) == NULL);
    const slim_element *a = slim_dl_find(&dl, slim_id_child(slim_id_index(id, 0), "label"));
    SLIM_CHECK_MSG(close_to(a->text.origin.x, 3 + (col - 6.5f) / 2), "labels centre in their column");
    for (int i = 0; i < 3; i++) {
        SLIM_CHECK_MSG(slim_dl_find(&dl, slim_id_child(slim_id_index(id, i), "pipe")) == NULL,
                       "a selected middle segment hides both seams");
    }

    /* With the first selected, only the seam between the two unselected
     * segments carries the pipe: at the later one's left edge, inset an
     * eighth of its height top and bottom, in the border colour. */
    slim_dl_reset(&dl);
    c.selected = 0;
    slim_segmented_control_draw(&dl, &ui, id, (slim_point){0, 0}, &c);
    SLIM_CHECK(slim_dl_find(&dl, slim_id_child(slim_id_index(id, 1), "pipe")) == NULL);
    const slim_element *pipe = slim_dl_find(&dl, slim_id_child(slim_id_index(id, 2), "pipe"));
    SLIM_CHECK_MSG(pipe != NULL, "two unselected neighbours share a pipe");
    SLIM_CHECK(close_to(pipe->quad.rect.x, 3 + 2 * (col + 4)) && close_to(pipe->quad.rect.w, 1));
    SLIM_CHECK(close_to(pipe->quad.rect.y, 3 + 3.75f) && close_to(pipe->quad.rect.h, 30 - 7.5f));
    SLIM_CHECK(same_color(pipe->quad.fill, token(ironclad(), "tug7-element-segment-border-normal-plain-rest")));
    slim_dl_free(&dl);
}

/* A press over an unselected segment draws the pressed ink on the pressed
 * wash; the selected segment draws its pressed pill, and a disabled
 * group draws nothing pressed. */
static void segmented_control_draws_its_press(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    static const char *const items[] = {"Day", "Week", "Month"};
    slim_segmented_control c = {
        .items = items, .count = 3, .selected = 1, .hovered = 2, .pressed = 2, .size = SLIM_SIZE_MD};
    slim_id id = 5;
    slim_segmented_control_draw(&dl, &ui, id, (slim_point){0, 0}, &c);
    SLIM_CHECK(ui.missing == 0);
    const slim_element *pill = slim_dl_find(&dl, slim_id_child(slim_id_index(id, 2), "pill"));
    SLIM_CHECK_MSG(pill != NULL, "a pressed segment paints its wash");
    SLIM_CHECK(same_color(pill->quad.fill, token(ironclad(), "tug7-surface-segment-primary-normal-plain-active")));
    const slim_element *label = slim_dl_find(&dl, slim_id_child(slim_id_index(id, 2), "label"));
    SLIM_CHECK(same_color(label->text.color, token(ironclad(), "tug7-element-segment-text-normal-plain-active")));

    slim_dl_reset(&dl);
    c.pressed = 1;
    slim_segmented_control_draw(&dl, &ui, id, (slim_point){0, 0}, &c);
    pill = slim_dl_find(&dl, slim_id_child(slim_id_index(id, 1), "pill"));
    SLIM_CHECK_MSG(same_color(pill->quad.fill, token(ironclad(), "tug7-surface-toggle-primary-normal-on-active")),
                   "the selected segment under a press draws its pressed pill");

    slim_dl_reset(&dl);
    c.pressed = 2;
    c.disabled = true;
    slim_segmented_control_draw(&dl, &ui, id, (slim_point){0, 0}, &c);
    SLIM_CHECK_MSG(slim_dl_find(&dl, slim_id_child(slim_id_index(id, 2), "pill")) == NULL,
                   "a disabled group draws no press");
    slim_dl_free(&dl);
}

/* Every page, in every theme: no token the primitives ask for is absent and
 * no two elements share an id. */
static void every_page_every_theme(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    for (size_t t = 0; t < slim_theme_count; t++) {
        for (const slim_page *p = slim_pages; p->name; p++) {
            slim_dl_reset(&dl);
            slim_ui ui;
            slim_ui_init(&ui, &slim_themes[t], &kFixed);
            p->build(&dl, &ui, p->width, p->height, NULL);
            char msg[256];
            snprintf(msg, sizeof(msg), "%s in %s: %d tokens missing, first %s", p->name,
                     slim_themes[t].name, ui.missing, ui.first_missing);
            SLIM_CHECK_MSG(ui.missing == 0, msg);
            snprintf(msg, sizeof(msg), "%s in %s: two elements share an id", p->name,
                     slim_themes[t].name);
            SLIM_CHECK_MSG(!slim_dl_has_duplicate(&dl, NULL), msg);
            SLIM_CHECK(!dl.failed && dl.count > 0);
        }
    }
    slim_dl_free(&dl);
}

/* Every primitive page records each state it draws once, under its page's
 * name, inside the page, with a spec naming the component: the pixel oracle
 * renders the web side from that record and nothing else. */
static void every_page_records_its_states(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    for (const slim_page *p = slim_pages; p->name; p++) {
        if (strcmp(p->name, "pipelines") == 0) {
            continue;
        }
        slim_dl_reset(&dl);
        slim_ui ui;
        slim_ui_init(&ui, ironclad(), &kFixed);
        slim_page_states states = {0};
        p->build(&dl, &ui, p->width, p->height, &states);
        char msg[512];
        snprintf(msg, sizeof(msg), "%s records no state", p->name);
        SLIM_CHECK_MSG(states.count > 0, msg);
        char component[64];
        snprintf(component, sizeof(component), "{\"c\":\"%s\"", p->name);
        size_t prefix = strlen(p->name);
        for (size_t i = 0; i < states.count; i++) {
            const slim_page_state *s = &states.items[i];
            snprintf(msg, sizeof(msg), "%s: state %s is not named under its page", p->name, s->name);
            SLIM_CHECK_MSG(strncmp(s->name, p->name, prefix) == 0 && s->name[prefix] == '/', msg);
            snprintf(msg, sizeof(msg), "%s: state %s is outside the page", p->name, s->name);
            SLIM_CHECK_MSG(s->rect.x >= 0 && s->rect.y >= 0 && s->rect.w > 0 && s->rect.h > 0 &&
                               s->rect.x + s->rect.w <= p->width &&
                               s->rect.y + s->rect.h <= p->height,
                           msg);
            size_t len = strlen(s->spec);
            snprintf(msg, sizeof(msg), "%s: state %s has spec %s", p->name, s->name, s->spec);
            SLIM_CHECK_MSG(strncmp(s->spec, component, strlen(component)) == 0 && len > 0 &&
                               s->spec[len - 1] == '}',
                           msg);
            for (size_t j = 0; j < i; j++) {
                snprintf(msg, sizeof(msg), "%s: state %s is recorded twice", p->name, s->name);
                SLIM_CHECK_MSG(strcmp(states.items[j].name, s->name) != 0, msg);
            }
        }
        slim_page_states_free(&states);
    }
    slim_dl_free(&dl);
}

/* A ghost badge paints no chrome, so it has no padding and no border: its
 * box is its label's width and the size's height, as the deck's ghost rule
 * draws it. */
static void badge_ghost_is_flush(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    slim_badge ghost = {
        .label = "data",
        .emphasis = SLIM_EMPHASIS_GHOST,
        .role = SLIM_ROLE_DATA,
        .size = SLIM_SIZE_MD,
    };
    slim_badge outlined = ghost;
    outlined.emphasis = SLIM_EMPHASIS_OUTLINED;
    slim_id gid = slim_id_index(slim_id_root(), 0);
    slim_rect g = slim_badge_draw(&dl, &ui, gid, (slim_point){0, 0}, &ghost);
    slim_rect o = slim_badge_draw(&dl, &ui, slim_id_index(slim_id_root(), 1), (slim_point){0, 40},
                                  &outlined);
    float height = slim_token_number(ironclad(), "tugx-badge-height-md", 0);
    SLIM_CHECK(close_to(g.h, height));
    SLIM_CHECK(close_to(o.h, height + 2));
    /* md pads 10 a side and borders 1 a side; ghost drops all 22. */
    SLIM_CHECK(close_to(o.w - g.w, 22));
    const slim_element *label = slim_dl_find(&dl, slim_id_child(gid, "label"));
    SLIM_CHECK(label != NULL && close_to(label->text.origin.x, 0));
    slim_dl_free(&dl);
}

/* The same state drawn twice is the same list: ids and geometry are a pure
 * function of state. */
static void drawing_is_deterministic(void) {
    const slim_page *p = slim_page_named("push-button");
    SLIM_CHECK(p != NULL);
    slim_display_list a, b;
    slim_dl_init(&a);
    slim_dl_init(&b);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    p->build(&a, &ui, p->width, p->height, NULL);
    p->build(&b, &ui, p->width, p->height, NULL);
    SLIM_CHECK(a.count == b.count);
    for (size_t i = 0; i < a.count; i++) {
        SLIM_CHECK(a.elements[i].id == b.elements[i].id);
        SLIM_CHECK(a.elements[i].kind == b.elements[i].kind);
    }
    SLIM_CHECK(a.strings_len == b.strings_len && memcmp(a.strings, b.strings, a.strings_len) == 0);
    slim_dl_free(&a);
    slim_dl_free(&b);
}

const slim_test_case slim_component_tests[] = {
    {"push button: box from its tokens, label uppercased and tracked", push_button_geometry_and_paint},
    {"push button: disabled filled falls back to outlined, faded", push_button_disabled_filled_falls_back},
    {"push button: a lit toggle is tinted accent", push_button_toggle_on_is_tinted_accent},
    {"switch: track and thumb, off and on", switch_track_and_thumb},
    {"switch: the label sits after an 8px gap", switch_label_sits_beside},
    {"switch: a press draws the pressed track", switch_draws_its_press},
    {"chip: atom surface with a 9% wash and a 32% hairline", chip_wash_and_hairline},
    {"badge: content-box height; filled reads the control slot", badge_slots_and_box},
    {"badge: a ghost badge has no padding and no border", badge_ghost_is_flush},
    {"list row: flush at rest, then pill selected with ground and wash", list_row_layers},
    {"segmented control: equal columns, the selected pill, the pipes", segmented_control_equal_columns},
    {"segmented control: a press draws the pressed segment", segmented_control_draws_its_press},
    {"every page in every theme: no missing token, no shared id", every_page_every_theme},
    {"every primitive page records its states for the oracle", every_page_records_its_states},
    {"drawing the same state twice gives the same list", drawing_is_deterministic},
    {NULL, NULL},
};
