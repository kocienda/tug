/*
 * slak_trace.m — the line writer the reference window and slak share.
 */
#import "slak_trace.h"

#import <QuartzCore/QuartzCore.h>

#include <stdio.h>
#include <string.h>

const char *const SLAK_TRACE_EVENT = "event";
const char *const SLAK_TRACE_CALL = "call";
const char *const SLAK_TRACE_DELEGATE = "delegate";
const char *const SLAK_TRACE_NOTE = "note";
const char *const SLAK_TRACE_ACTION = "action";
const char *const SLAK_TRACE_STATE = "state";
const char *const SLAK_TRACE_LOOK = "look";

static FILE *trace_file;
static CFTimeInterval trace_start;

BOOL slak_trace_open(const char *path) {
    if (trace_file || !path) {
        return NO;
    }
    FILE *file = strcmp(path, "-") == 0 ? stdout : fopen(path, "w");
    if (!file) {
        return NO;
    }
    trace_file = file;
    trace_start = CACurrentMediaTime();
    return YES;
}

BOOL slak_trace_is_open(void) {
    return trace_file != NULL;
}

void slak_trace_close(void) {
    if (!trace_file) {
        return;
    }
    if (trace_file == stdout) {
        fflush(stdout);
    } else {
        fclose(trace_file);
    }
    trace_file = NULL;
}

void slak_trace(const char *kind, const char *who, NSString *what, ...) {
    if (!trace_file) {
        return;
    }
    va_list arguments;
    va_start(arguments, what);
    NSString *text = [[NSString alloc] initWithFormat:what arguments:arguments];
    va_end(arguments);
    /* One fprintf for the line, so a line written off the main thread is
     * never interleaved with another. */
    fprintf(trace_file, "%10.1f %s %s %s\n", (CACurrentMediaTime() - trace_start) * 1000.0, kind, who,
            text.UTF8String);
    fflush(trace_file);
}

NSString *slak_trace_phase(NSEventPhase phase) {
    if (phase == NSEventPhaseNone) {
        return @"none";
    }
    NSMutableArray<NSString *> *names = [NSMutableArray array];
    if (phase & NSEventPhaseMayBegin) {
        [names addObject:@"maybegin"];
    }
    if (phase & NSEventPhaseBegan) {
        [names addObject:@"began"];
    }
    if (phase & NSEventPhaseStationary) {
        [names addObject:@"stationary"];
    }
    if (phase & NSEventPhaseChanged) {
        [names addObject:@"changed"];
    }
    if (phase & NSEventPhaseEnded) {
        [names addObject:@"ended"];
    }
    if (phase & NSEventPhaseCancelled) {
        [names addObject:@"cancelled"];
    }
    return [names componentsJoinedByString:@"|"];
}

NSString *slak_trace_modifiers(NSEventModifierFlags flags) {
    /* `#` is the Function (Globe) flag, which every arrow and function key
     * carries and which, on a letter, makes it a Globe shortcut. */
    NSString *held = [NSString stringWithFormat:@"%s%s%s%s%s", flags & NSEventModifierFlagFunction ? "#" : "",
                                                flags & NSEventModifierFlagControl ? "^" : "",
                                                flags & NSEventModifierFlagOption ? "~" : "",
                                                flags & NSEventModifierFlagShift ? "$" : "",
                                                flags & NSEventModifierFlagCommand ? "@" : ""];
    return held.length ? held : @"-";
}

static const char *mouse_event_name(NSEventType type) {
    switch (type) {
    case NSEventTypeLeftMouseDown:
        return "leftMouseDown";
    case NSEventTypeLeftMouseUp:
        return "leftMouseUp";
    case NSEventTypeLeftMouseDragged:
        return "leftMouseDragged";
    case NSEventTypeRightMouseDown:
        return "rightMouseDown";
    case NSEventTypeRightMouseUp:
        return "rightMouseUp";
    case NSEventTypeRightMouseDragged:
        return "rightMouseDragged";
    case NSEventTypeOtherMouseDown:
        return "otherMouseDown";
    case NSEventTypeOtherMouseUp:
        return "otherMouseUp";
    case NSEventTypeOtherMouseDragged:
        return "otherMouseDragged";
    case NSEventTypeMouseMoved:
        return "mouseMoved";
    default:
        return "mouse";
    }
}

