/**
 * The responder-chain actions `TugTextEditor` answers — select all, undo,
 * redo, the clipboard, the text transforms, submit and the editing motions —
 * and the responder that registers them. Moved out of the component verbatim
 * and called from it in the same place, so its hooks run in the order they
 * always have.
 */

import React, {
  useCallback,
} from "react";
import { EditorState } from "@codemirror/state";
import type { TransactionSpec } from "@codemirror/state";
import {
  EditorView,
} from "@codemirror/view";
import {
  cursorGroupBackward,
  cursorGroupForward,
  deleteGroupBackward,
  deleteLineBoundaryBackward,
  redo,
  redoDepth,
  selectAll,
  undo,
  undoDepth,
} from "@codemirror/commands";
import { quoteMarkdown, stripMarkdown } from "@/lib/paste-transforms";
import { increaseQuoteLevelSpec, decreaseQuoteLevelSpec, stripQuotesSpec } from "../editor-kit/editor-quote-lines";
import { educateQuotesSpec, straightenQuotesSpec } from "../editor-kit/editor-smart-quotes";
import { zapGremlinsSpec } from "../editor-kit/editor-gremlins";
import {
  hasBlockComment,
  hasLineComment,
  toggleBlockCommentSpec,
  toggleLineCommentSpec,
} from "../editor-kit/editor-comments";
import { addLineBreaksSpec, removeLineBreaksSpec, softWrapBreaks } from "../editor-kit/editor-line-breaks";
import {
  hasNativeClipboardBridge,
  readClipboardViaNative,
  writeClipboardViaNative,
} from "@/lib/tug-native-clipboard";
import {
  getAtomsInRange,
} from "../editor-kit/atom-decoration";
import {
  insertSidecar,
  parseClipboardSidecar,
  serializeClipboard,
  tryInsertLeadingCommandPaste,
} from "../editor-kit/clipboard-filters";
import type { EditorContextMenu } from "./use-editor-context-menu";
import type { EditorImperativeHandle } from "./use-editor-imperative-handle";
import type { EditorPropRefs } from "./use-editor-prop-refs";
import { useOptionalResponder } from "../use-responder";
import type { ActionEvent, ActionHandler, ActionHandlerResult } from "../responder-chain";
import { correctedText, isSpellingCorrection } from "@/lib/spelling-guesses";
import { SPELLING_MEMORY_HANDLERS } from "../spelling-actions";
import { TUG_ACTIONS, type TugAction } from "../action-vocabulary";
export interface EditorActionsArgs {
  annotation: EditorContextMenu["annotation"];
  attachmentBytesStoreRef: EditorPropRefs["attachmentBytesStoreRef"];
  onPastedOriginsRef: EditorPropRefs["onPastedOriginsRef"];
  pastedCommandResolverRef: EditorPropRefs["pastedCommandResolverRef"];
  keymapConfigRef: EditorImperativeHandle["keymapConfigRef"];
  responderId: string;
  viewRef: React.RefObject<EditorView | null>;
}

