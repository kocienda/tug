/*
 * SlakSurface.m — see SlakSurface.h.
 *
 * The surface keeps its parts as elements: one for each part, and one for
 * each row of a list, since a row is a target of its own and an item of its
 * own. The pointer's state is kept by element, so the rules of `slak_input`
 * read it as they read any list of targets; the keyboard's is kept by part,
 * since a list is one stop.
 */
#import "SlakSurface.h"
#import "SlakContainer.h"
#import "SlakSurfaceRows.h"
#import "slak_trace.h"

#include <stdlib.h>
#include <string.h>

#include "slak_input.h"

/* An element: a part, or one row of a list. */
typedef struct {
    int part;
    int row;
} SlakElement;

@interface SlakPart () <SlakEditHost> {
  @package
    /* A list's row keys (`SlakSurfaceRows.h`); empty for any other part. */
    slak_row_keys _rowKeys;
    /* A list's row heights, row for row with its keys
     * (`slak_row_heights`): each row's delegate answer, -1 for the list's
     * `rowHeight`, which is the record's fallback. */
    slak_row_heights _rowHeights;
}
/* How deep the list's open pairs are, and whether a removed selected row
 * owes its did-change to the outermost close. */
@property(nonatomic) int updateDepth;
@property(nonatomic) BOOL owesDidChange;
/* Inside an open pair, the rows' placement the verbs owe to the outermost
 * close, as the table lays its rows out once at `endUpdates` (R35-pairs):
 * the row a press was carried to, and the motion gathered from every verb,
 * nil when none animated. */
@property(nonatomic) BOOL owesPlace;
@property(nonatomic) int owedPressRow;
/* The part and row a press was down on as the pair's first verb found it,
 * read before the count moved under the parts' numbering. */
@property(nonatomic) SlakElement owedHeld;
@property(nonatomic, nullable) SlakRowMotion *owedMotion;
@property(nonatomic, nullable) NSMutableDictionary<NSNumber *, NSValue *> *owedFrom;
/* Where a held search goes on from: the index of its last match, which no
 * change of rows moves, as the table keeps it (R35-search), so after its
 * row was removed it goes on from that row's place, and after a row was
 * inserted above it from the index it stood at; -1 for none. */
@property(nonatomic) int searchAnchor;
@property(nonatomic) SlakPartKind kind;
@property(nonatomic) slim_id partId;
@property(nonatomic) slim_point origin;
@property(nonatomic) slim_rect box;
@property(nonatomic) int count;
@property(nonatomic, copy) SlakPartDraw draw;
/* The part's first element. */
@property(nonatomic) int element;
@property(nonatomic, weak) SlakSurface *surface;
@property(nonatomic) int clickedRow;
/* A segmented control's keyboard mark, which is the control's own as the
 * native cell's `_keySegment` is: the first segment until an arrow or a
 * selection moves it, and left where it is as the keyboard comes and goes
 * (R28). A move is written down for a reading, as the reference writes the
 * native cell's. */
@property(nonatomic) int keyMark;
/* A list's type-select, as the table's (`slak_type_select_*`): the search
 * string held, nil for none; the row the search ends at, fixed when it
 * began; whether it has found nothing, so keys extending it search nothing;
 * and when its last key came. */
@property(nonatomic, copy, nullable) NSString *searchString;
@property(nonatomic) int searchStop;
@property(nonatomic) BOOL searchFailed;
@property(nonatomic) double searchLast;
/* What a field is drawn with; NULL for any other part. */
@property(nonatomic) slim_ui *ui;
/* A field's text as the edit under way began, or as its owner last set it,
 * which is what it goes back to if the edit is dropped. */
@property(nonatomic, copy) NSString *keptValue;
/* Whether the editor shows text an input method is composing, which is not
 * yet the field's and hides its placeholder all the same (R41-compose). */
@property(nonatomic) BOOL composing;
/* The list a row field stands in, and its place from a row's corner. */
@property(nonatomic, weak, nullable) SlakPart *list;
@property(nonatomic) slim_point rowOffset;
/* The field's row taken as it is given, with nothing moved or drawn. */
- (void)takeRow:(int)row;
/* Whether `tooltipChoices` are the part's own. */
@property(nonatomic) BOOL ownTooltipChoices;
/* The field as it is drawn with `look`. Its strings live as long as the
 * current autorelease pool. */
- (slim_text_field)fieldAs:(SlakLook)look;
@end

@interface SlakSurface () <SlakTooltipOwner>
- (void)fieldChanged:(SlakPart *)field;
/* `part` was given a tooltip or lost it, or another one. */
- (void)tooltipChangedOf:(SlakPart *)part;
- (void)pinnedChangedOf:(SlakPart *)part;
- (void)partMoved;
- (void)field:(SlakPart *)field endedWith:(NSString *)text movement:(NSTextMovement)movement;
- (void)fieldDisabled:(SlakPart *)field;
- (BOOL)dropEditOf:(SlakPart *)field;
- (void)field:(SlakPart *)field toRow:(int)row;
- (void)textBoxesChanged;
@end

/* The first line of `text`, which is all a field of one line shows. */
static NSString *first_line(NSString *text) {
    NSRange end = [text rangeOfCharacterFromSet:NSCharacterSet.newlineCharacterSet];
    return end.location == NSNotFound ? text : [text substringToIndex:end.location];
}

NSNotificationName const SlakListSelectionIsChangingNotification = @"SlakListSelectionIsChangingNotification";
NSNotificationName const SlakListSelectionDidChangeNotification = @"SlakListSelectionDidChangeNotification";
NSString *const SlakListKey = @"SlakList";

@implementation SlakPart

- (instancetype)initPart {
    if ((self = [super init])) {
        _enabled = YES;
        _selected = -1;
        _count = 1;
        _clickedRow = -1;
        _searchAnchor = -1;
        _owedPressRow = -1;
        _row = -1;
        _stringValue = @"";
    }
    return self;
}

#pragma mark - Its tooltip

@synthesize tooltipChoices = _tooltipChoices;

- (void)setTooltip:(SlakTooltip *)tooltip {
    _tooltip = tooltip;
    [self.surface tooltipChangedOf:self];
}

- (void)setTooltipAt:(SlakTooltip * (^)(SlakPart *, int))tooltipAt {
    _tooltipAt = [tooltipAt copy];
    [self.surface tooltipChangedOf:self];
}

- (void)setPinnedTooltip:(SlakTooltip *)pinnedTooltip {
    if (pinnedTooltip.empty) {
        pinnedTooltip = nil;
    }
    if (!pinnedTooltip && !_pinnedTooltip) {
        return;
    }
    _pinnedTooltip = pinnedTooltip;
    [self.surface pinnedChangedOf:self];
}

- (void)setBox:(slim_rect)box {
    _box = box;
    if (_pinnedTooltip) {
        [self.surface partMoved];
    }
}

- (slak_tooltip_choices)tooltipChoices {
    return _ownTooltipChoices || !self.surface ? _tooltipChoices : self.surface.tooltipChoices;
}

- (void)setTooltipChoices:(slak_tooltip_choices)tooltipChoices {
    _tooltipChoices = tooltipChoices;
    _ownTooltipChoices = YES;
}

- (void)takeSurfaceTooltipChoices {
    _ownTooltipChoices = NO;
}

#pragma mark - A field

- (slim_text_field)fieldAs:(SlakLook)look {
    slim_text_field f = _fieldLook;
    f.value = first_line(_stringValue).UTF8String;
    f.placeholder = _stringValue.length > 0 || _composing ? NULL : _placeholder.UTF8String;
    f.pointer = look.pointer;
    f.disabled = !look.enabled;
    f.focused = f.edited = look.edited;
    return f;
}

- (void)setStringValue:(NSString *)stringValue {
    _stringValue = [stringValue copy] ?: @"";
    _keptValue = _stringValue;
    _composing = NO;
    SlakSurface *surface = self.surface;
    if (surface.editedField == self) {
        [(SlakContainer *)surface.view.superview replaceEditedText:_stringValue];
    }
    [surface fieldChanged:self];
}

- (void)setEnabled:(BOOL)enabled {
    if (enabled == _enabled) {
        return;
    }
    _enabled = enabled;
    if (_kind == SlakPartField) {
        if (!enabled) {
            [self.surface fieldDisabled:self];
        }
        [self.surface textBoxesChanged];
    }
}

- (void)setPlaceholder:(NSString *)placeholder {
    _placeholder = [placeholder copy];
    [self.surface fieldChanged:self];
}

- (void)setFieldLook:(slim_text_field)fieldLook {
    /* The surface says these, and two hold strings that are not kept. */
    fieldLook.value = fieldLook.placeholder = NULL;
    _fieldLook = fieldLook;
    if (_kind == SlakPartField) {
        [self.surface remeasure:self];
    }
}

- (void)setFieldWidth:(float)fieldWidth {
    if (fieldWidth != _fieldWidth) {
        _fieldWidth = fieldWidth;
        if (_kind == SlakPartField) {
            [self.surface remeasure:self];
        }
    }
}

- (BOOL)editIsReadOnlyInSlakContainer:(SlakContainer *)container {
    (void)container;
    return _fieldLook.read_only;
}

- (slim_ui *)editMenuUiInSlakContainer:(SlakContainer *)container {
    (void)container;
    return _ui;
}

- (slim_text_field_line)editLineInSlakContainer:(SlakContainer *)container {
    (void)container;
    SlakLook look = {.enabled = _enabled, .edited = true};
    slim_text_field f = [self fieldAs:look];
    return slim_text_field_line_at(_ui, _origin, _fieldWidth, &f);
}

- (SlakTextFeatures)editFeaturesInSlakContainer:(SlakContainer *)container {
    (void)container;
    SlakTextFeatures features = 0;
    features |= _continuousSpellCheckingEnabled ? SlakTextContinuousSpellChecking : 0;
    features |= _grammarCheckingEnabled ? SlakTextGrammarChecking : 0;
    features |= _automaticSpellingCorrectionEnabled ? SlakTextSpellingCorrection : 0;
    features |= _automaticQuoteSubstitutionEnabled ? SlakTextQuoteSubstitution : 0;
    features |= _automaticDashSubstitutionEnabled ? SlakTextDashSubstitution : 0;
    features |= _automaticTextReplacementEnabled ? SlakTextReplacement : 0;
    features |= _automaticLinkDetectionEnabled ? SlakTextLinkDetection : 0;
    features |= _automaticDataDetectionEnabled ? SlakTextDataDetection : 0;
    features |= _smartInsertDeleteEnabled ? SlakTextSmartInsertDelete : 0;
    features |= _automaticTextCompletionEnabled ? SlakTextCompletion : 0;
    features |= _inlinePredictionEnabled ? SlakTextInlinePrediction : 0;
    features |= _mathExpressionCompletionEnabled ? SlakTextMathCompletion : 0;
    features |= _writingToolsEnabled ? SlakTextWritingTools : 0;
    features |= _accentPopupEnabled ? SlakTextAccentPopup : 0;
    return features;
}

- (CGRect)editBoxInSlakContainer:(SlakContainer *)container {
    if (_list && _row < 0) {
        return CGRectZero;
    }
    slim_rect clip = [self editLineInSlakContainer:container].clip;
    return CGRectMake(clip.x, clip.y, clip.w, clip.h);
}

- (void)slakContainer:(SlakContainer *)container didChangeText:(NSString *)text undone:(BOOL)undone {
    (void)container;
    _stringValue = [text copy];
    _composing = NO;
    [self.surface fieldChanged:self];
    id<SlakFieldDelegate> delegate = _fieldDelegate;
    if (!undone && [delegate respondsToSelector:@selector(slakFieldDidChange:)]) {
        [delegate slakFieldDidChange:self];
    }
}

- (void)slakContainer:(SlakContainer *)container composedLeavingText:(BOOL)holdsText {
    (void)container;
    if (holdsText != _composing) {
        _composing = holdsText;
        [self.surface fieldChanged:self];
    }
}

- (void)slakContainer:(SlakContainer *)container
        didEndEditing:(NSString *)text
             movement:(NSTextMovement)movement {
    (void)container;
    [self.surface field:self endedWith:text movement:movement];
}

- (BOOL)slakContainerShouldBeginEditing:(SlakContainer *)container {
    id<SlakFieldDelegate> delegate = _fieldDelegate;
    return ![delegate respondsToSelector:@selector(slakField:textShouldBeginEditing:)] ||
           [delegate slakField:self textShouldBeginEditing:container.editor];
}

- (void)slakContainerDidBeginEditing:(SlakContainer *)container {
    (void)container;
    id<SlakFieldDelegate> delegate = _fieldDelegate;
    if ([delegate respondsToSelector:@selector(slakFieldDidBeginEditing:)]) {
        [delegate slakFieldDidBeginEditing:self];
    }
}

- (BOOL)slakContainerShouldEndEditing:(SlakContainer *)container {
    id<SlakFieldDelegate> delegate = _fieldDelegate;
    return ![delegate respondsToSelector:@selector(slakField:textShouldEndEditing:)] ||
           [delegate slakField:self textShouldEndEditing:container.editor];
}

- (BOOL)slakContainer:(SlakContainer *)container doCommandBySelector:(SEL)command {
    id<SlakFieldDelegate> delegate = _fieldDelegate;
    return [delegate respondsToSelector:@selector(slakField:textView:doCommandBySelector:)] &&
           [delegate slakField:self textView:container.editor doCommandBySelector:command];
}

- (void)selectText:(id)sender {
    (void)sender;
    SlakSurface *surface = self.surface;
    if (surface.editedField != self || [surface endEditing]) {
        [surface beginEditing:self];
    }
}

- (BOOL)abortEditing {
    return [self.surface dropEditOf:self];
}

- (void)takeRow:(int)row {
    _row = row;
}

- (void)setRow:(int)row {
    if (_list && row != _row) {
        [self.surface field:self toRow:row];
    }
}

#pragma mark - A list

- (void)dealloc {
    slak_row_keys_free(&_rowKeys);
    slak_row_heights_free(&_rowHeights);
}

- (void)setRowHeight:(float)rowHeight {
    [self takeRowHeight:rowHeight];
    if (_kind == SlakPartList && _count > 0) {
        [self.surface rowsChangedIn:self];
    }
}

