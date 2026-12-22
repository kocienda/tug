/*
 * test_slak_surface.m — a slak surface's parts, stops and state, driven
 * without a window.
 *
 * Each part is drawn as one quad whose colour says its look, so a change of
 * look changes the part's list and a redraw can be counted; what each part
 * was last drawn with is kept, so the look itself can be read.
 */
#import <AppKit/AppKit.h>

#import "SlakSurface.h"
#import "SlakSurfaceRows.h"
#import "SlakView.h"
#import "SlakViewTrace.h"
#import "slak_test_press.h"
#import "slak_test_window.h"

#include "slak_input.h"
#include "slim_test.h"

static slim_id test_root(void) {
    return slim_id_child(slim_id_root(), "surface-test");
}

static slim_id part_id(const char *name) {
    return slim_id_child(test_root(), name);
}

/* What each item was last drawn with, by item id. */
static NSMutableDictionary<NSNumber *, NSValue *> *g_looks;

static SlakLook last_look(slim_id itemId) {
    SlakLook look = {0};
    [g_looks[@(itemId)] getValue:&look];
    return look;
}

/* A drawer of `w` × `h` quads whose colour carries the look. */
static SlakPartDraw quad_drawer(float w, float h) {
    return ^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
      g_looks[@(itemId)] = [NSValue valueWithBytes:&look objCType:@encode(SlakLook)];
      float r = look.pointer == SLIM_POINTER_HOVER ? 0.5f : look.pointer == SLIM_POINTER_ACTIVE ? 1.0f : 0;
      float g = look.on ? 1.0f : 0;
      float b = (float)(look.selected + 1) / 16.0f + (float)(look.hovered + 1) / 64.0f;
      float a = look.enabled ? 1.0f : 0.5f;
      slim_color c = slim_rgba(r, g, b, a);
      slim_quad q = {.rect = {origin.x, origin.y, w, h}, .radii = slim_radius(4), .fill = c, .fill_end = c};
      slim_dl_quad(list, itemId, &q);
      return q.rect;
    };
}

static NSEvent *key_event_with(unichar key, NSEventModifierFlags extra) {
    NSString *chars = [NSString stringWithFormat:@"%C", key];
    NSEventModifierFlags flags = key >= 0xF700 ? NSEventModifierFlagFunction | NSEventModifierFlagNumericPad : 0;
    flags |= extra;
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

static NSEvent *key_event(unichar key) {
    return key_event_with(key, 0);
}

static void press_key(SlakView *view, unichar key) {
    [view keyDown:key_event(key)];
}

/* Shift-Tab, as the keyboard sends it: the back-tab character, shifted. */
static void press_shift_tab(SlakView *view) {
    [view keyDown:key_event_with(NSBackTabCharacter, NSEventModifierFlagShift)];
}

static NSEvent *mouse_event(SlakView *view, NSEventType type, NSPoint point, NSInteger clicks,
                            NSEventModifierFlags flags);

/* A single click through the view's own `mouseDown:` and its tracking loop,
 * as AppKit's dispatch and a person's release make one. */
static void click(SlakSurface *surface, NSPoint at) {
    SlakView *view = surface.view;
    SLIM_CHECK(slak_test_press(view, mouse_event(view, NSEventTypeLeftMouseDown, at, 1, 0),
                               @[ mouse_event(view, NSEventTypeLeftMouseUp, at, 1, 0) ]));
}

static NSPoint middle(slim_rect r) {
    return NSMakePoint(r.x + r.w / 2, r.y + r.h / 2);
}

/* A list's data source of `rows` rows, which counts the times it is asked. */
@interface TestRows : NSObject <SlakListDataSource>
@property(nonatomic) int rows;
@property(nonatomic) int asked;
+ (instancetype)rows:(int)rows;
@end

@implementation TestRows

+ (instancetype)rows:(int)rows {
    TestRows *source = [TestRows new];
    source.rows = rows;
    return source;
}

- (int)numberOfRowsInSlakList:(SlakPart *)list {
    (void)list;
    self.asked += 1;
    return self.rows;
}

@end

/* A surface of a button, a toggle, three segments, a shown badge and a list
 * of `rows` rows, in that order. */
typedef struct {
    SlakSurface *surface;
    SlakPart *button, *toggle, *segments, *badge, *list;
    TestRows *rows;
} fixture;

/* A test's view stands in a window that is visible and key in an active
 * app, which no test process has. */
static void light(SlakView *view) {
    view.appActiveOverride = @YES;
    view.windowKeyOverride = @YES;
    view.windowVisibleOverride = @YES;
}

static fixture make_fixture(int rows) {
    g_looks = [NSMutableDictionary dictionary];
    SlakView *view = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, 400, 600)];
    view.scale = 2;
    view.fullKeyboardAccessOverride = @YES;
    light(view);
    fixture f;
    f.surface = [[SlakSurface alloc] initWithView:view root:test_root()];
    f.button = [f.surface addPart:SlakPartMomentary id:part_id("button") at:(slim_point){20, 20} draw:quad_drawer(60, 24)];
    f.toggle = [f.surface addPart:SlakPartToggle id:part_id("toggle") at:(slim_point){100, 20} draw:quad_drawer(60, 24)];
    f.segments = [f.surface addSegments:3 id:part_id("segments") at:(slim_point){20, 60} draw:quad_drawer(90, 24)];
    f.badge = [f.surface addPart:SlakPartShown id:part_id("badge") at:(slim_point){140, 60} draw:quad_drawer(40, 20)];
    f.list = [f.surface addListWithId:part_id("list") at:(slim_point){20, 100} width:200 draw:quad_drawer(200, 20)];
    f.rows = [TestRows rows:rows];
    f.list.dataSource = f.rows;
    [f.surface refresh];
    return f;
}

static slim_id row_id(fixture f, int i) {
    return slim_id_index(f.list.partId, (uint32_t)i);
}

/* Each part is measured once as it is added, a list's rows tile its box,
 * and the view holds one item for each part and each row, with the two
 * marks over them, hidden. */
static void surface_lays_out_its_parts(void) {
    fixture f = make_fixture(5);
    SlakView *view = f.surface.view;
    SLIM_CHECK(f.surface.parts.count == 5);
    SLIM_CHECK_MSG(f.button.box.w == 60 && f.button.box.h == 24, "a part's box is the box it drew");
    SLIM_CHECK_MSG(f.list.box.w == 200 && f.list.box.h == 100 && f.list.count == 5,
                   "a list's box holds every row");
    SLIM_CHECK_MSG(view.items.count == 4 + 2 && view.rowItems.count == 5,
                   "an item per part and the two marks, and a row item per row in view");
    CALayer *row3 = [view layerForItem:row_id(f, 3)];
    SLIM_CHECK_MSG(row3 && row3.frame.origin.y == 160 && row3.frame.size.height == 20,
                   "row 3 stands three rows down the list, with no margin");
    CALayer *button = [view layerForItem:f.button.partId];
    SLIM_CHECK_MSG(CGRectEqualToRect(button.frame, CGRectMake(14, 14, 72, 36)),
                   "a control's item has room around its box");
    SLIM_CHECK([view layerForItem:f.surface.ringId].hidden);
    SLIM_CHECK([view layerForItem:f.surface.caretId].hidden);
    SLIM_CHECK_MSG(f.button.enabled && f.button.tag == 0 && f.list.selected == -1,
                   "a part starts enabled, tagged 0, with nothing selected");
    SLIM_CHECK_MSG(f.button.showsKeyPress && f.toggle.showsKeyPress && f.segments.showsKeyPress &&
                       !f.list.showsKeyPress,
                   "push, toggle and segmented parts show a key's press, as native's performClick: does (R32)");
}

/* Hovering a row draws that row; moving on draws the row left and the row
 * reached, and no other item. A shown part takes no hover. */
static void surface_redraws_only_what_changed(void) {
    fixture f = make_fixture(40);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    NSUInteger total = view.drawCount;
    [s slakView:view mouse:SlakMouseMoved at:middle([s boxOf:f.list row:2])];
    SLIM_CHECK_MSG(view.drawCount == total + 1, "hovering a row draws that row alone");
    SLIM_CHECK(last_look(row_id(f, 2)).pointer == SLIM_POINTER_HOVER);
    [s slakView:view mouse:SlakMouseMoved at:middle([s boxOf:f.list row:3])];
    SLIM_CHECK_MSG(view.drawCount == total + 3, "moving a row on draws the row left and the row reached");
    SLIM_CHECK(last_look(row_id(f, 2)).pointer == SLIM_POINTER_REST);
    [s slakView:view mouse:SlakMouseMoved at:middle(f.badge.box)];
    SLIM_CHECK_MSG(s.hoveredPart == nil && view.drawCount == total + 4,
                   "a shown part takes no hover; the row left redraws");
    NSUInteger before = view.drawCount;
    [s refresh];
    SLIM_CHECK_MSG(view.drawCount == before, "a refresh with nothing changed draws nothing");
}

/* A click does what the part's kind says: a push button changes nothing, a
 * toggle flips, a segmented control selects the segment under the release,
 * a list selects the row; and a list's selection redraws the two rows it
 * touches. */
static void surface_activates_by_kind(void) {
    fixture f = make_fixture(10);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    click(s, middle(f.button.box));
    SLIM_CHECK(!f.button.on && f.button.selected == -1);
    click(s, middle(f.toggle.box));
    SLIM_CHECK_MSG(f.toggle.on && last_look(f.toggle.partId).on, "a click flips a toggle");
    click(s, middle(f.toggle.box));
    SLIM_CHECK(!f.toggle.on);
    click(s, middle([s boxOf:f.segments segment:2]));
    SLIM_CHECK_MSG(f.segments.selected == 2 && last_look(f.segments.partId).selected == 2,
                   "a click selects the segment under it");
    click(s, middle([s boxOf:f.list row:4]));
    SLIM_CHECK_MSG(f.list.selected == 4 && last_look(row_id(f, 4)).selected == 4,
                   "a click selects the row under it");
    NSUInteger row4 = [view drawCountForItem:row_id(f, 4)];
    NSUInteger row6 = [view drawCountForItem:row_id(f, 6)];
    NSUInteger row5 = [view drawCountForItem:row_id(f, 5)];
    click(s, middle([s boxOf:f.list row:6]));
    SLIM_CHECK_MSG(last_look(row_id(f, 4)).selected == -1 && [view drawCountForItem:row_id(f, 4)] > row4 &&
                       [view drawCountForItem:row_id(f, 6)] > row6 && [view drawCountForItem:row_id(f, 5)] == row5,
                   "the selection redraws the row it left and the row it reached, and no other");
}

/* A press dragged off its part and released elsewhere does nothing. One
 * released over a different segment of the same control selects that
 * segment where the running system's segmented control follows the pointer
 * (26 and later), and does nothing where its press stays with the segment it
 * began on (15), selecting that one when dragged back to it (R12). */
static void surface_release_decides(void) {
    fixture f = make_fixture(4);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    [s slakView:view mouse:SlakMouseDown at:middle(f.toggle.box)];
    SLIM_CHECK_MSG(s.pressedPart == f.toggle && last_look(f.toggle.partId).pointer == SLIM_POINTER_ACTIVE,
                   "a press shows active");
    [s slakView:view mouse:SlakMouseDragged at:NSMakePoint(390, 590)];
    SLIM_CHECK_MSG(last_look(f.toggle.partId).pointer == SLIM_POINTER_REST, "dragged off, it lets go of its look");
    [s slakView:view mouse:SlakMouseUp at:NSMakePoint(390, 590)];
    SLIM_CHECK_MSG(!f.toggle.on && s.pressedPart == nil, "a release off its part does nothing");

    bool follows =
        slak_segment_press_follows_pointer((int)NSProcessInfo.processInfo.operatingSystemVersion.majorVersion);
    int before = f.segments.selected;
    SLIM_CHECK_MSG(before != 1 && before != 2, "the control starts on neither segment the presses reach");
    [s slakView:view mouse:SlakMouseDown at:middle([s boxOf:f.segments segment:0])];
    SLIM_CHECK_MSG(last_look(f.segments.partId).pressed == 0, "the press draws its segment pressed (R32)");
    [s slakView:view mouse:SlakMouseDragged at:middle([s boxOf:f.segments segment:1])];
    if (!follows) {
        SLIM_CHECK_MSG(last_look(f.segments.partId).pointer == SLIM_POINTER_REST &&
                           last_look(f.segments.partId).pressed == -1,
                       "on 15, over another segment the press lets go of its look");
    } else {
        SLIM_CHECK_MSG(last_look(f.segments.partId).pressed == 1,
                       "on 26 and later, the pressed look follows the pointer to another segment");
    }
    [s slakView:view mouse:SlakMouseDragged at:NSMakePoint(390, 590)];
    SLIM_CHECK_MSG(last_look(f.segments.partId).pressed == -1, "dragged off the control, no segment is pressed");
    [s slakView:view mouse:SlakMouseDragged at:middle([s boxOf:f.segments segment:1])];
    [s slakView:view mouse:SlakMouseUp at:middle([s boxOf:f.segments segment:1])];
    if (follows) {
        SLIM_CHECK_MSG(f.segments.selected == 1, "a press released over another segment selects it");
    } else {
        SLIM_CHECK_MSG(f.segments.selected == before, "on 15, a press released over another segment does nothing");
        SLIM_CHECK_MSG(last_look(f.segments.partId).pressed == -1, "released, no segment is pressed");
        [s slakView:view mouse:SlakMouseDown at:middle([s boxOf:f.segments segment:2])];
        [s slakView:view mouse:SlakMouseDragged at:middle([s boxOf:f.segments segment:1])];
        [s slakView:view mouse:SlakMouseDragged at:middle([s boxOf:f.segments segment:2])];
        [s slakView:view mouse:SlakMouseUp at:middle([s boxOf:f.segments segment:2])];
        SLIM_CHECK_MSG(f.segments.selected == 2, "on 15, dragged back to its own segment, the press selects it");
    }
}

/* A switch pressed and released off it is left on the side of its track's
 * middle the pointer is, sending its action only when that changes it; a
 * toggle button released off it changes nothing (R33). */
