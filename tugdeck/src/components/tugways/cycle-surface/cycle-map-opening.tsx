/**
 * cycle-map-opening — a map's marks opening where they stand: the frame each
 * grows into, the motion, and the writes that move the map around them.
 *
 * Where everything goes is `cycle-map-layout`'s to say: it lays a plane out
 * closed and with any set of its marks open (`spreadCycleMap`,
 * `spreadCycleMapShelf`) and gives any point between. This module says when,
 * and puts it on the page.
 *
 * Several marks can be open at once, each grown as far as its own motion has
 * brought it. A plane stands along a chain of layouts: closed, then with the
 * mark that has grown furthest, then with the next beside it, and so on.
 *
 * React draws the closed map, and mounts an opened mark's frame at the closed
 * mark's box. From there nothing goes through React: the frame's content is
 * laid out whole at its open width when it mounts, so its height is read before
 * the first frame, and then each frame of the motion works out the plane's
 * geometry and writes it on the marks, the block frames, the wires and the
 * plane. A render in the middle of it, or while a mark stands open, draws the
 * closed map again, and the plane writes the open one back over it before
 * paint.
 *
 * The marks beside an open one give it their width, open ones too, so each set
 * of open marks is measured together (`settleOpenSizes`). A titled one's words stay
 * laid out at their closed width and are cut, with a soft edge, so they never
 * wrap again as it narrows; where it ends too narrow to read they fade out
 * (`cycleMapNarrowed`).
 *
 * The wires are why each frame is written: a wire is one path from the diagram
 * pen, whose turns and head no transform can stretch. The clock is
 * TugAnimator's (`timelineMark`), and it lands the motion; the frame loop only
 * reads it. With motion off the mark goes straight to where it ends.
 *
 * A map in a sidebar opens an arc another way: under its tile's row, across
 * the whole width, with the tile left as it is (`cycleMapUnder`,
 * `usePlaneUnder`). The clocks are the same ones; its card may hold one and
 * land it, so the opening moves as one with the card's height.
 *
 * Laws: [L06] a mark's growth is appearance, held in a ref and written to the
 *       DOM; [L13] the animator owns the clock and the landing; [L19]
 *       component authoring guide; [L20] owns `--tugx-cycle-map-grown`, `-cut`, `-shown` and `-tuck`;
 *       [L27] the loop, the clock and the observer end with their owner.
 *
 * @module components/tugways/cycle-surface/cycle-map-opening
 */

import React, { useCallback, useLayoutEffect, useRef } from "react";

import { timelineMark } from "@/components/tugways/tug-animator";
import { useAnnotationClicks } from "@/components/tugways/use-annotation-clicks";
import { useAnnotationMenu } from "@/components/tugways/use-annotation-menu";
import { useReadOnlyTextSurface } from "@/components/tugways/use-read-only-text-surface";
import type { MapWirePath } from "@/lib/lazy/load-tuggraphics";
import { getTugTiming, isTugMotionEnabled } from "@/lib/scale-timing";

import { registerRailFlux } from "@/lib/rail-flux";

import {
  cycleMapKept,
  cycleMapUnderDepth,
  CYCLE_DISC,
  CYCLE_MAP_SHARED_LEAST,
  type CycleMapBlockBox,
  type CycleMapBox,
  type CycleMapOpening,
  type CycleMapUnder,
  type CycleMapUnderPlan,
} from "./cycle-map-layout";

/** How wide an opened mark is at most, in px, at every size. Its band may have less to give it. */
export const CYCLE_MAP_OPEN_WIDTH = 340;

/** How long a mark takes to open, or to close, in ms. */
export const CYCLE_MAP_OPEN_MS = 220;

/** The opened frame's own edge, each side, in px. */
const EDGE = 1;

/** Where a titled mark's disc stands past its leading edge, in px: its edge and its padding. */
export const CYCLE_MAP_DISC_INSET = 7;

/** Where a mark's words start past its disc's left edge, in px: the disc and the gap after it. */
const DISC_ROOM = CYCLE_DISC + 8;

/** What a titled mark takes across beside its words, in px: up to where they start, then its padding and edge. */
export const CYCLE_MAP_WORDS_INSET = CYCLE_MAP_DISC_INSET + DISC_ROOM + 9;

/** The narrowest titled mark, in px, that still shows words. */
export const CYCLE_MAP_WORDS_LEAST = 120;

/** What a detail may hold that answers a right-click with a menu of its own: some atoms, and an arc's verbs. */
const PARTS_WITH_MENUS =
  '[data-slot="cycle-atom"], [data-slot="tug-commit-sha-text"], [data-slot="tug-session-identity"], [data-slot="cycle-arc-verbs"]';

