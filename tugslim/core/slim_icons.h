/*
 * slim_icons.h — lucide's icons and Tug's own, as shapes, by name.
 *
 * tugslim/core/gen/icons.c is generated from the `lucide-react` the deck draws
 * from, and from Tug's own glyphs, by tugslim/tools/icons.ts, and checked in;
 * `just lint` fails when it is stale. Every icon is on a 24 by 24 grid and is
 * stroked, 2 grid units wide unless the caller says otherwise.
 *
 * An icon goes by lucide's own name, `file-text`, or by the one the deck's code
 * writes, `FileText`: hyphens and case are not compared. The names lucide has
 * retired still find the icon that replaced them.
 */
#ifndef SLIM_ICONS_H
#define SLIM_ICONS_H

#include "slim.h"

#ifdef __cplusplus
extern "C" {
#endif

/* The stroke width lucide draws at when none is given, in grid units. */
#define SLIM_ICON_STROKE 2.0f

/* The point size, for each point of an icon's box, and the weight that set the
 * system's symbols beside lucide's icons. Measured over twenty that have a
 * counterpart: at this size a symbol is about 5% smaller than its icon, and at
 * this weight its lines are 2.1 grid units wide against SLIM_ICON_STROKE's 2.
 *
 * A symbol is not square as an icon is. A wide one, `eye` or one with a badge,
 * is wider than the icon's box and would be cut to it, so a symbol is given a
 * box this much larger on the same centre, which none of the twenty fills. */
#define SLIM_SYMBOL_SIZE 0.8f
#define SLIM_SYMBOL_WEIGHT 500
#define SLIM_SYMBOL_BOX 1.25f

typedef struct {
    const char *name;
    uint16_t shape; /* an index into slim_icon_shapes */
} slim_icon_name;

extern const slim_shape slim_icon_shapes[];
extern const size_t slim_icon_shape_count;
extern const slim_icon_name slim_icon_names[];
extern const size_t slim_icon_name_count;

/* The icon called `name`, or NULL when there is none, so a caller can ask
 * before it draws and choose another. */
const slim_shape *slim_icon_named(const char *name);

/* The icon called `name` in `rect`, its lines `stroke_width` grid units wide.
 * An unknown name draws nothing, as in the deck, and is not a failure: false
 * means only that the list could not grow. */
bool slim_dl_icon(slim_display_list *dl, slim_id id, slim_rect rect, const char *name,
                  float stroke_width, slim_color ink);

#ifdef __cplusplus
}
#endif

#endif /* SLIM_ICONS_H */
