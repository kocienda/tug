/**
 * Place a slash command in a Session card's prompt, unsent, from anywhere.
 *
 * A control outside a transcript — a cycle surface's Start — leaves a command
 * in a card's composer for the user to send. Inside the card's own page that
 * is the path a clicked slash command takes (`seedSlashCommand` over the
 * card's prompt target): the card comes forward and the draft is parked. From
 * another page the same act is asked of the card over the bus
 * (`card.seedCommand`), and the card's page runs it as its own.
 *
 * Either way the card is activated and its pane rung from the pressing page,
 * because the answer to the press is a card somewhere else on the deck and
 * the eye has to be told where ([P04]) — the same ring an open-into-card draws.
 *
 * @module components/tugways/seed-command-in-card
 */

import { cardSeedCommand } from "@/bus/declarations/verbs";
import { page } from "@/bus/page";
import { sessionPromptInsertTarget } from "@/components/tugways/prompt-insert-target";
import { seedSlashCommand } from "@/lib/annotator/registry";
import { bodyCardsStore } from "@/lib/body-cards-store";
import { cardServicesStore } from "@/lib/card-services-store";
import { flashCardPane } from "@/lib/flash-pane-border";
import { mayDeferCommitInView, transferFocusForActivation } from "@/focus-transfer";
import { getCardDeck } from "@/lib/deck-store-registry";

/**
 * Seed `/name args` in the prompt of `cardId`, a card this page holds. False
 * when the card has no session here to take it.
 */
export function seedCommandHere(cardId: string, name: string, args: string): boolean {
  const services = cardServicesStore.getServices(cardId);
  if (services === null) return false;
  return seedSlashCommand(
    sessionPromptInsertTarget(services.codeSessionStore, () => getCardDeck()?.activateCard(cardId)),
    name,
    args,
  );
}

/**
 * Seed `/name args` in the prompt of `cardId`, wherever that card's page is,
 * and say whether anything was there to take it. A card that took it is
 * activated and its pane rung.
 */
export function seedCommandInCard(cardId: string, name: string, args: string): boolean {
  let seeded: boolean;
  if (cardId !== page.cardId && bodyCardsStore.has(cardId)) {
    cardSeedCommand.dispatch({ name, args }, { card: cardId });
    seeded = true;
  } else {
    seeded = seedCommandHere(cardId, name, args);
  }
  if (seeded) activateAndRing(cardId);
  return seeded;
}

/** Bring `cardId` forward on this page's deck and ring the pane that holds it. */
function activateAndRing(cardId: string): void {
  const deck = getCardDeck();
  if (deck === null) return;
  transferFocusForActivation({
    outgoingCardId: deck.getFirstResponderCardId(),
    incomingCardId: cardId,
    store: deck,
    commitMutation: () => deck.activateCard(cardId),
    deferCommit: mayDeferCommitInView(cardId),
  });
  flashCardPane(deck, cardId);
}
