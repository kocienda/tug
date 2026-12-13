/**
 * cycle-map-layout.test.ts — where a cycle's entries and sketches sit on its
 * map, and how big the map is drawn.
 *
 * The layout was reviewed rendered on an eight-entry cycle, so that cycle is
 * pinned first, exactly as it was measured when the layout left the spike it
 * was drawn in. The rest pin the guarantees every host relies on: implied
 * waits are not drawn, a wire never runs through a tile it does not join, a
 * sketch's seal stands beside the entries it heads, bad input never hangs,
 * the two sizes come out at their measures, a long run wraps into rows that
 * each open with the tile they continue from, a sketch that follows another
 * is linked to it, and the selection rule is the one both hosts apply.
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { initSync, map_wires } from "../../../../../crates/tuggraphics-wasm/pkg/tuggraphics_wasm.js";
import type { MapWiresOutcome } from "@/lib/lazy/load-tuggraphics";

import {
  CYCLE_MAP_MEASURES,
  CYCLE_MAP_WIRE_GAP,
  cycleMapFans,
  cycleMapGeometry,
  cycleMapCols,
  cycleMapGapLanes,
  cycleMapRows,
  cycleMapShelfGeometry,
  cycleMapShelves,
  cycleMapWidthOf,
  cycleMapWireScale,
  cycleMapWireSource,
  drawCycleMapWires,
  entryKey,
  headsOf,
  layoutCycleMap,
  reducedWaits,
  rowSketches,
  sealCycleMap,
  sketchKey,
  runOrder,
  wrapCycleMap,
  type CycleMapEntry,
  type CycleMapGeometry,
  type CycleMapLayout,
  type CycleMapSeat,
  type CycleMapSource,
} from "@/components/tugways/cycle-surface/cycle-map-layout";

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
    const layout = layoutCycleMap(sixteen, { cols: 4 });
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

  it("changes no map whose fans hold four or fewer", () => {
    const eight = sealCycleMap(EIGHT).entries;
    expect(layoutCycleMap(eight, { cols: 10 })).toEqual(layoutCycleMap(eight));
    const four = sealCycleMap(heads(1, 4, "A")).entries;
    expect(layoutCycleMap(four, { cols: 10 })).toEqual(layoutCycleMap(four));
  });

  it("is one across and one wire when the host has no columns to spare", () => {
    const layout = layoutCycleMap(sixteen, { cols: 2 });
    expect(layout.blocks[0]).toMatchObject({ across: 1, down: 16 });
    expect(layout.spans).toEqual([1, 1]);
    expect(layout.wires).toHaveLength(1);
  });

  it("is never wider than its members", () => {
    const layout = layoutCycleMap(sealCycleMap(heads(1, 6, "A")).entries, { cols: 20 });
    expect(layout.blocks[0]).toMatchObject({ across: 6, down: 1 });
    expect(layout.cols).toBe(7);
  });

  it("draws one wire out of a block to each thing that waits on it", () => {
    const layout = layoutCycleMap(sixAndSeven, { cols: 8 });
    expect(layout.wires.map((w) => [w.from, w.to, w.fromBlock, w.toBlock])).toEqual([
      [-1, 1, undefined, 0],
      [1, 7, 0, undefined],
    ]);
    expect(seatOf(layout, 7).col).toBe(2);
    expect(layout.spans).toEqual([1, 6, 1]);
  });

  it("shares the spare columns among blocks by need", () => {
    const layout = layoutCycleMap(nineAndSix, { cols: 4 });
    expect(layout.spans).toEqual([1, 3]);
    expect(layout.blocks.map((b) => [b.members.length, b.across, b.down])).toEqual([
      [9, 3, 3],
      [6, 3, 2],
    ]);
  });

  it("gives every seat its own place, and runs every wire one depth column at a time", () => {
    const layouts = [
      layoutCycleMap(sixteen, { cols: 4 }),
      layoutCycleMap(sixteen, { cols: 2 }),
      layoutCycleMap(sealCycleMap(heads(1, 6, "A")).entries, { cols: 20 }),
      layoutCycleMap(sixAndSeven, { cols: 8 }),
      layoutCycleMap(nineAndSix, { cols: 4 }),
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
    const layout = layoutCycleMap(entries, { cols: 6 });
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
    expect(layout).toEqual({ nodes: [], wires: [], blocks: [], spans: [], cols: 0, rows: 0, gaps: [] });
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

  it("draws the eight-entry cycle at 516 × 236 full and 328 × 154 compact", () => {
    const full = cycleMapGeometry(layout, "full");
    const compact = cycleMapGeometry(layout, "compact");
    expect([full.width, full.height]).toEqual([516, 236]);
    expect([compact.width, compact.height]).toEqual([328, 154]);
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
        expect(box.height).toBe(d.tileH);
        expect(box.width).toBe(box.seal ? d.tileH : d.tileW);
        expect(box.seal).toBe(box.n < 0);
      }
    });

    it(`${size}: a seal is square and ends where its column's tiles end`, () => {
      const d = CYCLE_MAP_MEASURES[size];
      const g = cycleMapGeometry(layout, size);
      for (const box of g.boxes.filter((b) => b.seal)) {
        const col = seatOf(layout, box.n).col;
        expect(box.left + box.width).toBe(d.pad + col * d.colW + d.tileW);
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

  it("draws sixteen heads at four columns 260 × 230 compact, on one frame", () => {
    const geometry = cycleMapGeometry(layoutCycleMap(sixteen, { cols: 4 }), "compact");
    expect([geometry.width, geometry.height]).toEqual([260, 230]);
    expect(geometry.blocks).toEqual([{ members: span(1, 16), left: 71, top: 3, width: 186, height: 224 }]);
    expect(boxOf(geometry, 2).left).toBe(6 + 68 + 68);
    expect(boxOf(geometry, 4).top).toBe(6 + 38);
  });

  it("is less than half as tall as the column it replaces", () => {
    const column = cycleMapGeometry(layoutCycleMap(sixteen), "compact");
    const block = cycleMapGeometry(layoutCycleMap(sixteen, { cols: 4 }), "compact");
    expect(column.height).toBe(610);
    expect(block.height).toBeLessThan(column.height / 2);
  });

  it("keeps every box and frame inside the map, at both sizes", () => {
    for (const size of ["full", "compact"] as const) {
      for (const [entries, cols] of blocked) {
        const geometry = cycleMapGeometry(layoutCycleMap(entries, { cols }), size);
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
    const into = cycleMapGeometry(layoutCycleMap(sixteen, { cols: 4 }), "compact");
    const frame = into.blocks[0]!;
    const stroke = into.strokes[0]!;
    const tip = frame.left - CYCLE_MAP_WIRE_GAP;
    expect(stroke.points[stroke.points.length - 1]).toEqual([tip, midOf(frame)]);
    expect(stroke.toAll).toEqual(span(1, 16));
    expect(stroke.fromAll).toEqual([-1]);

    const out = cycleMapGeometry(layoutCycleMap(sixAndSeven, { cols: 8 }), "compact");
    const outFrame = out.blocks[0]!;
    const leaving = out.strokes.find((s) => s.to === 7)!;
    expect(leaving.points[0]).toEqual([outFrame.left + outFrame.width, midOf(outFrame)]);
    expect(leaving.fromAll).toEqual(span(1, 6));
    expect(leaving.toAll).toEqual([7]);
  });

  it("seats a tile after a widened column past the column's whole span", () => {
    const geometry = cycleMapGeometry(layoutCycleMap(sixAndSeven, { cols: 8 }), "compact");
    expect(boxOf(geometry, 7).left).toBe(6 + (1 + 6) * 68);
  });

  it("draws the eight-entry cycle's strokes the same with the host's columns", () => {
    const eight = sealCycleMap(EIGHT).entries;
    for (const size of ["full", "compact"] as const) {
      expect(cycleMapGeometry(layoutCycleMap(eight, { cols: 10 }), size).strokes).toEqual(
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

/** Rows cut by a count of entries: the rule the carried tiles were written under. */
const upTo =
  (n: number) =>
  (_row: readonly CycleMapSource[], count: number): boolean =>
    count <= n;

