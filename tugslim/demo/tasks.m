/*
 * tasks.m — five hundred tasks in a slak list, and the one selected beside it.
 *
 * AppKit scrolls the list, with its momentum and its rubber band, and slak
 * holds layers only for the rows near what is seen. A row is two heights, by
 * whether its note shows. Rows arrive, leave and move by the table's own
 * verbs, in whichever of its effects is chosen; the filter is two of them in
 * one pair, so the rows that stay keep their layers. A double click renames a
 * task in its row, and the same title can be typed in the panel at the right,
 * which the row follows letter by letter.
 *
 * A title too long for its row is cut off there and whole in the row's tooltip,
 * which no other row has. The heading of the panel has a block of facts: what the
 * task is, how it stands, and the files it touched.
 */
#import "panes.h"

static const float kListWidth = 480, kListTop = 128, kGapBelow = 16;

static const char *const kVerbs[] = {"Draft",  "Review", "Ship",   "Measure", "Paint",   "Rewrite", "Test",
                                     "Sketch", "Tune",   "Repair", "Name",    "Retire",  "Compare", "Record",
                                     "Sort",   "Trace",  "Unpack", "Polish",  "Explain", "Archive"};
static const char *const kNouns[] = {"the release notes",  "the menu's shadow",  "a text field",      "the scroller",
                                     "the icon table",     "the glyph atlas",    "a list of names",   "the focus ring",
                                     "the canvas grid",    "the theme tokens",   "a popup button",    "the row animation",
                                     "the layout pass",    "the display list",   "a rounded corner",  "the key-view loop",
                                     "the caret",          "the field editor",   "a drop shadow",     "the type-select search",
                                     "the segmented control", "the oracle's report", "a submenu",     "the resize path",
                                     "the pixel test"};
static const char *const kNotes[] = {"Waiting on the lab", "Due on Friday", "Half done", "Needs a second pair of eyes"};
static const char *const kPriorities[] = {"Low", "Normal", "High"};
/* What makes one title in nine too long for its row. */
static const char kLong[] = " before the next release, and write down what each of the three systems did";
static const slim_tooltip_file kFiles[] = {{SLIM_FILE_CHANGED, "tugslim/slak/SlakSurface.m", 41, 12},
                                           {SLIM_FILE_NEW, "tugslim/slak/SlakTooltip.m", 512, 0},
                                           {SLIM_FILE_DELETED, "tugslim/demo/old.m", 0, 208},
                                           {SLIM_FILE_CHANGED, "tugslim/core/slim.h", 7, 0},
                                           {SLIM_FILE_CHANGED, "Justfile", 3, 9}};
static const char *const kEffects[] = {"Fade",       "Gap",       "Slide up", "Slide down",
                                       "Slide left", "Slide right", "None"};
static const SlakRowAnimation kEffectValues[] = {SlakRowAnimationFade,      SlakRowAnimationGap,
                                                 SlakRowAnimationSlideUp,   SlakRowAnimationSlideDown,
                                                 SlakRowAnimationSlideLeft, SlakRowAnimationSlideRight,
                                                 SlakRowAnimationNone};

@interface DemoTask : NSObject
@property(nonatomic) int number;
@property(nonatomic, copy) NSString *title;
@property(nonatomic, copy, nullable) NSString *note;
@property(nonatomic) BOOL done;
@property(nonatomic) int priority;
@end

@implementation DemoTask
@end

@interface DemoTasksPane () <SlakListDelegate, SlakListDataSource>
@end

@implementation DemoTasksPane {
    /* Every task, and those the filter lets through, in the same order. */
    NSMutableArray<DemoTask *> *_all, *_rows;
    int _made, _effect;
    BOOL _notes;
    float _heights[2];
    /* The panel's width as the heading was last cut to it. */
    float _headingWidth;

    SlakContainer *_listContainer;
    SlakSurface *_listSurface;
    SlakPart *_list, *_rename;
    NSScrollView *_scroll;
    DemoScroller *_scroller;

    SlakPart *_filter, *_add, *_effectPopup, *_effectLabel, *_notesSwitch, *_shown;
    SlakPart *_heading, *_state, *_level, *_titleLabel, *_title, *_priorityLabel, *_priority, *_done;
    SlakPart *_up, *_down, *_copy, *_delete, *_held, *_tips;
    /* The task the panel shows, nil for none. */
    DemoTask *_task;
}

