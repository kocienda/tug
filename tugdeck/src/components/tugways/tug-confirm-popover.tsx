/**
 * TugConfirmPopover — Pre-built confirmation pattern composing TugPopover.
 *
 * Renders an anchored popover with a message, a cancel button, and a confirm
 * button. One way to ask: `ref.current.confirm(request?) → Promise<boolean>`
 * opens the popover and resolves when the user confirms, cancels, or
 * dismisses it; `ref.current.dismiss()` takes a pending question back. Two
 * placements:
 *
 *  - **Trigger** (no `request.anchor`): anchored to the `<children>` trigger,
 *    which Radix's `Popover.Trigger` wires (`aria-expanded`/`aria-controls`,
 *    focus returns to it on close). The box spans the trigger
 *    (`data-anchored="trigger"`).
 *  - **Anchor** (`request.anchor`): anchored to any element or measured
 *    region via `<TugPopoverAnchor virtualRef>`, so one instance serves N
 *    distinct targets — the in-list confirmation shape, which
 *    `useTugConfirm` holds for its callers. The box sizes to its message
 *    (`data-anchored="external"`), since an arbitrary anchor's width says
 *    nothing about how wide the question is. Anchor to the ROW rather than
 *    to a row's hover-revealed button: the popover covers the row it opened
 *    from, the pointer leaves, and a button anchor unmounts under its own
 *    popover, which then re-resolves and hops. An anchored popover renders
 *    no trigger, so give it no `children`.
 *
 * A request's fields override the props for that question.
 *
 * Composition: TugPopover owns the popover chrome (bg, border, shadow,
 * animation). This component adds only the confirmation-specific layout:
 * message text and button row. Never touches popover tokens. [L20]
 *
 * ## Chain-native button wiring
 *
 * The confirm and cancel buttons dispatch `confirmDialog` / `cancelDialog`
 * through the responder chain rather than calling local handlers directly.
 * The popover registers itself as a responder via `useOptionalResponder`
 * with matching handlers that resolve the pending promise, ending in a
 * close.
 *
 * Buttons dispatch via `sendToTarget(responderId, ...)` — explicitly
 * addressing the popover's own responder rather than relying on
 * pointerdown-driven first-responder promotion. The buttons (TugPushButton)
 * carry `data-tug-focus="refuse"`, which the responder-chain provider's
 * pointerdown handler treats as a signal to SKIP first-responder promotion.
 * Without explicit targeting, the dispatch would land on whatever ambient
 * responder happens to be first when the click fires (commonly a TugSheet
 * ancestor that also registers a `cancelDialog` handler), and clicking our
 * Cancel would dismiss the host modal instead of just the popover.
 * Targeting ourselves keeps the dispatch a true self-loop, independent of
 * promotion state. [L11]
 *
 * Rendered outside a `ResponderChainProvider` (standalone previews,
 * tests), `useOptionalResponder` no-ops and the buttons fall back to
 * invoking the handler functions directly so the component still works
 * as a plain confirmation popover.
 *
 * ## External dismissal via observeDispatch
 *
 * TugConfirmPopover subscribes to `manager.observeDispatch` on mount
 * and keeps the subscription active for the lifetime of the
 * component. Any chain action whose sender is NOT this popover's
 * own `senderId` resolves the pending confirmation negatively (via
 * `handleResolution(false)`) and triggers the close path. Self-
 * dispatches from our own confirm/cancel buttons carry our `senderId`
 * and are filtered out by the sender check. The same gating means the
 * subscription is a no-op when no `confirm()` Promise is pending, so
 * there is no need for a separate open-state gate on the effect. A
 * question asked from inside an action's handler is not dismissed by
 * that same dispatch: the observer runs after the handler, so a new
 * question hears outside traffic only from the end of the task that
 * asked it.
 *
 * **Double subscription with the underlying `TugPopover` is
 * intentional.** `TugPopoverContentShell` also subscribes to
 * `observeDispatch` while the popover is open, and its handler also
 * closes the popover on external chain activity. We need BOTH
 * subscriptions: the shell closes the popover, but it has no way to
 * resolve `TugConfirmPopover`'s pending promise or clear an anchored
 * question. Without the confirm-popover subscription here, an external
 * dispatch would silently close the popover while leaving the
 * `confirm()` promise hanging. Do not "optimize" by deleting either
 * subscription.
 *
 * Laws: [L06] appearance via CSS/DOM, never React state,
 *       [L11] controls emit actions; responders handle actions,
 *       [L16] pairings declared,
 *       [L19] component authoring guide,
 *       [L20] token sovereignty — popover chrome owned by tug-popover.css
 *
 * @see ./internal/floating-surface-notes.ts for the cross-surface
 *      invariants table covering popover / confirm-popover / alert /
 *      sheet and the chain-reactive vs. modal semantic models.
 */

