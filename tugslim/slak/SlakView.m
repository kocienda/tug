/*
 * SlakView.m — items in layers, drawn by the slak backend when they change.
 */
#import "SlakView.h"

#import "SlakBackend.h"
#import "SlakViewTrace.h"
#import "slak_trace.h"

#include <math.h>

@implementation SlakItem

- (instancetype)initWithId:(slim_id)itemId frame:(CGRect)frame build:(SlakBuildBlock)build {
    if ((self = [super init])) {
        _itemId = itemId;
        _frame = frame;
        _build = [build copy];
    }
    return self;
}

@end

/* What the view keeps for one item: its layer, the list the layer shows, and
 * the size and scale that list was drawn at. */
@interface SlakItemState : NSObject
@property(nonatomic, strong) CALayer *layer;
@property(nonatomic) slim_display_list *list;
@property(nonatomic) CGSize drawnSize;
@property(nonatomic) CGFloat drawnScale;
@property(nonatomic) BOOL drawn;
/* Whether the item is an overlay: set before each draw, and drawn at. */
@property(nonatomic) BOOL overlay;
@property(nonatomic) BOOL drawnOverlay;
@property(nonatomic) NSUInteger drawCount;
@end

@implementation SlakItemState

- (instancetype)init {
    if ((self = [super init])) {
        _list = calloc(1, sizeof(slim_display_list));
        slim_dl_init(_list);
        _layer = [CALayer layer];
        _layer.anchorPoint = CGPointZero;
    }
    return self;
}

- (void)dealloc {
    slim_dl_free(_list);
    free(_list);
}

@end

/* How long Home and End take to reach the top or the bottom: the table's
 * own, read in R8. */
static const NSTimeInterval SLAK_DOCUMENT_END_SECONDS = 0.2;

@implementation SlakView {
    NSMutableDictionary<NSNumber *, SlakItemState *> *_states;
    NSArray<SlakItem *> *_items;
    slim_display_list _scratch;
    NSUInteger _drawCount;
    /* The commands and text `interpretKeyEvents:` makes of the key being
     * handled, gathered so the key is offered whole; nil between keys. */
    NSMutableArray *_keyCommands;
    double _drawSeconds;
    /* The window whose key and occlusion reports the view follows, let go
     * when the view leaves it. Unretained: the window may be on its way out. */
    __unsafe_unretained NSWindow *_litWindow;
    /* Whether an item changed while the view was not shown, and is owed
     * the one update that draws it when the view is shown again. */
    BOOL _owed;
    /* Whether the window has reported its occlusion since the view arrived.
     * Until it has, its occlusion state reads not visible for a window
     * already on screen, so the view takes itself as visible. */
    BOOL _occlusionReported;
}

/* While `SLAK_EVENT_TRACE` is set, a view asked for is the one that writes
 * down what happens to it (`SlakViewTrace.h`). Unset, this is a test of the
 * environment and nothing more. */
+ (instancetype)allocWithZone:(NSZone *)zone {
    if (self == SlakView.class && SlakEventTraceWanted()) {
        return [SlakTracedView allocWithZone:zone];
    }
    return [super allocWithZone:zone];
}

- (instancetype)initWithFrame:(NSRect)frame {
    if ((self = [super initWithFrame:frame])) {
        _states = [NSMutableDictionary dictionary];
        _items = @[];
        slim_dl_init(&_scratch);
        _background = slim_rgba(0, 0, 0, 0);
        /* The window's scale is taken on arrival; out of a window the view
         * draws nothing, and a reader that draws it there sets its own. */
        _scale = 1;
        _reduceMotion = NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion;
        /* Layer-hosting: the view owns its layer tree, set before wantsLayer. */
        CALayer *root = [CALayer layer];
        root.geometryFlipped = YES;
        self.layer = root;
        self.wantsLayer = YES;
        /* The keyboard's marks are the surface's own items. */
        self.focusRingType = NSFocusRingTypeNone;
        /* One area that follows the visible rect for the view's life. */
        [self addTrackingArea:[[NSTrackingArea alloc]
                                  initWithRect:NSZeroRect
                                       options:NSTrackingMouseEnteredAndExited |
                                               NSTrackingMouseMoved |
                                               NSTrackingActiveInActiveApp |
                                               NSTrackingInVisibleRect
                                         owner:self
                                      userInfo:nil]];
    }
    return self;
}

