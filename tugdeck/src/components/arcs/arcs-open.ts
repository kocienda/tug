/**
 * arcs-open — what is open on the Cycles & Arcs card, and how a press, a menu
 * row and a relaunch change it.
 *
 * The card is one outer accordion of sections (each open cycle, Arcs, Open
 * Questions, Checklists, Shelved, Completed, Dropped) with accordions nested
 * inside them: a cycle's arc lines, the loose arc rows, the project's own
 * questions and lists, and the closed cycles of Completed and Dropped, each
 * with its own arc lines. The card holds every accordion's open
 * set here, keyed by the accordion's sender id, and persists the whole of it
 * with the card, so a view arranged once comes back at relaunch.
 *
 * The outer accordion is held as the sections pressed away from where they
 * start (`flipped`): the foot sections start closed, and every other starts
 * open. A cycle that arrives later is therefore open, as a cycle always
 * was, and one the user closed stays closed while it is away and when it
 * returns. Which maps are put away, and how tall each cycle's map was set by
 * hand, are held beside the open sets.
 *
 * The sections above the foot can be put in any order among themselves;
 * Shelved, Completed and Dropped stay at the foot in that order. The order is held
 * here too (`order`), as the keys the user set down, so it is saved with what
 * is open. A cycle the order does not name (new, or newly visible) stands at
 * the top in projection order, so new work is seen first; Arcs, Open Questions
 * and Checklists, unnamed, stand after the named ones, where they start. A
 * named cycle that closes or
 * is shelved leaves the drawn order but keeps its place in `order`, so it
 * comes back where it was.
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
  questions: "questions",
  lists: "lists",
  shelved: "shelved",
  completed: "completed",
  dropped: "dropped",
} as const;

/** The loose arc rows' accordion, inside Arcs. */
export const ARCS_ROWS = "arcs-rows";

/** The project's own open questions' accordion, inside Open Questions. */
export const QUESTION_ROWS = "question-rows";

/** The project's own checklists' accordion, inside Checklists. */
export const LIST_ROWS = "list-rows";

/** An open cycle's section in the outer accordion. */
export const cycleSection = (id: string): string => `cycle:${id}`;

const CYCLE_ARCS = "cycle-arcs:";

/** A cycle's arc-line accordion, open or closed. */
export const cycleArcsSet = (id: string): string => `${CYCLE_ARCS}${id}`;

/** The closed cycles' accordion inside Completed or Dropped. */
export const closedSet = (slot: "completed" | "dropped"): string => `closed:${slot}`;

/**
 * A map's height set by hand: a length in px, the whole map, or the map's own
 * cap. A map with none set shows the whole of itself.
 */
export type CycleMapHeight = number | "whole" | "cap";

/** Whether `v` is a height the card can hold. */
export const isCycleMapHeight = (v: unknown): v is CycleMapHeight =>
  v === "whole" || v === "cap" || (typeof v === "number" && Number.isFinite(v) && v > 0);

/** What is open on the card. */
export interface ArcsOpen {
  /** Outer sections pressed away from where they start. */
  readonly flipped: readonly string[];
  /** Every nested accordion's open set, by its sender id. */
  readonly sets: Readonly<Record<string, readonly string[]>>;
  /** The cycles whose map is put away. */
  readonly mapsHidden: readonly string[];
  /**
   * Each cycle's map height, set by hand: a length in px, or `"cap"` for the
   * map's own cap. A cycle absent here shows its whole map.
   */
  readonly mapHeights: Readonly<Record<string, CycleMapHeight>>;
  /** The movable sections in the order the user set them down, absent ones included. */
  readonly order: readonly string[];
}

/** The card as it first stands: every section open but the foot's, every map shown. */
export const ARCS_OPEN_REST: ArcsOpen = { flipped: [], sets: {}, mapsHidden: [], mapHeights: {}, order: [] };

const NONE: readonly string[] = [];

/** The sections at the card's foot. */
const FOOT: ReadonlySet<string> = new Set([ARCS_SECTION.shelved, ARCS_SECTION.completed, ARCS_SECTION.dropped]);

const isCycle = (section: string): boolean => section.startsWith("cycle:");

/** Whether an outer section starts open: every one does but the foot's. */
export const sectionStartsOpen = (section: string): boolean => !FOOT.has(section);

