/*
 * slak_test_window.m — the stand-in for a key window's nil-target actions.
 */
#import "slak_test_window.h"

#import <objc/runtime.h>

typedef BOOL (*SendIMP)(id, SEL, SEL, id _Nullable, id _Nullable);

static SendIMP g_original;
static NSWindow *g_window;
static __weak SlakView *g_view;

static BOOL keyed_send(id self, SEL _cmd, SEL action, id to, id from) {
    SlakView *view = g_view;
    if (!to && from && from == g_window && view) {
        return [view tryToPerform:action with:from];
    }
    return g_original(self, _cmd, action, to, from);
}

NSWindow *slak_test_key_window(SlakView *view) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
      [NSApplication sharedApplication];
      Method m = class_getInstanceMethod(NSApplication.class, @selector(sendAction:to:from:));
      g_original = (SendIMP)method_setImplementation(m, (IMP)keyed_send);
    });
    if (!view.window) {
        NSWindow *window = [[NSWindow alloc] initWithContentRect:view.frame
                                                       styleMask:NSWindowStyleMaskBorderless
                                                         backing:NSBackingStoreBuffered
                                                           defer:YES];
        window.releasedWhenClosed = NO;
        [window.contentView addSubview:view];
    }
    g_window = view.window;
    g_view = view;
    return view.window;
}
