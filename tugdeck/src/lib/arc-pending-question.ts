/**
 * The arc question a card is holding for: one card-level fact with two
 * readers, the way a turn's `pendingQuestion` is one.
 *
 * A turn's question is a value in the session store carrying its
 * `tool_use_id`. The card reads its presence to stand the composer down, and
 * the tool block reads the id to decide whether it is the row that mounts the
 * dialog. Because both read one value they cannot disagree. An arc's question
 * gets the same shape here: `{ arc, exchangeId }`, naming the arc and the
 * receipt row that offers its dialog. The card stands down on its presence,
 * and the receipt whose exchange id it names mounts the dialog pending.
 *
 * **It is derived from data, never from the dialog being mounted.** The
 * transcript evicts offscreen rows, so a hold claimed by the mount would
 * release whenever the row scrolled away and hand the composer back mid-
 * question. Read from the transcript's rows and the live arc model, the hold
 * behaves under scrolling exactly as a turn's question does.
 *
 * Three facts, all required:
 *
 * - the transcript holds an unsuperseded stop receipt for the arc whose offer
 *   is the question dialog: the data source's `arcAskOffers`, which is how
 *   the card can stand down only when there is a dialog here to answer;
 * - the live arc model says the arc is still stopped on its question
 *   (`arcAskIsLive`), since the receipt is a frozen record and cannot say so;
 * - no resume or keep press for the arc is in flight, so the moment an answer
 *   is sent the card lets go rather than holding until the run moves.
 *
 * The rule is {@link pendingArcQuestion}, pure and tested as data; the hook
 * beside it only reads the three stores and applies it.
 *
 * @module lib/arc-pending-question
 */

import { createContext, useMemo } from "react";

import { useSyncExternalStore } from "./gesture-scope";
import { arcAskIsLive } from "./arc-ask-question";
import { arcPressStore } from "./arc-press-store";
import type { ArcSessionFact } from "./arc-session-index";
import type { CodeSessionStore } from "./code-session-store";
import { arcAskOffersFor } from "./session-transcript-data-source";

/** The arc a card's question dialog belongs to, and the receipt row offering it. */
export interface PendingArcQuestion {
  readonly arc: string;
  readonly exchangeId: string;
}

/** Whether a press of `verb` for `arc` is in flight: `arcPressStore.isPending`. */
export type ArcPressPending = (arc: string, verb: "resume" | "keep") => boolean;

/**
 * The card's pending arc question, or `null` when none holds it.
 *
 * `fact` is the card's live arc (`useArcForSession`), which names the one arc
 * the card can be answering; `offers` is the card's transcript's
 * `arcAskOffers()`.
 */
export function pendingArcQuestion(
  offers: ReadonlyMap<string, string>,
  fact: ArcSessionFact | null,
  pressPending: ArcPressPending,
): PendingArcQuestion | null {
  if (fact === null) return null;
  const arc = fact.name;
  const exchangeId = offers.get(arc);
  if (exchangeId === undefined) return null;
  if (!arcAskIsLive(fact, arc)) return null;
  if (pressPending(arc, "resume") || pressPending(arc, "keep")) return null;
  return { arc, exchangeId };
}

/**
 * Whether two readings are the same question. A store snapshot keeps its
 * previous object while this holds, so `useSyncExternalStore` sees no change
 * when nothing changed.
 */
export function samePendingArcQuestion(
  a: PendingArcQuestion | null,
  b: PendingArcQuestion | null,
): boolean {
  if (a === null || b === null) return a === b;
  return a.arc === b.arc && a.exchangeId === b.exchangeId;
}

/**
 * The card's pending arc question, read from the card's session store, its
 * live arc and the press store ([L02]: each enters through
 * `useSyncExternalStore`, as a primitive so a beat that changes nothing
 * re-renders nothing). The card calls this once and hands the answer down
 * through {@link PendingArcQuestionContext}, so the composer's stand-down and
 * the receipt that mounts the dialog read one value.
 */
export function usePendingArcQuestion(
  codeSessionStore: CodeSessionStore,
  fact: ArcSessionFact | null,
): PendingArcQuestion | null {
  const arc = fact?.name ?? null;
  const exchangeId = useSyncExternalStore(
    codeSessionStore.subscribe,
    () => (arc === null ? null : (arcAskOffersFor(codeSessionStore.getSnapshot()).get(arc) ?? null)),
  );
  const pressing = useSyncExternalStore(
    arcPressStore.subscribe,
    () => arc !== null && (arcPressStore.isPending(arc, "resume") || arcPressStore.isPending(arc, "keep")),
    () => false,
  );
  // The live arc fact is a new object on every aggregate beat, so the memo
  // keys on the one thing the rule reads from it. The answer's identity then
  // moves only when the answer does, and the context's readers re-render only
  // then.
  const live = arc !== null && arcAskIsLive(fact, arc);
  return useMemo(
    () =>
      arc === null || exchangeId === null
        ? null
        : pendingArcQuestion(new Map([[arc, exchangeId]]), fact, () => pressing),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `live` is what the rule reads of `fact`
    [arc, exchangeId, live, pressing],
  );
}

/**
 * The card's pending arc question, provided by the card around its content.
 * A receipt rendered anywhere without a provider reads `null` and offers no
 * pending dialog, which is the safe direction: nothing holds a card that did
 * not say it was held.
 */
export const PendingArcQuestionContext = createContext<PendingArcQuestion | null>(null);
