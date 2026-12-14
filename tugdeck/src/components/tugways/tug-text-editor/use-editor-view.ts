/**
 * The lifecycle of `TugTextEditor`'s `EditorView`: built in a layout effect
 * from the extensions and the live prop refs, restored from a buffered or
 * Fast Refresh snapshot, and destroyed on cleanup. Moved out of the
 * component verbatim and called from it in the same place, so it runs in the
 * order it always has.
 */

import React, {
  useLayoutEffect,
} from "react";
import { EditorState } from "@codemirror/state";
import {
  EditorView,
} from "@codemirror/view";
import { sessionNameStore } from "@/lib/session-name-store";
import { subscribeThemeChange } from "@/theme-tokens";
import {
  regenerateAtomsEffect,
} from "../editor-kit/atom-decoration";
import { captureEditState } from "../editor-kit/keymap";
import {
  paintMirrorAsInactive as paintMirrorAsInactiveImpl,
  restoreEditState,
} from "./state-preservation";
import type { PendingEditRestore } from "./state-preservation";
import { buildExtensions, writeRowHeight } from "./extensions";
import type { EditorImperativeHandle } from "./use-editor-imperative-handle";
import type { EditorPropRefs } from "./use-editor-prop-refs";
import type { SelectionPreservation } from "./use-selection-preservation";
import { deckTrace } from "@/deck-trace";
import { selectionGuard } from "../selection-guard";
import type {
  TugTextEditingState,
} from "@/lib/tug-text-types";
export type EditorViewArgs = Pick<
  EditorPropRefs,
  | "argumentHintRefreshRef"
  | "argumentHintResolverRef"
  | "atomPathRootsRef"
  | "attachmentBytesStoreRef"
  | "completionProvidersRef"
  | "disabledRef"
  | "dropHandlerRef"
  | "extensionsRef"
  | "highlightActiveLineGutterRef"
  | "inlineCommandMatcherRef"
  | "lineNumbersRef"
  | "lineWrapRef"
  | "onAttachmentErrorRef"
  | "onJotDropRef"
  | "onPastedOriginsRef"
  | "pastedCommandResolverRef"
  | "placeholderRef"
  | "softTabsRef"
  | "tabMovesFocusRef"
  | "tabSizeRef"
> & {
  cardIdRef: SelectionPreservation["cardIdRef"];
  fastRefreshSnapshotRef: React.RefObject<TugTextEditingState | null>;
  hostRef: React.RefObject<HTMLDivElement | null>;
  keymapConfigRef: EditorImperativeHandle["keymapConfigRef"];
  pendingRestoreRef: React.RefObject<PendingEditRestore | null>;
  setView: React.Dispatch<React.SetStateAction<EditorView | null>>;
  viewRef: React.RefObject<EditorView | null>;
};

