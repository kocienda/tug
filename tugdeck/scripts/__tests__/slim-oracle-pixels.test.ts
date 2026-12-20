/**
 * The slim oracle's pixels: the PNG round trip, the per-class comparison and
 * its verdict, and pasting a pointer state's crop into the web picture.
 */

import { describe, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";

import { blankPicture, clampBox, diffRegion, judge, paste, readPng, writePng, type Picture } from "../slim-oracle-pixels";

function solid(width: number, height: number, rgb: [number, number, number]): Picture {
  const p = blankPicture(width, height);
  for (let i = 0; i < width * height; i++) p.data.set([...rgb, 255], i * 4);
  return p;
}

function copy(p: Picture): Picture {
  return { width: p.width, height: p.height, data: Uint8Array.from(p.data) };
}

function set(p: Picture, x: number, y: number, rgb: [number, number, number]): void {
  p.data.set([...rgb, 255], (y * p.width + x) * 4);
}

function grey(p: Picture, x: number, y: number): number {
  return p.data[(y * p.width + x) * 4]!;
}

/** Alternate columns 0 and 120: no pixel's neighbourhood is flat, as along an edge or inside a glyph. */
function textured(width: number, height: number): Picture {
  const p = blankPicture(width, height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) set(p, x, y, x % 2 === 0 ? [0, 0, 0] : [120, 120, 120]);
  return p;
}

/** `web` with `by` levels added at each of `at`. */
function nudged(web: Picture, at: [number, number][], by: number): Picture {
  const p = copy(web);
  for (const [x, y] of at) {
    const v = grey(web, x, y) + by;
    set(p, x, y, [v, v, v]);
  }
  return p;
}

const whole = (p: Picture) => ({ x: 0, y: 0, w: p.width, h: p.height });
const placed = { dx: 0, dy: 0, dw: 0, dh: 0 };

describe("png", () => {
  test("an RGBA picture survives a write and a read", () => {
    const p = blankPicture(5, 3);
    for (let i = 0; i < p.data.length; i++) p.data[i] = (i * 37) & 255;
    const back = readPng(writePng(p));
    expect(back.width).toBe(5);
    expect(back.height).toBe(3);
    expect([...back.data]).toEqual([...p.data]);
  });

  test("an RGB PNG with every filter reads as opaque RGBA", () => {
    // Two pixels a row, four rows, one row per filter type 1..4, built by hand.
    const width = 2;
    const rows = [
      [1, 10, 20, 30, 5, 5, 5], // sub: second pixel is first + 5
      [2, 1, 1, 1, 1, 1, 1], // up: each byte is the row above + 1
      [3, 0, 0, 0, 0, 0, 0], // average of left and up
      [4, 0, 0, 0, 0, 0, 0], // paeth
    ];
    const raw = Uint8Array.from(rows.flat());
    const ihdr = new Uint8Array(13);
    new DataView(ihdr.buffer).setUint32(0, width);
    new DataView(ihdr.buffer).setUint32(4, rows.length);
    ihdr.set([8, 2, 0, 0, 0], 8);
    // The reader does not check CRCs, so the chunks carry zeros.
    const chunk = (type: string, body: Uint8Array): number[] => {
      const len = [body.length >>> 24, (body.length >>> 16) & 255, (body.length >>> 8) & 255, body.length & 255];
      return [...len, ...[...type].map((c) => c.charCodeAt(0)), ...body, 0, 0, 0, 0];
    };
    const bytes = Uint8Array.from([
      137, 80, 78, 71, 13, 10, 26, 10,
      ...chunk("IHDR", ihdr),
      ...chunk("IDAT", deflateSync(raw)),
      ...chunk("IEND", new Uint8Array()),
    ]);
    const p = readPng(bytes);
    const px = (x: number, y: number) => [...p.data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
    expect(px(0, 0)).toEqual([10, 20, 30, 255]);
    expect(px(1, 0)).toEqual([15, 25, 35, 255]);
    expect(px(0, 1)).toEqual([11, 21, 31, 255]);
    expect(px(1, 1)).toEqual([16, 26, 36, 255]);
    // Average: left 0 for the first pixel, so (0 + up) >> 1.
    expect(px(0, 2)).toEqual([5, 10, 15, 255]);
    expect(px(1, 2)).toEqual([10, 18, 25, 255]);
    // Paeth with a zero residue picks the nearest of left, up and up-left.
    expect(px(0, 3)).toEqual([5, 10, 15, 255]);
  });

  test("a shape the oracle never meets is refused by name", () => {
    const p = writePng(blankPicture(1, 1));
    p[24] = 16; // bit depth
    expect(() => readPng(p)).toThrow(/depth 16/);
  });
});

describe("diff", () => {
  test("any difference is off, with the largest and the mean beside it", () => {
    const a = solid(4, 4, [100, 100, 100]);
    const b = solid(4, 4, [124, 100, 100]);
    const d = diffRegion(a, b, { x: 0, y: 0, w: 4, h: 4 });
    expect(d.off).toBe(16);
    expect(d.max).toBe(24);
    expect(d.meanDelta).toBe(24);
    const same = diffRegion(a, solid(4, 4, [100, 100, 100]), { x: 0, y: 0, w: 4, h: 4 });
    expect(same.off).toBe(0);
    expect(same.max).toBe(0);
  });

  test("a difference counts only inside the region", () => {
    const a = solid(4, 4, [0, 0, 0]);
    const b = solid(4, 4, [0, 0, 0]);
    b.data.set([200, 0, 0, 255], (1 * 4 + 1) * 4);
    b.data.set([200, 0, 0, 255], (3 * 4 + 3) * 4);
    const d = diffRegion(a, b, { x: 0, y: 0, w: 2, h: 2 });
    expect(d.area).toBe(4);
    expect(d.off).toBe(1);
    expect(d.outliers).toBe(1);
    expect(d.share).toBe(0.25);
  });

  test("a box is cut to the picture and rounded outward", () => {
    expect(clampBox({ x: -2.5, y: 1.2, w: 10, h: 2.1 }, 6, 6)).toEqual({ x: 0, y: 1, w: 6, h: 3 });
  });

  test("paste copies one box and leaves the rest", () => {
    const to = solid(3, 3, [0, 0, 0]);
    const from = solid(3, 3, [9, 9, 9]);
    paste(to, from, { x: 1, y: 1, w: 1, h: 2 });
    expect(to.data[(1 * 3 + 1) * 4]).toBe(9);
    expect(to.data[(2 * 3 + 1) * 4]).toBe(9);
    expect(to.data[(1 * 3 + 2) * 4]).toBe(0);
    expect(to.data[0]).toBe(0);
  });
});

describe("verdict", () => {
  test("a dithered fill passes", () => {
    const web = solid(20, 20, [100, 100, 100]);
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) if ((x + y) % 2 === 0) set(web, x, y, [101, 101, 101]);
    const d = diffRegion(web, solid(20, 20, [100, 100, 100]), whole(web));
    expect(d.flatMax).toBe(1);
    expect(judge(d, placed)).toEqual({ pass: true, failed: [] });
  });

  test("a fill 3 levels off fails as flat", () => {
    const web = solid(20, 20, [100, 100, 100]);
    const d = diffRegion(web, solid(20, 20, [103, 103, 103]), whole(web));
    expect(judge(d, placed)).toEqual({ pass: false, failed: ["flat 400 px over 2, max 3"] });
  });

  test("a 1 px line 10 levels off that only slim draws fails as flat", () => {
    const web = solid(30, 21, [50, 50, 50]);
    const slim = nudged(web, Array.from({ length: 20 }, (_, x): [number, number] => [x + 5, 10]), 10);
    const d = diffRegion(web, slim, whole(web));
    expect(d.edgeGroup).toBe(0);
    expect(judge(d, placed)).toEqual({ pass: false, failed: ["flat 20 px over 2, max 10"] });
  });

  test("a 20 px line 20 levels off that only the deck draws fails as a group", () => {
    const slim = solid(30, 21, [50, 50, 50]);
    const web = nudged(slim, Array.from({ length: 20 }, (_, x): [number, number] => [x + 5, 10]), 20);
    const d = diffRegion(web, slim, whole(web));
    expect(d.flatOver).toBe(0);
    expect(judge(d, placed)).toEqual({ pass: false, failed: ["edge group 20 px"] });
  });

  test("a 13 px group at 17 levels fails and an 8 px one passes", () => {
    const web = textured(30, 9);
    const run = (n: number) => Array.from({ length: n }, (_, x): [number, number] => [x + 2, 4]);
    const thirteen = diffRegion(web, nudged(web, run(13), 17), whole(web));
    expect(thirteen.edgeGroup).toBe(13);
    expect(judge(thirteen, placed)).toEqual({ pass: false, failed: ["edge group 13 px"] });
    const eight = diffRegion(web, nudged(web, run(8), 17), whole(web));
    expect(eight.edgeGroup).toBe(8);
    expect(judge(eight, placed)).toEqual({ pass: true, failed: [] });
  });

  test("a group joins across corners", () => {
    const web = textured(30, 30);
    const diagonal = Array.from({ length: 13 }, (_, i): [number, number] => [i + 2, i + 2]);
    expect(diffRegion(web, nudged(web, diagonal, 17), whole(web)).edgeGroup).toBe(13);
  });

  test("scattered single pixels at 40 pass", () => {
    const web = textured(30, 30);
    const scattered: [number, number][] = [];
    for (let y = 1; y < 30; y += 2) for (let x = 1; x < 30; x += 2) scattered.push([x, y]);
    const d = diffRegion(web, nudged(web, scattered, 40), whole(web));
    expect(d.edgeGroup).toBe(1);
    expect(judge(d, placed)).toEqual({ pass: true, failed: [] });
  });

  test("one pixel at 65 fails", () => {
    const web = textured(10, 10);
    const d = diffRegion(web, nudged(web, [[4, 4]], 65), whole(web));
    expect(judge(d, placed)).toEqual({ pass: false, failed: ["edge 1 px over 64"] });
    expect(judge(diffRegion(web, nudged(web, [[4, 4]], 64), whole(web)), placed).pass).toBe(true);
  });

  test("a box 1/64 px off fails as geometry and 1/256 px passes", () => {
    const web = solid(4, 4, [9, 9, 9]);
    const clean = diffRegion(web, copy(web), whole(web));
    expect(judge(clean, { ...placed, dw: 1 / 64 })).toEqual({ pass: false, failed: ["geometry Δw 0.016"] });
    expect(judge(clean, { ...placed, dh: -0.01875 })).toEqual({ pass: false, failed: ["geometry Δh -0.019"] });
    expect(judge(clean, { ...placed, dx: 1 / 256, dy: -1 / 256 }).pass).toBe(true);
    expect(judge(clean, { dx: null, dy: null, dw: null, dh: null }).pass).toBe(true);
  });
});
