/**
 * useTugConfirm — ask a yes-or-no question in any of the three containers
 * through one options type and one result channel.
 *
 * `ask(options, where)` resolves `true` when the question is confirmed and
 * `false` when it is cancelled, dismissed or taken back. `where` is the
 * container:
 *
 * - `"alert"` — the app-modal `TugAlert` singleton, through `useTugAlert()`.
 *   The alert's own click path (dispatch to the chain, then resolve directly)
 *   is untouched: this hook only calls the function the provider hands out.
 * - `{ sheet: showSheet }` — a pane-modal `TugAlertSheet` on a card's sheet
 *   host, through `presentAlertSheet`.
 * - `{ anchor }` — the hook's `TugConfirmPopover`, asked through its handle with an
 *   element or a measured region as the anchor. Pass the placement to
 *   `useTugConfirm(placement)` and render the returned `confirmPopover` once,
 *   anywhere in the caller's tree. The pending question and its anchor live
 *   here, so a caller no longer keeps its own pending-and-anchor pair.
 *
 * Each container keeps its own defaults (a popover confirms with a `danger`
 * "Confirm"; an alert with an `action` "OK"), because changing a default
 * changes what a dialog asks.
 *
 * `options.signal` takes the question back in every container: aborting
 * dismisses the alert, closes the sheet this presenter opened, or cancels
 * the popover, and the promise resolves `false`.
 *
 * Laws: [L11] the containers' controls emit the answer; [L19] component
 * authoring guide.
 *
 * @module components/tugways/use-tug-confirm
 */

import React from "react";

import { useOptionalTugAlert } from "./tug-alert";
import { presentAlertSheet } from "./tug-alert-sheet";
import {
  TugConfirmPopover,
  type TugConfirmPopoverHandle,
  type TugConfirmRequest,
} from "./tug-confirm-popover";
import type { TugPopoverMeasurable } from "./tug-popover";
import type { ShowSheetOptions } from "./tug-sheet";
import type { TugButtonRole } from "./tug-push-button";

/** What a confirmation asks, in any container. */
export interface TugConfirmOptions {
  title?: string;
  message?: React.ReactNode;
  confirmLabel?: string;
  /** The Cancel button's label, or `null` for a single-button question. */
  cancelLabel?: string | null;
  confirm?: { role?: TugButtonRole };
  /** Icon element override; `null` for none. Each container has its default. */
  icon?: React.ReactNode | null;
  /** Takes the question back; the promise resolves false. */
  signal?: AbortSignal;
}

/** The popover draws a string message and styles three confirm roles. */
export type TugConfirmAnchorOptions = Omit<TugConfirmOptions, "message" | "confirm" | "cancelLabel" | "icon"> & {
  message: string;
  cancelLabel?: string;
  confirm?: { role?: Extract<TugButtonRole, "danger" | "action" | "accent"> };
  /** This question's collision boundary, for a site that varies it by anchor. */
  collisionBoundary?: Element | null | Array<Element | null>;
};

export type TugConfirmSheetHost = (options: ShowSheetOptions) => Promise<string | undefined>;

/** Where a question is asked. */
export type TugConfirmWhere =
  | "alert"
  | { sheet: TugConfirmSheetHost }
  | { anchor: HTMLElement | TugPopoverMeasurable };

/** How the hook's popover is placed; fixed per hook, as it is per site. */
export interface TugConfirmPopoverPlacement {
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  sideOffset?: number;
  sticky?: "partial" | "always";
  collisionPadding?: number;
  collisionBoundary?: Element | null | Array<Element | null>;
  showArrow?: boolean;
  className?: string;
  "data-testid"?: string;
}

export interface TugConfirmAsk {
  (options: TugConfirmAnchorOptions, where: { anchor: HTMLElement | TugPopoverMeasurable }): Promise<boolean>;
  (options: TugConfirmOptions, where: "alert" | { sheet: TugConfirmSheetHost }): Promise<boolean>;
}

/**
 * Returns `ask`, and the popover element to render when the caller asks by
 * anchor (`null` unless `popover` placement was given).
 */
export function useTugConfirm(popover?: TugConfirmPopoverPlacement): {
  ask: TugConfirmAsk;
  confirmPopover: React.ReactElement | null;
} {
  const showAlert = useOptionalTugAlert();
  const hasPopover = popover !== undefined;
  // The hook's popover — the pending question and its anchor live inside it,
  // so a caller keeps no pending-and-anchor pair of its own.
  const popoverRef = React.useRef<TugConfirmPopoverHandle | null>(null);
  // A question asked before the popover has mounted — from a layout effect
  // on the caller's first commit, before a deferred subtree renders the
  // popover — waits here and is asked the moment the popover arrives.
  const waitingRef = React.useRef<{
    request: TugConfirmRequest;
    resolve: (ok: boolean) => void;
  } | null>(null);
  const setPopover = React.useCallback((handle: TugConfirmPopoverHandle | null) => {
    popoverRef.current = handle;
    const waiting = waitingRef.current;
    if (handle === null || waiting === null) return;
    waitingRef.current = null;
    void handle.confirm(waiting.request).then(waiting.resolve);
  }, []);
  React.useEffect(
    () => () => {
      const waiting = waitingRef.current;
      waitingRef.current = null;
      waiting?.resolve(false);
    },
    [],
  );

  const ask = React.useCallback(
    (options: TugConfirmOptions | TugConfirmAnchorOptions, where: TugConfirmWhere): Promise<boolean> => {
      if (where === "alert") {
        if (showAlert === null) {
          return Promise.reject(new Error("useTugConfirm: asking by alert needs a TugAlertProvider"));
        }
        return showAlert(options);
      }
      if ("sheet" in where) {
        return presentAlertSheet(where.sheet, { ...options, title: options.title ?? "" });
      }
      const { signal, title: _title, ...asked } = options as TugConfirmAnchorOptions;
      // A question by anchor is drawn by the hook's popover, which exists only
      // when a placement was given. Without one nothing would ever draw it,
      // so it is refused at once, as an alert with no provider is.
      if (!hasPopover) {
        return Promise.reject(
          new Error("useTugConfirm: asking by anchor needs a popover placement"),
        );
      }
      if (signal?.aborted) return Promise.resolve(false);
      const request: TugConfirmRequest = { ...asked, anchor: where.anchor };
      const popoverHandle = popoverRef.current;
      let answer: Promise<boolean>;
      if (popoverHandle !== null) {
        answer = popoverHandle.confirm(request);
      } else {
        // A question already waiting is answered no; this one takes its place.
        waitingRef.current?.resolve(false);
        answer = new Promise<boolean>((resolve) => {
          waitingRef.current = { request, resolve };
        });
      }
      if (signal === undefined) return answer;
      // The popover may be asking someone else's question once this one has
      // settled, so the abort stops listening the moment it does.
      const withdraw = (): void => {
        const waiting = waitingRef.current;
        if (waiting !== null && waiting.request === request) {
          waitingRef.current = null;
          waiting.resolve(false);
          return;
        }
        popoverRef.current?.dismiss();
      };
      signal.addEventListener("abort", withdraw, { once: true });
      return answer.finally(() => signal.removeEventListener("abort", withdraw));
    },
    [showAlert, hasPopover],
  ) as TugConfirmAsk;

  const confirmPopover =
    popover !== undefined ? <TugConfirmPopover ref={setPopover} message="" {...popover} /> : null;

  return { ask, confirmPopover };
}
