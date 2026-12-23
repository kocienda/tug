/*
 * test_slak_tooltip_open.m — a tooltip over a slak surface: what it opens
 * for, every way it closes, and what stays as it was beneath it.
 *
 * The tooltip's window is real and on the screen, over a real window. The
 * pointer is said by events given to the view, and the time by the surface's
 * own clock, which a case moves on; one case leaves both to the run loop.
 * What each event and each moment means is `test_slak_tooltip.c`'s.
 */
#import <AppKit/AppKit.h>

#import "SlakSurface.h"
#import "SlimFonts.h"
#import "slak_test_press.h"

#include "slim_components.h"
#include "slim_test.h"
#include "slim_tokens.h"

static const NSPoint kButton = {60, 130}, kOther = {60, 160}, kNowhere = {250, 20};

/* A window with a list of rows 20 points tall, a button, another below it and
 * a segmented control of three beside them, each 100 by 20. */
@interface TipOwner : NSObject <SlakListDataSource>
@property(nonatomic) NSWindow *window;
@property(nonatomic) NSView *around;
@property(nonatomic) SlakView *view;
@property(nonatomic) SlakSurface *surface;
@property(nonatomic) SlakPart *list, *button, *other, *segments;
@property(nonatomic) int rows;
/* The rows and the segments asked for, in order. */
@property(nonatomic) NSMutableArray<NSNumber *> *asks;
/* What a part drawn with `labelled:` says, row by row or segment by segment. */
@property(nonatomic) NSArray<NSString *> *labels;
@property(nonatomic, readonly) slim_ui *ui;
@property(nonatomic) double clock;
@end

@implementation TipOwner {
    slim_measurer _measurer;
    slim_ui _ui;
}

/* Later than any case before it, so nothing stood lately. */
static double g_clock;

- (instancetype)init {
    if ((self = [super init])) {
        [NSApplication sharedApplication];
        _measurer = SlimCoreTextMeasurer();
        slim_ui_init(&_ui, slim_theme_named("ironclad"), &_measurer);
        _asks = [NSMutableArray array];
        _rows = 4;
        const NSRect frame = NSMakeRect(0, 0, 300, 200);
        _window = [[NSWindow alloc] initWithContentRect:NSMakeRect(200, 300, 300, 200)
                                              styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable
                                                backing:NSBackingStoreBuffered
                                                  defer:NO];
        _window.releasedWhenClosed = NO;
        _window.animationBehavior = NSWindowAnimationBehaviorNone;
        _around = [[NSView alloc] initWithFrame:frame];
        _window.contentView = _around;
        _view = [[SlakView alloc] initWithFrame:frame];
        _surface = [[SlakSurface alloc] initWithView:_view root:slim_id_root()];
        g_clock = fmax(g_clock, NSProcessInfo.processInfo.systemUptime) + 1000;
        self.clock = g_clock;
        SlakPartDraw draw = ^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
          const slim_color fill = slim_rgba(look.pointer == SLIM_POINTER_REST ? 0 : 1, 0, 0, 1);
          const slim_rect box = {origin.x, origin.y, 100, 20};
          slim_dl_quad(list, itemId, &(slim_quad){.rect = box, .fill = fill, .fill_end = fill});
          return box;
        };
        _list = [_surface addListWithId:1 at:(slim_point){10, 10} width:100 draw:draw];
        _list.dataSource = self;
        _button = [_surface addPart:SlakPartMomentary id:2 at:(slim_point){10, 120} draw:draw];
        _other = [_surface addPart:SlakPartMomentary id:3 at:(slim_point){10, 150} draw:draw];
        _segments = [_surface addSegments:3 id:4 at:(slim_point){150, 120} draw:draw];
        _button.tooltip = [self saying:@"Save"];
        _other.tooltip = [self saying:@"Open"];
        _view.appActiveOverride = @YES;
        _view.windowVisibleOverride = @YES;
        _view.windowKeyOverride = @YES;
        _view.fullKeyboardAccessOverride = @YES;
        _view.reduceMotionOverride = @NO;
        [_around addSubview:_view];
        [_surface refresh];
        [_window orderFrontRegardless];
        [_window makeFirstResponder:_view];
    }
    return self;
}

- (int)numberOfRowsInSlakList:(SlakPart *)list {
    (void)list;
    return _rows;
}

- (SlakTooltip *)saying:(NSString *)text {
    return [SlakTooltip tooltipWithText:text shortcut:nil ui:&_ui];
}

- (slim_ui *)ui {
    return &_ui;
}

/* Draws each row or segment's label in its share of 100 by 20, cut to it. */
- (SlakPartDraw)labelled:(int)segments {
    __weak TipOwner *weakSelf = self;
    return ^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
      const float w = 100 / (float)segments;
      for (int i = 0; i < segments; i++) {
          const slim_rect box = {origin.x + w * (float)i, origin.y, w, 20};
          NSString *label = weakSelf.labels[(NSUInteger)(look.row >= 0 ? look.row : i)];
          slim_dl_text_clipped(list, slim_id_index(itemId, (uint32_t)i), (slim_point){box.x, box.y + 14}, "system", 12,
                               400, 0, slim_rgba(1, 1, 1, 1), label.UTF8String, box);
      }
      return (slim_rect){origin.x, origin.y, 100, 20};
    };
}

