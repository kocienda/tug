/*
 * tips.m — see tips.h.
 */
#import "tips.h"

#import "SlakContainer.h"
#import "SlakMenu.h"
#import "SlakPanel.h"
#import "SlakSurface.h"
#import "SlakTooltip.h"
#import "slak_parts.h"

#import "SlimFonts.h"

#include "slak_trace.h"
#include "slak_window_watch.h"
#include "slim_components.h"

static const float kWidth = 460, kHeight = 640;
/* The list's frame, and what is above it is the controls'. */
static const slim_rect kList = {20, 144, 420, 476};
static const slim_rect kHover = {20, 56, 420, 36};
/* The reference's table's. */
static const float kRowHeight = 24;
static const int kRowCount = 600;

static const char *const kSegments[] = {"Day", "Week", "Month"};
static NSString *const kLong =
    @"A tooltip with a good deal more to say than fits on one line, which is here to show how wide "
    @"one is let grow before its text is wrapped, and how the lines are broken when it is";

BOOL SlakTipsOn(void) {
    return getenv("SLIM_READING_TIPS") != NULL;
}

static NSString *row_tip(int row) {
    if (row == 3 || row == 18) {
        return @"The whole title of a row, longer than any one line of a tooltip is let run, so that it has to be "
               @"broken into lines somewhere and shows where";
    }
    if (row == 4) {
        return @"/Users/someone/Library/Developer/Xcode/DerivedData/Project/Build/Products/Release/Project.app/"
               @"Contents/Resources/plugin/skills/implement/SKILL.md";
    }
    return [NSString stringWithFormat:@"Tooltip of row %d", row];
}

/* What a part draws in `box`, whose corner is `origin`. */
typedef void (^TipsDraw)(slim_display_list *list, slim_ui *ui, slim_id itemId, slim_point origin, SlakLook look);

@interface SlakTipsPage () <SlakListDataSource>
@end

@implementation SlakTipsPage {
    const slim_theme *_theme;
    slim_measurer _measurer;
    slim_ui _ui;
    SlakSurface *_controls, *_rows;
    SlakPart *_save, *_range, *_wrap, *_locked, *_wraps, *_field, *_list;
    NSScrollView *_scroll;
    NSWindow *_otherWindow;
}

- (instancetype)initWithTheme:(const slim_theme *)theme {
    if ((self = [super init])) {
        _theme = theme;
        _measurer = SlimCoreTextMeasurer();
        slim_ui_init(&_ui, theme, &_measurer);
        _contentSize = NSMakeSize(kWidth, kHeight);
        _view = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, kWidth, kHeight)];
        const slim_id root = slim_id_child(slim_id_root(), "tips");
        const slim_color ground = slim_token_color(theme, "tug7-surface-global-primary-normal-default-rest",
                                                   slim_rgba(0, 0, 0, 1));
        const slim_color accent = slim_token_color(theme, "tug7-element-global-fill-normal-accent-rest",
                                                   slim_rgba(0.2f, 0.5f, 1, 1));

        SlakView *controls = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, kWidth, kHeight)];
        controls.background = ground;
        SlakContainer *container = [[SlakContainer alloc] initWithSlakView:controls];
        _controls = [[SlakSurface alloc] initWithView:controls root:slim_id_child(root, "controls")];
        _controls.markColor = accent;
        [self buildControls:slim_id_child(root, "controls")];
        [_view addSubview:container];

        _scroll = [[NSScrollView alloc]
            initWithFrame:NSMakeRect(kList.x, kHeight - kList.y - kList.h, kList.w, kList.h)];
        _scroll.drawsBackground = NO;
        SlakView *rows = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, kList.w, kList.h)];
        rows.background = ground;
        _scroll.documentView = rows;
        _rows = [[SlakSurface alloc] initWithView:rows root:slim_id_child(root, "rows")];
        _rows.markColor = accent;
        [self buildRows:slim_id_child(root, "rows")];
        [_view addSubview:_scroll];

        rows.nextKeyView = controls;
        controls.nextKeyView = rows;
        [_controls refresh];
        [_rows refresh];
        [self watch];
    }
    return self;
}

