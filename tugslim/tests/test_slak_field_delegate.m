/*
 * test_slak_field_delegate.m — what a field tells its owner, and a rename
 * made of it, in windows off screen.
 *
 * The first cases read the order of the editing moments against the native
 * field's (`tugslim/READING.md`, "A text field"), and each message names the
 * reading. The rest are a list whose rows are renamed in place, where the
 * policy is the owner's: Return and a click away keep the new name, and
 * Escape goes back to the old one.
 */
#import <AppKit/AppKit.h>

#import "SlakContainer.h"
#import "SlakSurface.h"
#import "SlakSurfaceRows.h"
#import "SlimFonts.h"

#include <math.h>

#include "slim_test.h"

static const float kRow = 30;

/* A scrolled document of a field, `first`, over a list of 100 names, one of
 * which `rename` can stand in; and a view of its own beside it, which takes
 * the keyboard. It is the owner of both fields, and writes down what each
 * says in `log`. */
@interface TestNames : NSObject <SlakListDataSource, SlakFieldDelegate> {
  @public
    slim_measurer measurer;
    slim_ui ui;
}
@property(nonatomic) NSWindow *window;
@property(nonatomic) NSScrollView *scrollView;
@property(nonatomic) SlakView *view;
@property(nonatomic) SlakContainer *container;
@property(nonatomic) SlakSurface *surface;
@property(nonatomic) SlakPart *first, *list, *rename;
@property(nonatomic) SlakView *outside;
@property(nonatomic) NSMutableArray<NSString *> *names;
@property(nonatomic) NSMutableArray<NSString *> *log;
@property(nonatomic) BOOL refusesBegin, refusesEnd;
/* As each edit of `first` ends its owner begins another, as one that will not
 * take a bad value does. */
@property(nonatomic) BOOL insists;
/* The field's text as did-end was told. */
@property(nonatomic, copy) NSString *endedWith;
@property(nonatomic, readonly) SlakFieldEditor *editor;
@end

@implementation TestNames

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
        _log = [NSMutableArray array];
        _names = [NSMutableArray array];
        for (int i = 0; i < 100; i++) {
            [_names addObject:[NSString stringWithFormat:@"name %d", i]];
        }
        _view = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, 300, 60 + 100 * kRow)];
        _view.windowVisibleOverride = @YES;
        _view.windowKeyOverride = @YES;
        _view.appActiveOverride = @YES;
        _view.fullKeyboardAccessOverride = @NO;
        _container = [[SlakContainer alloc] initWithSlakView:_view];
        _surface = [[SlakSurface alloc] initWithView:_view root:slim_id_child(slim_id_root(), "names")];
        slim_text_field look = {.size = SLIM_SIZE_SM};
        _first = [_surface addFieldWithId:1 at:(slim_point){10, 10} width:200 ui:&ui look:look];
        _first.stringValue = @"first";
        _list = [_surface addListWithId:2
                                     at:(slim_point){0, 60}
                                  width:300
                                   draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin,
                                                   SlakLook drawn) {
                                     slim_color ink = slim_rgba(drawn.selected >= 0 ? 1 : 0.5f, 0, 0, 1);
                                     slim_quad q = {.rect = {origin.x, origin.y, 300, kRow}, .fill = ink, .fill_end = ink};
                                     slim_dl_quad(list, itemId, &q);
                                     return q.rect;
                                   }];
        _list.dataSource = self;
        _list.target = self;
        _list.doubleAction = @selector(openRename:);
        _rename = [_surface addRowFieldWithId:3 list:_list offset:(slim_point){20, 1} width:200 ui:&ui look:look];
        for (SlakPart *field in @[ _first, _rename ]) {
            field.fieldDelegate = self;
            field.target = self;
            field.action = @selector(fieldAction:);
        }
        [_surface refresh];
        _window = [[NSWindow alloc] initWithContentRect:NSMakeRect(-4000, -4000, 400, 300)
                                              styleMask:NSWindowStyleMaskTitled
                                                backing:NSBackingStoreBuffered
                                                  defer:NO];
        _window.releasedWhenClosed = NO;
        _window.animationBehavior = NSWindowAnimationBehaviorNone;
        _scrollView = [[NSScrollView alloc] initWithFrame:NSMakeRect(0, 0, 300, 300)];
        _scrollView.hasVerticalScroller = NO;
        _scrollView.documentView = _container;
        [_window.contentView addSubview:_scrollView];
        _outside = [[SlakView alloc] initWithFrame:NSMakeRect(300, 0, 100, 300)];
        [_window.contentView addSubview:_outside];
        /* A window sends a click on only once it is on the screen list. */
        [_window orderBack:nil];
        slim_test_await_clicks(_window);
        [self scrollTo:0];
    }
    return self;
}

