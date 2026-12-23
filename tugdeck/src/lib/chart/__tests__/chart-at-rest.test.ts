/**
 * Which charts a bullseye lays out again, and when: the widths `relayWidth`
 * answers for, and the pass a turn owes, run once the card is at rest.
 *
 * @covers tugdeck/src/lib/chart/chart-at-rest.ts
 */

import { describe, expect, test } from "bun:test";

import { AFTER_LAND_MS, AT_REST_MS, createRestTracker, type RestTracker } from "../chart-at-rest";
import { relayWidth } from "../render-chart";

describe("relayWidth", () => {
  test("a chart cut short is laid out at the width its host has now", () => {
    expect(relayWidth(1000, 760, 1024)).toBe(1024);
    // Still short of what it asked, and less short than it was.
    expect(relayWidth(1600, 760, 1200)).toBe(1200);
  });

  test("a chart laid out wide is laid out again for a narrower host", () => {
    expect(relayWidth(1000, 1000, 760)).toBe(760);
  });

  test("a chart with the width it asked for is left alone", () => {
    expect(relayWidth(560, 560, 760)).toBeNull();
    expect(relayWidth(560, 560, 1200)).toBeNull();
    expect(relayWidth(1000, 1000, 1024)).toBeNull();
  });

  test("so is one whose host has not changed, to the rounding of its width", () => {
    expect(relayWidth(1000, 760, 760)).toBeNull();
    expect(relayWidth(1000, 760, 761)).toBeNull();
  });

  test("a host off screen has no width to lay out at", () => {
    expect(relayWidth(1000, 760, 0)).toBeNull();
  });
});

/** A tracker over a hand-run clock; `lays` is what each pass finds to do. */
function rig(lays = 0): { tracker: RestTracker; due: () => number | null; fire: () => void; passes: () => number } {
  let armed: { cb: () => void; ms: number } | null = null;
  let passes = 0;
  const tracker = createRestTracker({
    setTimer: (cb, ms) => {
      armed = { cb, ms };
      return armed;
    },
    clearTimer: () => {
      armed = null;
    },
    pass: () => {
      passes += 1;
      return lays;
    },
  });
  return {
    tracker,
    due: () => armed?.ms ?? null,
    fire: () => {
      const run = armed;
      armed = null;
      run?.cb();
    },
    passes: () => passes,
  };
}

describe("createRestTracker", () => {
  test("a resize or a crossing with no turn owes nothing", () => {
    const { tracker, due } = rig();
    tracker.resized();
    tracker.crossing("begin");
    tracker.crossing("land");
    expect(due()).toBeNull();
  });

  test("a turn carried by a crossing waits for the land, resizes and all", () => {
    const { tracker, due, fire, passes } = rig();
    tracker.turned(true);
    tracker.crossing("begin");
    tracker.resized();
    expect(due()).toBeNull();
    tracker.crossing("land");
    expect(due()).toBe(AFTER_LAND_MS);
    fire();
    expect(passes()).toBe(1);
    // Paid: a later resize lays nothing out.
    tracker.resized();
    expect(due()).toBeNull();
  });

  test("leaving, the turn comes in the middle of the crossing", () => {
    const { tracker, due } = rig();
    tracker.crossing("begin");
    tracker.turned(true);
    expect(due()).toBeNull();
    tracker.crossing("land");
    expect(due()).toBe(AFTER_LAND_MS);
  });

  test("with no crossing, the width standing still is rest", () => {
    const { tracker, due, fire } = rig();
    tracker.turned(true);
    tracker.resized();
    expect(due()).toBe(AT_REST_MS);
    fire();
    tracker.resized();
    expect(due()).toBeNull();
  });

  test("a pass before the card has moved leaves the turn owed", () => {
    const { tracker, due, fire } = rig();
    tracker.turned(true);
    fire();
    tracker.crossing("begin");
    tracker.crossing("land");
    expect(due()).toBe(AFTER_LAND_MS);
  });

  test("a card whose width does not change owes one pass, and a later resize is the user's own", () => {
    const { tracker, due, fire, passes } = rig();
    tracker.turned(false);
    fire();
    expect(passes()).toBe(1);
    tracker.resized();
    expect(due()).toBeNull();
  });

  test("a pass that laid something out pays the turn, moved or not", () => {
    const { tracker, due, fire } = rig(1);
    tracker.turned(true);
    fire();
    tracker.resized();
    expect(due()).toBeNull();
  });

  test("a second crossing takes the first one's pass", () => {
    const { tracker, due } = rig();
    tracker.turned(true);
    tracker.crossing("land");
    tracker.crossing("begin");
    expect(due()).toBeNull();
  });

  test("released, it runs nothing", () => {
    const { tracker, due } = rig();
    tracker.turned(true);
    tracker.release();
    expect(due()).toBeNull();
  });
});
