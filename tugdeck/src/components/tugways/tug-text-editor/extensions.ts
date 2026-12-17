/**
 * The module-level update listeners of `TugTextEditor` and
 * `buildExtensions`, which assembles the extension set an editor view is
 * born with. Moved out of `tug-text-editor.tsx` verbatim; the assembly
 * order is the editor's behaviour and does not change here.
 */

import { EditorState } from "@codemirror/state";
import type { Extension } from "@codemirror/state";
import {
  EditorView,
  highlightActiveLineGutter,
  keymap,
  placeholder as cmPlaceholder,
} from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
} from "@codemirror/commands";
import { cm6FocusKeepsPlace } from "@/lib/cm6-focus-keeps-place";
import { undoMenuStatePlugin } from "../editor-kit/undo-menu-state-plugin";
import { tugTabKeyBinding } from "../editor-kit/editor-tab-key";
import type { AtomBytesStore } from "@/lib/atom-bytes";
import type { AtomPathRoots } from "@/lib/atom-file-path";
import { atomChipVerdicts } from "@/lib/atom-chip-verdicts";
import { tugTheme } from "./theme";
import { search } from "@codemirror/search";
import { findViewObserver } from "../editor-kit/editor-find-engine";
import { hostFocusMirror } from "./host-state";
import { hostClickToCaret } from "./host-click";
import {
  atomBytesStoreFacet,
  atomChipVerdictsFacet,
  atomPathRootsFacet,
  atomDecorationField,
  atomInvertedEffects,
  pendingAtomSyncPlugin,
  pendingAtomTheme,
  selectedAtomSyncPlugin,
  sessionVerdictRegenPlugin,
  regenCaretResync,
} from "../editor-kit/atom-decoration";
import { dictationSpanExtension } from "../editor-kit/dictation-span";
import {
  sessionDotLayer,
} from "./session-dot-layer";
import {
  argumentHintPlugin,
  argumentHintRefreshFacet,
  argumentHintResolverFacet,
  argumentHintTheme,
  type ArgumentHintRefreshSource,
  type ArgumentHintResolver,
} from "../editor-kit/argument-hint-extension";
import {
  inlineCommandGhostKeymap,
  inlineCommandGhostPlugin,
  inlineCommandGhostTheme,
  inlineCommandMatcherFacet,
} from "./inline-command-completion";
import type { InlineCommandMatcher } from "@/lib/inline-command-ghost";
import { atomicRangesExt } from "./atomic-ranges";
import { commandAtomDemotionFilter } from "./atom-integrity";
import { atomTypeOverExt } from "./atom-type-over";
import { atomBindExt } from "./atom-bind";
import {
  clipboardExtension,
  type PastedCommandResolver,
} from "../editor-kit/clipboard-filters";
import { tugDropExtension } from "../editor-kit/drop-extension";
import {
  tugPaintedCaret,
} from "../editor-kit/caret-layer";
import { tugLineNumbersGutter } from "./line-numbers-gutter";
import { pressCollapsesSelection } from "../press-collapses-selection";
import { tugSelectionLayer } from "./selection-layer";
import { tugTextEditorKeymap } from "../editor-kit/keymap";
import type { TugTextEditorKeymapConfig } from "../editor-kit/keymap";
import {
  activeLineGutterCompartment,
  initialTypographyRevTheme,
  lineNumbersCompartment,
  lineWrapCompartment,
  markdownStylingCompartment,
  placeholderCompartment,
  readOnlyCompartment,
  tabConfigCompartment,
  tabConfigFor,
  typographyRevCompartment,
} from "./compartments";
import {
  tugCompletionExt,
} from "../editor-kit/completion-extension";
import { TAB_CONSUME_ATTRIBUTE, TAB_RELEASE_ATTRIBUTE } from "../focus-manager";
import type {
  CompletionProvider,
  DropHandler,
} from "@/lib/tug-text-types";

/**
 * Build the CM6 extension set used at mount. The host element is
 * captured so the focus-mirror extension can reach it directly. The
 * `getKeymapConfig` thunk is captured by the high-precedence tug
 * keymap; the React shell mutates the underlying ref on prop change
 * so the latest `returnAction` / `onSubmit` / `historyProvider` are
 * read at every keystroke without rebuilding any extension [L07].
 *
 * Kept as a free function so the extension list is easy to grow
 * without disturbing the lifecycle code.
 */
