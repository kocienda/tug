/*
 * test_display_list.c — the display list and its ids, with no device.
 */
#include <string.h>

#include "slim.h"
#include "slim_test.h"

static void ids_are_stable(void) {
    slim_id root = slim_id_root();
    SLIM_CHECK(slim_id_child(root, "button") == slim_id_child(root, "button"));
    SLIM_CHECK(slim_id_index(root, 3) == slim_id_index(root, 3));
    /* A fixed value: the derivation is part of the contract, so a change to
     * it shows here rather than as ids that silently moved. The value is
     * 64-bit FNV-1a over the bytes "/a". */
    SLIM_CHECK(slim_id_child(root, "a") == 0x07d66707b49cd92dULL);
}

static void ids_are_distinct(void) {
    slim_id root = slim_id_root();
    slim_id a = slim_id_child(root, "a");
    SLIM_CHECK(a != slim_id_child(root, "b"));
    SLIM_CHECK(slim_id_child(a, "b") != slim_id_child(root, "ab"));
    SLIM_CHECK(slim_id_child(slim_id_child(root, "x"), "y") !=
               slim_id_child(slim_id_child(root, "y"), "x"));
    SLIM_CHECK(slim_id_index(a, 0) != slim_id_index(a, 1));
    SLIM_CHECK(slim_id_index(a, 0) != slim_id_child(a, ""));
}

static void elements_read_back(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_id root = slim_id_root();
    slim_quad q = {.rect = {1, 2, 3, 4}, .radii = {5, 6, 7, 8}, .border_width = 1};
    slim_shadow s = {.rect = {10, 20, 30, 40}, .radius = 4, .blur = 8};
    SLIM_CHECK(slim_dl_quad(&dl, slim_id_child(root, "q"), &q));
    SLIM_CHECK(slim_dl_shadow(&dl, slim_id_child(root, "s"), &s));
    SLIM_CHECK(slim_dl_text(&dl, slim_id_child(root, "t"), (slim_point){7, 9}, "IBM Plex Sans", 13,
                            600, slim_rgba(1, 0, 0, 1), "héllo"));
    SLIM_CHECK(dl.count == 3);
    SLIM_CHECK(dl.elements[0].kind == SLIM_EL_QUAD);
    SLIM_CHECK(dl.elements[0].quad.radii.bl == 8);
    SLIM_CHECK(dl.elements[1].kind == SLIM_EL_SHADOW);
    SLIM_CHECK(dl.elements[1].shadow.blur == 8);
    const slim_element *t = slim_dl_find(&dl, slim_id_child(root, "t"));
    SLIM_CHECK(t && t->kind == SLIM_EL_TEXT);
    SLIM_CHECK(strcmp(slim_dl_string(&dl, t->text.family), "IBM Plex Sans") == 0);
    SLIM_CHECK(strcmp(slim_dl_string(&dl, t->text.text), "héllo") == 0);
    SLIM_CHECK(t->text.weight == 600 && t->text.origin.y == 9);
    SLIM_CHECK(slim_dl_find(&dl, slim_id_child(root, "missing")) == NULL);
    slim_dl_free(&dl);
}

static void reset_keeps_storage(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_quad q = {0};
    for (uint32_t i = 0; i < 100; i++) {
        slim_dl_quad(&dl, slim_id_index(slim_id_root(), i), &q);
    }
    size_t capacity = dl.capacity;
    slim_dl_reset(&dl);
    SLIM_CHECK(dl.count == 0 && dl.strings_len == 0);
    SLIM_CHECK(dl.capacity == capacity);
    slim_dl_free(&dl);
}

static void grows_and_keeps_order(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    char text[32];
    for (uint32_t i = 0; i < 5000; i++) {
        memset(text, 'a' + (int)(i % 26), sizeof(text) - 1);
        text[sizeof(text) - 1] = 0;
        SLIM_CHECK(slim_dl_text(&dl, slim_id_index(slim_id_root(), i), (slim_point){0, 0}, "f",
                                12, 400, slim_rgba(0, 0, 0, 1), text));
    }
    SLIM_CHECK(dl.count == 5000);
    for (uint32_t i = 0; i < 5000; i++) {
        SLIM_CHECK(dl.elements[i].id == slim_id_index(slim_id_root(), i));
        SLIM_CHECK(slim_dl_string(&dl, dl.elements[i].text.text)[0] == 'a' + (int)(i % 26));
    }
    slim_dl_free(&dl);
}

