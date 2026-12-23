/*
 * SlakTooltip.m — see SlakTooltip.h.
 */
#import "SlakTooltip.h"

#import "SlakMenu.h"
#import "SlakPanel.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#pragma mark - What it holds

static const char *copied_text(const char *text) {
    return text ? strdup(text) : NULL;
}

static const slim_tooltip_file *copied_files(const slim_tooltip_file *files, int count) {
    if (!files || count <= 0) {
        return NULL;
    }
    slim_tooltip_file *copy = calloc((size_t)count, sizeof *copy);
    for (int i = 0; i < count; i++) {
        copy[i] = files[i];
        copy[i].path = copied_text(files[i].path);
    }
    return copy;
}

static const slim_fact *copied_facts(const slim_fact *facts, int count) {
    if (!facts || count <= 0) {
        return NULL;
    }
    slim_fact *copy = calloc((size_t)count, sizeof *copy);
    for (int i = 0; i < count; i++) {
        copy[i] = facts[i];
        copy[i].text = copied_text(facts[i].text);
        copy[i].files = copied_files(facts[i].files, facts[i].file_count);
        copy[i].file_count = copy[i].files ? facts[i].file_count : 0;
    }
    return copy;
}

@implementation SlakTooltip {
    slim_tooltip _data;
}

- (instancetype)initWithTooltip:(const slim_tooltip *)tooltip ui:(slim_ui *)ui {
    if ((self = [super init])) {
        _data.text = copied_text(tooltip->text);
        _data.shortcut = copied_text(tooltip->shortcut);
        _data.facts = copied_facts(tooltip->facts, tooltip->fact_count);
        _data.fact_count = _data.facts ? tooltip->fact_count : 0;
        _ui = ui;
    }
    return self;
}

+ (instancetype)tooltipWithText:(NSString *)text shortcut:(NSString *)shortcut ui:(slim_ui *)ui {
    const slim_tooltip data = {.text = text.UTF8String, .shortcut = shortcut.UTF8String};
    return [[self alloc] initWithTooltip:&data ui:ui];
}

- (void)dealloc {
    for (int i = 0; i < _data.fact_count; i++) {
        const slim_fact *fact = &_data.facts[i];
        for (int f = 0; f < fact->file_count; f++) {
            free((void *)fact->files[f].path);
        }
        free((void *)fact->files);
        free((void *)fact->text);
    }
    free((void *)_data.facts);
    free((void *)_data.text);
    free((void *)_data.shortcut);
}

- (const slim_tooltip *)tooltip {
    return &_data;
}

- (BOOL)empty {
    return _data.fact_count == 0 && !(_data.text && _data.text[0]) && !(_data.shortcut && _data.shortcut[0]);
}

@end

#pragma mark - What it is for

@interface SlakTooltipSpot ()
- (BOOL)isOf:(id<SlakTooltipOwner>)owner;
@end

@implementation SlakTooltipSpot {
    /* The owner's address, which still names it while it is being let go,
     * when a weak reference to it reads nil. */
    const void *_ownerAddress;
}

- (instancetype)initWithOwner:(id<SlakTooltipOwner>)owner
                         part:(SlakPart *)part
                          row:(slim_id)row
                      segment:(int)segment
                      choices:(slak_tooltip_choices)choices {
    if ((self = [super init])) {
        _owner = owner;
        _ownerAddress = (__bridge const void *)owner;
        _part = part;
        _row = row;
        _segment = segment;
        _choices = choices;
        slim_id its = slim_id_index(slim_id_root(), (uint32_t)((uintptr_t)_ownerAddress >> 4));
        its = slim_id_index(its, (uint32_t)((uintptr_t)(__bridge const void *)part >> 4));
        its = slim_id_index(its, (uint32_t)(segment + 1));
        its = slim_id_index(its, (uint32_t)row);
        _spotId = slim_id_index(its, (uint32_t)(row >> 32));
    }
    return self;
}

