/*
 * live.m — the gallery's live page: the primitives in slak views, with the
 * pointer and the keys.
 *
 * Each control and each list row is an item of its own, so a hover redraws
 * the one layer it changes. The focus ring and the list's caret are items
 * too, above the rest: moving one between parts of the same size is a layer
 * move, and hiding one hides its layer, with nothing drawn.
 */
#import "live.h"

#import "slak_parts.h"

#import "SlimFonts.h"

#include "slak_input.h"
#include "slim_components.h"

/* Room around a control's box in its layer, for what it casts past it. */
static const float kMargin = 6;
static const float kGap = 16;
static const float kListWidth = 320;

typedef NS_ENUM(NSInteger, LiveKind) {
    LiveButton,
    LiveToggle,
    LiveSwitch,
    LiveSegments,
    LiveRow,
    LiveChip,
    LiveBadge,
};

/* One drawn part of a surface. */
@interface LivePart : NSObject
@property(nonatomic) LiveKind kind;
@property(nonatomic) slim_id itemId;
/* Where the component was asked to draw, and the box it drew, in the
 * view's points. */
@property(nonatomic) slim_point origin;
@property(nonatomic) slim_rect box;
/* The Tab stop it is, or -1. Every row of a list is the list's one stop. */
@property(nonatomic) int stop;
@property(nonatomic) int row;
@property(nonatomic) const char *label;
@end

@implementation LivePart
@end

static const char *const kSegments[] = {"Day", "Week", "Month"};
static const char *const kRows[] = {"Inbox", "Drafts", "Sent", "Archive",
                                    "Spam", "Trash", "Notes", "Later"};
static const int kRowCount = (int)(sizeof kRows / sizeof kRows[0]);

/* One slak view's surface: its parts, their state, and what the pointer and
 * the keys do to it. */
@interface LiveSurface : NSObject <SlakViewInput>
@property(nonatomic, readonly) SlakView *view;
@end

@implementation LiveSurface {
    const slim_theme *_theme;
    slim_measurer _measurer;
    NSMutableArray<LivePart *> *_parts;
    slim_display_list _scratch;
    int _stopCount;
    slim_id _ringId, _caretId;
    float _ringRadius;
    slim_color _accent;
    /* Parts by index: the one under the pointer and the one a press began
     * on, each -1 for none. */
    int _hovered, _pressed;
    int _segmentHovered;
    /* The Tab stop holding the keyboard, -1 for none, and whether the
     * keyboard put it there, which is when its mark shows. */
    int _stop;
    BOOL _byKeyboard;
    /* What the controls hold. */
    BOOL _pinned, _wrap;
    int _segment, _cursor, _selected, _saves;
    char _savedLabel[32];
}

- (instancetype)initWithTheme:(const slim_theme *)theme frame:(NSRect)frame strip:(BOOL)strip {
    if ((self = [super init])) {
        _theme = theme;
        _measurer = SlimCoreTextMeasurer();
        _parts = [NSMutableArray array];
        slim_dl_init(&_scratch);
        _hovered = _pressed = _segmentHovered = -1;
        _stop = -1;
        _segment = 1;
        _cursor = 0;
        _selected = -1;
        snprintf(_savedLabel, sizeof _savedLabel, "Saved 0");
        _accent = slim_token_color(theme, "tug7-element-global-fill-normal-accent-rest",
                                   slim_rgba(0.2f, 0.5f, 1, 1));
        slim_id root = slim_id_child(slim_id_root(), strip ? "strip" : "live");
        _ringId = slim_id_child(root, "focus-ring");
        _caretId = slim_id_child(root, "focus-caret");
        if (strip) {
            [self layoutStrip:root];
        } else {
            [self layoutPage:root];
        }
        _view = [[SlakView alloc] initWithFrame:frame];
        _view.background = slim_token_color(theme, "tug7-surface-global-primary-normal-default-rest",
                                            slim_rgba(0, 0, 0, 1));
        _view.input = self;
        _view.items = [self items];
        [self refresh];
    }
    return self;
}

- (void)dealloc {
    slim_dl_free(&_scratch);
}

#pragma mark - Layout

