#include "settings.h"

#include "line.h"
#include "paths.h"

#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/file.h>
#include <time.h>
#include <unistd.h>

enum { FILE_MOST = 64 * 1024 };
static const double settled_seconds = 1;

#define PLACE(name) #name, offsetof(struct settings, name)

const struct settings_key settings_keys[SETTINGS_KEYS] = {
    {PLACE(reserve), 0, 1024, "performance cores kept for the person"},
    {PLACE(memory_reserve), 0, 100000, "GB of memory kept free"},
    {PLACE(quiet_busy), 0, 1024, "performance cores that may be busy on a Mac called calm"},
    {PLACE(gpu_busy), 0, 100, "percent of GPU use by others at which the GPU is taken"},
    {PLACE(warm), 0, 3600, "seconds before a caller's real use counts as its demand"},
    {PLACE(sample_ms), 100, 60000, "milliseconds between readings while anyone holds something"},
    {PLACE(yield_every), 1, 3600, "least seconds between two requests to one caller"},
    {PLACE(yield_waits), 1, 86400, "seconds after which a caller has not come down"},
    {PLACE(pause_most), 1, 3600, "longest a command stays stopped, in seconds"},
};

static const struct settings_key *find(const char *name, size_t length) {
    for (int i = 0; i < SETTINGS_KEYS; i++) {
        const char *known = settings_keys[i].name;
        if (strlen(known) == length && memcmp(known, name, length) == 0) return &settings_keys[i];
    }
    return NULL;
}

const struct settings_key *settings_find(const char *name) {
    return find(name, strlen(name));
}

double settings_get(const struct settings *settings, const struct settings_key *key) {
    double value;
    memcpy(&value, (const char *)settings + key->place, sizeof value);
    return value;
}

void settings_put(struct settings *settings, const struct settings_key *key, double value) {
    memcpy((char *)settings + key->place, &value, sizeof value);
}

bool settings_value(const struct settings_key *key, const char *text, double *value) {
    char name[] = "value";
    char number_text[SETTINGS_TEXT];
    if (strlcpy(number_text, text, sizeof number_text) >= sizeof number_text) return false;
    struct line_word word = {.key = name, .value = number_text, .length = strlen(number_text)};
    struct line line = {.words = &word, .count = 1};
    double number;
    if (!line_real(&line, name, &number) || number < key->least || number > key->most)
        return false;
    *value = rule_round(number);
    return true;
}

void settings_show(char text[SETTINGS_TEXT], double value) {
    snprintf(text, SETTINGS_TEXT, "%.3f", value);
    char *end = text + strlen(text);
    while (end[-1] == '0') end--;
    if (end[-1] == '.') end--;
    *end = '\0';
}

// Lines

// Where the parts of one line are. An empty part has a place all the same.
struct entry {
    size_t start, next; // the line, with its newline
    size_t key, key_end;
    size_t value, end; // `end` is that of all but the comment
    bool equals;
};

static bool is_blank(char byte) {
    return byte == ' ' || byte == '\t' || byte == '\r';
}

static struct entry read_entry(const char *text, size_t length, size_t start) {
    const char *newline = memchr(text + start, '\n', length - start);
    size_t stop = newline != NULL ? (size_t)(newline - text) : length;
    const char *comment = memchr(text + start, '#', stop - start);
    size_t end = comment != NULL ? (size_t)(comment - text) : stop;

    struct entry entry = {.start = start, .next = newline != NULL ? stop + 1 : stop};
    while (end > start && is_blank(text[end - 1])) end--;
    while (start < end && is_blank(text[start])) start++;
    entry.key = start;
    while (start < end && text[start] != '=' && !is_blank(text[start])) start++;
    entry.key_end = start;
    while (start < end && is_blank(text[start])) start++;
    if (start < end && text[start] == '=') {
        entry.equals = true;
        start++;
    }
    while (start < end && is_blank(text[start])) start++;
    entry.value = start;
    entry.end = end;
    return entry;
}

void settings_read(struct settings *settings, const char *text, size_t length,
                   settings_refuse *refuse, void *context) {
    const struct settings before = *settings;
    bool good[SETTINGS_KEYS] = {false};
    *settings = settings_defaults;

    int number = 0;
    struct entry entry;
    for (size_t at = 0; at < length; at = entry.next) {
        entry = read_entry(text, length, at);
        number++;
        if (entry.key == entry.end) continue;

        const struct settings_key *key = find(text + entry.key, entry.key_end - entry.key);
        char value_text[SETTINGS_TEXT] = "";
        size_t size = entry.end - entry.value;
        double value;
        bool taken = false;
        if (key != NULL && entry.equals && size < sizeof value_text) {
            memcpy(value_text, text + entry.value, size);
            // A zero byte would hide what comes after it.
            taken = strlen(value_text) == size && settings_value(key, value_text, &value);
        }
        if (taken) {
            settings_put(settings, key, value);
            good[key - settings_keys] = true;
            continue;
        }
        if (key != NULL && !good[key - settings_keys])
            settings_put(settings, key, settings_get(&before, key));
        if (refuse == NULL) continue;
        char refused[128];
        snprintf(refused, sizeof refused, "%.*s", (int)(entry.end - entry.key), text + entry.key);
        refuse(context, number, refused);
    }
}

struct buffer {
    char *text;
    size_t used;
};

static void add(struct buffer *buffer, const char *text, size_t length) {
    if (length > 0) memcpy(buffer->text + buffer->used, text, length);
    buffer->used += length;
}

static void add_text(struct buffer *buffer, const char *text) {
    add(buffer, text, strlen(text));
}

