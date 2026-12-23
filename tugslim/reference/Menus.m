/*
 * Menus.m — the reference window's menus: a context menu on the table, one
 * too tall for any screen on the hover view, a popup button, a pull-down
 * button, and a popup button whose menu is too tall.
 *
 * Every menu is AppKit's own, tracked by AppKit. Four things write what
 * happens while one is open, since no view of the window is asked anything
 * then:
 *
 *   - the menu's delegate: opening, closing and each highlight, by item;
 *   - the application, for each event the menu's loop takes from the queue;
 *   - a timer on the main thread, for the highlighted item and where the
 *     items stand, which tells a scroll;
 *   - a thread of its own, for the menus' windows as the window server has
 *     them: where each is and how opaque, and, under SLIM_READING_MENU_LOOKS,
 *     a signature of what it shows. It is off the main thread because
 *     AppKit's own pauses, such as a pick's blink, hold the main one.
 *
 * Titles are one word, so a driven step can name an item (`item:Delete`).
 */
#import "Reference.h"

#import "slak_window_watch.h"

#define CALL(who, ...) slak_trace(SLAK_TRACE_CALL, who, __VA_ARGS__)
#define STATE(who, ...) slak_trace(SLAK_TRACE_STATE, who, __VA_ARGS__)
#define NOTE(who, ...) slak_trace(SLAK_TRACE_NOTE, who, __VA_ARGS__)
#define ACTION(who, ...) slak_trace(SLAK_TRACE_ACTION, who, __VA_ARGS__)
#define DELEGATE(who, ...) slak_trace(SLAK_TRACE_DELEGATE, who, __VA_ARGS__)

BOOL RefMenusOn(void) {
    return getenv("SLIM_READING_MENUS") != NULL;
}

static const char *ItemName(NSMenuItem *item) {
    if (!item) {
        return "none";
    }
    return item.isSeparatorItem ? "separator" : item.title.UTF8String;
}

/* A rect of the screen, from its top left, as the window server says one. */
static NSString *FromTop(NSRect rect) {
    CGFloat height = NSScreen.screens.firstObject.frame.size.height;
    return [NSString stringWithFormat:@"%.1f,%.1f,%.1fx%.1f", rect.origin.x, height - NSMaxY(rect), rect.size.width,
                                      rect.size.height];
}

@interface RefPopup : NSPopUpButton
@property(nonatomic, copy) NSString *name;
@end

@implementation RefPopup

#define WHO self.name.UTF8String

- (void)mouseDown:(NSEvent *)event {
    CALL(WHO, @"mouseDown: enter");
    [super mouseDown:event];
    CALL(WHO, @"mouseDown: return");
}

- (void)keyDown:(NSEvent *)event {
    CALL(WHO, @"keyDown: enter");
    [super keyDown:event];
    CALL(WHO, @"keyDown: return");
}

- (void)performClick:(id)sender {
    CALL(WHO, @"performClick: enter");
    [super performClick:sender];
    CALL(WHO, @"performClick: return");
}

- (void)willOpenMenu:(NSMenu *)menu withEvent:(NSEvent *)event {
    CALL(WHO, @"willOpenMenu:withEvent:");
    [super willOpenMenu:menu withEvent:event];
}

- (void)didCloseMenu:(NSMenu *)menu withEvent:(NSEvent *)event {
    CALL(WHO, @"didCloseMenu:withEvent:");
    [super didCloseMenu:menu withEvent:event];
}

- (BOOL)sendAction:(SEL)action to:(id)target {
    ACTION(WHO, @"sendAction:to: selector=%@ target=%s", action ? NSStringFromSelector(action) : @"nil",
           RefName(target));
    return [super sendAction:action to:target];
}

@end

@interface RefMenuOwner : NSObject <NSMenuDelegate>
@property(nonatomic, weak) RefOwner *owner;
@property(nonatomic) NSArray<RefPopup *> *popups;
/* The menus now open, the first opened first. */
@property(nonatomic) NSMutableArray<NSMenu *> *open;
@property(nonatomic) NSMutableDictionary<NSString *, NSString *> *last;
@property(nonatomic) NSTimer *timer;
@end

static RefMenuOwner *gMenus;

@implementation RefMenuOwner

#pragma mark The menus

