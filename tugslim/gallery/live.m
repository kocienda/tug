/*
 * live.m — the gallery's live page: the primitives on a slak surface, with
 * the pointer and the keys.
 *
 * The page is a user of `SlakSurface`, as any slak surface's owner is: it
 * adds parts with a draw block each, is the target of their actions and the
 * delegate of the list, and draws what the surface says each part looks
 * like. A strip beneath it is a second surface, so Tab can be seen leaving
 * one view through the window's key-view loop and arriving in the other, and
 * a status strip beneath that shows how lit the page is and the last action
 * and selection change it sent.
 */
#import "live.h"

#import "SlakContainer.h"
#import "SlakMenu.h"
#import "SlakSurface.h"
#import "SlakTooltip.h"
#import "slak_parts.h"
#import "status.h"

#import "SlimFonts.h"

#include "slak_trace.h"
#include "slak_window_watch.h"
#include "slim_components.h"

static const float kGap = 16;
static const float kListWidth = 320;

static const char *const kSegments[] = {"Day", "Week", "Month"};
static const char *const kRows[] = {"Inbox", "Drafts", "Sent", "Archive",
                                    "Spam", "Trash", "Notes", "Later"};
static const int kRowCount = (int)(sizeof kRows / sizeof kRows[0]);
/* What the removable chip names, one after another as each is removed. */
static const char *const kChips[] = {"draft", "notes.md", "main"};
static const int kChipCount = (int)(sizeof kChips / sizeof kChips[0]);

/* A menu of an array of items. */
#define MENU(items) {(items), (int)(sizeof(items) / sizeof(items)[0])}

/* What the popup button chooses among, and the actions beside it. */
static const char *const kViews[] = {"List", "Board", "Timeline"};
enum { kViewCount = sizeof kViews / sizeof kViews[0], kTallCount = 80 };
static const slim_menu_item kExports[] = {{.label = "Markdown"}, {.label = "PDF"}, {.label = "Word"}};
static const slim_menu kExportMenu = MENU(kExports);
static const slim_menu_item kActions[] = {
    {.label = "New note", .icon = "Plus", .shortcut = "⌘N"},
    {.label = "Export", .icon = "Share", .submenu = &kExportMenu},
    {.kind = SLIM_MENU_SEPARATOR},
    {.label = "Empty trash", .icon = "Trash2", .disabled = true, .reason = "Nothing in it"},
};
static const slim_menu_item kPlaces[] = {
    {.label = "Inbox", .disabled = true}, {.label = "Archive"}, {.label = "Notes"}, {.label = "Later"}};
static const slim_menu kPlaceMenu = MENU(kPlaces);

/* A reading's menus, as the reference has them: item for item, by the same
 * one-word titles. */
static const slim_menu_item kReadMore[] = {{.label = "Mail"},  {.label = "Messages"}, {.label = "Locked", .disabled = true},
                                           {.label = "Notes"}, {.label = "Archive"},  {.label = "Print"}};
static const slim_menu_item kReadShare[] = {{.label = "Link"}, {.label = "File"}};
static const slim_menu_item kReadFurther[] = {{.label = "Five"}, {.label = "Six"}};
static const slim_menu kReadMoreMenu = MENU(kReadMore), kReadShareMenu = MENU(kReadShare),
                       kReadFurtherMenu = MENU(kReadFurther);
