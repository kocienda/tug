/*
 * panes.h — the demo's six panes.
 */
#import "kit.h"

NS_ASSUME_NONNULL_BEGIN

/* A long list, its changes and its rename, beside the task selected. */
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
@end

/* Every control, in every look, which one switch disables. */
@interface DemoControlsPane : DemoPane
- (instancetype)initWithKit:(DemoKit *)kit;
@end

/* Text fields, and the system's text features on switches. */
@interface DemoTextPane : DemoPane
- (instancetype)initWithKit:(DemoKit *)kit;
@end

/* Every icon slim has, and some of the system's symbols. */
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
