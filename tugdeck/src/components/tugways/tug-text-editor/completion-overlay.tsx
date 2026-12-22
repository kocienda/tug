/**
 * The typeahead popup of `TugTextEditor`: the portaled overlay shell that
 * subscribes to the completion state, and the painter that renders and
 * positions its rows. Moved out of `tug-text-editor.tsx` verbatim; the
 * entry imports `CompletionOverlay` and re-exports the pure helpers.
 */

import React, { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { EditorView } from "@codemirror/view";
import { useCanvasOverlay } from "@/lib/use-canvas-overlay";
import { pageZoomFactor } from "@/lib/page-zoom-store";
import { chipMark } from "@/lib/command-atom";
import {
  acceptCompletionAt,
  cancelCompletion,
  getCompletionState,
  navigateCompletion,
  subscribeCompletionState,
} from "../editor-kit/completion-extension";
import { useCompanionPopupBinding } from "../use-companion-popup-binding";
import { useTransientDismissal } from "../use-environment";
import type { TugTextEditorProps } from "../editor-kit/types";

// ---------------------------------------------------------------------------
// Completion overlay (portaled popup shell)
// ---------------------------------------------------------------------------

interface CompletionOverlayProps {
  /** Live `EditorView`. Pre-conditioned on non-null at the call site. */
  view: EditorView;
  /** The editor's host `<div>` ref. Observed by ResizeObserver to re-anchor on host bounds change (sash drag, pane resize). */
  hostRef: React.RefObject<HTMLDivElement | null>;
  /** Live ref to the optional `onTypeaheadChange` callback prop. */
  onTypeaheadChangeRef: React.RefObject<TugTextEditorProps["onTypeaheadChange"]>;
  /** Live ref to the preferred-direction prop. */
  completionDirectionRef: React.RefObject<"up" | "down">;
}

/**
 * `CompletionOverlay` — portaled shell for the typeahead popup.
 *
 * Renders one `<div data-slot="tug-completion-menu">` into
 * `<CanvasOverlayRoot />` via `createPortal` (or `document.body` as
 * fallback when no root is registered, per [D02]). The popup `<div>`
 * is `position: fixed` and `z-index: var(--tug-z-overlay-popup)` so
 * it escapes every pane's `overflow: hidden` and sits visually above
 * the entire pane tree.
 *
 * The popup `<div>` exists in the DOM whenever this component is
 * mounted (i.e., whenever the parent editor has a live view). The
 * painter writes `display: none` when typeahead is inactive and
 * `display: block` when active. We do not conditionally mount the
 * portal on the active boolean because:
 *   - The popup div is DOM-cheap (one empty element).
 *   - Always-mounted means a stable popup ref for the painter; no
 *     gap between "view ready" and "popup div ready" the painter has
 *     to coordinate around.
 *   - Toggling display is what the today's painter already does on
 *     state change; the migration preserves that semantics rather
 *     than introducing a new mount/unmount path.
 *
 * ## Subscriptions
 *
 * Three subscribers, all wired in this component's `useLayoutEffect`:
 *
 *   1. **Paint subscriber** — direct `subscribeCompletionState(view, …)`
 *      callback that runs `paintCompletionPopup(view, popup, direction)`
 *      and forwards to `onTypeaheadChangeRef.current`. Appearance-zone
 *      writes; per [L22] this is direct-DOM, never round-tripped
 *      through React state.
 *
 *   2. **ResizeObserver re-anchor + pane-collapse cancel** — observes
 *      the editor host element. On every observed resize:
 *        - if the host has collapsed to zero size (`offsetHeight === 0`
 *          or `offsetWidth === 0`), the holding pane has collapsed —
 *          dispatch `cancelCompletion(view)` and skip the re-anchor
 *          (no anchor exists when the editor is unrendered);
 *        - otherwise, fire the painter so the popup re-anchors.
 *      Catches sash-drag / pane-resize cases that don't fire window
 *      events and the pane-collapse path that would otherwise leave
 *      the popup orphaned. ([D06] pane-collapse fold-in.)
 *
 *   3. **Companion focus binding** — `useCompanionPopupBinding({
 *      ownerEl: view.contentDOM, onShouldDismiss: () =>
 *      cancelCompletion(view) })`. Observes DOM focus on the editor's
 *      contentDOM. When focus leaves the contentDOM subtree (Radix
 *      mounts a sibling popup and `FocusScope.onMountAutoFocus`
 *      grabs focus into it; the user clicks outside the editor; a
 *      peer card is activated and focus moves to it), dispatches
 *      `cancelCompletion(view)`. Per `tugplan-session-popup-bindings.md`
 *      [D05] (#companion-binding), this signal strict-supersets the
 *      former `cardDidDeactivate` subscription: every dismissal the
 *      old signal triggered, the focus signal also triggers, AND the
 *      focus signal additionally catches the in-card service-popup
 *      case (the "image 5" font-picker bug) that the old signal
 *      missed. The previous deck-manager / `cardDidDeactivate` /
 *      `useCardId` plumbing for this concern is gone.
 *
 * The component itself reads no React state and renders no React
 * children apart from the portaled wrapper — it is structure-zone
 * housekeeping (which DOM exists where) plus the appearance-zone
 * subscribers.
 *
 * Laws: [L02] state observation goes through the per-view subscriber
 *        set the completion-extension already exposes (no React state
 *        copy), [L03] subscriptions and observers register in
 *        `useLayoutEffect` before any user gesture can fire, [L06]
 *        popup body and position are direct DOM writes, [L07] the
 *        `onTypeaheadChange` prop and `direction` prop are read via
 *        refs so a re-render with new identities doesn't re-subscribe,
 *        [L11] `pointerdown` + `acceptCompletionAt` is substrate-internal
 *        (verified across portal detachment in tests/app-test/at0051,
 *        recorded in [D08]), [L22] high-frequency repaints are
 *        direct-DOM not React-state, [L23] typeahead state lives in
 *        CM6's `StateField` and survives this migration trivially.
 */
export function CompletionOverlay({
  view,
  hostRef,
  onTypeaheadChangeRef,
  completionDirectionRef,
}: CompletionOverlayProps): React.ReactElement {
  const overlayRoot = useCanvasOverlay();
  const popupRef = useRef<HTMLDivElement | null>(null);

  // Companion focus binding per `tugplan-session-popup-bindings.md` [D05]
  // (#companion-binding). The hook observes DOM focus on the editor's
  // contentDOM and dispatches `cancelCompletion(view)` when focus
  // leaves the subtree — strict-supersets the former
  // `observeCardDidDeactivate` subscription per [L23] and additionally
  // catches the in-card service-popup case (image 5 bug). The hook is
  // tolerant of `view.contentDOM` not being attached yet (no-op until
  // a non-null element is supplied). Listeners install at the document
  // level in `useLayoutEffect` per [L03], ride past in-subtree focus
  // transitions via a microtask defer, and tear down on unmount.
  useCompanionPopupBinding({
    ownerEl: view.contentDOM,
    onShouldDismiss: () => cancelCompletion(view),
  });

  // The shared dismissal contract: the card deactivating, moving or folding,
  // the app resigning each cancel the completion session. A card move is the
  // moment the deck has finished moving the card, which is what strands this
  // portaled (`position: fixed`) popup at its old coordinates.
  // `cancelCompletion` is a no-op with no session active, so the contract
  // stands for the overlay's lifetime.
  //
  // Unlike the menus and popovers, the list does NOT close on chain traffic.
  // The user is typing in the editor under it, and typing is dispatching: an
  // editing chord (Ctrl-W, Option-B), Undo and Select All all reach the
  // chain's observers. The list closed only on a pane gesture before the
  // shared contract, and the contract named the four moments above and no
  // others; whatever an edit does to the session is the completion state's
  // own to decide. Escape stays the completion keymap's, which closes the
  // session and consumes the key.
  useTransientDismissal({
    open: true,
    close: () => cancelCompletion(view),
    dismissOnChainActivity: false,
  });

  useLayoutEffect(() => {
    const popup = popupRef.current;
    if (popup === null) return;

    // Initial paint: covers the case where the typeahead state was
    // already active when this overlay mounted (e.g., a state
    // restoration that landed an active session in the field).
    paintCompletionPopup(view, popup, completionDirectionRef.current);

    // Paint subscriber — fires on every typeahead-state change.
    // The completion-extension's per-view subscriber set is exactly
    // the right granularity: state changes only flip the snapshot
    // identity on real changes (the field's `update` reducer
    // returns `value` unchanged for non-events), so we only repaint
    // when something actually changed.
    //
    // Tab-consumption is advertised to the focus engine by the
    // focus-driven `tabConsumeMarker` extension (see `buildExtensions`),
    // not here: a focused editor owns Tab whether the popup is open, the
    // inline ghost is showing, or neither (a plain Tab indents). Gating
    // the marker on popup state — as this effect used to — stole Tab from
    // the inline ghost and from plain editing.
    const unsubscribe = subscribeCompletionState(view, () => {
      paintCompletionPopup(view, popup, completionDirectionRef.current);
      const snap = getCompletionState(view);
      onTypeaheadChangeRef.current?.(
        snap.active,
        snap.filtered,
        snap.selectedIndex,
      );
    });

    // ResizeObserver re-anchor + pane-collapse cancel. Pane sash drags
    // do NOT fire window resize/scroll, but they DO change the editor
    // host's bounding rect. Without this, the popup goes stale at its
    // last computed viewport coords. The observer also handles full
    // window resize (the host's rect changes when the viewport does).
    // Coalescing is built into ResizeObserver — no manual rAF/throttle
    // needed unless profiling shows jank.
    //
    // Pane-collapse branch ([D06] fold-in): when the holding pane
    // collapses, the host's `offsetHeight` (or `offsetWidth`) drops to
    // zero. Re-anchoring would dereference a null `coordsAtPos` against
    // an unrendered editor; cancel instead so the popup vanishes
    // alongside the editor. `cancelCompletion` is a no-op when the
    // typeahead session is inactive, so the cancel is safe to fire
    // on the initial observer notification.
    let resizeObserver: ResizeObserver | null = null;
    const host = hostRef.current;
    if (host !== null && typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        if (host.offsetHeight === 0 || host.offsetWidth === 0) {
          cancelCompletion(view);
          return;
        }
        // Re-paint goes through the painter's own
        // `view.requestMeasure` so the read happens in the legal
        // layout-read phase. We do not re-paint if the popup is
        // hidden — the painter early-returns on inactive state.
        paintCompletionPopup(view, popup, completionDirectionRef.current);
      });
      resizeObserver.observe(host);
    }

    return () => {
      unsubscribe();
      resizeObserver?.disconnect();
    };
    // `view` is the externally-changing input; the refs are stable
    // for the component's lifetime by construction. Re-running on
    // view change is correct (a new view means we must re-subscribe
    // against its plugin instance). The companion-focus binding is
    // hoisted into its own `useCompanionPopupBinding` call above and
    // owns its listener lifecycle independently of this effect.
  }, [view, hostRef, onTypeaheadChangeRef, completionDirectionRef]);

  // Render the popup div via portal. Always rendered while the
  // overlay is mounted; visibility is controlled by the painter.
  return createPortal(
    <div
      ref={popupRef}
      data-slot="tug-completion-menu"
      className="tug-completion-menu"
      // Refuse focus-chain promotion: a pointerdown on a completion item
      // must NOT promote the enclosing `deck-canvas` responder, or
      // click-to-accept would steal first-responder from the editor and
      // the accepted atom would land nowhere. The canvas overlay root the
      // menu portals into no longer carries a blanket refuse (it was
      // disambiguated away in `f9a1b5714`), so the menu marks itself —
      // `isFocusRefusing` matches via `.closest()`, covering every item.
      // Pointer events still fire (the accept handler runs); only the
      // capture-phase responder promotion is short-circuited.
      data-tug-focus="refuse"
      style={{
        position: "fixed",
        // `pointer-events: auto` re-enables clicks on this child of
        // the canvas overlay root (which has `pointer-events: none`).
        pointerEvents: "auto",
        // Hidden by default; the painter writes `display: block` on
        // active typeahead state.
        display: "none",
      }}
    />,
    overlayRoot,
  );
}

