/*
 * test_slak_live.m — the gallery's live page, driven without a window.
 *
 * The keys and the pointer go in through the view as AppKit would deliver
 * them, and what comes out is read from the layer tree: which marks show,
 * where they stand, and which layers were drawn again.
 */
#import <AppKit/AppKit.h>

#import "SlakView.h"
#import "SlakViewTrace.h"
#import "live.h"
#import "slak_test_press.h"
#import "slak_test_window.h"

#include "slak_input.h"
#include "slim_test.h"

static slim_id live_id(const char *name) {
    return slim_id_child(slim_id_child(slim_id_root(), "live"), name);
}

static slim_id row_id(uint32_t i) {
    return slim_id_index(live_id("list"), i);
}

/* The page stands in a visible key window of the active app, which no test
 * process has. */
static void light(SlakView *view) {
    view.windowVisibleOverride = @YES;
    view.windowKeyOverride = @YES;
    view.appActiveOverride = @YES;
}

static void press_key_with(SlakView *view, unichar key, NSEventModifierFlags flags) {
    NSString *chars = [NSString stringWithFormat:@"%C", key];
    [view keyDown:[NSEvent keyEventWithType:NSEventTypeKeyDown
                                   location:NSZeroPoint
                              modifierFlags:flags
                                  timestamp:0
                               windowNumber:0
                                    context:nil
                                 characters:chars
                charactersIgnoringModifiers:chars
                                  isARepeat:NO
                                    keyCode:0]];
}

static void press_key(SlakView *view, unichar key) {
    press_key_with(view, key, 0);
}

static NSPoint centre(CALayer *layer) {
    return NSMakePoint(CGRectGetMidX(layer.frame), CGRectGetMidY(layer.frame));
}

/* With Keyboard navigation on, Tab rings the first control; Tab on to the
 * list trades the ring for a caret on the first row; Down selects there,
 * and Down again moves the selection and the caret's layer a row without
 * drawing the caret again; Space changes nothing more. A click leaves no
 * mark. */
static void live_page_keys_move_the_marks(void) {
    const slim_theme *theme = slim_theme_named("ironclad");
    SLIM_CHECK(theme);
    SlakLivePage *page = [[SlakLivePage alloc] initWithTheme:theme];
    SlakView *view = page.pageView;
    light(view);
    view.scale = 2;
    view.fullKeyboardAccessOverride = @YES;
    CALayer *ring = [view layerForItem:live_id("focus-ring")];
    CALayer *caret = [view layerForItem:live_id("focus-caret")];
    SLIM_CHECK(ring && caret);
    SLIM_CHECK_MSG(ring.hidden && caret.hidden, "no mark shows before the keyboard arrives");

    /* Arriving by a click, as a window with no key-view direction does. */
    slak_test_key_window(view);
    [view becomeFirstResponder];
    SLIM_CHECK_MSG(ring.hidden, "the keyboard arriving by a click leaves no ring");

    press_key(view, '\t');
    CALayer *save = [view layerForItem:live_id("save")];
    SLIM_CHECK_MSG(!ring.hidden, "Tab rings the first control");
    SLIM_CHECK_MSG(CGRectContainsRect(ring.frame, CGRectInset(save.frame, 6, 6)) &&
                       !CGRectContainsRect(CGRectInset(save.frame, 6, 6), ring.frame),
                   "the ring stands outside the control's box");

    for (int i = 0; i < 4; i++) {
        press_key(view, '\t');
    }
    CALayer *row0 = [view layerForItem:row_id(0)];
    CALayer *row1 = [view layerForItem:row_id(1)];
    SLIM_CHECK_MSG(ring.hidden && !caret.hidden, "the list wears a caret and no ring");
    SLIM_CHECK(CGPointEqualToPoint(caret.frame.origin, row0.frame.origin));
    NSUInteger caretDraws = [view drawCountForItem:live_id("focus-caret")];
    NSUInteger row0Draws = [view drawCountForItem:row_id(0)];
    NSUInteger row1Draws = [view drawCountForItem:row_id(1)];

    press_key(view, NSDownArrowFunctionKey);
    SLIM_CHECK_MSG(CGPointEqualToPoint(caret.frame.origin, row0.frame.origin),
                   "Down with nothing selected selects the first row, under the caret");
    SLIM_CHECK_MSG([view drawCountForItem:row_id(0)] == row0Draws + 1, "the row it selects redraws");
    press_key(view, NSDownArrowFunctionKey);
    SLIM_CHECK_MSG(CGPointEqualToPoint(caret.frame.origin, row1.frame.origin),
                   "Down moves the caret to the next row");
    SLIM_CHECK_MSG([view drawCountForItem:live_id("focus-caret")] == caretDraws,
                   "the caret's layer moved and was not drawn again");
    SLIM_CHECK_MSG([view drawCountForItem:row_id(1)] == row1Draws + 1 &&
                       [view drawCountForItem:row_id(0)] == row0Draws + 2,
                   "the selection moved with it, redrawing the row it left and the row it reached");

    press_key(view, ' ');
    SLIM_CHECK_MSG([view drawCountForItem:row_id(1)] == row1Draws + 1,
                   "Space on the selected row redraws nothing");
    SLIM_CHECK([view drawCountForItem:row_id(0)] == row0Draws + 2);

    /* A click on the first button presses it and leaves the keyboard on the
     * list, where the table keeps it through a click on a control (R30). */
    NSPoint at = centre(save);
    NSUInteger badgeDraws = [view drawCountForItem:live_id("saved")];
    [view.input slakView:view mouse:SlakMouseDown at:at];
    [view.input slakView:view mouse:SlakMouseUp at:at];
    SLIM_CHECK_MSG(ring.hidden && !caret.hidden, "a click on a button leaves the list its caret");
    SLIM_CHECK_MSG([view drawCountForItem:live_id("saved")] == badgeDraws + 1,
                   "the press was a click: the count it bumps was drawn again");

    /* Hovering a row draws that row and no other. */
    row0Draws = [view drawCountForItem:row_id(0)];
    NSUInteger row2Draws = [view drawCountForItem:row_id(2)];
    [view.input slakView:view mouse:SlakMouseMoved at:centre([view layerForItem:row_id(2)])];
    SLIM_CHECK_MSG([view drawCountForItem:row_id(2)] == row2Draws + 1, "the hovered row redraws");
    SLIM_CHECK([view drawCountForItem:row_id(0)] == row0Draws);
}

