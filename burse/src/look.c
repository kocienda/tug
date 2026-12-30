// The commands with which a person asks burse, looks at what it holds, reads its
// log and changes its settings.

#include "commands.h"
#include "line.h"
#include "log.h"
#include "paths.h"
#include "request.h"
#include "settings.h"
#include "show.h"

#include <errno.h>
#include <math.h>
#include <stdio.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <sys/un.h>
#include <time.h>
#include <unistd.h>

// Asks the agent for a table and hands over each of its rows. False when there
// is no agent, or the table did not come to its end.
static bool ask_table(const char *verb, void (*row)(void *context, const struct line *line),
                      void *context) {
    int agent = burse_private_connect();
    if (agent < 0) return false;

    char text[LINE_MOST];
    struct line_writer writer = line_start(text, sizeof text, verb);
    size_t length = line_end(&writer);
    bool open = send(agent, text, length, 0) == (ssize_t)length;
    size_t used = 0;
    bool ended = false;
    while (open && !ended) {
        static struct line_word words[LINE_WORDS];
        struct line line;
        enum line_state state = line_length(text, used, sizeof text, &length);
        if (state == LINE_PART) {
            // A person has more patience than a program.
            struct pollfd ready = {.fd = agent, .events = POLLIN};
            int came = poll(&ready, 1, 2000);
            if (came < 0 && errno == EINTR) continue;
            if (came <= 0) break;
            ssize_t count = recv(agent, text + used, sizeof text - used, 0);
            if (count < 0 && (errno == EINTR || errno == EAGAIN)) continue;
            if (count <= 0) break;
            used += (size_t)count;
            continue;
        }
        if (state == LINE_LONG || !line_read(&line, text, length, words, LINE_WORDS) ||
            strcmp(line.verb, "error") == 0)
            break;
        ended = strcmp(line.verb, "end") == 0;
        if (!ended) row(context, &line);
        used -= length;
        memmove(text, text + length, used);
    }
    close(agent);
    return ended;
}

static bool find_paths(struct paths *paths) {
    if (paths_find(paths)) return true;
    fputs("burse: its folder has too long a path, or there is no home\n", stderr);
    return false;
}

// log


static const char *text_of(const struct line *line, const char *key) {
    const char *text = "";
    line_text(line, key, &text);
    return text;
}

static double real_of(const struct line *line, const char *key) {
    double value = 0;
    line_real(line, key, &value);
    return value;
}

static bool is_yes(const struct line *line, const char *key) {
    return strcmp(text_of(line, key), "yes") == 0;
}

static void show_cores(double cores) {
    char text[SETTINGS_TEXT];
    settings_show(text, round(cores * 10) / 10);
    printf("%s core%s", text, strcmp(text, "1") == 0 ? "" : "s");
}

static void show_ask(const struct line *line) {
    const char *kind = text_of(line, "for");
    double want = real_of(line, "want");
    double memory = real_of(line, "memory");
    fputs("asks for ", stdout);
    if (strcmp(kind, "quiet") == 0) {
        fputs("a quiet Mac", stdout);
    } else if (strcmp(kind, "gpu") == 0) {
        fputs("the GPU", stdout);
    } else if (is_yes(line, "slot")) {
        fputs("a slot", stdout);
    } else {
        if (want > 0) show_cores(want);
        if (want > 0 && memory > 0) fputs(" and ", stdout);
        if (memory > 0) printf("%.1f GB", memory);
        if (strcmp(kind, "fixed") == 0) fputs(", all or none", stdout);
        if (strcmp(kind, "guest") == 0) fputs(" for a guest", stdout);
    }
    if (real_of(line, "have") > 0) printf(", with %.0f running", real_of(line, "have"));
    if (strcmp(text_of(line, "waited"), "no") == 0) fputs(", with nobody waiting on it", stdout);
    if (is_yes(line, "wait")) fputs(", and will wait its turn", stdout);
}

