/*
 * SlakViewTrace.h — a slak view's record of itself, for SlakView.m alone.
 *
 * `SLAK_EVENT_TRACE=<path>` makes every `SlakView` made from then on write
 * the lines of `slak_trace.h` about itself to `<path>`: the events it is
 * handed, the responder and lifecycle methods AppKit calls on it, the
 * notifications round it, and each bitmap it draws and drops. The record is
 * there to be read beside the native reference window's, and it changes
 * nothing in what the view does.
 *
 * The record is kept by a subclass, `SlakTracedView`, which `SlakView`
 * makes in its own place only while the variable is set. So with the
 * variable unset `SlakView` is the class it was: AppKit finds on it no
 * override it did not have, and none of the tracing runs.
 */
#import "SlakView.h"

@class SlakTraceObserver;

NS_ASSUME_NONNULL_BEGIN

@interface SlakView ()
/* The name the view's trace lines carry: `slak` for the first view traced in
 * the process, `slak2` for the second, and so on. NULL in a view that writes
 * none, which is every view while the variable is unset. */
@property(nonatomic, nullable) const char *traceName;
/* Called each time the view's lit record changes, after it is stored and
 * before the surface hears of it. Nothing in `SlakView`; the traced view
 * writes the record down. */
- (void)litFactsDidChange;
/* The one door the view's tracking loop takes an event through: the
 * application's `nextEventMatchingMask:untilDate:inMode:dequeue:`, which the
 * traced view writes down as the reference's application does. */
- (nullable NSEvent *)nextPressEventMatchingMask:(NSEventMask)mask
                                       untilDate:(nullable NSDate *)until
                                          inMode:(NSRunLoopMode)mode;
/* And the one door it throws queued events away through: the
 * application's `discardEventsMatchingMask:beforeEvent:`, written down by
 * the traced view as the reference's application writes it. */
- (void)discardPressEventsMatchingMask:(NSEventMask)mask beforeEvent:(NSEvent *)event;
/* The menu open from the view, while its loop runs. */
@property(nonatomic, readwrite, nullable) SlakMenuTracking *openMenu;
/* Waits until `uptime` as a menu blinks and fades, the run loop turning in
 * the event-tracking mode and no event taken. */
- (void)waitWithMenuUntil:(NSTimeInterval)uptime;
/* The menu is gone, and its action not yet sent. */
- (void)menuClosed;
@end

/* What a native control's loop throws away as its press leaves its part
 * (R11, R27): every event but the pointer's crossings, AppKit's own
 * (the app's change of active state among them) and a gesture's begin and
 * end, which outlive the press. */
FOUNDATION_EXPORT const NSEventMask SlakPressDiscardMask;

@interface SlakTracedView : SlakView
@end

/* Whether `SLAK_EVENT_TRACE` names a file and the trace is open at it,
 * opening it if this is the first view to ask. */
BOOL SlakEventTraceWanted(void);

/* The one observer every traced view in the process watches through. */
SlakTraceObserver *SlakTraceSharedObserver(void);

NS_ASSUME_NONNULL_END