static void duplicates_are_found(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_quad q = {0};
    slim_id a = slim_id_child(slim_id_root(), "a");
    slim_id b = slim_id_child(slim_id_root(), "b");
    slim_dl_quad(&dl, a, &q);
    slim_dl_quad(&dl, b, &q);
    SLIM_CHECK(!slim_dl_has_duplicate(&dl, NULL));
    slim_dl_quad(&dl, b, &q);
    slim_id dup = 0;
    SLIM_CHECK(slim_dl_has_duplicate(&dl, &dup));
    SLIM_CHECK(dup == b);
    slim_dl_free(&dl);
}

static void bad_offsets_read_empty(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    SLIM_CHECK(strcmp(slim_dl_string(&dl, 0), "") == 0);
    slim_dl_text(&dl, 1, (slim_point){0, 0}, NULL, 12, 400, slim_rgba(0, 0, 0, 1), "x");
    SLIM_CHECK(strcmp(slim_dl_string(&dl, dl.elements[0].text.family), "") == 0);
    SLIM_CHECK(strcmp(slim_dl_string(&dl, 100000), "") == 0);
    slim_dl_free(&dl);
}

/* Two lists built the same way are equal; any one field moved, an element
 * missing or a label changed is not. */
static void equal_compares_fields(void) {
    slim_display_list a, c;
    slim_dl_init(&a);
    slim_dl_init(&c);
    slim_quad q = {.rect = {1, 2, 3, 4}, .fill = {1, 0, 0, 1}, .fill_end = {1, 0, 0, 1}};
    slim_dl_quad(&a, 7, &q);
    slim_dl_text(&a, 8, (slim_point){1, 9}, "system", 12, 400, slim_rgba(1, 1, 1, 1), "Save");
    slim_dl_quad(&c, 7, &q);
    slim_dl_text(&c, 8, (slim_point){1, 9}, "system", 12, 400, slim_rgba(1, 1, 1, 1), "Save");
    SLIM_CHECK_MSG(slim_dl_equal(&a, &c), "the same build is equal");

    slim_dl_reset(&c);
    slim_dl_quad(&c, 7, &q);
    slim_dl_text(&c, 8, (slim_point){1, 9}, "system", 12, 400, slim_rgba(1, 1, 1, 1), "Load");
    SLIM_CHECK_MSG(!slim_dl_equal(&a, &c), "a changed label is a change");

    slim_dl_reset(&c);
    slim_quad moved = q;
    moved.rect.x += 0.5f;
    slim_dl_quad(&c, 7, &moved);
    slim_dl_text(&c, 8, (slim_point){1, 9}, "system", 12, 400, slim_rgba(1, 1, 1, 1), "Save");
    SLIM_CHECK_MSG(!slim_dl_equal(&a, &c), "a moved box is a change");

    slim_dl_reset(&c);
    slim_dl_quad(&c, 7, &q);
    SLIM_CHECK_MSG(!slim_dl_equal(&a, &c), "a missing element is a change");
    slim_dl_free(&a);
    slim_dl_free(&c);
}

/* A tick with a dot in it: a part that takes the element's paint, and one
 * with a fill and a stroke width of its own. Built on the stack, as a
 * component's own shape is. */
