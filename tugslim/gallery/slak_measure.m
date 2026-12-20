/*
 * slak_measure.m — the gallery's reading of a slak window; see slak_measure.h.
 */
#import "slak_measure.h"

#import "measure.h"

/* How long after the window is shown the first frame is read, by when its
 * transaction has been committed and the window drawn. */
static const double kFirstFrameSeconds = 0.25;
/* How long after the first frame the view is read as settled. */
static const double kSettleSeconds = 3.0;
/* Redraws of every drawn item, asked for in a row. */
static const NSUInteger kRedraws = 20;
/* Steps of the scroll, one per display frame: down the list and back. */
static const NSUInteger kScrollSteps = 180;

static NSDictionary *slak_spread(NSArray<NSNumber *> *values, double unit) {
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
        @"max" : @(sorted.lastObject.doubleValue * unit),
    };
}

@implementation SlakMeasure {
    NSWindow *_window;
    SlakView *_view;
    NSScrollView *_scrollView;
    NSString *_path;
    NSMutableDictionary *_result;
    NSMutableDictionary *_memory;
    NSTimer *_timer;
    NSUInteger _step;
    CGFloat _top, _bottom;
    NSMutableArray<NSNumber *> *_stepSeconds;
    NSMutableArray<NSNumber *> *_rowsPerStep;
    NSUInteger _drawsAtScroll;
    double _drawSecondsAtScroll;
    NSUInteger _mostResident;
    uint64_t _mostFootprint;
}

- (instancetype)initWithWindow:(NSWindow *)window
                          view:(SlakView *)view
                    scrollView:(nullable NSScrollView *)scrollView
                           out:(NSString *)path
               footprintBefore:(uint64_t)footprint {
    if ((self = [super init])) {
        _window = window;
        _view = view;
        _scrollView = scrollView;
        _path = [path copy];
        _result = [NSMutableDictionary dictionary];
        _memory = [NSMutableDictionary dictionaryWithDictionary:@{@"before" : @(footprint)}];
        _result[@"memoryBytes"] = _memory;
        _stepSeconds = [NSMutableArray array];
        _rowsPerStep = [NSMutableArray array];
    }
    return self;
}

- (NSDictionary *)drawing {
    return @{
        @"items" : @(_view.items.count),
        @"resident" : @(_view.residentCount),
        @"draws" : @(_view.drawCount),
        @"drawMs" : @(_view.drawSeconds * 1000),
    };
}

- (void)after:(double)seconds do:(dispatch_block_t)block {
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(seconds * NSEC_PER_SEC)),
                   dispatch_get_main_queue(), block);
}

- (void)start {
    setvbuf(stdout, NULL, _IOLBF, 0);
    NSSize size = _window.contentView.bounds.size;
    _result[@"window"] = @{
        @"points" : @[ @(size.width), @(size.height) ],
        @"backingScale" : @(_window.backingScaleFactor),
    };
    [self after:kFirstFrameSeconds
             do:^{
               self->_memory[@"firstFrame"] = @(SlimPhysFootprint());
               self->_result[@"firstFrame"] = [self drawing];
               [self after:kSettleSeconds
                        do:^{
                          [self settled];
                        }];
             }];
}

- (void)settled {
    _memory[@"settled"] = @(SlimPhysFootprint());
    SlimWriteFootprint(_path);
    [self redraw];
    printf("settled at %.1f MB\n", [_memory[@"settled"] doubleValue] / 1048576.0);
    if (_scrollView) {
        [self startScroll];
    } else {
        [self finish];
    }
}