- (LivePart *)add:(LiveKind)kind
               id:(slim_id)itemId
            label:(const char *)label
               at:(slim_point)origin
             stop:(int)stop {
    LivePart *part = [LivePart new];
    part.kind = kind;
    part.itemId = itemId;
    part.label = label;
    part.origin = origin;
    part.stop = stop;
    part.row = -1;
    slim_dl_reset(&_scratch);
    part.box = [self draw:part into:&_scratch at:origin];
    [_parts addObject:part];
    if (stop >= _stopCount) {
        _stopCount = stop + 1;
    }
    return part;
}

/* The x after `part`, for the next part on its line. */
static float after(LivePart *part) {
    return part.box.x + part.box.w + kGap;
}

- (void)layoutPage:(slim_id)root {
    float x = 24, y = 24;
    LivePart *p = [self add:LiveButton id:slim_id_child(root, "save") label:"Save" at:(slim_point){x, y} stop:0];
    p = [self add:LiveToggle id:slim_id_child(root, "pin") label:"Pin" at:(slim_point){after(p), y} stop:1];
    p = [self add:LiveSwitch id:slim_id_child(root, "wrap") label:"Wrap lines" at:(slim_point){after(p), y + 4} stop:2];
    y = 76;
    p = [self add:LiveSegments id:slim_id_child(root, "range") label:NULL at:(slim_point){x, y} stop:3];
    p = [self add:LiveChip id:slim_id_child(root, "chip") label:"draft" at:(slim_point){after(p), y + 4} stop:-1];
    [self add:LiveBadge id:slim_id_child(root, "saved") label:_savedLabel at:(slim_point){after(p), y + 4} stop:-1];
    y = 128;
    slim_id list = slim_id_child(root, "list");
    for (int i = 0; i < kRowCount; i++) {
        p = [self add:LiveRow id:slim_id_index(list, (uint32_t)i) label:kRows[i] at:(slim_point){x, y} stop:4];
        /* The row was measured as row -1; it is drawn as its own. */
        p.row = i;
        y = p.box.y + p.box.h;
    }
}

- (void)addParts:(NSMutableString *)lines {
    NSRect list = NSZeroRect;
    for (LivePart *p in _parts) {
        NSRect box = NSMakeRect(p.box.x, p.box.y, p.box.w, p.box.h);
        switch (p.kind) {
        case LiveButton:
            if (strcmp(p.label, "Save") == 0) {
                slak_parts_add(lines, @"button", _view, box);
                slak_parts_add(lines, @"hover", _view, box);
            } else {
                slak_parts_add(lines, @"outside", _view, box);
            }
            break;
        case LiveToggle:
            slak_parts_add(lines, @"toggle", _view, box);
            break;
        case LiveSwitch:
            slak_parts_add(lines, @"switch", _view, box);
            break;
        case LiveSegments:
            for (int i = 0; i < 3; i++) {
                NSRect third = NSMakeRect(box.origin.x + box.size.width * i / 3, box.origin.y,
                                          box.size.width / 3, box.size.height);
                slak_parts_add(lines, [NSString stringWithFormat:@"segment%d", i + 1], _view, third);
            }
            break;
        case LiveRow:
            slak_parts_add(lines, [NSString stringWithFormat:@"row%d", p.row], _view, box);
            list = NSIsEmptyRect(list) ? box : NSUnionRect(list, box);
            break;
        default:
            break;
        }
    }
    if (!NSIsEmptyRect(list)) {
        slak_parts_add(lines, @"list", _view, list);
    }
}

- (void)layoutStrip:(slim_id)root {
    LivePart *p = [self add:LiveButton id:slim_id_child(root, "outside") label:"Outside the view" at:(slim_point){24, 14} stop:0];
    [self add:LiveChip id:slim_id_child(root, "note") label:"a second slak view: Tab comes here and goes back" at:(slim_point){after(p), 18} stop:-1];
}

#pragma mark - Drawing

- (int)indexOf:(LivePart *)part {
    NSUInteger i = [_parts indexOfObjectIdenticalTo:part];
    /* A part being measured is not listed yet, and takes no pointer. */
    return i == NSNotFound ? -1 : (int)i;
}