- (BOOL)isOf:(id<SlakTooltipOwner>)owner {
    return _ownerAddress == (__bridge const void *)owner;
}

@end

#pragma mark - Its window

/* How often a tooltip coming or going is shown. */
static const double kFrame = 1.0 / 60;

/* A tooltip on the screen. */
@interface SlakTooltipPanel : NSObject
@property(nonatomic, readonly) NSWindow *window;
@property(nonatomic, readonly) NSRect bubbleFrame;
/* The window it is over and moves with; nil for one over everything. */
@property(nonatomic, weak) NSWindow *over;
/* Puts `tooltip` against `part`, a box on the screen, or by `pointer`, in the
 * window it already has if it stands. It is drawn unless it is as it was
 * drawn last and `again` is NO. */
- (void)put:(SlakTooltip *)tooltip
         by:(slak_tooltip_placement)placement
    pointer:(nullable const slim_point *)pointer
       part:(slim_rect)part
     screen:(slim_rect)screen
      again:(BOOL)again;
/* How it looks now, on the screen from the first time. */
- (void)show:(slak_tooltip_look)look;
/* Off the screen until it is shown again. */
- (void)hide;
- (void)close;
@end

@implementation SlakTooltipPanel {
    SlakPanelView *_view;
    /* What it grows from, in the view's points. */
    CGPoint _pivot;
    SlakTooltip *_drawn;
    slim_tooltip_arrow _drawnArrow;
}

- (void)put:(SlakTooltip *)tooltip
         by:(slak_tooltip_placement)placement
    pointer:(const slim_point *)pointer
       part:(slim_rect)part
     screen:(slim_rect)screen
      again:(BOOL)again {
    slim_ui *ui = tooltip.ui;
    slim_tooltip_size size = slim_tooltip_measure(ui, tooltip.tooltip, placement.side);
    const slak_tooltip_place at = slak_tooltip_put(placement, pointer, part, size.bubble.w, size.bubble.h, screen);
    /* The arrow may be on another side, or on none. */
    size = slim_tooltip_measure(ui, tooltip.tooltip, at.arrow.side);
    const CGFloat margin = slak_panel_margin(size.bubble, size.cast);
    _bubbleFrame = slak_panel_from_rules(at.bubble);
    NSRect frame = NSInsetRect(_bubbleFrame, -margin, -margin);
    /* Out to whole points below and to the right. */
    const CGFloat height = ceil(frame.size.height);
    frame.origin.y -= height - frame.size.height;
    frame.size = NSMakeSize(ceil(frame.size.width), height);

    _pivot = CGPointMake(margin + at.bubble.w / 2, margin + at.bubble.h / 2);
    switch (at.arrow.side) {
    case SLIM_SIDE_TOP: _pivot = CGPointMake(margin + at.arrow.at, margin + at.bubble.h); break;
    case SLIM_SIDE_BOTTOM: _pivot = CGPointMake(margin + at.arrow.at, margin); break;
    case SLIM_SIDE_LEFT: _pivot = CGPointMake(margin + at.bubble.w, margin + at.arrow.at); break;
    case SLIM_SIDE_RIGHT: _pivot = CGPointMake(margin, margin + at.arrow.at); break;
    case SLIM_SIDE_NONE: break;
    }

    if (_window) {
        [_window setFrame:frame display:NO];
    } else {
        _view = [[SlakPanelView alloc] initWithFrame:NSMakeRect(0, 0, frame.size.width, frame.size.height)];
        _window = slak_panel_window(frame, _view);
        /* Every pointer event is for what is beneath. */
        _window.ignoresMouseEvents = YES;
    }
    const slim_id itemId = slim_id_child(slim_id_root(), "slak-tooltip");
    const slim_tooltip_arrow arrow = at.arrow;
    if (!again && _drawn == tooltip && _drawnArrow.side == arrow.side && _drawnArrow.at == arrow.at) {
        return;
    }
    _drawn = tooltip;
    _drawnArrow = arrow;
    _view.items = @[ [[SlakItem alloc] initWithId:itemId
                                            frame:NSMakeRect(0, 0, frame.size.width, frame.size.height)
                                            build:^(slim_display_list *list, float w, float h) {
                                              (void)w, (void)h;
                                              slim_tooltip_draw(list, tooltip.ui, itemId,
                                                                (slim_point){(float)margin, (float)margin},
                                                                tooltip.tooltip, arrow);
                                            }] ];
}

