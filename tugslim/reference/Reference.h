/*
 * Reference.h — the native reference window: AppKit's own controls, each
 * subclassed only to write down what it is asked and what it does.
 *
 * This is a study tool. It is what slak is read against, never part of slak:
 * it is built into `tugslim-reference`, never into `libtugslim.a` and never
 * into the app. It holds one native control for each slim primitive that
 * takes input (a table of rows, a push button, a segmented control and a
 * switch) and one plain view that reports hover, in a key-view loop under a
 * menu bar with an Edit menu, and writes every event, call, delegate method,
 * notification, action and change of state as one line of `slak_trace.h`.
 *
 * A line names its view by a short fixed name: `table`, `button`,
 * `segments`, `switch`, `hover`, and beside them `scroll`, `clip`, `window`,
 * `other` (the second window), `app` and `owner` (the delegate and target).
 */
#import <AppKit/AppKit.h>

#import "slak_parts.h"
#import "slak_trace.h"

NS_ASSUME_NONNULL_BEGIN

/* The fixed short name of a view or object of the reference window, or its
 * class name when it is none of them; `nil` for nil. */
const char *RefName(id _Nullable object);

/* The table's selected rows, joined by commas, or `none`. */
NSString *RefSelection(NSTableView *table);

@interface RefWindow : NSWindow
/* The name the window's lines carry. */
@property(nonatomic, copy) NSString *name;
/* Kept where it is put, even off every screen, for the self-driven pass. */
@property(nonatomic) BOOL staysOffScreen;
@end

@interface RefApplication : NSApplication
/* A window the app answers as its key and main window, for the self-driven
 * pass, whose window can never really be key. */
@property(nonatomic, weak, nullable) NSWindow *pretendKeyWindow;
/* Whether an action is on its way through `sendAction:to:from:`. */
@property(nonatomic, readonly) BOOL sendingAction;
/* Whether an event is on its way through `sendEvent:`. */
@property(nonatomic, readonly) BOOL sendingEvent;
@end

@interface RefOwner : NSObject <NSApplicationDelegate, NSWindowDelegate, NSTableViewDataSource, NSTableViewDelegate>

/* Words shown in the window's title after its name: the gesture a reading
 * asks for. */
@property(nonatomic, copy) NSString *note;
/* The table takes multiple selection. */
@property(nonatomic) BOOL multi;
/* The table, the scroll view and the clip view override `scrollWheel:`,
 * which takes them out of responsive scrolling and shows every scroll event
 * of a gesture on the main thread. */
@property(nonatomic) BOOL legacyScroll;
/* Run the self-driven pass off screen and quit. */
@property(nonatomic) BOOL script;
/* The segmented control starts with no segment selected. */
@property(nonatomic) BOOL segmentsNone;
/* A `look` line each time a control's rendered bitmap changes. */
@property(nonatomic) BOOL looks;
/* The controls and the table start disabled. */
@property(nonatomic) BOOL disabled;
/* Where to write the window's parts once it is shown, for `tugslim-drive`
 * to aim at (`slak_parts.h`); nil writes nothing. */
@property(nonatomic, copy, nullable) NSString *partsPath;
/* Writes where the segmented control's keyboard mark stands when it has
 * moved since it was last written. */
- (void)noteSegmentMark;
/* Under --looks, writes a `look` line for each control whose rendered
 * bitmap changed since it was last read. */
- (void)sampleLooks;

@property(nonatomic, readonly) RefWindow *window;
@property(nonatomic, readonly) NSTableView *table;
@property(nonatomic, readonly) NSScrollView *scroll;
@property(nonatomic, readonly) NSButton *button;
@property(nonatomic, readonly) NSSegmentedControl *segments;
@property(nonatomic, readonly) NSSwitch *toggle;
@property(nonatomic, readonly) NSView *hover;
@property(nonatomic, readonly, nullable) RefWindow *otherWindow;

@end

/*
 * The table changed as a host changes one (Changes.m). With
 * SLIM_READING_CHANGES set the table's rows are a model of titles the
 * reference holds, a Rows menu inserts, removes, moves and reloads them
 * through `NSTableView`'s own verbs, singly and inside a begin/end pair, and
 * an Effect menu chooses the animation options. The log gains a line each
 * time the data source is asked for the count or a cell, each time a row
 * view is added or removed, and, under SLIM_READING_HEIGHTS, each time a
 * row's height is asked. Around every change the row views' presentation
 * frames and opacity are sampled, so an animation's duration and curve are
 * read from the log. Without the variable none of this is on and the table
 * is the one every earlier reading read.
 */
