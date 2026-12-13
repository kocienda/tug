/**
 * The list view's imperative handle: what a consumer holding the ref can
 * ask the list to do.
 *
 * A region of `TugListView`'s render function, moved here whole and called
 * where it stood. It holds the one-entry page step behind the handle's
 * `pageByEntry`, the late-bound refs
 * through which the handle reaches the focus engine's cursor verbs (the
 * focus engine assigns them below this call), and the
 * `useImperativeHandle` that publishes the handle. Hook order is the
 * entry's, because the call sits where the region was.
 *
 * Laws:
 * - [L06] every scroll the handle asks for is written by `SmartScroll`, never by state.
 * - [L07] the cursor verbs are read through refs the focus engine refreshes.
 */

import React from "react";
import { layoutRectOf } from "@/lib/page-zoom-store";

import { computePageNavigation } from "./list-view-page-navigation";
import type { TugListRevealRequest, TugListViewHandle } from "./types";
import type { ListViewMeasurementInputs } from "./use-measurement";
import type { ListViewPinAndRestoreInputs } from "./use-pin-and-restore";
import type { ListViewRangeRevealOutputs } from "./use-range-reveal";
import type { ListViewWindowInputs, ListViewWindowOutputs } from "./use-window";

interface ListViewHandleInputs {
  advanceRangeReveal: ListViewRangeRevealOutputs["advanceRangeReveal"];
  armEstimatedJump: ListViewRangeRevealOutputs["armEstimatedJump"];
  cellElementMapRef: ListViewMeasurementInputs["cellElementMapRef"];
  dataSource: ListViewWindowInputs["dataSource"];
  estimatedHeightForKindOnly: ListViewWindowOutputs["estimatedHeightForKindOnly"];
  heightIndexRef: ListViewWindowInputs["heightIndexRef"];
  leadingOffsetPx: () => number;
  pendingScrollCorrectionRef: ListViewPinAndRestoreInputs["pendingScrollCorrectionRef"];
  pinRequestedRef: ListViewPinAndRestoreInputs["pinRequestedRef"];
  rectSpaceRebasePx: ListViewRangeRevealOutputs["rectSpaceRebasePx"];
  ref: React.ForwardedRef<TugListViewHandle>;
  scrollContainerRef: ListViewWindowInputs["scrollContainerRef"];
  settleRangeReveal: ListViewRangeRevealOutputs["settleRangeReveal"];
  smartScrollRef: ListViewWindowInputs["smartScrollRef"];
  startRangeReveal: ListViewRangeRevealOutputs["startRangeReveal"];
}

export interface ListViewHandleOutputs {
  attachedCursorIndexReadRef: React.RefObject<() => number>;
  attachedCursorMoveRef: React.RefObject<(direction: "up" | "down") => boolean>;
  attachedCursorReleaseRef: React.RefObject<() => void>;
  descendIntoRowRef: React.RefObject<(index: number) => void>;
  moveCursorToRef: React.RefObject<
    (index: number, reveal: boolean, select: boolean) => void
  >;
}

