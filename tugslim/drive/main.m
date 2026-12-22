/*
 * main.m — tugslim-drive: takes a reading of AppKit beside slak with no hand
 * at the machine.
 *
 *   tugslim-drive --plan <Rn> --script <file>
 *   tugslim-drive --run <section> --side native|legacy|slak --pid <pid>
 *                 --parts <file> --steps <file> --script <file>
 *
 * A reading is a gesture made once in the native reference window and once
 * in a slak page, each side writing what it saw (`tugslim/READING.md`,
 * "AppKit beside slak"). This program makes the gesture, and
 * `scripts/reading.sh` is what runs it: `--plan` prints the windows a
 * reading opens, one a line (section, side, slak page, whether a second
 * window is wanted, whether Keyboard navigation is on, whether the
 * segmented control starts with nothing selected, the title, tabs
 * between), the script opens each, and `--run` drives the one it is given
 * and closes it. The script opens the window, never this program: an app
 * started by a program that is not the active app is made active only in
 * part, with its keys and its menu's key equivalents going astray, where one
 * started from a shell is active as one started by hand is.
 *
 * The window is on screen, in an app that is active, and the input is posted
 * at the lowest point the system takes it
 * (`kCGHIDEventTap`), so every event passes the window server, hit testing,
 * the application's dispatch and AppKit's own tracking as a device's would.
 * Then it closes the window by its close button.
 *
 * What that is good for, and what it is not. Everything AppKit does with an
 * event once it has one is read truly: routing, key interpretation, the
 * key-view loop, a control's tracking, the delegate's order, responsive
 * scrolling, the live-scroll notifications, a window's and an app's state.
 * What a device decides before AppKit sees anything is not read at all,
 * because here the driver decides it: a click's count, a held key's repeats
 * and a glide's momentum events are made by this program, at the user's own
 * settings where there is one. So "what ends a glide" cannot be asked of it:
 * it can only show what AppKit does with a press or a wheel notch that
 * arrives in the middle of one.
 *
 * It takes the pointer and the keyboard for the few seconds a window is
 * open, and puts the pointer back. A key is posted only while the window
 * under study belongs to the active app, so no key reaches another app.
 *
 * The script (`readings.drive`) holds a section for each reading, `[R8]`,
 * and a reading may have more, `[R9-kbd]`, each run in its own windows. A
 * section opens with directives and then lists its steps:
 *
 *   title <text>              the gesture, shown in the window's title
 *   page live|scroll|fields   the slak page (default live)
 *   sides native legacy slak  which windows to open (default native slak);
 *                             `legacy` is the reference with --legacy-scroll
 *   other-window              the slak window opens with a second beside it
 *   keyboard-navigation       macOS's Keyboard navigation is on while the
 *                             window is open, and put back after
 *   looks                     the reference writes a `look` line each time a
 *                             control's rendered bitmap changes, against
 *                             the one it drew at rest
 *   disabled                  the reference's controls and table are disabled
 *   segments-none             both windows' segmented control starts with
 *                             no segment selected
 *   env NAME=VALUE ...        each window starts with these in its
 *                             environment: SLIM_READING_ROWS,
 *                             SLIM_READING_ACCENTED and SLIM_READING_REFUSE
 *                             change the scroll page's rows and its
 *                             type-select delegate on both sides
 *
 *   wait <secs>
 *   move <part> [dx dy]       the pointer to a part's centre, moved off by dx dy
 *   click <part> [dx dy] [xN] [right] [ctrl]
 *   down [<part>]  drag <part> [dx dy]  up
 *   key <combo>               `down`, `shift+tab`, `cmd+a`, `opt+down`, `r`
 *   keydown <combo>  keyup <combo>
 *   hold <combo> <secs>       a key held: repeats at the user's delay and rate
 *   scroll <dy> <secs>        two fingers moved and lifted with no flick
 *   flick <v>                 a flick and its glide, v points a tick at release
 *   at <ms> <step>            a step taken that long into the next flick's glide,
 *                             by the clock
 *   touch                     fingers rested and lifted: may-begin, cancelled
 *   wheel <notches>           a mouse wheel, one legacy event a notch
 *   other show|cover|uncover|gone   a window of another app
 *   minimize  restore  hide  unhide
 *   resize <dx> <dy> <secs>   the window's corner dragged
 *   cmdtab                    Command-Tab, to the app used before
 *   menu <title>              an item of the app's menu bar chosen, by its title
 *   navigation on|off         macOS's Keyboard navigation switched with the
 *                             window up, written as System Settings writes it
 *                             and announced as it announces it; a section
 *                             using it says `keyboard-navigation`, so the
 *                             setting is put back after
 *
 * A step prefixed `native:` or `slak:` is taken on that side only. A part is
 * a name from the window's parts file (`slak_parts.h`), or `window` (its
 * title bar), `window2` (the app's second window), `other` (the other app's
 * window).
 *
 * Beside each log it leaves `<name>-<side>.steps`: each step with the time
 * it was taken, in milliseconds from the window's launch, which is within a
 * few tens of milliseconds of the log's own clock.
 */
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>

#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;

#pragma mark The helper: a window of another app

static int run_helper(int argc, const char **argv) {
    if (argc < 6) {
        return 2;
    }
    @autoreleasepool {
        NSApplication *app = NSApplication.sharedApplication;
        app.activationPolicy = NSApplicationActivationPolicyRegular;
        CGFloat screen = NSScreen.screens.firstObject.frame.size.height;
        NSRect (^cocoa)(double, double, double, double) = ^(double x, double y, double w, double h) {
            return NSMakeRect(x, screen - y - h, w, h);
        };
        NSWindow *window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 100, 100)
                                                       styleMask:NSWindowStyleMaskTitled
                                                         backing:NSBackingStoreBuffered
                                                           defer:NO];
        window.title = @"Another app";
        [window setFrame:cocoa(atof(argv[2]), atof(argv[3]), atof(argv[4]), atof(argv[5])) display:YES];
        [window orderFrontRegardless];
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
            char line[256];
            while (fgets(line, sizeof line, stdin)) {
                double x, y, w, h;
                if (sscanf(line, "frame %lf %lf %lf %lf", &x, &y, &w, &h) == 4) {
                    dispatch_async(dispatch_get_main_queue(), ^{
                        [window setFrame:cocoa(x, y, w, h) display:YES];
                        [window orderFrontRegardless];
                    });
                }
            }
            exit(0);
        });
        [app run];
    }
    return 0;
}