static void surface_switch_released_off_it(void) {
    fixture f = make_fixture(4);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    NSPoint press = middle(f.toggle.box);
    float mid = f.toggle.box.x + 20;
    NSPoint left = NSMakePoint(mid - 15, f.toggle.box.y - 10), right = NSMakePoint(mid + 30, f.toggle.box.y - 10);

    [s slakView:view mouse:SlakMouseDown at:press];
    [s slakView:view mouse:SlakMouseDragged at:right];
    [s slakView:view mouse:SlakMouseUp at:right];
    SLIM_CHECK_MSG(!f.toggle.on, "a toggle button released off it changes nothing");

    f.toggle.slideWidth = 40;
    [s slakView:view mouse:SlakMouseDown at:press];
    [s slakView:view mouse:SlakMouseDragged at:left];
    [s slakView:view mouse:SlakMouseUp at:left];
    SLIM_CHECK_MSG(!f.toggle.on, "off, released left of the middle, it stays off");
    [s slakView:view mouse:SlakMouseDown at:press];
    [s slakView:view mouse:SlakMouseDragged at:right];
    [s slakView:view mouse:SlakMouseUp at:right];
    SLIM_CHECK_MSG(f.toggle.on, "released right of the middle, it turns on");
    [s slakView:view mouse:SlakMouseDown at:press];
    [s slakView:view mouse:SlakMouseDragged at:right];
    [s slakView:view mouse:SlakMouseUp at:right];
    SLIM_CHECK_MSG(f.toggle.on, "on, released right of the middle, it stays on");
    [s slakView:view mouse:SlakMouseDown at:press];
    [s slakView:view mouse:SlakMouseDragged at:left];
    [s slakView:view mouse:SlakMouseUp at:left];
    SLIM_CHECK_MSG(!f.toggle.on, "released left of the middle, it turns off");
}

/* A disabled part takes no hover, no press and no stop, and is drawn with
 * its look saying so; enabled again, it takes all three. */
static void surface_leaves_a_disabled_part_alone(void) {
    fixture f = make_fixture(4);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    f.toggle.enabled = NO;
    [s refresh];
    SLIM_CHECK_MSG(!last_look(f.toggle.partId).enabled, "a disabled part is drawn disabled");
    [s slakView:view mouse:SlakMouseMoved at:middle(f.toggle.box)];
    SLIM_CHECK_MSG(s.hoveredPart == nil && last_look(f.toggle.partId).pointer == SLIM_POINTER_REST,
                   "a disabled part takes no hover");
    click(s, middle(f.toggle.box));
    SLIM_CHECK_MSG(!f.toggle.on, "a disabled part takes no press");

    [view becomeFirstResponder];
    press_key(view, '\t');
    SLIM_CHECK(s.keyPart == f.button);
    press_key(view, '\t');
    SLIM_CHECK_MSG(s.keyPart == f.segments, "Tab steps over a disabled part, and a shown one");
    press_key(view, '\t');
    SLIM_CHECK_MSG(s.keyPart == f.list, "a shown part is no stop");

    f.toggle.enabled = YES;
    [s refresh];
    click(s, middle(f.toggle.box));
    SLIM_CHECK_MSG(f.toggle.on, "enabled again, it takes a press");
}

/* With Keyboard navigation off, Tab reaches the list alone, and a surface
 * of controls alone is no key view. */
static void surface_stops_follow_the_setting(void) {
    fixture f = make_fixture(4);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    view.fullKeyboardAccessOverride = @NO;
    [view becomeFirstResponder];
    press_key(view, '\t');
    SLIM_CHECK_MSG(s.keyPart == f.list, "with the setting off, Tab goes past every control to the list");
    SLIM_CHECK_MSG(![s slakView:view tabBackward:NO] && ![s slakView:view tabBackward:YES],
                   "and the list is the only stop: Tab either way leaves the view");
    SLIM_CHECK_MSG([s slakViewHasKeyStop:view], "a surface with a list has a stop");
    f.list.enabled = NO;
    SLIM_CHECK_MSG(![s slakViewHasKeyStop:view], "controls alone, with the setting off, are no stop");
    view.fullKeyboardAccessOverride = @YES;
    SLIM_CHECK_MSG([s slakViewHasKeyStop:view], "with it on, they are");
}

/* A window that opens on the view gives the keyboard to its first stop, as
 * a window opening on a table makes the table its key view, so the first
 * Tab goes on from there; nothing is marked. A click on the view, or a view
 * that is not the window's initial first responder, takes no stop. */
static void surface_window_opens_on_the_first_stop(void) {
    fixture f = make_fixture(4);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    view.fullKeyboardAccessOverride = @YES;
    NSWindow *window = slak_test_key_window(view);
    CALayer *ring = [view layerForItem:s.ringId];
    [view becomeFirstResponder];
    SLIM_CHECK_MSG(s.keyPart == nil, "a view the window was not opened on takes no stop");
    [view resignFirstResponder];
    window.initialFirstResponder = view;
    [view becomeFirstResponder];
    SLIM_CHECK_MSG(s.keyPart == f.button && ring.hidden && !s.byKeyboard,
                   "the window opened on the view: the first stop holds the keyboard, unmarked");
    press_key(view, '\t');
    SLIM_CHECK_MSG(s.keyPart == f.toggle, "and the first Tab goes on from it");
}

/* Typed text with no stop yet goes to the first stop, and moves the
 * keyboard there only when that stop is a list that takes it: on a surface
 * whose first stop is the button, a letter leaves the keyboard where it was
 * (on no part), and with the list as the first stop it moves there. */
static void surface_typed_text_moves_no_stop_it_cannot_use(void) {
    fixture f = make_fixture(4);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    view.fullKeyboardAccessOverride = @YES;
    SLIM_CHECK(s.keyPart == nil);
    SLIM_CHECK_MSG(![s slakView:view typed:@"r" key:nil], "the button takes no text");
    SLIM_CHECK_MSG(s.keyPart == nil, "and the keyboard is not moved to it");
    view.fullKeyboardAccessOverride = @NO;
    [s slakView:view typed:@"r" key:nil];
    SLIM_CHECK_MSG(s.keyPart == f.list, "with the list as the first stop, text moves the keyboard there");
}

/* The keys, stop by stop: Tab rings the button and Space presses it for a
 * tenth of a second; on the toggle Space flips it; on the segmented control
 * the arrows move the ring's segment and Space selects it; on the list the
 * ring gives way to a caret, and Down selects the first row, then the next. */
static void surface_takes_the_keys(void) {
    fixture f = make_fixture(6);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    CALayer *ring = [view layerForItem:s.ringId];
    CALayer *caret = [view layerForItem:s.caretId];
    slak_test_key_window(view);
    [view becomeFirstResponder];
    SLIM_CHECK_MSG(ring.hidden && !s.byKeyboard, "the keyboard arriving by a click leaves no mark");

    press_key(view, '\t');
    SLIM_CHECK_MSG(s.keyPart == f.button && !ring.hidden && caret.hidden, "Tab rings the button");
    SLIM_CHECK(CGRectContainsRect(ring.frame, CGRectMake(20, 20, 60, 24)));
    press_key(view, ' ');
    SLIM_CHECK_MSG(last_look(f.button.partId).pointer == SLIM_POINTER_ACTIVE, "Space presses the button");
    [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.3]];
    SLIM_CHECK_MSG(last_look(f.button.partId).pointer == SLIM_POINTER_REST, "and lets it go a tenth later");

    press_key(view, '\t');
    press_key(view, ' ');
    SLIM_CHECK_MSG(s.keyPart == f.toggle && f.toggle.on, "Space flips the toggle");

    /* With nothing selected the mark stands on the first segment, Space
     * alone selects it, and an arrow wraps at either end (R28). */
    press_key(view, '\t');
    SLIM_CHECK_MSG(s.keyPart == f.segments && f.segments.selected == -1 && s.mark == 0,
                   "with nothing selected the mark starts on the first segment");
    press_key(view, NSLeftArrowFunctionKey);
    SLIM_CHECK_MSG(s.mark == 2 && f.segments.selected == -1, "Left from the first wraps to the last, selecting nothing");
    press_key(view, NSRightArrowFunctionKey);
    SLIM_CHECK_MSG(s.mark == 0, "and Right from the last wraps back");
    press_key(view, NSRightArrowFunctionKey);
    press_key(view, '\t');
    press_shift_tab(view);
    SLIM_CHECK_MSG(s.keyPart == f.segments && s.mark == 1,
                   "left with nothing selected and come back to, the mark is where it was left");
    press_key(view, NSLeftArrowFunctionKey);
    press_key(view, ' ');
    SLIM_CHECK_MSG(f.segments.selected == 0, "Space selects the marked segment");

    press_key(view, NSRightArrowFunctionKey);
    press_key(view, '\t');
    press_shift_tab(view);
    SLIM_CHECK_MSG(s.keyPart == f.segments && s.mark == 1 && f.segments.selected == 0,
                   "with a segment selected too, the mark stays where an arrow left it (R28)");
    f.segments.selected = 0;
    [s refresh];
    SLIM_CHECK_MSG(s.mark == 0, "a selection set moves the mark onto it, as setSelectedSegment: does");
    CGRect first = ring.frame;
    press_key(view, NSRightArrowFunctionKey);
    SLIM_CHECK_MSG(s.mark == 1 && f.segments.selected == 0 && ring.frame.origin.x > first.origin.x,
                   "Right moves the mark and its ring, and selects nothing");
    press_key(view, ' ');
    SLIM_CHECK_MSG(f.segments.selected == 1, "Space selects the marked segment");

    press_key(view, '\t');
    SLIM_CHECK_MSG(s.keyPart == f.list && ring.hidden && !caret.hidden, "the list wears a caret and no ring");
    SLIM_CHECK(caret.frame.origin.y == 100);
    press_key(view, NSDownArrowFunctionKey);
    SLIM_CHECK_MSG(f.list.selected == 0, "Down with nothing selected selects the first row");
    press_key(view, NSDownArrowFunctionKey);
    SLIM_CHECK_MSG(f.list.selected == 1 && caret.frame.origin.y == 120, "Down moves the selection and the caret");
    [view keyDown:key_event_with(NSDownArrowFunctionKey, NSEventModifierFlagCommand | NSEventModifierFlagFunction)];
    SLIM_CHECK_MSG(f.list.selected == 2, "⌘Down moves it a row, as the table's does");
    [view keyDown:key_event_with(NSUpArrowFunctionKey, NSEventModifierFlagShift | NSEventModifierFlagFunction)];
    SLIM_CHECK_MSG(f.list.selected == 1, "and ⇧Up a row back");
    [view keyDown:key_event_with(NSDownArrowFunctionKey,
                                 NSEventModifierFlagOption | NSEventModifierFlagShift | NSEventModifierFlagFunction)];
    SLIM_CHECK_MSG(f.list.selected == 5, "⌥⇧Down selects the last row: the list reads Option, as the table does");
    [view keyDown:key_event_with(NSUpArrowFunctionKey, NSEventModifierFlagControl | NSEventModifierFlagFunction)];
    [view keyDown:key_event_with(NSUpArrowFunctionKey, NSEventModifierFlagControl | NSEventModifierFlagFunction)];
    [view keyDown:key_event_with(NSUpArrowFunctionKey, NSEventModifierFlagControl | NSEventModifierFlagFunction)];
    [view keyDown:key_event_with(NSUpArrowFunctionKey, NSEventModifierFlagControl | NSEventModifierFlagFunction)];
    SLIM_CHECK_MSG(f.list.selected == 1, "⌃Up moves a row");

    click(s, middle(f.button.box));
    SLIM_CHECK_MSG(s.keyPart == f.list && !caret.hidden && ring.hidden,
                   "a click on a control leaves the keyboard on the list, its caret showing (R30)");
    press_key(view, NSDownArrowFunctionKey);
    SLIM_CHECK_MSG(f.list.selected == 2, "so Down after it moves the list, as the table's does");
    click(s, middle([s boxOf:f.list row:4]));
    SLIM_CHECK_MSG(s.keyPart == f.list && caret.hidden, "a click on a row keeps the keyboard there and leaves no mark");
}

/* A list that its scroll view scrolls is scrolled to show the row the keys
 * selected. */
static void surface_reveals_the_selection(void) {
    g_looks = [NSMutableDictionary dictionary];
    NSScrollView *scrollView = [[NSScrollView alloc] initWithFrame:NSMakeRect(0, 0, 200, 100)];
    SlakView *view = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, 200, 2000)];
    view.scale = 2;
    light(view);
    scrollView.documentView = view;
    SlakSurface *s = [[SlakSurface alloc] initWithView:view root:test_root()];
    SlakPart *list = [s addListWithId:part_id("list") at:(slim_point){0, 0} width:200 draw:quad_drawer(200, 20)];
    TestRows *source = [TestRows rows:100];
    list.dataSource = source;
    [s refresh];
    [view becomeFirstResponder];
    [s slakView:view focusEnteredBackward:NO byKeyboard:YES];
    press_key(view, NSDownArrowFunctionKey);
    press_key(view, NSDownArrowFunctionKey);
    SLIM_CHECK_MSG(scrollView.contentView.bounds.origin.y == 0, "a seen row scrolls nothing");
    for (int i = 0; i < 6; i++) {
        press_key(view, NSDownArrowFunctionKey);
    }
    SLIM_CHECK(list.selected == 7);
    SLIM_CHECK_MSG(scrollView.contentView.bounds.origin.y == 60,
                   "the row below what is seen is scrolled to the bottom edge");
}

/* A mouse event of `type` at `point` in `view`'s points. */
static NSEvent *mouse_event(SlakView *view, NSEventType type, NSPoint point, NSInteger clicks,
                            NSEventModifierFlags flags) {
    return [NSEvent mouseEventWithType:type
                              location:[view convertPoint:point toView:nil]
                         modifierFlags:flags
                             timestamp:0
                          windowNumber:0
                               context:nil
                           eventNumber:0
                            clickCount:clicks
                              pressure:1];
}

/* The view's own `mouseDown:` carries the press and does not return until
 * the release: its loop pulls the release in the event-tracking mode, as a
 * native control's does (R11), so the activation happens inside it. The
 * count is AppKit's, a press never drags the window, and a Control-click
 * presses as any left click does. A double click activates at each
 * release. */
static void surface_press_through_the_view(void) {
    fixture f = make_fixture(4);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    SLIM_CHECK_MSG(!view.mouseDownCanMoveWindow, "a press on a part never drags the window");
    NSPoint at = middle(f.toggle.box);
    __block BOOL heldInside = NO;
    BOOL ended = slak_test_press(view, mouse_event(view, NSEventTypeLeftMouseDown, at, 1, 0), @[
        ^{
          heldInside = view.pressing && s.pressedPart == f.toggle && s.clickCount == 1 && !f.toggle.on;
        },
        mouse_event(view, NSEventTypeLeftMouseUp, at, 1, 0)
    ]);
    SLIM_CHECK_MSG(ended && heldInside, "inside `mouseDown:` the press is down and nothing has acted");
    SLIM_CHECK_MSG([slak_test_press_last_mode() isEqualToString:NSEventTrackingRunLoopMode],
                   "the loop waits in the event-tracking mode");
    SLIM_CHECK_MSG(!view.pressing && f.toggle.on, "and when it returns, the release has acted");
    __block BOOL counted = NO;
    slak_test_press(view, mouse_event(view, NSEventTypeLeftMouseDown, at, 2, 0), @[
        ^{
          counted = view.clickCount == 2 && s.clickCount == 2;
        },
        mouse_event(view, NSEventTypeLeftMouseUp, at, 2, 0)
    ]);
    SLIM_CHECK_MSG(counted, "the count is the event's");
    SLIM_CHECK_MSG(!f.toggle.on, "the second release of a double click activates too");

    slak_test_press(view, mouse_event(view, NSEventTypeLeftMouseDown, at, 1, NSEventModifierFlagControl),
                    @[ mouse_event(view, NSEventTypeLeftMouseUp, at, 1, NSEventModifierFlagControl) ]);
    SLIM_CHECK_MSG(f.toggle.on, "a Control-click presses as a click does");
}

