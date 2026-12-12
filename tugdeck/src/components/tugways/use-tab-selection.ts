/**
 * useTabSelection — the selection and keyboard code every tab strip shares.
 *
 * A tab strip is a view switcher: picking a tab, by a press or by the
 * keyboard cursor, dispatches `selectTab` with the tab's value through the
 * responder chain to the parent responder, which owns the selection [L11].
 * The strip is one item-container stop in the engine's Tab walk when it is
 * authored into a focus group, and it commits **live** — every arrow move
 * selects the tab the cursor lands on (the ARIA "automatic activation"
 * pattern), so the cursor always rides the selected tab.
 *
 * `TugTabs` and the pane's tab bar both call it, each with its own way to
 * collect its tab elements and read a tab's value. Each caller keeps its own
 * `syncItems` layout effect, because when the cursor's range has to be
 * refreshed is a fact about the caller [L03].
 *
 * Laws: [L03] registrations events depend on are layout effects (the
 * keyboard hook's), [L11] controls emit actions.
 */

import { useCallback, useId, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useControlDispatch } from "./use-control-dispatch";
import { useItemGroupKeyboard } from "./use-item-group-keyboard";
import { TUG_ACTIONS } from "./action-vocabulary";
import type { FocusPolicy } from "./focus-manager";

export interface UseTabSelectionOptions {
  /** The selected tab's value. */
  value: string;
  /** Stable sender id for the `selectTab` dispatch; auto-derived when omitted. */
  senderId?: string;
  /** The tab elements the cursor may land on, in DOM order. */
  items: () => HTMLElement[];
  /** The value a tab element carries. */
  valueOf: (el: Element | null) => string;
  /** Focus group the strip is authored into; absent, it registers no stop. */
  focusGroup?: string;
  /** Order within {@link focusGroup}. Default 0. */
  focusOrder?: number;
  /** Walk policy when registered. */
  focusPolicy?: FocusPolicy;
}

export interface UseTabSelection {
  /** Ref callback for the strip's root: it becomes the engine focusable. */
  attachRoot: (el: HTMLElement | null) => void;
  /** The strip's keydown handler. */
  onKeyDown: (event: ReactKeyboardEvent) => void;
  /** Refresh the cursor's range; the caller runs it in a layout effect. */
  syncItems: () => void;
  /** A press on the tab carrying `value`: park the cursor on it and select it. */
  selectFromPointer: (value: string) => void;
  /** The sender id the dispatch carries. */
  senderId: string;
}

export function useTabSelection({
  value,
  senderId,
  items,
  valueOf,
  focusGroup,
  focusOrder = 0,
  focusPolicy,
}: UseTabSelectionOptions): UseTabSelection {
  // Chain dispatch [L11]: every selection goes to the parent responder.
  // Outside a provider it is a no-op.
  const { dispatch: controlDispatch } = useControlDispatch();
  const fallbackSenderId = useId();
  const effectiveSenderId = senderId ?? fallbackSenderId;
  const dispatchSelectTab = useCallback(
    (tabValue: string) => {
      controlDispatch({
        action: TUG_ACTIONS.SELECT_TAB,
        value: tabValue,
        sender: effectiveSenderId,
        phase: "discrete",
      });
    },
    [controlDispatch, effectiveSenderId],
  );

  // One focusable id for the whole strip.
  const focusId = useId();

  const { attachRoot, onKeyDown, syncItems, setCursor } = useItemGroupKeyboard({
    id: focusId,
    group: focusGroup ?? "",
    order: focusOrder,
    policy: focusPolicy,
    register: focusGroup !== undefined,
    commit: "live",
    collectItems: items,
    initialIndex: () => {
      const i = items().findIndex((el) => valueOf(el) === value);
      return i >= 0 ? i : 0;
    },
    // Live: every arrow move selects; Space/Enter re-affirm the current tab.
    onMove: (element) => {
      const v = valueOf(element);
      if (v) dispatchSelectTab(v);
    },
    onSelect: (element) => {
      const v = valueOf(element);
      if (v) dispatchSelectTab(v);
    },
  });

  // A press selects the tab and parks the cursor on it, so a following arrow
  // continues from the pressed tab.
  const selectFromPointer = useCallback(
    (tabValue: string) => {
      const idx = items().findIndex((el) => valueOf(el) === tabValue);
      if (idx >= 0) setCursor(idx);
      dispatchSelectTab(tabValue);
    },
    [items, valueOf, setCursor, dispatchSelectTab],
  );

  return { attachRoot, onKeyDown, syncItems, selectFromPointer, senderId: effectiveSenderId };
}
