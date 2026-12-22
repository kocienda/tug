/*
 * slak_replay.m — a reading's steps made against slak in this process.
 *
 * `tugslim-tests --replay <section> <readings.drive> <log>` reads the steps
 * of one section of `tugslim/drive/readings.drive`, makes them against the
 * gallery's scrolling page with no window shown, no input posted and no
 * time waited, and leaves the trace a driven reading's slak side leaves.
 * `tugslim/tools/transcript.ts compare` then sets it beside AppKit's side,
 * frozen from a lab take, so a change to slak is checked in seconds on the
 * host before a lab take judges it (`just slim-replay`).
 *
 * The page tiles its rows at the table's height in a view as tall as the
 * table's clip, so each row stands where the table's does. Time is a clock
 * kept here: a step takes 0.6 s, as the driver's do, `wait` takes what it
 * names, a change "in 1.5 s" is made as the clock passes it, and the
 * surface reads its time from the same clock. A press is made through the
 * view's own tracking loop (`slak_test_press`).
 *
 * It replays the changes' sections: `click`, `down` and `up`, `key`,
 * `menu`, `wait` and `move`. A section that scrolls or flicks is the
 * lab's alone, and is refused with status 3.
 */
#import <AppKit/AppKit.h>

#import "SlakSurface.h"
#import "scroll.h"
#import "scroll_changes.h"
#import "slak_test_press.h"

#include <stdlib.h>
#include <string.h>

#include "slak_trace.h"
#include "slim_tokens.h"

/* The table's row and its clip in the reference's window (R35: 22 rows of
 * 24 points in view, the twenty-third not). */
static const CGFloat kTableRow = 24;
static const CGFloat kTableClip = 520;
/* What each step costs the driver (tugslim/drive/main.m): a menu item
 * chosen and its nap, a key's down, up and nap, a glide to a place, and a
 * release's nap. A held press's loop ticks every kPressTick. */
static const NSTimeInterval kMenuAfter = 0.6;
static const NSTimeInterval kKeyAfter = 0.49;
static const NSTimeInterval kMoveAfter = 0.17;
static const NSTimeInterval kUpAfter = 0.15;
static const NSTimeInterval kPressTick = 0.1;

@interface SlakReplay : NSObject
@property(nonatomic) SlakScrollPage *page;
@property(nonatomic) SlakScrollChanges *changes;
@property(nonatomic) NSTimeInterval clock;
@property(nonatomic) NSMutableArray<NSDictionary *> *owed;
@end

@implementation SlakReplay

/* The clock moved on, and each change it has reached made, earliest first. */
- (void)pass:(NSTimeInterval)seconds {
    NSTimeInterval until = self.clock + seconds;
    for (;;) {
        NSDictionary *next = nil;
        for (NSDictionary *entry in self.owed) {
            if ([entry[@"due"] doubleValue] <= until &&
                (!next || [entry[@"due"] doubleValue] < [next[@"due"] doubleValue])) {
                next = entry;
            }
        }
        if (!next) {
            break;
        }
        [self.owed removeObject:next];
        /* Each lands at its own time, so what it owes in turn is owed
         * from then. */
        self.clock = MAX(self.clock, [next[@"due"] doubleValue]);
        self.page.list.surface.uptimeOverride = @(self.clock);
        ((void (^)(void))next[@"change"])();
    }
    self.clock = until;
    self.page.list.surface.uptimeOverride = @(self.clock);
}

/* Where the driver presses for `rowN`: the place row N had as the window
 * opened, whatever row stands there now. */
- (NSPoint)pointOfPart:(NSString *)part {
    SlakView *view = self.page.listView;
    NSRect seen = view.visibleRect;
    if ([part hasPrefix:@"row"]) {
        int row = [part substringFromIndex:3].intValue;
        return NSMakePoint(NSMidX(seen), NSMinY(seen) + row * kTableRow + kTableRow / 2);
    }
    return NSMakePoint(NSMidX(seen), NSMidY(seen));
}

- (NSEvent *)mouse:(NSEventType)type at:(NSPoint)point {
    return [NSEvent mouseEventWithType:type
                              location:[self.page.listView convertPoint:point toView:nil]
                         modifierFlags:0
                             timestamp:0
                          windowNumber:0
                               context:nil
                           eventNumber:0
                            clickCount:1
                              pressure:type == NSEventTypeLeftMouseUp ? 0 : 1];
}

