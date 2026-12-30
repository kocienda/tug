// How much of the Mac each caller uses. A caller's use is that of its process,
// of every process started from it, and of those that have ended and been waited
// for. The nearest caller up the tree has a process, so a caller inside another
// is not counted twice.

#ifndef BURSE_TREE_H
#define BURSE_TREE_H

#include <stdbool.h>
#include <stddef.h>
#include <sys/types.h>

struct process {
    pid_t pid;
    pid_t parent;
    double start; // seconds since 1970; with the pid it names one process for good

    // Processor time in seconds, filled in by a tree_reader.
    double total;     // its own
    double fast;      // of that, on performance cores
    double child;     // of its children that ended and were waited for
    double footprint; // GB
    bool final;       // it has ended, and the four are set by what was read as it did
    bool guest;       // macOS runs a guest in it
    double gpu;       // seconds of GPU time since the last sample
};

struct tree_caller {
    unsigned long id;
    struct process process;
    bool leaving; // it holds nothing now, and is counted for the last time
};

enum { TREE_HISTORY = 32 }; // samples kept, more than two seconds of them

struct tree_use {
    unsigned long id;
    double total; // seconds since it was first seen; never goes down
    double fast;
    double footprint; // GB now
    double total_in[TREE_HISTORY]; // seconds in each interval
    double fast_in[TREE_HISTORY];
    double gpu_in[TREE_HISTORY];
};

// What guests use. A guest runs in a process of macOS's, whose parent is launchd
// and not whatever started the guest, so it is in no caller's tree.
struct tree_guests {
    double use; // cores, of either kind
    double fast;
    double footprint; // GB
};

struct tree {
    struct tree_process *seen; // the processes that callers have, by pid
    size_t seen_count;
    struct tree_use *uses; // the callers', by id
    size_t use_count;
    double before; // when the last sample was taken, since 1970
    struct tree_process *guests; // the processes that guests run in, by pid
    size_t guest_count;

    // The intervals between samples. `newest` is the place of the last one.
    int newest;
    int kept;
    double elapsed[TREE_HISTORY];
    double fast_in[TREE_HISTORY]; // of all callers, among them any that have left
    double guests_in[TREE_HISTORY];
    double gpu_in[TREE_HISTORY]; // of all callers, among them any that have left
    double guests_fast_in[TREE_HISTORY];
    double guests_footprint;
};

// Fills in the times of a process. False when it is gone.
typedef bool tree_reader(struct process *process, void *context);

void tree_init(struct tree *tree);
void tree_free(struct tree *tree);

// Takes a sample. `list` is every process on the Mac, and is put in order of pid.
// `callers` are in order of id. `at` is the time since 1970, and `elapsed` the
// seconds since the last sample. False when there was no memory for it, and the
// tree is then as it was.
bool tree_sample(struct tree *tree, double at, double elapsed, struct process *list, size_t count,
                 const struct tree_caller *callers, size_t caller_count, tree_reader *read,
                 void *context);

const struct tree_use *tree_find(const struct tree *tree, unsigned long id);

// The mean over the last two seconds of something added up in each interval, or
// over the last interval when that is longer.
double tree_mean(const struct tree *tree, const double *in);

struct tree_guests tree_find_guests(const struct tree *tree);

// One guest's part of what all of them use, when it was told `told` cores and
// `memory` GB of the `all_told` and `all_memory` that were told to all. Which
// process is whose cannot be known. What is over the sum of what was told is of
// guests that never asked, and is nobody's part.
struct tree_guests tree_guest_part(const struct tree_guests *all, double told, double all_told,
                                   double memory, double all_memory);

// What macOS says of its processes. tree_list gives them in memory to be freed,
// or NULL; tree_describe gives one process without its times.
struct process *tree_list(size_t *count);
bool tree_describe(pid_t pid, struct process *process);
bool tree_read(struct process *process, void *unused);

#endif
