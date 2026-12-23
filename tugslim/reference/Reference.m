/*
 * Reference.m — the reference window's views, its window, its application
 * and the object that owns them.
 */
#import "Reference.h"

#define CALL(who, ...) slak_trace(SLAK_TRACE_CALL, who, __VA_ARGS__)
#define STATE(who, ...) slak_trace(SLAK_TRACE_STATE, who, __VA_ARGS__)
#define NOTE(who, ...) slak_trace(SLAK_TRACE_NOTE, who, __VA_ARGS__)
#define ACTION(who, ...) slak_trace(SLAK_TRACE_ACTION, who, __VA_ARGS__)
#define DELEGATE(who, ...) slak_trace(SLAK_TRACE_DELEGATE, who, __VA_ARGS__)

/* A reading may change the table through the environment, the same names
 * the slak scroll page reads, so both windows hold the same rows:
 * SLIM_READING_ROWS, the row count (600 unless set); SLIM_READING_ACCENTED,
 * when set, titles row 4 "é row 4" for type-select's diacritics; and
 * SLIM_READING_REFUSE, a letter `tableView:shouldTypeSelectForEvent:` refuses. */
static NSInteger RowCount(void) {
    const char *rows = getenv("SLIM_READING_ROWS");
    return rows ? (NSInteger)strtol(rows, NULL, 10) : 600;
}

#define kRowCount RowCount()

static __weak RefOwner *gOwner;

const char *RefName(id object) {
    RefOwner *owner = gOwner;
    if (!object) {
        return "nil";
    }
    if (object == owner) {
        return "owner";
    }
    if (object == NSApp) {
        return "app";
    }
    if (object == owner.table) {
        return "table";
    }
    if (object == owner.button) {
        return "button";
    }
    if (object == owner.segments) {
        return "segments";
    }
    if (object == owner.toggle) {
        return "switch";
    }
    if (object == owner.hover) {
        return "hover";
    }
    if (object == owner.scroll) {
        return "scroll";
    }
    if (object == owner.scroll.contentView) {
        return "clip";
    }
    if (object == owner.window.contentView) {
        return "content";
    }
    if (object == NSWorkspace.sharedWorkspace) {
        return "workspace";
    }
    if ([object isKindOfClass:RefWindow.class]) {
        return ((RefWindow *)object).name.UTF8String;
    }
    if ([object isKindOfClass:NSMenuItem.class] || [object isKindOfClass:NSMenu.class]) {
        return "menu";
    }
    const char *named = RefFieldName(object) ?: RefMenuName(object) ?: RefTipName(object);
    return named ?: [object className].UTF8String;
}

NSString *RefSelection(NSTableView *table) {
    NSIndexSet *rows = table.selectedRowIndexes;
    if (rows.count == 0) {
        return @"none";
    }
    NSMutableArray<NSString *> *names = [NSMutableArray array];
    [rows enumerateIndexesUsingBlock:^(NSUInteger row, BOOL *stop) {
        (void)stop;
        [names addObject:[NSString stringWithFormat:@"%lu", (unsigned long)row]];
    }];
    return [names componentsJoinedByString:@","];
}

static const char *YesNo(BOOL value) {
    return value ? "YES" : "NO";
}

/*
 * The responder methods every control of the window logs. Each calls super,
 * so the control behaves as AppKit's own; a method that is entered and left
 * around other lines writes one line for each. `scrollWheel:` is not among
 * them: overriding it takes a view out of responsive scrolling, so only the
 * legacy classes below do.
 */
