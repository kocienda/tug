/*
 * slim_tooltip.c — a tooltip: the bubble, styled by tug-tooltip.css, and the
 * block of facts the deck puts in one, styled by cards/entity-tips.css.
 *
 * The bubble is content-box: the screen surface, a 1px border, a 6px radius,
 * the overlay shadow, and 6px by 10px of padding around text no wider than
 * 300px or facts no wider than 27rem. It is as wide as what it holds needs.
 *
 * Text and the shortcut's badge stand side by side, 6px apart and centred on
 * each other. The badge keeps its width and the text wraps in what is left.
 *
 * Facts are rows down the block, 2px apart, each as wide as the block. A list
 * of files is a grid: the marks, two characters wide; the paths, which take
 * the room to spare and wrap in it; and the counts, two ghost badges 2px
 * apart. A row of it is as tall as a badge, or as its path when that wraps,
 * with the path at its top and the mark and the counts at its middle.
 *
 * The arrow is a triangle in the bubble's ground, its base on the outside of
 * the border, which runs on between the two.
 */
#include "slim_shadow.h"
#include "slim_ui.h"

#include <math.h>
#include <stdio.h>

static const float kBorder = 1, kPadBlock = 6, kPadInline = 10, kRadius = 6;
static const float kTextWidth = 300, kFactsWidth = 432;
static const float kSize = 12, kLeading = 1.4f;
static const float kGap = 6, kKeySize = 10, kKeyPadBlock = 2, kKeyPadInline = 4, kKeyRadius = 3;
static const float kRowGap = 2, kSummaryClear = 6, kMoreClear = 1, kSecondaryOpacity = 0.85f;
static const float kColumnGap = 8, kFileGap = 1, kCountGap = 2;
static const int kMarkWeight = 600;

/* Where a pass over the content draws. With no list it only measures. */
typedef struct {
    slim_display_list *dl;
    slim_ui *ui;
} tip_pass;

static slim_text_style style_of(const char *family, float size, int weight) {
    return (slim_text_style){family, size, weight, 0, size * kLeading};
}

/* `text` wrapped at `width` with its corner at `at`: draws it, and returns the
 * box it takes. */
static slim_rect put_text(const tip_pass *p, slim_id id, slim_point at, const slim_text_style *style,
                          slim_color ink, const char *text, float width) {
    slim_wrapped_text wrapped;
    if (!slim_wrap(p->ui, style, text, width, &wrapped)) {
        return (slim_rect){at.x, at.y, 0, 0};
    }
    const slim_rect box = {at.x, at.y, wrapped.width, wrapped.height};
    if (p->dl) {
        slim_wrapped_text_draw(p->dl, id, at, style, ink, &wrapped);
    }
    slim_wrapped_text_free(&wrapped);
    return box;
}

/* ---- text and a shortcut --------------------------------------------------- */

