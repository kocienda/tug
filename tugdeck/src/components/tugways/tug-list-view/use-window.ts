/**
 * The list view's window for this commit: which rows mount, the spacers
 * that stand in for the rest, and the height accessors every later part
 * reads.
 *
 * A region of `TugListView`'s render function, moved here whole and called
 * where it stood. It reads the scroll geometry the list kept rather than
 * the live DOM, captures a pending prepend, seeds the persisted heights
 * once, and cuts the window: every row for a list that is not windowed,
 * the held window under a motion hold, a computed window otherwise, and
 * a cold window for a commit with no geometry. Hook order is the
 * entry's, because the call sits where the region was.
 *
 * Laws:
 * - [L24] the window slice is derived structure, recomputed each render.
 * - [L23] the persisted heights seed the ledger before the first window.
 */

import React from "react";
import { gestureScope } from "@/lib/gesture-scope";
import {
  anchorDepthFromEnd,
  anchorRowIndexInWindow,
} from "@/lib/session-restore-window";
import type { SmartScroll } from "@/lib/smart-scroll";

import type { SavedRegionScroll } from "../use-component-state-preservation";
import type { HeightIndex } from "./list-view-height-index";
import type { PersistedHeightLedger } from "./list-view-height-persist";
import { detectPrepend } from "./list-view-prepend";
import type { TugListViewHeadingBand, TugListViewStripeParity } from "./list-view-striping";
import {
  computeWindow,
  EVICT_MOUNT_MARGIN_VIEWPORTS,
  EVICT_RETAIN_MARGIN_VIEWPORTS,
  coldWindow,
  holdCommittedWindow,
  resolveEvictSegments,
  type ColdWindowAnchor,
  type ComputeWindowResult,
  type HeldWindow,
  type RowRun,
} from "./list-view-window";
import { DEFAULT_ESTIMATED_HEIGHT, OVERSCAN_COUNT } from "./constants";
import type { TugListViewDataSource, TugListViewDelegate } from "./types";

export interface ListViewWindowInputs {
  answeredSizeRef: React.RefObject<{ w: number; h: number } | null>;
  dataSource: TugListViewDataSource;
  delegate: TugListViewDelegate | undefined;
  evictModeEnabled: boolean;
  followBottomEffective: boolean;
  heightIndexRef: React.RefObject<HeightIndex>;
  initialSettlePendingRef: React.RefObject<boolean | null>;
  inline: boolean | undefined;
  itemCount: number;
  leadingOffsetPx: () => number;
  mountSeededRef: React.RefObject<boolean>;
  pendingPrependRef: React.RefObject<{
    added: number;
    oldScrollHeight: number;
    oldScrollTop: number;
  } | null>;
  persistedHeights: PersistedHeightLedger | undefined;
  pinnedRangeRef: React.RefObject<{ first: number; last: number } | null>;
  prevFirstIdRef: React.RefObject<string | null>;
  prevPrependCountRef: React.RefObject<number>;
  prevRenderedCountRef: React.RefObject<number>;
  prevSegmentRef: React.RefObject<RowRun | null>;
  prevSpacersRef: React.RefObject<{
    top: number;
    bottom: number;
    middle: { beforeIndex: number; height: number } | null;
  } | null>;
  prevWindowRangeRef: React.RefObject<{ first: number; last: number } | null>;
  rowGapPxRef: React.RefObject<number | null>;
  savedRegionScroll: SavedRegionScroll | undefined;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  seedHeightsFromRecord: (record: PersistedHeightLedger, count: number) => boolean;
  smartScrollRef: React.RefObject<SmartScroll | null>;
}