/* Two things end a press with no activation: AppKit's cancel and the view
 * taken from its window, and the loop then runs on to the release and
 * drops it, as a native button's does when it leaves its window. The view
 * hidden, or the part disabled, under the press ends nothing: a native
 * button or segmented control hidden, under a hidden superview, or disabled
 * while pressed still sends its action at the release (the probe the
 * events brief names). */
static void surface_press_cancels(void) {
    fixture f = make_fixture(4);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    NSPoint at = middle(f.toggle.box);

    /* AppKit sends its cancel from macOS 26 on; the view answers it there. */
    if (@available(macOS 26.0, *)) {
        __block BOOL ended = NO;
        slak_test_press(view, mouse_event(view, NSEventTypeLeftMouseDown, at, 1, 0), @[
            ^{
              [view mouseCancelled:mouse_event(view, NSEventTypeLeftMouseUp, at, 1, 0)];
              ended = !view.pressing && s.pressedPart == nil &&
                      last_look(f.toggle.partId).pointer == SLIM_POINTER_REST;
            },
            mouse_event(view, NSEventTypeLeftMouseUp, at, 1, 0)
        ]);
        SLIM_CHECK_MSG(ended, "AppKit's cancel ends the press");
        SLIM_CHECK_MSG(!f.toggle.on, "and the release after it does nothing");
    }

    slak_test_press(view, mouse_event(view, NSEventTypeLeftMouseDown, at, 1, 0), @[
        ^{
          view.hidden = YES;
          view.hidden = NO;
        },
        mouse_event(view, NSEventTypeLeftMouseUp, at, 1, 0)
    ]);
    SLIM_CHECK_MSG(f.toggle.on && s.pressedPart == nil, "hiding the view under a press ends nothing");
    f.toggle.on = NO;
    [s refresh];

    NSWindow *window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 400, 600)
                                                   styleMask:NSWindowStyleMaskBorderless
                                                     backing:NSBackingStoreBuffered
                                                       defer:YES];
    window.releasedWhenClosed = NO;
    [window.contentView addSubview:view];
    __block BOOL pressedFirst = NO;
    __block BOOL letGo = NO;
    __block BOOL heldToRelease = NO;
    slak_test_press(view, mouse_event(view, NSEventTypeLeftMouseDown, at, 1, 0), @[
        ^{
          pressedFirst = s.pressedPart == f.toggle;
          [view removeFromSuperview];
          letGo = !view.pressing && s.pressedPart == nil;
        },
        mouse_event(view, NSEventTypeLeftMouseDragged, at, 1, 0),
        ^{
          heldToRelease = YES;
        },
        mouse_event(view, NSEventTypeLeftMouseUp, at, 1, 0)
    ]);
    SLIM_CHECK(pressedFirst);
    SLIM_CHECK_MSG(letGo, "taking the view from its window cancels the press");
    SLIM_CHECK_MSG(heldToRelease, "and the loop runs on to the release");
    SLIM_CHECK(!f.toggle.on);
    [window close];

    __block BOOL disabledHeld = NO;
    slak_test_press(view, mouse_event(view, NSEventTypeLeftMouseDown, at, 1, 0), @[
        ^{
          f.toggle.enabled = NO;
          [s refresh];
          disabledHeld = s.pressedPart == f.toggle;
        },
        mouse_event(view, NSEventTypeLeftMouseUp, at, 1, 0)
    ]);
    SLIM_CHECK_MSG(disabledHeld, "disabling the pressed part keeps the press");
    SLIM_CHECK_MSG(f.toggle.on, "and its release over the part activates it");
    f.toggle.enabled = YES;
}

/* While a press is down no other part shows hover, and the pressed part
 * shows active only while the pointer is over it. */
static void surface_holds_hover_off_during_a_press(void) {
    fixture f = make_fixture(4);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    __block BOOL offRest = NO;
    __block BOOL offMask = NO;
    __block BOOL backActive = NO;
    __block BOOL overMask = NO;
    BOOL ended = slak_test_press(view, mouse_event(view, NSEventTypeLeftMouseDown, middle(f.button.box), 1, 0), @[
        ^{
          overMask = slak_test_press_last_mask() & NSEventMaskFlagsChanged;
        },
        mouse_event(view, NSEventTypeLeftMouseDragged, middle(f.toggle.box), 1, 0),
        ^{
          offRest = last_look(f.toggle.partId).pointer == SLIM_POINTER_REST &&
                    last_look(f.button.partId).pointer == SLIM_POINTER_REST;
          offMask = (slak_test_press_last_mask() & NSEventMaskRightMouseDown) &&
                    !(slak_test_press_last_mask() & NSEventMaskFlagsChanged);
        },
        mouse_event(view, NSEventTypeLeftMouseDragged, middle(f.button.box), 1, 0),
        ^{
          backActive = last_look(f.button.partId).pointer == SLIM_POINTER_ACTIVE;
        },
        mouse_event(view, NSEventTypeLeftMouseUp, middle(f.toggle.box), 1, 0)
    ]);
    SLIM_CHECK(ended);
    SLIM_CHECK_MSG(offRest, "no hover on another part, and the pressed one rests off it");
    SLIM_CHECK_MSG(overMask && offMask, "over its part the loop asks as a native control does, and off it the same");
    SLIM_CHECK_MSG(backActive, "dragged back, the pressed part is active");
    SLIM_CHECK_MSG(([slak_test_press_discards() isEqualToArray:@[ @(SlakPressDiscardMask), @(SlakPressDiscardMask) ]]),
                   "leaving its part, by the drag off and by the release over it, the loop throws the queue away, "
                   "as a native control's does (R11, R27)");
    SLIM_CHECK_MSG(last_look(f.toggle.partId).pointer == SLIM_POINTER_HOVER,
                   "at the release the pointer's place shows hover again");
}

/* An owner that writes down every action, delegate question and notice in
 * the order they reach it, and what it read from the sender each time. */
@interface SurfaceRecorder : NSObject <SlakListDelegate>
@property(nonatomic) NSMutableArray<NSString *> *log;
@property(nonatomic) BOOL refuseChange;
@property(nonatomic) int refuseRow;
@end

@implementation SurfaceRecorder

- (instancetype)init {
    if ((self = [super init])) {
        _log = [NSMutableArray array];
        _refuseRow = -1;
    }
    return self;
}

- (void)pressed:(SlakPart *)sender {
    [_log addObject:[NSString stringWithFormat:@"pressed tag=%ld on=%d selected=%d action=%@", (long)sender.tag,
                                               sender.on, sender.selected, NSStringFromSelector(sender.action)]];
}

- (void)listAction:(SlakPart *)sender {
    [_log addObject:[NSString stringWithFormat:@"action clicked=%d selected=%d", sender.clickedRow, sender.selected]];
}

- (void)listDoubleAction:(SlakPart *)sender {
    [_log addObject:[NSString stringWithFormat:@"double clicked=%d", sender.clickedRow]];
}

- (BOOL)selectionShouldChangeInSlakList:(SlakPart *)list {
    [_log addObject:[NSString stringWithFormat:@"should-change selected=%d", list.selected]];
    return !_refuseChange;
}

- (BOOL)slakList:(SlakPart *)list shouldSelectRow:(int)row {
    (void)list;
    [_log addObject:[NSString stringWithFormat:@"should-select %d", row]];
    return row != _refuseRow;
}

- (void)slakListSelectionIsChanging:(NSNotification *)notification {
    SlakPart *list = notification.userInfo[SlakListKey];
    [_log addObject:[NSString stringWithFormat:@"is-changing selected=%d", list.selected]];
}

- (void)slakListSelectionDidChange:(NSNotification *)notification {
    SlakPart *list = notification.userInfo[SlakListKey];
    [_log addObject:[NSString stringWithFormat:@"did-change selected=%d", list.selected]];
}

- (void)noticed:(NSNotification *)notification {
    [_log addObject:[notification.name isEqualToString:SlakListSelectionIsChangingNotification] ? @"posted is-changing"
                                                                                                : @"posted did-change"];
}

@end

static void expect_log(SurfaceRecorder *recorder, NSArray<NSString *> *expected, const char *what) {
    static char msg[1024];
    snprintf(msg, sizeof msg, "%s: got [%s]", what, [recorder.log componentsJoinedByString:@" | "].UTF8String);
    SLIM_CHECK_MSG([recorder.log isEqualToArray:expected], msg);
    [recorder.log removeAllObjects];
}

/* Each control tells its owner through the application's one door, with
 * itself as sender, after its change: the receiver reads the new state, the
 * action and the tag from the sender. A part with no action sends nothing,
 * and a disabled part sends nothing. */
static void surface_sends_actions_from_its_parts(void) {
    [NSApplication sharedApplication];
    fixture f = make_fixture(4);
    SlakSurface *s = f.surface;
    SurfaceRecorder *owner = [SurfaceRecorder new];
    for (SlakPart *p in @[ f.button, f.toggle, f.segments ]) {
        p.target = owner;
        p.action = @selector(pressed:);
    }
    f.button.tag = 7;
    f.toggle.tag = 8;
    f.segments.tag = 9;
    SLIM_CHECK_MSG([f.button conformsToProtocol:@protocol(NSValidatedUserInterfaceItem)],
                   "the sender is what a validator reads");

    click(s, middle(f.button.box));
    click(s, middle(f.toggle.box));
    click(s, middle([s boxOf:f.segments segment:2]));
    click(s, middle([s boxOf:f.segments segment:2]));
    expect_log(owner,
               @[
                   @"pressed tag=7 on=0 selected=-1 action=pressed:", @"pressed tag=8 on=1 selected=-1 action=pressed:",
                   @"pressed tag=9 on=0 selected=2 action=pressed:", @"pressed tag=9 on=0 selected=2 action=pressed:"
               ],
               "a click sends once, after the change, whatever was selected before");

    slak_test_key_window(s.view);
    [s.view becomeFirstResponder];
    [s slakView:s.view focusEnteredBackward:NO byKeyboard:YES];
    press_key(s.view, ' ');
    press_key(s.view, '\t');
    press_key(s.view, ' ');
    expect_log(owner, @[ @"pressed tag=7 on=0 selected=-1 action=pressed:", @"pressed tag=8 on=0 selected=-1 action=pressed:" ],
               "Space sends as a click does");

    f.button.enabled = NO;
    [s refresh];
    click(s, middle(f.button.box));
    f.toggle.action = NULL;
    click(s, middle(f.toggle.box));
    expect_log(owner, @[], "a disabled part, and a part with no action, send nothing");
}

/* A click on a list row asks and tells the delegate in the table's order,
 * draws, and then sends the action with the clicked row; a second click on
 * the same row sends the action alone; a double click sends the action on
 * its first press and the double action on its second. Each telling is
 * posted on the default centre too. */
