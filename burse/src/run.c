// `burse run` asks and then becomes the command, so that the command has the
// process id, the terminal, the signals and the exit status it would have had.
// What it holds is held by the connection, which it takes with it.
//
// It stays, and has the command as its child, for the two things that it does
// from outside: to stop a command that may be stopped, and to hold back the job
// slots of a build. It then passes on the signals it is sent, and ends as the
// command ended.

#include "commands.h"
#include "jobs.h"
#include "paths.h"
#include "request.h"
#include "settings.h"

#include <errno.h>
#include <pthread/spawn.h>
#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/event.h>
#include <sys/resource.h>
#include <sys/wait.h>

extern char **environ;

enum {
    KEPT_FROM = 100, // above the descriptors that scripts open and close by number
    NOT_RUN = 126,   // as a shell says it
    NOT_FOUND = 127,
};

// Leaves the connection open in the command.
static void keep(burse_t *burse) {
    if (burse->socket < 0) return;
    int kept = fcntl(burse->socket, F_DUPFD, KEPT_FROM);
    if (kept < 0) {
        fcntl(burse->socket, F_SETFD, 0);
        return;
    }
    close(burse->socket);
    burse->socket = kept;
}

static int say_not_run(const char *command, int problem) {
    fprintf(stderr, "burse run: %s: %s\n", command,
            problem == ENOENT ? "command not found" : strerror(problem));
    return problem == ENOENT ? NOT_FOUND : NOT_RUN;
}

static int become(const struct request *request, burse_t *burse) {
    keep(burse);
    posix_spawnattr_t attributes;
    int problem = posix_spawnattr_init(&attributes);
    if (problem == 0) {
        posix_spawnattr_setflags(&attributes, POSIX_SPAWN_SETEXEC);
        // The tier is that of the command and of all that it starts.
        if (burse->lower) posix_spawnattr_set_qos_class_np(&attributes, QOS_CLASS_UTILITY);
        problem = posix_spawnp(NULL, request->command[0], NULL, &attributes, request->command,
                               environ);
    }
    return say_not_run(request->command[0], problem);
}

// As a parent

static const int passed_on[] = {SIGINT, SIGTERM, SIGHUP, SIGQUIT};
enum { PASSED_ON = sizeof passed_on / sizeof *passed_on };

static volatile pid_t child;               // 0 before it is there, and once it has ended
static bool grouped;                       // it has a process group of its own
static volatile sig_atomic_t was_signaled; // it has been told to end, and is not stopped again

static void pass_on(int number, siginfo_t *info, void *context) {
    (void)context;
    int before = errno;
    if (child > 0 && grouped) {
        // One that is stopped will not hear of it until it goes on, which this
        // brings about.
        was_signaled = 1;
        kill(-child, number);
    } else if (child > 0 && info->si_pid != 0) {
        // What a key of the terminal sent, it has had from there itself.
        kill(child, number);
    }
    errno = before;
}

// Starts the command, with the signals as they were. Gives an errno.
static int start(const struct request *request, bool lower, const sigset_t *mask) {
    posix_spawnattr_t attributes;
    int problem = posix_spawnattr_init(&attributes);
    if (problem != 0) return problem;
    short flags = POSIX_SPAWN_SETSIGMASK;
    posix_spawnattr_setsigmask(&attributes, mask);
    if (grouped) {
        flags |= POSIX_SPAWN_SETPGROUP;
        posix_spawnattr_setpgroup(&attributes, 0);
    }
    posix_spawnattr_setflags(&attributes, flags);
    if (lower) posix_spawnattr_set_qos_class_np(&attributes, QOS_CLASS_UTILITY);
    pid_t pid = 0;
    problem = posix_spawnp(&pid, request->command[0], NULL, &attributes, request->command,
                           environ);
    posix_spawnattr_destroy(&attributes);
    if (problem == 0) child = pid;
    return problem;
}