import "./tug-confirm-popover.css";

import React from "react";
import {
  TugPopover,
  TugPopoverTrigger,
  TugPopoverContent,
  TugPopoverAnchor,
  type TugPopoverHandle,
  type TugPopoverMeasurable,
} from "./tug-popover";
import { TugLabel } from "./tug-label";
import { isCancelChordEvent } from "./keymap-registry";
import { TugPushButton } from "./tug-push-button";
import type { TugButtonRole } from "./internal/tug-button";
import { suppressButtonFocusShift } from "./internal/safari-focus-shift";
import { useResponderChain } from "./responder-chain-provider";
import { useFocusManager } from "./use-focusable";
import { useOptionalResponder } from "./use-responder";
import { useSpatialOrder } from "./use-spatial-order";
import type { SpatialOrder } from "./spatial-order";
import { TUG_ACTIONS } from "./action-vocabulary";
import { cn } from "@/lib/utils";

/* ---------------------------------------------------------------------------
 * TugConfirmPopoverHandle
 * ---------------------------------------------------------------------------*/

/** One question: what it says, and where it points. */
export interface TugConfirmRequest {
  /** The question; the `message` prop when absent. */
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  confirm?: { role?: Extract<TugButtonRole, "danger" | "action" | "accent"> };
  /** Anchor here and size to the question; omitted: the `children` trigger. */
  anchor?: HTMLElement | TugPopoverMeasurable;
  /** This question's collision boundary; the prop's when absent. */
  collisionBoundary?: Element | null | Array<Element | null>;
}

/** Imperative handle for TugConfirmPopover. */
export interface TugConfirmPopoverHandle {
  /**
   * Opens the popover and returns a promise: true if confirmed, false if
   * cancelled or dismissed. A question still open is answered false first.
   */
  confirm(request?: TugConfirmRequest): Promise<boolean>;
  /** Resolve a pending question as cancelled (the presenter's abort). */
  dismiss(): void;
}

/* ---------------------------------------------------------------------------
 * TugConfirmPopoverProps
 * ---------------------------------------------------------------------------*/

/** TugConfirmPopover props. */
export interface TugConfirmPopoverProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "children" | "onCancel"> {
  /** Confirmation message displayed in the popover body. */
  message: string;
  /**
   * Confirm button label.
   * @default "Confirm"
   */
  confirmLabel?: string;
  /**
   * The confirm button: its semantic role.
   * @default `{ role: "danger" }`
   */
  confirm?: { role?: Extract<TugButtonRole, "danger" | "action" | "accent"> };
  /**
   * Cancel button label.
   * @default "Cancel"
   */
  cancelLabel?: string;
  /**
   * Which side of the trigger / anchor to place the popover.
   * @default "bottom"
   */
  side?: "top" | "bottom" | "left" | "right";
  /**
   * Alignment along the side axis (forwarded to `TugPopoverContent`).
   * Use `"end"` when the anchor sits at the trailing edge of its
   * container — e.g. a card's close X — so the popover hangs back toward
   * the container's interior instead of centering under the anchor and
   * spilling past the edge.
   * @default "center"
   */
  align?: "start" | "center" | "end";
  /**
   * Distance from trigger / anchor in px.
   * @default 6
   */
  sideOffset?: number;
  /**
   * Collision-shift behavior (forwarded to `TugPopoverContent`). Set to
   * `"always"` for confirmations whose anchor can be pushed off the canvas
   * edge — e.g. a card's close-confirm popover anchored to an X button on a
   * card whose right side is off-deck — so the popover slides fully into
   * view instead of trailing the off-screen anchor.
   * @default "partial"
   */
  sticky?: "partial" | "always";
  /**
   * Distance in px the popover keeps from the viewport edge when shifting
   * into view (forwarded to `TugPopoverContent`). Pair with
   * `sticky="always"` so a slid-into-view popover keeps a margin.
   * @default 0
   */
  collisionPadding?: number;
  /**
   * Element(s) the popover must stay inside when shifting/flipping
   * (forwarded to `TugPopoverContent` as `collisionBoundary`). Defaults
   * to the viewport. Pass the confirmed object's own element — e.g. the
   * card behind a close-confirm — so the popover can never overlap a
   * sibling and leave the target ambiguous.
   */
  collisionBoundary?: Element | null | Array<Element | null>;
  /**
   * Show the arrow pointer aimed back at the anchor (forwarded to
   * `TugPopoverContent`). Use it so the popover visibly names which
   * control opened it.
   * @default false
   */
  showArrow?: boolean;
  /**
   * Stable opaque sender id for chain dispatches. Auto-derived via
   * `useId()` if omitted. Parent responders disambiguate multi-popover
   * pages by matching this id when observing dispatches. The sender
   * also gates this component's own `observeDispatch` listener — chain
   * traffic carrying this `senderId` is treated as a self-dispatch and
   * skipped. [L11]
   */
  senderId?: string;
  /**
   * The trigger the popover anchors to when a question carries no anchor.
   * Wrapped with `asChild` by `TugPopoverTrigger`. Omit it for a popover
   * that is only ever asked by anchor.
   */
  children?: React.ReactElement;
}

