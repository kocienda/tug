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
#import "slak_trace.h"

#include <stdlib.h>
#include <string.h>

#include "slak_input.h"

@interface SlakPart ()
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
@end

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
    }
    return self;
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

/* An element: a part, or one row of a list. */
typedef struct {
    int part;
    int row;
} SlakElement;

static bool looks_equal(SlakLook a, SlakLook b) {
    return a.pointer == b.pointer && a.enabled == b.enabled && a.on == b.on && a.selected == b.selected &&
           a.hovered == b.hovered && a.pressed == b.pressed && a.row == b.row &&
           a.emphasized == b.emphasized;
}

@implementation SlakSurface {
    NSMutableArray<SlakPart *> *_parts;
    SlakElement *_elements;
    /* The look each element's item was last refreshed with. */
    SlakLook *_drawn;
    int _elementCount, _elementCapacity;
    /* The items, one per element, then the ring and the caret. */
    NSArray<SlakItem *> *_items;
    BOOL _itemsStale;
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
    slak_press _press;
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
}

- (instancetype)initWithView:(SlakView *)view root:(slim_id)root {
    if ((self = [super init])) {
        _view = view;
        _view.input = self;
        _parts = [NSMutableArray array];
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
        _reduceMotion = view.reduceMotion;
    }
    return self;
}

- (void)dealloc {
    slim_dl_free(&_scratch);
    free(_elements);
    free(_drawn);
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
                      .emphasized = _lit.emphasized};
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
    int need = _elementCount + element_count(part);
    if (need > _elementCapacity) {
        _elementCapacity = need * 2;
        _elements = realloc(_elements, sizeof *_elements * (size_t)_elementCapacity);
        _drawn = realloc(_drawn, sizeof *_drawn * (size_t)_elementCapacity);
    }
    int index = (int)_parts.count;
    part.element = _elementCount;
    for (int i = 0; i < element_count(part); i++) {
        _elements[_elementCount + i] = (SlakElement){index, part.kind == SlakPartList ? i : -1};
    }
    _elementCount = need;
    [_parts addObject:part];
    _itemsStale = YES;
    _view.needsLayout = YES;
}

