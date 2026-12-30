// Whom to ask to give cores back, and how many each is to keep. Like the rule it
// is a function of one struct and nothing else, and is called from one thread.

#ifndef BURSE_YIELD_H
#define BURSE_YIELD_H

#include "rule.h"

struct yield_request {
    size_t place; // of the caller
    int cores;    // its new figure, lower than what it was told
    const char *reason;
};

// Gives the requests to be made now, for one reason at a time, and how many there
// are:
//
//     memory   memory is short
//     hot      macOS slows the Mac down for its heat
//     fit      a guest, a fixed ask or a quiet run waits
//     waited   work that someone waits on is there, and more is promised than
//              there is to give
//
// Those that can narrow come first, then those that can be paused, and then those
// that can start again later; among these, work that nobody waits on, and then
// the one that is the most over. It stops when enough has been asked for. One that
// can do nothing is never asked, nor is one for the sake of what it started itself.
size_t yield_find(const struct rule_input *input, struct yield_request *requests, size_t most);

#endif
