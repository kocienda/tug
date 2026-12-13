/**
 * CycleMapWell — a cycle's map, placed on its host's gutter: the one mount of
 * `CycleMap` every cycle surface shares.
 *
 * The well draws the map at its compact size unless the host asks for the
 * full one (the shade's Cycle page does), wrapped to the host's width,
 * with its marks built from the read by `cycleMapMarks`: every arc a tile and
 * every sketch a seal, each with its want's colour and its corner dot. The
 * map pads itself, and a leading seal stands further in still, so the well
 * takes that up and the map's first mark starts on the gutter the host's
 * name and lines start on (`cycleMapLead`).
 *
 * What differs between hosts stays with the host: which marks are chosen,
 * what a press does, how many lines stand under the map, and whether the map
 * is pinned or scrolls with its cycle. The well only draws and places.
 *
 * Laws: [L03] the map's lead is written in a layout effect, before paint;
 *       [L06] the lead is a custom property, never React state; [L19]
 *       component authoring guide; [L20] owns `--tugx-cycle-map-well-lead`
 *       and sets no token of the map.
 *
 * @module components/tugways/cycle-surface/cycle-map-well
 */

import "./cycle-map-well.css";

import React, { useLayoutEffect, useMemo, useRef } from "react";

import { CycleMap, type CycleMapFocus } from "@/components/tugways/cycle-surface/cycle-map";
import { cycleMapLead, cycleMapShelvesOf } from "@/components/tugways/cycle-surface/cycle-lines";
import type { CycleRead } from "@/components/tugways/cycle-surface/cycle-read";
import { cycleMapMarks } from "@/components/tugways/cycle-surface/cycle-surface-view";

export interface CycleMapWellProps {
  read: CycleRead;
  /** The keeper's changes someone has opened, which take a mark's corner dot away. */
  seen: ReadonlySet<string>;
  /** The selected marks' keys. */
  chosen: ReadonlySet<string>;
  /** A press on a tile or a seal: its key, whether Shift was held, and the mark pressed. */
  onPress: (key: string, shift: boolean, el: HTMLElement) => void;
  /** A press on the map's ground. */
  onClear: () => void;
  /** The focus seat of the map's first mark. Absent, no mark joins a Tab walk. */
  focus?: CycleMapFocus;
  /** The well itself, for a host that looks a seal up to hang a reading from. */
  wellRef?: React.MutableRefObject<HTMLDivElement | null>;
  /**
   * The map's scale.
   * @selector .tug-cycle-map[data-size="full" | "compact"]
   * @default "compact"
   */
  size?: "compact" | "full";
}

export function CycleMapWell({
  read,
  seen,
  chosen,
  onPress,
  onClear,
  focus,
  wellRef,
  size = "compact",
}: CycleMapWellProps): React.ReactElement {
  const ownRef = useRef<HTMLDivElement | null>(null);
  const ref = wellRef ?? ownRef;

  // The map's marks, all from the read: each want's colour, the sketch each
  // follows, and the corner dot for a change nobody has opened, a proposal
  // waiting or a brief gone stale.
  const { tiles, sketches } = useMemo(() => cycleMapMarks(read, seen), [read, seen]);
  // The entries with no brief, on their shelves under the graph.
  const shelves = useMemo(() => cycleMapShelvesOf(read), [read]);

  // Read from the marks' own placement, which is inline, so nothing is laid
  // out to learn it. The map wraps to its width on its own, a frame after
  // the well draws and again whenever the width changes, and a row it cuts
  // then may open further out than any row before it; so the lead is read
  // again each time the map places its marks, not only when the well draws.
  useLayoutEffect(() => {
    const well = ref.current;
    if (well === null) return;
    const place = (): void => {
      const lefts = [...well.querySelectorAll<HTMLElement>(".tug-cycle-map-tile, .tug-cycle-map-seal")]
        .map((el) => Number.parseFloat(el.style.left))
        .filter((left) => Number.isFinite(left));
      const lead = `${cycleMapLead(lefts)}px`;
      if (well.style.getPropertyValue("--tugx-cycle-map-well-lead") !== lead) {
        well.style.setProperty("--tugx-cycle-map-well-lead", lead);
      }
    };
    place();
    const map = well.firstElementChild;
    if (map === null) return;
    const placed = new MutationObserver(place);
    placed.observe(map, { subtree: true, childList: true, attributes: true, attributeFilter: ["style"] });
    return () => placed.disconnect();
  }, [ref]);

  return (
    <div className="tug-cycle-map-well" data-slot="cycle-map-well" ref={ref}>
      <CycleMap
        className="tug-cycle-surface-map"
        tiles={tiles}
        sketches={sketches}
        shelves={shelves}
        wrap
        size={size}
        chosen={chosen}
        onPress={onPress}
        onClear={onClear}
        {...(focus !== undefined ? { focus } : {})}
      />
    </div>
  );
}
