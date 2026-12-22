/*
 * test_slak_field_edit.m — a field part edited as a native field is, in a
 * window off screen.
 *
 * What each case expects is what an `NSTextField` was read to do on macOS 15,
 * 26 and 27 (`tugslim/READING.md`, "A text field"), and each message names
 * the reading. Clicks are real events: posted to the application's queue,
 * taken off it and sent by the window, so the window's own offer of the
 * keyboard and the editor's own press loop are both in them. A window that is
 * not key sends no click to a text view, and one off screen is never key, so
 * a click that lands on the editor is given to it here.
 */
#import <AppKit/AppKit.h>

#import "SlakContainer.h"
#import "SlakSurface.h"
#import "SlimFonts.h"

#include "slim_test.h"

/* A slak view that keeps the cursor rects it is given. */
@interface TestCursorView : SlakView
@property(nonatomic) NSMutableArray<NSValue *> *beams;
@end

@implementation TestCursorView
- (void)addCursorRect:(NSRect)rect cursor:(NSCursor *)cursor {
    if (cursor == NSCursor.IBeamCursor) {
        [_beams addObject:[NSValue valueWithRect:rect]];
    }
    [super addCursorRect:rect cursor:cursor];
}
@end


/* A form: a button, the fields `first`, `locked` (read-only) and `second`
 * down the left, and a list of three rows under them; and a view of its own
 * below, which takes the keyboard. */
@interface TestForm : NSObject <SlakListDataSource> {
  @public
    slim_measurer measurer;
    slim_ui ui;
}
@property(nonatomic) NSWindow *window;
@property(nonatomic) TestCursorView *view;
@property(nonatomic) SlakContainer *container;
@property(nonatomic) SlakSurface *surface;
@property(nonatomic) SlakPart *button, *first, *locked, *second, *list;
@property(nonatomic) SlakView *outside;
@property(nonatomic) int pressed;
@property(nonatomic, readonly) SlakFieldEditor *editor;
@end

@implementation TestForm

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
        _view = [[TestCursorView alloc] initWithFrame:NSMakeRect(0, 0, 300, 300)];
        _view.beams = [NSMutableArray array];
        _view.windowVisibleOverride = @YES;
        _view.windowKeyOverride = @YES;
        _view.appActiveOverride = @YES;
        _view.fullKeyboardAccessOverride = @NO;
        _container = [[SlakContainer alloc] initWithSlakView:_view];
        _surface = [[SlakSurface alloc] initWithView:_view root:slim_id_child(slim_id_root(), "form")];
        SlakPartDraw block = ^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
          slim_color ink = slim_rgba(look.pointer == SLIM_POINTER_ACTIVE ? 1 : 0.5f, 0, 0, 1);
          slim_quad q = {.rect = {origin.x, origin.y, 100, 30}, .fill = ink, .fill_end = ink};
          slim_dl_quad(list, itemId, &q);
          return q.rect;
        };
        _button = [_surface addPart:SlakPartMomentary id:1 at:(slim_point){10, 10} draw:block];
        _button.target = self;
        _button.action = @selector(press:);
        slim_text_field look = {.size = SLIM_SIZE_MD};
        _first = [_surface addFieldWithId:2 at:(slim_point){10, 50} width:200 ui:&ui look:look];
        _first.stringValue = @"alpha beta gamma";
        look.read_only = true;
        _locked = [_surface addFieldWithId:3 at:(slim_point){10, 90} width:200 ui:&ui look:look];
        _locked.stringValue = @"read only";
        look.read_only = false;
        _second = [_surface addFieldWithId:4 at:(slim_point){10, 130} width:200 ui:&ui look:look];
        _second.stringValue = @"second";
        _list = [_surface addListWithId:5 at:(slim_point){10, 180} width:100 draw:block];
        _list.dataSource = self;
        [_surface refresh];
        _window = [[NSWindow alloc] initWithContentRect:NSMakeRect(-4000, -4000, 300, 400)
                                              styleMask:NSWindowStyleMaskTitled
                                                backing:NSBackingStoreBuffered
                                                  defer:NO];
        _window.releasedWhenClosed = NO;
        _window.animationBehavior = NSWindowAnimationBehaviorNone;
        _container.frame = NSMakeRect(0, 100, 300, 300);
        [_window.contentView addSubview:_container];
        _outside = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, 300, 90)];
        [_window.contentView addSubview:_outside];
        _view.nextKeyView = _outside;
        _outside.nextKeyView = _view;
        /* A window sends a click on only once it is on the screen list, which
         * it is here at a place no screen shows. */
        [_window orderBack:nil];
        slim_test_await_clicks(_window);
    }
    return self;
}