#pragma mark - The parts

/* A part as large as the reference's `box`, whatever `draw` fills of it. */
- (SlakPart *)add:(SlakPartKind)kind named:(const char *)name root:(slim_id)root box:(slim_rect)box draw:(TipsDraw)draw {
    __weak SlakTipsPage *weakSelf = self;
    return [_controls addPart:kind
                           id:slim_id_child(root, name)
                           at:(slim_point){box.x, box.y}
                         draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                           SlakTipsPage *page = weakSelf;
                           if (page) {
                               draw(list, &page->_ui, itemId, origin, look);
                           }
                           return (slim_rect){origin.x, origin.y, box.w, box.h};
                         }];
}

- (SlakPart *)button:(const char *)label named:(const char *)name root:(slim_id)root box:(slim_rect)box {
    return [self add:SlakPartMomentary
               named:name
                root:root
                 box:box
                draw:^(slim_display_list *list, slim_ui *ui, slim_id itemId, slim_point origin, SlakLook look) {
                  const slim_push_button button = {.label = label,
                                                   .emphasis = SLIM_EMPHASIS_OUTLINED,
                                                   .role = SLIM_ROLE_ACTION,
                                                   .size = SLIM_SIZE_MD,
                                                   .pointer = look.pointer,
                                                   .disabled = !look.enabled};
                  slim_push_button_draw(list, ui, itemId, origin, &button);
                }];
}

- (SlakTooltip *)tip:(NSString *)text {
    return [SlakTooltip tooltipWithText:text shortcut:nil ui:&_ui];
}

/* In the reference's order of the keyboard's stops, after the table. */
- (void)buildControls:(slim_id)root {
    __weak SlakTipsPage *weakSelf = self;
    _locked = [self button:"Locked" named:"locked" root:root box:(slim_rect){20, 106, 90, 28}];
    _locked.enabled = NO;
    _locked.tooltip = [self tip:@"Nothing to unlock"];
    _wraps = [self button:"Wraps" named:"wraps" root:root box:(slim_rect){124, 106, 90, 28}];
    _wraps.tooltip = [self tip:kLong];
    _field = [_controls addFieldWithId:slim_id_child(root, "tipfield")
                                    at:(slim_point){228, 106}
                                 width:212
                                    ui:&_ui
                                  look:(slim_text_field){.size = SLIM_SIZE_MD}];
    _field.stringValue = @"a text field";
    _field.tooltip = [self tip:@"Type a name here"];
    _save = [self button:"Save" named:"save" root:root box:(slim_rect){20, 16, 90, 28}];
    _save.tooltip = [self tip:@"Save the file"];
    const slim_rect segments = {124, 16, 220, 28};
    _range = [_controls addSegments:3
                                 id:slim_id_child(root, "range")
                                 at:(slim_point){segments.x, segments.y}
                               draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                                 SlakTipsPage *page = weakSelf;
                                 if (page) {
                                     const slim_segmented_control control = {.items = kSegments,
                                                                             .count = 3,
                                                                             .selected = look.selected,
                                                                             .hovered = look.hovered,
                                                                             .pressed = look.pressed,
                                                                             .size = SLIM_SIZE_MD};
                                     slim_segmented_control_draw(list, &page->_ui, itemId, origin, &control);
                                 }
                                 return (slim_rect){origin.x, origin.y, segments.w, segments.h};
                               }];
    _range.selected = 1;
    _range.tooltipAt = ^SlakTooltip *(SlakPart *part, int index) {
      (void)part;
      return [weakSelf tip:@[ @"One day", @"Seven days", @"The whole month" ][(NSUInteger)index]];
    };
    _wrap = [self add:SlakPartToggle
                named:"switch"
                 root:root
                  box:(slim_rect){364, 18, 60, 24}
                 draw:^(slim_display_list *list, slim_ui *ui, slim_id itemId, slim_point origin, SlakLook look) {
                   const slim_switch sw = {.size = SLIM_SIZE_MD, .on = look.on, .pointer = look.pointer};
                   slim_switch_draw(list, ui, itemId, origin, &sw);
                 }];
    _wrap.showsKeyPress = NO;
    _wrap.tooltip = [self tip:@"Turn it on"];
    for (SlakPart *part in @[ _save, _wraps, _range, _wrap ]) {
        part.target = self;
        part.action = @selector(acted:);
    }
}