/** A mark a host has open on its map, and what stands in it. */
export interface CycleMapOpen {
  /** The mark's key (`entryKey`, `sketchKey`). */
  key: string;
  /** It is on its way shut. It stays open until `onClosed` says it is not. */
  closing: boolean;
  /** The series hue of the mark's lane, drawn as a bar beside its head. Absent, there is none. */
  lane?: number;
  /** Stands beside the mark's disc, or at the head of what opens under its row. */
  head: React.ReactNode;
  /** Stands under the head, the frame's whole width. */
  body: React.ReactNode;
  /** The mark is shut, and the map is as it was. */
  onClosed: () => void;
  /**
   * The mark was asked for from elsewhere, so `onOpened` is said of it even
   * when the map mounts with it open.
   */
  announced?: boolean;
  /** The mark is open, and this is its frame. Not said of one the map mounted open, unless `announced`. */
  onOpened?: (frame: HTMLElement) => void;
}

/** An opened mark by its key, since each plane numbers its own marks. */
export interface MarkOpening {
  key: string;
  /** How far it has grown, from 0 (closed) to 1 (open). */
  grown: number;
  /** It is on its way shut. */
  closing: boolean;
}

/** What tells the map's planes which marks are open. */
export interface CycleMapMotion {
  /** The marks open now, in the order they were opened. */
  now: () => readonly MarkOpening[];
  /** Join the planes written on every frame. Returns the release. */
  join: (write: (openings: readonly MarkOpening[]) => void) => () => void;
  /** Stop a mark where it is. It goes nowhere until {@link finish}. */
  hold: (key: string) => void;
  /** Stand a mark where it was going, saying nothing of it until {@link land}. */
  finish: (key: string) => void;
  /** Say where a mark that was {@link finish}ed has landed. */
  land: (key: string) => void;
}

/** Ease in and out: how far along the motion is at a point of its time. */
export function cycleMapOpenEase(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2;
}

/** What a titled mark shows of itself while it stands narrower than it is closed. */
export interface CycleMapNarrowed {
  /** How much of its width is gone, in px, which is what its words are cut by. */
  cut: number;
  /** How much of its words shows, from 0 to 1. */
  shown: number;
  /** How far its disc moves toward its leading edge, in px, to stand centred once the mark is not much wider. */
  tuck: number;
}

/**
 * A titled mark `now` px wide that is `closed` px wide when no mark is open.
 * `shown` is how much of its words the motion leaves it (`wordsShownAt`).
 */
export function cycleMapNarrowed(closed: number, now: number, shown: number): CycleMapNarrowed {
  const cut = Math.max(0, closed - now);
  return {
    cut,
    shown,
    tuck: cut === 0 ? 0 : Math.max(0, CYCLE_MAP_DISC_INSET - Math.max(0, (now - CYCLE_DISC) / 2)),
  };
}

/**
 * Whether a titled mark shows its words, 1 or 0, on a step where it stands
 * `width` px wide: none where it is narrower than closed and than
 * {@link CYCLE_MAP_WORDS_LEAST}. So at rest a mark shows its words or none, and
 * never half of them.
 */
export function wordsShownAt(closed: number, width: number): number {
  return width < closed && width < CYCLE_MAP_WORDS_LEAST ? 0 : 1;
}

/**
 * The sizes of marks open together: `widthsAt` is how wide their plane lets
 * each be at their heights, since they give each other width and their wires'
 * turns can take from it, and `heightsAt` how tall what each holds stands at
 * its width. A width that does not come back is given up, never taken again,
 * so they settle.
 */
export function settleOpenSizes(
  widthsAt: (heights: readonly number[]) => readonly number[],
  heightsAt: (widths: readonly number[]) => readonly number[],
  from: readonly number[],
): { widths: readonly number[]; heights: readonly number[] } {
  let widths = widthsAt(from);
  for (;;) {
    const heights = heightsAt(widths);
    const next = widthsAt(heights);
    if (next.every((width, i) => width >= widths[i]!)) return { widths, heights };
    widths = widths.map((width, i) => Math.min(width, next[i]!));
  }
}

/** One mark's motion. */
interface MarkRun {
  grown: number;
  /** Where it is going, 0 or 1, or null before it has been sent anywhere. */
  to: number | null;
  /** Where its clock started it from. */
  from: number;
  /** Its clock, while it moves. */
  clock: Animation | null;
}