static const slim_menu_item kReadContext[] = {
    {.label = "Open", .shortcut = "⌘O"},
    {.label = "Checked", .check = SLIM_MENU_CHECK_ON},
    {.label = "Pictured", .icon = "Folder"},
    {.label = "Refused", .disabled = true, .reason = "Nothing is selected"},
    {.kind = SLIM_MENU_SEPARATOR},
    {.kind = SLIM_MENU_LABEL, .label = "Section"},
    {.label = "More", .submenu = &kReadMoreMenu},
    {.label = "Share", .submenu = &kReadShareMenu},
    {.label = "Duplicate"},
    {.label = "Delete"},
    {.label = "Details"},
};
static const slim_menu_item kReadPopup[] = {
    {.label = "Alpha", .check = SLIM_MENU_CHECK_OFF}, {.label = "Beta", .check = SLIM_MENU_CHECK_OFF},
    {.label = "Gamma", .check = SLIM_MENU_CHECK_ON},  {.kind = SLIM_MENU_SEPARATOR},
    {.label = "Locked", .disabled = true},            {.label = "Omega", .check = SLIM_MENU_CHECK_OFF},
};
static const slim_menu_item kReadPull[] = {{.label = "One"},
                                           {.label = "Two"},
                                           {.label = "Locked", .disabled = true},
                                           {.label = "Four"},
                                           {.label = "Further", .submenu = &kReadFurtherMenu}};

/* The x after `part`, for the next part on its line. */
static float after(SlakPart *part) {
    return part.box.x + part.box.w + kGap;
}

@interface SlakLivePage () <SlakListDelegate, SlakListDataSource, SlakFieldDelegate>
@end

@implementation SlakLivePage {
    const slim_theme *_theme;
    slim_measurer _measurer;
    SlakSurface *_page, *_strip;
    SlakStatusStrip *_status;
    SlakPart *_save, *_pin, *_wrap, *_range, *_chip, *_remove, *_badge, *_list, *_outside;
    SlakPart *_popup, *_pulldown, *_tall, *_field;
    int _saves, _removed;
    char _savedLabel[32];
    BOOL _segmentsNone;
    /* What the menus and the field are drawn with. */
    slim_ui _menuUi;
    /* The menus are a reading's (SLIM_READING_MENUS). */
    BOOL _reading;
    /* What the popup button shows, of `kViews`, and the tall menu's items. */
    int _viewShown;
    char _tallLabels[kTallCount][16];
    int _tallShown;
}

- (instancetype)initWithTheme:(const slim_theme *)theme {
    return [self initWithTheme:theme segmentsNone:NO];
}

- (instancetype)initWithTheme:(const slim_theme *)theme segmentsNone:(BOOL)segmentsNone {
    if ((self = [super init])) {
        _theme = theme;
        _segmentsNone = segmentsNone;
        _measurer = SlimCoreTextMeasurer();
        slim_ui_init(&_menuUi, theme, &_measurer);
        snprintf(_savedLabel, sizeof _savedLabel, "Saved 0");
        _reading = getenv("SLIM_READING_MENUS") != NULL;
        for (int i = 0; i < kTallCount; i++) {
            snprintf(_tallLabels[i], sizeof _tallLabels[i], _reading ? "Item%d" : "Page %d", i + 1);
        }
        _tallShown = kTallCount / 2 - 1;
        const CGFloat width = 640, pageHeight = 440, stripHeight = 64, statusHeight = 70;
        CGFloat height = pageHeight + stripHeight + statusHeight;
        _contentSize = NSMakeSize(width, height);
        _view = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, width, height)];

        SlakView *pageView = [self slakView:NSMakeRect(0, stripHeight + statusHeight, width, pageHeight)];
        /* The container holds the field's editor over the page. */
        SlakContainer *pageContainer = [[SlakContainer alloc] initWithSlakView:pageView];
        pageContainer.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
        _page = [[SlakSurface alloc] initWithView:pageView root:slim_id_child(slim_id_root(), "live")];
        slim_color accent = slim_token_color(theme, "tug7-element-global-fill-normal-accent-rest",
                                             slim_rgba(0.2f, 0.5f, 1, 1));
        _page.markColor = accent;
        [self buildPage:slim_id_child(slim_id_root(), "live")];

        SlakView *stripView = [self slakView:NSMakeRect(0, statusHeight, width, stripHeight)];
        stripView.autoresizingMask = NSViewWidthSizable | NSViewMaxYMargin;
        _strip = [[SlakSurface alloc] initWithView:stripView root:slim_id_child(slim_id_root(), "strip")];
        _strip.markColor = accent;
        [self buildStrip:slim_id_child(slim_id_root(), "strip")];

        _status = [[SlakStatusStrip alloc] initWithTheme:theme frame:NSMakeRect(0, 0, width, statusHeight)];
        _status.view.autoresizingMask = NSViewWidthSizable | NSViewMaxYMargin;
        [_status follow:_page];

        [_view addSubview:pageContainer];
        [_view addSubview:stripView];
        [_view addSubview:_status.view];
        /* The window's key-view loop: the page, then the strip, then back. */
        pageView.nextKeyView = stripView;
        stripView.nextKeyView = pageView;
        [_page refresh];
        [_strip refresh];
        if (_reading) {
            slak_window_watch_begin("menuwindow", getenv("SLIM_READING_MENU_LOOKS") != NULL);
        }
    }
    return self;
}

