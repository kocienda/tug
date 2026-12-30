#include "line.h"

#include <errno.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static bool is_name_byte(char byte) {
    return (byte >= 'a' && byte <= 'z') || byte == '_';
}

static bool is_name(const char *text, size_t length) {
    for (size_t i = 0; i < length; i++) {
        if (!is_name_byte(text[i])) return false;
    }
    return length > 0;
}

// The bytes that are never written as themselves in a value.
static bool is_escaped(unsigned char byte) {
    return byte <= ' ' || byte == '%' || byte == '=' || byte == 0x7f;
}

static int hex_digit(char byte) {
    if (byte >= '0' && byte <= '9') return byte - '0';
    if (byte >= 'A' && byte <= 'F') return byte - 'A' + 10;
    if (byte >= 'a' && byte <= 'f') return byte - 'a' + 10;
    return -1;
}

// Undoes the escapes in place, since the text never grows. `strict` refuses the
// bytes that should have been escaped.
static bool unescape(char *text, size_t *length, bool strict) {
    size_t to = 0;
    for (size_t from = 0; from < *length; from++) {
        char byte = text[from];
        if (byte == '%') {
            if (*length - from < 3) return false;
            int high = hex_digit(text[from + 1]);
            int low = hex_digit(text[from + 2]);
            if (high < 0 || low < 0) return false;
            byte = (char)(high * 16 + low);
            from += 2;
        } else if (strict && is_escaped((unsigned char)byte)) {
            return false;
        }
        text[to++] = byte;
    }
    *length = to;
    return true;
}

// Reads one `key=value` of `length` bytes. The byte after it is the space or the
// newline that ended it, which becomes the zero after the value.
static bool read_word(struct line_word *word, char *text, size_t length) {
    char *equals = memchr(text, '=', length);
    if (equals == NULL || !is_name(text, (size_t)(equals - text))) return false;
    *equals = '\0';
    word->key = text;
    word->value = equals + 1;
    word->length = length - (size_t)(word->value - text);
    if (!unescape(word->value, &word->length, true)) return false;
    word->value[word->length] = '\0';
    return true;
}

bool line_read(struct line *line, char *text, size_t length, struct line_word *words, size_t room) {
    if (length == 0 || text[length - 1] != '\n') return false;
    char *end = text + length - 1;

    char *space = memchr(text, ' ', (size_t)(end - text));
    char *stop = space != NULL ? space : end;
    if (!is_name(text, (size_t)(stop - text))) return false;
    *stop = '\0';

    *line = (struct line){.verb = text, .words = words};
    while (stop < end) {
        char *start = stop + 1;
        space = memchr(start, ' ', (size_t)(end - start));
        stop = space != NULL ? space : end;
        if (line->count == room) return false;
        if (!read_word(&words[line->count], start, (size_t)(stop - start))) return false;
        line->count++;
    }
    return true;
}

enum line_state line_length(const char *bytes, size_t count, size_t most, size_t *length) {
    size_t seen = count < most ? count : most;
    const char *newline = memchr(bytes, '\n', seen);
    if (newline != NULL) {
        *length = (size_t)(newline - bytes) + 1;
        return LINE_WHOLE;
    }
    return seen == most ? LINE_LONG : LINE_PART;
}

struct line_word *line_find(const struct line *line, const char *key) {
    for (size_t i = line->count; i > 0; i--) {
        if (strcmp(line->words[i - 1].key, key) == 0) return &line->words[i - 1];
    }
    return NULL;
}

bool line_text(const struct line *line, const char *key, const char **value) {
    const struct line_word *word = line_find(line, key);
    if (word == NULL || strlen(word->value) != word->length) return false;
    *value = word->value;
    return true;
}

// Digits, with a minus before them and, when `point`, a part after a point. The
// C library's own readers take a good deal more: spaces, `0x`, `inf`, `1e9`.
static bool is_number(const char *text, bool point) {
    const char *digits = "0123456789";
    if (*text == '-') text++;
    size_t whole = strspn(text, digits);
    if (whole == 0) return false;
    text += whole;
    if (point && *text == '.') {
        size_t part = strspn(text + 1, digits);
        if (part == 0) return false;
        text += 1 + part;
    }
    return *text == '\0';
}

bool line_whole(const struct line *line, const char *key, long *value) {
    const char *text;
    if (!line_text(line, key, &text) || !is_number(text, false)) return false;
    int before = errno;
    errno = 0;
    long number = strtol(text, NULL, 10);
    bool good = errno == 0;
    errno = before;
    if (good) *value = number;
    return good;
}