- (int)numberOfRowsInSlakList:(SlakPart *)list {
    (void)list;
    return (int)_names.count;
}

- (SlakFieldEditor *)editor {
    return _container.editor;
}

#pragma mark The owner

- (void)openRename:(SlakPart *)list {
    [self openRow:list.clickedRow];
}

- (void)openRow:(int)row {
    if (![_surface endEditing]) {
        return;
    }
    _rename.stringValue = _names[(NSUInteger)row];
    _rename.row = row;
    [_rename selectText:nil];
}

- (void)say:(NSString *)what {
    [_log addObject:what];
}

- (BOOL)slakField:(SlakPart *)field textShouldBeginEditing:(NSText *)editor {
    [self say:field && editor == self.editor ? @"begin?" : @"begin? of nothing"];
    return !_refusesBegin;
}
- (void)slakFieldDidBeginEditing:(SlakPart *)field {
    (void)field;
    [self say:@"began"];
}
- (void)slakFieldDidChange:(SlakPart *)field {
    (void)field;
    [self say:@"changed"];
}
- (BOOL)slakField:(SlakPart *)field textShouldEndEditing:(NSText *)editor {
    [self say:field && editor == self.editor ? @"end?" : @"end? of nothing"];
    return !_refusesEnd;
}
- (void)slakField:(SlakPart *)field didEndEditing:(NSTextMovement)movement {
    _endedWith = field.stringValue;
    [self say:movement == NSTextMovementReturn    ? @"ended return"
              : movement == NSTextMovementTab     ? @"ended tab"
              : movement == NSTextMovementBacktab ? @"ended backtab"
              : movement == NSTextMovementOther   ? @"ended other"
                                                  : @"ended oddly"];
    if (field == _first && _insists) {
        [field selectText:nil];
    }
    if (field == _rename) {
        /* The name is kept however the edit ended, unless its row is gone. */
        if (field.row >= 0) {
            _names[(NSUInteger)field.row] = field.stringValue;
        }
        field.row = -1;
    }
}
- (BOOL)slakField:(SlakPart *)field textView:(NSTextView *)editor doCommandBySelector:(SEL)command {
    (void)editor;
    [self say:NSStringFromSelector(command)];
    if (field == _rename && command == @selector(cancelOperation:)) {
        [field abortEditing];
        field.row = -1;
        [_window makeFirstResponder:_view];
        return YES;
    }
    return NO;
}
- (void)fieldAction:(SlakPart *)field {
    (void)field;
    [self say:@"action"];
}

/* Whether the log is `lines`, which are a line apart by commas; it is
 * emptied for the next. */
- (BOOL)said:(NSString *)lines {
    BOOL same = [[_log componentsJoinedByString:@","] isEqualToString:lines];
    if (!same) {
        printf("# said %s\n", [_log componentsJoinedByString:@","].UTF8String);
    }
    [_log removeAllObjects];
    return same;
}

#pragma mark The hand

- (void)type:(NSString *)text {
    [self.editor insertText:text replacementRange:NSMakeRange(NSNotFound, 0)];
    [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.001]];
}

- (void)command:(SEL)command {
    [self.editor doCommandBySelector:command];
}

- (void)scrollTo:(CGFloat)y {
    [_scrollView.contentView scrollToPoint:NSMakePoint(0, y)];
    [_scrollView reflectScrolledClipView:_scrollView.contentView];
}

- (NSPoint)middleOf:(int)row {
    slim_rect r = [_surface boxOf:_list row:row];
    return NSMakePoint(r.x + r.w - 20, r.y + r.h / 2);
}

/* A click at `point` in the view, posted to the application's queue and sent
 * by the window. */
