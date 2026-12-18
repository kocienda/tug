/**
 * arc-lane — which lane of a cycle an arc runs in.
 *
 * A lane is an arc's entry on its cycle: its number is the entry's `n`, which
 * never changes once given, and its colour is one of the eight chart series
 * hues, keyed on that same number so the number and the colour always agree.
 * Past eight entries the hues repeat, and the number is what keeps two
 * same-hued arcs apart.
 *
 * An arc on no cycle has no lane, and neither does an entry no arc carries
 * yet: a lane is never invented for work that has not begun.
 *
 * The resolver is pure, over the cycles `cycle-store` already projects; the
 * hooks read them through `useCycles`, and a card's arc through
 * `cardSessionBindingStore`, both by `useSyncExternalStore` ([L02]).
 */

import { useMemo } from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";

import type { CycleEntryWire, CycleWire } from "./changeset-types";
import { cardSessionBindingStore } from "./card-session-binding-store";
import { useCycles } from "./cycle-store";

/** The number of chart series hues a lane can take. */
export const LANE_HUES = 8;

/** An arc's lane: its entry's number on its cycle, and the series hue that number keys. */
export interface ArcLane {
  /** The entry's number on its cycle, from 1. */
  readonly n: number;
  /** The chart series hue, 1 to {@link LANE_HUES}. */
  readonly hue: number;
}

/** The series hue for an entry number: `((n − 1) % 8) + 1`. */
export function laneHue(n: number): number {
  const i = Math.max(0, Math.trunc(n) - 1);
  return (i % LANE_HUES) + 1;
}

/** Whether an entry is carried by the arc of this name. */
function carriedBy(entry: CycleEntryWire, name: string): boolean {
  if (entry.arc !== undefined) return entry.arc.name === name;
  // An arc that opened before its cycle's record named it: the projection
  // reads the entry as running under the owner key, with no `arc` yet.
  return entry.owner_id !== undefined && entry.name === name;
}

/**
 * The lane of the arc named `name`, or null when no cycle carries it.
 *
 * `ownerId` is the arc's owner key, the identity a card's arc binding holds;
 * when an entry wears it, that entry is the arc's, whatever the names say. By
 * name alone, a live entry is preferred over one that has joined, since a name
 * is unique only inside one generation. A dropped entry is never a lane.
 */
export function arcLane(
  cycles: readonly CycleWire[],
  name: string | null | undefined,
  ownerId?: string | null,
): ArcLane | null {
  return arcPlace(cycles, name, ownerId)?.lane ?? null;
}

/** Where an arc runs: its lane, and the cycle that lane is on. */
export interface ArcPlace {
  readonly lane: ArcLane;
  readonly cycle: CycleWire;
}

/**
 * The lane of the arc named `name` and the cycle it is on, or null when no
 * cycle carries it. Found exactly as {@link arcLane} finds the lane.
 */
export function arcPlace(
  cycles: readonly CycleWire[],
  name: string | null | undefined,
  ownerId?: string | null,
): ArcPlace | null {
  if (name === null || name === undefined || name.length === 0) return null;
  let joined: ArcPlace | null = null;
  let live: ArcPlace | null = null;
  for (const cycle of cycles) {
    for (const entry of cycle.entries) {
      if (entry.state === "dropped") continue;
      if (ownerId && entry.owner_id === ownerId) return { lane: laneOf(entry), cycle };
      if (!carriedBy(entry, name)) continue;
      if (entry.state === "joined") joined ??= { lane: laneOf(entry), cycle };
      else live ??= { lane: laneOf(entry), cycle };
    }
  }
  return live ?? joined;
}

function laneOf(entry: CycleEntryWire): ArcLane {
  return { n: entry.n, hue: laneHue(entry.n) };
}

/**
 * React hook: the lane of the arc named `name`, or null. Reference-stable
 * while the cycles and the arc are unchanged.
 */
export function useArcLane(
  name: string | null | undefined,
  ownerId?: string | null,
): ArcLane | null {
  const cycles = useCycles();
  return useMemo(() => arcLane(cycles, name, ownerId), [cycles, name, ownerId]);
}

/**
 * React hook: the lane of the arc the card `cardId` is bound to, or null when
 * the card is bound to no arc, or to one on no cycle. The binding is the one
 * fact of belonging; the lane is resolved from it, never stored on it.
 */
export function useArcLaneForCard(cardId: string | null | undefined): ArcLane | null {
  const bindings = useSyncExternalStore(cardSessionBindingStore.subscribe, cardSessionBindingStore.getSnapshot);
  const arc = useMemo(
    () => (cardId ? cardSessionBindingStore.getBinding(cardId)?.arc : undefined),
    // `bindings` is the change token: a binding moving re-runs the read.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `bindings` is the invalidation key named above
    [cardId, bindings],
  );
  return useArcLane(arc?.name, arc?.id);
}
