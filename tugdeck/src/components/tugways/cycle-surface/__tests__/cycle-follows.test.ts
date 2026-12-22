/**
 * cycle-follows — how a cycle's sketches relate, from the one read to the
 * map's links.
 *
 * Covered: each sketch's standing; the marks a surface hands the map, with
 * the proposal's corner dot; and a link into every sketch that follows
 * another, on the map drawn whole and on the map folded into bands; and the
 * whole graph in one band at the width it takes.
 */

import { describe, expect, test } from "bun:test";

import {
  cycleMapBands,
  cycleMapFollows,
  cycleMapWidthOf,
  layoutCycleMap,
  sealCycleMap,
  sketchKey,
  isCycleMapPort,
  type CycleMapBand,
  type CycleMapRoom,
} from "@/components/tugways/cycle-surface/cycle-map-layout";
import { NO_CYCLE_ARCS, readCycle } from "@/components/tugways/cycle-surface/cycle-read";
import { cycleDotOf, cycleMapMarks } from "@/components/tugways/cycle-surface/cycle-surface-view";

import { FOLLOWS_CYCLE } from "./follows-fixture";

const read = readCycle(FOLLOWS_CYCLE, { session: null, lookup: NO_CYCLE_ARCS, whenOf: (iso) => iso });
const NONE: ReadonlySet<string> = new Set();

/** The room `cols` columns of compact marks take. */
const held = (cols: number): CycleMapRoom => ({ width: cycleMapWidthOf(cols, [], "compact"), opens: false });

/** The lineage links a band of the map draws, as `followed>follower`. */
function linksOf(band: CycleMapBand, follows: ReadonlyMap<string, string>): string[] {
  const sealed = sealCycleMap(band.sources, band.sketches, follows, band.carried);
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
  const marks = cycleMapMarks(read);

  test("say what each sketch follows, for the whole cycle", () => {
    expect(marks.sketches.map((s) => [s.letter, s.follows])).toEqual([
      ["A", undefined],
      ["B", "A"],
      ["C", "B"],
    ]);
  });

  test("a proposal waiting is its sketch's row's dot, and no seal on the map wears one", () => {
    expect(marks.sketches.every((s) => !("dot" in s))).toBe(true);
    expect(cycleDotOf(read, NONE, sketchKey("C"))).toBe("proposed");
    expect(cycleDotOf(read, NONE, sketchKey("B"))).toBeUndefined();
  });
});

describe("the map's links", () => {
  const marks = cycleMapMarks(read);
  const letters = marks.sketches.map((s) => s.letter);
  const follows = cycleMapFollows(marks.sketches);

  test("drawn whole, a link runs into each sketch that follows another", () => {
    const bands = cycleMapBands(marks.tiles, letters, follows, null);
    expect(bands).toHaveLength(1);
    expect(bands[0]!.carried).toEqual([]);
    expect(linksOf(bands[0]!, follows).sort()).toEqual(["A>B", "B>C"]);
  });

  test("at the four columns the graph takes, it is one band: A, a link to B, a link to C, and C's wire to 5", () => {
    // Five entries, and four columns: entries that do not wait on each other share one.
    const bands = cycleMapBands(marks.tiles, letters, follows, held(4));
    expect(bands).toHaveLength(1);
    expect(bands[0]!.sources.map((s) => s.n)).toEqual([1, 2, 3, 4, 5]);
    expect(bands[0]!.carried).toEqual([]);
    expect(linksOf(bands[0]!, follows).sort()).toEqual(["A>B", "B>C"]);
    const sealed = sealCycleMap(bands[0]!.sources, bands[0]!.sketches, follows);
    const layout = layoutCycleMap(sealed.entries);
    expect(layout.cols).toBe(4);
    const c = [...sealed.letters].find(([, letter]) => letter === "C")![0];
    expect(layout.wires.filter((w) => w.from === c).map((w) => w.to)).toEqual([5]);
  });

  test("folded at two columns, each band that seals a following sketch still draws the link into it", () => {
    const bands = cycleMapBands(marks.tiles, letters, follows, held(2));
    const tiles = bands.map((band) => band.sources.filter((s) => !isCycleMapPort(s.n)).map((s) => s.n));
    expect(tiles).toEqual([[1], [2, 4], [3, 5]]);
    expect(bands.map((band) => band.ports)).toEqual([[], [1], [2]]);
    // B is first met on the second band and A stands on the first: a
    // reference to A stands there, so the link is the real one. C is first met
    // on the third, which holds neither B nor A: it refers to B, which it
    // follows, and stops there, since B's own link is on the band above.
    expect(bands[1]!.sketches).toEqual(["A", "B"]);
    expect(bands[1]!.carried).toEqual(["A"]);
    expect(linksOf(bands[1]!, follows)).toEqual(["A>B"]);
    expect(bands[2]!.sketches).toEqual(["B", "C"]);
    expect(bands[2]!.carried).toEqual(["B"]);
    expect(linksOf(bands[2]!, follows)).toEqual(["B>C"]);
    // Each seal a later band refers to wears an exit mark on its own.
    expect(bands.map((band) => band.sketchExits)).toEqual([["A"], ["B"], []]);
  });

  test("no band of a folded map seals a following sketch without the sketch it follows", () => {
    for (const cols of [1, 2, 3, 4, 5]) {
      for (const band of cycleMapBands(marks.tiles, letters, follows, held(cols))) {
        for (const letter of band.sketches) {
          const parent = follows.get(letter);
          if (parent !== undefined && !band.carried.includes(letter)) expect(band.sketches).toContain(parent);
        }
      }
    }
  });
});