- (NSMenuItem *)add:(NSString *)title to:(NSMenu *)menu {
    NSMenuItem *item = [menu addItemWithTitle:title action:@selector(picked:) keyEquivalent:@""];
    item.target = self;
    return item;
}

- (NSMenu *)menu:(NSString *)title {
    NSMenu *menu = [[NSMenu alloc] initWithTitle:title];
    /* An item is enabled as it says, never by asking for its target. */
    menu.autoenablesItems = NO;
    menu.delegate = self;
    return menu;
}

- (void)addSubmenu:(NSString *)title items:(NSArray<NSString *> *)titles to:(NSMenu *)menu {
    /* With no action of its own, as a submenu's parent ordinarily has none. */
    NSMenuItem *parent = [menu addItemWithTitle:title action:nil keyEquivalent:@""];
    parent.submenu = [self menu:title];
    for (NSString *each in titles) {
        [self add:each to:parent.submenu].enabled = ![each isEqualToString:@"Locked"];
    }
}

/* One item of every kind slak's menus hold. */
- (NSMenu *)contextMenu {
    NSMenu *menu = [self menu:@"context"];
    NSMenuItem *open = [self add:@"Open" to:menu];
    open.keyEquivalent = @"o";
    [self add:@"Checked" to:menu].state = NSControlStateValueOn;
    [self add:@"Pictured" to:menu].image = [NSImage imageWithSystemSymbolName:@"folder" accessibilityDescription:nil];
    NSMenuItem *refused = [self add:@"Refused" to:menu];
    refused.enabled = NO;
    refused.subtitle = @"Nothing is selected";
    [menu addItem:NSMenuItem.separatorItem];
    [menu addItem:[NSMenuItem sectionHeaderWithTitle:@"Section"]];
    [self addSubmenu:@"More" items:@[ @"Mail", @"Messages", @"Locked", @"Notes", @"Archive", @"Print" ] to:menu];
    [self addSubmenu:@"Share" items:@[ @"Link", @"File" ] to:menu];
    [self add:@"Duplicate" to:menu];
    [self add:@"Delete" to:menu];
    [self add:@"Details" to:menu];
    return menu;
}

- (NSMenu *)tallMenu:(NSString *)title {
    NSMenu *menu = [self menu:title];
    for (int i = 1; i <= 80; i++) {
        [self add:[NSString stringWithFormat:@"Item%d", i] to:menu];
    }
    return menu;
}

- (void)picked:(NSMenuItem *)item {
    ACTION("owner", @"picked: item=%s openMenus=%lu", ItemName(item), (unsigned long)_open.count);
}

- (void)popupAction:(RefPopup *)sender {
    ACTION("owner", @"popupAction: sender=%s selected=%s openMenus=%lu", RefName(sender), ItemName(sender.selectedItem),
           (unsigned long)_open.count);
}

#pragma mark What the delegate is told

- (void)menuNeedsUpdate:(NSMenu *)menu {
    DELEGATE("menu", @"menuNeedsUpdate: menu=%@", menu.title);
}

- (void)menuWillOpen:(NSMenu *)menu {
    DELEGATE("menu", @"menuWillOpen: menu=%@ highlighted=%s", menu.title, ItemName(menu.highlightedItem));
    /* What a menu's place is measured from. */
    NSPoint pointer = NSEvent.mouseLocation;
    STATE("menu", @"pointer=%.1f,%.1f", pointer.x, NSScreen.screens.firstObject.frame.size.height - pointer.y);
    for (RefPopup *popup in _popups) {
        if (popup.menu == menu) {
            STATE(popup.name.UTF8String, @"button=%@",
                  FromTop([popup.window convertRectToScreen:[popup convertRect:popup.bounds toView:nil]]));
        }
    }
    NSTableView *table = _owner.table;
    if (menu == table.menu && table.selectedRow >= 0) {
        STATE("table", @"selectedRow=%@",
              FromTop([table.window convertRectToScreen:[table convertRect:[table rectOfRow:table.selectedRow]
                                                                    toView:nil]]));
    }
    [_open addObject:menu];
    [self performSelector:@selector(writeItems:)
               withObject:menu
               afterDelay:0.15
                  inModes:@[ NSRunLoopCommonModes, NSEventTrackingRunLoopMode ]];
}

