/*
 * test_slak_editor.m — the field editor over a slak surface, in windows off
 * screen: a plain page, and a list scrolled by AppKit with the container as
 * the scroll view's document.
 *
 * Each case begins an edit through `SlakContainer`, does to it what a person
 * or an owner would, and reads where the editor stands, who holds the
 * keyboard and what the host was told.
 */
#import <AppKit/AppKit.h>

#import "SlakContainer.h"
#import "SlakSurface.h"
#import "SlakViewTrace.h"
#import "scroll.h"
#import "slak_trace.h"

#include <stdlib.h>

#include "slim_test.h"

static const float kRowHeight = 30;

/* A host whose box is what its block says, and which keeps what it was
 * told. */
@interface TestEditHost : NSObject <SlakEditHost>
@property(nonatomic, copy) CGRect (^box)(void);
@property(nonatomic) int ended;
@property(nonatomic, copy) NSString *text;
@property(nonatomic) NSTextMovement movement;
/* Whether the editor was already gone when the end was told. */
@property(nonatomic) BOOL editorGone;
@end

@implementation TestEditHost
- (CGRect)editBoxInSlakContainer:(SlakContainer *)container {
    (void)container;
    return _box ? _box() : CGRectZero;
}
- (void)slakContainer:(SlakContainer *)container didEndEditing:(NSString *)text movement:(NSTextMovement)movement {
    _ended += 1;
    _text = [text copy];
    _movement = movement;
    _editorGone = !container.editor && container.subviews.count == 1;
}
@end

static TestEditHost *host_at(CGRect box) {
    TestEditHost *host = [TestEditHost new];
    host.box = ^{
      return box;
    };
    return host;
}

static NSWindow *make_window(void) {
    [NSApplication sharedApplication];
    NSWindow *window = [[NSWindow alloc] initWithContentRect:NSMakeRect(-4000, -4000, 400, 300)
                                                   styleMask:NSWindowStyleMaskTitled
                                                     backing:NSBackingStoreBuffered
                                                       defer:NO];
    window.releasedWhenClosed = NO;
    return window;
}

static SlakContainer *make_container(NSRect frame) {
    SlakView *view = [[SlakView alloc] initWithFrame:frame];
    view.windowVisibleOverride = @YES;
    return [[SlakContainer alloc] initWithSlakView:view];
}

/* The editor's clip view, the one place its box can be read. */
static NSView *clip_of(SlakContainer *container) {
    return container.editor.superview;
}

/* The editor stands over the box as the slak view's sibling, holds the
 * keyboard, and on Return is gone, with the keyboard back on the view. */
