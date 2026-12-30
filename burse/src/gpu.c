#include "gpu.h"

#include <IOKit/IOKitLib.h>
#include <math.h>
#include <stdlib.h>

// `pid 433, WindowServer`
static bool read_creator(CFTypeRef creator, pid_t *pid) {
    char text[128];
    if (creator == NULL || CFGetTypeID(creator) != CFStringGetTypeID() ||
        !CFStringGetCString(creator, text, sizeof text, kCFStringEncodingUTF8) ||
        strncmp(text, "pid ", 4) != 0)
        return false;
    char *end;
    long number = strtol(text + 4, &end, 10);
    if (end == text + 4 || (*end != ',' && *end != '\0') || number <= 0 || number > INT32_MAX)
        return false;
    *pid = (pid_t)number;
    return true;
}

bool gpu_read_client(CFTypeRef creator, CFTypeRef usage, pid_t *pid, double *total) {
    if (!read_creator(creator, pid)) return false;
    if (usage == NULL || CFGetTypeID(usage) != CFArrayGetTypeID()) return false;
    double sum = 0;
    for (CFIndex i = 0; i < CFArrayGetCount(usage); i++) {
        CFTypeRef one = CFArrayGetValueAtIndex(usage, i);
        if (one == NULL || CFGetTypeID(one) != CFDictionaryGetTypeID()) return false;
        CFTypeRef time = CFDictionaryGetValue(one, CFSTR("accumulatedGPUTime"));
        double nanoseconds;
        if (time == NULL || CFGetTypeID(time) != CFNumberGetTypeID() ||
            !CFNumberGetValue(time, kCFNumberDoubleType, &nanoseconds) || !(nanoseconds >= 0) ||
            !isfinite(nanoseconds))
            return false;
        sum += nanoseconds / 1e9;
    }
    *total = sum;
    return true;
}

static CFTypeRef copy_property(io_registry_entry_t entry, CFStringRef name) {
    return IORegistryEntryCreateCFProperty(entry, name, kCFAllocatorDefault, 0);
}

struct found {
    struct gpu_client *clients;
    size_t count;
    size_t room;
};

static bool add_client(struct found *found, io_registry_entry_t entry) {
    struct gpu_client client = {0};
    CFTypeRef creator = copy_property(entry, CFSTR("IOUserClientCreator"));
    CFTypeRef usage = copy_property(entry, CFSTR("AppUsage"));
    bool good = IORegistryEntryGetRegistryEntryID(entry, &client.id) == KERN_SUCCESS &&
                gpu_read_client(creator, usage, &client.pid, &client.total);
    if (creator != NULL) CFRelease(creator);
    if (usage != NULL) CFRelease(usage);
    if (!good) return true; // something else that the driver has
    if (found->count == found->room) {
        size_t room = found->room * 2 + 64;
        struct gpu_client *more = realloc(found->clients, room * sizeof *more);
        if (more == NULL) return false;
        found->clients = more;
        found->room = room;
    }
    found->clients[found->count++] = client;
    return true;
}

static bool find_clients(struct found *found) {
    io_iterator_t devices = IO_OBJECT_NULL;
    if (IOServiceGetMatchingServices(kIOMainPortDefault, IOServiceMatching("IOAccelerator"),
                                     &devices) != KERN_SUCCESS)
        return false;
    bool good = true;
    io_registry_entry_t device;
    while ((device = IOIteratorNext(devices)) != IO_OBJECT_NULL) {
        io_iterator_t children = IO_OBJECT_NULL;
        if (IORegistryEntryGetChildIterator(device, kIOServicePlane, &children) == KERN_SUCCESS) {
            io_registry_entry_t child;
            while ((child = IOIteratorNext(children)) != IO_OBJECT_NULL) {
                good = good && add_client(found, child);
                IOObjectRelease(child);
            }
            IOObjectRelease(children);
        }
        IOObjectRelease(device);
    }
    IOObjectRelease(devices);
    // The window server has the GPU open at all times, so that none was found
    // says that they could not be read.
    return good && found->count > 0;
}

bool gpu_sample(struct gpu *gpu) {
    struct found found = {0};
    bool good = find_clients(&found);
    for (size_t i = 0; good && i < found.count; i++) {
        struct gpu_client *client = &found.clients[i];
        // One that was not there before was opened since.
        double before = 0;
        for (size_t j = 0; j < gpu->count; j++) {
            if (gpu->clients[j].id == client->id) before = gpu->clients[j].total;
        }
        client->now = fmax(0, client->total - before);
    }
    bool known = good && gpu->known;
    free(gpu->clients);
    if (!good) {
        free(found.clients);
        found = (struct found){0};
    }
    *gpu = (struct gpu){.clients = found.clients, .count = found.count, .known = good};
    return known;
}
