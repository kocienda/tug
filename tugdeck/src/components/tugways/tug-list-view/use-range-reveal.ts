/**
 * The list view's range reveal: the machine that brings a row, or a band
 * of rows, into view and keeps it there until the geometry settles.
 *
 * A region of `TugListView`'s render function, moved here whole and called
 * where it stood. It holds the rect-space rebase, the estimated jump that
 * a `scrollToIndex` makes before the row is measured, and the reveal's
 * settle, cancel, geometry, deadline, advance and start. Its late-bind
 * assignments hand `advanceRangeReveal`, the cancel check and
 * `startRangeReveal` to the cell observer and the `SmartScroll` callback
 * installed above it, and its two effects advance the reveal after each
 * commit and settle it as cancelled on unmount. Hook and effect order is
 * the entry's, because the call sits where the region was.
 *
 * Laws:
 * - [L03] the advance runs in `useLayoutEffect`, after the correction pass.
 * - [L07] the late-bound entry points are refreshed every render.
 */

import React from "react";
import { layoutRectFrom, layoutRectOf } from "@/lib/page-zoom-store";

import {
  RANGE_REVEAL_BAND_PAD_PX,
  RANGE_REVEAL_DEADLINE_MS,
  RANGE_REVEAL_MAX_WRITES,
  SCROLL_CORRECTION_SUPERSEDE_DRIFT_PX,
  type RangeRevealState,
} from "./constants";
import { judgeRevealDrift } from "./list-view-reveal-drift";
import type { TugListRevealOutcome, TugListRevealRequest } from "./types";
import type { ListViewMeasurementInputs } from "./use-measurement";
import type { ListViewPinAndRestoreInputs } from "./use-pin-and-restore";
import type { ListViewScrollEngineInputs } from "./use-scroll-engine";
import type { ListViewWindowInputs, ListViewWindowOutputs } from "./use-window";

interface ListViewRangeRevealInputs {
  advanceRangeRevealRef: ListViewMeasurementInputs["advanceRangeRevealRef"];
  cellElementMapRef: ListViewMeasurementInputs["cellElementMapRef"];
  dataSource: ListViewWindowInputs["dataSource"];
  estimatedHeightForKindOnly: ListViewWindowOutputs["estimatedHeightForKindOnly"];
  heightIndexRef: ListViewWindowInputs["heightIndexRef"];
  leadingOffsetPx: () => number;
  pendingScrollCorrectionRef: ListViewPinAndRestoreInputs["pendingScrollCorrectionRef"];
  rangeRevealCancelCheckRef: ListViewScrollEngineInputs["rangeRevealCancelCheckRef"];
  rangeRevealGenRef: React.RefObject<number>;
  rangeRevealRef: React.RefObject<RangeRevealState | null>;
  scrollContainerRef: ListViewWindowInputs["scrollContainerRef"];
  smartScrollRef: ListViewWindowInputs["smartScrollRef"];
  startRangeRevealRef: ListViewScrollEngineInputs["startRangeRevealRef"];
}

export interface ListViewRangeRevealOutputs {
  advanceRangeReveal: () => void;
  armEstimatedJump: (
    clamped: number,
    block: ScrollLogicalPosition,
    animated: boolean,
  ) => number;
  rectSpaceRebasePx: () => number | null;
  settleRangeReveal: (outcome: TugListRevealOutcome, reason: string | null) => void;
  startRangeReveal: (index: number, request: TugListRevealRequest) => void;
}

