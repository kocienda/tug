/*
 * controls.m — the controls, in rows that wrap when the window is too narrow.
 *
 * Every control answers the pointer and the keys as AppKit's own does: a press
 * dragged off a button does nothing, a switch's knob follows the press, Space
 * presses, and Tab reaches a control only while macOS's Keyboard navigation is
 * on. The surface lays the rows out for the view's size, moving layers and
 * drawing nothing again.
 */
#import "panes.h"

static const char *const kRoles[] = {"Accent", "Action", "Agent", "Data", "Danger"};
static const char *const kEmphases[] = {"Filled", "Outlined", "Ghost", "Tinted"};
static const char *const kSizes[] = {"2XS", "XS", "SM", "MD", "LG", "XL", "2XL"};
static const char *const kSpans[] = {"Day", "Week", "Month", "Year"};
static const char *const kViews[] = {"List", "Board", "Timeline", "Calendar"};
static const char *const kChips[] = {"kit.m", "main", "controls.m", "a draft", "slim.h"};
enum { kPages = 80 };

@interface DemoControlsPane ()
@end

@implementation DemoControlsPane {
    /* Each row's caption and what is on it. */
    NSMutableArray<SlakPart *> *_captions;
    NSMutableArray<NSArray<SlakPart *> *> *_lines;
    SlakPart *_master, *_view, *_page, *_chip, *_remove, *_count;
    int _viewShown, _pageShown, _removed, _presses;
    char _pages[kPages][16];
    const char *_pageLabels[kPages];
}

- (instancetype)initWithKit:(DemoKit *)kit {
    if ((self = [super initWithKit:kit
                              name:"controls"
                             title:@"Controls"
                              hint:@"Press one and drag off it, drag a switch's knob, and widen the window to see a wrapped row close up."])) {
        _captions = [NSMutableArray array];
        _lines = [NSMutableArray array];
        for (int i = 0; i < kPages; i++) {
            snprintf(_pages[i], sizeof _pages[i], "Page %d", i + 1);
            _pageLabels[i] = _pages[i];
        }
        _pageShown = 39;
        [self buildButtons];
        [self buildChoices];
        [self buildMenus];
        [self buildMarks];
        _master = [self switchNamed:"master"
                               look:(slim_switch){.label = "Enabled", .size = SLIM_SIZE_MD, .on = true}
                                act:^(SlakPart *part) {
                                  for (SlakPart *each in self.surface.parts) {
                                      if (each != part) {
                                          each.enabled = part.on;
                                      }
                                  }
                                  [self.surface refresh];
                                  [self.kit note:part.on ? @"Every control is enabled" : @"Every control is disabled"];
                                }];
        SlakSurface *surface = self.surface;
        surface.layout = ^(SlakSurface *s, CGSize size) {
          (void)s;
          [self layOut:size];
        };
    }
    return self;
}

- (void)row:(NSString *)caption parts:(NSArray<SlakPart *> *)parts {
    char name[40];
    snprintf(name, sizeof name, "caption%d", (int)_captions.count);
    [_captions addObject:[self text:name size:12 weight:500 ink:DEMO_MUTED value:^{ return caption; }]];
    [_lines addObject:parts];
}

- (void)pressed:(NSString *)what {
    _presses += 1;
    [self.surface remeasure:_count];
    [self.kit note:[NSString stringWithFormat:@"Pressed %@", what]];
}

