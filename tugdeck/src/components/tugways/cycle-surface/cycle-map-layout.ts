/**
 * cycle-map-layout.ts — where each entry of a cycle sits on its map, and how
 * big the map is drawn.
 *
 * A cycle's entries and what each waits on are a graph with no loop. The map
 * reads left to right: an entry's column is how many entries deep its longest
 * chain of waits runs, so the first column is everything that can start now
 * and each later column is what a join in the one before it frees. Within a
 * column, entries are ordered so the wires cross as little as a few sweeps can
 * manage.
 *
 * Entries that are interchangeable in the graph, with the same drawn waits and
 * the same dependents, are a fan (`cycleMapFans`). On a folded map a fan of
 * more than four is one block in its depth column: a grid of its tiles, with
 * one wire per wait and per dependent, its column widened into the columns
 * its band has left before it adds rows.
 *
 * Two things keep the map readable:
 *
 *   - A wait that another wait already implies is not drawn. If 8 waits on 4
 *     and on 5, and 5 waits on 4, the wire from 4 to 8 says nothing the other
 *     two do not.
 *   - A wire that passes a column holds a seat in it, so it never runs through
 *     an entry it does not join.
 *
 * Every sketch the cycle came from stands on the map as a seal, wired to the
 * entries it heads. Inside the layout a seal is a negative number, so it
 * never meets an entry's; no caller sees that number.
 *
 * An entry that has no brief yet stands outside the graph, on a shelf under
 * it (`cycleMapShelves`): the graph's first column means "can start now",
 * which is false of such an entry. Each group of them is one shelf, the fan
 * block's frame with a heading, holding its marks in number order with no
 * wire in or out. The fan rule above applies to briefed entries only.
 *
 * A mark may open where it stands (`spreadCycleMap`, `spreadCycleMapShelf`):
 * the plane is laid out a second time with the mark open, in the same columns
 * and rows, and drawn at any point between the two.
 *
 * Everything here is pure. `layoutCycleMap` works in whole-number columns and
 * rows, `cycleMapGeometry` turns those into pixels at one of the two sizes,
 * and `cycleMapBands` folds a graph wider than its host into bands of
 * one layout, joined by ports, and says which sketches each band seals.
 * `fitCycleMap` is the whole of that for a host: the room its width gives, the
 * bands cut for it, and the measures they are drawn at.
 */

import type { MapWirePath, MapWiresOutcome } from "@/lib/lazy/load-tuggraphics";

// ---------------------------------------------------------------------------
// The layout
// ---------------------------------------------------------------------------

export interface CycleMapEntry {
  n: number;
  waits: readonly number[];
  /**
   * Seat this one in the column just before the first that waits on it,
   * rather than as far left as it can go. A sketch is seated this way, so it
   * stands beside the entries it heads however late it was added.
   */
  late?: boolean;
  /**
   * This one stands for a mark on an earlier band: a port, or a sketch another
   * band seals. It is drawn as a bare disc at every size.
   */
  ref?: boolean;
}

export interface CycleMapSeat {
  col: number;
  row: number;
}

export interface CycleMapNode extends CycleMapSeat {
  n: number;
  /** A block member's place across its block's grid, from 0; absent outside a block. */
  slot?: number;
  /** A reference to a mark on an earlier band; absent on a mark of the band's own. */
  ref?: boolean;
}

/**
 * A fan drawn as one mark: a grid of its members' tiles, `across` wide and
 * `down` tall, standing in one depth column from `row` down.
 */
export interface CycleMapBlock {
  /** In number order: the order the grid reads, left to right then down. */
  members: readonly number[];
  /** Its depth column, and its first grid row's row. */
  col: number;
  row: number;
  /** How many tiles across and how many rows down. */
  across: number;
  down: number;
}

export interface CycleMapWire {
  /** A block's first member when the wire leaves a block. */
  from: number;
  /** A block's first member when the wire enters a block. */
  to: number;
  /** The block the wire leaves or enters, as an index into `blocks`. */
  fromBlock?: number;
  toBlock?: number;
  /** The seats the wire passes, its two ends included; a block end's seat is the block's. */
  seats: readonly CycleMapSeat[];
  /**
   * The lane the wire turns in, in each gap between two of its seats: an
   * index into that gap's lanes, counted from the gap's left, or null where
   * the wire runs straight across. Wires out of one mark share a lane in the
   * gap after it, so they leave on one trunk.
   */
  lanes: readonly (number | null)[];
}

export interface CycleMapLayout {
  nodes: readonly CycleMapNode[];
  wires: readonly CycleMapWire[];
  blocks: readonly CycleMapBlock[];
  /** Each depth column's width in map columns: 1 unless it holds a block. */
  spans: readonly number[];
  /** The map's width in map columns: the sum of `spans`. */
  cols: number;
  rows: number;
  /** How many lanes each gap holds: the gap after depth column `g` is `gaps[g]`. */
  gaps: readonly number[];
  /**
   * Whether each depth column holds references alone, by depth column. Such a
   * column is as wide as a reference's disc and no wider.
   */
  thin: readonly boolean[];
}

/** What a map has to stand in. */
export interface CycleMapRoom {
  /** The widest a plane may be drawn, in px, its pads included. */
  width: number;
  /**
   * The map's marks open in place, so a plane is cut with room left for one to
   * open in it.
   */
  opens: boolean;
}

export interface CycleMapLayoutOptions {
  /** What the host has room for. Absent, no fan is drawn as a block. */
  room?: CycleMapRoom;
  /**
   * The size the map is drawn at, which says how many lanes a gap holds
   * before it widens. With `room`, a block widens only as far as leaves the
   * map, widened gaps and all, within the room at this size. Compact when
   * absent.
   */
  size?: CycleMapScale;
}

/** The waits worth drawing: each entry's waits, less the ones another implies. */
export function reducedWaits(entries: readonly CycleMapEntry[]): ReadonlyMap<number, readonly number[]> {
  const byN = new Map(entries.map((e) => [e.n, e]));
  const memo = new Map<number, Set<number>>();
  const before = (n: number): Set<number> => {
    const known = memo.get(n);
    if (known !== undefined) return known;
    const all = new Set<number>();
    memo.set(n, all);
    for (const w of byN.get(n)?.waits ?? []) {
      all.add(w);
      for (const deeper of before(w)) all.add(deeper);
    }
    return all;
  };
  const out = new Map<number, number[]>();
  for (const entry of entries) {
    out.set(
      entry.n,
      entry.waits.filter(
        (w) => byN.has(w) && !entry.waits.some((other) => other !== w && before(other).has(w)),
      ),
    );
  }
  return out;
}

/** A fan of at least this many members is drawn as a block. */
export const CYCLE_MAP_FAN_MIN = 5;

/**
 * The entries that are interchangeable in the graph: those with exactly the
 * same drawn waits and exactly the same entries whose drawn waits name them.
 * Every wire into one goes into all of them, and every wire out of one comes
 * out of all of them, so the map can draw them as one mark with one wire per
 * wait and per dependent and lose nothing. Only entries with `n >= 0` that are
 * not `late` take part, so a seal is never in a fan. Each fan is in number
 * order; fans of two or more are returned, ordered by their first member.
 */
export function cycleMapFans(entries: readonly CycleMapEntry[]): number[][] {
  const waits = reducedWaits(entries);
  const dependents = new Map<number, number[]>();
  for (const entry of entries) {
    for (const w of waits.get(entry.n) ?? []) {
      const list = dependents.get(w);
      if (list === undefined) dependents.set(w, [entry.n]);
      else list.push(entry.n);
    }
  }
  const ascending = (a: number, b: number): number => a - b;
  const sorted = (list: readonly number[] | undefined): string => [...(list ?? [])].sort(ascending).join(",");
  const groups = new Map<string, number[]>();
  for (const entry of entries) {
    if (entry.n < 0 || entry.late === true) continue;
    const key = `${sorted(waits.get(entry.n))}|${sorted(dependents.get(entry.n))}`;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [entry.n]);
    else group.push(entry.n);
  }
  return [...groups.values()]
    .filter((group) => group.length >= 2)
    .map((group) => [...group].sort(ascending))
    .sort((a, b) => a[0]! - b[0]!);
}

function crossings(layers: readonly string[][], links: ReadonlyArray<readonly [string, string]>): number {
  const at = new Map<string, number>();
  const layerOf = new Map<string, number>();
  layers.forEach((layer, col) =>
    layer.forEach((id, row) => {
      at.set(id, row);
      layerOf.set(id, col);
    }),
  );
  let count = 0;
  for (let i = 0; i < links.length; i += 1) {
    for (let j = i + 1; j < links.length; j += 1) {
      const [a, b] = links[i]!;
      const [c, d] = links[j]!;
      if (layerOf.get(a) !== layerOf.get(c)) continue;
      const left = at.get(a)! - at.get(c)!;
      const right = at.get(b)! - at.get(d)!;
      if (left * right < 0) count += 1;
    }
  }
  return count;
}

/** A wire as its lanes are chosen: the mark it leaves, and each seat's depth column and height, in any one unit. */
interface LaneRun {
  from: number;
  cols: readonly number[];
  ys: readonly number[];
}

/**
 * The lane each wire turns in, in each gap it crosses, and how many lanes each
 * gap holds. A wire whose height changes in a gap turns in a lane. The wires
 * out of one mark are one group in the gap after it, their trunk. Groups whose
 * turns overlap take different lanes, ordered so a turn crosses as few of the
 * others' runs as it can: a trunk first, then the wires going down from the
 * lowest start, then those going up from the highest.
 */
function lanesFor(runs: readonly LaneRun[], depthCols: number): { gaps: number[]; lanes: (number | null)[][] } {
  interface Group {
    gap: number;
    s: number;
    ends: number[];
    lo: number;
    hi: number;
    lane: number | null;
  }
  const groups = new Map<string, Group>();
  const keys = runs.map((run, w) =>
    run.cols.slice(0, -1).map((gap, i): string | null => {
      if (run.cols[i + 1] !== gap + 1) return null;
      const s = run.ys[i]!;
      const e = run.ys[i + 1]!;
      const key = i === 0 ? `${gap}:${run.from}` : `${gap}:${w}:${i}`;
      const group = groups.get(key) ?? { gap, s, ends: [], lo: s, hi: s, lane: null };
      group.ends.push(e);
      group.lo = Math.min(group.lo, e);
      group.hi = Math.max(group.hi, e);
      groups.set(key, group);
      return key;
    }),
  );
  const rank = (g: Group): number => (g.ends.every((e) => e > g.s) ? 1 : g.ends.every((e) => e < g.s) ? 2 : 0);
  const gaps = Array.from({ length: Math.max(0, depthCols - 1) }, () => 0);
  for (let gap = 0; gap < gaps.length; gap += 1) {
    const turning = [...groups.values()]
      .filter((g) => g.gap === gap && g.lo < g.hi)
      .sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? b.s - a.s : a.s - b.s));
    turning.forEach((g, i) => {
      let lane = 0;
      for (const other of turning.slice(0, i)) {
        if (other.lo <= g.hi && g.lo <= other.hi) lane = Math.max(lane, other.lane! + 1);
      }
      g.lane = lane;
      gaps[gap] = Math.max(gaps[gap]!, lane + 1);
    });
  }
  return { gaps, lanes: keys.map((list) => list.map((key) => (key === null ? null : groups.get(key)!.lane))) };
}

