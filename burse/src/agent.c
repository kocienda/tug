// The agent: one program that every caller connects to, and that answers each.
//
// A caller's connection is what it holds. While it is open the caller counts,
// and when it closes, or the caller's process ends, the caller is forgotten.
// Everything here runs on one thread around one kqueue, and nothing in it waits
// for a caller: a line is read when it has come, and what a caller is slow to
// read is queued for it, up to a limit.

#include "commands.h"
#include "line.h"
#include "log.h"
#include "paths.h"
#include "readings.h"
#include "rule.h"
#include "settings.h"
#include "tree.h"
#include "yield.h"

#include <errno.h>
#include <fcntl.h>
#include <launch.h>
#include <libproc.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/event.h>
#include <sys/queue.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <time.h>
#include <unistd.h>

enum {
    DESCRIPTORS = 4096,
    BACKLOG = 128,           // the most the kernel allows
    UNREAD_MOST = 64 * 1024, // bytes a caller may leave unread and still be answered
    CORES_MOST = 100000,     // past any Mac, and far from overflow in a sum
    MEMORY_MOST = 1000000,   // GB
    READINGS_EVENT = 1,
};

// What a caller asked for.
struct ask {
    enum kind kind;
    char *project;
    char *command;
    bool waited; // someone is waiting on the work
    enum can can;
    int want;      // cores, or 0 when it named none
    int have;      // workers running now
    bool slot;     // one worker of a project's many
    bool wait;     // has not started, and will not until told or out of time
    double memory; // GB
};

struct connection {
    TAILQ_ENTRY(connection) entry;
    int socket;
    unsigned long id;
    struct process process; // the caller's
    bool closed; // its socket is closed, and it is freed once the events in hand are done

    char in[LINE_MOST];
    size_t in_used;
    char *out; // what the caller has not made room for
    size_t out_used;
    size_t out_room;

    bool holds; // `ask` and what follows are set
    struct ask ask;
    unsigned long outer; // the caller this one runs inside, or 0
    double since;
    int told;
    bool begun;
    bool recorded; // the log has all that was said to it so far
    struct caller_use use; // at the last reading, with its part of what guests use
    double over_since; // for rule_over
    bool over;         // it uses more than it was told
    bool over_recorded;
    double use_within; // its use and that of the callers inside it

    int limit;          // what it is to stay at while memory is short or the Mac is hot, or 0
    double asked_at;    // when it was last asked to come down, or 0
    double yield_since; // the first request that it has not met yet, or 0
    int yield_to;
};

TAILQ_HEAD(connections, connection);

struct agent {
    int queue;
    int spare; // given up for a moment to turn a caller away when descriptors run out
    unsigned long last_id;
    struct connections connections; // oldest first
    struct connections closed;
    struct readings readings;
    struct settings_file settings;
    struct log log;
    bool changed; // since those who wait were last looked at
};

static double now(void) {
    return (double)clock_gettime_nsec_np(CLOCK_UPTIME_RAW) / 1e9;
}

static bool change(struct agent *agent, int ident, short filter, unsigned short flags,
                   unsigned int notes, void *data) {
    struct kevent event;
    EV_SET(&event, ident, filter, flags, notes, 0, data);
    return kevent(agent->queue, &event, 1, NULL, 0, NULL) == 0;
}

// The log. Lines are written once what they tell of has been said, so that no
// answer waits for the disk.

static struct line_writer start_record(const char *verb, double at) {
    static char text[LINE_LOG_MOST];
    struct line_writer writer = line_start(text, sizeof text, verb);
    line_put_real(&writer, "at", at, 3);
    return writer;
}

static struct line_writer start_hold_record(const char *verb, double at,
                                            const struct connection *connection) {
    struct line_writer writer = start_record(verb, at);
    line_put_whole(&writer, "id", (long)connection->id);
    line_put_text(&writer, "project", connection->ask.project);
    line_put_text(&writer, "command", connection->ask.command);
    return writer;
}

static void record(struct agent *agent, double at, struct line_writer *writer) {
    log_write(&agent->log, at, writer->text, line_end(writer));
}

// For what is told of a hold in one number, the seconds it has been there.
static void record_age(struct agent *agent, const char *verb,
                       const struct connection *connection) {
    double at = log_now();
    struct line_writer writer = start_hold_record(verb, at, connection);
    line_put_real(&writer, "took", now() - connection->since, 3);
    record(agent, at, &writer);
}

