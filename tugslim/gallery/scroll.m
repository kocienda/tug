/*
 * scroll.m — a long list on a slak surface, scrolled by AppKit.
 *
 * The list is one list part of a `SlakSurface` on a layer-hosting slak view
 * inside an `NSScrollView` whose scrollers are hidden, so a scroll is AppKit
 * moving the clip view's bounds with its own momentum and rubber-banding,
 * and Core Animation moving the rows' layers; nothing is drawn per frame.
 * The view draws only the rows near what is seen and drops the bitmaps of
 * rows that go far. The surface keeps the selection, the cursor's reveal,
 * the line amount and hover through a scroll, as it does for any list.
 *
 * The scroller is slak's: a thumb drawn as the deck's WebKit scrollbar is,
 * in a transparent overlay above the scroll view's right edge, moved as a
 * layer when the clip view moves. It drags, a click on its track jumps
 * there, and a wheel over it passes down to the scroll view. A status strip
 * beneath shows how lit the list is and the last action and selection
 * change it sent.
 */
#import "scroll.h"
#import "scroll_changes.h"

#import "SlakSurface.h"
#import "slak_parts.h"
#import "status.h"

#import "SlimFonts.h"

#include "slak_trace.h"
#include "slim_components.h"

/* The deck's `::-webkit-scrollbar`: a 12px track, a thumb inset 2px in it
 * with a 5px radius at its outer edge, so 3px at the thumb itself. */
static const float kTrack = 12;
static const float kThumbInset = 2;
static const float kThumbRadius = 3;
static const float kThumbMin = 24;
static const CGFloat kStatusHeight = 70;

static const char *const kSubtitles[] = {"unread", "pinned", "from the archive", "shared with you",
                                         "edited today"};

@interface SlakScrollPage () <SlakViewInput, SlakListDelegate, SlakListDataSource>
@end

@implementation SlakScrollPage {
    const slim_theme *_theme;
    slim_measurer _measurer;
    char (*_titles)[24];
    slim_id _thumbId;
    float _width;
    slim_color _thumb, _thumbHover;
    SlakSurface *_surface;
    SlakPart *_list;
    SlakStatusStrip *_status;
    BOOL _thumbHovered;
    /* While the thumb is dragged, where in it the press landed; else -1. */
    CGFloat _grab;
    /* The rows as a model a reading changes (SLIM_READING_CHANGES); else nil. */
    SlakScrollChanges *_changes;
}

