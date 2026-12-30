// The rule: how many cores each caller is told it may use, whether there is room
// for one more worker, and whether what cannot be made smaller fits.
//
// It is a function of one struct and nothing else, so an answer can be worked
// out again from the log. It keeps scratch space of its own, and so is called
// from one thread.

#ifndef BURSE_RULE_H
#define BURSE_RULE_H

#include <stdbool.h>
#include <stddef.h>

enum kind {
    KIND_CORES,  // as many as there are to give, up to what it wants
    KIND_FIXED,  // all the cores it names or none, and memory if it names any
    KIND_MEMORY,
    KIND_GUEST,  // cores and memory, both fixed
    KIND_GPU,
    KIND_QUIET,  // that the others keep still
    KIND_COUNT,
};
enum can { CAN_NARROW, CAN_PAUSE, CAN_REQUEUE, CAN_NOTHING, CAN_COUNT };

// What they are called on the socket and in the log.
extern const char *const rule_kinds[KIND_COUNT];
extern const char *const rule_cans[CAN_COUNT];

struct settings {
    double reserve;        // performance cores kept for the person
    double memory_reserve; // GB kept free
    double quiet_busy;     // performance cores that may be busy on a calm Mac
    double gpu_busy;       // percent of GPU use by others at which it is taken
    double warm;           // seconds before a caller's real use counts as its demand
    double sample_ms;      // between readings while anyone holds something
    double yield_every;    // least seconds between two requests to one caller
    double yield_waits;    // seconds after which a caller has not come down
    double pause_most;     // longest a command stays stopped, in seconds
};
extern const struct settings settings_defaults;

struct rule_readings {
    int cores;    // the performance cores there are
    bool known;   // `busy` and `used` were read
    double busy;  // performance cores in use, by anyone
    double used;  // of those, by callers, among them any that have just ended
    double guests; // of those, by guests that were asked for, up to what they were told
    bool memory_known;
    double available; // GB
    int pressure;     // of memory: 1 is normal, 2 a warning, 4 critical
    bool gpu_known;
    double gpu; // percent of its time in use, by anyone
    bool hot;   // so much that macOS slows it down
};

struct rule_caller {
    unsigned long id;
    const char *project;
    enum kind kind;
    int want;
    int have;
    int told;
    double use;  // cores in use, of either kind; a guest's own are among them
    double fast; // performance cores in use
    bool waited;
    enum can can;
    double age; // seconds since it first asked
    bool slot;
    bool begun;
    double memory; // GB it said it needs
    double footprint;
    double gpu; // percent of the GPU's time that it uses
    unsigned long outer; // the caller this one runs inside, or 0
    int limit;    // what it was asked to come down to for memory or heat, or 0
    double asked; // seconds since it was last asked to come down, or -1
};

enum { RULE_MOST = 4096 }; // callers

struct rule_input {
    struct rule_readings readings;
    struct settings settings;
    const struct rule_caller *callers; // oldest first
    size_t count;
};

struct rule_answer {
    int cores; // at least 1, and at most what it wants
    bool room; // for a slot: it may start
    bool fits;
    int capacity; // for all callers together
    const char *reason;
};

// The answer to one of the callers, as if it were asking now.
struct rule_answer rule_answer(const struct rule_input *input, size_t asking);

// The cores there are for all callers together.
int rule_capacity(const struct rule_input *input);

// The cores that one caller has been told and is taken to need: all of them until
// it is warm, and then what it uses and one more. What waits has none, but for a
// fixed ask, whose cores are kept for it.
int rule_has(const struct rule_input *input, size_t place);

// The same for all of them together, with those inside another counted once. With
// `begun` it is only for those that have begun.
int rule_promised(const struct rule_input *input, bool begun);

// To the nearest thousandth. All that the rule is given is rounded so, since the
// log is written to that and must give the same answer again.
double rule_round(double value);

// Whether a caller has used over half a core more than it was told for ten
// seconds. `since` is kept for it from one reading to the next, and starts at 0.
bool rule_over(double *since, double use, int told, double at);

// Performance cores in use by work that never asked.
double rule_outside(const struct rule_readings *readings);

#endif
