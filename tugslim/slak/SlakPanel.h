/*
 * SlakPanel.h — what slak's menus and its tooltips stand in: a borderless,
 * clear window that never becomes key and casts no shadow of the system's,
 * with a margin round what it holds for the shadow slim draws; and the
 * screen's points as the rules of both read them.
 */
#import <AppKit/AppKit.h>

#import "SlakView.h"

#include "slim.h"

NS_ASSUME_NONNULL_BEGIN

/* The view a panel is drawn in, which never takes the keyboard. */
@interface SlakPanelView : SlakView
@end

/* A window at `frame` holding `view`, at the pop-up menu level, which stands
 * where it is put, over the menu bar if that is where. It is not on the
 * screen yet. */
NSWindow *slak_panel_window(NSRect frame, SlakView *view);
/* Takes it off the screen, and from the window it was put over if there is
 * one. */
void slak_panel_hide(NSWindow *_Nullable window);
/* Takes it off the screen and lets its view go. */
void slak_panel_close(NSWindow *_Nullable window);

/* The whole points round `box` that what is drawn past it needs, which `cast`
 * holds, `box` among it. */
CGFloat slak_panel_margin(slim_rect box, slim_rect cast);

/* The rules' space is the screen's with y down from the top of the first
 * screen; AppKit's is y up from its bottom. */
slim_point slak_panel_point_to_rules(NSPoint p);
slim_rect slak_panel_to_rules(NSRect r);
NSRect slak_panel_from_rules(slim_rect r);

/* The screen `p` is on, in AppKit's points, or else `window`'s. */
NSScreen *_Nullable slak_panel_screen(NSPoint p, NSWindow *_Nullable window);

NS_ASSUME_NONNULL_END
