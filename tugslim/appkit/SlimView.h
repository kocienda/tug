/*
 * SlimView.h — one view, one CAMetalLayer, and a display link or none.
 *
 * The view asks its builder for a display list at its current size and draws
 * it on the next frame. It draws only when something changed: the link is
 * paused once a frame is presented and resumed by setNeedsSlimDraw, a resize
 * or a change of backing scale.
 *
 * An on-demand view has no link at all. It draws in its size change, and
 * otherwise once per turn of the run loop that asked for a frame, just
 * before Core Animation commits that turn's transaction, and presents with
 * the transaction: so a resize, and any change made with it, reach the
 * glass together with whatever else the transaction moved. Its layer keeps
 * two drawables, not three. It suits a surface that is still until its size
 * or its state changes, and not one that animates.
 */
#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>

#import "SlimRenderer.h"

NS_ASSUME_NONNULL_BEGIN

/* Fills `list` for a view `width` x `height` points; the list arrives empty. */
typedef void (^SlimBuildBlock)(slim_display_list *list, float width, float height);

@interface SlimView : NSView

- (instancetype)initWithFrame:(NSRect)frame renderer:(SlimRenderer *)renderer;
/* An on-demand view (see above) when `onDemand`; the mode is fixed for the
 * view's life, because a layer that has had a link cannot take a drawable. */
- (instancetype)initWithFrame:(NSRect)frame
                     renderer:(SlimRenderer *)renderer
                     onDemand:(BOOL)onDemand;
- (instancetype)initWithFrame:(NSRect)frame NS_UNAVAILABLE;
- (nullable instancetype)initWithCoder:(NSCoder *)coder NS_UNAVAILABLE;

@property(nonatomic, copy, nullable) SlimBuildBlock build;
/* The clear colour, which the layer wears too. When it is opaque the layer
 * is marked opaque, so the compositor draws nothing beneath the view; a
 * builder that leaves pixels translucent wants a translucent background. */
@property(nonatomic) slim_color background;

@property(nonatomic, readonly) BOOL onDemand;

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

/* Asks for a frame: the next link frame, or, on demand, a frame drawn at
 * the end of this turn of the run loop. Several asks before it draw one
 * frame. */
- (void)setNeedsSlimDraw;

/* On demand, draws a frame now and presents it with the Core Animation
 * transaction open around the call: a caller that wraps a change in its own
 * transaction draws inside it, and the frame lands with the change. Clears
 * any frame asked for and not yet drawn. A linked view ignores it. */
- (void)drawNow;

@end

NS_ASSUME_NONNULL_END
