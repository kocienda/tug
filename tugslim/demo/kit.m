/*
 * kit.m — the demo's theme, its panes' common half and its scroller.
 */
#import "kit.h"

#import "SlimFonts.h"

#include <ctype.h>
#include <math.h>

slim_rect demo_text(slim_display_list *list, slim_ui *ui, slim_id itemId, slim_point origin, float size, int weight,
                    slim_color ink, const char *text, float width) {
    slim_text_metrics m = ui->measurer->measure(ui->measurer->ctx, DEMO_FAMILY, size, weight, 0, text);
    slim_point base = {origin.x, origin.y + roundf(m.ascent)};
    slim_rect box = {origin.x, origin.y, ceilf(m.width), roundf(m.ascent) + ceilf(m.descent)};
    if (width > 0) {
        box.w = fminf(box.w, width);
        slim_dl_text_clipped(list, itemId, base, DEMO_FAMILY, size, weight, 0, ink, text, box);
    } else {
        slim_dl_text(list, itemId, base, DEMO_FAMILY, size, weight, ink, text);
    }
    return box;
}

#pragma mark - The theme

@implementation DemoKit {
    slim_measurer _measurer;
    slim_ui _ui;
    slim_ui *_uis;
    char (*_names)[32];
    const char **_nameList;
    NSHashTable<SlakSurface *> *_surfaces;
}

- (instancetype)init {
    if ((self = [super init])) {
        _measurer = SlimCoreTextMeasurer();
        _uis = calloc(slim_theme_count, sizeof *_uis);
        _names = calloc(slim_theme_count, sizeof *_names);
        _nameList = calloc(slim_theme_count, sizeof *_nameList);
        for (size_t i = 0; i < slim_theme_count; i++) {
            slim_ui_init(&_uis[i], &slim_themes[i], &_measurer);
            strlcpy(_names[i], slim_themes[i].name, sizeof _names[i]);
            _names[i][0] = (char)toupper(_names[i][0]);
            _nameList[i] = _names[i];
        }
        slim_ui_init(&_ui, &slim_themes[0], &_measurer);
        _surfaces = [NSHashTable weakObjectsHashTable];
        _tooltipChoices = slak_tooltip_native();
        /* What a native one has no use for, so it is there to be read once
         * another choice wants it. */
        _tooltipChoices.place = (slak_tooltip_placement){.side = SLIM_SIDE_NONE, .distance = 6, .arrow = true};
        _tooltipChoices.arrival_ms = 100;
    }
    return self;
}

- (void)dealloc {
    free(_uis);
    free(_names);
    free(_nameList);
}

- (slim_ui *)ui {
    return &_ui;
}

- (const slim_theme *)theme {
    return _ui.theme;
}

- (const char *const *)themeNames {
    return _nameList;
}

- (slim_ui *)uiOfTheme:(int)index {
    return &_uis[index];
}

- (void)setThemeIndex:(int)themeIndex {
    const int count = (int)slim_theme_count;
    _themeIndex = (themeIndex % count + count) % count;
    _ui.theme = &slim_themes[_themeIndex];
    if (_themeChanged) {
        _themeChanged();
    }
}

- (slim_color)color:(const char *)token {
    return slim_token_color(_ui.theme, token, slim_rgba(1, 0, 1, 1));
}

- (void)setTooltipChoices:(slak_tooltip_choices)tooltipChoices {
    _tooltipChoices = tooltipChoices;
    for (SlakSurface *surface in _surfaces) {
        surface.tooltipChoices = tooltipChoices;
    }
}

- (void)giveTooltips:(SlakSurface *)surface {
    [_surfaces addObject:surface];
    surface.tooltipChoices = _tooltipChoices;
}

- (void)note:(NSString *)text {
    if (_noted) {
        _noted(text);
    }
}

@end

#pragma mark - The scroller

/* The deck's `::-webkit-scrollbar`, as the gallery's scroll page draws it. */
static const float kTrack = 12, kThumbInset = 2, kThumbRadius = 3, kThumbMin = 24;

@implementation DemoScroller {
    DemoKit *_kit;
    NSScrollView *_scroll;
    slim_id _thumbId;
    BOOL _hovered;
    /* While the thumb is dragged, where in it the press landed; else -1. */
    CGFloat _grab;
}

