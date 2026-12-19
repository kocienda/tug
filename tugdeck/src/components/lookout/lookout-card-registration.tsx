/**
 * lookout-card-registration.tsx — registers the Lookout card ([L25]).
 *
 * The sixth sidebar card: an ordinary registered card hosted by the normal
 * `CardHost` inside a sidebar pane, on the Jots template.
 *
 * INVARIANT: `registerLookoutCard()` MUST run at boot unconditionally and
 * before the deck restores its layout — `filterRegisteredCards` drops panes
 * whose only card's componentId is unregistered at load, so a gated card
 * would evaporate its rail on every reload.
 *
 * `family: "lookout"` (a family no free pane's `acceptsFamilies` lists) plus
 * `acceptsFamilies: []` makes the card un-mergeable in both directions.
 *
 * @module components/lookout/lookout-card-registration
 */

import React from "react";
import { registerCard } from "@/card-registry";
import { LOOKOUT_CARD_ID } from "@/lib/lookout-card-id";
import { LookoutContent } from "./lookout-card";

export { LOOKOUT_CARD_ID };

/** The width the Lookout rail opens at before the user has sized it: the
 *  right side's, beside Workspaces and Layout. */
export const DEFAULT_LOOKOUT_WIDTH_PX = 375;

/** The narrowest a PR's title and its checks' roll-up still read at. */
export const MIN_LOOKOUT_WIDTH_PX = 300;

/** Register the Lookout card. `hidden` keeps it out of the type-picker `[+]`
 *  menu — it is reachable through its own menu row, like every rail card. */
export function registerLookoutCard(): void {
  registerCard({
    componentId: LOOKOUT_CARD_ID,
    family: "lookout",
    acceptsFamilies: [],
    contentFactory: (cardId: string) => <LookoutContent cardId={cardId} />,
    defaultMeta: { title: "Lookout", icon: "GitPullRequest", closable: true },
    // Rank 5: a list, so it grows, but open pull requests come slower than
    // arcs do; it stands ahead only of the fixed-content Layout card.
    greedRank: 5,
    hidden: true,
    // Its one focus stop is Refresh, which the keyboard reaches the moment
    // the card is key ([P10]).
    kbfAtRest: true,
    layoutRole: "sidebar",
    // Out of the Cards list, as every rail card is.
    cardsGroup: "none",
    sizePolicy: {
      min: { width: MIN_LOOKOUT_WIDTH_PX, height: 160 },
      preferred: { width: DEFAULT_LOOKOUT_WIDTH_PX, height: 600 },
    },
  });
}
