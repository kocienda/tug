/**
 * The right-click context menu of `TugTextEditor`: the selection adapter the
 * surface menu reads, the annotation menu, and the contextmenu listener.
 * Moved out of the component verbatim and called from it in the same place,
 * so its hooks run in the order they always have.
 */

import React, {
  useCallback,
  useLayoutEffect,
  useRef,
} from "react";
import {
  EditorView,
} from "@codemirror/view";
import { createCMSelectionAdapter } from "../editor-kit/selection-adapter";
import type { TextSelectionAdapter } from "../text-selection-adapter";
import { useTextSurfaceContextMenu } from "../use-text-surface-context-menu";
import { useAnnotationMenu } from "../use-annotation-menu";
export interface EditorContextMenuArgs {
  hostRef: React.RefObject<HTMLDivElement | null>;
  view: EditorView | null;
  viewRef: React.RefObject<EditorView | null>;
}

export function useEditorContextMenu({ hostRef, view, viewRef }: EditorContextMenuArgs) {
  // ---------------------------------------------------------------
  // Right-click context menu
  // ---------------------------------------------------------------
  //
  // Mirrors `tug-prompt-input`'s context-menu wiring so the two
  // substrates produce identical UX. The menu itself
  // (`TugEditorContextMenu`) is portaled — its only React state is
  // mount/unmount via the `open` prop. We carry the open lifecycle
  // here as `menuState | null` (component-scoped local data per
  // L06's zone partition), the menu's own internal positioning runs
  // via `useLayoutEffect` + DOM writes inside the menu, and item
  // disabled flags flow through render as data.
  //
  // Pre-right-click selection capture:
  // CM6 wraps a contentEditable; WebKit's "smart click" expands the
  // selection at right-click before our `contextmenu` handler runs.
  // CM6 observes the resulting DOM `selectionchange` and dispatches
  // a transaction, so reading `view.state.selection` in the
  // contextmenu handler would observe the post-expansion state and
  // misreport `hasSelection`. We capture the live selection at
  // pointerdown (button === 2) — which fires before the browser's
  // mousedown default — and dispatch a CM6 transaction in the
  // contextmenu handler to restore it. Whatever WebKit did between
  // pointerdown and contextmenu is undone via the same chain CM6
  // uses for any other selection mutation.

  // The CM6 adapter is held in a ref so the surface listeners and
  // the responder-action handlers all read the same instance. The
  // adapter closes over `viewRef.current` at construction; we
  // refresh it whenever the view identity changes (substrate
  // remount, view recreation).
  const cmAdapterRef = useRef<TextSelectionAdapter | null>(null);
  useLayoutEffect(() => {
    cmAdapterRef.current = view !== null ? createCMSelectionAdapter(view) : null;
  }, [view]);

  // The entity half of this editor's menu. No `codeSessionStore`, and that
  // is the honest answer rather than an omission: this editor IS the
  // prompt, so an Insert into Prompt over an atom already sitting in it
  // would offer to put a thing where it already is. The hook drops the
  // item when no store is given.
  const annotation = useAnnotationMenu({ originRef: hostRef });

  // The context menu offers spelling guesses only where one can land.
  const canCorrectSpelling = useCallback((): boolean => {
    const live = viewRef.current;
    return live !== null && !live.state.readOnly;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, []);

  const {
    onContextMenu: onContextMenuOpen,
    menu: contextMenu,
  } = useTextSurfaceContextMenu({
    adapterRef: cmAdapterRef,
    // The entity items come from the registry, keyed off the annotation
    // `AtomWidget.toDOM` stamped on the chip — so a right-click on a file
    // atom in the composer offers what a right-click on a file path in the
    // transcript offers, and neither surface states the list.
    extraEntries: annotation.extraEntries,
    hideStandardItems: annotation.hideStandardItems,
    wholeEntityTarget: annotation.wholeEntityTarget,
    canCorrectSpelling,
  });

  // Attach the contextmenu listener only when the click lands inside the
  // editor's own contentDOM — clicks on host padding fall through to the
  // browser's native menu. The selection clobber itself is stopped by the CM6
  // `domEventHandlers.mousedown` in buildExtensions (CM6's own pointer
  // selection), so no mousedown wiring is needed here.
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (host === null) return;
    const handleContextMenu = (e: MouseEvent) => {
      const v = viewRef.current;
      if (v === null) return;
      if (!v.dom.contains(e.target as Node)) return;
      onContextMenuOpen(e);
    };
    host.addEventListener("contextmenu", handleContextMenu);
    return () => {
      host.removeEventListener("contextmenu", handleContextMenu);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, [onContextMenuOpen]);
  return { annotation, contextMenu };
}

export type EditorContextMenu = ReturnType<typeof useEditorContextMenu>;