- (int)numberOfRowsInSlakList:(SlakPart *)list {
    (void)list;
    return 3;
}

- (void)press:(id)sender {
    (void)sender;
    _pressed += 1;
}

- (SlakFieldEditor *)editor {
    return _container.editor;
}

- (NSEvent *)event:(NSEventType)type at:(NSPoint)point clicks:(int)clicks {
    return [NSEvent mouseEventWithType:type
                              location:[_view convertPoint:point toView:nil]
                         modifierFlags:0
                             timestamp:NSProcessInfo.processInfo.systemUptime
                          windowNumber:_window.windowNumber
                               context:nil
                           eventNumber:0
                            clickCount:clicks
                              pressure:type == NSEventTypeLeftMouseUp ? 0 : 1];
}

/* A press at `from` let go at `to`, dragged there if they differ, in the
 * view's points. */
- (void)press:(NSPoint)from to:(NSPoint)to clicks:(int)clicks {
    [NSApp postEvent:[self event:NSEventTypeLeftMouseDown at:from clicks:clicks] atStart:NO];
    if (!NSEqualPoints(from, to)) {
        [NSApp postEvent:[self event:NSEventTypeLeftMouseDragged at:to clicks:clicks] atStart:NO];
    }
    [NSApp postEvent:[self event:NSEventTypeLeftMouseUp at:to clicks:clicks] atStart:NO];
    NSEventMask mask = NSEventMaskLeftMouseDown | NSEventMaskLeftMouseUp;
    NSEvent *event;
    while ((event = [NSApp nextEventMatchingMask:mask untilDate:nil inMode:NSDefaultRunLoopMode dequeue:YES])) {
        NSView *hit = [_window.contentView.superview hitTest:event.locationInWindow];
        if (event.type == NSEventTypeLeftMouseDown && self.editor && [hit isDescendantOf:self.editor.superview]) {
            [self.editor mouseDown:event];
        } else {
            [_window sendEvent:event];
        }
    }
}

- (void)click:(NSPoint)point {
    [self press:point to:point clicks:1];
}

/* A point just inside the letter at `index` of a field, on its line. */
- (NSPoint)letter:(NSUInteger)index of:(SlakPart *)field {
    slim_text_field look = field.fieldLook;
    slim_text_field_line line = slim_text_field_line_at(&ui, field.origin, field.fieldWidth, &look);
    slim_text_metrics m =
        measurer.measure(measurer.ctx, line.family, line.size, line.weight, line.tracking,
                         [field.stringValue substringToIndex:index].UTF8String);
    return NSMakePoint(line.origin.x + m.width + 1, field.box.y + field.box.h / 2);
}

/* Types `text` as one key, and lets the run loop turn after it as it does
 * after any key, which is when an undo manager closes the key's group. */
- (void)type:(NSString *)text {
    [self.editor insertText:text replacementRange:NSMakeRange(NSNotFound, 0)];
    [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.001]];
}

- (void)command:(SEL)command {
    [self.editor doCommandBySelector:command];
}

