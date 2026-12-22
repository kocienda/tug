/*
 * SlakMenu.m — see SlakMenu.h.
 */
#import "SlakMenu.h"

#import "slak_trace.h"

#import "SlakView.h"
#import "SlakViewTrace.h"

#include "slim_tokens.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#pragma mark - The menu's data

static char *copied_text(const char *text) {
    return text ? strdup(text) : NULL;
}

static slim_menu *copied_menu(const slim_menu *menu) {
    slim_menu_item *items = calloc((size_t)MAX(menu->count, 1), sizeof *items);
    for (int i = 0; i < menu->count; i++) {
        items[i] = menu->items[i];
        items[i].label = copied_text(items[i].label);
        items[i].icon = copied_text(items[i].icon);
        items[i].shortcut = copied_text(items[i].shortcut);
        items[i].reason = copied_text(items[i].reason);
        items[i].submenu = items[i].submenu ? copied_menu(items[i].submenu) : NULL;
    }
    slim_menu *copy = malloc(sizeof *copy);
    *copy = (slim_menu){items, menu->count};
    return copy;
}

static void free_menu(const slim_menu *menu) {
    if (!menu) {
        return;
    }
    for (int i = 0; i < menu->count; i++) {
        const slim_menu_item *item = &menu->items[i];
        free((void *)item->label);
        free((void *)item->icon);
        free((void *)item->shortcut);
        free((void *)item->reason);
        free_menu(item->submenu);
    }
    free((void *)menu->items);
    free((void *)menu);
}

@interface SlakMenu ()
@property(nonatomic) int pickedEntry, pickedSubEntry;
@property(nonatomic, nullable) const slim_menu_item *pickedItem;
@end

@implementation SlakMenu

- (instancetype)initWithMenu:(const slim_menu *)menu ui:(slim_ui *)ui {
    if ((self = [super init])) {
        _menu = copied_menu(menu);
        _ui = ui;
        _pickedEntry = _pickedSubEntry = -1;
        _row = -1;
    }
    return self;
}

- (void)dealloc {
    free_menu(_menu);
}

@end

#pragma mark - Its window

@interface SlakMenuWindow : NSWindow
@end

@implementation SlakMenuWindow

- (BOOL)canBecomeKeyWindow {
    return NO;
}

- (BOOL)canBecomeMainWindow {
    return NO;
}

/* It stands where the rules put it, over the menu bar if they say so. */
- (NSRect)constrainFrameRect:(NSRect)frame toScreen:(NSScreen *)screen {
    (void)screen;
    return frame;
}

@end

/* The view a menu is drawn in. It hears the pointer whether or not the app is
 * active, since a right-click opens a menu in a window behind another app's
 * without bringing it forward. */
@interface SlakMenuView : SlakView
@end

@implementation SlakMenuView

- (instancetype)initWithFrame:(NSRect)frame {
    if ((self = [super initWithFrame:frame])) {
        for (NSTrackingArea *area in [self.trackingAreas copy]) {
            [self removeTrackingArea:area];
        }
        [self addTrackingArea:[[NSTrackingArea alloc] initWithRect:NSZeroRect
                                                           options:NSTrackingMouseEnteredAndExited |
                                                                   NSTrackingMouseMoved | NSTrackingActiveAlways |
                                                                   NSTrackingInVisibleRect
                                                             owner:self
                                                          userInfo:nil]];
        /* Drawn from the moment it opens, whatever has been reported. */
        self.windowVisibleOverride = @YES;
    }
    return self;
}

- (BOOL)acceptsFirstResponder {
    return NO;
}

@end

/* The rules' space is the screen's with y down from the top of the first
 * screen; AppKit's is y up from its bottom. */
static CGFloat screens_top(void) {
    return NSMaxY(NSScreen.screens.firstObject.frame);
}

static slim_rect to_rules(NSRect r) {
    return (slim_rect){(float)r.origin.x, (float)(screens_top() - NSMaxY(r)), (float)r.size.width,
                       (float)r.size.height};
}

static NSRect from_rules(slim_rect r) {
    return NSMakeRect(r.x, screens_top() - r.y - r.h, r.w, r.h);
}

