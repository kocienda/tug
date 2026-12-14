/**
 * The public types of `TugTextEditor`: the imperative handle it exposes
 * through `ref`, its props, and its focus-style union. Moved out of
 * `tug-text-editor.tsx` verbatim; the entry re-exports all three.
 */

import React from "react";
import type { Extension } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { AtomSegment } from "@/lib/tug-atom-img";
import type { AtomBytesStore } from "@/lib/atom-bytes-store";
import type { AtomPathRoots } from "@/lib/atom-file-path";
import type { HistoryProvider, InputAction } from "@/lib/tug-text-types";
import {
  type ArgumentHintRefreshSource,
  type ArgumentHintResolver,
} from "./argument-hint-extension";
import type { InlineCommandMatcher } from "@/lib/inline-command-ghost";
import {
  type PastedCommandResolver,
} from "./clipboard-filters";
import type { FocusPolicy } from "../focus-manager";
import type {
  CompletionItem,
  CompletionProvider,
  DropHandler,
  TugTextEditingState,
} from "@/lib/tug-text-types";

// ---------------------------------------------------------------------------
// TugTextEditorHandle
// ---------------------------------------------------------------------------

/**
 * Imperative handle exposed via `ref`.
 *
 * Exposes the underlying `EditorView`. Consumers that need to
 * dispatch transactions, query state, or reach into extension
 * data hold this handle and call `view()` at use time.
 *
 * `view()` returns `null` between unmount and re-mount — for
 * example during React 19 StrictMode's dev double-mount, or after
 * the component has been disposed. See the lifecycle note in the
 * module docstring.
 */
