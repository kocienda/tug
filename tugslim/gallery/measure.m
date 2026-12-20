/*
 * measure.m — the gallery's reading of its own window; see measure.h.
 */
#import "measure.h"

#include <mach/mach.h>

/* Frames drawn before the reading starts, while pipelines and atlases warm. */
static const NSUInteger kWarmFrames = 30;
/* Frames read for frame time. */
static const NSUInteger kReadFrames = 600;
/* Steps of the resize: down to the small size and back, one per tick. */
static const NSUInteger kResizeSteps = 240;
static const CGFloat kSmallWidth = 900;
static const CGFloat kSmallHeight = 560;

/* The resize passes: how the frame is drawn, and how many display frames
 * each step of the size lasts. A step per display frame is the fastest a
 * drag can ask; a step per four is a slow one. */
typedef struct {
    BOOL drawsInResize;
    int framesPerStep;
    const char *name;
} slim_resize_pass;

static const slim_resize_pass kPasses[] = {
    {NO, 1, "displayLink/everyFrame"},
    {YES, 1, "drawnInTransaction/everyFrame"},
    {NO, 4, "displayLink/everyFourthFrame"},
    {YES, 4, "drawnInTransaction/everyFourthFrame"},
};
static const NSUInteger kPassCount = sizeof kPasses / sizeof kPasses[0];

uint64_t SlimPhysFootprint(void) {
    task_vm_info_data_t info;
    mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
    if (task_info(mach_task_self(), TASK_VM_INFO, (task_info_t)&info, &count) != KERN_SUCCESS) {
        return 0;
    }
    return info.phys_footprint;
}

static NSDictionary *spread(NSArray<NSNumber *> *values, double unit) {
    if (values.count == 0) {
        return @{};
    }
    NSArray<NSNumber *> *sorted = [values sortedArrayUsingSelector:@selector(compare:)];
    double sum = 0;
    for (NSNumber *v in sorted) {
        sum += v.doubleValue;
    }
    NSUInteger n = sorted.count;
    double (^at)(double) = ^double(double q) {
      return sorted[MIN(n - 1, (NSUInteger)(q * (double)(n - 1) + 0.5))].doubleValue * unit;
    };
    return @{
        @"count" : @(n),
        @"mean" : @(sum / (double)n * unit),
        @"p50" : @(at(0.5)),
        @"p95" : @(at(0.95)),
        @"p99" : @(at(0.99)),
        @"max" : @(sorted.lastObject.doubleValue * unit),
    };
}

/* One step of the resize: the size asked for, in pixels, and when. */
@interface SlimResizeStep : NSObject
@property(nonatomic) CGSize pixels;
@property(nonatomic) CFTimeInterval askedAt;
@property(nonatomic) CFTimeInterval presentedAt;
@end

@implementation SlimResizeStep
@end

@implementation SlimMeasure {
    SlimView *_view;
    NSWindow *_window;
    id<MTLDevice> _device;
    NSString *_path;
    NSMutableDictionary *_result;
    NSMutableArray<NSNumber *> *_cpu;
    NSMutableArray<NSNumber *> *_gpu;
    NSMutableArray<NSNumber *> *_presents;
    NSUInteger _seen;
    NSMutableArray<SlimResizeStep *> *_steps;
    NSUInteger _stepIndex;
    NSSize _large;
    NSTimer *_timer;
    NSUInteger _drawnAtResize;
    NSUInteger _resizePresents;
    NSUInteger _resizeDropped;
    NSMutableDictionary *_resizes;
    NSUInteger _pass;
}

- (instancetype)initWithView:(SlimView *)view
                      window:(NSWindow *)window
                      device:(id<MTLDevice>)device
                         out:(NSString *)path
             footprintBefore:(uint64_t)footprint
             allocatedBefore:(uint64_t)allocated {
    if ((self = [super init])) {
        _view = view;
        _window = window;
        _device = device;
        _path = [path copy];
        _result = [NSMutableDictionary dictionary];
        _result[@"memory"] = [NSMutableDictionary
            dictionaryWithDictionary:@{@"before" : [self memoryWith:footprint allocated:allocated]}];
        _cpu = [NSMutableArray array];
        _gpu = [NSMutableArray array];
        _presents = [NSMutableArray array];
        _steps = [NSMutableArray array];
        _resizes = [NSMutableDictionary dictionary];
    }
    return self;
}

- (NSDictionary *)memoryWith:(uint64_t)footprint allocated:(uint64_t)allocated {
    return @{@"physFootprintBytes" : @(footprint), @"metalAllocatedBytes" : @(allocated)};
}