- (void)dealloc {
    [self stopFollowingWindow];
    slim_dl_free(&_scratch);
}

/* A scroll moves this view's layers and draws nothing, so AppKit may scroll
 * it off the main thread's drawing path. */
+ (BOOL)isCompatibleWithResponsiveScrolling {
    return YES;
}

/* Opaque only while the ground is, so AppKit draws what is behind a view
 * whose ground lets it show. */
- (BOOL)isOpaque {
    return _background.a >= 1;
}

/* A change of size lays the parts out here, after AppKit has settled the
 * frame, and not in `setFrameSize:`. A live resize takes the same path at
 * each step. */
- (void)layout {
    [super layout];
    id<SlakViewInput> input = self.input;
    if ([input respondsToSelector:@selector(slakViewLayout:)]) {
        [input slakViewLayout:self];
    }
}

/* Each step of a live resize drew what it changed; at the end, the rows
 * that came near or went far are settled once more. */
- (void)viewDidEndLiveResize {
    [super viewDidEndLiveResize];
    [self updateResidency];
}

- (BOOL)isFlipped {
    return YES;
}

- (void)setBackground:(slim_color)background {
    _background = background;
    CGColorSpaceRef srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGFloat comps[4] = {background.r, background.g, background.b, background.a};
    CGColorRef color = CGColorCreate(srgb, comps);
    self.layer.backgroundColor = color;
    self.layer.opaque = background.a >= 1;
    CGColorRelease(color);
    CGColorSpaceRelease(srgb);
    /* An item drawn over the old ground shows it, so its bitmap goes with
     * the ground. The update draws again every item it keeps; one it does
     * not (a row too far from what is seen to draw) holds nothing rather
     * than a stale bitmap it would never drop. */
    for (SlakItemState *state in _states.allValues) {
        if (_traceName && state.drawn) {
            slak_trace(SLAK_TRACE_CALL, _traceName, @"drop id=%llu why=ground",
                       [_states allKeysForObject:state].firstObject.unsignedLongLongValue);
        }
        state.drawn = NO;
        state.layer.contents = nil;
    }
    [self update];
}

- (void)setScale:(CGFloat)scale {
    if (scale <= 0 || scale == _scale) {
        return;
    }
    _scale = scale;
    [self update];
}

- (void)viewDidChangeBackingProperties {
    [super viewDidChangeBackingProperties];
    if (self.window) {
        self.scale = self.window.backingScaleFactor;
    }
}

- (NSArray<SlakItem *> *)items {
    return _items;
}

- (void)setItems:(NSArray<SlakItem *> *)items {
    _items = [items copy];
    NSMutableSet<NSNumber *> *keep = [NSMutableSet set];
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    for (SlakItem *item in _items) {
        NSNumber *key = @(item.itemId);
        [keep addObject:key];
        SlakItemState *state = _states[key];
        if (!state) {
            state = [SlakItemState new];
            _states[key] = state;
        }
        /* Re-adding puts the layers in the items' order, bottom to top. */
        [self.layer addSublayer:state.layer];
    }
    for (NSNumber *key in _states.allKeys) {
        if (![keep containsObject:key]) {
            if (_traceName && _states[key].drawn) {
                slak_trace(SLAK_TRACE_CALL, _traceName, @"drop id=%llu why=removed", key.unsignedLongLongValue);
            }
            [_states[key].layer removeFromSuperlayer];
            [_states removeObjectForKey:key];
        }
    }
    [CATransaction commit];
    [self update];
}

- (void)update {
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    for (SlakItem *item in _items) {
        [self refresh:item];
    }
    [CATransaction commit];
}

- (void)updateItem:(slim_id)itemId {
    for (SlakItem *item in _items) {
        if (item.itemId == itemId) {
            [CATransaction begin];
            [CATransaction setDisableActions:YES];
            [self refresh:item];
            [CATransaction commit];
            return;
        }
    }
}

/* Moves the item's layer to its frame and redraws it if its list, its size
 * or the scale changed since it was last drawn. */
