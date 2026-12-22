/*
 * fields.m — the gallery's page of live text fields.
 *
 * Two slak surfaces, each in a `SlakContainer`: the form, which fills the
 * page, and a list of names in a scroll view over its lower part. One field
 * editor serves both, since they are in one window. What an edit means is
 * the page's to say, as any owner's is: the form keeps what is typed, and a
 * rename keeps its name on Return or a click away and drops it on Escape.
 */
#import "fields.h"

#import "SlimFonts.h"
#import "slak_parts.h"
#import "status.h"

#include <math.h>
#include <stdlib.h>

#include "slak_trace.h"
#include "slim_components.h"

#define CALL(who, ...) slak_trace(SLAK_TRACE_CALL, who, __VA_ARGS__)
#define STATE(who, ...) slak_trace(SLAK_TRACE_STATE, who, __VA_ARGS__)
#define DELEGATE(who, ...) slak_trace(SLAK_TRACE_DELEGATE, who, __VA_ARGS__)

static const CGFloat kWidth = 460, kFeaturesWidth = 330, kHeight = 640, kStatusHeight = 70;
static const int kNames = 100;

static const char *const kSegments[] = {"Day", "Week", "Month"};

/* The system's features as the page names them, and the property of each. */
static const struct {
    const char *label;
    NSString *property;
} kFeatures[] = {
    {"Spelling", @"continuousSpellCheckingEnabled"},
    {"Grammar", @"grammarCheckingEnabled"},
    {"Correction", @"automaticSpellingCorrectionEnabled"},
    {"Smart quotes", @"automaticQuoteSubstitutionEnabled"},
    {"Smart dashes", @"automaticDashSubstitutionEnabled"},
    {"Replacement", @"automaticTextReplacementEnabled"},
    {"Links", @"automaticLinkDetectionEnabled"},
    {"Data", @"automaticDataDetectionEnabled"},
    {"Smart insert", @"smartInsertDeleteEnabled"},
    {"Completion", @"automaticTextCompletionEnabled"},
    {"Prediction", @"inlinePredictionEnabled"},
    {"Math", @"mathExpressionCompletionEnabled"},
    {"Writing Tools", @"writingToolsEnabled"},
    {"Accent popup", @"accentPopupEnabled"},
};
static const int kFeatureCount = (int)(sizeof kFeatures / sizeof kFeatures[0]);

static const char *yes_no(BOOL value) {
    return value ? "YES" : "NO";
}

/* A string on one line, as the reference spells it. */
static NSString *spelled(NSString *text) {
    text = [text stringByReplacingOccurrencesOfString:@"\n" withString:@"\\n"];
    text = [text stringByReplacingOccurrencesOfString:@"\r" withString:@"\\r"];
    text = [text stringByReplacingOccurrencesOfString:@"\u2028" withString:@"\\u2028"];
    return [text stringByReplacingOccurrencesOfString:@"\t" withString:@"\\t"];
}

static NSString *movement_name(NSTextMovement movement) {
    switch (movement) {
    case NSTextMovementReturn:
        return @"return";
    case NSTextMovementTab:
        return @"tab";
    case NSTextMovementBacktab:
        return @"backtab";
    case NSTextMovementLeft:
        return @"left";
    case NSTextMovementRight:
        return @"right";
    case NSTextMovementUp:
        return @"up";
    case NSTextMovementDown:
        return @"down";
    case NSTextMovementCancel:
        return @"cancel";
    case NSTextMovementOther:
        return @"other";
    }
    return @(movement).stringValue;
}

static NSString *selection_text(SlakPart *list) {
    return list.selected < 0 ? @"none" : @(list.selected).stringValue;
}

@interface SlakFieldsPage () <SlakListDelegate, SlakListDataSource, SlakFieldDelegate>
@end

@implementation SlakFieldsPage {
    const slim_theme *_theme;
    slim_measurer _measurer;
    slim_ui _ui;
    BOOL _reading;
    SlakPart *_second, *_long, *_empty, *_locked, *_save, *_range, *_wrap;
    SlakStatusStrip *_status;
    NSScrollView *_scroll;
    NSMutableArray<NSString *> *_titles;
    NSWindow *_otherWindow;
    /* A reading's: whether an edit's end is refused, the sampler, what it
     * last wrote, and each field's look when first asked for. */
    BOOL _refusesEnd;
    NSTimer *_timer;
    NSString *_lastEdit, *_lastValues;
    int _lastCursor;
    NSMutableDictionary<NSString *, NSNumber *> *_restLooks;
    id _menuTracking;
}

