/*
 * SlimView.m — the AppKit edge: the layer, its drawable size, the link.
 */
#import "SlimView.h"

#import <QuartzCore/QuartzCore.h>

@interface SlimView () <CAMetalDisplayLinkDelegate>
@end

@implementation SlimView {
    SlimRenderer *_renderer;
    CAMetalLayer *_metalLayer;
    CAMetalDisplayLink *_link;
    slim_display_list _list;
}

- (instancetype)initWithFrame:(NSRect)frame renderer:(SlimRenderer *)renderer {
    if ((self = [super initWithFrame:frame])) {
        _renderer = renderer;
        _background = slim_rgba(0, 0, 0, 1);
        slim_dl_init(&_list);
        self.wantsLayer = YES;
        self.layerContentsRedrawPolicy = NSViewLayerContentsRedrawDuringViewResize;
    }
    return self;
}

- (void)dealloc {
    [_link invalidate];
    slim_dl_free(&_list);
}

- (CALayer *)makeBackingLayer {
    _metalLayer = [CAMetalLayer layer];
    _metalLayer.device = _renderer.device;
    _metalLayer.pixelFormat = SlimPixelFormat;
    CGColorSpaceRef srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    _metalLayer.colorspace = srgb;
    CGColorSpaceRelease(srgb);
    _metalLayer.framebufferOnly = YES;
    _metalLayer.opaque = YES;
    [self wearBackground];
    return _metalLayer;
}

- (BOOL)isFlipped {
    return YES;
}

- (CAMetalLayer *)metalLayer {
    return _metalLayer;
}

- (void)viewDidMoveToWindow {
    [super viewDidMoveToWindow];
    [self pinContentsToTopLeft];
    [self attachLink];
}

/* A frame drawn at an older size is never stretched to the new one: it stays
 * at the view's top-left, where the layout is anchored, so a resize can show
 * a stale edge but never moves or scales what did not relayout. The gravity
 * names the layer's own y axis, so the visual top is the minimum y when the
 * layer renders flipped. */
- (void)pinContentsToTopLeft {
    _metalLayer.contentsGravity =
        _metalLayer.contentsAreFlipped ? kCAGravityBottomLeft : kCAGravityTopLeft;
}

/* A layer with a CAMetalDisplayLink refuses -nextDrawable, so a view that
 * draws in its size changes has no link while it does. */
- (void)attachLink {
    [_link invalidate];
    _link = nil;
    if (!self.window || _drawsInResize) {
        return;
    }
    [self updateDrawableSize];
    _link = [[CAMetalDisplayLink alloc] initWithMetalLayer:_metalLayer];
    _link.delegate = self;
    [_link addToRunLoop:NSRunLoop.mainRunLoop forMode:NSRunLoopCommonModes];
    [self setNeedsSlimDraw];
}

- (void)viewDidChangeBackingProperties {
    [super viewDidChangeBackingProperties];
    [self updateDrawableSize];
    [self setNeedsSlimDraw];
}

- (void)setFrameSize:(NSSize)size {
    [super setFrameSize:size];
    [self updateDrawableSize];
    if (_drawsInResize && self.window) {
        /* The frame goes out in the same Core Animation transaction as the
         * window's new size, so the two reach the glass together. */
        id<CAMetalDrawable> drawable = [_metalLayer nextDrawable];
        if (drawable) {
            [self drawTo:drawable];
            return;
        }
    }
    [self setNeedsSlimDraw];
}

- (void)updateDrawableSize {
    CGFloat scale = self.window.backingScaleFactor ?: 1.0;
    NSSize size = self.bounds.size;
    _metalLayer.contentsScale = scale;
    _metalLayer.drawableSize = CGSizeMake(MAX(1, round(size.width * scale)),
                                          MAX(1, round(size.height * scale)));
}

- (void)setNeedsSlimDraw {
    _link.paused = NO;
}

- (void)setBuild:(SlimBuildBlock)build {
    _build = [build copy];
    [self setNeedsSlimDraw];
}

/* The layer wears the clear colour too, so the strip a frame of an older
 * size leaves uncovered while the window grows is the page's ground rather
 * than the window's own white. */
- (void)setBackground:(slim_color)background {
    _background = background;
    [self wearBackground];
}

- (void)wearBackground {
    if (!_metalLayer) {
        return;
    }
    slim_color background = _background;
    CGColorSpaceRef srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGFloat parts[4] = {background.r, background.g, background.b, background.a};
    CGColorRef color = CGColorCreate(srgb, parts);
    _metalLayer.backgroundColor = color;
    CGColorRelease(color);
    CGColorSpaceRelease(srgb);
}

- (void)metalDisplayLink:(CAMetalDisplayLink *)link
             needsUpdate:(CAMetalDisplayLinkUpdate *)update {
    [self drawTo:update.drawable];
    /* Nothing changes until something says so; a live resize keeps the link
     * running because every size change resumes it. A continuous view draws
     * every frame, for a reading of frame time. */
    link.paused = !_continuous;
}

- (void)setDrawsInResize:(BOOL)draws {
    _drawsInResize = draws;
    _metalLayer.presentsWithTransaction = draws;
    [self attachLink];
}

- (void)drawTo:(id<CAMetalDrawable>)drawable {
    CFTimeInterval start = CACurrentMediaTime();
    float scale = (float)_metalLayer.contentsScale;
    slim_dl_reset(&_list);
    if (_build) {
        _build(&_list, (float)self.bounds.size.width, (float)self.bounds.size.height);
    }
    id<MTLCommandBuffer> cb = [_renderer.queue commandBuffer];
    [_renderer encodeList:&_list
            commandBuffer:cb
                   target:drawable.texture
                    clear:_background
                    scale:scale];
    BOOL withTransaction = _metalLayer.presentsWithTransaction;
    if (!withTransaction) {
        [cb presentDrawable:drawable];
    }
    CFTimeInterval encoded = CACurrentMediaTime() - start;
    SlimPresentBlock onPresent = _onPresent;
    CGSize drawableSize = CGSizeMake(drawable.texture.width, drawable.texture.height);
    __weak SlimView *weakSelf = self;
    __block double gpu = 0;
    __block CFTimeInterval presented = 0;
    __block int pending = 2;
    void (^report)(void) = ^{
      SlimView *strongSelf = weakSelf;
      if (--pending == 0 && strongSelf && onPresent) {
          onPresent(encoded, gpu, drawableSize, presented);
      }
    };
    [cb addCompletedHandler:^(id<MTLCommandBuffer> done) {
      double seconds = done.GPUEndTime - done.GPUStartTime;
      dispatch_async(dispatch_get_main_queue(), ^{
        SlimView *strongSelf = weakSelf;
        if (strongSelf) {
            strongSelf->_gpuSeconds += seconds;
        }
        gpu = seconds;
        report();
      });
    }];
    [drawable addPresentedHandler:^(id<MTLDrawable> shown) {
      CFTimeInterval at = shown.presentedTime;
      dispatch_async(dispatch_get_main_queue(), ^{
        presented = at;
        report();
      });
    }];
    [cb commit];
    if (withTransaction) {
        /* A transaction present waits until the GPU has the work, then
         * presents with the transaction the caller is inside. */
        [cb waitUntilScheduled];
        [drawable present];
    }
    _encodeSeconds += encoded;
    _framesDrawn += 1;
}

@end
