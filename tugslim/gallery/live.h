/*
 * live.h — the gallery's live page: the primitives standing in slak views,
 * answering the pointer and the keys, and slak's menus over them.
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
 * selects, the chip's ✕ takes it away and the next one stands in its place,
 * and the list keeps an arrow-key cursor and a selection. A row has a context
 * menu, with a submenu; the popup button at the top right shows what was
 * picked from its menu, and the one beside it drops a menu of actions; "Go to"
 * drops one too tall for the screen; and the text field has the menu every
 * slak field has. Every control has a tooltip, by slak's defaults. Under
 * SLIM_READING_MENUS there are none, and the menus hold what the native
 * reference window's do (`tugslim/reference/Menus.m`). A click
 * moves the keyboard to what it lands on and leaves no mark; Tab, Shift-Tab
 * and the arrows leave the deck's marks, drawn as slak items: a ring around
 * a control and a caret on the list's cursor row.
 */
@interface SlakLivePage : NSObject
- (instancetype)initWithTheme:(const slim_theme *)theme;
/* With `segmentsNone`, the segmented control is made with no segment ever
 * selected, as a reading that starts from nothing selected asks
 * (`--segments-none`): its keyboard mark then stands on the first segment,
 * as a native one made with none does. */
- (instancetype)initWithTheme:(const slim_theme *)theme segmentsNone:(BOOL)segmentsNone;
- (instancetype)init NS_UNAVAILABLE;
/* The view that holds both surfaces, sized to `contentSize`. */
@property(nonatomic, readonly) NSView *view;
@property(nonatomic, readonly) NSSize contentSize;
/* The view the window should make first responder. */
@property(nonatomic, readonly) NSView *initialFirstResponder;
/* The app's menu bar for the page: Edit, whose commands climb to the field's
 * editor, and under SLIM_READING_MENUS the reference's Menus menu. */
- (NSMenu *)menuBar;
/* The two slak views, for a test to drive without a window. */
@property(nonatomic, readonly) SlakView *pageView;
@property(nonatomic, readonly) SlakView *stripView;
/* Where the page's parts are, as `slak_parts.h` writes them, under the names
 * the native reference window uses for its own: `button`, `segment1` to
 * `segment3`, `switch`, `list`, `row0` onward, and `hover`, which here is the
 * button, the nearest thing to a view that only reports the pointer. Beside
 * them `toggle`, `remove`, the chip's ✕, `outside`, the second view's button,
 * `popup`, `pulldown` and `tallpopup`, and `field`. */
- (NSString *)partLines;
@end

NS_ASSUME_NONNULL_END