- (instancetype)initWithKit:(DemoKit *)kit {
    if ((self = [super initWithKit:kit
                              name:"tasks"
                             title:@"Tasks"
                              hint:@"Scroll, type a name to jump to it, double-click to rename, right-click for a menu."])) {
        _all = [NSMutableArray array];
        for (int i = 0; i < 500; i++) {
            DemoTask *task = [DemoTask new];
            task.number = i + 1;
            task.title = [NSString stringWithFormat:@"%s %s%s", kVerbs[(i * 7) % DEMO_COUNT(kVerbs)],
                                                    kNouns[(i * 7 / DEMO_COUNT(kVerbs) + i) % DEMO_COUNT(kNouns)],
                                                    i % 9 == 4 ? kLong : ""];
            task.note = i % 3 == 1 ? @(kNotes[i / 3 % DEMO_COUNT(kNotes)]) : nil;
            task.priority = i % 11 == 4 ? 2 : i % 5 == 3 ? 0 : 1;
            task.done = i % 7 == 2;
            [_all addObject:task];
        }
        _rows = [_all mutableCopy];
        _notes = YES;
        [self measureRows];
        [self buildList];
        [self buildControls];
        SlakSurface *surface = self.surface;
        surface.layout = ^(SlakSurface *s, CGSize size) {
          (void)s;
          [self layOut:size];
        };
        self.view.onLayout = ^(NSSize size) {
          [self placeList:size];
        };
        [self showTask];
    }
    return self;
}

- (NSArray<SlakView *> *)slakViews {
    return @[ self.container.slakView, _listContainer.slakView ];
}

- (NSView *)firstView {
    return _listContainer.slakView;
}

- (void)themeChanged {
    [super themeChanged];
    [self measureRows];
    [self dress:_listSurface ground:DEMO_GROUND];
    [_scroller.view update];
}

#pragma mark - The list

- (slim_list_row)rowOf:(DemoTask *)task {
    return (slim_list_row){.title = task.title.UTF8String,
                           .subtitle = _notes ? task.note.UTF8String : NULL,
                           .icon = task.done ? "circle-check" : "circle",
                           .variant = SLIM_LIST_ROW_FLUSH};
}

/* The two heights a row can have, by drawing one of each. */
- (void)measureRows {
    slim_display_list scratch;
    slim_dl_init(&scratch);
    slim_list_row row = {.title = "x", .icon = "circle", .variant = SLIM_LIST_ROW_FLUSH};
    _heights[0] = slim_list_row_draw(&scratch, self.kit.ui, self.root, (slim_point){0, 0}, kListWidth, &row).h;
    row.subtitle = "x";
    _heights[1] = slim_list_row_draw(&scratch, self.kit.ui, self.root, (slim_point){0, 0}, kListWidth, &row).h;
    slim_dl_free(&scratch);
}

- (slim_rect)drawRow:(slim_display_list *)list id:(slim_id)itemId at:(slim_point)origin look:(SlakLook)look {
    slim_ui *ui = self.kit.ui;
    if (look.row < 0 || look.row >= (int)_rows.count) {
        return (slim_rect){origin.x, origin.y, kListWidth, _heights[0]};
    }
    DemoTask *task = _rows[(NSUInteger)look.row];
    slim_list_row row = [self rowOf:task];
    row.trail = 12;
    row.selected = look.selected >= 0;
    row.pointer = look.pointer;
    if (_rename && _rename.row == look.row) {
        row.title = "";
    }
    slim_badge high = {.label = "High", .emphasis = SLIM_EMPHASIS_TINTED, .role = SLIM_ROLE_DANGER, .size = SLIM_SIZE_XS};
    slim_id badgeId = slim_id_child(itemId, "high");
    slim_rect b = {0};
    if (task.priority == 2) {
        /* Measured first, so it can stand against the right edge and the title
         * stop short of it. */
        slim_display_list scratch;
        slim_dl_init(&scratch);
        b = slim_badge_draw(&scratch, ui, badgeId, (slim_point){0, 0}, &high);
        slim_dl_free(&scratch);
        row.trail = b.w + 24;
    }
    slim_rect box = slim_list_row_draw(list, ui, itemId, origin, kListWidth, &row);
    if (task.priority == 2) {
        slim_badge_draw(list, ui, badgeId,
                        (slim_point){box.x + box.w - b.w - 12, roundf(box.y + (box.h - b.h) / 2)}, &high);
    }
    return box;
}

