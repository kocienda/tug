/*
 * measure.h — the gallery's reading of its own window.
 *
 * `tugslim-gallery --page <name> --measure <json>` opens the spike's window
 * on a page, reads it and quits: the frame time of a page drawn every frame,
 * the process's memory before the window, at its first frame and after the
 * layer's drawables are all made, and a resize stepped through AppKit, with
 * the frame left to the display link and drawn in the size change, each at
 * one step per display frame and one per four, around a fixed top-left as a
 * corner drag would be. The resize is driven by -setFrame:display:, not by a
 * mouse, so it says nothing of how AppKit paces a real drag. It reads slim's
 * window and nothing else.
 */
#import <AppKit/AppKit.h>
#import <Metal/Metal.h>

#import "SlimView.h"

NS_ASSUME_NONNULL_BEGIN

/* The process's physical footprint in bytes, as the kernel charges it. */
uint64_t SlimPhysFootprint(void);

/* `footprint`'s own breakdown of this process, written beside `jsonPath` as
 * `<name>.footprint.txt`. */
void SlimWriteFootprint(NSString *jsonPath);

@interface SlimMeasure : NSObject

/* `footprint` and `allocated` are read before the window was made. */
- (instancetype)initWithView:(SlimView *)view
                      window:(NSWindow *)window
                      device:(id<MTLDevice>)device
                         out:(NSString *)path
             footprintBefore:(uint64_t)footprint
             allocatedBefore:(uint64_t)allocated;
- (instancetype)init NS_UNAVAILABLE;

/* Runs every reading, writes the JSON and terminates the app. */
- (void)start;

@end

NS_ASSUME_NONNULL_END
