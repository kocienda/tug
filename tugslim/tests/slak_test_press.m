/*
 * slak_test_press.m — the stand-in at a slak view's tracking loop's door.
 */
#import "slak_test_press.h"

#import <objc/runtime.h>

#import "SlakViewTrace.h"

typedef NSEvent *_Nullable (*NextIMP)(id, SEL, NSEventMask, NSDate *_Nullable, NSRunLoopMode);

static NextIMP g_original;
static IMP g_original_discard;
static NSMutableArray *g_steps;
static BOOL g_ran_out;
static NSEventMask g_last_mask;
static NSRunLoopMode g_last_mode;
static NSMutableArray<NSNumber *> *g_discards;
static int g_menu_waits;

static void scripted_wait(id self, SEL _cmd, NSTimeInterval uptime) {
    (void)self;
    (void)_cmd;
    (void)uptime;
    g_menu_waits += 1;
}

static void scripted_discard(id self, SEL _cmd, NSEventMask mask, NSEvent *event) {
    (void)self;
    (void)_cmd;
    (void)event;
    [g_discards addObject:@(mask)];
}

static NSEvent *far_release(void) {
    return [NSEvent mouseEventWithType:NSEventTypeLeftMouseUp
                              location:NSMakePoint(-100000, -100000)
                         modifierFlags:0
                             timestamp:0
                          windowNumber:0
                               context:nil
                           eventNumber:0
                            clickCount:1
                              pressure:0];
}

static NSEvent *escape_key(void) {
    return [NSEvent keyEventWithType:NSEventTypeKeyDown
                            location:NSZeroPoint
                       modifierFlags:0
                           timestamp:0
                        windowNumber:0
                             context:nil
                          characters:@"\x1B"
         charactersIgnoringModifiers:@"\x1B"
                           isARepeat:NO
                             keyCode:53];
}

static NSEvent *scripted_next(id self, SEL _cmd, NSEventMask mask, NSDate *until, NSRunLoopMode mode) {
    if (!g_steps) {
        return g_original(self, _cmd, mask, until, mode);
    }
    g_last_mask = mask;
    g_last_mode = mode;
    /* The coalescing drain asks without waiting: it takes only what is
     * queued already, and a step's block is something that happens later. */
    if (!until) {
        NSEvent *queued = g_steps.firstObject;
        if ([queued isKindOfClass:NSEvent.class] && (mask & NSEventMaskFromType(queued.type))) {
            [g_steps removeObjectAtIndex:0];
            return queued;
        }
        return nil;
    }
    while (g_steps.count && ![g_steps.firstObject isKindOfClass:NSEvent.class] &&
           ![g_steps.firstObject isKindOfClass:NSNull.class]) {
        SlakPressStep step = g_steps.firstObject;
        [g_steps removeObjectAtIndex:0];
        step();
    }
    NSEvent *event = g_steps.firstObject;
    if ([event isKindOfClass:NSNull.class]) {
        /* The deadline passed with the pointer still. */
        [g_steps removeObjectAtIndex:0];
        return nil;
    }
    if (event && (mask & NSEventMaskFromType(event.type))) {
        [g_steps removeObjectAtIndex:0];
        return event;
    }
    g_ran_out = YES;
    g_steps = [NSMutableArray array];
    return mask & NSEventMaskKeyDown ? escape_key() : far_release();
}

BOOL slak_test_press(__unsafe_unretained SlakView *view, NSEvent *down, NSArray *steps) {
    /* The stand-ins are in place for this press alone, and the view's own
     * doors are put back when it is over, so a test of the real loop finds
     * no method replaced. */
    Method method = class_getInstanceMethod(SlakView.class, @selector(nextPressEventMatchingMask:untilDate:inMode:));
    g_original = (NextIMP)method_setImplementation(method, (IMP)scripted_next);
    Method discard = class_getInstanceMethod(SlakView.class, @selector(discardPressEventsMatchingMask:beforeEvent:));
    g_original_discard = method_setImplementation(discard, (IMP)scripted_discard);
    g_discards = [NSMutableArray array];
    g_steps = [steps mutableCopy];
    g_ran_out = NO;
    [view mouseDown:down];
    method_setImplementation(method, (IMP)g_original);
    method_setImplementation(discard, g_original_discard);
    /* What is left after `mouseDown:` returned, as a press on nothing runs
     * no loop and a cancelled one leaves its loop early, AppKit dispatches
     * as it does any event: a drag, a release and a key to the view's
     * methods. */
    NSArray *left = g_steps;
    g_steps = nil;
    for (id step in left) {
        if ([step isKindOfClass:NSNull.class]) {
            continue;
        }
        if (![step isKindOfClass:NSEvent.class]) {
            ((SlakPressStep)step)();
        } else if (((NSEvent *)step).type == NSEventTypeLeftMouseDragged) {
            [view mouseDragged:step];
        } else if (((NSEvent *)step).type == NSEventTypeLeftMouseUp) {
            [view mouseUp:step];
        } else if (((NSEvent *)step).type == NSEventTypeKeyDown) {
            [view keyDown:step];
        }
    }
    BOOL ended = !g_ran_out;
    return ended;
}

BOOL slak_test_menu(void (^open)(void), NSArray *steps) {
    Method next = class_getInstanceMethod(SlakView.class, @selector(nextPressEventMatchingMask:untilDate:inMode:));
    g_original = (NextIMP)method_setImplementation(next, (IMP)scripted_next);
    Method wait = class_getInstanceMethod(SlakView.class, @selector(waitWithMenuUntil:));
    IMP waits = method_setImplementation(wait, (IMP)scripted_wait);
    g_menu_waits = 0;
    g_steps = [steps mutableCopy];
    g_ran_out = NO;
    open();
    g_steps = nil;
    method_setImplementation(next, (IMP)g_original);
    method_setImplementation(wait, waits);
    return !g_ran_out;
}

int slak_test_menu_waits(void) {
    return g_menu_waits;
}

NSEventMask slak_test_press_last_mask(void) {
    return g_last_mask;
}

NSRunLoopMode slak_test_press_last_mode(void) {
    return g_last_mode;
}

NSArray<NSNumber *> *slak_test_press_discards(void) {
    return g_discards ?: @[];
}