- (void)buildButtons {
    char name[40];
    for (int e = 0; e < DEMO_COUNT(kEmphases); e++) {
        NSMutableArray<SlakPart *> *parts = [NSMutableArray array];
        for (int r = 0; r < DEMO_COUNT(kRoles); r++) {
            snprintf(name, sizeof name, "button%d-%d", e, r);
            NSString *said = [NSString stringWithFormat:@"%s, %s", kRoles[r], kEmphases[e]];
            [parts addObject:[self button:name
                                     look:(slim_push_button){.label = kRoles[r], .emphasis = (slim_emphasis)e, .role = (slim_role)r, .size = SLIM_SIZE_MD}
                                      act:^(SlakPart *part) {
                                        (void)part;
                                        [self pressed:said];
                                      }]];
        }
        [self row:@(kEmphases[e]) parts:parts];
    }
    NSMutableArray<SlakPart *> *sizes = [NSMutableArray array];
    for (int s = SLIM_SIZE_2XS; s <= SLIM_SIZE_LG; s++) {
        snprintf(name, sizeof name, "size%d", s);
        [sizes addObject:[self button:name
                                 look:(slim_push_button){.label = kSizes[s], .icon = "sparkles", .emphasis = SLIM_EMPHASIS_TINTED, .role = SLIM_ROLE_AGENT, .size = (slim_size)s}
                                  act:^(SlakPart *part) {
                                    (void)part;
                                    [self pressed:@(kSizes[s])];
                                  }]];
    }
    static const char *const icons[] = {"heart", "share", "bell", "printer"};
    for (int i = 0; i < DEMO_COUNT(icons); i++) {
        snprintf(name, sizeof name, "icon%d", i);
        [sizes addObject:[self button:name
                                 look:(slim_push_button){.icon = icons[i], .emphasis = SLIM_EMPHASIS_OUTLINED, .role = SLIM_ROLE_ACTION, .size = SLIM_SIZE_MD}
                                  act:^(SlakPart *part) {
                                    (void)part;
                                    [self pressed:@(icons[i])];
                                  }]];
    }
    [self row:@"Sizes and icons" parts:sizes];
}

- (void)buildChoices {
    char name[40];
    NSMutableArray<SlakPart *> *toggles = [NSMutableArray array];
    static const char *const labels[] = {"Pin", "Wrap", "Mute"};
    static const char *const icons[] = {"pin", "list", "bell"};
    for (int i = 0; i < DEMO_COUNT(labels); i++) {
        snprintf(name, sizeof name, "toggle%d", i);
        SlakPart *part = [self toggle:name
                                 look:(slim_push_button){.label = labels[i], .icon = icons[i], .emphasis = SLIM_EMPHASIS_OUTLINED, .role = SLIM_ROLE_ACTION, .size = SLIM_SIZE_MD}
                                  act:^(SlakPart *sender) {
                                    [self.kit note:[NSString stringWithFormat:@"%s is %s", labels[i], sender.on ? "on" : "off"]];
                                  }];
        part.on = i == 0;
        [toggles addObject:part];
    }

    NSMutableArray<SlakPart *> *switches = [NSMutableArray array];
    const slim_switch looks[] = {{.label = "XS", .size = SLIM_SIZE_XS},
                                 {.label = "SM", .size = SLIM_SIZE_SM, .on = true},
                                 {.label = "MD", .size = SLIM_SIZE_MD},
                                 {.label = "LG", .size = SLIM_SIZE_LG, .on = true},
                                 {.label = "Success", .size = SLIM_SIZE_MD, .on = true, .tone = "success"},
                                 {.label = "Danger", .size = SLIM_SIZE_MD, .on = true, .tone = "danger"}};
    for (int i = 0; i < DEMO_COUNT(looks); i++) {
        const char *label = looks[i].label;
        snprintf(name, sizeof name, "switch%d", i);
        [switches addObject:[self switchNamed:name
                                         look:looks[i]
                                          act:^(SlakPart *part) {
                                            [self.kit note:[NSString stringWithFormat:@"Switch %s is %s", label, part.on ? "on" : "off"]];
                                          }]];
    }
    [self row:@"Toggles, switches" parts:[toggles arrayByAddingObjectsFromArray:switches]];

    static const slim_segment_icon glyphs[] = {{.name = "list"}, {.name = "layout-grid"}, {.name = "calendar"}};
    static const char *const bare[] = {NULL, NULL, NULL};
    static const slim_segment_icon beside[] = {{.name = "sun"}, {.name = "moon"}};
    static const char *const times[] = {"Light", "Dark"};
    DemoAct chosen = ^(SlakPart *part) {
      [self.kit note:[NSString stringWithFormat:@"Segment %d of %d", part.selected + 1, part.count]];
    };
    [self row:@"Segments"
        parts:@[
            [self segments:"spans" look:(slim_segmented_control){.items = kSpans, .count = 4, .size = SLIM_SIZE_MD} selected:1 act:chosen],
            [self segments:"glyphs"
                      look:(slim_segmented_control){.items = bare, .icons = glyphs, .count = 3, .size = SLIM_SIZE_MD}
                  selected:0
                       act:chosen],
            [self segments:"beside"
                      look:(slim_segmented_control){.items = times, .icons = beside, .count = 2, .size = SLIM_SIZE_SM}
                  selected:1
                       act:chosen],
        ]];
}