static void show_told(const struct line *line) {
    const char *kind = text_of(line, "for");
    bool gpu = strcmp(kind, "gpu") == 0;
    if (gpu || strcmp(kind, "quiet") == 0) {
        fputs(gpu ? "is told that the GPU is " : "is told that the Mac is ", stdout);
        if (!is_yes(line, "fits")) fputs("not ", stdout);
        fputs(gpu ? "free" : "calm", stdout);
    } else if (!is_yes(line, "fits")) {
        fputs("is told that it does not fit", stdout);
    } else if (is_yes(line, "slot")) {
        fputs(is_yes(line, "room") ? "is told that it may start"
                                   : "is told that there is no room",
              stdout);
    } else if (strcmp(kind, "cores") == 0) {
        fputs("is told ", stdout);
        show_cores(real_of(line, "cores"));
    } else {
        fputs("is told that it fits", stdout);
    }
    const char *reason = text_of(line, "reason");
    if (strcmp(reason, "shared") == 0) fputs(", sharing with others", stdout);
    if (strcmp(reason, "outside") == 0) fputs(", as other work has the rest", stdout);
    if (strcmp(reason, "capacity") == 0) fputs(", which is all there are to give", stdout);
    if (strcmp(reason, "cores") == 0) fputs(", as there are too few cores free", stdout);
    if (strcmp(reason, "memory") == 0) fputs(", as there is too little memory", stdout);
    if (strcmp(reason, "pressure") == 0) fputs(", as memory is short", stdout);
    if (strcmp(reason, "first") == 0) fputs(", as nothing else has begun", stdout);
    if (strcmp(reason, "quiet") == 0) fputs(", as a quiet run is held", stdout);
    if (strcmp(reason, "held") == 0) fputs(", as another caller has it", stdout);
    if (strcmp(reason, "hot") == 0) fputs(", as the Mac is hot", stdout);
    if (strcmp(reason, "busy") == 0) fputs(", as others are at work", stdout);
    double busy;
    if (line_real(line, "busy", &busy)) {
        printf("; %.1f of %.0f busy", busy, real_of(line, "pcores"));
    } else {
        fputs("; no readings", stdout);
    }
}

static void show_yield(const struct line *line) {
    fputs("is asked to come down to ", stdout);
    show_cores(real_of(line, "cores"));
    printf(" from %s", text_of(line, "was"));
    const char *reason = text_of(line, "reason");
    if (strcmp(reason, "memory") == 0) fputs(", as memory is short", stdout);
    if (strcmp(reason, "hot") == 0) fputs(", as the Mac is hot", stdout);
    if (strcmp(reason, "fit") == 0) fputs(", as others wait to fit", stdout);
    if (strcmp(reason, "waited") == 0) fputs(", as someone waits on other work", stdout);
}

static void show_set(const struct line *line) {
    if (line_find(line, "refused") == NULL) {
        printf("%s is now %s, and was %s", text_of(line, "key"), text_of(line, "value"),
               text_of(line, "was"));
        return;
    }
    if (real_of(line, "line") > 0) {
        printf("line %.0f of the settings is not used: ", real_of(line, "line"));
    } else {
        fputs("the settings file is not used: ", stdout);
    }
    show_name(text_of(line, "refused"));
}

// One sentence for one line of the log.
static void show_entry(const struct log_entry *entry) {
    const struct line *line = &entry->line;
    const char *verb = line->verb;
    show_start(entry);
    if (strcmp(verb, "ask") == 0) {
        show_ask(line);
    } else if (strcmp(verb, "told") == 0) {
        show_told(line);
    } else if (strcmp(verb, "fits") == 0) {
        printf("is let in after %.1f s", real_of(line, "took"));
    } else if (strcmp(verb, "yield") == 0) {
        show_yield(line);
    } else if (strcmp(verb, "yielded") == 0) {
        fputs("has come down to ", stdout);
        show_cores(real_of(line, "cores"));
        printf(" after %.1f s", real_of(line, "took"));
    } else if (strcmp(verb, "kept") == 0) {
        fputs("has not come down to ", stdout);
        show_cores(real_of(line, "cores"));
        printf(" in %.1f s", real_of(line, "took"));
    } else if (strcmp(verb, "begun") == 0) {
        printf("starts without being let in, after %.1f s", real_of(line, "took"));
    } else if (strcmp(verb, "over") == 0) {
        fputs("uses ", stdout);
        show_cores(real_of(line, "use"));
        printf(", and was told %s", text_of(line, "told"));
    } else if (strcmp(verb, "close") == 0) {
        printf("is done after %.1f s", real_of(line, "took"));
    } else if (strcmp(verb, "set") == 0) {
        show_set(line);
    } else if (strcmp(verb, "start") == 0) {
        printf("burse %s starts, on a Mac with %s performance cores", text_of(line, "version"),
               text_of(line, "pcores"));
    } else {
        fputs(verb, stdout);
    }
    putchar('\n');
}