/**
 * Runs a map's openings: from `opens`, which marks are open and which way each
 * is going, to the planes that joined. Each mark has a clock of its own, so one
 * opened while another moves disturbs nothing. A mark turned back part way goes
 * back from where it is, in that share of the time.
 *
 * Nothing runs until the map is `settled`, its bands cut for its host: a mark
 * the map mounts open would otherwise be said open, and scrolled to, where it
 * stood before the fold moved it.
 */
export function useCycleMapMotion(
  rootRef: React.RefObject<HTMLElement | null>,
  opens: readonly CycleMapOpen[],
  settled: boolean,
): CycleMapMotion {
  const state = useRef({ runs: new Map<string, MarkRun>(), mounted: false, frame: 0 }).current;
  const opensRef = useRef(opens);
  opensRef.current = opens;

  const motionRef = useRef<(CycleMapMotion & { writeAll: () => void }) | null>(null);
  if (motionRef.current === null) {
    const writers = new Set<(openings: readonly MarkOpening[]) => void>();
    const now = (): MarkOpening[] =>
      [...state.runs].map(([key, run]) => ({ key, grown: run.grown, closing: run.to === 0 }));
    motionRef.current = {
      now,
      writeAll: () => {
        const openings = now();
        for (const write of writers) write(openings);
      },
      join: (write) => {
        writers.add(write);
        return () => writers.delete(write);
      },
      hold: (key) => {
        const run = state.runs.get(key);
        if (run !== undefined) stopRun(run);
      },
      finish: (key) => {
        const run = state.runs.get(key);
        if (run === undefined || run.to === null) return;
        stopRun(run);
        run.grown = run.to;
        motionRef.current?.writeAll();
      },
      land: (key) => {
        const run = state.runs.get(key);
        if (run !== undefined && run.clock === null && run.grown === run.to) sayRef.current(key);
      },
    };
  }
  const motion = motionRef.current;

  /** Say where a mark has landed. */
  const sayRef = useRef((_key: string): void => {});
  sayRef.current = (key) => {
    const open = opensRef.current.find((one) => one.key === key);
    if (open === undefined) return;
    if (state.runs.get(key)?.to === 0) {
      open.onClosed();
      return;
    }
    const frame = rootRef.current?.querySelector<HTMLElement>(
      `[data-slot="cycle-map-opened"][data-key="${CSS.escape(key)}"], [data-slot="cycle-map-under"][data-key="${CSS.escape(key)}"]`,
    );
    if (frame != null) open.onOpened?.(frame);
  };

  /** Which marks are open and which way each is going: what a motion starts on. */
  const going = opens.map((open) => `${open.key}:${open.closing ? 0 : 1}`).join(" ");
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!settled || root === null) return;
    const mounting = !state.mounted;
    state.mounted = true;
    const { runs } = state;

    /** Say where a mark has landed, unless the map mounted with it open and nobody asked for it. */
    const say = (key: string): void => {
      const announced = opensRef.current.find((one) => one.key === key)?.announced === true;
      if (mounting && !announced && runs.get(key)?.to !== 0) return;
      sayRef.current(key);
    };
    const step = (): void => {
      let moving = false;
      for (const run of runs.values()) {
        if (run.clock === null || run.to === null) continue;
        moving = true;
        const t = run.clock.effect?.getComputedTiming().progress;
        // Past its end the clock has no progress, and its landing is due.
        if (typeof t === "number") run.grown = run.from + (run.to - run.from) * cycleMapOpenEase(t);
      }
      state.frame = moving ? requestAnimationFrame(step) : 0;
      if (moving) motion.writeAll();
    };

    const open = opensRef.current;
    for (const [key, run] of runs) {
      if (open.some((one) => one.key === key)) continue;
      runs.delete(key);
      stopRun(run);
    }
    const landed: string[] = [];
    for (const { key, closing } of open) {
      const run = runs.get(key) ?? { grown: 0, to: null, from: 0, clock: null };
      runs.set(key, run);
      const to = closing ? 0 : 1;
      if (run.to === to) continue;
      stopRun(run);
      run.to = to;
      run.from = run.grown;
      if (mounting || run.from === to || !isTugMotionEnabled() || getTugTiming() === 0) {
        run.grown = to;
        landed.push(key);
        continue;
      }
      const clock = timelineMark(root, CYCLE_MAP_OPEN_MS * Math.abs(to - run.from));
      run.clock = clock;
      clock.finished.then(
        () => {
          if (run.clock !== clock) return;
          run.clock = null;
          run.grown = to;
          motion.writeAll();
          say(key);
        },
        // Called off: whoever cancelled it has the mark now.
        () => {},
      );
    }
    // The planes wrote before this knew of these marks: each stands where it starts from.
    motion.writeAll();
    if (state.frame === 0) state.frame = requestAnimationFrame(step);
    for (const key of landed) say(key);
  }, [going, settled, motion, rootRef, state]);

  useLayoutEffect(
    () => () => {
      cancelAnimationFrame(state.frame);
      state.frame = 0;
      state.mounted = false;
      for (const run of state.runs.values()) stopRun(run);
      state.runs.clear();
    },
    [state],
  );

  return motion;
}