- (void)giveEach:(SlakPart *)part {
    __weak TipOwner *weakSelf = self;
    part.tooltipAt = ^SlakTooltip *(SlakPart *asked, int index) {
      (void)asked;
      [weakSelf.asks addObject:@(index)];
      return index == 3 ? nil : [weakSelf saying:[NSString stringWithFormat:@"Number %d", index]];
    };
}

- (void)setClock:(double)clock {
    _clock = clock;
    _surface.uptimeOverride = @(clock);
}

/* Time passes, a sixtieth of a second at a time. */
- (void)pass:(double)seconds {
    const double end = _clock + seconds;
    while (_clock < end) {
        self.clock = fmin(_clock + 1.0 / 60, end);
        [SlakTooltips.shared tick];
    }
}

- (NSPoint)screenPoint:(NSPoint)p {
    return [_window convertPointToScreen:[_view convertPoint:p toView:nil]];
}

- (NSEvent *)event:(NSEventType)type at:(NSPoint)p {
    return [NSEvent mouseEventWithType:type
                              location:[_view convertPoint:p toView:nil]
                         modifierFlags:0
                             timestamp:0
                          windowNumber:_window.windowNumber
                               context:nil
                           eventNumber:0
                            clickCount:1
                              pressure:1];
}

/* The pointer goes to `p` in the view's points. */
- (void)pointAt:(NSPoint)p {
    _view.pointerLocationOverride = [NSValue valueWithPoint:p];
    [_view mouseMoved:[self event:NSEventTypeMouseMoved at:p]];
}

/* The button's tooltip is up, its pointer at rest. */
- (void)standOnButton {
    [self pointAt:kButton];
    [self pass:1.6];
}

@end

static SlakTooltips *tips(void) {
    return SlakTooltips.shared;
}

/* Nothing is on the screen, and nothing runs. */
static BOOL idle(void) {
    return !tips().window && !tips().part && !tips().waiting && !tips().watching;
}

static void finish(TipOwner *o) {
    [o.window close];
}

static NSEvent *key(NSWindow *window, NSString *characters) {
    return [NSEvent keyEventWithType:NSEventTypeKeyDown
                            location:NSZeroPoint
                       modifierFlags:0
                           timestamp:0
                        windowNumber:window.windowNumber
                             context:nil
                          characters:characters
         charactersIgnoringModifiers:characters
                           isARepeat:NO
                             keyCode:0];
}

static void opens_over_the_surface(void) {
    TipOwner *o = [TipOwner new];
    SLIM_CHECK(idle());
    [o pointAt:kNowhere];
    SLIM_CHECK_MSG(idle(), "nothing runs over nothing");
    [o pointAt:kButton];
    SLIM_CHECK(tips().waiting && tips().watching && !tips().window);
    [o pass:1.4];
    SLIM_CHECK(!tips().window && o.surface.hoveredPart == o.button);
    const NSUInteger draws = o.view.drawCount;
    [o pass:0.2];
    NSWindow *w = tips().window;
    SLIM_CHECK(w && w.visible && tips().part == o.button && w.alphaValue == 1);
    SLIM_CHECK_MSG(!w.canBecomeKeyWindow && !w.canBecomeMainWindow && !w.keyWindow, "it is never key");
    SLIM_CHECK_MSG(w.ignoresMouseEvents, "the pointer goes through it");
    SLIM_CHECK(!w.hasShadow && !w.opaque && w.styleMask == NSWindowStyleMaskBorderless);
    const NSPoint at = [o screenPoint:kButton];
    const NSRect bubble = tips().bubbleFrame;
    SLIM_CHECK_MSG(fabs(NSMinX(bubble) - at.x) <= 0.5 && fabs(NSMaxY(bubble) - (at.y - 19)) <= 0.5,
                   "R54: its left edge is at the pointer and its top 19 below");
    SLIM_CHECK_MSG(NSContainsRect(w.frame, bubble) && w.frame.size.width > bubble.size.width,
                   "the shadow has its margin");
    SLIM_CHECK(((SlakView *)w.contentView).drawCount == 1);
    SLIM_CHECK_MSG(!tips().waiting, "no timer runs while it stands");
    /* Beneath it nothing changed. */
    SLIM_CHECK(o.window.firstResponder == o.view && o.surface.lit.keyboard && o.surface.lit.emphasized);
    SLIM_CHECK(o.surface.hoveredPart == o.button && o.view.drawCount == draws);
    /* It stays where it opened. */
    [o pointAt:NSMakePoint(80, 125)];
    [o pass:5];
    SLIM_CHECK(tips().window == w && NSEqualRects(tips().bubbleFrame, bubble));
    finish(o);
}

