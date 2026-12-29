/**
 * TugModalPanel — the app-modal shell: a Radix dialog portalled into the
 * canvas overlay, its scrim and content, the in-jail key sink, the exit, the
 * cancel policy, the alert header (icon, title, message) and an optional
 * footer row.
 *
 * Every app-modal surface draws on it — `TugAlert`, the startup gates, the
 * naming and input dialogs, the setup wizards — and each passes the policy it
 * has always had rather than a common one: how Escape and ⌘. answer
 * (`cancel`), where focus lands at open (`initialFocus`), whether a press
 * outside dismisses (`outsidePressDismisses`), how it leaves (`exit`) and its
 * ARIA role (`role`). The panel names those differences; it does not unify
 * them.
 *
 * ## Placement
 *
 * An app-modal portals into the canvas overlay root (`useCanvasOverlay`), the
 * App-modal row of `tuglaws/pane-model.md`'s surface table. Publishing the
 * open state to the app-modal store ([D201]) stays with each surface: that
 * store is app domain, and a library primitive imports none.
 *
 * ## Built on Dialog, not AlertDialog
 *
 * `AlertDialog.Content` force-focuses its Cancel button on open from an
 * internal handler that runs regardless of the user handler's
 * `preventDefault` — a raw focus write the focus engine cannot prevent, only
 * correct. `Dialog.Content`'s open-autofocus is preventable, so the engine
 * owns the landing (`initialFocus`). The alertdialog semantics are kept
 * explicit: `role="alertdialog"` by default, and outside presses never
 * dismiss unless `outsidePressDismisses` says so.
 *
 * ## The cancel policies
 *
 * - `none` — nothing dismisses it; Escape is swallowed (the gates).
 * - `trap` — the engine's focus trap owns Escape through its ladder; ⌘.
 *   answers in `onKeyDown` and `cancelDialog` on the content's responder; a
 *   Radix close is converted to `onCancel` (the alert, the naming and input
 *   dialogs).
 * - `responder` — Escape is prevented and calls `onCancel`, and the interior
 *   claims the first responder for `cancelDialog` while mounted (the wizards;
 *   see `DialogCancelResponder` below).
 *
 * Laws: [L06] appearance via CSS and DOM (the rest-line geometry and width
 *       are DOM attributes keyed in CSS),
 *       [L11] controls emit actions; the content is the responder for
 *       `cancelDialog` and any `chainActions`,
 *       [L13] declarative motion in CSS (the zoom's hold and run are
 *       `data-zoom` marks the ref callback writes, keyed in CSS),
 *       [L14] Radix Presence and `useOverlayExit` own the exit,
 *       [L19] component authoring guide,
 *       [L20] token sovereignty (composes the alert's own classes)
 *
 * @see ./internal/floating-surface-notes.ts
 */

import "./tug-alert.css";
import "./tug-modal-panel.css";

import React from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { sizedIcon } from "./internal/sized-icon";
import { isCancelChordEvent } from "./keymap-registry";
import { useOptionalResponder } from "./use-responder";
import { useResponderChain } from "./responder-chain-provider";
import type { ActionHandler, TugAction } from "./responder-chain";
import { TUG_ACTIONS } from "./action-vocabulary";
import { useCanvasOverlay } from "@/lib/use-canvas-overlay";
import { useFocusTrap } from "./use-focus-trap";
import { useOverlayExit } from "./overlay-motion";
import { useFocusManager } from "./use-focusable";
import { cn } from "@/lib/utils";
import { TugModalStackingContext } from "./tug-sheet-stacking-context";
import type { TugSheetHeaderSize } from "./tug-sheet-header";

/* ---------------------------------------------------------------------------
 * Types
 * ---------------------------------------------------------------------------*/

/** How the panel is dismissed by the keyboard. */
export type TugModalPanelCancel =
  /** Nothing dismisses it: Escape is swallowed, ⌘. does nothing (the gates). */
  | { via: "none" }
  /**
   * The engine's Escape ladder: the panel pushes a focus trap while it is on
   * screen, renders its interior in the trap's focus mode, answers ⌘. in
   * `onKeyDown` and `cancelDialog` on its content responder, and converts a
   * Radix close to `onCancel`.
   */
  | {
      via: "trap";
      onCancel: () => void;
      /** `false` for a typing-first trap (the field's own keys run first). */
      kbf?: false;
      /** Restore the keyboard-focus bit at unmount, as the input dialog does. */
      keepKbfManual?: boolean;
    }
  /**
   * The wizards' path: Escape is prevented and calls `onCancel`, and the
   * interior answers `cancelDialog` as the first responder while mounted.
   */
  | { via: "responder"; onCancel: () => void };

