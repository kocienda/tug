/**
 * CycleMapWell — a cycle's map, placed on its host's gutter: the one mount of
 * `CycleMap` every cycle surface shares.
 *
 * The well draws the map at its compact size unless the host asks for the
 * full one (the shade's Cycle page does), folded into bands at the host's width,
 * with its marks built from the read by `cycleMapMarks`: every arc a tile and
 * every sketch a seal, each with its want's colour and its corner dot. The
 * map pads itself, so the well takes that up and the map's one left edge,
 * where its first marks and frames start, stands on the gutter the host's
 * name and lines start on (`cycleMapLead`).
 *
 * What differs between hosts stays with the host: which marks are chosen,
 * what a press does, how many lines stand under the map, and whether the map
 * is pinned or scrolls with its cycle. The well only draws and places.
 *
 * A host that holds the map's height (the sidebar card does, per cycle)
 * passes it with `onHeight`, and the well draws a grip under the map: drag
 * it to set the map's height by hand, from one line of marks to the whole
 * map, and a drag to the map's foot takes the whole map, which then grows
 * with the cycle. A double-click on the grip, or its trailing button, toggles
 * between the whole map and the map's own cap. Absent `onHeight`, the map
 * keeps its own cap and there is no grip.
 *
 * Laws: [L03] the map's lead and height are written in a layout effect,
 *       before paint; [L06] the lead, and the height while it is dragged,
 *       are custom properties and `data-*`, never React state; [L19]
 *       component authoring guide; [L20] owns `--tugx-cycle-map-well-lead`
 *       and `--tugx-cycle-map-well-height` and sets no token of the map.
 *
 * @module components/tugways/cycle-surface/cycle-map-well
 */

import "./cycle-map-well.css";

import React, { useLayoutEffect, useMemo, useRef } from "react";
import { Maximize2, Minimize2 } from "lucide-react";

import { CycleMap, type CycleMapFocus } from "@/components/tugways/cycle-surface/cycle-map";
import { useCycleEmblemMenu } from "@/components/tugways/cycle-surface/cycle-emblem-menu";
import { cycleMapLead, cycleMapShelvesOf } from "@/components/tugways/cycle-surface/cycle-lines";
import type { CycleRead } from "@/components/tugways/cycle-surface/cycle-read";
import { cycleMapMarks } from "@/components/tugways/cycle-surface/cycle-surface-view";
import { CYCLE_MAP_COMPACT_FLOOR_PX, CYCLE_MAP_FLOOR_PX } from "@/components/tugways/cycle-surface/cycle-adjust-model";
import { TugIconButton } from "@/components/tugways/tug-icon-button";
import { layoutPxOf } from "@/lib/page-zoom-store";

/** A map's height set by hand: a length in px, or the whole map. */
export type CycleMapWellHeight = number | "whole";

