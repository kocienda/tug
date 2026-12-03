/**
 * rail-fit.test.ts — the arithmetic of *Resize Sidebars to Fit* ([B08]).
 *
 * The verb's DOM read has no unit-testable half — it is a `getBoundingClientRect`
 * on a card that is standing — but the division is pure, and the one thing it
 * has to get right is that it fills the run exactly in both of its regimes,
 * so its answer converts to shares and allocates straight back ([P10]).
 */

import { describe, expect, test } from "bun:test";

import { fitHeights, fitOneMemberShares, OVERVIEW_RUN_FRACTION } from "@/lib/rail-fit";
import {
  allocatePlaceHeights,
  placeSharesFromHeights,
  type PlaceMember,
} from "@/lib/layout-imposer";

/** A rail's seam, as the deck draws it — the gap the heights do not fill. */
const SEAM = 4;

const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0);

describe("fitHeights", () => {
  test("the naturals fit: everyone at its natural plus its share of the slack", () => {
    const heights = fitHeights(
      [
        { floor: 100, natural: 300 },
        { floor: 100, natural: 100 },
      ],
      1000,
      SEAM,
    );
    // 596 to divide, 400 asked for, 196 slack shared 3:1.
    expect(sum(heights)).toBeCloseTo(996, 9);
    expect(heights[0] / heights[1]).toBeCloseTo(3, 9);
  });

  test("the naturals do not fit: floors first, then the room asked for above them", () => {
    const heights = fitHeights(
      [
        { floor: 200, natural: 800 },
        { floor: 200, natural: 400 },
      ],
      1000,
      SEAM,
    );
    // 996 to divide, 400 in floors, 596 left over shared 600:200.
    expect(sum(heights)).toBeCloseTo(996, 9);
    expect(heights[0]).toBeCloseTo(200 + (596 * 3) / 4, 9);
    expect(heights[1]).toBeCloseTo(200 + 596 / 4, 9);
    expect(heights[1]).toBeGreaterThan(200);
  });

  test("a natural under the member's own floor reads as the floor", () => {
    const heights = fitHeights(
      [
        { floor: 400, natural: 10 },
        { floor: 100, natural: 400 },
      ],
      1000,
      SEAM,
    );
    expect(heights[0]).toBeGreaterThanOrEqual(400);
    expect(sum(heights)).toBeCloseTo(996, 9);
  });

  test("floors that do not fit the run stand as they are — the strip ([B06])", () => {
    const heights = fitHeights(
      [
        { floor: 400, natural: 900 },
        { floor: 400, natural: 900 },
      ],
      600,
      SEAM,
    );
    expect(heights).toEqual([400, 400]);
  });

  test("a yielding member gives up the overage before any list is shrunk", () => {
    // The live rail that left Arcs 12 px short: Arcs, Jots, and Overview at
    // three quarters of a 2050 px run.
    const run = 2050;
    const heights = fitHeights(
      [
        { floor: 120, natural: 332 },
        { floor: 120, natural: 382 },
        { floor: 240, natural: run * OVERVIEW_RUN_FRACTION, yields: true },
      ],
      run,
      SEAM,
    );
    expect(sum(heights)).toBeCloseTo(run - 2 * SEAM, 9);
    expect(heights[0]).toBeCloseTo(332, 9);
    expect(heights[1]).toBeCloseTo(382, 9);
    expect(heights[2]).toBeCloseTo(run - 2 * SEAM - 332 - 382, 9);
  });

  test("a yielding member at its floor leaves the rest to shrink together", () => {
    const heights = fitHeights(
      [
        { floor: 100, natural: 500 },
        { floor: 100, natural: 300 },
        { floor: 200, natural: 900, yields: true },
      ],
      800,
      SEAM,
    );
    // 792 to divide; Overview down to 200 leaves 592 for 800 asked, so the
    // lists share 392 above their floors 400:200.
    expect(sum(heights)).toBeCloseTo(792, 9);
    expect(heights[2]).toBeCloseTo(200, 9);
    expect(heights[0]).toBeCloseTo(100 + (392 * 2) / 3, 9);
    expect(heights[1]).toBeCloseTo(100 + 392 / 3, 9);
  });

  test("a yielding member keeps its share of the slack when everything fits", () => {
    const heights = fitHeights(
      [
        { floor: 100, natural: 200 },
        { floor: 200, natural: 600, yields: true },
      ],
      1000,
      SEAM,
    );
    expect(heights[1] / heights[0]).toBeCloseTo(3, 9);
  });

  test("the answer converts to shares and allocates straight back ([P10])", () => {
    const members: PlaceMember[] = [
      { id: "cards", floor: 240 },
      { id: "jots", floor: 240 },
      { id: "layout", floor: 240 },
    ];
    const run = 1200;
    const heights = fitHeights(
      [
        { floor: 240, natural: 600 },
        { floor: 240, natural: 240 },
        { floor: 240, natural: 300 },
      ],
      run,
      SEAM,
    );
    const shares = placeSharesFromHeights(members, heights, run, SEAM);
    const stood = allocatePlaceHeights(
      members.map((member) => ({ ...member, weight: shares[member.id] })),
      run,
      SEAM,
    );
    for (let i = 0; i < heights.length; i += 1) {
      expect(stood.heights[i]).toBeCloseTo(heights[i], 6);
    }
  });
});