- (SlakView *)slakView:(NSRect)frame {
    SlakView *view = [[SlakView alloc] initWithFrame:frame];
    view.background = slim_token_color(_theme, "tug7-surface-global-primary-normal-default-rest",
                                       slim_rgba(0, 0, 0, 1));
    return view;
}

/* A drawing context of the page's theme and measurer. */
- (void)ui:(slim_ui *)ui {
    slim_ui_init(ui, _theme, &_measurer);
}

#pragma mark - The parts

/* A filled push button that sends `action`. */
- (SlakPartDraw)button:(const char *)label {
    __weak SlakLivePage *weakSelf = self;
    return ^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
      slim_ui ui;
      [weakSelf ui:&ui];
      slim_push_button b = {.label = label,
                            .emphasis = SLIM_EMPHASIS_FILLED,
                            .role = SLIM_ROLE_ACCENT,
                            .size = SLIM_SIZE_MD,
                            .pointer = look.pointer};
      return slim_push_button_draw(list, &ui, itemId, origin, &b);
    };
}

- (SlakPartDraw)chip:(const char *)label {
    __weak SlakLivePage *weakSelf = self;
    return ^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
      (void)look;
      slim_ui ui;
      [weakSelf ui:&ui];
      slim_chip c = {.label = label};
      return slim_chip_draw(list, &ui, itemId, origin, &c);
    };
}

/* The page's removable chip, whose ✕ is a part of its own. */
- (slim_chip)removableChip {
    return (slim_chip){.label = kChips[_removed % kChipCount], .removable = true, .remove_apart = true};
}

/* Where the chip's ✕ stands. */
- (slim_point)removeOrigin {
    slim_ui ui;
    [self ui:&ui];
    slim_chip c = [self removableChip];
    slim_rect box = slim_chip_remove_box(&ui, _chip.origin, &c);
    return (slim_point){box.x, box.y};
}