static slim_point put_phrase(const tip_pass *p, slim_id id, slim_point at, const slim_tooltip *tip) {
    slim_ui *ui = p->ui;
    const int weight = (int)slim_ui_number(ui, "tug-font-weight-regular");
    const slim_text_style body = style_of(slim_ui_sans(ui), kSize, weight);
    const slim_color ink = slim_ui_color(ui, "tugx-tooltip-fg");
    const char *text = tip->text ? tip->text : "";
    const tip_pass measure = {NULL, ui};
    slim_text_metrics key = {0};
    slim_rect badge = {0};
    float room = kTextWidth;
    const bool has_key = tip->shortcut && tip->shortcut[0];
    if (has_key) {
        key = slim_ui_measure(ui, body.family, kKeySize, weight, 0, tip->shortcut);
        badge.w = key.width + 2 * (kKeyPadInline + kBorder);
        badge.h = kKeySize * kLeading + 2 * (kKeyPadBlock + kBorder);
        room -= badge.w + (text[0] ? kGap : 0);
    }
    const slim_rect box = put_text(&measure, id, at, &body, ink, text, room);
    const float h = fmaxf(box.h, badge.h);
    if (p->dl) {
        put_text(p, slim_id_child(id, "text"), (slim_point){at.x, at.y + slim_layout_unit((h - box.h) / 2)},
                 &body, ink, text, room);
    }
    if (!has_key) {
        return (slim_point){box.w, h};
    }
    badge.x = at.x + box.w + (text[0] ? kGap : 0);
    badge.y = at.y + slim_layout_unit((h - badge.h) / 2);
    if (p->dl) {
        const slim_color ground = slim_ui_color(ui, "tugx-tooltip-kbd-bg");
        const slim_quad q = {
            .rect = badge,
            .radii = slim_radius(kKeyRadius),
            .fill = ground,
            .fill_end = ground,
            .border_width = kBorder,
            .border = slim_ui_color(ui, "tugx-tooltip-kbd-border"),
        };
        const slim_id key_id = slim_id_child(id, "shortcut");
        slim_dl_quad(p->dl, key_id, &q);
        const slim_point base = {badge.x + kBorder + kKeyPadInline,
                                 slim_baseline_in(badge.y + kBorder + kKeyPadBlock, kKeySize * kLeading, key)};
        slim_dl_text(p->dl, slim_id_child(key_id, "label"), base, body.family, kKeySize, weight,
                     slim_ui_color(ui, "tugx-tooltip-kbd-fg"), tip->shortcut);
    }
    return (slim_point){badge.x + badge.w - at.x, h};
}

/* ---- facts ------------------------------------------------------------------ */

/* What every row is set in. */
typedef struct {
    slim_text_style body, title, mono, more;
    slim_color ink, muted;
    /* A list's: the size and height of a count, and the mark's column. */
    float count_size, count_height, mark_width;
    int count_weight;
} fact_type;

static fact_type fact_type_of(slim_ui *ui) {
    const char *sans = slim_ui_sans(ui), *mono = slim_ui_string(ui, "tug-font-family-mono");
    const float small = slim_ui_number(ui, "tug-font-size-xs");
    const int regular = (int)slim_ui_number(ui, "tug-font-weight-regular");
    fact_type t = {
        .body = style_of(sans, kSize, regular),
        .title = style_of(sans, kSize, (int)slim_ui_number(ui, "tug-font-weight-semibold")),
        .mono = style_of(mono, small, regular),
        .more = style_of(sans, small, regular),
        .ink = slim_ui_color(ui, "tugx-tooltip-fg"),
        .muted = slim_ui_color(ui, "tugx-tip-mono-fg"),
        .count_size = slim_ui_number(ui, "tugx-badge-text-sm"),
        .count_height = slim_ui_number(ui, "tugx-badge-height-sm"),
        .count_weight = (int)slim_ui_number(ui, "tug-font-weight-medium"),
    };
    /* `2ch`, in the mark's own weight. */
    t.mark_width = slim_layout_unit(2 * slim_ui_measure(ui, mono, small, kMarkWeight, 0, "0").advance);
    return t;
}

/* A file's two counts as they are written, and their widths. */
typedef struct {
    char added[16], removed[16];
    slim_text_metrics a, r;
    float width;
} file_counts;

static file_counts counts_of(slim_ui *ui, const fact_type *t, const slim_tooltip_file *file) {
    file_counts c;
    snprintf(c.added, sizeof(c.added), "+%d", file->added > 0 ? file->added : 0);
    snprintf(c.removed, sizeof(c.removed), "\u2212%d", file->removed > 0 ? file->removed : 0);
    c.a = slim_ui_measure(ui, t->mono.family, t->count_size, t->count_weight, 0, c.added);
    c.r = slim_ui_measure(ui, t->mono.family, t->count_size, t->count_weight, 0, c.removed);
    c.width = c.a.width + kCountGap + c.r.width;
    return c;
}