/** Stop a mark where it is. */
function stopRun(run: MarkRun): void {
  const { clock } = run;
  // Let go of first: a clock that is cancelled has nobody to land.
  run.clock = null;
  clock?.cancel();
}

/** A plane's or a shelf's pixels, as they are written. */
export interface PlanePlaces {
  width: number;
  height: number;
  boxes: readonly CycleMapBox[];
  /** The block frames, or the shelf's one frame, in the order they are drawn. */
  frames: readonly Omit<CycleMapBlockBox, "members">[];
  /** The wires, in their strokes' order; null where none is drawn. */
  wires: readonly (MapWirePath | null)[] | null;
  /** What each titled mark shows of itself, in the boxes' order; null when none is narrower than it is closed. */
  narrowed: readonly CycleMapNarrowed[] | null;
}

/** An opened mark as its own plane knows it, by its number there. */
export interface PlaneOpening {
  n: number;
  grown: number;
}

/** A plane laid out closed and then with one open mark more on each step. */
interface PlaneSpread {
  steps: readonly { boxes: readonly CycleMapBox[] }[];
}

/** A set of a plane's open marks, each at the size it settled to beside the others. */
interface OpenSizes {
  openings: readonly CycleMapOpening[];
  /** The width what each holds was laid out at. */
  widths: ReadonlyMap<number, number>;
}

/** What a plane remembers of its open marks from one write to the next. */
interface PlaneMemory<S> {
  /** What each open mark holds, by the mark's number: what its height is read from. */
  details: Map<number, HTMLElement>;
  /** The sizes of each set of marks met so far, by {@link setKey}. */
  sizes: Map<string, OpenSizes>;
  spreadOf: ((sets: readonly (readonly CycleMapOpening[])[]) => S | null) | null;
  /** The last chain of sets asked for: a motion asks for one on every frame. */
  last: { sets: readonly OpenSizes[]; spread: S | null } | null;
  /** The marks last said to be crowded, so it is said of them once. */
  told: string;
  watch: ResizeObserver | null;
  /** Read the details again, and write the plane if one has changed. */
  reread: () => void;
}

const setKey = (marks: readonly number[]): string => [...marks].sort((a, b) => a - b).join(" ");

/**
 * Keeps one plane drawn with the map's opened marks. `numberOf` gives a mark's
 * number on this plane, or undefined when it stands on another; `spreadOf` lays
 * the plane out for sets of open marks, and is the same function until the
 * plane is another; `placesOf` works the plane out along such a spread, or
 * closed for null.
 *
 * What an open mark holds is laid out at the width the mark has beside every
 * other that is open here, so its height is read before it moves. A set of
 * marks is measured once and kept until something in it changes size.
 *
 * Marks open beside each other narrow to share the plane. When one would stand
 * under {@link CYCLE_MAP_SHARED_LEAST}, `onCrowded` is told which have to shut
 * (`gives`) and which had not begun to open (`waits`).
 *
 * After every commit the plane is written again, since the commit may have
 * drawn it closed. A plane no mark has opened on is never written.
 */