#define REF_RESPONDER(NAME, SUPER)                                                                                     \
    -(void)keyDown : (NSEvent *)event {                                                                                \
        CALL(NAME, @"keyDown: enter");                                                                                 \
        [super keyDown:event];                                                                                         \
        CALL(NAME, @"keyDown: return");                                                                                \
    }                                                                                                                  \
    -(void)keyUp : (NSEvent *)event {                                                                                  \
        CALL(NAME, @"keyUp:");                                                                                         \
        [super keyUp:event];                                                                                           \
    }                                                                                                                  \
    -(void)interpretKeyEvents : (NSArray<NSEvent *> *)events {                                                         \
        CALL(NAME, @"interpretKeyEvents:");                                                                            \
        [super interpretKeyEvents:events];                                                                             \
    }                                                                                                                  \
    -(void)doCommandBySelector : (SEL)selector {                                                                       \
        CALL(NAME, @"doCommandBySelector: %@ implemented=%s", NSStringFromSelector(selector),                          \
             YesNo([SUPER instancesRespondToSelector:selector]));                                                      \
        [super doCommandBySelector:selector];                                                                          \
    }                                                                                                                  \
    -(void)insertText : (id)text {                                                                                     \
        CALL(NAME, @"insertText: text='%@'", text);                                                                    \
        [super insertText:text];                                                                                       \
    }                                                                                                                  \
    -(BOOL)performKeyEquivalent : (NSEvent *)event {                                                                   \
        BOOL taken = [super performKeyEquivalent:event];                                                               \
        CALL(NAME, @"performKeyEquivalent: -> %s", YesNo(taken));                                                      \
        return taken;                                                                                                  \
    }                                                                                                                  \
    -(void)cancelOperation : (id)sender {                                                                              \
        CALL(NAME, @"cancelOperation: implemented=%s", YesNo([SUPER instancesRespondToSelector:_cmd]));                \
        if ([SUPER instancesRespondToSelector:_cmd]) {                                                                 \
            [super cancelOperation:sender];                                                                            \
        }                                                                                                              \
    }                                                                                                                  \
    -(BOOL)acceptsFirstMouse : (NSEvent *)event {                                                                      \
        BOOL accepts = [super acceptsFirstMouse:event];                                                                \
        CALL(NAME, @"acceptsFirstMouse: -> %s", YesNo(accepts));                                                       \
        return accepts;                                                                                                \
    }                                                                                                                  \
    -(void)mouseDown : (NSEvent *)event {                                                                              \
        CALL(NAME, @"mouseDown: enter");                                                                               \
        slak_trace_press_begin(NAME, self);                                                                            \
        [super mouseDown:event];                                                                                       \
        slak_trace_press_end();                                                                                        \
        CALL(NAME, @"mouseDown: return");                                                                              \
    }                                                                                                                  \
    -(void)mouseDragged : (NSEvent *)event {                                                                           \
        CALL(NAME, @"mouseDragged:");                                                                                  \
        [super mouseDragged:event];                                                                                    \
    }                                                                                                                  \
    -(void)mouseUp : (NSEvent *)event {                                                                                \
        CALL(NAME, @"mouseUp:");                                                                                       \
        [super mouseUp:event];                                                                                         \
    }                                                                                                                  \
    -(void)rightMouseDown : (NSEvent *)event {                                                                         \
        CALL(NAME, @"rightMouseDown: enter");                                                                          \
        [super rightMouseDown:event];                                                                                  \
        CALL(NAME, @"rightMouseDown: return");                                                                         \
    }                                                                                                                  \
    -(void)rightMouseUp : (NSEvent *)event {                                                                           \
        CALL(NAME, @"rightMouseUp:");                                                                                  \
        [super rightMouseUp:event];                                                                                    \
    }                                                                                                                  \
    -(void)otherMouseDown : (NSEvent *)event {                                                                         \
        CALL(NAME, @"otherMouseDown:");                                                                                \
        [super otherMouseDown:event];                                                                                  \
    }                                                                                                                  \
    -(NSMenu *)menuForEvent : (NSEvent *)event {                                                                       \
        NSMenu *menu = [super menuForEvent:event];                                                                     \
        CALL(NAME, @"menuForEvent: event=%@ -> %s", [slak_trace_event(event) componentsSeparatedByString:@" "][0],     \
             menu ? "menu" : "nil");                                                                                   \
        return menu;                                                                                                   \
    }                                                                                                                  \
    -(void)willOpenMenu : (NSMenu *)menu withEvent : (NSEvent *)event {                                                \
        CALL(NAME, @"willOpenMenu:withEvent:");                                                                        \
        [super willOpenMenu:menu withEvent:event];                                                                     \
    }                                                                                                                  \
    -(void)didCloseMenu : (NSMenu *)menu withEvent : (NSEvent *)event {                                                \
        CALL(NAME, @"didCloseMenu:withEvent:");                                                                        \
        [super didCloseMenu:menu withEvent:event];                                                                     \
    }                                                                                                                  \
    -(BOOL)becomeFirstResponder {                                                                                      \
        BOOL became = [super becomeFirstResponder];                                                                    \
        CALL(NAME, @"becomeFirstResponder -> %s direction=%lu", YesNo(became),                                         \
             (unsigned long)self.window.keyViewSelectionDirection);                                                    \
        return became;                                                                                                 \
    }                                                                                                                  \
    -(BOOL)resignFirstResponder {                                                                                      \
        BOOL resigned = [super resignFirstResponder];                                                                  \
        CALL(NAME, @"resignFirstResponder -> %s", YesNo(resigned));                                                    \
        return resigned;                                                                                               \
    }                                                                                                                  \
    -(void)mouseEntered : (NSEvent *)event {                                                                           \
        CALL(NAME, @"mouseEntered:");                                                                                  \
        [super mouseEntered:event];                                                                                    \
    }                                                                                                                  \
    -(void)mouseExited : (NSEvent *)event {                                                                            \
        CALL(NAME, @"mouseExited:");                                                                                   \
        [super mouseExited:event];                                                                                     \
    }                                                                                                                  \
    -(void)cursorUpdate : (NSEvent *)event {                                                                           \
        CALL(NAME, @"cursorUpdate:");                                                                                  \
        [super cursorUpdate:event];                                                                                    \
    }                                                                                                                  \
    -(void)pressureChangeWithEvent : (NSEvent *)event {                                                                \
        CALL(NAME, @"pressureChangeWithEvent: stage=%ld", (long)event.stage);                                          \
        [super pressureChangeWithEvent:event];                                                                         \
    }                                                                                                                  \
    -(BOOL)autoscroll : (NSEvent *)event {                                                                             \
        BOOL scrolled = [super autoscroll:event];                                                                      \
        CALL(NAME, @"autoscroll: -> %s", YesNo(scrolled));                                                             \
        return scrolled;                                                                                               \
    }

/*
 * A view's life in its window, on every view of the reference: its arrival
 * and departure, each layout and change of size, the live-resize pair, being
 * hidden and shown, and a change of the backing it draws into. None of these
 * overrides takes a view out of responsive scrolling; the setup lines say
 * what each class answers.
 */
