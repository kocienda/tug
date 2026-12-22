/*
 * test_slak.m — the Core Graphics backend, drawn offscreen and read back.
 *
 * The same small lists the Metal pipeline tests draw, played into a bitmap
 * with no GPU, then every gallery page in a dark and a light theme, and the
 * two backends set side by side over every page.
 */
#import <AppKit/AppKit.h>
#import <Metal/Metal.h>

#import "SlakBackend.h"
#import "SlimFonts.h"
#import "SlimOffscreen.h"
#import "SlimRenderer.h"
#import "SlimSymbol.h"

#include <stdio.h>
#include <stdlib.h>

#include "pages.h"
#include "slim_components.h"
#include "slim_test.h"

static const slim_color kBackground = {0, 0, 0, 1};

/* Draws `list` at 1x over black and returns the pixels. */
static SlimPixels *draw(slim_display_list *list, NSUInteger w, NSUInteger h) {
    return SlakDrawOffscreen(list, w, h, 1.0f, kBackground, NULL);
}

static bool near(uint8_t got, int want, int tolerance) { return abs((int)got - want) <= tolerance; }

static void slak_quad_fill_and_corners(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_quad q = {
        .rect = {10, 10, 60, 40},
        .radii = slim_radius(16),
        .fill = slim_rgba(1, 0, 0, 1),
        .fill_end = slim_rgba(1, 0, 0, 1),
    };
    slim_dl_quad(&dl, 1, &q);
    SlimPixels *px = draw(&dl, 80, 60);
    slim_dl_free(&dl);
    SLIM_CHECK(px != nil);
    SLIM_CHECK(px.width == 80 && px.height == 60);
    uint8_t c[4];
    [px rgbaAtX:40 y:30 into:c];
    SLIM_CHECK_MSG(c[0] == 255 && c[1] == 0 && c[2] == 0, "the centre is the fill");
    [px rgbaAtX:10 y:10 into:c];
    SLIM_CHECK_MSG(c[0] < 8, "the rounded corner is clear");
    [px rgbaAtX:5 y:30 into:c];
    SLIM_CHECK_MSG(c[0] == 0, "outside the quad is the background");
    [px rgbaAtX:10 y:30 into:c];
    SLIM_CHECK_MSG(c[0] > 100, "the left edge's pixel is covered");
}

static void slak_quad_border_and_gradient(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_quad q = {
        .rect = {0, 0, 40, 100},
        .fill = slim_rgba(0, 0, 1, 1),
        .fill_end = slim_rgba(0, 1, 0, 1),
        .gradient = true,
        .border_width = 4,
        .border = slim_rgba(1, 1, 1, 1),
    };
    slim_dl_quad(&dl, 1, &q);
    SlimPixels *px = draw(&dl, 40, 100);
    slim_dl_free(&dl);
    SLIM_CHECK(px != nil);
    uint8_t c[4];
    [px rgbaAtX:1 y:50 into:c];
    SLIM_CHECK_MSG(c[0] == 255 && c[1] == 255 && c[2] == 255, "the border is inside the box");
    [px rgbaAtX:20 y:6 into:c];
    SLIM_CHECK_MSG(c[2] > 200 && c[1] < 40, "the top of the gradient is its first colour");
    [px rgbaAtX:20 y:93 into:c];
    SLIM_CHECK_MSG(c[1] > 200 && c[2] < 40, "the bottom of the gradient is its last colour");
}

/* A box's edges land on whole device pixels at 2x as WebKit snaps them, and
 * an unsnapped quad shades the pixel its edge crosses. */
static void slak_quad_edges_snap(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_color white = slim_rgba(1, 1, 1, 1);
    slim_quad snapped = {.rect = {2.2f, 0, 4, 4}, .fill = white, .fill_end = white};
    slim_quad loose = {.rect = {2.25f, 6, 4, 4}, .fill = white, .fill_end = white, .unsnapped = true};
    slim_dl_quad(&dl, 1, &snapped);
    slim_dl_quad(&dl, 2, &loose);
    SlimPixels *px = SlakDrawOffscreen(&dl, 10, 10, 2.0f, kBackground, NULL);
    slim_dl_free(&dl);
    SLIM_CHECK(px != nil);
    uint8_t c[4];
    /* 2.2pt is 4.4px, snapped to 4: pixel 4 is full, pixel 3 is clear. */
    [px rgbaAtX:4 y:2 into:c];
    SLIM_CHECK_MSG(c[0] == 255, "a snapped edge's first pixel is full");
    [px rgbaAtX:3 y:2 into:c];
    SLIM_CHECK_MSG(c[0] == 0, "a snapped edge leaves the pixel before it clear");
    /* 2.25pt is 4.5px: pixel 4 is half covered. */
    [px rgbaAtX:4 y:14 into:c];
    SLIM_CHECK_MSG(near(c[0], 128, 24), "an unsnapped edge shades the pixel it crosses");
}

