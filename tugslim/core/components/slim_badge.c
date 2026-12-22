/*
 * slim_badge.c — TugBadge: tug-badge.tsx, styled by tug-badge.css.
 *
 * A `<span>`, content-box: the size's height token is the content height, so
 * the 1px border (transparent unless the emphasis paints it) sits outside it;
 * the label is the size's text token at line-height 1 in the medium sans,
 * centred, with the size's inline padding and a 2px radius. Filled badges
 * read the control slot's tokens, the other emphases the badge slot's.
 *
 * A ghost badge paints no chrome, so `.tug-badge[data-emphasis="ghost"]`
 * zeroes its padding and its border, and its label sits flush with the
 * badge's edges.
 *
 * An icon before the label is as large as the size's text, in the label's ink,
 * and the size's gap from it.
 */
#include "slim_icons.h"
#include "slim_ui.h"

/* .tug-badge-size-* padding-inline, in points. */
static float padding_for(slim_size size) {
    static const float pad[] = {4, 6, 8, 10, 12, 14, 16};
    return (unsigned)size < 7 ? pad[size] : 10;
}

/* .tug-badge-size-* .tug-badge-icon svg, and the size's gap, in points. */
static float icon_size_for(slim_size size) {
    static const float side[] = {8, 9, 10, 12, 12, 13, 14};
    return (unsigned)size < 7 ? side[size] : 12;
}

static float icon_gap_for(slim_size size) {
    static const float gap[] = {2, 2, 3, 4, 4, 5, 6};
    return (unsigned)size < 7 ? gap[size] : 4;
}

slim_rect slim_badge_draw(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                          const slim_badge *b) {
    origin = slim_layout_point(origin);
    const char *sz = slim_size_name(b->size);
    float height = slim_ui_number(ui, "tugx-badge-height-%s", sz);
    float font_size = slim_ui_number(ui, "tugx-badge-text-%s", sz);
    bool ghost = b->emphasis == SLIM_EMPHASIS_GHOST;
    float padding = ghost ? 0 : padding_for(b->size);
    int weight = (int)slim_ui_number(ui, "tug-font-weight-medium");
    const float border = ghost ? 0 : 1, radius = 2;

    const char *e = slim_emphasis_name(b->emphasis);
    const char *r = slim_role_name(b->role);
    const char *slot = b->emphasis == SLIM_EMPHASIS_FILLED ? "control" : "badge";
    slim_color fill = slim_ui_color(ui, "tug7-surface-%s-primary-%s-%s-rest", slot, e, r);
    slim_color ink = slim_ui_color(ui, "tug7-element-%s-text-%s-%s-rest", slot, e, r);
    slim_color edge = slim_ui_color(ui, "tug7-element-%s-border-%s-%s-rest", slot, e, r);
    float opacity = b->disabled ? slim_ui_number(ui, "tugx-control-disabled-opacity") : 1;

    const char *label = b->label ? b->label : "";
    const char *family = slim_ui_sans(ui);
    slim_text_metrics m = slim_ui_measure(ui, family, font_size, weight, 0, label);
    const bool has_icon = slim_icon_named(b->icon) != NULL;
    const float icon_size = icon_size_for(b->size);
    const float lead = has_icon ? icon_size + icon_gap_for(b->size) : 0;
    slim_rect box = {origin.x, origin.y, lead + m.width + 2 * padding + 2 * border,
                     height + 2 * border};
    slim_quad q = {
        .rect = box,
        .radii = slim_radius(radius),
        .fill = fill,
        .fill_end = fill,
        .border_width = border,
        .border = edge,
    };
    /* `opacity` fades the badge and its label together. */
    if (opacity < 1) {
        slim_dl_group_begin(dl, id, opacity);
    }
    slim_dl_quad(dl, id, &q);
    if (has_icon) {
        slim_rect mark = {box.x + border + padding, box.y + border + (height - icon_size) / 2,
                          icon_size, icon_size};
        slim_dl_icon(dl, slim_id_child(id, "icon"), mark, b->icon, SLIM_ICON_STROKE, ink);
    }
    float text_x = box.x + border + padding + lead;
    slim_point at = {text_x, slim_baseline_in(box.y + border, height, m)};
    /* The label's span is `overflow: hidden` at line-height 1: a box one
     * font size tall, centred in the content box, that cuts descenders. */
    slim_rect span = {text_x,
                      box.y + border + slim_layout_unit((height - font_size) / 2), m.width,
                      font_size};
    slim_dl_text_clipped(dl, slim_id_child(id, "label"), at, family, font_size, weight, 0,
                         ink, label, span);
    if (opacity < 1) {
        slim_dl_group_end(dl, id);
    }
    return box;
}
