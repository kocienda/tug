/**
 * useTabOverflow — what a horizontal tab strip does when its tabs do not fit.
 *
 * One hook for every horizontal strip: the pane's tab bar and `TugTabs`.
 * Its tabs are the strip's `.tug-tabs-tab` elements, each naming its id
 * through the caller's `idOf`. When they do not fit, inactive tabs with an
 * icon first collapse to the icon alone (`data-overflow="collapsed"`); when
 * that is not enough, tabs from the right leave the strip
 * (`data-overflow="hidden"`) and the hook returns their ids, so the strip can
 * draw a "+N" menu that reaches them. The active tab always stays at full
 * width.
 *
 * A ResizeObserver on the strip re-measures on every resize, and the layout
 * effect re-measures when the tab count, the active tab or `remeasureKey`
 * (the caller's serialised labels) changes. Measurements are synchronous
 * reads; the `data-overflow` writes are deferred to the next frame, so the
 * observer never loops. The per-tab collapse is DOM only [L06]; only the set
 * of hidden ids is React state, because it decides whether the menu renders
 * and what it lists [D02].
 *
 * The measuring reads `.tug-tabs-overflow-btn` for the menu's trigger when
 * it is drawn, and `.tug-tab-add` for the pane bar's add button when there
 * is one.
 *
 * Laws: [L03] measure in a layout effect; [L06] appearance through DOM
 * attributes. Decisions: [D01] DOM widths with a fixed icon-only width,
 * [D02] the overflow state split across the appearance and structural zones.
 */

import type React from "react";
import { useLayoutEffect, useRef, useState } from "react";
import { layoutRectOf } from "@/lib/page-zoom-store";
import {
  computeOverflow,
  ICON_ONLY_TAB_WIDTH,
  OVERFLOW_BUTTON_WIDTH,
  type TabMeasurement,
} from "@/tab-overflow";

/** How far a strip has gone to fit its tabs. */
export type TabOverflowStage = "none" | "collapsed" | "overflow";

export interface TabOverflowOptions {
  /** The strip's tab ids, in strip order. */
  ids: readonly string[];
  /** The active tab's id; it is never collapsed or hidden. */
  activeId: string;
  /** The id a tab element carries. */
  idOf: (el: Element) => string;
  /**
   * A string that changes whenever a tab's width may have changed without a
   * resize — the serialised labels.
   */
  remeasureKey?: string;
  /** When false, the hook clears every mark and measures nothing. Defaults to true. */
  enabled?: boolean;
  /** When it answers true, a measurement is skipped (the pane bar mid-drag). */
  isPaused?: () => boolean;
  /** Called when the stage or the count of hidden tabs changes. */
  onOverflowChange?: (stage: TabOverflowStage, overflowCount: number) => void;
}

const TAB_SELECTOR = ".tug-tabs-tab";

/**
 * Mark a strip's tabs to fit, and return the ids of the tabs it hid.
 */
