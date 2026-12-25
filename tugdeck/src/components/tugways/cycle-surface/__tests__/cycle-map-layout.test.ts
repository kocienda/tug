/**
 * cycle-map-layout.test.ts — where a cycle's entries and sketches sit on its
 * map, and how big the map is drawn.
 *
 * The layout was reviewed rendered on an eight-entry cycle, so that cycle is
 * pinned first, exactly as it was measured when the layout left the mockup it
 * was drawn in. The rest pin the guarantees every host relies on: implied
 * waits are not drawn, a wire never runs through a tile it does not join, a
 * sketch's seal stands beside the entries it heads, bad input never hangs,
 * the two sizes come out at their measures, a graph too deep for its host
 * folds into bands of one layout with one tile per entry and a port for each
 * wait across a fold, seated beside what reads it, each entry with a wire
 * still waited on has a tint of its own, a sketch that follows another is
 * linked to it, and the selection rule is the one both hosts apply.
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { initSync, map_wires } from "../../../../../crates/tuggraphics-wasm/pkg/tuggraphics_wasm.js";
import type { MapWiresOutcome } from "@/lib/lazy/load-tuggraphics";

import {
  CYCLE_DISC,
  CYCLE_MAP_EXIT_REACH,
  CYCLE_MAP_PORT,
  CYCLE_MAP_MEASURES,
  CYCLE_MAP_OPEN_LEAST,
  CYCLE_MAP_WIRE_GAP,
  cycleMapBands,
  cycleMapAlong,
  cycleMapBetween,
  cycleMapKept,
  cycleMapFans,
  cycleMapExitPast,
  cycleMapGeometry,
  cycleMapCols,
  cycleMapGapLanes,
  cycleMapPortEntry,
  cycleMapRoom,
  cycleMapShelfGeometry,
  cycleMapShelfBetween,
  cycleMapShelfPitch,
  cycleMapShelves,
  cycleMapTints,
  cycleMapWidthOf,
  cycleMapWireScale,
  cycleMapWireSource,
  drawCycleMapWires,
  entryKey,
  headsOf,
  isCycleMapPort,
  fitCycleMap,
  layoutCycleMap,
  measuresOf,
  placeCycleWork,
  reducedWaits,
  sealCycleMap,
  sketchKey,
  spreadCycleMap,
  spreadCycleMapShelf,
  type CycleMapBand,
  type CycleMapBox,
  type CycleMapEntry,
  type CycleMapGeometry,
  type CycleMapLayout,
  type CycleMapRoom,
  type CycleMapSeat,
  type CycleMapSize,
  type CycleMapSource,
  type CycleMapSpread,
} from "@/components/tugways/cycle-surface/cycle-map-layout";

/** The room `cols` columns of a size's marks take. */
const held = (cols: number, size: CycleMapSize = "compact"): CycleMapRoom => ({
  width: cycleMapWidthOf(cols, [], size),
  opens: false,
});

/** How wide a shelf `across` marks wide is drawn at a size, its pads included. */
const shelfWide = (across: number, size: CycleMapSize): number => {
  const d = CYCLE_MAP_MEASURES[size];
  return d.pad * 2 + (across - 1) * cycleMapShelfPitch(size).colW + d.tileW;
};

/** The cycle the map was reviewed on: seven entries from sketch A, and one from sketch B. */
const EIGHT: readonly CycleMapSource[] = [
  { n: 1, waits: [], from: ["A"] },
  { n: 2, waits: [], from: ["A"] },
  { n: 3, waits: [], from: ["A"] },
  { n: 4, waits: [1], from: ["A"] },
  { n: 5, waits: [4], from: ["A"] },
  { n: 6, waits: [2, 5], from: ["A"] },
  { n: 7, waits: [3, 4], from: ["A"] },
  { n: 8, waits: [4, 5, 7], from: ["B"] },
];

function seatOf(layout: CycleMapLayout, n: number): CycleMapSeat {
  const node = layout.nodes.find((x) => x.n === n);
  if (node === undefined) throw new Error(`no node ${n}`);
  return { col: node.col, row: node.row };
}

function column(layout: CycleMapLayout, col: number): number[] {
  return layout.nodes
    .filter((x) => x.col === col)
    .map((x) => x.n)
    .sort((a, b) => a - b);
}

function waitsOf(layout: CycleMapLayout, to: number): number[] {
  return layout.wires
    .filter((w) => w.to === to)
    .map((w) => w.from)
    .sort((a, b) => a - b);
}

/** Every seat on the map: a node's, and each one a wire holds between its ends. */
function allSeats(layout: CycleMapLayout): CycleMapSeat[] {
  return [
    ...layout.nodes.map((x) => ({ col: x.col, row: x.row })),
    ...layout.wires.flatMap((w) => w.seats.slice(1, -1)),
  ];
}

/** Crossings between unit links that leave the same column, with each seat's row read from `rowOf`. */
function crossingsOf(layout: CycleMapLayout, rowOf: (seat: CycleMapSeat) => number): number {
  const links = layout.wires.flatMap((w) => w.seats.slice(0, -1).map((s, i) => [s, w.seats[i + 1]!] as const));
  let count = 0;
  for (let i = 0; i < links.length; i += 1) {
    for (let j = i + 1; j < links.length; j += 1) {
      const [a, b] = links[i]!;
      const [c, d] = links[j]!;
      if (a.col !== c.col) continue;
      if ((rowOf(a) - rowOf(c)) * (rowOf(b) - rowOf(d)) < 0) count += 1;
    }
  }
  return count;
}

/**
 * The rows the layout started from, before any sweep: within each column,
 * the entries in the order given, then each wire's held seats in the order
 * the wires were routed. Sweeps reorder rows and never move a column, so the
 * starting order can be read back from the result.
 */
function startingRows(layout: CycleMapLayout, entries: readonly CycleMapEntry[]): (seat: CycleMapSeat) => number {
  const columns: CycleMapSeat[][] = Array.from({ length: layout.cols }, () => []);
  for (const entry of entries) {
    const seat = seatOf(layout, entry.n);
    columns[seat.col]!.push(seat);
  }
  for (const wire of layout.wires) for (const seat of wire.seats.slice(1, -1)) columns[seat.col]!.push(seat);
  const start = new Map<string, number>();
  columns.forEach((seats) => seats.forEach((seat, row) => start.set(`${seat.col}:${seat.row}`, row)));
  return (seat) => start.get(`${seat.col}:${seat.row}`)!;
}

describe("cycle-map-layout — the eight-entry cycle", () => {
  const sealed = sealCycleMap(EIGHT);
  const layout = layoutCycleMap(sealed.entries);
  const sealA = [...sealed.letters].find(([, l]) => l === "A")![0];
  const sealB = [...sealed.letters].find(([, l]) => l === "B")![0];

  it("has five columns and four rows", () => {
    expect(layout.cols).toBe(5);
    expect(layout.rows).toBe(4);
  });

  it("seats every entry and seal in the column it was measured in", () => {
    expect(seatOf(layout, sealA).col).toBe(0);
    expect(column(layout, 0)).toEqual([sealA]);
    expect(column(layout, 1)).toEqual([1, 2, 3]);
    expect(column(layout, 2)).toEqual([4]);
    expect(column(layout, 3)).toEqual([sealB, 5, 7].sort((a, b) => a - b));
    expect(column(layout, 4)).toEqual([6, 8]);
  });

  it("drops 8's wait on 4, which 5 and 7 already imply", () => {
    expect(waitsOf(layout, 8)).toEqual([sealB, 5, 7].sort((a, b) => a - b));
  });

  it("holds seats for the wires that pass a column", () => {
    const held = (from: number, to: number): number[] =>
      layout.wires
        .find((w) => w.from === from && w.to === to)!
        .seats.slice(1, -1)
        .map((s) => s.col);
    expect(held(2, 6)).toEqual([2, 3]);
    expect(held(3, 7)).toEqual([2]);
  });

  it("draws twelve wires", () => {
    expect(layout.wires).toHaveLength(12);
  });
});

describe("cycle-map-layout — reducedWaits", () => {
  it("drops a wait another wait implies, and only that wait", () => {
    const entries: CycleMapEntry[] = [
      { n: 1, waits: [] },
      { n: 2, waits: [1] },
      { n: 3, waits: [] },
      { n: 4, waits: [1, 2, 3] },
    ];
    const waits = reducedWaits(entries);
    expect(waits.get(4)).toEqual([2, 3]);
    expect(waits.get(2)).toEqual([1]);
    expect(waits.get(1)).toEqual([]);
  });

  it("drops a wait implied several steps deep", () => {
    const entries: CycleMapEntry[] = [
      { n: 1, waits: [] },
      { n: 2, waits: [1] },
      { n: 3, waits: [2] },
      { n: 4, waits: [1, 3] },
    ];
    expect(reducedWaits(entries).get(4)).toEqual([3]);
  });

  it("ignores a wait on a number not in the cycle", () => {
    expect(reducedWaits([{ n: 1, waits: [99] }]).get(1)).toEqual([]);
  });
});

/** `count` sources numbered from `first`, each heading sketch `from` and waiting on nothing. */
function heads(first: number, count: number, from: string): CycleMapSource[] {
  return Array.from({ length: count }, (_, i) => ({ n: first + i, waits: [], from: [from] }));
}

