/**
 * CycleMap — a cycle's entries as tiles and its sketches as seals, wired by
 * what each waits on, at a surface's size or a sidebar's.
 *
 * The map is presentational. A host gives it each entry's number, waits,
 * sketches, state and sentence, and each sketch's letter and want; the map
 * lays them out with `layoutCycleMap`, sizes them with `cycleMapGeometry`,
 * and draws. It derives no state, and the one store it reads is the lazy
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
 *     into bands the host's measured width holds, so a graph that fits is
 *     drawn whole. Every entry has exactly one tile, on one band. A wait on an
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
 *     whose followed sketch stands on another band draws that sketch's seal
 *     again, so a seal with no link into it is a want of its own. A seal
 *     drawn again presses as its sketch does, is marked `data-carried`, and
 *     wears no corner dot, so the sketch's dot is drawn once.
 *   - **The corner dot.** A tile or a seal given a `dot` wears one: `fresh`
 *     for a change nobody has opened, `stale` for a brief that may need
 *     another look, `proposed` for a sketch proposed as a want of its own.
 *   - **Block.** On a folded map, more than four entries with the same waits
 *     and the same dependents are drawn as one block: a grid of their tiles,
 *     in number order, on a quiet frame, with one wire in from each thing they
 *     wait on and one wire out to each thing that waits on them. The block
 *     takes the columns its band has left before it adds rows. Its tiles are
 *     the same tiles, with the same press, tooltip and dot.
 *   - **Shelves.** An entry with no brief yet is no part of the graph: it
 *     cannot start, and the graph's first column means it can. A host that
 *     gives `shelves` has those entries drawn under the graph, each shelf the
 *     block's quiet frame under its heading, its marks in number order on a
 *     grid as wide as the host's columns, with no wire in or out. Each mark
 *     is the tile's shape on a dotted edge with its number in the muted ink,
 *     and presses, takes the chosen ring and joins the walk like any tile.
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
 * entry's one tile already is.
 *
 * Laws: [L02] the engine's arrival reaches the map through the gesture
 *       scope's `useSyncExternalStore`; [L06] hover lights wires by writing
 *       `data-hot` on the DOM, never through React state, and a wire into
 *       a block is lit by any of its
 *       tiles; state, size, selection, hue and dot are `data-*` the CSS
 *       paints; [L19] component authoring guide; [L20] composes
 *       `TugTooltip` and `TugProgressIndicator`, and owns
 *       `--tugx-cycle-map-*`; [L24] how many columns a folded band holds is
 *       local data, held in `useState`, set from the host's measured width,
 *       and handed to each band's layout
 *
 * @module components/tugways/cycle-surface/cycle-map
 */

import "./cycle-map.css";

import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { Check, CornerDownRight, CornerRightDown, Play, X } from "lucide-react";

import { useSyncExternalStore } from "@/lib/gesture-scope";
import { getTuggraphicsSync, loadTuggraphics } from "@/lib/lazy/load-tuggraphics";
import { cn } from "@/lib/utils";

import {
  CYCLE_MAP_MEASURES,
  cycleMapBands,
  cycleMapCols,
  cycleMapFollows,
  cycleMapGeometry,
  cycleMapPortEntry,
  cycleMapShelfGeometry,
  cycleMapTints,
  drawCycleMapWires,
  entryKey,
  isCycleMapPort,
  layoutCycleMap,
  sealCycleMap,
  sketchKey,
  type CycleMapSource,
  type CycleMapMeasures,
  type CycleMapScale,
  type CycleMapSize,
} from "./cycle-map-layout";
import { TugProgressIndicator } from "../tug-progress-indicator";
import { sessionSessionPhaseVisual } from "@/lib/code-session-store/session-phase-visual";
import { useFocusable } from "../use-focusable";
import { TugTooltip } from "../tug-tooltip";
import { TugSeal } from "../tug-seal";

/** How an entry stands: the cycle record's six words. */
export type CycleMapTileState = "joined" | "running" | "dropped" | "ready" | "waiting" | "unbriefed";

/**
 * The corner dot a tile or a seal wears: `fresh` for a change to it nobody
 * has opened, `stale` for a brief that work landed ahead of, `proposed` for a
 * sketch that follows another and is proposed as a want of its own.
 */
