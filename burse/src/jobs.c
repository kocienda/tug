#include "jobs.h"

#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/stat.h>
#include <unistd.h>

enum {
    KEPT_FROM = 100,   // above the descriptors that scripts open and close by number
    SLOTS_MOST = 1000, // so that they fit in the smallest pipe that macOS makes
    READERS_MOST = 64,
};
static const char *const pipe_name = "burse-jobs.";

static struct {
    pthread_mutex_t lock;
    enum jobs_style style;
    bool set;
    int slots;
    int kept_back; // how many are to be here
    int here;      // and how many are
    int readers;   // threads that wait for one
    int take;      // where the build takes one, as burse reads it
    int give;      // and as burse writes it
    int returned;
    char path[1024];
} jobs = {.lock = PTHREAD_MUTEX_INITIALIZER, .returned = -1};

bool jobs_are_set(void) {
    const char *flags = getenv("MAKEFLAGS");
    return flags != NULL && strstr(flags, "--jobserver") != NULL;
}

// Adds to MAKEFLAGS, before the variables that may be at its end.
static void add_flags(const char *more) {
    const char *flags = getenv("MAKEFLAGS");
    if (flags == NULL) flags = "";
    const char *variables = strncmp(flags, "-- ", 3) == 0 ? flags : strstr(flags, " -- ");
    int before = variables != NULL ? (int)(variables - flags) : (int)strlen(flags);
    char *all = NULL;
    if (asprintf(&all, "%.*s %s%s%s", before, flags, more, variables == flags ? " " : "",
                 variables != NULL ? variables : "") < 0)
        return;
    setenv("MAKEFLAGS", all, 1);
    free(all);
}

// Threads and slots

static int unused(void) {
    int count = 0;
    return ioctl(jobs.take, FIONREAD, &count) == 0 ? count : 0;
}

// Gives the build what need not be kept back. Under the lock, as is what follows.
static void give(void) {
    while (jobs.here > jobs.kept_back) {
        ssize_t count = write(jobs.give, "+", 1);
        if (count < 0 && errno == EINTR) continue;
        if (count != 1) return;
        jobs.here--;
    }
}

static bool is_short(void) {
    if (jobs.here >= jobs.kept_back) return false;
    // With two pipes, what a job has comes back to burse alone, and only what the
    // build has not taken is to be fetched.
    return jobs.style == JOBS_FIFO || unused() > 0;
}

// Reads without a limit on the wait, as the build's own end may not be changed
// to one that does not wait. A slot that comes when it is no longer wanted here
// goes back.
static void *read_slots(void *context) {
    (void)context;
    pthread_mutex_lock(&jobs.lock);
    while (is_short()) {
        pthread_mutex_unlock(&jobs.lock);
        char byte;
        ssize_t count = read(jobs.take, &byte, 1);
        int problem = errno;
        pthread_mutex_lock(&jobs.lock);
        if (count == 1) {
            jobs.here++;
        } else if (count == 0 || (problem != EINTR && problem != EAGAIN)) {
            break;
        } else {
            // The build may have made its end one that does not wait.
            pthread_mutex_unlock(&jobs.lock);
            usleep(2000);
            pthread_mutex_lock(&jobs.lock);
        }
        give();
    }
    jobs.readers--;
    pthread_mutex_unlock(&jobs.lock);
    return NULL;
}

static void fetch(void) {
    int wanted = jobs.kept_back - jobs.here;
    if (jobs.style == JOBS_PIPES && unused() < wanted) wanted = unused();
    if (wanted > READERS_MOST) wanted = READERS_MOST;
    // Signals are for the first thread, which says when they may come.
    sigset_t all, before;
    sigfillset(&all);
    pthread_sigmask(SIG_SETMASK, &all, &before);
    while (jobs.readers < wanted) {
        pthread_t thread;
        if (pthread_create(&thread, NULL, read_slots, NULL) != 0) break;
        pthread_detach(thread);
        jobs.readers++;
    }
    pthread_sigmask(SIG_SETMASK, &before, NULL);
}

void jobs_allow(int allowed) {
    if (!jobs.set) return;
    pthread_mutex_lock(&jobs.lock);
    if (allowed < 1) allowed = 1;
    jobs.kept_back = allowed < jobs.slots ? jobs.slots - allowed : 0;
    char bytes[256];
    ssize_t count;
    while (jobs.returned >= 0 && (count = read(jobs.returned, bytes, sizeof bytes)) > 0)
        jobs.here += (int)count;
    give();
    fetch();
    pthread_mutex_unlock(&jobs.lock);
}

