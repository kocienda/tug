/*
 * SlakViewTrace.m — the slak view that writes down what happens to it.
 *
 * Every method here writes its line and calls super, so the view does what
 * `SlakView` does. Watching is not free of effect all the same: this class
 * overrides methods `SlakView` leaves alone (`layout`, `setFrameSize:`,
 * `prepareContentInRect:` and others), and AppKit may treat a view that
 * overrides them differently from one that does not. A reading taken with
 * the trace on is a reading of this class.
 */
#import "SlakViewTrace.h"

#import "slak_trace.h"

#include <stdlib.h>
#include <string.h>

#define CALL(...) slak_trace(SLAK_TRACE_CALL, self.traceName, __VA_ARGS__)
#define STATE(...) slak_trace(SLAK_TRACE_STATE, self.traceName, __VA_ARGS__)

BOOL SlakEventTraceWanted(void) {
    const char *path = getenv("SLAK_EVENT_TRACE");
    if (!path || !*path) {
        return NO;
    }
    return slak_trace_is_open() || slak_trace_open(path);
}

/* One observer for the process: two views in a window watch it once. */
SlakTraceObserver *SlakTraceSharedObserver(void) {
    static SlakTraceObserver *observer;
    if (!observer) {
        observer = [SlakTraceObserver new];
    }
    return observer;
}

static const char *yes_no(BOOL value) {
    return value ? "YES" : "NO";
}

@implementation SlakTracedView {
    char *_name;
    /* What this view asked the observer to watch, to be let go when the view
     * leaves it. Addresses and never objects, so nothing can message them:
     * a view leaves a window that is being deallocated, and a scroll view
     * may be gone by the time the view is. */
    const void *_watchedWindow;
    const void *_watchedScrollView;
    slim_id _hoverId;
}

- (instancetype)initWithFrame:(NSRect)frame {
    static unsigned made;
    if ((self = [super initWithFrame:frame])) {
        made += 1;
        char name[32];
        if (made == 1) {
            strlcpy(name, "slak", sizeof name);
        } else {
            snprintf(name, sizeof name, "slak%u", made);
        }
        _name = strdup(name);
        self.traceName = _name;
    }
    return self;
}

- (void)dealloc {
    [self stopWatching];
    free(_name);
}

/* The stable id under an event's point, which is how a line names a part. */
- (unsigned long long)idUnder:(NSEvent *)event {
    return [self idAtPoint:[self convertPoint:event.locationInWindow fromView:nil]];
}

#pragma mark - What the view watches while it is in a window

- (void)startWatching {
    NSWindow *window = self.window;
    if (!window || _watchedWindow) {
        return;
    }
    SlakTraceObserver *observer = SlakTraceSharedObserver();
    _watchedWindow = (__bridge const void *)window;
    [observer observeEnvironment];
    [observer observeWindow:window name:@"window"];
    [observer monitorEvents:NSEventMaskAny];
    [self watchScrollView];
}

/* The enclosing scroll view, watched while the view is in one; a view moved
 * out of a scroll view within its window lets that scroll view go at once. */
- (void)watchScrollView {
    if (!_watchedWindow) {
        return;
    }
    NSScrollView *scrollView = self.enclosingScrollView;
    if ((__bridge const void *)scrollView == _watchedScrollView) {
        return;
    }
    SlakTraceObserver *observer = SlakTraceSharedObserver();
    if (_watchedScrollView) {
        [observer stopObservingScrollView:_watchedScrollView];
        _watchedScrollView = NULL;
    }
    if (scrollView) {
        _watchedScrollView = (__bridge const void *)scrollView;
        [observer observeScrollView:scrollView name:@"scroll" clipName:@"clip"];
    }
}

- (void)stopWatching {
    if (!_watchedWindow) {
        return;
    }
    SlakTraceObserver *observer = SlakTraceSharedObserver();
    if (_watchedScrollView) {
        [observer stopObservingScrollView:_watchedScrollView];
        _watchedScrollView = NULL;
    }
    [observer stopMonitoringEvents];
    [observer stopObservingWindow:_watchedWindow];
    [observer stopObservingEnvironment];
    _watchedWindow = NULL;
}

#pragma mark - Its life in a window

- (void)viewWillMoveToSuperview:(NSView *)superview {
    CALL(@"viewWillMoveToSuperview: superview=%s", slak_trace_place(superview));
    [super viewWillMoveToSuperview:superview];
}

