/**
 * The list view's row reports: the display lifecycle a delegate hears
 * as rows enter and leave the rendered window, and the rendered range a
 * consumer hears when the window moves.
 *
 * Two regions of `TugListView`'s render function, each moved here whole
 * and called where it stood. The display lifecycle diffs the rendered
 * index set against the previous commit's every commit, firing
 * `listViewWillDisplay` for each row that entered and
 * `listViewDidEndDisplaying` for each that left. The rendered-range
 * report tells `onRenderedRangeChange` the window's inclusive bounds,
 * deduped against the last report. Effect order is the entry's, because
 * each call sits where its region was.
 *
 * Laws:
 * - [L03] both run in `useLayoutEffect`, after commit and before paint.
 */

import React from "react";

import type { ListViewWindowOutputs } from "./use-window";
import type { TugListRenderedRange, TugListViewDelegate } from "./types";

interface ListViewDisplayLifecycleInputs {
  delegate: TugListViewDelegate | undefined;
  itemCount: number;
  prevRenderedIndicesRef: React.RefObject<Set<number>>;
  segment: ListViewWindowOutputs["segment"];
  windowResult: ListViewWindowOutputs["windowResult"];
}

export function useListViewDisplayLifecycle(inputs: ListViewDisplayLifecycleInputs): void {
  const { delegate, itemCount, prevRenderedIndicesRef, segment, windowResult } = inputs;

  // Cell-lifecycle delegate dispatch. Runs every commit ([L03] —
  // synchronous after commit, before paint) and diffs the rendered
  // index set against the previous commit's set. Indices that just
  // entered the rendered window fire `delegate.listViewWillDisplay`;
  // indices that just left fire `delegate.listViewDidEndDisplaying`. Empty
  // diffs (the steady-state case where the window didn't move) cost
  // two empty Set walks and no callback invocations.
  //
  // Order pinning: `listViewWillDisplay` fires for every entered index
  // (ascending), THEN `listViewDidEndDisplaying` fires for every left index
  // (ascending). This matches UIKit's effective order during a
  // scroll/reuse pass — new cells are dequeued and configured
  // (`listViewWillDisplay`) before old cells are signalled gone
  // (`listViewDidEndDisplaying`). Documenting it here lets consumers depend
  // on the order.
  //
  // Each entered/left list is built by iterating its source set in
  // numeric-ascending order — both `currentSet` and `prev` are
  // populated by `for (let i = first; i < last; ...)`, so their
  // iteration order is already ascending.
  //
  // The closure captures the current render's `delegate`
  // identity, which is the freshest reference available — a
  // consumer that recreates `delegate` on every render gets fresh
  // closures every commit, with no missed transitions and no
  // re-fires (the diff is empty when the rendered set didn't
  // move). No deps array is correct here: every commit must run
  // the diff so that data-source ticks, scrolls, and viewport
  // changes are all captured.
  //
  // Unmount: the layout-effect's lifecycle does not call
  // `listViewDidEndDisplaying` on unmount in v1. Consumers that need
  // teardown signals beyond cell-level scroll-out should attach
  // them to the cell-renderer's own `useEffect` cleanup, which is
  // what UIKit-style imperative-pool reuse would surface
  // identically (cells stay mounted across the pool's lifetime;
  // only the table-view destruction would tear them down). This
  // keeps the lifecycle delegate purely about *visibility
  // transitions inside a live list view*, not list-view teardown.
  React.useLayoutEffect(() => {
    const currentSet = new Set<number>();
    for (let i = windowResult.firstIndex; i < windowResult.lastIndex; i += 1) {
      if (i >= itemCount) break;
      currentSet.add(i);
    }
    // A measure segment's rows are mounted rows like any other.
    if (segment !== null) {
      for (let i = segment.firstIndex; i < segment.lastIndex && i < itemCount; i += 1) {
        currentSet.add(i);
      }
    }

    const prev = prevRenderedIndicesRef.current;
    const willDisplayCb = delegate?.listViewWillDisplay;
    const didEndDisplayingCb = delegate?.listViewDidEndDisplaying;

    if (willDisplayCb !== undefined) {
      for (const i of currentSet) {
        if (!prev.has(i)) willDisplayCb(i);
      }
    }
    if (didEndDisplayingCb !== undefined) {
      for (const i of prev) {
        if (!currentSet.has(i)) didEndDisplayingCb(i);
      }
    }

    prevRenderedIndicesRef.current = currentSet;
  });
}

interface ListViewRenderedRangeReportInputs {
  itemCount: number;
  onRenderedRangeChange: ((range: TugListRenderedRange) => void) | undefined;
  windowResult: ListViewWindowOutputs["windowResult"];
}

export function useListViewRenderedRangeReport(inputs: ListViewRenderedRangeReportInputs): void {
  const { itemCount, onRenderedRangeChange, windowResult } = inputs;

  // Rendered-window notification ([L03] / `onRenderedRangeChange`). The
  // reported rows are the contiguous window, never a measure segment,
  // whose rows are off-screen and released as soon as they are measured;
  // report its inclusive bounds. The layout effect fires post-commit — after the cell ref
  // callbacks have populated `cellElementMapRef` — so a consumer's
  // `getElementForIndex` resolves for the whole reported range and it can
  // decorate synchronously before the browser paints. Deduped against the
  // last reported range so a re-render with an unchanged window is silent.
  const windowLastRendered = Math.min(windowResult.lastIndex, itemCount) - 1;
  const renderedFirstIndex =
    windowLastRendered >= windowResult.firstIndex ? windowResult.firstIndex : -1;
  const renderedLastIndex = renderedFirstIndex === -1 ? -1 : windowLastRendered;
  const lastReportedRangeRef = React.useRef<TugListRenderedRange | null>(null);
  React.useLayoutEffect(() => {
    if (onRenderedRangeChange === undefined) return;
    const prev = lastReportedRangeRef.current;
    if (
      prev !== null &&
      prev.firstIndex === renderedFirstIndex &&
      prev.lastIndex === renderedLastIndex &&
      prev.itemCount === itemCount
    ) {
      return;
    }
    const next: TugListRenderedRange = {
      firstIndex: renderedFirstIndex,
      lastIndex: renderedLastIndex,
      itemCount,
    };
    lastReportedRangeRef.current = next;
    onRenderedRangeChange(next);
  }, [onRenderedRangeChange, renderedFirstIndex, renderedLastIndex, itemCount]);
}
