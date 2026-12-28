/**
 * session-moment — open a session at the turn that was going on at a moment.
 *
 * A landed arc's session chip goes to where the arc began. The arc log holds
 * that as an instant, and a turn has a start and an end, so the turn is found
 * by the one turn whose span holds the instant. A restored transcript holds
 * only its newest turns, so older ones are paged in for it, a bounded number.
 * When no turn holds the instant the session is left where it stands: a guess
 * at a neighbouring turn would be a wrong answer that looks like a right one.
 *
 * The ask is kept against the card and answered in the card's own page. The
 * shell raises or seats the card and hands the moment to that page
 * ({@link deliverMoment}); the bus holds it for a page that has not said hello
 * yet, which is every card a press has just resumed. The Session card answers
 * once its transcript is on screen ({@link useRevealMoment}), and answers
 * once: found or not, the ask is spent.
 *
 * Laws: [L02] the ask is read through `useSyncExternalStore`; [L07] the scroll
 *       reads its handle at call time.
 *
 * @module lib/session-moment
 */

import { useEffect, useRef } from "react";

import { cardRevealMoment } from "@/bus/declarations/verbs";
import { page } from "@/bus/page";
import { bodyCardsStore } from "@/lib/body-cards-store";
import type { CodeSessionStore } from "@/lib/code-session-store";
import type { CodeSessionSnapshot, TurnEntry } from "@/lib/code-session-store/types";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { deriveColdRevealPending, type ColdRevealSignals } from "@/lib/session-card-restore-gate";
import { assistantRowIndexForTurn, userRowIndexForTurn } from "@/lib/session-transcript-data-source";
import { Subscribable } from "@/lib/subscribable";

/** The moment each card in this page has been asked to show, in epoch ms. */
export class SessionMomentStore extends Subscribable {
  private readonly asks = new Map<string, number>();

  ask(cardId: string, at: number): void {
    this.asks.set(cardId, at);
    this.notify();
  }

  askedOf = (cardId: string): number | null => this.asks.get(cardId) ?? null;

  /** The ask for `at` has been answered. A newer ask stands. */
  settle(cardId: string, at: number): void {
    if (this.asks.get(cardId) !== at) return;
    this.asks.delete(cardId);
    this.notify();
  }
}

export const sessionMomentStore = new SessionMomentStore();

/** An ISO instant as epoch ms, or null when it is not one. */
export function momentOf(iso: string | undefined): number | null {
  const at = iso === undefined ? Number.NaN : Date.parse(iso);
  return Number.isFinite(at) ? at : null;
}

/** How many older turns one ask pages in at a time, and how many times. */
const PAGE_TURNS = 20;
const PAGES = 5;

/** When a turn began: its first message, or its measured length back from its end, whichever is earlier. */
function turnBegan(turn: TurnEntry): number {
  const measured = turn.endedAt - turn.wallClockMs;
  const first = turn.messages[0]?.createdAt;
  return first !== undefined ? Math.min(first, measured) : measured;
}

/**
 * The index of the turn that was going on at `at`, or null when none of
 * `transcript` was, or more than one says it was.
 */
export function turnIndexAtMoment(transcript: ReadonlyArray<TurnEntry>, at: number): number | null {
  let found: number | null = null;
  for (let i = 0; i < transcript.length; i++) {
    if (at < turnBegan(transcript[i]) || at > transcript[i].endedAt) continue;
    if (found !== null) return null;
    found = i;
  }
  return found;
}

/**
 * What to do for `at` now: the transcript row to show, `"wait"` while turns
 * are being restored or paged in, `"older"` when the moment is before every
 * loaded turn and there are more to page in, and null when no turn holds it.
 */
export function momentStep(
  session: ColdRevealSignals & Pick<CodeSessionSnapshot, "transcript" | "loadingPrevious" | "replayWindow">,
  at: number,
): number | "wait" | "older" | null {
  if (
    !session.replayEverCompleted ||
    session.phase === "replaying" ||
    session.loadingPrevious ||
    deriveColdRevealPending(session)
  ) {
    return "wait";
  }
  const turn = turnIndexAtMoment(session.transcript, at);
  if (turn === null) {
    const oldest = session.transcript[0];
    // Paging runs only on a card at rest; a turn in flight is not disturbed for it.
    const more = session.replayWindow?.hasOlder === true && session.phase === "idle";
    return more && oldest !== undefined && at < turnBegan(oldest) ? "older" : null;
  }
  const user = userRowIndexForTurn(turn, session.transcript);
  return user !== -1 ? user : assistantRowIndexForTurn(turn, session.transcript);
}

/** Hand `at` to `cardId`'s page: over the bus when the card is a body, here when this page holds it. */
export function deliverMoment(cardId: string, at: number): void {
  if (cardId !== page.cardId && bodyCardsStore.has(cardId)) {
    cardRevealMoment.dispatch({ at }, { card: cardId });
    return;
  }
  sessionMomentStore.ask(cardId, at);
}

/** Answer the moments asked of `cardId` by scrolling its transcript through `scrollToRow`. */
export function useRevealMoment(
  cardId: string,
  codeSessionStore: CodeSessionStore,
  scrollToRow: (rowIndex: number) => void,
): void {
  const at = useSyncExternalStore(sessionMomentStore.subscribe, () => sessionMomentStore.askedOf(cardId));
  const step = useSyncExternalStore(codeSessionStore.subscribe, () =>
    at === null ? null : momentStep(codeSessionStore.getSnapshot(), at),
  );
  const paged = useRef(0);
  useEffect(() => {
    paged.current = 0;
  }, [at]);
  useEffect(() => {
    if (at === null || step === "wait") return;
    if (step === "older" && paged.current < PAGES) {
      paged.current += 1;
      codeSessionStore.loadPrevious(PAGE_TURNS);
      return;
    }
    if (typeof step === "number") scrollToRow(step);
    sessionMomentStore.settle(cardId, at);
  }, [cardId, at, step, scrollToRow, codeSessionStore]);
}
