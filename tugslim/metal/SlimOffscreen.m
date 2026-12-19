/*
 * SlimOffscreen.m — draw to a private texture, blit to a shared buffer, read.
 */
#import "SlimOffscreen.h"

#import <ImageIO/ImageIO.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

static NSString *const SlimErrorDomain = @"slim";

static NSError *slim_error(NSString *message) {
    return [NSError errorWithDomain:SlimErrorDomain
                               code:1
                           userInfo:@{NSLocalizedDescriptionKey : message}];
}

@implementation SlimPixels

- (instancetype)initWithWidth:(NSUInteger)width
                       height:(NSUInteger)height
                  bytesPerRow:(NSUInteger)bytesPerRow
                         data:(NSData *)data {
    if ((self = [super init])) {
        _width = width;
        _height = height;
        _bytesPerRow = bytesPerRow;
        _data = data;
    }
    return self;
}

- (void)rgbaAtX:(NSUInteger)x y:(NSUInteger)y into:(uint8_t[4])rgba {
    const uint8_t *p = (const uint8_t *)_data.bytes + y * _bytesPerRow + x * 4;
    uint8_t a = p[3];
    if (a == 0) {
        rgba[0] = rgba[1] = rgba[2] = rgba[3] = 0;
        return;
    }
    rgba[0] = (uint8_t)MIN(255, (p[2] * 255 + a / 2) / a);
    rgba[1] = (uint8_t)MIN(255, (p[1] * 255 + a / 2) / a);
    rgba[2] = (uint8_t)MIN(255, (p[0] * 255 + a / 2) / a);
    rgba[3] = a;
}

- (CGImageRef)newImage {
    CGColorSpaceRef srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGDataProviderRef provider = CGDataProviderCreateWithCFData((__bridge CFDataRef)_data);
    CGImageRef image = CGImageCreate(_width, _height, 8, 32, _bytesPerRow, srgb,
                                     kCGImageAlphaPremultipliedFirst | kCGBitmapByteOrder32Little,
                                     provider, NULL, false, kCGRenderingIntentDefault);
    CGDataProviderRelease(provider);
    CGColorSpaceRelease(srgb);
    return image;
}

- (BOOL)writePNG:(NSString *)path error:(NSError **)error {
    NSURL *url = [NSURL fileURLWithPath:path];
    CGImageDestinationRef dest = CGImageDestinationCreateWithURL(
        (__bridge CFURLRef)url, (__bridge CFStringRef)UTTypePNG.identifier, 1, NULL);
    if (!dest) {
        if (error) *error = slim_error([NSString stringWithFormat:@"cannot write %@", path]);
        return NO;
    }
    CGImageRef image = [self newImage];
    CGImageDestinationAddImage(dest, image, NULL);
    BOOL ok = CGImageDestinationFinalize(dest);
    CGImageRelease(image);
    CFRelease(dest);
    if (!ok && error) {
        *error = slim_error([NSString stringWithFormat:@"cannot encode %@", path]);
    }
    return ok;
}

@end

SlimPixels *SlimDrawOffscreen(SlimRenderer *renderer, const slim_display_list *list,
                              NSUInteger width, NSUInteger height, float scale,
                              slim_color clear, NSError **error) {
    NSUInteger pw = (NSUInteger)lroundf((float)width * scale);
    NSUInteger ph = (NSUInteger)lroundf((float)height * scale);
    if (pw == 0 || ph == 0) {
        if (error) *error = slim_error(@"an offscreen draw needs a non-empty size");
        return nil;
    }
    id<MTLDevice> device = renderer.device;
    MTLTextureDescriptor *d = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:SlimPixelFormat
                                                                                 width:pw
                                                                                height:ph
                                                                             mipmapped:NO];
    d.usage = MTLTextureUsageRenderTarget;
    d.storageMode = MTLStorageModePrivate;
    id<MTLTexture> target = [device newTextureWithDescriptor:d];

    NSUInteger bytesPerRow = pw * 4;
    id<MTLBuffer> readback = [device newBufferWithLength:bytesPerRow * ph
                                                 options:MTLResourceStorageModeShared];

    id<MTLCommandBuffer> cb = [renderer.queue commandBuffer];
    [renderer encodeList:list commandBuffer:cb target:target clear:clear scale:scale];
    id<MTLBlitCommandEncoder> blit = [cb blitCommandEncoder];
    [blit copyFromTexture:target
                     sourceSlice:0
                     sourceLevel:0
                    sourceOrigin:MTLOriginMake(0, 0, 0)
                      sourceSize:MTLSizeMake(pw, ph, 1)
                        toBuffer:readback
               destinationOffset:0
          destinationBytesPerRow:bytesPerRow
        destinationBytesPerImage:bytesPerRow * ph];
    [blit endEncoding];
    [cb commit];
    [cb waitUntilCompleted];
    if (cb.status != MTLCommandBufferStatusCompleted) {
        if (error) *error = cb.error ?: slim_error(@"the offscreen draw did not complete");
        return nil;
    }
    NSData *data = [NSData dataWithBytes:readback.contents length:bytesPerRow * ph];
    return [[SlimPixels alloc] initWithWidth:pw height:ph bytesPerRow:bytesPerRow data:data];
}