static void record_ask(struct agent *agent, double at, const struct connection *connection) {
    const struct ask *ask = &connection->ask;
    struct line_writer writer = start_hold_record("ask", at, connection);
    line_put_whole(&writer, "pid", connection->process.pid);
    line_put_text(&writer, "for", rule_kinds[ask->kind]);
    line_put_whole(&writer, "want", ask->want);
    line_put_whole(&writer, "have", ask->have);
    if (ask->memory > 0) line_put_real(&writer, "memory", ask->memory, 3);
    line_put_yes(&writer, "waited", ask->waited);
    line_put_text(&writer, "can", rule_cans[ask->can]);
    line_put_yes(&writer, "slot", ask->slot);
    line_put_yes(&writer, "wait", ask->wait);
    record(agent, at, &writer);
}

// An answer, `told` or `fits`, and all it was made from.
static void record_answer(struct agent *agent, const char *verb, double at,
                          const struct connection *connection, const struct rule_input *input,
                          const struct rule_answer *answer) {
    const struct ask *ask = &connection->ask;
    struct line_writer writer = start_hold_record(verb, at, connection);
    line_put_whole(&writer, "v", 1);
    line_put_text(&writer, "for", rule_kinds[ask->kind]);
    line_put_whole(&writer, "want", ask->want);
    line_put_yes(&writer, "slot", ask->slot);
    line_put_real(&writer, "took", now() - connection->since, 3);
    line_put_whole(&writer, "cores", answer->cores);
    line_put_yes(&writer, "room", answer->room);
    line_put_yes(&writer, "fits", answer->fits);
    line_put_text(&writer, "reason", answer->reason);
    line_put_whole(&writer, "capacity", answer->capacity);
    log_put_input(&writer, input);
    record(agent, at, &writer);
}

// A request to come down, and all it was made from.
static void record_yield(struct agent *agent, const struct connection *connection,
                         const struct rule_input *input, const struct yield_request *request) {
    double at = log_now();
    struct line_writer writer = start_hold_record("yield", at, connection);
    line_put_whole(&writer, "v", 1);
    line_put_whole(&writer, "was", input->callers[request->place].told);
    line_put_whole(&writer, "cores", request->cores);
    line_put_text(&writer, "reason", request->reason);
    log_put_input(&writer, input);
    record(agent, at, &writer);
}

// Whether a caller has done what it was asked, or has had its time for it.
static void record_yielded(struct agent *agent, struct connection *connection, const char *verb) {
    double at = log_now();
    struct line_writer writer = start_hold_record(verb, at, connection);
    line_put_whole(&writer, "cores", connection->yield_to);
    line_put_real(&writer, "took", now() - connection->yield_since, 3);
    connection->yield_since = 0;
    record(agent, at, &writer);
}

// Says that the log has caught up with a connection. If it closed while it was
// being answered, that is written now, after the answer.
static void settle_record(struct agent *agent, struct connection *connection) {
    connection->recorded = true;
    if (connection->closed) record_age(agent, "close", connection);
}

// Connections

static void free_ask(struct ask *ask) {
    free(ask->project);
    free(ask->command);
    *ask = (struct ask){0};
}

static void end_hold(struct agent *agent, struct connection *connection) {
    connection->holds = false;
    agent->changed = true;
    if (connection->recorded) record_age(agent, "close", connection);
    // A process closes what it has open before its parent can have waited for
    // it, so there is most often time to read what it used since the last sample.
    struct process last = connection->process;
    last.final = tree_read(&last, NULL);
    readings_remove(connection->id, &last);
    // Those that were inside it are now inside whatever it was inside.
    struct connection *each;
    TAILQ_FOREACH(each, &agent->connections, entry) {
        if (each->holds && each->outer == connection->id) each->outer = connection->outer;
    }
}

static void close_connection(struct agent *agent, struct connection *connection) {
    if (connection->closed) return;
    connection->closed = true;
    if (connection->holds) end_hold(agent, connection);
    close(connection->socket);
    TAILQ_REMOVE(&agent->connections, connection, entry);
    TAILQ_INSERT_TAIL(&agent->closed, connection, entry);
}

static void free_closed(struct agent *agent) {
    struct connection *connection;
    while ((connection = TAILQ_FIRST(&agent->closed)) != NULL) {
        TAILQ_REMOVE(&agent->closed, connection, entry);
        free_ask(&connection->ask);
        free(connection->out);
        free(connection);
    }
}

// Sends what is queued, as far as the caller has room.
static void send_queued(struct agent *agent, struct connection *connection) {
    size_t sent = 0;
    while (sent < connection->out_used) {
        ssize_t count =
            send(connection->socket, connection->out + sent, connection->out_used - sent, 0);
        if (count < 0 && errno == EINTR) continue;
        if (count < 0 && (errno == EAGAIN || errno == ENOBUFS)) break;
        if (count < 0) {
            close_connection(agent, connection);
            return;
        }
        sent += (size_t)count;
    }
    connection->out_used -= sent;
    memmove(connection->out, connection->out + sent, connection->out_used);
    if (connection->out_used == 0) return;
    if (!change(agent, connection->socket, EVFILT_WRITE, EV_ADD | EV_ONESHOT, 0, connection))
        close_connection(agent, connection);
}

