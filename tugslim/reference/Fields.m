/*
 * Fields.m — the reference window's text fields, and the menu that does to
 * them what an owner would.
 *
 * Each field is an `NSTextField` as `+textFieldWithString:` makes one, edited
 * by the window's own field editor, neither changed. The field logs what it
 * is asked, its delegate what it is told, and a sampler writes a `state
 * fields` line whenever the edit differs from the last line: which field is
 * edited, its text, its selection, its marked text, how far its line is
 * scrolled and whether there is anything to undo. What a field draws is
 * written only when the Look item asks, as the columns its ink spans and a
 * signature, which tell a placeholder from none and a line shown from its
 * start from one shown scrolled.
 */
#import "Reference.h"

#include <math.h>

#define CALL(who, ...) slak_trace(SLAK_TRACE_CALL, who, __VA_ARGS__)
#define STATE(who, ...) slak_trace(SLAK_TRACE_STATE, who, __VA_ARGS__)
#define ACTION(who, ...) slak_trace(SLAK_TRACE_ACTION, who, __VA_ARGS__)
#define DELEGATE(who, ...) slak_trace(SLAK_TRACE_DELEGATE, who, __VA_ARGS__)

BOOL RefFieldsOn(void) {
    return getenv("SLIM_READING_FIELDS") != NULL;
}

static const char *YesNo(BOOL value) {
    return value ? "YES" : "NO";
}

/* A string on one line, its breaks and tabs spelled out. */
static NSString *Spelled(NSString *text) {
    text = [text stringByReplacingOccurrencesOfString:@"\n" withString:@"\\n"];
    text = [text stringByReplacingOccurrencesOfString:@"\r" withString:@"\\r"];
    text = [text stringByReplacingOccurrencesOfString:@"\u2028" withString:@"\\u2028"];
    return [text stringByReplacingOccurrencesOfString:@"\t" withString:@"\\t"];
}

static NSString *Movement(NSNotification *note) {
    NSNumber *movement = note.userInfo[NSTextMovementUserInfoKey];
    if (!movement) {
        return @"absent";
    }
    switch ((NSTextMovement)movement.integerValue) {
    case NSTextMovementReturn:
        return @"return";
    case NSTextMovementTab:
        return @"tab";
    case NSTextMovementBacktab:
        return @"backtab";
    case NSTextMovementLeft:
        return @"left";
    case NSTextMovementRight:
        return @"right";
    case NSTextMovementUp:
        return @"up";
    case NSTextMovementDown:
        return @"down";
    case NSTextMovementCancel:
        return @"cancel";
    case NSTextMovementOther:
        return @"other";
    }
    return movement.stringValue;
}

/* Set from the menu: the delegate refuses an edit's end, and the editor's
 * delegate answers nil when asked for a context menu. */
static BOOL gRefuseEnd;
static BOOL gRefuseMenu;

@interface RefField : NSTextField
@property(nonatomic, copy) NSString *name;
@end

@implementation RefField

#define WHO self.name.UTF8String

- (void)mouseDown:(NSEvent *)event {
    CALL(WHO, @"mouseDown: enter clicks=%ld", (long)event.clickCount);
    [super mouseDown:event];
    CALL(WHO, @"mouseDown: return");
}

- (void)rightMouseDown:(NSEvent *)event {
    CALL(WHO, @"rightMouseDown: enter");
    [super rightMouseDown:event];
    CALL(WHO, @"rightMouseDown: return");
}

- (BOOL)becomeFirstResponder {
    CALL(WHO, @"becomeFirstResponder enter");
    BOOL became = [super becomeFirstResponder];
    CALL(WHO, @"becomeFirstResponder -> %s firstResponder=%s", YesNo(became), RefName(self.window.firstResponder));
    return became;
}

- (BOOL)resignFirstResponder {
    BOOL resigned = [super resignFirstResponder];
    CALL(WHO, @"resignFirstResponder -> %s", YesNo(resigned));
    return resigned;
}

- (void)selectText:(id)sender {
    CALL(WHO, @"selectText: enter sender=%s", RefName(sender));
    [super selectText:sender];
    CALL(WHO, @"selectText: return");
}

