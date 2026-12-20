/*
 * test_slak_trace.m — the record a slak view writes of itself.
 *
 * `SLAK_EVENT_TRACE` names a file, and a view made while it is set writes
 * down what happens to it. These cases host a view in a window kept off
 * every screen, in a process that is never active, and read the file: the
 * view's arrival in the order AppKit makes it, the bitmap it draws and its
 * departure; and, with the variable unset, that nothing is written and the
 * view is the plain class. A view taken out of its superview is told of the
 * superview first and the window after; a window closing tells its views of
 * the window first, which the reference window's own log shows.
 */
#import <AppKit/AppKit.h>

#import "SlakView.h"
#import "slak_trace.h"

#include <stdlib.h>

#include "slim_test.h"

static NSString *trace_path(void) {
    return [NSTemporaryDirectory()
        stringByAppendingPathComponent:[NSString stringWithFormat:@"slak-trace-test-%d.log", getpid()]];
}

static SlakItem *plain_item(slim_id itemId) {
    return [[SlakItem alloc] initWithId:itemId
                                  frame:CGRectMake(10, 10, 60, 30)
                                  build:^(slim_display_list *list, float w, float h) {
                                    slim_color red = {1, 0, 0, 1};
                                    slim_quad q = {.rect = {0, 0, w, h}, .fill = red, .fill_end = red};
                                    slim_dl_quad(list, itemId, &q);
                                  }];
}

/* A view added to a window off every screen, given time for the layout pass
 * that follows, and taken out again. */
static void host_and_remove(SlakView *view) {
    [NSApplication sharedApplication];
    NSWindow *window = [[NSWindow alloc] initWithContentRect:NSMakeRect(-4000, -4000, 300, 200)
                                                   styleMask:NSWindowStyleMaskTitled
                                                     backing:NSBackingStoreBuffered
                                                       defer:NO];
    window.releasedWhenClosed = NO;
    view.items = @[ plain_item(7) ];
    [window.contentView addSubview:view];
    [window.contentView layoutSubtreeIfNeeded];
    [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.05]];
    [view removeFromSuperview];
    [window close];
}

/* Where each of `needles` first appears in `text` after the one before it,
 * or NO when one is missing or out of order. */
static BOOL in_order(NSString *text, NSArray<NSString *> *needles) {
    NSUInteger from = 0;
    for (NSString *needle in needles) {
        NSRange found = [text rangeOfString:needle options:0 range:NSMakeRange(from, text.length - from)];
        if (found.location == NSNotFound) {
            return NO;
        }
        from = NSMaxRange(found);
    }
    return YES;
}

static void trace_unset_writes_nothing(void) {
    NSString *path = trace_path();
    [NSFileManager.defaultManager removeItemAtPath:path error:NULL];
    unsetenv("SLAK_EVENT_TRACE");
    SlakView *view = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, 200, 120)];
    SLIM_CHECK_MSG([view isMemberOfClass:SlakView.class], "with the variable unset a view is the plain class");
    host_and_remove(view);
    SLIM_CHECK_MSG(!slak_trace_is_open(), "no trace is opened");
    SLIM_CHECK_MSG(![NSFileManager.defaultManager fileExistsAtPath:path], "no file is written");
}

static void trace_records_arrival_in_order(void) {
    NSString *path = trace_path();
    [NSFileManager.defaultManager removeItemAtPath:path error:NULL];
    setenv("SLAK_EVENT_TRACE", path.fileSystemRepresentation, 1);
    SlakView *view = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, 200, 120)];
    /* Unset at once, so no view another case makes is traced. */
    unsetenv("SLAK_EVENT_TRACE");
    BOOL traced = ![view isMemberOfClass:SlakView.class];
    if (traced) {
        host_and_remove(view);
    }
    slak_trace_close();
    NSString *text = [NSString stringWithContentsOfFile:path encoding:NSUTF8StringEncoding error:NULL];
    [NSFileManager.defaultManager removeItemAtPath:path error:NULL];
    SLIM_CHECK_MSG(traced, "with the variable set a view is the one that traces");
    SLIM_CHECK_MSG(text.length > 0, "the trace file is written");

    SLIM_CHECK_MSG(in_order(text, @[
        @" call slak viewWillMoveToSuperview: superview=content", @" call slak viewDidMoveToSuperview superview=content window=nil",
        @" call slak viewWillMoveToWindow: window=window", @" call slak viewDidMoveToWindow window=window",
        @" call slak viewDidChangeBackingProperties", @" call slak layout ", @" call slak updateTrackingAreas"
    ]),
                   "the view's arrival is written in the order AppKit makes it");
    SLIM_CHECK_MSG([text containsString:@" call slak draw id=7 size=60x30 "], "a bitmap drawn is a line");
    SLIM_CHECK_MSG([text containsString:@" state window key="], "the window's state is written when it is watched");
    SLIM_CHECK_MSG(in_order(text, @[
        @" call slak updateTrackingAreas", @" call slak viewWillMoveToSuperview: superview=nil",
        @" call slak viewDidMoveToSuperview superview=nil", @" call slak viewWillMoveToWindow: window=nil",
        @" call slak viewDidMoveToWindow window=nil"
    ]),
                   "the departure of a view taken out of its superview is written, the superview before the window");

    /* Every line is `<ms> <kind> <who> <what>`, the kind one of the six. */
    NSSet<NSString *> *kinds = [NSSet setWithObjects:@"event", @"call", @"delegate", @"note", @"action", @"state", nil];
    for (NSString *line in [text componentsSeparatedByString:@"\n"]) {
        if (line.length == 0) {
            continue;
        }
        NSArray<NSString *> *words = [[line stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceCharacterSet]
            componentsSeparatedByString:@" "];
        SLIM_CHECK_MSG(words.count >= 4 && [kinds containsObject:words[1]], "every line has the one form");
    }
}

const slim_test_case slak_trace_tests[] = {
    {"slak trace: unset, nothing is written and the view is the plain class", trace_unset_writes_nothing},
    {"slak trace: set, the view's arrival, draw and departure are written in order", trace_records_arrival_in_order},
    {NULL, NULL},
};
