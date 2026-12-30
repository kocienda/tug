#include "readings.h"

#include "gpu.h"
#include "line.h"

#include <CoreFoundation/CoreFoundation.h>
#include <IOKit/IOKitLib.h>
#include <libkern/OSThermalNotification.h>
#include <mach/mach.h>
#include <notify.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/event.h>
#include <sys/sysctl.h>
#include <sys/time.h>
#include <time.h>

static const double idle_seconds = 10; // between samples when nobody holds anything
static const double least_seconds = 0.1; // too short a time says little
static const double test_seconds = 0.05;

struct watched {
    struct tree_caller caller;
    char *project;
};

// Shared by the two threads, and touched only under the lock.
static struct {
    pthread_mutex_t lock;
    pthread_cond_t changed;
    bool hurry; // someone has come after a quiet spell
    double pace; // seconds between samples while anyone holds something
    struct watched *watched;
    size_t count;
    size_t room;
    struct readings latest;
} shared = {.lock = PTHREAD_MUTEX_INITIALIZER, .changed = PTHREAD_COND_INITIALIZER};

// The sampling thread's own.
static struct {
    int queue;
    uintptr_t ident;
    const char *test_file;
    struct core_counters counters;
    struct tree tree;
    double busy_in[TREE_HISTORY]; // core-seconds in each of the tree's intervals
    struct gpu gpu;
    double gpu_in[TREE_HISTORY]; // seconds of GPU time
    int gpu_kept;                // intervals with a reading, up to the last
    double last;                  // when the last sample was taken
} sampler;

static double now(void) {
    return (double)clock_gettime_nsec_np(CLOCK_UPTIME_RAW) / 1e9;
}

static bool add_room(void **items, size_t *room, size_t count, size_t size) {
    if (count <= *room) return true;
    size_t wanted = count * 2 + 16;
    void *more = realloc(*items, wanted * size);
    if (more == NULL) return false;
    *items = more;
    *room = wanted;
    return true;
}

// The Mac's counters

static int read_sysctl(const char *name, int missing) {
    int value = 0;
    size_t size = sizeof value;
    return sysctlbyname(name, &value, &size, NULL, 0) == 0 && size == sizeof value ? value
                                                                                 : missing;
}

// Reads which cores are the fast ones, which only the device tree says.
static int find_fast(bool *fast, int most) {
    io_registry_entry_t cpus = IORegistryEntryFromPath(kIOMainPortDefault, "IODeviceTree:/cpus");
    if (cpus == IO_OBJECT_NULL) return 0;
    io_iterator_t each = IO_OBJECT_NULL;
    int found = 0;
    if (IORegistryEntryGetChildIterator(cpus, "IODeviceTree", &each) == KERN_SUCCESS) {
        io_registry_entry_t cpu;
        while ((cpu = IOIteratorNext(each)) != IO_OBJECT_NULL) {
            CFTypeRef type =
                IORegistryEntryCreateCFProperty(cpu, CFSTR("cluster-type"), kCFAllocatorDefault, 0);
            CFTypeRef number = IORegistryEntryCreateCFProperty(cpu, CFSTR("logical-cpu-id"),
                                                               kCFAllocatorDefault, 0);
            if (type != NULL && number != NULL && CFGetTypeID(type) == CFDataGetTypeID() &&
                CFGetTypeID(number) == CFNumberGetTypeID() && CFDataGetLength(type) >= 1) {
                int64_t place = -1;
                CFNumberGetValue(number, kCFNumberSInt64Type, &place);
                if (CFDataGetBytePtr(type)[0] == 'P' && place >= 0 && place < most &&
                    !fast[place]) {
                    fast[place] = true;
                    found++;
                }
            }
            if (type != NULL) CFRelease(type);
            if (number != NULL) CFRelease(number);
            IOObjectRelease(cpu);
        }
        IOObjectRelease(each);
    }
    IOObjectRelease(cpus);
    return found;
}

