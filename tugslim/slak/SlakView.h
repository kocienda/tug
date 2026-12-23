/*
 * SlakView.h — slim's components standing in Core Animation layers.
 *
 * A layer-hosting view with no display link. Its content is a set of
 * items, each a part of the surface with a stable id, a frame and a builder
 * that fills a display list for it, and each item stands in a layer of its
 * own. The slak backend draws an item's list into a bitmap that becomes the
 * layer's contents, so what moves can be moved by Core Animation alone and
 * nothing is drawn per frame.
 *
 * An item is drawn again only when its list changes: `update` rebuilds every
 * item's list, compares it with the one its layer shows (`slim_dl_equal`),
 * and redraws the layers whose lists differ, and no others. A change of
 * size or of backing scale redraws the item it touches. The view's
 * geometry is y down from the top left, as the display list's is.
 *
 * A point hit-tests to a stable id: the topmost item under it, then the
 * topmost quad in that item's list (`slim_dl_hit`).
 *
 * The pointer and the keys come in through AppKit's own machinery — a
 * tracking area, the mouse events, the responder chain, the key binding
 * table and the window's key-view loop — and go out to the surface's
 * `input`, which keeps the state and rebuilds the items. A key reaches the
 * surface only as the named commands AppKit's `interpretKeyEvents:` made of
 * it (`slak_command`), never as an event. The view draws no focus ring of
 * its own and asks AppKit for none: a surface's focus marks are items like
 * any other.
 */
#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>

#include "slim.h"
#include "slak_input.h"

NS_ASSUME_NONNULL_BEGIN

/* Fills `list` for an item `width` x `height` points, in the item's own
 * coordinates (origin at its top left); the list arrives empty. */
typedef void (^SlakBuildBlock)(slim_display_list *list, float width, float height);

/*
 * How a list's rows move through a change, as `NSTableViewAnimationOptions`,
 * with its values; none is the zero value (R37). Every animated insert and
 * remove runs 0.2 s and a move 0.4 s, on the ease-out curve, and the rows
 * that make room or close up move to their places on the same. Fade runs an
 * arriving row's opacity up and a leaving row's down; gap hides an arriving
 * row until its room has opened and drops a leaving row at once; slide left
 * and right run the row from or to one row's width off that side; slide up
 * and slide down are the same wipe on every system read, the row pinned to
 * the top of a clip at its place whose height runs between 0 and the row's.
 */
typedef NS_ENUM(NSUInteger, SlakRowAnimation) {
    SlakRowAnimationNone = 0x0,
    SlakRowAnimationFade = 0x1,
    SlakRowAnimationGap = 0x2,
    SlakRowAnimationSlideUp = 0x10,
    SlakRowAnimationSlideDown = 0x20,
    SlakRowAnimationSlideLeft = 0x30,
    SlakRowAnimationSlideRight = 0x40,
};

/* The table's timings for a change of rows (R37). */
extern const NSTimeInterval SlakRowChangeSeconds;
extern const NSTimeInterval SlakRowMoveSeconds;
/* How long after a change that animates nothing a row it pushed out of
 * sight is let go. */
extern const NSTimeInterval SlakRowSettleSeconds;

/* One change's motion, for `reloadRowsWithMotion:`: how long it runs, the
 * effect its arriving and leaving rows take, which rows arrive (inserted)
 * and which leave (removed), by item id, and for a row brought into what is
 * seen by the change, the frame it starts from. */
@interface SlakRowMotion : NSObject
@property(nonatomic) NSTimeInterval duration;
@property(nonatomic) SlakRowAnimation effect;
@property(nonatomic, copy) NSSet<NSNumber *> *arriving;
@property(nonatomic, copy) NSSet<NSNumber *> *leaving;
@property(nonatomic, copy) NSDictionary<NSNumber *, NSValue *> *arriveFrom;
@end

/* One part of a slak surface. */
@interface SlakItem : NSObject
- (instancetype)initWithId:(slim_id)itemId frame:(CGRect)frame build:(SlakBuildBlock)build;
- (instancetype)init NS_UNAVAILABLE;
@property(nonatomic, readonly) slim_id itemId;
/* In the view's points, y down from its top left. */
@property(nonatomic) CGRect frame;
@property(nonatomic, copy) SlakBuildBlock build;
/* A mark that stands over other items, as a focus ring stands over its
 * control: drawn on a clear bitmap, never over the view's ground, so what
 * is beneath it shows through. An item that covers its own frame leaves it
 * NO and is drawn over the ground, which smooths its text against the
 * colour it is seen on. */