- (void)takeRowHeight:(float)rowHeight {
    _rowHeight = rowHeight;
    slak_row_heights_set_fallback(&_rowHeights, rowHeight);
}

- (void)noteHeightOfRowsWithIndexesChanged:(NSIndexSet *)indexes {
    if (_kind == SlakPartList) {
        [self.surface noteHeightsOfRows:indexes inList:self];
    }
}

- (void)setDataSource:(id<SlakListDataSource>)dataSource {
    _dataSource = dataSource;
    if (_kind == SlakPartList) {
        [self.surface reloadList:self];
    }
}

- (void)reloadData {
    if (_kind == SlakPartList) {
        [self.surface reloadList:self];
    }
}

- (void)noteNumberOfRowsChanged {
    if (_kind == SlakPartList) {
        [self.surface noteCountOfList:self];
    }
}

- (void)insertRowsAtIndexes:(NSIndexSet *)indexes {
    [self insertRowsAtIndexes:indexes withAnimation:SlakRowAnimationNone];
}

- (void)insertRowsAtIndexes:(NSIndexSet *)indexes withAnimation:(SlakRowAnimation)animation {
    if (_kind == SlakPartList) {
        [self.surface changeList:self by:SLAK_ROW_INSERT rows:indexes to:0 animation:animation];
    }
}

- (void)removeRowsAtIndexes:(NSIndexSet *)indexes {
    [self removeRowsAtIndexes:indexes withAnimation:SlakRowAnimationNone];
}

- (void)removeRowsAtIndexes:(NSIndexSet *)indexes withAnimation:(SlakRowAnimation)animation {
    if (_kind == SlakPartList) {
        [self.surface changeList:self by:SLAK_ROW_REMOVE rows:indexes to:0 animation:animation];
    }
}

- (void)moveRowAtIndex:(int)from toIndex:(int)to {
    if (_kind == SlakPartList && from >= 0) {
        [self.surface changeList:self
                              by:SLAK_ROW_MOVE
                            rows:[NSIndexSet indexSetWithIndex:(NSUInteger)from]
                              to:to
                       animation:SlakRowAnimationNone];
    }
}

- (void)reloadRowsAtIndexes:(NSIndexSet *)indexes {
    if (_kind == SlakPartList) {
        [self.surface reloadRows:indexes inList:self];
    }
}

- (void)beginUpdates {
    if (_kind == SlakPartList) {
        [self.surface beginUpdatesOfList:self];
    }
}

- (void)endUpdates {
    if (_kind == SlakPartList) {
        [self.surface endUpdatesOfList:self];
    }
}

- (void)setSelected:(int)selected {
    _selected = selected;
    if (_kind == SlakPartSelectOne) {
        self.keyMark = slak_segment_mark_selected(_keyMark, selected, _count);
    }
}

- (void)setKeyMark:(int)keyMark {
    if (keyMark != _keyMark) {
        _keyMark = keyMark;
        slak_trace(SLAK_TRACE_STATE, "slak", @"mark=%d", keyMark);
    }
}

@end

/* What the surface keeps for a row it offered the view: the list and the
 * row it stands at now, its item, the look it was last refreshed with, and
 * whether the view made it. Only rows near what is seen have one. */
@interface SlakRowEntry : NSObject
@property(nonatomic, unsafe_unretained) SlakPart *list;
@property(nonatomic) int row;
@property(nonatomic, strong) SlakItem *item;
@property(nonatomic) SlakLook drawn;
@property(nonatomic) BOOL made;
/* A row's layer a reload let go: it stands for no row, and is told dropped
 * at the row it stood at, as the table tells a reloaded row's view (R35). */
@property(nonatomic) BOOL reloaded;
@property(nonatomic) int formerRow;
@end

@implementation SlakRowEntry
@end

static bool looks_equal(SlakLook a, SlakLook b) {
    return a.pointer == b.pointer && a.enabled == b.enabled && a.on == b.on && a.selected == b.selected &&
           a.hovered == b.hovered && a.pressed == b.pressed && a.row == b.row &&
           a.emphasized == b.emphasized && a.edited == b.edited;
}

@implementation SlakSurface {
    NSMutableArray<SlakPart *> *_parts;
    /* How many elements there are: a part is one, a list one per row,
     * numbered in the parts' order from each part's `element`. Nothing is
     * kept per element, so a list's length costs nothing here. */
    int _elementCount;
    /* The look each part's item was last refreshed with, by the part's
     * index; a list's entry is unused, its rows' looks being their own. */
    SlakLook *_partLooks;
    /* Each part's item by the part's index, NSNull for a list, whose rows
     * are row items; the ring and the caret; and what the view is given:
     * the parts' items, then the ring and the caret. */
    NSMutableArray *_partItems;
    SlakItem *_ringItem, *_caretItem;
    NSArray<SlakItem *> *_items;
    /* The rows offered the view, by item id. */
    NSMutableDictionary<NSNumber *, SlakRowEntry *> *_rows;
    BOOL _itemsStale;
    /* A list whose rows are offered to the view by no one, while a reload
     * lets them go; and whether a change leaves its rows to the next
     * layout to make. */
    SlakPart *_withheld;
    BOOL _placeAtLayout;
    slim_display_list _scratch;
    float _ringRadius;
    /* Elements: the one under the pointer, -1 for none, and the segment
     * under it; and the press, whose target is an element. */
    int _hovered, _segmentHovered;
    /* The segment a press on a segmented control began on, and whether the
     * running system's press follows the pointer off it (R12). */
    int _pressSegment;
    BOOL _segmentPressFollows;
    /* A list whose selection a press moved, told is-changing at the press
     * and owed did-change at the release, as the table tells it (R27). */
    SlakPart *_changedByPress;
    /* A list whose space below its rows a press landed in (R34). */
    SlakPart *_pressBelow;
    /* A list whose rows a change moved under a press in flight, owed
     * is-changing at the press's next tick (R35). */
    SlakPart *_owedPressChanging;
    /* The motion of the change being placed, its list, and where the rows
     * the view held stood before it, by item id; nil between changes. */
    SlakRowMotion *_motion;
    SlakPart *_motionList;
    NSDictionary<NSNumber *, NSValue *> *_motionFrom;
    slak_press _press;
    /* The popup button whose menu is open. */
    SlakPart *_openPopup;
    /* Parts: the stop holding the keyboard, and the one a key pressed,
     * showing its pressed look until that press's timer runs out. */
    int _stop, _keyPressed;
    NSUInteger _keyPressCount;
    BOOL _ringShown, _caretShown;
    /* Hover is held off from a scroll's start until its end or the next
     * pointer event, so no row is redrawn for hover while rows move under
     * a still pointer. */
    BOOL _hoverSuspended;
    slak_lit _lit;
    /* Whether any part was ever given a tooltip; until one is, nothing is
     * said to the app's tooltips. */
    BOOL _hasTooltips;
    /* Whether they were told of a press here, and not yet of its end. */
    BOOL _pressSaid;
    /* What the keyboard is on, as last said to the tooltips, kept while the
     * surface is not lit for it so its coming back opens none; and whether
     * they take the focus to be here. */
    slim_id _focusSpot;
    BOOL _focusSaid;
    BOOL _appActive;
}

- (instancetype)initWithView:(SlakView *)view root:(slim_id)root {
    if ((self = [super init])) {
        _view = view;
        _view.input = self;
        _parts = [NSMutableArray array];
        _rows = [NSMutableDictionary dictionary];
        slim_dl_init(&_scratch);
        _margin = 6;
        _markColor = slim_rgba(0.2f, 0.5f, 1, 1);
        _ringId = slim_id_child(root, "focus-ring");
        _caretId = slim_id_child(root, "focus-caret");
        _hovered = _segmentHovered = -1;
        _pressSegment = -1;
        _segmentPressFollows =
            slak_segment_press_follows_pointer((int)NSProcessInfo.processInfo.operatingSystemVersion.majorVersion);
        _stop = _keyPressed = -1;
        _itemsStale = YES;
        _press = slak_press_none();
        _lit = slak_lit_from(view.litFacts);
        _appActive = view.litFacts.app_active;
        _tooltipChoices = slak_tooltip_native();
        _reduceMotion = view.reduceMotion;
    }
    return self;
}

- (void)dealloc {
    if (_hasTooltips) {
        if (_pressSaid) {
            /* Let go inside a press, whose end it will not hear. */
            [SlakTooltips.shared released];
        }
        [SlakTooltips.shared ownerGone:self];
        [SlakTooltips.shared unpinAll:self];
    }
    slim_dl_free(&_scratch);
    free(_partLooks);
}

- (NSArray<SlakPart *> *)parts {
    return [_parts copy];
}

#pragma mark - Parts

- (SlakLook)restLookOf:(SlakPart *)part row:(int)row {
    return (SlakLook){.pointer = SLIM_POINTER_REST,
                      .enabled = part.enabled,
                      .on = part.on,
                      .selected = row < 0 ? part.selected : (row == part.selected ? row : -1),
                      .hovered = -1,
                      .pressed = -1,
                      .row = row,
                      .emphasized = _lit.emphasized,
                      .edited = part == _editedField};
}

- (SlakPart *)newPart:(SlakPartKind)kind id:(slim_id)partId at:(slim_point)origin draw:(SlakPartDraw)draw {
    SlakPart *part = [[SlakPart alloc] initPart];
    part.kind = kind;
    part.partId = partId;
    part.origin = origin;
    part.draw = draw;
    part.showsKeyPress = kind == SlakPartMomentary || kind == SlakPartToggle || kind == SlakPartSelectOne;
    part.surface = self;
    return part;
}

/* How many elements a part is: a list one per row, any other part one. */
static int element_count(SlakPart *part) {
    return part.kind == SlakPartList ? part.count : 1;
}

- (void)append:(SlakPart *)part {
    part.element = _elementCount;
    _elementCount += element_count(part);
    [_parts addObject:part];
    _partLooks = realloc(_partLooks, sizeof *_partLooks * _parts.count);
    _itemsStale = YES;
    _view.needsLayout = YES;
}

/* The part and the row of element `e`, found among the parts, which are
 * few: {-1, -1} outside every part. */
- (SlakElement)element:(int)e {
    for (NSUInteger p = 0; p < _parts.count; p++) {
        SlakPart *part = _parts[p];
        if (e >= part.element && e < part.element + element_count(part)) {
            return (SlakElement){(int)p, part.kind == SlakPartList ? e - part.element : -1};
        }
    }
    return (SlakElement){-1, -1};
}

- (slim_rect)measure:(SlakPart *)part row:(int)row at:(slim_point)origin {
    slim_dl_reset(&_scratch);
    slim_id itemId = row < 0 ? part.partId : [self itemIdOfRow:row inList:part];
    return part.draw(&_scratch, itemId, origin, [self restLookOf:part row:row]);
}

- (SlakPart *)addPart:(SlakPartKind)kind id:(slim_id)partId at:(slim_point)origin draw:(SlakPartDraw)draw {
    NSAssert(kind != SlakPartList, @"a list is added with addList:");
    SlakPart *part = [self newPart:kind id:partId at:origin draw:draw];
    part.box = [self measure:part row:-1 at:origin];
    [self append:part];
    return part;
}

- (SlakPart *)addSegments:(int)count id:(slim_id)partId at:(slim_point)origin draw:(SlakPartDraw)draw {
    SlakPart *part = [self newPart:SlakPartSelectOne id:partId at:origin draw:draw];
    part.count = count;
    part.box = [self measure:part row:-1 at:origin];
    [self append:part];
    return part;
}

- (SlakPart *)addListWithId:(slim_id)partId
                         at:(slim_point)origin
                      width:(float)width
                       draw:(SlakPartDraw)draw {
    SlakPart *part = [self newPart:SlakPartList id:partId at:origin draw:draw];
    part.count = 0;
    slak_row_keys_init(&part->_rowKeys, 0);
    /* A list with no rows has none to measure: its box is its width at its
     * origin, and nothing tall (R34), until its data source answers. */
    part.box = (slim_rect){origin.x, origin.y, width, 0};
    [self append:part];
    return part;
}

- (SlakPart *)addFieldWithId:(slim_id)partId
                          at:(slim_point)origin
                       width:(float)width
                          ui:(slim_ui *)ui
                        look:(slim_text_field)look {
    SlakPart *part = [self newPart:SlakPartField id:partId at:origin draw:nil];
    __weak SlakPart *weakPart = part;
    part.draw = ^slim_rect(slim_display_list *list, slim_id itemId, slim_point at, SlakLook drawn) {
      SlakPart *field = weakPart;
      if (!field) {
          return (slim_rect){at.x, at.y, 0, 0};
      }
      slim_text_field f = [field fieldAs:drawn];
      return slim_text_field_draw(list, field.ui, itemId, at, field.fieldWidth, &f);
    };
    part.ui = ui;
    /* Measured here once, and not by each setter. */
    part.surface = nil;
    part.fieldWidth = width;
    part.fieldLook = look;
    part.surface = self;
    part.box = [self measure:part row:-1 at:origin];
    [self append:part];
    return part;
}

- (SlakPart *)addRowFieldWithId:(slim_id)partId
                           list:(SlakPart *)list
                         offset:(slim_point)offset
                          width:(float)width
                             ui:(slim_ui *)ui
                           look:(slim_text_field)look {
    NSAssert(list.kind == SlakPartList && list.surface == self, @"a row field stands in a list of its surface");
    SlakPart *part = [self addFieldWithId:partId at:offset width:width ui:ui look:look];
    part.list = list;
    part.rowOffset = offset;
    [self standField:part];
    return part;
}

/* A field's text, placeholder or look changed: the item that draws it is
 * drawn again if what it shows did. A field in a row is drawn by its row's,
 * which the view holds only near what is seen. */
- (void)fieldChanged:(SlakPart *)field {
    if (_itemsStale) {
        return;
    }
    SlakPart *list = field.list;
    if (!list) {
        [_view updateItem:field.partId];
    } else if (field.row >= 0 && field.row < list.count) {
        [_view updateItem:[self itemIdOfRow:field.row inList:list]];
    }
}

/* Puts a row field where its row is, or nowhere: with no row it has no box
 * for the pointer or the editor, and the keyboard it held is its list's. */
