/*
 * SlimShaders.metal — slim's three pipelines.
 *
 * Quads: one signed-distance fragment shader draws rounded rectangles with
 * per-corner radii, an inside border and a vertical gradient. Shadows: Evan
 * Wallace's rounded-box shadow, closed form along x and four samples along y.
 * Glyphs: premultiplied sprites from the Core Text atlas, drawn in the text's colour.
 *
 * Every colour arrives premultiplied in sRGB and leaves premultiplied, and the
 * blend is one / one-minus-source-alpha in sRGB space, which is how a browser
 * composites CSS colours.
 *
 * The build prepends slim_shader_types.h to this file, so the include below
 * is for editors and the offline compiler only.
 */
#include <metal_stdlib>
#include "slim_shader_types.h"

using namespace metal;

/* The unit square's corners for a four-vertex triangle strip. */
static float2 unit_corner(uint vid) {
    return float2(float(vid & 1u), float(vid >> 1));
}

static float4 to_clip(float2 points, constant SlimUniforms &u) {
    float2 ndc = points / u.viewport * 2.0 - 1.0;
    return float4(ndc.x, -ndc.y, 0.0, 1.0);
}

/* ---- Quads -------------------------------------------------------------- */

struct QuadOut {
    float4 position [[position]];
    uint instance [[flat]];
};

/* Signed distance to a rounded box centred at the origin, y down; radii are
 * tl, tr, br, bl. */
