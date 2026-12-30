#include "rule.h"

#include <math.h>
#include <string.h>

const struct settings settings_defaults = {
    .reserve = 2,
    .memory_reserve = 8,
    .quiet_busy = 2,
    .gpu_busy = 70,
    .warm = 3,
    .sample_ms = 500,
    .yield_every = 5,
    .yield_waits = 60,
    .pause_most = 30,
};

const char *const rule_kinds[KIND_COUNT] = {"cores", "fixed", "memory", "guest", "gpu", "quiet"};
const char *const rule_cans[CAN_COUNT] = {"narrow", "pause", "requeue", "nothing"};

enum { NONE = -1 };

// Set out for one answer, by caller or by project.
static struct {
    int outer[RULE_MOST];   // the place of the caller this one is inside, or NONE
    int depth[RULE_MOST];   // how many callers it is inside
    int demand[RULE_MOST];  // cores, less what the callers inside it demand
    int inside[RULE_MOST];  // cores demanded by the callers inside it
    int share[RULE_MOST];   // what it is given of its project's part
    int project[RULE_MOST]; // the place of its project

    const char *names[RULE_MOST];
    int wanted[RULE_MOST];
    bool waited[RULE_MOST];
    int fixed[RULE_MOST]; // of its demand, what cannot be made smaller
    bool past[RULE_MOST]; // that is more than an even part
    int part[RULE_MOST];  // for those that can be

    int members[RULE_MOST]; // one project's callers
    int member_wants[RULE_MOST];
    bool member_waited[RULE_MOST];
    int member_shares[RULE_MOST];
    int first_inside[RULE_MOST]; // for a slot, the first running slot inside it
    bool stopped[RULE_MOST]; // a fixed ask inside it waits
    bool hushed[RULE_MOST];  // someone else's quiet run is held
} at;

double rule_round(double value) {
    return round(value * 1000) / 1000;
}

bool rule_over(double *since, double use, int told, double at) {
    // One that named no cores was told of none.
    if (told < 1 || use <= told + 0.5) {
        *since = 0;
        return false;
    }
    if (*since == 0) *since = at;
    return at - *since >= 10;
}

double rule_outside(const struct rule_readings *readings) {
    if (!readings->known) return 0;
    return fmax(0, readings->busy - readings->used - readings->guests);
}

int rule_capacity(const struct rule_input *input) {
    double left =
        input->readings.cores - input->settings.reserve - rule_outside(&input->readings);
    // To the nearest, as a Mac that nobody uses is still a little busy.
    return left < 1 ? 1 : (int)lround(left);
}

static bool is_fixed(const struct rule_caller *caller) {
    return caller->kind == KIND_FIXED || caller->kind == KIND_MEMORY ||
           caller->kind == KIND_GUEST;
}

static bool takes_cores(const struct rule_caller *caller) {
    return caller->kind == KIND_CORES || (is_fixed(caller) && caller->want > 0);
}

// Even shares of `amount` among those whose `waited` is `which`. Whoever wants
// less than its share keeps its want, and the rest share what it left. The last
// few cores go to the oldest. Gives what is left over.
static int fill(int amount, const int *wants, const bool *waited, bool which, int count,
                int *shares) {
    int open = 0;
    for (int i = 0; i < count; i++) {
        if (waited[i] != which) continue;
        shares[i] = NONE;
        open++;
    }
    while (open > 0) {
        int even = amount / open;
        bool settled = false;
        for (int i = 0; i < count; i++) {
            if (waited[i] != which || shares[i] != NONE || wants[i] > even) continue;
            shares[i] = wants[i];
            amount -= wants[i];
            open--;
            settled = true;
        }
        if (settled) continue;
        int spare = amount - even * open;
        for (int i = 0; i < count; i++) {
            if (waited[i] != which || shares[i] != NONE) continue;
            shares[i] = even + (spare > 0 ? 1 : 0);
            if (spare > 0) spare--;
        }
        return 0;
    }
    return amount;
}

// Those someone waits on first, and then the others. Everyone who wants any is
// given at least one, whether or not there is one.
static void serve(int amount, const int *wants, const bool *waited, int count, int *shares) {
    int left = fill(amount, wants, waited, true, count, shares);
    fill(left, wants, waited, false, count, shares);
    for (int i = 0; i < count; i++) {
        if (wants[i] > 0 && shares[i] < 1) shares[i] = 1;
    }
}