// ---------------------------------------------------------------------------
// Completion popup painter
// ---------------------------------------------------------------------------

/** Padding between the trigger anchor and the popup. */
const POPUP_GAP = 4;

/** Inset from each viewport edge, so the popup never sits flush. */
const POPUP_VIEWPORT_MARGIN = 8;

/**
 * Pure position-math function. Inputs are viewport-relative; outputs
 * are viewport-relative `top` / `left` for `position: fixed`. Exported
 * for unit tests; the painter inlines the call inside CM6's measure
 * phase.
 *
 * Auto-flip rule:
 *   - `direction = "down"`: open downward iff the space below the
 *     anchor is at least the popup's height OR is at least as much
 *     as the space above.
 *   - `direction = "up"`: open upward iff the space above is at
 *     least the popup's height; otherwise fall back to whichever
 *     side has more room.
 *
 * Horizontal: clamp `anchorCoords.left` so the popup never spills off
 * the viewport. The popup's natural left edge is the trigger char's
 * left edge; the clamp bounds it to `[POPUP_VIEWPORT_MARGIN,
 * viewportWidth - popupWidth - POPUP_VIEWPORT_MARGIN]`.
 *
 * Returns `null` for `top`/`left` when the popup should hide
 * (`anchorCoords` is null — caller maps off-screen).
 */