BOOL RefChangesOn(void);

/* The rows a reading's environment gives: their count and the title row
 * `row` has before anything changes them. */
NSInteger RefRowCount(void);
NSString *RefRowTitle(NSInteger row);

@interface RefOwner (Changes)
/* The model's row count and a row's title, read by the data source. */
- (NSInteger)changesRowCount;
- (NSString *)changesTitleForRow:(NSInteger)row;
/* Fills the model and watches the scroll view's live scrolls. */
- (void)startChanges;
/* Adds the Rows and Effect menus to the menu bar. */
- (void)addChangesMenus:(NSMenu *)bar;
@end

/*
 * Native text fields in the window (Fields.m). With SLIM_READING_FIELDS set
 * the table is made shorter and five fields stand above it, in the key-view
 * loop between the table and the button: `first` and `second` with a few
 * words, `long` with more than it can show, `empty` with a placeholder and
 * `locked`, read-only. The Edit menu gains undo, redo and the pasteboard,
 * and a Fields menu does to `first` what an owner might while it is edited.
 * The log gains the fields' calls and their delegate's, and the editor's
 * text and selection as they change. Without the variable none of this is on.
 */
BOOL RefFieldsOn(void);
/* The name of a field or of a field editor (`editor`), or NULL. */
const char *_Nullable RefFieldName(id object);

@interface RefOwner (Fields)
/* The table's frame while the fields stand above it. */
- (NSRect)fieldsScrollFrame;
- (void)buildFields;
- (void)addFieldParts:(NSMutableString *)lines;
- (void)addFieldMenus:(NSMenu *)bar edit:(NSMenu *)edit;
- (void)sampleFields;
- (void)stopFields;
@end

/*
 * Native menus in the window (Menus.m). With SLIM_READING_MENUS set the
 * table is made shorter, three buttons stand above it in the key-view loop
 * between the table and the button, `popup`, `pulldown` and `tallpopup`, the
 * table has a context menu with an item of every kind and the hover view one
 * too tall for the screen. The log gains the menus' delegate calls and
 * notifications, the events their loop takes, where their items stand, and
 * their windows as the window server has them. Without the variable none of
 * this is on.
 */
BOOL RefMenusOn(void);
/* The name of one of those buttons, or NULL. */
const char *_Nullable RefMenuName(id object);

@interface RefOwner (Menus)
/* The table's frame while the buttons stand above it. */
- (NSRect)menusScrollFrame;
- (void)addMenusMenu:(NSMenu *)bar;
- (void)buildMenus;
- (void)addMenuParts:(NSMutableString *)lines;
- (void)menuLoopTook:(nullable NSEvent *)event;
- (void)stopMenus;
@end

/*
 * Native tooltips in the window (Tips.m). With SLIM_READING_TIPS set the
 * table is made shorter and three controls stand above it: `locked`, a
 * disabled button, `wraps`, a button whose tooltip is long, and `tipfield`, a
 * text field. They, the button, each segment, the switch and each of the
 * table's rows have tooltips; the hover view has none. The log gains the
 * tooltips' windows as the window server has them, every place the pointer
 * is, and where each control stands on the screen. Without the variable none
 * of this is on, and no view has a tooltip.
 */
BOOL RefTipsOn(void);
/* The name of one of those controls, or NULL. */
const char *_Nullable RefTipName(id object);
NSString *RefTipForRow(NSInteger row);

@interface RefOwner (Tips)
/* The table's frame while the controls stand above it. */
- (NSRect)tipsScrollFrame;
- (void)addTipsMenu:(NSMenu *)bar;
- (void)buildTips;
- (void)addTipParts:(NSMutableString *)lines;
- (void)stopTips;
@end

@interface RefOwner (Script)
/* Sends the window keys and presses made in the process, each under a line
 * naming it, then quits. It shows that the tool works; it cannot show what a
 * real device or an active app changes. */
- (void)runScript;
@end

NS_ASSUME_NONNULL_END