/**
 * Seat every entry in a column and a row, and route every drawn wait between them.
 *
 * Within a column the sweep's order stands, and an entry with exactly one
 * drawn wait, or a seat a wire holds, takes its wait's row when that row is
 * free in its column, so a chain runs straight. Each wire turns in a lane of
 * the gap where its row changes; lanes are numbered so the turns cross as
 * little as their order can manage.
 *
 * Given the host's `room`, a fan of `CYCLE_MAP_FAN_MIN` or more is seated as
 * one block: one node of the layered graph, several rows tall, with one wire
 * per wait into it and one per dependent out of it. Its depth column widens
 * into the room the host has left, given to the tallest block first, so the
 * block fills the width before it adds rows, and never grows wider than it has
 * tiles. Without `room` no block forms and every column is one wide.
 */
export function layoutCycleMap(entries: readonly CycleMapEntry[], options: CycleMapLayoutOptions = {}): CycleMapLayout {
  const byN = new Map(entries.map((e) => [e.n, e]));
  const depths = new Map<number, number>();
  const depth = (n: number): number => {
    const known = depths.get(n);
    if (known !== undefined) return known;
    depths.set(n, 0);
    const waits = (byN.get(n)?.waits ?? []).filter((w) => byN.has(w));
    const d = waits.length === 0 ? 0 : 1 + Math.max(...waits.map(depth));
    depths.set(n, d);
    return d;
  };
  const depthCols = entries.length === 0 ? 0 : 1 + Math.max(...entries.map((e) => depth(e.n)));
  for (const entry of entries) {
    if (entry.late !== true) continue;
    const after = entries.filter((e) => e.waits.includes(entry.n)).map((e) => depth(e.n));
    if (after.length > 0) depths.set(entry.n, Math.min(...after) - 1);
  }

  // A fan whose members do not all stand at one depth (only a looped graph,
  // whose depths depend on the order they were measured in, can split one) is
  // drawn as plain tiles rather than seated at one member's depth.
  const fans =
    options.room === undefined
      ? []
      : cycleMapFans(entries).filter(
          (fan) => fan.length >= CYCLE_MAP_FAN_MIN && fan.every((n) => depth(n) === depth(fan[0]!)),
        );
  const blockOf = new Map<number, number>();
  fans.forEach((fan, i) => fan.forEach((n) => blockOf.set(n, i)));
  const idOf = (n: number): string => {
    const block = blockOf.get(n);
    return block === undefined ? `n${n}` : `b${block}`;
  };
  // The one entry that speaks for its block, in the layers and the chains, is
  // its first in entry order.
  const speaker = new Map<number, number>();
  for (const entry of entries) {
    const block = blockOf.get(entry.n);
    if (block !== undefined && !speaker.has(block)) speaker.set(block, entry.n);
  }
  const speaks = (n: number): boolean => {
    const block = blockOf.get(n);
    return block === undefined || speaker.get(block) === n;
  };
  /** A wire's end: a block's first member in number order, else the entry. */
  const endOf = (n: number): number => {
    const block = blockOf.get(n);
    return block === undefined ? n : fans[block]![0]!;
  };

  const layers: string[][] = Array.from({ length: depthCols }, () => []);
  for (const entry of entries) if (speaks(entry.n)) layers[depth(entry.n)]!.push(idOf(entry.n));

  // Each drawn wait becomes a chain of unit links, with a held seat in every
  // column it passes. A block's members share every wait and every dependent,
  // so one chain between the same two ids carries them all.
  const waits = reducedWaits(entries);
  const links: Array<readonly [string, string]> = [];
  const chains: Array<{ from: number; to: number; fromBlock?: number; toBlock?: number; ids: string[] }> = [];
  const made = new Set<string>();
  for (const entry of entries) {
    if (!speaks(entry.n)) continue;
    const toId = idOf(entry.n);
    for (const w of waits.get(entry.n) ?? []) {
      const fromId = idOf(w);
      if (made.has(`${fromId}>${toId}`)) continue;
      made.add(`${fromId}>${toId}`);
      const ids = [fromId];
      for (let col = depth(w) + 1; col < depth(entry.n); col += 1) {
        const id = `w${fromId}-${toId}-${col}`;
        layers[col]!.push(id);
        ids.push(id);
      }
      ids.push(toId);
      for (let i = 0; i + 1 < ids.length; i += 1) links.push([ids[i]!, ids[i + 1]!]);
      chains.push({
        from: endOf(w),
        to: endOf(entry.n),
        fromBlock: blockOf.get(w),
        toBlock: blockOf.get(entry.n),
        ids,
      });
    }
  }

  const neighbours = (id: string, side: 0 | 1): string[] =>
    links.filter((link) => link[side] === id).map((link) => link[side === 0 ? 1 : 0]);

  const sweep = (order: string[][], down: boolean): string[][] => {
    const next = order.map((layer) => [...layer]);
    const walk = down ? next.keys() : [...next.keys()].reverse();
    for (const col of walk) {
      const beside = next[down ? col - 1 : col + 1];
      if (beside === undefined) continue;
      const key = new Map<string, number>();
      next[col]!.forEach((id, row) => {
        const rows = neighbours(id, down ? 1 : 0).map((other) => beside.indexOf(other));
        key.set(id, rows.length === 0 ? row : rows.reduce((a, b) => a + b, 0) / rows.length);
      });
      next[col] = [...next[col]!].sort((a, b) => key.get(a)! - key.get(b)!);
    }
    return next;
  };

  let best = layers;
  let bestCount = crossings(layers, links);
  let current = layers;
  for (let pass = 0; pass < 8 && bestCount > 0; pass += 1) {
    current = sweep(current, pass % 2 === 0);
    const count = crossings(current, links);
    if (count < bestCount) {
      best = current;
      bestCount = count;
    }
  }

  // Each held seat stands on the row of the seat before it in its chain, and
  // an entry with exactly one drawn wait on the row of that wait's seat, when
  // the row is free there. A block keeps the sweep's place: a wire meets it at
  // its middle, so standing it on a wait's row straightens nothing.
  const prefer = new Map<string, string>();
  const into = new Map<string, number>();
  for (const chain of chains) {
    const ids = chain.ids;
    for (let i = 1; i < ids.length - 1; i += 1) prefer.set(ids[i]!, ids[i - 1]!);
    const last = ids[ids.length - 1]!;
    into.set(last, (into.get(last) ?? 0) + 1);
  }
  for (const chain of chains) {
    const ids = chain.ids;
    const last = ids[ids.length - 1]!;
    if (into.get(last) === 1 && !last.startsWith("b")) prefer.set(last, ids[ids.length - 2]!);
  }

  const colOf = fans.map((fan) => depth(fan[0]!));
  const size = options.size ?? "compact";

  /** The map placed with `spare` columns given to its blocks. */
  const place = (spare: number) => {
    // Spans: the spare columns go one at a time to the depth column whose
    // tallest block, among those still narrower than their members, is
    // tallest, the leftmost on a tie. A block never draws a column it cannot use.
    const spans = Array.from({ length: depthCols }, () => 1);
    const acrossOf = (i: number): number => Math.min(fans[i]!.length, spans[colOf[i]!]!);
    const downOf = (i: number): number => Math.ceil(fans[i]!.length / acrossOf(i));
    for (let left = spare; left > 0; left -= 1) {
      let pick = -1;
      fans.forEach((fan, i) => {
        if (acrossOf(i) >= fan.length) return;
        if (pick === -1 || downOf(i) > downOf(pick) || (downOf(i) === downOf(pick) && colOf[i]! < colOf[pick]!)) pick = i;
      });
      if (pick === -1) break;
      spans[colOf[pick]!]! += 1;
    }

    // Rows: each column's ids stand top down in the sweep's order, a block as
    // tall as its grid, each at the running total of the heights above it or
    // on its preferred row when that is lower.
    const heightOf = (id: string): number => (id.startsWith("b") ? downOf(Number(id.slice(1))) : 1);
    const seat = new Map<string, CycleMapSeat>();
    /** An id's height on the map in rows, a block's at its middle. */
    const yAt = (id: string): number =>
      seat.get(id)!.row + (id.startsWith("b") ? (downOf(Number(id.slice(1))) - 1) / 2 : 0);
    const heights = best.map((layer, col) => {
      let row = 0;
      for (const id of layer) {
        const before = prefer.get(id);
        if (before !== undefined && seat.has(before)) row = Math.max(row, Math.ceil(yAt(before)));
        seat.set(id, { col, row });
        row += heightOf(id);
      }
      return row;
    });

    const { gaps, lanes } = lanesFor(
      chains.map((chain) => ({
        from: chain.from,
        cols: chain.ids.map((id) => seat.get(id)!.col),
        ys: chain.ids.map(yAt),
      })),
      depthCols,
    );
    return { spans, acrossOf, downOf, seat, heights, gaps, lanes };
  };

  const thin = Array.from({ length: depthCols }, () => true);
  for (const entry of entries) if (entry.ref !== true) thin[depth(entry.n)] = false;

  // Given the host's room, the blocks widen only as far as leaves the map, its
  // widened gaps included, within it. The most columns there could be to spare
  // is what the room holds past the map with no gap widened.
  const { room } = options;
  const thins = thin.filter(Boolean).length;
  let spare =
    room === undefined
      ? 0
      : Math.max(0, Math.floor((room.width - cycleMapWidthOf(depthCols, [], size, thins)) / measuresOf(size).colW));
  let placed = place(spare);
  while (
    room !== undefined &&
    spare > 0 &&
    !cycleMapFits(placed.spans.reduce((a, b) => a + b, 0), placed.gaps, size, thins, room)
  ) {
    spare -= 1;
    placed = place(spare);
  }
  const { spans, acrossOf, downOf, seat, heights, gaps, lanes } = placed;

  const blocks: CycleMapBlock[] = fans.map((fan, i) => ({
    members: fan,
    col: colOf[i]!,
    row: seat.get(`b${i}`)!.row,
    across: acrossOf(i),
    down: downOf(i),
  }));
  return {
    nodes: entries.map((e) => {
      const i = blockOf.get(e.n);
      if (i === undefined) return { n: e.n, ...seat.get(`n${e.n}`)!, ...(e.ref === true ? { ref: true } : {}) };
      const block = blocks[i]!;
      const k = block.members.indexOf(e.n);
      return { n: e.n, col: block.col, row: block.row + Math.floor(k / block.across), slot: k % block.across };
    }),
    wires: chains.map((chain, w) => ({
      from: chain.from,
      to: chain.to,
      ...(chain.fromBlock === undefined ? {} : { fromBlock: chain.fromBlock }),
      ...(chain.toBlock === undefined ? {} : { toBlock: chain.toBlock }),
      seats: chain.ids.map((id) => seat.get(id)!),
      lanes: lanes[w]!,
    })),
    blocks,
    spans,
    cols: spans.reduce((a, b) => a + b, 0),
    rows: Math.max(0, ...heights),
    gaps,
    thin,
  };
}

// ---------------------------------------------------------------------------
// Sketches as seals
// ---------------------------------------------------------------------------

