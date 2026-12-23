/*
 * test_wrap.m — text broken into lines, read back a line at a time.
 *
 * Most cases use a measurer with every byte ten points wide, so a width of 100
 * holds ten letters and a case can say its lines outright. It knows nothing of
 * Unicode's breaks; the cases beyond ASCII use the real fonts and the system's
 * rules. What WebKit does with the same text is the oracle's to judge.
 */
#import <Foundation/Foundation.h>

#include <math.h>
#include <stdio.h>
#include <string.h>

#import "SlimFonts.h"
#include "slim_components.h"
#include "slim_test.h"

static slim_text_metrics tens(void *ctx, const char *family, float size, int weight, float tracking,
                              const char *utf8) {
    (void)ctx, (void)family, (void)size, (void)weight, (void)tracking;
    return (slim_text_metrics){.width = 10 * (float)strlen(utf8), .ascent = 8, .descent = 2};
}

static const slim_text_style kStyle = {"system", 10, 400, 0, 16};

/* Checks that `text` at `width` is the lines `expected` holds, with a `|`
 * between each two, and writes what it was to `why` when it is not. */
static bool wraps(const slim_measurer *measurer, const char *text, float width, const char *expected, char *why,
                  size_t room) {
    slim_ui ui;
    slim_ui_init(&ui, slim_theme_named("ironclad"), measurer);
    slim_wrapped_text t;
    if (!slim_wrap(&ui, &kStyle, text, width, &t)) {
        snprintf(why, room, "no storage");
        return false;
    }
    NSMutableArray<NSString *> *lines = [NSMutableArray array];
    bool inside = true;
    for (int i = 0; i < t.count; i++) {
        [lines addObject:@(t.lines[i].text) ?: @"(not UTF-8)"];
        inside = inside && (width <= 0 || t.lines[i].width <= width + 1 / 64.0f);
    }
    NSString *got = [lines componentsJoinedByString:@"|"];
    const bool tall = fabsf(t.height - 16 * (float)t.count) < 0.01f;
    const bool same = strcmp(got.UTF8String, expected) == 0;
    snprintf(why, room, "\\\"%s\\\" at %g is \\\"%s\\\"%s%s", text, (double)width, got.UTF8String,
             inside ? "" : ", a line too wide", tall ? "" : ", the wrong height");
    slim_wrapped_text_free(&t);
    return same && tall && inside;
}

#define CHECK_WRAPS(measurer, text, width, expected)                                    \
    do {                                                                                \
        char why[512];                                                                  \
        SLIM_CHECK_MSG(wraps(measurer, text, width, expected, why, sizeof(why)), why); \
    } while (0)

static const slim_measurer kTens = {.measure = tens};

static void breaks_at_spaces(void) {
    CHECK_WRAPS(&kTens, "one two three", 200, "one two three");
    CHECK_WRAPS(&kTens, "one two three", 130, "one two three");
    CHECK_WRAPS(&kTens, "one two three", 129, "one two|three");
    CHECK_WRAPS(&kTens, "one two three", 70, "one two|three");
    CHECK_WRAPS(&kTens, "one two three", 50, "one|two|three");
    CHECK_WRAPS(&kTens, "one two three", 0, "one two three");
}

static void collapses_white_space(void) {
    CHECK_WRAPS(&kTens, "  one  \t two  ", 200, "one two");
    CHECK_WRAPS(&kTens, "one   two", 30, "one|two");
    CHECK_WRAPS(&kTens, "one  \n  two", 200, "one|two");
    CHECK_WRAPS(&kTens, "one\r\ntwo", 200, "one|two");
}

static void breaks_inside_a_long_word(void) {
    CHECK_WRAPS(&kTens, "/src/lib/a.ts", 50, "/src/|lib/a|.ts");
    /* Its own line first, and what follows it goes on from its last piece. */
    CHECK_WRAPS(&kTens, "in abcdefgh it", 50, "in|abcde|fgh|it");
    CHECK_WRAPS(&kTens, "in abcdefg it", 50, "in|abcde|fg it");
    /* A line always takes a character, whatever the width. */
    char why[64];
    SLIM_CHECK(!wraps(&kTens, "abc", 5, "", why, sizeof(why)));
    slim_ui ui;
    slim_ui_init(&ui, slim_theme_named("ironclad"), &kTens);
    slim_wrapped_text t;
    SLIM_CHECK(slim_wrap(&ui, &kStyle, "abc", 5, &t));
    SLIM_CHECK_MSG(t.count == 3, "a letter to each line");
    slim_wrapped_text_free(&t);
}

