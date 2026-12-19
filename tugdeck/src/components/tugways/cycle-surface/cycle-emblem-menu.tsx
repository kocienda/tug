/**
 * `useCycleEmblemMenu` — the right-click menu of a mark that wears its
 * cycle's emblem and has no menu of its own: a map's tile, and an arc line's
 * callsign.
 *
 * Every surface that draws an emblem offers Change Emblem… ([B05]). A ship
 * wears its cycle's emblem, so the item changes the cycle's look ([B06]). It
 * is the menu's one item, dispatched with the cycle it names; the page's root
 * answers it by opening the emblem picker where the menu stood.
 *
 * Laws: [L11] the item is a typed action dispatched up the chain.
 *
 * @module components/tugways/cycle-surface/cycle-emblem-menu
 */

import type React from "react";

import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import type { TugEditorContextMenuEntry } from "@/components/tugways/tug-editor-context-menu";
import { usePointMenu } from "@/components/tugways/use-point-menu";

/** The menu's items, for the cycle `cycle`. */
export function cycleEmblemMenuItems(cycle: string): TugEditorContextMenuEntry[] {
  return [{ action: TUG_ACTIONS.CHANGE_EMBLEM, label: "Change Emblem…", value: { cycle } }];
}

export interface CycleEmblemMenu {
  /** Open the menu at the event's point, claiming the event. */
  onContextMenu: (event: React.MouseEvent) => void;
  /** Render beside the mark: the menu's portal while it is open. */
  menu: React.ReactNode;
}

/** The menu of the cycle `cycle`'s marks; inert while the cycle has no id. */
export function useCycleEmblemMenu(cycle: string): CycleEmblemMenu {
  const { openAtEvent, renderMenu } = usePointMenu();
  return {
    onContextMenu: (event) => {
      if (cycle.length === 0) return;
      openAtEvent(event, null);
    },
    menu: renderMenu(cycleEmblemMenuItems(cycle)),
  };
}