#pragma mark State

static pid_t gTarget;
static CGWindowID gWindow;
static CGEventSourceRef gSource;
static NSMutableDictionary<NSString *, NSValue *> *gParts;
static BOOL gNative;
static BOOL gMouseDown;
static CGPoint gHome;
static FILE *gSteps;
static CFAbsoluteTime gStart;
static pid_t gHelper;
static FILE *gHelperIn;
static CGRect gHelperFrame;
static AXUIElementRef gAXWindow;
static NSMutableArray<NSArray<NSString *> *> *gDuring;

static void nap(double seconds) {
    usleep((useconds_t)(seconds * 1e6));
}

#pragma mark Putting things back

static void post(CGEventRef event) {
    CGEventPost(kCGHIDEventTap, event);
    CFRelease(event);
}

static CGPoint pointer(void) {
    CGEventRef event = CGEventCreate(NULL);
    CGPoint at = CGEventGetLocation(event);
    CFRelease(event);
    return at;
}

static void mouse(CGEventType type, CGPoint at, CGMouseButton button, int clicks, CGEventFlags flags) {
    CGEventRef event = CGEventCreateMouseEvent(gSource, type, at, button);
    CGEventSetIntegerValueField(event, kCGMouseEventClickState, clicks);
    if (flags) {
        CGEventSetFlags(event, CGEventGetFlags(event) | flags);
    }
    post(event);
}

/* Everything a run leaves behind, taken away: a button still down, the two
 * processes, the setting, the pointer. */
static void cleanup(void) {
    if (gMouseDown) {
        mouse(kCGEventLeftMouseUp, pointer(), kCGMouseButtonLeft, 1, 0);
        gMouseDown = NO;
    }
    if (gHelper > 0) {
        kill(gHelper, SIGTERM);
        waitpid(gHelper, NULL, 0);
        gHelper = 0;
    }
    if (gTarget > 0) {
        kill(gTarget, SIGTERM);
        gTarget = 0;
    }
    if (gSteps) {
        fclose(gSteps);
        gSteps = NULL;
    }
}

static void on_signal(int number) {
    cleanup();
    _exit(128 + number);
}

static void fail(NSString *format, ...) NS_FORMAT_FUNCTION(1, 2);
static void fail(NSString *format, ...) {
    va_list arguments;
    va_start(arguments, format);
    NSString *message = [[NSString alloc] initWithFormat:format arguments:arguments];
    va_end(arguments);
    fprintf(stderr, "tugslim-drive: %s\n", message.UTF8String);
    cleanup();
    mouse(kCGEventMouseMoved, gHome, kCGMouseButtonLeft, 0, 0);
    exit(1);
}

#pragma mark Windows

static NSArray<NSDictionary *> *windows_of(pid_t pid) {
    NSArray *all = CFBridgingRelease(CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, kCGNullWindowID));
    NSMutableArray *mine = [NSMutableArray array];
    for (NSDictionary *window in all) {
        if ([window[(id)kCGWindowOwnerPID] intValue] == pid && [window[(id)kCGWindowLayer] intValue] == 0) {
            [mine addObject:window];
        }
    }
    return mine;
}

static CGRect bounds_of(NSDictionary *window) {
    CGRect bounds = CGRectZero;
    CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)window[(id)kCGWindowBounds], &bounds);
    return bounds;
}

/* The window under study, wherever it is now; empty while it is not on
 * screen. */
static CGRect window_bounds(void) {
    for (NSDictionary *window in windows_of(gTarget)) {
        if ([window[(id)kCGWindowNumber] unsignedIntValue] == gWindow) {
            return bounds_of(window);
        }
    }
    return CGRectZero;
}

static BOOL target_active(void) {
    return [NSRunningApplication runningApplicationWithProcessIdentifier:gTarget].active;
}

/* The window under study in the accessibility tree: the app's largest. Its
 * size there is not compared with the window server's, which reports a
 * window smaller than it is while it is still opening. */
static void find_ax_window(void) {
    AXUIElementRef app = AXUIElementCreateApplication(gTarget);
    CFTypeRef windows = NULL;
    CGFloat largest = 0;
    if (AXUIElementCopyAttributeValue(app, kAXWindowsAttribute, &windows) == kAXErrorSuccess && windows) {
        for (id element in (__bridge NSArray *)windows) {
            CFTypeRef size = NULL;
            CGSize is = CGSizeZero;
            if (AXUIElementCopyAttributeValue((__bridge AXUIElementRef)element, kAXSizeAttribute, &size) ==
                    kAXErrorSuccess &&
                size) {
                AXValueGetValue(size, kAXValueTypeCGSize, &is);
                CFRelease(size);
            }
            if (is.width * is.height > largest) {
                largest = is.width * is.height;
                if (gAXWindow) {
                    CFRelease(gAXWindow);
                }
                gAXWindow = (AXUIElementRef)CFRetain((__bridge CFTypeRef)element);
            }
        }
        CFRelease(windows);
    }
    CFRelease(app);
}

