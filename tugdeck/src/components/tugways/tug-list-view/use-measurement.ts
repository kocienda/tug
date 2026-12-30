/**
 * The list view's measurement: the layout effects that keep the height
 * ledger true to what the rows measure.
 *
 * A region of `TugListView`'s render function, moved here whole and called
 * where it stood. In effect order: the mount tick, the front-insert scroll
 * hold, the seed for rows that appear after the mount, the height
 * ledger's capture through `useComponentStatePreservation`, the cell
 * `ResizeObserver` (with the clear on a data-source swap), the width
 * invalidation that holds the reader's place across a width change, and
 * the row-gap watch. Hook and effect order is the entry's, because the
 * call sits where the region was.
 *
 * Laws:
 * - [L03] the observers install in `useLayoutEffect`, before paint.
 * - [L06] heights and scroll positions are written to the DOM, never to state.
 * - [L23] the height ledger is captured and seeded across a reload.
 */

import React from "react";
import { heldResizeObserver } from "@/lib/gesture-scope";
import type { VisibleScrollSample } from "@/lib/list-view-reveal";
import { enhancementsIn } from "@/lib/markdown/pending-enhancements";
import { registerOwedReflow } from "@/lib/owed-reflow";
import { pageZoomStore } from "@/lib/page-zoom-store";
import type { CapturedElementAnchor } from "@/lib/resize-episode";
import type { SmartScroll } from "@/lib/smart-scroll";

import { useComponentStatePreservation } from "../use-component-state-preservation";
import type { HeightIndex } from "./list-view-height-index";
import {
  capturePersistedHeights,
  carryPersistedHeights,
  heightSamplesMatch,
  type HeightSample,
  type PersistedHeightLedger,
} from "./list-view-height-persist";
import { prependScrollAdjustment } from "./list-view-prepend";
import { classifyWidthSettle, type HeldWindow } from "./list-view-window";
import {
  WIDTH_INVALIDATION_SETTLE_MS,
  type RangeRevealState,
  type ReflowAnchor,
} from "./constants";
import { CV_SKIPPED_ATTRIBUTE, onCellContentVisibilityChange } from "./helpers";
import type { TugListViewDataSource } from "./types";

export interface ListViewMeasurementInputs {
  advanceRangeRevealRef: React.RefObject<() => void>;
  cellElementMapRef: React.RefObject<Map<number, HTMLDivElement>>;
  dataSource: TugListViewDataSource;
  evictModeEnabled: boolean;
  firstRowId: string | null;
  followBottomEffective: boolean;
  heightIndexRef: React.RefObject<HeightIndex>;
  heightLedgerEnabled: boolean;
  heightLedgerKey: string | undefined;
  held: HeldWindow | null;
  heldPrependRef: React.RefObject<number>;
  inline: boolean | undefined;
  installDrainHoldRef: React.RefObject<
    (
      anchor: ReflowAnchor | null,
      options: { release: "drain-end" | "tail" },
    ) => void
  >;
  isScrollBatteryFrozen: () => boolean;
  itemCount: number;
  lastVisibleScrollRef: React.RefObject<
    | (VisibleScrollSample & {
        anchorIndex: number;
        anchorRowOffset: number;
        element: CapturedElementAnchor | null;
      })
    | null
  >;
  ledgerWidthRef: React.RefObject<number>;
  listWindowElRef: React.RefObject<HTMLDivElement | null>;
  liveExtentsRef: React.RefObject<Map<number, { live: number; kind: string }>>;
  observerRef: React.RefObject<ResizeObserver | null>;
  offscreenSkip: boolean;
  offscreenSkipRef: React.RefObject<boolean>;
  pendingFlushRef: React.RefObject<number | null>;
  pendingPrependRef: React.RefObject<{
    added: number;
    oldScrollHeight: number;
    oldScrollTop: number;
  } | null>;
  persistedHeights: PersistedHeightLedger | undefined;
  pinRequestedRef: React.RefObject<boolean>;
  prevDataSourceForClearRef: React.RefObject<TugListViewDataSource | null>;
  prevFirstIdRef: React.RefObject<string | null>;
  prevPrependCountRef: React.RefObject<number>;
  rangeRevealRef: React.RefObject<RangeRevealState | null>;
  releaseSettleIfArmed: () => void;
  renderedItemCount: number;
  rowGapPxRef: React.RefObject<number | null>;
  rowLayoutKey: string | undefined;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  scrollTick: () => void;
  seedHeightsFromRecord: (record: PersistedHeightLedger, count: number) => boolean;
  smartScrollRef: React.RefObject<SmartScroll | null>;
  syncRowGap: () => boolean;
  uncheckedSeedsRef: React.RefObject<{ sample: HeightSample; indices: number[] }[]>;
}