export function usePlaneOpening<S extends PlaneSpread>(
  planeRef: React.RefObject<HTMLElement | null>,
  motion: CycleMapMotion,
  {
    numberOf,
    spreadOf,
    placesOf,
    onCrowded,
  }: {
    numberOf: (key: string) => number | undefined;
    spreadOf: (sets: readonly (readonly CycleMapOpening[])[]) => S | null;
    placesOf: (spread: S | null, openings: readonly PlaneOpening[]) => PlanePlaces;
    onCrowded: ((gives: readonly string[], waits: readonly string[]) => void) | undefined;
  },
): void {
  const moved = useRef(false);
  const memory = useRef<PlaneMemory<S>>({
    details: new Map(),
    sizes: new Map(),
    spreadOf: null,
    last: null,
    told: "",
    watch: null,
    reread: () => {},
  }).current;

  useLayoutEffect(() => {
    const watch = new ResizeObserver(() => memory.reread());
    memory.watch = watch;
    return () => {
      watch.disconnect();
      memory.watch = null;
    };
  }, [memory]);

  useLayoutEffect(() => {
    const plane = planeRef.current;
    if (plane === null) return;
    const { details, sizes } = memory;
    if (memory.spreadOf !== spreadOf) {
      memory.spreadOf = spreadOf;
      sizes.clear();
    }
    const mounted = new Map<number, HTMLElement>();
    for (const el of plane.querySelectorAll<HTMLElement>('[data-slot="cycle-map-opened"]')) {
      const n = numberOf(el.dataset.key ?? "");
      const detail = el.querySelector<HTMLElement>('[data-slot="cycle-map-opened-detail"]');
      if (n !== undefined && detail !== null) mounted.set(n, detail);
    }
    for (const n of new Set([...details.keys(), ...mounted.keys()])) {
      const [was, is] = [details.get(n), mounted.get(n)];
      if (was === is) continue;
      if (was !== undefined) memory.watch?.unobserve(was);
      if (is !== undefined) memory.watch?.observe(is);
      for (const [key, { widths }] of sizes) if (widths.has(n)) sizes.delete(key);
    }
    memory.details = mounted;

    /** Lay what these marks hold out at these widths. */
    const layOut = (widths: ReadonlyMap<number, number>): void => {
      for (const [n, width] of widths) {
        const to = `${width - EDGE * 2}px`;
        const { style } = mounted.get(n)!;
        // The width is written here alone: a render has no say in it.
        if (style.width !== to) style.width = to;
      }
    };
    const heightsOf = (marks: readonly number[]): number[] => marks.map((n) => mounted.get(n)!.offsetHeight + EDGE * 2);
    const openingsOf = (marks: readonly number[], heights: readonly number[]): CycleMapOpening[] =>
      marks.map((n, i) => ({ n, width: CYCLE_MAP_OPEN_WIDTH, height: heights[i]! }));
    const widthsOf = (marks: readonly number[], heights: readonly number[]): number[] => {
      const boxes = spreadOf([openingsOf(marks, heights)])?.steps[1]?.boxes;
      return marks.map((n) => boxes?.find((box) => box.n === n)?.width ?? CYCLE_MAP_OPEN_WIDTH);
    };
    const sizesOf = (marks: readonly number[]): OpenSizes => {
      const key = setKey(marks);
      const held = sizes.get(key);
      if (held !== undefined) return held;
      const byMark = (widths: readonly number[]) => new Map(marks.map((n, i) => [n, widths[i]!]));
      const { widths, heights } = settleOpenSizes(
        (at) => widthsOf(marks, at),
        (at) => {
          layOut(byMark(at));
          return heightsOf(marks);
        },
        marks.map(() => 0),
      );
      const made = { openings: openingsOf(marks, heights), widths: byMark(widths) };
      sizes.set(key, made);
      return made;
    };

    /** Say which marks have to shut, when those staying open have no room beside each other. */
    const sayCrowded = (here: readonly (MarkOpening & { n: number })[], full: OpenSizes): void => {
      const marks = here.map(({ n }) => n);
      const room = (widths: readonly number[]): boolean => widths.every((width) => width >= CYCLE_MAP_SHARED_LEAST);
      if (marks.length < 2 || here.some(({ closing }) => closing) || room([...full.widths.values()])) {
        memory.told = "";
        return;
      }
      const key = setKey(marks);
      if (onCrowded === undefined || memory.told === key) return;
      memory.told = key;
      const heightOf = new Map(full.openings.map(({ n, height }) => [n, height]));
      const kept = cycleMapKept(marks, (some) => room(widthsOf(some, some.map((n) => heightOf.get(n)!))));
      onCrowded(
        here.filter(({ n }) => !kept.includes(n)).map((one) => one.key),
        here.filter(({ n, grown }) => kept.includes(n) && grown === 0).map((one) => one.key),
      );
    };

    let write: PlaneWriter | null = null;
    const place = (openings: readonly MarkOpening[]): void => {
      const here = openings.flatMap((opening) => {
        const n = numberOf(opening.key);
        return n !== undefined && mounted.has(n) ? [{ ...opening, n }] : [];
      });
      if (here.length === 0 && !moved.current) return;
      moved.current = here.length > 0;
      write ??= planeWriter(plane);
      if (here.length === 0) {
        write(placesOf(null, []), []);
        return;
      }
      // The furthest grown first: each step of the chain opens one mark more.
      const chain = [...here].sort((a, b) => b.grown - a.grown);
      const sets = chain.map((_, i) => sizesOf(chain.slice(0, i + 1).map(({ n }) => n)));
      const full = sets[sets.length - 1]!;
      layOut(full.widths);
      const { last } = memory;
      if (last === null || last.sets.length !== sets.length || last.sets.some((set, i) => set !== sets[i])) {
        memory.last = { sets, spread: spreadOf(sets.map((set) => set.openings)) };
      }
      const shut = chain.every(({ grown }) => grown === 0);
      write(placesOf(shut ? null : memory.last!.spread, chain), chain);
      sayCrowded(here, full);
    };
    memory.reread = () => {
      const marks = motion.now().flatMap(({ key }) => {
        const n = numberOf(key);
        return n !== undefined && mounted.has(n) ? [n] : [];
      });
      const held = sizes.get(setKey(marks));
      if (held === undefined) return;
      const now = heightsOf(held.openings.map(({ n }) => n));
      if (held.openings.every(({ height }, i) => height === now[i])) return;
      sizes.clear();
      place(motion.now());
    };
    place(motion.now());
    return motion.join(place);
  });
}

