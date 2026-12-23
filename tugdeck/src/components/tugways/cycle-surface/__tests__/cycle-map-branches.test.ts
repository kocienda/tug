/**
 * cycle-map-branches.test.ts — a band with room to spare stands its branches
 * side by side: how many rows that saves on four real cycles, and the rules it
 * keeps on them and on cycles made at random.
 */

import { describe, expect, it } from "bun:test";

import {
  cycleMapBands,
  cycleMapGeometry,
  cycleMapRoom,
  cycleMapWidthOf,
  fitCycleMap,
  layoutCycleMap,
  measuresOf,
  sealCycleMap,
  spreadCycleMap,
  type CycleMapEntry,
  type CycleMapGeometry,
  type CycleMapLayout,
  type CycleMapRoom,
  type CycleMapScale,
  type CycleMapSize,
  type CycleMapSource,
} from "@/components/tugways/cycle-surface/cycle-map-layout";

interface Cycle {
  sources: readonly CycleMapSource[];
  sketches: readonly string[];
  follows: ReadonlyMap<string, string>;
}

const entry = (n: number, waits: readonly number[], from: string): CycleMapSource => ({ n, waits, from: [from] });
const follows = (pairs: string): ReadonlyMap<string, string> =>
  new Map(pairs.split(" ").filter((p) => p !== "").map((p): [string, string] => [p[0]!, p[1]!]));

/** Four cycles as the record held them on 2026-12-23, the ones the drawing was approved on. */
const CODEX: Cycle = {
  sources: [
    entry(1, [4], "A"),
    ...[2, 3, 4].map((n) => entry(n, [], "A")),
    entry(5, [], "B"),
    entry(6, [], "C"),
    entry(7, [], "D"),
  ],
  sketches: [..."ABCD"],
  follows: follows("BA CA DA"),
};
const DRAWING: Cycle = {
  sources: [
    ...[1, 2, 3].map((n) => entry(n, [], "A")),
    entry(4, [1], "B"),
    ...[5, 6, 8].map((n) => entry(n, [], "A")),
    entry(12, [], "C"),
    entry(13, [], "D"),
    entry(14, [], "C"),
    entry(16, [], "E"),
    entry(17, [19], "F"),
    entry(18, [], "F"),
    entry(19, [], "G"),
  ],
  sketches: [..."ABCDEFG"],
  follows: follows("BA CA DC EC FE GA"),
};
const SHOWCASE: Cycle = {
  sources: [
    entry(1, [], "A"),
    entry(2, [], "A"),
    entry(3, [1], "A"),
    entry(4, [3], "A"),
    entry(5, [4, 11], "A"),
    entry(6, [5], "A"),
    entry(7, [6], "A"),
    entry(8, [7], "A"),
    entry(9, [], "A"),
    entry(11, [1], "A"),
  ],
  sketches: ["A"],
  follows: follows(""),
};
const GROUPS = [4, 5, 6, 7, 8, 9, 10, 11, 12];
const LIBRARY: Cycle = {
  sources: [
    entry(1, [], "A"),
    entry(2, [], "A"),
    entry(3, [1], "A"),
    ...GROUPS.map((n) => entry(n, [3], "A")),
    entry(13, GROUPS, "A"),
    entry(14, [], "B"),
    entry(15, [14], "B"),
    entry(16, [15], "B"),
  ],
  sketches: ["A", "B"],
  follows: follows("BA"),
};

/** Cycles made from a fixed seed: 2 to 16 entries, 1 to 4 sketches. */
const MADE: readonly Cycle[] = (() => {
  let seed = 11;
  const below = (n: number): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return Math.floor(seed / 65536) % n;
  };
  return Array.from({ length: 120 }, (): Cycle => {
    const sketches = [..."ABCD"].slice(0, 1 + below(4));
    return {
      sources: Array.from({ length: 2 + below(15) }, (_, i) => {
        const waits = i > 0 && below(3) > 0 ? Array.from({ length: below(4) === 0 ? 2 : 1 }, () => 1 + below(i)) : [];
        return entry(i + 1, waits, sketches[below(sketches.length)]!);
      }),
      sketches,
      follows: new Map(
        sketches.slice(1).flatMap((l, i): [string, string][] => (below(2) === 1 ? [[l, sketches[below(i + 1)]!]] : [])),
      ),
    };
  });
})();
const ALL: readonly Cycle[] = [CODEX, DRAWING, SHOWCASE, LIBRARY, ...MADE];

