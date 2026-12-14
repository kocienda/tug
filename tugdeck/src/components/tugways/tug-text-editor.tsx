/**
 * TugTextEditor — CodeMirror 6-backed text editing substrate.
 *
 * The lower-level editing primitive that backs higher-level tug
 * components. Built on an `EditorView` from CodeMirror 6: the
 * React shell owns mount and dispose, observes via
 * `EditorView.updateListener`, and exposes an imperative handle
 * via `ref`.
 *
 * Owns the document, caret, selection, and embedded atoms — the state
 * that editing actions (cut, copy, paste, selectAll, undo, redo,
 * insertAtom, submit) mutate. Per [L11], `TugTextEditor` is the responder
 * that registers handlers for those actions on its owned state. The
 * responder registration is what binds Cmd-A / Cmd-C / Cmd-X / Cmd-V
 * / Cmd-Z / Cmd-Shift-Z to the editor: those keystrokes are routed
 * through the document-level capture-phase pipeline in
 * `responder-chain-provider.tsx`, which calls `preventDefault` for
 * every match (`preventDefaultOnMatch`) so the browser's native
 * handling is suppressed and the responder chain owns the semantics.
 * Without responder registration the suppressed default leaves the
 * keystrokes inert — CM6's own keymap never sees them because
 * `event.defaultPrevented` is already true by the time the event
 * reaches `contentDOM`.
 *
 * Laws: [L01] one root.render() at mount; CM6 manages its own DOM
 *        tree internally and is never re-rendered through React,
 *        [L02] atom segments, decoration set, keymap policy, and
 *        typeahead state live in CM6 (StateField + closure-captured
 *        refs), never in React state, [L03] mount, dispose, the
 *        keymap-config mirror, the completion-providers mirror,
 *        and the typeahead state subscription run in
 *        `useLayoutEffect`, [L04] popup position is read from CM6
 *        via `coordsAtPos`, never via React-state-driven layout,
 *        [L06] all editor appearance — including the typeahead
 *        popup body — flows through CSS and direct DOM, never
 *        React state, [L07] handle methods, keymap handlers, the
 *        completion provider thunk, and the typeahead-change
 *        observer ref read their state at call time, [L11]
 *        responder for editing actions (including atom insert /
 *        clipboard / submit / history-nav) on the owned document,
 *        selection, atom set, and typeahead session — popup items
 *        dispatch directly into the substrate's accept helper
 *        because the popup is a substrate-internal UI surface,
 *        [L15] token-driven control states, [L19] component
 *        authoring guide, [L20] popup uses
 *        `tug-completion-menu`'s own tokens — no token-slot
 *        violations, [L21] CodeMirror 6 (MIT) — see
 *        `THIRD_PARTY_NOTICES.md`, [L22] theme-change subscription,
 *        typeahead state observer, and async completion-provider
 *        results all stream through CM6 transactions and direct
 *        DOM updates — never through React state, [L24] `viewRef`,
 *        `hostRef`, `popupRef`, `keymapConfigRef`,
 *        `completionProvidersRef` are local-data refs; CM6 owns
 *        document, selection, atom-decoration, and typeahead
 *        state; appearance via CSS / DOM.
 *
 * StrictMode lifecycle: the `EditorView` is constructed inside a
 * `useLayoutEffect` with empty deps, stored on `viewRef`, and
 * disposed in the cleanup. React 19 StrictMode runs mount →
 * cleanup → mount in dev; each pass constructs a fresh view, the
 * prior cleanup destroys the prior view, and `viewRef.current`
 * is `null` between passes so callers see `view() === null`
 * rather than a destroyed view. Pattern matches the standard CM6
 * + React integration used by `@uiw/react-codemirror` and similar
 * wrappers.
 */

import "./tug-text-editor.css";
// The substrate uses tug-completion-menu's CSS classes for the
// typeahead popup so the surface matches `tug-prompt-input`.
import "./tug-completion-menu.css";