- (slim_rect)draw:(LivePart *)part into:(slim_display_list *)dl at:(slim_point)origin {
    slim_ui ui;
    slim_ui_init(&ui, _theme, &_measurer);
    int index = [self indexOf:part];
    slim_pointer pointer = slak_pointer_state(index, _hovered, _pressed);
    switch (part.kind) {
    case LiveButton: {
        slim_push_button b = {.label = part.label,
                              .emphasis = SLIM_EMPHASIS_FILLED,
                              .role = SLIM_ROLE_ACCENT,
                              .size = SLIM_SIZE_MD,
                              .pointer = pointer};
        return slim_push_button_draw(dl, &ui, part.itemId, origin, &b);
    }
    case LiveToggle: {
        slim_push_button b = {.label = part.label,
                              .emphasis = SLIM_EMPHASIS_OUTLINED,
                              .role = SLIM_ROLE_ACTION,
                              .size = SLIM_SIZE_MD,
                              .pointer = pointer,
                              .toggle = true,
                              .on = _pinned};
        return slim_push_button_draw(dl, &ui, part.itemId, origin, &b);
    }
    case LiveSwitch: {
        slim_switch s = {.label = part.label, .size = SLIM_SIZE_MD, .on = _wrap, .pointer = pointer};
        return slim_switch_draw(dl, &ui, part.itemId, origin, &s);
    }
    case LiveSegments: {
        slim_segmented_control c = {.items = kSegments,
                                    .count = 3,
                                    .selected = _segment,
                                    .hovered = _pressed < 0 && index == _hovered ? _segmentHovered : -1,
                                    .size = SLIM_SIZE_MD};
        return slim_segmented_control_draw(dl, &ui, part.itemId, origin, &c);
    }
    case LiveRow: {
        slim_list_row r = {.title = part.label,
                           .variant = SLIM_LIST_ROW_FLUSH,
                           .selected = part.row >= 0 && part.row == _selected,
                           .pointer = pointer};
        return slim_list_row_draw(dl, &ui, part.itemId, origin, kListWidth, &r);
    }
    case LiveChip: {
        slim_chip c = {.label = part.label};
        return slim_chip_draw(dl, &ui, part.itemId, origin, &c);
    }
    case LiveBadge: {
        slim_badge b = {.label = part.label,
                        .emphasis = SLIM_EMPHASIS_TINTED,
                        .role = SLIM_ROLE_DATA,
                        .size = SLIM_SIZE_MD};
        return slim_badge_draw(dl, &ui, part.itemId, origin, &b);
    }
    }
    return (slim_rect){origin.x, origin.y, 0, 0};
}

/* The frame of a part's item: its box with room around it. A row is flush
 * with its neighbours and casts nothing, so it takes no margin and the rows
 * tile without overlapping. */
static CGRect item_frame(LivePart *part) {
    float m = part.kind == LiveRow ? 0 : kMargin;
    return CGRectMake(part.box.x - m, part.box.y - m, part.box.w + 2 * m, part.box.h + 2 * m);
}

- (NSArray<SlakItem *> *)items {
    NSMutableArray<SlakItem *> *items = [NSMutableArray array];
    __weak LiveSurface *weakSelf = self;
    for (LivePart *part in _parts) {
        CGRect frame = item_frame(part);
        slim_point local = {part.origin.x - (float)frame.origin.x, part.origin.y - (float)frame.origin.y};
        [items addObject:[[SlakItem alloc] initWithId:part.itemId
                                                frame:frame
                                                build:^(slim_display_list *list, float w, float h) {
                                                  (void)w, (void)h;
                                                  [weakSelf draw:part into:list at:local];
                                                }]];
    }
    [items addObject:[[SlakItem alloc] initWithId:_ringId
                                            frame:CGRectZero
                                            build:^(slim_display_list *list, float w, float h) {
                                              LiveSurface *s = weakSelf;
                                              if (s) {
                                                  slak_focus_ring_draw(list, s->_ringId, w, h, s->_ringRadius, s->_accent);
                                              }
                                            }]];
    [items addObject:[[SlakItem alloc] initWithId:_caretId
                                            frame:CGRectZero
                                            build:^(slim_display_list *list, float w, float h) {
                                              LiveSurface *s = weakSelf;
                                              if (s) {
                                                  slim_quad q = {.rect = {0, 0, w, h}, .fill = s->_accent, .fill_end = s->_accent};
                                                  slim_dl_quad(list, s->_caretId, &q);
                                              }
                                            }]];
    /* The ring and the caret stand over the controls and rows they mark. */
    items[items.count - 2].overlay = YES;
    items[items.count - 1].overlay = YES;
    return items;
}