/** What a plane remembers of the arcs open under its rows from one write to the next. */
interface UnderMemory {
  /** Each opening's element, by its mark's number there, and the release of its place in the card's fit. */
  mounted: Map<number, { el: HTMLElement; frame: HTMLElement; release: () => void }>;
  /** How tall what each holds stands, in px. */
  heights: Map<HTMLElement, number>;
  /** How far above each opening its tile starts, in px. */
  leads: Map<number, number>;
  watch: ResizeObserver | null;
  reread: () => void;
}

/**
 * Keeps one plane drawn with arcs open under their tiles' rows. `placesOf`
 * works the plane out for how far each has opened, and `onGained` is told how
 * much taller the plane stands for them.
 *
 * An opening is as wide as the map and as tall as what it holds, so opening
 * one changes no other's size. Each is offered to its card's fit
 * (`registerRailFlux`), so the opening and the card's height move as one.
 *
 * As with {@link usePlaneOpening}, the plane is written again after every
 * commit, and one no arc has opened on is never written.
 */
export function usePlaneUnder(
  planeRef: React.RefObject<HTMLElement | null>,
  motion: CycleMapMotion,
  {
    numberOf,
    placesOf,
    onGained,
  }: {
    numberOf: (key: string) => number | undefined;
    placesOf: (openings: readonly CycleMapUnder[]) => { plane: PlanePlaces; plan: CycleMapUnderPlan };
    onGained: (plane: HTMLElement, gained: number) => void;
  },
): void {
  const moved = useRef(false);
  const gainedRef = useRef(onGained);
  gainedRef.current = onGained;
  const memory = useRef<UnderMemory>({
    mounted: new Map(),
    heights: new Map(),
    leads: new Map(),
    watch: null,
    reread: () => {},
  }).current;

  useLayoutEffect(() => {
    const plane = planeRef.current;
    const watch = new ResizeObserver(() => memory.reread());
    memory.watch = watch;
    for (const { frame } of memory.mounted.values()) watch.observe(frame);
    return () => {
      watch.disconnect();
      memory.watch = null;
      for (const { release } of memory.mounted.values()) release();
      memory.mounted.clear();
      // A plane that goes with an arc open takes back the height it asked for:
      // no other plane need be written after it.
      if (plane !== null && moved.current) gainedRef.current(plane, 0);
    };
  }, [memory, planeRef]);

  useLayoutEffect(() => {
    const plane = planeRef.current;
    if (plane === null) return;
    const { mounted, heights, leads } = memory;

    const found = new Map<number, { el: HTMLElement; frame: HTMLElement }>();
    for (const el of plane.querySelectorAll<HTMLElement>('[data-slot="cycle-map-under"]')) {
      const n = numberOf(el.dataset.key ?? "");
      const frame = el.querySelector<HTMLElement>('[data-slot="cycle-map-under-frame"]');
      if (n !== undefined && frame !== null) found.set(n, { el, frame });
    }
    for (const [n, one] of mounted) {
      if (found.get(n)?.el === one.el) continue;
      one.release();
      memory.watch?.unobserve(one.frame);
      heights.delete(one.frame);
      mounted.delete(n);
    }
    const depthOf = (frame: HTMLElement): number => cycleMapUnderDepth(heights.get(frame) ?? frame.offsetHeight);
    for (const [n, { el, frame }] of found) {
      if (mounted.has(n)) continue;
      const key = el.dataset.key!;
      const release = registerRailFlux(el, {
        span: () => {
          const run = motion.now().find((one) => one.key === key);
          const depth = depthOf(frame);
          return { now: (run?.grown ?? 0) * depth, target: run === undefined || run.closing ? 0 : depth };
        },
        lead: () => leads.get(n) ?? 0,
        hold: () => motion.hold(key),
        finish: () => motion.finish(key),
        land: () => motion.land(key),
      });
      mounted.set(n, { el, frame, release });
      memory.watch?.observe(frame);
    }

    let write: PlaneWriter | null = null;
    const place = (openings: readonly MarkOpening[]): void => {
      if (mounted.size === 0 && !moved.current) return;
      moved.current = mounted.size > 0;
      const grownOf = new Map(openings.map(({ key, grown }) => [key, grown]));
      const { plane: places, plan } = placesOf(
        [...mounted].map(([n, { el, frame }]) => ({ n, depth: (grownOf.get(el.dataset.key ?? "") ?? 0) * depthOf(frame) })),
      );
      write ??= planeWriter(plane);
      write(places, []);
      for (const { n, top, depth, join } of plan.places) {
        const { el } = mounted.get(n)!;
        el.style.top = `${top}px`;
        el.style.height = `${depth}px`;
        const line = plane.querySelector<HTMLElement>(`.cycle-map-under-join[data-join="${n}"]`);
        if (line !== null) {
          line.style.left = `${join.left}px`;
          line.style.top = `${join.top}px`;
          line.style.height = `${join.height}px`;
        }
        const tile = places.boxes.find((box) => box.n === n);
        if (tile !== undefined) leads.set(n, top - tile.top);
      }
      onGained(plane, plan.gained);
    };
    const measure = (): boolean => {
      let changed = false;
      for (const { frame } of mounted.values()) {
        const height = frame.offsetHeight;
        if (heights.get(frame) === height) continue;
        heights.set(frame, height);
        changed = true;
      }
      return changed;
    };
    memory.reread = () => {
      if (measure()) place(motion.now());
    };
    measure();
    place(motion.now());
    return motion.join(place);
  });
}