- (void)refresh:(SlakItem *)item {
    SlakItemState *state = _states[@(item.itemId)];
    if (!state) {
        return;
    }
    CGRect frame = item.frame;
    state.layer.frame = frame;
    /* Nothing is drawn that nobody can see: the change is owed, and the
     * return to shown draws it once. Shown is read afresh rather than taken
     * from the last report, since a view asked to draw by another's report
     * may not have heard its own yet (R21: a strip redrawn for the page's
     * light as the window miniaturized). */
    if (![self readLitFacts].shown) {
        _owed = YES;
        return;
    }
    if (_residentMargin > 0) {
        CGRect seen = [self seenRect];
        if (!CGRectIntersectsRect(frame, CGRectInset(seen, 0, -2 * _residentMargin))) {
            [self evict:state item:item.itemId];
            return;
        }
        if (!state.drawn && !CGRectIntersectsRect(frame, CGRectInset(seen, 0, -_residentMargin))) {
            return;
        }
    }
    slim_dl_reset(&_scratch);
    if (item.build && frame.size.width > 0 && frame.size.height > 0) {
        item.build(&_scratch, (float)frame.size.width, (float)frame.size.height);
    }
    BOOL same = state.drawn && CGSizeEqualToSize(state.drawnSize, frame.size) &&
                state.drawnScale == _scale && state.drawnOverlay == item.overlay &&
                slim_dl_equal(state.list, &_scratch);
    if (same) {
        return;
    }
    /* The new list becomes the one the layer shows; the old is the scratch. */
    slim_display_list shown = *state.list;
    *state.list = _scratch;
    _scratch = shown;
    state.overlay = item.overlay;
    [self draw:state size:frame.size];
    if (_traceName) {
        slak_trace(SLAK_TRACE_CALL, _traceName, @"draw id=%llu size=%.0fx%.0f scale=%.2f",
                   (unsigned long long)item.itemId, frame.size.width, frame.size.height, _scale);
    }
}

- (void)draw:(SlakItemState *)state size:(CGSize)size {
    state.drawn = YES;
    state.drawnSize = size;
    state.drawnScale = _scale;
    /* Recorded here and not in the paint, which returns early for an item
     * of no size: an overlay that never recorded it would read as changed
     * at every update and be drawn again each time. */
    state.drawnOverlay = state.overlay;
    state.drawCount += 1;
    _drawCount += 1;
    CFTimeInterval start = CACurrentMediaTime();
    [self paint:state size:size];
    _drawSeconds += CACurrentMediaTime() - start;
}

- (void)paint:(SlakItemState *)state size:(CGSize)size {
    size_t pw = (size_t)ceil(size.width * _scale), ph = (size_t)ceil(size.height * _scale);
    if (pw == 0 || ph == 0) {
        state.layer.contents = nil;
        return;
    }
    CGColorSpaceRef srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef ctx = CGBitmapContextCreate(
        NULL, pw, ph, 8, 0, srgb,
        (CGBitmapInfo)kCGImageAlphaPremultipliedFirst | kCGBitmapByteOrder32Little);
    CGColorSpaceRelease(srgb);
    if (!ctx) {
        state.layer.contents = nil;
        return;
    }
    CGContextTranslateCTM(ctx, 0, ph);
    CGContextScaleCTM(ctx, 1, -1);
    /* An overlay is drawn on a clear bitmap: filled with the ground, it
     * would hide the item it stands over. */
    BOOL opaque = _background.a >= 1 && !state.overlay;
    if (opaque) {
        CGContextSetRGBFillColor(ctx, _background.r, _background.g, _background.b, 1);
        CGContextFillRect(ctx, CGRectMake(0, 0, pw, ph));
    }
    SlakDrawList(ctx, state.list, (float)_scale);
    CGImageRef image = CGBitmapContextCreateImage(ctx);
    CGContextRelease(ctx);
    state.layer.contentsScale = _scale;
    state.layer.opaque = opaque;
    state.layer.contents = (__bridge id)image;
    CGImageRelease(image);
}

#pragma mark - Residency

- (void)setResidentMargin:(CGFloat)residentMargin {
    _residentMargin = MAX(0, residentMargin);
    [self update];
}

/* The part of the view on screen: its clip view's bounds when it scrolls,
 * else all of it. Read from the view geometry alone, so it holds with no
 * window. */
- (CGRect)seenRect {
    NSClipView *clip = self.enclosingScrollView.contentView;
    if (clip && clip.documentView == self) {
        return [self convertRect:clip.bounds fromView:clip];
    }
    return self.bounds;
}

- (void)evict:(SlakItemState *)state item:(slim_id)itemId {
    if (!state.drawn) {
        return;
    }
    if (_traceName) {
        slak_trace(SLAK_TRACE_CALL, _traceName, @"drop id=%llu why=far", (unsigned long long)itemId);
    }
    state.drawn = NO;
    state.layer.contents = nil;
}