- (void)show:(slak_tooltip_look)look {
    CATransform3D size = CATransform3DIdentity;
    if (look.scale != 1) {
        /* A layer's transform of its sublayers is about its own middle. */
        const CGFloat x = _pivot.x - NSMidX(_view.bounds), y = _pivot.y - NSMidY(_view.bounds);
        size = CATransform3DMakeTranslation(x, y, 0);
        size = CATransform3DScale(size, look.scale, look.scale, 1);
        size = CATransform3DTranslate(size, -x, -y, 0);
    }
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    _view.layer.sublayerTransform = size;
    [CATransaction commit];
    _window.alphaValue = look.opacity;
    if (!_window.visible) {
        NSWindow *over = _over;
        if (over) {
            _window.level = over.level;
            [over addChildWindow:_window ordered:NSWindowAbove];
        } else {
            [_window orderFrontRegardless];
        }
    }
}

- (void)hide {
    slak_panel_hide(_window);
}

- (void)close {
    slak_panel_close(_window);
}

@end

/* What is seen of `spot`, on the screen in AppKit's points. */
static NSRect box_on_screen(SlakTooltipSpot *spot) {
    SlakView *view = spot.owner.view;
    return [view.window convertRectToScreen:[view convertRect:[spot.owner boxOfSpot:spot] toView:nil]];
}

#pragma mark - One pinned

/* A pinned tooltip has a track of its own, told only of being pinned and
 * unpinned, as a focus that comes and goes: so it comes and goes by the same
 * rules, and nothing else reaches it. */
@interface SlakTooltipPinned : NSObject
@property(nonatomic, readonly) SlakTooltipSpot *spot;
@property(nonatomic, readonly) SlakTooltipPanel *panel;
/* Whether it has gone, and can be let go. */
@property(nonatomic, readonly) BOOL gone;
/* Stands holding `tooltip`, or with nil begins to go. */
- (void)hold:(nullable SlakTooltip *)tooltip on:(SlakTooltipSpot *)spot;
- (void)place:(BOOL)again;
/* Takes it to now, and says how long it is until it is next due. */
- (double)settle;
- (void)close;
@end

/* A track's one part. */
static const slim_id kPinned = 1;

@implementation SlakTooltipPinned {
    slak_tooltip_track _track;
    SlakTooltip *_tooltip;
    /* To be drawn again, which waits until its part is seen. */
    BOOL _owed;
}

- (instancetype)init {
    if ((self = [super init])) {
        _track = slak_tooltip_track_make(true);
        _panel = [SlakTooltipPanel new];
    }
    return self;
}

- (void)hold:(SlakTooltip *)tooltip on:(SlakTooltipSpot *)spot {
    const double now = [spot.owner uptime];
    slak_tooltip_choices choices = spot.choices;
    choices.delay_ms = choices.linger_ms = 0;
    choices.on_focus = true;
    _spot = spot;
    slak_tooltip_focus(&_track, tooltip ? kPinned : 0, &choices, now);
    if (!tooltip) {
        return;
    }
    _tooltip = tooltip;
    slak_tooltip_tick(&_track, now);
    slak_tooltip_opened(&_track, now);
    _track.choices = choices;
    [self place:YES];
}