- (instancetype)initWithTheme:(const slim_theme *)theme {
    if ((self = [super init])) {
        _theme = theme;
        _measurer = SlimCoreTextMeasurer();
        slim_ui_init(&_ui, theme, &_measurer);
        _reading = getenv("SLIM_READING_FIELDS") != NULL;
        _restLooks = [NSMutableDictionary dictionary];
        _titles = [NSMutableArray array];
        for (int i = 0; i < kNames; i++) {
            [_titles addObject:[NSString stringWithFormat:@"name %d", i]];
        }
        CGFloat width = _reading ? kWidth : kWidth + kFeaturesWidth;
        _contentSize = NSMakeSize(width, kHeight + kStatusHeight);
        _view = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, width, kHeight + kStatusHeight)];

        _form = [self container:NSMakeRect(0, kStatusHeight, width, kHeight)];
        _form.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
        _formSurface = [self surfaceOf:_form named:"form"];
        [self buildForm:slim_id_child(slim_id_root(), "form")];
        if (_reading) {
            /* A native field's popup is the system's setting, on as it comes. */
            _empty.accentPopupEnabled = YES;
            _featureSwitches = @[];
        } else {
            [self buildFeatures:slim_id_child(slim_id_root(), "features")];
        }

        _scroll = [[NSScrollView alloc] initWithFrame:NSMakeRect(20, kStatusHeight + 20, 420, 290)];
        _scroll.hasVerticalScroller = NO;
        _scroll.drawsBackground = NO;
        _scroll.autoresizingMask = NSViewMaxXMargin | NSViewHeightSizable;
        [self buildNames:slim_id_child(slim_id_root(), "names")];

        _status = [[SlakStatusStrip alloc] initWithTheme:theme frame:NSMakeRect(0, 0, width, kStatusHeight)];
        _status.view.autoresizingMask = NSViewWidthSizable | NSViewMaxYMargin;
        [_status follow:_formSurface];

        [_view addSubview:_form];
        [_view addSubview:_scroll];
        [_view addSubview:_status.view];
        /* Tab goes from the list to the form and back, as in the reference. */
        _namesContainer.slakView.nextKeyView = _form.slakView;
        _form.slakView.nextKeyView = _namesContainer.slakView;
        [_formSurface refresh];
        [_namesSurface refresh];
        if (_reading) {
            [self startReading];
        }
    }
    return self;
}

- (void)dealloc {
    [_timer invalidate];
    if (_menuTracking) {
        [NSNotificationCenter.defaultCenter removeObserver:_menuTracking];
    }
}

- (SlakContainer *)container:(NSRect)frame {
    SlakView *view = [[SlakView alloc] initWithFrame:frame];
    view.background =
        slim_token_color(_theme, "tug7-surface-global-primary-normal-default-rest", slim_rgba(0, 0, 0, 1));
    return [[SlakContainer alloc] initWithSlakView:view];
}

- (SlakSurface *)surfaceOf:(SlakContainer *)container named:(const char *)name {
    SlakSurface *surface = [[SlakSurface alloc] initWithView:container.slakView
                                                        root:slim_id_child(slim_id_root(), name)];
    surface.markColor =
        slim_token_color(_theme, "tug7-element-global-fill-normal-accent-rest", slim_rgba(0.2f, 0.5f, 1, 1));
    return surface;
}

#pragma mark - The form

- (SlakPart *)field:(const char *)name
               text:(NSString *)text
                 at:(slim_point)at
              width:(float)width
           readOnly:(BOOL)readOnly {
    slim_text_field look = {.size = SLIM_SIZE_SM, .read_only = readOnly};
    SlakPart *field = [_formSurface addFieldWithId:slim_id_child(slim_id_child(slim_id_root(), "form"), name)
                                                at:at
                                             width:width
                                                ui:&_ui
                                              look:look];
    field.stringValue = text;
    [self own:field];
    return field;
}

- (void)own:(SlakPart *)field {
    field.fieldDelegate = self;
    field.target = self;
    field.action = @selector(fieldAction:);
}