- (SlakItem *)item:(slim_id)itemId {
    for (SlakItem *item in _view.items) {
        if (item.itemId == itemId) {
            return item;
        }
    }
    return nil;
}

/* Puts the keyboard's mark where the stop is, or hides it, then redraws
 * what changed. */
- (void)refresh {
    LivePart *ringed = nil, *careted = nil;
    BOOL marks = _view.focused && _byKeyboard && _stop >= 0;
    for (LivePart *part in _parts) {
        if (!marks || part.stop != _stop) {
            continue;
        }
        if (part.kind == LiveRow) {
            if (part.row == _cursor) {
                careted = part;
            }
        } else {
            ringed = part;
            break;
        }
    }
    if (ringed) {
        slim_dl_reset(&_scratch);
        [self draw:ringed into:&_scratch at:ringed.origin];
        _ringRadius = slak_box_radius(&_scratch, ringed.box);
        slim_rect r = slak_focus_ring_rect(ringed.box);
        [self item:_ringId].frame = CGRectMake(r.x, r.y, r.w, r.h);
    }
    if (careted) {
        slim_rect r = slak_focus_caret_rect(careted.box);
        [self item:_caretId].frame = CGRectMake(r.x, r.y, r.w, r.h);
    }
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    [_view layerForItem:_ringId].hidden = ringed == nil;
    [_view layerForItem:_caretId].hidden = careted == nil;
    [_view update];
    [CATransaction commit];
}

#pragma mark - The pointer

- (int)partAt:(NSPoint)point {
    slim_rect rects[64];
    int n = (int)MIN(_parts.count, 64u);
    for (int i = 0; i < n; i++) {
        rects[i] = _parts[(NSUInteger)i].box;
    }
    int hit = slak_hit_index(rects, n, (slim_point){(float)point.x, (float)point.y});
    /* A chip and a badge show; they take no pointer. */
    if (hit >= 0 && (_parts[(NSUInteger)hit].kind == LiveChip || _parts[(NSUInteger)hit].kind == LiveBadge)) {
        return -1;
    }
    return hit;
}

/* The segment under `point` in a segmented control's box: its segments
 * share the box evenly. */
static int segment_at(slim_rect box, NSPoint point) {
    int i = (int)floorf(((float)point.x - box.x) / box.w * 3);
    return i < 0 ? 0 : i > 2 ? 2 : i;
}

- (void)slakView:(SlakView *)view mouse:(SlakMousePhase)phase at:(NSPoint)point {
    (void)view;
    int hit = phase == SlakMouseExited ? -1 : [self partAt:point];
    _hovered = hit;
    _segmentHovered = hit >= 0 && _parts[(NSUInteger)hit].kind == LiveSegments
                          ? segment_at(_parts[(NSUInteger)hit].box, point)
                          : -1;
    if (phase == SlakMouseDown) {
        _pressed = hit;
        if (hit >= 0) {
            _stop = _parts[(NSUInteger)hit].stop;
            _byKeyboard = NO;
        }
    } else if (phase == SlakMouseUp) {
        int target = slak_release_target(_hovered, _pressed);
        _pressed = -1;
        if (target >= 0) {
            [self activate:_parts[(NSUInteger)target]];
        }
    }
    [self refresh];
}

- (void)activate:(LivePart *)part {
    switch (part.kind) {
    case LiveButton:
        _saves += 1;
        snprintf(_savedLabel, sizeof _savedLabel, "Saved %d", _saves);
        /* The count's badge grows with its label; its box and its item's
         * frame follow, so a wider count is never cut at the old edge. It
         * grows from where it stands, so the build's origin in its item is
         * unchanged. */
        for (LivePart *p in _parts) {
            if (p.kind == LiveBadge) {
                slim_dl_reset(&_scratch);
                p.box = [self draw:p into:&_scratch at:p.origin];
                [self item:p.itemId].frame = item_frame(p);
            }
        }
        break;
    case LiveToggle:
        _pinned = !_pinned;
        break;
    case LiveSwitch:
        _wrap = !_wrap;
        break;
    case LiveSegments:
        if (_segmentHovered >= 0) {
            _segment = _segmentHovered;
        }
        break;
    case LiveRow:
        _cursor = _selected = part.row;
        break;
    case LiveChip:
    case LiveBadge:
        break;
    }
}

