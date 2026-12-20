/*
 * main.m — tugslim-gallery.
 *
 *   tugslim-gallery                           open the window on the first page
 *   tugslim-gallery --page <name>             open the window on that page
 *   tugslim-gallery --page <name> --out <png> [--theme <name>] [--scale <n>]
 *                   [--states <json>]
 *                                             draw the page offscreen to a PNG
 *   tugslim-gallery --page <name> --measure <json>
 *                                             read the window's frame time,
 *                                             memory and resize, then quit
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

#import "SlimFonts.h"
#import "SlimOffscreen.h"
#import "SlimRenderer.h"
#import "SlimView.h"
#import "canvas.h"
#import "measure.h"

#include "pages.h"

static int usage(void) {
    fprintf(stderr, "usage: tugslim-gallery [--list] [--canvas slim|cg --memory <json>] "
                    "[--page <name>] [--theme <name>] "
                    "[--scale <n>] [--out <png> [--states <json>]] [--measure <json>]\n");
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
                          NSString *out, const char *statesPath) {
    SlimRenderer *renderer = make_renderer();
    if (!renderer) {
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
    SlimPixels *pixels = SlimDrawOffscreen(renderer, &list, (NSUInteger)page->width,
                                           (NSUInteger)page->height, scale,
                                           page_background(page, theme), &error);
    slim_dl_free(&list);
    if (!pixels || ![pixels writePNG:out error:&error]) {
        fprintf(stderr, "tugslim-gallery: %s\n", error.localizedDescription.UTF8String);
        return 1;
    }
    printf("wrote %s (%lux%lu px, page %s, theme %s)\n", out.UTF8String,
           (unsigned long)pixels.width, (unsigned long)pixels.height, page->name, theme->name);
    return 0;
}

@interface SlimGalleryDelegate : NSObject <NSApplicationDelegate, NSWindowDelegate>
@property(nonatomic) const slim_page *page;
@property(nonatomic) const slim_theme *theme;
@property(nonatomic, strong) NSWindow *window;
@property(nonatomic, copy) NSString *measurePath;
@property(nonatomic, strong) SlimMeasure *measure;
@property(nonatomic, strong) SlimCanvasReading *canvasReading;
@end

@implementation SlimGalleryDelegate

- (void)applicationDidFinishLaunching:(NSNotification *)note {
    (void)note;
    if (self.canvasReading) {
        [self.canvasReading start];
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
            } else if (strcmp(arg, "--scale") == 0 && next) {
                scale = strtof(next, NULL);
                i++;
            } else {
                return usage();
            }
        }
        if (!(scale > 0) || (statesPath && !out) || (measurePath && out)) {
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
        const slim_page *page = pageName ? slim_page_named(pageName) : &slim_pages[0];
        if (!page) {
            fprintf(stderr, "tugslim-gallery: no page called %s (try --list)\n", pageName);
            return 2;
        }
        if (out) {
            return draw_offscreen(page, resolved, scale, [NSString stringWithUTF8String:out],
                                  statesPath);
        }
        NSApplication *app = NSApplication.sharedApplication;
        app.activationPolicy = NSApplicationActivationPolicyRegular;
        SlimGalleryDelegate *delegate = [SlimGalleryDelegate new];
        delegate.page = page;
        delegate.theme = resolved;
        delegate.measurePath = measurePath ? [NSString stringWithUTF8String:measurePath] : nil;
        app.delegate = delegate;
        [app run];
    }
    return 0;
}