- (void)chip:(const char *)label at:(slim_point)at {
    __weak SlakFieldsPage *weakSelf = self;
    [_formSurface addPart:SlakPartShown
                       id:slim_id_child(slim_id_child(slim_id_root(), "note"), label)
                       at:at
                     draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                       (void)look;
                       SlakFieldsPage *s = weakSelf;
                       slim_chip chip = {.label = label};
                       return slim_chip_draw(list, &s->_ui, itemId, origin, &chip);
                     }];
}

/* A field's middle is where the reference's is, down the page. The stops are
 * in the reference's order: the fields, then the controls above them. */
- (void)buildForm:(slim_id)root {
    const float x = 20;
    _first = [self field:"first" text:@"alpha beta gamma" at:(slim_point){x, 108} width:200 readOnly:NO];
    _second = [self field:"second" text:@"delta epsilon" at:(slim_point){x, 144} width:200 readOnly:NO];
    _long = [self field:"long"
                   text:@"the quick brown fox jumps over the lazy dog and runs on"
                     at:(slim_point){x, 180}
                  width:160
               readOnly:NO];
    _empty = [self field:"empty" text:@"" at:(slim_point){x, 216} width:200 readOnly:NO];
    _empty.placeholder = @"A placeholder";
    _locked = [self field:"locked" text:@"read only text" at:(slim_point){x, 252} width:200 readOnly:YES];
    if (!_reading) {
        [self chip:"a field" at:(slim_point){240, 112}];
        [self chip:"another" at:(slim_point){240, 148}];
        [self chip:"more than it can show" at:(slim_point){240, 184}];
        [self chip:"empty" at:(slim_point){240, 220}];
        [self chip:"read-only" at:(slim_point){240, 256}];
        [self chip:"double-click a name to rename it" at:(slim_point){x, 290}];
    }

    __weak SlakFieldsPage *weakSelf = self;
    _save = [_formSurface addPart:SlakPartMomentary
                               id:slim_id_child(root, "save")
                               at:(slim_point){x, 16}
                             draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                               SlakFieldsPage *s = weakSelf;
                               slim_push_button b = {.label = "Save",
                                                     .emphasis = SLIM_EMPHASIS_FILLED,
                                                     .role = SLIM_ROLE_ACCENT,
                                                     .size = SLIM_SIZE_MD,
                                                     .pointer = look.pointer};
                               return slim_push_button_draw(list, &s->_ui, itemId, origin, &b);
                             }];
    _range = [_formSurface addSegments:3
                                    id:slim_id_child(root, "range")
                                    at:(slim_point){124, 16}
                                  draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin,
                                                  SlakLook look) {
                                    SlakFieldsPage *s = weakSelf;
                                    slim_segmented_control c = {.items = kSegments,
                                                                .count = 3,
                                                                .selected = look.selected,
                                                                .hovered = look.hovered,
                                                                .pressed = look.pressed,
                                                                .size = SLIM_SIZE_MD};
                                    return slim_segmented_control_draw(list, &s->_ui, itemId, origin, &c);
                                  }];
    _range.selected = 1;
    _wrap = [self switchNamed:"Wrap" id:slim_id_child(root, "wrap") at:(slim_point){364, 20} size:SLIM_SIZE_MD];
    _save.target = _range.target = _wrap.target = self;
    _save.action = @selector(buttonAction:);
    _range.action = @selector(segmentsAction:);
    _wrap.action = @selector(switchAction:);
}

- (SlakPart *)switchNamed:(const char *)label id:(slim_id)partId at:(slim_point)at size:(slim_size)size {
    __weak SlakFieldsPage *weakSelf = self;
    SlakPart *part = [_formSurface
        addPart:SlakPartToggle
             id:partId
             at:at
           draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
             SlakFieldsPage *s = weakSelf;
             slim_switch drawn = {.label = label, .size = size, .on = look.on, .pointer = look.pointer};
             return slim_switch_draw(list, &s->_ui, itemId, origin, &drawn);
           }];
    /* As a native switch: no pressed look by key, and a knob that follows a
     * press across the md track (R19, R33). */
    part.showsKeyPress = NO;
    part.slideWidth = 36;
    return part;
}