- (void)standField:(SlakPart *)field {
    SlakPart *list = field.list;
    if (field.row >= 0 && field.row < list.count) {
        slim_rect row = [self boxOf:list row:field.row];
        field.origin = (slim_point){row.x + field.rowOffset.x, row.y + field.rowOffset.y};
        field.box = [self measure:field row:-1 at:field.origin];
    } else {
        [field takeRow:-1];
        field.box = (slim_rect){0, 0, 0, 0};
        field.pinnedTooltip = nil;
        if (self.keyPart == field) {
            [self moveToStop:(int)[_parts indexOfObject:list]];
        }
    }
    [self textBoxesChanged];
}

- (void)standFieldsOf:(SlakPart *)list {
    for (SlakPart *part in _parts) {
        if (part.list == list) {
            [self standField:part];
        }
    }
}

/* The row left is drawn without the field and the row taken with it, and an
 * edit goes along, or ends when the field is in no row. */
- (void)field:(SlakPart *)field toRow:(int)row {
    if (row < 0 || row >= field.list.count) {
        row = -1;
    }
    int was = field.row;
    if (row == was) {
        return;
    }
    [field takeRow:row];
    [self standField:field];
    if (!_itemsStale && was >= 0) {
        [_view updateItem:[self itemIdOfRow:was inList:field.list]];
    }
    [self fieldChanged:field];
    if (field == _editedField) {
        /* Neither row need be one the view holds. */
        [self.container placeEditorOver:0];
    }
    if (!_itemsStale) {
        [self findHover];
        [self refresh];
    }
}

- (nullable SlakContainer *)container {
    NSView *around = _view.superview;
    return [around isKindOfClass:SlakContainer.class] ? (SlakContainer *)around : nil;
}

/* Whether the editor can stand in the part, by a press or its owner's word.
 * A read-only field's text can be selected and copied, as a native one's, and
 * Tab passes it by (R38-locked, R39-order). */
static bool takes_editor(SlakPart *part) {
    return part.kind == SlakPartField && part.enabled && (!part.list || part.row >= 0);
}

- (BOOL)beginEditing:(SlakPart *)field {
    if (field.surface != self || !takes_editor(field)) {
        return NO;
    }
    if (field == _editedField) {
        return YES;
    }
    /* An edit before this one ends inside, and its field hears first. */
    if (![self.container beginEditing:field.stringValue host:field]) {
        return NO;
    }
    _editedField = field;
    field.keptValue = field.stringValue;
    [self moveToStop:(int)[_parts indexOfObject:field]];
    [self refresh];
    return YES;
}

- (BOOL)endEditing {
    return !_editedField || [self.container endEditing];
}

/* The owner is told, then the field's action goes, then the keyboard moves
 * on, in the native field's order; either may have given the keyboard
 * elsewhere, begun another edit or taken the field out of its row.
 *
 * Return, Tab and Shift-Tab leave the keyboard with the view, and it goes
 * where a native field sends it: Return back into the field with everything
 * selected (R39-keys), and the Tabs on to the next stop or the last, in the
 * view or past it (R39-typed). Any other end leaves the keyboard where what
 * ended the edit put it. */
- (void)field:(SlakPart *)field endedWith:(NSString *)text movement:(NSTextMovement)movement {
    if (_editedField == field) {
        _editedField = nil;
    }
    field.stringValue = text;
    [self refresh];
    id<SlakFieldDelegate> delegate = field.fieldDelegate;
    if ([delegate respondsToSelector:@selector(slakField:didEndEditing:)]) {
        [delegate slakField:field didEndEditing:movement];
    }
    [self send:field.action from:field row:-1];
    if (_editedField || !_view.focused) {
        return;
    }
    if (movement == NSTextMovementReturn) {
        [self beginEditing:field];
    } else if (movement == NSTextMovementTab || movement == NSTextMovementBacktab) {
        BOOL backward = movement == NSTextMovementBacktab;
        int from = _stop;
        [_view stepKeyboardBackward:backward];
        if (_view.focused && !_editedField && _stop == from) {
            /* The window has no other key view: the walk comes round to this
             * one, as it does to a lone field. */
            [self slakView:_view focusEnteredBackward:backward byKeyboard:YES];
        }
    }
}

/* A field disabled under its edit drops it, text and all, and the keyboard is
 * the window's (R40-disable). */
- (void)fieldDisabled:(SlakPart *)field {
    [self dropEditOf:field];
}

- (BOOL)dropEditOf:(SlakPart *)field {
    if (field != _editedField) {
        return NO;
    }
    _editedField = nil;
    [self.container abortEditing];
    field.stringValue = field.keptValue;
    [self refresh];
    return YES;
}

/* The window asks for the I-beam's rects again. */
- (void)textBoxesChanged {
    [_view.window invalidateCursorRectsForView:_view];
}

- (BOOL)slakView:(SlakView *)view editAt:(NSPoint)point event:(NSEvent *)event {
    (void)view;
    int segment;
    SlakPart *field = [self partOfElement:[self elementAt:point segment:&segment]];
    SlakContainer *container = self.container;
    if (!field || !container || !takes_editor(field)) {
        return NO;
    }
    _hoverSuspended = NO;
    if ((event.modifierFlags & NSEventModifierFlagControl) && [self openMenuOf:field byPress:event]) {
        return YES;
    }
    if (field != _editedField) {
        if (![self beginEditing:field]) {
            /* The edit before it would not end, and the click does nothing
             * (R40-refuse). */
            return YES;
        }
        /* A press on selected text would drag it: arriving by a click, the
         * field has nothing selected but what the click makes (R38-click). */
        [container.editor setSelectedRange:NSMakeRange(0, 0)];
        _byKeyboard = NO;
    }
    [container pressEditor:event];
    if ([self findHover]) {
        [self refresh];
    }
    return YES;
}

/* A menu asked for on a field at rest begins an edit with everything selected
 * and then opens, and on one being edited opens and leaves the edit as it
 * stands (R41-menu). NO when none opened. */
- (BOOL)openMenuOf:(SlakPart *)field byPress:(NSEvent *)event {
    SlakContainer *container = self.container;
    if (field == _editedField) {
        /* Beside the text, but in its field: the editor opens it as on the
         * text. */
        return [container.editor openMenuByPress:event];
    }
    if (![self beginEditing:field]) {
        /* The edit before it would not end, and the press does nothing. */
        return YES;
    }
    _byKeyboard = NO;
    [self refresh];
    return [container openMenuByPress:event];
}

- (BOOL)slakView:(SlakView *)view rightPressAt:(NSPoint)point event:(NSEvent *)event {
    (void)view;
    int segment;
    SlakPart *field = [self partOfElement:[self elementAt:point segment:&segment]];
    if (!field || field.kind != SlakPartField) {
        return NO;
    }
    [self openMenuOf:field byPress:event];
    return YES;
}

/* Opens `part`'s menu, by the press `event` or by the keyboard, with the
 * button lit until it is gone. NO when it has none. */
- (BOOL)openPopup:(SlakPart *)part press:(nullable NSEvent *)event {
    SlakMenu *menu = part.popupMenu ? part.popupMenu(part) : nil;
    if (!menu) {
        return NO;
    }
    menu.part = part;
    menu.row = -1;
    _openPopup = part;
    [self refresh];
    const slim_rect b = part.box;
    [SlakMenuTracking popUp:menu from:_view press:event button:NSMakeRect(b.x, b.y, b.w, b.h)];
    if (_openPopup) {
        /* It never opened, so its closing was not told. */
        _openPopup = nil;
        [self refresh];
    }
    return YES;
}

- (BOOL)slakView:(SlakView *)view popUpAt:(NSPoint)point event:(NSEvent *)event {
    (void)view;
    int segment;
    SlakPart *part = [self partOfElement:[self elementAt:point segment:&segment]];
    return part && part.kind == SlakPartPopup && [self openPopup:part press:event];
}

- (BOOL)slakViewHasMenus:(SlakView *)view {
    (void)view;
    return _menuFor != nil;
}

- (nullable SlakMenu *)menuOn:(nullable SlakPart *)part row:(int)row {
    if (!_menuFor || part.kind == SlakPartField) {
        return nil;
    }
    SlakMenu *menu = _menuFor(self, part, row);
    menu.part = part;
    menu.row = row;
    return menu;
}

- (nullable SlakMenu *)slakView:(SlakView *)view menuAt:(NSPoint)point {
    (void)view;
    int segment;
    int e = [self elementAt:point segment:&segment];
    SlakPart *part = [self partOfElement:e];
    return [self menuOn:part ?: [self listBelow:point] row:part ? [self element:e].row : -1];
}

- (nullable SlakMenu *)slakView:(SlakView *)view menuForSelection:(NSRect *)anchor {
    SlakPart *part = self.keyPart;
    if (!part || !part.enabled) {
        return nil;
    }
    const BOOL onRow = part.kind == SlakPartList && part.selected >= 0 && part.selected < part.count;
    slim_rect box = [self boxOf:part row:onRow ? part.selected : -1];
    if (part.kind == SlakPartList && !onRow) {
        /* With no row to stand under, at the top of what is seen of it. */
        box.y = fmaxf(box.y, (float)NSMinY(view.visibleRect));
        box.h = 0;
    }
    *anchor = NSMakeRect(box.x, box.y, box.w, box.h);
    return [self menuOn:part row:onRow ? part.selected : -1];
}

- (void)slakViewMenuClosed:(SlakView *)view {
    (void)view;
    const BOOL lit = _openPopup != nil;
    _openPopup = nil;
    [self findTooltip];
    if (([self findHover] || lit) && _items) {
        [self refresh];
    }
}

- (BOOL)slakView:(SlakView *)view clickTakesKeyboardAt:(NSPoint)point {
    (void)view;
    int segment;
    SlakPart *part = [self partOfElement:[self elementAt:point segment:&segment]];
    /* A field takes it as its edit begins, and not before. */
    return part ? slak_click_takes_keyboard(stop_kind(part)) && part.kind != SlakPartField
                : [self listBelow:point] != nil;
}

/* The native field's I-beam covers its text's area, which begins about 3
 * points inside its edges, read-only or not (R41-cursor). A ghost has no edge
 * to stand inside. */
- (NSArray<NSValue *> *)slakViewTextBoxes:(SlakView *)view {
    (void)view;
    NSMutableArray<NSValue *> *boxes = [NSMutableArray array];
    for (SlakPart *part in _parts) {
        if (part.kind == SlakPartField && part.enabled) {
            CGFloat in = part.fieldLook.ghost ? 0 : 3;
            slim_rect b = part.box;
            [boxes addObject:[NSValue valueWithRect:NSInsetRect(NSMakeRect(b.x, b.y, b.w, b.h), in, in)]];
        }
    }
    return boxes;
}

- (void)remeasure:(SlakPart *)part {
    if (part.kind == SlakPartList) {
        return;
    }
    if (part.list) {
        [self standField:part];
        [self fieldChanged:part];
        return;
    }
    part.box = [self measure:part row:-1 at:part.origin];
    if (part.kind == SlakPartField) {
        [self textBoxesChanged];
    }
    _view.needsLayout = YES;
    if (_itemsStale) {
        return;
    }
    SlakItem *item = _partItems[[_parts indexOfObject:part]];
    item.frame = [self frameOf:part.element];
    [_view updateItem:item.itemId];
}

- (void)setLayout:(void (^)(SlakSurface *, CGSize))layout {
    _layout = [layout copy];
    _view.needsLayout = YES;
}

- (void)movePart:(SlakPart *)part to:(slim_point)origin {
    if (part.list) {
        part.rowOffset = origin;
        [self remeasure:part];
        return;
    }
    float dx = origin.x - part.origin.x, dy = origin.y - part.origin.y;
    if (dx == 0 && dy == 0) {
        return;
    }
    part.origin = origin;
    slim_rect b = part.box;
    part.box = (slim_rect){b.x + dx, b.y + dy, b.w, b.h};
    if (part.kind == SlakPartField) {
        [self textBoxesChanged];
    }
    if (part.kind == SlakPartList) {
        [self standFieldsOf:part];
    }
    if (_itemsStale) {
        return;
    }
    if (part.kind == SlakPartList) {
        /* The rows near what is seen are asked for again at their frames. */
        [_view reloadRows];
        return;
    }
    SlakItem *item = _partItems[[_parts indexOfObject:part]];
    item.frame = [self frameOf:part.element];
    [_view updateItem:item.itemId];
}

/* The view's size is settled: the owner lays the parts out, and the marks
 * follow the parts they stand on. */
- (void)slakViewLayout:(SlakView *)view {
    if (_layout) {
        [CATransaction begin];
        [CATransaction setDisableActions:YES];
        _layout(self, view.bounds.size);
        [CATransaction commit];
    }
    [self takeLineScroll];
    if (_layout) {
        [self refresh];
    }
}

/* A wheel notch moves a table one row, and moves a scroll view's document
 * 10 points unless told otherwise; so a surface whose view is what a scroll
 * view scrolls tells it its first list's row height. */
- (void)takeLineScroll {
    NSScrollView *scrollView = _view.documentScrollView;
    if (!scrollView) {
        return;
    }
    for (SlakPart *part in _parts) {
        if (part.kind == SlakPartList && part.count > 0) {
            CGFloat row = [self boxOf:part row:0].h;
            if (row > 0 && scrollView.verticalLineScroll != row) {
                scrollView.verticalLineScroll = row;
            }
            return;
        }
    }
}

- (slim_rect)boxOf:(SlakPart *)part row:(int)row {
    /* An empty list has no rows: any row's box is its own, never a share
     * of nothing, which would put NaN in a layer's frame (R34). */
    if (part.kind != SlakPartList || row < 0 || part.count == 0) {
        return part.box;
    }
    slak_row_heights *rh = &part->_rowHeights;
    float top = (float)slak_row_heights_top(rh, row);
    return (slim_rect){part.box.x, part.box.y + top, part.box.w, slak_row_heights_height(rh, row)};
}

- (slim_rect)boxOf:(SlakPart *)part segment:(int)segment {
    int n = part.count > 0 ? part.count : 1;
    slim_rect b = part.box;
    return (slim_rect){b.x + b.w * (float)segment / (float)n, b.y, b.w / (float)n, b.h};
}

#pragma mark - Items