/* The field the editor is over holds `range` selected. */
- (BOOL)edits:(SlakPart *)field selecting:(NSRange)range {
    BOOL right = _surface.editedField == field && _window.firstResponder == self.editor && self.editor &&
                 NSEqualRanges(self.editor.selectedRange, range);
    if (!right) {
        SlakPart *edited = _surface.editedField;
        printf("# edits '%s' selecting %s, not %s\n", edited ? edited.stringValue.UTF8String : "(nothing)",
               NSStringFromRange(self.editor.selectedRange).UTF8String, NSStringFromRange(range).UTF8String);
    }
    return right;
}

- (BOOL)editsAllOf:(SlakPart *)field {
    return [self edits:field selecting:NSMakeRange(0, field.stringValue.length)];
}

/* What slak draws in a field under `child`, nil for nothing. */
- (NSString *)drawn:(const char *)child in:(SlakPart *)field {
    NSString *found = nil;
    for (SlakItem *item in _view.items) {
        if (item.itemId == field.partId) {
            slim_display_list list;
            slim_dl_init(&list);
            item.build(&list, (float)item.frame.size.width, (float)item.frame.size.height);
            const slim_element *el = slim_dl_find(&list, slim_id_child(field.partId, child));
            found = el ? @(slim_dl_string(&list, el->text.text)) : nil;
            slim_dl_free(&list);
        }
    }
    return found;
}

@end

#pragma mark - Arriving

static void a_click_puts_the_caret_where_it_lands(void) {
    TestForm *t = [TestForm new];
    [t click:[t letter:3 of:t.first]];
    if (!t.editor) {
        slim_test_skip("the event queue does not serve a posted click here");
        [t.window close];
        return;
    }
    SLIM_CHECK_MSG([t edits:t.first selecting:NSMakeRange(3, 0)],
                   "a click arrives with the caret where it lands and nothing selected (R38-click)");
    [t click:[t letter:7 of:t.first]];
    SLIM_CHECK_MSG([t edits:t.first selecting:NSMakeRange(7, 0)], "and a second click moves it (R38-click)");
    [t press:[t letter:7 of:t.first] to:[t letter:7 of:t.first] clicks:2];
    SLIM_CHECK_MSG([t edits:t.first selecting:NSMakeRange(6, 4)], "a double click selects the word (R38-click)");
    [t press:[t letter:7 of:t.first] to:[t letter:7 of:t.first] clicks:3];
    SLIM_CHECK_MSG([t editsAllOf:t.first], "a triple click everything (R38-click)");
    slim_rect box = t.second.box;
    [t click:NSMakePoint(box.x + box.w - 3, box.y + 3)];
    SLIM_CHECK_MSG([t edits:t.second selecting:NSMakeRange(6, 0)],
                   "a click past the text of the next field ends this edit and puts the caret at its end (R38-click)");
    [t click:NSMakePoint(box.x + 2, box.y + box.h - 2)];
    SLIM_CHECK_MSG([t edits:t.second selecting:NSMakeRange(0, 0)], "and one in its near corner at its start");
    [t press:[t letter:1 of:t.first] to:[t letter:1 of:t.first] clicks:2];
    SLIM_CHECK_MSG([t edits:t.first selecting:NSMakeRange(0, 5)], "a double click arrives with the word (R38-click)");
    [t.surface endEditing];
    [t press:[t letter:1 of:t.first] to:[t letter:8 of:t.first] clicks:1];
    SLIM_CHECK_MSG([t edits:t.first selecting:NSMakeRange(1, 7)], "and an arriving press selects as it is dragged (R38-drag)");
    [t.window close];
}

