/*
 * test_components.c — the primitives, read back from their lists.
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

static const slim_measurer kFixed = {.measure = fixed_measure};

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

static void push_button_icon_alone_is_square(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    slim_push_button b = {
        .icon = "Trash2",
        .emphasis = SLIM_EMPHASIS_FILLED,
        .role = SLIM_ROLE_DANGER,
        .size = SLIM_SIZE_SM,
        .pointer = SLIM_POINTER_HOVER,
    };
    slim_rect r = slim_push_button_draw(&dl, &ui, 3, (slim_point){10, 20}, &b);
    SLIM_CHECK(ui.missing == 0);
    SLIM_CHECK_MSG(close_to(r.w, 28) && close_to(r.h, 28), "as wide as the size is tall");
    const slim_element *i = slim_dl_find(&dl, slim_id_child(3, "icon"));
    SLIM_CHECK(i && i->kind == SLIM_EL_VECTOR && !slim_dl_find(&dl, slim_id_child(3, "label")));
    SLIM_CHECK_MSG(close_to(i->vector.rect.x, 17) && close_to(i->vector.rect.y, 27) &&
                       close_to(i->vector.rect.w, 14) && close_to(i->vector.rect.h, 14),
                   "the sm icon size, centred");
    SLIM_CHECK(close_to(i->vector.shape.stroke_width, 2));
    SLIM_CHECK(same_color(i->vector.ink, token(ironclad(), "tug7-element-control-icon-filled-danger-hover")));
    /* A tinted look, a lit toggle's too, gives the icon its label's ink. */
    b.toggle = b.on = true;
    b.icon_stroke = 2.5f;
    slim_push_button_draw(&dl, &ui, 4, (slim_point){0, 0}, &b);
    i = slim_dl_find(&dl, slim_id_child(4, "icon"));
    SLIM_CHECK(same_color(i->vector.ink, token(ironclad(), "tug7-element-control-text-tinted-accent-hover")));
    SLIM_CHECK(close_to(i->vector.shape.stroke_width, 2.5f));
    slim_dl_free(&dl);
}

