// What the Mac is doing. A thread of its own takes the readings, so that no
// answer waits for one, and hands over each when it is finished.
//
// With $BURSE_TEST_READINGS set, the readings are the lines of that file, read
// again at each sample:
//
//     readings cores=12 busy=4 available=64 pressure=1 gpu=20 hot=no
//     use project=app cores=2
//     guests cores=4 footprint=8
//
// A key left out of the first is a reading that is missing. What a project uses,
// `cores=`, `footprint=` in GB and `gpu=` in percent, is divided evenly among its
// callers.

#ifndef BURSE_READINGS_H
#define BURSE_READINGS_H

#include "rule.h"
#include "tree.h"

struct caller_use {
    unsigned long id;
    double use;
    double fast;
    double footprint;
    double gpu; // percent
};

struct readings {
    struct rule_readings now; // but for `guests`, as who was told what is not known here
    struct tree_guests guests; // all there are
    struct caller_use *callers; // by id
    size_t count;
    size_t room;
    unsigned long serial;
};

// Starts taking readings. Each time there are new ones, the event EVFILT_USER
// with this ident is triggered on `queue`.
bool readings_start(int queue, uintptr_t ident);

// Sets the time between samples while anyone holds something, from the next one
// on. Until it is called, that is the default of the settings.
void readings_pace(double seconds);

// Says who holds something. Ids must go up from one call to the next.
void readings_add(unsigned long id, const char *project, const struct process *process);

// Says that a caller holds nothing now. `process` is as it was last read.
void readings_remove(unsigned long id, const struct process *process);

// Copies the latest over `readings`, which starts out zeroed.
void readings_take(struct readings *readings);

const struct caller_use *readings_find(const struct readings *readings, unsigned long id);

// One reading of the Mac's own counters, for the thread and for its test. The
// cores in use are since the last call on the same struct, and known from the
// second one on.
struct core_counters {
    int cores;            // the performance cores
    bool fast[1024];      // by the kernel's number for the core
    unsigned int before[1024][2]; // busy and idle ticks
    int before_count;
};
void core_counters_init(struct core_counters *counters);
bool core_counters_read(struct core_counters *counters, double *busy);
bool memory_read(double *available, int *pressure);

// Whether the Mac is so hot that macOS slows it down.
bool heat_read(void);

#endif
