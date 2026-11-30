/**
 * cycle-surface-view — what each view of a cycle shows, and the map marks'
 * corner dot.
 */

import { describe, expect, test } from "bun:test";

import { entryKey, sketchKey } from "@/components/tugways/cycle-map-layout";
import type { CycleRead, CycleReadEntry, CycleReadKeeper } from "@/components/tugways/cycle-surface/cycle-read";
import {
  cycleDotOf,
  cycleNextUp,
  cycleSealLines,
  cycleStaleWord,
  cycleViewEntries,
} from "@/components/tugways/cycle-surface/cycle-surface-view";

function entry(n: number, state: CycleReadEntry["state"], waits: number[] = [], openWaits = waits): CycleReadEntry {
  return {
    n,
    key: entryKey(n),
    title: `Entry ${n}`,
    brief: `briefs/e${n}-brief.md`,
    waits,
    openWaits,
    from: ["A"],
    state,
    where: null,
    sentence: state,
    arcEntry: null,
    planEntry: null,
    track: null,
    steps: [],
  };
}

/** Joined, joined, running, ready, waiting on the running one, waiting on a ready one, dropped. */
const ENTRIES = [
  entry(1, "joined"),
  entry(2, "joined", [1]),
  entry(3, "running", [2]),
  entry(4, "ready", [2]),
  entry(5, "waiting", [3]),
  entry(6, "waiting", [3, 4]),
  entry(7, "dropped"),
];

const numbers = (entries: readonly CycleReadEntry[]): number[] => entries.map((e) => e.n);

describe("cycleViewEntries", () => {
  test("All shows every entry", () => {
    expect(numbers(cycleViewEntries(ENTRIES, "all"))).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  test("Pending shows what is still to land: running, ready and waiting", () => {
    expect(numbers(cycleViewEntries(ENTRIES, "pending"))).toEqual([3, 4, 5, 6]);
  });

  // Reversed, 2026-11-29: Active also showed ready entries and those waiting
  // only on running arcs. A ready entry has no arc yet; it is pending.
  test("Active shows what is running, and nothing ready or waiting", () => {
    expect(numbers(cycleViewEntries(ENTRIES, "active"))).toEqual([3]);
  });
});

describe("cycleNextUp", () => {
  test("a waiting entry is next up when every open wait is on a running arc", () => {
    expect([...cycleNextUp(ENTRIES)]).toEqual([5]);
  });

  test("a wait already met does not count against it", () => {
    const entries = [entry(1, "joined"), entry(2, "running"), entry(3, "waiting", [1, 2], [2])];
    expect([...cycleNextUp(entries)]).toEqual([3]);
  });

  test("a wait on a number the cycle does not hold does not count against it", () => {
    // [B06] of the one-cycle-surface brief: such a wait is not something to
    // wait for, so it neither blocks next up nor makes an entry next up.
    const entries = [entry(1, "running"), entry(2, "waiting", [1, 9], [1]), entry(3, "waiting", [9], [])];
    expect([...cycleNextUp(entries)]).toEqual([2]);
  });

  test("a waiting entry with no open wait is not next up", () => {
    const entries = [entry(1, "joined"), entry(2, "waiting", [1], [])];
    expect([...cycleNextUp(entries)]).toEqual([]);
  });
});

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

describe("cycleStaleWord", () => {
  test("names the unlisted arcs that landed since", () => {
    expect(cycleStaleWord({ landed: [4], ahead: [10] })).toBe("Brief predates arc 4");
    expect(cycleStaleWord({ landed: [4, 6], ahead: [10] })).toBe("Brief predates arcs 4, 6");
  });
});

describe("cycleSealLines", () => {
  const chains = new Map<string, readonly string[]>([
    ["A", ["A"]],
    ["B", ["A", "B"]],
    ["C", ["C"]],
  ]);

  test("a sketch and the one it follows are one line", () => {
    expect(cycleSealLines([{ from: ["B"] }], chains)).toEqual([["A", "B"]]);
  });

  test("a line that only begins a longer one is left out", () => {
    expect(cycleSealLines([{ from: ["A"] }, { from: ["B"] }], chains)).toEqual([["A", "B"]]);
  });

  test("a want of its own is a line of its own, in the order named", () => {
    expect(cycleSealLines([{ from: ["C"] }, { from: ["B"] }, { from: ["C"] }], chains)).toEqual([["C"], ["A", "B"]]);
  });
});