static void editor_comes_and_goes(void) {
    NSWindow *window = make_window();
    SlakContainer *container = make_container(NSMakeRect(20, 30, 200, 120));
    SLIM_CHECK_MSG(NSEqualRects(container.frame, NSMakeRect(20, 30, 200, 120)) &&
                       NSEqualRects(container.slakView.frame, container.bounds),
                   "the container takes the view's place and the view fills it");
    TestEditHost *host = host_at(CGRectMake(10, 40, 100, 20));
    SLIM_CHECK_MSG(![container beginEditing:@"x" host:host], "with no window there is no edit");
    [window.contentView addSubview:container];
    [window makeFirstResponder:container.slakView];

    SLIM_CHECK([container beginEditing:@"name" host:host]);
    SlakFieldEditor *editor = container.editor;
    SLIM_CHECK_MSG([editor isKindOfClass:SlakFieldEditor.class] && editor.isFieldEditor,
                   "the editor is a field editor of slak's class");
    SLIM_CHECK_MSG(window.firstResponder == editor && !container.slakView.focused, "it takes the keyboard");
    NSView *clip = clip_of(container);
    SLIM_CHECK_MSG(clip.superview == container && container.subviews.lastObject == clip,
                   "it stands in the container above the slak view");
    SLIM_CHECK_MSG(container.slakView.subviews.count == 0, "and the slak view holds no subview");
    SLIM_CHECK(NSEqualRects(clip.frame, NSMakeRect(10, 40, 100, 20)));
    SLIM_CHECK_MSG([[container hitTest:[container.superview convertPoint:NSMakePoint(15, 50) fromView:container]]
                       isDescendantOf:clip],
                   "a click in the box reaches the editor");

    [editor insertText:@"new" replacementRange:NSMakeRange(0, 4)];
    [editor doCommandBySelector:@selector(insertNewline:)];
    SLIM_CHECK_MSG(host.ended == 1 && [host.text isEqualToString:@"new"], "Return ends it once, with its text");
    SLIM_CHECK_MSG(host.movement == NSTextMovementReturn, "and says it was Return");
    SLIM_CHECK_MSG(host.editorGone && !container.editor && !editor.superview && !editor.container,
                   "the editor is gone when the host hears");
    SLIM_CHECK_MSG(window.firstResponder == container.slakView && container.slakView.focused,
                   "and the slak view has the keyboard again");

    SLIM_CHECK_MSG([container beginEditing:@"two" host:host] && container.editor == editor,
                   "the next edit is made by the same editor");
    SLIM_CHECK_MSG([editor.string isEqualToString:@"two"], "holding its own text");
    SLIM_CHECK([container endEditing]);
    SLIM_CHECK(host.ended == 2 && [host.text isEqualToString:@"two"] && host.editorGone);
    SLIM_CHECK(window.firstResponder == container.slakView);
    SLIM_CHECK_MSG([container endEditing] && host.ended == 2, "ending nothing tells nobody");
    [window close];
}

/* Something else taking the keyboard ends the edit and keeps it. */
static void editor_ends_when_the_keyboard_leaves(void) {
    NSWindow *window = make_window();
    SlakContainer *container = make_container(NSMakeRect(0, 0, 200, 120));
    SlakView *other = [[SlakView alloc] initWithFrame:NSMakeRect(220, 0, 100, 100)];
    [window.contentView addSubview:container];
    [window.contentView addSubview:other];
    TestEditHost *host = host_at(CGRectMake(10, 40, 100, 20));
    SLIM_CHECK([container beginEditing:@"name" host:host]);
    SLIM_CHECK([window makeFirstResponder:other]);
    SLIM_CHECK_MSG(host.ended == 1 && host.editorGone && [host.text isEqualToString:@"name"],
                   "the edit ended once and the editor is gone");
    SLIM_CHECK_MSG(window.firstResponder == other && other.focused, "the other view holds the keyboard");
    [window close];
}

/* A line longer than its field scrolls under the caret, inside the box. */
static void editor_clips_to_its_box(void) {
    NSWindow *window = make_window();
    SlakContainer *container = make_container(NSMakeRect(0, 0, 200, 120));
    [window.contentView addSubview:container];
    TestEditHost *host = host_at(CGRectMake(10, 40, 100, 20));
    SLIM_CHECK([container beginEditing:@"" host:host]);
    SlakFieldEditor *editor = container.editor;
    NSString *line = @"a line a good deal longer than the field it is typed in";
    [editor insertText:line replacementRange:NSMakeRange(0, 0)];
    NSClipView *clip = (NSClipView *)clip_of(container);
    SLIM_CHECK_MSG(NSEqualRects(clip.frame, NSMakeRect(10, 40, 100, 20)) && clip.clipsToBounds,
                   "the box stays and cuts what passes it");
    SLIM_CHECK_MSG(editor.frame.size.width > 100 && editor.frame.size.height == 20,
                   "the line is one line, wider than the box");
    SLIM_CHECK_MSG(clip.bounds.origin.x > 0, "and scrolled to the caret");
    [editor setSelectedRange:NSMakeRange(0, 0)];
    [editor scrollRangeToVisible:NSMakeRange(0, 0)];
    SLIM_CHECK_MSG(clip.bounds.origin.x == 0, "back at its start, the line's start shows");
    [container endEditing];
    [window close];
}