export type CycleMapDot = "fresh" | "stale" | "proposed";

/** One entry of the cycle, as the map draws it. */
export interface CycleMapTile {
  n: number;
  /** The entries this one waits on, by number. */
  waits: readonly number[];
  /** The letters of every sketch this entry came from. */
  from: readonly string[];
  /** @selector .cycle-map-tile[data-state="joined" | "running" | "dropped" | "ready" | "waiting" | "unbriefed"] */
  state: CycleMapTileState;
  /**
   * Running in another session: a dot on the tile's corner.
   * @selector .cycle-map-tile[data-elsewhere]
   */
  elsewhere?: boolean;
  /**
   * The tile's tooltip and, after its number, its accessible name: the brief's
   * title, then ` · `, then the sentence saying where the entry stands.
   */
  label: string;
  /**
   * The tile's corner dot.
   * @selector .cycle-map-dot[data-kind="fresh" | "stale" | "proposed"]
   */
  dot?: CycleMapDot;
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
  /**
   * The seal's corner dot.
   * @selector .cycle-map-dot[data-kind="fresh" | "stale" | "proposed"]
   */
  dot?: CycleMapDot;
}

/** One shelf of entries with no brief, drawn under the graph. */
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
  /**
   * The shelves of entries with no brief: each member's tile stands on its
   * shelf under the graph, and not in it. Absent, every tile is in the graph.
   * @selector .cycle-map-shelf
   */
  shelves?: readonly CycleMapShelf[];
  /**
   * The measures the map is drawn at.
   * @selector .cycle-map[data-size="full" | "compact"]
   * @default "full"
   */
  size?: CycleMapSize;
  /**
   * Measures given whole, in place of `size`'s: how a spike draws a proposed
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
   * the rest of the map draws back.
   * @selector .cycle-map-tile[data-chosen] | .cycle-map-seal[data-chosen] | .cycle-map-plane[data-filtering]
   */
  chosen: ReadonlySet<string>;
  /**
   * A press on a tile or a seal; `shift` is whether Shift was held, and `el`
   * is the tile or seal pressed.
   */
  onPress: (key: string, shift: boolean, el: HTMLElement) => void;
  /** A press on the map's ground. */
  onClear: () => void;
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

/** How far apart two planes' orders stand, so a band's marks stay together in the walk. */
const PLANE_ORDER_SPAN = 1_000_000;

/**
 * A mark's place in the walk within its plane: row by row, and left to right
 * along a row. A plane is far narrower than a thousand px a row apart.
 */
export const cycleMapMarkOrder = (plane: number, top: number, left: number): number =>
  plane * PLANE_ORDER_SPAN + Math.round(top) * 1_000 + Math.round(left);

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

