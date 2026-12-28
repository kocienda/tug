/**
 * CycleMap — a cycle's entries as tiles and its sketches as seals, wired by
 * what each waits on, at a surface's size or a sidebar's.
 *
 * Each tile is the entry's compact callsign (`TugCallsign` with
 * `form="compact"`): the entry's number in a circle of the lane's hue,
 * `CYCLE_DISC` across at both sizes, as a seal is. What the entry
 * is doing stands as a badge on the circle's rim: a running arc's session's
 * live dot, or a "!" in the caution tone while that session waits for the
 * user's answer; a joined arc's check, a ready arc's play mark. Waiting,
 * dropped and
 * stubs wear no badge; the circle's muted ink and its dashed or
 * dotted edge say them. A chosen tile's circle is washed in its own hue.
 *
 * At the `titled` size a mark is a card: the same disc, and beside it the
 * entry's title, what a sketch wants, or the work a stub holds. It says in
 * place what a disc says on hover, so it raises no copy. Its marks share one
 * width, chosen so the fullest band fills the host (`fitCycleMap`).
 *
 * The map is presentational. A host gives it each entry's number, waits,
 * sketches, state and sentence, and each sketch's letter and want; the map
 * lays them out with `layoutCycleMap`, sizes them with `cycleMapGeometry`,
 * and draws. It derives no state, and it reads two stores: a running tile's
 * session's phase, for its badge, and the lazy
 * graphics engine, whose diagram pen draws the wires: until the engine has
 * loaded the map draws its marks alone. A wire is met when the tile it
 * leaves has joined, and wears the success tone. One still waited on is
 * solid too, in a tint of the entry it leaves (`cycleMapTints`): each such
 * entry takes one of the chart series no want wears, so a reader can follow
 * one entry's wires through a run of them. A wire out of a fan block speaks
 * for several entries and stays in the wires' muted ink.
 *
 * A host may ask for more, and a map asked for none of it draws as it always
 * has:
 *
 *   - **Fold.** The whole graph is laid out once and its columns are broken
 *     into bands the host's measured width holds, cut by their width as drawn,
 *     so a graph that fits is drawn whole. A map whose marks open keeps room
 *     in every band for one to. Every entry has exactly one tile, on one band. A wait on an
 *     entry of an earlier band is drawn as a port, seated just before the
 *     first entry on the later band that waits on it, so its wire is one gap
 *     long: a dashed pill holding a corner arrow and the entry's number, with
 *     no state mark, which is not a tile. The tile a later band waits on
 *     wears an exit mark, a corner arrow just past its lower right corner, so the
 *     band says where its work continues. A port's dashed edge and an exit
 *     mark wear their entry's tint while it is waited on, and the muted ink
 *     once it has joined, so a port reads as the tile it stands for; the
 *     port's arrow and number stay in the muted ink.
 *   - **A want's colour.** A sketch given a `hue` wears it on its seal, on the
 *     wires out of it, and as a bar along the foot of each tile that came
 *     from it.
 *   - **The lineage link.** A sketch that `follows` another is seated after
 *     it, joined by a dotted wire. What follows what is read once, for the
 *     whole cycle, and every band draws from that: a band that seals a sketch
 *     whose followed sketch stands on an earlier band draws one reference to
 *     that sketch, a dashed disc holding its letter with its want's colour on
 *     the edge, so a seal with no link into it is a want of its own. What that
 *     sketch follows in turn is on the band above, where its seal wears an
 *     exit mark.
 *   - **The corner dot.** A tile given a `dot` wears one on its stadium's
 *     leading end, clear of the badge: `fresh` for a change nobody has
 *     opened, `stale` for a brief that may need another look. A seal wears
 *     none.
 *   - **Block.** On a folded map, more than four entries with the same waits
 *     and the same dependents are drawn as one block: a grid of their tiles,
 *     in number order, on a quiet frame, with one wire in from each thing they
 *     wait on and one wire out to each thing that waits on them. The block
 *     takes the columns its band has left before it adds rows. Its tiles are
 *     the same tiles, with the same press, tooltip and dot.
 *   - **Shelves.** A stub is no part of the graph: it
 *     cannot start, and the graph's first column means it can. A host that
 *     gives `shelves` has those entries drawn under the graph, each shelf the
 *     block's quiet frame under its heading, its marks in number order on a
 *     grid as wide as the host's room, with no wire in or out. Each mark
 *     is the tile's shape on a dotted edge with its number in the muted ink,
 *     and presses, takes the chosen ring and joins the walk like any tile.
 *     Spikes and checklists nothing waits on stand on a shelf of their own.
 *   - **Shapes.** A tile given a `kind` is no arc and wears its own shape in
 *     the disc's place, at every size, on its hover's copy and on a tile
 *     drawn alone: a spike is a diamond, whose points stand where the disc's
 *     edge does, and a checklist a square that fills from the bottom as its
 *     items are settled. Both wear the entry's number and the map's badges.
 *     A dropped one meets the waits on it, where a dropped arc does not.
 *
 *   - **Opened marks.** A host that gives `open` has marks opened where they
 *     stand, one or several: a frame grows from the mark's own corner, holding
 *     what the host puts in it. It takes its width from the marks beside it on its band,
 *     which narrow, and moves down only the marks under it in its own column,
 *     so a mark at the right edge grows left (`spreadCycleMap`,
 *     `cycle-map-opening`). The mark's disc stays at its top-left corner, on
 *     its row, and goes on being its button. Marks open on one band share its
 *     width, and where they have no room beside each other the map tells the
 *     host which have to shut (`onCrowded`). A folded map keeps its bands
 *     while a mark is open, since folding again would move marks nobody
 *     pressed.
 *
 *   - **Opened under a row.** With `opening="under"` what a tile opens stands
 *     across the map's whole width directly under the tile's row, joined to
 *     the tile, and what is below slides down (`cycleMapUnder`). Every mark
 *     keeps its seat, its width and its face, and a wire to a lower row passes
 *     behind the opening.
 *
 * The map owns its horizontal overflow and its ground; the host owns the
 * chrome around it (padding, well, hairline, radius) through its own class.
 * Selection is the host's: the map reports a press on a tile or seal, with
 * whether Shift was held and the element pressed, and a press on the ground.
 * What those reports select is the host's rule; the element is what a host
 * hangs a sketch's reading from.
 *
 * A host whose map is the door to its arcs gives it a `focus` seat: every
 * tile and seal then registers as a stop in that focus group's Tab walk, in
 * reading order from the seat's order, and Enter or Space presses it. With
 * no seat the marks are plain native buttons, as before.
 *
 * A port on a folded map acts for its entry's tile and is no mark of its
 * own: a press on it chooses the entry, as a press on the tile would, and
 * brings the tile into view; hovering it lights the wires out of it; its
 * tooltip names the entry; and it is never a stop in the walk, since the
 * entry's one tile already is. A reference to a sketch acts for its seal the
 * same way.
 *
 * Hovering a tile shows its copy: the same compact callsign, drawn over the
 * tile on the canvas's overlay so nothing clips it, and labelled after its
 * number with the session and the arc (`session^arc`), the arc alone, or the
 * entry's title. The copy takes no pointer; while it shows, the tile's own
 * hit area runs the copy's width, so the hover, the press, the wires and the
 * tooltip stay the tile's.
 *
 * Laws: [L02] the engine's arrival reaches the map through the gesture
 *       scope's `useSyncExternalStore`, and a session's phase through
 *       `useSessionPhase`; [L06] hover lights wires by writing
 *       `data-hot` on the DOM, never through React state, the hover's copy is
 *       placed and shown by DOM writes alone, and a wire into
 *       a block is lit by any of its
 *       tiles; state, size, selection, hue and dot are `data-*` the CSS
 *       paints; [L19] component authoring guide; [L20] composes
 *       `TugCallsign`, `TugTooltip`, `TugSessionPhaseDot` and
 *       `TugProgressIndicator` through their props alone, and owns
 *       `--tugx-cycle-map-*`; [L24] the room a folded band has is
 *       local data, held in `useState`, set from the host's measured width,
 *       and handed to each band's layout
 *
 * @module components/tugways/cycle-surface/cycle-map
 */

import "./cycle-map.css";

import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { openerOf, useFollowMark } from "@/components/tugways/cycle-surface/cycle-follow";
import type { SectionOpener } from "@/components/tugways/tug-accordion-press";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { Check, CornerDownRight, CornerRightDown, Play } from "lucide-react";

import { flushSync, useSyncExternalStore } from "@/lib/gesture-scope";
import { useCanvasOverlay } from "@/lib/use-canvas-overlay";
import { cardFloat } from "@/bus/declarations/card";
import { page } from "@/bus/page";
import { layoutPxOf, layoutRectOf } from "@/lib/page-zoom-store";
import { getTuggraphicsSync, loadTuggraphics } from "@/lib/lazy/load-tuggraphics";
import { laneHue } from "@/lib/arc-lane";
import type { Callsign } from "@/lib/callsign";
import { emblemById, type Emblem } from "@/lib/emblems";
import { cn } from "@/lib/utils";