/** A box in viewport layout px. */
export interface TugModalPanelZoomBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

/** A zoom into the panel from somewhere on screen; the run is the caller's. */
export interface TugModalPanelZoom {
  /** Where the run starts; read once per open, at the content's first attach. Null: no run. */
  from: () => TugModalPanelZoomBox | null;
  /** Whether a run can plant at all (reduced motion, zero timing). False: mark nothing. */
  canPlant: () => boolean;
  /** Plants the run from `from` to the panel's measured box; returns whether it planted. */
  run: (from: TugModalPanelZoomBox, to: TugModalPanelZoomBox) => boolean;
  /** `now`: in the attaching commit. `after-first-frame`: two frames later. */
  plant: "now" | "after-first-frame";
  /** Also mark the scrim. */
  scrim: boolean;
  /**
   * Under `after-first-frame`, read again when the frames have passed: false
   * unmarks and stops. @default always true
   */
  current?: () => boolean;
}

/** Imperative handle for TugModalPanel. */
export interface TugModalPanelHandle {
  /** Shorten the next exit's fade to `ms` (a zoom carries the panel away). No-op under `exit: "none"`. */
  shortenNextExit(ms: number): void;
}

/** TugModalPanel props. */
export interface TugModalPanelProps
  extends Omit<React.ComponentPropsWithoutRef<"div">, "title" | "role"> {
  /** The question is open. Under `exit: "fade"` Radix stays open through the exit. */
  open: boolean;
  /** @default "fade" — the overlays' shared exit over the content and the scrim. */
  exit?: "fade" | "none";
  /** @default "alert" — `tug-alert-overlay`/`tug-alert-content`; `plain` applies neither. */
  variant?: "alert" | "plain";
  /** @default "alertdialog" */
  role?: "alertdialog" | "dialog";
  /** Class for the scrim, beside the variant's. */
  overlayClassName?: string;
  /** `data-slot` for the scrim. */
  overlaySlot?: string;
  /** The scrim element, merged with the exit's own ref. */
  overlayRef?: React.Ref<HTMLDivElement>;
  /** The content element, for callers that measure or position it. */
  contentRef?: React.Ref<HTMLDivElement>;
  /** Header icon, sized to the icon box; `null` or absent for none. */
  icon?: React.ReactNode | null;
  /** Tone of the header icon. */
  iconTone?: "agent" | "accent" | "action" | "caution" | "danger";
  /** Header title. Omit for no header (then render `TugModalPanelTitle` yourself). */
  title?: React.ReactNode;
  /** Header message, under the title. */
  message?: React.ReactNode;
  /** @default "p" — `div` for a multi-paragraph message. */
  messageAs?: "p" | "div";
  /** `alert`: the alert icon scale on a title-only header. */
  headerScale?: "alert";
  /**
   * The size of the title and the message, as `TugSheetHeader`'s `size`: `lg`
   * for a panel whose sections draw large headers of their own.
   * @selector .tug-alert-body[data-size="lg"]
   * @default "md"
   */
  headerSize?: TugSheetHeaderSize;
  /** The bottom row, rendered in `TugModalPanelFooter`. */
  footer?: React.ReactNode;
  /**
   * @default "standard" (460px max) — `wide` is 560px and `xwide` 600px;
   * `fill` takes the window less a margin, for a panel whose host writes its
   * measured width on it (the app-wide preview).
   */
  width?: "standard" | "wide" | "xwide" | "fill";
  /** How the keyboard dismisses the panel. */
  cancel: TugModalPanelCancel;
  /** Focus key the engine places at open (keyboard modality); null: prevent and place nothing. */
  initialFocus: string | null;
  /** @default false — a pointer press outside dismisses through `cancel.onCancel`. */
  outsidePressDismisses?: boolean;
  /** Extra actions on the content's responder. */
  chainActions?: Partial<Record<TugAction, () => void>>;
  /** A zoom into the panel at open. */
  zoom?: TugModalPanelZoom;
  children?: React.ReactNode;
}

/* ---------------------------------------------------------------------------
 * Helpers
 * ---------------------------------------------------------------------------*/

