/*
 * slim_ui.h — what the primitives share: token reads by formatted name,
 * colour arithmetic as CSS does it, and text placement in a line box.
 * Private to core/components/.
 */
#ifndef SLIM_UI_H
#define SLIM_UI_H

#include "slim_components.h"

/* The colour token `fmt` names. Absent: counted on `ui`, painted magenta. */
slim_color slim_ui_color(slim_ui *ui, const char *fmt, ...) __attribute__((format(printf, 2, 3)));

/* A length or number token. Absent: counted, and 0. */
float slim_ui_number(slim_ui *ui, const char *fmt, ...) __attribute__((format(printf, 2, 3)));

/* A string token (a font stack). Absent: counted, and "system". */
const char *slim_ui_string(slim_ui *ui, const char *name);

/* The shadow token `name`, cast by a box of `rect` and corner `radius`.
 * Absent: counted, and a shadow with no colour. */
slim_shadow slim_ui_shadow(slim_ui *ui, const char *name, slim_rect rect, float radius);

/* The sans stack every primitive's text inherits from the page body. */
const char *slim_ui_sans(slim_ui *ui);

/* The radius token a button of `size` wears: `SIZE_ROUNDED_DEFAULT` in
 * tug-button.tsx, 2xs→sm, xs→md, sm/md/lg→lg. */
const char *slim_ui_button_radius(slim_size size);

/* The state a control's tokens name for `pointer`: rest, hover or active. */
const char *slim_ui_pointer_state(slim_pointer pointer);

/* A line's metrics, its width in layout units rounded up, as WebKit sizes a
 * box around it. */
slim_text_metrics slim_ui_measure(slim_ui *ui, const char *family, float size, int weight,
                                  float tracking, const char *utf8);

/* CSS `color-mix(in srgb, a p, b)`: premultiplied interpolation, so a
 * transparent side contributes no hue. */
slim_color slim_mix(slim_color a, float p, slim_color b);

/* `v` as WebKit holds a length once it has laid it out: in units of 1/64 px,
 * truncated toward zero. A box placed at `top: 247.2px` sits at 247.1875,
 * and everything inside it is measured from there, so a baseline that lands
 * on a half pixel from the exact value rounds the other way from WebKit's. */
float slim_layout_unit(float v);

/* `p` with both coordinates in layout units, as a box's origin is. */
slim_point slim_layout_point(slim_point p);

/* `line-height: normal` for `m`, as WebKit takes it: the ascent, descent and
 * line gap each rounded to a whole px, so 13px Plex is 17 where its metrics
 * sum to 16.9. The baseline inside it still sits at the exact ascent. */
float slim_normal_line_height(slim_text_metrics m);

/* The baseline of a line of `m` set in a line box from `top` of height
 * `line_height`: the half-leading splits evenly above and below. */
float slim_baseline_in(float top, float line_height, slim_text_metrics m);

/* Where a centred label's text starts in its own box, which is `m.width`
 * wide at `span_x`: the box holds the advance rounded up to layout units,
 * and `text-align: center` puts half the rounding before the text, as an
 * exact float that the glyph quantization then sees. A button's or a
 * segment's label is centred; a badge's, a chip's, a switch's and a list
 * row's start at their box. */
float slim_centred_text_x(float span_x, slim_text_metrics m);

/* `src` with ASCII letters uppercased, as `text-transform: uppercase` treats
 * the labels the primitives carry. */
void slim_upper_ascii(char *dst, size_t cap, const char *src);

#endif /* SLIM_UI_H */