export interface ListViewWindowOutputs {
  deriveLiveAnchor: () => {
    index: number;
    offset: number;
    rowOffset: number;
    turnDepth: number | undefined;
    rowDepth: number | undefined;
  } | null;
  estimatedHeightForKindOnly: (index: number) => number;
  evictingThisCommit: boolean;
  fellBackThisCommit: boolean;
  firstRowId: string | null;
  heightForIndex: (index: number) => number;
  held: HeldWindow | null;
  heldPrependAdded: number;
  isMountedIndex: (index: number) => boolean;
  medianEstimateRef: React.RefObject<number | null>;
  middleSpacer: { beforeIndex: number; height: number } | null;
  parityForIndex: (index: number) => TugListViewStripeParity;
  headingBandForIndex: (index: number) => TugListViewHeadingBand | null;
  renderedItemCount: number;
  segment: RowRun | null;
  windowResult: ComputeWindowResult;
}

export function useListViewWindow(inputs: ListViewWindowInputs): ListViewWindowOutputs {
  const {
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
  } = inputs;

  // Scroll geometry for the window, from what is KEPT rather than the
  // live DOM. A render reads ahead of
  // its own commit's writes, so a live `scrollTop` or `clientHeight`
  // here made the list view's commit bracket, which reads after them, a
  // forced layout in every set-up.
  //
  // The height is the scrollport size last answered (the container
  // observer's, or a crossing door's). The top is SmartScroll's
  // `keptScrollTop`: the value its last `scroll` event delivered or its
  // own last write left, which a pin knows exactly. A commit whose item
  // count fell reads both from the DOM, because the browser may have
  // clamped the top with no write anybody counted. On the first render
  // the ref is still null (it attaches in the same commit), producing a
  // degenerate window until the post-mount tick, whose render reads the
  // DOM once: nothing is answered yet.
  const scrollEl = scrollContainerRef.current;
  const keptScroll = smartScrollRef.current;
  const keptSize = answeredSizeRef.current;
  const itemCountFell = itemCount < prevRenderedCountRef.current;
  const scrollTop =
    scrollEl === null
      ? 0
      : keptScroll !== null && keptScroll.keptScrollTop !== null && !itemCountFell
        ? keptScroll.keptScrollTop
        : scrollEl.scrollTop;
  const viewportHeight =
    scrollEl === null
      ? 0
      : keptSize !== null && !itemCountFell
        ? keptSize.h
        : scrollEl.clientHeight;

  // Seed the list-internal batch-freeze once: a list that mounts with
  // content is rendering a batch (cold-restore reveal), so freeze the
  // scroll battery until its first settle. A list that mounts empty (a
  // live session that grows turn-by-turn) never freezes here.
  if (initialSettlePendingRef.current === null) {
    initialSettlePendingRef.current = itemCount > 0;
  }

  // Front-insert detection ([L23], inline transcript). The first row's
  // stable id changes only when rows are inserted ahead of it (a
  // prepend); an append leaves it unchanged. Capture pre-commit scroll
  // geometry NOW — the compensation layout effect runs after the new
  // rows are in the DOM, too late to read the old `scrollHeight`. The
  // ref-write-in-render is the function-component scroll-anchoring
  // escape hatch (a read of the live DOM + a ref stash, no React
  // state); the `pending === null` guard makes a StrictMode double
  // render capture once. Gated to `inline` (the transcript's mode);
  // the windowed path keeps its own spacer-based scroll machinery.
  const firstRowId =
    inline === true && itemCount > 0 ? dataSource.idForIndex(0) : null;

  // The motion hold ([D9]: nothing mounts between a settle's first frame
  // and its land). While the gate is closed, a commit that reaches the
  // list — any commit: `scrollTick` already waits for the gate, but a
  // parent re-render or an unheld update does not — renders exactly the
  // rows the last unheld commit rendered, with its spacers verbatim. A row
  // that arrived under the hold, with a height or without one, mounts on
  // the re-window after the gate opens. Only a data shrink renders unheld.
  const prevCommittedRange = prevWindowRangeRef.current;
  const held =
    inline === true &&
    evictModeEnabled &&
    prevCommittedRange !== null &&
    prevSpacersRef.current !== null &&
    gestureScope.isMotionHeld()
      ? holdCommittedWindow(
          prevCommittedRange,
          prevSegmentRef.current,
          prevRenderedCountRef.current,
          detectPrepend(
            prevFirstIdRef.current,
            prevPrependCountRef.current,
            firstRowId,
            itemCount,
          )?.added ?? 0,
          itemCount,
        )
      : null;
  const heldPrependAdded =
    held === null ? 0 : held.renderedCount - prevRenderedCountRef.current;
  // What this commit renders of the data. Effects that react to new rows
  // key on this rather than on `itemCount`, so a row a held commit left out
  // is reacted to by the commit that renders it.
  const renderedItemCount = held === null ? itemCount : held.renderedCount;

  // A held commit captures no prepend: the shift and the compensation wait
  // for the unheld commit that renders the prepended rows.
  if (
    inline === true &&
    held === null &&
    scrollEl !== null &&
    pendingPrependRef.current === null
  ) {
    const prepend = detectPrepend(
      prevFirstIdRef.current,
      prevPrependCountRef.current,
      firstRowId,
      itemCount,
    );
    if (prepend !== null) {
      pendingPrependRef.current = {
        added: prepend.added,
        oldScrollHeight: scrollEl.scrollHeight,
        oldScrollTop: scrollEl.scrollTop,
      };
    }
  }

  // The mount seed. The ledger is empty and no prepend can be pending,
  // so the persisted heights go in here, before the first window is
  // computed, and that window is cut against them. Rows that appear
  // later are seeded by the layout effect after the front-insert
  // effect. The flag makes a StrictMode double render seed once.
  if (!mountSeededRef.current) {
    mountSeededRef.current = true;
    if (persistedHeights !== undefined && heightIndexRef.current.size === 0) {
      seedHeightsFromRecord(persistedHeights, itemCount);
    }
  }

  // The band a row takes. The delegate answers for a sectioned list, whose
  // sections each count from their own top; a flat list has nothing to say
  // and gets the row's index parity.
  const stripeParityForIndex = delegate?.listViewStripeParityForIndex;
  const headingBandOfIndex = delegate?.listViewHeadingBandForIndex;
  const headingBandForIndex = React.useCallback(
    (index: number): TugListViewHeadingBand | null => headingBandOfIndex?.(index) ?? null,
    [headingBandOfIndex],
  );
  const parityForIndex = React.useCallback(
    (index: number): TugListViewStripeParity =>
      headingBandForIndex(index) !== null
        ? "none"
        : (stripeParityForIndex?.(index) ?? (index % 2 === 0 ? "even" : "odd")),
    [stripeParityForIndex, headingBandForIndex],
  );

  const estimatedHeightForKind = delegate?.listViewEstimatedHeightForKind;
  // In eviction mode a row with no height stands in its spacer at the
  // ledger's median, rounded, once the ledger holds any height. Read
  // through a ref so the estimate's identity does not move with the
  // median: the SmartScroll install effect's resolvers close over the
  // mount-time function, and the Fenwick cache matches on identity. When
  // the integer moves, the bookkeeping effect re-estimates the cache.
  const medianEstimateRef = React.useRef<number | null>(null);
  const estimatedHeightForKindOnly = React.useCallback(
    (index: number): number => {
      const median = medianEstimateRef.current;
      if (median !== null) return median;
      const kind = dataSource.kindForIndex(index);
      return estimatedHeightForKind?.(kind) ?? DEFAULT_ESTIMATED_HEIGHT;
    },
    [dataSource, estimatedHeightForKind],
  );
  const heightForIndex = React.useCallback(
    (index: number): number => {
      const measured = heightIndexRef.current.get(index);
      if (measured !== undefined) return measured;
      return estimatedHeightForKindOnly(index);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
    [estimatedHeightForKindOnly],
  );

  /**
   * What the user is looking at right now, in the coordinates that
   * survive a relayout: which row sits at the viewport top, and how far
   * into it the top edge falls.
   *
   * Two callers, one derivation. The `data-tug-scroll-state` writer
   * serializes it for the cross-mount bag, and the resize-episode
   * handler feeds it straight back to `makeAnchorResolver` — the two
   * must agree about what "the anchor" means or a width change and a
   * reload would put the user in two different places.
   *
   * Returns `null` when there is nothing to anchor to: an empty source,
   * or a hidden scroller (`display: none` reads `scrollTop` as 0, which
   * is the absence of a position rather than a position).
   */
  const deriveLiveAnchor = React.useCallback((): {
    index: number;
    offset: number;
    /** The same top edge measured from the ANCHOR ROW rather than from the turn it belongs to. */
    rowOffset: number;
    turnDepth: number | undefined;
    rowDepth: number | undefined;
  } | null => {
    const el = scrollContainerRef.current;
    if (el === null || el.clientHeight === 0) return null;
    const total = dataSource.numberOfItems();
    if (total <= 0) return null;
    const scrollTop = el.scrollTop;
    // Convert to the row coordinate space (origin = row 0's top) by
    // discounting any leading content above row 0.
    const leadingTop = leadingOffsetPx();
    const rowSpaceScrollTop = Math.max(0, scrollTop - leadingTop);
    const anchorIndex = heightIndexRef.current.indexForOffset(
      rowSpaceScrollTop,
      total,
      estimatedHeightForKindOnly,
    );
    // Anchor depth, invariant across a reload because the loaded window is
    // always bottom-contiguous. A turn-windowed source (the transcript)
    // reports a **turn** depth: one quantity sizes the resume
    // window and re-finds the anchored turn, with no row↔turn unit to
    // bridge. A non-turn source reports a row depth. Either is robust where
    // the raw `index` is not: a save with older content paged in (a deep
    // window) reloads against the default window, which `index` would
    // over-run.
    const turnDepth = dataSource.turnDepthFromEnd?.(anchorIndex);
    // Offset basis: for the turn path, the anchored turn's first row, so the
    // persisted pixel offset is measured within the anchored turn and the
    // restore relocates to the same row via the same resolver. Otherwise the
    // anchor row itself.
    let basisRow = anchorIndex;
    if (typeof turnDepth === "number") {
      const tr = dataSource.rowIndexForTurnDepthFromEnd?.(turnDepth);
      if (typeof tr === "number") basisRow = tr;
    }
    const basisTop =
      heightIndexRef.current.offsetForIndex(
        basisRow,
        estimatedHeightForKindOnly,
      ) + leadingTop;
    const rowTop =
      heightIndexRef.current.offsetForIndex(
        anchorIndex,
        estimatedHeightForKindOnly,
      ) + leadingTop;
    return {
      index: anchorIndex,
      offset: Math.max(0, scrollTop - basisTop),
      rowOffset: Math.max(0, scrollTop - rowTop),
      turnDepth: typeof turnDepth === "number" ? turnDepth : undefined,
      rowDepth:
        typeof turnDepth === "number"
          ? undefined
          : anchorDepthFromEnd(total, anchorIndex),
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, [dataSource, estimatedHeightForKindOnly, leadingOffsetPx]);

  // Windowing decision: when the consumer opts into `inline`,
  // render every cell — no spacers, no overscan math. This collapses
  // the class of "first-time-measured cell shifts scrollHeight"
  // bugs because every cell is observed from mount, so `heightIndex`
  // is fully populated before the user can scroll and never reverts
  // to estimates. Otherwise the windowed path runs as before.
  const fullRangeResult = {
    firstIndex: 0,
    lastIndex: itemCount,
    topSpacerHeight: 0,
    bottomSpacerHeight: 0,
    // `totalHeight` is only consumed by `scrollToIndex`'s
    // estimated-jump path, which is itself a no-op when every
    // cell is rendered (the imperative handle's
    // `scrollToElement` branch fires instead). Reporting 0 here
    // is harmless.
    totalHeight: 0,
  };

  // Eviction ([L24]: the window slice is derived structure, not
  // state). Eviction mode keeps only the rows near the scrollport and
  // stands spacers in for the rest.
  //
  // No commit mounts the full range. A row with no height stands in its
  // spacer at an estimate — the ledger's median — and drains, as a
  // stale height does, through a capped *measure segment* nearest the
  // window, one per commit (`resolveEvictSegments`). That reverses the
  // earlier rule that a row with no height was never in a spacer, which
  // mounted a missing run whole and rendered every row of a cold ledger.
  // The reader's place is held by a restore target while estimates
  // resolve. A commit with no geometry — the first, before the scroller
  // exists, or one that mounts hidden — renders a cold window at the
  // tail or the saved anchor. A batch load windows like any other commit.
  // A commit that renders the full range anyway is counted as a fallback,
  // which is a tripwire: nothing should reach it.
  //
  // Spacer geometry for rows `[a, b)` is one quantity everywhere: the
  // ledger's prefix sums, which read the Fenwick cache when it is
  // prepared and walk otherwise. Ledger entries are outer extents
  // (height plus row gap).
  const spacerHeight = (a: number, b: number): number => {
    if (b <= a) return 0;
    const ledger = heightIndexRef.current;
    return Math.max(
      0,
      ledger.offsetForIndex(b, estimatedHeightForKindOnly) -
        ledger.offsetForIndex(a, estimatedHeightForKindOnly),
    );
  };
  // Where a cold window sits: the saved anchor's row when the bag holds
  // one (relocated by depth, as the restore resolver relocates it), else
  // the tail for a following list and the top for one that is not.
  const coldAnchor = (): ColdWindowAnchor => {
    const meta = savedRegionScroll?.meta as
      | { atBottom?: unknown; anchor?: unknown }
      | null
      | undefined;
    if (meta != null && typeof meta === "object" && meta.atBottom !== true) {
      const a = meta.anchor as
        | { index?: unknown; turnDepthFromEnd?: unknown; depthFromEnd?: unknown }
        | null
        | undefined;
      if (a != null && typeof a === "object") {
        let row: number | null = null;
        if (typeof a.turnDepthFromEnd === "number") {
          row = dataSource.rowIndexForTurnDepthFromEnd?.(a.turnDepthFromEnd) ?? null;
        } else if (typeof a.depthFromEnd === "number") {
          row = anchorRowIndexInWindow(itemCount, a.depthFromEnd);
        } else if (typeof a.index === "number" && a.index >= 0 && a.index < itemCount) {
          row = a.index;
        }
        if (row !== null) return { kind: "row", index: row };
      }
    }
    return followBottomEffective ? { kind: "tail" } : { kind: "row", index: 0 };
  };
  let windowResult = fullRangeResult;
  let segment: RowRun | null = null;
  let evictingThisCommit = false;
  const heldSpacers = held === null ? null : prevSpacersRef.current;
  if (held !== null && heldSpacers !== null) {
    segment = held.segment;
    windowResult = {
      firstIndex: held.firstIndex,
      lastIndex: held.lastIndex,
      topSpacerHeight: heldSpacers.top,
      bottomSpacerHeight: heldSpacers.bottom,
      totalHeight: 0,
    };
    evictingThisCommit = true;
  } else if (inline !== true) {
    windowResult = computeWindow({
      itemCount,
      scrollTop,
      viewportHeight,
      overscanCount: OVERSCAN_COUNT,
      estimatedHeightForIndex: heightForIndex,
      pinnedRange: pinnedRangeRef.current,
    });
  } else if (evictModeEnabled && itemCount > 0 && viewportHeight > 0) {
    const ledger = heightIndexRef.current;
    const candidate = computeWindow({
      itemCount,
      scrollTop,
      viewportHeight,
      overscanCount: OVERSCAN_COUNT,
      estimatedHeightForIndex: heightForIndex,
      pinnedRange: pinnedRangeRef.current,
      mountMarginPx: viewportHeight * EVICT_MOUNT_MARGIN_VIEWPORTS,
      retainMarginPx: viewportHeight * EVICT_RETAIN_MARGIN_VIEWPORTS,
      prevRange: prevWindowRangeRef.current,
    });
    const totalHeight = candidate.totalHeight;
    const resolution = resolveEvictSegments(
      candidate,
      ledger,
      itemCount,
      viewportHeight,
      heightForIndex,
    );
    segment = resolution.segment;
    const above = segment !== null && segment.lastIndex <= resolution.firstIndex;
    windowResult = {
      firstIndex: resolution.firstIndex,
      lastIndex: resolution.lastIndex,
      topSpacerHeight: spacerHeight(
        0,
        above && segment !== null ? segment.firstIndex : resolution.firstIndex,
      ),
      bottomSpacerHeight: spacerHeight(
        !above && segment !== null ? segment.lastIndex : resolution.lastIndex,
        itemCount,
      ),
      totalHeight,
    };
    evictingThisCommit = true;
  } else if (evictModeEnabled && itemCount > 0) {
    // Hidden scroller (`display: none` — an inactive card tab), or a
    // zero-height allotment: `viewportHeight` is 0, so there is no
    // geometry to window against. Falling through to the full-range
    // result here would re-mount the entire transcript on every commit
    // a background streaming session produces — the exact DOM weight
    // eviction exists to shed. Hold the previously committed range
    // instead; the spacers keep their ledger-derived heights (nothing
    // lays out while hidden, so the values are inert), and the
    // scroll-container ResizeObserver's tick re-windows against real
    // geometry the moment the card is shown again. Rows appended while
    // hidden accumulate outside the held range unmeasured, and drain
    // through measure segments after the reveal.
    //
    // With nothing to hold — the first commit, before the scroller
    // exists, or a list that mounts hidden — the commit renders a cold
    // window instead: a few rows at the anchor, the tail when following
    // or the saved anchor's row when restoring, and the next commit with
    // geometry re-windows.
    const prev = prevWindowRangeRef.current;
    const heldFirst = prev === null ? 0 : Math.max(0, Math.min(prev.first, itemCount));
    const heldLast =
      prev === null ? 0 : Math.max(heldFirst, Math.min(prev.last, itemCount));
    const run =
      heldLast > heldFirst
        ? { firstIndex: heldFirst, lastIndex: heldLast }
        : coldWindow(itemCount, coldAnchor());
    windowResult = {
      firstIndex: run.firstIndex,
      lastIndex: run.lastIndex,
      topSpacerHeight: spacerHeight(0, run.firstIndex),
      bottomSpacerHeight: spacerHeight(run.lastIndex, itemCount),
      totalHeight: 0,
    };
    evictingThisCommit = true;
  }
  // The tripwire: an eviction-mode commit with rows that rendered them all.
  const fellBackThisCommit = evictModeEnabled && itemCount > 0 && !evictingThisCommit;
  // The spacer between the measure segment and the window. It sits inside
  // the window element, between rows, so the flex row gap lands on both
  // of its sides: the rows it stands for owe one gap fewer than their
  // ledger sum.
  const middleSpacer: { beforeIndex: number; height: number } | null =
    heldSpacers !== null
      ? heldSpacers.middle === null
        ? null
        : {
            beforeIndex: heldSpacers.middle.beforeIndex + heldPrependAdded,
            height: heldSpacers.middle.height,
          }
      : segment === null
      ? null
      : segment.lastIndex <= windowResult.firstIndex
        ? segment.lastIndex < windowResult.firstIndex
          ? {
              beforeIndex: windowResult.firstIndex,
              height: Math.max(
                0,
                spacerHeight(segment.lastIndex, windowResult.firstIndex) -
                  (rowGapPxRef.current ?? 0),
              ),
            }
          : null
        : windowResult.lastIndex < segment.firstIndex
          ? {
              beforeIndex: segment.firstIndex,
              height: Math.max(
                0,
                spacerHeight(windowResult.lastIndex, segment.firstIndex) -
                  (rowGapPxRef.current ?? 0),
              ),
            }
          : null;
  /** Whether `index` is mounted this commit: in the window or the segment. */
  const isMountedIndex = (index: number): boolean =>
    (index >= windowResult.firstIndex && index < windowResult.lastIndex) ||
    (segment !== null && index >= segment.firstIndex && index < segment.lastIndex);

  return {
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
  };
}
