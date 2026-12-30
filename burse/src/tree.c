#include "tree.h"

#include <libproc.h>
#include <mach/mach_time.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/sysctl.h>

// A process that a caller has, as it was last read.
struct tree_process {
    struct process process;
    unsigned long owner;
    // Time of children that have gone, which was counted while they lived, and
    // so is not to be counted again when it comes to this process.
    double credit;
    double carried; // credit from the sample before, which has this one to be used

    double own_now; // seconds in this interval
    double fast_now;
    double child_now;
};

static const double window = 2;

void tree_init(struct tree *tree) {
    // Nothing has started since a sample that was never taken.
    *tree = (struct tree){.before = INFINITY};
}

void tree_free(struct tree *tree) {
    free(tree->seen);
    free(tree->uses);
    free(tree->guests);
    tree_init(tree);
}

static int by_pid(const void *a, const void *b) {
    const struct process *one = a, *other = b;
    return (one->pid > other->pid) - (one->pid < other->pid);
}

// Oldest first, so that a parent comes before its children.
static int by_start(const void *a, const void *b) {
    const struct process *one = a, *other = b;
    if (one->start != other->start) return one->start < other->start ? -1 : 1;
    return by_pid(a, b);
}

static struct process *find_process(struct process *list, size_t count, pid_t pid) {
    struct process key = {.pid = pid};
    return bsearch(&key, list, count, sizeof *list, by_pid);
}

static struct tree_process *find_seen(struct tree_process *seen, size_t count, pid_t pid) {
    // struct process comes first in struct tree_process.
    struct tree_process key = {.process.pid = pid};
    return bsearch(&key, seen, count, sizeof *seen, by_pid);
}

static bool same_process(const struct process *one, const struct process *other) {
    return one->pid == other->pid && one->start == other->start;
}

static const struct tree_caller *caller_with(const struct tree_caller *callers, size_t count,
                                             const struct process *process) {
    for (size_t i = 0; i < count; i++) {
        if (same_process(&callers[i].process, process)) return &callers[i];
    }
    return NULL;
}

static bool is_caller(const struct tree_caller *callers, size_t count, unsigned long id) {
    for (size_t i = 0; i < count; i++) {
        if (callers[i].id == id) return true;
    }
    return false;
}

// The nearest caller up the tree. A process whose parent has gone is handed to
// launchd, and stays with the caller it had.
static unsigned long find_owner(const struct tree *tree, struct process *list, size_t count,
                                const struct tree_caller *callers, size_t caller_count,
                                const struct process *process) {
    const struct process *up = process;
    for (int steps = 0; up != NULL && steps < 256; steps++) {
        const struct tree_caller *caller = caller_with(callers, caller_count, up);
        if (caller != NULL) return caller->id;
        up = up->parent > 1 ? find_process(list, count, up->parent) : NULL;
    }
    const struct tree_process *before = find_seen(tree->seen, tree->seen_count, process->pid);
    if (before != NULL && same_process(&before->process, process) &&
        is_caller(callers, caller_count, before->owner))
        return before->owner;
    return 0;
}

// The time of a child that has gone comes to its parent, if it was waited for.
// What was counted of it already is set against that. The youngest are done
// first, so that a parent that has gone as well passes it on.
static void credit_parents(struct tree_process *gone, size_t gone_count, struct tree_process *seen,
                           size_t seen_count) {
    qsort(gone, gone_count, sizeof *gone, by_start);
    for (size_t i = gone_count; i > 0; i--) {
        const struct tree_process *child = &gone[i - 1];
        double counted = child->process.total + child->process.child + child->credit;
        struct tree_process *parent = find_seen(seen, seen_count, child->process.parent);
        for (size_t j = 0; parent == NULL && j + 1 < i; j++) {
            if (gone[j].process.pid == child->process.parent) parent = &gone[j];
        }
        if (parent != NULL && parent->process.start <= child->process.start)
            parent->credit += counted;
    }
}

