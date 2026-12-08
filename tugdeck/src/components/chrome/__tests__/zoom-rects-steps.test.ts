/**
 * The zoom run's frames are the classic `ZoomRect`'s: Apple's `ZoomRecter`
 * sample, fourteen frames spaced by a ratio of 0.7 from the small rect, each
 * edge truncated to a whole pixel of its travel.
 *
 * @covers tugdeck/src/components/chrome/zoom-rects.ts
 */

import { describe, expect, test } from "bun:test";

import { ZOOM_RATIO, ZOOM_STEPS, zoomStepFractions, zoomStepRect } from "../zoom-rects";

const SMALL = { left: 360, top: 80, width: 20, height: 20 };
const LARGE = { left: 100, top: 200, width: 560, height: 300 };

describe("zoomStepFractions", () => {
  test("growing: fourteen frames climbing from 0.7^14 to 0.7 by 1/0.7", () => {
    const fractions = zoomStepFractions(true);
    expect(fractions.length).toBe(ZOOM_STEPS);
    expect(fractions[0]).toBeCloseTo(Math.pow(ZOOM_RATIO, 14), 12);
    expect(fractions[13]).toBeCloseTo(ZOOM_RATIO, 12);
    for (let i = 1; i < fractions.length; i += 1) {
      expect(fractions[i] / fractions[i - 1]).toBeCloseTo(1 / ZOOM_RATIO, 9);
    }
  });

  test("shrinking: the sample's own start, (1 - 0.7^15) * 0.7, falling by 0.7", () => {
    const fractions = zoomStepFractions(false);
    expect(fractions.length).toBe(ZOOM_STEPS);
    expect(fractions[0]).toBeCloseTo((1 - Math.pow(ZOOM_RATIO, 15)) * ZOOM_RATIO, 12);
    for (let i = 1; i < fractions.length; i += 1) {
      expect(fractions[i] / fractions[i - 1]).toBeCloseTo(ZOOM_RATIO, 9);
    }
  });

  test("the frames crowd at the small end both ways: no frame reaches the large rect", () => {
    expect(Math.max(...zoomStepFractions(true))).toBeLessThanOrEqual(ZOOM_RATIO + 1e-9);
    expect(Math.max(...zoomStepFractions(false))).toBeLessThan(ZOOM_RATIO);
    expect(Math.min(...zoomStepFractions(true))).toBeLessThan(0.01);
    expect(Math.min(...zoomStepFractions(false))).toBeLessThan(0.01);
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

  test("the first frames of a run stand on the small rect, within a few pixels", () => {
    const first = zoomStepRect(SMALL, LARGE, zoomStepFractions(true)[0]);
    expect(Math.abs(first.left - SMALL.left)).toBeLessThanOrEqual(2);
    expect(Math.abs(first.width - SMALL.width)).toBeLessThanOrEqual(4);
  });
});
