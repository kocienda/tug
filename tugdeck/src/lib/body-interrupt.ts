/**
 * Stopping the turns that run in cards' own pages.
 *
 * Wherever the host makes bodies, every Session card's session lives in its
 * card's page, so a flow in the shell that stops every turn (a logout, an
 * update, the gate in front of Configure Tug) asks each of those pages to
 * stop its own. The page decides whether there is a turn to stop ([L28]) and
 * answers once it has settled, or once its wait is over.
 *
 * A card with no page to answer (given up by the host, still coming up, or
 * failed) may have a session mid-turn all the same. The shell sends that session its stop directly,
 * and reports it as not acknowledged, because nothing here hears it settle.
 *
 * Laws: [L28] a page acts on its own session's published state; [L33] each
 * ask has a horizon; [L38] the shell asks, never another body.
 *
 * @module lib/body-interrupt
 */

import { SESSION_INTERRUPT_HORIZON_MS, sessionInterrupt } from "../bus/declarations/verbs";
import { encodeCodeInputPayload, FeedId } from "../protocol";
import { bodilessFactsStore } from "./bodiless-facts-store";
import { bodyCardsStore } from "./body-cards-store";
import { cardSessionBindingStore } from "./card-session-binding-store";
import type { InterruptReason } from "./code-session-store/types";
import { getConnection } from "./connection-singleton";
import { tugDevLogStore } from "./tug-dev-log-store/tug-dev-log-store";

/** Stop every turn running in a card's own page, for `reason`. Never rejects. */
export async function interruptBodySessions(
  reason: InterruptReason | null = null,
): Promise<{ interrupted: string[]; unacknowledged: string[] }> {
  const interrupted: string[] = [];
  const unacknowledged: string[] = [];
  await Promise.all(
    bodyCardsStore.cardIds().map(async (cardId) => {
      const sessionId = cardSessionBindingStore.getBinding(cardId)?.tugSessionId;
      if (sessionId === undefined) return;
      const state = bodyCardsStore.stateOf(cardId);
      if (state !== "ready" && state !== "painted") {
        if (!bodilessFactsStore.canInterrupt(cardId)) return;
        getConnection()?.send(
          FeedId.CODE_INPUT,
          encodeCodeInputPayload({ type: "interrupt" }, sessionId),
        );
        unacknowledged.push(sessionId);
        return;
      }
      const result = await sessionInterrupt.ask(
        { reason },
        { card: cardId, horizon: { ms: SESSION_INTERRUPT_HORIZON_MS } },
      );
      if (result.ok) {
        interrupted.push(...result.value.interrupted);
        unacknowledged.push(...result.value.unacknowledged);
        return;
      }
      tugDevLogStore.warn("body", `session.interrupt: ${result.reason}`, { cardId });
      if (bodilessFactsStore.canInterrupt(cardId)) unacknowledged.push(sessionId);
    }),
  );
  return { interrupted, unacknowledged };
}
