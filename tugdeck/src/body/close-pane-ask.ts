/**
 * close-pane-ask — a card's page asking the shell to close its pane, and
 * owning what happens when the shell does not answer.
 *
 * The × and Close All, their confirm already answered in the card, ask
 * `pane.closePane` with a short horizon. The shell replies as soon as it has
 * taken the press, so the horizon bounds a wait on the shell and never on a
 * person ([L33]). An ask that ends `timeout`, `detached` or `refused` is
 * logged as an error naming the card and the reason, withdrawn so it can
 * never fire later (a request past its horizon is taken back out of the
 * bus's hold, so a shell that says hello minutes on closes nothing), and the
 * page says hello to the shell again and asks once more. A second failure is
 * information for the user, not a condition to wait out: the card says the
 * close did not go through. One retry, never a loop.
 *
 * @module body/close-pane-ask
 */

import type { PageBus } from "../bus/page-bus";
import { paneClosePane } from "../bus/declarations/pane";

/** How long a card's page waits for the shell to take its × before it treats the press as lost. */
export const CLOSE_PANE_HORIZON_MS = 2_000;

/** How a close ask ended: the shell took it (`closing` or `asking`), or two asks failed and the card said so. */
export type CloseAskOutcome = "closing" | "asking" | "failed";

export interface CloseAskPage {
  /** The page's bus. */
  bus: PageBus;
  /** The card whose page asks, for the log and the notice. */
  cardId: string | null;
  /** Log an error: an ask that did not get through. */
  logError: (message: string, data: Record<string, unknown>) => void;
  /** Say on the card that the close did not go through. */
  notice: (cardId: string | null) => void;
  /** The horizon of each ask; the default unless a test shortens it. */
  horizonMs?: number;
}

/** Ask the shell to close this page's pane, retrying once, and say so on the card when neither ask is taken. */
export async function askClosePaneOn(page: CloseAskPage): Promise<CloseAskOutcome> {
  const view = paneClosePane.on(page.bus);
  const horizon = { ms: page.horizonMs ?? CLOSE_PANE_HORIZON_MS };
  for (let attempt = 1; attempt <= 2; attempt++) {
    const pending = view.ask({}, { horizon });
    const result = await pending;
    if (result.ok && result.value.outcome !== "refused") return result.value.outcome;
    // Settled already, so this is a no-op the request machinery has done for
    // us on a timeout; it is here so no ask that failed is left standing.
    view.withdraw(pending.requestId);
    const reason = !result.ok ? result.reason : "reason" in result.value ? `refused: ${result.value.reason}` : "refused";
    page.logError(`pane.closePane did not go through (${reason})`, {
      cardId: page.cardId,
      reason,
      attempt,
    });
    if (attempt === 1) page.bus.announce();
  }
  page.notice(page.cardId);
  return "failed";
}
