/**
 * cycles-card-folded — what a folded Cycles & Arcs card says: a line for each
 * cycle it holds, as many as the band takes, and which of a cycle's discs a
 * line has room for.
 *
 * The lines are made from the same items the open card draws, and the discs
 * are the read's own tiles, so the two never disagree about an entry.
 *
 * Pure: no React, no DOM, and no store.
 *
 * @module components/arcs/cycles-card-folded
 */

import type { CyclesCardItem } from "@/components/arcs/cycles-card-scope";
import type { CycleMapTile } from "@/components/tugways/cycle-surface/cycle-map";

/** The lines of discs the folded band takes, under the card's masthead. */
export const FOLDED_CYCLE_LINES = 2;

/** One line of the folded card. */
export type FoldedCycleLine =
  | {
      readonly kind: "discs";
      readonly id: string;
      /** The cycle's name, when the card holds several; the masthead has the only one's. */
      readonly name: string | null;
      readonly tiles: readonly CycleMapTile[];
    }
  | { readonly kind: "words"; readonly id: string; readonly words: string };

export interface FoldedCycles {
  readonly lines: readonly FoldedCycleLine[];
  /** How many cycles the lines leave out. */
  readonly more: number;
}

/** What stands in place of the map of a cycle that is not drawn as one. */
export function cycleAbsentWords(item: Exclude<CyclesCardItem, { kind: "open" | "closed" }>): string {
  if (item.kind === "shelved") return `${item.cycle.name} is shelved.`;
  return item.reading ? `Reading ${item.name}…` : `${item.name} is in no open project.`;
}

/** What a card that draws no cycle says. */
export const cyclesEmptyWords = (all: boolean): string => (all ? "No open cycles" : "No cycle chosen");

/** The folded card's lines for what the card holds, in the card's order. */
export function foldedCycles(items: readonly CyclesCardItem[]): FoldedCycles {
  const several = items.length > 1;
  const lines = items.slice(0, FOLDED_CYCLE_LINES).map((item): FoldedCycleLine => {
    const { id } = item;
    if (item.kind === "closed") return { kind: "words", id, words: `${item.cycle.name} is closed.` };
    if (item.kind !== "open") return { kind: "words", id, words: cycleAbsentWords(item) };
    const { name, tiles } = item.read;
    return { kind: "discs", id, name: several ? name : null, tiles };
  });
  return { lines, more: items.length - lines.length };
}

/** The discs a line draws, and how many it leaves out on either side. */
export interface FoldedDiscs {
  readonly before: number;
  readonly tiles: readonly CycleMapTile[];
  readonly after: number;
}

/**
 * The discs of a cycle that fit in `slots`, in order. When they do not all
 * fit, a slot at each end is kept for the count left out there, and the run
 * shown starts one before the first entry that is not settled, so what is
 * under way is in view and not the work long landed.
 */
export function foldedDiscs(tiles: readonly CycleMapTile[], slots: number): FoldedDiscs {
  if (tiles.length <= slots) return { before: 0, tiles, after: 0 };
  const room = Math.max(1, slots - 2);
  const open = tiles.findIndex((t) => t.state !== "joined" && t.state !== "dropped");
  const from = Math.min(Math.max(0, (open === -1 ? tiles.length : open) - 1), tiles.length - room);
  return { before: from, tiles: tiles.slice(from, from + room), after: tiles.length - from - room };
}

/** A disc and the gap after it: the 28px tile and `cycles-card-folded-face.css`'s 8px. */
const SLOT_PX = 36;
/** The face's own padding, both sides. */
const PADDING_PX = 32;
/** A name's share of the line, `cycles-card-folded-face.css`'s 32%. */
const NAME_SHARE = 0.32;
/** What "+12 more" takes at the end of the last line, its gap with it. */
const MORE_PX = 72;

/**
 * How many discs a line of a card `width` px wide has room for. Every line is
 * given the same, so the lines of a card with more to say end together.
 */
export function foldedDiscSlots(width: number, { named, more }: { named: boolean; more: boolean }): number {
  const line = width - PADDING_PX;
  const discs = line - (named ? line * NAME_SHARE : 0) - (more ? MORE_PX : 0);
  return Math.max(3, Math.floor(discs / SLOT_PX));
}
