/*
 * SlakContainer.h — a slak view and, while something is edited, the field
 * editor over it.
 *
 * Slak draws a field's text itself. While the field is edited an
 * `NSTextView` made as a field editor stands over the text's box, and when
 * the edit ends it is taken away. The slak view hosts its own layer tree and
 * takes no subviews, so the editor is its sibling: the container holds both,
 * the editor in a clip view above the slak view. In a scrolling list the
 * container is the scroll view's document, so the editor scrolls with its
 * row and AppKit does the moving.
 *
 * There is one editor for a window, made the first time it is asked for and
 * let go with the window, and it is slak's own rather than the window's
 * shared one. Beginning an edit ends the one before it, wherever in the
 * window that was.
 *
 * The editor draws the same glyphs on the same pixels slak does, so nothing
 * shifts as an edit begins or ends. It takes its font, spacing, colours and
 * baseline from the line slak would draw (`slim_text_field_line`), its clip
 * is that line's, on whole device pixels as slak cuts it, and its baseline is
 * put on the device pixel slak rounds to.
 */
#import <AppKit/AppKit.h>

#import "SlakView.h"

#include "slim_components.h"

NS_ASSUME_NONNULL_BEGIN

@class SlakContainer;

/* What the system may do to text or offer over it as it is typed, each off
 * unless it is asked for. Input methods, dead keys and dictation are how text
 * is entered, and are not among them. */
typedef NS_OPTIONS(NSUInteger, SlakTextFeatures) {
    SlakTextContinuousSpellChecking = 1 << 0,
    SlakTextGrammarChecking = 1 << 1,
    SlakTextSpellingCorrection = 1 << 2,
    SlakTextQuoteSubstitution = 1 << 3,
    SlakTextDashSubstitution = 1 << 4,
    SlakTextReplacement = 1 << 5,
    SlakTextLinkDetection = 1 << 6,
    SlakTextDataDetection = 1 << 7,
    SlakTextSmartInsertDelete = 1 << 8,
    SlakTextCompletion = 1 << 9,
    SlakTextInlinePrediction = 1 << 10,
    SlakTextMathCompletion = 1 << 11,
    SlakTextWritingTools = 1 << 12,
    SlakTextAccentPopup = 1 << 13,
};

/* A field editor of slak's own. */
@interface SlakFieldEditor : NSTextView
/* The window's editor, made if it has none. */
+ (SlakFieldEditor *)editorForWindow:(NSWindow *)window;
/* The container it is editing in, or nil between edits. */
@property(nonatomic, readonly, weak, nullable) SlakContainer *container;
/* A press on the text, or beside it in its field, that asks for the menu. NO
 * when there is none to open. */
- (BOOL)openMenuByPress:(nullable NSEvent *)event;
@end

/* What an edit is of: where its text stands, and who hears the result. */
@protocol SlakEditHost <NSObject>
/* The text's box, in the slak view's points. Asked as the edit begins and
 * each time the view's items are placed, never on a scroll, so the editor
 * follows a row that moves whether or not the row is in view. An empty box
 * says that what was edited is gone, and ends the edit. */
- (CGRect)editBoxInSlakContainer:(SlakContainer *)container;
@optional
/* The line as slak draws it, in the slak view's points, which the editor
 * matches. Asked with the box, so a new theme reaches an edit under way.
 * Absent, the editor keeps the system's own type. */
- (slim_text_field_line)editLineInSlakContainer:(SlakContainer *)container;
/* Whether the text can be selected and copied and not changed, asked once as
 * the edit begins (R38-locked). Absent, it can be changed. */
- (BOOL)editIsReadOnlyInSlakContainer:(SlakContainer *)container;
/* What the edit's context menu is drawn with, which has to outlive it. Absent
 * or NULL, there is no menu, and a Control-click is an ordinary click. */
- (nullable slim_ui *)editMenuUiInSlakContainer:(SlakContainer *)container;
/* What the edit has of the system's text features, asked once as it begins.
 * Absent, none. */