NSString *slak_trace_event(NSEvent *event) {
    NSString *mods = slak_trace_modifiers(event.modifierFlags);
    switch (event.type) {
    case NSEventTypeScrollWheel:
        return [NSString stringWithFormat:@"scrollWheel phase=%@ momentum=%@ dx=%.2f dy=%.2f precise=%d inverted=%d mods=%@",
                                          slak_trace_phase(event.phase), slak_trace_phase(event.momentumPhase),
                                          event.scrollingDeltaX, event.scrollingDeltaY,
                                          event.hasPreciseScrollingDeltas, event.isDirectionInvertedFromDevice, mods];
    case NSEventTypeKeyDown:
    case NSEventTypeKeyUp: {
        NSString *characters = event.charactersIgnoringModifiers;
        unichar first = characters.length ? [characters characterAtIndex:0] : 0;
        return [NSString stringWithFormat:@"%s code=%d char=U+%04X repeat=%d mods=%@",
                                          event.type == NSEventTypeKeyDown ? "keyDown" : "keyUp", event.keyCode, first,
                                          event.isARepeat, mods];
    }
    case NSEventTypeFlagsChanged:
        return [NSString stringWithFormat:@"flagsChanged code=%d mods=%@", event.keyCode, mods];
    case NSEventTypeLeftMouseDown:
    case NSEventTypeLeftMouseUp:
    case NSEventTypeLeftMouseDragged:
    case NSEventTypeRightMouseDown:
    case NSEventTypeRightMouseUp:
    case NSEventTypeRightMouseDragged:
    case NSEventTypeOtherMouseDown:
    case NSEventTypeOtherMouseUp:
    case NSEventTypeOtherMouseDragged:
        return [NSString stringWithFormat:@"%s at=%.0f,%.0f clicks=%ld button=%ld pressure=%.2f mods=%@",
                                          mouse_event_name(event.type), event.locationInWindow.x,
                                          event.locationInWindow.y, (long)event.clickCount, (long)event.buttonNumber,
                                          event.pressure, mods];
    case NSEventTypeMouseMoved:
        return [NSString stringWithFormat:@"mouseMoved at=%.0f,%.0f mods=%@", event.locationInWindow.x,
                                          event.locationInWindow.y, mods];
    case NSEventTypeMouseEntered:
    case NSEventTypeMouseExited:
        return [NSString stringWithFormat:@"%s at=%.0f,%.0f", event.type == NSEventTypeMouseEntered ? "mouseEntered" : "mouseExited",
                                          event.locationInWindow.x, event.locationInWindow.y];
    case NSEventTypeCursorUpdate:
        return @"cursorUpdate";
    case NSEventTypePressure:
        return [NSString stringWithFormat:@"pressure stage=%ld transition=%.2f pressure=%.2f", (long)event.stage,
                                          event.stageTransition, event.pressure];
    case NSEventTypeGesture:
        return @"gesture";
    case NSEventTypeBeginGesture:
        return @"beginGesture";
    case NSEventTypeEndGesture:
        return @"endGesture";
    case NSEventTypeMagnify:
        return [NSString stringWithFormat:@"magnify phase=%@ magnification=%.3f", slak_trace_phase(event.phase),
                                          event.magnification];
    case NSEventTypeSmartMagnify:
        return @"smartMagnify";
    case NSEventTypeSwipe:
        return [NSString stringWithFormat:@"swipe dx=%.2f dy=%.2f", event.deltaX, event.deltaY];
    case NSEventTypeRotate:
        return [NSString stringWithFormat:@"rotate phase=%@ rotation=%.2f", slak_trace_phase(event.phase), event.rotation];
    case NSEventTypeAppKitDefined:
        return [NSString stringWithFormat:@"appKitDefined subtype=%d", event.subtype];
    case NSEventTypeSystemDefined:
        return [NSString stringWithFormat:@"systemDefined subtype=%d", event.subtype];
    case NSEventTypeApplicationDefined:
        return [NSString stringWithFormat:@"applicationDefined subtype=%d", event.subtype];
    default:
        return [NSString stringWithFormat:@"type=%lu", (unsigned long)event.type];
    }
}

