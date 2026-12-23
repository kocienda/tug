/*
 * SlakView.m — items in layers, drawn by the slak backend when they change.
 */
#import "SlakView.h"

#import "SlakBackend.h"
#import "SlakContainer.h"
#import "SlakMenu.h"
#import "SlakMotion.h"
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

const NSTimeInterval SlakRowChangeSeconds = 0.2;
const NSTimeInterval SlakRowMoveSeconds = 0.4;
const NSTimeInterval SlakRowSettleSeconds = 0.25;

@implementation SlakRowMotion
@end

/* A row going out by its motion's effect, held until the motion ends. */
@interface SlakLeavingRow : NSObject
@property(nonatomic) CALayer *layer;
@property(nonatomic) SlakItem *item;
@end

@implementation SlakLeavingRow
@end

@implementation SlakView {
    NSMutableDictionary<NSNumber *, SlakItemState *> *_states;
    NSArray<SlakItem *> *_items;
    /* Each item's place in `_items`, by its id, so an item is found without
     * a walk: a list's row is updated by its key however long the list. */
    NSMutableDictionary<NSNumber *, NSNumber *> *_places;
    /* The row items the view holds a state for, by id: the rows near what is
     * seen, and no others (`slakView:rowItemsIn:`). */
    NSMutableDictionary<NSNumber *, SlakItem *> *_rowItems;
    /* Rows going out by a motion's effect, and the layers whose arrival
     * put a clip on them, both let go as the motion ends; and which motion
     * is the latest, so only its end ends them. */
    NSMutableArray<SlakLeavingRow *> *_leaving;
    NSMutableArray<CALayer *> *_clipped;
    NSUInteger _motionGeneration;
    /* The rows a motion under way holds past what is seen, which stay
     * through a layout or a scroll until it ends. */
    NSMutableSet<NSNumber *> *_held;
    slim_display_list _scratch;
    NSUInteger _drawCount;
    /* The commands and text `interpretKeyEvents:` makes of the key being
     * handled, gathered so the key is offered whole; nil between keys. */
    NSMutableArray *_keyCommands;
    /* The key `keyDown:` is interpreting, while it does. */
    NSEvent *_interpreting;
    double _drawSeconds;
    /* Whether the view follows its window's key and occlusion reports. No
     * pointer to the window is kept: a view leaves a window that is being
     * deallocated, when a weak reference to it already reads nil, so the
     * reports are let go by name and never by the window. */
    BOOL _followsWindow;
    /* Whether an item changed while the view was not shown, and is owed
     * the one update that draws it when the view is shown again. */
    BOOL _owed;
    /* The keyboard is coming back from an editor of the view's own. */
    BOOL _takingBack;
    /* A press is being handled, so the keyboard is the view's to take. */
    BOOL _takingPress;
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
        _places = [NSMutableDictionary dictionary];
        _rowItems = [NSMutableDictionary dictionary];
        _leaving = [NSMutableArray array];
        _clipped = [NSMutableArray array];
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
    /* A view that does not scroll sees its bounds, which may have grown. */
    [self placeRows:NO];
    [self tellPlaced:0];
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
    [_places removeAllObjects];
    NSMutableSet<NSNumber *> *keep = [NSMutableSet set];
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    for (NSUInteger i = 0; i < _items.count; i++) {
        _places[@(_items[i].itemId)] = @(i);
    }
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
        if (![keep containsObject:key] && !_rowItems[key]) {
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
    [self placeRows:YES];
    [self tellPlaced:0];
}

- (void)updateItem:(slim_id)itemId {
    NSNumber *place = _places[@(itemId)];
    SlakItem *item = place ? _items[place.unsignedIntegerValue] : _rowItems[@(itemId)];
    if (!item) {
        return;
    }
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    [self refresh:item];
    [CATransaction commit];
    [self tellPlaced:0];
}

/* Tells the container that items may have moved, over `duration` seconds,
 * so an editor standing over one goes with it. */
- (void)tellPlaced:(NSTimeInterval)duration {
    NSView *around = self.superview;
    if ([around isKindOfClass:SlakContainer.class]) {
        [(SlakContainer *)around placeEditorOver:duration];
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

- (NSScrollView *)documentScrollView {
    NSScrollView *scrollView = self.enclosingScrollView;
    NSView *document = scrollView.documentView;
    if (!document) {
        return nil;
    }
    BOOL held = document == self.superview && [document isKindOfClass:SlakContainer.class];
    return document == self || held ? scrollView : nil;
}

/* The part of the view on screen: its clip view's bounds when it scrolls,
 * else all of it. Read from the view geometry alone, so it holds with no
 * window. */
- (CGRect)seenRect {
    NSClipView *clip = self.documentScrollView.contentView;
    if (clip) {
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
    [self placeRows:NO];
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

- (NSArray<SlakItem *> *)rowItems {
    return _rowItems.allValues;
}

- (void)reloadRows {
    [self placeRows:YES motion:nil];
    [self tellPlaced:0];
}

- (void)reloadRowsWithMotion:(SlakRowMotion *)motion {
    [self placeRows:YES motion:motion];
    [self tellPlaced:motion.duration];
}

- (void)placeRows:(BOOL)redraw {
    [self placeRows:redraw motion:nil];
}

- (NSUInteger)leavingRowCount {
    return _leaving.count;
}

- (NSDictionary<NSNumber *, CALayer *> *)leavingRowLayers {
    NSMutableDictionary<NSNumber *, CALayer *> *layers = [NSMutableDictionary dictionary];
    for (SlakLeavingRow *row in _leaving) {
        layers[@(row.item.itemId)] = row.layer;
    }
    return layers;
}

/* The clip a sliding row is wiped through: pinned to the row's top, as
 * tall as `height`. Its height is what the motion runs. */
static CALayer *slak_row_clip(CALayer *layer, CGFloat height) {
    CALayer *clip = [CALayer layer];
    clip.backgroundColor = CGColorGetConstantColor(kCGColorBlack);
    clip.anchorPoint = CGPointZero;
    clip.position = CGPointZero;
    clip.bounds = CGRectMake(0, 0, layer.bounds.size.width, height);
    layer.mask = clip;
    return clip;
}

static BOOL slak_effect_slides_sideways(SlakRowAnimation effect) {
    return effect == SlakRowAnimationSlideLeft || effect == SlakRowAnimationSlideRight;
}

static BOOL slak_effect_wipes(SlakRowAnimation effect) {
    return effect == SlakRowAnimationSlideUp || effect == SlakRowAnimationSlideDown;
}

/* A row arrives by `motion`'s effect, at its place. */
- (void)arrive:(CALayer *)layer motion:(SlakRowMotion *)motion {
    NSTimeInterval d = motion.duration;
    SlakRowAnimation effect = motion.effect;
    CGPoint at = layer.position;
    CGFloat w = layer.bounds.size.width;
    if (effect == SlakRowAnimationFade) {
        slak_row_animate(layer, @"opacity", @0, d);
    } else if (effect == SlakRowAnimationGap) {
        /* Hidden while its room opens, then shown at once. */
        CABasicAnimation *hold = [CABasicAnimation animationWithKeyPath:@"opacity"];
        hold.fromValue = @0;
        hold.toValue = @0;
        hold.duration = d;
        [layer addAnimation:hold forKey:@"opacity"];
    } else if (slak_effect_slides_sideways(effect)) {
        CGFloat off = effect == SlakRowAnimationSlideLeft ? -w : w;
        slak_row_animate(layer, @"position", [NSValue valueWithPoint:NSMakePoint(at.x + off, at.y)], d);
    } else if (slak_effect_wipes(effect)) {
        CALayer *clip = slak_row_clip(layer, layer.bounds.size.height);
        slak_row_animate(clip, @"bounds", [NSValue valueWithRect:NSMakeRect(0, 0, w, 0)], d);
        [_clipped addObject:layer];
    }
}

/* A row leaves by `motion`'s effect from where it is shown, and is held
 * until the motion ends. NO for an effect that drops it at once. */
- (BOOL)leave:(CALayer *)layer motion:(SlakRowMotion *)motion {
    NSTimeInterval d = motion.duration;
    SlakRowAnimation effect = motion.effect;
    CGPoint at = slak_shown_position(layer);
    CGFloat w = layer.bounds.size.width;
    if (effect == SlakRowAnimationFade) {
        layer.opacity = 0;
        slak_row_animate(layer, @"opacity", @1, d);
    } else if (effect == SlakRowAnimationGap) {
        /* Gone from sight at once, and let go as the gap has closed, when
         * the table tells its view removed (R37). */
        layer.opacity = 0;
    } else if (slak_effect_slides_sideways(effect)) {
        CGFloat off = effect == SlakRowAnimationSlideLeft ? -w : w;
        layer.position = CGPointMake(at.x + off, at.y);
        slak_row_animate(layer, @"position", [NSValue valueWithPoint:NSPointFromCGPoint(at)], d);
    } else if (slak_effect_wipes(effect)) {
        CGFloat h = layer.bounds.size.height;
        CALayer *clip = slak_row_clip(layer, 0);
        slak_row_animate(clip, @"bounds", [NSValue valueWithRect:NSMakeRect(0, 0, w, h)], d);
    } else {
        return NO;
    }
    return YES;
}

- (void)finishRowMotion {
    /* Whatever was waiting to end this motion has nothing left to end. */
    _motionGeneration += 1;
    _held = nil;
    NSArray<SlakLeavingRow *> *leaving = [_leaving copy];
    [_leaving removeAllObjects];
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    for (SlakLeavingRow *row in leaving) {
        [row.layer removeFromSuperlayer];
    }
    for (CALayer *layer in _clipped) {
        layer.mask = nil;
    }
    [_clipped removeAllObjects];
    /* The motion's animations are over; none is left to be read as where
     * a layer is shown. */
    for (SlakItemState *state in _states.allValues) {
        [state.layer removeAnimationForKey:@"position"];
        [state.layer removeAnimationForKey:@"opacity"];
    }
    [CATransaction commit];
    id<SlakViewInput> input = self.input;
    if ([input respondsToSelector:@selector(slakView:droppedRowItem:)]) {
        for (SlakLeavingRow *row in leaving) {
            [input slakView:self droppedRowItem:row.item];
        }
    }
    [self placeRows:NO motion:nil];
}

/* Takes the input's row items near what is seen: a row within the margin
 * that has no state is made, one past twice the margin or no longer offered
 * is dropped, and one kept moves to its frame, drawn again when `redraw`
 * (after a change) and left as it is otherwise (after a scroll, where a
 * kept row has not moved), unless it holds no bitmap and has come near.
 * Every row this touches is one near what is seen, however long the list.
 * Under a motion each row moves as `reloadRowsWithMotion:` says. */
- (void)placeRows:(BOOL)redraw motion:(nullable SlakRowMotion *)motion {
    id<SlakViewInput> input = self.input;
    if (![input respondsToSelector:@selector(slakView:rowItemsIn:)]) {
        return;
    }
    CGRect seen = [self seenRect];
    CGRect near = CGRectInset(seen, 0, -_residentMargin);
    CGRect far = CGRectInset(seen, 0, -2 * _residentMargin);
    NSArray<SlakItem *> *offered = [input slakView:self rowItemsIn:far];
    NSMutableDictionary<NSNumber *, SlakItem *> *kept = [NSMutableDictionary dictionary];
    NSMutableArray<SlakItem *> *made = [NSMutableArray array];
    NSMutableArray<SlakItem *> *dropped = [NSMutableArray array];
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    /* A motion with no duration animates nothing and still holds the rows
     * it carries out of sight, which are let go a moment after the change
     * returns, as the table lets a pushed-out row view go (R35). */
    BOOL settles = motion && motion.duration <= 0;
    if (motion) {
        _held = [NSMutableSet set];
    }
    if (settles) {
        NSUInteger generation = ++_motionGeneration;
        __weak SlakView *weakSelf = self;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(SlakRowSettleSeconds * NSEC_PER_SEC)),
                       dispatch_get_main_queue(), ^{
                         SlakView *view = weakSelf;
                         if (view && view->_motionGeneration == generation) {
                             [view finishRowMotion];
                         }
                       });
    } else if (motion) {
        NSUInteger generation = ++_motionGeneration;
        __weak SlakView *weakSelf = self;
        [CATransaction setCompletionBlock:^{
          SlakView *view = weakSelf;
          if (view && view->_motionGeneration == generation) {
              [view finishRowMotion];
          }
        }];
    }
    for (SlakItem *item in offered) {
        NSNumber *key = @(item.itemId);
        if (_rowItems[key]) {
            kept[key] = item;
            _rowItems[key] = item;
            if (motion && !CGRectIntersectsRect(item.frame, far)) {
                [_held addObject:key];
            }
            CALayer *layer = _states[key].layer;
            CGPoint from = slak_shown_position(layer);
            if (redraw || (!_states[key].drawn && CGRectIntersectsRect(item.frame, near))) {
                [self refresh:item];
            } else {
                layer.frame = item.frame;
            }
            if (motion && !settles && !CGPointEqualToPoint(from, layer.position)) {
                /* A row that makes room or closes up moves from where it is
                 * shown to its place. */
                slak_row_animate(layer, @"position", [NSValue valueWithPoint:NSPointFromCGPoint(from)],
                                 motion.duration);
            }
            continue;
        }
        if (!CGRectIntersectsRect(item.frame, near) || CGRectIsEmpty(item.frame)) {
            continue;
        }
        SlakItemState *state = [SlakItemState new];
        _states[key] = state;
        /* Rows stand under every other item, marks included. */
        [self.layer insertSublayer:state.layer atIndex:0];
        kept[key] = item;
        [made addObject:item];
        if (_traceName) {
            slak_trace(SLAK_TRACE_CALL, _traceName, @"make id=%llu", (unsigned long long)item.itemId);
        }
        [self refresh:item];
        if ([motion.arriving containsObject:key]) {
            [self arrive:state.layer motion:motion];
        } else if (!settles && motion.arriveFrom[key]) {
            /* A row the change brings into what is seen comes with its
             * neighbours from where it stood. */
            CGRect from = motion.arriveFrom[key].rectValue;
            if (!CGPointEqualToPoint(from.origin, state.layer.position)) {
                slak_row_animate(state.layer, @"position", [NSValue valueWithPoint:NSPointFromCGPoint(from.origin)],
                                 motion.duration);
            }
        }
    }
    for (NSNumber *key in _rowItems.allKeys) {
        if (kept[key]) {
            continue;
        }
        if (!motion && !redraw && [_held containsObject:key]) {
            /* Held by the motion under way, which lets it go. */
            kept[key] = _rowItems[key];
            continue;
        }
        if (_traceName) {
            slak_trace(SLAK_TRACE_CALL, _traceName, @"drop id=%llu why=gone", key.unsignedLongLongValue);
        }
        CALayer *layer = _states[key].layer;
        [_states removeObjectForKey:key];
        if ([motion.leaving containsObject:key] && [self leave:layer motion:motion]) {
            /* Held, still drawn as it was, until the motion ends. */
            SlakLeavingRow *row = [SlakLeavingRow new];
            row.layer = layer;
            row.item = _rowItems[key];
            [_leaving addObject:row];
            continue;
        }
        [layer removeFromSuperlayer];
        [dropped addObject:_rowItems[key]];
    }
    _rowItems = kept;
    [CATransaction commit];
    if ([input respondsToSelector:@selector(slakView:droppedRowItem:)]) {
        /* Told from the top down, as the table tells them. */
        [dropped sortUsingComparator:^NSComparisonResult(SlakItem *a, SlakItem *b) {
          CGFloat ay = a.frame.origin.y, by = b.frame.origin.y;
          return ay < by ? NSOrderedAscending : ay > by ? NSOrderedDescending : NSOrderedSame;
        }];
        for (SlakItem *item in dropped) {
            [input slakView:self droppedRowItem:item];
        }
    }
    if ([input respondsToSelector:@selector(slakView:madeRowItem:)]) {
        for (SlakItem *item in made) {
            [input slakView:self madeRowItem:item];
        }
    }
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
    [self stopFollowingScrollView];
}

- (void)stopFollowingScrollView {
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
    [self followScrollView];
}

- (void)followScrollView {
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

/* Only the left button presses. A Control-click and a right press ask the
 * surface for a menu first, and one that opens a menu does nothing else. With
 * no menu a Control-click is an ordinary press, as it is on a native control
 * whose `menuForEvent:` answers nil; and a right press is a text field's or
 * travels the responder chain, as the other buttons do.
 *
 * A press on a part is followed here, in a tracking loop, as AppKit's own
 * controls follow theirs: `mouseDown:` pulls the press's events itself, in
 * the event-tracking run loop mode, and does not return until the release,
 * so the action is sent from inside it. What the loop asks for is the
 * native control's (`slak_press_tracking`), so what the loop leaves queued
 * waits for the release as it does natively: keys, the app's change of
 * active state, and anything run in the default mode, timers and display
 * links among them. What it then throws away is the native control's too
 * (`slak_press_discard`): a control's press lets no key it held reach the
 * app, and a row's lets them act after the release. A press on nothing runs
 * no loop, and a key during it acts at once. */
- (void)mouseDown:(NSEvent *)event {
    /* The loop runs inside this call, where blocks on the main queue and
     * common-mode timers still run; one that lets the view's last owner go
     * must not free it under the loop, so the view holds itself until the
     * press is over. */
    __attribute__((objc_precise_lifetime)) SlakView *hold = self;
    (void)hold;
    id<SlakViewInput> input = self.input;
    NSPoint at = [self convertPoint:event.locationInWindow fromView:nil];
    if ((event.modifierFlags & NSEventModifierFlagControl) && [self openMenuByPress:event]) {
        return;
    }
    if ([input respondsToSelector:@selector(slakView:editAt:event:)] && [input slakView:self editAt:at event:event]) {
        return;
    }
    if ([input respondsToSelector:@selector(slakView:popUpAt:event:)] && [input slakView:self popUpAt:at event:event]) {
        return;
    }
    _takingPress = YES;
    BOOL refused =
        !_focused && self.window && [self clickTakesKeyboardAt:at] && ![self.window makeFirstResponder:self];
    _takingPress = NO;
    if (refused) {
        /* What holds the keyboard would not give it up, and the click does
         * nothing, as a table selects no row then (R40-refuse). */
        return;
    }
    _pressing = YES;
    _clickCount = event.clickCount;
    [self send:SlakMouseDown event:event];
    [self trackPress];
}

- (void)rightMouseDown:(NSEvent *)event {
    if ([self openMenuByPress:event]) {
        return;
    }
    id<SlakViewInput> input = self.input;
    if ([input respondsToSelector:@selector(slakView:rightPressAt:event:)] &&
        [input slakView:self rightPressAt:[self convertPoint:event.locationInWindow fromView:nil] event:event]) {
        return;
    }
    [super rightMouseDown:event];
}

/* Opens the surface's menu for the press `event` and follows it until it is
 * gone. NO, with nothing done, when it has none there. */
- (BOOL)openMenuByPress:(NSEvent *)event {
    id<SlakViewInput> input = self.input;
    SlakMenu *menu = [input respondsToSelector:@selector(slakView:menuAt:)]
                         ? [input slakView:self menuAt:[self convertPoint:event.locationInWindow fromView:nil]]
                         : nil;
    if (!menu) {
        return NO;
    }
    [SlakMenuTracking open:menu from:self press:event anchor:NSZeroRect];
    return YES;
}

/* The keyboard's way to a context menu, and accessibility's: the application
 * sends it for the user's own key for it, whatever that is. */
- (void)showContextMenuForSelection:(id)sender {
    id<SlakViewInput> input = self.input;
    NSRect anchor = NSZeroRect;
    SlakMenu *menu = [input respondsToSelector:@selector(slakView:menuForSelection:)]
                         ? [input slakView:self menuForSelection:&anchor]
                         : nil;
    if (menu) {
        [SlakMenuTracking open:menu from:self press:nil anchor:anchor];
    } else {
        [self.nextResponder tryToPerform:_cmd with:sender];
    }
}

- (void)waitWithMenuUntil:(NSTimeInterval)uptime {
    NSRunLoop *loop = NSRunLoop.currentRunLoop;
    /* A timer keeps the mode from being empty, when the run loop would
     * return at once rather than wait. */
    NSTimer *timer = [NSTimer timerWithTimeInterval:MAX(0, uptime - NSProcessInfo.processInfo.systemUptime)
                                            repeats:NO
                                              block:^(NSTimer *fired) {
                                                (void)fired;
                                              }];
    [loop addTimer:timer forMode:NSEventTrackingRunLoopMode];
    double left;
    while ((left = uptime - NSProcessInfo.processInfo.systemUptime) > 0) {
        [loop runMode:NSEventTrackingRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:left]];
    }
    [timer invalidate];
}

- (void)menuClosed {
    id<SlakViewInput> input = self.input;
    if ([input respondsToSelector:@selector(slakViewMenuClosed:)]) {
        [input slakViewMenuClosed:self];
    }
}

static const NSRunLoopMode SlakDragCoalescingMode = @"NSDragTrackerEventCoalescingRunLoopMode";

- (slak_tracking)pressTracking {
    id<SlakViewInput> input = self.input;
    if (!_pressing || ![input respondsToSelector:@selector(slakViewPressTracking:)]) {
        return SLAK_TRACK_NONE;
    }
    return [input slakViewPressTracking:self];
}

- (NSEvent *)nextPressEventMatchingMask:(NSEventMask)mask untilDate:(NSDate *)until inMode:(NSRunLoopMode)mode {
    return [NSApp nextEventMatchingMask:mask untilDate:until inMode:mode dequeue:YES];
}

- (void)discardPressEventsMatchingMask:(NSEventMask)mask beforeEvent:(NSEvent *)event {
    [NSApp discardEventsMatchingMask:mask beforeEvent:event];
}

const NSEventMask SlakPressDiscardMask = NSEventMaskAny & ~(NSEventMaskMouseEntered | NSEventMaskMouseExited |
                                                            NSEventMaskAppKitDefined | NSEventMaskBeginGesture |
                                                            NSEventMaskEndGesture);

/* Throws away what the press's loop does as its tracking goes from `was`
 * to `now`, up to `event`. */
- (void)discardFrom:(slak_tracking)was to:(slak_tracking)now before:(NSEvent *)event {
    switch (slak_press_discard(was, now)) {
    case SLAK_DISCARD_ALL:
        [self discardPressEventsMatchingMask:SlakPressDiscardMask beforeEvent:event];
        break;
    case SLAK_DISCARD_SCROLLS:
        [self discardPressEventsMatchingMask:NSEventMaskScrollWheel beforeEvent:event];
        break;
    case SLAK_DISCARD_NOTHING:
        break;
    }
}

static NSEventMask press_mask(slak_tracking tracking) {
    switch (tracking) {
    case SLAK_TRACK_OVER:
        return NSEventMaskLeftMouseDown | NSEventMaskLeftMouseUp | NSEventMaskLeftMouseDragged |
               NSEventMaskFlagsChanged | NSEventMaskPeriodic | NSEventMaskTabletPoint;
    case SLAK_TRACK_OFF:
        return NSEventMaskLeftMouseUp | NSEventMaskRightMouseDown | NSEventMaskRightMouseUp |
               NSEventMaskLeftMouseDragged | NSEventMaskPressure;
    case SLAK_TRACK_LIST:
        return NSEventMaskLeftMouseUp | NSEventMaskLeftMouseDragged | NSEventMaskPressure;
    case SLAK_TRACK_NONE:
        return 0;
    }
    return 0;
}

/* Autoscrolls with `event` when it lies outside the part of the view on
 * screen; a table asks nothing of a pointer it can see. */
- (BOOL)autoscrollPast:(NSEvent *)event {
    NSPoint point = [self convertPoint:event.locationInWindow fromView:nil];
    if (NSPointInRect(point, [self seenRect])) {
        return NO;
    }
    return [self autoscroll:event];
}

/* A cancelled press: a native control's loop runs on to the release and
 * sends nothing, so this one takes the press's events, from `event` on, to
 * its release and drops them. */
- (void)runOutPress:(slak_tracking)tracking from:(nullable NSEvent *)event {
    while (!event || event.type != NSEventTypeLeftMouseUp) {
        event = [self nextPressEventMatchingMask:press_mask(tracking)
                                       untilDate:NSDate.distantFuture
                                          inMode:NSEventTrackingRunLoopMode];
    }
}

/* The loop. Each event is pulled with the mask the press asks for now; an
 * event the press does not use (a flags change, a right button, a second
 * left down) is taken and dropped, as the native loop takes it. A press
 * cancelled while the loop waits, or by what one of its own events set off
 * (a drag that takes the view from its window), runs on to the release,
 * throwing nothing away and sending nothing. A drag over the part is sent
 * before the queued drags are drained, since a native control drains only a
 * drag that leaves the pointer over its part (R11): one that takes it off
 * throws the queue away instead.
 * A row's press waits only until the next tick of the table's short
 * deadline, renewed each turn, and each turn (a drag, or the deadline
 * passing with the pointer still) asks the view to autoscroll with the last
 * drag when the pointer is outside what is seen, and only then, as a table
 * asks, sending that drag again when the list moved, so a press held past
 * the list's edge scrolls it and selects the row brought under the
 * pointer, as a table's does (R31). */
- (void)trackPress {
    NSEvent *pending = nil;
    NSEvent *lastDrag = NSApp.currentEvent;
    double deadline = NSDate.timeIntervalSinceReferenceDate + SLAK_LIST_TICK;
    slak_tracking held = SLAK_TRACK_NONE;
    for (;;) {
        if (!_pressing) {
            /* Cancelled by what the last event set off. */
            if (held != SLAK_TRACK_NONE) {
                [self runOutPress:held from:pending];
            }
            return;
        }
        slak_tracking tracking = [self pressTracking];
        if (tracking == SLAK_TRACK_NONE) {
            return;
        }
        held = tracking;
        NSEvent *event = pending;
        pending = nil;
        if (!event) {
            NSDate *until = NSDate.distantFuture;
            if (tracking == SLAK_TRACK_LIST) {
                double now = NSDate.timeIntervalSinceReferenceDate;
                if (now >= deadline) {
                    deadline = slak_list_next_tick(deadline, now);
                }
                until = [NSDate dateWithTimeIntervalSinceReferenceDate:deadline];
            }
            event = [self nextPressEventMatchingMask:press_mask(tracking)
                                           untilDate:until
                                              inMode:NSEventTrackingRunLoopMode];
        }
        if (!_pressing) {
            /* Cancelled while the loop waited, as by the view leaving its
             * window. */
            [self runOutPress:tracking from:event];
            return;
        }
        if (!event) {
            /* The deadline passed with the pointer still. */
            id<SlakViewInput> input = self.input;
            if ([input respondsToSelector:@selector(slakViewPressTicked:)]) {
                [input slakViewPressTicked:self];
            }
            if (lastDrag && [self autoscrollPast:lastDrag]) {
                [self send:SlakMouseDragged event:lastDrag];
            }
            continue;
        }
        if (event.type == NSEventTypeLeftMouseDragged) {
            if (tracking == SLAK_TRACK_LIST) {
                lastDrag = event;
                [self autoscrollPast:event];
            }
            [self send:SlakMouseDragged event:event];
            if (!_pressing) {
                /* The drag cancelled the press: nothing is thrown away. */
                continue;
            }
            slak_tracking now = [self pressTracking];
            [self discardFrom:tracking to:now before:event];
            if (tracking == SLAK_TRACK_OVER && now == SLAK_TRACK_OVER) {
                /* Still over its part, a native control drains the drags
                 * already queued and keeps the newest; anything else it met
                 * is the next event. */
                NSEventMask drain = press_mask(SLAK_TRACK_OVER) & ~NSEventMaskPeriodic;
                NSEvent *newest = nil;
                NSEvent *later;
                while ((later = [self nextPressEventMatchingMask:drain untilDate:nil inMode:SlakDragCoalescingMode])) {
                    if (later.type != NSEventTypeLeftMouseDragged) {
                        pending = later;
                        break;
                    }
                    newest = later;
                }
                if (newest) {
                    [self send:SlakMouseDragged event:newest];
                    [self discardFrom:SLAK_TRACK_OVER to:[self pressTracking] before:newest];
                }
            }
        } else if (event.type == NSEventTypeLeftMouseUp) {
            [self discardFrom:tracking to:SLAK_TRACK_NONE before:event];
            _pressing = NO;
            [self send:SlakMouseUp event:event];
            return;
        }
    }
}

- (void)mouseDragged:(NSEvent *)event {
    if (_pressing) {
        [self send:SlakMouseDragged event:event];
    }
}

- (void)mouseUp:(NSEvent *)event {
    if (!_pressing) {
        if (_traceName) {
            slak_trace(SLAK_TRACE_CALL, _traceName, @"mouseUp: no press held, dropped");
        }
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
    [_openMenu end:SLAK_MENU_WINDOW_CLOSES];
    [self reportLit];
}

- (void)viewDidUnhide {
    [super viewDidUnhide];
    [self reportLit];
}

- (void)viewWillMoveToWindow:(NSWindow *)newWindow {
    if (newWindow != self.window) {
        [self cancelPress];
        [_openMenu end:SLAK_MENU_WINDOW_CLOSES];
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

- (BOOL)followsWindow {
    return _followsWindow;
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
 * are followed while the view is in a window, and let go when it leaves.
 * The view observes these names for one window and the app alone, so
 * letting go of each name for every object lets go of exactly what it
 * asked for, with no pointer to a window that may be gone. */
- (void)followWindow {
    NSWindow *window = self.window;
    if (!window || _followsWindow) {
        return;
    }
    _followsWindow = YES;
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
    [centre addObserver:self selector:@selector(windowCloses:) name:NSWindowWillCloseNotification object:window];
    [NSWorkspace.sharedWorkspace.notificationCenter
        addObserver:self
           selector:@selector(displayOptionsChanged:)
               name:NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification
             object:nil];
    /* The setting may have changed while the view was in no window. */
    [self reportReduceMotion];
}

- (void)stopFollowingWindow {
    if (!_followsWindow) {
        return;
    }
    NSNotificationCenter *centre = NSNotificationCenter.defaultCenter;
    for (NSNotificationName name in @[
             NSWindowDidBecomeKeyNotification, NSWindowDidResignKeyNotification,
             NSWindowDidChangeOcclusionStateNotification, NSApplicationDidBecomeActiveNotification,
             NSApplicationDidResignActiveNotification, NSWindowWillCloseNotification
         ]) {
        [centre removeObserver:self name:name object:nil];
    }
    [NSWorkspace.sharedWorkspace.notificationCenter
        removeObserver:self
                  name:NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification
                object:nil];
    _followsWindow = NO;
    [self tellWindowGoes];
}

- (void)windowCloses:(NSNotification *)note {
    (void)note;
    [self tellWindowGoes];
}

- (void)tellWindowGoes {
    id<SlakViewInput> input = self.input;
    if ([input respondsToSelector:@selector(slakViewWindowGoes:)]) {
        [input slakViewWindowGoes:self];
    }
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

/* Whether the container's editor is over the view. */
- (BOOL)edited {
    NSView *around = self.superview;
    return [around isKindOfClass:SlakContainer.class] && ((SlakContainer *)around).editor;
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
        .first_responder = _focused || self.edited,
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

/* The window offers the keyboard to whatever a click lands on before the
 * view hears of the click, so a click that would leave it where it is says no
 * here. */
- (BOOL)acceptsFirstResponder {
    NSEvent *event = NSApp.currentEvent;
    if (!_takingPress && event.type == NSEventTypeLeftMouseDown && event.window && event.window == self.window) {
        id<SlakViewInput> input = self.input;
        if ((event.modifierFlags & NSEventModifierFlagControl) &&
            [input respondsToSelector:@selector(slakViewHasMenus:)] && [input slakViewHasMenus:self]) {
            /* It may open a menu, which moves no first responder; if it does
             * not, `mouseDown:` takes the keyboard for the click. */
            return NO;
        }
        return [self clickTakesKeyboardAt:[self convertPoint:event.locationInWindow fromView:nil]];
    }
    return YES;
}

/* A click takes the keyboard for the view, but not from a field being edited
 * unless it lands on something that wants it (R40-click). */
- (BOOL)clickTakesKeyboardAt:(NSPoint)point {
    id<SlakViewInput> input = self.input;
    if (![self.window.firstResponder isKindOfClass:SlakFieldEditor.class] ||
        ![input respondsToSelector:@selector(slakView:clickTakesKeyboardAt:)]) {
        return YES;
    }
    return [input slakView:self clickTakesKeyboardAt:point];
}

- (void)resetCursorRects {
    id<SlakViewInput> input = self.input;
    if ([input respondsToSelector:@selector(slakViewTextBoxes:)]) {
        for (NSValue *box in [input slakViewTextBoxes:self]) {
            [self addCursorRect:box.rectValue cursor:NSCursor.IBeamCursor];
        }
    }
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

- (BOOL)takeKeyboardBack {
    _takingBack = YES;
    BOOL took = [self.window makeFirstResponder:self];
    _takingBack = NO;
    return took;
}

- (BOOL)becomeFirstResponder {
    _focused = YES;
    [self reportLit];
    NSSelectionDirection direction =
        self.window ? self.window.keyViewSelectionDirection : NSDirectSelection;
    /* A window opening reports a direction with no key pressed, so the
     * keyboard brought the view only when a key-down is what is happening. */
    BOOL byKeyboard = !_takingBack &&
                      slak_arrived_by_keyboard(direction != NSDirectSelection,
                                               NSApp.currentEvent.type == NSEventTypeKeyDown);
    id<SlakViewInput> input = self.input;
    if ([input respondsToSelector:@selector(slakView:focusEnteredBackward:byKeyboard:)]) {
        [input slakView:self
            focusEnteredBackward:direction == NSSelectingPrevious
                      byKeyboard:byKeyboard];
    }
    NSEventType type = NSApp.currentEvent.type;
    BOOL clicked = type == NSEventTypeLeftMouseDown || type == NSEventTypeRightMouseDown ||
                   type == NSEventTypeOtherMouseDown;
    if (!byKeyboard && !clicked && self.window.initialFirstResponder == self &&
        [input respondsToSelector:@selector(slakViewOpenedOnIt:)]) {
        [input slakViewOpenedOnIt:self];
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
 * AppKit would have sent it. A key that made only text nobody took goes up
 * as the key itself, as a native control's `keyDown:` passes it to its
 * next responder: so a Space reaches the window, which sends
 * `performClick:` to the first responder (R8, R9-kbd). A repeat is a key
 * like any other.
 */
- (void)keyDown:(NSEvent *)event {
    /* A list reads its arrows, Home and End from the key, whatever is held,
     * as a table does in its own `keyDown:`. */
    id<SlakViewInput> input = self.input;
    NSString *chars = event.charactersIgnoringModifiers;
    if (chars.length == 1 && [input respondsToSelector:@selector(slakViewKeyboardIsOnList:)] &&
        [input slakViewKeyboardIsOnList:self]) {
        /* Escape ends a held search, taken as the table takes it (R33). */
        if ([chars characterAtIndex:0] == 0x1B && [input respondsToSelector:@selector(slakViewEndsSearch:)] &&
            [input slakViewEndsSearch:self]) {
            if (_traceName) {
                slak_trace(SLAK_TRACE_CALL, _traceName, @"list key escape -> taken, the search ended");
            }
            return;
        }
        /* Left and Right go up as the key, to the window, as a table's do. */
        if (slak_list_passes_key([chars characterAtIndex:0])) {
            if (_traceName) {
                slak_trace(SLAK_TRACE_CALL, _traceName, @"list key %@ -> passed", chars);
            }
            [super keyDown:event];
            return;
        }
        slak_command command =
            slak_list_key([chars characterAtIndex:0], (event.modifierFlags & NSEventModifierFlagOption) != 0);
        if (command != SLAK_COMMAND_NONE && [self perform:command]) {
            if (_traceName) {
                slak_trace(SLAK_TRACE_CALL, _traceName, @"list key %@ -> taken", chars);
            }
            return;
        }
    } else if (chars.length == 1) {
        /* Left and Right move a segmented control's mark whatever is held, as
         * the window sends the control `moveLeft:` and `moveRight:` for them
         * (R33); a control that takes neither lets the key go on. */
        slak_command command = slak_control_key([chars characterAtIndex:0]);
        if (command != SLAK_COMMAND_NONE && [self perform:command]) {
            if (_traceName) {
                slak_trace(SLAK_TRACE_CALL, _traceName, @"control key %@ -> taken", chars);
            }
            return;
        }
    }
    NSMutableArray *gathered = [NSMutableArray array];
    NSMutableArray *outer = _keyCommands;
    _keyCommands = gathered;
    NSEvent *outerKey = _interpreting;
    _interpreting = event;
    [self interpretKeyEvents:@[event]];
    _keyCommands = outer;
    BOOL taken = [self take:gathered];
    _interpreting = outerKey;
    if (taken) {
        return;
    }
    BOOL onlyText = gathered.count > 0;
    for (id entry in gathered) {
        onlyText = onlyText && [entry isKindOfClass:NSArray.class];
    }
    if (onlyText) {
        [super keyDown:event];
    } else {
        [self pass:gathered];
    }
}

/* What the window sends for a Space no control took. A table's sends no
 * action and a button's presses it: the surface decides, as activation. */
- (void)performClick:(id)sender {
    (void)sender;
    if (_traceName) {
        slak_trace(SLAK_TRACE_CALL, _traceName, @"performClick: enter");
    }
    [self offer:@[ @"performClick:" ]];
    if (_traceName) {
        slak_trace(SLAK_TRACE_CALL, _traceName, @"performClick: return");
    }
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
    if (![self take:entries]) {
        [self pass:entries];
    }
}

/* Whether the surface took any of a key's entries. */
- (BOOL)take:(NSArray *)entries {
    BOOL taken = NO;
    for (id entry in entries) {
        BOOL typed = [entry isKindOfClass:NSArray.class];
        slak_command command = typed ? slak_command_typed([entry[0] UTF8String])
                                     : slak_command_named([entry UTF8String]);
        BOOL took = [self perform:command];
        if (typed && command == SLAK_COMMAND_NONE) {
            id<SlakViewInput> input = self.input;
            took = [input respondsToSelector:@selector(slakView:typed:key:)] &&
                   [input slakView:self typed:entry[0] key:_interpreting];
        }
        if (_traceName) {
            slak_trace(SLAK_TRACE_CALL, _traceName, @"command %@ -> %s",
                       typed ? [NSString stringWithFormat:@"insertText:\"%@\"", entry[0]] : entry,
                       took ? "taken" : "passed");
        }
        taken = taken || took;
    }
    return taken;
}

/* Each entry up the chain, as AppKit would have sent it. */
- (void)pass:(NSArray *)entries {
    for (id entry in entries) {
        if ([entry isKindOfClass:NSArray.class]) {
            [super insertText:entry[0]];
        } else {
            [super doCommandBySelector:NSSelectorFromString(entry)];
        }
    }
}

- (void)stepKeyboardBackward:(BOOL)backward {
    id<SlakViewInput> input = self.input;
    if ([input respondsToSelector:@selector(slakView:tabBackward:)] && [input slakView:self tabBackward:backward]) {
        return;
    }
    if (backward) {
        [self.window selectPreviousKeyView:self];
    } else {
        [self.window selectNextKeyView:self];
    }
}

- (BOOL)perform:(slak_command)command {
    id<SlakViewInput> input = self.input;
    switch (command) {
    case SLAK_COMMAND_NONE:
        return NO;
    case SLAK_COMMAND_NEXT_STOP:
    case SLAK_COMMAND_PREVIOUS_STOP:
        [self stepKeyboardBackward:command == SLAK_COMMAND_PREVIOUS_STOP];
        return YES;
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
    NSScrollView *scrollView = self.documentScrollView;
    if (!scrollView) {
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
    /* The rows stand under every other item. */
    for (SlakItem *item in _rowItems.objectEnumerator) {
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
