/*
 * slim_canvas.c — the deck's ground: a canvas colour under a square grid.
 *
 * The host draws the deck's ground with this component
 * (StageGroundHostView in tugapp/Sources/BodyStages.swift). It replaced a
 * Core Graphics drawing, which tests/test_fidelity.m keeps as its reference:
 * the canvas colour over the bounds, then one rectangle per grid line, a
 * column every 24 layout px from the left edge and a row every 24 from the
 * top, each one layout px thick, pitch and thickness both scaled by zoom.
 * Columns are filled before rows, so where a translucent grid crosses itself
 * the row is laid over the column, and that order is kept here.
 *
 * Positions step as Core Graphics steps them, by adding the pitch in double
 * precision, so a zoom whose pitch is not a whole number of points lands its
 * lines where the old drawing did. A line whose thickness runs past the edge
 * is cut at the edge, as the view's bounds cut it. The lines are unsnapped:
 * Core Graphics fills a rectangle whose edge falls inside a device pixel by
 * shading that pixel by its coverage, so a zoom that puts a line between
 * pixels draws it soft at its edges, and slim does the same.
 */
#include "slim_components.h"

#define SLIM_CANVAS_CELL 24.0

bool slim_canvas_draw(slim_display_list *dl, slim_id id, const slim_canvas *canvas) {
    float width = canvas->width, height = canvas->height;
    if (!(width > 0) || !(height > 0)) {
        return !dl->failed;
    }
    slim_quad ground = {
        .rect = {0, 0, width, height},
        .fill = canvas->canvas,
        .fill_end = canvas->canvas,
    };
    bool ok = slim_dl_quad(dl, slim_id_child(id, "canvas"), &ground);

    double zoom = canvas->zoom;
    double pitch = SLIM_CANVAS_CELL * zoom;
    if (!(pitch > 0)) {
        return ok;
    }
    slim_quad line = {.fill = canvas->grid, .fill_end = canvas->grid, .unsnapped = true};

    slim_id columns = slim_id_child(id, "column");
    uint32_t i = 0;
    for (double x = 0; x < width; x += pitch, i++) {
        float thick = (float)zoom < width - (float)x ? (float)zoom : width - (float)x;
        line.rect = (slim_rect){(float)x, 0, thick, height};
        ok = slim_dl_quad(dl, slim_id_index(columns, i), &line) && ok;
    }

    slim_id rows = slim_id_child(id, "row");
    i = 0;
    for (double y = 0; y < height; y += pitch, i++) {
        float thick = (float)zoom < height - (float)y ? (float)zoom : height - (float)y;
        line.rect = (slim_rect){0, (float)y, width, thick};
        ok = slim_dl_quad(dl, slim_id_index(rows, i), &line) && ok;
    }
    return ok;
}