const char *slak_trace_place(id object) {
    if (!object) {
        return "nil";
    }
    if ([object isKindOfClass:NSWindow.class]) {
        return "window";
    }
    if ([object isKindOfClass:NSClipView.class]) {
        return "clip";
    }
    if ([object isKindOfClass:NSScrollView.class]) {
        return "scroll";
    }
    if ([object isKindOfClass:NSView.class] && ((NSView *)object).window.contentView == object) {
        return "content";
    }
    return [object className].UTF8String;
}

/* One thing watched: the name its lines carry, and how many asked. */
@interface SlakTraceWatch : NSObject
@property(nonatomic, copy) NSString *name;
@property(nonatomic, copy) NSString *clipName;
/* The clip view watched for a scroll view, never messaged again: the scroll
 * view may be on its way out when the watch is let go. */
@property(nonatomic, assign) void *clip;
@property(nonatomic) NSUInteger count;
@end

@implementation SlakTraceWatch
@end

static const char *yes_no(BOOL value) {
    return value ? "YES" : "NO";
}

static const char *occlusion(BOOL visible) {
    return visible ? "visible" : "occluded";
}

static NSValue *address(id object) {
    return [NSValue valueWithPointer:(__bridge void *)object];
}

static NSValue *key_at(const void *where) {
    return [NSValue valueWithPointer:where];
}

@implementation SlakTraceObserver {
    /* Keyed by address and never by a weak reference: a view leaves a
     * window that is being deallocated, when a weak reference to it already
     * reads nil, and must still find its watch. The notifications are
     * observed for every object while anything is watched and filtered by
     * these tables, so letting a watch go is removing its key, and nothing
     * is ever handed a pointer to a window or a scroll view that may be gone. */
    NSMutableDictionary<NSValue *, SlakTraceWatch *> *_windows;
    NSMutableDictionary<NSValue *, SlakTraceWatch *> *_scrollViews;
    NSUInteger _environmentCount;
    NSUInteger _monitorCount;
    id _monitor;
    NSUInteger _moves;
}

- (instancetype)init {
    if ((self = [super init])) {
        _windows = [NSMutableDictionary dictionary];
        _scrollViews = [NSMutableDictionary dictionary];
    }
    return self;
}

- (void)dealloc {
    [self stopAll];
}

- (void)stopAll {
    [NSNotificationCenter.defaultCenter removeObserver:self];
    [NSWorkspace.sharedWorkspace.notificationCenter removeObserver:self];
    [_windows removeAllObjects];
    [_scrollViews removeAllObjects];
    _environmentCount = 0;
    _monitorCount = 0;
    if (_monitor) {
        [NSEvent removeMonitor:_monitor];
        _monitor = nil;
    }
}

#pragma mark Windows

// The windows on screen above `window` as `owner/layer`, nearest first, so a
// reading that loses key to another process says which. A name the window
// server withholds for want of the screen-recording grant is left out.
static NSString *windows_above(NSWindow *window) {
    CFArrayRef list = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenAboveWindow | kCGWindowListExcludeDesktopElements,
                                                 (CGWindowID)window.windowNumber);
    if (!list) {
        return @"unknown";
    }
    NSMutableArray<NSString *> *names = [NSMutableArray array];
    for (NSDictionary *info in (__bridge NSArray *)list) {
        NSString *owner = info[(__bridge NSString *)kCGWindowOwnerName] ?: @"?";
        NSNumber *layer = info[(__bridge NSString *)kCGWindowLayer] ?: @0;
        [names addObject:[NSString stringWithFormat:@"%@/%@", [owner stringByReplacingOccurrencesOfString:@" " withString:@"_"], layer]];
    }
    CFRelease(list);
    return names.count ? [names componentsJoinedByString:@","] : @"none";
}