export interface TugTextEditorHandle {
  /**
   * Return the live `EditorView`, or `null` if no view is
   * currently mounted.
   */
  view(): EditorView | null;
  /**
   * If the completion popup is currently open and interactive (active
   * with at least one item), accept the highlighted item — inserting
   * its atom — and return `true`. Otherwise no-op and return `false`.
   *
   * Submit flows (the Z5 button, Shift+Return) call this BEFORE reading
   * the draft so a submit made while the popup is open commits the
   * *completed* command / mention, not the typed fragment. The keyboard
   * accept (plain Enter / Tab) lives in the completion keymap; this is
   * the seam for submit paths that bypass it. No-op when not mounted.
   */
  acceptActiveCompletion(): boolean;
  /**
   * If the completion popup is currently open and interactive (active
   * with at least one item), dismiss it and return `true`. Otherwise
   * no-op and return `false`.
   *
   * The CodeMirror keymap already dismisses the popup on a bare Escape
   * that reaches the editor. This is the seam for the chain-level
   * CANCEL_DIALOG path: when a turn is in flight, the capture-phase
   * keybinding routes Escape to the prompt entry's interrupt handler
   * BEFORE the editor's bubble-phase keymap runs, so the handler must
   * consult and dismiss the popup itself rather than let Escape fall
   * through to interrupt the turn. No-op when not mounted.
   */
  cancelActiveCompletion(): boolean;
  /**
   * Insert an atom at the current selection head, replacing any
   * non-empty selection. The transaction inserts the U+FFFC text
   * marker and the matching decoration in a single step, so the
   * editor never observes a partially-applied atom. After the
   * insertion the caret lands immediately after the new atom.
   *
   * No-op when the editor is not mounted.
   */
  insertAtom(segment: AtomSegment): void;
  /**
   * Clear the editor: empty document, no selection range, no atoms.
   * Used by submit flows that want a fresh draft after the current
   * one has been committed. No-op when the editor is not mounted.
   */
  clear(): void;
  /**
   * Move keyboard focus to the editor and place a caret. No-op when
   * the editor is not mounted. The caret lands at the current
   * selection's anchor; if the document is empty, the caret is at
   * offset 0.
   */
  focus(): void;
  /**
   * {@link focus}, keeping the selection the editor holds now through every
   * caret placement the focus brings with it — WebKit's collapse to 0 on a
   * freshly focused contenteditable, and, when this page's window is not
   * focused yet (a drop from another card's web view, before the host moves
   * first responder here), the window-focus bridge's restore, which would
   * otherwise put back the selection saved when the window blurred. A host
   * calls it after a programmatic insert that the caret must follow: a jot
   * dropped on a composer lands with the caret after the dropped text.
   */
  focusKeepingSelection(): void;
  /**
   * Bring the caret into view in every scroller that encloses it, including
   * scrollers OUTSIDE the editor. An editor that grows uncapped inside an
   * outer list (the Jots card jot editor) makes that LIST scroll, and nothing
   * there follows the caret — such a consumer calls this on each edit.
   *
   * Scheduled on CM6's measure cycle, so it runs once the caret layer has
   * repainted; insets each scrollport by the sticky chrome parked over it, so
   * the caret never lands under a pinned header. Self-gating (an already
   * visible caret writes no scroll) and a no-op while unfocused or unmounted.
   */
  revealCaret(): void;
  /**
   * Remove keyboard focus from the editor so the caret stops rendering.
   * Used when a modal surface deactivates the editor (e.g. an inline
   * Permission/Question dialog takes over the keyboard): pairing a
   * `disabled` (read-only) editor with a blur removes both the input
   * path and the blinking caret. No-op when the editor is not mounted
   * or does not currently hold focus.
   */
  blur(): void;
  /**
   * Snapshot the editor's text + atoms + selection + scrollTop into
   * a `TugTextEditingState`. Used by save callbacks (state
   * preservation) and history-nav consumers that want the same
   * shape. Returns the empty seed `{ text: "", atoms: [],
   * selection: null }` when no view is mounted.
   */
  captureState(): TugTextEditingState;
  /**
   * Restore a previously-captured editing state without claiming
   * focus. Replaces doc + atoms + selection in one transaction;
   * writes saved `scrollTop` directly. The consumer is responsible
   * for choosing the paint channel afterward via
   * `paintMirrorAsActive` (active card) or `paintMirrorAsInactive`
   * (inactive card). No-op when the editor is not mounted.
   *
   * Distinct from history-nav restore (which focuses + scrolls the
   * cursor into view); used by state preservation. [L23]
   *
   * `opts.addToHistory: false` marks the swap ephemeral — CM6 applies
   * the doc change but records no undo event (the Auto-Message stream
   * uses this so the whole generation collapses to one undo step).
   */
  restoreState(
    state: TugTextEditingState,
    opts?: { addToHistory?: boolean },
  ): void;
  /**
   * Paint the editor as the deck-level first responder. Claims focus
   * and (when `state` is supplied) asserts selection + scrollTop
   * verbatim from the bag. The single legitimate call site for
   * mutating the global Selection + claiming document focus from a
   * `tug-text-editor` instance. [L23]
   *
   * No-op when the editor is not mounted.
   */
  paintMirrorAsActive(state?: TugTextEditingState): void;
  /**
   * Paint the editor as a non-first-responder card. Builds a `Range`
   * from the (saved or live) selection over `view.contentDOM` and
   * routes it through `publish` (typically
   * `range => selectionGuard.updateCardDomSelection(cardId, range)`).
   * No focus claim; no `window.getSelection()` mutation; no
   * dispatch to CM6 itself. [L23], [L12].
   *
   * No-op when the editor is not mounted.
   */
  paintMirrorAsInactive(
    publish: (range: Range | null) => void,
    state?: TugTextEditingState,
  ): void;
}

// ---------------------------------------------------------------------------
// TugTextEditorProps
// ---------------------------------------------------------------------------

/**
 * Focus indication variants for the host wrapper.
 *
 *   `"background"` — focused state shifts the editor surface to a
 *                    subtle focus tint and the host border to the
 *                    field's active border color.
 *   `"ring"`        — focused state draws the full focus ring, the
 *                    border and an inset outline in the focus-ring
 *                    colour, however the focus arrived (mouse or
 *                    keyboard).
 */
