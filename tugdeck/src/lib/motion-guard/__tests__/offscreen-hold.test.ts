/**
 * offscreen-hold.test.ts — a figure the off-screen rule has stilled holds no
 * motion, and holds again when it returns.
 *
 * The watch is a plain closure standing in for `observeOffscreen`'s crossing
 * reports; the hold is the real registry's, read back through its count.
 *
 * @covers tugdeck/src/lib/motion-guard/offscreen.ts
 * @covers tugdeck/src/lib/motion-guard/registry.ts
 */

import { describe, expect, test } from "bun:test";

import { holdWhileVisible } from "../offscreen";
import { motionHolds } from "../registry";

/** A watch the test drives: `cross(visible)` reports one crossing. */
function watch(): {
  observe: (onChange: (visible: boolean) => void) => () => void;
  cross: (visible: boolean) => void;
  stopped: () => boolean;
  reportOnStop: (visible: boolean) => void;
} {
  let listener: ((visible: boolean) => void) | null = null;
  let stopped = false;
  let onStop: boolean | null = null;
  return {
    observe: (onChange) => {
      listener = onChange;
      return () => {
        stopped = true;
        // `observeOffscreen`'s release clears the mark, which reports the
        // figure visible to its listener on the way out.
        if (onStop !== null) listener?.(onStop);
      };
    },
    cross: (visible) => listener?.(visible),
    stopped: () => stopped,
    reportOnStop: (visible) => {
      onStop = visible;
    },
  };
}

describe("holdWhileVisible", () => {
  test("a running figure holds while on screen", () => {
    const before = motionHolds();
    const w = watch();
    const release = holdWhileVisible(w.observe);
    expect(motionHolds()).toBe(before + 1);
    release();
    expect(motionHolds()).toBe(before);
    expect(w.stopped()).toBe(true);
  });

  test("a figure marked off screen holds nothing, and holds again when it returns", () => {
    const before = motionHolds();
    const w = watch();
    const release = holdWhileVisible(w.observe);
    w.cross(false);
    expect(motionHolds()).toBe(before);
    w.cross(true);
    expect(motionHolds()).toBe(before + 1);
    w.cross(false);
    expect(motionHolds()).toBe(before);
    release();
    expect(motionHolds()).toBe(before);
  });

  test("a figure mounted hidden holds only until the first crossing reports it", () => {
    const before = motionHolds();
    const w = watch();
    const release = holdWhileVisible(w.observe);
    // The observer's first delivery after layout finds a `display:none`
    // figure out of view.
    w.cross(false);
    expect(motionHolds()).toBe(before);
    release();
    expect(motionHolds()).toBe(before);
  });

  test("a repeated crossing in one direction moves the count once", () => {
    const before = motionHolds();
    const w = watch();
    const release = holdWhileVisible(w.observe);
    w.cross(true);
    expect(motionHolds()).toBe(before + 1);
    w.cross(false);
    w.cross(false);
    expect(motionHolds()).toBe(before);
    release();
  });

  test("the crossing the watch reports while it is released takes no hold", () => {
    const before = motionHolds();
    const w = watch();
    const seen: boolean[] = [];
    const release = holdWhileVisible(w.observe, undefined, (v) => seen.push(v));
    w.cross(false);
    w.reportOnStop(true);
    release();
    expect(motionHolds()).toBe(before);
    expect(seen).toEqual([false]);
  });

  test("the release is idempotent", () => {
    const before = motionHolds();
    const w = watch();
    const release = holdWhileVisible(w.observe);
    release();
    release();
    expect(motionHolds()).toBe(before);
  });

  test("onChange hears each crossing after the hold has moved", () => {
    const before = motionHolds();
    const w = watch();
    const counts: Array<[boolean, number]> = [];
    const release = holdWhileVisible(w.observe, undefined, (visible) => {
      counts.push([visible, motionHolds()]);
    });
    w.cross(false);
    w.cross(true);
    expect(counts).toEqual([
      [false, before],
      [true, before + 1],
    ]);
    release();
  });

  test("the hold is the one it was handed", () => {
    let taken = 0;
    let given = 0;
    const acquire = (): (() => void) => {
      taken += 1;
      return () => {
        given += 1;
      };
    };
    const w = watch();
    const release = holdWhileVisible(w.observe, acquire);
    w.cross(false);
    w.cross(true);
    release();
    expect([taken, given]).toEqual([2, 2]);
  });
});
