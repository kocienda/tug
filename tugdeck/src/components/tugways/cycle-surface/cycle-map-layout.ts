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
 * A mark may open where it stands (`openCycleMap`, `openCycleMapShelf`). The
 * seats never change: the pixels right of the mark and the pixels under it
 * move over by what it gained, and everything drawn there goes with them.
 *
 * Everything here is pure. `layoutCycleMap` works in whole-number columns and
 * rows, `cycleMapGeometry` turns those into pixels at one of the two sizes,
 * and `cycleMapBands` folds a graph deeper than a host's width into bands of
 * one layout, joined by ports, and says which sketches each band seals.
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
}

export interface CycleMapSeat {
  col: number;
  row: number;
}

export interface CycleMapNode extends CycleMapSeat {
  n: number;
  /** A block member's place across its block's grid, from 0; absent outside a block. */
  slot?: number;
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
}

export interface CycleMapLayoutOptions {
  /** The columns the host holds. Absent, no fan is drawn as a block. */
  cols?: number;
  /**
   * The size the map is drawn at, which says how many lanes a gap holds
   * before it widens. With `cols`, a block widens only as far as leaves the
   * map, widened gaps and all, no wider than `cols` columns at this size.
   * Compact when absent.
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

/**
 * Seat every entry in a column and a row, and route every drawn wait between them.
 *
 * Within a column the sweep's order stands, and an entry with exactly one
 * drawn wait, or a seat a wire holds, takes its wait's row when that row is
 * free in its column, so a chain runs straight. Each wire turns in a lane of
 * the gap where its row changes; lanes are numbered so the turns cross as
 * little as their order can manage.
 *
 * Given the host's `cols`, a fan of `CYCLE_MAP_FAN_MIN` or more is seated as
 * one block: one node of the layered graph, several rows tall, with one wire
 * per wait into it and one per dependent out of it. Its depth column widens
 * into the columns the host has left, given to the tallest block first, so the
 * block fills the width before it adds rows, and never grows wider than it has
 * tiles. Without `cols` no block forms and every column is one wide.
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
    options.cols === undefined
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

  /** The map placed with `spare` of the host's columns given to its blocks. */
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