/** What the seal transform reads of an entry: its number, its waits, and the sketches it came from. */
export interface CycleMapSource {
  n: number;
  waits: readonly number[];
  /** The letters of every sketch this entry came from. */
  from: readonly string[];
}

/** The layout's input for a cycle, and which sketch each seal stands for. */
export interface CycleMapSealed {
  entries: readonly CycleMapEntry[];
  /** Each seal's number in the layout, to its sketch's letter. */
  letters: ReadonlyMap<number, string>;
}

/**
 * The entries a sketch heads: those that came from it, less those that wait
 * on another entry that came from it too. A wait on a number not in the
 * cycle is ignored.
 */
export function headsOf(letter: string, sources: readonly CycleMapSource[]): number[] {
  const byN = new Map(sources.map((s) => [s.n, s]));
  return sources
    .filter((s) => s.from.includes(letter) && !s.waits.some((w) => byN.get(w)?.from.includes(letter) === true))
    .map((s) => s.n);
}

/**
 * Every entry, and every sketch as a seal its heads wait on. An entry that
 * heads two sketches waits on both seals. A sketch no entry heads is a seal
 * with no wires, and stays in the first column.
 *
 * The sketches are the ones named, in the order given, then any letter an
 * entry names that was not, in the order the entries name them. Seals come
 * before entries in the result, as they did in the map the layout was
 * reviewed on.
 *
 * `follows` says which sketch each sketch follows, by letter. A sketch that
 * follows another on the map waits on that one's seal, so it is seated after
 * it and a wire runs between the two: the lineage link.
 *
 * `references` are the letters a folded band draws only as references, their
 * seals standing on an earlier band (`CycleMapBand.carried`). A reference waits
 * on nothing here, whatever its sketch follows: the line behind it is drawn
 * once, on the band above.
 *
 * A port of a folded band (`isCycleMapPort`) is a reference too. It is seated
 * as a seal is, in the column just before the first entry that waits on it, so
 * its wire is one gap long and never passes a column of tiles.
 */
export function sealCycleMap(
  sources: readonly CycleMapSource[],
  sketches: readonly string[] = [],
  follows: ReadonlyMap<string, string> = new Map(),
  references: readonly string[] = [],
): CycleMapSealed {
  const order: string[] = [];
  for (const letter of [...sketches, ...sources.flatMap((s) => s.from)]) {
    if (!order.includes(letter)) order.push(letter);
  }
  const sealOf = new Map(order.map((letter, i) => [letter, -(i + 1)]));
  const headed = new Map<number, number[]>();
  for (const letter of order) {
    for (const n of headsOf(letter, sources)) headed.set(n, [...(headed.get(n) ?? []), sealOf.get(letter)!]);
  }
  return {
    entries: [
      ...order.map((letter) => {
        const n = sealOf.get(letter)!;
        if (references.includes(letter)) return { n, waits: [], late: true, ref: true };
        const parent = follows.get(letter);
        const seal = parent !== undefined && parent !== letter ? sealOf.get(parent) : undefined;
        return { n, waits: seal !== undefined ? [seal] : [], late: true };
      }),
      ...sources.map((s) => ({
        n: s.n,
        waits: [...s.waits, ...(headed.get(s.n) ?? [])],
        ...(isCycleMapPort(s.n) ? { late: true, ref: true } : {}),
      })),
    ],
    letters: new Map(order.map((letter) => [sealOf.get(letter)!, letter])),
  };
}

// ---------------------------------------------------------------------------
// Bands
// ---------------------------------------------------------------------------

/**
 * How far a folded band's exit mark reaches past its tile's right edge, in
 * px: a 1 px step and the 16 px corner arrow (`.cycle-map-exit` in
 * `cycle-map.css`). A band's last tile is the one a later band waits on, so
 * the mark stands past the last column, where only the map's pad is.
 */
export const CYCLE_MAP_EXIT_REACH = 17;

/** How far past a plane's right pad an exit mark on its last column reaches, in px. */
const exitPast = (d: CycleMapMeasures): number => Math.max(0, CYCLE_MAP_EXIT_REACH - d.pad);

/**
 * How many of the map's columns a host `width` px wide holds: the widest
 * layout `cycleMapGeometry` draws no wider than that, with room past its
 * last column for an exit mark ({@link CYCLE_MAP_EXIT_REACH}) beyond what the
 * pad gives. Never fewer than two, a seal and the entry it heads.
 */
export function cycleMapCols(width: number, size: CycleMapScale): number {
  const d = measuresOf(size);
  return Math.max(2, Math.floor((width - d.pad * 2 - exitPast(d) + (d.colW - d.tileW)) / d.colW));
}

/**
 * The room a host `width` px wide gives a map at a size: its width, less what
 * an exit mark on a plane's last column needs past the pad. A disc map whose
 * marks do not open is given it in whole columns, so a host resized within one
 * column asks for nothing new.
 */
export function cycleMapRoom(width: number, size: CycleMapScale, opens: boolean): CycleMapRoom {
  const d = measuresOf(size);
  if (!opens && d.elastic === undefined) return { width: cycleMapWidthOf(cycleMapCols(width, size), [], size), opens };
  return { width: Math.max(0, width - exitPast(d)), opens };
}

/**
 * The least width a mark is opened to, in px, and the least a titled mark
 * beside it is narrowed to while a band is being cut. A band that cannot be
 * cut narrower may have to narrow its marks further, to a bare disc.
 */
export const CYCLE_MAP_OPEN_LEAST = 300;
export const CYCLE_MAP_NARROW = 96;

/**
 * Whether a layout this many map columns wide stands in a room: drawn closed
 * at `size`, and, where marks open in place, with one of them open at its least
 * width beside the others narrowed and the gaps drawn in. `thins` is how many
 * of the columns hold references alone.
 */
export function cycleMapFits(
  cols: number,
  gaps: readonly number[],
  size: CycleMapScale,
  thins: number,
  room: CycleMapRoom,
): boolean {
  if (cycleMapWidthOf(cols, gaps, size, thins) > room.width) return false;
  if (!room.opens || cols === thins) return true;
  const d = measuresOf(size);
  const tileW = Math.min(d.tileW, CYCLE_MAP_NARROW);
  const narrowed: CycleMapMeasures = { ...d, tileW, colW: tileW + Math.min(d.openGap ?? Infinity, d.colW - d.tileW) };
  return cycleMapWidthOf(cols, gaps, narrowed, thins) - tileW + CYCLE_MAP_OPEN_LEAST <= room.width;
}

/**
 * What each sketch follows, by letter, for a whole cycle. A sketch that
 * follows nothing has no entry.
 */
export function cycleMapFollows(
  sketches: readonly { letter: string; follows?: string }[],
): ReadonlyMap<string, string> {
  return new Map(sketches.flatMap((s): [string, string][] => (s.follows !== undefined ? [[s.letter, s.follows]] : [])));
}

/**
 * A port's number inside a band's layout: the entry it stands for, moved
 * clear of every entry's number and every seal's, so the layout seats it as
 * a mark of its own.
 */
export const CYCLE_MAP_PORT = 100_000;

/** Whether a number in a band's layout is a port's. */
export const isCycleMapPort = (n: number): boolean => n >= CYCLE_MAP_PORT;

/** The entry a number in a band's layout stands for: a port's entry, else the number itself. */
export const cycleMapPortEntry = (n: number): number => (n >= CYCLE_MAP_PORT ? n - CYCLE_MAP_PORT : n);

/** One band of a folded map: its entries, its ports, and the sketches it seals. */
export interface CycleMapBand {
  /**
   * The ports first, each a mark with no waits numbered by `CYCLE_MAP_PORT`,
   * then the band's entries in the order given. An entry's wait on an entry
   * of an earlier band names that entry's port; its `from` names only the
   * sketches it heads whose seals stand on this band.
   */
  sources: readonly CycleMapSource[];
  /** The letters the band draws, in the cycle's order: the ones it seals, and the carried ones. */
  sketches: readonly string[];
  /**
   * The letters drawn here only as references, so a link has somewhere to
   * start: each is a sketch one of the band's own follows directly, whose seal
   * stands on an earlier band. What that sketch follows in turn is not drawn
   * here.
   */
  carried: readonly string[];
  /** The entries of earlier bands this band's ports stand for, in the order first waited on. */
  ports: readonly number[];
  /** Each entry on this band a later band waits on, to the entries there that wait on it. */
  exits: ReadonlyMap<number, readonly number[]>;
  /** The letters sealed on this band that a later band refers to. */
  sketchExits: readonly string[];
}

/**
 * A cycle's map as bands: one band holding everything when `room` is null,
 * else the whole graph laid out once and its columns broken into bands that
 * each stand in the room at `size`, by their width in px as drawn
 * ({@link cycleMapFits}) and never by a count of columns, since a column of
 * references is thinner than the rest. Every entry stands on exactly one band,
 * as one tile, and never again on another.
 *
 * A wait on an entry of an earlier band is drawn on the later band as a
 * port, a mark that is not a tile, seated just before the first of the
 * band's entries that waits on it (`sealCycleMap`): one port per entry
 * waited on, however many of the band's entries wait on it.
 * The entry it stands for is an exit of its own band. Only drawn waits
 * (`reducedWaits`) cross a fold, so a wait another implies makes no port.
 *
 * A seal stands on the band of the earliest entry it heads, so its wires
 * are drawn; a head on a later band still wears its want's colour, and the
 * seal is drawn once. A sketch no entry heads stands in the first column.
 * `follows` is the whole cycle's, and it keeps a sketch beside the one it
 * follows: a band that seals a sketch whose followed sketch stands on an
 * earlier band carries one reference to that sketch and stops there. So every
 * link into a seal is drawn on its band, and a long line of sketches costs a
 * band one thin column and never a column for each. The seal a reference stands
 * for is an exit of its own band (`sketchExits`).
 *
 * The cut is measured with every fan one column wide, a block's narrowest
 * form. Laid out with the host's `room` when it is drawn, a block widens
 * only into the room its band has spare, so a band that fits narrow fits
 * blocked, and a fan, which stands in one column of the whole layout, is
 * never cut. A band holding a single column of the layout may still be
 * wider than the room.
 */
