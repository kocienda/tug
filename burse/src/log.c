#include "log.h"

#include "settings.h"

#include <ctype.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

double log_now(void) {
    struct timespec now;
    clock_gettime(CLOCK_REALTIME, &now);
    return rule_round((double)now.tv_sec + (double)now.tv_nsec / 1e9);
}

void log_name(char name[LOG_NAME], double at) {
    time_t seconds = (time_t)floor(at);
    struct tm day;
    name[0] = '\0';
    if (localtime_r(&seconds, &day) != NULL) strftime(name, LOG_NAME, "%Y-%m-%d.log", &day);
}

static bool join(char path[PATH_ROOM], const char *folder, const char *name) {
    int length = snprintf(path, PATH_ROOM, "%s/%s", folder, name);
    return length > 0 && length < PATH_ROOM;
}

// Writing

static int open_day(const char *folder, const char *name) {
    char path[PATH_ROOM];
    if (!join(path, folder, name)) return -1;
    const int flags = O_WRONLY | O_APPEND | O_CREAT | O_CLOEXEC | O_NONBLOCK;
    int file = open(path, flags, 0600);
    if (file < 0 && errno == ENOENT && paths_make_folder(folder)) file = open(path, flags, 0600);
    return file;
}

void log_write(struct log *log, double at, const char *line, size_t length) {
    if (length == 0) return;
    char name[LOG_NAME];
    log_name(name, at);
    struct stat status;
    // A file that has been deleted would take lines that nobody can read.
    if (log->file >= 0 && (strcmp(name, log->name) != 0 || fstat(log->file, &status) != 0 ||
                           status.st_nlink == 0)) {
        close(log->file);
        log->file = -1;
    }
    if (log->file < 0) {
        log->file = open_day(log->folder, name);
        log->torn = false;
        strlcpy(log->name, name, sizeof log->name);
        if (log->file < 0) return;
    }
    // Set apart from what was left of the line before.
    if (log->torn && write(log->file, "\n", 1) != 1) return;
    ssize_t count = write(log->file, line, length);
    log->torn = count > 0 && (size_t)count < length;
}

void log_put_settings(struct line_writer *writer, const struct settings *settings) {
    char text[SETTINGS_TEXT];
    for (int i = 0; i < SETTINGS_KEYS; i++) {
        settings_show(text, settings_get(settings, &settings_keys[i]));
        line_put_text(writer, settings_keys[i].name, text);
    }
}

static void put_part(struct line_writer *writer, const char *text) {
    line_put_part(writer, text, strlen(text));
}

static void put_whole_part(struct line_writer *writer, long value) {
    char text[32];
    snprintf(text, sizeof text, "%ld", value);
    put_part(writer, text);
}

static void put_real_part(struct line_writer *writer, double value) {
    char text[64];
    snprintf(text, sizeof text, "%.3f", value);
    put_part(writer, text);
}

static void put_caller(struct line_writer *writer, const struct rule_caller *caller) {
    line_put_key(writer, "caller");
    put_whole_part(writer, (long)caller->id);
    put_part(writer, caller->project);
    put_part(writer, rule_kinds[caller->kind]);
    put_whole_part(writer, caller->want);
    put_whole_part(writer, caller->have);
    put_whole_part(writer, caller->told);
    put_real_part(writer, caller->use);
    put_real_part(writer, caller->fast);
    put_part(writer, caller->waited ? "yes" : "no");
    put_part(writer, rule_cans[caller->can]);
    put_real_part(writer, caller->age);
    put_part(writer, caller->slot ? "yes" : "no");
    put_part(writer, caller->begun ? "yes" : "no");
    put_real_part(writer, caller->memory);
    put_real_part(writer, caller->footprint);
    put_whole_part(writer, (long)caller->outer);
    put_whole_part(writer, caller->limit);
    put_real_part(writer, caller->asked);
    put_real_part(writer, caller->gpu);
}

void log_put_input(struct line_writer *writer, const struct rule_input *input) {
    const struct rule_readings *readings = &input->readings;
    line_put_whole(writer, "pcores", readings->cores);
    if (readings->known) {
        line_put_real(writer, "busy", readings->busy, 3);
        line_put_real(writer, "used", readings->used, 3);
        line_put_real(writer, "guests", readings->guests, 3);
    }
    if (readings->memory_known) line_put_real(writer, "available", readings->available, 3);
    line_put_whole(writer, "pressure", readings->pressure);
    if (readings->gpu_known) line_put_real(writer, "gpu", readings->gpu, 3);
    if (readings->hot) line_put_yes(writer, "hot", true);
    log_put_settings(writer, &input->settings);

    const struct line_writer before = *writer;
    for (size_t i = 0; i < input->count && !writer->spoiled; i++)
        put_caller(writer, &input->callers[i]);
    line_put_yes(writer, "end", true);
    if (!writer->spoiled || before.spoiled) return;
    *writer = before;
    line_put_yes(writer, "cut", true);
    line_put_yes(writer, "end", true);
}