- (instancetype)initWithTheme:(const slim_theme *)theme rows:(int)rows {
    if ((self = [super init])) {
        _theme = theme;
        _measurer = SlimCoreTextMeasurer();
        _rows = rows;
        _titles = calloc((size_t)rows, sizeof *_titles);
        for (int i = 0; i < rows; i++) {
            /* The reference table's titles, so type-select finds the same
             * rows on both sides of a reading. */
            snprintf(_titles[i], sizeof _titles[i], "%c row %d", 'a' + i % 26, i);
        }
        if (rows > 4 && getenv("SLIM_READING_ACCENTED")) {
            snprintf(_titles[4], sizeof _titles[4], "é row 4");
        }
        _grab = -1;
        if (SlakScrollChangesOn()) {
            NSMutableArray<NSString *> *titles = [NSMutableArray arrayWithCapacity:(NSUInteger)rows];
            for (int i = 0; i < rows; i++) {
                [titles addObject:@(_titles[i])];
            }
            _changes = [[SlakScrollChanges alloc] initWithTitles:titles];
        }
        slim_id root = slim_id_child(slim_id_root(), "scroll");
        _thumbId = slim_id_child(root, "thumb");
        _thumb = slim_token_color(theme, "tug7-element-global-border-normal-default-rest",
                                  slim_rgba(0.5f, 0.5f, 0.5f, 1));
        _thumbHover = slim_token_color(theme, "tug7-element-global-border-normal-muted-rest", _thumb);
        slim_color ground = slim_token_color(theme, "tug7-surface-global-primary-normal-default-rest",
                                             slim_rgba(0, 0, 0, 1));

        const CGFloat width = 420, height = 560;
        _width = (float)width;
        _contentSize = NSMakeSize(width, height + kStatusHeight);
        _view = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, width, height + kStatusHeight)];
        _scrollView = [[NSScrollView alloc] initWithFrame:NSMakeRect(0, kStatusHeight, width, height)];
        _scrollView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
        /* AppKit's physics, none of its look. */
        _scrollView.hasVerticalScroller = NO;
        _scrollView.hasHorizontalScroller = NO;
        _scrollView.verticalScrollElasticity = NSScrollElasticityAllowed;
        _scrollView.horizontalScrollElasticity = NSScrollElasticityNone;
        _scrollView.drawsBackground = NO;

        _listView = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, width, height)];
        _listView.background = ground;
        /* Drawn a view's height ahead, for a smooth glide; under a reading of
         * changes the list holds the table's rows alone, the default (R36),
         * so its rows are counted against the table's. */
        _listView.residentMargin = SlakScrollChangesOn() ? 0 : height;
        _scrollView.documentView = _listView;
        _surface = [[SlakSurface alloc] initWithView:_listView root:root];
        _surface.markColor = slim_token_color(theme, "tug7-element-global-fill-normal-accent-rest",
                                              slim_rgba(0.2f, 0.5f, 1, 1));
        __weak SlakScrollPage *weakSelf = self;
        _list = [_surface addListWithId:slim_id_child(root, "list")
                                     at:(slim_point){0, 0}
                                  width:_width
                                   draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin,
                                                   SlakLook look) {
                               SlakScrollPage *s = weakSelf;
                               int i = look.row < 0 ? 0 : look.row;
                               slim_ui ui;
                               slim_ui_init(&ui, s->_theme, &s->_measurer);
                               const char *title = s->_changes ? [s->_changes titleForRow:i].UTF8String : s->_titles[i];
                               slim_list_row row = {.title = title,
                                                    .subtitle = kSubtitles[i % 5],
                                                    .variant = SLIM_LIST_ROW_FLUSH,
                                                    .selected = look.selected >= 0,
                                                    .pointer = look.pointer};
                               return slim_list_row_draw(list, &ui, itemId, origin, s->_width, &row);
                             }];
        [_changes attachSurface:_surface list:_list scroll:_scrollView];
        /* SLIM_READING_ROW_HEIGHT tiles the rows at the table's height, so a
         * replay's rows stand where the table's do and are counted alike. */
        const char *tiled = getenv("SLIM_READING_ROW_HEIGHT");
        if (tiled && atof(tiled) > 0) {
            _list.rowHeight = (float)atof(tiled);
        }
        /* The delegate before the data source, so a list that gives heights
         * is asked them as it first loads, as the table asks. */
        _list.delegate = self;
        _list.dataSource = self;
        _rowHeight = _list.rowHeight;
        /* The view fills the clip below a short list's rows, as a table's
         * area does, and that space is the list's (R34). */
        [_listView setFrameSize:NSMakeSize(width, MAX(_list.box.h, height))];
        _list.ownsSpaceBelow = YES;
        _list.target = self;
        _list.action = @selector(tableAction:);
        _list.doubleAction = @selector(tableDoubleAction:);
        [_surface refresh];
        _changes.rowsChanged = ^{
          SlakScrollPage *s = weakSelf;
          [s->_listView setFrameSize:NSMakeSize(s->_width, MAX(s->_list.box.h, s->_scrollView.contentSize.height))];
        };
        /* The surface tells the scroll view its row height as the line
         * amount in its layout; set here too, so it holds before one. */
        _scrollView.verticalLineScroll = _rowHeight;

        _scrollerView = [[SlakView alloc]
            initWithFrame:NSMakeRect(width - kTrack, kStatusHeight, kTrack, height)];
        _scrollerView.autoresizingMask = NSViewMinXMargin | NSViewHeightSizable;
        _scrollerView.background = slim_rgba(0, 0, 0, 0);
        _scrollerView.input = self;
        _scrollerView.scrollTarget = _scrollView;
        _scrollerView.items = @[ [self thumbItem] ];

        _status = [[SlakStatusStrip alloc] initWithTheme:theme frame:NSMakeRect(0, 0, width, kStatusHeight)];
        _status.view.autoresizingMask = NSViewWidthSizable | NSViewMaxYMargin;
        [_status follow:_surface];

        [_view addSubview:_scrollView];
        [_view addSubview:_scrollerView];
        [_view addSubview:_status.view];

        NSClipView *clip = _scrollView.contentView;
        [NSNotificationCenter.defaultCenter addObserver:self
                                               selector:@selector(clipMoved:)
                                                   name:NSViewBoundsDidChangeNotification
                                                 object:clip];
        [NSNotificationCenter.defaultCenter addObserver:self
                                               selector:@selector(clipMoved:)
                                                   name:NSViewFrameDidChangeNotification
                                                 object:clip];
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
        slim_rect r = [_surface boxOf:_list row:i];
        NSRect row = NSMakeRect(r.x, r.y, r.w, r.h);
        NSRect rect = NSIntersectionRect(row, visible);
        if (rect.size.height >= 12) {
            slak_parts_add(lines, [NSString stringWithFormat:@"row%d", i], _listView, rect);
        } else if (NSMinY(row) > NSMaxY(visible)) {
            break;
        }
    }
    return lines;
}

- (NSMenu *)changesMenuBar {
    return _changes ? [_changes menuBar] : nil;
}

- (NSView *)initialFirstResponder {
    return _listView;
}

#pragma mark - The list's owner

/* The selection as the reference writes it: the row, or none. */
static NSString *SelectionText(SlakPart *list) {
    return list.selected < 0 ? @"none" : @(list.selected).stringValue;
}

- (void)told:(NSString *)what {
    slak_trace(SLAK_TRACE_ACTION, "owner", @"%@", what);
    [_status note:what];
}

