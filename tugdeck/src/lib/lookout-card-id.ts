/**
 * lookout-card-id.ts — the Lookout card's registry id, on its own.
 *
 * The Lookout pane is identified by the card it hosts, so code far from the
 * card's React graph (the menu table, the default sides, the toggles) has to
 * name this constant. A leaf module keeps those module graphs pure, the same
 * reasoning as `jots-card-id.ts`.
 *
 * It is a persistence key: a saved layout names the card by this string, so
 * it never changes once it has shipped.
 *
 * @module lib/lookout-card-id
 */

/** Registry componentId of the Lookout card. */
export const LOOKOUT_CARD_ID = "lookout";
