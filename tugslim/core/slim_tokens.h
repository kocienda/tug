/*
 * slim_tokens.h — the theme tokens, compiled from the deck's theme files.
 *
 * tugslim/core/gen/tokens.c is generated from the theme files in tugdeck/styles/themes/ by
 * tugslim/tools/tokens.ts, through the deck's own colour expander, and
 * checked in; `just lint` fails when it is stale. Every theme holds one entry
 * per name in slim_token_names, in the same order, so a name is looked up
 * once and indexes every theme. A name the theme does not declare is
 * SLIM_TOKEN_ABSENT.
 */
#ifndef SLIM_TOKENS_H
#define SLIM_TOKENS_H

#include <stddef.h>

#include "slim.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
    SLIM_TOKEN_ABSENT = 0,
    SLIM_TOKEN_COLOR,    /* color: sRGB, straight alpha */
    SLIM_TOKEN_LENGTH,   /* number: points */
    SLIM_TOKEN_DURATION, /* number: milliseconds, at the default timing */
    SLIM_TOKEN_NUMBER,   /* number */
    SLIM_TOKEN_STRING,   /* string: the CSS value's text */
    /* color, and string: the x offset, y offset, blur and spread in points, as
     * numbers with a space between. */
    SLIM_TOKEN_SHADOW,
} slim_token_kind;

typedef struct {
    slim_token_kind kind;
    slim_color color;
    float number;
    const char *string;
} slim_token;

typedef struct {
    const char *name;
    const slim_token *tokens; /* slim_token_name_count entries */
} slim_theme;

extern const char *const slim_token_names[];
extern const size_t slim_token_name_count;
extern const slim_theme slim_themes[];
extern const size_t slim_theme_count;

/* The theme called `name` ("ironclad"), or NULL. */
const slim_theme *slim_theme_named(const char *name);

/* The token `name` (without the leading dashes) in `theme`, or NULL when the
 * name is unknown or the theme does not declare it. */
const slim_token *slim_token_get(const slim_theme *theme, const char *name);

/* A colour token, or `fallback` when it is missing or not a colour. */
slim_color slim_token_color(const slim_theme *theme, const char *name, slim_color fallback);

/* A length, duration or number token, or `fallback`. */
float slim_token_number(const slim_theme *theme, const char *name, float fallback);

#ifdef __cplusplus
}
#endif

#endif /* SLIM_TOKENS_H */
