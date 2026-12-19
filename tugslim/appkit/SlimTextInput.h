/*
 * SlimTextInput.h — the text-input seam, declared and deliberately empty.
 *
 * Slim does not edit text. The composer, the text card and every CodeMirror
 * surface stay in a web leaf, where editing already works. What this header
 * reserves is the shape a native editor would take, so that the day one is
 * wanted it is an implementation of a known interface rather than a redesign
 * of the view: AppKit's NSTextInputClient, restated over slim's terms. A
 * field is addressed by the stable id of its element in the display list,
 * and positions are UTF-16 offsets into its text, as AppKit counts them.
 *
 * Nothing adopts this protocol and SlimView does not forward input to it.
 */
#import <AppKit/AppKit.h>

#include "slim.h"

NS_ASSUME_NONNULL_BEGIN

@protocol SlimTextInput <NSObject>

/* The field that has the keyboard, or 0 for none. */
@property(nonatomic, readonly) slim_id focusedField;

/* Committed and marked text, as -insertText:replacementRange: and
 * -setMarkedText:selectedRange:replacementRange: deliver them. */
- (void)insertText:(id)string replacementRange:(NSRange)replacementRange;
- (void)setMarkedText:(id)string
        selectedRange:(NSRange)selectedRange
     replacementRange:(NSRange)replacementRange;
- (void)unmarkText;
- (BOOL)hasMarkedText;
- (NSRange)markedRange;
- (NSRange)selectedRange;
- (NSArray<NSAttributedStringKey> *)validAttributesForMarkedText;

/* Reading the text back, for the input method and for accessibility. */
- (nullable NSAttributedString *)attributedSubstringForProposedRange:(NSRange)range
                                                         actualRange:
                                                             (nullable NSRangePointer)actualRange;

/* Geometry, in the view's coordinates: where the candidate window goes and
 * which character a point lands on. */
- (NSRect)firstRectForCharacterRange:(NSRange)range
                         actualRange:(nullable NSRangePointer)actualRange;
- (NSUInteger)characterIndexForPoint:(NSPoint)point;

/* Commands the key bindings resolve to (moveLeft:, deleteBackward:). */
- (void)doCommandBySelector:(SEL)selector;

@end

NS_ASSUME_NONNULL_END
