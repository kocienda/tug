/*
 * drawing.m — one moving display list and the two backends that draw it.
 *
 * A block fills a display list for a moment in time. At the left slim plays it
 * with Metal on a display link; at the right slak plays the same list with Core
 * Graphics into a layer. The scene has one of everything a list can hold: the
 * canvas's grid, quads with gradients and borders, a shadow, a path made here
 * and another from the icon table, text, clipped text and a group at an opacity.
 */
#import "panes.h"

#import "SlimRenderer.h"
#import "SlimView.h"

#import <Metal/Metal.h>

#include <math.h>

static const char *const kCounts[] = {"50", "400", "2,000"};
static const int kCountValues[] = {50, 400, 2000};

static slim_color hue(float h, float s, float v, float a) {
    float k[3];
    for (int i = 0; i < 3; i++) {
        const float offsets[] = {5, 3, 1};
        float n = fmodf(offsets[i] + h * 6, 6);
        k[i] = v - v * s * fmaxf(0, fminf(fminf(n, 4 - n), 1));
    }
    return slim_rgba(k[0], k[1], k[2], a);
}

@implementation DemoDrawingPane {
    SlimView *_metal;
    SlakView *_slak;
    slim_id _scene;
    SlakPart *_play, *_countLabel, *_count, *_follow, *_metalHead, *_metalStats, *_slakHead, *_slakStats;
    BOOL _shown;
    int _dots;
    /* The scene's clock, which stops while it is paused, and when it last ran. */
    double _time, _last;
    /* What the last half second of frames came to. */
    double _since, _cpu, _gpu, _slakSeconds;
    int _frames, _slakFrames;
    NSString *_metalText, *_slakText;
}

- (instancetype)initWithKit:(DemoKit *)kit {
    if ((self = [super initWithKit:kit
                              name:"drawing"
                             title:@"Drawing"
                              hint:@"The same display list, sixty or more times a second, played by Metal and by Core Graphics."])) {
        _scene = [self idOf:"scene"];
        _dots = kCountValues[1];
        _time = 4;
        _metalText = _slakText = @"—";
        [self buildViews];
        [self buildControls];
        SlakSurface *surface = self.surface;
        surface.layout = ^(SlakSurface *s, CGSize size) {
          [self line:@[ self->_play, self->_countLabel, self->_count, self->_follow ] at:(slim_point){24, 84} gap:14 height:32];
          float half = roundf(((float)size.width - 72) / 2);
          [s movePart:self->_metalHead to:(slim_point){24, 134}];
          [s movePart:self->_slakHead to:(slim_point){48 + half, 134}];
          [s movePart:self->_metalStats to:(slim_point){24, (float)size.height - 30}];
          [s movePart:self->_slakStats to:(slim_point){48 + half, (float)size.height - 30}];
        };
        self.view.onLayout = ^(NSSize size) {
          CGFloat half = round((size.width - 72) / 2), height = MAX(60, size.height - 160 - 40);
          self->_metal.frame = NSMakeRect(24, 160, half, height);
          self->_slak.frame = NSMakeRect(48 + half, 160, half, height);
          self->_slak.items.firstObject.frame = CGRectMake(0, 0, half, height);
          [self->_slak updateItem:self->_scene];
        };
    }
    return self;
}

- (void)buildViews {
    id<MTLDevice> device = MTLCreateSystemDefaultDevice();
    SlimRenderer *renderer = device ? [[SlimRenderer alloc] initWithDevice:device error:nil] : nil;
    NSRect frame = NSMakeRect(0, 0, 400, 400);
    if (renderer) {
        _metal = [[SlimView alloc] initWithFrame:frame renderer:renderer];
        SlimView *metal = _metal;
        metal.build = ^(slim_display_list *list, float width, float height) {
          [self tick];
          [self fill:list width:width height:height];
        };
        metal.onPresent = ^(double cpu, double gpu, CGSize size, CFTimeInterval at) {
          (void)size, (void)at;
          [self presented:cpu gpu:gpu];
        };
        [self.view addSubview:_metal];
    } else {
        _metalText = @"This Mac has no Metal device";
    }
    _slak = [[SlakView alloc] initWithFrame:frame];
    _slak.items = @[ [[SlakItem alloc] initWithId:_scene
                                            frame:frame
                                            build:^(slim_display_list *list, float width, float height) {
                                              [self fill:list width:width height:height];
                                            }] ];
    [self.view addSubview:_slak];
}