static void slak_shadow_falls_off(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_shadow s = {
        .rect = {40, 40, 40, 40},
        .radius = 6,
        .offset = {0, 0},
        .blur = 16,
        .color = slim_rgba(1, 1, 1, 1),
    };
    slim_dl_shadow(&dl, 1, &s);
    SlimPixels *px = draw(&dl, 120, 120);
    slim_dl_free(&dl);
    SLIM_CHECK(px != nil);
    uint8_t inside[4], edge[4], near_out[4], far_out[4];
    [px rgbaAtX:60 y:60 into:inside];
    [px rgbaAtX:40 y:60 into:edge];
    [px rgbaAtX:34 y:60 into:near_out];
    [px rgbaAtX:5 y:60 into:far_out];
    char msg[120];
    snprintf(msg, sizeof(msg), "the shadow is full under the box: got %d", inside[0]);
    SLIM_CHECK_MSG(inside[0] > 240, msg);
    snprintf(msg, sizeof(msg), "the shadow is half at the box's edge: got %d", edge[0]);
    SLIM_CHECK_MSG(near(edge[0], 128, 30), msg);
    SLIM_CHECK_MSG(near_out[0] > 10 && near_out[0] < edge[0], "the shadow falls off outside");
    SLIM_CHECK_MSG(far_out[0] == 0, "the shadow is gone three sigma out");
}

/* A shadow's offset moves it, in both directions, and the box itself is
 * never drawn. */
static void slak_shadow_offset(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_shadow s = {
        .rect = {10, 10, 20, 20},
        .offset = {10, 10},
        .blur = 0,
        .color = slim_rgba(0, 1, 0, 1),
    };
    slim_dl_shadow(&dl, 1, &s);
    SlimPixels *px = SlakDrawOffscreen(&dl, 50, 50, 2.0f, kBackground, NULL);
    slim_dl_free(&dl);
    SLIM_CHECK(px != nil);
    uint8_t c[4];
    [px rgbaAtX:30 y:30 into:c];
    SLIM_CHECK_MSG(c[1] == 0, "the box's own place is left bare");
    [px rgbaAtX:70 y:70 into:c];
    SLIM_CHECK_MSG(c[1] > 240 && c[0] == 0, "the shadow stands at its offset");
    [px rgbaAtX:85 y:85 into:c];
    SLIM_CHECK_MSG(c[1] == 0, "the shadow ends where its box does");
}

static void slak_text_draws_glyphs(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_dl_text(&dl, 1, (slim_point){4, 24}, "system", 18, 700, slim_rgba(0, 1, 0, 1),
                 "Hamburgefonts");
    SlimPixels *px = SlakDrawOffscreen(&dl, 160, 32, 2.0f, kBackground, NULL);
    slim_dl_free(&dl);
    SLIM_CHECK(px != nil);
    NSUInteger inked = 0, solid = 0, stray = 0, top = px.height, bottom = 0;
    for (NSUInteger y = 0; y < px.height; y++) {
        for (NSUInteger x = 0; x < px.width; x++) {
            uint8_t c[4];
            [px rgbaAtX:x y:y into:c];
            if (c[1] > 0) {
                inked++;
                top = MIN(top, y);
                bottom = MAX(bottom, y);
            }
            if (c[1] > 240) solid++;
            if (c[0] || c[2]) stray++;
        }
    }
    SLIM_CHECK_MSG(inked > 500, "the line inks a few hundred pixels");
    SLIM_CHECK_MSG(solid > 100, "stems are drawn at full coverage");
    SLIM_CHECK_MSG(stray == 0, "text is drawn in its own colour only");
    /* Upright, on the baseline at 24pt (48px): capitals reach well above it
     * and only the descender of "g" goes below. */
    SLIM_CHECK_MSG(top < 26, "the capitals stand above the baseline");
    SLIM_CHECK_MSG(bottom < 58, "the line sits on its baseline");
}

/* A clipped line is cut at its box. */
static void slak_text_clips(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_dl_text_clipped(&dl, 1, (slim_point){4, 24}, "system", 18, 700, 0,
                         slim_rgba(0, 1, 0, 1), "Hamburgefonts", (slim_rect){0, 0, 40, 32});
    SlimPixels *px = SlakDrawOffscreen(&dl, 160, 32, 2.0f, kBackground, NULL);
    slim_dl_free(&dl);
    SLIM_CHECK(px != nil);
    NSUInteger left = 0, right = 0;
    for (NSUInteger y = 0; y < px.height; y++) {
        for (NSUInteger x = 0; x < px.width; x++) {
            uint8_t c[4];
            [px rgbaAtX:x y:y into:c];
            if (c[1] > 0) {
                *(x < 80 ? &left : &right) += 1;
            }
        }
    }
    SLIM_CHECK_MSG(left > 100, "the line draws inside its clip");
    SLIM_CHECK_MSG(right == 0, "nothing draws past the clip");
}

