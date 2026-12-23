/*
 * slak_window_watch.h — the app's windows that stand above the ordinary ones,
 * its open menus and tooltips among them, as the window server has them.
 *
 * The native reference and the gallery both use it, so one's coming and
 * going is written the same way for each side: a `state <who>` line when
 * a window's frame or opacity changes and when it is gone, each named by the
 * order it was first seen in. Frames are from the first screen's top left.
 *
 * It runs on a thread of its own, because what holds the main one, such as
 * AppKit's pause for a pick's blink, is part of what is being read.
 *
 * This is a study tool's, never used by slak itself.
 */
#import <Foundation/Foundation.h>

/* Watches until `slak_window_watch_end`, writing its lines of `who`,
 * `menuwindow` or `tipwindow`, a string that outlives the watch. With
 * `looks`, a `look` line too, a signature of what the window shows, whenever
 * that changes. */
void slak_window_watch_begin(const char *who, BOOL looks);

/* The pointer, watched the same way: a `state pointer at=<x>,<y>` line each
 * time it is somewhere else, from the first screen's top left. A tooltip's
 * delay is counted from it and its place taken from it. */
void slak_pointer_watch_begin(void);
void slak_pointer_watch_end(void);

/* Returns once the last line is written, so the trace can be closed. */
void slak_window_watch_end(void);