bool line_real(const struct line *line, const char *key, double *value) {
    const char *text;
    if (!line_text(line, key, &text) || !is_number(text, true)) return false;
    int before = errno;
    double number = strtod(text, NULL);
    errno = before;
    if (!isfinite(number)) return false;
    *value = number;
    return true;
}

bool line_yes(const struct line *line, const char *key, bool *value) {
    const char *text;
    if (!line_text(line, key, &text)) return false;
    bool yes = strcmp(text, "yes") == 0;
    if (!yes && strcmp(text, "no") != 0) return false;
    *value = yes;
    return true;
}

struct line_parts line_parts(const struct line_word *word) {
    return (struct line_parts){.next = word->value, .left = word->length};
}

bool line_part(struct line_parts *parts, char **part, size_t *length) {
    if (parts->next == NULL) return false;
    char *start = parts->next;
    char *colon = memchr(start, ':', parts->left);
    size_t size = colon != NULL ? (size_t)(colon - start) : parts->left;
    if (colon != NULL) {
        parts->next = colon + 1;
        parts->left -= size + 1;
    } else {
        *parts = (struct line_parts){0};
    }
    if (!unescape(start, &size, false)) {
        *parts = (struct line_parts){0};
        return false;
    }
    // The colon, or the zero that was after the value.
    start[size] = '\0';
    *part = start;
    *length = size;
    return true;
}

static void add(struct line_writer *writer, char byte) {
    // The last byte is kept for the newline.
    if (writer->spoiled || writer->used + 1 >= writer->size) {
        writer->spoiled = true;
        return;
    }
    writer->text[writer->used++] = byte;
}

static void add_escape(struct line_writer *writer, unsigned char byte) {
    const char *digits = "0123456789ABCDEF";
    add(writer, '%');
    add(writer, digits[byte >> 4]);
    add(writer, digits[byte & 15]);
}

static void add_value_byte(struct line_writer *writer, unsigned char byte) {
    if (is_escaped(byte)) {
        add_escape(writer, byte);
    } else {
        add(writer, (char)byte);
    }
}

static void add_name(struct line_writer *writer, const char *name) {
    if (!is_name(name, strlen(name))) writer->spoiled = true;
    for (; *name != '\0'; name++) add(writer, *name);
}

struct line_writer line_start(char *text, size_t size, const char *verb) {
    struct line_writer writer = {.text = text, .size = size};
    add_name(&writer, verb);
    return writer;
}

void line_put_key(struct line_writer *writer, const char *key) {
    add(writer, ' ');
    add_name(writer, key);
    add(writer, '=');
    writer->in_parts = false;
}

void line_put(struct line_writer *writer, const char *key, const void *value, size_t length) {
    const unsigned char *bytes = value;
    line_put_key(writer, key);
    for (size_t i = 0; i < length; i++) add_value_byte(writer, bytes[i]);
}

void line_put_text(struct line_writer *writer, const char *key, const char *value) {
    line_put(writer, key, value, strlen(value));
}

void line_put_whole(struct line_writer *writer, const char *key, long value) {
    char text[32];
    snprintf(text, sizeof text, "%ld", value);
    line_put_text(writer, key, text);
}

void line_put_real(struct line_writer *writer, const char *key, double value, int places) {
    char text[64];
    int length = isfinite(value) ? snprintf(text, sizeof text, "%.*f", places, value) : -1;
    if (length < 0 || (size_t)length >= sizeof text) {
        writer->spoiled = true;
        return;
    }
    line_put_text(writer, key, text);
}

void line_put_yes(struct line_writer *writer, const char *key, bool value) {
    line_put_text(writer, key, value ? "yes" : "no");
}

void line_put_part(struct line_writer *writer, const void *part, size_t length) {
    const unsigned char *bytes = part;
    if (writer->in_parts) add(writer, ':');
    writer->in_parts = true;
    for (size_t i = 0; i < length; i++) {
        if (bytes[i] == ':') {
            // `%3A`, whose own `%` is then written as a value's is.
            add_escape(writer, '%');
            add(writer, '3');
            add(writer, 'A');
        } else if (bytes[i] == '%') {
            add_escape(writer, '%');
            add(writer, '2');
            add(writer, '5');
        } else {
            add_value_byte(writer, bytes[i]);
        }
    }
}

size_t line_end(struct line_writer *writer) {
    if (writer->spoiled || writer->used >= writer->size) return 0;
    writer->text[writer->used++] = '\n';
    return writer->used;
}
