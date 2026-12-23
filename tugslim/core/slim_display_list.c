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
    free(dl->parts);
    free(dl->ops);
    free(dl->coords);
    memset(dl, 0, sizeof(*dl));
}

void slim_dl_reset(slim_display_list *dl) {
    dl->count = 0;
    dl->strings_len = 0;
    dl->parts_len = 0;
    dl->ops_len = 0;
    dl->coords_len = 0;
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

/* Makes room for `more` items of `size` bytes after the `len` that `*items`
 * holds; false, with the list marked failed, when it could not. Offsets into
 * it are 32 bits, so it stops growing there. */
static bool reserve(slim_display_list *dl, void **items, size_t *cap, size_t len, size_t more,
                    size_t size) {
    if (dl->failed) {
        return false;
    }
    if (more <= *cap - len) {
        return true;
    }
    if (more > UINT32_MAX - len) {
        dl->failed = true;
        return false;
    }
    size_t want = *cap ? *cap : 64;
    while (want < len + more) {
        want *= 2;
    }
    void *grown = realloc(*items, want * size);
    if (!grown) {
        dl->failed = true;
        return false;
    }
    *items = grown;
    *cap = want;
    return true;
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

size_t slim_path_coords(uint8_t op) {
    switch (op) {
    case SLIM_PATH_MOVE:
    case SLIM_PATH_LINE:
        return 2;
    case SLIM_PATH_QUAD:
        return 4;
    case SLIM_PATH_CUBIC:
        return 6;
    default:
        return 0;
    }
}

static size_t coord_count(const uint8_t *ops, size_t op_count) {
    size_t n = 0;
    for (size_t i = 0; i < op_count; i++) {
        n += slim_path_coords(ops[i]);
    }
    return n;
}

/* Copies one part's steps and coordinates into the list. */
static bool store_part(slim_display_list *dl, const slim_shape_part *part) {
    size_t coords = coord_count(part->ops, part->op_count);
    if (!reserve(dl, (void **)&dl->parts, &dl->parts_cap, dl->parts_len, 1, sizeof(*dl->parts)) ||
        !reserve(dl, (void **)&dl->ops, &dl->ops_cap, dl->ops_len, part->op_count,
                 sizeof(*dl->ops)) ||
        !reserve(dl, (void **)&dl->coords, &dl->coords_cap, dl->coords_len, coords,
                 sizeof(*dl->coords))) {
        return false;
    }
    dl->parts[dl->parts_len++] = (slim_stored_part){
        .first_op = (uint32_t)dl->ops_len,
        .op_count = (uint32_t)part->op_count,
        .first_coord = (uint32_t)dl->coords_len,
        .paint = part->paint,
        .stroke_width = part->stroke_width,
    };
    if (part->op_count > 0) {
        memcpy(dl->ops + dl->ops_len, part->ops, part->op_count * sizeof(*dl->ops));
        dl->ops_len += part->op_count;
    }
    if (coords > 0) {
        memcpy(dl->coords + dl->coords_len, part->coords, coords * sizeof(*dl->coords));
        dl->coords_len += coords;
    }
    return true;
}

bool slim_dl_shape(slim_display_list *dl, slim_id id, slim_rect rect, const slim_shape *shape,
                   slim_paint paint, float stroke_width, slim_color ink) {
    size_t first = dl->parts_len;
    for (size_t i = 0; i < shape->part_count; i++) {
        if (!store_part(dl, &shape->parts[i])) {
            return false;
        }
    }
    slim_element *el = push(dl);
    if (!el) {
        return false;
    }
    el->kind = SLIM_EL_VECTOR;
    el->id = id;
    el->vector.rect = rect;
    el->vector.ink = gamut(ink);
    el->vector.is_symbol = false;
    el->vector.shape.grid_w = shape->grid_w;
    el->vector.shape.grid_h = shape->grid_h;
    el->vector.shape.paint = paint == SLIM_PAINT_INHERIT ? SLIM_PAINT_STROKE : paint;
    el->vector.shape.stroke_width = stroke_width;
    el->vector.shape.first_part = (uint32_t)first;
    el->vector.shape.part_count = (uint32_t)shape->part_count;
    return true;
}

bool slim_dl_symbol(slim_display_list *dl, slim_id id, slim_rect rect, const char *name,
                    float size, int weight, slim_color ink) {
    uint32_t stored = intern(dl, name);
    if (stored == UINT32_MAX) {
        return false;
    }
    slim_element *el = push(dl);
    if (!el) {
        return false;
    }
    el->kind = SLIM_EL_VECTOR;
    el->id = id;
    el->vector.rect = rect;
    el->vector.ink = gamut(ink);
    el->vector.is_symbol = true;
    el->vector.symbol.name = stored;
    el->vector.symbol.size = size;
    el->vector.symbol.weight = weight;
    return true;
}

slim_shape_part slim_dl_shape_part(const slim_display_list *dl, const slim_vector *vector,
                                   uint32_t index) {
    if (vector->is_symbol || index >= vector->shape.part_count) {
        return (slim_shape_part){0};
    }
    const slim_stored_part *stored = &dl->parts[vector->shape.first_part + index];
    return (slim_shape_part){
        .ops = dl->ops + stored->first_op,
        .op_count = stored->op_count,
        .coords = dl->coords + stored->first_coord,
        .paint = stored->paint == SLIM_PAINT_INHERIT ? vector->shape.paint : stored->paint,
        .stroke_width =
            stored->stroke_width > 0 ? stored->stroke_width : vector->shape.stroke_width,
    };
}

const char *slim_dl_string(const slim_display_list *dl, uint32_t offset) {
    if (!dl->strings || offset >= dl->strings_len) {
        return "";
    }
    return dl->strings + offset;
}

bool slim_dl_cuts_text(const slim_display_list *dl, const slim_measurer *measurer,
                       const slim_rect *within) {
    for (size_t i = 0; i < dl->count; i++) {
        if (dl->elements[i].kind != SLIM_EL_TEXT || !dl->elements[i].text.clipped) {
            continue;
        }
        const slim_text *text = &dl->elements[i].text;
        const slim_rect box = text->clip;
        const float x = box.x + box.w / 2, y = box.y + box.h / 2;
        if (within && (x < within->x || x >= within->x + within->w || y < within->y ||
                       y >= within->y + within->h)) {
            continue;
        }
        const float width = measurer->measure(measurer->ctx, slim_dl_string(dl, text->family), text->size,
                                              text->weight, text->tracking, slim_dl_string(dl, text->text))
                                .width;
        if (text->origin.x < box.x - 0.5f || text->origin.x + width > box.x + box.w + 0.5f) {
            return true;
        }
    }
    return false;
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

static bool rect_eq(slim_rect a, slim_rect b) {
    return a.x == b.x && a.y == b.y && a.w == b.w && a.h == b.h;
}

static bool color_eq(slim_color a, slim_color b) {
    return a.r == b.r && a.g == b.g && a.b == b.b && a.a == b.a;
}

/* Two vectors draw the same thing: the same symbol, or the same parts as they
 * are drawn, wherever each list keeps them. */
static bool vector_eq(const slim_display_list *da, const slim_vector *a,
                      const slim_display_list *db, const slim_vector *b) {
    if (!rect_eq(a->rect, b->rect) || !color_eq(a->ink, b->ink) || a->is_symbol != b->is_symbol) {
        return false;
    }
    if (a->is_symbol) {
        return a->symbol.size == b->symbol.size && a->symbol.weight == b->symbol.weight &&
               strcmp(slim_dl_string(da, a->symbol.name), slim_dl_string(db, b->symbol.name)) == 0;
    }
    if (a->shape.grid_w != b->shape.grid_w || a->shape.grid_h != b->shape.grid_h ||
        a->shape.part_count != b->shape.part_count) {
        return false;
    }
    for (uint32_t i = 0; i < a->shape.part_count; i++) {
        slim_shape_part p = slim_dl_shape_part(da, a, i), q = slim_dl_shape_part(db, b, i);
        if (p.paint != q.paint || p.stroke_width != q.stroke_width || p.op_count != q.op_count) {
            return false;
        }
        for (size_t k = 0; k < p.op_count; k++) {
            if (p.ops[k] != q.ops[k]) {
                return false;
            }
        }
        size_t coords = coord_count(p.ops, p.op_count);
        for (size_t k = 0; k < coords; k++) {
            if (p.coords[k] != q.coords[k]) {
                return false;
            }
        }
    }
    return true;
}

static bool element_eq(const slim_display_list *da, const slim_element *a,
                       const slim_display_list *db, const slim_element *b) {
    if (a->kind != b->kind || a->id != b->id) {
        return false;
    }
    switch (a->kind) {
    case SLIM_EL_QUAD: {
        const slim_quad *p = &a->quad, *q = &b->quad;
        return rect_eq(p->rect, q->rect) && p->radii.tl == q->radii.tl &&
               p->radii.tr == q->radii.tr && p->radii.br == q->radii.br &&
               p->radii.bl == q->radii.bl && color_eq(p->fill, q->fill) &&
               color_eq(p->fill_end, q->fill_end) && p->gradient == q->gradient &&
               p->border_width == q->border_width && color_eq(p->border, q->border) &&
               p->border_later == q->border_later && p->unsnapped == q->unsnapped;
    }
    case SLIM_EL_SHADOW: {
        const slim_shadow *p = &a->shadow, *q = &b->shadow;
        return rect_eq(p->rect, q->rect) && p->radius == q->radius &&
               p->offset.x == q->offset.x && p->offset.y == q->offset.y && p->blur == q->blur &&
               p->spread == q->spread && color_eq(p->color, q->color);
    }
    case SLIM_EL_TEXT: {
        const slim_text *p = &a->text, *q = &b->text;
        return p->origin.x == q->origin.x && p->origin.y == q->origin.y && p->size == q->size &&
               p->weight == q->weight && p->tracking == q->tracking &&
               color_eq(p->color, q->color) && p->clipped == q->clipped &&
               (!p->clipped || rect_eq(p->clip, q->clip)) &&
               strcmp(slim_dl_string(da, p->family), slim_dl_string(db, q->family)) == 0 &&
               strcmp(slim_dl_string(da, p->text), slim_dl_string(db, q->text)) == 0;
    }
    case SLIM_EL_GROUP:
    case SLIM_EL_GROUP_END:
        return a->group.opacity == b->group.opacity;
    case SLIM_EL_VECTOR:
        return vector_eq(da, &a->vector, db, &b->vector);
    }
    return false;
}

bool slim_dl_equal(const slim_display_list *a, const slim_display_list *b) {
    if (a->count != b->count) {
        return false;
    }
    for (size_t i = 0; i < a->count; i++) {
        if (!element_eq(a, &a->elements[i], b, &b->elements[i])) {
            return false;
        }
    }
    return true;
}

/* Whether `p` lies in `r` with its corners rounded by `c`, each radius held
 * to half the shorter side as CSS holds it. */
static bool in_rounded(slim_rect r, slim_corners c, slim_point p) {
    if (p.x < r.x || p.y < r.y || p.x >= r.x + r.w || p.y >= r.y + r.h) {
        return false;
    }
    float most = (r.w < r.h ? r.w : r.h) / 2;
    float radii[4] = {c.tl, c.tr, c.br, c.bl};
    for (int i = 0; i < 4; i++) {
        float rad = radii[i] < most ? radii[i] : most;
        if (rad <= 0) {
            continue;
        }
        float cx = (i == 0 || i == 3) ? r.x + rad : r.x + r.w - rad;
        float cy = (i < 2) ? r.y + rad : r.y + r.h - rad;
        bool beyond_x = (i == 0 || i == 3) ? p.x < cx : p.x > cx;
        bool beyond_y = (i < 2) ? p.y < cy : p.y > cy;
        if (beyond_x && beyond_y) {
            float dx = p.x - cx, dy = p.y - cy;
            if (dx * dx + dy * dy > rad * rad) {
                return false;
            }
        }
    }
    return true;
}

slim_id slim_dl_hit(const slim_display_list *dl, slim_point p) {
    for (size_t i = dl->count; i > 0; i--) {
        const slim_element *el = &dl->elements[i - 1];
        if (el->kind == SLIM_EL_QUAD && in_rounded(el->quad.rect, el->quad.radii, p)) {
            return el->id;
        }
    }
    return 0;
}
