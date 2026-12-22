/*
 * SlimSymbol.h — the running system's own symbols (SF Symbols).
 *
 * A symbol is asked for by name as it is drawn and is never copied into slim:
 * Apple licenses them on the system that provides them. The set grows from one
 * macOS to the next, so a caller that must draw something asks first.
 */
#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>

#include "slim.h"

NS_ASSUME_NONNULL_BEGIN

/* Whether this system has a symbol called `name`, so a caller can choose
 * another. Drawing one it does not have draws nothing. */
bool SlimSymbolKnown(const char *_Nullable name);

/* Draws the symbol called `name` at `size` points and a CSS `weight`, every
 * pixel of it in `ink`. `ctx`'s user space is points with y down; the symbol's
 * alignment rectangle is centred in `box`, then moved to the nearest whole
 * pixel at `scale`. The caller has cut the context to the box. */
void SlimSymbolDraw(CGContextRef ctx, const char *name, float size, int weight, slim_color ink,
                    CGRect box, float scale);

NS_ASSUME_NONNULL_END