/* An open menu's panel in its window: its measure, and what it shows. One too
 * tall for its room is two items, the cut panel with its arrows and the
 * entries over it, since an item is cut to its own frame. */
@interface SlakMenuPanel : NSObject
@property(nonatomic, readonly) NSWindow *window;
@property(nonatomic, readonly) slim_menu_size size;
/* The first entry's top, below the panel's. */
@property(nonatomic, readonly) float firstTop;
@end

@implementation SlakMenuPanel {
    const slim_menu *_menu;
    slim_ui *_ui;
    slak_menu_extent *_extents;
    SlakMenuView *_view;
    /* The entries of a cut menu, or nil. */
    SlakItem *_entries;
    slim_id _id;
    slak_menu_view _shown;
    int _lit;
    /* The whole points around the panel that its shadow needs. */
    CGFloat _margin;
    /* The entries' left edge in the panel, and the last one's bottom. */
    float _inset, _lastBottom;
}

- (instancetype)initWithMenu:(const slim_menu *)menu ui:(slim_ui *)ui {
    if ((self = [super init])) {
        _menu = menu;
        _ui = ui;
        _lit = -1;
        _id = slim_id_child(slim_id_root(), "slak-menu");
        slim_rect *boxes = calloc((size_t)MAX(menu->count, 1), sizeof *boxes);
        _size = slim_menu_measure(ui, menu, boxes);
        _extents = calloc((size_t)MAX(menu->count, 1), sizeof *_extents);
        for (int i = 0; i < menu->count; i++) {
            _extents[i] = (slak_menu_extent){boxes[i].y, boxes[i].h};
            _inset = fmaxf(_inset, boxes[i].x);
            _lastBottom = boxes[i].y + boxes[i].h;
        }
        _firstTop = menu->count > 0 ? boxes[0].y : 0;
        free(boxes);
        const slim_rect p = _size.panel, c = _size.cast;
        _margin = ceil(fmax(fmax(p.x - c.x, p.y - c.y), fmax(c.x + c.w - p.x - p.w, c.y + c.h - p.y - p.h)));
        _margin = fmax(_margin, 0);
    }
    return self;
}

- (void)dealloc {
    free(_extents);
}

/* The panel as the rules see it once it is at `place`, on whole points, so
 * its text is drawn as it is at rest in a window. */
- (slak_menu_view)viewAt:(slak_menu_place)place {
    const float y = floorf(place.frame.y);
    place.grow_top = fminf(ceilf(place.grow_top), y);
    place.frame.x = floorf(place.frame.x);
    place.frame.y = y;
    return slak_menu_view_make(_menu, _extents, _size.panel.h, place);
}

- (void)open:(const slak_menu_view *)shown {
    _shown = *shown;
    /* It holds what the menu may grow into, clear until it does: the window
     * then never changes size under a menu that is moving. */
    slim_rect most = shown->frame;
    most.y = shown->grow_top;
    most.h += shown->frame.y - shown->grow_top;
    NSRect frame = NSInsetRect(from_rules(most), -_margin, -_margin);
    /* Out to whole points below and to the right, where the panel may end
     * part of the way through one. */
    const CGFloat height = ceil(frame.size.height);
    frame.origin.y -= height - frame.size.height;
    frame.size = NSMakeSize(ceil(frame.size.width), height);
    NSWindow *window = [[SlakMenuWindow alloc] initWithContentRect:frame
                                                         styleMask:NSWindowStyleMaskBorderless
                                                           backing:NSBackingStoreBuffered
                                                             defer:NO];
    window.releasedWhenClosed = NO;
    window.level = NSPopUpMenuWindowLevel;
    window.opaque = NO;
    window.backgroundColor = NSColor.clearColor;
    window.hasShadow = NO;
    window.animationBehavior = NSWindowAnimationBehaviorNone;
    window.collectionBehavior = NSWindowCollectionBehaviorTransient | NSWindowCollectionBehaviorIgnoresCycle |
                                NSWindowCollectionBehaviorFullScreenAuxiliary;
    _window = window;
    _view = [[SlakMenuView alloc] initWithFrame:NSMakeRect(0, 0, frame.size.width, frame.size.height)];
    window.contentView = _view;
    __weak SlakMenuPanel *weakSelf = self;
    const BOOL cut = slak_menu_more_below(shown);
    SlakItem *panel = [[SlakItem alloc] initWithId:_id
                                             frame:NSMakeRect(0, 0, frame.size.width, frame.size.height)
                                             build:^(slim_display_list *list, float w, float h) {
                                               (void)w;
                                               (void)h;
                                               [weakSelf drawPanel:list cut:cut];
                                             }];
    if (cut) {
        _entries = [[SlakItem alloc] initWithId:slim_id_child(_id, "entries")
                                          frame:[self entriesFrame]
                                          build:^(slim_display_list *list, float w, float h) {
                                            (void)w;
                                            [weakSelf drawEntries:list height:h];
                                          }];
        _view.items = @[ panel, _entries ];
    } else {
        _view.items = @[ panel ];
    }
    [window orderFrontRegardless];
}

