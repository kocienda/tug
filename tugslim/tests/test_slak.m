/*
 * test_slak.m — the Core Graphics backend, drawn offscreen and read back.
 *
 * The same small lists the Metal pipeline tests draw, played into a bitmap
 * with no GPU, then every gallery page in a dark and a light theme, and the
 * two backends set side by side over every page.
 */
#import <Metal/Metal.h>

#import "SlakBackend.h"
#import "SlimFonts.h"
#import "SlimOffscreen.h"
#import "SlimRenderer.h"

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
    {NULL, NULL},
};