#define REF_LIFECYCLE(NAME)                                                                                            \
    -(void)viewWillMoveToSuperview : (NSView *)superview {                                                             \
        CALL(NAME, @"viewWillMoveToSuperview: superview=%s", RefName(superview));                                      \
        [super viewWillMoveToSuperview:superview];                                                                     \
    }                                                                                                                  \
    -(void)viewDidMoveToSuperview {                                                                                    \
        CALL(NAME, @"viewDidMoveToSuperview superview=%s window=%s", RefName(self.superview), RefName(self.window));   \
        [super viewDidMoveToSuperview];                                                                                \
    }                                                                                                                  \
    -(void)viewWillMoveToWindow : (NSWindow *)window {                                                                 \
        CALL(NAME, @"viewWillMoveToWindow: window=%s", RefName(window));                                               \
        [super viewWillMoveToWindow:window];                                                                           \
    }                                                                                                                  \
    -(void)viewDidMoveToWindow {                                                                                       \
        CALL(NAME, @"viewDidMoveToWindow window=%s", RefName(self.window));                                            \
        [super viewDidMoveToWindow];                                                                                   \
    }                                                                                                                  \
    -(void)viewDidChangeBackingProperties {                                                                            \
        CALL(NAME, @"viewDidChangeBackingProperties");                                                                 \
        [super viewDidChangeBackingProperties];                                                                        \
        STATE(NAME, @"backingScale=%.2f", self.window.backingScaleFactor);                                             \
    }                                                                                                                  \
    -(void)setFrameSize : (NSSize)size {                                                                               \
        CALL(NAME, @"setFrameSize: size=%.0fx%.0f", size.width, size.height);                                          \
        [super setFrameSize:size];                                                                                     \
    }                                                                                                                  \
    -(void)layout {                                                                                                    \
        CALL(NAME, @"layout size=%.0fx%.0f", self.bounds.size.width, self.bounds.size.height);                         \
        [super layout];                                                                                                \
    }                                                                                                                  \
    -(void)updateTrackingAreas {                                                                                       \
        CALL(NAME, @"updateTrackingAreas");                                                                            \
        [super updateTrackingAreas];                                                                                   \
    }                                                                                                                  \
    -(void)viewWillStartLiveResize {                                                                                   \
        CALL(NAME, @"viewWillStartLiveResize");                                                                        \
        [super viewWillStartLiveResize];                                                                               \
    }                                                                                                                  \
    -(void)viewDidEndLiveResize {                                                                                      \
        CALL(NAME, @"viewDidEndLiveResize");                                                                           \
        [super viewDidEndLiveResize];                                                                                  \
    }                                                                                                                  \
    -(void)viewDidHide {                                                                                               \
        CALL(NAME, @"viewDidHide");                                                                                    \
        [super viewDidHide];                                                                                           \
    }                                                                                                                  \
    -(void)viewDidUnhide {                                                                                             \
        CALL(NAME, @"viewDidUnhide");                                                                                  \
        [super viewDidUnhide];                                                                                         \
    }

/* What every control adds: the two ways an action leaves it. */
#define REF_CONTROL(NAME)                                                                                              \
    -(void)performClick : (id)sender {                                                                                 \
        CALL(NAME, @"performClick: enter");                                                                            \
        [super performClick:sender];                                                                                   \
        CALL(NAME, @"performClick: return");                                                                           \
    }                                                                                                                  \
    -(BOOL)sendAction : (SEL)action to : (id)target {                                                                  \
        ACTION(NAME, @"sendAction:to: selector=%@ target=%s", action ? NSStringFromSelector(action) : @"nil",          \
               RefName(target));                                                                                       \
        return [super sendAction:action to:target];                                                                    \
    }

#define REF_SCROLL_WHEEL(NAME)                                                                                         \
    -(void)scrollWheel : (NSEvent *)event {                                                                            \
        CALL(NAME, @"scrollWheel: enter %@", slak_trace_event(event));                                                 \
        [super scrollWheel:event];                                                                                     \
        CALL(NAME, @"scrollWheel: return");                                                                            \
    }

@interface RefTable : NSTableView
@end

@implementation RefTable
REF_RESPONDER("table", NSTableView)
REF_CONTROL("table")
REF_LIFECYCLE("table")

- (BOOL)validateUserInterfaceItem:(id<NSValidatedUserInterfaceItem>)item {
    BOOL valid = [super validateUserInterfaceItem:item];
    CALL("table", @"validateUserInterfaceItem: action=%@ -> %s", NSStringFromSelector(item.action), YesNo(valid));
    return valid;
}

- (void)selectAll:(id)sender {
    CALL("table", @"selectAll: sender=%s", RefName(sender));
    [super selectAll:sender];
}

@end

@interface RefButton : NSButton
@end

@implementation RefButton
REF_RESPONDER("button", NSButton)
REF_CONTROL("button")
REF_LIFECYCLE("button")
@end

@interface RefSegments : NSSegmentedControl
@end

@implementation RefSegments
REF_RESPONDER("segments", NSSegmentedControl)
REF_CONTROL("segments")
REF_LIFECYCLE("segments")
@end

@interface RefSwitch : NSSwitch
@end

@implementation RefSwitch
REF_RESPONDER("switch", NSSwitch)
REF_CONTROL("switch")
REF_LIFECYCLE("switch")
@end

/* The legacy classes: the three views of a scroll that AppKit asks, each
 * with the override that turns responsive scrolling off for it. */
@interface RefLegacyTable : RefTable
@end

@implementation RefLegacyTable
REF_SCROLL_WHEEL("table")
@end

@interface RefLegacyScroll : NSScrollView
@end

@implementation RefLegacyScroll
REF_SCROLL_WHEEL("scroll")
@end

@interface RefLegacyClip : NSClipView
@end

@implementation RefLegacyClip
REF_SCROLL_WHEEL("clip")
@end

/*
 * A bare view under three tracking areas that differ only in when they are
 * active: in the key window, in the active app, and always. Each entered and
 * exited line names the area that reported it. It is the one view here that
 * draws for itself, so it is also the one that says when a draw is asked for.
 */
@interface RefHover : NSView
@end

@implementation RefHover
REF_LIFECYCLE("hover")

- (instancetype)initWithFrame:(NSRect)frame {
    if ((self = [super initWithFrame:frame])) {
        NSDictionary<NSString *, NSNumber *> *areas = @{
            @"keyWindow" : @(NSTrackingActiveInKeyWindow),
            @"activeApp" : @(NSTrackingActiveInActiveApp),
            @"always" : @(NSTrackingActiveAlways),
        };
        for (NSString *name in @[ @"keyWindow", @"activeApp", @"always" ]) {
            NSTrackingAreaOptions options =
                NSTrackingMouseEnteredAndExited | NSTrackingInVisibleRect | areas[name].unsignedIntegerValue;
            [self addTrackingArea:[[NSTrackingArea alloc] initWithRect:NSZeroRect
                                                               options:options
                                                                 owner:self
                                                              userInfo:@{@"area" : name}]];
        }
    }
    return self;
}