- (BOOL)abortEditing {
    BOOL aborted = [super abortEditing];
    CALL(WHO, @"abortEditing -> %s", YesNo(aborted));
    return aborted;
}

- (BOOL)textShouldBeginEditing:(NSText *)text {
    BOOL should = [super textShouldBeginEditing:text];
    CALL(WHO, @"textShouldBeginEditing: -> %s", YesNo(should));
    return should;
}

- (void)textDidBeginEditing:(NSNotification *)note {
    CALL(WHO, @"textDidBeginEditing: enter");
    [super textDidBeginEditing:note];
    CALL(WHO, @"textDidBeginEditing: return");
}

- (void)textDidChange:(NSNotification *)note {
    CALL(WHO, @"textDidChange: enter");
    [super textDidChange:note];
    CALL(WHO, @"textDidChange: return");
}

- (BOOL)textShouldEndEditing:(NSText *)text {
    BOOL should = [super textShouldEndEditing:text];
    CALL(WHO, @"textShouldEndEditing: -> %s", YesNo(should));
    return should;
}

- (void)textDidEndEditing:(NSNotification *)note {
    CALL(WHO, @"textDidEndEditing: enter movement=%@ firstResponder=%s", Movement(note),
         RefName(self.window.firstResponder));
    [super textDidEndEditing:note];
    CALL(WHO, @"textDidEndEditing: return firstResponder=%s", RefName(self.window.firstResponder));
}

/* The field is its editor's delegate, so this is where the editor asks. */
- (nullable NSMenu *)textView:(NSTextView *)view
                         menu:(NSMenu *)menu
                     forEvent:(NSEvent *)event
                      atIndex:(NSUInteger)index {
    (void)view;
    (void)event;
    CALL(WHO, @"textView:menu:forEvent:atIndex: items=%ld index=%lu -> %s", (long)menu.numberOfItems,
         (unsigned long)index, gRefuseMenu ? "nil" : "menu");
    return gRefuseMenu ? nil : menu;
}

@end

@interface RefFieldOwner : NSObject <NSTextFieldDelegate>
@property(nonatomic, weak) RefOwner *owner;
@property(nonatomic) NSArray<RefField *> *fields;
@property(nonatomic) NSMutableDictionary<NSString *, NSNumber *> *restLooks;
@property(nonatomic) NSTimer *timer;
@property(nonatomic, copy) NSString *lastEdit;
@property(nonatomic, copy) NSString *lastValues;
@property(nonatomic) int lastCursor;
@end

/* Made by the first to want it, the menu or the window, and kept for the run. */
static RefFieldOwner *gFields;

static RefFieldOwner *Fields(void) {
    if (!gFields) {
        gFields = [RefFieldOwner new];
        gFields.restLooks = [NSMutableDictionary dictionary];
    }
    return gFields;
}

@implementation RefFieldOwner

- (RefField *)named:(NSString *)name {
    for (RefField *field in _fields) {
        if ([field.name isEqualToString:name]) {
            return field;
        }
    }
    return nil;
}

#pragma mark What the delegate is told

- (BOOL)control:(NSControl *)control textShouldBeginEditing:(NSText *)editor {
    (void)editor;
    DELEGATE(RefName(control), @"control:textShouldBeginEditing: -> YES");
    return YES;
}

- (void)controlTextDidBeginEditing:(NSNotification *)note {
    DELEGATE(RefName(note.object), @"controlTextDidBeginEditing:");
}

- (void)controlTextDidChange:(NSNotification *)note {
    DELEGATE(RefName(note.object), @"controlTextDidChange:");
}

- (BOOL)control:(NSControl *)control textShouldEndEditing:(NSText *)editor {
    DELEGATE(RefName(control), @"control:textShouldEndEditing: text='%@' -> %s", Spelled(editor.string),
             YesNo(!gRefuseEnd));
    return !gRefuseEnd;
}

- (void)controlTextDidEndEditing:(NSNotification *)note {
    DELEGATE(RefName(note.object), @"controlTextDidEndEditing: movement=%@", Movement(note));
}

