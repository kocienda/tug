/*
 * slim.h — the display list, slim's one boundary.
 *
 * Components are functions from state to a display list, and the renderer
 * only consumes one. Nothing in this header knows about Metal, AppKit or a
 * window, so a test can build a list and read it back with no device, and a
 * second backend is an addition rather than a rewrite.
 *
 * Every element carries a stable id. Ids are derived from a parent id and a
 * name (or an index), so the same component drawn in the same place gets the
 * same id on every frame: that is what hit-testing, animation, tests and an
 * eventual accessibility tree key on.
 *
 * Coordinates are in points, origin top-left, y down, as in CSS. Colours are
 * straight-alpha sRGB components in 0..1, as a CSS colour is written; the
 * renderer premultiplies and blends in sRGB space, as a browser does.
 */
#ifndef SLIM_H
#define SLIM_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* ---- Ids ---------------------------------------------------------------- */

typedef uint64_t slim_id;

/* The id every tree starts from. */
slim_id slim_id_root(void);

/* The id of the child called `name` under `parent`. Stable across frames and
 * runs: it depends only on the two arguments. */
slim_id slim_id_child(slim_id parent, const char *name);

/* The id of the `index`th child under `parent`, for repeated children. */
slim_id slim_id_index(slim_id parent, uint32_t index);

/* ---- Geometry and colour ------------------------------------------------ */

typedef struct {
    float x, y;
} slim_point;

typedef struct {
    float x, y, w, h;
} slim_rect;

typedef struct {
    float r, g, b, a;
} slim_color;

/* Corner radii, clockwise from the top left, as CSS `border-radius` lists them. */
typedef struct {
    float tl, tr, br, bl;
} slim_corners;

slim_color slim_rgba(float r, float g, float b, float a);
slim_corners slim_radius(float r);

/* ---- Elements ----------------------------------------------------------- */

typedef enum {
    SLIM_EL_QUAD = 1,
    SLIM_EL_SHADOW = 2,
    SLIM_EL_TEXT = 3,
    SLIM_EL_GROUP = 4,
    SLIM_EL_GROUP_END = 5,
} slim_el_kind;

/* A rounded rectangle: a fill (solid, or a vertical gradient from `fill` at
 * the top to `fill_end` at the bottom) under an inside border, as a CSS box
 * with `background-clip: border-box` paints. `gradient` says the fill is a
 * CSS gradient (a `background-image` layer) rather than a `background-color`:
 * WebKit rounds the two blends differently, so the same colour over the same
 * ground lands a level apart unless the renderer knows which it is. */
typedef struct {
    slim_rect rect;
    slim_corners radii;
    slim_color fill;
    slim_color fill_end;
    bool gradient;
    float border_width;
    slim_color border;
    /* One background layer of a box whose border a later quad paints: the
     * border is described, so the background keeps WebKit's inset under an
     * opaque one, but no ring is drawn. CSS paints every background layer
     * (colour, gradients) and only then the border, so a wash laid over a
     * bordered box never tints its border. */
    bool border_later;
    /* Its edges stay where they fall and are shaded by how much of each
     * device pixel they cover, as Core Graphics fills a rectangle, rather
     * than snapped to the device-pixel grid, as WebKit paints a box. */
    bool unsnapped;
} slim_quad;

/* An outer box shadow, as CSS `box-shadow: <x> <y> <blur> <spread> <color>`
 * casts it from a box of `rect` and corner `radius`. */
typedef struct {
    slim_rect rect;
    float radius;
    slim_point offset;
    float blur;
    float spread;
    slim_color color;
} slim_shadow;

/* One line of text, its baseline starting at `origin`. `weight` is a CSS
 * font weight (400 regular, 700 bold) and `tracking` is CSS `letter-spacing`
 * in points, added after every character. `family` is a CSS font-family list
 * ("IBM Plex Sans", system-ui), tried in order; "system" is the system UI
 * font. The family and the text are copied into the list's own string
 * storage and read back with slim_dl_string. When `clipped`, the glyphs are
 * cut to `clip`, snapped to device pixels, as `overflow: hidden` cuts them. */
typedef struct {
    slim_point origin;
    float size;
    int weight;
    float tracking;
    slim_color color;
    uint32_t family;
    uint32_t text;
    bool clipped;
    slim_rect clip;
} slim_text;

