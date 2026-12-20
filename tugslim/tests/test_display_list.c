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
    {NULL, NULL},
};