void core_counters_init(struct core_counters *counters) {
    *counters = (struct core_counters){0};
    int most = sizeof counters->fast / sizeof *counters->fast;
    counters->cores = read_sysctl("hw.perflevel0.logicalcpu", 0);
    if (counters->cores > 0 && find_fast(counters->fast, most) == counters->cores) return;
    // It cannot be told which are the fast ones, so every core is counted.
    counters->cores = read_sysctl("hw.logicalcpu", 1);
    for (int i = 0; i < most; i++) counters->fast[i] = true;
}

bool core_counters_read(struct core_counters *counters, double *busy) {
    static mach_port_t host;
    if (host == MACH_PORT_NULL) host = mach_host_self();
    natural_t cores = 0;
    processor_cpu_load_info_t load = NULL;
    mach_msg_type_number_t size = 0;
    if (host_processor_info(host, PROCESSOR_CPU_LOAD_INFO, &cores,
                            (processor_info_array_t *)&load, &size) != KERN_SUCCESS)
        return false;
    int most = sizeof counters->fast / sizeof *counters->fast;
    int count = (int)cores < most ? (int)cores : most;
    bool known = counters->before_count == count;
    double sum = 0;
    for (int i = 0; i < count; i++) {
        const unsigned int *ticks = load[i].cpu_ticks;
        unsigned int now[2] = {
            ticks[CPU_STATE_USER] + ticks[CPU_STATE_SYSTEM] + ticks[CPU_STATE_NICE],
            ticks[CPU_STATE_IDLE],
        };
        // Unsigned, so that a counter that has gone round still gives the right
        // difference.
        unsigned int ran = now[0] - counters->before[i][0];
        unsigned int idle = now[1] - counters->before[i][1];
        if (known && counters->fast[i] && ran > 0) sum += (double)ran / ((double)ran + idle);
        counters->before[i][0] = now[0];
        counters->before[i][1] = now[1];
    }
    counters->before_count = count;
    vm_deallocate(mach_task_self(), (vm_address_t)load, size * sizeof(integer_t));
    if (known) *busy = sum;
    return known;
}

bool memory_read(double *available, int *pressure) {
    static mach_port_t host;
    if (host == MACH_PORT_NULL) host = mach_host_self();
    *pressure = read_sysctl("kern.memorystatus_vm_pressure_level", 1);
    vm_statistics64_data_t memory;
    mach_msg_type_number_t size = HOST_VM_INFO64_COUNT;
    if (host_statistics64(host, HOST_VM_INFO64, (host_info64_t)&memory, &size) != KERN_SUCCESS)
        return false;
    double pages =
        (double)memory.free_count + memory.external_page_count + memory.purgeable_count;
    *available = pages * (double)vm_kernel_page_size / (1024.0 * 1024 * 1024);
    return true;
}

bool heat_read(void) {
    static int token = NOTIFY_TOKEN_INVALID;
    if (token == NOTIFY_TOKEN_INVALID &&
        notify_register_check(kOSThermalNotificationPressureLevelName, &token) !=
            NOTIFY_STATUS_OK) {
        token = NOTIFY_TOKEN_INVALID;
        return false;
    }
    uint64_t level = 0;
    return notify_get_state(token, &level) == NOTIFY_STATUS_OK &&
           level >= kOSThermalPressureLevelHeavy;
}

// Samples

// Hands over readings, whose callers become the lock's own.
static void publish(const struct rule_readings *now_read, const struct tree_guests *guests,
                    struct caller_use *callers, size_t count) {
    pthread_mutex_lock(&shared.lock);
    struct caller_use *old = shared.latest.callers;
    shared.latest.now = *now_read;
    shared.latest.guests = *guests;
    shared.latest.callers = callers;
    shared.latest.count = count;
    shared.latest.serial++;
    pthread_mutex_unlock(&shared.lock);
    free(old);
    struct kevent event;
    EV_SET(&event, sampler.ident, EVFILT_USER, 0, NOTE_TRIGGER, 0, NULL);
    kevent(sampler.queue, &event, 1, NULL, 0, NULL);
}

