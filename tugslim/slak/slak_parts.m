/*
 * slak_parts.m — see slak_parts.h.
 */
#import "slak_parts.h"

void slak_parts_add(NSMutableString *lines, NSString *name, NSView *view, NSRect rect) {
    NSWindow *window = view.window;
    if (!window) {
        return;
    }
    NSRect inWindow = [view convertRect:rect toView:nil];
    CGFloat top = window.frame.size.height - NSMaxY(inWindow);
    [lines appendFormat:@"%@ %.1f %.1f %.1f %.1f\n", name, inWindow.origin.x, top, inWindow.size.width,
                        inWindow.size.height];
}

BOOL slak_parts_write(NSString *lines, const char *path) {
    return [lines writeToFile:[NSString stringWithUTF8String:path]
                   atomically:YES
                     encoding:NSUTF8StringEncoding
                        error:NULL];
}
