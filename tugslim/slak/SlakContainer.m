/*
 * SlakContainer.m — the field editor's coming, following and going.
 */
#import "SlakContainer.h"

#import "SlakMenu.h"

#import "SlakMotion.h"
#import "SlimFonts.h"

#import <objc/runtime.h>

#include <math.h>
#include <string.h>

@interface SlakFieldEditor ()
@property(nonatomic, readwrite, weak, nullable) SlakContainer *container;
/* Whether the editor is inside its own giving up of the keyboard, where
 * its did-end notice comes before the giving up is done. */
@property(nonatomic) BOOL resigning;
/* Takes the type and the colours of `line`, for the text held and the text
 * typed next. Does nothing when it wears them already. */
- (void)wear:(const slim_text_field_line *)line;
/* Sets every one of the system's text features, on or off, so none is left
 * as the system or the edit before had it. */
- (void)takeFeatures:(SlakTextFeatures)features;
/* Stands the line's baseline at `start`, in the editor's own points. */
- (void)startLineAt:(NSPoint)start;
/* Puts the baseline back at its start after the text changed. */
- (void)settleBaseline;
/* Lets go of what an edit set, so the next begins with the system's own. */
- (void)undress;
@end

@interface SlakContainer () <NSTextViewDelegate>
- (void)editorResigned;
- (void)editorComposed;
- (void)editorUndid;
@end

static NSColor *ns_color(slim_color c) {
    return [NSColor colorWithSRGBRed:c.r green:c.g blue:c.b alpha:c.a];
}

static bool same_color(slim_color a, slim_color b) {
    return a.r == b.r && a.g == b.g && a.b == b.b && a.a == b.a;
}

/* Whether two lines are set in the same type and colours, wherever they
 * stand. */
static bool same_type(const slim_text_field_line *a, const slim_text_field_line *b) {
    return a->family && b->family && strcmp(a->family, b->family) == 0 && a->size == b->size &&
           a->weight == b->weight && a->tracking == b->tracking && same_color(a->ink, b->ink) &&
           same_color(a->selection, b->selection) && same_color(a->selection_ink, b->selection_ink);
}

/* Reads every point of a press at the height of the line, wherever in the
 * field or past it the pointer is. Slak's field is taller than its line, and
 * the text system reads a point just above the glyphs as before all the text
 * and one just below as past it, so a click near the field's edge would
 * select everything on its side of the caret. */
@interface SlakLineNavigation : NSTextSelectionNavigation
@end

@implementation SlakLineNavigation
- (NSArray<NSTextSelection *> *)textSelectionsInteractingAtPoint:(CGPoint)point
                                             inContainerAtLocation:(id<NSTextLocation>)location
                                                           anchors:(NSArray<NSTextSelection *> *)anchors
                                                         modifiers:(NSTextSelectionNavigationModifier)modifiers
                                                         selecting:(BOOL)selecting
                                                            bounds:(CGRect)bounds {
    NSTextLayoutManager *layout = (NSTextLayoutManager *)self.textSelectionDataSource;
    NSTextLayoutFragment *first = [layout textLayoutFragmentForLocation:layout.documentRange.location];
    NSTextLineFragment *line = first.textLineFragments.firstObject;
    if (line) {
        point.y = first.layoutFragmentFrame.origin.y + CGRectGetMidY(line.typographicBounds);
    }
    return [super textSelectionsInteractingAtPoint:point
                             inContainerAtLocation:location
                                           anchors:anchors
                                         modifiers:modifiers
                                         selecting:selecting
                                            bounds:bounds];
}
@end

@implementation SlakFieldEditor {
    /* What the editor wears; no family when it wears nothing. */
    slim_text_field_line _line;
    /* Where the baseline starts, and the container's origin that puts it
     * there. */
    NSPoint _start, _origin;
    /* What the edit under way can undo, let go as it ends. */
    NSUndoManager *_undo;
    BOOL _accentPopup;
}

