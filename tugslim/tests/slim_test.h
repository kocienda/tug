/*
 * slim_test.h — a small TAP harness.
 *
 * Each test file exports a table of cases; the runner prints one TAP stream
 * over all of them. A case fails by calling SLIM_CHECK with a false
 * condition, which records the first failure's message and location, and
 * skips by calling slim_test_skip.
 */
#ifndef SLIM_TEST_H
#define SLIM_TEST_H

#include <stdbool.h>

typedef struct {
    const char *name;
    void (*run)(void);
} slim_test_case;

void slim_test_fail(const char *file, int line, const char *message);
void slim_test_skip(const char *reason);

#define SLIM_CHECK(cond)                                                                \
    do {                                                                                \
        if (!(cond)) {                                                                  \
            slim_test_fail(__FILE__, __LINE__, #cond);                                  \
            return;                                                                     \
        }                                                                               \
    } while (0)

#define SLIM_CHECK_MSG(cond, msg)                                                       \
    do {                                                                                \
        if (!(cond)) {                                                                  \
            slim_test_fail(__FILE__, __LINE__, (msg));                                  \
            return;                                                                     \
        }                                                                               \
    } while (0)

/* The tables, each ended by an entry whose name is NULL. */
extern const slim_test_case slim_component_tests[];
extern const slim_test_case slim_canvas_tests[];
extern const slim_test_case slim_display_list_tests[];
extern const slim_test_case slim_fidelity_tests[];
extern const slim_test_case slim_pipeline_tests[];
extern const slim_test_case slak_backend_tests[];
extern const slim_test_case slak_input_tests[];
extern const slim_test_case slak_live_tests[];
extern const slim_test_case slak_scroll_tests[];
extern const slim_test_case slak_surface_tests[];
extern const slim_test_case slak_trace_tests[];
extern const slim_test_case slak_teardown_tests[];
extern const slim_test_case slak_loop_tests[];
extern const slim_test_case slak_reference_tests[];
extern const slim_test_case slak_view_tests[];
extern const slim_test_case slim_token_tests[];

#endif /* SLIM_TEST_H */