// Queues a finished line, for send_queued to send.
static void say(struct agent *agent, struct connection *connection, const char *text,
                size_t length) {
    if (connection->closed) return;
    if (connection->out_used + length > connection->out_room) {
        size_t room = (connection->out_used + length) * 2;
        char *out = realloc(connection->out, room);
        if (out == NULL) {
            close_connection(agent, connection);
            return;
        }
        connection->out = out;
        connection->out_room = room;
    }
    memcpy(connection->out + connection->out_used, text, length);
    connection->out_used += length;
}

static void say_error(struct agent *agent, struct connection *connection, const char *what) {
    char text[LINE_MOST];
    struct line_writer writer = line_start(text, sizeof text, "error");
    line_put_text(&writer, "what", what);
    say(agent, connection, text, line_end(&writer));
}

static void record_refused(void *context, int line, const char *text) {
    double at = log_now();
    struct line_writer writer = start_record("set", at);
    line_put_whole(&writer, "line", line);
    line_put_text(&writer, "refused", text);
    record(context, at, &writer);
}

// Reads the settings again if their file has changed.
static void look_at_settings(struct agent *agent) {
    const struct settings before = agent->settings.now;
    if (!settings_look(&agent->settings, record_refused, agent)) return;
    readings_pace(agent->settings.now.sample_ms / 1000);
    agent->changed = true;
    for (int i = 0; i < SETTINGS_KEYS; i++) {
        const struct settings_key *key = &settings_keys[i];
        double value = settings_get(&agent->settings.now, key);
        double was = settings_get(&before, key);
        if (value == was) continue;
        char text[SETTINGS_TEXT];
        double at = log_now();
        struct line_writer writer = start_record("set", at);
        line_put_text(&writer, "key", key->name);
        settings_show(text, value);
        line_put_text(&writer, "value", text);
        settings_show(text, was);
        line_put_text(&writer, "was", text);
        record(agent, at, &writer);
    }
}

// Asks

// Those who hold something, set out for the rule, and the connection of each.
static struct rule_caller callers[RULE_MOST];
static struct connection *holders[RULE_MOST];

// Takes in the latest readings, and gives each hold its use. What guests use is
// divided among the holds for one that have begun.
static void find_uses(struct agent *agent) {
    readings_take(&agent->readings);
    double told = 0, memory = 0;
    struct connection *each;
    TAILQ_FOREACH(each, &agent->connections, entry) {
        if (!each->holds || !each->begun || each->ask.kind != KIND_GUEST) continue;
        told += each->told;
        memory += each->ask.memory;
    }
    agent->readings.now.guests = 0;
    TAILQ_FOREACH(each, &agent->connections, entry) {
        const struct caller_use *use = readings_find(&agent->readings, each->id);
        each->use = use != NULL ? *use : (struct caller_use){0};
        if (!each->holds || !each->begun || each->ask.kind != KIND_GUEST) continue;
        struct tree_guests part = tree_guest_part(&agent->readings.guests, each->told, told,
                                                  each->ask.memory, memory);
        each->use.use += part.use;
        each->use.fast += part.fast;
        each->use.footprint += part.footprint;
        agent->readings.now.guests += part.fast;
    }
}

static struct rule_input find_input(struct agent *agent) {
    find_uses(agent);
    struct rule_input input = {
        .readings = agent->readings.now,
        .settings = agent->settings.now,
        .callers = callers,
    };
    struct rule_readings *readings = &input.readings;
    readings->busy = rule_round(readings->busy);
    readings->used = rule_round(readings->used);
    readings->guests = rule_round(readings->guests);
    readings->available = rule_round(readings->available);
    readings->gpu = rule_round(readings->gpu);
    double at = now();
    struct connection *each;
    TAILQ_FOREACH(each, &agent->connections, entry) {
        if (!each->holds || input.count == RULE_MOST) continue;
        const struct ask *ask = &each->ask;
        if (readings->pressure <= 1 && !readings->hot) each->limit = 0;
        holders[input.count] = each;
        callers[input.count++] = (struct rule_caller){
            .id = each->id,
            .project = ask->project,
            .kind = ask->kind,
            .want = ask->want,
            .have = ask->have,
            .told = each->told,
            .use = rule_round(each->use.use),
            .fast = rule_round(each->use.fast),
            .waited = ask->waited,
            .can = ask->can,
            .age = rule_round(at - each->since),
            .slot = ask->slot,
            .begun = each->begun,
            .memory = ask->memory,
            .footprint = rule_round(each->use.footprint),
            .gpu = rule_round(each->use.gpu),
            .outer = each->outer,
            .limit = each->limit,
            .asked = each->asked_at > 0 ? rule_round(at - each->asked_at) : -1,
        };
    }
    return input;
}