export function useEditorView({
  argumentHintRefreshRef,
  argumentHintResolverRef,
  atomPathRootsRef,
  attachmentBytesStoreRef,
  completionProvidersRef,
  disabledRef,
  dropHandlerRef,
  extensionsRef,
  highlightActiveLineGutterRef,
  inlineCommandMatcherRef,
  lineNumbersRef,
  lineWrapRef,
  onAttachmentErrorRef,
  onJotDropRef,
  onPastedOriginsRef,
  pastedCommandResolverRef,
  placeholderRef,
  softTabsRef,
  tabMovesFocusRef,
  tabSizeRef,
  cardIdRef,
  fastRefreshSnapshotRef,
  hostRef,
  keymapConfigRef,
  pendingRestoreRef,
  setView,
  viewRef,
}: EditorViewArgs): void {
  // Mount the EditorView. Cleanup destroys it; re-mount creates
  // a fresh one. See module docstring for the StrictMode rationale [L03].
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (host === null) return;

    // Read the latest prop snapshot for the Compartment-wrapped
    // extensions. The mount effect runs once per StrictMode pass and
    // captures these values; subsequent prop changes flow through
    // the dedicated `useLayoutEffect` reconfigure passes below.
    const initialPlaceholder = placeholderRef.current;
    const initialLineWrap = lineWrapRef.current;
    const initialLineNumbers = lineNumbersRef.current;
    const initialSoftTabs = softTabsRef.current;
    const initialTabSize = tabSizeRef.current;
    const initialHighlightActiveLineGutter = highlightActiveLineGutterRef.current;
    const initialDisabled = disabledRef.current;
    const initialTabMovesFocus = tabMovesFocusRef.current;

    const state = EditorState.create({
      doc: "",
      extensions: buildExtensions(
        host,
        () => keymapConfigRef.current,
        () => completionProvidersRef.current,
        () => dropHandlerRef.current,
        () => attachmentBytesStoreRef.current,
        () => atomPathRootsRef.current?.() ?? null,
        () => (value: string) => argumentHintResolverRef.current(value),
        () => argumentHintRefreshRef.current,
        () => (query: string) => inlineCommandMatcherRef.current(query),
        () => pastedCommandResolverRef.current,
        (message) => onAttachmentErrorRef.current(message),
        (origins) => onPastedOriginsRef.current?.(origins),
        () => onJotDropRef.current?.(),
        {
          placeholder: initialPlaceholder,
          lineWrap: initialLineWrap,
          lineNumbers: initialLineNumbers,
          softTabs: initialSoftTabs,
          tabSize: initialTabSize,
          highlightActiveLineGutter: initialHighlightActiveLineGutter,
          disabled: initialDisabled,
          tabMovesFocus: initialTabMovesFocus,
        },
        extensionsRef.current,
      ),
    });
    const view = new EditorView({
      state,
      parent: host,
    });
    viewRef.current = view;
    // Seed the row-height variable from the first measure. `rowHeightVar`
    // keeps it current from there, but a field with a min-height in rows
    // needs the figure at mount — before any update has run — or it opens
    // against the CSS fallback.
    view.requestMeasure({
      read: (v) => v,
      write: (_measured, v) => {
        writeRowHeight(v);
      },
    });
    // Promote the view to React state so the sibling
    // <CompletionOverlay /> can mount and subscribe. The state
    // change runs in the same commit as the mount effect; the
    // overlay's own useLayoutEffect runs on the subsequent commit
    // with the live view.
    setView(view);

    // Atom chips bake their colors at construction time (`tug-atom-img.ts`
    // resolves token values via `getTokenValue` at the moment the
    // `<img>` is built). When the application theme changes, those
    // colors are stale, so we dispatch a `regenerateAtomsEffect` to
    // force every widget to be reconstructed [D05]. Subscription is
    // direct DOM observation per [L22] — no React state round-trip.
    const onThemeChange = (): void => {
      view.dispatch({ effects: regenerateAtomsEffect.of(null) });
    };
    const unsubscribeTheme = subscribeThemeChange(onThemeChange);

    // A session chip draws the session's DISPLAY title ([D141]), which is the
    // user's own name once they have set one — and a bake cannot subscribe to
    // the store that holds it. So a `/rename` comes in the same door
    // a theme switch does: regenerate, and every chip re-bakes against the
    // name the store now holds. Without this an editor holding a session atom
    // would sit showing the callsign of a session that has since been named,
    // which is a resting lie about what the session is called.
    //
    // The name store only. A callsign is minted before any atom of it can
    // exist, so the tag store cannot change a chip's text out from under it —
    // and subscribing to it would regenerate every chip in every editor on
    // every session spawn.
    const unsubscribeNames = sessionNameStore.subscribe(() => {
      view.dispatch({ effects: regenerateAtomsEffect.of(null) });
    });

    // Typeahead popup wiring lives in <CompletionOverlay /> below.
    // The overlay subscribes to subscribeCompletionState(view, ...)
    // in its own useLayoutEffect once `view` (this state) becomes
    // non-null, and owns the popup DOM under a portal into
    // <CanvasOverlayRoot />. The host element here no longer
    // contains the popup div.

    // Emit `engine-ready` for harness tests that gate on the
    // EditorView being constructed inside this card. Mirrors the
    // matching emit site in `tug-prompt-input.tsx`. The cardId is
    // read from the ref so a stand-alone TugTextEditor (no enclosing
    // CardHost) is silent — there's no card to associate the
    // event with.
    const readyCardId = cardIdRef.current;
    if (readyCardId !== null) {
      deckTrace.record({
        kind: "engine-ready",
        cardId: readyCardId,
        engine: "tug-text-editor",
      });
    }

    // Replay any onRestore payload that fired before this mount
    // effect ran. React fires child effects before parent
    // effects, so the `TugTextEditorStatePreservation` child's
    // registration may have dispatched onRestore one tick before
    // the EditorView was constructed. The hook stashed the
    // payload on `pendingRestoreRef`; we apply it now through
    // the appropriate channel, then clear the ref. [L23].
    //
    // Phase E.11 Step 4h — for the `isActive` branch, the replay
    // is `restoreEditState` ONLY. The framework's `applyBagFocus`
    // dispatcher (via CardHost's late-mount retry on
    // `subscribeEngineHooksChange`) owns the focus claim; the
    // engine no longer auto-paints itself active in replay.
    // `restoreEditState` is engine-internal state restore
    // (document content, atoms, selection, scroll) — a different
    // axis from the focus claim — and stays. For the inactive
    // branch, `paintMirrorAsInactive` continues to publish the
    // selection range through `selectionGuard`, which is also a
    // non-focus axis.
    const pending = pendingRestoreRef.current;
    if (pending !== null) {
      const { state: bufferedState, isActive } = pending;
      restoreEditState(view, bufferedState);
      const replayId = cardIdRef.current;
      if (isActive) {
        // Engine focus claim deferred to the framework's
        // `applyBagFocus` retry path. No autonomous paint here.
        void replayId;
      } else {
        if (replayId !== null) {
          deckTrace.record({
            kind: "engine-paint-mirror-inactive",
            cardId: replayId,
          });
        }
        paintMirrorAsInactiveImpl(view, (range) => {
          const id = cardIdRef.current;
          if (id !== null) {
            selectionGuard.updateCardDomSelection(id, range);
          }
        }, bufferedState);
      }
      pendingRestoreRef.current = null;
    } else if (fastRefreshSnapshotRef.current !== null) {
      // No framework-driven restore is pending, but our own
      // mount-effect cleanup just ran (Fast Refresh same-instance
      // effect re-run pattern) and stashed the live state. Replay
      // it through `restoreEditState` — same path the framework's
      // `onRestore` would use, just sourced from our local ref
      // instead of `bag.content`.
      //
      // The cardId-stable framework path skips this branch
      // because `pendingRestoreRef` would have been populated by
      // CardHost's onRestore dispatch on a true remount; it isn't
      // populated here precisely BECAUSE the framework couldn't
      // see this transition (Fast Refresh's effect re-run within
      // a preserved component instance).
      const snapshot = fastRefreshSnapshotRef.current;
      restoreEditState(view, snapshot);
      fastRefreshSnapshotRef.current = null;
    }

    return () => {
      // Capture the live state before destroying the view, so a
      // Fast Refresh same-instance effect re-run can replay it on
      // the next mount-effect body fire. See the
      // `fastRefreshSnapshotRef` declaration above for why this
      // path exists.
      //
      // Guarded on `view.contentDOM.isConnected` so we only
      // capture when there is actually a live DOM-attached view
      // (StrictMode mount → unmount → mount in dev, for example,
      // tears down the view between the two mounts; the second
      // mount would observe the snapshot from the first cleanup
      // and replay an empty-document state, which is a no-op).
      if (view.contentDOM.isConnected) {
        try {
          fastRefreshSnapshotRef.current = captureEditState(view);
        } catch {
          // Capture is best-effort; if anything goes wrong, fall
          // through to the framework bag path on the next true
          // remount.
          fastRefreshSnapshotRef.current = null;
        }
      }
      // Drop the card's last-published Range from selectionGuard
      // so the inactive-selection highlight doesn't linger over
      // DOM nodes that are about to unmount. Mirrors the
      // `tug-prompt-input` cleanup. [L23].
      // eslint-disable-next-line react-hooks/exhaustive-deps -- the card id is read live at teardown, because it is the id this cleanup must clear
      const id = cardIdRef.current;
      if (id !== null) {
        selectionGuard.updateCardDomSelection(id, null);
      }
      unsubscribeTheme();
      unsubscribeNames();
      view.destroy();
      viewRef.current = null;
      // Clear the React state so <CompletionOverlay /> unmounts
      // its portal in the next commit and any internal subscription
      // is torn down via its effect cleanup.
      setView(null);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `setView` is a state setter and the refs are the component's own `useRef`s, passed in; this array is the component's, unchanged
  }, []);
}