@property(nonatomic) BOOL overlay;
@end

/* What the pointer did, in the view's points. */
typedef NS_ENUM(NSInteger, SlakMousePhase) {
    SlakMouseMoved,  /* moved with no button held, or entered */
    SlakMouseExited, /* left the view */
    SlakMouseDown,
    SlakMouseDragged,
    SlakMouseUp,
    /* The press ends with no release: AppKit cancelled it
     * (`mouseCancelled:`), or the view was hidden or taken from its window
     * while it was down. Nothing activates. */
    SlakMouseCancelled,
};

/* What a scroll of the enclosing scroll view did, as the view hears it
 * from AppKit and never from a scroll event's deltas. */
typedef NS_ENUM(NSInteger, SlakScrollPhase) {
    /* `NSScrollViewWillStartLiveScrollNotification`: a gesture, a glide, a
     * scroller drag or the animation of a page key has begun. */
    SlakScrollBegan,
    /* The clip view's bounds or frame moved, inside a live scroll or not
     * (`liveScrolling` says which): a legacy wheel, a key's reveal, a jump
     * to the top or the bottom, each step of a gesture. */
    SlakScrollMoved,
    /* `NSScrollViewDidEndLiveScrollNotification`. It follows the end of a
     * glide by about a tenth of a second and is not always sent: after a
     * wheel notch stops a glide it may not come at all. */
    SlakScrollEnded,
};

@class SlakView;
@class SlakMenu;
@class SlakMenuTracking;

/* The surface behind a view: what it does with the pointer and the keys. */
@protocol SlakViewInput <NSObject>
@optional
- (void)slakView:(SlakView *)view mouse:(SlakMousePhase)phase at:(NSPoint)point;
/* How the press down is followed now (`slak_press_tracking`), asked before
 * each event the view's tracking loop pulls. Absent, `SLAK_TRACK_NONE`: no
 * loop, and the press's events come to `mouseDragged:` and `mouseUp:`. */
- (slak_tracking)slakViewPressTracking:(SlakView *)view;
/* A row's press reached a tick of its loop's deadline with no event, the
 * pointer still (`SLAK_LIST_TICK`). */
- (void)slakViewPressTicked:(SlakView *)view;
/* The keyboard has come into the view: by a key through the key-view loop
 * (`byKeyboard`), going backward when Shift-Tab brought it; or otherwise,
 * by a click or as the window opened. */
- (void)slakView:(SlakView *)view focusEnteredBackward:(BOOL)backward byKeyboard:(BOOL)byKeyboard;
- (void)slakViewFocusLeft:(SlakView *)view;
/* Whether the surface has a stop Tab reaches now. NO keeps the view out of
 * the window's key-view loop. Absent, YES. */
- (BOOL)slakViewHasKeyStop:(SlakView *)view;
/* A left press at `point`, before the view does anything with it. YES: it
 * was on a text field, whose editor has taken the press and followed it to
 * its release, and the view leaves it alone. */
- (BOOL)slakView:(SlakView *)view editAt:(NSPoint)point event:(NSEvent *)event;
/* A left press at `point`, asked next. YES: it was on a popup button, whose
 * menu has been opened and followed until it was gone, and the view leaves
 * the press alone. */
- (BOOL)slakView:(SlakView *)view popUpAt:(NSPoint)point event:(NSEvent *)event;
/* A right press at `point`. YES: it was on a text field, whose menu has been
 * opened and followed until it was gone, and it goes no further. */
- (BOOL)slakView:(SlakView *)view rightPressAt:(NSPoint)point event:(NSEvent *)event;
/* Whether the surface ever has a menu. While it does, a Control-click leaves
 * the keyboard where it is until it is known to open none. Absent, NO. */
- (BOOL)slakViewHasMenus:(SlakView *)view;
/* The context menu for a right press or a Control-click at `point`, or nil,
 * and then the event goes on as if there were no menus. This is the one door
 * for both, asked before anything else hears of the press: `menuForEvent:`
 * can answer only with an `NSMenu`, so the view leaves it nil. */
- (nullable SlakMenu *)slakView:(SlakView *)view menuAt:(NSPoint)point;
/* The context menu for what the keyboard is on, with `*anchor` the box it
 * opens under in the view's points; or nil, and the ask goes on up the
 * responder chain. */
- (nullable SlakMenu *)slakView:(SlakView *)view menuForSelection:(NSRect *)anchor;
/* A menu opened from the view is gone. The pointer moved while it was open
 * with nothing said of it. */
