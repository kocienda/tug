/*
 * SlimFonts.h — the fonts slim draws and measures with.
 *
 * One resolution serves both, so a label is sized by the font that draws it.
 * A CSS font-family list falls back per character: the browser draws each
 * character in the first family that has it. So the first family Core Text
 * finds is the primary font and the rest, in order, are its cascade list,
 * which is Core Text's per-character fallback. A family it cannot find is
 * skipped as the browser skips it, and the generic names (system-ui,
 * -apple-system, sans-serif, "system") are the system UI font. The deck's
 * "Tug Keys" heads its stack and carries only the key symbols its
 * unicode-range names, so letters fall through to IBM Plex, as in the deck.
 */
#import <CoreText/CoreText.h>
#import <Foundation/Foundation.h>

#include "slim.h"

NS_ASSUME_NONNULL_BEGIN

/* Registers, for this process, every .woff2/.ttf/.otf directly inside `dir`:
 * the deck ships its faces (IBM Plex) in tugdeck/public/fonts, and slim draws
 * with the same files. Returns how many files registered. */
NSUInteger SlimRegisterFontsInDirectory(NSURL *dir);

/* The deck's font directory found from the running executable, which lives
 * under tugslim/build/ in a checkout; nil when it is not there. */
NSURL *_Nullable SlimDeckFontDirectory(void);

/* A CSS font weight as the trait Core Text and AppKit take, -1 to 1. */
CGFloat SlimFontWeightTrait(int css);

/* The font `family` resolves to at `weight` (CSS) and `size` points. Cached
 * for the process; the caller does not release it. */
CTFontRef SlimFontResolve(const char *family, int weight, CGFloat size);

/* A line of `text` in `font`, with `tracking` points after every character.
 * The caller releases it. */
CTLineRef SlimLineCreate(CTFontRef font, NSString *text, CGFloat tracking);

/* A measurer backed by the two functions above. */
slim_measurer SlimCoreTextMeasurer(void);

NS_ASSUME_NONNULL_END