/* The panel's top-left corner in the window. */
- (slim_point)origin {
    return (slim_point){(float)_margin, (float)_margin + _shown.frame.y - _shown.grow_top};
}

- (void)drawPanel:(slim_display_list *)list cut:(BOOL)cut {
    const slim_point at = [self origin];
    if (!cut) {
        slim_menu_draw(list, _ui, _id, at, _menu, _lit);
        return;
    }
    slim_menu_draw_panel(list, _ui, _id, (slim_rect){at.x, at.y, _shown.frame.w, _shown.frame.h},
                         slak_menu_more_above(&_shown), slak_menu_more_below(&_shown));
}

/* What shows of a cut menu's entries: all that is clear of an arrow, and at an
 * end with none, of the panel's padding. */
- (NSRect)entriesFrame {
    const float top = slak_menu_more_above(&_shown) ? SLAK_MENU_ARROW : _firstTop;
    const float below = slak_menu_more_below(&_shown) ? SLAK_MENU_ARROW : _size.panel.h - _lastBottom;
    return NSMakeRect(0, [self origin].y + top, 2 * _margin + _size.panel.w, fmaxf(_shown.frame.h - top - below, 0));
}

- (void)drawEntries:(slim_display_list *)list height:(float)h {
    const float left = (float)_margin;
    /* The panel's own ground, so the text is drawn on it as an uncut menu's
     * is. */
    const slim_color ground = slim_token_color(_ui->theme, "tugx-menu-bg", (slim_color){0, 0, 0, 0});
    slim_dl_quad(list, slim_id_child(_id, "ground"),
                 &(slim_quad){.rect = {left + _inset, 0, _size.panel.w - 2 * _inset, h}, .fill = ground, .fill_end = ground});
    const float top = (float)_entries.frame.origin.y - [self origin].y;
    slim_menu_draw_entries(list, _ui, _id, (slim_point){left, -_shown.scroll - top}, _menu, _lit);
}

/* Shows the menu as `view` has it, with entry `lit` highlighted, -1 for
 * none. */
- (void)show:(const slak_menu_view *)view lit:(int)lit {
    if (lit == _lit && view->scroll == _shown.scroll && view->frame.y == _shown.frame.y &&
        view->frame.h == _shown.frame.h) {
        return;
    }
    _lit = lit;
    _shown = *view;
    _entries.frame = [self entriesFrame];
    [_view update];
}

- (void)close {
    [_window orderOut:nil];
    [_window close];
    _window.contentView = [[NSView alloc] initWithFrame:NSZeroRect];
}

@end

#pragma mark - Following it

/* The subtype of the event that wakes the loop to find that it was ended. */
static const short kWake = 0x5AC;

@interface SlakMenuTracking () {
    SlakView *_view;
    SlakMenuPanel *_panel;
    /* The open submenu's, or nil. */
    SlakMenuPanel *_submenu;
    slak_menu_screen _screen;
    slak_menu_track _track;
    slak_menu_result _result;
    id _outside;
    /* The menu's last traced line, and its submenu's; nil while not open. */
    NSString *_traced[2];
}
@end

