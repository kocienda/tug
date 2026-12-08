/**
 * The zoom run's frames are the classic `ZoomRect`'s: Apple's `ZoomRecter`
 * sample, fourteen frames spaced by a ratio of 5/6 from the small rect, each
 * edge truncated to a whole pixel of its travel.
 *
 * @covers tugdeck/src/components/chrome/zoom-rects.ts
 */

import { describe, expect, test } from "bun:test";

import { ZOOM_RATIO, ZOOM_STEPS, zoomStepFractions, zoomStepRect } from "../zoom-rects";

const SMALL = { left: 360, top: 80, width: 20, height: 20 };
const LARGE = { left: 100, top: 200, width: 560, height: 300 };

describe("zoomStepFractions", () => {
  test("growing: fourteen frames from the small rect to the large, each step 6/5 the last", () => {
    const fractions = zoomStepFractions(true);
    expect(fractions.length).toBe(ZOOM_STEPS);
    expect(fractions[0]).toBe(0);
    expect(fractions[13]).toBeCloseTo(1, 12);
    for (let i = 2; i < fractions.length; i += 1) {
      const step = fractions[i] - fractions[i - 1];
      const before = fractions[i - 1] - fractions[i - 2];
      expect(step / before).toBeCloseTo(1 / ZOOM_RATIO, 9);
    }
  });

  test("shrinking: the same ladder walked down, from the large rect to the small", () => {
    expect(zoomStepFractions(false)).toEqual(zoomStepFractions(true).reverse());
    expect(zoomStepFractions(false)[13]).toBe(0);
  });
});

describe("zoomStepRect", () => {
  test("is the small rect at 0 and the large rect at 1", () => {
    expect(zoomStepRect(SMALL, LARGE, 0)).toEqual(SMALL);
    expect(zoomStepRect(SMALL, LARGE, 1)).toEqual(LARGE);
  });

  test("moves each edge a whole pixel count, truncated toward the small rect", () => {
    // Left and top travel -10, right +81, bottom +83; a quarter of those is
    // -2.5, -2.5, 20.25 and 20.75, each cut toward zero.
    const rect = zoomStepRect(
      { left: 10, top: 10, width: 10, height: 10 },
      { left: 0, top: 0, width: 101, height: 103 },
      0.25,
    );
    expect(rect).toEqual({ left: 8, top: 8, width: 32, height: 32 });
  });

  test("every frame of a run is a different box: none is spent standing on the last", () => {
    for (const growing of [true, false]) {
      const widths = zoomStepFractions(growing).map((f) => zoomStepRect(SMALL, LARGE, f).width);
      for (let i = 1; i < widths.length; i += 1) {
        expect(Math.abs(widths[i] - widths[i - 1])).toBeGreaterThanOrEqual(4);
      }
    }
  });
});