// Works out what a process used since the last sample, before children's time is
// set right.
static void measure(struct tree_process *now, const struct tree_process *before, double last) {
    struct process *process = &now->process;
    if (before != NULL) {
        now->carried = before->credit;
        now->own_now = fmax(0, process->total - before->process.total);
        now->fast_now = process->fast - before->process.fast;
        now->child_now = fmax(0, process->child - before->process.child);
    } else if (process->start >= last) {
        now->own_now = process->total;
        now->fast_now = process->fast;
        now->child_now = process->child;
    }
    // Else it ran before it was a caller's, for a time that cannot be told.
    now->fast_now = fmin(fmax(0, now->fast_now), now->own_now);
}

static struct tree_use *find_use(struct tree_use *uses, size_t count, unsigned long id) {
    size_t low = 0, high = count;
    while (low < high) {
        size_t middle = low + (high - low) / 2;
        if (uses[middle].id == id) return &uses[middle];
        if (uses[middle].id < id) {
            low = middle + 1;
        } else {
            high = middle;
        }
    }
    return NULL;
}

const struct tree_use *tree_find(const struct tree *tree, unsigned long id) {
    return find_use(tree->uses, tree->use_count, id);
}

// Adds an interval's use to each caller, and keeps those that are staying.
static void add_uses(struct tree *tree, struct tree_use *uses, const struct tree_caller *callers,
                     size_t caller_count, struct tree_process *seen, size_t seen_count, int place) {
    for (size_t i = 0; i < caller_count; i++) {
        const struct tree_use *before = tree_find(tree, callers[i].id);
        uses[i] = before != NULL ? *before : (struct tree_use){.id = callers[i].id};
        uses[i].footprint = 0;
        uses[i].total_in[place] = 0;
        uses[i].fast_in[place] = 0;
        uses[i].gpu_in[place] = 0;
    }
    for (size_t i = 0; i < seen_count; i++) {
        struct tree_use *use = find_use(uses, caller_count, seen[i].owner);
        use->total_in[place] += seen[i].own_now;
        use->fast_in[place] += seen[i].fast_now;
        use->footprint += seen[i].process.footprint;
        use->gpu_in[place] += seen[i].process.gpu;
        tree->gpu_in[place] += seen[i].process.gpu;
    }
    // The time of children comes with no word of which cores it was spent on. It
    // is taken to be as the rest of the caller's was.
    for (size_t i = 0; i < caller_count; i++) {
        struct tree_use *use = &uses[i];
        double part = use->total_in[place] > 0 ? use->fast_in[place] / use->total_in[place] : 1;
        double came = 0;
        for (size_t j = 0; j < seen_count; j++) {
            struct tree_process *each = &seen[j];
            if (each->owner != use->id) continue;
            double left = fmax(0, each->child_now - each->carried);
            came += fmax(0, left - each->credit);
            // Credit not used now may be next time, if the child went between
            // the reading of its parent and of itself. After that it is dropped.
            each->credit = fmax(0, each->credit - left);
        }
        use->total_in[place] += came;
        use->fast_in[place] += came * part;
        use->total += use->total_in[place];
        use->fast += use->fast_in[place];
        tree->fast_in[place] += use->fast_in[place];
    }
}

// Adds up what guests used in this interval. One that a caller has in its tree is
// that caller's already.
static size_t add_guests(struct tree *tree, struct tree_process *guests,
                         const struct tree_process *seen, size_t seen_count, struct process *list,
                         size_t count, tree_reader *read, void *context, int place) {
    size_t found = 0;
    tree->guests_in[place] = tree->guests_fast_in[place] = tree->guests_footprint = 0;
    // The list is in order of pid, and so the guests are.
    for (size_t i = 0; i < count; i++) {
        if (!list[i].guest) continue;
        const struct tree_process key = {.process.pid = list[i].pid};
        if (seen_count > 0 && bsearch(&key, seen, seen_count, sizeof *seen, by_pid) != NULL)
            continue;
        if (!read(&list[i], context)) continue;
        struct tree_process *now = &guests[found++];
        *now = (struct tree_process){.process = list[i]};
        const struct tree_process *before =
            find_seen(tree->guests, tree->guest_count, list[i].pid);
        if (before != NULL && !same_process(&before->process, &list[i])) before = NULL;
        measure(now, before, tree->before);
        tree->guests_in[place] += now->own_now;
        tree->guests_fast_in[place] += now->fast_now;
        tree->guests_footprint += now->process.footprint;
    }
    return found;
}

