/*
 * themes.m — a card for each of the deck's themes, drawn in it.
 *
 * A theme is a table of tokens compiled from the deck's stylesheets, and a
 * component reads its colours from whichever it is handed. So twenty of them
 * can be drawn side by side, and pressing a card draws the whole app again in
 * its theme.
 */
#import "panes.h"

static const float kWidth = 199, kHeight = 102, kGap = 10;

@implementation DemoThemesPane {
    NSMutableArray<SlakPart *> *_cards;
}

- (instancetype)initWithKit:(DemoKit *)kit {
    if ((self = [super initWithKit:kit
                              name:"themes"
                             title:@"Themes"
                              hint:@"Press a card to wear its theme. ⌘T goes to the next one, from any pane."])) {
        _cards = [NSMutableArray array];
        for (int i = 0; i < (int)slim_theme_count; i++) {
            SlakPart *card = [self.surface addPart:SlakPartMomentary
                                                id:slim_id_index([self idOf:"card"], (uint32_t)i)
                                                at:(slim_point){0, 0}
                                              draw:^slim_rect(slim_display_list *list, slim_id itemId, slim_point origin,
                                                              SlakLook look) {
                                                return [self drawCard:i in:list id:itemId at:origin look:look];
                                              }];
            [self on:card
                  do:^(SlakPart *part) {
                    (void)part;
                    self.kit.themeIndex = i;
                    [self.kit note:[NSString stringWithFormat:@"Wearing %s", kit.themeNames[i]]];
                  }];
            [_cards addObject:card];
        }
        SlakSurface *surface = self.surface;
        surface.layout = ^(SlakSurface *s, CGSize size) {
          int columns = MAX(1, (int)(((float)size.width - 48 + kGap) / (kWidth + kGap)));
          for (NSUInteger i = 0; i < self->_cards.count; i++) {
              [s movePart:self->_cards[i]
                       to:(slim_point){24 + (float)((int)i % columns) * (kWidth + kGap),
                                       84 + (float)((int)i / columns) * (kHeight + kGap)}];
          }
        };
    }
    return self;
}

- (slim_rect)drawCard:(int)index in:(slim_display_list *)list id:(slim_id)itemId at:(slim_point)o look:(SlakLook)look {
    slim_ui *ui = [self.kit uiOfTheme:index];
    const slim_theme *theme = ui->theme;
    const slim_color none = {1, 0, 1, 1};
    BOOL worn = self.kit.themeIndex == index;
    slim_color accent = slim_token_color(theme, DEMO_ACCENT, none);
    slim_color ground = slim_token_color(theme, DEMO_GROUND, none);
    slim_rect box = {o.x, o.y, kWidth, kHeight};
    slim_quad card = {.rect = box,
                      .radii = slim_radius(10),
                      .fill = ground,
                      .fill_end = ground,
                      .border_width = worn ? 3 : look.pointer == SLIM_POINTER_REST ? 1 : 2,
                      .border = worn || look.pointer != SLIM_POINTER_REST ? accent : slim_token_color(theme, DEMO_LINE, none)};
    slim_dl_quad(list, itemId, &card);
    demo_text(list, ui, slim_id_child(itemId, "name"), (slim_point){o.x + 14, o.y + 12}, 14, 600,
              slim_token_color(theme, DEMO_INK, none), self.kit.themeNames[index], 0);
    demo_text(list, ui, slim_id_child(itemId, "about"), (slim_point){o.x + 14, o.y + 32}, 11, 400,
              slim_token_color(theme, DEMO_MUTED, none), worn ? "Worn now" : "Press to wear", 0);
    if (worn) {
        slim_dl_icon(list, slim_id_child(itemId, "check"), (slim_rect){o.x + kWidth - 32, o.y + 12, 18, 18}, "circle-check",
                     SLIM_ICON_STROKE, accent);
    }
    slim_push_button save = {.label = "Save", .emphasis = SLIM_EMPHASIS_FILLED, .role = SLIM_ROLE_ACCENT, .size = SLIM_SIZE_XS, .pointer = look.pointer};
    slim_rect b = slim_push_button_draw(list, ui, slim_id_child(itemId, "save"), (slim_point){o.x + 14, o.y + 64}, &save);
    slim_switch on = {.size = SLIM_SIZE_SM, .on = true};
    slim_rect s = slim_switch_draw(list, ui, slim_id_child(itemId, "switch"), (slim_point){b.x + b.w + 10, o.y + 65}, &on);
    slim_badge tag = {.label = "Agent", .emphasis = SLIM_EMPHASIS_TINTED, .role = SLIM_ROLE_AGENT, .size = SLIM_SIZE_SM};
    slim_badge_draw(list, ui, slim_id_child(itemId, "badge"), (slim_point){s.x + s.w + 10, o.y + 65}, &tag);
    return box;
}

@end
