/*
 * test_shadow.c — the mask a box shadow is drawn with.
 */
#include <stdio.h>
#include <stdlib.h>

#include "slim_shadow.h"
#include "slim_test.h"

/* A menu's shadow, cast by a `w` × `h` panel at 10, 20. */
static slim_shadow menu_shadow(float w, float h) {
    return (slim_shadow){
        .rect = {10, 20, w, h}, .radius = 6, .offset = {0, 4}, .blur = 16, .color = {0, 0, 0, 0.6f}};
}

static void shadow_mask_stands_around_its_box(void) {
    slim_shadow_mask m;
    slim_shadow s = menu_shadow(300, 200);
    SLIM_CHECK(slim_shadow_mask_of(&m, &s, 2));
    /* A 16 px blur is three passes 13 wide, which reach 18 cells. */
    SLIM_CHECK(m.diameter == 13 && m.margin == 19);
    SLIM_CHECK(m.x == 10 - 19 && m.y == 20 + 4 - 19 && m.w == 300 + 38 && m.h == 200 + 38);
    SLIM_CHECK_MSG(m.made_w == m.made_h && m.made_w < 100, "a large box is made small");
    /* Half a point of width is on the device's pixels and not in the shadow. */
    s.rect.w = 300.5f;
    SLIM_CHECK(slim_shadow_mask_of(&m, &s, 2) && m.w == 300 + 38 && m.x == 10 - 19);
    s.spread = 2;
    SLIM_CHECK(slim_shadow_mask_of(&m, &s, 2) && m.w == 304 + 38 && m.x == 10 - 2 - 19 && m.radius == 8);
    s.blur = 0;
    SLIM_CHECK_MSG(!slim_shadow_mask_of(&m, &s, 2), "with no blur there is no mask");
}

static void shadow_mask_falls_off(void) {
    slim_shadow_mask m;
    slim_shadow s = menu_shadow(300, 200);
    SLIM_CHECK(slim_shadow_mask_of(&m, &s, 2));
    uint8_t *cells = slim_shadow_mask_cells(&m);
    SLIM_CHECK(cells != NULL);
    const int middle = m.made_h / 2;
    const uint8_t *row = cells + middle * m.made_w;
    const bool clear = row[0] == 0, full = row[m.made_w / 2] >= 253;
    /* The box's edge falls between these two cells. */
    const int across = row[m.margin - 1] + row[m.margin];
    bool falls = true, even = true;
    for (int i = 0; i < m.made_w; i++) {
        falls = falls && (i == 0 || i > m.made_w / 2 || row[i] >= row[i - 1]);
        even = even && row[i] == row[m.made_w - 1 - i];
    }
    free(cells);
    SLIM_CHECK_MSG(clear && full, "clear at the mask's edge and full in the box's middle");
    SLIM_CHECK_MSG(across > 245 && across < 260, "half way at the box's edge");
    SLIM_CHECK_MSG(falls && even, "it falls off steadily, alike on both sides");
}

/* The cells made for a large box, with their middle repeated, are the cells
 * the whole box would have had made: for an odd blur, an even one, a sharp
 * corner, and a box too small to shorten. */
static void shadow_mask_repeats_its_middle(void) {
    const struct {
        float w, h, radius, blur;
    } boxes[] = {{160, 140, 6, 16}, {160, 40, 6, 16}, {90, 120, 0, 10}, {30, 20, 8, 14}, {120, 121, 12, 3}};
    for (size_t b = 0; b < sizeof(boxes) / sizeof(boxes[0]); b++) {
        slim_shadow s = menu_shadow(boxes[b].w, boxes[b].h);
        s.radius = boxes[b].radius;
        s.blur = boxes[b].blur;
        slim_shadow_mask m;
        SLIM_CHECK(slim_shadow_mask_of(&m, &s, 2));
        slim_shadow_mask all = m;
        all.made_w = all.w;
        all.made_h = all.h;
        uint8_t *cells = slim_shadow_mask_cells(&m), *whole = slim_shadow_mask_cells(&all);
        int wrong = 0;
        for (int y = 0; y < m.h; y++) {
            for (int x = 0; x < m.w; x++) {
                const int at = slim_shadow_cell(y, m.h, m.made_h) * m.made_w + slim_shadow_cell(x, m.w, m.made_w);
                wrong += cells[at] != whole[y * m.w + x];
            }
        }
        free(cells);
        free(whole);
        char msg[96];
        snprintf(msg, sizeof(msg), "box %zu: %d cells differ from the whole mask's", b, wrong);
        SLIM_CHECK_MSG(wrong == 0, msg);
    }
}

const slim_test_case slim_shadow_tests[] = {
    {"shadow: the mask stands around its box, cut to whole points", shadow_mask_stands_around_its_box},
    {"shadow: the mask falls off from the box's edge", shadow_mask_falls_off},
    {"shadow: a large box's mask is a small one with its middle repeated", shadow_mask_repeats_its_middle},
    {NULL, NULL},
};
