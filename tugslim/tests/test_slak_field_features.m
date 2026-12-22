/*
 * test_slak_field_features.m — what the system adds to a text field: its text
 * features, each off until a field asks for it, and the context menu, which
 * is slak's own.
 *
 * The window is off screen and never key, so a key or a right click meant for
 * the editor is given to it here, and the menu's loop is given its events by
 * `slak_test_menu`. What a held letter and a field's menu do natively is in
 * `tugslim/READING.md` (R41-hold, R41-menu).
 */
#import <AppKit/AppKit.h>

#import "SlakContainer.h"
#import "SlakMenu.h"
#import "SlakSurface.h"
#import "SlimFonts.h"
#import "slak_test_press.h"

#include "slim_test.h"

/* A view with a context menu of its own, which counts the times it is asked
 * for it and shows nothing. */
@interface TestMenuHost : NSView
@property(nonatomic) int asked;
@end

@implementation TestMenuHost
- (NSMenu *)menuForEvent:(NSEvent *)event {
    (void)event;
    _asked += 1;
    return nil;
}
@end

/* The fields `plain`, `rich` and `locked` (read-only), down a view inside a
 * `TestMenuHost`. */
@interface TestFeatures : NSObject {
  @public
    slim_measurer measurer;
    slim_ui ui;
}
@property(nonatomic) NSWindow *window;
@property(nonatomic) TestMenuHost *host;
@property(nonatomic) SlakView *view;
@property(nonatomic) SlakContainer *container;
@property(nonatomic) SlakSurface *surface;
@property(nonatomic) SlakPart *plain, *rich, *locked;
@property(nonatomic, readonly) SlakFieldEditor *editor;
@end

@implementation TestFeatures

- (instancetype)init {
    if ((self = [super init])) {
        [NSApplication sharedApplication];
        static dispatch_once_t once;
        dispatch_once(&once, ^{
          NSURL *fonts = SlimDeckFontDirectory();
          if (fonts) {
              SlimRegisterFontsInDirectory(fonts);
          }
        });
        measurer = SlimCoreTextMeasurer();
        slim_ui_init(&ui, slim_theme_named("ironclad"), &measurer);
        _view = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, 300, 200)];
        _view.windowVisibleOverride = @YES;
        _view.windowKeyOverride = @YES;
        _view.appActiveOverride = @YES;
        _container = [[SlakContainer alloc] initWithSlakView:_view];
        _surface = [[SlakSurface alloc] initWithView:_view root:slim_id_child(slim_id_root(), "features")];
        slim_text_field look = {.size = SLIM_SIZE_MD};
        _plain = [_surface addFieldWithId:1 at:(slim_point){10, 10} width:200 ui:&ui look:look];
        _plain.stringValue = @"alpha beta";
        _rich = [_surface addFieldWithId:2 at:(slim_point){10, 50} width:200 ui:&ui look:look];
        _rich.stringValue = @"gamma";
        look.read_only = true;
        _locked = [_surface addFieldWithId:3 at:(slim_point){10, 90} width:200 ui:&ui look:look];
        _locked.stringValue = @"locked";
        [_surface refresh];
        _window = [[NSWindow alloc] initWithContentRect:NSMakeRect(-4000, -4000, 300, 200)
                                              styleMask:NSWindowStyleMaskTitled
                                                backing:NSBackingStoreBuffered
                                                  defer:NO];
        _window.releasedWhenClosed = NO;
        _host = [[TestMenuHost alloc] initWithFrame:NSMakeRect(0, 0, 300, 200)];
        _container.frame = _host.bounds;
        [_host addSubview:_container];
        [_window.contentView addSubview:_host];
        [_window orderBack:nil];
    }
    return self;
}

- (SlakFieldEditor *)editor {
    return _container.editor;
}

/* A press of `type` at `point` in the view. */
- (NSEvent *)event:(NSEventType)type at:(NSPoint)point flags:(NSEventModifierFlags)flags {
    return [NSEvent mouseEventWithType:type
                              location:[_view convertPoint:point toView:nil]
                         modifierFlags:flags
                             timestamp:NSProcessInfo.processInfo.systemUptime
                          windowNumber:_window.windowNumber
                               context:nil
                           eventNumber:0
                            clickCount:1
                              pressure:1];
}

/* A right press given to the view under it, which is returned. */
- (NSView *)rightClick:(NSPoint)point {
    NSEvent *event = [self event:NSEventTypeRightMouseDown at:point flags:0];
    NSView *hit = [self viewAt:point];
    [hit rightMouseDown:event];
    return hit;
}

