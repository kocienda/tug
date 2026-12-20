/**
 * The slim oracle's pixels: a PNG reader and writer for the two shapes the
 * oracle meets, and the per-state comparison and its verdict.
 *
 * Both sides write 8-bit sRGB PNGs without interlacing: Playwright's
 * screenshots (RGB or RGBA) and `tugslim-gallery --out` (RGBA, through
 * ImageIO). So the reader takes colour types 2 and 6 at depth 8 and refuses
 * anything else by name, rather than carrying a general decoder the oracle
 * never needs; the writer writes RGBA.
 *
 * Nothing here reads a file or a browser, so `__tests__/slim-oracle-pixels`
 * covers it without either.
 */

import { deflateSync, inflateSync } from "node:zlib";

/** An RGBA picture, four bytes a pixel, rows top to bottom. */
export interface Picture {
  width: number;
  height: number;
  data: Uint8Array;
}

const SIGNATURE = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function blankPicture(width: number, height: number): Picture {
  return { width, height, data: new Uint8Array(width * height * 4) };
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Decode an 8-bit RGB or RGBA, non-interlaced PNG. */
export function readPng(bytes: Uint8Array): Picture {
  for (let i = 0; i < 8; i++) if (bytes[i] !== SIGNATURE[i]) throw new Error("not a PNG");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Uint8Array[] = [];
  while (at < bytes.length) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      const depth = body[8]!;
      const colour = body[9]!;
      const interlace = body[12]!;
      if (depth !== 8 || (colour !== 2 && colour !== 6) || interlace !== 0) {
        throw new Error(`PNG shape not read: depth ${depth}, colour type ${colour}, interlace ${interlace}`);
      }
      channels = colour === 6 ? 4 : 3;
    } else if (type === "IDAT") {
      idat.push(body);
    } else if (type === "IEND") {
      break;
    }
    at += 12 + length;
  }
  if (channels === 0) throw new Error("PNG has no IHDR");
  const packed = new Uint8Array(idat.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of idat) {
    packed.set(c, o);
    o += c.length;
  }
  const raw = inflateSync(packed);
  const stride = width * channels;
  const rows = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const row = rows.subarray(y * stride, (y + 1) * stride);
    const up = y > 0 ? rows.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? row[x - channels]! : 0;
      const b = up ? up[x]! : 0;
      const c = up && x >= channels ? up[x - channels]! : 0;
      const v = src[x]!;
      row[x] =
        filter === 0 ? v
        : filter === 1 ? (v + a) & 255
        : filter === 2 ? (v + b) & 255
        : filter === 3 ? (v + ((a + b) >> 1)) & 255
        : (v + paeth(a, b, c)) & 255;
    }
  }
  const picture = blankPicture(width, height);
  for (let i = 0, j = 0; i < width * height; i++, j += channels) {
    picture.data[i * 4] = rows[j]!;
    picture.data[i * 4 + 1] = rows[j + 1]!;
    picture.data[i * 4 + 2] = rows[j + 2]!;
    picture.data[i * 4 + 3] = channels === 4 ? rows[j + 3]! : 255;
  }
  return picture;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  view.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
  return out;
}

