/*
 * controls.m — the controls, in rows that wrap when the window is too narrow.
 *
 * Every control answers the pointer and the keys as AppKit's own does: a press
 * dragged off a button does nothing, a switch's knob follows the press, Space
 * presses, and Tab reaches a control only while macOS's Keyboard navigation is
 * on. The surface lays the rows out for the view's size, moving layers and
 * drawing nothing again.
 *
 * Each has a tooltip, a disabled one too: some with a shortcut beside the text,
 * one that wraps, and one that Stop pins over itself while it works. The last
 * two rows set how every pane's tooltips behave, beginning as AppKit's do.
 */
#import "panes.h"

static const char *const kRoles[] = {"Accent", "Action", "Agent", "Data", "Danger"};
static const char *const kEmphases[] = {"Filled", "Outlined", "Ghost", "Tinted"};
static const char *const kSizes[] = {"2XS", "XS", "SM", "MD", "LG", "XL", "2XL"};
static const char *const kSpans[] = {"Day", "Week", "Month", "Year"};
static const char *const kViews[] = {"List", "Board", "Timeline", "Calendar"};
static const char *const kChips[] = {"kit.m", "main", "controls.m", "a draft", "slim.h"};
enum { kPages = 80 };

/* The tooltip settings, with what each choice says and what it is. */
static const char *const kDelays[] = {"0 ms", "100 ms", "200 ms", "500 ms", "1000 ms", "1500 ms", "2000 ms", "Never"};
static const double kDelayValues[] = {0, 100, 200, 500, 1000, 1500, 2000, SLAK_TOOLTIP_NEVER};
static const char *const kPlaces[] = {"At the pointer", "Above", "Below", "Left", "Right"};
static const double kPlaceValues[] = {SLIM_SIDE_NONE, SLIM_SIDE_TOP, SLIM_SIDE_BOTTOM, SLIM_SIDE_LEFT, SLIM_SIDE_RIGHT};
static const char *const kAligns[] = {"Centered", "Start", "End"};
static const double kAlignValues[] = {SLAK_TOOLTIP_CENTER, SLAK_TOOLTIP_START, SLAK_TOOLTIP_END};
static const char *const kDistances[] = {"0 pt", "6 pt", "12 pt", "24 pt"};
static const double kDistanceValues[] = {0, 6, 12, 24};
static const char *const kMotions[] = {"At once", "Fade", "Grow"};
static const double kMotionValues[] = {SLAK_TOOLTIP_CUT, SLAK_TOOLTIP_FADE, SLAK_TOOLTIP_GROW};
static const char *const kTimes[] = {"80 ms", "100 ms", "250 ms", "500 ms", "700 ms", "1500 ms"};
static const double kTimeValues[] = {80, 100, 250, 500, 700, 1500};
static const char *const kStays[] = {"0 ms", "250 ms", "500 ms", "1000 ms"};
static const double kStayValues[] = {0, 250, 500, 1000};

typedef double (^DemoGet)(slak_tooltip_choices c);
typedef void (^DemoSet)(slak_tooltip_choices *c, double value);

@interface DemoControlsPane ()
@end

@implementation DemoControlsPane {
    /* Each row's caption and what is on it. */
    NSMutableArray<SlakPart *> *_captions;
    NSMutableArray<NSArray<SlakPart *> *> *_lines;
    SlakPart *_master, *_view, *_page, *_chip, *_remove, *_count;
    int _viewShown, _pageShown, _removed, _presses;
    SlakPart *_stop, *_publish, *_focus, *_align, *_distance, *_arrow, *_arrival, *_departure;
    /* Which press of Stop is under way. */
    int _stops;
    char _pages[kPages][16];
    const char *_pageLabels[kPages];
}