@implementation SlakMenuTracking

+ (void)open:(SlakMenu *)menu from:(SlakView *)view press:(NSEvent *)event anchor:(NSRect)anchor {
    [self open:menu from:view press:event anchor:anchor popup:NO];
}

+ (void)popUp:(SlakMenu *)menu from:(SlakView *)view press:(NSEvent *)event button:(NSRect)button {
    [self open:menu from:view press:event anchor:button popup:YES];
}

+ (void)open:(SlakMenu *)menu
        from:(SlakView *)view
       press:(NSEvent *)event
      anchor:(NSRect)anchor
       popup:(BOOL)popup {
    if (!view.window || view.openMenu || menu.menu->count == 0) {
        return;
    }
    /* The loop runs inside this call, where the view's last owner may let it
     * go: the tracking holds the view and the menu until it is over. */
    __attribute__((objc_precise_lifetime)) SlakMenuTracking *tracking = [[self alloc] initWithMenu:menu view:view];
    menu.pickedEntry = menu.pickedSubEntry = -1;
    menu.pickedItem = NULL;
    [tracking openByPress:event anchor:anchor popup:popup];
    view.openMenu = tracking;
    NSEvent *unspent = [tracking landed:[tracking follow]];
    [tracking leave];
    view.openMenu = nil;
    [tracking stopWatching];
    [view menuClosed];
    if (unspent) {
        [tracking passOn:unspent];
    }
    [tracking sendAction];
}

- (instancetype)initWithMenu:(SlakMenu *)menu view:(SlakView *)view {
    if ((self = [super init])) {
        _menu = menu;
        _view = view;
        _panel = [[SlakMenuPanel alloc] initWithMenu:menu.menu ui:menu.ui];
    }
    return self;
}

- (NSWindow *)window {
    return _panel.window;
}

- (int)highlighted {
    return _track.highlighted[0];
}

- (NSRect)panelFrame {
    return from_rules(_track.views[0].frame);
}

- (NSRect)frameOfEntry:(int)entry {
    return from_rules(slak_menu_entry_frame(&_track.views[0], entry));
}

- (NSWindow *)submenuWindow {
    return _submenu.window;
}

- (int)submenuHighlighted {
    return _track.highlighted[1];
}

- (NSRect)submenuFrame {
    return _submenu ? from_rules(_track.views[1].frame) : NSZeroRect;
}

- (NSRect)frameOfSubEntry:(int)entry {
    return _submenu ? from_rules(slak_menu_entry_frame(&_track.views[1], entry)) : NSZeroRect;
}

#pragma mark What a trace is told

/* The lines the native reference writes of its own menus
 * (`tugslim/reference/Menus.m`): what opened, where each entry stands, the
 * highlight, and what closed. A menu's panel is written too, since its window
 * is larger by the shadow's margin and by what it may grow into. */

static NSString *traced_rect(slim_rect r) {
    return [NSString stringWithFormat:@"%.1f,%.1f,%.1fx%.1f", r.x, r.y, r.w, r.h];
}

static const char *traced_entry(const slim_menu *menu, int entry) {
    if (entry < 0) {
        return "none";
    }
    const slim_menu_item *item = &menu->items[entry];
    return item->kind == SLIM_MENU_SEPARATOR ? "separator" : item->label ?: "";
}

- (NSString *)tracedName:(int)level {
    return level ? @(_menu.menu->items[_track.submenu].label) : _menu.traceName ?: @"menu";
}