function assignRef<T>(ref: React.Ref<T> | undefined, value: T | null): void {
  if (typeof ref === "function") ref(value);
  else if (ref !== null && ref !== undefined) {
    (ref as React.MutableRefObject<T | null>).current = value;
  }
}

/* ---------------------------------------------------------------------------
 * TugModalPanel
 * ---------------------------------------------------------------------------*/

export const TugModalPanel = React.forwardRef<TugModalPanelHandle, TugModalPanelProps>(
  function TugModalPanel(
    {
      open,
      exit = "fade",
      variant = "alert",
      role = "alertdialog",
      overlayClassName,
      overlaySlot,
      overlayRef,
      contentRef,
      icon,
      iconTone,
      title,
      message,
      messageAs = "p",
      headerScale,
      headerSize = "md",
      footer,
      width = "standard",
      cancel,
      initialFocus,
      outsidePressDismisses = false,
      chainActions,
      zoom,
      className,
      onKeyDown: onKeyDownProp,
      children,
      ...rest
    },
    ref,
  ) {
    const overlayRoot = useCanvasOverlay();

    // The latest cancel, read through a ref so the handlers below are stable.
    const onCancelRef = React.useRef<(() => void) | undefined>(undefined);
    onCancelRef.current = cancel.via === "none" ? undefined : cancel.onCancel;
    const handleCancel = React.useCallback(() => {
      onCancelRef.current?.();
    }, []);

    const contentElRef = React.useRef<HTMLDivElement | null>(null);
    const scrimElRef = React.useRef<HTMLDivElement | null>(null);

    // Read by the content's ref callback, which runs in the commit this
    // render produces: a ref written here is current there, and an effect
    // would be late. `openGenRef` counts opens, so a zoom is planted once per
    // open and Radix's re-attach on the closing commit never plants one.
    const openRef = React.useRef(open);
    const openGenRef = React.useRef(0);
    const zoomedGenRef = React.useRef(-1);
    if (open && !openRef.current) openGenRef.current += 1;
    openRef.current = open;
    const zoomRef = React.useRef(zoom);
    zoomRef.current = zoom;
    // Under `exit: "none"` the exit is handed refs that never attach, so it
    // settles at once and Radix follows `open`.
    const detachedRef = React.useRef<HTMLDivElement | null>(null);

    // ---- The exit ----
    //
    // The answer comes first and the close after the motion: the caller drops
    // `open` at once, and Radix keeps the dialog for as long as `shown` holds,
    // which is the length of the overlays' shared exit (`overlay-motion.ts`).
    // The exit settles on its own `finished` or on a deadline, whichever is
    // first, and only then does Radix close; its closed state names no
    // animation, so the unmount is synchronous and the body lock always comes
    // off (`tug-alert.css` records why). A re-open mid-exit calls it off.
    const fades = exit === "fade";
    const { shown, shortenNextExit } = useOverlayExit({
      open,
      panelRef: fades ? contentElRef : detachedRef,
      scrimRef: fades ? scrimElRef : detachedRef,
    });
    const presented = fades ? shown : open;

    // ---- The trap ----
    //
    // Active for as long as the panel is ON SCREEN (`presented`), not for as
    // long as it is open: the key view's ring and the default button's double
    // ring are projected only while this mode is current, so a trap that
    // popped when the answer came would strip both rings from a panel still
    // fading out. Nothing is released early by popping sooner anyway — Radix's
    // focus scope holds DOM focus inside the panel until it unmounts.
    const traps = cancel.via === "trap";
    const { FocusModeScope, onCloseAutoFocus } = useFocusTrap({
      active: traps && presented,
      deferDomFocusToTeardown: true,
      onEscapeDismiss: traps ? handleCancel : undefined,
      kbf: cancel.via === "trap" ? cancel.kbf : undefined,
    });

    // ⌥⇥ inside the panel writes the KBF manual bit, and a `kbf: false` trap
    // manages that bit itself: `popFocusMode` clears it only for engaging traps
    // ("An engaging trap is left" in `tuglaws/focus-language.md`). Without this
    // the ⌥⇥ a user pressed inside a launcher would strand a ring on the deck
    // they returned to.
    //
    // Restore, not clear-if-newly-set, because the opposite direction is just as
    // real: a user inside a session card's focus cycle — which IS the manual bit
    // — who presses ⌥⇥ **off** in here would otherwise find that cycle silently
    // disengaged after close. The pointer is the one answer we do not overrule:
    // `clearKbfManualForPointer` is the user reaching for the mouse, and
    // re-asserting a captured `true` over it would repaint a ring they just
    // dismissed. Declared after the trap so this cleanup runs after its pop.
    const focusManager = useFocusManager();
    const keepsKbf = cancel.via === "trap" && cancel.keepKbfManual === true && presented;
    React.useLayoutEffect(() => {
      if (!keepsKbf || focusManager === null) return;
      const captured = focusManager.kbfManual();
      return () => {
        if (focusManager.kbfClearedByPointer()) return;
        focusManager.setKbfManual(captured);
      };
    }, [keepsKbf, focusManager]);

    // ---- The content's responder ----
    //
    // Under `trap` the content answers `cancelDialog` beside the caller's
    // `chainActions`; otherwise `chainActions` alone. With none — the gates —
    // no responder is registered at all: a root-level registration becomes the
    // first responder when the chain has none yet, and a gate mounted at the
    // deck root must not take that from the deck.
    const actions = React.useMemo(() => {
      const map: Partial<Record<TugAction, ActionHandler>> = {};
      if (traps) map[TUG_ACTIONS.CANCEL_DIALOG] = handleCancel;
      if (chainActions) {
        for (const [action, handler] of Object.entries(chainActions)) {
          if (handler !== undefined) map[action as TugAction] = handler;
        }
      }
      return map;
    }, [traps, handleCancel, chainActions]);
    const hasActions = Object.keys(actions).length > 0;
    // The registrar renders before the dialog, so the ref it hands over is in
    // place when Radix attaches the content in the same commit.
    const responderRefSink = React.useRef<((node: HTMLDivElement | null) => void) | null>(null);

    // ---- The zoom in ----
    //
    // Planted from the content's ref callback, not an effect on `open`:
    // Radix's Presence mounts the content a commit after the flag flips, and
    // the callback is the first moment there is a panel to measure, before it
    // has painted a frame. Mark first, measure second: the alert's entrance
    // opens at `scale(0.96)`, and the hold replaces it with no animation at
    // all, so the box read is the panel at its real size. Where the run comes
    // from and the run itself are the caller's.
    const plantZoom = React.useCallback((node: HTMLDivElement) => {
      const z = zoomRef.current;
      if (z === undefined || !openRef.current) return;
      const gen = openGenRef.current;
      if (zoomedGenRef.current === gen) return;
      zoomedGenRef.current = gen;
      const from = z.from();
      if (from === null) return;
      // A run that would plant nothing marks nothing, so the panel is up on
      // its first frame.
      if (!z.canPlant()) return;
      node.dataset.zoom = "hold";
      const scrim = z.scrim ? scrimElRef.current : null;
      if (scrim !== null) scrim.dataset.zoom = "hold";
      const unmark = () => {
        delete node.dataset.zoom;
        if (scrim !== null) delete scrim.dataset.zoom;
      };
      const box = node.getBoundingClientRect();
      const to = { top: box.top, left: box.left, width: box.width, height: box.height };
      const go = () => {
        node.dataset.zoom = "run";
        if (scrim !== null) scrim.dataset.zoom = "run";
        if (!z.run(from, to)) unmark();
      };
      if (z.plant === "now") {
        go();
        return;
      }
      // The run waits out the panel's first frame. That frame lays out and
      // paints the scrim and the panel, and it is long; a run planted in this
      // commit starts its clock before it and paints its first rectangles
      // only after, partway to the panel. Two frames on, the panel is drawn
      // (hidden) and the run's frames are cheap.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (node.dataset.zoom !== "hold") return;
          if (
            !node.isConnected ||
            !openRef.current ||
            openGenRef.current !== gen ||
            (z.current !== undefined && !z.current())
          ) {
            unmark();
            return;
          }
          go();
        }),
      );
    }, []);

    const setContent = React.useCallback(
      (el: HTMLDivElement | null) => {
        responderRefSink.current?.(el);
        contentElRef.current = el;
        assignRef(contentRef, el);
        if (el !== null) plantZoom(el);
      },
      [contentRef, plantZoom],
    );

    const setScrim = React.useCallback(
      (el: HTMLDivElement | null) => {
        scrimElRef.current = el;
        assignRef(overlayRef, el);
      },
      [overlayRef],
    );

    // ---- Focus at open ----
    const handleOpenAutoFocus = React.useCallback(
      (event: Event) => {
        // Stop Radix's own first-focusable walk; the engine drives focus.
        event.preventDefault();
        if (initialFocus === null) return;
        focusManager?.place(
          null,
          { kind: "focus-key", focusKey: initialFocus },
          { modality: "keyboard" },
        );
      },
      [focusManager, initialFocus],
    );

    React.useImperativeHandle(
      ref,
      () => ({
        shortenNextExit(ms: number) {
          if (fades) shortenNextExit(ms);
        },
      }),
      [fades, shortenNextExit],
    );

    // A Radix close (a built-in Close, a dismissing outside press) is a
    // cancel; the gates have none, so Radix cannot close them at all.
    const handleOpenChange =
      cancel.via === "none"
        ? undefined
        : (next: boolean) => {
            if (!next) handleCancel();
          };

    const hasMessage = Boolean(message);
    const interior = (
      <>
        {/* The panel's own key sink: Radix's trapped FocusScope refocuses
            into itself whenever focus leaves it, so the engine's park must
            land INSIDE the jail — the engine always parks at the innermost
            mounted sink (see KEY_SINK_ATTRIBUTE). Without this, every park
            while the panel is open is answered by a raw Radix refocus onto
            the first tabbable button. */}
        <div
          data-tug-key-sink=""
          tabIndex={-1}
          className="tug-key-sink"
          aria-label="Keyboard"
        />
        {title !== undefined && (
          // Classic Mac HIG layout: icon left, text right, buttons bottom-right.
          <div
            className="tug-alert-body"
            data-scale={headerScale}
            data-size={headerSize === "lg" ? headerSize : undefined}
            data-has-message={hasMessage ? "true" : undefined}
            data-icon-tone={iconTone}
          >
            {icon !== null && icon !== undefined && icon !== false && (
              <div className="tug-alert-icon" aria-hidden="true">
                {/* The icon box owns the size (see tugx-header.css); the svg
                    fills it. */}
                {sizedIcon(icon, "100%")}
              </div>
            )}
            <div className="tug-alert-text">
              <Dialog.Title className="tug-alert-title">{title}</Dialog.Title>
              {hasMessage &&
                (messageAs === "div" ? (
                  <Dialog.Description asChild>
                    <div className="tug-alert-message">{message}</div>
                  </Dialog.Description>
                ) : (
                  <Dialog.Description className="tug-alert-message">
                    {message}
                  </Dialog.Description>
                ))}
            </div>
          </div>
        )}
        {children}
        {footer !== undefined && footer !== null && (
          <TugModalPanelFooter>{footer}</TugModalPanelFooter>
        )}
      </>
    );

    return (
      <>
      {hasActions && <ModalPanelResponder actions={actions} sink={responderRefSink} />}
      <Dialog.Root open={presented} onOpenChange={handleOpenChange}>
        <Dialog.Portal container={overlayRoot}>
          <Dialog.Overlay
            ref={setScrim}
            className={cn(
              variant === "alert" && "tug-alert-overlay",
              zoom?.scrim && "tug-modal-panel-scrim",
              overlayClassName,
            )}
            data-slot={overlaySlot}
          />
          <Dialog.Content
            ref={setContent}
            className={cn(
              variant === "alert" && "tug-alert-content",
              "tug-modal-panel",
              className,
            )}
            data-slot="tug-modal-panel"
            // No Description rendered: point at nothing rather than at an id
            // nothing carries.
            {...(hasMessage ? {} : { "aria-describedby": undefined })}
            {...rest}
            data-width={width === "standard" ? undefined : width}
            role={role}
            // The engine seeds the key view; stop Radix's own walk.
            onOpenAutoFocus={handleOpenAutoFocus}
            // Radix's own Escape never closes the panel: the trap's ladder
            // owns it, the wizards answer it here, the gates swallow it.
            onEscapeKeyDown={(e) => {
              e.preventDefault();
              if (cancel.via === "responder") handleCancel();
            }}
            // The trap is the single close-focus DOM writer at teardown.
            onCloseAutoFocus={traps ? onCloseAutoFocus : undefined}
            onPointerDownOutside={(e) => {
              if (!outsidePressDismisses) e.preventDefault();
            }}
            onFocusOutside={(e) => e.preventDefault()}
            onInteractOutside={(e) => {
              if (!outsidePressDismisses) e.preventDefault();
            }}
            onKeyDown={(e) => {
              onKeyDownProp?.(e);
              // Cmd+. dismisses (macOS convention) — treat as cancel. Stays
              // chain-routed; only Escape is the trap's ladder.
              if (traps && isCancelChordEvent(e)) {
                e.preventDefault();
                handleCancel();
              }
            }}
          >
            {/* A popup opened from inside the panel rises above it. */}
            <TugModalStackingContext.Provider value={true}>
              {traps ? (
                <FocusModeScope>{interior}</FocusModeScope>
              ) : cancel.via === "responder" ? (
                <DialogCancelResponder onCancel={handleCancel}>{interior}</DialogCancelResponder>
              ) : (
                interior
              )}
            </TugModalStackingContext.Provider>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      </>
    );
  },
);