static bool take_name(const struct line *line, const char *key, const char *const *names,
                      int count, int *place) {
    const char *name;
    if (!line_text(line, key, &name)) return false;
    for (*place = 0; *place < count; ++*place) {
        if (strcmp(name, names[*place]) == 0) return true;
    }
    return false;
}

// A whole number that a sum of many cannot overflow.
static bool take_count(const struct line *line, const char *key, int *value) {
    long number;
    if (!line_whole(line, key, &number) || number < 0 || number > 1000000) return false;
    *value = (int)number;
    return true;
}

static bool take_caller(const struct line_word *word, struct rule_caller *caller) {
    static char *const keys[] = {"id",   "project", "for",   "want",   "have",      "told",
                                 "use",  "fast",    "waited", "can",   "age",       "slot",
                                 "begun", "memory", "footprint", "outer", "limit",
                                 "asked", "gpu"};
    enum { PARTS = sizeof keys / sizeof *keys };
    struct line_word words[PARTS];
    struct line_parts parts = line_parts(word);
    for (int i = 0; i < PARTS; i++) {
        words[i].key = keys[i];
        if (!line_part(&parts, &words[i].value, &words[i].length)) return false;
    }
    const struct line line = {.words = words, .count = PARTS};
    long id, outer;
    int kind, can;
    *caller = (struct rule_caller){0};
    if (parts.next != NULL || !line_whole(&line, "id", &id) || id < 1 ||
        !line_whole(&line, "outer", &outer) || outer < 0 ||
        !take_name(&line, "for", rule_kinds, KIND_COUNT, &kind) ||
        !take_name(&line, "can", rule_cans, CAN_COUNT, &can))
        return false;
    caller->id = (unsigned long)id;
    caller->outer = (unsigned long)outer;
    caller->kind = (enum kind)kind;
    caller->can = (enum can)can;
    return line_text(&line, "project", &caller->project) &&
           take_count(&line, "want", &caller->want) && take_count(&line, "have", &caller->have) &&
           take_count(&line, "told", &caller->told) && line_real(&line, "use", &caller->use) &&
           line_real(&line, "fast", &caller->fast) && line_yes(&line, "waited", &caller->waited) &&
           line_real(&line, "age", &caller->age) && line_yes(&line, "slot", &caller->slot) &&
           line_yes(&line, "begun", &caller->begun) &&
           line_real(&line, "memory", &caller->memory) &&
           line_real(&line, "footprint", &caller->footprint) &&
           take_count(&line, "limit", &caller->limit) && line_real(&line, "asked", &caller->asked) &&
           line_real(&line, "gpu", &caller->gpu);
}

bool log_take_input(const struct line *line, struct rule_input *input,
                    struct rule_caller *callers) {
    *input = (struct rule_input){.callers = callers};
    if (line->count == 0 || strcmp(line->words[line->count - 1].key, "end") != 0 ||
        line_find(line, "cut") != NULL)
        return false;

    struct rule_readings *readings = &input->readings;
    if (!take_count(line, "pcores", &readings->cores) ||
        !take_count(line, "pressure", &readings->pressure))
        return false;
    readings->known = line_find(line, "busy") != NULL;
    if (readings->known &&
        (!line_real(line, "busy", &readings->busy) || !line_real(line, "used", &readings->used) ||
         !line_real(line, "guests", &readings->guests)))
        return false;
    readings->memory_known = line_real(line, "available", &readings->available);
    readings->gpu_known = line_real(line, "gpu", &readings->gpu);
    line_yes(line, "hot", &readings->hot);

    for (int i = 0; i < SETTINGS_KEYS; i++) {
        const char *text;
        double value;
        if (!line_text(line, settings_keys[i].name, &text) ||
            !settings_value(&settings_keys[i], text, &value))
            return false;
        settings_put(&input->settings, &settings_keys[i], value);
    }
    for (size_t i = 0; i < line->count; i++) {
        if (strcmp(line->words[i].key, "caller") != 0) continue;
        if (input->count == RULE_MOST || !take_caller(&line->words[i], &callers[input->count]))
            return false;
        input->count++;
    }
    return true;
}

// Reading

void log_open(struct log_reader *reader, const char *folder, double since, double until) {
    reader->folder = folder;
    reader->since = since;
    reader->until = until;
    reader->skipped = 0;
    reader->name[0] = '\0';
    reader->file = -1;
    reader->skipping = false;
    reader->taken = reader->used = 0;
}

void log_close(struct log_reader *reader) {
    if (reader->file >= 0) close(reader->file);
    reader->file = -1;
    // A last line that never came to its end.
    if (reader->used > reader->taken && !reader->skipping) reader->skipped++;
    reader->taken = reader->used = 0;
}

static bool is_name(const char *name) {
    const char *like = "dddd-dd-dd.log";
    if (strlen(name) != strlen(like)) return false;
    for (; *like != '\0'; like++, name++) {
        if (*like == 'd' ? !isdigit((unsigned char)*name) : *like != *name) return false;
    }
    return true;
}

