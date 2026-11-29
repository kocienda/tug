/**
 * cycle-surface-view — what a view of a cycle shows, and the small readings
 * the surface's rows and map marks share.
 *
 * Pure: no React, no DOM, no store.
 *
 * @module components/tugways/cycle-surface/cycle-surface-view
 */

import type { CycleMapDot, CycleMapSketch, CycleMapTile } from "@/components/tugways/cycle-map";
import { entryKey } from "@/components/tugways/cycle-map-layout";
import type { CycleRead, CycleReadEntry, CycleReadStale } from "@/components/tugways/cycle-surface/cycle-read";

/**
 * What a surface shows of a cycle. `pending` is everything still to land:
 * the active entries and the ones that wait behind them. `active` is the
 * part of that which is moving now.
 */
export type CycleView = "all" | "pending" | "active";

/** An entry that is live: someone is working it, or someone could start it now. */
const isLive = (e: CycleReadEntry): boolean => e.state === "running" || e.state === "ready";

/**
 * The sketches a set of entries came from, as lines: each line is a want and
 * the sketches that follow it, in order, as an arc row's `From` draws them.
 * A line that only begins a longer one is left out, so a sketch and the one
 * it follows are drawn once, on one line. Lines keep the order the entries
 * name them in.
 */
export function cycleSealLines(
  entries: readonly { from: readonly string[] }[],
  chains: ReadonlyMap<string, readonly string[]>,
): readonly (readonly string[])[] {
  const lines: (readonly string[])[] = [];
  for (const entry of entries) {
    for (const letter of entry.from) {
      const chain = chains.get(letter) ?? [letter];
      if (!lines.some((line) => line.join("\u0000") === chain.join("\u0000"))) lines.push(chain);
    }
  }
  return lines.filter(
    (line) =>
      !lines.some((other) => other.length > line.length && line.every((letter, i) => other[i] === letter)),
  );
}

/**
 * The entries next up: waiting, and on nothing but arcs that are running now.
 * Only the open waits count, so a wait on a number the cycle does not hold is
 * no wait at all, as every other reading of a cycle has it.
 */
export function cycleNextUp(entries: readonly CycleReadEntry[]): Set<number> {
  const byN = new Map(entries.map((e) => [e.n, e]));
  return new Set(
    entries
      .filter((e) => {
        if (e.state !== "waiting") return false;
        return e.openWaits.length > 0 && e.openWaits.every((n) => byN.get(n)?.state === "running");
      })
      .map((e) => e.n),
  );
}

/** The entries a view shows, in number order. */
export function cycleViewEntries(entries: readonly CycleReadEntry[], view: CycleView): CycleReadEntry[] {
  if (view === "all") return [...entries];
  if (view === "pending") return entries.filter((e) => isLive(e) || e.state === "waiting");
  const next = cycleNextUp(entries);
  return entries.filter((e) => isLive(e) || next.has(e.n));
}

/**
 * The corner dot a map mark wears: a keeper change not yet opened, a sketch
 * proposed as a want of its own, or a brief gone stale. `key` is the mark's
 * row; `n` is given for an entry. A change not yet opened outranks the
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
 * sketch with its want's colour, the sketch it follows and its corner dot.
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
      dot: cycleDotOf(read, seen, s.key),
    })),
  };
}

/** What a stale brief's flag says: the unlisted arcs that landed since it was last changed. */
export const cycleStaleWord = (stale: CycleReadStale): string =>
  `Brief predates ${stale.landed.length === 1 ? "arc" : "arcs"} ${stale.landed.join(", ")}`;