export interface ComputeCompletionPositionInput {
  anchorCoords: { left: number; top: number; bottom: number } | null;
  popupWidth: number;
  popupHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  direction: "up" | "down";
}

export interface ComputeCompletionPositionOutput {
  /** Top edge in viewport coords, or `null` if anchorCoords was null. */
  top: number | null;
  /** Left edge in viewport coords, or `null` if anchorCoords was null. */
  left: number | null;
  /** Whether the popup opens downward (`true`) or upward (`false`). */
  opensDown: boolean;
}

export function computeCompletionPosition(
  input: ComputeCompletionPositionInput,
): ComputeCompletionPositionOutput {
  const {
    anchorCoords,
    popupWidth,
    popupHeight,
    viewportWidth,
    viewportHeight,
    direction,
  } = input;
  if (anchorCoords === null) {
    return { top: null, left: null, opensDown: direction === "down" };
  }
  // Horizontal clamp. If popup is wider than the viewport (degenerate
  // case), `min` will be greater than `max` after the subtraction;
  // clamp to `POPUP_VIEWPORT_MARGIN` in that case so the popup at
  // least starts at the safe-margin edge rather than off-screen.
  const minLeft = POPUP_VIEWPORT_MARGIN;
  const maxLeft = Math.max(
    POPUP_VIEWPORT_MARGIN,
    viewportWidth - popupWidth - POPUP_VIEWPORT_MARGIN,
  );
  const left = Math.max(minLeft, Math.min(anchorCoords.left, maxLeft));

  // Vertical: pick down vs. up based on the requested `direction`
  // hint plus available viewport space. `direction === "down"` is
  // the default for an editor whose prompt sits in the page's
  // bottom area (typeahead floats above the line); `direction ===
  // "up"` is for editors near the top.
  const spaceAbove = anchorCoords.top - POPUP_VIEWPORT_MARGIN;
  const spaceBelow = viewportHeight - anchorCoords.bottom - POPUP_VIEWPORT_MARGIN;
  const useDown =
    direction === "down"
      ? spaceBelow >= popupHeight || spaceBelow >= spaceAbove
      : spaceAbove < popupHeight && spaceBelow > spaceAbove;

  let top: number;
  if (useDown) {
    top = anchorCoords.bottom + POPUP_GAP;
  } else {
    top = anchorCoords.top - POPUP_GAP - popupHeight;
  }
  return { top, left, opensDown: useDown };
}