static int find_caller(const struct rule_input *input, unsigned long id) {
    for (size_t i = 0; id != 0 && i < input->count; i++) {
        if (input->callers[i].id == id) return (int)i;
    }
    return NONE;
}

// Finds who is inside whom, and gives the greatest depth.
static int find_nesting(const struct rule_input *input) {
    int count = (int)input->count;
    int deepest = 0;
    for (int i = 0; i < count; i++) at.outer[i] = find_caller(input, input->callers[i].outer);
    for (int i = 0; i < count; i++) {
        int depth = 0;
        for (int up = at.outer[i]; up != NONE && depth <= count; up = at.outer[up]) depth++;
        // A ring cannot come from processes, only from a bad record of them.
        if (depth > count) at.outer[i] = NONE, depth = 0;
        at.depth[i] = depth;
        if (depth > deepest) deepest = depth;
    }
    return deepest;
}

static bool is_inside(int i, int outer) {
    for (int up = at.outer[i]; up != NONE; up = at.outer[up]) {
        if (up == outer) return true;
    }
    return false;
}

// Finds who is to keep still: while anyone holds a quiet run, or waits for one,
// that is all who are not inside one themselves.
static void find_hushed(const struct rule_input *input) {
    int count = (int)input->count;
    bool quiet = false;
    for (int i = 0; i < count; i++) quiet |= input->callers[i].kind == KIND_QUIET;
    for (int i = 0; i < count; i++) {
        at.hushed[i] = quiet && input->callers[i].kind != KIND_QUIET;
        for (int up = at.outer[i]; up != NONE; up = at.outer[up]) {
            if (input->callers[up].kind == KIND_QUIET) at.hushed[i] = false;
        }
    }
}

static int full_demand(const struct rule_input *input, int i, int asking) {
    const struct rule_caller *caller = &input->callers[i];
    if (!takes_cores(caller)) return 0;
    // One that waits for the end of a quiet run takes nothing from it.
    if (is_fixed(caller)) return at.hushed[i] && !caller->begun ? 0 : caller->want;
    if (at.hushed[i]) return 1;
    if (i == asking || !caller->begun || caller->age < input->settings.warm) return caller->want;
    // What it is not using is lent, but for one core to grow into.
    double used = ceil(caller->use) + 1;
    return used < caller->want ? (int)used : caller->want;
}

// A caller inside another is part of what the outer one said it would do, so its
// demand comes out of the outer one's.
static void find_demands(const struct rule_input *input, int asking, int deepest) {
    int count = (int)input->count;
    memset(at.inside, 0, (size_t)count * sizeof *at.inside);
    for (int depth = deepest; depth >= 0; depth--) {
        for (int i = 0; i < count; i++) {
            if (at.depth[i] != depth) continue;
            int full = full_demand(input, i, asking);
            at.demand[i] = full > at.inside[i] ? full - at.inside[i] : 0;
            if (at.outer[i] != NONE) at.inside[at.outer[i]] += at.demand[i] + at.inside[i];
        }
    }
}

int rule_has(const struct rule_input *input, size_t place) {
    const struct rule_caller *caller = &input->callers[place];
    if (!takes_cores(caller)) return 0;
    if (is_fixed(caller)) return caller->want;
    if (!caller->begun) return 0;
    if (caller->age < input->settings.warm) return caller->told;
    int used = (int)ceil(caller->use);
    // One that uses more than it was told, and has had its time to come down.
    if (caller->use > caller->told + 0.5 &&
        (caller->asked < 0 || caller->asked >= input->settings.yield_waits))
        return used;
    return used + 1 < caller->told ? used + 1 : caller->told;
}

int rule_promised(const struct rule_input *input, bool begun) {
    int count = (int)input->count;
    int deepest = find_nesting(input);
    find_hushed(input);
    memset(at.inside, 0, (size_t)count * sizeof *at.inside);
    int sum = 0;
    for (int depth = deepest; depth >= 0; depth--) {
        for (int i = 0; i < count; i++) {
            if (at.depth[i] != depth) continue;
            bool counts = input->callers[i].begun || (!begun && !at.hushed[i]);
            int has = counts ? rule_has(input, (size_t)i) : 0;
            // What is inside it is part of what it was told.
            if (has < at.inside[i]) has = at.inside[i];
            if (at.outer[i] != NONE) {
                at.inside[at.outer[i]] += has;
            } else {
                sum += has;
            }
        }
    }
    return sum;
}

