/**
 * TugListView — windowed list primitive modeled on UIKit's `UITableView`.
 *
 * A framework-level primitive for any surface in tugdeck that renders a
 * list of items: the Dev multi-turn transcript (the first consumer), the
 * session picker (deferred migration), an eventual history panel, a
 * permission/audit log, and so on. The shape borrows directly from
 * UIKit's table-view decomposition — a *data source* enumerates items
 * and their kinds; a *delegate* opinionates on heights, lifecycle, and
 * selection; an imperative handle exposes scroll-into-view; cell
 * renderers are registered per kind so the same data source can mix
 * heterogeneous row shapes through one call site.
 *
 * Laws:
 * - [L02] external state enters React via `useSyncExternalStore` — the
 *   list view subscribes to the data source through that contract.
 * - [L03] registrations events depend on (SmartScroll, ResizeObserver,
 *   lifecycle delegate) land in `useLayoutEffect` so they're in place
 *   before paint.
 * - [L06] appearance changes via CSS / DOM — spacer heights and scroll
 *   position writes go directly to the DOM, not through React state.
 * - [L11] the list view holds no chain handlers in v1; no scroll-action
 *   vocabulary exists yet for it to register against. Cell renderers
 *   may be controls or responders depending on their content.
 *   `delegate.listViewDidSelect` is a control-style action emitted on cell click;
 *   selection state lives with the consumer ([Q06] / [D03]) — except
 *   in opt-in `selectionRequired` mode, where the list view owns a
 *   never-null selected index (local-data zone [L24]; React state is
 *   sanctioned for "selected item in a list") and mirrors it to the
 *   consumer through the `onSelectionChange` state-mirror callback.
 * - [L19] component authoring guide — file pair, module docstring,
 *   exported props interface, `data-slot="tug-list-view"`.
 * - [L20] component-token sovereignty — `--tugx-list-view-*` only;
 *   consumers customize via cascade-scoped overrides.
 * - [L22] store observers may write DOM directly. Streaming-bound cells
 *   observe their stream sources from inside their renderers; the
 *   list view does not push deltas through its own subscribe path.
 * - [L23] scroll position survives DOM-down transitions via the
 *   consumer-supplied `componentStatePreservationKey` written to
 *   `data-tug-scroll-key`.
 * Decisions:
 * - [D01] UITableView lineage; [D02] single-section flat list in v1;
 *   [D03] imperative handle with `scrollToIndex` + `getElementForIndex`;
 *   [D04] cell reuse is a conceptual API — v1 implementation is React
 *   item-keyed mount/unmount; [D07] SmartScroll owns scroll-position
 *   writes; [D08] no chain-driven scroll commands in v1.
 *
 * Row roles:
 * - The data source may classify each item as a `"cell"` (the
 *   default), a `"header"`, or a `"footer"` via the optional
 *   `TugListViewDataSource.roleForIndex` method. Cells with a non-
 *   default role render with `data-list-cell-role` set on the wrapper,
 *   are NOT focusable (`tabIndex={-1}`), and do NOT fire
 *   `delegate.listViewDidSelect` on click or Space/Enter — they are inert
 *   section dividers. Visibility lifecycle (`listViewWillDisplay` /
 *   `listViewDidEndDisplaying`) and ResizeObserver measurement still apply,
 *   so headers and footers participate in windowing math identically
 *   to ordinary cells. Cell renderers may attach their own click
 *   handlers if a header/footer needs an action; the primitive's
 *   gating is purely about wrapper-level selection dispatch. See
 *   `tugplan-session-picker-redesign.md` [D02] for the rationale and the
 *   relationship to a future `numberOfSections` migration.
 *
 * Filtering:
 * - `TugListView` itself does NOT host a search field or own a
 *   filter predicate. UIKit's `UITableView` doesn't either —
 *   `UISearchController` projects a filtered data source the table
 *   consumes. The same split applies here: a host component owns the
 *   search input (a `TugInput` or any other text surface) and
 *   composes a `FilteredTugListViewDataSource` via
 *   `useFilteredDataSource` (in `./use-filtered-data-source.ts`). The
 *   wrapper's filtered enumeration is fed to `<TugListView
 *   dataSource={...} />` in place of the base — the primitive doesn't
 *   know it's filtered, and the consumer doesn't have to teach it.
 *   See `gallery-list-view-filter` for the canonical pattern (host-
 *   owned `TugInput` + `useFilteredDataSource` + `baseIndexFor`-aware
 *   cell renderer).
 *
 * Parts:
 * - This file keeps the public face: this docstring, `TugListViewProps`,
 *   the `forwardRef` component and its root JSX, and the re-exports of
 *   every public type and helper, so importers name only this module.
 * - `tug-list-view/types.ts` — the data source, delegate, cell renderer,
 *   imperative handle and prop value types.
 * - `tug-list-view/row-wrapper.tsx` — the memoized row wrapper and the
 *   per-index callbacks it is handed.
 * - `tug-list-view/constants.ts` — tuning constants and the body's
 *   internal bookkeeping shapes.
 * - `tug-list-view/probe.ts` — the test-surface probe registry and the
 *   extent-floor helpers.
 * - `tug-list-view/helpers.ts` — `blockListScrollKey`, the keyboard-in-list
 *   read, selection resolution, and the content-visibility listener.
 * - `tug-list-view/dom-write-queue.ts` — the module-level attribute-write
 *   queue every list's layout effects drain through.
 * - `tug-list-view/list-view-*.ts` — the pure window, height-index,
 *   height-persistence, keyed-ledger, prepend, page-navigation,
 *   reveal-drift, separator and striping helpers, shared with the
 *   Overview's window.
 * - `tug-list-view/use-window.ts` — `useListViewWindow`, the window this
 *   commit renders: from the kept scroll geometry through
 *   `isMountedIndex`.
 * - `tug-list-view/use-measurement.ts` — `useListViewMeasurement`, the
 *   measurement effects: from the mount tick through the row-gap watch.
 * - `tug-list-view/use-scroll-engine.ts` — `useListViewScrollEngine`, the
 *   `SmartScroll` install through the probe registration.
 * - `tug-list-view/use-commit-bracket.ts` — `useListViewCommitBracket`,
 *   the commit bracket through the growth detector that requests a pin.
 * - `tug-list-view/use-pin-and-restore.ts` — `useListViewPinAndRestore`,
 *   the follow-bottom pin through the `scrollToIndex` correction.
 * - `tug-list-view/use-row-reports.ts` — `useListViewDisplayLifecycle`,
 *   the per-commit display-lifecycle dispatch, and
 *   `useListViewRenderedRangeReport`, the `onRenderedRangeChange` report.
 * - `tug-list-view/use-range-reveal.ts` — `useListViewRangeReveal`, the
 *   rect-space rebase through the reveal's late binds and its two effects.
 * - `tug-list-view/use-handle.ts` — `useListViewHandle`, the one-entry page
 *   step through `useImperativeHandle`.
 * - `tug-list-view/use-focus-engine.ts` — `useListViewFocusEngine`, the
 *   listbox model: the engine focusable, the movement cursor, the key
 *   handler and type-select, and the late binds the handle reaches.
 * - `tug-list-view/use-cell-callbacks.ts` — `useListViewCellCallbacks`,
 *   the per-index cell callback cache and the deferred-selection refs.
 * - The component body calls each part's hook exactly where its region
 *   stood, so hook and effect order is unchanged. What stays here, and why:
 *   - the props, instance state and live refs at the top of the body, which
 *     more than one part reads, so each is declared once and passed in;
 *   - the rendered rows and the middle spacer the JSX reads, because the
 *     spacer is markup and the parts are `.ts`;
 *   - `delegateRef` and `dataSourceRef`, read by both the focus engine and
 *     the cell callbacks;
 *   - `commitMultiSelect`, which the focus engine's key handler calls and
 *     the cell callbacks call, so it is declared above both calls and passed
 *     to each (it is a plain closure, not a hook, so no hook moves);
 *   - the row-layout value, separator, striping and container style, which
 *     only the JSX reads, and the JSX itself.
 */

import "./tug-list-view.css";

import React from "react";
import {
  afterGesture,
  gestureScope,
  useSyncExternalStore,
} from "@/lib/gesture-scope";

import { type MultiSelectIntent } from "./list-multi-select";
import type { CapturedElementAnchor } from "@/lib/resize-episode";
import { SmartScroll } from "@/lib/smart-scroll";
import { pageZoomStore } from "@/lib/page-zoom-store";
import {
  type RevealSeam,
  type VisibleScrollSample,
} from "@/lib/list-view-reveal";

import { HeightIndex } from "./tug-list-view/list-view-height-index";
import {
  coercePersistedHeights,
  seedPersistedHeights,
  type HeightSample,
  type PersistedHeightLedger,
} from "./tug-list-view/list-view-height-persist";
import type { RowRun } from "./tug-list-view/list-view-window";
import { OuterScrollportProvider } from "./internal/outer-scrollport-context";
import {
  ScrollerProvider,
  type Scroller,
} from "./internal/scroller-context";
import {
  useSavedComponentState,
  useSavedRegionScroll,
} from "./use-component-state-preservation";
import {
  TugListRowLayoutProvider,
  type TugListRowDensity,
  type TugListRowSelectionSurface,
  type TugListRowVariant,
} from "./tug-list-row";
import {
  resolveRowSeparator,
  type TugListViewRowSeparator,
} from "./tug-list-view/list-view-separator";
import {
  resolveRowStriping,
  type TugListViewRowStriping,
} from "./tug-list-view/list-view-striping";
import type { FocusPolicy } from "./focus-manager";
import type { TugEnterCommit } from "./tug-vocabulary";
import type { AttachedFilterBinding } from "./attached-filter";
import { cn } from "@/lib/utils";
import { useListViewWindow } from "./tug-list-view/use-window";
import { useListViewMeasurement } from "./tug-list-view/use-measurement";
import { useListViewScrollEngine } from "./tug-list-view/use-scroll-engine";
import { useListViewCommitBracket } from "./tug-list-view/use-commit-bracket";
import { useListViewPinAndRestore } from "./tug-list-view/use-pin-and-restore";
import { useListViewRangeReveal } from "./tug-list-view/use-range-reveal";
import { useListViewHandle } from "./tug-list-view/use-handle";
import { useListViewFocusEngine } from "./tug-list-view/use-focus-engine";
import { useScrollThumb } from "./tug-list-view/use-scroll-thumb";
import { useListViewCellCallbacks } from "./tug-list-view/use-cell-callbacks";
import {
  useListViewDisplayLifecycle,
  useListViewRenderedRangeReport,
} from "./tug-list-view/use-row-reports";
import type {
  TugListViewCellRole,
  TugListViewDataSource,
  TugListViewDelegate,
  TugListViewCellRenderer,
  TugListRevealRequest,
  TugListViewHandle,
  TugListRenderedRange,
  TugListViewSizing,
  TugListViewScrollbar,
  TugListViewFrame,
  TugListViewInset,
  TugListViewScrollPaddingEnd,
  TugListViewPresentation,
} from "./tug-list-view/types";
import { TugListRowWrapper } from "./tug-list-view/row-wrapper";
import {
  DEFAULT_CELL_ROLE,
  type RangeRevealState,
  type ReflowAnchor,
  type CommitGeometry,
  type ConservationEvent,
  type CommitGeometryRecord,
} from "./tug-list-view/constants";
import { resolveSelectionIndex } from "./tug-list-view/helpers";

export type {
  TugListViewCellRole,
  TugListViewDataSource,
  TugListViewDelegate,
  TugListViewCellProps,
  TugListViewCellRenderer,
  TugListRevealOutcome,
  TugListRevealRequest,
  TugListViewHandle,
  TugListRenderedRange,
  TugListViewSizing,
  TugListViewScrollbar,
  TugListViewFrame,
  TugListViewInset,
  TugListViewScrollPaddingEnd,
  TugListViewPresentation,
} from "./tug-list-view/types";
export { blockListScrollKey } from "./tug-list-view/helpers";
export { listViewProbeForScroller } from "./tug-list-view/probe";

// Re-export the `rowSeparator` prop types so consumers import them
// alongside `TugListView` rather than reaching into the internal path.
export type {
  TugListViewRowSeparator,
  TugListViewRowSeparatorConfig,
  TugListViewSeparatorThickness,
} from "./tug-list-view/list-view-separator";

// Same for `rowStriping`.
export type {
  TugListViewRowStriping,
  TugListViewRowStripingConfig,
  TugListViewHeadingBand,
  TugListViewStripeParity,
  TugListViewStripeStrength,
} from "./tug-list-view/list-view-striping";

// The window machinery the Overview shares with the list view [L36]. The
// Overview windows its own surface over the same implementation, so it reads
// these through this door rather than reaching into the directory.
export {
  coldWindow,
  computeWindow,
  EVICT_MOUNT_MARGIN_VIEWPORTS,
  EVICT_RETAIN_MARGIN_VIEWPORTS,
  resolveEvictSegments,
  resolveRowAnchorScrollTop,
} from "./tug-list-view/list-view-window";
export type { MeasureLedger, RowRun } from "./tug-list-view/list-view-window";
export {
  capturePersistedHeights,
  carryPersistedHeights,
  coercePersistedHeights,
  heightSamplesMatch,
  seedPersistedHeights,
} from "./tug-list-view/list-view-height-persist";
export type {
  HeightSample,
  PersistedHeightLedger,
} from "./tug-list-view/list-view-height-persist";
export { KeyedHeightLedger } from "./tug-list-view/list-view-keyed-ledger";
export { computePageNavigation } from "./tug-list-view/list-view-page-navigation";

// ---------------------------------------------------------------------------
// Component props
// ---------------------------------------------------------------------------

/** What Enter does on the list's cursor row — the part of `TugEnterCommit` the list supports. */
export type TugListViewEnterCommit = Extract<TugEnterCommit, "act">;

/**
 * Props for the `TugListView` component. Generic over the data-source
 * type so consumers with typed adapters get matched cell-renderer
 * props without manual casts.
 */
export interface TugListViewProps<
  DS extends TugListViewDataSource = TugListViewDataSource,