// Goes on to the first file after the one that is open. The names are in the
// order of the days.
static bool open_next(struct log_reader *reader) {
    char first[LOG_NAME], last[LOG_NAME] = "", next[LOG_NAME] = "";
    log_name(first, reader->since);
    if (isfinite(reader->until)) log_name(last, reader->until);
    DIR *folder = opendir(reader->folder);
    if (folder == NULL) return false;
    const struct dirent *each;
    while ((each = readdir(folder)) != NULL) {
        const char *name = each->d_name;
        if (!is_name(name) || strcmp(name, first) < 0 || strcmp(name, reader->name) <= 0) continue;
        if (last[0] != '\0' && strcmp(name, last) > 0) continue;
        if (next[0] == '\0' || strcmp(name, next) < 0) strlcpy(next, name, sizeof next);
    }
    closedir(folder);
    if (next[0] == '\0') return false;

    log_close(reader);
    char path[PATH_ROOM];
    strlcpy(reader->name, next, sizeof reader->name);
    if (join(path, reader->folder, next)) reader->file = open(path, O_RDONLY | O_CLOEXEC);
    reader->skipping = false;
    reader->taken = reader->used = 0;
    return true;
}

// Reads more of the file. False at its end.
static bool read_more(struct log_reader *reader) {
    if (reader->file < 0) return false;
    reader->used -= reader->taken;
    memmove(reader->bytes, reader->bytes + reader->taken, reader->used);
    reader->taken = 0;
    ssize_t count;
    do {
        count = read(reader->file, reader->bytes + reader->used,
                     sizeof reader->bytes - reader->used);
    } while (count < 0 && errno == EINTR);
    if (count <= 0) return false;
    reader->used += (size_t)count;
    return true;
}

bool log_next(struct log_reader *reader, struct log_entry *entry) {
    for (;;) {
        size_t length;
        const char *text = reader->bytes + reader->taken;
        enum line_state state =
            line_length(text, reader->used - reader->taken, LINE_LOG_MOST, &length);
        if (state == LINE_PART) {
            if (!read_more(reader) && !open_next(reader)) return false;
            continue;
        }
        if (state == LINE_LONG) {
            if (!reader->skipping) reader->skipped++;
            reader->skipping = true;
            reader->taken += LINE_LOG_MOST;
            continue;
        }
        reader->taken += length;
        if (reader->skipping) {
            reader->skipping = false;
            continue;
        }
        memcpy(reader->text, text, length);
        *entry = (struct log_entry){.text = text, .length = length};
        if (!line_read(&entry->line, reader->text, length, reader->words, LINE_LOG_WORDS) ||
            !line_real(&entry->line, "at", &entry->at)) {
            reader->skipped++;
            continue;
        }
        if (entry->at >= reader->since && entry->at <= reader->until) return true;
    }
}

double log_day(double at) {
    time_t seconds = (time_t)floor(at);
    struct tm day;
    if (localtime_r(&seconds, &day) == NULL) return at;
    day.tm_hour = day.tm_min = day.tm_sec = 0;
    day.tm_isdst = -1;
    return (double)mktime(&day);
}

bool log_time(const char *text, double now, bool end, double *at) {
    static const struct {
        char name;
        double seconds;
    } units[] = {{'s', 1}, {'m', 60}, {'h', 3600}, {'d', 86400}};
    size_t digits = strspn(text, "0123456789");
    if (digits > 0 && digits < 10 && text[digits] != '\0' && text[digits + 1] == '\0') {
        for (size_t i = 0; i < sizeof units / sizeof *units; i++) {
            if (text[digits] != units[i].name) continue;
            *at = now - strtod(text, NULL) * units[i].seconds;
            return true;
        }
        return false;
    }

    static const struct {
        const char *form;
        bool day; // a whole day
    } forms[] = {
        {"%Y-%m-%d", true},           {"%Y-%m-%d %H:%M", false},    {"%Y-%m-%dT%H:%M", false},
        {"%Y-%m-%d %H:%M:%S", false}, {"%Y-%m-%dT%H:%M:%S", false}, {"%H:%M", false},
        {"%H:%M:%S", false},
    };
    time_t today = (time_t)now;
    for (size_t i = 0; i < sizeof forms / sizeof *forms; i++) {
        struct tm time;
        if (localtime_r(&today, &time) == NULL) return false;
        time.tm_hour = time.tm_min = time.tm_sec = 0;
        const char *rest = strptime(text, forms[i].form, &time);
        if (rest == NULL || *rest != '\0') continue;
        bool last = forms[i].day && end;
        if (last) time.tm_mday++;
        time.tm_isdst = -1;
        time_t seconds = mktime(&time);
        if (seconds == -1) return false;
        *at = (double)seconds - (last ? 0.001 : 0);
        return true;
    }
    return false;
}