- (NSView *)viewAt:(NSPoint)point {
    return [_window.contentView.superview hitTest:[_view convertPoint:point toView:nil]];
}

- (NSPoint)middleOf:(SlakPart *)field {
    return NSMakePoint(field.box.x + 30, field.box.y + field.box.h / 2);
}

- (void)key:(NSString *)characters code:(unsigned short)code repeat:(BOOL)repeat {
    [self.editor keyDown:[NSEvent keyEventWithType:NSEventTypeKeyDown
                                                     location:NSZeroPoint
                                                modifierFlags:0
                                                    timestamp:NSProcessInfo.processInfo.systemUptime
                                                 windowNumber:_window.windowNumber
                                                      context:nil
                                                   characters:characters
                                  charactersIgnoringModifiers:characters
                                                    isARepeat:repeat
                                                      keyCode:code]];
    [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.001]];
}

/* A menu item's action, which climbs from the first responder. */
- (BOOL)send:(SEL)action {
    return [_window.firstResponder tryToPerform:action with:nil];
}

@end

/* Each feature as a field names it and as the editor is read: the editor's
 * key, and what it reads off and on. */
static const struct {
    const char *field, *editor;
    NSInteger off, on;
} kFeatures[] = {
    {"continuousSpellCheckingEnabled", "continuousSpellCheckingEnabled", NO, YES},
    {"grammarCheckingEnabled", "grammarCheckingEnabled", NO, YES},
    {"automaticSpellingCorrectionEnabled", "automaticSpellingCorrectionEnabled", NO, YES},
    {"automaticQuoteSubstitutionEnabled", "automaticQuoteSubstitutionEnabled", NO, YES},
    {"automaticDashSubstitutionEnabled", "automaticDashSubstitutionEnabled", NO, YES},
    {"automaticTextReplacementEnabled", "automaticTextReplacementEnabled", NO, YES},
    {"automaticLinkDetectionEnabled", "automaticLinkDetectionEnabled", NO, YES},
    {"automaticDataDetectionEnabled", "automaticDataDetectionEnabled", NO, YES},
    {"smartInsertDeleteEnabled", "smartInsertDeleteEnabled", NO, YES},
    {"automaticTextCompletionEnabled", "automaticTextCompletionEnabled", NO, YES},
    {"inlinePredictionEnabled", "inlinePredictionType", NSTextInputTraitTypeNo, NSTextInputTraitTypeYes},
    {"mathExpressionCompletionEnabled", "mathExpressionCompletionType", NSTextInputTraitTypeNo,
     NSTextInputTraitTypeYes},
    {"writingToolsEnabled", "writingToolsBehavior", NSWritingToolsBehaviorNone, NSWritingToolsBehaviorComplete},
};
enum { FEATURES = sizeof kFeatures / sizeof kFeatures[0] };

/* Whether the editor reads feature `only` on and every other off; -1 for all
 * off, and FEATURES for all on. */
static BOOL reads(SlakFieldEditor *editor, int only) {
    BOOL right = editor != nil;
    for (int i = 0; i < FEATURES; i++) {
        NSInteger want = i == only || only == FEATURES ? kFeatures[i].on : kFeatures[i].off;
        NSInteger is = [[editor valueForKey:@(kFeatures[i].editor)] integerValue];
        if (is != want) {
            printf("# %s reads %ld, not %ld\n", kFeatures[i].editor, (long)is, (long)want);
            right = NO;
        }
    }
    return right;
}

static void every_feature_is_off(void) {
    TestFeatures *t = [TestFeatures new];
    for (int i = 0; i < FEATURES; i++) {
        SLIM_CHECK_MSG(![[t.plain valueForKey:@(kFeatures[i].field)] boolValue], "a field is added with each off");
    }
    SLIM_CHECK_MSG(!t.plain.accentPopupEnabled, "and the accent popup");
    [t.surface beginEditing:t.plain];
    SLIM_CHECK_MSG(reads(t.editor, -1), "the editor reads every one off");
    [t.window close];
}

static void each_feature_is_its_own(void) {
    TestFeatures *t = [TestFeatures new];
    for (int i = 0; i < FEATURES; i++) {
        NSString *name = @(kFeatures[i].field);
        [t.rich setValue:@YES forKey:name];
        [t.surface beginEditing:t.rich];
        SLIM_CHECK_MSG(reads(t.editor, i), "one asked for is on, and no other");
        [t.surface endEditing];
        [t.rich setValue:@NO forKey:name];
    }
    [t.window close];
}

