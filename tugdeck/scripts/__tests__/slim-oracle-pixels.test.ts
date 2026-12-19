/**
 * The slim oracle's pixels: the PNG round trip, the comparison's threshold,
 * and pasting a pointer state's crop into the web picture.
 */

import { describe, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";

import { SAME_WITHIN, blankPicture, clampBox, diffRegion, paste, readPng, writePng, type Picture } from "../slim-oracle-pixels";

function solid(width: number, height: number, rgb: [number, number, number]): Picture {
  const p = blankPicture(width, height);
  for (let i = 0; i < width * height; i++) p.data.set([...rgb, 255], i * 4);
  return p;
}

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
  test("any difference is off; one past the threshold is also visible", () => {
    const a = solid(4, 4, [100, 100, 100]);
    const b = solid(4, 4, [100 + SAME_WITHIN, 100, 100]);
    const d = diffRegion(a, b, { x: 0, y: 0, w: 4, h: 4 });
    expect(d.off).toBe(16);
    expect(d.differing).toBe(0);
    expect(d.max).toBe(SAME_WITHIN);
    expect(d.meanDelta).toBe(SAME_WITHIN);
    const same = diffRegion(a, solid(4, 4, [100, 100, 100]), { x: 0, y: 0, w: 4, h: 4 });
    expect(same.off).toBe(0);
    expect(same.max).toBe(0);
  });

  test("a difference past it counts, and only inside the region", () => {
    const a = solid(4, 4, [0, 0, 0]);
    const b = solid(4, 4, [0, 0, 0]);
    b.data.set([200, 0, 0, 255], (1 * 4 + 1) * 4);
    b.data.set([200, 0, 0, 255], (3 * 4 + 3) * 4);
    const d = diffRegion(a, b, { x: 0, y: 0, w: 2, h: 2 });
    expect(d.area).toBe(4);
    expect(d.off).toBe(1);
    expect(d.differing).toBe(1);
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
