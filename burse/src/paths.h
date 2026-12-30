// Where burse keeps its files.

#ifndef BURSE_PATHS_H
#define BURSE_PATHS_H

#include <stdbool.h>
#include <stddef.h>
#include <sys/stat.h>
#include <sys/un.h>

enum { PATH_ROOM = 1024 };

struct paths {
    char folder[PATH_ROOM];                               // holds the two below
    char socket[sizeof((struct sockaddr_un *)0)->sun_path];
    char settings[PATH_ROOM];
    char logs[PATH_ROOM]; // a folder
};

// Finds them, and makes nothing. All are in $BURSE_DIR when that is set. False
// when there is no home directory, or a path is longer than it may be.
bool paths_find(struct paths *paths);

// Makes a folder that only the user can enter, and those it is in.
bool paths_make_folder(const char *path);

// Puts a file at `path`, by writing it beside that and giving it the name, so
// that whoever reads it has the old one or the new one whole. False, with errno,
// when it cannot, and what was there is then as it was.
bool paths_put_file(const char *path, const void *bytes, size_t length, mode_t mode);

// Reads a whole file of at most `most` bytes, for the caller to free, and its
// status as it was before the reading. NULL, with errno, when it cannot.
char *paths_read_file(const char *path, size_t most, size_t *length, struct stat *status);

#endif