- (void)updateResidency {
    if (_residentMargin <= 0) {
        return;
    }
    CGRect seen = [self seenRect];
    CGRect near = CGRectInset(seen, 0, -_residentMargin);
    CGRect far = CGRectInset(seen, 0, -2 * _residentMargin);
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    for (SlakItem *item in _items) {
        SlakItemState *state = _states[@(item.itemId)];
        if (state.drawn && !CGRectIntersectsRect(item.frame, far)) {
            [self evict:state item:item.itemId];
        } else if (!state.drawn && CGRectIntersectsRect(item.frame, near)) {
            [self refresh:item];
        }
    }
    [CATransaction commit];
}

- (NSUInteger)residentCount {
    NSUInteger n = 0;
    for (SlakItemState *state in _states.allValues) {
        n += state.drawn && state.layer.contents ? 1 : 0;
    }
    return n;
}

- (void)viewWillMoveToSuperview:(NSView *)newSuperview {
    [super viewWillMoveToSuperview:newSuperview];
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    for (NSNotificationName name in @[
             NSViewBoundsDidChangeNotification, NSViewFrameDidChangeNotification,
             NSScrollViewWillStartLiveScrollNotification, NSScrollViewDidEndLiveScrollNotification
         ]) {
        [center removeObserver:self name:name object:nil];
    }
    if (_liveScrolling) {
        /* The scroll view's end will not reach a view that has left it. */
        _liveScrolling = NO;
        [self tellScroll:SlakScrollEnded];
    }
}

- (void)viewDidMoveToSuperview {
    [super viewDidMoveToSuperview];
    NSClipView *clip = self.enclosingScrollView.contentView;
    if (!clip) {
        return;
    }
    /* A scroll is the clip view's bounds moving; the layers move with it,
     * and the only work here is drawing what comes near and dropping what
     * goes far. */
    clip.postsBoundsChangedNotifications = YES;
    clip.postsFrameChangedNotifications = YES;
    [NSNotificationCenter.defaultCenter addObserver:self
                                           selector:@selector(clipMoved:)
                                               name:NSViewBoundsDidChangeNotification
                                             object:clip];
    [NSNotificationCenter.defaultCenter addObserver:self
                                           selector:@selector(clipMoved:)
                                               name:NSViewFrameDidChangeNotification
                                             object:clip];
    /* How scrolling starts and ends is the scroll view's to say: its
     * live-scroll notifications, never a scroll event's deltas. */
    NSScrollView *scrollView = self.enclosingScrollView;
    [NSNotificationCenter.defaultCenter addObserver:self
                                           selector:@selector(liveScrollStarted:)
                                               name:NSScrollViewWillStartLiveScrollNotification
                                             object:scrollView];
    [NSNotificationCenter.defaultCenter addObserver:self
                                           selector:@selector(liveScrollEnded:)
                                               name:NSScrollViewDidEndLiveScrollNotification
                                             object:scrollView];
}

- (void)clipMoved:(NSNotification *)note {
    (void)note;
    [self updateResidency];
    [self tellScroll:SlakScrollMoved];
}

- (void)liveScrollStarted:(NSNotification *)note {
    (void)note;
    _liveScrolling = YES;
    [self tellScroll:SlakScrollBegan];
}

- (void)liveScrollEnded:(NSNotification *)note {
    (void)note;
    _liveScrolling = NO;
    [self tellScroll:SlakScrollEnded];
}

- (void)tellScroll:(SlakScrollPhase)phase {
    id<SlakViewInput> input = self.input;
    if ([input respondsToSelector:@selector(slakView:scroll:)]) {
        [input slakView:self scroll:phase];
    }
}

#pragma mark - The pointer

- (BOOL)acceptsFirstMouse:(NSEvent *)event {
    (void)event;
    return YES;
}

/* A layer-hosting view answers YES by default, and in a window that moves
 * by its background a press on a part would drag the window. */
- (BOOL)mouseDownCanMoveWindow {
    return NO;
}

- (void)send:(SlakMousePhase)phase event:(NSEvent *)event {
    id<SlakViewInput> input = self.input;
    if ([input respondsToSelector:@selector(slakView:mouse:at:)]) {
        [input slakView:self mouse:phase at:[self convertPoint:event.locationInWindow fromView:nil]];
    }
}