/* Two containers in a window share its editor, and beginning in one ends
 * the edit in the other; another window has an editor of its own. */
static void editor_is_one_per_window(void) {
    NSWindow *window = make_window(), *second = make_window();
    SlakContainer *a = make_container(NSMakeRect(0, 0, 100, 100));
    SlakContainer *b = make_container(NSMakeRect(120, 0, 100, 100));
    SlakContainer *c = make_container(NSMakeRect(0, 0, 100, 100));
    [window.contentView addSubview:a];
    [window.contentView addSubview:b];
    [second.contentView addSubview:c];
    TestEditHost *ha = host_at(CGRectMake(0, 0, 50, 20)), *hb = host_at(CGRectMake(5, 5, 50, 20)),
                 *hc = host_at(CGRectMake(5, 5, 50, 20));
    SLIM_CHECK([a beginEditing:@"a" host:ha]);
    SlakFieldEditor *editor = a.editor;
    SLIM_CHECK([b beginEditing:@"b" host:hb]);
    SLIM_CHECK_MSG(ha.ended == 1 && [ha.text isEqualToString:@"a"] && !a.editor, "the first edit ended");
    SLIM_CHECK_MSG(b.editor == editor && window.firstResponder == editor && hb.ended == 0,
                   "and the one editor is over the second");
    SLIM_CHECK([c beginEditing:@"c" host:hc]);
    SLIM_CHECK_MSG(c.editor != editor && hb.ended == 0, "another window's edit is its own");
    TestEditHost *nowhere = host_at(CGRectZero);
    SLIM_CHECK_MSG(![c beginEditing:@"d" host:nowhere] && nowhere.ended == 0 && !c.editor,
                   "a host with no box begins nothing");
    [window close];
    [second close];
}

#pragma mark - In a scrolled list

@interface TestEditRows : NSObject <SlakListDataSource>
@property(nonatomic) int rows;
@end

@implementation TestEditRows
- (int)numberOfRowsInSlakList:(SlakPart *)list {
    (void)list;
    return _rows;
}
@end

/* A list of 200 rows in a container that is a scroll view's document. */
@interface TestEditList : NSObject
@property(nonatomic) NSWindow *window;
@property(nonatomic) NSScrollView *scrollView;
@property(nonatomic) SlakContainer *container;
@property(nonatomic) SlakSurface *surface;
@property(nonatomic) SlakPart *list;
@property(nonatomic) TestEditRows *rows;
@end

@implementation TestEditList

- (instancetype)init {
    if ((self = [super init])) {
        _window = make_window();
        _container = make_container(NSMakeRect(0, 0, 300, 200 * kRowHeight));
        SlakView *view = _container.slakView;
        view.background = slim_rgba(0, 0, 0, 1);
        _surface = [[SlakSurface alloc] initWithView:view root:slim_id_child(slim_id_root(), "editor-test")];
        _list = [_surface addListWithId:slim_id_child(slim_id_root(), "editor-list")
                                     at:(slim_point){0, 0}
                                  width:300
                                   draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin,
                                                   SlakLook look) {
                                     slim_color ink = slim_rgba(look.selected >= 0 ? 1 : 0.5f, 0, 0, 1);
                                     slim_quad q = {.rect = {origin.x, origin.y, 300, kRowHeight},
                                                    .fill = ink,
                                                    .fill_end = ink};
                                     slim_dl_quad(list, itemId, &q);
                                     return q.rect;
                                   }];
        _rows = [TestEditRows new];
        _rows.rows = 200;
        _list.dataSource = _rows;
        [_surface refresh];
        _scrollView = [[NSScrollView alloc] initWithFrame:NSMakeRect(0, 0, 300, 150)];
        _scrollView.hasVerticalScroller = NO;
        _scrollView.documentView = _container;
        [_window.contentView addSubview:_scrollView];
    }
    return self;
}