static void run_loop_opens_and_closes_it(void) {
    TipOwner *o = [TipOwner new];
    o.surface.uptimeOverride = nil;
    slak_tooltip_choices c = slak_tooltip_native();
    c.delay_ms = c.linger_ms = c.departure_ms = 20;
    o.surface.tooltipChoices = c;
    [o pointAt:kButton];
    for (int i = 0; i < 200 && !tips().window; i++) {
        [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
    }
    SLIM_CHECK(tips().window.visible);
    [o pointAt:kNowhere];
    for (int i = 0; i < 200 && tips().window; i++) {
        [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
    }
    SLIM_CHECK(idle());
    finish(o);
}

static void leaving_fades_it(void) {
    TipOwner *o = [TipOwner new];
    [o standOnButton];
    NSWindow *w = tips().window;
    [o.view mouseExited:[o event:NSEventTypeMouseMoved at:NSMakePoint(-5, 130)]];
    [o pass:0.4];
    SLIM_CHECK(w.visible && w.alphaValue == 1);
    [o pass:0.45];
    SLIM_CHECK(w.visible && w.alphaValue > 0.4 && w.alphaValue < 0.6);
    [o pass:0.5];
    SLIM_CHECK(!w.visible && idle());
    finish(o);
}

static void neighbour_takes_the_window_over(void) {
    TipOwner *o = [TipOwner new];
    [o standOnButton];
    NSWindow *w = tips().window;
    const NSRect was = tips().bubbleFrame;
    [o pointAt:kOther];
    [o pass:0.32];
    SLIM_CHECK(tips().window == w && tips().part == o.other && !NSEqualRects(tips().bubbleFrame, was));
    /* And so does one on another surface. */
    TipOwner *p = [TipOwner new];
    p.clock = o.clock;
    [p pointAt:kButton];
    [o.view mouseExited:[o event:NSEventTypeMouseMoved at:NSMakePoint(-5, 130)]];
    [p pass:0.32];
    SLIM_CHECK(tips().window == w && tips().part == p.button);
    finish(o);
    SLIM_CHECK_MSG(tips().window == w, "the first surface's window is nothing to it now");
    finish(p);
    SLIM_CHECK(idle());
}

static void acts_close_it(void) {
    TipOwner *o = [TipOwner new];
    [o standOnButton];
    NSWindow *w = tips().window;
    __block BOOL gone = NO;
    slak_test_press(o.view, [o event:NSEventTypeLeftMouseDown at:kButton], @[
        ^{
          gone = !w.visible;
        },
        [o event:NSEventTypeLeftMouseUp at:kButton]
    ]);
    SLIM_CHECK_MSG(gone && idle(), "a press closes it at the press");
    [o pointAt:NSMakePoint(70, 130)];
    [o pass:2];
    SLIM_CHECK_MSG(idle(), "and it does not come back");
    [o pointAt:kNowhere];
    /* A key, wherever in the app it goes. */
    [o standOnButton];
    SLIM_CHECK(tips().window);
    [NSApp postEvent:key(o.window, @"x") atStart:YES];
    NSEvent *event = [NSApp nextEventMatchingMask:NSEventMaskKeyDown
                                        untilDate:[NSDate dateWithTimeIntervalSinceNow:1]
                                           inMode:NSDefaultRunLoopMode
                                          dequeue:YES];
    SLIM_CHECK(event != nil);
    [NSApp sendEvent:event];
    SLIM_CHECK_MSG(!tips().window, "a key closes it");
    [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.02]];
    SLIM_CHECK(idle());
    /* The app no longer active; and active again, with the pointer still. */
    [o pointAt:kNowhere];
    [o standOnButton];
    SLIM_CHECK(tips().window);
    o.view.appActiveOverride = @NO;
    SLIM_CHECK(idle());
    o.view.appActiveOverride = @YES;
    [o pass:2];
    SLIM_CHECK_MSG(idle(), "R53: made active under a still pointer, it opens none");
    finish(o);
}

static void window_and_view_take_it(void) {
    TipOwner *o = [TipOwner new];
    [o standOnButton];
    SLIM_CHECK(tips().window);
    [o.window close];
    SLIM_CHECK_MSG(idle(), "its window closing");
    o = [TipOwner new];
    [o standOnButton];
    SLIM_CHECK(tips().window);
    [o.view removeFromSuperview];
    SLIM_CHECK_MSG(idle(), "its view leaving the window");
    finish(o);
    o = [TipOwner new];
    [o standOnButton];
    SLIM_CHECK(tips().window);
    o.view.hidden = YES;
    SLIM_CHECK_MSG(idle(), "its view hidden");
    finish(o);
}

/* The surface goes while one waits, and while one stands. */
static void surface_let_go(void) {
    for (int standing = 0; standing < 2; standing++) {
        __weak SlakSurface *gone;
        TipOwner *o = [TipOwner new];
        @autoreleasepool {
            [o pointAt:kButton];
            [o pass:standing ? 1.6 : 0.5];
            SLIM_CHECK((tips().window != nil) == standing && tips().waiting != standing);
            gone = o.surface;
            o.list = o.button = o.other = o.segments = nil;
            o.surface = nil;
        }
        SLIM_CHECK(!gone && idle());
        finish(o);
    }
}

/* A press on nothing runs no loop, so its surface can go before the release,
 * which it then never hears: the press is not held against another surface's
 * tooltips. */
static void surface_let_go_in_a_press(void) {
    TipOwner *o = [TipOwner new];
    __weak SlakSurface *gone;
    @autoreleasepool {
        [o pointAt:kNowhere];
        [o.view mouseDown:[o event:NSEventTypeLeftMouseDown at:kNowhere]];
        gone = o.surface;
        o.list = o.button = o.other = o.segments = nil;
        o.surface = nil;
    }
    SLIM_CHECK(!gone);
    [o.view mouseUp:[o event:NSEventTypeLeftMouseUp at:kNowhere]];
    finish(o);
    o = [TipOwner new];
    [o standOnButton];
    SLIM_CHECK(tips().part == o.button);
    finish(o);
}

/* A surface given its first tooltip in an app active all along, where the
 * keyboard alone is used: the pointer never says the app is active. */
static void focus_in_an_app_already_active(void) {
    TipOwner *o = [TipOwner new];
    SlakView *view = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, 300, 200)];
    view.windowVisibleOverride = @YES;
    view.windowKeyOverride = @YES;
    view.appActiveOverride = @YES;
    view.fullKeyboardAccessOverride = @YES;
    SlakSurface *surface = [[SlakSurface alloc] initWithView:view root:slim_id_child(slim_id_root(), "new")];
    surface.uptimeOverride = @(o.clock);
    [o.around addSubview:view];
    SlakPart *part = [surface addPart:SlakPartMomentary
                                   id:30
                                   at:(slim_point){10, 10}
                                 draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin,
                                                 SlakLook look) {
                                   (void)list, (void)itemId, (void)look;
                                   return (slim_rect){origin.x, origin.y, 100, 20};
                                 }];
    [surface refresh];
    [o.window makeFirstResponder:view];
    slak_tooltip_choices c = slak_tooltip_native();
    c.on_focus = true;
    surface.tooltipChoices = c;
    /* As the tooltips have it before any surface has said otherwise. */
    [tips() appIsActive:NO];
    part.tooltip = [o saying:@"New"];
    [view doCommandBySelector:@selector(insertTab:)];
    [tips() tick];
    SLIM_CHECK(surface.keyPart == part && surface.byKeyboard);
    SLIM_CHECK(tips().part == part);
    [view removeFromSuperview];
    finish(o);
}

