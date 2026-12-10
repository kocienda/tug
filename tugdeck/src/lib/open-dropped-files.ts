/**
 * open-dropped-files.ts — files dropped on open canvas open as cards at the
 * place under the hand.
 *
 * The one-file open ({@link openFileInCard}) leaves a fresh card's place to
 * the deck's ranking and flashes a card already holding the path where it
 * stands. A drop names a place, so its cards open there, and a card already
 * holding a dropped path comes to that place. Moving a card to a place is the
 * shell's arrangement's work, so this module reads the shell's whole deck and
 * lives apart from `open-file-in-card.ts`, which body pages load too.
 *
 * Its only caller is the shell's deck canvas, which judges the drop whole
 * before it calls ([B04]).
 *
 * @module lib/open-dropped-files
 */

import { mayDeferCommitInView, transferFocusForActivation } from "@/focus-transfer";
import type { CardDeck } from "@/card-deck";
import type { IDeckManagerStore } from "@/deck-manager-store";
import type { DeckState } from "@/layout-tree";
import { deckSlotsOf } from "@/deck-store-selectors";
import type { CardPlace } from "./opening-placement";
import { bodyCardByPath } from "./open-file-in-card";
import { findTextCardByPath } from "./text-card-open-registry";
import { findFileViewCardByPath } from "./file-view-open-registry";
import { isViewableFile } from "./file-kinds";
import { noteRecentDocument } from "./recent-documents";
import { flashCardPane } from "./flash-pane-border";

/** The most files one drop opens; the rest are left unopened ([B05]). */
export const DROP_OPEN_LIMIT = 5;

/**
 * The paths a drop opens, in drop order: each path once, and no more than
 * {@link DROP_OPEN_LIMIT}. A path dropped twice opens one card, because the
 * second would not find the first — a fresh card publishes its path only once
 * it mounts.
 */
export function droppedPathsToOpen(paths: readonly string[]): string[] {
  return [...new Set(paths)].slice(0, DROP_OPEN_LIMIT);
}

/**
 * Where a card already standing in a slot is seated when a drop names the gap
 * `gap` of that slot ([B06]).
 *
 * An arrival's gaps are counted over every member the slot holds, as a card
 * from elsewhere sees it, but the seating reads its index among the slot's
 * OTHER members. A pane already in the slot before the gap is one of the
 * members the gap counted, so it is seated one fewer along; anywhere else the
 * gap is the index. Without this, an open card dropped on the gap just after
 * itself would hop past its neighbour.
 */
export function seatIndexAt(
  members: readonly string[],
  paneId: string,
  gap: number,
): number {
  const own = members.indexOf(paneId);
  return own >= 0 && own < gap ? gap - 1 : gap;
}

/**
 * A registry's hit, held to the active deck ([B07]). The open registries
 * index every mounted card, and a parked workspace's cards stay mounted, so a
 * hit can be a card in another workspace — one a drop must not reach for.
 */
export function heldToActiveDeck(
  cardId: string | null | undefined,
  deck: DeckState,
): string | null {
  if (cardId === null || cardId === undefined) return null;
  return deck.cards.some((card) => card.id === cardId) ? cardId : null;
}

/** The card in the active workspace already holding `path`, if any. */
function activeHolderOf(
  store: CardDeck,
  componentId: "text" | "file-view",
  path: string,
): string | null {
  const hit =
    componentId === "text"
      ? findTextCardByPath(path)?.cardId
      : findFileViewCardByPath(path)?.cardId;
  return heldToActiveDeck(hit, store.getSnapshot()) ?? bodyCardByPath(store, componentId, path);
}

/**
 * Bring a card already open in the active workspace to the drop's place. A
 * card alone in its pane moves with its pane, at the index the drop asked
 * for; a card sharing a pane is pulled out of it into the slot, because the
 * drop named the file, not its tab-mates.
 *
 * Answers the index the card was seated at among the slot's members, when
 * the drop named one and the card took it, so the next file stands after it.
 */
function moveCardToPlace(
  store: IDeckManagerStore,
  cardId: string,
  place: CardPlace,
): number | undefined {
  const state = store.getSnapshot();
  const pane = state.panes.find((p) => p.cardIds.includes(cardId));
  if (pane === undefined) return undefined;
  if (place.kind === "point") {
    store.movePaneToPoint(pane.id, place);
    return undefined;
  }
  if (pane.cardIds.length !== 1) {
    store.assignCardToSlot(cardId, place.slot);
    return undefined;
  }
  const index =
    place.index === undefined
      ? undefined
      : seatIndexAt(
          deckSlotsOf(state, null).find((s) => s.slot === place.slot)?.members ?? [],
          pane.id,
          place.index,
        );
  store.movePaneToSlot(pane.id, place.slot, index);
  return index;
}

/**
 * Open files dropped on open canvas at the place under the hand, and answer
 * the cards that took them, in drop order.
 *
 * The caller has already judged the drop whole ([B04]); this opens what it is
 * handed. Each path goes to the card family its kind names, as every open
 * does. A card in the active workspace already holding the path comes to the
 * place; a card holding it only in another workspace is left there and a
 * fresh card opens here, so a drop never switches workspaces ([B07]). That
 * can leave two Text cards on one path, which is safe: each watches the file
 * itself, every write is conditional on the disk hash it last read, and a
 * card whose file changed under it reverts a clean buffer and merges a dirty
 * one, so neither loses the other's edits.
 *
 * The first file's card ends active ([B06]). Every file is recorded in Open
 * Recent and every card that answered flashes its border.
 */
export function openDroppedFiles(
  store: IDeckManagerStore,
  paths: readonly string[],
  place: CardPlace,
): string[] {
  const toOpen = droppedPathsToOpen(paths);
  const outgoing = store.getFirstResponderCardId();
  // Save the outgoing card's focus bag before a fresh card claims focus
  // ([L23] save-before-activation), as the one-file open does.
  if (outgoing !== null) store.invokeSaveCallback(outgoing);

  const answered: string[] = [];
  // A slot stacks every file in it; a gap places them from its index onward,
  // each after the one before, so they stand in drop order; a point puts each
  // at the point.
  let here = place;
  for (const path of toOpen) {
    noteRecentDocument(path);
    const componentId = isViewableFile(path) ? "file-view" : "text";
    const held = activeHolderOf(store, componentId, path);
    let seated = here.kind === "slot" ? here.index : undefined;
    if (held !== null) {
      seated = moveCardToPlace(store, held, here);
      answered.push(held);
    } else {
      const seed = componentId === "text" ? { path, scrollTop: 0 } : { path };
      const cardId = store.addCard(componentId, seed, { origin: outgoing, place: here });
      if (cardId !== null) answered.push(cardId);
    }
    if (here.kind === "slot" && here.index !== undefined && seated !== undefined) {
      here = { kind: "slot", slot: here.slot, index: seated + 1 };
    }
  }

  const first = answered[0];
  if (first !== undefined && store.getFirstResponderCardId() !== first) {
    transferFocusForActivation({
      outgoingCardId: store.getFirstResponderCardId(),
      incomingCardId: first,
      store,
      commitMutation: () => store.activateCard(first),
      deferCommit: mayDeferCommitInView(first),
    });
  }
  for (const cardId of answered) flashCardPane(store, cardId);
  return answered;
}