- (void)buildList {
    SlakView *view = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, kListWidth, 400)];
    /* Drawn a screen ahead, for a smooth glide. */
    view.residentMargin = 400;
    _listContainer = [[SlakContainer alloc] initWithSlakView:view];
    _listSurface = [[SlakSurface alloc] initWithView:view root:[self idOf:"listing"]];
    _scroll = [[NSScrollView alloc] initWithFrame:NSMakeRect(0, 0, kListWidth, 400)];
    _scroller = [[DemoScroller alloc] initWithKit:self.kit scroll:_scroll];
    _scroll.documentView = _listContainer;
    [self.view addSubview:_scroll];
    [self.view addSubview:_scroller.view];

    SlakSurface *surface = _listSurface;
    _list = [surface addListWithId:[self idOf:"list"]
                                     at:(slim_point){0, 0}
                                  width:kListWidth
                                   draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin,
                                                   SlakLook look) {
                                     return [self drawRow:list id:itemId at:origin look:look];
                                   }];
    _list.ownsSpaceBelow = YES;
    _list.delegate = self;
    _list.dataSource = self;
    _list.target = self;
    _list.doubleAction = @selector(rowDoubleClicked:);
    SlakPart *rows = _list;
    rows.tooltipOnlyWhenCutOff = YES;
    rows.tooltipAt = ^SlakTooltip *(SlakPart *list, int row) {
      (void)list;
      return [SlakTooltip tooltipWithText:self->_rows[(NSUInteger)row].title shortcut:nil ui:self.kit.ui];
    };

    /* The rename stands where the row's title is, in the title's type. */
    slim_text_field look;
    slim_list_row named = {.title = "", .icon = "circle", .variant = SLIM_LIST_ROW_FLUSH};
    slim_point offset = slim_list_row_title_field(self.kit.ui, &named, &look);
    _rename = [_listSurface addRowFieldWithId:[self idOf:"rename"]
                                         list:_list
                                       offset:offset
                                        width:kListWidth - offset.x - 70
                                           ui:self.kit.ui
                                         look:look];
    _rename.fieldDelegate = self;
    surface.menuFor = ^SlakMenu *(SlakSurface *s, SlakPart *part, int row) {
      (void)s;
      return part == self->_list && row >= 0 ? [self menuForRow:row] : nil;
    };
    DemoScroller *scroller = _scroller;
    scroller.moved = ^{
      [self counted];
    };
}

- (int)numberOfRowsInSlakList:(SlakPart *)list {
    (void)list;
    return (int)_rows.count;
}

- (float)slakList:(SlakPart *)list heightOfRow:(int)row {
    (void)list;
    return _heights[_notes && _rows[(NSUInteger)row].note ? 1 : 0];
}

- (NSString *)slakList:(SlakPart *)list typeSelectStringForRow:(int)row {
    (void)list;
    return _rows[(NSUInteger)row].title;
}

- (void)slakListSelectionDidChange:(NSNotification *)notification {
    (void)notification;
    [self showTask];
}

/* The list view fills the clip below a short list, so the space is its own. */
- (void)sizeList {
    [_listContainer setFrameSize:NSMakeSize(kListWidth, MAX(_list.box.h, _scroll.contentSize.height))];
    [_scroller place];
}

- (void)placeList:(NSSize)size {
    CGFloat height = MAX(60, size.height - kListTop - kGapBelow);
    _scroll.frame = NSMakeRect(24, kListTop, kListWidth, height);
    _scroller.view.frame = NSMakeRect(24 + kListWidth, kListTop, 12, height);
    [self sizeList];
}

#pragma mark - The rows changed