/**
 * Keep the caret visible after every user edit. CM6's own
 * `scrollIntoView` runs during the edit transaction, but when the editor
 * is auto-height the scroller's height is still settling (CSS `max-height`
 * clamp + the measure cycle), so a large paste can leave the caret below
 * the fold. This listener re-checks AFTER the measure settles and nudges
 * `scrollDOM` directly to reveal the caret line — a plain measure-phase
 * scroll, no re-entrant dispatch, no `requestAnimationFrame` (this is
 * CM6's own measure cycle, not React's). Guarded so it no-ops when the
 * caret is already in view (the common case for ordinary typing).
 */
const keepCaretVisible: Extension = EditorView.updateListener.of((update) => {
  if (!update.docChanged) return;
  const isUserEdit = update.transactions.some(
    (t) => t.isUserEvent("input") || t.isUserEvent("delete"),
  );
  if (!isUserEdit) return;
  const view = update.view;
  view.requestMeasure({
    read() {
      const head = view.state.selection.main.head;
      const block = view.lineBlockAt(head);
      const scroller = view.scrollDOM;
      // The height map is viewport px under a zoom; `scrollTop` is layout.
      return {
        blockTop: block.top / view.scaleY,
        blockBottom: block.bottom / view.scaleY,
        scrollTop: scroller.scrollTop,
        clientHeight: scroller.clientHeight,
      };
    },
    write(m) {
      const scroller = view.scrollDOM;
      const margin = 6;
      const viewBottom = m.scrollTop + m.clientHeight;
      let target = m.scrollTop;
      if (m.blockBottom > viewBottom - margin) {
        target = m.blockBottom - m.clientHeight + margin;
      } else if (m.blockTop < m.scrollTop + margin) {
        target = Math.max(0, m.blockTop - margin);
      }
      // Write only a move of at least a pixel. At the height cap the caret
      // line sits inside the margin after CM6's own reveal, so an unguarded
      // write set the value it already held on every key, and each write
      // invalidates scroll layout for the next reader.
      if (Math.abs(target - m.scrollTop) >= 1) scroller.scrollTop = target;
    },
  });
});

/**
 * Marks `.cm-scroller` as overflowing its `max-height` cap, gating the CSS
 * that switches it from `overflow-y: hidden` back to `auto` (see
 * `tug-text-editor.css`). Written by {@link scrollbarAtCap}.
 */
const OVERFLOWING_ATTRIBUTE = "data-tug-overflowing";

/**
 * Show the vertical scrollbar only once the auto-height editor has actually
 * hit its `max-height` cap — never during the transient relayout as it grows
 * to fit a new line.
 *
 * CM6's own default is `overflow-y: auto` on `.cm-scroller`, which paints a
 * scrollbar *reactively* the instant `scrollHeight` exceeds `clientHeight`.
 * While the editor is auto-growing, the content height jumps a row ahead of
 * the scroller box for one layout pass, so that default flashes a scrollbar
 * that vanishes the moment the box catches up — visible jitter on every line
 * break below the cap.
 *
 * So the CSS pins `.cm-scroller` to `overflow-y: hidden`, and this listener
 * flips it to `auto` (via `data-tug-overflowing`) only when content genuinely
 * exceeds the box. With overflow hidden, `clientHeight` is `min(content,
 * max-height)`: so `scrollHeight > clientHeight` is true *only* once the
 * `max-height` clamp engages — the stable at-cap state where a scrollbar is
 * wanted — and never during the sub-cap grow, where the box always fits its
 * content in a single layout. [L06] appearance-zone DOM write, never React.
 */
const scrollbarAtCap: Extension = EditorView.updateListener.of((update) => {
  if (!update.docChanged && !update.geometryChanged) return;
  const view = update.view;
  view.requestMeasure({
    read() {
      const scroller = view.scrollDOM;
      return scroller.scrollHeight > scroller.clientHeight;
    },
    write(overflowing) {
      const scroller = view.scrollDOM;
      if (overflowing) {
        scroller.setAttribute(OVERFLOWING_ATTRIBUTE, "true");
      } else {
        scroller.removeAttribute(OVERFLOWING_ATTRIBUTE);
      }
    },
  });
});