/* ---------------------------------------------------------------------------
 * Parts
 * ---------------------------------------------------------------------------*/

/**
 * Registers the content's responder, and only while it is rendered: the panel
 * renders it when it has actions to answer. It hands its ref callback to the
 * panel through `sink`, during render, so the content's ref attaches it. [L03]
 */
function ModalPanelResponder({
  actions,
  sink,
}: {
  actions: Partial<Record<TugAction, ActionHandler>>;
  sink: React.MutableRefObject<((node: HTMLDivElement | null) => void) | null>;
}): null {
  const id = React.useId();
  const { responderRef } = useOptionalResponder({ id, actions });
  sink.current = responderRef as (node: HTMLDivElement | null) => void;
  return null;
}

/**
 * DialogCancelResponder — makes an open panel the overlay page's first
 * responder for `cancelDialog`, so Escape and ⌘. close it (`cancel.via:
 * "responder"`, the wizards).
 *
 * The keyboard's Escape reaches the overlay page as the `cancelDialog`
 * command, dispatched to the first responder at capture; a command nothing
 * answers is forwarded to the shell and counted handled. So a panel that
 * leaned on Radix's own `onEscapeKeyDown` never heard Escape at all — the
 * Configure Tug and Update Tug wizards both stayed up (#173).
 *
 * Mounted INSIDE the panel's content, so it is registered only while the
 * panel is: a responder registered by a closed panel's component has no
 * element, and the chain auto-promotes the first root responder it is given,
 * which left such a hidden responder answering every Escape in the overlay.
 * While mounted it claims the first responder outright, the way an open sheet
 * does ([D126]): focus-in promotion from the panel's key sink is not
 * something the panel can count on. A first responder already inside the
 * panel keeps it. This claim is the library's one `makeFirstResponder` call
 * (`tuglaws/component-authoring.md` names it).
 *
 * It is the chain parent of what the panel holds, so an Escape that a responder
 * inside does not answer reaches it: a click on a form's control makes the form
 * the first responder.
 *
 * The wrapper is `display: contents` (`tug-alert.css`), so the panel's layout
 * is its children's.
 */