/* After any change of rows: the view's height, the panel, the counts. */
- (void)rowsChanged:(NSString *)said {
    [self sizeList];
    [self showTask];
    [self.kit note:said];
}

- (SlakRowAnimation)effect {
    return kEffectValues[_effect];
}

- (BOOL)endRename {
    return [_listSurface endEditing];
}

- (void)insert:(DemoTask *)task at:(int)row {
    DemoTask *before = row < (int)_rows.count ? _rows[(NSUInteger)row] : nil;
    NSUInteger place = before ? [_all indexOfObjectIdenticalTo:before] : _all.count;
    [_all insertObject:task atIndex:place];
    [_rows insertObject:task atIndex:(NSUInteger)row];
    [_list insertRowsAtIndexes:[NSIndexSet indexSetWithIndex:(NSUInteger)row] withAnimation:[self effect]];
    _list.selected = row;
    [_listSurface refresh];
    [self rowsChanged:[NSString stringWithFormat:@"Inserted row %d", row + 1]];
}

- (void)newTask {
    if (![self endRename]) {
        return;
    }
    DemoTask *task = [DemoTask new];
    task.number = (int)_all.count + 1;
    task.title = [NSString stringWithFormat:@"New task %d", ++_made];
    task.priority = 1;
    /* Above the selected one, or at the top of what is seen. */
    [self insert:task at:[self rowForInsert]];
}

- (int)rowForInsert {
    if (_list.selected >= 0) {
        return _list.selected;
    }
    CGFloat top = _scroll.contentView.bounds.origin.y;
    for (int i = 0; i < _list.count; i++) {
        if ([_listSurface boxOf:_list row:i].y >= top) {
            return i;
        }
    }
    return 0;
}

- (void)duplicateRow:(int)row {
    if (row < 0 || ![self endRename]) {
        return;
    }
    DemoTask *from = _rows[(NSUInteger)row], *task = [DemoTask new];
    task.number = (int)_all.count + 1;
    task.title = [from.title stringByAppendingString:@" copy"];
    task.note = from.note;
    task.priority = from.priority;
    [self insert:task at:row + 1];
}

- (void)deleteRow:(int)row {
    if (row < 0 || ![self endRename]) {
        return;
    }
    DemoTask *task = _rows[(NSUInteger)row];
    BOOL selected = _list.selected == row;
    [_all removeObjectIdenticalTo:task];
    [_rows removeObjectAtIndex:(NSUInteger)row];
    [_list removeRowsAtIndexes:[NSIndexSet indexSetWithIndex:(NSUInteger)row] withAnimation:[self effect]];
    if (selected && _rows.count) {
        _list.selected = MIN(row, (int)_rows.count - 1);
        [_listSurface refresh];
    }
    [self rowsChanged:[NSString stringWithFormat:@"Removed “%@”", task.title]];
}

- (void)moveRow:(int)from to:(int)to {
    if (from < 0 || to < 0 || to >= (int)_rows.count || from == to || ![self endRename]) {
        return;
    }
    DemoTask *task = _rows[(NSUInteger)from], *at = _rows[(NSUInteger)to];
    [_all removeObjectIdenticalTo:task];
    [_all insertObject:task atIndex:[_all indexOfObjectIdenticalTo:at] + (to > from ? 1 : 0)];
    [_rows removeObjectAtIndex:(NSUInteger)from];
    [_rows insertObject:task atIndex:(NSUInteger)to];
    [_list moveRowAtIndex:from toIndex:to];
    [self rowsChanged:[NSString stringWithFormat:@"Moved row %d to %d", from + 1, to + 1]];
}

- (void)redrawRow:(int)row {
    if (row >= 0) {
        [_list reloadRowsAtIndexes:[NSIndexSet indexSetWithIndex:(NSUInteger)row]];
    }
}

/* The rows the filter drops go and those it lets back in come, as one change;
 * the rows on both sides of it keep their layers. */