- (void)buildPage:(slim_id)root {
    __weak SlakLivePage *weakSelf = self;
    float x = 24, y = 24;
    _save = [_page addPart:SlakPartMomentary id:slim_id_child(root, "save") at:(slim_point){x, y} draw:[self button:"Save"]];
    _pin = [_page addPart:SlakPartToggle
                       id:slim_id_child(root, "pin")
                       at:(slim_point){after(_save), y}
                     draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                       slim_ui ui;
                       [weakSelf ui:&ui];
                       slim_push_button b = {.label = "Pin",
                                             .emphasis = SLIM_EMPHASIS_OUTLINED,
                                             .role = SLIM_ROLE_ACTION,
                                             .size = SLIM_SIZE_MD,
                                             .pointer = look.pointer,
                                             .toggle = true,
                                             .on = look.on};
                       return slim_push_button_draw(list, &ui, itemId, origin, &b);
                     }];
    _wrap = [_page addPart:SlakPartToggle
                        id:slim_id_child(root, "wrap")
                        at:(slim_point){after(_pin), y + 4}
                      draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                        slim_ui ui;
                        [weakSelf ui:&ui];
                        slim_switch s = {.label = "Wrap lines", .size = SLIM_SIZE_MD, .on = look.on, .pointer = look.pointer};
                        return slim_switch_draw(list, &ui, itemId, origin, &s);
                      }];
    /* A switch's `performClick:` shows no pressed look (R19). */
    _wrap.showsKeyPress = NO;
    /* Its knob follows a press across the md track (R33). */
    _wrap.slideWidth = 36;
    y = 76;
    _range = [_page addSegments:3
                             id:slim_id_child(root, "range")
                             at:(slim_point){x, y}
                           draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                             slim_ui ui;
                             [weakSelf ui:&ui];
                             slim_segmented_control c = {.items = kSegments,
                                                         .count = 3,
                                                         .selected = look.selected,
                                                         .hovered = look.hovered,
                                                         .pressed = look.pressed,
                                                         .size = SLIM_SIZE_MD};
                             return slim_segmented_control_draw(list, &ui, itemId, origin, &c);
                           }];
    if (!_segmentsNone) {
        _range.selected = 1;
    }
    _chip = [_page addPart:SlakPartShown
                        id:slim_id_child(root, "chip")
                        at:(slim_point){after(_range), y + 4}
                      draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                        (void)look;
                        slim_ui ui;
                        [weakSelf ui:&ui];
                        slim_chip c = [weakSelf removableChip];
                        return slim_chip_draw(list, &ui, itemId, origin, &c);
                      }];
    _remove = [_page addPart:SlakPartMomentary
                          id:slim_id_child(root, "remove")
                          at:[self removeOrigin]
                        draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                          slim_ui ui;
                          [weakSelf ui:&ui];
                          slim_push_button b = slim_chip_remove_button(look.pointer);
                          return slim_push_button_draw(list, &ui, itemId, origin, &b);
                        }];
    /* The deck's ✕ takes no focus, so removing never moves the keyboard. */
    _remove.refusesFirstResponder = YES;
    _badge = [_page addPart:SlakPartShown
                         id:slim_id_child(root, "saved")
                         at:(slim_point){after(_chip), y + 4}
                       draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                         (void)look;
                         SlakLivePage *s = weakSelf;
                         slim_ui ui;
                         slim_ui_init(&ui, s->_theme, &s->_measurer);
                         slim_badge b = {.label = s->_savedLabel,
                                         .emphasis = SLIM_EMPHASIS_TINTED,
                                         .role = SLIM_ROLE_DATA,
                                         .size = SLIM_SIZE_MD};
                         return slim_badge_draw(list, &ui, itemId, origin, &b);
                       }];
    _list = [_page addListWithId:slim_id_child(root, "list")
                              at:(slim_point){x, 128}
                           width:kListWidth
                            draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                        slim_ui ui;
                        [weakSelf ui:&ui];
                        int row = look.row < 0 ? 0 : look.row;
                        slim_list_row r = {.title = kRows[row],
                                           .variant = SLIM_LIST_ROW_FLUSH,
                                           .selected = look.selected >= 0,
                                           .pointer = look.pointer};
                        return slim_list_row_draw(list, &ui, itemId, origin, kListWidth, &r);
                      }];
    _list.delegate = self;
    _list.dataSource = self;
    for (SlakPart *part in @[ _save, _pin, _wrap, _range, _remove, _list ]) {
        part.target = self;
    }
    _save.action = @selector(buttonAction:);
    _pin.action = @selector(toggleAction:);
    _wrap.action = @selector(switchAction:);
    _range.action = @selector(segmentsAction:);
    _remove.action = @selector(removeAction:);
    _list.action = @selector(tableAction:);
    _list.doubleAction = @selector(tableDoubleAction:);
    [self buildPopups:root];
    if (!_reading) {
        [self buildTooltips];
    }
    _page.menuFor = ^SlakMenu *(SlakSurface *surface, SlakPart *part, int row) {
      (void)surface;
      return [weakSelf menuFor:part row:row];
    };
}

- (SlakTooltip *)tip:(NSString *)text {
    return [SlakTooltip tooltipWithText:text shortcut:nil ui:&_menuUi];
}