bool tree_sample(struct tree *tree, double at, double elapsed, struct process *list, size_t count,
                 const struct tree_caller *callers, size_t caller_count, tree_reader *read,
                 void *context) {
    // One more than is needed, as nothing may be given for nothing.
    struct process *owned = malloc((count + 1) * sizeof *owned);
    struct tree_process *seen = calloc(count + 1, sizeof *seen);
    struct tree_process *gone = calloc(tree->seen_count + count + 1, sizeof *gone);
    struct tree_use *uses = calloc(caller_count + 1, sizeof *uses);
    size_t guest_count = 0;
    for (size_t i = 0; i < count; i++) guest_count += list[i].guest;
    struct tree_process *guests = calloc(guest_count + 1, sizeof *guests);
    if (owned == NULL || seen == NULL || gone == NULL || uses == NULL || guests == NULL) {
        free(owned);
        free(seen);
        free(gone);
        free(uses);
        free(guests);
        return false;
    }

    qsort(list, count, sizeof *list, by_pid);
    size_t owned_count = 0;
    for (size_t i = 0; caller_count > 0 && i < count; i++) {
        if (find_owner(tree, list, count, callers, caller_count, &list[i]) != 0)
            owned[owned_count++] = list[i];
    }

    // A parent is read before its children. A child that is waited for in
    // between is then found gone, and its time comes with the parent's next
    // reading. The other way about it would be counted twice.
    qsort(owned, owned_count, sizeof *owned, by_start);
    size_t seen_count = 0;
    for (size_t i = 0; i < owned_count; i++) {
        if (!owned[i].final && !read(&owned[i], context)) continue;
        struct tree_process *now = &seen[seen_count++];
        now->process = owned[i];
        now->owner = find_owner(tree, list, count, callers, caller_count, &owned[i]);
        const struct tree_process *before =
            find_seen(tree->seen, tree->seen_count, owned[i].pid);
        if (before != NULL && !same_process(&before->process, &owned[i])) before = NULL;
        measure(now, before, tree->before);
    }
    qsort(seen, seen_count, sizeof *seen, by_pid);

    size_t gone_count = 0;
    for (size_t i = 0; i < tree->seen_count; i++) {
        const struct tree_process *before = &tree->seen[i];
        const struct tree_process *now = find_seen(seen, seen_count, before->process.pid);
        if (now == NULL || !same_process(&now->process, &before->process))
            gone[gone_count++] = *before;
    }
    // One that was read as it ended is counted now and is gone as well, since its
    // parent may have its time already.
    for (size_t i = 0; i < seen_count; i++) {
        if (seen[i].process.final) gone[gone_count++] = seen[i];
    }
    credit_parents(gone, gone_count, seen, seen_count);

    // The first sample ends no interval.
    bool first = isinf(tree->before);
    int place = first ? tree->newest : (tree->newest + 1) % TREE_HISTORY;
    tree->fast_in[place] = 0;
    tree->gpu_in[place] = 0;
    tree->elapsed[place] = elapsed;
    add_uses(tree, uses, callers, caller_count, seen, seen_count, place);
    guest_count =
        add_guests(tree, guests, seen, seen_count, list, count, read, context, place);
    if (!first) {
        tree->newest = place;
        if (tree->kept < TREE_HISTORY) tree->kept++;
    }

    size_t staying = 0;
    for (size_t i = 0; i < caller_count; i++) {
        if (!callers[i].leaving) uses[staying++] = uses[i];
    }
    size_t living = 0;
    for (size_t i = 0; i < seen_count; i++) {
        if (!seen[i].process.final) seen[living++] = seen[i];
    }
    free(owned);
    free(gone);
    free(tree->seen);
    free(tree->uses);
    free(tree->guests);
    tree->seen = seen;
    tree->seen_count = living;
    tree->guests = guests;
    tree->guest_count = guest_count;
    tree->uses = uses;
    tree->use_count = staying;
    tree->before = at;
    return true;
}

