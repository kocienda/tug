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
    SLIM_EL_VECTOR = 6,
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
 * casts it from a box of `rect` and corner `radius`. It is drawn under the box
 * too, where CSS leaves it out, so the box is to be opaque. */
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

/* One step of a path. Each takes the coordinates slim_path_coords names, as
 * x, y pairs that are absolute on the shape's grid: a move or a line its end,
 * a quadratic its control and its end, a cubic its two controls and its end.
 * Arcs, circles and rounded rectangles arrive already turned into cubics. */
typedef enum {
    SLIM_PATH_MOVE = 1,
    SLIM_PATH_LINE = 2,
    SLIM_PATH_QUAD = 3,
    SLIM_PATH_CUBIC = 4,
    SLIM_PATH_CLOSE = 5,
} slim_path_op;

/* How many floats `op` takes: 2, 2, 4, 6 and 0, and 0 for anything else. */
size_t slim_path_coords(uint8_t op);

/* How a path is painted: along its line, inside it, or both, the fill first
 * as SVG paints them. */
typedef enum {
    SLIM_PAINT_INHERIT = 0,
    SLIM_PAINT_STROKE = 1,
    SLIM_PAINT_FILL = 2,
    SLIM_PAINT_BOTH = SLIM_PAINT_STROKE | SLIM_PAINT_FILL,
} slim_paint;

/* One path of a shape: `op_count` steps (slim_path_op, a byte each) and the
 * coordinates they take, in order. `paint` and `stroke_width` are the part's
 * own; SLIM_PAINT_INHERIT and 0 take the element's. */
typedef struct {
    const uint8_t *ops;
    size_t op_count;
    const float *coords;
    slim_paint paint;
    float stroke_width;
} slim_shape_part;

/* A shape: parts on a grid `grid_w` by `grid_h` from 0, 0, painted one after
 * another, so where two translucent parts overlap the ink is laid twice, as
 * SVG lays it. An icon is a shape from a table; a component can make its own. */
typedef struct {
    float grid_w, grid_h;
    const slim_shape_part *parts;
    size_t part_count;
} slim_shape;

/* A shape or a system symbol drawn in one ink inside `rect`, and cut to it.
 *
 * A shape's grid is scaled evenly to fit the box and centred in it, as an
 * SVG's viewBox is. Its stroke widths are in grid units, so they scale with
 * it. Strokes have round caps and joins, and fills are nonzero. The parts are
 * copied into the list's own storage and read back with slim_dl_shape_part.
 *
 * It is drawn from the device pixel nearest the box's corner, where WebKit
 * starts an svg, so an icon is as sharp wherever it is centred.
 *
 * A symbol is one of the system's own (an SF Symbol), by its system name,
 * read back with slim_dl_string, at a point size and a CSS font weight. The
 * backend asks the running system for it as it draws, and a name that system
 * does not know draws nothing. It is centred by its alignment rectangle, which
 * leaves out a badge's overhang, so a wide symbol wants a box with room.
 *
 * Like text, a vector never takes the pointer: the box behind it does. */
typedef struct {
    slim_rect rect;
    slim_color ink;
    bool is_symbol;
    union {
        struct {
            float grid_w, grid_h;
            slim_paint paint;
            float stroke_width;
            uint32_t first_part;
            uint32_t part_count;
        } shape;
        struct {
            uint32_t name;
            float size;
            int weight;
        } symbol;
    };
} slim_vector;

/* A part as the list stores it: where its steps and coordinates start. */
typedef struct {
    uint32_t first_op;
    uint32_t op_count;
    uint32_t first_coord;
    slim_paint paint;
    float stroke_width;
} slim_stored_part;

typedef struct {
    slim_el_kind kind;
    slim_id id;
    union {
        slim_quad quad;
        slim_shadow shadow;
        slim_text text;
        slim_group group;
        slim_vector vector;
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
    slim_stored_part *parts;
    size_t parts_len;
    size_t parts_cap;
    uint8_t *ops;
    size_t ops_len;
    size_t ops_cap;
    float *coords;
    size_t coords_len;
    size_t coords_cap;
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
/* A shape in `rect` (see slim_vector). `paint` and `stroke_width` are for the
 * parts that set none of their own; SLIM_PAINT_INHERIT here is a stroke. */
bool slim_dl_shape(slim_display_list *dl, slim_id id, slim_rect rect, const slim_shape *shape,
                   slim_paint paint, float stroke_width, slim_color ink);
/* A system symbol in `rect`, by its system name. */
bool slim_dl_symbol(slim_display_list *dl, slim_id id, slim_rect rect, const char *name,
                    float size, int weight, slim_color ink);
/* Opens and closes a group (see slim_group). */
bool slim_dl_group_begin(slim_display_list *dl, slim_id id, float opacity);
bool slim_dl_group_end(slim_display_list *dl, slim_id id);

/* The NUL-terminated string stored at `offset`. */
const char *slim_dl_string(const slim_display_list *dl, uint32_t offset);

/* The `index`th part of a shape element, its paint and stroke width the ones
 * it is drawn with: its own, or the element's where it sets none. Points into
 * the list's storage, so it holds until the next push. An index past the last
 * part, or a symbol, reads as a part with no steps. */
slim_shape_part slim_dl_shape_part(const slim_display_list *dl, const slim_vector *vector,
                                   uint32_t index);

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
 * transparent background does; shadows, text, vectors and group markers never do,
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

/* What a place between two characters allows. */
enum { SLIM_BREAK_LINE = 1, SLIM_BREAK_CHARACTER = 2 };

/* How components size a label without knowing what draws it. The renderer's
 * side supplies one backed by the same fonts it draws with (Core Text on the
 * Mac); a test supplies a fixed-advance one so geometry is exact. */
typedef struct {
    slim_text_metrics (*measure)(void *ctx, const char *family, float size, int weight,
                                 float tracking, const char *utf8);
    void *ctx;
    /* Marks where `utf8`, `length` bytes, may be broken by Unicode's rules: a
     * byte of `marks` for each of its bytes, with SLIM_BREAK_LINE where a line
     * may start and SLIM_BREAK_CHARACTER where a character as a reader sees it
     * does. False when it cannot say, and a measurer may leave it NULL. Asked
     * only of text beyond ASCII (see `slim_wrap`). */
    bool (*breaks)(void *ctx, const char *utf8, size_t length, uint8_t *marks);
} slim_measurer;

/* Whether a clipped line of text holds more than its box shows, to the left
 * of it or the right, by more than half a point: what CSS's `scrollWidth`
 * over `clientWidth` says of a label. Only lines whose box has its middle
 * inside `within` are asked about, or every one when it is NULL. */
bool slim_dl_cuts_text(const slim_display_list *dl, const slim_measurer *measurer,
                       const slim_rect *within);

#ifdef __cplusplus
}
#endif

#endif /* SLIM_H */
