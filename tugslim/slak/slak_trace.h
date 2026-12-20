/*
 * slak_trace.h — one line for each fact about a window's input and life, in
 * the order the facts happened.
 *
 * Two programs write these lines: the native reference window
 * (`tugslim/reference/`), about AppKit's own controls, and a slak surface
 * about itself. They share this writer so the two logs are in one form and
 * can be read side by side or compared with `diff` once the time column is
 * cut away.
 *
 * A line is
 *
 *     <ms since the trace opened> <kind> <who> <what> <fields>
 *
 * where `kind` is one of the six below, `who` is a short fixed name for the
 * view or object the fact is about (never a pointer), `what` is the event
 * type, method, notification or property, and the fields are `name=value`
 * pairs.
 *
 *   event     an event as it is dispatched: type, phases, deltas, click
 *             count, repeat, modifiers, key code
 *   call      a responder or view method entered or returned, and on which
 *             view
 *   delegate  a delegate method, with its arguments and what was returned
 *   note      a notification, with its object
 *   action    an action sent: selector, sender, target, and whether it went
 *             through `sendAction:to:from:`
 *   state     a change of first responder, key or main window, app active,
 *             occlusion, backing scale, selection or control value
 *
 * Nothing is written until a trace is opened, and a closed trace costs one
 * test of a pointer for each line not written.
 */
#import <AppKit/AppKit.h>

NS_ASSUME_NONNULL_BEGIN

#ifdef __cplusplus
extern "C" {
#endif

extern const char *const SLAK_TRACE_EVENT;
extern const char *const SLAK_TRACE_CALL;
extern const char *const SLAK_TRACE_DELEGATE;
extern const char *const SLAK_TRACE_NOTE;
extern const char *const SLAK_TRACE_ACTION;
extern const char *const SLAK_TRACE_STATE;

/* Opens the trace at `path`, replacing any file there; `-` is standard
 * output. Times count from this call. NO when the file cannot be written,
 * and then nothing is traced. A second open while one is open is refused. */
BOOL slak_trace_open(const char *path);

/* Whether a trace is open, for a caller whose line is costly to compose. */
BOOL slak_trace_is_open(void);

/* Closes the trace. Lines are flushed as they are written, so a process that
 * ends without closing loses nothing. */
void slak_trace_close(void);

/* Writes one line, when a trace is open. `what` is a printf-style format for
 * everything after `who`. */
void slak_trace(const char *kind, const char *who, NSString *what, ...) NS_FORMAT_FUNCTION(3, 4);

/* An event as a line's `what` and fields: `scrollWheel phase=changed
 * momentum=none dx=0.00 dy=-3.00 precise=1 inverted=1 mods=-`. */
NSString *slak_trace_event(NSEvent *event);

/* A set of event phases by name, joined with `|`, or `none`. */
NSString *slak_trace_phase(NSEventPhase phase);

/* The modifiers held as `^` control, `~` option, `$` shift and `@` command,
 * AppKit's key-binding spelling, or `-` for none. */
NSString *slak_trace_modifiers(NSEventModifierFlags flags);

/* A view or window as another view's lifecycle line names it: `nil`, `window`
 * for a window, `content` for a window's content view, `clip` and `scroll`
 * for a clip view and a scroll view, and the class name for anything else. */
const char *slak_trace_place(id _Nullable object);

#ifdef __cplusplus
}
#endif

/*
 * The notifications round a view, written as `note` lines, each followed by
 * a `state` line for what it changed. Both programs watch through this one
 * class, so the lines are the same on both sides.
 *
 * Each `observe` is counted and undone by its `stop`, so several views in
 * one window watch it once; whatever is still watched when the observer is
 * deallocated is let go then.
 */
@interface SlakTraceObserver : NSObject

/* The key, main, occlusion, miniaturize, live-resize, resize, backing,
 * screen and close notifications of `window`, under `name`. Starting writes
 * a `state` line of where the window stands. */
- (void)observeWindow:(NSWindow *)window name:(NSString *)name;
- (void)stopObservingWindow:(NSWindow *)window;

/* The live-scroll and live-magnify notifications of `scrollView`, under
 * `name`, and each move of its clip view's bounds, under `clipName`. */
- (void)observeScrollView:(NSScrollView *)scrollView name:(NSString *)name clipName:(NSString *)clipName;
- (void)stopObservingScrollView:(NSScrollView *)scrollView;

/* The app's active, hidden, occlusion and screen-parameter notifications,
 * the workspace's accessibility display options and the preferred scroller
 * style. Starting writes a `state` line for each. */
- (void)observeEnvironment;
- (void)stopObservingEnvironment;

/* Events matching `mask` as a local monitor sees them, before they are
 * dispatched, as `event monitor` lines. A run of pointer moves is one line
 * with its count, written when an event of another type arrives. */
- (void)monitorEvents:(NSEventMask)mask;
- (void)stopMonitoringEvents;

/* Lets go of everything still watched. */
- (void)stopAll;

@end

NS_ASSUME_NONNULL_END
