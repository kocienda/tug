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

#import "SlakView.h"
#import "scroll.h"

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
    /* Off, so the glide's events reach the view and a click can stop one. */
    SLIM_CHECK(![SlakView isCompatibleWithResponsiveScrolling]);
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

/* End takes the cursor to the last row and scrolls it into view, with the
 * caret on it; Home brings it back to the top. */
static void cursor_scrolls_into_view(void) {
    SlakScrollPage *page = make_page();
    SlakView *list = page.listView;
    [list becomeFirstResponder];
    press_key(list, NSEndFunctionKey);
    NSRect seen = page.scrollView.contentView.bounds;
    CALayer *last = [list layerForItem:row_id(599)];
    SLIM_CHECK_MSG(NSContainsRect(seen, last.frame), "the cursor's row is scrolled into view");
    CALayer *caret = [list layerForItem:scroll_id("focus-caret")];
    SLIM_CHECK(!caret.hidden && caret.frame.origin.y == last.frame.origin.y);
    press_key(list, NSHomeFunctionKey);
    SLIM_CHECK(page.scrollView.contentView.bounds.origin.y == 0);
    SLIM_CHECK(caret.frame.origin.y == 0);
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

const slim_test_case slak_scroll_tests[] = {
    {"slak scroll: AppKit scrolls with its scrollers hidden", scroll_view_hides_its_scrollers},
    {"slak scroll: only rows near the seen are drawn", scroll_draws_only_rows_near_the_seen},
    {"slak scroll: the thumb follows the clip view as a layer", thumb_follows_the_clip_view},
    {"slak scroll: the cursor scrolls itself into view", cursor_scrolls_into_view},
    {"slak scroll: a change of ground leaves no stale row", ground_change_leaves_no_stale_rows},
    {NULL, NULL},
};