/* A field with every feature off, over a switch for each. */
- (void)buildFeatures:(slim_id)root {
    const float x = (float)kWidth + 10;
    [self chip:"the system's text features, all off" at:(slim_point){x, 72}];
    _featured = [self field:"featured" text:@"teh quick \"fox\" -- 2+2=" at:(slim_point){x, 108} width:300 readOnly:NO];
    NSMutableArray<SlakPart *> *switches = [NSMutableArray array];
    for (int i = 0; i < kFeatureCount; i++) {
        slim_point at = {x + (float)(i % 2) * 155, 156 + (float)(i / 2) * 32};
        SlakPart *part = [self switchNamed:kFeatures[i].label
                                        id:slim_id_child(root, kFeatures[i].label)
                                        at:at
                                      size:SLIM_SIZE_MD];
        part.tag = i;
        part.target = self;
        part.action = @selector(featureAction:);
        [switches addObject:part];
    }
    _featureSwitches = switches;
}

/* A feature is the next edit's, so one under way begins again to show it. */
- (void)featureAction:(SlakPart *)sender {
    [_featured setValue:@(sender.on) forKey:kFeatures[sender.tag].property];
    if (_formSurface.editedField == _featured) {
        [_featured selectText:nil];
    }
    [_status note:[NSString stringWithFormat:@"%@ = %s", kFeatures[sender.tag].property, yes_no(sender.on)]];
}

#pragma mark - The names

/* The rename stands in its row with its text where the title is: a field in a
 * line, in the title's type, set out by its own padding. */
- (void)buildNames:(slim_id)root {
    const float width = (float)_scroll.frame.size.width;
    _namesContainer = [self container:NSMakeRect(0, 0, width, 290)];
    _namesContainer.autoresizingMask = NSViewWidthSizable;
    _scroll.documentView = _namesContainer;
    _namesSurface = [self surfaceOf:_namesContainer named:"names"];
    __weak SlakFieldsPage *weakSelf = self;
    _list = [_namesSurface addListWithId:slim_id_child(root, "list")
                                      at:(slim_point){0, 0}
                                   width:width
                                    draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin,
                                                    SlakLook look) {
                                      SlakFieldsPage *s = weakSelf;
                                      int i = look.row < 0 ? 0 : look.row;
                                      BOOL renamed = s->_rename && s->_rename.row == look.row && look.row >= 0;
                                      slim_list_row row = {.title = renamed ? "" : s->_titles[(NSUInteger)i].UTF8String,
                                                           .variant = SLIM_LIST_ROW_FLUSH,
                                                           .selected = look.selected >= 0,
                                                           .pointer = look.pointer};
                                      return slim_list_row_draw(list, &s->_ui, itemId, origin, width, &row);
                                    }];
    _list.delegate = self;
    _list.dataSource = self;
    _list.target = self;
    _list.action = @selector(tableAction:);
    _list.doubleAction = @selector(openRename:);
    [_namesContainer setFrameSize:NSMakeSize(width, _list.box.h)];

    float size = slim_token_number(_theme, "tug-font-size-md", 14);
    int weight = (int)slim_token_number(_theme, "tug-font-weight-medium", 500);
    float before = slim_token_number(_theme, "tugx-list-row-padding-inline", 8) +
                   slim_token_number(_theme, "tugx-list-row-indicator-gutter", 0);
    slim_text_field look = {
        .in_line = true,
        .weight = weight,
        .line = {.size = size, .weight = weight, .line_height = 1.4f * size, .tracking = 0.01f * size},
    };
    float inset = before - 1 - 0.5f * size;
    _rename = [_namesSurface addRowFieldWithId:slim_id_child(root, "rename")
                                          list:_list
                                        offset:(slim_point){inset, slim_token_number(_theme, "tugx-list-row-padding-block", 4)}
                                         width:width - inset - 8
                                            ui:&_ui
                                          look:look];
    [self own:_rename];
}

- (NSString *)nameOfRow:(int)row {
    return _titles[(NSUInteger)row];
}

- (void)openRename:(SlakPart *)list {
    [self told:[NSString stringWithFormat:@"tableDoubleAction: sender=list clickedRow=%d selection=%@", list.clickedRow,
                                          selection_text(list)]];
    if (list.clickedRow >= 0) {
        [self renameRow:list.clickedRow];
    }
}

- (void)renameRow:(int)row {
    /* An edit that will not end keeps the keyboard. */
    if (![_namesSurface endEditing]) {
        return;
    }
    _rename.stringValue = _titles[(NSUInteger)row];
    _rename.row = row;
    [_rename selectText:nil];
}

- (int)numberOfRowsInSlakList:(SlakPart *)list {
    (void)list;
    return kNames;
}

