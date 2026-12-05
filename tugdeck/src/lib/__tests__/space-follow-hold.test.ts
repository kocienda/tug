/**
 * space-follow-hold — a held follow waits, and runs in order when let go.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { followOrHold, holdSpaceFollow } from "../space-follow-hold";

afterEach(() => holdSpaceFollow(false));

describe("space-follow-hold", () => {
  test("with no hold, a follow runs at once", () => {
    const ran: string[] = [];
    followOrHold(() => ran.push("a"));
    expect(ran).toEqual(["a"]);
  });

  test("a held follow waits, and runs in order when the hold is let go", () => {
    const ran: string[] = [];
    holdSpaceFollow(true);
    followOrHold(() => ran.push("a"));
    followOrHold(() => ran.push("b"));
    expect(ran).toEqual([]);
    holdSpaceFollow(false);
    expect(ran).toEqual(["a", "b"]);
    holdSpaceFollow(false);
    expect(ran).toEqual(["a", "b"]);
  });
});
