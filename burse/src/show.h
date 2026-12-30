// What the commands for a person have in common when they print the log.

#ifndef BURSE_SHOW_H
#define BURSE_SHOW_H

#include "log.h"

// Prints a name on one line, whatever bytes are in it.
void show_name(const char *name);

// Prints when a line of the log was written, under a heading for each day, and
// which hold it is of, if any. The rest of the sentence is the caller's.
void show_start(const struct log_entry *entry);

// Says on stderr that the log cannot be read, and gives false, when that is so.
bool show_readable(const char *logs);

#endif
