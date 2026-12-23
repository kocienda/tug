/*
 * icons.m — every icon slim has, in a list whose rows are ten icons each.
 *
 * An icon is a shape in the display list, stroked at whatever width is asked
 * for, and a system symbol is asked of the running system as it is drawn. The
 * grid is one slak list, so of its rows only those near what is seen are drawn,
 * and each icon is a cell of its row with a tooltip of its own: its name, which
 * the grid has no room for when it is long.
 */
#import "panes.h"

static const float kCell = 82, kRowHeight = 78, kTop = 148;
enum { kColumns = 10 };
static const char *const kSources[] = {"Lucide", "SF Symbols"};
static const char *const kStrokes[] = {"1", "1.5", "2", "3"};
static const float kStrokeWidths[] = {1, 1.5f, 2, 3};

static const char *const kSymbols[] = {
    "square.and.arrow.up", "folder", "folder.badge.plus", "paperplane", "tray", "tray.full", "archivebox", "doc",
    "doc.text", "calendar", "book", "bookmark", "link", "person", "person.2", "sun.max", "moon", "cloud", "cloud.rain",
    "snowflake", "flame", "bolt", "star", "star.fill", "heart", "heart.fill", "flag", "bell", "bell.badge", "tag",
    "camera", "photo", "phone", "envelope", "gear", "gearshape", "scissors", "paintbrush", "hammer", "wrench", "printer",
    "display", "desktopcomputer", "laptopcomputer", "keyboard", "headphones", "speaker.wave.2", "mic", "play", "pause",
    "shuffle", "repeat", "magnifyingglass", "eye", "lock", "key", "pin", "map", "airplane", "car", "bus", "tram",
    "bicycle", "leaf", "ladybug", "ant", "hare", "tortoise", "pawprint", "cup.and.saucer", "gift", "cart", "creditcard",
    "chart.bar", "chart.pie", "clock", "alarm", "timer", "gamecontroller", "trash"};

@interface DemoIconsPane () <SlakListDelegate, SlakListDataSource>
@end

@implementation DemoIconsPane {
    /* Every icon under its first name, and the names shown. */
    NSArray<NSString *> *_lucide, *_symbols, *_names;
    BOOL _system;
    float _stroke;
    int _picked;
    SlakContainer *_grid;
    SlakSurface *_gridSurface;
    SlakPart *_list, *_filter, *_source, *_strokeLabel, *_width, *_count, *_preview;
    NSScrollView *_scroll;
    DemoScroller *_scroller;
}

- (instancetype)initWithKit:(DemoKit *)kit {
    if ((self = [super initWithKit:kit
                              name:"icons"
                             title:@"Icons"
                              hint:@"Click an icon to copy its name. The stroke is set in the icon's own units and redrawn from its path."])) {
        _stroke = SLIM_ICON_STROKE;
        NSMutableIndexSet *seen = [NSMutableIndexSet indexSet];
        NSMutableArray<NSString *> *names = [NSMutableArray array];
        for (size_t i = 0; i < slim_icon_name_count; i++) {
            /* Two names can share a shape, a retired one and its successor. */
            if (![seen containsIndex:slim_icon_names[i].shape]) {
                [seen addIndex:slim_icon_names[i].shape];
                [names addObject:@(slim_icon_names[i].name)];
            }
        }
        _lucide = _names = names;
        NSMutableArray<NSString *> *symbols = [NSMutableArray array];
        for (int i = 0; i < DEMO_COUNT(kSymbols); i++) {
            [symbols addObject:@(kSymbols[i])];
        }
        _symbols = symbols;
        [self buildGrid];
        [self buildControls];
        SlakSurface *surface = self.surface;
        surface.layout = ^(SlakSurface *s, CGSize size) {
          (void)s, (void)size;
          float x = [self line:@[ self->_filter, self->_source, self->_strokeLabel, self->_width ] at:(slim_point){24, 92} gap:14 height:32];
          [self line:@[ self->_count ] at:(slim_point){x, 92} gap:0 height:32];
          [self.surface movePart:self->_preview to:(slim_point){(float)size.width - 24 - self->_preview.box.w, 20}];
        };
        self.view.onLayout = ^(NSSize size) {
          CGFloat height = MAX(60, size.height - kTop - 12);
          self->_scroll.frame = NSMakeRect(24, kTop, kCell * kColumns, height);
          self->_scroller.view.frame = NSMakeRect(24 + kCell * kColumns, kTop, 12, height);
          [self sizeGrid];
        };
    }
    return self;
}

