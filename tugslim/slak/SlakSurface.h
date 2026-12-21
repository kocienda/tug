/*
 * SlakSurface.h — one slak view's surface: its parts, its stops, and what the
 * pointer and the keys have done to it.
 *
 * Three layers, each with one job. `slak_input` holds the rules, with no
 * window. `SlakView` holds AppKit's machinery: event intake, the key binding
 * table, the key-view loop, the tracking area, the scroll view. The surface
 * stands between them: it is the view's `input`, it keeps the state the
 * rules read, and it builds the view's items from its parts.
 *
 * A part is a control as `NSControl` names one: a kind that fixes what
 * activation does, `enabled`, and a `tag`. Momentary (a push button, a
 * chip) changes nothing when activated. Toggle (a toggle button, a switch)
 * flips `on`. Select-one (a segmented control) selects the segment under
 * the pointer at the release, or the keyboard's marked segment on Space. A
 * list selects the row clicked, and its selection is its cursor, as a
 * table's is. A shown part (a badge, a note) is drawn and takes nothing.
 *
 * Every part but a shown one is a stop of the key-view walk inside the view,
 * in the order the parts were added; a list is one stop. Tab reaches a list
 * always and a control only while macOS's Keyboard navigation is on, and
 * never a disabled part. A disabled part takes no hover, no press and no
 * key, and is drawn with `enabled` false in its look.
 *
 * The owner draws: each part carries a block that fills a display list from
 * the part's look, the state the surface worked out for it. The surface
 * calls it to measure the part when it is added and to draw it after.
 * After the owner changes a part itself, it calls `refresh`, which redraws
 * the items whose look changed and no others.
 */
#import <AppKit/AppKit.h>

#import "SlakView.h"

#include "slim.h"
#include "slim_components.h"

NS_ASSUME_NONNULL_BEGIN

@class SlakPart;
@class SlakSurface;

/* Posted on the default centre as a list's selection changes, with the
 * surface as the object and the list under `SlakListKey`, as a table posts
 * its own: is-changing while the old row is still selected, did-change once
 * the new one is drawn. */
extern NSNotificationName const SlakListSelectionIsChangingNotification;
extern NSNotificationName const SlakListSelectionDidChangeNotification;
extern NSString *const SlakListKey;

/* A list's delegate, asked and told in the table's order: whether the
 * selection may change, whether this row may be selected, the selection is
 * changing, the selection did change. Each is sent for the keys as for the
 * pointer, as the table was seen to do. */
@protocol SlakListDelegate <NSObject>
@optional
- (BOOL)selectionShouldChangeInSlakList:(SlakPart *)list;
- (BOOL)slakList:(SlakPart *)list shouldSelectRow:(int)row;
- (void)slakListSelectionIsChanging:(NSNotification *)notification;
- (void)slakListSelectionDidChange:(NSNotification *)notification;
/* Type-select, as `NSTableViewDelegate`'s three. Whether a key should go to
 * the search, with the search it would extend (nil for none): YES unless
 * answered. A row's string, which the search matches from its start, case
 * aside: a list whose delegate gives none has nothing to type-select. And
 * the next match from `from` to `to` (wrapping; every row when the two are
 * equal), -1 for none, in place of the surface's own walk, which asks
 * `selectionShouldChangeInSlakList:` and `slakList:shouldSelectRow:` of
 * each row it tries before reading its string, as the table asks. */
- (BOOL)slakList:(SlakPart *)list
    shouldTypeSelectForEvent:(nullable NSEvent *)event
     withCurrentSearchString:(nullable NSString *)search;
- (nullable NSString *)slakList:(SlakPart *)list typeSelectStringForRow:(int)row;
- (int)slakList:(SlakPart *)list nextTypeSelectMatchFromRow:(int)from toRow:(int)to forString:(NSString *)search;
@end

typedef NS_ENUM(NSInteger, SlakPartKind) {
    SlakPartMomentary,
    SlakPartToggle,
    SlakPartSelectOne,
    SlakPartList,
    SlakPartShown,
};