int jobs_running(void) {
    if (!jobs.set) return 0;
    pthread_mutex_lock(&jobs.lock);
    int running = jobs.slots - jobs.here - unused();
    pthread_mutex_unlock(&jobs.lock);
    return running > 1 ? running : 1;
}

int jobs_returned(void) {
    return jobs.returned;
}

// Starting

static bool move_up(int *one) {
    int kept = fcntl(*one, F_DUPFD, KEPT_FROM);
    if (kept < 0) return false;
    close(*one);
    *one = kept;
    return true;
}

// The build is given all four ends, and uses two. If burse is killed, the pipes
// are then still whole, and the build goes on.
static bool start_pipes(void) {
    int take[2] = {-1, -1}, back[2] = {-1, -1};
    if (pipe(take) != 0 || pipe(back) != 0 || !move_up(&take[0]) || !move_up(&take[1]) ||
        !move_up(&back[0]) || !move_up(&back[1]) || fcntl(back[0], F_SETFL, O_NONBLOCK) != 0) {
        for (int i = 0; i < 2; i++) {
            if (take[i] >= 0) close(take[i]);
            if (back[i] >= 0) close(back[i]);
        }
        return false;
    }
    jobs.take = take[0];
    jobs.give = take[1];
    jobs.returned = back[0];
    char flags[128];
    // Each version of make knows one of the two names.
    snprintf(flags, sizeof flags, "--jobserver-fds=%d,%d --jobserver-auth=%d,%d -j", take[0],
             back[1], take[0], back[1]);
    add_flags(flags);
    return true;
}

// Takes away the pipes of those that were killed before they could.
static void clear_old(const char *folder) {
    DIR *all = opendir(folder);
    if (all == NULL) return;
    const struct dirent *each;
    while ((each = readdir(all)) != NULL) {
        size_t start = strlen(pipe_name);
        if (strncmp(each->d_name, pipe_name, start) != 0) continue;
        char *end;
        long pid = strtol(each->d_name + start, &end, 10);
        if (end == each->d_name + start || *end != '\0' || pid <= 1) continue;
        struct stat status;
        if (kill((pid_t)pid, 0) == 0 || errno != ESRCH) continue;
        if (fstatat(dirfd(all), each->d_name, &status, AT_SYMLINK_NOFOLLOW) == 0 &&
            S_ISFIFO(status.st_mode))
            unlinkat(dirfd(all), each->d_name, 0);
    }
    closedir(all);
}

static bool start_fifo(int slots) {
    char folder[512];
    const char *named = getenv("TMPDIR");
    // A space would end the flag that names the pipe.
    if (named != NULL && named[0] == '/' && strpbrk(named, " \t\\$") == NULL &&
        strlcpy(folder, named, sizeof folder) < sizeof folder) {
        // as it is
    } else {
        size_t length = confstr(_CS_DARWIN_USER_TEMP_DIR, folder, sizeof folder);
        if (length == 0 || length > sizeof folder) return false;
    }
    clear_old(folder);
    snprintf(jobs.path, sizeof jobs.path, "%s/%s%d", folder, pipe_name, getpid());
    if (mkfifo(jobs.path, 0600) != 0) {
        jobs.path[0] = '\0';
        return false;
    }
    int both = open(jobs.path, O_RDWR | O_CLOEXEC);
    if (both < 0) {
        jobs_end();
        return false;
    }
    jobs.take = jobs.give = both;
    char flags[1200];
    snprintf(flags, sizeof flags, "-j%d --jobserver-auth=fifo:%s", slots, jobs.path);
    add_flags(flags);
    return true;
}

bool jobs_start(enum jobs_style style, int slots, int allowed) {
    jobs.style = style;
    jobs.slots = slots < SLOTS_MOST ? slots : SLOTS_MOST;
    jobs.set = style == JOBS_PIPES ? start_pipes() : start_fifo(slots);
    if (!jobs.set) {
        char flags[32];
        snprintf(flags, sizeof flags, "-j%d", allowed);
        add_flags(flags);
        return false;
    }
    // All but the first, which a build has without asking.
    jobs.here = jobs.slots - 1;
    jobs_allow(allowed);
    return true;
}

void jobs_end(void) {
    if (jobs.path[0] != '\0') unlink(jobs.path);
    jobs.path[0] = '\0';
}
