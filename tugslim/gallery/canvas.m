/*
 * canvas.m — the gallery's reading of the deck's ground; see canvas.h.
 */
#import "canvas.h"

#import <Metal/Metal.h>
#import <QuartzCore/QuartzCore.h>

#import "SlimRenderer.h"
#import "SlimView.h"
#import "measure.h"

#include "slim_components.h"

/* Ironclad's host canvas (`--tugx-host-canvas-color`) and a grid a step above
 * it. Neither moves a byte of memory; both are opaque, so both grounds mark
 * their layers opaque, as the app's do under a dark theme. */
static const slim_color kCanvas = {0x16 / 255.0f, 0x18 / 255.0f, 0x1d / 255.0f, 1};
static const slim_color kGrid = {0x1f / 255.0f, 0x22 / 255.0f, 0x29 / 255.0f, 1};

/* The host's former Core Graphics ground, as it drew: the canvas, then a
 * column every 24 points and a row every 24, a point thick, at zoom 1. */
@interface SlimCoreGraphicsGround : NSView
@property(nonatomic, readonly) NSUInteger draws;
@property(nonatomic, copy, nullable) void (^onDraw)(void);
@end

@implementation SlimCoreGraphicsGround

- (instancetype)initWithFrame:(NSRect)frame {
    if ((self = [super initWithFrame:frame])) {
        self.wantsLayer = YES;
        self.layerContentsRedrawPolicy = NSViewLayerContentsRedrawDuringViewResize;
    }
    return self;
}

- (BOOL)isFlipped {
    return YES;
}

- (BOOL)isOpaque {
    return YES;
}

- (void)viewDidMoveToWindow {
    [super viewDidMoveToWindow];
    self.layer.opaque = YES;
}

- (void)drawRect:(NSRect)dirtyRect {
    (void)dirtyRect;
    [[NSColor colorWithSRGBRed:kCanvas.r green:kCanvas.g blue:kCanvas.b alpha:kCanvas.a] setFill];
    NSRectFill(self.bounds);
    [[NSColor colorWithSRGBRed:kGrid.r green:kGrid.g blue:kGrid.b alpha:kGrid.a] setFill];
    const CGFloat zoom = 1, pitch = 24 * zoom;
    for (CGFloat x = 0; x < self.bounds.size.width; x += pitch) {
        NSRectFill(NSMakeRect(x, 0, zoom, self.bounds.size.height));
    }
    for (CGFloat y = 0; y < self.bounds.size.height; y += pitch) {
        NSRectFill(NSMakeRect(0, y, self.bounds.size.width, zoom));
    }
    _draws += 1;
    if (_onDraw) {
        _onDraw();
    }
}

@end

@implementation SlimCanvasReading {
    BOOL _slim;
    NSString *_path;
    NSMutableDictionary *_memory;
    NSMutableDictionary *_result;
    id<MTLDevice> _device;
    SlimRenderer *_renderer;
    NSWindow *_window;
    SlimView *_slimView;
    SlimCoreGraphicsGround *_cgView;
    NSUInteger _drawn;
}

- (instancetype)initWithSlim:(BOOL)slim out:(NSString *)path {
    if ((self = [super init])) {
        _slim = slim;
        _path = [path copy];
        _memory = [NSMutableDictionary dictionary];
        _result = [NSMutableDictionary dictionary];
    }
    return self;
}

- (void)read:(NSString *)stage {
    NSMutableDictionary *m = [@{@"physFootprintBytes" : @(SlimPhysFootprint())} mutableCopy];
    if (_device) {
        m[@"metalAllocatedBytes"] = @(_device.currentAllocatedSize);
    }
    _memory[stage] = m;
}