/* The centre of one of the window's title bar buttons, or NO. */
static BOOL title_button(CFStringRef attribute, CGPoint *centre) {
    CFTypeRef button = NULL, position = NULL, size = NULL;
    BOOL found = NO;
    if (gAXWindow && AXUIElementCopyAttributeValue(gAXWindow, attribute, &button) == kAXErrorSuccess && button) {
        CGPoint at = CGPointZero;
        CGSize is = CGSizeZero;
        if (AXUIElementCopyAttributeValue(button, kAXPositionAttribute, &position) == kAXErrorSuccess && position &&
            AXUIElementCopyAttributeValue(button, kAXSizeAttribute, &size) == kAXErrorSuccess && size) {
            AXValueGetValue(position, kAXValueTypeCGPoint, &at);
            AXValueGetValue(size, kAXValueTypeCGSize, &is);
            *centre = CGPointMake(at.x + is.width / 2, at.y + is.height / 2);
            found = YES;
        }
    }
    CFTypeRef held[] = {button, position, size};
    for (int i = 0; i < 3; i++) {
        if (held[i]) {
            CFRelease(held[i]);
        }
    }
    return found;
}

static id ax_value(AXUIElementRef element, CFStringRef attribute) {
    CFTypeRef value = NULL;
    AXUIElementCopyAttributeValue(element, attribute, &value);
    return CFBridgingRelease(value);
}

/* Chooses the menu bar's item called `title`, as picking it from its menu
 * does. NO when the app has no such item. */
static BOOL choose_menu_item(NSString *title) {
    AXUIElementRef app = AXUIElementCreateApplication(gTarget);
    id bar = ax_value(app, kAXMenuBarAttribute);
    CFRelease(app);
    if (!bar) {
        return NO;
    }
    for (id top in ax_value((__bridge AXUIElementRef)bar, kAXChildrenAttribute)) {
        for (id menu in ax_value((__bridge AXUIElementRef)top, kAXChildrenAttribute)) {
            for (id item in ax_value((__bridge AXUIElementRef)menu, kAXChildrenAttribute)) {
                if ([ax_value((__bridge AXUIElementRef)item, kAXTitleAttribute) isEqual:title]) {
                    return AXUIElementPerformAction((__bridge AXUIElementRef)item, kAXPressAction) == kAXErrorSuccess;
                }
            }
        }
    }
    return NO;
}

/* A press goes nowhere but to a window of the app under study or of the
 * helper: the frontmost window under `at` must be one of theirs. */
static void require_ours(CGPoint at, NSString *step) {
    NSArray *all = CFBridgingRelease(CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, kCGNullWindowID));
    for (NSDictionary *window in all) {
        if ([window[(id)kCGWindowLayer] intValue] != 0 || !CGRectContainsPoint(bounds_of(window), at)) {
            continue;
        }
        pid_t owner = [window[(id)kCGWindowOwnerPID] intValue];
        if (owner == gTarget || (gHelper > 0 && owner == gHelper)) {
            return;
        }
        fail(@"'%@' was not sent: the window under the pointer there belongs to %@, not to the reading", step,
             window[(id)kCGWindowOwnerName]);
    }
    fail(@"'%@' was not sent: no window of the reading is under the pointer there", step);
}

#pragma mark The pointer

static CGPoint part_point(NSString *name) {
    CGRect window = window_bounds();
    if ([name isEqualToString:@"other"]) {
        if (gHelper <= 0) {
            fail(@"'other' is named before 'other show'");
        }
        return CGPointMake(CGRectGetMidX(gHelperFrame), CGRectGetMidY(gHelperFrame));
    }
    if ([name isEqualToString:@"window2"]) {
        for (NSDictionary *other in windows_of(gTarget)) {
            if ([other[(id)kCGWindowNumber] unsignedIntValue] != gWindow) {
                CGRect bounds = bounds_of(other);
                return CGPointMake(CGRectGetMidX(bounds), CGRectGetMidY(bounds));
            }
        }
        fail(@"the app has no second window");
    }
    if (CGRectIsEmpty(window)) {
        fail(@"the window is not on screen to aim at '%@'", name);
    }
    if ([name isEqualToString:@"window"]) {
        /* The title bar, right of the title bar's buttons and left of the
         * title, where a press does nothing but bring the window forward. */
        return CGPointMake(window.origin.x + 110, window.origin.y + 14);
    }
    NSValue *value = gParts[name];
    if (!value) {
        fail(@"this window has no part called '%@'", name);
    }
    NSRect part = value.rectValue;
    return CGPointMake(window.origin.x + NSMidX(part), window.origin.y + NSMidY(part));
}

/* The pointer carried to `to` over a few events, as a hand carries it. */
static void glide_pointer(CGPoint to) {
    CGPoint from = pointer();
    /* A pointer already in place posts no moves: ten of them take most of a
     * second in a guest, which put a press meant for mid-glide after the
     * glide had ended (R33). */
    if (fabs(to.x - from.x) < 0.5 && fabs(to.y - from.y) < 0.5) {
        return;
    }
    int steps = 10;
    for (int i = 1; i <= steps; i++) {
        CGPoint at = CGPointMake(from.x + (to.x - from.x) * i / steps, from.y + (to.y - from.y) * i / steps);
        mouse(gMouseDown ? kCGEventLeftMouseDragged : kCGEventMouseMoved, at, kCGMouseButtonLeft, gMouseDown ? 1 : 0,
              0);
        nap(0.012);
    }
    nap(0.05);
}

#pragma mark Keys

static const struct {
    const char *name;
    CGKeyCode code;
} kKeys[] = {
    {"up", 126},     {"down", 125}, {"left", 123},  {"right", 124}, {"pageup", 116}, {"pagedown", 121}, {"home", 115},
    {"end", 119},    {"tab", 48},   {"return", 36}, {"escape", 53}, {"space", 49},   {"a", 0},          {"s", 1},
    {"d", 2},        {"f", 3},      {"h", 4},       {"g", 5},       {"z", 6},        {"x", 7},          {"c", 8},
    {"v", 9},        {"b", 11},     {"q", 12},      {"w", 13},      {"e", 14},       {"r", 15},         {"y", 16},
    {"t", 17},       {"o", 31},     {"u", 32},      {"i", 34},      {"p", 35},       {"l", 37},         {"j", 38},
    {"k", 40},       {"n", 45},     {"m", 46},       {"1", 18},
};

