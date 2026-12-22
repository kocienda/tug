/*
 * test_slak_menu_open.m — a context menu open over a slak surface: every way
 * in, a pick, every way of closing, and what stays as it was beneath it.
 *
 * The menu's window is real and on the screen, over a real window. Its loop
 * is given its events by the stand-in at the view's door to the queue
 * (`slak_test_menu`); what each event means to a menu is `test_slak_menu.c`'s.
 */
#import <AppKit/AppKit.h>

#import "SlakMenu.h"
#import "SlakSurface.h"
#import "SlimFonts.h"
#import "slak_test_press.h"

#include "slim_components.h"
#include "slim_test.h"
#include "slim_tokens.h"

enum { NAME, OPEN, RENAME, LINE, REMOVE, MORE, ENTRY_COUNT };
enum { MAIL, LOCKED, NOTES, MORE_COUNT };
static const slim_menu_item kMoreItems[MORE_COUNT] = {
    [MAIL] = {.label = "Mail"},
    [LOCKED] = {.label = "Locked", .disabled = true},
    [NOTES] = {.label = "Notes", .shortcut = "⌘N"},
};
static const slim_menu kMore = {kMoreItems, MORE_COUNT};
static const slim_menu_item kItems[ENTRY_COUNT] = {
    [NAME] = {.kind = SLIM_MENU_LABEL, .label = "Name"},
    [OPEN] = {.label = "Open", .shortcut = "⌘O"},
    [RENAME] = {.label = "Rename"},
    [LINE] = {.kind = SLIM_MENU_SEPARATOR},
    [REMOVE] = {.label = "Remove", .disabled = true, .reason = "Kept"},
    [MORE] = {.label = "More", .submenu = &kMore},
};
#define TALL_COUNT 80

/* Stands above the view in the responder chain, and hears what it passes on. */
@interface MenuAround : NSView
@property(nonatomic) int rightPresses, menusAsked;
@end

@implementation MenuAround
- (void)rightMouseDown:(NSEvent *)event {
    (void)event;
    _rightPresses += 1;
}
- (void)showContextMenuForSelection:(id)sender {
    (void)sender;
    _menusAsked += 1;
}
@end

/* A window beside the menu's, which hears what the loop dispatches to it. */
@interface MenuBeside : NSWindow
@property(nonatomic) int heard;
@property(nonatomic, copy) void (^answer)(void);
@end

@implementation MenuBeside
- (void)sendEvent:(NSEvent *)event {
    (void)event;
    _heard += 1;
    if (_answer) {
        _answer();
    }
}
@end

/* A window with a list of four rows 20 points tall and a button below it, and
 * the owner of them both. */
@interface MenuOwner : NSObject <SlakListDataSource>
@property(nonatomic) NSWindow *window;
@property(nonatomic) MenuAround *around;
@property(nonatomic) SlakView *view;
@property(nonatomic) SlakSurface *surface;
@property(nonatomic) SlakPart *list;
@property(nonatomic) SlakPart *button;
/* What the surface was asked, and whether it answers. */
@property(nonatomic) NSMutableArray<NSString *> *asks;
@property(nonatomic) BOOL hasMenu;
/* Its menu is 80 items long, taller than the screen. */
@property(nonatomic) BOOL tall;
/* The menu's window, once one opened, and what its action found. */
@property(nonatomic) NSWindow *menuWindow;
@property(nonatomic) int picks, pickedEntry, pickedSubEntry, pickedRow;
@property(nonatomic) BOOL pickedAfterGone;
@end

@implementation MenuOwner {
    slim_measurer _measurer;
    slim_ui _ui;
}

- (instancetype)init {
    if ((self = [super init])) {
        [NSApplication sharedApplication];
        _measurer = SlimCoreTextMeasurer();
        slim_ui_init(&_ui, slim_theme_named("ironclad"), &_measurer);
        _asks = [NSMutableArray array];
        _hasMenu = YES;
        _pickedEntry = -1;
        const NSRect frame = NSMakeRect(0, 0, 300, 200);
        _window = [[NSWindow alloc] initWithContentRect:NSMakeRect(200, 300, 300, 200)
                                              styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable
                                                backing:NSBackingStoreBuffered
                                                  defer:NO];
        _window.releasedWhenClosed = NO;
        _window.animationBehavior = NSWindowAnimationBehaviorNone;
        _around = [[MenuAround alloc] initWithFrame:frame];
        _window.contentView = _around;
        _view = [[SlakView alloc] initWithFrame:frame];
        _surface = [[SlakSurface alloc] initWithView:_view root:slim_id_root()];
        SlakPartDraw draw = ^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
          const slim_color fill = slim_rgba(0, 0, look.selected >= 0 ? 1 : 0, 1);
          const slim_rect box = {origin.x, origin.y, 100, 20};
          slim_dl_quad(list, itemId, &(slim_quad){.rect = box, .fill = fill, .fill_end = fill});
          return box;
        };
        _list = [_surface addListWithId:1 at:(slim_point){10, 10} width:100 draw:draw];
        _list.dataSource = self;
        _button = [_surface addPart:SlakPartMomentary id:2 at:(slim_point){10, 120} draw:draw];
        __weak MenuOwner *weakSelf = self;
        _surface.menuFor = ^SlakMenu *(SlakSurface *surface, SlakPart *part, int row) {
          (void)surface;
          return [weakSelf menuOn:part row:row];
        };
        [_around addSubview:_view];
        _view.windowVisibleOverride = @YES;
        _view.windowKeyOverride = @YES;
        _view.appActiveOverride = @YES;
        [_surface refresh];
        [_window orderFrontRegardless];
        [_window makeFirstResponder:_view];
    }
    return self;
}

- (int)numberOfRowsInSlakList:(SlakPart *)list {
    (void)list;
    return 4;
}