/** How near the map's foot a drag must end to take the whole map, in px. */
const WHOLE_SNAP_PX = 6;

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
   * @selector .cycle-map[data-size="full" | "compact"]
   * @default "compact"
   */
  size?: "compact" | "full";
  /** The map's height set by hand. Absent, the map has its own cap. */
  height?: CycleMapWellHeight;
  /**
   * A drag, a double-click or the toggle set the map's height: a length, the
   * whole map, or `null` for the map's own cap. Absent, there is no grip.
   */
  onHeight?: (height: CycleMapWellHeight | null) => void;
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
  height,
  onHeight,
}: CycleMapWellProps): React.ReactElement {
  const ownRef = useRef<HTMLDivElement | null>(null);
  const ref = wellRef ?? ownRef;

  // The map's marks, all from the read: each want's colour, the sketch each
  // follows, and the corner dot for a change nobody has opened, a proposal
  // waiting or a brief gone stale.
  const { tiles, sketches } = useMemo(() => cycleMapMarks(read, seen), [read, seen]);
  // The entries with no brief, on their shelves under the graph.
  const shelves = useMemo(() => cycleMapShelvesOf(read), [read]);
  // A tile wears the cycle's emblem, so a right-click on one, or on the copy
  // its hover shows, offers Change Emblem… for the cycle ([B05], [B06]).
  // A right-click on the map's ground reaches whatever it reached before.
  const emblemMenu = useCycleEmblemMenu(read.id);
  const tileMenu = (event: React.MouseEvent): void => {
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest(".cycle-map-tile, .cycle-map-copy") == null) return;
    emblemMenu.onContextMenu(event);
  };

  // Read from the marks' own placement, which is inline, so nothing is laid
  // out to learn it. The map wraps to its width on its own, a frame after
  // the well draws and again whenever the width changes, and a row it cuts
  // then may open further out than any row before it; so the lead is read
  // again each time the map places its marks, not only when the well draws.
  useLayoutEffect(() => {
    const well = ref.current;
    if (well === null) return;
    const place = (): void => {
      const lefts = [...well.querySelectorAll<HTMLElement>(".cycle-map-tile, .cycle-map-seal, .cycle-map-block")]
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

  // The height set by hand, on the well for its CSS to read. A drag writes
  // the same property as it goes, and this puts the held one back after.
  useLayoutEffect(() => {
    const well = ref.current;
    if (well === null) return;
    if (height === undefined) {
      delete well.dataset.height;
      well.style.removeProperty("--tugx-cycle-map-well-height");
    } else if (height === "whole") {
      well.dataset.height = "whole";
      well.style.removeProperty("--tugx-cycle-map-well-height");
    } else {
      well.dataset.height = "set";
      well.style.setProperty("--tugx-cycle-map-well-height", `${height}px`);
    }
  }, [ref, height]);

  const floor = size === "compact" ? CYCLE_MAP_COMPACT_FLOOR_PX : CYCLE_MAP_FLOOR_PX;
  // A drag on the grip: the map follows the pointer, between one line of
  // marks and the whole map, and the height is the host's when it ends.
  const dragGrip = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (onHeight === undefined || event.button !== 0) return;
    if ((event.target as Element).closest("button") !== null) return;
    const well = ref.current;
    const map = well?.querySelector<HTMLElement>('[data-slot="cycle-map"]') ?? null;
    if (well === null || map === null) return;
    event.preventDefault();
    const grip = event.currentTarget;
    grip.setPointerCapture(event.pointerId);
    const startY = event.clientY;
    const start = map.offsetHeight;
    const whole = map.scrollHeight;
    let at = start;
    well.dataset.resizing = "";
    well.dataset.height = "set";
    const move = (e: PointerEvent): void => {
      at = Math.round(Math.min(whole, Math.max(Math.min(floor, whole), start + layoutPxOf(e.clientY - startY))));
      well.style.setProperty("--tugx-cycle-map-well-height", `${at}px`);
    };
    const end = (): void => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", end);
      grip.removeEventListener("pointercancel", end);
      delete well.dataset.resizing;
      if (at === start) {
        // No move: the held height stands, written back by the layout effect.
        well.style.removeProperty("--tugx-cycle-map-well-height");
        if (height === undefined) delete well.dataset.height;
        else if (height === "whole") well.dataset.height = "whole";
        else well.style.setProperty("--tugx-cycle-map-well-height", `${height}px`);
        return;
      }
      onHeight(at >= whole - WHOLE_SNAP_PX ? "whole" : at);
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", end);
    grip.addEventListener("pointercancel", end);
  };
  const toggleWhole = (): void => onHeight?.(height === "whole" ? null : "whole");

  return (
    <div className="cycle-map-well" data-slot="cycle-map-well" ref={ref}>
      <CycleMap
        className="cycle-surface-map"
        tiles={tiles}
        sketches={sketches}
        emblem={read.emblem ?? null}
        tint={read.tint ?? null}
        shelves={shelves}
        wrap
        size={size}
        chosen={chosen}
        onPress={onPress}
        onClear={onClear}
        onContextMenu={tileMenu}
        {...(focus !== undefined ? { focus } : {})}
      />
      {emblemMenu.menu}
      {onHeight !== undefined ? (
        <div
          className="cycle-map-well-grip"
          data-slot="cycle-map-well-grip"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Map height"
          title="Drag to set the map's height; double-click for the whole map"
          onPointerDown={dragGrip}
          onDoubleClick={(e) => {
            if ((e.target as Element).closest("button") === null) toggleWhole();
          }}
        >
          <span className="cycle-map-well-grip-bar" aria-hidden />
          <span className="cycle-map-well-whole">
            <TugIconButton
              data-slot="cycle-map-well-whole"
              size="2xs"
              // The cycle's `…` menu is the keyboard's door to the same toggle.
              tabIndex={-1}
              icon={height === "whole" ? <Minimize2 /> : <Maximize2 />}
              aria-label={height === "whole" ? "Limit Map Height" : "Show Whole Map"}
              tooltip={height === "whole" ? "Limit Map Height" : "Show Whole Map"}
              onClick={toggleWhole}
            />
          </span>
        </div>
      ) : null}
    </div>
  );
}
