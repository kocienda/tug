/**
 * open-cycles-in-card.ts — the one implementation behind "show this in a
 * full-size Cycles & Arcs card".
 *
 * Three doors, each with its own rule for which card answers:
 *
 *   - **Show in Card**, on something opened in the sidebar, names a mark. The
 *     card used last answers, whichever cycles it holds: it takes the mark's
 *     cycle in if it lacks it, opens the mark and scrolls to it. With no such
 *     card a new one holds that cycle alone, with the mark open.
 *   - **Open in Card**, in a cycle's `…` menu, names a cycle and no mark. A
 *     card already on that cycle alone comes forward; otherwise a new one
 *     opens on it. A card holding it among others is left as it is.
 *   - **New Cycles & Arcs Card**, in the File menu, always opens a new card,
 *     on all open cycles.
 *
 * The deck is the shell's and each card is mounted in a page of its own, so a
 * card already open is told what to show through the `cycles.show` verb, which
 * its page answers against the open registry (`body/body-verbs.ts`). A new card
 * is told in the bag it is made with.
 *
 * Callers: the `open-cycles-card` registry handler (`action-dispatch.ts`) and
 * DeckCanvas's `NEW_CYCLES_CARD` chain handler.
 *
 * @module lib/open-cycles-in-card
 */

import type { CardDeck } from "@/card-deck";
import { dispatchCommand } from "@/command-dispatch";
import { mayDeferCommitInView, transferFocusForActivation } from "@/focus-transfer";
import { cyclesShow } from "../bus/declarations/verbs";
import { page } from "../bus/page";
import { TUG_ACTIONS } from "./action-vocabulary";
import { liveCardIdentity } from "./card-identity";
import { CYCLES_CARD_ID } from "./cycles-card-id";
import { onlyCycleOf, parseCyclesScope, type HeldCycle } from "./cycles-scope";
import { flashCardPane } from "./flash-pane-border";
import { getOpenCard } from "./open-card-registry";

type DeckCards = Pick<CardDeck, "getSnapshot" | "getCardState">;

/**
 * The full-size card used last, or null when the deck has none. `recent` is
 * the deck's activation history, most recent first. A card it does not name,
 * as after a relaunch, comes after every card it does, and of those the one
 * last on the deck is taken.
 */
export function lastUsedCyclesCard(store: Pick<CardDeck, "getSnapshot">, recent: readonly string[]): string | null {
  const ids = store
    .getSnapshot()
    .cards.filter((card) => card.componentId === CYCLES_CARD_ID)
    .map((card) => card.id);
  return recent.find((id) => ids.includes(id)) ?? ids[ids.length - 1] ?? null;
}

/**
 * The full-size card on the cycle `id` and no other. A mounted card's page
 * publishes the cycle it is on with its identity, and that is what answers:
 * the bag this page holds is the one the card was opened with, and the user
 * may have changed its cycles since. The bag answers for a card no page has
 * mounted.
 */
export function findCardOnCycle(store: DeckCards, id: string): string | null {
  for (const card of store.getSnapshot().cards) {
    if (card.componentId !== CYCLES_CARD_ID) continue;
    const live = liveCardIdentity(card.id);
    if (live !== null) {
      if (live.onCycle === id) return card.id;
      continue;
    }
    const content = store.getCardState(card.id)?.content as { scope?: unknown } | null | undefined;
    const scope = parseCyclesScope(content?.scope);
    if (scope !== null && onlyCycleOf(scope) === id) return card.id;
  }
  return null;
}

/** Tell a card mounted in this page to show a mark. False when this page holds no such card. */
export function showInOpenCyclesCard(cardId: string, cycle: HeldCycle, mark: string): boolean {
  const entry = getOpenCard("cycles", cardId);
  if (entry === null) return false;
  entry.show(cycle, mark);
  return true;
}

function raise(store: CardDeck, cardId: string): void {
  transferFocusForActivation({
    outgoingCardId: store.getFirstResponderCardId(),
    incomingCardId: cardId,
    store,
    commitMutation: () => store.activateCard(cardId),
    deferCommit: mayDeferCommitInView(cardId),
  });
}

function addCyclesCard(store: CardDeck, seed: Record<string, unknown> | undefined, originCardId: string | null): void {
  // Save-before-activation ([L23]): `addCard` activates the fresh card
  // directly, so the card the gesture was made in banks its focus bag first.
  const outgoing = store.getFirstResponderCardId();
  if (outgoing !== null) store.invokeSaveCallback(outgoing);
  const cardId = store.addCard(CYCLES_CARD_ID, seed, { origin: originCardId ?? outgoing });
  if (cardId !== null) flashCardPane(store, cardId);
}

/** Show in Card, with a mark; Open in Card, without one. */
export function openCycleInCard(
  store: CardDeck,
  recent: readonly string[],
  cycle: HeldCycle,
  mark: string | null,
  originCardId: string | null = null,
): void {
  const existing = mark !== null ? lastUsedCyclesCard(store, recent) : findCardOnCycle(store, cycle.id);
  if (existing === null) {
    const scope = { all: false, held: [cycle] };
    addCyclesCard(
      store,
      mark === null ? { scope } : { scope, open: [{ cycle: cycle.id, key: mark }], show: true },
      originCardId,
    );
    return;
  }
  raise(store, existing);
  if (mark !== null && !showInOpenCyclesCard(existing, cycle, mark) && page.isShell) {
    // The card is in its own page. The bus holds the verb until that page has
    // said hello.
    cyclesShow.dispatch({ id: cycle.id, name: cycle.name, dir: cycle.dir, mark }, { card: existing });
  }
  flashCardPane(store, existing);
}

/** New Cycles & Arcs Card: a new card, on all open cycles. */
export function openNewCyclesCard(store: CardDeck): void {
  addCyclesCard(store, undefined, null);
}

/**
 * Ask for a cycle's card from a surface with no deck store in hand. The
 * dispatch rather than the opener, because raising a card is the app's act.
 * With `mark`, the key of an entry or a sketch, it is Show in Card.
 */
export function requestCycleCard(cycle: HeldCycle, mark: string | null, originCardId: string | null): void {
  dispatchCommand(TUG_ACTIONS.OPEN_CYCLES_CARD, {
    ...cycle,
    ...(mark !== null ? { mark } : {}),
    ...(originCardId !== null ? { originCardId } : {}),
  });
}