export function cycleMapBands(
  sources: readonly CycleMapSource[],
  sketches: readonly string[],
  follows: ReadonlyMap<string, string>,
  room: CycleMapRoom | null,
  size: CycleMapScale = "compact",
): CycleMapBand[] {
  if (room === null) return [{ sources, sketches, carried: [], ports: [], exits: new Map(), sketchExits: [] }];

  const sealed = sealCycleMap(sources, sketches, follows);
  const layout = layoutCycleMap(sealed.entries, { size });
  const colOf = new Map(layout.nodes.map((node) => [node.n, node.col]));
  // A seal is cut with the entries it leads to: it stands in the column
  // just before the first of them, so it is counted in that one.
  const sealCol = new Map<string, number>();
  for (const [n, letter] of sealed.letters) {
    const out = sealed.entries.some((e) => e.waits.includes(n));
    sealCol.set(letter, (colOf.get(n) ?? 0) + (out ? 1 : 0));
  }
  const depthCols = Math.max(0, ...colOf.values(), ...sealCol.values()) + 1;
  const letters = [...sealed.letters.values()];
  const reduced = reducedWaits(sources);
  const headed = new Map(letters.map((letter) => [letter, new Set(headsOf(letter, sources))]));

  const build = (start: number, end: number) => {
    const inBand = (col: number): boolean => col >= start && col <= end;
    const own = new Set(letters.filter((letter) => inBand(sealCol.get(letter)!)));
    const members = sources.filter((s) => inBand(colOf.get(s.n) ?? 0));
    const ports: number[] = [];
    const feeds = new Map<number, number[]>();
    const entries = members.map((s) => ({
      n: s.n,
      waits: (reduced.get(s.n) ?? []).map((w) => {
        if (inBand(colOf.get(w) ?? 0)) return w;
        if (!ports.includes(w)) ports.push(w);
        feeds.set(w, [...(feeds.get(w) ?? []), s.n]);
        return CYCLE_MAP_PORT + w;
      }),
      from: s.from.filter((letter) => own.has(letter) && headed.get(letter)?.has(s.n) === true),
    }));
    const carried = new Set<string>();
    for (const letter of own) {
      const parent = follows.get(letter);
      if (parent !== undefined && sketches.includes(parent) && !own.has(parent)) carried.add(parent);
    }
    const order = [...sketches, ...letters.filter((letter) => !sketches.includes(letter))];
    return {
      band: {
        sources: [...ports.map((w) => ({ n: CYCLE_MAP_PORT + w, waits: [], from: [] })), ...entries],
        sketches: order.filter((letter) => own.has(letter) || carried.has(letter)),
        carried: order.filter((letter) => carried.has(letter)),
        ports,
      },
      members,
      feeds,
    };
  };
  // Measured with no `room`: every fan one column wide, a block's narrowest form.
  const fits = (band: Omit<CycleMapBand, "exits" | "sketchExits">): boolean => {
    const drawn = layoutCycleMap(sealCycleMap(band.sources, band.sketches, follows, band.carried).entries, { size });
    return cycleMapFits(drawn.cols, drawn.gaps, size, drawn.thin.filter(Boolean).length, room);
  };

  const built: Array<ReturnType<typeof build>> = [];
  for (let start = 0; start < depthCols; ) {
    let end = start;
    let made = build(start, end);
    while (end + 1 < depthCols) {
      const wider = build(start, end + 1);
      if (!fits(wider.band)) break;
      made = wider;
      end += 1;
    }
    built.push(made);
    start = end + 1;
  }
  const kept = built.filter((b) => b.band.sources.length > 0 || b.band.sketches.length > 0);
  const exitsOf = new Map<number, number[]>();
  for (const b of kept) for (const [w, dependents] of b.feeds) exitsOf.set(w, [...(exitsOf.get(w) ?? []), ...dependents]);
  const referred = new Set(kept.flatMap((b) => b.band.carried));
  return kept.map((b) => ({
    ...b.band,
    exits: new Map(b.members.filter((s) => exitsOf.has(s.n)).map((s) => [s.n, exitsOf.get(s.n)!])),
    sketchExits: b.band.sketches.filter((letter) => referred.has(letter) && !b.band.carried.includes(letter)),
  }));
}

/** A cycle's map as a host draws it: its bands, and the measures they are drawn at. */
export interface CycleMapFitted {
  bands: readonly CycleMapBand[];
  scale: CycleMapScale;
}

/**
 * A cycle's map fitted to a host's room, or drawn whole at `size` where there
 * is none. Marks of one width are cut into bands at that width. Titled marks
 * share the room: the bands are cut with every tile at its least, and then one
 * width is chosen for the whole map, the widest at which every band still
 * stands in the room, so the fullest band fills it and a few px too few narrow
 * the tiles rather than cost a column. A band that cannot be cut narrower takes
 * the tiles below their least before it stands past its host.
 */
export function fitCycleMap(
  sources: readonly CycleMapSource[],
  sketches: readonly string[],
  follows: ReadonlyMap<string, string>,
  room: CycleMapRoom | null,
  size: CycleMapScale,
): CycleMapFitted {
  const { elastic } = measuresOf(size);
  if (room === null || elastic === undefined) return { bands: cycleMapBands(sources, sketches, follows, room, size), scale: size };
  const least = atTileWidth(size, elastic.least);
  const bands = cycleMapBands(sources, sketches, follows, room, least);
  // With no room of its own a block stands one tile across, its narrowest form.
  const narrowest: CycleMapRoom = { ...room, width: 0 };
  // A shelf's mark is a tile too, and one alone has to stand in the room.
  let tileW = Math.min(elastic.most, room.width - measuresOf(size).pad * 2);
  for (const band of bands) {
    const sealed = sealCycleMap(band.sources, band.sketches, follows, band.carried);
    const drawn = layoutCycleMap(sealed.entries, { room: narrowest, size: least });
    const thins = drawn.thin.filter(Boolean).length;
    if (drawn.cols === thins) continue;
    const past = room.width - cycleMapWidthOf(drawn.cols, drawn.gaps, least, thins);
    tileW = Math.min(tileW, elastic.least + Math.floor(past / (drawn.cols - thins)));
  }
  return { bands, scale: atTileWidth(size, Math.max(CYCLE_DISC, tileW)) };
}

/** A size's measures with its tiles, and the sketches' cards with them, this wide, the gaps as they were. */
function atTileWidth(size: CycleMapScale, tileW: number): CycleMapMeasures {
  const d = measuresOf(size);
  return { ...d, tileW, seal: tileW, colW: tileW + (d.colW - d.tileW) };
}

/**
 * A tint for each entry with a wire still waited on, for the whole map, so a
 * reader can follow one entry's wires through a run of them: the chart
 * series in number order, less every series a want wears (`taken`), so a
 * tint never reads as a want's colour, and around again when there are
 * more entries than series. Entries are met in the order the bands give
 * them, each band's ports and then its entries, each by its waits in order.
 * An entry keeps its tint on every band, so its exit mark above and its
 * port below wear the one tint its wires do. An entry that has joined
 * (`joined`) takes none: its wires are met, and wear the success tone, and
 * a wait on a number not on the map takes none. With every series taken
 * there are no tints.
 */