// Lets in those who wait and now have room: those whose work someone waits on
// first, and then the oldest.
static void let_in(struct agent *agent) {
    agent->changed = false;
    struct rule_input input = find_input(agent);
    for (int waited = 1; waited >= 0; waited--) {
        for (size_t i = 0; i < input.count; i++) {
            struct connection *connection = holders[i];
            if (connection->begun || connection->closed || callers[i].waited != waited) continue;
            struct rule_answer answer = rule_answer(&input, i);
            if (!answer.room || !answer.fits) continue;
            connection->begun = true;
            connection->told = answer.cores;
            connection->recorded = false;
            say(agent, connection, "fits\n", strlen("fits\n"));
            send_queued(agent, connection);
            // Those who come next see it as begun, and its own line does not.
            record_answer(agent, "fits", log_now(), connection, &input, &answer);
            settle_record(agent, connection);
            callers[i].begun = true;
            callers[i].told = answer.cores;
        }
    }
}

static bool may_yield(const struct connection *connection) {
    return connection->holds && connection->begun && connection->ask.can != CAN_NOTHING &&
           connection->told > 1;
}

// Asks those who can to give cores back, when there is a reason to.
static void ask_to_yield(struct agent *agent) {
    bool any = false;
    struct connection *each;
    TAILQ_FOREACH(each, &agent->connections, entry) any |= may_yield(each);
    if (!any) return;
    struct rule_input input = find_input(agent);
    static struct yield_request requests[RULE_MOST];
    size_t count = yield_find(&input, requests, RULE_MOST);
    double at = now();
    for (size_t i = 0; i < count; i++) {
        struct connection *connection = holders[requests[i].place];
        if (connection->closed) continue;
        char text[LINE_MOST];
        struct line_writer writer = line_start(text, sizeof text, "yield");
        line_put_whole(&writer, "cores", requests[i].cores);
        line_put_text(&writer, "reason", requests[i].reason);
        connection->recorded = false;
        connection->told = requests[i].cores;
        connection->asked_at = at;
        connection->yield_to = requests[i].cores;
        if (connection->yield_since == 0) connection->yield_since = at;
        if (strcmp(requests[i].reason, "memory") == 0 || strcmp(requests[i].reason, "hot") == 0)
            connection->limit = requests[i].cores;
        say(agent, connection, text, line_end(&writer));
        send_queued(agent, connection);
        record_yield(agent, connection, &input, &requests[i]);
        settle_record(agent, connection);
    }
}

// The nearest caller among the processes that this one was started from, and
// before those the process itself: `burse run -- burse run …` is one process that
// asks twice, the second time from inside what it was first told. Of the asks of
// one process the newest is the nearest. It is looked for when the ask comes, as
// the last sample may be older than the process.
static unsigned long find_outer(const struct agent *agent, const struct connection *inner) {
    pid_t pid = inner->process.pid;
    for (int steps = 0; pid > 1 && steps < 256; steps++) {
        const struct connection *each;
        TAILQ_FOREACH_REVERSE(each, &agent->connections, connections, entry) {
            if (each->id < inner->id && each->holds && each->process.pid == pid) return each->id;
        }
        struct proc_bsdshortinfo info;
        if (proc_pidinfo(pid, PROC_PIDT_SHORTBSDINFO, 0, &info, sizeof info) != sizeof info)
            return 0;
        pid = (pid_t)info.pbsi_ppid;
    }
    return 0;
}

static int find_name(const char *name, const char *const *names, int count) {
    for (int i = 0; i < count; i++) {
        if (strcmp(name, names[i]) == 0) return i;
    }
    return -1;
}

