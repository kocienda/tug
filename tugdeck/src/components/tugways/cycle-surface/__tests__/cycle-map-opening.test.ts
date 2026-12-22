/**
 * cycle-map-opening.test.ts — how far a scroller moves to show the whole of an
 * opened mark, the ease a mark opens on, the sizes open marks settle at, and
 * what the marks beside them show of themselves as they narrow.
 */

import { describe, expect, it } from "bun:test";

import { cycleMapNarrowed, cycleMapOpenEase, settleOpenSizes, wordsShownAt } from "@/components/tugways/cycle-surface/cycle-map-opening";
import { wholeScroll } from "@/components/tugways/cycle-surface/cycle-map-reveal";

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

describe("settleOpenSizes", () => {
  /** One mark alone: what its band gives it, and how tall it is. */
  const alone = (widthAt: (height: number) => number, heightAt: (width: number) => number, from: number) =>
    settleOpenSizes(([height]) => [widthAt(height!)], ([width]) => [heightAt(width!)], [from]);

  it("reads the height at the width the band gives, and is done", () => {
    const read: number[] = [];
    const tall = (width: number): number => {
      read.push(width);
      return 100_000 / width;
    };
    expect(alone(() => 320, tall, 0)).toEqual({ widths: [320], heights: [312.5] });
    expect(read).toEqual([320]);
  });

  it("reads it again when the band gives less at that height", () => {
    const wide = (height: number): number => (height > 290 ? 330 : 340);
    expect(alone(wide, (width) => (width === 340 ? 300 : 310), 0)).toEqual({ widths: [330], heights: [310] });
  });

  it("settles where each width asks for the other, on the narrower", () => {
    const wide = (height: number): number => (height === 300 ? 330 : 340);
    const tall = (width: number): number => (width === 340 ? 300 : 310);
    for (const from of [0, 300, 310]) expect(alone(wide, tall, from)).toEqual({ widths: [330], heights: [310] });
  });

  it("settles two that take width from each other as they grow, at widths both have", () => {
    const wide = ([a, b]: readonly number[]): number[] => [b! > 400 ? 260 : 300, a! > 400 ? 250 : 300];
    const tall = (widths: readonly number[]): number[] => widths.map((width) => 126_000 / width);
    const { widths, heights } = settleOpenSizes(wide, tall, [0, 0]);
    expect(widths).toEqual([260, 250]);
    expect(heights).toEqual(tall(widths));
  });
});

describe("cycleMapNarrowed", () => {
  it("shows a mark whole that is no narrower beside an open one", () => {
    for (const open of [200, 340]) {
      expect(cycleMapNarrowed(200, open, wordsShownAt(200, open))).toEqual({ cut: 0, shown: 1, tuck: 0 });
    }
    expect(wordsShownAt(28, 28)).toBe(1);
  });

  it("cuts the words by what the mark has lost, and keeps them while they can be read", () => {
    expect(cycleMapNarrowed(200, 160, 1)).toEqual({ cut: 40, shown: 1, tuck: 0 });
    expect(cycleMapNarrowed(200, 120, 1)).toEqual({ cut: 80, shown: 1, tuck: 0 });
    expect(wordsShownAt(200, 120)).toBe(1);
  });

  it("shows no words where the mark ends too narrow for them", () => {
    expect(wordsShownAt(200, 119)).toBe(0);
  });

  it("brings the disc to the middle of a mark narrowed to it", () => {
    expect(cycleMapNarrowed(200, 96, 0).tuck).toBe(0);
    expect(cycleMapNarrowed(200, 36, 0).tuck).toBe(3);
    expect(cycleMapNarrowed(200, 28, 0).tuck).toBe(7);
  });
});