static void surface_tells_a_lists_owner_in_the_tables_order(void) {
    [NSApplication sharedApplication];
    fixture f = make_fixture(6);
    SlakSurface *s = f.surface;
    SurfaceRecorder *owner = [SurfaceRecorder new];
    f.list.target = owner;
    f.list.action = @selector(listAction:);
    f.list.doubleAction = @selector(listDoubleAction:);
    f.list.delegate = owner;
    [NSNotificationCenter.defaultCenter addObserver:owner
                                           selector:@selector(noticed:)
                                               name:SlakListSelectionIsChangingNotification
                                             object:s];
    [NSNotificationCenter.defaultCenter addObserver:owner
                                           selector:@selector(noticed:)
                                               name:SlakListSelectionDidChangeNotification
                                             object:s];
    SlakView *view = s.view;
    NSPoint row3 = middle([s boxOf:f.list row:3]);

    click(s, row3);
    expect_log(owner,
               @[
                   @"should-change selected=-1", @"should-select 3", @"is-changing selected=3", @"posted is-changing",
                   @"did-change selected=3", @"posted did-change", @"action clicked=3 selected=3"
               ],
               "a click asks, tells, and then acts");
    SLIM_CHECK_MSG(f.list.clickedRow == -1, "the clicked row holds only while the action is sent");
    SLIM_CHECK(last_look(slim_id_index(f.list.partId, 3)).selected == 3);

    click(s, row3);
    expect_log(owner, @[ @"action clicked=3 selected=3" ], "a second click on the row sends the action alone");

    NSPoint row1 = middle([s boxOf:f.list row:1]);
    slak_test_press(view, mouse_event(view, NSEventTypeLeftMouseDown, row1, 1, 0),
                    @[ mouse_event(view, NSEventTypeLeftMouseUp, row1, 1, 0) ]);
    slak_test_press(view, mouse_event(view, NSEventTypeLeftMouseDown, row1, 2, 0),
                    @[ mouse_event(view, NSEventTypeLeftMouseUp, row1, 2, 0) ]);
    expect_log(owner,
               @[
                   @"should-change selected=3", @"should-select 1", @"is-changing selected=1", @"posted is-changing",
                   @"did-change selected=1", @"posted did-change", @"action clicked=1 selected=1", @"double clicked=1"
               ],
               "a double click: the action on the first press, the double action on the second");

    owner.refuseRow = 4;
    click(s, middle([s boxOf:f.list row:4]));
    expect_log(owner, @[ @"should-change selected=1", @"should-select 4", @"action clicked=4 selected=1" ],
               "a row the delegate refuses is not selected, and the click still acts");
    owner.refuseChange = YES;
    click(s, middle([s boxOf:f.list row:5]));
    expect_log(owner, @[ @"should-change selected=1", @"action clicked=5 selected=1" ],
               "a selection the delegate holds is not changed");
    owner.refuseChange = NO;
    owner.refuseRow = -1;

    /* The clicks left the keyboard on the list. */
    SLIM_CHECK(s.keyPart == f.list);
    press_key(view, NSDownArrowFunctionKey);
    expect_log(owner,
               @[
                   @"should-change selected=1", @"should-select 2", @"is-changing selected=1", @"posted is-changing",
                   @"did-change selected=2", @"posted did-change"
               ],
               "an arrow asks and tells as a click does, is-changing included, and sends no action");
    slak_test_key_window(view);
    press_key(view, ' ');
    expect_log(owner,
               @[
                   @"should-change selected=2", @"should-select 3", @"should-change selected=2", @"should-select 4",
                   @"should-change selected=2", @"should-select 5", @"should-change selected=2", @"should-select 0",
                   @"should-change selected=2", @"should-select 1"
               ],
               "Space begins a search of its own, asking of every row after the selection round to it (R8); "
               "finding none it reaches the list as the window's performClick:, which sends nothing");
    SLIM_CHECK_MSG(f.list.selected == 2, "and leaves the selection");

    /* A table selects at the press, inside its `mouseDown:`, telling
     * is-changing with the new row selected, and tells did-change at the
     * release, before its action (R10, R27). */
    NSPoint row4 = middle([s boxOf:f.list row:4]);
    __block BOOL selectedAtPress = NO;
    __block BOOL listMask = NO;
    slak_test_press(view, mouse_event(view, NSEventTypeLeftMouseDown, row4, 1, 0), @[
        ^{
          selectedAtPress = f.list.selected == 4;
          NSEventMask mask = slak_test_press_last_mask();
          listMask = mask == (NSEventMaskLeftMouseUp | NSEventMaskLeftMouseDragged | NSEventMaskPressure);
          expect_log(owner,
                     @[
                         @"should-change selected=2", @"should-select 4", @"is-changing selected=4",
                         @"posted is-changing"
                     ],
                     "the press asks and tells is-changing, and nothing more yet");
        },
        mouse_event(view, NSEventTypeLeftMouseUp, row4, 1, 0)
    ]);
    SLIM_CHECK_MSG(selectedAtPress, "the press selects its row before the release");
    SLIM_CHECK_MSG(listMask, "a row's press asks for what a table's does (R14)");
    SLIM_CHECK_MSG([slak_test_press_discards() isEqualToArray:@[ @(NSEventMaskScrollWheel) ]],
                   "and at its release throws away only the queued scrolls, as a table's does (R27)");
    expect_log(owner, @[ @"did-change selected=4", @"posted did-change", @"action clicked=4 selected=4" ],
               "the release tells did-change and then sends the action");

    /* A row's press follows the pointer: each row a drag reaches is asked
     * and told is-changing, and the release acts on the row last selected,
     * as a table's does; past the list's end the last row is the one under
     * the pointer (R31). */
    NSPoint row2 = middle([s boxOf:f.list row:2]);
    NSPoint below = NSMakePoint(row1.x, f.list.box.y + f.list.box.h + 40);
    slak_test_press(view, mouse_event(view, NSEventTypeLeftMouseDown, row1, 1, 0), @[
        mouse_event(view, NSEventTypeLeftMouseDragged, row2, 1, 0),
        mouse_event(view, NSEventTypeLeftMouseDragged, row3, 1, 0),
        mouse_event(view, NSEventTypeLeftMouseUp, row3, 1, 0)
    ]);
    expect_log(owner,
               @[
                   @"should-change selected=4", @"should-select 1", @"is-changing selected=1", @"posted is-changing",
                   @"should-change selected=1", @"should-select 2", @"is-changing selected=2", @"posted is-changing",
                   @"should-change selected=2", @"should-select 3", @"is-changing selected=3", @"posted is-changing",
                   @"did-change selected=3", @"posted did-change", @"action clicked=3 selected=3"
               ],
               "a drag selects each row it reaches, and the release acts on the last");
    slak_test_press(view, mouse_event(view, NSEventTypeLeftMouseDown, row1, 1, 0), @[
        mouse_event(view, NSEventTypeLeftMouseDragged, below, 1, 0),
        mouse_event(view, NSEventTypeLeftMouseUp, below, 1, 0)
    ]);
    expect_log(owner,
               @[
                   @"should-change selected=3", @"should-select 1", @"is-changing selected=1", @"posted is-changing",
                   @"should-change selected=1", @"should-select 5", @"is-changing selected=5", @"posted is-changing",
                   @"did-change selected=5", @"posted did-change", @"action clicked=5 selected=5"
               ],
               "past the list's end the drag selects the last row, and the release acts on it");

    /* A press on nothing runs no loop, and a key pressed while it is down
     * acts at once, as a native window's background lets it (R27). */
    __block BOOL keyActedDuringPress = NO;
    slak_test_press(view, mouse_event(view, NSEventTypeLeftMouseDown, NSMakePoint(350, 300), 1, 0), @[
        key_event(NSDownArrowFunctionKey),
        ^{
          keyActedDuringPress = view.pressing && f.list.selected == 5;
        },
        mouse_event(view, NSEventTypeLeftMouseUp, NSMakePoint(350, 300), 1, 0)
    ]);
    SLIM_CHECK_MSG(keyActedDuringPress, "Down during a press on nothing moves the list's selection at once");
    SLIM_CHECK_MSG(slak_test_press_discards().count == 0, "and nothing is thrown away");
    [owner.log removeAllObjects];
    [NSNotificationCenter.defaultCenter removeObserver:owner];
}

/* What a view reports of how lit it is, counted. */
@interface LitRecorder : NSObject <SlakViewInput>
@property(nonatomic) int reports;
@end

@implementation LitRecorder
- (void)slakView:(SlakView *)view litFactsChanged:(slak_lit_facts)facts {
    (void)view;
    (void)facts;
    _reports += 1;
}
@end

/* The view reads each fact afresh from where it lives and hands the record
 * over only when it changed: the first responder from itself, shown from its
 * window and its hiding, key and active from the window and the app. */
static void view_keeps_the_lit_record(void) {
    SlakView *view = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, 200, 120)];
    LitRecorder *rec = [LitRecorder new];
    view.input = rec;
    SLIM_CHECK_MSG(!view.litFacts.shown && !view.litFacts.window_key && !view.litFacts.first_responder,
                   "a view in no window is not shown, not key, and not first responder");
    view.windowKeyOverride = @YES;
    SLIM_CHECK(view.litFacts.window_key && rec.reports == 1);
    view.windowKeyOverride = @YES;
    SLIM_CHECK_MSG(rec.reports == 1, "a report that changes nothing is not handed over");
    [view becomeFirstResponder];
    SLIM_CHECK(view.litFacts.first_responder && rec.reports == 2);
    [view resignFirstResponder];
    SLIM_CHECK(!view.litFacts.first_responder && rec.reports == 3);
    view.windowVisibleOverride = @YES;
    SLIM_CHECK_MSG(view.litFacts.shown, "visible, and not hidden, is shown");

    NSView *parent = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 200, 120)];
    [parent addSubview:view];
    int before = rec.reports;
    parent.hidden = YES;
    SLIM_CHECK_MSG(!view.litFacts.shown && rec.reports == before + 1, "an ancestor's hiding is the view's");
    parent.hidden = NO;
    SLIM_CHECK(view.litFacts.shown && rec.reports == before + 2);

    NSWindow *window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 200, 120)
                                                   styleMask:NSWindowStyleMaskBorderless
                                                     backing:NSBackingStoreBuffered
                                                       defer:YES];
    window.releasedWhenClosed = NO;
    view.windowVisibleOverride = nil;
    view.windowKeyOverride = nil;
    [window.contentView addSubview:parent];
    SLIM_CHECK_MSG(!view.litFacts.window_key,
                   "an off-screen window of an app that is not active is read as it is: not key");
    [parent removeFromSuperview];
    SLIM_CHECK_MSG(!view.litFacts.shown, "out of its window, the view is not shown");
    [window close];
}

/* The marks show while the surface is lit for the keyboard and hover while
 * it is lit for the pointer. Going dark keeps the stop, so the ring comes
 * back where it was; hover goes, but a press down keeps its look and still
 * activates at its release. */
static void surface_follows_the_lit_state(void) {
    SLIM_CHECK_MSG(slak_lit_from((slak_lit_facts){true, true, true, true}).keyboard, "all four: lit");
    fixture f = make_fixture(4);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    CALayer *ring = [view layerForItem:s.ringId];
    [view becomeFirstResponder];
    [s slakView:view focusEnteredBackward:NO byKeyboard:YES];
    SLIM_CHECK(s.keyPart == f.button && !ring.hidden);
    SLIM_CHECK_MSG(s.lit.emphasized && last_look(f.button.partId).emphasized, "a key window's first responder is emphasized");

    view.windowKeyOverride = @NO;
    SLIM_CHECK_MSG(!s.lit.keyboard && ring.hidden, "the window resigning key hides the ring");
    SLIM_CHECK_MSG(!last_look(f.button.partId).emphasized && !last_look(row_id(f, 2)).emphasized,
                   "and every part is told it is not emphasized");
    SLIM_CHECK_MSG(s.keyPart == f.button && s.lit.pointer, "the stop stays, and hover is still lit");
    view.windowKeyOverride = @YES;
    SLIM_CHECK_MSG(!ring.hidden && s.keyPart == f.button, "key again, the ring comes back where it was");

    [view mouseMoved:mouse_event(view, NSEventTypeMouseMoved, middle(f.toggle.box), 0, 0)];
    SLIM_CHECK(s.hoveredPart == f.toggle && last_look(f.toggle.partId).pointer == SLIM_POINTER_HOVER);
    view.appActiveOverride = @NO;
    SLIM_CHECK_MSG(s.hoveredPart == nil && last_look(f.toggle.partId).pointer == SLIM_POINTER_REST,
                   "the app resigning active clears hover");
    SLIM_CHECK_MSG(!ring.hidden, "a key window's ring is the window's business, not the app's");
    [view mouseMoved:mouse_event(view, NSEventTypeMouseMoved, middle(f.toggle.box), 0, 0)];
    SLIM_CHECK_MSG(s.hoveredPart == nil, "a move while unlit for the pointer hovers nothing");
    view.appActiveOverride = @YES;
    SLIM_CHECK_MSG(s.hoveredPart == nil, "lit again with no window to say where the pointer is, nothing");

    __block BOOL keptLook = NO;
    slak_test_press(view, mouse_event(view, NSEventTypeLeftMouseDown, middle(f.toggle.box), 1, 0), @[
        ^{
          view.appActiveOverride = @NO;
          keptLook = s.pressedPart == f.toggle && last_look(f.toggle.partId).pointer == SLIM_POINTER_ACTIVE;
        },
        mouse_event(view, NSEventTypeLeftMouseUp, middle(f.toggle.box), 1, 0)
    ]);
    SLIM_CHECK_MSG(keptLook, "a press keeps its look while the app goes away");
    SLIM_CHECK_MSG(f.toggle.on, "and its release activates");
    SLIM_CHECK_MSG(s.hoveredPart == nil, "with no hover after it while unlit");
    view.appActiveOverride = @YES;

    view.hidden = YES;
    SLIM_CHECK_MSG(!s.lit.pointer, "a hidden surface is not lit for the pointer");
    view.hidden = NO;
    SLIM_CHECK(s.lit.pointer);
}

/* A change of size lays the parts out in the view's `layout`: they move
 * with no draw, the ring moves with its part, and adding a part asks for
 * another layout. */
static void surface_lays_out_in_layout(void) {
    fixture f = make_fixture(3);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    __block int laidOut = 0;
    s.layout = ^(SlakSurface *surface, CGSize size) {
      laidOut += 1;
      [surface movePart:f.button to:(slim_point){(float)size.width - 80, 20}];
      [surface movePart:f.list to:(slim_point){20, (float)size.height - 100}];
    };
    [view layoutSubtreeIfNeeded];
    SLIM_CHECK_MSG(laidOut == 1, "setting the layout asks for one");
    [view becomeFirstResponder];
    [s slakView:view focusEnteredBackward:NO byKeyboard:YES];
    CALayer *ring = [view layerForItem:s.ringId];
    SLIM_CHECK(s.keyPart == f.button && !ring.hidden);
    NSUInteger draws = view.drawCount;

    [view setFrameSize:NSMakeSize(500, 700)];
    [view layoutSubtreeIfNeeded];
    SLIM_CHECK_MSG(laidOut == 2, "a change of size lays the parts out once");
    SLIM_CHECK_MSG(f.button.box.x == 420 && f.button.origin.x == 420, "the button follows the right edge");
    CALayer *button = [view layerForItem:f.button.partId];
    SLIM_CHECK_MSG(button.frame.origin.x == 414, "its layer moved with it");
    SLIM_CHECK_MSG(f.list.box.y == 600 && [view layerForItem:row_id(f, 2)].frame.origin.y == 640,
                   "the list and each row move together");
    SLIM_CHECK_MSG(ring.frame.origin.x == 420 - SLAK_FOCUS_RING_OFFSET - SLAK_FOCUS_RING_WIDTH,
                   "the ring stands round the button where it is now");
    SLIM_CHECK_MSG(view.drawCount == draws, "a part that only moved is not drawn again");

    [view layoutSubtreeIfNeeded];
    SLIM_CHECK_MSG(laidOut == 2, "no change, no layout");
    [s addPart:SlakPartMomentary id:part_id("late") at:(slim_point){0, 0} draw:quad_drawer(30, 20)];
    [view layoutSubtreeIfNeeded];
    SLIM_CHECK_MSG(laidOut == 3, "a part added asks for a layout");
}

/* Whether a row shows the hover look: one with a layer, last drawn
 * hovered. A row that has left what is seen has no layer, and shows
 * nothing. */
static bool row_hovered(SlakView *view, slim_id list, int i) {
    slim_id itemId = slim_id_index(list, (uint32_t)i);
    return [view layerForItem:itemId] != nil && last_look(itemId).pointer == SLIM_POINTER_HOVER;
}

/* Whether any of the first `n` rows shows the hover look. */
static bool any_row_hovered(SlakView *view, slim_id list, int n) {
    for (int i = 0; i < n; i++) {
        if (row_hovered(view, list, i)) {
            return true;
        }
    }
    return false;
}

/* Hover is cleared when a live scroll starts, rows that move under the
 * still pointer are not hovered, and the scroll's end, a pointer event or
 * a move outside a live scroll finds hover again. A scroll view tells the
 * list's row height as its line amount. */