- (BOOL)key:(NSString *)name {
    unichar key;
    if ([name isEqualToString:@"down"]) {
        key = NSDownArrowFunctionKey;
    } else if ([name isEqualToString:@"up"]) {
        key = NSUpArrowFunctionKey;
    } else if ([name isEqualToString:@"space"]) {
        key = ' ';
    } else if (name.length == 1) {
        key = [name characterAtIndex:0];
    } else {
        return NO;
    }
    NSString *chars = [NSString stringWithFormat:@"%C", key];
    NSEventModifierFlags flags = key >= 0xF700 ? NSEventModifierFlagFunction | NSEventModifierFlagNumericPad : 0;
    [self.page.listView keyDown:[NSEvent keyEventWithType:NSEventTypeKeyDown
                                                 location:NSZeroPoint
                                            modifierFlags:flags
                                                timestamp:0
                                             windowNumber:0
                                                  context:nil
                                               characters:chars
                              charactersIgnoringModifiers:chars
                                                isARepeat:NO
                                                  keyCode:0]];
    return YES;
}

- (BOOL)menu:(NSString *)title {
    for (NSMenuItem *top in self.page.changesMenuBar.itemArray) {
        for (NSMenuItem *item in top.submenu.itemArray) {
            if ([item.title isEqualToString:title] && item.target) {
                ((void (*)(id, SEL, id))[item.target methodForSelector:item.action])(item.target, item.action, item);
                return YES;
            }
        }
    }
    return NO;
}

@end

/* The steps of `[section]` in the drive script, its `env` applied; nil when
 * the script has no such section. */
static NSArray<NSArray<NSString *> *> *section_steps(NSString *script, NSString *section) {
    NSMutableArray<NSArray<NSString *> *> *steps = nil;
    NSString *head = [NSString stringWithFormat:@"[%@]", section];
    for (NSString *raw in [script componentsSeparatedByString:@"\n"]) {
        NSString *line = [raw stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceCharacterSet];
        if ([line hasPrefix:@"["]) {
            if (steps) {
                break;
            }
            if ([line isEqualToString:head]) {
                steps = [NSMutableArray array];
            }
            continue;
        }
        if (!steps || line.length == 0 || [line hasPrefix:@"#"]) {
            continue;
        }
        NSRange space = [line rangeOfString:@" "];
        NSString *verb = space.location == NSNotFound ? line : [line substringToIndex:space.location];
        NSString *rest = space.location == NSNotFound ? @"" : [line substringFromIndex:space.location + 1];
        if ([verb isEqualToString:@"env"]) {
            for (NSString *pair in [rest componentsSeparatedByString:@" "]) {
                NSRange eq = [pair rangeOfString:@"="];
                if (eq.location != NSNotFound) {
                    setenv([pair substringToIndex:eq.location].UTF8String,
                           [pair substringFromIndex:eq.location + 1].UTF8String, 1);
                }
            }
            continue;
        }
        if ([@[ @"title", @"page", @"sides" ] containsObject:verb]) {
            continue;
        }
        [steps addObject:@[ verb, rest ]];
    }
    return steps;
}