// held

static void show_age(double seconds) {
    if (seconds < 100) {
        printf("  %5.0f s", seconds);
    } else if (seconds < 6000) {
        printf("  %5.0f m", seconds / 60);
    } else {
        printf("  %5.1f h", seconds / 3600);
    }
}

static void show_hold(void *context, const struct line *line) {
    int *shown = context;
    if ((*shown)++ == 0)
        printf("%-16s  %-6s  %9s  %5s  %7s  %s\n", "PROJECT", "FOR", "TOLD", "USE", "AGE",
               "COMMAND");
    const char *project = text_of(line, "project");
    show_name(project[0] != '\0' ? project : "(none)");
    int gap = 16 - (int)strlen(project[0] != '\0' ? project : "(none)");
    printf("%*s", gap > 0 ? gap : 0, "");

    char told[32];
    if (real_of(line, "want") > 0) {
        snprintf(told, sizeof told, "%.0f of %.0f", real_of(line, "told"), real_of(line, "want"));
    } else if (real_of(line, "memory") > 0) {
        snprintf(told, sizeof told, "%.1f GB", real_of(line, "memory"));
    } else {
        strlcpy(told, "-", sizeof told);
    }
    printf("  %-6s  %9s  %5.1f", is_yes(line, "slot") ? "slot" : text_of(line, "for"), told,
           real_of(line, "use"));
    show_age(real_of(line, "age"));
    fputs("  ", stdout);
    if (strcmp(text_of(line, "begun"), "no") == 0) fputs("[waiting] ", stdout);
    if (is_yes(line, "over")) fputs("[over] ", stdout);
    if (strcmp(text_of(line, "waited"), "no") == 0) fputs("[unwaited] ", stdout);
    show_name(text_of(line, "command"));
    putchar('\n');
}

int command_held(int count, char **arguments) {
    (void)arguments;
    if (count != 0) {
        fputs("usage: burse held\n", stderr);
        return USAGE_ERROR;
    }
    int shown = 0;
    if (!ask_table("held", show_hold, &shown)) {
        fputs("burse: there is no agent\n", stderr);
        return 1;
    }
    if (shown == 0) puts("Nobody holds anything.");
    return 0;
}

int command_log(int count, char **arguments) {
    double now = log_now();
    // Today's, or with --follow what comes from now on.
    double since = -1, until = INFINITY;
    const char *project = NULL;
    bool raw = false, follow = false, good = true;
    for (int i = 0; i < count && good; i++) {
        const char *option = arguments[i];
        const char *value = i + 1 < count ? arguments[i + 1] : NULL;
        if (strcmp(option, "--raw") == 0) {
            raw = true;
            continue;
        }
        if (strcmp(option, "--follow") == 0) {
            follow = true;
            continue;
        }
        i++;
        if (value == NULL) {
            good = false;
        } else if (strcmp(option, "--project") == 0) {
            project = value;
        } else if (strcmp(option, "--since") == 0) {
            good = log_time(value, now, false, &since);
        } else if (strcmp(option, "--until") == 0) {
            good = log_time(value, now, true, &until);
        } else {
            good = false;
        }
    }
    if (!good) {
        fputs("usage: burse log [--project <name>] [--since <time>] [--until <time>]\n"
              "                 [--follow] [--raw]\n"
              "A time is 10m ago (or s, h, d), 14:30 today, 2026-12-30, or '2026-12-30 14:30'.\n"
              "Without --since it is today's log, or with --follow what comes from now on.\n",
              stderr);
        return USAGE_ERROR;
    }
    if (since < 0 && follow) since = now;
    if (since < 0) since = log_day(now);

    struct paths paths;
    if (!find_paths(&paths)) return 1;
    if (!follow && !show_readable(paths.logs)) return 1;
    static struct log_reader reader;
    log_open(&reader, paths.logs, since, until);
    for (;;) {
        struct log_entry entry;
        while (log_next(&reader, &entry)) {
            // What is of no project is left out when one is asked for.
            const char *its;
            if (project != NULL &&
                (!line_text(&entry.line, "project", &its) || strcmp(its, project) != 0))
                continue;
            if (raw) {
                fwrite(entry.text, 1, entry.length, stdout);
            } else {
                show_entry(&entry);
            }
        }
        if (!follow || log_now() > until) break;
        fflush(stdout);
        usleep(200000);
    }
    log_close(&reader);
    if (reader.skipped > 0)
        fprintf(stderr, "burse: %lu lines could not be read\n", reader.skipped);
    return 0;
}

