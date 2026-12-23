/*
 * kit.h — what the demo's panes share: the theme they are drawn in, a pane
 * with a slak surface and helpers that add parts to it, and a scroller.
 *
 * The demo is an ordinary user of the library. It draws with the public
 * component functions, and everything it does goes through `SlakSurface`,
 * `SlakContainer`, `SlakMenu` and `SlimView`. The panes and the kit live as
 * long as the app, so their blocks hold them outright.
 */
#import <AppKit/AppKit.h>

#import "SlakContainer.h"
#import "SlakMenu.h"
#import "SlakSurface.h"

#include "slim_components.h"
#include "slim_icons.h"

NS_ASSUME_NONNULL_BEGIN

/* The surfaces and inks the demo names. */
#define DEMO_GROUND "tug7-surface-global-primary-normal-default-rest"
#define DEMO_SUNKEN "tug7-surface-global-primary-normal-sunken-rest"
#define DEMO_INK "tug7-element-global-text-normal-default-rest"
#define DEMO_MUTED "tug7-element-global-text-normal-muted-rest"
#define DEMO_LINE "tug7-element-global-border-normal-default-rest"
#define DEMO_ACCENT "tug7-element-global-fill-normal-accent-rest"
#define DEMO_FAMILY "\"IBM Plex Sans\", system-ui"

#define DEMO_COUNT(array) ((int)(sizeof(array) / sizeof(array)[0]))
#define DEMO_MENU(items) ((slim_menu){(items), DEMO_COUNT(items)})

typedef NSString *_Nonnull (^DemoString)(void);
typedef void (^DemoAct)(SlakPart *part);
typedef void (^DemoPick)(SlakMenu *menu);

/* One line of text with its top left at `origin`, cut to `width` when that is
 * over 0, and its box. */
slim_rect demo_text(slim_display_list *list, slim_ui *ui, slim_id itemId, slim_point origin, float size, int weight,
                    slim_color ink, const char *text, float width);

/* ---- The theme ------------------------------------------------------------ */

@interface DemoKit : NSObject
/* Index into `slim_themes`. Setting it tells `themeChanged`. */
@property(nonatomic) int themeIndex;
@property(nonatomic, readonly) const slim_theme *theme;
/* What everything is drawn with. Its theme changes in place, so whoever keeps
 * the pointer, as a field and a menu do, follows. */
@property(nonatomic, readonly) slim_ui *ui;
/* Every theme's name with a capital, in the order of `slim_themes`, and a
 * drawing context of each. */
@property(nonatomic, readonly) const char *const _Nonnull *_Nonnull themeNames;
- (slim_ui *)uiOfTheme:(int)index;
- (slim_color)color:(const char *)token;
@property(nonatomic, copy, nullable) void (^themeChanged)(void);
/* When every pane's tooltips open, where they stand and how they come and go:
 * AppKit's own, until the Controls pane sets them. */
@property(nonatomic) slak_tooltip_choices tooltipChoices;
/* `surface` takes them, now and whenever they change. */
- (void)giveTooltips:(SlakSurface *)surface;
/* Says `text` in the status bar. */
- (void)note:(NSString *)text;
@property(nonatomic, copy, nullable) void (^noted)(NSString *text);
@end

/* ---- A scroller ----------------------------------------------------------- */

/* Slak's scroller for a scroll view whose own are hidden: a thumb moved as a
 * layer, which drags, and a track that jumps. */
@interface DemoScroller : NSObject <SlakViewInput>
- (instancetype)initWithKit:(DemoKit *)kit scroll:(NSScrollView *)scroll;
@property(nonatomic, readonly) SlakView *view;
/* Called as the scroll view moves. */
@property(nonatomic, copy, nullable) void (^moved)(void);
- (void)place;
@end

/* ---- A pane --------------------------------------------------------------- */

/* A plain view, y down, that lays its subviews out with a block. */
@interface DemoPaneView : NSView
@property(nonatomic, copy, nullable) void (^onLayout)(NSSize size);
@end

@interface DemoPane : NSObject <SlakFieldDelegate>
- (instancetype)initWithKit:(DemoKit *)kit name:(const char *)name title:(NSString *)title hint:(NSString *)hint;
@property(nonatomic, readonly) DemoKit *kit;
@property(nonatomic, readonly) DemoPaneView *view;
@property(nonatomic, readonly) SlakContainer *container;
@property(nonatomic, readonly) SlakSurface *surface;
@property(nonatomic, readonly) slim_id root;

/* The slak views of the pane in Tab's order, and the one the keyboard starts
 * on. A subclass with more than the first adds its own. */
@property(nonatomic, readonly) NSArray<SlakView *> *slakViews;
@property(nonatomic, readonly) NSView *firstView;
/* A subclass's: the pane came on screen or left it, the theme changed. */
- (void)shown:(BOOL)shown;
- (void)themeChanged;

/* Gives `surface` the theme: its ground, its marks, every part and tooltip again. */
- (void)dress:(SlakSurface *)surface ground:(const char *)token;

/* Parts. A name is unique in its pane, and a label outlives it. */
- (slim_id)idOf:(const char *)name;
- (SlakPart *)text:(const char *)name size:(float)size weight:(int)weight ink:(const char *)ink value:(DemoString)value;
- (SlakPart *)button:(const char *)name look:(slim_push_button)look act:(DemoAct)act;
- (SlakPart *)toggle:(const char *)name look:(slim_push_button)look act:(DemoAct)act;
- (SlakPart *)switchNamed:(const char *)name look:(slim_switch)look act:(DemoAct)act;
- (SlakPart *)segments:(const char *)name look:(slim_segmented_control)look selected:(int)selected act:(DemoAct)act;
- (SlakPart *)badge:(const char *)name look:(slim_badge)look value:(nullable DemoString)value;
/* A popup button that shows `value`, as wide as the widest of `labels`. */
- (SlakPart *)popup:(const char *)name
             labels:(const char *const _Nullable *_Nullable)labels
              count:(int)count
              value:(DemoString)value
               menu:(SlakMenu * (^)(void))menu;
- (SlakPart *)field:(const char *)name width:(float)width look:(slim_text_field)look;
- (void)on:(SlakPart *)part do:(DemoAct)act;
/* A tooltip for `part`, with a shortcut beside the text or none; and one for
 * each segment of a segmented control. */
- (void)tip:(SlakPart *)part text:(NSString *)text shortcut:(nullable NSString *)shortcut;
- (void)tip:(SlakPart *)part each:(NSArray<NSString *> *)texts;

/* A menu whose pick runs `pick`. */
- (SlakMenu *)menu:(slim_menu)menu pick:(DemoPick)pick;
/* A menu of `labels` with one checked. */
- (SlakMenu *)choices:(const char *const _Nonnull *_Nonnull)labels
                count:(int)count
              checked:(int)checked
                 pick:(DemoPick)pick;

/* Places `parts` on a line from `at`, `gap` apart, centred on `height`, and
 * gives the x past the last. */
- (float)line:(NSArray<SlakPart *> *)parts at:(slim_point)at gap:(float)gap height:(float)height;
@end

NS_ASSUME_NONNULL_END