/* R38-locked: a read-only field is edited in every way but one. */
static void a_read_only_field_is_selected_and_not_changed(void) {
    TestForm *t = [TestForm new];
    [t.surface beginEditing:t.first];
    [t press:[t letter:1 of:t.locked] to:[t letter:1 of:t.locked] clicks:2];
    NSString *text = t.locked.stringValue;
    SLIM_CHECK_MSG(t.surface.editedField == t.locked && t.editor.selectedRange.length > 0,
                   "a double click ends the edit before it and selects a word");
    slim_test_press_key(t.window, @"x", 7, 0);
    SLIM_CHECK_MSG([t.editor.string isEqualToString:text], "a letter typed changes nothing");
    [t command:@selector(selectAll:)];
    [t command:@selector(insertNewline:)];
    SLIM_CHECK_MSG([t editsAllOf:t.locked], "Return begins again with everything selected");
    [t command:@selector(insertTab:)];
    SLIM_CHECK_MSG([t editsAllOf:t.second], "and Tab goes on to the next stop");
    [t.surface beginEditing:t.first];
    [t type:@"y"];
    SLIM_CHECK_MSG(t.editor.editable && [t.editor.string isEqualToString:@"y"], "the next field can be changed");
    [t.window close];
}

/* While a Tab's key-down is the current event the window says which way the
 * keyboard is going, and the view taking it back from the editor is not the
 * keyboard arriving there (R38-tab, R39-backtab, R39-order). */
static void a_tab_pressed_goes_on_from_its_field(void) {
    TestForm *t = [TestForm new];
    [t.surface beginEditing:t.second];
    slim_test_press_key(t.window, @"\t", 48, 0);
    SLIM_CHECK_MSG(t.surface.keyPart != t.first && !t.editor, "Tab from the last field goes on and not to the first");
    [t.surface beginEditing:t.second];
    slim_test_press_key(t.window, @"\x19", 48, NSEventModifierFlagShift);
    SLIM_CHECK_MSG([t editsAllOf:t.first], "Shift-Tab goes to the field before");
    slim_test_press_key(t.window, @"\t", 48, 0);
    SLIM_CHECK_MSG([t editsAllOf:t.second], "and Tab from there to the one after");
    [t.window close];
}

static void tab_walks_the_fields(void) {
    TestForm *t = [TestForm new];
    [t.window makeFirstResponder:t.view];
    [t.view stepKeyboardBackward:NO];
    SLIM_CHECK_MSG([t editsAllOf:t.first],
                   "Tab reaches a field with Keyboard navigation off, everything selected (R39-order, R38-tab)");
    [t command:@selector(insertTab:)];
    SLIM_CHECK_MSG([t editsAllOf:t.second], "and goes on past the read-only one to the next (R39-order)");
    [t command:@selector(insertBacktab:)];
    SLIM_CHECK_MSG([t editsAllOf:t.first], "Shift-Tab goes back (R39-backtab)");
    [t type:@"x"];
    [t command:@selector(insertTab:)];
    SLIM_CHECK_MSG([t.first.stringValue isEqualToString:@"x"] && [t editsAllOf:t.second],
                   "Tab after typing keeps what was typed (R39-typed)");
    [t command:@selector(insertTab:)];
    SLIM_CHECK_MSG(!t.editor && t.view.focused && t.surface.keyPart == t.list && t.surface.byKeyboard,
                   "then the list, which the view holds the keyboard for");
    [t.view stepKeyboardBackward:NO];
    SLIM_CHECK_MSG(t.window.firstResponder == t.outside, "and out of the view after the last stop");
    [t.window makeFirstResponder:t.view];
    [t.surface beginEditing:t.first];
    [t command:@selector(insertBacktab:)];
    SLIM_CHECK_MSG(!t.editor && t.window.firstResponder == t.outside, "or before the first");

    t.view.fullKeyboardAccessOverride = @YES;
    [t.surface beginEditing:t.first];
    [t command:@selector(insertBacktab:)];
    SLIM_CHECK_MSG(!t.editor && t.surface.keyPart == t.button, "with Keyboard navigation on the button joins (R39-order)");
    [t.view stepKeyboardBackward:NO];
    SLIM_CHECK_MSG([t editsAllOf:t.first], "and Tab from it edits the field");
    [t.window close];
}