type PlaneWriter = (places: PlanePlaces, openings: readonly PlaneOpening[]) => void;

/** Finds a plane's elements once, for writing places on them. */
function planeWriter(plane: HTMLElement): PlaneWriter {
  const all = <T extends Element>(selector: string): T[] => [...plane.querySelectorAll<T>(selector)];
  const marks = new Map(all<HTMLElement>("[data-mark]").map((el) => [Number(el.dataset.mark), el]));
  const frames = all<HTMLElement>(".cycle-map-block");
  const opened = new Map(all<HTMLElement>('[data-slot="cycle-map-opened"]').map((el) => [el.dataset.key, el]));
  const svg = plane.querySelector<SVGSVGElement>(".cycle-map-wires");
  const wires = new Map(
    all<SVGGElement>("[data-wire]").map((el) => [
      Number(el.dataset.wire),
      {
        origin: el.querySelector(".cycle-map-wire-origin"),
        line: el.querySelector(".cycle-map-wire-line"),
        head: el.querySelector(".cycle-map-wire-head"),
      },
    ]),
  );
  // A shelf fills its map's width, and says only how narrow it may be.
  const width = plane.dataset.slot === "cycle-map-shelf" ? "minWidth" : "width";
  const setBox = (el: HTMLElement, box: Omit<CycleMapBlockBox, "members">): void => {
    el.style.left = `${box.left}px`;
    el.style.top = `${box.top}px`;
    el.style.width = `${box.width}px`;
    el.style.height = `${box.height}px`;
  };
  const setNarrowed = (el: HTMLElement, narrowed: CycleMapNarrowed | undefined): void => {
    if (narrowed === undefined || narrowed.cut === 0) {
      if (el.dataset.narrowed === undefined) return;
      delete el.dataset.narrowed;
      for (const name of ["cut", "shown", "tuck"]) el.style.removeProperty(`--tugx-cycle-map-${name}`);
      return;
    }
    el.dataset.narrowed = "";
    el.style.setProperty("--tugx-cycle-map-cut", `${narrowed.cut}px`);
    el.style.setProperty("--tugx-cycle-map-shown", String(narrowed.shown));
    el.style.setProperty("--tugx-cycle-map-tuck", `${narrowed.tuck}px`);
  };
  return (places, openings) => {
    const grownOf = new Map(openings.map(({ n, grown }) => [n, grown]));
    plane.style[width] = `${places.width}px`;
    plane.style.height = `${places.height}px`;
    svg?.setAttribute("width", String(places.width));
    svg?.setAttribute("height", String(places.height));
    places.boxes.forEach((box, i) => {
      const el = marks.get(box.n);
      if (el === undefined) return;
      const narrowed = places.narrowed?.[i];
      // An open mark's button is its disc alone, which rides at the frame's
      // top-left corner and keeps its size. One that opens from a mark narrowed
      // to its disc sets out from where that disc stood.
      if (el.dataset.open !== undefined) {
        el.style.left = `${box.left - (narrowed?.tuck ?? 0)}px`;
        el.style.top = `${box.top}px`;
        const frame = opened.get(el.dataset.key);
        if (frame === undefined) return;
        setBox(frame, box);
        frame.style.setProperty("--tugx-cycle-map-grown", String(grownOf.get(box.n) ?? 0));
        frame.style.setProperty("--tugx-cycle-map-shown", String(narrowed?.shown ?? 1));
        return;
      }
      setBox(el, box);
      setNarrowed(el, narrowed);
    });
    places.frames.forEach((box, i) => {
      const el = frames[i];
      if (el !== undefined) setBox(el, box);
    });
    places.wires?.forEach((wire, i) => {
      const el = wires.get(i);
      if (wire === null || el === undefined) return;
      el.origin?.setAttribute("cx", String(wire.origin[0]));
      el.origin?.setAttribute("cy", String(wire.origin[1]));
      el.line?.setAttribute("d", wire.line);
      el.head?.setAttribute("d", wire.head);
    });
  };
}