- (NSArray<SlakView *> *)slakViews {
    return @[ self.container.slakView, _grid.slakView ];
}

- (void)themeChanged {
    [super themeChanged];
    [self dress:_gridSurface ground:DEMO_GROUND];
    [_scroller.view update];
}

- (void)icon:(NSString *)name in:(slim_rect)box list:(slim_display_list *)list id:(slim_id)itemId ink:(slim_color)ink {
    if (_system) {
        slim_rect room = {box.x - box.w * (SLIM_SYMBOL_BOX - 1) / 2, box.y - box.h * (SLIM_SYMBOL_BOX - 1) / 2,
                          box.w * SLIM_SYMBOL_BOX, box.h * SLIM_SYMBOL_BOX};
        slim_dl_symbol(list, itemId, room, name.UTF8String, box.w * SLIM_SYMBOL_SIZE, SLIM_SYMBOL_WEIGHT, ink);
    } else {
        slim_dl_icon(list, itemId, box, name.UTF8String, _stroke, ink);
    }
}

- (void)buildGrid {
    SlakView *view = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, kCell * kColumns, 400)];
    view.residentMargin = 400;
    _grid = [[SlakContainer alloc] initWithSlakView:view];
    _gridSurface = [[SlakSurface alloc] initWithView:view root:[self idOf:"grid"]];
    _scroll = [[NSScrollView alloc] initWithFrame:NSMakeRect(0, 0, kCell * kColumns, 400)];
    _scroller = [[DemoScroller alloc] initWithKit:self.kit scroll:_scroll];
    _scroll.documentView = _grid;
    [self.view addSubview:_scroll];
    [self.view addSubview:_scroller.view];
    DemoKit *kit = self.kit;
    SlakSurface *surface = _gridSurface;
    _list = [surface
        addListWithId:[self idOf:"list"]
                   at:(slim_point){0, 0}
                width:kCell * kColumns
                 draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                   slim_rect box = {origin.x, origin.y, kCell * kColumns, kRowHeight};
                   slim_color clear = {0};
                   slim_quad whole = {.rect = box, .fill = clear, .fill_end = clear};
                   slim_dl_quad(list, itemId, &whole);
                   for (int c = 0; c < kColumns && look.row >= 0; c++) {
                       int i = look.row * kColumns + c;
                       if (i >= (int)self->_names.count) {
                           break;
                       }
                       slim_id cell = slim_id_index(itemId, (uint32_t)c);
                       slim_rect at = {box.x + (float)c * kCell, box.y, kCell, kRowHeight};
                       if (i == self->_picked) {
                           slim_color wash = [kit color:"tugx-list-row-selected-bg"];
                           slim_quad q = {.rect = {at.x + 3, at.y + 3, at.w - 6, at.h - 6}, .radii = slim_radius(8), .fill = wash, .fill_end = wash};
                           slim_dl_quad(list, cell, &q);
                       }
                       NSString *name = self->_names[(NSUInteger)i];
                       [self icon:name
                               in:(slim_rect){at.x + kCell / 2 - 13, at.y + 15, 26, 26}
                             list:list
                               id:slim_id_child(cell, "icon")
                              ink:[kit color:DEMO_INK]];
                       slim_text_metrics m = kit.ui->measurer->measure(kit.ui->measurer->ctx, DEMO_FAMILY, 10, 400, 0, name.UTF8String);
                       float width = fminf(ceilf(m.width), kCell - 10);
                       demo_text(list, kit.ui, slim_id_child(cell, "name"),
                                 (slim_point){at.x + roundf((kCell - width) / 2), at.y + 52}, 10, 400, [kit color:DEMO_MUTED],
                                 name.UTF8String, width);
                   }
                   return box;
                 }];
    _list.rowHeight = kRowHeight;
    _list.delegate = self;
    _list.dataSource = self;
    _list.target = self;
    _list.action = @selector(gridClicked:);
    SlakPart *rows = _list;
    rows.tooltipColumns = kColumns;
    rows.tooltipAt = ^SlakTooltip *(SlakPart *list, int index) {
      (void)list;
      if (index >= (int)self->_names.count) {
          return nil;
      }
      return [SlakTooltip tooltipWithText:self->_names[(NSUInteger)index] shortcut:nil ui:kit.ui];
    };
}

