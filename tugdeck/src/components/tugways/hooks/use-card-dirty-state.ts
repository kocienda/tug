/**
 * use-card-dirty-state.ts — host-side hook that owns a card's
 * dirty-bit + debounced auto-save pipeline, plus the scroll and
 * `selectionchange` listeners that feed it.
 *
 * Returns a stable `markDirty` callback the harness hands to
 * `CardDirtyContext`. Card content calls `markDirty()` on every
 * semantic edit (via `useCardDirty`). The hook additionally listens for
 * scroll and within-card `selectionchange` events on the host pane's
 * content element and calls `markDirty()` itself — user-visible state
 * that is not routed through the content component still becomes part of
 * the debounced save.
 *
 * The save callback is supplied as a ref so the debounced timer reads
 * the latest save closure at fire time [L07]. The harness writes
 * `saveRef.current` fresh every render so no stale captures can survive
 * a re-render.
 *
 * The scroll listener uses `{ passive: true }` since the handler never
 * calls `preventDefault`. The `selectionchange` listener is registered
 * on `document` (the only surface that dispatches `selectionchange` for
 * the current cross-browser API) and filters by
 * `contentEl.contains(anchorNode)` so only within-card selection
 * changes mark the card dirty. A pause in which only the selection moved
 * saves as `"caret"`: the caret is captured and the axes that read
 * layout across the card are forwarded from the previous bag. Scroll and
 * `input`/`change` mark the card fully dirty, and a scroll inside the card
 * (which does not bubble) makes the next save a full one.
 *
 * [L06] (debounce timer is a ref, not React state),
 * [L07] (saveRef read at fire time),
 * [L23] (the debounced save is the mechanism that preserves scroll
 * and selection across re-mount).
 *
 * @module components/tugways/hooks/use-card-dirty-state
 */

import { useCallback, useEffect, useRef } from "react";

import type { SaveCallbackSource } from "@/deck-trace";

// 250ms here + the 250ms card-state flush debounce in deck-manager keeps
// the worst-case edit→durable window at ~0.5s, bounding what a crash or
// force-quit (no saveState RPC, no beforeunload in WKWebView) can lose.
// [L23]
const AUTO_SAVE_DEBOUNCE_MS = 250;

/**
 * ONE document-level `selectionchange` listener shared by every card.
 * `selectionchange` fires on every caret move anywhere in the app —
 * with a listener per card, a fast typist paid O(open cards) handler
 * invocations per keystroke. The shared listener resolves the single
 * selection anchor once and walks UP from it — `closest` over the
 * `data-tug-dirty-scope` mark each registered content element carries —
 * instead of asking every card whether it contains the anchor.
 */
const selectionSubscribers = new Map<HTMLElement, () => void>();
let selectionListenerInstalled = false;

function handleDocumentSelectionChange(): void {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;
  const anchor = sel.anchorNode;
  if (anchor === null) return;
  const anchorEl =
    anchor instanceof Element ? anchor : anchor.parentElement;
  if (anchorEl === null) return;
  const scope = anchorEl.closest<HTMLElement>("[data-tug-dirty-scope]");
  if (scope === null) return;
  selectionSubscribers.get(scope)?.();
}

function subscribeSelectionChange(
  contentEl: HTMLElement,
  markDirty: () => void,
): () => void {
  selectionSubscribers.set(contentEl, markDirty);
  contentEl.setAttribute("data-tug-dirty-scope", "");
  if (!selectionListenerInstalled) {
    selectionListenerInstalled = true;
    document.addEventListener(
      "selectionchange",
      handleDocumentSelectionChange,
    );
  }
  return () => {
    selectionSubscribers.delete(contentEl);
    contentEl.removeAttribute("data-tug-dirty-scope");
    if (selectionSubscribers.size === 0 && selectionListenerInstalled) {
      selectionListenerInstalled = false;
      document.removeEventListener(
        "selectionchange",
        handleDocumentSelectionChange,
      );
    }
  };
}

export interface UseCardDirtyStateArgs {
  hostContentEl: HTMLDivElement | null;
  saveRef: React.RefObject<(source?: SaveCallbackSource) => void>;
}

export function useCardDirtyState(args: UseCardDirtyStateArgs): () => void {
  const { hostContentEl, saveRef } = args;

  const autoSaveTimerRef = useRef<number | null>(null);
  // Whether anything but the selection changed since the last save. A
  // pause in which only the caret moved saves as `"caret"`, which captures
  // the selection and forwards the layout-reading axes; a scroll or an
  // edit anywhere in the pause makes it a full capture.
  const fullPendingRef = useRef(false);

  const schedule = useCallback(() => {
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      const full = fullPendingRef.current;
      fullPendingRef.current = false;
      saveRef.current(full ? undefined : "caret");
    }, AUTO_SAVE_DEBOUNCE_MS);
  }, [saveRef]);

  const markDirty = useCallback(() => {
    fullPendingRef.current = true;
    schedule();
  }, [schedule]);

  const markCaretDirty = useCallback(() => {
    schedule();
  }, [schedule]);

  useEffect(() => {
    const contentEl = hostContentEl;
    if (!contentEl) return;

    const handleScroll = () => markDirty();
    contentEl.addEventListener("scroll", handleScroll, { passive: true });
    // A scroll inside the card — a transcript, a list, any keyed region —
    // does not bubble to the content element, and nothing schedules a save
    // for it. The save that comes next for another reason captured it while
    // every pause read every axis; now that a caret pause forwards the region
    // scrolls, the scroll has to say so. Capture sees every descendant's
    // scroll, and the flag only makes the next save a full one: it schedules
    // nothing, so scrolling a transcript writes no more than it did.
    const handleInnerScroll = () => {
      fullPendingRef.current = true;
    };
    contentEl.addEventListener("scroll", handleInnerScroll, { capture: true, passive: true });
    // An edit in a form control is what makes its value worth capturing.
    // `selectionchange` used to stand in for it, since typing in a field
    // moves its caret; now that a caret move saves the caret alone, the
    // edit says so itself. `input` and `change` bubble to the content
    // element from every control in the card.
    const handleEdit = () => markDirty();
    contentEl.addEventListener("input", handleEdit, { passive: true });
    contentEl.addEventListener("change", handleEdit, { passive: true });

    const unsubscribeSelection = subscribeSelectionChange(
      contentEl,
      markCaretDirty,
    );

    return () => {
      contentEl.removeEventListener("scroll", handleScroll);
      contentEl.removeEventListener("scroll", handleInnerScroll, { capture: true });
      contentEl.removeEventListener("input", handleEdit);
      contentEl.removeEventListener("change", handleEdit);
      unsubscribeSelection();
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [hostContentEl, markDirty, markCaretDirty]);

  return markDirty;
}
