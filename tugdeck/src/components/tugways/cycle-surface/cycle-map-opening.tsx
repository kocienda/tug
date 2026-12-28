/**
 * cycle-map-opening — a map's marks opening: the motion, and the writes that
 * move the map around what opens.
 *
 * What a mark opens stands under the mark's row, across the map's whole width,
 * and the mark is left as it is. Where everything goes is `cycle-map-layout`'s
 * to say (`cycleMapUnder`). This module says when, and puts it on the page.
 *
 * Several marks can be open at once, each opened as far as its own motion has
 * brought it. React draws the closed map and mounts what opens at no height.
 * From there nothing goes through React: each frame of the motion works out the
 * plane's geometry and writes it on the marks, the block frames, the wires and
 * the plane. A render in the middle of it, or while a mark stands open, draws
 * the closed map again, and the plane writes the open one back over it before
 * paint.
 *
 * The wires are why each frame is written: a wire is one path from the diagram
 * pen, whose turns and head no transform can stretch. The clock is
 * TugAnimator's (`timelineMark`), and it lands the motion; the frame loop only
 * reads it. With motion off the mark goes straight to where it ends. A sidebar
 * card may hold a clock and land it, so the opening moves as one with the
 * card's height.
 *
 * Laws: [L06] how far a mark has opened is appearance, held in a ref and
 *       written to the DOM; [L13] the animator owns the clock and the landing;
 *       [L19] component authoring guide; [L27] the loop, the clock and the
 *       observer end with their owner.
 *
 * @module components/tugways/cycle-surface/cycle-map-opening
 */

import React, { useLayoutEffect, useRef } from "react";

import { timelineMark } from "@/components/tugways/tug-animator";
import type { MapWirePath } from "@/lib/lazy/load-tuggraphics";
import { getTugTiming, isTugMotionEnabled } from "@/lib/scale-timing";

import { registerRailFlux } from "@/lib/rail-flux";

import {
  cycleMapUnderDepth,
  type CycleMapBlockBox,
  type CycleMapBox,
  type CycleMapUnder,
  type CycleMapUnderPlan,
} from "./cycle-map-layout";

/** How long a mark takes to open, or to close, in ms. */
export const CYCLE_MAP_OPEN_MS = 220;

/** A mark a host has open on its map, and what stands in it. */
export interface CycleMapOpen {
  /** The mark's key (`entryKey`, `sketchKey`). */
  key: string;
  /** It is on its way shut. It stays open until `onClosed` says it is not. */
  closing: boolean;
  /** What it opens to, the map's whole width. */
  body: React.ReactNode;
  /** The mark is shut, and the map is as it was. */
  onClosed: () => void;
  /**
   * The mark was asked for from elsewhere, so `onOpened` is said of it even
   * when the map mounts with it open.
   */
  announced?: boolean;
  /** The mark is open, and this is what it opened. Not said of one the map mounted open, unless `announced`. */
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
      `[data-slot="cycle-map-under"][data-key="${CSS.escape(key)}"]`,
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
interface PlanePlaces {
  width: number;
  height: number;
  boxes: readonly CycleMapBox[];
  /** The block frames, or the shelf's one frame, in the order they are drawn. */
  frames: readonly Omit<CycleMapBlockBox, "members">[];
  /** The wires, in their strokes' order; null where none is drawn. */
  wires: readonly (MapWirePath | null)[] | null;
}

/** What a plane remembers of the marks open under its rows from one write to the next. */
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
 * Keeps one plane drawn with marks open under their rows. `placesOf`
 * works the plane out for how far each has opened, and `onGained` is told how
 * much taller the plane stands for them.
 *
 * An opening is as wide as the map and as tall as what it holds, so opening
 * one changes no other's size. Each is offered to its card's fit
 * (`registerRailFlux`), so the opening and the card's height move as one.
 *
 * After every commit the plane is written again, since the commit may have
 * drawn it closed. One no mark has opened on is never written.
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
      write(places);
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

type PlaneWriter = (places: PlanePlaces) => void;

/** Finds a plane's elements once, for writing places on them. */
function planeWriter(plane: HTMLElement): PlaneWriter {
  const all = <T extends Element>(selector: string): T[] => [...plane.querySelectorAll<T>(selector)];
  const marks = new Map(all<HTMLElement>("[data-mark]").map((el) => [Number(el.dataset.mark), el]));
  const frames = all<HTMLElement>(".cycle-map-block");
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
  const setBox = (el: HTMLElement | undefined, box: Omit<CycleMapBlockBox, "members">): void => {
    if (el === undefined) return;
    el.style.left = `${box.left}px`;
    el.style.top = `${box.top}px`;
    el.style.width = `${box.width}px`;
    el.style.height = `${box.height}px`;
  };
  return (places) => {
    plane.style[width] = `${places.width}px`;
    plane.style.height = `${places.height}px`;
    svg?.setAttribute("width", String(places.width));
    svg?.setAttribute("height", String(places.height));
    for (const box of places.boxes) setBox(marks.get(box.n), box);
    places.frames.forEach((box, i) => setBox(frames[i], box));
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
 * What a mark opened, under its row and across the map's whole width. It has
 * its own ground, so the wires that pass run behind it, and its plane gives it
 * its place and how much of it shows (`usePlaneUnder`): what it holds stands
 * still and is uncovered from the top down. One on its way shut takes no press.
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
        {open.body}
      </div>
    </div>
  );
}


