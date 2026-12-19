/*
 * SlimView.h — one view, one CAMetalLayer, one display link.
 *
 * The view asks its builder for a display list at its current size and draws
 * it on the next frame. It draws only when something changed: the link is
 * paused once a frame is presented and resumed by setNeedsSlimDraw, a resize
 * or a change of backing scale.
 */
#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>

#import "SlimRenderer.h"

NS_ASSUME_NONNULL_BEGIN

/* Fills `list` for a view `width` x `height` points; the list arrives empty. */
typedef void (^SlimBuildBlock)(slim_display_list *list, float width, float height);

@interface SlimView : NSView

- (instancetype)initWithFrame:(NSRect)frame renderer:(SlimRenderer *)renderer;
- (instancetype)initWithFrame:(NSRect)frame NS_UNAVAILABLE;
- (nullable instancetype)initWithCoder:(NSCoder *)coder NS_UNAVAILABLE;

@property(nonatomic, copy, nullable) SlimBuildBlock build;
@property(nonatomic) slim_color background;

/* Frames presented and the CPU time spent building and encoding them. */
@property(nonatomic, readonly) NSUInteger framesDrawn;
@property(nonatomic, readonly) double encodeSeconds;
/* The GPU time of the frames whose command buffers have completed. */
@property(nonatomic, readonly) double gpuSeconds;

/* The view's Metal layer, read by a measurement of its drawables. */
@property(nonatomic, readonly) CAMetalLayer *metalLayer;

/* Draws every frame the link offers instead of only after a change; for
 * reading frame time, never for an ordinary window. */
@property(nonatomic) BOOL continuous;

/* Draws a frame synchronously in every size change and presents it with the
 * Core Animation transaction that carries the new size, instead of leaving
 * the size change to the next display-link frame. */
@property(nonatomic) BOOL drawsInResize;

/* Called on the main thread for every presented frame: the CPU seconds the
 * frame took to build and encode, its GPU seconds, the drawable's size in
 * pixels and the host time it reached the glass. */
typedef void (^SlimPresentBlock)(double cpuSeconds, double gpuSeconds, CGSize drawableSize,
                                 CFTimeInterval presentedTime);
@property(nonatomic, copy, nullable) SlimPresentBlock onPresent;

- (void)setNeedsSlimDraw;

@end

NS_ASSUME_NONNULL_END
