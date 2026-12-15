/**
 * useTugConfirm — ask the user a question in any of the three containers
 * through one call, `ask`, whose promise resolves to the answer.
 *
 * `ask(options, where)` resolves `true` when a yes-or-no question is
 * confirmed and `false` when it is cancelled, dismissed or taken back.
 * `where` is the container:
 *
 * - `"alert"` — the app-modal `TugAlert` singleton, through `useTugAlert()`'s `ask`.
 *   The alert's own click path (dispatch to the chain, then resolve directly)
 *   is untouched: this hook only calls the function the provider hands out.
 * - `{ sheet: showSheet }` — a pane-modal `TugAlertSheet` on a card's sheet
 *   host. A sheet question may also carry a `checkboxLabel`, and then resolves
 *   `{ checked }` when confirmed or `null`; or a list of `choices`, and then
 *   resolves the chosen id or `null`.
 * - `{ anchor }` — the hook's `TugConfirmPopover`, asked through its handle with an
 *   element or a measured region as the anchor. Pass the placement to
 *   `useTugConfirm(placement)` and render the returned `confirmPopover` once,
 *   anywhere in the caller's tree. The pending question and its anchor live
 *   here, so a caller no longer keeps its own pending-and-anchor pair.
 * - `"trigger"` — the hook's `TugConfirmPopover` dropped from a trigger the
 *   caller renders through the returned `confirmTrigger(trigger)`. Radix
 *   wires the trigger (`aria-expanded`, focus returns to it on close) and the
 *   box spans it, as a popover around its own button always has. One trigger
 *   per hook; the trigger's press asks.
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
import {
  TugAlertSheetView,
  withdrawOnAbort,
  type TugAlertSheetChoiceOptions,
  type TugAlertSheetOptions,
} from "./tug-alert-sheet";
import {
  TugConfirmPopover,
  type TugConfirmPopoverHandle,
  type TugConfirmRequest,
} from "./tug-confirm-popover";
import { MODAL_REST_LINE } from "./tug-modal-rest-line";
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

/** A sheet question with a checkbox under its message; answered `{ checked }` or `null`. */
export type TugConfirmCheckboxOptions = TugConfirmOptions & { checkboxLabel: string };

/** A sheet question answered by one of several buttons; answered the chosen id or `null`. */
export type TugConfirmChoiceOptions = TugAlertSheetChoiceOptions;

/** Where a question is asked. */
export type TugConfirmWhere =
  | "alert"
  | "trigger"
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
  (options: TugConfirmAnchorOptions, where: { anchor: HTMLElement | TugPopoverMeasurable } | "trigger"): Promise<boolean>;
  (options: TugConfirmCheckboxOptions, where: { sheet: TugConfirmSheetHost }): Promise<{ checked: boolean } | null>;
  (options: TugConfirmChoiceOptions, where: { sheet: TugConfirmSheetHost }): Promise<string | null>;
  (options: TugConfirmOptions, where: "alert" | { sheet: TugConfirmSheetHost }): Promise<boolean>;
}

/**
 * Returns `ask`, and the popover element to render when the caller asks by
 * anchor (`null` unless `popover` placement was given), and `confirmTrigger`,
 * which wraps the one trigger a question asked `"trigger"` drops from.
 */
