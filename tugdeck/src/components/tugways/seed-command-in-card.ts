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
 * @module components/tugways/seed-command-in-card
 */

import { cardSeedCommand } from "@/bus/declarations/verbs";
import { page } from "@/bus/page";
import { sessionPromptInsertTarget } from "@/components/tugways/prompt-insert-target";
import { seedSlashCommand } from "@/lib/annotator/registry";
import { bodyCardsStore } from "@/lib/body-cards-store";
import { cardServicesStore } from "@/lib/card-services-store";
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
 * and say whether anything was there to take it.
 */
export function seedCommandInCard(cardId: string, name: string, args: string): boolean {
  if (cardId !== page.cardId && bodyCardsStore.has(cardId)) {
    cardSeedCommand.dispatch({ name, args }, { card: cardId });
    return true;
  }
  return seedCommandHere(cardId, name, args);
}
