/**
 * callout-layout.ts — where a live plate's callouts stand, and which of
 * them can be drawn.
 *
 * Pure geometry over boxes the page measured, so it is tested without a
 * page. The rule is the folio's (`tuglaws/folio.md`, rule 9), and the
 * renderer's module (`crates/tuggraphics/src/folio/callout.rs`) is its
 * reference: each margin's callouts are ordered by the heights of their
 * dots, so a margin's words read in the order of its dots; they are
 * stacked toward their dots, `spacing` apart and inside the margin; and a
 * leader that would cross one already laid is not drawn. A page cannot
 * move a callout to the other margin the way a sheet does, since the
 * description chose its side, so a margin that cannot hold its callouts
 * gives up the lowest ones, and says so.
 *
 * Every coordinate is in the window's own space, in pixels, top left at
 * the origin.
 */

import type { CalloutSide } from "./plate";

export type Point = [number, number];

/** A leader, from the words to the dot. */
export type Segment = [Point, Point];

/** What the page measured of one callout. */
export interface CalloutMeasure {
  side: CalloutSide;
  /**
   * Where the part is: its dot, or `"missing"` when no part in the window
   * carries the callout's slot, or `"hidden"` when the part is scrolled
   * out of the window's view.
   */
  part: Point | "missing" | "hidden";
  /** The width and height of the callout's words. */
  w: number;
  h: number;
  /** How far below the words' top the middle of the name's capitals stands. */
  cap: number;
}

/** A margin's extent across the window. */
export interface MarginExtent {
  left: number;
  right: number;
}

export interface CalloutFrame {
  margins: Partial<Record<CalloutSide, MarginExtent>>;
  /** The margins' top and foot. */
  top: number;
  bottom: number;
  /** Between two callouts in one margin. */
  spacing: number;
  /** Between the words and the start of the leader. */
  standoff: number;
}

export interface CalloutPlacement {
  index: number;
  side: CalloutSide;
  /** The words' top left. */
  top: number;
  left: number;
  leader: Segment;
}

export type CalloutRefusalReason = "missing" | "hidden" | "margin-full" | "crossing";

export interface CalloutRefusal {
  index: number;
  reason: CalloutRefusalReason;
}

export interface CalloutLayout {
  placed: CalloutPlacement[];
  refused: CalloutRefusal[];
}

/**
 * Stacks blocks in one margin, each wanting its top at `ideal`, already
 * ordered by their dots' heights: none above `top`, none past `bottom`,
 * and `spacing` between each. The order is kept. Returns each block's top.
 * The renderer's `stack`, line for line.
 */
export function stack(blocks: readonly [ideal: number, height: number][], top: number, bottom: number, spacing: number): number[] {
  const tops: number[] = [];
  blocks.forEach(([ideal], i) => {
    const floor = i === 0 ? top : tops[i - 1] + blocks[i - 1][1] + spacing;
    tops.push(Math.max(ideal, floor));
  });
  // Back up from the foot so the last block stays inside.
  let ceiling = bottom;
  for (let i = blocks.length - 1; i >= 0; i--) {
    const h = blocks[i][1];
    if (tops[i] + h > ceiling) tops[i] = ceiling - h;
    ceiling = tops[i] - spacing;
  }
  return tops;
}

/**
 * Whether two leaders cross: each passes strictly between the other's
 * ends. Leaders that only touch, or run along one line, do not count.
 * The renderer's `crosses`, line for line.
 */
