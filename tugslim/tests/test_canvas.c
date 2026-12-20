/*
 * test_canvas.c — the deck's ground, read back from its list.
 *
 * Each case states the rectangles the host's Core Graphics ground fills for
 * a size and a zoom (a column every 24 × zoom points from the left, a row
 * every 24 × zoom from the top, each zoom points thick, cut at the edge) and
 * checks the list says the same, with the fill first and every line's id its
 * own and the same on every draw.
 */
#include <math.h>

#include "slim_components.h"
#include "slim_test.h"

static bool close_to(float a, float b) { return fabsf(a - b) < 1e-4f; }

static bool same_rect(slim_rect a, slim_rect b) {
    return close_to(a.x, b.x) && close_to(a.y, b.y) && close_to(a.w, b.w) && close_to(a.h, b.h);
}

static bool same_color(slim_color a, slim_color b) {
    return close_to(a.r, b.r) && close_to(a.g, b.g) && close_to(a.b, b.b) && close_to(a.a, b.a);
}

static const slim_color kCanvas = {0.08f, 0.09f, 0.10f, 1};
static const slim_color kGrid = {0.14f, 0.15f, 0.17f, 1};

static slim_canvas canvas_of(float width, float height, float zoom) {
    return (slim_canvas){width, height, zoom, kCanvas, kGrid};
}

/* How many lines Core Graphics fills along `extent`: one at every multiple
 * of the pitch below it, stepped by addition as the host steps it. */
static uint32_t lines_along(float extent, double pitch) {
    uint32_t n = 0;
    for (double at = 0; at < extent; at += pitch) n++;
    return n;
}

/* Checks the list `dl` holds for `c` under `id`: the fill, then each column,
 * then each row, at the host's positions and thickness. */
static bool matches_core_graphics(const slim_display_list *dl, slim_id id, const slim_canvas *c) {
    double pitch = 24.0 * c->zoom;
    uint32_t columns = lines_along(c->width, pitch), rows = lines_along(c->height, pitch);
    if (dl->count != 1 + columns + rows) return false;

    const slim_element *e = &dl->elements[0];
    if (e->kind != SLIM_EL_QUAD || e->id != slim_id_child(id, "canvas")) return false;
    if (!same_rect(e->quad.rect, (slim_rect){0, 0, c->width, c->height})) return false;
    if (!same_color(e->quad.fill, c->canvas)) return false;

    double x = 0;
    for (uint32_t i = 0; i < columns; i++, x += pitch) {
        e = &dl->elements[1 + i];
        float thick = fminf(c->zoom, c->width - (float)x);
        if (e->kind != SLIM_EL_QUAD) return false;
        if (e->id != slim_id_index(slim_id_child(id, "column"), i)) return false;
        if (!same_rect(e->quad.rect, (slim_rect){(float)x, 0, thick, c->height})) return false;
        if (!same_color(e->quad.fill, c->grid)) return false;
    }
    double y = 0;
    for (uint32_t i = 0; i < rows; i++, y += pitch) {
        e = &dl->elements[1 + columns + i];
        float thick = fminf(c->zoom, c->height - (float)y);
        if (e->kind != SLIM_EL_QUAD) return false;
        if (e->id != slim_id_index(slim_id_child(id, "row"), i)) return false;
        if (!same_rect(e->quad.rect, (slim_rect){0, (float)y, c->width, thick})) return false;
        if (!same_color(e->quad.fill, c->grid)) return false;
    }
    return true;
}

static void counts_and_places_lines_at_zoom_one(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_id id = slim_id_child(slim_id_root(), "ground");
    slim_canvas c = canvas_of(100, 50, 1);
    SLIM_CHECK(slim_canvas_draw(&dl, id, &c));
    /* Columns at 0, 24, 48, 72, 96; rows at 0, 24, 48. */
    SLIM_CHECK(dl.count == 1 + 5 + 3);
    SLIM_CHECK(same_rect(dl.elements[5].quad.rect, (slim_rect){96, 0, 1, 50}));
    SLIM_CHECK(same_rect(dl.elements[8].quad.rect, (slim_rect){0, 48, 100, 1}));
    SLIM_CHECK(matches_core_graphics(&dl, id, &c));
    slim_dl_free(&dl);
}

static void pitch_and_width_follow_zoom(void) {
    static const float zooms[] = {0.5f, 0.75f, 1, 1.1f, 1.25f, 1.5f, 2, 3};
    static const float sizes[][2] = {{1, 1}, {23, 25}, {640, 480}, {1600, 1000}, {1517.5f, 933.25f}};
    slim_id id = slim_id_child(slim_id_root(), "ground");
    slim_display_list dl;
    slim_dl_init(&dl);
    for (size_t z = 0; z < sizeof(zooms) / sizeof(zooms[0]); z++) {
        for (size_t s = 0; s < sizeof(sizes) / sizeof(sizes[0]); s++) {
            slim_dl_reset(&dl);
            slim_canvas c = canvas_of(sizes[s][0], sizes[s][1], zooms[z]);
            SLIM_CHECK(slim_canvas_draw(&dl, id, &c));
            SLIM_CHECK_MSG(matches_core_graphics(&dl, id, &c), "a list differs from Core Graphics");
        }
    }
    slim_dl_free(&dl);
}

