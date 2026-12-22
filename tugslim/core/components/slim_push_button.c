/*
 * slim_push_button.c — TugPushButton: tug-push-button.tsx over
 * internal/tug-button.tsx, styled by tug-push-button.css and
 * internal/tug-button.css.
 *
 * A `<button>`, so border-box: the size's height includes the 1px border,
 * and the width is the label plus the size's inline padding plus the border.
 * The label is set at line-height 1, centred, in the semibold sans, uppercase
 * with 0.06em tracking unless the case is plain.
 *
 * An icon before the label is `subtype="icon-text"`, the two centred together
 * with 0.375rem between them; an icon alone is `subtype="icon"`, a square as
 * wide as the size is tall. The icon's box is the size's icon size whatever
 * the caller's own size, and its ink is a token of its own.
 */
#include "slim_icons.h"
#include "slim_ui.h"

#include <stdio.h>
#include <string.h>

/* SIZE_ROUNDED_DEFAULT in tug-button.tsx: 2xs→sm, xs→md, sm/md/lg→lg. */
static const char *rounded_token(slim_size size) {
    switch (size) {
    case SLIM_SIZE_2XS:
        return "tug-radius-sm";
    case SLIM_SIZE_XS:
        return "tug-radius-md";
    default:
        return "tug-radius-lg";
    }
}

static const char *pointer_state(slim_pointer pointer) {
    switch (pointer) {
    case SLIM_POINTER_HOVER:
        return "hover";
    case SLIM_POINTER_ACTIVE:
        return "active";
    default:
        return "rest";
    }
}

slim_rect slim_push_button_draw(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                                const slim_push_button *b) {
    origin = slim_layout_point(origin);
    slim_size size = b->size > SLIM_SIZE_LG ? SLIM_SIZE_LG : b->size;
    const char *sz = slim_size_name(size);
    float height = slim_ui_number(ui, "tug-button-%s-height", sz);
    float padding = slim_ui_number(ui, "tug-button-%s-padding-inline", sz);
    float font_size = slim_ui_number(ui, "tug-button-%s-font-size", sz);
    float radius = slim_ui_number(ui, "%s", rounded_token(size));
    int weight = (int)slim_ui_number(ui, "tug-font-weight-semibold");
    const float border = 1;

    /* Which rule paints it. A disabled button rests (no :hover, no :active)
     * and a disabled filled one falls back to its role's outlined look; a lit
     * toggle wears the tinted-accent wash whatever it rests in. */
    const char *emphasis = slim_emphasis_name(b->emphasis);
    const char *role = slim_role_name(b->role);
    const char *state = b->disabled ? "rest" : pointer_state(b->pointer);
    if (b->disabled && b->emphasis == SLIM_EMPHASIS_FILLED) {
        emphasis = "outlined";
    }
    if (b->toggle && b->on) {
        emphasis = "tinted";
        role = "accent";
    }
    float opacity = b->disabled ? slim_ui_number(ui, "tugx-control-disabled-opacity") : 1;
    slim_color fill =
        slim_ui_color(ui, "tug7-surface-control-primary-%s-%s-%s", emphasis, role, state);
    slim_color ink = slim_ui_color(ui, "tug7-element-control-text-%s-%s-%s", emphasis, role, state);
    slim_color edge =
        slim_ui_color(ui, "tug7-element-control-border-%s-%s-%s", emphasis, role, state);

    const bool has_icon = slim_icon_named(b->icon) != NULL;
    const bool square = b->icon && !b->label;
    float icon_size = has_icon ? slim_ui_number(ui, "tug-button-%s-icon-size", sz) : 0;

    char upper[256];
    const char *label = b->label ? b->label : "";
    float tracking = 0;
    if (!b->plain_case) {
        slim_upper_ascii(upper, sizeof(upper), label);
        label = upper;
        tracking = 0.06f * font_size;
    }
    const char *family = slim_ui_sans(ui);
    slim_text_metrics m = slim_ui_measure(ui, family, font_size, weight, tracking, label);

    float lead = has_icon && !square ? icon_size + 6 : 0;
    slim_rect box = {origin.x, origin.y, lead + m.width + 2 * padding + 2 * border, height};
    if (square) {
        box.w = height;
    }
    slim_quad q = {
        .rect = box,
        .radii = slim_radius(radius),
        .fill = fill,
        .fill_end = fill,
        .border_width = border,
        .border = edge,
    };
    /* `opacity` fades the button and its label together. */
    if (opacity < 1) {
        slim_dl_group_begin(dl, id, opacity);
    }
    slim_dl_quad(dl, id, &q);
    if (has_icon) {
        /* The tinted looks give the icon the label's ink. */
        const bool tinted = strcmp(emphasis, "tinted") == 0;
        slim_color icon_ink = tinted ? ink
                                     : slim_ui_color(ui, "tug7-element-control-icon-%s-%s-%s",
                                                     emphasis, role, state);
        slim_rect at = {
            square ? box.x + (box.w - icon_size) / 2 : box.x + border + padding,
            box.y + (height - icon_size) / 2,
            icon_size,
            icon_size,
        };
        slim_dl_icon(dl, slim_id_child(id, "icon"), at, b->icon,
                     b->icon_stroke > 0 ? b->icon_stroke : SLIM_ICON_STROKE, icon_ink);
    }
    if (!square) {
        slim_point at = {
            slim_centred_text_x(box.x + border + padding + lead, m),
            slim_baseline_in(box.y + border, height - 2 * border, m),
        };
        slim_dl_text_tracked(dl, slim_id_child(id, "label"), at, family, font_size, weight,
                             tracking, ink, label);
    }
    if (opacity < 1) {
        slim_dl_group_end(dl, id);
    }
    return box;
}