import React, {
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  EditorView,
} from "@codemirror/view";
import { cn } from "@/lib/utils";
import { requestMenuStateRefresh } from "@/lib/host-menu-state";
import { loadMarkdownTextStyling } from "./tug-text-editor/markdown-text-styling";
import {
  SessionDotPortals,
} from "./tug-text-editor/session-dot-layer";
import { CompletionOverlay } from "./tug-text-editor/completion-overlay";
export {
  completionRowMark,
  computeCompletionPosition,
} from "./tug-text-editor/completion-overlay";
export type {
  ComputeCompletionPositionInput,
  ComputeCompletionPositionOutput,
} from "./tug-text-editor/completion-overlay";
import {
  TugTextEditorStatePreservation,
} from "./tug-text-editor/state-preservation";
import type { PendingEditRestore } from "./tug-text-editor/state-preservation";
import {
  DEFAULT_FOCUS_STYLE,
  DEFAULT_MAX_ROWS,
  DEFAULT_NUMPAD_ENTER_ACTION,
  DEFAULT_RETURN_ACTION,
  markdownStylingCompartment,
} from "./tug-text-editor/compartments";
import { useCompartmentReconfiguration } from "./tug-text-editor/use-compartment-reconfiguration";
import { useEditorActions } from "./tug-text-editor/use-editor-actions";
import { useEditorContextMenu } from "./tug-text-editor/use-editor-context-menu";
import { useEditorImperativeHandle } from "./tug-text-editor/use-editor-imperative-handle";
import { useEditorPropRefs } from "./tug-text-editor/use-editor-prop-refs";
import { useEditorView } from "./tug-text-editor/use-editor-view";
import { useSelectionPreservation } from "./tug-text-editor/use-selection-preservation";
import type {
  TugTextEditorHandle,
  TugTextEditorProps,
} from "./tug-text-editor/types";
export type {
  TugTextEditorFocusStyle,
  TugTextEditorVariant,
  TugTextEditorHandle,
  TugTextEditorProps,
} from "./tug-text-editor/types";
import { useResponderChain } from "./responder-chain-provider";
import { useFocusable } from "./use-focusable";
import type {
  TugTextEditingState,
} from "@/lib/tug-text-types";

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export const TugTextEditor = React.forwardRef<TugTextEditorHandle, TugTextEditorProps>(
  function TugTextEditor(
    {
      className,
      focusStyle = DEFAULT_FOCUS_STYLE,
      variant = "field",
      showFocusRing = true,
      suppressCardEngineHooks = false,
      returnAction = DEFAULT_RETURN_ACTION,
      numpadEnterAction = DEFAULT_NUMPAD_ENTER_ACTION,
      onSubmit,
      deferToDefaultButton = true,
      defaultButtonOwnsReturn = false,
      historyProvider,
      completionProviders,
      argumentHintResolver,
      argumentHintRefresh,
      pastedCommandResolver,
      inlineCommandMatcher,
      atomPathRoots,
      completionDirection = "down",
      onTypeaheadChange,
      dropHandler,
      attachmentBytesStore,
      onAttachmentError,
      onPastedOrigins,
      onJotDrop,
      preserveState = true,
      placeholder = "",
      maxRows = DEFAULT_MAX_ROWS,
      growDirection = "down",
      disabled = false,
      tabMovesFocus = false,
      focusGroup,
      focusOrder = 0,
      focusPolicy,
      lineWrap = false,
      lineNumbers: lineNumbersProp = false,
      softTabs = true,
      tabSize = 4,
      highlightActiveLineGutter: highlightActiveLineGutterProp = false,
      markdownTextStyling = false,
      fontFamily,
      fontSize,
      lineHeight,
      letterSpacing,
      extensions: extensionsProp,
      style: styleProp,
      ...rest
    }: TugTextEditorProps,
    ref,
  ) {
    const hostRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<EditorView | null>(null);
    // Stable id for this editor's responder, declared up here so
    // `useImperativeHandle`'s focus closure can address the chain via
    // `manager.focusResponder(responderId)`. The actual responder
    // registration happens later (`useOptionalResponder` below) using
    // this same id. `useResponderChain()` returns null outside a
    // chain provider — TugTextEditor uses `useOptionalResponder` so
    // it can render in chain-less harness contexts; the focus
    // handle falls back to `view.focus()` in that case.
    const responderId = useId();
    const responderChainManager = useResponderChain();
    // Render-flow signal: child <CompletionOverlay /> mounts only when
    // a non-null view is available. The view itself is canonical in
    // `viewRef` (used by every imperative consumer); this state is a
    // structure-zone signal for the child to subscribe to typeahead
    // events on the live view. [L02 — child observes view via this
    // state plus the completion-extension's own subscriber set.]
    const [view, setView] = useState<EditorView | null>(null);
    // Buffered onRestore payload for the rare case where onRestore
    // fires before the EditorView's mount effect creates the view.
    // React fires child effects before parent effects, so a sibling
    // state-preservation registration that lives "above" the editor's
    // mount in the tree can dispatch onRestore one tick earlier than
    // the view is born. The mount effect inspects this ref and
    // replays the buffered restore through the same paint channel
    // (active / inactive) the original onRestore call would have
    // chosen. [L23], [L07].
    const pendingRestoreRef = useRef<PendingEditRestore | null>(null);

    // Snapshot survival across React Fast Refresh's same-instance
    // effect re-run.
    //
    // When Vite hot-replaces a module whose source contains a hook
    // call (e.g. an edit to `tug-text-editor.tsx` itself, or to anything
    // it transitively imports like `tug-text-editor/theme.ts`), Fast
    // Refresh re-runs every effect *defined in that module's
    // source*. The component instance is preserved — `useRef`
    // values survive — but the mount effect's cleanup runs (which
    // destroys the CM6 view) and the body runs again (which
    // creates a fresh empty view). This destroys the user's
    // typed state without going through any framework transition:
    // `useCardStatePreservation`'s effect lives in a *different*
    // source module, so it does NOT re-run, no `register` call
    // happens, and CardHost's remount-detection (which keys off
    // register-twice) doesn't fire. The framework bag is captured
    // by the HMR bridge but no restore replay is triggered.
    //
    // This ref bridges that gap. The mount-effect cleanup writes
    // `captureEditState(view)` here just before destroying the
    // view. The new mount-effect body reads from here and replays
    // through `restoreEditState`, then clears it. On a true
    // remount (cardId changes, cross-pane move) the component
    // instance is gone and so is this ref — the framework bag is
    // the source of truth on those paths, as it should be.
    //
    // This is NOT a sidecar cache competing with the framework bag.
    // It's strictly a substrate-local mechanism for "the substrate
    // remembers across its own effect re-run." The framework bag
    // pipeline (`useCardStatePreservation` ↔ CardHost ↔
    // deck-manager) remains the load-bearing path for every other
    // transition (cold-boot, cross-pane, beforeunload, hard
    // remount); both layers are complementary, with this ref
    // covering the one case the framework can't observe (because
    // its hooks live in a different source module than the one
    // Fast Refresh hot-replaced).
    const fastRefreshSnapshotRef = useRef<TugTextEditingState | null>(null);

    // Selection save and restore: the card's id, the mirror-paint hooks and
    // the window listeners that keep the caret across an app deactivate.
    const { cardIdRef, windowBlurSelectionRef } = useSelectionPreservation({
      hostRef,
      viewRef,
      suppressCardEngineHooks,
    });

    // The live refs the mount-built extensions read their props through [L07].
    const propRefs = useEditorPropRefs({
      argumentHintRefresh,
      argumentHintResolver,
      atomPathRoots,
      attachmentBytesStore,
      completionDirection,
      completionProviders,
      disabled,
      dropHandler,
      extensionsProp,
      highlightActiveLineGutterProp,
      inlineCommandMatcher,
      lineNumbersProp,
      lineWrap,
      markdownTextStyling,
      onAttachmentError,
      onJotDrop,
      onPastedOrigins,
      onTypeaheadChange,
      pastedCommandResolver,
      placeholder,
      softTabs,
      tabMovesFocus,
      tabSize,
    });
    const { completionDirectionRef, markdownTextStylingRef, onTypeaheadChangeRef } = propRefs;

    // Prop changes that reach the live view by reconfiguring its compartments.
    useCompartmentReconfiguration({
      viewRef,
      disabled,
      fontFamily,
      fontSize,
      highlightActiveLineGutterProp,
      letterSpacing,
      lineHeight,
      lineNumbersProp,
      lineWrap,
      placeholder,
      softTabs,
      tabSize,
    });

    // The live keymap configuration and the imperative handle behind `ref`.
    const { keymapConfigRef } = useEditorImperativeHandle({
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
    });

    // The right-click context menu and the annotation menu.
    const { annotation, contextMenu } = useEditorContextMenu({ hostRef, view, viewRef });

    // The responder-chain actions the editor answers, and its responder.
    const { responderRef, ResponderScope } = useEditorActions({
      ...propRefs,
      annotation,
      keymapConfigRef,
      responderId,
      viewRef,
    });

    // Focus-engine stop, opt-in via `focusGroup`. Registered under the
    // SAME id as the responder above, so the engine's key-view placement
    // resolves this editor's focus CONTRACT (`view.focus()`) rather than
    // walking the host for a tabbable child — and `classifyRoute` reads the
    // contract to route the keyboard `dom-granted`, i.e. straight to the
    // caret. The focusable element is the host wrapper (which also carries
    // `data-responder-id`), so the engine's ring paints on the field.
    const { focusableRef } = useFocusable({
      id: responderId,
      group: focusGroup ?? "",
      order: focusOrder,
      policy: focusPolicy,
      register: focusGroup !== undefined,
    });

    // Compose the host ref so a single ref callback writes the local
    // `hostRef`, the `responderRef` (which writes `data-responder-id`
    // for first-responder promotion on click), the focusable
    // registration attribute, and the standard `useRef` slot. Mirrors
    // the `composedRef` pattern in `useTextInputResponder`.
    const composedHostRef = useCallback(
      (el: HTMLDivElement | null) => {
        hostRef.current = el;
        responderRef(el);
        focusableRef(el);
      },
      [responderRef, focusableRef],
    );

    // The EditorView's lifecycle: built at mount, restored, destroyed on cleanup.
    useEditorView({
      ...propRefs,
      cardIdRef,
      fastRefreshSnapshotRef,
      hostRef,
      keymapConfigRef,
      pendingRestoreRef,
      setView,
      viewRef,
    });

    // Markdown text styling — one effect owns every transition (mount
    // included), declared AFTER the mount effect so `viewRef.current` is
    // already live on its first run. There is deliberately no separate
    // mount-kick path: two async paths would race, and a load resolving
    // after the prop flipped off would strand styling on.
    //
    // Enable resolves a promise, so the resolve handler guards against three
    // ways the request can be stale by the time it runs: the effect was
    // cleaned up (`alive`), the view is gone (`viewRef.current`), or the prop
    // already flipped back off (`markdownTextStylingRef.current` — the
    // flip-during-load race, read live per [L07]). Disable is synchronous.
    // [L06] appearance via a compartment swap — no React state, no
    // document/selection loss.
    useLayoutEffect(() => {
      const view = viewRef.current;
      if (view === null) return;
      if (!markdownTextStyling) {
        view.dispatch({
          effects: markdownStylingCompartment.reconfigure([]),
        });
        queueMicrotask(requestMenuStateRefresh);
        return;
      }
      let alive = true;
      // The grammar is a static import, so this bundle is built by the time
      // the promise is created and resolves on the next microtask — async in
      // signature, synchronous in practice. The guards below still matter:
      // even one microtask is enough for the prop to flip or the view to go.
      void loadMarkdownTextStyling().then((bundle) => {
        if (!alive) return;
        const live = viewRef.current;
        if (live === null) return;
        if (!markdownTextStylingRef.current) return;
        live.dispatch({
          effects: markdownStylingCompartment.reconfigure(bundle),
        });
        // The comment pair's gates read the language this bundle carries.
        queueMicrotask(requestMenuStateRefresh);
      });
      return () => {
        alive = false;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps -- `markdownTextStylingRef` is this component's own `useRef`, handed back by `useEditorPropRefs` and read live per [L07]
    }, [markdownTextStyling]);

    // Host inline style: caller-supplied `style` flows through first,
    // then we layer the substrate-managed CSS variables on top so prop
    // values win over a generic `style` object. `--tug-text-editor-max-rows`
    // is unitless (consumed by `calc(... * 1lh)` in the CSS); the
    // typography variables fall through verbatim so callers can pass
    // any valid CSS value. Each variable is conditionally set so an
    // omitted prop leaves the existing token cascade intact.
    const hostStyle = useMemo<React.CSSProperties>(() => {
      const next: Record<string, string | number> = {};
      if (styleProp !== undefined) {
        Object.assign(next, styleProp);
      }
      if (maxRows === "none") {
        // No cap: the knob itself says so, which a host's own rule would
        // otherwise have to.
        next["--tugx-text-editor-max-height"] = "none";
      } else {
        next["--tug-text-editor-max-rows"] = maxRows;
      }
      if (fontFamily !== undefined) {
        next["--tug-font-family-editor"] = fontFamily;
      }
      if (fontSize !== undefined) {
        next["--tug-font-size-editor"] = fontSize;
      }
      if (lineHeight !== undefined) {
        next["--tug-line-height-editor"] =
          typeof lineHeight === "number" ? String(lineHeight) : lineHeight;
      }
      if (letterSpacing !== undefined) {
        next["--tug-letter-spacing-editor"] = letterSpacing;
      }
      return next as React.CSSProperties;
    }, [styleProp, maxRows, fontFamily, fontSize, lineHeight, letterSpacing]);

    return (
      <ResponderScope>
        <div
          ref={composedHostRef}
          data-slot="tug-text-editor"
          className={cn("tug-text-editor", className)}
          style={hostStyle}
          {...rest}
          data-focus-style={focusStyle}
          // Authored into a focus group — i.e. this editor is a stop in
          // the engine's walk and can become a ringed key view. Gates the
          // key-view ring treatment in the CSS, so an editor that is NOT a stop
          // (the prompt entry, a text card) keeps its own focus language
          // untouched.
          data-focus-stop={focusGroup !== undefined ? "true" : undefined}
          data-variant={variant}
          data-show-focus-ring={showFocusRing ? undefined : "false"}
          data-disabled={disabled ? "" : undefined}
          // Reflect soft-wrap onto the host so the CSS can pin the
          // scroller's horizontal overflow in wrap mode (hung trailing
          // spaces must not scroll the view) without touching the
          // non-wrapping case, which still needs horizontal scroll for
          // long lines.
          data-wrap={lineWrap ? "" : undefined}
          data-grow-direction={growDirection}
          aria-disabled={disabled || undefined}
        >
          {/* Right-click context menu. Conditionally rendered so the
              menu component only enters the React tree when actually
              open — keeping its `useRequiredResponderChain` hook off
              the path for stand-alone harnesses (storybook, unit
              tests) that mount `TugTextEditor` outside a
              `ResponderChainProvider` and never open the menu. The
              menu's own internal positioning runs via
              `useLayoutEffect` + DOM writes inside the menu, so the
              only React state involved here is the open lifecycle
              ([L06]). Items dispatch through the responder chain
              ([L11]); the substrate's responder is registered on
              this host so item activations land in the same
              handlers as the keyboard shortcuts. */}
          {contextMenu}
        </div>
        {/* Typeahead overlay. Renders `null` until the view is born;
            once `view` is non-null, mounts a portal into
            <CanvasOverlayRoot /> via `useCanvasOverlay` (or
            document.body fallback if no overlay root is registered
            — e.g., standalone harness). Owns the popup DOM, the
            paint subscription, the `onTypeaheadChange` host-callback
            relay, and a ResizeObserver that re-anchors on host
            bounds change (sash drags). [D01, D02, D03, D07]. */}
        {view !== null && (
          <CompletionOverlay
            view={view}
            hostRef={hostRef}
            onTypeaheadChangeRef={onTypeaheadChangeRef}
            completionDirectionRef={completionDirectionRef}
          />
        )}
        {/* The live dots for the session chips. No layout of its own — it
            portals one `TugSessionPhaseDot` into each host `sessionDotLayer`
            drew, and renders `null` while there are none. */}
        <SessionDotPortals view={view} />
        {/* State-preservation registration. Conditional on
            `preserveState` so stand-alone harnesses (storybook,
            unit tests) can opt out. Renders `null` (no DOM); the
            hook is the work — registers `onSave` / `onRestore` /
            `onCardActivated` / `onCardWillDeactivate` with the
            enclosing `CardHost` via `useCardStatePreservation`.
            [L23], [L03]. */}
        {preserveState && (
          <TugTextEditorStatePreservation
            viewRef={viewRef}
            pendingRestoreRef={pendingRestoreRef}
          />
        )}
      </ResponderScope>
    );
  },
);
