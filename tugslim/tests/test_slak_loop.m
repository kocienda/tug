/*
 * test_slak_loop.m — a slak view's press loop against the real event queue.
 *
 * Every other press test gives the loop its events through stand-ins for
 * the view's two doors to the queue (`slak_test_press.m`). These replace
 * nothing: each posts real `NSEvent`s to the application's queue with
 * `postEvent:atStart:` for a window off screen, calls the view's
 * `mouseDown:`, and lets the loop pull them through
 * `nextEventMatchingMask:untilDate:inMode:dequeue:` and throw away what it
 * throws away through `discardEventsMatchingMask:beforeEvent:`, as it does
 * under a person's hand. What is left on the queue afterwards is read the
 * same way.
 *
 * If the queue does not serve a posted event to a test process, the loop
 * cannot be run here, and each case says so and skips: the driven readings
 * (`just slim-reading`) are then the only check of the loop's meeting with
 * the queue.
 */
#import <AppKit/AppKit.h>

#import "SlakView.h"

#include "slim_test.h"

/* A view's input for a press of the kind `tracking` names: it records each
 * phase. */
@interface LoopInput : NSObject <SlakViewInput>
@property(nonatomic) slak_tracking tracking;
@property(nonatomic) NSMutableArray<NSNumber *> *phases;
@end

@implementation LoopInput
- (instancetype)init {
    if ((self = [super init])) {
        _phases = [NSMutableArray array];
    }
    return self;
}
- (slak_tracking)slakViewPressTracking:(SlakView *)view {
    return view.pressing ? _tracking : SLAK_TRACK_NONE;
}
- (void)slakView:(SlakView *)view mouse:(SlakMousePhase)phase at:(NSPoint)point {
    (void)view;
    (void)point;
    [_phases addObject:@(phase)];
}
@end

typedef struct {
    NSWindow *window;
    SlakView *view;
    LoopInput *input;
} loop_fixture;

static loop_fixture make_loop_fixture(slak_tracking tracking) {
    [NSApplication sharedApplication];
    loop_fixture f;
    f.window = [[NSWindow alloc] initWithContentRect:NSMakeRect(-4000, -4000, 300, 200)
                                           styleMask:NSWindowStyleMaskTitled
                                             backing:NSBackingStoreBuffered
                                               defer:NO];
    f.window.releasedWhenClosed = NO;
    f.view = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, 200, 100)];
    f.input = [LoopInput new];
    f.input.tracking = tracking;
    f.view.input = f.input;
    [f.window.contentView addSubview:f.view];
    return f;
}

static NSEvent *loop_mouse(NSWindow *window, NSEventType type, NSPoint at, NSTimeInterval when) {
    return [NSEvent mouseEventWithType:type
                              location:at
                         modifierFlags:0
                             timestamp:when
                          windowNumber:window.windowNumber
                               context:nil
                           eventNumber:0
                            clickCount:1
                              pressure:type == NSEventTypeLeftMouseUp ? 0 : 1];
}

static NSEvent *loop_key(NSWindow *window, NSTimeInterval when) {
    return [NSEvent keyEventWithType:NSEventTypeKeyDown
                            location:NSZeroPoint
                       modifierFlags:0
                           timestamp:when
                        windowNumber:window.windowNumber
                             context:nil
                          characters:@"x"
         charactersIgnoringModifiers:@"x"
                           isARepeat:NO
                             keyCode:7];
}

/* Takes everything queued for the press's buttons and keys off the queue. */
static void drain_queue(void) {
    NSEventMask mask = NSEventMaskLeftMouseDown | NSEventMaskLeftMouseUp | NSEventMaskLeftMouseDragged |
                       NSEventMaskKeyDown | NSEventMaskKeyUp;
    while ([NSApp nextEventMatchingMask:mask untilDate:NSDate.distantPast inMode:NSDefaultRunLoopMode dequeue:YES]) {
    }
}

/* Whether a posted event comes back from the queue, in the mode the loop
 * waits in, within a second. */