/* WebKit's table for ASCII. */
static void breaks_by_punctuation(void) {
    CHECK_WRAPS(&kTens, "well-known", 90, "well-|known");
    CHECK_WRAPS(&kTens, "ABCD-1234", 80, "ABCD-|1234");
    CHECK_WRAPS(&kTens, "ab at -1234", 70, "ab at|-1234");
    CHECK_WRAPS(&kTens, "a.b/c?d=e", 80, "a.b/c?|d=e");
    CHECK_WRAPS(&kTens, "abc/defgh", 80, "abc/defg|h");
    CHECK_WRAPS(&kTens, "f(a),(b)", 70, "f(a),|(b)");
    CHECK_WRAPS(&kTens, "ab (cd)", 60, "ab|(cd)");
    CHECK_WRAPS(&kTens, "done -- ok", 60, "done -|- ok");
}

/* Ten points a byte, less five for a hyphen and the `v` after it, which a font
 * would kern. */
static slim_text_metrics kerned(void *ctx, const char *family, float size, int weight, float tracking,
                                const char *utf8) {
    slim_text_metrics m = tens(ctx, family, size, weight, tracking, utf8);
    m.width -= strstr(utf8, "-v") ? 5 : 0;
    return m;
}

/* As WebKit has it: each piece between two places a line may break is shaped
 * alone, so the kern is not counted and the line that would have fitted by it
 * breaks. */
static void measures_a_piece_at_a_time(void) {
    static const slim_measurer kerning = {.measure = kerned};
    CHECK_WRAPS(&kerning, "ab-vw", 46, "ab-|vw");
    CHECK_WRAPS(&kerning, "ab-vw", 50, "ab-vw");
}

static void newlines_end_lines(void) {
    CHECK_WRAPS(&kTens, "a\nb", 200, "a|b");
    CHECK_WRAPS(&kTens, "a\n\nb", 200, "a||b");
    CHECK_WRAPS(&kTens, "a\nb", 0, "a|b");
    /* One at the end ends its line and starts none; one at the start leaves
     * an empty line above. */
    CHECK_WRAPS(&kTens, "a\n", 200, "a");
    CHECK_WRAPS(&kTens, "\na", 200, "|a");
    CHECK_WRAPS(&kTens, "one two\nthree", 50, "one|two|three");
}

static void nothing_is_no_lines(void) {
    slim_ui ui;
    slim_ui_init(&ui, slim_theme_named("ironclad"), &kTens);
    static const char *const nothings[] = {"", "   ", NULL};
    for (int i = 0; i < 3; i++) {
        slim_wrapped_text t;
        SLIM_CHECK(slim_wrap(&ui, &kStyle, nothings[i], 100, &t));
        SLIM_CHECK(t.count == 0 && t.width == 0 && t.height == 0);
        slim_wrapped_text_free(&t);
    }
}

/* The box is the text's own width until it wraps, and then the width given. */
static void box_is_its_text_or_the_limit(void) {
    slim_ui ui;
    slim_ui_init(&ui, slim_theme_named("ironclad"), &kTens);
    slim_wrapped_text t;
    SLIM_CHECK(slim_wrap(&ui, &kStyle, "one two\nsix", 100, &t));
    SLIM_CHECK_MSG(t.width == 70 && t.height == 32, "as wide as its longest line");
    slim_wrapped_text_free(&t);
    SLIM_CHECK(slim_wrap(&ui, &kStyle, "one two three", 100, &t));
    SLIM_CHECK_MSG(t.width == 100 && t.lines[0].width == 70, "as wide as it was let be");
    slim_wrapped_text_free(&t);
}

static void draws_each_line_on_its_baseline(void) {
    slim_ui ui;
    slim_ui_init(&ui, slim_theme_named("ironclad"), &kTens);
    slim_wrapped_text t;
    SLIM_CHECK(slim_wrap(&ui, &kStyle, "one two\n\nsix", 50, &t));
    SLIM_CHECK(t.count == 4);
    slim_display_list dl;
    slim_dl_init(&dl);
    const slim_id id = slim_id_child(slim_id_root(), "text");
    const slim_rect box = slim_wrapped_text_draw(&dl, id, (slim_point){20, 30}, &kStyle, slim_rgba(1, 1, 1, 1), &t);
    SLIM_CHECK(box.x == 20 && box.y == 30 && box.w == t.width && box.h == 64);
    slim_wrapped_text_free(&t);
    SLIM_CHECK_MSG(dl.count == 3, "the empty line draws nothing");
    static const struct {
        uint32_t line;
        const char *text;
    } drawn[] = {{0, "one"}, {1, "two"}, {3, "six"}};
    for (int i = 0; i < 3; i++) {
        const slim_element *e = slim_dl_find(&dl, slim_id_index(id, drawn[i].line));
        SLIM_CHECK(e && e->kind == SLIM_EL_TEXT);
        SLIM_CHECK(strcmp(slim_dl_string(&dl, e->text.text), drawn[i].text) == 0);
        /* A line 16 tall round 8 up and 2 down: 3 above it. */
        SLIM_CHECK(e->text.origin.x == 20 && fabsf(e->text.origin.y - (30 + 16 * (float)drawn[i].line + 11)) < 0.01f);
    }
    slim_dl_free(&dl);
}

