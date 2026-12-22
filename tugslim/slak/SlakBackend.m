/*
 * SlakBackend.m — the display list into a Core Graphics context.
 */
#import "SlakBackend.h"

#import <CoreText/CoreText.h>

#import "SlimFonts.h"
#import "SlimRenderer.h"
#import "slim_shadow.h"
#import "SlimVector.h"

#include <math.h>

static NSError *slak_error(NSString *message) {
    return [NSError errorWithDomain:@"slak"
                               code:1
                           userInfo:@{NSLocalizedDescriptionKey : message}];
}

/* A box's edges in device pixels: snapped to the grid one edge at a time,
 * as WebKit paints a box, unless the quad asks to keep them. */
static CGRect device_rect(slim_rect r, float scale, bool snap) {
    float l = r.x * scale, t = r.y * scale;
    float rr = (r.x + r.w) * scale, b = (r.y + r.h) * scale;
    if (snap) {
        l = roundf(l);
        t = roundf(t);
        rr = roundf(rr);
        b = roundf(b);
    }
    return CGRectMake(l, t, rr - l, b - t);
}

static slim_corners scaled(slim_corners c, float scale) {
    return (slim_corners){c.tl * scale, c.tr * scale, c.br * scale, c.bl * scale};
}

/* The background over the border box (a colour, or a gradient clipped to
 * the shape), then a uniform inside border as the ring between the outer
 * edge and the inner one, filled even-odd: the order and the shapes the
 * Metal backend's Core Graphics boxes use, drawn in place. */
static void draw_quad(CGContextRef ctx, CGColorSpaceRef srgb, const slim_quad *q, float scale) {
    CGRect outer = device_rect(q->rect, scale, !q->unsnapped);
    if (outer.size.width <= 0 || outer.size.height <= 0) {
        return;
    }
    slim_corners radii = scaled(q->radii, scale);
    /* WebKit's bleed avoidance: under an opaque border at least two device
     * pixels wide, the background stops one device pixel inside the border
     * box, so the border's antialiased outer edge is the only one there. */
    bool shrink = q->border_width * scale >= 2 && q->border.a >= 1;
    CGMutablePathRef shape = CGPathCreateMutable();
    SlimPathAddRoundedRect(shape, shrink ? CGRectInset(outer, 1, 1) : outer, radii);
    if (q->gradient) {
        CGFloat comps[8] = {q->fill.r,     q->fill.g,     q->fill.b,     q->fill.a,
                            q->fill_end.r, q->fill_end.g, q->fill_end.b, q->fill_end.a};
        CGFloat locs[2] = {0, 1};
        CGGradientRef gradient = CGGradientCreateWithColorComponents(srgb, comps, locs, 2);
        CGContextSaveGState(ctx);
        CGContextAddPath(ctx, shape);
        CGContextClip(ctx);
        CGContextDrawLinearGradient(ctx, gradient, CGPointMake(0, CGRectGetMinY(outer)),
                                    CGPointMake(0, CGRectGetMaxY(outer)), 0);
        CGContextRestoreGState(ctx);
        CGGradientRelease(gradient);
    } else if (q->fill.a > 0) {
        CGContextSetRGBFillColor(ctx, q->fill.r, q->fill.g, q->fill.b, q->fill.a);
        CGContextAddPath(ctx, shape);
        CGContextFillPath(ctx);
    }
    CGPathRelease(shape);
    if (q->border_width > 0 && q->border.a > 0 && !q->border_later) {
        CGFloat bw = q->border_width * scale;
        CGMutablePathRef ring = CGPathCreateMutable();
        SlimPathAddRoundedRect(ring, outer, radii);
        slim_corners inner = {fmaxf(radii.tl - (float)bw, 0), fmaxf(radii.tr - (float)bw, 0),
                              fmaxf(radii.br - (float)bw, 0), fmaxf(radii.bl - (float)bw, 0)};
        SlimPathAddRoundedRect(ring, CGRectInset(outer, bw, bw), inner);
        CGContextSetRGBFillColor(ctx, q->border.r, q->border.g, q->border.b, q->border.a);
        CGContextAddPath(ctx, ring);
        CGContextEOFillPath(ctx);
        CGPathRelease(ring);
    }
}

/* An outer box shadow: WebKit's mask in the shadow's colour, a picture of one
 * pixel a point that Core Graphics scales up, as it does for WebKit
 * (slim_shadow.h). With no blur it is the box itself, in the colour. */
