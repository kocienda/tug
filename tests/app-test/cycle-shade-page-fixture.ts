/**
 * cycle-shade-page-fixture.ts — stating which page a card's cycle shade
 * shows, before the app launches.
 *
 * Each card keeps the page its shade last showed, in tugbank beside the
 * shade's height, and a card that kept none shows Work, which has no map. A
 * test that reads the shade's map states its page, by writing the card's key
 * into the tugbank it launches with.
 */

import { tugbankWrite } from "./_harness/tugbank-helpers";

/** The domain the shade keeps its height, its divider and its page in, under the dev build. */
export const SHADE_PAGE_DOMAIN = "dev.tugapp.dev.shade-height";

/** A page of the shade, by the name the card keeps. */
export type ShadePage = "overview" | "work" | "map" | "everything";

/** The key a card's page is kept under. */
export const shadePageKey = (cardId: string): string => `cycle-shade-page:${cardId}`;

/** Have card `cardId`'s shade rise on `page`, in the tugbank at `path`. */
export function seedShadePage(path: string, page: ShadePage, cardId = "A"): void {
  tugbankWrite(path, SHADE_PAGE_DOMAIN, shadePageKey(cardId), "string", page);
}