static bool push_tick(slim_display_list *dl, slim_id id, float end, slim_paint dot, float width,
                      slim_color ink) {
    uint8_t tick_ops[] = {SLIM_PATH_MOVE, SLIM_PATH_LINE, SLIM_PATH_LINE};
    float tick[] = {4, 12, 9, 17, end, 6};
    uint8_t dot_ops[] = {SLIM_PATH_MOVE, SLIM_PATH_CUBIC, SLIM_PATH_QUAD, SLIM_PATH_CLOSE};
    float dots[] = {1, 1, 2, 1, 3, 2, 3, 3, 1, 3, 1, 1};
    slim_shape_part parts[] = {
        {.ops = tick_ops, .op_count = 3, .coords = tick},
        {.ops = dot_ops, .op_count = 4, .coords = dots, .paint = dot, .stroke_width = 1.7f},
    };
    slim_shape shape = {24, 24, parts, 2};
    return slim_dl_shape(dl, id, (slim_rect){10, 20, 16, 16}, &shape, SLIM_PAINT_INHERIT, width,
                         ink);
}

static void shapes_read_back(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    /* Enough to grow every store, so an early shape is read after it moved. */
    for (uint32_t i = 0; i < 200; i++) {
        SLIM_CHECK(push_tick(&dl, slim_id_index(1, i), (float)i, SLIM_PAINT_BOTH, 2,
                             slim_rgba(1.5f, -1, 0.5f, 1)));
    }
    const slim_element *el = slim_dl_find(&dl, slim_id_index(1, 3));
    SLIM_CHECK(el && el->kind == SLIM_EL_VECTOR && !el->vector.is_symbol);
    const slim_vector *v = &el->vector;
    SLIM_CHECK(v->rect.y == 20 && v->shape.grid_w == 24 && v->shape.part_count == 2);
    SLIM_CHECK_MSG(v->ink.r == 1 && v->ink.g == 0 && v->ink.b == 0.5f, "its ink is in gamut");
    slim_shape_part tick = slim_dl_shape_part(&dl, v, 0), dot = slim_dl_shape_part(&dl, v, 1);
    SLIM_CHECK(tick.op_count == 3 && tick.ops[0] == SLIM_PATH_MOVE && tick.coords[4] == 3);
    SLIM_CHECK_MSG(tick.paint == SLIM_PAINT_STROKE && tick.stroke_width == 2,
                   "a part with no paint of its own is stroked at the element's width");
    SLIM_CHECK(dot.op_count == 4 && dot.ops[3] == SLIM_PATH_CLOSE && dot.coords[11] == 1);
    SLIM_CHECK_MSG(dot.paint == SLIM_PAINT_BOTH && dot.stroke_width == 1.7f,
                   "a part's own paint and width win");
    SLIM_CHECK(slim_dl_shape_part(&dl, v, 2).op_count == 0);
    slim_dl_reset(&dl);
    SLIM_CHECK(dl.parts_len == 0 && dl.ops_len == 0 && dl.coords_len == 0);
    slim_dl_free(&dl);
}

static void symbols_read_back(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    SLIM_CHECK(slim_dl_symbol(&dl, 5, (slim_rect){1, 2, 16, 16}, "folder.badge.plus", 13, 600,
                              slim_rgba(2, 0, 0, 1)));
    const slim_element *el = slim_dl_find(&dl, 5);
    SLIM_CHECK(el && el->kind == SLIM_EL_VECTOR && el->vector.is_symbol);
    SLIM_CHECK(strcmp(slim_dl_string(&dl, el->vector.symbol.name), "folder.badge.plus") == 0);
    SLIM_CHECK(el->vector.symbol.size == 13 && el->vector.symbol.weight == 600);
    SLIM_CHECK(el->vector.ink.r == 1);
    SLIM_CHECK_MSG(slim_dl_shape_part(&dl, &el->vector, 0).op_count == 0, "a symbol has no parts");
    slim_dl_free(&dl);
}

/* Vectors are compared by what they draw: not by where a list keeps their
 * parts, and any one thing about them moved is a change. */