- (slim_id)itemIdOf:(int)e {
    SlakElement el = [self element:e];
    SlakPart *part = _parts[(NSUInteger)el.part];
    return el.row < 0 ? part.partId : [self itemIdOfRow:el.row inList:part];
}

/* An element's item frame: its box with room around it, out to whole points,
 * so its layer stands on the pixels its bitmap was drawn for: a label's box
 * or a field in a line is a fraction of a point wide or tall, and a layer of
 * that size would stretch its bitmap and blur it. A row is flush with its
 * neighbours and casts nothing, so it takes no margin and the rows tile
 * without overlapping. */
- (CGRect)frameOf:(int)e {
    SlakElement el = [self element:e];
    SlakPart *part = _parts[(NSUInteger)el.part];
    slim_rect b = [self boxOf:part row:el.row];
    if (part.kind == SlakPartList) {
        return CGRectMake(b.x, b.y, b.w, b.h);
    }
    float m = _margin;
    return CGRectIntegral(CGRectMake(b.x - m, b.y - m, b.w + 2 * m, b.h + 2 * m));
}

- (SlakLook)lookOf:(int)e {
    _lookCount += 1;
    SlakElement el = [self element:e];
    SlakPart *part = _parts[(NSUInteger)el.part];
    SlakLook look = [self restLookOf:part row:el.row];
    if (!part.enabled) {
        return look;
    }
    look.pointer = slak_pointer_state(e, _hovered, slak_press_target(&_press));
    if (el.part == _keyPressed || part == _openPopup) {
        look.pointer = SLIM_POINTER_ACTIVE;
    }
    if (part.kind == SlakPartSelectOne && !_press.down && _hovered == e) {
        look.hovered = _segmentHovered;
    }
    /* A press over the control is over the segment under the pointer, which
     * the pointer's handling has already cleared where the press does not
     * follow it. */
    if (part.kind == SlakPartSelectOne && look.pointer == SLIM_POINTER_ACTIVE && _press.down) {
        look.pressed = _segmentHovered;
    }
    /* Space on a segmented control presses the marked segment, which it has
     * just selected: native draws that segment pressed for as long as its
     * `performClick:` lasts, then selected (R32). */
    if (part.kind == SlakPartSelectOne && el.part == _keyPressed) {
        look.pressed = part.keyMark;
    }
    return look;
}

/* An item for each part but a row field, which its row's item draws, and a
 * list, whose rows are row items made as they come near what is seen, then
 * the ring and the caret. A part's item draws
 * the part wherever its elements are numbered when it draws. */
- (void)buildItems {
    NSMutableArray<SlakItem *> *items = [NSMutableArray arrayWithCapacity:_parts.count + 2];
    _partItems = [NSMutableArray arrayWithCapacity:_parts.count];
    __weak SlakSurface *weakSelf = self;
    for (NSUInteger p = 0; p < _parts.count; p++) {
        SlakPart *part = _parts[p];
        if (part.kind == SlakPartList || part.list) {
            [_partItems addObject:NSNull.null];
            continue;
        }
        __weak SlakPart *weakPart = part;
        SlakItem *item = [[SlakItem alloc] initWithId:part.partId
                                                frame:[self frameOf:part.element]
                                                build:^(slim_display_list *list, float w, float h) {
                                                  (void)w, (void)h;
                                                  SlakSurface *s = weakSelf;
                                                  SlakPart *drawn = weakPart;
                                                  if (s && drawn) {
                                                      [s drawElement:drawn.element into:list];
                                                  }
                                                }];
        [_partItems addObject:item];
        [items addObject:item];
    }
    SlakItem *ring = [[SlakItem alloc] initWithId:_ringId
                                            frame:CGRectZero
                                            build:^(slim_display_list *list, float w, float h) {
                                              SlakSurface *s = weakSelf;
                                              if (s) {
                                                  slak_focus_ring_draw(list, s->_ringId, w, h, s->_ringRadius,
                                                                       s->_markColor);
                                              }
                                            }];
    SlakItem *caret = [[SlakItem alloc] initWithId:_caretId
                                             frame:CGRectZero
                                             build:^(slim_display_list *list, float w, float h) {
                                               SlakSurface *s = weakSelf;
                                               if (s) {
                                                   slim_quad q = {.rect = {0, 0, w, h},
                                                                  .fill = s->_markColor,
                                                                  .fill_end = s->_markColor};
                                                   slim_dl_quad(list, s->_caretId, &q);
                                               }
                                             }];
    /* The ring and the caret stand over the controls and rows they mark. */
    ring.overlay = YES;
    caret.overlay = YES;
    [items addObject:ring];
    [items addObject:caret];
    _ringItem = ring;
    _caretItem = caret;
    _items = items;
}

/* A row's item, which draws whatever row its entry stands at when it
 * draws. */
- (SlakItem *)newRowItem:(slim_id)itemId {
    __weak SlakSurface *weakSelf = self;
    return [[SlakItem alloc] initWithId:itemId
                                  frame:CGRectZero
                                  build:^(slim_display_list *list, float w, float h) {
                                    (void)w, (void)h;
                                    SlakSurface *s = weakSelf;
                                    SlakRowEntry *entry = s ? s->_rows[@(itemId)] : nil;
                                    if (entry && entry.row >= 0 && entry.row < entry.list.count) {
                                        [s drawElement:entry.list.element + entry.row into:list];
                                    }
                                  }];
}

/* Draws element `e` into its item's list, whose origin is the item's top
 * left. */
- (void)drawElement:(int)e into:(slim_display_list *)list {
    if (e >= _elementCount) {
        return;
    }
    SlakElement el = [self element:e];
    if (el.part < 0) {
        return;
    }
    SlakPart *part = _parts[(NSUInteger)el.part];
    int row = el.row;
    CGRect frame = [self frameOf:e];
    slim_point origin = part.origin;
    if (row >= 0) {
        origin.y = [self boxOf:part row:row].y;
    }
    slim_point local = {origin.x - (float)frame.origin.x, origin.y - (float)frame.origin.y};
    part.draw(list, [self itemIdOf:e], local, [self lookOf:e]);
    if (row < 0) {
        return;
    }
    for (SlakPart *field in _parts) {
        if (field.list == part && field.row == row) {
            slim_point at = {field.rowOffset.x, field.rowOffset.y};
            field.draw(list, field.partId, at, [self lookOf:field.element]);
        }
    }
}

- (void)refresh {
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    if (_itemsStale) {
        _itemsStale = NO;
        [self buildItems];
        [self textBoxesChanged];
        for (NSUInteger p = 0; p < _parts.count; p++) {
            if (_parts[p].kind != SlakPartList) {
                _partLooks[p] = [self lookOf:_parts[p].element];
            }
        }
        [self placeMarks];
        _view.items = _items;
    } else {
        /* Looks are worked out for the parts and for the rows the view
         * holds, and for no other row. */
        for (NSUInteger p = 0; p < _parts.count; p++) {
            SlakPart *part = _parts[p];
            if (part.kind == SlakPartList) {
                continue;
            }
            SlakLook look = [self lookOf:part.element];
            if (!looks_equal(look, _partLooks[p])) {
                _partLooks[p] = look;
                if (part.list) {
                    [self fieldChanged:part];
                } else {
                    [_view updateItem:part.partId];
                }
            }
        }
        for (SlakRowEntry *entry in _rows.allValues) {
            if (!entry.made || entry.row < 0 || entry.row >= entry.list.count) {
                continue;
            }
            SlakLook look = [self lookOf:entry.list.element + entry.row];
            if (!looks_equal(look, entry.drawn)) {
                entry.drawn = look;
                [_view updateItem:entry.item.itemId];
            }
        }
        CALayer *caret = [_view layerForItem:_caretId];
        CGPoint caretWas = caret.presentationLayer && [caret animationForKey:@"position"]
                               ? caret.presentationLayer.position
                               : caret.position;
        [self placeMarks];
        [_view updateItem:_ringId];
        [_view updateItem:_caretId];
        if (_motion && _caretShown && !caret.hidden && !CGPointEqualToPoint(caretWas, caret.position)) {
            /* The caret travels with its row, on the row's motion. */
            CABasicAnimation *move = [CABasicAnimation animationWithKeyPath:@"position"];
            move.fromValue = [NSValue valueWithPoint:NSPointFromCGPoint(caretWas)];
            move.duration = _motion.duration;
            move.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut];
            [caret addAnimation:move forKey:@"position"];
        }
    }
    [_view layerForItem:_ringId].hidden = !_ringShown;
    [_view layerForItem:_caretId].hidden = !_caretShown;
    [CATransaction commit];
    [self sayFocus];
}

/* Puts the keyboard's mark where the stop is, while the keyboard put it
 * there and the view holds the keyboard, and takes it away otherwise: a
 * ring round a control, round its marked segment on a segmented control,
 * and a caret on a list's cursor row. With nothing selected the caret
 * stands on the first row, where Down will land. A field being edited has a
 * caret of its own and no mark beside it. */
- (void)placeMarks {
    SlakItem *ring = _ringItem;
    SlakItem *caret = _caretItem;
    CGRect ringFrame = CGRectZero, caretFrame = CGRectZero;
    SlakPart *part = self.keyPart;
    if (part && part.enabled && part != _editedField && _byKeyboard && _lit.keyboard) {
        if (part.kind == SlakPartList) {
            int cursor = part.selected >= 0 ? part.selected : 0;
            slim_rect r = slak_focus_caret_rect([self boxOf:part row:cursor]);
            caretFrame = CGRectMake(r.x, r.y, r.w, r.h);
        } else {
            slim_rect box = part.box;
            slim_dl_reset(&_scratch);
            part.draw(&_scratch, part.partId, part.origin, [self lookOf:part.element]);
            if (part.kind == SlakPartSelectOne && part.keyMark >= 0) {
                box = [self boxOf:part segment:part.keyMark];
            }
            _ringRadius = slak_box_radius(&_scratch, box);
            slim_rect r = slak_focus_ring_rect(box);
            ringFrame = CGRectMake(r.x, r.y, r.w, r.h);
        }
    }
    /* A hidden mark keeps the frame it last stood at, so showing it again
     * in the same place draws nothing. */
    if (ringFrame.size.width > 0) {
        ring.frame = ringFrame;
    }
    if (caretFrame.size.width > 0) {
        caret.frame = caretFrame;
    }
    _ringShown = ringFrame.size.width > 0;
    _caretShown = caretFrame.size.width > 0;
}

#pragma mark - State

- (nullable SlakPart *)partOfElement:(int)e {
    int p = e >= 0 && e < _elementCount ? [self element:e].part : -1;
    return p >= 0 ? _parts[(NSUInteger)p] : nil;
}

- (nullable SlakPart *)keyPart {
    return _stop >= 0 ? _parts[(NSUInteger)_stop] : nil;
}

- (nullable SlakPart *)hoveredPart {
    return [self partOfElement:_hovered];
}

- (nullable SlakPart *)pressedPart {
    return [self partOfElement:slak_press_target(&_press)];
}

- (int)clickCount {
    return _press.click_count;
}

#pragma mark - The pointer

static slak_stop_kind stop_kind(SlakPart *part) {
    return part.kind == SlakPartList ? SLAK_STOP_LIST : part.kind == SlakPartField ? SLAK_STOP_FIELD : SLAK_STOP_CONTROL;
}

/* The topmost part under `point`, or -1. */
- (int)partAt:(NSPoint)point {
    int n = (int)_parts.count;
    slim_rect *boxes = malloc(sizeof *boxes * (size_t)(n > 0 ? n : 1));
    for (int i = 0; i < n; i++) {
        boxes[i] = _parts[(NSUInteger)i].box;
    }
    int hit = slak_hit_index(boxes, n, (slim_point){(float)point.x, (float)point.y});
    free(boxes);
    return hit;
}

static int segment_at(SlakPart *part, NSPoint point) {
    int i = (int)floorf(((float)point.x - part.box.x) / part.box.w * (float)part.count);
    return i < 0 ? 0 : i >= part.count ? part.count - 1 : i;
}

/* The element under `point`, and the segment under it on a segmented
 * control, or -1. A shown part and a disabled part take no pointer. */
- (int)elementAt:(NSPoint)point segment:(int *)segment {
    *segment = -1;
    int hit = [self partAt:point];
    if (hit < 0) {
        return -1;
    }
    SlakPart *part = _parts[(NSUInteger)hit];
    if (part.kind == SlakPartShown) {
        return -1;
    }
    if (!part.enabled) {
        /* A part disabled under a press still answers it: a native
         * control's press runs to its release and acts there, whatever
         * becomes of its enabled state meanwhile. */
        int pressed = slak_press_target(&_press);
        if (pressed < 0 || [self element:pressed].part != hit) {
            return -1;
        }
    }
    if (part.kind == SlakPartList) {
        int row = slak_row_heights_row_at(&part->_rowHeights, (double)((float)point.y - part.box.y));
        return part.element + (row < 0 ? 0 : row);
    }
    if (part.kind == SlakPartSelectOne) {
        *segment = segment_at(part, point);
    }
    return part.element;
}