/**
 * The mark a completion row wears before its label: the one its atom's chip
 * leads with, for the two kinds whose chip is a pill. A session row gets the
 * dot and a commit row the ring, so a row reads as the chip it will become;
 * a file or command row is told apart by its label alone and gets none.
 */
export function completionRowMark(atomType: string): "dot" | "ring" | null {
  const mark = chipMark(atomType);
  return mark === "dot" || mark === "ring" ? mark : null;
}

/**
 * Repaint the typeahead popup against `popup` (a `<div>` portaled to
 * the canvas overlay root). Called whenever the typeahead state
 * changes via the per-view subscription installed in
 * `CompletionOverlay`.
 *
 * Hides the popup when typeahead is inactive or the filtered list
 * is empty. Otherwise rebuilds the popup body if the items changed,
 * reuses existing DOM nodes when only the selected index moved, and
 * — via a deferred `view.requestMeasure` — positions the popup at
 * the trigger character using viewport-relative coords (the popup
 * is `position: fixed` inside the canvas overlay root).
 *
 * Why the deferred positioning: the painter may be called from a CM6
 * `ViewPlugin.update` listener, which fires DURING CM6's update
 * cycle. Calling `view.coordsAtPos` synchronously from there throws
 * "Reading the editor layout isn't allowed during an update" — CM6
 * catches the throw, logs it, and deactivates the plugin. Once the
 * plugin is deactivated, no further state changes are observed:
 * the popup gets stuck at its last position and stops responding to
 * keyboard navigation. Routing the read+write through
 * `requestMeasure` schedules them in CM6's regular measure phase
 * where layout reads are legal.
 */
