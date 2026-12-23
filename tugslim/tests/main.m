/*
 * main.m — tugslim-tests: every case, as one TAP stream.
 */
#import <AppKit/AppKit.h>

/* Compiled here so the text-input seam, which nothing implements, is held to
 * the same warnings as everything else. */
#import "SlimTextInput.h"

#include <stdio.h>
#include <string.h>

#include "slim_test.h"

static const char *g_fail_file;
static int g_fail_line;
static const char *g_fail_message;
static const char *g_skip_reason;

void slim_test_fail(const char *file, int line, const char *message) {
    if (!g_fail_message) {
        g_fail_file = file;
        g_fail_line = line;
        g_fail_message = message ? message : "(no message)";
    }
}

void slim_test_skip(const char *reason) { g_skip_reason = reason; }

void slim_test_await_clicks(NSWindow *window) {
    NSPoint at = NSMakePoint(20, 20);
    NSDate *late = [NSDate dateWithTimeIntervalSinceNow:5];
    while (late.timeIntervalSinceNow > 0) {
        [NSApp postEvent:[NSEvent mouseEventWithType:NSEventTypeLeftMouseDown
                                            location:at
                                       modifierFlags:0
                                           timestamp:NSProcessInfo.processInfo.systemUptime
                                        windowNumber:window.windowNumber
                                             context:nil
                                         eventNumber:0
                                          clickCount:1
                                            pressure:1]
                 atStart:NO];
        NSEvent *got = [NSApp nextEventMatchingMask:NSEventMaskLeftMouseDown
                                          untilDate:nil
                                             inMode:NSDefaultRunLoopMode
                                            dequeue:YES];
        NSPoint there = got.locationInWindow;
        if (got && fabs(there.x - at.x) < 0.01 && fabs(there.y - at.y) < 0.01) {
            return;
        }
        [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.005]];
    }
    printf("# a posted click never came back where it was made\n");
}

/* The next event of `mask` the queue holds, which is then the current one. */
static NSEvent *taken(NSEventMask mask) {
    return [NSApp nextEventMatchingMask:mask untilDate:nil inMode:NSDefaultRunLoopMode dequeue:YES];
}

void slim_test_clear_event(void) {
    [NSApp postEvent:[NSEvent otherEventWithType:NSEventTypeApplicationDefined
                                        location:NSZeroPoint
                                   modifierFlags:0
                                       timestamp:0
                                    windowNumber:0
                                         context:nil
                                         subtype:0
                                           data1:0
                                           data2:0]
             atStart:NO];
    while (taken(NSEventMaskApplicationDefined)) {
    }
}

void slim_test_press_key(NSWindow *window, NSString *characters, unsigned short code, unsigned long flags) {
    [NSApp postEvent:[NSEvent keyEventWithType:NSEventTypeKeyDown
                                      location:NSZeroPoint
                                 modifierFlags:flags
                                     timestamp:NSProcessInfo.processInfo.systemUptime
                                  windowNumber:window.windowNumber
                                       context:nil
                                    characters:characters
                   charactersIgnoringModifiers:characters
                                     isARepeat:NO
                                       keyCode:code]
             atStart:NO];
    NSEvent *event;
    while ((event = taken(NSEventMaskKeyDown))) {
        [window.firstResponder keyDown:event];
    }
    slim_test_clear_event();
}

/* `tugslim-tests --replay <section> <readings.drive> <log>`: one section of
 * a reading made against slak in this process (`slak_replay.m`). */
int slak_replay_run(const char *section, const char *drivePath, const char *logPath);

int main(int argc, char **argv) {
    if (argc == 5 && strcmp(argv[1], "--replay") == 0) {
        return slak_replay_run(argv[2], argv[3], argv[4]);
    }
    @autoreleasepool {
        const slim_test_case *tables[] = {slim_display_list_tests, slim_token_tests, slim_icon_tests,
                                           slim_shadow_tests, slim_component_tests, slim_wrap_tests, slim_canvas_tests, slim_pipeline_tests,
                                           slim_fidelity_tests, slak_backend_tests, slak_input_tests, slak_menu_tests, slak_menu_open_tests,
                                           slak_tooltip_tests, slak_tooltip_open_tests, slak_view_tests, slak_surface_tests, slak_live_tests, slak_scroll_tests,
                                           slak_trace_tests, slak_teardown_tests, slak_loop_tests,
                                           slak_reference_tests, slak_editor_tests, slak_field_tests,
                                           slak_field_edit_tests, slak_field_delegate_tests,
                                           slak_field_features_tests, slak_fields_page_tests};
        size_t ntables = sizeof(tables) / sizeof(tables[0]);
        int total = 0;
        for (size_t t = 0; t < ntables; t++) {
            for (const slim_test_case *c = tables[t]; c->name; c++) total++;
        }
        printf("1..%d\n", total);
        int n = 0, failed = 0;
        for (size_t t = 0; t < ntables; t++) {
            for (const slim_test_case *c = tables[t]; c->name; c++) {
                n++;
                g_fail_message = NULL;
                g_skip_reason = NULL;
                @autoreleasepool {
                    c->run();
                }
                if (g_fail_message) {
                    failed++;
                    printf("not ok %d - %s\n", n, c->name);
                    printf("  ---\n  message: \"%s\"\n  at: %s:%d\n  ...\n", g_fail_message,
                           g_fail_file, g_fail_line);
                } else if (g_skip_reason) {
                    printf("ok %d - %s # SKIP %s\n", n, c->name, g_skip_reason);
                } else {
                    printf("ok %d - %s\n", n, c->name);
                }
                fflush(stdout);
            }
        }
        printf("# %d of %d passed\n", total - failed, total);
        return failed ? 1 : 0;
    }
}
