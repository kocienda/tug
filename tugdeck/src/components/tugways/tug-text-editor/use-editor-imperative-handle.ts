/**
 * The live keymap configuration of `TugTextEditor` and the imperative handle
 * it exposes through `ref`. Moved out of the component verbatim and called
 * from it in the same place, so its hooks run in the order they always have.
 */

import React, {
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from "react";
import { EditorSelection } from "@codemirror/state";
import {
  EditorView,
} from "@codemirror/view";
import type { AtomSegment } from "@/lib/tug-atom-img";
import {
  insertAtomAtSelection,
} from "../editor-kit/atom-decoration";
import {
  revealCaret,
} from "../editor-kit/caret-layer";
import { captureEditState } from "../editor-kit/keymap";
import type { TugTextEditorKeymapConfig } from "../editor-kit/keymap";
import {
  acceptCompletionAt,
  cancelCompletion,
  completionPopupIsInteractive,
  getCompletionState,
} from "../editor-kit/completion-extension";
import {
  holdSelectionThroughFocus,
  paintMirrorAsActive as paintMirrorAsActiveImpl,
  paintMirrorAsInactive as paintMirrorAsInactiveImpl,
  restoreEditState,
} from "./state-preservation";
import {
  noopSubmit,
} from "./compartments";
import type {
  TugTextEditorHandle,
  TugTextEditorProps,
} from "../editor-kit/types";
import type { SelectionPreservation } from "./use-selection-preservation";
import { deckTrace } from "@/deck-trace";
import { useResponderChain } from "../responder-chain-provider";
import type {
  TugTextEditingState,
} from "@/lib/tug-text-types";
type Props = TugTextEditorProps;

export interface EditorImperativeHandleArgs {
  ref: React.ForwardedRef<TugTextEditorHandle>;
  defaultButtonOwnsReturn: NonNullable<Props["defaultButtonOwnsReturn"]>;
  deferToDefaultButton: NonNullable<Props["deferToDefaultButton"]>;
  historyProvider: Props["historyProvider"];
  numpadEnterAction: NonNullable<Props["numpadEnterAction"]>;
  onSubmit: Props["onSubmit"];
  returnAction: NonNullable<Props["returnAction"]>;
  cardIdRef: SelectionPreservation["cardIdRef"];
  windowBlurSelectionRef: SelectionPreservation["windowBlurSelectionRef"];
  responderChainManager: ReturnType<typeof useResponderChain>;
  responderId: string;
  viewRef: React.RefObject<EditorView | null>;
}

export function useEditorImperativeHandle({
  ref,
  defaultButtonOwnsReturn,
  deferToDefaultButton,
  historyProvider,
  numpadEnterAction,
  onSubmit,
  returnAction,
  cardIdRef,
  windowBlurSelectionRef,
  responderChainManager,
  responderId,
  viewRef,
}: EditorImperativeHandleArgs) {
  // Live keymap config. The extension's keydown handler reads
  // `keymapConfigRef.current` via the thunk passed to
  // `tugTextEditorKeymap`, so prop changes take effect on the next
  // keystroke without rebuilding any extension. Initialised with
  // a no-op submit; the layout-effect below installs the real
  // values before any user input can land [L03, L07].
  // Default-button defer: when the responder chain has a button
  // pushed (typically a dialog's primary action), a `submit` Enter
  // inside the editor activates that button instead of the
  // editor's own onSubmit. Reads through a closure over the live
  // manager so a dialog mounted later than the editor still wins.
  const peekDefaultButton = useCallback((): HTMLButtonElement | null => {
    if (!deferToDefaultButton) return null;
    const manager = responderChainManager;
    if (!manager) return null;
    // Scope the defer to this editor's own surface. The stack is
    // process-global, but a `Return` in THIS editor may only press a button
    // on the card it lives in, or one belonging to no card at all (a
    // pane-level sheet). See `peekDefaultButtonForOrigin` — a pane-wide peek
    // routinely returned a button on a card that was not even on screen.
    return manager.peekDefaultButtonForOrigin(viewRef.current?.dom ?? null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, [responderChainManager, deferToDefaultButton]);
  // Whether a surface above this editor holds Return. A thunk over
  // the live prop, read at keystroke time through the config ref below, so a
  // shade that opens after this editor mounted is seen by the very next key.
  const ownsReturn = useCallback(
    (): boolean => defaultButtonOwnsReturn,
    [defaultButtonOwnsReturn],
  );
  const keymapConfigRef = useRef<TugTextEditorKeymapConfig>({
    returnAction,
    numpadEnterAction,
    onSubmit: noopSubmit,
    historyProvider: null,
    peekDefaultButton,
    defaultButtonOwnsReturn: ownsReturn,
  });

  // Mirror the live policy props into the keymap config ref. Runs
  // synchronously in `useLayoutEffect` so the ref is up-to-date
  // before any subsequent keystroke can fire [L03].
  useLayoutEffect(() => {
    keymapConfigRef.current = {
      returnAction,
      numpadEnterAction,
      onSubmit: onSubmit ?? noopSubmit,
      historyProvider: historyProvider ?? null,
      peekDefaultButton,
      defaultButtonOwnsReturn: ownsReturn,
    };
  }, [
    returnAction,
    numpadEnterAction,
    onSubmit,
    historyProvider,
    peekDefaultButton,
    ownsReturn,
  ]);

  // Expose the imperative handle. The closure reads `viewRef.current`
  // at call time so consumers see the live view across StrictMode's
  // mount/unmount/mount cycle [L07].
  useImperativeHandle(ref, () => ({
    view() {
      return viewRef.current;
    },
    acceptActiveCompletion(): boolean {
      const view = viewRef.current;
      if (view === null) return false;
      const state = getCompletionState(view);
      if (
        !completionPopupIsInteractive({
          active: state.active,
          itemCount: state.filtered.length,
        })
      ) {
        return false;
      }
      acceptCompletionAt(view);
      return true;
    },
    cancelActiveCompletion(): boolean {
      const view = viewRef.current;
      if (view === null) return false;
      const state = getCompletionState(view);
      if (
        !completionPopupIsInteractive({
          active: state.active,
          itemCount: state.filtered.length,
        })
      ) {
        return false;
      }
      cancelCompletion(view);
      return true;
    },
    insertAtom(segment: AtomSegment) {
      const view = viewRef.current;
      if (view === null) return;
      insertAtomAtSelection(view, segment);
    },
    clear() {
      const view = viewRef.current;
      if (view === null) return;
      clearEditor(view);
    },
    focus() {
      // Route focus through the chain primitive when available:
      // `manager.focusResponder(responderId)` promotes the editor
      // to first responder AND invokes the responder's registered
      // `focus` callback (line below in `useOptionalResponder`),
      // which lands DOM focus on `viewRef.current?.focus()`. Going
      // through the chain keeps first-responder state in sync with
      // DOM focus, runs the focus-theft gate, and emits a chain
      // log for the transition — none of which a direct
      // `view.focus()` call would do. [L11]
      //
      // Fallback to direct `view.focus()` outside a
      // `ResponderChainProvider` (standalone harness, unit tests)
      // where the manager is null — same behavior the editor had
      // before this handle routed through the chain.
      if (responderChainManager !== null) {
        responderChainManager.focusResponder(responderId);
        return;
      }
      const view = viewRef.current;
      if (view === null) return;
      view.focus();
    },
    focusKeepingSelection() {
      const view = viewRef.current;
      if (view === null) return;
      const main = view.state.selection.main;
      const held = { start: main.anchor, end: main.head };
      // The same grant `focus()` makes, through the chain when there is one.
      if (responderChainManager !== null) {
        responderChainManager.focusResponder(responderId);
      } else {
        view.focus();
      }
      const live = view.state.selection.main;
      if (live.anchor !== held.start || live.head !== held.end) {
        view.dispatch({ selection: EditorSelection.range(held.start, held.end) });
      }
      holdSelectionThroughFocus(view, held);
      // A window that is not focused yet will be, when the host moves
      // first responder to this page; the bridge restores this range then,
      // never the stale one it saved when the window blurred.
      if (!view.contentDOM.ownerDocument.hasFocus()) {
        windowBlurSelectionRef.current = { from: main.from, to: main.to };
      }
    },
    revealCaret() {
      const view = viewRef.current;
      if (view === null) return;
      revealCaret(view);
    },
    blur() {
      const view = viewRef.current;
      if (view === null) return;
      if (view.hasFocus) view.contentDOM.blur();
    },
    captureState(): TugTextEditingState {
      const view = viewRef.current;
      if (view === null) return { text: "", atoms: [], selection: null };
      return captureEditState(view);
    },
    restoreState(state: TugTextEditingState, opts?: { addToHistory?: boolean }) {
      const view = viewRef.current;
      if (view === null) return;
      restoreEditState(view, state, opts);
    },
    paintMirrorAsActive(state?: TugTextEditingState) {
      const view = viewRef.current;
      if (view === null) return;
      const id = cardIdRef.current;
      if (id !== null) {
        deckTrace.record({
          kind: "engine-paint-mirror-active",
          cardId: id,
          caller: "imperative-api",
        });
      }
      paintMirrorAsActiveImpl(view, state);
    },
    paintMirrorAsInactive(
      publish: (range: Range | null) => void,
      state?: TugTextEditingState,
    ) {
      const view = viewRef.current;
      if (view === null) return;
      const id = cardIdRef.current;
      if (id !== null) {
        deckTrace.record({
          kind: "engine-paint-mirror-inactive",
          cardId: id,
        });
      }
      paintMirrorAsInactiveImpl(view, publish, state);
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }), [responderId, responderChainManager]);
  return { keymapConfigRef };
}

export type EditorImperativeHandle = ReturnType<typeof useEditorImperativeHandle>;

/**
 * Replace the entire document with the empty string and collapse the
 * caret to offset 0. Atom decorations track document changes (the
 * range mapping in the StateField drops widgets whose covering
 * character is deleted), so the U+FFFC characters and their
 * decorations vanish in the same transaction.
 */
function clearEditor(view: EditorView): void {
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: "" },
    selection: EditorSelection.cursor(0),
    userEvent: "delete.tug-clear",
  });
}