export function useEditorActions({
  annotation,
  attachmentBytesStoreRef,
  onPastedOriginsRef,
  pastedCommandResolverRef,
  keymapConfigRef,
  responderId,
  viewRef,
}: EditorActionsArgs) {
  // ---------------------------------------------------------------
  // Responder-chain action handlers
  // ---------------------------------------------------------------
  //
  // The app installs a document-level capture-phase keydown listener
  // (`responder-chain-provider.tsx`) that maps Cmd-A / Cmd-C / Cmd-X
  // / Cmd-V / Cmd-Z / Cmd-Shift-Z to action names and dispatches them
  // through the responder chain. Every matched binding calls
  // `event.preventDefault()` BEFORE dispatching, so the editor MUST
  // register handlers — otherwise the suppressed default leaves the
  // keystrokes inert (CM6's own keymap never runs because
  // `event.defaultPrevented` is already true at runHandlers time).
  //
  // All handlers are read live by `useOptionalResponder` through an
  // options ref proxy, so the closures here can capture `viewRef`
  // safely; the handlers run with the latest view at dispatch time
  // [L07]. Each handler returns either `void` (sync-only) or a
  // `() => void` continuation. The keyboard-shortcut path runs
  // continuations immediately; the context-menu path defers them
  // past the activation blink. Mirrors `tug-prompt-input`'s pattern
  // exactly so the two substrates produce identical UX from the
  // chain's perspective.

  const handleSelectAll = useCallback((): ActionHandlerResult => {
    return () => {
      const view = viewRef.current;
      if (view === null) return;
      view.focus();
      selectAll(view);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, []);

  const handleUndo = useCallback((): ActionHandlerResult => {
    return () => {
      const view = viewRef.current;
      if (view === null) return;
      view.focus();
      undo(view);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, []);

  const handleRedo = useCallback((): ActionHandlerResult => {
    return () => {
      const view = viewRef.current;
      if (view === null) return;
      view.focus();
      redo(view);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, []);

  // Write the current selection to the system clipboard through the
  // native bridge: the plain-text fallback on `.string` (for external
  // apps) plus the atom sidecar — including any image bytes — on the
  // Tug-private `dev.tugapp.prompt-atoms` pasteboard type. This is the
  // robust Tug-to-Tug copy path; it never touches the DOM copy event,
  // so WebKit's pasteboard normalization (which swallows custom MIME
  // types and sanitizes HTML) can't strip the atom data. Returns true
  // when the write was handled natively (including an empty-selection
  // no-op), false when the bridge is unavailable so the caller falls
  // back to `execCommand("copy")`.
  const writeSelectionToNativeClipboard = useCallback((): boolean => {
    const view = viewRef.current;
    if (view === null) return false;
    const { from, to } = view.state.selection.main;
    if (from === to) return true; // nothing selected — handled (no-op)
    const text = view.state.doc.sliceString(from, to);
    const atoms = getAtomsInRange(view.state, from, to);
    const store = attachmentBytesStoreRef.current;
    const getBytes = store !== null ? (id: string) => store.get(id) : undefined;
    const payload = serializeClipboard(text, atoms, from, getBytes);
    return writeClipboardViaNative(
      payload.sidecar !== null ? payload.fallback : payload.text,
      payload.sidecar !== null ? JSON.stringify(payload.sidecar) : "",
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, []);

  // Copy: inside Tug.app, write the whole selection natively (above).
  // Outside it, focus + execCommand("copy") fires a copy event on the
  // contentDOM that `clipboardExt` (registered in `buildExtensions`)
  // intercepts, writing the plain-text + atom-sidecar payload and
  // calling preventDefault. Sync-only — nothing to defer past the menu
  // blink.
  const handleCopy = useCallback((): ActionHandlerResult => {
    const view = viewRef.current;
    if (view === null) return;
    view.focus();
    if (hasNativeClipboardBridge() && writeSelectionToNativeClipboard()) {
      return;
    }
    document.execCommand("copy");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, [writeSelectionToNativeClipboard]);

  // Cut: write the selection (native bridge, or sync `execCommand`
  // fallback so the selection stays painted during a context-menu
  // activation blink — matches `tug-prompt-input`'s split). The
  // continuation deletes the selection through a CM6 transaction so
  // undo / redo see one atomic edit.
  const handleCut = useCallback((): ActionHandlerResult => {
    const view = viewRef.current;
    if (view === null) return;
    view.focus();
    if (!(hasNativeClipboardBridge() && writeSelectionToNativeClipboard())) {
      document.execCommand("copy");
    }
    return () => {
      const live = viewRef.current;
      if (live === null) return;
      const { from, to } = live.state.selection.main;
      if (from === to) return;
      live.dispatch({
        changes: { from, to, insert: "" },
        selection: { anchor: from },
        userEvent: "delete.cut",
      });
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, [writeSelectionToNativeClipboard]);

  // Delete: remove the selection without touching the clipboard. Same
  // transaction shape as cut's continuation, minus the copy, so undo sees
  // one atomic edit. A collapsed selection is a no-op — Delete acts on a
  // selection, and `validateAction` dims the menu item when there isn't
  // one. Deferred into a continuation like cut's, so a context-menu
  // activation keeps the selection painted through the blink.
  const handleDelete = useCallback((): ActionHandlerResult => {
    const view = viewRef.current;
    if (view === null) return;
    view.focus();
    return () => {
      const live = viewRef.current;
      if (live === null) return;
      const { from, to } = live.state.selection.main;
      if (from === to) return;
      live.dispatch({
        changes: { from, to, insert: "" },
        selection: { anchor: from },
        userEvent: "delete.selection",
      });
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, []);

  // Paste: prefer the native bridge (Tug.app WKWebView) — Safari's
  // permission popup fires for both `navigator.clipboard.*` and
  // `document.execCommand("paste")`, so the only popup-free read
  // path is to delegate to Swift. Outside Tug.app, fall back to
  // execCommand("paste") which fires a paste event on contentDOM
  // that our `clipboardExt` decodes (atom sidecar or plain text).
  //
  // Bridge-paste atom round-trip: the bridge returns the Tug-private
  // atom sidecar JSON directly on its `atoms` field, read from the
  // `dev.tugapp.prompt-atoms` pasteboard type our native copy wrote.
  // `parseClipboardSidecar` validates it and `insertSidecar` places it —
  // rehydrating any carried image bytes into this card's store so pasted
  // image chips reconstitute fully, and chipping a leading slash command.
  // When `atoms` is empty (an external clipboard carries no sidecar at
  // all), fall through to the plain-text path below.
  const handlePaste = useCallback((): ActionHandlerResult => {
    const view = viewRef.current;
    if (view === null) return;
    view.focus();
    if (hasNativeClipboardBridge()) {
      const readPromise = readClipboardViaNative();
      return () => {
        void readPromise.then(({ text, atoms }) => {
          const live = viewRef.current;
          if (live === null) return;
          const { from, to } = live.state.selection.main;
          const sidecar = atoms !== "" ? parseClipboardSidecar(atoms) : null;
          if (sidecar !== null) {
            // One insert for both routes into an atom paste — this one and
            // the DOM event's — so a leading slash command chips whichever
            // way the paste arrived.
            insertSidecar(
              live,
              sidecar,
              attachmentBytesStoreRef.current,
              pastedCommandResolverRef.current,
            );
            // Same report the DOM paste path makes: the roots this text was
            // written against, for a host that keeps the text.
            if (sidecar.origins !== undefined) {
              onPastedOriginsRef.current?.(sidecar.origins);
            }
            return;
          }
          if (text === "") return;
          // A slash command at the start of the pasted text chips into a
          // command atom (the rest stays as its argument); same path as the
          // browser-mode paste handler. Falls through to plain text when the
          // text has no recognized leading command.
          const resolve = pastedCommandResolverRef.current;
          if (
            resolve !== null &&
            tryInsertLeadingCommandPaste(live, text, resolve)
          ) {
            return;
          }
          live.dispatch({
            changes: { from, to, insert: text },
            selection: { anchor: from + text.length },
            userEvent: "input.paste",
          });
        });
      };
    }
    document.execCommand("paste");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, []);

  // Paste-as-quote / paste-as-plain-text: read the clipboard's plain
  // text and run a transform before inserting. Unlike `handlePaste`,
  // these are plain-text-only — atom sidecars are deliberately ignored
  // because a quoted / de-formatted paste is a text rewrite, not a
  // round-trip of rich content. The native bridge is preferred (the
  // popup-free read path in Tug.app); outside Tug.app we fall back to
  // the async Clipboard API. Both paths defer insertion into the
  // returned continuation so the edit lands after any menu blink.
  const pasteWithTransform = useCallback(
    (transform: (text: string) => string): ActionHandlerResult => {
      const view = viewRef.current;
      if (view === null) return;
      view.focus();
      const insert = (raw: string) => {
        const live = viewRef.current;
        if (live === null) return;
        const text = transform(raw);
        if (text === "") return;
        const { from, to } = live.state.selection.main;
        live.dispatch({
          changes: { from, to, insert: text },
          selection: { anchor: from + text.length },
          userEvent: "input.paste",
          scrollIntoView: true,
        });
      };
      if (hasNativeClipboardBridge()) {
        const readPromise = readClipboardViaNative();
        return () => {
          void readPromise.then(({ text }) => insert(text));
        };
      }
      if (typeof navigator !== "undefined" && navigator.clipboard?.readText) {
        const readPromise = navigator.clipboard.readText().catch(() => "");
        return () => {
          void readPromise.then(insert);
        };
      }
      return;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
    [],
  );

  const handlePasteAsQuote = useCallback(
    (): ActionHandlerResult => pasteWithTransform(quoteMarkdown),
    [pasteWithTransform],
  );

  const handlePasteAsPlainText = useCallback(
    (): ActionHandlerResult => pasteWithTransform(stripMarkdown),
    [pasteWithTransform],
  );

  // Case transforms: rewrite the selection in one transaction, so undo
  // reverts the whole run rather than a character at a time, and restore
  // the selection over the replacement so a second press acts on the same
  // text. A collapsed selection is a no-op — the verb acts on a selection,
  // the way Delete does. Deferred into a continuation like cut's, so a
  // context-menu activation keeps the selection painted through the blink.
  const transformSelectionCase = useCallback(
    (transform: (text: string) => string): ActionHandlerResult => {
      const view = viewRef.current;
      if (view === null) return;
      view.focus();
      return () => {
        const live = viewRef.current;
        if (live === null || live.state.readOnly) return;
        const { from, to } = live.state.selection.main;
        if (from === to) return;
        const original = live.state.sliceDoc(from, to);
        const text = transform(original);
        if (text === original) return;
        live.dispatch({
          changes: { from, to, insert: text },
          selection: { anchor: from, head: from + text.length },
          userEvent: "input",
          scrollIntoView: true,
        });
      };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
    [],
  );

  const handleMakeUppercase = useCallback(
    (): ActionHandlerResult =>
      transformSelectionCase((text) => text.toUpperCase()),
    [transformSelectionCase],
  );

  // A spelling guess from the context menu: the same one-transaction
  // rewrite the case pair uses, over the word the menu was opened on. A
  // selection that no longer holds that word is left alone.
  const handleCorrectSpelling = useCallback(
    (event: ActionEvent): ActionHandlerResult => {
      const correction = event.value;
      if (!isSpellingCorrection(correction)) return;
      return transformSelectionCase(
        (text) => correctedText(text, correction) ?? text,
      );
    },
    [transformSelectionCase],
  );

  const handleMakeLowercase = useCallback(
    (): ActionHandlerResult =>
      transformSelectionCase((text) => text.toLowerCase()),
    [transformSelectionCase],
  );

  // A line-level edit given as a transaction spec over the live state — the
  // quote-level pair (`editor-quote-lines.ts`) and the comment pair
  // (`editor-comments.ts`). Deferred like the case pair, so a context-menu
  // activation keeps the selection painted through the blink.
  const editLines = useCallback(
    (spec: (state: EditorState) => TransactionSpec | null): ActionHandlerResult => {
      const view = viewRef.current;
      if (view === null) return;
      view.focus();
      return () => {
        const live = viewRef.current;
        if (live === null) return;
        const tr = spec(live.state);
        if (tr !== null) live.dispatch(tr);
      };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
    [],
  );

  const handleIncreaseQuoteLevel = useCallback(
    (): ActionHandlerResult => editLines(increaseQuoteLevelSpec),
    [editLines],
  );

  const handleDecreaseQuoteLevel = useCallback(
    (): ActionHandlerResult => editLines(decreaseQuoteLevelSpec),
    [editLines],
  );

  const handleToggleLineComment = useCallback(
    (): ActionHandlerResult => editLines(toggleLineCommentSpec),
    [editLines],
  );

  const handleToggleBlockComment = useCallback(
    (): ActionHandlerResult => editLines(toggleBlockCommentSpec),
    [editLines],
  );

  // Add Line Breaks reads the wrap points off the live view at the moment
  // it runs; Remove is a pure spec (`editor-line-breaks.ts`).
  const handleAddLineBreaks = useCallback(
    (): ActionHandlerResult =>
      editLines((state) => {
        const live = viewRef.current;
        return live === null ? null : addLineBreaksSpec(state, softWrapBreaks(live));
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
    [editLines],
  );

  const handleRemoveLineBreaks = useCallback(
    (): ActionHandlerResult => editLines(removeLineBreaksSpec),
    [editLines],
  );

  const handleEducateQuotes = useCallback(
    (): ActionHandlerResult => editLines(educateQuotesSpec),
    [editLines],
  );

  const handleStraightenQuotes = useCallback(
    (): ActionHandlerResult => editLines(straightenQuotesSpec),
    [editLines],
  );

  const handleStripQuotes = useCallback(
    (): ActionHandlerResult => editLines(stripQuotesSpec),
    [editLines],
  );

  const handleZapGremlins = useCallback(
    (): ActionHandlerResult => editLines(zapGremlinsSpec),
    [editLines],
  );

  // Submit: substrate-level handler so a "Submit" button somewhere
  // up the chain (e.g. in a wrapper compound) reaches the same
  // policy as the keymap's Enter handler. Reads `onSubmit` through
  // the keymap-config ref so the latest closure runs at dispatch
  // time [L07].
  const handleSubmit = useCallback((): ActionHandlerResult => {
    return () => {
      keymapConfigRef.current.onSubmit();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, []);

  // ---- Editing motion / deletion ----
  //
  // The four gap-fill actions (Ctrl-U / Ctrl-W / Alt-F / Alt-B)
  // are handled at the keymap layer in `editor-kit/keymap.ts`
  // for the keyboard path, where Shift extends selection idiomatically
  // via CM6's `shift:` slot. These responder handlers cover the chain
  // dispatch path — a future settings UI / menu invokes the same CM6
  // commands programmatically. Chain dispatch carries no native event,
  // so motion never extends selection from this path (per [DM05]; the
  // collapsed `cursorGroupForward` / `cursorGroupBackward` are used).
  // The CM6 commands push onto the editor's own `history()` stack, so
  // Cmd-Z reverts the deletions naturally per [DM04].
  const handleDeleteToLineStart = useCallback((): ActionHandlerResult => {
    const view = viewRef.current;
    if (view === null) return;
    view.focus();
    deleteLineBoundaryBackward(view);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, []);

  const handleDeleteWordBackward = useCallback((): ActionHandlerResult => {
    const view = viewRef.current;
    if (view === null) return;
    view.focus();
    deleteGroupBackward(view);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, []);

  const handleMoveWordForward = useCallback((): ActionHandlerResult => {
    const view = viewRef.current;
    if (view === null) return;
    view.focus();
    cursorGroupForward(view);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, []);

  const handleMoveWordBackward = useCallback((): ActionHandlerResult => {
    const view = viewRef.current;
    if (view === null) return;
    view.focus();
    cursorGroupBackward(view);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, []);

  // `responderId` is declared near the top of the component
  // (next to `viewRef`) so `useImperativeHandle`'s focus closure
  // can reference it; the registration here uses the same id.
  const actions: Partial<Record<TugAction, ActionHandler>> = {
    // The entity half — Copy Path, Show in Finder, Open Diff, Open Image —
    // acting on the atom the right-click landed on rather than on the
    // selection. First in the literal, so a surface verb below can never be
    // shadowed by one of these silently.
    ...annotation.actions,
    [TUG_ACTIONS.SELECT_ALL]: handleSelectAll,
    [TUG_ACTIONS.UNDO]: handleUndo,
    [TUG_ACTIONS.REDO]: handleRedo,
    [TUG_ACTIONS.COPY]: handleCopy,
    [TUG_ACTIONS.CUT]: handleCut,
    [TUG_ACTIONS.DELETE]: handleDelete,
    [TUG_ACTIONS.PASTE]: handlePaste,
    [TUG_ACTIONS.PASTE_AS_QUOTE]: handlePasteAsQuote,
    [TUG_ACTIONS.PASTE_AS_PLAIN_TEXT]: handlePasteAsPlainText,
    [TUG_ACTIONS.MAKE_UPPERCASE]: handleMakeUppercase,
    [TUG_ACTIONS.MAKE_LOWERCASE]: handleMakeLowercase,
    [TUG_ACTIONS.CORRECT_SPELLING]: handleCorrectSpelling,
    ...SPELLING_MEMORY_HANDLERS,
    [TUG_ACTIONS.INCREASE_QUOTE_LEVEL]: handleIncreaseQuoteLevel,
    [TUG_ACTIONS.DECREASE_QUOTE_LEVEL]: handleDecreaseQuoteLevel,
    [TUG_ACTIONS.TOGGLE_LINE_COMMENT]: handleToggleLineComment,
    [TUG_ACTIONS.TOGGLE_BLOCK_COMMENT]: handleToggleBlockComment,
    [TUG_ACTIONS.ADD_LINE_BREAKS]: handleAddLineBreaks,
    [TUG_ACTIONS.REMOVE_LINE_BREAKS]: handleRemoveLineBreaks,
    [TUG_ACTIONS.EDUCATE_QUOTES]: handleEducateQuotes,
    [TUG_ACTIONS.STRAIGHTEN_QUOTES]: handleStraightenQuotes,
    [TUG_ACTIONS.STRIP_QUOTES]: handleStripQuotes,
    [TUG_ACTIONS.ZAP_GREMLINS]: handleZapGremlins,
    [TUG_ACTIONS.SUBMIT]: handleSubmit,
    // ---- Editing motion / deletion ----
    [TUG_ACTIONS.DELETE_TO_LINE_START]: handleDeleteToLineStart,
    [TUG_ACTIONS.DELETE_WORD_BACKWARD]: handleDeleteWordBackward,
    [TUG_ACTIONS.MOVE_WORD_FORWARD]: handleMoveWordForward,
    [TUG_ACTIONS.MOVE_WORD_BACKWARD]: handleMoveWordBackward,
    // No OPEN_FILE handler: `open-file` is a chain-routed command the
    // deck implements, and an entry here would intercept every dispatch
    // that walks through this editor — including a click on a file
    // reference elsewhere in the card, which would die on an editor
    // that has no right-clicked atom to open. The "Open in Editor" menu
    // item carries its path as the dispatch's own value instead.
  };
  const { responderRef, ResponderScope } = useOptionalResponder({
    id: responderId,
    actions,
    // Depth-accurate undo/redo enablement for the native Edit menu.
    // The chain consults `validateAction` only for actions this node
    // handles (it's in the actions map), so UNDO/REDO report the live
    // history depth of THIS editor instance — card-specific by
    // construction — and every other handled action stays `true`.
    // Reads `viewRef.current` at query time, never a captured view
    // [L07]; before the EditorView mounts, depth reads as 0 and the
    // items validate disabled, the correct cold posture.
    validateAction: (action) => {
      if (action === TUG_ACTIONS.UNDO) {
        const view = viewRef.current;
        return view !== null && undoDepth(view.state) > 0;
      }
      if (action === TUG_ACTIONS.REDO) {
        const view = viewRef.current;
        return view !== null && redoDepth(view.state) > 0;
      }
      // Delete, the two case transforms, the quote pair and the line-break
      // pair write, so they
      // need a writable document — the same gate Cut carries, and the same
      // granularity: selection is not part of it. The pushed edit block is
      // republished on focus and registration changes, not on caret moves,
      // so a selection-granular answer here would be stale by the time the
      // menu opened. Delete and the case pair no-op on a collapsed
      // selection; the quote pair acts on the caret's line. Read from the
      // live view at query time [L07].
      if (
        action === TUG_ACTIONS.DELETE ||
        action === TUG_ACTIONS.MAKE_UPPERCASE ||
        action === TUG_ACTIONS.MAKE_LOWERCASE ||
        action === TUG_ACTIONS.CORRECT_SPELLING ||
        action === TUG_ACTIONS.INCREASE_QUOTE_LEVEL ||
        action === TUG_ACTIONS.DECREASE_QUOTE_LEVEL ||
        action === TUG_ACTIONS.ADD_LINE_BREAKS ||
        action === TUG_ACTIONS.REMOVE_LINE_BREAKS ||
        action === TUG_ACTIONS.EDUCATE_QUOTES ||
        action === TUG_ACTIONS.STRAIGHTEN_QUOTES ||
        action === TUG_ACTIONS.STRIP_QUOTES ||
        action === TUG_ACTIONS.ZAP_GREMLINS
      ) {
        const view = viewRef.current;
        return view !== null && !view.state.readOnly;
      }
      // The comment pair also needs the language to declare the tokens.
      // The prompt has none of its own; with markdown styling on it carries
      // Markdown's, which has a block comment and no line comment.
      if (action === TUG_ACTIONS.TOGGLE_LINE_COMMENT || action === TUG_ACTIONS.TOGGLE_BLOCK_COMMENT) {
        const view = viewRef.current;
        if (view === null || view.state.readOnly) return false;
        return action === TUG_ACTIONS.TOGGLE_LINE_COMMENT
          ? hasLineComment(view.state)
          : hasBlockComment(view.state);
      }
      return true;
    },
    // Substrate-supplied focus callback per
    // `tugplan-session-popup-bindings.md` [D03] (#focus-contract).
    // `manager.focusResponder(responderId)` invokes this AFTER
    // promoting us to first responder; we land DOM focus on the
    // CodeMirror view's contentDOM via `view.focus()`. The DOM-walk
    // fallback inside `focusResponder` cannot do this correctly:
    // CM6's contenteditable host is not a standard tabbable element
    // and the responder element (the wrapper host div carrying
    // `data-responder-id`) is not the focus target — querying for
    // tabbable descendants would land on a child input or button
    // depending on what's mounted, not on the contentDOM.
    //
    // Reading `viewRef.current` (not the `view` state) means we
    // always invoke `focus()` on the live view, even if the
    // EditorView was rebuilt between registration and invocation
    // (Fast Refresh re-mount, StrictMode double-mount). The captured
    // closure holds the stable ref object [L07]; the live view is
    // read at invocation time. The `?.` no-ops cleanly if the view
    // hasn't mounted yet (registration runs before the EditorView's
    // mount effect on the first render); subsequent invocations
    // observe the view that the mount effect installs.
    focus: () => viewRef.current?.focus(),
  });
  return { responderRef, ResponderScope };
}