- (void)place:(BOOL)again {
    _owed = _owed || again;
    SlakView *view = _spot.owner.view;
    NSWindow *window = view.window;
    if (!window.visible || view.hiddenOrHasHiddenAncestor || NSIsEmptyRect([_spot.owner boxOfSpot:_spot])) {
        [_panel hide];
        return;
    }
    const NSRect on = box_on_screen(_spot);
    NSScreen *screen = slak_panel_screen(NSMakePoint(NSMidX(on), NSMidY(on)), window);
    [_panel put:_tooltip
             by:_track.choices.place
        pointer:NULL
           part:slak_panel_to_rules(on)
         screen:slak_panel_to_rules(screen.frame)
          again:_owed];
    _owed = NO;
    _panel.over = window;
    [_panel show:slak_tooltip_looks(&_track, [_spot.owner uptime])];
}

- (double)settle {
    const double now = [_spot.owner uptime];
    slak_tooltip_tick(&_track, now);
    if (!_track.part) {
        [self close];
        return INFINITY;
    }
    const slak_tooltip_look look = slak_tooltip_looks(&_track, now);
    if (_panel.window.visible) {
        [_panel show:look];
    }
    return fmin(slak_tooltip_deadline(&_track) - now, look.moving ? kFrame : INFINITY);
}

- (BOOL)gone {
    return !_track.part;
}

- (void)close {
    _track.part = 0;
    [_panel close];
}

@end

#pragma mark - The app's one tooltip

@implementation SlakTooltips {
    slak_tooltip_track _track;
    /* What the rules' ids stand for: under the pointer, on the keyboard, and
     * on the screen, with its panel and where the pointer was as it opened. */
    SlakTooltipSpot *_over, *_focus, *_standing;
    SlakTooltipPanel *_panel;
    slim_point _pointer;
    BOOL _byPointer;
    NSTimer *_timer;
    id _monitor;
    BOOL _inMonitor;
    /* Pinned, or on their way out. */
    NSMutableArray<SlakTooltipPinned *> *_pinned;
    BOOL _following;
}

+ (SlakTooltips *)shared {
    static SlakTooltips *shared;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
      shared = [[self alloc] initShared];
    });
    return shared;
}

- (instancetype)initShared {
    if ((self = [super init])) {
        _track = slak_tooltip_track_make(false);
        _pinned = [NSMutableArray array];
        /* For as long as the app runs, as this is. None stands beside an open
         * menu, the system's or slak's. */
        NSNotificationCenter *centre = NSNotificationCenter.defaultCenter;
        for (NSNotificationName name in @[ SlakMenuDidOpenNotification, NSMenuDidBeginTrackingNotification ]) {
            [centre addObserver:self selector:@selector(menuOpened:) name:name object:nil];
        }
        for (NSNotificationName name in @[ SlakMenuDidCloseNotification, NSMenuDidEndTrackingNotification ]) {
            [centre addObserver:self selector:@selector(menuClosed:) name:name object:nil];
        }
    }
    return self;
}

- (NSWindow *)window {
    return _panel.window;
}

- (SlakPart *)part {
    return _standing.part;
}

- (NSRect)bubbleFrame {
    return _panel ? _panel.bubbleFrame : NSZeroRect;
}

- (BOOL)waiting {
    return _timer != nil;
}

- (BOOL)watching {
    return _monitor != nil;
}

/* The time as the surfaces have it. */
- (double)now {
    id<SlakTooltipOwner> owner = _over.owner ?: _standing.owner ?: _focus.owner;
    return owner ? [owner uptime] : NSProcessInfo.processInfo.systemUptime;
}

#pragma mark What the surfaces say

- (void)pointerOn:(SlakTooltipSpot *)spot of:(id<SlakTooltipOwner>)owner {
    if (spot ? spot.spotId == _track.over : !_track.over || ![_over isOf:owner]) {
        /* Where it was; or it left a surface after coming to another. */
        return;
    }
    const slak_tooltip_choices choices = spot ? spot.choices : slak_tooltip_native();
    const double now = [owner uptime];
    _over = spot;
    slak_tooltip_pointer(&_track, spot.spotId, &choices, now);
    [self settle:now];
}