- (void)filterBy:(NSString *)text {
    if (![self endRename]) {
        return;
    }
    NSMutableArray<DemoTask *> *next = [NSMutableArray array];
    for (DemoTask *task in _all) {
        if (!text.length || [task.title localizedCaseInsensitiveContainsString:text]) {
            [next addObject:task];
        }
    }
    NSSet<DemoTask *> *stay = [NSSet setWithArray:next], *had = [NSSet setWithArray:_rows];
    NSIndexSet *gone = [_rows indexesOfObjectsPassingTest:^BOOL(DemoTask *task, NSUInteger i, BOOL *stop) {
      (void)i, (void)stop;
      return ![stay containsObject:task];
    }];
    NSIndexSet *came = [next indexesOfObjectsPassingTest:^BOOL(DemoTask *task, NSUInteger i, BOOL *stop) {
      (void)i, (void)stop;
      return ![had containsObject:task];
    }];
    if (gone.count || came.count) {
        [_list beginUpdates];
        [_rows removeObjectsAtIndexes:gone];
        [_list removeRowsAtIndexes:gone withAnimation:[self effect]];
        _rows = next;
        [_list insertRowsAtIndexes:came withAnimation:[self effect]];
        [_list endUpdates];
    }
    [self rowsChanged:[NSString stringWithFormat:@"Filter: rows gone %d, rows back %d", (int)gone.count,
                                                 (int)came.count]];
}

#pragma mark - A row's menu and its rename

- (SlakMenu *)menuForRow:(int)row {
    DemoTask *task = _rows[(NSUInteger)row];
    const slim_menu_item places[] = {{.label = "Top", .icon = "arrow-up", .disabled = row == 0},
                                     {.label = "Bottom", .icon = "arrow-down", .disabled = row == (int)_rows.count - 1}};
    const slim_menu placeMenu = DEMO_MENU(places);
    slim_menu_item levels[3];
    for (int i = 0; i < 3; i++) {
        levels[i] = (slim_menu_item){.label = kPriorities[i],
                                     .check = task.priority == i ? SLIM_MENU_CHECK_ON : SLIM_MENU_CHECK_OFF};
    }
    const slim_menu levelMenu = {levels, 3};
    const slim_menu_item items[] = {
        {.kind = SLIM_MENU_LABEL, .label = task.title.UTF8String},
        {.label = task.done ? "Mark as to do" : "Mark as done", .icon = "circle-check"},
        {.label = "Rename", .icon = "pencil"},
        {.label = "Duplicate", .icon = "copy", .shortcut = "⌘D"},
        {.kind = SLIM_MENU_SEPARATOR},
        {.label = "Priority", .icon = "flag", .submenu = &levelMenu},
        {.label = "Move to", .icon = "arrow-up-down", .submenu = &placeMenu},
        {.kind = SLIM_MENU_SEPARATOR},
        {.label = "Delete",
         .icon = "trash-2",
         .shortcut = task.priority == 2 ? NULL : "⌘⌫",
         .disabled = task.priority == 2,
         .reason = "High priority"},
    };
    return [self menu:DEMO_MENU(items)
                 pick:^(SlakMenu *menu) {
                   [self.kit note:[NSString stringWithFormat:@"Picked “%s”", menu.pickedItem->label]];
                   switch (menu.pickedEntry) {
                   case 1:
                       [self setDone:!task.done of:task];
                       break;
                   case 2:
                       [self renameRow:row];
                       break;
                   case 3:
                       [self duplicateRow:row];
                       break;
                   case 5:
                       [self setPriority:menu.pickedSubEntry of:task];
                       break;
                   case 6:
                       [self moveRow:row to:menu.pickedSubEntry == 0 ? 0 : (int)self->_rows.count - 1];
                       break;
                   case 8:
                       [self deleteRow:row];
                       break;
                   }
                 }];
}

- (void)rowDoubleClicked:(SlakPart *)list {
    [self renameRow:list.clickedRow];
}

- (void)renameRow:(int)row {
    if (row < 0 || ![self endRename]) {
        return;
    }
    _rename.stringValue = _rows[(NSUInteger)row].title;
    _rename.row = row;
    [_rename selectText:nil];
}

- (void)slakField:(SlakPart *)field didEndEditing:(NSTextMovement)movement {
    (void)movement;
    if (field != _rename) {
        return;
    }
    if (field.row >= 0) {
        DemoTask *task = _rows[(NSUInteger)field.row];
        if (field.stringValue.length) {
            task.title = field.stringValue;
        }
        [self.kit note:[NSString stringWithFormat:@"Renamed to “%@”", task.title]];
    }
    field.row = -1;
    [self showTask];
}

