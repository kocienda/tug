/**
 * use-menu-item-dispatch.ts — how an in-app menu item dispatches.
 *
 * A menu is a door like a chord or a button, so an item whose action names a
 * registry command goes through the funnel, `dispatchCommandForContinuation`
 * ([L30]): it is looked up, observed, and routed by its row, and a
 * `registry`-routed command reaches its handler rather than walking a chain
 * that holds none. The menu still knows its own surface — a context menu acts
 * on the surface it opened over, which need not hold first responder — so the
 * funnel walks from the menu's parent responder.
 *
 * An item whose action is currency rather than a command (`set-value` and the
 * other control vocabulary a popup reports to its owner) dispatches as it
 * always has: targeted at the parent responder ([L11]). So does a command
 * whose routing names no walk the funnel can start from the menu's surface:
 * `native` (Cut, Copy, Paste, Delete — AppKit performs them from the menu
 * bar, but an in-app menu's row is answered by the surface's own handler,
 * which the funnel's native branch never reaches) and `target` (which needs
 * a target id the row does not carry).
 *
 * Either way the continuation comes back unrun, so the menu plays its blink
 * first and runs the visible work after it.
 *
 * @module components/tugways/use-menu-item-dispatch
 */

import { useCallback, useContext } from "react";

import { dispatchCommandForContinuation } from "@/command-dispatch";
import { COMMANDS_BY_ID } from "./command-registry";
import { ResponderParentContext } from "./responder-chain";
import type { ActionEvent, DispatchResult } from "./responder-chain";
import { useControlDispatch } from "./use-control-dispatch";

/** Dispatch one menu item's event; see the module docblock for the fork. */
export function useMenuItemDispatch(): (event: ActionEvent) => DispatchResult {
  const { dispatchForContinuation } = useControlDispatch();
  const parentId = useContext(ResponderParentContext);
  return useCallback(
    (event: ActionEvent): DispatchResult => {
      if (parentId !== null && menuItemTakesFunnel(event.action)) {
        return dispatchCommandForContinuation(
          event.action,
          event.value !== undefined ? { value: event.value } : undefined,
          { from: parentId, ...(event.sender !== undefined ? { sender: event.sender } : {}) },
        );
      }
      return dispatchForContinuation(event);
    },
    [dispatchForContinuation, parentId],
  );
}

/**
 * Whether a menu item with this action goes through the command funnel: it
 * names a registry command whose routing the funnel can carry from the
 * menu's surface (`first-responder`, `key-card`, `registry`). Everything
 * else, currency and the `native` and `target` rows alike, is a targeted
 * dispatch at the menu's owner.
 */
export function menuItemTakesFunnel(action: string): boolean {
  const routing = COMMANDS_BY_ID.get(action)?.routing;
  return routing === "first-responder" || routing === "key-card" || routing === "registry";
}
