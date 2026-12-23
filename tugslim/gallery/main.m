/*
 * main.m — tugslim-gallery.
 *
 *   tugslim-gallery                           open the window on the first page
 *   tugslim-gallery --page <name>             open the window on that page
 *   tugslim-gallery --backend slak [--theme <name>]
 *                                             open the live page: the primitives
 *                                             in slak views, answering the
 *                                             pointer and the keys, with a
 *                                             context menu on the list, a popup
 *                                             button, a pull-down with a
 *                                             submenu, a menu too tall for the
 *                                             screen and a field's menu, and a
 *                                             tooltip on every control; a
 *                                             menu's every state is on
 *                                             `--page menu`, a tooltip's every
 *                                             content and side on `--page
 *                                             tooltip`, and wrapped text on
 *                                             `--page wrapped-text`
 *   tugslim-gallery --backend slak --page <name>
 *                                             open the window on that page,
 *                                             drawn by slak in one layer
 *   tugslim-gallery --backend slak --page scroll
 *                                             open a list of 600 rows scrolled
 *                                             by AppKit with its scrollers
 *                                             hidden, beside slak's scroller
 *   tugslim-gallery --backend slak --page fields
 *                                             open live text fields: a form, a
 *                                             list renamed by a double click,
 *                                             and a field with each of the
 *                                             system's text features on a
 *                                             switch
 *   tugslim-gallery --page <name> --out <png> [--theme <name>] [--scale <n>]
 *                   [--states <json>] [--backend metal|slak]
 *                                             draw the page offscreen to a PNG
 *                                             with the Metal backend (the
 *                                             default) or with slak, Core
 *                                             Graphics with no GPU
 *   tugslim-gallery --page <name> --measure <json>
 *                                             read the window's frame time,
 *                                             memory and resize, then quit
 *   tugslim-gallery --backend slak --page scroll|<name> --measure <json>
 *                                             read a slak window's memory and
 *                                             drawing, and the scroll page's
 *                                             scroll, then quit
 *   tugslim-gallery --backend slak ... --title <text>
 *       the same window with <text> after its title, which is how a reading
 *       shows the gesture it asks for (`just slim-reading`)
 *   tugslim-gallery --backend slak ... --parts <path> [--other-window]
 *       write where the page's parts are once the window is shown, for
 *       tugslim-drive to aim at; and open a second, empty window beside the
 *       first, for a reading that makes another window of the app key
 *   tugslim-gallery --backend slak ... --segments-none
 *       the live page's segmented control starts with nothing selected
 *   tugslim-gallery --list                    print the pages
 *   tugslim-gallery --canvas slim|cg --memory <json>
 *                                             read the memory of a window
 *                                             holding only the deck's ground,
 *                                             drawn by slim or by Core
 *                                             Graphics, then quit
 *
 * An offscreen draw opens no window and takes nothing over on screen, which
 * is what lets the pixel oracle run beside the user's work.
 * `--states` writes, beside the picture, every state the page drew: its
 * name, its box in points and the web component's props, which is what the
 * oracle renders the web side from.
 */
#import <AppKit/AppKit.h>
#import <Metal/Metal.h>

#import "SlakBackend.h"
#import "SlakView.h"
#import "SlimFonts.h"
#import "SlimOffscreen.h"
#import "SlimRenderer.h"
#import "SlimView.h"
#import "canvas.h"
#import "fields.h"
#import "live.h"
#import "scroll.h"
#import "tips.h"
#import "measure.h"
#import "slak_measure.h"
#import "slak_parts.h"

#include "pages.h"

static int usage(void) {
    fprintf(stderr, "usage: tugslim-gallery [--list] [--canvas slim|cg --memory <json>] "
                    "[--page <name>] [--theme <name>] "
                    "[--scale <n>] [--backend metal|slak] [--out <png> [--states <json>]] "
                    "[--measure <json>] [--title <text>] [--parts <path>] [--other-window] "
                    "[--segments-none]\n");
    return 2;
}

