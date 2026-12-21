/*
 * test_slak_reference.m — the reference window's own pass, checked.
 *
 * `tugslim-reference --script` drives its window with keys and presses made
 * in the process, off every screen in an app that is never active, and
 * writes what happened. These cases run it once and read the log, so the
 * instrument cannot stop writing a kind of line, or stop reading a native
 * list's keys, without a red here.
 *
 * What is asserted is only what such a pass can show. The keys are the ones
 * a native list answered in that pass before: which row is selected and
 * where the clip view rests after each. Nothing is asserted about presses,
 * which a table ignores when they are made in the process; about a key
 * window, an active app, occlusion or drawing, which an off-screen window
 * in an inactive app never has; or about how far a page scrolls, which
 * follows the window's size.
 */
#import <Foundation/Foundation.h>

#include <mach-o/dyld.h>
#include <stdlib.h>
#include <unistd.h>

#include "slim_test.h"

/* The pass's log, made on first use and kept for the cases after it. nil
 * when the tool could not be run. */
static NSArray<NSString *> *script_lines(void) {
    static NSArray<NSString *> *lines;
    static BOOL ran;
    if (ran) {
        return lines;
    }
    ran = YES;
    char self[4096];
    uint32_t size = sizeof(self);
    if (_NSGetExecutablePath(self, &size) != 0) {
        return nil;
    }
    NSString *tool = [[[@(self) stringByResolvingSymlinksInPath] stringByDeletingLastPathComponent]
        stringByAppendingPathComponent:@"tugslim-reference"];
    NSString *log = [NSTemporaryDirectory()
        stringByAppendingPathComponent:[NSString stringWithFormat:@"slak-reference-test-%d.log", getpid()]];
    [NSFileManager.defaultManager removeItemAtPath:log error:NULL];
    NSTask *task = [[NSTask alloc] init];
    task.executableURL = [NSURL fileURLWithPath:tool];
    task.arguments = @[ @"--script", @"--log", log ];
    task.standardOutput = NSFileHandle.fileHandleWithNullDevice;
    task.standardError = NSFileHandle.fileHandleWithNullDevice;
    if (![task launchAndReturnError:NULL]) {
        return nil;
    }
    [task waitUntilExit];
    NSString *text = [NSString stringWithContentsOfFile:log encoding:NSUTF8StringEncoding error:NULL];
    [NSFileManager.defaultManager removeItemAtPath:log error:NULL];
    if (task.terminationStatus != 0 || text.length == 0) {
        return nil;
    }
    lines = [text componentsSeparatedByString:@"\n"];
    return lines;
}

/* A line's kind, its second word; nil for an empty line. */
static NSString *kind_of(NSString *line) {
    NSArray<NSString *> *words = [[line stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceCharacterSet]
        componentsSeparatedByCharactersInSet:NSCharacterSet.whitespaceCharacterSet];
    return words.count >= 2 ? words[1] : nil;
}

/* One key of the pass: the lines it caused, and the `state script` lines
 * before and after it. */
typedef struct {
    NSArray<NSString *> *caused;
    NSString *before;
    NSString *after;
} key_step;

static BOOL find_key(NSString *label, key_step *step) {
    NSArray<NSString *> *lines = script_lines();
    NSString *open = [NSString stringWithFormat:@" call script key '%@' ", label];
    NSString *before = nil;
    for (NSUInteger i = 0; i < lines.count; i++) {
        if ([lines[i] containsString:@" state script "]) {
            before = lines[i];
        }
        if (![lines[i] containsString:open]) {
            continue;
        }
        for (NSUInteger j = i + 1; j < lines.count; j++) {
            if ([lines[j] containsString:@" state script "]) {
                step->caused = [lines subarrayWithRange:NSMakeRange(i + 1, j - i - 1)];
                step->before = before;
                step->after = lines[j];
                return YES;
            }
        }
        return NO;
    }
    return NO;
}

/* The value of `key=` in a state line, up to the next space. */
static NSString *field(NSString *line, NSString *key) {
    NSRange at = [line rangeOfString:[NSString stringWithFormat:@" %@=", key]];
    if (at.location == NSNotFound) {
        return nil;
    }
    NSString *rest = [line substringFromIndex:NSMaxRange(at)];
    NSRange end = [rest rangeOfString:@" "];
    return end.location == NSNotFound ? rest : [rest substringToIndex:end.location];
}

static BOOL caused(const key_step *step, NSString *needle) {
    for (NSString *line in step->caused) {
        if ([line containsString:needle]) {
            return YES;
        }
    }
    return NO;
}

/* Whether the key left the selection and the clip view where they were. */
static BOOL unmoved(const key_step *step) {
    return [field(step->before, @"selection") isEqualToString:field(step->after, @"selection")] &&
           [field(step->before, @"clipY") isEqualToString:field(step->after, @"clipY")];
}

/* Whether a key binding the first responder passes up is named in the log.
 * From macOS 27 the window sends it on through NSApp's sendAction:to:from:,
 * which the reference writes as an action line. macOS 26 performs it inside
 * NSWindow's keyDown: through no public method, so the same key leaves no
 * selector to read, though what it does to the list is the same. */