import {
  CYCLE_DISC,
  cycleMapAlong,
  cycleMapFollows,
  cycleMapExitPast,
  cycleMapGeometry,
  cycleMapPortEntry,
  cycleMapRoom,
  cycleMapShelfGeometry,
  cycleMapTints,
  drawCycleMapWires,
  entryKey,
  isCycleMapPort,
  fitCycleMap,
  layoutCycleMap,
  measuresOf,
  cycleMapBetween,
  cycleMapShelfBetween,
  cycleMapUnder,
  cycleMapWithUnder,
  rectUnder,
  spreadCycleMap,
  spreadCycleMapShelf,
  sealCycleMap,
  sketchKey,
  type CycleMapBox,
  type CycleMapSource,
  type CycleMapMeasures,
  type CycleMapOpening,
  type CycleMapRoom,
  type CycleMapScale,
  type CycleMapSize,
} from "./cycle-map-layout";
import {
  CYCLE_MAP_DISC_INSET,
  CYCLE_MAP_WORDS_INSET,
  CycleMapOpened,
  CycleMapUnderOpening,
  cycleMapNarrowed,
  wordsShownAt,
  useCycleMapMotion,
  usePlaneOpening,
  usePlaneUnder,
  type CycleMapMotion,
  type CycleMapNarrowed,
  type CycleMapOpen,
  type PlaneOpening,
} from "./cycle-map-opening";
import { TugProgressIndicator } from "../tug-progress-indicator";
import { TugSessionPhaseDot } from "../tug-session-phase-dot";
import {
  sessionSessionPhaseVisual,
  type SessionPhaseKey,
} from "@/lib/code-session-store/session-phase-visual";
import { useSessionPhase } from "@/lib/code-session-store/use-session-phase";
import { useFocusable } from "../use-focusable";
import { TugTooltip } from "../tug-tooltip";
import { TugSeal } from "../tug-seal";
import { TugCallsign } from "../tug-callsign";
import { TugArcSigil } from "../tug-arc-sigil";

/** How an entry stands: the cycle record's six words. */
export type CycleMapTileState = "joined" | "running" | "dropped" | "ready" | "waiting" | "stub";

/**
 * The dot a host's row wears for a map mark: `fresh` for a change to it
 * nobody has opened, `stale` for a brief that work landed ahead of,
 * `proposed` for a sketch proposed as a want of its own. The map itself
 * draws no dot, on a tile or a seal: a callsign carries no corner dots.
 */
export type CycleMapDot = "fresh" | "stale" | "proposed";

/** One entry of the cycle, as the map draws it. */
export interface CycleMapTile {
  n: number;
  /** The entries this one waits on, by number. */
  waits: readonly number[];
  /** The letters of every sketch this entry came from. */
  from: readonly string[];
  /**
   * What the entry is, when it is no arc or stub: its tile wears that shape.
   * @selector .cycle-map-tile[data-kind="spike" | "checklist"]
   */
  kind?: "spike" | "checklist";
  /** How much of a checklist is settled, from 0 to 1. */
  filled?: number;
  /** @selector .cycle-map-tile[data-state="joined" | "running" | "dropped" | "ready" | "waiting" | "stub"] */
  state: CycleMapTileState;
  /**
   * The tile's tooltip and, after its number, its accessible name: the brief's
   * title, then ` · `, then the sentence saying where the entry stands.
   */
  label: string;
  /** The entry's own name, its brief's title: what its hover's copy says when it has no arc. */
  title?: string;
  /** The arc that carries the entry, once one does: the copy's `^arc`. */
  arc?: string;
  /** The callsign of the session bound to that arc, when one is: the copy's `session`. */
  session?: string;
  /** That session's id: a running tile's badge is its live dot, or its "!" while it waits. */
  sessionId?: string;
}

/**
 * Whether the waits on a tile's entry are met, so its wires say so: it has
 * joined, or it is a spike or a checklist that was dropped, which holds
 * nothing back. A dropped arc leaves its waits standing.
 */
export function cycleTileMet(tile: Pick<CycleMapTile, "state" | "kind"> | undefined): boolean {
  return tile?.state === "joined" || (tile?.state === "dropped" && tile.kind !== undefined);
}

/** One sketch the cycle came from. */
export interface CycleMapSketch {
  letter: string;
  /** What the sketch wants: the seal's tooltip. */
  want: string;
  /**
   * Its want's colour, one of the eight chart series, from 1. Absent, the
   * seal and its wires wear the sketch tone and no tile wears a bar for it.
   * @selector [data-hue="1" | … | "8"]
   */
  hue?: number;
  /**
   * The letter of the sketch this one follows: a dotted wire joins the two.
   * Given for every sketch of the cycle, it is the one relation every row of
   * the map draws from.
   */
  follows?: string;
}

/** One shelf of entries the graph does not hold, drawn under it. */
export interface CycleMapShelf {
  /** The shelf's own key, stable while its group stands. */
  key: string;
  /** What the shelf is headed: its group, how many, and whether in any order. */
  heading: string;
  /** The numbers of the tiles it holds, in the order they are drawn. */
  members: readonly number[];
}

export interface CycleMapProps extends Omit<React.ComponentPropsWithoutRef<"div">, "children" | "onClick"> {
  tiles: readonly CycleMapTile[];
  sketches: readonly CycleMapSketch[];
  /** The cycle's emblem id, which every tile's callsign wears; absent or null while it has none. */
  emblem?: string | null;
  /** The emblem's tint, a series hue 1 to 8, which every tile's emblem wears; absent or null for the ink. */
  tint?: number | null;
  /**
   * The shelves of entries the graph does not hold: each member's tile stands on its
   * shelf under the graph, and not in it. Absent, every tile is in the graph.
   * @selector .cycle-map-shelf
   */
  shelves?: readonly CycleMapShelf[];
  /**
   * The measures the map is drawn at.
   * @selector .cycle-map[data-size="full" | "compact" | "titled"]
   * @default "full"
   */
  size?: CycleMapSize;
  /**
   * Measures given whole, in place of `size`'s: how a mockup draws a proposed
   * tile on the real map. The CSS is still `size`'s.
   */
  measures?: CycleMapMeasures;
  /**
   * Fold the map into bands the host's width can hold, in place of one plane
   * that scrolls sideways.
   * @selector .cycle-map[data-wrap]
   * @default false
   */
  wrap?: boolean;
  /**
   * The selected assets' keys (`entryKey`, `sketchKey`). With more than one,
   * the rest of the map draws back, unless its marks open in place.
   * @selector .cycle-map-tile[data-chosen] | .cycle-map-seal[data-chosen] | .cycle-map-plane[data-filtering]
   */
  chosen: ReadonlySet<string>;
  /**
   * A press on a tile or a seal; `shift` is whether Shift was held, `el` is
   * the tile or seal pressed, and `by` is whether a pointer or a key pressed it.
   */
  onPress: (key: string, shift: boolean, el: HTMLElement, by: SectionOpener) => void;
  /** A press on the map's ground. */
  onClear: () => void;
  /**
   * The marks opened in place and what stands in each, in the order they were
   * opened. Absent, the map's marks do not open.
   * @selector .cycle-map-tile[data-open] | .cycle-map-seal[data-open]
   */
  open?: readonly CycleMapOpen[];
  /**
   * How a mark opens in place. `beside` grows the mark's own frame and draws
   * the marks beside it in; `under` stands what opens across the map's whole
   * width under the mark's row, and leaves every mark as it is.
   * @default "beside"
   */
  opening?: "beside" | "under";
  /**
   * A press on the port of the entry with this key, on a map whose marks open:
   * show that entry opened, with `shift` beside the others. Absent, the press
   * is a press on the entry's tile.
   */
  onGoTo?: (key: string, shift: boolean) => void;
  /**
   * The open marks have no room beside each other. The ones in `gives` have to
   * shut, and the ones in `waits` had not begun to open.
   */
  onCrowded?: (gives: readonly string[], waits: readonly string[]) => void;
  /**
   * The focus group the map's marks join, and the order its first mark
   * takes. Absent, no mark is authored into a Tab walk.
   */
  focus?: CycleMapFocus;
}

/** A focus seat for the map's marks: the group, and the first mark's order. */
export interface CycleMapFocus {
  group: string;
  order: number;
}

/** No mark open, one list for every render. */
const NONE_OPEN: readonly CycleMapOpen[] = [];

/** How far apart two planes' orders stand, so a band's marks stay together in the walk. */
const PLANE_ORDER_SPAN = 10_000_000_000;

/** The orders a map's marks may take past its seat: a host's next stop stands at least this far on. */
export const CYCLE_MAP_ORDER_ROOM = PLANE_ORDER_SPAN * 1_000;

/**
 * A mark's place in the walk within its plane: row by row, and left to right
 * along a row. A plane is far narrower, and far shorter, than 100,000 px.
 */
export const cycleMapMarkOrder = (plane: number, top: number, left: number): number =>
  plane * PLANE_ORDER_SPAN + Math.round(top) * 100_000 + Math.round(left);

/**
 * One mark's registration in its host's Tab walk. It draws nothing: the mark
 * wears `data-tug-focusable` with the same id, which is how the engine finds
 * the button to move focus to.
 */
function MapStop({ id, group, order }: { id: string; group: string; order: number }): null {
  useFocusable({ id, group, order });
  return null;
}

/**
 * The engine's store for `useSyncExternalStore`: its snapshot is the loaded
 * engine or null, and a subscriber is told once, when a load it started
 * settles. A failed load tells nobody, so the map stays without wires.
 */
function subscribeEngine(notify: () => void): () => void {
  if (getTuggraphicsSync() !== null) return () => {};
  let live = true;
  loadTuggraphics().then(
    () => {
      if (live) notify();
    },
    () => {},
  );
  return () => {
    live = false;
  };
}

/** A hue the stylesheet has a series tone for, or undefined. */
function seriesOf(hue: number | undefined): number | undefined {
  return hue !== undefined && Number.isInteger(hue) && hue >= 1 && hue <= 8 ? hue : undefined;
}

/**
 * Whether a cycle's want bars tell anything: they do only when its sketches
 * wear two or more want colours. A cycle with one want would draw the same
 * bar under every entry, which says nothing and competes with the seals and
 * wires in that colour, so it draws none.
 */
export function wantBarsTell(hues: Iterable<number | undefined>): boolean {
  const seen = new Set<number>();
  for (const hue of hues) {
    const series = seriesOf(hue);
    if (series !== undefined) seen.add(series);
    if (seen.size > 1) return true;
  }
  return false;
}