static void surface_holds_hover_off_while_scrolling(void) {
    g_looks = [NSMutableDictionary dictionary];
    NSScrollView *scrollView = [[NSScrollView alloc] initWithFrame:NSMakeRect(0, 0, 200, 100)];
    SlakView *view = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, 200, 2000)];
    view.scale = 2;
    light(view);
    scrollView.documentView = view;
    SlakSurface *s = [[SlakSurface alloc] initWithView:view root:test_root()];
    SlakPart *list = [s addListWithId:part_id("list") at:(slim_point){0, 0} width:200 draw:quad_drawer(200, 20)];
    TestRows *source = [TestRows rows:100];
    list.dataSource = source;
    [s refresh];
    [view layoutSubtreeIfNeeded];
    SLIM_CHECK_MSG(scrollView.verticalLineScroll == 20, "a wheel notch moves one row");

    slim_id rows = list.partId;
    NSClipView *clip = scrollView.contentView;
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    view.pointerLocationOverride = [NSValue valueWithPoint:NSMakePoint(100, 30)];
    [s slakView:view mouse:SlakMouseMoved at:NSMakePoint(100, 30)];
    SLIM_CHECK(last_look(slim_id_index(rows, 1)).pointer == SLIM_POINTER_HOVER);

    [center postNotificationName:NSScrollViewWillStartLiveScrollNotification object:scrollView];
    SLIM_CHECK_MSG(view.liveScrolling, "the view hears the live scroll start");
    SLIM_CHECK_MSG(!any_row_hovered(view, rows, 100), "and hover is cleared");
    /* The pointer stays still in the window while the rows move under it. */
    view.pointerLocationOverride = [NSValue valueWithPoint:NSMakePoint(100, 70)];
    [clip scrollToPoint:NSMakePoint(0, 40)];
    [scrollView reflectScrolledClipView:clip];
    SLIM_CHECK_MSG(!any_row_hovered(view, rows, 100), "no row is hovered while the list scrolls");

    [center postNotificationName:NSScrollViewDidEndLiveScrollNotification object:scrollView];
    SLIM_CHECK_MSG(!view.liveScrolling, "the view hears it end");
    SLIM_CHECK_MSG(last_look(slim_id_index(rows, 3)).pointer == SLIM_POINTER_HOVER,
                   "and hover is found again under the pointer");

    view.pointerLocationOverride = [NSValue valueWithPoint:NSMakePoint(100, 110)];
    [clip scrollToPoint:NSMakePoint(0, 80)];
    [scrollView reflectScrolledClipView:clip];
    SLIM_CHECK_MSG(last_look(slim_id_index(rows, 5)).pointer == SLIM_POINTER_HOVER &&
                       !row_hovered(view, rows, 3),
                   "a move outside a live scroll finds hover at once");

    [center postNotificationName:NSScrollViewWillStartLiveScrollNotification object:scrollView];
    SLIM_CHECK(!any_row_hovered(view, rows, 100));
    [s slakView:view mouse:SlakMouseMoved at:NSMakePoint(100, 130)];
    SLIM_CHECK_MSG(last_look(slim_id_index(rows, 6)).pointer == SLIM_POINTER_HOVER,
                   "a pointer move ends the hold whatever the scroll view has said");
    [center postNotificationName:NSScrollViewDidEndLiveScrollNotification object:scrollView];
}

/* A list's owner for type-select: rows titled as the reference table's
 * ("d row 3"), each row the search tries written down, and what it is
 * told. */
@interface TypeSelectRecorder : NSObject <SlakListDelegate>
@property(nonatomic) NSMutableArray<NSNumber *> *tried;
@property(nonatomic) NSMutableArray<NSString *> *log;
/* Row 4 titled "é row 4", as SLIM_READING_ACCENTED titles it (R34). */
@property(nonatomic) BOOL accented;
/* The clicked row the last action was sent with. */
@property(nonatomic) int actionRow;
@end

@implementation TypeSelectRecorder
- (instancetype)init {
    if ((self = [super init])) {
        _tried = [NSMutableArray array];
        _log = [NSMutableArray array];
    }
    return self;
}
- (BOOL)selectionShouldChangeInSlakList:(SlakPart *)list {
    (void)list;
    return YES;
}
- (BOOL)slakList:(SlakPart *)list shouldSelectRow:(int)row {
    (void)list;
    [_tried addObject:@(row)];
    return YES;
}
- (BOOL)slakList:(SlakPart *)list
    shouldTypeSelectForEvent:(NSEvent *)event
     withCurrentSearchString:(NSString *)search {
    (void)list;
    [_log addObject:[NSString stringWithFormat:@"type %@ search=%@", event.characters, search ? search : @"nil"]];
    return YES;
}
- (NSString *)slakList:(SlakPart *)list typeSelectStringForRow:(int)row {
    (void)list;
    if (_accented && row == 4) {
        return @"é row 4";
    }
    return [NSString stringWithFormat:@"%c row %d", 'a' + row % 26, row];
}
- (void)slakListSelectionIsChanging:(NSNotification *)notification {
    (void)notification;
    [_log addObject:@"is-changing"];
}
- (void)slakListSelectionDidChange:(NSNotification *)notification {
    SlakPart *list = notification.userInfo[SlakListKey];
    [_log addObject:[NSString stringWithFormat:@"did-change %d", list.selected]];
}
- (void)tableAction:(SlakPart *)sender {
    _actionRow = sender.clickedRow;
    [_log addObject:@"action"];
}
@end

/* Type a character on the view at `at` seconds. */
static void type_at(SlakSurface *s, unichar key, double at) {
    s.uptimeOverride = @(at);
    press_key(s.view, key);
}

static void expect_type(TypeSelectRecorder *rec, NSArray<NSString *> *log, NSUInteger tried, int first, int last,
                        const char *what) {
    /* A message of its own: a failure keeps the pointer, and a later call
     * would write over a shared buffer. */
    const char *msg = strdup([NSString stringWithFormat:@"%s: told [%@], tried %lu rows from %d to %d", what,
                                                        [rec.log componentsJoinedByString:@" | "],
                                                        (unsigned long)rec.tried.count,
                                                        rec.tried.count ? rec.tried.firstObject.intValue : -1,
                                                        rec.tried.count ? rec.tried.lastObject.intValue : -1]
                                 .UTF8String);
    BOOL rows = rec.tried.count == tried &&
                (tried == 0 || (rec.tried.firstObject.intValue == first && rec.tried.lastObject.intValue == last));
    BOOL told = [rec.log isEqualToArray:log];
    [rec.log removeAllObjects];
    [rec.tried removeAllObjects];
    SLIM_CHECK_MSG(told && rows, msg);
}

/* Type-select as the table's (R8, R29 and the probe the events brief
 * names): a letter selects the first row after the selection that begins
 * with it, asking of each row it tries and telling only did-change; a key
 * within 1.25 s extends the search from the selected row; a search that
 * finds nothing passes its key on and searches no more until it times
 * out; a space after the timeout begins a search of its own and, finding
 * nothing, reaches the window as performClick:, which does nothing on a
 * list; case does not matter; an arrow ends the search; no action is sent. */
static void surface_type_selects_as_the_table(void) {
    [NSApplication sharedApplication];
    fixture f = make_fixture(60);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    TypeSelectRecorder *rec = [TypeSelectRecorder new];
    f.list.delegate = rec;
    f.list.target = rec;
    f.list.action = @selector(tableAction:);
    slak_test_key_window(view);
    [view becomeFirstResponder];
    for (int i = 0; i < 6 && s.keyPart != f.list; i++) {
        press_key(view, '\t');
    }
    SLIM_CHECK(s.keyPart == f.list && f.list.selected == -1);

    type_at(s, 'd', 100);
    expect_type(rec, @[ @"type d search=nil", @"did-change 3" ], 4, 0, 3,
                "d from nothing selected tries rows 0 to 3 and selects the fourth, telling did-change alone");
    SLIM_CHECK(f.list.selected == 3 && s.byKeyboard);
    type_at(s, ' ', 100.5);
    expect_type(rec, @[ @"type   search=d" ], 1, 3, 3, "a space within the timeout extends the search from the selected row");
    type_at(s, 'x', 100.6);
    expect_type(rec, @[ @"type x search=d " ], 57, 3, 59,
                "d x finds nothing, trying from the selection to where the search began");
    type_at(s, 'y', 100.7);
    expect_type(rec, @[ @"type y search=d " ], 0, -1, -1,
                "a failed search searches no more, and keeps the string it had before the key it failed on");
    type_at(s, ' ', 101.94);
    expect_type(rec, @[ @"type   search=d " ], 0, -1, -1, "and each key keeps it, failed, for 1.25 s more");
    type_at(s, ' ', 103.2);
    expect_type(rec, @[ @"type   search=nil" ], 59, 4, 2,
                "after the timeout a space begins a search after the selection, round to it");
    SLIM_CHECK_MSG(f.list.selected == 3, "and finding nothing, reaches the window, which changes nothing");

    type_at(s, 'B', 105);
    expect_type(rec, @[ @"type B search=nil", @"did-change 27" ], 24, 4, 27, "case does not matter");
    s.uptimeOverride = @(105.1);
    press_key(view, NSDownArrowFunctionKey);
    [rec.log removeAllObjects];
    [rec.tried removeAllObjects];
    type_at(s, 'd', 105.2);
    expect_type(rec, @[ @"type d search=nil", @"did-change 29" ], 1, 29, 29, "an arrow ends the search");

    /* Escape ends a held search, taken as the table takes it: the next
     * letter begins a search of its own from the selected row (R33). */
    s.uptimeOverride = @(105.3);
    SLIM_CHECK_MSG([s slakViewEndsSearch:view], "Escape is taken while a search is held");
    SLIM_CHECK_MSG(![s slakViewEndsSearch:view], "and with none held it goes on up, as cancelOperation:");
    [rec.log removeAllObjects];
    [rec.tried removeAllObjects];
    type_at(s, 'e', 105.4);
    expect_type(rec, @[ @"type e search=nil", @"did-change 30" ], 1, 30, 30, "after Escape a letter starts afresh");
}

/* A list at its edges, as R34 read the table: an empty one takes no key and
 * asks nothing, and a click in it sends the action with no clicked row; the
 * space below a short list's rows is the list's too; type-select sets
 * diacritics aside, and a dead key searches by its letter. */
static void surface_list_reads_as_the_table_at_its_edges(void) {
    [NSApplication sharedApplication];
    fixture f = make_fixture(0);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    TypeSelectRecorder *rec = [TypeSelectRecorder new];
    rec.actionRow = 99;
    f.list.delegate = rec;
    f.list.target = rec;
    f.list.action = @selector(tableAction:);
    f.list.ownsSpaceBelow = YES;
    slak_test_key_window(view);
    [view becomeFirstResponder];
    click(s, NSMakePoint(f.list.box.x + 50, f.list.box.y + 40));
    SLIM_CHECK_MSG(s.keyPart == f.list && rec.actionRow == -1 && [rec.log isEqualToArray:@[ @"action" ]],
                   "a click in an empty list takes the keyboard there and sends the action with clicked row -1");
    [rec.log removeAllObjects];
    slim_rect none = [s boxOf:f.list row:0];
    SLIM_CHECK_MSG(!isnan(none.y) && !isnan(none.h),
                   "an empty list's row box is its own box, with no NaN to put in a layer's frame");
    SLIM_CHECK_MSG(![s slakViewKeyboardIsOnList:view] && ![s slakView:view command:SLAK_COMMAND_DOWN] &&
                       ![s slakView:view command:SLAK_COMMAND_LAST_ROW],
                   "an empty list takes no arrow and no End: they go up");
    SLIM_CHECK_MSG(![s slakView:view typed:@"a" key:nil] && rec.log.count == 0,
                   "and a letter goes up without the delegate being asked");

    fixture g = make_fixture(60);
    s = g.surface;
    view = s.view;
    rec = [TypeSelectRecorder new];
    rec.accented = YES;
    g.list.delegate = rec;
    slak_test_key_window(view);
    [view becomeFirstResponder];
    for (int i = 0; i < 6 && s.keyPart != g.list; i++) {
        press_key(view, '\t');
    }
    type_at(s, 'e', 100);
    SLIM_CHECK_MSG(g.list.selected == 4, "a plain e finds \"é row 4\": diacritics are set aside");
    s.uptimeOverride = @(102);
    NSEvent *dead = [NSEvent keyEventWithType:NSEventTypeKeyDown
                                     location:NSZeroPoint
                                modifierFlags:NSEventModifierFlagOption
                                    timestamp:0
                                 windowNumber:0
                                      context:nil
                                   characters:@""
                  charactersIgnoringModifiers:@"e"
                                    isARepeat:NO
                                      keyCode:14];
    SLIM_CHECK_MSG([s slakView:view typed:@"" key:dead] && g.list.selected == 30,
                   "Option-E, a dead key typing nothing, searches by its letter: e from row 4 finds row 30");

    fixture h = make_fixture(1);
    s = h.surface;
    rec = [TypeSelectRecorder new];
    rec.actionRow = 99;
    h.list.target = rec;
    h.list.action = @selector(tableAction:);
    h.list.ownsSpaceBelow = YES;
    click(s, NSMakePoint(h.list.box.x + 50, h.list.box.y + h.list.box.h + 30));
    SLIM_CHECK_MSG(rec.actionRow == -1, "a click below a short list's rows sends its action with clicked row -1");
    h.list.ownsSpaceBelow = NO;
    rec.actionRow = 99;
    click(s, NSMakePoint(h.list.box.x + 50, h.list.box.y + h.list.box.h + 30));
    SLIM_CHECK_MSG(rec.actionRow == 99, "and below a list that does not own that space, nothing is sent");
}

/* A row keeps its layer and its bitmap as its index changes, as a table's
 * row keeps its row view: an insert above it moves its layer down a row and
 * draws nothing but the new row; a remove brings it back; a move carries the
 * same layer to its new place. */
static void surface_keeps_a_rows_layer_across_an_index_shift(void) {
    fixture f = make_fixture(6);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    SlakPart *list = f.list;
    CALayer *layers[6];
    NSUInteger draws[6];
    for (int i = 0; i < 6; i++) {
        slim_id itemId = [s itemIdOfRow:i inList:list];
        SLIM_CHECK_MSG(itemId == row_id(f, i), "a list that never changed keys each row by its index");
        layers[i] = [view layerForItem:itemId];
        draws[i] = [view drawCountForItem:itemId];
        SLIM_CHECK(layers[i] != nil && draws[i] > 0);
    }
    NSUInteger total = view.drawCount;

    [list insertRowsAtIndexes:[NSIndexSet indexSetWithIndex:0]];
    SLIM_CHECK_MSG(list.count == 7 && list.box.h == 140, "an insert lengthens the list by a row");
    for (int i = 0; i < 6; i++) {
        slim_id itemId = [s itemIdOfRow:i + 1 inList:list];
        CALayer *layer = [view layerForItem:itemId];
        SLIM_CHECK_MSG(layer == layers[i], "an insert above a row leaves it its layer");
        SLIM_CHECK_MSG(layer.frame.origin.y == 100 + 20 * (i + 1), "and moves that layer down a row");
        SLIM_CHECK_MSG([view drawCountForItem:itemId] == draws[i], "and draws it no more");
    }
    slim_id fresh = [s itemIdOfRow:0 inList:list];
    CALayer *freshLayer = [view layerForItem:fresh];
    SLIM_CHECK_MSG(freshLayer != nil && freshLayer.frame.origin.y == 100, "the new row has a layer at its place");
    for (int i = 0; i < 6; i++) {
        SLIM_CHECK_MSG(freshLayer != layers[i] && fresh != row_id(f, i), "under a key of its own");
    }
    SLIM_CHECK_MSG(view.drawCount == total + 1, "the insert draws the new row and no other");

    [list removeRowsAtIndexes:[NSIndexSet indexSetWithIndex:0]];
    SLIM_CHECK_MSG(list.count == 6 && [view layerForItem:fresh] == nil, "a removed row's layer goes with it");
    for (int i = 0; i < 6; i++) {
        SLIM_CHECK_MSG([view layerForItem:[s itemIdOfRow:i inList:list]] == layers[i] &&
                           layers[i].frame.origin.y == 100 + 20 * i,
                       "and the rows below move back up with their layers");
    }
    SLIM_CHECK_MSG(view.drawCount == total + 1, "a remove draws nothing");

    [list moveRowAtIndex:5 toIndex:1];
    SLIM_CHECK_MSG([view layerForItem:[s itemIdOfRow:1 inList:list]] == layers[5] && layers[5].frame.origin.y == 120,
                   "a move carries the same layer to the row's new place");
    SLIM_CHECK_MSG([view layerForItem:[s itemIdOfRow:2 inList:list]] == layers[1] && layers[1].frame.origin.y == 140,
                   "and the rows it passed move down with theirs");
    SLIM_CHECK_MSG(view.drawCount == total + 1, "a move draws nothing");
}