export const CycleMap = React.forwardRef<HTMLDivElement, CycleMapProps>(function CycleMap(
  { tiles, sketches, shelves, size = "full", measures, wrap = false, chosen, onPress, onClear, focus, className, ...rest },
  ref,
) {
  const scale: CycleMapScale = measures ?? size;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stopId = React.useId();

  // How many columns a band holds, from the host's measured width. Null until
  // measured, and always null on a map that does not fold.
  const [cols, setCols] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!wrap || el === null) {
      setCols(null);
      return;
    }
    const fit = (): void => setCols(cycleMapCols(el.clientWidth, scale));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [wrap, scale]);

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

  const folded = useMemo(
    () =>
      cycleMapBands(
        graphed,
        sketches.map((s) => s.letter),
        follows,
        cols,
        scale,
      ),
    [graphed, sketches, follows, cols, scale],
  );
  const bands = useMemo(() => {
    const byLetter = new Map(sketches.map((s) => [s.letter, s]));
    return folded.map((band) => ({
      sources: band.sources,
      sketches: band.sketches.map((letter) => byLetter.get(letter)!),
      carried: new Set(band.carried),
      exits: band.exits,
    }));
  }, [folded, sketches]);
  // Each entry with a wire still waited on wears a tint of its own on those
  // wires, its port and its exit mark, from the series no want wears.
  const tints = useMemo(
    () =>
      cycleMapTints(
        folded,
        (n) => byN.get(n)?.state === "joined",
        sketches.map((s) => seriesOf(s.hue)),
      ),
    [folded, byN, sketches],
  );

  // The bar along a tile's foot: each want the entry came from, once. It is
  // read off the whole cycle's record of the entry, since a band seals only
  // the sketches an entry heads there, and never drops its colour.
  const hueOf = useMemo(() => new Map(sketches.map((s) => [s.letter, seriesOf(s.hue)])), [sketches]);
  const barsOf = useMemo(
    () =>
      new Map(
        tiles.map((t) => [
          t.n,
          [...new Set(t.from.map((letter) => hueOf.get(letter)))].filter((h): h is number => h !== undefined),
        ]),
      ),
    [tiles, hueOf],
  );

  // The wires into one tile are lit: the tile under the pointer, or else the
  // single chosen tile. A port under the pointer lights the wires out of it
  // instead. Which mark the pointer is on is appearance, so it lives in a ref
  // and reaches the wires as a DOM write.
  const pointedRef = useRef<number | null>(null);
  const chosenTile = chosen.size === 1 ? (tiles.find((t) => chosen.has(entryKey(t.n)))?.n ?? null) : null;
  const chosenRef = useRef(chosenTile);
  chosenRef.current = chosenTile;

  const light = (): void => {
    const root = rootRef.current;
    if (root === null) return;
    const hot = pointedRef.current ?? chosenRef.current;
    // A port's number is its entry's past `CYCLE_MAP_PORT`: its wires leave it.
    const side = hot !== null && isCycleMapPort(hot) ? "from" : "to";
    for (const wire of root.querySelectorAll<SVGGElement>(".cycle-map-wire")) {
      // `data-to` and `data-from` name every mark at each end: one, or a block's members.
      if (hot !== null && (wire.dataset[side] ?? "").split(" ").includes(String(hot))) wire.setAttribute("data-hot", "");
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

  // A press on a port is a press on its entry's tile, on whichever band the
  // tile stands, and brings that tile into view.
  const pressPort = (n: number, shift: boolean, el: HTMLElement): void => {
    const key = entryKey(n);
    const tile = rootRef.current?.querySelector<HTMLElement>(`.cycle-map-tile[data-key="${key}"]`) ?? null;
    tile?.scrollIntoView({ block: "nearest", inline: "nearest" });
    onPress(key, shift, tile ?? el);
  };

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
          tints={tints}
          cols={cols}
          scale={scale}
          chosen={chosen}
          barsOf={barsOf}
          onPress={onPress}
          onPressPort={pressPort}
          onPoint={point}
        />
      ))}
      {(shelves ?? []).map((shelf, i) => (
        <CycleMapShelfPlane
          key={shelf.key}
          plane={bands.length + i}
          stops={focus !== undefined ? { ...focus, id: stopId } : undefined}
          shelf={shelf}
          tiles={shelf.members.map((n) => byN.get(n)).filter((t): t is CycleMapTile => t !== undefined)}
          cols={cols}
          scale={scale}
          chosen={chosen}
          barsOf={barsOf}
          onPress={onPress}
        />
      ))}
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
  tints,
  cols,
  scale,
  chosen,
  barsOf,
  onPress,
  onPressPort,
  onPoint,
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
  /** The letters sealed on this plane only to start a link, their own seals being on another. */
  carried: ReadonlySet<string>;
  /** Each entry on this plane a later band waits on, to the entries that wait on it. */
  exits: ReadonlyMap<number, readonly number[]>;
  /** Each entry's tint, by its number, for an entry with a wire still waited on (`cycleMapTints`). */
  tints: ReadonlyMap<number, number>;
  /** The columns the host holds, so a fan can be drawn as a block; null on a map that does not fold. */
  cols: number | null;
  scale: CycleMapScale;
  chosen: ReadonlySet<string>;
  /** Each entry's wants' colours, by its number. */
  barsOf: ReadonlyMap<number, readonly number[]>;
  onPress: (key: string, shift: boolean, el: HTMLElement) => void;
  /** A press on the port for the entry numbered `n`. */
  onPressPort: (n: number, shift: boolean, el: HTMLElement) => void;
  /** The tile the pointer is on, a port's own number for a port, or null once it leaves. */
  onPoint: (n: number | null) => void;
}): React.ReactElement {
  const { layout, letters } = useMemo(() => {
    const sealed = sealCycleMap(
      sources,
      sketches.map((s) => s.letter),
      follows,
    );
    return {
      layout: layoutCycleMap(sealed.entries, cols === null ? { size: scale } : { cols, size: scale }),
      letters: sealed.letters,
    };
  }, [sources, sketches, follows, cols, scale]);
  const geometry = useMemo(() => cycleMapGeometry(layout, scale), [layout, scale]);
  const byLetter = useMemo(() => new Map(sketches.map((s) => [s.letter, s])), [sketches]);
  // A wire is met when every entry it leaves has joined; a port's wire, when
  // the entry it stands for has.
  const met = useMemo(
    () => geometry.strokes.map((s) => s.fromAll.every((n) => byN.get(cycleMapPortEntry(n))?.state === "joined")),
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

  return (
    <div
      className="cycle-map-plane"
      data-filtering={chosen.size > 1 || undefined}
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
      {geometry.boxes.map((box) => {
        const place = { left: box.left, top: box.top, width: box.width, height: box.height };
        // The mark's stop in the host's walk, when the host seats the map.
        const stopOf = (key: string): { id: string; order: number } | undefined =>
          stops !== undefined
            ? { id: `${stops.id}:${plane}:${key}`, order: stops.order + cycleMapMarkOrder(plane, box.top, box.left) }
            : undefined;
        if (box.seal) {
          const letter = letters.get(box.n)!;
          const sketch = byLetter.get(letter);
          const key = sketchKey(letter);
          const again = carried.has(letter);
          const stop = stopOf(key);
          return (
            <TugTooltip key={box.n} content={sketch?.want ?? `Sketch ${letter}`}>
              <TugPressable
                className="cycle-map-seal"
                data-key={key}
                data-chosen={chosen.has(key) || undefined}
                data-carried={again || undefined}
                data-tug-focusable={stop?.id}
                // A focus stop: a click places the key view here, as it always did.
                stealsFocusOnClick
                aria-label={`Sketch ${letter}`}
                style={place}
                onClick={(e) => onPress(key, e.shiftKey, e.currentTarget)}
              >
                <TugSeal variant="tile" hue={seriesOf(sketch?.hue)} className="cycle-map-seal-face">
                  {letter}
                </TugSeal>
                {stop !== undefined && stops !== undefined ? <MapStop id={stop.id} group={stops.group} order={stop.order} /> : null}
                {sketch?.dot !== undefined && !again ? (
                  <span className="cycle-map-dot" data-kind={sketch.dot} aria-hidden="true" />
                ) : null}
              </TugPressable>
            </TugTooltip>
          );
        }
        if (isCycleMapPort(box.n)) {
          const n = cycleMapPortEntry(box.n);
          return (
            <MapPort
              key={box.n}
              n={n}
              label={byN.get(n)?.label}
              tint={tints.get(n)}
              place={place}
              onPress={onPressPort}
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
            chosen={chosen}
            bars={barsOf.get(tile.n) ?? []}
            exit={exits.has(tile.n)}
            tint={tints.get(tile.n)}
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
 * a grid as wide as the host's columns. No wire runs in or out, so no tile on
 * it lights one.
 */
function CycleMapShelfPlane({
  shelf,
  tiles,
  cols,
  scale,
  chosen,
  barsOf,
  onPress,
  plane,
  stops,
}: {
  shelf: CycleMapShelf;
  /** The shelf's tiles, in its order. */
  tiles: readonly CycleMapTile[];
  plane: number;
  stops: (CycleMapFocus & { id: string }) | undefined;
  cols: number | null;
  scale: CycleMapScale;
  chosen: ReadonlySet<string>;
  barsOf: ReadonlyMap<number, readonly number[]>;
  onPress: (key: string, shift: boolean, el: HTMLElement) => void;
}): React.ReactElement {
  const geometry = useMemo(
    () => cycleMapShelfGeometry(tiles.map((t) => t.n), cols, scale),
    [tiles, cols, scale],
  );
  const byN = useMemo(() => new Map(tiles.map((t) => [t.n, t])), [tiles]);
  const { head, frame } = geometry;
  return (
    <div
      className="cycle-map-plane cycle-map-shelf"
      data-slot="cycle-map-shelf"
      data-filtering={chosen.size > 1 || undefined}
      style={{ minWidth: geometry.width, height: geometry.height }}
    >
      <div className="cycle-map-shelf-head" style={{ left: head.left, top: head.top, height: head.height }}>
        {shelf.heading}
      </div>
      <div
        className="cycle-map-block"
        data-slot="cycle-map-shelf-frame"
        aria-hidden
        style={{ left: frame.left, top: frame.top, width: frame.width, height: frame.height }}
      />
      {geometry.boxes.map((box) => {
        const tile = byN.get(box.n)!;
        const key = entryKey(tile.n);
        return (
          <MapTile
            key={box.n}
            tile={tile}
            place={{ left: box.left, top: box.top, width: box.width, height: box.height }}
            chosen={chosen}
            bars={barsOf.get(tile.n) ?? []}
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

/* ---------------------------------------------------------------------------
 * MapTile
 * ---------------------------------------------------------------------------*/

/**
 * One entry's tile on the map, in the graph or on a shelf: its number, its
 * mark, a bar for each want it came from, its corner dot, the exit mark when
 * a later band waits on it, and, when the host seats the map, its stop in
 * the walk.
 */
function MapTile({
  tile,
  place,
  chosen,
  bars,
  exit = false,
  tint,
  stop,
  group,
  onPress,
  onPoint,
}: {
  tile: CycleMapTile;
  place: React.CSSProperties;
  chosen: ReadonlySet<string>;
  bars: readonly number[];
  /** A later band of a folded map waits on it: the exit mark past its corner. */
  exit?: boolean;
  /** The tint its wires still waited on wear, which its exit mark wears too. */
  tint?: number;
  /** Its stop's id and order, when the host seats the map. */
  stop: { id: string; order: number } | undefined;
  /** The focus group its stop joins. */
  group: string | undefined;
  onPress: (key: string, shift: boolean, el: HTMLElement) => void;
  /** The tile the pointer is on, for a tile with wires into it. */
  onPoint?: (n: number | null) => void;
}): React.ReactElement {
  const key = entryKey(tile.n);
  return (
    <TugTooltip content={tile.label}>
      <TugPressable
        className="cycle-map-tile"
        data-key={key}
        data-state={tile.state}
        data-chosen={chosen.has(key) || undefined}
        data-elsewhere={tile.elsewhere === true || undefined}
        data-tug-focusable={stop?.id}
        stealsFocusOnClick
        aria-label={`${tile.n}, ${tile.label}`}
        style={place}
        onClick={(e) => onPress(key, e.shiftKey, e.currentTarget)}
        {...(onPoint !== undefined
          ? { onPointerEnter: () => onPoint(tile.n), onPointerLeave: () => onPoint(null) }
          : {})}
      >
        {stop !== undefined && group !== undefined ? <MapStop id={stop.id} group={group} order={stop.order} /> : null}
        <span className="cycle-map-tile-number">{tile.n}</span>
        <span className="cycle-map-tile-mark">
          <TileMark tile={tile} />
        </span>
        {bars.length > 0 ? (
          <span className="cycle-map-tile-wants" aria-hidden="true">
            {bars.map((hue) => (
              <span key={hue} data-hue={hue} />
            ))}
          </span>
        ) : null}
        {tile.dot !== undefined ? <span className="cycle-map-dot" data-kind={tile.dot} aria-hidden="true" /> : null}
        {exit ? (
          <span className="cycle-map-exit" data-slot="cycle-map-exit" data-tint={tint} aria-hidden="true">
            <CornerRightDown aria-hidden />
          </span>
        ) : null}
      </TugPressable>
    </TugTooltip>
  );
}

/* ---------------------------------------------------------------------------
 * MapPort
 * ---------------------------------------------------------------------------*/

/**
 * A wait across a fold, on the later band: a dashed pill in the muted ink
 * holding a corner arrow and the number of the entry it stands for, at the
 * right edge of the seat the layout gave it, where its wire leaves. It is not
 * a tile: it wears no state mark and no edge in a state's colour, and whether
 * its entry has landed is said by the wire out of it.
 *
 * It acts for the entry's tile: a press chooses the entry, hovering lights
 * its wires, and its tooltip names the entry. It takes no focus on a click
 * and is no stop in the Tab walk, so the entry is one stop wherever it is
 * waited on.
 */
function MapPort({
  n,
  label,
  tint,
  place,
  onPress,
  onPoint,
}: {
  n: number;
  /** The entry's label, read off its tile. */
  label: string | undefined;
  /** The tint the entry's wires still waited on wear, which its port wears too. */
  tint: number | undefined;
  place: React.CSSProperties;
  onPress: (n: number, shift: boolean, el: HTMLElement) => void;
  /** Whether the pointer is on the port. */
  onPoint: (on: boolean) => void;
}): React.ReactElement {
  const name = label !== undefined ? `${n}, ${label}` : String(n);
  return (
    <span className="cycle-map-port" data-slot="cycle-map-port" data-port={n} style={place}>
      <TugTooltip content={`Waits on ${name}`}>
        <TugPressable
          className="cycle-map-port-chip"
          data-tint={tint}
          tabIndex={-1}
          aria-label={`Waits on ${name}`}
          onClick={(e) => onPress(n, e.shiftKey, e.currentTarget)}
          onPointerEnter={() => onPoint(true)}
          onPointerLeave={() => onPoint(false)}
        >
          <CornerDownRight aria-hidden />
          {n}
        </TugPressable>
      </TugTooltip>
    </span>
  );
}

/* ---------------------------------------------------------------------------
 * TileMark
 * ---------------------------------------------------------------------------*/

/** How wide every mark beside a tile's number is drawn, in px, at either size. */
const TILE_MARK_SIZE = 10;

/**
 * Beside a tile's number, on its one line: a check once joined, a play mark
 * when ready, a cross when dropped, and while running the pulsing dot a
 * working session wears on its row. Waiting has no mark. The arc's track is
 * drawn on its line under the map, not here.
 */
function TileMark({ tile }: { tile: CycleMapTile }): React.ReactElement | null {
  if (tile.state === "joined") return <Check size={TILE_MARK_SIZE} aria-hidden />;
  if (tile.state === "ready") return <Play size={TILE_MARK_SIZE} aria-hidden />;
  if (tile.state === "dropped") return <X size={TILE_MARK_SIZE} aria-hidden />;
  if (tile.state === "running") {
    return (
      <TugProgressIndicator
        variant="pulsing-dot"
        size={TILE_MARK_SIZE}
        phase="streaming"
        phaseVisual={sessionSessionPhaseVisual}
        aria-hidden
      />
    );
  }
  return null;
}

/* ---------------------------------------------------------------------------
 * CycleMapTileFace
 * ---------------------------------------------------------------------------*/

/**
 * One tile drawn on its own, outside a map, with the face it wears on the
 * map: its edge in its state's colour, its mark (a running arc's pulsing dot), a
 * bar for each want it came from, its corner dot, and the chosen ring. It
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
}: {
  tile: CycleMapTile;
  /** The want colours of the sketches the entry came from; any that is no series is left out. */
  hues: readonly (number | undefined)[];
  /** Wear the chosen ring. */
  chosen?: boolean;
  /** The map size whose measures it is drawn at. */
  size?: CycleMapSize;
  /** Measures given whole, in place of `size`'s: how a spike draws a proposed tile. The CSS is still `size`'s. */
  measures?: CycleMapMeasures;
}): React.ReactElement {
  const m = measures ?? CYCLE_MAP_MEASURES[size];
  const bars = [...new Set(hues.map(seriesOf))].filter((h): h is number => h !== undefined);
  return (
    <span className="cycle-map" data-size={size} data-standalone="">
      <span
        className="cycle-map-tile"
        data-slot="cycle-map-tile-face"
        data-standalone=""
        data-state={tile.state}
        data-chosen={chosen || undefined}
        data-elsewhere={tile.elsewhere === true || undefined}
        style={{ width: m.tileW, height: m.tileH }}
      >
        <span className="cycle-map-tile-number">{tile.n}</span>
        <span className="cycle-map-tile-mark" aria-hidden="true">
          <TileMark tile={tile} />
        </span>
        {bars.length > 0 ? (
          <span className="cycle-map-tile-wants" aria-hidden="true">
            {bars.map((hue) => (
              <span key={hue} data-hue={hue} />
            ))}
          </span>
        ) : null}
        {tile.dot !== undefined ? <span className="cycle-map-dot" data-kind={tile.dot} aria-hidden="true" /> : null}
      </span>
    </span>
  );
}
