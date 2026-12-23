/*
 * SlimFonts.m — font registration, family-stack resolution and measurement.
 */
#import "SlimFonts.h"

#include <mach-o/dyld.h>

/* CSS font-weight to Core Text's weight trait. Core Text picks the face
 * nearest the trait, and IBM Plex's faces sit at 0 (regular), 0.2 (medium),
 * 0.3 (semibold) and 0.4 (bold). */
CGFloat SlimFontWeightTrait(int css) {
    if (css <= 100) return -0.8;
    if (css <= 200) return -0.6;
    if (css <= 300) return -0.4;
    if (css <= 400) return 0.0;
    if (css <= 500) return 0.23;
    if (css <= 600) return 0.3;
    if (css <= 700) return 0.4;
    if (css <= 800) return 0.56;
    return 0.62;
}

NSUInteger SlimRegisterFontsInDirectory(NSURL *dir) {
    NSArray<NSURL *> *files =
        [NSFileManager.defaultManager contentsOfDirectoryAtURL:dir
                                    includingPropertiesForKeys:nil
                                                       options:0
                                                         error:NULL];
    NSUInteger registered = 0;
    for (NSURL *url in files) {
        NSString *ext = url.pathExtension.lowercaseString;
        if (![@[ @"woff2", @"ttf", @"otf" ] containsObject:ext]) {
            continue;
        }
        CFErrorRef error = NULL;
        if (CTFontManagerRegisterFontsForURL((__bridge CFURLRef)url, kCTFontManagerScopeProcess,
                                             &error)) {
            registered++;
        } else if (error) {
            CFRelease(error); /* already registered, most often */
        }
    }
    return registered;
}

NSURL *SlimDeckFontDirectory(void) {
    char path[4096];
    uint32_t size = sizeof(path);
    if (_NSGetExecutablePath(path, &size) != 0) {
        return nil;
    }
    NSURL *exe = [NSURL fileURLWithPath:@(path)].URLByResolvingSymlinksInPath;
    /* <checkout>/tugslim/build/<exe> → <checkout>/tugdeck/public/fonts */
    NSURL *checkout = exe.URLByDeletingLastPathComponent.URLByDeletingLastPathComponent
                          .URLByDeletingLastPathComponent;
    NSURL *fonts = [checkout URLByAppendingPathComponent:@"tugdeck/public/fonts" isDirectory:YES];
    BOOL dir = NO;
    return [NSFileManager.defaultManager fileExistsAtPath:fonts.path isDirectory:&dir] && dir
               ? fonts
               : nil;
}

static BOOL is_generic(NSString *name) {
    return [@[ @"system", @"system-ui", @"-apple-system", @"sans-serif", @"BlinkMacSystemFont" ]
        containsObject:name];
}

static CTFontRef create_system(NSDictionary *traits, CGFloat size) {
    CTFontRef system = CTFontCreateUIFontForLanguage(kCTFontUIFontSystem, size, NULL);
    CTFontDescriptorRef base = CTFontCopyFontDescriptor(system);
    CTFontDescriptorRef weighted = CTFontDescriptorCreateCopyWithAttributes(
        base, (__bridge CFDictionaryRef) @{(id)kCTFontTraitsAttribute : traits});
    CTFontRef font = CTFontCreateWithFontDescriptor(weighted, size, NULL);
    CFRelease(weighted);
    CFRelease(base);
    CFRelease(system);
    return font;
}

/* The family `name` at `traits`, or NULL when Core Text has no such family. */
static CTFontRef create_family(NSString *name, NSDictionary *traits, CGFloat size) {
    NSDictionary *attrs = @{
        (id)kCTFontFamilyNameAttribute : name,
        (id)kCTFontTraitsAttribute : traits,
    };
    CTFontDescriptorRef d = CTFontDescriptorCreateWithAttributes((__bridge CFDictionaryRef)attrs);
    NSSet *mandatory = [NSSet setWithObject:(id)kCTFontFamilyNameAttribute];
    CTFontDescriptorRef match =
        CTFontDescriptorCreateMatchingFontDescriptor(d, (__bridge CFSetRef)mandatory);
    CFRelease(d);
    if (!match) {
        return NULL;
    }
    CTFontRef font = CTFontCreateWithFontDescriptor(match, size, NULL);
    CFRelease(match);
    return font;
}

