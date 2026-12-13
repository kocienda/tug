/**
 * TugSheet — pane-modal dialog scoped to a single pane.
 *
 * Original component (not a Radix wrapper). Drops from the pane title bar
 * like a window shade. Uses Radix FocusScope for focus trapping. The
 * pane body gets `inert` for keyboard-routing scope; the pane's
 * built-in scrim layer (raised via `useTugPaneScrim()`) provides the
 * visual + pointer dead zone within the host pane. Peer panes remain
 * fully interactive.
 *
 * Compound API: TugSheet (Root) / TugSheetTrigger / TugSheetContent.
 * The panel + slide-in clip portal into the host pane's frame element
 * via `TugPaneFrameContext` so the panel sits inside the pane's
 * stacking context and follows the pane through every move [D19, D20].
 * Modal scope IS the pane — but paint order is not how that is
 * enforced, and is the other way around: a pane holding an open sheet
 * is lifted above every peer for as long as the panel is up. See
 * `tuglaws/pane-model.md`.
 * Open state is internal — consumers open the sheet via
 * `TugSheetTrigger` (click-to-open), an imperative ref handle
 * (`TugSheetHandle.open()`), or the `useTugSheet()` hook's
 * `showSheet()` Promise API. There is no public `open`/`onOpenChange`
 * controlled-mode prop; the sheet owns its own open state and exposes
 * close as a chain action.
 *
 * Imperative hook: useTugSheet() — returns { showSheet, renderSheet }.
 * Call renderSheet() once in your component's JSX; call showSheet() anywhere
 * to present a sheet imperatively and await its result.
 *
 * ## Chain-native close path
 *
 * TugSheetContent registers itself as a responder via
 * `useOptionalResponder` with a `cancelDialog` handler that closes the
 * sheet through the internal context's onOpenChange. Inside the sheet,
 * Escape and Cmd+. dispatch `cancelDialog` through the chain and the
 * walk lands back on the sheet's own handler (routed via the input or
 * other focused-responder's parent chain — the sheet is the parent
 * via ResponderScope). Consumer Cancel/Save buttons inside a sheet
 * dispatch `cancelDialog` directly through the chain to close the
 * sheet, matching the pattern established by TugConfirmPopover and
 * TugAlert. [L11]
 *
 * Rendered outside a `ResponderChainProvider`, `useOptionalResponder`
 * no-ops and Escape/Cmd+. fall back to calling the context's
 * onOpenChange directly. Consumer buttons must provide their own
 * close path (e.g., via the imperative ref) in that case.
 *
 * ## Exclusive sheets — the cover of a run
 *
 * A sheet opened with `exclusive` (see {@link SheetExclusivity}) is not
 * dismissible from any of the paths above: Escape and Cmd+. report the
 * run's own refusal rather than closing it. The host card's modal hold
 * is NOT taken here — the run takes it, for the run's length ([B01]) —
 * and it is that hold a later `showSheet` on this host finds, and that
 * hold the pane's chrome reads to render its controls disabled. The two
 * doors that still work are the ones that belong to the run: the
 * `close(result)` callback handed to the sheet's content, and the host
 * unmounting.
 *
 * ## No observeDispatch subscription — pane-modal semantics
 *
 * Like TugAlert, TugSheet is modal (pane-scoped via the pane's
 * built-in scrim and `inert` on the pane body). External chain
 * activity — including activity in other panes on the same canvas —
 * should not auto-dismiss a sheet the user has opened. The sheet
 * stays open until the user explicitly closes it via a Cancel
 * button, Save button, Escape, or Cmd+.
 *
 * Laws: [L06] appearance via CSS,
 *       [L11] controls emit actions; responders handle actions,
 *       [L16] pairings declared,
 *       [L19] component authoring guide,
 *       [L20] token sovereignty (composes child controls)
 *
 * @see ./internal/floating-surface-notes.ts for the cross-surface
 *      invariants table covering popover / confirm-popover / alert /
 *      sheet and the chain-reactive vs. modal semantic models.
 * @see `arc/tugplan-dev-overlay-framework.md` (#mental-model)
 *      for the system-level architecture covering portals, the
 *      responder chain, focus events, the pane focus controller,
 *      and focus-discipline markers — the five subsystems whose
 *      interaction defines this surface's contract.
 */

import "./tug-sheet.css";

export { SHADE_HEIGHT_DOMAIN } from "./shade-height";
export type {
  SheetExclusivity,
  TugSheetSize,
  TugSheetFoldPresentation,
  TugSheetIconTone,
  TugSheetPresentation,
} from "./tug-sheet/sheet-types";
export { TugSheet, TugSheetTrigger } from "./tug-sheet/sheet-root";
export type {
  TugSheetHandle,
  TugSheetProps,
  TugSheetTriggerProps,
} from "./tug-sheet/sheet-root";
export {
  SHEET_CONTENT_CHANGED_EVENT,
  TugSheetPanel,
  notifySheetContentChanged,
  sheetPanelNaturalHeight,
} from "./tug-sheet/sheet-panel";
export type { TugSheetFaceProps, TugSheetPanelProps } from "./tug-sheet/sheet-panel";
export { TugSheetContent } from "./tug-sheet/sheet-content";
export type { TugSheetContentProps, TugSheetSharedOptions } from "./tug-sheet/sheet-content";
export { useTugSheetClose } from "./tug-sheet/sheet-close";
export { useTugSheet } from "./tug-sheet/sheet-presenter";
export type { ShowSheetOptions } from "./tug-sheet/sheet-presenter";