#pragma mark - The keyboard

- (void)slakView:(SlakView *)view focusEnteredBackward:(BOOL)backward byKeyboard:(BOOL)byKeyboard {
    (void)view;
    _byKeyboard = byKeyboard;
    if (byKeyboard) {
        _stop = slak_focus_step(-1, _stopCount, backward);
    }
    [self refresh];
}

- (void)slakViewFocusLeft:(SlakView *)view {
    (void)view;
    [self refresh];
}

- (BOOL)slakView:(SlakView *)view tabBackward:(BOOL)backward {
    (void)view;
    int next = slak_focus_step(_stop, _stopCount, backward);
    if (next < 0) {
        return NO;
    }
    _stop = next;
    _byKeyboard = YES;
    [self refresh];
    return YES;
}

- (LivePart *)stopPart {
    for (LivePart *part in _parts) {
        if (part.stop == _stop && _stop >= 0) {
            return part;
        }
    }
    return nil;
}

- (BOOL)slakView:(SlakView *)view keyDown:(NSEvent *)event {
    (void)view;
    LivePart *part = [self stopPart];
    NSString *chars = event.charactersIgnoringModifiers;
    if (!part || chars.length == 0) {
        return NO;
    }
    unichar key = [chars characterAtIndex:0];
    BOOL press = key == ' ' || key == '\r';
    BOOL handled = YES;
    if (part.kind == LiveRow) {
        if (key == NSUpArrowFunctionKey) {
            _cursor = slak_cursor_move(_cursor, kRowCount, SLAK_MOVE_UP);
        } else if (key == NSDownArrowFunctionKey) {
            _cursor = slak_cursor_move(_cursor, kRowCount, SLAK_MOVE_DOWN);
        } else if (key == NSHomeFunctionKey) {
            _cursor = slak_cursor_move(_cursor, kRowCount, SLAK_MOVE_HOME);
        } else if (key == NSEndFunctionKey) {
            _cursor = slak_cursor_move(_cursor, kRowCount, SLAK_MOVE_END);
        } else if (press) {
            _selected = _cursor;
        } else {
            handled = NO;
        }
    } else if (part.kind == LiveSegments &&
               (key == NSLeftArrowFunctionKey || key == NSRightArrowFunctionKey)) {
        int next = _segment + (key == NSLeftArrowFunctionKey ? -1 : 1);
        _segment = next < 0 ? 0 : next > 2 ? 2 : next;
    } else if (press && part.kind != LiveSegments) {
        [self activate:part];
    } else {
        handled = NO;
    }
    if (handled) {
        _byKeyboard = YES;
        [self refresh];
    }
    return handled;
}

@end

@implementation SlakLivePage {
    LiveSurface *_page;
    LiveSurface *_strip;
}

- (instancetype)initWithTheme:(const slim_theme *)theme {
    if ((self = [super init])) {
        const CGFloat width = 560, pageHeight = 440, stripHeight = 64;
        _contentSize = NSMakeSize(width, pageHeight + stripHeight);
        _view = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, width, pageHeight + stripHeight)];
        _page = [[LiveSurface alloc] initWithTheme:theme
                                             frame:NSMakeRect(0, stripHeight, width, pageHeight)
                                             strip:NO];
        _page.view.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
        _strip = [[LiveSurface alloc] initWithTheme:theme
                                              frame:NSMakeRect(0, 0, width, stripHeight)
                                              strip:YES];
        _strip.view.autoresizingMask = NSViewWidthSizable | NSViewMaxYMargin;
        [_view addSubview:_page.view];
        [_view addSubview:_strip.view];
        /* The window's key-view loop: the page, then the strip, then back. */
        _page.view.nextKeyView = _strip.view;
        _strip.view.nextKeyView = _page.view;
    }
    return self;
}

- (NSString *)partLines {
    NSMutableString *lines = [NSMutableString string];
    [_page addParts:lines];
    [_strip addParts:lines];
    return lines;
}

- (NSView *)initialFirstResponder {
    return _page.view;
}

- (SlakView *)pageView {
    return _page.view;
}

- (SlakView *)stripView {
    return _strip.view;
}

@end
