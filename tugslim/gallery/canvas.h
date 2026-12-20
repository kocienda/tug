/*
 * canvas.h — the gallery's reading of the deck's ground, slim's and today's.
 *
 * `tugslim-gallery --canvas slim|cg --memory <json>` opens one window the
 * size of the spike's reading (1600×1000 points, at most the screen) holding
 * only the deck's ground, and reads the process's memory at each stage that
 * could add to it, then quits:
 *
 *   launched     the app is up; nothing of slim or the window is made
 *   device       slim only: the Metal device and nothing else
 *   renderer     slim only: the renderer, its shaders compiled
 *   window       the window and its ground view made, not yet shown
 *   firstFrame   the ground has drawn once and reached the glass
 *   secondFrame  it has drawn again, as a palette change would make it:
 *                the second of slim's two drawables is made here
 *   idle         a second later, with nothing drawing
 *   settled      six seconds after the last frame: the GPU driver hands back
 *                the context it made for the first command buffer about two
 *                seconds after the last one completes
 *
 * `slim` is an on-demand SlimView drawing slim_canvas_draw; `cg` is a port
 * of the host's former Core Graphics ground, the same rectangles filled by
 * Core Graphics into the view's layer. Each runs in its own process, so
 * neither is charged the other's frameworks. It never registers a font, as a
 * canvas never draws text. `footprint`'s breakdown, settled, is written
 * beside the JSON.
 */
#import <AppKit/AppKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface SlimCanvasReading : NSObject

/* `slim` chooses slim's ground over Core Graphics'. */
- (instancetype)initWithSlim:(BOOL)slim out:(NSString *)path;
- (instancetype)init NS_UNAVAILABLE;

/* Runs the reading, writes the JSON and terminates the app. */
- (void)start;

@end

NS_ASSUME_NONNULL_END
