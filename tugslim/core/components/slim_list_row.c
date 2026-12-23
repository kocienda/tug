/*
 * slim_list_row.c — TugListRow: tug-list-row.tsx, styled by tug-list-row.css.
 *
 * Border-box and full width. The row pads its content by the block and inline
 * padding tokens, plus the indicator gutter at the leading edge; its content
 * is a column of the title (TugLabel size md, medium) and, when there is one,
 * the subtitle (size sm, calm: the muted ink) with the content gap between,
 * each a line box of 1.4 em at 0.01em tracking. WebKit lays the line out at
 * the exact 1.4 em, then holds each label's height in layout units, so a
 * 19.6px line is a 19.59375px box: the row is that much shorter, and the
 * subtitle starts that much higher, while each baseline still sits where the
 * exact line puts it.
 *
 * Paint, in the stylesheet's order: a flush row is transparent and grazes the
 * neutral hover wash under the pointer; a pill rests on the outlined-action
 * surface inside its border. A selected row of either lays its ground and
 * then the quiet selection wash over it. A row under a press shows the press
 * layer, the `::after` that sits above the row's fill and below its text.
 *
 * A leading icon stands before the text with the row's gap between, in the
 * title's ink. The icon and the text are each centred on the row, so an icon
 * taller than the text makes the row taller.
 */
#include "slim_icons.h"
#include "slim_ui.h"

#include <math.h>

/* A line of the row, cut to `room` when there is one. */
static void put_line(slim_display_list *dl, slim_id id, slim_point at, const char *family, float size,
                     int weight, float tracking, slim_color ink, const char *text, const slim_rect *room) {
    if (room) {
        slim_dl_text_clipped(dl, id, at, family, size, weight, tracking, ink, text, *room);
    } else {
        slim_dl_text_tracked(dl, id, at, family, size, weight, tracking, ink, text);
    }
}