static void slak_order_is_painters(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_quad red = {.rect = {0, 0, 20, 20}, .fill = {1, 0, 0, 1}, .fill_end = {1, 0, 0, 1}};
    slim_quad blue = {.rect = {10, 0, 20, 20}, .fill = {0, 0, 1, 1}, .fill_end = {0, 0, 1, 1}};
    slim_shadow over = {.rect = {0, 0, 30, 20}, .blur = 0.01f, .color = {0, 1, 0, 0.5f}};
    slim_dl_quad(&dl, 1, &red);
    slim_dl_shadow(&dl, 2, &over);
    slim_dl_quad(&dl, 3, &blue);
    SlimPixels *px = draw(&dl, 30, 20);
    slim_dl_free(&dl);
    SLIM_CHECK(px != nil);
    uint8_t c[4];
    [px rgbaAtX:5 y:10 into:c];
    SLIM_CHECK_MSG(c[0] > 100 && c[1] > 100, "the shadow is drawn over the first quad");
    [px rgbaAtX:15 y:10 into:c];
    SLIM_CHECK_MSG(c[2] == 255 && c[0] == 0 && c[1] == 0, "the last quad is drawn over both");
}

/* As the Metal test: grey 200 at 0.65 over grey 64 is 152 once faded, and
 * grey 100 over it inside the group is 87. Core Graphics' transparency
 * layer is the arithmetic the Metal backend reproduces. */
static void slak_group_fades_once(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_color light = slim_rgba(200 / 255.0f, 200 / 255.0f, 200 / 255.0f, 1);
    slim_color dark = slim_rgba(100 / 255.0f, 100 / 255.0f, 100 / 255.0f, 1);
    slim_quad outer = {.rect = {0, 0, 40, 20}, .fill = light, .fill_end = light};
    slim_quad inner = {.rect = {20, 0, 20, 20}, .fill = dark, .fill_end = dark};
    slim_dl_group_begin(&dl, 1, 0.65f);
    slim_dl_quad(&dl, 1, &outer);
    slim_dl_quad(&dl, 2, &inner);
    slim_dl_group_end(&dl, 1);
    slim_color ground = slim_rgba(64 / 255.0f, 64 / 255.0f, 64 / 255.0f, 1);
    SlimPixels *px = SlakDrawOffscreen(&dl, 40, 20, 1.0f, ground, NULL);
    slim_dl_free(&dl);
    SLIM_CHECK(px != nil);
    uint8_t c[4];
    char msg[120];
    [px rgbaAtX:10 y:10 into:c];
    snprintf(msg, sizeof(msg), "the outer quad fades once: got %d", c[0]);
    SLIM_CHECK_MSG(near(c[0], 152, 1) && c[0] == c[1] && c[1] == c[2], msg);
    [px rgbaAtX:30 y:10 into:c];
    snprintf(msg, sizeof(msg), "the inner quad hides the outer: got %d", c[0]);
    SLIM_CHECK_MSG(near(c[0], 87, 1) && c[0] == c[1] && c[1] == c[2], msg);
}

static void register_deck_fonts(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
      NSURL *fonts = SlimDeckFontDirectory();
      if (fonts) {
          SlimRegisterFontsInDirectory(fonts);
      }
    });
}

/* Every gallery page through slak, in a dark and a light theme: each draws,
 * and a filled button's face reads back as the token it was painted with. */