- (void)start {
    setvbuf(stdout, NULL, _IOLBF, 0);
    [self read:@"launched"];
    if (_slim) {
        _device = MTLCreateSystemDefaultDevice();
        if (!_device) {
            fprintf(stderr, "tugslim-gallery: no Metal device\n");
            [NSApp terminate:nil];
            return;
        }
        [self read:@"device"];
        NSError *error = nil;
        _renderer = [[SlimRenderer alloc] initWithDevice:_device error:&error];
        if (!_renderer) {
            fprintf(stderr, "tugslim-gallery: %s\n", error.localizedDescription.UTF8String);
            [NSApp terminate:nil];
            return;
        }
        [self read:@"renderer"];
    }

    NSRect visible = NSScreen.mainScreen.visibleFrame;
    NSRect frame = NSMakeRect(0, 0, MIN(1600, visible.size.width - 40),
                              MIN(1000, visible.size.height - 80));
    _window = [[NSWindow alloc]
        initWithContentRect:frame
                  styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable |
                            NSWindowStyleMaskResizable
                    backing:NSBackingStoreBuffered
                      defer:NO];
    _window.title = _slim ? @"slim — canvas" : @"slim — Core Graphics canvas";
    _window.releasedWhenClosed = NO;
    __weak SlimCanvasReading *weakSelf = self;
    if (_slim) {
        _slimView = [[SlimView alloc] initWithFrame:frame renderer:_renderer onDemand:YES];
        _slimView.background = kCanvas;
        _slimView.build = ^(slim_display_list *list, float width, float height) {
          slim_canvas canvas = {width, height, 1, kCanvas, kGrid};
          slim_canvas_draw(list, slim_id_child(slim_id_root(), "ground"), &canvas);
        };
        _slimView.onPresent = ^(double cpu, double gpu, CGSize size, CFTimeInterval at) {
          (void)cpu;
          (void)gpu;
          (void)size;
          (void)at;
          [weakSelf drew];
        };
        _window.contentView = _slimView;
    } else {
        _cgView = [[SlimCoreGraphicsGround alloc] initWithFrame:frame];
        _cgView.onDraw = ^{
          /* Reached the glass once the transaction this draw is in has
           * committed, which is the end of this turn of the run loop. */
          dispatch_async(dispatch_get_main_queue(), ^{
            [CATransaction flush];
            [weakSelf drew];
          });
        };
        _window.contentView = _cgView;
    }
    [_window center];
    [self read:@"window"];
    /* Shown without taking the user's focus. */
    [_window orderFrontRegardless];
}

- (void)drew {
    _drawn += 1;
    if (_drawn == 1) {
        [self read:@"firstFrame"];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.5 * NSEC_PER_SEC)),
                       dispatch_get_main_queue(), ^{
                         if (self->_slim) {
                             [self->_slimView setNeedsSlimDraw];
                         } else {
                             self->_cgView.needsDisplay = YES;
                         }
                       });
    } else if (_drawn == 2) {
        [self read:@"secondFrame"];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.0 * NSEC_PER_SEC)),
                       dispatch_get_main_queue(), ^{
                         [self finish];
                       });
    }
}

- (void)finish {
    [self read:@"idle"];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(5.0 * NSEC_PER_SEC)),
                   dispatch_get_main_queue(), ^{
                     [self settle];
                   });
}

- (void)settle {
    [self read:@"settled"];
    NSView *view = _window.contentView;
    CGFloat scale = _window.backingScaleFactor;
    NSSize points = view.bounds.size;
    NSMutableDictionary *ground = [@{
        @"kind" : _slim ? @"slim" : @"coreGraphics",
        @"points" : @[ @(points.width), @(points.height) ],
        @"backingScale" : @(scale),
        @"layerOpaque" : @(view.layer.opaque),
        @"layerClass" : NSStringFromClass([view.layer class]),
    } mutableCopy];
    if (_slim) {
        CAMetalLayer *layer = _slimView.metalLayer;
        ground[@"drawablePixels"] = @[ @(layer.drawableSize.width), @(layer.drawableSize.height) ];
        ground[@"maximumDrawableCount"] = @(layer.maximumDrawableCount);
        ground[@"presentsWithTransaction"] = @(layer.presentsWithTransaction);
        ground[@"framesDrawn"] = @(_slimView.framesDrawn);
        ground[@"madeAtlas"] = @(_renderer.madeAtlas);
    } else {
        ground[@"draws"] = @(_cgView.draws);
    }
    _result[@"ground"] = ground;
    _result[@"memory"] = _memory;
    SlimWriteFootprint(_path);
    NSError *error = nil;
    NSData *json = [NSJSONSerialization
        dataWithJSONObject:_result
                   options:NSJSONWritingPrettyPrinted | NSJSONWritingSortedKeys
                     error:&error];
    if (!json || ![json writeToFile:_path options:NSDataWritingAtomic error:&error]) {
        fprintf(stderr, "tugslim-gallery: %s\n", error.localizedDescription.UTF8String);
    } else {
        printf("wrote %s\n", _path.UTF8String);
    }
    [NSApp terminate:nil];
}

@end