int slak_replay_run(const char *sectionName, const char *drivePath, const char *logPath) {
    @autoreleasepool {
        NSString *section = @(sectionName);
        NSString *script = [NSString stringWithContentsOfFile:@(drivePath) encoding:NSUTF8StringEncoding error:NULL];
        if (!script) {
            fprintf(stderr, "replay: cannot read %s\n", drivePath);
            return 2;
        }
        NSArray<NSArray<NSString *> *> *steps = section_steps(script, section);
        if (!steps) {
            fprintf(stderr, "replay: %s has no section [%s]\n", drivePath, sectionName);
            return 2;
        }
        for (NSArray<NSString *> *step in steps) {
            if (![@[ @"click", @"down", @"up", @"key", @"menu", @"wait", @"move" ] containsObject:step[0]]) {
                fprintf(stderr, "replay: %s is the lab's alone: it has a `%s` step\n", sectionName, step[0].UTF8String);
                return 3;
            }
        }
        if (!getenv("SLIM_READING_CHANGES")) {
            fprintf(stderr, "replay: %s changes no rows; only the changes' sections are replayed\n", sectionName);
            return 3;
        }
        setenv("SLIM_READING_ROW_HEIGHT", [NSString stringWithFormat:@"%g", kTableRow].UTF8String, 1);

        [NSApplication sharedApplication];
        const char *rows = getenv("SLIM_READING_ROWS");
        SlakReplay *replay = [SlakReplay new];
        replay.owed = [NSMutableArray array];
        replay.clock = 100;
        SlakScrollPage *page = [[SlakScrollPage alloc] initWithTheme:slim_theme_named("ironclad")
                                                                rows:rows ? atoi(rows) : 600];
        replay.page = page;
        SlakView *view = page.listView;
        view.scale = 2;
        page.scrollerView.scale = 2;
        /* In no window, as though in a visible key window of the active
         * app, with the list the first responder as the reading opens. */
        view.windowVisibleOverride = @YES;
        view.windowKeyOverride = @YES;
        view.appActiveOverride = @YES;
        page.scrollerView.windowVisibleOverride = @YES;
        NSSize content = page.contentSize;
        [page.view setFrameSize:NSMakeSize(content.width,
                                           content.height - page.scrollView.frame.size.height + kTableClip)];
        [view updateResidency];
        [view becomeFirstResponder];
        for (NSMenuItem *top in page.changesMenuBar.itemArray) {
            id target = top.submenu.itemArray.firstObject.target;
            if ([target isKindOfClass:SlakScrollChanges.class]) {
                replay.changes = target;
            }
        }
        if (!replay.changes) {
            fprintf(stderr, "replay: the page has no change steps\n");
            return 2;
        }
        __weak SlakReplay *weak = replay;
        replay.changes.later = ^(NSTimeInterval delay, void (^change)(void)) {
          SlakReplay *r = weak;
          [r.owed addObject:@{@"due" : @(r.clock + delay), @"change" : [change copy]}];
        };

        if (!slak_trace_open(logPath)) {
            fprintf(stderr, "replay: cannot write %s\n", logPath);
            return 2;
        }
        /* Where the driving starts, for the transcript's reader. */
        slak_trace(SLAK_TRACE_EVENT, "app", @"replay begins");
        int status = 0;
        for (NSUInteger i = 0; i < steps.count && status == 0; i++) {
            NSString *verb = steps[i][0], *rest = steps[i][1];
            if ([verb isEqualToString:@"wait"]) {
                [replay pass:rest.doubleValue];
            } else if ([verb isEqualToString:@"move"]) {
                [replay pass:kMoveAfter];
            } else if ([verb isEqualToString:@"menu"]) {
                if (![replay menu:rest]) {
                    fprintf(stderr, "replay: no menu item called '%s'\n", rest.UTF8String);
                    status = 2;
                }
                [replay pass:kMenuAfter];
            } else if ([verb isEqualToString:@"key"]) {
                if (![replay key:rest]) {
                    fprintf(stderr, "replay: no key called '%s'\n", rest.UTF8String);
                    status = 2;
                }
                [replay pass:kKeyAfter];
            } else if ([verb isEqualToString:@"click"] || [verb isEqualToString:@"down"]) {
                [replay pass:kMoveAfter];
                NSPoint at = [replay pointOfPart:rest];
                /* A held press takes the steps up to its `up`: each wait
                 * passes inside the loop, and the loop then ticks. */
                NSMutableArray *held = [NSMutableArray array];
                if ([verb isEqualToString:@"down"]) {
                    while (++i < steps.count && ![steps[i][0] isEqualToString:@"up"]) {
                        if (![steps[i][0] isEqualToString:@"wait"]) {
                            fprintf(stderr, "replay: only waits are replayed inside a press\n");
                            status = 2;
                            break;
                        }
                        NSTimeInterval seconds = steps[i][1].doubleValue;
                        /* The loop ticks through a wait, as a held press's
                         * does, so what a change owes the press is told
                         * at the tick after it. */
                        for (NSTimeInterval t = 0; t < seconds - 1e-9; t += kPressTick) {
                            NSTimeInterval slice = MIN(kPressTick, seconds - t);
                            [held addObject:^{
                              [weak pass:slice];
                            }];
                            [held addObject:NSNull.null];
                        }
                    }
                }
                [held addObject:[replay mouse:NSEventTypeLeftMouseUp at:at]];
                if (status == 0 && !slak_test_press(view, [replay mouse:NSEventTypeLeftMouseDown at:at], held)) {
                    fprintf(stderr, "replay: the press at %s did not run\n", rest.UTF8String);
                    status = 2;
                }
                [replay pass:kUpAfter];
            } else {
                fprintf(stderr, "replay: an `up` with no press\n");
                status = 2;
            }
        }
        /* The changes still owed land before the log closes. */
        [replay pass:2];
        slak_trace_close();
        return status;
    }
}