// Reads the GPU, and gives each process in the list its time.
static bool sample_gpu(struct process *list, size_t count, double *sum) {
    *sum = 0;
    if (!gpu_sample(&sampler.gpu)) return false;
    for (size_t i = 0; i < sampler.gpu.count; i++) {
        const struct gpu_client *client = &sampler.gpu.clients[i];
        if (client->now <= 0) continue;
        *sum += client->now;
        for (size_t j = 0; j < count; j++) {
            if (list[j].pid == client->pid) list[j].gpu += client->now;
        }
    }
    return true;
}

static void sample_mac(const struct tree_caller *callers, size_t count) {
    double at = now();
    double elapsed = at - sampler.last;
    struct timeval wall;
    gettimeofday(&wall, NULL);

    size_t processes = 0;
    struct process *list = tree_list(&processes);
    if (list == NULL) return;
    // A caller that has ended is put back, with what was read of it as it did.
    struct process *all = realloc(list, (processes + count + 1) * sizeof *list);
    if (all == NULL) {
        free(list);
        return;
    }
    for (size_t i = 0; i < count; i++) {
        const struct process *last = &callers[i].process;
        if (!callers[i].leaving || !last->final) continue;
        bool there = false;
        for (size_t j = 0; j < processes && !there; j++) there = all[j].pid == last->pid;
        if (!there) all[processes++] = *last;
    }

    double busy = 0;
    bool known = core_counters_read(&sampler.counters, &busy);
    double gpu = 0;
    bool gpu_known = sample_gpu(all, processes, &gpu);
    bool sampled =
        tree_sample(&sampler.tree, (double)wall.tv_sec + wall.tv_usec / 1e6, elapsed, all,
                    processes, callers, count, tree_read, NULL);
    free(all);
    if (!sampled) return;
    sampler.last = at;
    const struct tree *tree = &sampler.tree;
    sampler.busy_in[tree->newest] = known ? busy * elapsed : 0;
    sampler.gpu_in[tree->newest] = gpu;
    sampler.gpu_kept = gpu_known ? sampler.gpu_kept + 1 : 0;

    struct rule_readings read = {
        .cores = sampler.counters.cores,
        .known = known && tree->kept > 0,
        .busy = tree_mean(tree, sampler.busy_in),
        .used = tree_mean(tree, tree->fast_in),
    };
    read.memory_known = memory_read(&read.available, &read.pressure);
    read.hot = heat_read();

    // What was used by callers that have left is nobody's now. Two at work at one
    // time may have more than all of its time between them, and are scaled down.
    double all_gpu = tree_mean(tree, sampler.gpu_in);
    double scale = all_gpu > 1 ? 100 / all_gpu : 100;
    read.gpu_known = sampler.gpu_kept > 0 && tree->kept > 0;
    read.gpu = (all_gpu - tree_mean(tree, tree->gpu_in)) * scale;

    struct caller_use *uses = calloc(tree->use_count + 1, sizeof *uses);
    if (uses == NULL) return;
    for (size_t i = 0; i < tree->use_count; i++) {
        const struct tree_use *use = &tree->uses[i];
        uses[i] = (struct caller_use){
            .id = use->id,
            .use = tree_mean(tree, use->total_in),
            .fast = tree_mean(tree, use->fast_in),
            .footprint = use->footprint,
            .gpu = tree_mean(tree, use->gpu_in) * scale,
        };
        read.gpu += uses[i].gpu;
    }
    struct tree_guests guests = tree_find_guests(tree);
    publish(&read, &guests, uses, tree->use_count);
}