static void push_button_icon_before_its_label(void) {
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
    slim_rect bare = slim_push_button_draw(&dl, &ui, 1, (slim_point){0, 0}, &b);
    float label_x = slim_dl_find(&dl, slim_id_child(1, "label"))->text.origin.x;
    b.icon = "Save";
    slim_rect r = slim_push_button_draw(&dl, &ui, 2, (slim_point){0, 0}, &b);
    SLIM_CHECK_MSG(close_to(r.w, bare.w + 16 + 6) && close_to(r.h, 32), "wider by the icon and 6px");
    const slim_element *i = slim_dl_find(&dl, slim_id_child(2, "icon"));
    SLIM_CHECK(i && close_to(i->vector.rect.x, 21) && close_to(i->vector.rect.y, 8));
    SLIM_CHECK(close_to(slim_dl_find(&dl, slim_id_child(2, "label"))->text.origin.x, label_x + 22));
    /* A name lucide does not have leaves the button as it is without one. */
    b.icon = "NoSuchIcon";
    r = slim_push_button_draw(&dl, &ui, 5, (slim_point){0, 0}, &b);
    SLIM_CHECK(close_to(r.w, bare.w) && !slim_dl_find(&dl, slim_id_child(5, "icon")));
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

static void chip_carries_its_remove_button(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    slim_chip c = {.label = "main", .removable = true, .remove_pointer = SLIM_POINTER_HOVER};
    slim_point at = {30, 40};
    slim_rect r = slim_chip_draw(&dl, &ui, 5, at, &c);
    SLIM_CHECK(ui.missing == 0);
    SLIM_CHECK_MSG(close_to(r.w, 6 + 26 + 4 + 20 + 6) && close_to(r.h, 1 + 20 + 1), "4px, then the 2xs button");
    slim_id remove = slim_id_child(5, "remove");
    const slim_element *q = slim_dl_find(&dl, remove);
    slim_rect box = slim_chip_remove_box(&ui, at, &c);
    SLIM_CHECK(q && close_to(q->quad.rect.x, box.x) && close_to(q->quad.rect.y, box.y));
    SLIM_CHECK(close_to(box.x, 30 + 36) && close_to(box.y, 41) && close_to(box.w, 20) && close_to(box.h, 20));
    SLIM_CHECK_MSG(same_color(q->quad.fill, token(ironclad(), "tug7-surface-control-primary-ghost-action-hover")),
                   "the pointer is the button's");
    const slim_element *x = slim_dl_find(&dl, slim_id_child(remove, "icon"));
    SLIM_CHECK(x && close_to(x->vector.rect.w, 10) &&
               same_color(x->vector.ink, token(ironclad(), "tug7-element-control-icon-ghost-action-hover")));
    /* The label's 13 (10.4 up) is centred in the button's 20. */
    SLIM_CHECK(close_to(slim_dl_find(&dl, slim_id_child(5, "label"))->text.origin.y, 41 + 3.5f + 10.4f));
    /* Drawn apart, the button's room is kept and nothing is in it. */
    c.remove_apart = true;
    slim_dl_reset(&dl);
    slim_rect apart = slim_chip_draw(&dl, &ui, 5, at, &c);
    SLIM_CHECK(close_to(apart.w, r.w) && close_to(apart.h, r.h) && !slim_dl_find(&dl, remove));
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

/* A field's box and line at each size: the height is the size's, border
 * included, and the text sits after the border and the padding, its 1.4 em
 * line centred, cut to the content box. */
static void text_field_box_and_line(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    static const struct {
        slim_size size;
        float height, pad, font;
    } want[] = {{SLIM_SIZE_SM, 28, 8, 12}, {SLIM_SIZE_MD, 32, 10, 13}, {SLIM_SIZE_LG, 36, 12, 14}};
    for (size_t i = 0; i < 3; i++) {
        slim_dl_reset(&dl);
        slim_text_field f = {.value = "main", .size = want[i].size};
        slim_rect r = slim_text_field_draw(&dl, &ui, 6, (slim_point){10, 20}, 200, &f);
        SLIM_CHECK(ui.missing == 0);
        SLIM_CHECK_MSG(r.x == 10 && r.y == 20 && r.w == 200 && r.h == want[i].height,
                       "fills its width at the size's height");
        const slim_element *q = slim_dl_find(&dl, 6);
        SLIM_CHECK(q && q->kind == SLIM_EL_QUAD && close_to(q->quad.border_width, 1));
        SLIM_CHECK(close_to(q->quad.radii.tl, slim_token_number(ironclad(), "tug-radius-sm", -1)));
        SLIM_CHECK(same_color(q->quad.fill, token(ironclad(), "tug7-surface-field-primary-normal-plain-rest")));
        const slim_element *t = slim_dl_find(&dl, slim_id_child(6, "text"));
        SLIM_CHECK(t && t->kind == SLIM_EL_TEXT);
        SLIM_CHECK(close_to(t->text.size, want[i].font) && t->text.weight == 400);
        SLIM_CHECK(close_to(t->text.tracking, 0.01f * want[i].font));
        SLIM_CHECK(close_to(t->text.origin.x, 10 + 1 + want[i].pad));
        /* The fixed line is one em, 0.8 of it above the baseline. */
        SLIM_CHECK_MSG(fabsf(t->text.origin.y - (20 + want[i].height / 2 + 0.3f * want[i].font)) < 0.03f,
                       "the line is centred in the box");
        SLIM_CHECK(t->text.clipped && close_to(t->text.clip.x, 10 + 1 + want[i].pad) &&
                   close_to(t->text.clip.w, 200 - 2 * (1 + want[i].pad)));
    }
    slim_dl_free(&dl);
}

/* While an editor holds a field's text the field draws its box alone, or its
 * placeholder when there is no text; and the line it tells the editor is the
 * one it draws, whatever the value. */
static void text_field_edited(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    slim_text_field f = {.value = "main", .placeholder = "Name", .size = SLIM_SIZE_LG, .weight = 600, .focused = true};
    slim_text_field_draw(&dl, &ui, 6, (slim_point){10, 20}, 200, &f);
    const slim_element *t = slim_dl_find(&dl, slim_id_child(6, "text"));
    SLIM_CHECK(t != NULL);
    slim_text drawn = t->text;
    f.edited = true;
    slim_dl_reset(&dl);
    slim_text_field_draw(&dl, &ui, 6, (slim_point){10, 20}, 200, &f);
    SLIM_CHECK_MSG(dl.count == 1, "the box alone");
    f.value = "";
    slim_text_field_line line = slim_text_field_line_at(&ui, (slim_point){10, 20}, 200, &f);
    SLIM_CHECK_MSG(line.origin.x == drawn.origin.x && line.origin.y == drawn.origin.y && line.size == drawn.size &&
                       line.weight == 600 && drawn.weight == 600 && line.tracking == drawn.tracking &&
                       same_color(line.ink, drawn.color),
                   "the line is the text's as it was drawn");
    SLIM_CHECK(line.clip.x == drawn.clip.x && line.clip.y == drawn.clip.y && line.clip.w == drawn.clip.w &&
               line.clip.h == drawn.clip.h);
    slim_dl_reset(&dl);
    slim_text_field_draw(&dl, &ui, 6, (slim_point){10, 20}, 200, &f);
    SLIM_CHECK_MSG(slim_dl_find(&dl, slim_id_child(6, "placeholder")) != NULL, "emptied, the placeholder");
    SLIM_CHECK(ui.missing == 0);
    slim_dl_free(&dl);
}

/* The fill, ink and border of each state, and which wins where they meet. */
static void text_field_states(void) {
#define FILL(s) "tug7-surface-field-primary-normal-plain-" s
#define EDGE(s) "tug7-element-field-border-normal-" s
#define INK(s) "tug7-element-field-text-normal-plain-" s
    static const struct {
        const char *what;
        slim_text_field f;
        const char *fill, *edge, *ink; /* a NULL edge is a clear border */
    } cases[] = {
        {"rest", {0}, FILL("rest"), EDGE("plain-rest"), INK("rest")},
        {"hover", {.pointer = SLIM_POINTER_HOVER}, FILL("hover"), EDGE("plain-hover"), INK("rest")},
        {"focus", {.focused = true}, FILL("focus"), EDGE("plain-active"), INK("rest")},
        {"focus under the pointer", {.focused = true, .pointer = SLIM_POINTER_HOVER},
         FILL("focus"), EDGE("plain-active"), INK("rest")},
        {"disabled", {.disabled = true}, FILL("disabled"), EDGE("plain-disabled"), INK("disabled")},
        {"read-only", {.read_only = true}, FILL("readonly"), EDGE("plain-readonly"), INK("readonly")},
        {"read-only, focused", {.read_only = true, .focused = true},
         FILL("readonly"), EDGE("plain-readonly"), INK("readonly")},
        {"invalid", {.validation = SLIM_VALIDATION_INVALID}, FILL("rest"), EDGE("danger-rest"), INK("rest")},
        {"valid", {.validation = SLIM_VALIDATION_VALID}, FILL("rest"), EDGE("success-rest"), INK("rest")},
        {"warning", {.validation = SLIM_VALIDATION_WARNING}, FILL("rest"), EDGE("caution-rest"), INK("rest")},
        {"invalid holds through focus", {.validation = SLIM_VALIDATION_INVALID, .focused = true},
         FILL("focus"), EDGE("danger-rest"), INK("rest")},
        {"invalid gives way to the pointer", {.validation = SLIM_VALIDATION_INVALID, .pointer = SLIM_POINTER_HOVER},
         FILL("hover"), EDGE("plain-hover"), INK("rest")},
        {"invalid gives way to disabled", {.validation = SLIM_VALIDATION_INVALID, .disabled = true},
         FILL("disabled"), EDGE("plain-disabled"), INK("disabled")},
        {"borderless", {.borderless = true}, FILL("rest"), NULL, INK("rest")},
        {"borderless, focused", {.borderless = true, .focused = true}, FILL("focus"), NULL, INK("rest")},
        {"borderless, disabled", {.borderless = true, .disabled = true},
         FILL("disabled"), EDGE("plain-disabled"), INK("disabled")},
    };
#undef FILL
#undef EDGE
#undef INK
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); i++) {
        slim_dl_reset(&dl);
        slim_text_field f = cases[i].f;
        f.size = SLIM_SIZE_MD;
        f.value = "main";
        slim_text_field_draw(&dl, &ui, 6, (slim_point){0, 0}, 120, &f);
        SLIM_CHECK(ui.missing == 0);
        const slim_element *q = slim_dl_find(&dl, 6);
        const slim_element *t = slim_dl_find(&dl, slim_id_child(6, "text"));
        SLIM_CHECK(q && t);
        SLIM_CHECK_MSG(same_color(q->quad.fill, token(ironclad(), cases[i].fill)), cases[i].what);
        SLIM_CHECK_MSG(cases[i].edge ? same_color(q->quad.border, token(ironclad(), cases[i].edge))
                                     : q->quad.border.a == 0,
                       cases[i].what);
        SLIM_CHECK_MSG(same_color(t->text.color, token(ironclad(), cases[i].ink)), cases[i].what);
        SLIM_CHECK_MSG(dl.count == 2, "a field is its box and its line: no ring");
    }
    slim_dl_free(&dl);
}