/* Escape drops a rename and clears the filter. */
- (BOOL)slakField:(SlakPart *)field textView:(NSTextView *)editor doCommandBySelector:(SEL)command {
    (void)editor;
    if (command != @selector(cancelOperation:)) {
        return NO;
    }
    if (field == _rename) {
        [field abortEditing];
        field.row = -1;
        [self.view.window makeFirstResponder:_listContainer.slakView];
        return YES;
    }
    if (field == _filter && field.stringValue.length) {
        field.stringValue = @"";
        [self filterBy:@""];
        return YES;
    }
    return NO;
}

- (void)slakFieldDidChange:(SlakPart *)field {
    if (field == _filter) {
        [self filterBy:field.stringValue];
    } else if (field == _title && _task) {
        _task.title = field.stringValue;
        [self redrawRow:_list.selected];
        [self.surface remeasure:_heading];
        [self tellFacts];
    }
}

#pragma mark - The controls and the panel

- (void)setDone:(BOOL)done of:(DemoTask *)task {
    task.done = done;
    [self redrawRow:(int)[_rows indexOfObjectIdenticalTo:task]];
    [self showTask];
}

- (void)setPriority:(int)priority of:(DemoTask *)task {
    task.priority = priority;
    [self redrawRow:(int)[_rows indexOfObjectIdenticalTo:task]];
    [self showTask];
}