/* A lone field in a window of nothing else comes round to itself. */
static void tab_comes_round_to_a_lone_field(void) {
    TestForm *t = [TestForm new];
    t.view.nextKeyView = nil;
    [t.outside removeFromSuperview];
    t.second.enabled = NO;
    t.list.enabled = NO;
    [t.surface beginEditing:t.first];
    [t type:@"one"];
    [t command:@selector(insertTab:)];
    SLIM_CHECK_MSG([t editsAllOf:t.first] && [t.first.stringValue isEqualToString:@"one"], "Tab in a lone field selects it");
    [t.window close];
}

#pragma mark - Keys and ending

static void keys_do_as_the_native_field_does(void) {
    TestForm *t = [TestForm new];
    SLIM_CHECK([t.surface beginEditing:t.first]);
    NSUInteger length = t.first.stringValue.length;
    [t command:@selector(moveRight:)];
    SLIM_CHECK_MSG([t edits:t.first selecting:NSMakeRange(length, 0)],
                   "Right from a whole selection goes to its end (R39-keys)");
    [t command:@selector(moveUp:)];
    SLIM_CHECK_MSG([t edits:t.first selecting:NSMakeRange(0, 0)], "Up goes to the start (R39-keys)");
    [t command:@selector(moveLeft:)];
    SLIM_CHECK_MSG([t edits:t.first selecting:NSMakeRange(0, 0)], "Left there stays in the field (R39-keys)");
    [t command:@selector(moveDown:)];
    SLIM_CHECK_MSG([t edits:t.first selecting:NSMakeRange(length, 0)], "Down to the end (R39-keys)");
    [t type:@"!"];
    [t command:@selector(cancelOperation:)];
    SLIM_CHECK_MSG([t edits:t.first selecting:NSMakeRange(length + 1, 0)] &&
                       [t.first.stringValue isEqualToString:@"alpha beta gamma!"],
                   "Escape does nothing (R39-keys, R39-typed)");
    [t command:@selector(insertNewline:)];
    SLIM_CHECK_MSG([t editsAllOf:t.first] && [t.first.stringValue isEqualToString:@"alpha beta gamma!"],
                   "Return ends the edit and begins again, everything selected (R39-keys)");
    [t command:@selector(insertNewline:)];
    SLIM_CHECK_MSG([t editsAllOf:t.first], "and so does the next (R39-keys)");
    [t.window close];
}

static void only_the_keyboard_leaving_ends_an_edit(void) {
    TestForm *t = [TestForm new];
    [t click:[t letter:0 of:t.first]];
    if (!t.editor) {
        slim_test_skip("the event queue does not serve a posted click here");
        [t.window close];
        return;
    }
    [t type:@"x"];
    [t click:NSMakePoint(280, 20)];
    SLIM_CHECK_MSG([t edits:t.first selecting:NSMakeRange(1, 0)], "a click on the ground ends nothing (R40-click)");
    [t click:NSMakePoint(30, 20)];
    SLIM_CHECK_MSG(t.pressed == 1 && [t edits:t.first selecting:NSMakeRange(1, 0)],
                   "nor one on a button, which sends its action (R40-click)");
    t.view.windowKeyOverride = @NO;
    [NSNotificationCenter.defaultCenter postNotificationName:NSWindowDidResignKeyNotification object:t.window];
    SLIM_CHECK_MSG([t edits:t.first selecting:NSMakeRange(1, 0)], "nor the window losing key (R40-window)");
    t.view.windowKeyOverride = @YES;
    [t click:NSMakePoint(30, 225)];
    SLIM_CHECK_MSG(!t.editor && t.view.focused && t.list.selected == 1 &&
                       [t.first.stringValue isEqualToString:@"xalpha beta gamma"],
                   "a click on a row ends it and keeps the text (R40-click)");
    [t click:NSMakePoint(30, 20)];
    SLIM_CHECK_MSG(t.pressed == 2 && t.view.focused, "with nothing edited a click is what it was");
    [t.window close];
}