- (void)buildControls {
    _play = [self toggle:"play"
                    look:(slim_push_button){.label = "Play", .icon = "play", .emphasis = SLIM_EMPHASIS_OUTLINED, .role = SLIM_ROLE_ACTION, .size = SLIM_SIZE_MD}
                     act:^(SlakPart *part) {
                       (void)part;
                       [self run];
                     }];
    _play.on = YES;
    _countLabel = [self text:"countlabel" size:13 weight:400 ink:DEMO_MUTED value:^{ return @"Dots"; }];
    _count = [self segments:"count"
                       look:(slim_segmented_control){.items = kCounts, .count = 3, .size = SLIM_SIZE_MD}
                   selected:1
                        act:^(SlakPart *part) {
                          self->_dots = kCountValues[part.selected];
                          [self redraw];
                        }];
    _follow = [self switchNamed:"follow"
                           look:(slim_switch){.label = "Core Graphics follows every frame", .size = SLIM_SIZE_MD, .on = true}
                            act:^(SlakPart *part) {
                              [self.kit note:part.on ? @"Slak draws each frame too" : @"Slak holds its last frame, and costs nothing"];
                            }];
    _metalHead = [self text:"metalhead" size:14 weight:600 ink:DEMO_INK value:^{ return @"slim · Metal"; }];
    _slakHead = [self text:"slakhead" size:14 weight:600 ink:DEMO_INK value:^{ return @"slak · Core Graphics"; }];
    _metalStats = [self text:"metalstats" size:12 weight:400 ink:DEMO_MUTED value:^{ return self->_metalText; }];
    _slakStats = [self text:"slakstats" size:12 weight:400 ink:DEMO_MUTED value:^{ return self->_slakText; }];
}

- (NSArray<SlakView *> *)slakViews {
    return @[ self.container.slakView, _slak ];
}

- (NSString *)reading {
    return [NSString stringWithFormat:@"Metal: %@. Core Graphics: %@", _metalText, _slakText];
}

- (void)themeChanged {
    [super themeChanged];
    _metal.background = _slak.background = [self.kit color:DEMO_SUNKEN];
    [self redraw];
}

- (void)redraw {
    [_metal setNeedsSlimDraw];
    [_slak updateItem:_scene];
}

#pragma mark - Time

- (void)shown:(BOOL)shown {
    _shown = shown;
    [self run];
}

/* The link runs only while the pane is seen and playing. */
- (void)run {
    BOOL running = _shown && _play.on;
    _last = 0;
    _since = 0;
    _metal.continuous = running;
    if (running) {
        [_metal setNeedsSlimDraw];
    }
}

- (void)tick {
    if (!_metal.continuous) {
        return;
    }
    double now = CACurrentMediaTime();
    _time += _last > 0 ? MIN(0.1, now - _last) : 0;
    _last = now;
}

- (void)presented:(double)cpu gpu:(double)gpu {
    if (!_metal.continuous) {
        return;
    }
    if (_follow.on) {
        double before = _slak.drawSeconds;
        [_slak updateItem:_scene];
        _slakSeconds += _slak.drawSeconds - before;
        _slakFrames += 1;
    }
    _cpu += cpu;
    _gpu += gpu;
    _frames += 1;
    double now = CACurrentMediaTime();
    if (_since <= 0) {
        _since = now;
        _frames = _slakFrames = 0;
        _cpu = _gpu = _slakSeconds = 0;
        return;
    }
    if (now - _since < 0.5 || !_frames) {
        return;
    }
    _metalText = [NSString stringWithFormat:@"%.0f frames a second · %.2f ms CPU · %.2f ms GPU", _frames / (now - _since),
                                            1000 * _cpu / _frames, 1000 * _gpu / _frames];
    _slakText = _slakFrames ? [NSString stringWithFormat:@"%.2f ms CPU a frame, with no GPU", 1000 * _slakSeconds / _slakFrames]
                            : @"Holding still: the layer keeps its last drawing";
    [self.surface remeasure:_metalStats];
    [self.surface remeasure:_slakStats];
    _since = now;
    _frames = _slakFrames = 0;
    _cpu = _gpu = _slakSeconds = 0;
}