/** Hosts from the narrowest to the widest, for the sidebar's discs and the full-size card's titled marks. */
const HOSTS: readonly { size: CycleMapSize; opens: boolean; widths: readonly number[] }[] = [
  { size: "compact", opens: false, widths: [296, 352, 428, 520, 651] },
  { size: "titled", opens: true, widths: [600, 900, 1300, 1900] },
];

interface Drawn {
  entries: readonly CycleMapEntry[];
  layout: CycleMapLayout;
  geometry: CycleMapGeometry;
}

const draw = (cycle: Cycle, room: CycleMapRoom, size: CycleMapSize): { bands: Drawn[]; scale: CycleMapScale } => {
  const { bands, scale } = fitCycleMap(cycle.sources, cycle.sketches, cycle.follows, room, size);
  return {
    scale,
    bands: bands.map((band) => {
      const { entries } = sealCycleMap(band.sources, band.sketches, cycle.follows, band.carried);
      const layout = layoutCycleMap(entries, { room, size: scale });
      return { entries, layout, geometry: cycleMapGeometry(layout, scale) };
    }),
  };
};
const heightOf = (bands: readonly Drawn[]): number => bands.reduce((sum, { geometry }) => sum + geometry.height, 0);
/** Whether a band's hub has a wire held over a row, which only side-by-side branches draw. */
const beside = (layout: CycleMapLayout): boolean => layout.wires.some((w) => w.seats.some((s) => s.over === true));

/** The sidebar's room at a card width, its gutters taken. */
const rail = (card: number): CycleMapRoom => cycleMapRoom(card - 24, "compact", false);

/** Every band of every cycle at every host, for a rule that is each band's own. */
function eachBand(check: (drawn: Drawn, room: CycleMapRoom, scale: CycleMapScale) => void): void {
  for (const { size, opens, widths } of HOSTS) {
    for (const cycle of ALL) {
      for (const width of widths) {
        const room = cycleMapRoom(width, size, opens);
        const { bands, scale } = draw(cycle, room, size);
        for (const band of bands) check(band, room, scale);
      }
    }
  }
}