- (void)buildControls {
    _filter = [self field:"filter" width:200 look:(slim_text_field){.size = SLIM_SIZE_MD}];
    _filter.placeholder = @"Filter tasks";
    _add = [self button:"add"
                   look:(slim_push_button){.label = "New", .icon = "plus", .emphasis = SLIM_EMPHASIS_FILLED, .role = SLIM_ROLE_ACCENT, .size = SLIM_SIZE_MD}
                    act:^(SlakPart *part) {
                      (void)part;
                      [self newTask];
                    }];
    _effectLabel = [self text:"effectlabel" size:13 weight:400 ink:DEMO_MUTED value:^{ return @"Rows arrive by"; }];
    _effectPopup = [self popup:"effect"
                        labels:kEffects
                         count:DEMO_COUNT(kEffects)
                         value:^{ return @(kEffects[self->_effect]); }
                          menu:^{
                            return [self choices:kEffects
                                           count:DEMO_COUNT(kEffects)
                                         checked:self->_effect
                                            pick:^(SlakMenu *menu) {
                                              self->_effect = menu.pickedEntry;
                                              [self.surface remeasure:self->_effectPopup];
                                            }];
                          }];
    _notesSwitch = [self switchNamed:"notes"
                                look:(slim_switch){.label = "Notes", .size = SLIM_SIZE_MD, .on = true}
                                 act:^(SlakPart *part) {
                                   self->_notes = part.on;
                                   NSIndexSet *every = [NSIndexSet indexSetWithIndexesInRange:NSMakeRange(0, self->_rows.count)];
                                   [self->_list reloadRowsAtIndexes:every];
                                   [self->_list noteHeightOfRowsWithIndexesChanged:every];
                                   [self rowsChanged:part.on ? @"Rows with a note are taller" : @"Every row is one line"];
                                 }];
    _shown = [self badge:"shown"
                    look:(slim_badge){.emphasis = SLIM_EMPHASIS_TINTED, .role = SLIM_ROLE_DATA, .size = SLIM_SIZE_MD}
                   value:^{
                     return [NSString stringWithFormat:@"%d of %d", (int)self->_rows.count, (int)self->_all.count];
                   }];

    DemoKit *kit = self.kit;
    _heading = [self.surface addPart:SlakPartShown
                                  id:[self idOf:"heading"]
                                  at:(slim_point){0, 0}
                                draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                                  (void)look;
                                  DemoTask *task = self->_task;
                                  return demo_text(list, kit.ui, itemId, origin, 18, 600,
                                                   [kit color:task ? DEMO_INK : DEMO_MUTED],
                                                   task ? task.title.UTF8String : "Nothing selected", [self panelWidth]);
                                }];
    _state = [self badge:"state"
                    look:(slim_badge){.emphasis = SLIM_EMPHASIS_FILLED, .role = SLIM_ROLE_ACTION, .size = SLIM_SIZE_SM}
                   value:^{ return !self->_task ? @"—" : self->_task.done ? @"Done" : @"To do"; }];
    _level = [self badge:"level"
                    look:(slim_badge){.icon = "flag", .emphasis = SLIM_EMPHASIS_OUTLINED, .role = SLIM_ROLE_AGENT, .size = SLIM_SIZE_SM}
                   value:^{ return self->_task ? @(kPriorities[self->_task.priority]) : @"—"; }];
    _titleLabel = [self text:"titlelabel" size:12 weight:500 ink:DEMO_MUTED value:^{ return @"Title"; }];
    _title = [self field:"title" width:300 look:(slim_text_field){.size = SLIM_SIZE_MD}];
    _priorityLabel = [self text:"prioritylabel" size:12 weight:500 ink:DEMO_MUTED value:^{ return @"Priority"; }];
    _priority = [self segments:"priority"
                          look:(slim_segmented_control){.items = kPriorities, .count = 3, .size = SLIM_SIZE_MD}
                      selected:-1
                           act:^(SlakPart *part) {
                             if (self->_task && part.selected >= 0) {
                                 [self setPriority:part.selected of:self->_task];
                             }
                           }];
    _done = [self switchNamed:"done"
                         look:(slim_switch){.label = "Done", .size = SLIM_SIZE_MD, .tone = "success"}
                          act:^(SlakPart *part) {
                            if (self->_task) {
                                [self setDone:part.on of:self->_task];
                            }
                          }];
    slim_push_button plain = {.emphasis = SLIM_EMPHASIS_OUTLINED, .role = SLIM_ROLE_ACTION, .size = SLIM_SIZE_SM};
    slim_push_button look = plain;
    look.icon = "arrow-up";
    _up = [self button:"up"
                  look:look
                   act:^(SlakPart *part) {
                     (void)part;
                     [self moveUp];
                   }];
    look.icon = "arrow-down";
    _down = [self button:"down"
                    look:look
                     act:^(SlakPart *part) {
                       (void)part;
                       [self moveDown];
                     }];
    look.icon = "copy";
    look.label = "Duplicate";
    _copy = [self button:"copy"
                    look:look
                     act:^(SlakPart *part) {
                       (void)part;
                       [self duplicateTask];
                     }];
    look.icon = "trash-2";
    look.label = "Delete";
    look.role = SLIM_ROLE_DANGER;
    _delete = [self button:"delete"
                      look:look
                       act:^(SlakPart *part) {
                         (void)part;
                         [self deleteTask];
                       }];
    _held = [self text:"held" size:12 weight:400 ink:DEMO_MUTED value:^{
      return [NSString stringWithFormat:@"%d of %d rows hold a layer", (int)self->_listContainer.slakView.rowItems.count,
                                        self->_list.count];
    }];
    _tips = [self text:"tips" size:12 weight:400 ink:DEMO_MUTED value:^{
      return @"⌘N new · ⌘D duplicate · ⌘⌫ delete · ⌥⌘↑ ⌥⌘↓ move";
    }];
}

- (float)panelX {
    return 24 + kListWidth + 12 + 24;
}

- (float)panelWidth {
    return MAX(120, (float)self.view.bounds.size.width - [self panelX] - 24);
}

- (void)layOut:(CGSize)size {
    float x = [self line:@[ _filter, _add ] at:(slim_point){24, 84} gap:12 height:32];
    [self line:@[ _notesSwitch, _shown ] at:(slim_point){x + 8, 84} gap:20 height:32];
    float px = [self panelX], y = kListTop + 4;
    [self line:@[ _effectLabel, _effectPopup ] at:(slim_point){px, 84} gap:10 height:32];
    [self.surface movePart:_heading to:(slim_point){px, y}];
    [self line:@[ _state, _level ] at:(slim_point){px, y + 34} gap:8 height:24];
    [self.surface movePart:_titleLabel to:(slim_point){px, y + 78}];
    [self.surface movePart:_title to:(slim_point){px, y + 98}];
    _title.fieldWidth = [self panelWidth];
    if (_headingWidth != [self panelWidth]) {
        _headingWidth = [self panelWidth];
        [self.surface remeasure:_heading];
    }
    [self.surface movePart:_priorityLabel to:(slim_point){px, y + 146}];
    [self line:@[ _priority, _done ] at:(slim_point){px, y + 164} gap:20 height:32];
    [self line:@[ _up, _down, _copy, _delete ] at:(slim_point){px, y + 216} gap:8 height:28];
    [self.surface movePart:_held to:(slim_point){px, (float)size.height - 54}];
    [self.surface movePart:_tips to:(slim_point){px, (float)size.height - 34}];
}