/* Tooltips by slak's defaults, which are a native one's: on what the reference
 * window has them on, in its words (`tugslim/reference/Tips.m`), and on the
 * rest. */
- (void)buildTooltips {
    __weak SlakLivePage *weakSelf = self;
    _save.tooltip = [self tip:@"Save the file"];
    _pin.tooltip = [self tip:@"Keep it at the top"];
    _wrap.tooltip = [self tip:@"Turn it on"];
    _range.tooltipAt = ^SlakTooltip *(SlakPart *part, int index) {
      (void)part;
      return [weakSelf tip:@[ @"One day", @"Seven days", @"The whole month" ][(NSUInteger)index]];
    };
    _remove.tooltip = [self tip:@"Remove"];
    _badge.tooltip = [self tip:@"How many times Save was pressed"];
    _list.tooltipAt = ^SlakTooltip *(SlakPart *part, int index) {
      (void)part;
      return [weakSelf tip:[NSString stringWithFormat:@"Tooltip of row %d", index]];
    };
    _popup.tooltip = [self tip:@"How the notes are laid out"];
    _pulldown.tooltip = [self tip:@"What can be done with them"];
    _tall.tooltip = [self tip:@"Go to a page"];
    _field.tooltip = [self tip:@"Type a name here"];
}

/* The popup buttons, right of the controls and of the list, and a field. */
- (void)buildPopups:(slim_id)root {
    __weak SlakLivePage *weakSelf = self;
    SlakPart * (^popup)(const char *, slim_point, const char *const *, int, const char * (^)(SlakLivePage *)) =
        ^(const char *name, slim_point at, const char *const *labels, int count, const char * (^label)(SlakLivePage *)) {
          return [self->_page addPart:SlakPartPopup
                                   id:slim_id_child(root, name)
                                   at:at
                                 draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                                   SlakLivePage *s = weakSelf;
                                   slim_ui ui;
                                   slim_ui_init(&ui, s->_theme, &s->_measurer);
                                   slim_popup_button b = {.label = label(s),
                                                          .size = SLIM_SIZE_MD,
                                                          .pointer = look.pointer,
                                                          .labels = labels,
                                                          .label_count = count};
                                   return slim_popup_button_draw(list, &ui, itemId, origin, &b);
                                 }];
        };
    _popup = popup("popup", (slim_point){after(_wrap), 24}, kViews, kViewCount,
                   ^const char *(SlakLivePage *s) { return s->_reading ? "Gamma" : kViews[s->_viewShown]; });
    _pulldown = popup("pulldown", (slim_point){after(_popup), 24}, NULL, 0, ^const char *(SlakLivePage *s) {
      (void)s;
      return "Actions";
    });
    const float x = _list.box.x + _list.box.w + 2 * kGap;
    _tall = popup("tallpopup", (slim_point){x, 128}, NULL, 0, ^const char *(SlakLivePage *s) {
      return s->_tallLabels[s->_tallShown];
    });
    _popup.popupMenu = ^SlakMenu *(SlakPart *part) {
      (void)part;
      return [weakSelf viewMenu];
    };
    _pulldown.popupMenu = ^SlakMenu *(SlakPart *part) {
      (void)part;
      const slim_menu read = MENU(kReadPull), actions = MENU(kActions);
      return [weakSelf menu:getenv("SLIM_READING_MENUS") ? &read : &actions named:@"pulldown" does:@selector(menuAction:)];
    };
    _tall.popupMenu = ^SlakMenu *(SlakPart *part) {
      (void)part;
      return [weakSelf tallMenu:@"tallpopup"];
    };
    _field = [_page addFieldWithId:slim_id_child(root, "field")
                                at:(slim_point){x, 176}
                             width:180
                                ui:&_menuUi
                              look:(slim_text_field){.size = SLIM_SIZE_MD}];
    _field.stringValue = @"Right-click this text";
    _field.fieldDelegate = self;
}