static SlimRenderer *make_renderer(void) {
    id<MTLDevice> device = MTLCreateSystemDefaultDevice();
    if (!device) {
        fprintf(stderr, "tugslim-gallery: no Metal device\n");
        return nil;
    }
    NSError *error = nil;
    SlimRenderer *renderer = [[SlimRenderer alloc] initWithDevice:device error:&error];
    if (!renderer) {
        fprintf(stderr, "tugslim-gallery: %s\n", error.localizedDescription.UTF8String);
    }
    return renderer;
}

static slim_color page_background(const slim_page *page, const slim_theme *theme) {
    return slim_token_color(theme, page->background, slim_rgba(0, 0, 0, 1));
}

/* Writes the page's recorded states as JSON to `path`. */
static BOOL write_states(const slim_page *page, const slim_theme *theme, float scale,
                         const slim_page_states *states, const char *path) {
    FILE *f = fopen(path, "w");
    if (!f) {
        fprintf(stderr, "tugslim-gallery: cannot write %s\n", path);
        return NO;
    }
    fprintf(f,
            "{\"page\":\"%s\",\"theme\":\"%s\",\"scale\":%g,\"width\":%g,\"height\":%g,"
            "\"background\":\"%s\",\"states\":[",
            page->name, theme->name, scale, page->width, page->height, page->background);
    for (size_t i = 0; i < states->count; i++) {
        const slim_page_state *s = &states->items[i];
        fprintf(f, "%s\n{\"name\":\"%s\",\"x\":%.9g,\"y\":%.9g,\"w\":%.9g,\"h\":%.9g,\"spec\":%s}",
                i ? "," : "", s->name, s->rect.x, s->rect.y, s->rect.w, s->rect.h, s->spec);
    }
    fprintf(f, "\n]}\n");
    return fclose(f) == 0;
}

static int draw_offscreen(const slim_page *page, const slim_theme *theme, float scale,
                          NSString *out, const char *statesPath, BOOL slak) {
    /* Slak needs no GPU; only the Metal backend makes a device. */
    SlimRenderer *renderer = nil;
    if (!slak && !(renderer = make_renderer())) {
        return 1;
    }
    slim_display_list list;
    slim_dl_init(&list);
    slim_measurer measurer = SlimCoreTextMeasurer();
    slim_ui ui;
    slim_ui_init(&ui, theme, &measurer);
    slim_page_states states = {0};
    page->build(&list, &ui, page->width, page->height, statesPath ? &states : NULL);
    if (ui.missing) {
        fprintf(stderr, "tugslim-gallery: %d tokens missing in %s, first %s\n", ui.missing,
                theme->name, ui.first_missing);
    }
    if (statesPath) {
        BOOL wrote = write_states(page, theme, scale, &states, statesPath);
        slim_page_states_free(&states);
        if (!wrote) {
            slim_dl_free(&list);
            return 1;
        }
    }
    NSError *error = nil;
    SlimPixels *pixels =
        slak ? SlakDrawOffscreen(&list, (NSUInteger)page->width, (NSUInteger)page->height, scale,
                                 page_background(page, theme), &error)
             : SlimDrawOffscreen(renderer, &list, (NSUInteger)page->width,
                                 (NSUInteger)page->height, scale, page_background(page, theme),
                                 &error);
    slim_dl_free(&list);
    if (!pixels || ![pixels writePNG:out error:&error]) {
        fprintf(stderr, "tugslim-gallery: %s\n", error.localizedDescription.UTF8String);
        return 1;
    }
    printf("wrote %s (%lux%lu px, page %s, theme %s, %s)\n", out.UTF8String,
           (unsigned long)pixels.width, (unsigned long)pixels.height, page->name, theme->name,
           slak ? "slak" : "metal");
    return 0;
}