function paintCompletionPopup(
  view: EditorView,
  popup: HTMLDivElement | null,
  direction: "up" | "down",
): void {
  if (popup === null) return;
  const state = getCompletionState(view);
  if (!state.active || state.filtered.length === 0) {
    popup.style.display = "none";
    return;
  }
  // ---- Item rendering (synchronous, no DOM measurement needed) ----
  const items = popup.querySelectorAll(".tug-completion-menu-item");
  let same = items.length === state.filtered.length;
  // The provider's hint line, if it has one for this query. It is the last
  // child, after every row, so a row's index is still its child index.
  const hint = state.provider?.hint?.(state.query) ?? null;
  if ((popup.querySelector(".tug-completion-menu-hint")?.textContent ?? null) !== hint) {
    same = false;
  }
  if (same) {
    for (let k = 0; k < state.filtered.length; k++) {
      const label = items[k]?.querySelector(".tug-completion-menu-label");
      const mark = items[k]?.querySelector(".tug-completion-menu-mark");
      if (
        label?.textContent !== state.filtered[k]!.label ||
        (mark?.getAttribute("data-mark") ?? null) !== completionRowMark(state.filtered[k]!.atom.type)
      ) {
        same = false;
        break;
      }
    }
  }
  if (same) {
    items.forEach((el, k) => {
      el.className = "tug-completion-menu-item"
        + (k === state.selectedIndex ? " tug-completion-menu-item-selected" : "");
    });
    popup.style.display = "block";
    revealCompletionRow(popup, items[state.selectedIndex] as HTMLElement | undefined);
  } else {
    popup.style.display = "block";
    popup.innerHTML = "";
    state.filtered.forEach((item, i) => {
      const div = document.createElement("div");
      div.setAttribute("data-atom-type", item.atom.type);
      div.className = "tug-completion-menu-item"
        + (i === state.selectedIndex ? " tug-completion-menu-item-selected" : "");
      const label = document.createElement("span");
      label.className = "tug-completion-menu-label";
      // The name in an element of its own, so a path can truncate at its
      // start while its text keeps its order (tug-completion-menu.css).
      const text = document.createElement("span");
      text.className = "tug-completion-menu-text";
      label.appendChild(text);
      if (item.matches && item.matches.length > 0) {
        let pos = 0;
        for (const [start, end] of item.matches) {
          if (start > pos) {
            text.appendChild(document.createTextNode(item.label.slice(pos, start)));
          }
          const mark = document.createElement("span");
          mark.className = "tug-completion-match";
          mark.textContent = item.label.slice(start, end);
          text.appendChild(mark);
          pos = end;
        }
        if (pos < item.label.length) {
          text.appendChild(document.createTextNode(item.label.slice(pos)));
        }
      } else {
        text.textContent = item.label;
      }
      // The kind mark sits inside the label's box, ahead of its text, so the
      // label column's tab-stop holds and the description still lines up. It
      // has no text of its own: the label reads the same to the row check
      // above and to assistive technology.
      const markKind = completionRowMark(item.atom.type);
      if (markKind !== null) {
        const mark = document.createElement("span");
        mark.className = "tug-completion-menu-mark";
        mark.setAttribute("data-mark", markKind);
        mark.setAttribute("aria-hidden", "true");
        label.prepend(mark);
      }
      div.appendChild(label);
      // Second column: the command's one-line description, muted and capped
      // at two lines (see tug-completion-menu.css). Omitted when the item
      // carries none, so the row stays label-only.
      if (item.description) {
        const desc = document.createElement("span");
        desc.className = "tug-completion-menu-desc";
        desc.textContent = item.description;
        div.appendChild(desc);
      }
      div.addEventListener("pointermove", (e) => {
        // Move the keyboard selection to the hovered item — but only on a
        // REAL mouse move. Arrow-key navigation scrolls the list (to keep the
        // selected row visible), and scrolling content under a stationary
        // cursor fires `pointermove` with no actual movement; acting on those
        // would let the mouse position hijack the keyboard selection (the
        // selection jumping "with a mind of its own", worst under key-repeat).
        // Compare client coords against the last real move, stored on the
        // popup so every item shares one cursor history.
        const px = String(e.clientX);
        const py = String(e.clientY);
        if (popup.dataset.lastPx === px && popup.dataset.lastPy === py) return;
        popup.dataset.lastPx = px;
        popup.dataset.lastPy = py;
        navigateCompletionByIndex(view, i);
      });
      div.addEventListener("pointerdown", (e) => {
        // Don't let the click steal focus from the editor — the
        // accept transaction below moves the caret deliberately.
        // Confirmed cross-portal-detachment in tests/app-test/at0051.
        e.preventDefault();
        acceptCompletionAt(view, i);
      });
      popup.appendChild(div);
    });
    if (hint !== null) {
      const hintLine = document.createElement("div");
      hintLine.className = "tug-completion-menu-hint";
      hintLine.textContent = hint;
      popup.appendChild(hintLine);
    }
    revealCompletionRow(
      popup,
      popup.children[state.selectedIndex] as HTMLElement | undefined,
    );
  }

  // ---- Deferred positioning ----
  // Read coordsAtPos + popup width/height in the measure phase
  // (where layout reads are legal), then write the position styles
  // in the same phase's write step. The `key` field coalesces
  // multiple repaints in the same frame down to a single measurement.
  view.requestMeasure({
    key: "tug-text-editor-completion-position",
    read(): {
      anchorCoords: { left: number; top: number; bottom: number } | null;
      popupWidth: number;
      popupHeight: number;
      viewportWidth: number;
      viewportHeight: number;
    } | null {
      if (popup === null) return null;
      // The popup sits in the canvas overlay root, inside the zoomed deck,
      // so it is placed in layout px: the caret's viewport coords and the
      // window are divided by the zoom; `offset*` already are layout.
      const f = pageZoomFactor();
      const coords = view.coordsAtPos(state.anchorOffset);
      const anchorCoords =
        coords === null
          ? null
          : { left: coords.left / f, top: coords.top / f, bottom: coords.bottom / f };
      return {
        anchorCoords,
        popupWidth: popup.offsetWidth,
        popupHeight: popup.offsetHeight,
        viewportWidth: window.innerWidth / f,
        viewportHeight: window.innerHeight / f,
      };
    },
    write(measured) {
      if (measured === null || popup === null) return;
      const { anchorCoords, popupWidth, popupHeight, viewportWidth, viewportHeight } =
        measured;
      const result = computeCompletionPosition({
        anchorCoords,
        popupWidth,
        popupHeight,
        viewportWidth,
        viewportHeight,
        direction,
      });
      if (result.top === null || result.left === null) {
        popup.style.display = "none";
        return;
      }
      popup.style.left = `${result.left}px`;
      popup.style.top = `${result.top}px`;
      // `bottom` is unused in the viewport-relative model — clear any
      // stale value left from a prior in-host-positioned mount, even
      // though that path no longer exists.
      popup.style.right = "";
      popup.style.bottom = "";
    },
  });
}

/**
 * Scroll the popup — and only the popup — so `row` is inside its scrollport.
 *
 * Never `scrollIntoView`: that walks every scrollable ancestor on both axes,
 * and a popup painted wider than the card (or before the deferred measure
 * clamps it into the viewport) dragged the whole card's content sideways out
 * of view. The popup is the one scroller this list owns, so the reveal is a
 * minimal vertical `scrollTop` write on it. [L06]
 */
function revealCompletionRow(popup: HTMLDivElement, row: HTMLElement | undefined): void {
  if (row === undefined) return;
  const top = row.offsetTop;
  const bottom = top + row.offsetHeight;
  if (top < popup.scrollTop) {
    popup.scrollTop = top;
  } else if (bottom > popup.scrollTop + popup.clientHeight) {
    popup.scrollTop = bottom - popup.clientHeight;
  }
}

/** Navigate to a specific item by index — used by the popup's hover handler. */
function navigateCompletionByIndex(view: EditorView, index: number): void {
  const state = getCompletionState(view);
  if (!state.active) return;
  if (index === state.selectedIndex) return;
  navigateCompletion(view, { to: index });
}