- (void)drawRect:(NSRect)dirtyRect {
    CALL("hover", @"drawRect: rect=%.0f,%.0f,%.0fx%.0f scale=%.2f", dirtyRect.origin.x, dirtyRect.origin.y,
         dirtyRect.size.width, dirtyRect.size.height, self.window.backingScaleFactor);
    [NSColor.quaternaryLabelColor setFill];
    [[NSBezierPath bezierPathWithRoundedRect:self.bounds xRadius:6 yRadius:6] fill];
    NSDictionary *attributes = @{
        NSFontAttributeName : [NSFont systemFontOfSize:NSFont.smallSystemFontSize],
        NSForegroundColorAttributeName : NSColor.secondaryLabelColor,
    };
    NSString *label = @"hover";
    NSSize size = [label sizeWithAttributes:attributes];
    [label drawAtPoint:NSMakePoint(NSMidX(self.bounds) - size.width / 2, NSMidY(self.bounds) - size.height / 2)
        withAttributes:attributes];
}

- (void)mouseEntered:(NSEvent *)event {
    CALL("hover", @"mouseEntered: area=%@", event.trackingArea.userInfo[@"area"]);
}

- (void)mouseExited:(NSEvent *)event {
    CALL("hover", @"mouseExited: area=%@", event.trackingArea.userInfo[@"area"]);
}

@end

@implementation RefWindow

- (void)sendEvent:(NSEvent *)event {
    /* An event the application dispatched has its line already; one handed
     * straight to the window, as the self-driven pass does, gets it here. */
    if (!((RefApplication *)NSApp).sendingEvent) {
        slak_trace(SLAK_TRACE_EVENT, self.name.UTF8String, @"%@", slak_trace_event(event));
    }
    [super sendEvent:event];
}

- (void)keyDown:(NSEvent *)event {
    CALL(self.name.UTF8String, @"keyDown: enter");
    [super keyDown:event];
    CALL(self.name.UTF8String, @"keyDown: return");
}

- (BOOL)makeFirstResponder:(NSResponder *)responder {
    NSResponder *before = self.firstResponder;
    BOOL made = [super makeFirstResponder:responder];
    CALL(self.name.UTF8String, @"makeFirstResponder: responder=%s -> %s", RefName(responder), YesNo(made));
    if (self.firstResponder != before) {
        STATE(self.name.UTF8String, @"firstResponder=%s", RefName(self.firstResponder));
    }
    return made;
}

- (void)selectNextKeyView:(id)sender {
    CALL(self.name.UTF8String, @"selectNextKeyView:");
    [super selectNextKeyView:sender];
}

- (void)selectPreviousKeyView:(id)sender {
    CALL(self.name.UTF8String, @"selectPreviousKeyView:");
    [super selectPreviousKeyView:sender];
}

- (void)selectKeyViewFollowingView:(NSView *)view {
    CALL(self.name.UTF8String, @"selectKeyViewFollowingView: view=%s", RefName(view));
    [super selectKeyViewFollowingView:view];
}

- (void)selectKeyViewPrecedingView:(NSView *)view {
    CALL(self.name.UTF8String, @"selectKeyViewPrecedingView: view=%s", RefName(view));
    [super selectKeyViewPrecedingView:view];
}

- (void)cancelOperation:(id)sender {
    CALL(self.name.UTF8String, @"cancelOperation: implemented=%s", YesNo([NSWindow instancesRespondToSelector:_cmd]));
    if ([NSWindow instancesRespondToSelector:_cmd]) {
        [super cancelOperation:sender];
    }
}

- (NSRect)constrainFrameRect:(NSRect)frame toScreen:(NSScreen *)screen {
    return self.staysOffScreen ? frame : [super constrainFrameRect:frame toScreen:screen];
}

@end

@implementation RefApplication {
    NSUInteger _actionDepth;
    NSUInteger _eventDepth;
    NSUInteger _moves;
}

- (BOOL)sendingAction {
    return _actionDepth > 0;
}

- (BOOL)sendingEvent {
    return _eventDepth > 0;
}

- (NSWindow *)keyWindow {
    return self.pretendKeyWindow ?: [super keyWindow];
}

- (NSWindow *)mainWindow {
    return self.pretendKeyWindow ?: [super mainWindow];
}

/* Every event the application dispatches is a line. Pointer moves come by
 * the hundred, so a run of them is one line with its count, written when the
 * next event of another type arrives. */
- (void)sendEvent:(NSEvent *)event {
    if (event.type == NSEventTypeMouseMoved) {
        _moves++;
    } else {
        if (_moves) {
            slak_trace(SLAK_TRACE_EVENT, "app", @"mouseMoved count=%lu", (unsigned long)_moves);
            _moves = 0;
        }
        slak_trace(SLAK_TRACE_EVENT, "app", @"%@", slak_trace_event(event));
    }
    _eventDepth++;
    [super sendEvent:event];
    _eventDepth--;
    [gOwner noteSegmentMark];
    [gOwner sampleLooks];
    [gOwner sampleFields];
}

/* While a press is watched, each event a tracking loop asks for is a line:
 * what it asked for, in which mode, and what it got. */
- (NSEvent *)nextEventMatchingMask:(NSEventMask)mask
                         untilDate:(NSDate *)expiration
                            inMode:(NSRunLoopMode)mode
                           dequeue:(BOOL)dequeue {
    NSEvent *event = [super nextEventMatchingMask:mask untilDate:expiration inMode:mode dequeue:dequeue];
    slak_trace_next_event(mask, expiration, mode, dequeue, event);
    if (dequeue) {
        [gOwner menuLoopTook:event];
    }
    [gOwner sampleLooks];
    return event;
}

/* A loop that throws queued events away says so: which, and up to what. */
- (void)discardEventsMatchingMask:(NSEventMask)mask beforeEvent:(NSEvent *)lastEvent {
    slak_trace_discard(mask, lastEvent);
    [super discardEventsMatchingMask:mask beforeEvent:lastEvent];
}

- (BOOL)sendAction:(SEL)action to:(id)target from:(id)sender {
    ACTION("app", @"sendAction:to:from: selector=%@ target=%s sender=%s", NSStringFromSelector(action), RefName(target),
           RefName(sender));
    /* A control pressed by its key, as by `performClick:`, shows its
     * pressed look while it sends. */
    [gOwner sampleLooks];
    _actionDepth++;
    BOOL sent = [super sendAction:action to:target from:sender];
    _actionDepth--;
    return sent;
}