/* With no rules to ask, text beyond ASCII still breaks at spaces and between
 * code points, and never inside one. */
static void without_rules_keeps_code_points(void) {
    CHECK_WRAPS(&kTens, "éé éé", 40, "éé|éé");
    CHECK_WRAPS(&kTens, "ééé", 50, "éé|é");
}

/* Each place the system lets `text` break, found by wrapping it narrower than
 * any two characters. */
static void system_rules(void) {
    const slim_measurer system = SlimCoreTextMeasurer();
    static const struct {
        const char *text;
        const char *lines; /* its marks for a line, as `|` */
    } cases[] = {
        {"café-crème", "café-|crème"},
        {"変更。の", "変|更。|の"},
        {"「引用」", "「引|用」"},
        {"x…y", "x…|y"},
        {"5\u00a0%", "5\u00a0%"},
    };
    for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); i++) {
        const char *text = cases[i].text;
        const size_t length = strlen(text);
        uint8_t marks[64];
        SLIM_CHECK(system.breaks(system.ctx, text, length, marks));
        char got[128];
        size_t n = 0;
        for (size_t b = 0; b < length; b++) {
            if (b > 0 && (marks[b] & SLIM_BREAK_LINE)) {
                got[n++] = '|';
            }
            got[n++] = text[b];
        }
        got[n] = 0;
        char why[256];
        snprintf(why, sizeof(why), "%s breaks as %s", text, got);
        /* Between two ASCII characters the answer is WebKit's table's. */
        SLIM_CHECK_MSG(strcmp(got, cases[i].lines) == 0, why);
    }
}

/* A character made of several code points is never broken inside, even by a
 * line too narrow for it. */
static void characters_stay_whole(void) {
    const slim_measurer system = SlimCoreTextMeasurer();
    slim_ui ui;
    slim_ui_init(&ui, slim_theme_named("ironclad"), &system);
    slim_wrapped_text t;
    SLIM_CHECK(slim_wrap(&ui, &kStyle, "👩‍👩‍👧e\u0301👍🏽", 1, &t));
    SLIM_CHECK_MSG(t.count == 3, "three characters, three lines");
    SLIM_CHECK(strcmp(t.lines[0].text, "👩‍👩‍👧") == 0);
    SLIM_CHECK(strcmp(t.lines[1].text, "e\u0301") == 0);
    SLIM_CHECK(strcmp(t.lines[2].text, "👍🏽") == 0);
    slim_wrapped_text_free(&t);
    SLIM_CHECK_MSG(slim_wrap(&ui, &kStyle, "\xff\xfe bad", 20, &t), "bytes that are not UTF-8 still wrap");
    SLIM_CHECK(t.count > 0);
    slim_wrapped_text_free(&t);
}

const slim_test_case slim_wrap_tests[] = {
    {"wrap: a line ends at the last space that fits", breaks_at_spaces},
    {"wrap: white space collapses, and none is left at a line's ends", collapses_white_space},
    {"wrap: a word too long for a line is broken inside", breaks_inside_a_long_word},
    {"wrap: hyphens, question marks and brackets break as WebKit's do", breaks_by_punctuation},
    {"wrap: a line is measured a piece at a time", measures_a_piece_at_a_time},
    {"wrap: a newline ends its line", newlines_end_lines},
    {"wrap: empty text has no lines and no box", nothing_is_no_lines},
    {"wrap: the box is its text's width, or the limit once it wraps", box_is_its_text_or_the_limit},
    {"wrap: each line is drawn on its baseline, an empty one not at all", draws_each_line_on_its_baseline},
    {"wrap: with no rules to ask, a code point stays whole", without_rules_keeps_code_points},
    {"wrap: text beyond ASCII breaks by the system's rules", system_rules},
    {"wrap: a character of several code points stays whole", characters_stay_whole},
    {NULL, NULL},
};