/* Every drawn item, drawn again: a change of ground redraws them all. */
- (void)redraw {
    NSUInteger draws = _view.drawCount;
    double seconds = _view.drawSeconds;
    CFTimeInterval start = CACurrentMediaTime();
    for (NSUInteger i = 0; i < kRedraws; i++) {
        _view.background = _view.background;
    }
    double wall = CACurrentMediaTime() - start;
    NSUInteger drawn = _view.drawCount - draws;
    _result[@"redraw"] = @{
        @"times" : @(kRedraws),
        @"itemsDrawn" : @(drawn),
        @"drawMsPerItem" : @(drawn ? (_view.drawSeconds - seconds) * 1000 / (double)drawn : 0),
        @"drawMsPerRedraw" : @((_view.drawSeconds - seconds) * 1000 / (double)kRedraws),
        @"wallMsPerRedraw" : @(wall * 1000 / (double)kRedraws),
    };
}

- (void)startScroll {
    NSClipView *clip = _scrollView.contentView;
    _top = 0;
    _bottom = MAX(0, NSHeight(_scrollView.documentView.frame) - NSHeight(clip.bounds));
    _drawsAtScroll = _view.drawCount;
    _drawSecondsAtScroll = _view.drawSeconds;
    double rate = (double)(_window.screen ?: NSScreen.mainScreen).maximumFramesPerSecond;
    _timer = [NSTimer timerWithTimeInterval:1.0 / rate
                                     target:self
                                   selector:@selector(scrollTick:)
                                   userInfo:nil
                                    repeats:YES];
    [NSRunLoop.mainRunLoop addTimer:_timer forMode:NSRunLoopCommonModes];
}

- (void)scrollTick:(NSTimer *)timer {
    if (_step == kScrollSteps) {
        [timer invalidate];
        [self endScroll];
        return;
    }
    double half = (double)kScrollSteps / 2.0;
    double phase = _step < half ? (double)(_step + 1) / half
                                : (double)(kScrollSteps - _step - 1) / half;
    CGFloat y = round(_top + (_bottom - _top) * phase);
    NSClipView *clip = _scrollView.contentView;
    NSUInteger draws = _view.drawCount;
    CFTimeInterval start = CACurrentMediaTime();
    [clip scrollToPoint:NSMakePoint(0, y)];
    [_scrollView reflectScrolledClipView:clip];
    [_stepSeconds addObject:@(CACurrentMediaTime() - start)];
    [_rowsPerStep addObject:@(_view.drawCount - draws)];
    _mostResident = MAX(_mostResident, _view.residentCount);
    _mostFootprint = MAX(_mostFootprint, SlimPhysFootprint());
    _step += 1;
}

- (void)endScroll {
    NSUInteger drawn = _view.drawCount - _drawsAtScroll;
    double drawMs = (_view.drawSeconds - _drawSecondsAtScroll) * 1000;
    NSUInteger stepsDrawing = 0;
    for (NSNumber *n in _rowsPerStep) {
        stepsDrawing += n.unsignedIntegerValue ? 1 : 0;
    }
    double rate = (double)(_window.screen ?: NSScreen.mainScreen).maximumFramesPerSecond;
    _result[@"scroll"] = @{
        @"steps" : @(kScrollSteps),
        @"pointsTravelledEachWay" : @(_bottom - _top),
        @"pointsPerStep" : @((_bottom - _top) / ((double)kScrollSteps / 2.0)),
        @"frameBudgetMs" : @(1000.0 / rate),
        @"stepMs" : slak_spread(_stepSeconds, 1000),
        @"rowsPerStep" : slak_spread(_rowsPerStep, 1),
        @"stepsThatDrew" : @(stepsDrawing),
        @"rowsDrawn" : @(drawn),
        @"drawMsPerRow" : @(drawn ? drawMs / (double)drawn : 0),
        @"mostResident" : @(_mostResident),
    };
    _memory[@"mostWhileScrolling"] = @(_mostFootprint);
    printf("scrolled %lu steps, drew %lu rows\n", (unsigned long)kScrollSteps, (unsigned long)drawn);
    [self after:kSettleSeconds
             do:^{
               self->_memory[@"settledAfterScroll"] = @(SlimPhysFootprint());
               self->_result[@"afterScroll"] = [self drawing];
               [self finish];
             }];
}

- (void)finish {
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
