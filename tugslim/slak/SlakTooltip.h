/*
 * SlakTooltip.h — tooltips over slak surfaces, drawn by slim in a window of
 * slak's own.
 *
 * There is no `toolTip` here. The window is a menu's (`SlakPanel.h`), and it
 * takes nothing: every pointer event goes through it to what is beneath, so
 * what is hovered does not change, the window under it stays key and its
 * first responder does not move.
 *
 * One tooltip stands at a time in the whole app, pinned ones aside, whichever
 * surface it is for, and the next opens sooner after one on another surface as
 * after one on its own: so there is one `SlakTooltips`, and each surface tells
 * it where the pointer and the keyboard are. When one opens, what closes it and
 * where it stands are `slak_tooltip`'s to say; this carries the time and what
 * happens to them, and shows what they come to. No timer runs and no event is
 * watched for while none stands or waits.
 */
#import <AppKit/AppKit.h>

#include "slak_tooltip.h"
#include "slim_components.h"

NS_ASSUME_NONNULL_BEGIN

@class SlakPart;
@class SlakView;

/* What a tooltip holds. */
@interface SlakTooltip : NSObject
/* `tooltip` is copied, its text and its facts with it. `ui` is kept and not
 * copied, and has to outlive the tooltip. */
- (instancetype)initWithTooltip:(const slim_tooltip *)tooltip ui:(slim_ui *)ui NS_DESIGNATED_INITIALIZER;
- (instancetype)init NS_UNAVAILABLE;
/* Text, with a shortcut beside it as it is shown ("⌘S"), or none. */
+ (instancetype)tooltipWithText:(NSString *)text shortcut:(nullable NSString *)shortcut ui:(slim_ui *)ui;

@property(nonatomic, readonly) const slim_tooltip *tooltip;
@property(nonatomic, readonly) slim_ui *ui;
/* Whether there is nothing in it to show. */
@property(nonatomic, readonly) BOOL empty;
@end

@class SlakTooltipSpot;

/* A surface, as the tooltips ask it. */
@protocol SlakTooltipOwner <NSObject>
@property(nonatomic, readonly) SlakView *view;
/* The time, in seconds of system uptime. */
- (double)uptime;
/* Whether what `spot` is for is still there. */
- (BOOL)holdsSpot:(SlakTooltipSpot *)spot;
/* What is seen of it, in the view's points; empty when nothing is. */
- (NSRect)boxOfSpot:(SlakTooltipSpot *)spot;
/* Its tooltip, asked for as one is about to open, or nil. */
- (nullable SlakTooltip *)tooltipOfSpot:(SlakTooltipSpot *)spot;
@end

/* What one tooltip is for: a part, a row of a list or a segment. A row is
 * known by its item, so it is the same one wherever its list's changes take
 * it. */
@interface SlakTooltipSpot : NSObject
- (instancetype)initWithOwner:(id<SlakTooltipOwner>)owner
                         part:(SlakPart *)part
                          row:(slim_id)row
                      segment:(int)segment
                      choices:(slak_tooltip_choices)choices;
- (instancetype)init NS_UNAVAILABLE;
/* Its own among every surface's. */
@property(nonatomic, readonly) slim_id spotId;
@property(nonatomic, readonly, weak, nullable) id<SlakTooltipOwner> owner;
@property(nonatomic, readonly, weak, nullable) SlakPart *part;
/* A row's item, 0 for none, and a segment, -1 for none. */
@property(nonatomic, readonly) slim_id row;
@property(nonatomic, readonly) int segment;
@property(nonatomic, readonly) slak_tooltip_choices choices;
@end

@interface SlakTooltips : NSObject
@property(class, nonatomic, readonly) SlakTooltips *shared;
- (instancetype)init NS_UNAVAILABLE;

/* The window of the tooltip that stands, what it is for, and its bubble in
 * AppKit's screen coordinates: nil and an empty rect while none does. */
@property(nonatomic, readonly, nullable) NSWindow *window;
@property(nonatomic, readonly, nullable) SlakPart *part;
@property(nonatomic, readonly) NSRect bubbleFrame;
/* Whether a timer is running, and whether presses and keys are watched. */
@property(nonatomic, readonly) BOOL waiting;
@property(nonatomic, readonly) BOOL watching;

/*
 * Pins `tooltip` to `spot`, or with nil or an empty one unpins it. A pinned
 * one stands against its part at once, whatever the delay is, Never among
 * them, and nothing that closes a tooltip closes it: any number stand, beside
 * the one there is for the pointer. It comes and goes as the part's choices
 * say, without lingering. It is over its part's window and moves with it,
 * where the other is over everything, and while nothing of its part is seen
 * neither is it.
 */
- (void)pin:(nullable SlakTooltip *)tooltip on:(SlakTooltipSpot *)spot;
/* Takes every one of `owner`'s away at once. */
- (void)unpinAll:(id<SlakTooltipOwner>)owner;
/* `owner`'s parts moved, or are seen or not; or what they hold is to be drawn
 * again. */
- (void)placePinned:(id<SlakTooltipOwner>)owner;
- (void)redrawPinned:(id<SlakTooltipOwner>)owner;
/* The window of the one pinned to `part`, nil when it is not on the screen,
 * and its bubble. */
- (nullable NSWindow *)windowPinnedTo:(SlakPart *)part;
- (NSRect)bubblePinnedTo:(SlakPart *)part;

/* What the surfaces say. `spot` is nil for nothing with a tooltip. */
- (void)pointerOn:(nullable SlakTooltipSpot *)spot of:(id<SlakTooltipOwner>)owner;
- (void)focusOn:(nullable SlakTooltipSpot *)spot of:(id<SlakTooltipOwner>)owner;
/* A press on a surface, until its release or cancel. */
- (void)pressed;
- (void)released;
- (void)scrolled:(id<SlakTooltipOwner>)owner;
- (void)appIsActive:(BOOL)active;
/* The app became active, as `owner`'s view heard it, with the pointer's place
 * already said. */
- (void)appBecameActiveOver:(id<SlakTooltipOwner>)owner;
/* Rows changed: what is for a row no longer there goes. */
- (void)spotsChanged:(id<SlakTooltipOwner>)owner;
/* What the tooltip of `part`, or with nil of any part, holds has changed. */
- (void)contentChanged:(nullable SlakPart *)part of:(id<SlakTooltipOwner>)owner;
/* The surface is not seen any more, or is being let go. */
- (void)ownerGone:(id<SlakTooltipOwner>)owner;

/* Takes the rules to now, as the timer does. */
- (void)tick;
@end

NS_ASSUME_NONNULL_END