> extends Omit<React.HTMLAttributes<HTMLDivElement>, "children" | "role" | "style" | "tabIndex"> {
  /** The data source that drives the list. */
  dataSource: DS;

  /** Optional behavioral hooks. */
  delegate?: TugListViewDelegate;

  /**
   * Map of kind → cell renderer component. The list view dispatches
   * each rendered index through `cellRenderers[dataSource.kindForIndex(index)]`.
   * A kind returned by `kindForIndex` that has no entry here is a
   * runtime error in v1 — the cell renders nothing and a console
   * warning fires.
   */
  cellRenderers: Record<string, TugListViewCellRenderer<DS>>;

  /**
   * The one key the list's saved state is filed under, for the [A9]
   * state-preservation protocol ([L23]). Written to `data-tug-scroll-key`
   * on the scroll container so cold-boot / cross-pane move restores scroll
   * position into `bag.regionScroll[componentStatePreservationKey]`.
   *
   * An evicting list whose data source has `persistentIdForIndex` also
   * persists its measured row heights in the card's state bag, under the
   * derived key `<componentStatePreservationKey>-heights`, so a reopened or
   * relaunched list windows from its first commit against real heights
   * instead of draining every row it has never measured. Without that
   * method, or outside eviction mode, no heights are saved. Heights
   * recorded at another width, zoom factor or row gap seed stale and drain.
   *
   * Must be unique within the enclosing card subtree; cards mounting
   * two `TugListView` instances pass distinct keys (e.g.
   * `"session-card-transcript"` vs `"session-card-history"`), and a
   * block that can appear more than once in a card derives its key
   * from its own identity ({@link blockListScrollKey}).
   *
   * @default "tug-list-view"
   */
  componentStatePreservationKey?: string;

  /**
   * Forwarded class name for cascade-scoped customization. Consumers
   * tune list-view tokens for their instance via a wrapping selector,
   * not by reaching into the primitive's CSS ([L20]).
   *
   * @example
   * <div className="session-card-transcript">
   *   <TugListView ... className="session-card-transcript-list" />
   * </div>
   */
  className?: string;

  /**
   * Optional content rendered INSIDE the scroll container, above the first
   * row — a permanent leading element that scrolls with the content (it is
   * off-screen when scrolled down, and the first thing reached at the top).
   * Unlike a `"header"`-role data-source row, it is NOT indexed: it takes no
   * row slot, so it never perturbs `numberOfItems`, the row keys, or the
   * turn-addressing / anchor-depth math. Constant-height by contract — the
   * scroll-anchor measures rows, and a constant element above row 0 shifts
   * every row uniformly, so save/restore stays exact as long as it is always
   * present. Used by the dev transcript for its permanent Z0 strip.
   */
  leading?: React.ReactNode;

  /**
   * A permanent, un-indexed element rendered AFTER the last row, inside the
   * scroller (so a consumer that reads `useScroller()` resolves the list's
   * scroll façade) and after the cells so it rides the live edge. Un-indexed
   * like {@link leading}, so it never perturbs `numberOfItems` or the
   * anchor math. A permanent tail slot for a consumer's live-edge chrome.
   */
  trailing?: React.ReactNode;

  /**
   * Initial auto-follow-bottom intent. When `true`, the list view
   * pins to the bottom on mount and on every data-source growth /
   * height-index update while the last item is in the rendered
   * window — until the user scrolls up, at which point SmartScroll
   * disengages and the user owns the scroll position. Idle-at-bottom
   * re-engagement is also SmartScroll's job ([D07]).
   *
   * Default `false` — matches `UITableView`'s natural "start at top"
   * behavior. Streaming/transcript consumers (where the user is
   * meant to read the latest content) opt in by passing `true`.
   *
   * **Inert on a keyboard-selection list.** When the list is a selection
   * container — authored into a `focusGroup`, made `keyboardSubordinate` to
   * a filter, or `singleSelect` — `followBottom` is forced off regardless of
   * what is passed. The movement cursor owns the scroll position there, so
   * follow-bottom would yank every ArrowUp back to the live edge (scrolling
   * the selected row out of view). Passing both logs a dev warning. Only a
   * scroll-only stream (no cursor) may follow the bottom.
   *
   * @default false
   */
  followBottom?: boolean;

  /**
   * Freeze the per-commit scroll-geometry battery while a batch load is
   * in flight or still settling. While `true`, the growth pin and the
   * anchor-state writer stand down — neither reads `scrollTop` /
   * `scrollHeight`, so a batch that commits many turns and then settles
   * every cell's measured height does not force a synchronous
   * full-transcript layout on each of those commits. Placement during
   * the batch is owned by the restore path; on the falling edge the list
   * does one pin + one anchor write.
   *
   * Set across the transcript's restore replay, every "load previous"
   * bracket, *and* the post-reveal height settle that follows — see
   * `delegate.listViewDidSettleBatch`, which marks the end of that settle so the consumer
   * can release this. Leave `false` for live streaming, where new turns
   * follow the bottom normally.
   *
   * @default false
   */
  batchLoading?: boolean;

  /**
   * Observe auto-follow-bottom intent. Invoked once on mount with the
   * initial state, then on every SmartScroll follow-bottom transition
   * — user scroll-up disengages; idle / gesture-end / explicit jump
   * re-engage. `following === false` means the user has scrolled away
   * from the live edge — the signal a "jump to latest" affordance keys
   * its visibility on.
   *
   * [L06] consumers drive appearance from this callback through DOM
   * attributes, never React state — follow-bottom intent must not
   * round-trip through render.
   */
  onFollowBottomChange?: (following: boolean) => void;

  /**
   * Fires on the transition in/out of the top edge — `atTop === true`
   * when the scroll position reaches the very top of the content. The
   * "load previous" affordance keys its visibility on this so it shows
   * only when the user has scrolled up to the oldest loaded message,
   * never pinned.
   *
   * [L06] consumers drive appearance from this callback through DOM
   * attributes, never React state — same discipline as
   * `onFollowBottomChange`.
   */
  onAtTopChange?: (atTop: boolean) => void;

  /**
   * Fires whenever the set of mounted rows changes — on scroll re-window, on
   * measured-height shifts that move the window, and on data-source updates
   * that change membership. This is the general seam for work that decorates
   * the LIVE DOM of the currently-mounted cells and therefore must re-run every
   * time the window turns over: find/search highlighting, media autoplay,
   * viewport telemetry, lazy media. None of that can act on windowed-out rows,
   * so a one-shot pass is never enough — this callback is the "re-run now"
   * signal.
   *
   * Contract:
   * - Reports the contiguous mounted range as {@link TugListRenderedRange}
   *   (inclusive `firstIndex`/`lastIndex`, `-1`/`-1` when empty) plus the live
   *   `itemCount`, so a consumer can tell a partial window from "the whole list
   *   fits" without a second read.
   * - Fires in a **layout effect after the new window has committed**, so
   *   `getElementForIndex(i)` resolves for every `i` in `[firstIndex,
   *   lastIndex]` by the time it runs — decorate synchronously, no flash of
   *   undecorated content ([L03]).
   * - **Deduped**: does not fire when the rendered range is unchanged between
   *   renders. Fires once on mount with the initial window.
   * - [L06] consumers drive appearance from this callback through the DOM /
   *   Custom Highlight registry, never React state.
   */
  onRenderedRangeChange?: (range: TugListRenderedRange) => void;

  /**
   * Skip windowing — render every cell in document order with no
   * spacers, no overscan, no `computeWindow` math. Use for lists
   * where rendering every cell is acceptable (transcripts, settings
   * groups, small fixed inventories) and the windowing-induced layout
   * instability is not.
   *
   * Why this exists: windowed rendering relies on
   * `listViewEstimatedHeightForKind` for cells outside the rendered range,
   * then corrects to the true measured height the first time each
   * cell enters the window (`ResizeObserver` populates `heightIndex`
   * on observation). Each first-time-measured event shifts
   * `scrollHeight` by `(measured − estimate)` pixels. The cumulative
   * effect — visible as a "bounce" on relaunch and as scroll-position
   * jitter when wheeling near the bottom of a freshly-loaded
   * transcript — disappears entirely when every cell is rendered
   * from mount, because `heightIndex` is fully populated before the
   * user can interact and never reverts to estimates.
   *
   * Default `false` — windowing is the right choice for unbounded
   * lists (gallery feeds, large logs). Dev's transcript opts in
   * with `inline` because turn counts are small and visual stability
   * matters more than DOM weight. The choice is per-instance, not
   * per-itemCount: a consumer that knows its data is bounded picks
   * `inline`; a consumer that may grow unboundedly stays windowed.
   *
   * @default false
   */
  inline?: boolean;

  /**
   * Inline-mode rendering relief: let the engine skip STYLE/LAYOUT/PAINT
   * for cells far outside the viewport via `content-visibility: auto`,
   * while every cell stays mounted at its REAL measured height.
   *
   * The no-estimates contract holds: a cell becomes skippable only
   * AFTER its true height lands in the `HeightIndex` (the same
   * `ResizeObserver` delivery that has always measured cells), and that
   * exact measurement is written as the cell's
   * `contain-intrinsic-size: auto <measured>px` — so a skipped cell
   * occupies precisely the pixels it last rendered at, `scrollHeight`
   * is still the true sum of row heights, and the scrollbar never
   * shifts. A container WIDTH change invalidates the stamps (heights
   * reflow with width): every cell drops back to full rendering,
   * re-measures, and re-arms.
   *
   * Why this exists: `inline` mounts thousands of transcript rows, and
   * each row's sticky chrome participates in WebKit's per-update
   * compositing-overlap recompute whether or not the row is anywhere
   * near the viewport. Skipped subtrees drop out of style, layout, AND
   * that compositing walk — bounding the per-frame cost by the
   * viewport, not the transcript length — while find-in-page,
   * `scrollIntoView`, selection, and accessibility still see the full
   * DOM (the `content-visibility: auto` contract).
   *
   * @default false
   */
  offscreenSkip?: boolean;

  /**
   * Inline-mode footprint relief: UNMOUNT the rows outside the scrollport
   * ± a pixel margin and stand spacers in their place. Requires `inline`;
   * ignored (with a dev warning) without it.
   *
   * `offscreenSkip` stops an offscreen row from being styled, laid out,
   * and painted, but the row still exists: a WebCore element, a render
   * object, a computed style, and a React fiber per node. On a restored
   * transcript that mounted representation is the dominant heap term —
   * a session whose visible text is under a megabyte can hold tens of
   * thousands of nodes, and the resident footprint that produces is what
   * drives WebKit's periodic memory purge (and the style-recalc stall
   * that follows it). Eviction releases all four.
   *
   * No commit mounts the whole list. This reverses the earlier
   * no-estimates contract, under which a row with no measured height was
   * never in a spacer: a missing run mounted whole in the commit it
   * appeared, and a cold ledger rendered every row. Now a row with no
   * height stands in its spacer at the ledger's median height (the
   * delegate's per-kind estimate while the ledger holds none) and drains
   * exactly as a stale one does: through *measure segments*, one capped
   * run per commit nearest the window (`resolveEvictSegments`), mounted
   * beside the window and released once measured. A commit with no
   * geometry to window against — before the scroller exists, or a list
   * that mounts hidden — renders a cold window of a few rows at the tail
   * or the saved anchor (`coldWindow`), and a batch load windows like any
   * other commit.
   *
   * A width change that re-wraps the rows keeps every height as stale
   * rather than wiping it. Stale and missing rows alike drain while the
   * reader's place is held by a restore target, and the geometry is exact
   * again once the drain ends.
   *
   * Rows leave the window at a wider margin than they enter it, so a
   * row hovering at the boundary cannot churn; rows holding the user's
   * selection or focus are pinned into the window and never evicted.
   *
   * Every other inline-mode subsystem stays live: follow-bottom,
   * batch-load freeze, front-insert compensation, and `offscreenSkip`
   * stamping on the rows that remain mounted.
   *
   * @default false
   */
  evictOffscreen?: boolean;

  /**
   * Names whatever decides how tall rows are besides their data and the
   * list's width: a display setting that hides or folds part of a row. When
   * it changes, every measured height is stale at once, those of unmounted
   * rows among them, so the list re-measures every row as it does after a
   * width change, holding the reader's place while it does. Without it an
   * unmounted row comes back at a height its spacer did not have, and what
   * is on screen jumps by the difference.
   *
   * Changing it remounts nothing. Leave it out when no such setting exists.
   */
  rowLayoutKey?: string;

  /**
   * Whether cells are interactive. `true` (default) is the picker shape —
   * `cell`-role rows are focusable (`tabIndex={0}`) and show the row hover
   * affordance. Set `false` for a **read-only listing** (e.g. `/skills`,
   * `/agents`): every row becomes inert — not in the tab order
   * (`tabIndex={-1}`) and no hover highlight — so the surface doesn't imply a
   * click that does nothing. Publishes `data-interactive="false"` on the root
   * for the CSS that suppresses the hover fill. `delegate.listViewDidSelect` is
   * independent of this flag (a read-only list simply omits the delegate).
   * @default true
   */
  interactive?: boolean;

  /**
   * Row presentation for descendant `TugListRow`s. One prop that
   * picks a coherent row treatment and publishes it two ways:
   *
   *  - **CSS** — writes `data-row-variant` on the scroll container so
   *    `tug-list-view.css` can scope the inter-row gap and the
   *    divider. `"flush"` collapses the row gap to zero and draws a
   *    1px hairline below every cell but the last — the edge-to-edge
   *    iOS-`UITableView.plain` treatment. `"pill"` sets a small
   *    inter-row gap and draws no dividers, since each `TugListRow`
   *    paints its own border.
   *  - **Context** — publishes the variant through
   *    `TugListRowLayoutContext`, so a `TugListRow` rendered by a
   *    cell renderer inherits it without every cell repeating
   *    `variant`.
   *
   * Omitted ⇒ no `data-row-variant` attribute and no context: the list
   * keeps its default comfortable row gap with no dividers, and a
   * descendant `TugListRow` falls back to its own `variant` prop.
   * Omitting the prop is therefore byte-identical to the
   * pre-`rowVariant` behavior — every existing consumer is unaffected.
   *
   * @selector [data-row-variant="flush"] | [data-row-variant="pill"]
   */
  rowVariant?: TugListRowVariant;

  /**
   * How the list sizes itself on the block axis. `"fill"` (default) takes
   * its bounded parent's height and scrolls inside it — the primitive is its
   * own scroll container. `"content"` stands at the sum of its rows and
   * leaves the scrolling to an ancestor: a sheet body, a block, a picker
   * that caps its own height.
   * @selector [data-sizing="content"]
   * @default "fill"
   */
  sizing?: TugListViewSizing;

  /**
   * Keep the scrollbar's track reserved at all times, so the content width
   * never changes when the bar arrives. With classic scrollbars the track is
   * always laid out; with overlay scrollbars nothing is reserved either way,
   * so the column is still for both.
   * @selector [data-reserve-scrollbar]
   * @default false
   */
  reserveScrollbar?: boolean;

  /**
   * Who draws the scrollbar. `drawn` hides WebKit's bar, keeps its 12px lane
   * as padding (so the rows' width does not move), and draws a thumb in that
   * lane whose drag, track paging and Option-press jump the list owns. Use it
   * on a long list a reader drags through: WebKit's own thumb drag ignores the
   * transform View › Zoom puts on the deck root, so under a zoom its thumb
   * runs the zoom factor × the pointer. The lane is always reserved, as
   * `reserveScrollbar` reserves it.
   * @selector [data-scrollbar="drawn"]
   * @default "native"
   */
  scrollbar?: TugListViewScrollbar;

  /**
   * Hide the list's paint while keeping its layout. Cells still mount and are
   * measured and the scroll restore still resolves, so a host waiting on a
   * replay can reveal a settled list in one frame. The subtree is never
   * unmounted ([L06], [L26]).
   * @selector [data-concealed]
   * @default false
   */
  concealed?: boolean;

  /**
   * The id of the one cell holding a pending interaction, such as a dialog
   * the user must answer. While set, every other cell of this list (never a
   * nested list's) dims and stops taking the pointer, so the modal cell is
   * the one live island; the scroller still scrolls. An id that names no
   * row of the list dims every row, for an interaction held outside it.
   * `null` or absent, no cell is modal ([L06]: the wash is CSS over
   * attributes, and only the modal row's wrapper re-renders).
   * @selector .tug-list-view-window[data-modal-cell] > .tug-list-view-cell:not([data-modal])
   * @default null
   */
  modalCell?: string | null;

  /**
   * How the list presents itself. `"rail"` is a sidebar card's list: it
   * stands at its rows' height and hands its overflow to the card root (no
   * scroller of its own, on either axis), and under `rowVariant="flush"` its
   * row hairlines show on every row, the selected one included.
   * @selector [data-presentation="rail"]
   * @default "default"
   */
  presentation?: TugListViewPresentation;

  /**
   * The list's own border, drawn by the scroller itself so the rows clip to
   * its rounded corners. On keyboard focus the list's ring recolors the frame
   * rather than standing outside it as a second edge.
   * @selector [data-frame="muted"] | [data-frame="field"]
   * @default "none"
   */
  frame?: TugListViewFrame;

  /**
   * `"none"` drops the list's inline padding, its block-axis breathing room,
   * and its gap between rows, so the rows (and their selection fill and
   * dividers) reach the list's edges. The end scroll padding is not an inset
   * and stays; `scrollPaddingEnd` says whether the list keeps it.
   * @selector [data-inset="none"]
   * @default "default"
   */
  inset?: TugListViewInset;

  /**
   * The room kept past the last row when a row is scrolled into view.
   * `"none"` keeps none, for a list that stands at its content inside an
   * ancestor that scrolls it.
   * @selector [data-scroll-padding-end="none"]
   * @default "default"
   */
  scrollPaddingEnd?: TugListViewScrollPaddingEnd;

  /**
   * The most the list grows to before it scrolls, as a CSS length (a number is
   * pixels). Meaningful with `sizing="content"`, where the list otherwise
   * stands at the sum of its rows.
   */
  maxHeight?: number | string;

  /**
   * Row density published to descendant `TugListRow`s through
   * `TugListRowLayoutContext` — `compact` collapses the block padding
   * to a hairline for long enumerations (a commit's file list). A row
   * may still override with its own `density` prop. Omitted ⇒ no
   * context density; rows fall back to `regular`.
   *
   * @selector .tug-list-row[data-density="compact"]
   */
  rowDensity?: TugListRowDensity;

  /**
   * Row-divider control. Lifts the hardcoded `flush` hairline into a
   * tunable prop:
   *
   *  - omitted ⇒ today's behavior exactly — the `flush` layout draws a
   *    hairline below each cell but the last; other layouts draw none.
   *  - `{ thickness?, color? }` ⇒ draw a divider below each cell but
   *    the last (in any layout) at the named thickness (`"hairline"` =
   *    1px, `"thin"` = 1.5px, `"medium"` = 2px) and optional color
   *    override. Publishes `data-row-separator="on"`.
   *  - `"none"` ⇒ no divider, even under `rowVariant="flush"`. Publishes
   *    `data-row-separator="none"`.
   *
   * The resolved thickness / color are written to the
   * `--tugx-list-view-divider-*` tokens on the scroll container ([L06]).
   *
   * @selector [data-row-separator="on"] | [data-row-separator="none"]
   */
  rowSeparator?: TugListViewRowSeparator;

  /**
   * Alternating row tint — the other way to separate rows in a dense list.
   * A divider spends a line BETWEEN rows; a stripe tints every other row, so
   * the eye tracks across a one-line row by its band instead of by counting
   * hairlines. The two are independent: a list may carry both, either, or
   * neither, and a list that stripes usually wants `rowSeparator="none"`.
   *
   *  - omitted / `"none"` ⇒ no striping; every row sits on the host surface.
   *  - `"faint"` | `"subtle"` | `"medium"` | `"strong"` ⇒ band every other row
   *    at 2% / 4% / 7% / 11% of the surface's own text color.
   *  - `{ strength: 5.5 }` ⇒ any wash alpha as a percent, for landing between
   *    the named rungs.
   *  - `{ color, baseColor }` ⇒ skip the washes and paint explicit colors.
   *
   * BOTH parities are painted — odd rows wash toward the surface's foreground,
   * even rows toward its content surface. Washing only one parity and leaving
   * the other on the host surface is the obvious construction and it is wrong:
   * it puts one step between neighbours, which the eye can only resolve when
   * it repeats, so a long list looks banded while a two-row list looks like
   * two identical rows. Parity comes from the row's ABSOLUTE data-source index
   * (`data-row-parity` on the cell wrapper), never from `:nth-child`, which
   * under windowing would flip the bands as the rendered range slides. A
   * sectioned list overrides that default through
   * `TugListViewDelegate.listViewStripeParityForIndex`, so each section counts its
   * bands from its own top and its heading takes none.
   *
   * A selected row drops its band: the selection fill is a translucent wash,
   * and letting the stripe tint through it would make the same selection paint
   * two different colors depending on which row it landed on.
   *
   * @selector [data-row-striping="on"] .tug-list-view-cell[data-row-parity="odd"]
   */
  rowStriping?: TugListViewRowStriping;

  /**
   * Text size for every row in the list — one number for the title, the
   * subtitle, and any label a cell renderer puts in the content column.
   *
   * A number is taken as px; a string is used verbatim, so a token reference
   * (`"var(--tug-font-size-xs)"`) works. Written to
   * `--tugx-list-row-font-size` on the container, which the rule below
   * consumes at a specificity that outranks `TugLabel`'s own `size` prop —
   * that is the point of the prop: a dense list sets its measure once rather
   * than every cell renderer choosing a label size and hoping they agree.
   *
   * Omitted ⇒ no attribute and no token: every label keeps the size its own
   * `size` prop asked for, so existing lists are unchanged.
   *
   * @selector [data-row-text-size] .tug-list-row-content
   */
  rowTextSize?: number | string;

  /**
   * Draw an accent-colored border around the selected row(s). Published
   * to descendant `TugListRow`s through `TugListRowLayoutContext`, so a
   * cell renderer's row picks it up without repeating it. A row may
   * still override with its own `selectedAccent` prop. Default `false`.
   *
   * `flush` rows paint an inset `box-shadow` (no box-model change, so
   * moving the selection never reflows the list); `pill` rows swap their
   * border color.
   *
   * @default false
   * @selector .tug-list-row[data-selected="true"][data-selected-accent="true"]
   */
  selectedAccent?: boolean;

  /**
   * Which surface carries row selection in this list. Published to descendant
   * `TugListRow`s through `TugListRowLayoutContext` (a row may still override
   * with its own prop), and stamped on the list root so the list's own chrome
   * can account for it.
   *
   *  - `"fill"` (default) — the picker idiom: the selected row wears the
   *    selection fill, and the hairline dividers touching it drop so the fill
   *    reads as one clean block.
   *  - `"control"` — selection rides each row's leading radio / checkbox and
   *    no row is filled (see `TugListRow`'s `selectionSurface`). With no fill
   *    there is no block for a divider to interrupt, so **every** divider
   *    stays drawn — including around the list's own selected index, whose
   *    suppression otherwise reads as randomly missing separators.
   *
   * @default "fill"
   * @selector .tug-list-view[data-selection-surface="control"]
   */
  selectionSurface?: TugListRowSelectionSurface;

  /**
   * Opt the list view into UITableView-style mandatory selection:
   * the list **always** has exactly one selected row. On mount (and
   * whenever the data source changes) the list seeds selection to the
   * first selectable row — the first index whose `roleForIndex` is
   * `"cell"`, headers/footers skipped — and it never lets selection
   * fall back to "nothing." A click / Space / Enter on a cell moves
   * the selection; if the currently-selected row leaves the data
   * source (or its role changes), selection re-seeds to the first
   * selectable row rather than clearing.
   *
   * Selection is then list-view-owned state (local-data zone [L24]),
   * surfaced to the consumer through `onSelectionChange`. The
   * selected row's wrapper carries `data-selected="true"` for
   * cascade-scoped styling.
   *
   * Default `false` — the list view owns no selection and behaves
   * exactly as before: `delegate.listViewDidSelect` is a fire-and-forget
   * control action and the consumer holds whatever selection model
   * it wants.
   *
   * @default false
   * @selector .tug-list-view-cell[data-selected="true"]
   */
  selectionRequired?: boolean;

  /**
   * State-mirror callback for `selectionRequired` mode — fires with
   * the owned selected index whenever it changes (the initial seed,
   * a click, or a re-seed after the prior row left the data source).
   * Modeled on Radix's `onOpenChange`: it reports list-view-owned
   * state outward, it is not a user-interaction callback (those route
   * through the chain / `delegate.listViewDidSelect`). No-op when
   * `selectionRequired` is `false`.
   */
  onSelectionChange?: (index: number) => void;

  // ---- Focus participation — the listbox model ----
  //
  // When authored into a `focusGroup`, the list is ONE item-container stop in the
  // engine Tab walk (like TugAccordion / TugRadioGroup): Tab lands the ring on
  // the scroll container, Up/Down/Home/End/Page move a **movement cursor**
  // (`data-key-cursor`) over the cell rows — scrolling each into view — Space
  // **selects** the cursor row (`data-selected`), and Enter **descends** into a
  // row whose content has navigable focusables (a non-trapped scope; Escape
  // ascends) or else **activates** it (`delegate.listViewDidSelect`). The ring stays on
  // the list and never moves onto a row; the cursor is appearance-only, projected
  // straight to the DOM ([L06]/[L22]). When omitted, the list is a plain scroll
  // container with native per-row focus stops (today's un-authored behavior).

  /**
   * Focus group this list is authored into. When set, the list registers
   * the scroll container as a single item-container stop and engages the cursor /
   * Space-select / Enter-descend model above. Supplied by the surface that owns
   * the Tab order. Mutually exclusive with {@link keyboardSubordinate} (which
   * wins — a subordinate list never self-registers).
   */
  focusGroup?: string;
  /** Order within {@link focusGroup}. Defaults to 0 (registration order breaks ties). */
  focusOrder?: number;
  /**
   * Walk policy when registered: `accept` (default) is an ordinary Tab stop;
   * `skip` is reachable only in accessibility mode.
   */
  focusPolicy?: FocusPolicy;
  /**
   * Make the list **subordinate** to an external focus owner (a filter input that
   * owns the key view + ring). The list contributes ZERO Tab stops — the scroll
   * container and every cell wrapper are `tabIndex=-1` and the container registers
   * no engine focusable — while selection still lives on the row
   * (`selectionRequired` / `data-selected`). The picker shape. Wins over
   * {@link focusGroup} if both are set.
   * @default false
   */
  keyboardSubordinate?: boolean;

  /**
   * Single-select keyboard model — the picker shape. When set
   * (and the list is authored into a {@link focusGroup}), the list is a
   * single-selected-row container: the **arrow / Home / End / Page** keys move
   * the cursor *and* commit selection on the landed row (selection follows the
   * cursor — no separate Space step), and the container does **not** consume
   * `Enter` — it declares the engine's single-select flag so Return falls through
   * to the surface's default action (the `persistentDefaultRing` button).
   * On gaining the key view the list seeds the cursor + selection onto
   * {@link initialSelectedIndex} (the currently-active row) when given, else the
   * first selectable row, so there is always exactly one selected row and the
   * arrows start from the right place.
   *
   * Omitted leaves the default multi-select / descend cursor model
   * (arrows move a distinct cursor, Space selects, Enter acts/descends).
   *
   * @default false
   */
  singleSelect?: boolean;

  /**
   * Opt into **consumer-owned multi-select**: the host holds the selected-id
   * set and receives selection intents, and the list renders the set.
   *
   * The set is the host's because it outlives the list — the Cards section's
   * selection is what the deck's layout verbs act on, and it must survive the
   * section collapsing away. The list is a view of it, per [L02]; every member
   * row is stamped `data-selected`, and the paint is CSS's ([L06]).
   *
   * Three intents, and the list never decides between them twice: a ⌘-click
   * toggles membership, a ⇧-click (or ⇧+Arrow / Home / End) extends from the
   * anchor, and a plain click picks. The modifiers come off the gesture record,
   * and the rule is `multiSelectIntentFor`.
   *
   * `onPick` is deliberately NOT `delegate.listViewDidSelect`: a plain click means both
   * things (pick this row AND front its card) while a modifier click means only
   * the first, so the two callbacks fire on different gestures.
   *
   * Each intent returns whether it TOOK the row. A list may hold rows that are
   * not selection material — this data source files its group headers as
   * `"cell"` on purpose, so the arrow walk reaches them — and only the consumer
   * knows which those are. Answering `false` puts the gesture back on the
   * ordinary `delegate.listViewDidSelect` path, so Space on a group header still folds
   * the group instead of quietly selecting nothing.
   *
   * `onClear` is Escape's, and it is why the set can be taken back the same way
   * no matter how it was built: while the list holds the keyboard and the set is
   * non-empty, the list CAPTURES Escape ahead of every rung of the engine's
   * Escape ladder, so "leave the keyboard mode" can never spend the press the
   * user meant for the selection. Return `true` if the press cleared something.
   */
  multiSelect?: {
    readonly selectedIds: ReadonlySet<string>;
    readonly onPick: (id: string) => boolean;
    readonly onToggle: (id: string) => boolean;
    readonly onExtendTo: (id: string) => boolean;
    readonly onClear: () => boolean;
    /**
     * Whether a set stands at all, when `selectedIds` cannot answer that.
     *
     * `selectedIds` is a projection over the rows this list is currently
     * showing, so a consumer whose set outlives its rows — filtered out,
     * inside a folded group — reports an empty projection over a set that is
     * very much still there. Escape must clear it anyway: what the user is
     * taking back is the set, not the part of it they can see.
     *
     * Consulted only by the Escape gates (the `captures` claim and
     * `handleListKey`). Painting stays on `selectedIds`, which is the right
     * answer for "which visible rows are filled". Omit it and the size of
     * `selectedIds` answers, which is correct for a list whose set is its rows.
     */
    readonly hasSelection?: () => boolean;
  };

  /**
   * The movement cursor moved, or stopped being anywhere.
   *
   * Fires with the cursor row's id while this list holds the keyboard, and with
   * `null` the moment it does not — the same gate the cursor's own paint runs
   * (`projectCursor`), so the callback and what the user can see never
   * disagree. A consumer that wants to answer "which row is the keyboard on
   * right now" reads it from here rather than querying the DOM for
   * `data-key-cursor`.
   *
   * The cursor is engine state and moves on every arrow, so this is a DOM-rate
   * notification: do not set React state from it. Publish it somewhere
   * imperative and read it when a gesture asks.
   */
  onCursorChange?(id: string | null): void;

  /**
   * Carry the selection with the movement cursor on a `selectionRequired` list
   * — the arrow / Home / End / Page keys commit the landed row exactly as they
   * do under {@link singleSelect}, so the fill and the cursor bar are never on
   * two different rows.
   *
   * The two modes differ in what the list does with Enter and Space, not in how
   * selection moves: a `singleSelect` list is a picker whose cursor IS its
   * selection, while a `selectionRequired` list keeps its own Enter (open) and
   * Space (the consumer's reserved key) and merely wants its one owned selected
   * row to follow the keyboard. Without this the cursor roves ahead of a fill
   * left behind on the last clicked row, and the section verbs — which act on
   * the CURSOR — read as acting on some other row than the one lit.
   *
   * Ignored unless {@link selectionRequired} is set; a `singleSelect` list
   * already behaves this way.
   *
   * @default false
   */
  selectionFollowsCursor?: boolean;

  /**
   * The row the movement cursor seeds onto when the list first gains the key view
   * — the currently-active choice. Honored for ANY authored list (not only
   * `singleSelect`): a consumer whose selection lives outside the list points the
   * opening cursor at the chosen row instead of the top. A value that is not a
   * selectable (`"cell"`-role) row falls back to the first selectable row. The
   * seed is cursor-only; only a `singleSelect` + `seedSelection` list also commits
   * the seeded row.
   */
  initialSelectedIndex?: number;

  /**
   * Commit the seeded row's selection when the {@link singleSelect} list first
   * gains the key view — for a surface whose list IS the opening default and
   * needs its default action enabled on open (a pick-first picker: the rewind
   * turn list auto-selects its first turn so Rewind enables and its ring lights).
   * Ignored unless `singleSelect` is set.
   *
   * Default `false` — the gain-seed only *lands the cursor*; selection then
   * follows explicit arrow movement. Leave it off when merely cycling the key
   * view onto the list must not commit a row (a recents list that would
   * otherwise overwrite a typed path the instant it gains focus).
   *
   * @default false
   */
  seedSelection?: boolean;

  /**
   * How **Enter** on the cursor row behaves when the list is authored into a
   * {@link focusGroup} (the multi-select item-group shape). By default an
   * item container does not consume Enter — it bubbles to the scope's default
   * button. Opt in here when the list IS the surface's commit-advance control:
   *
   *  - `"act"` — Enter performs a DISTINCT act, routed to
   *    {@link TugListViewDelegate.listViewDidActivate}, separate from Space's
   *    {@link TugListViewDelegate.listViewDidSelect}. The list still commits its own
   *    selection on the cursor row first. For a list whose Space (toggle) and
   *    Enter (commit-and-advance) differ — the question wizard's multi-select
   *    options.
   *
   * Ignored unless the list is registered into a `focusGroup` and not
   * `singleSelect` (a single-select list never consumes Enter; Right is its
   * descend gesture).
   *
   * @default undefined (Enter bubbles to the scope default)
   */
  commitOnEnter?: TugListViewEnterCommit;

  /**
   * Activate a row on **double-click** — fire {@link TugListViewDelegate.listViewDidActivate}
   * on the cell's second click. The Things model: a single click SELECTS (and
   * focuses) the row via `listViewDidSelect`, and a double-click OPENS it via `listViewDidActivate`
   * — the pointer equivalent of Enter. Opt in only where `listViewDidSelect` and
   * `listViewDidActivate` are DISTINCT and a single click must not activate; a list whose
   * click already activates (`listViewDidSelect === listViewDidActivate`) has no need for it.
   *
   * @default false (a double-click is just two selects)
   */
  activateOnDoubleClick?: boolean;

  /**
   * Keys the consumer reserves for its own handling (captures). Each is a
   * `KeyboardEvent.key` value (e.g. `" "` for Space). While the container holds
   * the key view, the engine's act-dispatch treats a listed key as captured —
   * it does NOT resolve it to select/act, so the key bubbles to the consumer's
   * own keydown handler. Use for a list that repurposes a normally-committing
   * key: the Jots list reserves Space to mean "new jot below the
   * cursor" instead of the default item-container select.
   *
   * @default undefined (no keys reserved)
   */
  captureKeys?: readonly string[];

  /**
   * The pairing with the `TugFilterField` that trims this list — the
   * same binding the field receives as `attachment`.
   *
   * Passing it declares the UPWARD half of the attached-list contract: while
   * this list holds the key view, a printable character the list itself does
   * not claim grants the caret to that field and lands there, so the user can
   * start filtering without tabbing away from the list first. The downward half
   * (↑/↓ from the caret drive this list's cursor) is the field's, via the
   * delegate. See `attached-filter.ts`.
   *
   * `captureKeys` / {@link TugListViewDelegate.listViewDidDeclineKey} still win: the forward is only offered
   * a key this list declined, so a list with single-key verbs keeps them.
   */
  attachedFilter?: AttachedFilterBinding;

  /**
   * ARIA role for the scroll container. Defaults to `"list"`. Override for a
   * list that is semantically a selection group — e.g. `"radiogroup"` (a
   * single-select option list) or `"group"` (a multi-select one). The cell
   * renderer then stamps the matching item role (`role="radio"` / `"checkbox"`)
   * + `aria-checked` on its row, and {@link itemRole} flattens the wrapper.
   * @default "list"
   */
  listRole?: string;

  /**
   * ARIA role for each cell wrapper. Defaults to `"listitem"`. Set to
   * `"presentation"` when the row itself carries the semantic role (e.g. a
   * `radiogroup` whose rows are `role="radio"`), so the wrapper doesn't insert a
   * spurious `listitem` between the group and its items.
   * @default "listitem"
   */
  itemRole?: string;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

// The inner type a generic `forwardRef` collapses into — exported so
// consumers that want a typed ref can write
// `useRef<TugListViewHandle>()` without re-declaring the component
// shape.
type TugListViewComponent = <DS extends TugListViewDataSource>(
  props: TugListViewProps<DS> & { ref?: React.Ref<TugListViewHandle> },
) => React.ReactElement | null;

/**
 * `TugListView` implementation — windowing + cell reuse + delegate
 * lifecycle + SmartScroll-driven scroll-position writes, layered on
 * a sparse height index.
 *
 * The list view subscribes to the data source via
 * `useSyncExternalStore` ([L02]). A `SmartScroll` instance bound to
 * the scroll container owns every programmatic scroll-position
 * write per [D07]; its `onScroll` callback drives the re-window
 * tick. Cell heights flow through a `HeightIndex`: a single
 * `ResizeObserver` instance observes every rendered cell wrapper;
 * observer callbacks update the index, queue a single rAF flush,
 * and force a re-window on flush. Unmeasured indices fall back to
 * `delegate.listViewEstimatedHeightForKind`. Cell-lifecycle delegate
 * dispatch (`listViewWillDisplay` / `listViewDidEndDisplaying` / `listViewDidSelect`) sits on
 * top: a per-commit layout effect diffs the rendered index set
 * against the previous commit and notifies the delegate of
 * transitions; the cell wrapper's `onClick` handler fires
 * `listViewDidSelect`. Auto-follow-bottom is handled by a post-commit pin
 * effect plus the per-cell / container `ResizeObserver` callbacks,
 * all of which route through `SmartScroll.maybePinToBottom` — the
 * single owner of the `isFollowingBottom && !isUserScrolling` gate.
 *
 * What's stable today:
 * - DOM shape per the plan's [#dom-shape]: scroll container,
 *   top spacer, window div with one wrapper per rendered cell, bottom
 *   spacer.
 * - Cell wrapper carries `data-tug-list-cell-index` and
 *   `data-tug-list-cell-kind` for test addressability, observer
 *   index lookup, and (later) reuse-pool routing, plus
 *   `data-row-parity` — the band the row takes, which alternating row
 *   tint reads instead of `:nth-child` (windowing slides the rendered
 *   range, so child order is not row order). It is the row's index
 *   parity unless the delegate's `listViewStripeParityForIndex` says
 *   otherwise, which is how a sectioned list restarts its banding at
 *   each heading. Wrappers for cells
 *   whose `roleForIndex` is `"header"` or `"footer"` additionally
 *   carry `data-list-cell-role` set to that value, render with
 *   `tabIndex={-1}`, and short-circuit the wrapper-level `listViewDidSelect`
 *   dispatch on click and Space/Enter keydown — see the top-of-file
 *   "Row roles" docstring for the full contract.
 * - Spacer heights write directly to the DOM via `style.height`
 *   ([L06]).
 * - Imperative handle: `scrollToIndex` routes through SmartScroll
 *   ([D07]). Rendered target → `scrollToElement`. Unrendered
 *   target → two-pass precision protocol per [D03]: pass 1 is an
 *   estimated `scrollTo` jump; pass 2 (post-commit correction
 *   effect, threshold 4px) reconciles after the target row mounts
 *   and is measured. Out-of-range indices clamp to first/last; NaN
 *   and empty data sources are no-ops. `getElementForIndex` reads
 *   from a ref map populated by cell wrapper refs.
 * - `ResizeObserver` callbacks coalesce via `requestAnimationFrame`
 *   ([R01] mitigation): rapid sequential resize events from the
 *   browser fold into one rerender per paint frame. [L05] forbids
 *   RAF for state-commit-dependent ops; this RAF is callback-
 *   coalescing, not commit-waiting.
 * - Delegate lifecycle: `listViewWillDisplay` fires before
 *   `listViewDidEndDisplaying` for transitions in the same commit; both
 *   fire in numeric-ascending order; `listViewDidSelect` fires on cell click.
 *   Lifecycle dispatch is purely about visibility transitions inside
 *   a live list view — list-view unmount does not synthesise
 *   `listViewDidEndDisplaying`.
 * - Auto-follow-bottom: pinning is gated by
 *   `smartScroll.isFollowingBottom` and `!smartScroll.isUserScrolling`,
 *   read from the live instance per [L07]. User scroll-up disengages
 *   via SmartScroll's own scroll-event handling; idle-at-bottom
 *   re-engagement is also SmartScroll's job.
 */
const TugListViewInner = React.forwardRef<TugListViewHandle, TugListViewProps>(
  function TugListView(
    {
      dataSource,
      delegate,
      cellRenderers,
      componentStatePreservationKey,
      className,
      leading,
      trailing,
      followBottom,
      batchLoading = false,
      inline,
      offscreenSkip = false,
      evictOffscreen = false,
      rowLayoutKey,
      interactive = true,
      rowVariant,
      sizing,
      reserveScrollbar = false,
      scrollbar = "native",
      concealed = false,
      modalCell = null,
      presentation,
      frame,
      inset,
      scrollPaddingEnd,
      maxHeight,
      rowDensity,
      rowSeparator,
      rowStriping,
      rowTextSize,
      selectedAccent = false,
      selectionSurface,
      selectionRequired = false,
      onSelectionChange,
      onFollowBottomChange,
      onAtTopChange,
      onRenderedRangeChange,
      focusGroup,
      focusOrder = 0,
      focusPolicy,
      keyboardSubordinate = false,
      singleSelect = false,
      multiSelect,
      onCursorChange,
      selectionFollowsCursor = false,
      initialSelectedIndex,
      seedSelection = false,
      commitOnEnter,
      activateOnDoubleClick = false,
      captureKeys,
      attachedFilter,
      listRole = "list",
      itemRole = "listitem",
      ...rest
    },
    ref,
  ) {
    // The listbox model engages only when the surface authored a `focusGroup`
    // and the list is not subordinate to an external focus owner.
    // A subordinate list (picker filter input owns focus) never self-registers.
    const focusEngineActive = focusGroup !== undefined && !keyboardSubordinate;

    // Follow-bottom is for a GROWING, scroll-only stream (the transcript): it
    // re-pins the scroll to the live bottom on every commit while the last row
    // is in the window. That is fundamentally incompatible with a keyboard
    // selection list — the movement cursor owns the scroll position, so every
    // ArrowUp would be yanked straight back to the bottom (the selected row
    // scrolls out of view and, when windowed, unmounts). A selection list —
    // authored into a `focusGroup`, `keyboardSubordinate` to a filter, or
    // `singleSelect` — therefore can NEVER follow-bottom: the prop is forced
    // off here regardless of what the consumer passed, and a dev warning flags
    // the contradiction at the call site.
    const isSelectionList =
      focusGroup !== undefined || keyboardSubordinate || singleSelect;
    const followBottomEffective = followBottom === true && !isSelectionList;
    if (
      process.env.NODE_ENV !== "production" &&
      followBottom === true &&
      isSelectionList
    ) {
      console.warn(
        "[TugListView] `followBottom` is ignored on a keyboard-selection list " +
          "(focusGroup / keyboardSubordinate / singleSelect): the movement " +
          "cursor owns the scroll position. Drop the prop.",
      );
    }

    const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);
    // The drawn scrollbar (`scrollbar="drawn"`): its rail and thumb, sized,
    // painted and dragged by `useScrollThumb` ([L06]).
    const scrollRailRef = React.useRef<HTMLDivElement | null>(null);
    const scrollThumbRef = React.useRef<HTMLDivElement | null>(null);
    useScrollThumb(scrollbar === "drawn", scrollContainerRef, scrollRailRef, scrollThumbRef);
    // Live gate for the ResizeObserver's offscreen-skip stamping — a ref
    // so the long-lived observer callback reads the current prop value
    // without re-installing the observer.
    const offscreenSkipRef = React.useRef(false);
    offscreenSkipRef.current = inline === true && offscreenSkip;
    const topSpacerRef = React.useRef<HTMLDivElement | null>(null);
    const bottomSpacerRef = React.useRef<HTMLDivElement | null>(null);
    // The commit bracket's memory of the previous commit — see the
    // displacement effect below for what each field is for.
    const commitGeometryRef = React.useRef<CommitGeometry | null>(null);
    const displacementCountRef = React.useRef(0);
    // Conservation probe state: every mounted cell's live outer extent
    // as of the previous commit, and the per-eviction accounting
    // records. See the conservation block in the commit bracket.
    const liveExtentsRef = React.useRef<Map<number, { live: number; kind: string }>>(
      new Map(),
    );
    const conservationEventsRef = React.useRef<ConservationEvent[]>([]);
    const geometryRingRef = React.useRef<CommitGeometryRecord[]>([]);
    // The extent floor — the element that pins the scrollable extent so
    // it cannot dip mid-mutation, and the commit bracket's record of
    // what it last wrote there. `height` is the floor's current pixel
    // height (owned exclusively by the bracket, as a DOM write [L06] —
    // React renders the element with no height so there is no second
    // writer to go stale against). `inset` is the block-end
    // pseudo-padding that sits below the bottom spacer, re-measured
    // from the DOM every commit rather than carried — it is reported to
    // the probe, and never read back as an input.
    const extentFloorRef = React.useRef<HTMLDivElement | null>(null);
    const extentFloorStateRef = React.useRef({ height: 0, inset: 0 });
    // Whether a floor rebase is owed to the end of a still crossing. The pane
    // frame whose crossing holds this list's interior is NOT cached: a card
    // moves between panes ([D194]) without this list remounting, so the frame
    // is resolved live wherever it is read. Local data, never React state
    // ([L02], [L06]).
    const owedRebaseRef = React.useRef(false);
    // The scrollport size a settled crossing's set-up already answered, so
    // the container observer's first delivery of that same size — in the
    // first frame, a frame into the motion — re-windows nothing. Local
    // data, never React state ([L02], [L06]).
    const settledSizeRef = React.useRef<{ w: number; h: number } | null>(null);
    // The scrollport size the container observer, or a crossing door, last
    // answered — the size the interior was held at through a still
    // crossing, since the gate holds every delivery for its length. Read
    // against the scroller's size when a crossing closes: a difference is a
    // shrink whose land is owed here.
    const answeredSizeRef = React.useRef<{ w: number; h: number } | null>(null);
    // One-shot arming flag for the clamp simulation the test surface
    // drives. See the displacement effect.
    const forceClampRef = React.useRef(false);
    // Eviction mode is an `inline` sub-mode — it reuses every inline
    // subsystem and only changes which rows reach the DOM.
    const evictModeEnabled = inline === true && evictOffscreen;
    if (
      process.env.NODE_ENV !== "production" &&
      evictOffscreen &&
      inline !== true
    ) {
      console.warn(
        "[TugListView] `evictOffscreen` requires `inline` — it evicts rows " +
          "the inline path measured. Ignored on a windowed list, which " +
          "already renders a window.",
      );
    }
    // The leading-content wrapper. Rows live in a coordinate space whose
    // origin is row 0's top, but leading content sits ABOVE row 0, so
    // every `scrollTop` computed from row offsets has to add the leading
    // element's height to land where the caller meant. Read live: the
    // element's height changes with its content.
    const leadingElRef = React.useRef<HTMLDivElement | null>(null);
    const leadingOffsetPx = React.useCallback(
      (): number => leadingElRef.current?.offsetHeight ?? 0,
      [],
    );
    // The rendered window is a flex column with a `row-gap`, so the space a
    // row occupies in the flow is its measured height PLUS the gap that
    // follows it. Rows that are not rendered are represented by the spacers,
    // which sit outside that flex box and get no gaps of their own — so
    // unless the gap travels with the height, every unrendered row silently
    // loses its share of it and the document changes size as the window
    // moves. The ledger therefore stores each row's OUTER extent
    // (height + gap); `contain-intrinsic-size` keeps the raw measured height,
    // which is what it means.
    //
    // The arithmetic works out exactly. A top spacer covering rows [0, f)
    // carries f gaps — one after each, the last being the f-1↔f separation.
    // A bottom spacer covering [l, n) carries n-l gaps — one BEFORE each,
    // the first being the l-1↔l separation. Sum: the true (n-1) gaps.
    //
    // Read from the live DOM rather than the token, so a theme or layout
    // that changes the gap is picked up without a parallel source of truth.
    const listWindowElRef = React.useRef<HTMLDivElement | null>(null);
    const rowGapPxRef = React.useRef<number | null>(null);
    // Read the live flex row-gap and FOLD ANY CHANGE INTO THE LEDGER.
    // The gap is part of every ledger entry (outer extent = height +
    // gap), and it is not a constant: a host resolves it from a custom
    // property that can land AFTER the list mounts, and a theme or
    // density change can move it any time. A one-shot mount read left
    // every entry short by the
    // difference between the mount-time gap and the settled one — a
    // uniform per-row deficit that collapses `scrollHeight` under
    // eviction and misplaces every spacer. Rebasing (`adjustAll` by
    // the delta) restores exactness without re-measuring: the rows'
    // own heights didn't change, only the folded gap term. Returns
    // `true` when a change was folded, so callers re-window.
    const syncRowGap = React.useCallback((): boolean => {
      const el = listWindowElRef.current;
      if (el === null) return false;
      const raw = Number.parseFloat(getComputedStyle(el).rowGap);
      const gap = Number.isFinite(raw) ? raw : 0;
      const prev = rowGapPxRef.current;
      if (prev === null) {
        rowGapPxRef.current = gap;
        return false;
      }
      if (Math.abs(gap - prev) < 0.5) return false;
      rowGapPxRef.current = gap;
      heightIndexRef.current.adjustAll(gap - prev);
      return true;
    }, []);

    // Previous commit's rendered range, fed back to `computeWindow` as
    // the retention input so the mount/retain hysteresis has a memory.
    const prevWindowRangeRef = React.useRef<{ first: number; last: number } | null>(
      null,
    );
    // The previous commit's measure segment, kept beside the window so a
    // commit under a closed motion gate can re-render exactly what the last
    // one mounted.
    const prevSegmentRef = React.useRef<RowRun | null>(null);
    // The rest of what the last unheld commit rendered, for a held commit to
    // re-render verbatim: how many rows of the data it rendered, and its
    // spacer heights. A held commit writes none of these refs, so a run of
    // held commits all hold the same last-unheld commit.
    const prevRenderedCountRef = React.useRef(0);
    const prevSpacersRef = React.useRef<{
      top: number;
      bottom: number;
      middle: { beforeIndex: number; height: number } | null;
    } | null>(null);
    // Rows prepended under a held commit: the mounted cells carry their live
    // indices while the ledger is not yet shifted, so a cell delivery maps
    // back by this offset until the unheld commit shifts the ledger.
    const heldPrependRef = React.useRef(0);
    // A drain's hold on the reader's place: when set, the restore
    // target in force is released at drain end (plus the settle tail)
    // rather than by the resize episode's own timer. Written by the reflow
    // and by `onPreserveEnd`, read by the eviction bookkeeping effect.
    const releaseAtDrainEndRef = React.useRef(false);
    // Installs the drain's restore target when no episode did. Built inside
    // the SmartScroll effect, where the anchor resolvers live, and called
    // from the width settle and the front-insert effect, which run before
    // that effect is declared. `release: "drain-end"` lets go at drain end
    // plus the settle tail; `"tail"` after the settle tail alone.
    const installDrainHoldRef = React.useRef<
      (
        anchor: ReflowAnchor | null,
        options: { release: "drain-end" | "tail" },
      ) => void
    >(() => {});
    // Diagnostics: how many commits fell
    // back to rendering everything because the ledger was incomplete,
    // and whether the current commit is actually evicting. Published as
    // DOM attributes post-commit, never React state.
    const evictFallbackCountRef = React.useRef(0);
    // The most rows (window plus segment) any eviction-mode commit has
    // mounted since mount, published as `data-evict-peak`.
    const evictPeakRef = React.useRef(0);
    const evictActiveRef = React.useRef(false);

    // Scrollport state for descendants — `OuterScrollportContext` publishes
    // this element so body-kind affordances can compensate `scrollTop` when
    // their click triggers a layout change in or around the chrome header.
    // Tracking the same node in React state (alongside the ref) lets the
    // context re-publish the moment the scroll container mounts. The
    // composed ref callback below updates both atomically. Same shape as
    // `BlockChrome` uses for its actions target — and for the same
    // reason: descendants need a non-null value on their first render-
    // after-mount, not "a ref that fires later." See
    // `internal/outer-scrollport-context.tsx` for the consumer hook.
    const [scrollportEl, setScrollportEl] =
      React.useState<HTMLDivElement | null>(null);
    // The engine's `focusableRef` from `useFocusable` (declared below, since it
    // depends on the cursor/behavior helpers). Held in a ref so the container
    // ref callback — created earlier in render order — can call the latest one
    // without re-creating itself. The `useFocusable` ref is itself stable, so
    // this indirection never churns the attachment.
    const engineFocusableRef = React.useRef<
      ((el: Element | null) => void) | null
    >(null);
    const setScrollContainerRef = React.useCallback(
      (el: HTMLDivElement | null) => {
        scrollContainerRef.current = el;
        setScrollportEl(el);
        // Stamp the engine focusable onto the scroll container when the list is
        // authored into a focus group. A no-op (no `data-tug-focusable`)
        // for un-authored / subordinate lists, since `useFocusable` only stamps
        // when `register` is true.
        engineFocusableRef.current?.(el);
      },
      [],
    );

    // Map<index, HTMLElement> populated by cell-wrapper ref callbacks.
    // Used by `getElementForIndex` for direct DOM addressing without a
    // querySelector roundtrip. Cleaned up by the ref callback when a
    // cell unmounts.
    const cellElementMapRef = React.useRef<Map<number, HTMLDivElement>>(
      new Map(),
    );

    // `selectionRequired` mode — list-view-owned selected index
    // (local-data zone [L24]; React state is sanctioned for "selected
    // item in a list"). `null` only transiently, before the first
    // selectable row exists; the reconcile effect below drives it to a
    // concrete index and never lets it fall back to `null` while a
    // selectable row is present. Dead weight when `selectionRequired`
    // is `false` — the resolve + effect short-circuit on the flag.
    const [selectedIndex, setSelectedIndex] = React.useState<number | null>(
      null,
    );
    // Live refs so the per-index cached click / keydown closures read
    // current values at fire time [L07].
    const selectionRequiredRef = React.useRef(selectionRequired);
    selectionRequiredRef.current = selectionRequired;
    const multiSelectRef = React.useRef(multiSelect);
    multiSelectRef.current = multiSelect;
    /** Does a set stand? The consumer answers when its set outlives its rows
     *  (`multiSelect.hasSelection`); otherwise the visible projection does. */
    const multiSelectSetStands = (): boolean => {
      const ms = multiSelectRef.current;
      if (ms === undefined) return false;
      return ms.hasSelection?.() ?? ms.selectedIds.size > 0;
    };
    const onCursorChangeRef = React.useRef(onCursorChange);
    onCursorChangeRef.current = onCursorChange;
    // The id last published, so the callback fires on a real move rather than
    // on every re-projection — the cursor is re-projected after every commit.
    const reportedCursorIdRef = React.useRef<string | null>(null);
    // `commitMultiSelect` is defined further down, just above the focus
    // engine's call, which takes it as the cell callbacks do; the keyboard
    // paths above it reach it through this ref ([L07], the same shape the
    // cursor handle uses).
    const commitMultiSelectRef = React.useRef<
      (index: number, intent: MultiSelectIntent) => MultiSelectIntent | null
    >(() => null);
    const activateOnDoubleClickRef = React.useRef(activateOnDoubleClick);
    activateOnDoubleClickRef.current = activateOnDoubleClick;
    const onSelectionChangeRef = React.useRef(onSelectionChange);
    onSelectionChangeRef.current = onSelectionChange;
    // Last index handed to `onSelectionChange` — dedupes the mirror
    // callback so it fires once per genuine selection change, not on
    // every re-render that happens to keep the same selection.
    const lastReportedSelectionRef = React.useRef<number | null>(null);

    // Sparse height index — measured cells override the estimate.
    // Held in a ref so the same instance survives every render; the
    // measurements are not React state ([L06] — appearance derived
    // from data, not React's render cycle).
    const heightIndexRef = React.useRef<HeightIndex>(new HeightIndex());

    // Persisted heights ([A9] `bag.components`): read once, at mount, so the
    // mount render can seed the ledger before its first window, and captured
    // at the card's capture moments. Read once because a capture rewrites
    // the bag: a list captured before its rows arrive would otherwise read
    // back its own empty ledger in place of the record it mounted with. Only
    // an evicting list with a replay-stable row id takes part.
    const heightLedgerKey =
      componentStatePreservationKey === undefined
        ? undefined
        : `${componentStatePreservationKey}-heights`;
    const heightLedgerEnabled =
      evictModeEnabled &&
      heightLedgerKey !== undefined &&
      dataSource.persistentIdForIndex !== undefined;
    const savedHeights = useSavedComponentState<unknown>(
      heightLedgerEnabled ? heightLedgerKey : undefined,
    );
    const [persistedHeights] = React.useState(() => coercePersistedHeights(savedHeights));
    // The width the ledger's heights were measured at: the width
    // effect's settled baseline, 0 until the scroller has had a box. A
    // seed compares against it rather than reading `clientWidth`, which
    // would force a layout, and a capture records it, so a card captured
    // while hidden records the width its heights were taken at.
    const ledgerWidthRef = React.useRef(0);
    // Heights seeded before there was a width to check them against (the
    // mount render, or rows arriving while the list has never had a box),
    // with the samples they were recorded under. The width effect checks
    // them once a width exists and marks exactly these stale on a mismatch.
    const uncheckedSeedsRef = React.useRef<
      { sample: HeightSample; indices: number[] }[]
    >([]);
    const mountSeededRef = React.useRef(false);
    // Seed every row the record carries a height for and the ledger has
    // none for. With a width to compare against, the seed is fresh or
    // stale by the samples; without one, it takes the record's samples
    // as live and waits for the width effect's check. Returns whether
    // anything was seeded.
    const seedHeightsFromRecord = (
      record: PersistedHeightLedger,
      count: number,
    ): boolean => {
      const idFor = (i: number): string | null =>
        dataSource.persistentIdForIndex?.(i) ?? null;
      const gap = rowGapPxRef.current;
      const live: HeightSample | null =
        ledgerWidthRef.current > 0 && gap !== null
          ? { width: ledgerWidthRef.current, zoomFactor: pageZoomStore.getFactor(), rowGap: gap }
          : null;
      const { seeded } = seedPersistedHeights(
        heightIndexRef.current,
        record,
        count,
        idFor,
        live ?? record,
      );
      if (live === null && seeded.length > 0) {
        uncheckedSeedsRef.current.push({ sample: record, indices: seeded });
      }
      return seeded.length > 0;
    };

    // Single `ResizeObserver` per list-view instance — created in
    // `useLayoutEffect` so the constructor runs after the global
    // (potentially test-overridden) `ResizeObserver` is in place. Cell
    // wrapper refs observe / unobserve via this instance.
    const observerRef = React.useRef<ResizeObserver | null>(null);

    // Previous `dataSource` seen by the ResizeObserver-install effect,
    // used to distinguish a genuine data-source swap (clear the height
    // index) from a mere effect re-run / mount (keep it — it may carry
    // hydrated geometry). `null` until the first run.
    const prevDataSourceForClearRef =
      React.useRef<TugListViewDataSource | null>(null);

    // Pending rAF id for height-flush coalescing, or `null` when no
    // flush is queued. The first observer callback in a burst
    // schedules the rAF; subsequent callbacks within the same burst
    // see the queued id and skip the schedule. The rAF clears the id
    // and forces a rerender, which reads the now-updated height
    // index.
    const pendingFlushRef = React.useRef<number | null>(null);

    // The set of indices the list view rendered on the previous
    // commit. Diffed against the current rendered set in a layout
    // effect to compute `entered` (currently-rendered minus
    // previous) and `left` (previous minus currently-rendered),
    // which drive `delegate.listViewWillDisplay` / `listViewDidEndDisplaying`. Held
    // in a ref because lifecycle bookkeeping is not React state —
    // the list view derives the rendered set from windowing math
    // every render, then notifies the delegate on transitions.
    const prevRenderedIndicesRef = React.useRef<Set<number>>(new Set());

    // The `SmartScroll` instance bound to the scroll container.
    // Owns every programmatic scroll-position write per [D07] and
    // tracks the user's auto-follow-bottom intent through pointer /
    // wheel / keyboard / scroll-event signals. Created in a layout
    // effect on mount, disposed on unmount. Held in a ref because
    // the instance is a long-lived imperative object — not React
    // state — and is read from refs at use time per [L07] so each
    // call sees the live `isFollowingBottom` flag rather than a
    // closed-over snapshot.
    const smartScrollRef = React.useRef<SmartScroll | null>(null);
    /** Pending release of a resize episode's restore target — see `onPreserveEnd`. */
    const preserveReleaseRef = React.useRef<ReturnType<typeof setTimeout> | null>(
      null,
    );
    /**
     * The scroll state and anchor sampled the last time this scroller had a
     * box, written by the anchor-state writer effect below (which already
     * reads both, and already stands down while the scroller is hidden).
     *
     * This is the hidden-box cycle's only honest source. `display: none`
     * resets `scrollTop` to 0 and destroys the position *before* any
     * observer can fire, so the reveal seam reads its memo from here rather
     * than from a live scroller that no longer knows where it was.
     */
    const lastVisibleScrollRef = React.useRef<
      | (VisibleScrollSample & {
          anchorIndex: number;
          anchorRowOffset: number;
          /** The element under the top edge and its delta, the finer anchor a reflow holds. */
          element: CapturedElementAnchor | null;
        })
      | null
    >(null);
    /** The hidden-box cycle's memory — installed with the SmartScroll below. */
    const revealSeamRef = React.useRef<RevealSeam | null>(null);

    // Latest `onFollowBottomChange` — read from the SmartScroll
    // callback (installed once on mount) so a consumer that passes a
    // fresh callback each render is still observed. [L07]
    const onFollowBottomChangeRef = React.useRef(onFollowBottomChange);
    onFollowBottomChangeRef.current = onFollowBottomChange;

    // Latest `onAtTopChange` + the last-fired edge state, so the scroll
    // callback (installed once) fires only on a top-edge transition.
    const onAtTopChangeRef = React.useRef(onAtTopChange);
    onAtTopChangeRef.current = onAtTopChange;
    const prevAtTopRef = React.useRef<boolean | null>(null);

    // Follow-bottom façade published to descendants via
    // `ScrollerProvider`. Its methods delegate to the live
    // `SmartScroll` instance and no-op while it is `null` (pre-mount /
    // post-dispose). `useRef` keeps the first object, so the façade
    // identity is stable for the component's lifetime — the context
    // value never churns, and a body-kind affordance reading
    // `useScroller()` does not re-render on a scroll event. The
    // object literal is re-evaluated each render and discarded by
    // `useRef`, matching the `heightIndexRef` pattern above. [L02] [L07]
    const scrollerFacadeRef = React.useRef<Scroller>({
      engage: (source) => smartScrollRef.current?.engage(source),
      disengage: (source) => smartScrollRef.current?.disengage(source),
      isSettledAtBottom: () =>
        smartScrollRef.current?.isSettledAtBottom ?? false,
    });

    // Mount-in-saved-state for the outer scroller. Read the bag
    // synchronously at render time via `useSavedRegionScroll`; the
    // SmartScroll-install effect reads the same `savedRegionScroll`
    // to install the saved **anchor** (`meta.anchor`) as a restore
    // target. The anchor is a turn-depth-from-bottom + a sub-row
    // offset within the anchored turn — independent of any per-cell
    // height geometry. (The former `meta.cellHeights` geometry-
    // hydration bag is gone: cells render at their real, measured
    // height, so there is no estimate to pre-seed and nothing to
    // pixel-lock.) [L02] saved state via `useSavedRegionScroll`;
    // [L23] anchor restore — see `tuglaws/state-preservation.md`.
    const savedRegionScroll = useSavedRegionScroll(componentStatePreservationKey);

    // Previous-commit `numberOfItems()` snapshot used to detect
    // data-source growth. Any `itemCount > prev` qualifies as a
    // "grow" and triggers the auto-follow-bottom pin (gated by
    // `smartScroll.isFollowingBottom`). Initial value `0` so the
    // first commit's "grew from 0 to N" classifies as growth — a
    // freshly-mounted following-bottom list view that already has
    // items pins itself to the bottom on first paint.
    const prevItemCountRef = React.useRef<number>(0);

    // Front-insert (prepend) scroll-hold ([L23]). When older turns page
    // in above the view, the data source grows at the FRONT: the row id
    // at index 0 changes. These trackers hold the previously-committed
    // first-row id + count so a commit can be classified as a prepend
    // (vs the common append, where the first id is unchanged and the
    // whole path stays dormant). A detected prepend captures pre-commit
    // scroll geometry in render; the compensation layout effect below
    // holds the viewport by the `scrollHeight` delta after commit.
    const prevFirstIdRef = React.useRef<string | null>(null);
    const prevPrependCountRef = React.useRef<number>(0);
    const pendingPrependRef = React.useRef<{
      added: number;
      oldScrollHeight: number;
      oldScrollTop: number;
    } | null>(null);

    // Set to `true` by signals that legitimately request an auto-pin
    // (mount with `followBottom`, item-count growth, cell ResizeObserver
    // flush, container ResizeObserver). The post-commit pin effect
    // bails out unless this ref is set, then clears it. This breaks
    // the previous "post-commit pin runs every commit" feedback loop
    // where `pinToBottom`'s own scroll event would re-trigger the pin
    // via `onScroll → scrollTick → re-render → pin`. Pin is a DOM
    // appearance update ([L06]) and its true triggers are layout /
    // growth signals; coupling it to React's commit cycle is the
    // L22-spirit violation that produced the relaunch bounce.
    const pinRequestedRef = React.useRef<boolean>(false);

    // Batch-load freeze ([L04] settle handshake). The per-commit scroll
    // battery (the two ResizeObserver sync pins, the post-commit pin effect,
    // and the anchor-state writer) reads geometry that forces a synchronous
    // full-transcript layout. During a batch load + its height settle it
    // stands down. Two independent sources drive the freeze:
    //
    //  - `batchLoadingRef` — the `batchLoading` prop, set by the consumer
    //    for a load-previous bracket (the list is already mounted; the store
    //    flag is the only way it learns a prepend batch is in flight).
    //  - `initialSettlePendingRef` — list-internal: a cold-restore reveal
    //    drops the whole transcript into the data source *before* the list
    //    mounts, so a list that mounts with content is mounting a batch.
    //    This needs no store signal (the restore lifecycle flags drop before
    //    the list even mounts), so the freeze is robust regardless of phase /
    //    session mode. Seeded once below, where `itemCount` is known.
    //
    // `isScrollBatteryFrozen()` is the union both the battery and the settle
    // handshake read. `firstSettleFiredRef` makes `delegate.listViewDidSettleBatch` one-shot
    // per batch (re-armed on each `batchLoading` rising edge). `pinFrozenPrev
    // Ref` lets the pin effect place once on the falling (settled) edge.
    const batchLoadingRef = React.useRef<boolean>(batchLoading);
    batchLoadingRef.current = batchLoading;
    const initialSettlePendingRef = React.useRef<boolean | null>(null);
    const isScrollBatteryFrozen = React.useCallback(
      () => batchLoadingRef.current || initialSettlePendingRef.current === true,
      [],
    );
    const onFirstSettleRef = React.useRef<(() => void) | undefined>(
      delegate?.listViewDidSettleBatch,
    );
    onFirstSettleRef.current = delegate?.listViewDidSettleBatch;
    const prevBatchLoadingRef = React.useRef<boolean>(batchLoading);
    const firstSettleFiredRef = React.useRef<boolean>(false);
    const pinFrozenPrevRef = React.useRef<boolean>(batchLoading);
    React.useLayoutEffect(() => {
      // Rising edge of a load-previous batch: re-arm the one-shot settle
      // signal so this batch's settle fires `delegate.listViewDidSettleBatch` afresh.
      if (batchLoading && !prevBatchLoadingRef.current) {
        firstSettleFiredRef.current = false;
      }
      prevBatchLoadingRef.current = batchLoading;
    }, [batchLoading]);

    // Pending two-pass `scrollToIndex` correction state, or `null`
    // when no correction is queued. When `scrollToIndex` is called
    // for an unrendered target ([D03]):
    //   1. Pass 1 — the list view jumps to the estimated offset and
    //      records the index, estimated top, the caller's `block`,
    //      and the post-write `scrollTop` read-back (`armedTop`,
    //      clamping folded in) here.
    //   2. The target row mounts on the next windowing pass and
    //      `ResizeObserver` measures it.
    //   3. Pass 2 — the post-commit correction effect (below) first
    //      voids the correction when `scrollTop` has drifted from
    //      `armedTop` (someone — a user gesture, attributable or
    //      not — moved the scroller since pass 1; they own the
    //      position). Otherwise it corrects against the mounted
    //      row's real rect when available, or recomputes the offset
    //      against the now-measured heights and corrects if the
    //      difference exceeds the threshold. Clearing the ref ends
    //      the protocol; subsequent commits do nothing until the
    //      next `scrollToIndex` call.
    const pendingScrollCorrectionRef = React.useRef<{
      index: number;
      estimatedTop: number;
      block: ScrollLogicalPosition;
      armedTop: number;
    } | null>(null);

    // ---- revealRange state, declared early so the machines that ADVANCE
    // it can reach it. The machine itself is built further down, after
    // the two-pass correction effect it must run behind; the cell
    // `ResizeObserver` and the `SmartScroll` callbacks are installed
    // above that point, so they reach it through these late-bound refs —
    // the same shape `descendIntoRowRef` uses for the same reason.
    const rangeRevealRef = React.useRef<RangeRevealState | null>(null);
    const rangeRevealGenRef = React.useRef(0);
    const advanceRangeRevealRef = React.useRef<() => void>(() => {});
    /** The probe registry is installed on mount, so it late-binds too. */
    const startRangeRevealRef = React.useRef<
      (index: number, request: TugListRevealRequest) => void
    >(() => {});
    /** Settles the live reveal `cancelled` when the user has taken the scroller. */
    const rangeRevealCancelCheckRef = React.useRef<() => boolean>(() => false);

    // Subscribe to the data source. The hook's job is to re-run this
    // component whenever the data source ticks per its `getVersion`
    // contract ([L02], [#public-api]); the token itself is also every
    // row's version for a source that keeps no `rowVersion`.
    //
    // Wrap each call so consumers can write `subscribe` / `getVersion`
    // as regular methods (with `this` bindings) rather than arrow
    // class-fields. `useSyncExternalStore` passes the callables around
    // detached from any instance, which would break regular methods
    // without these wrappers.
    const subscribeWrapper = React.useCallback(
      (listener: () => void) => dataSource.subscribe(listener),
      [dataSource],
    );
    const versionWrapper = React.useCallback(
      () => dataSource.getVersion(),
      [dataSource],
    );
    const listVersion = useSyncExternalStore(
      subscribeWrapper,
      versionWrapper,
      versionWrapper,
    );

    // `selectionRequired` — resolve the effective selected index from
    // the owned state + the live data source, then reconcile. The
    // resolve runs every render (the `useSyncExternalStore` above
    // re-runs the body on every data-source tick), so a row leaving
    // the data source or changing role is caught here. `null` when the
    // feature is off or no selectable row exists.
    // `selectionRequired` seeds the first selectable row and never goes null;
    // a `focusGroup` listbox starts unselected and commits on Space/Enter, so
    // its `data-selected` tracks the raw owned index. Both surface through the
    // same `data-selected` / `selected` cell-prop path below.
    const effectiveSelectedIndex = selectionRequired
      ? resolveSelectionIndex(selectedIndex, dataSource)
      : focusEngineActive
        ? selectedIndex
        : null;
    // Reconcile owned state to the resolved value and mirror genuine
    // changes out through `onSelectionChange`. `useLayoutEffect` keeps
    // the seed in the same paint as mount so the first frame already
    // shows a selected row. Converges in at most one extra render:
    // once `selectedIndex === effectiveSelectedIndex`, the `setState`
    // branch is skipped.
    React.useLayoutEffect(() => {
      if (!selectionRequired) return;
      if (effectiveSelectedIndex !== selectedIndex) {
        setSelectedIndex(effectiveSelectedIndex);
      }
      if (
        effectiveSelectedIndex !== null &&
        effectiveSelectedIndex !== lastReportedSelectionRef.current
      ) {
        lastReportedSelectionRef.current = effectiveSelectedIndex;
        onSelectionChangeRef.current?.(effectiveSelectedIndex);
      }
    }, [selectionRequired, effectiveSelectedIndex, selectedIndex]);

    // Force-rerender tick called from SmartScroll's `onScroll`
    // callback (re-window on user scroll), the `ResizeObserver` rAF
    // flush (re-window after height updates), and the post-mount
    // tick (so the second render reads a real `clientHeight`).
    // Triggers a reducer increment which forces React to re-execute
    // the component body and recompute the windowed slice.
    const [, renderTick] = React.useReducer((x: number) => x + 1, 0);
    // While a settle's motion gate is closed the re-window waits for it to
    // open, coalesced to one: the set-up
    // windowed the rows for the scrollport the motion lands at, so a tick
    // mid-motion has nothing to draw but a React commit under the beats.
    const tickHeldRef = React.useRef(false);
    const scrollTick = React.useCallback((): void => {
      if (!gestureScope.isMotionHeld()) {
        renderTick();
        return;
      }
      if (tickHeldRef.current) return;
      tickHeldRef.current = true;
      afterGesture(() => {
        tickHeldRef.current = false;
        renderTick();
      });
    }, []);

    // [L04] settle-handshake release, shared by the two cell-observer
    // sites that can witness a batch settle: the normal post-measurement
    // path, and the zero-box early return (a hidden scroller). Armed
    // means a batch freeze is up and this batch's one-shot hasn't fired.
    // Firing clears the list-internal initial freeze, raises the
    // consumer's one-shot ready callback (which releases `batchLoading`
    // — and with it the card's save gate), and forces a commit so the
    // pin effect sees the freeze's falling edge and places the bottom
    // once (the settle itself may schedule no flush of its own).
    const releaseSettleIfArmed = React.useCallback((): void => {
      if (!isScrollBatteryFrozen() || firstSettleFiredRef.current) return;
      firstSettleFiredRef.current = true;
      initialSettlePendingRef.current = false;
      onFirstSettleRef.current?.();
      scrollTick();
    }, [isScrollBatteryFrozen, scrollTick]);

    // Selection/focus pin ([L23] under windowed mounting): rows whose
    // DOM holds the user's selection endpoints or keyboard focus must
    // not unmount when the visible window moves elsewhere. Tracked
    // imperatively (document `selectionchange` + container
    // `focusin`/`focusout` — direct DOM observation per [L22]) into a
    // ref; a change pokes `scrollTick` so the next window computation
    // reads the new pin. The window CLAMPS outward to cover the pin
    // (one contiguous range — see `computeWindow.pinnedRange`), so a
    // selection far from the viewport widens the window instead of
    // splitting it. Plain inline mode mounts everything and skips the
    // machinery entirely; `evictOffscreen` needs it back, because under
    // eviction an inline list can once again unmount the row the user
    // is selecting in or typing into.
    const pinnedRangeRef = React.useRef<{ first: number; last: number } | null>(
      null,
    );
    React.useLayoutEffect(() => {
      if (inline === true && !evictModeEnabled) return;
      const container = scrollContainerRef.current;
      if (container === null) return;

      const recomputePin = (): void => {
        let first = Infinity;
        let last = -Infinity;
        const addNode = (node: Node | null): void => {
          if (node === null) return;
          const el = node instanceof Element ? node : node.parentElement;
          if (el === null || !container.contains(el)) return;
          const cell = el.closest("[data-tug-list-cell-index]");
          if (cell === null) return;
          const idx = Number(cell.getAttribute("data-tug-list-cell-index"));
          if (!Number.isFinite(idx)) return;
          if (idx < first) first = idx;
          if (idx > last) last = idx;
        };
        const sel = document.getSelection();
        if (sel !== null && sel.rangeCount > 0 && !sel.isCollapsed) {
          addNode(sel.anchorNode);
          addNode(sel.focusNode);
        }
        addNode(document.activeElement);
        const next = first <= last ? { first, last } : null;
        const prev = pinnedRangeRef.current;
        const changed =
          (next === null) !== (prev === null) ||
          (next !== null &&
            prev !== null &&
            (next.first !== prev.first || next.last !== prev.last));
        if (changed) {
          pinnedRangeRef.current = next;
          scrollTick();
        }
      };

      document.addEventListener("selectionchange", recomputePin);
      container.addEventListener("focusin", recomputePin);
      container.addEventListener("focusout", recomputePin);
      return () => {
        document.removeEventListener("selectionchange", recomputePin);
        container.removeEventListener("focusin", recomputePin);
        container.removeEventListener("focusout", recomputePin);
        pinnedRangeRef.current = null;
      };
    }, [inline, evictModeEnabled, scrollTick]);

    // Resolve the per-index height closure. Measured heights from
    // the `HeightIndex` win; unmeasured indices fall back to
    // `delegate.listViewEstimatedHeightForKind`. The composed accessor flows
    // through to `computeWindow`, the height-index lookup helpers,
    // and the imperative-handle `scrollToIndex` so every height read
    // sees the same fallback chain.
    const itemCount = dataSource.numberOfItems();

    const {
      deriveLiveAnchor,
      estimatedHeightForKindOnly,
      evictingThisCommit,
      fellBackThisCommit,
      firstRowId,
      heightForIndex,
      held,
      heldPrependAdded,
      isMountedIndex,
      medianEstimateRef,
      middleSpacer,
      parityForIndex,
      headingBandForIndex,
      renderedItemCount,
      segment,
      windowResult,
    } = useListViewWindow({
      answeredSizeRef,
      dataSource,
      delegate,
      evictModeEnabled,
      followBottomEffective,
      heightIndexRef,
      initialSettlePendingRef,
      inline,
      itemCount,
      leadingOffsetPx,
      mountSeededRef,
      pendingPrependRef,
      persistedHeights,
      pinnedRangeRef,
      prevFirstIdRef,
      prevPrependCountRef,
      prevRenderedCountRef,
      prevSegmentRef,
      prevSpacersRef,
      prevWindowRangeRef,
      rowGapPxRef,
      savedRegionScroll,
      scrollContainerRef,
      seedHeightsFromRecord,
      smartScrollRef,
    });

    useListViewMeasurement({
      advanceRangeRevealRef,
      cellElementMapRef,
      dataSource,
      evictModeEnabled,
      firstRowId,
      followBottomEffective,
      heightIndexRef,
      heightLedgerEnabled,
      heightLedgerKey,
      held,
      heldPrependRef,
      inline,
      installDrainHoldRef,
      isScrollBatteryFrozen,
      itemCount,
      lastVisibleScrollRef,
      ledgerWidthRef,
      listWindowElRef,
      liveExtentsRef,
      observerRef,
      offscreenSkip,
      offscreenSkipRef,
      pendingFlushRef,
      pendingPrependRef,
      persistedHeights,
      pinRequestedRef,
      prevDataSourceForClearRef,
      prevFirstIdRef,
      prevPrependCountRef,
      rangeRevealRef,
      releaseSettleIfArmed,
      renderedItemCount,
      rowGapPxRef,
      rowLayoutKey,
      scrollContainerRef,
      scrollTick,
      seedHeightsFromRecord,
      smartScrollRef,
      syncRowGap,
      uncheckedSeedsRef,
    });

    useListViewScrollEngine({
      answeredSizeRef,
      bottomSpacerRef,
      cellElementMapRef,
      conservationEventsRef,
      dataSource,
      deriveLiveAnchor,
      displacementCountRef,
      estimatedHeightForKindOnly,
      evictModeEnabled,
      extentFloorRef,
      extentFloorStateRef,
      followBottomEffective,
      forceClampRef,
      geometryRingRef,
      heightIndexRef,
      installDrainHoldRef,
      isScrollBatteryFrozen,
      lastVisibleScrollRef,
      leadingOffsetPx,
      onAtTopChangeRef,
      onFollowBottomChangeRef,
      owedRebaseRef,
      pinRequestedRef,
      preserveReleaseRef,
      prevAtTopRef,
      rangeRevealCancelCheckRef,
      rangeRevealRef,
      releaseAtDrainEndRef,
      revealSeamRef,
      rowGapPxRef,
      savedRegionScroll,
      scrollContainerRef,
      scrollerFacadeRef,
      scrollTick,
      settledSizeRef,
      smartScrollRef,
      startRangeRevealRef,
    });

    useListViewCommitBracket({
      bottomSpacerRef,
      commitGeometryRef,
      conservationEventsRef,
      displacementCountRef,
      estimatedHeightForKindOnly,
      evictActiveRef,
      evictFallbackCountRef,
      evictingThisCommit,
      evictModeEnabled,
      evictPeakRef,
      extentFloorRef,
      extentFloorStateRef,
      fellBackThisCommit,
      forceClampRef,
      geometryRingRef,
      heightIndexRef,
      held,
      heldPrependAdded,
      heldPrependRef,
      isMountedIndex,
      itemCount,
      liveExtentsRef,
      medianEstimateRef,
      middleSpacer,
      owedRebaseRef,
      pinRequestedRef,
      preserveReleaseRef,
      prevItemCountRef,
      prevRenderedCountRef,
      prevSegmentRef,
      prevSpacersRef,
      prevWindowRangeRef,
      releaseAtDrainEndRef,
      renderedItemCount,
      rowGapPxRef,
      scrollContainerRef,
      scrollTick,
      segment,
      smartScrollRef,
      topSpacerRef,
      windowResult,
    });

    useListViewPinAndRestore({
      cellElementMapRef,
      dataSource,
      deriveLiveAnchor,
      estimatedHeightForKindOnly,
      heightIndexRef,
      isScrollBatteryFrozen,
      itemCount,
      lastVisibleScrollRef,
      leadingOffsetPx,
      pendingScrollCorrectionRef,
      pinFrozenPrevRef,
      pinRequestedRef,
      rangeRevealRef,
      scrollContainerRef,
      smartScrollRef,
    });

    useListViewDisplayLifecycle({
      delegate,
      itemCount,
      prevRenderedIndicesRef,
      segment,
      windowResult,
    });

    const {
      advanceRangeReveal,
      armEstimatedJump,
      rectSpaceRebasePx,
      settleRangeReveal,
      startRangeReveal,
    } = useListViewRangeReveal({
      advanceRangeRevealRef,
      cellElementMapRef,
      dataSource,
      estimatedHeightForKindOnly,
      heightIndexRef,
      leadingOffsetPx,
      pendingScrollCorrectionRef,
      rangeRevealCancelCheckRef,
      rangeRevealGenRef,
      rangeRevealRef,
      scrollContainerRef,
      smartScrollRef,
      startRangeRevealRef,
    });

    const {
      attachedCursorIndexReadRef,
      attachedCursorMoveRef,
      attachedCursorReleaseRef,
      descendIntoRowRef,
      moveCursorToRef,
    } = useListViewHandle({
      advanceRangeReveal,
      armEstimatedJump,
      cellElementMapRef,
      dataSource,
      estimatedHeightForKindOnly,
      heightIndexRef,
      leadingOffsetPx,
      pendingScrollCorrectionRef,
      pinRequestedRef,
      rectSpaceRebasePx,
      ref,
      scrollContainerRef,
      settleRangeReveal,
      smartScrollRef,
      startRangeReveal,
    });

    // Render the windowed slice. Cells are keyed by
    // `dataSource.idForIndex(i)` per the [D04] item-stable contract so
    // React reconciler matches identity across data-source updates.
    //
    // Each entry also carries the cell's role (see "Row roles" in the
    // top-of-file docstring): captured here at render time so the JSX
    // below sets `tabIndex` and `data-list-cell-role` consistently for
    // both the registered-renderer branch and the unknown-kind
    // placeholder branch.
    const renderedRange: Array<{
      index: number;
      id: string;
      kind: string;
      role: TugListViewCellRole;
      enabled: boolean;
      live: boolean;
    }> = [];
    // Defensive against a data-source shrink mid-render: if itemCount
    // dropped below the previously-computed window, skip indices that
    // are out of range now.
    //
    // A measure segment's rows are rendered in index order with the
    // window's, inside the window element, so the row array is the
    // segment above, the window, or the segment below.
    const renderedIndices: number[] = [];
    if (segment !== null && segment.lastIndex <= windowResult.firstIndex) {
      for (let i = segment.firstIndex; i < segment.lastIndex; i += 1) renderedIndices.push(i);
    }
    for (let i = windowResult.firstIndex; i < windowResult.lastIndex; i += 1) {
      renderedIndices.push(i);
    }
    if (segment !== null && segment.firstIndex >= windowResult.lastIndex) {
      for (let i = segment.firstIndex; i < segment.lastIndex; i += 1) renderedIndices.push(i);
    }
    for (const i of renderedIndices) {
      if (i >= itemCount) break;
      renderedRange.push({
        index: i,
        id: dataSource.idForIndex(i),
        kind: dataSource.kindForIndex(i),
        role: dataSource.roleForIndex?.(i) ?? DEFAULT_CELL_ROLE,
        enabled: dataSource.enabledForIndex?.(i) ?? true,
        live: dataSource.liveForIndex?.(i) ?? false,
      });
    }

    // The rendered rows with the middle spacer stood between the measure
    // segment and the window. Spliced into the keyed row array rather than
    // wrapping a row in a fragment, so a row never changes parent shape and
    // never remounts for it.
    const withMiddleSpacer = (rows: React.ReactElement[]): React.ReactNode[] => {
      if (middleSpacer === null) return rows;
      const at = renderedRange.findIndex((r) => r.index === middleSpacer.beforeIndex);
      if (at === -1) return rows;
      return [
        ...rows.slice(0, at),
        <div
          key="tug-list-view-spacer--middle"
          className="tug-list-view-spacer tug-list-view-spacer--middle"
          style={{ height: `${middleSpacer.height}px` }}
          aria-hidden="true"
        />,
        ...rows.slice(at),
      ];
    };

    useListViewRenderedRangeReport({
      itemCount,
      onRenderedRangeChange,
      windowResult,
    });

    // Per-index ref + click callback registry. React's ref protocol
    // fires the OLD callback with `null` and the NEW callback with
    // the element whenever the callback identity changes between
    // renders, even if the element is the same DOM node. Inline
    // arrow functions (`ref={(el) => ...}`) create fresh identities
    // every render and force an unobserve+observe churn cycle on
    // every cell. Caching one stable callback per index keeps
    // identity stable across re-renders so a steady-state window
    // produces zero observer churn.
    //
    // The Map grows with the largest index ever rendered; entries
    // for indices that scroll out are kept (and reused on scroll-
    // back) since the closure cost is small and memoization is the
    // simpler path. A future data-source-shrink-aware pruner can be
    // added if list cardinality ever crosses a threshold where the
    // bookkeeping matters.
    //
    // The click handler reads `delegate?.listViewDidSelect` from a ref so
    // consumers swapping delegates between renders don't see lost
    // clicks during the swap, and so the cached closure stays
    // identity-stable while still routing to the current delegate.
    const delegateRef = React.useRef(delegate);
    delegateRef.current = delegate;

    // The click and keydown handlers also read `dataSource.roleForIndex`
    // from a ref so a role transition between render and click is
    // reflected — e.g. a cell that ticks to `"header"` between mount
    // and the user's click does NOT fire `listViewDidSelect`, even though the
    // cached click-callback was minted when the role was still
    // `"cell"`. Reading from the live ref also keeps the cached
    // callback identity-stable across data-source identity swaps,
    // mirroring the `delegateRef` pattern above.
    const dataSourceRef = React.useRef(dataSource);
    dataSourceRef.current = dataSource;

    // Commit a row's selection under the multi-select contract. Returns the
    // intent it committed, or `null` when the list is not in multi-select mode
    // and the caller should run the ordinary `listViewDidSelect` path instead.
    //
    // What the caller does NEXT is the caller's, because the three gestures
    // that reach here mean different things about activation: a plain click
    // selects AND fronts, a modifier click only selects (building a
    // selection by clicking would raise every card it touched), and Space only
    // selects (Enter is the activating key, and a list that acts on both has
    // no way to say "this one" without opening it).
    const commitMultiSelect = (
      index: number,
      intent: MultiSelectIntent,
    ): MultiSelectIntent | null => {
      const ms = multiSelectRef.current;
      if (ms === undefined) return null;
      const id = dataSourceRef.current.idForIndex(index);
      const took =
        intent === "toggle"
          ? ms.onToggle(id)
          : intent === "extend"
            ? ms.onExtendTo(id)
            : ms.onPick(id);
      return took ? intent : null;
    };
    commitMultiSelectRef.current = commitMultiSelect;

    const { cardId, focusEngineActiveRef, focusableId, manager, moveCursorTo } =
      useListViewFocusEngine({
        attachedCursorIndexReadRef,
        attachedCursorMoveRef,
        attachedCursorReleaseRef,
        attachedFilter,
        captureKeys,
        cellElementMapRef,
        commitMultiSelect,
        commitMultiSelectRef,
        commitOnEnter,
        dataSourceRef,
        delegate,
        delegateRef,
        descendIntoRowRef,
        engineFocusableRef,
        estimatedHeightForKindOnly,
        focusEngineActive,
        focusGroup,
        focusOrder,
        focusPolicy,
        heightForIndex,
        heightIndexRef,
        initialSelectedIndex,
        leadingOffsetPx,
        moveCursorToRef,
        multiSelectRef,
        multiSelectSetStands,
        onCursorChangeRef,
        pendingScrollCorrectionRef,
        rectSpaceRebasePx,
        reportedCursorIdRef,
        scrollContainerRef,
        seedSelection,
        selectedIndex,
        selectionFollowsCursor,
        selectionRequired,
        selectionRequiredRef,
        setSelectedIndex,
        singleSelect,
        smartScrollRef,
      });

    const { getCellCallbacks } = useListViewCellCallbacks({
      activateOnDoubleClickRef,
      cardId,
      cellElementMapRef,
      commitMultiSelect,
      dataSourceRef,
      delegateRef,
      focusEngineActiveRef,
      focusableId,
      manager,
      moveCursorTo,
      observerRef,
      selectionRequiredRef,
      setSelectedIndex,
    });

    // Row-layout context payload published to descendant `TugListRow`s.
    // Memoized on its fields so the object identity is stable across
    // scroll-tick re-renders — the context value churning would re-render
    // every row needlessly.
    const rowLayoutValue = React.useMemo(
      () => ({
        variant: rowVariant ?? null,
        selectedAccent,
        density: rowDensity ?? null,
        selectionSurface: selectionSurface ?? null,
      }),
      [rowVariant, selectedAccent, rowDensity, selectionSurface],
    );

    // Resolve `rowSeparator` into the divider's CSS custom-property
    // values + the `data-row-separator` mode. Omitting the prop leaves
    // both unset, so the flush divider renders exactly as before ([L06]).
    const resolvedSeparator = resolveRowSeparator(rowSeparator);
    const rowSeparatorMode =
      rowSeparator === undefined
        ? undefined
        : resolvedSeparator === null
          ? "none"
          : "on";
    const separatorStyle: React.CSSProperties | undefined =
      resolvedSeparator !== null && rowSeparator !== undefined
        ? ({
            "--tugx-list-view-divider-thickness": resolvedSeparator.thickness,
            ...(resolvedSeparator.color !== null
              ? { "--tugx-list-view-divider-color": resolvedSeparator.color }
              : {}),
          } as React.CSSProperties)
        : undefined;

    // The two presentation props that write a token and a gating attribute:
    // alternating row tint and the list's text measure. Both are absent
    // entirely when the prop is omitted, so a list that asks for neither has
    // the DOM it always had.
    const resolvedStriping = resolveRowStriping(rowStriping);
    const rowTextSizeValue =
      rowTextSize === undefined
        ? undefined
        : typeof rowTextSize === "number"
          ? `${rowTextSize}px`
          : rowTextSize;
    const containerStyle: React.CSSProperties | undefined =
      separatorStyle === undefined &&
      resolvedStriping === null &&
      rowTextSizeValue === undefined &&
      maxHeight === undefined
        ? undefined
        : ({
            ...separatorStyle,
            ...(resolvedStriping !== null
              ? {
                  "--tugx-list-view-stripe-color": resolvedStriping.color,
                  "--tugx-list-view-stripe-base-color":
                    resolvedStriping.baseColor,
                }
              : {}),
            ...(rowTextSizeValue !== undefined
              ? { "--tugx-list-row-font-size": rowTextSizeValue }
              : {}),
            ...(maxHeight !== undefined
              ? {
                  maxHeight:
                    typeof maxHeight === "number" ? `${maxHeight}px` : maxHeight,
                }
              : {}),
          } as React.CSSProperties);

    // Rows are native per-row Tab stops only for an un-authored, non-subordinate
    // list (today's default). A `focusGroup` listbox is one container stop with a
    // movement cursor; a subordinate list contributes no stops.
    const rowsAreNativeStops = !focusEngineActive && !keyboardSubordinate;

    return (
      <div
        ref={setScrollContainerRef}
        data-slot="tug-list-view"
        className={cn("tug-list-view", className)}
        {...rest}
        data-tug-scroll-key={componentStatePreservationKey ?? "tug-list-view"}
        data-row-variant={rowVariant}
        data-sizing={sizing === "content" ? "content" : undefined}
        data-reserve-scrollbar={reserveScrollbar ? "" : undefined}
        data-scrollbar={scrollbar === "drawn" ? "drawn" : undefined}
        data-concealed={concealed ? "" : undefined}
        data-presentation={presentation === "rail" ? "rail" : undefined}
        data-frame={frame === undefined || frame === "none" ? undefined : frame}
        data-inset={inset === "none" ? "none" : undefined}
        data-scroll-padding-end={
          scrollPaddingEnd === "none" ? "none" : undefined
        }
        data-row-separator={rowSeparatorMode}
        data-row-striping={resolvedStriping !== null ? "on" : undefined}
        data-row-text-size={rowTextSizeValue !== undefined ? "" : undefined}
        data-selection-surface={
          selectionSurface === "control" ? "control" : undefined
        }
        data-interactive={interactive ? undefined : "false"}
        data-offscreen-skip={
          inline === true && offscreenSkip ? "" : undefined
        }
        style={containerStyle}
        role={listRole}
        // A subordinate list adds no Tab stop of its own (the filter input owns
        // focus); an un-authored interactive list is a native focus stop at
        // `0`. An ENGINE-authored list renders NO tabindex (the keyboard
        // is engine state): the walk owns Tab and the ring is
        // engine-projected, so DOM focusability buys nothing — and any
        // tabindex'd container is still mouse-focusable, inviting mousedown
        // focus churn the watchdog then has to park. The same no-tabindex
        // rule covers subordinate lists (zero stops by contract) and
        // read-only listings (`interactive={false}`, e.g. the dev
        // transcript), where a focusable container would steal the caret
        // from the surface that owns it.
        tabIndex={
          focusEngineActive || keyboardSubordinate || !interactive
            ? undefined
            : 0
        }
      >
        {/* The top breathing spacer — a sticky, zero-interaction first child.
            First in flow, so a `::before` pseudo could never take its place;
            sticky so the block-axis breathing room does not push the scrollport
            top away from sticky group headers. */}
        <div className="tug-list-view-top-spacer" aria-hidden="true">
          {/* The drawn scrollbar's rail ([`scrollbar="drawn"`]): pinned with
              the spacer at the scrollport's top and stood out over the lane
              the hidden native bar left as padding. `useScrollThumb` sizes it
              and paints the thumb ([L06]). */}
          {scrollbar === "drawn" ? (
            <div ref={scrollRailRef} className="tug-list-view-scroll-rail" data-slot="tug-list-view-scroll-rail">
              <div ref={scrollThumbRef} className="tug-list-view-scroll-thumb" />
            </div>
          ) : null}
        </div>
        {/* Leading content — a permanent, un-indexed element above row 0 that
            scrolls with the content (see `leading` prop). Sits ABOVE
            the top spacer, because the spacer stands in for evicted rows:
            were the leading element below it, a grown spacer would push this
            permanent header down into the middle of the list. With the
            spacer at zero (plain inline, and the windowed path at the top of
            its range) the two orderings are visually identical, which is why
            this went unnoticed until eviction gave the spacer a height. */}
        {leading !== undefined ? (
          <div
            ref={leadingElRef}
            className="tug-list-view-leading"
            data-slot="tug-list-view-leading"
          >
            {leading}
          </div>
        ) : null}
        {/* **Spacer height belongs in the render pass.** It stands in for
            the rows the window left out, so it is the other half of the row
            set React is rendering right beside it — one piece of geometry,
            and it must land in ONE mutation batch.

            Writing it from a `useLayoutEffect` instead splits that geometry
            across React's commit boundary. The mutation phase removes the
            evicted rows and their combined extent — thousands of pixels on
            a transcript — leaves the document; the layout phase puts it
            back. In between, the document is short by exactly that amount,
            and layout is lazy, so this is harmless right up until something
            forces layout in that window. Then the browser clamps `scrollTop`
            to the short maximum and does NOT restore it when the spacer
            grows back microseconds later — the user's position is simply
            gone. Plenty of readers sit in that window: every child layout
            effect (children run before parents), the front-insert
            scroll-hold's `scrollHeight` read, the ring-height effect's
            `clientHeight` read.

            Rendering the height closes the window by construction rather
            than by hunting readers, so a sixth reader added later cannot
            reopen it. `windowResult` is already computed in the render body
            and already decides which rows are rendered, so nothing new is
            calculated and no new render is scheduled.

            Do not re-add a DOM-side writer alongside this one: React skips
            re-applying a `style` value it believes unchanged, so the two
            would go stale against each other. */}
        <div
          ref={topSpacerRef}
          className="tug-list-view-spacer tug-list-view-spacer--top"
          style={{ height: `${windowResult.topSpacerHeight}px` }}
          aria-hidden="true"
        />
        <OuterScrollportProvider scrollport={scrollportEl}>
        <ScrollerProvider scroller={scrollerFacadeRef.current}>
        <TugListRowLayoutProvider value={rowLayoutValue}>
        <div
          className="tug-list-view-window"
          ref={listWindowElRef}
          data-modal-cell={modalCell !== null ? "" : undefined}
        >
          {withMiddleSpacer(renderedRange.map(({ index, id, kind, role, enabled, live }) => {
            // Role-aware wrapper attributes:
            //  - `tabIndex` is `0` for cells (focusable, in tab order)
            //    and `-1` for headers/footers (not focusable). See
            //    "Row roles" in the top-of-file docstring.
            //  - Rows are individual native Tab stops ONLY for an
            //    un-authored, non-subordinate list. A `focusGroup` listbox
            //    is one stop with a movement cursor; a subordinate list adds
            //    no stops — both make rows `-1`, with the active row shown by
            //    the cursor / selection, not Tab focus.
            //  - `data-list-cell-role` is set only for non-default
            //    roles, keeping the existing default-cell DOM shape
            //    byte-identical for backwards-compatible CSS
            //    selectors that don't yet know about roles.
            //  - A disabled cell is visible but unpickable: it drops out
            //    of the native Tab order (`tabIndex={-1}`) and carries
            //    `data-disabled` / `aria-disabled` so CSS and assistive
            //    tech reflect the state. The movement cursor already skips
            //    it via `isCursorableRow`.
            //  - An engine-authored or subordinate list renders NO tabindex
            //    on its wrappers: the movement cursor is the row
            //    affordance, and `-1` wrappers are still mouse-focusable —
            //    pointless focus churn for the watchdog to park. The same
            //    applies to a read-only, un-authored listing
            //    (`interactive={false}`), where a focusable wrapper would
            //    steal the caret from the surface that owns it.
            const wrapperTabIndex = !rowsAreNativeStops
              ? undefined
              : !interactive
                ? undefined
                : role === "cell" && enabled
                  ? 0
                  : -1;
            const wrapperRoleAttr = role === "cell" ? undefined : role;
            // `selectionRequired` mode — the owned selected row.
            // Surfaced two ways from the one source: `data-selected`
            // on the wrapper (the CSS-cascade hook,
            // `.tug-list-view-cell[data-selected="true"]`) and the
            // `selected` cell prop (the render-logic hook a cell
            // renderer forwards into a presentational child). The
            // wrapper attribute is absent entirely when the feature
            // is off, keeping the default-cell DOM shape unchanged.
            // Multi-select membership paints through the same attribute as the
            // owned single selection: one row-selected look, whichever mode put
            // the row there. A list in multi-select mode is normally not also
            // `selectionRequired`, so the two rarely meet — and where they do,
            // either being true means "this row is in the selection".
            const cellSelected =
              effectiveSelectedIndex === index ||
              multiSelect?.selectedIds.has(id) === true;
            // No per-cell height styling FROM RENDER. `inline` mode mounts
            // every cell at its real, measured height — no estimates, no
            // saved-height min-height. The scroll height is the true sum
            // of row heights, so the scrollbar never shifts. With
            // `offscreenSkip`, the cell ResizeObserver later stamps each
            // cell's EXACT measured height as `contain-intrinsic-size`
            // (a DOM write, [L06]) so far-offscreen cells can skip
            // style/layout/paint at precisely their true size.
            // The wrapper is memoized ({@link TugListRowWrapper}): a row
            // whose version and wrapper props did not move is skipped, so a
            // tick reconciles the rows it changed rather than the window.
            return (
              <TugListRowWrapper
                key={id}
                index={index}
                id={id}
                kind={kind}
                parity={parityForIndex(index)}
                headingBand={headingBandForIndex(index)}
                cellRole={wrapperRoleAttr}
                selected={cellSelected}
                modal={modalCell !== null && modalCell === id}
                enabled={enabled}
                live={live}
                itemRole={itemRole}
                tabIndex={wrapperTabIndex}
                callbacks={getCellCallbacks(index)}
                Renderer={cellRenderers[kind]}
                dataSource={dataSource}
                focusMode={
                  focusEngineActive ? `${focusableId}-row-${index}` : null
                }
                rowVersion={
                  dataSource.rowVersion !== undefined
                    ? dataSource.rowVersion(index)
                    : listVersion
                }
              />
            );
          }))}
        </div>
        {/* Trailing content — a permanent, un-indexed element after the last
            row, inside the scroll façade providers so a hosted dialog reads
            `useScroller()` (see `trailing` prop). */}
        {trailing !== undefined ? (
          <div className="tug-list-view-trailing" data-slot="tug-list-view-trailing">
            {trailing}
          </div>
        ) : null}
        </TugListRowLayoutProvider>
        </ScrollerProvider>
        </OuterScrollportProvider>
        {/* Rendered, not written from an effect — see the top spacer for
            why splitting window geometry across the commit boundary costs
            the user their scroll position. */}
        <div
          ref={bottomSpacerRef}
          className="tug-list-view-spacer tug-list-view-spacer--bottom"
          style={{ height: `${windowResult.bottomSpacerHeight}px` }}
          aria-hidden="true"
        />
        {/* The extent floor. Pins the scrollable extent at the last
            settled value so it cannot dip mid-mutation — WebKit clamps
            the scroll offset synchronously at renderer removal, before
            the sibling spacer styles land, and no scroll API can
            witness that moment (see the commit bracket). Out of flow,
            one pixel wide, no pointer target, no paint: it exists only
            as scroll overflow. Rendered with NO height — the commit
            bracket is its single writer ([L06]), so React never goes
            stale against it. */}
        <div
          ref={extentFloorRef}
          className="tug-list-view-floor"
          aria-hidden="true"
        />
      </div>
    );
  },
);

// `forwardRef` collapses generics; cast back to the generic shape so
// consumers see typed cell-renderer props when they narrow the data-
// source generic. The runtime value is the same `forwardRef` object.
export const TugListView = TugListViewInner as unknown as TugListViewComponent;
