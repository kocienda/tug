// `burse install` puts this program where no build can change or delete it, and
// has launchd run it as the agent for whoever asks. `burse uninstall`
// undoes that, and leaves the settings and the log.
//
// Two options are for tests, and for them alone: `--label <name>` is what
// launchd knows the agent by, and `--into <folder>` holds everything, so that
// nothing outside it is written.

#include "commands.h"
#include "paths.h"

#include <ctype.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <mach-o/dyld.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;

enum {
    PROGRAM_MOST = 64 * 1024 * 1024,
    PLIST_MOST = 64 * 1024,
    TRIES = 100, // of a twentieth of a second
};

struct places {
    struct paths paths;
    const char *label;
    bool own_folder; // --into was given
    char target[256]; // what launchctl calls the agent
    char domain[32];
    char bin[PATH_ROOM];
    char program[PATH_ROOM];
    char link_folder[PATH_ROOM]; // empty when no link is made
    char link[PATH_ROOM];
    char plist_folder[PATH_ROOM];
    char plist[PATH_ROOM];
};

static bool say(const char *what, const char *path) {
    fprintf(stderr, "burse: cannot %s %s: %s\n", what, path, strerror(errno));
    return false;
}

static bool join(char path[PATH_ROOM], const char *folder, const char *name) {
    int length = snprintf(path, PATH_ROOM, "%s/%s", folder, name);
    if (length > 0 && length < PATH_ROOM) return true;
    errno = ENAMETOOLONG;
    return say("use", folder);
}

static bool find_places(struct places *places, const char *command, int count, char **arguments) {
    static char into[PATH_MAX];
    *places = (struct places){.label = "com.kocienda.burse"};
    // Where the agent of this user is does not hang on what this shell has set.
    unsetenv("BURSE_DIR");
    for (int i = 0; i < count; i += 2) {
        if (i + 1 < count && strcmp(arguments[i], "--label") == 0) {
            places->label = arguments[i + 1];
        } else if (i + 1 < count && strcmp(arguments[i], "--into") == 0) {
            if (realpath(arguments[i + 1], into) == NULL) return say("find", arguments[i + 1]);
            places->own_folder = true;
            setenv("BURSE_DIR", into, 1);
        } else {
            fprintf(stderr, "usage: burse %s\n", command);
            return false;
        }
    }
    for (const char *at = places->label; *at != '\0'; at++) {
        if (isalnum((unsigned char)*at) || *at == '.' || *at == '-') continue;
        fprintf(stderr, "burse: '%s' is no label\n", places->label);
        return false;
    }
    if (!paths_find(&places->paths)) {
        fputs("burse: its folder has too long a path, or there is no home\n", stderr);
        return false;
    }
    const char *folder = places->paths.folder;
    char name[128];
    snprintf(name, sizeof name, "%s.plist", places->label);
    snprintf(places->domain, sizeof places->domain, "gui/%u", getuid());
    snprintf(places->target, sizeof places->target, "%s/%s", places->domain, places->label);
    if (!join(places->bin, folder, "bin") || !join(places->program, places->bin, "burse"))
        return false;
    // With --into, that folder stands for the home folder in these.
    char home[PATH_ROOM];
    strlcpy(home, folder, sizeof home);
    if (!places->own_folder) {
        char *library = strstr(home, "/Library/Application Support/burse");
        if (library != NULL) *library = '\0';
    }
    return join(places->link_folder, home, ".local/bin") &&
           join(places->link, places->link_folder, "burse") &&
           join(places->plist_folder, home, "Library/LaunchAgents") &&
           join(places->plist, places->plist_folder, name);
}

