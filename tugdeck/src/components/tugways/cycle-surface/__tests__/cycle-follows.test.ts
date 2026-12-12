/**
 * cycle-follows — how a cycle's sketches relate, from the one read to the
 * map's links.
 *
 * Covered: each sketch's standing; the marks a surface hands the map, with
 * the proposal's corner dot; and a link into every sketch that follows
 * another, on the map drawn whole and on the map cut into rows; and the
 * whole graph in one row at the width it takes.
 */

import { describe, expect, test } from "bun:test";

import {
  cycleMapFollows,
  cycleMapRows,
  layoutCycleMap,
  sealCycleMap,
  sketchKey,
  type CycleMapRow,
  type CycleMapSource,
} from "@/components/tugways/cycle-surface/cycle-map-layout";
import { NO_CYCLE_ARCS, readCycle } from "@/components/tugways/cycle-surface/cycle-read";
import { cycleDotOf, cycleMapMarks } from "@/components/tugways/cycle-surface/cycle-surface-view";

import { FOLLOWS_CYCLE } from "./follows-fixture";

const read = readCycle(FOLLOWS_CYCLE, { session: null, lookup: NO_CYCLE_ARCS, whenOf: (iso) => iso });
const NONE: ReadonlySet<string> = new Set();

/** The lineage links a row of the map draws, as `followed>follower`. */
function linksOf(row: CycleMapRow<CycleMapSource>, follows: ReadonlyMap<string, string>): string[] {
  const sealed = sealCycleMap(row.sources, row.sketches, follows);
  return layoutCycleMap(sealed.entries)
    .wires.filter((w) => w.from < 0 && w.to < 0)
    .map((w) => `${sealed.letters.get(w.from)}>${sealed.letters.get(w.to)}`);
}

describe("a sketch's standing", () => {
  test("is read once: a want of its own, following, or following with a proposal waiting", () => {
    expect(read.sketches.map((s) => [s.letter, s.standing])).toEqual([
      ["A", "own"],
      ["B", "follows"],
      ["C", "proposed"],
    ]);
  });

  test("a sketch with a proposal waiting still follows, in its want's colour", () => {
    expect(read.chains.get("C")).toEqual(["A", "B", "C"]);
    expect(read.hues.get("C")).toBe(read.hues.get("A"));
  });

  test("a sketch that follows a letter the cycle does not hold is a want of its own", () => {
    const lost = readCycle(
      { ...FOLLOWS_CYCLE, sketches: FOLLOWS_CYCLE.sketches!.filter((s) => s.letter !== "B") },
      { session: null, lookup: NO_CYCLE_ARCS },
    );
    // Entry 4 still names B, so B has a row, and the record says nothing of it.
    expect(lost.sketches.map((s) => [s.letter, s.standing])).toEqual([
      ["A", "own"],
      ["C", "proposed"],
      ["B", "own"],
    ]);
  });

  test("a confirmed want of its own follows nothing", () => {
    const [a, b, c] = FOLLOWS_CYCLE.sketches!;
    const { follows: _follows, proposal, ...own } = c!;
    const confirmed = readCycle(
      { ...FOLLOWS_CYCLE, sketches: [a!, b!, { ...own, confirmed: { reason: proposal!.reason, at: proposal!.at } }] },
      { session: null, lookup: NO_CYCLE_ARCS },
    );
    expect(confirmed.sketches[2]!.standing).toBe("own");
    expect(confirmed.chains.get("C")).toEqual(["C"]);
  });
});

describe("the marks a surface hands the map", () => {
  const marks = cycleMapMarks(read, NONE);

  test("say what each sketch follows, for the whole cycle", () => {
    expect(marks.sketches.map((s) => [s.letter, s.follows])).toEqual([
      ["A", undefined],
      ["B", "A"],
      ["C", "B"],
    ]);
  });

  test("a proposal waiting is a corner dot on its sketch's seal, on the map and the one-line map alike", () => {
    expect(marks.sketches.map((s) => s.dot)).toEqual([undefined, undefined, "proposed"]);
    expect(cycleDotOf(read, NONE, sketchKey("C"))).toBe("proposed");
    expect(cycleDotOf(read, NONE, sketchKey("B"))).toBeUndefined();
  });
});

describe("the map's links", () => {
  const marks = cycleMapMarks(read, NONE);
  const letters = marks.sketches.map((s) => s.letter);
  const follows = cycleMapFollows(marks.sketches);

  test("drawn whole, a link runs into each sketch that follows another", () => {
    const rows = cycleMapRows(marks.tiles, letters, follows, null);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.carried).toEqual([]);
    expect(linksOf(rows[0]!, follows).sort()).toEqual(["A>B", "B>C"]);
  });

  test("at the four columns the graph takes, it is one row: A, a link to B, a link to C, and C's wire to 5", () => {
    // Five entries, and four columns: entries that do not wait on each other share one.
    const rows = cycleMapRows(marks.tiles, letters, follows, 4);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.sources.map((s) => s.n)).toEqual([1, 2, 3, 4, 5]);
    expect(rows[0]!.carried).toEqual([]);
    expect(linksOf(rows[0]!, follows).sort()).toEqual(["A>B", "B>C"]);
    const sealed = sealCycleMap(rows[0]!.sources, rows[0]!.sketches, follows);
    const layout = layoutCycleMap(sealed.entries);
    expect(layout.cols).toBe(4);
    const c = [...sealed.letters].find(([, letter]) => letter === "C")![0];
    expect(layout.wires.filter((w) => w.from === c).map((w) => w.to)).toEqual([5]);
  });

  test("cut at three columns, each row that seals a following sketch still draws the link into it", () => {
    const rows = cycleMapRows(marks.tiles, letters, follows, 3);
    expect(rows.map((row) => row.sources.map((s) => s.n))).toEqual([[1, 2], [1, 2, 3, 4], [5]]);
    // B is first met on the second row and A stands on the first: A's seal
    // is drawn again there, so the link is the real one. C is first met on
    // the third, which holds neither B nor A: both are drawn again, so B's
    // carried seal has its own link in and does not read as a want of its own.
    expect(rows[1]!.sketches).toEqual(["A", "B"]);
    expect(rows[1]!.carried).toEqual(["A"]);
    expect(linksOf(rows[1]!, follows)).toEqual(["A>B"]);
    expect(rows[2]!.sketches).toEqual(["A", "B", "C"]);
    expect(rows[2]!.carried).toEqual(["A", "B"]);
    expect(linksOf(rows[2]!, follows).sort()).toEqual(["A>B", "B>C"]);
  });

  test("no row of a cut map seals a following sketch without the sketch it follows", () => {
    for (const cols of [1, 2, 3, 4, 5]) {
      for (const row of cycleMapRows(marks.tiles, letters, follows, cols)) {
        for (const letter of row.sketches) {
          const parent = follows.get(letter);
          if (parent !== undefined && !row.carried.includes(letter)) expect(row.sketches).toContain(parent);
        }
      }
    }
  });
});