static NSArray<NSNotificationName> *window_notifications(void) {
    return @[
        NSWindowDidBecomeKeyNotification, NSWindowDidResignKeyNotification, NSWindowDidBecomeMainNotification,
        NSWindowDidResignMainNotification, NSWindowDidChangeOcclusionStateNotification,
        NSWindowWillMiniaturizeNotification, NSWindowDidMiniaturizeNotification, NSWindowDidDeminiaturizeNotification,
        NSWindowWillStartLiveResizeNotification, NSWindowDidResizeNotification, NSWindowDidEndLiveResizeNotification,
        NSWindowDidChangeBackingPropertiesNotification, NSWindowDidChangeScreenNotification,
        NSWindowWillCloseNotification
    ];
}

- (void)observeWindow:(NSWindow *)window name:(NSString *)name {
    SlakTraceWatch *watch = _windows[address(window)];
    if (watch) {
        watch.count += 1;
        return;
    }
    watch = [SlakTraceWatch new];
    watch.name = name;
    watch.count = 1;
    _windows[address(window)] = watch;
    if (_windows.count == 1) {
        for (NSNotificationName notification in window_notifications()) {
            [NSNotificationCenter.defaultCenter addObserver:self
                                                   selector:@selector(windowNote:)
                                                       name:notification
                                                     object:nil];
        }
    }
    slak_trace(SLAK_TRACE_STATE, name.UTF8String, @"key=%s main=%s occlusion=%s backingScale=%.2f",
               yes_no(window.isKeyWindow), yes_no(window.isMainWindow),
               occlusion((window.occlusionState & NSWindowOcclusionStateVisible) != 0), window.backingScaleFactor);
}

- (void)stopObservingWindow:(const void *)window {
    SlakTraceWatch *watch = _windows[key_at(window)];
    if (!watch) {
        return;
    }
    watch.count -= 1;
    if (watch.count > 0) {
        return;
    }
    [_windows removeObjectForKey:key_at(window)];
    if (_windows.count == 0) {
        for (NSNotificationName notification in window_notifications()) {
            [NSNotificationCenter.defaultCenter removeObserver:self name:notification object:nil];
        }
    }
}

- (void)windowNote:(NSNotification *)notification {
    NSWindow *window = notification.object;
    const char *who = _windows[address(window)].name.UTF8String;
    if (!who) {
        return;
    }
    NSNotificationName name = notification.name;
    slak_trace(SLAK_TRACE_NOTE, who, @"%@", name);
    if ([name isEqualToString:NSWindowDidBecomeKeyNotification] || [name isEqualToString:NSWindowDidResignKeyNotification]) {
        slak_trace(SLAK_TRACE_STATE, who, @"key=%s", yes_no(window.isKeyWindow));
        if (!window.isKeyWindow) {
            NSWindow *key = NSApp.keyWindow;
            slak_trace(SLAK_TRACE_STATE, who, @"above=%@ appKey=%@", windows_above(window),
                       key ? NSStringFromClass(key.class) : @"none");
        }
    } else if ([name isEqualToString:NSWindowDidBecomeMainNotification] ||
               [name isEqualToString:NSWindowDidResignMainNotification]) {
        slak_trace(SLAK_TRACE_STATE, who, @"main=%s", yes_no(window.isMainWindow));
    } else if ([name isEqualToString:NSWindowDidChangeOcclusionStateNotification]) {
        slak_trace(SLAK_TRACE_STATE, who, @"occlusion=%s",
                   occlusion((window.occlusionState & NSWindowOcclusionStateVisible) != 0));
    } else if ([name isEqualToString:NSWindowDidMiniaturizeNotification] ||
               [name isEqualToString:NSWindowDidDeminiaturizeNotification]) {
        slak_trace(SLAK_TRACE_STATE, who, @"miniaturized=%s", yes_no(window.isMiniaturized));
    } else if ([name isEqualToString:NSWindowDidResizeNotification]) {
        NSSize size = window.contentView.bounds.size;
        slak_trace(SLAK_TRACE_STATE, who, @"contentSize=%.0fx%.0f inLiveResize=%s", size.width, size.height,
                   yes_no(window.inLiveResize));
    } else if ([name isEqualToString:NSWindowDidChangeBackingPropertiesNotification]) {
        slak_trace(SLAK_TRACE_STATE, who, @"backingScale=%.2f", window.backingScaleFactor);
    }
}

#pragma mark Scroll views

