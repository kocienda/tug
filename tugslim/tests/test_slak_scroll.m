/*
 * test_slak_scroll.m — the gallery's scrolling page, driven without a window.
 *
 * What a machine can read of a scroll: how the scroll view is set up, which
 * rows hold a drawn bitmap as the clip view moves, that moving it draws no
 * row again, that slak's thumb follows it as a layer move, and that the
 * keyboard's cursor scrolls itself into view. The physics of a trackpad's
 * gesture — momentum, the stretch past an end — is AppKit's tracking of
 * events the window server delivers, and is read at a trackpad.
 */
#import <AppKit/AppKit.h>

#import "SlakSurface.h"
#import "SlakView.h"
#import "scroll.h"
#import "slak_test_press.h"

#include "slim_test.h"

static slim_id scroll_id(const char *name) {
    return slim_id_child(slim_id_child(slim_id_root(), "scroll"), name);
}

static slim_id row_id(int i) {
    return slim_id_index(scroll_id("list"), (uint32_t)i);
}

static SlakScrollPage *make_page(void) {
    SlakScrollPage *page = [[SlakScrollPage alloc] initWithTheme:slim_theme_named("ironclad")
                                                            rows:600];
    page.listView.scale = 2;
    page.scrollerView.scale = 2;
    /* Off screen in no window, as though in a visible key window of the
     * active app. */
    page.listView.windowVisibleOverride = @YES;
    page.listView.windowKeyOverride = @YES;
    page.listView.appActiveOverride = @YES;
    page.scrollerView.windowVisibleOverride = @YES;
    return page;
}

static void scroll_to(SlakScrollPage *page, CGFloat y) {
    NSClipView *clip = page.scrollView.contentView;
    [clip scrollToPoint:NSMakePoint(0, y)];
    [page.scrollView reflectScrolledClipView:clip];
}

static bool drawn(SlakView *view, slim_id itemId) {
    return [view layerForItem:itemId].contents != nil;
}

/* AppKit scrolls the list with its own scrollers hidden and its stretch
 * allowed, and a wheel over slak's scroller goes down to it. */
static void scroll_view_hides_its_scrollers(void) {
    SlakScrollPage *page = make_page();
    NSScrollView *sv = page.scrollView;
    SLIM_CHECK(!sv.hasVerticalScroller && !sv.hasHorizontalScroller);
    SLIM_CHECK(sv.verticalScrollElasticity == NSScrollElasticityAllowed);
    SLIM_CHECK(sv.documentView == page.listView);
    SLIM_CHECK([SlakView isCompatibleWithResponsiveScrolling]);
    SLIM_CHECK(page.scrollerView.scrollTarget == sv);
    SLIM_CHECK(page.listView.frame.size.height == page.rowHeight * 600);
}

/* Only the rows near what is seen hold a bitmap; a scroll to the end draws
 * the rows that came near and drops those that went far; a short scroll
 * draws no row again. */
static void scroll_draws_only_rows_near_the_seen(void) {
    SlakScrollPage *page = make_page();
    SlakView *list = page.listView;
    NSUInteger resident = list.residentCount;
    static char msg[160];
    snprintf(msg, sizeof msg, "a few screens of rows are drawn, not all 600: %lu",
             (unsigned long)resident);
    SLIM_CHECK_MSG(resident > 10 && resident < 80, msg);
    SLIM_CHECK(drawn(list, row_id(0)) && !drawn(list, row_id(599)));

    NSUInteger draws[8];
    for (int i = 0; i < 8; i++) {
        draws[i] = [list drawCountForItem:row_id(i)];
    }
    scroll_to(page, 40);
    for (int i = 0; i < 8; i++) {
        SLIM_CHECK_MSG([list drawCountForItem:row_id(i)] == draws[i],
                       "a short scroll moves the rows and draws none of them again");
    }

    CGFloat end = list.frame.size.height - page.scrollView.contentView.bounds.size.height;
    scroll_to(page, end);
    SLIM_CHECK_MSG(drawn(list, row_id(599)), "the last row is drawn once it comes near");
    SLIM_CHECK_MSG(!drawn(list, row_id(0)), "the first row's bitmap is dropped once it goes far");
    SLIM_CHECK(list.residentCount < 80);
}

/* Slak's thumb stands at the top of its track, follows the clip view to the
 * bottom, and does so as a layer move. */
