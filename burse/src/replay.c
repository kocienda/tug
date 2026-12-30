// `burse replay`: works out again each answer in the log from what its line says
// the rule was given, with the settings that a person wants to try.
//
// With no settings to try, every answer must come out as it was, to the reason
// for it, and the status is 1 when one does not.

#include "commands.h"
#include "line.h"
#include "log.h"
#include "paths.h"
#include "rule.h"
#include "settings.h"
#include "show.h"
#include "yield.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

// What replaying came to for one project. The figures are those of its elastic
// asks, as the other kinds are told all they want or that it does not fit.
struct tally {
    char *project;
    unsigned long answers;
    unsigned long changed;
    unsigned long figures;
    double before;
    double after;
};

struct replay {
    const char *project; // the one asked for, or NULL
    bool tried[SETTINGS_KEYS];
    double values[SETTINGS_KEYS];
    bool strict; // nothing is tried

    struct tally *tallies;
    size_t count;
    unsigned long unread;
    unsigned long others; // of a version that is not known here
    unsigned long cut;
};

static struct tally *find_tally(struct replay *replay, const char *project) {
    for (size_t i = 0; i < replay->count; i++) {
        if (strcmp(replay->tallies[i].project, project) == 0) return &replay->tallies[i];
    }
    struct tally *tallies =
        realloc(replay->tallies, (replay->count + 1) * sizeof *replay->tallies);
    char *name = strdup(project);
    if (tallies != NULL) replay->tallies = tallies;
    if (tallies == NULL || name == NULL) {
        fputs("burse: there is no memory for this\n", stderr);
        exit(1);
    }
    tallies[replay->count] = (struct tally){.project = name};
    return &tallies[replay->count++];
}

// The answer that the line holds.
static bool take_answer(const struct line *line, struct rule_answer *answer) {
    long cores, capacity;
    if (!line_whole(line, "cores", &cores) || !line_whole(line, "capacity", &capacity) ||
        !line_yes(line, "room", &answer->room) || !line_yes(line, "fits", &answer->fits) ||
        !line_text(line, "reason", &answer->reason))
        return false;
    answer->cores = (int)cores;
    answer->capacity = (int)capacity;
    return cores == answer->cores && capacity == answer->capacity;
}

static bool is_changed(const struct rule_answer *before, const struct rule_answer *after,
                       bool strict) {
    if (before->cores != after->cores || before->room != after->room ||
        before->fits != after->fits)
        return true;
    return strict && (before->capacity != after->capacity ||
                      strcmp(before->reason, after->reason) != 0);
}

static void show_answer(const struct rule_caller *caller, const struct rule_answer *answer,
                        bool strict) {
    if (answer->cores == 0 && caller->want > 0) {
        fputs("nothing", stdout);
        return;
    }
    if (caller->slot) {
        fputs(answer->room ? "room" : "no room", stdout);
    } else if (caller->kind == KIND_CORES) {
        printf("%d", answer->cores);
    } else {
        fputs(answer->fits ? "yes" : "no", stdout);
    }
    printf(" (%s", answer->reason);
    if (strict) printf(", %d in all", answer->capacity);
    putchar(')');
}

// A request to come down, set out as an answer.
static bool take_request(const struct line *line, struct rule_answer *answer) {
    long cores;
    *answer = (struct rule_answer){.room = true, .fits = true};
    if (!line_whole(line, "cores", &cores) || !line_text(line, "reason", &answer->reason))
        return false;
    answer->cores = (int)cores;
    return cores == answer->cores;
}

// With no cores when it would not be asked.
static struct rule_answer find_request(const struct rule_input *input, size_t asking) {
    static struct yield_request requests[RULE_MOST];
    struct rule_answer answer = {.room = true, .fits = true, .reason = ""};
    size_t count = yield_find(input, requests, RULE_MOST);
    for (size_t i = 0; i < count; i++) {
        if (requests[i].place != asking) continue;
        answer.cores = requests[i].cores;
        answer.reason = requests[i].reason;
    }
    return answer;
}

static void replay_entry(struct replay *replay, const struct log_entry *entry) {
    const struct line *line = &entry->line;
    bool yield = strcmp(line->verb, "yield") == 0;
    if (!yield && strcmp(line->verb, "told") != 0 && strcmp(line->verb, "fits") != 0) return;
    const char *project = "", *version = "";
    line_text(line, "project", &project);
    if (replay->project != NULL && strcmp(project, replay->project) != 0) return;
    if (line_text(line, "v", &version) && strcmp(version, "1") != 0) {
        replay->others++;
        return;
    }
    if (line_find(line, "cut") != NULL) {
        replay->cut++;
        return;
    }

    static struct rule_caller callers[RULE_MOST];
    struct rule_input input;
    struct rule_answer before;
    long id = 0;
    size_t asking = 0;
    bool good = version[0] != '\0' && line_whole(line, "id", &id) &&
                (yield ? take_request(line, &before) : take_answer(line, &before)) &&
                log_take_input(line, &input, callers);
    while (good && asking < input.count && callers[asking].id != (unsigned long)id) asking++;
    if (!good || asking == input.count) {
        replay->unread++;
        return;
    }
    for (int i = 0; i < SETTINGS_KEYS; i++) {
        if (replay->tried[i]) settings_put(&input.settings, &settings_keys[i], replay->values[i]);
    }
    const struct rule_caller *caller = &callers[asking];
    struct rule_answer after =
        yield ? find_request(&input, asking) : rule_answer(&input, asking);

    struct tally *tally = find_tally(replay, project);
    tally->answers++;
    if (!yield && caller->kind == KIND_CORES && !caller->slot) {
        tally->figures++;
        tally->before += before.cores;
        tally->after += after.cores;
    }
    if (!is_changed(&before, &after, replay->strict)) return;
    tally->changed++;
    show_start(entry);
    fputs(yield ? "was asked to come down to " : "was told ", stdout);
    show_answer(caller, &before, replay->strict && !yield);
    fputs(yield ? ", and would be asked for " : ", and would be told ", stdout);
    show_answer(caller, &after, replay->strict && !yield);
    putchar('\n');
}

