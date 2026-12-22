/**
 * cycle-map-opening — a map's mark opening where it stands: the frame it
 * grows into, the motion, and the writes that move the map around it.
 *
 * Where everything goes is `cycle-map-layout`'s to say: it lays a plane out
 * closed and open (`spreadCycleMap`, `spreadCycleMapShelf`) and gives any point
 * between the two. This module says when, and puts it on the page.
 *
 * React draws the closed map, and mounts the opened mark's frame at the closed
 * mark's box. From there nothing goes through React: the frame's content is
 * laid out whole at its open width when it mounts, so its height is read before
 * the first frame, and then each frame of the motion works out the plane's
 * geometry and writes it on the marks, the block frames, the wires and the
 * plane. A render in the middle of it, or while a mark stands open, draws the
 * closed map again, and the plane writes the open one back over it before
 * paint.
 *
 * The marks beside the open one give it their width. A titled one's words stay
 * laid out at their closed width and are cut, with a soft edge, so they never
 * wrap again as it narrows; where it ends too narrow to read they fade out
 * (`cycleMapNarrowed`).
 *
 * The wires are why each frame is written: a wire is one path from the diagram
 * pen, whose turns and head no transform can stretch. The clock is
 * TugAnimator's (`timelineMark`), and it lands the motion; the frame loop only
 * reads it. With motion off the mark goes straight to where it ends.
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

import { CYCLE_DISC, type CycleMapBlockBox, type CycleMapBox } from "./cycle-map-layout";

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

/** The mark a host has open on its map, and what stands in it. */
export interface CycleMapOpen {
  /** The mark's key (`entryKey`, `sketchKey`). */
  key: string;
  /** It is on its way shut. It stays open until `onClosed` says it is not. */
  closing: boolean;
  /** The series hue of the mark's lane, drawn as a bar beside its head. Absent, there is none. */
  lane?: number;
  /** Stands beside the mark's disc. */
  head: React.ReactNode;
  /** Stands under the disc and the head, the frame's whole width. */
  body: React.ReactNode;
  /** The mark is shut, and the map is as it was. */
  onClosed: () => void;
  /**
   * The mark was asked for from elsewhere, so `onOpened` is said of it even
   * when the map mounts with it open.
   */
  announced?: boolean;
  /** The mark is open, and this is its frame. Not said of one the map mounted open, unless `announced`. */
  onOpened: (frame: HTMLElement) => void;
}

/** The opened mark by its key, since each plane numbers its own marks. */
export interface MarkOpening {
  key: string;
  /** The frame's height once open, its edge included. */
  height: number;
  /** How far it has grown, from 0 (closed) to 1 (open). */
  grown: number;
}

/** The opened mark as its own plane knows it, by its number there. */
export type PlaneOpening = Omit<MarkOpening, "key"> & { n: number };