static void features_stay_with_their_field(void) {
    TestFeatures *t = [TestFeatures new];
    for (int i = 0; i < FEATURES; i++) {
        [t.rich setValue:@YES forKey:@(kFeatures[i].field)];
    }
    [t.surface beginEditing:t.rich];
    SLIM_CHECK_MSG(reads(t.editor, FEATURES), "all of them asked for are on");
    SlakFieldEditor *editor = t.editor;
    [t.surface beginEditing:t.plain];
    SLIM_CHECK_MSG(t.editor == editor && reads(t.editor, -1), "the next field has the same editor with every one off");
    /* As the Edit menu's items turn them on. */
    [t.editor toggleContinuousSpellChecking:nil];
    t.editor.automaticDashSubstitutionEnabled = YES;
    [t.surface endEditing];
    [t.surface beginEditing:t.plain];
    SLIM_CHECK_MSG(reads(t.editor, -1), "what was turned on during an edit is off in the next");
    [t.window close];
}

static void a_held_letter_repeats(void) {
    TestFeatures *t = [TestFeatures new];
    [t.surface beginEditing:t.plain];
    [t key:@"e" code:14 repeat:NO];
    for (int i = 0; i < 3; i++) {
        [t key:@"e" code:14 repeat:YES];
    }
    SLIM_CHECK_MSG([t.plain.stringValue isEqualToString:@"eeee"], "a held letter types itself again");
    [t key:@"\x7f" code:51 repeat:YES];
    SLIM_CHECK_MSG([t.plain.stringValue isEqualToString:@"eee"], "and a held Delete still deletes");
    [t.window close];
}

/* The menu's entries, down. */
enum { UNDO, REDO, LINE_1, CUT, COPY, PASTE, LINE_2, SELECT_ALL, ENTRIES };

/* A key while a menu is open: `⎋`, or a chord with ⌘. With Shift the menu
 * reads the key itself, by its code, and the one chord with it here is ⇧⌘Z. */
static NSEvent *menu_key(NSString *characters, NSEventModifierFlags flags) {
    return [NSEvent keyEventWithType:NSEventTypeKeyDown
                            location:NSZeroPoint
                       modifierFlags:flags
                           timestamp:NSProcessInfo.processInfo.systemUptime + 3
                        windowNumber:0
                             context:nil
                          characters:characters
         charactersIgnoringModifiers:characters
                           isARepeat:NO
                             keyCode:flags & NSEventModifierFlagShift ? 6 : 0];
}

/* Runs `open`, which opens a menu, looks at it with `check`, and gives it
 * `key`. NO when none opened. */
static BOOL with_menu(TestFeatures *t, void (^open)(void), void (^check)(SlakMenuTracking *menu), NSEvent *key) {
    __block BOOL opened = NO;
    slak_test_menu(open, @[
        ^{
          opened = t.view.openMenu != nil;
          if (check) {
              check(t.view.openMenu);
          }
        },
        key
    ]);
    /* What was typed or cut is one step to undo, once the run loop turns. */
    [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.001]];
    return opened && !t.view.openMenu;
}

/* Right-clicks the middle of `field` and gives its menu `key`. */
static BOOL menu_on(TestFeatures *t, SlakPart *field, void (^check)(SlakMenuTracking *menu), NSEvent *key) {
    return with_menu(t, ^{
      [t rightClick:[t middleOf:field]];
    }, check, key);
}

/* Closes the window, and leaves no right press as the application's current
 * event: the last taken is of no kind. */
static void finish(TestFeatures *t) {
    [t.window close];
    [NSApp postEvent:[NSEvent otherEventWithType:NSEventTypeApplicationDefined
                                        location:NSZeroPoint
                                   modifierFlags:0
                                       timestamp:0
                                    windowNumber:0
                                         context:nil
                                         subtype:0
                                           data1:0
                                           data2:0]
             atStart:NO];
    const NSEventMask mask = NSEventMaskKeyDown | NSEventMaskLeftMouseDown | NSEventMaskRightMouseDown |
                             NSEventMaskApplicationDefined;
    while ([NSApp nextEventMatchingMask:mask untilDate:NSDate.distantPast inMode:NSDefaultRunLoopMode dequeue:YES]) {
    }
}

