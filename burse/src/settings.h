// The settings file, which a person may edit at any time:
//
//     # Video calls stutter with less.
//     reserve = 3
//
// A line is `key = value`, and what follows a `#` is a comment. A key that is
// not in the file has its default. A line whose value is no good keeps the value
// that was in force, and a line with an unknown key counts for nothing. When a
// key is there twice, the last good value counts.

#ifndef BURSE_SETTINGS_H
#define BURSE_SETTINGS_H

#include "rule.h"

#include <stdbool.h>
#include <stddef.h>
#include <sys/stat.h>

struct settings_key {
    const char *name;
    size_t place; // of its double, in struct settings
    double least;
    double most;
    const char *meaning;
};

enum { SETTINGS_KEYS = 9 };
extern const struct settings_key settings_keys[SETTINGS_KEYS];

// The key of this name, or NULL.
const struct settings_key *settings_find(const char *name);
double settings_get(const struct settings *settings, const struct settings_key *key);
void settings_put(struct settings *settings, const struct settings_key *key, double value);

// Reads a value of this key, to the nearest thousandth. False when it is not a
// number or is out of range.
bool settings_value(const struct settings_key *key, const char *text, double *value);

// Writes a value as a person would: `3`, `2.5`.
enum { SETTINGS_TEXT = 32 };
void settings_show(char text[SETTINGS_TEXT], double value);

// Told of each line that was not taken, by its number and what it says. Number 0
// is the whole file, and the text is then what is wrong with it.
typedef void settings_refuse(void *context, int line, const char *text);

// Reads the text of a file. `settings` has what is in force, and is given what
// is in force from now on. `refuse` may be NULL.
void settings_read(struct settings *settings, const char *text, size_t length,
                   settings_refuse *refuse, void *context);

// Gives a copy of the text of a file, for the caller to free, in which this key
// has this value, or is not there when `value` is NULL. All else stays as it is.
// NULL when there is no memory.
char *settings_edit(const char *text, size_t length, const struct settings_key *key,
                    const char *value, size_t *edited);

// The file as it was last read, and what is in force. It starts with the path
// and the defaults.
struct settings_file {
    const char *path;
    struct settings now;
    bool read;
    int problem; // why it could not be looked at, as an errno
    struct stat status;
};

// Reads the file again if it is not the one last read. True when what is in
// force has changed. With no file, the defaults are in force. A file that cannot
// be read changes nothing, and neither does one that someone seems to be in the
// middle of writing: written within the last second, and not ending in a
// newline. That one is looked at again the next time.
bool settings_look(struct settings_file *file, settings_refuse *refuse, void *context);

// Changes one key in the file, as settings_edit does, by putting a new file in
// its place. False, with errno, when that cannot be done, and the file is then
// as it was.
bool settings_change(const char *path, const struct settings_key *key, const char *value);

#endif
