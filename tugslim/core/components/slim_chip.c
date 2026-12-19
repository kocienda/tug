/*
 * slim_chip.c — TugChip: tug-chip.tsx, styled by tug-chip.css.
 *
 * A `<span>`, content-box: 1px by 6px of padding around a 13px label at the
 * inherited normal line height, a 3px radius, the atom surface carrying a 9%
 * wash of the filled-action surface, and a 1px inset hairline of the atom
 * border at 32%. The remove button a chip grows with `onRemove` is not
 * ported; the spike's chips are labels.
 */
#include "slim_ui.h"

slim_rect slim_chip_draw(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                         const slim_chip *chip) {
    origin = slim_layout_point(origin);
    const float pad_block = 1, pad_inline = 6, radius = 3, font_size = 13;
    const char *label = chip->label ? chip->label : "";
    const char *family = slim_ui_sans(ui);
    int weight = (int)slim_ui_number(ui, "tug-font-weight-regular");
    slim_text_metrics m = slim_ui_measure(ui, family, font_size, weight, 0, label);
    float line_h = slim_normal_line_height(m);

    slim_color ground = slim_ui_color(ui, "tugx-chip-bg");
    slim_color wash = slim_ui_color(ui, "tugx-chip-wash");
    slim_color hairline = slim_ui_color(ui, "tugx-chip-border");
    slim_color ink = slim_ui_color(ui, "tugx-chip-fg");
    slim_color fill = slim_mix(wash, 0.09f, ground);

    slim_rect box = {origin.x, origin.y, m.width + 2 * pad_inline, line_h + 2 * pad_block};
    slim_quad q = {
        .rect = box,
        .radii = slim_radius(radius),
        .fill = fill,
        .fill_end = fill,
        .border_width = 1,
        .border = slim_mix(hairline, 0.32f, (slim_color){0, 0, 0, 0}),
    };
    slim_dl_quad(dl, id, &q);
    slim_point at = {box.x + pad_inline, slim_baseline_in(box.y + pad_block, line_h, m)};
    slim_dl_text(dl, slim_id_child(id, "label"), at, family, font_size, weight, ink, label);
    return box;
}
