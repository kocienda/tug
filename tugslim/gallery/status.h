/*
 * status.h — a strip beneath a gallery page that says what its surface
 * does: how lit it is, and the last action and selection change it sent.
 */
#import <AppKit/AppKit.h>

#import "SlakSurface.h"
#import "SlakView.h"

#include "slim_tokens.h"

NS_ASSUME_NONNULL_BEGIN

@interface SlakStatusStrip : NSObject
- (instancetype)initWithTheme:(const slim_theme *)theme frame:(NSRect)frame;
- (instancetype)init NS_UNAVAILABLE;
/* A slak view of its own, with no stop, so Tab passes it by. */
@property(nonatomic, readonly) SlakView *view;
/* Shows `surface`'s lit state now and each time it changes. */
- (void)follow:(SlakSurface *)surface;
/* Shows `text` as the last thing the page did. */
- (void)note:(NSString *)text;
@end

NS_ASSUME_NONNULL_END