static void text_field_placeholder(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    slim_id text = slim_id_child(6, "text"), placeholder = slim_id_child(6, "placeholder");
    slim_text_field f = {.value = "", .placeholder = "Search", .size = SLIM_SIZE_MD};
    slim_text_field_draw(&dl, &ui, 6, (slim_point){0, 0}, 120, &f);
    const slim_element *p = slim_dl_find(&dl, placeholder);
    SLIM_CHECK(p && !slim_dl_find(&dl, text));
    SLIM_CHECK(same_color(p->text.color, token(ironclad(), "tug7-element-field-text-normal-placeholder-rest")));
    slim_point at = p->text.origin;
    slim_dl_reset(&dl);
    f.disabled = true;
    slim_text_field_draw(&dl, &ui, 6, (slim_point){0, 0}, 120, &f);
    SLIM_CHECK(same_color(slim_dl_find(&dl, placeholder)->text.color,
                          token(ironclad(), "tug7-element-field-text-normal-plain-disabled")));
    slim_dl_reset(&dl);
    f.disabled = false;
    f.value = "main";
    slim_text_field_draw(&dl, &ui, 6, (slim_point){0, 0}, 120, &f);
    const slim_element *t = slim_dl_find(&dl, text);
    SLIM_CHECK_MSG(t && !slim_dl_find(&dl, placeholder), "a value takes the placeholder's place");
    SLIM_CHECK(t->text.origin.x == at.x && t->text.origin.y == at.y);
    slim_dl_reset(&dl);
    f.value = NULL;
    f.placeholder = NULL;
    slim_text_field_draw(&dl, &ui, 6, (slim_point){0, 0}, 120, &f);
    SLIM_CHECK_MSG(dl.count == 1, "an empty field with no placeholder is its box alone");
    SLIM_CHECK(ui.missing == 0);
    slim_dl_free(&dl);
}

/* A ghost field is its container's line of text, and an in-line one is a box
 * exactly that line's height. */
