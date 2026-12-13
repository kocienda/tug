/**
 * The list view's pin and restore: holding a following reader at the
 * bottom, remembering where every reader was, and putting them back.
 *
 * A region of `TugListView`'s render function, moved here whole and called
 * where it stood. In effect order: the auto-follow-bottom pin, the
 * anchor-state writer that records the topmost visible row for the
 * cross-mount bag, the restore-target heartbeat, and the second pass of a
 * `scrollToIndex` that corrects an estimated jump once the row is
 * measured. Effect order is the entry's, because the call sits where the
 * region was; the commit bracket's call stays ahead of this one.
 *
 * Laws:
 * - [L03] each effect runs in `useLayoutEffect`, before paint.
 * - [L06] scroll positions and anchor state are written to the DOM, never to state.
 * - [L23] the anchor state is what a reload restores the reader to.
 */

import React from "react";
import { captureElementAnchor } from "@/lib/resize-episode";

import {
  SCROLL_CORRECTION_SUPERSEDE_DRIFT_PX,
  SCROLL_CORRECTION_THRESHOLD_PX,
} from "./constants";
import { queueDomWrite } from "./dom-write-queue";
import type { ListViewMeasurementInputs } from "./use-measurement";
import type { ListViewWindowInputs, ListViewWindowOutputs } from "./use-window";

export interface ListViewPinAndRestoreInputs {
  cellElementMapRef: ListViewMeasurementInputs["cellElementMapRef"];
  dataSource: ListViewWindowInputs["dataSource"];
  deriveLiveAnchor: ListViewWindowOutputs["deriveLiveAnchor"];
  estimatedHeightForKindOnly: ListViewWindowOutputs["estimatedHeightForKindOnly"];
  heightIndexRef: ListViewWindowInputs["heightIndexRef"];
  isScrollBatteryFrozen: () => boolean;
  itemCount: number;
  lastVisibleScrollRef: ListViewMeasurementInputs["lastVisibleScrollRef"];
  leadingOffsetPx: () => number;
  pendingScrollCorrectionRef: React.RefObject<{
    index: number;
    estimatedTop: number;
    block: ScrollLogicalPosition;
    armedTop: number;
  } | null>;
  pinFrozenPrevRef: React.RefObject<boolean>;
  pinRequestedRef: React.RefObject<boolean>;
  rangeRevealRef: ListViewMeasurementInputs["rangeRevealRef"];
  scrollContainerRef: ListViewWindowInputs["scrollContainerRef"];
  smartScrollRef: ListViewWindowInputs["smartScrollRef"];
}