- (void)mouseEntered:(NSEvent *)event {
    [self send:SlakMouseMoved event:event];
}

- (void)mouseMoved:(NSEvent *)event {
    [self send:SlakMouseMoved event:event];
}

- (void)mouseExited:(NSEvent *)event {
    [self send:SlakMouseExited event:event];
}

/* Only the left button presses. A Control-click is a left press: AppKit
 * asks `menuForEvent:` first, `NSView` answers nil, and the press goes on
 * as an ordinary one, as it does on a native control. The right and other
 * buttons are not taken, and travel the responder chain. */
- (void)mouseDown:(NSEvent *)event {
    if (!_focused && self.window) {
        [self.window makeFirstResponder:self];
    }
    _pressing = YES;
    _clickCount = event.clickCount;
    [self send:SlakMouseDown event:event];
}

- (void)mouseDragged:(NSEvent *)event {
    if (_pressing) {
        [self send:SlakMouseDragged event:event];
    }
}

- (void)mouseUp:(NSEvent *)event {
    if (!_pressing) {
        return;
    }
    _pressing = NO;
    [self send:SlakMouseUp event:event];
}

/* AppKit's own end to a press with no release (macOS 26 and later). */
- (void)mouseCancelled:(NSEvent *)event {
    (void)event;
    [self cancelPress];
}

- (void)cancelPress {
    if (!_pressing) {
        return;
    }
    _pressing = NO;
    id<SlakViewInput> input = self.input;
    if ([input respondsToSelector:@selector(slakView:mouse:at:)]) {
        [input slakView:self mouse:SlakMouseCancelled at:NSMakePoint(-1, -1)];
    }
}

- (void)viewDidHide {
    [super viewDidHide];
    [self cancelPress];
    [self reportLit];
}

- (void)viewDidUnhide {
    [super viewDidUnhide];
    [self reportLit];
}

- (void)viewWillMoveToWindow:(NSWindow *)newWindow {
    if (newWindow != self.window) {
        [self cancelPress];
        [self stopFollowingWindow];
        if (self.window) {
            [self dropBitmaps];
        }
        /* The scale is the window's, taken before arrival so the first draw
         * there is at it; `viewDidChangeBackingProperties`, which follows
         * the arrival, then finds nothing to change. */
        if (newWindow && newWindow.backingScaleFactor > 0) {
            _scale = newWindow.backingScaleFactor;
        }
    }
    [super viewWillMoveToWindow:newWindow];
}

- (void)viewDidMoveToWindow {
    [super viewDidMoveToWindow];
    [self followWindow];
    [self reportLit];
}

/* A view leaving its window holds no bitmaps, and is owed the drawing of
 * every item on arrival. Hidden or miniaturized it keeps them, since
 * dropping them would mean drawing everything at the moment it is seen. */
- (void)dropBitmaps {
    for (NSNumber *key in _states) {
        SlakItemState *state = _states[key];
        if (!state.drawn) {
            continue;
        }
        if (_traceName) {
            slak_trace(SLAK_TRACE_CALL, _traceName, @"drop id=%llu why=window", key.unsignedLongLongValue);
        }
        state.drawn = NO;
        state.layer.contents = nil;
    }
    _owed = YES;
}

/* Whether any item holds a drawn bitmap: none in a view out of its window. */
- (BOOL)holdsBitmaps {
    for (SlakItemState *state in _states.allValues) {
        if (state.drawn) {
            return YES;
        }
    }
    return NO;
}

#pragma mark - How lit the view is

/* The window's key and occlusion reports and the application's activity
 * are followed while the view is in a window, and let go when it leaves. */
- (void)followWindow {
    NSWindow *window = self.window;
    if (!window || _litWindow == window) {
        return;
    }
    _litWindow = window;
    _occlusionReported = NO;
    NSNotificationCenter *centre = NSNotificationCenter.defaultCenter;
    for (NSNotificationName name in @[
             NSWindowDidBecomeKeyNotification, NSWindowDidResignKeyNotification,
             NSWindowDidChangeOcclusionStateNotification
         ]) {
        [centre addObserver:self selector:@selector(litReported:) name:name object:window];
    }
    for (NSNotificationName name in
         @[NSApplicationDidBecomeActiveNotification, NSApplicationDidResignActiveNotification]) {
        [centre addObserver:self selector:@selector(litReported:) name:name object:NSApp];
    }
    [NSWorkspace.sharedWorkspace.notificationCenter
        addObserver:self
           selector:@selector(displayOptionsChanged:)
               name:NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification
             object:nil];
    /* The setting may have changed while the view was in no window. */
    [self reportReduceMotion];
}