@interface SlimGalleryDelegate : NSObject <NSApplicationDelegate, NSWindowDelegate>
@property(nonatomic) const slim_page *page;
@property(nonatomic) const slim_theme *theme;
/* Slak's window: the live page when `page` is NULL, else `page` in a
 * slak view. */
@property(nonatomic) BOOL slak;
@property(nonatomic, strong) SlakLivePage *live;
/* The live page as a tooltip reading has it, in its place. */
@property(nonatomic, strong) SlakTipsPage *tips;
/* Slak's scrolling page, when it is the one named. */
@property(nonatomic) BOOL scrollPage;
/* Slak's page of live text fields, when it is the one named. */
@property(nonatomic) BOOL fieldsPage;
@property(nonatomic, strong) SlakFieldsPage *fields;
/* Words shown in a slak window's title after its name: the gesture a
 * reading asks for (`--title`). */
@property(nonatomic, copy) NSString *note;
@property(nonatomic, strong) SlakScrollPage *scroll;
/* Where to write the slak page's parts once its window is shown
 * (`--parts`), and whether to open a second window (`--other-window`). */
@property(nonatomic, copy) NSString *partsPath;
@property(nonatomic) BOOL wantsOtherWindow;
/* The live page's segmented control starts with nothing selected
 * (`--segments-none`). */
@property(nonatomic) BOOL segmentsNone;
@property(nonatomic, strong) NSWindow *otherWindow;
@property(nonatomic, strong) NSWindow *window;
@property(nonatomic, copy) NSString *measurePath;
@property(nonatomic, strong) SlimMeasure *measure;
@property(nonatomic, strong) SlimCanvasReading *canvasReading;
@property(nonatomic, strong) SlakMeasure *slakMeasure;
@end

@implementation SlimGalleryDelegate

- (void)applicationDidFinishLaunching:(NSNotification *)note {
    (void)note;
    if (self.canvasReading) {
        [self.canvasReading start];
        return;
    }
    if (self.slak) {
        [self openSlakWindow];
        return;
    }
    SlimRenderer *renderer = make_renderer();
    if (!renderer) {
        [NSApp terminate:nil];
        return;
    }
    const slim_page *page = self.page;
    const slim_theme *theme = self.theme;
    NSRect frame = NSMakeRect(0, 0, page->width, page->height);
    uint64_t footprintBefore = SlimPhysFootprint();
    uint64_t allocatedBefore = renderer.device.currentAllocatedSize;
    if (self.measurePath) {
        /* A full window, as large as the screen allows, so the layer's
         * drawables are the size a real window's would be. */
        NSRect visible = NSScreen.mainScreen.visibleFrame;
        frame = NSMakeRect(0, 0, MIN(1600, visible.size.width - 40),
                           MIN(1000, visible.size.height - 80));
    }
    self.window = [[NSWindow alloc]
        initWithContentRect:frame
                  styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable |
                            NSWindowStyleMaskResizable | NSWindowStyleMaskMiniaturizable
                    backing:NSBackingStoreBuffered
                      defer:NO];
    self.window.title = [NSString stringWithFormat:@"slim — %s — %s", page->name, theme->name];
    self.window.delegate = self;
    SlimView *view = [[SlimView alloc] initWithFrame:frame renderer:renderer];
    view.background = page_background(page, theme);
    void (*build)(slim_display_list *, slim_ui *, float, float, slim_page_states *) = page->build;
    view.build = ^(slim_display_list *list, float width, float height) {
      slim_measurer measurer = SlimCoreTextMeasurer();
      slim_ui ui;
      slim_ui_init(&ui, theme, &measurer);
      build(list, &ui, width, height, NULL);
    };
    self.window.contentView = view;
    [self.window center];
    if (self.measurePath) {
        /* Shown without taking the user's focus. */
        [self.window orderFrontRegardless];
        self.measure = [[SlimMeasure alloc] initWithView:view
                                                  window:self.window
                                                  device:renderer.device
                                                     out:self.measurePath
                                         footprintBefore:footprintBefore
                                         allocatedBefore:allocatedBefore];
        [self.measure start];
        return;
    }
    [self.window makeKeyAndOrderFront:nil];
    [NSApp activate];
}