/**
 * The CSS variable carrying one rendered row's height, written by
 * {@link rowHeightVar} and consumed by hosts that want a height in rows (see
 * `tug-text-editor.css`).
 */
const ROW_HEIGHT_VARIABLE = "--tug-text-editor-row-height";

/**
 * Publish the height of one rendered row as a CSS variable on the host wrapper.
 *
 * A row is not `1lh`. The line box a `.cm-line` actually occupies is its
 * `line-height` plus the leading the baseline-aligned `.cm-line::before` ghost
 * contributes under it, so a field sized at `rows × 1lh` is short of `rows`
 * real rows and grows one line early. CM6 measures the true figure —
 * `view.defaultLineHeight` — so that is what goes out.
 *
 * It lands on the HOST, not on `.cm-editor`: a host states its floor as
 * `--tug-text-editor-min-height` on itself, and the `var()`s inside a custom
 * property's value are substituted at the element that DECLARES it. Published
 * any deeper, the row height would be invisible to the one declaration that
 * wants it.
 *
 * [L06] appearance-zone DOM write, never React state.
 */
export function writeRowHeight(view: EditorView): void {
  const target = view.dom.parentElement ?? view.dom;
  // `defaultLineHeight` is measured in viewport px; the variable is CSS px.
  const next = `${view.defaultLineHeight / view.scaleY}px`;
  if (target.style.getPropertyValue(ROW_HEIGHT_VARIABLE) === next) return;
  target.style.setProperty(ROW_HEIGHT_VARIABLE, next);
}

const rowHeightVar: Extension = EditorView.updateListener.of((update) => {
  if (!update.docChanged && !update.geometryChanged && !update.viewportChanged)
    return;
  writeRowHeight(update.view);
});