static void slak_every_page_renders(void) {
    SLIM_CHECK_MSG(SlimDeckFontDirectory() != nil, "the deck's fonts are beside the build");
    register_deck_fonts();
    slim_measurer measurer = SlimCoreTextMeasurer();
    const char *themes[] = {"ironclad", "sloop"};
    for (size_t t = 0; t < 2; t++) {
        const slim_theme *theme = slim_theme_named(themes[t]);
        SLIM_CHECK(theme != NULL);
        for (const slim_page *p = slim_pages; p->name; p++) {
            slim_display_list dl;
            slim_dl_init(&dl);
            slim_ui ui;
            slim_ui_init(&ui, theme, &measurer);
            p->build(&dl, &ui, p->width, p->height, NULL);
            slim_color ground = slim_token_color(theme, p->background, slim_rgba(0, 0, 0, 1));
            SlimPixels *px = SlakDrawOffscreen(&dl, (NSUInteger)p->width, (NSUInteger)p->height,
                                               2.0f, ground, NULL);
            char msg[160];
            snprintf(msg, sizeof(msg), "%s in %s draws through slak", p->name, themes[t]);
            SLIM_CHECK_MSG(px != nil && ui.missing == 0, msg);
            if (strcmp(p->name, "push-button") == 0) {
                slim_id id = slim_id_child(
                    slim_id_child(slim_id_child(slim_id_root(), "push-button"), "filled"), "rest");
                const slim_element *face = slim_dl_find(&dl, id);
                SLIM_CHECK(face != NULL);
                uint8_t c[4];
                [px rgbaAtX:(NSUInteger)((face->quad.rect.x + 4) * 2)
                          y:(NSUInteger)((face->quad.rect.y + face->quad.rect.h / 2) * 2)
                       into:c];
                slim_color want = face->quad.fill;
                snprintf(msg, sizeof(msg), "filled face in %s is its token: got %d,%d,%d",
                         themes[t], c[0], c[1], c[2]);
                SLIM_CHECK_MSG(near(c[0], (int)lroundf(want.r * 255), 1) &&
                                   near(c[1], (int)lroundf(want.g * 255), 1) &&
                                   near(c[2], (int)lroundf(want.b * 255), 1),
                               msg);
            }
            slim_dl_free(&dl);
        }
    }
}

/* The two backends over every page in both themes: the same picture, with
 * differences confined to edges and glyph rims. A pixel more than 48 levels
 * apart in any channel is a different picture there; fewer than one pixel in
 * a hundred may be. The oracle, not this, is what judges either against
 * WebKit. */
static void slak_agrees_with_metal(void) {
    id<MTLDevice> device = MTLCreateSystemDefaultDevice();
    if (!device) {
        slim_test_skip("no Metal device");
        return;
    }
    SlimRenderer *renderer = [[SlimRenderer alloc] initWithDevice:device error:NULL];
    SLIM_CHECK(renderer != nil);
    register_deck_fonts();
    slim_measurer measurer = SlimCoreTextMeasurer();
    const char *themes[] = {"ironclad", "sloop"};
    for (size_t t = 0; t < 2; t++) {
        const slim_theme *theme = slim_theme_named(themes[t]);
        SLIM_CHECK(theme != NULL);
        for (const slim_page *p = slim_pages; p->name; p++) {
            slim_display_list dl;
            slim_dl_init(&dl);
            slim_ui ui;
            slim_ui_init(&ui, theme, &measurer);
            p->build(&dl, &ui, p->width, p->height, NULL);
            slim_color ground = slim_token_color(theme, p->background, slim_rgba(0, 0, 0, 1));
            NSUInteger w = (NSUInteger)p->width, h = (NSUInteger)p->height;
            SlimPixels *cg = SlakDrawOffscreen(&dl, w, h, 2.0f, ground, NULL);
            SlimPixels *gpu = SlimDrawOffscreen(renderer, &dl, w, h, 2.0f, ground, NULL);
            slim_dl_free(&dl);
            SLIM_CHECK(cg != nil && gpu != nil);
            SLIM_CHECK(cg.width == gpu.width && cg.height == gpu.height);
            const uint8_t *a = cg.data.bytes, *b = gpu.data.bytes;
            NSUInteger apart = 0, total = cg.width * cg.height;
            for (NSUInteger i = 0; i < total; i++) {
                for (int ch = 0; ch < 4; ch++) {
                    if (abs((int)a[i * 4 + ch] - (int)b[i * 4 + ch]) > 48) {
                        apart++;
                        break;
                    }
                }
            }
            static char msg[160];
            snprintf(msg, sizeof(msg), "%s in %s: %lu of %lu pixels differ between backends",
                     p->name, themes[t], (unsigned long)apart, (unsigned long)total);
            SLIM_CHECK_MSG(apart * 100 < total, msg);
        }
    }
}

/* A square of `side` grid units from 0, 0. */
static void push_square(slim_display_list *dl, slim_id id, slim_rect rect, float grid_w, float side,
                        slim_paint paint, float width, slim_color ink) {
    const uint8_t ops[] = {SLIM_PATH_MOVE, SLIM_PATH_LINE, SLIM_PATH_LINE, SLIM_PATH_LINE, SLIM_PATH_CLOSE};
    const float coords[] = {0, 0, side, 0, side, side, 0, side};
    const slim_shape_part part = {.ops = ops, .op_count = 5, .coords = coords};
    const slim_shape shape = {grid_w, 10, &part, 1};
    slim_dl_shape(dl, id, rect, &shape, paint, width, ink);
}

/* A shape is filled or stroked in its ink, its grid fitted to its box and
 * centred there, and nothing of it lands outside the box. */