/** Encode an RGBA picture as a PNG, every row unfiltered. */
export function writePng(picture: Picture): Uint8Array {
  const { width, height, data } = picture;
  const header = new Uint8Array(13);
  const hv = new DataView(header.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  header.set([8, 6, 0, 0, 0], 8);
  const raw = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) raw.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  const parts = [SIGNATURE, chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** A box in device pixels. */
export interface PixelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Copy `box` of `from` onto `to` at the same place. Both pictures are the same size. */
export function paste(to: Picture, from: Picture, box: PixelBox): void {
  for (let y = box.y; y < box.y + box.h; y++) {
    const start = (y * to.width + box.x) * 4;
    to.data.set(from.data.subarray(start, start + box.w * 4), start);
  }
}

/** `box` cut to the picture's edges. */
export function clampBox(box: PixelBox, width: number, height: number): PixelBox {
  const x = Math.max(0, Math.floor(box.x));
  const y = Math.max(0, Math.floor(box.y));
  const r = Math.min(width, Math.ceil(box.x + box.w));
  const b = Math.min(height, Math.ceil(box.y + box.h));
  return { x, y, w: Math.max(0, r - x), h: Math.max(0, b - y) };
}

/*
 * The definition of a match. A state passes only when its geometry, its flat
 * areas and its edges all hold, because one threshold over every pixel cannot
 * both fail a fill ten levels wrong and pass a glyph edge ten levels off: the
 * first is a defect a person sees, the second is coverage rounding only Core
 * Graphics itself could reproduce. Nine tenths of what differs between the
 * two pictures is one level, and none of it is visible.
 */

/**
 * A pixel is flat when the web picture's 3×3 neighbourhood around it spans at
 * most this many levels in every channel: a fill, including Core Graphics'
 * dither of a gradient, and nothing near an edge.
 */
export const FLAT_SPAN = 3;

/**
 * A flat pixel may differ by at most this many levels. It is the measured
 * worst over twenty themes, so it lets dither and blend rounding through and
 * fails a fill, a missing layer or a line drawn on one side only.
 */
export const FLAT_WITHIN = 2;

/**
 * Pixels differing by more than this many levels are grouped 8-connected.
 * At 24 a missing divider on a light theme, only 8 to 23 levels off, would
 * not group; at 12 a pill's corner rounding, 13 to 16 off, would.
 */
export const EDGE_OVER = 16;

/**
 * No group of {@link EDGE_OVER} pixels may be larger than this. Rounding along
 * an edge groups to 8 px at most on the highest-contrast theme, and every
 * defect found groups to 37 px or more; 12 leaves room on both sides.
 */
export const EDGE_GROUP_MAX = 12;

/** No pixel anywhere may differ by more than this: rounding reaches 49, a glyph or a fill in the wrong place goes past it. */
export const OUTLIER_OVER = 64;

/**
 * The web box and slim's box agree in x, y, width and height to within half a
 * layout unit, in points. WebKit lays out in 1/64 px and slim reproduces it,
 * so anything larger is a layout rule still unmatched.
 */
export const GEOMETRY_WITHIN = 1 / 128;

/** How one region of two pictures differs. */
export interface RegionDiff {
  /** Pixels in the region. */
  area: number;
  /** Pixels that differ in any channel at all: the distance to zero, a reading that decides nothing. */
  off: number;
  /** `off / area`, 0 to 1. */
  share: number;
  /** The largest channel difference in the region, 0 to 255. */
  max: number;
  /** The mean of every pixel's largest channel difference, 0 to 255. */
  meanDelta: number;
  /** Flat pixels that differ by more than {@link FLAT_WITHIN}. */
  flatOver: number;
  /** The largest difference at a flat pixel. */
  flatMax: number;
  /** The largest 8-connected group of pixels differing by more than {@link EDGE_OVER}, in pixels. */
  edgeGroup: number;
  /** Pixels that differ by more than {@link OUTLIER_OVER}. */
  outliers: number;
}

/** A pixel's difference: its largest channel difference, 0 to 255. */
function pixelDelta(a: Picture, b: Picture, i: number): number {
  return Math.max(
    Math.abs(a.data[i]! - b.data[i]!),
    Math.abs(a.data[i + 1]! - b.data[i + 1]!),
    Math.abs(a.data[i + 2]! - b.data[i + 2]!),
  );
}

/** Whether `web`'s 3×3 neighbourhood of (x, y), cut to the picture, spans at most {@link FLAT_SPAN} in every channel. */
function isFlat(web: Picture, x: number, y: number): boolean {
  for (let c = 0; c < 3; c++) {
    let lo = 255;
    let hi = 0;
    for (let ny = Math.max(0, y - 1); ny <= Math.min(web.height - 1, y + 1); ny++) {
      for (let nx = Math.max(0, x - 1); nx <= Math.min(web.width - 1, x + 1); nx++) {
        const v = web.data[(ny * web.width + nx) * 4 + c]!;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    if (hi - lo > FLAT_SPAN) return false;
  }
  return true;
}

/**
 * Compare `box` of `web` and `slim`, and paint what differs into `heat`.
 * Flatness is read from the web picture, which is the reference: a line only
 * slim draws lands on a flat web pixel and fails there.
 */
export function diffRegion(web: Picture, slim: Picture, box: PixelBox, heat: Picture | null = null): RegionDiff {
  let off = 0;
  let max = 0;
  let total = 0;
  let flatOver = 0;
  let flatMax = 0;
  let outliers = 0;
  const edge = new Uint8Array(box.w * box.h);
  for (let y = box.y; y < box.y + box.h; y++) {
    for (let x = box.x; x < box.x + box.w; x++) {
      const i = (y * web.width + x) * 4;
      const d = pixelDelta(web, slim, i);
      total += d;
      if (d > 0) off += 1;
      if (d > max) max = d;
      if (d > OUTLIER_OVER) outliers += 1;
      if (d > EDGE_OVER) edge[(y - box.y) * box.w + (x - box.x)] = 1;
      if (d > 0 && isFlat(web, x, y)) {
        if (d > FLAT_WITHIN) flatOver += 1;
        if (d > flatMax) flatMax = d;
      }
      if (heat !== null) heatPixel(heat, i, slim, d);
    }
  }
  const area = box.w * box.h;
  return {
    area,
    off,
    share: area === 0 ? 0 : off / area,
    max,
    meanDelta: area === 0 ? 0 : total / area,
    flatOver,
    flatMax,
    edgeGroup: largestGroup(edge, box.w, box.h),
    outliers,
  };
}

/** The size of the largest 8-connected group of set cells in a `w`×`h` mask. The mask is consumed. */
function largestGroup(mask: Uint8Array, w: number, h: number): number {
  let largest = 0;
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] !== 1) continue;
    mask[start] = 0;
    stack.push(start);
    let size = 0;
    while (stack.length > 0) {
      const at = stack.pop()!;
      size += 1;
      const x = at % w;
      const y = (at - x) / w;
      for (let ny = Math.max(0, y - 1); ny <= Math.min(h - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(w - 1, x + 1); nx++) {
          const n = ny * w + nx;
          if (mask[n] === 1) {
            mask[n] = 0;
            stack.push(n);
          }
        }
      }
    }
    if (size > largest) largest = size;
  }
  return largest;
}

/** The web box minus slim's, in points; null where the web drew no box. */
export interface BoxDelta {
  dx: number | null;
  dy: number | null;
  dw: number | null;
  dh: number | null;
}

/** A state's verdict: whether it passes, and each rule it failed with its figure. */
export interface Verdict {
  pass: boolean;
  /** One line per failed rule, as `geometry Δh -0.019`, `flat 212 px over 2, max 9`, `edge group 108 px`, `edge 20 px over 64`. */
  failed: string[];
}

/** Judge one state by the three rules: geometry exact, flat areas within {@link FLAT_WITHIN}, no edge group or outlier. */
export function judge(diff: RegionDiff, delta: BoxDelta): Verdict {
  const failed: string[] = [];
  const axes: [string, number | null][] = [["Δx", delta.dx], ["Δy", delta.dy], ["Δw", delta.dw], ["Δh", delta.dh]];
  for (const [name, d] of axes) {
    if (d !== null && Math.abs(d) > GEOMETRY_WITHIN) failed.push(`geometry ${name} ${d.toFixed(3)}`);
  }
  if (diff.flatOver > 0) failed.push(`flat ${diff.flatOver} px over ${FLAT_WITHIN}, max ${diff.flatMax}`);
  if (diff.edgeGroup > EDGE_GROUP_MAX) failed.push(`edge group ${diff.edgeGroup} px`);
  if (diff.outliers > 0) failed.push(`edge ${diff.outliers} px over ${OUTLIER_OVER}`);
  return { pass: failed.length === 0, failed };
}

/**
 * One pixel of the heat picture: slim's pixel washed to a third of its
 * light, so the components stay legible, with every pixel that differs at
 * all laid over it in red, brighter the larger the difference.
 */
function heatPixel(heat: Picture, i: number, under: Picture, d: number): void {
  const grey = Math.round((under.data[i]! * 0.3 + under.data[i + 1]! * 0.59 + under.data[i + 2]! * 0.11) / 3);
  if (d > 0) {
    heat.data[i] = Math.min(255, 128 + 4 * d);
    heat.data[i + 1] = grey >> 1;
    heat.data[i + 2] = grey >> 1;
  } else {
    heat.data[i] = grey;
    heat.data[i + 1] = grey;
    heat.data[i + 2] = grey;
  }
  heat.data[i + 3] = 255;
}

/** Three pictures of one height laid side by side with a gutter of `ground`. */
export function sideBySide(pictures: Picture[], gutter = 16, ground = 128): Picture {
  const height = Math.max(...pictures.map((p) => p.height));
  const width = pictures.reduce((n, p) => n + p.width, 0) + gutter * (pictures.length - 1);
  const out = blankPicture(width, height);
  out.data.fill(ground);
  for (let i = 3; i < out.data.length; i += 4) out.data[i] = 255;
  let left = 0;
  for (const p of pictures) {
    for (let y = 0; y < p.height; y++) out.data.set(p.data.subarray(y * p.width * 4, (y + 1) * p.width * 4), (y * width + left) * 4);
    left += p.width + gutter;
  }
  return out;
}
