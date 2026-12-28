/**
 * cycle-map-opening.test.ts — how far a scroller moves to show the whole of an
 * opened mark, where it starts to show it from, and the ease a mark opens on.
 */

import { describe, expect, it } from "bun:test";

import { cycleMapOpenEase } from "@/components/tugways/cycle-surface/cycle-map-opening";
import { openingTop, wholeScroll } from "@/components/tugways/cycle-surface/cycle-map-reveal";

describe("wholeScroll", () => {
  it("moves nothing when the whole of it stands clear of both ends", () => {
    expect(wholeScroll(20, 380, 400, 20)).toBe(0);
    expect(wholeScroll(100, 200, 400, 20)).toBe(0);
  });

  it("moves the least that shows it whole, with the margin", () => {
    expect(wholeScroll(150, 450, 400, 20)).toBe(70);
    expect(wholeScroll(-30, 270, 400, 20)).toBe(-50);
    expect(wholeScroll(5, 305, 400, 20)).toBe(-15);
  });

  it("shares out the room when it fits with less than the margin", () => {
    expect(wholeScroll(100, 490, 400, 20)).toBe(95);
    expect(wholeScroll(0, 390, 400, 20)).toBe(-5);
  });

  it("goes to the leading edge of one that does not fit", () => {
    expect(wholeScroll(300, 900, 400, 20)).toBe(280);
    expect(wholeScroll(-100, 500, 400, 20)).toBe(-120);
  });
});

describe("openingTop", () => {
  const mark = { top: 100, bottom: 144 };

  it("starts at the mark whose opening stands directly under it", () => {
    expect(openingTop(148, mark)).toBe(100);
  });

  it("starts at the opening where another of the row stands open between them", () => {
    expect(openingTop(448, mark)).toBe(448);
    expect(openingTop(148, null)).toBe(148);
  });
});

describe("cycleMapOpenEase", () => {
  it("runs from closed to open, never back, slow at both ends", () => {
    const at = Array.from({ length: 21 }, (_, i) => cycleMapOpenEase(i / 20));
    expect(at[0]).toBe(0);
    expect(at[10]).toBeCloseTo(0.5, 9);
    expect(at[20]).toBe(1);
    at.slice(1).forEach((v, i) => expect(v).toBeGreaterThan(at[i]!));
    expect(at[1]!).toBeLessThan(0.05);
    expect(at[19]!).toBeGreaterThan(0.95);
  });
});