- (NSWindow *)windowWithContentSize:(NSSize)size title:(NSString *)title {
    NSWindow *window = [[NSWindow alloc]
        initWithContentRect:NSMakeRect(0, 0, size.width, size.height)
                  styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable |
                            NSWindowStyleMaskResizable | NSWindowStyleMaskMiniaturizable
                    backing:NSBackingStoreBuffered
                      defer:NO];
    window.title = self.note.length ? [NSString stringWithFormat:@"%@ — %@", title, self.note] : title;
    window.delegate = self;
    return window;
}

- (void)openSlakWindow {
    const slim_theme *theme = self.theme;
    const slim_page *page = self.page;
    /* Read before the page draws its first item. */
    uint64_t footprintBefore = SlimPhysFootprint();
    if (self.scrollPage) {
        /* SLIM_READING_ROWS sets the rows, as it does the reference's table. */
        const char *rows = getenv("SLIM_READING_ROWS");
        self.scroll = [[SlakScrollPage alloc] initWithTheme:theme rows:rows ? atoi(rows) : 600];
        self.window = [self windowWithContentSize:self.scroll.contentSize
                                            title:[NSString stringWithFormat:@"slak — scroll — %s",
                                                                             theme->name]];
        self.window.contentView = self.scroll.view;
        self.window.initialFirstResponder = self.scroll.initialFirstResponder;
        NSMenu *changes = self.scroll.changesMenuBar;
        if (changes) {
            NSApp.mainMenu = changes;
        }
    } else if (self.fieldsPage) {
        self.fields = [[SlakFieldsPage alloc] initWithTheme:theme];
        self.window = [self windowWithContentSize:self.fields.contentSize
                                            title:[NSString stringWithFormat:@"slak — fields — %s",
                                                                             theme->name]];
        self.window.contentView = self.fields.view;
        self.window.initialFirstResponder = self.fields.initialFirstResponder;
        NSApp.mainMenu = self.fields.menuBar;
    } else if (!page && SlakTipsOn()) {
        self.tips = [[SlakTipsPage alloc] initWithTheme:theme];
        self.window = [self windowWithContentSize:self.tips.contentSize
                                            title:[NSString stringWithFormat:@"slak — live — %s",
                                                                             theme->name]];
        self.window.contentView = self.tips.view;
        self.window.initialFirstResponder = self.tips.initialFirstResponder;
        NSApp.mainMenu = self.tips.menuBar;
    } else if (!page) {
        self.live = [[SlakLivePage alloc] initWithTheme:theme segmentsNone:self.segmentsNone];
        self.window = [self windowWithContentSize:self.live.contentSize
                                            title:[NSString stringWithFormat:@"slak — live — %s",
                                                                             theme->name]];
        self.window.contentView = self.live.view;
        self.window.initialFirstResponder = self.live.initialFirstResponder;
        NSApp.mainMenu = self.live.menuBar;
    } else {
        NSSize size = NSMakeSize(page->width, page->height);
        if (self.measurePath) {
            /* The size of the Metal reading's window, so the two compare. */
            NSRect visible = NSScreen.mainScreen.visibleFrame;
            size = NSMakeSize(MIN(1600, visible.size.width - 40),
                              MIN(1000, visible.size.height - 80));
        }
        self.window = [self windowWithContentSize:size
                                            title:[NSString stringWithFormat:@"slak — %s — %s",
                                                                             page->name, theme->name]];
        SlakView *view = [[SlakView alloc] initWithFrame:NSMakeRect(0, 0, size.width, size.height)];
        view.background = page_background(page, theme);
        void (*build)(slim_display_list *, slim_ui *, float, float, slim_page_states *) = page->build;
        view.items = @[ [[SlakItem alloc] initWithId:slim_id_child(slim_id_root(), page->name)
                                               frame:CGRectMake(0, 0, size.width, size.height)
                                               build:^(slim_display_list *list, float w, float h) {
                                                 slim_measurer measurer = SlimCoreTextMeasurer();
                                                 slim_ui ui;
                                                 slim_ui_init(&ui, theme, &measurer);
                                                 build(list, &ui, w, h, NULL);
                                               }] ];
        self.window.contentView = view;
    }
    [self.window center];
    if (self.measurePath) {
        /* Shown without taking the user's focus. */
        [self.window orderFrontRegardless];
        SlakView *read = self.scroll ? self.scroll.listView : (SlakView *)self.window.contentView;
        self.slakMeasure = [[SlakMeasure alloc] initWithWindow:self.window
                                                          view:read
                                                    scrollView:self.scroll.scrollView
                                                           out:self.measurePath
                                               footprintBefore:footprintBefore];
        [self.slakMeasure start];
        return;
    }
    if (self.wantsOtherWindow) {
        NSRect beside = NSMakeRect(NSMaxX(self.window.frame) + 20, NSMaxY(self.window.frame) - 200, 280, 160);
        self.otherWindow = [[NSWindow alloc] initWithContentRect:beside
                                                       styleMask:NSWindowStyleMaskTitled
                                                         backing:NSBackingStoreBuffered
                                                           defer:NO];
        self.otherWindow.title = @"Other window";
        self.otherWindow.releasedWhenClosed = NO;
        [self.otherWindow orderFront:nil];
    }
    [self.window makeKeyAndOrderFront:nil];
    [NSApp activate];
    if (self.partsPath && (self.scroll || self.live || self.tips || self.fields)) {
        /* After the window has been shown and laid out. */
        dispatch_async(dispatch_get_main_queue(), ^{
            NSString *lines = self.scroll   ? [self.scroll partLines]
                              : self.fields ? [self.fields partLines]
                              : self.tips   ? [self.tips partLines]
                                            : [self.live partLines];
            slak_parts_write(lines, self.partsPath.UTF8String);
        });
    }
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)app {
    (void)app;
    return YES;
}