static float rounded_box_sd(float2 p, float2 half_size, float4 radii) {
    float r = p.x < 0.0 ? (p.y < 0.0 ? radii.x : radii.w) : (p.y < 0.0 ? radii.y : radii.z);
    r = min(r, min(half_size.x, half_size.y));
    float2 q = abs(p) - half_size + r;
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

vertex QuadOut slim_quad_vertex(uint vid [[vertex_id]], uint iid [[instance_id]],
                                constant SlimUniforms &u [[buffer(0)]],
                                const device SlimQuadInstance *quads [[buffer(1)]]) {
    SlimQuadInstance q = quads[iid];
    /* One pixel of fringe all round so the edge's antialiasing is drawn. */
    float pad = 1.0 / u.scale;
    float2 origin = q.rect.xy - pad;
    float2 size = q.rect.zw + 2.0 * pad;
    QuadOut out;
    out.position = to_clip(origin + unit_corner(vid) * size, u);
    out.instance = iid;
    return out;
}

fragment float4 slim_quad_fragment(QuadOut in [[stage_in]],
                                   constant SlimUniforms &u [[buffer(0)]],
                                   const device SlimQuadInstance *quads [[buffer(1)]],
                                   texture2d<float> atlas [[texture(0)]]) {
    SlimQuadInstance q = quads[in.instance];
    float2 p = in.position.xy / u.scale;
    float2 half_size = q.rect.zw * 0.5;
    float2 local = p - (q.rect.xy + half_size);

    float outer_d = rounded_box_sd(local, half_size, q.radii);
    float outer = saturate(0.5 - outer_d * u.scale);

    float t = q.rect.w > 0.0 ? saturate((p.y - q.rect.y) / q.rect.w) : 0.0;
    float4 fill = mix(q.fill_top, q.fill_bottom, t) * outer;
    if (q.textured > 0.0) {
        /* A gradient Core Graphics drew, dither and all, premultiplied; the
         * rect is on the pixel grid, so its top-left pixel is texel (0, 0). */
        constexpr sampler nearest(coord::pixel, filter::nearest, address::clamp_to_edge);
        float2 texel = q.uv.xy + (in.position.xy - q.rect.xy * u.scale);
        fill = atlas.sample(nearest, texel) * outer;
    }

    if (q.border_width <= 0.0) {
        return fill;
    }
    /* CSS draws the inner edge with radii shrunk by the border width. */
    float bw = q.border_width;
    float2 inner_half = max(half_size - bw, float2(0.0));
    float4 inner_radii = max(q.radii - bw, float4(0.0));
    float inner_d = rounded_box_sd(local, inner_half, inner_radii);
    float inner = saturate(0.5 - inner_d * u.scale);
    float ring = saturate(outer - inner);
    float4 border = q.border_color * ring;
    return border + fill * (1.0 - border.a);
}

/* ---- Shadows ------------------------------------------------------------ */

struct ShadowOut {
    float4 position [[position]];
    uint instance [[flat]];
};

static float gaussian(float x, float sigma) {
    const float pi = 3.141592653589793;
    return exp(-(x * x) / (2.0 * sigma * sigma)) / (sqrt(2.0 * pi) * sigma);
}

static float2 erf2(float2 x) {
    float2 s = sign(x);
    float2 a = abs(x);
    x = 1.0 + (0.278393 + (0.230389 + 0.078108 * (a * a)) * a) * a;
    x *= x;
    return s - s / (x * x);
}

static float rounded_box_shadow_x(float x, float y, float sigma, float corner, float2 half_size) {
    float delta = min(half_size.y - corner - abs(y), 0.0);
    float curved = half_size.x - corner + sqrt(max(0.0, corner * corner - delta * delta));
    float2 integral = 0.5 + 0.5 * erf2((x + float2(-curved, curved)) * (sqrt(0.5) / sigma));
    return integral.y - integral.x;
}

static float rounded_box_shadow(float2 lower, float2 upper, float2 point, float sigma,
                                float corner) {
    float2 center = (lower + upper) * 0.5;
    float2 half_size = (upper - lower) * 0.5;
    point -= center;
    float low = point.y - half_size.y;
    float high = point.y + half_size.y;
    float start = clamp(-3.0 * sigma, low, high);
    float end = clamp(3.0 * sigma, low, high);
    float step = (end - start) / 4.0;
    float y = start + step * 0.5;
    float value = 0.0;
    for (int i = 0; i < 4; i++) {
        value += rounded_box_shadow_x(point.x, point.y - y, sigma, corner, half_size) *
                 gaussian(y, sigma) * step;
        y += step;
    }
    return value;
}

vertex ShadowOut slim_shadow_vertex(uint vid [[vertex_id]], uint iid [[instance_id]],
                                    constant SlimUniforms &u [[buffer(0)]],
                                    const device SlimShadowInstance *shadows [[buffer(1)]]) {
    SlimShadowInstance s = shadows[iid];
    float reach = 3.0 * s.sigma + 1.0 / u.scale;
    float2 origin = s.rect.xy - reach;
    float2 size = s.rect.zw + 2.0 * reach;
    ShadowOut out;
    out.position = to_clip(origin + unit_corner(vid) * size, u);
    out.instance = iid;
    return out;
}

fragment float4 slim_shadow_fragment(ShadowOut in [[stage_in]],
                                     constant SlimUniforms &u [[buffer(0)]],
                                     const device SlimShadowInstance *shadows [[buffer(1)]]) {
    SlimShadowInstance s = shadows[in.instance];
    float2 p = in.position.xy / u.scale;
    float corner = min(s.radius, min(s.rect.z, s.rect.w) * 0.5);
    float mask = rounded_box_shadow(s.rect.xy, s.rect.xy + s.rect.zw, p, s.sigma, corner);
    return s.color * saturate(mask);
}

/* ---- Glyphs ------------------------------------------------------------- */

struct GlyphOut {
    float4 position [[position]];
    float2 texel;
    float4 color [[flat]];
};

vertex GlyphOut slim_glyph_vertex(uint vid [[vertex_id]], uint iid [[instance_id]],
                                  constant SlimUniforms &u [[buffer(0)]],
                                  const device SlimGlyphInstance *glyphs [[buffer(1)]]) {
    SlimGlyphInstance g = glyphs[iid];
    float2 corner = unit_corner(vid);
    GlyphOut out;
    out.position = to_clip((g.rect.xy + corner * g.rect.zw) / u.scale, u);
    out.texel = g.uv.xy + corner * g.uv.zw;
    out.color = g.color;
    return out;
}

fragment float4 slim_glyph_fragment(GlyphOut in [[stage_in]],
                                    texture2d<float> atlas [[texture(0)]]) {
    constexpr sampler nearest(coord::pixel, filter::nearest, address::clamp_to_edge);
    /* The texel is the glyph already in its colour, premultiplied; the
     * instance's alpha fades it for translucent text. */
    return atlas.sample(nearest, in.texel) * in.color.a;
}

/* ---- Group layers ------------------------------------------------------- */

struct LayerOut {
    float4 position [[position]];
};

/* The whole target: a group's layer is as large as it, and its clear
 * pixels leave what is beneath untouched. */
vertex LayerOut slim_layer_vertex(uint vid [[vertex_id]]) {
    float2 c = unit_corner(vid);
    LayerOut out;
    out.position = float4(c.x * 2.0 - 1.0, 1.0 - c.y * 2.0, 0.0, 1.0);
    return out;
}

fragment float4 slim_layer_fragment(LayerOut in [[stage_in]],
                                    texture2d<float> layer [[texture(1)]],
                                    constant float &opacity [[buffer(2)]],
                                    float4 beneath [[color(0)]]) {
    /* Core Graphics ends a transparency layer in whole 8-bit steps, each
     * term rounded on its own: the layer scaled by the opacity's byte, then
     * what is beneath scaled by what that leaves. Measured over every grey
     * on five grounds at two opacities, with no miss. */
    float a8 = round(opacity * 255.0);
    float4 s = round(round(layer.read(uint2(in.position.xy)) * 255.0) * a8 / 255.0);
    float4 d = round(round(beneath * 255.0) * (255.0 - s.a) / 255.0);
    return (s + d) / 255.0;
}
