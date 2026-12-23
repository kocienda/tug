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

#ifdef __OBJC__
@class NSWindow;
@class NSString;
/* Waits until a press posted to `window` comes back at the point it was made
 * for. The window server places a posted click, and until it has put a window
 * just ordered in where it goes, the click is off by as much as the window is
 * or, while macOS 26 animates it in, by up to 3 points. */
void slim_test_await_clicks(NSWindow *window);
/* Leaves the application with no press or key as its current event, as when a
 * window opens by itself: a view given the keyboard asks what brought it, and
 * an event of an earlier case would answer. */
void slim_test_clear_event(void);
/* Presses a key in `window`: posted, taken from the queue and given to the
 * first responder, so it is the application's current event while it is
 * handled, as a hand's is, and no longer is once this returns. `flags` are
 * `NSEventModifierFlags`. */
void slim_test_press_key(NSWindow *window, NSString *characters, unsigned short code, unsigned long flags);
#endif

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
extern const slim_test_case slim_icon_tests[];
extern const slim_test_case slim_pipeline_tests[];
extern const slim_test_case slak_backend_tests[];
extern const slim_test_case slak_editor_tests[];
extern const slim_test_case slak_field_tests[];
extern const slim_test_case slak_field_edit_tests[];
extern const slim_test_case slak_field_delegate_tests[];
extern const slim_test_case slak_field_features_tests[];
extern const slim_test_case slak_fields_page_tests[];
extern const slim_test_case slak_input_tests[];
extern const slim_test_case slak_live_tests[];
extern const slim_test_case slak_menu_tests[];
extern const slim_test_case slak_menu_open_tests[];
extern const slim_test_case slak_scroll_tests[];
extern const slim_test_case slak_surface_tests[];
extern const slim_test_case slak_trace_tests[];
extern const slim_test_case slak_teardown_tests[];
extern const slim_test_case slak_tooltip_tests[];
extern const slim_test_case slak_tooltip_open_tests[];
extern const slim_test_case slak_loop_tests[];
extern const slim_test_case slak_reference_tests[];
extern const slim_test_case slak_view_tests[];
extern const slim_test_case slim_shadow_tests[];
extern const slim_test_case slim_token_tests[];
extern const slim_test_case slim_wrap_tests[];

#endif /* SLIM_TEST_H */