export const CycleMap = React.forwardRef<HTMLDivElement, CycleMapProps>(function CycleMap(
  {
    tiles,
    sketches,
    shelves,
    emblem = null,
    tint = null,
    size = "full",
    measures,
    wrap = false,
    chosen,
    onPress,
    onClear,
    open,
    opening = "beside",
    onGoTo,
    onCrowded,
    focus,
    className,
    ...rest
  },
  ref,
) {
  // Every tile is one circle, whatever its number, so a map's measures are
  // its size's alone.
  const asked: CycleMapScale = measures ?? size;
  const titled = size === "titled";
  const tileH = measuresOf(asked).tileH;
  const face = useMemo(
    () => ({ emblem: emblemById(emblem) ?? null, tint, height: callsignHeight(tileH), titled }),
    [emblem, tint, tileH, titled],
  );
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stopId = React.useId();

  // The room a plane has, from the host's measured width. Null until measured,
  // and always null on a map that does not fold. A host too narrow for one disc
  // is not laid out yet: a card's page mounts before the deck gives it a size.
  // A mark opened in that sliver would stand many times its height, so such a
  // width is no measure, and the map keeps the room it had.
  const [room, setRoom] = useState<CycleMapRoom | null>(null);
  const motion = useCycleMapMotion(rootRef, open ?? NONE_OPEN, !wrap || room !== null);
  const opens = open !== undefined;
  // Only a mark that grows where it stands needs room kept for it in its band.
  const beside = opens && opening === "beside";
  // How much taller each plane stands for the arcs open under its rows, summed
  // on the root for a host that caps the map's height.
  const gains = useRef(new Map<HTMLElement, number>()).current;
  const gained = (plane: HTMLElement, by: number): void => {
    gains.set(plane, by);
    let all = 0;
    for (const [el, one] of gains) {
      if (el.isConnected) all += one;
      else gains.delete(el);
    }
    rootRef.current?.style.setProperty("--tugx-cycle-map-under", `${all}px`);
  };
  // Opening a mark changes no width, so the map keeps its bands and shelves
  // through it. It is cut again only when its host is resized.
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!wrap) setRoom(null);
    if (el === null || !wrap) return;
    const fit = (): void => {
      if (el.clientWidth < CYCLE_DISC) return;
      // What an arc opens under its row is as wide as the map, where the room
      // is whole columns.
      el.style.setProperty("--tugx-cycle-map-across", `${el.clientWidth}px`);
      const next = cycleMapRoom(el.clientWidth, asked, beside);
      setRoom((held) => (held !== null && held.width === next.width && held.opens === next.opens ? held : next));
    };
    let unmeasured = el.clientWidth < CYCLE_DISC;
    fit();
    const observer = new ResizeObserver(() => {
      // The first real width is drawn in the frame that has it, never after.
      if (unmeasured && el.clientWidth >= CYCLE_DISC) {
        unmeasured = false;
        flushSync(fit);
      } else fit();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [wrap, asked, beside]);

  // What each sketch follows, read once for the whole cycle. Every band draws
  // its links from this, never from the sketches that happen to be on it.
  const follows = useMemo(() => cycleMapFollows(sketches), [sketches]);

  // The tiles on a shelf stand under the graph, and the graph is drawn
  // without them, so no wire runs to or from one.
  const shelved = useMemo(() => new Set((shelves ?? []).flatMap((s) => s.members)), [shelves]);
  const graphed = useMemo(
    () => (shelved.size === 0 ? tiles : tiles.filter((t) => !shelved.has(t.n))),
    [tiles, shelved],
  );
  const byN = useMemo(() => new Map(tiles.map((t) => [t.n, t])), [tiles]);

  // The bands the room holds, and the measures every plane and shelf is drawn
  // at: a titled map's tiles take the width that fills it.
  const { bands: folded, scale } = useMemo(
    () =>
      fitCycleMap(
        graphed,
        sketches.map((s) => s.letter),
        follows,
        room,
        asked,
      ),
    [graphed, sketches, follows, room, asked],
  );
  const bands = useMemo(() => {
    const byLetter = new Map(sketches.map((s) => [s.letter, s]));
    return folded.map((band) => ({
      sources: band.sources,
      sketches: band.sketches.map((letter) => byLetter.get(letter)!),
      carried: band.carried,
      exits: band.exits,
      sketchExits: band.sketchExits,
    }));
  }, [folded, sketches]);
  // Each entry with a wire still waited on wears a tint of its own on those
  // wires, its port and its exit mark, from the series no want wears.
  const tints = useMemo(
    () =>
      cycleMapTints(
        folded,
        (n) => cycleTileMet(byN.get(n)),
        sketches.map((s) => seriesOf(s.hue)),
      ),
    [folded, byN, sketches],
  );

  // The bar along a tile's foot: each want the entry came from, once. It is
  // read off the whole cycle's record of the entry, since a band seals only
  // the sketches an entry heads there, and never drops its colour. A cycle
  // with one want draws no bars at all (`wantBarsTell`).
  const hueOf = useMemo(() => new Map(sketches.map((s) => [s.letter, seriesOf(s.hue)])), [sketches]);
  const barsOf = useMemo(
    () => {
      if (!wantBarsTell(hueOf.values())) return new Map<number, readonly number[]>();
      return new Map(
        tiles.map((t) => [
          t.n,
          [...new Set(t.from.map((letter) => hueOf.get(letter)))].filter((h): h is number => h !== undefined),
        ]),
      );
    },
    [tiles, hueOf],
  );

  // The wires into one tile are lit: the tile under the pointer, or else the
  // single chosen tile, or every open one on a map whose marks open. A port
  // under the pointer lights the wires out of it instead. Which mark the pointer is on is appearance, so it lives in a ref
  // and reaches the wires as a DOM write.
  const pointedRef = useRef<number | null>(null);
  const chosenTiles = opens || chosen.size === 1 ? tiles.filter((t) => chosen.has(entryKey(t.n))).map((t) => t.n) : [];
  const chosenRef = useRef(chosenTiles);
  chosenRef.current = chosenTiles;

  const light = (): void => {
    const root = rootRef.current;
    if (root === null) return;
    const pointed = pointedRef.current;
    const hot = (pointed !== null ? [pointed] : chosenRef.current).map(String);
    // A port's number is its entry's past `CYCLE_MAP_PORT`: its wires leave it.
    const side = pointed !== null && isCycleMapPort(pointed) ? "from" : "to";
    for (const wire of root.querySelectorAll<SVGGElement>(".cycle-map-wire")) {
      // `data-to` and `data-from` name every mark at each end: one, or a block's members.
      if ((wire.dataset[side] ?? "").split(" ").some((n) => hot.includes(n))) wire.setAttribute("data-hot", "");
      else wire.removeAttribute("data-hot");
    }
  };

  // After every render, so wires drawn afresh and a changed selection are lit
  // before paint.
  useLayoutEffect(light);

  const point = (n: number | null): void => {
    pointedRef.current = n;
    light();
  };

  // A press on a reference is a press on the mark it stands for, an entry's
  // tile or a sketch's seal, on whichever band that stands, and brings it into
  // view. A reference carries no key of its own, so the key finds the mark.
  const pressReference = (key: string, shift: boolean, el: HTMLElement, by: SectionOpener): void => {
    if (onGoTo !== undefined) {
      onGoTo(key, shift);
      return;
    }
    const mark = rootRef.current?.querySelector<HTMLElement>(`[data-mark][data-key="${key}"]`) ?? null;
    mark?.scrollIntoView({ block: "nearest", inline: "nearest" });
    onPress(key, shift, mark ?? el, by);
  };

  // The hover's copy. Every tile's copy is drawn once, hidden, on the
  // canvas's overlay, which no scroller clips; pointing at a tile places its
  // copy over the tile's callsign and shows it. Which tile is covered is
  // appearance, so it lives in a ref and reaches the copy as DOM writes.
  //
  // A body page's overlay is its own card's box, so a copy shown there is
  // cut at the card's edge. In a body the copy is laid out here, hidden, and
  // sent as the card's float (`card.float`), which the overlay page draws
  // over every card at the same place (`overlay/overlay-float-drawer.ts`).
  const overlay = useCanvasOverlay();
  const copiesRef = useRef<HTMLDivElement | null>(null);
  const tileCopy = useTileCopy();

  const reveal = (at: HTMLElement | null): void => {
    // An opened mark says beside its disc all its copy would.
    const tile = at?.dataset.open === undefined ? at : null;
    const was = tileCopy.covered();
    if (was === tile && tile !== null) return;
    tileCopy.hide();
    if (tile === null) return;
    const copy = copiesRef.current?.querySelector<HTMLElement>(`.cycle-map-copy[data-key="${tile.dataset.key}"]`) ?? null;
    if (copy !== null) tileCopy.show(tile, copy);
  };

  // A render may move the covered tile, or redraw it: the copy follows it.
  const recover = (): void => {
    const was = tileCopy.covered();
    if (was === null) return;
    const key = was.dataset.key;
    reveal(null);
    reveal(rootRef.current?.querySelector<HTMLElement>(`.cycle-map-tile[data-key="${key}"]`) ?? null);
  };
  useLayoutEffect(recover);

  return (
    <div
      ref={(el) => {
        rootRef.current = el;
        if (typeof ref === "function") ref(el);
        else if (ref !== null) ref.current = el;
      }}
      data-slot="cycle-map"
      className={cn("cycle-map", className)}
      {...rest}
      data-size={size}
      data-wrap={wrap || undefined}
      onPointerOver={(e) => {
        if (!titled) reveal((e.target as Element).closest<HTMLElement>(".cycle-map-tile[data-key]"));
      }}
      onPointerLeave={() => reveal(null)}
      onClick={(e) => {
        // The ground only: a press on a tile or a seal has its own meaning.
        if (!(e.target as Element).closest("button")) onClear();
      }}
    >
      {bands.map((band, i) => (
        <CycleMapPlane
          key={i}
          plane={i}
          stops={focus !== undefined ? { ...focus, id: stopId } : undefined}
          sources={band.sources}
          byN={byN}
          sketches={band.sketches}
          follows={follows}
          carried={band.carried}
          exits={band.exits}
          sketchExits={band.sketchExits}
          tints={tints}
          room={room}
          scale={scale}
          chosen={chosen}
          barsOf={barsOf}
          face={face}
          onPress={onPress}
          onPressReference={pressReference}
          onPoint={point}
          open={open}
          opening={opening}
          motion={motion}
          onCrowded={onCrowded}
          onGained={gained}
        />
      ))}
      {(shelves ?? []).map((shelf, i) => (
        <CycleMapShelfPlane
          key={shelf.key}
          plane={bands.length + i}
          stops={focus !== undefined ? { ...focus, id: stopId } : undefined}
          shelf={shelf}
          tiles={shelf.members.map((n) => byN.get(n)).filter((t): t is CycleMapTile => t !== undefined)}
          room={room}
          scale={scale}
          chosen={chosen}
          barsOf={barsOf}
          face={face}
          onPress={onPress}
          open={open}
          opening={opening}
          motion={motion}
          onCrowded={onCrowded}
          onGained={gained}
        />
      ))}
      {createPortal(
        <div ref={copiesRef} className="cycle-map-copies" data-slot="cycle-map-copies" data-size={size} aria-hidden="true">
          {(titled ? [] : tiles).map((tile) => (
            <div key={tile.n} className="cycle-map-copy" data-key={entryKey(tile.n)}>
              <TileCallsign tile={tile} face={face} chosen={chosen.has(entryKey(tile.n))} copy />
              <CopyBadgeWatch tile={tile} onChange={recover} />
            </div>
          ))}
        </div>,
        overlay,
      )}
    </div>
  );
});

