/*
 * main.m — tugslim-demo, an app made of slim and slak and nothing else.
 *
 *   just slim-demo                      build it and open its window
 *   tugslim-demo --shots <dir>          press every control, draw each pane to
 *                                       a PNG in <dir> with no window, show the
 *                                       window for two seconds without taking
 *                                       the focus, to draw the tooltips open in
 *                                       it and to time the drawing, and quit
 *
 * There is no AppKit control in it and no web view. The sidebar and the status
 * bar are slak surfaces, as the panes are; what AppKit does is what slak leaves
 * to it: the window, the menu bar, scrolling, and editing text.
 *
 * It is a demo and not a test: what slak must do is read in the lab
 * (tugslim/READING.md), against the gallery's pages.
 */
#import "panes.h"

#import "SlimFonts.h"

static const CGFloat kSidebar = 200, kStatus = 30;

static const struct {
    const char *title;
    const char *icon;
} kPanes[] = {{"Tasks", "list-todo"}, {"Controls", "sliders-horizontal"}, {"Text fields", "text-cursor-input"},
              {"Icons", "shapes"},    {"Themes", "palette"},              {"Drawing", "gauge"}};
enum { kPaneCount = sizeof kPanes / sizeof kPanes[0] };

/* ---- The sidebar ---------------------------------------------------------- */

@interface DemoSidebar : DemoPane <SlakListDelegate, SlakListDataSource>
@property(nonatomic) int selected;
@property(nonatomic, copy, nullable) void (^chose)(int pane);
@end

@implementation DemoSidebar {
    SlakPart *_list, *_name, *_about, *_themeLabel, *_theme;
}

- (instancetype)initWithKit:(DemoKit *)kit {
    /* A sidebar has no heading of a pane's, so its own parts stand there. */
    if ((self = [super initWithKit:kit name:"sidebar" title:@"Slim" hint:@"slim and slak, at work"])) {
        _list = [self.surface addListWithId:[self idOf:"list"]
                                         at:(slim_point){0, 88}
                                      width:(float)kSidebar
                                       draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                                         int i = MAX(0, look.row);
                                         slim_list_row row = {.title = kPanes[i].title,
                                                              .icon = kPanes[i].icon,
                                                              .variant = SLIM_LIST_ROW_FLUSH,
                                                              .selected = look.selected >= 0,
                                                              .pointer = look.pointer};
                                         return slim_list_row_draw(list, kit.ui, itemId, origin, (float)kSidebar, &row);
                                       }];
        _list.delegate = self;
        _list.dataSource = self;
        _list.selected = 0;
        _themeLabel = [self text:"themelabel" size:12 weight:500 ink:DEMO_MUTED value:^{ return @"Theme"; }];
        _theme = [self popup:"theme"
                      labels:kit.themeNames
                       count:(int)slim_theme_count
                       value:^{ return @(kit.themeNames[kit.themeIndex]); }
                        menu:^{
                          return [self choices:kit.themeNames
                                         count:(int)slim_theme_count
                                       checked:kit.themeIndex
                                          pick:^(SlakMenu *menu) {
                                            kit.themeIndex = menu.pickedEntry;
                                          }];
                        }];
        SlakSurface *surface = self.surface;
        surface.layout = ^(SlakSurface *s, CGSize size) {
          [s movePart:self->_themeLabel to:(slim_point){24, (float)size.height - 78}];
          [s movePart:self->_theme to:(slim_point){24, (float)size.height - 56}];
        };
    }
    return self;
}

- (void)themeChanged {
    [self dress:self.surface ground:DEMO_SUNKEN];
}

- (int)selected {
    return _list.selected;
}

- (void)setSelected:(int)selected {
    _list.selected = selected;
    [self.surface refresh];
}

- (int)numberOfRowsInSlakList:(SlakPart *)list {
    (void)list;
    return kPaneCount;
}

- (NSString *)slakList:(SlakPart *)list typeSelectStringForRow:(int)row {
    (void)list;
    return @(kPanes[row].title);
}

- (void)slakListSelectionDidChange:(NSNotification *)notification {
    (void)notification;
    if (_chose && _list.selected >= 0) {
        _chose(_list.selected);
    }
}

@end

/* ---- The app -------------------------------------------------------------- */

@interface DemoApp : NSObject <NSApplicationDelegate>
@property(nonatomic, copy, nullable) NSString *shots;
@end