/**
 * An arc open under its tile's row, across the map's whole width. It has its
 * own ground, so the wires that pass run behind it, and its plane gives it its
 * place and how much of it shows (`usePlaneUnder`): what it holds stands still
 * and is uncovered from the top down. One on its way shut takes no press.
 */
export function CycleMapUnderOpening({
  open,
  left,
}: {
  open: CycleMapOpen;
  /** Where the map's one left edge stands on its plane, in px. */
  left: number;
}): React.ReactElement {
  return (
    <div
      className="cycle-map-under"
      data-slot="cycle-map-under"
      data-key={open.key}
      data-closing={open.closing || undefined}
      inert={open.closing}
      style={{ left, width: `calc(var(--tugx-cycle-map-across, 100%) - ${left}px)` }}
    >
      <div className="cycle-map-under-frame" data-slot="cycle-map-under-frame">
        {open.head}
        {open.body}
      </div>
    </div>
  );
}

/**
 * An opened mark's frame. It mounts at the closed mark's box, under the mark's
 * own button, which goes on drawing the disc at the frame's top-left corner,
 * wherever that goes, and is what closes it. What the
 * closed mark said (`words`) fades as the head and the body come in, so the
 * first frame and the last look as the closed mark does. Its plane gives what
 * it holds a width, and reads its height (`usePlaneOpening`).
 *
 * What stands in it is a read-only document: its text is selected by a drag
 * and copied, and the atoms in it answer a press and a right-click.
 */
export function CycleMapOpened({
  open,
  box,
  disc,
  words,
  exit,
}: {
  open: CycleMapOpen;
  /** The closed mark's box. */
  box: CycleMapBox;
  /** Where the mark's disc stands in that box. */
  disc: { left: number; top: number };

  /** The closed mark's words, on a map whose marks say them, else null. */
  words: React.ReactNode;
  /** The mark's exit mark, which hangs from the frame's corner while it is open. */
  exit: React.ReactNode;
}): React.ReactElement {
  const detailRef = useRef<HTMLDivElement | null>(null);
  const annotation = useAnnotationMenu({ originRef: detailRef });
  const { ResponderScope, responderRef, menu } = useReadOnlyTextSurface(detailRef, {
    annotation,
    ownMenus: PARTS_WITH_MENUS,
  });
  useAnnotationClicks(detailRef, {});
  const setDetail = useCallback(
    (el: HTMLDivElement | null): void => {
      detailRef.current = el;
      responderRef(el);
    },
    [responderRef],
  );

  const start = disc.left - EDGE + DISC_ROOM;
  return (
    <div
      className="cycle-map-opened"
      data-slot="cycle-map-opened"
      data-key={open.key}
      data-closing={open.closing || undefined}
      style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
    >
      <div className="cycle-map-opened-clip">
        {words !== null ? (
          <div
            className="cycle-map-opened-words"
            aria-hidden
            style={{ left: start, width: box.width - EDGE * 2 - start - 8, height: box.height - EDGE * 2 }}
          >
            {words}
          </div>
        ) : null}
        <ResponderScope>
          <div
            ref={setDetail}
            className="cycle-map-opened-detail"
            data-slot="cycle-map-opened-detail"
          >
            <div
              className="cycle-map-opened-head"
              data-hue={open.lane}
              style={{ paddingBlockStart: disc.top - EDGE, paddingInlineStart: start }}
            >
              <div className="cycle-map-opened-title">{open.head}</div>
            </div>
            <div className="cycle-map-opened-body">{open.body}</div>
          </div>
          {menu}
        </ResponderScope>
      </div>
      {exit}
    </div>
  );
}