- (void)traceMenu:(int)level {
    if (!slak_trace_is_open()) {
        return;
    }
    const slak_menu_view *view = &_track.views[level];
    NSString *name = [self tracedName:level];
    if (!_traced[level]) {
        slak_trace(SLAK_TRACE_STATE, "menu", @"opened menu=%@ highlighted=%s", name,
                   traced_entry(view->menu, _track.highlighted[level]));
        const NSPoint pointer = NSEvent.mouseLocation;
        slak_trace(SLAK_TRACE_STATE, "menu", @"pointer=%.1f,%.1f", pointer.x, screens_top() - pointer.y);
        for (int i = 0; i < view->menu->count; i++) {
            slak_trace(SLAK_TRACE_STATE, "menu", @"item menu=%@ item=%s frame=%@", name, traced_entry(view->menu, i),
                       traced_rect(slak_menu_entry_frame(view, i)));
        }
    }
    NSString *now = [NSString stringWithFormat:@"now menu=%@ highlighted=%s first=%@ panel=%@", name,
                                               traced_entry(view->menu, _track.highlighted[level]),
                                               traced_rect(slak_menu_entry_frame(view, 0)), traced_rect(view->frame)];
    if (![_traced[level] isEqualToString:now]) {
        _traced[level] = now;
        slak_trace(SLAK_TRACE_STATE, "menu", @"%@", now);
    }
}

- (void)traceClosed:(int)level {
    if (_traced[level]) {
        /* By the name it opened with: another submenu may be asked for. */
        NSString *name = [_traced[level] componentsSeparatedByString:@" highlighted="][0];
        slak_trace(SLAK_TRACE_STATE, "menu", @"closed %@", [name substringFromIndex:strlen("now ")]);
        _traced[level] = nil;
    }
}

/* An event the loop took. The pointer's moves are left out, since the
 * highlights say where it went, except under SLIM_READING_MENU_MOVES. */
static void trace_event(NSEvent *event) {
    if (!slak_trace_is_open() || !event) {
        return;
    }
    if (event.type != NSEventTypeMouseMoved) {
        slak_trace(SLAK_TRACE_EVENT, "menuloop", @"%@", slak_trace_event(event));
    } else if (getenv("SLIM_READING_MENU_MOVES")) {
        const NSPoint at = NSEvent.mouseLocation;
        slak_trace(SLAK_TRACE_EVENT, "menuloop", @"mouseMoved screen=%.1f,%.1f", at.x, screens_top() - at.y);
    }
}

#pragma mark Its place and its loop

/* Where an event was, on the screen. One with no window says so already. */
static NSPoint screen_point(NSEvent *event) {
    return event.window ? [event.window convertPointToScreen:event.locationInWindow] : event.locationInWindow;
}

static slim_point rules_point(NSEvent *event) {
    const NSPoint p = screen_point(event);
    return (slim_point){(float)p.x, (float)(screens_top() - p.y)};
}

/* When an event was made. One made by a program may not say. */
static double event_time(NSEvent *event) {
    return event.timestamp > 0 ? event.timestamp : NSProcessInfo.processInfo.systemUptime;
}

- (slak_menu_screen)screenAt:(NSPoint)p {
    NSScreen *screen = nil;
    for (NSScreen *each in NSScreen.screens) {
        if (NSMouseInRect(p, each.frame, NO)) {
            screen = each;
        }
    }
    screen = screen ?: _view.window.screen ?: NSScreen.mainScreen;
    return (slak_menu_screen){to_rules(screen.frame), to_rules(screen.visibleFrame)};
}

- (void)openByPress:(NSEvent *)event anchor:(NSRect)anchor popup:(BOOL)popup {
    const slim_rect p = _panel.size.panel;
    slak_menu_place place;
    slim_point pointer;
    if (event) {
        pointer = rules_point(event);
    } else {
        const NSPoint mouse = NSEvent.mouseLocation;
        pointer = (slim_point){(float)mouse.x, (float)(screens_top() - mouse.y)};
    }
    if (event && !popup) {
        _screen = [self screenAt:screen_point(event)];
        place = slak_menu_place_context(pointer, p.w, p.h, _panel.firstTop, _screen);
    } else {
        const NSRect on = [_view.window convertRectToScreen:[_view convertRect:anchor toView:nil]];
        _screen = [self screenAt:NSMakePoint(NSMinX(on), NSMidY(on))];
        place = popup ? slak_menu_place_popup(to_rules(on), p.w, p.h, _screen)
                      : slak_menu_place_under_row(to_rules(on), p.w, p.h, _screen);
    }
    const slak_menu_view shown = [_panel viewAt:place];
    _track = slak_menu_opened(shown, pointer, event != nil, NSEvent.doubleClickInterval,
                              event ? event_time(event) : NSProcessInfo.processInfo.systemUptime);
    [_panel open:&shown];
    [self traceMenu:0];
    [self watch];
}

