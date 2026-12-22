/*
 * SlimRenderer.h — draws a display list on Metal.
 *
 * The renderer only consumes a list. It walks it in order, batching each run
 * of same-kind elements into one instanced draw, so painter's order is the
 * list's order; text is shaped by Core Text and its glyphs rasterized into an
 * atlas the renderer owns.
 */
#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>
#import <Metal/Metal.h>

#include "slim.h"

NS_ASSUME_NONNULL_BEGIN

/* The pixel format every slim target uses: 8-bit BGRA, blended in sRGB
 * space as a browser blends. */
extern const MTLPixelFormat SlimPixelFormat;

/* The shader source the renderer compiles, with its shared header
 * prepended. Exposed so a test can compile it and read the diagnostics. */
NSString *SlimShaderSource(void);

/* Adds a rounded rect with per-corner radii (in the rect's own units) to
 * `path`, y down from the top left, as WebKit builds one: Core Graphics' own
 * rounded rect when the corners agree, else four Béziers with WebKit's
 * control-point factor. Both backends draw a box's shape with it. */
void SlimPathAddRoundedRect(CGMutablePathRef path, CGRect r, slim_corners radii);

@interface SlimRenderer : NSObject

@property(nonatomic, readonly) id<MTLDevice> device;
@property(nonatomic, readonly) id<MTLCommandQueue> queue;

/* Whether a list has drawn anything that needs the glyph atlas: text, a
 * vector, or a box Core Graphics draws (a gradient or rounded corners). The
 * atlas is made then and not before, so a view of plain quads never holds its
 * 16 MB. */
@property(nonatomic, readonly) BOOL madeAtlas;

/* Nil, with `error` set, when the shaders do not compile. */
- (nullable instancetype)initWithDevice:(id<MTLDevice>)device error:(NSError **)error;

/* Encodes `list` into `commandBuffer`, clearing `target` to `clear` first.
 * `scale` is pixels per point. The list may be reused as soon as this
 * returns. */
- (void)encodeList:(const slim_display_list *)list
     commandBuffer:(id<MTLCommandBuffer>)commandBuffer
            target:(id<MTLTexture>)target
             clear:(slim_color)clear
             scale:(float)scale;

@end

NS_ASSUME_NONNULL_END