static BOOL window_names_commands(void) {
    if (@available(macOS 27, *)) {
        return YES;
    }
    return NO;
}

static BOOL selection_is(const key_step *step, NSString *rows) {
    return [field(step->after, @"selection") isEqualToString:rows];
}

static void script_writes_every_kind(void) {
    NSArray<NSString *> *lines = script_lines();
    SLIM_CHECK_MSG(lines != nil, "tugslim-reference --script ran and wrote a log");
    if (!lines) {
        return;
    }
    NSSet<NSString *> *known = [NSSet setWithObjects:@"event", @"call", @"delegate", @"note", @"action", @"state", @"look", nil];
    NSMutableSet<NSString *> *seen = [NSMutableSet set];
    BOOL every_line_known = YES;
    for (NSString *line in lines) {
        NSString *kind = kind_of(line);
        if (!kind) {
            continue;
        }
        if (![known containsObject:kind]) {
            every_line_known = NO;
        }
        [seen addObject:kind];
    }
    SLIM_CHECK_MSG(every_line_known, "every line is one of the seven kinds");
    SLIM_CHECK_MSG([seen containsObject:@"event"], "an event line appears");
    SLIM_CHECK_MSG([seen containsObject:@"call"], "a call line appears");
    SLIM_CHECK_MSG([seen containsObject:@"delegate"], "a delegate line appears");
    SLIM_CHECK_MSG([seen containsObject:@"note"], "a note line appears");
    SLIM_CHECK_MSG([seen containsObject:@"action"], "an action line appears");
    SLIM_CHECK_MSG([seen containsObject:@"state"], "a state line appears");
}

/* The arrows: the selection is the cursor, it does not wrap, the
 * Option arrows jump to an end, and Command and Shift move a row as the
 * bare arrows do. With nothing selected, Up selects the
 * last row and Down the first; at either end the arrow asks nothing. */
static void script_arrows_move_the_selection(void) {
    key_step step;
    if (!script_lines()) {
        SLIM_CHECK_MSG(NO, "tugslim-reference --script ran and wrote a log");
        return;
    }
    SLIM_CHECK_MSG(find_key(@"Down, no selection", &step) && selection_is(&step, @"0"),
                   "Down with nothing selected selects row 0");
    SLIM_CHECK_MSG(find_key(@"Down", &step) && selection_is(&step, @"1"), "Down moves the selection one row down");
    SLIM_CHECK_MSG(caused(&step, @"tableView:shouldSelectRow: row=1"), "the table asks its delegate for the row");
    SLIM_CHECK_MSG(find_key(@"Up", &step) && selection_is(&step, @"0"), "Up moves the selection one row up");
    SLIM_CHECK_MSG(find_key(@"Up at the first row", &step) && unmoved(&step), "Up at the first row does nothing");
    SLIM_CHECK_MSG(find_key(@"Option-Down", &step) && selection_is(&step, @"599"), "Option-Down selects the last row");
    SLIM_CHECK_MSG(field(step.after, @"clipY").doubleValue > 0, "and scrolls to it");
    SLIM_CHECK_MSG(find_key(@"Down at the last row", &step) && unmoved(&step), "Down at the last row does nothing");
    SLIM_CHECK_MSG(!caused(&step, @" delegate "), "and asks the delegate nothing");
    SLIM_CHECK_MSG(find_key(@"Option-Up", &step) && selection_is(&step, @"0"), "Option-Up selects the first row");
    SLIM_CHECK_MSG(find_key(@"Up, no selection", &step) && selection_is(&step, @"599"),
                   "Up with nothing selected selects the last row");
    SLIM_CHECK_MSG(caused(&step, @"tableView:shouldSelectRow: row=599"), "asking the delegate for it");
    SLIM_CHECK_MSG(find_key(@"Option-Down, no selection", &step) && selection_is(&step, @"599"),
                   "Option-Down with nothing selected selects the last row");
    SLIM_CHECK_MSG(find_key(@"Option-Up, no selection", &step) && selection_is(&step, @"0"),
                   "Option-Up with nothing selected selects the first row");
    SLIM_CHECK_MSG(find_key(@"Command-Down", &step) && selection_is(&step, @"1"),
                   "Command-Down moves the selection one row down, as Down does");
    SLIM_CHECK_MSG(caused(&step, @"tableViewSelectionIsChanging:"), "telling is-changing as an arrow does");
    SLIM_CHECK_MSG(find_key(@"Shift-Down", &step) && selection_is(&step, @"2"),
                   "Shift-Down in a single-selection table moves it one row down");
    SLIM_CHECK_MSG(find_key(@"Command-Up", &step) && selection_is(&step, @"1"), "Command-Up moves it one row up");
    SLIM_CHECK_MSG(find_key(@"Shift-Up", &step) && selection_is(&step, @"0"), "Shift-Up moves it one row up");
    SLIM_CHECK_MSG(find_key(@"Control-Down", &step) && selection_is(&step, @"1"), "Control-Down moves it one row down");
    SLIM_CHECK_MSG(find_key(@"Option-Shift-Down", &step) && selection_is(&step, @"599"),
                   "Option with anything else on Down selects the last row");
    SLIM_CHECK_MSG(find_key(@"Command-Option-Up", &step) && selection_is(&step, @"0"),
                   "and on Up the first: the table reads Option, not the binding");
    SLIM_CHECK_MSG(find_key(@"Shift-End", &step) && selection_is(&step, @"0") &&
                       field(step.after, @"clipY").doubleValue > 0,
                   "Shift-End scrolls to the bottom and leaves the selection, as End does");
    SLIM_CHECK_MSG(find_key(@"Command-Home", &step) && selection_is(&step, @"0") &&
                       field(step.after, @"clipY").doubleValue == 0,
                   "Command-Home scrolls to the top, as Home does");
    SLIM_CHECK_MSG(find_key(@"Left", &step) && unmoved(&step), "Left does nothing");
    if (window_names_commands()) {
        SLIM_CHECK_MSG(caused(&step, @"selector=moveLeft:"), "Left is passed on as moveLeft: and unanswered");
    }
    SLIM_CHECK_MSG(find_key(@"Right", &step) && unmoved(&step), "Right does nothing");
    if (window_names_commands()) {
        SLIM_CHECK_MSG(caused(&step, @"selector=moveRight:"), "Right is passed on as moveRight: and unanswered");
    }
}