/* What ends a menu and is no event of the loop's: the window going, the app
 * ceasing to be active, and a press in another app, which reaches an app
 * that is not active by a monitor alone. */
- (void)watch {
    NSNotificationCenter *centre = NSNotificationCenter.defaultCenter;
    [centre addObserver:self selector:@selector(windowCloses:) name:NSWindowWillCloseNotification object:_view.window];
    [centre addObserver:self
               selector:@selector(appLeaves:)
                   name:NSApplicationWillResignActiveNotification
                 object:NSApp];
    __weak SlakMenuTracking *weakSelf = self;
    _outside = [NSEvent
        addGlobalMonitorForEventsMatchingMask:NSEventMaskLeftMouseDown | NSEventMaskRightMouseDown |
                                              NSEventMaskOtherMouseDown
                                      handler:^(NSEvent *event) {
                                        (void)event;
                                        [weakSelf end:SLAK_MENU_APP_LEAVES];
                                      }];
}

- (void)stopWatching {
    [NSNotificationCenter.defaultCenter removeObserver:self];
    if (_outside) {
        [NSEvent removeMonitor:_outside];
        _outside = nil;
    }
}

- (void)windowCloses:(NSNotification *)note {
    (void)note;
    [self end:SLAK_MENU_WINDOW_CLOSES];
}

- (void)appLeaves:(NSNotification *)note {
    (void)note;
    [self end:SLAK_MENU_APP_LEAVES];
}

- (void)end:(slak_menu_end)why {
    const slak_menu_result ended = slak_menu_ended(why);
    if (ended.outcome == SLAK_MENU_VANISHES && _result.outcome != SLAK_MENU_PICKS) {
        /* At once, though it may have been fading. */
        _result = ended;
    } else if (_result.outcome == SLAK_MENU_STAYS) {
        _result = ended;
    } else {
        return;
    }
    if (ended.outcome == SLAK_MENU_VANISHES) {
        [_submenu.window orderOut:nil];
        [_panel.window orderOut:nil];
    }
    [NSApp postEvent:[NSEvent otherEventWithType:NSEventTypeApplicationDefined
                                        location:NSZeroPoint
                                   modifierFlags:0
                                       timestamp:0
                                    windowNumber:0
                                         context:nil
                                         subtype:kWake
                                           data1:0
                                           data2:0]
             atStart:YES];
}

static BOOL is_wake(NSEvent *event) {
    return event.type == NSEventTypeApplicationDefined && event.subtype == kWake;
}

/* The loop: the event that ended it when that event is the app's to handle,
 * or nil. */
- (nullable NSEvent *)follow {
    while (_result.outcome == SLAK_MENU_STAYS) {
        @autoreleasepool {
            const double due = slak_menu_deadline(&_track);
            NSDate *until = isinf(due) ? NSDate.distantFuture
                                       : [NSDate dateWithTimeIntervalSinceNow:due - NSProcessInfo.processInfo.systemUptime];
            NSEvent *event = [_view nextPressEventMatchingMask:NSEventMaskAny
                                                     untilDate:until
                                                        inMode:NSEventTrackingRunLoopMode];
            trace_event(event);
            if (_result.outcome != SLAK_MENU_STAYS) {
                /* Ended while the loop waited. */
                return event && !is_wake(event) ? event : nil;
            }
            if (!event) {
                if (!isinf(due)) {
                    slak_menu_tick(&_track, fmax(due, NSProcessInfo.processInfo.systemUptime));
                }
            } else {
                slak_menu_result result = _result;
                const BOOL taken = [self take:event result:&result];
                if (taken && _result.outcome == SLAK_MENU_STAYS) {
                    _result = result;
                }
                if (_result.outcome != SLAK_MENU_STAYS) {
                    [self show];
                    /* One dispatched here that ended the menu by what it did
                     * has been heard, and is not handed on. */
                    return taken && !_result.spent ? event : nil;
                }
            }
            [self show];
        }
    }
    return nil;
}