static const struct {
    const char *name;
    CGKeyCode code;
    CGEventFlags flag;
} kModifiers[] = {
    {"cmd", 55, kCGEventFlagMaskCommand},
    {"shift", 56, kCGEventFlagMaskShift},
    {"opt", 58, kCGEventFlagMaskAlternate},
    {"ctrl", 59, kCGEventFlagMaskControl},
};

typedef struct {
    CGKeyCode code;
    CGEventFlags flags;
    CGKeyCode modifiers[4];
    int modifierCount;
} combo;

static combo parse_combo(NSString *text) {
    combo result = {0};
    BOOL found = NO;
    for (NSString *word in [text componentsSeparatedByString:@"+"]) {
        BOOL modifier = NO;
        for (size_t i = 0; i < sizeof kModifiers / sizeof kModifiers[0]; i++) {
            if (strcmp(word.UTF8String, kModifiers[i].name) == 0) {
                result.flags |= kModifiers[i].flag;
                result.modifiers[result.modifierCount++] = kModifiers[i].code;
                modifier = YES;
            }
        }
        if (modifier) {
            continue;
        }
        for (size_t i = 0; i < sizeof kKeys / sizeof kKeys[0]; i++) {
            if (strcmp(word.UTF8String, kKeys[i].name) == 0) {
                result.code = kKeys[i].code;
                found = YES;
            }
        }
    }
    if (!found) {
        fail(@"no key called '%@'", text);
    }
    return result;
}

static void post_key(CGKeyCode code, BOOL down, CGEventFlags flags, BOOL repeat) {
    CGEventRef event = CGEventCreateKeyboardEvent(gSource, code, down);
    /* A new event takes the source's held flags, and those can carry the
     * Function (Globe) flag, which a keyboard sets only on the arrows, the
     * page and function keys (codes 96 and up). On a letter it makes a Globe
     * shortcut: on macOS 26 a `d` so posted started dictation and never
     * reached the list (R29). They can carry the numeric-pad flag too, which
     * a keyboard sets on the arrows and the keypad (65 to 92): with it a
     * Shift-Tab matched no key binding, and typed a tab into the field it
     * should have left (R39). */
    CGEventFlags inherited = CGEventGetFlags(event);
    if (code < 96) {
        inherited &= ~(CGEventFlags)kCGEventFlagMaskSecondaryFn;
        if (code < 65 || code > 92) {
            inherited &= ~(CGEventFlags)kCGEventFlagMaskNumericPad;
        }
    }
    CGEventSetFlags(event, inherited | flags);
    if (repeat) {
        CGEventSetIntegerValueField(event, kCGKeyboardEventAutorepeat, 1);
    }
    post(event);
}

/* A key goes nowhere but to the window under study. */
static void require_active(NSString *step) {
    for (int tries = 0; tries < 20 && !target_active(); tries++) {
        nap(0.05);
    }
    if (!target_active()) {
        fail(@"'%@' was not sent: the window's app is not the active one, and a key would go elsewhere", step);
    }
}

static void modifiers(combo c, BOOL down) {
    CGEventFlags held = 0;
    for (int i = 0; i < c.modifierCount; i++) {
        int index = down ? i : c.modifierCount - 1 - i;
        for (size_t m = 0; m < sizeof kModifiers / sizeof kModifiers[0]; m++) {
            if (kModifiers[m].code == c.modifiers[index]) {
                held = down ? (held | kModifiers[m].flag) : 0;
            }
        }
        post_key(c.modifiers[index], down, down ? held : 0, NO);
        nap(0.01);
    }
}

#pragma mark Scrolling

enum { kPhaseBegan = 1, kPhaseChanged = 2, kPhaseEnded = 4, kPhaseCancelled = 8, kPhaseMayBegin = 128 };
enum { kMomentumBegan = 1, kMomentumChanged = 2, kMomentumEnded = 3 };
static const double kTick = 1.0 / 60;

static void scroll_event(int dy, int phase, int momentum) {
    CGEventRef event = CGEventCreateScrollWheelEvent2(gSource, kCGScrollEventUnitPixel, 1, dy, 0, 0);
    CGEventSetIntegerValueField(event, kCGScrollWheelEventIsContinuous, 1);
    CGEventSetIntegerValueField(event, kCGScrollWheelEventScrollPhase, phase);
    CGEventSetIntegerValueField(event, kCGScrollWheelEventMomentumPhase, momentum);
    post(event);
}

static void touch(void) {
    scroll_event(0, kPhaseMayBegin, 0);
    nap(0.4);
    scroll_event(0, kPhaseCancelled, 0);
}

static void step(NSArray<NSString *> *words);

static void flick(int velocity) {
    scroll_event(velocity > 0 ? 1 : -1, kPhaseBegan, 0);
    for (int i = 0; i < 8; i++) {
        nap(kTick);
        scroll_event(velocity, kPhaseChanged, 0);
    }
    nap(kTick);
    scroll_event(0, kPhaseEnded, 0);
    nap(kTick);
    scroll_event(velocity, 0, kMomentumBegan);
    NSArray<NSArray<NSString *> *> *during = [gDuring copy];
    [gDuring removeAllObjects];
    NSUInteger next = 0;
    double speed = velocity;
    /* A step's time into the glide is read from the clock, not counted in
     * ticks: posting an event in a guest can take several ticks' time, and a
     * count of ticks then put a step 250 ms in well after the glide had
     * ended (R33). */
    CFAbsoluteTime began = CFAbsoluteTimeGetCurrent();
    BOOL touched = NO;
    while (fabs(speed) >= 1) {
        nap(kTick);
        double elapsed = CFAbsoluteTimeGetCurrent() - began;
        while (next < during.count && during[next][0].doubleValue <= elapsed * 1000) {
            NSArray<NSString *> *words = [during[next] subarrayWithRange:NSMakeRange(1, during[next].count - 1)];
            next++;
            if ([words[0] isEqualToString:@"touch"]) {
                touched = YES;
                break;
            }
            step(words);
        }
        if (touched) {
            break;
        }
        speed *= 0.96;
        scroll_event((int)speed, 0, kMomentumChanged);
    }
    nap(kTick);
    scroll_event(0, 0, kMomentumEnded);
    if (touched) {
        /* Fingers rested on the trackpad end a glide, and then say so. */
        touch();
    }
    nap(0.8);
}