static void show_mean(double sum, unsigned long count) {
    if (count == 0) {
        printf("  %7s", "-");
    } else {
        printf("  %7.2f", sum / (double)count);
    }
}

static void show_tally(const struct tally *tally, const char *name) {
    show_name(name);
    int gap = 16 - (int)strlen(name);
    printf("%*s  %7lu  %7lu", gap > 0 ? gap : 0, "", tally->answers, tally->changed);
    show_mean(tally->before, tally->figures);
    show_mean(tally->after, tally->figures);
    putchar('\n');
}

static void show_skipped(unsigned long count, const char *why) {
    if (count > 0) printf("%lu line%s skipped: %s\n", count, count == 1 ? "" : "s", why);
}

// Prints the summary, and gives how many answers changed.
static unsigned long show_summary(const struct replay *replay) {
    struct tally all = {0};
    for (size_t i = 0; i < replay->count; i++) {
        const struct tally *tally = &replay->tallies[i];
        all.answers += tally->answers;
        all.changed += tally->changed;
        all.figures += tally->figures;
        all.before += tally->before;
        all.after += tally->after;
    }
    if (all.answers == 0) {
        puts("There are no answers to replay.");
    } else {
        if (all.changed > 0) putchar('\n');
        printf("%-16s  %7s  %7s  %7s  %7s\n", "PROJECT", "ANSWERS", "CHANGED", "CORES", "WOULD BE");
        for (size_t i = 0; i < replay->count; i++) {
            const char *name = replay->tallies[i].project;
            show_tally(&replay->tallies[i], name[0] != '\0' ? name : "(none)");
        }
        if (replay->count > 1) show_tally(&all, "(all)");
        puts("\nCORES is the mean of what those who asked for cores were told.\n"
             "Each answer is judged alone: a changed one does not change the readings after it.");
    }
    show_skipped(replay->unread, "not a whole line, or not one that makes sense");
    show_skipped(replay->others, "from another version of burse");
    show_skipped(replay->cut, "too many callers to have been written down");
    return all.changed;
}

static int usage(void) {
    fputs("usage: burse replay [--project <name>] [--since <time>] [--<setting> <value>]…\n"
          "Shows which answers in the log would change with these settings. Without\n"
          "--since it is today's log. The settings are",
          stderr);
    for (int i = 0; i < SETTINGS_KEYS; i++)
        fprintf(stderr, "%s%s", i % 5 == 0 ? "\n    " : " ", settings_keys[i].name);
    fputs("\n", stderr);
    return USAGE_ERROR;
}

int command_replay(int count, char **arguments) {
    static struct replay replay = {.strict = true};
    double now = log_now();
    double since = log_day(now);
    for (int i = 0; i < count; i += 2) {
        const char *option = arguments[i];
        if (i + 1 == count || strncmp(option, "--", 2) != 0) return usage();
        const char *value = arguments[i + 1];
        const struct settings_key *key = settings_find(option + 2);
        if (key != NULL) {
            ptrdiff_t place = key - settings_keys;
            if (!settings_value(key, value, &replay.values[place])) {
                char least[SETTINGS_TEXT], most[SETTINGS_TEXT];
                settings_show(least, key->least);
                settings_show(most, key->most);
                fprintf(stderr, "burse: %s is a number from %s to %s, and not '%s'\n", key->name,
                        least, most, value);
                return USAGE_ERROR;
            }
            replay.tried[place] = true;
            replay.strict = false;
        } else if (strcmp(option, "--project") == 0) {
            replay.project = value;
        } else if (strcmp(option, "--since") != 0 || !log_time(value, now, false, &since)) {
            return usage();
        }
    }

    struct paths paths;
    if (!paths_find(&paths)) {
        fputs("burse: its folder has too long a path, or there is no home\n", stderr);
        return 1;
    }
    if (!show_readable(paths.logs)) return 1;
    static struct log_reader reader;
    struct log_entry entry;
    log_open(&reader, paths.logs, since, INFINITY);
    while (log_next(&reader, &entry)) replay_entry(&replay, &entry);
    log_close(&reader);
    replay.unread += reader.skipped;
    unsigned long changed = show_summary(&replay);
    for (size_t i = 0; i < replay.count; i++) free(replay.tallies[i].project);
    free(replay.tallies);
    return replay.strict && changed > 0 ? 1 : 0;
}