@implementation DemoApp {
    DemoKit *_kit;
    DemoSidebar *_sidebar;
    NSArray<DemoPane *> *_panes;
    DemoTasksPane *_tasks;
    int _pane;
    NSWindow *_window;
    DemoPaneView *_root;
    SlakView *_status;
    slim_id _statusId;
    NSString *_said;
}

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    (void)notification;
    _kit = [DemoKit new];
    const slim_theme *first = slim_theme_named("ironclad");
    _kit.themeIndex = first ? (int)(first - slim_themes) : 0;
    _said = @"Ready";
    [self buildWindow];
    [self buildMenuBar];
    if (_shots) {
        [self takeShots];
        return;
    }
    [_window center];
    [_window makeKeyAndOrderFront:nil];
    [NSApp activate];
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)app {
    (void)app;
    return YES;
}

- (void)buildWindow {
    const NSSize size = NSMakeSize(1120, 760);
    _root = [[DemoPaneView alloc] initWithFrame:NSMakeRect(0, 0, size.width, size.height)];
    _root.wantsLayer = YES;
    _sidebar = [[DemoSidebar alloc] initWithKit:_kit];
    _tasks = [[DemoTasksPane alloc] initWithKit:_kit];
    _panes = @[
        _tasks, [[DemoControlsPane alloc] initWithKit:_kit], [[DemoTextPane alloc] initWithKit:_kit],
        [[DemoIconsPane alloc] initWithKit:_kit], [[DemoThemesPane alloc] initWithKit:_kit],
        [[DemoDrawingPane alloc] initWithKit:_kit]
    ];
    _status = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, size.width, kStatus)];
    _statusId = slim_id_child(slim_id_root(), "status");
    _status.items = @[ [[SlakItem alloc] initWithId:_statusId
                                              frame:CGRectMake(0, 0, size.width, kStatus)
                                              build:^(slim_display_list *list, float width, float height) {
                                                [self drawStatus:list width:width height:height];
                                              }] ];
    [_root addSubview:_sidebar.view];
    [_root addSubview:_status];
    for (DemoPane *pane in _panes) {
        pane.view.hidden = YES;
        [_root addSubview:pane.view];
    }
    DemoPaneView *root = _root;
    root.onLayout = ^(NSSize now) {
      CGFloat height = now.height - kStatus;
      self->_sidebar.view.frame = NSMakeRect(0, 0, kSidebar, height);
      for (DemoPane *pane in self->_panes) {
          pane.view.frame = NSMakeRect(kSidebar, 0, now.width - kSidebar, height);
      }
      self->_status.frame = NSMakeRect(0, height, now.width, kStatus);
      self->_status.items.firstObject.frame = CGRectMake(0, 0, now.width, kStatus);
      [self->_status updateItem:self->_statusId];
    };

    _window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, size.width, size.height)
                                          styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable |
                                                    NSWindowStyleMaskResizable | NSWindowStyleMaskMiniaturizable
                                            backing:NSBackingStoreBuffered
                                              defer:NO];
    _window.releasedWhenClosed = NO;
    _window.title = @"Slim Demo";
    _window.titlebarAppearsTransparent = YES;
    _window.contentMinSize = NSMakeSize(1090, 700);
    _window.contentView = _root;

    DemoSidebar *sidebar = _sidebar;
    sidebar.chose = ^(int pane) {
      [self show:pane];
    };
    DemoKit *kit = _kit;
    kit.themeChanged = ^{
      [self dress];
    };
    kit.noted = ^(NSString *text) {
      self->_said = text;
      [self->_status updateItem:self->_statusId];
    };
    [self dress];
    _pane = -1;
    [self show:0];
    _window.initialFirstResponder = _panes[0].firstView;
}

/* Everything again in the kit's theme. */
- (void)dress {
    slim_color ground = [_kit color:DEMO_SUNKEN];
    _window.backgroundColor = [NSColor colorWithSRGBRed:ground.r green:ground.g blue:ground.b alpha:1];
    BOOL dark = 0.299f * ground.r + 0.587f * ground.g + 0.114f * ground.b < 0.5f;
    _window.appearance = [NSAppearance appearanceNamed:dark ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua];
    [_sidebar themeChanged];
    for (DemoPane *pane in _panes) {
        [pane themeChanged];
    }
    _status.background = ground;
    [_status update];
}