#pragma mark The other app

static void helper_frame(CGRect frame) {
    gHelperFrame = frame;
    if (gHelper <= 0) {
        NSString *me = NSProcessInfo.processInfo.arguments[0];
        int pipes[2];
        if (pipe(pipes) != 0) {
            fail(@"no pipe for the other app");
        }
        posix_spawn_file_actions_t actions;
        posix_spawn_file_actions_init(&actions);
        posix_spawn_file_actions_adddup2(&actions, pipes[0], 0);
        posix_spawn_file_actions_addclose(&actions, pipes[1]);
        char x[32], y[32], w[32], h[32];
        snprintf(x, sizeof x, "%.0f", frame.origin.x);
        snprintf(y, sizeof y, "%.0f", frame.origin.y);
        snprintf(w, sizeof w, "%.0f", frame.size.width);
        snprintf(h, sizeof h, "%.0f", frame.size.height);
        char *const arguments[] = {(char *)me.UTF8String, "--helper", x, y, w, h, NULL};
        if (posix_spawn(&gHelper, me.UTF8String, &actions, NULL, arguments, environ) != 0) {
            fail(@"the other app did not start");
        }
        posix_spawn_file_actions_destroy(&actions);
        close(pipes[0]);
        gHelperIn = fdopen(pipes[1], "w");
        for (int tries = 0; tries < 50 && windows_of(gHelper).count == 0; tries++) {
            nap(0.1);
        }
        if (windows_of(gHelper).count == 0) {
            fail(@"the other app showed no window");
        }
    } else {
        fprintf(gHelperIn, "frame %.0f %.0f %.0f %.0f\n", frame.origin.x, frame.origin.y, frame.size.width,
                frame.size.height);
        fflush(gHelperIn);
    }
    nap(0.4);
}

#pragma mark Steps

static BOOL is_number(NSString *word) {
    NSScanner *scanner = [NSScanner scannerWithString:word];
    double value;
    return [scanner scanDouble:&value] && scanner.atEnd;
}

/* The point a step names: a part, moved off by the two numbers after it
 * when they are there. `*used` is how many words that took. */
static CGPoint aim(NSArray<NSString *> *words, NSUInteger at, NSUInteger *used) {
    CGPoint point = part_point(words[at]);
    *used = 1;
    if (words.count > at + 2 && is_number(words[at + 1]) && is_number(words[at + 2])) {
        point.x += words[at + 1].doubleValue;
        point.y += words[at + 2].doubleValue;
        *used = 3;
    }
    return point;
}