static void draw_shadow(CGContextRef ctx, CGColorSpaceRef srgb, const slim_shadow *s,
                        float scale) {
    if (s->color.a <= 0) {
        return;
    }
    if (s->blur <= 0) {
        float spread = s->spread;
        slim_quad box = {.rect = {s->rect.x + s->offset.x - spread, s->rect.y + s->offset.y - spread,
                                  s->rect.w + 2 * spread, s->rect.h + 2 * spread},
                         .radii = slim_radius(s->radius > 0 ? fmaxf(s->radius + spread, 0) : 0),
                         .fill = s->color,
                         .fill_end = s->color};
        draw_quad(ctx, srgb, &box, scale);
        return;
    }
    slim_shadow_mask mask;
    if (!slim_shadow_mask_of(&mask, s, scale)) {
        return;
    }
    uint8_t *cells = slim_shadow_mask_cells(&mask);
    const size_t w = (size_t)mask.w, h = (size_t)mask.h;
    CGContextRef bitmap = CGBitmapContextCreate(NULL, w, h, 8, w * 4, srgb,
                                                (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
    if (!cells || !bitmap) {
        free(cells);
        CGContextRelease(bitmap);
        return;
    }
    uint8_t *pixels = CGBitmapContextGetData(bitmap);
    const size_t stride = CGBitmapContextGetBytesPerRow(bitmap);
    const float ink[4] = {s->color.r * s->color.a, s->color.g * s->color.a, s->color.b * s->color.a,
                          s->color.a};
    for (int y = 0; y < mask.h; y++) {
        const uint8_t *row = cells + slim_shadow_cell(y, mask.h, mask.made_h) * mask.made_w;
        uint8_t *out = pixels + (size_t)y * stride;
        for (int x = 0; x < mask.w; x++) {
            const uint8_t a = row[slim_shadow_cell(x, mask.w, mask.made_w)];
            for (int c = 0; c < 4; c++) {
                *out++ = (uint8_t)lroundf(ink[c] * a);
            }
        }
    }
    free(cells);
    CGImageRef image = CGBitmapContextCreateImage(bitmap);
    CGContextRelease(bitmap);
    /* The context's y runs down, and an image is drawn up. */
    const CGFloat across = mask.w * scale, down = mask.h * scale;
    CGContextSaveGState(ctx);
    CGContextTranslateCTM(ctx, mask.x * scale, mask.y * scale + down);
    CGContextScaleCTM(ctx, 1, -1);
    CGContextDrawImage(ctx, CGRectMake(0, 0, across, down), image);
    CGContextRestoreGState(ctx);
    CGImageRelease(image);
}

/* One line of text through Core Text, as WebKit draws the deck's: font
 * smoothing on, and glyphs placed by Core Graphics with its own subpixel
 * positioning and quantization, so the quantum the Metal backend measured
 * and reproduces is applied here by the system that defines it. */
static void draw_text(CGContextRef ctx, const slim_display_list *list, const slim_text *text,
                      float scale) {
    NSString *string = [NSString stringWithUTF8String:slim_dl_string(list, text->text)];
    if (string.length == 0 || text->color.a <= 0) {
        return;
    }
    CTFontRef font = SlimFontResolve(slim_dl_string(list, text->family), text->weight, text->size);
    CTLineRef line = SlimLineCreate(font, string, text->tracking);
    CGContextSaveGState(ctx);
    if (text->clipped) {
        /* `overflow: hidden` cuts on the box's pixel-snapped edges. */
        CGContextClipToRect(ctx, device_rect(text->clip, scale, true));
    }
    /* The baseline sits on a whole device pixel, as WebKit's does. */
    CGFloat baseline = roundf(text->origin.y * scale) / scale;
    CGContextScaleCTM(ctx, scale, scale);
    /* User space is y down, so the glyphs are flipped back upright. Glyph
     * positions are in text space, which that flip turns over too: a
     * baseline `y` down the page is `-y` there. */
    CGContextSetTextMatrix(ctx, CGAffineTransformMakeScale(1, -1));
    CGContextSetRGBFillColor(ctx, text->color.r, text->color.g, text->color.b, text->color.a);
    CGContextSetShouldAntialias(ctx, true);
    CGContextSetAllowsFontSmoothing(ctx, true);
    CGContextSetShouldSmoothFonts(ctx, true);
    CGContextSetAllowsFontSubpixelPositioning(ctx, true);
    CGContextSetShouldSubpixelPositionFonts(ctx, true);
    CGContextSetAllowsFontSubpixelQuantization(ctx, true);
    CGContextSetShouldSubpixelQuantizeFonts(ctx, true);

    CFArrayRef runs = CTLineGetGlyphRuns(line);
    for (CFIndex r = 0; r < CFArrayGetCount(runs); r++) {
        CTRunRef run = CFArrayGetValueAtIndex(runs, r);
        CTFontRef runFont = CFDictionaryGetValue(CTRunGetAttributes(run), kCTFontAttributeName);
        CFIndex n = CTRunGetGlyphCount(run);
        if (n == 0) {
            continue;
        }
        CGGlyph *glyphs = malloc(sizeof(CGGlyph) * (size_t)n);
        CGPoint *positions = malloc(sizeof(CGPoint) * (size_t)n);
        if (glyphs && positions) {
            CTRunGetGlyphs(run, CFRangeMake(0, 0), glyphs);
            CTRunGetPositions(run, CFRangeMake(0, 0), positions);
            for (CFIndex i = 0; i < n; i++) {
                positions[i] =
                    CGPointMake(text->origin.x + positions[i].x, -baseline + positions[i].y);
            }
            CTFontDrawGlyphs(runFont ?: font, glyphs, positions, (size_t)n, ctx);
        }
        free(glyphs);
        free(positions);
    }
    CGContextRestoreGState(ctx);
    CFRelease(line);
}

void SlakDrawList(CGContextRef ctx, const slim_display_list *list, float scale) {
    CGColorSpaceRef srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextSaveGState(ctx);
    int depth = 0;
    for (size_t i = 0; i < list->count; i++) {
        const slim_element *el = &list->elements[i];
        switch (el->kind) {
        case SLIM_EL_QUAD:
            draw_quad(ctx, srgb, &el->quad, scale);
            break;
        case SLIM_EL_SHADOW:
            draw_shadow(ctx, srgb, &el->shadow, scale);
            break;
        case SLIM_EL_TEXT:
            draw_text(ctx, list, &el->text, scale);
            break;
        case SLIM_EL_VECTOR:
            SlimVectorDraw(ctx, list, &el->vector, scale);
            break;
        case SLIM_EL_GROUP:
            /* Groups do not nest: an inner one draws into the outer's layer
             * at full strength. */
            if (depth++ == 0) {
                CGContextSaveGState(ctx);
                CGContextSetAlpha(ctx, fminf(fmaxf(el->group.opacity, 0), 1));
                CGContextBeginTransparencyLayer(ctx, NULL);
            }
            break;
        case SLIM_EL_GROUP_END:
            if (depth > 0 && --depth == 0) {
                CGContextEndTransparencyLayer(ctx);
                CGContextRestoreGState(ctx);
            }
            break;
        }
    }
    if (depth > 0) {
        /* A group the list never closed still composites. */
        CGContextEndTransparencyLayer(ctx);
        CGContextRestoreGState(ctx);
    }
    CGContextRestoreGState(ctx);
    CGColorSpaceRelease(srgb);
}

SlimPixels *SlakDrawOffscreen(const slim_display_list *list, NSUInteger width, NSUInteger height,
                              float scale, slim_color clear, NSError **error) {
    size_t pw = (size_t)lroundf((float)width * scale);
    size_t ph = (size_t)lroundf((float)height * scale);
    if (pw == 0 || ph == 0) {
        if (error) *error = slak_error(@"an offscreen draw needs a non-empty size");
        return nil;
    }
    size_t bytesPerRow = pw * 4;
    NSMutableData *data = [NSMutableData dataWithLength:bytesPerRow * ph];
    if (!data) {
        if (error) *error = slak_error(@"no memory for the offscreen bitmap");
        return nil;
    }
    CGColorSpaceRef srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef ctx = CGBitmapContextCreate(
        data.mutableBytes, pw, ph, 8, bytesPerRow, srgb,
        (CGBitmapInfo)kCGImageAlphaPremultipliedFirst | kCGBitmapByteOrder32Little);
    CGColorSpaceRelease(srgb);
    if (!ctx) {
        if (error) *error = slak_error(@"cannot make the offscreen bitmap context");
        return nil;
    }
    /* The bitmap's first row is the top one; user space is y down from it. */
    CGContextTranslateCTM(ctx, 0, ph);
    CGContextScaleCTM(ctx, 1, -1);
    CGContextSetRGBFillColor(ctx, clear.r, clear.g, clear.b, clear.a);
    CGContextFillRect(ctx, CGRectMake(0, 0, pw, ph));
    SlakDrawList(ctx, list, scale);
    CGContextFlush(ctx);
    CGContextRelease(ctx);
    return [[SlimPixels alloc] initWithWidth:pw height:ph bytesPerRow:bytesPerRow data:data];
}
