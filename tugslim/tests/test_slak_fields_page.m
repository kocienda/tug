/*
 * test_slak_fields_page.m — the gallery's page of live fields, in a window
 * off screen: one editor for its two surfaces, the rename's policy, and the
 * switches of the system's text features.
 */
#import <AppKit/AppKit.h>

#import "SlimFonts.h"
#import "fields.h"

#include "slim_test.h"

static NSWindow *stand(SlakFieldsPage *page) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
      [NSApplication sharedApplication];
      NSURL *fonts = SlimDeckFontDirectory();
      if (fonts) {
          SlimRegisterFontsInDirectory(fonts);
      }
    });
    NSWindow *window = [[NSWindow alloc] initWithContentRect:NSMakeRect(-4000, -4000, page.contentSize.width,
                                                                        page.contentSize.height)
                                                   styleMask:NSWindowStyleMaskTitled
                                                     backing:NSBackingStoreBuffered
                                                       defer:NO];
    window.releasedWhenClosed = NO;
    window.animationBehavior = NSWindowAnimationBehaviorNone;
    for (SlakContainer *container in @[ page.form, page.namesContainer ]) {
        container.slakView.windowVisibleOverride = @YES;
        container.slakView.windowKeyOverride = @YES;
        container.slakView.appActiveOverride = @YES;
        container.slakView.fullKeyboardAccessOverride = @NO;
    }
    /* Ordering the window in gives the list the keyboard. */
    slim_test_clear_event();
    window.contentView = page.view;
    window.initialFirstResponder = page.initialFirstResponder;
    [window orderBack:nil];
    [window makeFirstResponder:page.initialFirstResponder];
    return window;
}

static SlakFieldsPage *made(void) {
    return [[SlakFieldsPage alloc] initWithTheme:slim_theme_named("ironclad")];
}

static void type(NSTextView *editor, NSString *text) {
    [editor insertText:text replacementRange:NSMakeRange(NSNotFound, 0)];
}

/* Tab leaves the list for the form's first field, and Shift-Tab leaves the
 * form for the list; an edit in one surface ends one in the other. */
static void one_editor_serves_both_surfaces(void) {
    SlakFieldsPage *page = made();
    NSWindow *window = stand(page);
    slim_test_press_key(window, @"\t", 48, 0);
    printf("# after Tab the keyboard is on %s, the list's stop %s, the form's %s\n",
           window.firstResponder.className.UTF8String, page.namesSurface.keyPart ? "set" : "unset",
           page.formSurface.keyPart ? "set" : "unset");
    SLIM_CHECK_MSG(page.formSurface.editedField == page.first && window.firstResponder == page.form.editor,
                   "Tab goes from the list into the form's first field");
    NSTextView *editor = page.form.editor;
    type(editor, @"typed");
    [page renameRow:3];
    SLIM_CHECK_MSG(!page.form.editor && [page.first.stringValue isEqualToString:@"typed"],
                   "a rename begun in the list ends the form's edit and keeps its text");
    SLIM_CHECK_MSG(page.namesContainer.editor == editor && window.firstResponder == editor,
                   "and the same editor stands in the list");
    [page.namesSurface endEditing];
    [page.formSurface beginEditing:page.first];
    [page.form.editor doCommandBySelector:@selector(insertBacktab:)];
    SLIM_CHECK_MSG(!page.form.editor && window.firstResponder == page.namesContainer.slakView,
                   "Shift-Tab from the first field goes back to the list");
    [window close];
}

static void a_rename_is_kept_or_dropped_by_its_owner(void) {
    SlakFieldsPage *page = made();
    NSWindow *window = stand(page);
    [page renameRow:2];
    NSTextView *editor = page.namesContainer.editor;
    SLIM_CHECK(editor);
    SLIM_CHECK_MSG([editor.string isEqualToString:@"name 2"] && editor.selectedRange.length == 6,
                   "it opens with its name selected");
    type(editor, @"kept");
    [editor doCommandBySelector:@selector(insertNewline:)];
    SLIM_CHECK_MSG([[page nameOfRow:2] isEqualToString:@"kept"] && page.rename.row == -1 && !page.namesContainer.editor,
                   "Return keeps the new name and closes it");
    [page renameRow:2];
    type(page.namesContainer.editor, @"dropped");
    [page.namesContainer.editor doCommandBySelector:@selector(cancelOperation:)];
    SLIM_CHECK_MSG([[page nameOfRow:2] isEqualToString:@"kept"] && page.rename.row == -1,
                   "Escape goes back to the old one");
    SLIM_CHECK_MSG(window.firstResponder == page.namesContainer.slakView, "and the list has the keyboard");
    [window close];
}

/* Each switch turns on the one feature it names, in the edit under way. */
static void each_switch_turns_on_its_feature(void) {
    SlakFieldsPage *page = made();
    NSWindow *window = stand(page);
    SLIM_CHECK_MSG(page.featureSwitches.count == 14, "there is a switch for each feature");
    [page.formSurface beginEditing:page.featured];
    SLIM_CHECK(!page.form.editor.continuousSpellCheckingEnabled && !page.form.editor.automaticQuoteSubstitutionEnabled);
    SlakPart *spelling = page.featureSwitches[0];
    spelling.on = YES;
    [NSApp sendAction:spelling.action to:spelling.target from:spelling];
    SLIM_CHECK_MSG(page.featured.continuousSpellCheckingEnabled && page.form.editor.continuousSpellCheckingEnabled,
                   "the switch reaches the edit under way");
    SLIM_CHECK_MSG(!page.form.editor.automaticQuoteSubstitutionEnabled, "and turns on nothing else");
    for (SlakPart *part in page.featureSwitches) {
        part.on = YES;
        [NSApp sendAction:part.action to:part.target from:part];
    }
    SLIM_CHECK_MSG(page.featured.writingToolsEnabled && page.featured.accentPopupEnabled &&
                       page.form.editor.automaticQuoteSubstitutionEnabled,
                   "every switch names a feature the field has");
    [page.formSurface beginEditing:page.first];
    SLIM_CHECK_MSG(!page.form.editor.continuousSpellCheckingEnabled, "the next field has none of them");
    [window close];
}

const slim_test_case slak_fields_page_tests[] = {
    {"slak fields page: one editor serves the form and the list", one_editor_serves_both_surfaces},
    {"slak fields page: a rename is kept or dropped by its owner", a_rename_is_kept_or_dropped_by_its_owner},
    {"slak fields page: each switch turns on its feature", each_switch_turns_on_its_feature},
    {NULL, NULL},
};
