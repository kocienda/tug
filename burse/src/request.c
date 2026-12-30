#include "request.h"

#include <limits.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

enum { CORES_MOST = 100000, MEMORY_MOST = 1000000 };
static const double usual_wait = 600;

void request_usage(FILE *to, const char *name) {
    fprintf(to,
            "usage: burse %s [<kind>] [--wait[=<seconds>]] [--waited yes|no]\n"
            "       [--can pause|requeue|nothing] [--project <name>] [--what <text>]%s\n",
            name, strcmp(name, "run") == 0 ? " -- <command>…" : "");
    fputs("kind: --slot | --cores <n> | --jobs <n> [--jobs-style pipes|fifo]\n"
          "      | --fixed --cores <n> [--memory <gb>] | --memory <gb>\n"
          "      | --guest --cores <n> --memory <gb> | --gpu | --quiet\n",
          to);
}

bool request_is_help(int count, char **arguments) {
    return count > 0 && strcmp(arguments[0], "--help") == 0;
}

static bool say(const char *name, const char *problem, const char *what) {
    fprintf(stderr, "burse %s: %s%s\n", name, problem, what);
    request_usage(stderr, name);
    return false;
}

static bool read_yes(const char *text, bool *value) {
    *value = strcmp(text, "yes") == 0;
    return *value || strcmp(text, "no") == 0;
}

static bool read_seconds(const char *text, double *value) {
    char *end;
    *value = strtod(text, &end);
    return end != text && *end == '\0' && isfinite(*value) && *value >= 0;
}

static const char *name_of(const char *path) {
    const char *slash = strrchr(path, '/');
    return slash != NULL ? slash + 1 : path;
}

static void cut_last(char *path) {
    char *slash = strrchr(path, '/');
    if (slash != NULL) *slash = '\0';
}

// Reads the `.git` file of a worktree in `folder`, and gives the repository that
// it belongs to: `<main checkout>/.git`. A submodule has such a file as well, and
// is a project of its own.
static bool find_main(const char *folder, const char *git, char main[PATH_MAX]) {
    FILE *file = fopen(git, "r");
    if (file == NULL) return false;
    char line[PATH_MAX], path[2 * PATH_MAX];
    bool read = fgets(line, sizeof line, file) != NULL;
    fclose(file);
    if (!read || strncmp(line, "gitdir: ", 8) != 0) return false;
    line[strcspn(line, "\r\n")] = '\0';
    const char *kept = line + 8;
    snprintf(path, sizeof path, "%s%s%s", kept[0] == '/' ? "" : folder, kept[0] == '/' ? "" : "/",
             kept);
    cut_last(path);
    if (strcmp(name_of(path), "worktrees") != 0) return false;
    cut_last(path);
    if (realpath(path, main) == NULL) strlcpy(main, path, PATH_MAX);
    return true;
}

void request_project(const char *folder, char *name, size_t room) {
    char at[PATH_MAX], git[PATH_MAX + 8], main[PATH_MAX];
    strlcpy(at, folder, sizeof at);
    while (at[0] != '\0') {
        struct stat status;
        snprintf(git, sizeof git, "%s/.git", at);
        if (stat(git, &status) == 0) {
            if (S_ISREG(status.st_mode) && find_main(at, git, main)) {
                if (strcmp(name_of(main), ".git") == 0) cut_last(main);
                strlcpy(name, name_of(main), room);
                // A repository with no checkout of its own is `app.git`.
                size_t length = strlen(name);
                if (length > 4 && strcmp(name + length - 4, ".git") == 0) name[length - 4] = '\0';
                return;
            }
            strlcpy(name, name_of(at), room);
            return;
        }
        cut_last(at);
    }
    strlcpy(name, name_of(folder), room);
}