- (void)buildMenus {
    _view = [self popup:"view"
                 labels:kViews
                  count:DEMO_COUNT(kViews)
                  value:^{ return @(kViews[self->_viewShown]); }
                   menu:^{
                     return [self choices:kViews
                                    count:DEMO_COUNT(kViews)
                                  checked:self->_viewShown
                                     pick:^(SlakMenu *menu) {
                                       self->_viewShown = menu.pickedEntry;
                                       [self.surface remeasure:self->_view];
                                       [self.kit note:[NSString stringWithFormat:@"Showing the %s", menu.pickedItem->label]];
                                     }];
                   }];
    SlakPart *actions = [self popup:"actions" labels:NULL count:0 value:^{ return @"Actions"; } menu:^{ return [self actionsMenu]; }];
    _page = [self popup:"page"
                 labels:_pageLabels
                  count:kPages
                  value:^{ return @(self->_pageLabels[self->_pageShown]); }
                   menu:^{
                     return [self choices:self->_pageLabels
                                    count:kPages
                                  checked:self->_pageShown
                                     pick:^(SlakMenu *menu) {
                                       self->_pageShown = menu.pickedEntry;
                                       [self.surface remeasure:self->_page];
                                       [self.kit note:[NSString stringWithFormat:@"Turned to %s", menu.pickedItem->label]];
                                     }];
                   }];
    SlakPart *about = [self text:"menuhint" size:12 weight:400 ink:DEMO_MUTED value:^{
      return @"a choice · actions with submenus · 80 pages, taller than the screen";
    }];
    [self row:@"Menus" parts:@[ _view, actions, _page, about ]];
    SlakSurface *surface = self.surface;
    surface.menuFor = ^SlakMenu *(SlakSurface *s, SlakPart *part, int row) {
      (void)s, (void)row;
      return part ? nil : [self actionsMenu];
    };
}

- (SlakMenu *)actionsMenu {
    static const slim_menu_item formats[] = {{.label = "Markdown", .icon = "file-text"}, {.label = "PDF"}, {.label = "PNG", .icon = "image"}};
    static const slim_menu_item people[] = {{.label = "Copy link", .icon = "copy"}, {.label = "Mail", .icon = "mail", .shortcut = "⇧⌘M"}};
    static const slim_menu formatMenu = {formats, 3}, peopleMenu = {people, 2};
    const slim_menu_item items[] = {
        {.kind = SLIM_MENU_LABEL, .label = "Document"},
        {.label = "New", .icon = "plus", .shortcut = "⌘N"},
        {.label = "Export", .icon = "share", .submenu = &formatMenu},
        {.label = "Share", .icon = "share-2", .submenu = &peopleMenu},
        {.kind = SLIM_MENU_SEPARATOR},
        {.kind = SLIM_MENU_LABEL, .label = "Danger"},
        {.label = "Reset", .icon = "refresh-cw"},
        {.label = "Empty trash", .icon = "trash-2", .disabled = true, .reason = "Nothing in it"},
    };
    return [self menu:DEMO_MENU(items)
                 pick:^(SlakMenu *menu) {
                   [self.kit note:[NSString stringWithFormat:@"Picked “%s”", menu.pickedItem->label]];
                 }];
}

/* The chip whose ✕ is a part of its own, so it can be pressed. */
- (slim_chip)removable {
    return (slim_chip){.label = kChips[_removed % DEMO_COUNT(kChips)], .removable = true, .remove_apart = true};
}

