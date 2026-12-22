/**
 * cycle-map-layout.test.ts — where a cycle's entries and sketches sit on its
 * map, and how big the map is drawn.
 *
 * The layout was reviewed rendered on an eight-entry cycle, so that cycle is
 * pinned first, exactly as it was measured when the layout left the spike it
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
  CYCLE_MAP_WIRE_GAP,
  cycleMapBands,
  cycleMapFans,
  cycleMapGeometry,
  cycleMapCols,
  cycleMapGapLanes,
  cycleMapPortEntry,
  cycleMapShelfAcross,
  cycleMapShelfGeometry,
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
  layoutCycleMap,
  openCycleMap,
  openCycleMapShelf,
  reducedWaits,
  sealCycleMap,
  sketchKey,
  type CycleMapBand,
  type CycleMapBox,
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
    const geometry = cycleMapGeometry(layoutCycleMap(sixteen, { cols: 4 }), "compact");
    expect([geometry.width, geometry.height]).toEqual([208, 230]);
    expect(geometry.blocks).toEqual([{ members: span(1, 16), left: 59, top: 3, width: 146, height: 224 }]);
    expect(boxOf(geometry, 2).left).toBe(6 + 56 + 56);
    expect(boxOf(geometry, 4).top).toBe(6 + 38);
  });

  // One left edge: a first-column block's tiles start where a seal would, and its frame hangs into the pad.
  it("stands a first-column block's tiles on the map's left edge, its frame hung into the pad, at both sizes", () => {
    for (const size of ["full", "compact"] as const) {
      const d = CYCLE_MAP_MEASURES[size];
      const layout = layoutCycleMap(heads(1, 16, "A"), { cols: 4 });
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
    expect(boxOf(geometry, 7).left).toBe(6 + (1 + 6) * 56);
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

/** The entries a band holds as tiles, its ports left out. */
const tilesOf = (band: CycleMapBand): number[] => band.sources.filter((s) => !isCycleMapPort(s.n)).map((s) => s.n);

