/**
 * The cycle atom's count: landed of all the scoped entries, and the
 * unbriefed beside them, never in them.
 */

import { describe, expect, test } from "bun:test";

import { cycleAtomCount } from "../cycle-name-atom";

describe("cycleAtomCount", () => {
  test("landed of all, with no unbriefed mark when every entry has a brief", () => {
    expect(cycleAtomCount({ landed: 1, total: 6, unbriefed: 0 })).toEqual({ landed: "1/6", unbriefed: null });
  });

  test("unbriefed work rides beside the count as +n", () => {
    expect(cycleAtomCount({ landed: 3, total: 3, unbriefed: 14 })).toEqual({ landed: "3/3", unbriefed: "+14" });
  });

  test("a cycle with nothing scoped yet reads 0/0", () => {
    expect(cycleAtomCount({ landed: 0, total: 0, unbriefed: 2 })).toEqual({ landed: "0/0", unbriefed: "+2" });
  });
});
