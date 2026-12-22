/*
 * main.m — tugslim-tests: every case, as one TAP stream.
 */
#import <Foundation/Foundation.h>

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

/* `tugslim-tests --replay <section> <readings.drive> <log>`: one section of
 * a reading made against slak in this process (`slak_replay.m`). */
int slak_replay_run(const char *section, const char *drivePath, const char *logPath);

int main(int argc, char **argv) {
    if (argc == 5 && strcmp(argv[1], "--replay") == 0) {
        return slak_replay_run(argv[2], argv[3], argv[4]);
    }
    @autoreleasepool {
        const slim_test_case *tables[] = {slim_display_list_tests, slim_token_tests,
                                           slim_component_tests, slim_canvas_tests, slim_pipeline_tests,
                                           slim_fidelity_tests, slak_backend_tests, slak_input_tests,
                                           slak_view_tests, slak_surface_tests, slak_live_tests, slak_scroll_tests,
                                           slak_trace_tests, slak_teardown_tests, slak_loop_tests,
                                           slak_reference_tests};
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
