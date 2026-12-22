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

#import "SlakSurface.h"
#import "slak_parts.h"
#import "status.h"

#import "SlimFonts.h"

#include "slak_trace.h"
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

/* The x after `part`, for the next part on its line. */
static float after(SlakPart *part) {
    return part.box.x + part.box.w + kGap;
}

@interface SlakLivePage () <SlakListDelegate, SlakListDataSource>
@end

@implementation SlakLivePage {
    const slim_theme *_theme;
    slim_measurer _measurer;
    SlakSurface *_page, *_strip;
    SlakStatusStrip *_status;
    SlakPart *_save, *_pin, *_wrap, *_range, *_chip, *_remove, *_badge, *_list, *_outside;
    int _saves, _removed;
    char _savedLabel[32];
    BOOL _segmentsNone;
}

- (instancetype)initWithTheme:(const slim_theme *)theme {
    return [self initWithTheme:theme segmentsNone:NO];
}

- (instancetype)initWithTheme:(const slim_theme *)theme segmentsNone:(BOOL)segmentsNone {
    if ((self = [super init])) {
        _theme = theme;
        _segmentsNone = segmentsNone;
        _measurer = SlimCoreTextMeasurer();
        snprintf(_savedLabel, sizeof _savedLabel, "Saved 0");
        const CGFloat width = 560, pageHeight = 440, stripHeight = 64, statusHeight = 70;
        CGFloat height = pageHeight + stripHeight + statusHeight;
        _contentSize = NSMakeSize(width, height);
        _view = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, width, height)];

        SlakView *pageView = [self slakView:NSMakeRect(0, stripHeight + statusHeight, width, pageHeight)];
        pageView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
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

        [_view addSubview:pageView];
        [_view addSubview:stripView];
        [_view addSubview:_status.view];
        /* The window's key-view loop: the page, then the strip, then back. */
        pageView.nextKeyView = stripView;
        stripView.nextKeyView = pageView;
        [_page refresh];
        [_strip refresh];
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
    slak_parts_add(lines, @"list", page, rect(_list.box));
    /* A spot of the page's own, right of the list, where no part is. */
    slak_parts_add(lines, @"background", page, NSMakeRect(_list.box.x + _list.box.w + 24, _list.box.y + 40, 8, 8));
    slak_parts_add(lines, @"outside", _strip.view, rect(_outside.box));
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
