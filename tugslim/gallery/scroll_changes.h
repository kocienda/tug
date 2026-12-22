/*
 * scroll_changes.h — the scrolling page's list changed as a host changes one.
 *
 * Under SLIM_READING_CHANGES the page's rows are a model of titles held
 * here, and a Rows menu changes them through the list's own verbs, with an
 * Effect menu choosing the animation, item for item as the reference's
 * (`tugslim/reference/Changes.m`), and each change is logged in the same
 * order, so a reading compares the two line for line.
 */
#import <AppKit/AppKit.h>

#import "SlakSurface.h"

NS_ASSUME_NONNULL_BEGIN

/* Whether the reading changes the list (SLIM_READING_CHANGES). */
BOOL SlakScrollChangesOn(void);
/* Whether the page gives heights by delegate (SLIM_READING_HEIGHTS too). */
BOOL SlakScrollHeightsOn(void);

@interface SlakScrollChanges : NSObject
/* `titles` are the rows' first titles, `count` of them. */
- (instancetype)initWithTitles:(NSArray<NSString *> *)titles;
- (instancetype)init NS_UNAVAILABLE;
/* The surface, list and scroll view the changes are made to, once made. */
- (void)attachSurface:(SlakSurface *)surface list:(SlakPart *)list scroll:(NSScrollView *)scroll;
@property(nonatomic, readonly) int count;
- (NSString *)titleForRow:(int)row;
/* The height the page's delegate gives row `row`: a grown row's, else the
 * list's own. */
- (float)heightOfRow:(int)row;
/* A menu bar of the app's item, Rows and Effect. */
- (NSMenu *)menuBar;
/* Run after each change's verbs, for the page to size its view to the
 * list, as a table's frame follows its rows. */
@property(nonatomic, copy, nullable) void (^rowsChanged)(void);
/* A replay's clock (`tugslim-tests --replay`). When set, a change named
 * "in 1.5 s" is handed here with its delay, to be made when the replay's
 * time reaches it, and each change's second of samples is taken at once:
 * the animations it attached are written, the rows' motion is ended as its
 * animations' end would end it, and the census follows. No timer runs. */
@property(nonatomic, copy, nullable) void (^later)(NSTimeInterval delay, void (^change)(void));
@end

NS_ASSUME_NONNULL_END