slim_rect slim_list_row_draw(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                             float width, const slim_list_row *row) {
    origin = slim_layout_point(origin);
    float pad_block = slim_ui_number(ui, "tugx-list-row-padding-block");
    float pad_inline = slim_ui_number(ui, "tugx-list-row-padding-inline");
    float gutter = slim_ui_number(ui, "tugx-list-row-indicator-gutter");
    float content_gap = slim_ui_number(ui, "tugx-list-row-content-gap");
    float title_size = slim_ui_number(ui, "tug-font-size-md");
    float subtitle_size = slim_ui_number(ui, "tug-font-size-sm");
    int weight = (int)slim_ui_number(ui, "tug-font-weight-medium");
    bool pill = row->variant == SLIM_LIST_ROW_PILL;
    float border = pill ? 1 : 0;

    float title_line = title_size * 1.4f;
    float subtitle_line = subtitle_size * 1.4f;
    float title_box = slim_layout_unit(title_line);
    float subtitle_box = slim_layout_unit(subtitle_line);
    float content_h = title_box + (row->subtitle ? content_gap + subtitle_box : 0);
    const bool has_icon = slim_icon_named(row->icon) != NULL;
    const float icon_size = !has_icon ? 0 : row->icon_size > 0 ? row->icon_size : 16;
    const float lead = has_icon ? icon_size + slim_ui_number(ui, "tugx-list-row-gap") : 0;
    const float inner_h = fmaxf(content_h, icon_size);
    slim_rect box = {origin.x, origin.y, width, inner_h + 2 * pad_block + 2 * border};

    bool hover = row->pointer != SLIM_POINTER_REST;
    slim_corners radii = slim_radius(pill ? slim_ui_number(ui, "tugx-list-row-pill-radius") : 0);
    slim_color clear = {0, 0, 0, 0};
    slim_color ground = clear;
    slim_color edge = clear;
    if (pill) {
        ground = slim_ui_color(ui, hover && !row->selected ? "tugx-list-row-pill-hover-bg"
                                                            : "tugx-list-row-pill-rest-bg");
        edge = slim_ui_color(ui, hover && !row->selected ? "tugx-list-row-pill-hover-border"
                                                          : "tugx-list-row-pill-rest-border");
    } else if (hover && !row->selected) {
        ground = slim_ui_color(ui, "tugx-list-row-flush-hover-bg");
    }
    if (row->selected) {
        ground = slim_ui_color(ui, "tugx-list-row-ground");
    }
    slim_quad q = {
        .rect = box,
        .radii = radii,
        .fill = ground,
        .fill_end = ground,
        .border_width = border,
        .border = edge,
        .border_later = true,
    };
    slim_dl_quad(dl, id, &q);
    if (row->selected) {
        slim_color wash = slim_ui_color(
            ui, hover ? "tugx-list-row-selected-hover-bg" : "tugx-list-row-selected-bg");
        /* The deck paints the wash as a one-colour `linear-gradient` over the
         * ground's background-color: a background layer, under the border. */
        slim_quad w = {.rect = box,
                       .radii = radii,
                       .fill = wash,
                       .fill_end = wash,
                       .gradient = !pill,
                       .border_width = border,
                       .border = edge,
                       .border_later = true};
        slim_dl_quad(dl, slim_id_child(id, "selection"), &w);
        /* A selected flush row's top layer is the chrome's selection rule, a
         * hard-stopped `linear-gradient` down the leading edge. Both knobs
         * fall back to nothing, so a theme that sets neither paints none. */
        float rule_w = slim_token_number(ui->theme, "tugx-chrome-selection-rule-width", 0);
        slim_color rule =
            slim_token_color(ui->theme, "tugx-chrome-selection-rule-color", (slim_color){0, 0, 0, 0});
        if (!pill && rule_w > 0 && rule.a > 0) {
            slim_quad r = {.rect = {box.x, box.y, rule_w, box.h},
                           .fill = rule,
                           .fill_end = rule,
                           .gradient = true};
            slim_dl_quad(dl, slim_id_child(id, "rule"), &r);
        }
    }
    /* The border, over every background layer. */
    if (border > 0) {
        slim_quad ring = {.rect = box, .radii = radii, .border_width = border, .border = edge};
        slim_dl_quad(dl, slim_id_child(id, "border"), &ring);
    }
    if (row->pointer == SLIM_POINTER_ACTIVE) {
        slim_color press = slim_ui_color(ui, row->selected ? "tugx-list-row-selected-pressed-bg"
                                                           : "tugx-list-row-pressed-bg");
        /* The press is the row's `::after` at `inset: 0`: the padding box,
         * inside the border and painted above it, with the row's radius
         * inherited as it is. */
        slim_quad p = {
            .rect = {box.x + border, box.y + border, box.w - 2 * border, box.h - 2 * border},
            .radii = radii,
            .fill = press,
            .fill_end = press,
        };
        slim_dl_quad(dl, slim_id_child(id, "press"), &p);
    }

    const char *family = slim_ui_sans(ui);
    /* The label's box starts on layout units: a row at 24 with 17.2 of
     * border, padding and gutter sets its text at 41.1875, not 41.2. */
    float start = slim_layout_unit(box.x + border + pad_inline + gutter);
    float x = start + lead;
    float top = box.y + border + pad_block + slim_layout_unit((inner_h - content_h) / 2);
    slim_color ink = slim_ui_color(ui, "tugx-list-row-text");
    if (has_icon) {
        slim_rect mark = {start,
                          box.y + border + pad_block + slim_layout_unit((inner_h - icon_size) / 2),
                          icon_size, icon_size};
        slim_dl_icon(dl, slim_id_child(id, "icon"), mark, row->icon, SLIM_ICON_STROKE, ink);
    }
    const char *title = row->title ? row->title : "";
    float title_tracking = 0.01f * title_size;
    slim_text_metrics tm = slim_ui_measure(ui, family, title_size, weight, title_tracking, title);
    const slim_rect room = {x, box.y, fmaxf(0, box.x + box.w - border - row->trail - x), box.h};
    put_line(dl, slim_id_child(id, "title"), (slim_point){x, slim_baseline_in(top, title_line, tm)},
             family, title_size, weight, title_tracking, ink, title, row->trail > 0 ? &room : NULL);
    if (row->subtitle) {
        slim_color muted = slim_ui_color(ui, "tug7-element-global-text-normal-muted-rest");
        float sub_tracking = 0.01f * subtitle_size;
        slim_text_metrics sm =
            slim_ui_measure(ui, family, subtitle_size, weight, sub_tracking, row->subtitle);
        float sub_top = top + title_box + content_gap;
        put_line(dl, slim_id_child(id, "subtitle"),
                 (slim_point){x, slim_baseline_in(sub_top, subtitle_line, sm)}, family, subtitle_size,
                 weight, sub_tracking, muted, row->subtitle, row->trail > 0 ? &room : NULL);
    }
    return box;
}

slim_point slim_list_row_title_field(slim_ui *ui, const slim_list_row *row, slim_text_field *look) {
    float size = slim_ui_number(ui, "tug-font-size-md");
    int weight = (int)slim_ui_number(ui, "tug-font-weight-medium");
    float gap = slim_ui_number(ui, "tugx-list-row-gap");
    float border = row->variant == SLIM_LIST_ROW_PILL ? 1 : 0;
    bool has_icon = slim_icon_named(row->icon) != NULL;
    float icon_size = !has_icon ? 0 : row->icon_size > 0 ? row->icon_size : 16;

    /* The field's border and padding, which stand out past its text. */
    float outset = 1 + 0.5f * size;
    if (has_icon) {
        outset = fmaxf(1.5f, fminf(outset, gap / 2));
    }
    *look = (slim_text_field){
        .in_line = true,
        .pad = outset - 1,
        .weight = weight,
        .line = {.size = size, .weight = weight, .line_height = size * 1.4f, .tracking = 0.01f * size},
    };

    /* The title's place, as `slim_list_row_draw` sets it. */
    float title_box = slim_layout_unit(size * 1.4f);
    float content_h = title_box;
    if (row->subtitle) {
        content_h += slim_ui_number(ui, "tugx-list-row-content-gap") +
                     slim_layout_unit(slim_ui_number(ui, "tug-font-size-sm") * 1.4f);
    }
    float x = slim_layout_unit(border + slim_ui_number(ui, "tugx-list-row-padding-inline") +
                               slim_ui_number(ui, "tugx-list-row-indicator-gutter")) +
              (has_icon ? icon_size + gap : 0);
    float y = border + slim_ui_number(ui, "tugx-list-row-padding-block") +
              slim_layout_unit((fmaxf(content_h, icon_size) - content_h) / 2);
    return (slim_point){x - outset, y};
}
