/*
 * SlakView.m — items in layers, drawn by the slak backend when they change.
 */
#import "SlakView.h"

#import "SlakBackend.h"
#import "SlakViewTrace.h"
#import "slak_trace.h"

#include "slak_input.h"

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

/* `SLAK_SCROLL_TRACE=<path>`: one line per scroll event, press and live
 * scroll, for reading at a trackpad what no event made in the process can
 * show. */
static FILE *scroll_trace(void) {
    static FILE *file;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
      const char *path = getenv("SLAK_SCROLL_TRACE");
      file = path && *path ? fopen(path, "w") : NULL;
      if (file) {
          setvbuf(file, NULL, _IOLBF, 0);
      }
    });
    return file;
}

static void trace(NSString *format, ...) NS_FORMAT_FUNCTION(1, 2);
static void trace(NSString *format, ...) {
    FILE *file = scroll_trace();
    if (!file) {
        return;
    }
    va_list args;
    va_start(args, format);
    NSString *line = [[NSString alloc] initWithFormat:format arguments:args];
    va_end(args);
    fprintf(file, "%.3f %s\n", CACurrentMediaTime(), line.UTF8String);
}

@implementation SlakView {
    NSMutableDictionary<NSNumber *, SlakItemState *> *_states;
    NSArray<SlakItem *> *_items;
    slim_display_list _scratch;
    NSUInteger _drawCount;
    double _drawSeconds;
    slak_glide _glide;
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
        _scale = NSScreen.mainScreen.backingScaleFactor ?: 2;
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
    slim_dl_free(&_scratch);
}

/* Not compatible: under responsive scrolling AppKit tracks a gesture and
 * its glide away from the view, so the view never sees the glide's events
 * and a click cannot stop one. Scrolled on the main thread instead, a
 * scroll still draws only the rows that come near. */
+ (BOOL)isCompatibleWithResponsiveScrolling {
    return NO;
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
    state.drawnOverlay = state.overlay;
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
    [NSNotificationCenter.defaultCenter removeObserver:self
                                                  name:NSViewBoundsDidChangeNotification
                                                object:nil];
    [NSNotificationCenter.defaultCenter removeObserver:self
                                                  name:NSViewFrameDidChangeNotification
                                                object:nil];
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
    if (scroll_trace()) {
        NSScrollView *scrollView = self.enclosingScrollView;
        for (NSNotificationName name in @[
                 NSScrollViewWillStartLiveScrollNotification,
                 NSScrollViewDidEndLiveScrollNotification
             ]) {
            [NSNotificationCenter.defaultCenter addObserverForName:name
                                                            object:scrollView
                                                             queue:nil
                                                        usingBlock:^(NSNotification *note) {
                                                          trace(@"%@", note.name);
                                                        }];
        }
    }
}

- (void)clipMoved:(NSNotification *)note {
    (void)note;
    [self updateResidency];
}

#pragma mark - The pointer

- (BOOL)acceptsFirstMouse:(NSEvent *)event {
    (void)event;
    return YES;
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

- (void)mouseDown:(NSEvent *)event {
    if (slak_glide_press(&_glide)) {
        trace(@"press stops the glide");
    } else {
        trace(@"press");
    }
    if (!_focused && self.window) {
        [self.window makeFirstResponder:self];
    }
    [self send:SlakMouseDown event:event];
}

- (void)mouseDragged:(NSEvent *)event {
    [self send:SlakMouseDragged event:event];
}

- (void)mouseUp:(NSEvent *)event {
    [self send:SlakMouseUp event:event];
}

- (void)scrollWheel:(NSEvent *)event {
    bool pass = slak_glide_scroll(&_glide, (unsigned)event.phase, (unsigned)event.momentumPhase);
    trace(@"scroll phase=%lu momentum=%lu dy=%.2f %@", (unsigned long)event.phase,
          (unsigned long)event.momentumPhase, event.scrollingDeltaY, pass ? @"pass" : @"DROP");
    if (!pass) {
        return;
    }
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

- (BOOL)canBecomeKeyView {
    return YES;
}

- (BOOL)becomeFirstResponder {
    _focused = YES;
    NSSelectionDirection direction =
        self.window ? self.window.keyViewSelectionDirection : NSDirectSelection;
    id<SlakViewInput> input = self.input;
    if ([input respondsToSelector:@selector(slakView:focusEnteredBackward:byKeyboard:)]) {
        [input slakView:self
            focusEnteredBackward:direction == NSSelectingPrevious
                      byKeyboard:direction != NSDirectSelection];
    }
    return YES;
}

- (BOOL)resignFirstResponder {
    _focused = NO;
    id<SlakViewInput> input = self.input;
    if ([input respondsToSelector:@selector(slakViewFocusLeft:)]) {
        [input slakViewFocusLeft:self];
    }
    return YES;
}

- (void)keyDown:(NSEvent *)event {
    id<SlakViewInput> input = self.input;
    NSString *chars = event.charactersIgnoringModifiers;
    unichar key = chars.length ? [chars characterAtIndex:0] : 0;
    if (key == '\t' || key == NSBackTabCharacter) {
        BOOL backward =
            key == NSBackTabCharacter || (event.modifierFlags & NSEventModifierFlagShift) != 0;
        BOOL moved = [input respondsToSelector:@selector(slakView:tabBackward:)] &&
                     [input slakView:self tabBackward:backward];
        if (!moved) {
            if (backward) {
                [self.window selectPreviousKeyView:self];
            } else {
                [self.window selectNextKeyView:self];
            }
        }
        return;
    }
    if ([input respondsToSelector:@selector(slakView:keyDown:)] &&
        [input slakView:self keyDown:event]) {
        return;
    }
    [super keyDown:event];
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
