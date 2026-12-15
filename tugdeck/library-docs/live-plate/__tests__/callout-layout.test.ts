/**
 * callout-layout.test.ts — a live plate's callouts are laid by the folio's
 * rule: ordered by their dots' heights, stacked inside their margin, and
 * never drawn across one another.
 *
 * Run: `cd tugdeck && bun test ./library-docs`.
 */

import { describe, expect, test } from "bun:test";

import {
  crosses,
  dotOnBox,
  layoutCallouts,
  layoutKeyed,
  pointOnPicture,
  refusalMessage,
  stack,
  type CalloutFrame,
  type CalloutMeasure,
} from "../callout-layout";

/** A 1000 × 600 window: a 200-wide margin each side of a 600-wide drawing. */
const FRAME: CalloutFrame = {
  margins: { left: { left: 0, right: 200 }, right: { left: 800, right: 1000 } },
  top: 0,
  bottom: 600,
  spacing: 10,
  standoff: 5,
};

function callout(side: "left" | "right", part: CalloutMeasure["part"], h = 40): CalloutMeasure {
  return { side, part, w: 100, h, cap: 10 };
}

describe("stack", () => {
  test("keeps each block at its ideal when there is room", () => {
    expect(stack([[100, 40], [300, 40]], 0, 1000, 10)).toEqual([100, 300]);
  });
  test("pushes a block down below the one before it", () => {
    expect(stack([[100, 40], [110, 40]], 0, 1000, 10)).toEqual([100, 150]);
  });
  test("backs up from the foot and stays below the top", () => {
    expect(stack([[950, 40], [960, 40]], 0, 1000, 10)).toEqual([910, 960]);
    expect(stack([[-50, 40], [10, 40]], 0, 1000, 10)).toEqual([0, 50]);
  });
});

describe("crosses", () => {
  test("two leaders that pass through each other cross", () => {
    expect(crosses([[0, 0], [10, 10]], [[0, 10], [10, 0]])).toBe(true);
  });
  test("leaders that only touch, or run apart, do not", () => {
    expect(crosses([[0, 0], [10, 0]], [[10, 0], [20, 5]])).toBe(false);
    expect(crosses([[0, 0], [10, 0]], [[0, 5], [10, 5]])).toBe(false);
  });
});

describe("layoutCallouts", () => {
  test("a margin's words read in the order of its dots, whatever the description's order", () => {
    const { placed, refused } = layoutCallouts(
      [callout("left", [300, 400]), callout("left", [300, 100])],
      FRAME,
    );
    expect(refused).toEqual([]);
    const byIndex = Object.fromEntries(placed.map((p) => [p.index, p]));
    expect(byIndex[1].top).toBe(90);
    expect(byIndex[0].top).toBe(390);
    // The words are centred in their margin; the leader starts a standoff past them and ends on the dot.
    expect(byIndex[1].left).toBe(50);
    expect(byIndex[1].leader).toEqual([[155, 100], [300, 100]]);
  });

  test("a right callout's leader starts a standoff before its words", () => {
    const { placed } = layoutCallouts([callout("right", [700, 200])], FRAME);
    expect(placed[0].left).toBe(850);
    expect(placed[0].leader).toEqual([[845, 200], [700, 200]]);
  });

  test("ordering by height keeps one margin's leaders from crossing", () => {
    const dots: [number, number][] = [[600, 500], [300, 120], [450, 300]];
    const { placed, refused } = layoutCallouts(dots.map((d) => callout("left", d)), FRAME);
    expect(refused).toEqual([]);
    for (const a of placed) for (const b of placed) if (a !== b) expect(crosses(a.leader, b.leader)).toBe(false);
  });

  test("a leader that would cross one already laid is not drawn", () => {
    // Both margins' words are held low; each leader climbs to a dot high on the far side.
    const left = callout("left", [780, 100]);
    const right: CalloutMeasure = { side: "right", part: [220, 100], w: 100, h: 40, cap: 10 };
    const frame = { ...FRAME, top: 400 };
    const { placed, refused } = layoutCallouts([left, right], frame);
    expect(placed.map((p) => p.index)).toEqual([0]);
    expect(refused).toEqual([{ index: 1, reason: "crossing" }]);
  });

  test("a margin that cannot hold its callouts gives up the lowest dots", () => {
    const tall = [callout("left", [300, 100], 250), callout("left", [300, 500], 250), callout("left", [300, 300], 250)];
    const { placed, refused } = layoutCallouts(tall, FRAME);
    expect(placed.map((p) => p.index).sort()).toEqual([0, 2]);
    expect(refused).toEqual([{ index: 1, reason: "margin-full" }]);
  });

  test("a part that is missing or scrolled away is not drawn, and only the missing one is reported", () => {
    const { placed, refused } = layoutCallouts([callout("left", "missing"), callout("right", "hidden")], FRAME);
    expect(placed).toEqual([]);
    expect(refused).toEqual([
      { index: 0, reason: "missing" },
      { index: 1, reason: "hidden" },
    ]);
    expect(refusalMessage(refused[0], "tug-checkbox")).toBe(
      'plate.window.callouts[0]: not drawn, since no part in the window has data-slot "tug-checkbox"',
    );
    expect(refusalMessage(refused[1], "tug-checkbox")).toBeNull();
  });
});

describe("dotOnBox", () => {
  test("the dot sits mid-way down the edge that faces the callout's margin", () => {
    const box = { left: 100, top: 50, width: 20, height: 10 };
    expect(dotOnBox(box, "left")).toEqual([100, 55]);
    expect(dotOnBox(box, "right")).toEqual([120, 55]);
  });

  test("a dot with a radius stands just outside the edge, touching the part without covering it", () => {
    const box = { left: 100, top: 50, width: 20, height: 10 };
    expect(dotOnBox(box, "left", 6)).toEqual([94, 55]);
    expect(dotOnBox(box, "right", 6)).toEqual([126, 55]);
  });
});

describe("pointOnPicture", () => {
  test("takes the fractions over the picture's drawn box", () => {
    const box = { left: 100, top: 50, width: 400, height: 200 };
    expect(pointOnPicture(box, [0, 0])).toEqual([100, 50]);
    expect(pointOnPicture(box, [0.25, 0.5])).toEqual([200, 150]);
    expect(pointOnPicture(box, [1, 1])).toEqual([500, 250]);
  });
});

describe("layoutKeyed", () => {
  test("numbers every callout by its place in the description, whichever are drawn", () => {
    const { dots, refused } = layoutKeyed([
      callout("left", [10, 10]),
      callout("right", "hidden"),
      callout("left", "missing"),
      callout("right", [50, 60]),
    ]);
    expect(dots).toEqual([
      { index: 0, key: 1, at: [10, 10] },
      { index: 3, key: 4, at: [50, 60] },
    ]);
    expect(refused).toEqual([
      { index: 1, reason: "hidden" },
      { index: 2, reason: "missing" },
    ]);
  });
  test("never refuses for room or crossing, since there are no margins or leaders", () => {
    const many = Array.from({ length: 30 }, (_, i) => callout(i % 2 ? "left" : "right", [i * 10, 600 - i * 10], 400));
    const { dots, refused } = layoutKeyed(many);
    expect(dots).toHaveLength(30);
    expect(refused).toEqual([]);
  });
});
