/**
 * The list view's scroll engine: the `SmartScroll` that owns every
 * programmatic scroll-position write, and the observers that feed it.
 *
 * A region of `TugListView`'s render function, moved here whole and called
 * where it stood. In effect order: the `SmartScroll` install, which
 * attaches the scroll, pointer, wheel and key listeners behind
 * auto-follow-bottom, publishes the scroller façade, and answers resize
 * episodes and fold crossings; the hidden data-source swap; the scroll
 * container's observer; and the test-surface probe registration. Effect
 * order is the entry's, because the call sits where the region was.
 *
 * It is the one part that reaches `../internal/scroller-context`, to
 * attach the façade the list view provides to its scroller.
 *
 * Laws:
 * - [L03] the listeners and observers install in `useLayoutEffect`, before paint.
 * - [L06] scroll positions are written to the DOM, never to state.
 * - [L23] the saved region scroll is restored through the resolver installed here.
 */

import React from "react";
import { afterGesture, heldResizeObserver } from "@/lib/gesture-scope";
import { planCrossingApply } from "@/lib/crossing-apply";
import {
  isInteriorHeld,
  registerCrossingInterior,
  STILL_CROSSING_END,
  type Measured,
} from "@/lib/fold-crossing";
import { createRevealSeam, type RevealSeam } from "@/lib/list-view-reveal";
import {
  RESIZE_PRESERVE_BEGIN,
  RESIZE_PRESERVE_END,
  RESIZE_SETTLE_TAIL_MS,
  resolveElementAnchor,
  trackElementAnchor,
} from "@/lib/resize-episode";
import { anchorRowIndexInWindow } from "@/lib/session-restore-window";
import { deferToSetUp } from "@/lib/set-up-apply";
import { SmartScroll } from "@/lib/smart-scroll";

import { attachScrollerElement, type Scroller } from "../internal/scroller-context";
import {
  AT_TOP_EPSILON,
  HELD_FRAME_SELECTOR,
  type CommitGeometryRecord,
  type ConservationEvent,
  type LedgerAudit,
  type LedgerAuditRow,
} from "./constants";
import { resolveRowAnchorScrollTop } from "./list-view-window";
import {
  listViewProbeRegistry,
  settleExtentFloor,
  trailingPadOf,
  type ListViewProbe,
} from "./probe";
import type { TugListRevealOutcome, TugListRevealRequest } from "./types";
import type { ListViewMeasurementInputs } from "./use-measurement";
import type { ListViewWindowInputs, ListViewWindowOutputs } from "./use-window";

export interface ListViewScrollEngineInputs {
  answeredSizeRef: ListViewWindowInputs["answeredSizeRef"];
  bottomSpacerRef: React.RefObject<HTMLDivElement | null>;
  cellElementMapRef: ListViewMeasurementInputs["cellElementMapRef"];
  conservationEventsRef: React.RefObject<ConservationEvent[]>;
  dataSource: ListViewWindowInputs["dataSource"];
  deriveLiveAnchor: ListViewWindowOutputs["deriveLiveAnchor"];
  displacementCountRef: React.RefObject<number>;
  estimatedHeightForKindOnly: ListViewWindowOutputs["estimatedHeightForKindOnly"];
  evictModeEnabled: boolean;
  extentFloorRef: React.RefObject<HTMLDivElement | null>;
  extentFloorStateRef: React.RefObject<{ height: number; inset: number }>;
  followBottomEffective: boolean;
  forceClampRef: React.RefObject<boolean>;
  geometryRingRef: React.RefObject<CommitGeometryRecord[]>;
  heightIndexRef: ListViewWindowInputs["heightIndexRef"];
  installDrainHoldRef: ListViewMeasurementInputs["installDrainHoldRef"];
  isScrollBatteryFrozen: () => boolean;
  lastVisibleScrollRef: ListViewMeasurementInputs["lastVisibleScrollRef"];
  leadingOffsetPx: () => number;
  onAtTopChangeRef: React.RefObject<((atTop: boolean) => void) | undefined>;
  onFollowBottomChangeRef: React.RefObject<((following: boolean) => void) | undefined>;
  owedRebaseRef: React.RefObject<boolean>;
  pinRequestedRef: React.RefObject<boolean>;
  preserveReleaseRef: React.RefObject<ReturnType<typeof setTimeout> | null>;
  prevAtTopRef: React.RefObject<boolean | null>;
  rangeRevealCancelCheckRef: React.RefObject<() => boolean>;
  rangeRevealRef: ListViewMeasurementInputs["rangeRevealRef"];
  releaseAtDrainEndRef: React.RefObject<boolean>;
  revealSeamRef: React.RefObject<RevealSeam | null>;
  rowGapPxRef: ListViewWindowInputs["rowGapPxRef"];
  savedRegionScroll: ListViewWindowInputs["savedRegionScroll"];
  scrollContainerRef: ListViewWindowInputs["scrollContainerRef"];
  scrollerFacadeRef: React.RefObject<Scroller>;
  scrollTick: () => void;
  settledSizeRef: React.RefObject<{ w: number; h: number } | null>;
  smartScrollRef: ListViewWindowInputs["smartScrollRef"];
  startRangeRevealRef: React.RefObject<(index: number, request: TugListRevealRequest) => void>;
}