- (instancetype)initWithKit:(DemoKit *)kit {
    if ((self = [super initWithKit:kit
                              name:"controls"
                             title:@"Controls"
                              hint:@"Rest the pointer on one for its tooltip, press and drag off it, drag a switch's knob, widen the window."])) {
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
        [self buildTooltips];
        _master = [self switchNamed:"master"
                               look:(slim_switch){.label = "Enabled", .size = SLIM_SIZE_MD, .on = true}
                                act:^(SlakPart *part) {
                                  for (SlakPart *each in self.surface.parts) {
                                      if (each != part) {
                                          each.enabled = part.on;
                                      }
                                  }
                                  [self enableSettings];
                                  [self.surface refresh];
                                  [self.kit note:part.on ? @"Every control is enabled" : @"Every control is disabled"];
                                }];
        SlakSurface *surface = self.surface;
        [self tip:_master text:@"Disables every other control. Each keeps its tooltip" shortcut:nil];
        [self enableSettings];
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
            SlakPart *made = [self button:name
                                     look:(slim_push_button){.label = kRoles[r], .emphasis = (slim_emphasis)e, .role = (slim_role)r, .size = SLIM_SIZE_MD}
                                      act:^(SlakPart *part) {
                                        (void)part;
                                        [self pressed:said];
                                      }];
            [self tip:made text:said shortcut:nil];
            [parts addObject:made];
        }
        if (e == SLIM_EMPHASIS_FILLED) {
            [self tip:parts[0] text:@"Save document" shortcut:@"⌘S"];
            [self tip:parts[4] text:@"Delete document" shortcut:@"⌘⌫"];
        } else if (e == SLIM_EMPHASIS_TINTED) {
            [self tip:parts[4]
                     text:@"Deletes the document, its history and every copy made of it. This one goes on past the width a "
                          @"tooltip can have, so its text wraps onto further lines"
                 shortcut:nil];
        }
        [self row:@(kEmphases[e]) parts:parts];
    }
    NSMutableArray<SlakPart *> *sizes = [NSMutableArray array];
    for (int s = SLIM_SIZE_2XS; s <= SLIM_SIZE_LG; s++) {
        snprintf(name, sizeof name, "size%d", s);
        SlakPart *made = [self button:name
                                 look:(slim_push_button){.label = kSizes[s], .icon = "sparkles", .emphasis = SLIM_EMPHASIS_TINTED, .role = SLIM_ROLE_AGENT, .size = (slim_size)s}
                                  act:^(SlakPart *part) {
                                    (void)part;
                                    [self pressed:@(kSizes[s])];
                                  }];
        [self tip:made text:[NSString stringWithFormat:@"A button of size %s", kSizes[s]] shortcut:nil];
        [sizes addObject:made];
    }
    static const char *const icons[] = {"heart", "share", "bell", "printer"};
    static NSString *const icon_says[] = {@"Like", @"Share…", @"Notify me", @"Print…"};
    static NSString *const icon_chords[] = {@"⌘L", @"⇧⌘S", nil, @"⌘P"};
    for (int i = 0; i < DEMO_COUNT(icons); i++) {
        snprintf(name, sizeof name, "icon%d", i);
        SlakPart *made = [self button:name
                                 look:(slim_push_button){.icon = icons[i], .emphasis = SLIM_EMPHASIS_OUTLINED, .role = SLIM_ROLE_ACTION, .size = SLIM_SIZE_MD}
                                  act:^(SlakPart *part) {
                                    (void)part;
                                    [self pressed:@(icons[i])];
                                  }];
        [self tip:made text:icon_says[i] shortcut:icon_chords[i]];
        [sizes addObject:made];
    }
    [self row:@"Sizes and icons" parts:sizes];
}