double tree_mean(const struct tree *tree, const double *in) {
    double sum = 0;
    double covered = 0;
    for (int i = 0; i < tree->kept && covered < window; i++) {
        int place = (tree->newest - i + TREE_HISTORY) % TREE_HISTORY;
        double elapsed = tree->elapsed[place];
        if (elapsed <= 0) continue;
        // Of an earlier interval, only as much as the window still has room for.
        double part = covered > 0 ? fmin(1, (window - covered) / elapsed) : 1;
        sum += in[place] * part;
        covered += elapsed * part;
    }
    return covered > 0 ? sum / covered : 0;
}

struct tree_guests tree_find_guests(const struct tree *tree) {
    return (struct tree_guests){
        .use = tree_mean(tree, tree->guests_in),
        .fast = tree_mean(tree, tree->guests_fast_in),
        .footprint = tree->guests_footprint,
    };
}

struct tree_guests tree_guest_part(const struct tree_guests *all, double told, double all_told,
                                   double memory, double all_memory) {
    struct tree_guests part = {0};
    if (all->use > 0 && all_told > 0) {
        part.use = told * fmin(1, all->use / all_told);
        part.fast = part.use * fmin(1, all->fast / all->use);
    }
    if (all_memory > 0) part.footprint = memory * fmin(1, all->footprint / all_memory);
    return part;
}

// What macOS says

static double seconds(struct timeval time) {
    return (double)time.tv_sec + (double)time.tv_usec / 1e6;
}

// The kernel's list has 16 bytes of a name, which here are not enough.
static bool is_guest(const struct kinfo_proc *process) {
    static const char name[] = "com.apple.Virtualization.VirtualMachine";
    if (strncmp(process->kp_proc.p_comm, name, MAXCOMLEN) != 0) return false;
    char path[PROC_PIDPATHINFO_MAXSIZE];
    if (proc_pidpath(process->kp_proc.p_pid, path, sizeof path) <= 0) return false;
    const char *slash = strrchr(path, '/');
    return slash != NULL && strcmp(slash + 1, name) == 0;
}

struct process *tree_list(size_t *count) {
    int name[] = {CTL_KERN, KERN_PROC, KERN_PROC_ALL};
    size_t size = 0;
    if (sysctl(name, 3, NULL, &size, NULL, 0) != 0) return NULL;
    size += 64 * sizeof(struct kinfo_proc); // for those that start meanwhile
    struct kinfo_proc *all = malloc(size);
    if (all == NULL) return NULL;
    if (sysctl(name, 3, all, &size, NULL, 0) != 0) {
        free(all);
        return NULL;
    }
    size_t found = size / sizeof *all;
    struct process *list = calloc(found + 1, sizeof *list);
    for (size_t i = 0; list != NULL && i < found; i++) {
        list[i].pid = all[i].kp_proc.p_pid;
        list[i].parent = all[i].kp_eproc.e_ppid;
        list[i].start = seconds(all[i].kp_proc.p_starttime);
        list[i].guest = is_guest(&all[i]);
    }
    free(all);
    *count = found;
    return list;
}

bool tree_describe(pid_t pid, struct process *process) {
    struct proc_bsdinfo info;
    if (proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, sizeof info) != sizeof info) return false;
    *process = (struct process){
        .pid = pid,
        .parent = (pid_t)info.pbi_ppid,
        .start = seconds((struct timeval){.tv_sec = (time_t)info.pbi_start_tvsec,
                                          .tv_usec = (suseconds_t)info.pbi_start_tvusec}),
    };
    return true;
}

bool tree_read(struct process *process, void *unused) {
    (void)unused;
    static double unit; // seconds in one of the kernel's
    if (unit == 0) {
        mach_timebase_info_data_t base;
        mach_timebase_info(&base);
        unit = (double)base.numer / (double)base.denom / 1e9;
    }
    struct rusage_info_v6 info;
    if (proc_pid_rusage(process->pid, RUSAGE_INFO_V6, (rusage_info_t *)&info) != 0) return false;
    process->total = (double)(info.ri_user_time + info.ri_system_time) * unit;
    process->fast = (double)(info.ri_user_ptime + info.ri_system_ptime) * unit;
    process->child = (double)(info.ri_child_user_time + info.ri_child_system_time) * unit;
    process->footprint = (double)info.ri_phys_footprint / (1024.0 * 1024 * 1024);
    return true;
}