static void equal_compares_vectors(void) {
    slim_color ink = slim_rgba(0, 0, 0, 1);
    slim_display_list a, b;
    slim_dl_init(&a);
    slim_dl_init(&b);
    push_tick(&a, 7, 20, SLIM_PAINT_FILL, 2, ink);
    push_tick(&b, 7, 20, SLIM_PAINT_FILL, 2, ink);
    SLIM_CHECK_MSG(slim_dl_equal(&a, &b), "the same shape is equal");

    /* The same shape stored behind another one. */
    slim_display_list two;
    slim_dl_init(&two);
    push_tick(&two, 6, 9, SLIM_PAINT_STROKE, 1, ink);
    push_tick(&two, 7, 20, SLIM_PAINT_FILL, 2, ink);
    two.elements[0] = two.elements[1];
    two.count = 1;
    SLIM_CHECK_MSG(slim_dl_equal(&a, &two), "where the parts are kept is not a change");
    slim_dl_free(&two);

    slim_dl_reset(&b);
    push_tick(&b, 7, 20.5f, SLIM_PAINT_FILL, 2, ink);
    SLIM_CHECK_MSG(!slim_dl_equal(&a, &b), "a moved point is a change");
    slim_dl_reset(&b);
    push_tick(&b, 7, 20, SLIM_PAINT_BOTH, 2, ink);
    SLIM_CHECK_MSG(!slim_dl_equal(&a, &b), "a part's paint is a change");
    slim_dl_reset(&b);
    push_tick(&b, 7, 20, SLIM_PAINT_FILL, 1.5f, ink);
    SLIM_CHECK_MSG(!slim_dl_equal(&a, &b), "a stroke width is a change");
    slim_dl_reset(&b);
    push_tick(&b, 7, 20, SLIM_PAINT_FILL, 2, slim_rgba(0, 0, 0, 0.5f));
    SLIM_CHECK_MSG(!slim_dl_equal(&a, &b), "an ink is a change");

    slim_rect box = {0, 0, 16, 16};
    slim_dl_reset(&a);
    slim_dl_symbol(&a, 7, box, "eye", 13, 400, ink);
    SLIM_CHECK_MSG(!slim_dl_equal(&a, &b), "a symbol is not a shape");
    slim_dl_reset(&b);
    slim_dl_symbol(&b, 7, box, "eye", 13, 400, ink);
    SLIM_CHECK_MSG(slim_dl_equal(&a, &b), "the same symbol is equal");
    slim_dl_reset(&b);
    slim_dl_symbol(&b, 7, box, "xmark", 13, 400, ink);
    SLIM_CHECK_MSG(!slim_dl_equal(&a, &b), "another symbol is a change");
    slim_dl_reset(&b);
    slim_dl_symbol(&b, 7, box, "eye", 13, 700, ink);
    SLIM_CHECK_MSG(!slim_dl_equal(&a, &b), "a symbol's weight is a change");
    slim_dl_free(&a);
    slim_dl_free(&b);
}

/* A vector's id is a drawn thing's, so a repeat is found, and the pointer
 * goes through it to the box behind. */
static void vectors_have_ids_and_no_pointer(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_quad box = {.rect = {0, 0, 40, 40}};
    slim_dl_quad(&dl, 1, &box);
    push_tick(&dl, 2, 20, SLIM_PAINT_FILL, 2, slim_rgba(0, 0, 0, 1));
    slim_dl_symbol(&dl, 3, box.rect, "eye", 13, 400, slim_rgba(0, 0, 0, 1));
    SLIM_CHECK_MSG(slim_dl_hit(&dl, (slim_point){18, 28}) == 1, "the box behind is hit");
    SLIM_CHECK(!slim_dl_has_duplicate(&dl, NULL));
    slim_dl_symbol(&dl, 2, box.rect, "eye", 13, 400, slim_rgba(0, 0, 0, 1));
    slim_id dup = 0;
    SLIM_CHECK(slim_dl_has_duplicate(&dl, &dup) && dup == 2);
    slim_dl_free(&dl);
}

/* The topmost quad under a point is hit, a rounded corner's outside is not,
 * and text and shadows never are. */