// ask

int command_ask(int count, char **arguments) {
    struct request request;
    if (request_is_help(count, arguments)) {
        request_usage(stdout, "ask");
        return 0;
    }
    if (!request_read(&request, "ask", count, arguments)) return USAGE_ERROR;
    burse_t burse;
    request_ask(&request, &burse);
    if (request.slot || strcmp(request.kind, "cores") != 0) {
        puts(burse.room && burse.fits ? "yes" : "no");
    } else {
        printf("%d\n", burse.figure);
    }
    burse_close(&burse);
    return 0;
}

// set

static void take_setting(void *context, const struct line *line) {
    const char *name;
    double value;
    if (!line_text(line, "key", &name) || !line_real(line, "value", &value)) return;
    const struct settings_key *key = settings_find(name);
    if (key != NULL) settings_put(context, key, value);
}

static void say_refused(void *context, int line, const char *text) {
    if (line == 0) {
        fprintf(stderr, "burse: %s is not used: %s\n", (const char *)context, text);
    } else {
        fprintf(stderr, "burse: %s:%d is not used: %s\n", (const char *)context, line, text);
    }
}

// What is in force, from the agent, or from the file when there is no agent.
static struct settings find_settings(struct paths *paths) {
    struct settings_file file = {.path = paths->settings, .now = settings_defaults};
    settings_look(&file, say_refused, paths->settings);
    struct settings told = file.now;
    if (ask_table("settings", take_setting, &told)) return told;
    fputs("burse: there is no agent, and this is what the file says\n", stderr);
    return file.now;
}

static void show_settings(struct paths *paths) {
    const struct settings settings = find_settings(paths);
    for (int i = 0; i < SETTINGS_KEYS; i++) {
        const struct settings_key *key = &settings_keys[i];
        double value = settings_get(&settings, key);
        double usual = settings_get(&settings_defaults, key);
        char text[SETTINGS_TEXT], usual_text[SETTINGS_TEXT];
        settings_show(text, value);
        settings_show(usual_text, usual);
        printf("%-14s  %6s  %s", key->name, text, key->meaning);
        if (value != usual) printf(" (default %s)", usual_text);
        puts("");
    }
}

int command_set(int count, char **arguments) {
    if (count > 2 || (count > 0 && arguments[0][0] == '-')) {
        fputs("usage: burse set [<key> [<value>|default]]\n", stderr);
        return USAGE_ERROR;
    }
    struct paths paths;
    if (count == 0) {
        if (!find_paths(&paths)) return 1;
        show_settings(&paths);
        return 0;
    }

    const struct settings_key *key = settings_find(arguments[0]);
    if (key == NULL) {
        fprintf(stderr, "burse: there is no setting '%s'; `burse set` shows them all\n",
                arguments[0]);
        return USAGE_ERROR;
    }
    char text[SETTINGS_TEXT];
    if (count == 1) {
        if (!find_paths(&paths)) return 1;
        const struct settings settings = find_settings(&paths);
        settings_show(text, settings_get(&settings, key));
        puts(text);
        return 0;
    }

    bool usual = strcmp(arguments[1], "default") == 0;
    double value;
    if (!usual && !settings_value(key, arguments[1], &value)) {
        char least[SETTINGS_TEXT], most[SETTINGS_TEXT];
        settings_show(least, key->least);
        settings_show(most, key->most);
        fprintf(stderr, "burse: %s is a number from %s to %s, and not '%s'\n", key->name, least,
                most, arguments[1]);
        return USAGE_ERROR;
    }
    if (!find_paths(&paths)) return 1;
    if (!usual) settings_show(text, value);
    if (settings_change(paths.settings, key, usual ? NULL : text)) return 0;
    fprintf(stderr, "burse: cannot change %s: %s\n", paths.settings, strerror(errno));
    return 1;
}