/* Shows what the rules have come to. */
- (void)show {
    if (_submenu && !_track.submenu_shown) {
        /* Closed, or another is asked for. */
        [_submenu close];
        _submenu = nil;
        [self traceClosed:1];
    }
    if (_track.submenu >= 0 && !_submenu && _result.outcome == SLAK_MENU_STAYS) {
        [self openSubmenu];
    }
    [_panel show:&_track.views[0] lit:_track.highlighted[0]];
    [_submenu show:&_track.views[1] lit:_track.highlighted[1]];
    [self traceMenu:0];
    if (_submenu) {
        [self traceMenu:1];
    }
}

- (void)openSubmenu {
    _submenu = [[SlakMenuPanel alloc] initWithMenu:_track.views[1].menu ui:_menu.ui];
    const slim_rect p = _submenu.size.panel;
    const slak_menu_place place =
        slak_menu_place_submenu(_track.views[0].frame, slak_menu_entry_frame(&_track.views[0], _track.submenu), p.w,
                                p.h, _submenu.firstTop, _screen);
    const slak_menu_view shown = [_submenu viewAt:place];
    slak_menu_submenu_opened(&_track, shown);
    [_submenu open:&shown];
}

/* Whether `window` is the menu's or its submenu's. */
- (BOOL)owns:(NSWindow *)window {
    return window && (window == _panel.window || window == _submenu.window);
}

/* Gives the rules an event. NO when it is not a menu's: it is dispatched as
 * ever, or dropped. */
- (BOOL)take:(NSEvent *)event result:(slak_menu_result *)result {
    const double now = event_time(event);
    switch (event.type) {
    case NSEventTypeMouseExited:
        /* A view the pointer leaves for the menu is told so. */
        if (![self owns:event.window] && event.window != _view.window) {
            [NSApp sendEvent:event];
        }
        slak_menu_pointer_moved(&_track, rules_point(event), now);
        return NO;
    case NSEventTypeMouseEntered:
    case NSEventTypeMouseMoved:
    case NSEventTypeLeftMouseDragged:
    case NSEventTypeRightMouseDragged:
    case NSEventTypeOtherMouseDragged:
        slak_menu_pointer_moved(&_track, rules_point(event), now);
        return NO;
    case NSEventTypeLeftMouseDown:
        *result = slak_menu_press(&_track, rules_point(event),
                                  [self onCloseButton:event] ? SLAK_MENU_PRESS_CLOSE_BUTTON : SLAK_MENU_PRESS_LEFT, now);
        return YES;
    case NSEventTypeRightMouseDown:
    case NSEventTypeOtherMouseDown:
        *result = slak_menu_press(&_track, rules_point(event), SLAK_MENU_PRESS_RIGHT, now);
        return YES;
    case NSEventTypeLeftMouseUp:
    case NSEventTypeRightMouseUp:
    case NSEventTypeOtherMouseUp:
        *result = slak_menu_release(&_track, rules_point(event), now);
        return YES;
    case NSEventTypeScrollWheel:
        *result = slak_menu_wheel(&_track, rules_point(event), (float)event.scrollingDeltaY,
                                  event.hasPreciseScrollingDeltas, now);
        return YES;
    case NSEventTypeKeyDown:
        *result = [self keyDown:event at:now];
        return YES;
    case NSEventTypeKeyUp:
    case NSEventTypeFlagsChanged:
        return NO;
    case NSEventTypeAppKitDefined:
        if (event.subtype == NSEventSubtypeApplicationDeactivated) {
            /* The menu fades first, and the app gives up its active state
             * after (R47). */
            *result = slak_menu_ended(SLAK_MENU_APP_LEAVES);
            return YES;
        }
        [NSApp sendEvent:event];
        return NO;
    default:
        if (!is_wake(event)) {
            [NSApp sendEvent:event];
        }
        return NO;
    }
}