- (void)slakViewMenuClosed:(SlakView *)view;
/* Whether a click at `point` takes the keyboard from a field being edited,
 * which a click on a list does and one on a control or on nothing does not
 * (R40-click). Absent, YES. */
- (BOOL)slakView:(SlakView *)view clickTakesKeyboardAt:(NSPoint)point;
/* Where the I-beam shows, as `NSValue` rects in the view's points. Asked as
 * the window sets its cursor rects. */
- (NSArray<NSValue *> *)slakViewTextBoxes:(SlakView *)view;
/* Tab or Shift-Tab (`insertTab:`, `insertBacktab:`) while the view holds
 * the keyboard. YES: the surface moved to a stop of its own. NO: the walk
 * leaves the view for the next key view. */
- (BOOL)slakView:(SlakView *)view tabBackward:(BOOL)backward;
/* Any other command a key became, repeats included. YES: the surface took
 * it. NO: the view does what AppKit's own views do with it, which for Page
 * Up and Down, Home and End is to scroll the enclosing scroll view, and for
 * the rest is to pass it up the responder chain. */
- (BOOL)slakView:(SlakView *)view command:(slak_command)command;
/* Text a key typed that makes no command, as a letter or a space does, with
 * the key that typed it (nil when the text came some other way). YES: the
 * surface took it, as a list's type-select takes a key it matched. NO: the
 * key goes up the chain, as a native control passes a key it did not take,
 * and a space reaches the window as `performClick:`. */
- (BOOL)slakView:(SlakView *)view typed:(NSString *)text key:(nullable NSEvent *)key;
/* Whether the keyboard is on a list, which reads its arrows, Home and End
 * from the key itself, as a table does, before the binding table is asked
 * (`slak_list_key`). */
- (BOOL)slakViewKeyboardIsOnList:(SlakView *)view;
/* Escape on a list holding a type-select search: the table takes the key and
 * ends the search, so the next letter starts one from the selected row, and
 * nothing goes up the chain (R33). NO when no search is held, and the key
 * goes up as `cancelOperation:`. */
- (BOOL)slakViewEndsSearch:(SlakView *)view;
/* The window opened on the view: it is the window's initial first
 * responder and took the keyboard with no key and no click. The first stop
 * holds the keyboard then, as a table the window opens on is its key view,
 * so the first Tab goes on from it; nothing is marked (R33). */
- (void)slakViewOpenedOnIt:(SlakView *)view;
/* The view's window is closing, or the view is leaving it. What the surface
 * has on the screen beside the view goes with it. */
- (void)slakViewWindowGoes:(SlakView *)view;
/* How lit the view is changed: the whole record, read afresh, handed over
 * only when it differs from the last (`slak_lit_from` says what it means). */
- (void)slakView:(SlakView *)view litFactsChanged:(slak_lit_facts)facts;
/* The view's size is settled (`layout`): lay the parts out for it. Asked
 * after each change of size, live resize included, and whenever the view's
 * `needsLayout` was set. */
- (void)slakViewLayout:(SlakView *)view;
/* The enclosing scroll view scrolled. */
- (void)slakView:(SlakView *)view scroll:(SlakScrollPhase)phase;
/* macOS's Reduce motion setting changed, or was first read on arrival in a
 * window and differs from what the view held. */
- (void)slakView:(SlakView *)view reduceMotionChanged:(BOOL)reduceMotion;
/*
 * A list's rows, which the view holds only near what is seen, as a table
 * holds row views only for the rows in view (R36). The items of the rows
 * whose frames meet `rect`, bottom to top: asked as the view arrives at its
 * items, after a scroll, a change of size and `reloadRows`, and never for a
 * row outside `rect`. Each id the view takes gets a state and a layer and is
 * told as made; each it lets go, past twice the margin or no longer offered,
 * loses both and is told as dropped, the drops before the makes. An item
 * offered again keeps its state and its layer, moved to its new frame.
 */
- (NSArray<SlakItem *> *)slakView:(SlakView *)view rowItemsIn:(CGRect)rect;
- (void)slakView:(SlakView *)view madeRowItem:(SlakItem *)item;
- (void)slakView:(SlakView *)view droppedRowItem:(SlakItem *)item;
@end

@interface SlakView : NSView

/* Where the pointer and the keys go. Not retained. */
@property(nonatomic, weak, nullable) id<SlakViewInput> input;

/* Where a scroll over this view goes, when it is not itself what scrolls:
 * an overlay drawn above a scroll view passes the wheel down to it. */