export function useListViewPinAndRestore(inputs: ListViewPinAndRestoreInputs): void {
  const {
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
  } = inputs;

  // Auto-follow-bottom pin per [D07]. Signal-driven: bails out
  // unless `pinRequestedRef` was set by an upstream signal (mount,
  // item-count growth, cell ResizeObserver flush, container
  // ResizeObserver). Commits not driven by such a signal — including
  // the scroll-event-induced commit triggered by `pinToBottom`'s own
  // `scrollTop` write — hit the no-request bail at the top, breaking
  // the previous post-commit-on-every-render feedback loop.
  //
  // [L22] alignment: `pinToBottom` is a DOM-appearance update whose
  // legitimate triggers are layout / growth signals, not React's
  // commit cycle. Coupling it to every commit (the previous no-deps
  // `useLayoutEffect`) is the spirit-violation that produced the
  // relaunch bounce — pin's own scroll event re-fed the commit
  // cycle, sustaining a tight pin → scroll → re-render → pin loop.
  //
  // The follow-bottom gate itself lives in `SmartScroll.maybePin
  // ToBottom` ([L07] reads `isFollowingBottom` live); this effect
  // owns only the `pinRequestedRef` lifecycle.
  //
  // **Must stay declared after the displacement bracket above.**
  // `maybePinToBottom` re-engages follow-bottom when the scroller is
  // idle inside the at-bottom band, and a clamp makes `isAtBottom`
  // read true even for a user parked in history — the document is
  // transiently short, so the position is trivially "at the bottom"
  // of it. The bracket restores the floor from a simulated clamp and
  // settles its witness before this effect reads any geometry.
  // Reorder the two and a clamp silently pins a reader to the live
  // edge.
  //
  // Ref-clearing semantics: HOLD the request (don't clear) on
  // `no-ss` (rare; the SmartScroll-install effect runs before this
  // one in registration order — the request survives to a commit
  // where SmartScroll exists) and on `user-scrolling` (the pin must
  // re-fire once the gesture ends). CONSUME the request on every
  // other path: once SmartScroll exists and the user is idle, this
  // commit is the request's terminal outcome — `maybePinToBottom`
  // either pins or correctly drops the request when follow-bottom
  // is disengaged.
  React.useLayoutEffect(() => {
    const frozen = isScrollBatteryFrozen();
    const wasFrozen = pinFrozenPrevRef.current;
    pinFrozenPrevRef.current = frozen;

    // Frozen during a batch load + settle: drop any pin request so
    // `pinToBottom`'s `scrollHeight` read never forces a layout while
    // the batch commits and settles. Placement is the restore path's.
    if (frozen) {
      pinRequestedRef.current = false;
      return;
    }
    // Falling edge (the batch settled): place the bottom once, so a
    // list that was following the bottom lands at the now-settled
    // bottom. A list the user scrolled away from is not following the
    // bottom, so `maybePinToBottom` bails — no yank.
    if (wasFrozen) {
      pinRequestedRef.current = true;
    }

    if (!pinRequestedRef.current) return;
    const ss = smartScrollRef.current;
    if (ss === null) return;
    // Hold the request while the user is scrolling AWAY (mid-gesture and
    // off the bottom) so the pin re-fires once the gesture ends. But a
    // user still sitting AT the live edge during a downward gesture is
    // not scrolling away — follow-bottom stays engaged (only an
    // upward/away gesture disengages it), so growth must keep pinning
    // rather than open a gap beneath them. `maybePinToBottom`'s
    // `shouldAutoPin` gate carries the same `isAtBottom` allowance, so
    // the two stay consistent; this guard only governs whether the
    // request survives to a later commit.
    if (ss.isUserScrolling && !ss.isAtBottom) return;
    pinRequestedRef.current = false;
    if (itemCount <= 0) return;
    ss.maybePinToBottom();
  });

  // Anchor-state writer. Runs every commit; reads the live
  // `scrollTop`, derives the topmost visible cell via
  // `heightIndex.indexForOffset`, and serializes the resulting
  // `{anchor: {index, offset}}` payload onto `data-tug-scroll-state`.
  // CardHost's `captureRegionScrolls` reads the attribute at every
  // capture moment ([A9] save) so the bag's `regionScroll[key].meta`
  // carries a live anchor that survives reload.
  //
  // Anchor invariant: the attribute reflects the position the user
  // is looking at *right now*. Scroll events trigger a React commit
  // via the scroll-tick state setter, which fires this effect, which
  // refreshes the attribute. Cell measurement growth that shifts the
  // heightIndex also triggers a commit (the index-prepare and post-
  // commit effects re-render the rendered range) — the attribute
  // refresh keeps pace.
  //
  // No write when the list is empty: `indexForOffset(0, 0, ...)`
  // returns 0 trivially, and the meta would be `{anchor:{0,0}}`
  // which is semantically "top of an empty list" — harmless, but
  // we skip the attribute write to keep empty-card DOM clean.
  //
  // [L06] DOM-attribute write, never React state. [L07] reads
  // from the live `scrollContainerRef.current` and `heightIndexRef`.
  React.useLayoutEffect(() => {
    // Frozen during a batch load + settle: this reads `scrollTop` /
    // `scrollHeight`, each forcing a full-transcript layout, and would
    // run on every settle commit. The anchor it could write mid-batch
    // is meaningless (content is being placed, not read by the user) —
    // the restore path owns the position. Resumes on the falling edge,
    // where the next commit writes the live anchor.
    if (isScrollBatteryFrozen()) return;
    const el = scrollContainerRef.current;
    if (el === null) return;
    // A hidden scroller (`display: none` — an inactive card tab) has no
    // scrollport: `scrollTop` reads 0 there, which is the absence of a
    // position, not a position. Writing it would overwrite the attribute
    // with a top-of-list anchor that the [A9] debounced save can persist
    // while the card sits in a background tab. Freeze the attribute at
    // its last visible value instead.
    if (el.clientHeight === 0) return;
    const total = dataSource.numberOfItems();
    if (total <= 0) {
      queueDomWrite(() => {
        el.removeAttribute("data-tug-scroll-state");
      });
      return;
    }
    const live = deriveLiveAnchor();
    if (live === null) return;
    // The reveal seam's sample, taken at the one moment it can be taken:
    // the scroller has a box, so `scrollTop` is a position rather than the
    // 0 a hidden scroller reports. Same read, same commit, no extra
    // layout — the anchor this effect already derived is the instrument
    // the non-following restore rides, because cells above the
    // remembered position can re-measure while the box is gone.
    lastVisibleScrollRef.current = {
      top: el.scrollTop,
      following: smartScrollRef.current?.isFollowingBottom ?? false,
      anchorIndex: live.index,
      anchorRowOffset: live.rowOffset,
      // The element under the top edge, read on the layout the reads above
      // already flushed and before any write below: the finer
      // anchor a reflow's drain hold resolves first.
      element: captureElementAnchor(el),
    };
    const anchor: {
      index: number;
      offset: number;
      turnDepthFromEnd?: number;
      depthFromEnd?: number;
    } = { index: live.index, offset: live.offset };
    if (typeof live.turnDepth === "number") {
      anchor.turnDepthFromEnd = live.turnDepth;
    } else {
      anchor.depthFromEnd = live.rowDepth;
    }
    const meta: {
      anchor: typeof anchor;
      scrollHeight?: number;
      atBottom?: boolean;
    } = { anchor };
    // Validation field — total content height at save time. Not
    // consumed at restore today; documented in the schema so
    // future cross-version layout checks have a hook.
    meta.scrollHeight = el.scrollHeight;
    // `atBottom` — true when the list is following the bottom. The
    // restore path keys off this to re-engage follow-bottom and pin
    // (exact, jump-to-bottom affordance hidden) instead of resolving
    // the near-bottom anchor. Omitted when false to keep the bag
    // clean; a non-follow-bottom list never sets it.
    const ss = smartScrollRef.current;
    if (ss !== null && ss.isFollowingBottom) meta.atBottom = true;
    // Serialized here, written at the flush. This was the commit's
    // costliest write: the very next effect calls `applyRestoreTarget`,
    // which reads `scrollTop`, so the attribute landed squarely between
    // this effect's reads and that one's — the chain the geometry probe
    // attributed to `applyRestoreTarget` on every session fold.
    const serialized = JSON.stringify(meta);
    queueDomWrite(() => {
      el.setAttribute("data-tug-scroll-state", serialized);
    });
  });

  // Restore-target heartbeat. `SmartScroll` owns the cold-boot
  // scroll-restore policy (the resolver, the supersede rules);
  // this effect only forwards the per-commit layout signal it
  // needs. `applyRestoreTarget` re-resolves the installed target
  // and writes `scrollTop` when it has drifted — so as virtualized
  // cells settle their heights across commits (markdown loads,
  // file-viewer substrates measure, terminal lines re-render) the
  // restore tracks the anchor cell's true position. It is a cheap
  // null-check no-op once no target is installed (the steady state
  // after the first user gesture / follow-bottom engage).
  //
  // [L03] `useLayoutEffect` — the write lands before paint, so the
  // first paint after a heightIndex update reflects the restored
  // `scrollTop`.
  // [L06] the write is a direct DOM `scrollTop` set inside
  // `SmartScroll`; no React state crossed.
  // [L23] preserves the user-visible saved viewport position
  // across the indefinite content-settle window.
  React.useLayoutEffect(() => {
    smartScrollRef.current?.applyRestoreTarget();
  });

  // Two-pass `scrollToIndex` correction per [D03]. Pass 1 lives in
  // the imperative handle (estimated jump); this effect implements
  // pass 2. Runs after every commit; no-ops when no correction is
  // pending.
  //
  // Supersede first: a correction is a deferred scroll write, and
  // no deferred write survives the user moving the scroller. The
  // drift check against `armedTop` (the pass-1 post-write
  // read-back, clamping folded in) catches every mover the list
  // view cannot see — chiefly the event-silent native scrollbar —
  // as well as ordinary gestures; either way the correction is
  // voided rather than snapping them to a stale target.
  //
  // Correction source: when the target row is mounted, its real
  // rect is the truth — `scrollToElement` places it per the armed
  // `block`, repairing what ledger arithmetic cannot (the
  // breathing-room pseudo-elements and window chrome belong to no
  // cell, so `offsetForIndex + leadingOffsetPx()` is systematically
  // short by that constant). When the row is measured but was
  // re-evicted before this effect ran, the ledger recompute (with
  // the rebase folded into `estimatedTop` at arm time) is the
  // fallback. Sub-threshold drifts skip the corrective write so a
  // stable target produces exactly one `scrollTo` (the pass-1
  // jump).
  //
  // The pending state is cleared in the mounted, corrected, and
  // sub-threshold branches — pass 2 is finished regardless of
  // whether a correction was issued. Until measurement arrives,
  // the ref stays set and a later commit completes the protocol.
  React.useLayoutEffect(() => {
    const pending = pendingScrollCorrectionRef.current;
    if (pending === null) return;
    const ss = smartScrollRef.current;
    if (ss === null) return;
    const scrollEl = scrollContainerRef.current;
    if (scrollEl === null) return;
    if (
      Math.abs(scrollEl.scrollTop - pending.armedTop) >
      SCROLL_CORRECTION_SUPERSEDE_DRIFT_PX
    ) {
      pendingScrollCorrectionRef.current = null;
      return;
    }
    // A live `revealRange` armed this jump and reads drift against its
    // own `armedTop`. Pass 2 is the list's write, not the user's, so its
    // read-back is folded into the reveal — otherwise a correction larger
    // than the supersede band reads as a user scroll and cancels the
    // reveal it was made for.
    const rearmRangeReveal = (): void => {
      const live = rangeRevealRef.current;
      if (live !== null && live.index === pending.index) {
        live.armedTop = scrollEl.scrollTop;
        live.armedWriteSeq = ss.programmaticWriteSeq;
      }
    };
    const targetEl = cellElementMapRef.current.get(pending.index);
    if (targetEl !== undefined) {
      ss.scrollToElement(targetEl, {
        block: pending.block,
        animated: false,
      });
      rearmRangeReveal();
      pendingScrollCorrectionRef.current = null;
      return;
    }
    if (!heightIndexRef.current.has(pending.index)) return;

    const correctedTop =
      heightIndexRef.current.offsetForIndex(
        pending.index,
        estimatedHeightForKindOnly,
      ) + leadingOffsetPx();
    if (Math.abs(correctedTop - pending.estimatedTop) > SCROLL_CORRECTION_THRESHOLD_PX) {
      ss.scrollTo({ top: correctedTop, animated: false });
      rearmRangeReveal();
    }
    pendingScrollCorrectionRef.current = null;
  });
}