- (BOOL)control:(NSControl *)control textView:(NSTextView *)editor doCommandBySelector:(SEL)command {
    (void)editor;
    DELEGATE(RefName(control), @"control:textView:doCommandBySelector: %@ -> NO", NSStringFromSelector(command));
    return NO;
}

- (void)fieldAction:(id)sender {
    ACTION("owner", @"fieldAction: sender=%s", RefName(sender));
}

- (void)menuTracking:(NSNotification *)note {
    BOOL bar = note.object == NSApp.mainMenu;
    slak_trace(SLAK_TRACE_NOTE, bar ? "menubar" : "contextmenu", @"%@ items=%ld", note.name,
               (long)((NSMenu *)note.object).numberOfItems);
}

#pragma mark Samples

- (void)sample {
    NSWindow *window = _owner.window;
    if (!window) {
        return;
    }
    RefField *edited = nil;
    NSMutableString *values = [NSMutableString string];
    for (RefField *field in _fields) {
        /* Asking a field its value while it is edited validates the edit,
         * so the edited one is not asked. */
        if (field.currentEditor) {
            edited = field;
            [values appendFormat:@" %@=(edited)", field.name];
        } else {
            [values appendFormat:@" %@='%@'", field.name, Spelled(field.stringValue)];
        }
    }
    NSString *edit = @"editing=none";
    if (edited) {
        NSTextView *editor = (NSTextView *)edited.currentEditor;
        NSRange selected = editor.selectedRange, marked = editor.markedRange;
        edit = [NSString
            stringWithFormat:@"editing=%@ text='%@' selection=%lu+%lu marked=%@ clipX=%.1f typing=%s", edited.name,
                             Spelled(editor.string), (unsigned long)selected.location, (unsigned long)selected.length,
                             marked.location == NSNotFound || !marked.length
                                 ? @"none"
                                 : [NSString stringWithFormat:@"%lu+%lu", (unsigned long)marked.location,
                                                              (unsigned long)marked.length],
                             editor.superview.bounds.origin.x, YesNo(editor.allowsUndo)];
    }
    /* An edit's undo is asked of its editor, whose manager is its own. */
    NSUndoManager *undo = edited ? edited.currentEditor.undoManager : window.undoManager;
    edit = [edit stringByAppendingFormat:@" firstResponder=%s canUndo=%s canRedo=%s", RefName(window.firstResponder),
                                         YesNo(undo.canUndo), YesNo(undo.canRedo)];
    if (![edit isEqualToString:_lastEdit]) {
        _lastEdit = edit;
        STATE("fields", @"%@", edit);
    }
    if (![values isEqualToString:_lastValues]) {
        _lastValues = values;
        STATE("fields", @"values%@", values);
    }
    int cursor = NSCursor.currentCursor == NSCursor.IBeamCursor ? 2
                 : NSCursor.currentCursor == NSCursor.arrowCursor ? 1
                                                                  : 3;
    if (cursor != _lastCursor) {
        _lastCursor = cursor;
        RefField *first = [self named:@"first"];
        NSPoint at = [first convertPoint:window.mouseLocationOutsideOfEventStream fromView:nil];
        STATE("cursor", @"%s at first+%.1f,%.1f of %.0fx%.0f",
              cursor == 2 ? "ibeam" : cursor == 1 ? "arrow" : "other", at.x, at.y, first.bounds.size.width,
              first.bounds.size.height);
    }
}

/* What each field draws: the columns between its bezel's edges whose pixels
 * differ from one another down the column, first and last, in points, and a
 * signature of all of it against the one it drew at rest. */
