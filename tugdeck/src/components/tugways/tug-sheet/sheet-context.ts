/**
 * The context a `<TugSheet>` root hands its trigger, its content and
 * `useTugSheetClose`: whether the sheet is open, how to change that, and the
 * ids the content registers under.
 */

import { createContext, useContext } from "react";

/* ---------------------------------------------------------------------------
 * Internal context
 * ---------------------------------------------------------------------------*/

export interface TugSheetContextValue {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contentId: string;
  /**
   * Responder id the <TugSheetContent> registers under. Carried on the
   * context so consumer children can target dispatches directly at the
   * sheet via `manager.sendToTarget(responderId, ...)` — critical for
   * the close path, which must not depend on the sheet being first
   * responder (see `useTugSheetClose` for the canonical usage).
   */
  responderId: string;
}

export const TugSheetContext = createContext<TugSheetContextValue | null>(null);

export function useTugSheetContext(): TugSheetContextValue {
  const ctx = useContext(TugSheetContext);
  if (!ctx) {
    throw new Error("TugSheet sub-components must be used within <TugSheet>.");
  }
  return ctx;
}