static void thumb_follows_the_clip_view(void) {
    SlakScrollPage *page = make_page();
    SlakView *scroller = page.scrollerView;
    CALayer *thumb = [scroller layerForItem:scroll_id("thumb")];
    SLIM_CHECK(thumb && thumb.frame.origin.y == 0);
    CGFloat track = scroller.bounds.size.height;
    SLIM_CHECK_MSG(thumb.frame.size.height >= 24 && thumb.frame.size.height < track / 4,
                   "the thumb's length is the seen share of a long list");
    NSUInteger draws = [scroller drawCountForItem:scroll_id("thumb")];
    CGFloat end = page.listView.frame.size.height - page.scrollView.contentView.bounds.size.height;
    scroll_to(page, end / 2);
    SLIM_CHECK(thumb.frame.origin.y > 0 && CGRectGetMaxY(thumb.frame) < track);
    scroll_to(page, end);
    SLIM_CHECK(CGRectGetMaxY(thumb.frame) == track);
    SLIM_CHECK_MSG([scroller drawCountForItem:scroll_id("thumb")] == draws,
                   "the thumb moved as a layer and was not drawn again");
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
    press_key_with(view, key, NSEventModifierFlagFunction | NSEventModifierFlagNumericPad);
}

/* Whether `seen` shows `frame` whole, as far as the clip view's own
 * alignment lets it: `scrollRectToVisible:` puts the clip on a whole point,
 * and the gallery's rows are a fraction of one tall. */
static bool shows(NSRect seen, CGRect frame) {
    return NSMinY(seen) <= CGRectGetMinY(frame) && NSMaxY(seen) > CGRectGetMaxY(frame) - 1;
}

/* ⌥Down selects the last row and scrolls it into view, with the caret on
 * it. Home scrolls to the top at once and leaves the selection on the last
 * row, as a table's does, and End scrolls back to it. */
static void cursor_scrolls_into_view(void) {
    SlakScrollPage *page = make_page();
    SlakView *list = page.listView;
    [list becomeFirstResponder];
    press_key_with(list, NSDownArrowFunctionKey,
                   NSEventModifierFlagOption | NSEventModifierFlagFunction |
                       NSEventModifierFlagNumericPad);
    NSRect seen = page.scrollView.contentView.bounds;
    CALayer *last = [list layerForItem:row_id(599)];
    SLIM_CHECK_MSG(shows(seen, last.frame), "⌥Down scrolls the last row into view");
    CALayer *caret = [list layerForItem:scroll_id("focus-caret")];
    SLIM_CHECK_MSG(!caret.hidden && caret.frame.origin.y == last.frame.origin.y,
                   "and selects it, the caret on it");
    press_key(list, NSHomeFunctionKey);
    SLIM_CHECK_MSG(page.scrollView.contentView.bounds.origin.y == 0, "Home scrolls to the top");
    SLIM_CHECK_MSG(caret.frame.origin.y == last.frame.origin.y, "and leaves the selection");
    press_key(list, NSEndFunctionKey);
    SLIM_CHECK_MSG(NSContainsRect(page.scrollView.contentView.bounds, last.frame),
                   "End scrolls to the bottom");
}

/* A change of ground draws again the rows near what is seen and leaves no
 * bitmap on a row it does not: every layer holding pixels is one the view
 * counts as drawn, so each is dropped once it goes far. */
static void ground_change_leaves_no_stale_rows(void) {
    SlakScrollPage *page = make_page();
    SlakView *list = page.listView;
    /* Far enough that the first rows lie past the drawing margin but within
     * twice it, where a drawn row keeps its bitmap. */
    scroll_to(page, 1000);
    SLIM_CHECK_MSG(drawn(list, row_id(0)), "the first row is still held after a short scroll");
    list.background = list.background;
    NSUInteger holding = 0;
    for (int i = 0; i < page.rows; i++) {
        holding += drawn(list, row_id(i)) ? 1 : 0;
    }
    static char msg[160];
    snprintf(msg, sizeof msg, "%lu layers hold pixels and %lu are counted drawn",
             (unsigned long)holding, (unsigned long)list.residentCount);
    SLIM_CHECK_MSG(holding == list.residentCount, msg);
    SLIM_CHECK_MSG(!drawn(list, row_id(0)), "a far row keeps no bitmap of the old ground");
    scroll_to(page, 0);
    SLIM_CHECK_MSG(drawn(list, row_id(0)), "and is drawn again when it comes near");
}

/* A view that counts the workspace's display-options notifications it
 * hears. */
@interface SlakView (DisplayOptions)
- (void)displayOptionsChanged:(NSNotification *)note;
@end

@interface CountingView : SlakView
@property(nonatomic) int heard;
@end

@implementation CountingView
- (void)displayOptionsChanged:(NSNotification *)note {
    _heard += 1;
    [super displayOptionsChanged:note];
}
@end

static void post_display_options(void) {
    [NSWorkspace.sharedWorkspace.notificationCenter
        postNotificationName:NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification
                      object:NSWorkspace.sharedWorkspace];
}

/* Reduce motion reaches the view's surface, and the view hears the
 * workspace's notification only while it is in a window. */
