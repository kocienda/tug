/**
 * The list view's commit bracket: what each commit did to the scroll
 * position, the spacers and the ledger, witnessed after the fact.
 *
 * A region of `TugListView`'s render function, moved here whole and called
 * where it stood. In effect order: the commit bracket, which detects a
 * `scrollTop` the machine cannot account for and records it as a defect
 * without counter-writing; the eviction bookkeeping that keeps the
 * window's retention memory and its attributes; the height ledger's
 * Fenwick prime; and the growth detector that requests a pin. Effect
 * order is the entry's, because the call sits where the region was; it
 * stays ahead of the follow-bottom pin, which reads what it leaves.
 *
 * Laws:
 * - [L03] each effect runs in `useLayoutEffect`, before paint.
 * - [L06] spacer heights and attributes are written to the DOM, never to state.
 */

import React from "react";
import { deckTrace } from "@/deck-trace";
import { isInteriorHeld } from "@/lib/fold-crossing";
import { RESIZE_SETTLE_TAIL_MS } from "@/lib/resize-episode";
import { tugDevLogStore } from "@/lib/tug-dev-log-store/tug-dev-log-store";

import {
  DISPLACEMENT_EPSILON_PX,
  HELD_FRAME_SELECTOR,
  SIMULATED_CLAMP_SHRINK_PX,
  type CommitGeometry,
  type CommitGeometryRecord,
  type ConservationEvent,
  type ConservationRowDiff,
} from "./constants";
import { queueDomWrite } from "./dom-write-queue";
import { settleExtentFloor } from "./probe";
import type { ListViewMeasurementInputs } from "./use-measurement";
import type { ListViewWindowInputs, ListViewWindowOutputs } from "./use-window";

interface ListViewCommitBracketInputs {
  bottomSpacerRef: React.RefObject<HTMLDivElement | null>;
  commitGeometryRef: React.RefObject<CommitGeometry | null>;
  conservationEventsRef: React.RefObject<ConservationEvent[]>;
  displacementCountRef: React.RefObject<number>;
  estimatedHeightForKindOnly: ListViewWindowOutputs["estimatedHeightForKindOnly"];
  evictActiveRef: React.RefObject<boolean>;
  evictFallbackCountRef: React.RefObject<number>;
  evictingThisCommit: boolean;
  evictModeEnabled: boolean;
  evictPeakRef: React.RefObject<number>;
  extentFloorRef: React.RefObject<HTMLDivElement | null>;
  extentFloorStateRef: React.RefObject<{ height: number; inset: number }>;
  fellBackThisCommit: boolean;
  forceClampRef: React.RefObject<boolean>;
  geometryRingRef: React.RefObject<CommitGeometryRecord[]>;
  heightIndexRef: ListViewWindowInputs["heightIndexRef"];
  held: ListViewWindowOutputs["held"];
  heldPrependAdded: number;
  heldPrependRef: ListViewMeasurementInputs["heldPrependRef"];
  isMountedIndex: ListViewWindowOutputs["isMountedIndex"];
  itemCount: number;
  liveExtentsRef: ListViewMeasurementInputs["liveExtentsRef"];
  medianEstimateRef: ListViewWindowOutputs["medianEstimateRef"];
  middleSpacer: ListViewWindowOutputs["middleSpacer"];
  owedRebaseRef: React.RefObject<boolean>;
  pinRequestedRef: React.RefObject<boolean>;
  preserveReleaseRef: React.RefObject<ReturnType<typeof setTimeout> | null>;
  prevItemCountRef: React.RefObject<number>;
  prevRenderedCountRef: ListViewWindowInputs["prevRenderedCountRef"];
  prevSegmentRef: ListViewWindowInputs["prevSegmentRef"];
  prevSpacersRef: ListViewWindowInputs["prevSpacersRef"];
  prevWindowRangeRef: ListViewWindowInputs["prevWindowRangeRef"];
  releaseAtDrainEndRef: React.RefObject<boolean>;
  renderedItemCount: number;
  rowGapPxRef: ListViewWindowInputs["rowGapPxRef"];
  scrollContainerRef: ListViewWindowInputs["scrollContainerRef"];
  scrollTick: () => void;
  segment: ListViewWindowOutputs["segment"];
  smartScrollRef: ListViewWindowInputs["smartScrollRef"];
  topSpacerRef: React.RefObject<HTMLDivElement | null>;
  windowResult: ListViewWindowOutputs["windowResult"];
}

