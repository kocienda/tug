/**
 * A card's page reads a gesture as the flow strip's once, on its first moving
 * event, and holds the verdict until the next touch: a claimed swipe is taken
 * whole, drift included, and a declined one is never taken partway through.
 *
 * @covers tugdeck/src/body/body-swipe-claim.ts
 */
import { describe, expect, test } from "bun:test";

import {
  NO_SWIPE_GESTURE,
  decideSwipe,
  stepSwipe,
  stripDelta,
  type SwipeFacts,
  type SwipeGesture,
} from "../body-swipe-claim";

/** A sideways trackpad delta over a flow card, nothing held, nothing under it scrolling. */
function facts(over: Partial<SwipeFacts> = {}): SwipeFacts {
  return {
    deltaX: 20,
    deltaY: 0,
    shiftKey: false,
    metaKey: false,
    ctrlKey: false,
    sidewaysScroller: false,
    taken: false,
    inFlow: true,
    rail: false,
    ...over,
  };
}

describe("stripDelta", () => {
  test("is deltaX when it dominates", () => {
    expect(stripDelta(facts({ deltaX: 12, deltaY: 3 }))).toBe(12);
    expect(stripDelta(facts({ deltaX: -12, deltaY: 3 }))).toBe(-12);
  });

  test("is zero for a mostly vertical swipe that carries a little sideways", () => {
    expect(stripDelta(facts({ deltaX: 3, deltaY: 12 }))).toBe(0);
  });

  test("is deltaY when Shift turns a vertical-only wheel sideways", () => {
    expect(stripDelta(facts({ deltaX: 0, deltaY: 40, shiftKey: true }))).toBe(40);
  });

  test("is zero for a vertical wheel with no Shift", () => {
    expect(stripDelta(facts({ deltaX: 0, deltaY: 40 }))).toBe(0);
  });
});

describe("decideSwipe", () => {
  test("claims a sideways swipe over a flow card", () => {
    expect(decideSwipe(facts())).toBe("claimed");
  });

  test("claims a Shift-wheel over a flow card", () => {
    expect(decideSwipe(facts({ deltaX: 0, deltaY: 40, shiftKey: true }))).toBe("claimed");
  });

  test("reaches no verdict on an event that moves nothing", () => {
    expect(decideSwipe(facts({ deltaX: 0, deltaY: 0 }))).toBe("open");
  });

  test("declines a vertical scroll", () => {
    expect(decideSwipe(facts({ deltaX: 2, deltaY: 30 }))).toBe("declined");
  });

  test("declines when something under the pointer scrolls sideways", () => {
    expect(decideSwipe(facts({ sidewaysScroller: true }))).toBe("declined");
  });

  test("declines what a handler inside the card already took", () => {
    expect(decideSwipe(facts({ taken: true }))).toBe("declined");
  });

  test("declines with ⌘ or ⌃ held", () => {
    expect(decideSwipe(facts({ metaKey: true }))).toBe("declined");
    expect(decideSwipe(facts({ ctrlKey: true }))).toBe("declined");
  });

  test("declines over a card not in the flow strip", () => {
    expect(decideSwipe(facts({ inFlow: false }))).toBe("declined");
  });

  test("a rail never claims", () => {
    expect(decideSwipe(facts({ rail: true }))).toBe("declined");
    expect(decideSwipe(facts({ rail: true, inFlow: true }))).toBe("declined");
  });
});

/** Run `events` through one gesture from `start`, collecting what each did. */
function run(events: SwipeFacts[], start: SwipeGesture = NO_SWIPE_GESTURE) {
  let gesture = start;
  const steps = events.map((f) => {
    const step = stepSwipe(gesture, f);
    gesture = step.gesture;
    return { take: step.take, post: step.post };
  });
  return { gesture, steps };
}

describe("stepSwipe", () => {
  test("a claimed gesture takes every event and posts each sideways delta", () => {
    const { gesture, steps } = run([facts({ deltaX: 20 }), facts({ deltaX: 18 }), facts({ deltaX: 5 })]);
    expect(gesture.verdict).toBe("claimed");
    expect(steps).toEqual([
      { take: true, post: 20 },
      { take: true, post: 18 },
      { take: true, post: 5 },
    ]);
  });

  test("a claimed gesture that drifts vertical is still taken, and posts nothing for the drift", () => {
    const { steps } = run([facts({ deltaX: 20 }), facts({ deltaX: 1, deltaY: 25 })]);
    expect(steps[1]).toEqual({ take: true, post: null });
  });

  test("a claimed gesture stays claimed over a sideways scroller the pointer reaches later", () => {
    const { gesture, steps } = run([facts({ deltaX: 20 }), facts({ deltaX: 20, sidewaysScroller: true })]);
    expect(gesture.verdict).toBe("claimed");
    expect(steps[1]).toEqual({ take: true, post: 20 });
  });

  test("a declined gesture never turns into a strip swipe partway through", () => {
    const { gesture, steps } = run([facts({ deltaX: 2, deltaY: 30 }), facts({ deltaX: 30, deltaY: 2 }), facts({ deltaX: 30 })]);
    expect(gesture.verdict).toBe("declined");
    expect(steps.every((s) => !s.take && s.post === null)).toBe(true);
  });

  test("an event that moves nothing leaves the gesture open for the next", () => {
    const { gesture, steps } = run([facts({ deltaX: 0, deltaY: 0 }), facts({ deltaX: 20 })]);
    expect(steps[0]).toEqual({ take: false, post: null });
    expect(gesture.verdict).toBe("claimed");
  });

  test("a gesture keeps whether the touch opened it", () => {
    const { gesture } = run([facts()], { verdict: "open", touched: true });
    expect(gesture).toEqual({ verdict: "claimed", touched: true });
  });
});