- (void)stopFollowingWindow {
    if (!_litWindow) {
        return;
    }
    NSNotificationCenter *centre = NSNotificationCenter.defaultCenter;
    for (NSNotificationName name in @[
             NSWindowDidBecomeKeyNotification, NSWindowDidResignKeyNotification,
             NSWindowDidChangeOcclusionStateNotification
         ]) {
        [centre removeObserver:self name:name object:_litWindow];
    }
    for (NSNotificationName name in
         @[NSApplicationDidBecomeActiveNotification, NSApplicationDidResignActiveNotification]) {
        [centre removeObserver:self name:name object:NSApp];
    }
    [NSWorkspace.sharedWorkspace.notificationCenter
        removeObserver:self
                  name:NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification
                object:nil];
    _litWindow = nil;
}

- (void)displayOptionsChanged:(NSNotification *)note {
    (void)note;
    [self reportReduceMotion];
}

- (void)setReduceMotionOverride:(NSNumber *)reduceMotionOverride {
    _reduceMotionOverride = reduceMotionOverride;
    [self reportReduceMotion];
}

/* Reads the setting afresh and tells the input when it differs from what
 * the view held. */
- (void)reportReduceMotion {
    BOOL reduce = _reduceMotionOverride ? _reduceMotionOverride.boolValue
                                        : NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion;
    if (reduce == _reduceMotion) {
        return;
    }
    _reduceMotion = reduce;
    if (_traceName) {
        slak_trace(SLAK_TRACE_STATE, _traceName, @"reduceMotion=%s", reduce ? "yes" : "no");
    }
    id<SlakViewInput> input = self.input;
    if ([input respondsToSelector:@selector(slakView:reduceMotionChanged:)]) {
        [input slakView:self reduceMotionChanged:reduce];
    }
}

- (void)litReported:(NSNotification *)note {
    if ([note.name isEqualToString:NSWindowDidChangeOcclusionStateNotification]) {
        _occlusionReported = YES;
    }
    [self reportLit];
}

/* All four facts, read afresh: the order AppKit reports them in is not
 * fixed, so none is carried from an earlier report. */
- (slak_lit_facts)readLitFacts {
    NSWindow *window = self.window;
    BOOL visible = _windowVisibleOverride
                       ? _windowVisibleOverride.boolValue
                       : window && (!_occlusionReported ||
                                    (window.occlusionState & NSWindowOcclusionStateVisible));
    BOOL key = _windowKeyOverride ? _windowKeyOverride.boolValue : window.isKeyWindow;
    BOOL active = _appActiveOverride ? _appActiveOverride.boolValue : NSApp.isActive;
    return (slak_lit_facts){
        .shown = visible && !self.isHiddenOrHasHiddenAncestor,
        .app_active = active,
        .window_key = key,
        .first_responder = _focused,
    };
}

- (void)reportLit {
    slak_lit_facts facts = [self readLitFacts];
    if (!slak_lit_facts_equal(facts, _litFacts)) {
        _litFacts = facts;
        [self litFactsDidChange];
        id<SlakViewInput> input = self.input;
        if ([input respondsToSelector:@selector(slakView:litFactsChanged:)]) {
            [input slakView:self litFactsChanged:facts];
        }
    }
    /* Shown, with changes owed: the one update that draws them. The
     * surface's own refresh above has drawn what it touched, and the update
     * draws only what still differs. */
    if (_owed && _litFacts.shown) {
        _owed = NO;
        [self update];
    }
}

- (void)litFactsDidChange {
}

- (void)setAppActiveOverride:(NSNumber *)appActiveOverride {
    _appActiveOverride = appActiveOverride;
    [self reportLit];
}

- (void)setWindowKeyOverride:(NSNumber *)windowKeyOverride {
    _windowKeyOverride = windowKeyOverride;
    [self reportLit];
}

- (void)setWindowVisibleOverride:(NSNumber *)windowVisibleOverride {
    _windowVisibleOverride = windowVisibleOverride;
    [self reportLit];
}

