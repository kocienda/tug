/*
 * slim_menu.c — an open menu: the panel, styled by tug-menu.css, and what the
 * deck puts in it, TugMenuItemContent in tug-popup-menu.tsx.
 *
 * The panel is border-box and as wide as its widest entry: the overlay
 * surface inside a 1px border, the md radius, the overlay shadow, and xs of
 * padding. Its entries are blocks down its content box.
 *
 * An item is a row padded xs by sm, its parts centred on its height with sm
 * between them: a 14px check column, a 16px icon box, the label, then the
 * shortcut, the reason and the chevron. The label takes the room to spare,
 * so what follows it stands at the right. The highlight is the selection's
 * fill and ink; the shortcut, the reason and the chevron keep their own
 * subtle ink on it. A disabled item is at half opacity and is never
 * highlighted.
 *
 * A section label is a row of the same padding in the xs size and the subtle
 * ink, with an icon box when it has one. A separator is a 1px line across the
 * padding box, xs clear above and below; the margins of two that meet
 * collapse, as CSS collapses them.
 */
#include "slim_icons.h"
#include "slim_shadow.h"
#include "slim_ui.h"

#include <math.h>

static const float kBorder = 1, kCheck = 14, kIconBox = 16, kIcon = 12, kChevron = 12;
static const float kDisabledOpacity = 0.5f;

/* What every entry is laid out by. */
typedef struct {
    const char *family;
    float gap, pad_block, pad_inline;
    float size, small;
    int weight, label_weight;
} menu_type;

static menu_type type_of(slim_ui *ui) {
    return (menu_type){
        .family = slim_ui_sans(ui),
        .gap = slim_ui_number(ui, "tug-space-sm"),
        .pad_block = slim_ui_number(ui, "tug-space-xs"),
        .pad_inline = slim_ui_number(ui, "tug-space-sm"),
        .size = slim_ui_number(ui, "tug-font-size-sm"),
        .small = slim_ui_number(ui, "tug-font-size-xs"),
        .weight = (int)slim_ui_number(ui, "tug-font-weight-regular"),
        .label_weight = (int)slim_ui_number(ui, "tug-font-weight-medium"),
    };
}

/* One line of text in an entry; absent when `text` is NULL. */
typedef struct {
    const char *text;
    float size;
    int weight;
    slim_text_metrics m;
    float height;
} menu_line;

static menu_line line_of(slim_ui *ui, const menu_type *t, const char *text, float size, int weight) {
    menu_line l = {.text = text, .size = size, .weight = weight};
    if (text) {
        l.m = slim_ui_measure(ui, t->family, size, weight, 0, text);
        l.height = slim_normal_line_height(l.m);
    }
    return l;
}

/* An entry's parts, and the box they need. */
typedef struct {
    menu_line label, shortcut, reason;
    bool check, icon, chevron;
    float width, height;
} menu_row;

static menu_row row_of(slim_ui *ui, const menu_type *t, const slim_menu_item *item) {
    menu_row r = {0};
    if (item->kind == SLIM_MENU_SEPARATOR) {
        r.height = 1;
        return r;
    }
    const char *label = item->label ? item->label : "";
    r.icon = slim_icon_named(item->icon) != NULL;
    if (item->kind == SLIM_MENU_LABEL) {
        r.label = line_of(ui, t, label, t->small, t->label_weight);
    } else {
        r.label = line_of(ui, t, label, t->size, t->weight);
        r.shortcut = line_of(ui, t, item->shortcut, t->small, t->weight);
        r.reason = line_of(ui, t, item->disabled ? item->reason : NULL, t->small, t->weight);
        r.check = item->check != SLIM_MENU_CHECK_NONE;
        r.chevron = item->submenu != NULL;
    }
    float w = r.label.m.width, h = r.label.height;
    if (r.check) {
        w += kCheck + t->gap;
        h = fmaxf(h, kCheck);
    }
    if (r.icon) {
        w += kIconBox + t->gap;
        h = fmaxf(h, kIconBox);
    }
    if (r.shortcut.text) {
        w += t->gap + r.shortcut.m.width;
        h = fmaxf(h, r.shortcut.height);
    }
    if (r.reason.text) {
        w += t->gap + r.reason.m.width;
        h = fmaxf(h, r.reason.height);
    }
    if (r.chevron) {
        w += t->gap + kChevron;
        h = fmaxf(h, kChevron);
    }
    r.width = w + 2 * t->pad_inline;
    r.height = h + 2 * t->pad_block;
    return r;
}

/* The top of something `h` tall centred on a row's `box`. */
static float centred(slim_rect box, const menu_type *t, float h) {
    return box.y + t->pad_block + slim_layout_unit((box.h - 2 * t->pad_block - h) / 2);
}