static void an_owner_ends_or_changes_an_edit(void) {
    TestForm *t = [TestForm new];
    [t.surface beginEditing:t.first];
    [t type:@"typed"];
    t.first.enabled = NO;
    SLIM_CHECK_MSG(!t.editor && !t.surface.editedField && t.window.firstResponder == t.window &&
                       [t.first.stringValue isEqualToString:@"alpha beta gamma"],
                   "disabling the field drops the edit and its text, and the keyboard is the window's (R40-disable)");
    SLIM_CHECK_MSG([[t drawn:"text" in:t.first] isEqualToString:@"alpha beta gamma"] && !t.surface.lit.keyboard,
                   "slak draws the text it had, and the surface is not lit");
    t.first.enabled = YES;
    [t.surface beginEditing:t.first];
    t.first.stringValue = @"set";
    SLIM_CHECK_MSG([t edits:t.first selecting:NSMakeRange(3, 0)], "a string set mid-edit has the caret at its end (R40-set)");
    [t type:@"x"];
    SLIM_CHECK([t.first.stringValue isEqualToString:@"setx"]);
    t.first.enabled = NO;
    SLIM_CHECK_MSG([t.first.stringValue isEqualToString:@"set"], "and is what a dropped edit goes back to");

    [t.surface beginEditing:t.second];
    [t type:@"kept"];
    [t.container removeFromSuperview];
    SLIM_CHECK_MSG(!t.surface.editedField && [t.second.stringValue isEqualToString:@"kept"],
                   "taken out of its window, the field keeps what was typed (R40-remove)");
    [t.window.contentView addSubview:t.container];
    [t.surface beginEditing:t.second];
    [t type:@"hidden"];
    t.container.hidden = YES;
    SLIM_CHECK_MSG(!t.surface.editedField && [t.second.stringValue isEqualToString:@"hidden"] &&
                       t.window.firstResponder != t.view,
                   "and hidden, the same (R40-hide)");
    [t.window close];
}

#pragma mark - Undo, long lines, pasted and composed text

static void undo_is_the_edits_own(void) {
    TestForm *t = [TestForm new];
    [t.surface beginEditing:t.first];
    NSUndoManager *undo = t.editor.undoManager;
    SLIM_CHECK_MSG(undo && undo != t.window.undoManager && !undo.canUndo, "an edit begins with nothing to undo");
    [t command:@selector(moveUp:)];
    [t type:@"a"];
    [t type:@"b"];
    [t command:@selector(moveRight:)];
    [t type:@"c"];
    SLIM_CHECK([t.first.stringValue isEqualToString:@"abaclpha beta gamma"]);
    [undo undo];
    SLIM_CHECK_MSG([t.first.stringValue isEqualToString:@"abalpha beta gamma"] &&
                       [t edits:t.first selecting:NSMakeRange(3, 0)],
                   "a moved caret begins a new group, and undo puts it back (R41-undo)");
    [undo undo];
    SLIM_CHECK_MSG([t.first.stringValue isEqualToString:@"alpha beta gamma"],
                   "letters typed together go together (R41-undo)");
    [undo redo];
    SLIM_CHECK_MSG([t.first.stringValue isEqualToString:@"abalpha beta gamma"], "and come back (R41-undo)");
    [t command:@selector(insertNewline:)];
    SLIM_CHECK_MSG(t.editor && !t.editor.undoManager.canUndo && !t.editor.undoManager.canRedo,
                   "Return leaves nothing to undo (R41-undo)");
    [t type:@"z"];
    SLIM_CHECK(t.editor.undoManager.canUndo);
    [t.surface beginEditing:t.second];
    SLIM_CHECK_MSG(!t.editor.undoManager.canUndo, "nor does the next field find any (R41-undo)");
    [t.window close];
}

