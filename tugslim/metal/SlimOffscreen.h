/*
 * SlimOffscreen.h — a display list drawn to a texture and read back, with no
 * window. The gallery's `--out` and the tests both draw through here.
 */
#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>

#import "SlimRenderer.h"

NS_ASSUME_NONNULL_BEGIN

/* Pixels read back from an offscreen draw: premultiplied BGRA, top row first. */
@interface SlimPixels : NSObject
@property(nonatomic, readonly) NSUInteger width;
@property(nonatomic, readonly) NSUInteger height;
@property(nonatomic, readonly) NSUInteger bytesPerRow;
@property(nonatomic, readonly) NSData *data;
/* Pixels another backend drew, in the same layout: premultiplied BGRA
 * (`kCGImageAlphaPremultipliedFirst | kCGBitmapByteOrder32Little`), top row
 * first. */
- (instancetype)initWithWidth:(NSUInteger)width
                       height:(NSUInteger)height
                  bytesPerRow:(NSUInteger)bytesPerRow
                         data:(NSData *)data;
/* The pixel at (x, y) as straight-alpha 0..255 RGBA. */
- (void)rgbaAtX:(NSUInteger)x y:(NSUInteger)y into:(uint8_t[_Nonnull 4])rgba;
/* An sRGB image of the pixels. */
- (CGImageRef)newImage CF_RETURNS_RETAINED;
/* Writes the pixels as a PNG. */
- (BOOL)writePNG:(NSString *)path error:(NSError **)error;
@end

/* Draws `list` at `width` x `height` points and `scale` pixels per point over
 * `clear`, waits for the GPU, and reads the pixels back. */
SlimPixels *_Nullable SlimDrawOffscreen(SlimRenderer *renderer, const slim_display_list *list,
                                        NSUInteger width, NSUInteger height, float scale,
                                        slim_color clear, NSError **error);

NS_ASSUME_NONNULL_END
