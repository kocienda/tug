/**
 * cycle-arc-split — the divider's clamp, its key steps, the pointer's share,
 * and the per-card key.
 */

import { describe, expect, test } from "bun:test";

import {
  clampCycleArcSplit,
  CYCLE_ARC_SPLIT_MIN_MAIN_PX,
  CYCLE_ARC_SPLIT_MIN_PANEL_PX,
  CYCLE_ARC_SPLIT_STEP,
  cycleArcSplitAt,
  cycleArcSplitKey,
  cycleArcSplitKeyStep,
} from "@/components/tugways/cycle-surface/cycle-arc-split";

describe("clampCycleArcSplit", () => {
  test("a share both columns can hold is kept", () => {
    expect(clampCycleArcSplit(0.4, 800)).toBe(0.4);
  });

  test("the panel is never narrower than its minimum", () => {
    expect(clampCycleArcSplit(0.05, 800)).toBe(CYCLE_ARC_SPLIT_MIN_PANEL_PX / 800);
  });

  test("the steps are never narrower than theirs", () => {
    expect(clampCycleArcSplit(0.95, 800)).toBe(1 - CYCLE_ARC_SPLIT_MIN_MAIN_PX / 800);
  });

  test("where the width cannot hold both minimums the panel's wins", () => {
    expect(clampCycleArcSplit(0.5, 300)).toBe(CYCLE_ARC_SPLIT_MIN_PANEL_PX / 300);
  });

  test("with no width known the share is held between a tenth and nine tenths", () => {
    expect(clampCycleArcSplit(0.01, 0)).toBe(0.1);
    expect(clampCycleArcSplit(0.99, 0)).toBe(0.9);
    expect(clampCycleArcSplit(Number.NaN, 0)).toBe(0.1);
  });
});

describe("cycleArcSplitKeyStep", () => {
  test("Left moves the divider toward the steps, so the panel grows a step", () => {
    expect(cycleArcSplitKeyStep("ArrowLeft", 0.3, 1000)).toBeCloseTo(0.3 + CYCLE_ARC_SPLIT_STEP);
  });

  test("Right moves it toward the panel, so the panel shrinks a step", () => {
    expect(cycleArcSplitKeyStep("ArrowRight", 0.3, 1000)).toBeCloseTo(0.3 - CYCLE_ARC_SPLIT_STEP);
  });

  test("a step stops at a column's minimum", () => {
    expect(cycleArcSplitKeyStep("ArrowRight", 0.17, 1000)).toBe(CYCLE_ARC_SPLIT_MIN_PANEL_PX / 1000);
    expect(cycleArcSplitKeyStep("ArrowLeft", 0.75, 1000)).toBe(1 - CYCLE_ARC_SPLIT_MIN_MAIN_PX / 1000);
  });

  test("any other key does not move it", () => {
    expect(cycleArcSplitKeyStep("ArrowUp", 0.3, 1000)).toBeNull();
    expect(cycleArcSplitKeyStep("Enter", 0.3, 1000)).toBeNull();
  });
});

describe("cycleArcSplitAt", () => {
  test("the panel's share is what lies right of the pointer", () => {
    expect(cycleArcSplitAt(700, 100, 1100)).toBeCloseTo(0.4);
  });

  test("a pointer past either edge is held to the columns' minimums", () => {
    expect(cycleArcSplitAt(1200, 100, 1100)).toBe(CYCLE_ARC_SPLIT_MIN_PANEL_PX / 1000);
    expect(cycleArcSplitAt(0, 100, 1100)).toBe(1 - CYCLE_ARC_SPLIT_MIN_MAIN_PX / 1000);
  });
});

describe("cycleArcSplitKey", () => {
  test("one key per card, apart from the shade's height", () => {
    expect(cycleArcSplitKey("card-1")).toBe("cycle-arc-split:card-1");
    expect(cycleArcSplitKey("card-1")).not.toBe(cycleArcSplitKey("card-2"));
  });
});