static void slak_shape_in_its_box(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_color red = slim_rgba(1, 0, 0, 1), green = slim_rgba(0, 1, 0, 1);
    /* Two pixels a grid unit, so the square covers 20 by 20 from 10, 10. */
    push_square(&dl, 1, (slim_rect){10, 10, 20, 20}, 10, 10, SLIM_PAINT_FILL, 0, red);
    /* Stroked along its box's edge: only the inner half of the line shows. */
    push_square(&dl, 2, (slim_rect){40, 10, 20, 20}, 10, 10, SLIM_PAINT_STROKE, 2, green);
    /* A square grid in a wide box stands in its middle. */
    push_square(&dl, 3, (slim_rect){70, 10, 40, 20}, 10, 10, SLIM_PAINT_FILL, 0, red);
    SlimPixels *px = draw(&dl, 120, 40);
    slim_dl_free(&dl);
    SLIM_CHECK(px != nil);
    uint8_t c[4];
    [px rgbaAtX:10 y:10 into:c];
    SLIM_CHECK_MSG(c[0] == 255 && c[1] == 0, "a fill reaches its corner");
    [px rgbaAtX:9 y:20 into:c];
    SLIM_CHECK_MSG(c[0] == 0, "nothing is left of it");
    [px rgbaAtX:41 y:20 into:c];
    SLIM_CHECK_MSG(c[1] == 255 && c[0] == 0, "a stroke is drawn inside the box");
    [px rgbaAtX:39 y:20 into:c];
    SLIM_CHECK_MSG(c[1] == 0, "and cut at its edge");
    [px rgbaAtX:50 y:20 into:c];
    SLIM_CHECK_MSG(c[1] == 0, "a stroked shape is not filled");
    [px rgbaAtX:78 y:20 into:c];
    SLIM_CHECK_MSG(c[0] == 0, "the grid is not stretched across a wide box");
    [px rgbaAtX:81 y:20 into:c];
    SLIM_CHECK_MSG(c[0] == 255, "it stands in the middle of it");
}

/* A shape starts on the device pixel nearest its box, as WebKit starts an svg. */
static void slak_shape_starts_on_a_pixel(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    push_square(&dl, 1, (slim_rect){10.25f, 9.6f, 10, 10}, 10, 10, SLIM_PAINT_FILL, 0,
                slim_rgba(1, 1, 1, 1));
    SlimPixels *px = SlakDrawOffscreen(&dl, 40, 40, 2.0f, kBackground, NULL);
    slim_dl_free(&dl);
    SLIM_CHECK(px != nil);
    uint8_t in[4], out[4];
    /* 20.5 and 19.2 device pixels, rounded to 21 and 19. */
    [px rgbaAtX:21 y:19 into:in];
    SLIM_CHECK_MSG(in[0] == 255, "it is full from its first pixel");
    [px rgbaAtX:20 y:25 into:out];
    SLIM_CHECK_MSG(out[0] == 0, "and clear before it");
    [px rgbaAtX:25 y:18 into:out];
    SLIM_CHECK_MSG(out[0] == 0, "and above it");
}

/* A shape with nothing to draw draws nothing, and harms nothing after it. */
static void slak_empty_shapes(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_color white = slim_rgba(1, 1, 1, 1);
    const uint8_t ops[] = {SLIM_PATH_LINE, SLIM_PATH_CLOSE, 99};
    const float coords[] = {5, 5};
    const slim_shape_part part = {.ops = ops, .op_count = 3, .coords = coords};
    const slim_shape adrift = {10, 10, &part, 1}, none = {10, 10, NULL, 0}, flat = {0, 10, &part, 1};
    slim_rect box = {0, 0, 10, 10};
    slim_dl_shape(&dl, 1, box, &adrift, SLIM_PAINT_BOTH, 4, white);
    slim_dl_shape(&dl, 2, box, &none, SLIM_PAINT_BOTH, 4, white);
    slim_dl_shape(&dl, 3, box, &flat, SLIM_PAINT_BOTH, 4, white);
    push_square(&dl, 4, (slim_rect){0, 0, 0, 10}, 10, 10, SLIM_PAINT_FILL, 0, white);
    push_square(&dl, 5, (slim_rect){10, 0, 10, 10}, 10, 10, SLIM_PAINT_FILL, 0, white);
    SlimPixels *px = draw(&dl, 20, 10);
    slim_dl_free(&dl);
    SLIM_CHECK(px != nil);
    uint8_t c[4];
    for (NSUInteger x = 0; x < 20; x++) {
        [px rgbaAtX:x y:5 into:c];
        SLIM_CHECK(c[0] == (x < 10 ? 0 : 255));
    }
}