/* With Keyboard navigation off, Tab reaches the list alone: a view whose
 * only stops are controls is no key view, and the list's view is. On, the
 * strip's button is a stop too. */
static void live_page_tab_follows_the_setting(void) {
    SlakLivePage *page = [[SlakLivePage alloc] initWithTheme:slim_theme_named("ironclad")];
    SlakView *view = page.pageView;
    light(view);
    view.scale = 2;
    view.fullKeyboardAccessOverride = @NO;
    page.stripView.fullKeyboardAccessOverride = @NO;
    SLIM_CHECK_MSG(view.canBecomeKeyView, "the page's list is a stop whatever the setting");
    SLIM_CHECK_MSG(!page.stripView.canBecomeKeyView, "the strip's lone button is not, setting off");
    page.stripView.fullKeyboardAccessOverride = @YES;
    SLIM_CHECK_MSG(page.stripView.canBecomeKeyView, "and is, setting on");

    CALayer *ring = [view layerForItem:live_id("focus-ring")];
    CALayer *caret = [view layerForItem:live_id("focus-caret")];
    [view becomeFirstResponder];
    press_key(view, '\t');
    SLIM_CHECK_MSG(ring.hidden && !caret.hidden, "Tab passes over the controls to the list");
    NSUInteger badgeDraws = [view drawCountForItem:live_id("saved")];
    press_key(view, '\r');
    SLIM_CHECK_MSG([view drawCountForItem:live_id("saved")] == badgeDraws, "Return does nothing");
}

/* The segmented control's arrows move a keyboard mark, the ring with it,
 * wrapping at either end, and select nothing; Space selects the marked
 * segment. */
