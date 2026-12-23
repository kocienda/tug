/**
 * What an arc open under its tile's row does to its plane: what stands below
 * goes down by the opening's depth, nothing moves across, and a wire to a
 * lower row runs on behind it.
 */

import { describe, expect, test } from "bun:test";

import {
  CYCLE_MAP_UNDER_ABOVE,
  CYCLE_MAP_UNDER_CUT,
  cycleMapGeometry,
  cycleMapShelfGeometry,
  cycleMapUnder,
  cycleMapUnderDepth,
  cycleMapWithUnder,
  layoutCycleMap,
  rectUnder,
  type CycleMapEntry,
  type CycleMapGeometry,
  type CycleMapUnder,
} from "@/components/tugways/cycle-surface/cycle-map-layout";

/** A plane with a width to stand in, so what could stand abreast has to stand in rows. */
const planeOf = (waits: readonly (readonly number[])[], width: number): CycleMapGeometry => {
  const entries: CycleMapEntry[] = waits.map((on, i) => ({ n: i + 1, waits: on }));
  return cycleMapGeometry(layoutCycleMap(entries, { size: "compact", room: { width, opens: false } }), "compact");
};
const open = (plane: CycleMapGeometry, openings: readonly CycleMapUnder[]) => {
  const plan = cycleMapUnder(plane.boxes, openings);
  return { plan, now: cycleMapWithUnder(plane, plan) };
};
const boxOf = (plane: CycleMapGeometry, n: number) => plane.boxes.find((box) => box.n === n)!;

/** 1 leads to 2, 3 and 4, which stand one under another. */
const FAN = planeOf([[], [1], [1], [1]], 100);
/** Six arcs with nothing between them, and one that waits on all: a block of rows. */
const BLOCK = planeOf([[], [], [], [], [], [], [1, 2, 3, 4, 5, 6]], 160);

describe("an arc open under its tile's row", () => {
  test("rows below go down by its depth; its own row, and everything across, stay", () => {
    const { plan, now } = open(FAN, [{ n: 2, depth: 100 }]);
    const row = boxOf(FAN, 2).top;
    expect(FAN.boxes.some((box) => box.top > row)).toBe(true);
    FAN.boxes.forEach((box, i) => {
      expect(now.boxes[i]).toEqual({ ...box, top: box.top > row ? box.top + 100 : box.top });
    });
    expect([now.width, now.height]).toEqual([FAN.width, FAN.height + 100]);
    expect(plan.gained).toBe(100);
  });

  test("it stands directly under its tile, joined to it", () => {
    const { plan } = open(FAN, [{ n: 3, depth: 100 }]);
    const tile = boxOf(FAN, 3);
    const foot = tile.top + tile.height;
    expect(plan.places).toEqual([
      {
        n: 3,
        top: foot + CYCLE_MAP_UNDER_CUT,
        depth: 100,
        join: { left: tile.left + tile.width / 2, top: foot, height: CYCLE_MAP_UNDER_CUT + CYCLE_MAP_UNDER_ABOVE },
      },
    ]);
  });

  test("a wire past it keeps its place across, and no run of it across the map is hidden behind", () => {
    const { plan, now } = open(FAN, [{ n: 2, depth: 100 }]);
    const [{ top, depth }] = plan.places as [(typeof plan.places)[number]];
    let passes = 0;
    now.strokes.forEach((stroke, i) => {
      expect(stroke.points.map(([x]) => x)).toEqual(FAN.strokes[i]!.points.map(([x]) => x));
      stroke.points.slice(1).forEach(([x, y], k) => {
        const [x0, y0] = stroke.points[k]!;
        if (y === y0) expect(y <= top || y >= top + depth).toBe(true);
        else if (x === x0 && Math.min(y, y0) < top && Math.max(y, y0) > top + depth) passes += 1;
      });
    });
    expect(passes).toBeGreaterThan(0);
  });

  test("a wire still ends on its tile", () => {
    const { now } = open(FAN, [{ n: 2, depth: 100 }, { n: 3, depth: 60 }]);
    for (const stroke of now.strokes) {
      const box = boxOf(now, stroke.to);
      expect(stroke.points[stroke.points.length - 1]![1]).toBe(box.top + box.height / 2);
    }
  });

  test("part way open it has moved what is below by as much as shows", () => {
    const { now } = open(FAN, [{ n: 2, depth: 37 }]);
    expect(boxOf(now, 4).top).toBe(boxOf(FAN, 4).top + 37);
  });
});

describe("two arcs open on one row", () => {
  const PAIR = planeOf([[], [1], [2]], 200);

  test("stand one under the other in tile order, whichever was opened first, and the second's join passes the first", () => {
    const first = open(PAIR, [{ n: 2, depth: 80 }, { n: 3, depth: 50 }]).plan;
    expect(open(PAIR, [{ n: 3, depth: 50 }, { n: 2, depth: 80 }]).plan.places).toEqual(first.places);
    const [a, b] = first.places as [(typeof first.places)[number], (typeof first.places)[number]];
    expect([a.n, b.n]).toEqual([2, 3]);
    expect(b.top).toBe(a.top + a.depth);
    expect(b.join.top).toBe(a.join.top);
    expect(b.join.top + b.join.height).toBe(b.top + CYCLE_MAP_UNDER_ABOVE);
    expect(first.gained).toBe(130);
  });
});

describe("a block", () => {
  const frame = BLOCK.blocks[0]!;
  const inside = BLOCK.boxes.filter((box) => box.n !== 7);
  const rows = [...new Set(inside.map((box) => box.top))].sort((a, b) => a - b);

  test("grows round an arc open under one of its rows", () => {
    expect(rows.length).toBeGreaterThan(1);
    const { now } = open(BLOCK, [{ n: inside.find((box) => box.top === rows[0])!.n, depth: 100 }]);
    expect(now.blocks[0]).toEqual({ ...frame, height: frame.height + 100 });
  });

  test("closes above an arc open under its last row", () => {
    const { plan, now } = open(BLOCK, [{ n: inside.find((box) => box.top === rows[rows.length - 1])!.n, depth: 100 }]);
    expect(now.blocks[0]).toEqual(frame);
    expect(plan.places[0]!.top).toBeGreaterThan(frame.top + frame.height);
  });
});

test("a shelf's frame and rows go down the same way", () => {
  const shelf = cycleMapShelfGeometry([1, 2, 3, 4, 5, 6, 7, 8, 9], { width: 160, opens: false }, "compact");
  const plan = cycleMapUnder(shelf.boxes, [{ n: 1, depth: 100 }]);
  const below = shelf.boxes.find((box) => box.top > shelf.boxes[0]!.top)!;
  expect(plan.down(below.top)).toBe(below.top + 100);
  expect(rectUnder(plan, shelf.frame).height).toBe(shelf.frame.height + 100);
});

test("a mark that is not on the plane opens nothing there", () => {
  expect(open(FAN, [{ n: 99, depth: cycleMapUnderDepth(200) }]).now).toEqual(FAN);
});