/* ---------------------------------------------------------------------------
 * CycleMapPlane
 * ---------------------------------------------------------------------------*/

/** One plane of the map: the whole of an unfolded map, or one band of a folded one. */
function CycleMapPlane({
  sources,
  byN,
  sketches,
  follows,
  carried,
  exits,
  sketchExits,
  tints,
  room,
  scale,
  chosen,
  barsOf,
  face,
  onPress,
  onPressReference,
  onPoint,
  open,
  opening,
  motion,
  onCrowded,
  onGained,
  plane,
  stops,
}: {
  /** Which plane of the map this is, from 0. */
  plane: number;
  /** The host's focus seat and the map's id for its stops, or undefined. */
  stops: (CycleMapFocus & { id: string }) | undefined;
  /** The plane's marks as the layout reads them: its ports, then its entries. */
  sources: readonly CycleMapSource[];
  /** Every tile of the map, by number: a port is read through the entry it stands for. */
  byN: ReadonlyMap<number, CycleMapTile>;
  sketches: readonly CycleMapSketch[];
  /** What each sketch of the whole cycle follows, by letter. */
  follows: ReadonlyMap<string, string>;
  /** The letters drawn on this plane only as references, their seals being on an earlier one. */
  carried: readonly string[];
  /** Each entry on this plane a later band waits on, to the entries that wait on it. */
  exits: ReadonlyMap<number, readonly number[]>;
  /** The letters sealed on this plane that a later band refers to. */
  sketchExits: readonly string[];
  /** Each entry's tint, by its number, for an entry with a wire still waited on (`cycleMapTints`). */
  tints: ReadonlyMap<number, number>;
  /** The room the host has, so a fan can be drawn as a block; null on a map that does not fold. */
  room: CycleMapRoom | null;
  scale: CycleMapScale;
  chosen: ReadonlySet<string>;
  /** Each entry's wants' colours, by its number. */
  barsOf: ReadonlyMap<number, readonly number[]>;
  /** The cycle's emblem and its tint, which every tile's callsign wears. */
  face: TileLook;
  onPress: (key: string, shift: boolean, el: HTMLElement, by: SectionOpener) => void;
  /** A press on a reference to the mark with this key. */
  onPressReference: (key: string, shift: boolean, el: HTMLElement, by: SectionOpener) => void;
  /** The tile the pointer is on, a port's own number for a port, or null once it leaves. */
  onPoint: (n: number | null) => void;
  /** The map's opened marks, on this plane or not; undefined on a map whose marks do not open. */
  open: readonly CycleMapOpen[] | undefined;
  opening: "beside" | "under";
  motion: CycleMapMotion;
  onCrowded: CycleMapProps["onCrowded"];
  /** How much taller a plane stands for the arcs open under its rows. */
  onGained: (plane: HTMLElement, gained: number) => void;
}): React.ReactElement {
  const { layout, letters } = useMemo(() => {
    const sealed = sealCycleMap(
      sources,
      sketches.map((s) => s.letter),
      follows,
      carried,
    );
    return {
      layout: layoutCycleMap(sealed.entries, room === null ? { size: scale } : { room, size: scale }),
      letters: sealed.letters,
    };
  }, [sources, sketches, follows, carried, room, scale]);
  const geometry = useMemo(() => cycleMapGeometry(layout, scale), [layout, scale]);
  const byLetter = useMemo(() => new Map(sketches.map((s) => [s.letter, s])), [sketches]);
  // A wire is met when every entry it leaves meets its waits; a port's wire, when
  // the entry it stands for does.
  const met = useMemo(
    () => geometry.strokes.map((s) => s.fromAll.every((n) => cycleTileMet(byN.get(cycleMapPortEntry(n))))),
    [geometry, byN],
  );
  // The diagram pen draws the wires, once the lazy engine has loaded; until
  // then the plane draws its marks alone. No wire is dashed: a met one is
  // told from one still waited on by its tone, and a link is dotted by its CSS.
  const engine = useSyncExternalStore(subscribeEngine, getTuggraphicsSync);
  const drawn = useMemo(
    () =>
      engine === null
        ? null
        : drawCycleMapWires((source) => engine.map_wires(source), geometry.strokes, scale),
    [engine, geometry, scale],
  );

  // The marks that open on this plane, by key: a reference is no mark of its
  // own, and what it stands for opens on its own band.
  const openable = useMemo(
    () =>
      new Map(
        geometry.boxes.flatMap((box): [string, CycleMapBox][] => {
          if (isCycleMapPort(box.n)) return [];
          if (!box.seal) return [[entryKey(box.n), box]];
          const letter = letters.get(box.n)!;
          return carried.includes(letter) ? [] : [[sketchKey(letter), box]];
        }),
      ),
    [geometry, letters, carried],
  );
  const planeRef = useRef<HTMLDivElement | null>(null);
  const spreadOf = useMemo(
    () =>
      (sets: readonly (readonly CycleMapOpening[])[]) => spreadCycleMap(layout, scale, sets, room?.width ?? Infinity),
    [layout, scale, room],
  );
  usePlaneOpening(planeRef, motion, {
    numberOf: (key) => openable.get(key)?.n,
    spreadOf,
    onCrowded,
    placesOf: (spread, openings) => {
      const now = spread === null ? geometry : cycleMapBetween(spread, openings.map(({ grown }) => grown));
      return {
        width: now.width,
        height: now.height,
        boxes: now.boxes,
        frames: now.blocks,
        wires:
          spread === null || engine === null
            ? drawn
            : drawCycleMapWires((source) => engine.map_wires(source), now.strokes, scale),
        narrowed: narrowedIn(face.titled ? spread : null, now.boxes, openings),
      };
    },
  });
  usePlaneUnder(planeRef, motion, {
    numberOf: (key) => openable.get(key)?.n,
    onGained,
    placesOf: (openings) => {
      const plan = cycleMapUnder(geometry.boxes, openings);
      const now = cycleMapWithUnder(geometry, plan);
      return {
        plan,
        plane: {
          width: now.width,
          height: now.height,
          boxes: now.boxes,
          frames: now.blocks,
          wires: engine === null ? drawn : drawCycleMapWires((source) => engine.map_wires(source), now.strokes, scale),
          narrowed: null,
        },
      };
    },
  });
  const under = opening === "under";
  const openHere = openOn(open, openable);
  /** A mark's exit, when a later band refers to it: an entry's in its tint, a sketch's in its want's colour. */
  const exitOf = (box: CycleMapBox): React.ReactElement | null => {
    if (!box.seal) return exits.has(box.n) ? <MapExit past={cycleMapExitPast(geometry, box)} tint={tints.get(box.n)} /> : null;
    const letter = letters.get(box.n)!;
    return sketchExits.includes(letter) ? (
      <MapExit past={cycleMapExitPast(geometry, box)} hue={seriesOf(byLetter.get(letter)?.hue)} />
    ) : null;
  };

  return (
    <div
      ref={planeRef}
      className="cycle-map-plane"
      data-filtering={(open === undefined && chosen.size > 1) || undefined}
      style={{ width: geometry.width, height: geometry.height }}
    >
      {geometry.blocks.map((block) => (
        <div
          key={block.members[0]}
          className="cycle-map-block"
          data-slot="cycle-map-block"
          aria-hidden
          style={{ left: block.left, top: block.top, width: block.width, height: block.height }}
        />
      ))}
      <svg className="cycle-map-wires" width={geometry.width} height={geometry.height} aria-hidden>
        {geometry.strokes.map((stroke, i) => {
          const wire = drawn?.[i];
          if (wire === undefined || wire === null) return null;
          const [cx, cy, r] = wire.origin;
          return (
            <g
              key={`${stroke.from}-${stroke.to}`}
              className="cycle-map-wire"
              data-wire={i}
              data-to={stroke.toAll.join(" ")}
              data-from={stroke.fromAll.join(" ")}
              data-sketch={stroke.from < 0 || undefined}
              data-lineage={stroke.to < 0 || undefined}
              data-met={met[i] || undefined}
              data-hue={stroke.from < 0 ? seriesOf(byLetter.get(letters.get(stroke.from)!)?.hue) : undefined}
              data-tint={
                // A wire waited on wears the tint of the one entry it leaves; one
                // out of a block speaks for several, and stays in the muted ink.
                !met[i] && stroke.from >= 0 && stroke.fromAll.length === 1
                  ? tints.get(cycleMapPortEntry(stroke.from))
                  : undefined
              }
            >
              <circle className="cycle-map-wire-origin" cx={cx} cy={cy} r={r} />
              <path
                className="cycle-map-wire-line"
                d={wire.line}
                strokeWidth={wire.width}
              />
              <path className="cycle-map-wire-head" d={wire.head} />
            </g>
          );
        })}
      </svg>
      {under ? <UnderOpenings open={openHere} pad={measuresOf(scale).pad} /> : null}
      {(under ? [] : [...openHere]).map(([box, one]) => (
        <CycleMapOpened
          key={one.key}
          open={one}
          box={box}
          disc={discIn(box, face.titled)}
          words={
            face.titled ? (
              box.seal ? (
                <MarkWords quiet across={box.width}>{byLetter.get(letters.get(box.n)!)?.want}</MarkWords>
              ) : (
                <TileWords tile={byN.get(box.n)!} across={box.width} />
              )
            ) : null
          }
          exit={exitOf(box)}
        />
      ))}
      {geometry.boxes.map((box) => {
        const isOpen = !under && openHere.has(box);
        const place = placeOf(box, isOpen, face.titled);
        // The mark's stop in the host's walk, when the host seats the map.
        const stopOf = (key: string): { id: string; order: number } | undefined =>
          stops !== undefined
            ? { id: `${stops.id}:${plane}:${key}`, order: stops.order + cycleMapMarkOrder(plane, box.top, box.left) }
            : undefined;
        if (box.seal) {
          const letter = letters.get(box.n)!;
          const sketch = byLetter.get(letter);
          const key = sketchKey(letter);
          const name = sketch !== undefined && sketch.want !== "" ? `Sketch ${letter}, ${sketch.want}` : `Sketch ${letter}`;
          if (carried.includes(letter)) {
            return (
              <MapReference
                key={box.n}
                holds={letter}
                name={name}
                hue={seriesOf(sketch?.hue)}
                place={place}
                mark={box.n}
                onPress={(shift, el, by) => onPressReference(key, shift, el, by)}
              />
            );
          }
          const stop = stopOf(key);
          const seal = (
            <TugSeal variant="tile" pressable={!face.titled} hue={seriesOf(sketch?.hue)} className="cycle-map-seal-face">
              {letter}
            </TugSeal>
          );
          return (
            <TugTooltip key={box.n} content={sketch?.want ?? `Sketch ${letter}`}>
              <TugPressable
                className={cn("cycle-map-seal", face.titled && "cycle-map-seal-titled")}
                data-key={key}
                data-chosen={chosen.has(key) || undefined}
                data-mark={box.n}
                data-open={isOpen || undefined}
                aria-expanded={open === undefined || under ? undefined : isOpen}
                data-tug-focusable={stop?.id}
                // A focus stop: a click places the key view here, as it always did.
                stealsFocusOnClick
                aria-label={face.titled ? name : `Sketch ${letter}`}
                style={place}
                onClick={(e) => onPress(key, e.shiftKey, e.currentTarget, openerOf(e))}
              >
                {face.titled ? (
                  <>
                    <span className="cycle-map-mark-disc">{seal}</span>
                    <MarkWords quiet across={box.width}>{sketch?.want}</MarkWords>
                  </>
                ) : (
                  seal
                )}
                {isOpen ? null : exitOf(box)}
                {stop !== undefined && stops !== undefined ? <MapStop id={stop.id} group={stops.group} order={stop.order} /> : null}
              </TugPressable>
            </TugTooltip>
          );
        }
        if (isCycleMapPort(box.n)) {
          const n = cycleMapPortEntry(box.n);
          const label = byN.get(n)?.label;
          return (
            <MapReference
              key={box.n}
              holds={String(n)}
              name={`Waits on ${label !== undefined ? `${n}, ${label}` : n}`}
              tint={tints.get(n)}
              place={place}
              mark={box.n}
              onPress={(shift, el, by) => onPressReference(entryKey(n), shift, el, by)}
              {...(byN.get(n)?.sessionId !== undefined ? { session: byN.get(n)!.sessionId! } : {})}
              shown={chosen.has(entryKey(n))}
              onPoint={(on) => onPoint(on ? box.n : null)}
            />
          );
        }
        const tile = byN.get(box.n)!;
        return (
          <MapTile
            key={box.n}
            tile={tile}
            place={place}
            across={box.width}
            open={isOpen}
            expanded={open === undefined ? undefined : openHere.has(box)}
            chosen={chosen}
            bars={barsOf.get(tile.n) ?? []}
            exit={isOpen ? null : exitOf(box)}
            face={face}
            stop={stopOf(entryKey(tile.n))}
            group={stops?.group}
            onPress={onPress}
            onPoint={onPoint}
          />
        );
      })}
    </div>
  );
}

