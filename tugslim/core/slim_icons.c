/*
 * slim_icons.c — lookups over the generated icon table.
 */
#include "slim_icons.h"

#include <stdlib.h>

/* The next character of a name as names are compared: hyphens passed over,
 * letters in lower case. */
static unsigned char next(const char **p) {
    while (**p == '-') {
        (*p)++;
    }
    unsigned char c = (unsigned char)**p;
    if (c) {
        (*p)++;
    }
    return c >= 'A' && c <= 'Z' ? (unsigned char)(c + ('a' - 'A')) : c;
}

static int compare_name(const void *key, const void *entry) {
    const char *a = key, *b = ((const slim_icon_name *)entry)->name;
    for (;;) {
        unsigned char x = next(&a), y = next(&b);
        if (x != y || !x) {
            return (x > y) - (x < y);
        }
    }
}

const slim_shape *slim_icon_named(const char *name) {
    if (!name) {
        return NULL;
    }
    const slim_icon_name *found = bsearch(name, slim_icon_names, slim_icon_name_count,
                                          sizeof(slim_icon_names[0]), compare_name);
    return found ? &slim_icon_shapes[found->shape] : NULL;
}

bool slim_dl_icon(slim_display_list *dl, slim_id id, slim_rect rect, const char *name,
                  float stroke_width, slim_color ink) {
    const slim_shape *shape = slim_icon_named(name);
    if (!shape) {
        return !dl->failed;
    }
    return slim_dl_shape(dl, id, rect, shape, SLIM_PAINT_STROKE, stroke_width, ink);
}