/* A list asks its data source's count as the table asks its own (R35): once
 * as the data source is set, once at a full reload and once at a note that
 * the number changed, and never for an insert, a remove or a move. A note
 * keeps every row that stays and adds or drops rows at the end; a full
 * reload makes every row anew. */
static void surface_asks_its_data_source_as_the_table(void) {
    fixture f = make_fixture(6);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    SlakPart *list = f.list;
    SLIM_CHECK_MSG(f.rows.asked == 1 && list.count == 6 && list.box.h == 120,
                   "setting the data source asks the count once and loads the rows");
    [list insertRowsAtIndexes:[NSIndexSet indexSetWithIndex:0]];
    [list removeRowsAtIndexes:[NSIndexSet indexSetWithIndex:0]];
    [list moveRowAtIndex:1 toIndex:3];
    SLIM_CHECK_MSG(f.rows.asked == 1 && list.count == 6, "an insert, a remove and a move ask nothing");

    list.selected = 2;
    [s refresh];
    CALayer *layers[6];
    for (int i = 0; i < 6; i++) {
        layers[i] = [view layerForItem:[s itemIdOfRow:i inList:list]];
    }
    slim_id lastId = [s itemIdOfRow:5 inList:list];
    NSUInteger total = view.drawCount;
    f.rows.rows = 8;
    [list noteNumberOfRowsChanged];
    SLIM_CHECK_MSG(f.rows.asked == 2 && list.count == 8 && list.box.h == 160, "a note asks the count once");
    for (int i = 0; i < 6; i++) {
        SLIM_CHECK_MSG([view layerForItem:[s itemIdOfRow:i inList:list]] == layers[i], "and keeps every row's layer");
    }
    SLIM_CHECK_MSG([view layerForItem:[s itemIdOfRow:7 inList:list]] != nil && view.drawCount == total + 2,
                   "and draws only the rows it adds at the end");
    SLIM_CHECK_MSG(list.selected == 2, "the selection stays on its row");

    f.rows.rows = 4;
    [list noteNumberOfRowsChanged];
    SLIM_CHECK_MSG(f.rows.asked == 3 && list.count == 4 && [view layerForItem:lastId] == nil &&
                       [view layerForItem:[s itemIdOfRow:3 inList:list]] == layers[3],
                   "a note of fewer rows drops them from the end and keeps the rest");

    f.rows.rows = 5;
    [list reloadData];
    /* The new rows are made at the layout after the reload. */
    [view layout];
    SLIM_CHECK_MSG(f.rows.asked == 4 && list.count == 5 && list.box.h == 100, "a full reload asks the count once");
    for (int i = 0; i < 5; i++) {
        CALayer *layer = [view layerForItem:[s itemIdOfRow:i inList:list]];
        SLIM_CHECK(layer != nil);
        for (int j = 0; j < 6; j++) {
            SLIM_CHECK_MSG(layer != layers[j], "and makes every row anew, keeping no old row's layer");
        }
    }
    SLIM_CHECK_MSG(list.selected == 2, "the selection stays where it was while its row is in the list");
    f.rows.rows = 2;
    [list reloadData];
    SLIM_CHECK_MSG(list.selected == -1 && list.count == 2, "and is let go when no row is left to hold it");
    f.rows.rows = 0;
    [list reloadData];
    SLIM_CHECK_MSG(list.count == 0 && list.box.h == 0 && [s boxOf:list row:0].h == 0, "a list may load empty");
}

static NSIndexSet *rows_at(NSUInteger first, NSUInteger count) {
    return [NSIndexSet indexSetWithIndexesInRange:NSMakeRange(first, count)];
}

/* The table's verbs, as R35 read them: the selection follows its row
 * through each with no question and no notice; a removed selected row
 * leaves nothing selected and is told did-change alone, at once, or after
 * the outermost end of a pair; the verbs inside a pair are taken one after
 * another, each against the rows as the ones before it left them; and
 * there is no cursor apart from the selection. */
static void surface_changes_rows_as_the_table(void) {
    [NSApplication sharedApplication];
    fixture f = make_fixture(10);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    SlakPart *list = f.list;
    SurfaceRecorder *owner = [SurfaceRecorder new];
    list.delegate = owner;
    list.selected = 3;
    [s refresh];

    [list insertRowsAtIndexes:rows_at(2, 1)];
    SLIM_CHECK_MSG(list.selected == 4 && list.count == 11, "an insert above the selection pushes it down a row");
    [list removeRowsAtIndexes:rows_at(2, 1)];
    SLIM_CHECK_MSG(list.selected == 3 && list.count == 10, "a remove above it brings it back");
    [list moveRowAtIndex:5 toIndex:1];
    SLIM_CHECK_MSG(list.selected == 4, "a move across it shifts it");
    [list moveRowAtIndex:1 toIndex:5];
    SLIM_CHECK(list.selected == 3);
    [list moveRowAtIndex:3 toIndex:0];
    SLIM_CHECK_MSG(list.selected == 0, "the moved selected row takes the selection with it");
    [list moveRowAtIndex:0 toIndex:3];
    [list insertRowsAtIndexes:rows_at(0, 3)];
    SLIM_CHECK_MSG(list.selected == 6 && list.count == 13, "rows inserted together each take their place");
    [list removeRowsAtIndexes:rows_at(0, 3)];
    SLIM_CHECK(list.selected == 3 && list.count == 10);
    expect_log(owner, @[], "none of it asks or tells the delegate anything");

    [list removeRowsAtIndexes:rows_at(2, 2)];
    SLIM_CHECK_MSG(list.selected == -1 && list.count == 8, "removing the selected row leaves nothing selected");
    expect_log(owner, @[ @"did-change selected=-1" ], "and tells did-change alone, at once");

    slak_test_key_window(view);
    [view becomeFirstResponder];
    for (int i = 0; i < 6 && s.keyPart != list; i++) {
        press_key(view, '\t');
    }
    [owner.log removeAllObjects];
    press_key(view, NSDownArrowFunctionKey);
    SLIM_CHECK_MSG(list.selected == 0, "there is no cursor apart from the selection: Down then selects row 0");

    /* Inside a pair each verb reads the rows as the last one left them. */
    list.selected = 3;
    [s refresh];
    [owner.log removeAllObjects];
    CALayer *row1 = [view layerForItem:[s itemIdOfRow:1 inList:list]];
    CALayer *row2 = [view layerForItem:[s itemIdOfRow:2 inList:list]];
    [list beginUpdates];
    [list insertRowsAtIndexes:rows_at(0, 1)];
    [list removeRowsAtIndexes:rows_at(2, 1)];
    [list endUpdates];
    SLIM_CHECK_MSG([view layerForItem:[s itemIdOfRow:2 inList:list]] == row2 &&
                       [view layerForItem:[s itemIdOfRow:1 inList:list]] != row1 && list.selected == 3,
                   "insert 0 then remove 2 inside a pair removes the row the insert pushed to 2");
    [list beginUpdates];
    [list removeRowsAtIndexes:rows_at(0, 1)];
    [list moveRowAtIndex:5 toIndex:2];
    [list endUpdates];
    SLIM_CHECK_MSG(list.selected == 3, "and a move after a remove names its row as the remove left it");
    [list beginUpdates];
    [list removeRowsAtIndexes:rows_at(4, 1)];
    [list beginUpdates];
    [list insertRowsAtIndexes:rows_at(1, 1)];
    [list endUpdates];
    [list endUpdates];
    SLIM_CHECK_MSG(list.selected == 4, "pairs nest with no difference");
    expect_log(owner, @[], "and none of it tells the delegate anything");

    [list beginUpdates];
    [list beginUpdates];
    [list removeRowsAtIndexes:rows_at(4, 1)];
    SLIM_CHECK_MSG(list.selected == -1, "inside a pair the removed selection already reads none");
    [list endUpdates];
    expect_log(owner, @[], "and an inner end tells nothing");
    [list endUpdates];
    expect_log(owner, @[ @"did-change selected=-1" ], "the outermost end tells did-change");
    [list endUpdates];
    expect_log(owner, @[], "an end with no pair open does nothing");

    [g_looks removeAllObjects];
    NSUInteger draws = view.drawCount;
    CALayer *row4 = [view layerForItem:[s itemIdOfRow:4 inList:list]];
    [list reloadRowsAtIndexes:rows_at(4, 1)];
    SLIM_CHECK_MSG(g_looks[@([s itemIdOfRow:4 inList:list])] != nil && g_looks.count == 1,
                   "reloading a row asks its draw again and no other's");
    SLIM_CHECK_MSG([view layerForItem:[s itemIdOfRow:4 inList:list]] == row4 && view.drawCount == draws,
                   "and keeps its layer, drawing nothing new when nothing changed");
    [list insertRowsAtIndexes:rows_at(99, 1)];
    [list removeRowsAtIndexes:rows_at(99, 1)];
    [list moveRowAtIndex:99 toIndex:0];
    SLIM_CHECK_MSG(list.count == 6, "an index out of range changes nothing");
}

/* A list's owner whose rows are a model of titles, as the reference's
 * changes keep them, for type-select through a change. */
@interface ModelRecorder : NSObject <SlakListDelegate>
@property(nonatomic) NSMutableArray<NSString *> *titles;
@property(nonatomic) NSMutableArray<NSString *> *log;
/* The rows type-select read a title of, in order. */
@property(nonatomic) NSMutableArray<NSNumber *> *read;
@end

@implementation ModelRecorder
- (instancetype)init {
    if ((self = [super init])) {
        _titles = [NSMutableArray array];
        for (int i = 0; i < 60; i++) {
            [_titles addObject:[NSString stringWithFormat:@"%c row %d", 'a' + i % 26, i]];
        }
        _log = [NSMutableArray array];
        _read = [NSMutableArray array];
    }
    return self;
}
- (NSString *)slakList:(SlakPart *)list typeSelectStringForRow:(int)row {
    (void)list;
    [_read addObject:@(row)];
    return row >= 0 && row < (int)_titles.count ? _titles[(NSUInteger)row] : nil;
}
- (void)slakListSelectionIsChanging:(NSNotification *)notification {
    SlakPart *list = notification.userInfo[SlakListKey];
    [_log addObject:[NSString stringWithFormat:@"is-changing selected=%d", list.selected]];
}
- (void)slakListSelectionDidChange:(NSNotification *)notification {
    SlakPart *list = notification.userInfo[SlakListKey];
    [_log addObject:[NSString stringWithFormat:@"did-change selected=%d", list.selected]];
}
- (void)listAction:(SlakPart *)sender {
    [_log addObject:[NSString stringWithFormat:@"action clicked=%d selected=%d", sender.clickedRow, sender.selected]];
}
@end

/* A held type-select search survives a change (R35-search), going on from
 * the index of its last match, which no change moves: after a row inserted
 * at 0 it extends from index 3, where its row stood, and finds its row at 4;
 * after its selected row is removed it goes on from that row's place,
 * finding "d row 55" rather than wrapping to "d row 3" above it. */
static void surface_holds_a_search_through_a_change(void) {
    fixture f = make_fixture(60);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    SlakPart *list = f.list;
    ModelRecorder *model = [ModelRecorder new];
    list.delegate = model;
    slak_test_key_window(view);
    [view becomeFirstResponder];
    for (int i = 0; i < 6 && s.keyPart != list; i++) {
        press_key(view, '\t');
    }
    type_at(s, 'd', 100);
    type_at(s, ' ', 100.2);
    SLIM_CHECK(list.selected == 3);
    [model.titles insertObject:@"new" atIndex:0];
    [list insertRowsAtIndexes:rows_at(0, 1)];
    [model.read removeAllObjects];
    type_at(s, 'r', 100.4);
    SLIM_CHECK_MSG(list.selected == 4 && [model.titles[4] isEqualToString:@"d row 3"],
                   "after an insert at 0 the search extends from its row, now at 4");
    SLIM_CHECK_MSG(model.read.count >= 2 && model.read[0].intValue == 3 && model.read[1].intValue == 4,
                   "walking from index 3, where its match stood before the insert, as the table walks");

    type_at(s, 'd', 103);
    type_at(s, ' ', 103.2);
    SLIM_CHECK(list.selected == 30 && [model.titles[30] isEqualToString:@"d row 29"]);
    [model.titles removeObjectAtIndex:30];
    [model.log removeAllObjects];
    [list removeRowsAtIndexes:rows_at(30, 1)];
    SLIM_CHECK(list.selected == -1);
    type_at(s, 'r', 103.4);
    SLIM_CHECK_MSG(list.selected == 55 && [model.titles[55] isEqualToString:@"d row 55"],
                   "after its row is removed the search goes on from that row's place");
}

/* A press on a part after a list, dragged off it, stays off it when the
 * list's rows change: the change numbers the part's element anew and the
 * press follows it there, but the part is not drawn pressed and the press
 * is not followed as over it until the pointer comes back. */
static void surface_keeps_a_press_off_its_part_through_a_change(void) {
    fixture f = make_fixture(4);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    SlakPart *after = [s addPart:SlakPartMomentary id:part_id("after") at:(slim_point){300, 20} draw:quad_drawer(60, 24)];
    [s refresh];
    [s slakView:view mouse:SlakMouseDown at:middle(after.box)];
    SLIM_CHECK(s.pressedPart == after && last_look(after.partId).pointer == SLIM_POINTER_ACTIVE);
    [s slakView:view mouse:SlakMouseDragged at:NSMakePoint(390, 590)];
    SLIM_CHECK(last_look(after.partId).pointer == SLIM_POINTER_REST &&
               [s slakViewPressTracking:view] == SLAK_TRACK_OFF);
    [f.list insertRowsAtIndexes:rows_at(0, 1)];
    SLIM_CHECK_MSG(s.pressedPart == after, "the press follows its part to its new element");
    SLIM_CHECK_MSG(last_look(after.partId).pointer == SLIM_POINTER_REST,
                   "a change of rows does not draw a part pressed the pointer has left");
    SLIM_CHECK_MSG([s slakViewPressTracking:view] == SLAK_TRACK_OFF, "and the press is still followed as off it");
    [s slakView:view mouse:SlakMouseDragged at:middle(after.box)];
    SLIM_CHECK_MSG(last_look(after.partId).pointer == SLIM_POINTER_ACTIVE &&
                       [s slakViewPressTracking:view] == SLAK_TRACK_OVER,
                   "dragged back, it is pressed again");
    [s slakView:view mouse:SlakMouseUp at:NSMakePoint(390, 590)];
    SLIM_CHECK(s.pressedPart == nil);
}