static float counts_width(slim_ui *ui, const fact_type *t, const slim_fact *fact) {
    float width = 0;
    for (int i = 0; i < fact->file_count; i++) {
        width = fmaxf(width, counts_of(ui, t, &fact->files[i]).width);
    }
    return width;
}

static void more_text(char *out, size_t room, int more) {
    snprintf(out, room, "\u2026 and %d more", more);
}

/* One file's mark and counts, on the middle of a row `h` tall. */
static void draw_file(const tip_pass *p, slim_id id, slim_point at, const fact_type *t,
                      const slim_tooltip_file *file, float counts_x, float h) {
    static const char *const letters[] = {"N", "M", "D"};
    static const char *const tones[] = {"success", "caution", "danger"};
    const int which = (unsigned)file->mark < 3 ? (int)file->mark : SLIM_FILE_CHANGED;
    const slim_text_metrics m =
        slim_ui_measure(p->ui, t->mono.family, t->mono.size, kMarkWeight, 0, letters[which]);
    const float line = slim_layout_unit(t->mono.line_height);
    const slim_point mark = {at.x + slim_layout_unit((t->mark_width - m.width) / 2),
                             slim_baseline_in(at.y + slim_layout_unit((h - line) / 2), t->mono.line_height, m)};
    slim_dl_text(p->dl, slim_id_child(id, "mark"), mark, t->mono.family, t->mono.size, kMarkWeight,
                 slim_ui_color(p->ui, "tug7-element-tone-text-normal-%s-rest", tones[which]), letters[which]);
    const file_counts c = counts_of(p->ui, t, file);
    /* A badge's text is a line as tall as its size, in the middle of it. */
    const float top = at.y + slim_layout_unit((h - t->count_height) / 2) +
                      slim_layout_unit((t->count_height - t->count_size) / 2);
    slim_dl_text(p->dl, slim_id_child(id, "added"),
                 (slim_point){counts_x, slim_baseline_in(top, t->count_size, c.a)}, t->mono.family,
                 t->count_size, t->count_weight, t->ink, c.added);
    slim_dl_text(p->dl, slim_id_child(id, "removed"),
                 (slim_point){counts_x + c.a.width + kCountGap, slim_baseline_in(top, t->count_size, c.r)},
                 t->mono.family, t->count_size, t->count_weight, t->ink, c.removed);
}

/* A list of files in a block `width` wide. Returns its height. */
static float put_files(const tip_pass *p, slim_id id, slim_point at, const fact_type *t,
                       const slim_fact *fact, float width) {
    const float counts = counts_width(p->ui, t, fact);
    const float path_x = at.x + t->mark_width + kColumnGap;
    const float path_w = fmaxf(width - t->mark_width - counts - 2 * kColumnGap, 1);
    float y = at.y;
    for (int i = 0; i < fact->file_count; i++) {
        const slim_tooltip_file *file = &fact->files[i];
        const slim_id row = slim_id_index(id, (uint32_t)i);
        y += i > 0 ? kFileGap : 0;
        const slim_rect path = put_text(p, slim_id_child(row, "path"), (slim_point){path_x, y}, &t->mono,
                                        t->ink, file->path ? file->path : "", path_w);
        const float h = fmaxf(path.h, t->count_height);
        if (p->dl) {
            draw_file(p, row, (slim_point){at.x, y}, t, file, at.x + width - counts, h);
        }
        y += h;
    }
    if (fact->more > 0) {
        char text[40];
        more_text(text, sizeof(text), fact->more);
        y += kRowGap + kMoreClear;
        y += put_text(p, slim_id_child(id, "more"), (slim_point){at.x, y}, &t->more, t->muted, text, width).h;
    }
    return y - at.y;
}

static const slim_text_style *fact_style(const fact_type *t, slim_fact_kind kind) {
    return kind == SLIM_FACT_TITLE ? &t->title : kind == SLIM_FACT_MONO ? &t->mono : &t->body;
}