- (void)viewDidMoveToSuperview {
    CALL(@"viewDidMoveToSuperview superview=%s window=%s", slak_trace_place(self.superview),
         slak_trace_place(self.window));
    [super viewDidMoveToSuperview];
}

- (void)followScrollView {
    [super followScrollView];
    [self watchScrollView];
}

- (void)viewWillMoveToWindow:(NSWindow *)window {
    CALL(@"viewWillMoveToWindow: window=%s", slak_trace_place(window));
    [self stopWatching];
    [super viewWillMoveToWindow:window];
}

- (void)viewDidMoveToWindow {
    CALL(@"viewDidMoveToWindow window=%s", slak_trace_place(self.window));
    [super viewDidMoveToWindow];
    [self startWatching];
}

- (void)viewDidChangeBackingProperties {
    CALL(@"viewDidChangeBackingProperties");
    [super viewDidChangeBackingProperties];
    STATE(@"backingScale=%.2f", self.window.backingScaleFactor);
}

- (void)setFrameSize:(NSSize)size {
    CALL(@"setFrameSize: size=%.0fx%.0f", size.width, size.height);
    [super setFrameSize:size];
}

- (void)layout {
    CALL(@"layout size=%.0fx%.0f", self.bounds.size.width, self.bounds.size.height);
    [super layout];
}

- (void)updateTrackingAreas {
    CALL(@"updateTrackingAreas");
    [super updateTrackingAreas];
}

- (void)viewWillStartLiveResize {
    CALL(@"viewWillStartLiveResize");
    [super viewWillStartLiveResize];
}

- (void)viewDidEndLiveResize {
    CALL(@"viewDidEndLiveResize");
    [super viewDidEndLiveResize];
}

- (void)viewDidHide {
    CALL(@"viewDidHide");
    [super viewDidHide];
}

- (void)viewDidUnhide {
    CALL(@"viewDidUnhide");
    [super viewDidUnhide];
}

/* Whether AppKit asks a layer-hosting document view to draw ahead of a
 * scroll, and for what rect. */
- (void)prepareContentInRect:(NSRect)rect {
    CALL(@"prepareContentInRect: rect=%.0f,%.0f,%.0fx%.0f", rect.origin.x, rect.origin.y, rect.size.width,
         rect.size.height);
    [super prepareContentInRect:rect];
}

#pragma mark - The pointer

- (BOOL)acceptsFirstMouse:(NSEvent *)event {
    BOOL accepts = [super acceptsFirstMouse:event];
    CALL(@"acceptsFirstMouse: -> %s", yes_no(accepts));
    return accepts;
}

- (void)mouseEntered:(NSEvent *)event {
    _hoverId = [self idUnder:event];
    CALL(@"mouseEntered: id=%llu", (unsigned long long)_hoverId);
    [super mouseEntered:event];
}

/* Moves come by the hundred, so one is a line only when it crosses onto
 * another part. */
- (void)mouseMoved:(NSEvent *)event {
    slim_id under = [self idUnder:event];
    if (under != _hoverId) {
        _hoverId = under;
        CALL(@"mouseMoved: id=%llu", (unsigned long long)under);
    }
    [super mouseMoved:event];
}

- (void)mouseExited:(NSEvent *)event {
    _hoverId = 0;
    CALL(@"mouseExited:");
    [super mouseExited:event];
}

- (void)mouseDown:(NSEvent *)event {
    CALL(@"mouseDown: enter id=%llu", [self idUnder:event]);
    slak_trace_press_begin(self.traceName, self);
    /* A press that throws is said, with where: AppKit's dispatch would
     * swallow it, and the reading would show only a press that did nothing
     * (R34). */
    @try {
        [super mouseDown:event];
    } @catch (NSException *exception) {
        NSArray<NSString *> *stack = exception.callStackSymbols;
        CALL(@"mouseDown: threw %@: %@ at %@", exception.name, exception.reason,
             [[stack subarrayWithRange:NSMakeRange(0, MIN(stack.count, (NSUInteger)8))] componentsJoinedByString:@" | "]);
        slak_trace_press_end();
        @throw;
    }
    slak_trace_press_end();
    CALL(@"mouseDown: return");
}

- (NSEvent *)nextPressEventMatchingMask:(NSEventMask)mask untilDate:(NSDate *)until inMode:(NSRunLoopMode)mode {
    NSEvent *event = [super nextPressEventMatchingMask:mask untilDate:until inMode:mode];
    slak_trace_next_event(mask, until, mode, YES, event);
    return event;
}

