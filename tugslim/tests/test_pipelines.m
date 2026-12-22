/*
 * test_pipelines.m — the three pipelines, drawn offscreen and read back.
 *
 * No window: each case builds a list, draws it to a texture and reads named
 * pixels. Every case skips on a machine with no Metal device.
 */
#import <Metal/Metal.h>

#import "SlimFonts.h"
#import "SlimOffscreen.h"
#import "SlimRenderer.h"
#import "SlakBackend.h"

#include <stdio.h>
#include <stdlib.h>

#include "pages.h"
#include "slim_components.h"
#include "slim_test.h"

static SlimRenderer *shared_renderer(void) {
    static SlimRenderer *renderer;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
      id<MTLDevice> device = MTLCreateSystemDefaultDevice();
      if (device) {
          renderer = [[SlimRenderer alloc] initWithDevice:device error:NULL];
      }
    });
    return renderer;
}

static const slim_color kBackground = {0, 0, 0, 1};

/* Draws `list` at 1x over black and returns the pixels. */
static SlimPixels *draw(slim_display_list *list, NSUInteger w, NSUInteger h) {
    return SlimDrawOffscreen(shared_renderer(), list, w, h, 1.0f, kBackground, NULL);
}

static bool near(uint8_t got, int want, int tolerance) { return abs((int)got - want) <= tolerance; }

static void shaders_compile_clean(void) {
    id<MTLDevice> device = MTLCreateSystemDefaultDevice();
    if (!device) {
        slim_test_skip("no Metal device");
        return;
    }
    MTLCompileOptions *options = [MTLCompileOptions new];
    options.languageVersion = MTLLanguageVersion3_1;
    NSError *error = nil;
    id<MTLLibrary> library = [device newLibraryWithSource:SlimShaderSource()
                                                  options:options
                                                    error:&error];
    SLIM_CHECK_MSG(library != nil, error.localizedDescription.UTF8String);
    /* A library that compiles with warnings still reports them here; slim's
     * shaders are held to the same rule as its C. */
    SLIM_CHECK_MSG(error == nil, error.localizedDescription.UTF8String);
}

