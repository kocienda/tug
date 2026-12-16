/**
 * flowReleaseStop — where a released swipe settles: the stop nearest where
 * the hand's speed would have carried the strip, a paging scroll view's rule.
 *
 * A lifted hand's velocity is projected `FLOW_FLICK_COAST_S` × sensitivity
 * seconds on. A small slow move goes back to the stop it left; a drag past
 * halfway or a flick goes on; a hard flick skips stops; and the answer is
 * never anywhere the strip cannot scroll to.
 *
 * This replaces `flowNextStop`, whose tests pinned "never short of the first
 * stop ahead": every swipe past the hump went on a whole card. That decision
 * is reversed, on the user's word, for the standard threshold.
 *
 * Pure math over a hand-built strip — no DOM, no store, no fixtures.
 */

import { describe, expect, test } from "bun:test";

import {
  FLOW_FLICK_COAST_S,
  FLOW_FLICK_SENSITIVITY,
  flowReleaseStop,
  type FlowStrip,
} from "@/lib/layout-imposer";

/** Eight 400px slots with 5px gaps: stops every 405px, through a band of 800,
 *  so the far clamp is 3235 - 800 = 2435. */
const EXTENT = 400;
const GAP = 5;
const PITCH = EXTENT + GAP;
const BAND = 800;
const positions = new Map<number, number>();
const extents = new Map<number, number>();
for (let slot = 0; slot < 8; slot++) {
  positions.set(slot, slot * PITCH);
  extents.set(slot, EXTENT);
}
const strip: FlowStrip = { positions, extents, width: 8 * EXTENT + 7 * GAP };
const FAR_END = strip.width - BAND;

/** A velocity whose projection reaches `px` at the shipped sensitivity. */
const speedFor = (px: number): number =>
  px / (FLOW_FLICK_COAST_S * FLOW_FLICK_SENSITIVITY);

const stop = (offset: number, velocity?: number, sensitivity?: number) =>
  flowReleaseStop({ strip, band: BAND, offset, velocity, sensitivity });

describe("a release with no speed", () => {
  test("goes back from a move short of halfway", () => {
    expect(stop(30)).toBe(0);
    expect(stop(200)).toBe(0);
    expect(stop(PITCH - 30)).toBe(PITCH);
  });

  test("goes on from a drag past halfway", () => {
    expect(stop(210)).toBe(PITCH);
    expect(stop(1000)).toBe(2 * PITCH);
  });
});

describe("a lifted hand's speed", () => {
  test("a small slow move goes back to the stop it left", () => {
    // Aim 30 + 100 = 130: nearer 0 than 405.
    expect(stop(30, speedFor(100))).toBe(0);
    expect(stop(PITCH - 30, -speedFor(100))).toBe(PITCH);
  });

  test("a flick from a small move goes on to the next stop", () => {
    // Aim 30 + 300 = 330: nearer 405.
    expect(stop(30, speedFor(300))).toBe(PITCH);
    expect(stop(PITCH - 30, -speedFor(300))).toBe(0);
  });

  test("a quick hand skips to the stop nearest its aim", () => {
    // Aim 200 + 800 = 1000: 810 is 190 away, 1215 is 215.
    expect(stop(200, speedFor(800))).toBe(2 * PITCH);
    // Aim 200 + 1100 = 1300: 1215 is 85 away.
    expect(stop(200, speedFor(1100))).toBe(3 * PITCH);
  });

  test("a flick past either end lands on the clamp", () => {
    expect(stop(200, speedFor(10_000))).toBe(FAR_END);
    expect(stop(1000, -speedFor(10_000))).toBe(0);
    expect(stop(200, Infinity)).toBe(FAR_END);
  });

  test("a hand that reversed before the lift is carried its last way", () => {
    // Dragged past halfway, then flicked back: aim 300 - 400 = -100.
    expect(stop(300, -speedFor(400))).toBe(0);
  });

  test("a single-stop release turns one card however fast it reads", () => {
    const single = (offset: number, velocity: number) =>
      flowReleaseStop({ strip, band: BAND, offset, velocity, single: true });
    expect(single(0, speedFor(100))).toBe(0);
    expect(single(0, speedFor(300))).toBe(PITCH);
    expect(single(0, speedFor(5_000))).toBe(PITCH);
    expect(single(2 * PITCH, -speedFor(5_000))).toBe(PITCH);
  });
});

describe("the sensitivity", () => {
  test("zero turns flicking off: the stop nearest the hand", () => {
    expect(stop(30, speedFor(800), 0)).toBe(0);
    expect(stop(210, speedFor(800), 0)).toBe(PITCH);
  });

  test("a higher value carries the same hand further", () => {
    // Aim 200 + 1600 = 1800: 1620 is 180 away, 2025 is 225.
    expect(stop(200, speedFor(800), FLOW_FLICK_SENSITIVITY * 2)).toBe(4 * PITCH);
  });
});

describe("a flick speed", () => {
  const flick = (offset: number, velocity: number, single?: boolean) =>
    flowReleaseStop({ strip, band: BAND, offset, velocity, flickSpeed: 350, single });

  test("a short fast swipe goes on one stop, though its projection falls short of halfway", () => {
    // Aim 30 + 400 × 0.4 = 190, nearer 0 than 405.
    expect(stop(30, 400)).toBe(0);
    expect(flick(30, 400)).toBe(PITCH);
    expect(flick(PITCH - 30, -400)).toBe(0);
  });

  test("a lift slower than the flick speed still goes back", () => {
    expect(flick(30, 300)).toBe(0);
    expect(flick(30, 0)).toBe(0);
  });

  test("it is one stop from where the hand is, never two", () => {
    // Dragged past halfway and flicked on: the stop ahead, not the one after.
    expect(flick(300, 400)).toBe(PITCH);
    // A flick against the drag goes back to the stop behind the hand.
    expect(flick(300, -400)).toBe(0);
  });

  test("a hard flick still skips the stops its speed would coast past", () => {
    expect(flick(30, speedFor(800))).toBe(2 * PITCH);
  });

  test("at the strip's end there is no stop ahead, and it stays", () => {
    expect(flick(0, -400)).toBe(0);
    expect(flick(FAR_END, 400)).toBe(FAR_END);
  });
});