/* Home, End and the page keys scroll and leave the selection alone. */
static void script_scroll_keys_leave_the_selection(void) {
    key_step step;
    if (!script_lines()) {
        SLIM_CHECK_MSG(NO, "tugslim-reference --script ran and wrote a log");
        return;
    }
    SLIM_CHECK_MSG(find_key(@"Page Down", &step) && selection_is(&step, @"0"), "Page Down leaves the selection");
    double page = field(step.after, @"clipY").doubleValue;
    SLIM_CHECK_MSG(page > 0, "Page Down scrolls");
    if (window_names_commands()) {
        SLIM_CHECK_MSG(caused(&step, @"selector=pageDown:"), "it is the scroll view's pageDown:, not the table's");
    }
    SLIM_CHECK_MSG(find_key(@"Page Up", &step) && selection_is(&step, @"0"), "Page Up leaves the selection");
    SLIM_CHECK_MSG(field(step.after, @"clipY").doubleValue == 0, "Page Up scrolls back to the top");
    SLIM_CHECK_MSG(find_key(@"End", &step) && selection_is(&step, @"0"), "End leaves the selection");
    SLIM_CHECK_MSG(field(step.after, @"clipY").doubleValue > page, "End scrolls to the bottom");
    SLIM_CHECK_MSG(find_key(@"Home", &step) && selection_is(&step, @"0"), "Home leaves the selection");
    SLIM_CHECK_MSG(field(step.after, @"clipY").doubleValue == 0, "Home scrolls to the top");
}

/* A letter selects by typing, a space joins the search, and Return and
 * Escape change nothing. Row 10 is the first whose string begins with k. */
static void script_typing_selects_by_string(void) {
    key_step step;
    if (!script_lines()) {
        SLIM_CHECK_MSG(NO, "tugslim-reference --script ran and wrote a log");
        return;
    }
    SLIM_CHECK_MSG(find_key(@"letter k", &step) && selection_is(&step, @"10"),
                   "a letter selects the first row beginning with it");
    SLIM_CHECK_MSG(caused(&step, @"tableView:shouldTypeSelectForEvent:withCurrentSearchString: search=''"),
                   "after asking the delegate, with an empty search string");
    SLIM_CHECK_MSG(find_key(@"Space", &step) && unmoved(&step), "Space during type-select moves nothing");
    SLIM_CHECK_MSG(caused(&step, @"tableView:shouldTypeSelectForEvent:withCurrentSearchString: search='k'"),
                   "and is offered to the search that holds the letter");
    SLIM_CHECK_MSG(find_key(@"Return", &step) && unmoved(&step), "Return does nothing");
    SLIM_CHECK_MSG(caused(&step, @" call window keyDown: enter") && !caused(&step, @" action "),
                   "it is passed to the window, which sends nothing");
    SLIM_CHECK_MSG(find_key(@"Escape", &step) && unmoved(&step), "Escape changes nothing");
    SLIM_CHECK_MSG(!caused(&step, @" call window keyDown: enter"), "and is taken by the table");
}

const slim_test_case slak_reference_tests[] = {
    {"slak reference: the script pass writes every kind of line", script_writes_every_kind},
    {"slak reference: arrows move a native list's selection", script_arrows_move_the_selection},
    {"slak reference: Home, End and the page keys scroll and leave the selection",
     script_scroll_keys_leave_the_selection},
    {"slak reference: typing selects by string; Return and Escape change nothing",
     script_typing_selects_by_string},
    {0},
};
