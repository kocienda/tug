/*
 * test_slak_field.m — a field part, at rest and edited, in windows off
 * screen.
 *
 * The first cases are the agreement: a field drawn by slak, text and all,
 * against the same field with the editor over it drawing the text, pixel for
 * pixel. The rest follow a field's text to the editor and back.
 */
#import <AppKit/AppKit.h>

#import "SlakBackend.h"
#import "SlakContainer.h"
#import "SlakSurface.h"
#import "SlimFonts.h"

#include <stdio.h>
#include <stdlib.h>

#include "slim_test.h"

enum { kWidth = 260, kHeight = 60 };

/* A window that says its scale is what the test wants, whatever the screen's
 * is, so both scales are drawn on any machine. */
@interface TestScaledWindow : NSWindow
@property(nonatomic) CGFloat testScale;
@end

@implementation TestScaledWindow
- (CGFloat)backingScaleFactor {
    return _testScale > 0 ? _testScale : [super backingScaleFactor];
}
@end

/* A container of one surface over an opaque ground, in a window. */
@interface TestFieldPage : NSObject {
  @public
    slim_measurer measurer;
    slim_ui ui;
}
@property(nonatomic) TestScaledWindow *window;
@property(nonatomic) SlakContainer *container;
@property(nonatomic) SlakSurface *surface;
@property(nonatomic) slim_color ground;
@property(nonatomic) CGFloat scale;
@end

@implementation TestFieldPage

- (instancetype)initWithTheme:(const char *)theme scale:(CGFloat)scale {
    if ((self = [super init])) {
        [NSApplication sharedApplication];
        static dispatch_once_t once;
        dispatch_once(&once, ^{
          NSURL *fonts = SlimDeckFontDirectory();
          if (fonts) {
              SlimRegisterFontsInDirectory(fonts);
          }
        });
        measurer = SlimCoreTextMeasurer();
        slim_ui_init(&ui, slim_theme_named(theme), &measurer);
        _scale = scale;
        _ground = slim_token_color(ui.theme, "tug7-surface-global-primary-normal-default-rest", slim_rgba(0, 0, 0, 1));
        NSRect frame = NSMakeRect(0, 0, kWidth, kHeight);
        SlakView *view = [[SlakView alloc] initWithFrame:frame];
        view.windowVisibleOverride = @YES;
        view.background = _ground;
        _container = [[SlakContainer alloc] initWithSlakView:view];
        _surface = [[SlakSurface alloc] initWithView:view root:slim_id_child(slim_id_root(), "field-test")];
        _window = [[TestScaledWindow alloc] initWithContentRect:NSMakeRect(-4000, -4000, kWidth, kHeight)
                                                      styleMask:NSWindowStyleMaskBorderless
                                                        backing:NSBackingStoreBuffered
                                                          defer:NO];
        _window.releasedWhenClosed = NO;
        _window.testScale = scale;
        [_window.contentView addSubview:_container];
        view.scale = scale;
    }
    return self;
}

- (SlakPart *)add:(slim_text_field)look id:(const char *)name at:(slim_point)origin width:(float)width {
    return [_surface addFieldWithId:slim_id_child(slim_id_root(), name) at:origin width:width ui:&ui look:look];
}

/* What the container shows, `mode` 0 by its layers and 1 as AppKit draws a
 * view into a bitmap: each view by itself, on clear, and laid on the last. */
- (NSData *)shown:(int)mode {
    [_window displayIfNeeded];
    size_t w = (size_t)(kWidth * _scale), h = (size_t)(kHeight * _scale);
    NSMutableData *px = [NSMutableData dataWithLength:w * h * 4];
    CGColorSpaceRef srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef ctx = CGBitmapContextCreate(px.mutableBytes, w, h, 8, w * 4, srgb,
                                             (CGBitmapInfo)kCGImageAlphaPremultipliedFirst | kCGBitmapByteOrder32Little);
    CGColorSpaceRelease(srgb);
    if (mode == 0) {
        CGContextTranslateCTM(ctx, 0, h);
        CGContextScaleCTM(ctx, _scale, -_scale);
        [_container.layer renderInContext:ctx];
    } else {
        /* The slak view hosts its layers and draws nothing for AppKit, so
         * the field is played under the editor's own drawing. */
        CGContextScaleCTM(ctx, _scale, _scale);
        CGContextSaveGState(ctx);
        CGContextTranslateCTM(ctx, 0, kHeight);
        CGContextScaleCTM(ctx, 1, -1);
        [_container.slakView.layer renderInContext:ctx];
        CGContextRestoreGState(ctx);
        NSView *clip = _container.editor.superview;
        NSRect frame = [_container convertRect:clip.bounds fromView:clip];
        NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL
                                                                       pixelsWide:lround(frame.size.width * _scale)
                                                                       pixelsHigh:lround(frame.size.height * _scale)
                                                                    bitsPerSample:8
                                                                  samplesPerPixel:4
                                                                         hasAlpha:YES
                                                                         isPlanar:NO
                                                                   colorSpaceName:NSCalibratedRGBColorSpace
                                                                      bytesPerRow:0
                                                                     bitsPerPixel:0];
        rep = [rep bitmapImageRepByRetaggingWithColorSpace:NSColorSpace.sRGBColorSpace];
        rep.size = frame.size;
        [clip cacheDisplayInRect:clip.bounds toBitmapImageRep:rep];
        frame.origin.y = kHeight - NSMaxY(frame);
        CGContextDrawImage(ctx, frame, rep.CGImage);
    }
    CGContextRelease(ctx);
    return px;
}

