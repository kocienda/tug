/**
 * Every cycle's look on the Cycles & Arcs card: one cycle's press changes
 * its own entry alone, a press for the whole card changes every cycle named,
 * and a cycle with no entry stands at rest.
 */
import { describe, expect, test } from "bun:test";
import {
  CYCLE_LOOK_REST,
  CYCLE_LOOKS_REST,
  cycleLookOf,
  withCycleLook,
  withEveryCycleLook,
} from "@/components/tugways/cycle-surface/cycle-look";

const fold = (look: { folded: boolean; mapHidden: boolean }) => ({ ...look, folded: true });

describe("cycle looks", () => {
  test("a cycle with no entry stands at rest", () => {
    expect(cycleLookOf(CYCLE_LOOKS_REST, "c1")).toEqual(CYCLE_LOOK_REST);
  });

  test("one cycle's press changes that cycle alone", () => {
    const looks = withCycleLook(CYCLE_LOOKS_REST, "c1", fold);
    expect(cycleLookOf(looks, "c1")).toEqual({ folded: true, mapHidden: false });
    expect(cycleLookOf(looks, "c2")).toEqual(CYCLE_LOOK_REST);
    expect(CYCLE_LOOKS_REST.size).toBe(0);
  });

  test("a press for the whole card changes every cycle named, keeping each one's other choice", () => {
    const hidden = withCycleLook(CYCLE_LOOKS_REST, "c2", (look) => ({ ...look, mapHidden: true }));
    const looks = withEveryCycleLook(hidden, ["c1", "c2"], fold);
    expect(cycleLookOf(looks, "c1")).toEqual({ folded: true, mapHidden: false });
    expect(cycleLookOf(looks, "c2")).toEqual({ folded: true, mapHidden: true });
    expect(cycleLookOf(looks, "c3")).toEqual(CYCLE_LOOK_REST);
  });
});
