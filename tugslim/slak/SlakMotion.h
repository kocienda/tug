/*
 * SlakMotion.h — how a row's change of place is animated, shared by the view
 * that moves the rows and the container that moves the editor over one.
 */
#import <QuartzCore/QuartzCore.h>

NS_ASSUME_NONNULL_BEGIN

/* A motion's animation of `keyPath` on `layer` from `from` to the layer's
 * own value, on the table's ease-out curve. */
static inline void slak_row_animate(CALayer *layer, NSString *keyPath, id from, NSTimeInterval duration) {
    CABasicAnimation *animation = [CABasicAnimation animationWithKeyPath:keyPath];
    animation.fromValue = from;
    animation.duration = duration;
    animation.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut];
    [layer addAnimation:animation forKey:keyPath];
}

/* Where `layer` is shown now: mid-motion, where its animation has it. */
static inline CGPoint slak_shown_position(CALayer *layer) {
    CALayer *shown = layer.presentationLayer;
    return shown && [layer animationForKey:@"position"] ? shown.position : layer.position;
}

NS_ASSUME_NONNULL_END
