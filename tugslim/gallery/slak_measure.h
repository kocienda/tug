/*
 * slak_measure.h — the gallery's reading of a slak window.
 *
 * `tugslim-gallery --backend slak --page <name> --measure <json>` opens a
 * slak window, reads it and quits, in about ten seconds. It reads the
 * process's physical footprint before the window, just after the first
 * frame is committed and settled three seconds later, with `footprint`'s
 * breakdown at that point, and the time spent drawing items into bitmaps:
 * the first frame's, and a redraw of every drawn item asked for twenty
 * times over.
 *
 * Given the scrolling page it also scrolls the list from top to bottom and
 * back, one step per display frame for three seconds, by moving the clip
 * view's bounds as AppKit's own scrolling does, and reads for each step the
 * time the scroll took in the process (drawing the rows that came near and
 * dropping those that went far), how many rows it drew, the bitmaps held,
 * and the footprint, then the footprint settled after. The steps are not
 * AppKit's gesture tracking, so they say nothing of momentum; they are a
 * fling faster than a hand gives, as the worst case of rows coming near.
 */
#import <AppKit/AppKit.h>

#import "SlakView.h"

NS_ASSUME_NONNULL_BEGIN

@interface SlakMeasure : NSObject

/* `view` is the view whose items are read; `scrollView`, when given, is the
 * one that scrolls it. `footprint` was read before the window was made. */
- (instancetype)initWithWindow:(NSWindow *)window
                          view:(SlakView *)view
                    scrollView:(nullable NSScrollView *)scrollView
                           out:(NSString *)path
               footprintBefore:(uint64_t)footprint;
- (instancetype)init NS_UNAVAILABLE;

/* Runs every reading, writes the JSON and terminates the app. */
- (void)start;

@end

NS_ASSUME_NONNULL_END
