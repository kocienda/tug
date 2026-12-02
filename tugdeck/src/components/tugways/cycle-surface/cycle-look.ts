/**
 * cycle-look — how each cycle on the Cycles & Arcs card stands: folded to its
 * name line or not, and with its map put away or not.
 *
 * The card holds every cycle's look, keyed by cycle id, so that a command for
 * the whole card can set them all in one press; each cycle's own controls
 * change only its own entry. A cycle with no entry stands at rest, which is
 * how a cycle that arrives later shows. Pure: the card's two readings of the
 * map (picked and drawn) are made from these.
 *
 * @module components/tugways/cycle-surface/cycle-look
 */

/** How one cycle stands. */
export interface CycleLook {
  folded: boolean;
  mapHidden: boolean;
}

/** Every cycle's look, by cycle id. A cycle with no entry is at rest. */
export type CycleLooks = ReadonlyMap<string, CycleLook>;

/** A cycle at rest: unfolded, with its map. */
export const CYCLE_LOOK_REST: CycleLook = { folded: false, mapHidden: false };

/** No cycle changed from rest: one map, so an unchanged choice keeps its identity. */
export const CYCLE_LOOKS_REST: CycleLooks = new Map();

/**
 * A cycle's look held by its host: what is picked shows at once, what is
 * drawn follows at the beat's end, and `pick` changes this cycle's entry
 * with the element pressed as the beat's subject.
 */
export interface CycleLookHold {
  picked: CycleLook;
  drawn: CycleLook;
  pick(change: (look: CycleLook) => CycleLook, subject: HTMLElement | null): void;
}

/** The look of cycle `id`. */
export function cycleLookOf(looks: CycleLooks, id: string): CycleLook {
  return looks.get(id) ?? CYCLE_LOOK_REST;
}

/** `looks` with cycle `id` changed by `change`, every other cycle as it was. */
export function withCycleLook(
  looks: CycleLooks,
  id: string,
  change: (look: CycleLook) => CycleLook,
): CycleLooks {
  const next = new Map(looks);
  next.set(id, change(cycleLookOf(looks, id)));
  return next;
}

/** `looks` with every cycle in `ids` changed by `change`. */
export function withEveryCycleLook(
  looks: CycleLooks,
  ids: readonly string[],
  change: (look: CycleLook) => CycleLook,
): CycleLooks {
  const next = new Map(looks);
  for (const id of ids) next.set(id, change(cycleLookOf(looks, id)));
  return next;
}
