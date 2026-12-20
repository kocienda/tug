/*
 * slak_input.c — the pointer and key rules of a slak surface, with no window.
 */
#include "slak_input.h"

#include <math.h>

int slak_hit_index(const slim_rect *rects, int count, slim_point p) {
    for (int i = count - 1; i >= 0; i--) {
        const slim_rect *r = &rects[i];
        if (p.x >= r->x && p.x < r->x + r->w && p.y >= r->y && p.y < r->y + r->h) {
            return i;
        }
    }
    return -1;
}

slim_pointer slak_pointer_state(int index, int hovered, int pressed) {
    if (index < 0) {
        return SLIM_POINTER_REST;
    }
    if (pressed >= 0) {
        return pressed == index && hovered == index ? SLIM_POINTER_ACTIVE : SLIM_POINTER_REST;
    }
    return hovered == index ? SLIM_POINTER_HOVER : SLIM_POINTER_REST;
}

int slak_release_target(int hovered, int pressed) {
    return pressed >= 0 && hovered == pressed ? pressed : -1;
}

int slak_focus_step(int current, int count, bool backward) {
    if (count <= 0) {
        return -1;
    }
    if (current < 0 || current >= count) {
        return backward ? count - 1 : 0;
    }
    int next = backward ? current - 1 : current + 1;
    return next >= 0 && next < count ? next : -1;
}

int slak_cursor_move(int cursor, int count, slak_move move) {
    if (count <= 0) {
        return -1;
    }
    switch (move) {
    case SLAK_MOVE_HOME:
        return 0;
    case SLAK_MOVE_END:
        return count - 1;
    case SLAK_MOVE_UP:
        if (cursor < 0 || cursor >= count) {
            return count - 1;
        }
        return cursor > 0 ? cursor - 1 : 0;
    case SLAK_MOVE_DOWN:
        if (cursor < 0 || cursor >= count) {
            return 0;
        }
        return cursor < count - 1 ? cursor + 1 : count - 1;
    }
    return cursor;
}

bool slak_glide_scroll(slak_glide *g, unsigned phase, unsigned momentum_phase) {
    if (phase & (SLAK_PHASE_BEGAN | SLAK_PHASE_CHANGED)) {
        /* The fingers are moving: a new gesture, and any glide is over. */
        g->gliding = false;
        g->stopped = false;
        return true;
    }
    if (phase != SLAK_PHASE_NONE) {
        /* A touch that has not moved (MayBegin), or the fingers' run
         * ending: the glide, if one runs, is unchanged. A click begins as
         * such a touch, before its press arrives. */
        return true;
    }
    if (momentum_phase & (SLAK_PHASE_ENDED | SLAK_PHASE_CANCELLED)) {
        g->gliding = false;
        g->stopped = false;
        return true;
    }
    if (momentum_phase & (SLAK_PHASE_BEGAN | SLAK_PHASE_CHANGED | SLAK_PHASE_STATIONARY)) {
        g->gliding = true;
        return !g->stopped;
    }
    /* A wheel with no phases: a legacy mouse, which never glides. */
    g->stopped = false;
    return true;
}

bool slak_glide_press(slak_glide *g) {
    if (!g->gliding) {
        return false;
    }
    g->stopped = true;
    return true;
}

static bool same_rect(slim_rect a, slim_rect b) {
    return fabsf(a.x - b.x) < 0.5f && fabsf(a.y - b.y) < 0.5f && fabsf(a.w - b.w) < 0.5f &&
           fabsf(a.h - b.h) < 0.5f;
}

float slak_box_radius(const slim_display_list *list, slim_rect box) {
    for (size_t i = 0; i < list->count; i++) {
        const slim_element *e = &list->elements[i];
        if (e->kind == SLIM_EL_QUAD && same_rect(e->quad.rect, box)) {
            return e->quad.radii.tl;
        }
    }
    return SLAK_FOCUS_RING_RADIUS;
}

slim_rect slak_focus_ring_rect(slim_rect box) {
    float out = SLAK_FOCUS_RING_OFFSET + SLAK_FOCUS_RING_WIDTH;
    return (slim_rect){box.x - out, box.y - out, box.w + 2 * out, box.h + 2 * out};
}

bool slak_focus_ring_draw(slim_display_list *dl, slim_id id, float w, float h, float radius,
                          slim_color color) {
    /* The outline's inner edge curves at the box's radius grown by the
     * offset, and its outer edge, which is this quad's, by the width too. A
     * square box keeps a square ring, as an outline around one does. */
    float outer = radius > 0 ? radius + SLAK_FOCUS_RING_OFFSET + SLAK_FOCUS_RING_WIDTH : 0;
    slim_quad ring = {.rect = {0, 0, w, h},
                      .radii = slim_radius(outer),
                      .border_width = SLAK_FOCUS_RING_WIDTH,
                      .border = color};
    return slim_dl_quad(dl, id, &ring);
}

slim_rect slak_focus_caret_rect(slim_rect row) {
    return (slim_rect){row.x, row.y, SLAK_FOCUS_CARET_WIDTH, row.h};
}