- (void)menuDidClose:(NSMenu *)menu {
    DELEGATE("menu", @"menuDidClose: menu=%@", menu.title);
    [_open removeObject:menu];
    [_last removeObjectForKey:menu.title];
}

- (void)menu:(NSMenu *)menu willHighlightItem:(NSMenuItem *)item {
    DELEGATE("menu", @"menu:willHighlightItem: menu=%@ item=%s", menu.title, ItemName(item));
}

- (void)tracking:(NSNotification *)note {
    NSMenu *menu = note.object;
    if (menu == NSApp.mainMenu) {
        return;
    }
    NSMenuItem *item = note.userInfo[@"MenuItem"];
    NOTE("menu", @"%@ menu=%@ item=%s", note.name, menu.title, ItemName(item));
}

#pragma mark Samples

/* Where each item of a menu just opened stands on the screen. */
- (void)writeItems:(NSMenu *)menu {
    if (![_open containsObject:menu]) {
        return;
    }
    for (NSMenuItem *item in menu.itemArray) {
        STATE("menu", @"item menu=%@ item=%s frame=%@", menu.title, ItemName(item), FromTop(item.accessibilityFrame));
    }
}

- (void)sample {
    for (NSMenu *menu in [_open copy]) {
        NSMenuItem *first = menu.itemArray.firstObject;
        NSString *now = [NSString stringWithFormat:@"highlighted=%s first=%@", ItemName(menu.highlightedItem),
                                                   FromTop(first.accessibilityFrame)];
        if (![_last[menu.title] isEqualToString:now]) {
            _last[menu.title] = now;
            STATE("menu", @"now menu=%@ %@", menu.title, now);
        }
    }
}

#pragma mark The Menus menu

/* The window closed by its owner while a menu is open: the menu bar cannot
 * be reached then, so it is asked for ahead. */
- (void)closeSoon:(id)sender {
    (void)sender;
    CALL("menu", @"the window closes in 2.5 s");
    NSTimer *timer = [NSTimer timerWithTimeInterval:2.5
                                            repeats:NO
                                              block:^(NSTimer *fired) {
                                                (void)fired;
                                                CALL("window", @"close");
                                                [self.owner.window close];
                                              }];
    [NSRunLoop.mainRunLoop addTimer:timer forMode:NSRunLoopCommonModes];
}

@end

const char *RefMenuName(id object) {
    return [object isKindOfClass:RefPopup.class] ? ((RefPopup *)object).name.UTF8String : NULL;
}

@implementation RefOwner (Menus)

- (NSRect)menusScrollFrame {
    return NSMakeRect(20, 20, 420, 476);
}

- (void)addMenusMenu:(NSMenu *)bar {
    if (!gMenus) {
        gMenus = [RefMenuOwner new];
        gMenus.owner = self;
        gMenus.open = [NSMutableArray array];
        gMenus.last = [NSMutableDictionary dictionary];
    }
    NSMenuItem *item = [bar addItemWithTitle:@"Menus" action:nil keyEquivalent:@""];
    item.submenu = [[NSMenu alloc] initWithTitle:@"Menus"];
    [item.submenu addItemWithTitle:@"Close soon" action:@selector(closeSoon:) keyEquivalent:@""].target = gMenus;
}