- (BOOL)selectionShouldChangeInSlakList:(SlakPart *)list {
    (void)list;
    DELEGATE("list", @"selectionShouldChangeInSlakList: -> YES");
    return YES;
}

- (BOOL)slakList:(SlakPart *)list shouldSelectRow:(int)row {
    (void)list;
    DELEGATE("list", @"slakList:shouldSelectRow: row=%d -> YES", row);
    return YES;
}

- (BOOL)slakList:(SlakPart *)list
    shouldTypeSelectForEvent:(NSEvent *)event
     withCurrentSearchString:(NSString *)search {
    (void)list;
    DELEGATE("list", @"slakList:shouldTypeSelectForEvent:withCurrentSearchString: search='%@' key='%@' -> YES",
             search ?: @"", event.characters ?: @"");
    return YES;
}

- (NSString *)slakList:(SlakPart *)list typeSelectStringForRow:(int)row {
    (void)list;
    return row >= 0 && row < kNames ? _titles[(NSUInteger)row] : nil;
}

- (void)slakListSelectionIsChanging:(NSNotification *)notification {
    DELEGATE("list", @"slakListSelectionIsChanging: selection=%@", selection_text(notification.userInfo[SlakListKey]));
}

- (void)slakListSelectionDidChange:(NSNotification *)notification {
    DELEGATE("list", @"slakListSelectionDidChange: selection=%@", selection_text(notification.userInfo[SlakListKey]));
}

#pragma mark - What the fields say

/* A part by the name the reference has for its own. */
- (NSString *)nameOf:(nullable SlakPart *)part {
    NSDictionary<NSString *, SlakPart *> *names = [self namedFields];
    for (NSString *name in names) {
        if (names[name] == part) {
            return name;
        }
    }
    return !part               ? @"none"
           : part == _rename   ? @"rename"
           : part == _featured ? @"featured"
           : part == _list     ? @"table"
           : part == _save     ? @"button"
           : part == _range    ? @"segments"
           : part == _wrap     ? @"switch"
                               : @"?";
}

- (NSDictionary<NSString *, SlakPart *> *)namedFields {
    return @{@"first" : _first, @"second" : _second, @"long" : _long, @"empty" : _empty, @"locked" : _locked};
}

- (void)field:(SlakPart *)field says:(NSString *)what {
    NSString *name = [self nameOf:field];
    DELEGATE(name.UTF8String, @"%@", what);
    [_status note:[NSString stringWithFormat:@"%@ %@", name, what]];
}

- (BOOL)slakField:(SlakPart *)field textShouldBeginEditing:(NSText *)editor {
    (void)editor;
    [self field:field says:@"slakField:textShouldBeginEditing: -> YES"];
    return YES;
}

- (void)slakFieldDidBeginEditing:(SlakPart *)field {
    [self field:field says:@"slakFieldDidBeginEditing:"];
}

- (void)slakFieldDidChange:(SlakPart *)field {
    [self field:field says:@"slakFieldDidChange:"];
}

- (BOOL)slakField:(SlakPart *)field textShouldEndEditing:(NSText *)editor {
    [self field:field
           says:[NSString stringWithFormat:@"slakField:textShouldEndEditing: text='%@' -> %s", spelled(editor.string),
                                           yes_no(!_refusesEnd)]];
    return !_refusesEnd;
}

- (void)slakField:(SlakPart *)field didEndEditing:(NSTextMovement)movement {
    [self field:field says:[NSString stringWithFormat:@"slakField:didEndEditing: movement=%@", movement_name(movement)]];
    if (field == _rename) {
        /* The name is kept however the edit ended, unless its row is gone. */
        if (field.row >= 0) {
            _titles[(NSUInteger)field.row] = field.stringValue;
        }
        field.row = -1;
    }
}

- (BOOL)slakField:(SlakPart *)field textView:(NSTextView *)editor doCommandBySelector:(SEL)command {
    (void)editor;
    BOOL cancels = field == _rename && command == @selector(cancelOperation:);
    [self field:field
           says:[NSString stringWithFormat:@"slakField:textView:doCommandBySelector: %@ -> %s",
                                           NSStringFromSelector(command), yes_no(cancels)]];
    if (cancels) {
        [field abortEditing];
        field.row = -1;
        [_view.window makeFirstResponder:_namesContainer.slakView];
    }
    return cancels;
}

#pragma mark - Actions