- (void)click:(NSPoint)point clicks:(int)clicks {
    NSEventType types[] = {NSEventTypeLeftMouseDown, NSEventTypeLeftMouseUp};
    for (int i = 0; i < 2; i++) {
        [NSApp postEvent:[NSEvent mouseEventWithType:types[i]
                                            location:[_view convertPoint:point toView:nil]
                                       modifierFlags:0
                                           timestamp:NSProcessInfo.processInfo.systemUptime
                                        windowNumber:_window.windowNumber
                                             context:nil
                                         eventNumber:0
                                          clickCount:clicks
                                            pressure:i == 0]
                 atStart:NO];
    }
    NSEventMask mask = NSEventMaskLeftMouseDown | NSEventMaskLeftMouseUp;
    NSEvent *event;
    while ((event = [NSApp nextEventMatchingMask:mask untilDate:nil inMode:NSDefaultRunLoopMode dequeue:YES])) {
        [_window sendEvent:event];
    }
}

#pragma mark What shows

/* `field` is being edited with everything selected. */
- (BOOL)editsAllOf:(SlakPart *)field {
    return _surface.editedField == field && self.editor && _window.firstResponder == self.editor &&
           NSEqualRanges(self.editor.selectedRange, NSMakeRange(0, field.stringValue.length));
}

/* The editor stands over row `row`, where the rename's text is. */
- (BOOL)editorIsOver:(int)row {
    slim_rect r = [_surface boxOf:_list row:row];
    NSRect box = [_view convertRect:self.editor.superview.bounds fromView:self.editor.superview];
    return self.editor && NSMinY(box) >= r.y && NSMaxY(box) <= r.y + r.h && NSMinX(box) >= r.x + 20;
}

/* What row `row`'s item draws under `element`, nil for nothing. */
- (BOOL)row:(int)row draws:(slim_id)element {
    slim_id itemId = [_surface itemIdOfRow:row inList:_list];
    slim_rect r = [_surface boxOf:_list row:row];
    BOOL draws = NO;
    for (SlakItem *item in [_surface slakView:_view rowItemsIn:CGRectMake(r.x, r.y + 1, r.w, r.h - 2)]) {
        if (item.itemId == itemId) {
            slim_display_list list;
            slim_dl_init(&list);
            item.build(&list, (float)item.frame.size.width, (float)item.frame.size.height);
            draws = slim_dl_find(&list, element) != NULL;
            slim_dl_free(&list);
        }
    }
    return draws;
}

/* No rename is open and the keyboard is on the list. */
- (BOOL)isClosed {
    return !self.editor && !_surface.editedField && _rename.row == -1 && _window.firstResponder == _view &&
           _surface.keyPart == _list;
}

@end

#pragma mark - The order

static void the_moments_come_in_the_native_order(void) {
    TestNames *t = [TestNames new];
    SLIM_CHECK([t.surface beginEditing:t.first]);
    SLIM_CHECK_MSG([t said:@""], "arriving tells nothing");
    [t type:@"a"];
    SLIM_CHECK_MSG([t said:@"begin?,began,changed"], "the first change asks and tells begin, then the change");
    [t type:@"b"];
    SLIM_CHECK_MSG([t said:@"changed"], "the next tells the change alone");
    [t command:@selector(insertNewline:)];
    SLIM_CHECK_MSG([t said:@"insertNewline:,end?,ended return,action"],
                   "Return is offered, the end asked and told, then the action sent (R39-typed)");
    SLIM_CHECK_MSG([t.endedWith isEqualToString:@"ab"] && [t editsAllOf:t.first],
                   "the field had its text as it was told, and is edited again");
    [t command:@selector(insertNewline:)];
    SLIM_CHECK_MSG([t said:@"insertNewline:,ended return,action"], "nothing changed, nothing asked (R39-keys)");
    [t type:@"c"];
    SLIM_CHECK_MSG([t said:@"begin?,began,changed"], "each edit begins anew");
    [t command:@selector(insertTab:)];
    SLIM_CHECK_MSG([t said:@"insertTab:,end?,ended tab,action"] && t.surface.keyPart == t.list,
                   "Tab the same, and the keyboard goes on (R39-typed)");
    [t.surface beginEditing:t.first];
    [t command:@selector(insertBacktab:)];
    SLIM_CHECK_MSG([t said:@"insertBacktab:,ended backtab,action"], "and Shift-Tab (R39-backtab)");
    [t.surface beginEditing:t.first];
    [t type:@"d"];
    [t.log removeAllObjects];
    [t.window makeFirstResponder:t.outside];
    SLIM_CHECK_MSG([t said:@"end?,ended other,action"] && t.window.firstResponder == t.outside,
                   "the keyboard leaving ends it the same way (R40-click)");
    [t.window close];
}

