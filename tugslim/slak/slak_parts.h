/*
 * slak_parts.h — where a window's parts are, written for a program that
 * aims a pointer at them.
 *
 * The native reference window and the gallery's slak pages each write one
 * of these when asked (`--parts <path>`), and `tugslim-drive` reads it to
 * find the button, a segment or a row by name. A line is
 *
 *     <name> <x> <y> <width> <height>
 *
 * in points, measured from the top left corner of the window's frame, title
 * bar included, with y growing downward. That is the corner the window
 * server reports a window by, so a part is found again after the window has
 * moved, and after it has been resized when the part keeps its distance from
 * the top left.
 *
 * This is a study tool's file, never read by slak itself.
 */
#import <AppKit/AppKit.h>

NS_ASSUME_NONNULL_BEGIN

#ifdef __cplusplus
extern "C" {
#endif

/* Appends the line for `rect`, given in `view`'s coordinates, under `name`.
 * A view in no window adds nothing. */
void slak_parts_add(NSMutableString *lines, NSString *name, NSView *view, NSRect rect);

/* Writes the lines to `path`, whole or not at all. */
BOOL slak_parts_write(NSString *lines, const char *path);

#ifdef __cplusplus
}
#endif

NS_ASSUME_NONNULL_END