/* ---------------------------------------------------------------------------
 * CycleMapShelfPlane
 * ---------------------------------------------------------------------------*/

/**
 * One shelf under the graph: its heading, the block's frame, and its tiles on
 * a grid as wide as the host's room. No wire runs in or out, so no tile on
 * it lights one.
 */
function CycleMapShelfPlane({
  shelf,
  tiles,
  room,
  scale,
  chosen,
  barsOf,
  face,
  onPress,
  open,
  opening,
  motion,
  onCrowded,
  onGained,
  plane,
  stops,
}: {
  shelf: CycleMapShelf;
  /** The shelf's tiles, in its order. */
  tiles: readonly CycleMapTile[];
  plane: number;
  stops: (CycleMapFocus & { id: string }) | undefined;
  /** The room the host has, which breaks the shelf into rows; null on a map that does not fold. */
  room: CycleMapRoom | null;
  scale: CycleMapScale;
  chosen: ReadonlySet<string>;
  barsOf: ReadonlyMap<number, readonly number[]>;
  face: TileLook;
  onPress: (key: string, shift: boolean, el: HTMLElement, by: SectionOpener) => void;
  /** The map's opened marks, on this shelf or not; undefined on a map whose marks do not open. */
  open: readonly CycleMapOpen[] | undefined;
  opening: "beside" | "under";
  motion: CycleMapMotion;
  onCrowded: CycleMapProps["onCrowded"];
  /** How much taller a plane stands for the arcs open under its rows. */
  onGained: (plane: HTMLElement, gained: number) => void;
}): React.ReactElement {
  const geometry = useMemo(
    () => cycleMapShelfGeometry(tiles.map((t) => t.n), room, scale),
    [tiles, room, scale],
  );
  const byN = useMemo(() => new Map(tiles.map((t) => [t.n, t])), [tiles]);
  const { head, frame } = geometry;
  const openable = useMemo(() => new Map(geometry.boxes.map((box) => [entryKey(box.n), box])), [geometry]);
  const shelfRef = useRef<HTMLDivElement | null>(null);
  const spreadOf = useMemo(
    () =>
      (sets: readonly (readonly CycleMapOpening[])[]) => spreadCycleMapShelf(geometry, scale, sets, room?.width ?? Infinity),
    [geometry, scale, room],
  );
  usePlaneOpening(shelfRef, motion, {
    numberOf: (key) => openable.get(key)?.n,
    spreadOf,
    onCrowded,
    placesOf: (spread, openings) => {
      const now = spread === null ? geometry : cycleMapShelfBetween(spread, openings.map(({ grown }) => grown));
      return {
        width: now.width,
        height: now.height,
        boxes: now.boxes,
        frames: [now.frame],
        wires: null,
        narrowed: narrowedIn(face.titled ? spread : null, now.boxes, openings),
      };
    },
  });
  usePlaneUnder(shelfRef, motion, {
    numberOf: (key) => openable.get(key)?.n,
    onGained,
    placesOf: (openings) => {
      const plan = cycleMapUnder(geometry.boxes, openings);
      return {
        plan,
        plane: {
          width: geometry.width,
          height: geometry.height + plan.gained,
          boxes: geometry.boxes.map((box) => ({ ...box, top: plan.down(box.top) })),
          frames: [rectUnder(plan, geometry.frame)],
          wires: null,
          narrowed: null,
        },
      };
    },
  });
  const under = opening === "under";
  const openHere = openOn(open, openable);
  return (
    <div
      ref={shelfRef}
      className="cycle-map-plane cycle-map-shelf"
      data-slot="cycle-map-shelf"
      data-filtering={(open === undefined && chosen.size > 1) || undefined}
      style={{ minWidth: geometry.width, height: geometry.height }}
    >
      <div className="cycle-map-shelf-head" style={{ left: head.left, top: head.top, height: head.height }}>
        <TugTooltip content={shelf.heading} truncated>
          <span className="cycle-map-shelf-words">{shelf.heading}</span>
        </TugTooltip>
      </div>
      <div
        className="cycle-map-block"
        data-slot="cycle-map-shelf-frame"
        aria-hidden
        style={{ left: frame.left, top: frame.top, width: frame.width, height: frame.height }}
      />
      {under ? <UnderOpenings open={openHere} pad={measuresOf(scale).pad} /> : null}
      {(under ? [] : [...openHere]).map(([box, one]) => (
        <CycleMapOpened
          key={one.key}
          open={one}
          box={box}
          disc={discIn(box, face.titled)}
          words={face.titled ? <TileWords tile={byN.get(box.n)!} across={box.width} /> : null}
          exit={null}
        />
      ))}
      {geometry.boxes.map((box) => {
        const isOpen = !under && openHere.has(box);
        const tile = byN.get(box.n)!;
        const key = entryKey(tile.n);
        return (
          <MapTile
            key={box.n}
            tile={tile}
            place={placeOf(box, isOpen, face.titled)}
            across={box.width}
            open={isOpen}
            expanded={open === undefined ? undefined : openHere.has(box)}
            chosen={chosen}
            bars={barsOf.get(tile.n) ?? []}
            face={face}
            stop={
              stops !== undefined
                ? { id: `${stops.id}:${plane}:${key}`, order: stops.order + cycleMapMarkOrder(plane, box.top, box.left) }
                : undefined
            }
            group={stops?.group}
            onPress={onPress}
          />
        );
      })}
    </div>
  );
}

