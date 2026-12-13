/**
 * TugSheet's root and trigger: the root holds the sheet's open state and
 * hands it down through the sheet context, and the trigger opens it from a
 * click. The imperative handle is the root's `forwardRef` face.
 *
 * Laws: [L19] component authoring guide.
 */

import React, {
  useCallback,
  useId,
  useImperativeHandle,
  useState,
} from "react";
import {
  useComponentStatePreservation,
  useSavedComponentState,
} from "../use-component-state-preservation";
import { TugSheetContext, useTugSheetContext } from "./sheet-context";

/* ---------------------------------------------------------------------------
 * TugSheetHandle
 * ---------------------------------------------------------------------------*/

/** Imperative handle for TugSheet. */
export interface TugSheetHandle {
  /** Opens the sheet. */
  open(): void;
  /** Closes the sheet. */
  close(): void;
}

/* ---------------------------------------------------------------------------
 * TugSheet (Root)
 * ---------------------------------------------------------------------------*/

/**
 * TugSheet root props. The root renders no element of its own — it holds the
 * open state in context for the trigger and the content, and the content's
 * panel is the element that takes native props.
 *
 * @no-element
 */
export interface TugSheetProps {
  /**
   * Seed the initial open state. Primarily an internal affordance for
   * the `useTugSheet()` hook, which mounts a sheet in an already-open
   * state instead of synthesizing an immediate trigger click. Defaults
   * to false; most consumers never set this and open the sheet via
   * `TugSheetTrigger` or the imperative ref handle.
   */
  defaultOpen?: boolean;
  /**
   * Override the auto-generated responder id. Primarily an internal
   * affordance for `useTugSheet()`, which needs to know the responder
   * id up-front so its close callback can dispatch `cancelDialog` via
   * `sendToTarget` without a context round-trip.
   *
   * Regular consumers never set this; TugSheet auto-generates a stable
   * id via `useId()`.
   */
  responderId?: string;
  /** Trigger + Content children. */
  children: React.ReactNode;
  /**
   * Opt the sheet into the Component State Preservation Protocol
   * ([D13], [A9]). When provided (and rendered inside a card), the
   * open state is captured into
   * `bag.components[componentStatePreservationKey]` at every save
   * trigger and reapplied on the next mount — so a sheet the user
   * opened (and was interacting with) re-opens after reload or
   * cmd-tab. Per-surface payloads (form values inside the sheet,
   * scroll position, etc.) are owned by the consumer's own
   * components, which ride their own `bag.components` keys.
   *
   * `tug-sheet` is uncontrolled-only — open state lives in this
   * component's `useState`, so `restoreState` writes through
   * `setOpen` directly. Marked state-preserving per [A9] / [AT0026].
   */
  componentStatePreservationKey?: string;
  /**
   * Observer for open-state commits — NOT a controlled-mode prop (the sheet
   * still owns its own state). Lets a consumer that mirrors the sheet's
   * visibility in an external store (e.g. the Session card's
   * `shadeViewController`) hear a self-initiated close (Escape / Cmd-. /
   * `cancelDialog`) and re-sync.
   */
  onOpenChange?: (open: boolean) => void;
}

/** Serialized shape of `TugSheet`'s preserved state. */
interface TugSheetState {
  open: boolean;
}

/**
 * TugSheet root — manages open/close state and provides context.
 *
 * Compose with TugSheetTrigger and TugSheetContent:
 * ```tsx
 * <TugSheet>
 *   <TugSheetTrigger asChild><TugPushButton>Open</TugPushButton></TugSheetTrigger>
 *   <TugSheetContent title="Settings">…</TugSheetContent>
 * </TugSheet>
 * ```
 */
export const TugSheet = React.forwardRef<TugSheetHandle, TugSheetProps>(
  function TugSheet({ defaultOpen = false, responderId: responderIdProp, children, componentStatePreservationKey, onOpenChange }, ref) {
    const savedSheetState = useSavedComponentState<TugSheetState>(
      componentStatePreservationKey,
    );
    const [open, setOpen] = useState<boolean>(() =>
      typeof savedSheetState?.open === "boolean"
        ? savedSheetState.open
        : defaultOpen,
    );
    const contentId = useId();
    const fallbackResponderId = useId();
    const responderId = responderIdProp ?? fallbackResponderId;

    const handleOpenChange = useCallback(
      (next: boolean) => {
        setOpen(next);
        onOpenChange?.(next);
      },
      [onOpenChange],
    );

    // Opt-in Component State Preservation Protocol. Hook no-ops when
    // `componentStatePreservationKey` is undefined or rendered outside
    // a card. The mount-in-saved-state half lives above in `useState`'s
    // initializer. [AT0026] state-preserving classification.
    useComponentStatePreservation<TugSheetState>({
      componentStatePreservationKey,
      captureState: () => ({ open }),
    });

    useImperativeHandle(ref, () => ({
      open() {
        handleOpenChange(true);
      },
      close() {
        handleOpenChange(false);
      },
    }));

    return (
      <TugSheetContext value={{ open, onOpenChange: handleOpenChange, contentId, responderId }}>
        {children}
      </TugSheetContext>
    );
  },
);

/* ---------------------------------------------------------------------------
 * TugSheetTrigger
 * ---------------------------------------------------------------------------*/

/** TugSheetTrigger props. */
export interface TugSheetTriggerProps {
  /**
   * Render as child element, merging ARIA + click handler onto it.
   * @default true
   */
  asChild?: boolean;
  children: React.ReactNode;
}

/**
 * TugSheetTrigger — wraps a single child, merging ARIA attributes and open handler.
 *
 * Defaults to asChild so the caller's element is used directly.
 */
export function TugSheetTrigger({ asChild = true, children }: TugSheetTriggerProps) {
  const { open, onOpenChange, contentId } = useTugSheetContext();

  if (!asChild) {
    return (
      <button
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? contentId : undefined}
        onClick={() => onOpenChange(true)}
      >
        {children}
      </button>
    );
  }

  // asChild: merge props onto the single child element.
  const child = React.Children.only(children) as React.ReactElement<
    React.HTMLAttributes<HTMLElement> & {
      "aria-haspopup"?: string;
      "aria-expanded"?: boolean;
      "aria-controls"?: string;
    }
  >;

  return React.cloneElement(child, {
    "aria-haspopup": "dialog",
    "aria-expanded": open,
    "aria-controls": open ? contentId : undefined,
    onClick: (e: React.MouseEvent) => {
      // Call original onClick if present.
      const original = child.props.onClick as ((e: React.MouseEvent) => void) | undefined;
      original?.(e);
      onOpenChange(true);
    },
  });
}