- (SlakMenu *)menuOn:(SlakPart *)part row:(int)row {
    [_asks addObject:[NSString stringWithFormat:@"%@ %d", part == _list     ? @"list"
                                                          : part == _button ? @"button"
                                                                            : @"none",
                                                row]];
    if (!_hasMenu) {
        return nil;
    }
    slim_menu_item tall[TALL_COUNT];
    for (int i = 0; i < TALL_COUNT; i++) {
        tall[i] = (slim_menu_item){.label = "Item"};
    }
    const slim_menu data = _tall ? (slim_menu){tall, TALL_COUNT} : (slim_menu){kItems, ENTRY_COUNT};
    SlakMenu *menu = [[SlakMenu alloc] initWithMenu:&data ui:&_ui];
    menu.target = self;
    menu.action = @selector(picked:);
    return menu;
}

- (void)picked:(SlakMenu *)menu {
    _picks += 1;
    _pickedEntry = menu.pickedEntry;
    _pickedSubEntry = menu.pickedSubEntry;
    _pickedRow = menu.row;
    _pickedAfterGone = !_view.openMenu && !_menuWindow.visible;
}

/* The middle of a row, on the screen. */
- (NSPoint)rowAt:(int)row {
    return [self screenPoint:NSMakePoint(60, 20 + 20 * row)];
}

- (NSPoint)screenPoint:(NSPoint)p {
    return [_window convertPointToScreen:[_view convertPoint:p toView:nil]];
}

- (NSPoint)entry:(int)entry {
    const NSRect r = [_view.openMenu frameOfEntry:entry];
    return NSMakePoint(NSMidX(r), NSMidY(r));
}

@end

static double g_base;

/* A mouse event at `p` on the screen, `after` seconds from the test's start,
 * in `window`, or in none. */
static NSEvent *mouse_with(NSEventType type, NSWindow *window, NSPoint p, double after, NSEventModifierFlags flags) {
    return [NSEvent mouseEventWithType:type
                              location:window ? [window convertPointFromScreen:p] : p
                         modifierFlags:flags
                             timestamp:g_base + after
                          windowNumber:window.windowNumber
                               context:nil
                           eventNumber:0
                            clickCount:1
                              pressure:1];
}

static NSEvent *mouse(NSEventType type, NSPoint p, double after) {
    return mouse_with(type, nil, p, after, 0);
}

static NSEvent *key(NSString *characters, NSEventModifierFlags flags) {
    return [NSEvent keyEventWithType:NSEventTypeKeyDown
                            location:NSZeroPoint
                       modifierFlags:flags
                           timestamp:g_base + 3
                        windowNumber:0
                             context:nil
                          characters:characters
         charactersIgnoringModifiers:characters
                           isARepeat:NO
                             keyCode:0];
}

static MenuOwner *make_owner(void) {
    g_base = NSProcessInfo.processInfo.systemUptime;
    return [MenuOwner new];
}

/* What the menus passed on to the application is no later test's, nor is the
 * press that would be left as its current event: the last taken is of no
 * kind. */
static void finish(MenuOwner *o) {
    [o.window close];
    [NSApp postEvent:[NSEvent otherEventWithType:NSEventTypeApplicationDefined
                                        location:NSZeroPoint
                                   modifierFlags:0
                                       timestamp:0
                                    windowNumber:0
                                         context:nil
                                         subtype:0
                                           data1:0
                                           data2:0]
             atStart:NO];
    const NSEventMask mask = NSEventMaskKeyDown | NSEventMaskLeftMouseDown | NSEventMaskRightMouseDown |
                             NSEventMaskApplicationDefined;
    while ([NSApp nextEventMatchingMask:mask untilDate:NSDate.distantPast inMode:NSDefaultRunLoopMode dequeue:YES]) {
    }
}

/* Right-presses row `row` and gives the menu's loop `steps`. */
static BOOL right_press(MenuOwner *o, int row, NSArray *steps) {
    NSEvent *down = mouse_with(NSEventTypeRightMouseDown, o.window, [o rowAt:row], 0, 0);
    return slak_test_menu(^{
      [o.view rightMouseDown:down];
    }, steps);
}

/* A script's first step, which runs `check` with the menu open. */
static NSArray *once_open(MenuOwner *o, void (^check)(void)) {
    return @[ ^{
      o.menuWindow = o.view.openMenu.window;
      check();
    } ];
}

/* The menu opens at the press and stands over everything, in a window that is
 * never key; the press let go in place leaves it open; and beneath it nothing
 * changes. */
static void menu_opens_over_the_surface(void) {
    MenuOwner *o = make_owner();
    o.list.selected = 0;
    [o.surface refresh];
    const NSPoint at = [o rowAt:2];
    __block BOOL ran = NO;
    NSMutableArray *steps = [once_open(o, ^{
      ran = YES;
      NSWindow *w = o.menuWindow;
      SLIM_CHECK(w && w.visible && w != o.window);
      SLIM_CHECK_MSG(!w.canBecomeKeyWindow && !w.canBecomeMainWindow && !w.keyWindow, "it is never key");
      SLIM_CHECK_MSG(!w.hasShadow && !w.opaque && w.styleMask == NSWindowStyleMaskBorderless,
                     "nothing of the system's is drawn");
      SLIM_CHECK(w.level == NSPopUpMenuWindowLevel);
      const NSRect panel = o.view.openMenu.panelFrame;
      SLIM_CHECK_MSG(NSContainsRect(w.frame, panel) && w.frame.size.width > panel.size.width,
                     "the shadow has its margin");
      SLIM_CHECK_MSG(fabs(NSMinX(panel) - (at.x + 1)) <= 1, "its left edge is beside the pointer");
      SLIM_CHECK_MSG(fabs(NSMaxY([o.view.openMenu frameOfEntry:0]) - at.y) <= 1.01,
                     "the first entry's top is level with it");
      SLIM_CHECK(o.window.firstResponder == o.view && o.surface.lit.keyboard && o.surface.lit.emphasized);
      SLIM_CHECK_MSG(o.list.selected == 0, "a right press selects nothing");
      SLIM_CHECK(((SlakView *)w.contentView).drawCount == 1);
    }) mutableCopy];
    [steps addObject:mouse(NSEventTypeRightMouseUp, at, 0.1)];
    [steps addObject:^{
      SLIM_CHECK_MSG(o.view.openMenu && o.menuWindow.visible, "let go in place, it stays");
    }];
    [steps addObject:key(@"\x1B", 0)];
    SLIM_CHECK(right_press(o, 2, steps));
    SLIM_CHECK(ran && [o.asks isEqual:@[ @"list 2" ]]);
    SLIM_CHECK(!o.view.openMenu && !o.menuWindow.visible && o.picks == 0);
    SLIM_CHECK(o.window.firstResponder == o.view && o.around.rightPresses == 0);
    finish(o);
}