/** The numbers `first` to `last`, inclusive. */
function span(first: number, last: number): number[] {
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

describe("cycle-map-layout — fans", () => {
  it("groups sixteen heads of one sketch into one fan", () => {
    expect(cycleMapFans(sealCycleMap(heads(1, 16, "A")).entries)).toEqual([span(1, 16)]);
  });

  it("finds a fan of four: the threshold is the layout's, not the fan's", () => {
    expect(cycleMapFans(sealCycleMap(heads(1, 4, "A")).entries)).toEqual([span(1, 4)]);
  });

  it("splits an entry that shares the fan's waits but not its dependents", () => {
    const sources = [...heads(1, 6, "A"), { n: 7, waits: [1], from: ["A"] }];
    expect(cycleMapFans(sealCycleMap(sources).entries)).toEqual([span(2, 6)]);
  });

  it("keys on drawn waits, so an implied wait does not split a fan", () => {
    const entries: CycleMapEntry[] = [
      { n: 0, waits: [] },
      { n: 1, waits: [0] },
      { n: 2, waits: [1] },
      { n: 3, waits: [1] },
      { n: 4, waits: [0, 1] },
      { n: 5, waits: [1] },
      { n: 6, waits: [1] },
      { n: 7, waits: [1] },
    ];
    expect(cycleMapFans(entries)).toEqual([span(2, 7)]);
  });

  it("finds no fan in the eight-entry cycle, and never puts a seal in one", () => {
    expect(cycleMapFans(sealCycleMap(EIGHT).entries)).toEqual([]);
    const fans = cycleMapFans(sealCycleMap([...heads(1, 6, "A"), ...heads(7, 6, "B")], ["A", "B"]).entries);
    expect(fans).toEqual([span(1, 6), span(7, 12)]);
    for (const fan of fans) for (const n of fan) expect(n).toBeGreaterThanOrEqual(0);
  });
});

/** Every seat on the map with its place across a block: nodes and held wire seats. */
function slottedSeats(layout: CycleMapLayout): string[] {
  return [
    ...layout.nodes.map((x) => `${x.col}:${x.row}:${x.slot ?? 0}`),
    ...layout.wires.flatMap((w) => w.seats.slice(1, -1).map((s) => `${s.col}:${s.row}:0`)),
  ];
}

describe("cycle-map-layout — blocks", () => {
  const sixteen = sealCycleMap(heads(1, 16, "A")).entries;
  const sixAndSeven = sealCycleMap([...heads(1, 6, "A"), { n: 7, waits: span(1, 6), from: ["A"] }]).entries;
  const nineAndSix = sealCycleMap([...heads(1, 9, "A"), ...heads(10, 6, "B")], ["A", "B"]).entries;

  it("seats sixteen heads of one sketch as one block three across, at four columns", () => {
    const layout = layoutCycleMap(sixteen, { room: held(4) });
    expect(layout.spans).toEqual([1, 3]);
    expect(layout.cols).toBe(4);
    expect(layout.rows).toBe(6);
    expect(layout.blocks).toEqual([{ members: span(1, 16), col: 1, row: 0, across: 3, down: 6 }]);
    expect(layout.nodes.find((x) => x.n === 7)).toEqual({ n: 7, col: 1, row: 2, slot: 0 });
    expect(layout.wires).toEqual([
      { from: -1, to: 1, toBlock: 0, seats: [{ col: 0, row: 0 }, { col: 1, row: 0 }], lanes: [0] },
    ]);
  });

  it("forms no block without the host's columns", () => {
    const layout = layoutCycleMap(sixteen);
    expect(layout.blocks).toEqual([]);
    expect(layout.spans).toEqual([1, 1]);
    expect(layout.wires).toHaveLength(16);
    expect(layout.rows).toBe(16);
  });

  it("forms no block from a fan of four or fewer, however wide the host", () => {
    const eight = sealCycleMap(EIGHT).entries;
    expect(layoutCycleMap(eight, { room: held(10) })).toEqual(layoutCycleMap(eight));
    const four = sealCycleMap(heads(1, 4, "A")).entries;
    expect(layoutCycleMap(four, { room: held(10) }).blocks).toEqual([]);
    // With no room for a second branch beside the first, the four stand as they do without a host.
    expect(layoutCycleMap(four, { room: held(2) })).toEqual(layoutCycleMap(four));
  });

  it("is one across and one wire when the host has no columns to spare", () => {
    const layout = layoutCycleMap(sixteen, { room: held(2) });
    expect(layout.blocks[0]).toMatchObject({ across: 1, down: 16 });
    expect(layout.spans).toEqual([1, 1]);
    expect(layout.wires).toHaveLength(1);
  });

  it("is never wider than its members", () => {
    const layout = layoutCycleMap(sealCycleMap(heads(1, 6, "A")).entries, { room: held(20) });
    expect(layout.blocks[0]).toMatchObject({ across: 6, down: 1 });
    expect(layout.cols).toBe(7);
  });

  it("draws one wire out of a block to each thing that waits on it", () => {
    const layout = layoutCycleMap(sixAndSeven, { room: held(8) });
    expect(layout.wires.map((w) => [w.from, w.to, w.fromBlock, w.toBlock])).toEqual([
      [-1, 1, undefined, 0],
      [1, 7, 0, undefined],
    ]);
    expect(seatOf(layout, 7).col).toBe(2);
    expect(layout.spans).toEqual([1, 6, 1]);
  });

  it("shares the spare columns among blocks by need", () => {
    const layout = layoutCycleMap(nineAndSix, { room: held(4) });
    expect(layout.spans).toEqual([1, 3]);
    expect(layout.blocks.map((b) => [b.members.length, b.across, b.down])).toEqual([
      [9, 3, 3],
      [6, 3, 2],
    ]);
  });

  it("gives every seat its own place, and runs every wire one depth column at a time", () => {
    const layouts = [
      layoutCycleMap(sixteen, { room: held(4) }),
      layoutCycleMap(sixteen, { room: held(2) }),
      layoutCycleMap(sealCycleMap(heads(1, 6, "A")).entries, { room: held(20) }),
      layoutCycleMap(sixAndSeven, { room: held(8) }),
      layoutCycleMap(nineAndSix, { room: held(4) }),
    ];
    for (const layout of layouts) {
      const seats = slottedSeats(layout);
      expect(new Set(seats).size).toBe(seats.length);
      for (const wire of layout.wires) {
        wire.seats.forEach((s, i) => {
          if (i > 0) expect(s.col).toBe(wire.seats[i - 1]!.col + 1);
        });
      }
    }
  });

  it("forms no block from a fan a loop splits across depths", () => {
    const entries: CycleMapEntry[] = [
      { n: 1, waits: [6] },
      { n: 2, waits: [6] },
      { n: 3, waits: [6] },
      { n: 4, waits: [6] },
      { n: 5, waits: [6] },
      { n: 6, waits: [1, 2, 3, 4, 5] },
    ];
    expect(cycleMapFans(entries)).toEqual([span(1, 5)]);
    const layout = layoutCycleMap(entries, { room: held(6) });
    expect(layout.blocks).toEqual([]);
    expect(layout.nodes).toHaveLength(6);
    expect(() => cycleMapGeometry(layout, "compact")).not.toThrow();
  });
});

describe("cycle-map-layout — seats and wires", () => {
  const fixtures: Record<string, readonly CycleMapEntry[]> = {
    eight: sealCycleMap(EIGHT).entries,
    crossed: [
      { n: 1, waits: [] },
      { n: 2, waits: [] },
      { n: 3, waits: [2] },
      { n: 4, waits: [1] },
    ],
    long: [
      { n: 1, waits: [] },
      { n: 2, waits: [1] },
      { n: 3, waits: [2] },
      { n: 4, waits: [3] },
      { n: 5, waits: [] },
      { n: 6, waits: [5, 4] },
      { n: 7, waits: [1] },
      { n: 8, waits: [7, 5] },
    ],
  };

  for (const [name, entries] of Object.entries(fixtures)) {
    const layout = layoutCycleMap(entries);

    it(`${name}: every node has exactly one seat, and no two seats are shared`, () => {
      expect(layout.nodes.map((x) => x.n).sort((a, b) => a - b)).toEqual(entries.map((e) => e.n).sort((a, b) => a - b));
      const seats = allSeats(layout).map((s) => `${s.col}:${s.row}`);
      expect(new Set(seats).size).toBe(seats.length);
      for (const seat of allSeats(layout)) {
        expect(seat.col).toBeGreaterThanOrEqual(0);
        expect(seat.col).toBeLessThan(layout.cols);
        expect(seat.row).toBeGreaterThanOrEqual(0);
        expect(seat.row).toBeLessThan(layout.rows);
      }
    });

    it(`${name}: a wire's seats run one column at a time from its start to its end`, () => {
      for (const wire of layout.wires) {
        expect(wire.seats[0]).toEqual(seatOf(layout, wire.from));
        expect(wire.seats[wire.seats.length - 1]).toEqual(seatOf(layout, wire.to));
        wire.seats.forEach((seat, i) => expect(seat.col).toBe(wire.seats[0]!.col + i));
      }
    });

    it(`${name}: the ordering never crosses more than the order it started from`, () => {
      const final = crossingsOf(layout, (seat) => seat.row);
      expect(final).toBeLessThanOrEqual(crossingsOf(layout, startingRows(layout, entries)));
    });
  }

  it("uncrosses two wires the input order crossed", () => {
    const layout = layoutCycleMap(fixtures.crossed!);
    expect(crossingsOf(layout, startingRows(layout, fixtures.crossed!))).toBe(1);
    expect(crossingsOf(layout, (seat) => seat.row)).toBe(0);
  });
});

describe("cycle-map-layout — late nodes", () => {
  it("seats a late node in the column just before the first that waits on it", () => {
    const layout = layoutCycleMap([
      { n: -1, waits: [], late: true },
      { n: 1, waits: [] },
      { n: 2, waits: [1] },
      { n: 3, waits: [2, -1] },
      { n: 4, waits: [3, -1] },
    ]);
    expect(seatOf(layout, 3).col).toBe(2);
    expect(seatOf(layout, -1).col).toBe(1);
  });

  it("leaves a late node nothing waits on in the first column", () => {
    const layout = layoutCycleMap([
      { n: 1, waits: [] },
      { n: 2, waits: [1] },
      { n: -1, waits: [], late: true },
    ]);
    expect(seatOf(layout, -1).col).toBe(0);
  });
});

describe("cycle-map-layout — bad input", () => {
  it("lays out the empty cycle with no columns and no rows", () => {
    const layout = layoutCycleMap([]);
    expect(layout).toEqual({ nodes: [], wires: [], blocks: [], spans: [], cols: 0, rows: 0, gaps: [], thin: [] });
  });

  it("ignores a wait on an unknown number", () => {
    const layout = layoutCycleMap([
      { n: 1, waits: [99] },
      { n: 2, waits: [1] },
    ]);
    expect(seatOf(layout, 1).col).toBe(0);
    expect(seatOf(layout, 2).col).toBe(1);
    expect(layout.wires.map((w) => [w.from, w.to])).toEqual([[1, 2]]);
  });

  it("terminates on a loop, a wait on itself, and a three-entry ring", () => {
    const loops: CycleMapEntry[][] = [
      [
        { n: 1, waits: [2] },
        { n: 2, waits: [1] },
      ],
      [{ n: 1, waits: [1] }],
      [
        { n: 1, waits: [3] },
        { n: 2, waits: [1] },
        { n: 3, waits: [2] },
      ],
    ];
    for (const entries of loops) {
      const layout = layoutCycleMap(entries);
      expect(layout.nodes).toHaveLength(entries.length);
      expect(() => cycleMapGeometry(layout, "full")).not.toThrow();
    }
  });
});

describe("cycle-map-layout — sketches as seals", () => {
  it("heads the entries that wait on nothing else from their sketch", () => {
    expect(headsOf("A", EIGHT)).toEqual([1, 2, 3]);
    expect(headsOf("B", EIGHT)).toEqual([8]);
    expect(headsOf("C", EIGHT)).toEqual([]);
  });

  it("puts seals first, in the order sketches are named, then letters the entries add", () => {
    const sealed = sealCycleMap([{ n: 1, waits: [], from: ["B"] }], ["C"]);
    expect([...sealed.letters.values()]).toEqual(["C", "B"]);
    expect(sealed.entries.slice(0, 2).every((e) => e.n < 0 && e.late === true && e.waits.length === 0)).toBe(true);
  });

  it("wires each head to its sketch's seal, and no other entry", () => {
    const sealed = sealCycleMap(EIGHT);
    const sealA = [...sealed.letters].find(([, l]) => l === "A")![0];
    const layout = layoutCycleMap(sealed.entries);
    expect(
      layout.wires
        .filter((w) => w.from === sealA)
        .map((w) => w.to)
        .sort((a, b) => a - b),
    ).toEqual([1, 2, 3]);
  });

  it("wires an entry that heads two sketches from both seals", () => {
    const sealed = sealCycleMap([
      { n: 1, waits: [], from: ["A"] },
      { n: 2, waits: [1], from: ["A", "B"] },
    ]);
    const seal = (letter: string): number => [...sealed.letters].find(([, l]) => l === letter)![0];
    // 2 waits on 1, which is also from A, so 2 heads B alone; 1 heads A.
    const two = sealed.entries.find((e) => e.n === 2)!;
    expect([...two.waits].sort((a, b) => a - b)).toEqual([seal("B"), 1].sort((a, b) => a - b));

    const both = sealCycleMap([{ n: 1, waits: [], from: ["A", "B"] }]);
    const one = both.entries.find((e) => e.n === 1)!;
    expect([...one.waits].sort((a, b) => a - b)).toEqual([...both.letters.keys()].sort((a, b) => a - b));
    expect(layoutCycleMap(both.entries).wires.filter((w) => w.to === 1)).toHaveLength(2);
  });

  it("gives a sketch no entry heads a seal with no wires, in the first column", () => {
    const sealed = sealCycleMap([{ n: 1, waits: [], from: ["A"] }], ["A", "Z"]);
    const sealZ = [...sealed.letters].find(([, l]) => l === "Z")![0];
    const layout = layoutCycleMap(sealed.entries);
    expect(seatOf(layout, sealZ).col).toBe(0);
    expect(layout.wires.some((w) => w.from === sealZ || w.to === sealZ)).toBe(false);
  });
});

describe("cycle-map-layout — geometry", () => {
  const layout = layoutCycleMap(sealCycleMap(EIGHT).entries);

  // Five columns of the 28 px circle, in a 66 px column at the full size
  // and a 56 px one at the compact size, whose gap holds the lanes it
  // carries without widening.
  it("draws the eight-entry cycle at 312 × 180 full and 264 × 154 compact", () => {
    const full = cycleMapGeometry(layout, "full");
    const compact = cycleMapGeometry(layout, "compact");
    expect([full.width, full.height]).toEqual([312, 180]);
    expect([compact.width, compact.height]).toEqual([264, 154]);
  });

  // Every round mark is one circle: a tile, one digit or two, and a seal are
  // `CYCLE_DISC` across at both sizes, and the CSS draws the header's emblem
  // disc, the shade's lane disc and the card's number column at that width.
  it("draws every tile and seal as one 28 px circle, at either size, whatever the number", () => {
    expect(CYCLE_DISC).toBe(28);
    for (const size of ["full", "compact"] as const) {
      const d = CYCLE_MAP_MEASURES[size];
      expect([d.tileW, d.tileH, d.seal]).toEqual([CYCLE_DISC, CYCLE_DISC, CYCLE_DISC]);
    }
    expect(CYCLE_MAP_MEASURES.compact.colW).toBe(CYCLE_DISC + 28);
    expect(CYCLE_MAP_MEASURES.full.colW).toBe(CYCLE_DISC + 38);
    const dir = dirname(fileURLToPath(import.meta.url));
    const rail = readFileSync(join(dir, "..", "cycle-rail.css"), "utf8");
    expect(rail).toContain(`.cycle-rail-emblem {\n  display: inline-flex;\n  flex: none;\n  align-items: center;\n  justify-content: center;\n  box-sizing: border-box;\n  inline-size: ${CYCLE_DISC}px;\n  block-size: ${CYCLE_DISC}px;`);
    const surface = readFileSync(join(dir, "..", "cycle-surface.css"), "utf8");
    expect(surface.match(/--tugx-cycle-surface-number: (\d+)px;/g)).toEqual([
      `--tugx-cycle-surface-number: ${CYCLE_DISC}px;`,
      `--tugx-cycle-surface-number: ${CYCLE_DISC}px;`,
    ]);
    const callsign = readFileSync(join(dir, "..", "..", "tug-callsign.css"), "utf8");
    expect(callsign).toContain(`.tug-callsign[data-form="compact"][data-size="${CYCLE_DISC}"] {\n  --tug-callsign-h: ${CYCLE_DISC}px;`);
  });

  for (const size of ["full", "compact"] as const) {
    it(`${size}: every box sits inside the map, at its size's measures`, () => {
      const d = CYCLE_MAP_MEASURES[size];
      const g = cycleMapGeometry(layout, size);
      expect(g.boxes).toHaveLength(layout.nodes.length);
      for (const box of g.boxes) {
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.top).toBeGreaterThanOrEqual(0);
        expect(box.left + box.width).toBeLessThanOrEqual(g.width);
        expect(box.top + box.height).toBeLessThanOrEqual(g.height);
        expect(box.height).toBe(box.seal ? d.seal : d.tileH);
        expect(box.width).toBe(box.seal ? d.seal : d.tileW);
        expect(box.seal).toBe(box.n < 0);
      }
    });

    // One left edge: a seal stands at its seat's near side, where its column's
    // tiles start, a circle `seal` across centred on its row's middle.
    it(`${size}: a seal is a circle centred on its row, starting where its column's tiles start`, () => {
      const d = CYCLE_MAP_MEASURES[size];
      const g = cycleMapGeometry(layout, size);
      for (const box of g.boxes.filter((b) => b.seal)) {
        const seat = seatOf(layout, box.n);
        expect(box.left).toBe(d.pad + seat.col * d.colW);
        expect(box.width).toBe(d.seal);
        expect(box.top + box.height / 2).toBe(d.pad + seat.row * d.rowH + d.tileH / 2);
      }
      // A wire out of a seal leaves the seal's own right edge.
      for (const stroke of g.strokes.filter((s) => s.from < 0)) {
        const seal = g.boxes.find((b) => b.n === stroke.from)!;
        expect(stroke.points[0]![0]).toBe(seal.left + seal.width);
      }
    });

    it(`${size}: draws one stroke for each wire`, () => {
      const g = cycleMapGeometry(layout, size);
      expect(g.strokes.map((s) => [s.from, s.to])).toEqual(layout.wires.map((w) => [w.from, w.to]));
      for (const stroke of g.strokes) {
        // Every route ends on a run that points right, for the pen's head to lie along.
        const [a, b] = stroke.points.slice(-2);
        expect(a![1]).toBe(b![1]);
        expect(b![0]).toBeGreaterThan(a![0]);
      }
    });
  }

  it("draws the empty cycle at no size", () => {
    expect(cycleMapGeometry(layoutCycleMap([]), "full")).toEqual({ width: 0, height: 0, boxes: [], blocks: [], strokes: [] });
  });
});

