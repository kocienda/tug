/**
 * card-phase-watch.ts — the shell's reading of every card's phase, and the
 * one subscription that says it may have moved.
 *
 * A card's phase is read from the card's own session store when this page
 * holds one (the shell's own document, bodies off), else from what the card's
 * body reported — or what the shell followed for it while that body is not
 * listening (`bodiless-facts-store.ts`). The quiet between two of the Wheel's
 * steps reads `wheel`, a live key.
 *
 * Two readers share it, so they cannot disagree about which sessions are
 * working: the dock bounce (`session-notify.ts`) and the kept set that keeps
 * a working card's body awake while it is hidden (`body-kept.ts`). Neither
 * takes the body's report as the authority on its own: a sleeping body hears
 * nothing, and the shell's following of its session is what stands then.
 *
 * Laws: [L22] every source is subscribed to directly, never through React;
 * [L27] the subscription returns its release.
 *
 * @module lib/card-phase-watch
 */

import { cardServicesStore } from "@/lib/card-services-store";
import { cardSessionBindingStore } from "@/lib/card-session-binding-store";
import { bodyFactsStore } from "@/lib/body-facts-store";
import { bodilessFactsStore } from "@/lib/bodiless-facts-store";
import {
  cardWheelDriving,
  reportedPhaseOf,
  sessionPhaseFromSnapshot,
  subscribeWheel,
  withWheelDriving,
} from "@/lib/code-session-store/use-session-phase";
import { getChangesetAllStore } from "@/lib/changeset-all-store";
import type { CodeSessionStore } from "@/lib/code-session-store";

/** The phase key the shell reads for `cardId`, as its dot reads it. */
export function cardPhaseNow(cardId: string): string {
  const store = cardServicesStore.getServices(cardId)?.codeSessionStore ?? null;
  const key = store !== null ? sessionPhaseFromSnapshot(store.getSnapshot()) : reportedPhaseOf(cardId);
  // The quiet between two of the Wheel's steps reads `wheel`, a live
  // key, so a step ending is never an edge.
  return withWheelDriving(key, cardWheelDriving(cardId));
}

/**
 * Be told whenever any card's phase may have moved. Each card's session store
 * is subscribed to while the card holds one, and let go when it does not.
 * Returns the release ([L27]).
 */
export function subscribeCardPhases(listener: () => void): () => void {
  const stores = new Map<CodeSessionStore, () => void>();
  // The aggregate the Wheel's walk is read from attaches after the deck
  // manager installs the readers, so it is followed once it is there: every
  // source below re-checks when it speaks, and the first that finds it
  // there subscribes.
  let releaseWheel: (() => void) | null = null;
  const followWheel = (): void => {
    if (releaseWheel === null && getChangesetAllStore() !== null) releaseWheel = subscribeWheel(listener);
  };
  const followStores = (): void => {
    followWheel();
    const live = new Set<CodeSessionStore>();
    cardServicesStore.forEachCodeSessionStore((store) => {
      live.add(store);
      if (!stores.has(store)) stores.set(store, store.subscribe(listener));
    });
    for (const [store, release] of stores) {
      if (!live.has(store)) {
        release();
        stores.delete(store);
      }
    }
  };
  followStores();
  const heard = (): void => {
    followWheel();
    listener();
  };
  const releases = [
    cardServicesStore.subscribe(() => {
      followStores();
      listener();
    }),
    cardSessionBindingStore.subscribe(heard),
    bodyFactsStore.subscribe(heard),
    bodilessFactsStore.subscribe(heard),
  ];
  return () => {
    for (const release of releases) release();
    releaseWheel?.();
    releaseWheel = null;
    for (const release of stores.values()) release();
    stores.clear();
  };
}
