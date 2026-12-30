// The log: a file for each day, with a line for each thing that was asked,
// answered or changed.
//
//     told at=1798646143.136 id=7 project=app command=make v=1 for=cores cores=5 …
//
// A line that holds an answer holds all that the rule was given for it too, so
// that it can be worked out again from that line alone.

#ifndef BURSE_LOG_H
#define BURSE_LOG_H

#include "line.h"
#include "paths.h"
#include "rule.h"

#include <stdbool.h>
#include <stddef.h>

// Seconds since 1970, to the millisecond that a line is written with.
double log_now(void);

// The file for a moment: `YYYY-MM-DD.log`, by the day it is where this Mac is.
enum { LOG_NAME = 32 };
void log_name(char name[LOG_NAME], double at);

// Writing. A log starts as {.folder = …, .file = -1}.
struct log {
    const char *folder;
    char name[LOG_NAME]; // of the file that is open
    int file;
    bool torn; // the last line was not written to its end
};

// Adds one finished line, whose `at` this is, to that day's file. When it cannot
// be written it is given up, and the next one is tried afresh.
void log_write(struct log *log, double at, const char *line, size_t length);

// Writes every setting, each under its own name.
void log_put_settings(struct line_writer *writer, const struct settings *settings);

// Writes all that the rule was given: `pcores`, `busy`, `used`, `guests`, `gpu`, `hot`,
// `available` and `pressure`, the settings, and a `caller` for each caller,
//
//     id:project:for:want:have:told:use:fast:waited:can:age:slot:begun:memory:footprint:
//     outer:limit:asked:gpu
//
// oldest first. A reading that was missing is left out. When the callers do not
// fit, all of them are left out and the line says `cut=yes`. The numbers are
// written to the thousandth, so the input must have been rounded to that. The
// last word is `end=yes`, without which some of the line is missing.
void log_put_input(struct line_writer *writer, const struct rule_input *input);

// Reads back what log_put_input wrote, with the callers in `callers`, which has
// room for RULE_MOST and points into the line. The line is changed, so this is
// done once. False when it is not all there, or was cut.
bool log_take_input(const struct line *line, struct rule_input *input,
                    struct rule_caller *callers);

// Reading. The struct is large, and belongs in static memory.
struct log_reader {
    const char *folder;
    double since;
    double until;
    unsigned long skipped; // lines that could not be read; all are counted once it is closed

    char name[LOG_NAME]; // of the file being read, or empty before the first
    int file;
    bool skipping; // the rest of a line that is too long
    size_t taken;
    size_t used;
    char bytes[2 * LINE_LOG_MOST];
    char text[LINE_LOG_MOST];
    struct line_word words[LINE_LOG_WORDS];
};

struct log_entry {
    double at;
    struct line line;
    const char *text; // as it is in the file, with its newline
    size_t length;
};

void log_open(struct log_reader *reader, const char *folder, double since, double until);

// Gives the next line from that time. The entry is good until the next call.
// False when there are no more for now; what is added later is given by a later
// call.
bool log_next(struct log_reader *reader, struct log_entry *entry);
void log_close(struct log_reader *reader);

// The first moment of the day that this moment is in.
double log_day(double at);

// Reads a time as a person gives it: `10m` ago (or s, h, d), `14:30` today,
// `2026-12-30`, or `2026-12-30 14:30`, with seconds or without. A day alone is
// its first moment, or its last when `end`.
bool log_time(const char *text, double now, bool end, double *at);

#endif