- (void)buildControls {
    _filter = [self field:"filter" width:200 look:(slim_text_field){.size = SLIM_SIZE_MD}];
    _filter.placeholder = @"Find an icon";
    _source = [self segments:"source"
                        look:(slim_segmented_control){.items = kSources, .count = 2, .size = SLIM_SIZE_MD}
                    selected:0
                         act:^(SlakPart *part) {
                           self->_system = part.selected == 1;
                           self->_width.enabled = !self->_system;
                           [self showNames];
                         }];
    _strokeLabel = [self text:"strokelabel" size:13 weight:400 ink:DEMO_MUTED value:^{ return @"Stroke"; }];
    _width = [self segments:"width"
                       look:(slim_segmented_control){.items = kStrokes, .count = 4, .size = SLIM_SIZE_MD}
                   selected:2
                        act:^(SlakPart *part) {
                          self->_stroke = kStrokeWidths[part.selected];
                          [self->_grid.slakView update];
                          [self.surface remeasure:self->_preview];
                        }];
    _count = [self badge:"count"
                    look:(slim_badge){.emphasis = SLIM_EMPHASIS_TINTED, .role = SLIM_ROLE_DATA, .size = SLIM_SIZE_MD}
                   value:^{ return [NSString stringWithFormat:@"%d", (int)self->_names.count]; }];
    DemoKit *kit = self.kit;
    _preview = [self.surface addPart:SlakPartShown
                                  id:[self idOf:"preview"]
                                  at:(slim_point){0, 0}
                                draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                                  (void)look;
                                  if (self->_picked >= 0 && self->_picked < (int)self->_names.count) {
                                      [self icon:self->_names[(NSUInteger)self->_picked]
                                              in:(slim_rect){origin.x + 6, origin.y + 6, 48, 48}
                                            list:list
                                              id:itemId
                                             ink:[kit color:DEMO_ACCENT]];
                                  }
                                  return (slim_rect){origin.x, origin.y, 60, 60};
                                }];
}

- (void)sizeGrid {
    [_grid setFrameSize:NSMakeSize(kCell * kColumns, MAX(_list.box.h, _scroll.contentSize.height))];
    [_scroller place];
}

/* The filter or the source changed: another set of names, loaded afresh. */
- (void)showNames {
    NSString *text = _filter.stringValue;
    NSArray<NSString *> *from = _system ? _symbols : _lucide;
    _names = !text.length ? from : [from filteredArrayUsingPredicate:[NSPredicate predicateWithFormat:@"SELF CONTAINS[cd] %@", text]];
    _picked = 0;
    _list.selected = -1;
    [_list reloadData];
    [self sizeGrid];
    [_scroll.contentView scrollToPoint:NSZeroPoint];
    [_scroll reflectScrolledClipView:_scroll.contentView];
    [_grid.slakView update];
    [self.surface remeasure:_count];
    [self.surface remeasure:_preview];
    [self.surface refresh];
}

- (void)slakFieldDidChange:(SlakPart *)field {
    if (field == _filter) {
        [self showNames];
    }
}

- (int)numberOfRowsInSlakList:(SlakPart *)list {
    (void)list;
    return ((int)_names.count + kColumns - 1) / kColumns;
}

- (void)pick:(int)index {
    if (index < 0 || index >= (int)_names.count) {
        return;
    }
    _picked = index;
    [_grid.slakView update];
    [self.surface remeasure:_preview];
}

/* The keys move down the column the pick is in. */
- (void)slakListSelectionDidChange:(NSNotification *)notification {
    (void)notification;
    if (_list.selected >= 0 && NSApp.currentEvent.type == NSEventTypeKeyDown) {
        [self pick:MIN(_list.selected * kColumns + _picked % kColumns, (int)_names.count - 1)];
    }
}

- (void)gridClicked:(SlakPart *)list {
    if (list.clickedRow < 0) {
        return;
    }
    NSPoint p = [_grid convertPoint:NSApp.currentEvent.locationInWindow fromView:nil];
    int index = list.clickedRow * kColumns + MIN(kColumns - 1, MAX(0, (int)(p.x / kCell)));
    if (index >= (int)_names.count) {
        return;
    }
    [self pick:index];
    NSPasteboard *board = NSPasteboard.generalPasteboard;
    [board clearContents];
    [board setString:_names[(NSUInteger)index] forType:NSPasteboardTypeString];
    [self.kit note:[NSString stringWithFormat:@"Copied “%@”", _names[(NSUInteger)index]]];
}

@end
