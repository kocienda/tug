/*
 * test_fidelity.m — the canvas against Core Graphics, by the fidelity rules.
 *
 * The reference is drawn here, not by the app: the same rectangles the
 * host's ground fills (the canvas over the whole, then a column every
 * 24 × zoom points from the left and a row every 24 × zoom from the top,
 * each zoom points thick), filled by Core Graphics into an sRGB bitmap at
 * the device scale. Slim's picture is its offscreen render of the canvas
 * component. The pair is judged by the three rules of the fidelity brief:
 *
 *   - geometry: every rectangle in slim's list is the reference's to within
 *     1/128 pt;
 *   - flat areas: where the reference's 3×3 neighbourhood spans at most 3
 *     levels in every channel, slim's pixel is within 2 levels;
 *   - edges: no 8-connected group of pixels more than 16 levels apart is
 *     larger than 12 px, and no pixel is more than 64 levels apart.
 *
 * It covers a dark and a light theme's ground, as the deck hands it to the
 * host (the grid composited over the canvas in 8 bits), at zooms that put
 * the lines on whole device pixels and zooms that do not.
 */
#import <CoreGraphics/CoreGraphics.h>
#import <Metal/Metal.h>

#import "SlimOffscreen.h"
#import "SlimRenderer.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "slim_components.h"
#include "slim_test.h"
#include "slim_tokens.h"

static const float kScale = 2.0f;
/* A window's size in points, which no pitch divides, so the last line is cut. */
static const float kWidth = 301.0f, kHeight = 197.0f;

/* The judge's thresholds, the fidelity brief's. */
static const double kGeometry = 1.0 / 128.0;
static const int kFlatSpan = 3, kFlatWithin = 2;
static const int kEdgeOver = 16, kEdgeGroup = 12, kOutlier = 64;

/* A theme's ground as the deck hands it to the host: the canvas, opaque, and
 * the grid painted over it, each read back as 8-bit sRGB. */
static uint8_t to_byte(float v) {
    long b = lroundf(v * 255.0f);
    return (uint8_t)(b < 0 ? 0 : b > 255 ? 255 : b);
}

static bool ground_of(const char *theme_name, slim_color *canvas, slim_color *grid) {
    const slim_theme *theme = slim_theme_named(theme_name);
    if (!theme) return false;
    const slim_token *c = slim_token_get(theme, "tug7-surface-global-primary-normal-canvas-rest");
    const slim_token *g = slim_token_get(theme, "tug7-surface-global-primary-normal-grid-rest");
    if (!c || !g || c->kind != SLIM_TOKEN_COLOR || g->kind != SLIM_TOKEN_COLOR) return false;
    float cv[3] = {c->color.r * c->color.a, c->color.g * c->color.a, c->color.b * c->color.a};
    float gv[3] = {g->color.r, g->color.g, g->color.b};
    uint8_t cb[3], gb[3];
    for (int i = 0; i < 3; i++) {
        cb[i] = to_byte(cv[i]);
        float over = gv[i] * g->color.a + (cb[i] / 255.0f) * (1 - g->color.a);
        gb[i] = to_byte(over);
    }
    *canvas = slim_rgba(cb[0] / 255.0f, cb[1] / 255.0f, cb[2] / 255.0f, 1);
    *grid = slim_rgba(gb[0] / 255.0f, gb[1] / 255.0f, gb[2] / 255.0f, 1);
    return true;
}

/* The rectangles the host fills, in order: the canvas, then the columns,
 * then the rows, stepped by addition as the host steps them. */
typedef struct {
    slim_rect rects[512];
    bool grid[512];
    size_t count;
} reference_rects;

static void reference_of(float width, float height, float zoom, reference_rects *out) {
    out->count = 0;
    out->rects[out->count] = (slim_rect){0, 0, width, height};
    out->grid[out->count++] = false;
    double pitch = 24.0 * zoom;
    for (double x = 0; x < width && out->count < 512; x += pitch) {
        out->rects[out->count] = (slim_rect){(float)x, 0, zoom, height};
        out->grid[out->count++] = true;
    }
    for (double y = 0; y < height && out->count < 512; y += pitch) {
        out->rects[out->count] = (slim_rect){0, (float)y, width, zoom};
        out->grid[out->count++] = true;
    }
}

