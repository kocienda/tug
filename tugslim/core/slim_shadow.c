/*
 * slim_shadow.c — the box blur WebKit casts a shadow with.
 */
#include "slim_shadow.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

/* WebKit blurs no wider than this. */
static const float kBlurMax = 128;

/* The width of each of the three box blurs that stand for a Gaussian of half
 * the CSS blur: the width SVG gives for `feGaussianBlur`, brought in by the
 * factor WebKit fits to the spec's extent. */
static int blur_diameter(float blur) {
    const float sigma = fminf(blur, kBlurMax) / 2;
    const float kernel = 0.75f * sqrtf(2 * (float)M_PI), fit = 0.88f;
    const int d = (int)floorf(sigma * kernel * fit + 0.5f);
    return d < 2 ? 2 : d;
}

/* The side of the square template WebKit stretches for a box no smaller than
 * it, either way: one cell between two ends of twice the blur and a corner. */
static float template_side(float blur, float radius) {
    return 2 * (2 * ceilf(fminf(blur, kBlurMax)) + ceilf(radius)) + 1;
}

bool slim_shadow_mask_of(slim_shadow_mask *mask, const slim_shadow *s, float scale) {
    memset(mask, 0, sizeof(*mask));
    if (s->blur <= 0 || s->color.a <= 0) {
        return false;
    }
    /* The casting box on the device's pixels, as the box itself is painted. */
    const float l = roundf(s->rect.x * scale) / scale, t = roundf(s->rect.y * scale) / scale;
    const float r = roundf((s->rect.x + s->rect.w) * scale) / scale;
    const float b = roundf((s->rect.y + s->rect.h) * scale) / scale;
    float across = r - l + 2 * s->spread, down = b - t + 2 * s->spread;
    if (across <= 0 || down <= 0) {
        return false;
    }
    const float side = fminf(across, down);
    mask->radius = s->radius > 0 ? fminf(fmaxf(s->radius + s->spread, 0), side / 2) : 0;
    if (side >= template_side(s->blur, mask->radius)) {
        across = floorf(across);
        down = floorf(down);
    }
    const int w = (int)ceilf(across), h = (int)ceilf(down);
    mask->short_w = (float)w - across;
    mask->short_h = (float)h - down;
    mask->diameter = blur_diameter(s->blur);
    /* The three passes reach this far, and a cell more is blended with when
     * the mask is scaled up. */
    mask->margin = 3 * (mask->diameter / 2) + 1;
    mask->x = l + s->offset.x - s->spread - (float)mask->margin;
    mask->y = t + s->offset.y - s->spread - (float)mask->margin;
    mask->w = w + 2 * mask->margin;
    mask->h = h + 2 * mask->margin;
    /* A box whose middle cell no corner reaches, from either end. */
    const int least = 2 * ((int)ceilf(mask->radius) + mask->margin) + 1 + 2 * mask->margin;
    mask->made_w = mask->w < least ? mask->w : least;
    mask->made_h = mask->h < least ? mask->h : least;
    return true;
}

/* How much of the cell at `x`, `y` a `w` × `h` box with corners of `radius`
 * covers, 0 to 255. */
static uint8_t coverage(int x, int y, float w, float h, float radius) {
    if (x < 0 || y < 0 || (float)x >= w || (float)y >= h) {
        return 0;
    }
    enum { STEPS = 8 };
    int inside = 0;
    for (int j = 0; j < STEPS; j++) {
        for (int i = 0; i < STEPS; i++) {
            const float px = (float)x + ((float)i + 0.5f) / STEPS, py = (float)y + ((float)j + 0.5f) / STEPS;
            const float dx = fmaxf(fmaxf(radius - px, px - (w - radius)), 0);
            const float dy = fmaxf(fmaxf(radius - py, py - (h - radius)), 0);
            inside += px < w && py < h && dx * dx + dy * dy <= radius * radius;
        }
    }
    return (uint8_t)lroundf(255.0f * (float)inside / (STEPS * STEPS));
}

/* One box blur along a line of `n` cells `stride` apart: each becomes the
 * mean of the cells from `before` it to `after` it, cut to a whole level. */
static void blur_line(const uint8_t *from, uint8_t *to, int n, int stride, int before, int after) {
    const int count = before + 1 + after, inverse = ((1 << 15) + count - 1) / count;
    int sum = 0;
    for (int i = 0; i < after && i < n; i++) {
        sum += from[i * stride];
    }
    for (int i = 0; i < n; i++) {
        if (i + after < n) {
            sum += from[(i + after) * stride];
        }
        if (i - before - 1 >= 0) {
            sum -= from[(i - before - 1) * stride];
        }
        to[i * stride] = (uint8_t)((sum * inverse) >> 15);
    }
}

uint8_t *slim_shadow_mask_cells(const slim_shadow_mask *mask) {
    const int w = mask->made_w, h = mask->made_h, m = mask->margin;
    uint8_t *cells = malloc((size_t)w * (size_t)h), *spare = malloc((size_t)w * (size_t)h);
    if (!cells || !spare) {
        free(cells);
        free(spare);
        return NULL;
    }
    const float box_w = (float)(w - 2 * m) - mask->short_w, box_h = (float)(h - 2 * m) - mask->short_h;
    for (int y = 0; y < h; y++) {
        for (int x = 0; x < w; x++) {
            cells[y * w + x] = coverage(x - m, y - m, box_w, box_h, mask->radius);
        }
    }
    /* An odd width is centred on its cell. Two even ones lean either way by
     * half a cell, and a third a cell wider is centred. */
    const int half = mask->diameter / 2, lean = mask->diameter % 2 ? 0 : 1;
    const int lobes[3][2] = {{half, half - lean}, {half - lean, half}, {half, half}};
    for (int pass = 0; pass < 6; pass++) {
        const int *lobe = lobes[pass % 3];
        const bool across = pass < 3;
        for (int line = 0; line < (across ? h : w); line++) {
            const int first = across ? line * w : line;
            blur_line(cells + first, spare + first, across ? w : h, across ? 1 : w, lobe[0], lobe[1]);
        }
        uint8_t *made = spare;
        spare = cells;
        cells = made;
    }
    free(spare);
    return cells;
}