export type TugTextEditorFocusStyle = "background" | "ring";

/**
 * The treatment of the editor's frame.
 *
 *   `"field"`      — the standalone field: border, rounded corners, and the
 *                    focus and drop rings on the border. The default.
 *   `"borderless"` — the same box with its border drawn transparent, for a
 *                    compound whose parent owns the frame.
 *   `"flush"`      — no border and no radius, for an editor that fills a host
 *                    whose own frame is the field (the entry shell, the Jots
 *                    well). Its focus and drop rings are drawn by the editor
 *                    itself, inset over the substrate, because CodeMirror's
 *                    surface paints over a ring drawn on the host.
 */
export type TugTextEditorVariant = "field" | "borderless" | "flush";

/**
 * Props for `TugTextEditor`. The component renders a host `<div>`
 * around the live `EditorView`; standard `<div>` props
 * (`className`, `style`, `data-*`, etc.) flow through to the
 * host.
 */
export interface TugTextEditorProps
  extends Omit<React.ComponentPropsWithoutRef<"div">, "onChange"> {
  /**
   * Optional className applied to the host wrapper. Composed with
   * the component's own `tug-text-editor` base class.
   */
  className?: string;
  /**
   * Focus indication style for the host wrapper.
   * @default "background"
   * @selector .tug-text-editor[data-focus-style]
   */
  focusStyle?: TugTextEditorFocusStyle;
  /**
   * The treatment of the editor's frame: `field`, `borderless` or `flush`.
   * @default "field"
   * @selector .tug-text-editor[data-variant]
   */
  variant?: TugTextEditorVariant;
  /**
   * Draw the keyboard key-view ring when the focus engine parks on this
   * editor. Set `false` for an editor whose host carries keyboard focus in
   * its own language (the Jots well, where the list's ring and the caret are
   * the only two carriers).
   * @default true
   * @selector .tug-text-editor[data-show-focus-ring="false"]
   */
  showFocusRing?: boolean;
  /**
   * Do NOT register this editor's `paintMirrorAsActive` engine hooks with the
   * enclosing card. Set for a TRANSIENT, in-list editor (e.g. the Jots card jot
   * editor) that is not the card's primary text surface: registering /
   * unregistering card engine hooks as such an editor mounts and unmounts
   * churns the card's engine-hooks set, which re-fires the card's
   * `applyBagFocus` restore and yanks the keyboard key view back to the card's
   * default focus target — stealing focus from the list the editor lives in.
   * The card's primary editor (a session card, a text-file card) leaves this
   * `false` so its activation focus mirror still works.
   * @default false
   */
  suppressCardEngineHooks?: boolean;
  /**
   * Action triggered by the main-row Enter key.
   *   `"submit"`  — fire `onSubmit`. Shift-Enter then inserts a newline.
   *   `"newline"` — insert a newline. Shift-Enter then fires `onSubmit`.
   * @default "submit"
   */
  returnAction?: InputAction;
  /**
   * Action triggered by the numpad Enter key. Distinct from
   * `returnAction` because some workflows (numeric data entry)
   * benefit from a different policy on the numpad.
   * @default "submit"
   */
  numpadEnterAction?: InputAction;
  /**
   * Submit handler. Invoked when the resolved Enter / numpad-Enter
   * action is `"submit"`, or on Cmd-Enter regardless of the
   * configured action.
   */
  onSubmit?: () => void;
  /**
   * Whether a `submit` Enter defers to a default button registered on the
   * responder chain in this editor's pane (a dialog's primary action), firing
   * that button instead of `onSubmit`. Set `false` when the field's own
   * `onSubmit` is a distinct step the default button would skip past — e.g. a
   * wizard field whose submit advances to the next question, where deferring
   * would send the whole dialog on the user's first Return.
   * @default true
   */
  deferToDefaultButton?: boolean;
  /**
   * Whether a surface above this editor has taken Return for its own.
   * When `true`, a plain Return defers to the pane's default button even under
   * `returnAction: "newline"` — the case the `submit` defer above cannot cover.
   *
   * Set it wherever a host paints another surface's control as the one default
   * ring on screen while this editor stays live beneath it: the Session card's
   * History shade owns Return through its Done, and the composer's Return would
   * otherwise break a line under a ring promising dismissal. The button's own
   * chord still governs ([#chord-ring]) — a plain Return only presses a button
   * that declares none.
   * @default false
   */
  defaultButtonOwnsReturn?: boolean;
  /**
   * History provider for Up / Down + Opt-Up / Opt-Down navigation. The substrate
   * captures the current editing state on each `back()` call so the
   * provider can stash it as the in-progress draft and restore it
   * when the user reaches the forward end of the stack.
   */
  historyProvider?: HistoryProvider;
  /**
   * Map of trigger character → `CompletionProvider`. When the user
   * types a key in the map (e.g. `@` or `/`), the substrate opens a
   * typeahead popup of items returned by the provider, lets the user
   * navigate with arrow keys, and on Enter or Tab inserts the chosen
   * item as a tug atom.
   *
   * Providers may be sync (a plain function) or async (with a
   * `.subscribe` method that the substrate uses to refresh results
   * as they stream in — `[L22]`).
   */
  completionProviders?: Record<string, CompletionProvider>;
  /**
   * Resolver mapping an accepted command atom's value (e.g.
   * `"tugplug:devise"`) to the argument placeholder shown after it
   * (`/devise ┆ type arguments…`), or `null` for a no-arg command. The host
   * builds this from its command catalog + local registry; read live, so a
   * hint that lands after the `initialize` handshake takes effect on the next
   * edit. Omitted (gallery / standalone) ⇒ no placeholder is ever painted.
   */
  argumentHintResolver?: ArgumentHintResolver;
  /**
   * Store-like source the argument-hint plugin subscribes to so a slot
   * recomputes when its backing catalog lands *after* the command was accepted
   * (the catalog arrives asynchronously; without this the generic slot would
   * freeze instead of upgrading to the explicit hint). The host passes its
   * `SessionMetadataStore`. Omitted (gallery / standalone, static catalog) ⇒
   * the plugin never subscribes and only reacts to edits.
   */
  argumentHintRefresh?: ArgumentHintRefreshSource;
  /**
   * Resolver that recognizes a slash command at the start of pasted text and
   * returns the atom segment to chip it as (e.g. pasting `/tugplug:implement
   * arc/foo.md` at offset 0 chips the command and keeps the path as its
   * argument). Matches a full name or its unqualified leaf, like the typed
   * `/command ` accept. Omitted (gallery / standalone) ⇒ paste stays plain text.
   */
  pastedCommandResolver?: PastedCommandResolver;
  /**
   * Resolver mapping a mid-text `/query` to the full command name it should
   * complete to (the muted inline ghost), or `null` for no completion. The
   * host builds this from its live command catalog; read live so the catalog
   * growing after the handshake takes effect on the next edit. Omitted
   * (gallery / standalone) ⇒ no inline ghost is ever painted.
   */
  inlineCommandMatcher?: InlineCommandMatcher;
  /**
   * The roots a relative atom value is addressed against, read live at the
   * moment an atom is mounted. An `@` mention carries the path the file index
   * handed it — relative to the project root, not to `/` — and every gesture
   * on the atom (its menu's Open in Editor, its Show in Finder, its Copy
   * Path) speaks absolute only, so a host that knows the roots supplies them
   * here and the atom is stamped with an openable target. Omitted (gallery /
   * standalone) ⇒ a relative atom carries no annotation and offers no menu,
   * which is the honest reading of a path nothing can address.
   */
  atomPathRoots?: () => AtomPathRoots | null;
  /**
   * Preferred direction for the completion popup relative to the
   * trigger character. `"down"` (default) places the popup below the
   * trigger when there's room; `"up"` places it above. The substrate
   * auto-flips when the preferred direction would clip against the
   * editor's scroll-clipping ancestor.
   * @default "down"
   */
  completionDirection?: "up" | "down";
  /**
   * Optional observer of typeahead state changes. Fires after every
   * activate / update / navigate / cancel — useful for hosts that
   * want to coordinate other UI (e.g. dim a sibling control while
   * typeahead is active). The substrate already drives the popup
   * itself; consumers do not need to render anything in response.
   */
  onTypeaheadChange?: (
    active: boolean,
    filtered: readonly CompletionItem[],
    selectedIndex: number,
  ) => void;
  /**
   * File-drop handler. When the user drags a file from Finder onto
   * the editor, the substrate's drop extension calls this with the
   * dropped `FileList` and inserts each returned `AtomSegment` at
   * the drop point as one transaction. Omit to fall back to a
   * default mapping that classifies files as `image` or `file`
   * by extension and uses the bare filename as both `label` and
   * `value`. Hosts that need richer mapping (real paths, content
   * hashes, server URLs) supply their own.
   */
  dropHandler?: DropHandler;
  /**
   * Per-card byte-payload store for inline image attachments. When
   * provided, the drop and paste pipelines route image files through
   * the async `downsampleImage` → bytes-store path: each image atom
   * comes back with a UUID `id` paired with bytes in this store, and
   * the wire-flattening at submit (Step 3) packs them as Attachments.
   *
   * Defaults to `undefined`, in which case drops use the synchronous
   * `defaultFilesToMixedItems` path (image atoms with no bytes,
   * non-image filenames as plain text) and image clipboard items fall
   * through to the substrate's text-paste path. Gallery cards and
   * stand-alone harnesses leave this absent;
   * session-card prompt-entry instances wire it through from their
   * `CodeSessionStore`. Per [D03](arc/dev-atoms.md#d03-atom-bytes-store).
   *
   * The prop is a controlled reference — pass the same store
   * instance on every render. A late-arriving store (mounted as
   * `undefined`, then re-rendered with a value) is picked up via
   * ref-mirroring; the next drop / paste uses the latest reference.
   */
  attachmentBytesStore?: AtomBytesStore;
  /**
   * Callback invoked when the drop / paste downsample pipeline
   * rejects a file (oversize image, unsupported source format,
   * decode failure). The string is a calm, user-facing message.
   *
   * Defaults to a no-op. The prompt entry forwards this to its own
   * `onAttachmentError` host handler, which surfaces the message as a
   * card-scoped bulletin (never the session-error banner). Per
   * [Table T01](arc/dev-atoms.md#t01-failure-modes).
   */
  onAttachmentError?: (message: string) => void;
  /**
   * Called after a jot dragged from the Jots card has landed in the
   * document. A composer host makes the editor first responder here, so the
   * dropped prompt is ready to submit. Read at fire time through a ref
   * ([L07]); omitted, the drop inserts and claims nothing.
   */
  onJotDrop?: () => void;
  /**
   * Called when a paste carried its source project's roots — the sidecar's
   * `origins`, written by whichever Tug surface the text was copied from.
   *
   * Reported rather than applied, because what to do with a root is the
   * HOST's question. A jot records them, so a relative path in the pasted
   * prose still names a file long after the session it came from is closed; the
   * prompt entry has a project of its own and ignores them. Defaults to a
   * no-op, which is every surface that has no use for provenance.
   */
  onPastedOrigins?: (origins: readonly string[]) => void;
  /**
   * Opt in to tugdeck card state preservation. When `true`, the
   * editor registers `onSave` / `onRestore` / `onCardActivated` /
   * `onCardWillDeactivate` callbacks with the enclosing `CardHost`
   * via `useCardStatePreservation`, so doc + atoms + selection +
   * scrollTop survive cmd-tab cycles, tab deactivation, and a
   * cold-mount restore from tugbank. The active / inactive paint
   * channel decisions follow [L23] — the active card claims focus
   * + global Selection; inactive cards publish their selection
   * through `selectionGuard`'s inactive highlight.
   *
   * Default `true`. Set to `false` for stand-alone harnesses
   * (storybook, unit tests) that mount `TugTextEditor` outside a deck;
   * the registration is silently a no-op when the
   * `CardStatePreservationContext` is null, but the
   * `preserveState=false` opt-out skips the hook entirely.
   *
   * @default true
   */
  preserveState?: boolean;
  /**
   * Empty-state hint rendered inside the editor when the document is
   * empty. Wired through `@codemirror/view`'s `placeholder` extension
   * via a Compartment so changes take effect without remounting.
   * @default ""
   */
  placeholder?: string;
  /**
   * Maximum visible rows before vertical scrolling kicks in, or `"none"` for
   * an editor that grows without limit (its host scrolls instead). The cap
   * is the `--tugx-text-editor-max-height` knob on `.cm-scroller`, which
   * defaults to `maxRows` rows (`calc(var(--tug-text-editor-max-rows) * 1lh
   * + padding)`); a host that caps by something else — a fraction of its
   * card — sets the knob on its own class instead.
   * @default 8
   * @selector .tug-text-editor (CSS variables `--tug-text-editor-max-rows`, `--tugx-text-editor-max-height`)
   */
  maxRows?: number | "none";
  /**
   * Direction the editor grows as lines are added.
   * `"down"` — top edge fixed, bottom extends (default).
   * `"up"` — bottom edge fixed, top extends. The host wrapper sets
   * `data-grow-direction="up"`; layout consumers anchor the editor to
   * the bottom of a flex parent (`align-self: flex-end` /
   * `margin-top: auto` patterns).
   * @default "down"
   * @selector .tug-text-editor[data-grow-direction]
   */
  growDirection?: "up" | "down";
  /**
   * Whether the editor is disabled. Sets `EditorState.readOnly` so
   * CM6 rejects content edits at the transaction level, drops
   * `EditorView.editable` so the content DOM loses contenteditable —
   * no caret can render while disabled, even if focus lands on the
   * editor afterwards — and toggles `data-disabled` on the host
   * wrapper for visual state.
   * @default false
   * @selector .tug-text-editor[data-disabled]
   */
  disabled?: boolean;
  /**
   * Let Tab move keyboard focus out of the editor instead of indenting. By
   * default a focused multi-line editor owns Tab (it advertises
   * `data-tug-tab-consume`, and the higher-prec keymaps insert an indent unit);
   * when this is set the marker is suppressed, so the document-level focus walk
   * advances focus on Tab — the right behavior for a short single-purpose field
   * (a commit message) sitting in a dialog whose action buttons must stay
   * keyboard-reachable. Mount-time only. [L06]
   * @default false
   */
  tabMovesFocus?: boolean;

  // ---- Focus engine ----

  /**
   * Focus group this editor is authored into. When set, the editor
   * registers as a stop in the engine's Tab / arrow walk under the SAME id as
   * its responder, so the key view resolves to the responder's focus contract
   * (`view.focus()`) and the route classifies as `dom-granted` — the caret
   * lands in the document and the editor owns its keys. When omitted the
   * editor stays outside the walk and is reached by click / an explicit
   * `focusResponder` (the prompt entry's path). Supplied by the surface that
   * owns the Tab order.
   */
  focusGroup?: string;
  /** Order within {@link focusGroup}. Defaults to 0 (registration order breaks ties). */
  focusOrder?: number;
  /**
   * Walk policy when registered: `accept` (default) is an ordinary stop;
   * `skip` is reachable only in accessibility mode.
   */
  focusPolicy?: FocusPolicy;
  /**
   * Soft-wrap long lines at the editor's width. When true, adds
   * `EditorView.lineWrapping` (sets `white-space: break-spaces` on
   * `.cm-content`); when false, long lines scroll horizontally.
   * @default false
   */
  lineWrap?: boolean;
  /**
   * Show line numbers in a left gutter. When true, adds the
   * substrate's `tugLineNumbersGutter` (a custom variant of
   * `@codemirror/view`'s `lineNumbers()` that wraps each
   * line-number value in a `<span>` for theme-driven sizing).
   * The gutter sits inside `.cm-scroller` and does not shift
   * the caret-column origin.
   * @default false
   */
  lineNumbers?: boolean;
  /**
   * Auto-expand tabs: the Tab key inserts spaces up to the next
   * {@link tabSize} stop rather than a literal tab character.
   * @default true
   */
  softTabs?: boolean;
  /**
   * Spaces per tab — the indent unit width when {@link softTabs} is on,
   * and the render width of a literal tab already in the buffer either way.
   * @default 4
   */
  tabSize?: number;
  /**
   * Highlight the gutter cell of the line containing the cursor.
   * When true, adds `highlightActiveLineGutter()` from
   * `@codemirror/view`, which sets a `cm-activeLineGutter` class
   * on the gutter cell whose line block contains the cursor.
   * The class is theme-styled to a subtle background tint that
   * tracks the cursor as it moves.
   *
   * Independent of `lineNumbers`: the highlight only has a
   * visible effect when a gutter is rendered, but consumers can
   * toggle the two props independently in case future gutters
   * (folding markers, breakpoint markers) are added.
   * @default false
   */
  highlightActiveLineGutter?: boolean;
  /**
   * Light markdown formatting: subtly style markdown tokens (heading /
   * emphasis / strong / inline code / link colors and weights) and
   * hang-indent wrapped list-item continuations, WITHOUT ever removing or
   * hiding the raw markdown syntax. Backed by a lazily-loaded, styling-only
   * grammar bundle (`loadMarkdownTextStyling`) — no markdown editing keymap,
   * no URL-paste rewriting.
   *
   * Reactive: flipping it reconfigures the live view (the grammar chunk
   * loads on first enable). Off by default; a plain-text editor stays plain.
   * @default false
   */
  markdownTextStyling?: boolean;
  /**
   * CSS `font-family` for the editor surface. Sets the
   * `--tug-font-family-editor` custom property on the host wrapper;
   * the theme reads it via `var(--tug-font-family-editor, …)` so
   * undefined falls back to the existing token.
   */
  fontFamily?: string;
  /**
   * CSS `font-size` for the editor surface (e.g. `"14px"`,
   * `"1rem"`). Sets `--tug-font-size-editor` on the host wrapper.
   */
  fontSize?: string;
  /**
   * CSS `line-height` for the editor surface. Accepts either a
   * unitless number (e.g. `1.6`, treated as a multiplier of
   * `font-size`) or a CSS length string (e.g. `"22px"`). Sets
   * `--tug-line-height-editor` on the host wrapper. The
   * `.cm-line::before` ghost uses `1lh` so any change propagates to
   * line-box height regardless of unit.
   *
   * Default (when the prop is undefined): `1.6` via the theme's
   * `var(--tug-line-height-editor, 1.6)` CSS fallback.
   */
  lineHeight?: string | number;
  /**
   * CSS `letter-spacing` for the editor surface (e.g. `"0.01em"`,
   * `"normal"`). Sets `--tug-letter-spacing-editor` on the host
   * wrapper.
   */
  letterSpacing?: string;
  /**
   * Additional CM6 extensions installed at mount time alongside the
   * substrate's built-in extension set. Use this seam for compound
   * components that need a host-supplied extension (e.g.
   * `tug-prompt-entry`'s find-query mirror).
   *
   * Read once at mount: changes after the view is constructed do
   * NOT propagate. Host-supplied extensions are expected to be
   * stable for the life of the editor view; per-prop reactivity
   * should be threaded through refs read by the extension at fire
   * time per [L07].
   */
  extensions?: Extension | readonly Extension[];
}