- (slak_menu_result)keyDown:(NSEvent *)event at:(double)now {
    const NSEventModifierFlags flags = event.modifierFlags;
    const BOOL shift = (flags & NSEventModifierFlagShift) != 0, command = (flags & NSEventModifierFlagCommand) != 0;
    NSString *character = event.charactersIgnoringModifiers;
    if (shift && command) {
        /* AppKit leaves Shift in: a chord's key is the one without it. */
        NSString *bare = [event charactersByApplyingModifiers:0];
        character = bare.length ? bare : character;
    }
    const slak_menu_key key = {
        .character = character.length ? [character characterAtIndex:0] : 0,
        .typed = event.characters.UTF8String,
        .command = command,
        .option = (flags & NSEventModifierFlagOption) != 0,
        .control = (flags & NSEventModifierFlagControl) != 0,
        .shift = shift,
    };
    return slak_menu_key_down(&_track, &key, now);
}

- (BOOL)onCloseButton:(NSEvent *)event {
    NSButton *button = [event.window standardWindowButton:NSWindowCloseButton];
    return button && !button.hidden &&
           NSPointInRect([button convertPoint:event.locationInWindow fromView:nil], button.bounds);
}

/* The menu and its submenu go as the rules say, and the call returns once they
 * are gone. The blink is the picked item's: a submenu's parent stays lit. The
 * run loop turns in the event-tracking mode meanwhile, and events wait. */
- (void)leave {
    const double frame = 1.0 / 60;
    const double start = NSProcessInfo.processInfo.systemUptime;
    for (double since = 0;; since += frame) {
        const slak_menu_leaving look = slak_menu_leave(_result.outcome, since);
        if (look.gone) {
            break;
        }
        const BOOL inSubmenu = _result.sub_entry >= 0;
        [_panel show:&_track.views[0] lit:look.lit || inSubmenu ? _track.highlighted[0] : -1];
        [_submenu show:&_track.views[1] lit:look.lit || !inSubmenu ? _track.highlighted[1] : -1];
        _panel.window.alphaValue = look.opacity;
        _submenu.window.alphaValue = look.opacity;
        [_view waitWithMenuUntil:start + since + frame];
    }
    [_submenu close];
    [_panel close];
    [self traceClosed:1];
    [self traceClosed:0];
}

/* The event the app is to handle, as an event of the window it fell on: a
 * press in the shadow's margin fell on the window beneath, if that is the
 * app's own. */
- (nullable NSEvent *)landed:(nullable NSEvent *)event {
    if (!event || ![self owns:event.window] ||
        !(NSEventMaskFromType(event.type) & (NSEventMaskRightMouseDown | NSEventMaskOtherMouseDown))) {
        return event;
    }
    const NSPoint at = screen_point(event);
    NSWindow *beneath = event.window;
    while ([self owns:beneath]) {
        beneath = [NSApp windowWithWindowNumber:[NSWindow windowNumberAtPoint:at
                                                  belowWindowWithWindowNumber:beneath.windowNumber]];
    }
    if (!beneath) {
        return nil;
    }
    return [NSEvent mouseEventWithType:event.type
                              location:[beneath convertPointFromScreen:at]
                         modifierFlags:event.modifierFlags
                             timestamp:event.timestamp
                          windowNumber:beneath.windowNumber
                               context:nil
                           eventNumber:event.eventNumber
                            clickCount:event.clickCount
                              pressure:event.pressure];
}

/* The event that closed the menu is the app's next one. */
- (void)passOn:(NSEvent *)event {
    if (event.type == NSEventTypeAppKitDefined) {
        [NSApp sendEvent:event];
    } else {
        [NSApp postEvent:event atStart:YES];
    }
}

- (void)sendAction {
    if (_result.outcome != SLAK_MENU_PICKS) {
        return;
    }
    _menu.pickedEntry = _result.entry;
    _menu.pickedSubEntry = _result.sub_entry;
    _menu.pickedItem = _result.item;
    if (_menu.action) {
        [NSApplication.sharedApplication sendAction:_menu.action to:_menu.target from:_menu];
    }
}

@end