export function buildExtensions(
  host: HTMLElement,
  getKeymapConfig: () => TugTextEditorKeymapConfig,
  getCompletionProviders: () => Record<string, CompletionProvider>,
  getDropHandler: () => DropHandler | null,
  getBytesStore: () => AtomBytesStore | null,
  getAtomPathRoots: () => AtomPathRoots | null,
  getArgumentHintResolver: () => ArgumentHintResolver,
  getArgumentHintRefresh: () => ArgumentHintRefreshSource | null,
  getInlineCommandMatcher: () => InlineCommandMatcher,
  getPastedCommandResolver: () => PastedCommandResolver | null,
  onAttachmentError: (message: string) => void,
  onPastedOrigins: (origins: readonly string[]) => void,
  onJotDrop: () => void,
  initial: {
    placeholder: string;
    lineWrap: boolean;
    lineNumbers: boolean;
    softTabs: boolean;
    tabSize: number;
    highlightActiveLineGutter: boolean;
    disabled: boolean;
    tabMovesFocus: boolean;
  },
  hostExtensions: readonly Extension[],
): readonly Extension[] {
  return [
    history(),
    // A secondary-click (right-click or macOS Control-click) over a ranged
    // selection must NOT move the caret — it opens the context menu, which acts on
    // the existing selection. CodeMirror's built-in pointer selection otherwise
    // dispatches a `select.pointer` transaction on mouseup that collapses the
    // selection to the click point. This handler runs before CM6's built-in mouse
    // handling; returning `true` suppresses CM6's pointer selection for this
    // click. The OS-level `contextmenu` still fires, so the menu opens. Only
    // guards when a range exists — a plain-caret secondary-click still positions
    // the caret (Paste-at-click).
    EditorView.domEventHandlers({
      mousedown(event, view) {
        const sel = view.state.selection.main;
        const hasRange = sel.from !== sel.to;
        const isSecondaryClick =
          event.button === 2 || (event.button === 0 && event.ctrlKey);
        return hasRange && isSecondaryClick;
      },
    }),
    // A primary press inside a ranged selection collapses it now rather
    // than on release — otherwise the whole range stays painted for as
    // long as the button is held. See `press-collapses-selection.ts`.
    pressCollapsesSelection,
    // A focus grant never moves the field's scroll: WebKit reveals the caret
    // it restores on focus despite `preventScroll`. See
    // `cm6-focus-keeps-place.ts`.
    cm6FocusKeepsPlace(),
    // Host-supplied extensions are layered first so they sit BELOW the
    // substrate's keymap / theme precedence. A compound component that
    // wants its own keymap or `Prec.highest` rules can wrap them in
    // `Prec.highest(...)` itself; lining them up under the substrate's
    // base keeps `tugTextEditorKeymap` and `tugTheme` authoritative
    // for the substrate's own contracts.
    ...hostExtensions,
    // Compartment-wrapped extensions go first so their initial values
    // are layered before precedence-sensitive extensions (keymap, theme).
    // Each compartment is reconfigured from the React shell on prop
    // change without rebuilding the view.
    placeholderCompartment.of(
      initial.placeholder !== "" ? cmPlaceholder(initial.placeholder) : [],
    ),
    lineWrapCompartment.of(initial.lineWrap ? EditorView.lineWrapping : []),
    lineNumbersCompartment.of(initial.lineNumbers ? tugLineNumbersGutter : []),
    tabConfigCompartment.of(tabConfigFor(initial.softTabs, initial.tabSize)),
    activeLineGutterCompartment.of(
      initial.highlightActiveLineGutter ? highlightActiveLineGutter() : [],
    ),
    // `readOnly` blocks input transactions; `editable(false)` drops
    // contenteditable so a disabled editor cannot render a caret even
    // if something focuses it later (the host's transition-time blur
    // can't guard against focus arrivals WHILE disabled — e.g. a
    // card's mount-time focus restore landing on a stood-down entry).
    readOnlyCompartment.of([
      EditorState.readOnly.of(initial.disabled),
      EditorView.editable.of(!initial.disabled),
    ]),
    // Markdown text styling starts empty and is filled by its post-mount
    // effect once the grammar chunk loads (no synchronous seed — the enable
    // is async). Placed with the compartments so it sits below the keymap /
    // theme precedence; it never contributes a keymap of its own by design.
    markdownStylingCompartment.of([]),
    // Initial revision marker — the shared instance, deliberately not a
    // fresh `EditorView.theme({})`. Reconfigures mint fresh prefixes; the
    // birth value never needs to. See `initialTypographyRevTheme`.
    typographyRevCompartment.of(initialTypographyRevTheme),
    // Typeahead first so its `Prec.highest` keymap sees Enter / Tab /
    // Arrows / Escape before the Step 4 keymap when a session is
    // active. When inactive, every branch returns `false` and the
    // keystroke falls through to `tugTextEditorKeymap` and beyond.
    tugCompletionExt(getCompletionProviders),
    // tug-specific keymap runs before defaultKeymap / historyKeymap
    // (Prec.high inside `tugTextEditorKeymap`) so Enter / numpad Enter /
    // Cmd-Enter and history nav (Up / Down / Opt-Up / Opt-Down) get
    // tug semantics. Falling through (returning false) lets the default
    // bindings handle newline insertion, undo/redo, selectAll, Cmd-Up /
    // Cmd-Down (cursorDocStart / cursorDocEnd), and the rest.
    tugTextEditorKeymap(getKeymapConfig),
    // The Tab binding last so Tab is a tab while editing: the higher-prec
    // inline-ghost keymap and the typeahead popup each claim Tab only while
    // they are on screen (they yield otherwise), so a plain Tab with neither
    // showing falls through to here and inserts the indent unit (Shift-Tab
    // dedents) instead of doing nothing. Pairs with the focus-engine
    // `data-tug-tab-consume` marker below — without that marker the
    // document-level focus walk swallows Tab in capture phase before CM6
    // ever sees it.
    keymap.of([...defaultKeymap, ...historyKeymap, tugTabKeyBinding]),
    // Selection + caret painted by custom layers. We deliberately
    // do NOT use `drawSelection`: drawSelection bundles a styled
    // `.cm-cursor` (which sizes itself from `coordsAtPos`'s glyph
    // rect and wobbles between text and atom positions) and a
    // `Prec.highest` theme that forces `caret-color: transparent
    // !important` and `::selection: transparent !important` (which
    // collide with the substrate's existing glyph-recolor rule).
    // The two own-layer extensions cover the same surface without
    // the precedence battle:
    //   - `tugSelectionLayer` paints `.cm-selectionBackground` divs
    //     for non-empty ranges; survives editor blur and covers
    //     atom widgets cleanly.
    //   - `tugCaretLayer` paints a single `.tug-text-editor-caret` div at
    //     the head of a focused, collapsed selection. The native
    //     WebKit caret is suppressed by `caret-color: transparent`
    //     on `.cm-content` (in `tugCaretTheme`); the layer paints the
    //     visible caret with height taken from
    //     `lineBlockAt(head).height` so it stays uniform across
    //     text-only, atom-only, and mixed lines. Replaces three
    //     prior cache-flush hacks (history-nav, typeahead-deactivate,
    //     atom-removal) that worked around WebKit's contentEditable
    //     caret-cache staleness.
    tugSelectionLayer,
    tugPaintedCaret,
    tugTheme,
    // The search state a composer's find bar drives through the shared
    // editor engine. Its bundled panel is opened by the engine and kept
    // hidden by `tugTheme`; nothing here binds a search key.
    search({ top: true }),
    // Tells the engine the document or its writability moved, so an open
    // bar's count and replace row follow the composer as it is typed in.
    findViewObserver,
    hostFocusMirror(host),
    // The host is the text surface: a click in the blank band below short
    // content (host taller than contentDOM) lands the caret instead of
    // letting WebKit's mousedown default blur the editor.
    hostClickToCaret(host),
    // Atom support: the decoration field is the data layer; the
    // atomic-ranges provider lifts that data into CM6's motion /
    // deletion machinery; clipboard filters round-trip the atoms
    // through copy / cut / paste; the drop extension lifts dragged
    // files from Finder into atoms at the drop point;
    // `atomInvertedEffects` registers history-aware undo so a cut
    // atom's widget reappears on Cmd-Z.
    atomDecorationField,
    atomInvertedEffects,
    atomicRangesExt,
    // A command atom is a command only while it leads the document —
    // an edit that pushes it off position 0 demotes the chip to its
    // literal `/name` text in the same transaction.
    commandAtomDemotionFilter,
    // Typing a character over a selection that covers an atom replaces it —
    // CM stamps the atom widget `contentEditable="false"`, so WebKit drops
    // the keystroke; this dispatches the replacement itself.
    atomTypeOverExt,
    // Bind each atom to its abutting punctuation so a wrap can't strand
    // a comma (etc.) on the next row — atoms are replaced elements, which
    // would otherwise carry a break opportunity on both edges.
    atomBindExt,
    // Bytes-store facet — read by `AtomWidget.toDOM` and the
    // pending-sync `ViewPlugin` to derive the pending appearance
    // for skeleton atoms (drop / paste inserted them synchronously
    // before the async byte-fill completed).
    atomBytesStoreFacet.of(getBytesStore),
    // Path-roots facet — read by `AtomWidget.toDOM` so the chip it mounts
    // can be stamped with an annotation payload naming a real target.
    atomPathRootsFacet.of(getAtomPathRoots),
    // Chip-verdicts facet — the citation stores the editor binds, handed to
    // the kit's atom widget, which asks after and bakes each chip's verdict.
    atomChipVerdictsFacet.of(atomChipVerdicts),
    // Subscribes to the bytes-store; on bytes-arrival, walks atom
    // widgets in `view.contentDOM` and toggles `data-pending` via
    // direct DOM mutation ([L06]). No-op when no bytes-store is
    // registered (facet default thunk returns `null`).
    pendingAtomSyncPlugin,
    pendingAtomTheme,
    // The region a live dictation session owns, with its provisional tail
    // dimmed. Unconditional: an editor nobody dictates into pays one null
    // field, and deciding per editor would mean a composer knowing whether it
    // is dictatable before anything has been dictated.
    dictationSpanExtension,
    // Swaps each atom chip between its resting and selected-variant
    // bake to match the text selection — a chip the selection covers
    // paints with the `-selected-rest` tokens so it reads forward of
    // the blue selection wash instead of dissolving into it. Pure DOM
    // `src` mutation ([L06]), no widget rebuild.
    selectedAtomSyncPlugin,
    // Rebakes every atom chip when a session verdict settles, so a session
    // reference nothing on this machine answers for goes dashed where it
    // sits. A baked bitmap can neither subscribe nor cascade, so the widget
    // rebuild is the only door the answer has.
    sessionVerdictRegenPlugin,
    // And re-seats WebKit's caret after that rebuild, which otherwise leaves
    // the next keystroke landing before a chip the caret sits after.
    regenCaretResync,
    // The session chip's phase dot, live. The bake leaves it unpainted and
    // records where it would have gone; this layer places the real
    // `TugSessionPhaseDot` over the gap, so the mark breathes and follows the
    // session while the chip stays the `<img>` WebKit treats as an atom. The
    // layer sits outside `.cm-content` and nothing in it runs per frame.
    sessionDotLayer,
    // Argument-hint ghost slot — reads the resolver thunk (live catalog +
    // local registry) and paints a muted placeholder after a lone accepted
    // command atom (`/devise ┆ type arguments…`). No-op when no resolver is
    // registered (gallery / standalone). [L06] appearance-only widget.
    argumentHintResolverFacet.of(getArgumentHintResolver),
    argumentHintRefreshFacet.of(getArgumentHintRefresh),
    argumentHintPlugin,
    argumentHintTheme,
    // Mid-text slash-command inline ghost completion — paints the muted
    // remainder of the best-matching command after the caret when a `/cmd`
    // run sits anywhere but offset 0 (offset 0 is the descriptive popup's
    // territory). Tab / → accept it as plain text. No-op when no matcher is
    // registered (gallery / standalone). [L06] appearance-only widget.
    inlineCommandMatcherFacet.of(getInlineCommandMatcher),
    inlineCommandGhostPlugin,
    inlineCommandGhostKeymap,
    inlineCommandGhostTheme,
    clipboardExtension(
      getBytesStore,
      onAttachmentError,
      getPastedCommandResolver,
      onPastedOrigins,
    ),
    tugDropExtension(
      host,
      getDropHandler,
      getBytesStore,
      onAttachmentError,
      onJotDrop,
    ),
    keepCaretVisible,
    scrollbarAtCap,
    rowHeightVar,
    undoMenuStatePlugin,
    // `tabMovesFocus` fields swap the "Tab is mine" marker for its opposite:
    // the walk's yield test is structural (any contentEditable owns Tab), so
    // dropping the consume marker alone left the field swallowing Tab into an
    // indent. The release marker is the field saying so out loud.
    initial.tabMovesFocus ? tabReleaseMarker : tabConsumeMarker,
  ];
}