@property(nonatomic, weak, nullable) NSResponder *scrollTarget;

/* Whether the view holds the keyboard. */
@property(nonatomic, readonly) BOOL focused;

/* Whether a press is down in the view, from its mouse-down to its release
 * or cancel. */
@property(nonatomic, readonly) BOOL pressing;
/* Whether the enclosing scroll view is between its will-start and did-end
 * live-scroll notifications. */
@property(nonatomic, readonly) BOOL liveScrolling;
/* The menu open from this view, from the press that opened it until it is
 * gone, or nil. */
@property(nonatomic, readonly, nullable) SlakMenuTracking *openMenu;
/* The click count AppKit gave the press being delivered, or the last one:
 * 1, 2 for a double click, and on. Never recomputed. */
@property(nonatomic, readonly) NSInteger clickCount;

/* macOS's Keyboard navigation setting, which says whether Tab reaches
 * controls (`NSApp.isFullKeyboardAccessEnabled`). No notification says it
 * changed, so it is read afresh each time it is asked. */
@property(nonatomic, readonly) BOOL fullKeyboardAccess;
/* Stands in for the setting where there is no app to read it from, as in a
 * test. nil, the default, reads the app. */
@property(nonatomic, nullable) NSNumber *fullKeyboardAccessOverride;

/* macOS's Reduce motion setting
 * (`accessibilityDisplayShouldReduceMotion`), read when the view is made and
 * on arrival in a window, and followed by the workspace's display-options
 * notification for as long as the view is in one. While it is on the view
 * moves nothing of its own: Home and End jump. */
@property(nonatomic, readonly) BOOL reduceMotion;
/* Stands in for the setting, as in a test. nil, the default, reads the
 * workspace. Setting one reports again. */
@property(nonatomic, nullable) NSNumber *reduceMotionOverride;

/*
 * How lit the view is, as last reported: shown, app active, window key and
 * first responder, read afresh from the window, the application and the view
 * at each of AppKit's reports of them (moving to a window, hiding and
 * showing, the window's occlusion, key and resign key, the app's become and
 * resign active, and becoming and resigning first responder). Shown is the
 * window's occlusion state visible once the window has reported it; until
 * then, which at a window's opening is some tens of milliseconds after it is
 * on screen, the view takes itself as visible, so a window does not open
 * blank.
 */
@property(nonatomic, readonly) slak_lit_facts litFacts;
/* Reads the four facts afresh and hands them over if they changed. The
 * view's container calls it as an editor comes and goes: the view counts as
 * holding the keyboard while a field of its own is edited. */
- (void)reportLit;
/* Goes on from the surface's stop to its next, or its last, as Tab and
 * Shift-Tab do, and out of the view when it has none that way. */
- (void)stepKeyboardBackward:(BOOL)backward;
/* Stand in for what the app, the window and its occlusion report where no
 * active app can report them, as in a test, where an off-screen window of an
 * app that is never active is never key and never visible. nil, the
 * default, reads AppKit. Setting one reports again. */
@property(nonatomic, nullable) NSNumber *appActiveOverride;
@property(nonatomic, nullable) NSNumber *windowKeyOverride;
@property(nonatomic, nullable) NSNumber *windowVisibleOverride;

/* Where the pointer is now, in the view's points, from the window's own
 * record of it rather than an event, as a surface lit again for the pointer
 * finds its hover. NO when the view has no window, or when the pointer is
 * outside what is seen of the view. */
- (BOOL)pointerLocation:(NSPoint *)point;
/* Stands in for the window's record of the pointer, in the view's points,
 * where there is no window, as in a test. nil, the default, reads the
 * window. */
@property(nonatomic, nullable) NSValue *pointerLocationOverride;

/* The view's ground, which its root layer wears. When it is opaque each
 * item is drawn over it, so its text is smoothed against the colour it is
 * seen on and its layer is opaque to the compositor. */
@property(nonatomic) slim_color background;

/* Device pixels per point the items are drawn at: the window's backing
 * scale, taken on arrival and followed on every change. 1 until the view is
 * in a window; set it directly only where there is none. */
@property(nonatomic) CGFloat scale;

/*
 * The scroll view this view's content is the document of, or nil: the
 * enclosing one, when its document is this view or the `SlakContainer` that
 * holds it. What is seen, the page keys, Home and End and a row's reveal are
 * read against it.
 */
@property(nonatomic, readonly, nullable) NSScrollView *documentScrollView;
/* Follows the enclosing scroll view's bounds and live scrolls, and lets
 * them go. The view does both as its own superview changes; its container
 * does them when the container's does, which AppKit does not tell the view. */