/**
 * The arcs open under a plane's rows, from the map's one left edge to its
 * host's right one. Every join is drawn before any opening, so one that passes
 * an opening on its way to its own runs behind it.
 */
function UnderOpenings({
  open,
  pad,
}: {
  open: ReadonlyMap<CycleMapBox, CycleMapOpen>;
  pad: number;
}): React.ReactElement {
  return (
    <>
      {[...open].map(([box, one]) => (
        <span key={`join ${one.key}`} className="cycle-map-under-join" data-join={box.n} aria-hidden />
      ))}
      {[...open].map(([, one]) => (
        <CycleMapUnderOpening key={one.key} open={one} left={pad} />
      ))}
    </>
  );
}

/**
 * What each titled mark of a plane shows of itself where it stands `now`, or
 * null on a plane none narrows on. A mark that opens keeps the words it had
 * before it did: they fade as its detail comes in.
 */
function narrowedIn(
  spread: { steps: readonly { boxes: readonly CycleMapBox[] }[] } | null,
  now: readonly CycleMapBox[],
  openings: readonly PlaneOpening[],
): CycleMapNarrowed[] | null {
  if (spread === null) return null;
  const at = cycleMapAlong(openings.map(({ grown }) => grown));
  return now.map((box, i) => {
    const closed = spread.steps[0]!.boxes[i]!.width;
    const opens = openings.findIndex(({ n }) => n === box.n);
    const shown = at((step) => wordsShownAt(closed, spread.steps[opens === -1 ? step : Math.min(step, opens)]!.boxes[i]!.width));
    return cycleMapNarrowed(closed, box.width, shown);
  });
}

/** The marks open on one plane, by their boxes there. */
function openOn(
  open: readonly CycleMapOpen[] | undefined,
  openable: ReadonlyMap<string, CycleMapBox>,
): ReadonlyMap<CycleMapBox, CycleMapOpen> {
  return new Map(
    (open ?? []).flatMap((one): [CycleMapBox, CycleMapOpen][] => {
      const box = openable.get(one.key);
      return box === undefined ? [] : [[box, one]];
    }),
  );
}

/**
 * Where a mark's disc stands in its box: all of a disc mark's, and on a titled
 * one just inside its edge and padding (`.cycle-map-tile-titled` in
 * `cycle-map.css`), centred on its height.
 */
function discIn(box: CycleMapBox, titled: boolean): { left: number; top: number } {
  return titled ? { left: CYCLE_MAP_DISC_INSET, top: (box.height - CYCLE_DISC) / 2 } : { left: 0, top: 0 };
}

/**
 * Where a mark's button stands: its box, or, while the mark is open, its disc
 * alone, at the box's top-left corner wherever the plane writes that. The frame
 * under it takes the rest of the box.
 * The disc is set in by margins, so `left` and `top` are the box's either way:
 * as one mark shuts and the next opens, the plane writes the closed map over
 * what React has just drawn open.
 */
function placeOf(box: CycleMapBox, open: boolean, titled: boolean): React.CSSProperties {
  if (!open) return { left: box.left, top: box.top, width: box.width, height: box.height };
  const disc = discIn(box, titled);
  return {
    left: box.left,
    top: box.top,
    width: CYCLE_DISC,
    height: CYCLE_DISC,
    marginInlineStart: disc.left,
    marginBlockStart: disc.top,
  };
}

/* ---------------------------------------------------------------------------
 * MapTile
 * ---------------------------------------------------------------------------*/

/**
 * One entry's tile on the map, in the graph or on a shelf: the entry's
 * compact callsign with its badge, a bar for each want it came from, the
 * exit mark when a later band waits on it, and, when the host
 * seats the map, its stop in the walk. The press, the tooltip and the
 * accessible name are the tile's; the callsign inside it only draws.
 */
function MapTile({
  tile,
  place,
  across,
  open,
  expanded,
  chosen,
  bars,
  exit = null,
  face,
  stop,
  group,
  onPress,
  onPoint,
}: {
  tile: CycleMapTile;
  place: React.CSSProperties;
  /** How wide it is closed, in px, which its words are laid out for. */
  across: number;
  /** Whether its own frame is open, so its button is its disc alone. */
  open: boolean;
  /** Whether what it opens is open, here or under its row; undefined on a map whose marks do not open. */
  expanded: boolean | undefined;
  chosen: ReadonlySet<string>;
  bars: readonly number[];
  /** The exit mark past its corner, when a later band of a folded map waits on it. */
  exit?: React.ReactElement | null;
  /** The cycle's emblem and its tint, which the tile's callsign wears. */
  face: TileLook;
  /** Its stop's id and order, when the host seats the map. */
  stop: { id: string; order: number } | undefined;
  /** The focus group its stop joins. */
  group: string | undefined;
  onPress: (key: string, shift: boolean, el: HTMLElement, by: SectionOpener) => void;
  /** The tile the pointer is on, for a tile with wires into it. */
  onPoint?: (n: number | null) => void;
}): React.ReactElement {
  const key = entryKey(tile.n);
  const isChosen = chosen.has(key);
  const label = cycleTileLabel(tile.label, useCycleSessionWaits(tile.state, tile.sessionId));
  const follow = useFollowMark(tile.sessionId, isChosen);
  const callsign = <TileCallsign tile={tile} face={face} chosen={isChosen} pressable={!face.titled} />;
  const wants =
    bars.length > 0 ? (
      <span className="cycle-map-tile-wants" aria-hidden="true">
        {bars.map((hue) => (
          <span key={hue} data-hue={hue} />
        ))}
      </span>
    ) : null;
  return (
    <TugTooltip content={label}>
      <TugPressable
        className={cn("cycle-map-tile", face.titled && "cycle-map-tile-titled")}
        data-key={key}
        data-kind={tile.kind}
        data-state={tile.state}
        data-chosen={isChosen || undefined}
        data-mark={tile.n}
        data-open={open || undefined}
        aria-expanded={expanded}
        data-tug-focusable={stop?.id}
        stealsFocusOnClick
        aria-label={`${tile.n}, ${label}`}
        {...follow}
        style={place}
        onClick={(e) => onPress(key, e.shiftKey, e.currentTarget, openerOf(e))}
        {...(onPoint !== undefined
          ? { onPointerEnter: () => onPoint(tile.n), onPointerLeave: () => onPoint(null) }
          : {})}
      >
        {stop !== undefined && group !== undefined ? <MapStop id={stop.id} group={group} order={stop.order} /> : null}
        {face.titled ? (
          <>
            <span className="cycle-map-mark-disc">
              {callsign}
              {wants}
            </span>
            <TileWords tile={tile} across={across} />
          </>
        ) : (
          <>
            {callsign}
            {wants}
          </>
        )}
        {exit}
      </TugPressable>
    </TugTooltip>
  );
}

/**
 * The mark past a tile's or a seal's corner that says a later band refers to
 * it: in the tint its entry's wires wear, or in its sketch's colour. It stands
 * `past` px out, clear of the wires beside the mark.
 */
function MapExit({ past, tint, hue }: { past: number; tint?: number | undefined; hue?: number | undefined }): React.ReactElement {
  return (
    <span
      className="cycle-map-exit"
      data-slot="cycle-map-exit"
      data-tint={tint}
      data-hue={hue}
      style={{ left: `calc(100% + ${past}px)` }}
      aria-hidden="true"
    >
      <CornerRightDown aria-hidden />
    </span>
  );
}

/** What a titled tile says beside its disc. */
function TileWords({ tile, across }: { tile: CycleMapTile; across: number }): React.ReactElement {
  return (
    <MarkWords quiet={tile.state === "joined" || tile.state === "stub"} across={across}>
      {tile.title ?? tile.label}
    </MarkWords>
  );
}

/**
 * A titled mark's words, two lines of them at most. The mark's tooltip says
 * them whole. `quiet` is for landed work, work not yet briefed, and what a
 * sketch wants, which stand back from what is running or can run. They are laid
 * out for a mark `across` px wide, and cut where it stands narrower beside an
 * open one, so they do not wrap again.
 */
function MarkWords({
  quiet,
  across,
  children,
}: {
  quiet: boolean;
  across: number;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <span className="cycle-map-mark-clip">
      <span
        className="cycle-map-mark-words"
        data-slot="cycle-map-mark-words"
        data-quiet={quiet || undefined}
        style={{ inlineSize: across - CYCLE_MAP_WORDS_INSET }}
      >
        {children}
      </span>
    </span>
  );
}

/* ---------------------------------------------------------------------------
 * MapReference
 * ---------------------------------------------------------------------------*/

/**
 * A link across a fold, on the later band: a dashed circle in the muted ink
 * holding the number of the entry or the letter of the sketch it stands for,
 * with a corner arrow on its rim, in the seat the layout gave it, where its
 * wire leaves. It holds no words at any size, since the mark that says them is
 * on the band above. It is not a tile or a seal: it wears no state mark and no
 * edge in a state's colour, and whether its entry has landed is said by the
 * wire out of it.
 *
 * It acts for the mark it stands for: a press is a press there, hovering a
 * port lights its wires, and its tooltip names the entry or the sketch. It
 * takes no focus on a click and is no stop in the Tab walk, so a mark is one
 * stop wherever it is referred to.
 */