export function useListViewHandle(inputs: ListViewHandleInputs): ListViewHandleOutputs {
  const {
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
  } = inputs;

  // Step the scroller one entry up / down — the shared core behind
  // both the PageUp/PageDown key handler below and the imperative
  // `pageByEntry` method on the handle (which lets a consumer drive
  // turn-by-turn navigation from a key bound anywhere, not only when
  // focus sits inside this scroll container). Geometry comes from real
  // DOM rects where a cell is mounted, and from the measured-height
  // ledger re-based into rect space where it is not (the
  // `evictOffscreen` case) — so `row-gap` and the breathing-room
  // pseudo-elements can't drift the target. Returns `true` when
  // it performed a scroll, `false` when there was nothing to do (so a
  // key handler can fall through to the browser default). The scroll
  // write routes through `SmartScroll` to keep the [D07] follow-bottom
  // intent coherent: an up-step disengages, a down-step past the last
  // entry re-engages at the live bottom.
  const pageByEntryStep = React.useCallback(
    (direction: "up" | "down"): boolean => {
      const ss = smartScrollRef.current;
      const scrollEl = scrollContainerRef.current;
      if (ss === null || scrollEl === null) return false;
      const itemCount = dataSource.numberOfItems();
      if (itemCount === 0) return false;
      const viewTop = layoutRectOf(scrollEl).top;
      // Under `evictOffscreen` most rows are unmounted, so their tops
      // come from the ledger (exact — eviction only engages when every
      // out-of-window row is measured), re-based into rect space via a
      // mounted cell so both sources describe the same axis. Mounted
      // cells keep their real rects. The rebase constant is the same
      // in viewport and document space (the `scrollTop` terms
      // cancel), so `rectSpaceRebasePx` serves both the selection
      // math here and the document-space jump below.
      const ledgerTopFor = (i: number): number =>
        heightIndexRef.current.offsetForIndex(
          i,
          estimatedHeightForKindOnly,
        ) +
        leadingOffsetPx() -
        scrollEl.scrollTop;
      const rebase = rectSpaceRebasePx();
      const cellEls: Array<HTMLElement | undefined> = [];
      const cellTops: number[] = [];
      for (let i = 0; i < itemCount; i += 1) {
        const el = cellElementMapRef.current.get(i);
        cellEls.push(el);
        if (el !== undefined) {
          cellTops.push(layoutRectOf(el).top - viewTop);
        } else if (rebase !== null) {
          cellTops.push(ledgerTopFor(i) + rebase);
        } else {
          return false;
        }
      }
      const result = computePageNavigation({ direction, cellTops });
      if (result.kind === "none") return false;
      if (result.kind === "bottom") {
        ss.scrollToBottom(false);
        return true;
      }
      if (direction === "up") ss.disengage("page-up-key");
      const targetEl = cellEls[result.index];
      if (targetEl !== undefined) {
        ss.scrollToElement(targetEl, {
          animated: false,
          block: "start",
        });
        return true;
      }
      // Unmounted target: the [D03] two-pass protocol, same as
      // `scrollToIndex` — estimated jump now, post-commit correction
      // once the row mounts and measures. The jump carries the same
      // rebase the selection math used — without it the entry lands
      // `rebase` px shy of flush and the ledger-fallback correction
      // recomputes the identical shortfall. An unmounted target
      // implies a mounted sibling supplied a non-null rebase above.
      const estimatedTop =
        heightIndexRef.current.offsetForIndex(
          result.index,
          estimatedHeightForKindOnly,
        ) +
        leadingOffsetPx() +
        (rebase ?? 0);
      ss.scrollTo({ top: estimatedTop, animated: false });
      pendingScrollCorrectionRef.current = {
        index: result.index,
        estimatedTop,
        block: "start",
        armedTop: scrollEl.scrollTop,
      };
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
    [
      dataSource,
      estimatedHeightForKindOnly,
      leadingOffsetPx,
      rectSpaceRebasePx,
    ],
  );

  // Imperative handle. `scrollToIndex` routes every scroll write
  // through `SmartScroll` per [D07] and implements the [D03]
  // two-pass precision protocol:
  //
  //   - Rendered target → `SmartScroll.scrollToElement(el, options)`.
  //     The DOM rect is exact, no follow-up needed; `block` and
  //     `animated` flow through to the scrollport write.
  //   - Unrendered target → pass 1: compute the estimated offset
  //     from the height index (measured heights win, estimates
  //     fill gaps) and call `SmartScroll.scrollTo({ top })`. The
  //     re-windowing the scroll triggers mounts the target row;
  //     `ResizeObserver` measures it; pass 2 (the post-commit
  //     correction effect above) reconciles the offset.
  //
  // Out-of-range indices clamp to first/last per [D03]; `NaN` and
  // empty data sources are no-ops with no scroll write.
  // `descendIntoRow` routes through this ref because the cursor / descend
  // callbacks it needs (`moveCursorTo`, `descendCursorRow`) are declared
  // below this handle; the ref lets the handle read the live closure at call
  // time without pulling later-declared consts into its dependency array.
  const descendIntoRowRef = React.useRef<(index: number) => void>(() => {});
  const moveCursorToRef = React.useRef<
    (index: number, reveal: boolean, select: boolean) => void
  >(() => {});
  // The attached-list cursor's three verbs, late-bound like their neighbors:
  // the handle is built above the callbacks that implement them.
  const attachedCursorMoveRef = React.useRef<
    (direction: "up" | "down") => boolean
  >(() => false);
  const attachedCursorIndexReadRef = React.useRef<() => number>(() => -1);
  const attachedCursorReleaseRef = React.useRef<() => void>(() => {});
  React.useImperativeHandle(
    ref,
    () => ({
      scrollToIndex(
        index: number,
        options?: { block?: ScrollLogicalPosition; animated?: boolean },
      ): void {
        if (Number.isNaN(index)) return;
        const total = dataSource.numberOfItems();
        if (total === 0) return;
        const ss = smartScrollRef.current;
        if (ss === null) return;
        const clamped = Math.max(0, Math.min(total - 1, Math.floor(index)));

        const renderedEl = cellElementMapRef.current.get(clamped);
        if (renderedEl !== undefined) {
          // Pass-1-only path: the rect is already exact.
          // Default `block: "start"` aligns the row to the top of
          // the viewport — matches `UITableView.scrollToRow(at:at
          // ScrollPosition: .top)` and is the more useful default
          // for "scroll this specific row into focus" use cases
          // than `"nearest"` (which leaves an already-partially-
          // visible row where it is). Consumers that want minimum
          // disturbance pass `block: "nearest"` explicitly.
          ss.scrollToElement(renderedEl, {
            animated: options?.animated ?? false,
            block: options?.block ?? "start",
          });
          // A pending correction from a prior call is invalidated
          // by an exact-rect scroll — clear it so the post-commit
          // effect doesn't issue a stale corrective write.
          pendingScrollCorrectionRef.current = null;
          return;
        }

        // Pass 1 — estimated jump, carrying the rect-space rebase
        // so ledger arithmetic lands at the row's true document
        // offset. Pass 2 fires from the post-commit correction
        // effect above once the target row mounts and is measured.
        // Under `evictOffscreen` this branch is the normal path
        // (the target really is unmounted) and the offset is
        // exact, since every out-of-window row is measured.
        //
        // `revealRange` performs the identical jump through the same
        // function, which is the point of its being one.
        armEstimatedJump(
          clamped,
          options?.block ?? "start",
          options?.animated ?? false,
        );
      },
      revealRange(index: number, request: TugListRevealRequest): void {
        startRangeReveal(index, request);
      },
      pokeReveal(): void {
        advanceRangeReveal();
      },
      cancelReveal(reason: string): void {
        settleRangeReveal("cancelled", reason);
      },
      getElementForIndex(index: number): HTMLElement | null {
        return cellElementMapRef.current.get(index) ?? null;
      },
      scrollToBottom(options?: { animated?: boolean }): void {
        smartScrollRef.current?.scrollToBottom(options?.animated ?? false);
        // Belt-and-suspenders: the synchronous clamp above lands at
        // the pre-commit `scrollHeight - clientHeight`. If the
        // caller dispatched a state change in the same event that
        // grows the list (e.g. user-submit adds an in-flight row
        // before calling this), the new row is in the data source
        // but not yet in the DOM at the moment of the clamp.
        // Arming `pinRequestedRef` guarantees the post-commit pin
        // effect re-asserts the bottom against the post-commit
        // `scrollHeight`, so the new content lands fully in the
        // viewport on the same paint as it appears. `pinToBottom`
        // is idempotent — a no-op when scrollTop is already at the
        // bottom — so the steady-state cost is zero.
        pinRequestedRef.current = true;
      },
      scrollToTop(): void {
        const ss = smartScrollRef.current;
        if (ss === null) return;
        // Leaving the live edge — break follow-bottom so content
        // growth can't slam the view back down, then land at the top.
        ss.disengage("scroll-home-key");
        ss.scrollToTop(false);
      },
      disengageFollowBottom(source: string): void {
        smartScrollRef.current?.disengage(source);
      },
      pageByEntry(direction: "up" | "down"): void {
        pageByEntryStep(direction);
      },
      descendIntoRow(index: number): void {
        descendIntoRowRef.current(index);
      },
      moveCursorTo(index: number, options?: { reveal?: boolean; select?: boolean }): void {
        moveCursorToRef.current(index, options?.reveal ?? true, options?.select ?? false);
      },
      attachedCursorMove(direction: "up" | "down"): boolean {
        return attachedCursorMoveRef.current(direction);
      },
      attachedCursorIndex(): number {
        return attachedCursorIndexReadRef.current();
      },
      attachedCursorRelease(): void {
        attachedCursorReleaseRef.current();
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
    [
      advanceRangeReveal,
      armEstimatedJump,
      dataSource,
      pageByEntryStep,
      settleRangeReveal,
      startRangeReveal,
    ],
  );

  return {
    attachedCursorIndexReadRef,
    attachedCursorMoveRef,
    attachedCursorReleaseRef,
    descendIntoRowRef,
    moveCursorToRef,
  };
}