static void reduce_motion_reaches_the_surface(void) {
    CountingView *view = [[CountingView alloc] initWithFrame:NSMakeRect(0, 0, 200, 120)];
    SlakSurface *surface = [[SlakSurface alloc] initWithView:view root:slim_id_child(slim_id_root(), "rm")];
    BOOL was = view.reduceMotion;
    SLIM_CHECK_MSG(surface.reduceMotion == was, "the surface starts from the view's reading");
    view.reduceMotionOverride = @(!was);
    SLIM_CHECK_MSG(view.reduceMotion == !was && surface.reduceMotion == !was, "a change reaches the surface");
    view.reduceMotionOverride = @YES;
    view.reduceMotionOverride = nil;
    SLIM_CHECK_MSG(surface.reduceMotion == view.reduceMotion, "cleared, the workspace's own reading again");

    post_display_options();
    SLIM_CHECK_MSG(view.heard == 0, "a view in no window observes nothing");
    NSWindow *window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 200, 120)
                                                   styleMask:NSWindowStyleMaskBorderless
                                                     backing:NSBackingStoreBuffered
                                                       defer:YES];
    window.releasedWhenClosed = NO;
    [window.contentView addSubview:view];
    post_display_options();
    SLIM_CHECK_MSG(view.heard == 1, "in a window it hears the setting change");
    [view removeFromSuperview];
    post_display_options();
    SLIM_CHECK_MSG(view.heard == 1, "and stops on leaving it");
}

/* In a window End glides the clip view to the bottom; with Reduce motion
 * on it is there at once. */
static void reduce_motion_makes_end_jump(void) {
    SlakScrollPage *page = make_page();
    NSWindow *window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 420, 560)
                                                   styleMask:NSWindowStyleMaskBorderless
                                                     backing:NSBackingStoreBuffered
                                                       defer:YES];
    window.releasedWhenClosed = NO;
    window.contentView = page.view;
    SlakView *list = page.listView;
    [list becomeFirstResponder];
    list.reduceMotionOverride = @YES;
    press_key(list, NSEndFunctionKey);
    NSRect seen = page.scrollView.contentView.bounds;
    SLIM_CHECK_MSG(NSMaxY(seen) >= NSMaxY(list.frame) - 1, "End is at the bottom at once");
    list.reduceMotionOverride = @NO;
    press_key(list, NSHomeFunctionKey);
    SLIM_CHECK_MSG(page.scrollView.contentView.bounds.origin.y > 0,
                   "without it, Home glides and has not arrived when the key returns");
    [window.contentView removeFromSuperview];
}

@interface ScrollActionRecorder : NSObject
@property(nonatomic) int clickedRow;
@property(nonatomic) int actions;
@end

@implementation ScrollActionRecorder
- (void)tableAction:(SlakPart *)sender {
    _clickedRow = sender.clickedRow;
    _actions++;
}
@end

/* An empty page's list view fills the clip, as an empty table does, and a
 * click anywhere in it sends the list's action with clicked row -1 (R34). */
static void empty_page_click_sends_the_action(void) {
    [NSApplication sharedApplication];
    SlakScrollPage *page = [[SlakScrollPage alloc] initWithTheme:slim_theme_named("ironclad") rows:0];
    page.listView.scale = 2;
    SLIM_CHECK_MSG(page.listView.frame.size.height == page.scrollView.frame.size.height,
                   "the empty list's view is as tall as the clip");
    ScrollActionRecorder *rec = [ScrollActionRecorder new];
    rec.clickedRow = 99;
    page.list.target = rec;
    NSPoint at = NSMakePoint(200, page.listView.frame.size.height / 2);
    NSPoint inWindow = [page.listView convertPoint:at toView:nil];
    NSEvent *down = [NSEvent mouseEventWithType:NSEventTypeLeftMouseDown location:inWindow modifierFlags:0
                                      timestamp:0 windowNumber:0 context:nil eventNumber:0 clickCount:1 pressure:1];
    NSEvent *up = [NSEvent mouseEventWithType:NSEventTypeLeftMouseUp location:inWindow modifierFlags:0
                                    timestamp:0 windowNumber:0 context:nil eventNumber:0 clickCount:1 pressure:0];
    slak_test_press(page.listView, down, @[ up ]);
    SLIM_CHECK_MSG(rec.actions == 1 && rec.clickedRow == -1,
                   "a click in the empty list sends one action, with clicked row -1");
}

const slim_test_case slak_scroll_tests[] = {
    {"slak scroll: AppKit scrolls with its scrollers hidden", scroll_view_hides_its_scrollers},
    {"slak scroll: a click in an empty page's list sends its action", empty_page_click_sends_the_action},
    {"slak scroll: only rows near the seen are drawn", scroll_draws_only_rows_near_the_seen},
    {"slak scroll: the thumb follows the clip view as a layer", thumb_follows_the_clip_view},
    {"slak scroll: the cursor scrolls itself into view", cursor_scrolls_into_view},
    {"slak scroll: a change of ground leaves no stale row", ground_change_leaves_no_stale_rows},
    {"slak view: Reduce motion reaches the surface while in a window", reduce_motion_reaches_the_surface},
    {"slak scroll: with Reduce motion, End jumps", reduce_motion_makes_end_jump},
    {NULL, NULL},
};