- (void)buildMenus {
    struct {
        NSString *name;
        BOOL pullsDown;
        CGFloat x, width;
    } buttons[] = {{@"popup", NO, 20, 130}, {@"pulldown", YES, 160, 130}, {@"tallpopup", NO, 300, 140}};
    NSMutableArray<RefPopup *> *popups = [NSMutableArray array];
    for (size_t i = 0; i < sizeof buttons / sizeof buttons[0]; i++) {
        RefPopup *popup = [[RefPopup alloc] initWithFrame:NSMakeRect(buttons[i].x, 506, buttons[i].width, 26)
                                                pullsDown:buttons[i].pullsDown];
        popup.name = buttons[i].name;
        popup.autoresizingMask = NSViewMinYMargin;
        popup.autoenablesItems = NO;
        [self.window.contentView addSubview:popup];
        [popups addObject:popup];
    }
    gMenus.popups = popups;

    /* A popup's items send the button's action; a pull-down's their own. */
    [popups[0] addItemsWithTitles:@[ @"Alpha", @"Beta", @"Gamma", @"Locked", @"Omega" ]];
    [popups[0] itemWithTitle:@"Locked"].enabled = NO;
    [popups[0].menu insertItem:NSMenuItem.separatorItem atIndex:3];
    [popups[0] selectItemWithTitle:@"Gamma"];
    popups[0].menu.title = @"popup";
    NSMenu *pull = popups[1].menu;
    pull.title = @"pulldown";
    [pull addItemWithTitle:@"Actions" action:nil keyEquivalent:@""];
    for (NSString *title in @[ @"One", @"Two", @"Locked", @"Four" ]) {
        [gMenus add:title to:pull].enabled = ![title isEqualToString:@"Locked"];
    }
    [gMenus addSubmenu:@"Further" items:@[ @"Five", @"Six" ] to:pull];
    for (int i = 1; i <= 80; i++) {
        [popups[2] addItemWithTitle:[NSString stringWithFormat:@"Item%d", i]];
    }
    [popups[2] selectItemWithTitle:@"Item40"];
    popups[2].menu.title = @"tallpopup";
    for (RefPopup *popup in popups) {
        popup.menu.delegate = gMenus;
        popup.menu.autoenablesItems = NO;
        if (!popup.pullsDown) {
            popup.target = gMenus;
            popup.action = @selector(popupAction:);
        }
    }

    self.table.menu = [gMenus contextMenu];
    self.hover.menu = [gMenus tallMenu:@"tall"];

    self.table.nextKeyView = popups[0];
    popups[0].nextKeyView = popups[1];
    popups[1].nextKeyView = popups[2];
    popups[2].nextKeyView = self.button;

    for (NSNotificationName name in @[
             NSMenuDidBeginTrackingNotification, NSMenuDidEndTrackingNotification, NSMenuWillSendActionNotification,
             NSMenuDidSendActionNotification
         ]) {
        [NSNotificationCenter.defaultCenter addObserver:gMenus selector:@selector(tracking:) name:name object:nil];
    }
    NSScreen *screen = NSScreen.screens.firstObject;
    STATE("screen", @"frame=%@ visible=%@ blink=%@", FromTop(screen.frame), FromTop(screen.visibleFrame),
          [NSUserDefaults.standardUserDefaults objectForKey:@"NSMenuItemBlinkCount"] ?: @"unset");

    __weak RefMenuOwner *weakMenus = gMenus;
    gMenus.timer = [NSTimer timerWithTimeInterval:0.01
                                          repeats:YES
                                            block:^(NSTimer *timer) {
                                              (void)timer;
                                              [weakMenus sample];
                                            }];
    [NSRunLoop.mainRunLoop addTimer:gMenus.timer forMode:NSRunLoopCommonModes];
    slak_window_watch_begin("menuwindow", getenv("SLIM_READING_MENU_LOOKS") != NULL);
}

- (void)addMenuParts:(NSMutableString *)lines {
    for (RefPopup *popup in gMenus.popups) {
        slak_parts_add(lines, popup.name, popup, popup.bounds);
    }
}

/* An event a menu's loop took from the queue. The pointer's moves are left
 * out, since the highlights say where it went, except under
 * SLIM_READING_MENU_MOVES, for a path that crosses items without lighting
 * them. */
- (void)menuLoopTook:(NSEvent *)event {
    if (!gMenus.open.count || !event) {
        return;
    }
    if (event.type == NSEventTypeMouseMoved) {
        if (getenv("SLIM_READING_MENU_MOVES")) {
            NSPoint at = NSEvent.mouseLocation;
            slak_trace(SLAK_TRACE_EVENT, "menuloop", @"mouseMoved screen=%.1f,%.1f", at.x,
                       NSScreen.screens.firstObject.frame.size.height - at.y);
        }
    } else if (!slak_trace_press_active()) {
        slak_trace(SLAK_TRACE_EVENT, "menuloop", @"%@", slak_trace_event(event));
    }
}

- (void)stopMenus {
    /* The watch writes to the trace, so it has ended before that closes. */
    slak_window_watch_end();
    [gMenus.timer invalidate];
    [NSNotificationCenter.defaultCenter removeObserver:gMenus];
}

@end
