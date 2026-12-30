#include "yield.h"

#include <string.h>

// The callers, with what they are told once they have been asked.
static struct rule_caller trial[RULE_MOST];
static struct rule_input after;
static int figures[RULE_MOST]; // what each is to come down to, or 0 when it is not to be asked

static bool is_inside(const struct rule_input *input, size_t i, size_t outer) {
    unsigned long up = input->callers[i].outer;
    for (size_t steps = 0; up != 0 && steps < input->count; steps++) {
        if (up == input->callers[outer].id) return true;
        size_t place = 0;
        while (place < input->count && input->callers[place].id != up) place++;
        up = place < input->count ? input->callers[place].outer : 0;
    }
    return false;
}

static bool is_quiet_there(const struct rule_input *input) {
    for (size_t i = 0; i < input->count; i++) {
        if (input->callers[i].kind == KIND_QUIET) return true;
    }
    return false;
}

static bool is_quiet_waiting(const struct rule_input *input) {
    for (size_t i = 0; i < input->count; i++) {
        if (input->callers[i].kind == KIND_QUIET && !input->callers[i].begun) return true;
    }
    return false;
}

enum reason { MEMORY, HOT, FIT, WAITED, REASONS };
static const char *const names[REASONS] = {"memory", "hot", "fit", "waited"};

// Whether this caller is one for whose sake others are asked.
static bool is_served(const struct rule_input *input, size_t i, enum reason reason, bool quiet) {
    const struct rule_caller *caller = &input->callers[i];
    if (reason == WAITED) return caller->waited && caller->want > 0;
    if (quiet) return caller->kind == KIND_QUIET && !caller->begun;
    return (caller->kind == KIND_FIXED || caller->kind == KIND_GUEST) && !caller->begun;
}

static bool serves_another(const struct rule_input *input, size_t asked, enum reason reason,
                           bool quiet) {
    if (reason == MEMORY || reason == HOT) return true;
    for (size_t i = 0; i < input->count; i++) {
        if (i != asked && is_served(input, i, reason, quiet) && !is_inside(input, i, asked) &&
            !is_inside(input, asked, i))
            return true;
    }
    return false;
}

static bool can_be_asked(const struct rule_input *input, size_t i) {
    const struct rule_caller *caller = &input->callers[i];
    // One that has one core has none to give.
    return caller->kind == KIND_CORES && caller->can != CAN_NOTHING && caller->begun &&
           caller->told > 1 && (caller->asked < 0 || caller->asked >= input->settings.yield_every);
}

static int find_figure(const struct rule_input *input, size_t i, enum reason reason) {
    if (reason != MEMORY && reason != HOT) return rule_answer(input, i).cores;
    int half = rule_has(input, i) / 2;
    return half < 1 ? 1 : half;
}

// Whether `a` is asked before `b`.
static bool is_before(const struct rule_input *input, const struct yield_request *a,
                      const struct yield_request *b) {
    const struct rule_caller *one = &input->callers[a->place];
    const struct rule_caller *other = &input->callers[b->place];
    if (one->can != other->can) {
        // They are declared in this order.
        return one->can < other->can;
    }
    if (one->waited != other->waited) return !one->waited;
    return one->told - a->cores > other->told - b->cores;
}

static size_t find_for(const struct rule_input *input, enum reason reason,
                       struct yield_request *requests, size_t most) {
    bool quiet = reason == FIT && is_quiet_there(input);
    // What waits for the end of a quiet run is not helped by cores.
    if (quiet && !is_quiet_waiting(input)) return 0;
    int promised = rule_promised(input, quiet);
    int enough = quiet                              ? (int)input->settings.quiet_busy
                 : reason == FIT || reason == WAITED ? rule_capacity(input)
                                                     : promised - (promised > 3 ? promised / 2 : 1);
    memcpy(trial, input->callers, input->count * sizeof *trial);
    after = *input;
    after.callers = trial;
    for (size_t i = 0; i < input->count && promised > enough; i++) {
        figures[i] = 0;
        if (!can_be_asked(input, i) || !serves_another(input, i, reason, quiet)) continue;
        int figure = find_figure(input, i, reason);
        if (figure < input->callers[i].told) figures[i] = figure;
    }
    size_t count = 0;
    while (promised > enough && count < most) {
        struct yield_request best = {.cores = 0};
        for (size_t i = 0; i < input->count; i++) {
            struct yield_request each = {i, figures[i], names[reason]};
            if (each.cores == 0) continue;
            if (best.cores == 0 || is_before(input, &each, &best)) best = each;
        }
        if (best.cores == 0) break;
        figures[best.place] = 0;
        trial[best.place].told = best.cores;
        trial[best.place].asked = 0;
        int left = rule_promised(&after, quiet);
        // One that uses no more than its new figure has nothing to give.
        if (left >= promised) {
            trial[best.place] = input->callers[best.place];
            continue;
        }
        promised = left;
        requests[count++] = best;
    }
    return count;
}

size_t yield_find(const struct rule_input *input, struct yield_request *requests, size_t most) {
    if (input->count > RULE_MOST) return 0;
    bool any = false;
    bool applies[REASONS] = {[MEMORY] = input->readings.pressure > 1, [HOT] = input->readings.hot};
    for (size_t i = 0; i < input->count; i++) {
        any |= can_be_asked(input, i);
        applies[FIT] |= is_served(input, i, FIT, true) || is_served(input, i, FIT, false);
        applies[WAITED] |= is_served(input, i, WAITED, false);
    }
    for (int reason = 0; any && reason < REASONS; reason++) {
        size_t count =
            applies[reason] ? find_for(input, (enum reason)reason, requests, most) : 0;
        if (count > 0) return count;
    }
    return 0;
}