/* The pixels of `px` that are not black, as a box; empty when all are. */
static CGRect ink_box(SlimPixels *px) {
    CGRect box = CGRectNull;
    for (NSUInteger y = 0; y < px.height; y++) {
        for (NSUInteger x = 0; x < px.width; x++) {
            uint8_t c[4];
            [px rgbaAtX:x y:y into:c];
            /* A curve's edge can leave a level or two in the pixel beyond it. */
            if (c[0] > 8 || c[1] > 8 || c[2] > 8) {
                box = CGRectUnion(box, CGRectMake(x, y, 1, 1));
            }
        }
    }
    return box;
}

/* One symbol alone on black, at 2x. */
static SlimPixels *draw_symbol(const char *name, slim_rect box, float size, int weight, slim_color ink) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_dl_symbol(&dl, 1, box, name, size, weight, ink);
    SlimPixels *px = SlakDrawOffscreen(&dl, 80, 80, 2.0f, kBackground, NULL);
    slim_dl_free(&dl);
    return px;
}

/* A symbol is painted in its ink and no other colour, a sheer ink once, and
 * what is beneath it shows wherever it has no line. */
static void slak_symbol_takes_its_ink(void) {
    static const char *const names[] = {"eye", "xmark", "folder.badge.plus"};
    for (size_t n = 0; n < 3; n++) {
        slim_display_list dl;
        slim_dl_init(&dl);
        slim_quad blue = {.rect = {0, 0, 80, 80}, .fill = slim_rgba(0, 0, 1, 1), .fill_end = slim_rgba(0, 0, 1, 1)};
        slim_dl_quad(&dl, 1, &blue);
        slim_dl_symbol(&dl, 2, (slim_rect){0, 0, 80, 80}, names[n], 40, 400, slim_rgba(1, 0, 0, 0.5f));
        SlimPixels *px = SlakDrawOffscreen(&dl, 80, 80, 2.0f, kBackground, NULL);
        slim_dl_free(&dl);
        SLIM_CHECK(px != nil);
        uint8_t c[4];
        int most = 0;
        for (NSUInteger i = 0; i < px.width * px.height; i++) {
            [px rgbaAtX:i % px.width y:i / px.width into:c];
            SLIM_CHECK_MSG(c[1] == 0 && abs(c[0] + c[2] - 255) <= 2, names[n]);
            most = c[0] > most ? c[0] : most;
        }
        SLIM_CHECK_MSG(abs(most - 128) <= 2, names[n]);
        [px rgbaAtX:0 y:0 into:c];
        SLIM_CHECK_MSG(c[0] == 0 && c[2] == 255, "the ground shows where the symbol is not");
    }
}

/* A symbol larger than its box is cut to it. */
static void slak_symbol_in_its_box(void) {
    SlimPixels *px =
        draw_symbol("folder.badge.plus", (slim_rect){30, 30, 16, 16}, 40, 700, slim_rgba(1, 1, 1, 1));
    SLIM_CHECK(px != nil);
    CGRect ink = ink_box(px);
    SLIM_CHECK_MSG(!CGRectIsNull(ink), "some of it shows");
    SLIM_CHECK_MSG(CGRectContainsRect(CGRectMake(60, 60, 32, 32), ink), "and none outside the box");
}

/* Cut by a box whose edges fall between pixels, a symbol is its ink up to the
 * last one, with none of the system's own black left along the cut. */
static void slak_symbol_is_its_ink_at_a_cut(void) {
    static const float sides[] = {16, 16.1f, 16.3f, 15.7f};
    for (size_t s = 0; s < 4; s++) {
        slim_display_list dl;
        slim_dl_init(&dl);
        slim_quad blue = {.rect = {0, 0, 80, 80}, .fill = slim_rgba(0, 0, 1, 1), .fill_end = slim_rgba(0, 0, 1, 1)};
        slim_dl_quad(&dl, 1, &blue);
        slim_dl_symbol(&dl, 2, (slim_rect){30, 30, sides[s], sides[s]}, "square.fill", 40, 700,
                       slim_rgba(1, 0, 0, 1));
        SlimPixels *px = SlakDrawOffscreen(&dl, 80, 80, 2.0f, kBackground, NULL);
        slim_dl_free(&dl);
        SLIM_CHECK(px != nil);
        uint8_t c[4];
        [px rgbaAtX:70 y:70 into:c];
        SLIM_CHECK_MSG(c[0] == 255 && c[2] == 0, "the symbol fills the box");
        for (NSUInteger i = 0; i < px.width * px.height; i++) {
            [px rgbaAtX:i % px.width y:i / px.width into:c];
            SLIM_CHECK_MSG(c[1] == 0 && abs(c[0] + c[2] - 255) <= 2, "every pixel is the ink over the ground");
        }
    }
}

/* The alignment rectangle's middle is the box's, whatever hangs outside it:
 * the ink stands where AppKit's own drawing of the image puts it from there. */