static void live_page_segment_mark_moves_before_space(void) {
    SlakLivePage *page = [[SlakLivePage alloc] initWithTheme:slim_theme_named("ironclad")];
    SlakView *view = page.pageView;
    light(view);
    view.scale = 2;
    view.fullKeyboardAccessOverride = @YES;
    slak_test_key_window(view);
    [view becomeFirstResponder];
    for (int i = 0; i < 4; i++) {
        press_key(view, '\t');
    }
    CALayer *ring = [view layerForItem:live_id("focus-ring")];
    CALayer *range = [view layerForItem:live_id("range")];
    SLIM_CHECK_MSG(!ring.hidden && fabs(CGRectGetMidX(ring.frame) - CGRectGetMidX(range.frame)) < 1,
                   "the ring stands round the selected middle segment");
    CGFloat was = ring.frame.origin.x;
    NSUInteger rangeDraws = [view drawCountForItem:live_id("range")];
    press_key(view, NSRightArrowFunctionKey);
    SLIM_CHECK_MSG(ring.frame.origin.x > was, "Right moves the mark, and the ring with it");
    SLIM_CHECK_MSG([view drawCountForItem:live_id("range")] == rangeDraws,
                   "and selects nothing: the control is not drawn again");
    press_key(view, NSRightArrowFunctionKey);
    SLIM_CHECK_MSG(ring.frame.origin.x < was, "from the last segment Right wraps to the first, as a native one's (R28)");
    press_key(view, ' ');
    /* Drawn again, and perhaps twice: the key's press shows its pressed
     * look on the segment it selects, as a native one's does (R33). */
    SLIM_CHECK_MSG([view drawCountForItem:live_id("range")] > rangeDraws,
                   "Space selects the marked segment");
}

/* Space acts on a button at the key's press and on every repeat, and the
 * button shows its pressed look for a tenth of a second and then lets it go
 * with the key still down. */
static void live_page_space_presses_for_a_tenth(void) {
    SlakLivePage *page = [[SlakLivePage alloc] initWithTheme:slim_theme_named("ironclad")];
    SlakView *view = page.pageView;
    light(view);
    view.scale = 2;
    view.fullKeyboardAccessOverride = @YES;
    slak_test_key_window(view);
    [view becomeFirstResponder];
    press_key(view, '\t');
    NSUInteger badgeDraws = [view drawCountForItem:live_id("saved")];
    NSUInteger saveDraws = [view drawCountForItem:live_id("save")];
    press_key(view, ' ');
    SLIM_CHECK_MSG([view drawCountForItem:live_id("saved")] == badgeDraws + 1, "Space acts at once");
    SLIM_CHECK_MSG([view drawCountForItem:live_id("save")] == saveDraws + 1,
                   "and the button shows itself pressed");
    press_key(view, ' ');
    SLIM_CHECK_MSG([view drawCountForItem:live_id("saved")] == badgeDraws + 2, "a repeat acts again");
    NSUInteger pressedDraws = [view drawCountForItem:live_id("save")];
    [NSRunLoop.currentRunLoop
        runUntilDate:[NSDate dateWithTimeIntervalSinceNow:SLAK_KEY_PRESS_SECONDS * 3]];
    SLIM_CHECK_MSG([view drawCountForItem:live_id("save")] == pressedDraws + 1,
                   "the pressed look is let go once, after the last press");
}

/* A press dragged off its control does not activate it. */
static void live_page_press_dragged_off_does_nothing(void) {
    SlakLivePage *page = [[SlakLivePage alloc] initWithTheme:slim_theme_named("ironclad")];
    SlakView *view = page.pageView;
    light(view);
    view.scale = 2;
    CALayer *save = [view layerForItem:live_id("save")];
    NSUInteger badgeDraws = [view drawCountForItem:live_id("saved")];
    [view.input slakView:view mouse:SlakMouseDown at:centre(save)];
    [view.input slakView:view mouse:SlakMouseDragged at:NSMakePoint(500, 400)];
    [view.input slakView:view mouse:SlakMouseUp at:NSMakePoint(500, 400)];
    SLIM_CHECK([view drawCountForItem:live_id("saved")] == badgeDraws);
}

/* The chip's ✕ is a button of its own: it hovers alone, a click on it puts
 * the next chip in the old one's place, with the ✕ and the badge moved to
 * suit, and Tab never stops on it. */
