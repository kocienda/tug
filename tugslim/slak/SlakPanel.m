/*
 * SlakPanel.m — see SlakPanel.h.
 */
#import "SlakPanel.h"

#include <math.h>

@interface SlakPanelWindow : NSWindow
@end

@implementation SlakPanelWindow

- (BOOL)canBecomeKeyWindow {
    return NO;
}

- (BOOL)canBecomeMainWindow {
    return NO;
}

- (NSRect)constrainFrameRect:(NSRect)frame toScreen:(NSScreen *)screen {
    (void)screen;
    return frame;
}

@end

@implementation SlakPanelView

- (instancetype)initWithFrame:(NSRect)frame {
    if ((self = [super initWithFrame:frame])) {
        /* Drawn from the moment it opens, whatever has been reported. */
        self.windowVisibleOverride = @YES;
    }
    return self;
}

- (BOOL)acceptsFirstResponder {
    return NO;
}

@end

NSWindow *slak_panel_window(NSRect frame, SlakView *view) {
    NSWindow *window = [[SlakPanelWindow alloc] initWithContentRect:frame
                                                          styleMask:NSWindowStyleMaskBorderless
                                                            backing:NSBackingStoreBuffered
                                                              defer:NO];
    window.releasedWhenClosed = NO;
    window.level = NSPopUpMenuWindowLevel;
    window.opaque = NO;
    window.backgroundColor = NSColor.clearColor;
    window.hasShadow = NO;
    window.animationBehavior = NSWindowAnimationBehaviorNone;
    window.collectionBehavior = NSWindowCollectionBehaviorTransient | NSWindowCollectionBehaviorIgnoresCycle |
                                NSWindowCollectionBehaviorFullScreenAuxiliary;
    window.contentView = view;
    return window;
}

void slak_panel_hide(NSWindow *window) {
    [window.parentWindow removeChildWindow:window];
    [window orderOut:nil];
}

void slak_panel_close(NSWindow *window) {
    slak_panel_hide(window);
    [window close];
    window.contentView = [[NSView alloc] initWithFrame:NSZeroRect];
}

CGFloat slak_panel_margin(slim_rect box, slim_rect cast) {
    const float across = fmaxf(box.x - cast.x, cast.x + cast.w - box.x - box.w);
    const float down = fmaxf(box.y - cast.y, cast.y + cast.h - box.y - box.h);
    return fmax(ceil(fmaxf(across, down)), 0);
}

static CGFloat screens_top(void) {
    return NSMaxY(NSScreen.screens.firstObject.frame);
}

slim_point slak_panel_point_to_rules(NSPoint p) {
    return (slim_point){(float)p.x, (float)(screens_top() - p.y)};
}

slim_rect slak_panel_to_rules(NSRect r) {
    return (slim_rect){(float)r.origin.x, (float)(screens_top() - NSMaxY(r)), (float)r.size.width,
                       (float)r.size.height};
}

NSRect slak_panel_from_rules(slim_rect r) {
    return NSMakeRect(r.x, screens_top() - r.y - r.h, r.w, r.h);
}

NSScreen *slak_panel_screen(NSPoint p, NSWindow *window) {
    for (NSScreen *each in NSScreen.screens) {
        if (NSMouseInRect(p, each.frame, NO)) {
            return each;
        }
    }
    return window.screen ?: NSScreen.mainScreen;
}