- (void)buildMarks {
    char name[40];
    DemoKit *kit = self.kit;
    _chip = [self.surface addPart:SlakPartShown
                               id:[self idOf:"chip"]
                               at:(slim_point){0, 0}
                             draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                               (void)look;
                               slim_chip c = [self removable];
                               return slim_chip_draw(list, kit.ui, itemId, origin, &c);
                             }];
    _remove = [self.surface addPart:SlakPartMomentary
                                 id:[self idOf:"remove"]
                                 at:(slim_point){0, 0}
                               draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                                 slim_push_button b = slim_chip_remove_button(look.pointer);
                                 /* An item is drawn over the view's ground, so
                                  * the ✕ lays down the chip it stands on: the
                                  * chip again, cut to the ✕'s own box. */
                                 slim_chip c = [self removable];
                                 slim_rect cross = slim_chip_remove_box(kit.ui, (slim_point){0, 0}, &c);
                                 slim_chip_draw(list, kit.ui, slim_id_child(itemId, "under"),
                                                (slim_point){origin.x - cross.x, origin.y - cross.y}, &c);
                                 return slim_push_button_draw(list, kit.ui, itemId, origin, &b);
                               }];
    _remove.refusesFirstResponder = YES;
    [self on:_remove
          do:^(SlakPart *part) {
            (void)part;
            [self.kit note:[NSString stringWithFormat:@"Removed the chip “%s”; here is the next", [self removable].label]];
            self->_removed += 1;
            [self.surface remeasure:self->_chip];
          }];
    _count = [self badge:"count"
                    look:(slim_badge){.icon = "mouse-pointer", .emphasis = SLIM_EMPHASIS_FILLED, .role = SLIM_ROLE_ACCENT, .size = SLIM_SIZE_MD}
                   value:^{ return [NSString stringWithFormat:@"%d pressed", self->_presses]; }];
    [self row:@"Chip and count" parts:@[ _chip, _count ]];

    NSMutableArray<SlakPart *> *badges = [NSMutableArray array];
    for (int r = 0; r < DEMO_COUNT(kRoles); r++) {
        snprintf(name, sizeof name, "badge%d", r);
        [badges addObject:[self badge:name
                                 look:(slim_badge){.label = kRoles[r], .emphasis = SLIM_EMPHASIS_TINTED, .role = (slim_role)r, .size = SLIM_SIZE_SM}
                                value:nil]];
    }
    for (int s = SLIM_SIZE_XS; s <= SLIM_SIZE_2XL; s++) {
        snprintf(name, sizeof name, "badgesize%d", s);
        [badges addObject:[self badge:name
                                 look:(slim_badge){.label = kSizes[s], .icon = "tag", .emphasis = SLIM_EMPHASIS_OUTLINED, .role = SLIM_ROLE_DATA, .size = (slim_size)s}
                                value:nil]];
    }
    [self row:@"Badges" parts:badges];
}

- (void)layOut:(CGSize)size {
    const float left = 140, gap = 10, right = (float)size.width - 24;
    [self.surface movePart:_master to:(slim_point){roundf(right - _master.box.w), 24}];
    float y = 88;
    for (NSUInteger i = 0; i < _lines.count; i++) {
        /* As many of the row's parts on a line as fit, each line as tall as its
         * tallest. */
        NSArray<SlakPart *> *parts = _lines[i];
        NSUInteger from = 0;
        while (from < parts.count) {
            NSUInteger to = from;
            float x = left, tall = 0;
            while (to < parts.count && (to == from || x + parts[to].box.w <= right)) {
                x += parts[to].box.w + gap;
                tall = fmaxf(tall, parts[to].box.h);
                to += 1;
            }
            tall = fmaxf(tall, 24);
            if (from == 0) {
                [self line:@[ _captions[i] ] at:(slim_point){24, y} gap:0 height:tall];
            }
            [self line:[parts subarrayWithRange:NSMakeRange(from, to - from)] at:(slim_point){left, y} gap:gap height:tall];
            y = roundf(y + tall + 14);
            from = to;
        }
    }
    slim_chip c = [self removable];
    slim_rect cross = slim_chip_remove_box(self.kit.ui, _chip.origin, &c);
    [self.surface movePart:_remove to:(slim_point){cross.x, cross.y}];
}

@end