@end

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        const char *pageName = NULL;
        const char *out = NULL;
        const char *statesPath = NULL;
        const char *measurePath = NULL;
        const char *canvas = NULL;
        const char *memoryPath = NULL;
        const char *theme = "ironclad";
        const char *backend = "metal";
        const char *title = NULL;
        const char *partsPath = NULL;
        BOOL otherWindow = NO;
        BOOL segmentsNone = NO;
        float scale = 2.0f;
        for (int i = 1; i < argc; i++) {
            const char *arg = argv[i];
            const char *next = i + 1 < argc ? argv[i + 1] : NULL;
            if (strcmp(arg, "--list") == 0) {
                for (const slim_page *p = slim_pages; p->name; p++) {
                    printf("%-18s %s\n", p->name, p->summary);
                }
                return 0;
            } else if (strcmp(arg, "--page") == 0 && next) {
                pageName = next;
                i++;
            } else if (strcmp(arg, "--out") == 0 && next) {
                out = next;
                i++;
            } else if (strcmp(arg, "--states") == 0 && next) {
                statesPath = next;
                i++;
            } else if (strcmp(arg, "--measure") == 0 && next) {
                measurePath = next;
                i++;
            } else if (strcmp(arg, "--canvas") == 0 && next) {
                canvas = next;
                i++;
            } else if (strcmp(arg, "--memory") == 0 && next) {
                memoryPath = next;
                i++;
            } else if (strcmp(arg, "--theme") == 0 && next) {
                theme = next;
                i++;
            } else if (strcmp(arg, "--backend") == 0 && next) {
                backend = next;
                i++;
            } else if (strcmp(arg, "--title") == 0 && next) {
                title = next;
                i++;
            } else if (strcmp(arg, "--parts") == 0 && next) {
                partsPath = next;
                i++;
            } else if (strcmp(arg, "--other-window") == 0) {
                otherWindow = YES;
            } else if (strcmp(arg, "--segments-none") == 0) {
                segmentsNone = YES;
            } else if (strcmp(arg, "--scale") == 0 && next) {
                scale = strtof(next, NULL);
                i++;
            } else {
                return usage();
            }
        }
        BOOL slak = strcmp(backend, "slak") == 0;
        /* Slak's reading is of a named page or the scroll page. */
        if (!(scale > 0) || (statesPath && !out) || (measurePath && out) ||
            !(slak || strcmp(backend, "metal") == 0) ||
            (slak && measurePath &&
             (!pageName || strcmp(pageName, "live") == 0 || strcmp(pageName, "fields") == 0))) {
            return usage();
        }
        if (canvas || memoryPath) {
            BOOL slim = canvas && strcmp(canvas, "slim") == 0;
            if (!memoryPath || !(slim || (canvas && strcmp(canvas, "cg") == 0)) || out ||
                measurePath || pageName) {
                return usage();
            }
            /* No font is registered: a canvas draws no text. */
            NSApplication *app = NSApplication.sharedApplication;
            app.activationPolicy = NSApplicationActivationPolicyRegular;
            SlimGalleryDelegate *delegate = [SlimGalleryDelegate new];
            delegate.canvasReading = [[SlimCanvasReading alloc]
                initWithSlim:slim
                         out:[NSString stringWithUTF8String:memoryPath]];
            app.delegate = delegate;
            [app run];
            return 0;
        }
        /* The deck's faces, so a label is set in the face the deck sets it in. */
        NSURL *fonts = SlimDeckFontDirectory();
        if (fonts) {
            SlimRegisterFontsInDirectory(fonts);
        }
        const slim_theme *resolved = slim_theme_named(theme);
        if (!resolved) {
            fprintf(stderr, "tugslim-gallery: no theme called %s; the themes are:", theme);
            for (size_t i = 0; i < slim_theme_count; i++) {
                fprintf(stderr, " %s", slim_themes[i].name);
            }
            fprintf(stderr, "\n");
            return 2;
        }
        /* Slak's window opens on the live page unless a page is named, and
         * has a scrolling page of its own. */
        BOOL scrollPage = slak && !out && pageName && strcmp(pageName, "scroll") == 0;
        BOOL fieldsPage = slak && !out && pageName && strcmp(pageName, "fields") == 0;
        BOOL slakOwn = scrollPage || fieldsPage ||
                       (slak && !out && (!pageName || strcmp(pageName, "live") == 0));
        const slim_page *page =
            slakOwn ? NULL : pageName ? slim_page_named(pageName) : &slim_pages[0];
        if (!page && !slakOwn) {
            fprintf(stderr, "tugslim-gallery: no page called %s (try --list)\n", pageName);
            return 2;
        }
        if (out) {
            return draw_offscreen(page, resolved, scale, [NSString stringWithUTF8String:out],
                                  statesPath, slak);
        }
        NSApplication *app = NSApplication.sharedApplication;
        app.activationPolicy = NSApplicationActivationPolicyRegular;
        SlimGalleryDelegate *delegate = [SlimGalleryDelegate new];
        delegate.page = page;
        delegate.theme = resolved;
        delegate.slak = slak;
        delegate.scrollPage = scrollPage;
        delegate.fieldsPage = fieldsPage;
        delegate.note = title ? [NSString stringWithUTF8String:title] : nil;
        delegate.partsPath = partsPath ? [NSString stringWithUTF8String:partsPath] : nil;
        delegate.wantsOtherWindow = otherWindow;
        delegate.segmentsNone = segmentsNone;
        delegate.measurePath = measurePath ? [NSString stringWithUTF8String:measurePath] : nil;
        app.delegate = delegate;
        [app run];
    }
    return 0;
}
