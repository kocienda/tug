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
 *   slim_popup_button_draw       tug-popup-button.tsx, internal/tug-button.css
 *   slim_switch_draw             tug-switch.tsx, tug-switch.css
 *   slim_chip_draw               tug-chip.tsx, tug-chip.css
 *   slim_badge_draw              tug-badge.tsx, tug-badge.css
 *   slim_list_row_draw           tug-list-row.tsx, tug-list-row.css
 *   slim_segmented_control_draw  tug-segmented-control.tsx, tug-segmented-control.css
 *   slim_text_field_draw         tug-input.tsx, tug-input.css
 *   slim_menu_draw               tug-popup-menu.tsx, tug-menu.css
 *   slim_tooltip_draw            tug-tooltip.tsx, tug-tooltip.css, cards/entity-tips.css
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

/* ---- Popup button ---------------------------------------------------------- */

/* The button a menu drops from: the outlined option look, its label in its
 * own case, and a chevron. */
typedef struct {
    const char *label;
    slim_size size; /* 2xs..lg; the component defaults to md */
    /* Active is also its look for as long as its menu is open. */
    slim_pointer pointer;
    bool disabled;
    /* `stableWidth`: every label it can come to show, so that it is as wide as
     * the widest of them whichever it shows. None: as wide as its own. */
    const char *const *labels;
    int label_count;
} slim_popup_button;

/* The chevron is the child "chevron". */
slim_rect slim_popup_button_draw(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                                 const slim_popup_button *button);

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
    /* Room kept at the right edge, for what an owner draws there: over 0, the
     * title and the subtitle are cut where it begins. 0: they are not cut. */
    float trail;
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
    /* An in-line field's room between its border and its text; 0: half an em. */
    float pad;
    int weight; /* the weight knob; 0: the component's regular */
    slim_type_line line; /* read only by a ghost or in-line field */
} slim_text_field;

/* A field fills `width`, as the component's `width: 100%` fills its row. The
 * box is `id`; its text is the child "text", or "placeholder" when it is
 * empty, cut to the box's padding. */
slim_rect slim_text_field_draw(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                               float width, const slim_text_field *field);

/* The field that renames a row: sets `look` to an in-line field in the type of
 * `row`'s title, and returns its offset from the row's corner, where its text
 * stands exactly on the title's. Beside an icon its box takes half the gap
 * between them, so it stands clear of the icon. */
slim_point slim_list_row_title_field(slim_ui *ui, const slim_list_row *row, slim_text_field *look);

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

/* ---- Menu ------------------------------------------------------------------ */

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
    SLIM_MENU_ITEM,
    SLIM_MENU_SEPARATOR,
    SLIM_MENU_LABEL, /* a section's label: it reads `label`, `icon` and `icon_size` */
} slim_menu_kind;

/* An item with a check state keeps the check's column whether or not it is
 * on, so the labels of a single-select menu line up. */
typedef enum {
    SLIM_MENU_CHECK_NONE,
    SLIM_MENU_CHECK_OFF,
    SLIM_MENU_CHECK_ON,
} slim_menu_check;

struct slim_menu;

typedef struct {
    slim_menu_kind kind;
    const char *label;
    const char *icon; /* by its lucide name; NULL: none */
    float icon_size;  /* in points, in a box 16 wide; 0: 12, what the deck's menus ask for */
    slim_menu_check check;
    const char *shortcut; /* text at the right, "⌘D"; NULL: none */
    bool disabled;
    const char *reason; /* why it is disabled, at the right; drawn only while it is */
    const struct slim_menu *submenu; /* the item opens this one, and wears a chevron */
} slim_menu_item;

typedef struct slim_menu {
    const slim_menu_item *items;
    int count;
} slim_menu;

/* A menu's panel with its top-left corner at 0,0, and the box its shadow
 * reaches, which holds the panel. */
typedef struct {
    slim_rect panel, cast;
} slim_menu_size;

/* Measures `menu` as `slim_menu_draw` draws it. `entries`, unless NULL, has
 * room for a box for each entry: an item's or a label's row, a separator's
 * line. */
slim_menu_size slim_menu_measure(slim_ui *ui, const slim_menu *menu, slim_rect *entries);

/* An open menu with its panel's top-left corner at `origin`, as wide as its
 * widest entry, and the panel's box. The shadow falls outside that box.
 * `highlighted` is the index of the entry under the pointer or the keys, or
 * the one whose submenu is open; -1 for none. A disabled item, a separator and
 * a label are never highlighted.
 *
 * The panel is `id` and each entry the indexed child of it, a box that takes
 * the pointer whether or not it is highlighted. An entry's parts are its
 * children "check", "icon", "label", "shortcut", "reason" and "chevron". */
slim_rect slim_menu_draw(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                         const slim_menu *menu, int highlighted);

/* The two halves of that, for a menu too tall for its screen, which is cut and
 * scrolls. The deck has none, so nothing here has a counterpart there.
 *
 * The panel alone, `panel` its box as cut, with an arrow in the strip at each
 * end that has more beyond it: lucide's chevrons in the menu's own ink, the
 * children "above" and "below" of `id`. */
#define SLIM_MENU_ARROW 20.0f
void slim_menu_draw_panel(slim_display_list *dl, slim_ui *ui, slim_id id, slim_rect panel, bool above,
                          bool below);

/* The entries alone, where `slim_menu_draw` puts them for a panel at `origin`,
 * and that uncut panel's box. The caller cuts them to what shows. */
