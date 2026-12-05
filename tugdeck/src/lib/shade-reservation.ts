/**
 * shade-reservation.ts — the one gesture by which a raised shade's height
 * becomes a want on the member its card stands as.
 *
 * A pushup shade on a Session card (a reading, the cycle shade) rises into
 * the card's transcript slot and is capped at four fifths of it, so a card
 * standing small in a split slot gives the shade a crumb to rise into. While
 * it is up, the shade asks the slot for the member height that holds it
 * whole, and the allocator pays that want from the neighbours down to their
 * floors and no further; past that the shade scrolls inside what it got.
 * Lowering it drops the claim, and the card falls back into its stored share.
 *
 * The claim rides {@link DeckState.shadeReservations} rather than the sheet's
 * record — see that field for why — and `placeMembers` reads the member's one
 * want as the larger of the two. Resolving the card to its member is
 * {@link sheetReservationMemberIdOf}'s, the same way a sheet's is resolved, so
 * a pinned rail member is keyed by componentId exactly as its sheet would be.
 *
 * @module lib/shade-reservation
 */

import { getCardDeck } from "@/lib/deck-store-registry";
import type { ShadeKind } from "@/lib/arc-shade-controller";
import { isCardFolded, unfoldCardForBiddenSurface } from "@/lib/card-fold";
import { FOLDED_CARD_HEIGHT_PX } from "@/card-registry";
import {
  PANE_TITLE_BAR_AND_CLIP_PX,
  sheetReservationMemberIdOf,
} from "@/lib/sheet-reservation";

/**
 * The share of the transcript slot a raised shade may take at rest: four
 * fifths, the cap `session-reading-shade.css` and `session-arc-shade.css`
 * state in CSS and `session-arc-shade.tsx` reads as `* 0.8`.
 */
export const SHADE_CAP_SHARE = 0.8;

/**
 * The pane's title bar alone: {@link PANE_TITLE_BAR_AND_CLIP_PX} less the
 * clip's one-pixel drop, which is a sheet's term and not a shade's — a shade
 * stands inside the card's content, below the card's own chrome.
 */
const PANE_TITLE_BAR_PX = PANE_TITLE_BAR_AND_CLIP_PX - 1;

/**
 * The member height that holds a shade of `shadePx` whole: the pane's title
 * bar, the card's own chrome around its transcript slot (`cardChromePx` —
 * masthead, Z2 row and composer, which only the card can measure), and a
 * transcript slot tall enough that its four-fifths cap is `shadePx`.
 *
 * The shade reports what it knows and this does the arithmetic, the way
 * `memberFloorForSheetPanel` does for a sheet. Rounded up to the pixel so a
 * cap that lands a fraction short does not clip the shade's last line.
 */
export function memberHeightForShade(shadePx: number, cardChromePx: number): number {
  return Math.ceil(PANE_TITLE_BAR_PX + cardChromePx + shadePx / SHADE_CAP_SHARE);
}

/**
 * The member each card last claimed under, so a drop can still name it once
 * the card has stopped standing in anything — `sheet-reservation.ts`'s
 * `claimedMemberByCardId`, for the same reason.
 */
const claimedMemberByCardId = new Map<string, string>();

/**
 * Claim `memberPx` — already the member's height, {@link memberHeightForShade}
 * of the shade — for the member `cardId` stands as, or drop the claim with
 * `null`.
 *
 * Silently does nothing for no card and no deck store, as the sheet's gesture
 * does: a card renders in the gallery and in fixtures that bootstrap neither.
 * A drop on a card that stands in nothing still lands, against the member the
 * claim was made under.
 */
export function reserveShadeHeightForCard(cardId: string | null, memberPx: number | null): void {
  if (cardId === null) return;
  const deckStore = getCardDeck();
  if (deckStore === null) return;
  const standing = sheetReservationMemberIdOf(deckStore.getSnapshot(), cardId);
  if (memberPx === null) {
    const claimed = standing ?? claimedMemberByCardId.get(cardId);
    if (claimed === undefined) return;
    claimedMemberByCardId.delete(cardId);
    deckStore.setShadeReservation(claimed, null);
    return;
  }
  if (standing === null) return;
  claimedMemberByCardId.set(cardId, standing);
  deckStore.setShadeReservation(standing, memberPx);
}

/**
 * What a kind bids before it has ever risen: about a dozen rows of a reading,
 * well under the cap of any card a split slot leaves standing. The first rise
 * measures the real height and every later bid is that.
 */
export const DEFAULT_SHADE_BID_PX = 320;