@end

/* How many pixels of `shown` differ from `want`, and by how much at most;
 * and how many of `want` are not its top left one's colour. */
typedef struct {
    int differ, most, ink;
} pixel_diff;

static pixel_diff compare(NSData *shown, SlimPixels *want) {
    pixel_diff d = {0, 0, 0};
    const uint8_t *a = shown.bytes, *b = want.data.bytes;
    for (NSUInteger y = 0; y < want.height; y++) {
        for (NSUInteger x = 0; x < want.width; x++) {
            const uint8_t *p = a + (y * want.width + x) * 4, *q = b + y * want.bytesPerRow + x * 4;
            int most = 0;
            bool ink = false;
            for (int k = 0; k < 4; k++) {
                int by = abs(p[k] - q[k]);
                most = by > most ? by : most;
                ink = ink || q[k] != b[k];
            }
            d.differ += most > 0;
            d.most = most > d.most ? most : d.most;
            d.ink += ink;
        }
    }
    return d;
}

/* `field` as slak draws it whole, text and all. */
static SlimPixels *play(TestFieldPage *page, SlakPart *field, slim_text_field look, slim_point origin, float width) {
    slim_display_list list;
    slim_dl_init(&list);
    slim_text_field_draw(&list, &page->ui, field.partId, origin, width, &look);
    SlimPixels *pixels = SlakDrawOffscreen(&list, kWidth, kHeight, (float)page.scale, page.ground, NULL);
    slim_dl_free(&list);
    return pixels;
}

/* One field drawn both ways, with the caret hidden: at rest and edited, what
 * the page shows is what slak draws whole. `typed`, the text is typed into
 * the editor rather than handed to it. False, with `msg` saying where, when
 * they part. */
static bool drawn_alike(const char *theme, CGFloat scale, slim_text_field look, slim_point origin, float width,
                        const char *value, bool typed, char *msg, size_t n) {
    TestFieldPage *page = [[TestFieldPage alloc] initWithTheme:theme scale:scale];
    SlakPart *field = [page add:look id:"field" at:origin width:width];
    field.stringValue = @(value);
    [page.surface refresh];
    slim_text_field whole = look;
    whole.value = value;
    pixel_diff rest = compare([page shown:0], play(page, field, whole, origin, width));
    if (rest.ink < 100 || rest.differ > 0) {
        snprintf(msg, n, "%s @%gx size %d \"%s\" at rest: %d of %d pixels differ, by up to %d", theme, scale, look.size,
                 value, rest.differ, rest.ink, rest.most);
        return false;
    }
    if (typed) {
        field.stringValue = @"";
    }
    if (![page.surface beginEditing:field]) {
        snprintf(msg, n, "%s @%gx: no edit began", theme, scale);
        return false;
    }
    SlakFieldEditor *editor = page.container.editor;
    if (typed) {
        [editor insertText:@(value) replacementRange:NSMakeRange(0, 0)];
        [editor scrollRangeToVisible:NSMakeRange(0, 0)];
    }
    [editor setSelectedRange:NSMakeRange(0, 0)];
    editor.insertionPointColor = NSColor.clearColor;

    whole.focused = true;
    SlimPixels *want = play(page, field, whole, origin, width);

    bool alike = true;
    /* By its layers the same. Drawn on clear and then laid on, a glyph's
     * edge is rounded twice more, its colour and its cover, which comes to
     * two levels of 255 at most. */
    for (int mode = 0; mode < 2 && alike; mode++) {
        pixel_diff d = compare([page shown:mode], want);
        alike = d.ink > 100 && (mode == 0 ? d.differ == 0 : d.most <= 2);
        if (!alike) {
            snprintf(msg, n, "%s @%gx size %d \"%s\"%s, %s: %d of %d pixels differ, by up to %d", theme, scale,
                     look.size, value, typed ? " typed" : "", mode == 0 ? "by layers" : "laid on", d.differ, d.ink,
                     d.most);
        }
    }
    [page.surface endEditing];
    [page.window close];
    return alike;
}

