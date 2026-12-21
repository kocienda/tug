/*
 * slim_switch.c — TugSwitch: tug-switch.tsx, styled by tug-switch.css.
 *
 * The track is a `<button>`, so border-box: the size's width includes its 1px
 * border and 2px padding, and its height is the thumb plus both. The thumb
 * sits at the padding edge and slides right by its own width when on, as the
 * stylesheet's translateX does. With a label, the wrapper is an inline-flex
 * row, centred, with an 8px gap, and the label is set at line-height 1.4.
 */
#include "slim_ui.h"

#include <math.h>

typedef struct {
    float width, thumb, label_size;
} switch_metrics;

/* .tug-switch-size-*, .tug-switch-size-* .tug-switch-thumb and
 * .tug-switch-label-* in tug-switch.css, in points. */
static switch_metrics metrics_for(slim_size size) {
    switch (size) {
    case SLIM_SIZE_2XS:
    case SLIM_SIZE_XS:
        return (switch_metrics){24, 10, 11};
    case SLIM_SIZE_SM:
        return (switch_metrics){28, 12, 12};
    case SLIM_SIZE_LG:
    case SLIM_SIZE_XL:
    case SLIM_SIZE_2XL:
        return (switch_metrics){44, 20, 14};
    default:
        return (switch_metrics){36, 16, 13};
    }
}

slim_rect slim_switch_draw(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                           const slim_switch *sw) {
    origin = slim_layout_point(origin);
    switch_metrics k = metrics_for(sw->size);
    const float border = 1, padding = 2;
    const char *tone = sw->tone ? sw->tone : "on";
    /* A press over the switch draws its pressed look, as NSSwitch does;
     * otherwise the pointer over it draws hover. */
    const char *state = sw->pointer == SLIM_POINTER_ACTIVE  ? "active"
                        : sw->pointer != SLIM_POINTER_REST ? "hover"
                                                            : "rest";
    float opacity = sw->disabled ? slim_ui_number(ui, "tugx-control-disabled-opacity") : 1;

    slim_color fill = {0, 0, 0, 0};
    slim_color edge;
    slim_color thumb;
    if (sw->disabled) {
        fill = edge = slim_ui_color(ui, "tug7-surface-toggle-track-normal-%s-disabled", tone);
        thumb = slim_ui_color(ui, "tug7-element-toggle-thumb-normal-plain-disabled");
    } else if (sw->on) {
        fill = edge = slim_ui_color(ui, "tug7-surface-toggle-track-normal-%s-%s", tone, state);
        thumb = slim_ui_color(ui, "tug7-element-toggle-thumb-normal-on-rest");
    } else {
        edge = slim_ui_color(ui, "tug7-surface-toggle-track-normal-off-%s", state);
        thumb = slim_ui_color(ui, "tug7-element-toggle-thumb-normal-plain-rest");
    }

    float track_h = k.thumb + 2 * padding + 2 * border;
    float row_h = track_h;
    const char *family = slim_ui_sans(ui);
    int weight = (int)slim_ui_number(ui, "tug-font-weight-regular");
    float tracking = 0.01f * k.label_size;
    float line_h = k.label_size * 1.4f;
    slim_text_metrics m = {0};
    if (sw->label) {
        m = slim_ui_measure(ui, family, k.label_size, weight, tracking, sw->label);
        row_h = fmaxf(track_h, line_h);
    }

    slim_rect track = {origin.x, origin.y + (row_h - track_h) / 2, k.width, track_h};
    slim_quad q = {
        .rect = track,
        .radii = slim_radius(track_h / 2),
        .fill = fill,
        .fill_end = fill,
        .border_width = border,
        .border = edge,
    };
    /* `opacity` on the track fades it and its thumb together. */
    if (opacity < 1) {
        slim_dl_group_begin(dl, id, opacity);
    }
    slim_dl_quad(dl, id, &q);

    float slide = sw->on ? k.thumb : 0;
    slim_quad t = {
        .rect = {track.x + border + padding + slide, track.y + border + padding, k.thumb, k.thumb},
        .radii = slim_radius(k.thumb / 2),
        .fill = thumb,
        .fill_end = thumb,
    };
    slim_dl_quad(dl, slim_id_child(id, "thumb"), &t);
    if (opacity < 1) {
        slim_dl_group_end(dl, id);
    }

    slim_rect box = {origin.x, origin.y, k.width, row_h};
    if (sw->label) {
        slim_color ink = slim_ui_color(ui, "tug7-element-field-text-normal-label-rest");
        const float gap = 8;
        slim_point at = {
            origin.x + k.width + gap,
            slim_baseline_in(origin.y + (row_h - line_h) / 2, line_h, m),
        };
        /* The label fades on its own. */
        if (opacity < 1) {
            slim_dl_group_begin(dl, slim_id_child(id, "label"), opacity);
        }
        slim_dl_text_tracked(dl, slim_id_child(id, "label"), at, family, k.label_size, weight,
                             tracking, ink, sw->label);
        if (opacity < 1) {
            slim_dl_group_end(dl, slim_id_child(id, "label"));
        }
        box.w = k.width + gap + m.width;
    }
    return box;
}