static NSArray<NSNotificationName> *scroll_notifications(void) {
    return @[
        NSScrollViewWillStartLiveScrollNotification, NSScrollViewDidLiveScrollNotification,
        NSScrollViewDidEndLiveScrollNotification, NSScrollViewWillStartLiveMagnifyNotification,
        NSScrollViewDidEndLiveMagnifyNotification
    ];
}

- (void)observeScrollView:(NSScrollView *)scrollView name:(NSString *)name clipName:(NSString *)clipName {
    SlakTraceWatch *watch = _scrollViews[address(scrollView)];
    if (watch) {
        watch.count += 1;
        return;
    }
    watch = [SlakTraceWatch new];
    watch.name = name;
    watch.clipName = clipName;
    watch.clip = (__bridge void *)scrollView.contentView;
    watch.count = 1;
    _scrollViews[address(scrollView)] = watch;
    scrollView.contentView.postsBoundsChangedNotifications = YES;
    if (_scrollViews.count == 1) {
        NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
        for (NSNotificationName notification in scroll_notifications()) {
            [center addObserver:self selector:@selector(scrollNote:) name:notification object:nil];
        }
        [center addObserver:self selector:@selector(clipNote:) name:NSViewBoundsDidChangeNotification object:nil];
    }
}

- (void)stopObservingScrollView:(const void *)scrollView {
    SlakTraceWatch *watch = _scrollViews[key_at(scrollView)];
    if (!watch) {
        return;
    }
    watch.count -= 1;
    if (watch.count > 0) {
        return;
    }
    [_scrollViews removeObjectForKey:key_at(scrollView)];
    if (_scrollViews.count == 0) {
        NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
        for (NSNotificationName notification in scroll_notifications()) {
            [center removeObserver:self name:notification object:nil];
        }
        [center removeObserver:self name:NSViewBoundsDidChangeNotification object:nil];
    }
}

- (NSUInteger)watchCount {
    return _windows.count + _scrollViews.count;
}

- (void)scrollNote:(NSNotification *)notification {
    const char *who = _scrollViews[address(notification.object)].name.UTF8String;
    if (who) {
        slak_trace(SLAK_TRACE_NOTE, who, @"%@", notification.name);
    }
}

- (void)clipNote:(NSNotification *)notification {
    NSClipView *clip = notification.object;
    if (![clip isKindOfClass:NSClipView.class]) {
        return;
    }
    SlakTraceWatch *watch = _scrollViews[address(clip.superview)];
    if (watch.clip != (__bridge void *)clip) {
        return;
    }
    const char *who = watch.clipName.UTF8String;
    if (who) {
        slak_trace(SLAK_TRACE_NOTE, who, @"%@ x=%.1f y=%.1f", notification.name, clip.bounds.origin.x,
                   clip.bounds.origin.y);
    }
}

#pragma mark The app, the workspace and the scroller style

static NSArray<NSNotificationName> *app_notifications(void) {
    return @[
        NSApplicationWillBecomeActiveNotification, NSApplicationDidBecomeActiveNotification,
        NSApplicationWillResignActiveNotification, NSApplicationDidResignActiveNotification,
        NSApplicationWillHideNotification, NSApplicationDidHideNotification, NSApplicationWillUnhideNotification,
        NSApplicationDidUnhideNotification, NSApplicationDidChangeOcclusionStateNotification,
        NSApplicationDidChangeScreenParametersNotification
    ];
}

- (void)traceDisplayOptions {
    NSWorkspace *workspace = NSWorkspace.sharedWorkspace;
    slak_trace(SLAK_TRACE_STATE, "workspace",
               @"reduceMotion=%s reduceTransparency=%s increaseContrast=%s differentiateWithoutColor=%s",
               yes_no(workspace.accessibilityDisplayShouldReduceMotion),
               yes_no(workspace.accessibilityDisplayShouldReduceTransparency),
               yes_no(workspace.accessibilityDisplayShouldIncreaseContrast),
               yes_no(workspace.accessibilityDisplayShouldDifferentiateWithoutColor));
}

- (void)traceScrollerStyle {
    slak_trace(SLAK_TRACE_STATE, "app", @"preferredScrollerStyle=%s",
               NSScroller.preferredScrollerStyle == NSScrollerStyleOverlay ? "overlay" : "legacy");
}

