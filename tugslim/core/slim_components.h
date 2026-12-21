/*
 * slim_components.h — the component library's primitives, as functions from
 * state to a display list.
 *
 * Each primitive is a port of one tugways component: its geometry follows the
 * component's stylesheet rule for rule, and every colour and metric it uses is
 * read from the token table by the name the stylesheet names it by, so a theme
 * edit reaches slim the way it reaches the deck. A primitive takes the id it
 * is drawn under and derives its parts' ids from it, draws at `origin`, and
 * returns the box it laid out, which is what the caller lays the next thing
 * against.
 *
 * Box sizing follows the browser: a `<button>` is border-box (the UA
 * stylesheet says so), a `<span>` is content-box, and a list row sets
 * border-box itself. Disabled opacity, which CSS applies to the whole element
 * as a group, is a group in the display list (slim_dl_group_begin): the parts
 * are drawn into a layer of their own and composited once at the opacity, so
 * a switch's thumb over its track fades as the deck's does.
 *
 * The ports and the components they follow, in
 * tugdeck/src/components/tugways/:
 *
 *   slim_push_button_draw        tug-push-button.tsx, internal/tug-button.css
 *   slim_switch_draw             tug-switch.tsx, tug-switch.css
 *   slim_chip_draw               tug-chip.tsx, tug-chip.css
 *   slim_badge_draw              tug-badge.tsx, tug-badge.css
 *   slim_list_row_draw           tug-list-row.tsx, tug-list-row.css
 *   slim_segmented_control_draw  tug-segmented-control.tsx, tug-segmented-control.css
 *
 * The canvas is the one piece that reads no token: the deck's ground wears
 * its workspace's palette, which the shell says per workspace, so its colours
 * are arguments (slim_canvas_draw, at the end of this header).
 */
#ifndef SLIM_COMPONENTS_H
#define SLIM_COMPONENTS_H

#include "slim.h"
#include "slim_tokens.h"