- (void)tableAction:(SlakPart *)sender {
    [self told:[NSString stringWithFormat:@"tableAction: sender=list clickedRow=%d selection=%@",
                                          sender.clickedRow, SelectionText(sender)]];
}

- (void)tableDoubleAction:(SlakPart *)sender {
    [self told:[NSString stringWithFormat:@"tableDoubleAction: sender=list clickedRow=%d selection=%@",
                                          sender.clickedRow, SelectionText(sender)]];
}

- (int)numberOfRowsInSlakList:(SlakPart *)list {
    (void)list;
    if (_changes) {
        slak_trace(SLAK_TRACE_DELEGATE, "list", @"numberOfRowsInSlakList: -> %d", _changes.count);
        return _changes.count;
    }
    return _rows;
}

/* The notices and the heights a changed list is read for, answered only
 * when the reading changes it, as the reference's delegate answers them. */
- (BOOL)respondsToSelector:(SEL)selector {
    if (selector == @selector(slakList:heightOfRow:)) {
        return SlakScrollHeightsOn();
    }
    if (selector == @selector(slakList:didAddRow:) || selector == @selector(slakList:didRemoveRow:)) {
        return _changes != nil;
    }
    return [super respondsToSelector:selector];
}

- (void)slakList:(SlakPart *)list didAddRow:(int)row {
    (void)list;
    slak_trace(SLAK_TRACE_DELEGATE, "list", @"slakList:didAddRow: row=%d", row);
}

- (void)slakList:(SlakPart *)list didRemoveRow:(int)row {
    (void)list;
    slak_trace(SLAK_TRACE_DELEGATE, "list", @"slakList:didRemoveRow: row=%d", row);
}

- (float)slakList:(SlakPart *)list heightOfRow:(int)row {
    (void)list;
    float height = [_changes heightOfRow:row];
    slak_trace(SLAK_TRACE_DELEGATE, "list", @"slakList:heightOfRow: row=%d -> %.1f", row, height);
    return height;
}

- (BOOL)selectionShouldChangeInSlakList:(SlakPart *)list {
    (void)list;
    slak_trace(SLAK_TRACE_DELEGATE, "list", @"selectionShouldChangeInSlakList: -> YES");
    return YES;
}

- (BOOL)slakList:(SlakPart *)list shouldSelectRow:(int)row {
    (void)list;
    slak_trace(SLAK_TRACE_DELEGATE, "list", @"slakList:shouldSelectRow: row=%d -> YES", row);
    return YES;
}

- (BOOL)slakList:(SlakPart *)list
    shouldTypeSelectForEvent:(NSEvent *)event
     withCurrentSearchString:(NSString *)search {
    (void)list;
    /* SLIM_READING_REFUSE names a letter refused, as the reference's
     * delegate refuses it. */
    const char *refused = getenv("SLIM_READING_REFUSE");
    BOOL refuse = refused && [event.charactersIgnoringModifiers isEqualToString:@(refused)];
    slak_trace(SLAK_TRACE_DELEGATE, "list",
               @"slakList:shouldTypeSelectForEvent:withCurrentSearchString: search='%@' key='%@' -> %s",
               search ?: @"", event.characters ?: @"", refuse ? "NO" : "YES");
    return !refuse;
}

- (NSString *)slakList:(SlakPart *)list typeSelectStringForRow:(int)row {
    (void)list;
    if (_changes) {
        return [_changes titleForRow:row];
    }
    return row >= 0 && row < _rows ? @(_titles[row]) : nil;
}

- (void)slakListSelectionIsChanging:(NSNotification *)notification {
    SlakPart *list = notification.userInfo[SlakListKey];
    slak_trace(SLAK_TRACE_DELEGATE, "list", @"slakListSelectionIsChanging: selection=%@", list.selected < 0 ? @"none" : @(list.selected).stringValue);
}

- (void)slakListSelectionDidChange:(NSNotification *)notification {
    SlakPart *list = notification.userInfo[SlakListKey];
    slak_trace(SLAK_TRACE_DELEGATE, "list", @"slakListSelectionDidChange: selection=%@", list.selected < 0 ? @"none" : @(list.selected).stringValue);
    [_status note:[NSString stringWithFormat:@"selection: row %d", list.selected]];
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
    CGFloat track = _scrollerView ? _scrollerView.bounds.size.height : _scrollView.frame.size.height;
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
}

#pragma mark - SlakViewInput, for the scroller

- (void)slakView:(SlakView *)view mouse:(SlakMousePhase)phase at:(NSPoint)point {
    (void)view;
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
    } else if (phase == SlakMouseUp || phase == SlakMouseCancelled) {
        _grab = -1;
    }
    _thumbHovered = over;
    [_scrollerView updateItem:_thumbId];
}

- (BOOL)slakViewHasKeyStop:(SlakView *)view {
    (void)view;
    /* The list is a stop, as a table is; the scroller beside it is none. */
    return NO;
}

@end