slim_rect slim_menu_draw_entries(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                                 const slim_menu *menu, int highlighted);

#ifdef __cplusplus
}
#endif

/* ---- Wrapped text ---------------------------------------------------------- */

#ifdef __cplusplus
extern "C" {
#endif

/* How a run of text is set. `line_height` is in points. */
typedef struct {
    const char *family;
    float size;
    int weight;
    float tracking;
    float line_height;
} slim_text_style;

/* One line: its text, without the space it was broken at, and its advance. */
typedef struct {
    const char *text;
    float width;
} slim_wrapped_line;

/* Text broken into lines, and the box they stand in. The lines point into the
 * storage; `slim_wrapped_text_free` frees both. */
typedef struct {
    slim_wrapped_line *lines;
    int count;
    float width, height;
    slim_text_metrics metrics; /* the style's font's, for the baselines */
    char *storage;
} slim_wrapped_text;

/* Breaks `utf8` into lines no wider than `max_width`, where WebKit breaks text
 * with `white-space: pre-line` and `overflow-wrap: anywhere`: runs of white
 * space are one space, a newline always ends its line, and a word too long for
 * a line of its own is broken inside, never within a character. A width of 0
 * or less breaks at newlines alone. The box is as wide as the longest
 * paragraph would be unbroken, up to `max_width`, so text that wraps fills the
 * width it was given, as a CSS box sized by its text does. Empty text has no
 * lines and no box. A soft hyphen may break its word but draws no hyphen.
 * False, with nothing to free, only when storage could not be had. */
bool slim_wrap(slim_ui *ui, const slim_text_style *style, const char *utf8, float max_width,
               slim_wrapped_text *out);
void slim_wrapped_text_free(slim_wrapped_text *text);

/* Draws the lines down from `origin`, the box's top-left corner, each the
 * indexed child of `id`, and returns the box. An empty line draws nothing. */
slim_rect slim_wrapped_text_draw(slim_display_list *dl, slim_id id, slim_point origin,
                                 const slim_text_style *style, slim_color ink,
                                 const slim_wrapped_text *text);

#ifdef __cplusplus
}
#endif

/* ---- Tooltip --------------------------------------------------------------- */

#ifdef __cplusplus
extern "C" {
#endif

/* What happened to a file, as the letter its row starts with: N, M or D. */
typedef enum {
    SLIM_FILE_NEW,
    SLIM_FILE_CHANGED,
    SLIM_FILE_DELETED,
} slim_file_mark;

typedef struct {
    slim_file_mark mark;
    const char *path;
    int added, removed; /* lines */
} slim_tooltip_file;

/* The rows a block of facts is made of. */
typedef enum {
    SLIM_FACT_TITLE,     /* what it is, semibold */
    SLIM_FACT_SECONDARY, /* what is true of it, a step back */
    SLIM_FACT_MONO,      /* a hash or a path, monospace and muted */
    SLIM_FACT_SUMMARY,   /* a line set off from those above it */
    SLIM_FACT_FILES,     /* a list of files: it reads `files`, `file_count` and `more` */
} slim_fact_kind;

typedef struct {
    slim_fact_kind kind;
    const char *text;
    const slim_tooltip_file *files;
    int file_count;
    int more; /* files not listed, said beneath the list; 0: nothing is said */
} slim_fact;

/* What a tooltip holds: text with a shortcut beside it, or, when there are
 * facts, the block of them alone. Text wraps as `slim_wrap` wraps it, so a
 * newline ends its line. */
typedef struct {
    const char *text;
    const char *shortcut; /* as it is shown, "⌘S"; NULL: none */
    const slim_fact *facts;
    int fact_count;
} slim_tooltip;

/* Where a tooltip stands against the part it is for. */
typedef enum {
    SLIM_SIDE_NONE, /* it points at nothing */
    SLIM_SIDE_TOP,
    SLIM_SIDE_RIGHT,
    SLIM_SIDE_BOTTOM,
    SLIM_SIDE_LEFT,
} slim_side;

/* The arrow, which stands on the edge that faces the part: the bottom edge of
 * a tooltip on the part's top. `at` is where its middle is, from the edge's
 * left or top end. With no side there is none. */
typedef struct {
    slim_side side;
    float at;
} slim_tooltip_arrow;

/* How far the arrow reaches out of the bubble, and how wide its base is. */
#define SLIM_TOOLTIP_ARROW_LENGTH 5.0f
#define SLIM_TOOLTIP_ARROW_BASE 10.0f

/* The bubble with its top-left corner at 0,0, and the box that holds it, its
 * shadow and its arrow. */
typedef struct {
    slim_rect bubble, cast;
} slim_tooltip_size;

slim_tooltip_size slim_tooltip_measure(slim_ui *ui, const slim_tooltip *tip, slim_side side);

/* A tooltip with its bubble's top-left corner at `origin`, and the bubble's
 * box, which the shadow and the arrow fall outside.
 *
 * The bubble is `id`, with the children "shadow" and "arrow". Text is the
 * child "text", its lines the indexed children of that, and the badge the
 * child "shortcut", its own child "label" the text in it. Each fact is the
 * indexed child of `id`, and its lines the indexed children of that. A list's
 * files are its indexed children, each with "mark", "path", "added" and
 * "removed", and what it says of the rest is its child "more". */
slim_rect slim_tooltip_draw(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                            const slim_tooltip *tip, slim_tooltip_arrow arrow);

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