static void slak_symbol_is_centred(void) {
    static const char *const names[] = {"plus", "folder.badge.plus", "trash", "person.badge.plus"};
    const CGFloat scale = 2;
    for (size_t n = 0; n < 4; n++) {
        NSImage *image = [[NSImage imageWithSystemSymbolName:@(names[n]) accessibilityDescription:nil]
            imageWithSymbolConfiguration:[NSImageSymbolConfiguration configurationWithPointSize:32
                                                                                         weight:NSFontWeightRegular]];
        SLIM_CHECK_MSG(image != nil, names[n]);
        NSUInteger w = (NSUInteger)ceil(image.size.width * scale), h = (NSUInteger)ceil(image.size.height * scale);
        NSMutableData *data = [NSMutableData dataWithLength:w * h * 4];
        CGColorSpaceRef srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
        CGContextRef ctx = CGBitmapContextCreate(data.mutableBytes, w, h, 8, w * 4, srgb,
                                                 (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
        CGColorSpaceRelease(srgb);
        CGContextScaleCTM(ctx, scale, scale);
        NSGraphicsContext *previous = NSGraphicsContext.currentContext;
        NSGraphicsContext.currentContext = [NSGraphicsContext graphicsContextWithCGContext:ctx flipped:NO];
        [image drawInRect:(NSRect){NSZeroPoint, image.size}];
        NSGraphicsContext.currentContext = previous;
        CGContextRelease(ctx);
        /* The image's own ink, from its top left. */
        CGRect own = CGRectNull;
        const uint8_t *bytes = data.bytes;
        for (NSUInteger i = 0; i < w * h; i++) {
            if (bytes[i * 4 + 3] > 8) {
                own = CGRectUnion(own, CGRectMake(i % w, i / w, 1, 1));
            }
        }
        NSRect align = image.alignmentRect;
        CGRect want = CGRectOffset(own, 80 - NSMidX(align) * scale,
                                   80 - (image.size.height - NSMidY(align)) * scale);
        SlimPixels *px = draw_symbol(names[n], (slim_rect){0, 0, 80, 80}, 32, 400, slim_rgba(1, 1, 1, 1));
        SLIM_CHECK(px != nil);
        CGRect got = ink_box(px);
        static char msg[200];
        snprintf(msg, sizeof(msg), "%s: ink %g,%g %gx%g, wanted %g,%g %gx%g", names[n], got.origin.x,
                 got.origin.y, got.size.width, got.size.height, want.origin.x, want.origin.y, want.size.width,
                 want.size.height);
        /* One pixel for the rounding to a whole one. */
        SLIM_CHECK_MSG(fabs(CGRectGetMinX(got) - CGRectGetMinX(want)) <= 1 &&
                           fabs(CGRectGetMinY(got) - CGRectGetMinY(want)) <= 1 &&
                           fabs(CGRectGetMaxX(got) - CGRectGetMaxX(want)) <= 1 &&
                           fabs(CGRectGetMaxY(got) - CGRectGetMaxY(want)) <= 1,
                       msg);
    }
}

/* A symbol in a box off the pixel is the same picture as in one on it. */
static void slak_symbol_starts_on_a_pixel(void) {
    slim_color white = slim_rgba(1, 1, 1, 1);
    SlimPixels *on = draw_symbol("eye", (slim_rect){10, 10, 16, 16}, 13, 400, white);
    SlimPixels *off = draw_symbol("eye", (slim_rect){10.2f, 9.8f, 16, 16}, 13, 400, white);
    SLIM_CHECK(on != nil && off != nil);
    SLIM_CHECK(!CGRectIsNull(ink_box(on)) && [on.data isEqualToData:off.data]);
}

/* A name this system does not have is not known and draws nothing, in either
 * backend. */
static void unknown_symbols_draw_nothing(void) {
    SLIM_CHECK(SlimSymbolKnown("eye") && SlimSymbolKnown("folder.badge.plus"));
    static const char *const names[] = {"no.such.symbol", "", "Eye"};
    id<MTLDevice> device = MTLCreateSystemDefaultDevice();
    SlimRenderer *renderer = device ? [[SlimRenderer alloc] initWithDevice:device error:NULL] : nil;
    SLIM_CHECK(!SlimSymbolKnown(NULL));
    for (size_t n = 0; n < 3; n++) {
        SLIM_CHECK_MSG(!SlimSymbolKnown(names[n]), names[n]);
        slim_display_list dl;
        slim_dl_init(&dl);
        slim_dl_symbol(&dl, 1, (slim_rect){0, 0, 40, 40}, names[n], 30, 400, slim_rgba(1, 1, 1, 1));
        SlimPixels *cg = SlakDrawOffscreen(&dl, 40, 40, 2.0f, kBackground, NULL);
        SlimPixels *gpu = renderer ? SlimDrawOffscreen(renderer, &dl, 40, 40, 2.0f, kBackground, NULL) : nil;
        slim_dl_free(&dl);
        SLIM_CHECK(cg != nil && CGRectIsNull(ink_box(cg)));
        SLIM_CHECK(!renderer || (gpu != nil && CGRectIsNull(ink_box(gpu))));
    }
}

/* Metal shows what slak draws, icon for icon: its cells are the same Core
 * Graphics drawing, so no pixel is more than the blend's rounding away. */
static void metal_shows_the_same(const char *page) {
    id<MTLDevice> device = MTLCreateSystemDefaultDevice();
    if (!device) {
        slim_test_skip("no Metal device");
        return;
    }
    SlimRenderer *renderer = [[SlimRenderer alloc] initWithDevice:device error:NULL];
    SLIM_CHECK(renderer != nil);
    slim_measurer measurer = SlimCoreTextMeasurer();
    const slim_page *p = slim_page_named(page);
    const slim_theme *theme = slim_theme_named("ironclad");
    SLIM_CHECK(p != NULL && theme != NULL);
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_ui ui;
    slim_ui_init(&ui, theme, &measurer);
    p->build(&dl, &ui, p->width, p->height, NULL);
    slim_color ground = slim_token_color(theme, p->background, slim_rgba(0, 0, 0, 1));
    NSUInteger w = (NSUInteger)p->width, h = (NSUInteger)p->height;
    SlimPixels *cg = SlakDrawOffscreen(&dl, w, h, 2.0f, ground, NULL);
    SlimPixels *gpu = SlimDrawOffscreen(renderer, &dl, w, h, 2.0f, ground, NULL);
    slim_dl_free(&dl);
    SLIM_CHECK(cg != nil && gpu != nil && cg.data.length == gpu.data.length);
    const uint8_t *a = cg.data.bytes, *b = gpu.data.bytes;
    int worst = 0;
    NSUInteger inked = 0;
    for (NSUInteger i = 0; i < cg.data.length; i++) {
        int d = abs((int)a[i] - (int)b[i]);
        worst = d > worst ? d : worst;
        inked += a[i] != a[i % 4];
    }
    static char msg[80];
    snprintf(msg, sizeof(msg), "%s: the backends are %d levels apart", page, worst);
    SLIM_CHECK_MSG(worst <= 3, msg);
    SLIM_CHECK_MSG(inked > 10000, "the page has icons on it");
}

static void metal_shows_the_same_icons(void) { metal_shows_the_same("icon"); }

/* So too the symbols, at every size and in every weight. */
static void metal_shows_the_same_symbols(void) { metal_shows_the_same("symbols"); }

const slim_test_case slak_backend_tests[] = {
    {"slak: a quad fills and rounds its corners", slak_quad_fill_and_corners},
    {"slak: a quad draws an inside border over a gradient", slak_quad_border_and_gradient},
    {"slak: a quad's edges snap to device pixels unless unsnapped", slak_quad_edges_snap},
    {"slak: a shadow is half at its edge and falls off", slak_shadow_falls_off},
    {"slak: a shadow stands at its offset and never draws its box", slak_shadow_offset},
    {"slak: a group fades its elements together", slak_group_fades_once},
    {"slak: text draws its glyphs upright on the baseline", slak_text_draws_glyphs},
    {"slak: a clipped line is cut at its box", slak_text_clips},
    {"slak: elements draw in list order", slak_order_is_painters},
    {"slak: every gallery page renders in a dark and a light theme", slak_every_page_renders},
    {"slak: every page agrees with the Metal backend but at edges", slak_agrees_with_metal},
    {"slak: a shape is painted inside its box", slak_shape_in_its_box},
    {"slak: a shape starts on a whole device pixel", slak_shape_starts_on_a_pixel},
    {"slak: a shape with nothing to draw draws nothing", slak_empty_shapes},
    {"slak: a symbol is painted in its one ink", slak_symbol_takes_its_ink},
    {"slak: a symbol is cut to its box", slak_symbol_in_its_box},
    {"slak: a symbol cut between pixels is still all its ink", slak_symbol_is_its_ink_at_a_cut},
    {"slak: a symbol's alignment rectangle is centred in its box", slak_symbol_is_centred},
    {"slak: a symbol starts on a whole device pixel", slak_symbol_starts_on_a_pixel},
    {"a symbol this system does not have draws nothing", unknown_symbols_draw_nothing},
    {"the Metal backend shows the icons slak draws", metal_shows_the_same_icons},
    {"the Metal backend shows the symbols slak draws", metal_shows_the_same_symbols},
    {NULL, NULL},
};