export function cycleMapTints(
  bands: readonly CycleMapBand[],
  joined: (n: number) => boolean,
  taken: readonly (number | undefined)[] = [],
): ReadonlyMap<number, number> {
  const free = [1, 2, 3, 4, 5, 6, 7, 8].filter((h) => !taken.includes(h));
  const out = new Map<number, number>();
  if (free.length === 0) return out;
  const known = new Set(bands.flatMap((band) => band.sources.map((s) => s.n)));
  for (const band of bands) {
    for (const s of band.sources) {
      for (const w of s.waits) {
        const n = cycleMapPortEntry(w);
        if (out.has(n) || !known.has(n) || joined(n)) continue;
        out.set(n, free[out.size % free.length]!);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

/**
 * What the map is drawn at: two sizes of disc, the larger and the compact one
 * a sidebar draws, and `titled`, whose marks are wide enough to say their
 * words beside the full size's disc.
 */
export type CycleMapSize = "full" | "compact" | "titled";

/** A size's measures, in px. */
export interface CycleMapMeasures {
  /** From one column's left edge to the next's. */
  colW: number;
  /** From one row's top edge to the next's. */
  rowH: number;
  tileW: number;
  tileH: number;
  /**
   * A seal's diameter. A seal is centred on its row's middle and stands at its
   * seat's near side, so one taller than the tile reaches into the row gap.
   */
  seal: number;
  /** A seal's height, where it is no circle but a card `seal` wide. */
  sealH?: number;
  /** Around the whole map. */
  pad: number;
  /** How far a block's frame stands out from its tiles. */
  blockPad: number;
  /** How tall a shelf's heading stands above its frame. */
  shelfHead: number;
  /**
   * A wire's measures: how far past a gap's left edge its first lane
   * stands, the pitch from one lane to the next, and the length of the
   * arrowhead the diagram pen draws at this size. A gap holds as many lanes
   * as leave each wire's last run at least a head long
   * (`cycleMapGapLanes`), and widens by one pitch for each lane past that.
   */
  lead: number;
  pitch: number;
  head: number;
  /** The least and most a tile is drawn wide, where tiles share their host's width (`fitCycleMap`). */
  elastic?: { least: number; most: number };
  /** What the gap between columns is drawn in to for an open mark. Absent, it keeps its width. */
  openGap?: number;
}

/**
 * The one diameter of every round mark on a cycle surface: a map's tile and
 * seal, a port, the emblem disc in a cycle's header (`.cycle-rail-emblem`
 * in `cycle-rail.css`), and the shade's lane disc, which wears that class.
 * The CSS states it as a literal, and a test holds the two to one value.
 */
export const CYCLE_DISC = 28;

/**
 * Each size's measures. A tile is the compact callsign drawn as a circle
 * {@link CYCLE_DISC} across, holding its lane number alone, one or two
 * digits, and a seal is the same circle. The full size keeps a 38 px wire gap
 * between columns and the compact size a 28 px one. A row's 10 px gap below
 * a tile is the want bars' room and the wires' turn.
 *
 * A titled mark is a card holding the full size's disc and two lines of words.
 * A sketch's card is a tile's size, so its wires leave its right edge. Its
 * width here is what it is drawn at until its host is measured; from then on it
 * is between the two `elastic` widths.
 */
export const CYCLE_MAP_MEASURES: Readonly<Record<CycleMapSize, CycleMapMeasures>> = {
  full: { colW: CYCLE_DISC + 38, rowH: 44, tileW: CYCLE_DISC, tileH: CYCLE_DISC, seal: CYCLE_DISC, pad: 10, blockPad: 4, shelfHead: 20, lead: 6, pitch: 6, head: 9, openGap: 24 },
  compact: { colW: CYCLE_DISC + 28, rowH: 38, tileW: CYCLE_DISC, tileH: CYCLE_DISC, seal: CYCLE_DISC, pad: 6, blockPad: 3, shelfHead: 17, lead: 4, pitch: 3.5, head: 6.5 },
  titled: { colW: 196 + 40, rowH: 44 + 14, tileW: 196, tileH: 44, seal: 196, sealH: 44, pad: 12, blockPad: 4, shelfHead: 20, lead: 6, pitch: 6, head: 9, elastic: { least: 160, most: 240 } },
};

/**
 * What a layout or a geometry is measured at: one of the map's sizes, or a
 * size's measures given whole, which is how a spike draws a proposed tile
 * before it is one of the sizes.
 */
export type CycleMapScale = CycleMapSize | CycleMapMeasures;

/** The measures a scale names. */
export const measuresOf = (scale: CycleMapScale): CycleMapMeasures =>
  typeof scale === "string" ? CYCLE_MAP_MEASURES[scale] : scale;

/**
 * How far short of the shape it points at a wire's arrowhead stops, in px, at
 * either size: past the chosen mark's reach (a 1 px ring 1 px out, in
 * `cycle-map.css`) by one pixel more, so a head and the ring never meet.
 */
export const CYCLE_MAP_WIRE_GAP = 3;

/**
 * Where one mark is drawn. A seal is `seal` across, and as tall unless its
 * measures say otherwise, and a reference is a bare disc; each is centred on
 * its row's middle at its seat's near side.
 */
export interface CycleMapBox {
  n: number;
  seal: boolean;
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where a block's frame is drawn: outset around its tiles, the mark its wires end on. */
export interface CycleMapBlockBox {
  members: readonly number[];
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A point on the map, in px. */
export type CycleMapPoint = readonly [number, number];

/**
 * One wire: its route, a right-angled run of points from its mark's right
 * edge to the tip of its head. How it looks is the diagram pen's: the map
 * hands the route to `cycleMapWireSource` and the engine draws it.
 */
export interface CycleMapStroke {
  from: number;
  to: number;
  /** The entries at each end: one, or a block's members. */
  fromAll: readonly number[];
  toAll: readonly number[];
  /** Consecutive points differ on one axis only; the last run points right. */
  points: readonly CycleMapPoint[];
}

export interface CycleMapGeometry {
  width: number;
  height: number;
  boxes: readonly CycleMapBox[];
  blocks: readonly CycleMapBlockBox[];
  strokes: readonly CycleMapStroke[];
}

/** The exit mark's side, how far its foot drops below its mark, and the clear room it keeps from a wire, in px. */
const EXIT_SIDE = 16;
const EXIT_DROP = 8;
const EXIT_CLEAR = 3;

/**
 * How far past its mark's right edge an exit mark stands, in px: one, or
 * past the wires that run down or up beside the mark's lower corner, so the
 * arrow is never drawn on one. Where the gap has no room past them it stands at
 * one. Only a gap holds such a wire, so past the last column it is always one.
 */
export function cycleMapExitPast(geometry: CycleMapGeometry, box: CycleMapBox): number {
  const right = box.left + box.width;
  const foot = box.top + box.height + EXIT_DROP;
  const lanes: number[] = [];
  for (const { points } of geometry.strokes) {
    for (let i = 1; i < points.length; i += 1) {
      const [x, y] = points[i - 1]!;
      const [toX, toY] = points[i]!;
      if (x === toX && x > right && Math.min(y, toY) < foot && Math.max(y, toY) > foot - EXIT_SIDE) lanes.push(x - right);
    }
  }
  let past = 1;
  for (const lane of lanes.sort((a, b) => a - b)) {
    if (lane >= past + EXIT_SIDE + EXIT_CLEAR) break;
    past = lane + EXIT_CLEAR;
  }
  const next = Math.min(...geometry.boxes.map((b) => b.left - right).filter((gap) => gap > 0));
  return past + EXIT_SIDE <= next ? past : 1;
}

/**
 * How many lanes a gap holds at a size before it widens: as many as leave a
 * wire's last run, from its lane to the tip of its head short of a block's
 * frame, at least a head long.
 */
export function cycleMapGapLanes(size: CycleMapScale): number {
  const d = measuresOf(size);
  const room = d.colW - d.tileW - d.blockPad - CYCLE_MAP_WIRE_GAP - d.head - d.lead;
  return Math.max(1, Math.floor(room / d.pitch) + 1);
}

/**
 * A reference's diameter: the map's one disc, at every size. It holds a letter
 * or a number and no words, since the mark with the words is on the band above.
 */
const refDisc = (d: CycleMapMeasures): number => Math.min(CYCLE_DISC, d.tileW, d.tileH);

/** How far a gap holding `lanes` lanes widens at a size, in px. */
const widening = (d: CycleMapMeasures, lanes: number, size: CycleMapScale): number =>
  Math.max(0, lanes - cycleMapGapLanes(size)) * d.pitch;

/**
 * How wide a map `cols` map columns wide is drawn at a size, `thins` of them
 * holding references alone and its gaps widened for `gaps` lanes: what
 * `cycleMapGeometry` gives as its width.
 */
export function cycleMapWidthOf(cols: number, gaps: readonly number[], size: CycleMapScale, thins = 0): number {
  const d = measuresOf(size);
  if (cols === 0) return 0;
  return (
    d.pad * 2 +
    cols * d.colW -
    (d.colW - d.tileW) -
    thins * (d.tileW - refDisc(d)) +
    gaps.reduce((sum, lanes) => sum + widening(d, lanes, size), 0)
  );
}

const yOf = (d: CycleMapMeasures, seat: CycleMapSeat): number => d.pad + seat.row * d.rowH + d.tileH / 2;

/**
 * Where the depth columns stand in pixels. A column is as wide as its span of
 * map columns, or as a reference's disc where it holds references alone, and
 * each gap before it as wide as its lanes need, so its left edge is the sum of
 * those.
 */
interface Columns {
  left: (col: number) => number;
  /** The right edge of the column's last tile: the left edge of the gap after it. */
  right: (col: number) => number;
  /** From one lane to the next in the gap after a column, where it is not the size's own pitch. */
  pitch?: (col: number) => number;
}

function columnsOf(
  d: CycleMapMeasures,
  layout: CycleMapLayout,
  size: CycleMapScale,
): Columns {
  const widthOf = (col: number): number =>
    layout.thin[col] === true ? refDisc(d) : ((layout.spans[col] ?? 1) - 1) * d.colW + d.tileW;
  const left = (col: number): number => {
    let start = d.pad;
    for (let c = 0; c < col; c += 1) start += widthOf(c) + (d.colW - d.tileW) + widening(d, layout.gaps[c] ?? 0, size);
    return start;
  };
  return { left, right: (col) => left(col) + widthOf(col) };
}

/** A wire's end on a block: its frame, and the height at the frame's middle. */
interface BlockEnd {
  frame: CycleMapBlockBox;
  mid: number;
}

/** A route with no repeated point and no point in the middle of a straight run. */
function simplify(points: readonly CycleMapPoint[]): CycleMapPoint[] {
  const out: CycleMapPoint[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last !== undefined && last[0] === p[0] && last[1] === p[1]) continue;
    const before = out[out.length - 2];
    if (before !== undefined && last !== undefined) {
      const sameX = before[0] === last[0] && last[0] === p[0];
      const sameY = before[1] === last[1] && last[1] === p[1];
      if (sameX || sameY) out.pop();
    }
    out.push(p);
  }
  return out;
}

/**
 * A wire's route. It leaves its mark's right edge, a block's frame or a tile,
 * and runs right; in each gap where its row changes it turns down or up in
 * its lane and on into the next column; across a held seat it runs straight.
 * It ends at the tip of its head, short of a tile's or a block's left edge by
 * `CYCLE_MAP_WIRE_GAP`. A seal and a reference stand at their seat's near
 * side, so a wire out of one leaves its own right edge, `fromWidth` in.
 */
function wirePoints(
  d: CycleMapMeasures,
  columns: Columns,
  wire: CycleMapWire,
  fromWidth: number,
  fromBlock: BlockEnd | undefined,
  toBlock: BlockEnd | undefined,
): CycleMapPoint[] {
  return simplify(
    wireTurns(d, columns, wire.seats, wire.lanes, (seat) => yOf(d, seat), fromWidth, fromBlock, toBlock),
  );
}

/**
 * A wire's route with a turn written in every gap it crosses, whether its
 * height changes there or not, so two routes over the same seats have as many
 * points and each can be read against the other's. A turn of no height stands
 * in the lane given for it, short of the gap's far side by a head, or in the
 * middle of its run where it has none.
 */
function wireTurns(
  d: CycleMapMeasures,
  columns: Columns,
  seats: readonly CycleMapSeat[],
  lanes: readonly (number | null)[],
  yOfSeat: (seat: CycleMapSeat) => number,
  fromWidth: number,
  fromBlock: BlockEnd | undefined,
  toBlock: BlockEnd | undefined,
): CycleMapPoint[] {
  const first = seats[0]!;
  let x = fromBlock === undefined ? columns.left(first.col) + fromWidth : fromBlock.frame.left + fromBlock.frame.width;
  let y = fromBlock === undefined ? yOfSeat(first) : fromBlock.mid;
  const points: CycleMapPoint[] = [[x, y]];
  for (let i = 1; i < seats.length; i += 1) {
    const from = seats[i - 1]!;
    const seat = seats[i]!;
    const last = i === seats.length - 1;
    const toY = last && toBlock !== undefined ? toBlock.mid : yOfSeat(seat);
    const toX = last
      ? (toBlock === undefined ? columns.left(seat.col) : toBlock.frame.left) - CYCLE_MAP_WIRE_GAP
      : columns.left(seat.col);
    const lane = lanes[i - 1] ?? null;
    const inLane = columns.right(from.col) + d.lead + (lane ?? 0) * (columns.pitch?.(from.col) ?? d.pitch);
    const laneX = lane === null ? (x + toX) / 2 : toY === y ? Math.min(inLane, toX - d.head) : inLane;
    points.push([laneX, y], [laneX, toY], [toX, toY]);
    y = toY;
    x = toX;
    if (!last) {
      x = columns.right(seat.col);
      points.push([x, y]);
    }
  }
  return points;
}

/**
 * A layout in pixels at one size: the map's extent, each tile's and seal's
 * box, each block's frame, and each wire's route. A block's tiles stand at
 * the map's own column pitch, so a block `across` tiles wide fills exactly
 * `across` map columns; a gap that needs more lanes than it holds widens.
 */
export function cycleMapGeometry(layout: CycleMapLayout, size: CycleMapScale): CycleMapGeometry {
  const d = measuresOf(size);
  const sealH = d.sealH ?? d.seal;
  const empty = layout.cols === 0 || layout.rows === 0;
  // One left edge: every first mark, a tile in a block's frame among them,
  // starts on the map's pad. A block's frame stands out from its tiles, so a
  // frame in the first column hangs into the pad, which is wider than the
  // frame's outset at both sizes.
  const columns = columnsOf(d, layout, size);
  const ends: BlockEnd[] = layout.blocks.map((block) => {
    const top = d.pad + block.row * d.rowH;
    const tall = (block.down - 1) * d.rowH + d.tileH;
    return {
      frame: {
        members: block.members,
        left: columns.left(block.col) - d.blockPad,
        top: top - d.blockPad,
        width: (block.across - 1) * d.colW + d.tileW + d.blockPad * 2,
        height: tall + d.blockPad * 2,
      },
      mid: top + tall / 2,
    };
  });
  const endOf = (block: number | undefined): BlockEnd | undefined => (block === undefined ? undefined : ends[block]);
  const disc = refDisc(d);
  const refs = new Set(layout.nodes.filter((node) => node.ref === true).map((node) => node.n));
  /** A mark's width and height, by what it is. */
  const sizeOf = (n: number): { width: number; height: number } =>
    refs.has(n)
      ? { width: disc, height: disc }
      : n < 0
        ? { width: d.seal, height: sealH }
        : { width: d.tileW, height: d.tileH };
  return {
    width: empty ? 0 : cycleMapWidthOf(layout.cols, layout.gaps, size, layout.thin.filter(Boolean).length),
    height: empty ? 0 : d.pad * 2 + layout.rows * d.rowH - (d.rowH - d.tileH),
    boxes: layout.nodes.map((node) => {
      const { width, height } = sizeOf(node.n);
      return {
        n: node.n,
        seal: node.n < 0,
        left: columns.left(node.col) + (node.slot ?? 0) * d.colW,
        top: d.pad + node.row * d.rowH + (d.tileH - height) / 2,
        width,
        height,
      };
    }),
    blocks: ends.map((end) => end.frame),
    strokes: layout.wires.map((wire) => {
      const fromBlock = endOf(wire.fromBlock);
      const toBlock = endOf(wire.toBlock);
      const points = wirePoints(d, columns, wire, sizeOf(wire.from).width, fromBlock, toBlock);
      return {
        from: wire.from,
        to: wire.to,
        fromAll: fromBlock?.frame.members ?? [wire.from],
        toAll: toBlock?.frame.members ?? [wire.to],
        points,
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// Opening a mark in place
// ---------------------------------------------------------------------------

/** One mark opened where it stands. Several can be, each beside the others. */
export interface CycleMapOpening {
  /** The mark's number in the geometry: an entry's, or a seal's negative one. */
  n: number;
  /** Its size once open. A side smaller than the closed mark's leaves that side as it is. */
  width: number;
  height: number;
}

/**
 * One plane closed, and the same plane with each set of its marks open that
 * was asked for: the same marks, blocks and wires in the same order, and each
 * wire with as many points in every one, so a number in one goes to its fellow
 * in another ({@link cycleMapBetween}). A wire's points may repeat, or lie
 * along one run.
 */
export interface CycleMapSpread {
  /** The closed plane, then one plane for each set, in the order asked. */
  steps: readonly CycleMapGeometry[];
  /** The first step. */
  closed: CycleMapGeometry;
  /** The last step. */
  open: CycleMapGeometry;
}

/**
 * The narrowest that marks open beside each other on one band are kept, in px:
 * less than {@link CYCLE_MAP_OPEN_LEAST}, since each gives the others width,
 * and still a column of text to read. Where they would stand narrower, some
 * have to shut ({@link cycleMapKept}).
 */
export const CYCLE_MAP_SHARED_LEAST = 200;

/**
 * Which of a plane's open marks stay open where not all of them have room:
 * the one opened last, and of the rest, latest first, each that `fits` with
 * the ones kept so far. `marks` is in the order they were opened, and so is
 * the answer.
 */
export function cycleMapKept(marks: readonly number[], fits: (marks: readonly number[]) => boolean): number[] {
  let kept = marks.slice(-1);
  for (let i = marks.length - 2; i >= 0; i -= 1) if (fits([marks[i]!, ...kept])) kept = [marks[i]!, ...kept];
  return kept;
}

/**
 * The closest two lanes are drawn, in px, where an open mark's gaps have no
 * more room to give: about what they are on the compact map.
 */
const CYCLE_MAP_LEAST_PITCH = 3;

/** A width that can be drawn in, and the least it goes to. */
interface Slack {
  px: number;
  least: number;
}

/**
 * Draw widths in, a px at a time from whichever has the most left to give,
 * until the plane stands within `width` or nothing more can go. `slacks` is
 * asked for each px, since which widths a plane's own width rests on can change
 * as they are drawn in.
 */
function drawIn(slacks: () => readonly Slack[], width: number, total: () => number): void {
  while (total() > width) {
    let most: Slack | null = null;
    for (const s of slacks()) if (s.px > s.least && (most === null || s.px - s.least > most.px - most.least)) most = s;
    if (most === null) return;
    most.px = Math.max(most.least, most.px - 1);
  }
}

/**
 * A plane laid out closed, and once for each of `sets`, with that set's marks
 * open; or null when one of them is not a mark that opens here: a reference,
 * or no mark of this plane.
 *
 * **Across**, a mark opens to `opening.width` in the `width` px its plane may
 * stand in (`CycleMapRoom.width`; `Infinity` where there is no such limit). It
 * takes first what the plane leaves of that room, which moves nothing but the
 * columns past it. The rest comes evenly from the other columns: from titled
 * marks down to {@link CYCLE_MAP_NARROW}, from the gaps between discs down to
 * `openGap`. Only then does the mark settle for less, to
 * {@link CYCLE_MAP_OPEN_LEAST}, and after that its neighbours narrow to a bare
 * disc and the gaps to what their wires' turns take, the lanes last of all
 * drawn closer ({@link CYCLE_MAP_LEAST_PITCH}). So the plane's two edges
 * hold, and a mark at the right one grows to the left. Another mark in the
 * opened one's column keeps its own width. Marks open in different columns
 * give way to each other evenly, and ones open in one column share its width.
 *
 * **Down**, what stands under the mark in its own column moves by what the mark
 * gained, and every other column keeps its rows. Under several, it moves by
 * what they all gained.
 *
 * A block's grid keeps both rules within itself. A mark opened in one takes
 * width from the tiles beside it as from any other column's, and moves down
 * only the tiles under it in its own column of the grid. The block is then as
 * tall as its tallest column, and what stands under the block moves by what
 * the block gained. Its wires still meet it at the height they did.
 *
 * The wires are routed again for where their ends now stand: a wire that ran
 * straight may need a turn, and its lane is chosen with the others in its gap.
 */
export function spreadCycleMap(
  layout: CycleMapLayout,
  size: CycleMapScale,
  sets: readonly (readonly CycleMapOpening[])[],
  width: number,
): CycleMapSpread | null {
  const opens = new Set(layout.nodes.filter((node) => node.ref !== true).map((node) => node.n));
  if (sets.some((set) => set.some((opening) => !opens.has(opening.n)))) return null;
  const d = measuresOf(size);
  const closed = cycleMapGeometry(layout, size);
  const routes: PlaneRoute[] = [
    {
      plane: closed,
      columns: columnsOf(d, layout, size),
      lanes: layout.wires.map((wire) => wire.lanes),
      y: (seat) => yOf(d, seat),
      ends: layout.blocks.map((block, i): BlockEnd => ({ frame: closed.blocks[i]!, mid: midOfBlock(d, block) })),
    },
    ...sets.map((set) => openPlane(layout, size, closed, set, width)),
  ];
  const endOf = (list: readonly BlockEnd[], i: number | undefined): BlockEnd | undefined =>
    i === undefined ? undefined : list[i];
  // Every route of a wire is written in full. Where it turns on some planes
  // alone, the others hold that turn's place in the same lane, at no height.
  const steps = routes.map(({ plane, columns, lanes, y, ends }): CycleMapGeometry => {
    const widths = new Map(plane.boxes.map((box) => [box.n, box.width]));
    return {
      ...plane,
      strokes: layout.wires.map((wire, w) => ({
        ...closed.strokes[w]!,
        points: wireTurns(
          d,
          columns,
          wire.seats,
          lanes[w]!.map((lane, i) => lane ?? routes.map((route) => route.lanes[w]![i] ?? null).find((other) => other !== null) ?? null),
          y,
          widths.get(wire.from)!,
          endOf(ends, wire.fromBlock),
          endOf(ends, wire.toBlock),
        ),
      })),
    };
  });
  return { steps, closed: steps[0]!, open: steps[steps.length - 1]! };
}

/** The middle of a block's frame, where its wires meet it, on the closed plane. */
const midOfBlock = (d: CycleMapMeasures, block: CycleMapBlock): number =>
  d.pad + block.row * d.rowH + ((block.down - 1) * d.rowH + d.tileH) / 2;

/** A plane laid out, and what its wires are routed by. */
interface PlaneRoute {
  /** Its strokes are the closed plane's, to be routed again. */
  plane: CycleMapGeometry;
  columns: Columns;
  /** Each wire's lanes, in the wires' order. */
  lanes: readonly (readonly (number | null)[])[];
  y: (seat: CycleMapSeat) => number;
  ends: readonly BlockEnd[];
}

/** A plane with these marks open, by the rules {@link spreadCycleMap} states. */
function openPlane(
  layout: CycleMapLayout,
  size: CycleMapScale,
  closed: CycleMapGeometry,
  openings: readonly CycleMapOpening[],
  width: number,
): PlaneRoute {
  const d = measuresOf(size);
  const openingOf = new Map(openings.map((opening) => [opening.n, opening]));
  const boxAt = new Map(closed.boxes.map((box) => [box.n, box]));
  const depthCols = layout.spans.length;
  const marks = layout.nodes.filter((node) => openingOf.has(node.n));
  /** What a mark gains in height: nothing unless it is open. */
  const gainedBy = (node: CycleMapNode): number =>
    Math.max(0, (openingOf.get(node.n)?.height ?? 0) - boxAt.get(node.n)!.height);
  const sumOf = (nodes: readonly CycleMapNode[]): number => nodes.reduce((all, node) => all + gainedBy(node), 0);

  // The blocks marks stand open in, and what each gains in height: how far the
  // furthest of its grid's columns comes past the grid's last row.
  const homes = layout.blocks
    .map((block) => ({ block, members: layout.nodes.filter((node) => block.members.includes(node.n)) }))
    .filter(({ members }) => members.some((node) => openingOf.has(node.n)))
    .map(({ block, members }) => ({
      block,
      members,
      pushed: Math.max(
        ...members.map(({ slot }) => {
          const under = members.filter((node) => node.slot === slot);
          const last = Math.max(...under.map((node) => node.row));
          return Math.max(0, sumOf(under) - (block.row + block.down - 1 - last) * d.rowH);
        }),
      ),
    }));
  const homeOf = (node: CycleMapNode) => homes.find(({ members }) => members.includes(node));
  const lone = marks.filter((node) => homeOf(node) === undefined);

  // Down: a seat under an open mark in its column, or under the block one
  // stands in, moves by what that gained, a held one too.
  const pushes = [
    ...lone.map((node) => ({ col: node.col, row: node.row, by: gainedBy(node) })),
    ...homes.map(({ block, pushed }) => ({ col: block.col, row: block.row + block.down - 1, by: pushed })),
  ];
  const downBy = (seat: CycleMapSeat): number =>
    pushes.reduce((all, push) => all + (seat.col === push.col && seat.row > push.row ? push.by : 0), 0);
  /** A mark's own move down: in a block one stands open in, by what gained above it in its column of the grid too. */
  const markDownBy = (node: CycleMapNode): number =>
    downBy(node) + sumOf((homeOf(node)?.members ?? []).filter((other) => other.slot === node.slot && other.row < node.row));
  const yNow = (seat: CycleMapSeat): number => yOf(d, seat) + downBy(seat);
  const midOf = (block: CycleMapBlock): number => midOfBlock(d, block) + downBy(block);
  const blockAt = (i: number | undefined): CycleMapBlock | undefined => (i === undefined ? undefined : layout.blocks[i]);
  const { gaps, lanes } = lanesFor(
    layout.wires.map((wire) => {
      const from = blockAt(wire.fromBlock);
      const to = blockAt(wire.toBlock);
      const ys = wire.seats.map(yNow);
      if (from !== undefined) ys[0] = midOf(from);
      if (to !== undefined) ys[ys.length - 1] = midOf(to);
      return { from: wire.from, cols: wire.seats.map((seat) => seat.col), ys };
    }),
    depthCols,
  );

  // Across: each depth column's tiles, the gaps between them inside a block,
  // and the gap after the column.
  const disc = refDisc(d);
  const gap = d.colW - d.tileW;
  /** What a gap's turns take: its lanes, and a last run as long as a head. */
  const turnsTake = (count: number, pitch = d.pitch): number =>
    d.lead + Math.max(0, count - 1) * pitch + d.head + CYCLE_MAP_WIRE_GAP + d.blockPad;
  const narrow = Math.min(d.tileW, CYCLE_MAP_NARROW);
  const drawnGap = Math.min(gap, d.openGap ?? gap);
  const columns = layout.spans.map((span, col) => ({
    tiles: Array.from({ length: span }, (): Slack =>
      layout.thin[col] === true ? { px: disc, least: disc } : { px: d.tileW, least: narrow },
    ),
    inner: Array.from({ length: span - 1 }, (): Slack => ({ px: gap, least: drawnGap })),
  }));
  const between = gaps.map((count, g): Slack => {
    const px = gap + widening(d, Math.max(count, layout.gaps[g]!), size);
    return { px, least: Math.min(px, Math.max(drawnGap, turnsTake(count))) };
  });
  // The width of the marks open in one column, or in one column of a block's
  // grid: one width, since they stand one under another. `was` is the closed
  // width it never goes under.
  const acrosses = new Map<Slack, { was: number }>();
  const acrossOf = (nodes: readonly CycleMapNode[]): Slack => {
    const was = Math.max(...nodes.map((node) => boxAt.get(node.n)!.width));
    const wanted = Math.max(...nodes.map((node) => openingOf.get(node.n)!.width));
    const across = { px: Math.max(was, wanted), least: Math.max(was, Math.min(wanted, CYCLE_MAP_OPEN_LEAST)) };
    acrosses.set(across, { was });
    return across;
  };
  type Row = (typeof columns)[number];
  // The rows of widths the open marks stand in: a block's, with each open mark
  // in its own slot, or one for the marks a column has open alone. The rest of
  // a column keeps the column's.
  const blockRows = new Map(
    homes.map(({ block, members }): [CycleMapBlock, Row] => [
      block,
      {
        tiles: Array.from({ length: block.across }, (_, k): Slack => {
          const here = members.filter((node) => (node.slot ?? 0) === k && openingOf.has(node.n));
          return here.length > 0 ? acrossOf(here) : { px: d.tileW, least: narrow };
        }),
        inner: Array.from({ length: block.across - 1 }, (): Slack => ({ px: gap, least: drawnGap })),
      },
    ]),
  );
  const loneRows = new Map(
    [...new Set(lone.map((node) => node.col))].map((col): [number, Row] => [
      col,
      { tiles: [acrossOf(lone.filter((node) => node.col === col))], inner: [] },
    ]),
  );
  /** Every row of a column, the ones with a mark open in them first. */
  const rowsOf = columns.map((column, col): Row[] => {
    const loneRow = loneRows.get(col);
    return [
      ...homes.filter(({ block }) => block.col === col).map(({ block }) => blockRows.get(block)!),
      ...(loneRow !== undefined ? [loneRow] : []),
      column,
    ];
  });
  const sum = (slacks: readonly Slack[]): number => slacks.reduce((all, s) => all + s.px, 0);
  const wide = (row: Row): number => sum(row.tiles) + sum(row.inner);
  // A column is as wide as the widest of its rows, so only that one has
  // anything to give.
  const widest = (col: number): Row => rowsOf[col]!.reduce((most, row) => (wide(row) > wide(most) ? row : most));
  const widthOf = (col: number): number => wide(widest(col));
  const total = (): number => d.pad * 2 + sum(between) + layout.spans.reduce((all, _, col) => all + widthOf(col), 0);

  const rows = rowsOf.flat();
  const giving = (): Row[] => columns.map((_, col) => widest(col));
  const tiles = (): Slack[] => giving().flatMap((row) => row.tiles.filter((tile) => !acrosses.has(tile)));
  const spaces = (): Slack[] => [...between, ...giving().flatMap((row) => row.inner)];
  const itself = (): Slack[] => giving().flatMap((row) => row.tiles.filter((tile) => acrosses.has(tile)));
  drawIn(() => [...tiles(), ...spaces()], width, total);
  drawIn(itself, width, total);
  for (const row of rows) for (const tile of row.tiles) if (!acrosses.has(tile)) tile.least = Math.min(tile.least, disc);
  drawIn(tiles, width, total);
  between.forEach((s, g) => (s.least = Math.min(s.least, turnsTake(gaps[g]!))));
  for (const row of rows) for (const s of row.inner) s.least = Math.min(s.least, turnsTake(1));
  drawIn(spaces, width, total);
  between.forEach((s, g) => (s.least = Math.min(s.least, turnsTake(gaps[g]!, Math.min(d.pitch, CYCLE_MAP_LEAST_PITCH)))));
  drawIn(() => between, width, total);
  for (const [across, { was }] of acrosses) across.least = was;
  drawIn(itself, width, total);

  const lefts: number[] = [];
  for (let col = 0, x = d.pad; col < depthCols; col += 1) {
    lefts.push(x);
    x += widthOf(col) + (between[col]?.px ?? 0);
  }
  /** Where a row's tile at a slot starts, past its column's own left edge. */
  const slotAt = (row: Row, slot: number): number => sum(row.tiles.slice(0, slot)) + sum(row.inner.slice(0, slot));
  const placed: Columns = {
    left: (col) => lefts[col]!,
    right: (col) => lefts[col]! + widthOf(col),
    pitch: (col) => (gaps[col]! > 1 ? Math.min(d.pitch, (between[col]!.px - turnsTake(1)) / (gaps[col]! - 1)) : d.pitch),
  };

  const boxes = layout.nodes.map((node, i): CycleMapBox => {
    const box = closed.boxes[i]!;
    const home = homeOf(node);
    const opened = openingOf.has(node.n);
    const row = home !== undefined ? blockRows.get(home.block)! : opened ? loneRows.get(node.col)! : columns[node.col]!;
    const slot = node.slot ?? 0;
    const px = row.tiles[slot]!.px;
    return {
      ...box,
      left: placed.left(node.col) + slotAt(row, slot),
      top: box.top + markDownBy(node),
      width: opened ? px : node.ref === true ? box.width : Math.min(box.width, px),
      height: box.height + gainedBy(node),
    };
  });
  const ends = layout.blocks.map((block, i): BlockEnd => {
    const frame = closed.blocks[i]!;
    const row = blockRows.get(block) ?? columns[block.col]!;
    const last = block.across - 1;
    return {
      frame: {
        ...frame,
        left: placed.left(block.col) - d.blockPad,
        top: frame.top + downBy(block),
        width: slotAt(row, last) + row.tiles[last]!.px + d.blockPad * 2,
        height: frame.height + (homes.find((home) => home.block === block)?.pushed ?? 0),
      },
      mid: midOf(block),
    };
  });

  // A held seat is as tall as a row, as it is on the closed plane.
  const footOf = (seat: CycleMapSeat, down: number): number => d.pad * 2 + seat.row * d.rowH + d.tileH + down;
  const feet = [
    ...layout.nodes.map((node) => footOf(node, gainedBy(node) + markDownBy(node))),
    ...layout.wires.flatMap((wire) => wire.seats.slice(1, -1)).map((seat) => footOf(seat, downBy(seat))),
  ];
  return {
    plane: {
      width: total(),
      height: Math.max(closed.height, ...feet),
      boxes,
      blocks: ends.map((end) => end.frame),
      strokes: closed.strokes,
    },
    columns: placed,
    lanes,
    y: yNow,
    ends,
  };
}

/**
 * A number part of the way along a spread's steps, where each step opens one
 * mark more than the one before it and `grown` is how far each of those marks
 * has grown, from 0 to 1, the furthest first. It is what the first step gives,
 * and then each mark's share of what its step changes, so it is exact wherever
 * every mark is open or shut.
 */
export function cycleMapAlong(grown: readonly number[]): (valueAt: (step: number) => number) => number {
  const shares = grown.map((one) => Math.min(1, Math.max(0, one)));
  const part = shares.findIndex((share) => share < 1);
  const from = part === -1 ? shares.length : part;
  return (valueAt) => {
    let value = valueAt(from);
    for (let i = from; i < shares.length; i += 1) {
      if (shares[i]! > 0) value += (valueAt(i + 1) - valueAt(i)) * shares[i]!;
    }
    return value;
  };
}

/** A rectangle along a spread's steps, as {@link cycleMapAlong} gives a number. */
function rectAlong<T extends Rect>(at: ReturnType<typeof cycleMapAlong>, rects: readonly T[]): T {
  return {
    ...rects[0]!,
    left: at((s) => rects[s]!.left),
    top: at((s) => rects[s]!.top),
    width: at((s) => rects[s]!.width),
    height: at((s) => rects[s]!.height),
  };
}

/**
 * A plane part of the way along its steps ({@link cycleMapAlong}): every edge
 * and every turn of a wire that share of the way between its places. Two marks
 * apart on one axis on every step are apart on it all the way.
 */
export function cycleMapBetween({ steps, closed }: CycleMapSpread, grown: readonly number[]): CycleMapGeometry {
  const at = cycleMapAlong(grown);
  return {
    width: at((s) => steps[s]!.width),
    height: at((s) => steps[s]!.height),
    boxes: closed.boxes.map((_, i) => rectAlong(at, steps.map((step) => step.boxes[i]!))),
    blocks: closed.blocks.map((_, i) => rectAlong(at, steps.map((step) => step.blocks[i]!))),
    strokes: closed.strokes.map((stroke, w) => ({
      ...stroke,
      points: simplify(
        stroke.points.map(
          (_, i): CycleMapPoint => [at((s) => steps[s]!.strokes[w]!.points[i]![0]), at((s) => steps[s]!.strokes[w]!.points[i]![1])],
        ),
      ),
    })),
  };
}

type Rect = { left: number; top: number; width: number; height: number };

// ---------------------------------------------------------------------------
// The wires' pen
// ---------------------------------------------------------------------------

/**
 * The length of the diagram pen's arrowhead at its own scale, in px
 * (`HEAD` in `tuggraphics`' pen). The map asks the pen for its size's head,
 * so the scale it draws at is that head over this.
 */
export const CYCLE_MAP_PEN_HEAD = 11;

/** The scale the diagram pen draws a size's wires at. */
export function cycleMapWireScale(size: CycleMapScale): number {
  return measuresOf(size).head / CYCLE_MAP_PEN_HEAD;
}

/**
 * The engine's source for a plane's wires (`map_wires` in `tuggraphics`):
 * each stroke's route at the size's scale. No wire is dashed: one still
 * waited on is told from a met one by its ink alone, which the stylesheet
 * paints. The wires keep the strokes' order, so the engine's answer is read
 * back by index.
 */
export function cycleMapWireSource(strokes: readonly CycleMapStroke[], size: CycleMapScale): string {
  return JSON.stringify({
    scale: cycleMapWireScale(size),
    wires: strokes.map((s) => ({ points: s.points })),
  });
}

/**
 * A plane's wires drawn by the engine's `map_wires`, one per stroke and in
 * the strokes' order, or null for a stroke it would not draw. The engine
 * refuses a whole set when any wire in it is one it cannot draw, naming each
 * by its index, so the rest are asked for again without them: one bad route
 * costs its own wire and never the map's.
 */
export function drawCycleMapWires(
  mapWires: (source: string) => MapWiresOutcome,
  strokes: readonly CycleMapStroke[],
  size: CycleMapScale,
): (MapWirePath | null)[] {
  const first = mapWires(cycleMapWireSource(strokes, size));
  if (first.status === "done") return first.wires;
  const bad = new Set<number>();
  for (const e of first.errors) {
    const at = /^\/wires\/(\d+)\//.exec(e.path);
    if (at !== null) bad.add(Number(at[1]));
  }
  const drawn: (MapWirePath | null)[] = strokes.map(() => null);
  const keep = strokes.map((_, i) => i).filter((i) => !bad.has(i));
  if (bad.size === 0 || keep.length === 0) return drawn;
  const again = mapWires(
    cycleMapWireSource(
      keep.map((i) => strokes[i]!),
      size,
    ),
  );
  if (again.status === "done") keep.forEach((i, k) => (drawn[i] = again.wires[k] ?? null));
  return drawn;
}

// ---------------------------------------------------------------------------
// Shelves
// ---------------------------------------------------------------------------

/** What the shelves read of an entry with no brief: its number, its waits and its group. */
export interface CycleMapShelfSource {
  n: number;
  /** The waits still open, by number. */
  openWaits: readonly number[];
  /** The group a person gave it, absent for none. */
  group?: string;
}

/** One shelf: the entries with no brief in one group, or in none. */
export interface CycleMapShelfGroup {
  /** The group's label, or null for the entries with none. */
  group: string | null;
  /** In number order. */
  members: readonly number[];
  /** No member waits on another member: they can be briefed in any order. */
  anyOrder: boolean;
}

/**
 * The shelves for a cycle's entries with no brief: one per group, holding
 * its members in number order, and one for the entries with no group. A
 * shelf stands in the order of its first member, so the order is fixed by
 * the record and never by a group's name; an empty shelf is not made.
 */
export function cycleMapShelves(sources: readonly CycleMapShelfSource[]): CycleMapShelfGroup[] {
  const groups = new Map<string | null, CycleMapShelfSource[]>();
  for (const s of [...sources].sort((a, b) => a.n - b.n)) {
    const key = s.group !== undefined && s.group !== "" ? s.group : null;
    const list = groups.get(key);
    if (list === undefined) groups.set(key, [s]);
    else list.push(s);
  }
  return [...groups.entries()]
    .map(([group, list]) => {
      const held = new Set(list.map((s) => s.n));
      return {
        group,
        members: list.map((s) => s.n),
        anyOrder: list.every((s) => s.openWaits.every((n) => !held.has(n))),
      };
    })
    .sort((a, b) => a.members[0]! - b.members[0]!);
}

/** Where one shelf is drawn: its heading, its frame, and each mark on it. */
export interface CycleMapShelfGeometry {
  width: number;
  height: number;
  /** The heading's top-left corner and height; it runs as wide as the host allows. */
  head: { left: number; top: number; height: number };
  /** The fan block's frame, outset around the marks. */
  frame: { left: number; top: number; width: number; height: number };
  boxes: readonly CycleMapBox[];
}

/**
 * A shelf in pixels at one size: its heading on the first line, then its
 * marks on a grid as many across as the host's `room` holds (all of them on a
 * map that does not wrap), each a tile's size, on a frame the size of a
 * block's around them. Where marks open in place, no more stand across than
 * leave one of them room to open, as a band is cut ({@link cycleMapFits}). No
 * wire runs between a shelf's marks, so they stand at half the map's column
 * and row gaps ({@link cycleMapShelfPitch}).
 */
export function cycleMapShelfGeometry(
  members: readonly number[],
  room: CycleMapRoom | null,
  size: CycleMapScale,
): CycleMapShelfGeometry {
  const d = measuresOf(size);
  const pitch = cycleMapShelfPitch(size);
  const gap = pitch.colW - d.tileW;
  const narrow = Math.min(d.tileW, CYCLE_MAP_NARROW);
  const fits = (across: number): boolean => {
    if (room === null) return true;
    const inside = room.width - d.pad * 2;
    return (
      across * pitch.colW - gap <= inside &&
      (!room.opens || CYCLE_MAP_OPEN_LEAST + (across - 1) * (narrow + gap) <= inside)
    );
  };
  let across = Math.max(1, members.length);
  while (across > 1 && !fits(across)) across -= 1;
  const down = Math.max(1, Math.ceil(members.length / across));
  const top = d.pad + d.shelfHead + d.blockPad;
  const tall = (down - 1) * pitch.rowH + d.tileH;
  const wide = (across - 1) * pitch.colW + d.tileW;
  // One left edge: the heading and the shelf's marks stand where the map's
  // first marks start, and the frame hangs out around the marks, into the
  // pad.
  const edge = d.pad;
  return {
    width: d.pad * 2 + wide,
    height: top + tall + d.pad,
    head: { left: edge, top: d.pad, height: d.shelfHead },
    frame: {
      left: edge - d.blockPad,
      top: top - d.blockPad,
      width: wide + d.blockPad * 2,
      height: tall + d.blockPad * 2,
    },
    boxes: members.map((n, k) => ({
      n,
      seal: false,
      left: edge + (k % across) * pitch.colW,
      top: top + Math.floor(k / across) * pitch.rowH,
      width: d.tileW,
      height: d.tileH,
    })),
  };
}

/** A shelf closed, and with each set of its marks open that was asked for ({@link cycleMapShelfBetween}). */
export interface CycleMapShelfSpread {
  /** The closed shelf, then one for each set, in the order asked. */
  steps: readonly CycleMapShelfGeometry[];
  /** The first step. */
  closed: CycleMapShelfGeometry;
  /** The last step. */
  open: CycleMapShelfGeometry;
}

/**
 * A shelf laid out closed, and once for each of `sets`, with that set's marks
 * open; or null when one of them is not on it: a block's rules
 * ({@link spreadCycleMap}) on a grid with no wires. A mark takes the room the shelf leaves of `width`, then
 * width from the other columns evenly, to {@link CYCLE_MAP_NARROW} and then,
 * once it has settled for {@link CYCLE_MAP_OPEN_LEAST}, to a bare disc. Only the
 * marks under it in its own column move down. The gaps, which carry nothing,
 * stay as they are, and so does the heading.
 */
export function spreadCycleMapShelf(
  shelf: CycleMapShelfGeometry,
  size: CycleMapScale,
  sets: readonly (readonly CycleMapOpening[])[],
  width: number,
): CycleMapShelfSpread | null {
  if (sets.some((set) => set.some((opening) => !shelf.boxes.some((box) => box.n === opening.n)))) return null;
  const steps = [shelf, ...sets.map((set) => openShelf(shelf, size, set, width))];
  return { steps, closed: shelf, open: steps[steps.length - 1]! };
}

/** A shelf with these marks open, by the rules {@link spreadCycleMapShelf} states. */
function openShelf(
  shelf: CycleMapShelfGeometry,
  size: CycleMapScale,
  openings: readonly CycleMapOpening[],
  width: number,
): CycleMapShelfGeometry {
  const d = measuresOf(size);
  const gap = cycleMapShelfPitch(size).colW - d.tileW;
  const openingOf = new Map(openings.map((opening) => [opening.n, opening]));
  const gainedBy = (box: CycleMapBox): number => Math.max(0, (openingOf.get(box.n)?.height ?? 0) - box.height);
  const lefts = [...new Set(shelf.boxes.map((box) => box.left))].sort((a, b) => a - b);
  // One width for the marks open in one column, since they stand one under another.
  const acrosses = new Map<Slack, { was: number }>();
  const slots = lefts.map((left): Slack => {
    const here = shelf.boxes.filter((box) => box.left === left && openingOf.has(box.n));
    if (here.length === 0) return { px: d.tileW, least: Math.min(d.tileW, CYCLE_MAP_NARROW) };
    const was = Math.max(...here.map((box) => box.width));
    const wanted = Math.max(...here.map((box) => openingOf.get(box.n)!.width));
    const across = { px: Math.max(was, wanted), least: Math.max(was, Math.min(wanted, CYCLE_MAP_OPEN_LEAST)) };
    acrosses.set(across, { was });
    return across;
  });
  const others = slots.filter((s) => !acrosses.has(s));
  const opened = [...acrosses.keys()];
  const startOf = (k: number): number => d.pad + slots.slice(0, k).reduce((all, s) => all + s.px + gap, 0);
  const total = (): number => startOf(slots.length) - gap + d.pad;
  drawIn(() => others, width, total);
  drawIn(() => opened, width, total);
  for (const s of others) s.least = Math.min(s.least, refDisc(d));
  drawIn(() => others, width, total);
  for (const [across, { was }] of acrosses) across.least = was;
  drawIn(() => opened, width, total);

  const boxes = shelf.boxes.map((box): CycleMapBox => {
    const k = lefts.indexOf(box.left);
    const above = shelf.boxes.filter((other) => other.left === box.left && other.top < box.top);
    return {
      ...box,
      left: startOf(k),
      top: box.top + above.reduce((all, other) => all + gainedBy(other), 0),
      width: openingOf.has(box.n) ? slots[k]!.px : Math.min(box.width, slots[k]!.px),
      height: box.height + gainedBy(box),
    };
  });
  const footOf = (list: readonly CycleMapBox[]): number => Math.max(...list.map((box) => box.top + box.height));
  const pushed = Math.max(0, footOf(boxes) - footOf(shelf.boxes));
  return {
    width: total(),
    height: shelf.height + pushed,
    head: shelf.head,
    frame: { ...shelf.frame, width: shelf.frame.width + total() - shelf.width, height: shelf.frame.height + pushed },
    boxes,
  };
}

/** A shelf part of the way along its steps, as {@link cycleMapBetween} gives a plane. */
export function cycleMapShelfBetween({ steps, closed }: CycleMapShelfSpread, grown: readonly number[]): CycleMapShelfGeometry {
  const at = cycleMapAlong(grown);
  return {
    width: at((s) => steps[s]!.width),
    height: at((s) => steps[s]!.height),
    head: closed.head,
    frame: rectAlong(at, steps.map((step) => step.frame)),
    boxes: closed.boxes.map((_, i) => rectAlong(at, steps.map((step) => step.boxes[i]!))),
  };
}

/**
 * The pitch of a shelf's marks at one size: half the map's column and row
 * gaps, since a shelf carries no wires to make room for. The row gap keeps
 * at least {@link CYCLE_MAP_SHELF_MIN_ROW_GAP}, room for the want bars that
 * hang under each circle.
 */
export function cycleMapShelfPitch(size: CycleMapScale): { colW: number; rowH: number } {
  const d = measuresOf(size);
  const colGap = (d.colW - d.tileW) / 2;
  const rowGap = Math.max(CYCLE_MAP_SHELF_MIN_ROW_GAP, (d.rowH - d.tileH) / 2);
  return { colW: d.tileW + colGap, rowH: d.tileH + rowGap };
}

/** The least row gap on a shelf: the want bars hang 5 px under a circle. */
export const CYCLE_MAP_SHELF_MIN_ROW_GAP = 8;

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------

/** An entry's key, shared by its tile on the map and its place in a host's list. */
export const entryKey = (n: number): string => `e${n}`;

/** A sketch's key, shared by its seal on the map and its place in a host's list. */
export const sketchKey = (letter: string): string => `s${letter}`;

/** No selection. */
export const NO_PICKS: ReadonlySet<string> = new Set();
