/**
 * TugSheetContent — the live modal sheet: its portal into the pane frame,
 * focus scope, responder registration, scrim and inert scope, the observers
 * and listeners that place and size the panel, and its enter and exit motion.
 *
 * Laws: [L02] external state through `useSyncExternalStore`,
 *       [L03] registrations in `useLayoutEffect`,
 *       [L06] appearance via CSS and DOM,
 *       [L11] controls emit actions; responders handle actions,
 *       [L19] component authoring guide.
 */

import React, {
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { deckRootElement, layoutPxOf, layoutRectOf } from "@/lib/page-zoom-store";
import { createPortal } from "react-dom";
import * as FocusScopeRadix from "@radix-ui/react-focus-scope";
import { TugPaneFrameContext, TugPanePortalContext } from "@/components/chrome/tug-pane";
import {
  paneCanvasOf,
  useSpaceLayerShown,
  visibleCanvasBand,
} from "@/components/chrome/space-layer";
import { raisePaneAbovePeers } from "@/components/tugways/pane-raise";
import { CardIdContext } from "@/lib/card-id-context";
import { isTugMotionEnabled } from "@/lib/scale-timing";
import { IMPOSER_SETTLE_END } from "@/lib/settle-notice";
import { STILL_CROSSING_ATTR } from "@/lib/fold-crossing";
import { useSheetLifecycle } from "@/lib/sheet-lifecycle";
import { SHEET_CANVAS_GAP } from "@/lib/sheet-reservation";
import { group } from "@/components/tugways/tug-animator";
import {
  OVERLAY_DURATION,
  runOverlayExit,
} from "@/components/tugways/overlay-motion";
import { useTugPaneScrim } from "@/components/tugways/use-tug-pane-scrim";
import { paneBodyOf, usePaneInert } from "@/components/tugways/use-pane-inert";
import type { ActionEvent } from "../responder-chain";
import { useResponderChain } from "../responder-chain-provider";
import { useOptionalResponder } from "../use-responder";
import { useFocusTrap } from "../use-focus-trap";
import { isCancelChordEvent } from "../keymap-registry";
import { FocusManagerContext } from "../focus-manager";
import { TUG_ACTIONS } from "../action-vocabulary";
import { suppressButtonFocusShift } from "../internal/safari-focus-shift";
import { TugSheetStackingContext } from "../tug-sheet-stacking-context";
import {
  DEFAULT_SHADE_FRAC,
  clampShadeFrac,
  readPersistedShadeFrac,
  subscribeShadeHeightDomain,
  writePersistedShadeFrac,
} from "../shade-height";
import { SHEET_SETTLED_DISMISS, type SheetExclusivity } from "./sheet-types";
import {
  SHEET_RESIZE_EDGES_BOTTOM,
  SHEET_RESIZE_EDGES_TOP,
  SHEET_RESIZE_MIN_HEIGHT,
  SHEET_RESIZE_MIN_WIDTH,
  type SheetResizeEdge,
} from "./sheet-resize";
import {
  SHADE_BOTTOM_MOTION,
  SHADE_SCRIM_EXIT_MS,
  SHEET_PRESENTATION_MOTION,
  clearPresented,
  markPresented,
  readShadeAlpha,
  settleExitTiming,
  withShadeOpacity,
} from "./sheet-motion";
import { useTugSheetContext } from "./sheet-context";
import {
  SHEET_CONTENT_CHANGED_EVENT,
  TugSheetPanel,
  sheetPanelNaturalHeight,
  type TugSheetFaceProps,
} from "./sheet-panel";

/* ---------------------------------------------------------------------------
 * TugSheetContent
 * ---------------------------------------------------------------------------*/

/** {@link TugSheetContent} props: the shared face, plus what makes it a live modal sheet. */
export interface TugSheetContentProps extends TugSheetFaceProps {
  /**
   * Override initial focus target. Call event.preventDefault() to manage manually.
   */
  onOpenAutoFocus?: (event: Event) => void;
  /**
   * Optional supplier of the close-result, read at the moment
   * `mounted` transitions to false (sheet fully torn down). When
   * provided, the sheet emits `sheetLifecycle.notifySheetDidReturnResult(cardId, getResult())`
   * immediately after `sheetDidHide`, so consumers subscribed via
   * `useSheetDelegate({ sheetDidReturnResult })` receive the
   * result alongside the structural transition.
   *
   * Hook-driven sheets (`useTugSheet`) supply this automatically
   * by closing over the hook's `lastResultRef`. Direct
   * `<TugSheetContent>` consumers that don't track a result omit
   * it; in that case `sheetDidReturnResult` does not fire (only
   * the structural `sheetDidHide` does).
   *
   * The closure-based `onClosed(result)` callback that older code
   * used has been removed in favor of this lifecycle event — a
   * single, observable, per-card pipe replaces N closure-handler
   * threads. See `lib/sheet-lifecycle.ts` for the full contract.
   */
  getResult?: () => string | undefined;
  /**
   * Declare this sheet the cover of a **run**: every dismissal that is not the
   * content's own `close(result)` is refused through
   * {@link SheetExclusivity.onRefused}. The card's modal hold belongs to the
   * run rather than to this sheet ([B01]). Omit for an ordinary sheet. See
   * {@link SheetExclusivity}.
   */
  exclusive?: SheetExclusivity;
  /**
   * Stable opaque sender id for chain dispatches. Auto-derived via
   * `useId()` if omitted. Parent responders disambiguate multi-sheet
   * pages when observing dispatches by sender. [L11]
   */
  senderId?: string;
  /**
   * Cap the panel to this fraction (0–1) of the host card's box on BOTH
   * axes — the panel never exceeds `fraction × pane-frame width/height`,
   * so it stays visibly nested inside the card rather than bleeding to
   * its edges. Applied as inline `max-width`/`max-height` (re-measured
   * on resize), overriding the {@link size} cap and the
   * viewport-relative height clamp.
   *
   * Width nesting is NOT a reason to reach for this: the CSS
   * `--tugx-sheet-gutter` already holds every tier a proportional distance
   * off the card's edges. What this adds is the HEIGHT axis and a cap
   * tighter than the tier — which is why the aspect-locked lightbox needs
   * it. Omit otherwise (height clamped to the canvas bottom).
   */
  maxHostFraction?: number;
  /**
   * Disposition toward an enclosing focus cycle when this sheet is opened from a
   * cycle stop and **commits** a value (generalized to sub-surfaces). Honored
   * only when `getResult()` reports a committed value at close — for a
   * `showSheet` sheet, when the `close(result)` promise resolves with a value;
   * a cancel always retains. Default `"retain"`.
   *
   *  - `"retain"`: the cycle stays on and the ring returns to the originating
   *    stop (the chip) — the user can keep cycling.
   *  - `"relinquish"`: the cycle cascade-pops and focus returns to its resting
   *    destination (the prompt caret).
   *
   * No-op when the sheet is not opened from within a cycle.
   */
  onCommitDisposition?: "retain" | "relinquish";
  /**
   * Tugbank key the `shade` presentation's height fraction persists under
   * (shades sharing a key share a height). Required for
   * `presentation="shade"`; ignored otherwise.
   */
  componentStatePreservationKey?: string;
  /**
   * Pixel floor for the shade's height — it can never be dragged shorter.
   * Shade presentation only. @default 160
   */
  shadeMinHeight?: number;
  /**
   * Content-drive the shade's height instead of the drag fraction. The panel
   * sizes to its content (`fit-content`) and may grow to the full slot height
   * (the transcript, capped at the Z2 status bar); a short body sizes small.
   * The drag grabber and the `shadeMinHeight` floor are dropped — the content
   * owns the height. Shade presentation only. @default false
   */
  shadeAutoSize?: boolean;
  /**
   * Which edge of the slot the `shade` presentation anchors to.
   * `"top"` (default) is the window-shade drop from the header; `"bottom"`
   * mirrors it — the shade is pinned to the slot's bottom edge (the top of
   * the Z2 status bar) and rises upward over the transcript, with a
   * `border-top` and an upward shadow. Bottom-anchored shades carry no
   * grabber (they pair with `shadeAutoSize`). Shade presentation only.
   * @default "top"
   */
  shadeAnchor?: "top" | "bottom";
  /**
   * Present the shade WITHOUT claiming focus (the passive shade). The scrim
   * and the transcript-inert modality still apply, but the shade installs no
   * focus trap, does not auto-focus its content on open, and restores nothing
   * on close — focus stays wherever it was (the live prompt entry below the
   * shade). For the commit route, where the composer is the message editor and
   * the rising changes sheet is a passive display beside it. Shade presentation
   * only. @default false
   */
  shadePassive?: boolean;
  /**
   * Present the shade WITHOUT any modality: no scrim and nothing made
   * `inert`. The region the shade rests over stays fully live to the pointer,
   * so a surface that works WITH the transcript (share mode, whose marks are
   * clicked in the transcript while the shade holds the choices and actions)
   * can stand at the card's bottom like every other shade. It still takes
   * the keyboard as any sheet does — its focus mode, its key view, its
   * default button's Return — unless it is `shadePassive` too. Shade
   * presentation only.
   * @default false
   */
  shadeModeless?: boolean;
  /**
   * Whether the shade shows its bottom resize grabber. Default `true`. A plain,
   * non-resizable shade (e.g. History) passes `false` — the shade keeps its
   * fixed-fraction height with no drag handle. Ignored under `shadeAutoSize`
   * (which never shows a grabber). Shade presentation only.
   */
  shadeGrabber?: boolean;
  /** Accessible label for the shade's resize grabber. @default "Resize" */
  grabberLabel?: string;
  /**
   * Bottom-anchor the panel to the bottom edge of the element matching this
   * selector (queried within the host pane chrome) instead of top-anchoring it
   * under the pane title bar. The clip keeps its top pinned below the chrome
   * and takes its bottom from the measured anchor edge, so the panel rests just
   * above that edge and grows upward — the placement the Z4B picker sheets use
   * to sit above the Session card's Z2 status bar, near the chips that open
   * them. Pair with `presentation="bottom"` so the panel rises from the anchor
   * rather than dropping from the title bar.
   *
   * A selector that matches nothing (a host without the anchor element) falls
   * back to the default top anchor.
   */
  bottomAnchorSelector?: string;
  /**
   * Declare that this sheet's natural height is CONTENT-BOUNDED, and receive
   * that height in pixels as it is measured — `null` when the sheet closes.
   *
   * Passing this is the DECLARATION ([B02]): only a surface whose content
   * bounds its own height may claim room from the place its host card stands
   * in, because a sheet whose content is flexible would grow into whatever
   * room it was given and ask for more. Nothing infers the property from a
   * measurement, and no sheet is enrolled by default.
   *
   * The number is the panel's NATURAL height — `scrollHeight` plus its borders
   * and its own margins — which is what the panel wants whether or not its cap
   * is currently biting, so the measure does not move under the room it wins.
   * It arrives on open, again whenever the panel's own box changes, and as
   * `null` on close and on unmount.
   *
   * The sheet writes nothing anywhere with it. Where the height GOES is the
   * caller's business — the Choose Session picker routes it to the deck's
   * reservation for the pane its card stands in — and reporting out is what
   * keeps this component free of a store dependency it has never had.
   */
  reportNaturalHeight?: (height: number | null) => void;
  /**
   * Selector (queried within the host pane chrome) for the element that goes
   * `inert` while the sheet is open. Defaults to `.tug-pane-body` — the
   * whole-pane-body modal contract. The `shade` presentation passes a
   * narrower region (the shade's carve-out: the transcript slot, leaving the
   * prompt entry live).
   */
  modalScopeSelector?: string;
  /** Arbitrary content. */
  children?: React.ReactNode;
}

/**
 * The options a `showSheet()` call shares with the live sheet it renders,
 * declared once — on {@link TugSheetFaceProps} and {@link TugSheetContentProps}
 * — and taken by `ShowSheetOptions` from there, so the two cannot drift. The
 * presenter forwards each of them to `TugSheetContent` unchanged.
 *
 * `exclusive` is not here: on `showSheet` it also exempts the call from the
 * host card's modal-hold refusal, so it is declared in both places.
 */
export type TugSheetSharedOptions = Pick<
  TugSheetContentProps,
  | "title"
  | "icon"
  | "iconTone"
  | "description"
  | "presentation"
  | "size"
  | "resizable"
  | "bodyScroll"
  | "aspectLockContent"
  | "hideHeader"
  | "hideHeaderRule"
  | "onOpenAutoFocus"
  | "maxHostFraction"
  | "onCommitDisposition"
  | "bottomAnchorSelector"
  | "reportNaturalHeight"
>;

/**
 * TugSheetContent — the sheet panel, focus scope, and portal logic.
 *
 * Portals into the pane frame element (from `TugPaneFrameContext`),
 * which is the `.tug-pane` outer frame and its own stacking context.
 * The panel follows that frame through every move the pane makes, and
 * is not confined by it: the clip may grow past the frame's edges in
 * either direction, and while it is up the frame is lifted above every
 * peer pane so nothing paints back over it [D19, D20].
 *
 * Visual scrim is provided by the pane's built-in scrim layer raised
 * via `useTugPaneScrim()`; this component does not own a scrim
 * element of its own. `inert` is applied to `.tug-pane-body` (read
 * from `TugPanePortalContext`) for keyboard-routing scope. Restores
 * focus to the trigger element on close.
 */
export function TugSheetContent({
  title,
  icon,
  iconTone = "muted",
  description,
  onOpenAutoFocus,
  getResult,
  exclusive,
  senderId: senderIdProp,
  presentation = "scale-fade",
  size = "sm",
  resizable = false,
  bodyScroll = false,
  maxHostFraction,
  aspectLockContent = false,
  hideHeader = false,
  hideHeaderRule = false,
  onCommitDisposition = "retain",
  componentStatePreservationKey,
  shadeMinHeight = 160,
  shadeAutoSize = false,
  shadeGrabber = true,
  shadeAnchor = "top",
  shadePassive: shadePassiveProp = false,
  shadeModeless = false,
  grabberLabel = "Resize",
  bottomAnchorSelector,
  reportNaturalHeight,
  modalScopeSelector,
  children,
  className,
  ...rest
}: TugSheetContentProps) {
  const { open, onOpenChange, contentId, responderId } = useTugSheetContext();
  // Modeless and passive are separate: a modeless shade leaves the region
  // behind it live, and still holds the keyboard unless it is passive too.
  const shadePassive = shadePassiveProp;
  // Chrome ref drives the inert effect (`inert` on `.tug-pane-body`).
  const cardEl = useContext(TugPanePortalContext);
  // Frame ref is the portal target. Pane-modal surfaces portal here so
  // they paint inside the pane's stacking context [D19, D20]; standalone
  // consumers (no TugPane ancestor) fall back to the deck root, so they
  // scale with View › Zoom like everything else.
  const paneFrameEl = useContext(TugPaneFrameContext);
  // Pane's built-in scrim layer. Show on open, hide on close — the
  // pane's CSS handles the fade transition. [D18]
  const paneScrim = useTugPaneScrim();

  const titleId = `${contentId}-title`;
  const descriptionId = `${contentId}-desc`;

  // Chain manager — null when rendered outside a ResponderChainProvider.
  // Escape / Cmd+. fall back to calling onOpenChange directly in that
  // case; otherwise they dispatch cancelDialog via sendToTarget at the
  // sheet's own responder id so the walk starts inside the sheet
  // regardless of current first-responder state.
  const manager = useResponderChain();

  const fallbackSenderId = useId();
  const senderId = senderIdProp ?? fallbackSenderId;

  // Stable primary close action. Kept here and referenced by both the
  // cancelDialog chain handler and the no-provider keydown fallback so
  // a single function owns the "close the sheet" semantics.
  const closeSheet = useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);

  // Exclusivity, live at dispatch time rather than through the callbacks below
  // ([L07]): `requestCancel` and the responder handler are registered once and
  // outlive any number of renders, and a run that settles mid-gesture must not
  // be refused by a closure holding the value it had at registration.
  const exclusiveRef = useRef<SheetExclusivity | undefined>(exclusive);
  exclusiveRef.current = exclusive;

  // `exclusive` is now exactly what its name says and no more: the sheet's own
  // keyboard exits are refused rather than obeyed, and that is the whole of it.
  // The card's modal HOLD is NOT taken here ([B01]). It belongs to the run, for
  // the span the run lasts, which is not the span its panel is up: a run's
  // cover goes down when the card folds and comes back when it opens, and a
  // hold that came and went with the panel would leave a folded run holding
  // nothing — the card's modality would be a property of a panel rather than of
  // the thing that actually needs the card. So the holder is the run (see
  // `compaction-progress-store`), and what a hold ADMITS is the holder's to
  // name; the sheet asks the store about a hold it did not take, the same as
  // every other door.

  // The sheet's cancel request: dispatch `CANCEL_DIALOG` to the sheet's own
  // responder id (so the walk starts inside the sheet regardless of current
  // first-responder state), or call `closeSheet` directly with no provider. Both
  // the engine's Escape ladder (registered as the trap's `onEscapeDismiss`) and
  // the ⌘. keydown route through here — one owner for "the user asked to cancel."
  const requestCancel = useCallback(() => {
    // An exclusive sheet has no keyboard exit. Refuse here, BEFORE the
    // dispatch, rather than in the responder handler below: a dispatch that
    // reached the chain would be seen by `useTugSheet`'s observer, which
    // resolves the pending promise on any `cancelDialog` carrying its sender —
    // leaving the caller told its sheet had closed while the sheet stood.
    const held = exclusiveRef.current;
    if (held !== undefined) {
      held.onRefused();
      return;
    }
    if (manager) {
      manager.sendToTarget(responderId, {
        action: TUG_ACTIONS.CANCEL_DIALOG,
        sender: senderId,
        phase: "discrete",
      });
    } else {
      closeSheet();
    }
  }, [manager, responderId, senderId, closeSheet]);

  // Register the sheet content as a chain responder. The cancelDialog
  // handler closes the sheet; there is no confirmDialog handler (a
  // sheet's "confirm" is the consumer's responsibility — their save
  // logic runs first, then they dispatch cancelDialog to close).
  // Tolerant of no-provider contexts.
  const { ResponderScope, responderRef } = useOptionalResponder({
    id: responderId,
    actions: {
      // An exclusive sheet closes for its own run and for nothing else. The
      // dismissal the hook's `close(result)` performs carries
      // `SHEET_SETTLED_DISMISS`; a cancel arriving from anywhere else — a
      // content-side `useTugSheetClose()`, a stray chain dispatch — is the
      // user asking to leave, and gets the run's answer instead ([L31]).
      [TUG_ACTIONS.CANCEL_DIALOG]: (event: ActionEvent) => {
        const held = exclusiveRef.current;
        if (held !== undefined && event.value !== SHEET_SETTLED_DISMISS) {
          held.onRefused();
          return;
        }
        // A cancel that did not come through this sheet's own door carries no
        // `sender` — the registry's global ⌘. binding dispatches `cancelDialog`
        // to the first responder bare. Closing on it directly would put the
        // panel away while `useTugSheet`'s observer, which resolves the
        // `showSheet()` promise only for a dispatch carrying its sender id,
        // never fires: the caller's promise hangs, and an opener that gates on
        // it (the AI configuration sheet's ⌃⌘I toggle) is left believing the
        // sheet is still up, with nothing to close. Re-enter through
        // `requestCancel`, which dispatches the same action with the sender
        // attached, so every keyboard exit resolves the promise the way
        // Escape and the Cancel button already do.
        if (event.sender !== senderId) {
          requestCancel();
          return;
        }
        closeSheet();
      },
    },
  });

  // Composed ref callback for the sheet content div. Writes to the
  // internal sheetContentRef (used by the enter/exit animation
  // effects) AND hands the element to responderRef which writes
  // data-responder-id. useCallback-stabilized so React doesn't
  // toggle data-responder-id off and on every render.
  const composedContentRef = useCallback(
    (el: HTMLDivElement | null) => {
      sheetContentRef.current = el;
      responderRef(el);
    },
    [responderRef],
  );

  // Engine focus trap ([#cfrunloop-model]): push a trapped focus mode
  // while the sheet is open so the Tab walk is scoped to the sheet and the key
  // view is captured at open and restored to the opener on dismiss. This is the
  // engine's logical scope, and it works *alongside* the Radix `FocusScope`
  // below — the split is deliberate and is the intended resting state, not a
  // way station. The engine owns the logical key view, the focus ring, and the
  // Tab walk over registered focusables; Radix owns the DOM-focus plumbing it
  // does well: auto-focusing the first tabbable on open, restoring DOM focus to
  // the opener on close, and `loop`-containing Tab for any focusable the engine
  // walk does not register (text inputs are key-capture leaves, not engine
  // focusables, so a form sheet relies on Radix to keep Tab inside it). The
  // sheet body is wrapped in `FocusModeScope` so any engine focusable inside it
  // joins this mode.
  // Close disposition toward an enclosing focus cycle (generalized).
  // Resolved during render from the live close state: once `open` has flipped
  // false AND this was a committed close (`getResult()` reports a value) AND the
  // consumer asked to relinquish, the trap's pop relinquishes the enclosing cycle
  // instead of restoring the originating stop. Computed during render (a ref, not
  // state) so it is set before the trap's pop cleanup reads it; a cancel
  // (no committed result) always retains. The engine relinquish is the single
  // close-focus authority, so `handleUnmountAutoFocus` below stands down for it.
  const closeDispositionRef = useRef<"retain" | "relinquish">("retain");
  closeDispositionRef.current =
    !open && onCommitDisposition === "relinquish" && getResult?.() !== undefined
      ? "relinquish"
      : "retain";

  // `deferDomFocusToTeardown`: the sheet owns its single close-focus DOM write in
  // `handleUnmountAutoFocus` (on the Radix `FocusScope` below) — relinquish
  // stand-down / engine-owns→`focusKeyView` / mouse→trigger. So the trap pops
  // `moveDomFocus: false` (logical state only, key view + first responder); the
  // engine must NOT also move DOM focus in `popFocusMode`, which would double-write
  // against the unmount-autofocus writer.
  //
  // Presence: keep the portal mounted during the exit animation.
  // `mounted` becomes true when open goes true, and false only after the exit animation completes.
  const [mounted, setMounted] = useState(false);
  const { FocusModeScope } = useFocusTrap({
    // Passive shade: no trap — focus stays in the live prompt entry
    // below the shade, which is the message editor for the commit route.
    //
    // Active while the panel is ON SCREEN — open, or still exiting — not only
    // while open: the key view's ring and the default button's double ring are
    // projected only while this mode is current, so a trap popped on close
    // stripped both from a panel still sliding away. Popping sooner released
    // nothing the user could reach: the Radix `FocusScope` below holds DOM
    // focus inside the panel until it unmounts.
    active: (open || mounted) && !shadePassive,
    closeDisposition: closeDispositionRef,
    deferDomFocusToTeardown: true,
    // The engine's Escape ladder owns the sheet's Escape now: when the
    // sheet's trap is the top mode, the ladder calls this instead of the sheet's
    // own `handleKeyDown` Escape branch (deleted below). ⌘. stays chain-routed.
    onEscapeDismiss: requestCancel,
  });

  // `open` as a ref, for the cleanups that have to tell a CLOSE from an
  // unmount-while-open. Written during render, so a cleanup running for an
  // `open` transition reads the new value and one running for a deletion
  // reads the old.
  const openRef = useRef(open);
  openRef.current = open;
  const sheetContentRef = useRef<HTMLDivElement | null>(null);
  const clipRef = useRef<HTMLDivElement | null>(null);

  // An open sheet owns the first responder, so ⌘. — the registry's Cancel
  // binding, dispatched to the first responder — reaches this sheet's
  // `CANCEL_DIALOG` ([D126]). The engine's own settle cannot be relied on for
  // it: the content's seeded key view places in a child layout effect, before
  // this sheet's responder registers, so that settle's DOM walk skips the sheet
  // and leaves the first responder on the pane, and with focus parked on the
  // key sink outside the sheet the content's `onKeyDown` never hears the key
  // either. Runs once the portaled content is `mounted` — its element carries
  // `data-responder-id`, so the chain can project `data-first-responder` onto
  // it — and after the trap's push has captured the prior first responder,
  // which the pop restores. A passive shade claims nothing, and a first
  // responder already inside the sheet keeps it.
  useLayoutEffect(() => {
    if (!open || !mounted || shadePassive || !manager) return;
    if (sheetContentRef.current === null || !manager.hasResponder(responderId)) return;
    const current = manager.getFirstResponder();
    if (current !== null && manager.nodeIsWithin(current, responderId)) return;
    manager.makeFirstResponder(responderId);
  }, [open, mounted, shadePassive, manager, responderId]);

  // Whether this sheet's workspace layer is the shown one. Both canvas clamps
  // below refuse to measure while it is false and re-run when it flips — the
  // re-arm [L32]'s third clause requires of a refusal.
  //
  // Not because a hidden pane has no box: it has one, and a real one, and it
  // stands where it will be shown — every layer is arranged from its own deck
  // ([B02] of workspace-switch-cheap). The one case left is a window resized
  // while this workspace was parked: the swap commit re-solves the arriving
  // arrangement against the new canvas, this pane may move in that commit,
  // and a move is not a resize, so no `ResizeObserver` would catch it. A cap
  // measured in the dark against the old position would then be a cap for
  // where the panel is not. So the clamps re-run on the shown transition —
  // one forced read per OPEN sheet on a switch, which is rare and cheap.
  const layerShown = useSpaceLayerShown();
  // The shade's own scrim element; the enter/exit effects fade it in
  // step with the roll (out a beat sooner, so it reads as gone on landing).
  const shadeScrimRef = useRef<HTMLDivElement | null>(null);

  // ---- Clamp the panel to the canvas ([D15]) ----
  //
  // Pure CSS can't see where the host pane sits relative to the canvas, so a
  // tall panel (long /diff) ran off the bottom. Mirror what panes do when
  // drag-resizing: measure the rectangles and clamp in JS. The canvas is the
  // pane frame's parent; the panel's top is the (un-transformed) clip top plus
  // its own top margin. Set `max-height` so the panel bottom lands
  // `SHEET_CANVAS_GAP` px above the visible bottom. Re-measured on canvas/pane
  // resize and window resize. DOM write only ([L06]); inline `max-height`
  // overrides the CSS fallback. Geometry is read from the clip (never
  // transformed) so the entrance animation on the panel doesn't skew it — no
  // rAF/commit sequencing needed ([L05]).
  // ---- Bottom anchor ----
  //
  // The element whose bottom edge the clip pins to, when the consumer asked for
  // a bottom-anchored panel. Resolved from the pane chrome the same way
  // `modalScopeSelector` resolves its inert region; null (no selector, or a
  // selector that matches nothing) leaves the default top anchor in place.
  const bottomAnchorEl = useMemo(
    () =>
      bottomAnchorSelector !== undefined
        ? (cardEl?.querySelector(bottomAnchorSelector) ?? null)
        : null,
    [cardEl, bottomAnchorSelector],
  );

  // The `sheet-visibility` arc resolved this anchor conditionally — the matched
  // element only WHEN it had a box, with a `ResizeObserver` re-reading it
  // across the fold, and a `rise` that found no line standing down to the top
  // entrance. Both were answers to a sheet on a folded card, and the folded card
  // no longer has one to answer ([B09]): a sheet the user asks for opens
  // the fold first, a sheet nobody asked for is answered in the Z2 row, and the
  // fold gesture stands down whatever sheet was already up before it commits.
  // So the anchor is the match, decided once, and a folded card is not a case
  // this component knows about.

  // Write the clip's bottom edge from the measured anchor, in frame
  // coordinates ([L06] — DOM write, no React state). The clip's top stays
  // pinned under the chrome via CSS while the panel fits, so setting `bottom`
  // makes the clip exactly the band between the title bar and the anchor;
  // `tug-sheet.css` bottom-aligns the panel within it and caps its height to
  // that band.
  //
  // Re-measured on four occasions and not one more ([B07]): on open,
  // on window resize, once when the deck's settle ends, and when this pane's
  // workspace becomes the shown one. The fourth is not a new appetite for
  // measurement but the other side of the refusal below: a hidden workspace
  // layer is `display: none`, so `visibleCanvasBand` correctly declines the
  // box it is handed and this effect writes nothing. Declining is right;
  // declining and never asking again is what turns a deferred measurement
  // into a permanent staleness, so the refusal registers the condition that
  // lets it try again ([L32]). The hide side needs nothing extra: the cleanup
  // already clears the inline `bottom`/`top`, so the shown re-run measures
  // fresh rather than against whatever the last visible layout left.
  //
  // The anchor keeps its own observer, because the Z2 telemetry row growing
  // under the panel is a change the deck never hears about — so that case
  // still lands on the frame it happens on. What came off is the observation
  // of the pane frame and of the canvas: those are exactly the boxes a settle
  // tweens, and watching them re-measured `max-height` on every frame of a
  // resize beat
  // ([F06]) — a sheet flickering its own cap while the card under it
  // travelled. Their cases are not lost, only deferred to the end: a column
  // reflow and a sash drag both commit to the deck, which arms a settle, whose
  // end is the notice this effect listens for. So a sash drag re-clamps when
  // the hand lets go, and through the motion the sheet holds still, which is
  // what [B07] asks for rather than a cost it accepts.
  //
  // A panel that does NOT fit is sized against the visible CANVAS rather than
  // against this pane's frame ([B02], sheet-visibility). The frame does not
  // clip — `.tug-pane` carries no `overflow`, no `transform` and no `contain`,
  // and `tug-pane.css` forbids adding any — so the only thing that ever
  // confined a sheet to its own pane was this arithmetic. The clip grows DOWN
  // over the region below the rest line first, past the frame's own bottom
  // edge if it must, and only then UP past the masthead; both stop
  // `SHEET_CANVAS_GAP` short of the visible canvas, and a panel taller than
  // the canvas itself scrolls, which is a limit the window imposes rather than
  // one the pane does.
  useLayoutEffect(() => {
    const clip = clipRef.current;
    if (clip === null || bottomAnchorEl === null || paneFrameEl === null) return;
    // A pane may have been re-solved in the commit that showed it (see
    // `layerShown`'s declaration); the effect re-runs on the shown
    // transition, which is what `layerShown` is in the dependency array for.
    if (!layerShown) return;
    const canvas = paneCanvasOf(paneFrameEl);
    const measure = (): void => {
      // Never through a still crossing ([B03] of `motion-under-zoom`): the
      // clip stands frozen for its length (below), and a measure here would
      // write a `bottom` against a frame whose height is mid-tween.
      if (paneFrameEl.hasAttribute(STILL_CROSSING_ATTR)) return;
      // The canvas box first, and REFUSE on a reading that is not one ([B03]).
      // A deck mid-mount has not been laid out, and a canvas scrolled off the
      // window has a box with nothing of it on screen; both answer a rect at
      // or near the viewport origin, and the floor below would then be
      // computed from that origin and written as a cap over a panel standing
      // somewhere else entirely. Writing nothing leaves the cap this effect
      // wrote last pass standing, or the CSS fallback if it has not written
      // one — either is a panel where it was, which is the correct answer to
      // a question nobody can see to ask.
      const band = visibleCanvasBand(
        canvas === null ? null : layoutRectOf(canvas),
        layoutPxOf(window.innerHeight),
      );
      if (band === null) return;
      // Read the clip's RESTING top — the CSS `calc(chrome-height + 1px)` —
      // rather than whatever this effect wrote last pass, so the upward growth
      // below measures against a fixed origin and cannot walk itself off the
      // top of the canvas one observer callback at a time.
      clip.style.top = "";
      // Layout px throughout, under a zoom: the result is written as the
      // clip's `bottom`/`top` and meets CSS margins and `scrollHeight`.
      const frame = layoutRectOf(paneFrameEl);
      const anchor = layoutRectOf(bottomAnchorEl);
      const restingTop = layoutRectOf(clip).top;
      const visibleBottom = band.bottom;
      const visibleTop = band.top;
      // Where the panel would rest if the band above the anchor held it.
      const restInset = Math.max(0, frame.bottom - anchor.bottom);
      // The anchor is a PREFERENCE, not a ceiling. When the panel needs more
      // height than the band between the title bar and the anchor — the
      // Session card's prompt entry grown tall leaves the view slot only a
      // sliver — pushing the whole panel up against the title bar and making
      // it scroll is the wrong trade: a sheet is a panel, read at a glance,
      // and the region below the anchor is exactly what a modal is entitled
      // to paint over. So the clip's bottom edge slides DOWN over that region
      // by however much the panel is short, stopping `SHEET_CANVAS_GAP` above
      // the visible canvas bottom. A panel that fits stays where its chips are.
      const content = sheetContentRef.current;
      let inset = restInset;
      let topInset: number | null = null;
      if (content !== null) {
        const cs = getComputedStyle(content);
        const px = (value: string): number => Number.parseFloat(value) || 0;
        const marginBottom = px(cs.marginBottom);
        const marginTop = px(cs.marginTop);
        // `scrollHeight` is the panel's natural height whether or not the cap
        // is currently biting, so this measure is stable against its own
        // write — the loop quiesces on the second pass.
        const needed = sheetPanelNaturalHeight(content);
        const band = frame.bottom - restInset - restingTop;
        let shortfall = needed - band;
        if (shortfall > 0) {
          // How far down the panel may go: `SHEET_CANVAS_GAP` above the
          // VISIBLE CANVAS bottom, which on a pane that does not reach the
          // bottom of the wall is well below the frame's own bottom edge.
          // Expressed as an inset from the frame bottom, which is what the
          // clip's `bottom` is measured in — so this floor is routinely
          // NEGATIVE, and that is the point: the clip hangs past the frame.
          const floor =
            frame.bottom - visibleBottom + SHEET_CANVAS_GAP - marginBottom;
          inset = Math.max(floor, restInset - shortfall);
          // Down first, then up: whatever the downward growth could not absorb
          // comes off the top, past the masthead, stopping the same gap short
          // of the visible canvas top. A negative `top` is the clip hanging
          // above the frame, and nothing clips it there either.
          shortfall -= restInset - inset;
          if (shortfall > 0) {
            const ceiling = visibleTop + SHEET_CANVAS_GAP + marginTop;
            const nextTop = Math.max(ceiling, restingTop - shortfall);
            if (nextTop < restingTop) topInset = nextTop - frame.top;
          }
        }
      }
      clip.style.bottom = `${inset}px`;
      if (topInset !== null) clip.style.top = `${topInset}px`;
    };
    measure();
    // Frozen through a still crossing. The clip's `bottom` is an inset from
    // the FRAME's bottom, and the frame's height is the one number a crossing
    // tweens, so a clip left on its inset closes with the frame: the
    // bottom-justified panel rides the closing edge up, and once the band is
    // shorter than the panel it squeezes it, which re-fires the content
    // observer into a measure mid-tween and moves it again. So on the mark's
    // arrival the clip is re-stated as the box it already is — its top and
    // height in layout px, which the zoom's scale never enters — and the panel
    // holds still while the `settle` exit lowers it on its own clock. The
    // mark's removal hands the clip back to its inset with a fresh measure.
    //
    // A `MutationObserver` delivers in the microtask after the imposer's
    // write, so the freeze lands before the crossing's first frame lays out.
    const freeze = (): void => {
      const frame = layoutRectOf(paneFrameEl);
      const box = layoutRectOf(clip);
      clip.style.top = `${box.top - frame.top}px`;
      clip.style.height = `${box.height}px`;
      clip.style.bottom = "auto";
    };
    const thaw = (): void => {
      clip.style.height = "";
      measure();
    };
    // A run that starts under the mark (a sheet raised mid-crossing, or this
    // effect re-running through one) has had its `measure()` refused above,
    // so it starts frozen: the clip holds the box it has, and the mark's
    // removal is still the measure it is owed.
    let frozen = paneFrameEl.hasAttribute(STILL_CROSSING_ATTR);
    if (frozen) freeze();
    const crossing = new MutationObserver(() => {
      const marked = paneFrameEl.hasAttribute(STILL_CROSSING_ATTR);
      if (marked === frozen) return;
      frozen = marked;
      if (marked) freeze();
      else thaw();
    });
    crossing.observe(paneFrameEl, {
      attributes: true,
      attributeFilter: [STILL_CROSSING_ATTR],
    });
    const observer = new ResizeObserver(measure);
    observer.observe(bottomAnchorEl);
    // The panel's own height is an input now: an accordion row opening inside
    // the AI mixer is what tips a fitting sheet into an overflowing one.
    if (sheetContentRef.current !== null) observer.observe(sheetContentRef.current);
    window.addEventListener("resize", measure);
    // The canvas is still an input — it, rather than the frame, is what the
    // panel is sized against, and a column reflow moves the wall's bottom edge
    // — but it is read at the settle's end rather than watched through it.
    canvas?.addEventListener(IMPOSER_SETTLE_END, measure);
    return () => {
      observer.disconnect();
      crossing.disconnect();
      window.removeEventListener("resize", measure);
      canvas?.removeEventListener(IMPOSER_SETTLE_END, measure);
      // Leave no inline geometry behind. The anchor no longer changes under a
      // mounted sheet, but a card dragged to another pane re-runs this effect
      // against a new frame, and the top anchor's CSS gives the clip `height:
      // 100vh` and its own `top` — a stale inline `bottom`/`top` measured for
      // the other frame is state nothing else will ever clear.
      clip.style.bottom = "";
      clip.style.top = "";
      clip.style.height = "";
    };
  }, [bottomAnchorEl, paneFrameEl, mounted, layerShown]);

  useLayoutEffect(() => {
    // The shade's height is fraction-driven CSS against its slot — no
    // canvas clamp applies.
    if (presentation === "shade") return;
    // A bottom-anchored clip is bounded on both edges, so CSS caps the panel
    // against the clip itself — there is no canvas bottom to measure toward.
    //
    // Aspect-locked content is the one exception, and it is the reason this
    // guard is not a plain early return. Its height is content-driven FROM its
    // width, so `max-height` caps nothing that matters and the cap keeping it
    // inside the card is a WIDTH cap — which only this effect writes. Left
    // standing down, a bottom-anchored attachment preview had no width cap at
    // all. So aspect-lock runs either way, taking its available height from
    // the clip (which, bounded on both edges, IS the band) instead of from a
    // canvas bottom.
    const content = sheetContentRef.current;
    if (bottomAnchorEl !== null && !aspectLockContent) {
      // Same reason as the bottom-anchor effect's cleanup: a panel that ran
      // this branch under a different anchor carries the inline `max-height`
      // measured against the canvas, and a bottom-anchored panel capped at a
      // number computed for the other anchor is a cap nobody can account for.
      // Clear it on the way out.
      if (content !== null) content.style.maxHeight = "";
      return;
    }
    const clip = clipRef.current;
    if (content === null || clip === null || paneFrameEl === null) return;
    // The same gate as the bottom-anchor clamp, for the same reason.
    if (!layerShown) return;
    const canvas = paneCanvasOf(paneFrameEl);
    if (canvas === null) return;
    const measure = (): void => {
      // The same refusal the bottom-anchor clamp above makes, for the same
      // reason ([B03]): a canvas box of no area, or one with no part of it in
      // the window, is not a measurement, and the cap standing on the panel is
      // a better answer than one computed from the viewport origin.
      const band = visibleCanvasBand(
        layoutRectOf(canvas),
        layoutPxOf(window.innerHeight),
      );
      if (band === null) return;
      const bottomLimit = band.bottom;
      // Layout px, like the clamp above: every cap below is a CSS length.
      const clipBox = layoutRectOf(clip);
      const cs0 = getComputedStyle(content);
      const marginTop = Number.parseFloat(cs0.marginTop) || 0;
      const marginBottom = Number.parseFloat(cs0.marginBottom) || 0;
      // Bottom-anchored, the clip is already exactly the band between the
      // title bar and the rest line, so the room the panel has is the clip
      // less its own gutters. Top-anchored, the clip is open at the bottom and
      // the limit is the canvas.
      const available =
        bottomAnchorEl !== null
          ? clipBox.height - marginTop - marginBottom
          : bottomLimit - SHEET_CANVAS_GAP - clipBox.top - marginTop;
      const frac = maxHostFraction ?? 0.8;
      // Aspect-locked: height is content-driven (the body's aspect region's
      // `aspect-ratio` sets it from the width), so we clear `max-height` and
      // instead cap the WIDTH — both to `frac` of the card width AND so the
      // resulting height (chrome + region) stays within `frac` of the card
      // height. The aspect and the chrome height are scale-invariant, so this
      // is idempotent (no resize-observer feedback loop).
      if (aspectLockContent) {
        const frame = layoutRectOf(paneFrameEl);
        const region = content.querySelector("[data-tug-aspect-region]");
        content.style.maxHeight = "";
        let widthCap = frame.width * frac;
        if (
          region instanceof HTMLElement &&
          region.offsetWidth > 0 &&
          region.offsetHeight > 0
        ) {
          const aspect = region.offsetWidth / region.offsetHeight;
          const chromeY = content.offsetHeight - region.offsetHeight;
          const cs = getComputedStyle(content);
          const padX =
            (Number.parseFloat(cs.paddingLeft) || 0) +
            (Number.parseFloat(cs.paddingRight) || 0);
          const heightCap = Math.min(available, frame.height * frac);
          widthCap = Math.min(widthCap, (heightCap - chromeY) * aspect + padX);
        }
        // The drag floor keeps a sheet the USER is dragging from collapsing to
        // a slit. It is not a claim about how wide the sheet may be — so on a
        // host too narrow to hold it, the floor is the thing that yields. Left
        // outranking the cap it was smashing the card it nests in: on a rail
        // (a Overview a few hundred pixels wide) `max(460, cap)` is always 460,
        // whatever fraction the caller asked for, and the panel comes out
        // wider than the column it opened in. Capped by the same fraction, the
        // floor still does its job on every host wide enough to have one.
        const floor = Math.min(SHEET_RESIZE_MIN_WIDTH, frame.width * frac);
        // Write only on change — `observer.observe(content)` would otherwise
        // re-fire on our own write. The value is scale-invariant, so a repeat
        // measure yields the same string and the loop quiesces immediately.
        const next = `${Math.max(floor, widthCap)}px`;
        if (content.style.maxWidth !== next) content.style.maxWidth = next;
        return;
      }
      // When asked to nest inside the host card, cap BOTH axes to a fraction
      // of the pane-frame box so the panel never bleeds to the card edges.
      // Inline `max-width` overrides the `size` width; the height cap
      // is the tighter of the canvas-bottom clamp and the fractional cap.
      if (maxHostFraction !== undefined) {
        const frame = layoutRectOf(paneFrameEl);
        content.style.maxWidth = `${frame.width * maxHostFraction}px`;
        content.style.maxHeight = `${Math.max(
          SHEET_RESIZE_MIN_HEIGHT,
          Math.min(available, frame.height * maxHostFraction),
        )}px`;
        return;
      }
      content.style.maxHeight = `${Math.max(SHEET_RESIZE_MIN_HEIGHT, available)}px`;
    };
    measure();
    // Aspect-lock re-measures when the body's content resizes — chiefly when
    // the image loads and the aspect region takes its true shape. Safe against
    // feedback because `measure()` is idempotent under width changes.
    //
    // It is also the effect's ONLY remaining observation, so the observer is
    // constructed only when there is something for it to watch: with the frame
    // and the canvas retired, an unconditional one would watch nothing at all.
    let observer: ResizeObserver | null = null;
    if (aspectLockContent) {
      observer = new ResizeObserver(measure);
      observer.observe(content);
    }
    window.addEventListener("resize", measure);
    // The frame and the canvas are no longer watched, for the reason the
    // bottom-anchor effect above states at length ([B07], [F06]): they
    // are the boxes a settle tweens, and this cap re-measured on every frame
    // of one. The settle's end is where that measure lives now.
    canvas.addEventListener(IMPOSER_SETTLE_END, measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      canvas.removeEventListener(IMPOSER_SETTLE_END, measure);
    };
  }, [paneFrameEl, mounted, maxHostFraction, aspectLockContent, presentation, bottomAnchorEl, layerShown]);

  // Report the panel's NATURAL height to a caller that declared its content
  // bounds it ([B02]). The measure is the bottom-anchor effect's own —
  // `scrollHeight` plus borders and the panel's own margins ([F05]) — and it is
  // taken for the same reason it is stable there: `scrollHeight` is what the
  // panel wants whether or not a cap is currently biting, so a report cannot
  // move under the room the report wins.
  //
  // Its `ResizeObserver` is not the one [B07] retires, and that is the same
  // fact said from the other side: it watches the sheet's own panel, never the
  // pane frame or the canvas, so a settle tweening the room around it does not
  // fire it — and if it did, the measure would return the same number, because
  // `scrollHeight` is stable against the room the report wins.
  //
  // The callback is held on a ref rather than read from the effect's closure,
  // the way `exclusive` is: a call site writing an inline arrow hands a new
  // identity every render, and an effect keyed on it would tear down its
  // observer and re-report on renders that changed nothing. The effect turns
  // on whether a callback was DECLARED, which is a fact about the sheet rather
  // than about this render.
  //
  // Nothing is written anywhere here, and no store is read: the height goes out
  // and where it lands is the caller's business, which is what keeps this
  // component's only import from the deck's side `readSettleMs`.
  const reportNaturalHeightRef = useRef(reportNaturalHeight);
  reportNaturalHeightRef.current = reportNaturalHeight;
  const declaresNaturalHeight = reportNaturalHeight !== undefined;
  useLayoutEffect(() => {
    const content = sheetContentRef.current;
    if (!declaresNaturalHeight || content === null) return;
    let last: number | null = null;
    const measure = (): void => {
      const height = sheetPanelNaturalHeight(content);
      // Report only on change. The panel's box moves when the room it was
      // given changes, and re-reporting the same number at each of those would
      // be a commit per observer callback on the other end.
      if (height === last) return;
      last = height;
      reportNaturalHeightRef.current?.(height);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    // Content that has just drawn asks for a measure NOW, ahead of the
    // observer's own delivery — see `SHEET_CONTENT_CHANGED_EVENT`.
    content.addEventListener(SHEET_CONTENT_CHANGED_EVENT, measure);
    return () => {
      observer.disconnect();
      content.removeEventListener(SHEET_CONTENT_CHANGED_EVENT, measure);
      // Cleared on close and on unmount, which is the whole of the drop: a
      // claim outliving the panel that justified it is a floor nobody can
      // account for.
      reportNaturalHeightRef.current?.(null);
    };
  }, [declaresNaturalHeight, mounted]);

  // ---- Drag-resize ([D15] resizable sheets) ----
  //
  // Pane-style edge/corner handles. The geometry is written straight to the
  // content element's inline `width`/`height` ([L06] — no React state); CSS
  // `max-width`/`max-height` cap the upper bound (so a narrow pane shrinks the
  // sheet rather than overflowing), and we clamp the lower bound to the `sm`
  // width / 250px here. The sheet is horizontally centered, so horizontal edges
  // grow symmetrically either way (the dragged edge tracks the cursor via 2×dx).
  // The vertical edge is the anchor's mirror: top-anchored, south grows the
  // height downward; bottom-anchored, north grows it upward, and because the
  // clip bottom-aligns the panel (`justify-content: flex-end`) the new height
  // extends toward the masthead on its own — the height is the only thing
  // written, in both cases.
  const resizeStateRef = useRef<{
    edge: SheetResizeEdge;
    startX: number;
    startY: number;
    startW: number;
    startH: number;
  } | null>(null);

  const onResizePointerDown = useCallback(
    (edge: SheetResizeEdge) => (event: React.PointerEvent) => {
      const el = sheetContentRef.current;
      if (el === null) return;
      event.preventDefault();
      event.stopPropagation();
      // Layout px: the drag writes `style.width/height`.
      const rect = layoutRectOf(el);
      resizeStateRef.current = {
        edge,
        startX: event.clientX,
        startY: event.clientY,
        startW: rect.width,
        startH: rect.height,
      };
      (event.currentTarget as HTMLElement).setPointerCapture(
        event.nativeEvent.pointerId,
      );
    },
    [],
  );

  const onResizePointerMove = useCallback((event: React.PointerEvent) => {
    const state = resizeStateRef.current;
    const el = sheetContentRef.current;
    if (state === null || el === null) return;
    // Pointer deltas are viewport px; the size is layout px under a zoom.
    const dx = layoutPxOf(event.clientX - state.startX);
    const dy = layoutPxOf(event.clientY - state.startY);
    let width = state.startW;
    if (state.edge.includes("e")) width = state.startW + 2 * dx;
    if (state.edge.includes("w")) width = state.startW - 2 * dx;
    el.style.width = `${Math.max(SHEET_RESIZE_MIN_WIDTH, width)}px`;
    // Aspect-locked content drives its own height from the width, so we never
    // write an explicit height — dragging scales the panel along the aspect.
    if (aspectLockContent) {
      el.style.height = "";
      return;
    }
    let height = state.startH;
    if (state.edge.includes("s")) height = state.startH + dy;
    if (state.edge.includes("n")) height = state.startH - dy;
    el.style.height = `${Math.max(SHEET_RESIZE_MIN_HEIGHT, height)}px`;
  }, [aspectLockContent]);

  const onResizePointerUp = useCallback((event: React.PointerEvent) => {
    if (resizeStateRef.current === null) return;
    resizeStateRef.current = null;
    (event.currentTarget as HTMLElement).releasePointerCapture?.(
      event.nativeEvent.pointerId,
    );
  }, []);

  // ---- Sheet-lifecycle event emission ----
  //
  // Per-card scope: the cardId comes from `CardIdContext` (provided
  // by `CardHost`). When the sheet mounts outside a card host
  // (gallery previews, standalone tests), cardId is null and
  // emission is skipped silently — there is no subscriber that
  // cares about non-card sheets.
  //
  // Four events fire at the structural transitions of the sheet's
  // lifecycle, plus a result-bearing `sheetDidReturnResult`:
  //   - sheetWillShow:        `open` first becomes true.
  //   - sheetDidShow:         enter animation finishes (sheet fully
  //                           presented; inert set on `.tug-pane-body`).
  //   - sheetWillHide:        `open` flips from true to false (close
  //                           initiated; exit animation pending).
  //   - sheetDidHide:         `mounted` transitions from true to
  //                           false (exit animation done, portaled
  //                           DOM removed, inert cleared, FocusScope
  //                           teardown done). This is the focus-
  //                           claim signal.
  //   - sheetDidReturnResult: fires *after* sheetDidHide, carrying
  //                           the close-result returned by `close(result)`.
  //                           Hook-driven sheets (`useTugSheet`)
  //                           supply `getResult` to surface the
  //                           result; direct `<TugSheetContent>`
  //                           consumers without `getResult` skip
  //                           this event.
  const cardIdForLifecycle = useContext(CardIdContext);
  const sheetLifecycle = useSheetLifecycle();

  // Effect 1: state mutation. When `open` flips true, promote
  // `mounted` so the portal is in the DOM for the enter animation.
  // No event emission here — that responsibility lives in effect 2.
  //
  // Reconciled rather than edge-triggered, because `open` implies `mounted` is
  // an invariant and not merely a transition. An exit animation ends by
  // asserting `setMounted(false)`, and a close the consumer re-opens while that
  // exit is still running lands `open === true` with `mounted === false` — a
  // state an edge-triggered effect never leaves, since `open`'s identity has not
  // changed and `setOpen(true)` on a `true` is a no-op. The sheet is then
  // permanently invisible with every door reporting success: the shade
  // controller says it is presented, the imperative `open()` returns, and
  // nothing renders. Reading `mounted` here is what heals it.
  useLayoutEffect(() => {
    if (open && !mounted) {
      setMounted(true);
    }
    // When open goes false, mounted stays true — exit animation will set it false.
  }, [open, mounted]);

  // Effect 2: emit will-show / will-hide on `open` transitions
  // (including the first-render `open=true` case, where prevOpen
  // starts false). Pure event emission — no React state mutation.
  const prevOpenForLifecycleRef = useRef(false);
  useLayoutEffect(() => {
    if (cardIdForLifecycle !== null && sheetLifecycle !== null) {
      const prev = prevOpenForLifecycleRef.current;
      if (open && !prev) {
        sheetLifecycle.notifySheetWillShow(cardIdForLifecycle);
      } else if (!open && prev) {
        sheetLifecycle.notifySheetWillHide(cardIdForLifecycle);
      }
    }
    prevOpenForLifecycleRef.current = open;
  }, [open, cardIdForLifecycle, sheetLifecycle]);

  // Effect 3: emit did-hide / did-return-result when `mounted`
  // transitions from true to false. By this point the exit animation
  // has completed, the portaled DOM has been removed, the inert
  // effect's cleanup has cleared the attribute, and Radix's
  // FocusScope unmount-autofocus has run. Body interactivity is
  // restored.
  //
  // **`sheetDidHide` is load-bearing for editor focus restoration.**
  // The sheet sets `inert` on `.tug-pane-body` while open, which
  // strips DOM focus from anything inside (including CodeMirror's
  // contentDOM). When the sheet exits, the editor is reachable again
  // but unfocused — Radix's `onUnmountAutoFocus` returns focus to
  // the trigger element, but Dev's editor is not the trigger here.
  // `SessionCardBody` subscribes to `sheetDidHide` and re-focuses the
  // prompt-entry editor, gated on first-responder state. Per the
  // contract documented in `session-card.tsx` (the focus-claim handlers
  // block) and pinned by
  // `tests/app-test/at0175-session-mount-focus.test.ts`: any modal-class
  // surface that portals into the pane chrome and sets `inert` on
  // the pane body MUST emit a per-card `didHide` lifecycle event
  // after `inert` clears, mirroring this emission. Removing or
  // gating this emission breaks at0051 — that's intentional.
  //
  // `sheetDidHide` fires first (structural-only, all subscribers).
  // `sheetDidReturnResult` fires immediately after (carries the
  // close-result), only when `getResult` is provided by the consumer
  // — it's the result-bearing layer that knows the result. No-op
  // when `getResult` is omitted (direct `<TugSheetContent>` users
  // that don't track results).
  const prevMountedRef = useRef(false);
  useLayoutEffect(() => {
    if (prevMountedRef.current && !mounted) {
      if (cardIdForLifecycle !== null && sheetLifecycle !== null) {
        sheetLifecycle.notifySheetDidHide(cardIdForLifecycle);
        if (getResult !== undefined) {
          sheetLifecycle.notifySheetDidReturnResult(
            cardIdForLifecycle,
            getResult(),
          );
        }
      }
    }
    prevMountedRef.current = mounted;
  }, [mounted, cardIdForLifecycle, sheetLifecycle, getResult]);

  // Enter animation: runs after mount when open && mounted (DOM is present).
  // The scrim animates separately via the pane's CSS transition (driven
  // by the `data-scrim` attribute toggled in the show/hide effect below).
  // Both transitions use `--tug-motion-duration-moderate`, so they finish
  // visually together without explicit synchronization. [L13, D18]
  //
  // `paneFrameEl` is a dependency for a specific reason: the panel's *visible*
  // state is held imperatively by this WAAPI animation (the CSS resting state
  // for every presentation is the pre-enter / hidden geometry — opacity 0 for
  // `scale-fade`, off-screen for `top`/`bottom` — so the panel is invisible
  // until this runs). When the host card is re-hosted into another pane (e.g.
  // dragged onto its tab bar), `createPortal`'s target changes and React
  // rebuilds the panel node in the new frame; the rebuilt node has lost the
  // animation that was holding it visible and would otherwise snap back to its
  // hidden resting state. Re-running the entrance on the recreated node
  // (keyed on the new `paneFrameEl`) re-establishes the shown state so the
  // sheet survives the move instead of vanishing. The sheet stays open and
  // usable in its new pane; its modality (scrim + `inert`) and geometry
  // re-bind via their own `paneFrameEl`-keyed effects. ([D15] pane-modal.)
  useLayoutEffect(() => {
    if (!open || !mounted) return;
    const contentEl = sheetContentRef.current;
    if (!contentEl) return;

    // A `none` panel is already where it belongs — its resting state IS the
    // presented geometry — so there is no entrance to run and nothing to wait
    // for. `sheetDidShow` fires here rather than off an animation's promise,
    // which is the same moment in the sequence: the sheet is fully presented.
    if (presentation === "none") {
      markPresented(contentEl);
      if (cardIdForLifecycle !== null && sheetLifecycle !== null) {
        sheetLifecycle.notifySheetDidShow(cardIdForLifecycle);
      }
      return;
    }

    // The entrance's outcome decides WHEN the panel is presented; it does not
    // decide whether ([B04]). `live` goes false once this effect is torn down
    // — the sheet closed, or the panel was rebuilt in another frame — and the
    // exit effect has taken the mark off by then, so NEITHER arm of the
    // entrance's resolution may put the mark back on a panel on its way out.
    // Both arms settle in a microtask, so both can land after the teardown.
    let live = true;

    const g = group({ duration: OVERLAY_DURATION });
    const isShade = presentation === "shade";
    const motion =
      isShade && shadeAnchor === "bottom"
        ? SHADE_BOTTOM_MOTION
        : SHEET_PRESENTATION_MOTION[presentation];
    // The shade fades from transparent to its resting alpha as it rolls; other
    // presentations use their keyframes as-is.
    const enterFrames = isShade
      ? withShadeOpacity(motion.enter, 0, readShadeAlpha(contentEl))
      : motion.enter;
    g.animate(contentEl, enterFrames, {
      key: "sheet-content",
      easing: "ease-out",
    });
    // The shade's own scrim dims in step with the roll (the pane scrim, used by
    // the other presentations, fades via its own CSS transition).
    if (isShade && shadeScrimRef.current) {
      g.animate(shadeScrimRef.current, [{ opacity: 0 }, { opacity: 1 }], {
        key: "shade-scrim",
        easing: "ease-out",
      });
    }
    // Fire `sheetDidShow` after the enter animation completes — the
    // sheet is fully presented and any subscriber that wants to
    // capture pre-modal state ("what was focused before this sheet
    // took over?") has its signal.
    g.finished.then(() => {
      // Guarded for the reason the `live` flag above states, and it is the
      // resolution arm that needs it most: a sheet dismissed in the frame the
      // entrance finished has already run the exit effect's `clearPresented`
      // by the time this microtask does, and a mark written back here stands
      // on a panel whose exit is under way — where an exit that is itself
      // interrupted would leave it presented at full opacity with no
      // animation holding it and nothing left to take it off.
      if (live) {
        markPresented(contentEl);
        if (isShade) markPresented(shadeScrimRef.current);
      }
      // The notice is not guarded: the entrance genuinely completed, which is
      // the fact `sheetDidShow` reports. What moved on is the panel's state,
      // not the entrance's outcome.
      if (cardIdForLifecycle !== null && sheetLifecycle !== null) {
        sheetLifecycle.notifySheetDidShow(cardIdForLifecycle);
      }
    }).catch(() => {
      // The entrance did not finish — cancelled by a rapid close-then-open, or
      // ended uncommittable because the panel was not being rendered (a hidden
      // workspace layer is `display: none`, which is exactly when
      // `commitStyles()` throws). The panel is still open and still owed its
      // presented geometry, so assert it here the way the exit effect's own
      // catch asserts `setMounted(false)`. An interrupted animation costs the
      // ANIMATION, never the panel; the asymmetry between these two catches
      // was the defect in miniature.
      //
      // The lifecycle notice is a different question and still goes unsent:
      // the transition to "fully shown" genuinely did not complete, and
      // subscribers hear about the next one (will-hide / did-hide) instead.
      if (!live) return;
      markPresented(contentEl);
      if (isShade) markPresented(shadeScrimRef.current);
    });

    return () => {
      live = false;
    };
  }, [open, mounted, cardIdForLifecycle, sheetLifecycle, presentation, shadeAnchor, paneFrameEl]);

  // Exit animation: runs when !open && mounted (DOM still present for animation).
  useLayoutEffect(() => {
    if (open || !mounted) return;
    const contentEl = sheetContentRef.current;
    if (!contentEl) {
      setMounted(false);
      return;
    }

    // Off with the presented mark before the exit runs, so the panel's
    // declared state is its resting one again and an exit that is itself
    // interrupted leaves the panel hidden rather than presented. The running
    // exit animation outranks both, so nothing jumps.
    clearPresented(contentEl);
    clearPresented(shadeScrimRef.current);

    // A `none` panel has no exit to run, so the unmount happens now rather than
    // on an animation's completion. The ORDER the state diagram below promises
    // is untouched: `mounted → false` is still what carries the panel out of
    // the DOM, and `sheetDidHide` / `sheetDidReturnResult` still fire off that
    // transition, one tick earlier than a tier with a motion to finish.
    if (presentation === "none") {
      setMounted(false);
      return;
    }

    // The `settle` exit is the one that does not run on the sheet's own clock
    // ([B05]): it is a handoff to the card's Z2 row, and the row is arriving on
    // the IMPOSER's settle duration because the card's fold is one of that
    // settle's crossings. Two clocks would mean the panel and the edge landing
    // at two different moments, which is the whole of what this presentation is
    // for. `readSettleMs` resolves `--tugx-imposer-settle-duration` off the
    // panel, so an override anywhere up the tree retimes this with everything
    // else it retimes; the animator applies `--tug-timing` once on top, exactly
    // as it does for a token.
    //
    // Measured against the crossing that is already running, when there is
    // one, so the lowering lands with the edge (`settleExitTiming`).
    const settle =
      presentation === "settle" ? settleExitTiming(contentEl) : null;
    const isShade = presentation === "shade";
    const motion =
      isShade && shadeAnchor === "bottom"
        ? SHADE_BOTTOM_MOTION
        : SHEET_PRESENTATION_MOTION[presentation];
    // The shade fades from its resting alpha to transparent as it rolls out, so
    // it dismisses as a fade rather than popping when the DOM unmounts.
    //
    // The `settle` exit runs over the CLOSING portion of the crossing rather
    // than from its first frame: the panel holds still for the opening part
    // — the card's edge is travelling and the Z2 row's own arrival is waiting
    // out the same portion — and then lowers over the closing part, while the
    // row is fading up underneath it. Both faces on screen for a beat is the
    // handoff; a panel that had finished leaving before the row began was a
    // window with neither. The hold is a keyframe at the split rather than a
    // delay, so the group still owns one duration and one finished promise.
    const exitFrames = isShade
      ? withShadeOpacity(motion.exit, readShadeAlpha(contentEl), 0)
      : settle !== null
        ? [
            { ...motion.exit[0], offset: 0 },
            { ...motion.exit[0], offset: settle.split },
            { ...motion.exit[1], offset: 1 },
          ]
        : motion.exit;
    // The scrim fades a beat before the roll finishes (`SHADE_SCRIM_EXIT_MS` <
    // moderate) and eases out fast — so the dimming reads as already gone the
    // instant the panel lands, not cut off at the end. The exit still waits on
    // the (longer) roll before unmounting.
    //
    // The overlays' shared exit (`overlay-motion.ts`): `mounted` goes
    // false when the exit finishes, when it is interrupted, or at its deadline,
    // whichever is first. The deadline is what this effect lacked — a sheet
    // closed in a covered window, whose rAF is suspended, waited on a
    // `finished` that never settled and stayed mounted.
    runOverlayExit({
      duration: settle !== null ? settle.durationMs : OVERLAY_DURATION,
      tracks: [
        { el: contentEl, frames: exitFrames, key: "sheet-content" },
        {
          el: isShade ? shadeScrimRef.current : null,
          frames: [{ opacity: 1 }, { opacity: 0 }],
          key: "shade-scrim",
          duration: SHADE_SCRIM_EXIT_MS,
          easing: "ease-out",
        },
      ],
      finish: () => setMounted(false),
    });
  }, [open, mounted, presentation, shadeAnchor]);

  // Scrim show/hide: raise the host pane's built-in scrim while the
  // sheet is open. The cleanup return guarantees a balanced decrement
  // when the sheet closes (open transitions true→false) and on
  // unmount-while-open (e.g. cross-pane card move with sheet up). The
  // pane-scrim registry's ref-count handles overlapping consumers
  // (multiple sheets, future modal-class surfaces sharing the chrome).
  // No-op fallback when no TugPane ancestor is in scope. [D18]
  useLayoutEffect(() => {
    // The shade owns its own scrim element scoped to its slot —
    // raising the whole-pane scrim would dim the live prompt entry.
    if (!open || presentation === "shade") return;
    paneScrim.show();
    // The `settle` cover's scrim rides the same closing window as its panel
    // ([B07]): the dimming holds through the crossing's opening portion and
    // lowers with the panel rather than dropping on the fold's first frame,
    // which read as the room going bright a beat before anything moved. The
    // registry is a count, so a hide that lands late is still one hide.
    return () => {
      // The panel is read HERE rather than at setup: this effect runs on the
      // commit where `open` goes true, and on that commit the portal is not in
      // the DOM yet — `mounted` is promoted by an effect above and the content
      // renders one commit later, so a ref read at setup is null for the whole
      // of the open and the hold below never runs at all. At cleanup the panel
      // is still mounted (the exit animation owns its teardown), which is
      // exactly when the duration is wanted.
      //
      // And only a CLOSE holds. An unmount-while-open (a card dragged to
      // another pane) takes the panel away in the same frame, so a scrim
      // outliving it would dim a pane with nothing on it: there is no handoff
      // to ride where there is no exit.
      const contentEl = sheetContentRef.current;
      if (
        presentation === "settle" &&
        !openRef.current &&
        contentEl !== null &&
        isTugMotionEnabled()
      ) {
        window.setTimeout(
          () => paneScrim.hide(),
          settleExitTiming(contentEl).holdMs,
        );
        return;
      }
      paneScrim.hide();
    };
  }, [open, paneScrim, presentation]);

  // And raise the host pane itself above its peers for as long as the panel is
  // in the DOM ([B03]). Keyed on `mounted` rather than on `open`, which is the
  // one difference from the scrim above: the scrim drops the instant a close
  // begins, on purpose, but a panel still animating out is still on screen and
  // would spend the whole exit under whichever card the user clicked next.
  //
  // The shade is excluded because it does not paint past its own frame — it is
  // rendered in place at a fraction of its slot, not portaled into the clip —
  // so there is nothing for a peer to occlude.
  useLayoutEffect(() => {
    if (!mounted || presentation === "shade" || paneFrameEl === null) return;
    return raisePaneAbovePeers(paneFrameEl);
  }, [mounted, presentation, paneFrameEl]);

  // Dev warning: aria-labelledby requires a target.
  if (process.env.NODE_ENV !== "production" && !title) {
    console.warn("[TugSheetContent] `title` prop is required for aria-labelledby.");
  }

  // Track trigger element for focus restoration on close.
  const triggerElRef = useRef<Element | null>(null);

  // Close-focus ownership ([engine-owns close-focus]). When the sheet is opened
  // from a keyboard key view (a focus-cycle / Tab stop, e.g. a Z4B chip during
  // cycling), the FOCUS engine owns close-focus: its mode-stack pop restores the
  // ring AND DOM focus to that stop. The sheet then defers — it does NOT refocus
  // its trigger on close (whose `focusin` would clobber the engine's restored
  // keyboard key view, dropping the ring). Decided once at open (in
  // `handleMountAutoFocus`, before the FocusScope steals focus), so it does not
  // depend on the order in which the engine pop and Radix's unmount-autofocus
  // run. A mouse-opened sheet has no keyboard key view → the trigger restore
  // below owns close-focus as before.
  const focusManager = useContext(FocusManagerContext);
  const engineOwnsCloseFocusRef = useRef(false);

  // No anchor applier: the panel's clip is positioned by pure CSS in
  // `tug-sheet.css` (`position: absolute` inside the pane frame). The
  // canvas-tier wrapper, scrim, ResizeObserver, MutationObserver, and
  // window-resize listener are gone — when the pane moves or resizes,
  // the panel follows via the frame's own layout. [D19]

  // Inertness management: `.tug-pane-body` is `inert` while the sheet is
  // open ([L03]/[L06]). The toggle is the shared `usePaneInert` primitive
  // (also used by `ControlBar`); the trigger capture below stays here
  // because focus-restore-on-close is sheet-specific.
  // The `modalScopeSelector` narrows the inert region below the whole pane
  // body (the shade's transcript-only carve-out).
  const paneBody = useMemo(
    () =>
      modalScopeSelector !== undefined
        ? (cardEl?.querySelector(modalScopeSelector) ?? null)
        : paneBodyOf(cardEl ?? null),
    [cardEl, modalScopeSelector],
  );
  // Capture the focused element before the body becomes inert (setting
  // `inert` blurs focus into the body), so close can restore it. Declared
  // before `usePaneInert` so this layout effect runs first.
  useLayoutEffect(() => {
    if (open) triggerElRef.current = document.activeElement;
  }, [open]);
  usePaneInert(shadeModeless ? null : paneBody, open);

  function handleKeyDown(e: React.KeyboardEvent) {
    // Escape is owned by the engine's Escape ladder via the trap's
    // `onEscapeDismiss` (= `requestCancel`); the sheet no longer handles it here.
    // ⌘. stays the force-dismiss chord, chain-routed exactly as before (#non-goals).
    if (isCancelChordEvent(e)) {
      e.preventDefault();
      requestCancel();
    }
  }

  function handleMountAutoFocus(e: Event) {
    // Passive shade: never claim focus on open — the composer below the
    // shade keeps the caret. Stop Radix from focusing the first tabbable.
    if (shadePassive) {
      e.preventDefault();
      return;
    }
    // Decide close-focus ownership now, before the FocusScope moves focus into
    // the sheet (which would change the key view): if a keyboard key view is
    // present, the engine owns the close-focus restore and the sheet defers.
    engineOwnsCloseFocusRef.current =
      focusManager !== null &&
      focusManager.keyView() !== null &&
      focusManager.keyViewIsKeyboard();
    if (onOpenAutoFocus) {
      onOpenAutoFocus(e);
    }
    // Default: allow FocusScope to focus first tabbable element (don't preventDefault).
  }

  function handleUnmountAutoFocus(e: Event) {
    // Passive shade: the composer never lost focus, so there is nothing
    // to restore — leave the caret where it is and stop Radix's trigger refocus.
    if (shadePassive) {
      e.preventDefault();
      return;
    }
    // Relinquish disposition (generalized): the engine's
    // `relinquishFocusMode` (fired by the trap's pop) is the single close-focus
    // authority — it exits the enclosing cycle to its resting destination. The
    // sheet must NOT also restore the opener (the chip), or it would race that
    // landing. Stand down: prevent Radix's default and return without touching
    // focus.
    if (closeDispositionRef.current === "relinquish") {
      e.preventDefault();
      return;
    }
    // The focus engine owns close-focus for keyboard-opened sheets (see
    // `handleMountAutoFocus`): the mode-stack pop restored the engine key view
    // (the originating stop, e.g. a Z4B chip) + its ring. This unmount-autofocus
    // is the surface's authoritative last word on DOM focus, so move DOM focus
    // onto that key view here — `preventDefault` so Radix does not refocus the
    // trigger (whose `focusin` would clobber the keyboard key view), then
    // `focusKeyView()` to land focus on the stop even though Radix blurs the
    // unmounting content to `<body>` during teardown.
    if (engineOwnsCloseFocusRef.current) {
      engineOwnsCloseFocusRef.current = false;
      e.preventDefault();
      focusManager?.focusKeyView();
      return;
    }
    // Mouse-opened sheet: the trigger is (almost always) a button — an
    // engine-routed stop that no longer holds DOM focus. A raw trigger
    // `.focus()` here was a ledgered steal on every mouse-opened close;
    // instead, prevent Radix's own trigger refocus and land the keyboard
    // through the engine (a routed park, or a grant if a text surface owns
    // the restored key view). A trigger that IS a text control gets its
    // focus back through the same routed landing (its responder holds the
    // restored register).
    e.preventDefault();
    focusManager?.focusKeyView();
  }

  // ---- Shade height fraction (ported from TugShade) ----
  //
  // Persisted fraction via tugbank ([L02]); re-renders when any shade
  // sharing the key commits a new height. The drag writes the fraction
  // straight onto the panel's `--tug-shade-frac` custom property ([L06] —
  // zero re-renders while dragging); release persists.
  const getShadeFracSnapshot = useCallback(
    () => (componentStatePreservationKey !== undefined ? readPersistedShadeFrac(componentStatePreservationKey) : null),
    [componentStatePreservationKey],
  );
  const persistedShadeFrac = useSyncExternalStore(
    subscribeShadeHeightDomain,
    getShadeFracSnapshot,
  );
  const shadeFrac = persistedShadeFrac ?? DEFAULT_SHADE_FRAC;

  const handleShadeGrabberPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || componentStatePreservationKey === undefined) return;
      const root = sheetContentRef.current;
      // The shade's containing block is its positioned wrapper (the
      // consumer's slot pane) — the box the height fraction resolves
      // against.
      const slot = root?.offsetParent ?? null;
      if (root === null || slot === null) return;
      event.preventDefault();
      const grabber = event.currentTarget;
      grabber.setPointerCapture(event.pointerId);
      const slotRect = slot.getBoundingClientRect();
      if (slotRect.height <= 0) return;
      let liveFrac = shadeFrac;

      const onMove = (move: PointerEvent): void => {
        liveFrac = clampShadeFrac((move.clientY - slotRect.top) / slotRect.height);
        root.style.setProperty("--tug-shade-frac", String(liveFrac));
      };
      const onUp = (): void => {
        grabber.removeEventListener("pointermove", onMove);
        grabber.removeEventListener("pointerup", onUp);
        grabber.removeEventListener("pointercancel", onUp);
        writePersistedShadeFrac(componentStatePreservationKey, liveFrac);
      };
      grabber.addEventListener("pointermove", onMove);
      grabber.addEventListener("pointerup", onUp);
      grabber.addEventListener("pointercancel", onUp);
    },
    [componentStatePreservationKey, shadeFrac],
  );

  if (!mounted) return null;

  // ---- Shade presentation — rendered in place, no portal ----
  //
  // The consumer mounts this inside a positioned wrapper over the region
  // the shade covers (the Session card's view slot pane). The scrim fills
  // that wrapper only, and `modalScopeSelector` narrows the inert region
  // to match — everything outside (the prompt entry) stays live. The
  // modal machinery is the sheet's own: focus trap, chain-native
  // `cancelDialog` close (Escape / Cmd-.), lifecycle events.
  if (presentation === "shade") {
    return (
      <TugSheetStackingContext.Provider value={true}>
        {shadeModeless ? null : (
          <div
            ref={shadeScrimRef}
            className="tug-sheet-shade-scrim"
            data-slot="tug-sheet-shade-scrim"
          />
        )}
        <FocusScopeRadix.FocusScope
          trapped={false}
          loop
          onMountAutoFocus={handleMountAutoFocus}
          onUnmountAutoFocus={handleUnmountAutoFocus}
        >
          <div
            ref={composedContentRef}
            id={contentId}
            className="tug-sheet-shade"
            role="dialog"
            aria-label={title}
            aria-describedby={description ? descriptionId : undefined}
            data-slot="tug-sheet"
            data-tug-sheet-presentation="shade"
            data-shade-anchor={shadeAnchor}
            data-autosize={shadeAutoSize ? "true" : undefined}
            style={{
              ["--tug-shade-frac" as string]: String(shadeFrac),
              // Auto-size hugs its content; the fixed floor (which keeps the
              // grabber reachable in drag mode) does not apply.
              ...(shadeAutoSize ? {} : { minHeight: `${shadeMinHeight}px` }),
            }}
            onKeyDown={handleKeyDown}
            onMouseDown={suppressButtonFocusShift}
          >
            <ResponderScope>
              {/* The consumer owns the shade's chrome (its BlockStrip
                  header row) and content — the panel is a flex column;
                  the grabber is the only chrome this presentation adds. */}
              <div className="tug-sheet-shade-body">
                <FocusModeScope>{children}</FocusModeScope>
              </div>
            </ResponderScope>
            {/* The drag grabber is dropped in auto-size mode (the content owns
                the height) and when a consumer opts out via `shadeGrabber`
                (a plain, non-resizable shade). */}
            {!shadeAutoSize && shadeGrabber ? (
              <div
                className="tug-sheet-shade-grabber"
                role="separator"
                aria-orientation="horizontal"
                aria-label={grabberLabel}
                data-tug-focus="refuse"
                data-no-activate=""
                onPointerDown={handleShadeGrabberPointerDown}
              >
                <div className="tug-sheet-shade-grabber-handle" />
              </div>
            ) : null}
          </div>
        </FocusScopeRadix.FocusScope>
      </TugSheetStackingContext.Provider>
    );
  }

  return createPortal(
    // Single clip element positioned by CSS inside the pane frame.
    // `overflow: hidden` clips the panel during the
    // `translateY(-100%) → 0` enter animation; `pointer-events: none`
    // makes the empty clip area pass clicks through to the (inert)
    // pane body, while the panel itself absorbs interaction via
    // `pointer-events: auto`. The clip extends below the chrome so
    // a tall panel can paint into the canvas grid without being
    // clipped by the chrome's overflow:hidden.
    <TugSheetStackingContext.Provider value={true}>
      <div
        className="tug-sheet-clip"
        ref={clipRef}
        data-vertical-anchor={bottomAnchorEl !== null ? "bottom" : undefined}
      >
        {/* A sheet is PANE-modal, never app-modal: its modality must not leak
            to other panes ([D15], pane-model). Same-pane modality is enforced
            by `inert` on this pane's `.tug-pane-body` (the card behind is
            unfocusable) — scoped to this pane only. `loop` contains Tab/Shift-Tab
            within the sheet at its ends. We deliberately do NOT set `trapped`:
            Radix's `trapped` installs a DOCUMENT-GLOBAL focusin redirect that
            yanks focus back from anywhere — including OTHER panes — so a sheet
            open in one pane would block focusing a card in another. `loop` +
            `inert` give full pane-modal containment without that leak. */}
        <FocusScopeRadix.FocusScope
          // Radix renders this scope as a real `div` between the clip and the
          // panel, and left as a layout box it is why the panel's
          // `max-height: calc(100% - 24px)` computed to nothing: the
          // percentage resolved against THIS element's `auto` height rather
          // than the clip's. `display: contents` (tug-sheet.css) takes the box
          // out, so the panel is the clip's own flex item and the cap resolves
          // against the clip. The class exists to give that rule something to
          // name — an unclassed `div` selector is what kept this invisible.
          className="tug-sheet-focus-scope"
          trapped={false}
          loop
          onMountAutoFocus={handleMountAutoFocus}
          onUnmountAutoFocus={handleUnmountAutoFocus}
        >
          <TugSheetPanel
            className={className}
            {...rest}
            panelRef={composedContentRef}
            id={contentId}
            title={title}
            icon={icon}
            iconTone={iconTone}
            description={description}
            titleId={titleId}
            descriptionId={descriptionId}
            presentation={presentation}
            size={size}
            resizable={resizable}
            bodyScroll={bodyScroll}
            aspectLockContent={aspectLockContent}
            hideHeader={hideHeader}
            hideHeaderRule={hideHeaderRule}
            onKeyDown={handleKeyDown}
            onMouseDown={suppressButtonFocusShift}
            // The responder scope wraps the header and body, inside the panel
            // box — where it has always been. It is passed in rather than
            // built by the panel so a caller without a chain can leave it out.
            wrapInterior={(interior) => <ResponderScope>{interior}</ResponderScope>}
            trailing={
              /* Drag-resize handles (pane-style edge/corner strips). Absolutely
                 positioned, so they sit outside the flex flow. `data-tug-focus="refuse"`
                 keeps a resize drag from coarsening the key view onto the sheet box
                 — the seeded default button (e.g. Done) keeps its ring + filled
                 promotion across a resize. */
              resizable &&
              (bottomAnchorEl !== null
                ? SHEET_RESIZE_EDGES_BOTTOM
                : SHEET_RESIZE_EDGES_TOP)
                // Aspect-locked resize is width-driven (height follows the
                // aspect), so the pure vertical handle — which only changes
                // height — is dropped; the east/west edges and corners remain.
                .filter(
                  (edge) => !(aspectLockContent && (edge === "s" || edge === "n")),
                )
                .map((edge) => (
                  <div
                    key={edge}
                    className={`tug-sheet-resize tug-sheet-resize-${edge}`}
                    data-edge={edge}
                    data-tug-focus="refuse"
                    onPointerDown={onResizePointerDown(edge)}
                    onPointerMove={onResizePointerMove}
                    onPointerUp={onResizePointerUp}
                  />
                ))
            }
          >
            <FocusModeScope>{children}</FocusModeScope>
          </TugSheetPanel>
        </FocusScopeRadix.FocusScope>
      </div>
    </TugSheetStackingContext.Provider>,
    paneFrameEl ?? deckRootElement(),
  );
}