static void draw_line(slim_display_list *dl, slim_id id, const menu_type *t, slim_rect box, float x,
                      const menu_line *l, slim_color ink) {
    slim_point at = {x, slim_baseline_in(centred(box, t, l->height), l->height, l->m)};
    slim_dl_text(dl, id, at, t->family, l->size, l->weight, ink, l->text);
}

/* A row's parts, in `box`. `ink` is the row's own and `subtle` the shortcut's,
 * the reason's and the chevron's. */
static void draw_parts(slim_display_list *dl, slim_id id, const menu_type *t, slim_rect box,
                       const menu_row *r, const slim_menu_item *item, slim_color ink,
                       slim_color subtle) {
    float x = box.x + t->pad_inline;
    if (r->check) {
        if (item->check == SLIM_MENU_CHECK_ON) {
            slim_rect mark = {x, centred(box, t, kCheck), kCheck, kCheck};
            slim_dl_icon(dl, slim_id_child(id, "check"), mark, "Check", SLIM_ICON_STROKE, ink);
        }
        x += kCheck + t->gap;
    }
    if (r->icon) {
        /* At the box's left, and centred up and down in it. */
        const float size = item->icon_size > 0 ? item->icon_size : kIcon;
        slim_rect mark = {x, centred(box, t, kIconBox) + slim_layout_unit((kIconBox - size) / 2), size,
                          size};
        slim_dl_icon(dl, slim_id_child(id, "icon"), mark, item->icon, SLIM_ICON_STROKE, ink);
        x += kIconBox + t->gap;
    }
    draw_line(dl, slim_id_child(id, "label"), t, box, x, &r->label, ink);
    /* What follows the label, from the right. */
    x = box.x + box.w - t->pad_inline;
    if (r->chevron) {
        x -= kChevron;
        slim_rect mark = {x, centred(box, t, kChevron), kChevron, kChevron};
        slim_dl_icon(dl, slim_id_child(id, "chevron"), mark, "ChevronRight", SLIM_ICON_STROKE, subtle);
        x -= t->gap;
    }
    if (r->reason.text) {
        x -= r->reason.m.width;
        draw_line(dl, slim_id_child(id, "reason"), t, box, x, &r->reason, subtle);
        x -= t->gap;
    }
    if (r->shortcut.text) {
        x -= r->shortcut.m.width;
        draw_line(dl, slim_id_child(id, "shortcut"), t, box, x, &r->shortcut, subtle);
    }
}

/* The panel at `origin`, sized by its entries. */
static slim_rect panel_of(slim_ui *ui, const menu_type *t, slim_point origin, const slim_menu *menu,
                          float clear) {
    float content_w = 0, content_h = 0;
    for (int i = 0; i < menu->count; i++) {
        const menu_row r = row_of(ui, t, &menu->items[i]);
        const bool line = menu->items[i].kind == SLIM_MENU_SEPARATOR;
        const bool after_line = i > 0 && menu->items[i - 1].kind == SLIM_MENU_SEPARATOR;
        content_w = fmaxf(content_w, r.width);
        content_h += r.height + (line ? clear * (after_line ? 1 : 2) : 0);
    }
    const float around = 2 * (slim_ui_number(ui, "tug-space-xs") + kBorder);
    return (slim_rect){origin.x, origin.y, content_w + around, content_h + around};
}

/* Entry `i`'s box in `panel`, `height` tall, with `*y` the end of the entry
 * before it, which moves to the end of this one. */
static slim_rect entry_box(const slim_menu *menu, int i, slim_rect panel, float pad, float clear,
                           float height, float *y) {
    if (menu->items[i].kind == SLIM_MENU_SEPARATOR) {
        if (i == 0 || menu->items[i - 1].kind != SLIM_MENU_SEPARATOR) {
            *y += clear;
        }
        const slim_rect line = {panel.x + kBorder, *y, panel.w - 2 * kBorder, height};
        *y += height + clear;
        return line;
    }
    const slim_rect box = {panel.x + kBorder + pad, *y, panel.w - 2 * (kBorder + pad), height};
    *y += height;
    return box;
}

static slim_shadow shadow_of(slim_ui *ui, slim_rect panel) {
    return slim_ui_shadow(ui, "tugx-menu-shadow", panel, slim_ui_number(ui, "tug-radius-md"));
}

slim_menu_size slim_menu_measure(slim_ui *ui, const slim_menu *menu, slim_rect *entries) {
    const menu_type t = type_of(ui);
    const float pad = slim_ui_number(ui, "tug-space-xs");
    const slim_rect panel = panel_of(ui, &t, (slim_point){0, 0}, menu, pad);
    float y = kBorder + pad;
    for (int i = 0; entries && i < menu->count; i++) {
        entries[i] = entry_box(menu, i, panel, pad, pad, row_of(ui, &t, &menu->items[i]).height, &y);
    }
    slim_menu_size size = {.panel = panel, .cast = panel};
    const slim_shadow shadow = shadow_of(ui, panel);
    slim_shadow_mask mask;
    if (slim_shadow_mask_of(&mask, &shadow, 1)) {
        size.cast = (slim_rect){mask.x, mask.y, (float)mask.w, (float)mask.h};
    }
    return size;
}