static void quiet_changes_tell_nothing(void) {
    TestNames *t = [TestNames new];
    [t.surface beginEditing:t.first];
    [t type:@"a"];
    [t.log removeAllObjects];
    [t.editor.undoManager undo];
    SLIM_CHECK_MSG([t said:@""] && [t.first.stringValue isEqualToString:@"first"], "an undo tells nothing (R41-undo)");
    t.first.stringValue = @"set";
    SLIM_CHECK_MSG([t said:@""], "nor does the owner's own string (R40-set)");
    [t type:@"x"];
    [t.log removeAllObjects];
    SLIM_CHECK_MSG([t.first abortEditing] && [t said:@""] && !t.editor, "a dropped edit tells nothing");
    SLIM_CHECK_MSG([t.first.stringValue isEqualToString:@"set"] && t.window.firstResponder == t.window,
                   "its text goes back, and the keyboard is the window's (R40-disable)");
    SLIM_CHECK_MSG(![t.first abortEditing], "with no edit there is none to drop");
    [t.surface beginEditing:t.first];
    [t.editor setMarkedText:@"´" selectedRange:NSMakeRange(1, 0) replacementRange:NSMakeRange(NSNotFound, 0)];
    SLIM_CHECK_MSG([t said:@"begin?,began"], "composing begins the edit and is no change (R41-compose)");
    [t type:@"é"];
    SLIM_CHECK_MSG([t said:@"changed"], "until the letter is finished (R41-compose)");
    [t.container removeFromSuperview];
    SLIM_CHECK_MSG([t said:@"end?,ended other,action"] && [t.first.stringValue isEqualToString:@"é"],
                   "taken out of its window, it is asked and told and keeps its text (R40-remove)");
    [t.window close];
}

static void an_owner_refuses(void) {
    TestNames *t = [TestNames new];
    [t.surface beginEditing:t.first];
    t.refusesBegin = YES;
    [t type:@"a"];
    SLIM_CHECK_MSG([t said:@"begin?"] && [t.editor.string isEqualToString:@"first"], "a refused begin refuses the change");
    t.refusesBegin = NO;
    [t type:@"a"];
    [t.log removeAllObjects];
    t.refusesEnd = YES;
    NSRange caret = NSMakeRange(1, 0);
    SLIM_CHECK_MSG(![t.window makeFirstResponder:t.outside] && [t said:@"end?"],
                   "a refused end is asked once and keeps the keyboard (R40-refuse)");
    [t command:@selector(insertTab:)];
    SLIM_CHECK_MSG([t said:@"insertTab:,end?"], "Tab does nothing (R40-refuse)");
    [t command:@selector(insertNewline:)];
    SLIM_CHECK_MSG([t said:@"insertNewline:,end?"], "nor Return (R40-refuse)");
    [t click:[t middleOf:2] clicks:1];
    SLIM_CHECK_MSG([t said:@"end?"] && t.list.selected == -1, "nor a click on a row, which is not selected (R40-refuse)");
    t.rename.row = 1;
    SLIM_CHECK_MSG(![t.surface beginEditing:t.rename] && [t said:@"end?"], "nor beginning another field (R40-refuse)");
    [t.first selectText:nil];
    SLIM_CHECK_MSG([t said:@"end?"] && t.surface.editedField == t.first && t.window.firstResponder == t.editor &&
                       NSEqualRanges(t.editor.selectedRange, caret) && [t.editor.string isEqualToString:@"a"],
                   "and the edit is as it was (R40-refuse)");
    t.refusesEnd = NO;
    [t.first selectText:nil];
    SLIM_CHECK_MSG([t said:@"end?,ended other,action"] && [t editsAllOf:t.first],
                   "allowed, selectText: ends the edit and begins another, all selected (R38-tab)");
    [t.window close];
}

/* The edit an owner begins as another ends is the one that stands: beginning
 * the next field is refused, and leaves no second clip view over the page. */