+ (SlakFieldEditor *)editorForWindow:(NSWindow *)window {
    static const char key;
    SlakFieldEditor *editor = objc_getAssociatedObject(window, &key);
    if (!editor) {
        editor = [self fieldEditor];
        editor.fieldEditor = YES;
        editor.richText = NO;
        editor.drawsBackground = NO;
        editor.focusRingType = NSFocusRingTypeNone;
        editor.allowsUndo = YES;
        editor->_undo = [NSUndoManager new];
        /* An undo changes the text without a word to the delegate. */
        for (NSNotificationName name in @[ NSUndoManagerDidUndoChangeNotification, NSUndoManagerDidRedoChangeNotification ]) {
            [NSNotificationCenter.defaultCenter addObserver:editor
                                                   selector:@selector(undid:)
                                                       name:name
                                                     object:editor->_undo];
        }
        /* One line, as wide as its text, under a clip as wide as its field. */
        editor.autoresizingMask = NSViewNotSizable;
        editor.horizontallyResizable = YES;
        editor.verticallyResizable = NO;
        /* Room past the line's end for the caret, which the clip would cut.
         * Where the line starts is `textContainerOrigin`'s to say. */
        editor.textContainerInset = NSMakeSize(1, 0);
        editor.textContainer.lineFragmentPadding = 0;
        editor.textContainer.widthTracksTextView = NO;
        editor.textContainer.heightTracksTextView = NO;
        editor.textContainer.size = NSMakeSize(CGFLOAT_MAX, CGFLOAT_MAX);
        NSTextLayoutManager *layout = editor.textLayoutManager;
        layout.textSelectionNavigation = [[SlakLineNavigation alloc] initWithDataSource:layout];
        objc_setAssociatedObject(window, &key, editor, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    return editor;
}

- (void)wear:(const slim_text_field_line *)line {
    if (same_type(line, &_line)) {
        return;
    }
    _line = *line;
    [self appearFor:line->selection_ink];
    NSFont *font = (__bridge NSFont *)SlimFontResolve(line->family, line->weight, line->size);
    NSMutableDictionary<NSAttributedStringKey, id> *type = [NSMutableDictionary dictionary];
    type[NSFontAttributeName] = font;
    type[NSForegroundColorAttributeName] = ns_color(line->ink);
    if (line->tracking != 0) {
        /* Spaced text is set without its ligatures, as SlimLineCreate sets it. */
        type[NSKernAttributeName] = @(line->tracking);
        type[NSLigatureAttributeName] = @0;
    }
    NSTextStorage *storage = self.textStorage;
    [storage setAttributes:type range:NSMakeRange(0, storage.length)];
    self.typingAttributes = type;
    self.insertionPointColor = ns_color(line->ink);
    self.selectedTextAttributes = @{
        NSBackgroundColorAttributeName : ns_color(line->selection),
        NSForegroundColorAttributeName : ns_color(line->selection_ink),
    };
}

/* In a window that is not key AppKit paints a selection its own grey, light or
 * dark by the view's appearance, and leaves the ink as it was given. The
 * theme's ink says which grey it can be read on, whatever the system's
 * appearance is. */
- (void)appearFor:(slim_color)ink {
    BOOL light = 0.2126f * ink.r + 0.7152f * ink.g + 0.0722f * ink.b > 0.5f;
    self.appearance = [NSAppearance appearanceNamed:light ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua];
}

- (void)takeFeatures:(SlakTextFeatures)features {
    self.continuousSpellCheckingEnabled = (features & SlakTextContinuousSpellChecking) != 0;
    self.grammarCheckingEnabled = (features & SlakTextGrammarChecking) != 0;
    self.automaticSpellingCorrectionEnabled = (features & SlakTextSpellingCorrection) != 0;
    self.automaticQuoteSubstitutionEnabled = (features & SlakTextQuoteSubstitution) != 0;
    self.automaticDashSubstitutionEnabled = (features & SlakTextDashSubstitution) != 0;
    self.automaticTextReplacementEnabled = (features & SlakTextReplacement) != 0;
    self.automaticLinkDetectionEnabled = (features & SlakTextLinkDetection) != 0;
    self.automaticDataDetectionEnabled = (features & SlakTextDataDetection) != 0;
    self.smartInsertDeleteEnabled = (features & SlakTextSmartInsertDelete) != 0;
    self.automaticTextCompletionEnabled = (features & SlakTextCompletion) != 0;
    self.inlinePredictionType =
        features & SlakTextInlinePrediction ? NSTextInputTraitTypeYes : NSTextInputTraitTypeNo;
    self.mathExpressionCompletionType =
        features & SlakTextMathCompletion ? NSTextInputTraitTypeYes : NSTextInputTraitTypeNo;
    self.writingToolsBehavior =
        features & SlakTextWritingTools ? NSWritingToolsBehaviorComplete : NSWritingToolsBehaviorNone;
    _accentPopup = (features & SlakTextAccentPopup) != 0;
}

/* Whether a held key's repeat types its letter again. The accent popup has no
 * setting on a text view, only one for the whole app; it opens on the first
 * repeat the input method is given (R41-hold), so with the popup off a repeat
 * goes round the input method and is typed. Only a key a keyboard layout
 * makes a letter of does: a command, a function key, an Option chord, which
 * may be bound to a command, and anything under a true input method go on as
 * they were. */
- (BOOL)retypes:(NSEvent *)event {
    NSEventModifierFlags chord = NSEventModifierFlagCommand | NSEventModifierFlagControl | NSEventModifierFlagOption;
    if (_accentPopup || !self.editable || !event.isARepeat || (event.modifierFlags & chord) || self.hasMarkedText) {
        return NO;
    }
    NSString *typed = event.characters;
    unichar first = typed.length ? [typed characterAtIndex:0] : 0;
    if ([NSCharacterSet.controlCharacterSet characterIsMember:first] || (first >= 0xF700 && first <= 0xF8FF)) {
        return NO;
    }
    NSString *source = self.inputContext.selectedKeyboardInputSource;
    return ![source localizedCaseInsensitiveContainsString:@".inputmethod."];
}

- (void)keyDown:(NSEvent *)event {
    if ([self retypes:event]) {
        [self insertText:event.characters replacementRange:NSMakeRange(NSNotFound, 0)];
        return;
    }
    [super keyDown:event];
}

- (void)undress {
    if (!_line.family) {
        return;
    }
    memset(&_line, 0, sizeof _line);
    _start = _origin = NSZeroPoint;
    [self invalidateTextContainerOrigin];
    self.typingAttributes = @{};
    self.appearance = nil;
    self.insertionPointColor = NSColor.textInsertionPointColor;
    self.selectedTextAttributes = @{
        NSBackgroundColorAttributeName : NSColor.selectedTextBackgroundColor,
        NSForegroundColorAttributeName : NSColor.selectedTextColor,
    };
}

- (void)startLineAt:(NSPoint)start {
    _start = start;
    [self settleBaseline];
}

/* The baseline's place in the text container follows the tallest font in the
 * line, so a character from a fallback font moves it; the container is moved
 * the other way, and the line stays where slak draws it. */
- (void)settleBaseline {
    if (!_line.family) {
        return;
    }
    CTFontRef font = SlimFontResolve(_line.family, _line.weight, _line.size);
    __block CGFloat baseline = ceil(CTFontGetAscent(font));
    [self.textLayoutManager
        enumerateTextLayoutFragmentsFromLocation:nil
                                         options:NSTextLayoutFragmentEnumerationOptionsEnsuresLayout
                                      usingBlock:^BOOL(NSTextLayoutFragment *fragment) {
                                        NSTextLineFragment *first = fragment.textLineFragments.firstObject;
                                        if (first) {
                                            baseline = fragment.layoutFragmentFrame.origin.y +
                                                       first.typographicBounds.origin.y + first.glyphOrigin.y;
                                        }
                                        return NO;
                                      }];
    NSPoint origin = NSMakePoint(_start.x, _start.y - baseline);
    if (!NSEqualPoints(origin, _origin)) {
        _origin = origin;
        [self invalidateTextContainerOrigin];
        self.needsLayout = YES;
        self.needsDisplay = YES;
    }
}

- (NSPoint)textContainerOrigin {
    return _line.family ? _origin : [super textContainerOrigin];
}

- (void)didChangeText {
    [self settleBaseline];
    [super didChangeText];
}

- (void)setMarkedText:(id)string selectedRange:(NSRange)selected replacementRange:(NSRange)replaced {
    [super setMarkedText:string selectedRange:selected replacementRange:replaced];
    [self settleBaseline];
    [self.container editorComposed];
}

- (void)unmarkText {
    [super unmarkText];
    [self.container editorComposed];
}


/* An edit's own, so nothing it did can be undone after it or in the next
 * field (R41-undo). */
- (NSUndoManager *)undoManager {
    return _undo;
}

/* Undo and Redo climb from the first responder, and no view answers them: the
 * window does, with an undo manager of its own, so the editor answers for the
 * edit's. An item reads what it would undo, as the window's has it read. */
- (void)undo:(id)sender {
    (void)sender;
    [_undo undo];
}

- (void)redo:(id)sender {
    (void)sender;
    [_undo redo];
}

- (BOOL)validateUserInterfaceItem:(id<NSValidatedUserInterfaceItem>)item {
    BOOL undo = item.action == @selector(undo:);
    if (!undo && item.action != @selector(redo:)) {
        return [super validateUserInterfaceItem:item];
    }
    return undo ? _undo.canUndo : _undo.canRedo;
}

- (BOOL)validateMenuItem:(NSMenuItem *)item {
    BOOL undo = item.action == @selector(undo:);
    if (!undo && item.action != @selector(redo:)) {
        return [super validateMenuItem:item];
    }
    item.title = undo ? _undo.undoMenuItemTitle : _undo.redoMenuItemTitle;
    return [self validateUserInterfaceItem:item];
}

/* The presses that ask for a menu open slak's. AppKit's `menuForEvent:` is
 * asked first and has none to give (`textView:menu:forEvent:atIndex:`), but it
 * selects the word under a press outside the selection, as it does for a
 * native field's menu. */
- (BOOL)openMenuByPress:(NSEvent *)event {
    [self menuForEvent:event];
    return [self.container openMenuByPress:event];
}

- (void)rightMouseDown:(NSEvent *)event {
    if (![self openMenuByPress:event]) {
        [super rightMouseDown:event];
    }
}

- (void)mouseDown:(NSEvent *)event {
    if ((event.modifierFlags & NSEventModifierFlagControl) && [self openMenuByPress:event]) {
        return;
    }
    [super mouseDown:event];
}

/* As `SlakView`'s: the keyboard's way to the menu, and accessibility's. */
- (void)showContextMenuForSelection:(id)sender {
    if (![self.container openMenuByPress:nil]) {
        [self.nextResponder tryToPerform:_cmd with:sender];
    }
}

- (void)undid:(NSNotification *)note {
    (void)note;
    [self settleBaseline];
    [self.container editorUndid];
}

- (BOOL)resignFirstResponder {
    BOOL outer = _resigning;
    _resigning = YES;
    BOOL resigned = [super resignFirstResponder];
    _resigning = outer;
    if (resigned) {
        [self.container editorResigned];
    }
    return resigned;
}

@end

/* The edit's menu, down. A command's label is its own but for Undo and Redo,
 * which name what they would undo. */
static const struct {
    const char *label, *action, *shortcut;
} kEditMenu[] = {
    {"Undo", "undo:", "⌘Z"},
    {"Redo", "redo:", "⇧⌘Z"},
    {NULL, NULL, NULL},
    {"Cut", "cut:", "⌘X"},
    {"Copy", "copy:", "⌘C"},
    {"Paste", "paste:", "⌘V"},
    {NULL, NULL, NULL},
    {"Select All", "selectAll:", "⌘A"},
};
enum { EDIT_MENU_COUNT = sizeof kEditMenu / sizeof kEditMenu[0] };

/* A command as the editor is asked whether it can be done. */
@interface SlakEditCommand : NSObject <NSValidatedUserInterfaceItem>
@property(nonatomic, nullable) SEL action;
@property(nonatomic) NSInteger tag;
@end

@implementation SlakEditCommand
@end

@implementation SlakContainer {
    /* All nil between edits. */
    NSClipView *_clip;
    __weak id<SlakEditHost> _host;
    NSTextMovement _movement;
    /* Whether the editor's did-end came while it was resigning. */
    BOOL _toldEnd;
    /* Whether the edit's text was changed by hand, which is when its end is
     * asked for. */
    BOOL _begun;
    /* Whose edit the open menu is of. */
    __weak id<SlakEditHost> _menuHost;
}

- (instancetype)initWithSlakView:(SlakView *)view {
    if ((self = [super initWithFrame:view.frame])) {
        _slakView = view;
        self.wantsLayer = YES;
        view.frame = self.bounds;
        view.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
        [self addSubview:view];
    }
    return self;
}

- (BOOL)isFlipped {
    return YES;
}

/* As the slak view, whose layers a scroll moves and never draws. */
+ (BOOL)isCompatibleWithResponsiveScrolling {
    return YES;
}

/* AppKit tells a view of its own superview's changes and not of its
 * superview's superview's, so the container passes on its own. */
- (void)viewWillMoveToSuperview:(NSView *)newSuperview {
    [super viewWillMoveToSuperview:newSuperview];
    [_slakView stopFollowingScrollView];
}

- (void)viewDidMoveToSuperview {
    [super viewDidMoveToSuperview];
    [_slakView followScrollView];
    /* The rows are placed at the next layout: a clip view taking a document
     * is not yet flipped as the document is when it says so. */
    _slakView.needsLayout = YES;
}

/* An edit does not outlive its place in the window. */
- (void)viewWillMoveToWindow:(NSWindow *)newWindow {
    if (newWindow != self.window) {
        [self finishGone:NO];
    }
    [super viewWillMoveToWindow:newWindow];
}

#pragma mark - An edit

- (BOOL)beginEditing:(NSString *)text host:(id<SlakEditHost>)host {
    NSWindow *window = self.window;
    if (!window) {
        return NO;
    }
    SlakFieldEditor *editor = [SlakFieldEditor editorForWindow:window];
    SlakContainer *before = editor.container;
    /* An owner told of that end may have begun another edit, which stands: the
     * window has one editor, and it is taken. */
    if (before && (![before endEditing] || editor.container)) {
        return NO;
    }
    /* Asked after the last edit's end, which may have moved things. */
    CGRect box = [host editBoxInSlakContainer:self];
    if (CGRectIsEmpty(box)) {
        return NO;
    }
    slim_text_field_line line;
    BOOL lined = [self line:&line of:host];
    box = [self convertRect:[self snapped:box] fromView:_slakView];
    _clip = [[NSClipView alloc] initWithFrame:box];
    _clip.drawsBackground = NO;
    _host = host;
    _movement = NSTextMovementOther;
    _toldEnd = NO;
    _editor = editor;
    editor.container = self;
    BOOL featured = [host respondsToSelector:@selector(editFeaturesInSlakContainer:)];
    [editor takeFeatures:featured ? [host editFeaturesInSlakContainer:self] : 0];
    BOOL locked = [host respondsToSelector:@selector(editIsReadOnlyInSlakContainer:)] &&
                  [host editIsReadOnlyInSlakContainer:self];
    editor.editable = !locked;
    editor.selectable = YES;
    editor.string = text;
    [editor setSelectedRange:NSMakeRange(0, text.length)];
    if (lined) {
        [self dress:&line in:box];
    }
    [self sizeEditor:box.size];
    _clip.documentView = editor;
    editor.delegate = self;
    [self addSubview:_clip positioned:NSWindowAbove relativeTo:_slakView];
    if (![window makeFirstResponder:editor]) {
        [self detach];
        [_slakView reportLit];
        return NO;
    }
    [_slakView reportLit];
    return YES;
}

- (BOOL)endEditing {
    if (!_editor) {
        return YES;
    }
    if (self.window.firstResponder == _editor && ![_slakView takeKeyboardBack]) {
        return NO;
    }
    [self finish:_movement giveBack:NO];
    return YES;
}

- (void)abortEditing {
    if (!_editor) {
        return;
    }
    NSWindow *window = self.window;
    [self detach];
    [window makeFirstResponder:nil];
    [_slakView reportLit];
}

- (void)pressEditor:(NSEvent *)event {
    [_editor mouseDown:event];
}

/* Where the menu opens from the keyboard: under what is seen of the
 * selection, or of the caret. In the slak view's points. */
- (NSRect)selectionBox {
    const NSRect clip = [_slakView convertRect:_clip.bounds fromView:_clip];
    const NSRect screen = [_editor firstRectForCharacterRange:_editor.selectedRange actualRange:NULL];
    const NSRect r = [_slakView convertRect:[self.window convertRectFromScreen:screen] fromView:nil];
    const CGFloat left = fmin(fmax(NSMinX(r), NSMinX(clip)), NSMaxX(clip));
    const CGFloat right = fmin(fmax(NSMaxX(r), left), NSMaxX(clip));
    return NSMakeRect(left, NSMinY(r), right - left, NSHeight(r));
}

- (BOOL)openMenuByPress:(NSEvent *)event {
    id<SlakEditHost> host = _host;
    slim_ui *ui = _editor && [host respondsToSelector:@selector(editMenuUiInSlakContainer:)]
                      ? [host editMenuUiInSlakContainer:self]
                      : NULL;
    if (!ui) {
        return NO;
    }
    slim_menu_item items[EDIT_MENU_COUNT];
    for (int i = 0; i < EDIT_MENU_COUNT; i++) {
        if (!kEditMenu[i].action) {
            items[i] = (slim_menu_item){.kind = SLIM_MENU_SEPARATOR};
            continue;
        }
        SlakEditCommand *command = [SlakEditCommand new];
        command.action = NSSelectorFromString(@(kEditMenu[i].action));
        items[i] = (slim_menu_item){
            .label = kEditMenu[i].label,
            .shortcut = kEditMenu[i].shortcut,
            .disabled = ![_editor validateUserInterfaceItem:command],
        };
    }
    NSUndoManager *undo = _editor.undoManager;
    items[0].label = undo.undoMenuItemTitle.UTF8String;
    items[1].label = undo.redoMenuItemTitle.UTF8String;
    SlakMenu *menu = [[SlakMenu alloc] initWithMenu:&(slim_menu){items, EDIT_MENU_COUNT} ui:ui];
    menu.target = self;
    menu.action = @selector(menuPicked:);
    menu.traceName = @"field";
    _menuHost = host;
    [SlakMenuTracking open:menu from:_slakView press:event anchor:event ? NSZeroRect : [self selectionBox]];
    _menuHost = nil;
    return YES;
}

/* The editor does what was picked, as when the menu bar asks it; nothing does
 * when the edit went while its menu was open. */
- (void)menuPicked:(SlakMenu *)menu {
    id<SlakEditHost> host = _host;
    if (_editor && host && host == _menuHost) {
        [NSApp sendAction:NSSelectorFromString(@(kEditMenu[menu.pickedEntry].action)) to:_editor from:menu];
    }
}

/* At least as large as the box, and wider when the text is. */
- (void)sizeEditor:(CGSize)size {
    _editor.minSize = size;
    _editor.maxSize = NSMakeSize(CGFLOAT_MAX, size.height);
    [_editor setFrameSize:size];
    [_editor sizeToFit];
}

- (void)replaceEditedText:(NSString *)text {
    if (_editor && ![_editor.string isEqualToString:text]) {
        [self dropComposed];
        _editor.string = text;
        [_editor setSelectedRange:NSMakeRange(text.length, 0)];
        /* What was typed is not there to be undone. */
        [_editor.undoManager removeAllActions];
        [_editor settleBaseline];
        [_editor sizeToFit];
    }
}

- (BOOL)line:(slim_text_field_line *)line of:(id<SlakEditHost>)host {
    if (![host respondsToSelector:@selector(editLineInSlakContainer:)]) {
        return NO;
    }
    *line = [host editLineInSlakContainer:self];
    return line->family != NULL;
}

/* `box`'s edges on whole device pixels, one at a time, as slak cuts a clipped
 * line (`device_rect`). */
- (CGRect)snapped:(CGRect)box {
    float scale = (float)_slakView.scale;
    float l = roundf((float)CGRectGetMinX(box) * scale), t = roundf((float)CGRectGetMinY(box) * scale);
    float r = roundf((float)CGRectGetMaxX(box) * scale), b = roundf((float)CGRectGetMaxY(box) * scale);
    return CGRectMake(l / scale, t / scale, (r - l) / scale, (b - t) / scale);
}

/* The editor wears `line` and starts it where slak would, in a clip at `box`
 * in the container: at the line's own x, and with its baseline on the device
 * pixel nearest. */
- (void)dress:(const slim_text_field_line *)line in:(CGRect)box {
    float scale = (float)_slakView.scale;
    NSPoint start = NSMakePoint(line->origin.x, roundf(line->origin.y * scale) / scale);
    start = [self convertPoint:start fromView:_slakView];
    [_editor wear:line];
    [_editor startLineAt:NSMakePoint(start.x - box.origin.x, start.y - box.origin.y)];
}

- (void)placeEditorOver:(NSTimeInterval)duration {
    if (!_editor) {
        return;
    }
    CGRect box = [_host editBoxInSlakContainer:self];
    if (CGRectIsEmpty(box)) {
        [self finishGone:YES];
        return;
    }
    box = [self convertRect:[self snapped:box] fromView:_slakView];
    slim_text_field_line line;
    if ([self line:&line of:_host]) {
        [self dress:&line in:box];
    }
    if (CGRectEqualToRect(box, _clip.frame)) {
        return;
    }
    CALayer *layer = _clip.layer;
    CGPoint from = layer ? slak_shown_position(layer) : CGPointZero;
    BOOL resized = !CGSizeEqualToSize(box.size, _clip.frame.size);
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    _clip.frame = box;
    if (resized) {
        [self sizeEditor:box.size];
    }
    if (layer && duration > 0 && !CGPointEqualToPoint(from, layer.position)) {
        slak_row_animate(layer, @"position", [NSValue valueWithPoint:NSPointFromCGPoint(from)], duration);
    }
    [CATransaction commit];
}

/* Lets go of what an input method was composing, which goes with the text. */
- (void)dropComposed {
    if (_editor.hasMarkedText) {
        [_editor.inputContext discardMarkedText];
    }
}

/* Takes the editor out of the container, saying nothing. The edit is over
 * before any view is touched: taking a first responder from its window has
 * AppKit ask it to resign, which comes back here to find nothing to end. */
- (void)detach {
    [self dropComposed];
    SlakFieldEditor *editor = _editor;
    NSClipView *clip = _clip;
    _editor = nil;
    _clip = nil;
    _host = nil;
    _begun = NO;
    editor.container = nil;
    editor.delegate = nil;
    [clip removeFromSuperview];
    clip.documentView = nil;
    editor.string = @"";
    [editor.undoManager removeAllActions];
    [editor undress];
}

/* What was edited is gone. The host is asked before it is told, in the native
 * order, and its answer changes nothing. */
- (void)finishGone:(BOOL)giveBack {
    if (_editor && _begun) {
        [self textShouldEndEditing:_editor];
    }
    [self finish:NSTextMovementOther giveBack:giveBack];
}

- (void)finish:(NSTextMovement)movement giveBack:(BOOL)giveBack {
    if (!_editor) {
        return;
    }
    NSWindow *window = self.window;
    NSResponder *holder = window.firstResponder;
    BOOL held = giveBack && (holder == _editor || holder == window);
    NSString *text = [_editor.string copy];
    id<SlakEditHost> host = _host;
    [self detach];
    if (held) {
        [_slakView takeKeyboardBack];
    }
    [host slakContainer:self didEndEditing:text movement:movement];
    [_slakView reportLit];
}

#pragma mark - What the editor says

/*
 * An edit ends one of two ways. The keyboard leaving for something else has
 * the editor say did-end inside its resign, and what took the keyboard keeps
 * it. Return, Tab and Shift-Tab have the editor resign to the window first
 * and say did-end after, with the key's movement, and then the keyboard is
 * nobody's and goes back to the slak view.
 */
- (void)editorResigned {
    if (_toldEnd) {
        [self finish:_movement giveBack:NO];
    }
}

- (void)editorComposed {
    id<SlakEditHost> host = _host;
    if ([host respondsToSelector:@selector(slakContainer:composedLeavingText:)]) {
        [host slakContainer:self composedLeavingText:_editor.string.length > 0];
    }
}

- (BOOL)textShouldBeginEditing:(NSText *)text {
    id<SlakEditHost> host = _host;
    return text != _editor || ![host respondsToSelector:@selector(slakContainerShouldBeginEditing:)] ||
           [host slakContainerShouldBeginEditing:self];
}

- (void)textDidBeginEditing:(NSNotification *)notification {
    if (notification.object != _editor) {
        return;
    }
    _begun = YES;
    id<SlakEditHost> host = _host;
    if ([host respondsToSelector:@selector(slakContainerDidBeginEditing:)]) {
        [host slakContainerDidBeginEditing:self];
    }
}

- (BOOL)textShouldEndEditing:(NSText *)text {
    id<SlakEditHost> host = _host;
    return text != _editor || ![host respondsToSelector:@selector(slakContainerShouldEndEditing:)] ||
           [host slakContainerShouldEndEditing:self];
}

/* AppKit's own menu never shows: the text's is slak's (`openMenuByPress:`). */
- (nullable NSMenu *)textView:(NSTextView *)view
                         menu:(NSMenu *)menu
                     forEvent:(NSEvent *)event
                      atIndex:(NSUInteger)index {
    (void)view;
    (void)menu;
    (void)event;
    (void)index;
    return nil;
}

/* A right click the editor had no menu for climbs to the views around it,
 * whose menu is not the field's. */
- (void)rightMouseDown:(NSEvent *)event {
    if (_clip && NSPointInRect([self convertPoint:event.locationInWindow fromView:nil], _clip.frame)) {
        return;
    }
    [super rightMouseDown:event];
}

- (BOOL)textView:(NSTextView *)textView doCommandBySelector:(SEL)command {
    id<SlakEditHost> host = _host;
    return textView == _editor && [host respondsToSelector:@selector(slakContainer:doCommandBySelector:)] &&
           [host slakContainer:self doCommandBySelector:command];
}

- (void)textDidChange:(NSNotification *)notification {
    if (notification.object == _editor) {
        [self tellTextUndone:NO];
    }
}

- (void)editorUndid {
    [self tellTextUndone:YES];
}

- (void)tellTextUndone:(BOOL)undone {
    id<SlakEditHost> host = _host;
    if ([host respondsToSelector:@selector(slakContainer:didChangeText:undone:)]) {
        [host slakContainer:self didChangeText:[_editor.string copy] undone:undone];
    }
}

- (void)textDidEndEditing:(NSNotification *)notification {
    if (notification.object != _editor) {
        return;
    }
    _movement = [notification.userInfo[NSTextMovementUserInfoKey] integerValue];
    if (_editor.resigning) {
        _toldEnd = YES;
    } else {
        [self finish:_movement giveBack:YES];
    }
}

@end