/* A click on an entry picks it, and so does the opening press dragged to one
 * and let go. */
static void pick_by_the_pointer(void) {
    MenuOwner *o = make_owner();
    NSMutableArray *steps = [NSMutableArray array];
    __block NSUInteger draws = 0;
    /* The menu's place follows from the press's, so an entry can be found
     * before it is opened again: once to look, once to pick. */
    __block NSPoint rename = NSZeroPoint, removed = NSZeroPoint;
    right_press(o, 2, once_open(o, ^{
      rename = [o entry:RENAME];
      removed = [o entry:REMOVE];
    }));
    [steps addObjectsFromArray:once_open(o, ^{
      draws = ((SlakView *)o.menuWindow.contentView).drawCount;
    })];
    [steps addObject:mouse(NSEventTypeRightMouseUp, [o rowAt:2], 0.1)];
    [steps addObject:mouse(NSEventTypeMouseMoved, rename, 0.5)];
    [steps addObject:^{
      SLIM_CHECK_MSG(o.view.openMenu.highlighted == RENAME, "the highlight follows the pointer");
      SLIM_CHECK(((SlakView *)o.menuWindow.contentView).drawCount == draws + 1);
    }];
    /* A disabled item takes no click. */
    [steps addObject:mouse(NSEventTypeLeftMouseDown, removed, 1)];
    [steps addObject:mouse(NSEventTypeLeftMouseUp, removed, 1.1)];
    [steps addObject:^{
      SLIM_CHECK(o.view.openMenu && o.view.openMenu.highlighted == -1);
    }];
    [steps addObject:mouse(NSEventTypeLeftMouseDown, rename, 1.5)];
    [steps addObject:mouse(NSEventTypeLeftMouseUp, rename, 1.6)];
    SLIM_CHECK(right_press(o, 2, steps));
    SLIM_CHECK_MSG(o.picks == 1 && o.pickedEntry == RENAME && o.pickedRow == 2, "the action says what was picked, on what");
    SLIM_CHECK_MSG(o.pickedAfterGone, "it is sent once the menu is gone");
    SLIM_CHECK_MSG(slak_test_menu_waits() > 15, "the blink and the fade are run through");
    /* Held, dragged to an item and let go. */
    SLIM_CHECK(right_press(o, 1, @[ mouse(NSEventTypeRightMouseDragged, NSMakePoint(rename.x, rename.y + 20), 0.1),
                                    mouse(NSEventTypeRightMouseUp, NSMakePoint(rename.x, rename.y + 20), 0.2) ]));
    SLIM_CHECK(o.picks == 2 && o.pickedEntry == RENAME && o.pickedRow == 1);
    finish(o);
}

/* A Control-click opens the menu and is spent: it selects nothing and presses
 * nothing. With no menu there it is a click like any other, and a right press
 * goes up the chain. */
static void control_click_opens_it(void) {
    MenuOwner *o = make_owner();
    NSEvent *down =
        mouse_with(NSEventTypeLeftMouseDown, o.window, [o rowAt:1], 0, NSEventModifierFlagControl);
    void (^press)(void) = ^{
      [o.view mouseDown:down];
    };
    SLIM_CHECK(slak_test_menu(press, @[
        mouse(NSEventTypeLeftMouseUp, [o rowAt:1], 0.1), ^{
          SLIM_CHECK(o.view.openMenu != nil);
        },
        key(@"\x1B", 0)
    ]));
    SLIM_CHECK([o.asks isEqual:@[ @"list 1" ]] && o.list.selected == -1 && !o.view.pressing);
    o.hasMenu = NO;
    SLIM_CHECK(slak_test_press(o.view, down, @[ mouse_with(NSEventTypeLeftMouseUp, o.window, [o rowAt:1], 0.1, 0) ]));
    SLIM_CHECK_MSG(o.list.selected == 1, "with no menu it is an ordinary click");
    [o.view rightMouseDown:mouse_with(NSEventTypeRightMouseDown, o.window, [o rowAt:1], 0, 0)];
    SLIM_CHECK(o.around.rightPresses == 1 && !o.view.openMenu);
    [o.asks removeAllObjects];
    [o.view rightMouseDown:mouse_with(NSEventTypeRightMouseDown, o.window, [o screenPoint:NSMakePoint(60, 130)], 0, 0)];
    [o.view rightMouseDown:mouse_with(NSEventTypeRightMouseDown, o.window, [o screenPoint:NSMakePoint(250, 20)], 0, 0)];
    SLIM_CHECK([o.asks isEqual:(@[ @"button -1", @"none -1" ])]);
    finish(o);
}

