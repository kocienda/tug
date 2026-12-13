/**
 * The constants and the module-scoped CodeMirror compartments of
 * `TugTextEditor`, with `tabConfigFor` and the typography-revision theme.
 * Moved out of `tug-text-editor.tsx` verbatim; a compartment is identified
 * by reference, so these stay module-scoped and shared by every editor.
 */

import { Compartment, EditorState } from "@codemirror/state";
import type { Extension } from "@codemirror/state";
import {
  EditorView,
} from "@codemirror/view";
import { indentUnit } from "@codemirror/language";
import type { InputAction } from "@/lib/tug-text-types";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Default focus indication when `focusStyle` is not supplied. */
export const DEFAULT_FOCUS_STYLE = "background" as const;

/** Default Enter-key action. Matches `tug-prompt-input`'s historical default. */
export const DEFAULT_RETURN_ACTION: InputAction = "submit";

/** Default numpad-Enter action. Matches `tug-prompt-input`'s default. */
export const DEFAULT_NUMPAD_ENTER_ACTION: InputAction = "submit";

/**
 * Default maxRows when `maxRows` is not supplied. Matches
 * `tug-prompt-input`'s historical maximum visible rows.
 */
export const DEFAULT_MAX_ROWS = 8;

/** No-op submit handler used when the host omits `onSubmit`. */
export const noopSubmit = (): void => {};

// ---------------------------------------------------------------------------
// Compartments
// ---------------------------------------------------------------------------
//
// Compartments let the React shell reconfigure individual extensions
// (placeholder text, soft-wrap toggle, gutter toggle, read-only toggle)
// without rebuilding the EditorView. Each Compartment is module-scoped
// because CM6 identifies a Compartment by reference — the shell
// dispatches `compartment.reconfigure(newExt)` whenever the
// corresponding prop changes, and CM6 swaps the Compartment's contents
// in place. The view, the document, the selection, the history, and
// every other extension are untouched.
//
// Why module-scope, not per-instance: a Compartment's identity is the
// reference itself; dispatching `reconfigure(...)` on a Compartment
// the view doesn't carry is a no-op. Module-scope means every
// `TugTextEditor` mount uses the same Compartment identities — the
// `buildExtensions` call wraps each one for that particular view
// when the view is constructed, and subsequent `useLayoutEffect`
// passes can reach into the live view and reconfigure.
//
// `Compartment.of(initial)` returns the wrapped extension; we feed
// the initial prop values at view-construction time inside
// `buildExtensions`, then use `compartment.reconfigure(next)` from
// effects on prop change.

/** Reconfigurable placeholder text. Empty extension when no placeholder. */
export const placeholderCompartment = new Compartment();

/** Reconfigurable soft-wrap (`EditorView.lineWrapping` or empty). */
export const lineWrapCompartment = new Compartment();

/** Reconfigurable line-number gutter (`lineNumbers()` or empty). */
export const lineNumbersCompartment = new Compartment();

/**
 * Reconfigurable indent unit + tab width (`softTabs` / `tabSize`). Soft
 * tabs make the Tab key (via {@link tugTabKeyBinding}) advance to the next
 * tab stop in spaces; hard tabs insert a literal `\t`. `tabSize` also sets
 * how a literal tab already in the buffer is rendered and measured.
 */
export const tabConfigCompartment = new Compartment();

/** The `[tabSize, indentUnit]` pair for a soft-tabs / spaces-per-tab pair. */
export function tabConfigFor(softTabs: boolean, tabSize: number): Extension {
  const unit = softTabs ? " ".repeat(tabSize) : "\t";
  return [EditorState.tabSize.of(tabSize), indentUnit.of(unit)];
}

/**
 * Reconfigurable active-line gutter highlight
 * (`highlightActiveLineGutter()` from `@codemirror/view`, or
 * empty). Toggling this on adds a `cm-activeLineGutter` class to
 * the gutter cell of the line containing the cursor. Has no
 * visible effect when no gutter is rendered (i.e. when
 * `lineNumbers` is false), but the two props are independent
 * because future custom gutters may be added separately.
 */
export const activeLineGutterCompartment = new Compartment();

/** Reconfigurable read-only state (`EditorState.readOnly.of(true|false)`). */
export const readOnlyCompartment = new Compartment();

/**
 * Reconfigurable markdown text styling (the lazily-loaded
 * `loadMarkdownTextStyling()` bundle, or empty). Unlike the other view
 * compartments this one carries NO synchronous `initial` seed — its enable
 * is async (the grammar chunk loads on demand), so it always starts empty
 * (`.of([])`) and a single post-mount effect fills or clears it. See the
 * `markdownTextStyling` prop and its effect below.
 */
