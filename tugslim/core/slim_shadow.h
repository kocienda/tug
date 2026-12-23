/*
 * slim_shadow.h — a box shadow's blur, as WebKit makes it.
 *
 * WebKit does not cast a CSS `box-shadow` with a Gaussian. It fills the box in
 * a grid of one cell a point, whatever the display's scale, runs a box blur
 * over it three times each way in whole bytes, and draws the result scaled up.
 * That ends sooner than the Gaussian of the same blur does, by up to 6 levels
 * in 255 for a menu's shadow on a light ground, so both backends draw this mask rather than a
 * blur of their own.
 *
 * What becomes of a box that ends part way into a point depends on its size.
 * WebKit makes a large box's shadow by stretching a template's middle, and cuts
 * its width and height to whole points to do it: a menu 77.5 wide and 88 tall
 * casts a shadow 77 wide. A box smaller than the template, either way, is drawn
 * as it is, and covers its last cell by the part it reaches into: a tooltip
 * 47.5 tall casts a shadow 47.5 tall, however wide it is.
 *
 * The middle of a large box's shadow is the same cell over and over, so the
 * mask is made for the smallest box with the same corners, and the backend
 * repeats its middle row and column (slim_shadow_cell).
 */
#ifndef SLIM_SHADOW_H
#define SLIM_SHADOW_H

#include "slim.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    /* The whole mask: its top-left corner in points, and its size in cells of
     * one point. */
    float x, y;
    int w, h;
    /* The part that is made, with its middle row and column to be repeated. */
    int made_w, made_h;
    /* What it is made from: the box blur's width, the clear cells around the
     * box, the corner radius and its ends. Two shadows alike in these and in
     * `made_w` and `made_h` are the same cells. */
    int diameter, margin;
    float radius;
    /* How much of the box's last column and row of cells it leaves clear. */
    float short_w, short_h;
} slim_shadow_mask;

/* Where the mask of `shadow` stands on a display of `scale`, and what it is
 * made from. False when it draws nothing, and when it has no blur: its box is
 * then drawn as it is. */
bool slim_shadow_mask_of(slim_shadow_mask *mask, const slim_shadow *shadow, float scale);

/* The `made_w` × `made_h` cells of `mask`, a byte of coverage each, rows top
 * to bottom, for the caller to free; NULL when there is no memory. */
uint8_t *slim_shadow_mask_cells(const slim_shadow_mask *mask);

/* Which made column stands at column `i` of the mask, given its `whole` and
 * `made` widths; the same for a row and the heights. */
static inline int slim_shadow_cell(int i, int whole, int made) {
    const int middle = made / 2;
    return i <= middle ? i : i >= whole - 1 - middle ? i - (whole - made) : middle;
}

#ifdef __cplusplus
}
#endif

#endif /* SLIM_SHADOW_H */