/* From the keyboard it opens under the selected row, and the keys pick. */
static void keyboard_opens_it_under_the_selection(void) {
    MenuOwner *o = make_owner();
    /* A click puts the keyboard on the list. */
    slak_test_press(o.view, mouse_with(NSEventTypeLeftMouseDown, o.window, [o rowAt:3], 0, 0),
                    @[ mouse_with(NSEventTypeLeftMouseUp, o.window, [o rowAt:3], 0.1, 0) ]);
    SLIM_CHECK(o.list.selected == 3 && o.surface.keyPart == o.list);
    void (^open)(void) = ^{
      [o.view showContextMenuForSelection:nil];
    };
    NSMutableArray *steps = [once_open(o, ^{
      const NSRect panel = o.view.openMenu.panelFrame;
      const NSPoint corner = [o screenPoint:NSMakePoint(10, 90)];
      SLIM_CHECK_MSG(fabs(NSMinX(panel) - (corner.x + 1)) <= 1 && fabs(NSMaxY(panel) - (corner.y + 1)) <= 1.01,
                     "it stands under the row");
      SLIM_CHECK(o.view.openMenu.highlighted == -1);
    }) mutableCopy];
    [steps addObject:key(@"\uF701", NSEventModifierFlagFunction)];
    [steps addObject:^{
      SLIM_CHECK(o.view.openMenu.highlighted == OPEN);
    }];
    [steps addObject:key(@"\r", 0)];
    SLIM_CHECK(slak_test_menu(open, steps));
    SLIM_CHECK(o.picks == 1 && o.pickedEntry == OPEN && o.pickedRow == 3 && o.pickedAfterGone);
    /* An item's chord, and the letters. */
    SLIM_CHECK(slak_test_menu(open, @[ key(@"o", NSEventModifierFlagCommand) ]));
    SLIM_CHECK(o.picks == 2 && o.pickedEntry == OPEN);
    SLIM_CHECK(slak_test_menu(open, @[ key(@"r", 0), key(@"\r", 0) ]));
    SLIM_CHECK(o.picks == 3 && o.pickedEntry == RENAME);
    SLIM_CHECK(o.window.firstResponder == o.view && o.list.selected == 3);
    /* With none, the ask goes on. */
    o.hasMenu = NO;
    [o.view showContextMenuForSelection:nil];
    SLIM_CHECK(o.around.menusAsked == 1);
    finish(o);
}

/* The first right press waiting on the application's queue, taken off it. */
static NSEvent *queued_right_press(void) {
    return [NSApp nextEventMatchingMask:NSEventMaskRightMouseDown
                              untilDate:[NSDate dateWithTimeIntervalSinceNow:0.5]
                                 inMode:NSDefaultRunLoopMode
                                dequeue:YES];
}

static void closes_with_nothing_picked(void) {
    MenuOwner *o = make_owner();
    const NSPoint outside = [o rowAt:0];
    /* A left press outside is spent. */
    SLIM_CHECK(right_press(o, 2, [once_open(o, ^{ }) arrayByAddingObject:mouse(NSEventTypeLeftMouseDown, outside, 1)]));
    SLIM_CHECK(!o.view.openMenu && !o.menuWindow.visible && slak_test_menu_waits() > 5);
    SLIM_CHECK(o.list.selected == -1);
    /* A right press outside takes it at once, and is the app's next event. */
    SLIM_CHECK(right_press(o, 2, [once_open(o, ^{ })
                                     arrayByAddingObject:mouse_with(NSEventTypeRightMouseDown, o.window, outside, 1, 0)]));
    SLIM_CHECK(!o.view.openMenu && !o.menuWindow.visible && slak_test_menu_waits() == 0);
    NSEvent *next = queued_right_press();
    SLIM_CHECK_MSG(next && next.window == o.window, "the press goes on");
    /* So does a press on the window's close button. */
    NSButton *close = [o.window standardWindowButton:NSWindowCloseButton];
    const NSRect button = [o.window convertRectToScreen:[close convertRect:close.bounds toView:nil]];
    SLIM_CHECK(right_press(o, 2, @[ mouse_with(NSEventTypeLeftMouseDown, o.window,
                                               NSMakePoint(NSMidX(button), NSMidY(button)), 1, 0) ]));
    SLIM_CHECK(slak_test_menu_waits() == 0);
    SLIM_CHECK([NSApp nextEventMatchingMask:NSEventMaskLeftMouseDown
                                  untilDate:[NSDate dateWithTimeIntervalSinceNow:0.5]
                                     inMode:NSDefaultRunLoopMode
                                    dequeue:YES] != nil);
    /* The app gives up its active state: it fades. */
    SLIM_CHECK(!right_press(o, 2, once_open(o, ^{
      [o.view.openMenu end:SLAK_MENU_APP_LEAVES];
    })));
    SLIM_CHECK(!o.view.openMenu && !o.menuWindow.visible && slak_test_menu_waits() > 5);
    /* The wheel outside leaves it open. */
    CGEventRef wheel = CGEventCreateScrollWheelEvent2(NULL, kCGScrollEventUnitLine, 1, -1, 0, 0);
    SLIM_CHECK(right_press(o, 2, @[ [NSEvent eventWithCGEvent:wheel], ^{
      SLIM_CHECK(o.view.openMenu != nil);
    },
                                    key(@".", NSEventModifierFlagCommand) ]));
    CFRelease(wheel);
    SLIM_CHECK(o.picks == 0);
    finish(o);
}

/* What it opened from goes while it is open: it is gone with it, at once, and
 * nothing is sent. */