- (instancetype)initWithKit:(DemoKit *)kit scroll:(NSScrollView *)scroll {
    if ((self = [super init])) {
        _kit = kit;
        _scroll = scroll;
        _grab = -1;
        _thumbId = slim_id_child(slim_id_child(slim_id_root(), "scroller"), "thumb");
        scroll.hasVerticalScroller = NO;
        scroll.hasHorizontalScroller = NO;
        scroll.verticalScrollElasticity = NSScrollElasticityAllowed;
        scroll.horizontalScrollElasticity = NSScrollElasticityNone;
        scroll.drawsBackground = NO;
        _view = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, kTrack, 100)];
        _view.background = slim_rgba(0, 0, 0, 0);
        _view.input = self;
        _view.scrollTarget = scroll;
        __weak DemoScroller *weakSelf = self;
        _view.items = @[ [[SlakItem alloc] initWithId:_thumbId
                                                frame:CGRectZero
                                                build:^(slim_display_list *list, float w, float h) {
                                                  [weakSelf drawThumb:list width:w height:h];
                                                }] ];
        for (NSNotificationName name in @[ NSViewBoundsDidChangeNotification, NSViewFrameDidChangeNotification ]) {
            [NSNotificationCenter.defaultCenter addObserver:self
                                                   selector:@selector(clipMoved:)
                                                       name:name
                                                     object:scroll.contentView];
        }
    }
    return self;
}

- (void)dealloc {
    [NSNotificationCenter.defaultCenter removeObserver:self];
}

- (void)drawThumb:(slim_display_list *)list width:(float)w height:(float)h {
    if (w <= 0 || h <= 0) {
        return;
    }
    slim_color c = [_kit color:_hovered || _grab >= 0 ? "tug7-element-global-border-normal-muted-rest" : DEMO_LINE];
    slim_quad q = {.rect = {kThumbInset, kThumbInset, w - 2 * kThumbInset, h - 2 * kThumbInset},
                   .radii = slim_radius(kThumbRadius),
                   .fill = c,
                   .fill_end = c};
    slim_dl_quad(list, _thumbId, &q);
}

/* Its length is the seen share of the document, its place the scrolled share
 * of what can scroll. */
- (CGRect)thumbFrame {
    CGFloat track = _view.bounds.size.height, doc = _scroll.documentView.frame.size.height;
    NSRect seen = _scroll.contentView.bounds;
    if (doc <= seen.size.height + 0.5 || track <= 0) {
        return CGRectZero;
    }
    CGFloat length = MAX(kThumbMin, round(track * seen.size.height / doc));
    CGFloat t = MIN(1, MAX(0, seen.origin.y / (doc - seen.size.height)));
    return CGRectMake(0, round(t * (track - length)), kTrack, length);
}

- (void)place {
    _view.items.firstObject.frame = [self thumbFrame];
    [_view updateItem:_thumbId];
}

- (void)clipMoved:(NSNotification *)note {
    (void)note;
    [self place];
    if (_moved) {
        _moved();
    }
}

- (void)scrollThumbTo:(CGFloat)top {
    CGFloat doc = _scroll.documentView.frame.size.height, seen = _scroll.contentView.bounds.size.height;
    CGFloat span = _view.bounds.size.height - [self thumbFrame].size.height;
    CGFloat t = span > 0 ? MIN(1, MAX(0, top / span)) : 0;
    [_scroll.contentView scrollToPoint:NSMakePoint(0, round(t * MAX(0, doc - seen)))];
    [_scroll reflectScrolledClipView:_scroll.contentView];
}

- (void)slakView:(SlakView *)view mouse:(SlakMousePhase)phase at:(NSPoint)point {
    (void)view;
    CGRect thumb = [self thumbFrame];
    BOOL over = phase != SlakMouseExited && CGRectContainsPoint(thumb, point);
    if (phase == SlakMouseDown) {
        /* A press on the track jumps the thumb's middle to it. */
        _grab = over ? point.y - thumb.origin.y : thumb.size.height / 2;
        if (!over) {
            [self scrollThumbTo:point.y - _grab];
        }
    } else if (phase == SlakMouseDragged && _grab >= 0) {
        [self scrollThumbTo:point.y - _grab];
    } else if (phase == SlakMouseUp || phase == SlakMouseCancelled) {
        _grab = -1;
    }
    _hovered = over;
    [_view updateItem:_thumbId];
}

- (BOOL)slakViewHasKeyStop:(SlakView *)view {
    (void)view;
    return NO;
}

@end

#pragma mark - A pane

@implementation DemoPaneView

- (BOOL)isFlipped {
    return YES;
}

- (void)layout {
    [super layout];
    if (_onLayout) {
        _onLayout(self.bounds.size);
    }
}

@end

@implementation DemoPane {
    NSMapTable<SlakPart *, DemoAct> *_acts;
    DemoPick _pick;
}