- (SlakMenu *)menu:(const slim_menu *)menu named:(NSString *)name does:(SEL)action {
    SlakMenu *made = [[SlakMenu alloc] initWithMenu:menu ui:&_menuUi];
    made.target = self;
    made.action = action;
    made.traceName = name;
    return made;
}

- (SlakMenu *)viewMenu {
    if (_reading) {
        const slim_menu read = MENU(kReadPopup);
        return [self menu:&read named:@"popup" does:@selector(menuAction:)];
    }
    slim_menu_item items[kViewCount];
    for (int i = 0; i < kViewCount; i++) {
        items[i] = (slim_menu_item){.label = kViews[i],
                                    .check = i == _viewShown ? SLIM_MENU_CHECK_ON : SLIM_MENU_CHECK_OFF};
    }
    return [self menu:&(slim_menu){items, kViewCount} named:@"popup" does:@selector(viewAction:)];
}

- (SlakMenu *)tallMenu:(NSString *)name {
    slim_menu_item items[kTallCount];
    for (int i = 0; i < kTallCount; i++) {
        items[i] = (slim_menu_item){.label = _tallLabels[i],
                                    .check = i == _tallShown ? SLIM_MENU_CHECK_ON : SLIM_MENU_CHECK_OFF};
    }
    return [self menu:&(slim_menu){items, kTallCount} named:name does:@selector(tallAction:)];
}

/* A reading's context menus: the reference's table's, here on a row and on the
 * page's own ground, and the tall one of its hover view, here the button. */
- (nullable SlakMenu *)readingMenuFor:(nullable SlakPart *)part row:(int)row {
    if (part == _save) {
        return [self tallMenu:@"tall"];
    }
    if (part && (part != _list || row < 0)) {
        return nil;
    }
    const slim_menu read = MENU(kReadContext);
    return [self menu:&read named:@"context" does:@selector(menuAction:)];
}

/* A row's context menu, headed by its name. The Inbox cannot be deleted. */
- (nullable SlakMenu *)menuFor:(nullable SlakPart *)part row:(int)row {
    if (_reading) {
        return [self readingMenuFor:part row:row];
    }
    if (!_list || part != _list || row < 0) {
        return nil;
    }
    const slim_menu_item items[] = {
        {.kind = SLIM_MENU_LABEL, .label = kRows[row]},
        {.label = "Open", .icon = "FolderOpen", .shortcut = "⌘O"},
        {.label = "Rename", .icon = "Pencil"},
        {.label = "Duplicate", .icon = "Copy", .shortcut = "⌘D"},
        {.label = "Move to", .icon = "Folder", .submenu = &kPlaceMenu},
        {.kind = SLIM_MENU_SEPARATOR},
        {.label = "Delete",
         .icon = "Trash2",
         .shortcut = row == 0 ? NULL : "⌘⌫",
         .disabled = row == 0,
         .reason = "Always kept"},
    };
    const slim_menu menu = MENU(items);
    return [self menu:&menu named:@"context" does:@selector(menuAction:)];
}

- (void)buildStrip:(slim_id)root {
    _outside = [_strip addPart:SlakPartMomentary
                            id:slim_id_child(root, "outside")
                            at:(slim_point){24, 14}
                          draw:[self button:"Outside the view"]];
    _outside.target = self;
    _outside.action = @selector(outsideAction:);
    [_strip addPart:SlakPartShown
                 id:slim_id_child(root, "note")
                 at:(slim_point){after(_outside), 18}
               draw:[self chip:"a second slak view: Tab comes here and goes back"]];
}

#pragma mark - Actions, as a native control's owner receives them

static const char *part_name(SlakLivePage *page, id sender) {
    if (sender == page->_save) {
        return "button";
    }
    if (sender == page->_pin) {
        return "toggle";
    }
    if (sender == page->_wrap) {
        return "switch";
    }
    if (sender == page->_range) {
        return "segments";
    }
    if (sender == page->_remove) {
        return "remove";
    }
    if (sender == page->_list) {
        return "list";
    }
    if (sender == page->_outside) {
        return "outside";
    }
    return "?";
}

