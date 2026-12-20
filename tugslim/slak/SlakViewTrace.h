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
@end

@interface SlakTracedView : SlakView
@end

/* Whether `SLAK_EVENT_TRACE` names a file and the trace is open at it,
 * opening it if this is the first view to ask. */
BOOL SlakEventTraceWanted(void);

NS_ASSUME_NONNULL_END
