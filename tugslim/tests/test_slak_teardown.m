/*
 * test_slak_teardown.m — a slak view outliving the window it was in.
 *
 * A window can be torn down under its views in several orders: closed when
 * it is released on close, ended as a sheet, or closed and let go from
 * inside a block. In every one AppKit tells each view it is leaving while
 * the window is already being deallocated, when a weak reference to the
 * window reads nil, so neither the view nor its trace may keep a pointer to
 * the window it can message, nor rely on a weak one to let go.
 *
 * Each case hosts two views: a plain one, which follows its window's key and
 * occlusion reports, and a traced one inside a scroll view, which asks the
 * trace's one observer to watch the window and the scroll view. It tears the
 * window down one way, checks the window is gone and that both views let go
 * of everything they followed or watched, and then lets the views go.
 */
#import <AppKit/AppKit.h>

#import "SlakView.h"
#import "SlakViewTrace.h"
#import "slak_trace.h"

#include <stdlib.h>

#include "slim_test.h"

static void spin(double seconds) {
    [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:seconds]];
}

/* Turns the run loop until `*gone` reads nil, for at most two seconds:
 * AppKit lets a closed window and a removed scroll view go some turns
 * later. Whether it went. */
static BOOL spin_until_gone(__weak id *gone) {
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:2];
    while (*gone && deadline.timeIntervalSinceNow > 0) {
        @autoreleasepool {
            spin(0.02);
        }
    }
    return *gone == nil;
}

static NSWindow *make_window(void) {
    [NSApplication sharedApplication];
    NSWindow *window = [[NSWindow alloc] initWithContentRect:NSMakeRect(-4000, -4000, 300, 200)
                                                   styleMask:NSWindowStyleMaskTitled
                                                     backing:NSBackingStoreBuffered
                                                       defer:NO];
    window.releasedWhenClosed = NO;
    return window;
}

/* A view that traces, writing to nowhere; nil when the trace cannot open. */
static SlakView *make_traced_view(void) {
    setenv("SLAK_EVENT_TRACE", "/dev/null", 1);
    SlakView *view = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, 200, 120)];
    unsetenv("SLAK_EVENT_TRACE");
    return [view isKindOfClass:SlakTracedView.class] ? view : nil;
}

/* The plain view in the window's content view, the traced one as the
 * document of a scroll view beside it. */
static NSScrollView *host(NSWindow *window, SlakView *plain, SlakView *traced) {
    [window.contentView addSubview:plain];
    NSScrollView *scrollView = [[NSScrollView alloc] initWithFrame:NSMakeRect(0, 0, 200, 100)];
    scrollView.documentView = traced;
    [window.contentView addSubview:scrollView];
    return scrollView;
}

typedef struct {
    SlakView *plain;
    SlakView *traced;
    NSUInteger base;
} hosted;

/* Hosts the pair in `window` and checks each follows it. NO, with the
 * failure recorded, when either does not. */
static BOOL host_pair(NSWindow *window, hosted *pair) {
    pair->base = SlakTraceSharedObserver().watchCount;
    pair->plain = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, 200, 120)];
    pair->traced = make_traced_view();
    if (!pair->traced) {
        slim_test_skip("the trace cannot be opened");
        return NO;
    }
    host(window, pair->plain, pair->traced);
    spin(0.05);
    if (!pair->plain.followsWindow || !pair->traced.followsWindow) {
        slim_test_fail(__FILE__, __LINE__, "hosted, each view follows its window");
        return NO;
    }
    if (SlakTraceSharedObserver().watchCount != pair->base + 2) {
        slim_test_fail(__FILE__, __LINE__, "hosted, the trace watches the window and the scroll view");
        return NO;
    }
    return YES;
}

/* After the window is gone: each view is out of it and follows nothing, the
 * trace watches nothing it watched for them, and the views can be let go.
 * `gone` is passed by its address, since a weak reference passed by value
 * is a strong one for the length of the call. */
