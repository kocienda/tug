/*
 * test_icons.c — the generated icon table and its lookup.
 *
 * What the shapes are is the generator's test (tugslim/tools/__tests__/
 * icons.test.ts); this holds the C side to what the lookup relies on.
 */
#include <string.h>

#include "slim_icons.h"
#include "slim_test.h"

static void every_name_finds_its_icon(void) {
    SLIM_CHECK(slim_icon_shape_count > 1700 && slim_icon_name_count > slim_icon_shape_count);
    for (size_t i = 0; i < slim_icon_name_count; i++) {
        const slim_icon_name *n = &slim_icon_names[i];
        SLIM_CHECK_MSG(n->shape < slim_icon_shape_count, n->name);
        SLIM_CHECK_MSG(slim_icon_named(n->name) == &slim_icon_shapes[n->shape], n->name);
    }
}

static void names_are_read_either_way(void) {
    const slim_shape *file = slim_icon_named("file-text");
    SLIM_CHECK(file && slim_icon_named("FileText") == file);
    SLIM_CHECK(slim_icon_named("Grid2x2") == slim_icon_named("grid-2-x-2"));
    SLIM_CHECK_MSG(slim_icon_named("alarm-check") == slim_icon_named("alarm-clock-check"),
                   "an old name finds the icon that replaced it");
    SLIM_CHECK_MSG(slim_icon_named("operator") != NULL, "Tug's own glyph is there");
}

static void unknown_names_are_not_known(void) {
    SLIM_CHECK(slim_icon_named(NULL) == NULL);
    SLIM_CHECK(slim_icon_named("") == NULL);
    SLIM_CHECK(slim_icon_named("-") == NULL);
    SLIM_CHECK(slim_icon_named("file-tex") == NULL);
    SLIM_CHECK(slim_icon_named("no-such-icon") == NULL);
}

/* Every shape is on lucide's grid, starts each part with a move, and keeps its
 * points near it, so a path misread by the generator cannot pass unseen. One
 * icon is let off: lucide's `save-off` has a stray stroke at x = 29.5, which
 * the box cuts away in slim as the svg's edge does in the deck. */
static void shapes_are_well_formed(void) {
    for (size_t i = 0; i < slim_icon_shape_count; i++) {
        const slim_shape *s = &slim_icon_shapes[i];
        SLIM_CHECK(s->grid_w == 24 && s->grid_h == 24 && s->part_count > 0);
        bool strays = s == slim_icon_named("save-off");
        for (size_t p = 0; p < s->part_count; p++) {
            const slim_shape_part *part = &s->parts[p];
            SLIM_CHECK(part->op_count > 1 && part->ops[0] == SLIM_PATH_MOVE);
            size_t n = 0;
            for (size_t k = 0; k < part->op_count; k++) {
                SLIM_CHECK(part->ops[k] >= SLIM_PATH_MOVE && part->ops[k] <= SLIM_PATH_CLOSE);
                n += slim_path_coords(part->ops[k]);
            }
            for (size_t k = 0; k < n; k++) {
                SLIM_CHECK(strays || (part->coords[k] > -2 && part->coords[k] < 26));
            }
        }
    }
}

static void icons_draw_and_unknown_ones_do_not(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_rect box = {2, 3, 16, 16};
    slim_color ink = slim_rgba(1, 1, 1, 1);
    SLIM_CHECK_MSG(slim_dl_icon(&dl, 1, box, "no-such-icon", 2, ink) && dl.count == 0,
                   "an unknown name draws nothing and is no failure");
    SLIM_CHECK(slim_dl_icon(&dl, 1, box, "operator", 2.5f, ink) && dl.count == 1);
    const slim_vector *v = &dl.elements[0].vector;
    SLIM_CHECK(dl.elements[0].kind == SLIM_EL_VECTOR && v->rect.y == 3);
    SLIM_CHECK_MSG(slim_dl_shape_part(&dl, v, 1).stroke_width == 1.7f, "its head keeps its width");
    SLIM_CHECK(slim_dl_shape_part(&dl, v, 0).stroke_width == 2.5f);
    slim_dl_free(&dl);
}

const slim_test_case slim_icon_tests[] = {
    {"every icon name finds its shape", every_name_finds_its_icon},
    {"an icon goes by lucide's name, the deck's and its old one", names_are_read_either_way},
    {"an unknown icon name is not known", unknown_names_are_not_known},
    {"every icon's shape is well formed", shapes_are_well_formed},
    {"an icon draws by name and an unknown one draws nothing", icons_draw_and_unknown_ones_do_not},
    {NULL, NULL},
};
