#!/usr/bin/env bash
# build.sh — build libtugslim.a, tugslim-gallery, tugslim-tests,
# tugslim-reference, tugslim-drive and SlimDemo.app.
#
# The library holds both backends: metal/, the display list on the GPU, and
# slak/, the same list played with Core Graphics into a bitmap or a layer.
#
# tugslim-reference (reference/) is a study tool: a window of AppKit's own
# controls that writes down what they do, to read slak against. It takes the
# line writer from the library and nothing else, and it is never linked into
# the library or the app. scripts/reading.sh (`just slim-reading <Rn>`) opens
# it beside the gallery's slak pages for one reading, and tugslim-drive
# (drive/) makes that reading's gesture in each window, by posting the input
# a hand would have made. It links nothing of slim's.
#
# SlimDemo.app (demo/) is an app made of the library's public pieces, to show
# what they do (`just slim-demo`). It is a bundle so it has a name and a Dock
# icon and can be opened without holding a shell. No test or reading uses it.
#
# Usage:
#   build.sh [OUTDIR]        (default: tugslim/build)
#
# Slim is built here and never by Tug.xcodeproj, the way tugembed is: a
# script builds and the Xcode project only consumes the library, linking
# libtugslim.a into the Tug target through Sources/Tug-Bridging-Header.h. The
# app's build recipes run this script before xcodebuild. Every source
# compiles with Apple's clang under -Wall -Wextra -Werror, the house rule
# that a warning is an error.
#
# The shaders are not compiled offline. Their source, with the shared
# instance header prepended, is embedded in the library and compiled by the
# system's Metal framework when a renderer is made, so building slim needs no
# Metal toolchain download; tugslim-tests compiles the same source and fails
# on any warning, which holds the shaders to the C sources' rule.
#
# The target pins the app's LSMinimumSystemVersion, so what builds here links
# into the app unchanged.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SLIM="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd "$SLIM/.." && pwd)"
OUT="${1:-$SLIM/build}"
MIN_MACOS="$(/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' "$REPO_ROOT/tugapp/Info.plist")"
TARGET="$(uname -m)-apple-macos$MIN_MACOS"

CC=(xcrun -sdk macosx clang)
WARN=(-Wall -Wextra -Werror)
INCLUDES=(-I"$SLIM/core" -I"$SLIM/metal" -I"$SLIM/slak" -I"$SLIM/appkit" -I"$SLIM/gallery" -I"$SLIM/tests")
COMMON=(-target "$TARGET" -O2 -g "${WARN[@]}" "${INCLUDES[@]}")
CFLAGS=("${COMMON[@]}" -std=c11)
OBJCFLAGS=("${COMMON[@]}" -fobjc-arc -fmodules)
FRAMEWORKS=(-framework Foundation -framework Metal -framework QuartzCore -framework CoreText
    -framework CoreGraphics -framework ImageIO -framework UniformTypeIdentifiers
    -framework AppKit)

mkdir -p "$OUT/obj" "$OUT/gen"

# The shader source as one string: the shared header, then the shaders with
# their include of it removed.
{
    cat "$SLIM/metal/slim_shader_types.h"
    grep -v '^#include "slim_shader_types.h"' "$SLIM/metal/SlimShaders.metal"
} >"$OUT/gen/slim_shaders.msl"
(cd "$OUT/gen" && xxd -i -n slim_shader_source slim_shaders.msl >slim_shader_source.c)

# compile <source> <object>
compile() {
    case "$1" in
    *.c) "${CC[@]}" "${CFLAGS[@]}" -c "$1" -o "$2" ;;
    *.m) "${CC[@]}" "${OBJCFLAGS[@]}" -c "$1" -o "$2" ;;
    *) echo "build.sh: no rule for $1" >&2 && return 1 ;;
    esac
}

# objects <prefix> <sources...> — compiles each, leaving the object paths in
# BUILT. No subshell, so a failed compile stops the build.
objects() {
    local prefix="$1"
    shift
    local src obj
    BUILT=()
    for src in "$@"; do
        obj="$OUT/obj/$prefix-$(basename "${src%.*}").o"
        compile "$src" "$obj"
        BUILT+=("$obj")
    done
}

LIB_SOURCES=(
    "$SLIM"/core/*.c
    "$SLIM"/core/gen/*.c
    "$SLIM"/core/components/*.c
    "$SLIM"/metal/*.m
    "$SLIM"/slak/*.c
    "$SLIM"/slak/*.m
    "$SLIM"/appkit/*.m
)
objects lib "${LIB_SOURCES[@]}"
LIB_OBJECTS=("${BUILT[@]}")
compile "$OUT/gen/slim_shader_source.c" "$OUT/obj/lib-slim_shader_source.o"
LIB_OBJECTS+=("$OUT/obj/lib-slim_shader_source.o")

rm -f "$OUT/libtugslim.a"
xcrun libtool -static -no_warning_for_no_symbols -o "$OUT/libtugslim.a" "${LIB_OBJECTS[@]}"

objects gallery "$SLIM"/gallery/*.c "$SLIM"/gallery/*.m
"${CC[@]}" -target "$TARGET" "${BUILT[@]}" "$OUT/libtugslim.a" "${FRAMEWORKS[@]}" \
    -o "$OUT/tugslim-gallery"

objects tests "$SLIM"/tests/*.c "$SLIM"/tests/*.m "$SLIM"/gallery/pages.c "$SLIM"/gallery/live.m "$SLIM"/gallery/fields.m "$SLIM"/gallery/scroll.m "$SLIM"/gallery/scroll_changes.m "$SLIM"/gallery/status.m
"${CC[@]}" -target "$TARGET" "${BUILT[@]}" "$OUT/libtugslim.a" "${FRAMEWORKS[@]}" \
    -o "$OUT/tugslim-tests"

objects reference "$SLIM"/reference/*.m
"${CC[@]}" -target "$TARGET" "${BUILT[@]}" "$OUT/libtugslim.a" \
    -framework Foundation -framework AppKit -framework QuartzCore \
    -o "$OUT/tugslim-reference"

objects drive "$SLIM"/drive/*.m
"${CC[@]}" -target "$TARGET" "${BUILT[@]}" \
    -framework Foundation -framework AppKit -framework ApplicationServices \
    -o "$OUT/tugslim-drive"

DEMO="$OUT/SlimDemo.app/Contents"
mkdir -p "$DEMO/MacOS"
objects demo "$SLIM"/demo/*.m
"${CC[@]}" -target "$TARGET" "${BUILT[@]}" "$OUT/libtugslim.a" "${FRAMEWORKS[@]}" \
    -o "$DEMO/MacOS/tugslim-demo"
cp "$SLIM/demo/Info.plist" "$DEMO/Info.plist"

echo "built $OUT/libtugslim.a, $OUT/tugslim-gallery, $OUT/tugslim-tests, $OUT/tugslim-reference, $OUT/tugslim-drive, $OUT/SlimDemo.app"