/* ---------------------------------------------------------------------------
 * TugConfirmPopover
 * ---------------------------------------------------------------------------*/

/**
 * TugConfirmPopover — confirmation popover composing TugPopover. Ask with
 * `ref.current.confirm(request?)`; see the module docblock for the two
 * placements.
 */
export const TugConfirmPopover = React.forwardRef<
  TugConfirmPopoverHandle,
  TugConfirmPopoverProps
>(function TugConfirmPopover(
  {
    message,
    confirmLabel = "Confirm",
    confirm,
    cancelLabel = "Cancel",
    side = "bottom",
    align = "center",
    sideOffset = 6,
    sticky = "partial",
    collisionPadding = 0,
    collisionBoundary,
    showArrow = false,
    senderId: senderIdProp,
    children,
    className,
    ...rest
  },
  ref,
) {
  // Handle on the inner TugPopover. A trigger-placed question opens and
  // closes through it; an anchored one through `question` below.
  const popoverRef = React.useRef<TugPopoverHandle>(null);

  // Resolver for the pending `confirm()` Promise. Null when no question is
  // in flight.
  const resolverRef = React.useRef<((value: boolean) => void) | null>(null);

  // Whether the question in flight hears outside chain traffic yet. A
  // question is often asked from inside an action's handler (⌃⌘M's
  // Auto-Message asks its Replace confirm there), and the chain tells its
  // observers after the handler has run, so the dispatch that asked would
  // otherwise read as outside traffic and answer the question no before it
  // was drawn. The question starts deaf and hears from the end of the task
  // that asked it.
  const hearsDispatchRef = React.useRef(false);

  // The question in flight. Its anchor is structure — whether the anchored
  // popover exists — so it lives in state; its other fields override the
  // props while it is asked. Kept after a trigger-placed question resolves
  // so the closing frame keeps its words. [L11]
  const [question, setQuestion] = React.useState<TugConfirmRequest | null>(null);
  const anchored = question?.anchor != null;
  const anchoredRef = React.useRef(false);

  // Chain manager — null when rendered outside a ResponderChainProvider
  // (standalone previews, unit tests). The responder registration is
  // skipped and the buttons fall back to calling the handler functions
  // directly when no manager is in scope.
  const manager = useResponderChain();
  const focusManager = useFocusManager();

  // The two action buttons are authored into the popover's own trapped focus
  // mode (the `useFocusTrap` mode `TugPopover` pushes while open): a stable
  // per-instance group whose members the engine cycles under Tab — so Tab is
  // trapped inside the popover (you cannot escape to the host surface) and the
  // engine moves the key view (`data-key-view-kbd`) between Cancel/Confirm, which
  // drives each outlined button's promotion to its filled role style + ring
  // — the fill follows the ring. The default button is seeded with
  // the key view on open via a keyboard `place()`.
  const buttonFocusGroup = React.useId();
  const CANCEL_ORDER = 0;
  const CONFIRM_ORDER = 1;

  // Arrow navigation over the button row: Cancel ↔ Confirm as both
  // a horizontal AND a vertical closed ring, so *any* arrow toggles between the two
  // buttons (moving the ring + DOM focus, driving fill-follows-ring) — the same Tab
  // walk the trap already cycles, now reachable by every arrow. A 2-choice
  // confirmation has no second axis to lose, so collapsing both axes onto the pair
  // is the forgiving behavior and leaves no undeclared direction (no dead-arrow
  // fallback / warning). Declared against the popover's trapped focus mode by the
  // context-form registrar below, which renders inside `TugPopover`'s
  // `FocusModeScope` (the component body here is above it).
  const buttonSpatialOrder = React.useMemo<SpatialOrder>(() => {
    const nodes = [
      `${buttonFocusGroup}:${CANCEL_ORDER}`,
      `${buttonFocusGroup}:${CONFIRM_ORDER}`,
    ];
    return {
      rings: [
        { axis: "horizontal", nodes, closed: true },
        { axis: "vertical", nodes, closed: true },
      ],
    };
  }, [buttonFocusGroup]);

  const fallbackResponderId = React.useId();
  const fallbackSenderId = React.useId();
  const responderId = fallbackResponderId;
  const senderId = senderIdProp ?? fallbackSenderId;

  // The one resolution path: an anchored question clears its anchor
  // synchronously (the popover unmounts on the next render), a
  // trigger-placed one closes through the handle; then the promise resolves.
  const handleResolution = React.useCallback((value: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    if (anchoredRef.current) {
      anchoredRef.current = false;
      setQuestion(null);
    } else {
      // Also the spurious-dispatch path (no question in flight): close
      // redundantly so a stale state can't keep the popover visible.
      popoverRef.current?.close();
    }
    resolve?.(value);
  }, []);

  const handleConfirmAction = React.useCallback(() => {
    handleResolution(true);
  }, [handleResolution]);

  const handleCancelAction = React.useCallback(() => {
    handleResolution(false);
  }, [handleResolution]);

  // Register the popover as a chain responder so buttons inside the
  // portaled content can dispatch confirmDialog / cancelDialog and have
  // the walk land back here. Tolerant of no-provider contexts.
  const { responderRef } = useOptionalResponder({
    id: responderId,
    actions: {
      [TUG_ACTIONS.CONFIRM_DIALOG]: handleConfirmAction,
      [TUG_ACTIONS.CANCEL_DIALOG]: handleCancelAction,
    },
  });

  // External dismissal: any chain activity other than our own
  // confirm/cancel button dispatches (identified by sender id) cancels the
  // open question. Gated on a pending promise. Self-dispatches carry the
  // popover's own `senderId` and are filtered out so a confirm is never
  // followed by a cancel.
  React.useLayoutEffect(() => {
    if (!manager) return;
    return manager.observeDispatch((event) => {
      if (event.sender === senderId) return;
      if (resolverRef.current === null) return;
      if (!hearsDispatchRef.current) return;
      handleResolution(false);
    });
  }, [manager, handleResolution, senderId]);

  // An unmounted popover answers its open question no, so nothing awaits forever.
  React.useEffect(
    () => () => {
      const resolve = resolverRef.current;
      resolverRef.current = null;
      resolve?.(false);
    },
    [],
  );

  React.useImperativeHandle(ref, () => ({
    confirm(request?: TugConfirmRequest): Promise<boolean> {
      if (resolverRef.current !== null) handleResolution(false);
      return new Promise<boolean>((resolve) => {
        resolverRef.current = resolve;
        hearsDispatchRef.current = false;
        queueMicrotask(() => {
          if (resolverRef.current === resolve) hearsDispatchRef.current = true;
        });
        const next = request ?? {};
        setQuestion(next);
        if (next.anchor != null) {
          anchoredRef.current = true;
        } else {
          anchoredRef.current = false;
          popoverRef.current?.open();
        }
      });
    },
    dismiss(): void {
      if (resolverRef.current !== null) handleResolution(false);
    },
  }), [handleResolution]);

  // Button click handlers. In the normal chain-native path they
  // dispatch through the manager; with no provider in scope they call
  // the primary handler directly.
  //
  // We target the popover's OWN responder id explicitly via
  // `sendToTarget` rather than `sendToFirstResponder`. The buttons
  // (TugPushButton) carry `data-tug-focus="refuse"`, which blocks the
  // pointerdown promotion the responder-chain provider would otherwise
  // run on click — so the popover's responder is never promoted to
  // first responder and `sendToFirstResponder` would land on whatever
  // ambient responder happens to be first (e.g., a TugSheet ancestor
  // that also handles `cancelDialog`, in which case clicking our
  // Cancel would dismiss the sheet, not just the popover). Targeting
  // ourselves keeps the dispatch a true self-loop independent of
  // promotion state.
  function onConfirmClick() {
    if (!manager) {
      handleConfirmAction();
      return;
    }
    manager.sendToTarget(responderId, {
      action: TUG_ACTIONS.CONFIRM_DIALOG,
      sender: senderId,
      phase: "discrete",
    });
  }

  function onCancelClick() {
    if (!manager) {
      handleCancelAction();
      return;
    }
    manager.sendToTarget(responderId, {
      action: TUG_ACTIONS.CANCEL_DIALOG,
      sender: senderId,
      phase: "discrete",
    });
  }

  // Cmd-. cancels, mirroring Escape. Escape is owned by Radix's DismissableLayer
  // (the popover's light-dismiss); Cmd-. is not a Radix key, and the global
  // Cmd-. → cancelDialog binding routes by first responder — unreliable for a
  // portaled popover whose buttons carry `data-tug-focus="refuse"` and never
  // promote. Route it to our OWN cancelDialog by identity (`sendToTarget`),
  // exactly as the Cancel button does, so the two cancel keys behave identically.
  // Runs in bubble phase after the capture-phase keybinding listener; if that
  // listener had handled Cmd-. it would have stopped propagation, so this fires
  // only when the chain dispatch did not land.
  function handleKeyDown(e: React.KeyboardEvent) {
    if (isCancelChordEvent(e)) {
      e.preventDefault();
      if (!manager) {
        handleCancelAction();
        return;
      }
      manager.sendToTarget(responderId, {
        action: TUG_ACTIONS.CANCEL_DIALOG,
        sender: senderId,
        phase: "discrete",
      });
    }
  }

  // ---- Anchor wiring (an anchored question) ----
  //
  // Radix Popover.Anchor accepts a `virtualRef` (a ref-shaped object
  // whose `current` is anything with `getBoundingClientRect`). The
  // `current` is read on every Popper update.
  const virtualAnchorRef = React.useRef<TugPopoverMeasurable | null>(null);
  virtualAnchorRef.current = question?.anchor ?? null;

  const shownMessage = question?.message ?? message;
  const shownConfirmLabel = question?.confirmLabel ?? confirmLabel;
  const shownCancelLabel = question?.cancelLabel ?? cancelLabel;
  const shownBoundary = question?.collisionBoundary ?? collisionBoundary;
  const confirmButtonRole = question?.confirm?.role ?? confirm?.role ?? "danger";
  // Explicit default-focus target on open. Driven by the confirm role
  // intent, not DOM order:
  //   - `danger`: Enter should NOT fire a destructive action, so the
  //     default lands on Cancel (Return-safe).
  //   - `action` / `accent`: Enter accepts, so the default lands on
  //     Confirm.
  // The default is seeded as the engine KEY VIEW (a keyboard `place()`,
  // by the button's stable `group:order` focus key), not a bare
  // `.focus()` — so the engine is the single owner, the ring rests on
  // the seed at open, and the default button promotes to its filled
  // role style + ring (the live control). `preventDefault()`
  // stops Radix's own first-focusable walk; the engine drives focus.
  const cancelButtonRef = React.useRef<HTMLButtonElement>(null);
  const confirmButtonRef = React.useRef<HTMLButtonElement>(null);
  const handleOpenAutoFocus = React.useCallback(
    (event: Event) => {
      event.preventDefault();
      const defaultOrder = confirmButtonRole === "danger" ? CANCEL_ORDER : CONFIRM_ORDER;
      focusManager?.place(null, { kind: "focus-key", focusKey: `${buttonFocusGroup}:${defaultOrder}` }, { modality: "keyboard" });
    },
    [confirmButtonRole, focusManager, buttonFocusGroup],
  );

  return (
    <TugPopover
      ref={popoverRef}
      // An anchored question drives open by its anchor; a trigger-placed one
      // opens through the handle. No `onOpenChange`: the chain-action
      // handlers and observeDispatch own the close path; Radix's open-state
      // changes flow through the chain re-emit (DISMISS_POPOVER) and back
      // into our observer.
      open={children === undefined ? anchored : undefined}
    >
      {children !== undefined && (
        <TugPopoverTrigger asChild>{children}</TugPopoverTrigger>
      )}
      {anchored && <TugPopoverAnchor virtualRef={virtualAnchorRef} />}
      <TugPopoverContent
        side={side}
        align={align}
        sideOffset={sideOffset}
        sticky={sticky}
        collisionPadding={collisionPadding}
        collisionBoundary={shownBoundary}
        showArrow={showArrow}
        onOpenAutoFocus={handleOpenAutoFocus}
      >
        <div
          data-slot="tug-confirm-popover"
          className={cn("tug-confirm-popover", className)}
          ref={responderRef as (el: HTMLDivElement | null) => void}
          {...rest}
          // Refuse first-responder promotion on the surface itself, not just its
          // buttons. A pointerdown in the popover's empty space (or on the message
          // label) would otherwise run a pointer-driven promotion of this responder,
          // coarsening the key view off the default button and clearing its
          // `data-key-view-kbd` ring — visually "deactivating" the default control.
          // Refusing here keeps the key view on the default button no matter
          // where inside the popover the user clicks.
          data-tug-focus="refuse"
          onMouseDown={suppressButtonFocusShift}
          onKeyDown={handleKeyDown}
          data-side={side}
          // Which placement positioned this box. A trigger-placed popover
          // drops from a TRIGGER and conventionally spans it. An anchored
          // one points at an arbitrary element — a list row, a whole card —
          // where "as wide as what you clicked" is not a size at all, so the
          // box sizes to the question instead.
          data-anchored={anchored ? "external" : "trigger"}
        >
          {/* Registers the button-row arrow order against the popover's trap mode.
              Rendered here (inside TugPopover's FocusModeScope) so the context-form
              `useSpatialOrder` reads the trap scope, not the component's outer one. */}
          <ConfirmPopoverSpatialOrder order={buttonSpatialOrder} />
          <div className="tug-confirm-popover-actions">
            <TugPushButton
              ref={cancelButtonRef}
              emphasis="outlined"
              role="action"
              size="sm"
              onClick={onCancelClick}
              focusGroup={buttonFocusGroup}
              focusOrder={CANCEL_ORDER}
              data-slot="tug-confirm-cancel"
            >
              {shownCancelLabel}
            </TugPushButton>
            <TugPushButton
              ref={confirmButtonRef}
              emphasis="outlined"
              role={confirmButtonRole}
              size="sm"
              onClick={onConfirmClick}
              focusGroup={buttonFocusGroup}
              focusOrder={CONFIRM_ORDER}
              data-slot="tug-confirm-confirm"
            >
              {shownConfirmLabel}
            </TugPushButton>
          </div>
          {/* Named parts, so a test can aim a real pointer at the act it means
              rather than walking the button list by label text. */}
          <TugLabel size="md" align="center" data-slot="tug-confirm-message">
            {shownMessage}
          </TugLabel>
        </div>
      </TugPopoverContent>
    </TugPopover>
  );
});

/* ---------------------------------------------------------------------------
 * ConfirmPopoverSpatialOrder
 * ---------------------------------------------------------------------------*/

/**
 * Null-rendering registrar for the button-row arrow order. It must mount INSIDE
 * `TugPopover`'s `FocusModeScope` — which wraps `TugPopoverContent`'s children —
 * so the context-form `useSpatialOrder(order)` resolves the enclosing
 * `FocusModeContext` to the popover's trapped focus mode. Calling
 * `useSpatialOrder` in the `TugConfirmPopover` body would instead bind the order
 * to whatever mode is current ABOVE the popover (commonly the base mode), since
 * that body renders the `FocusModeScope`, not within it. [L03]
 */
function ConfirmPopoverSpatialOrder({ order }: { order: SpatialOrder }): null {
  useSpatialOrder(order);
  return null;
}