/* The reference picture: Core Graphics fills the rectangles into an sRGB
 * bitmap, flipped as the host's view is, at the device scale. The host's
 * last line overhangs the bounds and is clipped there, which the bitmap's
 * edge does here. */
static uint8_t *draw_core_graphics(const reference_rects *rects, slim_color canvas, slim_color grid,
                                   size_t pw, size_t ph) {
    uint8_t *bytes = calloc(pw * ph, 4);
    CGColorSpaceRef srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef ctx = CGBitmapContextCreate(bytes, pw, ph, 8, pw * 4, srgb,
                                             (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
    CGColorSpaceRelease(srgb);
    if (!ctx) {
        free(bytes);
        return NULL;
    }
    CGContextTranslateCTM(ctx, 0, ph);
    CGContextScaleCTM(ctx, kScale, -kScale);
    for (size_t i = 0; i < rects->count; i++) {
        slim_color c = rects->grid[i] ? grid : canvas;
        CGContextSetRGBFillColor(ctx, c.r, c.g, c.b, c.a);
        slim_rect r = rects->rects[i];
        CGContextFillRect(ctx, CGRectMake(r.x, r.y, r.w, r.h));
    }
    CGContextRelease(ctx);
    return bytes;
}

/* The largest channel difference at each pixel, and the verdict. */
typedef struct {
    size_t flat_over;  /* flat pixels more than kFlatWithin apart */
    int flat_max;
    size_t largest_group; /* largest 8-connected group over kEdgeOver */
    size_t outliers;      /* pixels more than kOutlier apart */
    int max;
} verdict;

static int span_at(const uint8_t *ref, size_t pw, size_t ph, size_t x, size_t y) {
    int span = 0;
    for (int ch = 0; ch < 3; ch++) {
        int lo = 255, hi = 0;
        for (long dy = -1; dy <= 1; dy++) {
            for (long dx = -1; dx <= 1; dx++) {
                long nx = (long)x + dx, ny = (long)y + dy;
                if (nx < 0 || ny < 0 || nx >= (long)pw || ny >= (long)ph) continue;
                int v = ref[((size_t)ny * pw + (size_t)nx) * 4 + ch];
                if (v < lo) lo = v;
                if (v > hi) hi = v;
            }
        }
        if (hi - lo > span) span = hi - lo;
    }
    return span;
}

static verdict judge(const uint8_t *ref, SlimPixels *slim, size_t pw, size_t ph) {
    verdict v = {0};
    int *diff = calloc(pw * ph, sizeof(int));
    for (size_t y = 0; y < ph; y++) {
        for (size_t x = 0; x < pw; x++) {
            uint8_t got[4];
            [slim rgbaAtX:x y:y into:got];
            const uint8_t *want = &ref[(y * pw + x) * 4];
            int d = 0;
            for (int ch = 0; ch < 3; ch++) {
                int dc = abs((int)got[ch] - (int)want[ch]);
                if (dc > d) d = dc;
            }
            diff[y * pw + x] = d;
            if (d > v.max) v.max = d;
            if (d > kOutlier) v.outliers++;
            if (d > 0 && span_at(ref, pw, ph, x, y) <= kFlatSpan) {
                if (d > v.flat_max) v.flat_max = d;
                if (d > kFlatWithin) v.flat_over++;
            }
        }
    }
    /* 8-connected groups over kEdgeOver, by a flood from each unseen pixel. */
    bool *seen = calloc(pw * ph, sizeof(bool));
    size_t *stack = malloc(pw * ph * sizeof(size_t));
    for (size_t i = 0; i < pw * ph; i++) {
        if (seen[i] || diff[i] <= kEdgeOver) continue;
        size_t top = 0, size = 0;
        stack[top++] = i;
        seen[i] = true;
        while (top) {
            size_t at = stack[--top];
            size++;
            long ax = (long)(at % pw), ay = (long)(at / pw);
            for (long dy = -1; dy <= 1; dy++) {
                for (long dx = -1; dx <= 1; dx++) {
                    long nx = ax + dx, ny = ay + dy;
                    if (nx < 0 || ny < 0 || nx >= (long)pw || ny >= (long)ph) continue;
                    size_t n = (size_t)ny * pw + (size_t)nx;
                    if (seen[n] || diff[n] <= kEdgeOver) continue;
                    seen[n] = true;
                    stack[top++] = n;
                }
            }
        }
        if (size > v.largest_group) v.largest_group = size;
    }
    free(stack);
    free(seen);
    free(diff);
    return v;
}

static bool rect_within(slim_rect a, slim_rect b) {
    return fabs(a.x - b.x) <= kGeometry && fabs(a.y - b.y) <= kGeometry && fabs(a.w - b.w) <= kGeometry &&
           fabs(a.h - b.h) <= kGeometry;
}

static char message[256];

/* Draws one theme's ground at one zoom both ways and judges the pair. */
static bool canvas_matches(SlimRenderer *renderer, const char *theme, float zoom) {
    slim_color canvas, grid;
    if (!ground_of(theme, &canvas, &grid)) {
        snprintf(message, sizeof message, "%s has no canvas or grid colour", theme);
        return false;
    }
    reference_rects rects;
    reference_of(kWidth, kHeight, zoom, &rects);

    slim_display_list dl;
    slim_dl_init(&dl);
    slim_canvas c = {kWidth, kHeight, zoom, canvas, grid};
    slim_canvas_draw(&dl, slim_id_root(), &c);
    if (dl.count != rects.count) {
        snprintf(message, sizeof message, "%s zoom %g: geometry, %zu rectangles for %zu", theme, zoom,
                 (size_t)dl.count, rects.count);
        slim_dl_free(&dl);
        return false;
    }
    for (size_t i = 0; i < rects.count; i++) {
        /* Slim cuts the last line at the edge; Core Graphics is cut by the
         * bitmap. Compare what each covers inside the bounds. */
        slim_rect want = rects.rects[i];
        want.w = fminf(want.w, kWidth - want.x);
        want.h = fminf(want.h, kHeight - want.y);
        if (!rect_within(dl.elements[i].quad.rect, want)) {
            snprintf(message, sizeof message, "%s zoom %g: geometry, rectangle %zu off", theme, zoom, i);
            slim_dl_free(&dl);
            return false;
        }
    }

    size_t pw = (size_t)ceilf(kWidth * kScale), ph = (size_t)ceilf(kHeight * kScale);
    SlimPixels *px = SlimDrawOffscreen(renderer, &dl, (NSUInteger)kWidth, (NSUInteger)kHeight, kScale, canvas, NULL);
    slim_dl_free(&dl);
    uint8_t *ref = draw_core_graphics(&rects, canvas, grid, pw, ph);
    if (!px || !ref || px.width != pw || px.height != ph) {
        free(ref);
        snprintf(message, sizeof message, "%s zoom %g: a picture could not be drawn", theme, zoom);
        return false;
    }
    verdict v = judge(ref, px, pw, ph);
    free(ref);
    if (v.flat_over) {
        snprintf(message, sizeof message, "%s zoom %g: flat %zu px over %d, max %d", theme, zoom, v.flat_over,
                 kFlatWithin, v.flat_max);
        return false;
    }
    if (v.largest_group > (size_t)kEdgeGroup) {
        snprintf(message, sizeof message, "%s zoom %g: edge group %zu px over %d levels (max %d)", theme, zoom,
                 v.largest_group, kEdgeOver, v.max);
        return false;
    }
    if (v.outliers) {
        snprintf(message, sizeof message, "%s zoom %g: edge %zu px over %d", theme, zoom, v.outliers, kOutlier);
        return false;
    }
    return true;
}

static SlimRenderer *renderer_or_skip(void) {
    id<MTLDevice> device = MTLCreateSystemDefaultDevice();
    if (!device) {
        slim_test_skip("no Metal device");
        return nil;
    }
    return [[SlimRenderer alloc] initWithDevice:device error:NULL];
}

/* At 2x these put every line's edges on whole device pixels. */
static const float kWholeZooms[] = {0.5f, 1.0f, 1.5f, 2.0f};
/* And these do not: a line 2.2, 1.8, 2.5 or 2.6 device pixels thick, at
 * positions that drift across the pixel grid. */
static const float kSplitZooms[] = {1.1f, 0.9f, 1.25f, 1.3f};
static const char *const kThemes[] = {"ironclad", "sloop"};

static void judge_zooms(const float *zooms, size_t n) {
    SlimRenderer *renderer = renderer_or_skip();
    if (!renderer) return;
    for (size_t t = 0; t < sizeof kThemes / sizeof kThemes[0]; t++) {
        for (size_t z = 0; z < n; z++) {
            SLIM_CHECK_MSG(canvas_matches(renderer, kThemes[t], zooms[z]), message);
        }
    }
}

static void whole_pixel_zooms(void) { judge_zooms(kWholeZooms, sizeof kWholeZooms / sizeof kWholeZooms[0]); }

static void split_pixel_zooms(void) { judge_zooms(kSplitZooms, sizeof kSplitZooms / sizeof kSplitZooms[0]); }

/* The judge itself fails what it should: a fill a few levels wrong. */
static void judge_fails_a_wrong_fill(void) {
    SlimRenderer *renderer = renderer_or_skip();
    if (!renderer) return;
    slim_color canvas, grid;
    SLIM_CHECK(ground_of("ironclad", &canvas, &grid));
    reference_rects rects;
    reference_of(kWidth, kHeight, 1.0f, &rects);
    slim_color off = slim_rgba(canvas.r + 3 / 255.0f, canvas.g, canvas.b, 1);
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_canvas c = {kWidth, kHeight, 1.0f, off, grid};
    slim_canvas_draw(&dl, slim_id_root(), &c);
    size_t pw = (size_t)ceilf(kWidth * kScale), ph = (size_t)ceilf(kHeight * kScale);
    SlimPixels *px = SlimDrawOffscreen(renderer, &dl, (NSUInteger)kWidth, (NSUInteger)kHeight, kScale, off, NULL);
    slim_dl_free(&dl);
    uint8_t *ref = draw_core_graphics(&rects, canvas, grid, pw, ph);
    SLIM_CHECK(px != nil && ref != NULL);
    verdict v = judge(ref, px, pw, ph);
    free(ref);
    SLIM_CHECK_MSG(v.flat_over > 0 && v.flat_max == 3, "a canvas 3 levels off passed as flat");
}

/* And the edge rule fails lines snapped to whole pixels at a zoom that puts
 * them between pixels: each soft edge Core Graphics draws is a column or a
 * row of pixels slim drew hard. */
static void judge_fails_snapped_lines(void) {
    SlimRenderer *renderer = renderer_or_skip();
    if (!renderer) return;
    slim_color canvas, grid;
    SLIM_CHECK(ground_of("sloop", &canvas, &grid));
    reference_rects rects;
    reference_of(kWidth, kHeight, 1.25f, &rects);
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_canvas c = {kWidth, kHeight, 1.25f, canvas, grid};
    slim_canvas_draw(&dl, slim_id_root(), &c);
    for (uint32_t i = 0; i < dl.count; i++) dl.elements[i].quad.unsnapped = false;
    size_t pw = (size_t)ceilf(kWidth * kScale), ph = (size_t)ceilf(kHeight * kScale);
    SlimPixels *px = SlimDrawOffscreen(renderer, &dl, (NSUInteger)kWidth, (NSUInteger)kHeight, kScale, canvas, NULL);
    slim_dl_free(&dl);
    uint8_t *ref = draw_core_graphics(&rects, canvas, grid, pw, ph);
    SLIM_CHECK(px != nil && ref != NULL);
    verdict v = judge(ref, px, pw, ph);
    free(ref);
    SLIM_CHECK_MSG(v.largest_group > (size_t)kEdgeGroup, "snapped lines passed the edge rule");
}

const slim_test_case slim_fidelity_tests[] = {
    {"the judge fails a canvas 3 levels off", judge_fails_a_wrong_fill},
    {"the judge fails lines snapped to whole pixels", judge_fails_snapped_lines},
    {"the canvas matches Core Graphics with lines on whole pixels", whole_pixel_zooms},
    {"the canvas matches Core Graphics with lines between pixels", split_pixel_zooms},
    {NULL, NULL},
};