- (BOOL)pointerLocation:(NSPoint *)point {
    NSWindow *window = self.window;
    NSValue *override = self.pointerLocationOverride;
    if (!window && !override) {
        return NO;
    }
    NSPoint p = override ? override.pointValue
                         : [self convertPoint:window.mouseLocationOutsideOfEventStream fromView:nil];
    if (!NSPointInRect(p, self.visibleRect)) {
        return NO;
    }
    *point = p;
    return YES;
}

- (void)scrollWheel:(NSEvent *)event {
    NSResponder *target = self.scrollTarget;
    if (target) {
        [target scrollWheel:event];
    } else {
        [super scrollWheel:event];
    }
}

#pragma mark - The keyboard

- (BOOL)acceptsFirstResponder {
    return YES;
}

- (BOOL)fullKeyboardAccess {
    if (_fullKeyboardAccessOverride) {
        return _fullKeyboardAccessOverride.boolValue;
    }
    return NSApp ? NSApp.isFullKeyboardAccessEnabled : NO;
}

/* In the window's key-view loop only while the surface has a stop Tab
 * reaches; a click can still make the view first responder. */
- (BOOL)canBecomeKeyView {
    if (self.isHiddenOrHasHiddenAncestor) {
        return NO;
    }
    id<SlakViewInput> input = self.input;
    return ![input respondsToSelector:@selector(slakViewHasKeyStop:)] ||
           [input slakViewHasKeyStop:self];
}

- (BOOL)becomeFirstResponder {
    _focused = YES;
    [self reportLit];
    NSSelectionDirection direction =
        self.window ? self.window.keyViewSelectionDirection : NSDirectSelection;
    /* A window opening reports a direction with no key pressed, so the
     * keyboard brought the view only when a key-down is what is happening. */
    BOOL byKeyboard = slak_arrived_by_keyboard(direction != NSDirectSelection,
                                               NSApp.currentEvent.type == NSEventTypeKeyDown);
    id<SlakViewInput> input = self.input;
    if ([input respondsToSelector:@selector(slakView:focusEnteredBackward:byKeyboard:)]) {
        [input slakView:self
            focusEnteredBackward:direction == NSSelectingPrevious
                      byKeyboard:byKeyboard];
    }
    return YES;
}

- (BOOL)resignFirstResponder {
    _focused = NO;
    [self reportLit];
    id<SlakViewInput> input = self.input;
    if ([input respondsToSelector:@selector(slakViewFocusLeft:)]) {
        [input slakViewFocusLeft:self];
    }
    return YES;
}

/*
 * A key goes through the key binding table, which makes named commands of
 * it, or text where it binds nothing. One key may become several commands
 * (⌥Up is `moveBackward:` then `moveToBeginningOfParagraph:`), so the key's
 * commands are gathered and offered together: when the surface takes any of
 * them the key is taken, and when it takes none each goes up the chain as
 * AppKit would have sent it. A repeat is a key like any other.
 */
- (void)keyDown:(NSEvent *)event {
    /* A native control's press lets no key reach the app until its release
     * (R22: Escape during a button's press arrived nowhere). Slak tracks a
     * press without a modal loop, so it drops the key itself. */
    if (_pressing) {
        return;
    }
    NSMutableArray *gathered = [NSMutableArray array];
    NSMutableArray *outer = _keyCommands;
    _keyCommands = gathered;
    [self interpretKeyEvents:@[event]];
    _keyCommands = outer;
    [self offer:gathered];
}

- (void)doCommandBySelector:(SEL)selector {
    NSString *name = NSStringFromSelector(selector);
    if (_keyCommands) {
        [_keyCommands addObject:name];
    } else {
        [self offer:@[name]];
    }
}

/* Text a key typed, in a box so it is not taken for a selector's name. */
- (void)insertText:(id)string {
    NSString *text = [string isKindOfClass:NSAttributedString.class]
                         ? ((NSAttributedString *)string).string
                         : (NSString *)string;
    NSArray *typed = @[ text ];
    if (_keyCommands) {
        [_keyCommands addObject:typed];
    } else {
        [self offer:@[ typed ]];
    }
}

- (void)offer:(NSArray *)entries {
    BOOL taken = NO;
    for (id entry in entries) {
        BOOL typed = [entry isKindOfClass:NSArray.class];
        slak_command command = typed ? slak_command_typed([entry[0] UTF8String])
                                     : slak_command_named([entry UTF8String]);
        BOOL took = [self perform:command];
        if (_traceName) {
            slak_trace(SLAK_TRACE_CALL, _traceName, @"command %@ -> %s",
                       typed ? [NSString stringWithFormat:@"insertText:\"%@\"", entry[0]] : entry,
                       took ? "taken" : "passed");
        }
        taken = taken || took;
    }
    if (taken) {
        return;
    }
    for (id entry in entries) {
        if ([entry isKindOfClass:NSArray.class]) {
            [super insertText:entry[0]];
        } else {
            [super doCommandBySelector:NSSelectorFromString(entry)];
        }
    }
}