// Reads an ask. What is missing or makes no sense is taken in the way that
// favours the caller, and what no answer can be made without is an error, whose
// key is returned.
static const char *read_ask(struct ask *ask, const struct line *line) {
    *ask = (struct ask){.waited = true, .can = CAN_NOTHING};
    const char *text = "1";
    if (line_find(line, "v") != NULL && (!line_text(line, "v", &text) || strcmp(text, "1") != 0))
        return "v";

    if (!line_text(line, "for", &text)) return "for";
    int kind = find_name(text, rule_kinds, KIND_COUNT);
    if (kind < 0) return "for";
    ask->kind = (enum kind)kind;

    long number;
    if (line_whole(line, "want", &number) && number >= 1 && number <= CORES_MOST) {
        ask->want = (int)number;
    } else if (ask->kind == KIND_CORES || ask->kind == KIND_FIXED || ask->kind == KIND_GUEST) {
        return "want";
    }
    if (line_whole(line, "have", &number) && number >= 0 && number <= CORES_MOST)
        ask->have = (int)number;
    double memory;
    if (line_real(line, "memory", &memory) && memory >= 0 && memory <= MEMORY_MOST) {
        ask->memory = rule_round(memory);
    } else if (ask->kind == KIND_MEMORY) {
        return "memory";
    }

    line_yes(line, "waited", &ask->waited);
    line_yes(line, "slot", &ask->slot);
    line_yes(line, "wait", &ask->wait);
    if (line_text(line, "can", &text)) {
        int can = find_name(text, rule_cans, CAN_COUNT);
        if (can >= 0) ask->can = (enum can)can;
    }

    const char *project = "";
    const char *command = "";
    line_text(line, "project", &project);
    line_text(line, "command", &command);
    ask->project = strdup(project);
    ask->command = strdup(command);
    if (ask->project == NULL || ask->command == NULL) {
        free_ask(ask);
        return "agent";
    }
    return NULL;
}

static void say_told(struct agent *agent, struct connection *connection,
                     const struct rule_answer *answer) {
    const struct ask *ask = &connection->ask;
    char text[LINE_MOST];
    struct line_writer writer = line_start(text, sizeof text, "told");
    line_put_whole(&writer, "v", 1);
    line_put_text(&writer, "for", rule_kinds[ask->kind]);
    if (ask->want > 0) line_put_whole(&writer, "cores", connection->told);
    line_put_yes(&writer, "room", answer->room);
    line_put_yes(&writer, "fits", answer->fits);
    if (ask->memory > 0) line_put_real(&writer, "memory", ask->memory, 3);
    line_put_text(&writer, "tier", ask->waited ? "default" : "utility");
    line_put_text(&writer, "readings", agent->readings.now.known ? "ok" : "none");
    line_put_text(&writer, "reason", answer->reason);
    size_t length = line_end(&writer);
    if (length == 0) {
        say_error(agent, connection, "memory");
        return;
    }
    say(agent, connection, text, length);
}

static void answer_ask(struct agent *agent, struct connection *connection,
                       const struct line *line) {
    struct ask ask;
    const char *wrong = read_ask(&ask, line);
    if (wrong != NULL) {
        say_error(agent, connection, wrong);
        return;
    }
    // The folder is watched too, but a change counts at the very next answer.
    look_at_settings(agent);
    // Those already waiting come before one that asks now, which is not among
    // them yet: its first line must be its answer.
    if (agent->changed) let_in(agent);
    if (connection->closed) {
        // It was waiting already, and could not be told that it is let in.
        free_ask(&ask);
        return;
    }

    // A second ask on a connection takes the place of the first, and is the same
    // hold.
    bool first = !connection->holds;
    free_ask(&connection->ask);
    connection->ask = ask;
    if (connection->yield_since > 0 && ask.have > 0 && ask.have <= connection->yield_to)
        record_yielded(agent, connection, "yielded");
    if (first) {
        connection->outer = find_outer(agent, connection);
        connection->holds = true;
        connection->since = now();
        connection->begun = false;
        readings_add(connection->id, ask.project, &connection->process);
    }

    struct rule_input input = find_input(agent);
    struct rule_answer answer = {.cores = ask.want, .room = true, .fits = true, .reason = "want"};
    for (size_t i = 0; i < input.count; i++) {
        if (holders[i] == connection) answer = rule_answer(&input, i);
    }
    connection->told = answer.cores;
    // It is told more again, and need not come down.
    if (connection->told > connection->yield_to) connection->yield_since = 0;
    connection->begun = !ask.wait || (answer.room && answer.fits);
    agent->changed = true;
    connection->recorded = false;
    say_told(agent, connection, &answer);
    send_queued(agent, connection);
    double at = log_now();
    record_ask(agent, at, connection);
    record_answer(agent, "told", at, connection, &input, &answer);
    settle_record(agent, connection);
}