- (void)scrollTo:(CGFloat)y {
    [_scrollView.contentView scrollToPoint:NSMakePoint(0, y)];
    [_scrollView reflectScrolledClipView:_scrollView.contentView];
}

/* The name's box in row `row`. */
- (CGRect)nameIn:(int)row {
    slim_rect r = [_surface boxOf:_list row:row];
    return CGRectMake(r.x + 20, r.y + 5, 100, 20);
}

/* Where the editor's box is in the scroll view, and where the row's is. */
- (NSRect)editorSeen {
    return [_scrollView convertRect:clip_of(_container).bounds fromView:clip_of(_container)];
}
- (NSRect)seen:(int)row {
    return [_scrollView convertRect:[self nameIn:row] fromView:_container.slakView];
}

@end

static bool near_rects(NSRect a, NSRect b) {
    return fabs(a.origin.x - b.origin.x) < 0.01 && fabs(a.origin.y - b.origin.y) < 0.01 &&
           fabs(a.size.width - b.size.width) < 0.01 && fabs(a.size.height - b.size.height) < 0.01;
}

/* The editor scrolls with its row, out of sight and back, without ending
 * and without a row being drawn for it. */
static void editor_scrolls_with_its_row(void) {
    TestEditList *t = [TestEditList new];
    [t scrollTo:20 * kRowHeight];
    TestEditHost *host = [TestEditHost new];
    __weak TestEditList *weak = t;
    host.box = ^{
      return [weak nameIn:22];
    };
    SLIM_CHECK([t.container beginEditing:@"row 22" host:host]);
    SLIM_CHECK_MSG(near_rects([t editorSeen], [t seen:22]), "the editor is over its row");
    CGFloat before = [t editorSeen].origin.y;
    NSUInteger draws = t.container.slakView.drawCount;
    [t scrollTo:20 * kRowHeight + 12];
    SLIM_CHECK_MSG(near_rects([t editorSeen], [t seen:22]) && fabs([t editorSeen].origin.y - before) > 11,
                   "a scroll moves both alike");
    SLIM_CHECK_MSG(t.container.slakView.drawCount <= draws + 2, "and draws at most the rows it brought in");
    [t scrollTo:100 * kRowHeight];
    SLIM_CHECK_MSG(t.container.editor && t.window.firstResponder == t.container.editor && host.ended == 0,
                   "scrolled far from its row, the edit goes on");
    [t scrollTo:20 * kRowHeight];
    SLIM_CHECK(near_rects([t editorSeen], [t seen:22]));
    [t.container.editor doCommandBySelector:@selector(insertNewline:)];
    SLIM_CHECK(host.ended == 1 && t.window.firstResponder == t.container.slakView);
    [t.window close];
}

/* Rows coming and going above move the editor with its row, on the rows'
 * own animation; its own row going ends the edit. */
static void editor_follows_its_row_through_changes(void) {
    TestEditList *t = [TestEditList new];
    __block int row = 3;
    TestEditHost *host = [TestEditHost new];
    __weak TestEditList *weak = t;
    host.box = ^{
      return row < 0 ? CGRectZero : [weak nameIn:row];
    };
    SLIM_CHECK([t.container beginEditing:@"row 3" host:host]);
    row = 4;
    t.rows.rows = 201;
    [t.list insertRowsAtIndexes:[NSIndexSet indexSetWithIndex:0]];
    SLIM_CHECK_MSG(near_rects([t editorSeen], [t seen:4]), "a row put in above moves the editor down");
    SLIM_CHECK_MSG(![clip_of(t.container).layer animationForKey:@"position"], "at once, as the rows moved");

    [t.window displayIfNeeded];
    row = 3;
    t.rows.rows = 200;
    [t.list removeRowsAtIndexes:[NSIndexSet indexSetWithIndex:0] withAnimation:SlakRowAnimationFade];
    SLIM_CHECK_MSG(near_rects([t editorSeen], [t seen:3]), "a row taken out above moves it up");
    CAAnimation *motion = [clip_of(t.container).layer animationForKey:@"position"];
    SLIM_CHECK_MSG(motion && motion.duration == SlakRowChangeSeconds, "over the rows' own time");
    SLIM_CHECK(host.ended == 0 && t.window.firstResponder == t.container.editor);

    row = -1;
    t.rows.rows = 199;
    [t.list removeRowsAtIndexes:[NSIndexSet indexSetWithIndex:3]];
    SLIM_CHECK_MSG(host.ended == 1 && host.editorGone, "its own row taken out ends the edit");
    SLIM_CHECK(t.window.firstResponder == t.container.slakView);
    [t.window close];
}