- (void)told:(NSString *)what {
    slak_trace(SLAK_TRACE_ACTION, "owner", @"%@", what);
    [_status note:what];
}

- (void)fieldAction:(SlakPart *)sender {
    [self told:[NSString stringWithFormat:@"fieldAction: sender=%@", [self nameOf:sender]]];
}

- (void)tableAction:(SlakPart *)sender {
    [self told:[NSString stringWithFormat:@"tableAction: sender=list clickedRow=%d selection=%@", sender.clickedRow,
                                          selection_text(sender)]];
}

- (void)buttonAction:(SlakPart *)sender {
    (void)sender;
    [self told:@"buttonAction: sender=button"];
}

- (void)segmentsAction:(SlakPart *)sender {
    [self told:@"segmentsAction: sender=segments"];
    STATE("segments", @"value=%d", sender.selected);
}

- (void)switchAction:(SlakPart *)sender {
    [self told:@"switchAction: sender=switch"];
    STATE("switch", @"value=%s", sender.on ? "on" : "off");
}

#pragma mark - The menu bar

- (NSMenu *)menuBar {
    NSMenu *bar = [NSMenu new];
    NSMenu * (^add)(NSString *) = ^NSMenu *(NSString *title) {
      NSMenuItem *item = [bar addItemWithTitle:title action:nil keyEquivalent:@""];
      item.submenu = [[NSMenu alloc] initWithTitle:title];
      return item.submenu;
    };
    NSMenu *app = add(@"");
    [app addItemWithTitle:@"Hide Gallery" action:@selector(hide:) keyEquivalent:@"h"];
    [app addItemWithTitle:@"Quit Gallery" action:@selector(terminate:) keyEquivalent:@"q"];
    NSMenu *file = add(@"File");
    [file addItemWithTitle:@"New Window" action:@selector(newWindow:) keyEquivalent:@"n"].target = self;
    [file addItemWithTitle:@"Close" action:@selector(performClose:) keyEquivalent:@"w"];
    NSMenu *edit = add(@"Edit");
    [edit addItemWithTitle:@"Undo" action:@selector(undo:) keyEquivalent:@"z"];
    [edit addItemWithTitle:@"Redo" action:@selector(redo:) keyEquivalent:@"Z"];
    [edit addItem:NSMenuItem.separatorItem];
    [edit addItemWithTitle:@"Cut" action:@selector(cut:) keyEquivalent:@"x"];
    [edit addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
    [edit addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
    [edit addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];
    NSMenu *window = add(@"Window");
    [window addItemWithTitle:@"Minimize" action:@selector(performMiniaturize:) keyEquivalent:@"m"];
    if (_reading) {
        NSMenu *fields = add(@"Fields");
        const struct {
            NSString *title;
            SEL action;
        } acts[] = {{@"Look", @selector(look:)},
                    {@"Select first", @selector(selectFirst:)},
                    {@"End editing", @selector(endEditing:)},
                    {@"Set first", @selector(setFirst:)},
                    {@"Disable first", @selector(disableFirst:)},
                    {@"Refuse the end", @selector(refuseEnd:)},
                    {@"Refuse the menu", @selector(refuseMenu:)},
                    {@"Copy lines", @selector(copyLines:)}};
        for (size_t i = 0; i < sizeof acts / sizeof acts[0]; i++) {
            [fields addItemWithTitle:acts[i].title action:acts[i].action keyEquivalent:@""].target = self;
        }
    }
    return bar;
}

/* A second window of the app, for what an edit does while another is key. */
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

#pragma mark - The Fields menu, which does what the reference's does

- (void)look:(id)sender {
    (void)sender;
    CALL("menu", @"Look");
    [self look];
}

- (void)selectFirst:(id)sender {
    CALL("menu", @"selectText: first");
    [_first selectText:sender];
}

- (void)endEditing:(id)sender {
    (void)sender;
    CALL("menu", @"makeFirstResponder: nil");
    [_view.window makeFirstResponder:nil];
}

- (void)setFirst:(id)sender {
    (void)sender;
    CALL("menu", @"first.stringValue = 'set'");
    _first.stringValue = @"set";
}

- (void)disableFirst:(id)sender {
    (void)sender;
    CALL("menu", @"first.enabled = NO");
    _first.enabled = NO;
}

- (void)refuseEnd:(id)sender {
    (void)sender;
    _refusesEnd = !_refusesEnd;
    CALL("menu", @"%s", _refusesEnd ? "the end is refused" : "the end is allowed");
}

/* A slak field has no context menu to refuse, so there is nothing to do. */
- (void)refuseMenu:(id)sender {
    (void)sender;
    CALL("menu", @"the context menu is refused");
}

- (void)copyLines:(id)sender {
    (void)sender;
    CALL("menu", @"pasteboard = 'one\\ntwo\\r\\nthree\\tfour\\n'");
    [NSPasteboard.generalPasteboard clearContents];
    [NSPasteboard.generalPasteboard setString:@"one\ntwo\r\nthree\tfour\n" forType:NSPasteboardTypeString];
}

#pragma mark - What a reading writes, as the reference writes it

static NSArray<NSString *> *field_order(void) {
    return @[ @"first", @"second", @"long", @"empty", @"locked" ];
}

- (void)startReading {
    __weak SlakFieldsPage *weakSelf = self;
    _timer = [NSTimer timerWithTimeInterval:0.01
                                    repeats:YES
                                      block:^(NSTimer *timer) {
                                        (void)timer;
                                        [weakSelf sample];
                                      }];
    [NSRunLoop.mainRunLoop addTimer:_timer forMode:NSRunLoopCommonModes];
    _menuTracking = [NSNotificationCenter.defaultCenter
        addObserverForName:NSMenuDidBeginTrackingNotification
                    object:nil
                     queue:nil
                usingBlock:^(NSNotification *note) {
                  slak_trace(SLAK_TRACE_NOTE, note.object == NSApp.mainMenu ? "menubar" : "contextmenu", @"%@ items=%ld",
                             note.name, (long)((NSMenu *)note.object).numberOfItems);
                }];
}

/* What holds the keyboard, by the reference's names. */
- (NSString *)responderName {
    NSResponder *holder = _view.window.firstResponder;
    if ([holder isKindOfClass:NSTextView.class] && ((NSTextView *)holder).isFieldEditor) {
        return @"editor";
    }
    if (holder == _namesContainer.slakView) {
        return @"table";
    }
    if (holder == _form.slakView) {
        return [self nameOf:_formSurface.keyPart];
    }
    return holder == _view.window ? @"window" : holder.className ?: @"nil";
}

- (void)sample {
    NSWindow *window = _view.window;
    if (!window) {
        return;
    }
    NSDictionary<NSString *, SlakPart *> *fields = [self namedFields];
    SlakPart *edited = _formSurface.editedField;
    NSTextView *editor = _form.editor;
    NSMutableString *values = [NSMutableString string];
    for (NSString *name in field_order()) {
        if (fields[name] == edited) {
            [values appendFormat:@" %@=(edited)", name];
        } else {
            [values appendFormat:@" %@='%@'", name, spelled(fields[name].stringValue)];
        }
    }
    NSString *edit = @"editing=none";
    if (edited && editor) {
        NSRange selected = editor.selectedRange, marked = editor.markedRange;
        edit = [NSString
            stringWithFormat:@"editing=%@ text='%@' selection=%lu+%lu marked=%@ clipX=%.1f typing=%s", [self nameOf:edited],
                             spelled(editor.string), (unsigned long)selected.location, (unsigned long)selected.length,
                             marked.location == NSNotFound || !marked.length
                                 ? @"none"
                                 : [NSString stringWithFormat:@"%lu+%lu", (unsigned long)marked.location,
                                                              (unsigned long)marked.length],
                             editor.superview.bounds.origin.x, yes_no(editor.allowsUndo)];
    }
    NSUndoManager *undo = edited && editor ? editor.undoManager : window.undoManager;
    edit = [edit stringByAppendingFormat:@" firstResponder=%@ canUndo=%s canRedo=%s", [self responderName],
                                         yes_no(undo.canUndo), yes_no(undo.canRedo)];
    if (![edit isEqualToString:_lastEdit]) {
        _lastEdit = edit;
        STATE("fields", @"%@", edit);
    }
    if (![values isEqualToString:_lastValues]) {
        _lastValues = values;
        STATE("fields", @"values%@", values);
    }
    int cursor = NSCursor.currentCursor == NSCursor.IBeamCursor   ? 2
                 : NSCursor.currentCursor == NSCursor.arrowCursor ? 1
                                                                  : 3;
    if (cursor != _lastCursor) {
        _lastCursor = cursor;
        NSPoint at = [_form.slakView convertPoint:window.mouseLocationOutsideOfEventStream fromView:nil];
        STATE("cursor", @"%s at first+%.1f,%.1f of %.0fx%.0f", cursor == 2 ? "ibeam" : cursor == 1 ? "arrow" : "other",
              at.x - _first.box.x, at.y - _first.box.y, _first.box.w, _first.box.h);
    }
}

/* What each field shows, as the reference reads its own: the columns inside
 * its edges that hold ink, and a signature against the first look. */
- (void)look {
    const CGFloat scale = 2;
    size_t w = (size_t)(_form.bounds.size.width * scale), h = (size_t)(_form.bounds.size.height * scale);
    NSMutableData *pixels = [NSMutableData dataWithLength:w * h * 4];
    CGColorSpaceRef srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef context = CGBitmapContextCreate(pixels.mutableBytes, w, h, 8, w * 4, srgb,
                                                 (CGBitmapInfo)kCGImageAlphaPremultipliedFirst | kCGBitmapByteOrder32Little);
    CGColorSpaceRelease(srgb);
    CGContextTranslateCTM(context, 0, h);
    CGContextScaleCTM(context, scale, -scale);
    [_view.window displayIfNeeded];
    [_form.layer renderInContext:context];
    CGContextRelease(context);
    const uint8_t *bytes = pixels.bytes;
    NSDictionary<NSString *, SlakPart *> *fields = [self namedFields];
    for (NSString *name in field_order()) {
        slim_rect box = fields[name].box;
        size_t left = (size_t)((box.x + 5) * scale), right = (size_t)((box.x + box.w - 5) * scale);
        size_t top = (size_t)((box.y + 5) * scale), bottom = (size_t)((box.y + box.h - 5) * scale);
        double first = -1, last = -1;
        uint32_t hash = 2166136261u;
        for (size_t x = left; x < right; x++) {
            const uint8_t *start = bytes + (top * w + x) * 4;
            BOOL ink = NO;
            for (size_t y = top; y < bottom; y++) {
                const uint8_t *here = bytes + (y * w + x) * 4;
                for (int b = 0; b < 4; b++) {
                    ink = ink || abs((int)here[b] - (int)start[b]) > 24;
                    hash = (hash ^ here[b]) * 16777619u;
                }
            }
            if (ink) {
                last = x / scale - box.x;
                first = first < 0 ? last : first;
            }
        }
        NSNumber *rest = _restLooks[name];
        if (!rest) {
            _restLooks[name] = rest = @(hash);
        }
        slak_trace(SLAK_TRACE_LOOK, name.UTF8String, @"%s sig=%08x ink=%.1f..%.1f",
                   rest.unsignedIntValue == hash ? "rest" : "changed", hash, first, last);
    }
}

#pragma mark - Where the parts are

- (NSString *)partLines {
    NSMutableString *lines = [NSMutableString string];
    SlakView *form = _form.slakView;
    NSRect (^rect)(slim_rect) = ^NSRect(slim_rect r) {
      return NSMakeRect(r.x, r.y, r.w, r.h);
    };
    slak_parts_add(lines, @"button", form, rect(_save.box));
    for (int i = 0; i < 3; i++) {
        slak_parts_add(lines, [NSString stringWithFormat:@"segment%d", i + 1], form,
                       rect([_formSurface boxOf:_range segment:i]));
    }
    slak_parts_add(lines, @"switch", form, rect(_wrap.box));
    slak_parts_add(lines, @"list", _scroll, _scroll.bounds);
    NSDictionary<NSString *, SlakPart *> *fields = [self namedFields];
    for (NSString *name in field_order()) {
        slak_parts_add(lines, name, form, rect(fields[name].box));
    }
    /* A spot of the form's own, in the margin right of the list. */
    slak_parts_add(lines, @"background", form, NSMakeRect(444, 336, 8, 8));
    NSRect seen = _namesContainer.visibleRect;
    for (int i = 0; i < kNames; i++) {
        NSRect row = NSIntersectionRect(rect([_namesSurface boxOf:_list row:i]), seen);
        if (row.size.height < 12) {
            break;
        }
        slak_parts_add(lines, [NSString stringWithFormat:@"row%d", i], _namesContainer.slakView, row);
    }
    return lines;
}

- (NSView *)initialFirstResponder {
    return _namesContainer.slakView;
}

@end