// One line for each hold, and then `end`.
static void answer_held(struct agent *agent, struct connection *asker) {
    char text[LINE_MOST];
    double at = now();
    find_uses(agent);
    struct connection *each;
    TAILQ_FOREACH(each, &agent->connections, entry) {
        if (!each->holds) continue;
        const struct ask *ask = &each->ask;
        struct line_writer writer = line_start(text, sizeof text, "hold");
        line_put_whole(&writer, "id", (long)each->id);
        line_put_whole(&writer, "pid", each->process.pid);
        line_put_text(&writer, "for", rule_kinds[ask->kind]);
        line_put_whole(&writer, "want", ask->want);
        line_put_whole(&writer, "told", each->told);
        line_put_whole(&writer, "have", ask->have);
        line_put_real(&writer, "use", each->use.use, 2);
        if (ask->memory > 0) line_put_real(&writer, "memory", ask->memory, 3);
        line_put_yes(&writer, "slot", ask->slot);
        line_put_yes(&writer, "begun", each->begun);
        line_put_yes(&writer, "over", each->over);
        line_put_yes(&writer, "waited", ask->waited);
        line_put_text(&writer, "can", rule_cans[ask->can]);
        line_put_real(&writer, "age", at - each->since, 1);

        // The names came in a line as long as this one may be, so with the rest
        // beside them they may not fit. The command is left out first.
        struct line_writer bare = writer;
        line_put_text(&writer, "project", ask->project);
        struct line_writer named = writer;
        line_put_text(&writer, "command", ask->command);
        // Each of the three writes over the same text, so the end of one is
        // written only when the one before it did not fit.
        size_t length = line_end(&writer);
        if (length == 0) length = line_end(&named);
        if (length == 0) length = line_end(&bare);
        say(agent, asker, text, length);
    }
    struct line_writer writer = line_start(text, sizeof text, "end");
    say(agent, asker, text, line_end(&writer));
}

// One line for each setting in force, and then `end`.
static void answer_settings(struct agent *agent, struct connection *asker) {
    look_at_settings(agent);
    char text[LINE_MOST], value[SETTINGS_TEXT];
    for (int i = 0; i < SETTINGS_KEYS; i++) {
        struct line_writer writer = line_start(text, sizeof text, "setting");
        line_put_text(&writer, "key", settings_keys[i].name);
        settings_show(value, settings_get(&agent->settings.now, &settings_keys[i]));
        line_put_text(&writer, "value", value);
        say(agent, asker, text, line_end(&writer));
    }
    say(agent, asker, "end\n", strlen("end\n"));
}

static struct connection *find_holder(struct agent *agent, unsigned long id) {
    struct connection *each;
    TAILQ_FOREACH(each, &agent->connections, entry) {
        if (each->holds && each->id == id) return each;
    }
    return NULL;
}

// Looks at what each uses: marks those who use more than they were told, and
// records each once, and records who has come down as it was asked to and who has
// not. Nothing more comes of it.
static void look_at_use(struct agent *agent) {
    find_uses(agent);
    struct connection *each;
    TAILQ_FOREACH(each, &agent->connections, entry) each->use_within = 0;
    TAILQ_FOREACH(each, &agent->connections, entry) {
        if (!each->holds) continue;
        // What a caller was told is for those inside it too.
        struct connection *up = each;
        for (int steps = 0; up != NULL && steps < 256; steps++) {
            up->use_within += each->use.use;
            up = up->outer != 0 ? find_holder(agent, up->outer) : NULL;
        }
    }
    double at = now();
    TAILQ_FOREACH(each, &agent->connections, entry) {
        if (!each->holds) continue;
        if (each->yield_since > 0) {
            if (agent->readings.now.known && each->use_within <= each->yield_to + 0.5) {
                record_yielded(agent, each, "yielded");
            } else if (at - each->yield_since >= agent->settings.now.yield_waits) {
                record_yielded(agent, each, "kept");
            }
        }
        each->over = rule_over(&each->over_since, each->use_within, each->told, at);
        if (!each->over || each->over_recorded) continue;
        each->over_recorded = true;
        double clock = log_now();
        struct line_writer writer = start_hold_record("over", clock, each);
        line_put_whole(&writer, "told", each->told);
        line_put_real(&writer, "use", each->use_within, 2);
        record(agent, clock, &writer);
    }
}

static void answer(struct agent *agent, struct connection *connection, const struct line *line) {
    if (strcmp(line->verb, "ask") == 0) {
        answer_ask(agent, connection, line);
    } else if (strcmp(line->verb, "begun") == 0) {
        if (connection->holds && !connection->begun) record_age(agent, "begun", connection);
        connection->begun = true;
    } else if (strcmp(line->verb, "still") == 0) {
        say(agent, connection, "here\n", strlen("here\n"));
    } else if (strcmp(line->verb, "held") == 0) {
        answer_held(agent, connection);
    } else if (strcmp(line->verb, "settings") == 0) {
        answer_settings(agent, connection);
    } else {
        say_error(agent, connection, "verb");
    }
}

