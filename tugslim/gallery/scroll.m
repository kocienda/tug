/*
 * scroll.m — a long list in a slak view, scrolled by AppKit.
 *
 * The list is a layer-hosting slak view inside an `NSScrollView` whose
 * scrollers are hidden, so a scroll is AppKit moving the clip view's bounds
 * with its own momentum and rubber-banding, and Core Animation moving the
 * rows' layers; nothing is drawn per frame. The view draws only the rows
 * near what is seen and drops the bitmaps of rows that go far.
 *
 * The scroller is slak's: a thumb drawn as the deck's WebKit scrollbar is,
 * in a transparent overlay above the scroll view's right edge, moved as a
 * layer when the clip view moves. It drags, a click on its track jumps
 * there, and a wheel over it passes down to the scroll view.
 */
#import "scroll.h"

#import "slak_parts.h"

#import "SlimFonts.h"

#include "slak_input.h"
#include "slim_components.h"

/* The deck's `::-webkit-scrollbar`: a 12px track, a thumb inset 2px in it
 * with a 5px radius at its outer edge, so 3px at the thumb itself. */
static const float kTrack = 12;
static const float kThumbInset = 2;
static const float kThumbRadius = 3;
static const float kThumbMin = 24;

static const char *const kSubtitles[] = {"unread", "pinned", "from the archive", "shared with you",
                                         "edited today"};

@interface SlakScrollPage () <SlakViewInput>
@end

@implementation SlakScrollPage {
    const slim_theme *_theme;
    slim_measurer _measurer;
    char (*_titles)[24];
    slim_id _listId, _caretId, _thumbId;
    float _width;
    slim_color _accent, _thumb, _thumbHover;
    int _hovered, _pressed, _cursor, _selected;
    BOOL _byKeyboard, _thumbHovered;
    /* While the thumb is dragged, where in it the press landed; else -1. */
    CGFloat _grab;
}

- (instancetype)initWithTheme:(const slim_theme *)theme rows:(int)rows {
    if ((self = [super init])) {
        _theme = theme;
        _measurer = SlimCoreTextMeasurer();
        _rows = rows;
        _titles = calloc((size_t)rows, sizeof *_titles);
        for (int i = 0; i < rows; i++) {
            snprintf(_titles[i], sizeof _titles[i], "Row %d", i + 1);
        }
        _hovered = _pressed = _selected = -1;
        _cursor = 0;
        _grab = -1;
        slim_id root = slim_id_child(slim_id_root(), "scroll");
        _listId = slim_id_child(root, "list");
        _caretId = slim_id_child(root, "focus-caret");
        _thumbId = slim_id_child(root, "thumb");
        _accent = slim_token_color(theme, "tug7-element-global-fill-normal-accent-rest",
                                   slim_rgba(0.2f, 0.5f, 1, 1));
        _thumb = slim_token_color(theme, "tug7-element-global-border-normal-default-rest",
                                  slim_rgba(0.5f, 0.5f, 0.5f, 1));
        _thumbHover = slim_token_color(theme, "tug7-element-global-border-normal-muted-rest", _thumb);
        slim_color ground = slim_token_color(theme, "tug7-surface-global-primary-normal-default-rest",
                                             slim_rgba(0, 0, 0, 1));

        const CGFloat width = 420, height = 560;
        _width = (float)width;
        _contentSize = NSMakeSize(width, height);
        slim_display_list probe;
        slim_dl_init(&probe);
        _rowHeight = [self drawRow:0 into:&probe at:(slim_point){0, 0}].h;
        slim_dl_free(&probe);

        _view = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, width, height)];
        _scrollView = [[NSScrollView alloc] initWithFrame:_view.bounds];
        _scrollView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
        /* AppKit's physics, none of its look. */
        _scrollView.hasVerticalScroller = NO;
        _scrollView.hasHorizontalScroller = NO;
        _scrollView.verticalScrollElasticity = NSScrollElasticityAllowed;
        _scrollView.horizontalScrollElasticity = NSScrollElasticityNone;
        _scrollView.drawsBackground = NO;

        _listView = [[SlakView alloc]
            initWithFrame:NSMakeRect(0, 0, width, _rowHeight * rows)];
        _listView.background = ground;
        _listView.input = self;
        _listView.residentMargin = height;
        _scrollView.documentView = _listView;
        _listView.items = [self listItems];

        _scrollerView = [[SlakView alloc]
            initWithFrame:NSMakeRect(width - kTrack, 0, kTrack, height)];
        _scrollerView.autoresizingMask = NSViewMinXMargin | NSViewHeightSizable;
        _scrollerView.background = slim_rgba(0, 0, 0, 0);
        _scrollerView.input = self;
        _scrollerView.scrollTarget = _scrollView;
        _scrollerView.items = @[ [self thumbItem] ];

        [_view addSubview:_scrollView];
        [_view addSubview:_scrollerView];

        NSClipView *clip = _scrollView.contentView;
        [NSNotificationCenter.defaultCenter addObserver:self
                                               selector:@selector(clipMoved:)
                                                   name:NSViewBoundsDidChangeNotification
                                                 object:clip];
        [NSNotificationCenter.defaultCenter addObserver:self
                                               selector:@selector(clipMoved:)
                                                   name:NSViewFrameDidChangeNotification
                                                 object:clip];
        [self refresh];
    }
    return self;
}