static uint64_t find_pause_most(void) {
    static struct paths paths;
    struct settings_file file = {.now = settings_defaults};
    if (paths_find(&paths)) {
        file.path = paths.settings;
        settings_look(&file, NULL, NULL);
    }
    return (uint64_t)(file.now.pause_most * 1e9);
}

// A request to come down, met by stopping the command. It stands until burse says
// more than it did, or is gone.
static struct {
    int cores;  // that the command was given at its start
    int figure; // of the request, or 0
    bool stopped;
    uint64_t since;  // it was stopped
    uint64_t most;   // that it may be, in nanoseconds
    uint64_t not_before; // the next stop
} pause_state;

static void go_on(uint64_t now) {
    if (!pause_state.stopped) return;
    kill(-child, SIGCONT);
    pause_state.stopped = false;
    // It runs for as long as it was stopped before it is stopped again.
    pause_state.not_before = now + (now - pause_state.since);
}

// Stops the command or lets it go on, and gives the time to look again, or 0.
static uint64_t look_at_pause(burse_t *burse) {
    int figure = burse_figure(burse);
    uint64_t now = burse_private_now();
    if (burse->down) pause_state.figure = figure;
    burse->down = false;
    if (burse->socket < 0 || figure > pause_state.figure || was_signaled) pause_state.figure = 0;
    if (pause_state.figure == 0) {
        go_on(now);
        return 0;
    }
    if (pause_state.stopped && now - pause_state.since >= pause_state.most) go_on(now);
    if (!pause_state.stopped && now >= pause_state.not_before) {
        pause_state.most = find_pause_most();
        pause_state.since = now;
        pause_state.stopped = true;
        kill(-child, SIGSTOP);
        // A signal that came meanwhile was passed on before this.
        if (was_signaled) go_on(now);
        // So that burse hears of it at once.
        burse->asked_at = 0;
    }
    burse_may_start(burse, pause_state.stopped ? 0 : pause_state.cores);
    return pause_state.stopped ? pause_state.since + pause_state.most : pause_state.not_before;
}

static bool watch(int queue, int ident, short filter, unsigned int notes) {
    struct kevent event;
    EV_SET(&event, ident, filter, EV_ADD, notes, 0, NULL);
    return ident < 0 || kevent(queue, &event, 1, NULL, 0, NULL) == 0;
}

// Waits for the command to end, and does what burse asks meanwhile. Gives its
// status, as waitpid does.
static int attend(burse_t *burse, bool jobs) {
    int queue = kqueue();
    if (queue >= 0) fcntl(queue, F_SETFD, FD_CLOEXEC);
    // Once a process is on its way out, which may be a little before there is a
    // status to be had, it cannot be watched. The status is then waited for.
    bool ending = false;
    if (!watch(queue, child, EVFILT_PROC, NOTE_EXIT)) {
        ending = queue >= 0 && errno == ESRCH;
        if (!ending) queue = -1;
    }
    watch(queue, burse->socket, EVFILT_READ, 0);
    watch(queue, jobs_returned(), EVFILT_READ, 0);
    for (;;) {
        int status;
        pid_t ended = waitpid(child, &status, ending ? 0 : WNOHANG);
        if (ended == child || (ended < 0 && errno != EINTR)) {
            // The others of its group are not left stopped.
            if (pause_state.stopped) kill(-child, SIGCONT);
            return ended == child ? status : 0;
        }
        uint64_t next = 0;
        if (grouped) next = look_at_pause(burse);
        if (jobs) {
            burse_may_start(burse, jobs_running());
            jobs_allow(burse_figure(burse));
        }
        uint64_t now = burse_private_now();
        // Burse is asked again each second while that can change anything.
        bool asking = burse->socket >= 0 && (jobs || pause_state.figure > 0);
        uint64_t until = asking ? now + BURSE_ASK_EVERY / 4 : UINT64_MAX;
        if (queue < 0) until = now + BURSE_ASK_EVERY / 20;
        if (next > now && next < until) until = next;
        struct timespec wait = {(time_t)((until - now) / 1000000000),
                                (long)((until - now) % 1000000000)};
        struct kevent events[4];
        if (queue >= 0) {
            int count = kevent(queue, NULL, 0, events, 4, until != UINT64_MAX ? &wait : NULL);
            for (int i = 0; i < count; i++) {
                if (events[i].filter == EVFILT_PROC) ending = true;
            }
        } else {
            nanosleep(&wait, NULL);
        }
    }
}

