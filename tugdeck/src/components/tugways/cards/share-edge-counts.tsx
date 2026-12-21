/**
 * `ShareEdgeCounts` — how many checked entries lie above and below the
 * transcript's view, while share mode is on.
 *
 * The turns are chosen in the transcript, so a checked entry scrolled out of
 * view is a choice the user can no longer see. Two counts float over the
 * transcript's leading edge, one at its top ("2 selected above") and one at
 * its bottom, each shown only while its count is above zero; a press scrolls
 * the nearest checked entry on that side to the middle of the view. They sit
 * at the leading edge because the bottom's centre is the jump-to-bottom
 * button's and the trailing edge is where every entry's check is.
 *
 * The counts are read from the list, never from React state: an entry whose
 * row is outside the list's mounted range is above or below by its index, and
 * a mounted row by its rect against the scroller's. The reading runs once per
 * frame at most, on a scroll, on a change to the selection, and on a change to
 * the transcript, and writes each count's text and `data-count` straight to
 * the DOM ([L06]); CSS hides a count of zero.
 *
 * Laws: [L02] the mode is read with `useSyncExternalStore`; [L06] the counts
 * are DOM writes painted by CSS; [L07] the press reads the selection live;
 * [L19] component authoring guide.
 *
 * @module components/tugways/cards/share-edge-counts
 */

import "./share-edge-counts.css";

import React, { useCallback, useLayoutEffect, useRef } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";

import { TugPressable } from "@/components/tugways/tug-pressable";
import type { TugListRenderedRange, TugListViewHandle } from "@/components/tugways/tug-list-view";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import type { SessionTranscriptDataSource } from "@/lib/session-transcript-data-source";
import type { ShareTurnsStore } from "@/lib/share-turns-store";
import { shareEntryKeyForRow } from "./share-turn-mark";

export interface ShareEdgeCountsProps {
  /** The card's share store; `null` where the transcript has none. */
  store: ShareTurnsStore | null;
  dataSource: SessionTranscriptDataSource;
  listViewRef: React.RefObject<TugListViewHandle | null>;
  /** The list's last reported mounted range, read live. Stable across renders. */
  renderedRange: () => TugListRenderedRange | null;
}

/** The checked entries' row indices, each on one side of the view. */
interface Sides {
  above: number[];
  below: number[];
}

function noopSubscribe(): () => void {
  return () => {};
}

export function ShareEdgeCounts(props: ShareEdgeCountsProps): React.ReactElement | null {
  const { store } = props;
  const active = useSyncExternalStore(store?.subscribe ?? noopSubscribe, () => store?.getSnapshot().active === true);
  if (!active || store === null) return null;
  return <EdgeCounts {...props} store={store} />;
}

interface EdgeCountsProps extends ShareEdgeCountsProps {
  store: ShareTurnsStore;
}

/** The transcript's scroller: the first list in the region the counts float over. */
function scrollerFor(button: HTMLElement | null): HTMLElement | null {
  return button?.parentElement?.querySelector<HTMLElement>('[data-slot="tug-list-view"]') ?? null;
}

function EdgeCounts({ store, dataSource, listViewRef, renderedRange }: EdgeCountsProps): React.ReactElement {
  const aboveRef = useRef<HTMLButtonElement | null>(null);
  const belowRef = useRef<HTMLButtonElement | null>(null);
  // Entry key → the index of the row that draws it, rebuilt when the
  // transcript changes (the data source's version) and not before.
  const indexCache = useRef<{ version: unknown; byKey: Map<string, number> } | null>(null);

  const indexByKey = useCallback((): Map<string, number> => {
    const version = dataSource.getVersion();
    const cached = indexCache.current;
    if (cached !== null && cached.version === version) return cached.byKey;
    const byKey = new Map<string, number>();
    const n = dataSource.numberOfItems();
    for (let i = 0; i < n; i += 1) {
      const key = shareEntryKeyForRow(dataSource.rowAt(i));
      if (key !== null && !byKey.has(key)) byKey.set(key, i);
    }
    indexCache.current = { version, byKey };
    return byKey;
  }, [dataSource]);

  /** Which checked entries lie wholly above and wholly below the view. */
  const read = useCallback((): Sides => {
    const sides: Sides = { above: [], below: [] };
    const list = listViewRef.current;
    const range = renderedRange();
    const selected = store.getSnapshot().selected;
    const scroller = scrollerFor(aboveRef.current);
    if (list === null || scroller === null || range === null || range.firstIndex < 0 || selected.size === 0) {
      return sides;
    }
    const byKey = indexByKey();
    const view = scroller.getBoundingClientRect();
    for (const key of selected) {
      const index = byKey.get(key);
      if (index === undefined) continue;
      if (index < range.firstIndex) {
        sides.above.push(index);
        continue;
      }
      if (index > range.lastIndex) {
        sides.below.push(index);
        continue;
      }
      const el = list.getElementForIndex(index);
      if (el === null) continue;
      const rect = el.getBoundingClientRect();
      if (rect.bottom <= view.top + 1) sides.above.push(index);
      else if (rect.top >= view.bottom - 1) sides.below.push(index);
    }
    return sides;
  }, [listViewRef, renderedRange, store, indexByKey]);

  const write = useCallback(() => {
    const sides = read();
    const paint = (button: HTMLButtonElement | null, n: number, side: string): void => {
      if (button === null) return;
      button.dataset.count = String(n);
      const words = button.querySelector<HTMLElement>(".share-edge-counts__words");
      if (words !== null) words.textContent = `${n} selected ${side}`;
      button.setAttribute("aria-label", `${n} selected ${side}: show the nearest`);
    };
    paint(aboveRef.current, sides.above.length, "above");
    paint(belowRef.current, sides.below.length, "below");
  }, [read]);

  // One reading per frame at most, whatever asked for it.
  const frame = useRef<number | null>(null);
  const schedule = useCallback(() => {
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      write();
    });
  }, [write]);

  useLayoutEffect(() => {
    write();
    const offStore = store.subscribe(schedule);
    const offData = dataSource.subscribe(schedule);
    const scroller = scrollerFor(aboveRef.current);
    scroller?.addEventListener("scroll", schedule, { passive: true });
    return () => {
      offStore();
      offData();
      scroller?.removeEventListener("scroll", schedule);
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    };
  }, [store, dataSource, schedule, write]);

  const reveal = useCallback(
    (side: "above" | "below") => {
      const sides = read();
      const indices = side === "above" ? sides.above : sides.below;
      if (indices.length === 0) return;
      // The nearest on that side: the last one above, the first one below.
      const target = side === "above" ? Math.max(...indices) : Math.min(...indices);
      listViewRef.current?.scrollToIndex(target, { block: "center", animated: true });
    },
    [read, listViewRef],
  );

  return (
    <>
      <TugPressable
        ref={aboveRef}
        className="share-edge-counts__count"
        data-side="above"
        data-count="0"
        data-testid="share-edge-count-above"
        onClick={() => reveal("above")}
      >
        <span className="share-edge-counts__face">
          <ArrowUp className="share-edge-counts__arrow" aria-hidden="true" />
          <span className="share-edge-counts__words" />
        </span>
      </TugPressable>
      <TugPressable
        ref={belowRef}
        className="share-edge-counts__count"
        data-side="below"
        data-count="0"
        data-testid="share-edge-count-below"
        onClick={() => reveal("below")}
      >
        <span className="share-edge-counts__face">
          <ArrowDown className="share-edge-counts__arrow" aria-hidden="true" />
          <span className="share-edge-counts__words" />
        </span>
      </TugPressable>
    </>
  );
}
