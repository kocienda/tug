/**
 * mockup-cycle-switcher-layout.ts: the two rules the Cycle Switcher mockup asks
 * about, as arithmetic over the shipping map's own layout.
 *
 * **Spread.** A band is cut as it is today and laid out at its narrowest.
 * While the tallest depth column stacks more than one row and the band has
 * room, that column takes one more column. Its marks fill rows in the order
 * the layout gave them, and a block takes whole rows. The spread kept is the
 * least that gives the shortest band, so width that would shorten nothing is
 * left alone.
 *
 * **Opening.** An opened arc is a panel across the whole width under its
 * tile's row. Every row below moves down by its height; nothing moves
 * sideways.
 *
 * **Wires.** A mark in a spread column can have a neighbor in its way, so its
 * wires run in the gap between two rows, where no tile stands. A row gap is
 * as tall as the wires in it need. Wires out of one mark share one run. A
 * wire that has to pass an opened panel does it in one of two ways, for the
 * eye to choose between: `behind`, straight down and under the panel, or
 * `around`, through a gutter at the panel's left.
 *
 * It is a mockup's: nothing ships from here.
 *
 * @module mockups/mockup-cycle-switcher-layout
 */

import {
  CYCLE_MAP_WIRE_GAP,
  cycleMapBands,
  cycleMapFollows,
  cycleMapRoom,
  layoutCycleMap,
  measuresOf,
  sealCycleMap,
  type CycleMapBand,
  type CycleMapPoint,
  type CycleMapSource,
} from "@/components/tugways/cycle-surface/cycle-map-layout";

import { layBranches } from "./mockup-cycle-switcher-branches";
import { LANE, PANEL_ABOVE, PANEL_BELOW, roundPanel, tidy } from "./mockup-cycle-switcher-routes";

const M = measuresOf("compact");
const GAP = M.colW - M.tileW;
/** The clear space either side of the wires in a row gap. */
const CLEAR = 4;
const ROW_GAP = M.rowH - M.tileH;

export type WirePass = "behind" | "around";
export type SpreadRule = "branches" | "columns";

export interface SpreadBox {
  n: number;
  left: number;
  top: number;
}

export interface SpreadStroke {
  from: number;
  to: number;
  fromAll: readonly number[];
  points: CycleMapPoint[];
}

export interface SpreadPanel {
  n: number;
  left: number;
  top: number;
  width: number;
  /** The middle of the tile it opened from. */
  stemX: number;
  stemTop: number;
}

export interface SpreadBand {
  boxes: SpreadBox[];
  blocks: { key: number; left: number; top: number; width: number; height: number }[];
  strokes: SpreadStroke[];
  panels: SpreadPanel[];
  letters: ReadonlyMap<number, string>;
  carried: readonly string[];
  width: number;
  height: number;
  rows: number;
}

interface Item {
  key: number;
  members: number[];
  block: boolean;
  /** The row the shipping layout stood it on. */
  baseRow: number;
  col: number;
}

interface Placed {
  row: number;
  sub: number;
  across: number;
  down: number;
}

/** Seat every item for one choice of columns. */
function seat(columns: readonly Item[][], spans: readonly number[]): { at: Map<number, Placed>; heights: number[] } {
  const plain = spans.every((s) => s === 1);
  const at = new Map<number, Placed>();
  const heights = columns.map((items, col) => {
    const k = spans[col]!;
    let row = 0;
    let sub = 0;
    for (const item of items) {
      if (item.block) {
        if (sub > 0) {
          row += 1;
          sub = 0;
        }
        if (plain) row = Math.max(row, item.baseRow);
        const across = Math.min(k, item.members.length);
        const down = Math.ceil(item.members.length / across);
        at.set(item.key, { row, sub: 0, across, down });
        row += down;
        continue;
      }
      if (plain) row = Math.max(row, item.baseRow);
      at.set(item.key, { row, sub, across: 1, down: 1 });
      sub += 1;
      if (sub === k) {
        row += 1;
        sub = 0;
      }
    }
    return row + (sub > 0 ? 1 : 0);
  });
  return { at, heights };
}