// The titled map is the same layout at a card's measures, so what is pinned is
// what those measures have to give: marks of one size on one pitch, a sketch's
// card a tile's size, and wires that leave and reach the cards' edges.
describe("cycle-map-layout — titled marks", () => {
  const layout = layoutCycleMap(sealCycleMap(EIGHT).entries);
  const g = cycleMapGeometry(layout, "titled");
  const boxOf = (n: number) => g.boxes.find((b) => b.n === n)!;

  it("seats every mark where the disc map does, each a 196 × 44 card on a 236 × 58 pitch", () => {
    expect(g.boxes).toHaveLength(layout.nodes.length);
    for (const box of g.boxes) {
      const seat = seatOf(layout, box.n);
      expect([box.left, box.top, box.width, box.height]).toEqual([12 + seat.col * 236, 12 + seat.row * 58, 196, 44]);
    }
    expect([g.width, g.height]).toEqual([24 + layout.cols * 236 - 40, 24 + layout.rows * 58 - 14]);
  });

  it("runs each wire from its mark's right edge to just short of the next one's left", () => {
    expect(g.strokes).toHaveLength(layout.wires.length);
    for (const stroke of g.strokes) {
      const from = boxOf(stroke.from);
      const to = boxOf(stroke.to);
      expect(stroke.points[0]).toEqual([from.left + from.width, from.top + from.height / 2]);
      expect(stroke.points[stroke.points.length - 1]).toEqual([to.left - CYCLE_MAP_WIRE_GAP, to.top + to.height / 2]);
    }
  });

  it("turns a wire only between columns, never over a mark it does not join", () => {
    for (const stroke of g.strokes) {
      for (const [i, [x, y]] of stroke.points.slice(0, -1).entries()) {
        const [x2, y2] = stroke.points[i + 1]!;
        for (const box of g.boxes) {
          if (box.n === stroke.from || box.n === stroke.to) continue;
          const over =
            Math.max(x, x2) > box.left && Math.min(x, x2) < box.left + box.width &&
            Math.max(y, y2) > box.top && Math.min(y, y2) < box.top + box.height;
          expect(over).toBe(false);
        }
      }
    }
  });
});

describe("cycle-map-layout — geometry of blocks", () => {
  const sixteen = sealCycleMap(heads(1, 16, "A")).entries;
  const sixAndSeven = sealCycleMap([...heads(1, 6, "A"), { n: 7, waits: span(1, 6), from: ["A"] }]).entries;
  const nineAndSix = sealCycleMap([...heads(1, 9, "A"), ...heads(10, 6, "B")], ["A", "B"]).entries;
  const blocked: Array<readonly [readonly CycleMapEntry[], number]> = [
    [sixteen, 4],
    [sixteen, 2],
    [sealCycleMap(heads(1, 6, "A")).entries, 20],
    [sixAndSeven, 8],
    [nineAndSix, 4],
  ];
  const boxOf = (geometry: ReturnType<typeof cycleMapGeometry>, n: number) => geometry.boxes.find((b) => b.n === n)!;
  /** The frame's middle height, where a wire meets it. */
  const midOf = (frame: { top: number; height: number }): number => frame.top + frame.height / 2;

  it("draws sixteen heads at four columns 208 × 230 compact, on one frame", () => {
    const geometry = cycleMapGeometry(layoutCycleMap(sixteen, { room: held(4) }), "compact");
    expect([geometry.width, geometry.height]).toEqual([208, 230]);
    expect(geometry.blocks).toEqual([{ members: span(1, 16), left: 59, top: 3, width: 146, height: 224 }]);
    expect(boxOf(geometry, 2).left).toBe(6 + 56 + 56);
    expect(boxOf(geometry, 4).top).toBe(6 + 38);
  });

  // One left edge: a first-column block's tiles start where a seal would, and its frame hangs into the pad.
  it("stands a first-column block's tiles on the map's left edge, its frame hung into the pad, at both sizes", () => {
    for (const size of ["full", "compact"] as const) {
      const d = CYCLE_MAP_MEASURES[size];
      const layout = layoutCycleMap(heads(1, 16, "A"), { room: held(4) });
      expect(layout.blocks[0]!.col).toBe(0);
      const geometry = cycleMapGeometry(layout, size);
      expect(boxOf(geometry, 1).left).toBe(d.pad);
      expect(geometry.blocks[0]!.left).toBe(d.pad - d.blockPad);
      expect(geometry.blocks[0]!.left).toBeGreaterThanOrEqual(0);
      expect(geometry.width).toBe(cycleMapWidthOf(layout.cols, layout.gaps, size));
    }
  });

  it("is less than half as tall as the column it replaces", () => {
    const column = cycleMapGeometry(layoutCycleMap(sixteen), "compact");
    const block = cycleMapGeometry(layoutCycleMap(sixteen, { room: held(4) }), "compact");
    expect(column.height).toBe(610);
    expect(block.height).toBeLessThan(column.height / 2);
  });

  it("keeps every box and frame inside the map, at both sizes", () => {
    for (const size of ["full", "compact"] as const) {
      for (const [entries, cols] of blocked) {
        const geometry = cycleMapGeometry(layoutCycleMap(entries, { room: held(cols) }), size);
        for (const mark of [...geometry.boxes, ...geometry.blocks]) {
          expect(mark.left).toBeGreaterThanOrEqual(0);
          expect(mark.top).toBeGreaterThanOrEqual(0);
          expect(mark.left + mark.width).toBeLessThanOrEqual(geometry.width);
          expect(mark.top + mark.height).toBeLessThanOrEqual(geometry.height);
        }
      }
    }
  });

  it("ends a wire short of a block's frame at its middle height, and starts one there", () => {
    const into = cycleMapGeometry(layoutCycleMap(sixteen, { room: held(4) }), "compact");
    const frame = into.blocks[0]!;
    const stroke = into.strokes[0]!;
    const tip = frame.left - CYCLE_MAP_WIRE_GAP;
    expect(stroke.points[stroke.points.length - 1]).toEqual([tip, midOf(frame)]);
    expect(stroke.toAll).toEqual(span(1, 16));
    expect(stroke.fromAll).toEqual([-1]);

    const out = cycleMapGeometry(layoutCycleMap(sixAndSeven, { room: held(8) }), "compact");
    const outFrame = out.blocks[0]!;
    const leaving = out.strokes.find((s) => s.to === 7)!;
    expect(leaving.points[0]).toEqual([outFrame.left + outFrame.width, midOf(outFrame)]);
    expect(leaving.fromAll).toEqual(span(1, 6));
    expect(leaving.toAll).toEqual([7]);
  });

  it("seats a tile after a widened column past the column's whole span", () => {
    const geometry = cycleMapGeometry(layoutCycleMap(sixAndSeven, { room: held(8) }), "compact");
    expect(boxOf(geometry, 7).left).toBe(6 + (1 + 6) * 56);
  });

  it("draws the eight-entry cycle's strokes the same with the host's columns", () => {
    const eight = sealCycleMap(EIGHT).entries;
    for (const size of ["full", "compact"] as const) {
      expect(cycleMapGeometry(layoutCycleMap(eight, { room: held(10) }), size).strokes).toEqual(
        cycleMapGeometry(layoutCycleMap(eight), size).strokes,
      );
    }
  });
});

describe("cycle-map-layout — selection", () => {
  it("names assets the same way on the map and in a list", () => {
    expect(entryKey(3)).toBe("e3");
    expect(sketchKey("A")).toBe("sA");
  });
});

/** A run of ten, each waiting on the one before it; the fourth came from sketch B. */
const CHAIN: readonly CycleMapSource[] = Array.from({ length: 10 }, (_, i) => ({
  n: i + 1,
  waits: i === 0 ? [] : [i],
  from: [i === 3 ? "B" : "A"],
}));

/** The entries a band holds as tiles, its ports left out. */
const tilesOf = (band: CycleMapBand): number[] => band.sources.filter((s) => !isCycleMapPort(s.n)).map((s) => s.n);