static void text_field_stands_in_a_line(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    slim_color ink = {0.25f, 0.5f, 0.75f, 1};
    slim_type_line line = {.size = 20, .weight = 600, .line_height = 30, .tracking = 0.5f, .ink = ink};
    slim_id text = slim_id_child(6, "text");
    slim_text_field ghost = {.value = "main", .size = SLIM_SIZE_MD, .ghost = true, .line = line,
                             .validation = SLIM_VALIDATION_INVALID, .focused = true};
    slim_rect r = slim_text_field_draw(&dl, &ui, 6, (slim_point){10, 20}, 120, &ghost);
    SLIM_CHECK(r.h == 30 && r.w == 120);
    const slim_element *q = slim_dl_find(&dl, 6);
    SLIM_CHECK_MSG(q->quad.fill.a == 0 && q->quad.border_width == 0, "a ghost paints no box");
    SLIM_CHECK_MSG(slim_dl_hit(&dl, (slim_point){100, 30}) == 6, "and its box still takes the pointer");
    const slim_element *t = slim_dl_find(&dl, text);
    SLIM_CHECK(t->text.origin.x == 10 && close_to(t->text.origin.y, 20 + 5 + 16));
    SLIM_CHECK(t->text.size == 20 && t->text.weight == 600 && close_to(t->text.tracking, 0.5f));
    SLIM_CHECK(same_color(t->text.color, ink));
    slim_dl_reset(&dl);
    slim_text_field in_line = {.value = "main", .size = SLIM_SIZE_MD, .in_line = true, .line = line};
    r = slim_text_field_draw(&dl, &ui, 6, (slim_point){10, 20}, 120, &in_line);
    SLIM_CHECK_MSG(r.h == 30, "one line tall, border included");
    t = slim_dl_find(&dl, text);
    SLIM_CHECK_MSG(close_to(t->text.origin.x, 10 + 1 + 10), "half an em of padding inside the border");
    SLIM_CHECK_MSG(close_to(t->text.origin.y, 20 + 5 + 16), "on the line's own baseline");
    SLIM_CHECK_MSG(t->text.weight == 400, "its weight is the field's own");
    SLIM_CHECK(same_color(t->text.color, token(ironclad(), "tug7-element-field-text-normal-plain-rest")));
    slim_dl_reset(&dl);
    in_line.weight = 700;
    slim_text_field_draw(&dl, &ui, 6, (slim_point){10, 20}, 120, &in_line);
    SLIM_CHECK_MSG(slim_dl_find(&dl, text)->text.weight == 700, "until the weight knob sets it");
    SLIM_CHECK(ui.missing == 0);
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

/* A badge's icon is as large as its text and in its ink, a gap before it; an
 * icon slim does not know leaves the badge as it was. */
static void badge_icon_before_its_label(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    slim_badge b = {
        .label = "ok", .emphasis = SLIM_EMPHASIS_TINTED, .role = SLIM_ROLE_ACTION, .size = SLIM_SIZE_MD};
    slim_rect bare = slim_badge_draw(&dl, &ui, 1, (slim_point){0, 0}, &b);
    b.icon = "not-an-icon";
    slim_rect unknown = slim_badge_draw(&dl, &ui, 2, (slim_point){0, 40}, &b);
    SLIM_CHECK(close_to(unknown.w, bare.w) && !slim_dl_find(&dl, slim_id_child(2, "icon")));
    b.icon = "Star";
    slim_rect r = slim_badge_draw(&dl, &ui, 3, (slim_point){0, 80}, &b);
    SLIM_CHECK(ui.missing == 0);
    SLIM_CHECK_MSG(close_to(r.w - bare.w, 12 + 4) && close_to(r.h, bare.h), "md: a 12px icon, 4px before");
    const slim_element *icon = slim_dl_find(&dl, slim_id_child(3, "icon"));
    const slim_element *label = slim_dl_find(&dl, slim_id_child(3, "label"));
    SLIM_CHECK(icon && close_to(icon->vector.rect.x, 11) && close_to(icon->vector.rect.y, 80 + 1 + 7) &&
               close_to(icon->vector.rect.w, 12) && close_to(icon->vector.rect.h, 12));
    SLIM_CHECK(label && close_to(label->text.origin.x, 11 + 16));
    SLIM_CHECK(icon && label && same_color(icon->vector.ink, label->text.color));
    slim_dl_free(&dl);
}

/* The tails of a "g" show at every size: nothing cuts a badge's label. */
static void badge_keeps_its_descenders(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    for (int s = SLIM_SIZE_2XS; s <= SLIM_SIZE_2XL; s++) {
        slim_dl_reset(&dl);
        slim_badge b = {
            .label = "gypq", .emphasis = SLIM_EMPHASIS_TINTED, .role = SLIM_ROLE_ACTION, .size = (slim_size)s};
        slim_badge_draw(&dl, &ui, 1, (slim_point){0, 0}, &b);
        const slim_element *label = slim_dl_find(&dl, slim_id_child(1, "label"));
        SLIM_CHECK(label && !label->text.clipped);
    }
    slim_dl_free(&dl);
}

/* The field that renames a row sets its text on the title's own baseline and
 * start, and its box never touches the row's icon. */
static void list_row_title_field(void) {
    static const slim_list_row rows[] = {
        {.title = "Title"},
        {.title = "Title", .icon = "Folder"},
        {.title = "Title", .icon = "Folder", .subtitle = "Below"},
        {.title = "Title", .icon = "Folder", .icon_size = 24},
        {.title = "Title", .icon = "Folder", .variant = SLIM_LIST_ROW_PILL},
    };
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    for (size_t i = 0; i < sizeof(rows) / sizeof(rows[0]); i++) {
        slim_dl_reset(&dl);
        slim_list_row_draw(&dl, &ui, 1, (slim_point){0, 0}, 300, &rows[i]);
        slim_text_field look;
        slim_point at = slim_list_row_title_field(&ui, &rows[i], &look);
        look.value = "Title";
        slim_rect box = slim_text_field_draw(&dl, &ui, 2, at, 200, &look);
        const slim_element *title = slim_dl_find(&dl, slim_id_child(1, "title"));
        const slim_element *text = slim_dl_find(&dl, slim_id_child(2, "text"));
        const slim_element *icon = slim_dl_find(&dl, slim_id_child(1, "icon"));
        SLIM_CHECK_MSG(fabsf(text->text.origin.x - title->text.origin.x) <= 1.0f / 64, "the title does not shift");
        SLIM_CHECK(fabsf(text->text.origin.y - title->text.origin.y) <= 1.0f / 32);
        SLIM_CHECK(text->text.size == title->text.size && text->text.weight == title->text.weight);
        SLIM_CHECK((icon != NULL) == (rows[i].icon != NULL));
        SLIM_CHECK_MSG(!icon || box.x >= icon->vector.rect.x + icon->vector.rect.w + 2, "clear of the icon");
    }
    SLIM_CHECK(ui.missing == 0);
    slim_dl_free(&dl);
}

/* A row's icon and its text are each centred on the row, and an icon taller
 * than the text makes the row taller. */
static void list_row_leading_icon(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    slim_list_row row = {.title = "Title", .variant = SLIM_LIST_ROW_FLUSH};
    slim_rect bare = slim_list_row_draw(&dl, &ui, 1, (slim_point){0, 0}, 300, &row);
    const slim_element *title = slim_dl_find(&dl, slim_id_child(1, "title"));
    const slim_point plain = title->text.origin;

    row.icon = "Folder";
    slim_dl_reset(&dl);
    slim_rect r = slim_list_row_draw(&dl, &ui, 1, (slim_point){0, 0}, 300, &row);
    SLIM_CHECK(ui.missing == 0);
    title = slim_dl_find(&dl, slim_id_child(1, "title"));
    const slim_element *icon = slim_dl_find(&dl, slim_id_child(1, "icon"));
    SLIM_CHECK_MSG(r.h == bare.h, "a 16px icon fits beside one line");
    SLIM_CHECK(icon && close_to(icon->vector.rect.w, 16) && close_to(icon->vector.rect.x, plain.x));
    SLIM_CHECK(icon && fabsf(icon->vector.rect.y + 8 - r.h / 2) <= 1.0f / 64);
    SLIM_CHECK_MSG(close_to(title->text.origin.x, plain.x + 16 + 6) && title->text.origin.y == plain.y,
                   "the title moves over by the icon and the row's gap");
    SLIM_CHECK(icon && same_color(icon->vector.ink, title->text.color));

    row.icon_size = 24;
    slim_dl_reset(&dl);
    r = slim_list_row_draw(&dl, &ui, 1, (slim_point){0, 0}, 300, &row);
    title = slim_dl_find(&dl, slim_id_child(1, "title"));
    SLIM_CHECK_MSG(close_to(r.h, 8 + 24 + 8), "a taller icon sets the row's height");
    SLIM_CHECK(fabsf(title->text.origin.y - plain.y - (24 - unit(14 * 1.4f)) / 2) <= 1.0f / 64);
    SLIM_CHECK(!title->text.clipped);
    row.trail = 50;
    slim_dl_reset(&dl);
    slim_list_row_draw(&dl, &ui, 1, (slim_point){0, 0}, 300, &row);
    const slim_element *cut = slim_dl_find(&dl, slim_id_child(1, "title"));
    SLIM_CHECK_MSG(cut->text.clipped && close_to(cut->text.clip.x, cut->text.origin.x) &&
                       close_to(cut->text.clip.x + cut->text.clip.w, 250),
                   "room kept at the right cuts the title there");
    slim_dl_free(&dl);
}

/* An icon stands before its label, after it or on both sides, the run centred
 * in the segment; alone it is centred, and padded less. */
static void segmented_control_icons(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    static const char *const items[] = {"Mo", "Mo", "Mo", NULL};
    static const slim_segment_icon icons[] = {{"Calendar", SLIM_ICON_LEFT},
                                              {"Calendar", SLIM_ICON_RIGHT},
                                              {"Calendar", SLIM_ICON_BOTH},
                                              {"Calendar", SLIM_ICON_RIGHT}};
    slim_segmented_control c = {.items = items,
                                .icons = icons,
                                .count = 4,
                                .selected = 1,
                                .hovered = -1,
                                .pressed = -1,
                                .size = SLIM_SIZE_MD};
    slim_rect r = slim_segmented_control_draw(&dl, &ui, 9, (slim_point){0, 0}, &c);
    SLIM_CHECK(ui.missing == 0);
    /* The widest has a 13px label, two 16px icons and two 6px gaps. */
    const float col = 13 + 2 * 22 + 32;
    SLIM_CHECK(close_to(r.w, 4 * col + 3 * 4 + 6) && close_to(r.h, 36));
    for (int i = 0; i < 4; i++) {
        const slim_id seg = slim_id_index(9, (uint32_t)i);
        const slim_element *before = slim_dl_find(&dl, slim_id_child(seg, "icon"));
        const slim_element *after = slim_dl_find(&dl, slim_id_child(seg, "icon-after"));
        const slim_element *label = slim_dl_find(&dl, slim_id_child(seg, "label"));
        SLIM_CHECK((before != NULL) == (i != 1));
        SLIM_CHECK((after != NULL) == (i == 1 || i == 2));
        SLIM_CHECK((label != NULL) == (i != 3));
        const slim_element *first = before ? before : label, *last = after ? after : label ? label : before;
        if (!first || !last) {
            continue;
        }
        const float left = first == label ? label->text.origin.x : first->vector.rect.x;
        const float right = last == label ? label->text.origin.x + 13 : last->vector.rect.x + 16;
        const float centre = 3 + (float)i * (col + 4) + col / 2;
        SLIM_CHECK_MSG(fabsf((left + right) / 2 - centre) <= 1.0f / 64, "the run is centred");
        if (before && label) {
            SLIM_CHECK(close_to(label->text.origin.x - before->vector.rect.x, 22));
        }
        const slim_element *icon = before ? before : after;
        SLIM_CHECK(close_to(icon->vector.rect.y, 3 + 7) && close_to(icon->vector.rect.h, 16));
        SLIM_CHECK(same_color(icon->vector.ink,
                              token(ironclad(), i == 1 ? "tug7-element-segment-text-normal-active-rest"
                                                       : "tug7-element-segment-text-normal-plain-rest")));
    }
    /* Icons alone take 8px a side at md. */
    static const char *const none[] = {NULL, NULL};
    c.items = none;
    c.count = 2;
    slim_dl_reset(&dl);
    r = slim_segmented_control_draw(&dl, &ui, 9, (slim_point){0, 0}, &c);
    SLIM_CHECK(close_to(r.w, 2 * (16 + 16) + 4 + 6));
    slim_dl_free(&dl);
}

/* A menu of `n` entries drawn at 10, 20 under id 5, `lit` highlighted. */
static slim_rect draw_menu(slim_display_list *dl, slim_ui *ui, const slim_menu_item *items, int n, int lit) {
    slim_dl_init(dl);
    slim_ui_init(ui, ironclad(), &kFixed);
    return slim_menu_draw(dl, ui, 5, (slim_point){10, 20}, &(slim_menu){items, n}, lit);
}

/* The box of the entry at `i`. */
static slim_rect entry_box(const slim_display_list *dl, int i) {
    const slim_element *e = slim_dl_find(dl, slim_id_index(5, (uint32_t)i));
    return e ? e->quad.rect : (slim_rect){0};
}

static const slim_element *entry_part(const slim_display_list *dl, int i, const char *part) {
    return slim_dl_find(dl, slim_id_child(slim_id_index(5, (uint32_t)i), part));
}

static void menu_panel_and_entries(void) {
    slim_display_list dl;
    slim_ui ui;
    const slim_menu_item items[] = {{.label = "Open"},
                                    {.kind = SLIM_MENU_SEPARATOR},
                                    {.kind = SLIM_MENU_SEPARATOR},
                                    {.kind = SLIM_MENU_LABEL, .label = "Recent"},
                                    {.label = "Duplicate"}};
    slim_rect r = draw_menu(&dl, &ui, items, 5, -1);
    SLIM_CHECK(ui.missing == 0);
    /* 9 characters of 6.5 and 6 of padding a side; 4 of padding and a 1px
     * border around it. Items are 13 + 8 tall and the label 12 + 8. The two
     * separators share the 4 between them. */
    const float row_w = 9 * 6.5f + 12;
    SLIM_CHECK(close_to(r.x, 10) && close_to(r.y, 20) && close_to(r.w, row_w + 10));
    SLIM_CHECK(close_to(r.h, 21 + (4 + 1 + 4 + 1 + 4) + 20 + 21 + 10));
    const slim_element *panel = slim_dl_find(&dl, 5);
    SLIM_CHECK(close_to(panel->quad.radii.tl, 6) && close_to(panel->quad.border_width, 1));
    SLIM_CHECK(same_color(panel->quad.fill, token(ironclad(), "tug7-surface-global-primary-normal-overlay-rest")));
    const slim_element *shadow = slim_dl_find(&dl, slim_id_child(5, "shadow"));
    SLIM_CHECK(shadow && shadow->kind == SLIM_EL_SHADOW && dl.elements[0].kind == SLIM_EL_SHADOW);
    SLIM_CHECK(shadow->shadow.offset.y == 4 && shadow->shadow.blur == 16 && shadow->shadow.radius == 6);
    SLIM_CHECK(close_to(shadow->shadow.color.a, 0.6f));
    /* Every entry fills the content box; a separator fills the padding box. */
    slim_rect first = entry_box(&dl, 0), line = entry_box(&dl, 1), last = entry_box(&dl, 4);
    SLIM_CHECK(close_to(first.x, 15) && close_to(first.y, 25) && close_to(first.w, row_w) && close_to(first.h, 21));
    SLIM_CHECK(close_to(line.x, 11) && close_to(line.w, r.w - 2) && close_to(line.y, 25 + 21 + 4) && close_to(line.h, 1));
    SLIM_CHECK(close_to(entry_box(&dl, 2).y, line.y + 5));
    SLIM_CHECK(close_to(last.y + last.h, r.y + r.h - 5) && close_to(last.w, row_w));
    const slim_element *label = entry_part(&dl, 3, "label");
    SLIM_CHECK(label && label->text.size == 12 && label->text.weight == 500);
    /* Measured, it is what was drawn, from the panel's corner, in the box its
     * shadow reaches. */
    slim_rect measured[5];
    const slim_menu_size size = slim_menu_measure(&ui, &(slim_menu){items, 5}, measured);
    SLIM_CHECK(size.panel.x == 0 && size.panel.y == 0 && size.panel.w == r.w && size.panel.h == r.h);
    SLIM_CHECK(size.cast.x < -4 && size.cast.y < 0 && size.cast.x + size.cast.w > r.w + 4 &&
               size.cast.y + size.cast.h > r.h + 8);
    for (int i = 0; i < 5; i++) {
        const slim_rect drawn = entry_box(&dl, i), m = measured[i];
        SLIM_CHECK(close_to(m.x + r.x, drawn.x) && close_to(m.y + r.y, drawn.y) && close_to(m.w, drawn.w) &&
                   close_to(m.h, drawn.h));
    }
    SLIM_CHECK(same_color(label->text.color, token(ironclad(), "tug7-element-global-text-normal-subtle-rest")));
    slim_dl_free(&dl);
}

static void menu_item_parts(void) {
    slim_display_list dl;
    slim_ui ui;
    const slim_menu_item inner = {.label = "Mail"};
    const slim_menu sub = {&inner, 1};
    const slim_menu_item items[] = {
        {.label = "Pin", .icon = "Pin", .check = SLIM_MENU_CHECK_ON, .shortcut = "PP", .disabled = true, .reason = "Why"},
        {.label = "Go", .check = SLIM_MENU_CHECK_OFF, .reason = "Why"},
        {.label = "Share", .submenu = &sub}};
    draw_menu(&dl, &ui, items, 3, -1);
    /* The widest: check 14, icon box 16, label 19.5, shortcut 12 and reason
     * 18, with four gaps of 6. */
    const slim_rect box = entry_box(&dl, 0);
    SLIM_CHECK(close_to(box.w, 14 + 16 + 19.5f + 12 + 18 + 4 * 6 + 12));
    SLIM_CHECK_MSG(close_to(box.h, 16 + 8), "the icon's box is taller than the line");
    const float x = box.x + 6, right = box.x + box.w - 6;
    const slim_element *check = entry_part(&dl, 0, "check"), *icon = entry_part(&dl, 0, "icon");
    SLIM_CHECK(check && close_to(check->vector.rect.x, x) && close_to(check->vector.rect.y, box.y + 5));
    SLIM_CHECK(icon && close_to(icon->vector.rect.x, x + 20) && close_to(icon->vector.rect.w, 12));
    SLIM_CHECK_MSG(close_to(icon->vector.rect.y, box.y + 6), "centred up and down in its box");
    SLIM_CHECK(close_to(entry_part(&dl, 0, "label")->text.origin.x, x + 42));
    SLIM_CHECK(close_to(entry_part(&dl, 0, "reason")->text.origin.x, right - 18));
    SLIM_CHECK(close_to(entry_part(&dl, 0, "shortcut")->text.origin.x, right - 18 - 6 - 12));
    /* An item that is off keeps the check's column, and its reason to itself. */
    SLIM_CHECK(!entry_part(&dl, 1, "check") && !entry_part(&dl, 1, "reason"));
    SLIM_CHECK(close_to(entry_part(&dl, 1, "label")->text.origin.x, x + 20));
    const slim_element *chevron = entry_part(&dl, 2, "chevron");
    SLIM_CHECK(chevron && close_to(chevron->vector.rect.x, right - 12) && close_to(chevron->vector.rect.w, 12));
    SLIM_CHECK(close_to(entry_part(&dl, 2, "label")->text.origin.x, x));
    slim_dl_free(&dl);
}

static void menu_highlight_and_disabled(void) {
    const slim_menu_item items[] = {{.label = "Open", .shortcut = "O"},
                                    {.label = "Print", .disabled = true},
                                    {.kind = SLIM_MENU_LABEL, .label = "More"}};
    const slim_color fill = token(ironclad(), "tug7-surface-selection-primary-normal-selected-rest");
    const slim_color ink = token(ironclad(), "tug7-element-selection-text-normal-selected-rest");
    const slim_color subtle = token(ironclad(), "tug7-element-global-text-normal-subtle-rest");
    for (int lit = -1; lit < 3; lit++) {
        slim_display_list dl;
        slim_ui ui;
        draw_menu(&dl, &ui, items, 3, lit);
        for (int i = 0; i < 3; i++) {
            const slim_element *row = slim_dl_find(&dl, slim_id_index(5, (uint32_t)i));
            SLIM_CHECK_MSG(i == 0 && lit == 0 ? same_color(row->quad.fill, fill) : row->quad.fill.a == 0,
                           "only an item that can be picked is highlighted");
            /* Highlighted or not, the entry is what a pointer over it finds. */
            const slim_rect b = row->quad.rect;
            SLIM_CHECK(slim_dl_hit(&dl, (slim_point){b.x + b.w / 2, b.y + b.h / 2}) == slim_id_index(5, (uint32_t)i));
        }
        SLIM_CHECK(lit != 0 || same_color(entry_part(&dl, 0, "label")->text.color, ink));
        SLIM_CHECK_MSG(same_color(entry_part(&dl, 0, "shortcut")->text.color, subtle),
                       "the shortcut keeps its ink under the highlight");
        int groups = 0;
        for (size_t i = 0; i < dl.count; i++) {
            if (dl.elements[i].kind == SLIM_EL_GROUP) {
                groups++;
                SLIM_CHECK(dl.elements[i].id == slim_id_index(5, 1) && dl.elements[i].group.opacity == 0.5f);
            }
        }
        SLIM_CHECK_MSG(groups == 1, "the disabled item alone is faded");
        slim_dl_free(&dl);
    }
}

/* The box is its paddings, its label, the gap and the chevron; the label
 * keeps its case; and held to its widest label, nothing moves with the one
 * it shows. */
static void popup_button_geometry_and_paint(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, ironclad(), &kFixed);
    slim_popup_button b = {.label = "Theme", .size = SLIM_SIZE_MD, .pointer = SLIM_POINTER_ACTIVE};
    const slim_rect r = slim_popup_button_draw(&dl, &ui, 9, (slim_point){10, 20}, &b);
    const slim_theme *t = ironclad();
    const slim_element *box = slim_dl_find(&dl, 9);
    const slim_element *label = slim_dl_find(&dl, slim_id_child(9, "label"));
    const slim_element *chevron = slim_dl_find(&dl, slim_id_child(9, "chevron"));
    SLIM_CHECK(box && label && chevron && ui.missing == 0);
    SLIM_CHECK(strcmp(slim_dl_string(&dl, label->text.text), "Theme") == 0);
    SLIM_CHECK(close_to(r.h, slim_token_number(t, "tug-button-md-height", 0)));
    SLIM_CHECK_MSG(fabsf(label->text.origin.x - (10 + 1 + 12)) < 0.1f, "the label stands over its menu's");
    const slim_rect mark = chevron->vector.rect;
    SLIM_CHECK(close_to(mark.w, 16) && close_to(mark.y + 8, 20 + r.h / 2));
    SLIM_CHECK(close_to(10 + r.w - (mark.x + 16), slim_token_number(t, "tug-button-md-padding-inline", 0) + 1));
    SLIM_CHECK(same_color(box->quad.fill, token(t, "tug7-surface-control-primary-outlined-option-active")));
    slim_color ink = token(t, "tug7-element-control-icon-outlined-option-active");
    ink.a *= 0.6f;
    SLIM_CHECK(same_color(chevron->vector.ink, ink));

    const char *labels[] = {"Theme", "A much longer theme"};
    b.labels = labels;
    b.label_count = 2;
    const slim_rect narrow = slim_popup_button_draw(&dl, &ui, 10, (slim_point){10, 20}, &b);
    b.label = labels[1];
    const slim_rect wide = slim_popup_button_draw(&dl, &ui, 11, (slim_point){10, 20}, &b);
    SLIM_CHECK(narrow.w > r.w && close_to(narrow.w, wide.w));

    b.disabled = true;
    slim_dl_reset(&dl);
    slim_popup_button_draw(&dl, &ui, 12, (slim_point){0, 0}, &b);
    SLIM_CHECK_MSG(dl.elements[0].kind == SLIM_EL_GROUP &&
                       close_to(dl.elements[0].group.opacity, slim_token_number(t, "tugx-control-disabled-opacity", -1)),
                   "disabled, it fades whole");
    SLIM_CHECK_MSG(same_color(slim_dl_find(&dl, 12)->quad.border,
                              token(t, "tug7-element-control-border-outlined-option-rest")),
                   "and rests whatever the pointer does");
    slim_dl_free(&dl);
}

