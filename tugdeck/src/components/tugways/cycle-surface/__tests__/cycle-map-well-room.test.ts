/**
 * cycleMapWellRoom — when the map's height controls would change what the map
 * shows, and when they are disabled because the whole map already shows.
 */

import { describe, expect, test } from "bun:test";

import { CYCLE_MAP_CAP_PX, CYCLE_MAP_COMPACT_FLOOR_PX } from "@/components/tugways/cycle-surface/cycle-adjust-model";
import { CYCLE_MAP_MEASURES } from "@/components/tugways/cycle-surface/cycle-map-layout";
import { cycleMapWellRoom } from "@/components/tugways/cycle-surface/cycle-map-well";

const FLOOR = CYCLE_MAP_COMPACT_FLOOR_PX;
const ROW = CYCLE_MAP_MEASURES.compact.rowH;
/** A compact map of one line of marks, as the sidebar card draws it. */
const ONE_LINE = 72;
/** The same map with a second line. */
const TWO_LINES = ONE_LINE + ROW;

describe("cycleMapWellRoom", () => {
  test("one line of marks, shown whole: neither the toggle nor a drag has room", () => {
    expect(cycleMapWellRoom(ONE_LINE, "whole", FLOOR, ROW)).toEqual({ toggle: false, drag: false });
    expect(cycleMapWellRoom(ONE_LINE, undefined, FLOOR, ROW)).toEqual({ toggle: false, drag: false });
  });

  test("two lines under the cap: a drag has room, the toggle has none", () => {
    expect(cycleMapWellRoom(TWO_LINES, undefined, FLOOR, ROW)).toEqual({ toggle: false, drag: true });
    expect(cycleMapWellRoom(TWO_LINES, "whole", FLOOR, ROW)).toEqual({ toggle: false, drag: true });
  });

  test("a map past its own cap: the toggle has room", () => {
    expect(cycleMapWellRoom(CYCLE_MAP_CAP_PX + 40, undefined, FLOOR, ROW)).toEqual({ toggle: true, drag: true });
    expect(cycleMapWellRoom(CYCLE_MAP_CAP_PX + 40, "whole", FLOOR, ROW)).toEqual({ toggle: true, drag: true });
  });

  test("a height set by hand that cuts the map: the toggle has room", () => {
    expect(cycleMapWellRoom(TWO_LINES, FLOOR, FLOOR, ROW).toggle).toBe(true);
  });

  test("a height set by hand at or past the map's foot cuts nothing", () => {
    expect(cycleMapWellRoom(TWO_LINES, TWO_LINES, FLOOR, ROW).toggle).toBe(false);
    expect(cycleMapWellRoom(TWO_LINES, TWO_LINES + 60, FLOOR, ROW).toggle).toBe(false);
  });
});