/* The start of a group: the elements up to the matching SLIM_EL_GROUP_END
 * are drawn into a transparent layer of their own, and the layer is then
 * composited once at `opacity`, as CSS `opacity` composites an element and
 * its descendants together. Groups do not nest: an inner group draws into
 * the outer one's layer at full strength. */
typedef struct {
    float opacity;
} slim_group;

typedef struct {
    slim_el_kind kind;
    slim_id id;
    union {
        slim_quad quad;
        slim_shadow shadow;
        slim_text text;
        slim_group group;
    };
} slim_element;

/* ---- The list ----------------------------------------------------------- */

typedef struct {
    slim_element *elements;
    size_t count;
    size_t capacity;
    char *strings;
    size_t strings_len;
    size_t strings_cap;
    /* Set when an allocation failed; every later push is refused. */
    bool failed;
} slim_display_list;

void slim_dl_init(slim_display_list *dl);
void slim_dl_free(slim_display_list *dl);

/* Empties the list and keeps its storage, for the next frame. */
void slim_dl_reset(slim_display_list *dl);

/* Each push copies its element in, its colours clipped to the sRGB gamut,
 * and returns false only when storage could not grow. */
bool slim_dl_quad(slim_display_list *dl, slim_id id, const slim_quad *quad);
bool slim_dl_shadow(slim_display_list *dl, slim_id id, const slim_shadow *shadow);
bool slim_dl_text(slim_display_list *dl, slim_id id, slim_point origin, const char *family,
                  float size, int weight, slim_color color, const char *utf8);
bool slim_dl_text_tracked(slim_display_list *dl, slim_id id, slim_point origin,
                          const char *family, float size, int weight, float tracking,
                          slim_color color, const char *utf8);
/* A tracked line cut to `clip`: a label inside a box with `overflow: hidden`. */
bool slim_dl_text_clipped(slim_display_list *dl, slim_id id, slim_point origin,
                          const char *family, float size, int weight, float tracking,
                          slim_color color, const char *utf8, slim_rect clip);
/* Opens and closes a group (see slim_group). */
bool slim_dl_group_begin(slim_display_list *dl, slim_id id, float opacity);
bool slim_dl_group_end(slim_display_list *dl, slim_id id);

/* The NUL-terminated string stored at `offset`. */
const char *slim_dl_string(const slim_display_list *dl, uint32_t offset);

/* The first drawn element carrying `id` (never a group marker), or NULL. */
const slim_element *slim_dl_find(const slim_display_list *dl, slim_id id);

/* True when two elements share an id; the first repeated id is written to
 * `out` when it is not NULL. */
bool slim_dl_has_duplicate(const slim_display_list *dl, slim_id *out);

/* True when two lists draw the same thing: the same elements in the same
 * order, field for field, with their strings compared by content. Compared
 * this way rather than byte for byte, so the padding a struct copy carries
 * in never decides it. A host redraws a part only when its list changed. */
bool slim_dl_equal(const slim_display_list *a, const slim_display_list *b);

/* The id under `p`: the last drawn quad (the topmost, in painter's order)
 * whose box, its rounded corners cut away, holds the point; 0 when none
 * does. A quad with no fill still takes the pointer, as a CSS box with a
 * transparent background does; shadows, text and group markers never do,
 * since a component's label and shadow sit on a box that carries its id. */
slim_id slim_dl_hit(const slim_display_list *dl, slim_point p);

/* ---- Measuring text ----------------------------------------------------- */

/* A line of text's advance and its font's vertical metrics, in points. */
typedef struct {
    float width;
    float ascent;
    float descent;
    float leading;
    /* The line's own advance, before `slim_ui_measure` rounds `width` up to
     * the layout units a box sized by the text holds; a measurer leaves it
     * 0 and the measure fills it in. */
    float advance;
} slim_text_metrics;

/* How components size a label without knowing what draws it. The renderer's
 * side supplies one backed by the same fonts it draws with (Core Text on the
 * Mac); a test supplies a fixed-advance one so geometry is exact. */
typedef struct {
    slim_text_metrics (*measure)(void *ctx, const char *family, float size, int weight,
                                 float tracking, const char *utf8);
    void *ctx;
} slim_measurer;

#ifdef __cplusplus
}
#endif

#endif /* SLIM_H */