- (NSDictionary *)memoryNow {
    return [self memoryWith:SlimPhysFootprint() allocated:_device.currentAllocatedSize];
}

- (void)start {
    /* Progress reaches a pipe as each phase ends, not when the app quits. */
    setvbuf(stdout, NULL, _IOLBF, 0);
    NSScreen *screen = _window.screen ?: NSScreen.mainScreen;
    _large = _window.contentView.bounds.size;
    _result[@"window"] = @{
        @"points" : @[ @(_large.width), @(_large.height) ],
        @"backingScale" : @(_window.backingScaleFactor),
        @"screenMaxFramesPerSecond" : @(screen.maximumFramesPerSecond),
        @"layerMaximumDrawableCount" : @(_view.metalLayer.maximumDrawableCount),
        @"layerPixelFormat" : @(_view.metalLayer.pixelFormat),
        @"layerPresentsWithTransaction" : @(_view.metalLayer.presentsWithTransaction),
        @"layerContentsGravity" : _view.metalLayer.contentsGravity,
        @"layerContentsAreFlipped" : @(_view.metalLayer.contentsAreFlipped),
    };
    __weak SlimMeasure *weakSelf = self;
    _view.onPresent = ^(double cpu, double gpu, CGSize size, CFTimeInterval at) {
      [weakSelf framePresented:cpu gpu:gpu size:size at:at];
    };
    _view.continuous = YES;
    [_view setNeedsSlimDraw];
}

- (void)framePresented:(double)cpu gpu:(double)gpu size:(CGSize)size at:(CFTimeInterval)at {
    if (_steps.count) {
        [self resizeFramePresented:size at:at];
        return;
    }
    _seen += 1;
    if (_seen == 1) {
        _result[@"memory"][@"firstFrame"] = [self memoryNow];
    }
    if (_seen <= kWarmFrames) {
        return;
    }
    [_cpu addObject:@(cpu)];
    [_gpu addObject:@(gpu)];
    if (at > 0) {
        [_presents addObject:@(at)];
    }
    if (_cpu.count == kReadFrames) {
        _view.continuous = NO;
        _result[@"memory"][@"afterContinuous"] = [self memoryNow];
        [self readFrames];
        printf("read %lu frames\n", (unsigned long)kReadFrames);
        /* Let the last frames retire before the resize begins. */
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.5 * NSEC_PER_SEC)),
                       dispatch_get_main_queue(), ^{
                         self->_result[@"memory"][@"idle"] = [self memoryNow];
                         SlimWriteFootprint(self->_path);
                         [self startResize];
                       });
    }
}

- (void)readFrames {
    NSMutableArray<NSNumber *> *intervals = [NSMutableArray array];
    for (NSUInteger i = 1; i < _presents.count; i++) {
        [intervals addObject:@(_presents[i].doubleValue - _presents[i - 1].doubleValue)];
    }
    double nominal = 1.0 / (double)(_window.screen ?: NSScreen.mainScreen).maximumFramesPerSecond;
    NSUInteger late = 0;
    for (NSNumber *interval in intervals) {
        if (interval.doubleValue > nominal * 1.5) {
            late += 1;
        }
    }
    _result[@"frames"] = @{
        @"cpuMs" : spread(_cpu, 1000),
        @"gpuMs" : spread(_gpu, 1000),
        @"presentIntervalMs" : spread(intervals, 1000),
        @"nominalIntervalMs" : @(nominal * 1000),
        @"intervalsOverOneAndAHalfNominal" : @(late),
    };
}

/* A resize steps the window's content size down to the small size and back
 * at the pass's rate, as a drag would, and reads for each step when a frame
 * of exactly that size reached the glass. Core Animation reports a presented
 * time of zero for a drawable it never showed. */
- (void)startResize {
    double rate = (double)(_window.screen ?: NSScreen.mainScreen).maximumFramesPerSecond;
    _drawnAtResize = _view.framesDrawn;
    _resizePresents = 0;
    _resizeDropped = 0;
    _stepIndex = 0;
    [_steps removeAllObjects];
    _view.drawsInResize = kPasses[_pass].drawsInResize;
    _timer = [NSTimer timerWithTimeInterval:(double)kPasses[_pass].framesPerStep / rate
                                     target:self
                                   selector:@selector(resizeTick:)
                                   userInfo:nil
                                    repeats:YES];
    [NSRunLoop.mainRunLoop addTimer:_timer forMode:NSRunLoopCommonModes];
}