- (void)buildRows:(slim_id)root {
    __weak SlakTipsPage *weakSelf = self;
    _list = [_rows addListWithId:slim_id_child(root, "list")
                              at:(slim_point){0, 0}
                           width:kList.w
                            draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                              SlakTipsPage *page = weakSelf;
                              if (!page) {
                                  return (slim_rect){origin.x, origin.y, kList.w, kRowHeight};
                              }
                              char title[24];
                              const int row = look.row < 0 ? 0 : look.row;
                              snprintf(title, sizeof title, "%c row %d", 'a' + row % 26, row);
                              const slim_list_row r = {.title = title,
                                                       .variant = SLIM_LIST_ROW_FLUSH,
                                                       .selected = look.selected >= 0,
                                                       .pointer = look.pointer};
                              return slim_list_row_draw(list, &page->_ui, itemId, origin, kList.w, &r);
                            }];
    _list.rowHeight = kRowHeight;
    _list.dataSource = self;
    _list.tooltipAt = ^SlakTooltip *(SlakPart *part, int index) {
      (void)part;
      return [weakSelf tip:row_tip(index)];
    };
    _list.target = self;
    _list.action = @selector(acted:);
    [_rows.view setFrameSize:NSMakeSize(kList.w, _list.box.h)];
    /* Something for a right press on a row to open. */
    _rows.menuFor = ^SlakMenu *(SlakSurface *surface, SlakPart *part, int row) {
      (void)surface;
      SlakTipsPage *page = weakSelf;
      if (!page || !part || row < 0) {
          return nil;
      }
      const slim_menu_item items[] = {{.label = "Open"}, {.label = "Delete"}};
      return [[SlakMenu alloc] initWithMenu:&(slim_menu){items, 2} ui:&page->_ui];
    };
}

- (int)numberOfRowsInSlakList:(SlakPart *)list {
    (void)list;
    return kRowCount;
}

- (void)acted:(SlakPart *)sender {
    const char *name = sender == _save    ? "button"
                       : sender == _wraps ? "wraps"
                       : sender == _range ? "segments"
                       : sender == _wrap  ? "switch"
                                          : "list";
    slak_trace(SLAK_TRACE_ACTION, "owner", @"acted: sender=%s", name);
}

#pragma mark - What is written down

- (void)watch {
    /* A tooltip's window is larger than its bubble on every side by what its
     * shadow needs, which is less for a large one: so each is written, by the
     * window's size, for the bubble to be found in it. */
    NSMutableOrderedSet<NSString *> *texts = [NSMutableOrderedSet
        orderedSetWithArray:@[ @"Nothing to unlock", kLong, @"Type a name here", @"Save the file", @"One day",
                               @"Seven days", @"The whole month", @"Turn it on" ]];
    for (int row = 0; row < 30; row++) {
        [texts addObject:row_tip(row)];
    }
    for (NSString *text in texts) {
        const slim_tooltip tip = {.text = text.UTF8String};
        const slim_tooltip_size size = slim_tooltip_measure(&_ui, &tip, SLIM_SIDE_NONE);
        const CGFloat margin = slak_panel_margin(size.bubble, size.cast);
        slak_trace(SLAK_TRACE_STATE, "tips", @"window=%.0fx%.0f margin=%.0f", ceil(size.bubble.w + 2 * margin),
                   ceil(size.bubble.h + 2 * margin), margin);
    }
    const NSRect screen = NSScreen.screens.firstObject.frame;
    slak_trace(SLAK_TRACE_STATE, "screen", @"frame=0.0,0.0,%.1fx%.1f", screen.size.width, screen.size.height);
    slak_pointer_watch_begin();
    slak_window_watch_begin("tipwindow", getenv("SLIM_READING_TIP_LOOKS") != NULL);
}

