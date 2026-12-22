/*
 * slak_window_watch.h — the app's windows that stand above the ordinary ones,
 * its open menus' among them, as the window server has them.
 *
 * The native reference and the gallery both use it, so a menu's coming and
 * going is written the same way for each side: a `state menuwindow` line when
 * a window's frame or opacity changes and when it is gone, each named by the
 * order it was first seen in. Frames are from the first screen's top left.
 *
 * It runs on a thread of its own, because what holds the main one, such as
 * AppKit's pause for a pick's blink, is part of what is being read.
 *
 * This is a study tool's, never used by slak itself.
 */
#import <Foundation/Foundation.h>

/* Watches until `slak_window_watch_end`. With `looks`, a `look menuwindow`
 * line too, a signature of what the window shows, whenever that changes. */
void slak_window_watch_begin(BOOL looks);

/* Returns once the last line is written, so the trace can be closed. */
void slak_window_watch_end(void);
