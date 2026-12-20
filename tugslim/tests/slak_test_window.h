/*
 * slak_test_window.h — a slak view seated in a window that stands as key.
 *
 * A key no control takes goes up the responder chain to its window, as a
 * Space does: `NSWindow` then sends `performClick:` to nil, and the
 * application gives an action sent to nil to the key window's first
 * responder. A test process has no key window, so that action finds nobody
 * (the same reason a test sets `windowKeyOverride`). This seats a view in a
 * window of its own and stands in at the application's door: an action that
 * window sends to nil is tried along the view's responder chain, as it
 * would be were the window key and the view its first responder. macOS 26
 * and earlier call `performClick:` on the window, its own first responder,
 * instead, and the window passes that on to the view.
 */
#import <AppKit/AppKit.h>

#import "SlakView.h"

NS_ASSUME_NONNULL_BEGIN

/* Puts `view` in a window, if it is in none, kept until the next call, and
 * makes that window the one whose actions to nil reach `view`. Returns the
 * window. */
NSWindow *slak_test_key_window(SlakView *view);

NS_ASSUME_NONNULL_END
