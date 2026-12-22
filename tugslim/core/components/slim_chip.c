/*
 * slim_chip.c — TugChip: tug-chip.tsx, styled by tug-chip.css.
 *
 * A `<span>`, content-box: 1px by 6px of padding around a 13px label at the
 * inherited normal line height, a 3px radius, the atom surface carrying a 9%
 * wash of the filled-action surface, and a 1px inset hairline of the atom
 * border at 32%. A removable chip has its ✕ 4px after the label: a
 * TugIconButton, the 2xs ghost icon button, whose 20px make the chip taller
 * and centre the label's line. The label is never elided, as the deck elides
 * one past 20ch.
 */
#include "slim_ui.h"

/* The chip's insides, from its origin. */
typedef struct {
    slim_text_metrics label;
    float line_h, content_h, remove_x, remove_side;
} chip_layout;

static const float kPadBlock = 1, kPadInline = 6, kGap = 4, kFontSize = 13;

static chip_layout lay_out(slim_ui *ui, const slim_chip *chip) {
    int weight = (int)slim_ui_number(ui, "tug-font-weight-regular");
    chip_layout l = {0};
    l.label = slim_ui_measure(ui, slim_ui_sans(ui), kFontSize, weight, 0, chip->label ? chip->label : "");
    l.line_h = l.content_h = slim_normal_line_height(l.label);
    if (chip->removable) {
        l.remove_side = slim_ui_number(ui, "tug-button-2xs-height");
        l.remove_x = kPadInline + l.label.width + kGap;
        l.content_h = l.remove_side > l.line_h ? l.remove_side : l.line_h;
    }
    return l;
}

slim_push_button slim_chip_remove_button(slim_pointer pointer) {
    return (slim_push_button){
        .icon = "X",
        .emphasis = SLIM_EMPHASIS_GHOST,
        .role = SLIM_ROLE_ACTION,
        .size = SLIM_SIZE_2XS,
        .pointer = pointer,
    };
}

slim_rect slim_chip_remove_box(slim_ui *ui, slim_point origin, const slim_chip *chip) {
    origin = slim_layout_point(origin);
    chip_layout l = lay_out(ui, chip);
    return (slim_rect){origin.x + l.remove_x, origin.y + kPadBlock + (l.content_h - l.remove_side) / 2,
                       l.remove_side, l.remove_side};
}

slim_rect slim_chip_draw(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                         const slim_chip *chip) {
    origin = slim_layout_point(origin);
    const float radius = 3;
    const char *label = chip->label ? chip->label : "";
    const char *family = slim_ui_sans(ui);
    int weight = (int)slim_ui_number(ui, "tug-font-weight-regular");
    chip_layout l = lay_out(ui, chip);

    slim_color ground = slim_ui_color(ui, "tugx-chip-bg");
    slim_color wash = slim_ui_color(ui, "tugx-chip-wash");
    slim_color hairline = slim_ui_color(ui, "tugx-chip-border");
    slim_color ink = slim_ui_color(ui, "tugx-chip-fg");
    slim_color fill = slim_mix(wash, 0.09f, ground);

    float content_w = l.label.width + (chip->removable ? kGap + l.remove_side : 0);
    slim_rect box = {origin.x, origin.y, content_w + 2 * kPadInline, l.content_h + 2 * kPadBlock};
    slim_quad q = {
        .rect = box,
        .radii = slim_radius(radius),
        .fill = fill,
        .fill_end = fill,
        .border_width = 1,
        .border = slim_mix(hairline, 0.32f, (slim_color){0, 0, 0, 0}),
    };
    slim_dl_quad(dl, id, &q);
    slim_point at = {box.x + kPadInline, slim_baseline_in(box.y + kPadBlock, l.content_h, l.label)};
    slim_dl_text(dl, slim_id_child(id, "label"), at, family, kFontSize, weight, ink, label);
    if (chip->removable && !chip->remove_apart) {
        slim_rect r = slim_chip_remove_box(ui, origin, chip);
        slim_push_button b = slim_chip_remove_button(chip->remove_pointer);
        slim_push_button_draw(dl, ui, slim_id_child(id, "remove"), (slim_point){r.x, r.y}, &b);
    }
    return box;
}