describe("cycle-map-layout — rows", () => {
  it("a host's width holds the columns a layout that wide is drawn in, and never fewer than two", () => {
    for (const size of ["full", "compact"] as const) {
      const d = CYCLE_MAP_MEASURES[size];
      // A layout of n columns is drawn this wide, and one pixel less holds one column fewer.
      const widthOf = (n: number): number => d.pad * 2 + n * d.colW - (d.colW - d.tileW);
      expect(cycleMapCols(widthOf(6), size)).toBe(6);
      expect(cycleMapCols(widthOf(6) - 1, size)).toBe(5);
      expect(cycleMapCols(0, size)).toBe(2);
    }
  });

  it("a run that fits is one row, unchanged", () => {
    expect(wrapCycleMap(CHAIN, upTo(10))).toEqual([[...CHAIN]]);
    expect(wrapCycleMap(CHAIN, upTo(40))).toEqual([[...CHAIN]]);
    expect(wrapCycleMap([], upTo(4))).toEqual([]);
  });

  it("a later row opens with the tile its run continues from, drawn again with no waits and no sketches", () => {
    const rows = wrapCycleMap(CHAIN, upTo(4));
    expect(rows.map((row) => row.map((s) => s.n))).toEqual([
      [1, 2, 3, 4],
      [4, 5, 6, 7, 8],
      [8, 9, 10],
    ]);
    expect(rows[1]![0]).toEqual({ n: 4, waits: [], from: [] });
    expect(rows[2]![0]).toEqual({ n: 8, waits: [], from: [] });
    // The wire into the row is the real one: 5 still waits on 4.
    expect(rows[1]![1]!.waits).toEqual([4]);
    const layout = layoutCycleMap(sealCycleMap(rows[1]!).entries);
    expect(waitsOf(layout, 5)).toEqual([4]);
  });

  it("an entry that continues a run drops a sketch already sealed above, and the first row keeps every sketch", () => {
    const rows = wrapCycleMap(CHAIN, upTo(4));
    expect(rows[0]!.map((s) => s.from)).toEqual([["A"], ["A"], ["A"], ["B"]]);
    expect(rows[1]!.slice(1).every((s) => s.from.length === 0)).toBe(true);
    // No seal stands on a row whose every entry only continues the run.
    expect([...sealCycleMap(rows[1]!).letters.values()]).toEqual([]);
  });

  it("a sketch first met on a later row is sealed there", () => {
    // Cut at three, the fourth entry opens the second row and is the first from B.
    const rows = wrapCycleMap(CHAIN, upTo(3));
    expect(rows[1]!.map((s) => [s.n, s.from])).toEqual([
      [3, []],
      [4, ["B"]],
      [5, []],
      [6, []],
    ]);
    expect([...sealCycleMap(rows[1]!).letters.values()]).toEqual(["B"]);
  });

  it("an entry on a later row that waits on nothing keeps its sketches, so its seal is drawn beside it", () => {
    const loose: CycleMapSource[] = [
      { n: 1, waits: [], from: ["A"] },
      { n: 2, waits: [1], from: ["A"] },
      { n: 3, waits: [], from: ["A"] },
    ];
    expect(wrapCycleMap(loose, upTo(2))[1]).toEqual([{ n: 3, waits: [], from: ["A"] }]);
  });

  it("a row carries each entry it waits on from above once, and none it holds itself", () => {
    const fan: CycleMapSource[] = [
      { n: 1, waits: [], from: [] },
      { n: 2, waits: [], from: [] },
      { n: 3, waits: [1, 2], from: [] },
      { n: 4, waits: [1, 3], from: [] },
    ];
    expect(wrapCycleMap(fan, upTo(2))[1]!.map((s) => s.n)).toEqual([1, 2, 3, 4]);
    // A wait on a number the cycle does not hold carries nothing.
    expect(wrapCycleMap([{ n: 1, waits: [9], from: [] }], upTo(2))).toEqual([[{ n: 1, waits: [9], from: [] }]]);
  });

  it("cuts in run order, so an entry added later and waited on earlier never stands ahead of its row", () => {
    // Liven's "Engine in depth": 7 was added in front of 1, and 8 between 3 and 4,
    // so the numbers are not the order of the run, 7 1 2 3 8 4 5, with 6 alone.
    const inserted: CycleMapSource[] = [
      { n: 1, waits: [7], from: ["A"] },
      { n: 2, waits: [1], from: ["A"] },
      { n: 3, waits: [2], from: ["A"] },
      { n: 4, waits: [8], from: ["A"] },
      { n: 5, waits: [4], from: ["A"] },
      { n: 6, waits: [], from: ["A"] },
      { n: 7, waits: [], from: ["A"] },
      { n: 8, waits: [3], from: ["A"] },
    ];
    expect(runOrder(inserted).map((s) => s.n)).toEqual([6, 7, 1, 2, 3, 8, 4, 5]);
    const rows = wrapCycleMap(inserted, upTo(6));
    expect(rows.map((row) => row.map((s) => s.n))).toEqual([
      [6, 7, 1, 2, 3, 8],
      [8, 4, 5],
    ]);
    // The first row draws 8 once, as itself, waiting on 3: no stand-in for a later row.
    expect(rows[0]!.find((s) => s.n === 8)!.waits).toEqual([3]);
    // 4 waits on 8 on the row above, so it heads no sketch: A's only heads are 6 and 7.
    expect(headsOf("A", rows[0]!)).toEqual([6, 7]);
    expect(rows[1]!.slice(1).every((s) => s.from.length === 0)).toBe(true);
  });

  it("leaves a run already in order as it was, and breaks a loop at its earliest entry", () => {
    expect(runOrder(CHAIN)).toEqual([...CHAIN]);
    const ring: CycleMapSource[] = [
      { n: 1, waits: [3], from: [] },
      { n: 2, waits: [1], from: [] },
      { n: 3, waits: [2], from: [] },
    ];
    expect(runOrder(ring).map((s) => s.n)).toEqual([1, 2, 3]);
  });

  it("each row seals the sketches its entries came from, and the first those no entry came from", () => {
    const rows = wrapCycleMap(CHAIN, upTo(3));
    const sketches = ["A", "B", "C"];
    expect(rowSketches(rows[0]!, true, CHAIN, sketches)).toEqual(["A", "C"]);
    expect(rowSketches(rows[1]!, false, CHAIN, sketches)).toEqual(["B"]);
    expect(rowSketches(rows[2]!, false, CHAIN, sketches)).toEqual([]);
  });
});