- (void)focusOn:(SlakTooltipSpot *)spot of:(id<SlakTooltipOwner>)owner {
    if (!spot && ![_focus isOf:owner]) {
        return;
    }
    const slak_tooltip_choices choices = spot ? spot.choices : slak_tooltip_native();
    const double now = [owner uptime];
    _focus = spot;
    slak_tooltip_focus(&_track, spot.spotId, &choices, now);
    [self settle:now];
}

- (void)pressed {
    const double now = [self now];
    slak_tooltip_press(&_track, now);
    [self settle:now];
}

- (void)released {
    slak_tooltip_release(&_track);
}

/* A press or a key anywhere in the app. */
- (void)acted {
    const double now = [self now];
    slak_tooltip_key(&_track, now);
    [self settle:now];
}

- (void)scrolled:(id<SlakTooltipOwner>)owner {
    if (![_over isOf:owner] && ![_standing isOf:owner]) {
        return;
    }
    const double now = [owner uptime];
    slak_tooltip_scrolled(&_track, now);
    [self settle:now];
}

- (void)appIsActive:(BOOL)active {
    if (active == _track.active) {
        return;
    }
    const double now = [self now];
    slak_tooltip_app(&_track, active, now);
    [self settle:now];
}

- (void)appBecameActiveOver:(id<SlakTooltipOwner>)owner {
    [self appIsActive:YES];
    if ([_over isOf:owner]) {
        /* Another surface had said so first. */
        [self acted];
    }
}

- (void)menuOpened:(NSNotification *)note {
    (void)note;
    const double now = [self now];
    slak_tooltip_menu(&_track, true, now);
    [self settle:now];
}

- (void)menuClosed:(NSNotification *)note {
    (void)note;
    const double now = [self now];
    slak_tooltip_menu(&_track, false, now);
    [self settle:now];
}

/* Drops each spot of `owner` that `gone` says is. */
- (void)drop:(id<SlakTooltipOwner>)owner when:(BOOL (^)(SlakTooltipSpot *spot))gone {
    const double now = [self now];
    BOOL dropped = NO;
    for (SlakTooltipSpot *spot in [NSSet setWithObjects:_over ?: _standing ?: _focus, _standing ?: _focus, _focus, nil]) {
        if ([spot isOf:owner] && gone(spot)) {
            slak_tooltip_part_gone(&_track, spot.spotId, now);
            if (spot == _focus) {
                _focus = nil;
            }
            dropped = YES;
        }
    }
    if (dropped) {
        [self settle:now];
    }
}

- (void)spotsChanged:(id<SlakTooltipOwner>)owner {
    [self drop:owner
          when:^(SlakTooltipSpot *spot) {
            return (BOOL)![owner holdsSpot:spot];
          }];
}

- (void)ownerGone:(id<SlakTooltipOwner>)owner {
    [self drop:owner
          when:^(SlakTooltipSpot *spot) {
            (void)spot;
            return YES;
          }];
}

- (void)contentChanged:(SlakPart *)part of:(id<SlakTooltipOwner>)owner {
    if (![_standing isOf:owner] || (part && _standing.part != part)) {
        return;
    }
    SlakTooltipSpot *standing = _standing;
    SlakTooltip *tooltip = [self ask:standing];
    if (standing != _standing) {
        return;
    }
    if (tooltip) {
        [self put:tooltip on:standing by:_track.choices.place];
    } else {
        const double now = [self now];
        slak_tooltip_part_gone(&_track, _standing.spotId, now);
        [self settle:now];
    }
}

#pragma mark Showing it

/* `spot`'s tooltip, asked of its owner, or nil when there is none to show. */
- (nullable SlakTooltip *)ask:(SlakTooltipSpot *)spot {
    id<SlakTooltipOwner> owner = spot.owner;
    if (!owner.view.window || NSIsEmptyRect([owner boxOfSpot:spot])) {
        return nil;
    }
    SlakTooltip *tooltip = [owner tooltipOfSpot:spot];
    return tooltip.empty ? nil : tooltip;
}

