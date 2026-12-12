/**
 * arcs-open — what is open on the Cycles & Arcs card: where each section
 * starts, what a press changes, and what a relaunch reads back.
 */

import { describe, expect, test } from "bun:test";

import {
  ARCS_OPEN_REST,
  ARCS_SECTION,
  cycleSection,
  outerOpen,
  parseArcsOpen,
  sectionStartsOpen,
  setOf,
  toggledOf,
  withMapsHidden,
  withOuterOpen,
  withSet,
} from "../arcs-open";

const a = cycleSection("a");
const b = cycleSection("b");
const { arcs, shelved, completed } = ARCS_SECTION;

describe("the outer accordion", () => {
  test("a cycle and Arcs start open; the foot sections start closed", () => {
    expect(sectionStartsOpen(a)).toBe(true);
    expect(sectionStartsOpen(arcs)).toBe(true);
    expect(sectionStartsOpen(shelved)).toBe(false);
    expect(outerOpen(ARCS_OPEN_REST, [a, b, arcs, shelved, completed])).toEqual([a, b, arcs]);
  });

  test("a press changes that section alone, and a cycle that arrives later is open", () => {
    const sections = [a, arcs, shelved];
    const closedA = withOuterOpen(ARCS_OPEN_REST, sections, [arcs]);
    expect(outerOpen(closedA, sections)).toEqual([arcs]);
    const shelvedOpen = withOuterOpen(closedA, sections, [arcs, shelved]);
    expect(outerOpen(shelvedOpen, sections)).toEqual([arcs, shelved]);
    expect(outerOpen(shelvedOpen, [a, b, arcs, shelved])).toEqual([b, arcs, shelved]);
  });

  test("a section not drawn keeps what it was pressed to, and comes back so", () => {
    const closedA = withOuterOpen(ARCS_OPEN_REST, [a, arcs], [arcs]);
    const whileAway = withOuterOpen(closedA, [arcs], []);
    expect(outerOpen(whileAway, [a, arcs])).toEqual([]);
  });
});

describe("the nested accordions", () => {
  test("each holds its own set; an empty one is dropped", () => {
    const one = withSet(ARCS_OPEN_REST, "x", ["e1", "e2"]);
    expect(setOf(one, "x")).toEqual(["e1", "e2"]);
    expect(setOf(one, "y")).toEqual([]);
    expect(withSet(one, "x", []).sets).toEqual({});
  });

  test("what a press opened or closed", () => {
    expect(toggledOf(["a"], ["a", "b"])).toEqual(["b"]);
    expect(toggledOf(["a", "b"], ["b"])).toEqual(["a"]);
    expect(toggledOf(["a"], ["b", "c"])).toEqual(["b", "c", "a"]);
  });

  test("maps put away and shown, by cycle", () => {
    const hidden = withMapsHidden(ARCS_OPEN_REST, ["a", "b"], true);
    expect(hidden.mapsHidden).toEqual(["a", "b"]);
    expect(withMapsHidden(hidden, ["a"], false).mapsHidden).toEqual(["b"]);
    expect(withMapsHidden(hidden, ["a"], true).mapsHidden).toEqual(["b", "a"]);
  });
});

describe("a relaunch", () => {
  test("what was saved reads back whole", () => {
    const saved = withMapsHidden(withSet(withOuterOpen(ARCS_OPEN_REST, [a, shelved], [shelved]), "x", ["e1"]), ["a"], true);
    expect(parseArcsOpen(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
  });

  test("anything not of the saved shape is dropped, part by part", () => {
    expect(parseArcsOpen(undefined)).toBe(ARCS_OPEN_REST);
    expect(parseArcsOpen({ flipped: [1], sets: { x: "e1", y: ["e2"] }, mapsHidden: "a" })).toEqual({
      flipped: [],
      sets: { y: ["e2"] },
      mapsHidden: [],
    });
  });
});
