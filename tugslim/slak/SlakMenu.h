/*
 * SlakMenu.h — a menu opened over a slak surface, drawn by slim in a window
 * of slak's own.
 *
 * There is no `NSMenu` here. The menu's window is borderless and clear, casts
 * no shadow of the system's, and stands at the pop-up menu level; the panel
 * and its shadow are slim's (`slim_menu_draw`), and a point in the margin the
 * shadow needs is outside the menu. The window never becomes key, so the
 * window under it stays key and its first responder does not move.
 *
 * The view the menu opened from follows the pointer and the keys itself, in
 * a loop in the event-tracking mode that returns once the menu is gone, as a
 * native menu does inside `rightMouseDown:`. The loop only carries events:
 * what each one does is `slak_menu`'s to say.
 *
 * A submenu is a second such window, over the first. A menu too tall for its
 * screen is cut to it, with an arrow at each end that has more beyond it.
 */
#import <AppKit/AppKit.h>

#include "slak_menu.h"
#include "slim_components.h"

NS_ASSUME_NONNULL_BEGIN

@class SlakPart;
@class SlakView;

/* Posted on the default centre as a menu opens and once it is gone, with the
 * menu as the object. */
extern NSNotificationName const SlakMenuDidOpenNotification;
extern NSNotificationName const SlakMenuDidCloseNotification;

/* A menu to open, and the sender of its action. */
@interface SlakMenu : NSObject
/* `menu` is copied, its labels and submenus with it. `ui` is kept and not
 * copied, and has to outlive the menu. */
- (instancetype)initWithMenu:(const slim_menu *)menu ui:(slim_ui *)ui NS_DESIGNATED_INITIALIZER;
- (instancetype)init NS_UNAVAILABLE;

@property(nonatomic, readonly) const slim_menu *menu;
@property(nonatomic, readonly) slim_ui *ui;

/* Where a pick sends `action`, as a part sends its own (`SlakPart`), with
 * the menu as the sender. It is sent once the menu is gone from the screen. */
@property(nonatomic, weak, nullable) id target;
@property(nonatomic, nullable) SEL action;
/* The entry picked, or -1: `pickedSubEntry` is not -1 when it is an entry of
 * that entry's submenu. */
@property(nonatomic, readonly) int pickedEntry, pickedSubEntry;
/* The picked entry itself, or NULL. */
@property(nonatomic, readonly, nullable) const slim_menu_item *pickedItem;

/* What the menu was opened on: the part, nil for none, and a list's row, -1
 * for none. The surface sets them. */
@property(nonatomic, weak, nullable) SlakPart *part;
@property(nonatomic) int row;
/* What a trace calls it (`SLAK_EVENT_TRACE`), and only that: "menu" when none
 * is given. A submenu is called by its entry's label. */
@property(nonatomic, copy, nullable) NSString *traceName;
@end

/* A menu while it is open. */
@interface SlakMenuTracking : NSObject
- (instancetype)init NS_UNAVAILABLE;

/* Opens `menu` from `view`, by the press `event`, or by the keyboard when it
 * is nil, from `anchor` in the view's points; follows it until it is gone;
 * and sends its action if an entry was picked. */
+ (void)open:(SlakMenu *)menu from:(SlakView *)view press:(nullable NSEvent *)event anchor:(NSRect)anchor;
/* The same for the menu of a popup button, whose box in the view's points is
 * `button`: it stands below the button, or above it when there is no room,
 * whichever way it was opened. */
+ (void)popUp:(SlakMenu *)menu from:(SlakView *)view press:(nullable NSEvent *)event button:(NSRect)button;

@property(nonatomic, readonly) SlakMenu *menu;
/* The menu's window. */
@property(nonatomic, readonly) NSWindow *window;
/* The entry highlighted, -1 for none, as the rules have it. */
@property(nonatomic, readonly) int highlighted;
/* An entry's place, and the panel's, in AppKit's screen coordinates. */
- (NSRect)frameOfEntry:(int)entry;
@property(nonatomic, readonly) NSRect panelFrame;
/* The same of the open submenu: nil, -1 and an empty rect while none is. */
@property(nonatomic, readonly, nullable) NSWindow *submenuWindow;
@property(nonatomic, readonly) int submenuHighlighted;
- (NSRect)frameOfSubEntry:(int)entry;
@property(nonatomic, readonly) NSRect submenuFrame;
/* Ends it from outside, as the view does when it leaves its window. */
- (void)end:(slak_menu_end)why;
@end

NS_ASSUME_NONNULL_END
