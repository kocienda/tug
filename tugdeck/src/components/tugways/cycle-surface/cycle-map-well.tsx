/**
 * CycleMapWell — a cycle's map, placed on its host's gutter: the one mount of
 * `CycleMap` every cycle surface shares.
 *
 * The well draws the map at its compact size unless the host asks for the
 * full one (the shade's Cycle page does) or the titled one, whose marks say
 * their words. At every size the map is folded into bands at the host's width,
 * and it comes with its marks built from the read by `cycleMapMarks`: every arc a tile and
 * every sketch a seal, each with its want's colour and its corner dot. The
 * map pads itself, so the well takes that up and the map's one left edge,
 * where its first marks start, stands on the gutter the host's name and
 * lines start on (`cycleMapLead`). A block's frame is no mark: it hangs out
 * around its tiles, into the gutter, so a tile in a frame lines up with
 * every other first mark.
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
 * between the whole map and the map's own cap. Such a host's map shows the
 * whole of itself until a hand sets it otherwise. Absent `onHeight`, the map
 * keeps its own cap and there is no grip.
 *
 * The height is the marks': an arc open under its tile's row
 * (`opening="under"`) stands in the map and adds its own, so a map held to one
 * line of marks still shows the whole of what a press opened.
 *
 * A map that shows all of itself has nothing to hold: when the toggle would
 * show what is already shown it is disabled, and when the map is one line of
 * marks the grip takes no drag. The well tells its host with `onRoom`, so the
 * cycle's menu item reads the same.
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

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Maximize2, Minimize2 } from "lucide-react";

import { CycleMap, type CycleMapFocus, type CycleMapProps } from "@/components/tugways/cycle-surface/cycle-map";
import type { CycleMapOpen } from "@/components/tugways/cycle-surface/cycle-map-opening";
import { CYCLE_MAP_MEASURES, type CycleMapSize } from "@/components/tugways/cycle-surface/cycle-map-layout";
import { useCycleEmblemMenu } from "@/components/tugways/cycle-surface/cycle-emblem-menu";
import { cycleMapLead, cycleMapShelvesOf } from "@/components/tugways/cycle-surface/cycle-lines";
import type { CycleRead } from "@/components/tugways/cycle-surface/cycle-read";
import { cycleMapMarks } from "@/components/tugways/cycle-surface/cycle-surface-view";
import { CYCLE_MAP_CAP_PX, CYCLE_MAP_COMPACT_FLOOR_PX, CYCLE_MAP_FLOOR_PX } from "@/components/tugways/cycle-surface/cycle-adjust-model";
import { TugIconButton } from "@/components/tugways/tug-icon-button";
import { layoutPxOf } from "@/lib/page-zoom-store";

/** A map's height set by hand: a length in px, the whole map, or the map's own cap. */
export type CycleMapWellHeight = number | "whole" | "cap";

/** How near the map's foot a drag must end to take the whole map, in px. */
const WHOLE_SNAP_PX = 6;

/** How much of a map's height is arcs open under their rows, in px, which no height set by hand counts. */
const openedPx = (map: HTMLElement): number => Number.parseFloat(map.style.getPropertyValue("--tugx-cycle-map-under")) || 0;

/** What a hand on the map's height could change. */
export interface CycleMapWellRoom {
  /** The whole-map toggle would show something other than what is shown. */
  toggle: boolean;
  /** A drag on the grip could move the map's height. */
  drag: boolean;
}

/**
 * What a hand on the map's height could change, from the map's whole height,
 * the height set by hand, the least a drag leaves, the height of a line of
 * marks and the map's own cap. The toggle has room when the map is cut, by a
 * height set by hand or by its own cap. A drag has room when the map holds
 * more than one line of marks: it stands at least half a line past the least
 * a drag leaves, which is one line, so a drag would hide a line and not only
 * clip the one there is.
 */
export function cycleMapWellRoom(
  whole: number,
  height: CycleMapWellHeight | undefined,
  floor: number,
  row: number,
  cap: number = CYCLE_MAP_CAP_PX,
): CycleMapWellRoom {
  const cut = typeof height === "number" && height < whole - WHOLE_SNAP_PX;
  return { toggle: cut || whole > cap, drag: whole > floor + row / 2 };
}