static void an_owner_begins_again_as_an_edit_ends(void) {
    TestNames *t = [TestNames new];
    t.rename.row = 1;
    [t.surface beginEditing:t.first];
    [t type:@"bad"];
    t.insists = YES;
    BOOL began = [t.surface beginEditing:t.rename];
    SLIM_CHECK_MSG(!began && [t editsAllOf:t.first], "the owner's own edit stands, and the other is not begun");
    SLIM_CHECK_MSG(t.container.subviews.count == 2, "with one clip view over the slak view");
    t.insists = NO;
    SLIM_CHECK_MSG([t.surface beginEditing:t.rename] && [t editsAllOf:t.rename] && t.container.subviews.count == 2,
                   "let go, the other field is edited");
    SLIM_CHECK_MSG([t.surface endEditing] && t.container.subviews.count == 1, "and nothing is left after it");
    [t.window close];
}

static void commands_are_offered(void) {
    TestNames *t = [TestNames new];
    [t.first selectText:nil];
    SLIM_CHECK_MSG([t editsAllOf:t.first], "selectText: arrives with everything selected (R38-tab)");
    [t command:@selector(moveRight:)];
    SLIM_CHECK_MSG([t said:@"moveRight:"] && t.editor.selectedRange.location == 5, "a command left alone is the editor's");
    [t command:@selector(cancelOperation:)];
    SLIM_CHECK_MSG([t said:@"cancelOperation:,cancel:"] && t.editor,
                   "Escape is offered twice, and does nothing by itself (R39-keys)");
    [t openRow:3];
    [t.log removeAllObjects];
    [t command:@selector(cancelOperation:)];
    SLIM_CHECK_MSG([t said:@"cancelOperation:"] && !t.editor, "and once when it is taken");
    [t.window close];
}

#pragma mark - A rename in a list

static void a_rename_opens_and_return_keeps_it(void) {
    TestNames *t = [TestNames new];
    SLIM_CHECK_MSG(t.rename.row == -1 && ![t.surface beginEditing:t.rename], "in no row there is nothing to edit");
    [t scrollTo:600];
    [t click:[t middleOf:22] clicks:1];
    [t click:[t middleOf:22] clicks:2];
    if (t.list.selected != 22) {
        slim_test_skip("the event queue does not serve a posted click here");
        [t.window close];
        return;
    }
    SLIM_CHECK_MSG([t editsAllOf:t.rename] && t.rename.row == 22 && [t.editor.string isEqualToString:@"name 22"],
                   "a double click opens the row's name, all selected");
    SLIM_CHECK_MSG([t editorIsOver:22], "the editor stands in the row");
    SLIM_CHECK_MSG([t row:22 draws:t.rename.partId] && ![t row:21 draws:t.rename.partId],
                   "the row draws the field's box, and no other row does");
    [t.log removeAllObjects];
    [t type:@"new name"];
    [t command:@selector(insertNewline:)];
    SLIM_CHECK_MSG([t said:@"begin?,began,changed,insertNewline:,end?,ended return,action"], "Return ends it");
    SLIM_CHECK_MSG([t.names[22] isEqualToString:@"new name"] && [t isClosed],
                   "the name is kept, the field is gone and the list has the keyboard");
    SLIM_CHECK_MSG(![t row:22 draws:t.rename.partId], "and the row draws no field");
    SLIM_CHECK_MSG(t.list.selected == 22 && t.scrollView.contentView.bounds.origin.y == 600,
                   "with the selection and the scroll where they were");
    [t.window close];
}

static void a_click_away_keeps_a_rename(void) {
    TestNames *t = [TestNames new];
    [t openRow:2];
    [t type:@"two"];
    [t click:[t middleOf:4] clicks:1];
    SLIM_CHECK_MSG([t.names[2] isEqualToString:@"two"] && [t isClosed] && t.list.selected == 4,
                   "a click on another row keeps the name and selects the row");
    [t openRow:4];
    [t type:@"four"];
    [t click:[t middleOf:4] clicks:1];
    SLIM_CHECK_MSG([t.names[4] isEqualToString:@"four"] && [t isClosed], "one beside the field, in its own row, too");
    [t openRow:5];
    [t type:@"five"];
    [t.window makeFirstResponder:t.outside];
    SLIM_CHECK_MSG([t.names[5] isEqualToString:@"five"] && !t.editor && t.rename.row == -1 &&
                       t.window.firstResponder == t.outside,
                   "and the keyboard going elsewhere, where it stays");
    [t openRow:6];
    [t type:@"six"];
    [t openRow:7];
    SLIM_CHECK_MSG([t.names[6] isEqualToString:@"six"] && [t.names[7] isEqualToString:@"name 7"] &&
                       [t editsAllOf:t.rename] && [t editorIsOver:7],
                   "opening a second rename keeps the first");
    [t.window close];
}

