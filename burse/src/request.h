// What `burse run` and `burse ask` are asked for: their options, and who asks.

#ifndef BURSE_REQUEST_H
#define BURSE_REQUEST_H

#include <burse.h>
#include <stdbool.h>

struct request {
    const char *kind; // as the header has it
    bool slot;       // one worker of a project's many
    int cores;       // as many as it would use with no burse, or 0 when none were named
    bool jobs;       // they are the job slots of a build
    const char *style; // "pipes" or "fifo", or NULL when it is not said
    bool pause;      // the command may be stopped for a while
    double memory;   // GB, or 0
    const char *can; // what can be asked of it later, or NULL
    double wait;     // the seconds to wait for room, or below 0 for not at all
    bool waited;     // someone is waiting on the work
    char project[256];
    char what[512];
    char **command; // what is left after the options
    int length;
};

// Reads the options of `burse <name>`. False, once it has said why, when they
// make no sense.
bool request_read(struct request *request, const char *name, int count, char **arguments);

// `--help` first asks how the command is used, which is then printed and is no
// mistake.
bool request_is_help(int count, char **arguments);
void request_usage(FILE *to, const char *name);

// The project that work in a folder belongs to: the name of the repository's
// main checkout, or that of the folder itself when it is in none.
void request_project(const char *folder, char *name, size_t room);

// Asks, and waits when it is to be waited for. The answer is in `burse`.
void request_ask(const struct request *request, burse_t *burse);

#endif