#ifdef __cplusplus
extern "C" {
#endif

/* What every primitive draws with: the theme its tokens come from and the
 * measurer that sizes its labels. A token a primitive asks for and the theme
 * does not have is counted, and the first such name kept, so a test can say a
 * page drew with no gaps; the primitive paints a visible magenta in its place. */
typedef struct {
    const slim_theme *theme;
    const slim_measurer *measurer;
    int missing;
    char first_missing[128];
} slim_ui;

void slim_ui_init(slim_ui *ui, const slim_theme *theme, const slim_measurer *measurer);

/* The component size scale. Not every component takes every step: a push
 * button and a segmented control stop at `lg`, a switch starts at `xs`, and a
 * badge alone reaches `xl` and `2xl`. */
typedef enum {
    SLIM_SIZE_2XS,
    SLIM_SIZE_XS,
    SLIM_SIZE_SM,
    SLIM_SIZE_MD,
    SLIM_SIZE_LG,
    SLIM_SIZE_XL,
    SLIM_SIZE_2XL,
} slim_size;

const char *slim_size_name(slim_size size);

/* The emphasis × role axes a button and a badge share. */
typedef enum {
    SLIM_EMPHASIS_FILLED,
    SLIM_EMPHASIS_OUTLINED,
    SLIM_EMPHASIS_GHOST,
    SLIM_EMPHASIS_TINTED,
} slim_emphasis;

typedef enum {
    SLIM_ROLE_ACCENT,
    SLIM_ROLE_ACTION,
    SLIM_ROLE_AGENT,
    SLIM_ROLE_DATA,
    SLIM_ROLE_DANGER,
} slim_role;

const char *slim_emphasis_name(slim_emphasis emphasis);
const char *slim_role_name(slim_role role);

/* Where the pointer is, as the stylesheets' :hover and :active see it. */
typedef enum {
    SLIM_POINTER_REST,
    SLIM_POINTER_HOVER,
    SLIM_POINTER_ACTIVE,
} slim_pointer;

/* ---- Push button --------------------------------------------------------- */

/* The state structs name every field; a zeroed field is the enum's first
 * value, not the component's default, so a caller states each one. */

typedef struct {
    const char *label;
    slim_emphasis emphasis; /* the component's default is outlined */
    slim_role role;         /* and action */
    slim_size size;         /* 2xs..lg; the component defaults to md */
    slim_pointer pointer;
    bool disabled;
    /* `labelCase="plain"`: the label keeps its own case and tracking. */
    bool plain_case;
    /* A toggle (`pressed` given) lit while `on`: the tinted-accent wash. */
    bool toggle;
    bool on;
} slim_push_button;

slim_rect slim_push_button_draw(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                                const slim_push_button *button);

/* ---- Switch ---------------------------------------------------------------- */

typedef struct {
    const char *label; /* NULL: the track alone */
    slim_size size;    /* xs..lg; the component defaults to md */
    bool on;
    slim_pointer pointer;
    bool disabled;
    /* The toggle-track token suffix the role maps to (`success`, `danger`);
     * NULL is the component's default, the selection blue (`on`). */
    const char *tone;
} slim_switch;

slim_rect slim_switch_draw(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                           const slim_switch *sw);

/* ---- Chip ------------------------------------------------------------------ */

typedef struct {
    const char *label;
} slim_chip;

slim_rect slim_chip_draw(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                         const slim_chip *chip);

/* ---- Badge ----------------------------------------------------------------- */

typedef struct {
    const char *label;
    slim_emphasis emphasis; /* the component's default is tinted */
    slim_role role;         /* and action */
    slim_size size;         /* 2xs..2xl; the component defaults to md */
    bool disabled;
} slim_badge;

slim_rect slim_badge_draw(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                          const slim_badge *badge);

/* ---- List row -------------------------------------------------------------- */

typedef enum {
    SLIM_LIST_ROW_FLUSH, /* the component's default */
    SLIM_LIST_ROW_PILL,
} slim_list_row_variant;

typedef struct {
    const char *title;
    const char *subtitle; /* NULL: a one-line row */
    slim_list_row_variant variant;
    bool selected;
    slim_pointer pointer;
} slim_list_row;

/* A row fills `width`, as the component's `width: 100%` fills its list. */
slim_rect slim_list_row_draw(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                             float width, const slim_list_row *row);

/* ---- Segmented control ----------------------------------------------------- */

/* Single selection, not animated: the component's defaults. */
typedef struct {
    const char *const *items;
    int count;
    int selected; /* -1: none */
    int hovered;  /* -1: none */
    /* The segment a press is over, -1 for none. An unselected one draws the
     * pressed ink on the pressed wash; the selected one draws its pill in the
     * selection's pressed colour, as a native segment does under a press and
     * through a `performClick:`. */
    int pressed;
    slim_size size; /* 2xs..lg; the component defaults to md */
    bool disabled;
} slim_segmented_control;

slim_rect slim_segmented_control_draw(slim_display_list *dl, slim_ui *ui, slim_id id,
                                      slim_point origin, const slim_segmented_control *control);

#ifdef __cplusplus
}
#endif

/* ---- Canvas ---------------------------------------------------------------- */

#ifdef __cplusplus
extern "C" {
#endif

/* The deck's ground, as the host draws it beneath the shell: `canvas` fills
 * the whole size, then a grid line every 24 layout px from the top-left
 * corner, one layout px thick, both scaled by `zoom`, in `grid`. Columns are
 * drawn before rows. Sizes are in points, as the view's bounds are. */
typedef struct {
    float width;
    float height;
    float zoom;
    slim_color canvas;
    slim_color grid;
} slim_canvas;

/* Draws the canvas under `id`: the fill as the child "canvas", the columns as
 * the indexed children of "column", the rows as those of "row", so the same
 * line keeps its id across frames. A zero size draws nothing and a zoom of
 * zero or less draws the fill alone. False when the list could not grow. */
bool slim_canvas_draw(slim_display_list *dl, slim_id id, const slim_canvas *canvas);

#ifdef __cplusplus
}
#endif

#endif /* SLIM_COMPONENTS_H */