function DialogCancelResponder({
  onCancel,
  children,
}: {
  /** The panel's Escape / ⌘. — the same act as its own way out. */
  onCancel: () => void;
  children: React.ReactNode;
}): React.ReactElement {
  const id = React.useId();
  const onCancelRef = React.useRef(onCancel);
  onCancelRef.current = onCancel;
  const { ResponderScope, responderRef } = useOptionalResponder({
    id,
    actions: { [TUG_ACTIONS.CANCEL_DIALOG]: () => onCancelRef.current() },
  });
  const manager = useResponderChain();
  React.useLayoutEffect(() => {
    if (manager === null || !manager.hasResponder(id)) return;
    const current = manager.getFirstResponder();
    if (current !== null && manager.nodeIsWithin(current, id)) return;
    manager.makeFirstResponder(id);
  }, [manager, id]);
  return (
    <div ref={responderRef} className="tug-dialog-cancel-responder">
      <ResponderScope>{children}</ResponderScope>
    </div>
  );
}

/** `div.tug-alert-actions`, the panel's bottom row. */
export function TugModalPanelFooter({
  className,
  ...rest
}: React.ComponentPropsWithoutRef<"div">): React.ReactElement {
  return (
    <div
      className={cn("tug-alert-actions", className)}
      data-slot="tug-modal-panel-footer"
      {...rest}
    />
  );
}

/** Radix `Dialog.Title`, for a panel whose header is the caller's. */
export const TugModalPanelTitle = Dialog.Title;

/**
 * Radix `Dialog.Close`, for a button that also closes the panel through
 * Radix (the close arrives as `cancel.onCancel`).
 */
export const TugModalPanelClose = Dialog.Close;
