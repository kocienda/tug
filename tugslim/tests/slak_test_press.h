/*
 * slak_test_press.h — a press made through a slak view's own tracking loop.
 *
 * `mouseDown:` does not return until the release: it pulls the press's
 * events itself, through the view's one door to the application's queue
 * (`nextPressEventMatchingMask:untilDate:inMode:`). In a test there is no
 * person to make them, so this stands in at that door. `slak_test_press`
 * calls `mouseDown:` with `down`, and each time the loop asks for an event
 * it runs every block at the head of `steps`, then hands back the next
 * event, if the mask the loop asked with admits it. An `NSNull` in `steps`
 * is the loop's deadline passing with no event: it is handed nothing. So a
 * step's block runs inside the press, where a check of what the press shows
 * belongs, and the loop's own mask decides what it is given.
 *
 * The script must end the press. When the loop asks with nothing left, or
 * with an event its mask does not admit, the press is released far off
 * every part, so nothing activates, and `slak_test_press` returns NO.
 *
 * The loop's other door, the one it throws queued events away through
 * (`discardPressEventsMatchingMask:beforeEvent:`), is stood in at too: what
 * it was asked to throw away is written down, and nothing is thrown away.
 * What is left of the script after `mouseDown:` returns is dispatched as
 * AppKit would: a drag, a release and a key to the view's own methods.
 */
#import <AppKit/AppKit.h>

#import "SlakView.h"

NS_ASSUME_NONNULL_BEGIN

typedef void (^SlakPressStep)(void);

/* Presses `view` with `down`, then gives its loop `steps`: `NSEvent`s and
 * `SlakPressStep` blocks, in order. YES when the script ended the press.
 * `view` is not held here, so a step that lets its last owner go leaves
 * nothing but the view's own press keeping it. */
BOOL slak_test_press(__unsafe_unretained SlakView *view, NSEvent *down, NSArray *steps);

/* The same stand-in for a menu's loop, which `open` starts by whichever way in
 * the test is of. A menu's loop takes keys, so with nothing left of the
 * script it is given Escape, and this returns NO. The blink and the fade are
 * run through without waiting. */
BOOL slak_test_menu(void (^open)(void), NSArray *steps);
/* How many waits the last menu's blink and fade asked for. */
int slak_test_menu_waits(void);

/* What the loop asked for, the last time it asked: its mask and mode. */
NSEventMask slak_test_press_last_mask(void);
NSRunLoopMode _Nullable slak_test_press_last_mode(void);

/* The masks the loop threw queued events away with during the last press,
 * in order. */
NSArray<NSNumber *> *slak_test_press_discards(void);

NS_ASSUME_NONNULL_END