char *settings_edit(const char *text, size_t length, const struct settings_key *key,
                    const char *value, size_t *edited) {
    // At most one line is added, or one that is there is written anew.
    size_t more = strlen(key->name) + (value != NULL ? strlen(value) : 0) + sizeof "\n = \n";
    struct buffer buffer = {.text = malloc(length + more)};
    if (buffer.text == NULL) return NULL;

    // The last line with the key is the one that counts.
    bool there = false;
    size_t last = 0;
    struct entry entry;
    for (size_t at = 0; at < length; at = entry.next) {
        entry = read_entry(text, length, at);
        if (find(text + entry.key, entry.key_end - entry.key) != key) continue;
        there = true;
        last = at;
    }

    for (size_t at = 0; at < length; at = entry.next) {
        entry = read_entry(text, length, at);
        bool same = find(text + entry.key, entry.key_end - entry.key) == key;
        if (same && value == NULL) continue;
        if (!there || at != last || value == NULL) {
            add(&buffer, text + at, entry.next - at);
            continue;
        }
        add(&buffer, text + at, (entry.equals ? entry.value : entry.key_end) - at);
        if (!entry.equals) add_text(&buffer, " = ");
        add_text(&buffer, value);
        add(&buffer, text + entry.end, entry.next - entry.end);
    }
    // A last line with no newline looks half written.
    if (buffer.used > 0 && buffer.text[buffer.used - 1] != '\n') add_text(&buffer, "\n");
    if (value != NULL && !there) {
        add_text(&buffer, key->name);
        add_text(&buffer, " = ");
        add_text(&buffer, value);
        add_text(&buffer, "\n");
    }
    *edited = buffer.used;
    return buffer.text;
}

// The file

static bool same_time(struct timespec one, struct timespec other) {
    return one.tv_sec == other.tv_sec && one.tv_nsec == other.tv_nsec;
}

// The time of the last change of status is among them, as it alone moves when a
// file that could not be read is made readable.
static bool same_file(const struct stat *one, const struct stat *other) {
    return one->st_dev == other->st_dev && one->st_ino == other->st_ino &&
           one->st_size == other->st_size && same_time(one->st_mtimespec, other->st_mtimespec) &&
           same_time(one->st_ctimespec, other->st_ctimespec);
}

static bool same_settings(const struct settings *one, const struct settings *other) {
    for (int i = 0; i < SETTINGS_KEYS; i++) {
        if (settings_get(one, &settings_keys[i]) != settings_get(other, &settings_keys[i]))
            return false;
    }
    return true;
}

static bool half_written(const char *text, size_t length, const struct stat *status) {
    if (length > 0 && text[length - 1] == '\n') return false;
    struct timespec now;
    clock_gettime(CLOCK_REALTIME, &now);
    double age = (double)(now.tv_sec - status->st_mtimespec.tv_sec) +
                 (double)(now.tv_nsec - status->st_mtimespec.tv_nsec) / 1e9;
    return age >= 0 && age < settled_seconds;
}

bool settings_look(struct settings_file *file, settings_refuse *refuse, void *context) {
    struct stat status = {0};
    int problem = stat(file->path, &status) == 0 ? 0 : errno;
    if (file->read && problem == file->problem &&
        (problem != 0 || same_file(&status, &file->status)))
        return false;

    const struct settings before = file->now;
    size_t length = 0;
    char *text = NULL;
    if (problem == 0) {
        text = paths_read_file(file->path, FILE_MOST, &length, &status);
        if (text == NULL) problem = errno;
        if (text != NULL && half_written(text, length, &status)) {
            free(text);
            return false;
        }
    }
    if (text != NULL) {
        settings_read(&file->now, text, length, refuse, context);
        free(text);
    } else if (problem == ENOENT) {
        file->now = settings_defaults;
    } else if (refuse != NULL) {
        refuse(context, 0, strerror(problem));
    }
    file->read = true;
    file->status = status;
    // The problem of looking at it, and not that of reading it: the next look
    // finds the same one again.
    file->problem = status.st_ino == 0 ? problem : 0;
    return !same_settings(&before, &file->now);
}

bool settings_change(const char *path, const struct settings_key *key, const char *value) {
    char folder[PATH_ROOM];
    if (strlcpy(folder, path, sizeof folder) >= sizeof folder) {
        errno = ENAMETOOLONG;
        return false;
    }
    char *slash = strrchr(folder, '/');
    if (slash == NULL || slash == folder) {
        errno = EINVAL;
        return false;
    }
    *slash = '\0';
    if (!paths_make_folder(folder)) return false;

    // One at a time, or two changes made at once would leave one of them.
    int lock = open(folder, O_RDONLY | O_CLOEXEC);
    if (lock < 0) return false;
    while (flock(lock, LOCK_EX) != 0 && errno == EINTR) continue;

    // A link to a file kept elsewhere stays one.
    char real[PATH_MAX];
    if (realpath(path, real) == NULL) strlcpy(real, path, sizeof real);

    struct stat status = {.st_mode = 0600};
    size_t length = 0, edited_length = 0;
    char *text = paths_read_file(real, FILE_MOST, &length, &status);
    bool missing = text == NULL && errno == ENOENT;
    bool done = false;
    if (missing && value == NULL) {
        done = true;
    } else if (text != NULL || missing) {
        char *edited = settings_edit(text != NULL ? text : "", length, key, value, &edited_length);
        done = edited != NULL &&
               paths_put_file(real, edited, edited_length, status.st_mode & 07777);
        int problem = errno;
        free(edited);
        errno = problem;
    }
    int problem = errno;
    free(text);
    close(lock);
    errno = problem;
    return done;
}
