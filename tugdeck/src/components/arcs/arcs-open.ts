/**
 * arcs-open — what is open on the Cycles & Arcs card, and how a press, a menu
 * row and a relaunch change it.
 *
 * The card is one outer accordion of sections (each open cycle, Arcs,
 * Shelved, Completed, Dropped) with accordions nested inside them: a cycle's
 * arc lines, the loose arc rows, and the closed cycles of Completed and
 * Dropped, each with its own arc lines. The card holds every accordion's open
 * set here, keyed by the accordion's sender id, and persists the whole of it
 * with the card, so a view arranged once comes back at relaunch.
 *
 * The outer accordion is held as the sections pressed away from where they
 * start (`flipped`): a cycle and Arcs start open, the foot sections start
 * closed. A cycle that arrives later is therefore open, as a cycle always
 * was, and one the user closed stays closed while it is away and when it
 * returns. Which maps are put away is held beside the open sets.
 *
 * Pure: no React, no DOM, no store.
 *
 * @module components/arcs/arcs-open
 */

/** The outer accordion's sender id. */
export const ARCS_OUTER = "arcs-card";

/** The fixed sections of the outer accordion, after the cycles. */
export const ARCS_SECTION = {
  arcs: "arcs",
  shelved: "shelved",
  completed: "completed",
  dropped: "dropped",
} as const;

/** The loose arc rows' accordion, inside Arcs. */
export const ARCS_ROWS = "arcs-rows";

/** An open cycle's section in the outer accordion. */
export const cycleSection = (id: string): string => `cycle:${id}`;

/** A cycle's arc-line accordion, open or closed. */
export const cycleArcsSet = (id: string): string => `cycle-arcs:${id}`;

/** The closed cycles' accordion inside Completed or Dropped. */
export const closedSet = (slot: "completed" | "dropped"): string => `closed:${slot}`;

/** What is open on the card. */
export interface ArcsOpen {
  /** Outer sections pressed away from where they start. */
  readonly flipped: readonly string[];
  /** Every nested accordion's open set, by its sender id. */
  readonly sets: Readonly<Record<string, readonly string[]>>;
  /** The cycles whose map is put away. */
  readonly mapsHidden: readonly string[];
}

/** The card as it first stands: every cycle and Arcs open, the foot closed, every map shown. */
export const ARCS_OPEN_REST: ArcsOpen = { flipped: [], sets: {}, mapsHidden: [] };

const NONE: readonly string[] = [];

/** Whether an outer section starts open: a cycle and Arcs do, the foot sections do not. */
export const sectionStartsOpen = (section: string): boolean =>
  section.startsWith("cycle:") || section === ARCS_SECTION.arcs;

/** The outer accordion's open sections, among `sections` (the ones drawn), in their order. */
export function outerOpen(open: ArcsOpen, sections: readonly string[]): string[] {
  return sections.filter((s) => sectionStartsOpen(s) !== open.flipped.includes(s));
}

/**
 * `open` with the outer accordion standing at `next` among `sections`. A
 * section not drawn now keeps what it was flipped to.
 */
export function withOuterOpen(open: ArcsOpen, sections: readonly string[], next: readonly string[]): ArcsOpen {
  const away = open.flipped.filter((s) => !sections.includes(s));
  const here = sections.filter((s) => sectionStartsOpen(s) !== next.includes(s));
  return { ...open, flipped: [...away, ...here] };
}

/** A nested accordion's open set. */
export const setOf = (open: ArcsOpen, sender: string): readonly string[] => open.sets[sender] ?? NONE;

/** `open` with the nested accordion `sender` standing at `next`. An empty set is dropped. */
export function withSet(open: ArcsOpen, sender: string, next: readonly string[]): ArcsOpen {
  const sets: Record<string, readonly string[]> = { ...open.sets };
  if (next.length === 0) delete sets[sender];
  else sets[sender] = [...next];
  return { ...open, sets };
}

/** `open` with the maps of `ids` put away, or shown. */
export function withMapsHidden(open: ArcsOpen, ids: readonly string[], hidden: boolean): ArcsOpen {
  const kept = open.mapsHidden.filter((id) => !ids.includes(id));
  return { ...open, mapsHidden: hidden ? [...kept, ...ids] : kept };
}

/** The values `next` and `was` differ by: what a press opened or closed. */
export function toggledOf(was: readonly string[], next: readonly string[]): string[] {
  return [...next.filter((v) => !was.includes(v)), ...was.filter((v) => !next.includes(v))];
}

const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");

/**
 * What is open, read back from what the card saved. Anything that is not the
 * shape saved is dropped, and the card stands at rest for that part.
 */
export function parseArcsOpen(raw: unknown): ArcsOpen {
  if (typeof raw !== "object" || raw === null) return ARCS_OPEN_REST;
  const r = raw as Record<string, unknown>;
  const sets: Record<string, readonly string[]> = {};
  if (typeof r.sets === "object" && r.sets !== null) {
    for (const [k, v] of Object.entries(r.sets as Record<string, unknown>)) {
      if (isStrings(v) && v.length > 0) sets[k] = v;
    }
  }
  return {
    flipped: isStrings(r.flipped) ? r.flipped : [],
    sets,
    mapsHidden: isStrings(r.mapsHidden) ? r.mapsHidden : [],
  };
}