export function useTabOverflow(
  barRef: React.RefObject<HTMLElement | null>,
  {
    ids,
    activeId,
    idOf,
    remeasureKey = "",
    enabled = true,
    isPaused,
    onOverflowChange,
  }: TabOverflowOptions,
): { overflowIds: readonly string[] } {
  // Structural zone: decides whether the menu renders and what it lists. [D02]
  const [overflowIds, setOverflowIds] = useState<readonly string[]>([]);

  // The last hidden set and stage, so state moves and the callback fires only
  // on a change. The stage is tracked apart because "none" → "collapsed"
  // hides nothing, and the callback still has to hear it.
  const lastOverflowKeyRef = useRef("");
  const lastStageRef = useRef<TabOverflowStage>("none");

  // Latest callbacks, read from the frame callback without re-running the effect.
  const onOverflowChangeRef = useRef(onOverflowChange);
  onOverflowChangeRef.current = onOverflowChange;
  const idOfRef = useRef(idOf);
  idOfRef.current = idOf;
  const isPausedRef = useRef(isPaused);
  isPausedRef.current = isPaused;

  const rafIdRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;

    if (!enabled) {
      bar.querySelectorAll<HTMLElement>(TAB_SELECTOR).forEach((el) => {
        el.removeAttribute("data-overflow");
      });
      bar.removeAttribute("data-overflow-active");
      if (lastOverflowKeyRef.current !== "") {
        lastOverflowKeyRef.current = "";
        setOverflowIds([]);
      }
      lastStageRef.current = "none";
      return;
    }

    function runOverflow() {
      const barEl = barRef.current;
      if (!barEl) return;
      if (isPausedRef.current?.() === true) return;
      const idOfEl = idOfRef.current;

      // Layout px, to meet the layout constants under a zoom. Rects divided
      // rather than `offsetWidth`, which rounds and would move the decision
      // at 100 %.
      const containerWidth = layoutRectOf(barEl).width;

      const addBtn = barEl.querySelector<HTMLElement>(".tug-tab-add");
      const addButtonWidth = addBtn ? layoutRectOf(addBtn).width : 0;

      // The menu's trigger when it is drawn; before it is, the bootstrap width.
      const overflowBtn = barEl.querySelector<HTMLElement>(".tug-tabs-overflow-btn");
      const overflowButtonWidth = overflowBtn
        ? layoutRectOf(overflowBtn).width
        : OVERFLOW_BUTTON_WIDTH;

      // Clear the marks so every tab measures at its full width, then put
      // them back before the deferred write.
      const tabEls = barEl.querySelectorAll<HTMLElement>(TAB_SELECTOR);
      const savedOverflow: Array<string | null> = [];
      tabEls.forEach((el) => {
        savedOverflow.push(el.getAttribute("data-overflow"));
        el.removeAttribute("data-overflow");
      });

      const measurements: TabMeasurement[] = [];
      tabEls.forEach((el) => {
        const fullWidth = layoutRectOf(el).width;
        const hasIcon = el.querySelector(".tug-tabs-tab-icon") !== null;
        measurements.push({
          id: idOfEl(el),
          fullWidth,
          iconOnlyWidth: hasIcon ? ICON_ONLY_TAB_WIDTH : fullWidth,
          hasIcon,
        });
      });

      tabEls.forEach((el, i) => {
        const saved = savedOverflow[i];
        if (saved !== null) el.setAttribute("data-overflow", saved);
      });

      const result = computeOverflow(
        measurements,
        containerWidth,
        activeId,
        overflowButtonWidth,
        addButtonWidth,
      );

      if (rafIdRef.current !== null) cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = requestAnimationFrame(() => {
        rafIdRef.current = null;
        const barEl2 = barRef.current;
        if (!barEl2) return;

        // Appearance zone: one mark per tab, and one on the strip. [L06]
        barEl2.querySelectorAll<HTMLElement>(TAB_SELECTOR).forEach((el) => {
          const id = idOfRef.current(el);
          if (result.overflowIds.includes(id)) {
            el.setAttribute("data-overflow", "hidden");
          } else if (result.collapsedIds.includes(id)) {
            el.setAttribute("data-overflow", "collapsed");
          } else {
            el.removeAttribute("data-overflow");
          }
        });
        if (result.stage !== "none") {
          barEl2.setAttribute("data-overflow-active", "true");
        } else {
          barEl2.removeAttribute("data-overflow-active");
        }

        // Structural zone: only when the hidden set changes. [D02]
        const prevKey = lastOverflowKeyRef.current;
        const prevStage = lastStageRef.current;
        const nextKey = result.overflowIds.join(",");
        if (nextKey !== prevKey) {
          lastOverflowKeyRef.current = nextKey;
          setOverflowIds(result.overflowIds);
        }
        const prevCount = prevKey.split(",").filter(Boolean).length;
        if (result.stage !== prevStage || result.overflowIds.length !== prevCount) {
          lastStageRef.current = result.stage;
          onOverflowChangeRef.current?.(result.stage, result.overflowIds.length);
        }
      });
    }

    // The observer fires after layout, so the rects are settled. [L03]
    const observer = new ResizeObserver(() => runOverflow());
    observer.observe(bar);
    runOverflow();

    return () => {
      observer.disconnect();
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-measures on the tab count, the active tab and the labels
  }, [ids.length, activeId, remeasureKey, enabled]);

  return { overflowIds };
}