/* What a part shows at a moment, worked out by the surface. */
typedef struct {
    /* Rest, hover or active, from the pointer and the keys. A disabled part
     * is at rest. */
    slim_pointer pointer;
    bool enabled;
    /* A toggle's state. */
    bool on;
    /* The selected segment, -1 for none. For a list's row, the row itself
     * when it is the selected one and -1 when it is not, so a change of
     * selection changes the look of the two rows it touches and no other. */
    int selected;
    /* A segmented control's segment under the pointer, -1 for none. */
    int hovered;
    /* A segmented control's segment a press is over, -1 for none: the native
     * segment draws a pressed look there, and draws rest once the press is
     * dragged off it (R32). */
    int pressed;
    /* The row of a list being drawn, -1 for any other part. */
    int row;
    /* Whether the surface is emphasized, as a native row view is told:
     * its window key and its view the first responder. A part that draws
     * its selection differently in a window that is not foreground reads
     * it; the rest leave it alone. */
    bool emphasized;
} SlakLook;

/* Fills `list` with the part, or with one row of a list, at `origin` under
 * `itemId`, and gives the box it drew, in the coordinates of `origin`. */
typedef slim_rect (^SlakPartDraw)(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look);

/* A part is also the sender of its action: it carries its stable id, its
 * action and its tag, which is what a validator reads. */
@interface SlakPart : NSObject <NSValidatedUserInterfaceItem>
- (instancetype)init NS_UNAVAILABLE;
/* The surface the part belongs to. */
@property(nonatomic, readonly, weak) SlakSurface *surface;
/* Where activation sends `action`, through `-[NSApplication
 * sendAction:to:from:]` with the part as sender, as a native control's goes.
 * A nil target climbs the responder chain. No action, nothing is sent. */
@property(nonatomic, weak, nullable) id target;
@property(nonatomic, nullable) SEL action;
/* A list's action for the second press of a double click, in place of
 * `action`, as a table's. */
@property(nonatomic, nullable) SEL doubleAction;
/* A list whose view's space below its rows is its own, as a table's area
 * fills its clip view below its last row: a click there takes the keyboard
 * to the list and sends its action with no clicked row (R34). */
@property(nonatomic) BOOL ownsSpaceBelow;
/* The row a click on a list landed on, while its action is being sent; -1
 * at any other time. */
@property(nonatomic, readonly) int clickedRow;
/* A list's delegate. Not retained. */
@property(nonatomic, weak, nullable) id<SlakListDelegate> delegate;
@property(nonatomic, readonly) SlakPartKind kind;
@property(nonatomic, readonly) slim_id partId;
/* Where the part was asked to draw and the box it drew, in the view's
 * points. A list's box holds every row. */
@property(nonatomic, readonly) slim_point origin;
@property(nonatomic, readonly) slim_rect box;
/* Segments or rows; 1 for any other part. */
@property(nonatomic, readonly) int count;
@property(nonatomic) BOOL enabled;
@property(nonatomic) NSInteger tag;
/* A toggle's state. */
@property(nonatomic) BOOL on;
/* A segmented control's or a list's selection, -1 for none. */
@property(nonatomic) int selected;
/* Whether a key's activation shows the pressed look, as a push button's
 * and a segmented control's `performClick:` do and a switch's does not
 * (R19, R32). YES for momentary, toggle and segmented parts as added. */
@property(nonatomic) BOOL showsKeyPress;
/* A switch's track width, measured from the part's left edge, and 0 for any
 * other part. A switch's knob follows a press across its track, so a press
 * released off it leaves the value on the side of the track's middle the
 * pointer is (R33); a toggle push button released off it changes nothing.
 * 0 as added. */
@property(nonatomic) float slideWidth;
@end

@interface SlakSurface : NSObject <SlakViewInput>

/* The surface of `view`, which it becomes the input of; its marks' items
 * are `focus-ring` and `focus-caret` under `root`. */
- (instancetype)initWithView:(SlakView *)view root:(slim_id)root NS_DESIGNATED_INITIALIZER;
- (instancetype)init NS_UNAVAILABLE;

@property(nonatomic, readonly) SlakView *view;

/* Room around a control's box in its item, for what it casts past it. A
 * list's rows take none, so they tile. */