- (void)buildChoices {
    char name[40];
    NSMutableArray<SlakPart *> *toggles = [NSMutableArray array];
    static const char *const labels[] = {"Pin", "Wrap", "Mute"};
    static const char *const icons[] = {"pin", "list", "bell"};
    static NSString *const says[] = {@"Keep this at the top", @"Wrap long lines", @"Mute its sounds"};
    for (int i = 0; i < DEMO_COUNT(labels); i++) {
        snprintf(name, sizeof name, "toggle%d", i);
        SlakPart *part = [self toggle:name
                                 look:(slim_push_button){.label = labels[i], .icon = icons[i], .emphasis = SLIM_EMPHASIS_OUTLINED, .role = SLIM_ROLE_ACTION, .size = SLIM_SIZE_MD}
                                  act:^(SlakPart *sender) {
                                    [self.kit note:[NSString stringWithFormat:@"%s is %s", labels[i], sender.on ? "on" : "off"]];
                                  }];
        part.on = i == 0;
        [self tip:part text:says[i] shortcut:i == 1 ? @"⌥Z" : nil];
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
        SlakPart *made = [self switchNamed:name
                                         look:looks[i]
                                          act:^(SlakPart *part) {
                                            [self.kit note:[NSString stringWithFormat:@"Switch %s is %s", label, part.on ? "on" : "off"]];
                                          }];
        [self tip:made
                 text:looks[i].tone ? [NSString stringWithFormat:@"A switch in %s's colour", looks[i].tone]
                                    : [NSString stringWithFormat:@"A switch of size %s", label]
             shortcut:nil];
        [switches addObject:made];
    }
    [self row:@"Toggles, switches" parts:[toggles arrayByAddingObjectsFromArray:switches]];

    static const slim_segment_icon glyphs[] = {{.name = "list"}, {.name = "layout-grid"}, {.name = "calendar"}};
    static const char *const bare[] = {NULL, NULL, NULL};
    static const slim_segment_icon beside[] = {{.name = "sun"}, {.name = "moon"}};
    static const char *const times[] = {"Light", "Dark"};
    DemoAct chosen = ^(SlakPart *part) {
      [self.kit note:[NSString stringWithFormat:@"Segment %d of %d", part.selected + 1, part.count]];
    };
    SlakPart *spans = [self segments:"spans"
                                look:(slim_segmented_control){.items = kSpans, .count = 4, .size = SLIM_SIZE_MD}
                            selected:1
                                 act:chosen];
    SlakPart *views = [self segments:"glyphs"
                                look:(slim_segmented_control){.items = bare, .icons = glyphs, .count = 3, .size = SLIM_SIZE_MD}
                            selected:0
                                 act:chosen];
    SlakPart *lights = [self segments:"beside"
                                 look:(slim_segmented_control){.items = times, .icons = beside, .count = 2, .size = SLIM_SIZE_SM}
                             selected:1
                                  act:chosen];
    [self tip:spans each:@[ @"Today", @"This week", @"This month", @"This year" ]];
    [self tip:views each:@[ @"As a list", @"As a grid", @"By date" ]];
    [self tip:lights each:@[ @"Dark ink on a light ground", @"Light ink on a dark ground" ]];
    [self row:@"Segments" parts:@[ spans, views, lights ]];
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
    [self tip:_view text:@"How the items are laid out" shortcut:nil];
    [self tip:actions text:@"What can be done with the document" shortcut:nil];
    [self tip:_page text:@"Go to a page" shortcut:@"⌥⌘G"];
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
    [self tip:_chip text:@"A file in the message" shortcut:nil];
    [self tip:_remove text:@"Remove it" shortcut:@"⌫"];
    [self tip:_count text:@"How often a button of this pane was pressed" shortcut:nil];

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
    for (int i = 0; i < (int)badges.count; i++) {
        const BOOL role = i < DEMO_COUNT(kRoles);
        [self tip:badges[(NSUInteger)i]
                 text:role ? [NSString stringWithFormat:@"A badge in %s's colour", kRoles[i]]
                           : [NSString stringWithFormat:@"A badge of size %s", kSizes[SLIM_SIZE_XS + i - DEMO_COUNT(kRoles)]]
             shortcut:nil];
    }
}

#pragma mark - Tooltips

/* A popup button for one of the kit's tooltip choices: it shows what the kit
 * has, and a pick changes it for every pane. */
- (SlakPart *)setting:(const char *)name
               labels:(const char *const *)labels
               values:(const double *)values
                count:(int)count
                  get:(DemoGet)get
                  set:(DemoSet)set
                 says:(NSString *)says {
    DemoKit *kit = self.kit;
    int (^chosen)(void) = ^{
      for (int i = 0; i < count; i++) {
          if (values[i] == get(kit.tooltipChoices)) {
              return i;
          }
      }
      return 0;
    };
    SlakPart *part = [self popup:name
                          labels:labels
                           count:count
                           value:^{ return @(labels[chosen()]); }
                            menu:^{
                              return [self choices:labels
                                             count:count
                                           checked:chosen()
                                              pick:^(SlakMenu *menu) {
                                                slak_tooltip_choices c = kit.tooltipChoices;
                                                set(&c, values[menu.pickedEntry]);
                                                [self choose:c];
                                                [kit note:[NSString stringWithFormat:@"%@: %s", says, menu.pickedItem->label]];
                                              }];
                            }];
    [self tip:part text:says shortcut:nil];
    return part;
}