/** Whether an outer section can be moved: every one but the foot's. */
export const sectionMoves = (section: string): boolean => !FOOT.has(section);

/**
 * The outer sections as drawn: `sections` (in projection order) arranged by
 * the saved order. Unnamed cycles first, in projection order; then the named
 * sections in the saved order; then the unnamed ones that are no cycle; then the foot.
 */
export function arrangeSections(open: ArcsOpen, sections: readonly string[]): string[] {
  const moving = sections.filter(sectionMoves);
  const named = open.order.filter((s) => moving.includes(s));
  const unnamed = moving.filter((s) => !open.order.includes(s));
  return [
    ...unnamed.filter(isCycle),
    ...named,
    ...unnamed.filter((s) => !isCycle(s)),
    ...sections.filter((s) => !sectionMoves(s)),
  ];
}

/**
 * `open` with the movable sections drawn now set down as `visible`. A section
 * the saved order names that is not drawn keeps its place: it follows the
 * section it followed before, or leads if it led.
 */
export function withOrder(open: ArcsOpen, visible: readonly string[]): ArcsOpen {
  const order = [...visible];
  let prev: string | null = null;
  for (const key of open.order) {
    if (!order.includes(key)) order.splice(prev === null ? 0 : order.indexOf(prev) + 1, 0, key);
    prev = key;
  }
  return { ...open, order };
}

/**
 * The movable sections in `moving` (drawn order) with `section` moved one
 * place up or down: the order a Move Up, Move Down or ⌥↑/↓ sets down. `null`
 * when the section is not movable here or already stands at that end.
 */
export function movedSection(moving: readonly string[], section: string, direction: "up" | "down"): string[] | null {
  const from = moving.indexOf(section);
  if (from < 0) return null;
  const to = direction === "up" ? from - 1 : from + 1;
  if (to < 0 || to >= moving.length) return null;
  const next = [...moving];
  next[from] = moving[to];
  next[to] = section;
  return next;
}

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

/**
 * `open` with one arc open at most in each cycle whose map is shown, the last
 * opened: the map picks one, and it opens in the one place under the map. With
 * the map put away any number can be open.
 */
function onePerMap(open: ArcsOpen): ArcsOpen {
  const over = Object.keys(open.sets).filter(
    (sender) =>
      sender.startsWith(CYCLE_ARCS) &&
      !open.mapsHidden.includes(sender.slice(CYCLE_ARCS.length)) &&
      (open.sets[sender]?.length ?? 0) > 1,
  );
  return over.reduce((at, sender) => withSet(at, sender, setOf(at, sender).slice(-1)), open);
}

/** `open` with the maps of `ids` put away, or shown. A map shown again leaves one of its cycle's arcs open. */
export function withMapsHidden(open: ArcsOpen, ids: readonly string[], hidden: boolean): ArcsOpen {
  const kept = open.mapsHidden.filter((id) => !ids.includes(id));
  return onePerMap({ ...open, mapsHidden: hidden ? [...kept, ...ids] : kept });
}

/**
 * `open` with the map of `id` at `height`, or back to the whole map when
 * `null`. The whole map is what a cycle with no height has, so `"whole"` is
 * held as no height.
 */
export function withMapHeight(open: ArcsOpen, id: string, height: CycleMapHeight | null): ArcsOpen {
  const mapHeights: Record<string, CycleMapHeight> = { ...open.mapHeights };
  if (height === null || height === "whole") delete mapHeights[id];
  else mapHeights[id] = height;
  return { ...open, mapHeights };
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
  const mapHeights: Record<string, CycleMapHeight> = {};
  if (typeof r.mapHeights === "object" && r.mapHeights !== null) {
    for (const [k, v] of Object.entries(r.mapHeights as Record<string, unknown>)) {
      if (isCycleMapHeight(v)) mapHeights[k] = v;
    }
  }
  // What was saved before a shown map held one open arc may name several.
  return onePerMap({
    flipped: isStrings(r.flipped) ? r.flipped : [],
    sets,
    mapsHidden: isStrings(r.mapsHidden) ? r.mapsHidden : [],
    mapHeights,
    order: isStrings(r.order) ? r.order : [],
  });
}