/**
 * The card's chrome around its transcript slot, for a card that has never
 * reported its own: the folded form's masthead and Z2 row (the folded tier
 * less the pane's title bar) and the composer under the slot (its fixed 200px
 * text area and the rows around it). The first report replaces it.
 */
export const DEFAULT_CARD_CHROME_PX = FOLDED_CARD_HEIGHT_PX - PANE_TITLE_BAR_PX + 260;

/** The height each kind of shade last rose to, so the next click can bid it. */
const risenPxByKind = new Map<ShadeKind, number>();
/** Each card's chrome around its transcript slot, as it last measured it open. */
const chromePxByCard = new Map<string, number>();

/**
 * The member height a click bids for a shade of `kind` on `cardId`, before
 * the shade's body has mounted: the kind's last risen height, over the card's
 * last measured chrome, each with its default when nothing is remembered.
 */
export function shadeBidPx(kind: ShadeKind, cardId: string): number {
  return memberHeightForShade(
    risenPxByKind.get(kind) ?? DEFAULT_SHADE_BID_PX,
    chromePxByCard.get(cardId) ?? DEFAULT_CARD_CHROME_PX,
  );
}

/**
 * A raised shade's report: its natural height (what it holds, uncapped) and
 * the card's chrome around the slot it stands in. Remembered for the next
 * bid, and claimed, superseding the bid.
 */
export function reportShadeHeight(
  cardId: string | null,
  kind: ShadeKind,
  shadePx: number,
  cardChromePx: number,
): void {
  if (cardId === null || !(shadePx > 0) || !(cardChromePx >= 0)) return;
  risenPxByKind.set(kind, shadePx);
  chromePxByCard.set(cardId, cardChromePx);
  reserveShadeHeightForCard(cardId, memberHeightForShade(shadePx, cardChromePx));
}

/**
 * The bid a click makes as it raises a shade of `kind` ([B02], [B06]): on a
 * folded card it rides the unfold, so the claim and the unfold land in one
 * commit; on an open card it is the claim alone. Posted to the card's own
 * reservations either way, so the shade's report and its drop go through the
 * one path. Returns whether the card unfolded, as the unfold gesture does.
 */
export function bidShadeAndUnfold(cardId: string | null, kind: ShadeKind): boolean {
  if (cardId === null) return false;
  const bid = shadeBidPx(kind, cardId);
  const unfolded = isCardFolded(cardId) && unfoldCardForBiddenSurface(cardId, { shadePx: bid });
  reserveShadeHeightForCard(cardId, bid);
  return unfolded;
}

/**
 * A shade's natural height: its box, plus everything its scrollers hide —
 * what it would stand at with no cap over it. Layout pixels throughout
 * (`offsetHeight`, `clientHeight`, `scrollHeight`), so page zoom plays no part.
 *
 * The body's own overflow is not the whole of it. What the body holds is a
 * flex item that may shrink (`session-arc-shade.css`), so a reading whose
 * list scrolls on its own (STATE's log, in `.tug-popup-list-scroller`) gives
 * way inside the body and leaves the body with nothing to scroll. Read off
 * the body alone, such a shade measures as tall as the slot it was given, and
 * a card opened small claims the small height it already has. So every
 * scroller under the body adds what it hides; a nested one's hidden part adds
 * to its parent's, since the flex column passes each growth up whole.
 * `overflowYOf` reads an element's computed `overflow-y`; tests pass their own.
 */
export function naturalShadePx(
  root: HTMLElement,
  scroller: HTMLElement | null,
  overflowYOf: (el: Element) => string = (el) => getComputedStyle(el).overflowY,
): number {
  if (scroller === null) return root.offsetHeight;
  let hidden = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  for (const el of scroller.querySelectorAll<HTMLElement>("*")) {
    const over = el.scrollHeight - el.clientHeight;
    if (over <= 0) continue;
    const y = overflowYOf(el);
    if (y === "auto" || y === "scroll") hidden += over;
  }
  return root.offsetHeight + hidden;
}

/**
 * The card's chrome around the transcript slot `root` stands in: the card's
 * height less the slot's. `null` when either cannot be found or the slot is
 * shut, which is a folded card, whose chrome is not the open card's.
 */
export function cardChromeAround(root: HTMLElement): number | null {
  const slot = root.closest<HTMLElement>(".session-view-slot");
  const card = root.closest<HTMLElement>('[data-slot="session-card"]');
  if (slot === null || card === null || slot.offsetHeight <= 0) return null;
  return card.offsetHeight - slot.offsetHeight;
}

/** Forget what was remembered, for tests. */
export function _resetShadeMemoryForTest(): void {
  risenPxByKind.clear();
  chromePxByCard.clear();
  claimedMemberByCardId.clear();
}