static void teardown_while_open(void) {
    MenuOwner *o = make_owner();
    right_press(o, 2, once_open(o, ^{
      [o.window close];
      SLIM_CHECK_MSG(!o.menuWindow.visible, "the menu goes with its window");
    }));
    SLIM_CHECK(!o.view.openMenu && slak_test_menu_waits() == 0 && o.picks == 0);
    finish(o);

    o = make_owner();
    right_press(o, 2, once_open(o, ^{
      o.view.hidden = YES;
      SLIM_CHECK(!o.menuWindow.visible);
    }));
    SLIM_CHECK(!o.view.openMenu && slak_test_menu_waits() == 0);
    finish(o);

    /* The view's last owners let it go. */
    __weak SlakView *gone;
    NSWindow *menuWindow;
    @autoreleasepool {
        o = make_owner();
        gone = o.view;
        __unsafe_unretained SlakView *view = o.view;
        NSEvent *down = mouse_with(NSEventTypeRightMouseDown, o.window, [o rowAt:2], 0, 0);
        __block BOOL ran = NO;
        slak_test_menu(^{
          [view rightMouseDown:down];
        }, once_open(o, ^{
          ran = YES;
          [o.view removeFromSuperview];
          o.view = nil;
          o.surface = nil;
          SLIM_CHECK(!o.menuWindow.visible);
        }));
        SLIM_CHECK(ran && o.picks == 0);
        menuWindow = o.menuWindow;
        o.menuWindow = nil;
        finish(o);
        o = nil;
    }
    SLIM_CHECK(!menuWindow.visible);
    for (int i = 0; i < 50 && gone; i++) {
        @autoreleasepool {
            [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.02]];
        }
    }
    SLIM_CHECK_MSG(!gone, "nothing of the menu's holds the view");
}

/* An event that is no menu's is dispatched as ever. One whose handler closes
 * the menu's window has had its turn: it is not the app's next event too. */
static void an_event_that_ends_it_is_heard_once(void) {
    MenuOwner *o = make_owner();
    MenuBeside *beside = [[MenuBeside alloc] initWithContentRect:NSMakeRect(0, 0, 50, 50)
                                                       styleMask:NSWindowStyleMaskBorderless
                                                         backing:NSBackingStoreBuffered
                                                           defer:NO];
    beside.releasedWhenClosed = NO;
    beside.answer = ^{
      [o.window close];
    };
    const short mine = 7;
    NSEvent *event = [NSEvent otherEventWithType:NSEventTypeApplicationDefined
                                        location:NSZeroPoint
                                   modifierFlags:0
                                       timestamp:g_base + 1
                                    windowNumber:beside.windowNumber
                                         context:nil
                                         subtype:mine
                                           data1:0
                                           data2:0];
    SLIM_CHECK(right_press(o, 2, [once_open(o, ^{ }) arrayByAddingObject:event]));
    SLIM_CHECK(beside.heard == 1 && !o.view.openMenu && !o.menuWindow.visible && o.picks == 0);
    int again = 0;
    NSEvent *left;
    while ((left = [NSApp nextEventMatchingMask:NSEventMaskApplicationDefined
                                      untilDate:NSDate.distantPast
                                         inMode:NSDefaultRunLoopMode
                                        dequeue:YES])) {
        again += left.subtype == mine;
    }
    SLIM_CHECK_MSG(again == 0, "it is not left on the queue");
    beside.answer = nil;
    [beside close];
    finish(o);
}

static NSPoint middle(NSRect r) {
    return NSMakePoint(NSMidX(r), NSMidY(r));
}

/* The pointer resting on a parent opens its submenu, in a window of its own
 * over the menu's; it is picked from there, and both windows go together. */
static void submenu_opens_beside_its_parent(void) {
    MenuOwner *o = make_owner();
    __block NSPoint more = NSZeroPoint, open = NSZeroPoint, notes = NSZeroPoint;
    right_press(o, 2, once_open(o, ^{
      more = [o entry:MORE];
      open = [o entry:OPEN];
    }));
    __block NSWindow *sub;
    void (^opened)(void) = ^{
      SlakMenuTracking *menu = o.view.openMenu;
      sub = menu.submenuWindow;
      SLIM_CHECK(sub.visible && sub != menu.window && !sub.canBecomeKeyWindow && !sub.hasShadow);
      SLIM_CHECK(sub.level == NSPopUpMenuWindowLevel && menu.highlighted == MORE && menu.submenuHighlighted == -1);
      const NSRect parent = menu.panelFrame, panel = menu.submenuFrame;
      SLIM_CHECK_MSG(fabs(NSMinX(panel) - (NSMaxX(parent) - 5)) <= 1, "it overlaps its parent by 5");
      SLIM_CHECK_MSG(fabs(NSMaxY([menu frameOfSubEntry:MAIL]) - NSMaxY([menu frameOfEntry:MORE])) <= 1.01,
                     "its first item is level with the parent");
      notes = middle([menu frameOfSubEntry:NOTES]);
    };
    SLIM_CHECK(right_press(o, 2, @[
        mouse(NSEventTypeRightMouseUp, [o rowAt:2], 0.1), mouse(NSEventTypeMouseMoved, more, 0.5), ^{
          SLIM_CHECK_MSG(!o.view.openMenu.submenuWindow, "not at once");
        },
        NSNull.null, opened,
        /* Along the menu, it closes. */
        mouse(NSEventTypeMouseMoved, open, 1.5), ^{
          SLIM_CHECK(!sub.visible && !o.view.openMenu.submenuWindow && o.view.openMenu.highlighted == OPEN);
          SLIM_CHECK(NSIsEmptyRect(o.view.openMenu.submenuFrame));
        },
        key(@"\x1B", 0)
    ]));
    SLIM_CHECK(o.picks == 0);
    SLIM_CHECK(right_press(o, 2, @[
        mouse(NSEventTypeRightMouseUp, [o rowAt:2], 0.1), mouse(NSEventTypeMouseMoved, more, 0.5), NSNull.null, opened,
        mouse(NSEventTypeMouseMoved, notes, 1.5), ^{
          SLIM_CHECK(sub.visible && o.view.openMenu.submenuHighlighted == NOTES && o.view.openMenu.highlighted == MORE);
        },
        mouse(NSEventTypeLeftMouseDown, notes, 1.6), mouse(NSEventTypeLeftMouseUp, notes, 1.7)
    ]));
    SLIM_CHECK(o.picks == 1 && o.pickedEntry == MORE && o.pickedSubEntry == NOTES && o.pickedAfterGone);
    SLIM_CHECK(!sub.visible);
    /* A right press outside takes both at once, and one in the submenu's
     * shadow falls on what is beneath. */
    SLIM_CHECK(right_press(o, 2, @[
        mouse(NSEventTypeMouseMoved, more, 0.5), NSNull.null, opened,
        mouse_with(NSEventTypeRightMouseDown, o.window, [o rowAt:0], 1.5, 0)
    ]));
    SLIM_CHECK(!sub.visible && !o.view.openMenu && slak_test_menu_waits() == 0);
    /* Its window goes: so do both. */
    right_press(o, 2, @[ mouse(NSEventTypeMouseMoved, more, 0.5), NSNull.null, opened, ^{
      [o.window close];
      SLIM_CHECK(!sub.visible);
    } ]);
    SLIM_CHECK(!o.view.openMenu && o.picks == 1);
    finish(o);
}