- (void)dealloc {
    [NSNotificationCenter.defaultCenter removeObserver:self];
    free(_titles);
}

- (NSString *)partLines {
    NSMutableString *lines = [NSMutableString string];
    slak_parts_add(lines, @"list", _scrollView, _scrollView.bounds);
    NSRect visible = _listView.visibleRect;
    for (int i = 0; i < _rows; i++) {
        NSRect rect = NSIntersectionRect([self rowFrame:i], visible);
        if (rect.size.height >= 12) {
            slak_parts_add(lines, [NSString stringWithFormat:@"row%d", i], _listView, rect);
        } else if (NSMinY([self rowFrame:i]) > NSMaxY(visible)) {
            break;
        }
    }
    return lines;
}

- (NSView *)initialFirstResponder {
    return _listView;
}

#pragma mark - The list

- (slim_rect)drawRow:(int)i into:(slim_display_list *)dl at:(slim_point)origin {
    slim_ui ui;
    slim_ui_init(&ui, _theme, &_measurer);
    slim_list_row row = {.title = _titles[i],
                         .subtitle = kSubtitles[i % 5],
                         .variant = SLIM_LIST_ROW_FLUSH,
                         .selected = i == _selected,
                         .pointer = slak_pointer_state(i, _hovered, _pressed)};
    return slim_list_row_draw(dl, &ui, slim_id_index(_listId, (uint32_t)i), origin, _width, &row);
}

- (CGRect)rowFrame:(int)i {
    return CGRectMake(0, _rowHeight * i, _width, _rowHeight);
}

- (NSArray<SlakItem *> *)listItems {
    NSMutableArray<SlakItem *> *items = [NSMutableArray arrayWithCapacity:(NSUInteger)_rows + 1];
    __weak SlakScrollPage *weakSelf = self;
    for (int i = 0; i < _rows; i++) {
        [items addObject:[[SlakItem alloc] initWithId:slim_id_index(_listId, (uint32_t)i)
                                                frame:[self rowFrame:i]
                                                build:^(slim_display_list *list, float w, float h) {
                                                  (void)w, (void)h;
                                                  [weakSelf drawRow:i into:list at:(slim_point){0, 0}];
                                                }]];
    }
    [items addObject:[[SlakItem alloc] initWithId:_caretId
                                            frame:CGRectZero
                                            build:^(slim_display_list *list, float w, float h) {
                                              SlakScrollPage *s = weakSelf;
                                              if (s) {
                                                  slim_quad q = {.rect = {0, 0, w, h},
                                                                 .fill = s->_accent,
                                                                 .fill_end = s->_accent};
                                                  slim_dl_quad(list, s->_caretId, &q);
                                              }
                                            }]];
    /* The caret stands over the row it marks. */
    items.lastObject.overlay = YES;
    return items;
}

/* Scrolls the least that shows row `i` whole: to its top when it is above
 * what is seen, to its bottom when below. Read from the clip view's bounds,
 * so it holds with no window, as `scrollRectToVisible:` does not. */