// Groups the callers by project, the oldest first, and gives how many there are.
static int find_projects(const struct rule_input *input) {
    int projects = 0;
    for (size_t i = 0; i < input->count; i++) {
        const struct rule_caller *caller = &input->callers[i];
        int place = 0;
        while (place < projects && strcmp(at.names[place], caller->project) != 0) place++;
        if (place == projects) {
            at.names[place] = caller->project;
            at.wanted[place] = 0;
            at.waited[place] = false;
            at.fixed[place] = 0;
            projects++;
        }
        at.project[i] = place;
        at.wanted[place] += at.demand[i];
        if (is_fixed(caller)) at.fixed[place] += at.demand[i];
        if (takes_cores(caller) && caller->waited) at.waited[place] = true;
    }
    return projects;
}

// Divides the capacity among the projects. What is fixed comes out of its own
// project's part first. A project whose fixed cores are more than its part has
// those alone, and the others have what that leaves.
static void find_parts(int capacity, int projects) {
    memset(at.past, 0, (size_t)projects * sizeof *at.past);
    bool changed;
    do {
        changed = false;
        serve(capacity > 0 ? capacity : 0, at.wanted, at.waited, projects, at.part);
        for (int i = 0; i < projects; i++) {
            if (at.past[i] || at.fixed[i] <= at.part[i]) continue;
            at.past[i] = changed = true;
            at.wanted[i] = 0;
            capacity -= at.fixed[i];
        }
    } while (changed);
    for (int i = 0; i < projects; i++) at.part[i] = at.past[i] ? 0 : at.part[i] - at.fixed[i];
}

static void find_shares(const struct rule_input *input, int projects) {
    for (int project = 0; project < projects; project++) {
        int members = 0;
        for (size_t i = 0; i < input->count; i++) {
            if (at.project[i] != project) continue;
            if (is_fixed(&input->callers[i])) {
                at.share[i] = at.demand[i];
                continue;
            }
            at.members[members] = (int)i;
            at.member_wants[members] = at.demand[i];
            at.member_waited[members] = input->callers[i].waited;
            members++;
        }
        serve(at.part[project], at.member_wants, at.member_waited, members, at.member_shares);
        for (int i = 0; i < members; i++) at.share[at.members[i]] = at.member_shares[i];
    }
}

// The running slot of the same project that this one was started from, or NONE.
static int find_outer_slot(const struct rule_input *input, int i) {
    for (int up = at.outer[i]; up != NONE; up = at.outer[up]) {
        if (input->callers[up].slot && input->callers[up].begun && at.project[up] == at.project[i])
            return up;
    }
    return NONE;
}

// Whether a slot may start. A slot started from inside another stands in for it,
// since the outer one only waits for it: the two count as one. Were it not so,
// every outer slot could sit waiting for an inner one that has no room until the
// outer ones are done.
static bool has_room(const struct rule_input *input, int asking) {
    int count = (int)input->count;
    for (int i = 0; i < count; i++) at.first_inside[i] = NONE;
    int running = 0;
    for (int i = 0; i < count; i++) {
        const struct rule_caller *caller = &input->callers[i];
        if (i == asking || !caller->slot || !caller->begun) continue;
        if (at.project[i] != at.project[asking]) continue;
        int outer = find_outer_slot(input, i);
        if (outer != NONE && at.first_inside[outer] == NONE) {
            at.first_inside[outer] = i;
        } else {
            running++;
        }
    }
    int outer = find_outer_slot(input, asking);
    if (outer != NONE && at.first_inside[outer] == NONE) return true;
    return running == 0 || (!at.hushed[asking] && running < at.part[at.project[asking]]);
}

// Fixed asks

// Performance cores used by a caller and all that are inside it.
static double use_within(const struct rule_input *input, int i) {
    double sum = input->callers[i].fast;
    for (int j = 0; j < (int)input->count; j++) {
        if (is_inside(j, i)) sum += input->callers[j].fast;
    }
    return sum;
}

