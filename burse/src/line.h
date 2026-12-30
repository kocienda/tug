// One line of text: a verb, then `key=value` words set apart by single spaces,
// ended by a newline. The socket, the log and the test inputs all speak it.
//
//     ask v=1 for=cores project=my%20app want=12
//
// In a value, the bytes up to and including space, `%`, `=` and 0x7f are
// written %XX. A verb and a key are made of a to z and `_`. Whatever does not
// keep to this is refused whole, and never read in part.
//
// Nothing here allocates. A reader works in the caller's own buffer and changes
// it, and a writer fills the caller's buffer or says that it did not fit.

#ifndef BURSE_LINE_H
#define BURSE_LINE_H

#include <stdbool.h>
#include <stddef.h>

enum {
    // The longest line, with its newline.
    LINE_MOST = 4096,          // on the socket
    LINE_LOG_MOST = 64 * 1024, // in the log

    // The most words such a line can hold, as the shortest is three bytes: ` a=`.
    LINE_WORDS = LINE_MOST / 3,
    LINE_LOG_WORDS = LINE_LOG_MOST / 3,
};

// A value may hold any byte, zero among them, so it has a length. It has a zero
// after it as well.
struct line_word {
    char *key;
    char *value;
    size_t length;
};

struct line {
    char *verb;
    struct line_word *words;
    size_t count;
};

// Reads the line in `text`, whose `length` counts its newline, into `words`,
// which has room for `room` of them. The line then points into `text`. False
// when it is not a line, and `text` is then of no more use.
bool line_read(struct line *line, char *text, size_t length, struct line_word *words, size_t room);

// The last word with this key, or NULL. A key meant to be repeated, as `caller`
// is in the log, is read by walking `words`.
struct line_word *line_find(const struct line *line, const char *key);

// The value of a key, read as one kind of thing. False, with `*value` as it was,
// when the key is absent or its value is not of that kind.
bool line_text(const struct line *line, const char *key, const char **value);
bool line_whole(const struct line *line, const char *key, long *value);
bool line_real(const struct line *line, const char *key, double *value);
bool line_yes(const struct line *line, const char *key, bool *value);

// Finds the first line in the `count` bytes that have come so far. LINE_WHOLE
// gives its length with its newline, LINE_PART says there is more of it to come,
// and LINE_LONG that it is, or will be, over `most` bytes.
enum line_state { LINE_WHOLE, LINE_PART, LINE_LONG };
enum line_state line_length(const char *bytes, size_t count, size_t most, size_t *length);

// The parts that `:` sets apart in a value. line_part takes the next one and
// undoes its escapes. It changes the value, so a value is taken apart once.
// False when no part is left, or when the part is badly written.
struct line_parts {
    char *next; // NULL when no part is left
    size_t left;
};
struct line_parts line_parts(const struct line_word *word);
bool line_part(struct line_parts *parts, char **part, size_t *length);

// Writes a line into `text`. A word that does not fit, or could not be read
// back, spoils the line, and line_end then says 0. A copy of the struct is a
// place to go back to.
struct line_writer {
    char *text;
    size_t size;
    size_t used;
    bool spoiled;
    bool in_parts; // a part has been written since the key
};

struct line_writer line_start(char *text, size_t size, const char *verb);
void line_put(struct line_writer *writer, const char *key, const void *value, size_t length);
void line_put_text(struct line_writer *writer, const char *key, const char *value);
void line_put_whole(struct line_writer *writer, const char *key, long value);
void line_put_real(struct line_writer *writer, const char *key, double value, int places);
void line_put_yes(struct line_writer *writer, const char *key, bool value);

// Writes a value in parts: the key first, then each part.
void line_put_key(struct line_writer *writer, const char *key);
void line_put_part(struct line_writer *writer, const void *part, size_t length);

// Ends the line with its newline and gives its whole length, or 0 when it is
// spoiled. No zero is written after it.
size_t line_end(struct line_writer *writer);

#endif