/* Draws `tooltip` in the panel, where it goes for `spot`. */
- (void)put:(SlakTooltip *)tooltip on:(SlakTooltipSpot *)spot by:(slak_tooltip_placement)placement {
    SlakView *view = spot.owner.view;
    NSWindow *window = view.window;
    const NSRect on = box_on_screen(spot);
    const NSPoint middle = NSMakePoint(NSMidX(on), NSMidY(on));
    const NSPoint pointer = NSMakePoint(_pointer.x, NSMinY(slak_panel_from_rules((slim_rect){0, _pointer.y, 0, 0})));
    NSScreen *screen = slak_panel_screen(_byPointer ? pointer : middle, window);
    _panel = _panel ?: [SlakTooltipPanel new];
    [_panel put:tooltip
             by:placement
        pointer:_byPointer ? &_pointer : NULL
           part:slak_panel_to_rules(on)
         screen:slak_panel_to_rules(screen.frame)
          again:YES];
}

/* The one that is due opens, if its owner has one for it. */
- (void)openWanted {
    const slim_id wanted = _track.wanted;
    SlakTooltipSpot *spot = _over.spotId == wanted ? _over : _focus.spotId == wanted ? _focus : nil;
    SlakTooltip *tooltip = [self ask:spot];
    if (_track.wanted != wanted) {
        /* What the owner did as it was asked closed it. */
        return;
    }
    if (!tooltip) {
        slak_tooltip_declined(&_track);
        return;
    }
    SlakView *view = spot.owner.view;
    NSPoint at;
    _byPointer = !_track.waiting_focus && [view pointerLocation:&at];
    if (_byPointer) {
        _pointer = slak_panel_point_to_rules([view.window convertPointToScreen:[view convertPoint:at toView:nil]]);
    }
    [self put:tooltip on:spot by:_track.waiting_choices.place];
    slak_tooltip_opened(&_track, [self now]);
    _standing = spot;
}

- (void)tick {
    const double now = [self now];
    slak_tooltip_tick(&_track, now);
    if (_track.wanted) {
        [self openWanted];
    }
    /* Measuring and drawing one took a while. */
    [self settle:[self now]];
}

/* Shows what the rules have come to, and waits for what is next. */
- (void)settle:(double)now {
    if (!_track.over) {
        _over = nil;
    }
    slak_tooltip_look look = {.opacity = 0, .scale = 1};
    if (_track.part) {
        look = slak_tooltip_looks(&_track, now);
        [_panel show:look];
    } else {
        SlakTooltipPanel *panel = _panel;
        _panel = nil;
        _standing = nil;
        [panel close];
    }
    [self watch:_track.part || _track.waiting];
    double due = slak_tooltip_deadline(&_track);
    if (look.moving) {
        due = fmin(due, now + kFrame);
    }
    due -= now;
    for (SlakTooltipPinned *each in [_pinned copy]) {
        due = fmin(due, [each settle]);
        if (each.gone) {
            [_pinned removeObject:each];
        }
    }
    [self followPinned];
    [_timer invalidate];
    _timer = nil;
    if (isinf(due)) {
        return;
    }
    __weak SlakTooltips *weakSelf = self;
    _timer = [NSTimer timerWithTimeInterval:fmax(due, 0)
                                    repeats:NO
                                      block:^(NSTimer *timer) {
                                        (void)timer;
                                        [weakSelf tick];
                                      }];
    [NSRunLoop.mainRunLoop addTimer:_timer forMode:NSRunLoopCommonModes];
}

#pragma mark Pinned ones

- (nullable SlakTooltipPinned *)pinnedAt:(BOOL (^)(SlakTooltipSpot *spot))is {
    for (SlakTooltipPinned *each in _pinned) {
        if (is(each.spot)) {
            return each;
        }
    }
    return nil;
}

- (void)pin:(SlakTooltip *)tooltip on:(SlakTooltipSpot *)spot {
    SlakTooltipPinned *pinned = [self pinnedAt:^(SlakTooltipSpot *its) {
      return (BOOL)(its.spotId == spot.spotId);
    }];
    if (tooltip.empty) {
        tooltip = nil;
    }
    if (!pinned) {
        if (!tooltip) {
            return;
        }
        pinned = [SlakTooltipPinned new];
        [_pinned addObject:pinned];
    }
    [pinned hold:tooltip on:spot];
    [self settle:[self now]];
}