// Reads what has come, once, so that a caller that never stops talking takes its
// turn with the others.
static void hear(struct agent *agent, struct connection *connection) {
    static struct line_word words[LINE_WORDS];
    ssize_t count = recv(connection->socket, connection->in + connection->in_used,
                         sizeof connection->in - connection->in_used, 0);
    if (count < 0 && (errno == EAGAIN || errno == EINTR)) return;
    if (count <= 0) {
        close_connection(agent, connection);
        return;
    }
    connection->in_used += (size_t)count;

    size_t taken = 0;
    while (!connection->closed) {
        size_t length;
        char *text = connection->in + taken;
        enum line_state state =
            line_length(text, connection->in_used - taken, LINE_MOST, &length);
        if (state == LINE_PART) break;
        struct line line;
        if (state == LINE_LONG || connection->out_used > UNREAD_MOST ||
            !line_read(&line, text, length, words, LINE_WORDS)) {
            close_connection(agent, connection);
            return;
        }
        answer(agent, connection, &line);
        taken += length;
    }
    if (connection->closed) return;
    connection->in_used -= taken;
    memmove(connection->in, connection->in + taken, connection->in_used);
    send_queued(agent, connection);
}

// Callers

static void add_connection(struct agent *agent, int socket) {
    int on = 1;
    pid_t pid = 0;
    socklen_t size = sizeof pid;
    // The process is asked for now, as a child that is later given the
    // descriptor and uses it would be named in place of the caller.
    if (fcntl(socket, F_SETFL, O_NONBLOCK) != 0 || fcntl(socket, F_SETFD, FD_CLOEXEC) != 0 ||
        setsockopt(socket, SOL_SOCKET, SO_NOSIGPIPE, &on, sizeof on) != 0 ||
        getsockopt(socket, SOL_LOCAL, LOCAL_PEERPID, &pid, &size) != 0 || pid <= 0) {
        close(socket);
        return;
    }
    struct connection *connection = calloc(1, sizeof *connection);
    if (connection == NULL) {
        close(socket);
        return;
    }
    connection->socket = socket;
    connection->id = ++agent->last_id;
    connection->process.pid = pid;
    TAILQ_INSERT_TAIL(&agent->connections, connection, entry);

    // The end of the process ends the hold, even when a child still has the
    // descriptor. A process that is gone already cannot be watched. One watch
    // serves all the connections of a process, and goes when the process does.
    if (!tree_describe(pid, &connection->process) ||
        !change(agent, pid, EVFILT_PROC, EV_ADD | EV_ONESHOT, NOTE_EXIT, NULL) ||
        !change(agent, socket, EVFILT_READ, EV_ADD, 0, connection))
        close_connection(agent, connection);
}

static void accept_all(struct agent *agent, int listener) {
    for (;;) {
        int socket = accept(listener, NULL, NULL);
        if (socket >= 0) {
            add_connection(agent, socket);
            continue;
        }
        if (errno == EINTR || errno == ECONNABORTED) continue;
        if (errno != EMFILE && errno != ENFILE) return;
        // Left in line, the caller would wake the agent for ever. It is turned
        // away instead, and goes on as it would with no agent.
        if (agent->spare < 0) return;
        close(agent->spare);
        socket = accept(listener, NULL, NULL);
        if (socket >= 0) close(socket);
        agent->spare = open("/dev/null", O_RDONLY | O_CLOEXEC);
        if (socket < 0) return;
    }
}

static void process_ended(struct agent *agent, pid_t pid) {
    struct connection *each, *next;
    TAILQ_FOREACH_SAFE(each, &agent->connections, entry, next) {
        if (each->process.pid == pid) close_connection(agent, each);
    }
}

// Starting

static int listen_at(const struct paths *paths) {
    struct sockaddr_un address = {.sun_family = AF_UNIX};
    strlcpy(address.sun_path, paths->socket, sizeof address.sun_path);
    if (!paths_make_folder(paths->folder)) {
        fprintf(stderr, "burse: cannot make %s: %s\n", paths->folder, strerror(errno));
        return -1;
    }

    int probe = socket(AF_UNIX, SOCK_STREAM, 0);
    bool taken = probe >= 0 && connect(probe, (struct sockaddr *)&address, sizeof address) == 0;
    if (probe >= 0) close(probe);
    if (taken) {
        fprintf(stderr, "burse: an agent already answers at %s\n", paths->socket);
        return -1;
    }

    // What is there now was left by an agent that has ended.
    unlink(paths->socket);
    int listener = socket(AF_UNIX, SOCK_STREAM, 0);
    mode_t before = umask(0077);
    bool bound = listener >= 0 &&
                 bind(listener, (struct sockaddr *)&address, sizeof address) == 0 &&
                 listen(listener, BACKLOG) == 0;
    int problem = errno;
    umask(before);
    if (bound) return listener;
    fprintf(stderr, "burse: cannot listen at %s: %s\n", paths->socket, strerror(problem));
    if (listener >= 0) close(listener);
    return -1;
}