function layBand(
  band: CycleMapBand,
  follows: ReadonlyMap<string, string>,
  width: number,
  open: readonly { n: number; height: number }[],
  pass: WirePass,
): SpreadBand {
  const sealed = sealCycleMap(band.sources, band.sketches, follows, band.carried);
  // Laid out with no room to spare, so every fan is one column of tiles.
  const base = layoutCycleMap(sealed.entries, { room: { width: 0, opens: false }, size: "compact" });
  const blockOf = new Map(base.blocks.flatMap((b) => b.members.map((n) => [n, b] as const)));
  const items = new Map<number, Item>();
  for (const node of base.nodes) {
    const block = blockOf.get(node.n);
    const key = block?.members[0] ?? node.n;
    if (items.has(key)) continue;
    items.set(key, {
      key,
      members: block !== undefined ? [...block.members] : [node.n],
      block: block !== undefined,
      baseRow: block?.row ?? node.row,
      col: node.col,
    });
  }
  const depth = base.spans.length;
  const columns = Array.from({ length: depth }, (_, col) =>
    [...items.values()].filter((i) => i.col === col).sort((a, b) => a.baseRow - b.baseRow),
  );
  const keyOf = (n: number): number => blockOf.get(n)?.members[0] ?? n;

  // One lane in each depth gap for each mark whose wires turn there.
  const lanes: number[][] = Array.from({ length: Math.max(0, depth - 1) }, () => []);
  const chains = base.wires.map((w) => ({
    from: keyOf(w.from),
    to: keyOf(w.to),
    a: w.seats[0]!.col,
    b: w.seats[w.seats.length - 1]!.col,
  }));
  for (const c of chains) {
    for (const g of new Set([c.a, c.b - 1])) if (!lanes[g]!.includes(c.from)) lanes[g]!.push(c.from);
  }
  const lanesHeld = Math.floor((GAP - M.blockPad - CYCLE_MAP_WIRE_GAP - M.head - M.lead) / M.pitch) + 1;
  const gapWidth = lanes.map((l) => GAP + Math.max(0, l.length - lanesHeld) * M.pitch);
  const widthOf = (spans: readonly number[]): number =>
    M.pad * 2 + spans.reduce((sum, s) => sum + (s - 1) * M.colW + M.tileW, 0) + gapWidth.reduce((a, b) => a + b, 0);

  // The spread: the tallest column that can take another, until the room is
  // spent, keeping the least spread that reached the shortest band.
  const tall = (heights: readonly number[]): number => Math.max(0, ...heights);
  let spans = Array.from({ length: depth }, () => 1);
  let best = { spans: [...spans], ...seat(columns, spans) };
  for (;;) {
    const { heights } = seat(columns, spans);
    const next = heights
      .map((h, col) => ({ h, col }))
      .filter(({ h, col }) => h > 1 && spans[col]! < columns[col]!.reduce((n, i) => n + i.members.length, 0))
      .sort((x, y) => y.h - x.h || x.col - y.col)[0];
    if (next === undefined || next.h < tall(heights)) break;
    const wider = spans.map((s, col) => (col === next.col ? s + 1 : s));
    if (widthOf(wider) > width) break;
    spans = wider;
    const tried = seat(columns, spans);
    if (tall(tried.heights) < tall(best.heights)) best = { spans: [...spans], ...tried };
  }
  const { at, heights } = best;
  spans = best.spans;
  const rows = tall(heights);

  const colLeft: number[] = [];
  let x = M.pad;
  spans.forEach((s, col) => {
    colLeft.push(x);
    x += (s - 1) * M.colW + M.tileW + (gapWidth[col] ?? 0);
  });
  const colRight = (col: number): number => colLeft[col]! + (spans[col]! - 1) * M.colW + M.tileW;

  /** Whether a depth column has nothing standing in a row. */
  const clearOf = (col: number, row: number): boolean =>
    columns[col]!.every((i) => {
      const p = at.get(i.key)!;
      return row < p.row || row >= p.row + p.down;
    });
  /** Whether a row gap (`g` is the gap over row `g`) runs inside a block of a column. */
  const cutsBlock = (col: number, g: number): boolean =>
    columns[col]!.some((i) => {
      const p = at.get(i.key)!;
      return i.block && g > p.row && g < p.row + p.down;
    });
  /** Whether a mark has a neighbor to its right in its own spread column. */
  const hemmed = (item: Item): boolean => {
    const p = at.get(item.key)!;
    return columns[item.col]!.some((o) => {
      const q = at.get(o.key)!;
      return q.row === p.row && q.sub > p.sub;
    });
  };

  // Which wires run in which row gap, one run for each mark they leave.
  const runs: number[][] = Array.from({ length: rows + 1 }, () => []);
  const take = (g: number, from: number): void => {
    if (!runs[g]!.includes(from)) runs[g]!.push(from);
  };
  const plans = chains.map((c) => {
    const from = items.get(c.from)!;
    const to = items.get(c.to)!;
    const p = at.get(c.from)!;
    const q = at.get(c.to)!;
    const out = hemmed(from) ? p.row + 1 : null;
    const into = q.sub > 0 ? q.row : null;
    let across: number | null = null;
    let straight = false;
    const between = Array.from({ length: Math.max(0, c.b - c.a - 1) }, (_, i) => c.a + 1 + i);
    if (between.length > 0) {
      const row = q.row + Math.floor((q.down - 1) / 2);
      if (into === null && between.every((col) => clearOf(col, row))) straight = true;
      else {
        const target = into ?? q.row;
        const open = runs.map((_, g) => g).filter((g) => between.every((col) => !cutsBlock(col, g)));
        across = open.sort((a, b) => Math.abs(a - target) - Math.abs(b - target))[0] ?? 0;
      }
    }
    if (out !== null) take(out, c.from);
    if (into !== null) take(into, c.from);
    if (across !== null) take(across, c.from);
    return { c, from, to, p, q, out, into, across, straight };
  });

  // Row tops: a gap is as tall as its runs need, and an opened panel pushes
  // everything under it down.
  const roomy = (g: number): number =>
    runs[g]!.length === 0 ? 0 : CLEAR * 2 + (runs[g]!.length - 1) * LANE;
  const opened = open.flatMap(({ n, height }) => {
    const item = items.get(keyOf(n));
    if (item === undefined) return [];
    const p = at.get(item.key)!;
    const k = item.members.indexOf(n);
    return [{ n, height, row: p.row + Math.floor(k / p.across) }];
  });
  const rowTop: number[] = [];
  const panelTop = new Map<number, number>();
  let y = Math.max(M.pad, roomy(0));
  for (let r = 0; r < rows; r += 1) {
    rowTop.push(y);
    const under = opened.filter((o) => o.row === r);
    const foot = y + M.tileH;
    if (under.length === 0) {
      y = foot + Math.max(ROW_GAP, roomy(r + 1));
      continue;
    }
    y = foot + Math.max(PANEL_ABOVE, roomy(r + 1)) + 2;
    for (const o of under) {
      panelTop.set(o.n, y);
      y += o.height + PANEL_BELOW;
    }
  }
  const last = rows - 1;
  const lastOpen = opened.some((o) => o.row === last);
  const height = rows === 0 ? 0 : lastOpen ? y : rowTop[last]! + M.tileH + Math.max(M.pad, roomy(rows));

  const runY = (g: number, from: number): number => {
    const k = runs[g]!.indexOf(from);
    return g === 0 ? rowTop[0]! - CLEAR - k * LANE : rowTop[g - 1]! + M.tileH + CLEAR + k * LANE;
  };
  const midOf = (p: Placed): number => (rowTop[p.row]! + rowTop[p.row + p.down - 1]! + M.tileH) / 2;
  const leftOf = (item: Item): number => {
    const p = at.get(item.key)!;
    return colLeft[item.col]! + p.sub * M.colW - (item.block ? M.blockPad : 0);
  };
  const rightOf = (item: Item): number => {
    const p = at.get(item.key)!;
    return colLeft[item.col]! + p.sub * M.colW + (p.across - 1) * M.colW + M.tileW + (item.block ? M.blockPad : 0);
  };
  const laneX = (g: number, from: number): number => colRight(g) + M.lead + lanes[g]!.indexOf(from) * M.pitch;

  const spanWidth = widthOf(spans);
  const passed = new Map<number, number>();
  const strokes: SpreadStroke[] = plans.map(({ c, from, to, p, q, out, into, across, straight }) => {
    let at0 = midOf(p);
    const right = rightOf(from);
    const points: CycleMapPoint[] = [[right, at0]];
    const go = (px: number, py: number): void => {
      points.push([px, py]);
      at0 = py;
    };
    if (out !== null) {
      const sx = right + M.lead;
      go(sx, at0);
      go(sx, runY(out, c.from));
    }
    const end = into !== null ? runY(into, c.from) : midOf(q);
    const first = laneX(c.a, c.from);
    go(first, at0);
    if (c.b === c.a + 1 || straight) go(first, end);
    else {
      go(first, runY(across!, c.from));
      const second = laneX(c.b - 1, c.from);
      go(second, at0);
      go(second, end);
    }
    const tip = leftOf(to) - CYCLE_MAP_WIRE_GAP;
    if (into !== null) {
      const sx = tip - M.head - 3;
      go(sx, at0);
      go(sx, midOf(q));
    }
    go(tip, midOf(q));
    return { from: c.from, to: c.to, fromAll: from.members, points: tidy(points) };
  });

  // The panels, and the wires that have to pass one.
  const spansOf = opened.map((o) => ({ n: o.n, top: panelTop.get(o.n)!, foot: panelTop.get(o.n)! + o.height }));
  if (pass === "around") {
    for (const s of strokes) {
      for (const panel of spansOf) {
        const crosses = s.points.some((pt, i) => {
          const b = s.points[i + 1];
          return b !== undefined && pt[0] === b[0] && Math.min(pt[1], b[1]) < panel.top && Math.max(pt[1], b[1]) > panel.foot;
        });
        if (crosses && !passed.has(s.from)) passed.set(s.from, passed.size);
      }
    }
  }
  const gutter = pass === "around" && passed.size > 0 ? passed.size * LANE + 8 : 0;
  if (gutter > 0) {
    for (const s of strokes) {
      const k = passed.get(s.from);
      if (k === undefined) continue;
      for (const panel of spansOf) s.points = roundPanel(s.points, panel, M.pad + k * LANE, k);
    }
  }
  const boxOf = (n: number): SpreadBox => {
    const item = items.get(keyOf(n))!;
    const p = at.get(item.key)!;
    const k = item.members.indexOf(n);
    return {
      n,
      left: colLeft[item.col]! + (p.sub + (k % p.across)) * M.colW,
      top: rowTop[p.row + Math.floor(k / p.across)]!,
    };
  };
  return {
    boxes: base.nodes.map((node) => boxOf(node.n)),
    blocks: [...items.values()]
      .filter((i) => i.block)
      .map((i) => {
        const p = at.get(i.key)!;
        const top = rowTop[p.row]! - M.blockPad;
        return {
          key: i.key,
          left: colLeft[i.col]! - M.blockPad,
          top,
          width: (p.across - 1) * M.colW + M.tileW + M.blockPad * 2,
          height: rowTop[p.row + p.down - 1]! + M.tileH + M.blockPad - top,
        };
      }),
    strokes,
    panels: opened.map((o) => {
      const box = boxOf(o.n);
      return {
        n: o.n,
        left: M.pad + gutter,
        top: panelTop.get(o.n)!,
        width: width - M.pad * 2 - gutter,
        stemX: box.left + M.tileW / 2,
        stemTop: box.top + M.tileH,
      };
    }),
    letters: sealed.letters,
    carried: band.carried,
    width: spanWidth,
    height,
    rows,
  };
}

/** A cycle's map by one of the proposed rules, at a host's inner width. */
export function spreadMap(
  sources: readonly CycleMapSource[],
  rule: SpreadRule,
  sketches: readonly { letter: string; follows?: string }[],
  width: number,
  open: readonly { n: number; height: number }[],
  pass: WirePass,
): SpreadBand[] {
  const follows = cycleMapFollows(sketches);
  const room = cycleMapRoom(width, "compact", false);
  return cycleMapBands(sources, sketches.map((s) => s.letter), follows, room, "compact").map((band) =>
    (rule === "branches" ? layBranches : layBand)(band, follows, width, open, pass),
  );
}
