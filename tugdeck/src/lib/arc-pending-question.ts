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
 *   is sent the card lets go rather than holding until the run moves;
 * - and no answer to this receipt has already landed. The press settles on
 *   `arc_resume_ok`, which the server sends the moment the resume is written,
 *   while the live model only learns the arc moved when the aggregate's next
 *   beat lands. Without this fact the hold came back in that gap: the dialog
 *   remounted under the user's answer and then left again, so the transcript
 *   hopped down, up and down. {@link nextArcAnswerLatch} remembers the answer
 *   until the model catches up; a refused answer is not remembered, so the
 *   question comes back to be answered again.
 *
 * The rule is {@link pendingArcQuestion}, pure and tested as data; the hook
 * beside it only reads the three stores and applies it.
 *
 * @module lib/arc-pending-question
 */

import { createContext, useMemo, useRef } from "react";

import { useSyncExternalStore } from "./gesture-scope";
import { arcAskIsLive } from "./arc-ask-question";
import { arcPressStore } from "./arc-press-store";
import type { ArcPressState } from "./arc-press-store";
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
 * `arcAskOffers()`. `answered` is the receipt whose answer has landed while
 * the model has not yet caught up ({@link ArcAnswerLatch}), or null.
 */
export function pendingArcQuestion(
  offers: ReadonlyMap<string, string>,
  fact: ArcSessionFact | null,
  pressPending: ArcPressPending,
  answered: string | null = null,
): PendingArcQuestion | null {
  if (fact === null) return null;
  const arc = fact.name;
  const exchangeId = offers.get(arc);
  if (exchangeId === undefined) return null;
  if (!arcAskIsLive(fact, arc)) return null;
  if (pressPending(arc, "resume") || pressPending(arc, "keep")) return null;
  if (answered === exchangeId) return null;
  return { arc, exchangeId };
}

/**
 * What the card remembers of an answer to its arc's question, between the
 * press and the live model catching up with it.
 *
 * `inFlight` is the receipt a resume press was made from, with the highest
 * resume refusal seq for the arc at that moment, so the press's end can tell
 * a refusal from an answer. `answered` is the receipt whose answer landed.
 */
export interface ArcAnswerLatch {
  readonly inFlight: { readonly exchangeId: string; readonly refusalSeq: number } | null;
  readonly answered: string | null;
}

export const NO_ARC_ANSWER: ArcAnswerLatch = { inFlight: null, answered: null };

/** What {@link nextArcAnswerLatch} reads on each beat. */
export interface ArcAnswerBeat {
  /** The receipt offering the arc's question, or null. */
  readonly exchangeId: string | null;
  /** Whether the live model still says the arc is stopped on its question. */
  readonly live: boolean;
  /** Whether a resume press for the arc is in flight. */
  readonly resuming: boolean;
  /** The highest resume refusal seq recorded for the arc ({@link resumeRefusalSeq}). */
  readonly refusalSeq: number;
}

/**
 * The latch after one beat. Pure, and the same answer for the same inputs, so
 * a render may compute it twice.
 *
 * Once the model no longer reads the question, or the receipt no longer
 * offers it, there is nothing left to latch, so it empties. A resume press
 * starting marks its receipt in flight; ending, it marks that receipt
 * answered unless a refusal for the arc arrived meanwhile. A refused answer
 * leaves the arc stopped on its question, and the dialog comes back for
 * another try.
 */
export function nextArcAnswerLatch(prev: ArcAnswerLatch, beat: ArcAnswerBeat): ArcAnswerLatch {
  if (!beat.live || beat.exchangeId === null) return NO_ARC_ANSWER;
  if (beat.resuming) {
    if (prev.inFlight !== null) return prev;
    return {
      inFlight: { exchangeId: beat.exchangeId, refusalSeq: beat.refusalSeq },
      answered: prev.answered,
    };
  }
  if (prev.inFlight === null) return prev;
  const refused = beat.refusalSeq > prev.inFlight.refusalSeq;
  return { inFlight: null, answered: refused ? null : prev.inFlight.exchangeId };
}

/** The highest resume refusal seq the press store holds for `arc`, or 0. */
export function resumeRefusalSeq(state: ArcPressState, arc: string): number {
  let seq = 0;
  for (const refusal of Object.values(state.refusals)) {
    if (refusal.arc === arc && refusal.verb === "resume" && refusal.seq > seq) seq = refusal.seq;
  }
  return seq;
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
  const resuming = useSyncExternalStore(
    arcPressStore.subscribe,
    () => arc !== null && arcPressStore.isPending(arc, "resume"),
    () => false,
  );
  const refusalSeq = useSyncExternalStore(
    arcPressStore.subscribe,
    () => (arc === null ? 0 : resumeRefusalSeq(arcPressStore.state(), arc)),
    () => 0,
  );
  // The live arc fact is a new object on every aggregate beat, so the memo
  // keys on the one thing the rule reads from it. The answer's identity then
  // moves only when the answer does, and the context's readers re-render only
  // then.
  const live = arc !== null && arcAskIsLive(fact, arc);
  // The answer latch advances in render from the beat's primitives alone, so
  // a second render of the same beat lands on the same latch.
  const latchRef = useRef<ArcAnswerLatch>(NO_ARC_ANSWER);
  latchRef.current = nextArcAnswerLatch(latchRef.current, { exchangeId, live, resuming, refusalSeq });
  const answered = latchRef.current.answered;
  return useMemo(
    () =>
      arc === null || exchangeId === null
        ? null
        : pendingArcQuestion(new Map([[arc, exchangeId]]), fact, () => pressing, answered),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `live` is what the rule reads of `fact`
    [arc, exchangeId, live, pressing, answered],
  );
}

/**
 * The card's pending arc question, provided by the card around its content.
 * A receipt rendered anywhere without a provider reads `null` and offers no
 * pending dialog, which is the safe direction: nothing holds a card that did
 * not say it was held.
 */
export const PendingArcQuestionContext = createContext<PendingArcQuestion | null>(null);
