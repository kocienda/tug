#include "paths.h"

#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <pwd.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

static bool join(char *path, size_t room, const char *folder, const char *name) {
    int length = snprintf(path, room, "%s/%s", folder, name);
    return length > 0 && (size_t)length < room;
}

bool paths_find(struct paths *paths) {
    const char *own = getenv("BURSE_DIR");
    if (own != NULL && own[0] != '\0') {
        if (strlcpy(paths->folder, own, sizeof paths->folder) >= sizeof paths->folder) return false;
        if (!join(paths->logs, sizeof paths->logs, own, "logs")) return false;
    } else {
        // Not $HOME: a tool that changes it for its children must still reach
        // the same agent.
        const struct passwd *user = getpwuid(getuid());
        if (user == NULL || user->pw_dir == NULL) return false;
        const char *home = user->pw_dir;
        if (!join(paths->folder, sizeof paths->folder, home, "Library/Application Support/burse"))
            return false;
        if (!join(paths->logs, sizeof paths->logs, home, "Library/Logs/burse")) return false;
    }
    return join(paths->socket, sizeof paths->socket, paths->folder, "agent.sock") &&
           join(paths->settings, sizeof paths->settings, paths->folder, "settings");
}

static bool write_whole(int file, const char *bytes, size_t length) {
    while (length > 0) {
        ssize_t count = write(file, bytes, length);
        if (count < 0 && errno == EINTR) continue;
        if (count < 0) return false;
        bytes += count;
        length -= (size_t)count;
    }
    return true;
}

bool paths_put_file(const char *path, const void *bytes, size_t length, mode_t mode) {
    char beside[PATH_MAX];
    int size = snprintf(beside, sizeof beside, "%s.XXXXXX", path);
    if (size < 0 || (size_t)size >= sizeof beside) {
        errno = ENAMETOOLONG;
        return false;
    }
    int file = mkstemp(beside);
    if (file < 0) return false;
    bool done = write_whole(file, bytes, length) && fchmod(file, mode) == 0 && fsync(file) == 0;
    int problem = errno;
    close(file);
    if (done && rename(beside, path) == 0) return true;
    if (done) problem = errno;
    unlink(beside);
    errno = problem;
    return false;
}

char *paths_read_file(const char *path, size_t most, size_t *length, struct stat *status) {
    // Without waiting, as it may be a pipe that nobody writes to.
    int file = open(path, O_RDONLY | O_CLOEXEC | O_NONBLOCK);
    if (file < 0) return NULL;
    char *text = NULL;
    int problem = 0;
    if (fstat(file, status) != 0) {
        problem = errno;
    } else if (!S_ISREG(status->st_mode)) {
        problem = EFTYPE;
    } else if ((text = malloc(most + 1)) == NULL) {
        problem = ENOMEM;
    }
    size_t used = 0;
    while (problem == 0) {
        ssize_t count = read(file, text + used, most + 1 - used);
        if (count < 0 && errno == EINTR) continue;
        if (count < 0) problem = errno;
        if (count <= 0) break;
        used += (size_t)count;
        if (used > most) problem = EFBIG;
    }
    close(file);
    if (problem != 0) {
        free(text);
        errno = problem;
        return NULL;
    }
    *length = used;
    return text;
}

bool paths_make_folder(const char *path) {
    char part[PATH_ROOM];
    if (strlcpy(part, path, sizeof part) >= sizeof part) return false;
    for (char *at = part + 1; *at != '\0'; at++) {
        if (*at != '/') continue;
        *at = '\0';
        if (mkdir(part, 0700) != 0 && errno != EEXIST) return false;
        *at = '/';
    }
    return mkdir(part, 0700) == 0 || errno == EEXIST;
}
