/*
 * slim_segmented_control.c — TugSegmentedControl: tug-segmented-control.tsx,
 * styled by tug-segmented-control.css, in its default form: single
 * selection, not animated, default emphasis, no role.
 *
 * The root is a `<div>`, content-box: a 1px border and 2px of padding around
 * an inline grid of equal (1fr) columns with a 4px column gap, its content at
 * least the size's min-height. Every segment is as wide as the widest one's
 * label plus the size's side padding, and stretches to the row's height. The
 * selected segment paints its own pill in the selection blue (the
 * non-animated arm); an unselected segment under the pointer takes the hover
 * ink and a 7% wash of it, and one a press is over takes the pressed ink and
 * the pressed wash, the selected one its pressed pill (the `:active` rules). Between two unselected neighbours a 1px pipe in
 * the border colour stands at the later segment's left edge, inset 12.5% top
 * and bottom (the `::before` rule); a selected neighbour hides it, since the
 * selection fill owns that seam. A disabled group fades as a whole.
 *
 * A segment's icon stands before its label, after it, or on both sides, 6px
 * from it and in its ink, the whole run centred. A segment with an icon and no
 * label is padded less at the sides, though it is still as wide as the widest.
 */
#include "slim_icons.h"
#include "slim_ui.h"

#include <math.h>
#include <stdio.h>

typedef struct {
    const char *root_radius;
    float inset; /* the segment pill's radius is the root's less this */
    float min_height;
    const char *padding;
    const char *font; /* NULL: 10px, as the 2xs rule writes it */
    float icon;
    const char *icon_only_padding;
} segment_metrics;

/* .tug-segmented-control-<size> and its single-selection item rules. */
static segment_metrics metrics_for(slim_size size) {
    switch (size) {
    case SLIM_SIZE_2XS:
        return (segment_metrics){"tug-radius-sm", 2, 20, "tug-space-md", NULL, 10, "tug-space-xs"};
    case SLIM_SIZE_XS:
        return (segment_metrics){"tug-radius-sm", 2, 22, "tug-space-lg", "tug-font-size-2xs", 12, "tug-space-xs"};
    case SLIM_SIZE_SM:
        return (segment_metrics){"tug-radius-md", 3, 26, "tug-space-lg", "tug-font-size-xs", 14, "tug-space-sm"};
    case SLIM_SIZE_MD:
        return (segment_metrics){"tug-radius-lg", 3, 30, "tug-space-xl", "tug-font-size-sm", 16, "tug-space-md"};
    default:
        return (segment_metrics){"tug-radius-xl", 3, 36, "tug-space-2xl", "tug-font-size-md", 18, "tug-space-lg"};
    }
}