static void raise_descriptors(void) {
    struct rlimit limit;
    if (getrlimit(RLIMIT_NOFILE, &limit) != 0 || limit.rlim_cur >= DESCRIPTORS) return;
    limit.rlim_cur = limit.rlim_max < DESCRIPTORS ? limit.rlim_max : DESCRIPTORS;
    setrlimit(RLIMIT_NOFILE, &limit);
}

// Watches the folder and not the file, which is most often replaced by a new
// one. A file written in place is seen at the next answer or the next readings.
static void watch_settings(struct agent *agent, const struct paths *paths) {
    int folder = open(paths->folder, O_EVTONLY | O_CLOEXEC);
    if (folder >= 0) change(agent, folder, EVFILT_VNODE, EV_ADD | EV_CLEAR, NOTE_WRITE, NULL);
}

static int serve(const struct paths *paths, const int *listeners, size_t count) {
    raise_descriptors();
    struct agent agent = {
        .queue = kqueue(),
        .settings = {.path = paths->settings, .now = settings_defaults},
        .log = {.folder = paths->logs, .file = -1},
    };
    TAILQ_INIT(&agent.connections);
    TAILQ_INIT(&agent.closed);
    agent.spare = open("/dev/null", O_RDONLY | O_CLOEXEC);
    if (agent.queue < 0) {
        perror("burse: kqueue");
        return 1;
    }
    if (!readings_start(agent.queue, READINGS_EVENT)) {
        perror("burse: the readings");
        return 1;
    }
    // Not by look_at_settings, as nothing has changed: this is how it starts.
    settings_look(&agent.settings, record_refused, &agent);
    readings_pace(agent.settings.now.sample_ms / 1000);
    double at = log_now();
    struct line_writer writer = start_record("start", at);
    line_put_text(&writer, "version", BURSE_VERSION);
    line_put_whole(&writer, "pid", getpid());
    readings_take(&agent.readings);
    line_put_whole(&writer, "pcores", agent.readings.now.cores);
    log_put_settings(&writer, &agent.settings.now);
    record(&agent, at, &writer);
    watch_settings(&agent, paths);
    for (size_t i = 0; i < count; i++) {
        fcntl(listeners[i], F_SETFL, O_NONBLOCK);
        fcntl(listeners[i], F_SETFD, FD_CLOEXEC);
        // A listener is told from a connection by having no data.
        if (!change(&agent, listeners[i], EVFILT_READ, EV_ADD, 0, NULL)) {
            perror("burse: the listener");
            return 1;
        }
    }

    for (;;) {
        struct kevent events[64];
        int ready = kevent(agent.queue, NULL, 0, events, sizeof events / sizeof *events, NULL);
        if (ready < 0 && errno != EINTR) {
            perror("burse: kevent");
            return 1;
        }
        for (int i = 0; i < ready; i++) {
            struct connection *connection = events[i].udata;
            if (events[i].filter == EVFILT_PROC) {
                process_ended(&agent, (pid_t)events[i].ident);
            } else if (events[i].filter == EVFILT_USER) {
                look_at_settings(&agent);
                agent.changed = true;
                look_at_use(&agent);
            } else if (events[i].filter == EVFILT_VNODE) {
                look_at_settings(&agent);
            } else if (connection == NULL) {
                accept_all(&agent, (int)events[i].ident);
            } else if (connection->closed) {
                continue; // closed by an earlier one of these events
            } else if (events[i].filter == EVFILT_READ) {
                hear(&agent, connection);
            } else {
                send_queued(&agent, connection);
            }
        }
        if (agent.changed) {
            let_in(&agent);
            ask_to_yield(&agent);
        }
        free_closed(&agent);
    }
}

// `burse agent` is started by launchd and given its socket. `burse agent
// --listen` makes the socket itself, for tests.
int command_agent(int count, char **arguments) {
    bool listen_here = count == 1 && strcmp(arguments[0], "--listen") == 0;
    if (count != 0 && !listen_here) {
        fputs("usage: burse agent [--listen]\n", stderr);
        return USAGE_ERROR;
    }
    struct paths paths;
    if (!paths_find(&paths)) {
        fputs("burse: no place for the socket: its path is too long, or there is no home\n",
              stderr);
        return 1;
    }
    if (listen_here) {
        int listener = listen_at(&paths);
        return listener < 0 ? 1 : serve(&paths, &listener, 1);
    }
    int *listeners = NULL;
    size_t listening = 0;
    int problem = launch_activate_socket("Listener", &listeners, &listening);
    if (problem != 0 || listening == 0) {
        fputs("burse: the agent is started by launchd, which gave it no socket\n", stderr);
        return 1;
    }
    return serve(&paths, listeners, listening);
}
