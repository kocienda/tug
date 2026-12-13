/**
 * Selection save and restore for `TugTextEditor`: the enclosing card's id,
 * the mirror-paint hooks registered with the card, and the window blur,
 * focus and pointerdown listeners that keep the caret across an app
 * deactivate. Moved out of the component verbatim and called from it in the
 * same place, so its hooks run in the order they always have.
 */

import React, {
  useLayoutEffect,
  useRef,
} from "react";
import { EditorSelection } from "@codemirror/state";
import {
  EditorView,
} from "@codemirror/view";
import {
  holdSelectionThroughFocus,
  paintMirrorAsActive as paintMirrorAsActiveImpl,
  paintMirrorAsInactive as paintMirrorAsInactiveImpl,
} from "./state-preservation";
import { deckTrace } from "@/deck-trace";
import { getCardDeck } from "@/lib/deck-store-registry";
import { selectionGuard } from "../selection-guard";
import { useCardId } from "../use-card-state-preservation";
export interface SelectionPreservationArgs {
  hostRef: React.RefObject<HTMLDivElement | null>;
  viewRef: React.RefObject<EditorView | null>;
  suppressCardEngineHooks: boolean;
}

export function useSelectionPreservation({
  hostRef,
  viewRef,
  suppressCardEngineHooks,
}: SelectionPreservationArgs) {
  // Enclosing card's id from `CardStatePreservationContext`. Null
  // when this editor is rendered outside a `CardHost` (storybook,
  // unit test). Held in a ref so the mount effect's buffered-
  // restore branch can publish through `selectionGuard` with the
  // card's identity at fire time per [L07] (cross-pane moves
  // preserve cardId in practice, but the ref keeps the contract
  // safe under any future identity-semantics change).
  const cardId = useCardId();
  const cardIdRef = useRef(cardId);
  useLayoutEffect(() => {
    cardIdRef.current = cardId;
  }, [cardId]);

  // Phase E.11 Step 2 — engine-hook registration channel (additive).
  //
  // Register `paintMirrorAsActive` / `paintMirrorAsInactive` hooks
  // with the deck-manager-store so Step 3's `applyBagFocus`
  // dispatcher can invoke them when `bag.focus.kind === "engine"`.
  // The hooks read `viewRef.current` live at fire time per [L07] —
  // identity-stable across re-renders and across CodeMirror's
  // StrictMode mount/cleanup/mount cycle.
  //
  // Registration runs in `useLayoutEffect` keyed on `[cardId]` so
  // it's complete before any framework event that could invoke
  // the hook fires ([L03]). When no `cardId` is present
  // (standalone use outside a `CardStatePreservationContext`), we
  // skip — the imperative-API surface above still allows ad-hoc
  // callers to drive `paintMirrorAsActive` directly.
  //
  // The store registration notifies Phase E.11 Step 4's late-mount
  // subscriber chain (`subscribeEngineHooksChange`) so CardHost's
  // cold-boot RESTORE effect re-fires when a late-mounting engine
  // (dev's editor after `feedsReady`) registers. This wiring
  // exists today but is dead at Step 2 (no consumer); Step 3 wires
  // the dispatcher to invoke through this channel.
  useLayoutEffect(() => {
    if (cardId === null || suppressCardEngineHooks) return;
    const store = getCardDeck();
    if (store === null) return;
    const unregister = store.registerEngineHooks(cardId, {
      paintMirrorAsActive: () => {
        const view = viewRef.current;
        if (view === null) return;
        deckTrace.record({
          kind: "engine-paint-mirror-active",
          cardId,
          caller: "via-engine-hook",
        });
        paintMirrorAsActiveImpl(view);
      },
      paintMirrorAsInactive: () => {
        const view = viewRef.current;
        if (view === null) return;
        deckTrace.record({
          kind: "engine-paint-mirror-inactive",
          cardId,
        });
        paintMirrorAsInactiveImpl(view, (range) => {
          selectionGuard.updateCardDomSelection(cardId, range);
        });
      },
    });
    return unregister;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, [cardId, suppressCardEngineHooks]);

  // Preserve caret / selection across an app deactivate → reactivate
  // (cmd-tab away and back). When the OS returns key focus to the
  // window, WebKit re-focuses the still-active `cm-content` and places
  // its own caret — collapsing the user's selection BEFORE the
  // framework's reactivation focus claim (`paintMirrorAsActive`) runs.
  // That claim passes no saved selection on the cmd-tab path (it trusts
  // the live `view.state.selection`, which is now collapsed), so the
  // selection is lost.
  //
  // This is the one transition the card-level deactivate/activate
  // cascade does not cover: on cmd-tab the card never hides and never
  // relinquishes DOM focus, so no `paintMirrorAsInactive` snapshot is
  // taken. We bridge it at the window level — snapshot the live
  // selection on `blur` (the editor is still `document.activeElement`
  // then) and re-assert it on `focus`, after the framework's focus
  // claim and the browser's focus-caret have both landed. The rAF
  // backstop covers an async `selectionchange` that re-collapses after
  // the synchronous pass, and the hold the active paint uses carries the
  // range through WebKit's own caret placement for the refocus, which
  // lands as a later `selectionchange` collapsed at 0. [L24] selection
  // lives in CM's `EditorState.selection`; we read and re-write it there,
  // never in React state. [L23] no `scrollIntoView`, so the scroll offset
  // survives the round trip.
  //
  // The same pair fires when the host moves first responder off a card's
  // web view and back (a body page's `window` blurs and refocuses with
  // the editor still its active element), and WebKit re-places the caret
  // at 0 on the way back just as it does for cmd-tab.
  //
  // "Holds focus" is read as the editor being the page's active element,
  // never `view.hasFocus`: that also asks `document.hasFocus()`, which
  // is already false while `blur` is dispatched, so a blur read through
  // it saved nothing and the bridge never restored.
  // The selection the window-focus bridge below re-asserts when this page's
  // window regains focus: the one the editor held as the window blurred,
  // or the one `focusKeepingSelection` wrote while it was blurred.
  const windowBlurSelectionRef = useRef<{ from: number; to: number } | null>(null);
  // Whether this page's window is blurred, and whether a press landed in
  // the editor since it blurred — the press that decides the caret.
  const windowBlurredRef = useRef(false);
  const pressedWhileBlurredRef = useRef(false);
  useLayoutEffect(() => {
    if (typeof window === "undefined") return;
    const holdsFocus = (view: EditorView): boolean => view.root.activeElement === view.contentDOM;
    const restore = (target: { from: number; to: number }): void => {
      const view = viewRef.current;
      // Only restore into the editor that actually regained focus —
      // a window-focus that lands elsewhere must not pull the caret
      // back here or steal focus.
      if (view === null || !holdsFocus(view)) return;
      const len = view.state.doc.length;
      const from = Math.min(target.from, len);
      const to = Math.min(target.to, len);
      const live = view.state.selection.main;
      if (live.from === from && live.to === to) return;
      view.dispatch({ selection: EditorSelection.range(from, to) });
    };
    const onWindowBlur = (): void => {
      windowBlurredRef.current = true;
      pressedWhileBlurredRef.current = false;
      const view = viewRef.current;
      // Only the focused editor owns a selection worth preserving.
      if (view === null || !holdsFocus(view)) {
        windowBlurSelectionRef.current = null;
        return;
      }
      const sel = view.state.selection.main;
      windowBlurSelectionRef.current = { from: sel.from, to: sel.to };
    };
    const onWindowFocus = (): void => {
      windowBlurredRef.current = false;
      const pressed = pressedWhileBlurredRef.current;
      pressedWhileBlurredRef.current = false;
      const target = windowBlurSelectionRef.current;
      windowBlurSelectionRef.current = null;
      if (target === null || pressed) return;
      // Synchronous pass (the framework's window-`focus` listener is
      // registered first, so its `view.focus()` has already run by
      // now) avoids a visible collapse; the rAF pass is the backstop.
      restore(target);
      requestAnimationFrame(() => restore(target));
      const view = viewRef.current;
      if (view !== null && holdsFocus(view)) {
        const len = view.state.doc.length;
        holdSelectionThroughFocus(view, { start: Math.min(target.from, len), end: Math.min(target.to, len) });
      }
    };
    // A press into the editor while the window is blurred is the user
    // aiming the caret: the click that activates an inactive card lands in
    // its page first (CM places the caret under it), and the window's
    // `focus` follows when the host moves first responder to that page.
    // Restoring the saved range then would put the caret back where it was
    // before the click, so a press inside the editor's host cancels it.
    const onPointerDown = (event: PointerEvent): void => {
      if (!windowBlurredRef.current) return;
      const host = hostRef.current;
      if (host !== null && event.target instanceof Node && host.contains(event.target)) {
        pressedWhileBlurredRef.current = true;
      }
    };
    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("focus", onWindowFocus);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("focus", onWindowFocus);
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, []);
  return { cardIdRef, windowBlurSelectionRef };
}

export type SelectionPreservation = ReturnType<typeof useSelectionPreservation>;
