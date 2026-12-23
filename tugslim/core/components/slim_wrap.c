/*
 * slim_wrap.c — text broken into lines for a width, as WebKit breaks it.
 *
 * Where a line may break is decided a pair of characters at a time. After
 * white space it always may. Between two ASCII characters WebKit answers from
 * a table of its own and not from Unicode's rules, which is why a path never
 * breaks after a slash in the deck; `ascii_break` is that table, read out of
 * WebKit by laying out every pair at no width. Any other pair is Unicode's to
 * decide, and the measurer is asked, since it stands on the system's text
 * libraries.
 */
#include <math.h>
#include <stdlib.h>
#include <string.h>

#include "slim_ui.h"

static bool is_digit(char c) { return c >= '0' && c <= '9'; }

static bool is_letter(char c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'); }

static bool is_ascii(char c) { return (unsigned char)c < 0x80; }

/* The white space that collapses. A no-break space is not among it, and a
 * carriage return is, so a file's CRLF is one break. */
static bool is_space(char c) { return c == ' ' || c == '\t' || c == '\r'; }

/* Whether a line may break between `a` and `b`, neither white space, with
 * `before` standing ahead of `a` (0 at the start). */
static bool ascii_break(char before, char a, char b) {
    if (a == '-') {
        /* After a letter or a digit it joins two words; elsewhere it may be
         * a minus sign, which stays with its number. */
        return is_digit(b) ? is_letter(before) || is_digit(before) : b != ',' && b != '.';
    }
    if (a == '?') {
        return !strchr("!\"'),./:;]}", b);
    }
    return strchr("!\"#%&)*+,.:;=>\\]|}~", a) && strchr("(<[{", b);
}

/* Marks where the collapsed text's lines may break and its characters start. */
static void find_breaks(const slim_measurer *measurer, const char *text, size_t length, uint8_t *marks) {
    bool ascii = true;
    memset(marks, 0, length);
    for (size_t i = 0; i < length; i++) {
        ascii = ascii && is_ascii(text[i]);
    }
    if (ascii || !measurer || !measurer->breaks ||
        !measurer->breaks(measurer->ctx, text, length, marks)) {
        /* With nothing to ask, a character is a code point. */
        for (size_t i = 0; i < length; i++) {
            marks[i] = ((unsigned char)text[i] & 0xC0) == 0x80 ? 0 : SLIM_BREAK_CHARACTER;
        }
    }
    for (size_t i = 1; i < length; i++) {
        const char a = text[i - 1], b = text[i];
        bool may;
        if (b == ' ' || b == '\n') {
            may = false;
        } else if (a == ' ' || a == '\n') {
            may = true;
        } else if (is_ascii(a) && is_ascii(b)) {
            may = ascii_break(i > 1 ? text[i - 2] : 0, a, b);
        } else {
            continue;
        }
        marks[i] = (uint8_t)((marks[i] & ~SLIM_BREAK_LINE) | (may ? SLIM_BREAK_LINE : 0));
    }
}

/* `utf8` with each run of white space made one space and none left at either
 * end of a paragraph. Returns the length. */
static size_t collapse(char *out, const char *utf8) {
    size_t n = 0;
    bool space = false;
    for (const char *c = utf8; *c; c++) {
        if (is_space(*c)) {
            space = true;
            continue;
        }
        if (space && *c != '\n' && n > 0 && out[n - 1] != '\n') {
            out[n++] = ' ';
        }
        space = false;
        out[n++] = *c;
    }
    out[n] = 0;
    return n;
}

typedef struct {
    slim_ui *ui;
    const slim_text_style *style;
    const char *text;
    const uint8_t *marks;
    char *run; /* room for the whole text, to end a measured run in */
    float space;
} wrapper;

/* The advance of the text from `from` to `to`, shaped alone. */
static float run_advance(const wrapper *w, size_t from, size_t to) {
    memcpy(w->run, w->text + from, to - from);
    w->run[to - from] = 0;
    return slim_ui_measure(w->ui, w->style->family, w->style->size, w->style->weight, w->style->tracking,
                           w->run)
        .advance;
}

/* Where the line that starts at `from` ends, in a paragraph that ends at
 * `end`, with its advance in `width`: at the last break that leaves it inside
 * `limit`, or, when its first piece is too long alone, after the last
 * character that fits. It always takes one character, so every line gets
 * somewhere.
 *
 * A line's advance is the sum of its pieces', each shaped alone, as WebKit
 * lays text out, so a kern across a place a line may break is not counted. A
 * kern between a word and the space after it is. */
static size_t line_end(const wrapper *w, size_t from, size_t end, float limit, float *width) {
    size_t best = from;
    float before = 0;
    *width = 0;
    for (size_t i = from + 1; i <= end; i++) {
        if (i < end && !(w->marks[i] & SLIM_BREAK_LINE)) {
            continue;
        }
        const bool spaced = w->text[i - 1] == ' ';
        const float piece = run_advance(w, best, i);
        const float bare = spaced ? piece - w->space : piece;
        if (before + bare > limit) {
            break;
        }
        *width = before + bare;
        before += piece;
        best = i;
    }
    if (best > from || from == end) {
        return best;
    }
    for (size_t i = from + 1; i < end; i++) {
        if (!(w->marks[i] & SLIM_BREAK_CHARACTER)) {
            continue;
        }
        const float piece = run_advance(w, from, i);
        if (best > from && piece > limit) {
            break;
        }
        *width = piece;
        best = i;
        if (piece > limit) {
            break;
        }
    }
    if (best == from) { /* one character is all there is */
        *width = run_advance(w, from, end);
        best = end;
    }
    return best;
}

/* Adds the line from `from` to `to`, its text put at the end of the storage
 * without the space it was broken at. */
static bool add_line(slim_wrapped_text *out, const wrapper *w, size_t from, size_t to, float width,
                     size_t *used, size_t *capacity) {
    if ((size_t)out->count == *capacity) {
        const size_t room = *capacity ? *capacity * 2 : 8;
        slim_wrapped_line *lines = realloc(out->lines, room * sizeof(*lines));
        if (!lines) {
            return false;
        }
        out->lines = lines;
        *capacity = room;
    }
    while (to > from && w->text[to - 1] == ' ') {
        to--;
    }
    char *text = out->storage + *used;
    memcpy(text, w->text + from, to - from);
    text[to - from] = 0;
    *used += to - from + 1;
    out->lines[out->count++] = (slim_wrapped_line){.text = text, .width = width};
    /* Added a line at a time, as WebKit adds them, so the sum is its sum. */
    out->height += w->style->line_height;
    return true;
}

bool slim_wrap(slim_ui *ui, const slim_text_style *style, const char *utf8, float max_width,
               slim_wrapped_text *out) {
    memset(out, 0, sizeof(*out));
    const size_t room = utf8 ? strlen(utf8) : 0;
    if (room == 0) {
        return true;
    }
    char *text = malloc(room + 1), *run = malloc(room + 1);
    uint8_t *marks = malloc(room);
    /* A line of no more than each character, and an end for each. */
    out->storage = malloc(2 * room + 2);
    bool ok = text && run && marks && out->storage;
    if (ok) {
        const size_t length = collapse(text, utf8);
        out->metrics = slim_ui_measure(ui, style->family, style->size, style->weight, style->tracking, " ");
        const wrapper w = {ui, style, text, marks, run, out->metrics.advance};
        /* A line may be over by less than a layout unit, as in WebKit. */
        const float limit = max_width > 0 ? slim_layout_unit(max_width) + 1 / 64.0f : INFINITY;
        size_t used = 0, capacity = 0;
        find_breaks(ui->measurer, text, length, marks);
        /* A break at the very end ends its line and starts none. */
        for (size_t from = 0; ok && from < length;) {
            const char *newline = memchr(text + from, '\n', length - from);
            const size_t end = newline ? (size_t)(newline - text) : length;
            float width;
            line_end(&w, from, end, INFINITY, &width);
            out->width = fmaxf(out->width, ceilf(width * 64) / 64);
            do {
                const size_t to = line_end(&w, from, end, limit, &width);
                ok = add_line(out, &w, from, to, width, &used, &capacity);
                from = to;
            } while (ok && from < end);
            from = end + 1;
        }
        if (max_width > 0) {
            out->width = fminf(out->width, slim_layout_unit(max_width));
        }
        out->height = slim_layout_unit(out->height);
    }
    free(text);
    free(run);
    free(marks);
    if (!ok) {
        slim_wrapped_text_free(out);
    }
    return ok;
}

void slim_wrapped_text_free(slim_wrapped_text *text) {
    free(text->lines);
    free(text->storage);
    memset(text, 0, sizeof(*text));
}

slim_rect slim_wrapped_text_draw(slim_display_list *dl, slim_id id, slim_point origin,
                                 const slim_text_style *style, slim_color ink,
                                 const slim_wrapped_text *text) {
    const slim_point at = slim_layout_point(origin);
    float top = at.y;
    for (int i = 0; i < text->count; i++) {
        if (text->lines[i].text[0]) {
            slim_dl_text_tracked(dl, slim_id_index(id, (uint32_t)i),
                                 (slim_point){at.x, slim_baseline_in(top, style->line_height, text->metrics)},
                                 style->family, style->size, style->weight, style->tracking, ink,
                                 text->lines[i].text);
        }
        top += style->line_height;
    }
    return (slim_rect){at.x, at.y, text->width, text->height};
}