static void quad_fill_and_corners(void) {
    if (!shared_renderer()) {
        slim_test_skip("no Metal device");
        return;
    }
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

static void quad_border_and_gradient(void) {
    if (!shared_renderer()) {
        slim_test_skip("no Metal device");
        return;
    }
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_quad q = {
        .rect = {0, 0, 40, 100},
        .fill = slim_rgba(0, 0, 1, 1),
        .fill_end = slim_rgba(0, 1, 0, 1),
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

static void shadow_falls_off(void) {
    if (!shared_renderer()) {
        slim_test_skip("no Metal device");
        return;
    }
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
    SLIM_CHECK_MSG(inside[0] > 240, "the shadow is full under the box");
    SLIM_CHECK_MSG(near(edge[0], 128, 20), "the shadow is half at the box's edge");
    SLIM_CHECK_MSG(near_out[0] > 10 && near_out[0] < edge[0], "the shadow falls off outside");
    SLIM_CHECK_MSG(far_out[0] == 0, "the shadow is gone three sigma out");
}

static void text_draws_glyphs(void) {
    if (!shared_renderer()) {
        slim_test_skip("no Metal device");
        return;
    }
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_dl_text(&dl, 1, (slim_point){4, 24}, "system", 18, 700, slim_rgba(0, 1, 0, 1),
                 "Hamburgefonts");
    SlimPixels *px = SlimDrawOffscreen(shared_renderer(), &dl, 160, 32, 2.0f, kBackground, NULL);
    slim_dl_free(&dl);
    SLIM_CHECK(px != nil);
    NSUInteger inked = 0, solid = 0, stray = 0;
    for (NSUInteger y = 0; y < px.height; y++) {
        for (NSUInteger x = 0; x < px.width; x++) {
            uint8_t c[4];
            [px rgbaAtX:x y:y into:c];
            if (c[1] > 0) inked++;
            if (c[1] > 240) solid++;
            if (c[0] || c[2]) stray++;
        }
    }
    SLIM_CHECK_MSG(inked > 500, "the line inks a few hundred pixels");
    SLIM_CHECK_MSG(solid > 100, "stems are drawn at full coverage");
    SLIM_CHECK_MSG(stray == 0, "text is drawn in its own colour only");
    /* The baseline is at 24pt, 48px: nothing but descenders below 56px. */
    NSUInteger below = 0;
    for (NSUInteger y = 58; y < px.height; y++) {
        for (NSUInteger x = 0; x < px.width; x++) {
            uint8_t c[4];
            [px rgbaAtX:x y:y into:c];
            if (c[1] > 0) below++;
        }
    }
    SLIM_CHECK_MSG(below == 0, "the line sits on its baseline");
}

static void order_is_painters(void) {
    if (!shared_renderer()) {
        slim_test_skip("no Metal device");
        return;
    }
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

/* Every gallery page, drawn offscreen through Core Text with the deck's own
 * faces, in a dark and a light theme: each draws, measures nothing missing,
 * and a filled button's face reads back as the token it was painted with. */
static void every_page_renders_offscreen(void) {
    if (!shared_renderer()) {
        slim_test_skip("no Metal device");
        return;
    }
    NSURL *fonts = SlimDeckFontDirectory();
    SLIM_CHECK_MSG(fonts != nil, "the deck's fonts are beside the build");
    SlimRegisterFontsInDirectory(fonts);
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
            SlimPixels *px = SlimDrawOffscreen(shared_renderer(), &dl, (NSUInteger)p->width,
                                               (NSUInteger)p->height, 2.0f, ground, NULL);
            char msg[160];
            snprintf(msg, sizeof(msg), "%s in %s draws with every token", p->name, themes[t]);
            SLIM_CHECK_MSG(px != nil && ui.missing == 0, msg);
            if (strcmp(p->name, "push-button") == 0) {
                slim_id id = slim_id_child(
                    slim_id_child(slim_id_child(slim_id_root(), "push-button"), "filled"), "rest");
                const slim_element *face = slim_dl_find(&dl, id);
                SLIM_CHECK(face != NULL);
                uint8_t c[4];
                /* Inside the border, left of the label, halfway down. */
                [px rgbaAtX:(NSUInteger)((face->quad.rect.x + 4) * 2)
                          y:(NSUInteger)((face->quad.rect.y + face->quad.rect.h / 2) * 2)
                       into:c];
                slim_color want = face->quad.fill;
                snprintf(msg, sizeof(msg), "filled face in %s is its token: got %d,%d,%d", themes[t],
                         c[0], c[1], c[2]);
                SLIM_CHECK_MSG(near(c[0], (int)lroundf(want.r * 255), 1) &&
                                   near(c[1], (int)lroundf(want.g * 255), 1) &&
                                   near(c[2], (int)lroundf(want.b * 255), 1),
                               msg);
            }
            slim_dl_free(&dl);
        }
    }
}

/* A group is drawn whole and then faded once, as CSS `opacity` is, and the
 * fade rounds as Core Graphics ends a transparency layer: grey 200 at 0.65
 * over grey 64 is 152, and grey 100 drawn over it inside the group is 87.
 * Faded one element at a time, the inner quad would show the outer through
 * it and read near 118. */
static void group_fades_once(void) {
    if (!shared_renderer()) {
        slim_test_skip("no Metal device");
        return;
    }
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
    SlimPixels *px = SlimDrawOffscreen(shared_renderer(), &dl, 40, 20, 1.0f, ground, NULL);
    slim_dl_free(&dl);
    SLIM_CHECK(px != nil);
    uint8_t c[4];
    [px rgbaAtX:10 y:10 into:c];
    SLIM_CHECK_MSG(c[0] == 152 && c[1] == 152 && c[2] == 152, "the outer quad fades once");
    [px rgbaAtX:30 y:10 into:c];
    SLIM_CHECK_MSG(c[0] == 87 && c[1] == 87 && c[2] == 87, "the inner quad hides the outer");
}

/* The glyph atlas is one texture whose cells are never freed. A renderer that
 * has filled it still draws a line as a new renderer does:
 * a full atlas is started over, not drawn without the glyphs that miss it. */
static void full_atlas_starts_over(void) {
    id<MTLDevice> device = MTLCreateSystemDefaultDevice();
    if (!device) {
        slim_test_skip("no Metal device");
        return;
    }
    SlimRenderer *used = [[SlimRenderer alloc] initWithDevice:device error:NULL];
    SLIM_CHECK(used != nil);
    slim_display_list dl;
    slim_dl_init(&dl);
    /* Six glyphs near 100 px square, in a colour of its own each time: about
     * 45,000 texels a line of the atlas's four million, so it fills near the
     * ninetieth line. */
    for (int i = 0; i < 200; i++) {
        slim_dl_reset(&dl);
        slim_color ink = slim_rgba((float)(i + 50) / 255.0f, 1, 1, 1);
        slim_dl_text(&dl, 1, (slim_point){10, 110}, "system", 100, 400, ink, "MWQGOD");
        SlimPixels *got = SlimDrawOffscreen(used, &dl, 600, 140, 1.0f, kBackground, NULL);
        SLIM_CHECK(got != nil);
        if (i % 10 != 9) {
            continue;
        }
        SlimRenderer *fresh = [[SlimRenderer alloc] initWithDevice:device error:NULL];
        SlimPixels *want = SlimDrawOffscreen(fresh, &dl, 600, 140, 1.0f, kBackground, NULL);
        SLIM_CHECK(want != nil);
        static char msg[96];
        snprintf(msg, sizeof(msg), "line %d draws as a new renderer draws it", i + 1);
        SLIM_CHECK_MSG([got.data isEqualToData:want.data], msg);
    }
    slim_dl_free(&dl);
}

/* The canvas is plain quads, so a renderer that has drawn only canvases has
 * made no glyph atlas; the first label it draws makes one. */
static void canvas_makes_no_atlas(void) {
    id<MTLDevice> device = MTLCreateSystemDefaultDevice();
    if (!device) {
        slim_test_skip("no Metal device");
        return;
    }
    SlimRenderer *renderer = [[SlimRenderer alloc] initWithDevice:device error:NULL];
    SLIM_CHECK(renderer != nil);
    SLIM_CHECK(!renderer.madeAtlas);
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_color canvas = slim_rgba(0.2f, 0.2f, 0.2f, 1), grid = slim_rgba(0.6f, 0.6f, 0.6f, 1);
    slim_canvas c = {60, 60, 1, canvas, grid};
    SLIM_CHECK(slim_canvas_draw(&dl, slim_id_root(), &c));
    SlimPixels *px = SlimDrawOffscreen(renderer, &dl, 60, 60, 2.0f, canvas, NULL);
    SLIM_CHECK(px != nil);
    SLIM_CHECK_MSG(!renderer.madeAtlas, "a canvas made the atlas");
    uint8_t at[4];
    /* At 2x the column at 24 pt covers device pixels 48 and 49. */
    [px rgbaAtX:48 y:10 into:at];
    SLIM_CHECK_MSG(near(at[0], 153, 1) && at[3] == 255, "the column is the grid colour");
    [px rgbaAtX:50 y:10 into:at];
    SLIM_CHECK_MSG(near(at[0], 51, 1), "past the column is the canvas");

    slim_dl_reset(&dl);
    slim_dl_text(&dl, slim_id_root(), (slim_point){4, 20}, "system", 13, 400, grid, "label");
    px = SlimDrawOffscreen(renderer, &dl, 60, 30, 2.0f, canvas, NULL);
    slim_dl_free(&dl);
    SLIM_CHECK(px != nil);
    SLIM_CHECK_MSG(renderer.madeAtlas, "a label made no atlas");
}

/* Core Graphics puts a glyph on a quarter point, taking it back to the step
 * before unless it is within a thousandth of a device pixel of the next. Slak
 * is Core Graphics' own answer, and Metal's has to be the same. */
static void text_steps_with_core_graphics(void) {
    SlimRenderer *renderer = shared_renderer();
    if (!renderer) {
        slim_test_skip("no Metal device");
        return;
    }
    static const float at[] = {20.25f, 20.25f - 0.0002f, 20.25f - 0.002f};
    static const bool on_the_step[] = {true, true, false};
    SlimPixels *metal[3], *slak[3];
    for (int i = 0; i < 3; i++) {
        slim_display_list dl;
        slim_dl_init(&dl);
        slim_dl_text(&dl, 1, (slim_point){at[i], 20}, "IBM Plex Sans", 12, 500,
                     slim_rgba(1, 1, 1, 1), "t");
        metal[i] = SlimDrawOffscreen(renderer, &dl, 40, 30, 2.0f, kBackground, NULL);
        slak[i] = SlakDrawOffscreen(&dl, 40, 30, 2.0f, kBackground, NULL);
        slim_dl_free(&dl);
        SLIM_CHECK(metal[i] != nil && slak[i] != nil);
        SLIM_CHECK_MSG([slak[i].data isEqualToData:slak[0].data] == on_the_step[i],
                       "Core Graphics steps where it was measured to");
        SLIM_CHECK_MSG([metal[i].data isEqualToData:metal[0].data] == on_the_step[i],
                       "Metal steps where Core Graphics does");
    }
}

const slim_test_case slim_pipeline_tests[] = {
    {"the shaders compile with no warnings", shaders_compile_clean},
    {"a quad fills and rounds its corners", quad_fill_and_corners},
    {"a quad draws an inside border over a gradient", quad_border_and_gradient},
    {"a shadow is half at its edge and falls off", shadow_falls_off},
    {"a group fades its elements together", group_fades_once},
    {"a full glyph atlas is started over, and every glyph still draws", full_atlas_starts_over},
    {"text draws its glyphs on the baseline", text_draws_glyphs},
    {"a glyph a hair short of a step is put on it, as Core Graphics does", text_steps_with_core_graphics},
    {"elements draw in list order", order_is_painters},
    {"a canvas draws with no glyph atlas; a label makes one", canvas_makes_no_atlas},
    {"every gallery page renders offscreen in a dark and a light theme", every_page_renders_offscreen},
    {NULL, NULL},
};