export function useListViewCommitBracket(inputs: ListViewCommitBracketInputs): void {
  const {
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
  } = inputs;

  // **The commit bracket.** Detects a `scrollTop` the machine cannot
  // account for, attributes it, and records it loudly as a defect.
  // It never counter-writes: the extent floor makes the clamp
  // impossible by construction, so the bracket's job is to witness a
  // hole in the floor, not to paper over one.
  //
  // The premise: a person cannot scroll during synchronous
  // JavaScript. The commit phase is synchronous — the event loop is
  // not turning, no input is being processed — so a position change
  // observed across it was caused by the machine, with certainty
  // rather than confidence. That is the one interval where "the
  // scroller moved and nobody asked it to" is a safe conclusion; a
  // general across-frames version of this rule would fight the native
  // scrollbar, whose drag is silent in pointer and wheel events.
  //
  // The baseline is `SmartScroll.lastScrollEventTop`, NOT this
  // component's previous reading. The previous reading spans the
  // whole inter-commit interval — real wall time, in which a thumb
  // drag is indistinguishable from a clamp. The last-scroll-event
  // position discriminates by event timing instead: a drag delivers
  // scroll events that refresh it before any commit can run, while a
  // clamp moves `scrollTop` synchronously at forced layout and its
  // scroll event cannot dispatch until the layout phase has ended.
  // So at this point the baseline reflects every drag and no clamp.
  //
  // **Ordering is load-bearing, in both directions.**
  //
  // After the front-insert prepend effect, which writes `scrollTop`
  // directly (it calls `noteExternalWrite` so this bracket can see
  // it).
  //
  // Before the auto-follow-bottom pin effect below, and that half is
  // the sharper one. `maybePinToBottom` re-engages follow-bottom for
  // an idle scroller sitting inside the at-bottom band — and during
  // a clamp the document is transiently short, so
  // `scrollTop == scrollHeight - clientHeight` and `isAtBottom`
  // reads TRUE even for a user parked deep in history. A pin call in
  // that window would re-engage them and yank them to the live edge:
  // the same class of user-fighting behavior this whole bracket
  // exists to end, in the opposite direction. Witnessing first —
  // which restores the floor from a simulated clamp and re-syncs the
  // baseline via `noteExternalWrite` — closes that window. Do not
  // move either effect past the other.
  React.useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    const ss = smartScrollRef.current;
    if (el === null || ss === null) return;

    // A hidden scroller (`display: none` — an inactive card tab)
    // reports every geometry read as 0. That is the absence of a
    // position, not a position; classifying against it would
    // manufacture a displacement on every background commit.
    if (el.clientHeight === 0) return;

    // The clamp simulation. After window geometry became atomic a
    // real commit-scoped clamp is impossible by construction, which
    // leaves this detector with no natural trigger to be tested
    // against — so the test surface can arm a genuine one here.
    // Shortening the spacer and then reading `scrollHeight` forces
    // layout while the document is short, and the browser clamps
    // `scrollTop` exactly as the original tear did. The height is
    // restored in the same synchronous block, so the commit ends
    // with correct geometry and a displaced position: the real
    // article, reproduced from inside the commit where `evalJS`
    // cannot reach.
    //
    // This is the ONE sanctioned exception to "spacer height is
    // written in the render pass and nowhere else" (see the spacer
    // elements). It deliberately re-creates the tear the render-pass
    // rule exists to prevent, and restores the exact string React
    // put there before the block ends, so React's own record of the
    // style stays accurate.
    if (forceClampRef.current) {
      forceClampRef.current = false;
      const spacer = topSpacerRef.current;
      if (spacer !== null) {
        const restore = spacer.style.height;
        const shortened = Math.max(
          0,
          spacer.offsetHeight - SIMULATED_CLAMP_SHRINK_PX,
        );
        // The extent floor holds the document up against exactly this
        // kind of transient dip, so the simulation must take it down
        // for the duration or there is no clamp to simulate. Restored
        // to the bracket's own recorded value before the block ends —
        // the bracket is the floor's only writer, so its record IS
        // the correct restoration target.
        const floorEl = extentFloorRef.current;
        if (floorEl !== null) floorEl.style.height = "0px";
        spacer.style.height = `${shortened}px`;
        void el.scrollHeight;
        spacer.style.height = restore;
        if (floorEl !== null) {
          floorEl.style.height = `${extentFloorStateRef.current.height}px`;
        }
        void el.scrollHeight;
      }
    }

    const prev = commitGeometryRef.current;
    // Read together, so position and geometry describe one moment.
    // Layout is flushed once for the three of them. `scrollTop` is
    // reassigned in one place only: when lowering the extent floor
    // clamps the position, the classification below must reason
    // about the post-rebase moment.
    let scrollTop = el.scrollTop;
    const scrollHeight = el.scrollHeight;
    const clientHeight = el.clientHeight;

    // ---- Conservation probe ----
    //
    // Eviction is height-neutral only when the extent the spacer
    // charges for a departing row equals the extent the row actually
    // occupied in the flow. This block measures that equality
    // directly rather than inferring it from `scrollTop` symptoms:
    // each commit records every mounted cell's live outer extent
    // (border-box height + gap), and on the commit where rows depart
    // into a spacer, diffs the ledger's charge for each departed row
    // against that row's last live extent. The per-swap `delta` IS
    // the document height error the swap introduced — the quantity
    // a browser clamp then acts on. Reads happen on the layout the
    // geometry reads above already flushed, so no extra layout pass.
    //
    // Boundary convention: the last row of the list carries a `gap`
    // term in both ledger and live figures though no gap renders
    // after it, so per-row diffs stay convention-consistent; a swap
    // touching the final row can misstate the sum by at most one gap.
    {
      const gap = rowGapPxRef.current ?? 0;
      const prevLive = liveExtentsRef.current;
      const first = windowResult.firstIndex;
      const last = windowResult.lastIndex;
      const ring = geometryRingRef.current;
      ring.push({
        top: scrollTop,
        h: scrollHeight,
        ts: topSpacerRef.current?.offsetHeight ?? -1,
        bs: bottomSpacerRef.current?.offsetHeight ?? -1,
        first,
        last,
        n: itemCount,
      });
      if (ring.length > 400) ring.splice(0, ring.length - 400);
      if (prevLive.size > 0) {
        let departed = 0;
        let sumLedger = 0;
        let sumLive = 0;
        const rows: ConservationRowDiff[] = [];
        for (const [index, entry] of prevLive) {
          if (isMountedIndex(index)) continue;
          const ledgerVal = heightIndexRef.current.get(index);
          if (ledgerVal === undefined) continue;
          departed += 1;
          sumLedger += ledgerVal;
          sumLive += entry.live;
          if (Math.abs(ledgerVal - entry.live) >= 0.5 && rows.length < 12) {
            rows.push({
              index,
              kind: entry.kind,
              ledger: ledgerVal,
              live: entry.live,
            });
          }
        }
        if (departed > 0) {
          const event: ConservationEvent = {
            departed,
            sumLedger,
            sumLive,
            delta: sumLedger - sumLive,
            first,
            last,
            itemCount,
            scrollHeight,
            rows,
          };
          conservationEventsRef.current.push(event);
          if (Math.abs(event.delta) >= 0.5) {
            tugDevLogStore.debug("list-view", "conservation", {
              departed: event.departed,
              delta: event.delta,
              sumLedger: event.sumLedger,
              sumLive: event.sumLive,
              first: event.first,
              last: event.last,
              rows: event.rows,
            });
          }
        }
      }
      const next = new Map<number, { live: number; kind: string }>();
      const cells = el.querySelectorAll<HTMLElement>(
        "[data-tug-list-cell-index]",
      );
      for (const cell of cells) {
        const index = Number.parseInt(
          cell.getAttribute("data-tug-list-cell-index") ?? "",
          10,
        );
        if (Number.isNaN(index)) continue;
        next.set(index, {
          live: cell.offsetHeight + gap,
          kind: cell.getAttribute("data-tug-list-cell-kind") ?? "",
        });
      }
      liveExtentsRef.current = next;
    }

    // ---- The extent floor ----
    //
    // The one mechanism behind every observed displacement: WebKit
    // clamps the scroll offset synchronously at renderer removal,
    // INSIDE React's mutation phase. Deletions land before sibling
    // style updates, so for one unobservable instant the removed
    // cells are gone while the spacers still hold their old heights;
    // the browser clamps against that transient extent and nothing
    // restores the position when the spacers grow microseconds
    // later. No scroll API can witness the moment, so the defense is
    // constructive: the floor element pins the scrollable extent at
    // the last settled value, making the dip impossible regardless
    // of mutation order.
    //
    // The floor is set to `extent − 1` every bracket, up or down.
    // The `− 1` keeps the floor from ever DEFINING `scrollHeight`,
    // so `scrollHeight` stays a truthful content measurement (and
    // the worst residual mid-mutation clamp is one pixel, only for a
    // scroller parked at its absolute maximum). Between brackets the
    // floor holds the previous commit's extent — that standing value
    // is what spans the mutation gap.
    //
    // Lowering is the declared rebase: the extent only shrinks for
    // attributable reasons (a collapsed block, a pane re-wrap, a
    // density change, a cleared session, a data-source swap), each
    // of which lands here as a commit whose settled extent is
    // smaller. The lowering itself may clamp `scrollTop` — that is
    // the browser following the shorter document, machine-authored
    // and legitimate — so it is pinned with `noteExternalWrite` and
    // recorded as an `extent-rebase` trace event, never repaired.
    // Setting-to-extent rather than ratcheting with enumerated
    // shrink paths makes the floor self-healing: a shrink path
    // nobody anticipated lowers the floor one commit later instead
    // of leaving permanent phantom scroll space.
    //
    // The extent is MEASURED, never remembered. `scrollHeight` cannot
    // be the source: the floor contributes to it, so on any commit
    // where the floor stands above the content the scroller reports
    // the floor back and the floor would hold itself up. The bottom
    // spacer's bottom edge is the last in-flow content edge — the
    // floor is out of flow and cannot reach it — and the only extent
    // below it is the block-end pseudo-padding, read from the element
    // it belongs to ({@link trailingPadOf}).
    //
    // This used to carry the pad as a self-calibrating `inset`,
    // refreshed on content-defined commits and added back on
    // floor-defined ones. A calibration is a second copy of a
    // measurable fact, and a copy that is only ever refreshed on SOME
    // commits is a copy that can be wrong on the rest: an inset larger
    // than the true pad turns this branch into a RAISE, the floor
    // settles at `content + inset` and stays there — permanent phantom
    // scroll space under a list that fits, which is exactly what the
    // floor's `− 1` was chosen to make impossible. Measuring costs one
    // computed-style read on a layout the geometry reads above have
    // already flushed, and it cannot go stale.
    //
    // HELD, the write is owed rather than made: while the pane frame
    // wears a still crossing its interior stands at a fixed height
    // under a tweening edge, and the extent read here is the held
    // one. The rebase runs once when the crossing announces its end.
    {
      const floorEl = extentFloorRef.current;
      if (floorEl !== null) {
        const heldFrame = el.closest<HTMLElement>(HELD_FRAME_SELECTOR);
        if (heldFrame !== null && isInteriorHeld(heldFrame)) {
          owedRebaseRef.current = true;
        } else {
          scrollTop = settleExtentFloor({
            el,
            floorEl,
            floorState: extentFloorStateRef.current,
            bottom: bottomSpacerRef.current,
            ss,
            scrollTop,
            scrollHeight,
            clientHeight,
          });
        }
      }
    }

    const userActivitySeq = ss.userActivitySeq;
    const programmaticWriteSeq = ss.programmaticWriteSeq;
    const following = ss.isFollowingBottom;

    // Counters are re-read here rather than reused from above:
    // attributing a witnessed displacement (`noteExternalWrite`)
    // advances the write counter, and the next bracket must see that
    // advance so it exempts the displacement's still-undelivered
    // scroll event instead of classifying it a second time.
    const snapshot = (top: number): void => {
      commitGeometryRef.current = {
        userActivitySeq: ss.userActivitySeq,
        programmaticWriteSeq: ss.programmaticWriteSeq,
        scrollTop: top,
        following,
      };
    };

    // First bracket since mount — nothing to compare against.
    if (prev === null) {
      snapshot(scrollTop);
      return;
    }

    // A gesture is in flight: the user owns the position outright.
    if (
      ss.phase === "dragging" ||
      ss.phase === "settling" ||
      ss.phase === "decelerating"
    ) {
      snapshot(scrollTop);
      return;
    }

    // Input arrived since the last bracket. A belt — any activity
    // that delivered a scroll event already refreshed the baseline —
    // but it also covers input whose scroll event is still queued.
    if (userActivitySeq !== prev.userActivitySeq) {
      snapshot(scrollTop);
      return;
    }

    // A deliberate machine move (restore heartbeat, correction,
    // reveal, growth pin) whose scroll event may not have delivered
    // yet, so the baseline cannot know about it.
    if (programmaticWriteSeq !== prev.programmaticWriteSeq) {
      snapshot(scrollTop);
      return;
    }

    // The baseline must actually describe the present.
    //
    // The counter check above is one-shot per advance, which is
    // enough for a single write but not for streaming growth: pins
    // land continuously, each one moving the scroller and each one
    // separated from its `scroll` event by at least a task. Without
    // this the bracket reads the transcript's own growth as
    // displacement and pollutes the record with phantom defects.
    // Measured on a 60-turn seed: 37 spurious displacements, every
    // one of them a pin.
    //
    // A real clamp involves no JavaScript write at all, so on a
    // scroller the machine is not actively writing to, the baseline
    // is fresh and the clamp still stands out.
    if (!ss.isScrollBaselineFresh) {
      snapshot(scrollTop);
      return;
    }

    // The position has not moved since the previous bracket already
    // classified it.
    //
    // This is what closes the same-task commit cascade. The list
    // view dispatches `scrollTick()` from inside layout effects, so
    // React re-renders synchronously, before paint: two or three
    // commits can run this bracket in one task with no scroll event
    // delivered between them. Walk a growth pin through that without
    // this check — commit A's pin advances the write counter; commit
    // B takes the exemption above and *consumes* it by refreshing
    // the snapshot; commit C then sees unchanged counters, an idle
    // phase, and a baseline still holding the pre-pin position,
    // because the pin's scroll event is queued rather than
    // delivered. It would classify the pin as displacement and
    // record a phantom defect against the machine's own write.
    //
    // Note this compares against the previous *bracket*, not the
    // baseline — a span of real wall time. That is only safe because
    // it can suppress a record and never cause one, and it never
    // supplies a position of its own.
    if (Math.abs(scrollTop - prev.scrollTop) <= DISPLACEMENT_EPSILON_PX) {
      snapshot(scrollTop);
      return;
    }

    const baseline = ss.lastScrollEventTop;
    const positionDelta = scrollTop - baseline;
    if (Math.abs(positionDelta) <= DISPLACEMENT_EPSILON_PX) {
      snapshot(scrollTop);
      return;
    }

    // **A browser-authored move is not automatically a clamp.**
    //
    // The browser has a second reason to move this scroller, and
    // the transcript depends on it: **scroll anchoring**. When
    // content above the viewport changes height, the browser shifts
    // `scrollTop` by the same amount to keep what the user is
    // reading in place. No JavaScript write, no height shrink — the
    // same signature a clamp leaves. `tug-markdown-block.css` opts
    // into it (`overflow-anchor: auto`) and `render-incremental.ts`
    // is built around it, so classifying it as displacement would
    // indict a feature as a defect.
    //
    // The two separate on whether the document explains the move.
    // Anchoring shifts the position by exactly what changed above
    // the viewport, so the position delta and the height delta
    // match. A clamp is the position moving while the document does
    // not: the field capture recorded `scrollTop` dropping 2,660px
    // with `scrollHeight` identical — 44,262 — on both sides.
    //
    // Hence two conditions. Downward moves are never clamps at all
    // (a clamp pulls toward a shrunken maximum, which is always a
    // SMALLER `scrollTop`), and an upward move whose magnitude the
    // height change accounts for is anchoring compensating for
    // content that shrank above the viewport — a collapsed tool
    // block, say.
    const heightDelta = scrollHeight - ss.lastScrollEventHeight;
    if (positionDelta > 0) {
      snapshot(scrollTop);
      return;
    }
    if (Math.abs(positionDelta - heightDelta) <= DISPLACEMENT_EPSILON_PX) {
      snapshot(scrollTop);
      return;
    }

    // Unexplained. This is the defect the extent floor exists to
    // make impossible, so a record here means the floor itself has a
    // hole. Assert, never repair: the record is loud (deck-trace
    // ring bypasses the enable gate; dev log at warn) and the
    // position is left exactly where the browser put it — a
    // counter-write would hide the evidence behind a fight with the
    // browser, and the diagnosis that produced the floor came from
    // refusing that fight.
    //
    // The move IS attributed, though. `noteExternalWrite` syncs
    // SmartScroll's baseline to the clamped position and advances
    // the write counter, so the displacement's still-undelivered
    // scroll event arrives with no unexplained delta: the intent
    // rules never mistake the browser's move for the user scrolling
    // up, and follow-bottom keeps whatever state the user gave it.
    displacementCountRef.current += 1;
    ss.noteExternalWrite();

    deckTrace.record({
      kind: "scroll-displacement",
      from: baseline,
      to: scrollTop,
      scrollHeight,
      clientHeight,
      following,
      evicting: evictingThisCommit,
    });
    tugDevLogStore.warn("list-view", "scroll-displacement", {
      from: baseline,
      to: scrollTop,
      delta: scrollTop - baseline,
      scrollHeight,
      clientHeight,
      following,
      evicting: evictingThisCommit,
    });
    const displacements = String(displacementCountRef.current);
    queueDomWrite(() => {
      el.setAttribute("data-scroll-displacements", displacements);
    });
    snapshot(scrollTop);
  });

  // Eviction bookkeeping, post-commit. Two jobs, both outside React
  // state ([L06] for the attributes, a ref for the retention memory):
  //
  //   1. Remember the committed range so the next window computation
  //      can honour the retain margin. Cleared whenever this commit
  //      did NOT evict, so a suspension can't resurrect a stale range.
  //   2. Publish the diagnostics the eviction lab and `/api/eval`
  //      probes read: whether eviction is live right now, the most rows
  //      any commit has mounted (`data-evict-peak`), and how many commits
  //      rendered every row (`data-evict-fallbacks`). The fallback count
  //      is a tripwire: no eviction-mode commit with rows should reach
  //      the full range, so anything but 0 is a defect.
  //   3. Track a drain: `data-evict-stale` carries the count of rows
  //      still to be measured (stale or missing) while one is under way
  //      and is removed when it ends, and the commit that ends it lets go
  //      of the restore target that held the reader through it, after
  //      the settle tail.
  //   4. Move the missing-row estimate to the ledger's median, rounded.
  //      When the integer moves, the prepared cache is re-estimated in
  //      place, so every reader of the estimate agrees with the spacers.
  //
  // These attributes are instrumentation, not styling hooks — nothing
  // in CSS may key off them.
  //
  // A held commit remembers nothing: the next commit, held or not, works
  // from the last unheld one. It always re-windows once the gate opens: it
  // stood in for a commit that would have windowed against the list as it
  // is now, and the request that asked for that commit has been spent on it.
  React.useLayoutEffect(() => {
    heldPrependRef.current = heldPrependAdded;
    if (held !== null) {
      scrollTick();
    } else {
      prevWindowRangeRef.current = evictingThisCommit
        ? { first: windowResult.firstIndex, last: windowResult.lastIndex }
        : null;
      prevSegmentRef.current = evictingThisCommit ? segment : null;
      prevRenderedCountRef.current = itemCount;
      prevSpacersRef.current = evictingThisCommit
        ? {
            top: windowResult.topSpacerHeight,
            bottom: windowResult.bottomSpacerHeight,
            middle: middleSpacer,
          }
        : null;
    }
    evictActiveRef.current = evictingThisCommit;
    if (fellBackThisCommit) {
      evictFallbackCountRef.current += 1;
    }
    if (evictModeEnabled) {
      const median = heightIndexRef.current.median();
      const rounded = median === null ? null : Math.round(median);
      if (rounded !== medianEstimateRef.current) {
        medianEstimateRef.current = rounded;
        heightIndexRef.current.reestimate();
      }
      const mounted =
        windowResult.lastIndex -
        windowResult.firstIndex +
        (segment === null ? 0 : segment.lastIndex - segment.firstIndex);
      if (evictingThisCommit && mounted > evictPeakRef.current) {
        evictPeakRef.current = mounted;
      }
    }
    const staleCount = evictModeEnabled
      ? heightIndexRef.current.pendingCount(itemCount)
      : 0;
    if (staleCount === 0 && releaseAtDrainEndRef.current) {
      releaseAtDrainEndRef.current = false;
      if (preserveReleaseRef.current !== null) {
        clearTimeout(preserveReleaseRef.current);
      }
      preserveReleaseRef.current = setTimeout(() => {
        preserveReleaseRef.current = null;
        smartScrollRef.current?.clearRestoreTarget();
      }, RESIZE_SETTLE_TAIL_MS);
    }
    const el = scrollContainerRef.current;
    if (el === null) return;
    if (!evictModeEnabled) {
      queueDomWrite(() => {
        el.removeAttribute("data-evict-active");
        el.removeAttribute("data-evict-fallbacks");
        el.removeAttribute("data-evict-stale");
        el.removeAttribute("data-evict-peak");
      });
      return;
    }
    const active = evictingThisCommit;
    const fallbacks = String(evictFallbackCountRef.current);
    const peak = String(evictPeakRef.current);
    queueDomWrite(() => {
      if (active) {
        el.setAttribute("data-evict-active", "");
      } else {
        el.removeAttribute("data-evict-active");
      }
      el.setAttribute("data-evict-fallbacks", fallbacks);
      el.setAttribute("data-evict-peak", peak);
      if (staleCount > 0) {
        el.setAttribute("data-evict-stale", String(staleCount));
      } else {
        el.removeAttribute("data-evict-stale");
      }
    });
  });

  // Prime the height-index Fenwick cache so the post-commit
  // correction effect and the imperative handle's `scrollToIndex`
  // read in O(log n) rather than walking linearly. Re-runs when
  // either input changes — `itemCount` after a data-source grow,
  // or `estimatedHeightForKindOnly` identity after a delegate /
  // dataSource swap. ResizeObserver-driven `set()` calls patch the
  // cache incrementally per the height index's contract.
  React.useLayoutEffect(() => {
    heightIndexRef.current.prepare(itemCount, estimatedHeightForKindOnly);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, [itemCount, estimatedHeightForKindOnly]);

  // Detect growth and request a pin. Runs only when the rendered count
  // actually changes — the deps array is the contract. Keyed on what was
  // rendered, not on the data: a row appended under a held commit is grown
  // into by the commit after the gate opens, which renders it, and keying
  // on the data would see no change there and leave a following reader
  // behind. First run on mount sees `prev=0, current=initial`; if items are
  // already present, that classifies as growth and a pin is requested even
  // before any ResizeObserver fires.
  React.useLayoutEffect(() => {
    if (renderedItemCount > prevItemCountRef.current) {
      pinRequestedRef.current = true;
    }
    prevItemCountRef.current = renderedItemCount;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, [renderedItemCount]);
}