export function useListViewScrollEngine(inputs: ListViewScrollEngineInputs): void {
  const {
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
  } = inputs;

  // Instantiate `SmartScroll` against the scroll container ([D07]).
  // SmartScroll owns every programmatic scroll-position write the
  // list view ever issues, attaches the scroll/pointer/wheel/key
  // listeners that drive auto-follow-bottom intent, and exposes
  // `isFollowingBottom` for the growth-pin gates below. Created in
  // `useLayoutEffect` ([L03]) so the listeners are in place before
  // paint; disposed on unmount.
  //
  // The `onScroll` callback drives the same `scrollTick` reducer
  // the previous direct scroll listener did — re-windowing on each
  // scroll event. Step 4's rAF-coalescing rides on the
  // `ResizeObserver` flush; SmartScroll's own internal coalescing
  // (phase machine + scrollend handling) takes care of the
  // gesture-state tracking.
  React.useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (el === null) return;
    const smartScroll = new SmartScroll({
      scrollContainer: el,
      followBottom: followBottomEffective,
      callbacks: {
        onScroll: () => {
          // The native scrollbar is event-silent — `isUserScrolling`
          // never goes true for it — so the drift read-back inside
          // this check is the only thing that catches it. A reveal
          // that only looked on its own advances would sit through a
          // silent mover to the deadline and settle `failed`, which is
          // the wrong word for what happened.
          rangeRevealCancelCheckRef.current();
          scrollTick();
          // Top-edge transition for the "load previous" affordance.
          // `scrollTop <= AT_TOP_EPSILON` is "at the top"; fire only on
          // a change so the consumer's DOM toggle isn't churned each
          // frame ([L06] — the consumer drives a data-attribute).
          const atTop = el.scrollTop <= AT_TOP_EPSILON;
          if (atTop !== prevAtTopRef.current) {
            prevAtTopRef.current = atTop;
            onAtTopChangeRef.current?.(atTop);
          }
        },
        onFollowBottomChanged: (_ss, following) => {
          onFollowBottomChangeRef.current?.(following);
        },
      },
    });
    smartScrollRef.current = smartScroll;
    // The held interior. The pane frame is resolved once; its
    // still-crossing mark is read per call, one attribute on a cached
    // element. When the crossing ends, the scroller pays its owed pin and
    // restore once, and the extent floor its owed rebase, against the
    // geometry the interior settles at. Registered here, beside the
    // scroller it serves, so it is in place before any event can need it
    // ([L03]).
    // The pane frame a card sits in CHANGES when the card moves slots
    // ([D194] assign-slot, a drag): `CardPortal` carries this list view to
    // the new pane without remounting it ([L26]), so a frame captured once
    // here goes stale the moment the card moves. The land-pin bound to the
    // old frame is then never heard on the pane the crossing actually ends
    // on, and the transcript stands off its bottom until a later React
    // commit pins it — the land hop. So the pane is RESOLVED LIVE on every
    // use (`closest` is a tree walk, no layout).
    const resolveHeldFrame = (): HTMLElement | null =>
      el.closest<HTMLElement>(HELD_FRAME_SELECTOR);
    // Both doors are split into a half that READS and a half that WRITES
    // so the settle engine can read every
    // interior in its read phase before it writes any: each list view's
    // read over the previous one's pins was a whole-document layout per
    // settled frame in the set-up. `measureCrossing` is every read a door
    // makes; `applyCrossing` acts only on its record, and which writes it
    // makes is `planCrossingApply`'s answer.
    const measureCrossing = (): Measured => {
      const clientHeight = el.clientHeight;
      const bottom = bottomSpacerRef.current;
      return {
        w: el.clientWidth,
        h: clientHeight,
        scrollTop: el.scrollTop,
        scrollHeight: el.scrollHeight,
        clientHeight,
        ...(owedRebaseRef.current && extentFloorRef.current !== null
          ? {
              floor: {
                bottomEdge:
                  bottom === null ? null : bottom.offsetTop + bottom.offsetHeight,
                inset: trailingPadOf(el),
              },
            }
          : {}),
      };
    };
    const applyCrossing = (door: "settled" | "closed", m: Measured): void => {
      const plan = planCrossingApply(door, m, {
        owedRebase: owedRebaseRef.current,
        answered: answeredSizeRef.current,
      });
      // What the hold owed so far, first.
      smartScroll.catchUp();
      if (owedRebaseRef.current) {
        owedRebaseRef.current = false;
        const floorEl = extentFloorRef.current;
        if (plan.rebase && floorEl !== null) {
          settleExtentFloor({
            el,
            floorEl,
            floorState: extentFloorStateRef.current,
            bottom: bottomSpacerRef.current,
            ss: smartScroll,
            scrollTop: m.scrollTop,
            scrollHeight: m.scrollHeight,
            clientHeight: m.clientHeight,
            ...(m.floor !== undefined ? { measured: m.floor } : {}),
          });
        }
      }
      if (plan.pin) smartScroll.maybePinToBottom();
      if (plan.restore) smartScroll.applyRestoreTarget();
      if (plan.answer !== null) {
        settledSizeRef.current = plan.answer;
        answeredSizeRef.current = plan.answer;
      }
      if (plan.tick) {
        pinRequestedRef.current = true;
        scrollTick();
      }
    };
    // A SETTLED crossing holds the interior at the height it lands at, so
    // the land is paid in the set-up, before the first frame: what the hold
    // owed so far, then what the container observer would do with the new
    // scrollport — pin, restore, re-window — against the geometry the first
    // frame paints. The size it answered is kept, so that frame's own
    // delivery of it re-windows nothing mid-motion. The engine reaches this
    // door through the registry: it measures in its read phase and applies
    // in its apply phase.
    const releaseInterior = registerCrossingInterior(el, {
      measure: measureCrossing,
      apply: (m) => applyCrossing("settled", m),
    });
    // A crossing that was NOT settled — a shrink, held at its starting
    // size for the motion — lands here, in the land's task, with the hold
    // just dropped: the scroller is at its landed size and nothing has
    // paid for it, because the container observer's delivery of the new
    // box is held until the gate opens three paints later, and the
    // transcript would stand off its bottom until then ([F02] of
    // `briefs/column-pin-at-the-set-up-brief.md`). So when the scroller's
    // size differs from the one last answered, the land is paid the way
    // the settled door pays the set-up — pin, restore, re-window — and
    // the size is recorded so the held delivery is swallowed. The layout
    // the size read forces is the reflow the shrink ruling already owes
    // at the land ([B03]). A settled crossing's size was answered in the
    // set-up and matches, so it pays nothing twice.
    //
    // Only against a size that WAS answered. A list view that mounted
    // inside the motion — an arriving card's — has had no delivery yet
    // (its first is gate-held) and no hold to land from; paying here
    // would force its first layout into the land and commit a re-window
    // the held delivery is about to do anyway, which is a frame and a
    // half on a card appearing into a column.
    //
    // The crossing's end then clears the answered size, so one no delivery
    // came for cannot swallow a later resize to the same box. Queued behind
    // the gate's held deliveries, so the first frame's own delivery of that
    // size — held until the gate opens — is still answered by it.
    //
    // An end announced inside a set-up — a retarget yielding a crossing, a
    // hold `arm` predicted that the commit did not need — waits for the
    // Last pass's apply phase rather than reading over the set-up's writes.
    const onStillCrossingClosed = (): void => {
      if (deferToSetUp(onStillCrossingClosed, onStillCrossingClosed)) return;
      applyCrossing("closed", measureCrossing());
      afterGesture(() => {
        settledSizeRef.current = null;
      });
    };
    // Bound in CAPTURE on the document root, not on the pane frame: a
    // `tug-still-crossing-*` event is dispatched on a pane frame with
    // `bubbles: false`, so a capture listener on a stable ancestor hears
    // every one wherever the card now lives, and `pane.contains(el)` keeps
    // only the crossing of the pane THIS scroller currently sits in. A frame
    // cached at mount would miss the end on the pane a moved card arrived in.
    smartScroll.setHeldSource(() => {
      const f = resolveHeldFrame();
      return f !== null && isInteriorHeld(f);
    });
    const crossingRoot = el.getRootNode();
    const forThisScroller = (e: Event): boolean =>
      e.target instanceof HTMLElement && e.target.contains(el);
    const onCrossingClosedCapture = (e: Event): void => {
      if (forThisScroller(e)) onStillCrossingClosed();
    };
    crossingRoot.addEventListener(STILL_CROSSING_END, onCrossingClosedCapture, true);
    // Surface the initial follow-bottom intent: `onFollowBottomChanged`
    // fires only on transitions, so a consumer's observer would
    // otherwise miss the mount-time state.
    onFollowBottomChangeRef.current?.(smartScroll.isFollowingBottom);
    // Same for the top edge — seed from the live scrollTop so a list
    // that mounts already at the top reports it. Deferred to the next
    // frame: reading `scrollTop` here (in the mount layout effect) forces
    // a synchronous reflow of the just-built container before paint; on a
    // cold transcript load that single read dominated load time. Post-paint
    // the layout is already settled, so the read is free. A list rarely
    // mounts at the very top (it restores to bottom/anchor), so a one-frame
    // delay before the top-edge affordance settles is imperceptible.
    let atTopSeedRaf: number | null = requestAnimationFrame(() => {
      atTopSeedRaf = null;
      const atTop0 = el.scrollTop <= AT_TOP_EPSILON;
      prevAtTopRef.current = atTop0;
      onAtTopChangeRef.current?.(atTop0);
    });

    // Cold-boot scroll restore is owned by `SmartScroll` (its
    // `setRestoreTarget` / `applyRestoreTarget` API). The list
    // view's only jobs are: (1) install the saved anchor as a
    // restore target — here for the mount-time seed and in the
    // `tug-region-scroll-set` listener for CardHost's retry
    // dispatches; (2) forward a layout heartbeat via the
    // `applyRestoreTarget` effect below. SmartScroll holds the
    // restore state and the supersede rules (engage / user
    // gesture clear it) — the list view holds none.
    //
    // `makeAnchorResolver` builds the resolver for a saved
    // `{index, offset}` anchor. It reads the LIVE `heightIndex`
    // each call, so as virtualized cells settle their measured
    // heights the resolved `scrollTop` tracks the anchor cell's
    // true position [L07] / [L23]. It returns `null` while the
    // anchor cell is outside the data source (content not yet
    // populated) — `applyRestoreTarget` waits for a later commit.
    const makeAnchorResolver =
      (
        anchorIndex: number,
        anchorOffset: number,
        turnDepth: number | undefined,
        rowDepth: number | undefined,
      ): (() => number | null) =>
      () => {
        const total = dataSource.numberOfItems();
        if (total <= 0) return null;
        // Faithful restore ([recency P05], #step-6/#step-13). Relocate the
        // anchor against the freshly-loaded window, preferring the
        // canonical **turn** path: a turn-windowed source re-finds the
        // anchored turn's first row by depth; when the turn is not
        // yet paged in it returns null and we wait for a later commit. A
        // non-turn source uses a row depth (`total - rowDepth`); legacy
        // bags with neither fall back to the raw saved index.
        let rowIndex: number;
        if (
          turnDepth !== undefined &&
          dataSource.rowIndexForTurnDepthFromEnd !== undefined
        ) {
          const r = dataSource.rowIndexForTurnDepthFromEnd(turnDepth);
          if (r === null) return null;
          rowIndex = r;
        } else if (rowDepth !== undefined) {
          if (total < rowDepth) return null;
          rowIndex = anchorRowIndexInWindow(total, rowDepth);
        } else {
          if (anchorIndex < 0 || anchorIndex >= total) return null;
          rowIndex = anchorIndex;
        }
        // Row offsets are relative to row 0's top; leading content
        // sits above it, so its height is part of the target.
        const cellTop =
          heightIndexRef.current.offsetForIndex(
            rowIndex,
            estimatedHeightForKindOnly,
          ) + leadingOffsetPx();
        return resolveRowAnchorScrollTop(cellTop, anchorOffset, Number.POSITIVE_INFINITY);
      };

    // Parse a `meta.anchor` payload to an `{index, offset}` pair,
    // or `null` when absent / malformed.
    const parseAnchor = (
      meta: unknown,
    ): {
      index: number;
      offset: number;
      turnDepth: number | undefined;
      rowDepth: number | undefined;
    } | null => {
      if (meta === null || typeof meta !== "object" || !("anchor" in meta)) {
        return null;
      }
      const a = (meta as { anchor: unknown }).anchor;
      if (
        a === null ||
        typeof a !== "object" ||
        !("index" in a) ||
        !("offset" in a)
      ) {
        return null;
      }
      const ax = a as {
        index: unknown;
        offset: unknown;
        turnDepthFromEnd?: unknown;
        depthFromEnd?: unknown;
      };
      if (typeof ax.index !== "number" || typeof ax.offset !== "number") {
        return null;
      }
      // A turn-windowed source persists `turnDepthFromEnd`; a
      // non-turn source persists a row `depthFromEnd`. Either rides newer
      // bags; older/legacy bags carry neither → both undefined → resolver
      // falls back to the raw index.
      const turnDepth =
        typeof ax.turnDepthFromEnd === "number"
          ? ax.turnDepthFromEnd
          : undefined;
      const rowDepth =
        typeof ax.depthFromEnd === "number" ? ax.depthFromEnd : undefined;
      return { index: ax.index, offset: ax.offset, turnDepth, rowDepth };
    };

    // `meta.atBottom` — true when the list was following the bottom
    // at save time. Such a list restores by re-engaging follow-bottom
    // and pinning (exact: `scrollHeight - clientHeight`), NOT by an
    // `{index, offset}` anchor. The anchor path disengages
    // follow-bottom on restore, which leaves the jump-to-bottom
    // affordance showing over a list that is in fact at the bottom,
    // and resolves a near-bottom offset that can land short of the
    // true bottom against not-yet-measured cell heights. Absent on
    // pre-`atBottom` bags → falls back to the anchor path.
    const parseAtBottom = (meta: unknown): boolean =>
      meta !== null &&
      typeof meta === "object" &&
      (meta as { atBottom?: unknown }).atBottom === true;

    // Mount-time seed. The geometry hydration effect ran earlier
    // this commit, so `heightIndex` is already populated; the
    // restore-target heartbeat effect (below) applies the target
    // before paint, so the first paint reflects the saved anchor.
    //
    // A list saved at the bottom installs no anchor target: an
    // anchor resolver disengages follow-bottom (leaving the
    // jump-to-bottom affordance showing over a list that is at the
    // bottom) and resolves a near-bottom offset that can land short
    // of the true bottom. Such a list is constructed following the
    // bottom, so the mount pin lands it exactly; `onRegionScrollSet`
    // re-pins on the cold-boot restore beat.
    const seedAnchor = parseAtBottom(savedRegionScroll?.meta)
      ? null
      : parseAnchor(savedRegionScroll?.meta);
    if (seedAnchor !== null) {
      smartScroll.setRestoreTarget(
        makeAnchorResolver(
          seedAnchor.index,
          seedAnchor.offset,
          seedAnchor.turnDepth,
          seedAnchor.rowDepth,
        ),
      );
    }

    // Listen for `tug-region-scroll-set` — dispatched by CardHost's
    // `applyRegionScrolls` during cold-boot region-scroll restore
    // (Maker > Reload, cross-pane mount, HMR reload), AND
    // re-dispatched by CardHost's `MutationObserver`-driven retry
    // loop on every cardRoot subtree mutation until `el.scrollTop`
    // is within tolerance of `pos.y`.
    //
    //  - **Anchor case** (`meta.anchor` present): install the
    //    anchor as a `SmartScroll` restore target. SmartScroll
    //    re-applies it on every `applyRestoreTarget` heartbeat
    //    (the effect below) until the user gestures or
    //    follow-bottom engages — robust to cell-height drift as
    //    sub-content settles. CardHost's retry loop terminates on
    //    its own settle gate (`Math.abs(scrollTop - pos.y) <=
    //    tolerance`) once the resolved offset converges.
    //  - **Raw case** (no `meta.anchor`): write `pos.y` directly.
    //  - **At-bottom case** (`meta.atBottom`): re-engage follow-bottom
    //    and pin — exact (`scrollHeight - clientHeight`), and it
    //    keeps follow-bottom engaged so the jump-to-bottom affordance
    //    stays hidden. Wins over the anchor / raw cases, and must run
    //    before `disengageFollowBottom`.
    //
    // `preventDefault()` signals the dispatcher that we owned the
    // apply — `applyRegionScrolls` skips its fallback direct
    // `scrollTop` assignment. `disengageFollowBottom` defends the
    // raw-pixel branch against an intervening post-commit pin; the
    // anchor branch's `setRestoreTarget` disengages on its own.
    const onRegionScrollSet = (event: Event): void => {
      const ce = event as CustomEvent<{
        top?: number;
        left?: number;
        meta?: unknown;
      }>;
      event.preventDefault();

      if (parseAtBottom(ce.detail.meta)) {
        // `scrollToBottom` re-engages follow-bottom and pins.
        smartScroll.scrollToBottom(false);
        return;
      }

      smartScroll.disengageFollowBottom("region-scroll-restore");

      if (typeof ce.detail.left === "number") {
        el.scrollLeft = ce.detail.left;
      }

      const anchor = parseAnchor(ce.detail.meta);
      if (anchor !== null) {
        smartScroll.setRestoreTarget(
          makeAnchorResolver(
            anchor.index,
            anchor.offset,
            anchor.turnDepth,
            anchor.rowDepth,
          ),
        );
        // Land it now, not on the next commit. The heartbeat below runs
        // on this list's OWN commits, and a target installed into a list
        // whose content is already populated and measured — a card moved
        // between workspaces, arriving with its rows intact — may get no
        // further commit of its own. It used to get one anyway, from the
        // canvas re-rendering every card on every store commit; behind a
        // memo boundary (a parked workspace's layer) that accident is
        // gone, and a target nobody applied would leave the reader at the
        // top. A resolver that is
        // not yet resolvable answers `null` here and the heartbeat still
        // lands it later, exactly as before.
        smartScroll.applyRestoreTarget();
        return;
      }

      // Raw-pixel fallback.
      if (typeof ce.detail.top === "number") {
        smartScroll.scrollTo({ top: ce.detail.top, animated: false });
      }
    };
    el.addEventListener("tug-region-scroll-set", onRegionScrollSet);

    // Resize episodes. A card width change re-wraps every row, so the
    // `scrollTop` the user left behind names a different place afterwards.
    // `preventDefault()` claims the scroller and this list resolves its own
    // anchor, in two units, tried in that order:
    //
    //  1. **The element under the top edge.** A row here is a whole TURN,
    //     routinely several screens tall, so "row 4 plus 1191px" is a pixel
    //     offset into re-wrapping content — the very quantity the reflow
    //     invalidates. Measured against the box the reader is actually
    //     looking at, the anchor survives the re-wrap.
    //  2. **The row, when that element goes.** The width settle re-windows
    //     against heights the drain is still re-measuring, so the anchored
    //     node can leave the document mid-gesture. Falling back to the row
    //     keeps the reader within a turn of their place instead of losing
    //     it entirely.
    //
    // The row fallback anchors on the ANCHOR ROW, not on the turn the
    // cross-mount bag uses as its basis, and resolves by raw index: no
    // re-windowing happens inside a resize, so the depth relocation the
    // reload path needs would only add a way to be wrong.
    //
    // A list following the bottom installs nothing: the container
    // ResizeObserver's synchronous `maybePinToBottom` already holds the
    // bottom exactly, and a restore target would disengage
    // follow-bottom to chase a near-bottom anchor that lands short.
    //
    // The target waives the drift supersede, because the reflow it
    // exists to absorb is itself what moves `scrollTop` — see
    // `restoreSupersede`. A real gesture still supersedes.
    //
    // The resolver is built in one place for both of its installers: the
    // episode here, and a reflow that arrives with no episode open, which
    // installs it through `installDrainHoldRef`.
    const buildPreserveResolver = (): (() => number | null) | null => {
      const byElement = trackElementAnchor(el);
      const anchor = deriveLiveAnchor();
      const byRow =
        anchor === null
          ? null
          : makeAnchorResolver(anchor.index, anchor.rowOffset, undefined, undefined);
      if (byElement === null && byRow === null) return null;
      return () => byElement?.() ?? byRow?.() ?? null;
    };
    const onPreserveBegin = (event: Event): void => {
      event.preventDefault();
      const ss = smartScrollRef.current;
      if (ss === null || ss.isFollowingBottom) return;
      if (preserveReleaseRef.current !== null) {
        clearTimeout(preserveReleaseRef.current);
        preserveReleaseRef.current = null;
      }
      releaseAtDrainEndRef.current = false;
      const resolver = buildPreserveResolver();
      if (resolver === null) return;
      ss.setRestoreTarget(resolver, { suspendDriftSupersede: true });
    };
    // A drain holds the reader too — a reflow's, or the drain of rows a
    // prepend left missing above a reader. With an episode's target
    // already riding its release tail, the drain takes the release over;
    // with an episode still open, `onPreserveEnd` does. With no target at
    // all, the drain installs one itself, on the row anchor the width
    // burst recorded before the rows re-wrapped (`reflowAnchorRef`), or
    // on the live element and row anchor when there is none. A target
    // somebody else installed (a cold-boot restore) is left alone.
    //
    // `release: "tail"` installs a hold that lets go after the settle
    // tail whatever the drain is doing; `"drain-end"` is a no-op with
    // nothing to drain.
    // Outside eviction mode a row with no height is just unwindowed, never
    // drained, so only stale heights count there.
    const pendingRows = (): number =>
      evictModeEnabled
        ? heightIndexRef.current.pendingCount(dataSource.numberOfItems())
        : heightIndexRef.current.staleCount();
    installDrainHoldRef.current = (anchor, { release }) => {
      const ss = smartScrollRef.current;
      if (ss === null) return;
      if (release === "drain-end" && pendingRows() === 0) return;
      if (ss.hasRestoreTarget) {
        if (release === "tail") return;
        if (preserveReleaseRef.current !== null) {
          clearTimeout(preserveReleaseRef.current);
          preserveReleaseRef.current = null;
          releaseAtDrainEndRef.current = true;
        }
        return;
      }
      if (ss.isFollowingBottom) return;
      // Element first, the row as the fallback, as `buildPreserveResolver`
      // composes them — but from the sample taken before the reflow.
      let resolver: (() => number | null) | null;
      if (anchor !== null) {
        const byElement =
          anchor.element === null ? null : resolveElementAnchor(el, anchor.element);
        const byRow = makeAnchorResolver(anchor.index, anchor.rowOffset, undefined, undefined);
        resolver = () => byElement?.() ?? byRow();
      } else {
        resolver = buildPreserveResolver();
      }
      if (resolver === null) return;
      ss.setRestoreTarget(resolver, { suspendDriftSupersede: true });
      if (release === "drain-end") {
        releaseAtDrainEndRef.current = true;
        return;
      }
      if (preserveReleaseRef.current !== null) clearTimeout(preserveReleaseRef.current);
      preserveReleaseRef.current = setTimeout(() => {
        preserveReleaseRef.current = null;
        smartScrollRef.current?.clearRestoreTarget();
      }, RESIZE_SETTLE_TAIL_MS);
    };
    const onPreserveEnd = (): void => {
      const ss = smartScrollRef.current;
      if (ss === null) return;
      ss.applyRestoreTarget();
      // The GESTURE is over; the content settle is not. Rows keep
      // re-measuring for several frames after the frame stops moving —
      // markdown re-layout, per-cell observers landing — and each one moves
      // the anchored block again. Releasing here would land the anchor
      // against half-measured geometry and then walk away from the rest,
      // which reads as the position drifting a few hundred pixels *after*
      // the card visibly stopped. So the target rides a trailing window and
      // the per-commit heartbeat keeps re-landing it. Then it lets go: a
      // restore that never releases would fight the next thing to move the
      // scroller.
      //
      // A drain still under way holds it longer: stale and missing heights
      // are still being measured above and below the reader, so the target
      // is released at drain end plus the tail instead (the eviction
      // bookkeeping effect), not by this timer.
      if (preserveReleaseRef.current !== null) {
        clearTimeout(preserveReleaseRef.current);
        preserveReleaseRef.current = null;
      }
      if (pendingRows() > 0) {
        releaseAtDrainEndRef.current = true;
        return;
      }
      releaseAtDrainEndRef.current = false;
      preserveReleaseRef.current = setTimeout(() => {
        preserveReleaseRef.current = null;
        smartScrollRef.current?.clearRestoreTarget();
      }, RESIZE_SETTLE_TAIL_MS);
    };
    el.addEventListener(RESIZE_PRESERVE_BEGIN, onPreserveBegin);
    el.addEventListener(RESIZE_PRESERVE_END, onPreserveEnd);

    // The hidden-box cycle. A scroller inside a folded Session card —
    // or an inactive card tab — is `display: none`, which destroys its
    // scrollport and resets `scrollTop` to 0 while the component stays
    // mounted. Both edges of that cycle are observable here: a delivery
    // at zero width is the box going away, and the `0 → real` delivery
    // after it is the reveal. Neither was owned by anything before this;
    // the transcript came back at the top with its follow-bottom intent
    // released, which is the whole of the fold's scroll defect.
    //
    // The seam is a separate observer from the width-invalidation one
    // above so it can sit here, where the live `SmartScroll` and the
    // anchor resolver both are. It is also created later, so its
    // callback runs after the width observer has classified the same
    // delivery — the restore lands on a scroller whose ledger policy for
    // this reveal is already decided.
    //
    // A tab switch that UNMOUNTS instead takes this ref with it, so the
    // [A9] bag's restore path stays the only actor there; the two cannot
    // fight over one reveal.
    const revealSeam = createRevealSeam({
      getScroll: () => smartScrollRef.current,
      // The transcript's in-flight glyphs are cells of this list, so
      // the scroller is the subtree whose loops went dark with the box.
      // A wave that comes back sitting in its rest pose reads as a turn
      // that stopped, which is the fold's other defect.
      getRevealRoot: () => el,
      getLastVisible: () => lastVisibleScrollRef.current,
      // The remembered anchor, resolved against the data source as it
      // stands at the reveal. Raw index, like the resize-preserve path:
      // a session streaming behind a folded card appends below the
      // anchor, which moves no index above it, while the depth-from-end
      // relocation the reload path needs would be wrong by exactly those
      // appended rows.
      makeResolver: () => {
        const sample = lastVisibleScrollRef.current;
        if (sample === null) return null;
        return makeAnchorResolver(
          sample.anchorIndex,
          sample.anchorRowOffset,
          undefined,
          undefined,
        );
      },
    });
    revealSeamRef.current = revealSeam;
    // Held by the motion gate, with the list view's other observers
    // ([B05] of set-up-and-go-fixups).
    const revealObserver = heldResizeObserver(() => {
      if (el.clientWidth === 0 || el.clientHeight === 0) {
        revealSeam.noteBoxLost();
        return;
      }
      const outcome = revealSeam.noteRevealed();
      if (outcome !== "anchored" && outcome !== "positioned") return;
      // A restore target that never releases would fight the next thing
      // to move the scroller, so it rides a trailing window and then lets
      // go — the same release `onPreserveEnd` uses, through the same ref,
      // because only one restore target exists at a time.
      if (preserveReleaseRef.current !== null) {
        clearTimeout(preserveReleaseRef.current);
      }
      preserveReleaseRef.current = setTimeout(() => {
        preserveReleaseRef.current = null;
        smartScrollRef.current?.clearRestoreTarget();
      }, RESIZE_SETTLE_TAIL_MS);
    });
    revealObserver.observe(el);

    // Publish the same façade `ScrollerProvider` gives descendants under
    // the scroll container itself, so a DOM-side caller that never sees the
    // React tree — the focus engine's reveal — can release follow-bottom
    // before it writes `scrollTop`.
    const detachScroller = attachScrollerElement(el, scrollerFacadeRef.current);

    return () => {
      if (atTopSeedRaf !== null) {
        cancelAnimationFrame(atTopSeedRaf);
        atTopSeedRaf = null;
      }
      if (preserveReleaseRef.current !== null) {
        clearTimeout(preserveReleaseRef.current);
        preserveReleaseRef.current = null;
      }
      releaseAtDrainEndRef.current = false;
      installDrainHoldRef.current = () => {};
      detachScroller();
      el.removeEventListener("tug-region-scroll-set", onRegionScrollSet);
      el.removeEventListener(RESIZE_PRESERVE_BEGIN, onPreserveBegin);
      el.removeEventListener(RESIZE_PRESERVE_END, onPreserveEnd);
      revealObserver.disconnect();
      revealSeamRef.current = null;
      crossingRoot.removeEventListener(STILL_CROSSING_END, onCrossingClosedCapture, true);
      releaseInterior();
      smartScroll.dispose();
      smartScrollRef.current = null;
    };
    // `followBottom` is read once on mount — runtime changes to
    // the prop don't tear down + recreate SmartScroll. Consumers
    // that need to flip mid-life can do so via the imperative
    // handle (a follow-on if the need arises) or by remounting.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- SmartScroll installs once, per the note above
  }, []);

  // A data source swapped while the scroller is hidden takes the
  // remembered position with it: the memo and its anchor index address
  // rows that are no longer in the list, and applying them at the
  // reveal would land the reader somewhere in content they never
  // scrolled. Drop both, and only while hidden — a swap on a visible
  // scroller has no memo to spoil, and the live sample the anchor
  // writer keeps must survive it.
  React.useLayoutEffect(() => {
    if (revealSeamRef.current?.isHidden !== true) return;
    lastVisibleScrollRef.current = null;
    revealSeamRef.current.forget();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, [dataSource]);

  // ResizeObserver on the scroll container itself. Without this,
  // `viewportHeight` (read inline from `clientHeight` at render
  // time) only updates when something else triggers a re-render —
  // a card resize that grows the container leaves a too-tall
  // bottom spacer and an under-populated rendered window because
  // nothing notices the new viewport, so the list observes its own
  // scroll container.
  //
  // ResizeObserver coalesces multiple layout shifts in a frame
  // into one delivery, so calling `scrollTick` per fire is enough
  // — no extra rAF coalescing needed.
  React.useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (el === null) return;
    // Held by the motion gate, with the cell observer: the re-window it
    // runs waits for the land ([B05] of set-up-and-go-fixups).
    const observer = heldResizeObserver(() => {
      // A size a settled crossing's set-up already answered: the pin,
      // the restore and the re-window ran there, before the first frame,
      // and this delivery is that frame reporting the same box. Re-running
      // them would commit a frame into the motion for nothing. Read off a
      // layout the delivery has already flushed, so it forces nothing.
      const settled = settledSizeRef.current;
      settledSizeRef.current = null;
      answeredSizeRef.current = { w: el.clientWidth, h: el.clientHeight };
      if (
        settled !== null &&
        el.clientWidth === settled.w &&
        el.clientHeight === settled.h
      ) {
        return;
      }
      // **Synchronous bottom-pin.** Container resize changes the
      // absolute bottom position; pin synchronously so the bottom
      // region doesn't visibly drift mid-resize. Per-cell observers
      // fire AFTER this for cells whose intrinsic height changed
      // (text re-wrap, etc.), and the per-cell sync pin there snaps
      // to the updated bottom as each cell settles — together the
      // two paths keep the bottom region glued across the full
      // resize cascade. `maybePinToBottom` owns the gate.
      // Frozen during a batch load + settle (placement is the restore
      // path's; the falling edge pins once).
      if (!isScrollBatteryFrozen()) {
        smartScrollRef.current?.maybePinToBottom();
      }
      // Re-land a pending anchor against the geometry this delivery
      // reports. During a resize episode that is the whole point: the
      // frame's width tweens over several hundred milliseconds, content
      // re-wraps on every frame of it, and re-resolving here is what
      // keeps the anchored row visually still instead of snapping once
      // at the end. A no-op when no target is installed, which is the
      // steady state — and mutually exclusive with the pin above, since
      // a list following the bottom installs no episode target.
      smartScrollRef.current?.applyRestoreTarget();
      // Still request the async pin + re-window so the rendered
      // window catches any cells that newly fit / no longer fit
      // at the new container width. The post-commit pin write
      // is a no-op when the sync pin already landed scrollTop
      // at the bottom (pinToBottom is idempotent).
      pinRequestedRef.current = true;
      scrollTick();
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, [isScrollBatteryFrozen, scrollTick]);

  // Register the out-of-tree probe handle for this scroller, and
  // publish the displacement counter's floor. The attribute exists
  // from mount so `"0"` is a positive assertion — an absent
  // attribute would read the same as a clean run ([L06]).
  React.useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (el === null) return;
    el.setAttribute(
      "data-scroll-displacements",
      String(displacementCountRef.current),
    );
    const probe: ListViewProbe = {
      forceCommitClamp: () => {
        forceClampRef.current = true;
        scrollTick();
      },
      displacementCount: () => displacementCountRef.current,
      conservationEvents: () => conservationEventsRef.current.slice(),
      geometryRing: () => geometryRingRef.current.slice(),
      extentFloor: () => ({ ...extentFloorStateRef.current }),
      // `getRect` reads the reveal's OWN clamped index rather than the
      // one passed in, so an out-of-range probe call measures the row
      // the clamp actually chose.
      revealRow: (index: number): Promise<TugListRevealOutcome> =>
        new Promise<TugListRevealOutcome>((resolve) => {
          startRangeRevealRef.current(index, {
            getRect: () => {
              const live = rangeRevealRef.current;
              if (live === null) return null;
              return (
                cellElementMapRef.current
                  .get(live.index)
                  ?.getBoundingClientRect() ?? null
              );
            },
            onSettle: (outcome) => resolve(outcome),
            source: "list-view-probe",
          });
        }),
      // Same-moment read: ledger charge vs live rendered extent for
      // every mounted cell, right now. Complements the evict-time
      // records above, whose live figures are one commit old.
      auditLedger: (): LedgerAudit => {
        const scroller = scrollContainerRef.current;
        const gap = rowGapPxRef.current ?? 0;
        const rows: LedgerAuditRow[] = [];
        let mounted = 0;
        let worst = 0;
        if (scroller !== null) {
          const cells = scroller.querySelectorAll<HTMLElement>(
            "[data-tug-list-cell-index]",
          );
          for (const cell of cells) {
            const index = Number.parseInt(
              cell.getAttribute("data-tug-list-cell-index") ?? "",
              10,
            );
            if (Number.isNaN(index)) continue;
            mounted += 1;
            const live = cell.offsetHeight + gap;
            const ledger = heightIndexRef.current.get(index);
            const delta = ledger === undefined ? Number.NaN : ledger - live;
            if (ledger === undefined || Math.abs(delta) >= 0.5) {
              rows.push({
                index,
                kind: cell.getAttribute("data-tug-list-cell-kind") ?? "",
                ledger: ledger ?? null,
                live,
                delta: Number.isFinite(delta) ? delta : 0,
              });
            }
            if (Number.isFinite(delta)) {
              worst = Math.max(worst, Math.abs(delta));
            }
          }
        }
        return { gap, mounted, worst, rows };
      },
    };
    listViewProbeRegistry.set(el, probe);
    return () => {
      if (listViewProbeRegistry.get(el) === probe) {
        listViewProbeRegistry.delete(el);
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, [scrollTick]);
}