static void a_long_line_scrolls_while_edited(void) {
    TestForm *t = [TestForm new];
    t.first.stringValue = @"a line a good deal longer than the field that it is standing in";
    [t.surface beginEditing:t.first];
    NSClipView *clip = (NSClipView *)t.editor.superview;
    SLIM_CHECK_MSG([t editsAllOf:t.first] && clip.bounds.origin.x == 0,
                   "arriving selects everything and scrolls nothing (R41-long)");
    [t command:@selector(moveRight:)];
    NSRect caret = [t.editor firstRectForCharacterRange:t.editor.selectedRange actualRange:NULL];
    caret = [clip convertRect:[t.window convertRectFromScreen:caret] fromView:nil];
    SLIM_CHECK_MSG(clip.bounds.origin.x > 0 && NSMinX(caret) + 1 <= NSMaxX(clip.bounds) + 0.01,
                   "the caret at its end is scrolled into view, whole (R41-long)");
    [t.surface endEditing];
    [t.surface beginEditing:t.first];
    clip = (NSClipView *)t.editor.superview;
    SLIM_CHECK_MSG(clip.bounds.origin.x == 0, "and it shows from its start again after (R41-long)");
    [t.window close];
}

static void pasted_breaks_are_kept(void) {
    TestForm *t = [TestForm new];
    NSPasteboard *board = [NSPasteboard pasteboardWithUniqueName];
    [board clearContents];
    [board setString:@"one\ntwo\nthree\tfour" forType:NSPasteboardTypeString];
    [t.surface beginEditing:t.first];
    BOOL pasted = [t.editor readSelectionFromPasteboard:board type:NSPasteboardTypeString];
    [board releaseGlobally];
    SLIM_CHECK_MSG(pasted && [t.editor.string isEqualToString:@"one\ntwo\nthree\tfour"],
                   "breaks and tabs are kept as pasted (R41-paste)");
    [t.surface endEditing];
    SLIM_CHECK_MSG([t.first.stringValue isEqualToString:@"one\ntwo\nthree\tfour"], "in the field's value too (R41-paste)");
    SLIM_CHECK_MSG([[t drawn:"text" in:t.first] isEqualToString:@"one"], "and the first line shows alone (R41-paste)");
    t.first.placeholder = @"Name";
    t.first.stringValue = @"\ntwo";
    SLIM_CHECK_MSG(![t drawn:"text" in:t.first] && ![t drawn:"placeholder" in:t.first],
                   "an empty first line is not an empty field");
    [t.window close];
}

static void composed_text_hides_the_placeholder(void) {
    TestForm *t = [TestForm new];
    t.first.stringValue = @"";
    t.first.placeholder = @"Name";
    [t.surface beginEditing:t.first];
    SLIM_CHECK_MSG([[t drawn:"placeholder" in:t.first] isEqualToString:@"Name"],
                   "the placeholder shows while the field is empty, edited or not (R41-compose)");
    [t.editor setMarkedText:@"´" selectedRange:NSMakeRange(1, 0) replacementRange:NSMakeRange(NSNotFound, 0)];
    SLIM_CHECK_MSG(![t drawn:"placeholder" in:t.first], "and goes as soon as there is composed text (R41-compose)");
    SLIM_CHECK_MSG(t.first.stringValue.length == 0, "which is not yet the field's (R41-compose)");
    [t.editor setMarkedText:@"" selectedRange:NSMakeRange(0, 0) replacementRange:NSMakeRange(NSNotFound, 0)];
    SLIM_CHECK_MSG([t drawn:"placeholder" in:t.first] != nil, "given up, the placeholder is back");
    [t.editor setMarkedText:@"´" selectedRange:NSMakeRange(1, 0) replacementRange:NSMakeRange(NSNotFound, 0)];
    [t type:@"é"];
    SLIM_CHECK_MSG([t.first.stringValue isEqualToString:@"é"] && !t.editor.hasMarkedText,
                   "the finished letter is a change (R41-compose)");
    [t.editor setMarkedText:@"´" selectedRange:NSMakeRange(1, 0) replacementRange:NSMakeRange(NSNotFound, 0)];
    [t.window makeFirstResponder:t.outside];
    SLIM_CHECK_MSG(!t.editor && [t.first.stringValue isEqualToString:@"é´"],
                   "leaving mid-composition keeps the composed text as typed (R41-compose)");
    [t.window close];
}

#pragma mark - The I-beam and the light