- (void)told:(NSString *)what {
    slak_trace(SLAK_TRACE_ACTION, "owner", @"%@", what);
    [_status note:what];
}

- (void)buttonAction:(SlakPart *)sender {
    _saves += 1;
    snprintf(_savedLabel, sizeof _savedLabel, "Saved %d", _saves);
    /* The count's badge grows with its label, from where it stands. */
    [_page remeasure:_badge];
    [self told:[NSString stringWithFormat:@"buttonAction: sender=%s", part_name(self, sender)]];
}

- (void)toggleAction:(SlakPart *)sender {
    [self told:[NSString stringWithFormat:@"toggleAction: sender=%s on=%d", part_name(self, sender), sender.on]];
}

- (void)switchAction:(SlakPart *)sender {
    [self told:[NSString stringWithFormat:@"switchAction: sender=%s on=%d", part_name(self, sender), sender.on]];
}

- (void)segmentsAction:(SlakPart *)sender {
    [self told:[NSString stringWithFormat:@"segmentsAction: sender=%s value=%d", part_name(self, sender),
                                          sender.selected]];
}

- (void)removeAction:(SlakPart *)sender {
    NSString *gone = @(kChips[_removed % kChipCount]);
    _removed += 1;
    /* The next chip is as wide as its own label, and what follows it moves. */
    [_page remeasure:_chip];
    [_page movePart:_remove to:[self removeOrigin]];
    [_page movePart:_badge to:(slim_point){after(_chip), _badge.origin.y}];
    [self told:[NSString stringWithFormat:@"removeAction: sender=%s chip=%@", part_name(self, sender), gone]];
}

- (void)tableAction:(SlakPart *)sender {
    [self told:[NSString stringWithFormat:@"tableAction: sender=%s clickedRow=%d selection=%d",
                                          part_name(self, sender), sender.clickedRow, sender.selected]];
}

- (void)tableDoubleAction:(SlakPart *)sender {
    [self told:[NSString stringWithFormat:@"tableDoubleAction: sender=%s clickedRow=%d selection=%d",
                                          part_name(self, sender), sender.clickedRow, sender.selected]];
}

- (void)menuAction:(SlakMenu *)sender {
    [self told:[NSString stringWithFormat:@"picked: item=%s menu=%@ row=%d", sender.pickedItem->label, sender.traceName, sender.row]];
}

- (void)viewAction:(SlakMenu *)sender {
    _viewShown = sender.pickedEntry;
    [_page remeasure:_popup];
    [self menuAction:sender];
}

- (void)tallAction:(SlakMenu *)sender {
    if (!_reading) {
        _tallShown = sender.pickedEntry;
        [_page remeasure:_tall];
    }
    [self menuAction:sender];
}

- (void)outsideAction:(SlakPart *)sender {
    [self told:[NSString stringWithFormat:@"outsideAction: sender=%s", part_name(self, sender)]];
}

#pragma mark - SlakListDataSource

- (int)numberOfRowsInSlakList:(SlakPart *)list {
    (void)list;
    if (getenv("SLIM_READING_CHANGES")) {
        slak_trace(SLAK_TRACE_DELEGATE, "list", @"numberOfRowsInSlakList: -> %d", kRowCount);
    }
    return kRowCount;
}

#pragma mark - SlakListDelegate

- (void)slakListSelectionIsChanging:(NSNotification *)notification {
    SlakPart *list = notification.userInfo[SlakListKey];
    slak_trace(SLAK_TRACE_DELEGATE, "list", @"slakListSelectionIsChanging: selection=%@", list.selected < 0 ? @"none" : @(list.selected).stringValue);
}

- (void)slakListSelectionDidChange:(NSNotification *)notification {
    SlakPart *list = notification.userInfo[SlakListKey];
    slak_trace(SLAK_TRACE_DELEGATE, "list", @"slakListSelectionDidChange: selection=%@", list.selected < 0 ? @"none" : @(list.selected).stringValue);
    [_status note:[NSString stringWithFormat:@"selection: row %d", list.selected]];
}