- (instancetype)initWithKit:(DemoKit *)kit name:(const char *)name title:(NSString *)title hint:(NSString *)hint {
    if ((self = [super init])) {
        _kit = kit;
        _acts = [NSMapTable strongToStrongObjectsMapTable];
        _root = slim_id_child(slim_id_child(slim_id_root(), "demo"), name);
        NSRect frame = NSMakeRect(0, 0, 880, 640);
        _view = [[DemoPaneView alloc] initWithFrame:frame];
        _container = [[SlakContainer alloc] initWithSlakView:[[SlakView alloc] initWithFrame:frame]];
        _container.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
        [_view addSubview:_container];
        _surface = [[SlakSurface alloc] initWithView:_container.slakView root:_root];
        /* No part here casts anything past its box, and room around one would
         * paint the ground over a close neighbour. */
        _surface.margin = 0;
        SlakPart *head = [self text:"head" size:22 weight:600 ink:DEMO_INK value:^{ return title; }];
        SlakPart *sub = [self text:"hint" size:13 weight:400 ink:DEMO_MUTED value:^{ return hint; }];
        [_surface movePart:head to:(slim_point){24, 18}];
        [_surface movePart:sub to:(slim_point){24, 50}];
    }
    return self;
}

- (NSArray<SlakView *> *)slakViews {
    return @[ _container.slakView ];
}

- (NSView *)firstView {
    return _container.slakView;
}

- (void)shown:(BOOL)shown {
    (void)shown;
}

- (void)themeChanged {
    [self dress:_surface ground:DEMO_GROUND];
}

- (void)dress:(SlakSurface *)surface ground:(const char *)token {
    surface.markColor = [_kit color:DEMO_ACCENT];
    surface.view.background = [_kit color:token];
    [_kit giveTooltips:surface];
    for (SlakPart *part in surface.parts) {
        [surface remeasure:part];
    }
    [surface refresh];
    [surface.view update];
    [surface updateTooltip];
}

#pragma mark Parts

- (slim_id)idOf:(const char *)name {
    return slim_id_child(_root, name);
}

- (SlakPart *)part:(SlakPartKind)kind named:(const char *)name draw:(SlakPartDraw)draw {
    return [_surface addPart:kind id:[self idOf:name] at:(slim_point){0, 0} draw:draw];
}

- (void)on:(SlakPart *)part do:(DemoAct)act {
    [_acts setObject:[act copy] forKey:part];
    part.target = self;
    part.action = @selector(fire:);
}

- (void)tip:(SlakPart *)part text:(NSString *)text shortcut:(NSString *)shortcut {
    part.tooltip = [SlakTooltip tooltipWithText:text shortcut:shortcut ui:_kit.ui];
}

- (void)tip:(SlakPart *)part each:(NSArray<NSString *> *)texts {
    DemoKit *kit = _kit;
    part.tooltipAt = ^SlakTooltip *(SlakPart *asked, int index) {
      (void)asked;
      return [SlakTooltip tooltipWithText:texts[(NSUInteger)index] shortcut:nil ui:kit.ui];
    };
}

- (void)fire:(SlakPart *)part {
    DemoAct act = [_acts objectForKey:part];
    if (act) {
        act(part);
    }
}

- (SlakPart *)text:(const char *)name size:(float)size weight:(int)weight ink:(const char *)ink value:(DemoString)value {
    DemoKit *kit = _kit;
    return [self part:SlakPartShown
                named:name
                 draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                   (void)look;
                   return demo_text(list, kit.ui, itemId, origin, size, weight, [kit color:ink], value().UTF8String, 0);
                 }];
}

- (SlakPart *)push:(SlakPartKind)kind named:(const char *)name look:(slim_push_button)spec act:(DemoAct)act {
    DemoKit *kit = _kit;
    SlakPart *part = [self part:kind
                          named:name
                           draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                             slim_push_button b = spec;
                             b.pointer = look.pointer;
                             b.disabled = !look.enabled;
                             b.on = look.on;
                             return slim_push_button_draw(list, kit.ui, itemId, origin, &b);
                           }];
    [self on:part do:act];
    return part;
}

- (SlakPart *)button:(const char *)name look:(slim_push_button)look act:(DemoAct)act {
    return [self push:SlakPartMomentary named:name look:look act:act];
}

- (SlakPart *)toggle:(const char *)name look:(slim_push_button)look act:(DemoAct)act {
    look.toggle = true;
    return [self push:SlakPartToggle named:name look:look act:act];
}