/* `tip` drawn at 10, 20 under id 5 with `arrow`. */
static slim_rect draw_tip(slim_display_list *dl, slim_ui *ui, const slim_tooltip *tip, slim_tooltip_arrow arrow) {
    slim_dl_init(dl);
    slim_ui_init(ui, ironclad(), &kFixed);
    return slim_tooltip_draw(dl, ui, 5, (slim_point){10, 20}, tip, arrow);
}

/* The element at the end of a path of children under id 5: the row, the index
 * in it when that is not negative, and the part when there is one. */
static const slim_element *tip_part(const slim_display_list *dl, int row, int index, const char *part) {
    slim_id id = slim_id_index(5, (uint32_t)row);
    id = index >= 0 ? slim_id_index(id, (uint32_t)index) : id;
    return slim_dl_find(dl, part ? slim_id_child(id, part) : id);
}

static bool says(const slim_display_list *dl, const slim_element *e, const char *text) {
    return e && e->kind == SLIM_EL_TEXT && strcmp(slim_dl_string(dl, e->text.text), text) == 0;
}

static void tooltip_bubble_and_text(void) {
    slim_display_list dl;
    slim_ui ui;
    const slim_rect r = draw_tip(&dl, &ui, &(slim_tooltip){.text = "Close"}, (slim_tooltip_arrow){0});
    SLIM_CHECK(ui.missing == 0);
    /* 5 characters of 6 and a line of 16.8, in 10 by 6 of padding and a border. */
    SLIM_CHECK(close_to(r.x, 10) && close_to(r.y, 20) && close_to(r.w, 30 + 22) && close_to(r.h, unit(16.8f) + 14));
    const slim_element *bubble = slim_dl_find(&dl, 5), *shadow = slim_dl_find(&dl, slim_id_child(5, "shadow"));
    SLIM_CHECK(close_to(bubble->quad.radii.tl, 6) && close_to(bubble->quad.border_width, 1));
    SLIM_CHECK(same_color(bubble->quad.fill, token(ironclad(), "tug7-surface-global-primary-normal-screen-rest")));
    SLIM_CHECK(shadow && dl.elements[0].kind == SLIM_EL_SHADOW && shadow->shadow.blur == 16);
    const slim_element *line = slim_dl_find(&dl, slim_id_index(slim_id_child(5, "text"), 0));
    SLIM_CHECK(says(&dl, line, "Close") && line->text.size == 12 && close_to(line->text.origin.x, 21));
    SLIM_CHECK_MSG(!slim_dl_find(&dl, slim_id_child(5, "arrow")), "with no side there is no arrow");
    slim_dl_free(&dl);
}

