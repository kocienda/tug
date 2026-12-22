/*
 * SlimVector.h — a vector element drawn with Core Graphics.
 *
 * Both backends draw one with this: slak in place, and the Metal renderer
 * into a cell of its atlas, as it does a box Core Graphics draws. It is drawn
 * as WebKit has Core Graphics paint the `<svg>` it stands for, so an icon and
 * the deck's land on the same pixels.
 */
#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>

#include "slim.h"

NS_ASSUME_NONNULL_BEGIN

/* Where `vector` lands at `scale` pixels per point, in device pixels: the box
 * nothing of it is drawn outside, whose edges are whole pixels. */
CGRect SlimVectorDeviceBox(const slim_vector *vector, float scale);

/* Draws `vector`, one of `list`'s, into `ctx`, whose user space is device
 * pixels with the origin at the top left and y down. The context's state is
 * left as it was. */
void SlimVectorDraw(CGContextRef ctx, const slim_display_list *list, const slim_vector *vector,
                    float scale);

NS_ASSUME_NONNULL_END