- (void)resizeTick:(NSTimer *)timer {
    if (_stepIndex == kResizeSteps) {
        [timer invalidate];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.5 * NSEC_PER_SEC)),
                       dispatch_get_main_queue(), ^{
                         [self finishResize];
                       });
        return;
    }
    double half = (double)kResizeSteps / 2.0;
    double phase = _stepIndex < half ? (double)_stepIndex / half
                                     : (double)(kResizeSteps - _stepIndex) / half;
    NSSize size = NSMakeSize(round(_large.width + (kSmallWidth - _large.width) * phase),
                             round(_large.height + (kSmallHeight - _large.height) * phase));
    CGFloat scale = _window.backingScaleFactor;
    SlimResizeStep *step = [SlimResizeStep new];
    step.pixels = CGSizeMake(round(size.width * scale), round(size.height * scale));
    step.askedAt = CACurrentMediaTime();
    [_steps addObject:step];
    /* The window's top-left stays where it is, as when its bottom-right
     * corner is dragged; -setContentSize: would keep the bottom-left instead
     * and carry everything anchored at the top with the moving edge. */
    NSRect frame = _window.frame;
    NSRect next = [_window frameRectForContentRect:NSMakeRect(0, 0, size.width, size.height)];
    next.origin = NSMakePoint(NSMinX(frame), NSMaxY(frame) - next.size.height);
    [_window setFrame:next display:YES];
    _stepIndex += 1;
}

- (void)resizeFramePresented:(CGSize)size at:(CFTimeInterval)at {
    _resizePresents += 1;
    if (at == 0) {
        /* A presented time of zero is a drawable Core Animation never showed. */
        _resizeDropped += 1;
        return;
    }
    for (NSInteger i = (NSInteger)_steps.count - 1; i >= 0; i--) {
        SlimResizeStep *step = _steps[(NSUInteger)i];
        if (CGSizeEqualToSize(step.pixels, size)) {
            if (step.presentedAt == 0) {
                step.presentedAt = at;
            }
            return;
        }
    }
}

/* `footprint`'s own breakdown of this process, written beside the JSON. */
void SlimWriteFootprint(NSString *jsonPath) {
    NSTask *task = [NSTask new];
    task.executableURL = [NSURL fileURLWithPath:@"/usr/bin/footprint"];
    task.arguments = @[ @"--pid", @(getpid()).stringValue ];
    NSString *path =
        [[jsonPath stringByDeletingPathExtension] stringByAppendingString:@".footprint.txt"];
    [[NSFileManager defaultManager] createFileAtPath:path contents:nil attributes:nil];
    task.standardOutput = [NSFileHandle fileHandleForWritingAtPath:path];
    task.standardError = task.standardOutput;
    NSError *error = nil;
    if ([task launchAndReturnError:&error]) {
        [task waitUntilExit];
    }
}

/* Ends one pass of `kPasses`, and starts the next or writes the reading. */
- (void)finishResize {
    NSMutableArray<NSNumber *> *latency = [NSMutableArray array];
    NSUInteger unshown = 0;
    for (SlimResizeStep *step in _steps) {
        if (step.presentedAt > 0) {
            [latency addObject:@(step.presentedAt - step.askedAt)];
        } else {
            unshown += 1;
        }
    }
    NSString *mode = @(kPasses[_pass].name);
    printf("resized by %s: %lu frames drawn, %lu dropped\n", mode.UTF8String,
           (unsigned long)(_view.framesDrawn - _drawnAtResize), (unsigned long)_resizeDropped);
    _resizes[mode] = @{
        @"steps" : @(_steps.count),
        @"from" : @[ @(_large.width), @(_large.height) ],
        @"to" : @[ @(kSmallWidth), @(kSmallHeight) ],
        @"stepsNeverShownAtTheirSize" : @(unshown),
        @"askToGlassMs" : spread(latency, 1000),
        @"framesDrawn" : @(_view.framesDrawn - _drawnAtResize),
        @"framesReported" : @(_resizePresents),
        @"framesDroppedByCoreAnimation" : @(_resizeDropped),
    };
    _pass += 1;
    if (_pass < kPassCount) {
        [self startResize];
        return;
    }
    _view.drawsInResize = NO;
    _result[@"resize"] = _resizes;
    _result[@"memory"][@"afterResize"] = [self memoryNow];
    NSError *error = nil;
    NSData *json = [NSJSONSerialization dataWithJSONObject:_result
                                                   options:NSJSONWritingPrettyPrinted |
                                                           NSJSONWritingSortedKeys
                                                     error:&error];
    if (!json || ![json writeToFile:_path options:NSDataWritingAtomic error:&error]) {
        fprintf(stderr, "tugslim-gallery: %s\n", error.localizedDescription.UTF8String);
    } else {
        printf("wrote %s\n", _path.UTF8String);
    }
    [NSApp terminate:nil];
}

@end
