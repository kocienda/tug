/*
 * fields.h — the gallery's page of live text fields: a form, a scrolling list
 * whose rows are renamed in place, and one field with each of the system's
 * text features on a switch.
 *
 * The form and the list stand where the native reference window has its own
 * (`tugslim/reference/Fields.m`), under the same names, so a reading makes
 * one gesture in both. Under `SLIM_READING_FIELDS` the page leaves out the
 * features, which would add stops the reference has not got, adds the
 * reference's Fields menu, and writes what its fields do in the reference's
 * words when a trace is open.
 */
#import <AppKit/AppKit.h>

#import "SlakContainer.h"
#import "SlakSurface.h"

#include "slim_tokens.h"

NS_ASSUME_NONNULL_BEGIN

@interface SlakFieldsPage : NSObject
- (instancetype)initWithTheme:(const slim_theme *)theme;
- (instancetype)init NS_UNAVAILABLE;
/* The view that holds the form, the list and a status strip, sized to
 * `contentSize`. */
@property(nonatomic, readonly) NSView *view;
@property(nonatomic, readonly) NSSize contentSize;
/* The view the window should make first responder: the list, as in the
 * reference. */
@property(nonatomic, readonly) NSView *initialFirstResponder;
/* A menu bar with an Edit menu, which is how Undo, Cut, Copy, Paste and
 * Select All reach a field by their keys. */
- (NSMenu *)menuBar;
/* Where the page's parts are, as `slak_parts.h` writes them, under the
 * reference's names. */
- (NSString *)partLines;

/* What a test drives. */
@property(nonatomic, readonly) SlakContainer *form, *namesContainer;
@property(nonatomic, readonly) SlakSurface *formSurface, *namesSurface;
@property(nonatomic, readonly) SlakPart *first, *list, *rename;
/* The field the features are for, nil under a reading, and their switches. */
@property(nonatomic, readonly, nullable) SlakPart *featured;
@property(nonatomic, readonly) NSArray<SlakPart *> *featureSwitches;
- (NSString *)nameOfRow:(int)row;
/* Opens the rename on `row`, its name all selected, as a double click does. */
- (void)renameRow:(int)row;
@end

NS_ASSUME_NONNULL_END