- (void)choose:(slak_tooltip_choices)choices {
    self.kit.tooltipChoices = choices;
    _focus.on = choices.on_focus;
    _arrow.on = choices.place.arrow;
    for (SlakPart *part in self.surface.parts) {
        if (part.kind == SlakPartPopup) {
            [self.surface remeasure:part];
        }
    }
    [self enableSettings];
    [self.surface refresh];
}

/* A setting that would do nothing is disabled: one at the pointer has no side
 * to be placed along, and one that comes at once takes no time. Publish always
 * is. */
- (void)enableSettings {
    const slak_tooltip_choices c = self.kit.tooltipChoices;
    const BOOL on = _master.on;
    _publish.enabled = NO;
    _align.enabled = _distance.enabled = _arrow.enabled = on && c.place.side != SLIM_SIDE_NONE;
    _arrival.enabled = on && c.arrival != SLAK_TOOLTIP_CUT;
    _departure.enabled = on && c.departure != SLAK_TOOLTIP_CUT;
}

/* What Stop does takes a while, and says so over the button until it is done,
 * whatever the pointer does meanwhile. */
- (void)stop {
    const int now = ++_stops;
    SlakPart *stop = _stop;
    slim_ui *ui = self.kit.ui;
    stop.pinnedTooltip = [SlakTooltip tooltipWithText:@"Stopping…" shortcut:nil ui:ui];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 1500 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
      if (now == self->_stops && stop.pinnedTooltip) {
          stop.pinnedTooltip = [SlakTooltip tooltipWithText:@"Stopped" shortcut:nil ui:ui];
      }
    });
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 2500 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
      if (now == self->_stops) {
          stop.pinnedTooltip = nil;
      }
    });
}

