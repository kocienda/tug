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
 * tracking area, the mouse events, the responder chain and the window's
 * key-view loop — and go out to the surface's `input`, which keeps the
 * state and rebuilds the items. The view draws no focus ring of its own and
 * asks AppKit for none: a surface's focus marks are items like any other.
 */
#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>

#include "slim.h"

NS_ASSUME_NONNULL_BEGIN

/* Fills `list` for an item `width` x `height` points, in the item's own
 * coordinates (origin at its top left); the list arrives empty. */
typedef void (^SlakBuildBlock)(slim_display_list *list, float width, float height);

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
};

@class SlakView;

/* The surface behind a view: what it does with the pointer and the keys. */
@protocol SlakViewInput <NSObject>
@optional
- (void)slakView:(SlakView *)view mouse:(SlakMousePhase)phase at:(NSPoint)point;
/* The keyboard has come into the view: through the key-view loop
 * (`byKeyboard`), going backward when Shift-Tab brought it, or by a click. */
- (void)slakView:(SlakView *)view focusEnteredBackward:(BOOL)backward byKeyboard:(BOOL)byKeyboard;
- (void)slakViewFocusLeft:(SlakView *)view;
/* Tab or Shift-Tab while the view holds the keyboard. YES: the surface moved
 * to a stop of its own. NO: the walk leaves the view for the next key view. */
- (BOOL)slakView:(SlakView *)view tabBackward:(BOOL)backward;
/* Any other key. NO passes it up the responder chain. */
- (BOOL)slakView:(SlakView *)view keyDown:(NSEvent *)event;
@end

@interface SlakView : NSView

/* Where the pointer and the keys go. Not retained. */
@property(nonatomic, weak, nullable) id<SlakViewInput> input;

/* Where a scroll over this view goes, when it is not itself what scrolls:
 * an overlay drawn above a scroll view passes the wheel down to it. */
@property(nonatomic, weak, nullable) NSResponder *scrollTarget;

/* Whether the view holds the keyboard. */
@property(nonatomic, readonly) BOOL focused;

/* The view's ground, which its root layer wears. When it is opaque each
 * item is drawn over it, so its text is smoothed against the colour it is
 * seen on and its layer is opaque to the compositor. */
@property(nonatomic) slim_color background;

/* Device pixels per point the items are drawn at. Follows the window's
 * backing scale; set it directly only where there is no window. */
@property(nonatomic) CGFloat scale;

/* The items, bottom to top. Setting them adds a layer for each new id,
 * removes the layer of each id that is gone, keeps the rest, and updates. */
@property(nonatomic, copy) NSArray<SlakItem *> *items;

/*
 * How near the seen part of the view, in points above and below it, an item
 * must come to be drawn. 0, the default, keeps every item drawn. Set, the
 * view draws an item when it comes within the margin and drops its bitmap
 * when it goes past twice the margin, so a list of hundreds of rows holds
 * bitmaps for a few screens of them. The seen part is the enclosing clip
 * view's bounds when the view scrolls, and the view follows them itself.
 */
@property(nonatomic) CGFloat residentMargin;
/* Draws the items that came near and drops those that went far. */
- (void)updateResidency;
/* How many items hold a drawn bitmap. */
@property(nonatomic, readonly) NSUInteger residentCount;

/* Rebuilds every item's list and redraws the layers whose lists changed. */
- (void)update;
/* Rebuilds one item's list and redraws its layer if the list changed. */
- (void)updateItem:(slim_id)itemId;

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