static void live_page_chip_is_removed(void) {
    SlakLivePage *page = [[SlakLivePage alloc] initWithTheme:slim_theme_named("ironclad")];
    SlakView *view = page.pageView;
    light(view);
    view.scale = 2;
    view.fullKeyboardAccessOverride = @YES;
    CALayer *chip = [view layerForItem:live_id("chip")];
    CALayer *remove = [view layerForItem:live_id("remove")];
    CALayer *badge = [view layerForItem:live_id("saved")];
    SLIM_CHECK(chip && remove && badge);
    SLIM_CHECK_MSG(CGRectContainsPoint(chip.frame, centre(remove)), "the ✕ stands in the chip");
    CGFloat width = chip.frame.size.width, gap = badge.frame.origin.x - CGRectGetMaxX(chip.frame);
    CGFloat right = CGRectGetMaxX(chip.frame) - centre(remove).x;
    NSUInteger chipDraws = [view drawCountForItem:live_id("chip")];
    NSUInteger removeDraws = [view drawCountForItem:live_id("remove")];
    [view.input slakView:view mouse:SlakMouseMoved at:centre(remove)];
    SLIM_CHECK_MSG([view drawCountForItem:live_id("remove")] == removeDraws + 1, "the ✕ hovers");
    SLIM_CHECK_MSG([view drawCountForItem:live_id("chip")] == chipDraws, "and its chip does not");
    [view.input slakView:view mouse:SlakMouseDown at:centre(remove)];
    [view.input slakView:view mouse:SlakMouseUp at:centre(remove)];
    /* "draft", then "notes.md". */
    SLIM_CHECK_MSG(chip.frame.size.width > width + 10, "a longer chip took its place");
    SLIM_CHECK_MSG(fabs(CGRectGetMaxX(chip.frame) - centre(remove).x - right) < 1, "the ✕ is at its end");
    SLIM_CHECK_MSG(fabs(badge.frame.origin.x - CGRectGetMaxX(chip.frame) - gap) < 1, "and the badge after it");

    [view becomeFirstResponder];
    CALayer *ring = [view layerForItem:live_id("focus-ring")];
    CALayer *caret = [view layerForItem:live_id("focus-caret")];
    for (int i = 0; i < 8 && caret.hidden; i++) {
        press_key(view, '\t');
        SLIM_CHECK_MSG(ring.hidden || !CGRectContainsPoint(ring.frame, centre(remove)), "Tab passes the ✕ by");
    }
    SLIM_CHECK_MSG(!caret.hidden, "and reaches the list");
}

/* A mouse event of `type` at `point` in `view`'s points, the view standing
 * at its window's origin. */
static NSEvent *mouse(SlakView *view, NSEventType type, NSPoint point) {
    NSPoint inWindow = [view convertPoint:point toView:nil];
    return [NSEvent mouseEventWithType:type
                              location:inWindow
                         modifierFlags:0
                             timestamp:0
                          windowNumber:0
                               context:nil
                           eventNumber:0
                            clickCount:1
                              pressure:1];
}

/* A key pressed while a control is pressed never reaches the app, as a
 * native control's press lets none through (R22, R27): the key waits in the
 * queue, which the loop throws away whole as the press leaves its part, and
 * the release still acts. The view does not drop a key itself: one that
 * does reach `keyDown:` during a press is a key AppKit let through, and it
 * acts. */
static void live_page_keys_during_a_press_are_thrown_away(void) {
    SlakLivePage *page = [[SlakLivePage alloc] initWithTheme:slim_theme_named("ironclad")];
    SlakView *view = page.pageView;
    light(view);
    view.scale = 2;
    view.fullKeyboardAccessOverride = @YES;
    [view becomeFirstResponder];
    press_key(view, '\t');
    NSPoint at = centre([view layerForItem:live_id("pin")]);
    __block NSUInteger pinDraws = 0;
    __block BOOL pressing = NO;
    __block NSUInteger discardsDuring = NSNotFound;
    slak_test_press(view, mouse(view, NSEventTypeLeftMouseDown, at), @[
        ^{
          pressing = view.pressing;
          pinDraws = [view drawCountForItem:live_id("pin")];
          discardsDuring = slak_test_press_discards().count;
        },
        mouse(view, NSEventTypeLeftMouseUp, at)
    ]);
    SLIM_CHECK(pressing);
    SLIM_CHECK_MSG(discardsDuring == 0, "nothing is thrown away while the press holds its part");
    SLIM_CHECK_MSG([slak_test_press_discards() isEqualToArray:@[ @(SlakPressDiscardMask) ]],
                   "the release over Pin throws away every queued event, the key among them");
    SLIM_CHECK_MSG([view drawCountForItem:live_id("pin")] > pinDraws, "the release still flips the toggle");
}

/* The count's badge widens as its label does, and its layer with it, so a
 * count of two digits is never cut at the edge one digit drew. */