- (void)unpinAll:(id<SlakTooltipOwner>)owner {
    BOOL any = NO;
    for (SlakTooltipPinned *each in [_pinned copy]) {
        if ([each.spot isOf:owner]) {
            [each close];
            [_pinned removeObject:each];
            any = YES;
        }
    }
    if (any) {
        [self settle:[self now]];
    }
}

- (void)placePinned:(id<SlakTooltipOwner>)owner {
    for (SlakTooltipPinned *each in [_pinned copy]) {
        if ([each.spot isOf:owner]) {
            [each place:NO];
        }
    }
}

- (void)redrawPinned:(id<SlakTooltipOwner>)owner {
    for (SlakTooltipPinned *each in [_pinned copy]) {
        if ([each.spot isOf:owner]) {
            [each place:YES];
        }
    }
}

- (NSWindow *)windowPinnedTo:(SlakPart *)part {
    NSWindow *window = [self pinnedAt:^(SlakTooltipSpot *its) {
                         return (BOOL)(its.part == part);
                       }].panel.window;
    return window.visible ? window : nil;
}

- (NSRect)bubblePinnedTo:(SlakPart *)part {
    return [self windowPinnedTo:part] ? [self pinnedAt:^(SlakTooltipSpot *its) {
                                          return (BOOL)(its.part == part);
                                        }].panel.bubbleFrame
                                      : NSZeroRect;
}

/* While one is pinned, whatever moves its part on the screen moves it: a
 * window, a view or a clip view around it, or the screens. */
- (void)followPinned {
    const BOOL follow = _pinned.count > 0;
    if (follow == _following) {
        return;
    }
    _following = follow;
    NSNotificationCenter *centre = NSNotificationCenter.defaultCenter;
    for (NSNotificationName name in @[
             NSViewFrameDidChangeNotification, NSViewBoundsDidChangeNotification, NSWindowDidMoveNotification,
             NSWindowDidResizeNotification, NSWindowDidChangeOcclusionStateNotification,
             NSWindowDidMiniaturizeNotification, NSWindowDidDeminiaturizeNotification,
             NSApplicationDidChangeScreenParametersNotification
         ]) {
        if (follow) {
            [centre addObserver:self selector:@selector(moved:) name:name object:nil];
        } else {
            [centre removeObserver:self name:name object:nil];
        }
    }
}

- (void)moved:(NSNotification *)note {
    for (SlakTooltipPinned *each in [_pinned copy]) {
        SlakView *view = each.spot.owner.view;
        const id what = note.object;
        if ([what isKindOfClass:NSView.class]   ? [view isDescendantOf:what]
            : [what isKindOfClass:NSWindow.class] ? view.window == what
                                                  : YES) {
            [each place:NO];
        }
    }
}

/* A press or a key closes one wherever in the app it goes, so they are
 * watched for while one stands or waits. The watch is not let go from inside
 * its own block. */
- (void)watch:(BOOL)on {
    if (!on && _monitor && !_inMonitor) {
        [NSEvent removeMonitor:_monitor];
        _monitor = nil;
    } else if (on && !_monitor) {
        __weak SlakTooltips *weakSelf = self;
        _monitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskLeftMouseDown | NSEventMaskRightMouseDown |
                                                                 NSEventMaskOtherMouseDown | NSEventMaskKeyDown
                                                         handler:^NSEvent *(NSEvent *event) {
                                                           [weakSelf heard];
                                                           return event;
                                                         }];
    }
}

- (void)heard {
    _inMonitor = YES;
    [self acted];
    _inMonitor = NO;
    dispatch_async(dispatch_get_main_queue(), ^{
      [self watch:self->_track.part || self->_track.waiting];
    });
}

@end