function MapReference({
  holds,
  name,
  tint,
  hue,
  place,
  mark,
  onPress,
  session,
  shown = false,
  onPoint,
}: {
  /** What the disc holds: an entry's number or a sketch's letter. */
  holds: string;
  /** Its accessible name, which its tooltip says too. */
  name: string;
  /** The tint an entry's wires still waited on wear, which its port wears too. */
  tint?: number | undefined;
  /** A sketch's colour, by its series. */
  hue?: number | undefined;
  place: React.CSSProperties;
  /** Its own number in the plane's layout. */
  mark: number;
  onPress: (shift: boolean, el: HTMLElement, by: SectionOpener) => void;
  /** The session of the entry it stands for, when that has one. */
  session?: string;
  /** Whether that entry is chosen. */
  shown?: boolean;
  /** Whether the pointer is on it, for one whose wires light. */
  onPoint?: (on: boolean) => void;
}): React.ReactElement {
  const follow = useFollowMark(session, shown);
  return (
    <span className="cycle-map-port" data-slot="cycle-map-port" data-port={holds} data-mark={mark} style={place}>
      <TugTooltip content={name}>
        <TugPressable
          className="cycle-map-port-chip"
          {...follow}
          data-tint={tint}
          data-hue={hue}
          tabIndex={-1}
          aria-label={name}
          onClick={(e) => onPress(e.shiftKey, e.currentTarget, openerOf(e))}
          {...(onPoint !== undefined
            ? { onPointerEnter: () => onPoint(true), onPointerLeave: () => onPoint(false) }
            : {})}
        >
          <span className="cycle-map-port-arrow" aria-hidden="true">
            <CornerDownRight aria-hidden />
          </span>
          {holds}
        </TugPressable>
      </TugTooltip>
    </span>
  );
}

/* ---------------------------------------------------------------------------
 * TileCallsign
 * ---------------------------------------------------------------------------*/

/** How wide a badge's mark is drawn, in px: 12, in the tile's 15 px disc, at either size. */
const BADGE_MARK = 12;

/**
 * Whether a session in `phase` is waiting for the user's answer: every case
 * the session dot calls Awaiting, and nothing else. A session whose arc is
 * ready to join is asking nothing.
 */
export function cyclePhaseWaits(phase: SessionPhaseKey): boolean {
  return phase === "awaiting_approval";
}

/** What a mark says of itself, with the wait for an answer said last. */
export function cycleTileLabel(label: string, waits: boolean): string {
  return waits ? `${label}, waiting for an answer` : label;
}

/** The session whose phase an entry's badge reads: a running entry's own, or the empty id, which no session has and which reads idle. */
export function cycleBadgeSession(state: CycleMapTileState | undefined, sessionId: string | undefined): string {
  return state === "running" ? (sessionId ?? "") : "";
}

/**
 * Whether the session running an entry is waiting for the user's answer,
 * live. An entry that is not running, or whose session is not known, waits
 * for nobody.
 */
export function useCycleSessionWaits(state: CycleMapTileState | undefined, sessionId: string | undefined): boolean {
  return cyclePhaseWaits(useSessionPhase(cycleBadgeSession(state, sessionId)));
}

/**
 * A running entry's session as its badge: the live dot the session wears on
 * every row that names it, and a "!" in its place while the session waits for
 * an answer, so shape says it as well as colour.
 */
function SessionBadge({ sessionId }: { sessionId: string }): React.ReactElement {
  if (!cyclePhaseWaits(useSessionPhase(sessionId))) return <TugSessionPhaseDot sessionId={sessionId} size={BADGE_MARK} />;
  return (
    <span className="cycle-map-badge" data-slot="cycle-map-badge" data-state="asks" aria-hidden="true">
      <svg width={BADGE_MARK} height={BADGE_MARK} viewBox="0 0 12 12" fill="currentColor">
        <path d="M4.7 1h2.6l-.4 6.2H5.1z" />
        <circle cx="6" cy="9.8" r="1.25" />
      </svg>
    </span>
  );
}

/**
 * Tells the owner of a hover's copy that the badge on it changed. A body card
 * sends its copy as markup, so a copy already shown is sent again. It draws
 * nothing.
 */
function CopyBadgeWatch({ tile, onChange }: { tile: CycleMapTile; onChange: () => void }): null {
  const phase = useSessionPhase(cycleBadgeSession(tile.state, tile.sessionId));
  const visual = sessionSessionPhaseVisual(phase);
  const badge = cyclePhaseWaits(phase) ? "asks" : `${visual.tone} ${visual.state} ${visual.shape ?? ""}`;
  const changed = useRef(onChange);
  changed.current = onChange;
  useLayoutEffect(() => changed.current(), [badge]);
  return null;
}

/**
 * The badge on a tile's stadium: while running, its session's own
 * (`SessionBadge`), or a working session's pulsing dot when no session is
 * known; a check once joined; a play mark when ready.
 * Waiting, dropped and stubs wear none: the stadium says them.
 */
function TileBadge({ state, sessionId }: { state: CycleMapTileState; sessionId?: string | undefined }): React.ReactElement | null {
  const mark = BADGE_MARK;
  if (state === "running") {
    if (sessionId !== undefined) return <SessionBadge sessionId={sessionId} />;
    return (
      <TugProgressIndicator
        variant="pulsing-dot"
        size={mark}
        phase="streaming"
        phaseVisual={sessionSessionPhaseVisual}
        aria-hidden
      />
    );
  }
  if (state !== "joined" && state !== "ready") return null;
  return (
    <span className="cycle-map-badge" data-slot="cycle-map-badge" data-state={state} aria-hidden="true">
      {state === "joined" ? <Check size={mark} strokeWidth={2.5} /> : <Play size={mark} strokeWidth={2.5} />}
    </span>
  );
}

/**
 * The badge a tile in `state` wears, drawn alone: for a host that sets an
 * entry's number in a disc of its own (the shade's lane disc).
 */
export function CycleMapTileBadge({
  state,
  sessionId,
}: {
  state: CycleMapTileState;
  /** The session running the entry, whose live badge a running one wears. */
  sessionId?: string | undefined;
}): React.ReactElement | null {
  return TileBadge({ state, sessionId });
}

/** The standings the callsign mutes; running, joined and ready stand plain. */
const STANDING: Partial<Record<CycleMapTileState, "waiting" | "dropped" | "stub">> = {
  waiting: "waiting",
  dropped: "dropped",
  stub: "stub",
};

/** The number on a tile's face: on an arc's disc, or on a spike's or a checklist's shape. */
const TILE_NUMBER = ".tug-callsign-number, .cycle-map-work-number";

/** Shows one tile's hover copy at a time; see {@link useTileCopy}. */
interface TileCopy {
  /** Place `copy` over `tile`'s callsign and show it. */
  show: (tile: HTMLElement, copy: HTMLElement) => void;
  /** Hide the copy shown, if any. */
  hide: () => void;
  /** The tile whose copy is shown. */
  covered: () => HTMLElement | null;
}

/**
 * The hover's copy of a tile, for the map and for a tile drawn on its own
 * (`CycleMapTileFace`, on an arc's line): one shown at a time, placed over the
 * tile's callsign in layout px. A tile wears its number alone; its copy grows
 * both ways, leftward to hold the cycle's emblem and rightward to hold its
 * label, with its number standing over the tile's.
 *
 * A body page's overlay is its own card's box, so a copy shown there is cut
 * at the card's edge. In a body the copy is laid out hidden and sent as the
 * card's float (`card.float`), which the overlay page draws over every card
 * at the same place (`overlay/overlay-float-drawer.ts`). Which tile is
 * covered is appearance, so it lives in a ref and reaches the copy as DOM
 * writes [L06].
 */
