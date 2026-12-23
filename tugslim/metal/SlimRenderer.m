/*
 * SlimRenderer.m — the display list on Metal: quads, shadows, glyphs.
 */
#import "SlimRenderer.h"
#import "SlimFonts.h"
#import "SlimVector.h"

#import <CoreText/CoreText.h>
#import <simd/simd.h>

#include <math.h>

#include "slim_shader_types.h"
#include "slim_shadow.h"

const MTLPixelFormat SlimPixelFormat = MTLPixelFormatBGRA8Unorm;

/* The shader source, embedded by the build (tugslim/scripts/build.sh). */
extern unsigned char slim_shader_source[];
extern unsigned int slim_shader_source_len;

NSString *SlimShaderSource(void) {
    return [[NSString alloc] initWithBytes:slim_shader_source
                                    length:slim_shader_source_len
                                  encoding:NSUTF8StringEncoding];
}

enum { kFramesInFlight = 3 };
static const NSUInteger kAtlasSize = 2048;
/* Glyphs are rasterized at twelfths of a device pixel, which holds every
 * offset the quantization below lands on: halves and thirds at 2x, quarters
 * and sixths at 1x. */
static const int kSubpixelSteps = 12;

static simd_float4 premultiplied(slim_color c) {
    /* The colour as WebKit hands it to the blend, measured from swatches of
     * the deck's `oklch(… / a)` washes over a ground (all 21 channels of
     * seven alphas fit): each channel premultiplied by the exact alpha and
     * rounded to 8 bits, a .5 going down, and the alpha itself rounded to
     * 8 bits. The GPU then adds the ground scaled by one minus that alpha
     * and rounds to 8 bits, which is the rest of WebKit's sum. */
    float a8 = roundf(c.a * 255);
    float r = ceilf(c.r * 255 * c.a - 0.5f), g = ceilf(c.g * 255 * c.a - 0.5f),
          b = ceilf(c.b * 255 * c.a - 0.5f);
    return simd_make_float4(r / 255, g / 255, b / 255, a8 / 255);
}

void SlimPathAddRoundedRect(CGMutablePathRef path, CGRect r, slim_corners radii) {
    float tl = radii.tl, tr = radii.tr, br = radii.br, bl = radii.bl;
    if (tl == tr && tr == br && br == bl) {
        CGFloat rr = MIN(tl, MIN(r.size.width, r.size.height) / 2);
        CGPathAddRoundedRect(path, NULL, r, rr, rr);
        return;
    }
    const CGFloat k = 0.447715;
    CGFloat x0 = CGRectGetMinX(r), y0 = CGRectGetMinY(r), x1 = CGRectGetMaxX(r), y1 = CGRectGetMaxY(r);
    CGPathMoveToPoint(path, NULL, x0 + tl, y0);
    CGPathAddLineToPoint(path, NULL, x1 - tr, y0);
    CGPathAddCurveToPoint(path, NULL, x1 - tr * k, y0, x1, y0 + tr * k, x1, y0 + tr);
    CGPathAddLineToPoint(path, NULL, x1, y1 - br);
    CGPathAddCurveToPoint(path, NULL, x1, y1 - br * k, x1 - br * k, y1, x1 - br, y1);
    CGPathAddLineToPoint(path, NULL, x0 + bl, y1);
    CGPathAddCurveToPoint(path, NULL, x0 + bl * k, y1, x0, y1 - bl * k, x0, y1 - bl);
    CGPathAddLineToPoint(path, NULL, x0, y0 + tl);
    CGPathAddCurveToPoint(path, NULL, x0, y0 + tl * k, x0 + tl * k, y0, x0 + tl, y0);
    CGPathCloseSubpath(path);
}

static void add_rounded_rect(CGMutablePathRef path, CGRect r, simd_float4 radii) {
    SlimPathAddRoundedRect(path, r, (slim_corners){radii.x, radii.y, radii.z, radii.w});
}

/* A quad as WebKit has Core Graphics paint a box, `w` × `h` device pixels at
 * `scale`: the background over the whole border box (a colour, or a gradient
 * clipped to it), then a uniform border as the ring between the outer edge
 * and the inner one, filled even-odd. Core Graphics computes its own
 * coverage at a curve, which a distance field on the GPU only estimates, and
 * it dithers a gradient with a 64 × 64 pattern before rounding to 8 bits, so
 * a flat one-colour wash lands as a scatter of two neighbouring values. Drawn
 * into a clear premultiplied bitmap and composited source-over, the result is
 * the one Core Graphics draws straight over the ground, channel for channel
 * (checked for a gradient at ten alphas, no channel off), and WebKit anchors
 * the dither at the box's own top-left pixel, as this bitmap is. */