// Cores told to fixed holds that have begun and are not using them yet. A hold
// that the asking one is inside keeps nothing from it, and one inside another
// fixed hold was counted with that.
static double promised_cores(const struct rule_input *input, int asking) {
    double sum = 0;
    for (int i = 0; i < (int)input->count; i++) {
        const struct rule_caller *caller = &input->callers[i];
        if (i == asking || !is_fixed(caller) || !caller->begun || is_inside(asking, i)) continue;
        bool counted = false;
        for (int up = at.outer[i]; up != NONE && !counted; up = at.outer[up]) {
            const struct rule_caller *outer = &input->callers[up];
            counted = up == asking || (is_fixed(outer) && outer->begun && outer->want > 0 &&
                                       !is_inside(asking, up));
        }
        if (!counted) sum += fmax(0, caller->want - use_within(input, i));
    }
    return sum;
}

static double footprint_within(const struct rule_input *input, int i) {
    double sum = input->callers[i].footprint;
    for (int j = 0; j < (int)input->count; j++) {
        if (is_inside(j, i)) sum += input->callers[j].footprint;
    }
    return sum;
}

// The same for memory, in GB: what was declared and is not in use yet, which
// macOS still counts as available.
static double promised_memory(const struct rule_input *input, int asking) {
    double sum = 0;
    for (int i = 0; i < (int)input->count; i++) {
        const struct rule_caller *caller = &input->callers[i];
        if (i == asking || caller->memory <= 0 || !caller->begun || is_inside(asking, i)) continue;
        bool counted = false;
        for (int up = at.outer[i]; up != NONE && !counted; up = at.outer[up]) {
            const struct rule_caller *outer = &input->callers[up];
            counted = up == asking ||
                      (outer->memory > 0 && outer->begun && !is_inside(asking, up));
        }
        if (!counted) sum += fmax(0, caller->memory - footprint_within(input, i));
    }
    return sum;
}

// What there is too little of for a fixed ask, or NULL.
static const char *find_lack(const struct rule_input *input, int asking) {
    const struct rule_readings *readings = &input->readings;
    const struct rule_caller *caller = &input->callers[asking];
    for (int i = 0; at.hushed[asking] && i < (int)input->count; i++) {
        if (input->callers[i].kind == KIND_QUIET && input->callers[i].begun) return "quiet";
    }
    if (caller->want > 0) {
        double used = readings->used + readings->guests;
        if (!readings->known) {
            used = 0;
            for (size_t i = 0; i < input->count; i++) used += input->callers[i].fast;
        }
        // One that asks again is not in its own way.
        used = fmax(0, used - use_within(input, asking));
        double left = readings->cores - input->settings.reserve - rule_outside(readings) - used -
                      promised_cores(input, asking);
        if (caller->want > lround(left)) return "cores";
    }
    if (caller->memory > 0) {
        if (readings->pressure > 1) return "pressure";
        double left = readings->available + footprint_within(input, asking) -
                      promised_memory(input, asking) - input->settings.memory_reserve;
        // The sum is of thousandths, and may miss one by less than that.
        if (readings->memory_known && caller->memory > left + 0.0005) return "memory";
    }
    return NULL;
}

// Whether a fixed ask is the first in line and nothing else has begun. Waiting
// would then only be for the person's own work, or for others that wait as well.
static bool is_next(const struct rule_input *input, int asking) {
    int count = (int)input->count;
    const struct rule_caller *caller = &input->callers[asking];
    memset(at.stopped, 0, (size_t)count * sizeof *at.stopped);
    for (int i = 0; i < count; i++) {
        const struct rule_caller *other = &input->callers[i];
        if (other->kind == KIND_CORES || other->begun) continue;
        for (int up = at.outer[i]; up != NONE; up = at.outer[up]) at.stopped[up] = true;
        if (!is_fixed(other)) continue;
        if (i == asking || is_inside(asking, i) || is_inside(i, asking)) continue;
        if (other->waited != caller->waited ? other->waited : i < asking) return false;
    }
    for (int i = 0; i < count; i++) {
        const struct rule_caller *other = &input->callers[i];
        if (i == asking || !other->begun || is_inside(asking, i) || is_inside(i, asking)) continue;
        // A script that only waits for the guest it asked for has not begun
        // either. Two such scripts would otherwise wait for each other.
        if (at.stopped[i] && other->fast < 1) continue;
        return false;
    }
    return true;
}

