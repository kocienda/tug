/**
 * `useTugSheetClose` — the close a sheet's own content reaches for: a stable
 * function that dispatches `cancelDialog` at the nearest sheet's responder.
 *
 * Laws: [L11] controls emit actions; responders handle actions.
 */

import { useCallback, useContext, useId } from "react";
import { useResponderChain } from "../responder-chain-provider";
import { TUG_ACTIONS } from "../action-vocabulary";
import { TugSheetContext } from "./sheet-context";

/* ---------------------------------------------------------------------------
 * useTugSheetClose — consumer-facing close hook
 * ---------------------------------------------------------------------------*/

/**
 * Returns a stable `close()` function that dismisses the nearest
 * ancestor `<TugSheet>`. Intended for Cancel / Save / Apply buttons
 * inside a sheet's content — they call `close()` on click and the sheet
 * closes via the chain-native path (`sendToTarget` at the sheet's
 * responder id, which routes to the sheet's own `cancelDialog` handler).
 *
 * Must be called from a component rendered inside a `<TugSheet>` — the
 * hook reads the enclosing sheet's responder id from `TugSheetContext`.
 * Outside a TugSheet the returned function is a no-op (with a dev
 * warning) so standalone previews / tests can render the same button
 * components without crashing.
 *
 * Outside a `ResponderChainProvider` the function falls back to
 * `onOpenChange(false)` on the sheet context, matching the
 * no-provider fallbacks elsewhere in the sheet.
 */
export function useTugSheetClose(): () => void {
  const ctx = useContext(TugSheetContext);
  const manager = useResponderChain();
  const fallbackSenderId = useId();

  return useCallback(() => {
    if (!ctx) {
      if (process.env.NODE_ENV !== "production") {
        console.warn(
          "[useTugSheetClose] called outside <TugSheet>. No-op.",
        );
      }
      return;
    }
    if (manager) {
      manager.sendToTarget(ctx.responderId, {
        action: TUG_ACTIONS.CANCEL_DIALOG,
        sender: fallbackSenderId,
        phase: "discrete",
      });
    } else {
      ctx.onOpenChange(false);
    }
  }, [ctx, manager, fallbackSenderId]);
}
