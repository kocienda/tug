/*
 * status.m — see status.h.
 */
#import "status.h"

#import "SlimFonts.h"

#include "slim_components.h"

@implementation SlakStatusStrip {
    const slim_theme *_theme;
    slim_measurer _measurer;
    SlakSurface *_surface;
    SlakPart *_litPart, *_notePart;
    char _lit[64], _note[96];
}

- (instancetype)initWithTheme:(const slim_theme *)theme frame:(NSRect)frame {
    if ((self = [super init])) {
        _theme = theme;
        _measurer = SlimCoreTextMeasurer();
        snprintf(_lit, sizeof _lit, "lit: none");
        snprintf(_note, sizeof _note, "nothing sent yet");
        _view = [[SlakView alloc] initWithFrame:frame];
        _view.background = slim_token_color(theme, "tug7-surface-global-primary-normal-default-rest",
                                            slim_rgba(0, 0, 0, 1));
        _surface = [[SlakSurface alloc] initWithView:_view root:slim_id_child(slim_id_root(), "status")];
        slim_id root = slim_id_child(slim_id_root(), "status");
        _litPart = [_surface addPart:SlakPartShown
                                  id:slim_id_child(root, "lit")
                                  at:(slim_point){24, 8}
                                draw:[self chip:_lit]];
        _notePart = [_surface addPart:SlakPartShown
                                   id:slim_id_child(root, "note")
                                   at:(slim_point){24, 38}
                                 draw:[self chip:_note]];
        [_surface refresh];
    }
    return self;
}

/* A chip that draws whatever `label` holds when it is drawn. */
- (SlakPartDraw)chip:(const char *)label {
    __weak SlakStatusStrip *weakSelf = self;
    return ^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin, SlakLook look) {
      (void)look;
      SlakStatusStrip *s = weakSelf;
      if (!s) {
          return (slim_rect){origin.x, origin.y, 0, 0};
      }
      slim_ui ui;
      slim_ui_init(&ui, s->_theme, &s->_measurer);
      slim_chip c = {.label = label};
      return slim_chip_draw(list, &ui, itemId, origin, &c);
    };
}

- (void)follow:(SlakSurface *)surface {
    __weak SlakStatusStrip *weakSelf = self;
    surface.litChanged = ^(SlakSurface *s) {
      [weakSelf showLit:s.lit];
    };
    [self showLit:surface.lit];
}

- (void)showLit:(slak_lit)lit {
    snprintf(_lit, sizeof _lit, "lit: keyboard %s · pointer %s · emphasized %s", lit.keyboard ? "on" : "off",
             lit.pointer ? "on" : "off", lit.emphasized ? "on" : "off");
    [_surface remeasure:_litPart];
}

- (void)note:(NSString *)text {
    strlcpy(_note, text.UTF8String, sizeof _note);
    [_surface remeasure:_notePart];
}

@end