/* Every size, in a dark theme and a light one, at both scales. */
static void field_and_editor_draw_alike(void) {
    static const char *const themes[] = {"ironclad", "sloop"};
    static const char *const values[] = {"Hamburgefi value 0.12 fly", "A value longer than the field it stands in, by far",
                                         "Café 名前 naïve"};
    static char msg[240];
    for (int t = 0; t < 2; t++) {
        for (int size = SLIM_SIZE_SM; size <= SLIM_SIZE_LG; size++) {
            for (int scale = 1; scale <= 2; scale++) {
                for (int v = 0; v < 3; v++) {
                    slim_text_field look = {.size = (slim_size)size};
                    bool alike = drawn_alike(themes[t], scale, look, (slim_point){10, 10}, 220, values[v], v != 1, msg,
                                             sizeof msg);
                    SLIM_CHECK_MSG(alike, msg);
                }
            }
        }
    }
}

/* The looks whose line stands elsewhere or is set otherwise: a weight, a
 * ghost and an in-line field in a line of another size, which puts the text
 * between pixels and, untracked, keeps its ligatures. */
static void field_and_editor_draw_every_type_alike(void) {
    static char msg[240];
    for (int scale = 1; scale <= 2; scale++) {
        slim_type_line line = {13, 600, 17.3f, 0, {0.9f, 0.5f, 0.3f, 1}};
        slim_text_field heavy = {.size = SLIM_SIZE_MD, .weight = 700, .validation = SLIM_VALIDATION_INVALID};
        slim_text_field ghost = {.size = SLIM_SIZE_MD, .ghost = true, .line = line};
        slim_text_field in_line = {.size = SLIM_SIZE_MD, .in_line = true, .line = line};
        /* A pasted tab is kept, and a tab is set the same both ways. */
        slim_text_field plain = {.size = SLIM_SIZE_MD};
        SLIM_CHECK_MSG(drawn_alike("ironclad", scale, plain, (slim_point){10, 10}, 220, "three\tfour\tfive", false, msg,
                                   sizeof msg),
                       msg);
        SLIM_CHECK_MSG(drawn_alike("ironclad", scale, heavy, (slim_point){10, 10}, 220, "office AVATAR", false, msg,
                                   sizeof msg),
                       msg);
        SLIM_CHECK_MSG(drawn_alike("ironclad", scale, ghost, (slim_point){10, 10}, 220, "office AVATAR", false, msg,
                                   sizeof msg),
                       msg);
        SLIM_CHECK_MSG(drawn_alike("ironclad", scale, in_line, (slim_point){10.37f, 10.7f}, 220, "office AVATAR", true, msg,
                                   sizeof msg),
                       msg);
    }
}

#pragma mark - Its text, there and back

/* What the field's own draw put in its item: the text or the placeholder,
 * nil for neither. */
static NSString *drawn_text(TestFieldPage *page, SlakPart *field, const char *child) {
    slim_display_list list;
    slim_dl_init(&list);
    NSString *found = nil;
    for (SlakItem *item in page.container.slakView.items) {
        if (item.itemId == field.partId) {
            item.build(&list, (float)item.frame.size.width, (float)item.frame.size.height);
            const slim_element *el = slim_dl_find(&list, slim_id_child(field.partId, child));
            found = el ? @(slim_dl_string(&list, el->text.text)) : nil;
        }
    }
    slim_dl_free(&list);
    return found;
}

static bool near_color(NSColor *color, slim_color want) {
    NSColor *c = [color colorUsingColorSpace:NSColorSpace.sRGBColorSpace];
    return fabs(c.redComponent - want.r) < 0.01 && fabs(c.greenComponent - want.g) < 0.01 &&
           fabs(c.blueComponent - want.b) < 0.01 && fabs(c.alphaComponent - want.a) < 0.01;
}

