/**
 * Which of the keeper's changes to a cycle someone has opened.
 *
 * A change the keeper made is new until its row has been opened. That is a
 * fact about the cycle and never about a card: a change opened on a Session
 * card's shade is not new on the Cycles & Arcs card. So the ids of the
 * changes seen are a tugbank default keyed by the cycle's id, which every
 * surface that draws the cycle reads, and which survives a reload.
 *
 * Reads go through `useSyncExternalStore` ([L02]). The snapshot is one set
 * per stored value, so a surface re-renders only when the ids change.
 *
 * Tugbank coordinates:
 *  - domain: `dev.tugapp.cycle.seen`
 *  - key:    `<cycleId>`
 *  - value:  `{ kind: "json", value: string[] }`
 *
 * @module lib/cycle-seen-store
 */

import { useCallback } from "react";

import { useSyncExternalStore } from "@/lib/gesture-scope";
import { getTugbankClient } from "@/lib/tugbank-singleton";

/** Tugbank domain that holds each cycle's seen keeper changes. */
export const CYCLE_SEEN_DOMAIN = "dev.tugapp.cycle.seen";

const NONE_SEEN: ReadonlySet<string> = new Set();

/** One set per stored list, so a snapshot is stable until the list is replaced. */
const sets = new WeakMap<object, ReadonlySet<string>>();

/** A stored value as the ids seen; anything that is not a list of strings holds none. */
export function cycleSeenOf(raw: unknown): ReadonlySet<string> {
  if (!Array.isArray(raw)) return NONE_SEEN;
  const known = sets.get(raw);
  if (known !== undefined) return known;
  const ids = new Set(raw.filter((id): id is string => typeof id === "string"));
  const set = ids.size === 0 ? NONE_SEEN : ids;
  sets.set(raw, set);
  return set;
}

/** `seen` with `ids` added, in the order first seen; null when it would add nothing. */
export function cycleSeenAfter(seen: ReadonlySet<string>, ids: readonly string[]): string[] | null {
  const added = ids.filter((id, i) => !seen.has(id) && ids.indexOf(id) === i);
  return added.length === 0 ? null : [...seen, ...added];
}

function subscribeCycleSeenDomain(onChange: () => void): () => void {
  const client = getTugbankClient();
  if (client === null) return () => {};
  return client.onDomainChanged((domain) => {
    if (domain === CYCLE_SEEN_DOMAIN) onChange();
  });
}

/** The keeper changes seen on `cycleId`, read from the tugbank cache. */
export function readCycleSeen(cycleId: string): ReadonlySet<string> {
  return cycleSeenOf(getTugbankClient()?.getValue(CYCLE_SEEN_DOMAIN, cycleId));
}

/** The keeper changes seen on `cycleId`. Re-renders when one more is seen, on any surface. */
export function useCycleSeen(cycleId: string): ReadonlySet<string> {
  const getSnapshot = useCallback(() => readCycleSeen(cycleId), [cycleId]);
  return useSyncExternalStore(subscribeCycleSeenDomain, getSnapshot);
}

/** Record that the changes `ids` of `cycleId` have been opened. */
export function markCycleSeen(cycleId: string, ids: readonly string[]): void {
  const client = getTugbankClient();
  if (client === null) return;
  const next = cycleSeenAfter(readCycleSeen(cycleId), ids);
  if (next === null) return;
  client.put(CYCLE_SEEN_DOMAIN, cycleId, { kind: "json", value: next }, "cycle-seen-store");
}