static void sample_file(const struct watched *watched, size_t count) {
    FILE *file = fopen(sampler.test_file, "r");
    if (file == NULL) return;
    struct rule_readings read = {.cores = sampler.counters.cores, .pressure = 1};
    struct tree_guests guests = {0};
    struct caller_use *uses = calloc(count + 1, sizeof *uses);
    size_t staying = 0;
    for (size_t i = 0; uses != NULL && i < count; i++) {
        if (!watched[i].caller.leaving) uses[staying++].id = watched[i].caller.id;
    }

    static struct line_word words[LINE_WORDS];
    char text[LINE_MOST];
    while (uses != NULL && fgets(text, sizeof text, file) != NULL) {
        struct line line;
        if (!line_read(&line, text, strlen(text), words, LINE_WORDS)) continue;
        double number;
        if (strcmp(line.verb, "readings") == 0) {
            if (line_real(&line, "cores", &number)) read.cores = (int)number;
            if (line_real(&line, "pressure", &number)) read.pressure = (int)number;
            read.known = line_real(&line, "busy", &read.busy);
            read.memory_known = line_real(&line, "available", &read.available);
            read.gpu_known = line_real(&line, "gpu", &read.gpu);
            line_yes(&line, "hot", &read.hot);
            continue;
        }
        if (strcmp(line.verb, "guests") == 0) {
            if (line_real(&line, "cores", &number)) guests.use = guests.fast = number;
            line_real(&line, "footprint", &guests.footprint);
            continue;
        }
        const char *project;
        if (strcmp(line.verb, "use") != 0 || !line_text(&line, "project", &project)) continue;
        double footprint = 0, gpu = 0;
        number = 0;
        line_real(&line, "cores", &number);
        line_real(&line, "footprint", &footprint);
        size_t callers = 0;
        line_real(&line, "gpu", &gpu);
        for (int pass = 0; pass < 2; pass++) {
            size_t place = 0;
            for (size_t i = 0; i < count; i++) {
                if (watched[i].caller.leaving) continue;
                struct caller_use *use = &uses[place++];
                if (strcmp(watched[i].project, project) != 0) continue;
                if (pass == 0) callers++;
                if (pass == 1) use->use = use->fast = number / (double)callers;
                if (pass == 1) use->footprint = footprint / (double)callers;
                if (pass == 1) use->gpu = gpu / (double)callers;
            }
        }
        if (callers > 0) read.used += number;
    }
    fclose(file);
    if (uses != NULL) publish(&read, &guests, uses, staying);
}

static double seconds_until_due(size_t watched, bool hurry, double pace) {
    double every = sampler.test_file != NULL ? test_seconds
                   : hurry                   ? least_seconds
                   : watched > 0             ? pace
                                             : idle_seconds;
    return sampler.last + every - now();
}

static void free_watched(struct watched *watched, size_t count) {
    for (size_t i = 0; i < count; i++) free(watched[i].project);
    free(watched);
}

// Copies who is watched, and forgets those who have left, as this sample is the
// last to count them. Called under the lock.
static struct watched *copy_watched(size_t *count) {
    struct watched *copy = calloc(shared.count + 1, sizeof *copy);
    if (copy == NULL) return NULL;
    size_t staying = 0;
    *count = shared.count;
    for (size_t i = 0; i < shared.count; i++) {
        struct watched *each = &shared.watched[i];
        copy[i].caller = each->caller;
        if (each->caller.leaving) {
            copy[i].project = each->project;
        } else {
            copy[i].project = strdup(each->project);
            shared.watched[staying++] = *each;
        }
    }
    shared.count = staying;
    return copy;
}

static void sample(void) {
    size_t count = 0;
    pthread_mutex_lock(&shared.lock);
    struct watched *watched = copy_watched(&count);
    shared.hurry = false;
    pthread_mutex_unlock(&shared.lock);

    struct tree_caller *callers = calloc(count + 1, sizeof *callers);
    bool ready = watched != NULL && callers != NULL;
    for (size_t i = 0; ready && i < count; i++) {
        callers[i] = watched[i].caller;
        if (watched[i].project == NULL) ready = false;
    }
    if (ready && sampler.test_file != NULL) {
        sample_file(watched, count);
    } else if (ready) {
        sample_mac(callers, count);
    }
    // Set even when nothing came of it, so that trying again waits its turn.
    sampler.last = now();
    free(callers);
    if (watched != NULL) free_watched(watched, count);
}