- (void)look {
    for (RefField *field in _fields) {
        NSBitmapImageRep *rep = [field bitmapImageRepForCachingDisplayInRect:field.bounds];
        [field cacheDisplayInRect:field.bounds toBitmapImageRep:rep];
        CGFloat scale = rep.pixelsWide / field.bounds.size.width;
        NSInteger inset = (NSInteger)(5 * scale), left = -1, right = -1;
        uint32_t hash = 2166136261u;
        NSInteger pixel = rep.bitsPerPixel / 8;
        for (NSInteger x = inset; x < rep.pixelsWide - inset; x++) {
            const unsigned char *top = rep.bitmapData + inset * rep.bytesPerRow + x * pixel;
            BOOL ink = NO;
            for (NSInteger y = inset; y < rep.pixelsHigh - inset; y++) {
                const unsigned char *here = rep.bitmapData + y * rep.bytesPerRow + x * pixel;
                for (NSInteger b = 0; b < pixel; b++) {
                    ink = ink || abs((int)here[b] - (int)top[b]) > 24;
                    hash = (hash ^ here[b]) * 16777619u;
                }
            }
            if (ink) {
                left = left < 0 ? x : left;
                right = x;
            }
        }
        NSNumber *rest = _restLooks[field.name];
        if (!rest) {
            _restLooks[field.name] = rest = @(hash);
        }
        slak_trace(SLAK_TRACE_LOOK, field.name.UTF8String, @"%s sig=%08x ink=%.1f..%.1f",
                   rest.unsignedIntValue == hash ? "rest" : "changed", hash, left / scale, right / scale);
    }
}

#pragma mark The Fields menu

- (void)said:(NSString *)what {
    CALL("menu", @"%@", what);
}

- (void)look:(id)sender {
    (void)sender;
    [self said:@"Look"];
    [self look];
}
- (void)selectFirst:(id)sender {
    [self said:@"selectText: first"];
    [[self named:@"first"] selectText:sender];
}
- (void)endEditing:(id)sender {
    (void)sender;
    [self said:@"makeFirstResponder: nil"];
    [_owner.window makeFirstResponder:nil];
}
- (void)disableFirst:(id)sender {
    (void)sender;
    [self said:@"first.enabled = NO"];
    [self named:@"first"].enabled = NO;
}
- (void)hideFirst:(id)sender {
    (void)sender;
    [self said:@"first.hidden = YES"];
    [self named:@"first"].hidden = YES;
}
- (void)removeFirst:(id)sender {
    (void)sender;
    [self said:@"first removeFromSuperview"];
    [[self named:@"first"] removeFromSuperview];
}
- (void)setFirst:(id)sender {
    (void)sender;
    [self said:@"first.stringValue = 'set'"];
    [self named:@"first"].stringValue = @"set";
}
- (void)refuseEnd:(id)sender {
    (void)sender;
    gRefuseEnd = !gRefuseEnd;
    [self said:gRefuseEnd ? @"the end is refused" : @"the end is allowed"];
}
- (void)refuseMenu:(id)sender {
    (void)sender;
    gRefuseMenu = !gRefuseMenu;
    [self said:gRefuseMenu ? @"the context menu is refused" : @"the context menu is allowed"];
}
- (void)copyLines:(id)sender {
    (void)sender;
    [self said:@"pasteboard = 'one\\ntwo\\r\\nthree\\tfour\\n'"];
    [NSPasteboard.generalPasteboard clearContents];
    [NSPasteboard.generalPasteboard setString:@"one\ntwo\r\nthree\tfour\n" forType:NSPasteboardTypeString];
}

@end

const char *RefFieldName(id object) {
    if ([object isKindOfClass:RefField.class]) {
        return ((RefField *)object).name.UTF8String;
    }
    if ([object isKindOfClass:NSTextView.class] && ((NSTextView *)object).isFieldEditor) {
        return "editor";
    }
    return NULL;
}

@implementation RefOwner (Fields)

- (NSRect)fieldsScrollFrame {
    return NSMakeRect(20, 20, 420, 290);
}