describe("Overview's natural", () => {
  test("is three quarters of the run ([B10])", () => {
    expect(OVERVIEW_RUN_FRACTION).toBe(0.75);
  });
});

describe("fitOneMemberShares", () => {
  // Three cards on a 1000 px rail with two 4 px seams, equally divided:
  // 330.67 each.
  const RUN = 1000;
  const members: PlaceMember[] = [
    { id: "dashes", floor: 80 },
    { id: "jots", floor: 80 },
    { id: "cards", floor: 80 },
  ];
  const standAt = (shares: Record<string, number>): readonly number[] =>
    allocatePlaceHeights(
      members.map((m) => ({ ...m, weight: shares[m.id] })),
      RUN,
      SEAM,
    ).heights;
  const rest = allocatePlaceHeights(members, RUN, SEAM).heights;

  test("a card growing to its natural takes the room from the card below, and the card above stays", () => {
    const heights = standAt(fitOneMemberShares(members, 0, 500, RUN, SEAM));
    expect(heights[0]).toBeCloseTo(500, 6);
    expect(heights[1]).toBeCloseTo(rest[1] - (500 - rest[0]), 6);
    expect(heights[2]).toBeCloseTo(rest[2], 6);
    expect(sum(heights)).toBeCloseTo(RUN - 2 * SEAM, 6);
  });

  test("a card shrinking to its natural gives the room to the card below, the one above untouched", () => {
    const heights = standAt(fitOneMemberShares(members, 1, 200, RUN, SEAM));
    expect(heights[0]).toBeCloseTo(rest[0], 6);
    expect(heights[1]).toBeCloseTo(200, 6);
    expect(heights[2]).toBeCloseTo(rest[2] + (rest[1] - 200), 6);
  });

  test("the last card takes from and gives to the card above it", () => {
    const heights = standAt(fitOneMemberShares(members, 2, 250, RUN, SEAM));
    expect(heights[0]).toBeCloseTo(rest[0], 6);
    expect(heights[1]).toBeCloseTo(rest[1] + (rest[2] - 250), 6);
    expect(heights[2]).toBeCloseTo(250, 6);
  });

  test("a card is never stood under its floor, nor are its neighbours", () => {
    const short = standAt(fitOneMemberShares(members, 0, 10, RUN, SEAM));
    expect(short[0]).toBeCloseTo(80, 6);
    const tall = standAt(fitOneMemberShares(members, 0, 5000, RUN, SEAM));
    expect(tall[1]).toBeCloseTo(80, 6);
    expect(tall[2]).toBeCloseTo(80, 6);
    expect(tall[0]).toBeCloseTo(RUN - 2 * SEAM - 160, 6);
  });

  test("a rail of one has no division to write", () => {
    expect(fitOneMemberShares(members.slice(0, 1), 0, 300, RUN, SEAM)).toEqual({});
  });
});
