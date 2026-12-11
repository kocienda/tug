/**
 * An arc's lane: its entry's number on its cycle, and the series hue that
 * number keys. Over hand-built cycles, since the question is only which entry
 * the arc is and what its number makes of the hue.
 */

import { describe, expect, test } from "bun:test";

import type { CycleEntryWire, CycleWire } from "@/lib/changeset-types";
import { arcLane, laneHue } from "../arc-lane";

function entry(n: number, rest: Partial<CycleEntryWire> = {}): CycleEntryWire {
  return {
    n,
    brief: `briefs/entry-${n}-brief.md`,
    waits: [],
    added: "2026-12-01T00:00:00Z",
    state: "running",
    ...rest,
  };
}

function cycle(id: string, entries: CycleEntryWire[]): CycleWire {
  return {
    id,
    name: `cycle ${id}`,
    created: "2026-12-01T00:00:00Z",
    updated: "2026-12-01T00:00:00Z",
    project_dir: "/work/tug",
    entries,
    landed: 0,
  };
}

describe("laneHue", () => {
  test("numbers one to eight take hues one to eight", () => {
    for (let n = 1; n <= 8; n++) expect(laneHue(n)).toBe(n);
  });

  test("entry nine wraps to hue one, sixteen to eight", () => {
    expect(laneHue(9)).toBe(1);
    expect(laneHue(16)).toBe(8);
    expect(laneHue(17)).toBe(1);
  });
});

describe("arcLane", () => {
  const cycles = [
    cycle("aaaa0001", [
      entry(1, { arc: { name: "search-index" } }),
      entry(2, { name: "search-query", state: "ready" }),
      entry(9, { arc: { name: "export-csv" } }),
    ]),
  ];

  test("an arc carried by an entry wears that entry's number and hue", () => {
    expect(arcLane(cycles, "search-index")).toEqual({ n: 1, hue: 1 });
  });

  test("an arc on entry nine wraps to hue one", () => {
    expect(arcLane(cycles, "export-csv")).toEqual({ n: 9, hue: 1 });
  });

  test("an arc on no cycle has no lane", () => {
    expect(arcLane(cycles, "unrelated")).toBeNull();
    expect(arcLane([], "search-index")).toBeNull();
  });

  test("a card bound to no arc has no lane", () => {
    expect(arcLane(cycles, null)).toBeNull();
    expect(arcLane(cycles, undefined)).toBeNull();
    expect(arcLane(cycles, "")).toBeNull();
  });

  test("an entry no arc carries yet is not a lane, though queued under the name", () => {
    expect(arcLane(cycles, "search-query")).toBeNull();
  });

  test("an arc the projection reads as running under its owner key has a lane", () => {
    const opened = [
      cycle("aaaa0002", [
        entry(3, { name: "search-query", owner_id: "owner-q", state: "running" }),
      ]),
    ];
    expect(arcLane(opened, "search-query")).toEqual({ n: 3, hue: 3 });
  });

  test("the owner key decides over a name another entry wears", () => {
    const two = [
      cycle("aaaa0003", [entry(1, { arc: { name: "fold" } })]),
      cycle("aaaa0004", [entry(4, { arc: { name: "fold" }, owner_id: "owner-fold" })]),
    ];
    expect(arcLane(two, "fold", "owner-fold")).toEqual({ n: 4, hue: 4 });
  });

  test("by name, a live entry wins over a joined one of an earlier generation", () => {
    const reused = [
      cycle("aaaa0005", [
        entry(2, { arc: { name: "fold" }, state: "joined" }),
        entry(5, { arc: { name: "fold" }, state: "running" }),
      ]),
    ];
    expect(arcLane(reused, "fold")).toEqual({ n: 5, hue: 5 });
  });

  test("a dropped entry is never a lane", () => {
    const dropped = [cycle("aaaa0006", [entry(6, { arc: { name: "gone" }, state: "dropped" })])];
    expect(arcLane(dropped, "gone")).toBeNull();
  });
});