@end

@implementation RefOwner {
    SlakTraceObserver *_observer;
    NSInteger _lastMark;
    BOOL _markWritten;
    NSDictionary<NSString *, NSNumber *> *_restLooks;
    NSMutableDictionary<NSString *, NSNumber *> *_lastLooks;
    NSTimer *_lookTimer;
    BOOL _sampling;
}

- (instancetype)init {
    if ((self = [super init])) {
        gOwner = self;
    }
    return self;
}

#pragma mark The looks

/* A signature of what `view` draws in `rect`, drawn into a bitmap at the
 * window's scale: FNV-1a over its bytes. */
static uint32_t RefLookSignature(NSView *view, NSRect rect) {
    NSBitmapImageRep *rep = [view bitmapImageRepForCachingDisplayInRect:rect];
    if (!rep) {
        return 0;
    }
    [view cacheDisplayInRect:rect toBitmapImageRep:rep];
    const unsigned char *bytes = rep.bitmapData;
    size_t count = (size_t)rep.bytesPerRow * (size_t)rep.pixelsHigh;
    uint32_t hash = 2166136261u;
    for (size_t i = 0; i < count; i++) {
        hash ^= bytes[i];
        hash *= 16777619u;
    }
    return hash;
}

/* Each control's signature now, by name. The rows are the first six. */
- (NSDictionary<NSString *, NSNumber *> *)readLooks {
    NSRect rows = NSUnionRect([_table rectOfRow:0], [_table rectOfRow:5]);
    return @{
        @"button" : @(RefLookSignature(_button, _button.bounds)),
        @"segments" : @(RefLookSignature(_segments, _segments.bounds)),
        @"switch" : @(RefLookSignature(_toggle, _toggle.bounds)),
        @"rows" : @(RefLookSignature(_table, rows)),
    };
}

/* Once the window is key in the active app, and has drawn so, rest is
 * taken. Called as the window becomes key and as the app becomes active,
 * whichever comes second finding both true. */
- (void)windowBecameKey:(nullable NSNotification *)notification {
    (void)notification;
    if (_restLooks) {
        return;
    }
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.3 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
      if (!self->_restLooks && self->_window.isKeyWindow && NSApp.isActive) {
          [self takeRestLooks];
      }
    });
}

/* What each control draws with the window key in the active app,
 * untouched. */
- (void)takeRestLooks {
    _restLooks = [self readLooks];
    _lastLooks = [_restLooks mutableCopy];
    for (NSString *name in @[ @"button", @"segments", @"switch", @"rows" ]) {
        slak_trace(SLAK_TRACE_LOOK, name.UTF8String, @"rest sig=%08x", _restLooks[name].unsignedIntValue);
    }
    /* Read on a short period in every mode, so a look a control holds
     * inside its own loop, or animates into, is read as well as the one an
     * event leaves. */
    _lookTimer = [NSTimer timerWithTimeInterval:0.02
                                        repeats:YES
                                          block:^(NSTimer *timer) {
                                            (void)timer;
                                            [self sampleLooks];
                                          }];
    [NSRunLoop.currentRunLoop addTimer:_lookTimer forMode:NSRunLoopCommonModes];
}

- (void)sampleLooks {
    if (!_looks || !_restLooks || _sampling || !_window) {
        return;
    }
    _sampling = YES;
    NSDictionary<NSString *, NSNumber *> *now = [self readLooks];
    for (NSString *name in @[ @"button", @"segments", @"switch", @"rows" ]) {
        uint32_t sig = now[name].unsignedIntValue;
        if (_lastLooks[name].unsignedIntValue == sig) {
            continue;
        }
        _lastLooks[name] = now[name];
        BOOL rest = _restLooks[name].unsignedIntValue == sig;
        slak_trace(SLAK_TRACE_LOOK, name.UTF8String, @"%s sig=%08x", rest ? "rest" : "changed", sig);
    }
    _sampling = NO;
}

#pragma mark The table's rows

NSString *RefRowTitle(NSInteger row) {
    if (row == 4 && getenv("SLIM_READING_ACCENTED")) {
        return @"é row 4";
    }
    return [NSString stringWithFormat:@"%c row %ld", (char)('a' + row % 26), (long)row];
}

NSInteger RefRowCount(void) {
    return kRowCount;
}

/* A row's title: the model's when the table is changed by a reading, else
 * the one its index gives. */
- (NSString *)titleForRow:(NSInteger)row {
    return RefChangesOn() ? [self changesTitleForRow:row] : RefRowTitle(row);
}

- (NSInteger)numberOfRowsInTableView:(NSTableView *)tableView {
    if (!RefChangesOn()) {
        return kRowCount;
    }
    NSInteger count = [self changesRowCount];
    DELEGATE("table", @"numberOfRowsInTableView: -> %ld", (long)count);
    return count;
}

- (NSView *)tableView:(NSTableView *)tableView viewForTableColumn:(NSTableColumn *)column row:(NSInteger)row {
    NSTextField *field = [tableView makeViewWithIdentifier:@"cell" owner:self];
    if (!field) {
        field = [NSTextField labelWithString:@""];
        field.identifier = @"cell";
    }
    field.stringValue = [self titleForRow:row];
    if (RefTipsOn()) {
        field.toolTip = RefTipForRow(row);
    }
    if (RefChangesOn()) {
        DELEGATE("table", @"tableView:viewForTableColumn:row: row=%ld title='%@'", (long)row, field.stringValue);
    }
    return field;
}

#pragma mark The table's delegate

- (BOOL)selectionShouldChangeInTableView:(NSTableView *)tableView {
    DELEGATE("table", @"selectionShouldChangeInTableView: -> YES");
    return YES;
}

- (BOOL)tableView:(NSTableView *)tableView shouldSelectRow:(NSInteger)row {
    DELEGATE("table", @"tableView:shouldSelectRow: row=%ld -> YES", (long)row);
    return YES;
}