- (void)slakView:(SlakView *)view mouse:(SlakMousePhase)phase at:(NSPoint)point {
    [self sayPointer:phase at:point];
    /* A pointer event says where the pointer is, whatever the scroll view
     * has said. */
    _hoverSuspended = NO;
    int segment = -1;
    int hit = phase == SlakMouseExited ? -1 : [self elementAt:point segment:&segment];
    if (phase == SlakMouseCancelled) {
        /* The pointer's place is not known; hover is found again at the
         * next move. */
        hit = -1;
        segment = -1;
    }
    /* On a system whose segmented press stays with its segment, the pointer
     * over another segment is off the press, as off the control. */
    int pressed = slak_press_target(&_press);
    if ((phase == SlakMouseDragged || phase == SlakMouseUp) && pressed >= 0 && hit == pressed &&
        [self partOfElement:pressed].kind == SlakPartSelectOne &&
        slak_segment_press_over(_pressSegment, segment, _segmentPressFollows) < 0) {
        hit = -1;
        segment = -1;
    }
    /* A row's press moves with the pointer, as the table's does (R31): at
     * each drag the row at the pointer's height, clamped to the rows and read
     * whether or not the pointer is over the list, is asked for and, granted,
     * selected (the release asks nothing, so a row refused at the press is
     * not asked of twice),
     * telling is-changing as the press does and owing did-change at the
     * release; the press then acts on the row under the pointer, clamped,
     * which is the table's clicked row wherever the pointer is let go. */
    SlakPart *pressedList = pressed >= 0 && (phase == SlakMouseDragged || phase == SlakMouseUp)
                                ? [self partOfElement:pressed]
                                : nil;
    if (pressedList && pressedList.kind == SlakPartList && pressedList.count > 0) {
        int row = slak_row_heights_row_at(&pressedList->_rowHeights, point.y - (double)pressedList.box.y);
        if (phase == SlakMouseDragged && [self ask:row inList:pressedList]) {
            pressedList.selected = row;
            [self refresh];
            [self tellChanging:pressedList];
            _changedByPress = pressedList;
        }
        slak_press_retarget(&_press, pressedList.element + row);
        hit = pressedList.element + row;
        segment = -1;
    }
    _hovered = hit;
    _segmentHovered = segment;
    if (phase == SlakMouseDown) {
        _press = slak_press_begin(hit, (int)view.clickCount);
        _pressSegment = segment;
        _pressBelow = hit < 0 ? [self listBelow:point] : nil;
        if (_pressBelow) {
            [self moveToStop:(int)[_parts indexOfObject:_pressBelow]];
            _byKeyboard = NO;
        }
        if (hit >= 0) {
            SlakPart *part = [self partOfElement:hit];
            /* A click takes the keyboard to a list, as a table becomes first
             * responder; on a control it leaves the keyboard where it was,
             * as the native controls do (R30). */
            if (part.kind != SlakPartField && slak_click_takes_keyboard(stop_kind(part))) {
                [self moveToStop:[self element:hit].part];
                _byKeyboard = NO;
            }
            /* A table selects the row a press lands on at the press, inside
             * its `mouseDown:`, telling is-changing then, and tells
             * did-change at the release, before its action (R27). */
            if (part.kind == SlakPartList) {
                int row = [self element:hit].row;
                if ([self ask:row inList:part]) {
                    part.selected = row;
                    [self refresh];
                    [self tellChanging:part];
                    _changedByPress = part;
                }
            }
        }
    } else if (phase == SlakMouseDragged) {
        slak_press_move(&_press, hit);
    } else if (phase == SlakMouseCancelled) {
        slak_press_cancel(&_press);
        _pressBelow = nil;
        _owedPressChanging = nil;
        [self tellChangedByPress];
    } else if (phase == SlakMouseUp) {
        _owedPressChanging = nil;
        int pressedOn = slak_press_target(&_press);
        int target = slak_press_release(&_press, hit);
        SlakPart *slid = target < 0 && pressedOn >= 0 ? [self partOfElement:pressedOn] : nil;
        if (slid.slideWidth > 0 && slid.kind == SlakPartToggle) {
            /* A switch released off it: the knob stays where the pointer
             * left it, and only a change is sent (R33). */
            slim_rect box = [self boxOf:slid row:-1];
            if (slak_switch_released_off((float)point.x, box.x + slid.slideWidth / 2) != (bool)slid.on) {
                [self activate:slid row:-1 segment:-1 clicks:1];
            }
        }
        [self tellChangedByPress];
        if (target >= 0) {
            SlakPart *part = [self partOfElement:target];
            [self activate:part row:[self element:target].row segment:_segmentHovered clicks:_press.click_count];
        } else if (_pressBelow && hit < 0 && [self listBelow:point] == _pressBelow) {
            /* A click below a list's rows: the table sends its action with
             * clickedRow -1, and an empty table does the same (R34). */
            [self activate:_pressBelow row:-1 segment:-1 clicks:_press.click_count];
        }
        _pressBelow = nil;
    }
    /* Hover shows only while the surface is lit for the pointer. A press
     * keeps its own look while it is down, whatever the app does. */
    if (!_lit.pointer && !_press.down) {
        _hovered = _segmentHovered = -1;
    }
    [self refresh];
}

- (slak_tracking)slakViewPressTracking:(SlakView *)view {
    (void)view;
    /* A press below a list's rows is followed as the table follows it, in
     * its own `mouseDown:` (R34). */
    if (_pressBelow) {
        return SLAK_TRACK_LIST;
    }
    int target = slak_press_target(&_press);
    bool onList = target >= 0 && [self partOfElement:target].kind == SlakPartList;
    return slak_press_tracking(&_press, onList);
}

/* No exit can be relied on when a window or the app goes away, so hover is
 * cleared when the surface stops being lit for the pointer, and found again
 * from where the window says the pointer is when it is lit again. The
 * marks follow the keyboard's light through `placeMarks`, and the stop, the
 * cursor and the mark stay where they were. */
- (void)slakView:(SlakView *)view litFactsChanged:(slak_lit_facts)facts {
    slak_lit was = _lit;
    _lit = slak_lit_from(facts);
    const BOOL activated = facts.app_active && !_appActive;
    _appActive = facts.app_active;
    if (_hasTooltips) {
        if (!facts.app_active) {
            [SlakTooltips.shared appIsActive:NO];
        }
        if (facts.shown) {
            [self findTooltip];
        } else {
            [self dropTooltips];
        }
        [SlakTooltips.shared placePinned:self];
    }
    if (!_press.down && was.pointer != _lit.pointer) {
        [self findHover];
    }
    if (_items) {
        [self refresh];
    }
    if (_hasTooltips && activated) {
        [SlakTooltips.shared appBecameActiveOver:self];
    }
    if ((was.keyboard != _lit.keyboard || was.pointer != _lit.pointer || was.emphasized != _lit.emphasized) &&
        _litChanged) {
        _litChanged(self);
    }
}

- (void)slakView:(SlakView *)view reduceMotionChanged:(BOOL)reduceMotion {
    (void)view;
    _reduceMotion = reduceMotion;
}

/* Hover from where the window says the pointer is: none while the surface
 * is not lit for the pointer or a scroll holds hover off, and left alone
 * while a press is down. YES when it changed. */
- (BOOL)findHover {
    if (_press.down) {
        return NO;
    }
    int hovered = -1, segment = -1;
    NSPoint point;
    if (_lit.pointer && !_hoverSuspended && [_view pointerLocation:&point]) {
        hovered = [self elementAt:point segment:&segment];
    }
    if (hovered == _hovered && segment == _segmentHovered) {
        return NO;
    }
    _hovered = hovered;
    _segmentHovered = segment;
    return YES;
}

/* No pointer event comes while rows move under a still pointer, so hover
 * is cleared when a live scroll starts and found again when it ends; a move
 * outside one (a legacy wheel, a key's reveal) finds it again at once. */
- (void)slakView:(SlakView *)view scroll:(SlakScrollPhase)phase {
    (void)view;
    if (_hasTooltips && phase == SlakScrollMoved) {
        [SlakTooltips.shared scrolled:self];
        [self findTooltip];
    }
    switch (phase) {
    case SlakScrollBegan:
        _hoverSuspended = YES;
        break;
    case SlakScrollMoved:
        if (_hoverSuspended) {
            return;
        }
        break;
    case SlakScrollEnded:
        _hoverSuspended = NO;
        break;
    }
    if ([self findHover] && _items) {
        [self refresh];
    }
}

/* What activation does, by the part's kind, and then the action: a
 * momentary part changes nothing, a toggle flips, a segmented control
 * selects `segment`, a list (whose press already selected `row`) sends its double action in
 * place of its action on the second press of a double click. The change is
 * drawn before the action goes, so what the receiver reads from the sender
 * is what is on screen. */
- (void)activate:(SlakPart *)part row:(int)row segment:(int)segment clicks:(int)clicks {
    SEL action = part.action;
    switch (part.kind) {
    case SlakPartToggle:
        part.on = !part.on;
        break;
    case SlakPartSelectOne:
        if (segment >= 0) {
            part.selected = segment;
        }
        break;
    case SlakPartList:
        /* The press selected the row, asking the delegate then; the release
         * only acts. */
        if (clicks >= 2 && part.doubleAction) {
            action = part.doubleAction;
        }
        break;
    case SlakPartMomentary:
        break;
    case SlakPartShown:
    case SlakPartField:
    case SlakPartPopup:
        return;
    }
    [self refresh];
    [self send:action from:part row:row];
}

/* Sends `action` from `part` through the application, as a native control
 * sends its own: to the part's target, or up the responder chain when it
 * has none. */
- (void)send:(SEL)action from:(SlakPart *)part row:(int)row {
    if (!action) {
        return;
    }
    part.clickedRow = row;
    [NSApplication.sharedApplication sendAction:action to:part.target from:part];
    part.clickedRow = -1;
}

/*
 * Whether a list's selection may move to `row`, asked as the table asks:
 * whether the selection may change, then whether this row may be
 * selected; either answer NO leaves it. `select:inList:` then moves it as
 * a key does: told it is changing, with the old row still selected; then
 * the rows are drawn; then told it did change. A press tells it otherwise
 * (`slakView:mouse:at:`). Each telling is posted on the default centre
 * too. YES when the selection may move, or moved.
 */
- (BOOL)ask:(int)row inList:(SlakPart *)list {
    if (row < 0 || row >= list.count || row == list.selected) {
        return NO;
    }
    id<SlakListDelegate> delegate = list.delegate;
    if ([delegate respondsToSelector:@selector(selectionShouldChangeInSlakList:)] &&
        ![delegate selectionShouldChangeInSlakList:list]) {
        return NO;
    }
    if ([delegate respondsToSelector:@selector(slakList:shouldSelectRow:)] &&
        ![delegate slakList:list shouldSelectRow:row]) {
        return NO;
    }
    return YES;
}

- (BOOL)select:(int)row inList:(SlakPart *)list {
    if (![self ask:row inList:list]) {
        return NO;
    }
    [self change:row inList:list changing:YES];
    return YES;
}

/* Selects `row`, asked already, telling the delegate and the default
 * centre: is-changing first when `changing`, as a click and an arrow tell
 * it, and did-change after the rows are redrawn. Type-select tells only
 * did-change, as the table's does (R8). */
- (void)change:(int)row inList:(SlakPart *)list changing:(BOOL)changing {
    if (changing) {
        [self tellChanging:list];
    }
    /* The selection moved by anything but the search lets the search's
     * place go: it then goes on from the selection. */
    if (row != list.searchAnchor) {
        list.searchAnchor = -1;
    }
    list.selected = row;
    [self refresh];
    [self tellChanged:list];
}

- (void)tellChanging:(SlakPart *)list {
    id<SlakListDelegate> delegate = list.delegate;
    NSNotification *note = [NSNotification notificationWithName:SlakListSelectionIsChangingNotification
                                                         object:self
                                                       userInfo:@{SlakListKey : list}];
    if ([delegate respondsToSelector:@selector(slakListSelectionIsChanging:)]) {
        [delegate slakListSelectionIsChanging:note];
    }
    [NSNotificationCenter.defaultCenter postNotification:note];
}

- (void)tellChanged:(SlakPart *)list {
    id<SlakListDelegate> delegate = list.delegate;
    NSNotification *changed = [NSNotification notificationWithName:SlakListSelectionDidChangeNotification
                                                             object:self
                                                           userInfo:@{SlakListKey : list}];
    if ([delegate respondsToSelector:@selector(slakListSelectionDidChange:)]) {
        [delegate slakListSelectionDidChange:changed];
    }
    [NSNotificationCenter.defaultCenter postNotification:changed];
}

/* The did-change a press owes, told once, at its release or its cancel. */
- (void)tellChangedByPress {
    SlakPart *list = _changedByPress;
    _changedByPress = nil;
    if (list) {
        [self tellChanged:list];
    }
}

#pragma mark - Tooltips

/* What a tooltip would be for on `part`, at row or segment `index` of it, and
 * at `column` of a row of cells, each -1 for none; nil when it has none. A
 * field in a row with none of its own is the row's. */
- (nullable SlakTooltipSpot *)spotOn:(SlakPart *)part index:(int)index column:(int)column {
    if (part.list && !part.tooltip) {
        index = part.row;
        part = part.list;
    }
    slim_id row = 0;
    int segment = -1;
    if (part.tooltipAt) {
        if (index < 0 || index >= part.count) {
            return nil;
        }
        if (part.kind == SlakPartList) {
            row = [self itemIdOfRow:index inList:part];
            if (part.tooltipColumns > 1) {
                if (column < 0) {
                    return nil;
                }
                segment = column;
            }
        } else {
            segment = index;
        }
    } else if (!part.tooltip) {
        return nil;
    }
    const slak_tooltip_choices choices = part.tooltipChoices;
    return [[SlakTooltipSpot alloc] initWithOwner:self
                                             part:part
                                              row:row
                                          segment:segment
                                          choices:_reduceMotion ? slak_tooltip_reduced(choices) : choices];
}

/* What a tooltip would be for under `point`. Whatever a part does with the
 * pointer, it can have one: a disabled part, whose hover never shows, and a
 * part that is only shown. */
- (nullable SlakTooltipSpot *)spotAt:(NSPoint)point {
    const int hit = [self partAt:point];
    if (hit < 0) {
        return nil;
    }
    SlakPart *part = _parts[(NSUInteger)hit];
    int index = -1;
    if (part.kind == SlakPartList) {
        index = slak_row_heights_row_at(&part->_rowHeights, (double)((float)point.y - part.box.y));
    } else if (part.kind == SlakPartSelectOne) {
        index = segment_at(part, point);
    }
    const SlakPart *list = part.list ?: part;
    const float across = ((float)point.x - list.box.x) / fmaxf(list.box.w, 1) * (float)list.tooltipColumns;
    return [self spotOn:part index:index column:MAX(0, MIN((int)across, list.tooltipColumns - 1))];
}

- (void)sayPointer:(SlakMousePhase)phase at:(NSPoint)point {
    if (!_hasTooltips) {
        return;
    }
    SlakTooltips *tooltips = SlakTooltips.shared;
    if (phase == SlakMouseCancelled) {
        _pressSaid = NO;
        [tooltips released];
        return;
    }
    /* A surface may be new to an app already active. */
    [tooltips appIsActive:_view.litFacts.app_active];
    [tooltips pointerOn:phase == SlakMouseExited ? nil : [self spotAt:point] of:self];
    if (phase == SlakMouseDown) {
        _pressSaid = YES;
        [tooltips pressed];
    } else if (phase == SlakMouseUp) {
        _pressSaid = NO;
        [tooltips released];
    }
}

