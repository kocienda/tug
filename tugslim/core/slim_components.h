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
 *   slim_text_field_draw         tug-input.tsx, tug-input.css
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
    const char *label; /* NULL with an icon: the icon alone, in a square button */
    /* An icon by its lucide name, before the label. One slim does not know is
     * left out, as the deck leaves out a name it does not know. */
    const char *icon;
    float icon_stroke;      /* in the icon's grid units; 0: lucide's own, 2 */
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
    /* The chip carries a ✕, the button that removes it (`removeAction`). */
    bool removable;
    slim_pointer remove_pointer; /* the ✕'s pointer; the chip has no look of its own */
    /* The owner draws the ✕, as a part that can be pressed: the chip keeps its
     * room and does not draw it. */
    bool remove_apart;
} slim_chip;

/* The ✕ is the child "remove". */
slim_rect slim_chip_draw(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                         const slim_chip *chip);

/* The ✕ as the button it is, and its box in `chip` drawn at `origin`, for an
 * owner that draws it apart. */
slim_push_button slim_chip_remove_button(slim_pointer pointer);
slim_rect slim_chip_remove_box(slim_ui *ui, slim_point origin, const slim_chip *chip);

/* ---- Badge ----------------------------------------------------------------- */

typedef struct {
    const char *label;
    const char *icon;       /* before the label, by its lucide name; NULL: none */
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
    /* The `leading` icon, by its lucide name, before the text; NULL: none. The
     * row gives an icon no size of its own, so its caller does. */
    const char *icon;
    float icon_size; /* in points; 0: 16, the size the deck's rows ask for */
    slim_list_row_variant variant;
    bool selected;
    slim_pointer pointer;
} slim_list_row;

/* A row fills `width`, as the component's `width: 100%` fills its list. */
slim_rect slim_list_row_draw(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                             float width, const slim_list_row *row);

/* ---- Segmented control ----------------------------------------------------- */

/* `iconPosition`: where a segment's icon stands beside its label. */
typedef enum {
    SLIM_ICON_LEFT, /* the component's default */
    SLIM_ICON_RIGHT,
    SLIM_ICON_BOTH,
} slim_icon_position;

typedef struct {
    const char *name; /* by its lucide name; NULL: none */
    slim_icon_position position;
} slim_segment_icon;

/* Single selection, not animated: the component's defaults. */
typedef struct {
    const char *const *items; /* a NULL label is an icon-only segment */
    const slim_segment_icon *icons; /* one per item; NULL: no segment has one */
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

/* ---- Text field ------------------------------------------------------------ */

#ifdef __cplusplus
extern "C" {
#endif

/* What a field's owner says of its value. It colours the border alone. */
typedef enum {
    SLIM_VALIDATION_DEFAULT,
    SLIM_VALIDATION_INVALID,
    SLIM_VALIDATION_VALID,
    SLIM_VALIDATION_WARNING,
} slim_validation;

const char *slim_validation_name(slim_validation validation);

/* The line of text a ghost field is, or an in-line field stands in: what CSS
 * hands down to it from its container. Lengths are in points. */
typedef struct {
    float size;
    int weight;
    float line_height;
    float tracking;
    slim_color ink;
} slim_type_line;

typedef struct {
    const char *value;       /* NULL or empty: the placeholder shows */
    const char *placeholder; /* NULL: none */
    slim_size size;          /* sm..lg; the component defaults to md */
    slim_validation validation;
    slim_pointer pointer; /* pressed draws as hovered: the stylesheet has no :active */
    /* The field is being edited: the focus fill and border, and no ring. */
    bool focused;
    /* An editor over the field draws the value, so the field does not. The
     * placeholder is still the field's, while the value is empty. */
    bool edited;
    bool disabled;
    bool read_only;
    bool borderless; /* `showBorder={false}` */
    /* `emphasis="ghost"`: a bare text line in `line`'s type and ink. */
    bool ghost;
    /* `layout="inline"`: a box one line tall, in `line`'s size, leading and
     * tracking. Its weight stays the field's own. */
    bool in_line;
    int weight; /* the weight knob; 0: the component's regular */
    slim_type_line line; /* read only by a ghost or in-line field */
} slim_text_field;

/* A field fills `width`, as the component's `width: 100%` fills its row. The
 * box is `id`; its text is the child "text", or "placeholder" when it is
 * empty, cut to the box's padding. */
slim_rect slim_text_field_draw(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                               float width, const slim_text_field *field);

/* The one line of text a field holds, as `slim_text_field_draw` places and
 * paints it: what an editor standing over the field sets its own type by, so
 * the two draw the same glyphs in the same place. */
typedef struct {
    slim_rect clip;    /* the content box, which cuts the line */
    slim_point origin; /* where the baseline starts */
    const char *family; /* the theme's own string */
    float size;
    int weight;
    float tracking;
    slim_color ink;
    /* `::selection`, in a card that has the keyboard. */
    slim_color selection, selection_ink;
} slim_text_field_line;

/* The line `field` would draw its value on at `origin`, whatever its value
 * and whether or not it is edited. */
slim_text_field_line slim_text_field_line_at(slim_ui *ui, slim_point origin, float width,
                                             const slim_text_field *field);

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