// Runs a program, with nothing to read. What it prints is thrown away, or kept
// in `output`. Gives its exit status, or -1.
static int run(const char *const *arguments, char *output, size_t room) {
    int ends[2] = {-1, -1};
    if (output != NULL && pipe(ends) != 0) return -1;
    posix_spawn_file_actions_t actions;
    posix_spawn_file_actions_init(&actions);
    posix_spawn_file_actions_addopen(&actions, 0, "/dev/null", O_RDONLY, 0);
    if (output != NULL) {
        posix_spawn_file_actions_adddup2(&actions, ends[1], 1);
        posix_spawn_file_actions_addclose(&actions, ends[0]);
        posix_spawn_file_actions_addclose(&actions, ends[1]);
    } else {
        posix_spawn_file_actions_addopen(&actions, 1, "/dev/null", O_WRONLY, 0);
    }
    posix_spawn_file_actions_addopen(&actions, 2, "/dev/null", O_WRONLY, 0);
    pid_t pid;
    int problem = posix_spawn(&pid, arguments[0], &actions, NULL, (char *const *)arguments, environ);
    posix_spawn_file_actions_destroy(&actions);
    if (output != NULL) {
        close(ends[1]);
        size_t used = 0;
        ssize_t count;
        while (problem == 0 && used + 1 < room &&
               ((count = read(ends[0], output + used, room - 1 - used)) > 0 ||
                (count < 0 && errno == EINTR)))
            used += count > 0 ? (size_t)count : 0;
        output[used] = '\0';
        close(ends[0]);
    }
    int status;
    if (problem != 0) return -1;
    while (waitpid(pid, &status, 0) < 0) {
        if (errno != EINTR) return -1;
    }
    return WIFEXITED(status) ? WEXITSTATUS(status) : -1;
}

static int launchctl(const char *verb, const char *first, const char *second) {
    const char *arguments[] = {"/bin/launchctl", verb, first, second, NULL};
    return run(arguments, NULL, 0);
}

static bool is_loaded(const struct places *places) {
    return launchctl("print", places->target, NULL) == 0;
}

// Takes the agent away from launchd, which ends it.
static bool unload(const struct places *places) {
    for (int i = 0; is_loaded(places); i++) {
        if (i == TRIES) {
            fprintf(stderr, "burse: launchd does not let go of %s\n", places->label);
            return false;
        }
        // It goes on ending after launchctl is done.
        if (i % 20 == 0) launchctl("bootout", places->target, NULL);
        usleep(50000);
    }
    return true;
}

static bool load(const struct places *places) {
    // One left by the agent before would look like that of this one.
    unlink(places->paths.socket);
    int status = 0;
    for (int i = 0; i < TRIES; i++) {
        // Refused for a moment after the last one has gone.
        status = launchctl("bootstrap", places->domain, places->plist);
        if (status == 0 || is_loaded(places)) break;
        status = status != 0 ? status : -1;
        usleep(50000);
    }
    if (!is_loaded(places)) {
        fprintf(stderr, "burse: launchd did not take %s (launchctl bootstrap: %d)\n",
                places->plist, status);
        return false;
    }
    for (int i = 0; i < 40; i++) {
        struct stat file;
        if (stat(places->paths.socket, &file) == 0 && S_ISSOCK(file.st_mode)) return true;
        usleep(50000);
    }
    fprintf(stderr, "burse: launchd made no socket at %s\n", places->paths.socket);
    return false;
}

static void put_text(char *plist, const char *text) {
    size_t used = strlen(plist);
    for (; *text != '\0'; text++) {
        const char one[2] = {*text, '\0'};
        const char *as = *text == '&'   ? "&amp;"
                         : *text == '<' ? "&lt;"
                         : *text == '>' ? "&gt;"
                                        : one;
        used += strlcpy(plist + used, as, PLIST_MOST - used);
    }
}

static void make_plist(const struct places *places, char plist[PLIST_MOST]) {
    strlcpy(plist,
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
            "<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" "
            "\"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n"
            "<plist version=\"1.0\">\n<dict>\n\t<key>Label</key>\n\t<string>",
            PLIST_MOST);
    put_text(plist, places->label);
    strlcat(plist, "</string>\n\t<key>ProgramArguments</key>\n\t<array>\n\t\t<string>", PLIST_MOST);
    put_text(plist, places->program);
    strlcat(plist, "</string>\n\t\t<string>agent</string>\n\t</array>\n", PLIST_MOST);
    if (places->own_folder) {
        strlcat(plist, "\t<key>EnvironmentVariables</key>\n\t<dict>\n\t\t<key>BURSE_DIR</key>\n"
                       "\t\t<string>", PLIST_MOST);
        put_text(plist, places->paths.folder);
        strlcat(plist, "</string>\n\t</dict>\n", PLIST_MOST);
    }
    // An agent that launchd held back on a full Mac would answer too late to be
    // of use, and 0600 in decimal is 384.
    strlcat(plist,
            "\t<key>ProcessType</key>\n\t<string>Interactive</string>\n"
            "\t<key>ThrottleInterval</key>\n\t<integer>1</integer>\n"
            "\t<key>Sockets</key>\n\t<dict>\n\t\t<key>Listener</key>\n\t\t<dict>\n"
            "\t\t\t<key>SockPathMode</key>\n\t\t\t<integer>384</integer>\n"
            "\t\t\t<key>SockPathName</key>\n\t\t\t<string>",
            PLIST_MOST);
    put_text(plist, places->paths.socket);
    strlcat(plist, "</string>\n\t\t</dict>\n\t</dict>\n</dict>\n</plist>\n", PLIST_MOST);
}

