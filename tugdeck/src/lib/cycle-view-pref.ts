/**
 * Which of a cycle surface's three views a card shows, kept per card.
 *
 * A cycle surface shows All, Pending or Active, and the choice belongs to the
 * surface that made it: one for the Cycles & Arcs card, one for each Session
 * card's shade. It is a tugbank default keyed by the card's id, so it
 * survives a reload and a card restored with its id comes back in the view
 * it was left in. A card that has never chosen shows Active.
 *
 * Reads go through `useSyncExternalStore` ([L02]): the tugbank cache is the
 * source of truth, and a write updates the cache first so the surface
 * answers in the same frame.
 *
 * Tugbank coordinates:
 *  - domain: `dev.tugapp.cycle.view`
 *  - key:    `<cardId>`
 *  - value:  `{ kind: "string", value: "all" | "pending" | "active" }`
 *
 * @module lib/cycle-view-pref
 */

import { useCallback } from "react";

import type { CycleView } from "@/components/tugways/cycle-surface/cycle-surface-view";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { getTugbankClient } from "@/lib/tugbank-singleton";

/** Tugbank domain that holds each card's cycle view. */
export const CYCLE_VIEW_DOMAIN = "dev.tugapp.cycle.view";

/** The view a surface shows until its card chooses one. */
export const DEFAULT_CYCLE_VIEW: CycleView = "active";

/** A stored value as a view; anything else is the default. */
export function cycleViewOf(raw: unknown): CycleView {
  return raw === "all" || raw === "pending" || raw === "active" ? raw : DEFAULT_CYCLE_VIEW;
}

function subscribeCycleViewDomain(onChange: () => void): () => void {
  const client = getTugbankClient();
  if (client === null) return () => {};
  return client.onDomainChanged((domain) => {
    if (domain === CYCLE_VIEW_DOMAIN) onChange();
  });
}

/** The view kept for `cardId`, read from the tugbank cache. */
export function readCycleView(cardId: string): CycleView {
  return cycleViewOf(getTugbankClient()?.getValue(CYCLE_VIEW_DOMAIN, cardId));
}

/** The view `cardId`'s cycle surface shows. Re-renders when the choice changes. */
export function useCycleView(cardId: string): CycleView {
  const getSnapshot = useCallback(() => readCycleView(cardId), [cardId]);
  return useSyncExternalStore(subscribeCycleViewDomain, getSnapshot);
}

/** Keep `view` as `cardId`'s choice. */
export function writeCycleView(cardId: string, view: CycleView): void {
  getTugbankClient()?.put(CYCLE_VIEW_DOMAIN, cardId, { kind: "string", value: view }, "cycle-view-pref");
}