static void field_hands_its_text_over_and_back(void) {
    TestFieldPage *page = [[TestFieldPage alloc] initWithTheme:"ironclad" scale:2];
    slim_text_field look = {.size = SLIM_SIZE_MD};
    SlakPart *field = [page add:look id:"field" at:(slim_point){10, 10} width:200];
    field.stringValue = @"main";
    field.placeholder = @"Name";
    [page.surface refresh];
    SLIM_CHECK_MSG(field.kind == SlakPartField && field.box.h == 32 && field.box.w == 200, "a field is measured");
    SLIM_CHECK_MSG([drawn_text(page, field, "text") isEqualToString:@"main"], "at rest slak draws its text");

    NSUInteger draws = [page.container.slakView drawCountForItem:field.partId];
    SLIM_CHECK([page.surface beginEditing:field]);
    SlakFieldEditor *editor = page.container.editor;
    SLIM_CHECK_MSG(page.surface.editedField == field && [editor.string isEqualToString:@"main"],
                   "the editor holds the text");
    SLIM_CHECK_MSG(!drawn_text(page, field, "text") && !drawn_text(page, field, "placeholder"),
                   "and slak draws none beneath it");
    SLIM_CHECK_MSG([page.container.slakView drawCountForItem:field.partId] > draws, "the field was drawn again without it");
    const slim_theme *theme = page->ui.theme;
    slim_color clear = {0, 0, 0, 0};
    SLIM_CHECK_MSG(near_color(editor.insertionPointColor,
                              slim_token_color(theme, "tug7-element-field-text-normal-plain-rest", clear)),
                   "the caret is the text's colour");
    SLIM_CHECK_MSG(
        near_color(editor.selectedTextAttributes[NSBackgroundColorAttributeName],
                   slim_token_color(theme, "tug7-surface-selection-primary-normal-plain-rest", clear)) &&
            near_color(editor.selectedTextAttributes[NSForegroundColorAttributeName],
                       slim_token_color(theme, "tug7-element-selection-text-normal-plain-rest", clear)),
        "the selection takes the card's tokens");

    [editor insertText:@"trunk" replacementRange:NSMakeRange(0, 4)];
    SLIM_CHECK_MSG([field.stringValue isEqualToString:@"trunk"], "typing is the field's value as it is typed");
    [editor insertText:@"" replacementRange:NSMakeRange(0, 5)];
    SLIM_CHECK_MSG([drawn_text(page, field, "placeholder") isEqualToString:@"Name"],
                   "emptied, the placeholder shows under the editor");
    field.stringValue = @"set";
    SLIM_CHECK_MSG([editor.string isEqualToString:@"set"] && !drawn_text(page, field, "placeholder"),
                   "a value set mid-edit is the editor's");
    [editor insertText:@"x" replacementRange:NSMakeRange(3, 0)];
    NSRange run;
    NSDictionary *worn = [editor.textStorage attributesAtIndex:0 effectiveRange:&run];
    SLIM_CHECK_MSG(run.length == 4 && [worn[NSKernAttributeName] doubleValue] > 0,
                   "all of it in the field's type");

    SLIM_CHECK_MSG([page.surface endEditing] && !page.surface.editedField && !page.container.editor, "its owner ends it");
    SLIM_CHECK_MSG([field.stringValue isEqualToString:@"setx"] &&
                       [drawn_text(page, field, "text") isEqualToString:@"setx"],
                   "and slak draws the new text");
    SLIM_CHECK(page->ui.missing == 0);
    [page.window close];
}

/* The one editor goes from field to field in each one's own type, and what
 * may not be edited is refused with nothing changed. */
static void fields_share_the_editor(void) {
    TestFieldPage *page = [[TestFieldPage alloc] initWithTheme:"sloop" scale:1];
    SlakPart *small = [page add:(slim_text_field){.size = SLIM_SIZE_SM} id:"a" at:(slim_point){0, 0} width:100];
    SlakPart *large = [page add:(slim_text_field){.size = SLIM_SIZE_LG} id:"b" at:(slim_point){110, 0} width:100];
    small.stringValue = @"a";
    large.stringValue = @"b";
    [page.surface refresh];
    SLIM_CHECK([page.surface beginEditing:small]);
    SlakFieldEditor *editor = page.container.editor;
    CGFloat smaller = editor.font.pointSize;
    [editor insertText:@"aa" replacementRange:NSMakeRange(0, 1)];
    SLIM_CHECK([page.surface beginEditing:large]);
    SLIM_CHECK_MSG(page.container.editor == editor && page.surface.editedField == large &&
                       [small.stringValue isEqualToString:@"aa"] && [editor.string isEqualToString:@"b"],
                   "beginning in one ends the other, which keeps its text");
    SLIM_CHECK_MSG(editor.font.pointSize > smaller, "the editor wears the new field's type");
    SLIM_CHECK_MSG([drawn_text(page, small, "text") isEqualToString:@"aa"], "and slak draws the first again");
    SLIM_CHECK([page.surface endEditing] && !page.surface.editedField && [page.surface endEditing]);

    small.enabled = NO;
    SLIM_CHECK_MSG(![page.surface beginEditing:small], "a disabled field is not edited");
    large.fieldLook = (slim_text_field){.size = SLIM_SIZE_LG, .read_only = true};
    SLIM_CHECK_MSG([page.surface beginEditing:large] && !page.container.editor.editable,
                   "a read-only one is, and its text cannot be changed (R38-locked)");
    SLIM_CHECK([page.surface endEditing]);
    [page.window close];

    SlakView *bare = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, 100, 40)];
    SlakSurface *alone = [[SlakSurface alloc] initWithView:bare root:slim_id_root()];
    SlakPart *field = [alone addFieldWithId:7
                                         at:(slim_point){0, 0}
                                      width:80
                                         ui:&page->ui
                                       look:(slim_text_field){.size = SLIM_SIZE_MD}];
    SLIM_CHECK_MSG(![alone beginEditing:field], "one whose view has no container is not edited");
}