- (SlakTextFeatures)editFeaturesInSlakContainer:(SlakContainer *)container;
/* The editing moments, as the native field's editor makes them. The first
 * change to an edit's text asks whether to begin, and NO refuses the change;
 * then it is told begun. Nothing is told of an edit nobody typed in. */
- (BOOL)slakContainerShouldBeginEditing:(SlakContainer *)container;
- (void)slakContainerDidBeginEditing:(SlakContainer *)container;
/* The text changed under the person's hands, or `undone` when an undo or a
 * redo changed it. Text still being composed in an input method is no change
 * yet (R41-compose). */
- (void)slakContainer:(SlakContainer *)container didChangeText:(NSString *)text undone:(BOOL)undone;
/* Whether an edit whose text was changed may end. NO leaves it as it was, the
 * keyboard with it (R40-refuse). When what was edited is gone it is asked all
 * the same, as the native field asks (R40-remove), and the edit ends whatever
 * the answer. */
- (BOOL)slakContainerShouldEndEditing:(SlakContainer *)container;
/* A command a key became, before the editor takes it. YES when the host took
 * it, and the editor does nothing with it. */
- (BOOL)slakContainer:(SlakContainer *)container doCommandBySelector:(SEL)command;
/* What is being composed changed: whether the editor shows any text now. */
- (void)slakContainer:(SlakContainer *)container composedLeavingText:(BOOL)holdsText;
@required
/* The edit is over and the editor is gone. Told once for each edit begun,
 * whatever ended it. When the window was taken from under it, `container`
 * is on its way out of that window. */
- (void)slakContainer:(SlakContainer *)container
        didEndEditing:(NSString *)text
             movement:(NSTextMovement)movement;
@end

@interface SlakContainer : NSView

/* Holds `view`, taken from any superview it had, filling the container at
 * every size: the container is what is sized and placed from then on. */
- (instancetype)initWithSlakView:(SlakView *)view NS_DESIGNATED_INITIALIZER;
- (instancetype)initWithFrame:(NSRect)frame NS_UNAVAILABLE;
- (nullable instancetype)initWithCoder:(NSCoder *)coder NS_UNAVAILABLE;

@property(nonatomic, readonly) SlakView *slakView;

/* The editor while something here is edited, else nil. */
@property(nonatomic, readonly, nullable) SlakFieldEditor *editor;

/* Puts the window's editor over the host's box, holding `text`, and gives it
 * the keyboard. NO, with nothing changed here, when the container has no
 * window, the box is empty, an edit under way or the view holding the
 * keyboard would not give it up, or the owner of the edit ended for this one
 * began another as it was told. The text arrives all selected, as Tab and
 * `selectText:` leave a native field's (R38-tab), with nothing to undo. The
 * host is not retained. */
- (BOOL)beginEditing:(NSString *)text host:(id<SlakEditHost>)host;
/* Ends the edit and gives the keyboard to the slak view. YES when nothing
 * is being edited. */
- (BOOL)endEditing;
/* Drops the edit and its text, as disabling a native field does (R40-disable):
 * the host is told nothing, and the keyboard is the window's. */
- (void)abortEditing;
/* Gives the editor a left press on its field, which it follows to the
 * release. A press beside the line is one on the line at that x. */
- (void)pressEditor:(NSEvent *)event;
/* Opens the edit's context menu, by the press `event`, or under the selection
 * when it is nil, and follows it until it is gone: Undo, Redo, Cut, Copy,
 * Paste and Select All, each as the editor answers for it now, and done by the
 * editor. The editor keeps the keyboard and its selection stays shown. NO,
 * with nothing done, when there is no edit or its host has no menu. */
- (BOOL)openMenuByPress:(nullable NSEvent *)event;
/* Puts `text` in place of what is being edited, the caret at its end, as an
 * owner setting a value mid-edit does (R40-set). Tells the host nothing. */
- (void)replaceEditedText:(NSString *)text;

/* Puts the editor where its host's box now is, moving there over `duration`
 * seconds as the rows do. The slak view calls it as it places its items. */
- (void)placeEditorOver:(NSTimeInterval)duration;

@end

NS_ASSUME_NONNULL_END
