/**
 * The offer to send a turn again after its engine's sign-in was renewed.
 *
 * A Codex child runs on a token it cannot replace. When a turn fails because
 * that token was refused, tugcast restarts the child on a fresh one and
 * pushes `engine_turn_retry_offer` for the session. The turn is offered and
 * never resent, since a command may have run before the token gave out, so
 * this holds one fact per session: an offer stands, or it does not.
 *
 * The offer is cleared by the press that takes it and by any other
 * submission, which makes the failed turn no longer the last thing said.
 *
 * Laws: [L02] read through `useSyncExternalStore`.
 */

import type { AtomSegment } from "../tug-atom-img";

import type { TurnEntry } from "./types";

/** The sessions an offer stands for. */
export type RetryOffers = ReadonlySet<string>;

export type RetryOfferEvent =
  | { type: "offered"; sessionId: string }
  | { type: "cleared"; sessionId: string };

/** Apply one event. Returns `state` itself when nothing changed. */
export function reduceRetryOffers(state: RetryOffers, event: RetryOfferEvent): RetryOffers {
  const stands = state.has(event.sessionId);
  if (event.type === "offered") {
    if (stands) return state;
    return new Set([...state, event.sessionId]);
  }
  if (!stands) return state;
  const next = new Set(state);
  next.delete(event.sessionId);
  return next;
}

/**
 * The prompt of the turn an offer is about: the last message the user sent.
 * `null` for a transcript with no user message, where there is nothing to
 * send again.
 */
export function failedTurnPrompt(
  transcript: ReadonlyArray<TurnEntry>,
): { text: string; atoms: AtomSegment[] } | null {
  for (let t = transcript.length - 1; t >= 0; t -= 1) {
    const messages = transcript[t].messages;
    for (let m = messages.length - 1; m >= 0; m -= 1) {
      const message = messages[m];
      if (message.kind === "user_message") {
        return { text: message.text, atoms: [...message.attachments] };
      }
    }
  }
  return null;
}

class EngineRetryOfferStore {
  private offers: RetryOffers = new Set();
  private readonly listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Whether an offer stands for `sessionId`. */
  has = (sessionId: string): boolean => this.offers.has(sessionId);

  offer = (sessionId: string): void => this.apply({ type: "offered", sessionId });

  clear = (sessionId: string): void => this.apply({ type: "cleared", sessionId });

  private apply(event: RetryOfferEvent): void {
    const next = reduceRetryOffers(this.offers, event);
    if (next === this.offers) return;
    this.offers = next;
    for (const listener of this.listeners) listener();
  }
}

export const engineRetryOfferStore = new EngineRetryOfferStore();