/* The editor goes with its field as the field is moved and widened. */
static void editor_goes_with_its_field(void) {
    TestFieldPage *page = [[TestFieldPage alloc] initWithTheme:"ironclad" scale:2];
    SlakPart *field = [page add:(slim_text_field){.size = SLIM_SIZE_MD} id:"field" at:(slim_point){10, 10} width:100];
    field.stringValue = @"main";
    [page.surface refresh];
    SLIM_CHECK([page.surface beginEditing:field]);
    NSRect was = page.container.editor.superview.frame;
    [page.surface movePart:field to:(slim_point){30, 14}];
    SLIM_CHECK(NSEqualRects(page.container.editor.superview.frame, NSOffsetRect(was, 20, 4)));
    field.fieldWidth = 140;
    NSRect wide = page.container.editor.superview.frame;
    SLIM_CHECK_MSG(field.box.w == 140 && wide.size.width == was.size.width + 40, "and takes its new width");
    [page.surface endEditing];
    [page.window close];
}

/* A test's window is never key, where AppKit paints a selection its own grey:
 * light under a dark ink and dark under a light one, whatever appearance the
 * system is in. */
static void a_selection_can_be_read_in_a_window_that_is_not_key(void) {
    const char *themes[] = {"ironclad", "sloop"};
    for (int i = 0; i < 2; i++) {
        for (int dark = 0; dark < 2; dark++) {
            TestFieldPage *page = [[TestFieldPage alloc] initWithTheme:themes[i] scale:1];
            page.window.appearance =
                [NSAppearance appearanceNamed:dark ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua];
            slim_text_field look = {.size = SLIM_SIZE_MD};
            SlakPart *field = [page add:look id:"field" at:(slim_point){10, 10} width:220];
            field.stringValue = @"selected";
            [page.surface refresh];
            SLIM_CHECK([page.surface beginEditing:field]);
            slim_text_field_line line = slim_text_field_line_at(&page->ui, field.origin, field.fieldWidth, &look);
            const uint8_t *shown = [page shown:0].bytes;
            size_t x = (size_t)line.clip.x + 1, y = (size_t)line.clip.y + 2;
            const uint8_t *p = shown + (y * (size_t)kWidth + x) * 4;
            float ground = (0.0722f * p[0] + 0.7152f * p[1] + 0.2126f * p[2]) / 255;
            slim_color c = line.selection_ink;
            float ink = 0.2126f * c.r + 0.7152f * c.g + 0.0722f * c.b;
            static char msg[120];
            snprintf(msg, sizeof msg, "%s in a %s window: ink %.2f on %.2f", themes[i], dark ? "dark" : "light", ink,
                     ground);
            SLIM_CHECK_MSG(fabsf(ink - ground) > 0.35f, msg);
            [page.window close];
        }
    }
}

const slim_test_case slak_field_tests[] = {
    {"slak field: the field and the editor draw the same pixels", field_and_editor_draw_alike},
    {"slak field: and in every type a field is set in", field_and_editor_draw_every_type_alike},
    {"slak field: its text goes to the editor and back", field_hands_its_text_over_and_back},
    {"slak field: fields share the editor, each in its own type", fields_share_the_editor},
    {"slak field: the editor goes with its field", editor_goes_with_its_field},
    {"slak field: a selection can be read in a window that is not key",
     a_selection_can_be_read_in_a_window_that_is_not_key},
    {NULL, NULL},
};