/* A press in flight through a change (R35-press): the selection moves with
 * its row and nothing is told; at the loop's next tick the list is told
 * is-changing with the moved selection, and the row under the still pointer
 * is not selected; the release tells did-change and acts on the row under
 * the pointer. A pressed row removed is told did-change at once. */
static void surface_holds_a_press_through_a_change(void) {
    [NSApplication sharedApplication];
    fixture f = make_fixture(10);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    SlakPart *list = f.list;
    ModelRecorder *owner = [ModelRecorder new];
    list.delegate = owner;
    list.target = owner;
    list.action = @selector(listAction:);
    NSPoint row5 = middle([s boxOf:list row:5]);

    __block NSArray<NSString *> *duringChange = nil;
    SLIM_CHECK(slak_test_press(view, mouse_event(view, NSEventTypeLeftMouseDown, row5, 1, 0), @[
        ^{
          [owner.log removeAllObjects];
          [list removeRowsAtIndexes:rows_at(2, 1)];
          duringChange = [owner.log copy];
        },
        NSNull.null, mouse_event(view, NSEventTypeLeftMouseUp, row5, 1, 0)
    ]));
    SLIM_CHECK_MSG(duringChange.count == 0, "a change under a press moves the selection and tells nothing");
    NSArray *moved = @[ @"is-changing selected=4", @"did-change selected=4", @"action clicked=5 selected=4" ];
    SLIM_CHECK_MSG([owner.log isEqualToArray:moved],
                   "is-changing at the next tick, then did-change and the action on the row under the pointer");
    SLIM_CHECK_MSG(list.selected == 4, "the row under the still pointer is never selected for it");

    [owner.log removeAllObjects];
    SLIM_CHECK(slak_test_press(view, mouse_event(view, NSEventTypeLeftMouseDown, row5, 1, 0), @[
        ^{
          [owner.log removeAllObjects];
          [list removeRowsAtIndexes:rows_at(5, 1)];
        },
        NSNull.null, mouse_event(view, NSEventTypeLeftMouseUp, row5, 1, 0)
    ]));
    NSArray *removed = @[
        @"did-change selected=-1", @"is-changing selected=-1", @"did-change selected=-1", @"action clicked=5 selected=-1"
    ];
    SLIM_CHECK_MSG([owner.log isEqualToArray:removed],
                   "a pressed row removed: did-change at once, is-changing at the tick, did-change at the release");
}

/* A list's owner that writes down each row's layer as it is made and
 * dropped, as the reference writes the table's row views. */
@interface RowLayerRecorder : NSObject <SlakListDelegate>
@property(nonatomic) NSMutableArray<NSString *> *log;
@end

@implementation RowLayerRecorder

- (instancetype)init {
    if ((self = [super init])) {
        _log = [NSMutableArray array];
    }
    return self;
}

- (void)slakList:(SlakPart *)list didAddRow:(int)row {
    (void)list;
    [_log addObject:[NSString stringWithFormat:@"add %d", row]];
}

- (void)slakList:(SlakPart *)list didRemoveRow:(int)row {
    (void)list;
    [_log addObject:[NSString stringWithFormat:@"remove %d", row]];
}

@end

/* Whether the owner was told what was expected since the last look; the
 * log is emptied. A failure's message is kept for the report, each its own,
 * and the caller stops at the first. */
static bool expect_row_layers(RowLayerRecorder *rec, NSArray<NSString *> *want, const char *what) {
    bool ok = [rec.log isEqualToArray:want];
    if (!ok) {
        char *msg = NULL;
        asprintf(&msg, "%s: told [%s]", what, [rec.log componentsJoinedByString:@", "].UTF8String);
        slim_test_fail(__FILE__, __LINE__, msg);
    }
    [rec.log removeAllObjects];
    return ok;
}

/* Whether a step worked out no more than `most` looks and drew no more than
 * `drawn` items, by the surface's and the view's counts, as above. */
static bool expect_touched(SlakSurface *s, NSUInteger looks, NSUInteger draws, NSUInteger most, NSUInteger drawn,
                           const char *what) {
    NSUInteger looked = s.lookCount - looks, drew = s.view.drawCount - draws;
    bool ok = looked <= most && drew <= drawn;
    if (!ok) {
        char *msg = NULL;
        asprintf(&msg, "%s: %lu looks worked out, %lu items drawn", what, (unsigned long)looked,
                 (unsigned long)drew);
        slim_test_fail(__FILE__, __LINE__, msg);
    }
    return ok;
}

/* A list holds a state and a layer only for the rows in view, as a table
 * holds row views only for its rows in view (R36), and tells its owner as
 * each is made and dropped, a removed row at -1. On a list of 100,000 rows
 * its making, a scroll step, a pointer move and an insert at row 0 each
 * touch a number of rows bounded by what is seen: counted, never timed. */
static void surface_holds_only_the_rows_in_view(void) {
    g_looks = [NSMutableDictionary dictionary];
    NSScrollView *scrollView = [[NSScrollView alloc] initWithFrame:NSMakeRect(0, 0, 200, 100)];
    SlakView *view = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, 200, 20 * 100000)];
    view.scale = 2;
    light(view);
    scrollView.documentView = view;
    SlakSurface *s = [[SlakSurface alloc] initWithView:view root:test_root()];
    SlakPart *list = [s addListWithId:part_id("list") at:(slim_point){0, 0} width:200 draw:quad_drawer(200, 20)];
    RowLayerRecorder *rec = [RowLayerRecorder new];
    list.delegate = rec;
    TestRows *source = [TestRows rows:100000];
    NSUInteger looks = s.lookCount, draws = view.drawCount;
    list.dataSource = source;
    [s refresh];
    SLIM_CHECK(list.count == 100000 && source.asked == 1);
    if (!expect_row_layers(rec, @[ @"add 0", @"add 1", @"add 2", @"add 3", @"add 4" ],
                           "making the list makes a layer for each row in view and no other")) {
        return;
    }
    SLIM_CHECK_MSG(view.rowItems.count == 5 && [view layerForItem:[s itemIdOfRow:5 inList:list]] == nil,
                   "and holds a state for those rows alone");
    /* The five rows, and the two marks the view draws as it first takes
     * the items. */
    if (!expect_touched(s, looks, draws, 40, 5 + 2, "making the list")) {
        return;
    }

    looks = s.lookCount;
    draws = view.drawCount;
    NSClipView *clip = scrollView.contentView;
    [clip scrollToPoint:NSMakePoint(0, 20)];
    [scrollView reflectScrolledClipView:clip];
    if (!expect_row_layers(rec, @[ @"remove 0", @"add 5" ],
                           "a scroll of a row drops the row that left and makes the one that arrived")) {
        return;
    }
    SLIM_CHECK(view.rowItems.count == 5);
    if (!expect_touched(s, looks, draws, 10, 1, "a scroll step")) {
        return;
    }

    looks = s.lookCount;
    draws = view.drawCount;
    [s slakView:view mouse:SlakMouseMoved at:NSMakePoint(100, 50)];
    SLIM_CHECK(last_look([s itemIdOfRow:2 inList:list]).pointer == SLIM_POINTER_HOVER);
    if (!expect_row_layers(rec, @[], "a pointer move makes and drops nothing") ||
        !expect_touched(s, looks, draws, 10, 1, "a pointer move")) {
        return;
    }

    looks = s.lookCount;
    draws = view.drawCount;
    [list insertRowsAtIndexes:rows_at(0, 1)];
    SLIM_CHECK_MSG(list.count == 100001 && clip.bounds.origin.y == 20, "an insert at 0 leaves the scroll where it was");
    if (!expect_row_layers(rec, @[ @"add 1" ], "an insert above what is seen brings a row into it")) {
        return;
    }
    /* The row it pushed out of sight is held until the change is over, as
     * the table holds its view a moment after a plain insert (R35). */
    [view finishRowMotion];
    if (!expect_row_layers(rec, @[ @"remove 6" ], "and lets go the row it pushed out once the change is over")) {
        return;
    }
    SLIM_CHECK(view.rowItems.count == 5);
    if (!expect_touched(s, looks, draws, 30, 6, "an insert at row 0")) {
        return;
    }

    [list removeRowsAtIndexes:rows_at(3, 1)];
    if (!expect_row_layers(rec, @[ @"remove -1", @"add 5" ], "a removed row in view is dropped at -1")) {
        return;
    }
    SLIM_CHECK(view.rowItems.count == 5 && source.asked == 1);

    /* A full reload drops every row's layer at the row it stood at, from
     * the top, before it asks the count, and makes each anew at the layout
     * after it, as the table drops and makes its views (R35). */
    [view finishRowMotion];
    [rec.log removeAllObjects];
    [list reloadData];
    if (!expect_row_layers(rec, @[ @"remove 1", @"remove 2", @"remove 3", @"remove 4", @"remove 5" ],
                           "a full reload tells each dropped row at its own row, in order")) {
        return;
    }
    [view layout];
    if (!expect_row_layers(rec, @[ @"add 1", @"add 2", @"add 3", @"add 4", @"add 5" ],
                           "and makes the new rows at the next layout")) {
        return;
    }
    SLIM_CHECK(view.rowItems.count == 5 && source.asked == 2);

    /* Inside a pair the rows are placed once, at the close, as the table
     * lays its rows out at `endUpdates` (R35-pairs): row 3 removed and a row
     * inserted at 1 drop the one and make the other, and the row at the
     * bottom edge is neither brought in by the remove nor sent out by the
     * insert. The count follows each verb at once. */
    [list beginUpdates];
    [list removeRowsAtIndexes:rows_at(3, 1)];
    [list insertRowsAtIndexes:rows_at(1, 1)];
    SLIM_CHECK_MSG(rec.log.count == 0 && list.count == 100000, "a pair places nothing before its close");
    [list endUpdates];
    NSSet<NSString *> *paired = [NSSet setWithArray:rec.log];
    SLIM_CHECK_MSG((rec.log.count == 2 && [paired isEqualToSet:[NSSet setWithArray:@[ @"remove -1", @"add 1" ]]]),
                   "and its close drops the removed row and makes the inserted one, and nothing else");
    [rec.log removeAllObjects];
    SLIM_CHECK(view.rowItems.count == 5);
}

/* A delegate that gives rows their own heights, -1 for any it has none
 * for, and writes down each row it is asked about. */
@interface HeightAsker : NSObject <SlakListDelegate>
@property(nonatomic) NSMutableDictionary<NSNumber *, NSNumber *> *heights;
@property(nonatomic) NSMutableArray<NSNumber *> *asked;
@end

@implementation HeightAsker

- (instancetype)init {
    if ((self = [super init])) {
        _heights = [NSMutableDictionary dictionary];
        _asked = [NSMutableArray array];
    }
    return self;
}

- (float)slakList:(SlakPart *)list heightOfRow:(int)row {
    (void)list;
    [_asked addObject:@(row)];
    NSNumber *h = _heights[@(row)];
    return h ? h.floatValue : -1;
}

/* Whether the rows asked since the last look were `want`; the record is
 * emptied. */
- (BOOL)askedExactly:(NSArray<NSNumber *> *)want {
    BOOL ok = [_asked isEqualToArray:want];
    [_asked removeAllObjects];
    return ok;
}

@end

static NSArray<NSNumber *> *rows_0_to(int n) {
    NSMutableArray<NSNumber *> *rows = [NSMutableArray array];
    for (int i = 0; i < n; i++) {
        [rows addObject:@(i)];
    }
    return rows;
}

/* A list's rows take the heights its delegate gives, -1 for the list's own,
 * and the list asks them when the table was read to (R36): every row's at a
 * load and a full reload, the new rows' at a note of the count, the named
 * rows' at a note of their heights, an inserted row's at its place, a moved
 * row's at its new index, and none at a reload of rows or a remove. Each
 * change re-tiles the rows, and the pointer finds a row by where it is. */
static void surface_takes_row_heights_as_the_table(void) {
    fixture f = make_fixture(6);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    SlakPart *list = f.list;
    HeightAsker *asker = [HeightAsker new];
    asker.heights[@1] = @50;
    list.delegate = asker;
    list.dataSource = f.rows;
    [s refresh];
    /* The rows are made at the layout after the load. */
    [view layout];
    SLIM_CHECK_MSG([asker askedExactly:rows_0_to(6)], "a load asks every row's height once");
    SLIM_CHECK_MSG(list.rowHeight == 20 && list.box.h == 150, "a row answered -1 takes the list's height");
    slim_rect r1 = [s boxOf:list row:1], r2 = [s boxOf:list row:2];
    SLIM_CHECK_MSG(r1.y == 120 && r1.h == 50 && r2.y == 170 && r2.h == 20, "the rows tile by their heights");
    CALayer *layer2 = [view layerForItem:[s itemIdOfRow:2 inList:list]];
    SLIM_CHECK_MSG(layer2 && layer2.frame.origin.y == 170 && layer2.frame.size.height == 20,
                   "and each row's layer stands at its row");
    [s slakView:view mouse:SlakMouseMoved at:NSMakePoint(40, 160)];
    SLIM_CHECK_MSG(last_look([s itemIdOfRow:1 inList:list]).pointer == SLIM_POINTER_HOVER,
                   "the pointer finds the tall row it is over");

    [list reloadRowsAtIndexes:rows_at(2, 1)];
    SLIM_CHECK_MSG([asker askedExactly:@[]], "a reload of rows asks no height");
    [list reloadData];
    SLIM_CHECK_MSG([asker askedExactly:rows_0_to(6)], "a full reload asks every row's again");
    f.rows.rows = 8;
    [list noteNumberOfRowsChanged];
    SLIM_CHECK_MSG(([asker askedExactly:@[ @6, @7 ]]), "a note of the count asks only the new rows'");
    SLIM_CHECK(list.box.h == 190);

    asker.heights[@3] = @40;
    [list noteHeightOfRowsWithIndexesChanged:rows_at(3, 1)];
    SLIM_CHECK_MSG([asker askedExactly:@[ @3 ]], "a note of heights asks the named rows'");
    slim_rect r4 = [s boxOf:list row:4];
    CALayer *layer4 = [view layerForItem:[s itemIdOfRow:4 inList:list]];
    SLIM_CHECK_MSG(list.box.h == 210 && r4.y == 230 && layer4.frame.origin.y == 230,
                   "and re-tiles the rows below them");
    CABasicAnimation *shift = (CABasicAnimation *)[layer4 animationForKey:@"position"];
    SLIM_CHECK_MSG(shift && shift.duration == 0.2 && [shift.fromValue pointValue].y == 210,
                   "which move there over the table's 0.2 s");
    [view finishRowMotion];

    [list insertRowsAtIndexes:rows_at(0, 1)];
    SLIM_CHECK_MSG([asker askedExactly:@[ @0 ]], "an insert asks the new row's");
    SLIM_CHECK_MSG([s boxOf:list row:2].h == 50 && [s boxOf:list row:4].h == 40 && list.box.h == 230,
                   "and the rows below keep theirs unasked");
    [list removeRowsAtIndexes:rows_at(0, 1)];
    SLIM_CHECK_MSG([asker askedExactly:@[]] && [s boxOf:list row:1].h == 50 && list.box.h == 210,
                   "a remove asks none");
    [asker.heights removeAllObjects];
    asker.heights[@2] = @40;
    asker.heights[@4] = @50;
    [list moveRowAtIndex:1 toIndex:4];
    SLIM_CHECK_MSG([asker askedExactly:@[ @4 ]], "a move asks the moved row's at its new index");
    SLIM_CHECK_MSG([s boxOf:list row:4].h == 50 && [s boxOf:list row:2].h == 40 && [s boxOf:list row:4].y == 200,
                   "and the rows it passes keep theirs");

    list.rowHeight = 30;
    SLIM_CHECK_MSG([asker askedExactly:@[]] && list.box.h == 270 && [s boxOf:list row:5].y == 280,
                   "a list height set re-tiles every row that takes it, asking nothing");
}