static void menu_keeps_it_away(void) {
    TipOwner *o = [TipOwner new];
    slim_measurer measurer = SlimCoreTextMeasurer();
    __block slim_ui ui;
    slim_ui_init(&ui, slim_theme_named("ironclad"), &measurer);
    slim_ui *kept = &ui;
    o.surface.menuFor = ^SlakMenu *(SlakSurface *surface, SlakPart *part, int row) {
      (void)surface, (void)part, (void)row;
      static const slim_menu_item item = {.label = "Open"};
      return [[SlakMenu alloc] initWithMenu:&(slim_menu){&item, 1} ui:kept];
    };
    [o standOnButton];
    __block BOOL beside = YES, later = YES;
    slak_test_menu(^{
      [o.view rightMouseDown:[o event:NSEventTypeRightMouseDown at:kButton]];
    }, @[ ^{
      beside = tips().window != nil;
      [o pointAt:kOther];
      [o pass:2];
      later = tips().window != nil;
    }, key(nil, @"\x1B") ]);
    SLIM_CHECK(!beside && !later && !o.view.openMenu);
    [o pass:2];
    SLIM_CHECK_MSG(idle(), "nor does the part beneath it get one after");
    [o pointAt:kButton];
    [o pass:1.6];
    SLIM_CHECK(tips().part == o.button);
    finish(o);
}

static void rows_and_segments_have_their_own(void) {
    TipOwner *o = [TipOwner new];
    [o giveEach:o.list];
    [o giveEach:o.segments];
    [o pointAt:NSMakePoint(60, 20)];
    [o pointAt:NSMakePoint(60, 60)];
    [o pass:1.4];
    SLIM_CHECK_MSG(o.asks.count == 0, "none is asked for before it is due");
    [o pass:0.2];
    SLIM_CHECK(tips().part == o.list && [o.asks isEqual:@[ @2 ]]);
    /* The next row has none: the one before it leaves. */
    [o pointAt:NSMakePoint(60, 80)];
    [o pass:0.35];
    SLIM_CHECK([o.asks isEqual:(@[ @2, @3 ])] && tips().window);
    [o pass:1];
    SLIM_CHECK(idle());
    /* A segment, and its neighbour. */
    [o.asks removeAllObjects];
    [o pointAt:NSMakePoint(160, 130)];
    [o pass:1.6];
    const NSRect first = tips().bubbleFrame;
    [o pointAt:NSMakePoint(200, 130)];
    [o pass:0.35];
    SLIM_CHECK(tips().part == o.segments && [o.asks isEqual:(@[ @0, @1 ])] &&
               !NSEqualRects(first, tips().bubbleFrame));
    finish(o);
}

static void row_leaving_takes_its_own(void) {
    TipOwner *o = [TipOwner new];
    [o giveEach:o.list];
    [o pointAt:NSMakePoint(60, 40)];
    [o pass:1.6];
    SLIM_CHECK(tips().window);
    /* A row goes from under it: it is the same row's still. */
    [o.list removeRowsAtIndexes:[NSIndexSet indexSetWithIndex:3]];
    [o pass:1];
    SLIM_CHECK(tips().window);
    [o.list removeRowsAtIndexes:[NSIndexSet indexSetWithIndex:1]];
    SLIM_CHECK_MSG(!tips().window, "its row is gone");
    [o pass:0.35];
    SLIM_CHECK_MSG([o.asks isEqual:(@[ @1, @1 ])] && tips().window, "the row now there has its own");
    [o.list reloadData];
    SLIM_CHECK(!tips().window);
    finish(o);
}