/* What is under a still pointer may have changed. */
- (void)findTooltip {
    if (!_hasTooltips) {
        return;
    }
    NSPoint point;
    [SlakTooltips.shared pointerOn:[_view pointerLocation:&point] ? [self spotAt:point] : nil of:self];
}

/* Says what the keyboard is on, when the keyboard put it there: in a list the
 * selected row, and on a segmented control the marked segment. */
- (void)sayFocus {
    if (!_hasTooltips) {
        return;
    }
    SlakTooltipSpot *spot = nil;
    SlakPart *part = self.keyPart;
    if (part && _byKeyboard && _lit.keyboard) {
        spot = [self spotOn:part index:part.kind == SlakPartList ? part.selected : part.keyMark column:-1];
    }
    if (!_lit.keyboard ? !_focusSaid : spot.spotId == _focusSpot) {
        return;
    }
    if (_lit.keyboard) {
        _focusSpot = spot.spotId;
    }
    _focusSaid = spot != nil;
    [SlakTooltips.shared focusOn:spot of:self];
}

- (void)dropTooltips {
    if (_hasTooltips) {
        _focusSpot = 0;
        _focusSaid = NO;
        [SlakTooltips.shared ownerGone:self];
    }
}

- (void)slakViewWindowGoes:(SlakView *)view {
    (void)view;
    [self dropTooltips];
    for (SlakPart *part in _parts) {
        part.pinnedTooltip = nil;
    }
    if (_hasTooltips) {
        [SlakTooltips.shared unpinAll:self];
    }
}

/* From the first tooltip on, the app's tooltips are told of what happens here,
 * and first that the app is active, which it may have been all along. */
- (void)beginTooltips {
    if (!_hasTooltips) {
        _hasTooltips = YES;
        if (_view.litFacts.app_active) {
            [SlakTooltips.shared appIsActive:YES];
        }
    }
}

- (void)tooltipChangedOf:(SlakPart *)part {
    if (!_hasTooltips && !part.tooltip && !part.tooltipAt) {
        return;
    }
    [self beginTooltips];
    [SlakTooltips.shared contentChanged:part of:self];
    [SlakTooltips.shared spotsChanged:self];
    [self findTooltip];
}

- (void)updateTooltip {
    if (_hasTooltips) {
        [SlakTooltips.shared contentChanged:nil of:self];
        [SlakTooltips.shared redrawPinned:self];
    }
}

- (void)pinnedChangedOf:(SlakPart *)part {
    [self beginTooltips];
    /* The part's own makes way for it. */
    [SlakTooltips.shared contentChanged:part of:self];
    const slak_tooltip_choices choices = part.tooltipChoices;
    [SlakTooltips.shared pin:part.pinnedTooltip
                          on:[[SlakTooltipSpot alloc]
                                 initWithOwner:self
                                          part:part
                                           row:0
                                       segment:-1
                                       choices:_reduceMotion ? slak_tooltip_reduced(choices) : choices]];
}

/* A part with one pinned to it is somewhere else, or another size. */
- (void)partMoved {
    [SlakTooltips.shared placePinned:self];
}

/* The row of its list a spot is for, or -1. */
- (int)rowOfSpot:(SlakTooltipSpot *)spot {
    SlakPart *list = spot.part;
    for (int row = 0; spot.row && row < list.count; row++) {
        if ([self itemIdOfRow:row inList:list] == spot.row) {
            return row;
        }
    }
    return -1;
}

- (BOOL)holdsSpot:(SlakTooltipSpot *)spot {
    SlakPart *part = spot.part;
    if (spot.row || spot.segment >= 0) {
        return part.tooltipAt && (!spot.row || [self rowOfSpot:spot] >= 0);
    }
    return part.tooltip && !part.tooltipAt;
}

/* All of its box, whether it is seen or not. */
- (slim_rect)wholeBoxOf:(SlakTooltipSpot *)spot row:(int)row {
    SlakPart *part = spot.part;
    if (!spot.row) {
        return spot.segment < 0 ? part.box : [self boxOf:part segment:spot.segment];
    }
    slim_rect box = [self boxOf:part row:row];
    if (spot.segment >= 0) {
        box.w /= (float)MAX(part.tooltipColumns, 1);
        box.x += box.w * (float)spot.segment;
    }
    return box;
}

- (NSRect)boxOfSpot:(SlakTooltipSpot *)spot {
    SlakPart *part = spot.part;
    if (!part) {
        return NSZeroRect;
    }
    const int row = [self rowOfSpot:spot];
    if (spot.row && row < 0) {
        return NSZeroRect;
    }
    const slim_rect b = [self wholeBoxOf:spot row:row];
    return NSIntersectionRect(NSMakeRect(b.x, b.y, b.w, b.h), _view.visibleRect);
}

- (SlakTooltip *)tooltipOfSpot:(SlakTooltipSpot *)spot {
    SlakPart *part = spot.part;
    SlakTooltip *tooltip;
    if (spot.row || spot.segment >= 0) {
        int index = spot.row ? [self rowOfSpot:spot] : spot.segment;
        if (spot.row && index >= 0 && spot.segment >= 0) {
            index = index * part.tooltipColumns + spot.segment;
        }
        tooltip = part.tooltipAt && index >= 0 ? part.tooltipAt(part, index) : nil;
    } else {
        tooltip = part.pinnedTooltip ? nil : part.tooltip;
    }
    if (tooltip && part.tooltipOnlyWhenCutOff && ![self cutsTextOf:spot measuredBy:tooltip.ui->measurer]) {
        return nil;
    }
    return tooltip;
}

/* Whether what `spot`'s part, row or segment draws now has text cut off. A
 * row's fields are drawn with it. */
- (BOOL)cutsTextOf:(SlakTooltipSpot *)spot measuredBy:(const slim_measurer *)measurer {
    SlakPart *part = spot.part;
    const int row = spot.row ? [self rowOfSpot:spot] : -1;
    if (part.kind == SlakPartList && row < 0) {
        return !spot.row;
    }
    const int e = part.element + (row < 0 ? 0 : row);
    slim_dl_reset(&_scratch);
    [self drawElement:e into:&_scratch];
    if (spot.segment < 0) {
        return slim_dl_cuts_text(&_scratch, measurer, NULL);
    }
    const CGRect frame = [self frameOf:e];
    slim_rect box = [self wholeBoxOf:spot row:row];
    box.x -= (float)frame.origin.x;
    box.y -= (float)frame.origin.y;
    return slim_dl_cuts_text(&_scratch, measurer, &box);
}

#pragma mark - Type-select

/* The time type-select reads. */
- (double)uptime {
    return _uptimeOverride ? _uptimeOverride.doubleValue : NSProcessInfo.processInfo.systemUptime;
}

typedef struct {
    __unsafe_unretained SlakPart *list;
    __unsafe_unretained NSString *search;
} search_walk;

/* Whether the search takes `row`: the delegate is asked whether the
 * selection may change and whether the row may be selected, as the table
 * asks of each row it tries (R8), and then the row's string is matched
 * from its start, case aside. */
static bool search_takes_row(int row, void *ctx) {
    search_walk *walk = ctx;
    SlakPart *list = walk->list;
    id<SlakListDelegate> delegate = list.delegate;
    if ([delegate respondsToSelector:@selector(selectionShouldChangeInSlakList:)] &&
        ![delegate selectionShouldChangeInSlakList:list]) {
        return false;
    }
    if ([delegate respondsToSelector:@selector(slakList:shouldSelectRow:)] &&
        ![delegate slakList:list shouldSelectRow:row]) {
        return false;
    }
    NSString *string = [delegate respondsToSelector:@selector(slakList:typeSelectStringForRow:)]
                           ? [delegate slakList:list typeSelectStringForRow:row]
                           : nil;
    /* Case and diacritics set aside, as the table's: a plain e finds "é"
     * (R34). */
    return string && [string rangeOfString:walk->search
                                   options:NSAnchoredSearch | NSCaseInsensitiveSearch | NSDiacriticInsensitiveSearch]
                             .location == 0;
}

/* The list owning the space below its rows that `point` is in, enabled; nil
 * when there is none. */
- (nullable SlakPart *)listBelow:(NSPoint)point {
    for (SlakPart *part in _parts) {
        if (part.kind == SlakPartList && part.ownsSpaceBelow && part.enabled &&
            point.x >= part.box.x && point.x < part.box.x + part.box.w && point.y >= part.box.y + part.box.h) {
            return part;
        }
    }
    return nil;
}

/* Text typed on the stop that holds the keyboard: a list's type-select, as
 * the table's. A key within the timeout of the last extends the search,
 * failed or not; one after it begins a new search. A search that has
 * found nothing searches no more until it times out, and keeps the string
 * it had before the key it failed on. A match selects its
 * row, telling only did-change, and scrolls to it; a match on the selected
 * row changes nothing; neither sends an action. A key the search does not
 * match goes up the chain, as the table passes it (a space to the window,
 * as `performClick:`). */
- (BOOL)slakView:(SlakView *)view typed:(NSString *)text key:(NSEvent *)key {
    (void)view;
    /* With no stop yet the text goes to the first, but the keyboard is
     * moved there only when that stop is a list that can take it: text a
     * list does not take leaves the keyboard where it was. */
    int stop = _stop >= 0 ? _stop : [self stepFrom:-1 backward:NO];
    SlakPart *list = stop >= 0 ? _parts[(NSUInteger)stop] : nil;
    /* A dead key (Option-E) types nothing, and the table searches by its
     * letter all the same (R34). */
    NSEvent *event = key ?: NSApp.currentEvent;
    if (text.length == 0 && event.type == NSEventTypeKeyDown && event.characters.length == 0) {
        text = event.charactersIgnoringModifiers;
    }
    /* An empty table asks nothing and passes the key up (R34). */
    if (!list || !list.enabled || list.kind != SlakPartList || text.length == 0 || list.count == 0) {
        return NO;
    }
    if (_stop < 0) {
        [self moveToStop:stop];
    }
    double now = [self uptime];
    BOOL extending = slak_type_select_extends(list.searchString != nil, list.searchLast, now);
    NSString *current = extending ? list.searchString : nil;
    id<SlakListDelegate> delegate = list.delegate;
    if ([delegate respondsToSelector:@selector(slakList:shouldTypeSelectForEvent:withCurrentSearchString:)] &&
        ![delegate slakList:list shouldTypeSelectForEvent:key ?: NSApp.currentEvent withCurrentSearchString:current]) {
        return NO;
    }
    int from, to;
    /* A held search goes on from its last match's index, whatever a change
     * of rows did to the row there (R35). */
    int selected = list.selected;
    if (extending && list.searchAnchor >= 0 && list.searchAnchor < list.count) {
        selected = list.searchAnchor;
    }
    slak_type_select_range(extending, selected, list.searchStop, list.count, &from, &to);
    NSString *search = current ? [current stringByAppendingString:text] : text;
    list.searchStop = to;
    list.searchLast = now;
    if (!extending) {
        list.searchFailed = NO;
    } else if (list.searchFailed) {
        /* Searched no more, and the key is not kept. */
        return NO;
    }
    list.searchString = search;
    int row;
    if ([delegate respondsToSelector:@selector(slakList:nextTypeSelectMatchFromRow:toRow:forString:)]) {
        row = [delegate slakList:list nextTypeSelectMatchFromRow:from toRow:to forString:search];
    } else {
        search_walk walk = {list, search};
        row = slak_type_select_next(from, to, list.count, search_takes_row, &walk);
    }
    if (row < 0 || row >= list.count) {
        /* A key the search fails on is not kept: the next is offered the
         * string as it stood before it (R29). */
        list.searchString = current ?: @"";
        list.searchFailed = YES;
        return NO;
    }
    list.searchAnchor = row;
    if (row != list.selected) {
        [self change:row inList:list changing:NO];
        [self reveal:list row:row];
    }
    _byKeyboard = YES;
    [self refresh];
    return YES;
}

#pragma mark - The keyboard

/* Which parts are stops Tab reaches now: a list always, a field that can be
 * edited always, a control only while macOS's Keyboard navigation is on, and
 * never a shown or disabled part or one that refuses it. Read at each Tab, as
 * the setting has no notification. */
- (bool *)reachable {
    int n = (int)_parts.count;
    bool *reachable = malloc(sizeof *reachable * (size_t)(n > 0 ? n : 1));
    BOOL access = _view.fullKeyboardAccess;
    for (int i = 0; i < n; i++) {
        SlakPart *part = _parts[(NSUInteger)i];
        reachable[i] = part.kind != SlakPartShown && part.enabled && !part.refusesFirstResponder &&
                       slak_stop_reachable(stop_kind(part), access) &&
                       (part.kind != SlakPartField || (takes_editor(part) && !part.fieldLook.read_only && self.container));
    }
    return reachable;
}

- (int)stepFrom:(int)stop backward:(BOOL)backward {
    bool *reachable = [self reachable];
    int next = slak_focus_step_among(stop, reachable, (int)_parts.count, backward);
    free(reachable);
    return next;
}

- (int)mark {
    SlakPart *part = self.keyPart;
    return part.kind == SlakPartSelectOne ? part.keyMark : -1;
}

/* The keyboard is on part `stop`. A segmented control's mark stays where it
 * was (R28). */
- (void)moveToStop:(int)stop {
    _stop = stop;
}

- (BOOL)slakViewKeyboardIsOnList:(SlakView *)view {
    (void)view;
    SlakPart *part = self.keyPart;
    /* An empty table passes every key up, its arrows included (R34). */
    return part.kind == SlakPartList && part.enabled && part.count > 0;
}

- (BOOL)slakViewEndsSearch:(SlakView *)view {
    (void)view;
    SlakPart *list = self.keyPart;
    if (list.kind != SlakPartList || !list.enabled ||
        !slak_type_select_extends(list.searchString != nil, list.searchLast, [self uptime])) {
        return NO;
    }
    list.searchString = nil;
    list.searchFailed = NO;
    return YES;
}