static int run_as_parent(const struct request *request, burse_t *burse, bool jobs) {
    // From before the command is there until it is known, signals wait.
    sigset_t held, mask;
    sigemptyset(&held);
    for (int i = 0; i < PASSED_ON; i++) sigaddset(&held, passed_on[i]);
    sigprocmask(SIG_BLOCK, &held, &mask);
    for (int i = 0; i < PASSED_ON; i++) {
        struct sigaction action, was;
        // What was ignored stays so, for the command too.
        if (sigaction(passed_on[i], NULL, &was) != 0 || was.sa_handler == SIG_IGN) continue;
        memset(&action, 0, sizeof action);
        action.sa_sigaction = pass_on;
        action.sa_flags = SA_SIGINFO | SA_RESTART;
        sigfillset(&action.sa_mask);
        sigaction(passed_on[i], &action, NULL);
    }

    int problem = start(request, burse->lower, &mask);
    if (problem != 0) {
        jobs_end();
        return say_not_run(request->command[0], problem);
    }
    sigprocmask(SIG_SETMASK, &mask, NULL);
    int status = attend(burse, jobs);
    sigprocmask(SIG_BLOCK, &held, NULL);
    child = 0;
    jobs_end();
    burse_close(burse);
    if (!WIFSIGNALED(status)) return WEXITSTATUS(status);

    // By the same signal, and with no core file of burse's beside the command's.
    int number = WTERMSIG(status);
    struct rlimit none = {0, 0};
    setrlimit(RLIMIT_CORE, &none);
    signal(number, SIG_DFL);
    sigset_t only;
    sigemptyset(&only);
    sigaddset(&only, number);
    sigprocmask(SIG_UNBLOCK, &only, NULL);
    kill(getpid(), number);
    return 128 + number;
}

static bool is_named(const char *command, const char *name) {
    const char *slash = strrchr(command, '/');
    return strcmp(slash != NULL ? slash + 1 : command, name) == 0;
}

int command_run(int count, char **arguments) {
    struct request request;
    if (request_is_help(count, arguments)) {
        request_usage(stdout, "run");
        return 0;
    }
    if (!request_read(&request, "run", count, arguments)) return USAGE_ERROR;
    if (request.length == 0) {
        fputs("burse run: there is no command to run\n", stderr);
        return USAGE_ERROR;
    }

    bool jobs = request.jobs && !jobs_are_set();
    // Cargo keeps the slots it has for as long as it has work, so it is not said
    // to come down. What can narrow is not stopped, as less is lost.
    if (jobs && !is_named(request.command[0], "cargo")) {
        request.can = "narrow";
        request.pause = false;
    }
    // A command that has the terminal would lose it in a group of its own.
    if (request.pause && isatty(STDIN_FILENO)) {
        request.can = NULL;
        request.pause = false;
    }
    burse_t burse;
    request_ask(&request, &burse);
    if (request.cores > 0) {
        char cores[16];
        snprintf(cores, sizeof cores, "%d", burse.figure);
        setenv("BURSE_CORES", cores, 1);
    }
    if (jobs) {
        bool fifo = request.style != NULL ? strcmp(request.style, "fifo") == 0
                                          : is_named(request.command[0], "ninja");
        jobs = jobs_start(fifo ? JOBS_FIFO : JOBS_PIPES, request.cores, burse.figure);
    }
    pause_state.cores = burse.figure;
    grouped = request.pause;
    // With no burse there is nobody to stop it for.
    if (burse.socket < 0) grouped = false;
    return jobs || grouped ? run_as_parent(&request, &burse, jobs) : become(&request, &burse);
}