static void scroll_closes_it(void) {
    TipOwner *o = [TipOwner new];
    [o giveEach:o.list];
    o.rows = 40;
    [o.view removeFromSuperview];
    o.view.frame = NSMakeRect(0, 0, 300, 900);
    NSScrollView *scroll = [[NSScrollView alloc] initWithFrame:o.around.bounds];
    scroll.documentView = o.view;
    [o.around addSubview:scroll];
    [o.list reloadData];
    [o pointAt:NSMakePoint(60, 20)];
    [o pass:1.6];
    SLIM_CHECK(tips().window);
    /* The pointer stays, and row 2 comes under it. */
    o.view.pointerLocationOverride = [NSValue valueWithPoint:NSMakePoint(60, 60)];
    [scroll.contentView scrollToPoint:NSMakePoint(0, 40)];
    [scroll reflectScrolledClipView:scroll.contentView];
    SLIM_CHECK(!tips().window && tips().waiting);
    [o pass:0.35];
    SLIM_CHECK(tips().window && [o.asks isEqual:(@[ @0, @2 ])]);
    finish(o);
}

static void disabled_and_shown_parts_have_one(void) {
    TipOwner *o = [TipOwner new];
    o.button.enabled = NO;
    [o standOnButton];
    SLIM_CHECK_MSG(tips().part == o.button, "R53: a disabled part has one");
    SLIM_CHECK_MSG(!o.surface.hoveredPart, "and still no hover");
    SlakPart *note = [o.surface addPart:SlakPartShown
                                     id:9
                                     at:(slim_point){150, 60}
                                   draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin,
                                                   SlakLook look) {
                                     (void)list, (void)itemId, (void)look;
                                     return (slim_rect){origin.x, origin.y, 100, 20};
                                   }];
    note.tooltip = [o saying:@"A note"];
    [o pointAt:NSMakePoint(160, 70)];
    [o pass:0.35];
    SLIM_CHECK(tips().part == note);
    finish(o);
}

static void content_changes_while_it_stands(void) {
    TipOwner *o = [TipOwner new];
    [o standOnButton];
    NSWindow *w = tips().window;
    const NSRect was = tips().bubbleFrame;
    const NSUInteger draws = ((SlakView *)w.contentView).drawCount;
    o.button.tooltip = [o saying:@"Save every open document"];
    const NSRect now = tips().bubbleFrame;
    SLIM_CHECK(tips().window == w && ((SlakView *)w.contentView).drawCount > draws);
    SLIM_CHECK(NSWidth(now) > NSWidth(was) && NSMinX(now) == NSMinX(was) && NSMaxY(now) == NSMaxY(was));
    o.other.tooltip = nil;
    SLIM_CHECK_MSG(tips().window, "another part's is nothing to it");
    o.button.tooltip = nil;
    SLIM_CHECK(idle());
    /* Given one under a still pointer, the part has it. */
    [o pass:1];
    o.button.tooltip = [o saying:@"Save"];
    [o pass:1.6];
    SLIM_CHECK(tips().part == o.button);
    finish(o);
}

static void owner_chooses(void) {
    TipOwner *o = [TipOwner new];
    o.surface.tooltipChoices = slak_tooltip_deck();
    [o pointAt:kButton];
    [o pass:0.25];
    /* Six points and the arrow over its part, growing in. */
    const NSRect part = [o.window convertRectToScreen:[o.view convertRect:NSMakeRect(10, 120, 100, 20) toView:nil]];
    NSRect bubble = tips().bubbleFrame;
    SLIM_CHECK(fabs(NSMidX(bubble) - NSMidX(part)) <= 0.5 && fabs(NSMinY(bubble) - (NSMaxY(part) + 11)) <= 0.5);
    NSWindow *w = tips().window;
    SLIM_CHECK(w.alphaValue < 1 && !CATransform3DIsIdentity(w.contentView.layer.sublayerTransform));
    [o pass:0.1];
    SLIM_CHECK(w.alphaValue == 1 && CATransform3DIsIdentity(w.contentView.layer.sublayerTransform));
    /* A part has its own. */
    slak_tooltip_choices c = slak_tooltip_native();
    c.delay_ms = SLAK_TOOLTIP_NEVER;
    o.other.tooltipChoices = c;
    [o pointAt:kOther];
    [o pass:3];
    SLIM_CHECK(idle());
    [o.other takeSurfaceTooltipChoices];
    [o pointAt:kNowhere];
    [o pointAt:kOther];
    [o pass:0.4];
    SLIM_CHECK(tips().part == o.other);
    /* With motion reduced it goes in one step. */
    o.view.reduceMotionOverride = @YES;
    [o pointAt:kNowhere];
    [o pass:1];
    [o pointAt:kButton];
    [o pass:0.21];
    SLIM_CHECK(tips().window.alphaValue == 1 && !tips().waiting);
    finish(o);
}

static void keyboard_focus_opens_one_when_asked(void) {
    TipOwner *o = [TipOwner new];
    [o.view doCommandBySelector:@selector(insertBacktab:)];
    [o pass:2];
    SLIM_CHECK_MSG(idle(), "R53: by default it opens none");
    slak_tooltip_choices c = slak_tooltip_native();
    c.on_focus = true;
    o.surface.tooltipChoices = c;
    for (int i = 0; i < 4 && o.surface.keyPart != o.button; i++) {
        [o.view doCommandBySelector:@selector(insertTab:)];
    }
    SLIM_CHECK(o.surface.keyPart == o.button && o.surface.byKeyboard);
    [o pass:0.02];
    SLIM_CHECK(tips().part == o.button);
    [o.view doCommandBySelector:@selector(insertTab:)];
    [o pass:0.02];
    SLIM_CHECK(tips().part == o.other);
    /* The window no longer key, it leaves; key again, it does not return. */
    o.view.windowKeyOverride = @NO;
    [o pass:2];
    SLIM_CHECK(idle());
    o.view.windowKeyOverride = @YES;
    [o pass:1];
    SLIM_CHECK(idle());
    finish(o);
}