static void tooltip_wraps_beside_its_shortcut(void) {
    slim_display_list dl;
    slim_ui ui;
    /* 59 characters: more than the 50 that 300 points hold. */
    const slim_tooltip plain = {.text = "Commit every change in this project with the message drafted"};
    slim_rect r = draw_tip(&dl, &ui, &plain, (slim_tooltip_arrow){0});
    SLIM_CHECK_MSG(close_to(r.w, 322) && close_to(r.h, unit(33.6f) + 14), "two lines fill the width");
    slim_dl_free(&dl);
    const slim_tooltip keyed = {.text = plain.text, .shortcut = "Q"};
    r = draw_tip(&dl, &ui, &keyed, (slim_tooltip_arrow){0});
    SLIM_CHECK(close_to(r.w, 322) && close_to(r.h, unit(33.6f) + 14));
    const slim_id key = slim_id_child(5, "shortcut");
    const slim_element *badge = slim_dl_find(&dl, key), *label = slim_dl_find(&dl, slim_id_child(key, "label"));
    /* A character of 5 in 4 by 2 of padding and a border, at the right. */
    SLIM_CHECK(badge && close_to(badge->quad.rect.w, 15) && close_to(badge->quad.rect.h, 20));
    SLIM_CHECK(close_to(badge->quad.rect.x + 15, r.x + r.w - 11));
    SLIM_CHECK(close_to(badge->quad.rect.y, 27 + unit((unit(33.6f) - 20) / 2)));
    SLIM_CHECK(says(&dl, label, "Q") && label->text.size == 10);
    slim_dl_free(&dl);
    /* A line shorter than the badge stands in its middle; a badge alone is
     * the whole of it, with no gap. */
    r = draw_tip(&dl, &ui, &(slim_tooltip){.text = "Save", .shortcut = "Q"}, (slim_tooltip_arrow){0});
    SLIM_CHECK(close_to(r.w, 24 + 6 + 15 + 22) && close_to(r.h, 34));
    slim_dl_free(&dl);
    r = draw_tip(&dl, &ui, &(slim_tooltip){.shortcut = "Q"}, (slim_tooltip_arrow){0});
    SLIM_CHECK(close_to(r.w, 15 + 22) && close_to(r.h, 34));
    slim_dl_free(&dl);
}

