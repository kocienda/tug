/*
 * slim_display_list.c — ids and the display list.
 */
#include "slim.h"

#include <stdlib.h>
#include <string.h>

/* FNV-1a, 64 bit. The offset basis is the root; each step folds a separator
 * byte and then the name or the index, so "a" under "b" never collides with
 * "ab" under the root by construction of the bytes alone. */
static const uint64_t FNV_OFFSET = 0xcbf29ce484222325ULL;
static const uint64_t FNV_PRIME = 0x100000001b3ULL;

static uint64_t fnv_byte(uint64_t h, uint8_t b) {
    h ^= b;
    return h * FNV_PRIME;
}

slim_id slim_id_root(void) { return FNV_OFFSET; }

slim_id slim_id_child(slim_id parent, const char *name) {
    uint64_t h = fnv_byte(parent, '/');
    for (const unsigned char *p = (const unsigned char *)name; p && *p; p++) {
        h = fnv_byte(h, *p);
    }
    return h;
}

slim_id slim_id_index(slim_id parent, uint32_t index) {
    uint64_t h = fnv_byte(parent, '#');
    for (int i = 0; i < 4; i++) {
        h = fnv_byte(h, (uint8_t)(index >> (8 * i)));
    }
    return h;
}

slim_color slim_rgba(float r, float g, float b, float a) {
    slim_color c = {r, g, b, a};
    return c;
}

slim_corners slim_radius(float r) {
    slim_corners c = {r, r, r, r};
    return c;
}

void slim_dl_init(slim_display_list *dl) { memset(dl, 0, sizeof(*dl)); }

void slim_dl_free(slim_display_list *dl) {
    free(dl->elements);
    free(dl->strings);
    memset(dl, 0, sizeof(*dl));
}

void slim_dl_reset(slim_display_list *dl) {
    dl->count = 0;
    dl->strings_len = 0;
    dl->failed = false;
}

static slim_element *push(slim_display_list *dl) {
    if (dl->failed) {
        return NULL;
    }
    if (dl->count == dl->capacity) {
        size_t cap = dl->capacity ? dl->capacity * 2 : 64;
        slim_element *grown = realloc(dl->elements, cap * sizeof(*grown));
        if (!grown) {
            dl->failed = true;
            return NULL;
        }
        dl->elements = grown;
        dl->capacity = cap;
    }
    slim_element *el = &dl->elements[dl->count++];
    memset(el, 0, sizeof(*el));
    return el;
}

/* A colour as a screen can show it. Theme colours are held in extended sRGB
 * so that a mix sees a channel out of gamut as WebKit's color-mix() does;
 * what is drawn is clipped to the gamut, as WebKit draws it. */