- (BOOL)perform:(slak_command)command {
    id<SlakViewInput> input = self.input;
    switch (command) {
    case SLAK_COMMAND_NONE:
        return NO;
    case SLAK_COMMAND_NEXT_STOP:
    case SLAK_COMMAND_PREVIOUS_STOP: {
        BOOL backward = command == SLAK_COMMAND_PREVIOUS_STOP;
        BOOL moved = [input respondsToSelector:@selector(slakView:tabBackward:)] &&
                     [input slakView:self tabBackward:backward];
        if (!moved) {
            if (backward) {
                [self.window selectPreviousKeyView:self];
            } else {
                [self.window selectNextKeyView:self];
            }
        }
        return YES;
    }
    default:
        break;
    }
    if ([input respondsToSelector:@selector(slakView:command:)] &&
        [input slakView:self command:command]) {
        return YES;
    }
    return [self scrollFor:command];
}

/* What a scroll view's document does with the page and Home and End
 * commands no part took: the page is the scroll view's own animated
 * `pageUp:` and `pageDown:`, inside a live-scroll pair; Home and End glide
 * the clip view to the top or the bottom with no live-scroll pair, on the
 * table's curve (reading R8: an ease in and out over about 0.2 s, the shape
 * of the page's own), or jump while Reduce motion is on. Outside a scroll
 * view, nothing. */
- (BOOL)scrollFor:(slak_command)command {
    NSScrollView *scrollView = self.enclosingScrollView;
    if (!scrollView || scrollView.documentView != self) {
        return NO;
    }
    NSClipView *clip = scrollView.contentView;
    NSRect seen = clip.bounds;
    switch (command) {
    case SLAK_COMMAND_PAGE_UP:
        [scrollView pageUp:self];
        return YES;
    case SLAK_COMMAND_PAGE_DOWN:
        [scrollView pageDown:self];
        return YES;
    case SLAK_COMMAND_SCROLL_TOP:
        seen.origin.y = NSMinY(self.frame);
        break;
    case SLAK_COMMAND_SCROLL_BOTTOM:
        seen.origin.y = NSMaxY(self.frame) - seen.size.height;
        break;
    default:
        return NO;
    }
    seen = [clip constrainBoundsRect:seen];
    if (!self.window || _reduceMotion) {
        /* Nothing is seen to move, or the user asked that nothing move. */
        [clip scrollToPoint:seen.origin];
        [scrollView reflectScrolledClipView:clip];
        return YES;
    }
    [NSAnimationContext
        runAnimationGroup:^(NSAnimationContext *context) {
          context.duration = SLAK_DOCUMENT_END_SECONDS;
          context.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseInEaseOut];
          [[clip animator] setBoundsOrigin:seen.origin];
        }
        completionHandler:^{
          [scrollView reflectScrolledClipView:clip];
        }];
    return YES;
}

#pragma mark - Hit-testing

- (nullable SlakItem *)itemAtPoint:(NSPoint)point {
    for (SlakItem *item in _items.reverseObjectEnumerator) {
        if (CGRectContainsPoint(item.frame, point)) {
            return item;
        }
    }
    return nil;
}

- (slim_id)idAtPoint:(NSPoint)point {
    SlakItem *item = [self itemAtPoint:point];
    if (!item) {
        return 0;
    }
    SlakItemState *state = _states[@(item.itemId)];
    slim_point local = {(float)(point.x - item.frame.origin.x),
                        (float)(point.y - item.frame.origin.y)};
    slim_id hit = state ? slim_dl_hit(state.list, local) : 0;
    return hit ? hit : item.itemId;
}

- (nullable CALayer *)layerForItem:(slim_id)itemId {
    return _states[@(itemId)].layer;
}

- (NSUInteger)drawCountForItem:(slim_id)itemId {
    return _states[@(itemId)].drawCount;
}

- (NSUInteger)drawCount {
    return _drawCount;
}

- (double)drawSeconds {
    return _drawSeconds;
}

@end
