/**
 * cycle-surface-view — the readings a cycle's lines and its map marks share:
 * the corner dot a mark wears, and the map's marks for a cycle.
 *
 * Pure: no React, no DOM, no store.
 *
 * @module components/tugways/cycle-surface/cycle-surface-view
 */

import type { CycleMapDot, CycleMapSketch, CycleMapTile } from "@/components/tugways/cycle-surface/cycle-map";
import { entryKey } from "@/components/tugways/cycle-surface/cycle-map-layout";
import type { CycleRead } from "@/components/tugways/cycle-surface/cycle-read";

/**
 * The corner dot a map mark wears: a keeper change not yet opened, a sketch
 * proposed as a want of its own, or a brief gone stale. `key` is the mark's
 * key; `n` is given for an entry. A change not yet opened outranks the
 * others, and the proposal's dot stays until the proposal is answered.
 */
export function cycleDotOf(
  read: CycleRead,
  seen: ReadonlySet<string>,
  key: string,
  n?: number,
): CycleMapDot | undefined {
  if (read.keeper.acts.some((a) => a.on === key && !seen.has(a.id))) return "fresh";
  if (read.sketches.some((s) => s.key === key && s.standing === "proposed")) return "proposed";
  return n !== undefined && read.keeper.stale?.ahead.includes(n) ? "stale" : undefined;
}

/**
 * The map's marks for a cycle: each tile with its corner dot, and each
 * sketch with its want's colour and the sketch it follows. A seal wears no
 * dot; a sketch's proposal is its row's to say (`cycleDotOf` on its key).
 * The follows relation is the read's, given for the whole cycle.
 */
export function cycleMapMarks(
  read: CycleRead,
  seen: ReadonlySet<string>,
): { tiles: CycleMapTile[]; sketches: CycleMapSketch[] } {
  return {
    tiles: read.tiles.map((t) => ({ ...t, dot: cycleDotOf(read, seen, entryKey(t.n), t.n) })),
    sketches: read.sketches.map((s) => ({
      letter: s.letter,
      want: s.want,
      hue: read.hues.get(s.letter),
      follows: s.follows,
    })),
  };
}
