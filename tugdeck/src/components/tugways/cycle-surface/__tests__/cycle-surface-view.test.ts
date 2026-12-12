/**
 * cycle-surface-view — the corner dot a map mark wears.
 */

import { describe, expect, test } from "bun:test";

import { entryKey, sketchKey } from "@/components/tugways/cycle-surface/cycle-map-layout";
import type { CycleRead, CycleReadKeeper } from "@/components/tugways/cycle-surface/cycle-read";
import { cycleDotOf } from "@/components/tugways/cycle-surface/cycle-surface-view";

function readWith(keeper: CycleReadKeeper): CycleRead {
  return { keeper, sketches: [] as CycleRead["sketches"] } as CycleRead;
}

const ACT = { mark: "Placed by the keeper", what: "", why: "", when: "", evidence: [] };

describe("cycleDotOf", () => {
  const read = readWith({
    acts: [
      { ...ACT, id: "a1", on: sketchKey("A") },
      { ...ACT, id: "a2", on: entryKey(4) },
    ],
    pins: [],
    stale: { landed: [4], ahead: [4, 9] },
  });

  test("a change nobody has opened is a fresh dot on its row's mark", () => {
    expect(cycleDotOf(read, new Set(), sketchKey("A"))).toBe("fresh");
  });

  test("a change already seen draws no dot", () => {
    expect(cycleDotOf(read, new Set(["a1"]), sketchKey("A"))).toBeUndefined();
  });

  test("an entry whose brief is stale wears the stale dot", () => {
    expect(cycleDotOf(read, new Set(), entryKey(9), 9)).toBe("stale");
  });

  test("a new change outranks a stale brief, and the stale dot shows once it is seen", () => {
    expect(cycleDotOf(read, new Set(), entryKey(4), 4)).toBe("fresh");
    expect(cycleDotOf(read, new Set(["a2"]), entryKey(4), 4)).toBe("stale");
  });

  test("a mark nothing concerns has no dot", () => {
    expect(cycleDotOf(read, new Set(), entryKey(2), 2)).toBeUndefined();
  });
});