/* The width the facts would take unwrapped, up to the most they may. */
static float facts_width(slim_ui *ui, const fact_type *t, const slim_tooltip *tip) {
    const tip_pass measure = {NULL, ui};
    const slim_point zero = {0, 0};
    float width = 0;
    for (int i = 0; i < tip->fact_count; i++) {
        const slim_fact *fact = &tip->facts[i];
        if (fact->kind != SLIM_FACT_FILES) {
            width = fmaxf(width, put_text(&measure, 0, zero, fact_style(t, fact->kind), t->ink, fact->text,
                                          kFactsWidth).w);
            continue;
        }
        float path = 0;
        for (int f = 0; f < fact->file_count; f++) {
            path = fmaxf(path, put_text(&measure, 0, zero, &t->mono, t->ink, fact->files[f].path, 0).w);
        }
        width = fmaxf(width, t->mark_width + path + counts_width(ui, t, fact) + 2 * kColumnGap);
        if (fact->more > 0) {
            char text[40];
            more_text(text, sizeof(text), fact->more);
            width = fmaxf(width, put_text(&measure, 0, zero, &t->more, t->ink, text, 0).w);
        }
    }
    return fminf(width, kFactsWidth);
}

static slim_point put_facts(const tip_pass *p, slim_id id, slim_point at, const slim_tooltip *tip) {
    const fact_type t = fact_type_of(p->ui);
    const float width = facts_width(p->ui, &t, tip);
    float y = at.y;
    for (int i = 0; i < tip->fact_count; i++) {
        const slim_fact *fact = &tip->facts[i];
        const slim_id row = slim_id_index(id, (uint32_t)i);
        y += i > 0 ? kRowGap : 0;
        if (fact->kind == SLIM_FACT_FILES) {
            y += put_files(p, row, (slim_point){at.x, y}, &t, fact, width);
            continue;
        }
        y += fact->kind == SLIM_FACT_SUMMARY ? kSummaryClear : 0;
        const bool faded = p->dl && fact->kind == SLIM_FACT_SECONDARY;
        if (faded) {
            slim_dl_group_begin(p->dl, row, kSecondaryOpacity);
        }
        y += put_text(p, row, (slim_point){at.x, y}, fact_style(&t, fact->kind),
                      fact->kind == SLIM_FACT_MONO ? t.muted : t.ink, fact->text, width).h;
        if (faded) {
            slim_dl_group_end(p->dl, row);
        }
    }
    return (slim_point){width, y - at.y};
}

/* ---- the bubble -------------------------------------------------------------- */

/* The content with its corner at `at`: draws it, and returns its size. */
static slim_point put_content(const tip_pass *p, slim_id id, slim_point at, const slim_tooltip *tip) {
    return tip->fact_count > 0 ? put_facts(p, id, at, tip) : put_phrase(p, id, at, tip);
}

static slim_rect bubble_of(slim_ui *ui, slim_point origin, const slim_tooltip *tip) {
    const tip_pass measure = {NULL, ui};
    const slim_point inside = put_content(&measure, 0, (slim_point){0, 0}, tip);
    return (slim_rect){origin.x, origin.y, inside.x + 2 * (kPadInline + kBorder),
                       inside.y + 2 * (kPadBlock + kBorder)};
}

/* The arrow's box on the edge of `bubble` that faces the part. */
static slim_rect arrow_box(slim_rect bubble, slim_tooltip_arrow arrow) {
    const float base = SLIM_TOOLTIP_ARROW_BASE, length = SLIM_TOOLTIP_ARROW_LENGTH;
    const float from = arrow.at - base / 2;
    switch (arrow.side) {
    case SLIM_SIDE_TOP:
        return (slim_rect){bubble.x + from, bubble.y + bubble.h, base, length};
    case SLIM_SIDE_BOTTOM:
        return (slim_rect){bubble.x + from, bubble.y - length, base, length};
    case SLIM_SIDE_RIGHT:
        return (slim_rect){bubble.x - length, bubble.y + from, length, base};
    case SLIM_SIDE_LEFT:
        return (slim_rect){bubble.x + bubble.w, bubble.y + from, length, base};
    default:
        return (slim_rect){0, 0, 0, 0};
    }
}