CTFontRef SlimFontResolve(const char *family, int weight, CGFloat size) {
    static NSMutableDictionary<NSString *, id> *cache;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
      cache = [NSMutableDictionary dictionary];
    });
    NSString *stack = family ? @(family) : @"";
    NSString *key = [NSString stringWithFormat:@"%@|%d|%.3f", stack, weight, size];
    @synchronized(cache) {
        id cached = cache[key];
        if (cached) {
            return (__bridge CTFontRef)cached;
        }
        NSDictionary *traits = @{(id)kCTFontWeightTrait : @(SlimFontWeightTrait(weight))};
        NSMutableArray *found = [NSMutableArray array];
        NSCharacterSet *trim = [NSCharacterSet characterSetWithCharactersInString:@" \t\"'"];
        for (NSString *raw in [stack componentsSeparatedByString:@","]) {
            NSString *name = [raw stringByTrimmingCharactersInSet:trim];
            if (name.length == 0) {
                continue;
            }
            CTFontRef f = is_generic(name) ? create_system(traits, size)
                                           : create_family(name, traits, size);
            if (f) {
                [found addObject:(__bridge_transfer id)f];
            }
        }
        if (found.count == 0) {
            [found addObject:(__bridge_transfer id)create_system(traits, size)];
        }
        CTFontRef primary = (__bridge CTFontRef)found[0];
        CTFontRef font;
        if (found.count == 1) {
            font = CFRetain(primary);
        } else {
            NSMutableArray *cascade = [NSMutableArray array];
            for (NSUInteger i = 1; i < found.count; i++) {
                [cascade addObject:(__bridge_transfer id)CTFontCopyFontDescriptor(
                                       (__bridge CTFontRef)found[i])];
            }
            CTFontDescriptorRef d = CTFontDescriptorCreateWithAttributes((__bridge CFDictionaryRef) @{
                (id)kCTFontCascadeListAttribute : cascade
            });
            font = CTFontCreateCopyWithAttributes(primary, size, NULL, d);
            CFRelease(d);
        }
        cache[key] = (__bridge_transfer id)font;
        return font;
    }
}

CTLineRef SlimLineCreate(CTFontRef font, NSString *text, CGFloat tracking) {
    NSMutableDictionary *attrs = [NSMutableDictionary dictionary];
    attrs[(id)kCTFontAttributeName] = (__bridge id)font;
    if (tracking != 0) {
        attrs[(id)kCTKernAttributeName] = @(tracking);
        /* WebKit sets spaced text without its optional ligatures: "fi" in
         * a tracked label is two glyphs, each followed by the spacing. */
        attrs[(id)kCTLigatureAttributeName] = @0;
    }
    NSAttributedString *s = [[NSAttributedString alloc] initWithString:text attributes:attrs];
    return CTLineCreateWithAttributedString((__bridge CFAttributedStringRef)s);
}

static slim_text_metrics measure(void *ctx, const char *family, float size, int weight,
                                 float tracking, const char *utf8) {
    (void)ctx;
    CTFontRef font = SlimFontResolve(family, weight, size);
    slim_text_metrics m = {
        .width = 0,
        .ascent = (float)CTFontGetAscent(font),
        .descent = (float)CTFontGetDescent(font),
        .leading = (float)CTFontGetLeading(font),
    };
    NSString *text = utf8 ? @(utf8) : @"";
    if (text.length > 0) {
        CTLineRef line = SlimLineCreate(font, text, tracking);
        m.width = (float)CTLineGetTypographicBounds(line, NULL, NULL, NULL);
        CFRelease(line);
    }
    return m;
}

/* The system's own line-break rules, which are ICU's, as WebKit's are. The
 * locale is the deck's `lang`, and not the user's, so a line breaks alike in
 * both. */
static bool breaks(void *ctx, const char *utf8, size_t length, uint8_t *marks) {
    (void)ctx;
    NSString *text = [[NSString alloc] initWithBytes:utf8 length:length encoding:NSUTF8StringEncoding];
    if (text.length == 0) {
        return false;
    }
    const NSUInteger count = text.length;
    uint8_t *units = calloc(count, 1);
    CFLocaleRef locale = CFLocaleCreate(NULL, CFSTR("en"));
    CFStringTokenizerRef lines =
        CFStringTokenizerCreate(NULL, (__bridge CFStringRef)text, CFRangeMake(0, (CFIndex)count),
                                kCFStringTokenizerUnitLineBreak, locale);
    CFRelease(locale);
    if (!units || !lines) {
        free(units);
        if (lines) {
            CFRelease(lines);
        }
        return false;
    }
    while (CFStringTokenizerAdvanceToNextToken(lines) != kCFStringTokenizerTokenNone) {
        units[CFStringTokenizerGetCurrentTokenRange(lines).location] |= SLIM_BREAK_LINE;
    }
    CFRelease(lines);
    for (NSUInteger i = 0; i < count; i = NSMaxRange([text rangeOfComposedCharacterSequenceAtIndex:i])) {
        units[i] |= SLIM_BREAK_CHARACTER;
    }
    /* From UTF-16's units to the bytes: a code point's first byte takes its
     * first unit's marks, and four bytes are two units. */
    NSUInteger unit = 0;
    for (size_t i = 0; i < length; i++) {
        const unsigned char byte = (unsigned char)utf8[i];
        if ((byte & 0xC0) == 0x80) {
            marks[i] = 0;
            continue;
        }
        marks[i] = unit < count ? units[unit] : 0;
        unit += byte >= 0xF0 ? 2 : 1;
    }
    free(units);
    return true;
}

slim_measurer SlimCoreTextMeasurer(void) {
    return (slim_measurer){.measure = measure, .ctx = NULL, .breaks = breaks};
}
