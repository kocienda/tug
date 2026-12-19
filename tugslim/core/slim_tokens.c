/*
 * slim_tokens.c — lookups over the generated token table.
 */
#include "slim_tokens.h"

#include <stdlib.h>
#include <string.h>

const slim_theme *slim_theme_named(const char *name) {
    if (!name) {
        return NULL;
    }
    for (size_t i = 0; i < slim_theme_count; i++) {
        if (strcmp(slim_themes[i].name, name) == 0) {
            return &slim_themes[i];
        }
    }
    return NULL;
}

static int compare_name(const void *key, const void *entry) {
    return strcmp((const char *)key, *(const char *const *)entry);
}

const slim_token *slim_token_get(const slim_theme *theme, const char *name) {
    if (!theme || !name) {
        return NULL;
    }
    const char *const *found = bsearch(name, slim_token_names, slim_token_name_count,
                                       sizeof(slim_token_names[0]), compare_name);
    if (!found) {
        return NULL;
    }
    const slim_token *token = &theme->tokens[found - slim_token_names];
    return token->kind == SLIM_TOKEN_ABSENT ? NULL : token;
}

slim_color slim_token_color(const slim_theme *theme, const char *name, slim_color fallback) {
    const slim_token *t = slim_token_get(theme, name);
    return t && t->kind == SLIM_TOKEN_COLOR ? t->color : fallback;
}

float slim_token_number(const slim_theme *theme, const char *name, float fallback) {
    const slim_token *t = slim_token_get(theme, name);
    if (t && (t->kind == SLIM_TOKEN_LENGTH || t->kind == SLIM_TOKEN_DURATION ||
              t->kind == SLIM_TOKEN_NUMBER)) {
        return t->number;
    }
    return fallback;
}
