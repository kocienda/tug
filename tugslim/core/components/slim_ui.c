/*
 * slim_ui.c — the primitives' shared reads and arithmetic.
 */
#include "slim_ui.h"

#include <ctype.h>
#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>

static const slim_color kMissing = {1, 0, 1, 1};

void slim_ui_init(slim_ui *ui, const slim_theme *theme, const slim_measurer *measurer) {
    memset(ui, 0, sizeof(*ui));
    ui->theme = theme;
    ui->measurer = measurer;
}

static void note_missing(slim_ui *ui, const char *name) {
    if (ui->missing++ == 0) {
        snprintf(ui->first_missing, sizeof(ui->first_missing), "%s", name);
    }
}

static const slim_token *lookup(slim_ui *ui, const char *fmt, va_list ap, char *name,
                                size_t cap) {
    vsnprintf(name, cap, fmt, ap);
    return slim_token_get(ui->theme, name);
}

slim_color slim_ui_color(slim_ui *ui, const char *fmt, ...) {
    char name[128];
    va_list ap;
    va_start(ap, fmt);
    const slim_token *t = lookup(ui, fmt, ap, name, sizeof(name));
    va_end(ap);
    if (!t || t->kind != SLIM_TOKEN_COLOR) {
        note_missing(ui, name);
        return kMissing;
    }
    return t->color;
}

float slim_ui_number(slim_ui *ui, const char *fmt, ...) {
    char name[128];
    va_list ap;
    va_start(ap, fmt);
    const slim_token *t = lookup(ui, fmt, ap, name, sizeof(name));
    va_end(ap);
    if (!t || (t->kind != SLIM_TOKEN_LENGTH && t->kind != SLIM_TOKEN_NUMBER)) {
        note_missing(ui, name);
        return 0;
    }
    return t->number;
}

const char *slim_ui_string(slim_ui *ui, const char *name) {
    const slim_token *t = slim_token_get(ui->theme, name);
    if (!t || t->kind != SLIM_TOKEN_STRING) {
        note_missing(ui, name);
        return "system";
    }
    return t->string;
}

slim_shadow slim_ui_shadow(slim_ui *ui, const char *name, slim_rect rect, float radius) {
    slim_shadow s = {.rect = rect, .radius = radius};
    const slim_token *t = slim_token_get(ui->theme, name);
    if (!t || t->kind != SLIM_TOKEN_SHADOW ||
        sscanf(t->string, "%f %f %f %f", &s.offset.x, &s.offset.y, &s.blur, &s.spread) != 4) {
        note_missing(ui, name);
        return s;
    }
    s.color = t->color;
    return s;
}

const char *slim_ui_sans(slim_ui *ui) {
    return slim_ui_string(ui, "tug-font-family-sans");
}

const char *slim_ui_button_radius(slim_size size) {
    switch (size) {
    case SLIM_SIZE_2XS:
        return "tug-radius-sm";
    case SLIM_SIZE_XS:
        return "tug-radius-md";
    default:
        return "tug-radius-lg";
    }
}

const char *slim_ui_pointer_state(slim_pointer pointer) {
    switch (pointer) {
    case SLIM_POINTER_HOVER:
        return "hover";
    case SLIM_POINTER_ACTIVE:
        return "active";
    default:
        return "rest";
    }
}

slim_text_metrics slim_ui_measure(slim_ui *ui, const char *family, float size, int weight,
                                  float tracking, const char *utf8) {
    if (!ui->measurer || !ui->measurer->measure) {
        return (slim_text_metrics){0, size * 0.8f, size * 0.2f, 0, 0};
    }
    slim_text_metrics m =
        ui->measurer->measure(ui->measurer->ctx, family, size, weight, tracking, utf8);
    /* A box sized by its text holds the width in layout units, rounded up:
     * "Month" at 37.739 makes a box 37.75 wide. */
    m.advance = m.width;
    m.width = ceilf(m.width * 64) / 64;
    return m;
}

slim_color slim_mix(slim_color a, float p, slim_color b) {
    float q = 1 - p;
    float alpha = a.a * p + b.a * q;
    if (alpha <= 0) {
        return (slim_color){0, 0, 0, 0};
    }
    return (slim_color){
        (a.r * a.a * p + b.r * b.a * q) / alpha,
        (a.g * a.a * p + b.g * b.a * q) / alpha,
        (a.b * a.a * p + b.b * b.a * q) / alpha,
        alpha,
    };
}

float slim_normal_line_height(slim_text_metrics m) {
    return roundf(m.ascent) + roundf(m.descent) + roundf(m.leading);
}

float slim_layout_unit(float v) {
    return truncf(v * 64) / 64;
}

slim_point slim_layout_point(slim_point p) {
    return (slim_point){slim_layout_unit(p.x), slim_layout_unit(p.y)};
}

float slim_baseline_in(float top, float line_height, slim_text_metrics m) {
    return top + (line_height - (m.ascent + m.descent)) / 2 + m.ascent;
}

float slim_centred_text_x(float span_x, slim_text_metrics m) {
    return span_x + (m.width - m.advance) / 2;
}

void slim_upper_ascii(char *dst, size_t cap, const char *src) {
    size_t i = 0;
    for (; src[i] && i + 1 < cap; i++) {
        dst[i] = (char)toupper((unsigned char)src[i]);
    }
    dst[i] = 0;
}

const char *slim_size_name(slim_size size) {
    static const char *const names[] = {"2xs", "xs", "sm", "md", "lg", "xl", "2xl"};
    return (unsigned)size < sizeof(names) / sizeof(names[0]) ? names[size] : "md";
}

const char *slim_emphasis_name(slim_emphasis emphasis) {
    static const char *const names[] = {"filled", "outlined", "ghost", "tinted"};
    return (unsigned)emphasis < 4 ? names[emphasis] : "outlined";
}

const char *slim_role_name(slim_role role) {
    static const char *const names[] = {"accent", "action", "agent", "data", "danger"};
    return (unsigned)role < 5 ? names[role] : "action";
}

const char *slim_validation_name(slim_validation validation) {
    static const char *const names[] = {"default", "invalid", "valid", "warning"};
    return (unsigned)validation < 4 ? names[validation] : "default";
}
