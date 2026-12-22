/**
 * list-view-scroll-thumb — the drawn scrollbar's geometry.
 *
 * The guarantee is that a thumb dragged by `d` layout px lands `scrollTop`
 * where the thumb is drawn `d` px further on, at any content height, so it
 * stays under the pointer.
 */

import { describe, expect, test } from "bun:test";

import {
  SCROLL_THUMB_MIN_PX,
  clampThumbTop,
  pageStep,
  scrollThumbGeometry,
  scrollTopForThumbTop,
  trackPressDirection,
} from "../list-view-scroll-thumb";

describe("scrollThumbGeometry", () => {
  test("nothing to scroll is an idle track", () => {
    const g = scrollThumbGeometry(400, 400, 0);
    expect(g.active).toBe(false);
    expect(g.length).toBe(0);
    expect(scrollThumbGeometry(400, 400.4, 0).active).toBe(false);
    expect(scrollThumbGeometry(0, 9000, 0).active).toBe(false);
  });

  test("the thumb is the visible fraction of the track", () => {
    const g = scrollThumbGeometry(400, 1600, 0);
    expect(g.active).toBe(true);
    expect(g.track).toBe(400);
    expect(g.length).toBe(100);
    expect(g.travel).toBe(300);
    expect(g.maxScroll).toBe(1200);
  });

  test("a whale transcript's thumb holds the minimum length", () => {
    const g = scrollThumbGeometry(401, 64048, 0);
    expect(g.length).toBe(SCROLL_THUMB_MIN_PX);
    expect(g.travel).toBe(401 - SCROLL_THUMB_MIN_PX);
  });

  test("the thumb's offset follows scrollTop and stays on the track", () => {
    expect(scrollThumbGeometry(400, 1600, 600).top).toBe(150);
    expect(scrollThumbGeometry(400, 1600, 1200).top).toBe(300);
    expect(scrollThumbGeometry(400, 1600, 5000).top).toBe(300);
    expect(scrollThumbGeometry(400, 1600, -20).top).toBe(0);
  });
});

describe("scrollTopForThumbTop", () => {
  test("inverts the thumb's offset", () => {
    const g = scrollThumbGeometry(401, 64048, 0);
    for (const top of [0, 17, 190.5, g.travel]) {
      const scrollTop = scrollTopForThumbTop(top, g);
      expect(scrollThumbGeometry(401, 64048, scrollTop).top).toBeCloseTo(top, 9);
    }
  });

  test("a drag of d px moves the thumb d px at any content height", () => {
    for (const height of [900, 12_000, 64_048, 2_000_000]) {
      const g = scrollThumbGeometry(401, height, 0);
      const d = Math.min(229, g.travel);
      const after = scrollThumbGeometry(401, height, scrollTopForThumbTop(d, g));
      expect(after.top).toBeCloseTo(d, 9);
    }
  });

  test("past either end clamps to the end", () => {
    const g = scrollThumbGeometry(400, 1600, 0);
    expect(scrollTopForThumbTop(-50, g)).toBe(0);
    expect(scrollTopForThumbTop(10_000, g)).toBe(1200);
    expect(clampThumbTop(10_000, g)).toBe(300);
  });
});

describe("track presses", () => {
  test("page by 87.5 % of the scrollport, never overlapping more than 40 px", () => {
    expect(pageStep(200)).toBe(175);
    expect(pageStep(400)).toBe(360);
    expect(pageStep(1000)).toBe(960);
  });

  test("a press above the thumb pages up, below it pages down, on it does neither", () => {
    const g = scrollThumbGeometry(400, 1600, 600);
    expect(trackPressDirection(10, g)).toBe(-1);
    expect(trackPressDirection(149.9, g)).toBe(-1);
    expect(trackPressDirection(150, g)).toBe(0);
    expect(trackPressDirection(249.9, g)).toBe(0);
    expect(trackPressDirection(250, g)).toBe(1);
  });
});
