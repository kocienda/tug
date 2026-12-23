/*
 * slak_window_watch.m — see slak_window_watch.h.
 */
#import "slak_window_watch.h"

#import <CoreGraphics/CoreGraphics.h>

#import "slak_trace.h"

#include <dlfcn.h>
#include <stdatomic.h>
#include <unistd.h>

static _Atomic BOOL g_watching;
static dispatch_group_t g_watch;

/* A signature of what a window shows: FNV-1a over its picture's bytes. The
 * call is found by name, since the SDK no longer declares it. */
static uint32_t window_look(CGWindowID window) {
    typedef CGImageRef (*create_image)(CGRect, uint32_t, CGWindowID, uint32_t);
    static create_image create;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
      create = (create_image)dlsym(RTLD_DEFAULT, "CGWindowListCreateImage");
    });
    CGImageRef image = create ? create(CGRectNull, kCGWindowListOptionIncludingWindow, window,
                                       kCGWindowImageBoundsIgnoreFraming | kCGWindowImageNominalResolution)
                              : NULL;
    if (!image) {
        return 0;
    }
    uint32_t hash = 2166136261u;
    CFDataRef data = CGDataProviderCopyData(CGImageGetDataProvider(image));
    if (data) {
        const unsigned char *bytes = CFDataGetBytePtr(data);
        for (CFIndex i = 0; i < CFDataGetLength(data); i++) {
            hash = (hash ^ bytes[i]) * 16777619u;
        }
        CFRelease(data);
    }
    CGImageRelease(image);
    return hash;
}

static void watch(const char *who, BOOL looks) {
    pid_t me = getpid();
    NSMutableArray<NSNumber *> *names = [NSMutableArray array];
    NSMutableDictionary<NSNumber *, NSString *> *last = [NSMutableDictionary dictionary];
    NSMutableDictionary<NSNumber *, NSNumber *> *lastLook = [NSMutableDictionary dictionary];
    while (g_watching) {
        @autoreleasepool {
            NSArray *all = CFBridgingRelease(CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, kCGNullWindowID));
            NSMutableSet<NSNumber *> *seen = [NSMutableSet set];
            for (NSDictionary *window in all) {
                if ([window[(id)kCGWindowOwnerPID] intValue] != me || [window[(id)kCGWindowLayer] intValue] <= 0) {
                    continue;
                }
                NSNumber *number = window[(id)kCGWindowNumber];
                [seen addObject:number];
                if (![names containsObject:number]) {
                    [names addObject:number];
                }
                unsigned long name = [names indexOfObject:number] + 1;
                CGRect bounds = CGRectZero;
                CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)window[(id)kCGWindowBounds], &bounds);
                NSString *now =
                    [NSString stringWithFormat:@"frame=%.0f,%.0f,%.0fx%.0f alpha=%.2f layer=%d", bounds.origin.x,
                                               bounds.origin.y, bounds.size.width, bounds.size.height,
                                               [window[(id)kCGWindowAlpha] doubleValue],
                                               [window[(id)kCGWindowLayer] intValue]];
                if (![last[number] isEqualToString:now]) {
                    last[number] = now;
                    slak_trace(SLAK_TRACE_STATE, who, @"w%lu %@", name, now);
                }
                if (looks) {
                    NSNumber *look = @(window_look(number.unsignedIntValue));
                    if (![lastLook[number] isEqual:look]) {
                        lastLook[number] = look;
                        slak_trace(SLAK_TRACE_LOOK, who, @"w%lu sig=%08x", name, look.unsignedIntValue);
                    }
                }
            }
            for (NSNumber *number in last.allKeys) {
                if (![seen containsObject:number]) {
                    slak_trace(SLAK_TRACE_STATE, who, @"w%lu gone",
                               (unsigned long)[names indexOfObject:number] + 1);
                    [last removeObjectForKey:number];
                    [lastLook removeObjectForKey:number];
                }
            }
        }
        usleep(4000);
    }
}

void slak_window_watch_begin(const char *who, BOOL looks) {
    if (g_watching) {
        return;
    }
    g_watching = YES;
    g_watch = dispatch_group_create();
    dispatch_group_async(g_watch, dispatch_get_global_queue(QOS_CLASS_USER_INTERACTIVE, 0), ^{
      watch(who, looks);
    });
}

void slak_window_watch_end(void) {
    if (g_watching) {
        g_watching = NO;
        dispatch_group_wait(g_watch, DISPATCH_TIME_FOREVER);
    }
}

static dispatch_source_t g_pointer;

void slak_pointer_watch_begin(void) {
    if (g_pointer) {
        return;
    }
    dispatch_queue_t queue = dispatch_queue_create("tugslim.pointer", DISPATCH_QUEUE_SERIAL);
    g_pointer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, queue);
    dispatch_source_set_timer(g_pointer, DISPATCH_TIME_NOW, 4 * NSEC_PER_MSEC, NSEC_PER_MSEC);
    __block CGPoint last = CGPointMake(-1, -1);
    dispatch_source_set_event_handler(g_pointer, ^{
      CGEventRef event = CGEventCreate(NULL);
      CGPoint at = CGEventGetLocation(event);
      CFRelease(event);
      if (!CGPointEqualToPoint(at, last)) {
          last = at;
          slak_trace(SLAK_TRACE_STATE, "pointer", @"at=%.1f,%.1f", at.x, at.y);
      }
    });
    dispatch_resume(g_pointer);
}

void slak_pointer_watch_end(void) {
    if (!g_pointer) {
        return;
    }
    dispatch_semaphore_t ended = dispatch_semaphore_create(0);
    dispatch_source_set_cancel_handler(g_pointer, ^{
      dispatch_semaphore_signal(ended);
    });
    dispatch_source_cancel(g_pointer);
    dispatch_semaphore_wait(ended, DISPATCH_TIME_FOREVER);
    g_pointer = nil;
}
