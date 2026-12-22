/*
 * SlimVector.m — shapes and symbols through Core Graphics.
 */
#import "SlimVector.h"

#import "SlimSymbol.h"

#include <math.h>

/* WebKit starts an `<svg>` on a whole device pixel, wherever layout put its
 * box, a half rounding up. Measured: at 2x an icon a quarter point off is
 * drawn half a point off, and one three quarters off a whole point. */
static CGFloat device_pixel(float v, float scale) { return floor((CGFloat)v * scale + 0.5); }

CGRect SlimVectorDeviceBox(const slim_vector *vector, float scale) {
    slim_rect r = vector->rect;
    CGFloat x0 = device_pixel(r.x, scale), y0 = device_pixel(r.y, scale);
    CGFloat x1 = device_pixel(r.x + r.w, scale), y1 = device_pixel(r.y + r.h, scale);
    return CGRectMake(x0, y0, fmax(x1 - x0, 0), fmax(y1 - y0, 0));
}

static CGPathRef create_path(const slim_shape_part *part) {
    CGMutablePathRef path = CGPathCreateMutable();
    const float *c = part->coords;
    for (size_t i = 0; i < part->op_count; i++) {
        uint8_t op = part->ops[i];
        /* A path is nothing until it has moved somewhere. */
        if (op != SLIM_PATH_MOVE && CGPathIsEmpty(path)) {
            c += slim_path_coords(op);
            continue;
        }
        switch (op) {
        case SLIM_PATH_MOVE:
            CGPathMoveToPoint(path, NULL, c[0], c[1]);
            break;
        case SLIM_PATH_LINE:
            CGPathAddLineToPoint(path, NULL, c[0], c[1]);
            break;
        case SLIM_PATH_QUAD:
            CGPathAddQuadCurveToPoint(path, NULL, c[0], c[1], c[2], c[3]);
            break;
        case SLIM_PATH_CUBIC:
            CGPathAddCurveToPoint(path, NULL, c[0], c[1], c[2], c[3], c[4], c[5]);
            break;
        case SLIM_PATH_CLOSE:
            CGPathCloseSubpath(path);
            break;
        default:
            break;
        }
        c += slim_path_coords(op);
    }
    return path;
}

static void draw_shape(CGContextRef ctx, const slim_display_list *list, const slim_vector *v,
                       float scale) {
    float gw = v->shape.grid_w, gh = v->shape.grid_h;
    if (gw <= 0 || gh <= 0) {
        return;
    }
    /* The grid fitted to the box and centred, as `preserveAspectRatio` does. */
    CGFloat fit = fmin(v->rect.w / gw, v->rect.h / gh);
    CGContextTranslateCTM(ctx, device_pixel(v->rect.x, scale), device_pixel(v->rect.y, scale));
    CGContextScaleCTM(ctx, scale, scale);
    CGContextTranslateCTM(ctx, (v->rect.w - gw * fit) / 2, (v->rect.h - gh * fit) / 2);
    CGContextScaleCTM(ctx, fit, fit);
    CGContextSetRGBFillColor(ctx, v->ink.r, v->ink.g, v->ink.b, v->ink.a);
    CGContextSetRGBStrokeColor(ctx, v->ink.r, v->ink.g, v->ink.b, v->ink.a);
    CGContextSetLineCap(ctx, kCGLineCapRound);
    CGContextSetLineJoin(ctx, kCGLineJoinRound);
    for (uint32_t i = 0; i < v->shape.part_count; i++) {
        slim_shape_part part = slim_dl_shape_part(list, v, i);
        CGPathRef path = create_path(&part);
        if (part.paint & SLIM_PAINT_FILL) {
            CGContextAddPath(ctx, path);
            CGContextFillPath(ctx);
        }
        if ((part.paint & SLIM_PAINT_STROKE) && part.stroke_width > 0) {
            CGContextSetLineWidth(ctx, part.stroke_width);
            CGContextAddPath(ctx, path);
            CGContextStrokePath(ctx);
        }
        CGPathRelease(path);
    }
}

void SlimVectorDraw(CGContextRef ctx, const slim_display_list *list, const slim_vector *vector,
                    float scale) {
    CGRect box = SlimVectorDeviceBox(vector, scale);
    if (CGRectIsEmpty(box) || vector->ink.a <= 0) {
        return;
    }
    CGContextSaveGState(ctx);
    CGContextClipToRect(ctx, box);
    CGContextSetShouldAntialias(ctx, true);
    if (vector->is_symbol) {
        CGContextTranslateCTM(ctx, box.origin.x, box.origin.y);
        CGContextScaleCTM(ctx, scale, scale);
        SlimSymbolDraw(ctx, slim_dl_string(list, vector->symbol.name), vector->symbol.size,
                       vector->symbol.weight, vector->ink,
                       CGRectMake(0, 0, vector->rect.w, vector->rect.h), scale);
    } else {
        draw_shape(ctx, list, vector, scale);
    }
    CGContextRestoreGState(ctx);
}