/* Right opens it with its first item highlighted, Left closes it. */
static void submenu_by_the_keys(void) {
    MenuOwner *o = make_owner();
    __block NSWindow *sub;
    NSArray *enter = @[ key(@"m", 0), key(@"\uF703", NSEventModifierFlagFunction), ^{
      sub = o.view.openMenu.submenuWindow;
      SLIM_CHECK(sub.visible && o.view.openMenu.highlighted == MORE && o.view.openMenu.submenuHighlighted == MAIL);
    } ];
    SLIM_CHECK(right_press(o, 2, [enter arrayByAddingObjectsFromArray:@[
        key(@"\uF702", NSEventModifierFlagFunction), ^{
          SLIM_CHECK(!sub.visible && !o.view.openMenu.submenuWindow && o.view.openMenu.highlighted == MORE);
        },
        key(@"\x1B", 0)
    ]]));
    SLIM_CHECK(right_press(o, 2, [enter arrayByAddingObjectsFromArray:@[
        key(@"\uF701", NSEventModifierFlagFunction), key(@"\r", 0)
    ]]));
    SLIM_CHECK(o.picks == 1 && o.pickedEntry == MORE && o.pickedSubEntry == NOTES && !sub.visible);
    /* A chord of the submenu's picks it, open or not. */
    SLIM_CHECK(right_press(o, 2, @[ key(@"n", NSEventModifierFlagCommand) ]));
    SLIM_CHECK(o.picks == 2 && o.pickedSubEntry == NOTES);
    finish(o);
}

/* The entries as they are cut, in the menu's window from its top. */
static NSRect cut(MenuOwner *o) {
    return ((SlakView *)o.menuWindow.contentView).items[1].frame;
}

static void menu_too_tall_is_cut_and_scrolls(void) {
    MenuOwner *o = make_owner();
    o.tall = YES;
    const NSRect visible = o.window.screen.visibleFrame, full = o.window.screen.frame;
    __block NSRect panel, window;
    __block NSPoint arrow = NSZeroPoint, inside = NSZeroPoint;
    __block NSUInteger draws = 0;
    NSArray *first = once_open(o, ^{
      panel = o.view.openMenu.panelFrame;
      window = o.menuWindow.frame;
      draws = ((SlakView *)o.menuWindow.contentView).drawCount;
      arrow = NSMakePoint(NSMinX(panel) + 20, NSMinY(panel) + SLAK_MENU_ARROW / 2);
      inside = NSMakePoint(NSMinX(panel) + 20, NSMidY(panel));
      SLIM_CHECK_MSG(fabs(NSMinY(panel) - (NSMinY(visible) + 6)) <= 1.01, "it is cut at the bottom of the screen");
      SLIM_CHECK(NSMinY([o.view.openMenu frameOfEntry:TALL_COUNT - 1]) < NSMinY(panel));
      SLIM_CHECK(draws == 2 && ((SlakView *)o.menuWindow.contentView).items.count == 2);
      const CGFloat clear = NSHeight(window) - NSMaxY(cut(o)) - (NSMinY(panel) - NSMinY(window));
      SLIM_CHECK_MSG(fabs(clear - SLAK_MENU_ARROW) < 1.01, "the entries stop above the lower arrow");
    });
    right_press(o, 2, first);
    NSMutableArray *steps = [first mutableCopy];
    [steps addObject:mouse(NSEventTypeRightMouseUp, [o rowAt:2], 0.1)];
    [steps addObject:mouse(NSEventTypeMouseMoved, arrow, 0.5)];
    for (int i = 0; i < 3; i++) {
        [steps addObject:NSNull.null];
    }
    [steps addObject:^{
      const NSRect now = o.view.openMenu.panelFrame;
      SLIM_CHECK_MSG(NSMaxY(now) > NSMaxY(panel) + 40 && fabs(NSMinY(now) - NSMinY(panel)) < 0.01,
                     "resting on the lower arrow, it grows upward");
      SLIM_CHECK(NSMaxY([o.view.openMenu frameOfEntry:0]) < NSMaxY(now));
      SLIM_CHECK_MSG(NSEqualRects(o.menuWindow.frame, window) && NSContainsRect(window, now),
                     "in a window that had the room");
      SLIM_CHECK(((SlakView *)o.menuWindow.contentView).drawCount > draws);
    }];
    for (int i = 0; i < 50; i++) {
        [steps addObject:NSNull.null];
    }
    [steps addObject:^{
      const NSRect now = o.view.openMenu.panelFrame;
      SLIM_CHECK_MSG(fabs(NSMaxY(now) - (NSMaxY(full) - 6)) <= 1.01, "as far as the top of the screen");
      SLIM_CHECK_MSG(NSMinY([o.view.openMenu frameOfEntry:0]) > NSMaxY(now), "and then it scrolls");
      const CGFloat above = NSMinY(cut(o)) - (NSMaxY(window) - NSMaxY(now));
      SLIM_CHECK_MSG(fabs(above - SLAK_MENU_ARROW) < 1.01, "with an arrow above");
      SLIM_CHECK(o.view.openMenu.highlighted == -1);
    }];
    /* The ends, by the keys. */
    [steps addObject:key(@"\uF72B", NSEventModifierFlagFunction)];
    [steps addObject:^{
      const NSRect last = [o.view.openMenu frameOfEntry:TALL_COUNT - 1], now = o.view.openMenu.panelFrame;
      SLIM_CHECK(o.view.openMenu.highlighted == TALL_COUNT - 1 && NSContainsRect(now, last));
      const CGFloat bottom = NSMaxY(window) - NSMaxY(cut(o));
      SLIM_CHECK_MSG(fabs(bottom - NSMinY(last)) < 0.51, "no arrow at the end, and the last entry whole");
    }];
    [steps addObject:key(@"\uF729", NSEventModifierFlagFunction)];
    [steps addObject:^{
      SLIM_CHECK(o.view.openMenu.highlighted == 0 && NSContainsRect(o.view.openMenu.panelFrame, [o.view.openMenu frameOfEntry:0]));
    }];
    [steps addObject:key(@"\x1B", 0)];
    SLIM_CHECK(right_press(o, 2, steps));

    /* The wheel over it moves it by whole items, and the highlight stays under
     * the pointer. */
    CGEventRef wheel = CGEventCreateScrollWheelEvent2(NULL, kCGScrollEventUnitLine, 1, -3, 0, 0);
    CGEventSetLocation(wheel, CGPointMake(inside.x, NSMaxY(NSScreen.screens.firstObject.frame) - inside.y));
    __block CGFloat top = 0;
    __block int lit = -1;
    SLIM_CHECK(right_press(o, 2, @[
        mouse(NSEventTypeRightMouseUp, [o rowAt:2], 0.1), mouse(NSEventTypeMouseMoved, inside, 0.5), ^{
          top = NSMaxY([o.view.openMenu frameOfEntry:0]);
          lit = o.view.openMenu.highlighted;
        },
        [NSEvent eventWithCGEvent:wheel], ^{
          const int now = o.view.openMenu.highlighted;
          SLIM_CHECK(lit >= 0 && now > lit && NSPointInRect(inside, [o.view.openMenu frameOfEntry:now]));
          SLIM_CHECK(NSMaxY([o.view.openMenu frameOfEntry:0]) > top + 1);
        },
        key(@"\x1B", 0)
    ]));
    CFRelease(wheel);
    SLIM_CHECK(o.picks == 0);
    finish(o);
}