- (void)observeEnvironment {
    _environmentCount += 1;
    if (_environmentCount > 1) {
        return;
    }
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    for (NSNotificationName notification in app_notifications()) {
        [center addObserver:self selector:@selector(appNote:) name:notification object:NSApp];
    }
    [center addObserver:self
               selector:@selector(scrollerStyleNote:)
                   name:NSPreferredScrollerStyleDidChangeNotification
                 object:nil];
    [NSWorkspace.sharedWorkspace.notificationCenter addObserver:self
                                                       selector:@selector(displayOptionsNote:)
                                                           name:NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification
                                                         object:nil];
    slak_trace(SLAK_TRACE_STATE, "app", @"active=%s hidden=%s fullKeyboardAccess=%s doubleClickInterval=%.2f",
               yes_no(NSApp.isActive), yes_no(NSApp.isHidden), yes_no(NSApp.isFullKeyboardAccessEnabled),
               NSEvent.doubleClickInterval);
    [self traceScrollerStyle];
    [self traceDisplayOptions];
}

- (void)stopObservingEnvironment {
    if (_environmentCount == 0) {
        return;
    }
    _environmentCount -= 1;
    if (_environmentCount > 0) {
        return;
    }
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    for (NSNotificationName notification in app_notifications()) {
        [center removeObserver:self name:notification object:NSApp];
    }
    [center removeObserver:self name:NSPreferredScrollerStyleDidChangeNotification object:nil];
    [NSWorkspace.sharedWorkspace.notificationCenter removeObserver:self];
}

- (void)appNote:(NSNotification *)notification {
    NSNotificationName name = notification.name;
    slak_trace(SLAK_TRACE_NOTE, "app", @"%@", name);
    if ([name isEqualToString:NSApplicationDidBecomeActiveNotification] ||
        [name isEqualToString:NSApplicationDidResignActiveNotification]) {
        slak_trace(SLAK_TRACE_STATE, "app", @"active=%s", yes_no(NSApp.isActive));
    } else if ([name isEqualToString:NSApplicationDidHideNotification] ||
               [name isEqualToString:NSApplicationDidUnhideNotification]) {
        slak_trace(SLAK_TRACE_STATE, "app", @"hidden=%s", yes_no(NSApp.isHidden));
    } else if ([name isEqualToString:NSApplicationDidChangeOcclusionStateNotification]) {
        slak_trace(SLAK_TRACE_STATE, "app", @"occlusion=%s",
                   occlusion((NSApp.occlusionState & NSApplicationOcclusionStateVisible) != 0));
    }
}

- (void)displayOptionsNote:(NSNotification *)notification {
    slak_trace(SLAK_TRACE_NOTE, "workspace", @"%@", notification.name);
    [self traceDisplayOptions];
}

- (void)scrollerStyleNote:(NSNotification *)notification {
    slak_trace(SLAK_TRACE_NOTE, "app", @"%@", notification.name);
    [self traceScrollerStyle];
}

#pragma mark Events

- (void)monitorEvents:(NSEventMask)mask {
    _monitorCount += 1;
    if (_monitorCount > 1) {
        return;
    }
    __weak SlakTraceObserver *weakSelf = self;
    _monitor = [NSEvent addLocalMonitorForEventsMatchingMask:mask
                                                     handler:^NSEvent *(NSEvent *event) {
                                                         [weakSelf monitored:event];
                                                         return event;
                                                     }];
}

- (void)monitored:(NSEvent *)event {
    if (event.type == NSEventTypeMouseMoved) {
        _moves += 1;
        return;
    }
    if (_moves) {
        slak_trace(SLAK_TRACE_EVENT, "monitor", @"mouseMoved count=%lu", (unsigned long)_moves);
        _moves = 0;
    }
    slak_trace(SLAK_TRACE_EVENT, "monitor", @"%@", slak_trace_event(event));
}

- (void)stopMonitoringEvents {
    if (_monitorCount == 0) {
        return;
    }
    _monitorCount -= 1;
    if (_monitorCount == 0 && _monitor) {
        [NSEvent removeMonitor:_monitor];
        _monitor = nil;
    }
}

@end

