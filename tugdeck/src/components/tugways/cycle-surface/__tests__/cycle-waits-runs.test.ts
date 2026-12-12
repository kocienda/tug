import { describe, expect, test } from "bun:test";

import { cycleWaitsRuns, cycleWaitsRunText } from "@/components/tugways/cycle-surface/cycle-waits-runs";

const text = (items: readonly { n: number; met?: boolean }[]): string =>
  cycleWaitsRuns(items).map(cycleWaitsRunText).join(" ");

const met = (ns: readonly number[]): { n: number; met: boolean }[] => ns.map((n) => ({ n, met: true }));

describe("cycleWaitsRuns", () => {
  test("sixteen consecutive numbers are one range", () => {
    expect(text(met(Array.from({ length: 16 }, (_, i) => i + 1)))).toBe("1–16");
  });

  test("a broken run is ranges and single numbers", () => {
    expect(text(met([1, 2, 3, 4, 5, 6, 7, 9, 12, 13, 14, 15, 16]))).toBe("1–7 9 12–16");
  });

  test("two consecutive numbers stay two chips", () => {
    expect(text(met([2, 3]))).toBe("2 3");
    expect(text(met([1, 2, 4]))).toBe("1 2 4");
  });

  test("a range never mixes met and unmet", () => {
    const runs = cycleWaitsRuns([
      { n: 1, met: true },
      { n: 2, met: true },
      { n: 3, met: true },
      { n: 4 },
      { n: 5 },
      { n: 6 },
    ]);
    expect(runs).toEqual([
      { from: 1, to: 3, met: true },
      { from: 4, to: 6, met: false },
    ]);
  });

  test("no numbers, no chips", () => {
    expect(cycleWaitsRuns([])).toEqual([]);
  });
});