    // Lanes: in each gap, a wire whose row changes turns in a lane. The wires
    // out of one mark are one group in the gap after it, their trunk. Groups
    // whose turns overlap take different lanes, ordered so a turn crosses as
    // few of the others' runs as it can: a trunk first, then the wires going
    // down from the lowest start, then those going up from the highest.
    interface Group {
      gap: number;
      s: number;
      ends: number[];
      lo: number;
      hi: number;
      lane: number | null;
    }
    const groups = new Map<string, Group>();
    const keys = chains.map((chain, w) =>
      chain.ids.slice(0, -1).map((a, i): string | null => {
        const b = chain.ids[i + 1]!;
        const sa = seat.get(a)!;
        if (seat.get(b)!.col !== sa.col + 1) return null;
        const s = yAt(a);
        const e = yAt(b);
        const key = i === 0 ? `${sa.col}:${a}` : `${sa.col}:${w}:${i}`;
        const group = groups.get(key) ?? { gap: sa.col, s, ends: [], lo: s, hi: s, lane: null };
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
    const lanes = keys.map((list) => list.map((key) => (key === null ? null : groups.get(key)!.lane)));
    return { spans, acrossOf, downOf, seat, heights, gaps, lanes };
  };

  // Given the host's columns, the blocks widen only as far as leaves the map,
  // its widened gaps included, no wider than the host.
  let spare = (options.cols ?? 0) - depthCols;
  let placed = place(spare);
  if (options.cols !== undefined) {
    const room = cycleMapWidthOf(options.cols, [], size);
    while (spare > 0 && cycleMapWidthOf(placed.spans.reduce((a, b) => a + b, 0), placed.gaps, size) > room) {
      spare -= 1;
      placed = place(spare);
    }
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
      if (i === undefined) return { n: e.n, ...seat.get(`n${e.n}`)! };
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
 * A port of a folded band (`isCycleMapPort`) is seated as a seal is, in the
 * column just before the first entry that waits on it, so its wire is one
 * gap long and never passes a column of tiles.
 */
export function sealCycleMap(
  sources: readonly CycleMapSource[],
  sketches: readonly string[] = [],
  follows: ReadonlyMap<string, string> = new Map(),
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
        const parent = follows.get(letter);
        const seal = parent !== undefined && parent !== letter ? sealOf.get(parent) : undefined;
        return { n: sealOf.get(letter)!, waits: seal !== undefined ? [seal] : [], late: true };
      }),
      ...sources.map((s) => ({
        n: s.n,
        waits: [...s.waits, ...(headed.get(s.n) ?? [])],
        ...(isCycleMapPort(s.n) ? { late: true } : {}),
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

/**
 * How many of the map's columns a host `width` px wide holds: the widest
 * layout `cycleMapGeometry` draws no wider than that, with room past its
 * last column for an exit mark ({@link CYCLE_MAP_EXIT_REACH}) beyond what the
 * pad gives. Never fewer than two, a seal and the entry it heads.
 */
export function cycleMapCols(width: number, size: CycleMapScale): number {
  const d = measuresOf(size);
  const exit = Math.max(0, CYCLE_MAP_EXIT_REACH - d.pad);
  return Math.max(2, Math.floor((width - d.pad * 2 - exit + (d.colW - d.tileW)) / d.colW));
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
  /** The letters the band seals, in the cycle's order, the carried ones among them. */
  sketches: readonly string[];
  /**
   * The letters sealed here only so a link has somewhere to start: each is a
   * sketch one of the band's own follows, directly or through another carried
   * here, drawn again because its seal stands on another band.
   */
  carried: readonly string[];
  /** The entries of earlier bands this band's ports stand for, in the order first waited on. */
  ports: readonly number[];
  /** Each entry on this band a later band waits on, to the entries there that wait on it. */
  exits: ReadonlyMap<number, readonly number[]>;
}

/**
 * A cycle's map as bands: one band holding everything when `cols` is null,
 * else the whole graph laid out once and its columns broken into bands that
 * are each drawn no wider at `size` than `cols` columns. Every entry stands
 * on exactly one band, as one tile, and never again on another.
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
 * earlier band carries that sketch's seal too, and the one that follows,
 * back to a sketch on the band or to the want at the head of the line. So
 * every link into a seal is drawn on its band.
 *
 * The cut is measured with every fan one column wide, a block's narrowest
 * form. Laid out with the host's `cols` when it is drawn, a block widens
 * only into the columns its band has spare, so a band that fits narrow fits
 * blocked, and a fan, which stands in one column of the whole layout, is
 * never cut. A band holding a single column of the layout may still be
 * wider than `cols`.
 */
export function cycleMapBands(
  sources: readonly CycleMapSource[],
  sketches: readonly string[],
  follows: ReadonlyMap<string, string>,
  cols: number | null,
  size: CycleMapScale = "compact",
): CycleMapBand[] {
  if (cols === null) return [{ sources, sketches, carried: [], ports: [], exits: new Map() }];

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
      const walked = new Set([letter]);
      let parent = follows.get(letter);
      while (parent !== undefined && !walked.has(parent) && sketches.includes(parent) && !own.has(parent)) {
        carried.add(parent);
        walked.add(parent);
        parent = follows.get(parent);
      }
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
  // Measured with no `cols`: every fan one column wide, a block's narrowest form.
  const room = cycleMapWidthOf(cols, [], size);
  const fits = (band: Omit<CycleMapBand, "exits">): boolean => {
    const drawn = layoutCycleMap(sealCycleMap(band.sources, band.sketches, follows).entries, { size });
    return cycleMapWidthOf(drawn.cols, drawn.gaps, size) <= room;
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
  return kept.map((b) => ({
    ...b.band,
    exits: new Map(b.members.filter((s) => exitsOf.has(s.n)).map((s) => [s.n, exitsOf.get(s.n)!])),
  }));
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
 * A sketch's card is a tile's size, so its wires leave its right edge.
 */
export const CYCLE_MAP_MEASURES: Readonly<Record<CycleMapSize, CycleMapMeasures>> = {
  full: { colW: CYCLE_DISC + 38, rowH: 44, tileW: CYCLE_DISC, tileH: CYCLE_DISC, seal: CYCLE_DISC, pad: 10, blockPad: 4, shelfHead: 20, lead: 6, pitch: 6, head: 9 },
  compact: { colW: CYCLE_DISC + 28, rowH: 38, tileW: CYCLE_DISC, tileH: CYCLE_DISC, seal: CYCLE_DISC, pad: 6, blockPad: 3, shelfHead: 17, lead: 4, pitch: 3.5, head: 6.5 },
  titled: { colW: 196 + 40, rowH: 44 + 14, tileW: 196, tileH: 44, seal: 196, sealH: 44, pad: 12, blockPad: 4, shelfHead: 20, lead: 6, pitch: 6, head: 9 },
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

/** Where one tile or seal is drawn. A seal is `seal` across, and as tall unless its measures say otherwise, centred on its row's middle at its seat's near side. */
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

/** How far a gap holding `lanes` lanes widens at a size, in px. */
const widening = (d: CycleMapMeasures, lanes: number, size: CycleMapScale): number =>
  Math.max(0, lanes - cycleMapGapLanes(size)) * d.pitch;

/**
 * How wide a map `cols` map columns wide is drawn at a size, its gaps
 * widened for `gaps` lanes: what `cycleMapGeometry` gives as its width.
 */
export function cycleMapWidthOf(cols: number, gaps: readonly number[], size: CycleMapScale): number {
  const d = measuresOf(size);
  if (cols === 0) return 0;
  return d.pad * 2 + cols * d.colW - (d.colW - d.tileW) + gaps.reduce((sum, lanes) => sum + widening(d, lanes, size), 0);
}

const yOf = (d: CycleMapMeasures, seat: CycleMapSeat): number => d.pad + seat.row * d.rowH + d.tileH / 2;

/**
 * Where the depth columns stand in pixels. A column is as wide as its span of
 * map columns, and each gap before it as wide as its lanes need, so its left
 * edge is the sum of those; a span read past the layout's end is one.
 */
interface Columns {
  left: (col: number) => number;
  /** The right edge of the column's last tile: the left edge of the gap after it. */
  right: (col: number) => number;
}

function columnsOf(
  d: CycleMapMeasures,
  spans: readonly number[],
  gaps: readonly number[],
  size: CycleMapScale,
): Columns {
  const spanOf = (col: number): number => spans[col] ?? 1;
  const left = (col: number): number => {
    let start = d.pad;
    for (let c = 0; c < col; c += 1) start += spanOf(c) * d.colW + widening(d, gaps[c] ?? 0, size);
    return start;
  };
  return { left, right: (col) => left(col) + (spanOf(col) - 1) * d.colW + d.tileW };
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
 * `CYCLE_MAP_WIRE_GAP`. A seal stands at its seat's near side, so a wire
 * out of one leaves its own right edge, a seal's diameter in.
 */
function wirePoints(
  d: CycleMapMeasures,
  columns: Columns,
  wire: CycleMapWire,
  fromBlock: BlockEnd | undefined,
  toBlock: BlockEnd | undefined,
): CycleMapPoint[] {
  const seats = wire.seats;
  const first = seats[0]!;
  const fromRight = wire.from < 0 ? d.seal : d.tileW;
  let x = fromBlock === undefined ? columns.left(first.col) + fromRight : fromBlock.frame.left + fromBlock.frame.width;
  let y = fromBlock === undefined ? yOf(d, first) : fromBlock.mid;
  const points: CycleMapPoint[] = [[x, y]];
  for (let i = 1; i < seats.length; i += 1) {
    const from = seats[i - 1]!;
    const seat = seats[i]!;
    const last = i === seats.length - 1;
    const toY = last && toBlock !== undefined ? toBlock.mid : yOf(d, seat);
    const toX = last
      ? (toBlock === undefined ? columns.left(seat.col) : toBlock.frame.left) - CYCLE_MAP_WIRE_GAP
      : columns.left(seat.col);
    if (toY !== y) {
      const lane = wire.lanes[i - 1] ?? null;
      const laneX = lane === null ? (x + toX) / 2 : columns.right(from.col) + d.lead + lane * d.pitch;
      points.push([laneX, y], [laneX, toY]);
      y = toY;
    }
    points.push([toX, y]);
    x = toX;
    if (!last) {
      x = columns.right(seat.col);
      points.push([x, y]);
    }
  }
  return simplify(points);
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
  const columns = columnsOf(d, layout.spans, layout.gaps, size);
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
  return {
    width: empty ? 0 : cycleMapWidthOf(layout.cols, layout.gaps, size),
    height: empty ? 0 : d.pad * 2 + layout.rows * d.rowH - (d.rowH - d.tileH),
    boxes: layout.nodes.map((node) => {
      const seal = node.n < 0;
      return {
        n: node.n,
        seal,
        left: columns.left(node.col) + (node.slot ?? 0) * d.colW,
        top: d.pad + node.row * d.rowH + (seal ? (d.tileH - sealH) / 2 : 0),
        width: seal ? d.seal : d.tileW,
        height: seal ? sealH : d.tileH,
      };
    }),
    blocks: ends.map((end) => end.frame),
    strokes: layout.wires.map((wire) => {
      const fromBlock = endOf(wire.fromBlock);
      const toBlock = endOf(wire.toBlock);
      const points = wirePoints(d, columns, wire, fromBlock, toBlock);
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

/** One mark opened where it stands, and how far along it is. */
export interface CycleMapOpening {
  /** The mark's number in the geometry: an entry's, or a seal's negative one. */
  n: number;
  /** Its size once open. A side smaller than the closed mark's leaves that side as it is. */
  width: number;
  height: number;
  /** How far it has grown, from 0 (closed) to 1 (open). */
  grown: number;
}

type Rect = { left: number; top: number; width: number; height: number };

/** How an opened mark moves what is drawn around it. */
interface Parting {
  /** What the map gained across and down. */
  dx: number;
  dy: number;
  x: (at: number) => number;
  y: (at: number) => number;
  box: (box: CycleMapBox) => CycleMapBox;
}

/**
 * The parting an opened mark makes, or null when nothing moves: no such mark
 * here, or none of it grown. Everything from the closed mark's right edge on
 * moves right by its gain across, and everything from its bottom edge on moves
 * down by its gain down, so the strip it grows into is empty by construction
 * and two marks that stood apart still do.
 */
function partingOf(boxes: readonly CycleMapBox[], opening: CycleMapOpening): Parting | null {
  const mark = boxes.find((box) => box.n === opening.n);
  if (mark === undefined) return null;
  const grown = Math.min(1, Math.max(0, opening.grown));
  const dx = Math.max(0, opening.width - mark.width) * grown;
  const dy = Math.max(0, opening.height - mark.height) * grown;
  if (dx === 0 && dy === 0) return null;
  // Half a pixel of slack, so an edge summed another way still counts as this one.
  const right = mark.left + mark.width - 0.5;
  const bottom = mark.top + mark.height - 0.5;
  const x = (at: number): number => (at >= right ? at + dx : at);
  const y = (at: number): number => (at >= bottom ? at + dy : at);
  return {
    dx,
    dy,
    x,
    y,
    box: (box) =>
      box === mark
        ? { ...box, width: box.width + dx, height: box.height + dy }
        : { ...box, left: x(box.left), top: y(box.top) },
  };
}

/** The rectangle around a set of boxes. */
function around(boxes: readonly CycleMapBox[]): Rect {
  const left = Math.min(...boxes.map((b) => b.left));
  const top = Math.min(...boxes.map((b) => b.top));
  return {
    left,
    top,
    width: Math.max(...boxes.map((b) => b.left + b.width)) - left,
    height: Math.max(...boxes.map((b) => b.top + b.height)) - top,
  };
}

/**
 * A frame drawn again around its marks where they stand now, standing out from
 * them as far as it did. It is read from the marks rather than moved by its own
 * edges, which stand past a mark's edges and would stretch it over nothing.
 */
function reframe(frame: Rect, was: readonly CycleMapBox[], now: readonly CycleMapBox[]): Rect {
  const before = around(was);
  const after = around(now);
  return {
    left: after.left - (before.left - frame.left),
    top: after.top - (before.top - frame.top),
    width: after.width + (frame.width - before.width),
    height: after.height + (frame.height - before.height),
  };
}

/**
 * A plane's geometry with one mark opened in place, at any point of its
 * growth: one function for every size, whole or folded. The mark's top-left
 * corner stands still, so what it draws there, its disc, does too. Marks right
 * of it and under it move by exactly what it gained; block frames are drawn
 * around their marks again; and each wire keeps its turns, stretched across
 * the room that was made, its ends on its marks. A wire meets the opened mark
 * at the height it met the closed one, beside its disc.
 *
 * A band is a plane of its own, so opening a mark moves nothing on another
 * band but the band's own top, as the planes stand one under another. The
 * band keeps its columns and grows wider than its host: folding it again would
 * move marks nobody pressed. An exit mark hangs from its tile's right edge
 * into the gap after it, which moves over whole, so its room stays clear.
 *
 * With nothing grown, or no such mark on this plane, the answer is `geometry`
 * itself.
 */
export function openCycleMap(geometry: CycleMapGeometry, opening: CycleMapOpening | null): CycleMapGeometry {
  const parting = opening === null ? null : partingOf(geometry.boxes, opening);
  if (parting === null) return geometry;
  const { dx, dy, x, y } = parting;
  const boxes = geometry.boxes.map(parting.box);
  const at = new Map(boxes.map((box, i) => [box.n, { was: geometry.boxes[i]!, now: box }]));
  const blocks = geometry.blocks.map((block) => {
    const held = block.members.map((n) => at.get(n)!);
    return {
      members: block.members,
      ...reframe(
        block,
        held.map((m) => m.was),
        held.map((m) => m.now),
      ),
    };
  });
  const blockAt = new Map(blocks.map((block) => [block.members[0]!, block]));
  return {
    width: geometry.width + dx,
    height: geometry.height + dy,
    boxes,
    blocks,
    strokes: geometry.strokes.map((stroke) => {
      // A wire starts on its own mark's right edge. Another mark in the opened
      // one's column keeps that edge, and the wire's first run grows instead.
      const source: Rect = (stroke.fromAll.length > 1 ? blockAt.get(stroke.from) : undefined) ?? at.get(stroke.from)!.now;
      return {
        ...stroke,
        points: stroke.points.map(
          ([px, py], i): CycleMapPoint => [i === 0 ? source.left + source.width : x(px), y(py)],
        ),
      };
    }),
  };
}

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
 * marks on a grid as many across as the room the host's `cols` gives the
 * map's marks holds (all of them on a map that does not wrap), each a tile's
 * size, on a frame the size of a block's around them. A map that pans says
 * how many its host shows at once (`most`, from `cycleMapShelfAcross`), so no
 * promise stands out of view because the graph is wide. No wire runs between a
 * shelf's marks, so they stand at half the map's column and row gaps
 * ({@link cycleMapShelfPitch}).
 */
export function cycleMapShelfGeometry(
  members: readonly number[],
  cols: number | null,
  size: CycleMapScale,
  most: number = members.length,
): CycleMapShelfGeometry {
  const d = measuresOf(size);
  const pitch = cycleMapShelfPitch(size);
  // The room the map's marks take at `cols` columns, filled at the shelf's
  // tighter pitch.
  const room = cols === null ? null : cols * d.colW - (d.colW - d.tileW);
  const fits = room === null ? most : Math.floor((room + pitch.colW - d.tileW) / pitch.colW);
  const across = Math.max(1, Math.min(members.length, fits));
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

/**
 * A shelf with one of its marks opened in place, by the rule the graph's marks
 * open by ({@link openCycleMap}): the marks beside and under it move by what it
 * gained, the frame is drawn around them again, and the heading stays. The
 * shelf itself when the mark is not on it or has not grown.
 */
export function openCycleMapShelf(
  shelf: CycleMapShelfGeometry,
  opening: CycleMapOpening | null,
): CycleMapShelfGeometry {
  const parting = opening === null ? null : partingOf(shelf.boxes, opening);
  if (parting === null) return shelf;
  const boxes = shelf.boxes.map(parting.box);
  return {
    width: shelf.width + parting.dx,
    height: shelf.height + parting.dy,
    head: shelf.head,
    frame: reframe(shelf.frame, shelf.boxes, boxes),
    boxes,
  };
}

/** How many of a shelf's marks stand side by side in a host `width` px wide, at least one. */
export function cycleMapShelfAcross(width: number, size: CycleMapScale): number {
  const d = measuresOf(size);
  const pitch = cycleMapShelfPitch(size);
  return Math.max(1, Math.floor((width - d.pad * 2 + pitch.colW - d.tileW) / pitch.colW));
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