#pragma mark - The press watch

static const char *run_loop_mode_name(NSRunLoopMode mode) {
    if (!mode) {
        return "none";
    }
    if ([mode isEqualToString:NSDefaultRunLoopMode]) {
        return "default";
    }
    if ([mode isEqualToString:NSEventTrackingRunLoopMode]) {
        return "tracking";
    }
    if ([mode isEqualToString:NSModalPanelRunLoopMode]) {
        return "modal";
    }
    if ([mode isEqualToString:NSRunLoopCommonModes]) {
        return "common";
    }
    return mode.UTF8String;
}

static const char *event_type_name(NSUInteger type) {
    switch (type) {
    case NSEventTypeLeftMouseDown:
    case NSEventTypeLeftMouseUp:
    case NSEventTypeLeftMouseDragged:
    case NSEventTypeRightMouseDown:
    case NSEventTypeRightMouseUp:
    case NSEventTypeRightMouseDragged:
    case NSEventTypeOtherMouseDown:
    case NSEventTypeOtherMouseUp:
    case NSEventTypeOtherMouseDragged:
        return mouse_event_name((NSEventType)type);
    case NSEventTypeMouseMoved:
        return "mouseMoved";
    case NSEventTypeMouseEntered:
        return "mouseEntered";
    case NSEventTypeMouseExited:
        return "mouseExited";
    case NSEventTypeKeyDown:
        return "keyDown";
    case NSEventTypeKeyUp:
        return "keyUp";
    case NSEventTypeFlagsChanged:
        return "flagsChanged";
    case NSEventTypeAppKitDefined:
        return "appKitDefined";
    case NSEventTypeSystemDefined:
        return "systemDefined";
    case NSEventTypeApplicationDefined:
        return "applicationDefined";
    case NSEventTypePeriodic:
        return "periodic";
    case NSEventTypeCursorUpdate:
        return "cursorUpdate";
    case NSEventTypeScrollWheel:
        return "scrollWheel";
    case NSEventTypeTabletPoint:
        return "tabletPoint";
    case NSEventTypeTabletProximity:
        return "tabletProximity";
    case NSEventTypeGesture:
        return "gesture";
    case NSEventTypeMagnify:
        return "magnify";
    case NSEventTypeSwipe:
        return "swipe";
    case NSEventTypeRotate:
        return "rotate";
    case NSEventTypeBeginGesture:
        return "beginGesture";
    case NSEventTypeEndGesture:
        return "endGesture";
    case NSEventTypeSmartMagnify:
        return "smartMagnify";
    case NSEventTypeQuickLook:
        return "quickLook";
    case NSEventTypePressure:
        return "pressure";
    case NSEventTypeDirectTouch:
        return "directTouch";
    case NSEventTypeChangeMode:
        return "changeMode";
    default:
        return NULL;
    }
}

static NSString *mask_names(NSEventMask mask) {
    if (mask == NSEventMaskAny) {
        return @"any";
    }
    NSMutableArray<NSString *> *names = [NSMutableArray array];
    for (NSUInteger type = 0; type < 64; type++) {
        if (!(mask & ((NSEventMask)1 << type))) {
            continue;
        }
        const char *name = event_type_name(type);
        [names addObject:name ? @(name) : [NSString stringWithFormat:@"type%lu", (unsigned long)type]];
    }
    return names.count ? [names componentsJoinedByString:@"|"] : @"none";
}

/* The timers and display links of one watched press, and what they saw. */
@interface SlakTracePressWatch : NSObject
@property(nonatomic) const char *who;
- (instancetype)initWithView:(NSView *)view;
- (void)finish;
@end

@implementation SlakTracePressWatch {
    NSTimer *_defaultTimer;
    NSTimer *_commonTimer;
    CADisplayLink *_defaultLink;
    CADisplayLink *_commonLink;
    NSUInteger _defaultTicks;
    NSUInteger _commonTicks;
    NSUInteger _defaultFrames;
    NSUInteger _commonFrames;
    NSMutableOrderedSet<NSString *> *_modes;
}

