/*
 * slim_shader_types.h — the instance records the renderer hands its shaders.
 *
 * One header read by both sides: the Objective-C renderer fills these, and
 * the shader source is compiled with this header prepended to it, so the two
 * layouts cannot drift.
 */
#ifndef SLIM_SHADER_TYPES_H
#define SLIM_SHADER_TYPES_H

#ifdef __METAL_VERSION__
#define SLIM_F2 float2
#define SLIM_F4 float4
#else
#include <simd/simd.h>
#define SLIM_F2 simd_float2
#define SLIM_F4 simd_float4
#endif

/* The drawable's size in points and the points-to-pixels scale. */
typedef struct {
    SLIM_F2 viewport;
    float scale;
    float pad;
} SlimUniforms;

/* A rounded rectangle. Colours are premultiplied sRGB. */
typedef struct {
    SLIM_F4 rect;   /* x, y, w, h in points */
    SLIM_F4 radii;  /* tl, tr, br, bl */
    SLIM_F4 fill_top;
    SLIM_F4 fill_bottom;
    SLIM_F4 border_color;
    SLIM_F4 uv;    /* the fill's bitmap in the atlas, x, y, w, h in texels, when textured */
    float border_width;
    float textured; /* 1: the fill is the bitmap at `uv`, laid from the rect's top-left pixel */
    float pad1, pad2;
} SlimQuadInstance;

/* A box shadow: where its mask stands, a cell to the point, and the cells of
 * it that were made, in the atlas (slim_shadow.h). Colour is premultiplied
 * sRGB. */
typedef struct {
    SLIM_F4 rect; /* x, y, w, h in points; w and h are whole */
    SLIM_F4 uv;   /* x, y, w, h in atlas texels */
    SLIM_F4 color;
} SlimShadowInstance;

/* One glyph sprite: its rectangle in pixels and its texel rectangle in the
 * atlas. Colour is premultiplied sRGB. */
typedef struct {
    SLIM_F4 rect;  /* x, y, w, h in pixels */
    SLIM_F4 uv;    /* x, y, w, h in atlas texels */
    SLIM_F4 color;
} SlimGlyphInstance;

#endif /* SLIM_SHADER_TYPES_H */