static void step(NSArray<NSString *> *words) {
    NSString *verb = words[0];
    NSString *line = [words componentsJoinedByString:@" "];
    NSUInteger count = words.count;
    if (gSteps) {
        fprintf(gSteps, "%8.1f %s\n", (CFAbsoluteTimeGetCurrent() - gStart) * 1000, line.UTF8String);
        fflush(gSteps);
    }
    if ([verb isEqualToString:@"wait"] && count == 2) {
        nap(words[1].doubleValue);
    } else if ([verb isEqualToString:@"move"] && count >= 2) {
        NSUInteger used;
        glide_pointer(aim(words, 1, &used));
    } else if ([verb isEqualToString:@"click"] && count >= 2) {
        NSUInteger used;
        CGPoint at = aim(words, 1, &used);
        int clicks = 1;
        BOOL right = NO, control = NO;
        for (NSUInteger i = 1 + used; i < count; i++) {
            if ([words[i] hasPrefix:@"x"]) {
                clicks = [words[i] substringFromIndex:1].intValue;
            } else if ([words[i] isEqualToString:@"right"]) {
                right = YES;
            } else if ([words[i] isEqualToString:@"ctrl"]) {
                control = YES;
            } else {
                fail(@"'%@': nothing called '%@' can be said of a click", line, words[i]);
            }
        }
        require_ours(at, line);
        glide_pointer(at);
        if (control) {
            post_key(59, YES, kCGEventFlagMaskControl, NO);
            nap(0.05);
        }
        CGEventFlags flags = control ? kCGEventFlagMaskControl : 0;
        for (int i = 1; i <= clicks; i++) {
            mouse(right ? kCGEventRightMouseDown : kCGEventLeftMouseDown, at,
                  right ? kCGMouseButtonRight : kCGMouseButtonLeft, i, flags);
            nap(0.05);
            mouse(right ? kCGEventRightMouseUp : kCGEventLeftMouseUp, at,
                  right ? kCGMouseButtonRight : kCGMouseButtonLeft, i, flags);
            nap(0.09);
        }
        if (control) {
            post_key(59, NO, 0, NO);
        }
        nap(0.15);
    } else if ([verb isEqualToString:@"down"]) {
        CGPoint at = pointer();
        if (count >= 2) {
            NSUInteger used;
            at = aim(words, 1, &used);
        }
        require_ours(at, line);
        glide_pointer(at);
        mouse(kCGEventLeftMouseDown, at, kCGMouseButtonLeft, 1, 0);
        gMouseDown = YES;
        nap(0.05);
    } else if ([verb isEqualToString:@"drag"] && count >= 2) {
        if (!gMouseDown) {
            fail(@"'%@' with no button down", line);
        }
        NSUInteger used;
        glide_pointer(aim(words, 1, &used));
    } else if ([verb isEqualToString:@"up"]) {
        mouse(kCGEventLeftMouseUp, pointer(), kCGMouseButtonLeft, 1, 0);
        gMouseDown = NO;
        nap(0.15);
    } else if ([verb isEqualToString:@"key"] && count == 2) {
        require_active(line);
        combo c = parse_combo(words[1]);
        modifiers(c, YES);
        post_key(c.code, YES, c.flags, NO);
        nap(0.04);
        post_key(c.code, NO, c.flags, NO);
        modifiers(c, NO);
        nap(0.45);
    } else if ([verb isEqualToString:@"keydown"] && count == 2) {
        require_active(line);
        combo c = parse_combo(words[1]);
        modifiers(c, YES);
        post_key(c.code, YES, c.flags, NO);
    } else if ([verb isEqualToString:@"keyup"] && count == 2) {
        combo c = parse_combo(words[1]);
        post_key(c.code, NO, c.flags, NO);
        modifiers(c, NO);
        nap(0.2);
    } else if ([verb isEqualToString:@"hold"] && count == 3) {
        require_active(line);
        combo c = parse_combo(words[1]);
        double seconds = words[2].doubleValue, held = NSEvent.keyRepeatDelay;
        modifiers(c, YES);
        post_key(c.code, YES, c.flags, NO);
        nap(MIN(held, seconds));
        while (held < seconds) {
            post_key(c.code, YES, c.flags, YES);
            nap(NSEvent.keyRepeatInterval);
            held += NSEvent.keyRepeatInterval;
        }
        post_key(c.code, NO, c.flags, NO);
        modifiers(c, NO);
        nap(0.45);
    } else if ([verb isEqualToString:@"scroll"] && count == 3) {
        require_ours(pointer(), line);
        int total = words[1].intValue;
        int ticks = MAX(2, (int)(words[2].doubleValue / kTick));
        int each = total / ticks;
        if (each == 0) {
            each = total > 0 ? 1 : -1;
        }
        scroll_event(each > 0 ? 1 : -1, kPhaseBegan, 0);
        for (int i = 0; i < ticks; i++) {
            nap(kTick);
            scroll_event(each, kPhaseChanged, 0);
        }
        nap(kTick);
        scroll_event(0, kPhaseEnded, 0);
        nap(0.5);
    } else if ([verb isEqualToString:@"flick"] && count == 2) {
        require_ours(pointer(), line);
        flick(words[1].intValue);
    } else if ([verb isEqualToString:@"at"] && count >= 3) {
        [gDuring addObject:[words subarrayWithRange:NSMakeRange(1, count - 1)]];
    } else if ([verb isEqualToString:@"touch"]) {
        touch();
        nap(0.3);
    } else if ([verb isEqualToString:@"wheel"] && count == 2) {
        require_ours(pointer(), line);
        int notches = words[1].intValue;
        for (int i = 0; i < abs(notches); i++) {
            post(CGEventCreateScrollWheelEvent2(gSource, kCGScrollEventUnitLine, 1, notches > 0 ? 1 : -1, 0, 0));
            nap(0.08);
        }
    } else if ([verb isEqualToString:@"other"] && count == 2) {
        CGRect window = window_bounds();
        CGRect beside = CGRectMake(CGRectGetMaxX(window) + 30, window.origin.y + 260, 300, 200);
        if ([words[1] isEqualToString:@"show"] || [words[1] isEqualToString:@"uncover"]) {
            helper_frame(beside);
        } else if ([words[1] isEqualToString:@"cover"]) {
            helper_frame(CGRectInset(window, -12, -12));
        } else if ([words[1] isEqualToString:@"gone"] && gHelper > 0) {
            kill(gHelper, SIGTERM);
            waitpid(gHelper, NULL, 0);
            gHelper = 0;
            fclose(gHelperIn);
            nap(0.3);
        }
    } else if ([verb isEqualToString:@"minimize"]) {
        CGPoint at;
        if (!title_button(kAXMinimizeButtonAttribute, &at)) {
            fail(@"the window's minimize button was not found");
        }
        require_ours(at, line);
        glide_pointer(at);
        mouse(kCGEventLeftMouseDown, at, kCGMouseButtonLeft, 1, 0);
        nap(0.05);
        mouse(kCGEventLeftMouseUp, at, kCGMouseButtonLeft, 1, 0);
        nap(1.5);
    } else if ([verb isEqualToString:@"restore"]) {
        AXUIElementSetAttributeValue(gAXWindow, kAXMinimizedAttribute, kCFBooleanFalse);
        nap(1.5);
    } else if ([verb isEqualToString:@"hide"]) {
        [[NSRunningApplication runningApplicationWithProcessIdentifier:gTarget] hide];
        nap(1.0);
    } else if ([verb isEqualToString:@"unhide"]) {
        /* Shown and brought forward, as a click on its Dock icon shows it:
         * an app shown without being made active comes back behind the
         * windows of the one that is. */
        AXUIElementRef app = AXUIElementCreateApplication(gTarget);
        AXUIElementSetAttributeValue(app, kAXHiddenAttribute, kCFBooleanFalse);
        for (int tries = 0; tries < 10 && !target_active(); tries++) {
            nap(0.3);
            AXUIElementSetAttributeValue(app, kAXFrontmostAttribute, kCFBooleanTrue);
            if (gAXWindow) {
                AXUIElementPerformAction(gAXWindow, kAXRaiseAction);
            }
        }
        CFRelease(app);
        nap(0.7);
    } else if ([verb isEqualToString:@"resize"] && count == 4) {
        CGRect window = window_bounds();
        CGPoint from = CGPointMake(CGRectGetMaxX(window) - 2, CGRectGetMaxY(window) - 2);
        int ticks = MAX(2, (int)(words[3].doubleValue / kTick));
        require_ours(from, line);
        glide_pointer(from);
        mouse(kCGEventLeftMouseDown, from, kCGMouseButtonLeft, 1, 0);
        gMouseDown = YES;
        for (int i = 1; i <= ticks; i++) {
            nap(kTick);
            mouse(kCGEventLeftMouseDragged,
                  CGPointMake(from.x + words[1].doubleValue * i / ticks, from.y + words[2].doubleValue * i / ticks),
                  kCGMouseButtonLeft, 1, 0);
        }
        nap(0.1);
        mouse(kCGEventLeftMouseUp, pointer(), kCGMouseButtonLeft, 1, 0);
        gMouseDown = NO;
        nap(0.4);
    } else if ([verb isEqualToString:@"navigation"] && count == 2) {
        BOOL on = [words[1] isEqualToString:@"on"];
        NSTask *task = [NSTask launchedTaskWithExecutableURL:[NSURL fileURLWithPath:@"/usr/bin/defaults"]
                                                   arguments:@[ @"write", @"-g", @"AppleKeyboardUIMode", @"-int",
                                                                on ? @"2" : @"0" ]
                                                       error:NULL
                                          terminationHandler:nil];
        [task waitUntilExit];
        [[NSDistributedNotificationCenter defaultCenter] postNotificationName:@"com.apple.KeyboardUIModeDidChange"
                                                                       object:nil
                                                                     userInfo:nil
                                                           deliverImmediately:YES];
        nap(0.5);
    } else if ([verb isEqualToString:@"cmdtab"]) {
        post_key(55, YES, kCGEventFlagMaskCommand, NO);
        nap(0.05);
        post_key(48, YES, kCGEventFlagMaskCommand, NO);
        nap(0.04);
        post_key(48, NO, kCGEventFlagMaskCommand, NO);
        nap(0.1);
        post_key(55, NO, 0, NO);
        nap(0.8);
    } else if ([verb isEqualToString:@"menu"] && count >= 2) {
        NSString *title = [[words subarrayWithRange:NSMakeRange(1, count - 1)] componentsJoinedByString:@" "];
        BOOL chosen = NO;
        for (int tries = 0; tries < 30 && !chosen; tries++) {
            chosen = choose_menu_item(title);
            if (!chosen) {
                nap(0.1);
            }
        }
        if (!chosen) {
            fail(@"the app's menu bar has no item called '%@'", title);
        }
        nap(0.5);
    } else {
        fail(@"no step reads '%@'", line);
    }
}