static NSEvent *key_event(unichar key) {
    NSString *chars = [NSString stringWithFormat:@"%C", key];
    return [NSEvent keyEventWithType:NSEventTypeKeyDown
                            location:NSZeroPoint
                       modifierFlags:NSEventModifierFlagFunction | NSEventModifierFlagNumericPad
                           timestamp:0
                        windowNumber:0
                             context:nil
                          characters:chars
         charactersIgnoringModifiers:chars
                           isARepeat:NO
                             keyCode:0];
}

/* The gallery's scrolling page with a container put round its list keeps
 * what the list does when it is the document itself: a few screens of rows
 * drawn, those far dropped, End and Down reaching their rows. */
static void a_contained_list_scrolls_as_a_bare_one(void) {
    SlakScrollPage *page = [[SlakScrollPage alloc] initWithTheme:slim_theme_named("ironclad") rows:600];
    SlakView *list = page.listView;
    list.windowVisibleOverride = @YES;
    list.reduceMotionOverride = @YES;
    page.scrollView.documentView = nil;
    SlakContainer *container = [[SlakContainer alloc] initWithSlakView:list];
    page.scrollView.documentView = container;
    SLIM_CHECK(list.documentScrollView == page.scrollView);
    NSClipView *clip = page.scrollView.contentView;
    [clip scrollToPoint:NSZeroPoint];

    slim_id rows = slim_id_child(slim_id_child(slim_id_root(), "scroll"), "list");
    slim_id first = slim_id_index(rows, 0), last = slim_id_index(rows, 599);
    SLIM_CHECK_MSG(list.residentCount > 10 && list.residentCount < 80, "a few screens of rows are drawn");
    SLIM_CHECK([list layerForItem:first].contents && ![list layerForItem:last]);
    [list keyDown:key_event(NSEndFunctionKey)];
    SLIM_CHECK_MSG(NSMaxY(clip.bounds) >= NSMaxY(container.frame) - 1, "End reaches the bottom");
    SLIM_CHECK_MSG([list layerForItem:last].contents && ![list layerForItem:first],
                   "where the last row is drawn and the first let go");
    [list keyDown:key_event(NSHomeFunctionKey)];
    SLIM_CHECK(clip.bounds.origin.y == 0 && [list layerForItem:first].contents);

    page.list.selected = 300;
    [list becomeFirstResponder];
    [list keyDown:key_event(NSDownArrowFunctionKey)];
    slim_rect r = [page.list.surface boxOf:page.list row:301];
    SLIM_CHECK_MSG(page.list.selected == 301 && clip.bounds.origin.y > 0 && NSMinY(clip.bounds) <= r.y + 1 &&
                       NSMaxY(clip.bounds) >= r.y + r.h - 1,
                   "and a row selected by a key scrolls into view");

    [container removeFromSuperview];
    NSUInteger draws = list.drawCount;
    [clip setBoundsOrigin:NSMakePoint(0, 0)];
    SLIM_CHECK_MSG(list.drawCount == draws && !list.documentScrollView,
                   "taken out of the scroll view, it follows it no more");
}

#pragma mark - Teardown

static void spin(double seconds) {
    [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:seconds]];
}