/* A popup button at `at` in the owner's surface, with its menu, noting each
 * look it is drawn with. */
static SlakPart *add_popup(MenuOwner *o, slim_point at, NSMutableArray<NSNumber *> *looks) {
    SlakPart *popup =
        [o.surface addPart:SlakPartPopup
                        id:3
                        at:at
                      draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                        [looks addObject:@(look.pointer)];
                        const slim_color fill = slim_rgba(0, look.pointer == SLIM_POINTER_ACTIVE, 0, 1);
                        const slim_rect box = {origin.x, origin.y, 80, 24};
                        slim_dl_quad(list, itemId, &(slim_quad){.rect = box, .fill = fill, .fill_end = fill});
                        return box;
                      }];
    __weak MenuOwner *weak = o;
    popup.popupMenu = ^SlakMenu *(SlakPart *part) {
      return [weak menuOn:part row:-1];
    };
    [o.surface refresh];
    return popup;
}

/* A press opens a popup button's menu 3 points below it, their left edges
 * level, with nothing highlighted and the button lit until it is gone; and
 * the keyboard stays where it was. */
static void popup_button_drops_its_menu(void) {
    MenuOwner *o = make_owner();
    NSMutableArray<NSNumber *> *looks = [NSMutableArray array];
    SlakPart *popup = add_popup(o, (slim_point){150, 60}, looks);
    const NSPoint on = [o screenPoint:NSMakePoint(190, 72)], corner = [o screenPoint:NSMakePoint(150, 84)];
    NSEvent *down = mouse_with(NSEventTypeLeftMouseDown, o.window, on, 0, 0);
    void (^press)(void) = ^{
      [o.view mouseDown:down];
    };
    SlakPart *held = o.surface.keyPart;
    /* Once to find the item, and once to pick it. */
    __block NSPoint rename = NSZeroPoint;
    slak_test_menu(press, once_open(o, ^{
      rename = [o entry:RENAME];
    }));
    NSMutableArray *steps = [once_open(o, ^{
      const NSRect panel = o.view.openMenu.panelFrame;
      SLIM_CHECK_MSG(fabs(NSMinX(panel) - corner.x) <= 1 && fabs(corner.y - 3 - NSMaxY(panel)) <= 1,
                     "3 points under it, left edges level");
      SLIM_CHECK(o.view.openMenu.highlighted == -1);
      SLIM_CHECK_MSG(looks.lastObject.intValue == SLIM_POINTER_ACTIVE, "it is lit");
    }) mutableCopy];
    [steps addObject:mouse(NSEventTypeLeftMouseUp, on, 0.1)];
    [steps addObject:^{
      SLIM_CHECK_MSG(o.view.openMenu != nil, "let go in place, it stays");
    }];
    [steps addObject:mouse(NSEventTypeLeftMouseDown, rename, 1)];
    [steps addObject:mouse(NSEventTypeLeftMouseUp, rename, 1.1)];
    SLIM_CHECK(slak_test_menu(press, steps));
    SLIM_CHECK(o.picks == 1 && o.pickedEntry == RENAME && o.pickedRow == -1 && o.pickedAfterGone);
    SLIM_CHECK_MSG(looks.lastObject.intValue != SLIM_POINTER_ACTIVE, "and unlit after");
    SLIM_CHECK(o.surface.keyPart == held && !o.view.pressing);
    /* Held, dragged to an item and let go. */
    SLIM_CHECK(slak_test_menu(press, @[
        mouse(NSEventTypeLeftMouseDragged, rename, 0.1), mouse(NSEventTypeLeftMouseUp, rename, 0.2)
    ]));
    SLIM_CHECK(o.picks == 2 && o.pickedEntry == RENAME);
    /* A press on the button closes it, and is spent. */
    SLIM_CHECK(slak_test_menu(
        press, @[ mouse(NSEventTypeLeftMouseUp, on, 0.1), mouse(NSEventTypeLeftMouseDown, on, 1) ]));
    SLIM_CHECK(!o.view.openMenu && o.picks == 2);
    /* Disabled, or with no menu to give, it opens nothing. */
    [o.asks removeAllObjects];
    popup.enabled = NO;
    [o.surface refresh];
    slak_test_press(o.view, down, @[ mouse_with(NSEventTypeLeftMouseUp, o.window, on, 0.1, 0) ]);
    SLIM_CHECK(o.asks.count == 0);
    popup.enabled = YES;
    o.hasMenu = NO;
    SLIM_CHECK(slak_test_press(o.view, down, @[ mouse_with(NSEventTypeLeftMouseUp, o.window, on, 0.1, 0) ]));
    SLIM_CHECK(o.asks.count == 1 && !o.view.openMenu && o.picks == 2);
    finish(o);
}