static void tooltip_arrow_and_cast(void) {
    const slim_tooltip tip = {.text = "Close"};
    const float w = 52, h = unit(16.8f) + 14;
    const struct {
        slim_side side;
        slim_rect box; /* from the bubble's corner, with the arrow at 12 */
    } sides[] = {
        {SLIM_SIDE_TOP, {7, h, 10, 5}},
        {SLIM_SIDE_RIGHT, {-5, 7, 5, 10}},
        {SLIM_SIDE_BOTTOM, {7, -5, 10, 5}},
        {SLIM_SIDE_LEFT, {w, 7, 5, 10}},
    };
    for (int i = 0; i < 4; i++) {
        slim_display_list dl;
        slim_ui ui;
        const slim_rect r = draw_tip(&dl, &ui, &tip, (slim_tooltip_arrow){sides[i].side, 12});
        const slim_element *arrow = slim_dl_find(&dl, slim_id_child(5, "arrow"));
        SLIM_CHECK(arrow && arrow->kind == SLIM_EL_VECTOR);
        const slim_rect box = arrow->vector.rect, want = sides[i].box;
        SLIM_CHECK(close_to(box.x - r.x, want.x) && close_to(box.y - r.y, want.y) && close_to(box.w, want.w) &&
                   close_to(box.h, want.h));
        SLIM_CHECK_MSG(same_color(arrow->vector.ink, slim_dl_find(&dl, 5)->quad.fill), "it is the bubble's ground");
        /* Measured, the bubble is the one drawn, and the cast holds it, its
         * shadow and its arrow. */
        const slim_tooltip_size size = slim_tooltip_measure(&ui, &tip, sides[i].side);
        SLIM_CHECK(size.bubble.x == 0 && size.bubble.y == 0 && size.bubble.w == r.w && size.bubble.h == r.h);
        SLIM_CHECK(size.cast.x <= fminf(want.x, -1) && size.cast.y <= fminf(want.y, 0));
        SLIM_CHECK(size.cast.x + size.cast.w >= want.x + want.w && size.cast.y + size.cast.h > want.y + want.h);
        slim_dl_free(&dl);
    }
}

static void tooltip_facts(void) {
    slim_display_list dl;
    slim_ui ui;
    const slim_tooltip_file files[] = {
        {SLIM_FILE_NEW, "a/new.c", 12, 0},
        /* 80 characters, which its column cannot hold on one line. */
        {SLIM_FILE_DELETED, "a/path/of/eighty/characters/which/is/more/than/a/block/of/facts/is/wide/and/so/on", 0, -3},
    };
    const slim_fact facts[] = {
        {.kind = SLIM_FACT_TITLE, .text = "Subject"},
        {.kind = SLIM_FACT_SECONDARY, .text = "Author"},
        {.kind = SLIM_FACT_MONO, .text = "ee78030f"},
        {.kind = SLIM_FACT_SUMMARY, .text = "2 files changed"},
        {.kind = SLIM_FACT_FILES, .files = files, .file_count = 2, .more = 4},
    };
    /* With facts, the text and the shortcut are not drawn. */
    const slim_tooltip tip = {.text = "Close", .shortcut = "Q", .facts = facts, .fact_count = 5};
    const slim_rect r = draw_tip(&dl, &ui, &tip, (slim_tooltip_arrow){0});
    SLIM_CHECK(ui.missing == 0 && close_to(r.w, 432 + 22));
    SLIM_CHECK(!slim_dl_find(&dl, slim_id_child(5, "text")) && !slim_dl_find(&dl, slim_id_child(5, "shortcut")));
    const slim_element *title = tip_part(&dl, 0, 0, NULL), *author = tip_part(&dl, 1, 0, NULL),
                       *hash = tip_part(&dl, 2, 0, NULL), *summary = tip_part(&dl, 3, 0, NULL);
    SLIM_CHECK(says(&dl, title, "Subject") && title->text.weight == 600);
    SLIM_CHECK(says(&dl, author, "Author") && author[-1].kind == SLIM_EL_GROUP &&
               close_to(author[-1].group.opacity, 0.85f) && author[1].kind == SLIM_EL_GROUP_END);
    SLIM_CHECK(says(&dl, hash, "ee78030f") && strstr(slim_dl_string(&dl, hash->text.family), "Mono") &&
               same_color(hash->text.color, token(ironclad(), "tug7-element-global-text-normal-muted-rest")));
    const float line = unit(16.8f);
    SLIM_CHECK(close_to(author->text.origin.y - title->text.origin.y, line + 2));
    SLIM_CHECK_MSG(close_to(summary->text.origin.y - hash->text.origin.y, line + 2 + 6), "the summary is set off");
    /* The marks' column is two characters wide, the counts end at the right,
     * and the paths have what is between them. */
    const slim_element *mark = tip_part(&dl, 4, 0, "mark"), *added = tip_part(&dl, 4, 0, "added"),
                       *removed = tip_part(&dl, 4, 0, "removed"), *deleted = tip_part(&dl, 4, 1, "mark");
    SLIM_CHECK(says(&dl, mark, "N") && mark->text.weight == 600 && close_to(mark->text.origin.x, 21 + 3));
    SLIM_CHECK(same_color(mark->text.color, token(ironclad(), "tug7-element-tone-text-normal-success-rest")));
    SLIM_CHECK(says(&dl, deleted, "D"));
    SLIM_CHECK(says(&dl, added, "+12") && says(&dl, removed, "\u22120") && added->text.size == 10);
    SLIM_CHECK_MSG(says(&dl, tip_part(&dl, 4, 1, "removed"), "\u22120"), "a count is never less than none");
    SLIM_CHECK(close_to(removed->text.origin.x, added->text.origin.x + 15 + 2));
    const slim_id paths = slim_id_child(slim_id_index(slim_id_index(5, 4), 1), "path");
    const slim_element *first = slim_dl_find(&dl, slim_id_index(paths, 0)), *second = slim_dl_find(&dl, slim_id_index(paths, 1));
    SLIM_CHECK(first && second && close_to(first->text.origin.x, 21 + 12 + 8));
    /* The first file's row is as tall as a badge, 20, and the next is 1 below. */
    const slim_id top = slim_id_child(slim_id_index(slim_id_index(5, 4), 0), "path");
    SLIM_CHECK(close_to(first->text.origin.y - slim_dl_find(&dl, slim_id_index(top, 0))->text.origin.y, 21));
    const slim_element *more = slim_dl_find(&dl, slim_id_index(slim_id_child(slim_id_index(5, 4), "more"), 0));
    SLIM_CHECK(says(&dl, more, "\u2026 and 4 more"));
    slim_dl_free(&dl);
    /* Short facts make a block no wider than the widest of them. */
    SLIM_CHECK(close_to(draw_tip(&dl, &ui, &(slim_tooltip){.facts = facts, .fact_count = 4}, (slim_tooltip_arrow){0}).w,
                        15 * 6 + 22));
    slim_dl_free(&dl);
}