static void live_page_badge_grows_with_its_count(void) {
    SlakLivePage *page = [[SlakLivePage alloc] initWithTheme:slim_theme_named("ironclad")];
    SlakView *view = page.pageView;
    light(view);
    view.scale = 2;
    CALayer *save = [view layerForItem:live_id("save")];
    CALayer *badge = [view layerForItem:live_id("saved")];
    CGRect before = badge.frame;
    for (int i = 0; i < 12; i++) {
        [view.input slakView:view mouse:SlakMouseDown at:centre(save)];
        [view.input slakView:view mouse:SlakMouseUp at:centre(save)];
    }
    static char msg[160];
    snprintf(msg, sizeof msg, "the badge's layer widened from %.1f to %.1f pt",
             before.size.width, badge.frame.size.width);
    SLIM_CHECK_MSG(badge.frame.size.width > before.size.width, msg);
    SLIM_CHECK_MSG(CGPointEqualToPoint(badge.frame.origin, before.origin),
                   "it grows from where it stands");
}

/* The view's layer tree as Core Animation composites it, top row first. */
static uint8_t *composite(SlakView *view, size_t *w_out, size_t *h_out) {
    size_t w = (size_t)view.bounds.size.width, h = (size_t)view.bounds.size.height;
    uint8_t *px = calloc(w * h * 4, 1);
    CGColorSpaceRef srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef ctx = CGBitmapContextCreate(px, w, h, 8, w * 4, srgb,
                                             (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
    CGColorSpaceRelease(srgb);
    view.layer.bounds = CGRectMake(0, 0, w, h);
    CGContextTranslateCTM(ctx, 0, h);
    CGContextScaleCTM(ctx, 1, -1);
    [view.layer renderInContext:ctx];
    CGContextRelease(ctx);
    *w_out = w;
    *h_out = h;
    return px;
}

/* The ring stands over the control it marks and hides none of it: Tab to
 * the Save button leaves its face showing inside the ring, as it was. */
static void live_page_ring_shows_its_control(void) {
    SlakLivePage *page = [[SlakLivePage alloc] initWithTheme:slim_theme_named("ironclad")];
    SlakView *view = page.pageView;
    light(view);
    view.scale = 2;
    view.fullKeyboardAccessOverride = @YES;
    CALayer *save = [view layerForItem:live_id("save")];
    NSPoint at = centre(save);
    size_t w, h;
    uint8_t *before = composite(view, &w, &h);
    size_t i = ((size_t)at.y * w + (size_t)at.x) * 4;
    uint8_t face[4] = {before[i], before[i + 1], before[i + 2], before[i + 3]};
    free(before);

    [view becomeFirstResponder];
    press_key(view, '\t');
    CALayer *ring = [view layerForItem:live_id("focus-ring")];
    SLIM_CHECK_MSG(!ring.hidden, "Tab rings the button");
    SLIM_CHECK_MSG(!ring.opaque, "the ring's layer lets what is beneath it show");
    uint8_t *after = composite(view, &w, &h);
    static char msg[160];
    snprintf(msg, sizeof msg, "the button's face under the ring is %d,%d,%d, was %d,%d,%d",
             after[i], after[i + 1], after[i + 2], face[0], face[1], face[2]);
    bool same = after[i] == face[0] && after[i + 1] == face[1] && after[i + 2] == face[2];
    free(after);
    SLIM_CHECK_MSG(same, msg);
}

const slim_test_case slak_live_tests[] = {
    {"slak live page: the keys move the focus marks", live_page_keys_move_the_marks},
    {"slak live page: Tab reaches what the setting says", live_page_tab_follows_the_setting},
    {"slak live page: the segmented mark moves before Space selects",
     live_page_segment_mark_moves_before_space},
    {"slak live page: Space presses a button for a tenth of a second",
     live_page_space_presses_for_a_tenth},
    {"slak live page: a press dragged off does nothing", live_page_press_dragged_off_does_nothing},
    {"slak live page: a chip is removed by its button", live_page_chip_is_removed},
    {"slak live page: a key held by a control's press is thrown away", live_page_keys_during_a_press_are_thrown_away},
    {"slak live page: the count's badge grows with its label", live_page_badge_grows_with_its_count},
    {"slak live page: the ring hides none of its control", live_page_ring_shows_its_control},
    {NULL, NULL},
};