static void *sample_for_ever(void *unused) {
    (void)unused;
    for (;;) {
        sample();
        pthread_mutex_lock(&shared.lock);
        double left;
        while ((left = seconds_until_due(shared.count, shared.hurry, shared.pace)) > 0) {
            struct timespec wait = {
                .tv_sec = (time_t)left,
                .tv_nsec = (long)((left - (double)(time_t)left) * 1e9),
            };
            pthread_cond_timedwait_relative_np(&shared.changed, &shared.lock, &wait);
        }
        pthread_mutex_unlock(&shared.lock);
    }
    return NULL;
}

bool readings_start(int queue, uintptr_t ident) {
    sampler.queue = queue;
    sampler.ident = ident;
    sampler.test_file = getenv("BURSE_TEST_READINGS");
    core_counters_init(&sampler.counters);
    shared.latest.now = (struct rule_readings){.cores = sampler.counters.cores, .pressure = 1};
    tree_init(&sampler.tree);
    if (shared.pace <= 0) shared.pace = settings_defaults.sample_ms / 1000;

    struct kevent event;
    EV_SET(&event, ident, EVFILT_USER, EV_ADD | EV_CLEAR, 0, 0, NULL);
    if (kevent(queue, &event, 1, NULL, 0, NULL) != 0) return false;
    // A test's readings are there from the first answer on.
    if (sampler.test_file != NULL) sample();
    pthread_t thread;
    if (pthread_create(&thread, NULL, sample_for_ever, NULL) != 0) return false;
    pthread_detach(thread);
    return true;
}

void readings_pace(double seconds) {
    pthread_mutex_lock(&shared.lock);
    shared.pace = seconds;
    pthread_cond_signal(&shared.changed);
    pthread_mutex_unlock(&shared.lock);
}

void readings_add(unsigned long id, const char *project, const struct process *process) {
    char *name = strdup(project);
    if (name == NULL) return;
    pthread_mutex_lock(&shared.lock);
    if (add_room((void **)&shared.watched, &shared.room, shared.count + 1,
                 sizeof *shared.watched)) {
        shared.hurry |= shared.count == 0;
        shared.watched[shared.count++] = (struct watched){
            .caller = {.id = id, .process = *process},
            .project = name,
        };
        name = NULL;
        pthread_cond_signal(&shared.changed);
    }
    pthread_mutex_unlock(&shared.lock);
    free(name);
}

void readings_remove(unsigned long id, const struct process *process) {
    pthread_mutex_lock(&shared.lock);
    for (size_t i = 0; i < shared.count; i++) {
        if (shared.watched[i].caller.id != id) continue;
        shared.watched[i].caller.process = *process;
        shared.watched[i].caller.leaving = true;
    }
    pthread_mutex_unlock(&shared.lock);
}

void readings_take(struct readings *readings) {
    pthread_mutex_lock(&shared.lock);
    if (readings->serial != shared.latest.serial &&
        add_room((void **)&readings->callers, &readings->room, shared.latest.count,
                 sizeof *readings->callers)) {
        if (shared.latest.count > 0)
            memcpy(readings->callers, shared.latest.callers,
                   shared.latest.count * sizeof *readings->callers);
        readings->count = shared.latest.count;
        readings->serial = shared.latest.serial;
        readings->now = shared.latest.now;
        readings->guests = shared.latest.guests;
    } else if (readings->serial == 0) {
        readings->now = shared.latest.now;
    }
    pthread_mutex_unlock(&shared.lock);
}

const struct caller_use *readings_find(const struct readings *readings, unsigned long id) {
    size_t low = 0, high = readings->count;
    while (low < high) {
        size_t middle = low + (high - low) / 2;
        if (readings->callers[middle].id == id) return &readings->callers[middle];
        if (readings->callers[middle].id < id) {
            low = middle + 1;
        } else {
            high = middle;
        }
    }
    return NULL;
}