/* The two halves a cut menu is drawn from: the panel as cut, with its arrows,
 * and the entries where the whole menu has them. */
static void menu_in_halves(void) {
    slim_display_list whole, half;
    slim_ui ui;
    const slim_menu_item items[] = {{.label = "Open"}, {.label = "Print", .disabled = true}, {.label = "Move"}};
    const slim_rect r = draw_menu(&whole, &ui, items, 3, 0);
    slim_dl_init(&half);
    slim_menu_draw_panel(&half, &ui, 5, r, false, false);
    SLIM_CHECK(half.count == 2);
    slim_menu_draw_entries(&half, &ui, 5, (slim_point){10, 20}, &(slim_menu){items, 3}, 0);
    SLIM_CHECK_MSG(slim_dl_equal(&whole, &half), "uncut, the halves are the menu");
    slim_dl_reset(&half);
    slim_menu_draw_panel(&half, &ui, 5, (slim_rect){10, 20, 100, 200}, true, true);
    const slim_element *above = slim_dl_find(&half, slim_id_child(5, "above"));
    const slim_element *below = slim_dl_find(&half, slim_id_child(5, "below"));
    SLIM_CHECK(above && close_to(above->vector.rect.x, 10 + 44) && close_to(above->vector.rect.y, 20 + 4));
    SLIM_CHECK(below && close_to(below->vector.rect.y, 20 + 200 - 20 + 4) && close_to(below->vector.rect.h, 12));
    SLIM_CHECK(same_color(above->vector.ink, token(ironclad(), "tug7-element-global-text-normal-default-rest")));
    slim_dl_free(&whole);
    slim_dl_free(&half);
}

const slim_test_case slim_component_tests[] = {
    {"push button: box from its tokens, label uppercased and tracked", push_button_geometry_and_paint},
    {"push button: disabled filled falls back to outlined, faded", push_button_disabled_filled_falls_back},
    {"push button: a lit toggle is tinted accent", push_button_toggle_on_is_tinted_accent},
    {"push button: an icon alone is centred in a square", push_button_icon_alone_is_square},
    {"push button: an icon stands before its label", push_button_icon_before_its_label},
    {"popup button: its box, its label and its chevron, and a width held", popup_button_geometry_and_paint},
    {"switch: track and thumb, off and on", switch_track_and_thumb},
    {"switch: the label sits after an 8px gap", switch_label_sits_beside},
    {"switch: a press draws the pressed track", switch_draws_its_press},
    {"chip: atom surface with a 9% wash and a 32% hairline", chip_wash_and_hairline},
    {"chip: a removable one carries its button", chip_carries_its_remove_button},
    {"badge: content-box height; filled reads the control slot", badge_slots_and_box},
    {"badge: a ghost badge has no padding and no border", badge_ghost_is_flush},
    {"badge: an icon stands before its label", badge_icon_before_its_label},
    {"badge: no size cuts its descenders", badge_keeps_its_descenders},
    {"list row: its rename field stands on the title and clear of the icon", list_row_title_field},
    {"list row: flush at rest, then pill selected with ground and wash", list_row_layers},
    {"list row: a leading icon is centred on the row", list_row_leading_icon},
    {"segmented control: equal columns, the selected pill, the pipes", segmented_control_equal_columns},
    {"segmented control: a press draws the pressed segment", segmented_control_draws_its_press},
    {"segmented control: icons at each position, and alone", segmented_control_icons},
    {"text field: each size's box, its line centred and cut to the padding", text_field_box_and_line},
    {"text field: edited, it draws no text and tells the editor its line", text_field_edited},
    {"text field: each state's fill, ink and border, and which wins", text_field_states},
    {"text field: the placeholder stands where the value will", text_field_placeholder},
    {"text field: a ghost is its line, an in-line field a box one line tall", text_field_stands_in_a_line},
    {"menu: the panel, its shadow, and its entries down the content box", menu_panel_and_entries},
    {"menu: an item's parts, from each end", menu_item_parts},
    {"menu: the highlight, and a disabled item's fade", menu_highlight_and_disabled},
    {"menu: its panel and its entries apart, and a cut one's arrows", menu_in_halves},
    {"tooltip: the bubble, its shadow and its line", tooltip_bubble_and_text},
    {"tooltip: text wraps in the room its shortcut leaves", tooltip_wraps_beside_its_shortcut},
    {"tooltip: the arrow on each side, inside the box it casts", tooltip_arrow_and_cast},
    {"tooltip: a block of facts, row by row", tooltip_facts},
    {"every page in every theme: no missing token, no shared id", every_page_every_theme},
    {"every primitive page records its states for the oracle", every_page_records_its_states},
    {"drawing the same state twice gives the same list", drawing_is_deterministic},
    {NULL, NULL},
};
