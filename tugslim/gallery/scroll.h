/*
 * scroll.h — the gallery's scrolling page: a long list in a slak view,
 * scrolled by AppKit's `NSScrollView` with its scrollers hidden, beside a
 * scroller slak draws.
 */
#import <AppKit/AppKit.h>

#import "SlakView.h"
@class SlakPart;

#include "slim_tokens.h"

NS_ASSUME_NONNULL_BEGIN

@interface SlakScrollPage : NSObject
- (instancetype)initWithTheme:(const slim_theme *)theme rows:(int)rows;
- (instancetype)init NS_UNAVAILABLE;
/* The view holding the scroll view and the scroller, sized to `contentSize`. */
@property(nonatomic, readonly) NSView *view;
@property(nonatomic, readonly) NSSize contentSize;
@property(nonatomic, readonly) NSScrollView *scrollView;
/* The list, the scroll view's document. */
@property(nonatomic, readonly) SlakView *listView;
/* The list part the list view's surface holds. */
@property(nonatomic, readonly) SlakPart *list;
/* The scroller, an overlay above the scroll view's right edge. */
@property(nonatomic, readonly) SlakView *scrollerView;
@property(nonatomic, readonly) int rows;
@property(nonatomic, readonly) CGFloat rowHeight;
/* The view the window should make first responder. */
@property(nonatomic, readonly) NSView *initialFirstResponder;
/* Where the list and each row in view are, as `slak_parts.h` writes them:
 * `list`, and `row0` onward. */
- (NSString *)partLines;
/* Under SLIM_READING_CHANGES, a menu bar whose Rows and Effect menus change
 * the list as the reference's change its table; else nil. */
- (nullable NSMenu *)changesMenuBar;
@end

NS_ASSUME_NONNULL_END