- (SlakPart *)switchNamed:(const char *)name look:(slim_switch)spec act:(DemoAct)act {
    DemoKit *kit = _kit;
    SlakPart *part = [self part:SlakPartToggle
                          named:name
                           draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                             slim_switch s = spec;
                             s.pointer = look.pointer;
                             s.disabled = !look.enabled;
                             s.on = look.on;
                             return slim_switch_draw(list, kit.ui, itemId, origin, &s);
                           }];
    part.on = spec.on;
    /* As a native switch: no pressed look by key, and a knob that follows a
     * press across its track, read here by drawing the track alone. */
    part.showsKeyPress = NO;
    slim_switch bare = spec;
    bare.label = NULL;
    slim_display_list scratch;
    slim_dl_init(&scratch);
    part.slideWidth = slim_switch_draw(&scratch, kit.ui, part.partId, (slim_point){0, 0}, &bare).w;
    slim_dl_free(&scratch);
    [self on:part do:act];
    return part;
}

- (SlakPart *)segments:(const char *)name look:(slim_segmented_control)spec selected:(int)selected act:(DemoAct)act {
    DemoKit *kit = _kit;
    SlakPart *part = [_surface addSegments:spec.count
                                        id:[self idOf:name]
                                        at:(slim_point){0, 0}
                                      draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin,
                                                      SlakLook look) {
                                        slim_segmented_control c = spec;
                                        c.selected = look.selected;
                                        c.hovered = look.hovered;
                                        c.pressed = look.pressed;
                                        c.disabled = !look.enabled;
                                        return slim_segmented_control_draw(list, kit.ui, itemId, origin, &c);
                                      }];
    part.selected = selected;
    [self on:part do:act];
    return part;
}

- (SlakPart *)badge:(const char *)name look:(slim_badge)spec value:(DemoString)value {
    DemoKit *kit = _kit;
    return [self part:SlakPartShown
                named:name
                 draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                   (void)look;
                   slim_badge b = spec;
                   NSString *said = value ? value() : nil;
                   if (said) {
                       b.label = said.UTF8String;
                   }
                   return slim_badge_draw(list, kit.ui, itemId, origin, &b);
                 }];
}

- (SlakPart *)popup:(const char *)name
             labels:(const char *const *)labels
              count:(int)count
              value:(DemoString)value
               menu:(SlakMenu * (^)(void))menu {
    DemoKit *kit = _kit;
    SlakPart *part = [self part:SlakPartPopup
                          named:name
                           draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
                             slim_popup_button b = {.label = value().UTF8String,
                                                    .size = SLIM_SIZE_MD,
                                                    .pointer = look.pointer,
                                                    .disabled = !look.enabled,
                                                    .labels = labels,
                                                    .label_count = count};
                             return slim_popup_button_draw(list, kit.ui, itemId, origin, &b);
                           }];
    part.popupMenu = ^SlakMenu *(SlakPart *asked) {
      (void)asked;
      return menu();
    };
    return part;
}

- (SlakPart *)field:(const char *)name width:(float)width look:(slim_text_field)look {
    SlakPart *part = [_surface addFieldWithId:[self idOf:name]
                                           at:(slim_point){0, 0}
                                        width:width
                                           ui:_kit.ui
                                         look:look];
    part.fieldDelegate = self;
    return part;
}

#pragma mark Menus

- (SlakMenu *)menu:(slim_menu)menu pick:(DemoPick)pick {
    SlakMenu *made = [[SlakMenu alloc] initWithMenu:&menu ui:_kit.ui];
    /* One menu is open at a time, so one pick is kept. */
    _pick = [pick copy];
    made.target = self;
    made.action = @selector(picked:);
    return made;
}

- (void)picked:(SlakMenu *)menu {
    if (_pick) {
        _pick(menu);
    }
}

- (SlakMenu *)choices:(const char *const *)labels count:(int)count checked:(int)checked pick:(DemoPick)pick {
    slim_menu_item *items = calloc((size_t)count, sizeof *items);
    for (int i = 0; i < count; i++) {
        items[i] = (slim_menu_item){.label = labels[i],
                                    .check = i == checked ? SLIM_MENU_CHECK_ON : SLIM_MENU_CHECK_OFF};
    }
    SlakMenu *made = [self menu:(slim_menu){items, count} pick:pick];
    free(items);
    return made;
}

#pragma mark Layout

- (float)line:(NSArray<SlakPart *> *)parts at:(slim_point)at gap:(float)gap height:(float)height {
    float x = at.x;
    for (SlakPart *part in parts) {
        [_surface movePart:part to:(slim_point){x, at.y + roundf((height - part.box.h) / 2)}];
        x = roundf(x + part.box.w + gap);
    }
    return x;
}

@end