- (void)buildTooltips {
    DemoKit *kit = self.kit;
    _stop = [self button:"stop"
                    look:(slim_push_button){.label = "Stop", .emphasis = SLIM_EMPHASIS_OUTLINED, .role = SLIM_ROLE_DANGER, .size = SLIM_SIZE_MD}
                     act:^(SlakPart *part) {
                       (void)part;
                       [self stop];
                     }];
    [self tip:_stop text:@"Press it for a report that stays" shortcut:nil];
    _publish = [self button:"publish"
                       look:(slim_push_button){.label = "Publish", .emphasis = SLIM_EMPHASIS_FILLED, .role = SLIM_ROLE_ACTION, .size = SLIM_SIZE_MD}
                        act:^(SlakPart *part) {
                          (void)part;
                        }];
    [self tip:_publish text:@"Nothing to publish yet" shortcut:nil];
    SlakPart *(^label)(const char *, NSString *) = ^(const char *name, NSString *text) {
      return [self text:name size:12 weight:400 ink:DEMO_MUTED value:^{ return text; }];
    };

    SlakPart *delay = [self setting:"delay" labels:kDelays values:kDelayValues count:DEMO_COUNT(kDelays)
        get:^(slak_tooltip_choices c) { return c.delay_ms; }
        set:^(slak_tooltip_choices *c, double value) { c->delay_ms = value; }
        says:@"How long the pointer rests first"];
    _focus = [self switchNamed:"focus"
                                   look:(slim_switch){.label = "On focus", .size = SLIM_SIZE_MD, .on = kit.tooltipChoices.on_focus}
                                    act:^(SlakPart *part) {
                                      slak_tooltip_choices c = kit.tooltipChoices;
                                      c.on_focus = part.on;
                                      [self choose:c];
                                      [kit note:part.on ? @"Tab opens a tooltip, at once" : @"Tab opens no tooltip"];
                                    }];
    [self tip:_focus text:@"The keyboard's focus opens one, at once" shortcut:@"⇥"];
    [self row:@"Tooltips" parts:@[ _stop, _publish, label("delaylabel", @"Open after"), delay, _focus ]];

    SlakPart *place = [self setting:"place" labels:kPlaces values:kPlaceValues count:DEMO_COUNT(kPlaces)
        get:^(slak_tooltip_choices c) { return (double)c.place.side; }
        set:^(slak_tooltip_choices *c, double value) { c->place.side = (slim_side)value; }
        says:@"Where they stand"];
    _align = [self setting:"align" labels:kAligns values:kAlignValues count:DEMO_COUNT(kAligns)
        get:^(slak_tooltip_choices c) { return (double)c.place.align; }
        set:^(slak_tooltip_choices *c, double value) { c->place.align = (slak_tooltip_align)value; }
        says:@"Where along the control's edge"];
    _distance = [self setting:"distance" labels:kDistances values:kDistanceValues count:DEMO_COUNT(kDistances)
        get:^(slak_tooltip_choices c) { return (double)c.place.distance; }
        set:^(slak_tooltip_choices *c, double value) { c->place.distance = (float)value; }
        says:@"How far from the control"];
    _arrow = [self switchNamed:"arrow"
                          look:(slim_switch){.label = "Arrow", .size = SLIM_SIZE_MD, .on = kit.tooltipChoices.place.arrow}
                           act:^(SlakPart *part) {
                             slak_tooltip_choices c = kit.tooltipChoices;
                             c.place.arrow = part.on;
                             [self choose:c];
                             [kit note:part.on ? @"They point at the control" : @"They have no arrow"];
                           }];
    [self tip:_arrow text:@"Points at the control" shortcut:nil];
    [self row:@"They stand" parts:@[ place, _align, _distance, _arrow ]];

    SlakPart *comes = [self setting:"comes" labels:kMotions values:kMotionValues count:DEMO_COUNT(kMotions)
        get:^(slak_tooltip_choices c) { return (double)c.arrival; }
        set:^(slak_tooltip_choices *c, double value) { c->arrival = (slak_tooltip_motion)value; }
        says:@"How they come"];
    _arrival = [self setting:"arrival" labels:kTimes values:kTimeValues count:DEMO_COUNT(kTimes)
        get:^(slak_tooltip_choices c) { return c.arrival_ms; }
        set:^(slak_tooltip_choices *c, double value) { c->arrival_ms = value; }
        says:@"How long coming takes"];
    SlakPart *stays = [self setting:"stays" labels:kStays values:kStayValues count:DEMO_COUNT(kStays)
        get:^(slak_tooltip_choices c) { return c.linger_ms; }
        set:^(slak_tooltip_choices *c, double value) { c->linger_ms = value; }
        says:@"How long they stay once the pointer has left"];
    SlakPart *goes = [self setting:"goes" labels:kMotions values:kMotionValues count:DEMO_COUNT(kMotions)
        get:^(slak_tooltip_choices c) { return (double)c.departure; }
        set:^(slak_tooltip_choices *c, double value) { c->departure = (slak_tooltip_motion)value; }
        says:@"How they go"];
    _departure = [self setting:"departure" labels:kTimes values:kTimeValues count:DEMO_COUNT(kTimes)
        get:^(slak_tooltip_choices c) { return c.departure_ms; }
        set:^(slak_tooltip_choices *c, double value) { c->departure_ms = value; }
        says:@"How long going takes"];
    [self row:@"They come"
        parts:@[ comes, _arrival, label("stayslabel", @"stay"), stays, label("goeslabel", @"and go"), goes, _departure ]];
}

- (void)layOut:(CGSize)size {
    const float left = 140, gap = 10, right = (float)size.width - 24;
    [self.surface movePart:_master to:(slim_point){roundf(right - _master.box.w), 24}];
    float y = 84;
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
            y = roundf(y + tall + 10);
            from = to;
        }
    }
    slim_chip c = [self removable];
    slim_rect cross = slim_chip_remove_box(self.kit.ui, _chip.origin, &c);
    [self.surface movePart:_remove to:(slim_point){cross.x, cross.y}];
}

@end
