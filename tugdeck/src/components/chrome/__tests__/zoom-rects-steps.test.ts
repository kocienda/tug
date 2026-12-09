/**
 * The zoom run's frames: eight, spaced on a cubic ease-out from the source to
 * the destination, the first on the source's own box and the last on the
 * destination's, each peaking stronger than the one before.
 *
 * @covers tugdeck/src/components/chrome/zoom-rects.ts
 */

import { describe, expect, test } from "bun:test";

import {
  ZOOM_RUN_DURATION_MS,
  ZOOM_STEPS,
  ZOOM_SURFACE_DELAY_MS,
  ZOOM_SURFACE_FADE_MS,
  zoomStepFractions,
  zoomStepRect,
  zoomStepStrength,
} from "../zoom-rects";

const SMALL = { left: 360, top: 80, width: 20, height: 20 };
const LARGE = { left: 100, top: 200, width: 560, height: 300 };

describe("zoomStepFractions", () => {
  test("eight frames from 0 to 1, each step shorter than the last", () => {
    const fractions = zoomStepFractions();
    expect(fractions.length).toBe(ZOOM_STEPS);
    expect(fractions[0]).toBe(0);
    expect(fractions[ZOOM_STEPS - 1]).toBe(1);
    for (let i = 2; i < fractions.length; i += 1) {
      const before = fractions[i - 1] - fractions[i - 2];
      const step = fractions[i] - fractions[i - 1];
      expect(step).toBeGreaterThan(0);
      expect(step).toBeLessThan(before);
    }
  });
});

describe("zoomStepRect", () => {
  test("its ends are the rects themselves", () => {
    expect(zoomStepRect(SMALL, LARGE, 0)).toEqual(SMALL);
    expect(zoomStepRect(SMALL, LARGE, 1)).toEqual(LARGE);
  });

  test("a frame between stands edge by edge at its fraction of the way", () => {
    const rect = zoomStepRect({ left: 0, top: 0, width: 10, height: 10 }, { left: 100, top: 40, width: 30, height: 50 }, 0.5);
    expect(rect).toEqual({ left: 50, top: 20, width: 20, height: 30 });
  });

  test("a run crowds into its destination whichever way it goes", () => {
    for (const [from, to] of [
      [SMALL, LARGE],
      [LARGE, SMALL],
    ]) {
      const widths = zoomStepFractions().map((f) => zoomStepRect(from, to, f).width);
      const steps = widths.slice(1).map((w, i) => Math.abs(w - widths[i]));
      expect(steps[0]).toBeGreaterThan(steps[steps.length - 1]);
    }
  });
});

describe("zoomStepStrength", () => {
  test("rises from under half to full, the last frame the strongest", () => {
    expect(zoomStepStrength(0)).toBeLessThan(0.5);
    expect(zoomStepStrength(ZOOM_STEPS - 1)).toBe(1);
    for (let i = 1; i < ZOOM_STEPS; i += 1) {
      expect(zoomStepStrength(i)).toBeGreaterThan(zoomStepStrength(i - 1));
    }
  });
});

describe("the surface's share", () => {
  test("an arriving surface's fade ends with the run, over its last two-fifths", () => {
    expect(ZOOM_SURFACE_DELAY_MS + ZOOM_SURFACE_FADE_MS).toBe(ZOOM_RUN_DURATION_MS);
    expect(ZOOM_SURFACE_FADE_MS).toBeCloseTo(ZOOM_RUN_DURATION_MS * 0.4, 9);
  });
});