static BOOL has_rect(NSArray<NSValue *> *rects, slim_rect box, CGFloat in) {
    return [rects containsObject:[NSValue valueWithRect:NSInsetRect(NSMakeRect(box.x, box.y, box.w, box.h), in, in)]];
}

static void the_i_beam_covers_the_text(void) {
    TestForm *t = [TestForm new];
    [t.view.beams removeAllObjects];
    [t.view resetCursorRects];
    SLIM_CHECK_MSG(t.view.beams.count == 3 && has_rect(t.view.beams, t.first.box, 3) &&
                       has_rect(t.view.beams, t.second.box, 3),
                   "the I-beam begins about 3 points inside a field's edges (R41-cursor)");
    SLIM_CHECK_MSG(has_rect(t.view.beams, t.locked.box, 3), "a read-only one's too (R41-cursor)");
    [t.surface beginEditing:t.first];
    t.second.enabled = NO;
    [t.view.beams removeAllObjects];
    [t.view resetCursorRects];
    SLIM_CHECK_MSG(t.view.beams.count == 2 && has_rect(t.view.beams, t.first.box, 3),
                   "the same while it is edited, and not over a disabled field (R41-cursor)");
    [t.window close];
}

static void the_surface_stays_lit_while_edited(void) {
    TestForm *t = [TestForm new];
    [t.window makeFirstResponder:t.view];
    SLIM_CHECK(t.surface.lit.keyboard && t.surface.lit.emphasized);
    __block int changes = 0;
    t.surface.litChanged = ^(SlakSurface *surface) {
      (void)surface;
      changes += 1;
    };
    [t.view stepKeyboardBackward:NO];
    SLIM_CHECK_MSG(t.editor && t.surface.lit.keyboard && t.surface.lit.emphasized,
                   "the surface holds the keyboard while its editor does");
    SLIM_CHECK_MSG([t.view layerForItem:t.surface.ringId].hidden, "and an edited field wears no ring");
    [t command:@selector(insertNewline:)];
    [t command:@selector(insertTab:)];
    [t command:@selector(insertTab:)];
    SLIM_CHECK_MSG(t.surface.keyPart == t.list && changes == 0, "through Return and the Tabs it never goes out");
    SLIM_CHECK_MSG(![t.view layerForItem:t.surface.caretId].hidden, "and the list Tab reaches is marked");
    [t.surface beginEditing:t.first];
    [t.window makeFirstResponder:t.outside];
    SLIM_CHECK_MSG(!t.surface.lit.keyboard && changes == 1, "the keyboard leaving puts it out, once");
    [t.window close];
}

const slim_test_case slak_field_edit_tests[] = {
    {"slak field: a click puts the caret where it lands", a_click_puts_the_caret_where_it_lands},
    {"slak field: a read-only field is selected and not changed", a_read_only_field_is_selected_and_not_changed},
    {"slak field: Tab walks the fields and out", tab_walks_the_fields},
    {"slak field: a Tab pressed goes on from its field", a_tab_pressed_goes_on_from_its_field},
    {"slak field: Tab comes round to a lone field", tab_comes_round_to_a_lone_field},
    {"slak field: the keys do as the native field's", keys_do_as_the_native_field_does},
    {"slak field: only the keyboard leaving ends an edit", only_the_keyboard_leaving_ends_an_edit},
    {"slak field: disabled, set, removed and hidden mid-edit", an_owner_ends_or_changes_an_edit},
    {"slak field: undo is the edit's own", undo_is_the_edits_own},
    {"slak field: a long line scrolls while it is edited", a_long_line_scrolls_while_edited},
    {"slak field: pasted breaks are kept", pasted_breaks_are_kept},
    {"slak field: composed text hides the placeholder", composed_text_hides_the_placeholder},
    {"slak field: the I-beam covers the text", the_i_beam_covers_the_text},
    {"slak field: the surface stays lit while edited", the_surface_stays_lit_while_edited},
    {NULL, NULL},
};