- (instancetype)initWithView:(NSView *)view {
    if ((self = [super init])) {
        _modes = [NSMutableOrderedSet orderedSet];
        NSRunLoop *loop = NSRunLoop.currentRunLoop;
        _defaultTimer = [NSTimer timerWithTimeInterval:0.02 target:self selector:@selector(defaultTick:) userInfo:nil repeats:YES];
        [loop addTimer:_defaultTimer forMode:NSDefaultRunLoopMode];
        _commonTimer = [NSTimer timerWithTimeInterval:0.02 target:self selector:@selector(commonTick:) userInfo:nil repeats:YES];
        [loop addTimer:_commonTimer forMode:NSRunLoopCommonModes];
        if (view.window) {
            _defaultLink = [view displayLinkWithTarget:self selector:@selector(defaultFrame:)];
            [_defaultLink addToRunLoop:loop forMode:NSDefaultRunLoopMode];
            _commonLink = [view displayLinkWithTarget:self selector:@selector(commonFrame:)];
            [_commonLink addToRunLoop:loop forMode:NSRunLoopCommonModes];
        }
    }
    return self;
}

- (void)sawMode {
    [_modes addObject:@(run_loop_mode_name(NSRunLoop.currentRunLoop.currentMode))];
}

- (void)defaultTick:(NSTimer *)timer {
    (void)timer;
    _defaultTicks += 1;
    [self sawMode];
}

- (void)commonTick:(NSTimer *)timer {
    (void)timer;
    _commonTicks += 1;
    [self sawMode];
}

- (void)defaultFrame:(CADisplayLink *)link {
    (void)link;
    _defaultFrames += 1;
    [self sawMode];
}

- (void)commonFrame:(CADisplayLink *)link {
    (void)link;
    _commonFrames += 1;
    [self sawMode];
}

- (void)finish {
    [_defaultTimer invalidate];
    [_commonTimer invalidate];
    [_defaultLink invalidate];
    [_commonLink invalidate];
    slak_trace(SLAK_TRACE_STATE, self.who,
               @"press timer.default=%s timer.common=%s frames.default=%s frames.common=%s modes=%@",
               _defaultTicks ? "ran" : "stalled", _commonTicks ? "ran" : "stalled",
               _defaultLink ? (_defaultFrames ? "ran" : "stalled") : "none",
               _commonLink ? (_commonFrames ? "ran" : "stalled") : "none",
               _modes.count ? [_modes.array componentsJoinedByString:@","] : @"none");
}

@end

static SlakTracePressWatch *g_press;
static char g_press_who[32];

void slak_trace_press_begin(const char *who, NSView *view) {
    if (!slak_trace_is_open() || g_press) {
        return;
    }
    strlcpy(g_press_who, who, sizeof g_press_who);
    g_press = [[SlakTracePressWatch alloc] initWithView:view];
    g_press.who = g_press_who;
}

void slak_trace_press_end(void) {
    SlakTracePressWatch *press = g_press;
    g_press = nil;
    [press finish];
}

BOOL slak_trace_press_active(void) {
    return g_press != nil;
}

void slak_trace_next_event(NSEventMask mask, NSDate *until, NSRunLoopMode mode, BOOL dequeue, NSEvent *got) {
    if (!g_press) {
        return;
    }
    NSString *wait;
    if (!until) {
        wait = @"nil";
    } else if ([until isEqualToDate:NSDate.distantFuture]) {
        wait = @"distant";
    } else if ([until isEqualToDate:NSDate.distantPast]) {
        wait = @"past";
    } else {
        wait = [NSString stringWithFormat:@"%.3f", until.timeIntervalSinceNow];
    }
    const char *gotName = got ? event_type_name(got.type) : "nil";
    slak_trace(SLAK_TRACE_CALL, "app", @"nextEventMatchingMask: mask=%@ mode=%s until=%@ dequeue=%s -> %s", mask_names(mask),
               run_loop_mode_name(mode), wait, yes_no(dequeue), gotName ?: "other");
}

void slak_trace_discard(NSEventMask mask, NSEvent *before) {
    const char *beforeName = before ? event_type_name(before.type) : "nil";
    slak_trace(SLAK_TRACE_CALL, "app", @"discardEventsMatchingMask: mask=%@ before=%s", mask_names(mask),
               beforeName ?: "other");
}