/* The arrow of a cut menu's end, in the middle of its strip at `top`. */
static void draw_arrow(slim_display_list *dl, slim_ui *ui, slim_id id, slim_rect panel, float top,
                       const char *icon) {
    const slim_rect mark = {panel.x + slim_layout_unit((panel.w - kChevron) / 2),
                            top + slim_layout_unit((SLIM_MENU_ARROW - kChevron) / 2), kChevron, kChevron};
    slim_dl_icon(dl, id, mark, icon, SLIM_ICON_STROKE, slim_ui_color(ui, "tugx-menu-fg"));
}

void slim_menu_draw_panel(slim_display_list *dl, slim_ui *ui, slim_id id, slim_rect panel, bool above,
                          bool below) {
    const float radius = slim_ui_number(ui, "tug-radius-md");
    const slim_shadow shadow = shadow_of(ui, panel);
    slim_dl_shadow(dl, slim_id_child(id, "shadow"), &shadow);
    const slim_color ground = slim_ui_color(ui, "tugx-menu-bg");
    const slim_quad q = {
        .rect = panel,
        .radii = slim_radius(radius),
        .fill = ground,
        .fill_end = ground,
        .border_width = kBorder,
        .border = slim_ui_color(ui, "tugx-menu-border"),
    };
    slim_dl_quad(dl, id, &q);
    if (above) {
        draw_arrow(dl, ui, slim_id_child(id, "above"), panel, panel.y, "ChevronUp");
    }
    if (below) {
        draw_arrow(dl, ui, slim_id_child(id, "below"), panel, panel.y + panel.h - SLIM_MENU_ARROW, "ChevronDown");
    }
}

slim_rect slim_menu_draw_entries(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                                 const slim_menu *menu, int highlighted) {
    origin = slim_layout_point(origin);
    const menu_type t = type_of(ui);
    const float pad = slim_ui_number(ui, "tug-space-xs"), clear = pad;
    const slim_rect panel = panel_of(ui, &t, origin, menu, clear);
    const slim_color edge = slim_ui_color(ui, "tugx-menu-border");
    const slim_color ink = slim_ui_color(ui, "tugx-menu-fg");
    const slim_color selected = slim_ui_color(ui, "tug7-surface-selection-primary-normal-selected-rest");
    const slim_color selected_ink = slim_ui_color(ui, "tug7-element-selection-text-normal-selected-rest");
    const slim_color meta = slim_ui_color(ui, "tugx-menu-item-meta");
    const slim_color shortcut = slim_ui_color(ui, "tugx-menu-item-shortcut");
    const slim_color chevron = slim_ui_color(ui, "tugx-menu-item-chevron");
    float y = panel.y + kBorder + pad;
    for (int i = 0; i < menu->count; i++) {
        const slim_menu_item *item = &menu->items[i];
        const slim_id at = slim_id_index(id, (uint32_t)i);
        const menu_row r = row_of(ui, &t, item);
        const slim_rect box = entry_box(menu, i, panel, pad, clear, r.height, &y);
        if (item->kind == SLIM_MENU_SEPARATOR) {
            slim_dl_quad(dl, at, &(slim_quad){.rect = box, .fill = edge, .fill_end = edge});
            continue;
        }
        if (item->kind == SLIM_MENU_LABEL) {
            slim_dl_quad(dl, at, &(slim_quad){.rect = box});
            draw_parts(dl, at, &t, box, &r, item, meta, meta);
            continue;
        }
        const bool lit = i == highlighted && !item->disabled;
        const slim_color fill = lit ? selected : (slim_color){0, 0, 0, 0};
        const slim_quad row = {.rect = box,
                               .radii = slim_radius(slim_ui_number(ui, "tug-radius-sm")),
                               .fill = fill,
                               .fill_end = fill};
        /* `opacity` fades the row and everything in it together. */
        if (item->disabled) {
            slim_dl_group_begin(dl, at, kDisabledOpacity);
        }
        slim_dl_quad(dl, at, &row);
        draw_parts(dl, at, &t, box, &r, item, lit ? selected_ink : ink,
                   item->submenu ? chevron : shortcut);
        if (item->disabled) {
            slim_dl_group_end(dl, at);
        }
    }
    return panel;
}

slim_rect slim_menu_draw(slim_display_list *dl, slim_ui *ui, slim_id id, slim_point origin,
                         const slim_menu *menu, int highlighted) {
    const menu_type t = type_of(ui);
    const slim_rect panel =
        panel_of(ui, &t, slim_layout_point(origin), menu, slim_ui_number(ui, "tug-space-xs"));
    slim_menu_draw_panel(dl, ui, id, panel, false, false);
    return slim_menu_draw_entries(dl, ui, id, origin, menu, highlighted);
}