static void a_line_past_the_edge_is_cut(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_id id = slim_id_child(slim_id_root(), "ground");
    /* Pitch 48: columns at 0, 48 and 96, the last with 1.5 of its 2 points
     * inside; rows at 0 and 48, the last with 1 point inside. */
    slim_canvas c = canvas_of(97.5f, 49, 2);
    SLIM_CHECK(slim_canvas_draw(&dl, id, &c));
    SLIM_CHECK(dl.count == 1 + 3 + 2);
    SLIM_CHECK(same_rect(dl.elements[3].quad.rect, (slim_rect){96, 0, 1.5f, 49}));
    SLIM_CHECK(same_rect(dl.elements[5].quad.rect, (slim_rect){0, 48, 97.5f, 1}));
    slim_dl_free(&dl);
}

static void ids_are_unique_and_stable(void) {
    slim_id id = slim_id_child(slim_id_root(), "ground");
    slim_display_list a, b;
    slim_dl_init(&a);
    slim_dl_init(&b);
    /* A 3200×2000 point window at the smallest zoom: hundreds of lines. */
    slim_canvas c = canvas_of(3200, 2000, 0.5f);
    SLIM_CHECK(slim_canvas_draw(&a, id, &c));
    SLIM_CHECK(slim_canvas_draw(&b, id, &c));
    SLIM_CHECK(a.count > 400);
    SLIM_CHECK(!slim_dl_has_duplicate(&a, NULL));
    SLIM_CHECK(a.count == b.count);
    for (size_t i = 0; i < a.count; i++) {
        SLIM_CHECK(a.elements[i].id == b.elements[i].id);
    }
    /* The same line keeps its id when the window grows, and the colours are
     * the caller's, so a palette change moves no id either. */
    slim_dl_reset(&b);
    slim_canvas wider = canvas_of(3300, 2000, 0.5f);
    wider.canvas = slim_rgba(0.95f, 0.95f, 0.94f, 1);
    wider.grid = slim_rgba(0.88f, 0.88f, 0.86f, 1);
    SLIM_CHECK(slim_canvas_draw(&b, id, &wider));
    SLIM_CHECK(slim_dl_find(&b, slim_id_index(slim_id_child(id, "column"), 100)) != NULL);
    SLIM_CHECK(slim_dl_find(&b, slim_id_index(slim_id_child(id, "row"), 100)) != NULL);
    SLIM_CHECK(same_color(slim_dl_find(&b, slim_id_child(id, "canvas"))->quad.fill, wider.canvas));
    slim_dl_free(&a);
    slim_dl_free(&b);
}

static void degenerate_sizes_and_zooms(void) {
    slim_id id = slim_id_child(slim_id_root(), "ground");
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_canvas empty = canvas_of(0, 400, 1);
    SLIM_CHECK(slim_canvas_draw(&dl, id, &empty));
    SLIM_CHECK(dl.count == 0);
    slim_canvas flat = canvas_of(400, 300, 0);
    SLIM_CHECK(slim_canvas_draw(&dl, id, &flat));
    SLIM_CHECK(dl.count == 1);
    SLIM_CHECK(dl.elements[0].id == slim_id_child(id, "canvas"));
    slim_dl_free(&dl);
}

static void a_translucent_canvas_keeps_its_alpha(void) {
    slim_id id = slim_id_child(slim_id_root(), "ground");
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_canvas c = canvas_of(48, 48, 1);
    c.canvas = slim_rgba(0.1f, 0.2f, 0.3f, 0.5f);
    c.grid = slim_rgba(1, 1, 1, 0.25f);
    SLIM_CHECK(slim_canvas_draw(&dl, id, &c));
    SLIM_CHECK(same_color(dl.elements[0].quad.fill, c.canvas));
    SLIM_CHECK(same_color(dl.elements[1].quad.fill, c.grid));
    SLIM_CHECK(dl.elements[1].quad.border_width == 0);
    slim_dl_free(&dl);
}

const slim_test_case slim_canvas_tests[] = {
    {"canvas: the fill, five columns and three rows at zoom 1", counts_and_places_lines_at_zoom_one},
    {"canvas: pitch and width follow zoom at every size", pitch_and_width_follow_zoom},
    {"canvas: a line past the edge is cut at the edge", a_line_past_the_edge_is_cut},
    {"canvas: line ids are unique and the same on every draw", ids_are_unique_and_stable},
    {"canvas: no size draws nothing; no zoom draws the fill alone", degenerate_sizes_and_zooms},
    {"canvas: colours are the caller's, alpha and all", a_translucent_canvas_keeps_its_alpha},
    {NULL, NULL},
};
