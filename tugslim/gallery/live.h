/*
 * live.h — the gallery's live page: the six primitives standing in slak
 * views, answering the pointer and the keys.
 */
#import <AppKit/AppKit.h>

#import "SlakView.h"

#include "slim_tokens.h"

NS_ASSUME_NONNULL_BEGIN

/*
 * A window's content for the live page: the primitives in one slak view,
 * and a strip beneath it in a second, so Tab can be seen leaving one view
 * through the window's key-view loop and arriving in the other.
 *
 * The buttons press, the toggle and the switch flip, the segmented control
 * selects, and the list keeps an arrow-key cursor and a selection. A click
 * moves the keyboard to what it lands on and leaves no mark; Tab, Shift-Tab
 * and the arrows leave the deck's marks, drawn as slak items: a ring around
 * a control and a caret on the list's cursor row.
 */
@interface SlakLivePage : NSObject
- (instancetype)initWithTheme:(const slim_theme *)theme;
- (instancetype)init NS_UNAVAILABLE;
/* The view that holds both surfaces, sized to `contentSize`. */
@property(nonatomic, readonly) NSView *view;
@property(nonatomic, readonly) NSSize contentSize;
/* The view the window should make first responder. */
@property(nonatomic, readonly) NSView *initialFirstResponder;
/* The two slak views, for a test to drive without a window. */
@property(nonatomic, readonly) SlakView *pageView;
@property(nonatomic, readonly) SlakView *stripView;
@end

NS_ASSUME_NONNULL_END