static BOOL spin_until_gone(__weak id *gone) {
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:2];
    while (*gone && deadline.timeIntervalSinceNow > 0) {
        @autoreleasepool {
            spin(0.02);
        }
    }
    return *gone == nil;
}

/* A container taken from its window mid-edit ends the edit, and can edit
 * again in the next window. */
static void editor_ends_as_its_container_leaves(void) {
    NSWindow *window = make_window(), *next = make_window();
    SlakContainer *container = make_container(NSMakeRect(0, 0, 200, 120));
    [window.contentView addSubview:container];
    TestEditHost *host = host_at(CGRectMake(10, 40, 100, 20));
    SLIM_CHECK([container beginEditing:@"name" host:host]);
    [container removeFromSuperview];
    SLIM_CHECK_MSG(host.ended == 1 && host.editorGone && [host.text isEqualToString:@"name"],
                   "leaving the window ends the edit once");
    SLIM_CHECK_MSG(![window.firstResponder isKindOfClass:SlakFieldEditor.class],
                   "and the window's keyboard is not left on the editor");
    [next.contentView addSubview:container];
    SLIM_CHECK([container beginEditing:@"again" host:host] && next.firstResponder == container.editor);
    [window close];
    [next close];
}

/* A window closed and let go mid-edit goes, and its editor with it; and a
 * traced view, held by the container, lets go of the scroll view round
 * them both. */
static void editor_goes_with_its_window(void) {
    TestEditHost *host = host_at(CGRectMake(10, 40, 100, 20));
    __weak NSWindow *gone;
    __weak SlakFieldEditor *editorGone;
    SlakContainer *container;
    NSUInteger base = SlakTraceSharedObserver().watchCount;
    BOOL began = NO;
    NSUInteger watched = 0;
    @autoreleasepool {
        NSWindow *window = make_window();
        gone = window;
        setenv("SLAK_EVENT_TRACE", "/dev/null", 1);
        container = make_container(NSMakeRect(0, 0, 200, 400));
        unsetenv("SLAK_EVENT_TRACE");
        NSScrollView *scrollView = [[NSScrollView alloc] initWithFrame:NSMakeRect(0, 0, 200, 100)];
        [window.contentView addSubview:scrollView];
        scrollView.documentView = container;
        watched = SlakTraceSharedObserver().watchCount - base;
        began = [container beginEditing:@"name" host:host];
        editorGone = container.editor;
        [window close];
    }
    SLIM_CHECK(began);
    SLIM_CHECK_MSG(watched == 2, "traced, the view watches the window and the scroll view round its container");
    SLIM_CHECK_MSG(spin_until_gone(&gone), "the window is deallocated");
    SLIM_CHECK_MSG(spin_until_gone(&editorGone), "and its editor");
    SLIM_CHECK_MSG(host.ended == 1 && !container.editor && container.subviews.count == 1, "the edit ended once");
    SLIM_CHECK_MSG(SlakTraceSharedObserver().watchCount == base, "and nothing is watched");
}

const slim_test_case slak_editor_tests[] = {
    {"slak editor: it stands over the view, takes the keyboard and gives it back", editor_comes_and_goes},
    {"slak editor: the keyboard leaving ends the edit", editor_ends_when_the_keyboard_leaves},
    {"slak editor: a long line scrolls inside its box", editor_clips_to_its_box},
    {"slak editor: a window has one", editor_is_one_per_window},
    {"slak editor: it scrolls with its row", editor_scrolls_with_its_row},
    {"slak editor: it follows its row through changes", editor_follows_its_row_through_changes},
    {"slak scroll: a list in a container scrolls as a bare one", a_contained_list_scrolls_as_a_bare_one},
    {"slak editor: a container leaving its window ends the edit", editor_ends_as_its_container_leaves},
    {"slak editor: a window torn down mid-edit takes it", editor_goes_with_its_window},
    {NULL, NULL},
};
