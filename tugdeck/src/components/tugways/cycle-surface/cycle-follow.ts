/**
 * cycle-follow — a press that opens an arc brings its session to the user.
 *
 * The sidebar card is a session switcher: opening an arc there, by its tile
 * or by its line, also brings forward the card holding the arc's session. The
 * card gives the act through {@link CycleFollowContext}; a host that gives
 * none, the shade or the full-size card, opens arcs and moves nothing.
 *
 * Only the user's own opening of one arc follows. Closing one, an Option-press
 * that opens many, the open arcs a card comes back with and a change in the
 * data all go by other paths and never reach here.
 *
 * Laws: [L02] whether a card holds the session is read through its store's
 *       hook, so a mark changes when that card opens or closes.
 *
 * @module components/tugways/cycle-surface/cycle-follow
 */

import React from "react";

import type { SectionOpener } from "@/components/tugways/tug-accordion-press";
import { NO_ACTIVATE_ATTRIBUTE } from "@/lib/activation-policy";
import { useCardIdForSession } from "@/lib/card-session-binding-store";

/** Bring forward the card holding `session`; `by` is what opened the arc. */
export type CycleFollow = (session: string, by: SectionOpener) => void;

/** The host's own follow, or null where opening an arc moves nothing. */
export const CycleFollowContext = React.createContext<CycleFollow | null>(null);

/** What opened a mark, from its click: a key's click carries no press count. */
export const openerOf = (event: { detail: number }): SectionOpener => (event.detail > 0 ? "pointer" : "keyboard");

/**
 * The attributes of a mark or a line whose press would open the arc of
 * `session`. While that press will also front a card, the pointer going down
 * claims no focus: the click makes the one change, so the workspace moves
 * once. Any other press activates the card it lands in, as every press does.
 */
export function useFollowMark(session: string | undefined, open: boolean): Record<string, string> {
  const follows = React.useContext(CycleFollowContext) !== null;
  const cardId = useCardIdForSession(session ?? "");
  return follows && !open && session !== undefined && cardId !== null ? { [NO_ACTIVATE_ATTRIBUTE]: "" } : {};
}
