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
 * table's is. A popup button opens the menu its owner gives it, below itself.
 * A shown part (a badge, a note) is drawn and takes nothing. A
 * field holds a line of text, which slak draws until the field is edited; the
 * field editor of the view's `SlakContainer` then draws it, and slak only the
 * box and, while it is empty, the placeholder.
 *
 * A field is edited as a native one is (R38 to R41). A click on it puts the
 * caret where it lands, and Tab arrives with everything selected. Return ends
 * the edit and begins it again, all selected; Tab and Shift-Tab end it and go
 * on to the next stop or the last. A click on a list or another field ends it,
 * and one on a control or on nothing leaves it as it was. The surface counts
 * as holding the keyboard while a field of its own is edited. A right-click or
 * a Control-click on a field opens slak's menu of Undo, Redo, Cut, Copy, Paste
 * and Select All, beginning the edit first, with everything selected, when the
 * field is at rest (R41-menu).
 *
 * What an edit means is its owner's: a field tells its `fieldDelegate` what
 * `NSControl` tells its own, in the same order, and offers it each command
 * before the editor takes it. A field can stand in a row of a list, as a
 * rename does: it is drawn with the row, and scrolls, moves and goes with it.
 *
 * Every part but a shown one, and one that `refusesFirstResponder`, is a stop
 * of the key-view walk inside the view, in the order the parts were added; a
 * list is one stop. Tab reaches a list
 * and a field always and a control only while macOS's Keyboard navigation is on, and
 * never a disabled part or a read-only field, whose text a press still
 * selects (R38-locked). A disabled part takes no hover, no press and no
 * key, and is drawn with `enabled` false in its look.
 *
 * The owner draws, all but a field, whose look the editor has to match and
 * which the surface therefore draws itself from a `slim_text_field`: each
 * other part carries a block that fills a display list from
 * the part's look, the state the surface worked out for it. The surface
 * calls it to measure the part when it is added and to draw it after.
 * After the owner changes a part itself, it calls `refresh`, which redraws
 * the items whose look changed and no others.
 */
#import <AppKit/AppKit.h>

#import "SlakMenu.h"
#import "SlakTooltip.h"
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
/* A row's layer made as the row comes into view, and dropped as it leaves
 * it or is removed, as the table tells `tableView:didAddRowView:forRow:` and
 * `tableView:didRemoveRowView:forRow:`: a list holds a layer only for the
 * rows in view, and those within the view's `residentMargin` of it (R36).
 * A removed row is told at -1, as the table tells a removed row's view;
 * every other at the row it stands at. */
- (void)slakList:(SlakPart *)list didAddRow:(int)row;
- (void)slakList:(SlakPart *)list didRemoveRow:(int)row;
/* A row's own height, as `tableView:heightOfRow:`, -1 for the list's
 * `rowHeight`. A list whose delegate answers it asks it, as the table was
 * read to ask (R36): every row's at a load and at a full reload, the new
 * rows' at a note that the number changed, the named rows' at a note that
 * their heights changed, an inserted row's at its place, a moved row's at
 * its new index, and none at a reload of rows, a remove or a scroll. */
- (float)slakList:(SlakPart *)list heightOfRow:(int)row;
@end

/* Where a list's rows come from, as a table's data source: the list asks
 * its count when the data source is set, at a full reload and at a note
 * that the number changed, once each, and at no other time (R35). An insert
 * and a remove raise and lower the count themselves. The data source keeps
 * the rows; the list keeps only how many it shows. */
@protocol SlakListDataSource <NSObject>
- (int)numberOfRowsInSlakList:(SlakPart *)list;
@end

/* A field's delegate, asked and told what `NSControl` asks and tells its own,
 * in the order the native field was read to (R38 to R41). Arriving in a field
 * says nothing. The first change asks should-begin, NO refusing the change,
 * and tells did-begin; each change tells did-change, and an undo tells
 * nothing. An end asks should-end only when the text was changed, and NO
 * leaves the edit as it was. Did-end is told at every end, whether or not
 * did-begin was, with the field's text the editor's last; then the field
 * sends its action; and then the keyboard moves, on for the Tabs and back
 * into the field for Return, unless the owner gave it elsewhere. An edit that
 * is dropped, by `abortEditing` or by disabling its field, tells nothing. */