describe("branches side by side", () => {
  it("takes the rows of the approved drawing, or fewer where the fold does better, at the sidebar's three widths", () => {
    const rows = (cycle: Cycle): number[][] =>
      [320, 452, 675].map((card) => draw(cycle, rail(card), "compact").bands.map(({ layout }) => layout.rows));
    expect(rows(CODEX)).toEqual([[3], [2], [1]]);
    expect(rows(DRAWING)).toEqual([[9], [6], [5]]);
    expect(rows(SHOWCASE)).toEqual([[3, 1], [2, 1], [2]]);
    expect(rows(LIBRARY)).toEqual([[2, 4], [4], [3]]);
  });

  it("never draws more bands in a wider room, nor a taller map in as many bands", () => {
    for (const { size, opens, widths } of HOSTS) {
      for (const cycle of ALL) {
        let before = { count: Infinity, height: Infinity };
        for (const width of widths) {
          const { bands } = draw(cycle, cycleMapRoom(width, size, opens), size);
          const now = { count: bands.length, height: heightOf(bands) };
          expect(now.count).toBeLessThanOrEqual(before.count);
          if (now.count === before.count) expect(now.height).toBeLessThanOrEqual(before.height);
          before = now;
        }
      }
    }
  });

  it("never costs a band: as many as the graph is cut into with its branches one under another", () => {
    for (const cycle of ALL) {
      for (const card of [320, 452, 675]) {
        const cut = cycleMapBands(cycle.sources, cycle.sketches, cycle.follows, rail(card));
        expect(draw(cycle, rail(card), "compact").bands).toHaveLength(cut.length);
      }
    }
  });

  it("stands in the room it was given", () => {
    eachBand(({ layout, geometry }, room) => {
      if (beside(layout)) expect(geometry.width).toBeLessThanOrEqual(room.width);
    });
  });

  it("keeps each branch whole, laid out as it is alone, in columns and rows of its own", () => {
    let seen = 0;
    eachBand(({ entries, layout }) => {
      if (!beside(layout) || layout.blocks.length > 0) return;
      seen += 1;
      const hub = layout.wires.find((w) => w.seats.some((s) => s.over === true))!.from;
      const at = new Map(layout.nodes.map((node) => [node.n, node]));
      const rest = entries.filter((e) => e.n !== hub);
      const group = new Map(rest.map((e) => [e.n, e.n]));
      const find = (n: number): number => (group.get(n) === n ? n : find(group.get(n)!));
      for (const { from, to } of layout.wires) if (from !== hub) group.set(find(from), find(to));
      const areas = [...new Set(rest.map((e) => find(e.n)))].map((id) => {
        const own = rest
          .filter((e) => find(e.n) === id)
          .map((e) => ({ ...e, waits: e.waits.filter((w) => group.has(w) && find(w) === id) }));
        const alone = layoutCycleMap(own);
        const first = at.get(own[0]!.n)!;
        const col = first.col - alone.nodes[0]!.col;
        const row = first.row - alone.nodes[0]!.row;
        for (const node of alone.nodes) expect(at.get(node.n)).toMatchObject({ col: node.col + col, row: node.row + row });
        return { col, row, right: col + alone.spans.length, foot: row + alone.rows };
      });
      for (const [i, a] of areas.entries()) {
        for (const b of areas.slice(i + 1)) {
          expect(a.right <= b.col || b.right <= a.col || a.foot <= b.row || b.foot <= a.row).toBe(true);
        }
      }
    });
    expect(seen).toBeGreaterThan(50);
  });

  it("leaves a band with nothing to gain exactly as it was", () => {
    const wide: CycleMapRoom = { width: cycleMapWidthOf(20, [], "compact"), opens: false };
    const chain = sealCycleMap([1, 2, 3, 4].map((n) => entry(n, n === 1 ? [] : [n - 1], "A"))).entries;
    expect(layoutCycleMap(chain, { room: wide })).toEqual(layoutCycleMap(chain));
    // Two rows tall, and one branch once its hub is set aside: nothing stands beside it.
    const fork = sealCycleMap([entry(1, [], "A"), entry(2, [1], "A"), entry(3, [1], "A"), entry(4, [2, 3], "A")]).entries;
    expect(layoutCycleMap(fork, { room: wide })).toEqual(layoutCycleMap(fork));
    // Three branches, and no room for a second stack.
    const lone = sealCycleMap([1, 2, 3].map((n) => entry(n, [], "A"))).entries;
    const slim: CycleMapRoom = { width: cycleMapWidthOf(2, [], "compact"), opens: false };
    expect(layoutCycleMap(lone, { room: slim })).toEqual(layoutCycleMap(lone));
  });

  it("draws each wait its band draws, once, and runs no wire through a mark it does not join, closed or open", () => {
    const clear = (plane: CycleMapGeometry): boolean =>
      plane.strokes.every(({ points, fromAll, toAll }) => {
        const ends = new Set([...fromAll, ...toAll]);
        const others = [
          ...plane.boxes.filter((box) => !ends.has(box.n)),
          ...plane.blocks.filter((block) => !block.members.some((n) => ends.has(n))),
        ];
        return points.slice(1).every(([bx, by], i) => {
          const [ax, ay] = points[i]!;
          const crosses = others.some(
            (o) =>
              Math.max(ax, bx) > o.left + 0.01 &&
              Math.min(ax, bx) < o.left + o.width - 0.01 &&
              Math.max(ay, by) > o.top + 0.01 &&
              Math.min(ay, by) < o.top + o.height - 0.01,
          );
          return (ax === bx || ay === by) && !crosses;
        });
      });
    const pairs = (l: CycleMapLayout): string[] =>
      l.wires
        .flatMap((w) => {
          const from = w.fromBlock === undefined ? [w.from] : l.blocks[w.fromBlock]!.members;
          const to = w.toBlock === undefined ? [w.to] : l.blocks[w.toBlock]!.members;
          return from.flatMap((a) => to.map((b) => `${a}>${b}`));
        })
        .sort();
    eachBand(({ entries, layout, geometry }, room, scale) => {
      if (!beside(layout)) return;
      expect(pairs(layout)).toEqual(pairs(layoutCycleMap(entries)));
      expect(clear(geometry)).toBe(true);
      if (!room.opens) return;
      const { tileH } = measuresOf(scale);
      for (const node of layout.nodes.filter((one) => one.ref !== true)) {
        const spread = spreadCycleMap(layout, scale, [[{ n: node.n, width: 340, height: tileH + 260 }]], room.width)!;
        expect(clear(spread.open)).toBe(true);
      }
    });
  });
});