#pragma mark The script

@interface Section : NSObject
@property(nonatomic, copy) NSString *name;
@property(nonatomic, copy) NSString *title;
@property(nonatomic, copy) NSString *page;
@property(nonatomic, copy) NSArray<NSString *> *sides;
@property(nonatomic) BOOL otherWindow;
@property(nonatomic) BOOL keyboardNavigation;
@property(nonatomic) BOOL segmentsNone;
@property(nonatomic) BOOL looks;
@property(nonatomic) BOOL disabled;
@property(nonatomic, copy) NSString *env;
@property(nonatomic, strong) NSMutableArray<NSString *> *steps;
@end

@implementation Section
@end

static NSArray<NSString *> *split(NSString *line) {
    NSMutableArray *words = [NSMutableArray array];
    for (NSString *word in [line componentsSeparatedByCharactersInSet:NSCharacterSet.whitespaceCharacterSet]) {
        if (word.length) {
            [words addObject:word];
        }
    }
    return words;
}

static NSArray<Section *> *read_script(NSString *path) {
    NSString *text = [NSString stringWithContentsOfFile:path encoding:NSUTF8StringEncoding error:NULL];
    if (!text) {
        fprintf(stderr, "tugslim-drive: cannot read the script at %s\n", path.UTF8String);
        exit(2);
    }
    NSMutableArray<Section *> *sections = [NSMutableArray array];
    Section *section = nil;
    for (NSString *raw in [text componentsSeparatedByString:@"\n"]) {
        NSString *line = [raw stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceCharacterSet];
        if (!line.length || [line hasPrefix:@"#"]) {
            continue;
        }
        if ([line hasPrefix:@"["] && [line hasSuffix:@"]"]) {
            section = [Section new];
            section.name = [line substringWithRange:NSMakeRange(1, line.length - 2)];
            section.title = @"";
            section.page = @"live";
            section.sides = @[ @"native", @"slak" ];
            section.steps = [NSMutableArray array];
            [sections addObject:section];
        } else if (!section) {
            continue;
        } else if ([line hasPrefix:@"title "]) {
            section.title = [line substringFromIndex:6];
        } else if ([line hasPrefix:@"page "]) {
            section.page = [line substringFromIndex:5];
        } else if ([line hasPrefix:@"sides "]) {
            section.sides = split([line substringFromIndex:6]);
        } else if ([line isEqualToString:@"other-window"]) {
            section.otherWindow = YES;
        } else if ([line isEqualToString:@"keyboard-navigation"]) {
            section.keyboardNavigation = YES;
        } else if ([line isEqualToString:@"segments-none"]) {
            section.segmentsNone = YES;
        } else if ([line isEqualToString:@"looks"]) {
            section.looks = YES;
        } else if ([line isEqualToString:@"disabled"]) {
            section.disabled = YES;
        } else if ([line hasPrefix:@"env "]) {
            section.env = [line substringFromIndex:4];
        } else {
            [section.steps addObject:line];
        }
    }
    return sections;
}

/* Whether `section` is one of reading `name`'s: `R9` has `R9` and `R9-kbd`. */
static BOOL belongs(Section *section, NSString *name) {
    return [section.name isEqualToString:name] || [section.name hasPrefix:[name stringByAppendingString:@"-"]];
}

#pragma mark One window

static BOOL target_alive(void) {
    return gTarget > 0 && kill(gTarget, 0) == 0;
}

/* Drives the window `pid` has open, as `section` says for `side`, and closes
 * it. */