static void hit_finds_topmost_quad(void) {
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_quad under = {.rect = {0, 0, 100, 40}};
    slim_quad over = {.rect = {50, 0, 50, 40}, .radii = {10, 10, 10, 10}};
    slim_shadow shadow = {.rect = {0, 0, 200, 200}, .blur = 8, .color = {0, 0, 0, 1}};
    slim_dl_quad(&dl, 1, &under);
    slim_dl_quad(&dl, 2, &over);
    slim_dl_shadow(&dl, 3, &shadow);
    slim_dl_text(&dl, 4, (slim_point){10, 20}, "system", 12, 400, slim_rgba(1, 1, 1, 1), "label");
    SLIM_CHECK_MSG(slim_dl_hit(&dl, (slim_point){20, 20}) == 1, "the box beneath is hit");
    SLIM_CHECK_MSG(slim_dl_hit(&dl, (slim_point){75, 20}) == 2, "the box on top wins");
    SLIM_CHECK_MSG(slim_dl_hit(&dl, (slim_point){51, 1}) == 1,
                   "outside the top box's rounded corner falls through");
    SLIM_CHECK_MSG(slim_dl_hit(&dl, (slim_point){55, 5}) == 2, "inside the curve is the top box");
    SLIM_CHECK_MSG(slim_dl_hit(&dl, (slim_point){150, 100}) == 0,
                   "a shadow alone takes no pointer");
    SLIM_CHECK_MSG(slim_dl_hit(&dl, (slim_point){100, 20}) == 0, "a box's far edge is outside it");
    slim_dl_free(&dl);
}

static slim_text_metrics ten_wide(void *ctx, const char *family, float size, int weight,
                                  float tracking, const char *utf8) {
    (void)ctx, (void)family, (void)size, (void)weight, (void)tracking;
    return (slim_text_metrics){.width = 10 * (float)strlen(utf8)};
}

static void cut_text_is_found(void) {
    static const slim_measurer ten = {.measure = ten_wide};
    const slim_color ink = slim_rgba(1, 1, 1, 1);
    slim_display_list dl;
    slim_dl_init(&dl);
    slim_dl_text(&dl, 1, (slim_point){0, 10}, "system", 12, 400, ink, "never cut, having no box");
    slim_dl_text_clipped(&dl, 2, (slim_point){0, 10}, "system", 12, 400, 0, ink, "fits",
                         (slim_rect){0, 0, 39.5f, 20});
    SLIM_CHECK_MSG(!slim_dl_cuts_text(&dl, &ten, NULL), "half a point over is not cut");
    slim_dl_text_clipped(&dl, 3, (slim_point){100, 10}, "system", 12, 400, 0, ink, "longer",
                         (slim_rect){100, 0, 40, 20});
    SLIM_CHECK(slim_dl_cuts_text(&dl, &ten, NULL));
    SLIM_CHECK(slim_dl_cuts_text(&dl, &ten, &(slim_rect){100, 0, 40, 20}));
    SLIM_CHECK_MSG(!slim_dl_cuts_text(&dl, &ten, &(slim_rect){0, 0, 100, 20}), "it is not in this box");
    slim_dl_reset(&dl);
    slim_dl_text_clipped(&dl, 4, (slim_point){-5, 10}, "system", 12, 400, 0, ink, "left",
                         (slim_rect){0, 0, 40, 20});
    SLIM_CHECK_MSG(slim_dl_cuts_text(&dl, &ten, NULL), "its start is out of the box");
    slim_dl_free(&dl);
}

const slim_test_case slim_display_list_tests[] = {
    {"ids are stable across calls", ids_are_stable},
    {"ids differ by name, nesting and index", ids_are_distinct},
    {"elements and their strings read back", elements_read_back},
    {"reset empties the list and keeps its storage", reset_keeps_storage},
    {"the list grows and keeps its order", grows_and_keeps_order},
    {"a repeated id is found", duplicates_are_found},
    {"a missing string reads as empty", bad_offsets_read_empty},
    {"two lists are equal by their fields and strings", equal_compares_fields},
    {"a point hits the topmost quad under it", hit_finds_topmost_quad},
    {"text its box cuts off is found, in all of a list or a part of it", cut_text_is_found},
    {"a shape's parts read back with the paint they are drawn with", shapes_read_back},
    {"a symbol reads back by its name, size and weight", symbols_read_back},
    {"two vectors are equal by what they draw", equal_compares_vectors},
    {"a vector's id counts and the pointer goes through it", vectors_have_ids_and_no_pointer},
    {NULL, NULL},
};