export function crosses(a: Segment, b: Segment): boolean {
  const turn = (p: Point, q: Point, r: Point) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = turn(b[0], b[1], a[0]);
  const d2 = turn(b[0], b[1], a[1]);
  const d3 = turn(a[0], a[1], b[0]);
  const d4 = turn(a[0], a[1], b[1]);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Lays every callout the frame can hold, the left margin before the right. */
export function layoutCallouts(callouts: readonly CalloutMeasure[], frame: CalloutFrame): CalloutLayout {
  const placed: CalloutPlacement[] = [];
  const refused: CalloutRefusal[] = [];
  const laid: Segment[] = [];

  for (const side of ["left", "right"] as const) {
    const margin = frame.margins[side];
    const mine: { index: number; dot: Point; m: CalloutMeasure }[] = [];
    callouts.forEach((m, index) => {
      if (m.side !== side) return;
      if (m.part === "missing" || m.part === "hidden") refused.push({ index, reason: m.part });
      else if (!margin) refused.push({ index, reason: "margin-full" });
      else mine.push({ index, dot: m.part, m });
    });
    if (!margin || mine.length === 0) continue;
    mine.sort((a, b) => a.dot[1] - b.dot[1]);

    // A margin that cannot hold its callouts gives up the lowest dots first.
    const room = frame.bottom - frame.top;
    const height = (list: typeof mine) =>
      list.reduce((sum, c) => sum + c.m.h, 0) + frame.spacing * Math.max(0, list.length - 1);
    while (mine.length > 0 && height(mine) > room) {
      refused.push({ index: mine.pop()!.index, reason: "margin-full" });
    }

    const tops = stack(
      mine.map((c) => [c.dot[1] - c.m.cap, c.m.h] as [number, number]),
      frame.top,
      frame.bottom,
      frame.spacing,
    );
    const centre = (margin.left + margin.right) / 2;
    mine.forEach((c, i) => {
      const left = centre - c.m.w / 2;
      const startX = side === "left" ? left + c.m.w + frame.standoff : left - frame.standoff;
      const leader: Segment = [[startX, tops[i] + c.m.cap], c.dot];
      if (laid.some((other) => crosses(leader, other))) {
        refused.push({ index: c.index, reason: "crossing" });
        return;
      }
      laid.push(leader);
      placed.push({ index: c.index, side, top: tops[i], left, leader });
    });
  }

  refused.sort((a, b) => a.index - b.index);
  return { placed, refused };
}

/**
 * Where a callout's dot sits beside its part's box: mid-way down the edge
 * that faces the callout's margin, moved out by `radius` so the dot touches
 * the part without covering it, and the leader does not run across it. A
 * callout points at what it names and never hides any of it.
 */
export function dotOnBox(box: { left: number; top: number; width: number; height: number }, side: CalloutSide, radius = 0): Point {
  const x = side === "left" ? box.left - radius : box.left + box.width + radius;
  return [x, box.top + box.height / 2];
}

/**
 * Where a still callout's dot sits: `at`, fractions of the picture from its
 * top left, as a folio sheet's are, taken over the picture's drawn box.
 */
export function pointOnPicture(box: { left: number; top: number; width: number; height: number }, at: readonly [number, number]): Point {
  return [box.left + at[0] * box.width, box.top + at[1] * box.height];
}

/** One keyed dot, in the narrow layout. */
export interface KeyedDot {
  index: number;
  /** The number the dot and its line in the list both carry, counting from 1. */
  key: number;
  at: Point;
}

/**
 * The narrow layout: no margins and no leaders, so nothing can cross or
 * overflow. Every callout keeps its number, its place in the description
 * plus one, so the list under the window and the dots on the parts agree
 * whichever dots are drawn; a dot whose part is missing or out of view is
 * not drawn, and only a missing part is reported.
 */
export function layoutKeyed(callouts: readonly CalloutMeasure[]): { dots: KeyedDot[]; refused: CalloutRefusal[] } {
  const dots: KeyedDot[] = [];
  const refused: CalloutRefusal[] = [];
  callouts.forEach((m, index) => {
    if (m.part === "missing" || m.part === "hidden") refused.push({ index, reason: m.part });
    else dots.push({ index, key: index + 1, at: m.part });
  });
  return { dots, refused };
}

/** What a refusal says, naming the callout by its path in the description. */
export function refusalMessage(refusal: CalloutRefusal, slot: string | undefined): string | null {
  const at = `plate.window.callouts[${refusal.index}]`;
  switch (refusal.reason) {
    case "missing":
      return `${at}: not drawn, since no part in the window has data-slot "${slot ?? ""}"`;
    case "margin-full":
      return `${at}: not drawn, since its margin cannot hold it`;
    case "crossing":
      return `${at}: not drawn, since its leader would cross another`;
    case "hidden":
      // A part scrolled out of view comes back with the scroll; nothing to report.
      return null;
  }
}
