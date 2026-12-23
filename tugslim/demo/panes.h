/*
 * panes.h — the demo's six panes.
 */
#import "kit.h"

NS_ASSUME_NONNULL_BEGIN

/* A long list, its changes and its rename, beside the task selected. A title the
 * list cuts off is whole in a tooltip, and the panel's says what the task holds. */
@interface DemoTasksPane : DemoPane
- (instancetype)initWithKit:(DemoKit *)kit;
- (void)newTask;
- (void)duplicateTask;
- (void)renameTask;
- (void)deleteTask;
- (void)moveUp;
- (void)moveDown;
- (void)selectRow:(int)row;
- (void)filterFor:(NSString *)text;
/* The middle of a row's title, in the pane's points. */
- (NSPoint)titleOfRow:(int)row;
@end

/* Every control, in every look, which one switch disables, each with a tooltip;
 * and the settings of every pane's tooltips. */
@interface DemoControlsPane : DemoPane
- (instancetype)initWithKit:(DemoKit *)kit;
/* Every pane's tooltips behave as `choices` say, and the settings show it. */
- (void)choose:(slak_tooltip_choices)choices;
@end

/* Text fields, and the system's text features on switches. */
@interface DemoTextPane : DemoPane
- (instancetype)initWithKit:(DemoKit *)kit;
@end

/* Every icon slim has, and some of the system's symbols, each with its name. */
@interface DemoIconsPane : DemoPane
- (instancetype)initWithKit:(DemoKit *)kit;
@end

/* A card for each theme, drawn in it. */
@interface DemoThemesPane : DemoPane
- (instancetype)initWithKit:(DemoKit *)kit;
@end

/* One moving display list, drawn by Metal and by Core Graphics. */
@interface DemoDrawingPane : DemoPane
- (instancetype)initWithKit:(DemoKit *)kit;
/* What each backend's last half second came to. */
- (NSString *)reading;
@end

NS_ASSUME_NONNULL_END