static NSString *const kLong = @"A label far too long for the box it is in";

static void only_when_cut_off(void) {
    TipOwner *o = [TipOwner new];
    o.labels = @[ @"a", kLong, @"b", @"c" ];
    SlakPart *list = [o.surface addListWithId:20 at:(slim_point){150, 10} width:100 draw:[o labelled:1]];
    list.dataSource = o;
    SlakPart *segments = [o.surface addSegments:3 id:21 at:(slim_point){150, 150} draw:[o labelled:3]];
    SlakPart *note = [o.surface addPart:SlakPartShown id:22 at:(slim_point){150, 95} draw:[o labelled:1]];
    SlakPart *field = [o.surface addFieldWithId:23
                                             at:(slim_point){10, 172}
                                          width:80
                                             ui:o.ui
                                           look:(slim_text_field){0}];
    for (SlakPart *part in @[ list, segments, note, field ]) {
        part.tooltipOnlyWhenCutOff = YES;
        if (part == list || part == segments) {
            part.tooltipAt = ^SlakTooltip *(SlakPart *asked, int index) {
              (void)asked, (void)index;
              return [o saying:@"Whole"];
            };
        } else {
            part.tooltip = [o saying:@"Whole"];
        }
    }
    [o.surface refresh];
    [o pointAt:NSMakePoint(160, 20)];
    [o pass:3];
    SLIM_CHECK_MSG(idle(), "a row that shows all it holds has none");
    [o pointAt:NSMakePoint(160, 40)];
    [o pass:1.6];
    SLIM_CHECK_MSG(tips().part == list, "and one cut off has");
    [o pointAt:kNowhere];
    [o pass:2];
    [o pointAt:NSMakePoint(160, 160)];
    [o pass:1.6];
    SLIM_CHECK_MSG(idle(), "a segment answers for its own label");
    [o pointAt:NSMakePoint(200, 160)];
    [o pass:1.6];
    SLIM_CHECK(tips().part == segments);
    /* It is what the part draws as the tooltip is due that counts. */
    [o pointAt:kNowhere];
    [o pass:2];
    [o pointAt:NSMakePoint(160, 105)];
    [o pass:1];
    o.labels = @[ kLong, @"a", @"b", @"c" ];
    [o pass:0.6];
    SLIM_CHECK(tips().part == note);
    [o pointAt:kNowhere];
    [o pass:2];
    [o pointAt:NSMakePoint(160, 105)];
    [o pass:1];
    o.labels = @[ @"d", @"a", @"b", @"c" ];
    [o pass:0.6];
    SLIM_CHECK(idle());
    /* A field's text. */
    field.stringValue = @"it";
    [o pointAt:NSMakePoint(30, 180)];
    [o pass:1.6];
    SLIM_CHECK(idle());
    [o pointAt:kNowhere];
    field.stringValue = kLong;
    [o pointAt:NSMakePoint(30, 180)];
    [o pass:1.6];
    SLIM_CHECK(tips().part == field);
    list.tooltipAt = segments.tooltipAt = nil;
    finish(o);
}

static void cells_have_their_own(void) {
    TipOwner *o = [TipOwner new];
    [o giveEach:o.list];
    o.list.tooltipColumns = 5;
    [o pointAt:NSMakePoint(15, 20)];
    [o pass:1.6];
    SLIM_CHECK(tips().part == o.list && [o.asks isEqual:@[ @0 ]]);
    /* The next cell but one, in the same row, and one in the row below. */
    const NSRect was = tips().bubbleFrame;
    [o pointAt:NSMakePoint(55, 20)];
    [o pass:0.35];
    SLIM_CHECK([o.asks isEqual:(@[ @0, @2 ])] && !NSEqualRects(tips().bubbleFrame, was));
    [o pointAt:NSMakePoint(105, 40)];
    [o pass:0.35];
    SLIM_CHECK([o.asks isEqual:(@[ @0, @2, @9 ])]);
    slak_tooltip_choices c = slak_tooltip_native();
    c.place = (slak_tooltip_placement){.side = SLIM_SIDE_BOTTOM, .align = SLAK_TOOLTIP_START};
    o.surface.tooltipChoices = c;
    [o pointAt:NSMakePoint(75, 40)];
    [o pass:0.35];
    SLIM_CHECK_MSG(NSMinX(tips().bubbleFrame) == NSMinX(o.window.frame) + 70, "it stands against the cell");
    finish(o);
}

/* The pinned bubble is where the default placement has one with no pointer:
 * left edges level, 6 points below what is seen of its part. */
static BOOL stands_under(TipOwner *o, SlakPart *part) {
    const slim_rect b = part.box;
    const NSRect seen = NSIntersectionRect(NSMakeRect(b.x, b.y, b.w, b.h), o.view.visibleRect);
    const NSRect on = [o.window convertRectToScreen:[o.view convertRect:seen toView:nil]];
    const NSRect bubble = [tips() bubblePinnedTo:part];
    return !NSIsEmptyRect(bubble) && fabs(NSMinX(bubble) - NSMinX(on)) <= 0.5 &&
           fabs(NSMaxY(bubble) - (NSMinY(on) - 6)) <= 0.5 &&
           NSContainsRect([tips() windowPinnedTo:part].frame, bubble);
}

