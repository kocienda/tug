/**
 * raise-beneath — bring a card's pane forward without giving it the keyboard.
 *
 * The panes array is the z-order, and its last pane is the one the user is
 * working in. A card brought into view while they keep working there comes
 * above every other pane and stays under that one.
 *
 * @module lib/raise-beneath
 */

import type { TugPaneState } from "../layout-tree";

/**
 * `panes` with the one holding `cardId` raised to just under the active pane,
 * showing that card. It goes to the very top when the active pane is not
 * there. The same array comes back when nothing changes: the card has no
 * pane, its pane is the active one already showing it, or it already stands
 * there.
 */
export function panesRaisedBeneath(
  panes: readonly TugPaneState[],
  cardId: string,
  activePaneId: string | undefined,
): readonly TugPaneState[] {
  const host = panes.find((p) => p.cardIds.includes(cardId));
  if (host === undefined) return panes;
  const shown = host.activeCardId === cardId ? host : { ...host, activeCardId: cardId };
  if (host.id === activePaneId) {
    return shown === host ? panes : panes.map((p) => (p === host ? shown : p));
  }
  const rest = panes.filter((p) => p !== host);
  const under = rest.length > 0 && rest[rest.length - 1].id === activePaneId;
  const next = under ? [...rest.slice(0, -1), shown, rest[rest.length - 1]] : [...rest, shown];
  return next.every((p, i) => p === panes[i]) ? panes : next;
}
