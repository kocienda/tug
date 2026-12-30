// Asking burse how much of this Mac to use, from C, Objective-C or C++.
//
// Copy this file into a project. It is the whole of it: there is no library, and
// a Mac without burse needs nothing. A caller names the width it would use with
// no burse, and that is the width it gets when burse is absent, slow or broken,
// so there is no failure to handle.
//
//     static void test_one(size_t index, void *context) { … }
//
//     burse_each(test_count, 12, "slim", "tests", 0, test_one, tests);
//
// or, for a program that starts its own workers:
//
//     burse_t burse;
//     burse_open(&burse, "slim", "just ci", 0);
//     int width = burse_width(&burse, 12);
//     … before each further worker: if (burse_may_start(&burse, running)) …
//     burse_close(&burse);
//
// The first ask takes at most five milliseconds, and no later one waits at all,
// but for burse_fixed, burse_quiet and burse_gpu when they are told to.
// Nothing here prints, raises a signal or changes errno. A burse_t is for one
// thread at a time. What was asked for is held until burse_close or the end of
// the process, whichever is first.

#ifndef BURSE_H
#define BURSE_H

#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <pthread.h>
#include <pwd.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/qos.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <time.h>
#include <unistd.h>

#ifdef __cplusplus
extern "C" {
#endif

// For `flags`.
enum {
    BURSE_UNWAITED = 1,    // nobody is waiting on this work
    BURSE_CAN_NARROW = 2,  // it looks at burse_figure or burse_may_start as it goes, and
                           // comes down when the figure does; burse_each always can
    BURSE_CAN_REQUEUE = 4, // it can give up work that has begun and do it again later
    BURSE_LOWER = 8,       // for burse_each: when there are too many workers, those that
                           // are not done with an item go on with it at a low priority
};

// Its fields are burse's own.
typedef struct burse {
    int socket; // -1 when there is no burse to ask
    int flags;
    const char *kind;
    const char *can; // or NULL
    int want;
    int have;
    double memory; // GB
    bool slot;
    bool wait;

    bool answered; // the first ask was
    int figure;
    bool room;
    bool fits;
    bool lower; // told the utility tier
    bool down;  // asked to come down, and has not said that it did

    uint64_t spent;    // nanoseconds of the first ask's time
    uint64_t asked_at; // the last ask
    uint64_t open_at;  // the first ask with no answer yet, or 0
    uint64_t still_at; // the `still` with no answer yet, or 0
    size_t used;
    char in[1024];
    char names[1024]; // the words that say who asks
} burse_t;

// Says who is asking: the project, and what it is doing. False when there is no
// burse to ask, which a caller need not look at.
static inline bool burse_open(burse_t *b, const char *project, const char *what, int flags);

// How many workers to use now, of the `want` that would be used with no burse.
// At least 1 and at most `want`.
static inline int burse_width(burse_t *b, int want);

// Whether another worker may start beside the `running` ones. It asks again, at
// most once a second, and goes by the last answer that has come, or by a request
// to come down that has come since.
static inline bool burse_may_start(burse_t *b, int running);

// The latest figure. One that can narrow, and has more workers than this, lets
// the next that is done with its item end.
static inline int burse_figure(burse_t *b);

// Whether this many cores and this much memory fit now, all or none of them.
// Either may be 0. It waits up to `wait_seconds` for them to, and not at all at
// 0. The caller goes on whatever the answer, and holds what it asked for. It
// takes the place of anything asked for before with this burse_t.
static inline bool burse_fixed(burse_t *b, int cores, double memory_gb, double wait_seconds);

// Whether the Mac is calm, and nobody else has asked for it to be. It waits as
// burse_fixed does. Until burse_close the others are told to keep to one core
// each, but not those that this process starts.
static inline bool burse_quiet(burse_t *b, double wait_seconds);

// Whether the GPU is free, and nobody else has it. It waits as burse_fixed does.
static inline bool burse_gpu(burse_t *b, double wait_seconds);

// Moves the calling thread to the tier that burse told: the utility tier for
// work that nobody waits on, and otherwise none.
static inline void burse_take_tier(const burse_t *b);

// Moves the calling thread to the utility tier.
static inline void burse_lower_thread(void);

// Does `work` once for each index below `count`, on as many threads as burse
// says from one moment to the next, and returns when all are done. A worker too
// many ends when it is done with its item.
static inline void burse_each(size_t count, int want, const char *project, const char *what,
                              int flags, void (*work)(size_t index, void *context),
                              void *context);

static inline void burse_close(burse_t *b);

// What follows is how it is done, and is not for callers.

#define BURSE_MS ((uint64_t)1000000)
#define BURSE_PATIENCE (5 * BURSE_MS)     // for the first ask, all of it
#define BURSE_ASK_EVERY (1000 * BURSE_MS) // the answer rests on a mean of two seconds
#define BURSE_GONE (2000 * BURSE_MS)      // with no answer to a later ask

static inline uint64_t burse_private_now(void) {
    return clock_gettime_nsec_np(CLOCK_UPTIME_RAW);
}

// From here on the caller has what it would have with no burse.
static inline void burse_private_fail(burse_t *b) {
    if (b->socket >= 0) close(b->socket);
    b->socket = -1;
    b->figure = b->want;
    b->room = b->fits = true;
    b->lower = false;
    b->down = false;
    b->open_at = b->still_at = 0;
}

static inline bool burse_private_address(struct sockaddr_un *address) {
    memset(address, 0, sizeof *address);
    address->sun_family = AF_UNIX;
    const char *folder = getenv("BURSE_DIR");
    const char *inside = "";
    char text[4096];
    struct passwd user, *found = NULL;
    if (folder == NULL || folder[0] == '\0') {
        // Not $HOME, which some tools change for their children.
        if (getpwuid_r(getuid(), &user, text, sizeof text, &found) != 0 || found == NULL)
            return false;
        folder = user.pw_dir;
        inside = "/Library/Application Support/burse";
    }
    int length = snprintf(address->sun_path, sizeof address->sun_path, "%s%s/agent.sock", folder,
                          inside);
    return length > 0 && (size_t)length < sizeof address->sun_path;
}

// Gives a connected socket, or -1. It does not wait.
static inline int burse_private_connect(void) {
    struct sockaddr_un address;
    if (!burse_private_address(&address)) return -1;
    int one = socket(AF_UNIX, SOCK_STREAM, 0);
    if (one < 0) return -1;
    int on = 1;
    if (fcntl(one, F_SETFD, FD_CLOEXEC) == 0 && fcntl(one, F_SETFL, O_NONBLOCK) == 0 &&
        setsockopt(one, SOL_SOCKET, SO_NOSIGPIPE, &on, sizeof on) == 0 &&
        connect(one, (const struct sockaddr *)&address, sizeof address) == 0)
        return one;
    close(one);
    return -1;
}

// Adds ` key=value` to the names, as much of the value as there is room for
// below `most`.
static inline void burse_private_name(burse_t *b, const char *key, const char *value,
                                      size_t most) {
    static const char digits[] = "0123456789ABCDEF";
    size_t used = strlen(b->names);
    used += (size_t)snprintf(b->names + used, sizeof b->names - used, " %s=", key);
    for (; value != NULL && *value != '\0' && used + 4 < most; value++) {
        unsigned char byte = (unsigned char)*value;
        if (byte <= ' ' || byte == '%' || byte == '=' || byte == 0x7f) {
            b->names[used++] = '%';
            b->names[used++] = digits[byte >> 4];
            b->names[used++] = digits[byte & 15];
        } else {
            b->names[used++] = (char)byte;
        }
    }
    b->names[used] = '\0';
}

static inline bool burse_private_send(burse_t *b, const char *text, size_t length) {
    if (b->socket < 0) return false;
    ssize_t count;
    do {
        count = send(b->socket, text, length, 0);
    } while (count < 0 && errno == EINTR);
    // What it has no room for is not waited with either.
    if (count == (ssize_t)length) return true;
    burse_private_fail(b);
    return false;
}

static inline void burse_private_ask(burse_t *b) {
    char text[sizeof b->names + 256];
    char memory[40] = "";
    // In whole numbers, as a decimal point is a comma in some languages.
    long thousandths = (long)(b->memory * 1000 + 0.5);
    if (thousandths > 0)
        snprintf(memory, sizeof memory, " memory=%ld.%03ld", thousandths / 1000,
                 thousandths % 1000);
    int length = snprintf(text, sizeof text,
                          "ask v=1 for=%s want=%d have=%d waited=%s%s%s%s%s%s%s\n", b->kind, b->want,
                          b->have, b->flags & BURSE_UNWAITED ? "no" : "yes",
                          b->can != NULL ? " can=" : "", b->can != NULL ? b->can : "",
                          b->slot ? " slot=yes" : "", b->wait ? " wait=yes" : "", memory,
                          b->names);
    if (!burse_private_send(b, text, (size_t)length)) return;
    b->asked_at = burse_private_now();
    if (b->have <= b->figure) b->down = false;
    if (b->open_at == 0) b->open_at = b->asked_at;
}

// Reads a figure, of cores. 0 when there is none in the line.
static inline int burse_private_cores(const char *line);

// Copies the value of a word. False when the line has none, or a longer one.
static inline bool burse_private_word(const char *line, const char *key, char value[16]) {
    char start[24];
    int length = snprintf(start, sizeof start, " %s=", key);
    // No value has a space in it, so this is the start of a word.
    const char *at = strstr(line, start);
    if (at == NULL) return false;
    at += length;
    size_t size = strcspn(at, " ");
    if (size == 0 || size > 15) return false;
    memcpy(value, at, size);
    value[size] = '\0';
    return true;
}

static inline int burse_private_cores(const char *line) {
    char value[16];
    if (!burse_private_word(line, "cores", value)) return 0;
    if (strspn(value, "0123456789") != strlen(value) || strlen(value) > 6) return 0;
    return atoi(value);
}

// Reads one line. False when it is no answer that can be used.
static inline bool burse_private_line(burse_t *b, const char *line) {
    char value[16];
    if (strcmp(line, "fits") == 0) {
        b->room = b->fits = true;
        return true;
    }
    if (strcmp(line, "here") == 0) {
        b->still_at = 0;
        return true;
    }
    if (strncmp(line, "yield ", 6) == 0) {
        // It is advice, so one that makes no sense is passed over.
        int cores = burse_private_cores(line);
        if (cores < 1 || cores >= b->figure) return true;
        b->figure = cores;
        b->down = true;
        return true;
    }
    if (strncmp(line, "told ", 5) != 0) {
        // A word of a later burse is passed over. What is not a word, or says
        // that the ask was not understood, is no answer.
        size_t length = strspn(line, "abcdefghijklmnopqrstuvwxyz_");
        return length > 0 && (line[length] == ' ' || line[length] == '\0') &&
               strncmp(line, "error", 5) != 0;
    }
    if (!burse_private_word(line, "v", value) || strcmp(value, "1") != 0) return false;
    if (b->want > 0) {
        int cores = burse_private_cores(line);
        if (cores < 1) return false;
        b->figure = cores < b->want ? cores : b->want;
    }
    b->room = !burse_private_word(line, "room", value) || strcmp(value, "no") != 0;
    b->fits = !burse_private_word(line, "fits", value) || strcmp(value, "no") != 0;
    b->lower = burse_private_word(line, "tier", value) && strcmp(value, "utility") == 0;
    b->answered = true;
    b->open_at = 0;
    return true;
}

// Takes in what has come, without waiting.
static inline void burse_private_hear(burse_t *b) {
    while (b->socket >= 0) {
        ssize_t count = recv(b->socket, b->in + b->used, sizeof b->in - b->used, 0);
        if (count < 0 && errno == EINTR) continue;
        if (count < 0 && errno == EAGAIN) break;
        if (count <= 0) {
            burse_private_fail(b);
            return;
        }
        b->used += (size_t)count;
        size_t taken = 0;
        char *end;
        while ((end = (char *)memchr(b->in + taken, '\n', b->used - taken)) != NULL) {
            char *line = b->in + taken;
            *end = '\0';
            if (strlen(line) != (size_t)(end - line) || !burse_private_line(b, line)) {
                burse_private_fail(b);
                return;
            }
            taken += (size_t)(end - line) + 1;
        }
        b->used -= taken;
        memmove(b->in, b->in + taken, b->used);
        if (b->used == sizeof b->in) burse_private_fail(b);
    }
    uint64_t now = burse_private_now();
    if (b->answered && b->open_at != 0 && now - b->open_at > BURSE_GONE) burse_private_fail(b);
}

// Waits for something to come, until `until`.
static inline void burse_private_poll(burse_t *b, uint64_t until) {
    uint64_t now = burse_private_now();
    if (b->socket < 0 || now >= until) return;
    struct pollfd one;
    one.fd = b->socket;
    one.events = POLLIN;
    one.revents = 0;
    uint64_t left = (until - now + BURSE_MS - 1) / BURSE_MS;
    poll(&one, 1, left > 60000 ? 60000 : (int)left);
}

// Asks for the first time, with what is set in `b`.
static inline void burse_private_first(burse_t *b) {
    uint64_t start = burse_private_now();
    uint64_t until = start + (b->spent < BURSE_PATIENCE ? BURSE_PATIENCE - b->spent : 0);
    b->figure = b->want;
    burse_private_ask(b);
    while (b->socket >= 0 && !b->answered) {
        burse_private_poll(b, until);
        burse_private_hear(b);
        if (!b->answered && burse_private_now() >= until) burse_private_fail(b);
    }
}

// Waits to be let in, when the answer was that there is no room or it does not
// fit. False when the time ran out. The caller starts either way.
static inline bool burse_private_wait(burse_t *b, double seconds) {
    uint64_t now = burse_private_now();
    uint64_t until = now;
    if (seconds > 0) until += (uint64_t)((seconds < 1e9 ? seconds : 1e9) * 1e9);
    uint64_t next = now + 1000 * BURSE_MS;
    burse_private_hear(b);
    while (b->socket >= 0 && !(b->room && b->fits)) {
        now = burse_private_now();
        if (now >= until) {
            burse_private_send(b, "begun\n", 6);
            return false;
        }
        if (now >= next) {
            // The last one has had its second.
            if (b->still_at != 0) {
                burse_private_fail(b);
                break;
            }
            b->still_at = now;
            next = now + 1000 * BURSE_MS;
            if (!burse_private_send(b, "still\n", 6)) break;
        }
        burse_private_poll(b, next < until ? next : until);
        burse_private_hear(b);
    }
    return true;
}

static inline bool burse_open(burse_t *b, const char *project, const char *what, int flags) {
    int before = errno;
    uint64_t start = burse_private_now();
    memset(b, 0, sizeof *b);
    b->kind = "cores";
    b->flags = flags;
    if (flags & BURSE_CAN_REQUEUE) b->can = "requeue";
    if (flags & BURSE_CAN_NARROW) b->can = "narrow";
    b->figure = 1;
    b->room = b->fits = true;
    burse_private_name(b, "project", project, sizeof b->names / 2);
    burse_private_name(b, "command", what, sizeof b->names);
    b->socket = burse_private_connect();
    b->spent = burse_private_now() - start;
    errno = before;
    return b->socket >= 0;
}

// Sets what is asked for. For another kind of thing than before, or one that is
// yes or no, the last answer is of no use, so the ask is made as a first one is.
static inline void burse_private_kind(burse_t *b, const char *kind, double memory) {
    bool same = strcmp(kind, "cores") == 0 && strcmp(b->kind, "cores") == 0;
    b->kind = kind;
    b->memory = memory;
    if (same || !b->answered || b->socket < 0) return;
    close(b->socket);
    b->answered = false;
    b->spent = b->open_at = b->still_at = 0;
    b->used = 0;
    b->socket = burse_private_connect();
    if (b->socket < 0) burse_private_fail(b);
}

// Asks for what is had whole or not at all. Below 0 seconds it does not wait.
static inline bool burse_private_whole(burse_t *b, const char *kind, int cores, double memory,
                                       double seconds) {
    // Written so that what is no number is none.
    if (!(memory > 0)) memory = 0;
    burse_private_kind(b, kind, memory < 1e6 ? memory : 1e6);
    b->want = cores > 0 ? cores : 0;
    b->wait = seconds >= 0;
    burse_private_first(b);
    bool fits = b->fits;
    if (b->wait) fits = burse_private_wait(b, seconds);
    b->wait = false;
    return fits;
}

static inline bool burse_fixed(burse_t *b, int cores, double memory_gb, double wait_seconds) {
    if (cores < 1 && !(memory_gb > 0)) return true;
    int before = errno;
    bool fits = burse_private_whole(b, cores > 0 ? "fixed" : "memory", cores, memory_gb,
                                    wait_seconds > 0 ? wait_seconds : -1);
    errno = before;
    return fits;
}

static inline bool burse_quiet(burse_t *b, double wait_seconds) {
    int before = errno;
    bool calm = burse_private_whole(b, "quiet", 0, 0, wait_seconds > 0 ? wait_seconds : -1);
    errno = before;
    return calm;
}

static inline bool burse_gpu(burse_t *b, double wait_seconds) {
    int before = errno;
    bool free_now = burse_private_whole(b, "gpu", 0, 0, wait_seconds > 0 ? wait_seconds : -1);
    errno = before;
    return free_now;
}

static inline int burse_width(burse_t *b, int want) {
    int before = errno;
    b->want = want < 1 ? 1 : want;
    burse_private_kind(b, "cores", 0);
    if (!b->answered) {
        burse_private_first(b);
    } else {
        burse_private_hear(b);
        burse_private_ask(b);
    }
    if (b->figure > b->want || b->socket < 0) b->figure = b->want;
    errno = before;
    return b->figure;
}

static inline int burse_figure(burse_t *b) {
    int before = errno;
    burse_private_hear(b);
    errno = before;
    return b->figure;
}

static inline bool burse_may_start(burse_t *b, int running) {
    int before = errno;
    burse_private_hear(b);
    b->have = running;
    // That it has come down is said at once.
    if (b->answered && b->open_at == 0 &&
        (burse_private_now() - b->asked_at >= BURSE_ASK_EVERY ||
         (b->down && running <= b->figure)))
        burse_private_ask(b);
    errno = before;
    return running < 1 || running < b->figure;
}

static inline void burse_lower_thread(void) {
    int before = errno;
    pthread_set_qos_class_self_np(QOS_CLASS_UTILITY, 0);
    errno = before;
}

static inline void burse_take_tier(const burse_t *b) {
    if (b->lower) burse_lower_thread();
}

static inline void burse_close(burse_t *b) {
    int before = errno;
    if (b->socket >= 0) close(b->socket);
    b->socket = -1;
    errno = before;
}

struct burse_private_one { // a worker, for as long as it runs
    struct burse_private_one *next;
    pthread_t thread;
    bool lowered;
};

struct burse_private_all {
    pthread_mutex_t lock;
    pthread_cond_t ended; // one of the workers has
    size_t next;
    size_t count;
    int running;
    int figure;
    bool lower;
    struct burse_private_one *workers;
    bool any_ended;
    pthread_t last_ended;
    void (*work)(size_t index, void *context);
    void *context;
};

// Does one item after another until none is left or there are too many workers.
static inline void *burse_private_worker(void *all_of_it) {
    struct burse_private_all *all = (struct burse_private_all *)all_of_it;
    pthread_mutex_lock(&all->lock);
    bool lower = all->lower;
    pthread_mutex_unlock(&all->lock);
    if (lower) burse_lower_thread();
    struct burse_private_one one;
    one.thread = pthread_self();
    one.lowered = false;
    pthread_mutex_lock(&all->lock);
    one.next = all->workers;
    all->workers = &one;
    // One that was lowered cannot be raised again, and another takes its place.
    while (all->next < all->count && all->running <= all->figure && !one.lowered) {
        size_t index = all->next++;
        pthread_mutex_unlock(&all->lock);
        all->work(index, all->context);
        pthread_mutex_lock(&all->lock);
    }
    all->running--;
    struct burse_private_one **at = &all->workers;
    while (*at != &one) at = &(*at)->next;
    *at = one.next;
    // Each joins the one that ended before it, and the last is joined by
    // burse_each, so no thread outlives what it uses.
    bool any = all->any_ended;
    pthread_t ended = all->last_ended;
    all->any_ended = true;
    all->last_ended = pthread_self();
    pthread_cond_signal(&all->ended);
    pthread_mutex_unlock(&all->lock);
    if (any) pthread_join(ended, NULL);
    return NULL;
}

// Lowers as many workers as there are too many, in the middle of what they do.
// A thread can only change its own tier, but another can give it the priority of
// the utility tier, which is 20, and that takes it out of the tiers. The lock is
// held, so none of them has ended.
static inline void burse_private_lower(struct burse_private_all *all) {
    int over = all->running - all->figure;
    struct burse_private_one *one;
    for (one = all->workers; one != NULL; one = one->next) over -= one->lowered;
    for (one = all->workers; one != NULL && over > 0; one = one->next) {
        if (one->lowered) continue;
        int policy;
        struct sched_param now;
        if (pthread_getschedparam(one->thread, &policy, &now) != 0) continue;
        if (now.sched_priority > 20) {
            now.sched_priority = 20;
            pthread_setschedparam(one->thread, policy, &now);
        }
        one->lowered = true;
        over--;
    }
}

static inline bool burse_private_start(struct burse_private_all *all) {
    pthread_attr_t attributes;
    pthread_t thread;
    if (pthread_attr_init(&attributes) != 0) return false;
    // As much as a main thread has, since the work may have been done on one.
    pthread_attr_setstacksize(&attributes, 8 << 20);
    qos_class_t own = qos_class_self();
    if (own != QOS_CLASS_UNSPECIFIED) pthread_attr_set_qos_class_np(&attributes, own, 0);
    bool good = pthread_create(&thread, &attributes, burse_private_worker, all) == 0;
    pthread_attr_destroy(&attributes);
    return good;
}

static inline void burse_each(size_t count, int want, const char *project, const char *what,
                              int flags, void (*work)(size_t index, void *context),
                              void *context) {
    if (count == 0) return;
    int before = errno;
    if (want < 1) want = 1;
    if ((size_t)want > count) want = (int)count;
    burse_t b;
    burse_open(&b, project, what, flags | BURSE_CAN_NARROW);

    struct burse_private_all all;
    memset(&all, 0, sizeof all);
    pthread_mutex_init(&all.lock, NULL);
    pthread_cond_init(&all.ended, NULL);
    all.count = count;
    all.work = work;
    all.context = context;
    all.figure = burse_width(&b, want);
    all.lower = b.lower;

    // This thread does the asking, and does work only when it cannot make a
    // thread for it.
    pthread_mutex_lock(&all.lock);
    while (all.next < count || all.running > 0) {
        while (all.next < count && all.running < all.figure) {
            all.running++;
            if (burse_private_start(&all)) continue;
            size_t index = all.next++;
            pthread_mutex_unlock(&all.lock);
            work(index, context);
            pthread_mutex_lock(&all.lock);
            all.running--;
            break;
        }
        burse_may_start(&b, all.running);
        all.figure = b.figure;
        all.lower = b.lower;
        if (flags & BURSE_LOWER) burse_private_lower(&all);
        if (all.running == 0) continue;
        struct timespec moment;
        moment.tv_sec = 0;
        moment.tv_nsec = 50 * 1000000;
        pthread_cond_timedwait_relative_np(&all.ended, &all.lock, &moment);
    }
    pthread_mutex_unlock(&all.lock);
    if (all.any_ended) pthread_join(all.last_ended, NULL);
    pthread_cond_destroy(&all.ended);
    pthread_mutex_destroy(&all.lock);
    burse_close(&b);
    errno = before;
}

#ifdef __cplusplus
}
#endif

#endif
