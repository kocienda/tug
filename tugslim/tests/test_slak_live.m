/*
 * test_slak_live.m — the gallery's live page, driven without a window.
 *
 * The keys and the pointer go in through the view as AppKit would deliver
 * them, and what comes out is read from the layer tree: which marks show,
 * where they stand, and which layers were drawn again.
 */
#import <AppKit/AppKit.h>

#import "SlakView.h"
#import "live.h"

#include "slak_input.h"
#include "slim_test.h"

static slim_id live_id(const char *name) {
    return slim_id_child(slim_id_child(slim_id_root(), "live"), name);
}

static slim_id row_id(uint32_t i) {
    return slim_id_index(live_id("list"), i);
}

static void press_key(SlakView *view, unichar key) {
    NSString *chars = [NSString stringWithFormat:@"%C", key];
    [view keyDown:[NSEvent keyEventWithType:NSEventTypeKeyDown
                                   location:NSZeroPoint
                              modifierFlags:0
                                  timestamp:0
                               windowNumber:0
                                    context:nil
                                 characters:chars
                charactersIgnoringModifiers:chars
                                  isARepeat:NO
                                    keyCode:0]];
}

static NSPoint centre(CALayer *layer) {
    return NSMakePoint(CGRectGetMidX(layer.frame), CGRectGetMidY(layer.frame));
}

/* Tab rings the first control; Tab on to the list trades the ring for a
 * caret on the cursor row; Down moves the caret's layer a row without
 * drawing it again; Space selects, redrawing that row alone. A click leaves
 * no mark. */
static void live_page_keys_move_the_marks(void) {
    const slim_theme *theme = slim_theme_named("ironclad");
    SLIM_CHECK(theme);
    SlakLivePage *page = [[SlakLivePage alloc] initWithTheme:theme];
    SlakView *view = page.pageView;
    view.scale = 2;
    CALayer *ring = [view layerForItem:live_id("focus-ring")];
    CALayer *caret = [view layerForItem:live_id("focus-caret")];
    SLIM_CHECK(ring && caret);
    SLIM_CHECK_MSG(ring.hidden && caret.hidden, "no mark shows before the keyboard arrives");

    /* Arriving by a click, as a window with no key-view direction does. */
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
    SLIM_CHECK_MSG(CGPointEqualToPoint(caret.frame.origin, row1.frame.origin),
                   "Down moves the caret to the next row");
    SLIM_CHECK_MSG([view drawCountForItem:live_id("focus-caret")] == caretDraws,
                   "the caret's layer moved and was not drawn again");
    SLIM_CHECK_MSG([view drawCountForItem:row_id(1)] == row1Draws,
                   "moving the cursor redraws no row");

    press_key(view, ' ');
    SLIM_CHECK_MSG([view drawCountForItem:row_id(1)] == row1Draws + 1,
                   "Space selects the cursor row, redrawing it");
    SLIM_CHECK([view drawCountForItem:row_id(0)] == row0Draws);

    /* A click on the first button presses it and moves the keyboard there
     * with no mark. */
    NSPoint at = centre(save);
    NSUInteger badgeDraws = [view drawCountForItem:live_id("saved")];
    [view.input slakView:view mouse:SlakMouseDown at:at];
    [view.input slakView:view mouse:SlakMouseUp at:at];
    SLIM_CHECK_MSG(ring.hidden && caret.hidden, "a click leaves no mark");
    SLIM_CHECK_MSG([view drawCountForItem:live_id("saved")] == badgeDraws + 1,
                   "the press was a click: the count it bumps was drawn again");

    /* Hovering a row draws that row and no other. */
    row0Draws = [view drawCountForItem:row_id(0)];
    NSUInteger row2Draws = [view drawCountForItem:row_id(2)];
    [view.input slakView:view mouse:SlakMouseMoved at:centre([view layerForItem:row_id(2)])];
    SLIM_CHECK_MSG([view drawCountForItem:row_id(2)] == row2Draws + 1, "the hovered row redraws");
    SLIM_CHECK([view drawCountForItem:row_id(0)] == row0Draws);
}

/* A press dragged off its control does not activate it. */
static void live_page_press_dragged_off_does_nothing(void) {
    SlakLivePage *page = [[SlakLivePage alloc] initWithTheme:slim_theme_named("ironclad")];
    SlakView *view = page.pageView;
    view.scale = 2;
    CALayer *save = [view layerForItem:live_id("save")];
    NSUInteger badgeDraws = [view drawCountForItem:live_id("saved")];
    [view.input slakView:view mouse:SlakMouseDown at:centre(save)];
    [view.input slakView:view mouse:SlakMouseDragged at:NSMakePoint(500, 400)];
    [view.input slakView:view mouse:SlakMouseUp at:NSMakePoint(500, 400)];
    SLIM_CHECK([view drawCountForItem:live_id("saved")] == badgeDraws);
}

/* The count's badge widens as its label does, and its layer with it, so a
 * count of two digits is never cut at the edge one digit drew. */
static void live_page_badge_grows_with_its_count(void) {
    SlakLivePage *page = [[SlakLivePage alloc] initWithTheme:slim_theme_named("ironclad")];
    SlakView *view = page.pageView;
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

const slim_test_case slak_live_tests[] = {
    {"slak live page: the keys move the focus marks", live_page_keys_move_the_marks},
    {"slak live page: a press dragged off does nothing", live_page_press_dragged_off_does_nothing},
    {"slak live page: the count's badge grows with its label", live_page_badge_grows_with_its_count},
    {NULL, NULL},
};