@property(nonatomic) float margin;
/* The colour of the keyboard's marks, the ring and the caret. */
@property(nonatomic) slim_color markColor;

/* A part of `kind` drawn at `origin`, measured by drawing it once. Not a
 * list. */
- (SlakPart *)addPart:(SlakPartKind)kind
                   id:(slim_id)partId
                   at:(slim_point)origin
                 draw:(SlakPartDraw)draw;
/* A segmented control of `count` segments, which share its box evenly. */
- (SlakPart *)addSegments:(int)count id:(slim_id)partId at:(slim_point)origin draw:(SlakPartDraw)draw;
/* A list of `count` rows `width` wide, each as tall as the first row
 * measured, stacked from `origin`. Row `i` is the item
 * `slim_id_index(partId, i)`. */
- (SlakPart *)addList:(int)count
                   id:(slim_id)partId
                   at:(slim_point)origin
                width:(float)width
                 draw:(SlakPartDraw)draw;

@property(nonatomic, readonly) NSArray<SlakPart *> *parts;

/* Measures `part` again, as after its label changed, and moves its item to
 * the new box. */
- (void)remeasure:(SlakPart *)part;

/*
 * Lays the parts out for the view's size, with `movePart:to:`. Run in the
 * view's `layout`, which AppKit calls after each change of size, live
 * resize included, and after the surface asks for it with `needsLayout`
 * when its parts change. Nil, the parts stay where they were added.
 */
@property(nonatomic, copy, nullable) void (^layout)(SlakSurface *surface, CGSize size);
/* Moves `part` so it is drawn at `origin`. Its item's layer moves, and it is
 * not drawn again: a part whose size did not change draws the same list. */
- (void)movePart:(SlakPart *)part to:(slim_point)origin;

/* Redraws the items whose look changed since they were last drawn, and
 * places or hides the keyboard's marks. */
- (void)refresh;

/* A part's frame for row `row` of a list, or the part's whole box. */
- (slim_rect)boxOf:(SlakPart *)part row:(int)row;
/* A segment's box: the segments share their control's box evenly. */
- (slim_rect)boxOf:(SlakPart *)part segment:(int)segment;

/* The part holding the keyboard inside the view, or nil, and whether the
 * keyboard put it there, which is when its mark shows. */
@property(nonatomic, readonly, nullable) SlakPart *keyPart;
@property(nonatomic, readonly) BOOL byKeyboard;
/* The keyboard's mark among a segmented control's segments. */
@property(nonatomic, readonly) int mark;
/* What the view's lit record makes of the surface (`slak_lit_from`): the
 * keyboard's marks show only while it is lit for the keyboard, and hover
 * only while it is lit for the pointer. The cursor, the stop and the mark
 * are kept through an unlit spell, so the marks come back where they were. */
@property(nonatomic, readonly) slak_lit lit;
/* Called after `lit` changes, for an owner that shows it. */
@property(nonatomic, copy, nullable) void (^litChanged)(SlakSurface *surface);
/* macOS's Reduce motion setting, as the view last reported it. Whatever the
 * surface comes to move of its own (a reorder's slide, a menu's arrival)
 * moves at once while it is on, as the deck follows
 * `prefers-reduced-motion`. */
@property(nonatomic, readonly) BOOL reduceMotion;
/* The part under the pointer and the part a press began on, or nil. No
 * part is under the pointer while the surface is not lit for it, save the
 * pressed part during a press that began while it was. */
@property(nonatomic, readonly, nullable) SlakPart *hoveredPart;
@property(nonatomic, readonly, nullable) SlakPart *pressedPart;
/* The click count AppKit gave the press now down, or the last one. */
@property(nonatomic, readonly) int clickCount;
/* The time type-select reads, in seconds of system uptime; a test sets it
 * in place of the clock. */
@property(nonatomic, nullable) NSNumber *uptimeOverride;

/* The items of the keyboard's marks, which stand over the parts. */
@property(nonatomic, readonly) slim_id ringId;
@property(nonatomic, readonly) slim_id caretId;

@end

NS_ASSUME_NONNULL_END
