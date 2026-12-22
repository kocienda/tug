/*
 * SlakBackend.h — the display list played with Core Graphics and Core Text.
 *
 * Slak is slim's second backend. The components and their display list are
 * the same ones the Metal renderer draws; this one plays the list straight
 * into a Core Graphics context, so it needs no GPU device, no atlas and no
 * display link, and what it draws can be the contents of a Core Animation
 * layer as readily as a bitmap read back for the pixel oracle.
 *
 * Each element kind is drawn as WebKit has Core Graphics paint the CSS it
 * stands for: a quad as a box's background under its inside border, a
 * shadow as Core Graphics casts one, a text line through Core Text with
 * font smoothing and Core Graphics' own subpixel quantization, a vector as the
 * paths of an `<svg>`, and a group as a transparency layer composited once at
 * its opacity.
 */
#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>

#import "SlimOffscreen.h"

#include "slim.h"

NS_ASSUME_NONNULL_BEGIN

/* Plays `list` into `ctx` at `scale` device pixels per point. The context's
 * user space must be device pixels with the origin at the top left and y
 * down, as a flipped bitmap context or a layer's drawing context is; the
 * list's points are scaled here. The context's state is left as it was. */
void SlakDrawList(CGContextRef ctx, const slim_display_list *list, float scale);

/* Draws `list` at `width` x `height` points and `scale` pixels per point over
 * `clear` into a bitmap, with no window and no GPU, and returns the pixels in
 * the layout the Metal backend's offscreen draw returns them. */
SlimPixels *_Nullable SlakDrawOffscreen(const slim_display_list *list, NSUInteger width,
                                        NSUInteger height, float scale, slim_color clear,
                                        NSError **error);

NS_ASSUME_NONNULL_END