static void check_let_go(hosted *pair, __weak id *gone) {
    SLIM_CHECK_MSG(spin_until_gone(gone), "the window is deallocated");
    SLIM_CHECK_MSG(!pair->plain.window && !pair->traced.window, "each view is out of it");
    SLIM_CHECK_MSG(!pair->plain.followsWindow, "the plain view follows nothing");
    SLIM_CHECK_MSG(!pair->traced.followsWindow, "nor does the traced one");
    SLIM_CHECK_MSG(SlakTraceSharedObserver().watchCount == pair->base,
                   "the trace watches neither the window nor the scroll view");
    @autoreleasepool {
        pair->plain = nil;
        pair->traced = nil;
    }
    spin(0.05);

    /* A view made after follows its own window, untroubled by the last. */
    NSWindow *next = make_window();
    SlakView *view = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, 200, 120)];
    [next.contentView addSubview:view];
    SLIM_CHECK_MSG(view.followsWindow, "a view in the next window follows it");
    [view removeFromSuperview];
    SLIM_CHECK(!view.followsWindow);
    [next close];
}

static void teardown_close_released_when_closed(void) {
    hosted pair = {0};
    __weak NSWindow *gone;
    @autoreleasepool {
        NSWindow *window = make_window();
        gone = window;
        if (!host_pair(window, &pair)) {
            [window close];
            return;
        }
        window.releasedWhenClosed = YES;
        /* The release on close is the window's last: hand it the reference
         * this scope holds. */
        CFBridgingRetain(window);
        window = nil;
        [gone close];
    }
    check_let_go(&pair, &gone);
}

static void teardown_sheet_ended(void) {
    hosted pair = {0};
    __weak NSWindow *gone;
    @autoreleasepool {
        NSWindow *parent = make_window();
        [parent orderFront:nil];
        NSWindow *sheet = make_window();
        gone = sheet;
        if (!host_pair(sheet, &pair)) {
            [parent close];
            return;
        }
        __block BOOL ended = NO;
        [parent beginSheet:sheet
            completionHandler:^(NSModalResponse response) {
              (void)response;
              ended = YES;
            }];
        spin(0.1);
        [parent endSheet:sheet];
        [sheet orderOut:nil];
        sheet = nil;
        spin(0.1);
        [parent close];
        SLIM_CHECK_MSG(ended, "the sheet's completion runs");
    }
    check_let_go(&pair, &gone);
}

static void teardown_inside_a_block(void) {
    hosted pair = {0};
    __weak NSWindow *gone;
    @autoreleasepool {
        __block NSWindow *window = make_window();
        gone = window;
        if (!host_pair(window, &pair)) {
            [window close];
            return;
        }
        dispatch_async(dispatch_get_main_queue(), ^{
          [window close];
          window = nil;
        });
    }
    check_let_go(&pair, &gone);
}

/* A traced view moved out of its scroll view, within one window, lets the
 * scroll view go then, while the scroll view is alive; the scroll view can
 * then be torn down before the view leaves the window. */
static void teardown_scroll_view_left_in_its_window(void) {
    hosted pair = {0};
    __weak NSWindow *gone;
    /* The whole life of the window in one pool, so nothing the hosting
     * hands back autoreleased holds the window or the scroll view. */
    @autoreleasepool {
        NSWindow *window = make_window();
        gone = window;
        BOOL hostedOk;
        @autoreleasepool {
            hostedOk = host_pair(window, &pair);
        }
        if (!hostedOk) {
            [window close];
            return;
        }
        __weak NSScrollView *goneScroll;
        @autoreleasepool {
            NSScrollView *scrollView = pair.traced.enclosingScrollView;
            goneScroll = scrollView;
            [window.contentView addSubview:pair.traced];
            SLIM_CHECK_MSG(SlakTraceSharedObserver().watchCount == pair.base + 1,
                           "out of the scroll view, the trace watches the window alone");
            [scrollView removeFromSuperview];
        }
        SLIM_CHECK_MSG(spin_until_gone(&goneScroll), "the scroll view is deallocated");
        SLIM_CHECK_MSG(pair.traced.followsWindow, "and the view still follows its window");
        [window close];
    }
    check_let_go(&pair, &gone);
}

const slim_test_case slak_teardown_tests[] = {
    {"slak teardown: a window closed and released on close lets its views go", teardown_close_released_when_closed},
    {"slak teardown: a sheet ended lets its views go", teardown_sheet_ended},
    {"slak teardown: a window closed from inside a block lets its views go", teardown_inside_a_block},
    {"slak teardown: a scroll view a traced view leaves is let go while it lives", teardown_scroll_view_left_in_its_window},
    {NULL, NULL},
};