- (BOOL)slakViewHasKeyStop:(SlakView *)view {
    (void)view;
    return [self stepFrom:-1 backward:NO] >= 0;
}

- (void)slakView:(SlakView *)view focusEnteredBackward:(BOOL)backward byKeyboard:(BOOL)byKeyboard {
    (void)view;
    _byKeyboard = byKeyboard;
    if (byKeyboard) {
        [self arriveAtStop:[self stepFrom:-1 backward:backward]];
    }
    [self refresh];
}

/* The keyboard comes to part `stop` by a key, and into its text if it is a
 * field, everything selected (R38-tab). */
- (void)arriveAtStop:(int)stop {
    [self moveToStop:stop];
    if (self.keyPart.kind == SlakPartField) {
        [self beginEditing:self.keyPart];
    }
}

- (void)slakViewOpenedOnIt:(SlakView *)view {
    (void)view;
    if (_stop < 0) {
        [self arriveAtStop:[self stepFrom:-1 backward:NO]];
        _byKeyboard = NO;
        [self refresh];
    }
}

- (void)slakViewFocusLeft:(SlakView *)view {
    (void)view;
    _focusSpot = 0;
    [self refresh];
}

- (BOOL)slakView:(SlakView *)view tabBackward:(BOOL)backward {
    (void)view;
    int next = [self stepFrom:_stop backward:backward];
    if (next < 0) {
        return NO;
    }
    _byKeyboard = YES;
    [self arriveAtStop:next];
    [self refresh];
    return YES;
}

/* A part a key pressed shows its pressed look for a tenth of a second from
 * the last press, held down or not, as a native button's `performClick:`
 * does. */
- (void)showKeyPress:(int)part {
    _keyPressed = part;
    NSUInteger press = ++_keyPressCount;
    __weak SlakSurface *weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(SLAK_KEY_PRESS_SECONDS * NSEC_PER_SEC)),
                   dispatch_get_main_queue(), ^{
                     SlakSurface *s = weakSelf;
                     if (s && s->_keyPressCount == press) {
                         s->_keyPressed = -1;
                         [s refresh];
                     }
                   });
}

/* Scrolls the least that shows row `row` whole, when the view is what its
 * scroll view scrolls, by the view's own `scrollRectToVisible:`, so the
 * clip view and its notifications see the move as they see any other. */
- (void)reveal:(SlakPart *)part row:(int)row {
    if (!_view.documentScrollView || row < 0) {
        return;
    }
    slim_rect r = [self boxOf:part row:row];
    [_view scrollRectToVisible:NSMakeRect(r.x, r.y, r.w, r.h)];
}

/* A command a key became, on the stop that holds the keyboard. Every one
 * repeats as the key does. A list takes its arrows and ⌥Up and ⌥Down, and
 * its selection follows its cursor; Home, End and the page keys are the
 * scroll view's. A segmented control's arrows move its mark, and Space
 * selects the marked segment. Space reaches the surface as the window's
 * performClick:, which acts on the rest and does nothing on a list. */
- (BOOL)slakView:(SlakView *)view command:(slak_command)command {
    (void)view;
    if (_stop < 0) {
        /* The view holds the keyboard and no part does yet, as when the
         * window made it first responder: the key goes to the first stop,
         * as a table made first responder answers its arrows. A field is not
         * begun by a command. */
        int first = [self stepFrom:-1 backward:NO];
        if (first >= 0 && _parts[(NSUInteger)first].kind == SlakPartField) {
            return NO;
        }
        [self moveToStop:first];
    }
    SlakPart *part = self.keyPart;
    if (!part || !part.enabled) {
        return NO;
    }
    switch (part.kind) {
    case SlakPartList:
        if (part.count == 0 && command != SLAK_COMMAND_ACTIVATE) {
            /* An empty table passes every key up (R34). */
            return NO;
        }
        if (command == SLAK_COMMAND_UP || command == SLAK_COMMAND_DOWN || command == SLAK_COMMAND_FIRST_ROW ||
            command == SLAK_COMMAND_LAST_ROW) {
            int row = slak_list_command(part.selected, part.count, command);
            /* An arrow ends a type-select in progress, as the table's does. */
            part.searchString = nil;
            /* A key moves the selection as a click does, asking and telling
             * the delegate, and sends no action, as a table's arrows do. */
            if ([self select:row inList:part]) {
                [self reveal:part row:row];
            }
        } else if (command != SLAK_COMMAND_ACTIVATE) {
            /* Any other command passes. Activation, the window's
             * performClick: for a Space, falls through, taken,
             * and does nothing: a table's performClick: sends no action and
             * asks nothing (R8). */
            return NO;
        }
        break;
    case SlakPartSelectOne:
        if (command == SLAK_COMMAND_LEFT || command == SLAK_COMMAND_RIGHT) {
            part.keyMark = slak_segment_mark(part.keyMark, part.count, command);
        } else if (command == SLAK_COMMAND_ACTIVATE) {
            [self activate:part row:-1 segment:part.keyMark clicks:1];
            if (part.showsKeyPress) {
                [self showKeyPress:_stop];
            }
        } else {
            return NO;
        }
        break;
    case SlakPartMomentary:
    case SlakPartToggle:
        if (command != SLAK_COMMAND_ACTIVATE) {
            return NO;
        }
        [self activate:part row:-1 segment:-1 clicks:1];
        if (part.showsKeyPress) {
            [self showKeyPress:_stop];
        }
        break;
    case SlakPartPopup:
        if (command != SLAK_COMMAND_ACTIVATE && command != SLAK_COMMAND_DOWN) {
            return NO;
        }
        /* Its mark shows beneath the menu, and stays when the menu goes. */
        _byKeyboard = YES;
        return [self openPopup:part press:nil];
    case SlakPartShown:
    case SlakPartField:
        return NO;
    }
    _byKeyboard = YES;
    [self refresh];
    return YES;
}

#pragma mark - Rows by key

- (slim_id)itemIdOfRow:(int)row inList:(SlakPart *)list {
    return slim_id_index(list.partId, slak_row_keys_key(&list->_rowKeys, row));
}

/* The data source's count, asked once; none without a data source. */
- (int)askCountOf:(SlakPart *)list {
    int n = list.dataSource ? [list.dataSource numberOfRowsInSlakList:list] : 0;
    return n < 0 ? 0 : n;
}

/* The first row measured gives the list's row height, unless the host set
 * one, and where the rows start, once the list has a row to measure. */
- (void)measureRowsOf:(SlakPart *)list {
    if (list.rowHeight > 0 || list.count == 0) {
        return;
    }
    slim_rect row = [self measure:list row:0 at:list.origin];
    [list takeRowHeight:row.h];
    slim_rect b = list.box;
    list.box = (slim_rect){b.x, row.y, b.w, b.h};
}

/* Row `row`'s height asked of a delegate that answers it, and kept. */
- (void)askHeightOfRow:(int)row inList:(SlakPart *)list {
    id<SlakListDelegate> delegate = list.delegate;
    if ([delegate respondsToSelector:@selector(slakList:heightOfRow:)]) {
        slak_row_heights_set(&list->_rowHeights, row, [delegate slakList:list heightOfRow:row]);
    }
}

- (void)noteHeightsOfRows:(NSIndexSet *)rows inList:(SlakPart *)list {
    __block BOOL asked = NO;
    [rows enumerateIndexesUsingBlock:^(NSUInteger i, BOOL *stop) {
      (void)stop;
      if (i < (NSUInteger)list->_rowHeights.count) {
          [self askHeightOfRow:(int)i inList:list];
          asked = YES;
      }
    }];
    if (asked) {
        /* The rows below move to their places over the table's 0.2 s, as
         * the table moves them when a height is noted (R36). */
        SlakRowMotion *motion = [SlakRowMotion new];
        motion.duration = SlakRowChangeSeconds;
        motion.effect = SlakRowAnimationNone;
        motion.arriving = [NSSet set];
        motion.leaving = [NSSet set];
        NSMutableDictionary<NSNumber *, NSValue *> *from = [NSMutableDictionary dictionary];
        for (SlakRowEntry *entry in _rows.allValues) {
            if (entry.list == list && entry.made && entry.row >= 0) {
                from[@(entry.item.itemId)] = [NSValue valueWithRect:NSRectFromCGRect(entry.item.frame)];
            }
        }
        _motion = motion;
        _motionList = list;
        _motionFrom = from;
        [self rowsChangedIn:list];
        _motion = nil;
        _motionList = nil;
        _motionFrom = nil;
    }
}

- (void)reloadList:(SlakPart *)list {
    /* The table's order (R35): every row the view holds is let go first,
     * each told at the row it had; then the count is asked; and the new
     * rows are made at the next layout, after the reload has returned. */
    if (!_itemsStale) {
        _withheld = list;
        [_view reloadRows];
        _withheld = nil;
    }
    int n = [self askCountOf:list];
    if (!slak_row_keys_reset(&list->_rowKeys, n) || !slak_row_heights_reset(&list->_rowHeights, n)) {
        return;
    }
    /* Every row's height is asked, once, after the count (R36). */
    for (int row = 0; row < n; row++) {
        [self askHeightOfRow:row inList:list];
    }
    /* Every row is new: no field stands in one, and none of the old rows'
     * layers stands for one. */
    for (SlakPart *part in _parts) {
        if (part.list == list) {
            [part takeRow:-1];
        }
    }
    for (SlakRowEntry *entry in _rows.allValues) {
        if (entry.list == list && entry.row >= 0) {
            entry.reloaded = YES;
            entry.formerRow = entry.row;
            entry.row = -1;
        }
    }
    _placeAtLayout = YES;
    [self rowsChangedIn:list];
    _placeAtLayout = NO;
}

- (void)noteCountOfList:(SlakPart *)list {
    int n = [self askCountOf:list];
    /* Rows that stay keep their heights; only a new row's is asked, where
     * the header says all are thrown away (R36). */
    while (list->_rowKeys.count < n && slak_row_keys_insert(&list->_rowKeys, list->_rowKeys.count) != UINT32_MAX) {
        int row = list->_rowHeights.count;
        slak_row_heights_insert(&list->_rowHeights, row, -1);
        [self askHeightOfRow:row inList:list];
    }
    while (list->_rowKeys.count > n) {
        slak_row_keys_remove(&list->_rowKeys, list->_rowKeys.count - 1);
        slak_row_heights_remove(&list->_rowHeights, list->_rowHeights.count - 1);
    }
    [self rowsChangedIn:list];
}

/* One change to the keys, and every index that follows a row carried
 * through it: the selection, the row a press in flight is on, and a held
 * search's place. A removed selected row leaves nothing selected, and a
 * held search takes its place to go on from. NO when the change is out of
 * range and nothing moved. */
- (BOOL)apply:(slak_row_change)change at:(int)a to:(int)b inList:(SlakPart *)list pressRow:(int *)pressRow
    removedSelected:(BOOL *)removedSelected {
    slak_row_keys *rk = &list->_rowKeys;
    bool moved = change == SLAK_ROW_INSERT   ? slak_row_keys_insert(rk, a) != UINT32_MAX
                 : change == SLAK_ROW_REMOVE ? slak_row_keys_remove(rk, a)
                                             : a != b && slak_row_keys_move(rk, a, b);
    if (!moved) {
        return NO;
    }
    /* A row's height follows it: an inserted row's is asked at its place,
     * a moved row's at its new index, and a removed row's goes unasked
     * (R36). */
    slak_row_heights *rh = &list->_rowHeights;
    if (change == SLAK_ROW_INSERT) {
        slak_row_heights_insert(rh, a, -1);
        [self askHeightOfRow:a inList:list];
    } else if (change == SLAK_ROW_REMOVE) {
        slak_row_heights_remove(rh, a);
    } else {
        slak_row_heights_move(rh, a, b);
        [self askHeightOfRow:b inList:list];
    }
    /* The rows the view holds follow theirs, a removed one to -1, and so does
     * a field standing in one. */
    for (SlakRowEntry *entry in _rows.allValues) {
        if (entry.list == list && entry.row >= 0) {
            entry.row = slak_row_index_after(change, a, b, entry.row);
        }
    }
    for (SlakPart *part in _parts) {
        if (part.list == list && part.row >= 0) {
            [part takeRow:slak_row_index_after(change, a, b, part.row)];
        }
    }
    if (*pressRow >= 0) {
        int row = slak_row_index_after(change, a, b, *pressRow);
        *pressRow = row < 0 ? a : row;
    }
    if (list.selected >= 0) {
        int row = slak_row_index_after(change, a, b, list.selected);
        if (row < 0) {
            *removedSelected = YES;
        }
        list.selected = row;
    }
    return YES;
}