static void put_on_the_pasteboard(NSString *text) {
    [NSPasteboard.generalPasteboard clearContents];
    [NSPasteboard.generalPasteboard setString:text forType:NSPasteboardTypeString];
}

/* Whether exactly the commands in `enabled`, bits by entry, can be picked. */
static BOOL enables(SlakMenuTracking *menu, unsigned enabled) {
    BOOL right = menu.menu.menu->count == ENTRIES;
    for (int i = 0; right && i < ENTRIES; i++) {
        const slim_menu_item *item = &menu.menu.menu->items[i];
        if (item->kind != SLIM_MENU_SEPARATOR && item->disabled == !!(enabled & 1u << i)) {
            printf("# %s is %s\n", item->label, item->disabled ? "disabled" : "enabled");
            right = NO;
        }
    }
    return right;
}

static void a_right_click_opens_the_menu(void) {
    TestFeatures *t = [TestFeatures new];
    NSEvent *escape = menu_key(@"\x1B", 0);
    put_on_the_pasteboard(@"kept");
    SLIM_CHECK(menu_on(t, t.plain, ^(SlakMenuTracking *menu) {
      SLIM_CHECK_MSG(t.surface.editedField == t.plain && t.window.firstResponder == t.editor &&
                         NSEqualRanges(t.editor.selectedRange, NSMakeRange(0, 10)),
                     "R41-menu: at rest an edit begins with everything selected, and then the menu opens");
      static const char *const labels[ENTRIES] = {"Undo", "Redo", NULL, "Cut", "Copy", "Paste", NULL, "Select All"};
      const slim_menu *entries = menu.menu.menu;
      SLIM_CHECK(entries->count == ENTRIES);
      for (int i = 0; i < entries->count && i < ENTRIES; i++) {
          const slim_menu_item *item = &entries->items[i];
          SLIM_CHECK(labels[i] ? item->label && !strcmp(item->label, labels[i]) : item->kind == SLIM_MENU_SEPARATOR);
      }
      SLIM_CHECK_MSG(enables(menu, 1u << CUT | 1u << COPY | 1u << PASTE | 1u << SELECT_ALL), "nothing to undo yet");
    }, escape));
    SLIM_CHECK_MSG(t.surface.editedField == t.plain && NSEqualRanges(t.editor.selectedRange, NSMakeRange(0, 10)) &&
                       [t.plain.stringValue isEqualToString:@"alpha beta"],
                   "Escape leaves the edit as it stands");

    /* While edited: outside the selection the word under the click is taken,
     * and inside it the selection is kept. */
    [t.editor setSelectedRange:NSMakeRange(10, 0)];
    SLIM_CHECK([t viewAt:[t middleOf:t.plain]] == t.editor);
    SLIM_CHECK(menu_on(t, t.plain, ^(SlakMenuTracking *menu) {
      (void)menu;
      SLIM_CHECK_MSG(NSEqualRanges(t.editor.selectedRange, NSMakeRange(0, 5)), "the word under the click");
    }, escape));
    [t.editor setSelectedRange:NSMakeRange(0, 8)];
    SLIM_CHECK(menu_on(t, t.plain, nil, escape));
    SLIM_CHECK_MSG(NSEqualRanges(t.editor.selectedRange, NSMakeRange(0, 8)), "a click in the selection keeps it");

    /* A read-only field gives its text and takes none. */
    SLIM_CHECK(menu_on(t, t.locked, ^(SlakMenuTracking *menu) {
      SLIM_CHECK_MSG(t.surface.editedField == t.locked && NSEqualRanges(t.editor.selectedRange, NSMakeRange(0, 6)),
                     "read-only, its text is selected as on any other");
      SLIM_CHECK(enables(menu, 1u << COPY | 1u << SELECT_ALL));
    }, escape));

    for (int i = 0; i < 2; i++) {
        NSEvent *event = [t event:i ? NSEventTypeLeftMouseDown : NSEventTypeRightMouseDown
                               at:[t middleOf:t.locked]
                            flags:i ? NSEventModifierFlagControl : 0];
        SLIM_CHECK_MSG(![t.editor menuForEvent:event], "AppKit's own menu is refused, by either click");
    }
    SLIM_CHECK_MSG(t.host.asked == 0, "and none of them reaches the menu of the view around");
    [t rightClick:NSMakePoint(280, 180)];
    SLIM_CHECK_MSG(t.host.asked == 1, "which a right click beside the fields still does");
    finish(t);
}

