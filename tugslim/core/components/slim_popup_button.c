/*
 * slim_popup_button.c — TugPopupButton: tug-popup-button.tsx, which is
 * internal/tug-button.tsx in its outlined option look with a chevron after
 * the label, styled by internal/tug-button.css.
 *
 * It is a push button's box in all but its padding: 0.75rem on the left at
 * every size, so its label stands over its menu's, and the size's own on the
 * right. The label keeps its case. After it come the button's 0.5rem gap, the
 * trailing slot's 0.125rem margin, and a chevron at six tenths, 1rem square:
 * the component asks for 12px, and the button's rule for its svgs wins.
 */
#include "slim_icons.h"
#include "slim_ui.h"

#include <math.h>

static const float kBorder = 1, kLeft = 12, kGap = 8, kTrailing = 2, kChevron = 16;
static const float kChevronOpacity = 0.6f;

slim_rect slim_popup_button_draw(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                                 const slim_popup_button *b) {
    origin = slim_layout_point(origin);
    slim_size size = b->size > SLIM_SIZE_LG ? SLIM_SIZE_LG : b->size;
    const char *sz = slim_size_name(size);
    const float height = slim_ui_number(ui, "tug-button-%s-height", sz);
    const float right = slim_ui_number(ui, "tug-button-%s-padding-inline", sz);
    const float font_size = slim_ui_number(ui, "tug-button-%s-font-size", sz);
    const float radius = slim_ui_number(ui, "%s", slim_ui_button_radius(size));
    const int weight = (int)slim_ui_number(ui, "tug-font-weight-semibold");
    /* A disabled button rests. */
    const char *state = b->disabled ? "rest" : slim_ui_pointer_state(b->pointer);
    const float opacity = b->disabled ? slim_ui_number(ui, "tugx-control-disabled-opacity") : 1;
    const slim_color fill = slim_ui_color(ui, "tug7-surface-control-primary-outlined-option-%s", state);
    slim_color mark = slim_ui_color(ui, "tug7-element-control-icon-outlined-option-%s", state);
    mark.a *= kChevronOpacity;

    const char *family = slim_ui_sans(ui);
    const char *label = b->label ? b->label : "";
    const slim_text_metrics m = slim_ui_measure(ui, family, font_size, weight, 0, label);
    /* The labels share a cell as wide as the widest, each at its left. */
    float cell = m.width;
    for (int i = 0; i < b->label_count; i++) {
        cell = fmaxf(cell, slim_ui_measure(ui, family, font_size, weight, 0, b->labels[i]).width);
    }

    const float text_x = origin.x + kBorder + kLeft;
    const float mark_x = text_x + cell + kGap + kTrailing;
    const slim_rect box = {origin.x, origin.y, mark_x + kChevron + right + kBorder - origin.x, height};
    const slim_quad q = {
        .rect = box,
        .radii = slim_radius(radius),
        .fill = fill,
        .fill_end = fill,
        .border_width = kBorder,
        .border = slim_ui_color(ui, "tug7-element-control-border-outlined-option-%s", state),
    };
    if (opacity < 1) {
        slim_dl_group_begin(dl, id, opacity);
    }
    slim_dl_quad(dl, id, &q);
    const slim_point at = {
        slim_centred_text_x(text_x, m),
        slim_baseline_in(box.y + kBorder, height - 2 * kBorder, m),
    };
    slim_dl_text(dl, slim_id_child(id, "label"), at, family, font_size, weight,
                 slim_ui_color(ui, "tug7-element-control-text-outlined-option-%s", state), label);
    slim_dl_icon(dl, slim_id_child(id, "chevron"),
                 (slim_rect){mark_x, box.y + (height - kChevron) / 2, kChevron, kChevron}, "ChevronDown",
                 SLIM_ICON_STROKE, mark);
    if (opacity < 1) {
        slim_dl_group_end(dl, id);
    }
    return box;
}