describe("cycle-map-layout — rows cut by columns", () => {
  const letters = ["A", "B"];
  const follows = new Map([["B", "A"]]);
  const colsOf = (row: { sources: readonly CycleMapSource[]; sketches: readonly string[] }): number =>
    layoutCycleMap(sealCycleMap(row.sources, row.sketches, follows).entries).cols;
  const linksOf = (row: { sources: readonly CycleMapSource[]; sketches: readonly string[] }): string[] => {
    const sealed = sealCycleMap(row.sources, row.sketches, follows);
    return layoutCycleMap(sealed.entries)
      .wires.filter((w) => w.from < 0 && w.to < 0)
      .map((w) => `${sealed.letters.get(w.from)}>${sealed.letters.get(w.to)}`);
  };

  it("a graph that fits the columns is one row, drawn whole, however many entries it holds", () => {
    // Six entries that wait on nothing share a column: two columns with their seal.
    const flat: CycleMapSource[] = Array.from({ length: 6 }, (_, i) => ({ n: i + 1, waits: [], from: ["A"] }));
    const rows = cycleMapRows(flat, ["A"], new Map(), 2);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.sources).toEqual(flat);
    expect(rows[0]!.carried).toEqual([]);
    // The chain of ten and its two seals is eleven columns.
    expect(cycleMapRows(CHAIN, letters, follows, 11)).toHaveLength(1);
    expect(cycleMapRows(CHAIN, letters, follows, 10).length).toBeGreaterThan(1);
  });

  it("a graph too wide is cut so no row is wider than the columns, and every entry is on one row", () => {
    for (const cols of [3, 4, 5, 6, 8]) {
      const rows = cycleMapRows(CHAIN, letters, follows, cols);
      for (const row of rows) expect(colsOf(row)).toBeLessThanOrEqual(cols);
      // Each entry appears with its waits on exactly one row; the tiles drawn again have none.
      const own = rows.flatMap((row) => row.sources.filter((s) => s.n === 1 || s.waits.length > 0).map((s) => s.n));
      expect(own).toEqual(CHAIN.map((s) => s.n));
    }
  });

  it("a row that seals a sketch whose followed sketch stands on an earlier row opens with that seal, drawn again, and the link from it", () => {
    // At four columns the first row is A and entries 1 to 3; B is first met on the second.
    const rows = cycleMapRows(CHAIN, letters, follows, 4);
    expect(rows[0]!.sources.map((s) => s.n)).toEqual([1, 2, 3]);
    expect(rows[0]!.sketches).toEqual(["A"]);
    expect(rows[0]!.carried).toEqual([]);
    expect(rows[1]!.sources.map((s) => s.n)).toEqual([3, 4, 5]);
    expect(rows[1]!.sketches).toEqual(["A", "B"]);
    expect(rows[1]!.carried).toEqual(["A"]);
    expect(linksOf(rows[1]!)).toEqual(["A>B"]);
    // The carried seal heads nothing here: the one wire out of it is the link.
    const sealed = sealCycleMap(rows[1]!.sources, rows[1]!.sketches, follows);
    const a = [...sealed.letters].find(([, letter]) => letter === "A")![0];
    expect(layoutCycleMap(sealed.entries).wires.filter((w) => w.from === a)).toHaveLength(1);
    // No later row seals anything, so none carries a seal.
    for (const row of rows.slice(2)) expect(row.sketches).toEqual([]);
  });

  it("each sketch is sealed in its own right once, so a seal drawn again is never a second count", () => {
    for (const cols of [3, 4, 5, 6, 8]) {
      const rows = cycleMapRows(CHAIN, letters, follows, cols);
      const own = rows.flatMap((row) => row.sketches.filter((letter) => !row.carried.includes(letter)));
      expect(own.sort()).toEqual(["A", "B"]);
    }
  });

  it("a row carries the whole line back to a sketch on it, so every seal but a want's has a link into it", () => {
    // A, then B following A, then C following B: C is first met on the eighth entry.
    const line: CycleMapSource[] = CHAIN.map((s) => ({ ...s, from: [s.n === 8 ? "C" : s.n === 4 ? "B" : "A"] }));
    const lineFollows = new Map([
      ["B", "A"],
      ["C", "B"],
    ]);
    let twoDeep = false;
    for (const cols of [3, 4, 5, 6, 8]) {
      for (const row of cycleMapRows(line, ["A", "B", "C"], lineFollows, cols)) {
        const sealed = sealCycleMap(row.sources, row.sketches, lineFollows);
        const sealOf = new Map([...sealed.letters].map(([n, letter]) => [letter, n]));
        const links = layoutCycleMap(sealed.entries).wires.filter((w) => w.from < 0 && w.to < 0);
        for (const letter of row.sketches) {
          const linked = links.some((w) => w.to === sealOf.get(letter));
          expect(linked).toBe(letter !== "A");
        }
        if (row.carried.length > 1) twoDeep = true;
      }
    }
    // Some width seals C on a row that holds neither B nor A.
    expect(twoDeep).toBe(true);
  });

  it("a wrapped map at either size is no wider than the host it was cut for", () => {
    for (const size of ["full", "compact"] as const) {
      // From the width three full-size columns take, up: narrower than that the two-column floor decides.
      for (const width of [300, 420, 640]) {
        const cols = cycleMapCols(width, size);
        for (const row of cycleMapRows(CHAIN, letters, follows, cols, size)) {
          const sealed = sealCycleMap(row.sources, row.sketches, follows);
          expect(cycleMapGeometry(layoutCycleMap(sealed.entries, { size }), size).width).toBeLessThanOrEqual(width);
        }
      }
    }
  });

  // The chain, then twelve heads of a third sketch: a row with a long graph and a fan beside it.
  const mixed: CycleMapSource[] = [...CHAIN, ...heads(11, 12, "C")];
  const mixedLetters = ["A", "B", "C"];
  /** A row's drawn width laid out with the host's columns, its gaps widened, against those columns' width. */
  const blockedFits = (row: { sources: readonly CycleMapSource[]; sketches: readonly string[] }, cols: number) => {
    const layout = layoutCycleMap(sealCycleMap(row.sources, row.sketches, follows).entries, { cols });
    return cycleMapWidthOf(layout.cols, layout.gaps, "compact") <= cycleMapWidthOf(cols, [], "compact");
  };

  it("a fan whose graph fits is one row at every width, blocked or not", () => {
    const sixteen = heads(1, 16, "A");
    for (let cols = 2; cols <= 8; cols += 1) {
      const rows = cycleMapRows(sixteen, ["A"], new Map(), cols);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.sources).toEqual(sixteen);
    }
  });

  it("no row laid out with the host's columns is wider than them, a block widened in it", () => {
    for (const [sources, sketches] of [
      [CHAIN, letters],
      [mixed, mixedLetters],
    ] as const) {
      for (const cols of [3, 4, 5, 6, 8]) {
        for (const row of cycleMapRows(sources, sketches, follows, cols)) {
          expect(blockedFits(row, cols)).toBe(true);
        }
      }
    }
    // The fixture does draw a block somewhere, or the check above proves nothing about blocks.
    const rows = cycleMapRows(mixed, mixedLetters, follows, 6);
    const blocks = rows.flatMap(
      (row) => layoutCycleMap(sealCycleMap(row.sources, row.sketches, follows).entries, { cols: 6 }).blocks,
    );
    expect(blocks.length).toBeGreaterThan(0);
  });

  it("a wrapped map with blocks at either size is no wider than the host it was cut for", () => {
    for (const size of ["full", "compact"] as const) {
      for (const width of [300, 420, 640]) {
        const cols = cycleMapCols(width, size);
        for (const row of cycleMapRows(mixed, mixedLetters, follows, cols, size)) {
          const sealed = sealCycleMap(row.sources, row.sketches, follows);
          expect(cycleMapGeometry(layoutCycleMap(sealed.entries, { cols, size }), size).width).toBeLessThanOrEqual(width);
        }
      }
    }
  });

  it("a fan the cut falls inside is two fans, each its own row's block", () => {
    const chainB: CycleMapSource[] = Array.from({ length: 6 }, (_, i) => ({
      n: 7 + i,
      waits: i === 0 ? [] : [6 + i],
      from: ["B"],
    }));
    const split: CycleMapSource[] = [...heads(1, 6, "A"), ...chainB, ...heads(13, 6, "A")];
    const sketches = ["A", "B"];
    expect(cycleMapFans(sealCycleMap(split).entries)).toEqual([[...span(1, 6), ...span(13, 18)]]);
    const rows = cycleMapRows(split, sketches, new Map(), 4);
    expect(rows.map((row) => row.sources.map((s) => s.n))).toEqual([span(1, 9), [9, ...span(10, 18)]]);
    const fansOf = (row: (typeof rows)[number]) => cycleMapFans(sealCycleMap(row.sources, row.sketches).entries);
    expect(fansOf(rows[0]!)).toEqual([span(1, 6)]);
    expect(fansOf(rows[1]!)).toEqual([span(13, 18)]);
    for (const row of rows) {
      const layout = layoutCycleMap(sealCycleMap(row.sources, row.sketches).entries, { cols: 4 });
      expect(layout.blocks).toHaveLength(1);
      expect(layout.cols).toBeLessThanOrEqual(4);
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
    cycleMapGeometry(layoutCycleMap(sealCycleMap(heads(1, 16, "A")).entries, { cols: 4, size }), size),
    cycleMapGeometry(layoutCycleMap(sealCycleMap(emoji).entries, { cols: 6, size }), size),
    cycleMapGeometry(layoutCycleMap(sealCycleMap(CHAIN, ["A", "B"]).entries, { size }), size),
    cycleMapGeometry(layoutCycleMap(dense, { size }), size),
  ];

  it("is drawn whole by the real diagram pen at either size", () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    initSync({ module: readFileSync(join(dir, "../../../../../crates/tuggraphics-wasm/pkg/tuggraphics_wasm_bg.wasm")) });
    for (const size of ["full", "compact"] as const) {
      for (const g of fixtures(size)) {
        // Waiting and solid alike: the pen refuses a route off the axes or a last run shorter than its head.
        for (const dashed of [true, false]) {
          const out = map_wires(cycleMapWireSource(g.strokes, g.strokes.map(() => dashed), size)) as MapWiresOutcome;
          expect(out.status === "invalid" ? out.errors : [], `${size}: every route drawn`).toEqual([]);
          if (out.status === "done") expect(out.wires).toHaveLength(g.strokes.length);
        }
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
      const layout = layoutCycleMap(sealed.entries, { cols: 6, size });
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

  it("a gap at either size holds about three lanes or more before it widens", () => {
    expect(cycleMapGapLanes("compact")).toBe(3);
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
    const asked: { scale: number; wires: { points: number[][]; dashed: boolean }[] }[] = [];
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

  it("hands the engine each route in order, dashed where it is still waited on", () => {
    const dashed = g.strokes.map((_, i) => i % 2 === 0);
    const src = JSON.parse(cycleMapWireSource(g.strokes, dashed, "compact"));
    expect(src.scale).toBe(cycleMapWireScale("compact"));
    expect(src.wires.map((w: { dashed: boolean }) => w.dashed)).toEqual(dashed);
    expect(src.wires.map((w: { points: unknown }) => w.points)).toEqual(g.strokes.map((s) => s.points));
  });

  it("draws one wire per stroke when the engine takes them all", () => {
    const { asked, mapWires } = fakeEngine([]);
    const drawn = drawCycleMapWires(mapWires, g.strokes, g.strokes.map(() => true), "compact");
    expect(asked).toHaveLength(1);
    expect(drawn).toHaveLength(g.strokes.length);
    expect(drawn.every((w) => w !== null && w.dash.length === 2)).toBe(true);
  });

  it("drops only the wire the engine refuses and draws the rest", () => {
    expect(g.strokes.length).toBeGreaterThan(1);
    const { asked, mapWires } = fakeEngine([0]);
    const drawn = drawCycleMapWires(mapWires, g.strokes, g.strokes.map(() => false), "compact");
    expect(asked).toHaveLength(2);
    expect(asked[1]!.wires).toHaveLength(g.strokes.length - 1);
    expect(drawn[0]).toBeNull();
    expect(drawn.slice(1).every((w) => w !== null)).toBe(true);
    // Each drawn wire is still its own stroke's, read back by index.
    drawn.slice(1).forEach((w, k) => expect(w!.origin.slice(0, 2)).toEqual([...g.strokes[k + 1]!.points[0]!]));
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

  it("lays a shelf's marks on the host's columns at the map's pitch, under its heading, on a block's frame", () => {
    const d = CYCLE_MAP_MEASURES.compact;
    const g = cycleMapShelfGeometry([4, 5, 6, 7, 8], 3, "compact");
    const top = d.pad + d.shelfHead + d.blockPad;
    expect(g.boxes.map((b) => [b.n, b.left, b.top])).toEqual([
      [4, d.pad, top],
      [5, d.pad + d.colW, top],
      [6, d.pad + 2 * d.colW, top],
      [7, d.pad, top + d.rowH],
      [8, d.pad + d.colW, top + d.rowH],
    ]);
    expect(g.boxes.every((b) => b.width === d.tileW && b.height === d.tileH && !b.seal)).toBe(true);
    expect(g.width).toBe(cycleMapWidthOf(3, [], "compact"));
    expect(g.frame).toEqual({
      left: d.pad - d.blockPad,
      top: top - d.blockPad,
      width: 2 * d.colW + d.tileW + 2 * d.blockPad,
      height: d.rowH + d.tileH + 2 * d.blockPad,
    });
    expect(g.head.top).toBe(d.pad);
    expect(g.height).toBe(top + d.rowH + d.tileH + d.pad);
  });

  it("stands every mark on one line on a map that does not wrap", () => {
    const g = cycleMapShelfGeometry([1, 2, 3], null, "full");
    expect(new Set(g.boxes.map((b) => b.top)).size).toBe(1);
  });
});