slim_rect slim_segmented_control_draw(slim_display_list *dl, slim_ui *ui, slim_id id,
                                      slim_point origin, const slim_segmented_control *c) {
    origin = slim_layout_point(origin);
    segment_metrics k = metrics_for(c->size);
    const float border = 1, padding = 2, gap = 4;
    float radius = slim_ui_number(ui, "%s", k.root_radius);
    float side = slim_ui_number(ui, "%s", k.padding);
    float font_size = k.font ? slim_ui_number(ui, "%s", k.font) : 10;
    int weight = (int)slim_ui_number(ui, "tug-font-weight-medium");
    const char *family = slim_ui_sans(ui);
    float opacity = c->disabled ? slim_ui_number(ui, "tugx-control-disabled-opacity") : 1;

    enum { kMaxItems = 16 };
    int n = c->count < kMaxItems ? c->count : kMaxItems;
    slim_text_metrics m[kMaxItems];
    float run[kMaxItems]; /* each segment's label and icons, with the gaps between */
    bool before[kMaxItems], after[kMaxItems];
    const float icon_gap = 6, icon_only_side = slim_ui_number(ui, "%s", k.icon_only_padding);
    float widest = 0, line = 0;
    for (int i = 0; i < n; i++) {
        const bool labelled = c->items[i] != NULL;
        const bool has_icon = c->icons && slim_icon_named(c->icons[i].name) != NULL;
        after[i] = has_icon && labelled && c->icons[i].position != SLIM_ICON_LEFT;
        before[i] = has_icon && !(labelled && c->icons[i].position == SLIM_ICON_RIGHT);
        m[i] = slim_ui_measure(ui, family, font_size, weight, 0, labelled ? c->items[i] : "");
        const float beside = k.icon + (labelled ? icon_gap : 0);
        run[i] = m[i].width + (before[i] ? beside : 0) + (after[i] ? beside : 0);
        widest = fmaxf(widest, run[i] + 2 * (has_icon && !labelled ? icon_only_side : side));
        line = fmaxf(line, m[i].ascent + m[i].descent + m[i].leading);
    }
    float row_h = fmaxf(k.min_height, line);
    float content_w = n > 0 ? n * widest + (n - 1) * gap : 0;
    slim_rect box = {origin.x, origin.y, content_w + 2 * (padding + border),
                     row_h + 2 * (padding + border)};

    slim_color ground = slim_ui_color(ui, "tug7-surface-segment-primary-normal-plain-rest");
    slim_color frame = slim_ui_color(ui, "tug7-element-segment-border-normal-plain-rest");
    slim_quad q = {
        .rect = box,
        .radii = slim_radius(radius),
        .fill = ground,
        .fill_end = ground,
        .border_width = border,
        .border = frame,
    };
    /* `opacity` fades the group, its pill and its labels together. */
    if (opacity < 1) {
        slim_dl_group_begin(dl, id, opacity);
    }
    slim_dl_quad(dl, id, &q);

    slim_color on = slim_ui_color(ui, "tug7-surface-toggle-primary-normal-on-rest");
    slim_color on_pressed = slim_ui_color(ui, "tug7-surface-toggle-primary-normal-on-active");
    slim_color ink_on = slim_ui_color(ui, "tug7-element-segment-text-normal-active-rest");
    slim_color ink = slim_ui_color(ui, "tug7-element-segment-text-normal-plain-rest");
    slim_color ink_hover = slim_ui_color(ui, "tug7-element-segment-text-normal-plain-hover");
    slim_color ink_pressed = slim_ui_color(ui, "tug7-element-segment-text-normal-plain-active");
    slim_color wash_pressed = slim_ui_color(ui, "tug7-surface-segment-primary-normal-plain-active");
    for (int i = 0; i < n; i++) {
        slim_id seg = slim_id_index(id, (uint32_t)i);
        slim_rect cell = {box.x + border + padding + i * (widest + gap), box.y + border + padding,
                          widest, row_h};
        bool selected = i == c->selected;
        bool pressed = !c->disabled && i == c->pressed;
        bool hovered = !c->disabled && !selected && !pressed && i == c->hovered;
        slim_color fill = {0, 0, 0, 0};
        slim_color text = ink;
        if (selected) {
            fill = pressed ? on_pressed : on;
            text = ink_on;
        } else if (pressed) {
            text = ink_pressed;
            fill = wash_pressed;
        } else if (hovered) {
            text = ink_hover;
            fill = slim_mix(ink_hover, 0.07f, (slim_color){0, 0, 0, 0});
        }
        if (fill.a > 0) {
            slim_quad pill = {
                .rect = cell,
                .radii = slim_radius(radius - k.inset),
                .fill = fill,
                .fill_end = fill,
            };
            slim_dl_quad(dl, slim_id_child(seg, "pill"), &pill);
        }
        /* The pipe is the segment's own `::before`, so it paints over the
         * segment's wash and under its label. Its insets are percentages of
         * the segment's height, resolved to layout units. */
        if (i > 0 && !selected && i - 1 != c->selected) {
            float inset = slim_layout_unit(cell.h * 0.125f);
            slim_quad pipe = {
                .rect = {cell.x, cell.y + inset, 1, cell.h - 2 * inset},
                .fill = frame,
                .fill_end = frame,
            };
            slim_dl_quad(dl, slim_id_child(seg, "pipe"), &pipe);
        }
        /* The label and its icons are centred in the segment as one run, on
         * layout units, and the label's text is centred in its own box. */
        float span_x = slim_layout_unit(cell.x + (cell.w - run[i]) / 2);
        slim_rect mark = {span_x, cell.y + (cell.h - k.icon) / 2, k.icon, k.icon};
        if (before[i]) {
            slim_dl_icon(dl, slim_id_child(seg, "icon"), mark, c->icons[i].name, SLIM_ICON_STROKE,
                         text);
            span_x += k.icon + icon_gap;
        }
        if (after[i]) {
            mark.x = span_x + m[i].width + icon_gap;
            slim_dl_icon(dl, slim_id_child(seg, "icon-after"), mark, c->icons[i].name,
                         SLIM_ICON_STROKE, text);
        }
        if (c->items[i]) {
            slim_point at = {slim_centred_text_x(span_x, m[i]),
                             slim_baseline_in(cell.y, cell.h, m[i])};
            slim_dl_text(dl, slim_id_child(seg, "label"), at, family, font_size, weight, text,
                         c->items[i]);
        }
    }
    if (opacity < 1) {
        slim_dl_group_end(dl, id);
    }
    return box;
}