export function useTugConfirm(popover?: TugConfirmPopoverPlacement): {
  ask: TugConfirmAsk;
  confirmPopover: React.ReactElement | null;
  confirmTrigger: (trigger: React.ReactElement) => React.ReactElement;
} {
  const showAlert = useOptionalTugAlert();
  const hasPopover = popover !== undefined;
  // The hook's popover — the pending question and its anchor live inside it,
  // so a caller keeps no pending-and-anchor pair of its own.
  const popoverRef = React.useRef<TugConfirmPopoverHandle | null>(null);
  // The trigger-placed popover, mounted by `confirmTrigger`.
  const triggerRef = React.useRef<TugConfirmPopoverHandle | null>(null);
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
    (
      options: TugConfirmOptions | TugConfirmAnchorOptions | TugConfirmChoiceOptions,
      where: TugConfirmWhere,
    ): Promise<boolean | { checked: boolean } | string | null> => {
      if (where === "alert") {
        if (showAlert === null) {
          return Promise.reject(new Error("useTugConfirm: asking by alert needs a TugAlertProvider"));
        }
        return showAlert.ask(options as TugConfirmOptions);
      }
      if (where === "trigger") {
        const { signal, title: _title, ...asked } = options as TugConfirmAnchorOptions;
        const triggerHandle = triggerRef.current;
        if (triggerHandle === null) {
          return Promise.reject(new Error("useTugConfirm: asking by trigger needs confirmTrigger rendered"));
        }
        if (signal?.aborted) return Promise.resolve(false);
        const answer = triggerHandle.confirm(asked);
        if (signal === undefined) return answer;
        const withdraw = (): void => triggerHandle.dismiss();
        signal.addEventListener("abort", withdraw, { once: true });
        return answer.finally(() => signal.removeEventListener("abort", withdraw));
      }
      if ("sheet" in where) {
        if ("choices" in options) return askSheetChoice(where.sheet, options);
        const asked = options as TugConfirmOptions & { checkboxLabel?: string | null };
        const sheetOptions = { ...asked, title: asked.title ?? "" };
        if (typeof asked.checkboxLabel === "string") return askSheetCheckbox(where.sheet, sheetOptions);
        return askSheet(where.sheet, sheetOptions);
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
  const confirmTrigger = (trigger: React.ReactElement): React.ReactElement => (
    <TugConfirmPopover ref={triggerRef} message="" {...popover}>
      {trigger}
    </TugConfirmPopover>
  );

  return { ask, confirmPopover, confirmTrigger };
}

/**
 * A yes-or-no question on a card's sheet host. The sheet opens at `sm` width
 * with `showHeader: false` so the alert layout owns the panel, and rests on
 * the host card's modal rest line like every other modal surface there
 * (`tuglaws/modal-rest-line.md`). A host with no view slot (a text card, an
 * image card) matches nothing and keeps the default top anchor.
 */
function askSheet(showSheet: TugConfirmSheetHost, options: TugAlertSheetOptions): Promise<boolean> {
  const { signal, ...shown } = options;
  if (signal?.aborted) return Promise.resolve(false);
  const withdraw = withdrawOnAbort(signal);
  return withdraw
    .settle(
      showSheet({
        title: shown.title,
        size: "sm",
        showHeader: false,
        entrance: "rise",
        bottomAnchorSelector: MODAL_REST_LINE,
        content: (close) => {
          withdraw.bind(close);
          return <TugAlertSheetView {...shown} onConfirm={() => close("ok")} onCancel={() => close()} />;
        },
      }),
    )
    .then((result) => result === "ok");
}

/**
 * A sheet question with a checkbox, shown as {@link askSheet} is but at `md`
 * width so a long checkbox label sits on one line.
 */
function askSheetCheckbox(
  showSheet: TugConfirmSheetHost,
  options: TugAlertSheetOptions,
): Promise<{ checked: boolean } | null> {
  const { signal, ...shown } = options;
  if (signal?.aborted) return Promise.resolve(null);
  const withdraw = withdrawOnAbort(signal);
  return withdraw
    .settle(
      showSheet({
        title: shown.title,
        size: "md",
        showHeader: false,
        entrance: "rise",
        bottomAnchorSelector: MODAL_REST_LINE,
        content: (close) => {
          withdraw.bind(close);
          return (
            <TugAlertSheetView
              {...shown}
              onConfirm={(checked) => close(checked ? "checked" : "unchecked")}
              onCancel={() => close()}
            />
          );
        },
      }),
    )
    .then((result) =>
      result === "checked" || result === "unchecked" ? { checked: result === "checked" } : null,
    );
}

/**
 * A sheet question answered by one of several buttons. Shown as
 * {@link askSheet} is unless `options.placement` is given, which replaces the
 * placement whole: a host that wants the default top anchor passes `{ size }`
 * and nothing else.
 */
function askSheetChoice(showSheet: TugConfirmSheetHost, options: TugAlertSheetChoiceOptions): Promise<string | null> {
  const { placement, signal, ...view } = options;
  if (signal?.aborted) return Promise.resolve(null);
  const withdraw = withdrawOnAbort(signal);
  return withdraw
    .settle(
      showSheet({
        title: options.title,
        showHeader: false,
        ...(placement ?? { size: "sm", entrance: "rise", bottomAnchorSelector: MODAL_REST_LINE }),
        content: (close) => {
          withdraw.bind(close);
          return <TugAlertSheetView {...view} onSelect={(id) => close(id)} />;
        },
      }),
    )
    .then((result) => result ?? null);
}