// The GPU and quiet runs, which one at a time may have

enum turn { TURN_NOW, TURN_OURS, TURN_LATER };

// Whether another has the same, or is before this one in line for it. It is ours
// when a caller that this one is inside has it.
static enum turn find_turn(const struct rule_input *input, int asking) {
    const struct rule_caller *caller = &input->callers[asking];
    for (int up = at.outer[asking]; up != NONE; up = at.outer[up]) {
        if (input->callers[up].kind == caller->kind && input->callers[up].begun) return TURN_OURS;
    }
    for (int i = 0; i < (int)input->count; i++) {
        const struct rule_caller *other = &input->callers[i];
        if (i == asking || other->kind != caller->kind) continue;
        if (is_inside(asking, i) || is_inside(i, asking)) continue;
        if (other->begun) return TURN_LATER;
        if (other->waited != caller->waited ? other->waited : i < asking) return TURN_LATER;
    }
    return TURN_NOW;
}

// Why the GPU is not free, or NULL.
static const char *find_gpu_taken(const struct rule_input *input, int asking) {
    enum turn turn = find_turn(input, asking);
    if (turn != TURN_NOW) return turn == TURN_OURS ? NULL : "held";
    if (!input->readings.gpu_known) return NULL;
    double own = input->callers[asking].gpu;
    for (int i = 0; i < (int)input->count; i++) {
        if (is_inside(i, asking)) own += input->callers[i].gpu;
    }
    return input->readings.gpu - own >= input->settings.gpu_busy ? "busy" : NULL;
}

// Why the Mac is not calm, or NULL.
static const char *find_noise(const struct rule_input *input, int asking) {
    enum turn turn = find_turn(input, asking);
    if (turn != TURN_NOW) return turn == TURN_OURS ? NULL : "quiet";
    if (!input->readings.known) return NULL;
    double busy = input->readings.busy - use_within(input, asking);
    return busy > input->settings.quiet_busy ? "busy" : NULL;
}

struct rule_answer rule_answer(const struct rule_input *input, size_t place) {
    int asking = (int)place;
    const struct rule_caller *caller = &input->callers[place];
    struct rule_answer answer = {
        .cores = caller->want,
        .room = true,
        .fits = true,
        .capacity = rule_capacity(input),
        .reason = "want",
    };
    if (input->count > RULE_MOST) return answer;

    int deepest = find_nesting(input);
    find_hushed(input);
    if (caller->kind == KIND_GPU || caller->kind == KIND_QUIET) {
        const char *problem = caller->kind == KIND_GPU ? find_gpu_taken(input, asking)
                                                       : find_noise(input, asking);
        answer.fits = problem == NULL;
        if (problem != NULL) answer.reason = problem;
        return answer;
    }
    if (is_fixed(caller)) {
        const char *lack = find_lack(input, asking);
        if (lack == NULL) return answer;
        answer.fits = is_next(input, asking);
        answer.reason = answer.fits ? "first" : lack;
        return answer;
    }
    find_demands(input, asking, deepest);
    int projects = find_projects(input);
    find_parts(answer.capacity, projects);
    find_shares(input, projects);

    // What the callers inside it were given is part of its own figure.
    int cores = at.share[asking];
    bool alone = true;
    for (int i = 0; i < (int)input->count; i++) {
        if (i == asking) continue;
        if (is_inside(i, asking)) {
            cores += at.share[i];
        } else if (at.demand[i] > 0) {
            alone = false;
        }
    }
    if (cores < 1) cores = 1;
    if (at.hushed[asking]) cores = 1;
    if (cores < caller->want) {
        answer.cores = cores;
        answer.reason = at.hushed[asking]                       ? "quiet"
                        : !alone                                ? "shared"
                        : rule_outside(&input->readings) >= 0.5 ? "outside"
                                                               : "capacity";
    }
    // One that came down for memory or heat stays there while that lasts.
    bool eased = input->readings.pressure > 1 || input->readings.hot;
    if (eased && caller->limit > 0 && caller->limit < answer.cores) {
        answer.cores = caller->limit;
        answer.reason = input->readings.pressure > 1 ? "memory" : "hot";
    }
    if (caller->slot && !has_room(input, asking)) {
        answer.room = false;
        answer.reason = at.hushed[asking] ? "quiet" : "full";
    }
    return answer;
}