export const markdownStylingCompartment = new Compartment();

/**
 * The initial revision marker, shared by every editor instance. Only a
 * *reconfigure* needs a freshly-minted prefix (the facet comparison is
 * what flips `mustMeasureContent`); the value the view is BORN with
 * carries no such signal, so all views can share one module. Sharing it
 * keeps a new editor's construction from registering a new style module
 * with style-mod, whose document-mode mount rewrites its whole
 * `<style>` tag — a full-document style invalidation per editor mount.
 */
export const initialTypographyRevTheme: Extension = EditorView.theme({});

/**
 * Reconfigurable geometry-revision marker.
 *
 * Holds an empty `EditorView.theme({})` extension whose contributed
 * style-module identity changes every time a prop-response
 * `useLayoutEffect` reconfigures it. The compartment exists solely
 * to bridge the gap between two state systems:
 *
 *   1. Geometry-affecting props change rendered metrics through
 *      paths CM6 doesn't observe natively:
 *        - **Typography props** (`fontFamily`, `fontSize`,
 *          `lineHeight`, `letterSpacing`) flow through CSS custom
 *          properties on the host wrapper and propagate via
 *          inheritance into `.cm-content`. The browser re-flows
 *          on its own when these change.
 *        - **`lineNumbers`** toggling adds or removes the
 *          line-number gutter, changing the scroller's
 *          clientWidth (and through it the contentDOM's
 *          available width) — affecting per-line wrap counts.
 *        - **`lineWrap`** toggling changes whether `.cm-content`
 *          wraps overflow at all, directly altering per-line
 *          heights for any line that previously overflowed.
 *   2. CodeMirror 6 maintains a private `heightOracle` cache of
 *      the editor's default line-height (read once via
 *      `getComputedStyle` of `.cm-content`) plus per-line height
 *      measurements in its `heightMap`. Gutter row heights,
 *      scroll geometry, and viewport calculations all read from
 *      these caches. CM6 does NOT observe CSS-variable changes
 *      or geometry shifts induced by sibling-extension toggling;
 *      its private `mustMeasureContent` flag is what tells the
 *      next measure pass to re-read computed styles and
 *      per-line rects into the oracle and heightMap.
 *
 * The decisive trigger for that flag — confirmed empirically and
 * by reading CM6's source (`view.update` ~ line 7962 of
 * `@codemirror/view/dist/index.js`) — is:
 *
 *     if (update.startState.facet(theme) != update.state.facet(theme))
 *       this.viewState.mustMeasureContent = true;
 *
 * Each call to `EditorView.theme(spec)` mints a fresh prefix via
 * `StyleModule.newName()` and contributes that prefix string to
 * the `theme` facet. Reconfiguring this compartment with a
 * freshly-built (even empty) `EditorView.theme({})` produces a
 * new prefix → the `theme` facet's resolved value differs by
 * reference → `mustMeasureContent` flips → the next measure
 * pass calls `heightOracle.refresh(...)` against the
 * now-current computed line-height → the heightMap rebuilds
 * with the new oracle values → the gutter plugin picks up the
 * fresh row heights on the post-measure update.
 *
 * No CSS rules go through this theme — its `spec` is `{}`. We
 * don't want it to influence visual rendering; the marker's
 * identity (the per-call prefix) is what CM6 compares, not its
 * stylistic content. The real theme rules live in `tugTheme`
 * from `theme.ts`, which stays as a static extension.
 *
 * Other paths considered and rejected by the trace in
 * `typography-diag.ts`:
 *
 *   - Empty `view.dispatch({})` and `selection: state.selection`:
 *     produce transactions with no facet diff. `mustMeasureContent`
 *     stays false; the measure pass skips the refresh branch.
 *   - `lineNumbersCompartment.reconfigure(tugLineNumbersGutter)`: same
 *     shape — touches the gutter facet but not the theme facet.
 *   - `EditorView.contentAttributes.of({})` reconfigure: CM6
 *     compares `contentAttributes` between updates inside
 *     `viewState.update` (different code path), but
 *     `mustMeasureContent` is set only on the `theme` facet diff.
 *     Confirmed via the trace: the contentAttributes-reconfigure
 *     dispatch fired but produced `heightChanged: false`.
 *
 * Without this bridge, CSS-variable typography changes are
 * invisible to CM6 until the next "real" trigger (the user types
 * a character, scrolls, or the window resizes) — which is the
 * latency the user reported as "I have to click+type to see the
 * gutter update."
 */
export const typographyRevCompartment = new Compartment();