- (void)buildFields {
    struct {
        NSString *name, *text;
        CGFloat y, width;
    } rows[] = {
        {@"first", @"alpha beta gamma", 506, 200},
        {@"second", @"delta epsilon", 470, 200},
        {@"long", @"the quick brown fox jumps over the lazy dog and runs on", 434, 160},
        {@"empty", @"", 398, 200},
        {@"locked", @"read only text", 362, 200},
    };
    Fields().owner = self;
    NSMutableArray<RefField *> *fields = [NSMutableArray array];
    for (size_t i = 0; i < sizeof rows / sizeof rows[0]; i++) {
        RefField *field = [RefField textFieldWithString:rows[i].text];
        field.name = rows[i].name;
        field.frame = NSMakeRect(20, rows[i].y, rows[i].width, 24);
        field.autoresizingMask = NSViewMinYMargin;
        field.placeholderString = [field.name isEqualToString:@"empty"] ? @"A placeholder" : nil;
        field.delegate = gFields;
        field.target = gFields;
        field.action = @selector(fieldAction:);
        [self.window.contentView addSubview:field];
        [fields addObject:field];
    }
    fields[4].editable = NO;
    fields[4].selectable = YES;
    gFields.fields = fields;

    self.table.nextKeyView = fields[0];
    for (NSUInteger i = 0; i + 1 < fields.count; i++) {
        fields[i].nextKeyView = fields[i + 1];
    }
    fields.lastObject.nextKeyView = self.button;

    for (NSNotificationName name in @[ NSMenuDidBeginTrackingNotification, NSMenuDidEndTrackingNotification ]) {
        [NSNotificationCenter.defaultCenter addObserver:gFields
                                               selector:@selector(menuTracking:)
                                                   name:name
                                                 object:nil];
    }
    for (RefField *field in fields) {
        NSTextFieldCell *cell = field.cell;
        STATE(field.name.UTF8String, @"class=%@ singleLine=%s scrollable=%s wraps=%s lineBreak=%lu sendsOnEnd=%s undo=%s "
                             @"acceptsFirstResponder=%s canBecomeKeyView=%s",
              cell.className, YesNo(cell.usesSingleLineMode), YesNo(cell.scrollable), YesNo(cell.wraps),
              (unsigned long)cell.lineBreakMode, YesNo(cell.sendsActionOnEndEditing), YesNo(cell.allowsUndo),
              YesNo(field.acceptsFirstResponder), YesNo(field.canBecomeKeyView));
    }
    __weak RefFieldOwner *weakFields = gFields;
    gFields.timer = [NSTimer timerWithTimeInterval:0.01
                                           repeats:YES
                                             block:^(NSTimer *timer) {
                                               (void)timer;
                                               [weakFields sample];
                                             }];
    [NSRunLoop.mainRunLoop addTimer:gFields.timer forMode:NSRunLoopCommonModes];
}

- (void)addFieldParts:(NSMutableString *)lines {
    for (RefField *field in gFields.fields) {
        slak_parts_add(lines, field.name, field, field.bounds);
    }
}

- (void)addFieldMenus:(NSMenu *)bar edit:(NSMenu *)edit {
    NSUInteger at = 0;
    struct {
        NSString *title, *key;
        SEL action;
    } edits[] = {{@"Undo", @"z", @selector(undo:)},
                 {@"Redo", @"Z", @selector(redo:)},
                 {@"Cut", @"x", @selector(cut:)},
                 {@"Copy", @"c", @selector(copy:)},
                 {@"Paste", @"v", @selector(paste:)}};
    for (; at < sizeof edits / sizeof edits[0]; at++) {
        [edit insertItemWithTitle:edits[at].title
                           action:edits[at].action
                    keyEquivalent:edits[at].key
                          atIndex:(NSInteger)at];
    }
    NSMenuItem *item = [bar addItemWithTitle:@"Fields" action:nil keyEquivalent:@""];
    item.submenu = [[NSMenu alloc] initWithTitle:@"Fields"];
    struct {
        NSString *title;
        SEL action;
    } acts[] = {{@"Look", @selector(look:)},
                {@"Select first", @selector(selectFirst:)},
                {@"End editing", @selector(endEditing:)},
                {@"Set first", @selector(setFirst:)},
                {@"Disable first", @selector(disableFirst:)},
                {@"Hide first", @selector(hideFirst:)},
                {@"Remove first", @selector(removeFirst:)},
                {@"Refuse the end", @selector(refuseEnd:)},
                {@"Refuse the menu", @selector(refuseMenu:)},
                {@"Copy lines", @selector(copyLines:)}};
    for (size_t i = 0; i < sizeof acts / sizeof acts[0]; i++) {
        [item.submenu addItemWithTitle:acts[i].title action:acts[i].action keyEquivalent:@""].target = Fields();
    }
}

- (void)sampleFields {
    [gFields sample];
}

- (void)stopFields {
    [gFields.timer invalidate];
    [NSNotificationCenter.defaultCenter removeObserver:gFields];
}

@end
