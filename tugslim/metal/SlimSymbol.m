/*
 * SlimSymbol.m — SF Symbols through AppKit, tinted with Core Graphics.
 */
#import "SlimSymbol.h"

#import <AppKit/AppKit.h>

#import "SlimFonts.h"

static NSImage *symbol_named(const char *name) {
    NSString *string = name && *name ? @(name) : nil;
    return string ? [NSImage imageWithSystemSymbolName:string accessibilityDescription:nil] : nil;
}

bool SlimSymbolKnown(const char *name) { return symbol_named(name) != nil; }

/* The symbol at a size and weight, kept so a redraw does not ask again. */
static NSImage *symbol_image(const char *name, float size, int weight) {
    static NSCache<NSString *, NSImage *> *cache;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        cache = [[NSCache alloc] init];
        cache.countLimit = 512;
    });
    NSString *key = [NSString stringWithFormat:@"%s|%g|%d", name, (double)size, weight];
    NSImage *image = [cache objectForKey:key];
    if (!image) {
        /* Monochrome, because a symbol may otherwise prefer to draw some of
         * its layers fainter than others. */
        NSImageSymbolConfiguration *config = [[NSImageSymbolConfiguration
            configurationWithPointSize:size
                                weight:SlimFontWeightTrait(weight)
                                 scale:NSImageSymbolScaleMedium]
            configurationByApplyingConfiguration:[NSImageSymbolConfiguration
                                                     configurationPreferringMonochrome]];
        image = [symbol_named(name) imageWithSymbolConfiguration:config];
        if (image) {
            [cache setObject:image forKey:key];
        }
    }
    return image;
}

void SlimSymbolDraw(CGContextRef ctx, const char *name, float size, int weight, slim_color ink,
                    CGRect box, float scale) {
    NSImage *image = size > 0 && scale > 0 ? symbol_image(name, size, weight) : nil;
    if (!image) {
        return;
    }
    /* The alignment rectangle is what AppKit lines a symbol up by: it leaves
     * out a badge's overhang. It is measured from the image's bottom. */
    NSSize whole = image.size;
    NSRect align = image.alignmentRect;
    CGFloat x = CGRectGetMidX(box) - NSMidX(align);
    CGFloat y = CGRectGetMidY(box) - (whole.height - NSMidY(align));
    x = floor(x * scale + 0.5) / scale;
    y = floor(y * scale + 0.5) / scale;
    /* The symbol is only a stencil: whatever it drew is replaced by the ink,
     * alone in a layer so that nothing beneath it is. The ink covers all the
     * caller's cut lets through, whose edges are whole pixels where the box's
     * may not be: a pixel half inked would keep some of the system's black. */
    CGRect cut = CGContextGetClipBoundingBox(ctx);
    CGContextBeginTransparencyLayerWithRect(ctx, cut, NULL);
    NSGraphicsContext *previous = NSGraphicsContext.currentContext;
    NSGraphicsContext.currentContext = [NSGraphicsContext graphicsContextWithCGContext:ctx
                                                                               flipped:YES];
    [image drawInRect:NSMakeRect(x, y, whole.width, whole.height)
             fromRect:NSZeroRect
            operation:NSCompositingOperationSourceOver
             fraction:1
       respectFlipped:YES
                hints:nil];
    NSGraphicsContext.currentContext = previous;
    CGContextSetBlendMode(ctx, kCGBlendModeSourceIn);
    CGContextSetRGBFillColor(ctx, ink.r, ink.g, ink.b, ink.a);
    CGContextFillRect(ctx, cut);
    CGContextEndTransparencyLayer(ctx);
}