/**
 * Tell the document-level focus walk (`responder-chain-provider`'s capture-phase
 * `focusWalkListener`) that this editing surface owns Tab while it is the active
 * editor. The walk reads `data-tug-tab-consume="true"` on the focused element in
 * capture phase — *before* CM6's own keymaps — and yields Tab to the surface when
 * the marker is present; without it, the walk advances focus and swallows the key.
 *
 * A multi-line editor owns Tab whenever it is focused and editable (Tab indents;
 * the inline ghost / typeahead popup accept it when they are showing) — so the
 * marker tracks focus, not completion state. The single-line `tug-input`
 * deliberately never sets it, so Tab tabs out of those as forms
 * expect. [L06] appearance-zone DOM write — never React state.
 */
const tabConsumeMarker = EditorView.updateListener.of((update) => {
  if (!update.focusChanged) return;
  const owns = update.view.hasFocus && !update.state.readOnly;
  if (owns) {
    update.view.contentDOM.setAttribute(TAB_CONSUME_ATTRIBUTE, "true");
  } else {
    update.view.contentDOM.removeAttribute(TAB_CONSUME_ATTRIBUTE);
  }
});

/**
 * The `tabMovesFocus` counterpart: tell the walk this surface RELEASES
 * Tab, overruling the structural "a contentEditable owns Tab" default.
 *
 * A `contentAttributes` facet rather than an update listener, because this is a
 * standing property of the surface and not a state it enters — the attribute
 * has to be on `contentDOM` from the first paint, and an update listener does
 * not run until something updates.
 */
const tabReleaseMarker = EditorView.contentAttributes.of({
  [TAB_RELEASE_ATTRIBUTE]: "true",
});