static BOOL queue_serves_posted_events(NSWindow *window) {
    drain_queue();
    NSEvent *posted = loop_mouse(window, NSEventTypeLeftMouseDragged, NSMakePoint(10, 10),
                                 NSProcessInfo.processInfo.systemUptime);
    [NSApp postEvent:posted atStart:NO];
    NSEvent *served = [NSApp nextEventMatchingMask:NSEventMaskLeftMouseDragged
                                         untilDate:[NSDate dateWithTimeIntervalSinceNow:1]
                                            inMode:NSEventTrackingRunLoopMode
                                           dequeue:YES];
    return served != nil;
}

static const char *const kNoQueue =
    "the application's queue served no posted event to this process: the driven readings check the loop";

/* Posts a drag, a key and the release, presses the view, and reads what
 * the press ran through and whether the key is still queued after it. */
static void press_through_the_queue(loop_fixture *f, BOOL *keyLeft) {
    NSTimeInterval now = NSProcessInfo.processInfo.systemUptime;
    NSPoint at = [f->view convertPoint:NSMakePoint(20, 20) toView:nil];
    NSPoint on = [f->view convertPoint:NSMakePoint(30, 20) toView:nil];
    NSEvent *down = loop_mouse(f->window, NSEventTypeLeftMouseDown, at, now);
    [NSApp postEvent:loop_mouse(f->window, NSEventTypeLeftMouseDragged, on, now + 0.01) atStart:NO];
    [NSApp postEvent:loop_key(f->window, now + 0.02) atStart:NO];
    [NSApp postEvent:loop_mouse(f->window, NSEventTypeLeftMouseUp, on, now + 0.03) atStart:NO];
    [f->view mouseDown:down];
    *keyLeft = [NSApp nextEventMatchingMask:NSEventMaskKeyDown
                                  untilDate:NSDate.distantPast
                                     inMode:NSDefaultRunLoopMode
                                    dequeue:YES] != nil;
    drain_queue();
}

/* A control's press pulls its drag and its release from the real queue and
 * at the release throws away the key queued under it, so the key never
 * reaches the app (R27). */
static void loop_control_press_through_the_queue(void) {
    loop_fixture f = make_loop_fixture(SLAK_TRACK_OVER);
    if (!queue_serves_posted_events(f.window)) {
        slim_test_skip(kNoQueue);
        [f.window close];
        return;
    }
    BOOL keyLeft = YES;
    press_through_the_queue(&f, &keyLeft);
    NSArray *expected = @[ @(SlakMouseDown), @(SlakMouseDragged), @(SlakMouseUp) ];
    SLIM_CHECK_MSG([f.input.phases isEqualToArray:expected], "the press ran its drag and its release from the queue");
    SLIM_CHECK_MSG(!f.view.pressing, "and is over");
    SLIM_CHECK_MSG(!keyLeft, "the key queued under it was thrown away at the release");
    [f.window close];
}

/* A row's press pulls its drag and its release from the real queue on its
 * renewed deadline, and throws away only scrolls, so the key queued under
 * it is still there after the release (R27). */
static void loop_row_press_through_the_queue(void) {
    loop_fixture f = make_loop_fixture(SLAK_TRACK_LIST);
    if (!queue_serves_posted_events(f.window)) {
        slim_test_skip(kNoQueue);
        [f.window close];
        return;
    }
    BOOL keyLeft = NO;
    press_through_the_queue(&f, &keyLeft);
    NSArray *expected = @[ @(SlakMouseDown), @(SlakMouseDragged), @(SlakMouseUp) ];
    SLIM_CHECK_MSG([f.input.phases isEqualToArray:expected], "the press ran its drag and its release from the queue");
    SLIM_CHECK_MSG(!f.view.pressing, "and is over");
    SLIM_CHECK_MSG(keyLeft, "the key queued under it is left for the app");
    [f.window close];
}

const slim_test_case slak_loop_tests[] = {
    {"slak loop: a control's press runs through the real queue", loop_control_press_through_the_queue},
    {"slak loop: a row's press runs through the real queue", loop_row_press_through_the_queue},
    {NULL, NULL},
};
