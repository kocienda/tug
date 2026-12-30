// The job slots of a build, held by `burse run --jobs`. The build takes a byte
// from a pipe for each job past its first and puts it back when the job is done,
// as `make` has it (its "jobserver"), and burse holds some of them back.

#ifndef BURSE_JOBS_H
#define BURSE_JOBS_H

#include <stdbool.h>

enum jobs_style {
    // One pipe to take slots from and one to return them to, and burse moves them
    // from the second to the first. With one pipe for both, a build takes back
    // what it returned before burse can.
    JOBS_PIPES,
    // One named pipe for both, which is all that ninja takes. Burse's threads wait
    // in line at it for slots, and that is soon enough for ninja.
    JOBS_FIFO,
};

// Whether an outer build has set out slots already, which are then its own.
bool jobs_are_set(void);

// Sets out `slots` of them, of which `allowed` may be used, and names them in
// MAKEFLAGS. When it cannot, the width alone is named there: with neither, `make`
// would do one job at a time.
bool jobs_start(enum jobs_style style, int slots, int allowed);

// From now on so many jobs may run at once, the first among them. Those that run
// are left to end. This is to be called when jobs_returned can be read, too.
void jobs_allow(int allowed);

// How many are running, as far as slots can say.
int jobs_running(void);

// The descriptor that slots are returned to, or -1.
int jobs_returned(void);

// Takes away what is left of it on the disk.
void jobs_end(void);

#endif