#pragma mark - Where the parts are

- (NSString *)partLines {
    NSMutableString *lines = [NSMutableString string];
    SlakView *page = _page.view;
    NSRect (^rect)(slim_rect) = ^NSRect(slim_rect r) {
      return NSMakeRect(r.x, r.y, r.w, r.h);
    };
    slak_parts_add(lines, @"button", page, rect(_save.box));
    slak_parts_add(lines, @"hover", page, rect(_save.box));
    slak_parts_add(lines, @"toggle", page, rect(_pin.box));
    slak_parts_add(lines, @"switch", page, rect(_wrap.box));
    for (int i = 0; i < 3; i++) {
        slak_parts_add(lines, [NSString stringWithFormat:@"segment%d", i + 1], page,
                       rect([_page boxOf:_range segment:i]));
    }
    for (int i = 0; i < kRowCount; i++) {
        slak_parts_add(lines, [NSString stringWithFormat:@"row%d", i], page, rect([_page boxOf:_list row:i]));
    }
    slak_parts_add(lines, @"remove", page, rect(_remove.box));
    slak_parts_add(lines, @"popup", page, rect(_popup.box));
    slak_parts_add(lines, @"pulldown", page, rect(_pulldown.box));
    slak_parts_add(lines, @"tallpopup", page, rect(_tall.box));
    slak_parts_add(lines, @"field", page, rect(_field.box));
    slak_parts_add(lines, @"list", page, rect(_list.box));
    /* A spot of the page's own, right of the list, where no part is. */
    slak_parts_add(lines, @"background", page, NSMakeRect(_list.box.x + _list.box.w + 24, _list.box.y + 100, 8, 8));
    slak_parts_add(lines, @"outside", _strip.view, rect(_outside.box));
    return lines;
}

#pragma mark - The menu bar

- (NSMenu *)menuBar {
    NSMenu *bar = [[NSMenu alloc] initWithTitle:@""];
    NSMenu * (^add)(NSString *) = ^NSMenu *(NSString *title) {
      NSMenu *menu = [[NSMenu alloc] initWithTitle:title];
      [bar addItemWithTitle:title action:nil keyEquivalent:@""].submenu = menu;
      return menu;
    };
    [add(@"tugslim-gallery") addItemWithTitle:@"Quit" action:@selector(terminate:) keyEquivalent:@"q"];
    [add(@"File") addItemWithTitle:@"Close" action:@selector(performClose:) keyEquivalent:@"w"];
    NSMenu *edit = add(@"Edit");
    [edit addItemWithTitle:@"Undo" action:NSSelectorFromString(@"undo:") keyEquivalent:@"z"];
    [edit addItemWithTitle:@"Redo" action:NSSelectorFromString(@"redo:") keyEquivalent:@"Z"];
    [edit addItem:NSMenuItem.separatorItem];
    [edit addItemWithTitle:@"Cut" action:@selector(cut:) keyEquivalent:@"x"];
    [edit addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
    [edit addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
    [edit addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];
    if (_reading) {
        [add(@"Menus") addItemWithTitle:@"Close soon" action:@selector(closeSoon:) keyEquivalent:@""].target = self;
    }
    return bar;
}

/* The window closed by its owner while a menu is open, asked for ahead. */
- (void)closeSoon:(id)sender {
    (void)sender;
    slak_trace(SLAK_TRACE_CALL, "menu", @"the window closes in 2.5 s");
    __weak NSWindow *window = _view.window;
    NSTimer *timer = [NSTimer timerWithTimeInterval:2.5
                                            repeats:NO
                                              block:^(NSTimer *fired) {
                                                (void)fired;
                                                slak_trace(SLAK_TRACE_CALL, "window", @"close");
                                                [window close];
                                              }];
    [NSRunLoop.mainRunLoop addTimer:timer forMode:NSRunLoopCommonModes];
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