/* With no room under the button the menu goes above it, 3 points clear. */
static void popup_button_opens_above(void) {
    MenuOwner *o = make_owner();
    add_popup(o, (slim_point){150, 60}, [NSMutableArray array]);
    const NSRect visible = NSScreen.screens.firstObject.visibleFrame;
    [o.window setFrameOrigin:NSMakePoint(NSMinX(visible) + 200, NSMinY(visible) - 100)];
    const NSPoint on = [o screenPoint:NSMakePoint(190, 72)], corner = [o screenPoint:NSMakePoint(150, 60)];
    NSEvent *down = mouse_with(NSEventTypeLeftMouseDown, o.window, on, 0, 0);
    SLIM_CHECK(slak_test_menu(^{
      [o.view mouseDown:down];
    }, @[ ^{
      const NSRect panel = o.view.openMenu.panelFrame;
      SLIM_CHECK(fabs(NSMinX(panel) - corner.x) <= 1 && fabs(NSMinY(panel) - (corner.y + 3)) <= 1);
    }, key(@"\x1B", 0) ]));
    finish(o);
}

/* Space and Down open it from the keyboard with nothing highlighted; Up and
 * Return do not, as a pull-down's do not. */
static void popup_button_by_the_keys(void) {
    MenuOwner *o = make_owner();
    o.view.fullKeyboardAccessOverride = @YES;
    SlakPart *popup = add_popup(o, (slim_point){150, 60}, [NSMutableArray array]);
    for (int i = 0; i < 4 && o.surface.keyPart != popup; i++) {
        [o.view keyDown:key(@"\t", 0)];
    }
    SLIM_CHECK(o.surface.keyPart == popup && o.surface.byKeyboard);
    [o.asks removeAllObjects];
    NSEvent *arrow = key(@"\uF701", NSEventModifierFlagFunction);
    void (^ways[])(void) = {
        ^{
          [o.view keyDown:arrow];
        },
        ^{
          [(id)o.view performClick:nil];
        },
    };
    for (int i = 0; i < 2; i++) {
        SLIM_CHECK(slak_test_menu(ways[i], @[
            ^{
              const NSPoint corner = [o screenPoint:NSMakePoint(150, 84)];
              const NSRect panel = o.view.openMenu.panelFrame;
              SLIM_CHECK(o.view.openMenu && o.view.openMenu.highlighted == -1);
              SLIM_CHECK(fabs(NSMinX(panel) - corner.x) <= 1 && fabs(corner.y - 3 - NSMaxY(panel)) <= 1);
            },
            arrow, key(@"\r", 0)
        ]));
        SLIM_CHECK(o.picks == i + 1 && o.pickedEntry == OPEN && o.pickedAfterGone);
        SLIM_CHECK(o.surface.keyPart == popup && o.surface.byKeyboard);
    }
    SLIM_CHECK(o.asks.count == 2);
    [o.view keyDown:key(@"\uF700", NSEventModifierFlagFunction)];
    [o.view keyDown:key(@"\r", 0)];
    SLIM_CHECK_MSG(o.asks.count == 2 && !o.view.openMenu, "Up and Return open nothing");
    finish(o);
}

const slim_test_case slak_menu_open_tests[] = {
    {"slak menu: a right press opens it over the surface, which stays as it was", menu_opens_over_the_surface},
    {"slak menu: a pick by the pointer is reported once the menu is gone", pick_by_the_pointer},
    {"slak menu: a Control-click opens it, and is a click where there is none", control_click_opens_it},
    {"slak menu: from the keyboard it opens under the selection", keyboard_opens_it_under_the_selection},
    {"slak menu: what closes it with nothing picked", closes_with_nothing_picked},
    {"slak menu: it goes with what it opened from", teardown_while_open},
    {"slak menu: an event whose handler ends it is heard once", an_event_that_ends_it_is_heard_once},
    {"slak menu: a submenu opens beside its parent, and goes with it", submenu_opens_beside_its_parent},
    {"slak menu: Right opens a submenu and Left closes it", submenu_by_the_keys},
    {"slak menu: one too tall for the screen is cut, grows and scrolls", menu_too_tall_is_cut_and_scrolls},
    {"slak menu: a popup button drops its menu, lit while it is open", popup_button_drops_its_menu},
    {"slak menu: a popup button with no room below opens above", popup_button_opens_above},
    {"slak menu: Space and Down open a popup button", popup_button_by_the_keys},
    {NULL, NULL},
};