- (slim_rect)measure:(SlakPart *)part row:(int)row at:(slim_point)origin {
    slim_dl_reset(&_scratch);
    slim_id itemId = row < 0 ? part.partId : slim_id_index(part.partId, (uint32_t)row);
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

- (SlakPart *)addList:(int)count
                   id:(slim_id)partId
                   at:(slim_point)origin
                width:(float)width
                 draw:(SlakPartDraw)draw {
    SlakPart *part = [self newPart:SlakPartList id:partId at:origin draw:draw];
    part.count = count;
    if (count > 0) {
        slim_rect row = [self measure:part row:0 at:origin];
        part.box = (slim_rect){origin.x, row.y, width, row.h * (float)count};
    } else {
        /* An empty list has no row to measure: its box is its width at its
         * origin, and nothing tall (R34). */
        part.box = (slim_rect){origin.x, origin.y, width, 0};
    }
    [self append:part];
    return part;
}

- (void)remeasure:(SlakPart *)part {
    if (part.kind == SlakPartList) {
        return;
    }
    part.box = [self measure:part row:-1 at:part.origin];
    _view.needsLayout = YES;
    if (_itemsStale) {
        return;
    }
    SlakItem *item = _items[(NSUInteger)part.element];
    item.frame = [self frameOf:part.element];
    [_view updateItem:item.itemId];
}

- (void)setLayout:(void (^)(SlakSurface *, CGSize))layout {
    _layout = [layout copy];
    _view.needsLayout = YES;
}

- (void)movePart:(SlakPart *)part to:(slim_point)origin {
    float dx = origin.x - part.origin.x, dy = origin.y - part.origin.y;
    if (dx == 0 && dy == 0) {
        return;
    }
    part.origin = origin;
    slim_rect b = part.box;
    part.box = (slim_rect){b.x + dx, b.y + dy, b.w, b.h};
    if (_itemsStale) {
        return;
    }
    for (int i = 0; i < element_count(part); i++) {
        SlakItem *item = _items[(NSUInteger)(part.element + i)];
        item.frame = [self frameOf:part.element + i];
        [_view updateItem:item.itemId];
    }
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
    NSScrollView *scrollView = _view.enclosingScrollView;
    if (!scrollView || scrollView.documentView != _view) {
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
    float h = part.box.h / (float)part.count;
    return (slim_rect){part.box.x, part.box.y + h * (float)row, part.box.w, h};
}

- (slim_rect)boxOf:(SlakPart *)part segment:(int)segment {
    int n = part.count > 0 ? part.count : 1;
    slim_rect b = part.box;
    return (slim_rect){b.x + b.w * (float)segment / (float)n, b.y, b.w / (float)n, b.h};
}

#pragma mark - Items

- (slim_id)itemIdOf:(int)e {
    SlakPart *part = _parts[(NSUInteger)_elements[e].part];
    int row = _elements[e].row;
    return row < 0 ? part.partId : slim_id_index(part.partId, (uint32_t)row);
}

/* An element's item frame: its box with room around it. A row is flush
 * with its neighbours and casts nothing, so it takes no margin and the rows
 * tile without overlapping. */
- (CGRect)frameOf:(int)e {
    SlakPart *part = _parts[(NSUInteger)_elements[e].part];
    slim_rect b = [self boxOf:part row:_elements[e].row];
    float m = part.kind == SlakPartList ? 0 : _margin;
    return CGRectMake(b.x - m, b.y - m, b.w + 2 * m, b.h + 2 * m);
}

- (SlakLook)lookOf:(int)e {
    SlakPart *part = _parts[(NSUInteger)_elements[e].part];
    SlakLook look = [self restLookOf:part row:_elements[e].row];
    if (!part.enabled) {
        return look;
    }
    look.pointer = slak_pointer_state(e, _hovered, slak_press_target(&_press));
    if (_elements[e].part == _keyPressed) {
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
    if (part.kind == SlakPartSelectOne && _elements[e].part == _keyPressed) {
        look.pressed = part.keyMark;
    }
    return look;
}

- (void)buildItems {
    NSMutableArray<SlakItem *> *items = [NSMutableArray arrayWithCapacity:(NSUInteger)_elementCount + 2];
    __weak SlakSurface *weakSelf = self;
    for (int e = 0; e < _elementCount; e++) {
        CGRect frame = [self frameOf:e];
        [items addObject:[[SlakItem alloc] initWithId:[self itemIdOf:e]
                                                frame:frame
                                                build:^(slim_display_list *list, float w, float h) {
                                                  (void)w, (void)h;
                                                  [weakSelf drawElement:e into:list];
                                                }]];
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
    _items = items;
}

/* Draws element `e` into its item's list, whose origin is the item's top
 * left. */
- (void)drawElement:(int)e into:(slim_display_list *)list {
    if (e >= _elementCount) {
        return;
    }
    SlakPart *part = _parts[(NSUInteger)_elements[e].part];
    int row = _elements[e].row;
    CGRect frame = [self frameOf:e];
    slim_point origin = part.origin;
    if (row >= 0) {
        origin.y = [self boxOf:part row:row].y;
    }
    slim_point local = {origin.x - (float)frame.origin.x, origin.y - (float)frame.origin.y};
    part.draw(list, [self itemIdOf:e], local, [self lookOf:e]);
}

- (void)refresh {
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    if (_itemsStale) {
        _itemsStale = NO;
        [self buildItems];
        for (int e = 0; e < _elementCount; e++) {
            _drawn[e] = [self lookOf:e];
        }
        [self placeMarks];
        _view.items = _items;
    } else {
        for (int e = 0; e < _elementCount; e++) {
            SlakLook look = [self lookOf:e];
            if (!looks_equal(look, _drawn[e])) {
                _drawn[e] = look;
                [_view updateItem:_items[(NSUInteger)e].itemId];
            }
        }
        [self placeMarks];
        [_view updateItem:_ringId];
        [_view updateItem:_caretId];
    }
    [_view layerForItem:_ringId].hidden = !_ringShown;
    [_view layerForItem:_caretId].hidden = !_caretShown;
    [CATransaction commit];
}

/* Puts the keyboard's mark where the stop is, while the keyboard put it
 * there and the view holds the keyboard, and takes it away otherwise: a
 * ring round a control, round its marked segment on a segmented control,
 * and a caret on a list's cursor row. With nothing selected the caret
 * stands on the first row, where Down will land. */
- (void)placeMarks {
    SlakItem *ring = _items[_items.count - 2];
    SlakItem *caret = _items[_items.count - 1];
    CGRect ringFrame = CGRectZero, caretFrame = CGRectZero;
    SlakPart *part = self.keyPart;
    if (part && part.enabled && _byKeyboard && _lit.keyboard) {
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
    return e >= 0 && e < _elementCount ? _parts[(NSUInteger)_elements[e].part] : nil;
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

/* The element under `point`, and the segment under it on a segmented
 * control, or -1. A shown part and a disabled part take no pointer. */
- (int)elementAt:(NSPoint)point segment:(int *)segment {
    *segment = -1;
    int n = (int)_parts.count;
    slim_rect *boxes = malloc(sizeof *boxes * (size_t)(n > 0 ? n : 1));
    for (int i = 0; i < n; i++) {
        boxes[i] = _parts[(NSUInteger)i].box;
    }
    slim_point p = {(float)point.x, (float)point.y};
    int hit = slak_hit_index(boxes, n, p);
    free(boxes);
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
        if (pressed < 0 || _elements[pressed].part != hit) {
            return -1;
        }
    }
    if (part.kind == SlakPartList) {
        int row = (int)floorf((p.y - part.box.y) / (part.box.h / (float)part.count));
        row = row < 0 ? 0 : row >= part.count ? part.count - 1 : row;
        return part.element + row;
    }
    if (part.kind == SlakPartSelectOne) {
        int i = (int)floorf((p.x - part.box.x) / part.box.w * (float)part.count);
        *segment = i < 0 ? 0 : i >= part.count ? part.count - 1 : i;
    }
    return part.element;
}

- (void)slakView:(SlakView *)view mouse:(SlakMousePhase)phase at:(NSPoint)point {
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
        int row = slak_list_row_at((float)point.y - pressedList.box.y,
                                   pressedList.box.h / (float)pressedList.count, pressedList.count);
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
            if (slak_click_takes_keyboard(part.kind == SlakPartList ? SLAK_STOP_LIST : SLAK_STOP_CONTROL)) {
                [self moveToStop:_elements[hit].part];
                _byKeyboard = NO;
            }
            /* A table selects the row a press lands on at the press, inside
             * its `mouseDown:`, telling is-changing then, and tells
             * did-change at the release, before its action (R27). */
            if (part.kind == SlakPartList) {
                if ([self ask:_elements[hit].row inList:part]) {
                    part.selected = _elements[hit].row;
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
        [self tellChangedByPress];
    } else if (phase == SlakMouseUp) {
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
            [self activate:part row:_elements[target].row segment:_segmentHovered clicks:_press.click_count];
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
    if (!_press.down && was.pointer != _lit.pointer) {
        [self findHover];
    }
    if (_items) {
        [self refresh];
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
    slak_type_select_range(extending, list.selected, list.searchStop, list.count, &from, &to);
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
    if (row != list.selected) {
        [self change:row inList:list changing:NO];
        [self reveal:list row:row];
    }
    _byKeyboard = YES;
    [self refresh];
    return YES;
}

#pragma mark - The keyboard

/* Which parts are stops Tab reaches now: a list always, a control only
 * while macOS's Keyboard navigation is on, and never a shown or disabled
 * part. Read at each Tab, as the setting has no notification. */
- (bool *)reachable {
    int n = (int)_parts.count;
    bool *reachable = malloc(sizeof *reachable * (size_t)(n > 0 ? n : 1));
    BOOL access = _view.fullKeyboardAccess;
    for (int i = 0; i < n; i++) {
        SlakPart *part = _parts[(NSUInteger)i];
        reachable[i] = part.kind != SlakPartShown && part.enabled &&
                       slak_stop_reachable(part.kind == SlakPartList ? SLAK_STOP_LIST : SLAK_STOP_CONTROL,
                                           access);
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
        [self moveToStop:[self stepFrom:-1 backward:backward]];
    }
    [self refresh];
}

- (void)slakViewOpenedOnIt:(SlakView *)view {
    (void)view;
    if (_stop < 0) {
        [self moveToStop:[self stepFrom:-1 backward:NO]];
        _byKeyboard = NO;
        [self refresh];
    }
}

- (void)slakViewFocusLeft:(SlakView *)view {
    (void)view;
    [self refresh];
}

- (BOOL)slakView:(SlakView *)view tabBackward:(BOOL)backward {
    (void)view;
    int next = [self stepFrom:_stop backward:backward];
    if (next < 0) {
        return NO;
    }
    [self moveToStop:next];
    _byKeyboard = YES;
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
    NSScrollView *scrollView = _view.enclosingScrollView;
    if (!scrollView || scrollView.documentView != _view || row < 0) {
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
         * as a table made first responder answers its arrows. */
        [self moveToStop:[self stepFrom:-1 backward:NO]];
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
    case SlakPartShown:
        return NO;
    }
    _byKeyboard = YES;
    [self refresh];
    return YES;
}

@end
