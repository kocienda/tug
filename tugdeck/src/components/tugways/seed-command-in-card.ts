/**
 * Place a slash command, or a prompt of plain words, in a Session card's
 * composer, unsent, from anywhere.
 *
 * A control outside a transcript — a cycle surface's Start — leaves a command
 * in a card's composer for the user to send. Inside the card's own page that
 * is the path a clicked slash command takes (`seedSlashCommand` over the
 * card's prompt target): the card comes forward and the draft is parked. From
 * the shell the same act is asked of the card over the bus
 * (`card.seedCommand`), and the card's page runs it as its own. From another
 * card's body — the Cycles & Arcs card's Start, whose card is a body of its
 * own — neither works: a body holds no other card's session, and the bus lets
 * a body address only its own card. So a body asks the shell
 * (`seed-command-in-card`), which is the hub that can reach the card.
 *
 * Either way the card is activated and its pane rung from the pressing page,
 * because the answer to the press is a card somewhere else on the deck and
 * the eye has to be told where ([P04]) — the same ring an open-into-card draws.
 *
 * A prompt of plain words takes the same road under its own names
 * (`card.seedPrompt`, `seedPromptHere`, `deliverSeedPrompt`): the Lookout
 * card's hand-off leaves the words that point a session at a failed check in
 * that session's composer, from the Lookout card's own body.
 *
 * @module components/tugways/seed-command-in-card
 */

import { cardSeedCommand, cardSeedPrompt } from "@/bus/declarations/verbs";
import { page } from "@/bus/page";
import { sessionPromptInsertTarget } from "@/components/tugways/prompt-insert-target";
import { seedSlashCommand } from "@/lib/annotator/registry";
import { bodyCardsStore } from "@/lib/body-cards-store";
import { cardServicesStore } from "@/lib/card-services-store";
import { flashCardPane } from "@/lib/flash-pane-border";
import { mayDeferCommitInView, transferFocusForActivation } from "@/focus-transfer";
import { getCardDeck } from "@/lib/deck-store-registry";
import { dispatchCommand } from "@/command-dispatch";

/** The shell's command a body asks a card's seed of. */
export const SEED_COMMAND_IN_CARD = "seed-command-in-card";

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
  // Another card, from a body: only the shell can reach it, and the shell
  // fronts and rings it there.
  if (page.isBody && cardId !== page.cardId) {
    return dispatchCommand(SEED_COMMAND_IN_CARD, { cardId, name, args });
  }
  const seeded = deliverSeedCommand(cardId, name, args);
  if (seeded) activateAndRing(cardId);
  return seeded;
}

/**
 * Hand `/name args` to `cardId`'s page without fronting it: over the bus when
 * the card is a body, here when this page holds it. The shell's
 * `seed-command-in-card` fronts and rings the card itself, then calls this.
 */
export function deliverSeedCommand(cardId: string, name: string, args: string): boolean {
  if (cardId !== page.cardId && bodyCardsStore.has(cardId)) {
    cardSeedCommand.dispatch({ name, args }, { card: cardId });
    return true;
  }
  return seedCommandHere(cardId, name, args);
}

/**
 * Place `text` in the composer of `cardId`, a card this page holds, unsent:
 * an empty composer takes it as it is, a draft in progress keeps its words
 * and gets `text` on a line of its own. False when the card has no session
 * here to take it.
 */
export function seedPromptHere(cardId: string, text: string): boolean {
  const services = cardServicesStore.getServices(cardId);
  if (services === null) return false;
  const target = sessionPromptInsertTarget(services.codeSessionStore, () => getCardDeck()?.activateCard(cardId));
  target.raise();
  target.insertText(text, [], null);
  return true;
}

/**
 * Hand `text` to `cardId`'s page without fronting it: over the bus when the
 * card is a body, here when this page holds it. The shell fronts and rings
 * the card itself, then calls this.
 */
export function deliverSeedPrompt(cardId: string, text: string): boolean {
  if (cardId !== page.cardId && bodyCardsStore.has(cardId)) {
    cardSeedPrompt.dispatch({ text }, { card: cardId });
    return true;
  }
  return seedPromptHere(cardId, text);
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