static void pinned_stands_through_everything(void) {
    TipOwner *o = [TipOwner new];
    slak_tooltip_choices c = slak_tooltip_native();
    c.delay_ms = SLAK_TOOLTIP_NEVER;
    o.button.tooltipChoices = c;
    [o standOnButton];
    SLIM_CHECK(idle());
    [o.button takeSurfaceTooltipChoices];
    [o pointAt:kNowhere];
    [o standOnButton];
    SLIM_CHECK(tips().part == o.button);
    o.button.tooltipChoices = c;
    o.button.pinnedTooltip = [o saying:@"Saving…"];
    NSWindow *w = [tips() windowPinnedTo:o.button];
    SLIM_CHECK_MSG(w.visible && w.alphaValue == 1 && stands_under(o, o.button), "at once, though Never is chosen");
    SLIM_CHECK_MSG(!tips().window, "the part's own makes way");
    SLIM_CHECK(w.ignoresMouseEvents && !w.canBecomeKeyWindow && o.window.firstResponder == o.view);
    SLIM_CHECK_MSG(w.parentWindow == o.window && w.level == o.window.level, "it is over its own window alone");
    [o pass:2];
    SLIM_CHECK_MSG(idle(), "and nothing runs while it stands");
    slak_test_press(o.view, [o event:NSEventTypeLeftMouseDown at:kButton], @[ [o event:NSEventTypeLeftMouseUp at:kButton] ]);
    SLIM_CHECK(w.visible);
    [NSApp sendEvent:key(o.window, @"x")];
    SLIM_CHECK(w.visible);
    o.view.appActiveOverride = @NO;
    [o pass:1];
    SLIM_CHECK(w.visible);
    o.view.appActiveOverride = @YES;
    /* An ordinary one beside it, and another pinned. */
    [o pointAt:kNowhere];
    [o pointAt:kOther];
    [o pass:1.6];
    SLIM_CHECK(tips().part == o.other && tips().window != w && w.visible);
    o.segments.pinnedTooltip = [o saying:@"Both"];
    SLIM_CHECK(stands_under(o, o.segments) && stands_under(o, o.button));
    /* What it holds changes. */
    const NSRect was = [tips() bubblePinnedTo:o.button];
    o.button.pinnedTooltip = [o saying:@"Saved every document"];
    SLIM_CHECK([tips() windowPinnedTo:o.button] == w && NSWidth([tips() bubblePinnedTo:o.button]) > NSWidth(was));
    /* Unpinned, it goes as any does, without lingering. */
    [o pointAt:kNowhere];
    [o pass:2];
    o.button.pinnedTooltip = nil;
    [o pass:0.35];
    SLIM_CHECK(w.visible && w.alphaValue > 0.4 && w.alphaValue < 0.6);
    [o pass:0.4];
    SLIM_CHECK(!w.visible && ![tips() windowPinnedTo:o.button] && stands_under(o, o.segments) && idle());
    o.segments.pinnedTooltip = [o saying:@""];
    SLIM_CHECK_MSG(!o.segments.pinnedTooltip, "one with nothing in it is none");
    [o pass:1];
    SLIM_CHECK(![tips() windowPinnedTo:o.segments]);
    finish(o);
}

static void pinned_follows_its_part(void) {
    TipOwner *o = [TipOwner new];
    o.button.pinnedTooltip = [o saying:@"Saving…"];
    NSWindow *w = [tips() windowPinnedTo:o.button];
    const NSUInteger draws = ((SlakView *)w.contentView).drawCount;
    [o.surface movePart:o.button to:(slim_point){40, 100}];
    SLIM_CHECK(stands_under(o, o.button) && NSMinX([tips() bubblePinnedTo:o.button]) == NSMinX(o.window.frame) + 40);
    [o.window setFrameOrigin:NSMakePoint(260, 340)];
    SLIM_CHECK_MSG(stands_under(o, o.button), "its window moved");
    [o.view setFrameOrigin:NSMakePoint(20, 10)];
    SLIM_CHECK_MSG(stands_under(o, o.button), "its view moved");
    SLIM_CHECK_MSG(((SlakView *)w.contentView).drawCount == draws, "moving it draws nothing");
    o.view.hidden = YES;
    SLIM_CHECK_MSG(![tips() windowPinnedTo:o.button], "hidden with its view");
    o.ui->theme = slim_theme_named("sloop");
    [o.surface updateTooltip];
    o.view.hidden = NO;
    SLIM_CHECK(stands_under(o, o.button));
    SLIM_CHECK_MSG(((SlakView *)w.contentView).drawCount > draws, "drawn in the theme it was given while hidden");
    /* Scrolled: along with its part, out of sight and back. */
    o.button.pinnedTooltip = nil;
    [o pass:1];
    [o.view removeFromSuperview];
    o.view.frame = NSMakeRect(0, 0, 300, 900);
    NSScrollView *scroll = [[NSScrollView alloc] initWithFrame:o.around.bounds];
    scroll.documentView = o.view;
    [o.around addSubview:scroll];
    o.button.pinnedTooltip = [o saying:@"Saving…"];
    const NSRect at = [tips() bubblePinnedTo:o.button];
    SLIM_CHECK(stands_under(o, o.button));
    [scroll.contentView scrollToPoint:NSMakePoint(0, 40)];
    [scroll reflectScrolledClipView:scroll.contentView];
    SLIM_CHECK(stands_under(o, o.button) && NSMinY([tips() bubblePinnedTo:o.button]) == NSMinY(at) + 40);
    [scroll.contentView scrollToPoint:NSMakePoint(0, 400)];
    [scroll reflectScrolledClipView:scroll.contentView];
    SLIM_CHECK_MSG(![tips() windowPinnedTo:o.button] && o.button.pinnedTooltip, "none of its part is seen");
    [scroll.contentView scrollToPoint:NSMakePoint(0, 0)];
    [scroll reflectScrolledClipView:scroll.contentView];
    SLIM_CHECK(stands_under(o, o.button));
    finish(o);
}

