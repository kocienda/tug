/**
 * A session's callsign: the cycle's emblem and the arc's lane while the
 * session runs an arc on a cycle, the line's own emblem otherwise. Over
 * hand-built cycles, since the question is only which emblem and which lane
 * the subject resolves to.
 */

import { describe, expect, test } from "bun:test";

import type { CycleEntryWire, CycleWire } from "@/lib/changeset-types";
import { cycleEmblem, laneCallsign, resolveCallsign } from "../callsign";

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

function cycle(id: string, entries: CycleEntryWire[], emblem?: string, tint?: number): CycleWire {
  return {
    id,
    name: `cycle ${id}`,
    created: "2026-12-01T00:00:00Z",
    updated: "2026-12-01T00:00:00Z",
    project_dir: "/work/tug",
    entries,
    landed: 0,
    ...(emblem === undefined ? {} : { emblem }),
    ...(tint === undefined ? {} : { tint }),
  };
}

const cycles = [
  cycle("aaaa0001", [entry(1, { arc: { name: "search-index" } }), entry(10, { arc: { name: "export-csv" } })], "anchor"),
  cycle("bbbb0002", [entry(3, { arc: { name: "fresh-cycle" }, owner_id: "owner-fresh" })]),
  cycle("cccc0003", [entry(2, { arc: { name: "tinted-arc" } })], "pine", 5),
];

describe("the tint", () => {
  test("a bound session wears its cycle's tint with its cycle's emblem, never its line's", () => {
    const callsign = resolveCallsign(cycles, { arcName: "tinted-arc", emblem: "sun", tint: 2 });
    expect(callsign.emblem?.id).toBe("pine");
    expect(callsign.tint).toBe(5);
    expect(resolveCallsign(cycles, { arcName: "search-index", tint: 2 }).tint, "a cycle in the ink").toBeNull();
  });

  test("an unbound session wears its line's tint, and a value outside the eight is the ink", () => {
    expect(resolveCallsign(cycles, { emblem: "sun", tint: 7 }).tint).toBe(7);
    expect(resolveCallsign(cycles, { emblem: "sun", tint: 9 }).tint).toBeNull();
    expect(resolveCallsign(cycles, { emblem: "sun" }).tint).toBeNull();
  });

  test("a lane's callsign takes the tint it is given", () => {
    expect(laneCallsign(4, "anchor", null, 3).tint).toBe(3);
    expect(laneCallsign(4, "anchor").tint).toBeNull();
  });
});

describe("resolveCallsign", () => {
  test("a session bound to an arc on a cycle wears the cycle's emblem and the arc's lane", () => {
    const callsign = resolveCallsign(cycles, { arcName: "search-index", emblem: "sun" });
    expect(callsign.emblem?.id).toBe("anchor");
    expect(callsign.lane).toEqual({ n: 1, hue: 1 });
    expect(callsign.cycleId).toBe("aaaa0001");
  });

  test("two arcs on one cycle share its emblem, and their lanes tell them apart", () => {
    const one = resolveCallsign(cycles, { arcName: "search-index" });
    const ten = resolveCallsign(cycles, { arcName: "export-csv" });
    expect(one.emblem?.id).toBe(ten.emblem?.id);
    expect(ten.lane).toEqual({ n: 10, hue: 2 });
  });

  test("an arc is found by its owner key whatever the name says", () => {
    const callsign = resolveCallsign(cycles, { arcName: "renamed", arcOwnerId: "owner-fresh", emblem: "sun" });
    expect(callsign.lane).toEqual({ n: 3, hue: 3 });
    expect(callsign.cycleId).toBe("bbbb0002");
  });

  test("a cycle with no emblem yet resolves to the bare lane, never to the line's own emblem", () => {
    const callsign = resolveCallsign(cycles, { arcName: "fresh-cycle", emblem: "sun" });
    expect(callsign.emblem).toBeNull();
    expect(callsign.lane).toEqual({ n: 3, hue: 3 });
  });

  test("an unbound session wears its line's own emblem with no lane", () => {
    const callsign = resolveCallsign(cycles, { emblem: "sun" });
    expect(callsign.emblem?.id).toBe("sun");
    expect(callsign.emblem?.name).toBe("Sun");
    expect(callsign.lane).toBeNull();
    expect(callsign.cycleId).toBeNull();
  });

  test("a session bound to an arc on no cycle wears its own emblem", () => {
    const callsign = resolveCallsign(cycles, { arcName: "loose-arc", emblem: "moon" });
    expect(callsign.emblem?.id).toBe("moon");
    expect(callsign.lane).toBeNull();
  });

  test("a line with no emblem, or one this build does not know, has nothing to draw", () => {
    expect(resolveCallsign(cycles, {})).toEqual({ emblem: null, tint: null, lane: null, cycleId: null });
    expect(resolveCallsign(cycles, { emblem: "nonesuch" }).emblem).toBeNull();
  });
});

describe("cycleEmblem", () => {
  test("a cycle's emblem resolves to its picture, and one with none to null", () => {
    expect(cycleEmblem(cycles[0]!)?.name).toBe("Anchor");
    expect(cycleEmblem(cycles[1]!)).toBeNull();
  });
});

describe("laneCallsign", () => {
  test("an entry's number keys its lane hue, and the cycle's emblem is drawn with it", () => {
    const c = laneCallsign(10, "anchor");
    expect(c.lane).toEqual({ n: 10, hue: 2 });
    expect(c.emblem?.name).toBe("Anchor");
  });

  test("a cycle with no emblem, or one this build does not know, draws the bare number", () => {
    expect(laneCallsign(3, null).emblem).toBeNull();
    expect(laneCallsign(3, "not-an-emblem").emblem).toBeNull();
    expect(laneCallsign(3, undefined).lane).toEqual({ n: 3, hue: 3 });
  });
});
