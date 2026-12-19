/*
 * test_tokens.c — the generated token table and its lookups.
 *
 * What the values are is the token compiler's test (tugslim/tools/__tests__/
 * tokens.test.ts, against the deck's own expander); this holds the C side to
 * the shape the lookups rely on.
 */
#include <math.h>
#include <string.h>

#include "slim_test.h"
#include "slim_tokens.h"

static bool near(float a, float b) { return fabsf(a - b) < 1e-4f; }

static void every_theme_is_there(void) {
    SLIM_CHECK(slim_theme_count == 20);
    SLIM_CHECK(slim_theme_named("ironclad") != NULL);
    SLIM_CHECK(slim_theme_named("sloop") != NULL);
    SLIM_CHECK(slim_theme_named("no-such-theme") == NULL);
    SLIM_CHECK(slim_theme_named(NULL) == NULL);
}

static void names_are_sorted(void) {
    SLIM_CHECK(slim_token_name_count > 500);
    for (size_t i = 1; i < slim_token_name_count; i++) {
        SLIM_CHECK_MSG(strcmp(slim_token_names[i - 1], slim_token_names[i]) < 0,
                       slim_token_names[i]);
    }
}

static void lookups_read_each_kind(void) {
    const slim_theme *t = slim_theme_named("ironclad");
    slim_color canvas = slim_token_color(t, "tugx-host-canvas-color", slim_rgba(1, 1, 1, 1));
    SLIM_CHECK(near(canvas.r, 0x16 / 255.0f) && near(canvas.g, 0x18 / 255.0f));
    SLIM_CHECK(near(canvas.b, 0x1d / 255.0f) && canvas.a == 1);
    SLIM_CHECK(slim_token_number(t, "tug-radius-lg", -1) == 8);
    SLIM_CHECK(slim_token_number(t, "tug-motion-duration-fast", -1) == 100);
    const slim_token *mono = slim_token_get(t, "tug-font-family-mono");
    SLIM_CHECK(mono && mono->kind == SLIM_TOKEN_STRING);
    SLIM_CHECK(strstr(mono->string, "IBM Plex Mono") != NULL);
}

static void misses_fall_back(void) {
    const slim_theme *t = slim_theme_named("ironclad");
    slim_color fallback = slim_rgba(0.25f, 0.5f, 0.75f, 1);
    slim_color got = slim_token_color(t, "no-such-token", fallback);
    SLIM_CHECK(got.r == fallback.r && got.b == fallback.b);
    /* A length is not a colour. */
    got = slim_token_color(t, "tug-radius-lg", fallback);
    SLIM_CHECK(got.g == fallback.g);
    SLIM_CHECK(slim_token_number(t, "tug-font-family-mono", -1) == -1);
    SLIM_CHECK(slim_token_get(NULL, "tug-radius-lg") == NULL);
}

static void absent_is_per_theme(void) {
    /* Some names are declared by only the dark or only the light themes: such
     * a name is found in some themes and absent, not zero, in the others. */
    size_t partial = 0;
    for (size_t n = 0; n < slim_token_name_count; n++) {
        size_t have = 0;
        for (size_t i = 0; i < slim_theme_count; i++) {
            if (slim_token_get(&slim_themes[i], slim_token_names[n])) have++;
        }
        if (have > 0 && have < slim_theme_count) partial++;
    }
    SLIM_CHECK(partial > 0);
}

const slim_test_case slim_token_tests[] = {
    {"every theme is in the table", every_theme_is_there},
    {"token names are sorted for lookup", names_are_sorted},
    {"lookups read colours, lengths, durations and text", lookups_read_each_kind},
    {"a missing or mistyped token falls back", misses_fall_back},
    {"a name a theme does not declare is absent there", absent_is_per_theme},
    {NULL, NULL},
};