describe("cycle-map-layout — the fold", () => {
  const letters = ["A", "B"];
  const follows = new Map([["B", "A"]]);
  /** A band laid out as the map draws it, with the host's columns when given. */
  const layoutOf = (band: CycleMapBand, cols?: number, size: "full" | "compact" = "compact") =>
    layoutCycleMap(sealCycleMap(band.sources, band.sketches, follows, band.carried).entries, cols === undefined ? { size } : { room: held(cols, size), size });
  const linksOf = (band: CycleMapBand): string[] => {
    const sealed = sealCycleMap(band.sources, band.sketches, follows, band.carried);
    return layoutCycleMap(sealed.entries)
      .wires.filter((w) => w.from < 0 && w.to < 0)
      .map((w) => `${sealed.letters.get(w.from)}>${sealed.letters.get(w.to)}`);
  };
  // The chain, then twelve heads of a third sketch: a long graph with a fan beside it.
  const mixed: CycleMapSource[] = [...CHAIN, ...heads(11, 12, "C")];
  const mixedLetters = ["A", "B", "C"];

  it("a host's width holds the columns a layout that wide is drawn in, and never fewer than two", () => {
    for (const size of ["full", "compact"] as const) {
      const d = CYCLE_MAP_MEASURES[size];
      // A layout of n columns is drawn this wide, with room for the exit mark
      // past its last column, and one pixel less holds one column fewer.
      const exit = Math.max(0, CYCLE_MAP_EXIT_REACH - d.pad);
      const widthOf = (n: number): number => d.pad * 2 + n * d.colW - (d.colW - d.tileW) + exit;
      expect(cycleMapCols(widthOf(6), size)).toBe(6);
      expect(cycleMapCols(widthOf(6) - 1, size)).toBe(5);
      expect(cycleMapCols(0, size)).toBe(2);
    }
  });

  it("a graph six columns deep, its seal among them, is one band in a 600 px host at the full size", () => {
    // Nine 28 px circles in 66 px columns fit where five wider tiles did.
    const five = Array.from({ length: 5 }, (_, i) => ({ n: i + 1, waits: i === 0 ? [] : [i], from: ["A"] }));
    expect(layoutCycleMap(sealCycleMap(five, ["A"]).entries).cols).toBe(6);
    expect(cycleMapCols(600, "full")).toBe(9);
    expect(cycleMapBands(five, ["A"], new Map(), held(cycleMapCols(600, "full"), "full"), "full")).toHaveLength(1);
  });

  it("a graph that fits the columns is one band, drawn whole, however many entries it holds", () => {
    // Six entries that wait on nothing share a column: two columns with their seal.
    const flat: CycleMapSource[] = Array.from({ length: 6 }, (_, i) => ({ n: i + 1, waits: [], from: ["A"] }));
    const bands = cycleMapBands(flat, ["A"], new Map(), held(2));
    expect(bands).toHaveLength(1);
    expect(bands[0]!.sources).toEqual(flat);
    expect(bands[0]!.ports).toEqual([]);
    expect(bands[0]!.carried).toEqual([]);
    // The chain of ten and its two seals is eleven columns.
    expect(cycleMapBands(CHAIN, letters, follows, held(11))).toHaveLength(1);
    expect(cycleMapBands(CHAIN, letters, follows, held(10)).length).toBeGreaterThan(1);
    // A map that does not fold is one band of everything, as given.
    expect(cycleMapBands(CHAIN, letters, follows, null)).toEqual([
      { sources: CHAIN, sketches: letters, carried: [], ports: [], exits: new Map(), sketchExits: [] },
    ]);
  });

  it("every entry has exactly one tile, on one band, at every width", () => {
    for (const [sources, sketches] of [
      [CHAIN, letters],
      [mixed, mixedLetters],
    ] as const) {
      for (const cols of [2, 3, 4, 5, 6, 8]) {
        const tiles = cycleMapBands(sources, sketches, follows, held(cols)).flatMap(tilesOf);
        expect(tiles.sort((a, b) => a - b)).toEqual(sources.map((s) => s.n).sort((a, b) => a - b));
      }
    }
  });

  it("folds the chain at four columns into bands joined by ports, the entry each stands for an exit above", () => {
    const bands = cycleMapBands(CHAIN, letters, follows, held(4));
    expect(bands.map(tilesOf)).toEqual([[1, 2, 3], [4, 5], [6, 7, 8], [9, 10]]);
    expect(bands.map((b) => b.ports)).toEqual([[], [3], [5], [8]]);
    // A port comes first in its band, waits on nothing, and is waited on as the entry was.
    expect(bands[1]!.sources[0]).toEqual({ n: CYCLE_MAP_PORT + 3, waits: [], from: [] });
    expect(bands[1]!.sources.find((s) => s.n === 4)!.waits).toEqual([CYCLE_MAP_PORT + 3]);
    expect(bands.map((b) => [...b.exits])).toEqual([[[3, [4]]], [[5, [6]]], [[8, [9]]], []]);
  });

  it("a port's wire leaves the port by its own number, so hovering it lights that wire and no tile's", () => {
    // The map lights a port's wires by `data-from`, a tile's by `data-to`: a
    // port's stroke has to carry the port at its near end and never at its far one.
    for (const band of cycleMapBands(CHAIN, letters, follows, held(4)).slice(1)) {
      const strokes = cycleMapGeometry(layoutOf(band), "compact").strokes;
      for (const port of band.ports) {
        const out = strokes.filter((s) => s.fromAll.includes(CYCLE_MAP_PORT + port));
        expect(out.flatMap((s) => s.toAll).sort()).toEqual(
          band.sources.filter((s) => s.waits.includes(CYCLE_MAP_PORT + port)).map((s) => s.n).sort(),
        );
        expect(strokes.some((s) => s.toAll.includes(CYCLE_MAP_PORT + port))).toBe(false);
      }
    }
  });

  /** Research bench (`a65e30f4`) as recorded on 2026-12-15, less its stubs. */
  const bench: CycleMapSource[] = [
    [1, []], [2, [1]], [3, [2]], [4, []], [5, [3, 4]], [6, [3, 4]], [7, [3, 4]], [8, [3, 4]], [9, []], [10, []],
    [11, []], [12, []], [13, []], [14, [13]], [15, [8, 10]], [16, [8, 9]], [17, [8, 11, 12]], [18, [8, 14]],
  ].map(([n, waits]) => ({ n: n as number, waits: waits as number[], from: ["A"] }));
  bench.push({ n: 23, waits: [], from: ["B"] }, { n: 24, waits: [13, 23], from: ["B"] });
  const benchJoined = new Set([1, 4, 9, 10, 23]);

  // Reversed in part 2026-12-23: a port the most marks hang from is its band's
  // hub when branches stand side by side, so it stands alone at the left and
  // its wires to a later column run over the rows, not through a tile.
  it("a port stands in the column just before the first entry on its band that waits on it, or is the band's hub at its left edge", () => {
    const cases: [readonly CycleMapSource[], readonly string[], "full" | "compact"][] = [
      [CHAIN, letters, "compact"],
      [mixed, mixedLetters, "compact"],
      [bench, letters, "full"],
    ];
    let seen = 0;
    for (const [sources, sketches, size] of cases) {
      for (const cols of [2, 3, 4, 5, 6]) {
        for (const band of cycleMapBands(sources, sketches, follows, held(cols, size), size)) {
          const layout = layoutOf(band, cols, size);
          const colOf = new Map(layout.nodes.map((node) => [node.n, node.col]));
          for (const port of band.ports) {
            const readers = band.sources.filter((s) => s.waits.includes(CYCLE_MAP_PORT + port)).map((s) => colOf.get(s.n)!);
            const wires = layout.wires.filter((wire) => wire.from === CYCLE_MAP_PORT + port);
            const hub = wires.some((wire) => wire.seats.some((seat) => seat.over === true));
            expect(colOf.get(CYCLE_MAP_PORT + port)).toBe(hub ? 0 : Math.min(...readers) - 1);
            seen += 1;
          }
        }
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it("on Research bench at the sidebar's width no wire out of a port runs below the band's tiles", () => {
    // Seated in the first column, the ports for 11, 12 and 14 sent their wires
    // past the column of 5 to 8 and down under the band before they turned up.
    // Held at the five columns the sidebar gave it when it was recorded: a
    // wider column count folds the bench elsewhere and seats other ports.
    const cols = 5;
    const bands = cycleMapBands(bench, letters, follows, held(cols, "full"), "full");
    expect(bands).toHaveLength(2);
    const lower = bands[1]!;
    expect([...lower.ports].sort((a, b) => a - b)).toEqual([3, 4, 9, 10, 11, 12, 14]);
    const geometry = cycleMapGeometry(layoutOf(lower, cols, "full"), "full");
    const floor = Math.max(...geometry.boxes.map((box) => box.top + box.height));
    for (const stroke of geometry.strokes) {
      for (const [, y] of stroke.points) expect(y).toBeLessThanOrEqual(floor);
    }
    // And at the columns a 400 px sidebar gives it now, every band keeps it.
    const now = cycleMapCols(400, "full");
    for (const band of cycleMapBands(bench, letters, follows, held(now, "full"), "full")) {
      const g = cycleMapGeometry(layoutOf(band, now, "full"), "full");
      const bottom = Math.max(...g.boxes.map((box) => box.top + box.height));
      for (const stroke of g.strokes) {
        for (const [, y] of stroke.points) expect(y).toBeLessThanOrEqual(bottom);
      }
    }
  });

  it("each entry with a wire still waited on has one tint for the whole map, never a want's", () => {
    const bands = cycleMapBands(bench, letters, follows, held(cycleMapCols(400, "full"), "full"), "full");
    const tints = cycleMapTints(bands, (n) => benchJoined.has(n), [1, 2]);
    // Every entry waited on that has not joined, and nothing else.
    expect([...tints.keys()].sort((a, b) => a - b)).toEqual([2, 3, 8, 11, 12, 13, 14]);
    for (const tint of tints.values()) expect([3, 4, 5, 6, 7, 8]).toContain(tint);
    // Six series for seven entries: the first six differ, and the seventh comes round again.
    expect(new Set(tints.values()).size).toBe(6);
    // A port and the exit mark it continues read the one tint by the one entry.
    for (const band of bands) {
      for (const port of band.ports) if (!benchJoined.has(port)) expect(tints.has(port)).toBe(true);
      for (const exit of band.exits.keys()) if (!benchJoined.has(exit)) expect(tints.has(exit)).toBe(true);
    }
  });

  it("a map with no fold tints from its own waits, skips a number not on it, and has no tints with every series taken", () => {
    const flat: CycleMapSource[] = [
      { n: 1, waits: [], from: ["A"] },
      { n: 2, waits: [1, 99], from: ["A"] },
      { n: 3, waits: [2], from: ["A"] },
    ];
    const bands = cycleMapBands(flat, ["A"], new Map(), null);
    expect([...cycleMapTints(bands, () => false)]).toEqual([
      [1, 1],
      [2, 2],
    ]);
    expect([...cycleMapTints(bands, (n) => n === 1, [undefined, 1])]).toEqual([[2, 2]]);
    expect(cycleMapTints(bands, () => false, [1, 2, 3, 4, 5, 6, 7, 8]).size).toBe(0);
  });

  it("a port stands for each wait across a fold, once per entry waited on, and every exit is waited on below", () => {
    for (const [sources, sketches] of [
      [CHAIN, letters],
      [mixed, mixedLetters],
    ] as const) {
      const drawn = reducedWaits(sources);
      for (const cols of [2, 3, 4, 5, 6, 8]) {
        const bands = cycleMapBands(sources, sketches, follows, held(cols));
        const bandOf = new Map(bands.flatMap((b, i) => tilesOf(b).map((n) => [n, i] as const)));
        bands.forEach((band, i) => {
          expect(new Set(band.ports).size).toBe(band.ports.length);
          for (const s of band.sources.filter((s) => !isCycleMapPort(s.n))) {
            // Every drawn wait is kept, a wait on an earlier band named by its port.
            expect(s.waits.map(cycleMapPortEntry).sort()).toEqual([...(drawn.get(s.n) ?? [])].sort());
            for (const w of s.waits) {
              if (!isCycleMapPort(w)) expect(bandOf.get(w)).toBe(i);
              else {
                expect(bandOf.get(cycleMapPortEntry(w))!).toBeLessThan(i);
                expect(band.ports).toContain(cycleMapPortEntry(w));
                expect(bands[bandOf.get(cycleMapPortEntry(w))!]!.exits.get(cycleMapPortEntry(w))).toContain(s.n);
              }
            }
          }
        });
      }
    }
  });

  it("a folded map at either size is no wider than the host it was cut for, a block widened in it", () => {
    for (const size of ["full", "compact"] as const) {
      // From the width three full-size columns take, up: narrower than that the two-column floor decides.
      for (const width of [300, 420, 640]) {
        const cols = cycleMapCols(width, size);
        for (const [sources, sketches] of [
          [CHAIN, letters],
          [mixed, mixedLetters],
        ] as const) {
          for (const band of cycleMapBands(sources, sketches, follows, held(cols, size), size)) {
            expect(cycleMapGeometry(layoutOf(band, cols, size), size).width).toBeLessThanOrEqual(width);
          }
        }
      }
    }
    // The fixture does draw a block somewhere, or the check above proves nothing about blocks.
    const blocks = cycleMapBands(mixed, mixedLetters, follows, held(6)).flatMap((band) => layoutOf(band, 6).blocks);
    expect(blocks.length).toBeGreaterThan(0);
  });

  it("a fan stands whole on one band, since the fold is cut before a block widens", () => {
    const sixteen = heads(1, 16, "A");
    for (let cols = 2; cols <= 8; cols += 1) {
      const bands = cycleMapBands(sixteen, ["A"], new Map(), held(cols));
      expect(bands).toHaveLength(1);
      expect(bands[0]!.sources).toEqual(sixteen);
    }
    for (const cols of [3, 4, 5, 6]) {
      const bands = cycleMapBands(mixed, mixedLetters, follows, held(cols));
      for (const fan of cycleMapFans(sealCycleMap(mixed, mixedLetters, follows).entries)) {
        expect(new Set(fan.map((n) => bands.findIndex((b) => tilesOf(b).includes(n)))).size).toBe(1);
      }
    }
  });

  it("a band that seals a sketch whose followed sketch stands on an earlier band opens with a reference to it, and the link from it", () => {
    // At four columns the first band is A and entries 1 to 3; B is first met on the second.
    const bands = cycleMapBands(CHAIN, letters, follows, held(4));
    expect(bands[0]!.sketches).toEqual(["A"]);
    expect(bands[0]!.carried).toEqual([]);
    expect(bands[1]!.sketches).toEqual(["A", "B"]);
    expect(bands[1]!.carried).toEqual(["A"]);
    expect(linksOf(bands[1]!)).toEqual(["A>B"]);
    // The reference heads nothing here: the one wire out of it is the link.
    const sealed = sealCycleMap(bands[1]!.sources, bands[1]!.sketches, follows, bands[1]!.carried);
    const a = [...sealed.letters].find(([, letter]) => letter === "A")![0];
    expect(layoutCycleMap(sealed.entries).wires.filter((w) => w.from === a)).toHaveLength(1);
    // No later band seals anything, so none refers to a sketch.
    for (const band of bands.slice(2)) expect(band.sketches).toEqual([]);
    expect(bands.map((band) => band.sketchExits)).toEqual([["A"], [], [], []]);
  });

  it("each sketch is sealed once, so a reference to it is never a second count", () => {
    for (const cols of [2, 3, 4, 5, 6, 8]) {
      const bands = cycleMapBands(CHAIN, letters, follows, held(cols));
      const own = bands.flatMap((band) => band.sketches.filter((letter) => !band.carried.includes(letter)));
      expect(own.sort()).toEqual(["A", "B"]);
    }
  });

  it("a following sketch always shows what it follows, by one reference and never the line behind it", () => {
    // A, then B following A, then C following B: C is first met on the eighth entry.
    const line: CycleMapSource[] = CHAIN.map((s) => ({ ...s, from: [s.n === 8 ? "C" : s.n === 4 ? "B" : "A"] }));
    const lineFollows = new Map([
      ["B", "A"],
      ["C", "B"],
    ]);
    let apart = false;
    for (const cols of [3, 4, 5, 6, 8]) {
      const bands = cycleMapBands(line, ["A", "B", "C"], lineFollows, held(cols));
      bands.forEach((band, i) => {
        const sealed = sealCycleMap(band.sources, band.sketches, lineFollows, band.carried);
        const layout = layoutCycleMap(sealed.entries);
        const links = layout.wires.filter((w) => w.from < 0 && w.to < 0);
        for (const [n, letter] of sealed.letters) {
          const into = links.filter((w) => w.to === n).map((w) => sealed.letters.get(w.from));
          const ref = band.carried.includes(letter);
          expect(layout.nodes.find((node) => node.n === n)!.ref === true).toBe(ref);
          // A reference has no link into it; a seal has the one from what it follows.
          expect(into).toEqual(ref || letter === "A" ? [] : [lineFollows.get(letter)]);
          // The seal it stands for is on an earlier band, and wears an exit mark there.
          if (ref) expect(bands.slice(0, i).some((above) => above.sketchExits.includes(letter))).toBe(true);
        }
        if (band.carried.includes("B") && !band.sketches.includes("A")) apart = true;
      });
      const referred = new Set(bands.flatMap((band) => band.carried));
      expect(bands.flatMap((band) => band.sketchExits).sort()).toEqual([...referred].sort());
    }
    // Some width seals C on a band that holds neither B's seal nor A's.
    expect(apart).toBe(true);
  });

  /**
   * Native drawing layer (`d26e2d9d`) as recorded when the map's fold was
   * measured: seven sketches, six of which follow another, and eleven briefed
   * entries, its stubs left out.
   */
  const NATIVE: CycleMapSource[] = (
    [
      [1, [], "A"], [2, [], "A"], [3, [], "A"], [4, [1], "B"], [5, [], "A"], [12, [], "C"],
      [13, [], "D"], [16, [], "E"], [17, [19], "F"], [18, [], "F"], [19, [], "G"],
    ] as [number, number[], string][]
  ).map(([n, waits, letter]) => ({ n, waits, from: [letter] }));
  const NATIVE_FOLLOWS = new Map([["B", "A"], ["C", "A"], ["D", "C"], ["E", "C"], ["F", "E"], ["G", "A"]]);
  const LETTERS = ["A", "B", "C", "D", "E", "F", "G"];

  it("no compact band is wider than its host, however long the line of sketches", () => {
    // Each sketch follows the one before it and heads one entry of its own.
    const lineOf = (chained: boolean): CycleMapSource[] =>
      LETTERS.map((letter, i) => ({ n: i + 1, waits: chained && i > 0 ? [i] : [], from: [letter] }));
    const one = new Map(LETTERS.slice(1).map((letter, i) => [letter, LETTERS[i]!]));
    let folded = 0;
    for (const [sources, line] of [
      [NATIVE, NATIVE_FOLLOWS],
      [lineOf(false), one],
      [lineOf(true), one],
    ] as const) {
      // From the width a reference, a seal and its entry take, up.
      for (let width = 170; width <= 420; width += 10) {
        const cols = cycleMapCols(width, "compact");
        const bands = cycleMapBands(sources, LETTERS, line, held(cols, "compact"), "compact");
        for (const band of bands) {
          const sealed = sealCycleMap(band.sources, band.sketches, line, band.carried);
          const drawn = cycleMapGeometry(layoutCycleMap(sealed.entries, { room: held(cols), size: "compact" }), "compact");
          expect(drawn.width, `${width} px`).toBeLessThanOrEqual(width);
        }
        if (bands.length > 2) folded += 1;
      }
    }
    expect(folded).toBeGreaterThan(0);
  });

  it("a reference is a bare disc at every size, on its row's middle, its wire leaving its own edge", () => {
    const bands = cycleMapBands(NATIVE, LETTERS, NATIVE_FOLLOWS, held(3, "titled"), "titled");
    let sketches = 0;
    let ports = 0;
    for (const band of bands) {
      const sealed = sealCycleMap(band.sources, band.sketches, NATIVE_FOLLOWS, band.carried);
      const layout = layoutCycleMap(sealed.entries, { size: "titled" });
      const g = cycleMapGeometry(layout, "titled");
      for (const node of layout.nodes) {
        const box = g.boxes.find((b) => b.n === node.n)!;
        if (node.ref !== true) {
          expect(box.width).toBe(CYCLE_MAP_MEASURES.titled.tileW);
          continue;
        }
        if (box.seal) sketches += 1;
        else ports += 1;
        expect([box.width, box.height]).toEqual([CYCLE_DISC, CYCLE_DISC]);
        for (const stroke of g.strokes.filter((s) => s.from === node.n)) {
          expect(stroke.points[0]).toEqual([box.left + box.width, box.top + box.height / 2]);
        }
      }
    }
    expect(sketches).toBeGreaterThan(0);
    expect(ports + sketches).toBe(bands.reduce((sum, band) => sum + band.ports.length + band.carried.length, 0));
  });

  it("a column of references alone is as wide as their disc, and the wires past it meet the next column's edge", () => {
    const { bands, scale } = fitCycleMap(NATIVE, LETTERS, NATIVE_FOLLOWS, cycleMapRoom(674, "titled", true), "titled");
    const d = measuresOf(scale);
    let thin = 0;
    for (const band of bands) {
      const layout = layoutCycleMap(sealCycleMap(band.sources, band.sketches, NATIVE_FOLLOWS, band.carried).entries, { size: scale });
      const g = cycleMapGeometry(layout, scale);
      const boxOf = (n: number) => g.boxes.find((b) => b.n === n)!;
      layout.thin.forEach((alone, col) => {
        const marks = layout.nodes.filter((node) => node.col === col);
        expect(alone).toBe(marks.every((node) => node.ref === true));
        if (!alone) return;
        thin += 1;
        const next = layout.nodes.find((node) => node.col === col + 1)!;
        expect(boxOf(next.n).left - boxOf(marks[0]!.n).left).toBe(CYCLE_DISC + d.colW - d.tileW);
      });
      for (const stroke of g.strokes) {
        const last = stroke.points[stroke.points.length - 1]!;
        expect(last[0]).toBe(boxOf(stroke.to).left - CYCLE_MAP_WIRE_GAP);
      }
    }
    expect(thin).toBeGreaterThan(0);
  });

  it("an exit mark stands clear of the wires beside its mark, and never past the next column", () => {
    let moved = 0;
    for (const [size, width] of [["titled", 480], ["full", 200], ["compact", 170]] as const) {
      const { bands, scale } = fitCycleMap(NATIVE, LETTERS, NATIVE_FOLLOWS, cycleMapRoom(width, size, false), size);
      for (const band of bands) {
        const sealed = sealCycleMap(band.sources, band.sketches, NATIVE_FOLLOWS, band.carried);
        const g = cycleMapGeometry(layoutCycleMap(sealed.entries, { size: scale }), scale);
        for (const box of g.boxes) {
          const letter = sealed.letters.get(box.n);
          if (letter === undefined ? !band.exits.has(box.n) : !band.sketchExits.includes(letter)) continue;
          const past = cycleMapExitPast(g, box);
          const left = box.left + box.width + past;
          const why = `${size}, ${letter ?? box.n}`;
          if (past > 1) moved += 1;
          for (const b of g.boxes) expect(b.left > box.left && b.left < left + 16, why).toBe(false);
          const foot = box.top + box.height + 8;
          for (const { points } of g.strokes) {
            points.slice(1).forEach(([x, y], i) => {
              const [wasX, wasY] = points[i]!;
              if (x !== wasX || Math.min(y, wasY) >= foot || Math.max(y, wasY) <= foot - 16) return;
              expect(x > left && x < left + 16, why).toBe(false);
            });
          }
        }
      }
    }
    expect(moved).toBeGreaterThan(0);
  });

  /** The map's width on a full-size card at its least, 508 px: less 28 px of border, padding and scrollbar. */
  const CARD_LEAST = 480;

  /** What a fitted map's bands come to: each one's drawn width, and the widest a mark opens in it. */
  const measured = (sources: readonly CycleMapSource[], sketches: readonly string[], line: ReadonlyMap<string, string>, width: number, size: "full" | "titled") => {
    const room = cycleMapRoom(width, size, true);
    const { bands, scale } = fitCycleMap(sources, sketches, line, room, size);
    const d = measuresOf(scale);
    return {
      room: room.width,
      tileW: d.tileW,
      bands: bands.map((band) => {
        const entries = sealCycleMap(band.sources, band.sketches, line, band.carried).entries;
        const layout = layoutCycleMap(entries, { room, size: scale });
        const drawn = cycleMapGeometry(layout, scale).width;
        const others = layout.cols - layout.thin.filter(Boolean).length - 1;
        // What the band's other tiles and its gaps give up, past what the band leaves of the room.
        const opens = (neighbour: number): number =>
          room.width - drawn + d.tileW + others * (d.tileW - neighbour) + (layout.cols - 1) * (size === "full" ? 14 : 0);
        return { cols: layout.cols, drawn, opens, blocks: layout.blocks };
      }),
    };
  };

  it("folds a titled map to the widths it was measured at, its tiles sharing what they have", () => {
    // Card width, bands, tile width and the widest open mark, as the prototype
    // measured them; an exit mark past the last column takes 5 px it did not count.
    for (const [width, bands, tileW, opens] of [
      [540, 4, 204, 312],
      [674, 2, 167, 310],
      [900, 2, 189, 340],
      [1200, 1, 203, 340],
    ] as const) {
      const map = measured(NATIVE, LETTERS, NATIVE_FOLLOWS, width, "titled");
      expect(map.bands, `${width} px`).toHaveLength(bands);
      expect(Math.abs(map.tileW - tileW), `${width} px: ${map.tileW}`).toBeLessThanOrEqual(3);
      const tightest = Math.min(340, ...map.bands.map((band) => band.opens(96)));
      expect(Math.abs(tightest - opens), `${width} px: ${tightest}`).toBeLessThanOrEqual(5);
    }
  });

  it("no band of a map that opens in place is wider than its card, closed or with a mark open, at either tile", () => {
    let widened = 0;
    for (const size of ["full", "titled"] as const) {
      for (const [sources, sketches, line] of [
        [NATIVE, LETTERS, NATIVE_FOLLOWS],
        [CHAIN, letters, follows],
        [mixed, mixedLetters, follows],
        [bench, letters, follows],
      ] as const) {
        for (let width = CARD_LEAST; width <= 1500; width += 20) {
          const map = measured(sources, sketches, line, width, size);
          const why = `${size}, ${width} px`;
          for (const band of map.bands) {
            expect(band.drawn, why).toBeLessThanOrEqual(map.room);
            // Beside discs at the worst: a band that could not be cut narrower.
            expect(band.opens(CYCLE_DISC), why).toBeGreaterThanOrEqual(CYCLE_MAP_OPEN_LEAST);
            if (band.blocks.some((block) => block.across > 1)) widened += 1;
          }
          if (size === "full") continue;
          expect(map.tileW, why).toBeGreaterThanOrEqual(160);
          expect(map.tileW, why).toBeLessThanOrEqual(240);
          // The fullest band has less left over than one px for each of its tiles.
          const left = Math.min(...map.bands.map((band) => (map.room - band.drawn) / band.cols));
          if (map.tileW < 240) expect(left, why).toBeLessThan(1);
        }
      }
    }
    expect(widened).toBeGreaterThan(0);
  });

  it("a titled map narrower than its least tiles allow narrows them further, and never stands past its card", () => {
    for (const width of [420, 440, 460]) {
      const map = measured(NATIVE, LETTERS, NATIVE_FOLLOWS, width, "titled");
      for (const band of map.bands) expect(band.drawn).toBeLessThanOrEqual(map.room);
    }
  });

  describe("a mark open in its band", () => {
    const TALL = 500;
    const GROWTH = [0.01, 0.2, 0.4, 0.6, 0.8, 0.99, 1];
    type Rect = { left: number; top: number; width: number; height: number };
    const overlap = (a: Rect, b: Rect): boolean =>
      a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
    const at = (g: CycleMapGeometry, n: number): CycleMapBox => g.boxes.find((b) => b.n === n)!;

    interface Opened {
      why: string;
      n: number;
      size: "full" | "titled";
      room: number;
      layout: CycleMapLayout;
      scale: ReturnType<typeof fitCycleMap>["scale"];
      /** The marks a later band refers to, which an exit mark hangs past. */
      exits: number[];
      plane: CycleMapGeometry;
      spread: CycleMapSpread;
    }
    // Two fans in one column and what waits on each, with a lone tile under them.
    const fans: readonly CycleMapSource[] = [
      ...heads(1, 11, "A"),
      { n: 12, waits: span(1, 11), from: ["A"] },
      ...heads(13, 7, "A"),
      { n: 20, waits: span(13, 19), from: ["B"] },
      { n: 21, waits: [], from: ["A"] },
      { n: 22, waits: [12, 21], from: ["A"] },
    ];
    /** Every mark that opens, on every band of every map, at both tiles and a run of card widths. */
    const opened: Opened[] = [];
    for (const size of ["full", "titled"] as const) {
      for (const [name, sources, sketches, line] of [
        ["native", NATIVE, LETTERS, NATIVE_FOLLOWS],
        ["chain", CHAIN, letters, follows],
        ["mixed", mixed, mixedLetters, follows],
        ["bench", bench, letters, follows],
        ["fans", fans, mixedLetters, follows],
      ] as const) {
        for (const width of [CARD_LEAST, 540, 674, 740, 900, 1200]) {
          const room = cycleMapRoom(width, size, true);
          const { bands, scale } = fitCycleMap(sources, sketches, line, room, size);
          bands.forEach((band, i) => {
            const layout = layoutCycleMap(sealCycleMap(band.sources, band.sketches, line, band.carried).entries, { room, size: scale });
            const plane = cycleMapGeometry(layout, scale);
            for (const node of layout.nodes) {
              const spread = spreadCycleMap(layout, scale, [[{ n: node.n, width: 340, height: TALL }]], room.width);
              expect(spread !== null).toBe(node.ref !== true);
              if (spread === null) continue;
              const why = `${name}, ${size}, ${width} px, band ${i}, mark ${node.n}`;
              opened.push({ why, n: node.n, size, room: room.width, layout, scale, exits: [...band.exits.keys()], plane, spread });
            }
          });
        }
      }
    }

    it("covers marks at the left edge, the right edge and between, beside blocks and references", () => {
      const cols = opened.map(({ layout, n }) => [seatOf(layout, n).col, layout.spans.length - 1] as const);
      expect(cols.some(([col, last]) => col === 0 && last > 1)).toBe(true);
      expect(cols.some(([col, last]) => col === last && last > 1)).toBe(true);
      expect(cols.some(([col, last]) => col > 0 && col < last)).toBe(true);
      expect(opened.some(({ layout }) => layout.blocks.some((b) => b.across > 1))).toBe(true);
      expect(opened.some(({ layout }) => layout.thin.includes(true))).toBe(true);
      // In a block several across, with tiles under the mark, and with another block or a tile under its own.
      const homes = opened.flatMap(({ layout, n }) => layout.blocks.filter((b) => b.members.includes(n)).map((b) => ({ layout, b })));
      expect(homes.some(({ b }) => b.across > 1 && b.down > 1)).toBe(true);
      expect(homes.some(({ layout, b }) => layout.blocks.some((o) => o !== b && o.col === b.col && o.row > b.row))).toBe(true);
      expect(homes.some(({ layout, b }) => layout.nodes.some((m) => m.slot === undefined && m.col === b.col && m.row > b.row))).toBe(true);
    });

    it("starts from the closed plane as it is drawn", () => {
      for (const { spread, plane, why } of opened) expect(cycleMapBetween(spread, [0]), why).toEqual(plane);
    });

    it("opens 300 to 340 px wide and to its height, its top where it was", () => {
      for (const { spread, plane, n, why } of opened) {
        const box = at(spread.open, n);
        expect(box.width, why).toBeGreaterThanOrEqual(CYCLE_MAP_OPEN_LEAST);
        expect(box.width, why).toBeLessThanOrEqual(340);
        expect([box.top, box.height], why).toEqual([at(plane, n).top, TALL]);
      }
    });

    it("overlaps no two marks and leaves none outside the band, at any point of the growth", () => {
      for (const { spread, room, why } of opened) {
        for (const grown of GROWTH) {
          const now = cycleMapBetween(spread, [grown]);
          expect(now.width, why).toBeLessThanOrEqual(room);
          now.boxes.forEach((box, i) => {
            const inside =
              box.left >= 0 && box.top >= 0 && box.left + box.width <= now.width + 1e-6 && box.top + box.height <= now.height + 1e-6;
            expect(inside ? "" : `${why} at ${grown}`).toBe("");
            for (const other of now.boxes.slice(i + 1)) expect(overlap(box, other) ? `${why} at ${grown}` : "").toBe("");
          });
          for (const block of now.blocks) {
            for (const box of now.boxes) {
              const member = block.members.includes(box.n);
              const held =
                box.left >= block.left &&
                box.left + box.width <= block.left + block.width + 1e-6 &&
                box.top >= block.top &&
                box.top + box.height <= block.top + block.height + 1e-6;
              expect((member ? held : !overlap(block, box)) ? "" : `${why} at ${grown}`).toBe("");
            }
          }
        }
      }
    });

    it("moves down only what stands under it in its own column, by what it gained", () => {
      for (const { spread, plane, layout, n, why } of opened) {
        const mark = layout.nodes.find((node) => node.n === n)!;
        const gain = TALL - at(plane, n).height;
        const home = layout.blocks.findIndex((block) => block.members.includes(n));
        // What stands under a block moves by what the block gained: as much as its tallest column did.
        const pushed = home === -1 ? gain : spread.open.blocks[home]!.height - plane.blocks[home]!.height;
        for (const node of layout.nodes) {
          const beside = home !== -1 && layout.blocks[home]!.members.includes(node.n);
          const under = node.col === mark.col && node.row > mark.row && (!beside || node.slot === mark.slot);
          const moved = at(spread.open, node.n).top - at(plane, node.n).top;
          expect(moved, `${why}, ${node.n}`).toBe(under ? (beside ? gain : pushed) : 0);
        }
        if (home !== -1) {
          const frame = spread.open.blocks[home]!;
          const feet = layout.blocks[home]!.members.map((m) => at(spread.open, m).top + at(spread.open, m).height);
          expect(frame.top + frame.height, why).toBe(Math.max(...feet) + 4);
          expect(frame.top, why).toBe(plane.blocks[home]!.top);
        }
        expect(spread.open.height, why).toBeGreaterThanOrEqual(plane.height);
      }
    });

    it("takes the room its band has to spare, then its neighbours' evenly, and holds the band's edges", () => {
      let narrowed = 0;
      for (const { spread, plane, layout, scale, size, room, n, why } of opened) {
        const d = measuresOf(scale);
        const { col } = seatOf(layout, n);
        const widths = layout.nodes
          .filter((node) => node.col !== col && node.ref !== true)
          .map((node) => at(spread.open, node.n).width);
        const wide = at(spread.open, n).width;
        // Nothing left of the first column moves, and nothing gives way while there is room.
        expect(Math.min(...spread.open.boxes.map((b) => b.left)), why).toBe(d.pad);
        if (spread.open.width < room) expect([wide, ...new Set(widths)], why).toEqual(widths.length > 0 ? [340, d.tileW] : [340]);
        if (size === "full" || widths.length === 0) continue;
        expect(Math.max(...widths) - Math.min(...widths), why).toBeLessThanOrEqual(1);
        // Under 96 px only once the mark has settled for its least.
        if (Math.min(...widths) < 96) expect(wide, why).toBe(CYCLE_MAP_OPEN_LEAST);
        if (wide < 340) expect(Math.max(...widths), why).toBeLessThanOrEqual(96);
        if (Math.min(...widths) < d.tileW) {
          narrowed += 1;
          expect(spread.open.width, why).toBe(room);
        }
        // Marks in its own column keep their width.
        for (const node of layout.nodes) {
          if (node.col !== col || node.n === n || node.ref === true || node.slot !== undefined) continue;
          expect(at(spread.open, node.n).width, why).toBe(at(plane, node.n).width);
        }
      }
      expect(narrowed).toBeGreaterThan(0);
    });

    it("takes width from the tiles beside a mark in its block as from any other column, and keeps the ones under it", () => {
      let beside = 0;
      for (const { spread, plane, layout, n, why } of opened) {
        const mark = layout.nodes.find((node) => node.n === n)!;
        const home = layout.blocks.find((block) => block.members.includes(n));
        if (home === undefined) continue;
        const others = layout.nodes.filter((node) => node.ref !== true && node.col !== mark.col);
        for (const node of layout.nodes.filter((m) => home.members.includes(m.n) && m !== mark)) {
          const box = at(spread.open, node.n);
          if (node.slot === mark.slot) {
            expect([box.left, box.width], why).toEqual([at(spread.open, n).left, at(plane, node.n).width]);
            continue;
          }
          beside += 1;
          for (const other of others) expect(Math.abs(at(spread.open, other.n).width - box.width), why).toBeLessThanOrEqual(1);
        }
      }
      expect(beside).toBeGreaterThan(0);
    });

    it("opens a mark on a shelf by the same two rules, at any point of the growth", () => {
      let shrunk = 0;
      for (const size of ["full", "titled"] as const) {
        for (const width of [CARD_LEAST, 540, 674, 900, 1200]) {
          const room = cycleMapRoom(width, size, true);
          const { scale } = fitCycleMap(NATIVE, LETTERS, NATIVE_FOLLOWS, room, size);
          for (const count of [1, 2, 5, 9, 30]) {
            const shelf = cycleMapShelfGeometry(span(1, count), room, scale);
            for (const was of shelf.boxes) {
              const { n } = was;
              const why = `${size}, ${width} px, ${count} on the shelf, mark ${n}`;
              const spread = spreadCycleMapShelf(shelf, scale, [[{ n, width: 340, height: TALL }]], room.width)!;
              expect(cycleMapShelfBetween(spread, [0]), why).toEqual(shelf);
              const mark = spread.open.boxes.find((b) => b.n === n)!;
              expect(mark.width, why).toBeGreaterThanOrEqual(CYCLE_MAP_OPEN_LEAST);
              expect([mark.top, mark.height], why).toEqual([was.top, TALL]);
              const widths = new Set<number>();
              shelf.boxes.forEach((before, i) => {
                const after = spread.open.boxes[i]!;
                if (before === was) return;
                const own = before.left === was.left;
                expect(after.top - before.top, why).toBe(own && before.top > was.top ? TALL - was.height : 0);
                if (own) expect([after.left, after.width], why).toEqual([mark.left, before.width]);
                else widths.add(after.width);
              });
              if (widths.size > 0) {
                expect(Math.max(...widths) - Math.min(...widths), why).toBeLessThanOrEqual(1);
                // Nothing gives way, the mark's own width included, while the shelf has room.
                if (Math.min(...widths) < was.width) shrunk += 1;
                if (Math.min(...widths) < was.width || mark.width < 340) expect(spread.open.width, why).toBe(room.width);
              }
              for (const grown of GROWTH) {
                const now = cycleMapShelfBetween(spread, [grown]);
                const bad = `${why} at ${grown}`;
                expect(now.width, bad).toBeLessThanOrEqual(room.width);
                expect(now.head).toEqual(shelf.head);
                const { left, top, width: wide, height } = now.frame;
                // The frame holds the marks all the way, and once open stands as far out from them as it did.
                const right = Math.max(...now.boxes.map((b) => b.left + b.width)) + 4;
                const foot = Math.max(...now.boxes.map((b) => b.top + b.height)) + 4;
                expect(left + wide >= right - 1e-6 && top + height >= foot - 1e-6 ? "" : bad).toBe("");
                if (grown === 1) expect([left + wide, top + height], bad).toEqual([right, foot]);
                expect(left + wide <= now.width && top + height <= now.height ? "" : bad).toBe("");
                now.boxes.forEach((box, i) => {
                  expect(box.left >= left && box.top >= top ? "" : bad).toBe("");
                  for (const other of now.boxes.slice(i + 1)) expect(overlap(box, other) ? bad : "").toBe("");
                });
              }
            }
            expect(spreadCycleMapShelf(shelf, scale, [[{ n: 99, width: 340, height: TALL }]], room.width)).toBeNull();
          }
        }
      }
      expect(shrunk).toBeGreaterThan(0);
    });

    it("grows a mark at the right edge to the left, and one at the left edge to the right", () => {
      const { bands, scale } = fitCycleMap(NATIVE, LETTERS, NATIVE_FOLLOWS, cycleMapRoom(674, "titled", true), "titled");
      const room = cycleMapRoom(674, "titled", true).width;
      let held = 0;
      for (const band of bands) {
        const layout = layoutCycleMap(sealCycleMap(band.sources, band.sketches, NATIVE_FOLLOWS, band.carried).entries, { room: cycleMapRoom(674, "titled", true), size: scale });
        const plane = cycleMapGeometry(layout, scale);
        const spare = room - plane.width;
        for (const node of layout.nodes.filter((m) => m.ref !== true)) {
          const now = at(spreadCycleMap(layout, scale, [[{ n: node.n, width: 340, height: TALL }]], room)!.open, node.n);
          const was = at(plane, node.n);
          if (node.col === 0) expect(now.left).toBe(was.left);
          if (node.col !== layout.spans.length - 1) continue;
          held += 1;
          expect(now.left + now.width - (was.left + was.width)).toBeCloseTo(spare, 6);
          expect(now.left).toBeLessThan(was.left);
        }
      }
      expect(held).toBeGreaterThan(0);
    });

    it("keeps every wire right-angled and running right, its ends on its marks and clear of the rest", () => {
      for (const { spread, layout, why } of opened) {
        spread.open.strokes.forEach((s, i) => expect(s.points.length, why).toBe(spread.closed.strokes[i]!.points.length));
        for (const grown of GROWTH) {
          const now = cycleMapBetween(spread, [grown]);
          const bad = `${why} at ${grown}`;
          now.strokes.forEach((stroke, w) => {
            const wire = layout.wires[w]!;
            const from: Rect = wire.fromBlock === undefined ? at(now, stroke.from) : now.blocks[wire.fromBlock]!;
            const to: Rect = wire.toBlock === undefined ? at(now, stroke.to) : now.blocks[wire.toBlock]!;
            const [sx, sy] = stroke.points[0]!;
            const [ex, ey] = stroke.points[stroke.points.length - 1]!;
            expect(sx, bad).toBeCloseTo(from.left + from.width, 6);
            expect(ex, bad).toBeCloseTo(to.left - CYCLE_MAP_WIRE_GAP, 6);
            expect(sy > from.top && sy < from.top + from.height ? "" : bad).toBe("");
            expect(ey > to.top && ey < to.top + to.height ? "" : bad).toBe("");
            for (const [i, [x, y]] of stroke.points.slice(0, -1).entries()) {
              const [x2, y2] = stroke.points[i + 1]!;
              expect((x === x2 || y === y2) && x2 >= x ? "" : bad).toBe("");
              const run = { left: x, top: Math.min(y, y2), width: x2 - x, height: Math.abs(y2 - y) };
              for (const box of now.boxes) {
                if (stroke.fromAll.includes(box.n) || stroke.toAll.includes(box.n)) continue;
                expect(overlap(run, box) ? bad : "").toBe("");
              }
            }
          });
        }
      }
    });

    it("meets the opened mark at the height its wires met it closed, beside its disc", () => {
      for (const { spread, layout, n, why } of opened) {
        layout.wires.forEach((wire, w) => {
          const [a, b] = [spread.closed.strokes[w]!.points, spread.open.strokes[w]!.points];
          if (wire.from === n && wire.fromBlock === undefined) expect(b[0]![1], why).toBe(a[0]![1]);
          if (wire.to === n && wire.toBlock === undefined) expect(b[b.length - 1]![1], why).toBe(a[a.length - 1]![1]);
        });
      }
    });

    it("keeps an exit mark's room clear beside its tile, at any point of the growth", () => {
      expect(opened.some(({ exits }) => exits.length > 0)).toBe(true);
      for (const { spread, exits, why } of opened) {
        for (const grown of GROWTH) {
          const now = cycleMapBetween(spread, [grown]);
          for (const exit of exits) {
            const tile = at(now, exit);
            const room = { left: tile.left + tile.width, top: tile.top, width: CYCLE_MAP_EXIT_REACH, height: tile.height + 8 };
            for (const box of now.boxes) if (box.n !== exit) expect(overlap(room, box) ? `${why} at ${grown}` : "").toBe("");
          }
        }
      }
    });

    it("turns no two wires from different marks along one stretch of lane once open", () => {
      for (const { spread, why } of opened) {
        const turns = cycleMapBetween(spread, [1]).strokes.flatMap((stroke) =>
          stroke.points.slice(1).flatMap((p, i) => {
            const q = stroke.points[i]!;
            return q[0] === p[0] ? [{ from: stroke.from, x: p[0], lo: Math.min(p[1], q[1]), hi: Math.max(p[1], q[1]) }] : [];
          }),
        );
        for (const a of turns) {
          for (const b of turns) {
            if (a === b || a.from === b.from || a.x !== b.x) continue;
            expect(a.hi < b.lo || b.hi < a.lo ? "" : why).toBe("");
          }
        }
      }
    });

    it("gives a wire that ran straight a turn once one of its ends has moved", () => {
      const turned = opened.some(({ spread }) => {
        const now = cycleMapBetween(spread, [1]);
        return cycleMapBetween(spread, [0]).strokes.some((s, i) => s.points.length === 2 && now.strokes[i]!.points.length === 4);
      });
      expect(turned).toBe(true);
    });

    it("is drawn whole by the real diagram pen, at every point of the growth", () => {
      const dir = dirname(fileURLToPath(import.meta.url));
      initSync({ module: readFileSync(join(dir, "../../../../../crates/tuggraphics-wasm/pkg/tuggraphics_wasm_bg.wasm")) });
      for (const { spread, scale, why } of opened) {
        for (const grown of GROWTH) {
          const out = map_wires(cycleMapWireSource(cycleMapBetween(spread, [grown]).strokes, scale)) as MapWiresOutcome;
          expect(out.status === "invalid" ? out.errors : [], `${why} at ${grown}`).toEqual([]);
        }
      }
    });
  });

  describe("several marks open at once", () => {
    const HEIGHTS = [420, 260, 330];
    type Rect = { left: number; top: number; width: number; height: number };
    const overlap = (a: Rect, b: Rect): boolean =>
      a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
    const at = (g: CycleMapGeometry, n: number): CycleMapBox => g.boxes.find((b) => b.n === n)!;
    const fans: readonly CycleMapSource[] = [
      ...heads(1, 11, "A"),
      { n: 12, waits: span(1, 11), from: ["A"] },
      ...heads(13, 7, "A"),
      { n: 20, waits: span(13, 19), from: ["B"] },
      { n: 21, waits: [], from: ["A"] },
      { n: 22, waits: [12, 21], from: ["A"] },
    ];
    /** How far each of a chain's marks has grown: all closed, two moving, one landed as the next opens, all open. */
    const GROWTHS = [[0, 0, 0], [0.7, 0.3, 0.1], [1, 0.4, 0], [1, 1, 0.5], [1, 1, 1]];

    interface Several {
      why: string;
      marks: number[];
      room: number;
      layout: CycleMapLayout;
      scale: ReturnType<typeof fitCycleMap>["scale"];
      plane: CycleMapGeometry;
      spread: CycleMapSpread;
    }
    /** Runs of three marks on every band: neighbours in the band's order, and ones far apart. */
    const several: Several[] = [];
    for (const size of ["full", "titled"] as const) {
      for (const [name, sources, sketches, line] of [
        ["native", NATIVE, LETTERS, NATIVE_FOLLOWS],
        ["chain", CHAIN, letters, follows],
        ["mixed", mixed, mixedLetters, follows],
        ["fans", fans, mixedLetters, follows],
      ] as const) {
        for (const width of [480, 740, 1200]) {
          const room = cycleMapRoom(width, size, true);
          const { bands, scale } = fitCycleMap(sources, sketches, line, room, size);
          bands.forEach((band, i) => {
            const layout = layoutCycleMap(sealCycleMap(band.sources, band.sketches, line, band.carried).entries, { room, size: scale });
            const plane = cycleMapGeometry(layout, scale);
            const own = layout.nodes.filter((node) => node.ref !== true).map((node) => node.n);
            for (const step of [1, 3]) {
              own.forEach((_, k) => {
                const marks = [own[k], own[k + step], own[k + step * 2]].filter((n): n is number => n !== undefined);
                if (marks.length < 2) return;
                const opening = marks.map((n, j) => ({ n, width: 340, height: HEIGHTS[j]! }));
                const spread = spreadCycleMap(layout, scale, opening.map((_, j) => opening.slice(0, j + 1)), room.width)!;
                several.push({ why: `${name}, ${size}, ${width} px, band ${i}, marks ${marks}`, marks, room: room.width, layout, scale, plane, spread });
              });
            }
          });
        }
      }
    }

    it("covers marks in one column, in one block and in columns of their own", () => {
      const seats = several.map(({ layout, marks }) => marks.map((n) => layout.nodes.find((node) => node.n === n)!));
      expect(seats.some(([a, b]) => a!.col === b!.col && a!.slot === undefined && b!.slot === undefined)).toBe(true);
      expect(seats.some(([a, b]) => a!.col !== b!.col)).toBe(true);
      const blocks = several.flatMap(({ layout, marks }) => layout.blocks.filter((b) => marks.filter((n) => b.members.includes(n)).length > 1));
      expect(blocks.length).toBeGreaterThan(0);
    });

    it("opens each to its own height, and the answer does not hang on the order they were opened", () => {
      for (const { spread, plane, layout, scale, marks, room, why } of several) {
        marks.forEach((n, j) => expect(at(spread.open, n).height, why).toBe(HEIGHTS[j]!));
        const back = marks.map((n, j) => ({ n, width: 340, height: HEIGHTS[j]! })).reverse();
        const other = spreadCycleMap(layout, scale, [back], room)!;
        expect(other.open.boxes, why).toEqual(spread.open.boxes);
        expect(cycleMapBetween(spread, marks.map(() => 0)), why).toEqual(plane);
      }
    });

    it("overlaps nothing and stays within the band and its blocks, however far each has grown", () => {
      for (const { spread, room, marks, why } of several) {
        for (const growth of GROWTHS) {
          const now = cycleMapBetween(spread, growth.slice(0, marks.length));
          const bad = `${why} at ${growth}`;
          expect(now.width <= room + 1e-6 ? "" : bad).toBe("");
          now.boxes.forEach((box, i) => {
            const inside =
              box.left >= 0 && box.top >= 0 && box.left + box.width <= now.width + 1e-6 && box.top + box.height <= now.height + 1e-6;
            expect(inside ? "" : bad).toBe("");
            for (const other of now.boxes.slice(i + 1)) expect(overlap(box, other) ? `${bad}: ${box.n} on ${other.n}` : "").toBe("");
          });
          for (const block of now.blocks) {
            for (const box of now.boxes) {
              const held =
                box.left >= block.left - 1e-6 &&
                box.left + box.width <= block.left + block.width + 1e-6 &&
                box.top >= block.top - 1e-6 &&
                box.top + box.height <= block.top + block.height + 1e-6;
              expect((block.members.includes(box.n) ? held : !overlap(block, box)) ? "" : `${bad}: block`).toBe("");
            }
          }
        }
      }
    });

    it("gives marks in different columns the same width, unless a block holds one's column wider", () => {
      let shared = 0;
      for (const { spread, layout, marks, why } of several) {
        const seats = marks.map((n) => layout.nodes.find((node) => node.n === n)!);
        if (new Set(seats.map((s) => s.col)).size < 2 || seats.some((s) => layout.blocks.some((b) => b.col === s.col))) continue;
        const widths = marks.map((n) => at(spread.open, n).width);
        if (Math.max(...widths) === 340) continue;
        shared += 1;
        expect(Math.max(...widths) - Math.min(...widths), why).toBeLessThanOrEqual(1);
      }
      expect(shared).toBeGreaterThan(0);
    });

    it("moves what stands under two open marks in a column by what both gained", () => {
      let under = 0;
      for (const { spread, plane, layout, marks, why } of several) {
        const seats = marks.map((n) => layout.nodes.find((node) => node.n === n)!);
        if (seats.some((s) => layout.blocks.some((b) => b.col === s.col))) continue;
        for (const node of layout.nodes) {
          const gained = seats
            .filter((s) => s.col === node.col && s.row < node.row)
            .reduce((all, s) => all + at(spread.open, s.n).height - at(plane, s.n).height, 0);
          if (seats.filter((s) => s.col === node.col && s.row < node.row).length > 1) under += 1;
          expect(at(spread.open, node.n).top - at(plane, node.n).top, `${why}, ${node.n}`).toBe(gained);
        }
      }
      expect(under).toBeGreaterThan(0);
    });

    it("keeps every wire right-angled, on its marks and clear of the rest, and the real pen draws it", () => {
      const dir = dirname(fileURLToPath(import.meta.url));
      initSync({ module: readFileSync(join(dir, "../../../../../crates/tuggraphics-wasm/pkg/tuggraphics_wasm_bg.wasm")) });
      for (const { spread, layout, scale, marks, why } of several) {
        for (const growth of GROWTHS) {
          const now = cycleMapBetween(spread, growth.slice(0, marks.length));
          const bad = `${why} at ${growth}`;
          const out = map_wires(cycleMapWireSource(now.strokes, scale)) as MapWiresOutcome;
          expect(out.status === "invalid" ? out.errors : [], bad).toEqual([]);
          now.strokes.forEach((stroke, w) => {
            const wire = layout.wires[w]!;
            const from: Rect = wire.fromBlock === undefined ? at(now, stroke.from) : now.blocks[wire.fromBlock]!;
            const to: Rect = wire.toBlock === undefined ? at(now, stroke.to) : now.blocks[wire.toBlock]!;
            const [sx, sy] = stroke.points[0]!;
            const [ex, ey] = stroke.points[stroke.points.length - 1]!;
            expect(sx, bad).toBeCloseTo(from.left + from.width, 6);
            expect(ex, bad).toBeCloseTo(to.left - CYCLE_MAP_WIRE_GAP, 6);
            expect(sy > from.top && sy < from.top + from.height && ey > to.top && ey < to.top + to.height ? "" : bad).toBe("");
            for (const [i, [x, y]] of stroke.points.slice(0, -1).entries()) {
              const [x2, y2] = stroke.points[i + 1]!;
              expect((Math.abs(x - x2) < 1e-6 || Math.abs(y - y2) < 1e-6) && x2 >= x - 1e-6 ? "" : bad).toBe("");
              const run = { left: x, top: Math.min(y, y2), width: x2 - x, height: Math.abs(y2 - y) };
              for (const box of now.boxes) {
                if (stroke.fromAll.includes(box.n) || stroke.toAll.includes(box.n)) continue;
                expect(overlap(run, box) ? `${bad}: wire over ${box.n}` : "").toBe("");
              }
            }
          });
        }
      }
    });

    it("opens several on a shelf by the same rules", () => {
      for (const width of [480, 740, 1200]) {
        const room = cycleMapRoom(width, "titled", true);
        const { scale } = fitCycleMap(NATIVE, LETTERS, NATIVE_FOLLOWS, room, "titled");
        const shelf = cycleMapShelfGeometry(span(1, 9), room, scale);
        for (const marks of [[1, 2], [1, 5], [2, 9], [1, 4, 7]]) {
          const opening = marks.map((n, j) => ({ n, width: 340, height: HEIGHTS[j]! }));
          const spread = spreadCycleMapShelf(shelf, scale, opening.map((_, j) => opening.slice(0, j + 1)), room.width)!;
          for (const growth of GROWTHS) {
            const now = cycleMapShelfBetween(spread, growth.slice(0, marks.length));
            const bad = `${width} px, ${marks} at ${growth}`;
            expect(now.width <= room.width + 1e-6 ? "" : bad).toBe("");
            now.boxes.forEach((box, i) => {
              for (const other of now.boxes.slice(i + 1)) expect(overlap(box, other) ? bad : "").toBe("");
            });
          }
          marks.forEach((n, j) => expect(spread.open.boxes.find((b) => b.n === n)!.height).toBe(HEIGHTS[j]!));
        }
      }
    });

    it("keeps the mark opened last, and of the rest the latest that fit with it", () => {
      const fits = (marks: readonly number[]): boolean => marks.length <= 2;
      expect(cycleMapKept([1, 2, 3], fits)).toEqual([2, 3]);
      expect(cycleMapKept([1, 2], fits)).toEqual([1, 2]);
      expect(cycleMapKept([1, 2, 3], () => false)).toEqual([3]);
      // One that does not compete with the last is kept though a later one is not.
      expect(cycleMapKept([1, 2, 3], (marks) => !marks.includes(2))).toEqual([1, 3]);
    });

    it("goes along its steps by each mark's share, exact where each is open or shut", () => {
      const steps = [10, 30, 100];
      const along = (grown: number[]): number => cycleMapAlong(grown)((s) => steps[s]!);
      expect([along([0, 0]), along([1, 0]), along([1, 1])]).toEqual(steps);
      expect(along([0.5, 0])).toBe(20);
      expect(along([1, 0.5])).toBe(65);
      expect(along([0.5, 0.5])).toBe(55);
    });
  });

  it("discs that open keep room for one beside the rest, so 674 px holds seven columns where ten fit closed", () => {
    const most = (opens: boolean): number =>
      Math.max(
        ...cycleMapBands(CHAIN, letters, follows, cycleMapRoom(674, "full", opens), "full").map(
          (band) => layoutOf(band, undefined, "full").cols,
        ),
      );
    expect(most(true)).toBe(7);
    expect(most(false)).toBe(10);
    expect(measured(NATIVE, LETTERS, NATIVE_FOLLOWS, 674, "full").bands).toHaveLength(1);
  });

  it("a seal stands on the band of the first entry it heads, so its wire is drawn", () => {
    for (const cols of [2, 3, 4, 5, 6, 8]) {
      for (const band of cycleMapBands(CHAIN, letters, follows, held(cols))) {
        const sealed = sealCycleMap(band.sources, band.sketches, follows, band.carried);
        const wires = layoutCycleMap(sealed.entries).wires;
        for (const [n, letter] of sealed.letters) {
          if (band.carried.includes(letter)) continue;
          // An own seal leads somewhere on its band: an entry it heads, or the sketch that follows it.
          expect(wires.some((w) => w.from === n), `${letter} at ${cols}`).toBe(true);
        }
      }
    }
  });
});

describe("cycle-map-layout — the lineage link", () => {
  const two: CycleMapSource[] = [
    { n: 1, waits: [], from: ["A"] },
    { n: 2, waits: [1], from: ["B"] },
  ];

  it("a sketch that follows another waits on its seal, and is seated after it", () => {
    const sealed = sealCycleMap(two, ["A", "B"], new Map([["B", "A"]]));
    const sealOf = new Map([...sealed.letters].map(([n, letter]) => [letter, n]));
    const a = sealOf.get("A")!;
    const b = sealOf.get("B")!;
    expect(sealed.entries.find((e) => e.n === b)?.waits).toEqual([a]);
    expect(sealed.entries.find((e) => e.n === a)?.waits).toEqual([]);
    const layout = layoutCycleMap(sealed.entries);
    expect(waitsOf(layout, b)).toEqual([a]);
    expect(seatOf(layout, b).col).toBeGreaterThan(seatOf(layout, a).col);
  });

  it("with nothing followed the seals are as they were, and a sketch following one off the map or itself is a want of its own", () => {
    const plain = sealCycleMap(two, ["A", "B"]);
    expect(sealCycleMap(two, ["A", "B"], new Map())).toEqual(plain);
    expect(sealCycleMap(two, ["A", "B"], new Map([["B", "Z"]]))).toEqual(plain);
    expect(sealCycleMap(two, ["A", "B"], new Map([["B", "B"]]))).toEqual(plain);
  });

  it("the link runs on to the seal it joins, which stands at its column's far side", () => {
    const sealed = sealCycleMap(two, ["A", "B"], new Map([["B", "A"]]));
    const b = [...sealed.letters].find(([, letter]) => letter === "B")![0];
    for (const size of ["full", "compact"] as const) {
      const g = cycleMapGeometry(layoutCycleMap(sealed.entries), size);
      const box = g.boxes.find((x) => x.n === b)!;
      const link = g.strokes.find((s) => s.to === b)!;
      const y = box.top + box.height / 2;
      const tip = box.left - CYCLE_MAP_WIRE_GAP;
      expect(link.points[link.points.length - 1]).toEqual([tip, y]);
      // A wire into a tile ends the same gap short of its column's edge.
      const tile = g.boxes.find((x) => x.n === 2)!;
      const wire = g.strokes.find((s) => s.to === 2 && s.from === 1)!;
      expect(wire.points[wire.points.length - 1]![0]).toBe(tile.left - CYCLE_MAP_WIRE_GAP);
    }
  });

  it("stops every arrowhead clear of the chosen mark, at either size", () => {
    // The chosen ring is 1 px wide and stands 1 px out (`cycle-map.css`).
    const ringReach = 2;
    expect(CYCLE_MAP_WIRE_GAP).toBeGreaterThan(ringReach);
    for (const size of ["full", "compact"] as const) {
      const g = cycleMapGeometry(layoutCycleMap(sealCycleMap(two, ["A", "B"], new Map([["B", "A"]])).entries), size);
      for (const stroke of g.strokes) {
        const box = g.boxes.find((x) => x.n === stroke.to)!;
        const tipX = stroke.points[stroke.points.length - 1]![0];
        expect(box.left - tipX, `${size}: the head into ${stroke.to} stops short of its ring`).toBeGreaterThan(ringReach);
      }
    }
  });
});

describe("cycle-map-layout — right-angled wires", () => {
  /** The cycle "Emoji cast": sixteen arcs from sketch A, and 14 waits on 11. */
  const emoji: CycleMapSource[] = heads(1, 16, "A").map((s) => (s.n === 14 ? { ...s, waits: [11] } : s));
  /** Six marks, each wired to two of six more far down the column, so every gap's turns overlap. */
  const dense: CycleMapEntry[] = [
    ...span(1, 6).map((n) => ({ n, waits: [] })),
    ...[
      [1, 6],
      [2, 5],
      [3, 4],
      [1, 5],
      [2, 4],
      [3, 6],
    ].map((waits, i) => ({ n: 7 + i, waits })),
  ];
  const fixtures = (size: "full" | "compact"): CycleMapGeometry[] => [
    cycleMapGeometry(layoutCycleMap(sealCycleMap(EIGHT, ["A", "B"]).entries, { size }), size),
    cycleMapGeometry(layoutCycleMap(sealCycleMap(heads(1, 16, "A")).entries, { room: held(4, size), size }), size),
    cycleMapGeometry(layoutCycleMap(sealCycleMap(emoji).entries, { room: held(6, size), size }), size),
    cycleMapGeometry(layoutCycleMap(sealCycleMap(CHAIN, ["A", "B"]).entries, { size }), size),
    cycleMapGeometry(layoutCycleMap(dense, { size }), size),
  ];

  it("is drawn whole by the real diagram pen at either size", () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    initSync({ module: readFileSync(join(dir, "../../../../../crates/tuggraphics-wasm/pkg/tuggraphics_wasm_bg.wasm")) });
    for (const size of ["full", "compact"] as const) {
      for (const g of fixtures(size)) {
        // The pen refuses a route off the axes or a last run shorter than its head.
        const out = map_wires(cycleMapWireSource(g.strokes, size)) as MapWiresOutcome;
        expect(out.status === "invalid" ? out.errors : [], `${size}: every route drawn`).toEqual([]);
        if (out.status === "done") expect(out.wires).toHaveLength(g.strokes.length);
      }
    }
  });

  it("draws every wire as runs along one axis, never leftward, its last run pointing right at least a head long", () => {
    for (const size of ["full", "compact"] as const) {
      const head = CYCLE_MAP_MEASURES[size].head;
      for (const g of fixtures(size)) {
        for (const stroke of g.strokes) {
          const p = stroke.points;
          expect(p.length).toBeGreaterThanOrEqual(2);
          for (let i = 1; i < p.length; i += 1) {
            const dx = p[i]![0] - p[i - 1]![0];
            const dy = p[i]![1] - p[i - 1]![1];
            expect(dx === 0 || dy === 0, `${size}: ${stroke.from}→${stroke.to} run ${i}`).toBe(true);
            expect(dx === 0 && dy === 0).toBe(false);
            expect(dx).toBeGreaterThanOrEqual(0);
          }
          const a = p[p.length - 2]!;
          const b = p[p.length - 1]!;
          expect(b[1]).toBe(a[1]);
          expect(b[0] - a[0], `${size}: ${stroke.from}→${stroke.to} last run`).toBeGreaterThanOrEqual(head);
        }
      }
    }
  });

  it("never lets two wires from different marks turn along one stretch of lane", () => {
    for (const size of ["full", "compact"] as const) {
      for (const g of fixtures(size)) {
        const turns = g.strokes.flatMap((stroke) =>
          stroke.points.slice(1).flatMap((p, i) => {
            const q = stroke.points[i]!;
            return q[0] === p[0] ? [{ from: stroke.from, x: p[0], lo: Math.min(p[1], q[1]), hi: Math.max(p[1], q[1]) }] : [];
          }),
        );
        for (const a of turns) {
          for (const b of turns) {
            if (a === b || a.from === b.from || a.x !== b.x) continue;
            expect(a.hi < b.lo || b.hi < a.lo, `${size}: turns from ${a.from} and ${b.from} at x ${a.x}`).toBe(true);
          }
        }
      }
    }
  });

  it("seats an entry with one drawn wait on its wait's row, joined by one straight arrow", () => {
    const chain: CycleMapEntry[] = [
      { n: 1, waits: [] },
      { n: 2, waits: [] },
      { n: 3, waits: [2] },
      { n: 4, waits: [3] },
    ];
    const layout = layoutCycleMap(chain);
    expect(seatOf(layout, 3).row).toBe(seatOf(layout, 2).row);
    expect(seatOf(layout, 4).row).toBe(seatOf(layout, 2).row);
    for (const stroke of cycleMapGeometry(layout, "compact").strokes) expect(stroke.points).toHaveLength(2);
  });

  it("a wire that passes a column runs straight across the seat it holds there", () => {
    // 3 waits on 1 and on 2, two columns on; the wire from 1 holds a seat in between.
    const entries: CycleMapEntry[] = [
      { n: 1, waits: [] },
      { n: 2, waits: [] },
      { n: 5, waits: [2] },
      { n: 3, waits: [1, 5] },
    ];
    const layout = layoutCycleMap(entries);
    const wire = layout.wires.find((w) => w.from === 1)!;
    expect(wire.seats).toHaveLength(3);
    expect(wire.seats[1]!.row).toBe(wire.seats[0]!.row);
    expect(wire.lanes[0]).toBeNull();
  });

  it("draws the cycle 'Emoji cast' with 14 beside 11 on one straight arrow, and A's wires on one trunk", () => {
    for (const size of ["full", "compact"] as const) {
      const sealed = sealCycleMap(emoji);
      const layout = layoutCycleMap(sealed.entries, { room: held(6, size), size });
      expect(layout.blocks).toHaveLength(1);
      expect(layout.blocks[0]!.members).toHaveLength(14);
      // 14 stands on 11's row, in the depth column after it.
      const eleven = seatOf(layout, 11);
      const fourteen = seatOf(layout, 14);
      expect(fourteen.row).toBe(eleven.row);
      expect(fourteen.col).toBe(eleven.col + 1);
      const g = cycleMapGeometry(layout, size);
      const arrow = g.strokes.find((s) => s.from === 11 && s.to === 14)!;
      expect(arrow.points).toHaveLength(2);
      // A's two wires, to 11 and into the block, share one lane: one trunk.
      const fromA = layout.wires.filter((w) => w.from < 0);
      expect(fromA).toHaveLength(2);
      expect(fromA[0]!.lanes[0]).toBe(fromA[1]!.lanes[0]);
      const trunks = g.strokes.filter((s) => s.from < 0).map((s) => s.points[1]![0]);
      expect(new Set(trunks).size).toBe(1);
      expect(layout.gaps[0]).toBe(1);
    }
  });

  it("widens a gap by one pitch for each lane past what it holds, and draws the map that much wider", () => {
    for (const size of ["full", "compact"] as const) {
      const layout = layoutCycleMap(dense, { size });
      const holds = cycleMapGapLanes(size);
      expect(layout.gaps[0]).toBeGreaterThan(holds);
      const g = cycleMapGeometry(layout, size);
      const plain = cycleMapWidthOf(layout.cols, [], size);
      expect(g.width).toBe(plain + (layout.gaps[0]! - holds) * CYCLE_MAP_MEASURES[size].pitch);
      // The second column's tiles stand past the widened gap.
      const second = g.boxes.find((b) => b.n === 7)!;
      const d = CYCLE_MAP_MEASURES[size];
      expect(second.left).toBe(d.pad + d.colW + (layout.gaps[0]! - holds) * d.pitch);
    }
  });

  // The compact callsign's 28 px gap holds four lanes before it widens; the
  // full gap, with its larger heads and lead, holds three or more.
  it("a compact gap holds four lanes and a full gap three or more before it widens", () => {
    expect(cycleMapGapLanes("compact")).toBe(4);
    expect(cycleMapGapLanes("full")).toBeGreaterThanOrEqual(3);
  });
});

describe("cycle-map-layout — the pen draws the wires", () => {
  const chain: CycleMapSource[] = [
    { n: 1, waits: [], from: ["A"] },
    { n: 2, waits: [1], from: [] },
    { n: 3, waits: [1], from: [] },
  ];
  const g = cycleMapGeometry(layoutCycleMap(sealCycleMap(chain, ["A"], new Map()).entries), "compact");

  /** A stand-in for the engine's `map_wires`: it records what it was asked, and refuses the wires named the first time. */
  function fakeEngine(refuse: readonly number[]) {
    const asked: { scale: number; wires: { points: number[][]; dashed?: boolean }[] }[] = [];
    const mapWires = (source: string) => {
      const src = JSON.parse(source) as (typeof asked)[number];
      asked.push(src);
      const bad = asked.length === 1 ? refuse : [];
      if (bad.length > 0)
        return {
          status: "invalid" as const,
          errors: bad.map((i) => ({ path: `/wires/${i}/points/1`, message: "off the axes" })),
        };
      return {
        status: "done" as const,
        wires: src.wires.map((w) => ({
          line: `L${w.points.length}`,
          head: "H",
          width: 2 * src.scale,
          dash: w.dashed ? [6, 4] : [],
          origin: [w.points[0]![0]!, w.points[0]![1]!, 1] as [number, number, number],
        })),
      };
    };
    return { asked, mapWires };
  }

  it("asks the pen for its size's head", () => {
    expect(cycleMapWireScale("compact") * 11).toBeCloseTo(CYCLE_MAP_MEASURES.compact.head);
    expect(cycleMapWireScale("full") * 11).toBeCloseTo(CYCLE_MAP_MEASURES.full.head);
  });

  // Reversed 2026-12-15: a wire still waited on was handed to the pen dashed.
  // It is solid now, told from a met wire by its tone, so no wire asks for a dash.
  it("hands the engine each route in order, and asks for no dash", () => {
    const src = JSON.parse(cycleMapWireSource(g.strokes, "compact"));
    expect(src.scale).toBe(cycleMapWireScale("compact"));
    expect(src.wires.some((w: { dashed?: boolean }) => w.dashed !== undefined)).toBe(false);
    expect(src.wires.map((w: { points: unknown }) => w.points)).toEqual(g.strokes.map((s) => s.points));
  });

  it("draws one wire per stroke when the engine takes them all", () => {
    const { asked, mapWires } = fakeEngine([]);
    const drawn = drawCycleMapWires(mapWires, g.strokes, "compact");
    expect(asked).toHaveLength(1);
    expect(drawn).toHaveLength(g.strokes.length);
    expect(drawn.every((w) => w !== null && w.dash.length === 0)).toBe(true);
  });

  it("drops only the wire the engine refuses and draws the rest", () => {
    expect(g.strokes.length).toBeGreaterThan(1);
    const { asked, mapWires } = fakeEngine([0]);
    const drawn = drawCycleMapWires(mapWires, g.strokes, "compact");
    expect(asked).toHaveLength(2);
    expect(asked[1]!.wires).toHaveLength(g.strokes.length - 1);
    expect(drawn[0]).toBeNull();
    expect(drawn.slice(1).every((w) => w !== null)).toBe(true);
    // Each drawn wire is still its own stroke's, read back by index.
    drawn.slice(1).forEach((w, k) => expect(w!.origin.slice(0, 2)).toEqual([...g.strokes[k + 1]!.points[0]!]));
  });
});

describe("where a spike or a checklist stands", () => {
  const arc = (n: number, waits: number[] = []) => ({ n, waits, gate: false, informs: false });
  const gate = (n: number, waits: number[] = [], informs = false) => ({ n, waits, gate: true, informs });

  it("is beside the work only when nothing waits on it", () => {
    expect(placeCycleWork([gate(5), gate(1), arc(2, [1]), arc(3), gate(4, [3])]).beside).toEqual([4, 5]);
  });

  it("stays in the graph for another gate that waits on it", () => {
    expect(placeCycleWork([gate(1), gate(2, [1])]).beside).toEqual([2]);
  });

  it("gives a wait on one that informs way to its own waits, through several, each once", () => {
    const placed = placeCycleWork([arc(1), gate(2), gate(3, [1, 2], true), gate(4, [3, 1], true), arc(5, [4, 1])]);
    expect(placed.waits.get(5)).toEqual([1, 2]);
    expect(placed.beside).toEqual([3, 4]);
  });

  it("ends on a loop of ones that inform", () => {
    expect(placeCycleWork([gate(1, [2], true), gate(2, [1], true), arc(3, [1])]).waits.get(3)).toEqual([]);
  });
});

describe("the shelves of entries with no brief", () => {
  it("makes one shelf per group and one for none, each in number order, in the order of its first member", () => {
    const shelves = cycleMapShelves([
      { n: 9, openWaits: [], group: "CSS" },
      { n: 4, openWaits: [] },
      { n: 6, openWaits: [], group: "CSS" },
      { n: 5, openWaits: [], group: "Rename stages" },
      { n: 7, openWaits: [] },
    ]);
    expect(shelves.map((s) => [s.group, s.members])).toEqual([
      [null, [4, 7]],
      ["Rename stages", [5]],
      ["CSS", [6, 9]],
    ]);
  });

  it("is in any order only while no member waits on another member", () => {
    const [free] = cycleMapShelves([
      { n: 4, openWaits: [2] },
      { n: 5, openWaits: [] },
    ]);
    expect(free!.anyOrder).toBe(true);
    const [ordered] = cycleMapShelves([
      { n: 4, openWaits: [] },
      { n: 5, openWaits: [4] },
    ]);
    expect(ordered!.anyOrder).toBe(false);
  });

  it("makes no shelf for nothing", () => {
    expect(cycleMapShelves([])).toEqual([]);
  });

  // One left edge: the heading and the marks stand where the map's first marks start, the frame hung into the pad.
  it("lays a shelf's marks at its own pitch on the map's left edge, in a frame hung into the pad, under its heading", () => {
    const d = CYCLE_MAP_MEASURES.compact;
    const p = cycleMapShelfPitch("compact");
    const g = cycleMapShelfGeometry([4, 5, 6, 7, 8], held(3), "compact");
    const top = d.pad + d.shelfHead + d.blockPad;
    const inside = d.pad;
    expect(g.boxes.map((b) => [b.n, b.left, b.top])).toEqual([
      [4, inside, top],
      [5, inside + p.colW, top],
      [6, inside + 2 * p.colW, top],
      [7, inside, top + p.rowH],
      [8, inside + p.colW, top + p.rowH],
    ]);
    expect(g.boxes.every((b) => b.width === d.tileW && b.height === d.tileH && !b.seal)).toBe(true);
    expect(g.width).toBe(d.pad * 2 + 2 * p.colW + d.tileW);
    expect(g.frame).toEqual({
      left: d.pad - d.blockPad,
      top: top - d.blockPad,
      width: 2 * p.colW + d.tileW + 2 * d.blockPad,
      height: p.rowH + d.tileH + 2 * d.blockPad,
    });
    expect(g.head.top).toBe(d.pad);
    expect(g.head.left).toBe(d.pad);
    expect(g.height).toBe(top + p.rowH + d.tileH + d.pad);
  });

  it("packs a shelf at half the map's gaps, keeping room under a row for the want bars", () => {
    for (const size of ["full", "compact"] as const) {
      const d = CYCLE_MAP_MEASURES[size];
      const p = cycleMapShelfPitch(size);
      expect(p.colW - d.tileW).toBe((d.colW - d.tileW) / 2);
      expect(p.rowH - d.tileH).toBe(Math.max(8, (d.rowH - d.tileH) / 2));
    }
  });

  it("breaks a shelf at what its room holds, and sooner where a mark needs the room to open", () => {
    // Two 196 px cards 20 px apart, and the pad either side: 436 px.
    const across = (width: number, opens: boolean, size: "full" | "titled"): number =>
      new Set(cycleMapShelfGeometry(span(1, 20), { width, opens }, size).boxes.map((b) => b.left)).size;
    expect(shelfWide(2, "titled")).toBe(436);
    expect(across(436, false, "titled")).toBe(2);
    expect(across(435, false, "titled")).toBe(1);
    expect(across(0, false, "titled")).toBe(1);
    const g = cycleMapShelfGeometry([4, 5, 6], { width: 436, opens: false }, "titled");
    expect(g.width).toBe(436);
    expect(g.boxes.map((b) => [b.left, b.top - g.boxes[0]!.top])).toEqual([[12, 0], [228, 0], [12, 52]]);
    // A 300 px mark beside one narrowed to 96 px, 20 px apart, is 440 px with the pads.
    expect(across(439, true, "titled")).toBe(1);
    expect(across(440, true, "titled")).toBe(2);
    // Discs cannot narrow: thirteen fit closed in a 647 px room, and seven beside an open one.
    expect(across(647, false, "full")).toBe(13);
    expect(across(647, true, "full")).toBe(7);
  });

  it("stands every mark on one line on a map that does not wrap", () => {
    const g = cycleMapShelfGeometry([1, 2, 3], null, "full");
    expect(new Set(g.boxes.map((b) => b.top)).size).toBe(1);
  });
});