static float clip01(float v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
static slim_color gamut(slim_color c) {
    return (slim_color){clip01(c.r), clip01(c.g), clip01(c.b), clip01(c.a)};
}

/* Copies `s` into string storage; returns its offset, or UINT32_MAX. */
static uint32_t intern(slim_display_list *dl, const char *s) {
    if (dl->failed) {
        return UINT32_MAX;
    }
    if (!s) {
        s = "";
    }
    size_t n = strlen(s) + 1;
    if (dl->strings_len + n > dl->strings_cap) {
        size_t cap = dl->strings_cap ? dl->strings_cap : 1024;
        while (dl->strings_len + n > cap) {
            cap *= 2;
        }
        if (cap > UINT32_MAX) {
            dl->failed = true;
            return UINT32_MAX;
        }
        char *grown = realloc(dl->strings, cap);
        if (!grown) {
            dl->failed = true;
            return UINT32_MAX;
        }
        dl->strings = grown;
        dl->strings_cap = cap;
    }
    uint32_t offset = (uint32_t)dl->strings_len;
    memcpy(dl->strings + offset, s, n);
    dl->strings_len += n;
    return offset;
}

bool slim_dl_quad(slim_display_list *dl, slim_id id, const slim_quad *quad) {
    slim_element *el = push(dl);
    if (!el) {
        return false;
    }
    el->kind = SLIM_EL_QUAD;
    el->id = id;
    el->quad = *quad;
    el->quad.fill = gamut(quad->fill);
    el->quad.fill_end = gamut(quad->fill_end);
    el->quad.border = gamut(quad->border);
    return true;
}

bool slim_dl_shadow(slim_display_list *dl, slim_id id, const slim_shadow *shadow) {
    slim_element *el = push(dl);
    if (!el) {
        return false;
    }
    el->kind = SLIM_EL_SHADOW;
    el->id = id;
    el->shadow = *shadow;
    el->shadow.color = gamut(shadow->color);
    return true;
}

bool slim_dl_group_begin(slim_display_list *dl, slim_id id, float opacity) {
    slim_element *el = push(dl);
    if (!el) {
        return false;
    }
    el->kind = SLIM_EL_GROUP;
    el->id = id;
    el->group.opacity = opacity;
    return true;
}

bool slim_dl_group_end(slim_display_list *dl, slim_id id) {
    slim_element *el = push(dl);
    if (!el) {
        return false;
    }
    el->kind = SLIM_EL_GROUP_END;
    el->id = id;
    el->group.opacity = 1;
    return true;
}

bool slim_dl_text(slim_display_list *dl, slim_id id, slim_point origin, const char *family,
                  float size, int weight, slim_color color, const char *utf8) {
    return slim_dl_text_tracked(dl, id, origin, family, size, weight, 0, color, utf8);
}

bool slim_dl_text_tracked(slim_display_list *dl, slim_id id, slim_point origin,
                          const char *family, float size, int weight, float tracking,
                          slim_color color, const char *utf8) {
    uint32_t fam = intern(dl, family);
    uint32_t txt = intern(dl, utf8);
    if (fam == UINT32_MAX || txt == UINT32_MAX) {
        return false;
    }
    slim_element *el = push(dl);
    if (!el) {
        return false;
    }
    el->kind = SLIM_EL_TEXT;
    el->id = id;
    el->text.origin = origin;
    el->text.size = size;
    el->text.weight = weight;
    el->text.tracking = tracking;
    el->text.color = gamut(color);
    el->text.family = fam;
    el->text.text = txt;
    el->text.clipped = false;
    el->text.clip = (slim_rect){0};
    return true;
}

bool slim_dl_text_clipped(slim_display_list *dl, slim_id id, slim_point origin,
                          const char *family, float size, int weight, float tracking,
                          slim_color color, const char *utf8, slim_rect clip) {
    if (!slim_dl_text_tracked(dl, id, origin, family, size, weight, tracking, color, utf8)) {
        return false;
    }
    slim_element *el = &dl->elements[dl->count - 1];
    el->text.clipped = true;
    el->text.clip = clip;
    return true;
}

const char *slim_dl_string(const slim_display_list *dl, uint32_t offset) {
    if (!dl->strings || offset >= dl->strings_len) {
        return "";
    }
    return dl->strings + offset;
}

const slim_element *slim_dl_find(const slim_display_list *dl, slim_id id) {
    for (size_t i = 0; i < dl->count; i++) {
        slim_el_kind kind = dl->elements[i].kind;
        if (dl->elements[i].id == id && kind != SLIM_EL_GROUP && kind != SLIM_EL_GROUP_END) {
            return &dl->elements[i];
        }
    }
    return NULL;
}

static int compare_ids(const void *a, const void *b) {
    slim_id x = *(const slim_id *)a;
    slim_id y = *(const slim_id *)b;
    return (x > y) - (x < y);
}

bool slim_dl_has_duplicate(const slim_display_list *dl, slim_id *out) {
    if (dl->count < 2) {
        return false;
    }
    slim_id *ids = malloc(dl->count * sizeof(*ids));
    if (!ids) {
        return false;
    }
    /* A group's markers bracket elements and are not drawn things, so they
     * carry their element's id and are not counted. */
    size_t n = 0;
    for (size_t i = 0; i < dl->count; i++) {
        slim_el_kind kind = dl->elements[i].kind;
        if (kind != SLIM_EL_GROUP && kind != SLIM_EL_GROUP_END) {
            ids[n++] = dl->elements[i].id;
        }
    }
    qsort(ids, n, sizeof(*ids), compare_ids);
    bool found = false;
    for (size_t i = 1; i < n; i++) {
        if (ids[i] == ids[i - 1]) {
            if (out) {
                *out = ids[i];
            }
            found = true;
            break;
        }
    }
    free(ids);
    return found;
}