- (void)followScrollView;
- (void)stopFollowingScrollView;

/* Gives the view the keyboard back from an editor of its own. It arrives
 * from nowhere, so the surface stays on the stop it was on: the window goes
 * on saying which way a Tab was going while the editor it ended lets go. NO
 * when the window would not move the keyboard. */
- (BOOL)takeKeyboardBack;

/* The items, bottom to top. Setting them adds a layer for each new id,
 * removes the layer of each id that is gone, keeps the rest, and updates.
 * A list's rows are not among them: they are the input's row items. */
@property(nonatomic, copy) NSArray<SlakItem *> *items;
/* The row items the view holds a state and a layer for now, in no order. */
@property(nonatomic, readonly) NSArray<SlakItem *> *rowItems;
/* Asks the input for its row items again, after its rows changed: an item
 * kept moves to its frame and is drawn again if its list changed, one no
 * longer offered is dropped, and one newly near is made. */
- (void)reloadRows;
/* As `reloadRows`, moving the rows as `motion` says: a kept row moves from
 * where it is shown to its frame, an arriving row comes in by the effect, a
 * leaving row goes out by it and is dropped, and told so, only as it ends.
 * When the motion's animations end, `finishRowMotion` runs. */
- (void)reloadRowsWithMotion:(SlakRowMotion *)motion;
/* Ends the rows' motion: the rows still leaving are dropped and told so,
 * and the rows are placed again, so a row held through the motion outside
 * what is seen is let go, as the table drops a row view pushed out of view
 * once its animation ends (R35). Core Animation runs it as the motion's
 * animations end; a test runs it itself. */
- (void)finishRowMotion;
/* How many rows are still leaving. */
@property(nonatomic, readonly) NSUInteger leavingRowCount;
/* The layers of the rows still leaving, by item id, for a reading to place
 * a row on its way out as it places one that stays. */
@property(nonatomic, readonly) NSDictionary<NSNumber *, CALayer *> *leavingRowLayers;

/*
 * How near the seen part of the view, in points above and below it, an item
 * must come to be drawn. A row is made, with its state and its layer, when
 * it comes within the margin and dropped, both gone, when it goes past twice
 * the margin; 0, the default, holds the rows in view and no more, as a table
 * holds its row views (R36). Any other item is always held: at 0 it is
 * always drawn, and with a margin set it is drawn within the margin and its
 * bitmap dropped past twice it. The seen part is the enclosing clip view's
 * bounds when the view scrolls, else the view's bounds, and the view follows
 * them itself.
 */
@property(nonatomic) CGFloat residentMargin;
/* Draws the items that came near and drops those that went far. */
- (void)updateResidency;
/* How many items hold a drawn bitmap. */
@property(nonatomic, readonly) NSUInteger residentCount;

/* Rebuilds every item's list and redraws the layers whose lists changed.
 * While the view is not shown (`litFacts.shown`), it draws nothing and
 * records that a change is owed; the return to shown draws it, once. */
- (void)update;
/* Rebuilds one item's list and redraws its layer if the list changed, on
 * the same terms. */
- (void)updateItem:(slim_id)itemId;
/* Whether any item holds a drawn bitmap. The view drops them all when it
 * leaves its window and draws them again on arrival; hidden, miniaturized
 * or occluded it keeps them. */
@property(nonatomic, readonly) BOOL holdsBitmaps;
/* Whether the view follows a window's key and occlusion reports: from its
 * arrival in a window to its leaving, in whatever order the window is torn
 * down. */
@property(nonatomic, readonly) BOOL followsWindow;

/* The item under `point` (view points, y down), topmost first, or nil. */
- (nullable SlakItem *)itemAtPoint:(NSPoint)point;
/* The stable id under `point`: the topmost quad's in the topmost item, the
 * item's own id where the item holds no quad there, 0 outside every item. */
- (slim_id)idAtPoint:(NSPoint)point;

/* The layer an item stands in, or nil. */
- (nullable CALayer *)layerForItem:(slim_id)itemId;
/* How many times an item's layer has been drawn, and every item's total. */
- (NSUInteger)drawCountForItem:(slim_id)itemId;
@property(nonatomic, readonly) NSUInteger drawCount;
/* The seconds spent drawing items into their bitmaps, every item's total:
 * playing the list with Core Graphics and making the image, not building
 * the list or comparing it. */
@property(nonatomic, readonly) double drawSeconds;

@end

NS_ASSUME_NONNULL_END