- (void)changeList:(SlakPart *)list
                by:(slak_row_change)change
              rows:(NSIndexSet *)rows
                to:(int)to
         animation:(SlakRowAnimation)animation {
    int target = slak_press_target(&_press);
    SlakElement held = _press.down && target >= 0 ? [self element:target] : (SlakElement){-1, -1};
    BOOL pressed = held.part >= 0 && _parts[(NSUInteger)held.part] == list;
    int pressRow = pressed ? held.row : -1;
    /* A press a verb earlier in the pair carried is where that verb left
     * it, the press itself not yet moved. */
    if (list.owesPlace) {
        pressed = list.owedPressRow >= 0;
        pressRow = list.owedPressRow;
    } else if (list.updateDepth > 0) {
        list.owedHeld = held;
    }
    /* A move always animates, as the table's does; an insert and a remove
     * by their option, and not at all under none (R37). Where each row the
     * view holds stands now is where its motion starts. */
    SlakRowMotion *motion = nil;
    NSMutableSet<NSNumber *> *arriving = [NSMutableSet set], *leaving = [NSMutableSet set];
    NSMutableDictionary<NSNumber *, NSValue *> *from = [NSMutableDictionary dictionary];
    {
        /* Under none the motion has no duration: nothing animates, and a
         * row pushed out of sight is still held until the change is over. */
        motion = [SlakRowMotion new];
        motion.duration = change == SLAK_ROW_MOVE ? SlakRowMoveSeconds
                          : animation == SlakRowAnimationNone ? 0 : SlakRowChangeSeconds;
        motion.effect = change == SLAK_ROW_MOVE ? SlakRowAnimationNone : animation;
        for (SlakRowEntry *entry in _rows.allValues) {
            if (entry.list == list && entry.made && entry.row >= 0) {
                from[@(entry.item.itemId)] = [NSValue valueWithRect:NSRectFromCGRect(entry.item.frame)];
            }
        }
    }
    __block BOOL changed = NO, removedSelected = NO;
    __block int row = pressRow;
    void (^each)(NSUInteger, BOOL *) = ^(NSUInteger i, BOOL *stop) {
      (void)stop;
      if (i > INT_MAX) {
          return;
      }
      if (motion && change == SLAK_ROW_REMOVE && i < (NSUInteger)list->_rowKeys.count) {
          [leaving addObject:@([self itemIdOfRow:(int)i inList:list])];
      }
      if ([self apply:change at:(int)i to:to inList:list pressRow:&row removedSelected:&removedSelected]) {
          changed = YES;
          if (motion && change == SLAK_ROW_INSERT) {
              [arriving addObject:@([self itemIdOfRow:(int)i inList:list])];
          }
      }
    };
    /* An insert's indexes are the rows' places once all are in, so they go
     * in from the lowest; a remove's are the rows as they stand, so they go
     * from the highest, each leaving the others where they were. */
    [rows enumerateIndexesWithOptions:change == SLAK_ROW_REMOVE ? NSEnumerationReverse : 0 usingBlock:each];
    if (!changed) {
        return;
    }
    motion.arriving = arriving;
    motion.leaving = leaving;
    if (list.updateDepth > 0) {
        /* Inside a pair the keys, the selection, the count and the press
         * follow each verb at once, and the rows are placed, with every
         * verb's motion, at the outermost close. */
        list.count = list->_rowKeys.count;
        list.owesPlace = YES;
        list.owedPressRow = pressed ? row : -1;
        if (motion) {
            SlakRowMotion *owed = list.owedMotion;
            if (!owed) {
                owed = [SlakRowMotion new];
                owed.effect = SlakRowAnimationNone;
                owed.arriving = [NSSet set];
                owed.leaving = [NSSet set];
                list.owedMotion = owed;
                list.owedFrom = [from mutableCopy];
            }
            owed.duration = MAX(owed.duration, motion.duration);
            if (motion.effect != SlakRowAnimationNone) {
                owed.effect = motion.effect;
            }
            owed.arriving = [owed.arriving setByAddingObjectsFromSet:arriving];
            owed.leaving = [owed.leaving setByAddingObjectsFromSet:leaving];
        }
        if (removedSelected) {
            list.owesDidChange = YES;
        }
        return;
    }
    _motion = motion;
    _motionList = motion ? list : nil;
    _motionFrom = motion ? from : nil;
    [self rowsChangedIn:list pressRow:pressed ? row : -1];
    _motion = nil;
    _motionList = nil;
    _motionFrom = nil;
    if (removedSelected) {
        if (list.updateDepth > 0) {
            list.owesDidChange = YES;
        } else {
            [self tellChanged:list];
        }
    }
}

- (void)reloadRows:(NSIndexSet *)rows inList:(SlakPart *)list {
    [rows enumerateIndexesUsingBlock:^(NSUInteger i, BOOL *stop) {
      (void)stop;
      if (i < (NSUInteger)list.count) {
          [self->_view updateItem:[self itemIdOfRow:(int)i inList:list]];
      }
    }];
}

- (void)beginUpdatesOfList:(SlakPart *)list {
    list.updateDepth += 1;
}

- (void)endUpdatesOfList:(SlakPart *)list {
    if (list.updateDepth <= 0) {
        return;
    }
    list.updateDepth -= 1;
    if (list.updateDepth == 0 && list.owesPlace) {
        SlakRowMotion *motion = list.owedMotion;
        int pressRow = list.owedPressRow;
        _motion = motion;
        _motionList = motion ? list : nil;
        _motionFrom = motion ? list.owedFrom : nil;
        list.owesPlace = NO;
        list.owedPressRow = -1;
        list.owedMotion = nil;
        list.owedFrom = nil;
        [self rowsChangedIn:list pressRow:pressRow held:list.owedHeld];
        _motion = nil;
        _motionList = nil;
        _motionFrom = nil;
    }
    if (list.updateDepth == 0 && list.owesDidChange) {
        list.owesDidChange = NO;
        [self tellChanged:list];
    }
}

/* The tick a press's loop reaches with the pointer still: a list whose rows
 * changed under the press is told is-changing then, with its selection as
 * the change left it, as the table tells it (R35). The row under the
 * pointer is not selected for it. */
- (void)slakViewPressTicked:(SlakView *)view {
    (void)view;
    SlakPart *list = _owedPressChanging;
    _owedPressChanging = nil;
    if (list) {
        [self tellChanging:list];
    }
}

/* The list's count and box follow its keys, and the parts' elements are
 * numbered again. The view is asked for the rows near what is seen again,
 * under the rows' keys, so it keeps the state and the layer of every row
 * that stayed, moves each layer to its row's frame, draws only a row whose
 * list changed, drops a row removed or pushed out of sight and makes one
 * brought into it. */
- (void)rowsChangedIn:(SlakPart *)list {
    [self rowsChangedIn:list pressRow:-1];
}

/* As above; `pressRow`, when not -1, is the row a press in flight on the
 * list now stands on, which the press follows, and the list is owed
 * is-changing at the press's next tick. */
- (void)rowsChangedIn:(SlakPart *)list pressRow:(int)pressRow {
    /* The part a press is down on, and its row, so the press is found again
     * once the elements are laid out anew. */
    int pressed = slak_press_target(&_press);
    SlakElement held = _press.down && pressed >= 0 ? [self element:pressed] : (SlakElement){-1, -1};
    [self rowsChangedIn:list pressRow:pressRow held:held];
}

/* As above, with the part and row the press was down on read beforehand,
 * as a pair reads them at its first verb. */
- (void)rowsChangedIn:(SlakPart *)list pressRow:(int)pressRow held:(SlakElement)held {
    int pressedPart = held.part;
    int pressedRow = held.row;
    /* Whether the pointer is over the part a press is down on, which a
     * change of rows does not move it onto or off. */
    bool pressOver = _press.over;
    list.count = list->_rowKeys.count;
    /* Rows dropped off the end are gone. */
    for (SlakRowEntry *entry in _rows.allValues) {
        if (entry.list == list && entry.row >= list.count) {
            entry.row = -1;
        }
    }
    /* A selection past the last row is let go, as no row holds it. */
    if (list.selected >= list.count) {
        list.selected = -1;
    }
    [self measureRowsOf:list];
    slim_rect b = list.box;
    list.box = (slim_rect){b.x, b.y, b.w, (float)slak_row_heights_top(&list->_rowHeights, list.count)};
    int e = 0;
    for (SlakPart *part in _parts) {
        part.element = e;
        e += element_count(part);
    }
    _elementCount = e;
    [self standFieldsOf:list];
    if (pressedPart >= 0) {
        /* A press follows its part, and a press on this list its row: the
         * row the change carried it to, or the nearest that is left. */
        SlakPart *part = _parts[(NSUInteger)pressedPart];
        int row = -1;
        if (part == list) {
            row = pressRow >= 0 ? pressRow : pressedRow;
            row = row < list.count ? row : list.count - 1;
            if (pressRow >= 0) {
                _owedPressChanging = list;
            }
        }
        if (part != list || row >= 0) {
            int e = part.element + (part == list ? row : pressedRow < 0 ? 0 : pressedRow);
            slak_press_retarget(&_press, e);
            if (part != list) {
                /* A press on another part keeps the pointer where it was,
                 * over its part or off it: dragged off, the part is not
                 * drawn pressed until the pointer comes back. */
                _press.over = pressOver;
                _hovered = pressOver ? e : -1;
            } else {
                _hovered = e;
            }
        } else {
            /* The list a press was on has no row left to hold it. */
            slak_press_cancel(&_press);
            _hovered = -1;
        }
    } else {
        /* Rows moved under a still pointer: hover is found again. */
        _hovered = -1;
        [self findHover];
    }
    _view.needsLayout = YES;
    if (!_itemsStale && !_placeAtLayout) {
        if (_motion) {
            [_view reloadRowsWithMotion:_motion];
        } else {
            [_view reloadRows];
        }
    }
    [self refresh];
    if (_hasTooltips) {
        [SlakTooltips.shared spotsChanged:self];
        [self findTooltip];
    }
    if (_editedField.list == list && _editedField.row < 0) {
        /* The rows are not placed until the next layout, and the row edited
         * is gone now. */
        [self.container placeEditorOver:0];
    }
}

#pragma mark - Rows near what is seen

/* The rows of each list whose boxes meet `rect`, under their keys: an entry
 * kept for each, the one the row had if it had one. Entries offered before
 * and never made are forgotten first. */
- (NSArray<SlakItem *> *)slakView:(SlakView *)view rowItemsIn:(CGRect)rect {
    (void)view;
    for (NSNumber *key in _rows.allKeys) {
        if (!_rows[key].made) {
            [_rows removeObjectForKey:key];
        }
    }
    NSMutableArray<SlakItem *> *items = [NSMutableArray array];
    for (SlakPart *list in _parts) {
        if (list.kind != SlakPartList || list == _withheld || list.count == 0 || list.box.h <= 0) {
            continue;
        }
        slim_rect b = list.box;
        double minY = CGRectGetMinY(rect) - b.y, maxY = CGRectGetMaxY(rect) - b.y;
        if (maxY <= 0 || minY >= b.h) {
            continue;
        }
        /* The rows from the one `rect` starts in to the last that starts
         * above its end. */
        slak_row_heights *rh = &list->_rowHeights;
        int first = slak_row_heights_row_at(rh, minY);
        int last = slak_row_heights_row_at(rh, maxY);
        if (last > first && slak_row_heights_top(rh, last) >= maxY) {
            last -= 1;
        }
        BOOL moving = list == _motionList;
        /* Under a motion, the rows it moves and the rows it brings in. */
        NSMutableArray<SlakRowEntry *> *kept = [NSMutableArray array], *arrived = [NSMutableArray array];
        for (int row = first; row <= last; row++) {
            slim_id itemId = [self itemIdOfRow:row inList:list];
            SlakRowEntry *entry = _rows[@(itemId)];
            entry.row = row;
            if (moving) {
                [(entry && _motionFrom[@(itemId)] ? kept : arrived) addObject:entry ?: (id)@(row)];
            }
            if (!entry) {
                /* A new row is drawn with the look it has now; a kept one
                 * keeps the look it was drawn with, for `refresh` to
                 * compare. */
                entry = [SlakRowEntry new];
                entry.list = list;
                entry.row = row;
                entry.item = [self newRowItem:itemId];
                entry.drawn = [self lookOf:list.element + row];
                _rows[@(itemId)] = entry;
            }
            entry.item.frame = [self frameOf:list.element + row];
            [items addObject:entry.item];
        }
        if (moving) {
            [self offerHeldRowsOf:list from:first to:last into:items];
            [self arriveFromNeighbours:list kept:kept arrived:arrived];
        }
    }
    return items;
}

/* Under a motion, the rows the view held that the change carried out of
 * `first` to `last` are offered still, at their new places, so they move
 * there with the rest and are let go only as the motion ends, as the table
 * keeps a row view pushed out of view until its animation ends (R35). */
- (void)offerHeldRowsOf:(SlakPart *)list from:(int)first to:(int)last into:(NSMutableArray<SlakItem *> *)items {
    for (SlakRowEntry *entry in _rows.allValues) {
        if (entry.list != list || !entry.made || entry.row < 0 || (entry.row >= first && entry.row <= last)) {
            continue;
        }
        entry.item.frame = [self frameOf:list.element + entry.row];
        [items addObject:entry.item];
    }
}

/* A row the change brings into what is seen, and did not insert, starts
 * where it stood, which is its place less the distance the nearest row the
 * view held moved, so it comes in with its neighbours. */
- (void)arriveFromNeighbours:(SlakPart *)list kept:(NSArray<SlakRowEntry *> *)kept arrived:(NSArray *)arrived {
    if (kept.count == 0 || arrived.count == 0) {
        return;
    }
    NSMutableDictionary<NSNumber *, NSValue *> *from = [_motion.arriveFrom mutableCopy] ?: [NSMutableDictionary dictionary];
    for (id each in arrived) {
        int row = [each isKindOfClass:NSNumber.class] ? [each intValue] : ((SlakRowEntry *)each).row;
        slim_id itemId = [self itemIdOfRow:row inList:list];
        if ([_motion.arriving containsObject:@(itemId)]) {
            continue;
        }
        SlakRowEntry *nearest = nil;
        for (SlakRowEntry *entry in kept) {
            if (!nearest || abs(entry.row - row) < abs(nearest.row - row)) {
                nearest = entry;
            }
        }
        CGRect was = _motionFrom[@(nearest.item.itemId)].rectValue;
        CGFloat dy = nearest.item.frame.origin.y - was.origin.y;
        CGRect frame = [self frameOf:list.element + row];
        from[@(itemId)] = [NSValue valueWithRect:NSRectFromCGRect(CGRectOffset(frame, 0, -dy))];
    }
    _motion.arriveFrom = from;
}

- (void)slakView:(SlakView *)view madeRowItem:(SlakItem *)item {
    (void)view;
    SlakRowEntry *entry = _rows[@(item.itemId)];
    if (!entry) {
        return;
    }
    entry.made = YES;
    id<SlakListDelegate> delegate = entry.list.delegate;
    if ([delegate respondsToSelector:@selector(slakList:didAddRow:)]) {
        [delegate slakList:entry.list didAddRow:entry.row];
    }
}

/* A row dropped: one removed from its list is told at -1, as the table
 * tells a removed row's view. */
- (void)slakView:(SlakView *)view droppedRowItem:(SlakItem *)item {
    (void)view;
    NSNumber *key = @(item.itemId);
    SlakRowEntry *entry = _rows[key];
    if (!entry) {
        return;
    }
    [_rows removeObjectForKey:key];
    id<SlakListDelegate> delegate = entry.list.delegate;
    if (entry.made && [delegate respondsToSelector:@selector(slakList:didRemoveRow:)]) {
        [delegate slakList:entry.list didRemoveRow:entry.reloaded ? entry.formerRow : entry.row];
    }
}

@end