- (void)discardPressEventsMatchingMask:(NSEventMask)mask beforeEvent:(NSEvent *)event {
    slak_trace_discard(mask, event);
    [super discardPressEventsMatchingMask:mask beforeEvent:event];
}

- (void)mouseDragged:(NSEvent *)event {
    CALL(@"mouseDragged: id=%llu", [self idUnder:event]);
    [super mouseDragged:event];
}

- (void)mouseUp:(NSEvent *)event {
    CALL(@"mouseUp: id=%llu", [self idUnder:event]);
    [super mouseUp:event];
}

- (BOOL)autoscroll:(NSEvent *)event {
    BOOL scrolled = [super autoscroll:event];
    CALL(@"autoscroll: -> %s", yes_no(scrolled));
    return scrolled;
}

- (void)mouseCancelled:(NSEvent *)event {
    CALL(@"mouseCancelled:");
    [super mouseCancelled:event];
}

- (void)rightMouseDown:(NSEvent *)event {
    CALL(@"rightMouseDown: enter id=%llu", [self idUnder:event]);
    [super rightMouseDown:event];
    CALL(@"rightMouseDown: return");
}

- (void)rightMouseUp:(NSEvent *)event {
    CALL(@"rightMouseUp:");
    [super rightMouseUp:event];
}

- (void)otherMouseDown:(NSEvent *)event {
    CALL(@"otherMouseDown:");
    [super otherMouseDown:event];
}

- (NSMenu *)menuForEvent:(NSEvent *)event {
    NSMenu *menu = [super menuForEvent:event];
    CALL(@"menuForEvent: event=%@ -> %s", [slak_trace_event(event) componentsSeparatedByString:@" "][0],
         menu ? "menu" : "nil");
    return menu;
}

- (void)scrollWheel:(NSEvent *)event {
    CALL(@"scrollWheel: enter %@", slak_trace_event(event));
    [super scrollWheel:event];
    CALL(@"scrollWheel: return");
}

- (void)pressureChangeWithEvent:(NSEvent *)event {
    CALL(@"pressureChangeWithEvent: stage=%ld", (long)event.stage);
    [super pressureChangeWithEvent:event];
}

#pragma mark - The keyboard

- (BOOL)becomeFirstResponder {
    BOOL became = [super becomeFirstResponder];
    CALL(@"becomeFirstResponder -> %s direction=%lu", yes_no(became),
         (unsigned long)self.window.keyViewSelectionDirection);
    STATE(@"focused=%s", yes_no(self.focused));
    return became;
}

- (BOOL)resignFirstResponder {
    BOOL resigned = [super resignFirstResponder];
    CALL(@"resignFirstResponder -> %s", yes_no(resigned));
    STATE(@"focused=%s", yes_no(self.focused));
    return resigned;
}

/* The record the view keeps of how lit it is, and what the rule makes of
 * it, each time it changes. */
- (void)litFactsDidChange {
    slak_lit_facts f = self.litFacts;
    slak_lit lit = slak_lit_from(f);
    STATE(@"lit shown=%s active=%s key=%s responder=%s main=%s -> keyboard=%s pointer=%s emphasized=%s",
          yes_no(f.shown), yes_no(f.app_active), yes_no(f.window_key), yes_no(f.first_responder),
          yes_no(self.window.isMainWindow), yes_no(lit.keyboard), yes_no(lit.pointer),
          yes_no(lit.emphasized));
}

- (void)keyDown:(NSEvent *)event {
    CALL(@"keyDown: enter");
    [super keyDown:event];
    CALL(@"keyDown: return");
}

- (void)keyUp:(NSEvent *)event {
    CALL(@"keyUp:");
    [super keyUp:event];
}

- (BOOL)performKeyEquivalent:(NSEvent *)event {
    BOOL taken = [super performKeyEquivalent:event];
    CALL(@"performKeyEquivalent: -> %s", yes_no(taken));
    return taken;
}

- (void)doCommandBySelector:(SEL)selector {
    CALL(@"doCommandBySelector: %@ implemented=%s", NSStringFromSelector(selector),
         yes_no([SlakView instancesRespondToSelector:selector]));
    [super doCommandBySelector:selector];
}

- (void)insertText:(id)string {
    NSString *text = [string isKindOfClass:NSAttributedString.class]
                         ? ((NSAttributedString *)string).string
                         : (NSString *)string;
    CALL(@"insertText: \"%@\"", text);
    [super insertText:string];
}

@end