- (void)show:(int)pane {
    if (pane == _pane) {
        return;
    }
    if (_pane >= 0) {
        [_panes[(NSUInteger)_pane] shown:NO];
        _panes[(NSUInteger)_pane].view.hidden = YES;
    }
    _pane = pane;
    DemoPane *now = _panes[(NSUInteger)pane];
    now.view.hidden = NO;
    [now shown:YES];
    /* Tab goes from the sidebar through the pane's views and back. */
    NSView *last = _sidebar.container.slakView;
    for (SlakView *view in now.slakViews) {
        last.nextKeyView = view;
        last = view;
    }
    last.nextKeyView = _sidebar.container.slakView;
    [_kit note:[NSString stringWithFormat:@"%s", kPanes[pane].title]];
}

/* What was last done, and what slak has drawn to show it all. */
- (void)drawStatus:(slim_display_list *)list width:(float)width height:(float)height {
    slim_color ground = [_kit color:DEMO_SUNKEN], edge = [_kit color:DEMO_LINE], muted = [_kit color:DEMO_MUTED];
    slim_quad back = {.rect = {0, 0, width, height}, .fill = ground, .fill_end = ground};
    slim_dl_quad(list, _statusId, &back);
    slim_quad line = {.rect = {0, 0, width, 1}, .fill = edge, .fill_end = edge};
    slim_dl_quad(list, slim_id_child(_statusId, "edge"), &line);
    demo_text(list, _kit.ui, slim_id_child(_statusId, "said"), (slim_point){24, 8}, 12, 500, [_kit color:DEMO_INK],
              _said.UTF8String, width - 320);
    if (_pane < 0) {
        return;
    }
    NSUInteger drawn = 0;
    for (SlakView *view in _panes[(NSUInteger)_pane].slakViews) {
        drawn += view.drawCount;
    }
    char count[80];
    snprintf(count, sizeof count, "%lu layers drawn by this pane so far", (unsigned long)drawn);
    slim_text_metrics m = _kit.ui->measurer->measure(_kit.ui->measurer->ctx, DEMO_FAMILY, 12, 400, 0, count);
    demo_text(list, _kit.ui, slim_id_child(_statusId, "count"), (slim_point){roundf(width - 24 - m.width), 8}, 12, 400, muted, count, 0);
}

#pragma mark - The menu bar