export function useListViewRangeReveal(
  inputs: ListViewRangeRevealInputs,
): ListViewRangeRevealOutputs {
  const {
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
  } = inputs;

  // Rect-space rebase: the constant by which `offsetForIndex +
  // leadingOffsetPx()` falls short of a row's true document offset.
  // Ledger entries are outer cell extents and `leadingOffsetPx()`
  // covers the leading strip, but the scroll container's
  // breathing-room pseudo-elements and window chrome belong to no
  // cell and no tracked element — so ledger arithmetic is short by
  // their combined height. Any mounted cell captures the whole
  // constant without naming its parts: its real rect vs its ledger
  // offset. Returns `null` when no cell is mounted (under
  // `evictOffscreen` one always is). Anchor save/restore never
  // needs this (the constant folds into the saved offset because
  // save and restore use the same formula); *flush placement* —
  // estimated pass-1 jumps — does. Reads live DOM, so callers are
  // explicit gesture paths, not per-commit hot paths.
  const rectSpaceRebasePx = React.useCallback((): number | null => {
    const scrollEl = scrollContainerRef.current;
    if (scrollEl === null) return null;
    // Layout px throughout: the ledger offsets and `scrollTop` are, so
    // the rects are divided by the zoom before they meet them.
    const viewTop = layoutRectOf(scrollEl).top;
    for (const [j, el] of cellElementMapRef.current) {
      return (
        layoutRectOf(el).top -
        viewTop +
        scrollEl.scrollTop -
        (heightIndexRef.current.offsetForIndex(
          j,
          estimatedHeightForKindOnly,
        ) +
          leadingOffsetPx())
      );
    }
    return null;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, [estimatedHeightForKindOnly, leadingOffsetPx]);

  // -----------------------------------------------------------------
  // revealRange
  // -----------------------------------------------------------------

  /**
   * Pass 1 of the two-pass protocol, on its own: the estimated jump an
   * unmounted target needs, plus the `pendingScrollCorrectionRef` arm
   * that makes the post-commit effect finish the job. Factored out of
   * `scrollToIndex` so `revealRange` performs the identical jump
   * rather than a second, subtly different one. Returns the estimated
   * offset it wrote.
   */
  const armEstimatedJump = React.useCallback(
    (
      clamped: number,
      block: ScrollLogicalPosition,
      animated: boolean,
    ): number => {
      const ss = smartScrollRef.current;
      const estimatedTop =
        heightIndexRef.current.offsetForIndex(
          clamped,
          estimatedHeightForKindOnly,
        ) +
        leadingOffsetPx() +
        (rectSpaceRebasePx() ?? 0);
      ss?.scrollTo({ top: estimatedTop, animated });
      // `armedTop` is the post-write read-back, so browser clamping is
      // folded in and only another actor's movement can register as
      // drift. An animated jump reads back its starting position
      // instead — its own tween then registers as drift and voids the
      // correction, which is the safe outcome for a path whose target
      // was estimated anyway.
      pendingScrollCorrectionRef.current = {
        index: clamped,
        estimatedTop,
        block,
        armedTop: scrollContainerRef.current?.scrollTop ?? estimatedTop,
      };
      return estimatedTop;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
    [estimatedHeightForKindOnly, leadingOffsetPx, rectSpaceRebasePx],
  );

  /** End the live reveal, once, telling its caller what happened. */
  const settleRangeReveal = React.useCallback(
    (outcome: TugListRevealOutcome, reason: string | null): void => {
      const live = rangeRevealRef.current;
      if (live === null) return;
      rangeRevealRef.current = null;
      if (live.deadline !== null) clearTimeout(live.deadline);
      live.request.onSettle(outcome, {
        reason,
        ms: Math.round(performance.now() - live.startedAt),
        writes: live.writes,
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
    [],
  );

  /**
   * Has the user taken the scroller? Two signals, because one of them
   * misses the mover the scroll-intent doctrine cares most about:
   * `isUserScrolling` never goes true for the event-silent native
   * scrollbar, so the drift read-back against `armedTop` is what
   * catches it.
   *
   * The reveal's own writes cannot false-positive here — `armedTop` is
   * the synchronous post-write read-back, and a `scroll` event does not
   * dispatch until the task ends, so by the time this runs from
   * `onScroll` the scroller already equals `armedTop`.
   *
   * Nor can another DECLARED writer's: the embedded editor's own
   * scroll-into-view (`FileBlock`) and the list's own compensation
   * writes move the scroller outside this reveal, and the baseline is
   * re-based onto the position each such write left before drift is
   * read. Without that, an editor-body match settled
   * `cancelled:user-scroll` with nobody scrolling.
   */
  const checkRangeRevealCancel = React.useCallback((): boolean => {
    const live = rangeRevealRef.current;
    if (live === null) return false;
    const el = scrollContainerRef.current;
    const ss = smartScrollRef.current;
    const verdict = judgeRevealDrift({
      // No scroller, no position to drift from.
      armedTop: el === null ? null : live.armedTop,
      armedWriteSeq: live.armedWriteSeq,
      scrollTop: el?.scrollTop ?? 0,
      writeSeq: ss?.programmaticWriteSeq ?? live.armedWriteSeq,
      lastWriteTop: ss?.lastWriteTop ?? null,
      userScrolling: ss?.isUserScrolling === true,
      thresholdPx: SCROLL_CORRECTION_SUPERSEDE_DRIFT_PX,
    });
    if (el !== null) {
      live.armedTop = verdict.armedTop;
      live.armedWriteSeq = verdict.armedWriteSeq;
    }
    if (verdict.cancel) {
      settleRangeReveal("cancelled", "user-scroll");
      return true;
    }
    return false;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, [settleRangeReveal]);

  /**
   * The reveal's live geometry: the rect the caller measures, the band
   * it is placed into, and the two verdicts read off them. `null` when the
   * caller cannot measure a rect yet — a WAIT, not a failure, since a
   * fold opening or an editor revealing produces a resize or a poke.
   *
   * One reader for the advance and the deadline both, so the two can
   * never come to different conclusions about the same frame.
   *
   * **Placing and accepting are different questions, and the pad is the
   * difference.** A placement aims the rect `RANGE_REVEAL_BAND_PAD_PX`
   * clear of both edges, because landing flush against the pinned
   * header reads as half-hidden. Acceptance asks only whether the
   * reader can see it — anywhere below the pinned chrome and above the
   * scrollport's bottom. Holding placement to the acceptance test is
   * what made a virtualized list unrevealable: every write settles the
   * rows above the target into their measured heights, which shifts the
   * target by a few pixels, and a reveal that must land inside the pad
   * spends its whole write budget chasing that residual and then calls
   * a plainly visible match "not in view".
   */
  const rangeRevealGeometry = React.useCallback(
    (
      live: RangeRevealState,
    ): {
      rect: DOMRect;
      bandTop: number;
      bandBottom: number;
      inBand: boolean;
      edgeVisible: boolean;
    } | null => {
      const el = scrollContainerRef.current;
      if (el === null) return null;
      // The caller's rect is viewport px; the band is built from
      // `clientHeight` and a CSS inset, which are layout px. Everything
      // here, and the placement that reads `rect` back, is layout.
      const viewportRect = live.request.getRect();
      if (viewportRect === null) return null;
      const rect = layoutRectFrom(viewportRect);
      const box = layoutRectOf(el);
      const portTop = box.top + el.clientTop;
      const portBottom = portTop + el.clientHeight;
      const insetTop = live.request.getBandInsetTop?.() ?? 0;
      const visibleTop = portTop + insetTop;
      const visibleBottom = portBottom;
      const bandTop = visibleTop + RANGE_REVEAL_BAND_PAD_PX;
      const bandBottom = visibleBottom - RANGE_REVEAL_BAND_PAD_PX;
      // A rect TALLER than the visible area can never have both edges
      // inside it, so for that one the top edge is the whole question.
      const inBand =
        rect.top >= visibleTop - 0.5 &&
        (rect.bottom <= visibleBottom + 0.5 ||
          rect.height >= visibleBottom - visibleTop);
      // Content ran out: the scroller is clamped at an end and the
      // match is visible anyway. Nothing more can be asked of it.
      const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
      const atEdge = el.scrollTop <= 0.5 || el.scrollTop >= maxTop - 0.5;
      const visible = rect.bottom > portTop && rect.top < portBottom;
      return { rect, bandTop, bandBottom, inBand, edgeVisible: atEdge && visible };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
    [],
  );

  /**
   * The deadline's verdict. Running out of time is not automatically a
   * failure: the write budget stops the reveal PLACING, and the
   * geometry can still settle under it afterwards — a virtualized list
   * re-measuring the rows above the target is the ordinary case. So
   * the deadline re-reads rather than assuming, and the chip says "not
   * in view" only over a match that is genuinely not.
   */
  const finishRangeRevealAtDeadline = React.useCallback((): void => {
    const live = rangeRevealRef.current;
    if (live === null) return;
    const geom = rangeRevealGeometry(live);
    if (geom !== null && (geom.inBand || geom.edgeVisible)) {
      settleRangeReveal("landed", "settled-late");
      return;
    }
    settleRangeReveal("failed", live.writes > 0 ? "out-of-band" : "deadline");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, [rangeRevealGeometry, settleRangeReveal]);

  /**
   * Steps 3 and 4 of the reveal: place the rect, then verify it. Runs
   * from every advance trigger — the post-commit effect, the cell
   * `ResizeObserver` flush, `pokeReveal` — and does nothing at all
   * when no reveal is live, which is the steady state.
   *
   * The loop is bounded by `writes`: a placement that leaves the rect
   * out of band means the geometry moved under it — so the advance
   * places AT MOST ONCE and then waits for the next trigger rather
   * than re-placing against the same frame. A scroll write in a
   * virtualized list provokes a windowing commit, which is the
   * trigger; re-placing synchronously instead would spend the whole
   * write budget inside one millisecond, against geometry that had
   * not yet moved, and report `failed` over a reveal that was one
   * commit from landing.
   */
  const advanceRangeReveal = React.useCallback((): void => {
    const live = rangeRevealRef.current;
    if (live === null) return;
    if (checkRangeRevealCancel()) return;
    const el = scrollContainerRef.current;
    const ss = smartScrollRef.current;
    if (el === null || ss === null) return;
    // Step 2 → 3: nothing to place until the row is actually mounted.
    if (!cellElementMapRef.current.has(live.index)) return;
    live.request.onRowMounted?.();

    // At most one placing write per advance — see the docblock. The
    // loop runs twice at most: verify, place, verify.
    let placed = false;
    for (;;) {
      // ---- Step 4: verify ----
      const geom = rangeRevealGeometry(live);
      // A rect the caller cannot measure yet is a WAIT, not a failure:
      // a fold opening or an editor revealing will produce a resize or
      // a poke, and this runs again then.
      if (geom === null) return;
      const { rect, bandTop, bandBottom, inBand } = geom;
      const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
      if (inBand || geom.edgeVisible) {
        // A freshly-mounted row was placed against an ESTIMATED
        // height, so "in band" is a claim about geometry nobody has
        // measured. Wait for the one delivery that makes it a fact.
        if (!live.measuredSinceMount) return;
        settleRangeReveal("landed", inBand ? null : "clamped");
        return;
      }
      if (live.writes >= RANGE_REVEAL_MAX_WRITES) {
        // Out of placing writes, but not out of time: the geometry may
        // still settle under the last one, and the deadline re-reads
        // before it calls anything failed.
        return;
      }
      // The placement this advance already made did not land it. The
      // geometry is still moving; wait for the commit or the
      // measurement that says it stopped.
      if (placed) return;

      // ---- Step 3: place ----
      // Bottom edge first, then top, so a rect taller than the band
      // keeps its TOP visible rather than its bottom.
      let delta = rect.bottom > bandBottom ? rect.bottom - bandBottom : 0;
      if (rect.top - delta < bandTop) delta = rect.top - bandTop;
      // `inBand` was false, so one of the two edges is outside the
      // band and `delta` cannot be zero — but a band narrower than the
      // rect under a pinned header can produce one, and a zero-delta
      // write would spin. Wait for the geometry to change instead.
      if (delta === 0) return;
      // An exact placement outranks the estimate that got us here.
      pendingScrollCorrectionRef.current = null;
      ss.scrollTo({
        top: Math.max(0, Math.min(maxTop, el.scrollTop + delta)),
        animated: false,
      });
      live.writes += 1;
      live.armedTop = el.scrollTop;
      live.armedWriteSeq = ss.programmaticWriteSeq;
      placed = true;
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, [checkRangeRevealCancel, rangeRevealGeometry, settleRangeReveal]);

  /** Step 1: start a reveal, ending any live one `superseded`. */
  const startRangeReveal = React.useCallback(
    (index: number, request: TugListRevealRequest): void => {
      settleRangeReveal("superseded", "new-reveal");
      const total = dataSource.numberOfItems();
      const ss = smartScrollRef.current;
      if (Number.isNaN(index) || total === 0 || ss === null) {
        request.onSettle("failed", {
          reason: "empty",
          ms: 0,
          writes: 0,
        });
        return;
      }
      const clamped = Math.max(0, Math.min(total - 1, Math.floor(index)));
      const gen = rangeRevealGenRef.current + 1;
      rangeRevealGenRef.current = gen;
      ss.disengage(request.source ?? "reveal-range");
      const mounted = cellElementMapRef.current.has(clamped);
      const live: RangeRevealState = {
        gen,
        index: clamped,
        request,
        startedAt: performance.now(),
        writes: 0,
        armedTop: null,
        armedWriteSeq: ss.programmaticWriteSeq,
        // A row that is already mounted AND already in the height
        // ledger has been measured; only a row arriving now is placed
        // against an estimate.
        measuredSinceMount:
          mounted && heightIndexRef.current.has(clamped),
        deadline: null,
      };
      live.deadline = setTimeout(() => {
        if (rangeRevealRef.current?.gen !== gen) return;
        finishRangeRevealAtDeadline();
      }, RANGE_REVEAL_DEADLINE_MS);
      rangeRevealRef.current = live;
      if (mounted) {
        advanceRangeReveal();
        return;
      }
      // Step 2: the same estimated jump `scrollToIndex` performs, with
      // `block: "nearest"` — the reveal does its own exact placement
      // once the row mounts, so the estimate only has to get the row
      // into the window.
      const estimatedTop = armEstimatedJump(clamped, "nearest", false);
      live.armedTop = scrollContainerRef.current?.scrollTop ?? estimatedTop;
      live.armedWriteSeq = ss.programmaticWriteSeq;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
    [
      advanceRangeReveal,
      armEstimatedJump,
      dataSource,
      finishRangeRevealAtDeadline,
      settleRangeReveal,
    ],
  );

  // Late-bind the two entry points the machines installed ABOVE this
  // point call: the cell `ResizeObserver` flush and the `SmartScroll`
  // `onScroll` callback are both mounted once, with `[]` deps.
  advanceRangeRevealRef.current = advanceRangeReveal;
  rangeRevealCancelCheckRef.current = checkRangeRevealCancel;
  startRangeRevealRef.current = startRangeReveal;

  // Advance trigger: the post-commit layout effect. Placed AFTER the
  // two-pass correction effect above, deliberately — pass 2 runs
  // first, so the reveal reads corrected geometry rather than the
  // estimate it is about to replace.
  React.useLayoutEffect(() => {
    advanceRangeReveal();
  });

  // A reveal is a promise to a caller that is still waiting. Unmount,
  // and a data-source swap (a different list in the same component),
  // both break it — say so rather than leaving `onSettle` uncalled.
  React.useEffect(
    () => () => {
      settleRangeReveal("cancelled", "unmount");
    },
    [dataSource, settleRangeReveal],
  );

  return {
    advanceRangeReveal,
    armEstimatedJump,
    rectSpaceRebasePx,
    settleRangeReveal,
    startRangeReveal,
  };
}