static void pinned_goes_with_its_part(void) {
    TipOwner *o = [TipOwner new];
    /* A field in a row goes with the row, and moves with it. */
    SlakPart *field = [o.surface addRowFieldWithId:24
                                              list:o.list
                                            offset:(slim_point){4, 0}
                                             width:60
                                                ui:o.ui
                                              look:(slim_text_field){0}];
    field.row = 2;
    field.pinnedTooltip = [o saying:@"Renaming…"];
    const NSRect was = [tips() bubblePinnedTo:field];
    SLIM_CHECK(stands_under(o, field));
    [o.list removeRowsAtIndexes:[NSIndexSet indexSetWithIndex:0]];
    SLIM_CHECK(stands_under(o, field) && NSMinY([tips() bubblePinnedTo:field]) == NSMinY(was) + 20);
    [o.list removeRowsAtIndexes:[NSIndexSet indexSetWithIndex:1]];
    SLIM_CHECK(!field.pinnedTooltip);
    [o pass:1];
    SLIM_CHECK(![tips() windowPinnedTo:field]);
    /* The window closing, and the view leaving it. */
    for (int leaves = 0; leaves < 2; leaves++) {
        o.button.pinnedTooltip = [o saying:@"Saving…"];
        NSWindow *w = [tips() windowPinnedTo:o.button];
        SLIM_CHECK(w.visible);
        if (leaves) {
            [o.view removeFromSuperview];
        } else {
            [o.window close];
        }
        SLIM_CHECK_MSG(!w.visible && !w.parentWindow && !o.button.pinnedTooltip && idle(), "at once");
        [o.window orderFrontRegardless];
    }
    /* Pinned in no window, it is there when there is one, which the view's
     * own report of being shown says. */
    o.view.windowVisibleOverride = nil;
    o.button.pinnedTooltip = [o saying:@"Saving…"];
    SLIM_CHECK(![tips() windowPinnedTo:o.button]);
    [o.around addSubview:o.view];
    SLIM_CHECK(stands_under(o, o.button));
    /* The surface let go. */
    NSWindow *w = [tips() windowPinnedTo:o.button];
    __weak SlakSurface *gone;
    @autoreleasepool {
        gone = o.surface;
        field = nil;
        o.list = o.button = o.other = o.segments = nil;
        o.surface = nil;
    }
    SLIM_CHECK(!gone && !w.visible && idle());
    finish(o);
}

const slim_test_case slak_tooltip_open_tests[] = {
    {"slak tooltip: it opens over the surface, which stays as it was", opens_over_the_surface},
    {"slak tooltip: the run loop opens and closes it", run_loop_opens_and_closes_it},
    {"slak tooltip: the pointer leaving, it lingers and fades", leaving_fades_it},
    {"slak tooltip: a neighbour's takes the window over, on any surface", neighbour_takes_the_window_over},
    {"slak tooltip: a press, a key and another app close it", acts_close_it},
    {"slak tooltip: its window and its view take it with them", window_and_view_take_it},
    {"slak tooltip: a surface let go with one waiting or open", surface_let_go},
    {"slak tooltip: a surface let go inside a press holds nothing", surface_let_go_in_a_press},
    {"slak tooltip: none stands beside a menu", menu_keeps_it_away},
    {"slak tooltip: a row and a segment have their own", rows_and_segments_have_their_own},
    {"slak tooltip: a row leaving takes its own", row_leaving_takes_its_own},
    {"slak tooltip: a scroll closes it", scroll_closes_it},
    {"slak tooltip: a disabled and a shown part have one", disabled_and_shown_parts_have_one},
    {"slak tooltip: what it holds changes while it stands", content_changes_while_it_stands},
    {"slak tooltip: the owner chooses, for the surface and a part", owner_chooses},
    {"slak tooltip: the keyboard's focus opens one when asked", keyboard_focus_opens_one_when_asked},
    {"slak tooltip: focus opens one on a surface new to an active app", focus_in_an_app_already_active},
    {"slak tooltip: only when what its part drew is cut off", only_when_cut_off},
    {"slak tooltip: each cell of a row has its own", cells_have_their_own},
    {"slak tooltip: a pinned one stands whatever would close another", pinned_stands_through_everything},
    {"slak tooltip: a pinned one follows its part", pinned_follows_its_part},
    {"slak tooltip: a pinned one goes with its part, its window or its surface", pinned_goes_with_its_part},
    {NULL, NULL},
};