- (void)tableViewSelectionIsChanging:(NSNotification *)notification {
    DELEGATE("table", @"tableViewSelectionIsChanging: selection=%@", RefSelection(_table));
}

- (void)tableViewSelectionDidChange:(NSNotification *)notification {
    DELEGATE("table", @"tableViewSelectionDidChange: selection=%@", RefSelection(_table));
    STATE("table", @"selection=%@", RefSelection(_table));
}

- (BOOL)tableView:(NSTableView *)tableView
    shouldTypeSelectForEvent:(NSEvent *)event
     withCurrentSearchString:(NSString *)searchString {
    const char *refused = getenv("SLIM_READING_REFUSE");
    BOOL refuse = refused && [event.charactersIgnoringModifiers isEqualToString:@(refused)];
    DELEGATE("table", @"tableView:shouldTypeSelectForEvent:withCurrentSearchString: search='%@' key='%@' -> %s",
             searchString ?: @"", event.characters ?: @"", refuse ? "NO" : "YES");
    return !refuse;
}

- (NSString *)tableView:(NSTableView *)tableView typeSelectStringForTableColumn:(NSTableColumn *)column row:(NSInteger)row {
    return [self titleForRow:row];
}

#pragma mark Actions

/* How an action reached its target: through the application's
 * `sendAction:to:from:`, or by a message sent straight to the target. */
- (const char *)actionRoute {
    return ((RefApplication *)NSApp).sendingAction ? "sendAction:to:from:" : "direct";
}

- (void)tableAction:(id)sender {
    ACTION("owner", @"tableAction: sender=%s via=%s clickedRow=%ld selection=%@", RefName(sender), [self actionRoute],
           (long)_table.clickedRow, RefSelection(_table));
}

- (void)tableDoubleAction:(id)sender {
    ACTION("owner", @"tableDoubleAction: sender=%s via=%s clickedRow=%ld selection=%@", RefName(sender),
           [self actionRoute], (long)_table.clickedRow, RefSelection(_table));
}

- (void)buttonAction:(id)sender {
    ACTION("owner", @"buttonAction: sender=%s via=%s", RefName(sender), [self actionRoute]);
}

/* The segment the keyboard's mark stands on is the cell's own, with no
 * public accessor: `_keySegment`, read after each event. */
- (void)noteSegmentMark {
    if (!_segments) {
        return;
    }
    NSInteger mark = [[_segments.cell valueForKey:@"_keySegment"] integerValue];
    if (!_markWritten || mark != _lastMark) {
        _markWritten = YES;
        _lastMark = mark;
        STATE("segments", @"mark=%ld", (long)mark);
    }
}

- (void)segmentsAction:(id)sender {
    ACTION("owner", @"segmentsAction: sender=%s via=%s", RefName(sender), [self actionRoute]);
    STATE("segments", @"value=%ld", (long)_segments.selectedSegment);
}

- (void)switchAction:(id)sender {
    ACTION("owner", @"switchAction: sender=%s via=%s", RefName(sender), [self actionRoute]);
    STATE("switch", @"value=%s", _toggle.state == NSControlStateValueOn ? "on" : "off");
}

/* A second window of the same app, for the readings that ask what the first
 * does while another window of its app is key. */
- (void)newWindow:(id)sender {
    if (!_otherWindow) {
        NSRect frame = NSOffsetRect(_window.frame, _window.frame.size.width + 20, 0);
        frame.size = NSMakeSize(280, 160);
        _otherWindow = [[RefWindow alloc] initWithContentRect:frame
                                                    styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable
                                                      backing:NSBackingStoreBuffered
                                                        defer:NO];
        _otherWindow.name = @"other";
        _otherWindow.title = @"Other window";
        _otherWindow.releasedWhenClosed = NO;
        [_observer observeWindow:_otherWindow name:@"other"];
    }
    [_otherWindow makeKeyAndOrderFront:sender];
}

#pragma mark Notifications


/* The table's selection notifications are the reference's own to write. The
 * window, the scroll view, the app, the workspace and the scroller style are
 * watched by the observer slak watches through, so the two logs say the same
 * thing in the same words. */
- (void)note:(NSNotification *)notification {
    NOTE(RefName(notification.object), @"%@", notification.name);
}

- (void)startObserving {
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    [center addObserver:self selector:@selector(note:) name:NSTableViewSelectionIsChangingNotification object:_table];
    [center addObserver:self selector:@selector(note:) name:NSTableViewSelectionDidChangeNotification object:_table];
    _observer = [SlakTraceObserver new];
    [_observer observeEnvironment];
    [_observer observeWindow:_window name:@"window"];
    [_observer observeScrollView:_scroll name:@"scroll" clipName:@"clip"];
    /* The scroll events of a gesture, read before they are dispatched and
     * with no override of `scrollWheel:`, so the scroll stays responsive. */
    [_observer monitorEvents:NSEventMaskScrollWheel];
}

- (void)stopObserving {
    [NSNotificationCenter.defaultCenter removeObserver:self];
    [_observer stopAll];
    _observer = nil;
}

#pragma mark The window

