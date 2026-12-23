/*
 * tips.h — slak's side of a tooltip reading: the reference window's tooltips
 * over slak's own parts, in a window laid out as the reference's is.
 */
#import <AppKit/AppKit.h>

#include "slim_tokens.h"

NS_ASSUME_NONNULL_BEGIN

/*
 * The live page as it is under SLIM_READING_TIPS, which is how the readings of
 * tooltips (R49 to R55) open it. Every part stands where the reference has its
 * own and is as large (`tugslim/reference/Tips.m`), and has the same tooltip,
 * word for word: the button, each segment, the switch, a disabled button
 * (`locked`), a button whose tooltip is long (`wraps`), a text field
 * (`tipfield`) and each of the list's rows. So one gesture lands alike on both
 * sides, a tooltip's place included. `hover` is a stretch of the page with no
 * part on it. The controls are on one surface and the list, which scrolls, on
 * another.
 *
 * The trace gains the tooltips' windows, each place the pointer is, and how
 * far a tooltip's window reaches past its bubble.
 */
BOOL SlakTipsOn(void);

@interface SlakTipsPage : NSObject
- (instancetype)initWithTheme:(const slim_theme *)theme;
- (instancetype)init NS_UNAVAILABLE;
@property(nonatomic, readonly) NSView *view;
@property(nonatomic, readonly) NSSize contentSize;
@property(nonatomic, readonly) NSView *initialFirstResponder;
/* With the reference's New Window and its Tips menu. */
- (NSMenu *)menuBar;
/* Under the names the reference gives its parts (`slak_parts.h`). */
- (NSString *)partLines;
@end

NS_ASSUME_NONNULL_END