- (void)counted {
    if (_held) {
        [self.surface remeasure:_held];
    }
}

- (void)tellFacts {
    DemoTask *task = _task;
    if (!task) {
        _heading.tooltip = nil;
        return;
    }
    char state[64], number[32], summary[64];
    snprintf(state, sizeof state, "%s · %s priority%s%s", task.done ? "Done" : "To do", kPriorities[task.priority],
             task.note ? " · " : "", task.note ? task.note.UTF8String : "");
    snprintf(number, sizeof number, "task-%04d", task.number);
    const int first = task.number % 3, count = 3;
    int added = 0, removed = 0;
    for (int i = first; i < first + count; i++) {
        added += kFiles[i].added;
        removed += kFiles[i].removed;
    }
    snprintf(summary, sizeof summary, "%d files changed, +%d −%d", count + task.number % 4, added, removed);
    const slim_fact facts[] = {
        {.kind = SLIM_FACT_TITLE, .text = task.title.UTF8String},
        {.kind = SLIM_FACT_SECONDARY, .text = state},
        {.kind = SLIM_FACT_MONO, .text = number},
        {.kind = SLIM_FACT_SUMMARY, .text = summary},
        {.kind = SLIM_FACT_FILES, .files = kFiles + first, .file_count = count, .more = task.number % 4},
    };
    const slim_tooltip tip = {.facts = facts, .fact_count = DEMO_COUNT(facts)};
    _heading.tooltip = [[SlakTooltip alloc] initWithTooltip:&tip ui:self.kit.ui];
}

/* The panel shows the selected task, or that there is none. */
- (void)showTask {
    int row = _list.selected;
    _task = row >= 0 && row < (int)_rows.count ? _rows[(NSUInteger)row] : nil;
    if (!_tips) {
        return;
    }
    NSString *title = _task ? _task.title : @"";
    if (![_title.stringValue isEqualToString:title]) {
        _title.stringValue = title;
    }
    _priority.selected = _task ? _task.priority : -1;
    _done.on = _task.done;
    for (SlakPart *part in @[ _title, _priority, _done, _up, _down, _copy, _delete ]) {
        part.enabled = _task != nil;
    }
    _up.enabled = row > 0;
    _down.enabled = row >= 0 && row < (int)_rows.count - 1;
    for (SlakPart *part in @[ _heading, _state, _level, _shown, _held ]) {
        [self.surface remeasure:part];
    }
    [self tellFacts];
    self.surface.view.needsLayout = YES;
    [self.surface refresh];
}

#pragma mark - The Tasks menu

- (void)duplicateTask {
    [self duplicateRow:_list.selected];
}

- (void)renameTask {
    [self renameRow:_list.selected];
}

- (void)deleteTask {
    [self deleteRow:_list.selected];
}

- (void)moveUp {
    [self moveRow:_list.selected to:_list.selected - 1];
}

- (void)moveDown {
    if (_list.selected >= 0) {
        [self moveRow:_list.selected to:_list.selected + 1];
    }
}

- (void)selectRow:(int)row {
    _list.selected = row;
    [_listSurface refresh];
    [self showTask];
}

- (NSPoint)titleOfRow:(int)row {
    slim_rect box = [_listSurface boxOf:_list row:row];
    return [self.view convertPoint:NSMakePoint(box.x + 120, box.y + 16) fromView:_listContainer.slakView];
}

- (void)filterFor:(NSString *)text {
    _filter.stringValue = text;
    [self filterBy:text];
}

@end
