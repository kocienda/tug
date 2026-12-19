/**
 * The slim oracle's pixels: a PNG reader and writer for the two shapes the
 * oracle meets, and the per-state comparison.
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

/**
 * The per-channel difference a pixel may carry and still count as the same.
 * Twenty-four of 255 is under a tenth of a channel: an antialiased edge
 * placed a fraction of a pixel apart, or a colour a rounding step off, stays
 * the same; a wrong fill, a missing border or a glyph in the wrong place does
 * not.
 */
export const SAME_WITHIN = 24;

/** How one region of two pictures differs. */
export interface RegionDiff {
  /** Pixels in the region. */
  area: number;
  /** Pixels that differ in any channel at all. The bar is zero. */
  off: number;
  /** Pixels whose largest channel difference exceeds {@link SAME_WITHIN}: what an eye sees at once. */
  differing: number;
  /** `off / area`, 0 to 1. */
  share: number;
  /** The largest channel difference in the region, 0 to 255. */
  max: number;
  /** The mean of every pixel's largest channel difference, 0 to 255. */
  meanDelta: number;
}

/** Compare `box` of `a` and `b`, and paint what differs into `heat`. */
export function diffRegion(a: Picture, b: Picture, box: PixelBox, heat: Picture | null = null): RegionDiff {
  let off = 0;
  let differing = 0;
  let max = 0;
  let total = 0;
  for (let y = box.y; y < box.y + box.h; y++) {
    for (let x = box.x; x < box.x + box.w; x++) {
      const i = (y * a.width + x) * 4;
      const d = Math.max(
        Math.abs(a.data[i]! - b.data[i]!),
        Math.abs(a.data[i + 1]! - b.data[i + 1]!),
        Math.abs(a.data[i + 2]! - b.data[i + 2]!),
      );
      total += d;
      if (d > 0) off += 1;
      if (d > max) max = d;
      if (d > SAME_WITHIN) differing += 1;
      if (heat !== null) heatPixel(heat, i, b, d);
    }
  }
  const area = box.w * box.h;
  return { area, off, differing, share: area === 0 ? 0 : off / area, max, meanDelta: area === 0 ? 0 : total / area };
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