/** What an opening is told, and what tells the map's planes. */
export interface CycleMapMotion {
  /** The mark open now, or null. */
  now: () => MarkOpening | null;
  /** Join the planes written on every frame. Returns the release. */
  join: (write: (opening: MarkOpening | null) => void) => () => void;
  /** The frame, its edge included, is this tall once open. */
  measured: (height: number) => void;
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
 * A titled mark on its way from its closed width to the one it has beside an
 * open mark. Its words go with the motion when it ends narrower than
 * {@link CYCLE_MAP_WORDS_LEAST}, so at rest a mark shows its words or none, and
 * never half of them.
 */
export function cycleMapNarrowed(closed: number, open: number, grown: number): CycleMapNarrowed {
  if (open >= closed) return { cut: 0, shown: 1, tuck: 0 };
  const cut = (closed - open) * grown;
  return {
    cut,
    shown: open < CYCLE_MAP_WORDS_LEAST ? 1 - grown : 1,
    tuck: Math.max(0, CYCLE_MAP_DISC_INSET - Math.max(0, (closed - cut - CYCLE_DISC) / 2)),
  };
}

/**
 * A mark's open size: `widthAt` is how wide its band lets it be at a height,
 * since its wires' turns can take from it, and `heightAt` how tall what it
 * holds stands at a width. A width that does not come back is given up, never
 * taken again, so the two settle.
 */
export function settleOpenSize(
  widthAt: (height: number) => number,
  heightAt: (width: number) => number,
  from: number,
): { width: number; height: number } {
  let width = widthAt(from);
  for (;;) {
    const height = heightAt(width);
    const next = widthAt(height);
    if (next >= width) return { width, height };
    width = next;
  }
}

/** `make`, holding its last answer: a motion asks for one mark at one height on every frame. */
export function lastSpread<S>(make: (n: number, height: number) => S): (n: number, height: number) => S {
  let last: { n: number; height: number; spread: S } | null = null;
  return (n, height) => {
    if (last === null || last.n !== n || last.height !== height) last = { n, height, spread: make(n, height) };
    return last.spread;
  };
}

/**
 * Runs a map's opening: from `open`, which mark is open and which way it is
 * going, to the planes that joined. A mark turned back part way goes back from
 * where it is, in that share of the time.
 *
 * Nothing runs until the map is `settled`, its bands cut for its host: a mark
 * the map mounts open would otherwise be said open, and scrolled to, where it
 * stood before the fold moved it.
 */
export function useCycleMapMotion(
  rootRef: React.RefObject<HTMLElement | null>,
  open: CycleMapOpen | null,
  settled: boolean,
): CycleMapMotion {
  const state = useRef({ key: null as string | null, grown: 0, height: 0, mounted: false }).current;
  const openRef = useRef(open);
  openRef.current = open;

  const motionRef = useRef<(CycleMapMotion & { writeAll: () => void }) | null>(null);
  if (motionRef.current === null) {
    const writers = new Set<(opening: MarkOpening | null) => void>();
    const now = (): MarkOpening | null =>
      state.key === null ? null : { key: state.key, height: state.height, grown: state.grown };
    const writeAll = (): void => {
      const opening = now();
      for (const write of writers) write(opening);
    };
    motionRef.current = {
      now,
      writeAll,
      join: (write) => {
        writers.add(write);
        return () => writers.delete(write);
      },
      measured: (height) => {
        if (height === state.height) return;
        state.height = height;
        writeAll();
      },
    };
  }
  const motion = motionRef.current;

  const key = open?.key ?? null;
  const closing = open?.closing ?? false;
  useLayoutEffect(() => {
    if (!settled) return;
    const mounting = !state.mounted;
    state.mounted = true;
    if (state.key !== key) {
      state.key = key;
      state.grown = 0;
    }
    const root = rootRef.current;
    if (key === null || root === null) {
      motion.writeAll();
      return;
    }
    const from = state.grown;
    const to = closing ? 0 : 1;
    const land = (): void => {
      state.grown = to;
      motion.writeAll();
      if (to === 0) {
        openRef.current?.onClosed();
        return;
      }
      const said = !mounting || openRef.current?.announced === true;
      const frame = said ? root.querySelector<HTMLElement>('[data-slot="cycle-map-opened"]') : null;
      if (frame !== null) openRef.current?.onOpened(frame);
    };
    if (mounting || from === to || !isTugMotionEnabled() || getTugTiming() === 0) {
      land();
      return;
    }
    const clock = timelineMark(root, CYCLE_MAP_OPEN_MS * Math.abs(to - from));
    // The planes wrote before this knew of the mark: it stands where it starts from.
    motion.writeAll();
    let live = true;
    let frame = 0;
    const step = (): void => {
      const t = clock.effect?.getComputedTiming().progress;
      // Past its end the clock has no progress, and its landing is due.
      if (typeof t === "number") {
        state.grown = from + (to - from) * cycleMapOpenEase(t);
        motion.writeAll();
      }
      frame = requestAnimationFrame(step);
    };
    const stop = (): void => {
      live = false;
      cancelAnimationFrame(frame);
    };
    frame = requestAnimationFrame(step);
    clock.finished.then(
      () => {
        if (!live) return;
        stop();
        land();
      },
      // Called off: whoever cancelled it has the mark now.
      () => {},
    );
    return () => {
      stop();
      clock.cancel();
    };
  }, [key, closing, settled, motion, rootRef, state]);

  return motion;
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

/**
 * Keeps one plane drawn with the map's opened mark. `numberOf` gives the mark's
 * number on this plane, or undefined when it stands on another; `placesOf`
 * works the plane out for an opening, or closed for null.
 *
 * After every commit the plane is written again, since the commit may have
 * drawn it closed. A plane no mark has opened on is never written.
 */
export function usePlaneOpening(
  planeRef: React.RefObject<HTMLElement | null>,
  motion: CycleMapMotion,
  numberOf: (key: string) => number | undefined,
  placesOf: (opening: PlaneOpening | null) => PlanePlaces,
): void {
  const moved = useRef(false);
  useLayoutEffect(() => {
    let write: PlaneWriter | null = null;
    const place = (opening: MarkOpening | null): void => {
      const n = opening === null ? undefined : numberOf(opening.key);
      const plane = planeRef.current;
      if (plane === null || (n === undefined && !moved.current)) return;
      moved.current = n !== undefined;
      write ??= planeWriter(plane);
      write(placesOf(opening === null || n === undefined ? null : { ...opening, n }), n, opening?.grown ?? 0);
    };
    place(motion.now());
    return motion.join(place);
  });
}

type PlaneWriter = (places: PlanePlaces, open: number | undefined, grown: number) => void;

/** Finds a plane's elements once, for writing places on them. */
function planeWriter(plane: HTMLElement): PlaneWriter {
  const all = <T extends Element>(selector: string): T[] => [...plane.querySelectorAll<T>(selector)];
  const marks = new Map(all<HTMLElement>("[data-mark]").map((el) => [Number(el.dataset.mark), el]));
  const frames = all<HTMLElement>(".cycle-map-block");
  const opened = plane.querySelector<HTMLElement>('[data-slot="cycle-map-opened"]');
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
  return (places, open, grown) => {
    plane.style[width] = `${places.width}px`;
    plane.style.height = `${places.height}px`;
    svg?.setAttribute("width", String(places.width));
    svg?.setAttribute("height", String(places.height));
    places.boxes.forEach((box, i) => {
      if (box.n === open && opened !== null) {
        setBox(opened, box);
        opened.style.setProperty("--tugx-cycle-map-grown", String(grown));
      }
      const el = marks.get(box.n);
      if (el === undefined) return;
      // An open mark's button is its disc alone, which rides at the frame's
      // top-left corner and keeps its size.
      if (el.dataset.open !== undefined) {
        el.style.left = `${box.left}px`;
        el.style.top = `${box.top}px`;
        return;
      }
      setBox(el, box);
      setNarrowed(el, places.narrowed?.[i]);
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
 * The opened mark's frame. It mounts at the closed mark's box, under the mark's
 * own button, which goes on drawing the disc at the frame's top-left corner,
 * wherever that goes, and is what closes it. What the
 * closed mark said (`words`) fades as the head and the body come in, so the
 * first frame and the last look as the closed mark does.
 *
 * What stands in it is a read-only document: its text is selected by a drag
 * and copied, and the atoms in it answer a press and a right-click.
 */
export function CycleMapOpened({
  open,
  box,
  disc,
  widthAt,
  words,
  exit,
  motion,
}: {
  open: CycleMapOpen;
  /** The closed mark's box. */
  box: CycleMapBox;
  /** Where the mark's disc stands in that box. */
  disc: { left: number; top: number };
  /** How wide the mark opens when what it holds stands this tall. A new one is read again. */
  widthAt: (height: number) => number;
  /** The closed mark's words, on a map whose marks say them, else null. */
  words: React.ReactNode;
  /** The mark's exit mark, which hangs from the frame's corner while it is open. */
  exit: React.ReactNode;
  motion: CycleMapMotion;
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
  // Laid out at its open width from the start, so this first reading is the
  // height the mark grows to; anything that settles later is read as it does.
  // The width is written here alone: a render has no say in it.
  useLayoutEffect(() => {
    const detail = detailRef.current;
    if (detail === null) return;
    let height = 0;
    const read = (): void => {
      const settled = settleOpenSize(
        widthAt,
        (width) => {
          detail.style.width = `${width - EDGE * 2}px`;
          return detail.offsetHeight + EDGE * 2;
        },
        height,
      );
      height = settled.height;
      motion.measured(height);
    };
    read();
    const watch = new ResizeObserver(read);
    watch.observe(detail);
    return () => watch.disconnect();
  }, [motion, widthAt]);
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