function useTileCopy(): TileCopy {
  const ref = useRef<{ tile: HTMLElement; copy: HTMLElement } | null>(null);
  // One listener for the whole life of the owner, so the one it adds is the
  // one it removes.
  const hideRef = useRef<() => void>(() => {});
  const api = useRef<TileCopy | null>(null);
  if (api.current === null) {
    // The float a body card last sent, kept so a press can send it again
    // wearing the pressed class.
    let float: { html: string; className: string; style: string; x: number; y: number } | null = null;
    // The copy covers its tile's callsign, so the tile's press is drawn on
    // the copy: the callsign's own held class, a DOM write here and on the
    // float's class in a body ([L06]).
    const setPressed = (on: boolean): void => {
      const was = ref.current;
      if (was === null) return;
      if (page.isBody) {
        if (float !== null) {
          cardFloat.set({ ...float, className: on ? "cycle-map-copy tug-callsign-held" : "cycle-map-copy" });
        }
      } else {
        was.copy.classList.toggle("tug-callsign-held", on);
      }
    };
    const down = (): void => setPressed(true);
    const up = (): void => setPressed(false);
    const hide = (): void => {
      const was = ref.current;
      if (was === null) return;
      ref.current = null;
      was.tile.removeAttribute("data-covered");
      was.copy.removeAttribute("data-shown");
      was.copy.classList.remove("tug-callsign-held");
      was.tile.removeEventListener("pointerdown", down);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", up, true);
      document.removeEventListener("scroll", hideRef.current, true);
      if (page.isBody) {
        float = null;
        cardFloat.set(null);
      }
    };
    hideRef.current = hide;
    const show = (tile: HTMLElement, copy: HTMLElement): void => {
      hide();
      const ship = tile.querySelector<HTMLElement>(".cycle-map-tile-callsign");
      if (ship === null) return;
      const r = layoutRectOf(ship);
      copy.style.left = `${r.left}px`;
      copy.style.top = `${r.top}px`;
      copy.style.minWidth = `${r.width}px`;
      let shift = 0;
      const tileNumber = ship.querySelector(TILE_NUMBER);
      const copyNumber = copy.querySelector(TILE_NUMBER);
      if (tileNumber !== null && copyNumber !== null) {
        shift = layoutPxOf(tileNumber.getBoundingClientRect().left - copyNumber.getBoundingClientRect().left);
      }
      copy.style.left = `${r.left + shift}px`;
      copy.style.minWidth = `${r.width - shift}px`;
      if (page.isBody) {
        // Drawn by the overlay, over every card: the copy's own content and
        // sizing, at the callsign's corner in this page's viewport points.
        const at = ship.getBoundingClientRect();
        const scale = r.width > 0 ? at.width / r.width : 1;
        float = {
          html: copy.innerHTML,
          className: "cycle-map-copy",
          style: `min-width: ${r.width - shift}px;`,
          x: at.left + shift * scale,
          y: at.top,
        };
        cardFloat.set(float);
      } else {
        copy.setAttribute("data-shown", "");
      }
      // The tile stands its callsign down under the copy. Its hit area stays
      // its own bounds, never the copy's.
      tile.setAttribute("data-covered", "");
      // One dot: the copy's pulse runs on the tile's clock.
      const under = tile.getAnimations({ subtree: true });
      copy.getAnimations({ subtree: true }).forEach((a, i) => {
        const t = under[i]?.startTime;
        if (t !== undefined && t !== null) a.startTime = t;
      });
      ref.current = { tile, copy };
      tile.addEventListener("pointerdown", down);
      document.addEventListener("pointerup", up, true);
      document.addEventListener("pointercancel", up, true);
      // Any scroll moves the tile from under its copy, so it ends the copy.
      document.addEventListener("scroll", hideRef.current, true);
    };
    api.current = { show, hide, covered: () => ref.current?.tile ?? null };
  }
  useLayoutEffect(() => () => api.current?.hide(), []);
  return api.current;
}

/** The callsign of entry `n` on a cycle wearing `emblem`: its number, in its lane's hue. */
function entryCallsign(n: number, emblem: Emblem | null): Callsign {
  return { emblem, tint: null, lane: { n, hue: laneHue(n) }, cycleId: null };
}

/** What every tile on a cycle's map wears: the cycle's emblem and its tint. */
interface TileLook {
  emblem: Emblem | null;
  tint: number | null;
  /** The compact callsign's height: the tile's own. */
  height: 26 | 28;
  /** Each mark is a card saying its words beside its disc. */
  titled: boolean;
}

/** The compact callsign height a tile of `tileH` draws: the map's `CYCLE_DISC`, or 26 for a mockup's 26 px tile. */
const callsignHeight = (tileH: number): 26 | 28 => (tileH === 26 ? 26 : 28);

/**
 * A tile's face: the entry's compact callsign, filling the tile, with its
 * lane number alone, its badge, its standing and the chosen wash. As the
 * hover's `copy` it carries the cycle's emblem before the number and its
 * label after it. The emblem is said once, in the cycle's header, and on the
 * callsigns away from the map, where it tells cycles apart. A spike or a
 * checklist wears its shape in the callsign's place, and its copy is that
 * shape with its name after it.
 */
function TileCallsign({
  tile,
  face,
  chosen,
  copy = false,
  pressable = false,
}: {
  tile: CycleMapTile;
  face: TileLook;
  chosen: boolean;
  /** Draw the hover's copy: the callsign with its label. */
  copy?: boolean;
  /** The callsign is the face of a button: it answers the pointer's hover and press. */
  pressable?: boolean;
}): React.ReactElement {
  const badge = TileBadge({ state: tile.state, sessionId: tile.sessionId });
  const standing = STANDING[tile.state];
  if (tile.kind !== undefined) {
    return (
      <span
        className="cycle-map-tile-callsign cycle-map-work"
        data-slot="cycle-map-work"
        data-kind={tile.kind}
        data-standing={standing}
        data-selected={chosen || undefined}
        data-pressable={pressable || undefined}
        data-copy={copy || undefined}
        aria-hidden="true"
      >
        <span className="cycle-map-work-mark">
          <span className="cycle-map-work-shape">
            {tile.kind === "checklist" ? (
              <span className="cycle-map-work-fill" style={{ blockSize: `${Math.round((tile.filled ?? 0) * 100)}%` }} />
            ) : null}
          </span>
          <span className="cycle-map-work-number">{tile.n}</span>
        </span>
        {copy ? <CopyLabel tile={tile} /> : null}
        {badge !== null ? <span className="cycle-map-work-badge">{badge}</span> : null}
      </span>
    );
  }
  return (
    <TugCallsign
      form="compact"
      className="cycle-map-tile-callsign"
      size={face.height}
      callsign={entryCallsign(tile.n, copy ? face.emblem : null)}
      tint={face.tint}
      selected={chosen}
      pressable={pressable}
      // The copy shows because its tile is hovered, so it is drawn hovered.
      wash={copy}
      aria-hidden="true"
      {...(badge !== null ? { badge } : {})}
      {...(standing !== undefined ? { standing } : {})}
      {...(copy ? { label: <CopyLabel tile={tile} /> } : {})}
    />
  );
}

/**
 * What the hover's copy says after the number: the session bound to the
 * entry's arc and the arc, as an identity's run says them; the arc alone when
 * no session is bound; the entry's own name when it has no arc yet.
 */
function CopyLabel({ tile }: { tile: CycleMapTile }): React.ReactElement {
  if (tile.arc === undefined) {
    return <span className="cycle-map-copy-title">{tile.title ?? tile.label}</span>;
  }
  return (
    <span className="cycle-map-copy-run">
      {tile.session !== undefined ? <span className="cycle-map-copy-session">{tile.session}</span> : null}
      <TugArcSigil name={tile.arc} data-slot="cycle-map-copy-arc" />
    </span>
  );
}

/* ---------------------------------------------------------------------------
 * CycleMapTileFace
 * ---------------------------------------------------------------------------*/

/**
 * One tile drawn on its own, outside a map, with the face it wears on the
 * map: the entry's compact callsign, its number alone, with its badge and standing, a bar for
 * each want it came from, its corner dot, and the chosen wash. It
 * does not press and joins no walk: it stands inside a host's own control
 * (the shade's arc line), which does both. It is drawn at a map size's
 * measures, inside a map root of that size, so every rule of the map's that
 * reaches a tile reaches this one.
 */
export function CycleMapTileFace({
  tile,
  hues,
  chosen = false,
  size = "compact",
  measures,
  copyLook,
  pressable = false,
}: {
  tile: CycleMapTile;
  /**
   * The want colours of the sketches the entry came from; any that is no
   * series is left out. A host whose cycle has one want passes none
   * (`wantBarsTell`).
   */
  hues: readonly (number | undefined)[];
  /** Wear the chosen ring. */
  chosen?: boolean;
  /** The face stands in a button of its host's, so it answers the pointer's hover and press. */
  pressable?: boolean;
  /** The map size whose measures it is drawn at. */
  size?: CycleMapSize;
  /** Measures given whole, in place of `size`'s: how a mockup draws a proposed tile. The CSS is still `size`'s. */
  measures?: CycleMapMeasures;
  /**
   * The cycle's look, given to draw the hover's copy: pointing at the tile
   * shows its callsign with the cycle's emblem before the number and the
   * session and arc after it, as a tile on the map does. Absent, no copy.
   */
  copyLook?: { emblem: string | null; tint: number | null };
}): React.ReactElement {
  const m = measures ?? measuresOf(size);
  const bars = [...new Set(hues.map(seriesOf))].filter((h): h is number => h !== undefined);
  const overlay = useCanvasOverlay();
  const tileCopy = useTileCopy();
  const tileRef = useRef<HTMLSpanElement | null>(null);
  const copyRef = useRef<HTMLDivElement | null>(null);
  const height = callsignHeight(m.tileH);
  return (
    <span className="cycle-map" data-size={size} data-standalone="">
      <span
        ref={tileRef}
        className="cycle-map-tile"
        data-slot="cycle-map-tile-face"
        data-standalone=""
        data-kind={tile.kind}
        data-state={tile.state}
        data-chosen={chosen || undefined}
        style={{ width: m.tileW, height: m.tileH }}
        {...(copyLook !== undefined
          ? {
              onPointerEnter: () => {
                if (tileRef.current !== null && copyRef.current !== null) tileCopy.show(tileRef.current, copyRef.current);
              },
              onPointerLeave: () => tileCopy.hide(),
            }
          : {})}
      >
        <TileCallsign tile={tile} face={{ emblem: null, tint: null, height, titled: false }} chosen={chosen} pressable={pressable} />
        {bars.length > 0 ? (
          <span className="cycle-map-tile-wants" aria-hidden="true">
            {bars.map((hue) => (
              <span key={hue} data-hue={hue} />
            ))}
          </span>
        ) : null}
      </span>
      {copyLook !== undefined
        ? createPortal(
            <div className="cycle-map-copies" data-slot="cycle-map-copies" data-size={size} aria-hidden="true">
              <div ref={copyRef} className="cycle-map-copy" data-face-copy="">
                <TileCallsign
                  tile={tile}
                  face={{ emblem: emblemById(copyLook.emblem) ?? null, tint: copyLook.tint, height, titled: false }}
                  chosen={chosen}
                  copy
                />
                <CopyBadgeWatch
                  tile={tile}
                  onChange={() => {
                    const was = tileCopy.covered();
                    if (was !== null && copyRef.current !== null) tileCopy.show(was, copyRef.current);
                  }}
                />
              </div>
            </div>,
            overlay,
          )
        : null}
    </span>
  );
}