static uint8_t *draw_box(size_t w, size_t h, float scale, const slim_quad *q) {
    uint8_t *pixels = calloc(w * h * 4, 1);
    if (!pixels) {
        return NULL;
    }
    CGColorSpaceRef srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef ctx = CGBitmapContextCreate(pixels, w, h, 8, w * 4, srgb,
                                             (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
    /* y down, from the top-left, as the box is laid out. */
    CGContextTranslateCTM(ctx, 0, h);
    CGContextScaleCTM(ctx, 1, -1);
    CGRect outer = CGRectMake(0, 0, w, h);
    simd_float4 radii = simd_make_float4(q->radii.tl, q->radii.tr, q->radii.br, q->radii.bl) * scale;
    CGMutablePathRef shape = CGPathCreateMutable();
    /* WebKit's bleed avoidance: under an opaque border at least two device
     * pixels wide, the background is drawn one device pixel inside the
     * border box with its radii unchanged, so the border's antialiased
     * outer edge is the only one there. Fitted at a button's corner: this
     * leaves six pixels a level apart, drawing the background to the edge
     * leaves forty-three up to 51 apart. */
    bool shrink = q->border_width * scale >= 2 && q->border.a >= 1;
    add_rounded_rect(shape, shrink ? CGRectInset(outer, 1, 1) : outer, radii);

    slim_color top = q->fill, bottom = q->fill_end;
    if (q->gradient) {
        CGFloat comps[8] = {top.r, top.g, top.b, top.a, bottom.r, bottom.g, bottom.b, bottom.a};
        CGFloat locs[2] = {0, 1};
        CGGradientRef gradient = CGGradientCreateWithColorComponents(srgb, comps, locs, 2);
        CGContextSaveGState(ctx);
        CGContextAddPath(ctx, shape);
        CGContextClip(ctx);
        CGContextDrawLinearGradient(ctx, gradient, CGPointMake(0, 0), CGPointMake(0, h), 0);
        CGContextRestoreGState(ctx);
        CGGradientRelease(gradient);
    } else if (top.a > 0) {
        CGContextSetRGBFillColor(ctx, top.r, top.g, top.b, top.a);
        CGContextAddPath(ctx, shape);
        CGContextFillPath(ctx);
    }
    if (q->border_width > 0 && q->border.a > 0 && !q->border_later) {
        float bw = q->border_width * scale;
        CGMutablePathRef ring = CGPathCreateMutable();
        add_rounded_rect(ring, outer, radii);
        simd_float4 inner_radii = simd_max(radii - bw, simd_make_float4(0, 0, 0, 0));
        add_rounded_rect(ring, CGRectInset(outer, bw, bw), inner_radii);
        CGContextSetRGBFillColor(ctx, q->border.r, q->border.g, q->border.b, q->border.a);
        CGContextAddPath(ctx, ring);
        CGContextEOFillPath(ctx);
        CGPathRelease(ring);
    }
    CGPathRelease(shape);
    CGColorSpaceRelease(srgb);
    CGContextRelease(ctx);
    return pixels;
}

/* A vector as Core Graphics draws it, in the whole pixels of its device box. */
static uint8_t *draw_vector(const slim_display_list *list, const slim_vector *v, CGRect box,
                            float scale) {
    size_t w = (size_t)box.size.width, h = (size_t)box.size.height;
    uint8_t *pixels = calloc(w * h * 4, 1);
    if (!pixels) {
        return NULL;
    }
    CGColorSpaceRef srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef ctx = CGBitmapContextCreate(pixels, w, h, 8, w * 4, srgb,
                                             (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
    CGColorSpaceRelease(srgb);
    /* y down, from the box's top left. */
    CGContextTranslateCTM(ctx, 0, h);
    CGContextScaleCTM(ctx, 1, -1);
    CGContextTranslateCTM(ctx, -box.origin.x, -box.origin.y);
    SlimVectorDraw(ctx, list, v, scale);
    CGContextRelease(ctx);
    return pixels;
}

/* A shadow's cells as RGBA, the coverage in every channel. */
static uint8_t *draw_shadow_mask(const slim_shadow_mask *mask) {
    const size_t n = (size_t)mask->made_w * (size_t)mask->made_h;
    uint8_t *cells = slim_shadow_mask_cells(mask), *pixels = malloc(n * 4);
    for (size_t i = 0; cells && pixels && i < n; i++) {
        memset(pixels + i * 4, cells[i], 4);
    }
    if (!cells) {
        free(pixels);
        pixels = NULL;
    }
    free(cells);
    return pixels;
}

/* What `v` draws, wherever on the page it stands, as the bytes that key its
 * cell. A hash leads them, because NSData hashes only its first bytes and
 * two icons in one ink begin alike. */
static NSData *vector_key(const slim_display_list *list, const slim_vector *v, CGRect box,
                          float scale) {
    NSMutableData *key = [NSMutableData dataWithLength:sizeof(uint64_t)];
    float head[] = {(float)box.size.width, (float)box.size.height, v->rect.w, v->rect.h, scale,
                    v->ink.r, v->ink.g, v->ink.b, v->ink.a, v->is_symbol};
    [key appendBytes:head length:sizeof(head)];
    if (v->is_symbol) {
        const char *name = slim_dl_string(list, v->symbol.name);
        float set[] = {v->symbol.size, (float)v->symbol.weight};
        [key appendBytes:set length:sizeof(set)];
        [key appendBytes:name length:strlen(name)];
    } else {
        float grid[] = {v->shape.grid_w, v->shape.grid_h};
        [key appendBytes:grid length:sizeof(grid)];
    }
    for (uint32_t i = 0; !v->is_symbol && i < v->shape.part_count; i++) {
        slim_shape_part part = slim_dl_shape_part(list, v, i);
        size_t coords = 0;
        for (size_t k = 0; k < part.op_count; k++) {
            coords += slim_path_coords(part.ops[k]);
        }
        float paint[] = {(float)part.op_count, (float)part.paint, part.stroke_width};
        [key appendBytes:paint length:sizeof(paint)];
        [key appendBytes:part.ops length:part.op_count];
        [key appendBytes:part.coords length:coords * sizeof(float)];
    }
    uint64_t hash = 0xcbf29ce484222325ULL;
    const uint8_t *bytes = key.bytes;
    for (NSUInteger i = sizeof(hash); i < key.length; i++) {
        hash = (hash ^ bytes[i]) * 0x100000001b3ULL;
    }
    [key replaceBytesInRange:NSMakeRange(0, sizeof(hash)) withBytes:&hash];
    return key;
}

/* ---- The glyph atlas ---------------------------------------------------- */

typedef struct {
    uint16_t x, y, w, h;   /* texels in the atlas; w == 0 for an empty glyph */
    int16_t left, top;     /* pixel offset from the pen and baseline, y up */
} SlimGlyphSlot;

@interface SlimGlyphAtlas : NSObject
@property(nonatomic, readonly) id<MTLTexture> texture;
/* How many bitmaps it holds. */
@property(nonatomic, readonly) NSUInteger count;
/* Set when a bitmap that would fit an empty atlas found no room in this one.
 * Cells are never freed, so the renderer answers with a new atlas. */
@property(nonatomic) BOOL full;
- (instancetype)initWithDevice:(id<MTLDevice>)device;
- (BOOL)slot:(SlimGlyphSlot *)slot
        font:(CTFontRef)font
       glyph:(CGGlyph)glyph
    subpixel:(int)subpixel
         rgb:(uint32_t)rgb;
/* A `w` × `h` premultiplied RGBA bitmap under `key`: found in the atlas, or
 * drawn by `draw` and placed there. */
- (BOOL)image:(SlimGlyphSlot *)slot
          key:(id<NSCopying>)key
        width:(size_t)w
       height:(size_t)h
         draw:(uint8_t * (^)(void))draw;
@end

@implementation SlimGlyphAtlas {
    /* By a glyph's or a box's string, or by the bytes of a vector. */
    NSMutableDictionary<id<NSCopying>, NSValue *> *_slots;
    NSUInteger _penX, _penY, _rowHeight;
}

- (instancetype)initWithDevice:(id<MTLDevice>)device {
    if ((self = [super init])) {
        MTLTextureDescriptor *d =
            [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA8Unorm
                                                               width:kAtlasSize
                                                              height:kAtlasSize
                                                           mipmapped:NO];
        d.usage = MTLTextureUsageShaderRead;
        d.storageMode = device.hasUnifiedMemory ? MTLStorageModeShared : MTLStorageModeManaged;
        _texture = [device newTextureWithDescriptor:d];
        _slots = [NSMutableDictionary dictionary];
        /* One empty texel row and column at the origin keep (0,0) clear. */
        _penX = 1;
        _penY = 1;
    }
    return self;
}

- (NSUInteger)count {
    return _slots.count;
}

/* Moves the pen to where a `w` × `h` cell goes. NO when there is no room. */
- (BOOL)makeRoomForWidth:(size_t)w height:(size_t)h {
    if (w + 2 > kAtlasSize || h + 2 > kAtlasSize) {
        return NO;
    }
    if (_penX + w + 1 > kAtlasSize) {
        _penX = 1;
        _penY += _rowHeight + 1;
        _rowHeight = 0;
    }
    if (_penY + h + 1 > kAtlasSize) {
        _full = YES;
        return NO;
    }
    return YES;
}

/* One glyph drawn by Core Graphics in `rgb` (0xRRGGBB, opaque) over an opaque
 * `ground`, into `w` × `h` RGBA bytes, smoothed and positioned exactly as the
 * atlas cell needs it. */
static uint8_t *draw_glyph(CTFontRef font, CGGlyph glyph, CGPoint at, size_t w, size_t h,
                           uint32_t rgb, CGFloat ground) {
    uint8_t *pixels = calloc(w * h * 4, 1);
    if (!pixels) {
        return NULL;
    }
    CGColorSpaceRef srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef ctx = CGBitmapContextCreate(pixels, w, h, 8, w * 4, srgb,
                                             (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
    CGColorSpaceRelease(srgb);
    CGContextSetRGBFillColor(ctx, ground, ground, ground, 1);
    CGContextFillRect(ctx, CGRectMake(0, 0, w, h));
    CGContextSetRGBFillColor(ctx, ((rgb >> 16) & 255) / 255.0, ((rgb >> 8) & 255) / 255.0,
                             (rgb & 255) / 255.0, 1);
    CGContextSetShouldAntialias(ctx, true);
    /* Smoothed, as WebKit draws the deck's text: the deck leaves
     * `-webkit-font-smoothing` at `auto`, and macOS then darkens each stem a
     * little. The cell's one-pixel margin holds the dilation. */
    CGContextSetAllowsFontSmoothing(ctx, true);
    CGContextSetShouldSmoothFonts(ctx, true);
    CGContextSetAllowsFontSubpixelPositioning(ctx, true);
    CGContextSetShouldSubpixelPositionFonts(ctx, true);
    CGContextSetAllowsFontSubpixelQuantization(ctx, false);
    CGContextSetShouldSubpixelQuantizeFonts(ctx, false);
    CTFontDrawGlyphs(font, &glyph, &at, 1, ctx);
    CGContextRelease(ctx);
    return pixels;
}

- (BOOL)image:(SlimGlyphSlot *)slot
          key:(id<NSCopying>)key
        width:(size_t)w
       height:(size_t)h
         draw:(uint8_t * (^)(void))draw {
    NSValue *cached = _slots[key];
    if (cached) {
        [cached getValue:slot size:sizeof(*slot)];
        return YES;
    }
    if (w == 0 || h == 0 || ![self makeRoomForWidth:w height:h]) {
        return NO;
    }
    uint8_t *pixels = draw();
    if (!pixels) {
        return NO;
    }
    [_texture replaceRegion:MTLRegionMake2D(_penX, _penY, w, h)
                mipmapLevel:0
                  withBytes:pixels
                bytesPerRow:w * 4];
    free(pixels);
    SlimGlyphSlot s = {.x = (uint16_t)_penX, .y = (uint16_t)_penY, .w = (uint16_t)w, .h = (uint16_t)h};
    _penX += w + 1;
    _rowHeight = MAX(_rowHeight, h);
    _slots[key] = [NSValue valueWithBytes:&s objCType:@encode(SlimGlyphSlot)];
    *slot = s;
    return YES;
}

- (BOOL)slot:(SlimGlyphSlot *)slot
        font:(CTFontRef)font
       glyph:(CGGlyph)glyph
    subpixel:(int)subpixel
         rgb:(uint32_t)rgb {
    CFStringRef name = CTFontCopyPostScriptName(font);
    NSString *key = [NSString stringWithFormat:@"%@|%.2f|%u|%d|%06x", (__bridge NSString *)name,
                                               CTFontGetSize(font), glyph, subpixel, rgb];
    CFRelease(name);
    NSValue *cached = _slots[key];
    if (cached) {
        [cached getValue:slot size:sizeof(*slot)];
        return YES;
    }

    SlimGlyphSlot s = {0};
    CGRect bounds;
    CTFontGetBoundingRectsForGlyphs(font, kCTFontOrientationHorizontal, &glyph, &bounds, 1);
    CGFloat dx = (CGFloat)subpixel / kSubpixelSteps;
    if (!CGRectIsEmpty(bounds)) {
        long x0 = (long)floor(CGRectGetMinX(bounds) + dx) - 1;
        long y0 = (long)floor(CGRectGetMinY(bounds)) - 1;
        long x1 = (long)ceil(CGRectGetMaxX(bounds) + dx) + 1;
        long y1 = (long)ceil(CGRectGetMaxY(bounds)) + 1;
        size_t w = (size_t)(x1 - x0);
        size_t h = (size_t)(y1 - y0);

        if (![self makeRoomForWidth:w height:h]) {
            return NO;
        }

        /* The glyph as Core Graphics composites it in its own colour, which
         * is not a coverage mask tinted afterwards: smoothing shapes the
         * edge by the colour. Its blend is linear in what lies under it
         * (drawn over black, over white and over a third ground, the third
         * is predicted to within one level), so one draw over black gives
         * the premultiplied colour and one over white gives the alpha, and
         * source-over on the GPU then lands what Core Graphics would have
         * drawn on any ground. */
        CGPoint at = CGPointMake(-x0 + dx, -y0);
        uint8_t *over_black = draw_glyph(font, glyph, at, w, h, rgb, 0);
        uint8_t *over_white = draw_glyph(font, glyph, at, w, h, rgb, 1);
        if (!over_black || !over_white) {
            free(over_black);
            free(over_white);
            return NO;
        }
        for (size_t i = 0; i < w * h; i++) {
            int lift = 0;
            for (int c = 0; c < 3; c++) {
                lift += over_white[i * 4 + c] - over_black[i * 4 + c];
            }
            int alpha = 255 - (int)lround(lift / 3.0);
            alpha = alpha < 0 ? 0 : alpha > 255 ? 255 : alpha;
            for (int c = 0; c < 3; c++) {
                int v = over_black[i * 4 + c];
                over_black[i * 4 + c] = (uint8_t)(v > alpha ? alpha : v);
            }
            over_black[i * 4 + 3] = (uint8_t)alpha;
        }
        [_texture replaceRegion:MTLRegionMake2D(_penX, _penY, w, h)
                    mipmapLevel:0
                      withBytes:over_black
                    bytesPerRow:w * 4];
        free(over_black);
        free(over_white);

        s.x = (uint16_t)_penX;
        s.y = (uint16_t)_penY;
        s.w = (uint16_t)w;
        s.h = (uint16_t)h;
        s.left = (int16_t)x0;
        s.top = (int16_t)y1;
        _penX += w + 1;
        _rowHeight = MAX(_rowHeight, h);
    }
    _slots[key] = [NSValue valueWithBytes:&s objCType:@encode(SlimGlyphSlot)];
    *slot = s;
    return YES;
}

@end

/* ---- The renderer ------------------------------------------------------- */

typedef enum { DRAW_QUAD, DRAW_SHADOW, DRAW_GLYPH, DRAW_GROUP, DRAW_GROUP_END } SlimDrawKind;

typedef struct {
    SlimDrawKind kind;
    NSUInteger first;
    NSUInteger count;
    float opacity; /* a DRAW_GROUP's */
} SlimDraw;

@implementation SlimRenderer {
    id<MTLRenderPipelineState> _quadPipeline;
    id<MTLRenderPipelineState> _shadowPipeline;
    id<MTLRenderPipelineState> _glyphPipeline;
    id<MTLRenderPipelineState> _layerPipeline;
    id<MTLTexture> _layer;
    /* Made by the first glyph or Core Graphics box a list draws: 16 MB a
     * list of plain quads never needs. Until then `_blank` is bound where it
     * would be, so every pipeline's texture slot still has a texture. */
    SlimGlyphAtlas *_atlas;
    id<MTLTexture> _blank;
    NSMutableDictionary<NSString *, id> *_fonts;
    id<MTLBuffer> _frameBuffers[kFramesInFlight];
    NSUInteger _frame;
    dispatch_semaphore_t _inFlight;
    NSMutableData *_quads, *_shadows, *_glyphs, *_draws;
}

- (nullable instancetype)initWithDevice:(id<MTLDevice>)device error:(NSError **)error {
    if (!(self = [super init])) {
        return nil;
    }
    _device = device;
    _queue = [device newCommandQueue];

    MTLCompileOptions *options = [MTLCompileOptions new];
    options.languageVersion = MTLLanguageVersion3_1;
    id<MTLLibrary> library = [device newLibraryWithSource:SlimShaderSource()
                                                  options:options
                                                    error:error];
    if (!library) {
        return nil;
    }
    _quadPipeline = [self pipeline:library vertex:@"slim_quad_vertex"
                          fragment:@"slim_quad_fragment" error:error];
    _shadowPipeline = [self pipeline:library vertex:@"slim_shadow_vertex"
                            fragment:@"slim_shadow_fragment" error:error];
    _glyphPipeline = [self pipeline:library vertex:@"slim_glyph_vertex"
                           fragment:@"slim_glyph_fragment" error:error];
    _layerPipeline = [self pipeline:library vertex:@"slim_layer_vertex"
                           fragment:@"slim_layer_fragment" error:error];
    if (_layerPipeline) {
        /* The layer's fragment blends for itself, reading what is beneath. */
        MTLRenderPipelineDescriptor *d = [MTLRenderPipelineDescriptor new];
        d.vertexFunction = [library newFunctionWithName:@"slim_layer_vertex"];
        d.fragmentFunction = [library newFunctionWithName:@"slim_layer_fragment"];
        d.colorAttachments[0].pixelFormat = SlimPixelFormat;
        d.colorAttachments[0].blendingEnabled = NO;
        _layerPipeline = [_device newRenderPipelineStateWithDescriptor:d error:error];
    }
    if (!_quadPipeline || !_shadowPipeline || !_glyphPipeline || !_layerPipeline) {
        return nil;
    }
    MTLTextureDescriptor *blank =
        [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA8Unorm
                                                           width:1
                                                          height:1
                                                       mipmapped:NO];
    blank.usage = MTLTextureUsageShaderRead;
    blank.storageMode = MTLStorageModePrivate;
    _blank = [device newTextureWithDescriptor:blank];
    _fonts = [NSMutableDictionary dictionary];
    _inFlight = dispatch_semaphore_create(kFramesInFlight);
    _quads = [NSMutableData data];
    _shadows = [NSMutableData data];
    _glyphs = [NSMutableData data];
    _draws = [NSMutableData data];
    return self;
}

- (SlimGlyphAtlas *)atlas {
    if (!_atlas) {
        _atlas = [[SlimGlyphAtlas alloc] initWithDevice:_device];
    }
    return _atlas;
}

- (BOOL)madeAtlas {
    return _atlas != nil;
}

- (id<MTLRenderPipelineState>)pipeline:(id<MTLLibrary>)library
                                vertex:(NSString *)vertex
                              fragment:(NSString *)fragment
                                 error:(NSError **)error {
    MTLRenderPipelineDescriptor *d = [MTLRenderPipelineDescriptor new];
    d.vertexFunction = [library newFunctionWithName:vertex];
    d.fragmentFunction = [library newFunctionWithName:fragment];
    MTLRenderPipelineColorAttachmentDescriptor *c = d.colorAttachments[0];
    c.pixelFormat = SlimPixelFormat;
    c.blendingEnabled = YES;
    c.rgbBlendOperation = MTLBlendOperationAdd;
    c.alphaBlendOperation = MTLBlendOperationAdd;
    c.sourceRGBBlendFactor = MTLBlendFactorOne;
    c.sourceAlphaBlendFactor = MTLBlendFactorOne;
    c.destinationRGBBlendFactor = MTLBlendFactorOneMinusSourceAlpha;
    c.destinationAlphaBlendFactor = MTLBlendFactorOneMinusSourceAlpha;
    return [_device newRenderPipelineStateWithDescriptor:d error:error];
}

/* `font` at `size`, for rasterizing at device pixels. Cached. */
- (CTFontRef)font:(CTFontRef)font atSize:(CGFloat)size {
    CFStringRef name = CTFontCopyPostScriptName(font);
    NSString *key = [NSString stringWithFormat:@"=%@|%.3f", (__bridge NSString *)name, size];
    CFRelease(name);
    id cached = _fonts[key];
    if (cached) {
        return (__bridge CTFontRef)cached;
    }
    CTFontRef sized = CTFontCreateCopyWithAttributes(font, size, NULL, NULL);
    _fonts[key] = (__bridge_transfer id)sized;
    return sized;
}

- (void)appendText:(const slim_text *)text list:(const slim_display_list *)list scale:(float)scale {
    NSString *string = [NSString stringWithUTF8String:slim_dl_string(list, text->text)];
    if (string.length == 0) {
        return;
    }
    CTFontRef font = SlimFontResolve(slim_dl_string(list, text->family), text->weight, text->size);
    CTLineRef line = SlimLineCreate(font, string, text->tracking);
    simd_float4 color = premultiplied(text->color);
    uint32_t rgb = (uint32_t)lroundf(text->color.r * 255) << 16 |
                   (uint32_t)lroundf(text->color.g * 255) << 8 | (uint32_t)lroundf(text->color.b * 255);
    float baseline = roundf(text->origin.y * scale);
    /* An `overflow: hidden` box cuts its glyphs on its pixel-snapped edges. */
    float clip_x0 = -INFINITY, clip_y0 = -INFINITY, clip_x1 = INFINITY, clip_y1 = INFINITY;
    if (text->clipped) {
        clip_x0 = roundf(text->clip.x * scale);
        clip_y0 = roundf(text->clip.y * scale);
        clip_x1 = roundf((text->clip.x + text->clip.w) * scale);
        clip_y1 = roundf((text->clip.y + text->clip.h) * scale);
    }

    CFArrayRef runs = CTLineGetGlyphRuns(line);
    for (CFIndex r = 0; r < CFArrayGetCount(runs); r++) {
        CTRunRef run = CFArrayGetValueAtIndex(runs, r);
        CTFontRef runFont = CFDictionaryGetValue(CTRunGetAttributes(run), kCTFontAttributeName);
        CTFontRef pixelFont = [self font:runFont ?: font atSize:CTFontGetSize(runFont ?: font) * scale];
        CFIndex n = CTRunGetGlyphCount(run);
        CGGlyph *glyphs = malloc(sizeof(CGGlyph) * (size_t)n);
        CGPoint *positions = malloc(sizeof(CGPoint) * (size_t)n);
        CTRunGetGlyphs(run, CFRangeMake(0, 0), glyphs);
        CTRunGetPositions(run, CFRangeMake(0, 0), positions);
        /* The origin is taken as given: a component's box sits on layout
         * units, but a centred label's text starts half its box's rounding
         * inside it, an exact float, and that is the x WebKit quantizes. */
        double origin_x = text->origin.x;
        /* How finely Core Graphics places a glyph, in user-space units:
         * a quarter, and a sixth for small text. Measured at 2x by moving a
         * line 1/64 px at a time: a glyph at 8.3 px steps every 1/6 px and
         * one at 8.375 px every 1/4 px. */
        double quantum = text->size < 8.35f ? 6 : 4;
        for (CFIndex i = 0; i < n; i++) {
            /* Where Core Graphics puts the glyph when WebKit draws it: with
             * subpixel quantization on, a glyph's x is truncated to the
             * quantum before it is rasterized, so at 2x a 14 px glyph lands
             * on a whole or a half device pixel and an 8 px one on a third.
             * Measured, not assumed: CG draws a 14 px glyph at 20 + k/64 px
             * on 20 for k < 32 and on 20.5 for k >= 32, and a line placed
             * this way matches the deck's glyphs to the pixel. A glyph less
             * than a thousandth of a device pixel short of a step is put on
             * it, measured too: a line's advances can sum to a hair under. */
            double user =
                floor((origin_x + positions[i].x + 0.001 / scale) * quantum) / quantum;
            double pen = user * scale;
            double whole = floor(pen);
            int sub = (int)lround((pen - whole) * kSubpixelSteps);
            if (sub == kSubpixelSteps) {
                whole += 1;
                sub = 0;
            }
            SlimGlyphSlot slot;
            if (![[self atlas] slot:&slot font:pixelFont glyph:glyphs[i] subpixel:sub rgb:rgb] ||
                slot.w == 0) {
                continue;
            }
            SlimGlyphInstance g = {
                .rect = simd_make_float4((float)whole + slot.left,
                                         baseline - (float)positions[i].y * scale - slot.top,
                                         slot.w, slot.h),
                .uv = simd_make_float4(slot.x, slot.y, slot.w, slot.h),
                .color = color,
            };
            if (text->clipped) {
                /* Glyph rects sit on whole device pixels, so the cut moves
                 * the atlas window by whole texels. */
                float x0 = fmaxf(g.rect.x, clip_x0), y0 = fmaxf(g.rect.y, clip_y0);
                float x1 = fminf(g.rect.x + g.rect.z, clip_x1);
                float y1 = fminf(g.rect.y + g.rect.w, clip_y1);
                if (x1 <= x0 || y1 <= y0) {
                    continue;
                }
                g.uv = simd_make_float4(g.uv.x + (x0 - g.rect.x), g.uv.y + (y0 - g.rect.y),
                                        x1 - x0, y1 - y0);
                g.rect = simd_make_float4(x0, y0, x1 - x0, y1 - y0);
            }
            [_glyphs appendBytes:&g length:sizeof(g)];
        }
        free(glyphs);
        free(positions);
    }
    CFRelease(line);
}

/* A vector is a quad that shows its cell of the atlas. One wider or taller
 * than the atlas itself is not drawn. */
- (void)appendVector:(const slim_vector *)v list:(const slim_display_list *)list scale:(float)scale {
    CGRect box = SlimVectorDeviceBox(v, scale);
    if (CGRectIsEmpty(box) || v->ink.a <= 0) {
        return;
    }
    SlimGlyphSlot slot;
    if (![[self atlas] image:&slot
                         key:vector_key(list, v, box, scale)
                       width:(size_t)box.size.width
                      height:(size_t)box.size.height
                        draw:^uint8_t * {
                    return draw_vector(list, v, box, scale);
                  }]) {
        return;
    }
    SlimQuadInstance inst = {
        .rect = simd_make_float4((float)box.origin.x, (float)box.origin.y, (float)box.size.width,
                                 (float)box.size.height) / scale,
        .uv = simd_make_float4(slot.x, slot.y, slot.w, slot.h),
        .textured = 1,
    };
    NSUInteger before = _quads.length / sizeof(inst);
    [_quads appendBytes:&inst length:sizeof(inst)];
    [self noteDraw:DRAW_QUAD before:before after:before + 1];
}

- (void)noteDraw:(SlimDrawKind)kind before:(NSUInteger)before after:(NSUInteger)after {
    if (after == before) {
        return;
    }
    SlimDraw *draws = _draws.mutableBytes;
    NSUInteger n = _draws.length / sizeof(SlimDraw);
    if (n > 0 && draws[n - 1].kind == kind) {
        draws[n - 1].count += after - before;
        return;
    }
    SlimDraw d = {kind, before, after - before, 1};
    [_draws appendBytes:&d length:sizeof(d)];
}

/* A group marker: never merged with its neighbours. */
- (void)noteGroup:(SlimDrawKind)kind opacity:(float)opacity {
    SlimDraw d = {kind, 0, 0, opacity};
    [_draws appendBytes:&d length:sizeof(d)];
}

/* The offscreen layer a group draws into, as large as the target. */
- (id<MTLTexture>)layerFor:(id<MTLTexture>)target {
    if (_layer.width != target.width || _layer.height != target.height) {
        MTLTextureDescriptor *d =
            [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:SlimPixelFormat
                                                               width:target.width
                                                              height:target.height
                                                           mipmapped:NO];
        d.usage = MTLTextureUsageRenderTarget | MTLTextureUsageShaderRead;
        d.storageMode = MTLStorageModePrivate;
        _layer = [_device newTextureWithDescriptor:d];
    }
    return _layer;
}

static NSUInteger align256(NSUInteger n) { return (n + 255) & ~(NSUInteger)255; }

/* Turns `list` into instances and draws, placing what it needs in the atlas. */
- (void)buildList:(const slim_display_list *)list scale:(float)scale {
    _quads.length = 0;
    _shadows.length = 0;
    _glyphs.length = 0;
    _draws.length = 0;

    for (size_t i = 0; i < list->count; i++) {
        const slim_element *el = &list->elements[i];
        switch (el->kind) {
        case SLIM_EL_QUAD: {
            const slim_quad *q = &el->quad;
            /* WebKit paints a box with its edges snapped to the device-pixel
             * grid, each edge rounded on its own; a fractional edge would be
             * antialiased across two rows where the deck's is one. An
             * unsnapped quad keeps its edges, and the shader's coverage
             * shades the pixels they cross. */
            float l = q->rect.x, t = q->rect.y;
            float r = q->rect.x + q->rect.w, b = q->rect.y + q->rect.h;
            if (!q->unsnapped) {
                l = roundf(l * scale) / scale;
                t = roundf(t * scale) / scale;
                r = roundf(r * scale) / scale;
                b = roundf(b * scale) / scale;
            }
            SlimQuadInstance inst = {
                .rect = simd_make_float4(l, t, r - l, b - t),
                .radii = simd_make_float4(q->radii.tl, q->radii.tr, q->radii.br, q->radii.bl),
                .fill_top = premultiplied(q->fill),
                .fill_bottom = premultiplied(q->fill_end),
                .border_color = premultiplied(q->border),
                .border_width = q->border_later ? 0 : q->border_width,
            };
            bool rounded = q->radii.tl > 0 || q->radii.tr > 0 || q->radii.br > 0 || q->radii.bl > 0;
            if (q->gradient || rounded) {
                size_t w = (size_t)lroundf((r - l) * scale), h = (size_t)lroundf((b - t) * scale);
                slim_quad box = *q;
                NSString *key = [NSString
                    stringWithFormat:@"box|%zu|%zu|%d|%d|%.4f,%.4f,%.4f,%.4f|%.6f,%.6f,%.6f,%.6f|%.6f,%.6f,%.6f,%.6f|%.4f|%.6f,%.6f,%.6f,%.6f",
                                     w, h, box.gradient, box.border_later, box.radii.tl, box.radii.tr, box.radii.br,
                                     box.radii.bl, box.fill.r, box.fill.g, box.fill.b, box.fill.a,
                                     box.fill_end.r, box.fill_end.g, box.fill_end.b, box.fill_end.a,
                                     box.border_width, box.border.r, box.border.g, box.border.b,
                                     box.border.a];
                SlimGlyphSlot slot;
                if ([[self atlas] image:&slot
                                    key:key
                                  width:w
                                 height:h
                                   draw:^uint8_t * {
                               return draw_box(w, h, scale, &box);
                             }]) {
                    inst.uv = simd_make_float4(slot.x, slot.y, slot.w, slot.h);
                    inst.textured = 1;
                    /* The bitmap holds the whole box, its curves and border included. */
                    inst.radii = simd_make_float4(0, 0, 0, 0);
                    inst.border_width = 0;
                }
            }
            NSUInteger before = _quads.length / sizeof(inst);
            [_quads appendBytes:&inst length:sizeof(inst)];
            [self noteDraw:DRAW_QUAD before:before after:before + 1];
            break;
        }
        case SLIM_EL_SHADOW: {
            const slim_shadow *s = &el->shadow;
            if (s->blur <= 0) {
                /* The box itself, in the shadow's colour. */
                float spread = s->spread, radius = s->radius > 0 ? fmaxf(s->radius + spread, 0) : 0;
                float l = roundf((s->rect.x + s->offset.x - spread) * scale) / scale;
                float t = roundf((s->rect.y + s->offset.y - spread) * scale) / scale;
                float r = roundf((s->rect.x + s->offset.x + s->rect.w + spread) * scale) / scale;
                float b = roundf((s->rect.y + s->offset.y + s->rect.h + spread) * scale) / scale;
                SlimQuadInstance box = {
                    .rect = simd_make_float4(l, t, r - l, b - t),
                    .radii = simd_make_float4(radius, radius, radius, radius),
                    .fill_top = premultiplied(s->color),
                    .fill_bottom = premultiplied(s->color),
                };
                NSUInteger at = _quads.length / sizeof(box);
                [_quads appendBytes:&box length:sizeof(box)];
                [self noteDraw:DRAW_QUAD before:at after:at + 1];
                break;
            }
            slim_shadow_mask mask;
            if (!slim_shadow_mask_of(&mask, s, scale)) {
                break;
            }
            SlimGlyphSlot slot;
            NSString *key = [NSString stringWithFormat:@"shadow|%d|%d|%d|%.4f|%.4f|%.4f", mask.made_w, mask.made_h,
                                                       mask.diameter, mask.radius, mask.short_w, mask.short_h];
            if (![[self atlas] image:&slot
                                 key:key
                               width:(size_t)mask.made_w
                              height:(size_t)mask.made_h
                                draw:^uint8_t * {
                            return draw_shadow_mask(&mask);
                          }]) {
                break;
            }
            SlimShadowInstance inst = {
                .rect = simd_make_float4(mask.x, mask.y, mask.w, mask.h),
                .uv = simd_make_float4(slot.x, slot.y, slot.w, slot.h),
                .color = premultiplied(s->color),
            };
            NSUInteger before = _shadows.length / sizeof(inst);
            [_shadows appendBytes:&inst length:sizeof(inst)];
            [self noteDraw:DRAW_SHADOW before:before after:before + 1];
            break;
        }
        case SLIM_EL_TEXT: {
            NSUInteger before = _glyphs.length / sizeof(SlimGlyphInstance);
            [self appendText:&el->text list:list scale:scale];
            [self noteDraw:DRAW_GLYPH before:before after:_glyphs.length / sizeof(SlimGlyphInstance)];
            break;
        }
        case SLIM_EL_VECTOR:
            [self appendVector:&el->vector list:list scale:scale];
            break;
        case SLIM_EL_GROUP:
            [self noteGroup:DRAW_GROUP opacity:el->group.opacity];
            break;
        case SLIM_EL_GROUP_END:
            [self noteGroup:DRAW_GROUP_END opacity:1];
            break;
        }
    }
}

- (void)encodeList:(const slim_display_list *)list
     commandBuffer:(id<MTLCommandBuffer>)commandBuffer
            target:(id<MTLTexture>)target
             clear:(slim_color)clear
             scale:(float)scale {
    dispatch_semaphore_wait(_inFlight, DISPATCH_TIME_FOREVER);

    /* A list that finds the atlas full of what earlier lists drew starts it
     * over and is built again, since its first cells are in the old one. A
     * frame in flight keeps the old texture through its command buffer. A
     * list too large for an atlas of its own loses what does not fit. */
    BOOL held = _atlas.count > 0;
    _atlas.full = NO;
    [self buildList:list scale:scale];
    if (held && _atlas.full) {
        _atlas = nil;
        [self buildList:list scale:scale];
    }

    NSUInteger quadOffset = 0;
    NSUInteger shadowOffset = align256(quadOffset + _quads.length);
    NSUInteger glyphOffset = align256(shadowOffset + _shadows.length);
    NSUInteger total = MAX(align256(glyphOffset + _glyphs.length), (NSUInteger)256);

    NSUInteger slot = _frame++ % kFramesInFlight;
    id<MTLBuffer> buffer = _frameBuffers[slot];
    if (buffer.length < total) {
        buffer = [_device newBufferWithLength:total * 2 options:MTLResourceStorageModeShared];
        _frameBuffers[slot] = buffer;
    }
    uint8_t *bytes = buffer.contents;
    memcpy(bytes + quadOffset, _quads.bytes, _quads.length);
    memcpy(bytes + shadowOffset, _shadows.bytes, _shadows.length);
    memcpy(bytes + glyphOffset, _glyphs.bytes, _glyphs.length);

    MTLRenderPassDescriptor *pass = [MTLRenderPassDescriptor renderPassDescriptor];
    pass.colorAttachments[0].texture = target;
    pass.colorAttachments[0].loadAction = MTLLoadActionClear;
    pass.colorAttachments[0].storeAction = MTLStoreActionStore;
    simd_float4 c = premultiplied(clear);
    pass.colorAttachments[0].clearColor = MTLClearColorMake(c.x, c.y, c.z, c.w);

    SlimUniforms uniforms = {
        .viewport = simd_make_float2((float)target.width / scale, (float)target.height / scale),
        .scale = scale,
    };

    id<MTLRenderCommandEncoder> enc = [commandBuffer renderCommandEncoderWithDescriptor:pass];
    enc.label = @"slim";
    id<MTLTexture> atlas = _atlas ? _atlas.texture : _blank;
    void (^prepare)(id<MTLRenderCommandEncoder>) = ^(id<MTLRenderCommandEncoder> e) {
      [e setVertexBytes:&uniforms length:sizeof(uniforms) atIndex:0];
      [e setFragmentBytes:&uniforms length:sizeof(uniforms) atIndex:0];
      [e setFragmentTexture:atlas atIndex:0];
    };
    prepare(enc);

    const SlimDraw *draws = _draws.bytes;
    NSUInteger drawCount = _draws.length / sizeof(SlimDraw);
    int depth = 0;
    float groupOpacity = 1;
    for (NSUInteger i = 0; i < drawCount; i++) {
        const SlimDraw *d = &draws[i];
        NSUInteger offset = 0;
        if (d->kind == DRAW_GROUP) {
            if (depth++ > 0) {
                continue;
            }
            /* The group's elements go to a cleared layer of their own. */
            [enc endEncoding];
            MTLRenderPassDescriptor *layerPass = [MTLRenderPassDescriptor renderPassDescriptor];
            layerPass.colorAttachments[0].texture = [self layerFor:target];
            layerPass.colorAttachments[0].loadAction = MTLLoadActionClear;
            layerPass.colorAttachments[0].storeAction = MTLStoreActionStore;
            layerPass.colorAttachments[0].clearColor = MTLClearColorMake(0, 0, 0, 0);
            enc = [commandBuffer renderCommandEncoderWithDescriptor:layerPass];
            enc.label = @"slim group";
            prepare(enc);
            groupOpacity = d->opacity;
            continue;
        }
        if (d->kind == DRAW_GROUP_END) {
            if (depth == 0 || --depth > 0) {
                continue;
            }
            /* Then the layer is composited onto the target once. */
            [enc endEncoding];
            MTLRenderPassDescriptor *back = [MTLRenderPassDescriptor renderPassDescriptor];
            back.colorAttachments[0].texture = target;
            back.colorAttachments[0].loadAction = MTLLoadActionLoad;
            back.colorAttachments[0].storeAction = MTLStoreActionStore;
            enc = [commandBuffer renderCommandEncoderWithDescriptor:back];
            enc.label = @"slim";
            prepare(enc);
            [enc setRenderPipelineState:_layerPipeline];
            [enc setFragmentTexture:_layer atIndex:1];
            [enc setFragmentBytes:&groupOpacity length:sizeof(groupOpacity) atIndex:2];
            [enc drawPrimitives:MTLPrimitiveTypeTriangleStrip vertexStart:0 vertexCount:4];
            continue;
        }
        switch (d->kind) {
        case DRAW_QUAD:
            [enc setRenderPipelineState:_quadPipeline];
            offset = quadOffset + d->first * sizeof(SlimQuadInstance);
            break;
        case DRAW_SHADOW:
            [enc setRenderPipelineState:_shadowPipeline];
            offset = shadowOffset + d->first * sizeof(SlimShadowInstance);
            break;
        case DRAW_GLYPH:
            [enc setRenderPipelineState:_glyphPipeline];
            offset = glyphOffset + d->first * sizeof(SlimGlyphInstance);
            break;
        case DRAW_GROUP:
        case DRAW_GROUP_END:
            break;
        }
        [enc setVertexBuffer:buffer offset:offset atIndex:1];
        [enc setFragmentBuffer:buffer offset:offset atIndex:1];
        [enc drawPrimitives:MTLPrimitiveTypeTriangleStrip
                vertexStart:0
                vertexCount:4
              instanceCount:d->count];
    }
    [enc endEncoding];

    dispatch_semaphore_t inFlight = _inFlight;
    [commandBuffer addCompletedHandler:^(__unused id<MTLCommandBuffer> cb) {
      dispatch_semaphore_signal(inFlight);
    }];
}

@end
