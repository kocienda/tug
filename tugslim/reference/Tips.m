/*
 * Tips.m — the reference window's tooltips: AppKit's own, set through
 * `toolTip` and `setToolTip:forSegment:` and shown by AppKit.
 *
 * `toolTip` is used here and nowhere else in the tree. Nothing of the window
 * is told when a tooltip opens or closes, so two threads of their own write
 * what happens:
 *
 *   - the tooltips' windows as the window server has them, where each is and
 *     how opaque (`slak_window_watch`, under the name `tipwindow`), and,
 *     under SLIM_READING_TIP_LOOKS, a signature of what each shows;
 *   - the pointer (`slak_pointer_watch`), a line each time it is somewhere
 *     else, since a tooltip's delay may be counted from it and its place too.
 *
 * Every rect and point is from the first screen's top left.
 */
#import "Reference.h"

#import "slak_window_watch.h"

#define CALL(who, ...) slak_trace(SLAK_TRACE_CALL, who, __VA_ARGS__)
#define STATE(who, ...) slak_trace(SLAK_TRACE_STATE, who, __VA_ARGS__)

BOOL RefTipsOn(void) {
    return getenv("SLIM_READING_TIPS") != NULL;
}

static NSButton *gLocked, *gWraps;
static NSTextField *gField;
static id gMoved;

const char *RefTipName(id object) {
    if (!object) {
        return NULL;
    }
    return object == gLocked ? "locked" : object == gWraps ? "wraps" : object == gField ? "tipfield" : NULL;
}

/* Rows 3 and 18 have one long enough to wrap, the second near the bottom of
 * the window; row 4's is one long word, and the rest name
 * their row. */
NSString *RefTipForRow(NSInteger row) {
    if (row == 3 || row == 18) {
        return @"The whole title of a row, longer than any one line of a tooltip is let run, so that it has to be "
               @"broken into lines somewhere and shows where";
    }
    if (row == 4) {
        return @"/Users/someone/Library/Developer/Xcode/DerivedData/Project/Build/Products/Release/Project.app/"
               @"Contents/Resources/plugin/skills/implement/SKILL.md";
    }
    return [NSString stringWithFormat:@"Tooltip of row %ld", (long)row];
}

static NSString *FromTop(NSRect rect) {
    CGFloat height = NSScreen.screens.firstObject.frame.size.height;
    return [NSString stringWithFormat:@"%.1f,%.1f,%.1fx%.1f", rect.origin.x, height - NSMaxY(rect), rect.size.width,
                                      rect.size.height];
}

@implementation RefOwner (Tips)

- (NSRect)tipsScrollFrame {
    return NSMakeRect(20, 20, 420, 476);
}

/* Where each control stands, written as the window opens and each time it is
 * moved, for a tooltip's place to be measured against. */
- (void)writeTipFrames {
    NSArray<NSView *> *views = @[ self.button, self.segments, self.toggle, gLocked, gWraps, gField, self.scroll ];
    for (NSView *view in views) {
        STATE(RefName(view), @"screen=%@",
              FromTop([view.window convertRectToScreen:[view convertRect:view.bounds toView:nil]]));
    }
}

- (void)closeSoon:(id)sender {
    (void)sender;
    CALL("tips", @"the window closes in 4 s");
    __weak RefOwner *weakSelf = self;
    NSTimer *timer = [NSTimer timerWithTimeInterval:4
                                            repeats:NO
                                              block:^(NSTimer *fired) {
                                                (void)fired;
                                                CALL("window", @"close");
                                                [weakSelf.window close];
                                              }];
    [NSRunLoop.mainRunLoop addTimer:timer forMode:NSRunLoopCommonModes];
}

- (void)addTipsMenu:(NSMenu *)bar {
    NSMenuItem *item = [bar addItemWithTitle:@"Tips" action:nil keyEquivalent:@""];
    item.submenu = [[NSMenu alloc] initWithTitle:@"Tips"];
    [item.submenu addItemWithTitle:@"Close soon" action:@selector(closeSoon:) keyEquivalent:@""].target = self;
}

- (void)buildTips {
    NSView *content = self.window.contentView;
    gLocked = [NSButton buttonWithTitle:@"Locked" target:nil action:nil];
    gLocked.frame = NSMakeRect(20, 506, 90, 28);
    gLocked.enabled = NO;
    gWraps = [NSButton buttonWithTitle:@"Wraps" target:nil action:nil];
    gWraps.frame = NSMakeRect(124, 506, 90, 28);
    gField = [NSTextField textFieldWithString:@"a text field"];
    gField.frame = NSMakeRect(228, 508, 212, 24);
    for (NSView *view in @[ gLocked, gWraps, gField ]) {
        view.autoresizingMask = NSViewMinYMargin;
        [content addSubview:view];
    }

    self.button.toolTip = @"Save the file";
    [self.segments setToolTip:@"One day" forSegment:0];
    [self.segments setToolTip:@"Seven days" forSegment:1];
    [self.segments setToolTip:@"The whole month" forSegment:2];
    self.toggle.toolTip = @"Turn it on";
    gLocked.toolTip = @"Nothing to unlock";
    gWraps.toolTip = @"A tooltip with a good deal more to say than fits on one line, which is here to show how wide "
                     @"one is let grow before its text is wrapped, and how the lines are broken when it is";
    gField.toolTip = @"Type a name here";

    /* Something for a right press on a row to open. */
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@"rows"];
    [menu addItemWithTitle:@"Open" action:nil keyEquivalent:@""];
    [menu addItemWithTitle:@"Delete" action:nil keyEquivalent:@""];
    self.table.menu = menu;

    self.table.nextKeyView = gWraps;
    gWraps.nextKeyView = gField;
    gField.nextKeyView = self.button;

    NSScreen *screen = NSScreen.screens.firstObject;
    STATE("screen", @"frame=%@ visible=%@", FromTop(screen.frame), FromTop(screen.visibleFrame));
    STATE("tips", @"initialDelay=%@ allowedWhenInactive=%s",
          [NSUserDefaults.standardUserDefaults objectForKey:@"NSInitialToolTipDelay"] ?: @"unset",
          self.window.allowsToolTipsWhenApplicationIsInactive ? "YES" : "NO");
    [self writeTipFrames];
    __weak RefOwner *weakSelf = self;
    gMoved = [NSNotificationCenter.defaultCenter addObserverForName:NSWindowDidMoveNotification
                                                             object:self.window
                                                              queue:nil
                                                         usingBlock:^(NSNotification *note) {
                                                           (void)note;
                                                           [weakSelf writeTipFrames];
                                                         }];

    slak_pointer_watch_begin();
    slak_window_watch_begin("tipwindow", getenv("SLIM_READING_TIP_LOOKS") != NULL);
}

- (void)addTipParts:(NSMutableString *)lines {
    for (NSView *view in gLocked ? @[ gLocked, gWraps, gField ] : @[]) {
        slak_parts_add(lines, @(RefTipName(view)), view, view.bounds);
    }
}

- (void)stopTips {
    if (!gMoved) {
        return;
    }
    /* Both threads write to the trace, so both have ended before it closes. */
    slak_window_watch_end();
    slak_pointer_watch_end();
    [NSNotificationCenter.defaultCenter removeObserver:gMoved];
    gMoved = nil;
}

@end