static void a_control_click_opens_the_menu(void) {
    TestFeatures *t = [TestFeatures new];
    NSEvent *down = [t event:NSEventTypeLeftMouseDown at:[t middleOf:t.plain] flags:NSEventModifierFlagControl];
    NSEvent *escape = menu_key(@"\x1B", 0);
    SLIM_CHECK(with_menu(t, ^{
      [t.view mouseDown:down];
    }, ^(SlakMenuTracking *menu) {
      (void)menu;
      SLIM_CHECK_MSG(t.surface.editedField == t.plain && NSEqualRanges(t.editor.selectedRange, NSMakeRange(0, 10)),
                     "at rest it begins the edit with everything selected, as a right click does");
    }, escape));
    [t.editor setSelectedRange:NSMakeRange(0, 8)];
    SLIM_CHECK(with_menu(t, ^{
      [t.editor mouseDown:down];
    }, nil, escape));
    SLIM_CHECK_MSG(NSEqualRanges(t.editor.selectedRange, NSMakeRange(0, 8)), "while edited it moves no caret");
    finish(t);
}

static void the_menu_acts_on_the_editor(void) {
    TestFeatures *t = [TestFeatures new];
    NSPasteboard *board = NSPasteboard.generalPasteboard;
    const NSEventModifierFlags command = NSEventModifierFlagCommand;
    [t.surface beginEditing:t.plain];
    [t.editor setSelectedRange:NSMakeRange(0, 5)];
    SLIM_CHECK(menu_on(t, t.plain, nil, menu_key(@"c", command)));
    SLIM_CHECK_MSG([[board stringForType:NSPasteboardTypeString] isEqualToString:@"alpha"] &&
                       [t.plain.stringValue isEqualToString:@"alpha beta"],
                   "copy");
    SLIM_CHECK(menu_on(t, t.plain, nil, menu_key(@"x", command)));
    SLIM_CHECK_MSG([t.plain.stringValue isEqualToString:@" beta"], "cut");
    [t.editor setSelectedRange:NSMakeRange(0, 5)];
    SLIM_CHECK(menu_on(t, t.plain, ^(SlakMenuTracking *menu) {
      SLIM_CHECK_MSG(enables(menu, 1u << UNDO | 1u << CUT | 1u << COPY | 1u << PASTE | 1u << SELECT_ALL),
                     "there is something to undo, and nothing to redo");
      SLIM_CHECK_MSG([@(menu.menu.menu->items[UNDO].label) isEqualToString:t.editor.undoManager.undoMenuItemTitle],
                     "which is named as the menu bar names it");
    }, menu_key(@"z", command)));
    SLIM_CHECK_MSG([t.plain.stringValue isEqualToString:@"alpha beta"], "undo");
    SLIM_CHECK(menu_on(t, t.plain, nil, menu_key(@"Z", command | NSEventModifierFlagShift)));
    SLIM_CHECK_MSG([t.plain.stringValue isEqualToString:@" beta"], "redo");
    put_on_the_pasteboard(@"new");
    [t.editor setSelectedRange:NSMakeRange(0, 5)];
    SLIM_CHECK(menu_on(t, t.plain, nil, menu_key(@"v", command)));
    SLIM_CHECK_MSG([t.plain.stringValue isEqualToString:@"new"], "paste");
    [t.editor setSelectedRange:NSMakeRange(3, 0)];
    SLIM_CHECK(menu_on(t, t.plain, nil, menu_key(@"a", command)));
    SLIM_CHECK_MSG(NSEqualRanges(t.editor.selectedRange, NSMakeRange(0, 3)) && t.surface.editedField == t.plain,
                   "select all, and the edit goes on");
    finish(t);
}

/* The edit goes from under its open menu: what is picked is done to nothing. */
static void an_edit_gone_is_not_acted_on(void) {
    TestFeatures *t = [TestFeatures new];
    NSEvent *cut = menu_key(@"x", NSEventModifierFlagCommand);
    SLIM_CHECK(menu_on(t, t.plain, ^(SlakMenuTracking *menu) {
      (void)menu;
      [t.surface endEditing];
    }, cut));
    SLIM_CHECK(!t.surface.editedField && [t.plain.stringValue isEqualToString:@"alpha beta"]);
    SLIM_CHECK(menu_on(t, t.plain, ^(SlakMenuTracking *menu) {
      (void)menu;
      [t.surface beginEditing:t.rich];
    }, cut));
    SLIM_CHECK_MSG([t.rich.stringValue isEqualToString:@"gamma"] && [t.plain.stringValue isEqualToString:@"alpha beta"],
                   "nor to the field edited next");
    finish(t);
}