export interface CycleMapWellProps {
  read: CycleRead;
  /** The selected marks' keys. */
  chosen: ReadonlySet<string>;
  /** A press on a tile or a seal: its key, whether Shift was held, the mark pressed, and what pressed it. */
  onPress: CycleMapProps["onPress"];
  /** A press on the map's ground. */
  onClear: () => void;
  /** The focus seat of the map's first mark. Absent, no mark joins a Tab walk. */
  focus?: CycleMapFocus;
  /** The marks opened in place, in the order they were opened. Absent, the map's marks do not open. */
  open?: readonly CycleMapOpen[];
  /** How a mark opens in place (`CycleMapProps.opening`). */
  opening?: "beside" | "under";
  /** A press on an entry's port, on a map whose marks open: show that entry opened, with Shift beside the others. */
  onGoTo?: (key: string, shift: boolean) => void;
  /** The open marks have no room beside each other (`CycleMapProps.onCrowded`). */
  onCrowded?: (gives: readonly string[], waits: readonly string[]) => void;
  /** The well itself, for a host that looks a seal up to hang a reading from. */
  wellRef?: React.MutableRefObject<HTMLDivElement | null>;
  /**
   * The map's scale.
   * @selector .cycle-map[data-size="full" | "compact" | "titled"]
   * @default "compact"
   */
  size?: CycleMapSize;
  /**
   * The map's height set by hand. Absent, a host that passes `onHeight`
   * shows the whole map, and any other host the map's own cap.
   */
  height?: CycleMapWellHeight;
  /**
   * A drag, a double-click or the toggle set the map's height: a length, the
   * map's own cap, or `null` for the whole map. Absent, there is no grip.
   */
  onHeight?: (height: CycleMapWellHeight | null) => void;
  /** Whether the whole-map toggle has room, each time that changes. */
  onRoom?: (toggle: boolean) => void;
}

export function CycleMapWell({
  read,
  chosen,
  onPress,
  onClear,
  focus,
  open,
  opening = "beside",
  onGoTo,
  onCrowded,
  wellRef,
  size = "compact",
  height: heightSet,
  onHeight,
  onRoom,
}: CycleMapWellProps): React.ReactElement {
  const ownRef = useRef<HTMLDivElement | null>(null);
  const ref = wellRef ?? ownRef;
  // The height the map stands at: what was set, else the whole map for a
  // host that holds heights and the map's own cap for one that does not.
  const held = heightSet ?? (onHeight !== undefined ? "whole" : "cap");
  const height: CycleMapWellHeight | undefined = held === "cap" ? undefined : held;

  // The map's marks, all from the read: each want's colour and the sketch
  // each follows. No mark wears a corner dot.
  const { tiles, sketches } = useMemo(() => cycleMapMarks(read), [read]);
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
      const lefts = [...well.querySelectorAll<HTMLElement>(".cycle-map-tile, .cycle-map-seal, .cycle-map-port")]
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

  // What a hand on the height could change, read whenever the map's box
  // moves: a map that grows or shrinks across its cap, or past one line of
  // marks, changes its box, and a resize is read after layout, so nothing is
  // laid out to learn it.
  const [room, setRoom] = useState<CycleMapWellRoom>({ toggle: true, drag: true });
  useLayoutEffect(() => {
    if (onHeight === undefined) return;
    const map = ref.current?.querySelector<HTMLElement>('[data-slot="cycle-map"]') ?? null;
    if (map === null) return;
    const read = (): void => {
      const next = cycleMapWellRoom(map.scrollHeight - openedPx(map), height, floor, CYCLE_MAP_MEASURES[size].rowH);
      setRoom((was) => (was.toggle === next.toggle && was.drag === next.drag ? was : next));
    };
    const sized = new ResizeObserver(read);
    sized.observe(map);
    return () => sized.disconnect();
  }, [ref, height, floor, size, onHeight]);
  useEffect(() => onRoom?.(room.toggle), [onRoom, room.toggle]);
  // A drag on the grip: the map follows the pointer, between one line of
  // marks and the whole map, and the height is the host's when it ends.
  const dragGrip = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (onHeight === undefined || !room.drag || event.button !== 0) return;
    if ((event.target as Element).closest("button") !== null) return;
    const well = ref.current;
    const map = well?.querySelector<HTMLElement>('[data-slot="cycle-map"]') ?? null;
    if (well === null || map === null) return;
    event.preventDefault();
    const grip = event.currentTarget;
    grip.setPointerCapture(event.pointerId);
    const startY = event.clientY;
    // The height is the marks' alone: what is open under them is added to it.
    const start = map.offsetHeight - openedPx(map);
    const whole = map.scrollHeight - openedPx(map);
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
      onHeight(at >= whole - WHOLE_SNAP_PX ? null : at);
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", end);
    grip.addEventListener("pointercancel", end);
  };
  const toggleWhole = (): void => {
    if (room.toggle) onHeight?.(height === "whole" ? "cap" : null);
  };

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
        open={open}
        opening={opening}
        onGoTo={onGoTo}
        onCrowded={onCrowded}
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
          aria-disabled={!room.drag || undefined}
          data-inert={room.drag ? undefined : ""}
          title={room.drag ? "Drag to set the map's height; double-click for the whole map" : undefined}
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
              disabled={!room.toggle}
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