@protocol SlakFieldDelegate <NSObject>
@optional
- (BOOL)slakField:(SlakPart *)field textShouldBeginEditing:(NSText *)editor;
- (void)slakFieldDidBeginEditing:(SlakPart *)field;
- (void)slakFieldDidChange:(SlakPart *)field;
- (BOOL)slakField:(SlakPart *)field textShouldEndEditing:(NSText *)editor;
- (void)slakField:(SlakPart *)field didEndEditing:(NSTextMovement)movement;
/* A command a key became, as `control:textView:doCommandBySelector:`: YES
 * when the delegate took it and the editor is to do nothing. */
- (BOOL)slakField:(SlakPart *)field textView:(NSTextView *)editor doCommandBySelector:(SEL)command;
@end

typedef NS_ENUM(NSInteger, SlakPartKind) {
    SlakPartMomentary,
    SlakPartToggle,
    SlakPartSelectOne,
    SlakPartList,
    SlakPartShown,
    SlakPartField,
    SlakPartPopup,
};

/* What a part shows at a moment, worked out by the surface. */
typedef struct {
    /* Rest, hover or active, from the pointer and the keys. A disabled part
     * is at rest, and a popup button is active while its menu is open. */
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
    /* A field being edited: the editor draws its text. */
    bool edited;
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
/* A popup button's menu, asked for each time it opens: at a press, and by
 * Space or Down while the button holds the keyboard, as a native pull-down's
 * (R42, R43). It stands below the button, or above when there is no room,
 * with nothing highlighted. A pick sends the menu's own action; the button
 * sends none. nil, and nothing opens. */
@property(nonatomic, copy, nullable) SlakMenu *_Nullable (^popupMenu)(SlakPart *part);
/*
 * The part's tooltip, nil for none. A disabled part's shows, and so does a
 * shown part's. Another given while it stands is measured and drawn in its
 * place, and nil takes it away.
 *
 * With `tooltipAt`, each row of a list or segment of a segmented control has
 * its own in place of the part's: asked for as it is about to open, so a list
 * prepares none, and nil shows none.
 */
@property(nonatomic, nullable) SlakTooltip *tooltip;
@property(nonatomic, copy, nullable) SlakTooltip *_Nullable (^tooltipAt)(SlakPart *part, int index);
/* For a list whose rows are each so many cells across, all as wide: over 1,
 * each cell has a tooltip of its own, and `tooltipAt` is asked by the cell's
 * number, counted along the rows. The keyboard is on a row and on no cell, so
 * its focus opens none. */
@property(nonatomic) int tooltipColumns;
/* Shows the part's tooltips only when text the part drew is cut off by its
 * box (`slim_dl_text_clipped`): the row's or the segment's own, with
 * `tooltipAt`. Decided from what it draws as one is about to open. Not read
 * for a list's `tooltip`, which is for no row. */
@property(nonatomic) BOOL tooltipOnlyWhenCutOff;
/* A report that stands against the part from when it is set until it is nil,
 * such as "Stopping…" while an act is under way (`SlakTooltips`' `pin:on:`).
 * Another given in its place is drawn there. While it stands the part's own
 * `tooltip` does not. It is nil again once the part's window has closed, its
 * view has left the window, or a row field's row has gone. */
@property(nonatomic, nullable) SlakTooltip *pinnedTooltip;
/* When the part's tooltips open, where they stand and how they come and go:
 * the surface's own, until set. Read as the pointer or the focus comes to the
 * part. */
@property(nonatomic) slak_tooltip_choices tooltipChoices;
/* Goes back to the surface's. */
- (void)takeSurfaceTooltipChoices;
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
/* A list's data source. Not retained. Setting it loads the list: its count
 * is asked, and its rows are made anew, as a table loads when its data
 * source is set. */
@property(nonatomic, weak, nullable) id<SlakListDataSource> dataSource;
/* A list's full reload, as a table's `reloadData`: the count is asked once,
 * and every row is made anew, none of the old ones' layers kept (R35). The
 * selection stays where it was while that row is still in the list. */
- (void)reloadData;
/* A note that the number of rows changed, as a table's
 * `noteNumberOfRowsChanged`: the count is asked once, rows are added or
 * dropped at the end, and every row that stays keeps its layer (R35). */
- (void)noteNumberOfRowsChanged;
/*
 * A list's changes, as a table's verbs (R35). Each changes the list's rows
 * and never the host's model, and asks the data source nothing; each is
 * taken against the rows as they stand when it is called, inside a pair as
 * outside one, as the table takes them. A row that stays keeps its layer.
 *
 * The selection follows its row through each with no question and no
 * notice. A removed selected row leaves nothing selected and is told
 * did-change, with no should-change and no is-changing: at once, or after
 * the outermost `endUpdates` while a pair is open. There is no cursor apart
 * from the selection. A held type-select search survives a change, and
 * after its selected row is removed it searches on from that row's place. A
 * press in flight on the list sees its selection moved with its row and is
 * told is-changing at its loop's next tick; at the release it acts on the
 * row under the pointer, as it always does.
 */
/* New rows at `indexes`, each its place once all are in, arriving by
 * `animation` while the rows below make room (`SlakRowAnimation`); without
 * one, under none, at once. */
- (void)insertRowsAtIndexes:(NSIndexSet *)indexes;
- (void)insertRowsAtIndexes:(NSIndexSet *)indexes withAnimation:(SlakRowAnimation)animation;
/* The rows at `indexes` as they stand now go, leaving by `animation` while
 * the rows below close up; without one, under none, at once. A row leaving
 * by an animation is drawn as it was, a selected row still selected, while
 * the selection already reads none, and the delegate is told it was
 * removed as it ends (R37). */
- (void)removeRowsAtIndexes:(NSIndexSet *)indexes;
- (void)removeRowsAtIndexes:(NSIndexSet *)indexes withAnimation:(SlakRowAnimation)animation;
/* The row at `from` goes to `to`, keeping its layer, which moves there
 * with the rows it passes over the table's 0.4 s (R37). */
- (void)moveRowAtIndex:(int)from toIndex:(int)to;
/* The rows at `indexes` are drawn again, each keeping its layer. */
- (void)reloadRowsAtIndexes:(NSIndexSet *)indexes;
/* A pair, which nests: what it holds is told as one change. */
- (void)beginUpdates;
- (void)endUpdates;
/* The height of every row the delegate gives none, as a table's
 * `rowHeight`: the first row as measured until it is set, and 0 before a
 * row has been. Setting it re-tiles the rows. */
@property(nonatomic) float rowHeight;
/* The named rows' heights are asked again and the rows re-tiled, as a
 * table's `noteHeightOfRowsWithIndexesChanged:`. */
- (void)noteHeightOfRowsWithIndexesChanged:(NSIndexSet *)indexes;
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
/* A control that takes the pointer and never the keyboard, as an `NSControl`
 * that refuses first responder: Tab passes it by. NO as added. */
@property(nonatomic) BOOL refusesFirstResponder;
/* A switch's track width, measured from the part's left edge, and 0 for any
 * other part. A switch's knob follows a press across its track, so a press
 * released off it leaves the value on the side of the track's middle the
 * pointer is (R33); a toggle push button released off it changes nothing.
 * 0 as added. */
@property(nonatomic) float slideWidth;
/* A field's text, empty as added. While the field is edited it is the
 * editor's text as it stands, less what an input method is composing, and
 * setting it changes that. Line breaks and tabs pasted into it are kept, and
 * the field shows the first line (R41-paste). Disabling the field while it is
 * edited drops what was typed since the edit began or the text was last set
 * (R40-disable). */
@property(nonatomic, copy) NSString *stringValue;
/* What an empty field shows, nil for nothing. */
@property(nonatomic, copy, nullable) NSString *placeholder;
/* A field's look: its size, validation, borders, weight and line. Its value,
 * placeholder, pointer, focused, edited and disabled are the surface's to
 * say, and are not read here. */
@property(nonatomic) slim_text_field fieldLook;
@property(nonatomic) float fieldWidth;
/* A field's delegate. Not retained. */
@property(nonatomic, weak, nullable) id<SlakFieldDelegate> fieldDelegate;
/* The system's text features in a field, each off as added, whatever the
 * system's own setting is, and most named as `NSTextView` names them. They
 * are the editor's from the next edit begun, and reach no other field. The
 * accent popup is what a held letter opens; without it the letter repeats. */
@property(nonatomic) BOOL continuousSpellCheckingEnabled;
@property(nonatomic) BOOL grammarCheckingEnabled;
@property(nonatomic) BOOL automaticSpellingCorrectionEnabled;
@property(nonatomic) BOOL automaticQuoteSubstitutionEnabled;
@property(nonatomic) BOOL automaticDashSubstitutionEnabled;
@property(nonatomic) BOOL automaticTextReplacementEnabled;
@property(nonatomic) BOOL automaticLinkDetectionEnabled;
@property(nonatomic) BOOL automaticDataDetectionEnabled;
@property(nonatomic) BOOL smartInsertDeleteEnabled;
@property(nonatomic) BOOL automaticTextCompletionEnabled;
@property(nonatomic) BOOL inlinePredictionEnabled;
@property(nonatomic) BOOL mathExpressionCompletionEnabled;
@property(nonatomic) BOOL writingToolsEnabled;
@property(nonatomic) BOOL accentPopupEnabled;
/* Edits a field with everything selected, as a native field's. A field being
 * edited ends that edit first, its action and all, and begins another
 * (R38-tab). */
- (void)selectText:(nullable id)sender;
/* Drops a field's edit and what was typed since it began or its owner last
 * set its text, telling nobody, and leaves the keyboard with the window, as
 * `NSControl`'s does. NO when the field is not being edited. */
- (BOOL)abortEditing;
/* The list a field stands in a row of, nil for any other part, and that row,
 * -1 for none, as added. The row is the owner's to set and follows its row
 * through the list's changes. In no row the field is not drawn, takes nothing
 * and is no stop, and the keyboard, if it was the field's, is the list's. An
 * edit goes where the row goes, in view or out of it, and ends with its text
 * kept when the row is removed, the list is reloaded or the owner takes the
 * field out (R40-remove). */
@property(nonatomic, readonly, weak, nullable) SlakPart *list;
@property(nonatomic) int row;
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
/* A list `width` wide whose rows are stacked from `origin`, each as tall as
 * its delegate says or, given none, as the list's `rowHeight`, the first row
 * measured unless set. It has no rows until its data source is set and
 * answers its count. Each row's item is `slim_id_index(partId, key)` under
 * a key slak keeps for the row as its index changes; a list loaded once and
 * never changed keys each row by its index. */
- (SlakPart *)addListWithId:(slim_id)partId
                         at:(slim_point)origin
                      width:(float)width
                       draw:(SlakPartDraw)draw;

/* A text field `width` wide. `ui` is kept and not copied, and has to outlive
 * the surface; after giving it another theme, update the view. */
- (SlakPart *)addFieldWithId:(slim_id)partId
                          at:(slim_point)origin
                       width:(float)width
                          ui:(slim_ui *)ui
                        look:(slim_text_field)look;
/* A field that stands in one row of `list` at a time, `offset` from the row's
 * corner, over what the list's own block draws there. It is in no row until
 * its `row` is set. `movePart:to:` gives it another offset. */
- (SlakPart *)addRowFieldWithId:(slim_id)partId
                           list:(SlakPart *)list
                         offset:(slim_point)offset
                          width:(float)width
                             ui:(slim_ui *)ui
                           look:(slim_text_field)look;

/* Puts the container's editor over `field`, holding its text all selected,
 * and gives it the keyboard. NO when the view is in no `SlakContainer` or window, when the
 * field is disabled, or when the keyboard could not be had. A read-only
 * field's text can be selected and copied there and not changed. */
- (BOOL)beginEditing:(SlakPart *)field;
/* Ends the edit under way, whose text is then the field's. YES when there is
 * none. */
- (BOOL)endEditing;
/* The field being edited, or nil. */
@property(nonatomic, readonly, nullable) SlakPart *editedField;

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
/* Moves `part` so it is drawn at `origin`. Its item's layer moves, and by
 * whole points it is not drawn again: a part whose size did not change draws
 * the same list. A fraction of a point is drawn into its bitmap. */
- (void)movePart:(SlakPart *)part to:(slim_point)origin;

/*
 * The surface's context menus: asked for one at a right press, a
 * Control-click and the keyboard's own key for a menu, with the part it is on,
 * nil for none, and the row of a list, -1 for none. A shown or a disabled part
 * is no part. nil, and the event goes on as if there were no menus.
 *
 * From the keyboard it is asked for the part holding the keyboard and, in a
 * list, the selected row, and the menu opens under that. Opening a menu
 * changes neither the selection nor what holds the keyboard, and the surface
 * stays lit. A text field's menu is not asked for here.
 */
@property(nonatomic, copy, nullable) SlakMenu *_Nullable (^menuFor)
    (SlakSurface *surface, SlakPart *_Nullable part, int row);

/* When the surface's tooltips open, where they stand and how they come and
 * go. A native tooltip's, until set (`slak_tooltip_native`). */
@property(nonatomic) slak_tooltip_choices tooltipChoices;
/* What a tooltip that stands holds has changed: it is asked for again, and
 * drawn again in place, and pinned ones are drawn again as they are. */
- (void)updateTooltip;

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
/* How many looks the surface has worked out, for a part or a row: a count
 * a test reads to know that an event touched only the parts and the rows
 * near what is seen, however long a list is. */
@property(nonatomic, readonly) NSUInteger lookCount;

@end

NS_ASSUME_NONNULL_END
