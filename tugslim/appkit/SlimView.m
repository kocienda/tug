/*
 * SlimView.m — the AppKit edge: the layer, its drawable size, the link or the display pass.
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
    BOOL _drawScheduled;
}

- (instancetype)initWithFrame:(NSRect)frame renderer:(SlimRenderer *)renderer {
    return [self initWithFrame:frame renderer:renderer onDemand:NO];
}

- (instancetype)initWithFrame:(NSRect)frame
                     renderer:(SlimRenderer *)renderer
                     onDemand:(BOOL)onDemand {
    if ((self = [super initWithFrame:frame])) {
        _renderer = renderer;
        _onDemand = onDemand;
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
    if (_onDemand) {
        /* One drawable on the glass and one being drawn is all a view that
         * draws once per change needs; each is a full-size surface. */
        _metalLayer.maximumDrawableCount = 2;
        _metalLayer.presentsWithTransaction = YES;
    }
    [self wearBackground];
    return _metalLayer;
}

- (BOOL)isFlipped {
    return YES;
}

/* The view covers every point it owns when its clear colour does. */
- (BOOL)isOpaque {
    return _background.a >= 1;
}

- (CAMetalLayer *)metalLayer {
    return _metalLayer;
}

- (void)viewDidMoveToWindow {
    [super viewDidMoveToWindow];
    [self pinContentsToTopLeft];
    [self attachLink];
}

/* Core Animation commits the run loop's implicit transaction from an
 * observer of this order; an on-demand view's coalesced draw runs just
 * before it, after AppKit's own layout and display, so the frame is
 * presented with the transaction that turn commits. AppKit's display pass
 * cannot carry it: a CAMetalLayer backing a view ignores the display request
 * `needsDisplay` makes of it, so the view is never asked to draw. */
static const CFIndex kCoreAnimationCommitOrder = 2000000;

- (void)scheduleDraw {
    if (_drawScheduled) {
        return;
    }
    _drawScheduled = YES;
    __weak SlimView *weakSelf = self;
    CFRunLoopObserverRef observer = CFRunLoopObserverCreateWithHandler(
        kCFAllocatorDefault, kCFRunLoopBeforeWaiting | kCFRunLoopExit, false,
        kCoreAnimationCommitOrder - 1, ^(CFRunLoopObserverRef o, CFRunLoopActivity activity) {
          (void)o;
          (void)activity;
          SlimView *strongSelf = weakSelf;
          if (strongSelf && strongSelf->_drawScheduled) {
              [strongSelf drawNow];
          }
        });
    CFRunLoopAddObserver(CFRunLoopGetMain(), observer, kCFRunLoopCommonModes);
    CFRelease(observer);
}

- (void)drawNow {
    _drawScheduled = NO;
    if (!_onDemand || !self.window || !_build) {
        return;
    }
    id<CAMetalDrawable> drawable = [_metalLayer nextDrawable];
    if (drawable) {
        [self drawTo:drawable];
    }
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
    if (_onDemand) {
        [self updateDrawableSize];
        [self setNeedsSlimDraw];
        return;
    }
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
    if (_onDemand) {
        /* Drawn now, inside the transaction that carries the new size, so
         * the two reach the glass together: the path the spike found to
         * reach the glass through a resize. */
        [self drawNow];
        return;
    }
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
    if (_onDemand) {
        [self scheduleDraw];
        return;
    }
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
    [self setNeedsSlimDraw];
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
    /* An opaque clear colour covers every pixel before the list draws. */
    _metalLayer.opaque = background.a >= 1;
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
    if (_onDemand) {
        /* Already drawn in every size change, with the transaction. */
        return;
    }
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
