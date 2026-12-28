/**
 * cycles-card-registration.tsx — registers the full-size Cycles & Arcs card.
 *
 * A content card of its own, beside the sidebar card of the same title: it
 * stands in any slot, is listed among the deck's cards, and several can be
 * open, each on its own cycles.
 *
 * @module components/arcs/cycles-card-registration
 */

import React from "react";
import { registerCard, type CardIdentityFacts } from "@/card-registry";
import { CONTENT_WIDTH_COMFY_PX } from "@/lib/layout-imposer";
import { parkedCardBag } from "@/lib/card-identity";
import { CYCLES_CARD_ID } from "@/lib/cycles-card-id";
import { onlyCycleOf } from "@/lib/cycles-scope";
import { getOpenCard } from "@/lib/open-card-registry";
import { CyclesCardContent } from "./cycles-card";
import { CYCLES_CARD_TITLE } from "./cycles-card-header";
import { cyclesCardTitle, parseCyclesScope } from "./cycles-card-scope";

/** What a mounted card holds: the cycles it is on now, which its saved scope may trail. */
function liveCyclesIdentity(cardId: string): CardIdentityFacts | null {
  const scope = getOpenCard("cycles", cardId)?.getScope() ?? null;
  return scope === null ? null : { title: cyclesCardTitle(scope) ?? CYCLES_CARD_TITLE, onCycle: onlyCycleOf(scope) };
}

/** What a card nobody has mounted holds: the cycles its saved scope names. */
function parkedCyclesIdentity(cardId: string): CardIdentityFacts | null {
  const scope = parseCyclesScope(parkedCardBag(cardId)?.scope);
  const title = scope === null ? null : cyclesCardTitle(scope);
  return scope === null || title === null ? null : { title, onCycle: onlyCycleOf(scope) };
}

export function registerCyclesCard(): void {
  registerCard({
    componentId: CYCLES_CARD_ID,
    contentFactory: (cardId) => <CyclesCardContent cardId={cardId} />,
    // A card is a choice of cycles somebody made, and closing it loses that
    // choice, so a close always asks.
    defaultMeta: { title: CYCLES_CARD_TITLE, icon: "GitBranch", closable: true, confirmClose: true },
    identity: { live: liveCyclesIdentity, parked: parkedCyclesIdentity },
    // Its verbs aim at the Session card focused before it, as the sidebar
    // card's do.
    bodyFollows: true,
    sizePolicy: {
      // A map 480 px wide, and the 28 px the card's border, padding and
      // scrollbar take: what a mark opens is as wide as the map, and in a
      // narrower one its rows would wrap at every few words.
      min: { width: 508, height: 320 },
      preferred: { width: CONTENT_WIDTH_COMFY_PX, height: 720 },
    },
    takesContentWidth: true,
  });
}