static void escape_cancels_a_rename(void) {
    TestNames *t = [TestNames new];
    [t openRow:2];
    [t type:@"two"];
    [t.log removeAllObjects];
    [t command:@selector(cancelOperation:)];
    SLIM_CHECK_MSG([t said:@"cancelOperation:"], "Escape is the owner's and tells no end");
    SLIM_CHECK_MSG([t.names[2] isEqualToString:@"name 2"] && [t.rename.stringValue isEqualToString:@"name 2"],
                   "the old name stands");
    SLIM_CHECK_MSG([t isClosed] && ![t row:2 draws:t.rename.partId], "and the list has the keyboard");
    [t openRow:2];
    SLIM_CHECK_MSG([t editsAllOf:t.rename] && [t.editor.string isEqualToString:@"name 2"], "it opens again");
    [t.window close];
}

static void a_rename_goes_with_its_row(void) {
    TestNames *t = [TestNames new];
    [t openRow:3];
    [t type:@"three"];
    [t.names insertObject:@"new" atIndex:0];
    [t.list insertRowsAtIndexes:[NSIndexSet indexSetWithIndex:0]];
    SLIM_CHECK_MSG(t.rename.row == 4 && [t editorIsOver:4] && [t row:4 draws:t.rename.partId],
                   "a row put in above carries the field and its editor down");
    [t.names removeObjectAtIndex:1];
    [t.list removeRowsAtIndexes:[NSIndexSet indexSetWithIndex:1] withAnimation:SlakRowAnimationFade];
    SLIM_CHECK_MSG(t.rename.row == 3 && [t editorIsOver:3] && t.surface.editedField == t.rename,
                   "one taken out carries them up");
    [t scrollTo:1500];
    [t type:@"!"];
    SLIM_CHECK_MSG(t.surface.editedField == t.rename && [t.rename.stringValue isEqualToString:@"three!"],
                   "with its row out of sight the edit goes on");
    [t command:@selector(insertNewline:)];
    SLIM_CHECK_MSG([t.names[3] isEqualToString:@"three!"] && [t isClosed], "and Return keeps the name");

    [t scrollTo:0];
    [t openRow:3];
    [t type:@"gone"];
    [t.log removeAllObjects];
    NSArray *left = [t.names copy];
    [t.names removeObjectAtIndex:3];
    [t.list removeRowsAtIndexes:[NSIndexSet indexSetWithIndex:3]];
    SLIM_CHECK_MSG([t said:@"end?,ended other,action"] && [t isClosed], "its own row taken out ends the edit");
    SLIM_CHECK_MSG([t.names[3] isEqualToString:left[4]] && [t.endedWith isEqualToString:@"gone"],
                   "and the row that takes its place is not renamed");

    [t openRow:5];
    [t.log removeAllObjects];
    [t.list reloadData];
    SLIM_CHECK_MSG([t said:@"ended other,action"] && [t isClosed], "a reload ends an edit in a row at once");
    [t.window close];
}

const slim_test_case slak_field_delegate_tests[] = {
    {"slak field: the moments come in the native order", the_moments_come_in_the_native_order},
    {"slak field: an undo, an owner's string and a dropped edit tell nothing", quiet_changes_tell_nothing},
    {"slak field: an owner refuses a begin and an end", an_owner_refuses},
    {"slak field: an owner begins again as an edit ends", an_owner_begins_again_as_an_edit_ends},
    {"slak field: each command is offered first", commands_are_offered},
    {"slak rename: a double click opens it and Return keeps it", a_rename_opens_and_return_keeps_it},
    {"slak rename: a click away keeps it", a_click_away_keeps_a_rename},
    {"slak rename: Escape cancels it", escape_cancels_a_rename},
    {"slak rename: it goes with its row", a_rename_goes_with_its_row},
    {NULL, NULL},
};