static void run_side(Section *section, NSString *side, pid_t pid, NSString *parts, NSString *steps) {
    gNative = ![side isEqualToString:@"slak"];
    gTarget = pid;
    gHome = pointer();
    gStart = CFAbsoluteTimeGetCurrent();
    gSteps = fopen(steps.UTF8String, "w");

    /* The window is up when its parts are written. */
    NSString *lines = nil;
    for (int tries = 0; tries < 80 && !lines && target_alive(); tries++) {
        nap(0.1);
        lines = [NSString stringWithContentsOfFile:parts encoding:NSUTF8StringEncoding error:NULL];
    }
    if (!lines) {
        fail(@"no parts file was written: the window did not open");
    }
    gParts = [NSMutableDictionary dictionary];
    for (NSString *line in [lines componentsSeparatedByString:@"\n"]) {
        NSArray<NSString *> *words = split(line);
        if (words.count == 5) {
            gParts[words[0]] = [NSValue valueWithRect:NSMakeRect(words[1].doubleValue, words[2].doubleValue,
                                                                 words[3].doubleValue, words[4].doubleValue)];
        }
    }
    /* The window under study is the app's largest. */
    CGRect bounds = CGRectZero;
    for (NSDictionary *window in windows_of(gTarget)) {
        CGRect candidate = bounds_of(window);
        if (candidate.size.width * candidate.size.height > bounds.size.width * bounds.size.height) {
            bounds = candidate;
            gWindow = [window[(id)kCGWindowNumber] unsignedIntValue];
        }
    }
    if (CGRectIsEmpty(bounds)) {
        fail(@"the app has no window on screen");
    }
    for (int tries = 0; tries < 60 && !target_active(); tries++) {
        nap(0.05);
    }
    /* Started from a shell nobody is typing in — a lab guest's, run by its
     * agent — the app asks to be made active and nothing yields to it. Bring
     * it forward as the unhide step does, which is what a click on its Dock
     * icon would do. Where it became active by itself this does nothing. */
    if (!target_active()) {
        AXUIElementRef app = AXUIElementCreateApplication(gTarget);
        for (int tries = 0; tries < 10 && !target_active(); tries++) {
            AXUIElementSetAttributeValue(app, kAXFrontmostAttribute, kCFBooleanTrue);
            nap(0.3);
        }
        CFRelease(app);
    }
    if (!target_active()) {
        fail(@"the window opened but its app did not become the active one; nothing was sent");
    }
    /* An app's windows are not always in its accessibility tree the moment
     * they are on screen. */
    for (int tries = 0; tries < 20 && !gAXWindow; tries++) {
        find_ax_window();
        nap(0.1);
    }
    if (!gAXWindow) {
        fail(@"the window was not found through accessibility, so it could not be closed or minimized");
    }
    nap(0.3);

    gDuring = [NSMutableArray array];
    for (NSString *line in section.steps) {
        NSString *rest = line;
        if ([line hasPrefix:@"native:"]) {
            if (!gNative) {
                continue;
            }
            rest = [line substringFromIndex:7];
        } else if ([line hasPrefix:@"slak:"]) {
            if (gNative) {
                continue;
            }
            rest = [line substringFromIndex:5];
        }
        step(split(rest));
    }
    nap(0.3);

    /* Closed by its close button, as a hand closes it, so the log ends with
     * the window's own departure. */
    CGPoint close;
    if (!CGRectIsEmpty(window_bounds()) && title_button(kAXCloseButtonAttribute, &close)) {
        require_ours(close, @"close");
        glide_pointer(close);
        mouse(kCGEventLeftMouseDown, close, kCGMouseButtonLeft, 1, 0);
        nap(0.05);
        mouse(kCGEventLeftMouseUp, close, kCGMouseButtonLeft, 1, 0);
    }
    for (int tries = 0; tries < 30 && target_alive(); tries++) {
        nap(0.1);
    }
    if (gAXWindow) {
        CFRelease(gAXWindow);
        gAXWindow = NULL;
    }
    /* An app that outlived its window, as one with a second window does, is
     * ended here. */
    cleanup();
    mouse(kCGEventMouseMoved, gHome, kCGMouseButtonLeft, 0, 0);
}

static int usage(void) {
    fputs("usage: tugslim-drive --plan <Rn> --script <file>\n"
          "       tugslim-drive --run <section> --side native|legacy|slak --pid <pid>\n"
          "                     --parts <file> --steps <file> --script <file>\n",
          stderr);
    return 2;
}

int main(int argc, const char **argv) {
    if (argc > 1 && strcmp(argv[1], "--helper") == 0) {
        return run_helper(argc, argv);
    }
    @autoreleasepool {
        NSMutableDictionary<NSString *, NSString *> *options = [NSMutableDictionary dictionary];
        for (int i = 1; i + 1 < argc; i += 2) {
            options[@(argv[i])] = @(argv[i + 1]);
        }
        NSString *script = options[@"--script"];
        if (!script || argc % 2 == 0) {
            return usage();
        }
        NSArray<Section *> *sections = read_script(script);
        if (options[@"--plan"]) {
            BOOL any = NO;
            for (Section *section in sections) {
                if (!belongs(section, options[@"--plan"])) {
                    continue;
                }
                any = YES;
                for (NSString *side in section.sides) {
                    printf("%s\t%s\t%s\t%d\t%d\t%d\t%d\t%d\t%s\t%s\n", section.name.UTF8String, side.UTF8String,
                           section.page.UTF8String, section.otherWindow, section.keyboardNavigation,
                           section.segmentsNone, section.looks, section.disabled,
                           section.env.length ? section.env.UTF8String : "-", section.title.UTF8String);
                }
            }
            if (!any) {
                fprintf(stderr, "tugslim-drive: the script has no reading called %s\n",
                        options[@"--plan"].UTF8String);
                return 2;
            }
            return 0;
        }
        Section *section = nil;
        for (Section *candidate in sections) {
            if ([candidate.name isEqualToString:options[@"--run"]]) {
                section = candidate;
            }
        }
        NSString *side = options[@"--side"];
        pid_t pid = options[@"--pid"].intValue;
        if (!section || !side || pid <= 0 || !options[@"--parts"] || !options[@"--steps"]) {
            return usage();
        }
        if (!CGPreflightPostEventAccess()) {
            fputs("tugslim-drive: this program may not post input. Allow the app it was started from under\n"
                  "  System Settings > Privacy & Security > Accessibility, and run it again.\n",
                  stderr);
            return 1;
        }
        gSource = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
        signal(SIGINT, on_signal);
        signal(SIGTERM, on_signal);
        run_side(section, side, pid, options[@"--parts"], options[@"--steps"]);
    }
    return 0;
}