static void draw_arrow(slim_display_list *dl, slim_id id, slim_rect box, slim_side side, slim_color ink) {
    static const uint8_t ops[] = {SLIM_PATH_MOVE, SLIM_PATH_LINE, SLIM_PATH_LINE, SLIM_PATH_CLOSE};
    /* Its base on the bubble and its point away from it. */
    static const float points[][6] = {
        [SLIM_SIDE_TOP] = {0, 0, 10, 0, 5, 5},
        [SLIM_SIDE_RIGHT] = {5, 0, 5, 10, 0, 5},
        [SLIM_SIDE_BOTTOM] = {0, 5, 10, 5, 5, 0},
        [SLIM_SIDE_LEFT] = {0, 0, 0, 10, 5, 5},
    };
    const slim_shape_part part = {.ops = ops, .op_count = 4, .coords = points[side], .paint = SLIM_PAINT_FILL};
    const slim_shape shape = {.grid_w = box.w, .grid_h = box.h, .parts = &part, .part_count = 1};
    slim_dl_shape(dl, id, box, &shape, SLIM_PAINT_FILL, 0, ink);
}

static bool has_arrow(slim_side side) { return side >= SLIM_SIDE_TOP && side <= SLIM_SIDE_LEFT; }

slim_tooltip_size slim_tooltip_measure(slim_ui *ui, const slim_tooltip *tip, slim_side side) {
    const slim_rect bubble = bubble_of(ui, (slim_point){0, 0}, tip);
    slim_tooltip_size size = {.bubble = bubble, .cast = bubble};
    float left = 0, top = 0, right = bubble.w, bottom = bubble.h;
    const slim_shadow shadow = slim_ui_shadow(ui, "tugx-tooltip-shadow", bubble, kRadius);
    slim_shadow_mask mask;
    if (slim_shadow_mask_of(&mask, &shadow, 1)) {
        left = fminf(left, mask.x);
        top = fminf(top, mask.y);
        right = fmaxf(right, mask.x + (float)mask.w);
        bottom = fmaxf(bottom, mask.y + (float)mask.h);
    }
    if (has_arrow(side)) {
        /* Wherever along its edge it stands, it is inside the bubble's span. */
        const slim_rect a = arrow_box(bubble, (slim_tooltip_arrow){side, SLIM_TOOLTIP_ARROW_BASE / 2});
        left = fminf(left, a.x);
        top = fminf(top, a.y);
        right = fmaxf(right, a.x + a.w);
        bottom = fmaxf(bottom, a.y + a.h);
    }
    size.cast = (slim_rect){left, top, right - left, bottom - top};
    return size;
}

slim_rect slim_tooltip_draw(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                            const slim_tooltip *tip, slim_tooltip_arrow arrow) {
    const slim_rect bubble = bubble_of(ui, slim_layout_point(origin), tip);
    const slim_color ground = slim_ui_color(ui, "tugx-tooltip-bg");
    const slim_shadow shadow = slim_ui_shadow(ui, "tugx-tooltip-shadow", bubble, kRadius);
    slim_dl_shadow(dl, slim_id_child(id, "shadow"), &shadow);
    const slim_quad q = {
        .rect = bubble,
        .radii = slim_radius(kRadius),
        .fill = ground,
        .fill_end = ground,
        .border_width = kBorder,
        .border = slim_ui_color(ui, "tugx-tooltip-border"),
    };
    slim_dl_quad(dl, id, &q);
    const tip_pass draw = {dl, ui};
    put_content(&draw, id, (slim_point){bubble.x + kBorder + kPadInline, bubble.y + kBorder + kPadBlock}, tip);
    if (has_arrow(arrow.side)) {
        draw_arrow(dl, slim_id_child(id, "arrow"), arrow_box(bubble, arrow), arrow.side, ground);
    }
    return bubble;
}