- (void)buildMenuBar {
    NSMenu *bar = [NSMenu new];
    NSMenu * (^add)(NSString *) = ^NSMenu *(NSString *title) {
      NSMenu *menu = [[NSMenu alloc] initWithTitle:title];
      [bar addItemWithTitle:title action:nil keyEquivalent:@""].submenu = menu;
      return menu;
    };
    NSMenu *app = add(@"Slim Demo");
    [app addItemWithTitle:@"Hide Slim Demo" action:@selector(hide:) keyEquivalent:@"h"];
    [app addItemWithTitle:@"Quit Slim Demo" action:@selector(terminate:) keyEquivalent:@"q"];
    [add(@"File") addItemWithTitle:@"Close" action:@selector(performClose:) keyEquivalent:@"w"];
    NSMenu *edit = add(@"Edit");
    [edit addItemWithTitle:@"Undo" action:NSSelectorFromString(@"undo:") keyEquivalent:@"z"];
    [edit addItemWithTitle:@"Redo" action:NSSelectorFromString(@"redo:") keyEquivalent:@"Z"];
    [edit addItem:NSMenuItem.separatorItem];
    [edit addItemWithTitle:@"Cut" action:@selector(cut:) keyEquivalent:@"x"];
    [edit addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
    [edit addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
    [edit addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];
    NSMenu *tasks = add(@"Tasks");
    NSString *up = [NSString stringWithFormat:@"%C", (unichar)NSUpArrowFunctionKey];
    NSString *down = [NSString stringWithFormat:@"%C", (unichar)NSDownArrowFunctionKey];
    [tasks addItemWithTitle:@"New" action:@selector(newTask:) keyEquivalent:@"n"].target = self;
    [tasks addItemWithTitle:@"Duplicate" action:@selector(duplicateTask:) keyEquivalent:@"d"].target = self;
    [tasks addItemWithTitle:@"Rename" action:@selector(renameTask:) keyEquivalent:@"r"].target = self;
    [tasks addItemWithTitle:@"Move Up" action:@selector(moveTaskUp:) keyEquivalent:up].target = self;
    [tasks addItemWithTitle:@"Move Down" action:@selector(moveTaskDown:) keyEquivalent:down].target = self;
    for (NSMenuItem *item in [tasks.itemArray subarrayWithRange:NSMakeRange(3, 2)]) {
        item.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagOption;
    }
    [tasks addItemWithTitle:@"Delete" action:@selector(deleteTask:) keyEquivalent:@"\b"].target = self;
    NSMenu *view = add(@"View");
    for (int i = 0; i < kPaneCount; i++) {
        NSMenuItem *item = [view addItemWithTitle:@(kPanes[i].title)
                                           action:@selector(choosePane:)
                                    keyEquivalent:@(i + 1).stringValue];
        item.target = self;
        item.tag = i;
    }
    [view addItem:NSMenuItem.separatorItem];
    [view addItemWithTitle:@"Next Theme" action:@selector(nextTheme:) keyEquivalent:@"t"].target = self;
    [view addItemWithTitle:@"Previous Theme" action:@selector(lastTheme:) keyEquivalent:@"T"].target = self;
    [add(@"Window") addItemWithTitle:@"Minimize" action:@selector(performMiniaturize:) keyEquivalent:@"m"];
    NSApp.mainMenu = bar;
}

/* The Tasks menu is the tasks pane's. */
- (BOOL)validateMenuItem:(NSMenuItem *)item {
    return ![item.menu.title isEqualToString:@"Tasks"] || _pane == 0;
}

- (void)choosePane:(NSMenuItem *)sender {
    _sidebar.selected = (int)sender.tag;
    [self show:(int)sender.tag];
    [_window makeFirstResponder:_panes[(NSUInteger)_pane].firstView];
}

- (void)nextTheme:(id)sender {
    (void)sender;
    _kit.themeIndex += 1;
    [_kit note:[NSString stringWithFormat:@"Wearing %s", _kit.themeNames[_kit.themeIndex]]];
}

- (void)lastTheme:(id)sender {
    (void)sender;
    _kit.themeIndex -= 1;
    [_kit note:[NSString stringWithFormat:@"Wearing %s", _kit.themeNames[_kit.themeIndex]]];
}

- (void)newTask:(id)sender {
    (void)sender;
    [_tasks newTask];
}

- (void)duplicateTask:(id)sender {
    (void)sender;
    [_tasks duplicateTask];
}

- (void)renameTask:(id)sender {
    (void)sender;
    [_tasks renameTask];
}

- (void)moveTaskUp:(id)sender {
    (void)sender;
    [_tasks moveUp];
}

- (void)moveTaskDown:(id)sender {
    (void)sender;
    [_tasks moveDown];
}

/* ⌘⌫ while text is edited is the text's. */
- (void)deleteTask:(id)sender {
    NSResponder *holder = _window.firstResponder;
    if ([holder isKindOfClass:NSTextView.class]) {
        [(NSTextView *)holder deleteToBeginningOfLine:sender];
        return;
    }
    [_tasks deleteTask];
}

#pragma mark - Pictures of the panes

static void light(NSView *view) {
    if ([view isKindOfClass:SlakView.class]) {
        SlakView *slak = (SlakView *)view;
        slak.windowVisibleOverride = @YES;
        slak.windowKeyOverride = @YES;
        slak.appActiveOverride = @YES;
    }
    for (NSView *each in view.subviews) {
        light(each);
    }
}

- (void)shoot:(NSString *)name {
    [_root layoutSubtreeIfNeeded];
    [CATransaction flush];
    const size_t scale = 2, w = (size_t)_root.bounds.size.width * scale, h = (size_t)_root.bounds.size.height * scale;
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef ctx = CGBitmapContextCreate(NULL, w, h, 8, 0, space, (CGBitmapInfo)kCGImageAlphaPremultipliedFirst | kCGBitmapByteOrder32Little);
    CGColorSpaceRelease(space);
    CGContextTranslateCTM(ctx, 0, (CGFloat)h);
    CGContextScaleCTM(ctx, scale, -(CGFloat)scale);
    [_root.layer renderInContext:ctx];
    /* A tooltip is in a window of its own: the one that is open, and those
     * pinned, which are the window's children. */
    NSWindow *open = SlakTooltips.shared.window;
    const NSRect content = [_window convertRectToScreen:[_root convertRect:_root.bounds toView:nil]];
    for (NSWindow *each in open ? [_window.childWindows ?: @[] arrayByAddingObject:open] : _window.childWindows) {
        CGContextSaveGState(ctx);
        CGContextTranslateCTM(ctx, NSMinX(each.frame) - NSMinX(content), NSMaxY(content) - NSMaxY(each.frame));
        [each.contentView.layer renderInContext:ctx];
        CGContextRestoreGState(ctx);
    }
    CGImageRef image = CGBitmapContextCreateImage(ctx);
    NSData *png = [[[NSBitmapImageRep alloc] initWithCGImage:image] representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
    CGImageRelease(image);
    CGContextRelease(ctx);
    NSString *path = [_shots stringByAppendingPathComponent:[name stringByAppendingPathExtension:@"png"]];
    printf("%s %s\n", [png writeToFile:path atomically:YES] ? "wrote" : "could not write", path.UTF8String);
}

/* Every part's action twice over, so a toggle ends as it began, and every
 * menu made. Nothing is clicked: the parts' owners are what this runs. */
- (void)pressAll {
    for (DemoPane *pane in _panes) {
        for (SlakPart *part in pane.surface.parts) {
            for (int i = 0; i < 2 && part.enabled && part.action; i++) {
                part.on = part.kind == SlakPartToggle ? !part.on : part.on;
                [NSApp sendAction:part.action to:part.target from:part];
            }
            if (part.popupMenu && !part.popupMenu(part)) {
                printf("a popup button with no menu\n");
            }
        }
    }
    _kit.themeIndex = (int)(slim_theme_named("ironclad") - slim_themes);
}

/* Rests the pointer at `p` in the pane shown, for as long as any tooltip
 * takes, on a clock of the surface's own. */
- (void)rest:(NSPoint)p {
    static double clock;
    DemoPane *pane = _panes[(NSUInteger)_pane];
    for (SlakView *view in pane.slakViews.reverseObjectEnumerator) {
        const NSPoint at = [view convertPoint:p fromView:pane.view];
        if (!NSPointInRect(at, view.visibleRect)) {
            continue;
        }
        SlakSurface *surface = (SlakSurface *)view.input;
        clock = MAX(clock, NSProcessInfo.processInfo.systemUptime) + 10;
        surface.uptimeOverride = @(clock);
        view.pointerLocationOverride = [NSValue valueWithPoint:at];
        [view mouseMoved:[NSEvent mouseEventWithType:NSEventTypeMouseMoved
                                            location:[view convertPoint:at toView:nil]
                                       modifierFlags:0
                                           timestamp:0
                                        windowNumber:_window.windowNumber
                                             context:nil
                                         eventNumber:0
                                          clickCount:0
                                            pressure:0]];
        clock += 10;
        surface.uptimeOverride = @(clock);
        [SlakTooltips.shared tick];
        return;
    }
}

/* A part of the pane shown, by its name. */
- (nullable SlakPart *)partNamed:(const char *)name {
    DemoPane *pane = _panes[(NSUInteger)_pane];
    for (SlakPart *part in pane.surface.parts) {
        if (part.partId == [pane idOf:name]) {
            return part;
        }
    }
    return nil;
}

- (void)restOn:(const char *)name {
    const slim_rect b = [self partNamed:name].box;
    [self rest:NSMakePoint(b.x + b.w / 2, b.y + b.h / 2)];
}

- (void)shootTip:(NSString *)name {
    if (!SlakTooltips.shared.window) {
        printf("no tooltip for %s\n", name.UTF8String);
    }
    [self shoot:name];
}

- (void)turnTo:(int)pane {
    _sidebar.selected = pane;
    [self show:pane];
    [_root layoutSubtreeIfNeeded];
}

/* Every kind of tooltip, open. */
- (void)shootTips {
    _kit.themeIndex = (int)(slim_theme_named("ironclad") - slim_themes);
    [self turnTo:0];
    [_tasks filterFor:@"three systems"];
    [_tasks selectRow:1];
    [_root layoutSubtreeIfNeeded];
    [self rest:[_tasks titleOfRow:0]];
    [self shootTip:@"11-tip-cut-off"];
    const slim_rect heading = [self partNamed:"heading"].box;
    [self rest:NSMakePoint(heading.x + 8, heading.y + 12)];
    [self shootTip:@"12-tip-facts"];
    [self turnTo:1];
    SlakPart *stop = [self partNamed:"stop"];
    [NSApp sendAction:stop.action to:stop.target from:stop];
    [self restOn:"button3-4"];
    [self shootTip:@"13-tip-wrapped-and-pinned"];
    [self restOn:"publish"];
    [self shootTip:@"14-tip-disabled"];
    [self restOn:"icon1"];
    [self shootTip:@"15-tip-shortcut"];
    [self turnTo:3];
    [self rest:NSMakePoint(24 + 82 * 3.5, 148 + 78 * 1.5)];
    [self shootTip:@"16-tip-icon"];
    /* As the deck has them, in a light theme. */
    const slim_theme *lit = slim_theme_named("sloop");
    _kit.themeIndex = lit ? (int)(lit - slim_themes) : 0;
    [(DemoControlsPane *)_panes[1] choose:slak_tooltip_deck()];
    [self turnTo:1];
    [self restOn:"button0-0"];
    [self shootTip:@"17-tip-as-the-deck"];
}

- (void)timeDrawing {
    [_window setContentSize:NSMakeSize(1120, 760)];
    [_window center];
    [_window orderFrontRegardless];
    [self shootTips];
    _sidebar.selected = kPaneCount - 1;
    [self show:kPaneCount - 1];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
      printf("%s\n", ((DemoDrawingPane *)self->_panes[kPaneCount - 1]).reading.UTF8String);
      [NSApp terminate:nil];
    });
}

- (void)takeShots {
    light(_root);
    [_tasks selectRow:4];
    [self pressAll];
    for (int i = 0; i < kPaneCount; i++) {
        _sidebar.selected = i;
        [self show:i];
        [self shoot:[NSString stringWithFormat:@"%d-%s", i + 1, kPanes[i].icon]];
    }
    _sidebar.selected = 0;
    [self show:0];
    [_tasks selectRow:4];
    [_tasks newTask];
    [_tasks duplicateTask];
    [_tasks moveDown];
    [_tasks deleteTask];
    [_tasks filterFor:@"scroll"];
    [_tasks selectRow:1];
    [self shoot:@"7-filtered"];
    [_tasks filterFor:@""];
    [_tasks selectRow:3];
    [_tasks renameTask];
    const slim_theme *lit = slim_theme_named("sloop");
    _kit.themeIndex = lit ? (int)(lit - slim_themes) : 0;
    [self shoot:@"8-renaming"];
    [_window makeFirstResponder:nil];
    _sidebar.selected = 1;
    [self show:1];
    [self shoot:@"9-light"];
    [_window setContentSize:NSMakeSize(1400, 900)];
    _sidebar.selected = 2;
    [self show:2];
    [self shoot:@"10-wide"];
    printf("tokens missing: %d %s\n", _kit.ui->missing, _kit.ui->first_missing);
    [self timeDrawing];
}

@end

/* The deck's fonts, from the checkout the app was built in: the first folder
 * above it that has them. */
static NSURL *_Nullable font_directory(void) {
    NSURL *at = NSBundle.mainBundle.executableURL.URLByResolvingSymlinksInPath;
    while (at.pathComponents.count > 1) {
        at = at.URLByDeletingLastPathComponent;
        NSURL *fonts = [at URLByAppendingPathComponent:@"tugdeck/public/fonts" isDirectory:YES];
        if ([fonts checkResourceIsReachableAndReturnError:nil]) {
            return fonts;
        }
    }
    return nil;
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        DemoApp *delegate = [DemoApp new];
        if (argc == 3 && strcmp(argv[1], "--shots") == 0) {
            delegate.shots = @(argv[2]);
        } else if (argc > 1) {
            fprintf(stderr, "usage: tugslim-demo [--shots <dir>]\n");
            return 2;
        }
        NSURL *fonts = font_directory();
        if (fonts) {
            SlimRegisterFontsInDirectory(fonts);
        }
        NSApplication *app = NSApplication.sharedApplication;
        app.activationPolicy = delegate.shots ? NSApplicationActivationPolicyAccessory : NSApplicationActivationPolicyRegular;
        app.delegate = delegate;
        [app run];
    }
    return 0;
}