bool request_read(struct request *request, const char *name, int count, char **arguments) {
    *request = (struct request){.kind = "cores", .wait = -1, .waited = true};
    static const char *const alone[] = {"--slot", "--guest", "--fixed", "--gpu", "--quiet"};
    const char *kind = NULL;
    const char *project = getenv("BURSE_PROJECT");
    const char *waited = getenv("BURSE_WAITED");
    // One that makes no sense is passed over, as it may be meant for others.
    if (waited != NULL && !read_yes(waited, &request->waited)) request->waited = true;

    int i = 0;
    for (; i < count && strncmp(arguments[i], "--", 2) == 0; i++) {
        const char *option = arguments[i];
        if (strcmp(option, "--") == 0) {
            i++;
            break;
        }
        const char *named = NULL;
        for (size_t j = 0; j < sizeof alone / sizeof *alone; j++) {
            if (strcmp(option, alone[j]) == 0) named = alone[j] + 2;
        }
        if (named != NULL) {
            if (kind != NULL && kind != named)
                return say(name, "it is one of --slot, --guest, --fixed, --gpu and --quiet", "");
            kind = named;
            continue;
        }
        if (strcmp(option, "--wait") == 0) {
            request->wait = usual_wait;
            continue;
        }
        if (strncmp(option, "--wait=", 7) == 0) {
            if (!read_seconds(option + 7, &request->wait))
                return say(name, "not a number of seconds: ", option + 7);
            continue;
        }
        bool cores = strcmp(option, "--cores") == 0;
        bool memory = strcmp(option, "--memory") == 0;
        bool wait_on = strcmp(option, "--waited") == 0;
        bool names = strcmp(option, "--project") == 0;
        bool jobs = strcmp(option, "--jobs") == 0;
        bool style = strcmp(option, "--jobs-style") == 0;
        bool can = strcmp(option, "--can") == 0;
        if (!cores && !memory && !wait_on && !names && !jobs && !style && !can &&
            strcmp(option, "--what") != 0)
            return say(name, "there is no option ", option);
        if (++i == count) return say(name, "a value is missing after ", option);
        const char *value = arguments[i];
        if (cores || jobs) {
            char *end;
            long number = strtol(value, &end, 10);
            if (end == value || *end != '\0' || number < 1 || number > CORES_MOST)
                return say(name, cores ? "not a number of cores: " : "not a number of jobs: ",
                           value);
            if (request->cores > 0 && jobs != request->jobs)
                return say(name, "--jobs does not go with --cores", "");
            request->cores = (int)number;
            request->jobs = jobs;
        } else if (style) {
            if (strcmp(value, "pipes") != 0 && strcmp(value, "fifo") != 0)
                return say(name, "--jobs-style is pipes or fifo, and not ", value);
            request->style = value;
        } else if (can) {
            request->pause = strcmp(value, "pause") == 0;
            // A command has no way to hear a request, so one that could requeue
            // its work is not said to: burse would ask it and wait for nothing.
            if (!request->pause && strcmp(value, "requeue") != 0 && strcmp(value, "nothing") != 0)
                return say(name, "--can is pause, requeue or nothing, and not ", value);
        } else if (memory) {
            char *end;
            request->memory = strtod(value, &end);
            // Less than a thousandth would be no memory at all on the socket.
            if (end == value || *end != '\0' || !(request->memory >= 0.001) ||
                request->memory > MEMORY_MOST)
                return say(name, "not a number of GB: ", value);
        } else if (wait_on) {
            if (!read_yes(value, &request->waited))
                return say(name, "--waited is yes or no, and not ", value);
        } else if (names) {
            project = value;
        } else {
            strlcpy(request->what, value, sizeof request->what);
        }
    }
    bool guest = kind != NULL && strcmp(kind, "guest") == 0;
    bool fixed = kind != NULL && strcmp(kind, "fixed") == 0;
    if (kind != NULL && !guest && !fixed && (request->cores > 0 || request->memory > 0))
        return say(name, "--cores and --memory do not go with --", kind);
    if (guest && (request->cores == 0 || request->memory == 0))
        return say(name, "--guest needs --cores and --memory", "");
    if (fixed && request->cores == 0) return say(name, "--fixed needs --cores", "");
    if (!guest && !fixed && request->cores > 0 && request->memory > 0)
        return say(name, "--cores with --memory needs --fixed or --guest", "");
    if (request->jobs && (kind != NULL || request->memory > 0))
        return say(name, "--jobs is a kind of its own", "");
    if (request->style != NULL && !request->jobs)
        return say(name, "--jobs-style needs --jobs", "");
    if (request->pause && (kind != NULL || request->cores == 0))
        return say(name, "--can pause needs --cores or --jobs, and no other kind", "");
    if (request->pause) request->can = "pause";
    if (kind != NULL && strcmp(kind, "slot") != 0) {
        request->kind = kind;
    } else if (request->memory > 0) {
        request->kind = "memory";
    } else if (request->cores == 0) {
        request->slot = true;
        request->cores = 1;
    }
    request->command = arguments + i;
    request->length = count - i;

    if (project != NULL && project[0] != '\0') {
        strlcpy(request->project, project, sizeof request->project);
    } else {
        char folder[PATH_MAX];
        if (getcwd(folder, sizeof folder) != NULL)
            request_project(folder, request->project, sizeof request->project);
    }
    if (request->what[0] == '\0') {
        // The whole command, joined up, as far as there is room.
        size_t used = 0;
        for (int part = 0; part < request->length && used < sizeof request->what; part++) {
            int length = snprintf(request->what + used, sizeof request->what - used, "%s%s",
                                  part > 0 ? " " : "", request->command[part]);
            used += length > 0 ? (size_t)length : 0;
        }
    }
    return true;
}

void request_ask(const struct request *request, burse_t *burse) {
    burse_open(burse, request->project, request->what, request->waited ? 0 : BURSE_UNWAITED);
    if (strcmp(request->kind, "cores") != 0) {
        burse_private_whole(burse, request->kind, request->cores, request->memory, request->wait);
        return;
    }
    burse->can = request->can;
    burse->slot = request->slot;
    burse->wait = request->wait >= 0;
    burse_width(burse, request->cores);
    if (burse->wait) burse_private_wait(burse, request->wait);
}