- (void)reveal:(int)i {
    NSClipView *clip = _scrollView.contentView;
    NSRect seen = clip.bounds;
    CGRect row = [self rowFrame:i];
    CGFloat y = seen.origin.y;
    if (row.origin.y < y) {
        y = row.origin.y;
    } else if (CGRectGetMaxY(row) > NSMaxY(seen)) {
        y = CGRectGetMaxY(row) - seen.size.height;
    } else {
        return;
    }
    [clip scrollToPoint:NSMakePoint(0, y)];
    [_scrollView reflectScrolledClipView:clip];
}

- (int)rowAt:(NSPoint)point {
    int i = (int)floor(point.y / _rowHeight);
    return point.x >= 0 && point.x < _width && i >= 0 && i < _rows ? i : -1;
}

- (void)redrawRows:(int)a :(int)b {
    if (a >= 0) {
        [_listView updateItem:slim_id_index(_listId, (uint32_t)a)];
    }
    if (b >= 0 && b != a) {
        [_listView updateItem:slim_id_index(_listId, (uint32_t)b)];
    }
}

/* Places the caret on the cursor row while the keyboard put the list in
 * charge, and hides it otherwise. */
- (void)refresh {
    BOOL marks = _listView.focused && _byKeyboard && _cursor >= 0;
    SlakItem *caret = _listView.items.lastObject;
    if (marks) {
        slim_rect r = slak_focus_caret_rect((slim_rect){0, (float)(_rowHeight * _cursor), _width,
                                                        (float)_rowHeight});
        caret.frame = CGRectMake(r.x, r.y, r.w, r.h);
        [_listView updateItem:_caretId];
    }
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    [_listView layerForItem:_caretId].hidden = !marks;
    [CATransaction commit];
}

#pragma mark - The scroller

- (SlakItem *)thumbItem {
    __weak SlakScrollPage *weakSelf = self;
    return [[SlakItem alloc] initWithId:_thumbId
                                  frame:[self thumbFrame]
                                  build:^(slim_display_list *list, float w, float h) {
                                    SlakScrollPage *s = weakSelf;
                                    if (!s) {
                                        return;
                                    }
                                    slim_color c = s->_thumbHovered || s->_grab >= 0 ? s->_thumbHover : s->_thumb;
                                    slim_quad q = {.rect = {kThumbInset, kThumbInset, w - 2 * kThumbInset,
                                                            h - 2 * kThumbInset},
                                                   .radii = slim_radius(kThumbRadius),
                                                   .fill = c,
                                                   .fill_end = c};
                                    slim_dl_quad(list, s->_thumbId, &q);
                                  }];
}

/* The thumb's frame in the scroller: its length the seen share of the list,
 * its place the scrolled share of what can scroll, held inside the track
 * while the list stretches past an end. */
- (CGRect)thumbFrame {
    CGFloat track = _scrollerView ? _scrollerView.bounds.size.height : _contentSize.height;
    CGFloat doc = _listView.frame.size.height;
    NSRect seen = _scrollView.contentView.bounds;
    if (doc <= seen.size.height || track <= 0) {
        return CGRectZero;
    }
    CGFloat length = MAX(kThumbMin, round(track * seen.size.height / doc));
    CGFloat t = seen.origin.y / (doc - seen.size.height);
    t = MIN(1, MAX(0, t));
    return CGRectMake(0, round(t * (track - length)), kTrack, length);
}

- (void)moveThumb {
    SlakItem *thumb = _scrollerView.items.firstObject;
    thumb.frame = [self thumbFrame];
    [_scrollerView updateItem:_thumbId];
}

/* Scrolls so the thumb's top is at `top` in the scroller. */
- (void)scrollThumbTo:(CGFloat)top {
    CGRect thumb = [self thumbFrame];
    CGFloat track = _scrollerView.bounds.size.height;
    CGFloat doc = _listView.frame.size.height;
    CGFloat seen = _scrollView.contentView.bounds.size.height;
    CGFloat span = track - thumb.size.height;
    CGFloat t = span > 0 ? MIN(1, MAX(0, top / span)) : 0;
    [_scrollView.contentView scrollToPoint:NSMakePoint(0, round(t * (doc - seen)))];
    [_scrollView reflectScrolledClipView:_scrollView.contentView];
}

