// What the processes on this Mac use of the GPU, from the counters that the
// driver publishes. Apple does not document them, so nothing is taken for
// granted: what is missing or not of the kind expected gives no reading.

#ifndef BURSE_GPU_H
#define BURSE_GPU_H

#include <CoreFoundation/CoreFoundation.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <sys/types.h>

// One opening of the GPU by a process, which may have several.
struct gpu_client {
    uint64_t id;
    pid_t pid;
    double total; // seconds of GPU time since it was opened
    double now;   // of those, since the last sample
};

struct gpu {
    struct gpu_client *clients;
    size_t count;
    bool known; // there was a last sample
};

// Takes a sample. False when there is no reading, or none before it to set it
// against.
bool gpu_sample(struct gpu *gpu);

// Reads the two properties of a client, either of which may be NULL.
bool gpu_read_client(CFTypeRef creator, CFTypeRef usage, pid_t *pid, double *total);

#endif