#pragma mark - The scene

- (void)fill:(slim_display_list *)list width:(float)w height:(float)h {
    DemoKit *kit = self.kit;
    slim_ui *ui = kit.ui;
    const float t = (float)_time;
    const slim_point mid = {w / 2, h / 2};
    slim_canvas canvas = {.width = w, .height = h, .zoom = 1.25f + 0.25f * sinf(t * 0.4f), .canvas = [kit color:DEMO_SUNKEN], .grid = [kit color:"tug7-element-global-divider-normal-muted-rest"]};
    slim_canvas_draw(list, slim_id_child(_scene, "canvas"), &canvas);

    /* The dots, on orbits of their own. */
    slim_id dots = slim_id_child(_scene, "dots");
    for (int i = 0; i < _dots; i++) {
        float f = (float)i / (float)_dots, spin = t * (0.2f + 0.5f * (1 - f)) + (float)i * 2.39996f;
        float r = sqrtf(f) * 0.62f * fmaxf(w, h), size = 5 + 9 * (0.5f + 0.5f * sinf(t + (float)i));
        slim_quad q = {.rect = {mid.x + r * cosf(spin) - size / 2, mid.y + r * sinf(spin) - size / 2, size, size},
                       .radii = slim_radius(size * (0.25f + 0.25f * sinf(t * 0.7f + f * 6))),
                       .fill = hue(f, 0.6f, 0.95f, 0.8f),
                       .fill_end = hue(fmodf(f + 0.12f, 1), 0.8f, 0.8f, 0.8f),
                       .gradient = true,
                       .unsnapped = true};
        slim_dl_quad(list, slim_id_index(dots, (uint32_t)i), &q);
    }

    /* A wave, as one path. */
    enum { kSteps = 48 };
    uint8_t ops[kSteps + 1];
    float coords[2 * (kSteps + 1)];
    for (int i = 0; i <= kSteps; i++) {
        float x = (float)i / kSteps;
        ops[i] = i ? SLIM_PATH_LINE : SLIM_PATH_MOVE;
        coords[2 * i] = x * w;
        coords[2 * i + 1] = 40 + 24 * sinf(x * 9 + t * 2) * sinf(x * 3.14159f);
    }
    slim_shape_part line = {.ops = ops, .op_count = kSteps + 1, .coords = coords};
    slim_shape wave = {.grid_w = w, .grid_h = 80, .parts = &line, .part_count = 1};
    slim_dl_shape(list, slim_id_child(_scene, "wave"), (slim_rect){0, h - 100, w, 80}, &wave, SLIM_PAINT_STROKE, 4, [kit color:DEMO_ACCENT]);

    /* A star that turns. */
    uint8_t starOps[12];
    float starCoords[22];
    for (int i = 0; i < 11; i++) {
        float a = t * 0.8f + (float)i * 3.14159f / 5, r = i % 2 ? 20 : 46;
        starOps[i] = i ? SLIM_PATH_LINE : SLIM_PATH_MOVE;
        starCoords[2 * i] = 50 + r * cosf(a);
        starCoords[2 * i + 1] = 50 + r * sinf(a);
    }
    starOps[11] = SLIM_PATH_CLOSE;
    slim_shape_part points = {.ops = starOps, .op_count = 12, .coords = starCoords};
    slim_shape star = {.grid_w = 100, .grid_h = 100, .parts = &points, .part_count = 1};
    slim_dl_shape(list, slim_id_child(_scene, "star"), (slim_rect){w - 100, 16, 84, 84}, &star, SLIM_PAINT_FILL, 0, hue(fmodf(t * 0.05f, 1), 0.6f, 1, 0.95f));

    /* Two squares that fade as one. */
    slim_id pair = slim_id_child(_scene, "pair");
    slim_dl_group_begin(list, pair, 0.25f + 0.75f * (0.5f + 0.5f * sinf(t * 1.5f)));
    for (int i = 0; i < 2; i++) {
        slim_color c = hue(i ? 0.55f : 0.9f, 0.7f, 0.95f, 1);
        slim_quad q = {.rect = {20 + 24 * (float)i, 20 + 18 * (float)i, 48, 48}, .radii = slim_radius(10), .fill = c, .fill_end = c};
        slim_dl_quad(list, slim_id_index(pair, (uint32_t)i), &q);
    }
    slim_dl_group_end(list, pair);

    /* A card of components over it all: it stands still, and fades as one. */
    slim_id card = slim_id_child(_scene, "card");
    const float cw = 236, ch = 128;
    slim_rect box = {roundf(mid.x - cw / 2), roundf(mid.y - ch / 2), cw, ch};
    slim_shadow under = {.rect = box, .radius = 14, .offset = {0, 10}, .blur = 30, .color = {0, 0, 0, 0.45f}};
    slim_id fade = slim_id_child(card, "fade");
    slim_dl_group_begin(list, fade, 0.65f + 0.35f * cosf(t * 0.8f));
    slim_dl_shadow(list, slim_id_child(card, "shadow"), &under);
    slim_color top = [kit color:DEMO_GROUND];
    slim_quad face = {.rect = box, .radii = slim_radius(14), .fill = top, .fill_end = top, .border_width = 1, .border = [kit color:DEMO_LINE]};
    slim_dl_quad(list, card, &face);
    slim_dl_icon(list, slim_id_child(card, "icon"), (slim_rect){box.x + 16, box.y + 16, 28, 28}, "layers", SLIM_ICON_STROKE, [kit color:DEMO_ACCENT]);
    demo_text(list, ui, slim_id_child(card, "title"), (slim_point){box.x + 56, box.y + 14}, 15, 600, [kit color:DEMO_INK], "One display list", 0);
    char said[64];
    snprintf(said, sizeof said, "%zu elements", list->count + 10);
    demo_text(list, ui, slim_id_child(card, "count"), (slim_point){box.x + 56, box.y + 34}, 12, 400, [kit color:DEMO_MUTED], said, 0);
    float done = 0.5f + 0.5f * sinf(t * 0.9f);
    slim_rect track = {box.x + 16, box.y + 66, cw - 32, 8};
    slim_color rail = [kit color:DEMO_LINE], accent = [kit color:DEMO_ACCENT];
    slim_quad back = {.rect = track, .radii = slim_radius(4), .fill = rail, .fill_end = rail};
    slim_dl_quad(list, slim_id_child(card, "track"), &back);
    slim_quad bar = {.rect = {track.x, track.y, 8 + (track.w - 8) * done, track.h}, .radii = slim_radius(4), .fill = accent, .fill_end = accent, .unsnapped = true};
    slim_dl_quad(list, slim_id_child(card, "bar"), &bar);
    slim_push_button go = {.label = "Button", .emphasis = SLIM_EMPHASIS_FILLED, .role = SLIM_ROLE_ACCENT, .size = SLIM_SIZE_XS};
    slim_rect at = slim_push_button_draw(list, ui, slim_id_child(card, "button"), (slim_point){box.x + 16, box.y + 90}, &go);
    slim_switch flips = {.size = SLIM_SIZE_SM, .on = sinf(t * 2) > 0};
    at = slim_switch_draw(list, ui, slim_id_child(card, "switch"), (slim_point){at.x + at.w + 14, box.y + 91}, &flips);
    slim_badge live = {.label = "Live", .emphasis = SLIM_EMPHASIS_TINTED, .role = SLIM_ROLE_DATA, .size = SLIM_SIZE_SM};
    slim_badge_draw(list, ui, slim_id_child(card, "badge"), (slim_point){at.x + at.w + 14, box.y + 91}, &live);
    slim_dl_group_end(list, fade);
}

@end