- (NSString *)partLines {
    NSMutableString *lines = [NSMutableString string];
    SlakView *controls = _controls.view;
    void (^add)(NSString *, slim_rect) = ^(NSString *name, slim_rect r) {
      slak_parts_add(lines, name, controls, NSMakeRect(r.x, r.y, r.w, r.h));
    };
    add(@"button", _save.box);
    for (int i = 0; i < 3; i++) {
        add([NSString stringWithFormat:@"segment%d", i + 1], [_controls boxOf:_range segment:i]);
    }
    add(@"switch", _wrap.box);
    add(@"hover", kHover);
    add(@"locked", _locked.box);
    add(@"wraps", _wraps.box);
    add(@"tipfield", _field.box);
    add(@"list", kList);
    for (int i = 0; (i + 1) * kRowHeight <= kList.h; i++) {
        const slim_rect r = [_rows boxOf:_list row:i];
        slak_parts_add(lines, [NSString stringWithFormat:@"row%d", i], _rows.view, NSMakeRect(r.x, r.y, r.w, r.h));
    }
    return lines;
}

- (NSView *)initialFirstResponder {
    return _rows.view;
}

#pragma mark - The menu bar

- (NSMenu *)menuBar {
    NSMenu *bar = [NSMenu new];
    NSMenu * (^add)(NSString *) = ^NSMenu *(NSString *title) {
      NSMenu *menu = [[NSMenu alloc] initWithTitle:title];
      [bar addItemWithTitle:title action:nil keyEquivalent:@""].submenu = menu;
      return menu;
    };
    [add(@"tugslim-gallery") addItemWithTitle:@"Quit" action:@selector(terminate:) keyEquivalent:@"q"];
    NSMenu *file = add(@"File");
    [file addItemWithTitle:@"New Window" action:@selector(newWindow:) keyEquivalent:@"n"].target = self;
    [file addItemWithTitle:@"Close" action:@selector(performClose:) keyEquivalent:@"w"];
    [add(@"Edit") addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];
    [add(@"Tips") addItemWithTitle:@"Close soon" action:@selector(closeSoon:) keyEquivalent:@""].target = self;
    return bar;
}

- (void)newWindow:(id)sender {
    if (!_otherWindow) {
        NSRect beside = NSOffsetRect(_view.window.frame, _view.window.frame.size.width + 20, 0);
        beside.size = NSMakeSize(280, 160);
        _otherWindow = [[NSWindow alloc] initWithContentRect:beside
                                                   styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable
                                                     backing:NSBackingStoreBuffered
                                                       defer:NO];
        _otherWindow.title = @"Other window";
        _otherWindow.releasedWhenClosed = NO;
    }
    [_otherWindow makeKeyAndOrderFront:sender];
}

/* The window closed by its owner with a tooltip up, asked for ahead. */
- (void)closeSoon:(id)sender {
    (void)sender;
    slak_trace(SLAK_TRACE_CALL, "tips", @"the window closes in 4 s");
    __weak NSWindow *window = _view.window;
    NSTimer *timer = [NSTimer timerWithTimeInterval:4
                                            repeats:NO
                                              block:^(NSTimer *fired) {
                                                (void)fired;
                                                slak_trace(SLAK_TRACE_CALL, "window", @"close");
                                                [window close];
                                              }];
    [NSRunLoop.mainRunLoop addTimer:timer forMode:NSRunLoopCommonModes];
}

@end