/** Take back a cell's offscreen-skip stamp: it is laid out in full until it is measured again. */
function clearSkipStamp(el: HTMLElement): void {
  el.removeAttribute("data-cv-ready");
  el.style.removeProperty("contain-intrinsic-size");
  // The relevance mark goes with the readiness mark it was earned
  // under: with `content-visibility: auto` no longer applying, the
  // engine will fire nothing more for this cell, and a stale
  // `data-cv-skipped` left behind would hide a rendered cell the
  // next time a settle armed.
  el.removeAttribute(CV_SKIPPED_ATTRIBUTE);
  el.removeEventListener("contentvisibilityautostatechange", onCellContentVisibilityChange);
}

export function useListViewMeasurement(inputs: ListViewMeasurementInputs): void {
  const {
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
  } = inputs;

  // Mount-tick: after the first commit attaches the scroll-container
  // ref, force a rerender so the window math reads a real
  // `clientHeight`. Without this, `viewportHeight` stays 0 until
  // some other event (scroll, data source tick) triggers a render.
  //
  // Also seeds the initial pin request when `followBottom === true`
  // so a freshly-mounted list view with items already in the data
  // source pins to the bottom on first paint without waiting for a
  // ResizeObserver fire (which is critical for tests, where
  // `ResizeObserver` is a no-op stub, and useful in production where
  // it tightens the cold-mount paint to a single committed pin).
  React.useLayoutEffect(() => {
    if (followBottomEffective) {
      pinRequestedRef.current = true;
    }
    // Resolve the row gap once the window element exists — every ledger
    // entry is measured against it.
    syncRowGap();
    scrollTick();
    // `followBottom` is read once at mount; runtime changes are not
    // tracked (matches the SmartScroll-install effect's pattern).
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `followBottom` is read once at mount, per the note above
  }, []);

  // Front-insert scroll-hold ([L23], [L06], [L22]). Runs after every
  // commit; updates the prepend trackers and, when render captured a
  // pending prepend, applies the compensation now that the older rows
  // are in the DOM:
  //   1. shift the height index by the inserted count so each existing
  //      row keeps its measured height at its new index ([L22]);
  //   2. hold the viewport by the real `scrollHeight` delta so the
  //      content the user was reading stays under the same Y — a DOM
  //      `scrollTop` write, not React state ([L06]).
  // `scrollTick` re-windows against the shifted heights. Dormant on an
  // append (no pending capture), so steady-state growth is untouched.
  //
  // A held commit moves neither tracker: the rows it left out are still to
  // be classified, by the unheld commit that renders them.
  React.useLayoutEffect(() => {
    if (held !== null) return;
    const pending = pendingPrependRef.current;
    prevFirstIdRef.current = firstRowId;
    prevPrependCountRef.current = itemCount;
    if (pending === null) return;
    pendingPrependRef.current = null;
    const el = scrollContainerRef.current;
    if (el === null) return;
    heightIndexRef.current.shift(pending.added);
    for (const group of uncheckedSeedsRef.current) {
      group.indices = group.indices.map((i) => i + pending.added);
    }
    // The conservation probe's live-extent map is keyed by index and
    // just went stale by `added`. Clearing skips one commit's
    // comparison rather than diffing rows against the wrong indices.
    liveExtentsRef.current.clear();
    el.scrollTop = prependScrollAdjustment(
      pending.oldScrollHeight,
      el.scrollHeight,
      pending.oldScrollTop,
    );
    // Declare the direct write. This bypasses SmartScroll, so
    // without this the displacement bracket below — which runs later
    // in the same commit — would find the scroller somewhere its
    // baseline does not explain and read a legitimate compensation
    // as a clamp.
    smartScrollRef.current?.noteExternalWrite();
    // The prepended rows stand in the top spacer at an estimate until
    // they drain, and each that resolves above a reader moves the
    // reader's line. A reader not following is held through the drain.
    if (evictModeEnabled && heightIndexRef.current.pendingCount(pending.added) > 0) {
      installDrainHoldRef.current(null, { release: "drain-end" });
    }
    scrollTick();
  });

  // Persisted heights for rows that appear after the mount: a replay
  // landing turn by turn, a load-previous page. Runs after the
  // front-insert effect, so a prepend's shift has already moved the
  // ledger and the seed lands each height on its row's new index. A
  // held commit seeds nothing: the rows it left out are seeded by the
  // unheld commit that renders them. A seed re-windows, since this
  // commit's window was cut against estimates for those rows.
  //
  // Keyed on the last row's persistent id as well as the count and the
  // first row: a turn's rows are counted when it opens, while they have
  // no persistent id yet, and take one when it commits, with the count
  // unchanged.
  const lastPersistentId =
    heightLedgerEnabled && renderedItemCount > 0
      ? (dataSource.persistentIdForIndex?.(renderedItemCount - 1) ?? null)
      : null;
  React.useLayoutEffect(() => {
    if (held !== null || persistedHeights === undefined) return;
    if (seedHeightsFromRecord(persistedHeights, renderedItemCount)) scrollTick();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the rows rendered, the first row and the last row's id; the helper reads refs
  }, [renderedItemCount, firstRowId, lastPersistentId, persistedHeights]);

  // Capture the ledger at the card's capture moments: every height that
  // holds at the width the ledger was measured at, by persistent id. A
  // list that has never had a box has no width to record its heights
  // under, so it hands back what it was given. The record it mounted with
  // carries forward for rows it has not been given, so a capture taken
  // before a replay lands keeps their heights.
  useComponentStatePreservation<PersistedHeightLedger | undefined>({
    componentStatePreservationKey: heightLedgerEnabled ? heightLedgerKey : undefined,
    captureState: () => {
      const gap = rowGapPxRef.current;
      if (ledgerWidthRef.current === 0 || gap === null) return persistedHeights;
      const index = heightIndexRef.current;
      // Under a held prepend the ledger is not yet shifted while the data
      // is: read each row where the ledger has it, as the cell observer does.
      const held = heldPrependRef.current;
      return carryPersistedHeights(
        capturePersistedHeights(
          (i) => (i >= held && index.isFresh(i - held) ? index.get(i - held) : undefined),
          dataSource.numberOfItems(),
          (i) => dataSource.persistentIdForIndex?.(i) ?? null,
          { width: ledgerWidthRef.current, zoomFactor: pageZoomStore.getFactor(), rowGap: gap },
        ),
        persistedHeights,
      );
    },
  });

  // Install the `ResizeObserver` once per list-view instance.
  // Created in `useLayoutEffect` ([L03]) so the constructor runs
  // synchronously after commit, and any cell ref callback that
  // fires during the same commit sees `observerRef.current`
  // populated and observes itself.
  //
  // Re-runs when `dataSource` identity changes (rare). On a genuine
  // SWAP the height index is cleared first — the old source's
  // per-index measurements are invalid for the new source (a cell
  // at index 5 in the new source would otherwise inherit the old
  // index-5 measurement until `ResizeObserver` reported the real
  // height).
  //
  // The clear is gated on an ACTUAL dataSource change, NOT on every
  // effect run. Clearing on a mere effect re-run would drop the
  // measured geometry the live `HeightIndex` accumulated for the
  // current source. Gating on `prev !== dataSource` (rather than a
  // run-counter) is also correct under React StrictMode's
  // mount/unmount/mount double-invoke — the second invoke sees an
  // unchanged dataSource and skips the clear.
  // True while a width change awaits its settle-debounced
  // invalidation (the width observer below). While up, the cell
  // ResizeObserver writes nothing — no ledger entries, no
  // `contain-intrinsic-size` stamps. Without the freeze the pending
  // window is stale and *drifting*: mounted rows re-measure at the
  // new width while unmounted rows keep old-width entries, so the
  // spacer sums — and `scrollHeight` — move continuously under the
  // user for the whole drag. Frozen, the geometry is uniformly
  // old-width and motionless until the settle marks it stale and
  // drains it; nothing is lost, because the settle re-observes the
  // mounted cells and the drain re-measures the rest.
  const widthSettlePendingRef = React.useRef(false);
  // Where the reader was when a width burst began: the element under the
  // scrollport top and its delta, with the row and the offset into it as
  // the fallback once that element has left the list, as the last commit
  // before the width moved sampled them (`lastVisibleScrollRef`). A row is
  // a whole turn, often screens tall, and an offset into it is exactly
  // what a re-wrap invalidates; the element reads the same after it. No
  // commit lands between the reflow's layout and the width observer's
  // delivery, and
  // the cell observer may already have written new-width heights by
  // then, so the sample is the one pre-reflow reading there is. A reflow
  // that arrives with no resize episode open holds the reader here
  // through its drain — by the time the settle runs, the mounted rows
  // have re-wrapped, so an anchor taken then would hold the place the
  // reflow moved them to.
  const reflowAnchorRef = React.useRef<ReflowAnchor | null>(null);

  React.useLayoutEffect(() => {
    if (
      prevDataSourceForClearRef.current !== null &&
      prevDataSourceForClearRef.current !== dataSource
    ) {
      heightIndexRef.current.clear();
      liveExtentsRef.current.clear();
      uncheckedSeedsRef.current = [];
    }
    prevDataSourceForClearRef.current = dataSource;
    // Held by the motion gate: a frame whose width grows re-flows every
    // row, and the re-measure would otherwise cascade a pin, a re-window
    // and a commit through the motion's frames. The set-up's own wave is
    // delivered before the gate closes; what follows waits for the land
    // ([B05] of set-up-and-go-fixups).
    const observer = heldResizeObserver((entries) => {
      // A scroller with no rendered box — `display: none`, the state
      // every inactive card tab sits in — reports EVERY observed cell
      // at 0×0. Writing those zeros into the ledger poisons eviction's
      // spacer geometry: spacer sums collapse by the true height of
      // every "measured-at-zero" row, `scrollHeight` lies, and the
      // scroll position snaps and judders until each poisoned row
      // happens to remount and re-measure. No measurement taken while
      // the scroller has no box is meaningful, so skip the delivery
      // wholesale; re-showing the card resizes every cell 0 → real,
      // which re-fires this observer with honest values.
      const scroller = scrollContainerRef.current;
      if (scroller === null || scroller.offsetWidth === 0) {
        // Hidden settle release. The freeze exists to protect the
        // scroll battery's forced layouts during a batch settle — but
        // a scroller with no box has no layouts to protect, and
        // without a release here a restore that completes behind a
        // hidden tab would hold `batchLoading` (and the card's save
        // gate) up until the tab is next shown. These zero-box
        // deliveries ARE the batch's settle as far as a hidden card
        // can have one, so release the handshake and let the consumer
        // stand down. Nothing is measured from this delivery — the
        // zeros stay out of the ledger — and reveal follows the held-
        // range path below: the 0→real resize refires this observer
        // with honest values, and the rows left unmeasured drain
        // through measure segments after the reveal.
        releaseSettleIfArmed();
        return;
      }
      // Width-settle freeze: a width change is mid-debounce, so
      // these deliveries are new-width measurements the settle wipe
      // will discard — writing them now would mix widths in the
      // ledger and drift the spacer sums under the user. Skip the
      // delivery wholesale, same shape as the zero-box guard above.
      if (widthSettlePendingRef.current) return;
      // Fold any row-gap change into the ledger before this burst's
      // entries are written against it; a fold also re-windows below.
      const gapChanged = syncRowGap();
      const total = dataSource.numberOfItems();
      let anyChanged = gapChanged;
      const heightIndex = heightIndexRef.current;
      for (const entry of entries) {
        const target = entry.target as HTMLElement;
        const indexAttr = target.getAttribute("data-tug-list-cell-index");
        if (indexAttr === null) continue;
        const index = Number.parseInt(indexAttr, 10);
        // A delivery for the reveal's own cell is the measurement its
        // placement was waiting for — recorded before the no-op height
        // gate below, because "this cell has been measured since it
        // mounted" is true of a delivery that reports an unchanged
        // height just as much as of one that reports a new one.
        {
          const live = rangeRevealRef.current;
          if (live !== null && live.index === index) {
            live.measuredSinceMount = true;
          }
        }
        if (Number.isNaN(index) || index < 0 || index >= total) {
          // Stale entry — the cell unmounted or the data source
          // shrank below this index between observation and
          // callback. Drop quietly; the height index doesn't carry
          // entries for indices that don't exist.
          continue;
        }
        // A cell mounted by a held commit carries its live index, but the
        // ledger is not shifted for rows prepended under the hold until
        // the unheld commit after it: write where the ledger has the row.
        const ledgerIndex = index - heldPrependRef.current;
        if (ledgerIndex < 0) continue;
        const newHeight = entry.contentRect.height;
        // Ledger entries are outer extents (height + row gap); the cv
        // stamp below is the raw measured height.
        const newOuterHeight = newHeight + (rowGapPxRef.current ?? 0);
        const currentHeight = heightIndex.get(ledgerIndex);
        const heightChanged =
          currentHeight === undefined ||
          Math.abs(currentHeight - newOuterHeight) >= 0.5;

        // A row with a figure still to be drawn has not reached its height:
        // the engine that draws it loads lazily, and its placeholder is
        // much shorter. The height is held as stale, so the measure segment
        // keeps the row mounted until it is measured drawn, and the row
        // earns no stamp, which off screen would hold it at the
        // placeholder's height whatever landed in it. It is observed again
        // once drawn, since a figure as tall as its placeholder resizes
        // nothing.
        const undrawn = enhancementsIn(target);
        if (undrawn.length > 0) {
          clearSkipStamp(target);
          void Promise.allSettled(undrawn).then(() => {
            if (observerRef.current !== observer || cellElementMapRef.current.get(index) !== target) return;
            observer.unobserve(target);
            observer.observe(target);
          });
          if (heightChanged) {
            heightIndex.set(ledgerIndex, newOuterHeight);
            anyChanged = true;
          }
          heightIndex.markStale(ledgerIndex);
          continue;
        }

        // Offscreen-skip stamping: the exact measured height just
        // delivered becomes the cell's `contain-intrinsic-size`, and
        // the `data-cv-ready` mark lets the CSS apply
        // `content-visibility: auto`. Stamped only from a REAL
        // measurement — never an estimate — so a skipped cell
        // occupies precisely its last rendered pixels. Style writes
        // here don't change the cell's current layout size (the
        // intrinsic size only applies while skipped), so this cannot
        // re-trigger the observer.
        //
        // Stamping runs BEFORE the no-op height gate below: after a
        // width invalidation strips every stamp, cells whose height
        // is unchanged at the new width (short one-line rows) still
        // fire this observer and must re-earn their stamp, or they'd
        // silently drop out of offscreen-skip forever.
        if (
          offscreenSkipRef.current &&
          (heightChanged || !target.hasAttribute("data-cv-ready"))
        ) {
          target.style.setProperty(
            "contain-intrinsic-size",
            `auto ${newHeight}px`,
          );
          if (!target.hasAttribute("data-cv-ready")) {
            target.setAttribute("data-cv-ready", "");
          }
          // The relevance mark rides with the readiness mark ([B07]). The
          // listener is idempotent by function identity, so this runs on
          // every qualifying delivery and installs once; a cell that has
          // never been skipped carries no `data-cv-skipped` and lands on
          // the settle rule's `visible` arm, which is also where the tail
          // cell's existing opt-out lands.
          target.addEventListener(
            "contentvisibilityautostatechange",
            onCellContentVisibilityChange,
          );
        }

        // Skip no-op updates — sub-pixel ResizeObserver noise
        // shouldn't force a re-window. A stale row is the exception: a
        // delivery is the re-measure its drain was waiting for, so it
        // always writes and always counts as a change, whatever the
        // delta. A row whose height survived the reflow would otherwise
        // stay stale, the measure segment would never move past it, and
        // with nothing changed no tick would advance the drain.
        if (!heightChanged && heightIndex.isFresh(ledgerIndex)) {
          continue;
        }
        heightIndex.set(ledgerIndex, newOuterHeight);
        anyChanged = true;
      }
      if (anyChanged) {
        // **Synchronous bottom-pin.** The `ResizeObserver` callback
        // fires after layout but BEFORE the browser's next paint
        // (it is part of the same animation frame's "deliver
        // resize-observer notifications" step). Pinning here lands
        // in the SAME paint that shows the new cell heights, so the
        // user never sees the bottom region drift upward as
        // `scrollHeight` grows.
        //
        // Without this write, the rAF deferral below scheduled
        // the pin one or two frames later — long enough for the
        // browser to paint with the stale `scrollTop` (cells at
        // new heights, scrollbar at old position → bottom region
        // visibly slides out of view), then paint again with the
        // pin applied (scrollbar snaps back). That drift-and-snap
        // was the "flashing" of the bottom region.
        //
        // `maybePinToBottom` owns the follow-bottom + not-user-
        // scrolling gate and is idempotent, so a call that passes
        // the gate but finds scrollTop already at the bottom is a
        // cheap no-op.
        //
        // Frozen during a batch load + settle: the batch settles many
        // cells at once, so pinning per ResizeObserver delivery would
        // force a full-transcript layout repeatedly. Placement lands
        // once on the freeze's falling edge (the pin effect below).
        if (!isScrollBatteryFrozen()) {
          smartScrollRef.current?.maybePinToBottom();
        }

        // Still schedule the rAF flush so the list-view re-windows
        // against the updated height index. The post-commit pin
        // re-asserts the bottom on commit; the synchronous write
        // above already eliminated the visible drift — the
        // post-commit pin is the canonical pin write (and a no-op
        // on the steady-state case where the sync write already
        // landed scrollTop at the bottom).
        if (pendingFlushRef.current === null) {
          pendingFlushRef.current = requestAnimationFrame(() => {
            pendingFlushRef.current = null;
            // A measured cell height changed → request a pin so
            // the post-commit pin effect re-asserts the bottom on
            // the next commit. Without this, the signal-gated pin
            // effect would bail out (no request) and a streaming
            // cell that grew its content would leave the user
            // above the bottom.
            pinRequestedRef.current = true;
            scrollTick();
          });
        }
      }

      // [L04] settle handshake. This ResizeObserver delivery means the
      // batch's cells have been measured — the post-load layout has
      // settled. Release the freeze so the consumer that raised
      // `batchLoading` can stand down; the pin + anchor-writer then
      // resume and place the bottom / serialize the anchor once.
      // One-shot per batch (re-armed on each rising edge); only while
      // a batch is actually frozen, so live streaming never fires it.
      releaseSettleIfArmed();
      // Heights just moved, so the reveal's rect may have moved with
      // them. Runs after the pin above, on the geometry this delivery
      // produced rather than the one it replaced.
      advanceRangeRevealRef.current();
    });
    observerRef.current = observer;
    // Observe any cells already in the cellElementMap (mounted
    // before the observer was created on this same commit). React
    // ref callbacks ran during commit, populating the map; this
    // effect runs after them, so we sweep up to ensure observation.
    for (const el of cellElementMapRef.current.values()) {
      observer.observe(el);
    }
    return () => {
      if (pendingFlushRef.current !== null) {
        cancelAnimationFrame(pendingFlushRef.current);
        pendingFlushRef.current = null;
      }
      observer.disconnect();
      observerRef.current = null;
    };
    // dataSource is referenced inside the callback for itemCount
    // bounds — re-running the effect on dataSource identity change
    // installs a fresh observer that sees the new bound. This is
    // rare (dataSource is usually stable for a card's lifetime).
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, [dataSource, releaseSettleIfArmed, syncRowGap, scrollTick, isScrollBatteryFrozen]);

  // Every row's height is in doubt: drain rather than wipe. Every height
  // stays as a stale stand-in, the mounted cells are re-observed so they
  // re-deliver, and each commit after this one mounts one capped measure
  // segment of stale rows until none is left. `anchor` is the reader's
  // place, sampled before the rows moved.
  const remeasureEveryRow = (anchor: ReflowAnchor | null): void => {
    if (offscreenSkip) {
      for (const el of cellElementMapRef.current.values()) clearSkipStamp(el);
    }
    if (!evictModeEnabled) return;
    heightIndexRef.current.markAllStale();
    liveExtentsRef.current.clear();
    const cellObserver = observerRef.current;
    if (cellObserver !== null) {
      for (const el of cellElementMapRef.current.values()) {
        cellObserver.unobserve(el);
        cellObserver.observe(el);
      }
    }
    installDrainHoldRef.current(anchor, { release: "drain-end" });
    scrollTick();
  };

  // A setting that changes how tall rows are (`rowLayoutKey`). It arrives as
  // a commit and not as a resize, so there is no settle to wait for.
  const measuredLayoutKeyRef = React.useRef(rowLayoutKey);
  React.useLayoutEffect(() => {
    if (measuredLayoutKeyRef.current === rowLayoutKey) return;
    measuredLayoutKeyRef.current = rowLayoutKey;
    const sample = lastVisibleScrollRef.current;
    remeasureEveryRow(
      sample === null
        ? null
        : { element: sample.element, index: sample.anchorIndex, rowOffset: sample.anchorRowOffset },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs for a new key alone; the helper reads refs and this render's modes
  }, [rowLayoutKey]);

  // Offscreen-skip width invalidation: a remembered
  // `contain-intrinsic-size` is exact only for the width it was
  // measured at — text reflows when the container narrows or widens.
  // On a real width change every cell drops its stamp (falling back
  // to full rendering, one heavyweight relayout on a rare user
  // gesture), re-measures through the cell ResizeObserver above, and
  // re-arms with fresh exact heights. Height-only changes (content
  // growth, other cards resizing the deck vertically) don't touch
  // the stamps.
  //
  // Under `evictOffscreen` the same width change invalidates the
  // measured-height ledger, for the same reason and with more at
  // stake: those heights are standing in for rows that are not in the
  // DOM, so a stale one is a wrong scroll position rather than a
  // wrong skip size. The ledger is not wiped, though: wiping it left
  // nothing outside the window measured, so the next commit mounted
  // every row, and a whale transcript fully mounted is a stall of
  // seconds. Instead every height is marked stale and stands in for
  // its row while the drain re-measures the stale rows a capped
  // measure segment per commit (`resolveEvictSegments`); the geometry
  // is exact again when the drain ends. A font-scale change reaches
  // here the same way.
  //
  // A View › Zoom step does not (`classifyWidthSettle`). The deck root
  // is resized to the window ÷ the factor, so a viewport-sized card's
  // layout width moves with every step, and treating that as a reflow
  // would drain every transcript on the deck at once (and, before the
  // drain, mounted each one whole: the multi-second freeze a zoom step
  // used to cost). A settle
  // whose width moved together with the zoom factor keeps the ledger
  // and the stamps; the mounted cells are re-observed so they re-deliver
  // the heights the freeze dropped, and an offscreen row's height
  // refreshes when it next mounts, a restore target holding the reader's
  // place if it moved (`release: "tail"` — a rescale drains nothing, so
  // the hold rides the settle tail and lets go). The key is the store's
  // factor, never `devicePixelRatio`, which a transform leaves where it
  // was.
  //
  // The reader's place is held across all of that by a restore target
  // — WebKit has no scroll anchoring to do it — which is a resolver
  // rather than a pixel for exactly this reason: it re-reads the height
  // index every heartbeat, so it tracks the anchor as the drain's
  // measurements land above it. A resize episode installs one
  // (`onPreserveBegin`); a reflow with no episode open (a fold or split
  // settle, a rail, a sidebar fit, a direct width write) has the settle
  // install the same resolver itself. Either way the target is released
  // at drain end plus the settle tail, not before. The two are halves of
  // one gesture — this effect makes the geometry right, the target keeps
  // the user where they were while it happens.
  React.useLayoutEffect(() => {
    if (!(inline === true && (offscreenSkip || evictModeEnabled))) return;
    const scroller = scrollContainerRef.current;
    if (scroller === null) return;
    let lastWidth = scroller.clientWidth;
    let lastZoomFactor = pageZoomStore.getFactor();
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    // Persisted heights seeded with no width to check them against are
    // checked here, the first time there is one: at this setup for a
    // scroller that has a box, or at the first box of one that mounted
    // hidden. (The observer's first delivery at an unchanged width
    // returns early, so it cannot be the check.) A sample that does not
    // match marks exactly the seeded rows stale, holds the reader
    // through their drain, and re-windows.
    const checkSeededHeights = (width: number): void => {
      ledgerWidthRef.current = width;
      const groups = uncheckedSeedsRef.current;
      if (groups.length === 0) return;
      uncheckedSeedsRef.current = [];
      syncRowGap();
      const live: HeightSample = {
        width,
        zoomFactor: pageZoomStore.getFactor(),
        rowGap: rowGapPxRef.current ?? 0,
      };
      let marked = false;
      for (const { sample, indices } of groups) {
        if (heightSamplesMatch(sample, live)) continue;
        for (const i of indices) heightIndexRef.current.markStale(i);
        marked = true;
      }
      if (!marked) return;
      installDrainHoldRef.current(null, { release: "drain-end" });
      scrollTick();
    };
    if (lastWidth > 0) checkSeededHeights(lastWidth);
    // The invalidation body runs once, at settle — not per observer
    // fire. During the pending window the cell observer is frozen
    // (see `widthSettlePendingRef`), so the ledger holds uniformly
    // old-width geometry throughout a drag, coverage stays true,
    // eviction keeps running, and the one invalidation here starts
    // the drain that restores exactness — one drain per resize
    // gesture instead of one per tick.
    const runInvalidation = (): void => {
      settleTimer = null;
      widthSettlePendingRef.current = false;
      const width = scroller.clientWidth;
      // Hidden mid-settle (`display: none` landed during the
      // debounce): no meaningful layout to wipe against, and
      // `lastWidth` must survive so a re-show at the old width
      // stays a no-op. The re-show at a *changed* width
      // re-qualifies against the old baseline below.
      if (width === 0) return;
      const kind = classifyWidthSettle(
        { width: lastWidth, zoomFactor: lastZoomFactor },
        { width, zoomFactor: pageZoomStore.getFactor() },
      );
      lastWidth = width;
      lastZoomFactor = pageZoomStore.getFactor();
      ledgerWidthRef.current = width;
      // A width change can carry a layout/density change with it; re-read
      // the gap before the re-measure repopulates the ledger against it.
      syncRowGap();
      // Only a reflow invalidates. A rescale keeps every measurement, and
      // a width that came back to its baseline inside the debounce never
      // moved one; either way the freeze dropped the mounted cells'
      // deliveries, so re-observing them is what re-delivers the heights
      // (an observe always delivers once).
      if (kind !== "reflowed") {
        const cellObserver = observerRef.current;
        if (cellObserver !== null) {
          for (const el of cellElementMapRef.current.values()) {
            cellObserver.unobserve(el);
            cellObserver.observe(el);
          }
        }
        // A rescale moves every row's pixel height with the factor, and
        // WebKit has no scroll anchoring: hold the reader on the line the
        // burst sampled until the re-observed heights have landed.
        if (kind === "rescaled") {
          installDrainHoldRef.current(reflowAnchorRef.current, { release: "tail" });
        }
        return;
      }
      remeasureEveryRow(reflowAnchorRef.current);
    };
    // Held by the motion gate, with the cell observer ([B05] of
    // set-up-and-go-fixups): a width the set-up settled re-windows once,
    // there, and nothing mid-motion.
    const widthObserver = heldResizeObserver(() => {
      const width = scroller.clientWidth;
      // Width 0 is a hidden scroller (`display: none` — an inactive
      // card tab), not a width change. Skip WITHOUT updating
      // `lastWidth`: re-showing the card at its old width is then a
      // no-op and the measured ledger survives the tab switch intact.
      // A pane resized while the card was hidden re-shows at a width
      // that differs from `lastWidth`, which invalidates below as a
      // real width change should.
      if (width === 0) return;
      // The mirror case: a list that MOUNTED hidden baselines at 0.
      // Its first box is a reveal, not a resize — every ledger entry
      // that exists was measured at this width (the zero-box guard
      // kept boxless deliveries out), so adopt the baseline silently.
      // Invalidating here would wipe heights the reveal burst just
      // measured, and with no cell box changing afterwards nothing
      // would re-measure them: coverage would fail on every commit
      // and eviction could never arm.
      if (lastWidth === 0) {
        lastWidth = width;
        lastZoomFactor = pageZoomStore.getFactor();
        checkSeededHeights(width);
        return;
      }
      // Compared against the settled baseline, not the previous
      // fire — intermediate widths keep restarting the timer until
      // the gesture rests.
      if (Math.abs(width - lastWidth) < 0.5) return;
      if (!widthSettlePendingRef.current) {
        const sample = lastVisibleScrollRef.current;
        reflowAnchorRef.current =
          sample === null
            ? null
            : {
                element: sample.element,
                index: sample.anchorIndex,
                rowOffset: sample.anchorRowOffset,
              };
      }
      widthSettlePendingRef.current = true;
      if (settleTimer !== null) clearTimeout(settleTimer);
      settleTimer = setTimeout(
        runInvalidation,
        WIDTH_INVALIDATION_SETTLE_MS,
      );
    });
    widthObserver.observe(scroller);
    // A crossing solve asks for the debounced answer now — its resize is
    // one step, not a drag — and counts the page laid out only once no
    // stale height is left to drain (`lib/owed-reflow.ts`).
    const releaseOwed = registerOwedReflow({
      flush: () => {
        if (settleTimer === null) return;
        clearTimeout(settleTimer);
        runInvalidation();
      },
      owed: () => settleTimer !== null || heightIndexRef.current.staleCount() > 0,
    });
    return () => {
      releaseOwed();
      widthObserver.disconnect();
      if (settleTimer !== null) {
        clearTimeout(settleTimer);
        settleTimer = null;
      }
      widthSettlePendingRef.current = false;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, [inline, offscreenSkip, evictModeEnabled, syncRowGap, scrollTick]);

  // Row-gap watch. The ledger folds the flex row-gap into every entry,
  // and the gap can change without any cell resizing — the session
  // card's per-card response settings land as an inline custom
  // property after mount, a density or theme change can move it any
  // time. No cell ResizeObserver fires for that (cell boxes are
  // unchanged), but the WINDOW element's height moves by n·delta, so
  // observing it catches the change; `syncRowGap` rebases the ledger
  // by the delta and the tick re-windows the spacers against it.
  React.useLayoutEffect(() => {
    const winEl = listWindowElRef.current;
    if (winEl === null) return;
    const gapObserver = heldResizeObserver(() => {
      // Hidden (display:none tab): no meaningful layout to sync against.
      if (winEl.offsetWidth === 0) return;
      if (syncRowGap()) scrollTick();
    });
    gapObserver.observe(winEl);
    return () => gapObserver.disconnect();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, [syncRowGap, scrollTick]);
}