// Whether the program there is of a later version than this one. One that cannot
// say which it is, is not.
static bool is_newer(const char *program) {
    const char *arguments[] = {program, "version", NULL};
    char text[64];
    int there[3], here[3];
    if (run(arguments, text, sizeof text) != 0 ||
        sscanf(text, "burse %d.%d.%d", &there[0], &there[1], &there[2]) != 3 ||
        sscanf(BURSE_VERSION, "%d.%d.%d", &here[0], &here[1], &here[2]) != 3)
        return false;
    for (int i = 0; i < 3; i++) {
        if (there[i] != here[i]) return there[i] > here[i];
    }
    return false;
}

// Puts a file there if it is not so already. False when it cannot.
static bool put(const char *path, const void *bytes, size_t length, mode_t mode, bool *changed) {
    struct stat status;
    size_t there = 0;
    char *old = paths_read_file(path, PROGRAM_MOST, &there, &status);
    bool same = old != NULL && there == length && memcmp(old, bytes, length) == 0 &&
                (status.st_mode & 0777) == mode;
    free(old);
    if (same) return true;
    *changed = true;
    return paths_put_file(path, bytes, length, mode) || say("write", path);
}

// Links the program from the folder where a person's own programs are, if there
// is one. What someone else has put there is left.
static void link_program(const struct places *places) {
    if (access(places->link_folder, F_OK) != 0) return;
    char target[PATH_ROOM] = "";
    if (readlink(places->link, target, sizeof target - 1) > 0 &&
        strcmp(target, places->program) == 0)
        return;
    if (symlink(places->program, places->link) == 0) return;
    if (errno == EEXIST) {
        fprintf(stderr, "burse: %s is not burse's own, and was left as it is\n", places->link);
    } else {
        say("link", places->link);
    }
}

int command_install(int count, char **arguments) {
    static struct places places;
    if (!find_places(&places, "install", count, arguments)) return USAGE_ERROR;

    char own[PATH_MAX], real[PATH_MAX];
    uint32_t room = sizeof own;
    struct stat status;
    size_t length = 0;
    char *program = NULL;
    if (_NSGetExecutablePath(own, &room) != 0 || realpath(own, real) == NULL ||
        (program = paths_read_file(real, PROGRAM_MOST, &length, &status)) == NULL) {
        say("read", "this program");
        return 1;
    }
    if (!paths_make_folder(places.bin) || !paths_make_folder(places.plist_folder)) {
        say("make a folder in", places.paths.folder);
        free(program);
        return 1;
    }

    static char plist[PLIST_MOST];
    make_plist(&places, plist);
    bool newer = is_newer(places.program);
    bool changed = false;
    bool good = (newer || put(places.program, program, length, 0755, &changed)) &&
                put(places.plist, plist, strlen(plist), 0644, &changed);
    free(program);
    if (!good) return 1;
    link_program(&places);
    if (changed || !is_loaded(&places) || access(places.paths.socket, F_OK) != 0) {
        if (!unload(&places) || !load(&places)) return 1;
    }
    if (newer) {
        printf("A newer burse is installed already, and was kept: %s\n", places.program);
    } else {
        printf("burse %s is installed: %s\n", BURSE_VERSION, places.program);
    }
    return 0;
}

static bool take_away(const char *path) {
    return unlink(path) == 0 || errno == ENOENT || say("remove", path);
}

int command_uninstall(int count, char **arguments) {
    static struct places places;
    if (!find_places(&places, "uninstall", count, arguments)) return USAGE_ERROR;
    if (!unload(&places)) return 1;
    char target[PATH_ROOM] = "";
    if (readlink(places.link, target, sizeof target - 1) > 0 &&
        strcmp(target, places.program) == 0)
        take_away(places.link);
    bool good = take_away(places.plist);
    good = take_away(places.program) && good;
    good = take_away(places.paths.socket) && good;
    // Each goes only when nothing else is in it.
    rmdir(places.bin);
    if (!places.own_folder) rmdir(places.paths.folder);
    if (!good) return 1;
    printf("burse is uninstalled. Its log is still in %s\n", places.paths.logs);
    return 0;
}
