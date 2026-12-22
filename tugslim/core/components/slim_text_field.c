/*
 * slim_text_field.c — TugInput: tug-input.tsx, styled by tug-input.css.
 *
 * Border-box and full width, one line of text centred in the box's height.
 * The text is cut to the content box, between the paddings, as the browser
 * cuts an input's inner block, so a long value shows its start and stops at
 * the padding rather than at the border.
 *
 * Three rules of the stylesheet decide who wins where the states meet, and
 * they are kept as the cascade has them:
 *
 *   - disabled and read-only repaint everything, a validation border and a
 *     focus included, and a borderless field shows their border;
 *   - otherwise a borderless field's border is clear in every state;
 *   - otherwise the pointer's border covers a validation's, while a focus
 *     leaves it, so an invalid field stays red as it is edited.
 *
 * A ghost field is the container's own line of text: no fill, no border, no
 * padding, and the line's type and ink in every state. A field in a line is
 * boxed and exactly one line tall, border included.
 */
#include "slim_ui.h"

/* .tug-input-size-<size>: height, padding-inline, and the font size's token. */
static const struct {
    float height, pad_inline;
    const char *font_size;
} kSizes[] = {
    [SLIM_SIZE_SM] = {28, 8, "tug-font-size-xs"},
    [SLIM_SIZE_MD] = {32, 10, "tug-font-size-sm"},
    [SLIM_SIZE_LG] = {36, 12, "tug-font-size-md"},
};

/* The fill, ink and border of a boxed field, as the cascade leaves them. */
typedef struct {
    slim_color fill, ink, border;
} field_paint;

static field_paint paint_of(slim_ui *ui, const slim_text_field *f) {
    const char *look = f->disabled    ? "disabled"
                       : f->read_only ? "readonly"
                       : f->focused   ? "focus"
                       : f->pointer != SLIM_POINTER_REST ? "hover"
                                                         : "rest";
    field_paint p;
    p.fill = slim_ui_color(ui, "tug7-surface-field-primary-normal-plain-%s", look);
    if (f->disabled || f->read_only) {
        p.ink = slim_ui_color(ui, "tug7-element-field-text-normal-plain-%s", look);
        p.border = slim_ui_color(ui, "tug7-element-field-border-normal-plain-%s", look);
        return p;
    }
    p.ink = slim_ui_color(ui, "tug7-element-field-text-normal-plain-rest");
    bool hover = !f->focused && f->pointer != SLIM_POINTER_REST;
    if (f->borderless) {
        p.border = (slim_color){0, 0, 0, 0};
    } else if (hover) {
        p.border = slim_ui_color(ui, "tug7-element-field-border-normal-plain-hover");
    } else if (f->validation != SLIM_VALIDATION_DEFAULT) {
        const char *role = f->validation == SLIM_VALIDATION_INVALID ? "danger"
                           : f->validation == SLIM_VALIDATION_VALID ? "success"
                                                                    : "caution";
        p.border = slim_ui_color(ui, "tug7-element-field-border-normal-%s-rest", role);
    } else {
        p.border = slim_ui_color(ui, "tug7-element-field-border-normal-plain-%s",
                                 f->focused ? "active" : "rest");
    }
    return p;
}

/* Where a field's box and its line stand, and the line's type. */
typedef struct {
    slim_rect box;
    float border;
    slim_text_field_line line; /* without its colours */
} field_layout;

static field_layout layout_of(slim_ui *ui, slim_point origin, float width, const slim_text_field *f) {
    origin = slim_layout_point(origin);
    slim_size size = f->size < SLIM_SIZE_SM ? SLIM_SIZE_SM : f->size > SLIM_SIZE_LG ? SLIM_SIZE_LG : f->size;
    const slim_type_line *line = &f->line;
    bool typed_by_line = f->ghost || f->in_line;

    /* The type: the size's own, or the line's that the field stands in. */
    field_layout l = {0};
    float font_size = typed_by_line ? line->size : slim_ui_number(ui, "%s", kSizes[size].font_size);
    float line_height = typed_by_line ? line->line_height : 1.4f * font_size;
    l.line.family = slim_ui_sans(ui);
    l.line.size = font_size;
    l.line.tracking = typed_by_line ? line->tracking : 0.01f * font_size;
    l.line.weight = f->ghost        ? line->weight
                    : f->weight > 0 ? f->weight
                                    : (int)slim_ui_number(ui, "tug-font-weight-regular");

    /* The box. */
    float border = l.border = f->ghost ? 0 : 1;
    float in_line_pad = f->pad > 0 ? f->pad : 0.5f * font_size;
    float pad = f->ghost ? 0 : f->in_line ? in_line_pad : kSizes[size].pad_inline;
    float line_box = slim_layout_unit(line_height);
    slim_rect box = l.box =
        (slim_rect){origin.x, origin.y, width, typed_by_line ? line_box : kSizes[size].height};

    /* The line, centred in the content box in layout units. In a line the
     * content box is shorter than the line by the border, so the line starts
     * above it. The baseline is the font's, whatever the line says. */
    slim_text_metrics m = slim_ui_measure(ui, l.line.family, font_size, l.line.weight, l.line.tracking, "");
    float x = slim_layout_unit(box.x + border + pad);
    float content_h = box.h - 2 * border;
    float top = box.y + border + slim_layout_unit((content_h - line_box) / 2);
    l.line.clip = (slim_rect){x, top, box.x + box.w - border - pad - x, line_box};
    l.line.origin = (slim_point){x, slim_baseline_in(top, line_height, m)};
    return l;
}

/* A ghost wears its container's ink and nothing of its own. */
static field_paint painted(slim_ui *ui, const slim_text_field *f) {
    return f->ghost ? (field_paint){{0, 0, 0, 0}, f->line.ink, {0, 0, 0, 0}} : paint_of(ui, f);
}

slim_text_field_line slim_text_field_line_at(slim_ui *ui, slim_point origin, float width,
                                             const slim_text_field *f) {
    slim_text_field_line line = layout_of(ui, origin, width, f).line;
    line.ink = painted(ui, f).ink;
    line.selection = slim_ui_color(ui, "tug7-surface-selection-primary-normal-plain-rest");
    line.selection_ink = slim_ui_color(ui, "tug7-element-selection-text-normal-plain-rest");
    return line;
}

slim_rect slim_text_field_draw(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                               float width, const slim_text_field *f) {
    field_layout l = layout_of(ui, origin, width, f);
    slim_rect box = l.box;
    field_paint p = painted(ui, f);
    const char *value = f->value ? f->value : "";
    bool empty = value[0] == 0;
    const char *shown = !empty ? (f->edited ? "" : value) : f->placeholder ? f->placeholder : "";
    /* Drawn under a ghost too, with nothing in it: the box takes the pointer. */
    slim_quad q = {
        .rect = box,
        .radii = slim_radius(f->ghost ? 0 : slim_ui_number(ui, "tug-radius-sm")),
        .fill = p.fill,
        .fill_end = p.fill,
        .border_width = l.border,
        .border = p.border,
    };
    slim_dl_quad(dl, id, &q);
    if (shown[0] == 0) {
        return box;
    }
    slim_color ink = p.ink;
    if (empty) {
        ink = f->disabled ? slim_ui_color(ui, "tug7-element-field-text-normal-plain-disabled")
                          : slim_ui_color(ui, "tug7-element-field-text-normal-placeholder-rest");
    }
    slim_dl_text_clipped(dl, slim_id_child(id, empty ? "placeholder" : "text"), l.line.origin,
                         l.line.family, l.line.size, l.line.weight, l.line.tracking, ink, shown,
                         l.line.clip);
    return box;
}