- (void)buildMenu {
    NSMenu *bar = [NSMenu new];

    NSMenuItem *appItem = [bar addItemWithTitle:@"" action:nil keyEquivalent:@""];
    appItem.submenu = [NSMenu new];
    [appItem.submenu addItemWithTitle:@"Hide Reference" action:@selector(hide:) keyEquivalent:@"h"];
    [appItem.submenu addItemWithTitle:@"Hide Others" action:@selector(hideOtherApplications:) keyEquivalent:@"h"]
        .keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagOption;
    [appItem.submenu addItemWithTitle:@"Show All" action:@selector(unhideAllApplications:) keyEquivalent:@""];
    [appItem.submenu addItem:NSMenuItem.separatorItem];
    [appItem.submenu addItemWithTitle:@"Quit Reference" action:@selector(terminate:) keyEquivalent:@"q"];

    NSMenuItem *fileItem = [bar addItemWithTitle:@"File" action:nil keyEquivalent:@""];
    fileItem.submenu = [[NSMenu alloc] initWithTitle:@"File"];
    [fileItem.submenu addItemWithTitle:@"New Window" action:@selector(newWindow:) keyEquivalent:@"n"].target = self;
    [fileItem.submenu addItemWithTitle:@"Close" action:@selector(performClose:) keyEquivalent:@"w"];

    /* An Edit menu, so that Command-A reaches `selectAll:` as a menu's key
     * equivalent, validated first, and not as a key a view was handed. */
    NSMenuItem *editItem = [bar addItemWithTitle:@"Edit" action:nil keyEquivalent:@""];
    editItem.submenu = [[NSMenu alloc] initWithTitle:@"Edit"];
    [editItem.submenu addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];

    NSMenuItem *windowItem = [bar addItemWithTitle:@"Window" action:nil keyEquivalent:@""];
    windowItem.submenu = [[NSMenu alloc] initWithTitle:@"Window"];
    [windowItem.submenu addItemWithTitle:@"Minimize" action:@selector(performMiniaturize:) keyEquivalent:@"m"];
    NSApp.windowsMenu = windowItem.submenu;

    if (RefChangesOn()) {
        [self addChangesMenus:bar];
    }
    if (RefFieldsOn()) {
        [self addFieldMenus:bar edit:editItem.submenu];
    }
    if (RefMenusOn()) {
        [self addMenusMenu:bar];
    }
    if (RefTipsOn()) {
        [self addTipsMenu:bar];
    }

    NSApp.mainMenu = bar;
}

- (void)buildWindow {
    NSRect frame = NSMakeRect(200, 200, 460, 640);
    _window = [[RefWindow alloc] initWithContentRect:frame
                                           styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable |
                                                     NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable
                                             backing:NSBackingStoreBuffered
                                               defer:NO];
    _window.name = @"window";
    _window.title = self.note.length ? [NSString stringWithFormat:@"AppKit reference — %@", self.note] : @"AppKit reference";
    _window.releasedWhenClosed = NO;
    _window.delegate = self;
    _window.staysOffScreen = _script;
    _window.contentMinSize = NSMakeSize(460, 300);
    NSView *content = _window.contentView;

    /* The controls sit in a row along the top and keep their place there. */
    NSButton *button = [[RefButton alloc] initWithFrame:NSMakeRect(20, 596, 90, 28)];
    button.title = @"Save";
    button.bezelStyle = NSBezelStylePush;
    button.target = self;
    button.action = @selector(buttonAction:);
    button.autoresizingMask = NSViewMinYMargin;
    _button = button;

    NSSegmentedControl *segments = [[RefSegments alloc] initWithFrame:NSMakeRect(124, 596, 220, 28)];
    segments.segmentCount = 3;
    [segments setLabel:@"Day" forSegment:0];
    [segments setLabel:@"Week" forSegment:1];
    [segments setLabel:@"Month" forSegment:2];
    segments.trackingMode = NSSegmentSwitchTrackingSelectOne;
    /* Equal segments, so a program can aim at one by thirds. */
    segments.segmentDistribution = NSSegmentDistributionFillEqually;
    /* The middle segment, as the slak page selects it, so a reading's keys
     * start from the same place on both sides. */
    segments.selectedSegment = self.segmentsNone ? -1 : 1;
    segments.target = self;
    segments.action = @selector(segmentsAction:);
    segments.autoresizingMask = NSViewMinYMargin;
    _segments = segments;

    NSSwitch *toggle = [[RefSwitch alloc] initWithFrame:NSMakeRect(364, 598, 60, 24)];
    toggle.target = self;
    toggle.action = @selector(switchAction:);
    toggle.autoresizingMask = NSViewMinYMargin;
    _toggle = toggle;

    _hover = [[RefHover alloc] initWithFrame:NSMakeRect(20, 548, 420, 36)];
    _hover.autoresizingMask = NSViewMinYMargin | NSViewWidthSizable;

    NSRect scrollFrame = RefFieldsOn()  ? [self fieldsScrollFrame]
                         : RefMenusOn() ? [self menusScrollFrame]
                         : RefTipsOn()  ? [self tipsScrollFrame]
                                        : NSMakeRect(20, 20, 420, 516);
    _scroll = _legacyScroll ? [[RefLegacyScroll alloc] initWithFrame:scrollFrame]
                            : [[NSScrollView alloc] initWithFrame:scrollFrame];
    if (_legacyScroll) {
        _scroll.contentView = [[RefLegacyClip alloc] initWithFrame:_scroll.bounds];
    }
    _scroll.hasVerticalScroller = YES;
    _scroll.borderType = NSBezelBorder;
    _scroll.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;

    NSTableView *table = _legacyScroll ? [[RefLegacyTable alloc] initWithFrame:_scroll.bounds]
                                       : [[RefTable alloc] initWithFrame:_scroll.bounds];
    NSTableColumn *column = [[NSTableColumn alloc] initWithIdentifier:@"row"];
    column.width = 380;
    [table addTableColumn:column];
    table.headerView = nil;
    table.allowsMultipleSelection = _multi;
    table.dataSource = self;
    table.delegate = self;
    table.target = self;
    table.action = @selector(tableAction:);
    table.doubleAction = @selector(tableDoubleAction:);
    _table = table;
    _scroll.documentView = table;

    for (NSView *view in @[ _button, _segments, _toggle, _hover, _scroll ]) {
        [content addSubview:view];
    }

    /* The key-view loop is set by hand, in the order the controls are laid
     * out, and begins at the table, where a window built round a list puts
     * its keys. The hover view takes no keys and is not in it. */
    _window.autorecalculatesKeyViewLoop = NO;
    _table.nextKeyView = _button;
    _button.nextKeyView = _segments;
    _segments.nextKeyView = _toggle;
    _toggle.nextKeyView = _table;
    _window.initialFirstResponder = _table;

    if (RefFieldsOn()) {
        [self buildFields];
    }
    if (RefMenusOn()) {
        [self buildMenus];
    }
    if (RefTipsOn()) {
        [self buildTips];
    }

    if (_disabled) {
        _button.enabled = NO;
        _segments.enabled = NO;
        _toggle.enabled = NO;
        _table.enabled = NO;
    }
}