static void the_keyboard_opens_the_menu(void) {
    TestFeatures *t = [TestFeatures new];
    [t.window setFrameOrigin:NSMakePoint(200, 500)];
    [t.surface beginEditing:t.plain];
    [t.editor setSelectedRange:NSMakeRange(6, 4)];
    SLIM_CHECK(with_menu(t, ^{
      [t.window.firstResponder tryToPerform:@selector(showContextMenuForSelection:) with:nil];
    }, ^(SlakMenuTracking *menu) {
      const NSRect text = [t.editor firstRectForCharacterRange:NSMakeRange(6, 4) actualRange:NULL];
      const NSRect panel = menu.panelFrame;
      SLIM_CHECK_MSG(NSMaxY(panel) <= NSMinY(text) + 2 && NSMaxY(panel) >= NSMinY(text) - 12, "below the selection");
      SLIM_CHECK_MSG(NSMinX(panel) <= NSMaxX(text) && NSMaxX(panel) >= NSMinX(text), "and by it");
      SLIM_CHECK(NSEqualRanges(t.editor.selectedRange, NSMakeRange(6, 4)));
    }, menu_key(@"\x1B", 0)));
    SLIM_CHECK(t.window.firstResponder == t.editor);
    finish(t);
}

static void edit_commands_climb_to_the_editor(void) {
    TestFeatures *t = [TestFeatures new];
    NSPasteboard *board = NSPasteboard.generalPasteboard;
    [t.surface beginEditing:t.plain];
    [t.editor setSelectedRange:NSMakeRange(0, 5)];
    SLIM_CHECK_MSG([t send:@selector(copy:)] && [[board stringForType:NSPasteboardTypeString] isEqualToString:@"alpha"],
                   "copy");
    [t.editor setSelectedRange:NSMakeRange(5, 5)];
    SLIM_CHECK_MSG([t send:@selector(cut:)] && [t.plain.stringValue isEqualToString:@"alpha"] &&
                       [[board stringForType:NSPasteboardTypeString] isEqualToString:@" beta"],
                   "cut");
    [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.001]];
    [t.editor setSelectedRange:NSMakeRange(0, 0)];
    SLIM_CHECK_MSG([t send:@selector(paste:)] && [t.plain.stringValue isEqualToString:@" betaalpha"], "paste");
    [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.001]];
    SEL undo = NSSelectorFromString(@"undo:"), redo = NSSelectorFromString(@"redo:");
    NSMenuItem *item = [[NSMenuItem alloc] initWithTitle:@"" action:redo keyEquivalent:@""];
    SLIM_CHECK_MSG(![t.editor validateMenuItem:item], "there is nothing to redo");
    item.action = undo;
    SLIM_CHECK_MSG([t.editor validateMenuItem:item] && item.title.length > 0, "and something to undo, which is named");
    SLIM_CHECK_MSG([t send:undo] && [t.plain.stringValue isEqualToString:@"alpha"], "undo");
    SLIM_CHECK_MSG([t send:undo] && [t.plain.stringValue isEqualToString:@"alpha beta"], "undo again");
    SLIM_CHECK_MSG([t send:redo] && [t.plain.stringValue isEqualToString:@"alpha"], "redo");
    [t.editor setSelectedRange:NSMakeRange(2, 0)];
    SLIM_CHECK_MSG([t send:@selector(selectAll:)] && NSEqualRanges(t.editor.selectedRange, NSMakeRange(0, 5)),
                   "select all");
    [t.window close];
}

const slim_test_case slak_field_features_tests[] = {
    {"slak field: every text feature is off", every_feature_is_off},
    {"slak field: each text feature is turned on by itself", each_feature_is_its_own},
    {"slak field: text features stay with their field", features_stay_with_their_field},
    {"slak field: a held letter repeats", a_held_letter_repeats},
    {"slak field: a right click opens slak's menu", a_right_click_opens_the_menu},
    {"slak field: a Control-click opens it too", a_control_click_opens_the_menu},
    {"slak field: its menu acts on the editor", the_menu_acts_on_the_editor},
    {"slak field: a pick after the edit is gone does nothing", an_edit_gone_is_not_acted_on},
    {"slak field: the keyboard opens the menu under the selection", the_keyboard_opens_the_menu},
    {"slak field: the Edit menu's commands climb to the editor", edit_commands_climb_to_the_editor},
    {NULL, NULL},
};