describe("cycle-map-layout — the fold", () => {
  const letters = ["A", "B"];
  const follows = new Map([["B", "A"]]);
  /** A band laid out as the map draws it, with the host's columns when given. */
  const layoutOf = (band: CycleMapBand, cols?: number, size: "full" | "compact" = "compact") =>
    layoutCycleMap(sealCycleMap(band.sources, band.sketches, follows).entries, cols === undefined ? { size } : { cols, size });
  const linksOf = (band: CycleMapBand): string[] => {
    const sealed = sealCycleMap(band.sources, band.sketches, follows);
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
    expect(cycleMapBands(five, ["A"], new Map(), cycleMapCols(600, "full"), "full")).toHaveLength(1);
  });

  it("a graph that fits the columns is one band, drawn whole, however many entries it holds", () => {
    // Six entries that wait on nothing share a column: two columns with their seal.
    const flat: CycleMapSource[] = Array.from({ length: 6 }, (_, i) => ({ n: i + 1, waits: [], from: ["A"] }));
    const bands = cycleMapBands(flat, ["A"], new Map(), 2);
    expect(bands).toHaveLength(1);
    expect(bands[0]!.sources).toEqual(flat);
    expect(bands[0]!.ports).toEqual([]);
    expect(bands[0]!.carried).toEqual([]);
    // The chain of ten and its two seals is eleven columns.
    expect(cycleMapBands(CHAIN, letters, follows, 11)).toHaveLength(1);
    expect(cycleMapBands(CHAIN, letters, follows, 10).length).toBeGreaterThan(1);
    // A map that does not fold is one band of everything, as given.
    expect(cycleMapBands(CHAIN, letters, follows, null)).toEqual([
      { sources: CHAIN, sketches: letters, carried: [], ports: [], exits: new Map() },
    ]);
  });

  it("every entry has exactly one tile, on one band, at every width", () => {
    for (const [sources, sketches] of [
      [CHAIN, letters],
      [mixed, mixedLetters],
    ] as const) {
      for (const cols of [2, 3, 4, 5, 6, 8]) {
        const tiles = cycleMapBands(sources, sketches, follows, cols).flatMap(tilesOf);
        expect(tiles.sort((a, b) => a - b)).toEqual(sources.map((s) => s.n).sort((a, b) => a - b));
      }
    }
  });

  it("folds the chain at four columns into bands joined by ports, the entry each stands for an exit above", () => {
    const bands = cycleMapBands(CHAIN, letters, follows, 4);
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
    for (const band of cycleMapBands(CHAIN, letters, follows, 4).slice(1)) {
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

  /** Research bench (`a65e30f4`) as recorded on 2026-12-15, less its unbriefed entries. */
  const bench: CycleMapSource[] = [
    [1, []], [2, [1]], [3, [2]], [4, []], [5, [3, 4]], [6, [3, 4]], [7, [3, 4]], [8, [3, 4]], [9, []], [10, []],
    [11, []], [12, []], [13, []], [14, [13]], [15, [8, 10]], [16, [8, 9]], [17, [8, 11, 12]], [18, [8, 14]],
  ].map(([n, waits]) => ({ n: n as number, waits: waits as number[], from: ["A"] }));
  bench.push({ n: 23, waits: [], from: ["B"] }, { n: 24, waits: [13, 23], from: ["B"] });
  const benchJoined = new Set([1, 4, 9, 10, 23]);

  it("a port stands in the column just before the first entry on its band that waits on it", () => {
    const cases: [readonly CycleMapSource[], readonly string[], "full" | "compact"][] = [
      [CHAIN, letters, "compact"],
      [mixed, mixedLetters, "compact"],
      [bench, letters, "full"],
    ];
    let seen = 0;
    for (const [sources, sketches, size] of cases) {
      for (const cols of [2, 3, 4, 5, 6]) {
        for (const band of cycleMapBands(sources, sketches, follows, cols, size)) {
          const layout = layoutOf(band, cols, size);
          const colOf = new Map(layout.nodes.map((node) => [node.n, node.col]));
          for (const port of band.ports) {
            const readers = band.sources.filter((s) => s.waits.includes(CYCLE_MAP_PORT + port)).map((s) => colOf.get(s.n)!);
            expect(colOf.get(CYCLE_MAP_PORT + port)).toBe(Math.min(...readers) - 1);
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
    const bands = cycleMapBands(bench, letters, follows, cols, "full");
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
    for (const band of cycleMapBands(bench, letters, follows, now, "full")) {
      const g = cycleMapGeometry(layoutOf(band, now, "full"), "full");
      const bottom = Math.max(...g.boxes.map((box) => box.top + box.height));
      for (const stroke of g.strokes) {
        for (const [, y] of stroke.points) expect(y).toBeLessThanOrEqual(bottom);
      }
    }
  });

  it("each entry with a wire still waited on has one tint for the whole map, never a want's", () => {
    const bands = cycleMapBands(bench, letters, follows, cycleMapCols(400, "full"), "full");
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
        const bands = cycleMapBands(sources, sketches, follows, cols);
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
          for (const band of cycleMapBands(sources, sketches, follows, cols, size)) {
            expect(cycleMapGeometry(layoutOf(band, cols, size), size).width).toBeLessThanOrEqual(width);
          }
        }
      }
    }
    // The fixture does draw a block somewhere, or the check above proves nothing about blocks.
    const blocks = cycleMapBands(mixed, mixedLetters, follows, 6).flatMap((band) => layoutOf(band, 6).blocks);
    expect(blocks.length).toBeGreaterThan(0);
  });

  it("a fan stands whole on one band, since the fold is cut before a block widens", () => {
    const sixteen = heads(1, 16, "A");
    for (let cols = 2; cols <= 8; cols += 1) {
      const bands = cycleMapBands(sixteen, ["A"], new Map(), cols);
      expect(bands).toHaveLength(1);
      expect(bands[0]!.sources).toEqual(sixteen);
    }
    for (const cols of [3, 4, 5, 6]) {
      const bands = cycleMapBands(mixed, mixedLetters, follows, cols);
      for (const fan of cycleMapFans(sealCycleMap(mixed, mixedLetters, follows).entries)) {
        expect(new Set(fan.map((n) => bands.findIndex((b) => tilesOf(b).includes(n)))).size).toBe(1);
      }
    }
  });

  it("a band that seals a sketch whose followed sketch stands on an earlier band opens with that seal, drawn again, and the link from it", () => {
    // At four columns the first band is A and entries 1 to 3; B is first met on the second.
    const bands = cycleMapBands(CHAIN, letters, follows, 4);
    expect(bands[0]!.sketches).toEqual(["A"]);
    expect(bands[0]!.carried).toEqual([]);
    expect(bands[1]!.sketches).toEqual(["A", "B"]);
    expect(bands[1]!.carried).toEqual(["A"]);
    expect(linksOf(bands[1]!)).toEqual(["A>B"]);
    // The carried seal heads nothing here: the one wire out of it is the link.
    const sealed = sealCycleMap(bands[1]!.sources, bands[1]!.sketches, follows);
    const a = [...sealed.letters].find(([, letter]) => letter === "A")![0];
    expect(layoutCycleMap(sealed.entries).wires.filter((w) => w.from === a)).toHaveLength(1);
    // No later band seals anything, so none carries a seal.
    for (const band of bands.slice(2)) expect(band.sketches).toEqual([]);
  });

  it("each sketch is sealed in its own right once, so a seal drawn again is never a second count", () => {
    for (const cols of [2, 3, 4, 5, 6, 8]) {
      const bands = cycleMapBands(CHAIN, letters, follows, cols);
      const own = bands.flatMap((band) => band.sketches.filter((letter) => !band.carried.includes(letter)));
      expect(own.sort()).toEqual(["A", "B"]);
    }
  });

  it("a band carries the whole line back to a sketch on it, so every seal but a want's has a link into it", () => {
    // A, then B following A, then C following B: C is first met on the eighth entry.
    const line: CycleMapSource[] = CHAIN.map((s) => ({ ...s, from: [s.n === 8 ? "C" : s.n === 4 ? "B" : "A"] }));
    const lineFollows = new Map([
      ["B", "A"],
      ["C", "B"],
    ]);
    let twoDeep = false;
    for (const cols of [3, 4, 5, 6, 8]) {
      for (const band of cycleMapBands(line, ["A", "B", "C"], lineFollows, cols)) {
        const sealed = sealCycleMap(band.sources, band.sketches, lineFollows);
        const sealOf = new Map([...sealed.letters].map(([n, letter]) => [letter, n]));
        const links = layoutCycleMap(sealed.entries).wires.filter((w) => w.from < 0 && w.to < 0);
        for (const letter of band.sketches) {
          const linked = links.some((w) => w.to === sealOf.get(letter));
          expect(linked).toBe(letter !== "A");
        }
        if (band.carried.length > 1) twoDeep = true;
      }
    }
    // Some width seals C on a band that holds neither B nor A.
    expect(twoDeep).toBe(true);
  });

  it("a seal stands on the band of the first entry it heads, so its wire is drawn", () => {
    for (const cols of [2, 3, 4, 5, 6, 8]) {
      for (const band of cycleMapBands(CHAIN, letters, follows, cols)) {
        const sealed = sealCycleMap(band.sources, band.sketches, follows);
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
    const g = cycleMapShelfGeometry([4, 5, 6, 7, 8], 3, "compact");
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

  it("breaks a panning map's shelf at what its host shows, not at the graph's width", () => {
    // Two 196 px cards 20 px apart, and the pad either side: 436 px.
    expect(cycleMapShelfAcross(436, "titled")).toBe(2);
    expect(cycleMapShelfAcross(435, "titled")).toBe(1);
    expect(cycleMapShelfAcross(0, "titled")).toBe(1);
    const g = cycleMapShelfGeometry([4, 5, 6], null, "titled", cycleMapShelfAcross(436, "titled"));
    expect(g.width).toBe(436);
    expect(g.boxes.map((b) => [b.left, b.top - g.boxes[0]!.top])).toEqual([[12, 0], [228, 0], [12, 52]]);
  });

  it("stands every mark on one line on a map that does not wrap", () => {
    const g = cycleMapShelfGeometry([1, 2, 3], null, "full");
    expect(new Set(g.boxes.map((b) => b.top)).size).toBe(1);
  });
});

describe("cycle-map-layout — a mark opened in place", () => {
  const WIDE = 340;
  const TALL = 500;
  const GROWTH = [0.01, 0.3, 0.5, 0.99, 1];
  const chainLetters = ["A", "B"];
  const chainFollows = new Map([["B", "A"]]);
  // Nine heads and what waits on them, with a tile under the block in its column.
  const fan: readonly CycleMapSource[] = [
    ...heads(1, 9, "A"),
    { n: 10, waits: span(1, 9), from: ["A"] },
    { n: 11, waits: [], from: ["B"] },
    { n: 12, waits: [10, 11], from: ["B"] },
  ];
  const plane = (
    sources: readonly CycleMapSource[],
    size: "full" | "titled",
    cols?: number,
    sketches?: readonly string[],
    follows?: ReadonlyMap<string, string>,
  ): CycleMapGeometry =>
    cycleMapGeometry(
      layoutCycleMap(sealCycleMap(sources, sketches, follows).entries, cols === undefined ? { size } : { cols, size }),
      size,
    );
  const folded = cycleMapBands(CHAIN, chainLetters, chainFollows, 4, "full");
  const planes: ReadonlyArray<readonly [string, CycleMapGeometry]> = [
    ["eight entries, titled", plane(EIGHT, "titled")],
    ["eight entries, discs", plane(EIGHT, "full")],
    ["a block, discs", plane(fan, "full", 7)],
    ["a block one across, discs", plane(fan, "full", 4)],
    ...folded.map(
      (band, i) =>
        [`band ${i} of a folded chain`, plane(band.sources, "full", 4, band.sketches, chainFollows)] as const,
    ),
  ];
  const at = (g: { boxes: readonly CycleMapBox[] }, n: number): CycleMapBox => g.boxes.find((b) => b.n === n)!;
  const open = (g: CycleMapGeometry, n: number, grown: number): CycleMapGeometry =>
    openCycleMap(g, { n, width: WIDE, height: TALL, grown });
  type Rect = { left: number; top: number; width: number; height: number };
  const overlap = (a: Rect, b: Rect): boolean =>
    a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
  const holds = (outer: Rect, inner: Rect): boolean =>
    outer.left <= inner.left &&
    outer.top <= inner.top &&
    outer.left + outer.width >= inner.left + inner.width &&
    outer.top + outer.height >= inner.top + inner.height;
  /** Every mark of every plane, opened to every growth. */
  const each = (check: (was: CycleMapGeometry, now: CycleMapGeometry, n: number, grown: number, at: string) => void): void => {
    for (const [name, was] of planes) {
      for (const { n } of was.boxes) {
        for (const grown of GROWTH) check(was, open(was, n, grown), n, grown, `${name}, mark ${n} at ${grown}`);
      }
    }
  };

  it("covers blocks, ports and exits", () => {
    expect(planes.filter(([, g]) => g.blocks.length > 0)).toHaveLength(2);
    expect(planes.some(([, g]) => g.boxes.some((b) => isCycleMapPort(b.n)))).toBe(true);
    expect(folded.some((band) => band.exits.size > 0)).toBe(true);
  });

  it("moves nothing at zero growth, with nothing open, or with a mark that is not here", () => {
    for (const [, g] of planes) {
      for (const { n } of g.boxes) expect(open(g, n, 0)).toBe(g);
      expect(openCycleMap(g, null)).toBe(g);
      expect(open(g, 999, 1)).toBe(g);
    }
  });

  it("grows the mark from its top-left corner to its open size, and holds growth to its ends", () => {
    each((was, now, n, grown) => {
      const a = at(was, n);
      const b = at(now, n);
      expect([b.left, b.top]).toEqual([a.left, a.top]);
      expect(b.width).toBeCloseTo(a.width + (WIDE - a.width) * grown, 6);
      expect(b.height).toBeCloseTo(a.height + (TALL - a.height) * grown, 6);
    });
    const g = planes[0]![1];
    expect(open(g, 4, 1.2)).toEqual(open(g, 4, 1));
    expect(open(g, 4, -0.2)).toBe(g);
  });

  it("never shrinks a mark that is already wider or taller than it opens to", () => {
    const g = plane(EIGHT, "titled");
    const box = at(openCycleMap(g, { n: 4, width: 100, height: 200, grown: 1 }), 4);
    expect([box.width, box.height]).toEqual([196, 200]);
  });

  it("moves marks to the right and below by exactly the gain, and no other mark", () => {
    each((was, now, n) => {
      const a = at(was, n);
      const dx = at(now, n).width - a.width;
      const dy = at(now, n).height - a.height;
      for (const before of was.boxes) {
        if (before.n === n) continue;
        const after = at(now, before.n);
        expect(after.left).toBe(before.left + (before.left > a.left ? dx : 0));
        expect(after.top).toBe(before.top + (before.top > a.top ? dy : 0));
        expect([after.width, after.height]).toEqual([before.width, before.height]);
      }
      expect([now.width, now.height]).toEqual([was.width + dx, was.height + dy]);
    });
  });

  it("overlaps no two marks at any growth, and keeps every one on the map", () => {
    each((_was, now, _n, _grown, where) => {
      const map = { left: 0, top: 0, width: now.width, height: now.height };
      now.boxes.forEach((box, i) => {
        expect(holds(map, box) ? "" : where).toBe("");
        for (const other of now.boxes.slice(i + 1)) expect(overlap(box, other) ? where : "").toBe("");
      });
    });
  });

  it("frames a block's marks as closely as before, and no other mark", () => {
    each((_was, now, _n, _grown, where) => {
      for (const block of now.blocks) {
        const members = now.boxes.filter((b) => block.members.includes(b.n));
        const pad = CYCLE_MAP_MEASURES.full.blockPad;
        expect(block.left).toBeCloseTo(Math.min(...members.map((b) => b.left)) - pad, 6);
        expect(block.top).toBeCloseTo(Math.min(...members.map((b) => b.top)) - pad, 6);
        expect(block.left + block.width).toBeCloseTo(Math.max(...members.map((b) => b.left + b.width)) + pad, 6);
        expect(block.top + block.height).toBeCloseTo(Math.max(...members.map((b) => b.top + b.height)) + pad, 6);
        for (const box of now.boxes) {
          if (!block.members.includes(box.n)) expect(overlap(block, box) ? where : "").toBe("");
        }
      }
    });
  });

  it("keeps every wire right-angled and running right, its ends on its marks and clear of the rest", () => {
    each((_was, now, _n, _grown, where) => {
      const endOf = (n: number, all: readonly number[]): Rect =>
        all.length > 1 ? now.blocks.find((b) => b.members.includes(n))! : at(now, n);
      for (const stroke of now.strokes) {
        const from = endOf(stroke.from, stroke.fromAll);
        const to = endOf(stroke.to, stroke.toAll);
        const [sx, sy] = stroke.points[0]!;
        const [ex, ey] = stroke.points[stroke.points.length - 1]!;
        expect(sx).toBeCloseTo(from.left + from.width, 6);
        expect(ex).toBeCloseTo(to.left - CYCLE_MAP_WIRE_GAP, 6);
        expect(sy > from.top && sy < from.top + from.height ? "" : where).toBe("");
        expect(ey > to.top && ey < to.top + to.height ? "" : where).toBe("");
        for (const [i, [x, y]] of stroke.points.slice(0, -1).entries()) {
          const [x2, y2] = stroke.points[i + 1]!;
          expect((x === x2 || y === y2) && x2 >= x ? "" : where).toBe("");
          const run = { left: x, top: Math.min(y, y2), width: x2 - x, height: Math.abs(y2 - y) };
          for (const box of now.boxes) {
            if (stroke.fromAll.includes(box.n) || stroke.toAll.includes(box.n)) continue;
            expect(overlap(run, box) ? where : "").toBe("");
          }
        }
      }
    });
  });

  it("meets an opened mark where its wires met it closed, beside its disc", () => {
    const g = plane(EIGHT, "titled");
    const mid = at(g, 4).top + 22;
    const now = open(g, 4, 1);
    for (const s of now.strokes.filter((s) => s.from === 4)) expect(s.points[0]).toEqual([at(g, 4).left + WIDE, mid]);
    for (const s of now.strokes.filter((s) => s.to === 4)) expect(s.points[s.points.length - 1]![1]).toBe(mid);
  });

  it("keeps an exit mark's room clear beside its tile", () => {
    for (const [i, band] of folded.entries()) {
      const g = planes.find(([name]) => name === `band ${i} of a folded chain`)![1];
      for (const { n } of g.boxes) {
        for (const grown of GROWTH) {
          const now = open(g, n, grown);
          for (const exit of band.exits.keys()) {
            const tile = at(now, exit);
            const room = { left: tile.left + tile.width, top: tile.top, width: CYCLE_MAP_EXIT_REACH, height: tile.height + 8 };
            for (const box of now.boxes) if (box.n !== exit) expect(overlap(room, box)).toBe(false);
          }
        }
      }
    }
  });

  it("opens a mark on a shelf by the same rule: its neighbours move by the gain, the heading stays, the frame holds them", () => {
    for (const size of ["full", "titled"] as const) {
      const pad = CYCLE_MAP_MEASURES[size].blockPad;
      const shelf = cycleMapShelfGeometry([4, 5, 6, 7, 8], null, size, 2);
      for (const { n } of shelf.boxes) {
        expect(openCycleMapShelf(shelf, { n, width: WIDE, height: TALL, grown: 0 })).toBe(shelf);
        for (const grown of GROWTH) {
          const now = openCycleMapShelf(shelf, { n, width: WIDE, height: TALL, grown });
          const a = at(shelf, n);
          const dx = (WIDE - a.width) * grown;
          const dy = (TALL - a.height) * grown;
          for (const before of shelf.boxes) {
            const after = at(now, before.n);
            expect(after.left).toBe(before.left + (before.left > a.left ? dx : 0));
            expect(after.top).toBe(before.top + (before.top > a.top ? dy : 0));
            for (const other of now.boxes) if (other.n !== after.n) expect(overlap(after, other)).toBe(false);
            expect(holds(now.frame, after)).toBe(true);
          }
          expect(now.head).toEqual(shelf.head);
          expect([now.width, now.height]).toEqual([shelf.width + dx, shelf.height + dy]);
          // The frame stands out by the same pad, and stays on the shelf.
          const right = Math.max(...now.boxes.map((b) => b.left + b.width));
          expect(now.frame.left + now.frame.width).toBeCloseTo(right + pad, 6);
          expect(now.frame.left + now.frame.width).toBeLessThanOrEqual(now.width);
          expect(now.frame.top + now.frame.height).toBeLessThanOrEqual(now.height);
        }
      }
    }
    const shelf = cycleMapShelfGeometry([4, 5], null, "titled", 2);
    expect(openCycleMapShelf(shelf, { n: 9, width: WIDE, height: TALL, grown: 1 })).toBe(shelf);
    expect(openCycleMapShelf(shelf, null)).toBe(shelf);
  });
});