/* What the window is before anything happens to it: the answers that decide
 * how the lines after are to be read. */
- (void)traceSetup {
    STATE("window", @"firstResponder=%s", RefName(_window.firstResponder));
    STATE("scroll", @"class=%@ responsiveScrolling=%s", _scroll.className,
          YesNo([_scroll.class isCompatibleWithResponsiveScrolling]));
    STATE("clip", @"class=%@ responsiveScrolling=%s", _scroll.contentView.className,
          YesNo([_scroll.contentView.class isCompatibleWithResponsiveScrolling]));
    STATE("table", @"class=%@ responsiveScrolling=%s", _table.className,
          YesNo([_table.class isCompatibleWithResponsiveScrolling]));
    STATE("table", @"rows=%ld multipleSelection=%s typeSelect=%s selection=%@", (long)kRowCount,
          YesNo(_table.allowsMultipleSelection), YesNo(_table.allowsTypeSelect), RefSelection(_table));
    for (NSView *view in @[ _table, _button, _segments, _toggle, _hover ]) {
        STATE(RefName(view), @"acceptsFirstResponder=%s canBecomeKeyView=%s", YesNo(view.acceptsFirstResponder),
              YesNo(view.canBecomeKeyView));
    }
    STATE("segments", @"value=%ld", (long)_segments.selectedSegment);
    STATE("switch", @"value=%s", _toggle.state == NSControlStateValueOn ? "on" : "off");
}

#pragma mark The application

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    if (RefChangesOn()) {
        [self startChanges];
    }
    [self buildMenu];
    [self buildWindow];
    [self startObserving];
    [self traceSetup];
    if (_script) {
        /* Off every screen, in an app that is never made active: the pass
         * takes nothing from the person at the machine. The window cannot be
         * key there, so the app is told to answer as though it were. */
        [_window setFrameOrigin:NSMakePoint(-4000, -4000)];
        [_window orderFrontRegardless];
        ((RefApplication *)NSApp).pretendKeyWindow = _window;
        dispatch_async(dispatch_get_main_queue(), ^{
            [self runScript];
        });
        return;
    }
    [_window makeKeyAndOrderFront:nil];
    [NSApp activate];
    if (_looks) {
        /* Rest is what the controls draw with the window key in the
         * active app, which comes when the driver brings it forward, not
         * at launch: a selected segment takes the accent colour then. */
        [NSNotificationCenter.defaultCenter addObserver:self
                                               selector:@selector(windowBecameKey:)
                                                   name:NSWindowDidBecomeKeyNotification
                                                 object:_window];
        [NSNotificationCenter.defaultCenter addObserver:self
                                               selector:@selector(windowBecameKey:)
                                                   name:NSApplicationDidBecomeActiveNotification
                                                 object:NSApp];
        [self windowBecameKey:nil];
    }
    if (_partsPath) {
        /* After the window has been shown and laid out. */
        dispatch_async(dispatch_get_main_queue(), ^{
            [self writeParts];
        });
    }
}

/* The parts a driven reading aims at: the controls, each segment, the hover
 * view, the list and each row in view. */
- (void)writeParts {
    NSMutableString *lines = [NSMutableString string];
    slak_parts_add(lines, @"button", _button, _button.bounds);
    NSRect all = _segments.bounds;
    for (int i = 0; i < 3; i++) {
        NSRect third = NSMakeRect(all.origin.x + all.size.width * i / 3, all.origin.y, all.size.width / 3,
                                  all.size.height);
        slak_parts_add(lines, [NSString stringWithFormat:@"segment%d", i + 1], _segments, third);
    }
    slak_parts_add(lines, @"switch", _toggle, _toggle.bounds);
    slak_parts_add(lines, @"hover", _hover, _hover.bounds);
    slak_parts_add(lines, @"list", _scroll, _scroll.bounds);
    [self addFieldParts:lines];
    [self addMenuParts:lines];
    [self addTipParts:lines];
    /* A spot of the content view's own, in the margin right of the list,
     * where no control is. */
    slak_parts_add(lines, @"background", _window.contentView, NSMakeRect(444, 300, 8, 8));
    NSRange rows = [_table rowsInRect:_table.visibleRect];
    for (NSUInteger row = rows.location; row < NSMaxRange(rows); row++) {
        NSRect rect = NSIntersectionRect([_table rectOfRow:(NSInteger)row], _table.visibleRect);
        if (rect.size.height >= 12) {
            slak_parts_add(lines, [NSString stringWithFormat:@"row%lu", (unsigned long)row], _table, rect);
        }
    }
    slak_parts_write(lines, _partsPath.UTF8String);
}

/* The reference is its one window: closing it ends the run, whatever other
 * window is open. A closed window that nothing holds is released, and its
 * views leave it then, so the window is let go here and the observers stay
 * until that has happened: the views' departure is the log's last lines, and
 * every observer is removed before the app is asked to quit. */
- (void)windowWillClose:(NSNotification *)notification {
    if (notification.object != _window) {
        return;
    }
    /* A menu or a tooltip open over a window that closes is given time to
     * say what it does then. */
    int64_t linger = RefMenusOn() || RefTipsOn() ? (int64_t)(1.5 * NSEC_PER_SEC) : 0;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, linger), dispatch_get_main_queue(), ^{
        self->_window = nil;
        dispatch_async(dispatch_get_main_queue(), ^{
            [self stopObserving];
            [NSApp terminate:nil];
        });
    });
}

- (void)applicationWillTerminate:(NSNotification *)notification {
    [_lookTimer invalidate];
    [self stopFields];
    [self stopMenus];
    [self stopTips];
    [self stopObserving];
    slak_trace_close();
}

@end
