/*
 * test_slak_view.m — the slak host view, read without a window.
 *
 * Each case makes a view, gives it items, and reads what it holds: the
 * layer tree, which layers were drawn again after a change, what a point
 * hits, and the pixels a layer shows.
 */
#import <AppKit/AppKit.h>

#import "SlakView.h"
#import "slak_test_window.h"

#include "slim_test.h"

static const slim_color kGround = {0.1f, 0.1f, 0.1f, 1};

/* A plain box filling the item, in `color`, with id `boxId`. */
static SlakItem *box_item(slim_id itemId, CGRect frame, slim_id boxId, const slim_color *color) {
    return [[SlakItem alloc] initWithId:itemId
                                  frame:frame
                                  build:^(slim_display_list *list, float w, float h) {
                                    slim_quad q = {.rect = {0, 0, w, h},
                                                   .radii = slim_radius(6),
                                                   .fill = *color,
                                                   .fill_end = *color};
                                    slim_dl_quad(list, boxId, &q);
                                  }];
}

static SlakView *make_view(void) {
    SlakView *view = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, 200, 120)];
    view.scale = 2;
    view.background = kGround;
    /* Off screen in no window, as though in a visible one. */
    view.windowVisibleOverride = @YES;
    return view;
}

/* The straight-alpha RGBA of the pixel at (x, y) of a layer's contents. */
static bool layer_pixel(CALayer *layer, size_t x, size_t y, uint8_t rgba[4]) {
    CGImageRef image = (__bridge CGImageRef)layer.contents;
    if (!image || x >= CGImageGetWidth(image) || y >= CGImageGetHeight(image)) {
        return false;
    }
    uint8_t px[4] = {0};
    CGColorSpaceRef srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef ctx = CGBitmapContextCreate(px, 1, 1, 8, 4, srgb,
                                             (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
    CGColorSpaceRelease(srgb);
    /* Draw the image so that pixel (x, y), counted from the top, lands on
     * the one-pixel context. */
    CGContextDrawImage(ctx,
                       CGRectMake(-(CGFloat)x, -(CGFloat)(CGImageGetHeight(image) - 1 - y),
                                  CGImageGetWidth(image), CGImageGetHeight(image)),
                       image);
    CGContextRelease(ctx);
    memcpy(rgba, px, 4);
    return true;
}

/* Each item stands in a layer of its own, at its frame, in the items'
 * order, drawn at the view's scale; an item removed takes its layer. */
static void view_holds_a_layer_per_item(void) {
    static const slim_color red = {1, 0, 0, 1}, blue = {0, 0, 1, 1};
    SlakView *view = make_view();
    view.items = @[
        box_item(1, CGRectMake(10, 10, 60, 30), 11, &red),
        box_item(2, CGRectMake(10, 50, 60, 30), 12, &blue),
    ];
    NSArray<CALayer *> *layers = view.layer.sublayers;
    SLIM_CHECK(layers.count == 2);
    SLIM_CHECK(layers[0] == [view layerForItem:1] && layers[1] == [view layerForItem:2]);
    SLIM_CHECK_MSG(CGRectEqualToRect([view layerForItem:2].frame, CGRectMake(10, 50, 60, 30)),
                   "a layer stands at its item's frame");
    CGImageRef image = (__bridge CGImageRef)[view layerForItem:1].contents;
    SLIM_CHECK(image != NULL);
    SLIM_CHECK_MSG(CGImageGetWidth(image) == 120 && CGImageGetHeight(image) == 60,
                   "the layer is drawn at the view's scale");
    SLIM_CHECK([view layerForItem:1].contentsScale == 2);
    SLIM_CHECK(view.layer.geometryFlipped);

    uint8_t c[4];
    SLIM_CHECK(layer_pixel([view layerForItem:1], 60, 30, c));
    SLIM_CHECK_MSG(c[0] == 255 && c[1] == 0 && c[2] == 0 && c[3] == 255, "the box is drawn");
    SLIM_CHECK(layer_pixel([view layerForItem:1], 0, 0, c));
    SLIM_CHECK_MSG(c[0] == 26 && c[1] == 26 && c[2] == 26 && c[3] == 255,
                   "a rounded corner shows the ground, drawn under the item");

    view.items = @[ box_item(2, CGRectMake(10, 50, 60, 30), 12, &blue) ];
    SLIM_CHECK_MSG(view.layer.sublayers.count == 1 && [view layerForItem:1] == nil,
                   "an item removed takes its layer");
}

/* A mark that stands nowhere yet, an overlay of no size, is drawn once and
 * not again at each update, as a hidden focus ring is. */
static void view_leaves_an_empty_overlay_alone(void) {
    static const slim_color blue = {0, 0, 1, 1};
    SlakView *view = make_view();
    SlakItem *mark = box_item(3, CGRectZero, 13, &blue);
    mark.overlay = YES;
    view.items = @[ mark ];
    NSUInteger draws = [view drawCountForItem:3];
    [view update];
    [view update];
    SLIM_CHECK_MSG([view drawCountForItem:3] == draws, "an update draws nothing that did not change");
}

/* An update redraws only the item whose list changed; a moved item keeps
 * its drawing; a resized one and a new scale draw again. */
static void view_redraws_only_what_changed(void) {
    __block slim_color first = {1, 0, 0, 1};
    static const slim_color blue = {0, 0, 1, 1};
    SlakView *view = make_view();
    SlakItem *a = [[SlakItem alloc] initWithId:1
                                         frame:CGRectMake(0, 0, 80, 40)
                                         build:^(slim_display_list *list, float w, float h) {
                                           slim_quad q = {.rect = {0, 0, w, h},
                                                          .fill = first,
                                                          .fill_end = first};
                                           slim_dl_quad(list, 11, &q);
                                         }];
    SlakItem *b = box_item(2, CGRectMake(0, 50, 80, 40), 12, &blue);
    view.items = @[ a, b ];
    NSUInteger startA = [view drawCountForItem:1], startB = [view drawCountForItem:2];
    SLIM_CHECK_MSG(startA == 1 && startB == 1, "each item is drawn once to begin with");

    [view update];
    SLIM_CHECK_MSG([view drawCountForItem:1] == 1 && [view drawCountForItem:2] == 1,
                   "an update with nothing changed draws nothing");

    first = (slim_color){0, 1, 0, 1};
    double spent = view.drawSeconds;
    [view update];
    SLIM_CHECK_MSG([view drawCountForItem:1] == 2, "the changed item is drawn again");
    SLIM_CHECK_MSG([view drawCountForItem:2] == 1, "the unchanged item is not");
    SLIM_CHECK_MSG(view.drawSeconds > spent, "a draw is counted in the drawing time");
    uint8_t c[4];
    SLIM_CHECK(layer_pixel([view layerForItem:1], 10, 10, c));
    SLIM_CHECK_MSG(c[1] == 255 && c[0] == 0, "the layer shows the new state");

    b.frame = CGRectMake(90, 50, 80, 40);
    spent = view.drawSeconds;
    [view updateItem:2];
    SLIM_CHECK_MSG([view drawCountForItem:2] == 1, "a moved item is moved, not drawn");
    SLIM_CHECK_MSG(view.drawSeconds == spent, "a move adds nothing to the drawing time");
    SLIM_CHECK([view layerForItem:2].frame.origin.x == 90);

    b.frame = CGRectMake(90, 50, 100, 40);
    [view updateItem:2];
    SLIM_CHECK_MSG([view drawCountForItem:2] == 2, "a resized item is drawn again");

    view.scale = 1;
    SLIM_CHECK_MSG([view drawCountForItem:1] == 3 && [view drawCountForItem:2] == 3,
                   "a new scale draws every item again");
    SLIM_CHECK(view.drawCount == 6);
}

/* A point hits the topmost item and the topmost quad in it, by stable id. */
static void view_hit_tests_to_stable_ids(void) {
    static const slim_color grey = {0.5f, 0.5f, 0.5f, 1};
    SlakView *view = make_view();
    slim_id row = slim_id_child(slim_id_root(), "row");
    slim_id face = slim_id_child(row, "face");
    slim_id badge = slim_id_child(row, "badge");
    SlakItem *rowItem = [[SlakItem alloc]
        initWithId:row
             frame:CGRectMake(20, 20, 120, 30)
             build:^(slim_display_list *list, float w, float h) {
               slim_quad bg = {.rect = {0, 0, w, h}, .fill = grey, .fill_end = grey};
               slim_dl_quad(list, face, &bg);
               slim_quad pill = {.rect = {80, 5, 30, 20}, .radii = slim_radius(10)};
               slim_dl_quad(list, badge, &pill);
               slim_dl_text(list, slim_id_child(row, "label"), (slim_point){6, 20}, "system", 12,
                            400, grey, "Row");
             }];
    SlakItem *over = box_item(9, CGRectMake(130, 20, 40, 30), 99, &grey);
    view.items = @[ rowItem, over ];
    SLIM_CHECK_MSG([view idAtPoint:NSMakePoint(30, 35)] == face, "the row's face under its label");
    SLIM_CHECK_MSG([view idAtPoint:NSMakePoint(115, 35)] == badge, "the badge on the face");
    SLIM_CHECK_MSG([view idAtPoint:NSMakePoint(135, 35)] == 99, "the item on top wins");
    SLIM_CHECK_MSG([view itemAtPoint:NSMakePoint(135, 35)] == over, "and is the item hit");
    SLIM_CHECK_MSG([view idAtPoint:NSMakePoint(5, 5)] == 0, "outside every item is nothing");
    SLIM_CHECK_MSG([view itemAtPoint:NSMakePoint(5, 5)] == nil, "and no item");
}

/* The layer tree as Core Animation composites it, rendered with no window:
 * an item near the top of the view lands near the top, upright, its red top
 * half above its blue bottom half, on the view's ground. */
static void view_composites_upright(void) {
    static const slim_color red = {1, 0, 0, 1}, blue = {0, 0, 1, 1};
    SlakView *view = make_view();
    view.items = @[ [[SlakItem alloc] initWithId:1
                                           frame:CGRectMake(20, 10, 40, 40)
                                           build:^(slim_display_list *list, float w, float h) {
                                             slim_quad top = {.rect = {0, 0, w, h / 2},
                                                              .fill = red,
                                                              .fill_end = red};
                                             slim_quad bottom = {.rect = {0, h / 2, w, h / 2},
                                                                 .fill = blue,
                                                                 .fill_end = blue};
                                             slim_dl_quad(list, 11, &top);
                                             slim_dl_quad(list, 12, &bottom);
                                           }] ];
    size_t w = 200, h = 120;
    uint8_t *px = calloc(w * h * 4, 1);
    CGColorSpaceRef srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef ctx = CGBitmapContextCreate(px, w, h, 8, w * 4, srgb,
                                             (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
    CGColorSpaceRelease(srgb);
    view.layer.bounds = CGRectMake(0, 0, w, h);
    /* `renderInContext:` draws in the root layer's own space, which is
     * y down because the root is geometry-flipped; the context is turned
     * to match, so its first row is the top of the view as the window
     * shows it. */
    CGContextTranslateCTM(ctx, 0, h);
    CGContextScaleCTM(ctx, 1, -1);
    [view.layer renderInContext:ctx];
    CGContextRelease(ctx);
    /* The bitmap's first row is the top of the picture. */
    const uint8_t *upper = px + (20 * w + 40) * 4;  /* 10pt into the item */
    const uint8_t *lower = px + (40 * w + 40) * 4;  /* 30pt into the item */
    const uint8_t *ground = px + (100 * w + 150) * 4;
    /* Where the red and the blue fell down column 40, for a failure to say. */
    int red_from = -1, blue_from = -1;
    for (size_t y = 0; y < h; y++) {
        const uint8_t *p = px + (y * w + 40) * 4;
        if (red_from < 0 && p[0] == 255 && p[2] == 0) red_from = (int)y;
        if (blue_from < 0 && p[2] == 255 && p[0] == 0) blue_from = (int)y;
    }
    static char msg[160];
    snprintf(msg, sizeof(msg),
             "the item's top half is red, at the top: red from row %d, blue from row %d", red_from,
             blue_from);
    bool ok = upper[0] == 255 && upper[2] == 0;
    bool ok_lower = lower[2] == 255 && lower[0] == 0;
    bool ok_ground = ground[0] == 26 && ground[3] == 255;
    free(px);
    SLIM_CHECK_MSG(ok, msg);
    SLIM_CHECK_MSG(ok_lower, "its bottom half is blue, below it");
    SLIM_CHECK_MSG(ok_ground, "the rest of the view is its ground");
}

/* What a view handed its surface, in order. */
@interface SlakInputRecorder : NSObject <SlakViewInput>
@property(nonatomic, strong) NSMutableArray<NSString *> *calls;
@end

@implementation SlakInputRecorder
- (instancetype)init {
    if ((self = [super init])) {
        _calls = [NSMutableArray array];
    }
    return self;
}
- (void)slakView:(SlakView *)view mouse:(SlakMousePhase)phase at:(NSPoint)point {
    (void)view;
    [_calls addObject:[NSString stringWithFormat:@"mouse %ld x=%g", (long)phase, point.x]];
}
- (void)slakView:(SlakView *)view focusEnteredBackward:(BOOL)backward byKeyboard:(BOOL)byKeyboard {
    (void)view;
    [_calls addObject:[NSString stringWithFormat:@"enter back=%d kbd=%d", backward, byKeyboard]];
}
- (void)slakViewFocusLeft:(SlakView *)view {
    (void)view;
    [_calls addObject:@"left"];
}
- (BOOL)slakView:(SlakView *)view tabBackward:(BOOL)backward {
    (void)view;
    [_calls addObject:[NSString stringWithFormat:@"tab back=%d", backward]];
    return YES;
}
- (BOOL)slakView:(SlakView *)view command:(slak_command)command {
    (void)view;
    [_calls addObject:[NSString stringWithFormat:@"command %d", (int)command]];
    return YES;
}
@end

static NSEvent *key_event(NSString *chars, NSEventModifierFlags flags) {
    return [NSEvent keyEventWithType:NSEventTypeKeyDown
                            location:NSZeroPoint
                       modifierFlags:flags
                           timestamp:0
                        windowNumber:0
                             context:nil
                          characters:chars
         charactersIgnoringModifiers:chars
                           isARepeat:NO
                             keyCode:0];
}

static NSEvent *mouse_event(NSEventType type, NSPoint at) {
    return [NSEvent mouseEventWithType:type
                              location:at
                         modifierFlags:0
                             timestamp:0
                          windowNumber:0
                               context:nil
                           eventNumber:0
                            clickCount:1
                              pressure:1];
}

/* The view hands its surface the pointer, the keyboard's arrival and
 * departure, and the commands the key binding table makes of each key: Tab
 * and Shift-Tab apart from the rest, a space as activation, and nothing of
 * a letter or of Return, which no surface takes. It asks AppKit for no
 * focus ring of its own. */
static void view_routes_pointer_and_keys(void) {
    SlakView *view = make_view();
    SlakInputRecorder *rec = [SlakInputRecorder new];
    view.input = rec;
    SLIM_CHECK(view.focusRingType == NSFocusRingTypeNone);
    SLIM_CHECK(view.acceptsFirstResponder && view.canBecomeKeyView);

    [view becomeFirstResponder];
    SLIM_CHECK(view.focused);
    [view keyDown:key_event(@"\t", 0)];
    [view keyDown:key_event([NSString stringWithFormat:@"%C", (unichar)NSBackTabCharacter],
                            NSEventModifierFlagShift)];
    [view keyDown:key_event(@"j", 0)];
    [view keyDown:key_event(@"\r", 0)];
    [view keyDown:key_event([NSString stringWithFormat:@"%C", (unichar)NSDownArrowFunctionKey],
                            NSEventModifierFlagFunction | NSEventModifierFlagNumericPad)];
    [view mouseDown:mouse_event(NSEventTypeLeftMouseDown, NSMakePoint(30, 40))];
    [view mouseDragged:mouse_event(NSEventTypeLeftMouseDragged, NSMakePoint(31, 40))];
    [view mouseUp:mouse_event(NSEventTypeLeftMouseUp, NSMakePoint(32, 40))];
    [view resignFirstResponder];
    SLIM_CHECK(!view.focused);

    NSArray<NSString *> *want = @[
        @"enter back=0 kbd=0", @"tab back=0", @"tab back=1",
        [NSString stringWithFormat:@"command %d", (int)SLAK_COMMAND_DOWN],
        [NSString stringWithFormat:@"mouse %ld x=30", (long)SlakMouseDown],
        [NSString stringWithFormat:@"mouse %ld x=31", (long)SlakMouseDragged],
        [NSString stringWithFormat:@"mouse %ld x=32", (long)SlakMouseUp], @"left"
    ];
    static char msg[512];
    snprintf(msg, sizeof msg, "the surface heard: %s",
             [rec.calls componentsJoinedByString:@" | "].UTF8String);
    SLIM_CHECK_MSG([rec.calls isEqualToArray:want], msg);
}

/* A window that notes each key that reaches it, as the reference's does. */
@interface SlakKeyWindow : NSWindow
@property(nonatomic) NSUInteger keys;
@end

@implementation SlakKeyWindow
- (void)keyDown:(NSEvent *)event {
    self.keys++;
    [super keyDown:event];
}
@end

/* A space is no control's key. A native control's keyDown: passes it up,
 * and the window sends performClick: to its first responder, which for a
 * table sends nothing (R8) and for a button presses it (R9-kbd). The view
 * does the same: the key reaches the window, and the surface hears the
 * activation the window's performClick: makes of it. */
static void view_passes_space_to_its_window(void) {
    SlakView *view = make_view();
    SlakInputRecorder *rec = [SlakInputRecorder new];
    view.input = rec;
    SlakKeyWindow *window = [[SlakKeyWindow alloc] initWithContentRect:NSMakeRect(0, 0, 200, 120)
                                                             styleMask:NSWindowStyleMaskBorderless
                                                               backing:NSBackingStoreBuffered
                                                                 defer:YES];
    window.releasedWhenClosed = NO;
    [window.contentView addSubview:view];
    [window makeFirstResponder:view];
    slak_test_key_window(view);
    [rec.calls removeAllObjects];

    [view keyDown:key_event(@" ", 0)];
    SLIM_CHECK_MSG(window.keys == 1, "Space reaches the window");
    NSArray<NSString *> *want = @[ [NSString stringWithFormat:@"command %d", (int)SLAK_COMMAND_ACTIVATE] ];
    static char msg[512];
    snprintf(msg, sizeof msg, "and the surface hears its performClick: as activation: %s",
             [rec.calls componentsJoinedByString:@" | "].UTF8String);
    SLIM_CHECK_MSG([rec.calls isEqualToArray:want], msg);

    [view keyDown:key_event([NSString stringWithFormat:@"%C", (unichar)NSDownArrowFunctionKey],
                            NSEventModifierFlagFunction | NSEventModifierFlagNumericPad)];
    SLIM_CHECK_MSG(window.keys == 1, "an arrow the surface takes stays in the view");
    [view removeFromSuperview];
    [window close];
}

/* Nothing is drawn while the view is not shown: a change is owed, and the
 * return draws it once. Hidden or occluded, the bitmaps are kept; out of
 * its window, the view holds none, and arriving in one draws them again. */
static void view_draws_nothing_unseen(void) {
    __block slim_color fill = {1, 0, 0, 1};
    static const slim_color blue = {0, 0, 1, 1};
    SlakView *view = make_view();
    SlakItem *a = [[SlakItem alloc] initWithId:1
                                         frame:CGRectMake(0, 0, 80, 40)
                                         build:^(slim_display_list *list, float w, float h) {
                                           slim_quad q = {.rect = {0, 0, w, h}, .fill = fill, .fill_end = fill};
                                           slim_dl_quad(list, 11, &q);
                                         }];
    SlakItem *b = box_item(2, CGRectMake(0, 50, 80, 40), 12, &blue);
    view.items = @[ a, b ];
    NSUInteger draws = view.drawCount;
    SLIM_CHECK(draws == 2 && view.holdsBitmaps);

    view.hidden = YES;
    fill = (slim_color){0, 1, 0, 1};
    [view update];
    [view updateItem:1];
    SLIM_CHECK_MSG(view.drawCount == draws, "hidden, a change draws nothing");
    SLIM_CHECK_MSG(view.holdsBitmaps, "and the bitmaps are kept");
    view.hidden = NO;
    SLIM_CHECK_MSG(view.drawCount == draws + 1 && [view drawCountForItem:1] == 2 &&
                       [view drawCountForItem:2] == 1,
                   "shown again, the changed item is drawn once and no other");

    view.windowVisibleOverride = @NO;
    fill = (slim_color){1, 1, 0, 1};
    [view updateItem:1];
    SLIM_CHECK_MSG(view.drawCount == draws + 1 && view.holdsBitmaps, "occluded, the same");
    view.windowVisibleOverride = @YES;
    SLIM_CHECK(view.drawCount == draws + 2);
    [view update];
    SLIM_CHECK_MSG(view.drawCount == draws + 2, "and nothing is owed after");

    view.windowVisibleOverride = nil;
    NSWindow *window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 200, 120)
                                                   styleMask:NSWindowStyleMaskBorderless
                                                     backing:NSBackingStoreBuffered
                                                       defer:YES];
    window.releasedWhenClosed = NO;
    [window.contentView addSubview:view];
    SLIM_CHECK_MSG(view.litFacts.shown && view.holdsBitmaps,
                   "in a window that has not reported its occlusion, the view is shown");
    [view removeFromSuperview];
    SLIM_CHECK_MSG(!view.holdsBitmaps && !view.litFacts.shown, "out of its window, it holds no bitmap");
    NSUInteger before = view.drawCount;
    [window.contentView addSubview:view];
    SLIM_CHECK_MSG(view.holdsBitmaps && view.drawCount == before + 2, "arriving, each item is drawn again");
    [view removeFromSuperview];
    [window close];
}

/* The view is opaque only while its ground is, and its scale is its
 * window's alone: arriving, it draws once, at the window's scale. */
static void view_takes_its_window_scale_and_ground(void) {
    static const slim_color blue = {0, 0, 1, 1};
    SlakView *view = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, 200, 120)];
    SLIM_CHECK_MSG(view.scale == 1, "out of a window, no screen's scale is guessed");
    SLIM_CHECK_MSG(!view.isOpaque, "a clear ground is not opaque");
    view.background = kGround;
    SLIM_CHECK_MSG(view.isOpaque, "an opaque ground is");
    view.items = @[ box_item(1, CGRectMake(0, 0, 80, 40), 11, &blue), box_item(2, CGRectMake(0, 50, 80, 40), 12, &blue) ];
    SLIM_CHECK_MSG(view.drawCount == 0, "in no window, nothing is drawn");

    NSWindow *window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 200, 120)
                                                   styleMask:NSWindowStyleMaskBorderless
                                                     backing:NSBackingStoreBuffered
                                                       defer:YES];
    window.releasedWhenClosed = NO;
    [window.contentView addSubview:view];
    SLIM_CHECK_MSG(view.scale == window.backingScaleFactor, "arriving, the scale is the window's");
    SLIM_CHECK_MSG(view.drawCount == 2, "and each item is drawn once, at it");
    SLIM_CHECK([view layerForItem:1].contentsScale == window.backingScaleFactor);
    [view removeFromSuperview];
    [window close];
}

const slim_test_case slak_view_tests[] = {
    {"slak view: each item stands in a layer of its own", view_holds_a_layer_per_item},
    {"slak view: an update redraws only what changed", view_redraws_only_what_changed},
    {"slak view: an empty overlay is not drawn again", view_leaves_an_empty_overlay_alone},
    {"slak view: a point hit-tests to a stable id", view_hit_tests_to_stable_ids},
    {"slak view: the layer tree composites upright at the items' frames", view_composites_upright},
    {"slak view: the pointer and the keys reach the surface", view_routes_pointer_and_keys},
    {"slak view: a space goes up to the window, which sends performClick:", view_passes_space_to_its_window},
    {"slak view: nothing is drawn that nobody can see", view_draws_nothing_unseen},
    {"slak view: its scale is its window's and its opacity its ground's", view_takes_its_window_scale_and_ground},
    {NULL, NULL},
};