/* The layer of row `row` of the fixture's list. */
static CALayer *row_layer(fixture f, int row) {
    return [f.surface.view layerForItem:[f.surface itemIdOfRow:row inList:f.list]];
}

/* Whether `animation` animates `keyPath` on the table's motion (R37):
 * `seconds` long, on the ease-out curve, (0, 0) and (0.58, 1). */
static bool on_table_curve(CAAnimation *animation, NSString *keyPath, NSTimeInterval seconds) {
    if (![animation isKindOfClass:CABasicAnimation.class] || ![((CABasicAnimation *)animation).keyPath isEqual:keyPath] ||
        fabs(animation.duration - seconds) > 1e-9) {
        return false;
    }
    float c1[2], c2[2];
    [animation.timingFunction getControlPointAtIndex:1 values:c1];
    [animation.timingFunction getControlPointAtIndex:2 values:c2];
    return c1[0] == 0 && c1[1] == 0 && fabsf(c2[0] - 0.58f) < 1e-6f && c2[1] == 1;
}

static CGPoint from_point(CAAnimation *animation) {
    return NSPointToCGPoint([((CABasicAnimation *)animation).fromValue pointValue]);
}

/* A change moves the rows as the table's does (R37): an insert and a remove
 * by their option over 0.2 s, the rows below making room or closing up on
 * the same, and a move over 0.4 s. The selected row's look travels with its
 * layer; a selected row removed under an animation leaves drawn selected
 * while the selection reads none, and is told removed as its motion ends. */
static void surface_animates_rows_as_the_table(void) {
    fixture f = make_fixture(6);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    SlakPart *list = f.list;
    RowLayerRecorder *rec = [RowLayerRecorder new];
    list.delegate = rec;
    list.selected = 3;
    [s refresh];
    CALayer *above = row_layer(f, 1), *selected = row_layer(f, 3);

    [list insertRowsAtIndexes:rows_at(2, 1) withAnimation:SlakRowAnimationFade];
    CALayer *arrived = row_layer(f, 2);
    CAAnimation *fade = [arrived animationForKey:@"opacity"];
    SLIM_CHECK_MSG(on_table_curve(fade, @"opacity", 0.2) && [((CABasicAnimation *)fade).fromValue floatValue] == 0 &&
                       arrived.opacity == 1,
                   "a row inserted under fade fades in over the table's 0.2 s");
    CAAnimation *push = [selected animationForKey:@"position"];
    SLIM_CHECK_MSG(on_table_curve(push, @"position", 0.2) && from_point(push).y == 160 && selected.position.y == 180,
                   "the rows below move down from where they stood on the same");
    SLIM_CHECK_MSG([above animationForKey:@"position"] == nil, "and the rows above stay still");
    SLIM_CHECK_MSG(list.selected == 4 && row_layer(f, 4) == selected && last_look([s itemIdOfRow:4 inList:list]).selected == 4,
                   "the selection travels with its row, drawn once at its new place");
    [view finishRowMotion];
    SLIM_CHECK(expect_row_layers(rec, @[ @"add 2" ], "the inserted row is made"));

    slim_id goneId = [s itemIdOfRow:4 inList:list];
    [list removeRowsAtIndexes:rows_at(4, 1) withAnimation:SlakRowAnimationFade];
    SLIM_CHECK_MSG(list.selected == -1 && [view layerForItem:goneId] == nil, "a removed selected row leaves nothing selected");
    CAAnimation *out = [selected animationForKey:@"opacity"];
    SLIM_CHECK_MSG(selected.superlayer != nil && view.leavingRowCount == 1 && selected.opacity == 0 &&
                       on_table_curve(out, @"opacity", 0.2),
                   "and fades out in its place");
    SLIM_CHECK_MSG(last_look(goneId).selected >= 0, "still drawn selected as it goes");
    SLIM_CHECK(expect_row_layers(rec, @[], "and is not told removed while it goes"));
    [view finishRowMotion];
    SLIM_CHECK_MSG(selected.superlayer == nil && view.leavingRowCount == 0, "its motion ended, it is gone");
    SLIM_CHECK(expect_row_layers(rec, @[ @"remove -1" ], "and told removed then"));

    CALayer *first = row_layer(f, 0), *second = row_layer(f, 1);
    [list moveRowAtIndex:0 toIndex:4];
    SLIM_CHECK_MSG(row_layer(f, 4) == first && on_table_curve([first animationForKey:@"position"], @"position", 0.4) &&
                       from_point([first animationForKey:@"position"]).y == 100 && first.position.y == 180,
                   "a move carries its row over the table's 0.4 s");
    SLIM_CHECK_MSG(on_table_curve([second animationForKey:@"position"], @"position", 0.4),
                   "and the rows it passes on the same");
    [view finishRowMotion];

    [list insertRowsAtIndexes:rows_at(0, 1) withAnimation:SlakRowAnimationGap];
    CABasicAnimation *hold = (CABasicAnimation *)[row_layer(f, 0) animationForKey:@"opacity"];
    SLIM_CHECK_MSG(hold && [hold.fromValue floatValue] == 0 && [hold.toValue floatValue] == 0 && hold.duration == 0.2,
                   "gap hides an inserted row while its room opens");
    [view finishRowMotion];
    [rec.log removeAllObjects];
    [list removeRowsAtIndexes:rows_at(0, 1) withAnimation:SlakRowAnimationGap];
    SLIM_CHECK_MSG(view.leavingRowCount == 1 && view.leavingRowLayers.allValues.firstObject.opacity == 0,
                   "and takes a removed row from sight at once");
    SLIM_CHECK(expect_row_layers(rec, @[], "telling nothing while the gap closes"));
    [view finishRowMotion];
    SLIM_CHECK(view.leavingRowCount == 0 && expect_row_layers(rec, @[ @"remove -1" ], "and lets it go as the gap has closed"));

    [list insertRowsAtIndexes:rows_at(1, 1) withAnimation:SlakRowAnimationSlideLeft];
    CALayer *slid = row_layer(f, 1);
    SLIM_CHECK_MSG(from_point([slid animationForKey:@"position"]).x == 20 - 200 && slid.position.x == 20,
                   "slide left brings a row in from one row's width to the left");
    [view finishRowMotion];
    [list removeRowsAtIndexes:rows_at(1, 1) withAnimation:SlakRowAnimationSlideRight];
    SLIM_CHECK_MSG(view.leavingRowCount == 1 && slid.position.x == 20 + 200 &&
                       from_point([slid animationForKey:@"position"]).x == 20,
                   "slide right takes a row out to one row's width to the right");
    [view finishRowMotion];

    for (int i = 0; i < 2; i++) {
        SlakRowAnimation wipe = i == 0 ? SlakRowAnimationSlideUp : SlakRowAnimationSlideDown;
        [list insertRowsAtIndexes:rows_at(1, 1) withAnimation:wipe];
        CALayer *wiped = row_layer(f, 1);
        CABasicAnimation *open = (CABasicAnimation *)[wiped.mask animationForKey:@"bounds"];
        SLIM_CHECK_MSG(wiped.mask && wiped.mask.position.y == 0 && wiped.mask.bounds.size.height == 20 && open &&
                           NSRectToCGRect([open.fromValue rectValue]).size.height == 0 && open.duration == 0.2,
                       "slide up and down wipe a row in through a clip pinned to its top");
        [view finishRowMotion];
        SLIM_CHECK_MSG(wiped.mask == nil, "and take the clip away as the motion ends");
        [list removeRowsAtIndexes:rows_at(1, 1) withAnimation:wipe];
        SLIM_CHECK_MSG(view.leavingRowCount == 1 && wiped.mask.bounds.size.height == 0 &&
                           NSRectToCGRect([((CABasicAnimation *)[wiped.mask animationForKey:@"bounds"]).fromValue rectValue])
                                   .size.height == 20,
                       "and wipe it out again");
        [view finishRowMotion];
    }

    CALayer *still = row_layer(f, 2);
    [list insertRowsAtIndexes:rows_at(0, 1)];
    SLIM_CHECK_MSG([still animationForKey:@"position"] == nil && [row_layer(f, 0) animationForKey:@"opacity"] == nil,
                   "under none nothing animates");
    [view finishRowMotion];
    [rec.log removeAllObjects];
    [list removeRowsAtIndexes:rows_at(0, 1)];
    SLIM_CHECK(view.leavingRowCount == 0 && expect_row_layers(rec, @[ @"remove -1" ], "and a removed row goes at once"));
}

/* A row an animated change pushes out of what is seen keeps its layer,
 * moving with the rest, and is let go as the motion ends, as the table
 * drops a row view it pushed out once its animation ends (R35); a row the
 * change brings in comes with its neighbours. The caret travels with its
 * row. */
static void surface_holds_a_pushed_row_through_its_motion(void) {
    fixture f = make_fixture(30);
    SlakSurface *s = f.surface;
    SlakView *view = s.view;
    SlakPart *list = f.list;
    RowLayerRecorder *rec = [RowLayerRecorder new];
    list.delegate = rec;
    CALayer *caret = [view layerForItem:s.caretId];
    slak_test_key_window(view);
    [view becomeFirstResponder];
    for (int i = 0; i < 4; i++) {
        press_key(view, '\t');
    }
    press_key(view, NSDownArrowFunctionKey);
    SLIM_CHECK_MSG(s.keyPart == list && list.selected == 0 && !caret.hidden && caret.position.y < 120,
                   "the caret stands on the first row");
    CGPoint caretWas = caret.position;
    CALayer *bottom = row_layer(f, 24);
    [list insertRowsAtIndexes:rows_at(0, 1) withAnimation:SlakRowAnimationFade];
    SLIM_CHECK_MSG(list.selected == 1 && caret.position.y == caretWas.y + 20 &&
                       on_table_curve([caret animationForKey:@"position"], @"position", 0.2) &&
                       from_point([caret animationForKey:@"position"]).y == caretWas.y,
                   "the caret travels with its row on the row's motion");
    SLIM_CHECK_MSG(row_layer(f, 25) == bottom && bottom.superlayer && bottom.position.y == 600 &&
                       from_point([bottom animationForKey:@"position"]).y == 580,
                   "a row pushed out of view keeps its layer and moves out with the rest");
    SLIM_CHECK(expect_row_layers(rec, @[ @"add 0" ], "and is not let go yet"));
    [view finishRowMotion];
    SLIM_CHECK_MSG(row_layer(f, 25) == nil, "as the motion ends it is let go");
    SLIM_CHECK(expect_row_layers(rec, @[ @"remove 25" ], "and told so"));

    [list removeRowsAtIndexes:rows_at(0, 1) withAnimation:SlakRowAnimationFade];
    CALayer *brought = row_layer(f, 24);
    SLIM_CHECK_MSG(brought && brought.position.y == 580 && from_point([brought animationForKey:@"position"]).y == 600,
                   "a row the change brings into view comes up with its neighbours");
    [view finishRowMotion];
}

const slim_test_case slak_surface_tests[] = {
    {"slak surface: lays out its parts", surface_lays_out_its_parts},
    {"slak surface: redraws only what changed", surface_redraws_only_what_changed},
    {"slak surface: a click activates by the part's kind", surface_activates_by_kind},
    {"slak surface: the release decides", surface_release_decides},
    {"slak surface: a switch released off it takes the pointer's side", surface_switch_released_off_it},
    {"slak surface: a disabled part takes nothing", surface_leaves_a_disabled_part_alone},
    {"slak surface: the stops follow the setting", surface_stops_follow_the_setting},
    {"slak surface: a window opens on the first stop", surface_window_opens_on_the_first_stop},
    {"slak surface: typed text moves no stop it cannot use", surface_typed_text_moves_no_stop_it_cannot_use},
    {"slak surface: takes the keys", surface_takes_the_keys},
    {"slak surface: reveals the selection", surface_reveals_the_selection},
    {"slak surface: a press through the view", surface_press_through_the_view},
    {"slak surface: three things cancel a press", surface_press_cancels},
    {"slak surface: hover is held off during a press", surface_holds_hover_off_during_a_press},
    {"slak surface: parts send their actions through the application", surface_sends_actions_from_its_parts},
    {"slak surface: a list tells its owner in the table's order", surface_tells_a_lists_owner_in_the_tables_order},
    {"slak surface: a list type-selects as the table does", surface_type_selects_as_the_table},
    {"slak surface: a list reads as the table at its edges", surface_list_reads_as_the_table_at_its_edges},
    {"slak view: keeps the lit record", view_keeps_the_lit_record},
    {"slak surface: follows the lit state", surface_follows_the_lit_state},
    {"slak surface: lays its parts out in the view's layout", surface_lays_out_in_layout},
    {"slak surface: hover is held off while a list scrolls", surface_holds_hover_off_while_scrolling},
    {"slak surface: a row keeps its layer as its index changes", surface_keeps_a_rows_layer_across_an_index_shift},
    {"slak surface: a list asks its data source as the table does", surface_asks_its_data_source_as_the_table},
    {"slak surface: a list's rows change as the table's do", surface_changes_rows_as_the_table},
    {"slak surface: a held search survives a change", surface_holds_a_search_through_a_change},
    {"slak surface: a press in flight survives a change", surface_holds_a_press_through_a_change},
    {"slak surface: a press off its part stays off through a change",
     surface_keeps_a_press_off_its_part_through_a_change},
    {"slak surface: a list holds only the rows in view", surface_holds_only_the_rows_in_view},
    {"slak surface: a list takes row heights as the table does", surface_takes_row_heights_as_the_table},
    {"slak surface: a list's rows move as the table's do", surface_animates_rows_as_the_table},
    {"slak surface: a pushed row is held through its motion", surface_holds_a_pushed_row_through_its_motion},
    {NULL, NULL},
};