- (void)clipMoved:(NSNotification *)note {
    (void)note;
    [self moveThumb];
    /* The row under a still pointer changes as the list moves beneath it. */
    NSWindow *window = _listView.window;
    if (window && _pressed < 0) {
        NSPoint p = [_listView convertPoint:window.mouseLocationOutsideOfEventStream fromView:nil];
        NSPoint inScroll = [_scrollView convertPoint:window.mouseLocationOutsideOfEventStream
                                            fromView:nil];
        int row = NSPointInRect(inScroll, _scrollView.bounds) ? [self rowAt:p] : -1;
        if (row != _hovered) {
            int old = _hovered;
            _hovered = row;
            [self redrawRows:old :row];
        }
    }
}

#pragma mark - SlakViewInput

- (void)slakView:(SlakView *)view mouse:(SlakMousePhase)phase at:(NSPoint)point {
    if (view == _scrollerView) {
        CGRect thumb = [self thumbFrame];
        BOOL over = phase != SlakMouseExited && CGRectContainsPoint(thumb, point);
        if (phase == SlakMouseDown) {
            /* A press on the track jumps the thumb's middle to it. */
            _grab = over ? point.y - thumb.origin.y : thumb.size.height / 2;
            if (!over) {
                [self scrollThumbTo:point.y - _grab];
            }
        } else if (phase == SlakMouseDragged && _grab >= 0) {
            [self scrollThumbTo:point.y - _grab];
        } else if (phase == SlakMouseUp) {
            _grab = -1;
        }
        _thumbHovered = over;
        [_scrollerView updateItem:_thumbId];
        return;
    }
    int old = _hovered, oldPressed = _pressed;
    _hovered = phase == SlakMouseExited ? -1 : [self rowAt:point];
    if (phase == SlakMouseDown) {
        _pressed = _hovered;
        _byKeyboard = NO;
    } else if (phase == SlakMouseUp) {
        int target = slak_release_target(_hovered, _pressed);
        _pressed = -1;
        if (target >= 0) {
            int was = _selected;
            _selected = _cursor = target;
            [self redrawRows:was :-1];
        }
    }
    [self redrawRows:old :_hovered];
    [self redrawRows:oldPressed :-1];
    [self refresh];
}

- (void)slakView:(SlakView *)view focusEnteredBackward:(BOOL)backward byKeyboard:(BOOL)byKeyboard {
    (void)view, (void)backward;
    _byKeyboard = byKeyboard;
    [self refresh];
}

- (void)slakViewFocusLeft:(SlakView *)view {
    (void)view;
    [self refresh];
}

- (BOOL)slakView:(SlakView *)view tabBackward:(BOOL)backward {
    (void)view, (void)backward;
    /* The list is one stop: Tab leaves it. */
    return NO;
}

- (BOOL)slakView:(SlakView *)view keyDown:(NSEvent *)event {
    if (view != _listView || event.charactersIgnoringModifiers.length == 0) {
        return NO;
    }
    unichar key = [event.charactersIgnoringModifiers characterAtIndex:0];
    int page = MAX(1, (int)floor(_scrollView.contentView.bounds.size.height / _rowHeight) - 1);
    int was = _cursor, wasSelected = _selected;
    switch (key) {
    case NSUpArrowFunctionKey:
        _cursor = slak_cursor_move(_cursor, _rows, SLAK_MOVE_UP);
        break;
    case NSDownArrowFunctionKey:
        _cursor = slak_cursor_move(_cursor, _rows, SLAK_MOVE_DOWN);
        break;
    case NSHomeFunctionKey:
        _cursor = slak_cursor_move(_cursor, _rows, SLAK_MOVE_HOME);
        break;
    case NSEndFunctionKey:
        _cursor = slak_cursor_move(_cursor, _rows, SLAK_MOVE_END);
        break;
    case NSPageUpFunctionKey:
        _cursor = MAX(0, _cursor - page);
        break;
    case NSPageDownFunctionKey:
        _cursor = MIN(_rows - 1, _cursor + page);
        break;
    case ' ':
    case '\r':
        _selected = _cursor;
        break;
    default:
        return NO;
    }
    _byKeyboard = YES;
    if (_cursor != was) {
        [self reveal:_cursor];
    }
    [self redrawRows:wasSelected :_selected];
    [self refresh];
    return YES;
}

@end
