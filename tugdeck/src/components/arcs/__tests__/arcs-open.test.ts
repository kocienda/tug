/**
 * arcs-open — what is open on the Cycles & Arcs card: where each section
 * starts, what a press changes, and what a relaunch reads back.
 */

import { describe, expect, test } from "bun:test";

import {
  ARCS_OPEN_REST,
  ARCS_SECTION,
  arrangeSections,
  movedSection,
  cycleSection,
  outerOpen,
  parseArcsOpen,
  sectionMoves,
  sectionStartsOpen,
  setOf,
  toggledOf,
  withMapHeight,
  withMapsHidden,
  withOrder,
  withOuterOpen,
  withSet,
  cycleArcsSet,
} from "../arcs-open";

const a = cycleSection("a");
const b = cycleSection("b");
const c = cycleSection("c");
const { arcs, questions, lists, shelved, completed } = ARCS_SECTION;

describe("the outer accordion", () => {
  test("every section starts open but the foot's", () => {
    expect(sectionStartsOpen(a)).toBe(true);
    expect(sectionStartsOpen(arcs)).toBe(true);
    expect(sectionStartsOpen(shelved)).toBe(false);
    expect(outerOpen(ARCS_OPEN_REST, [a, b, arcs, questions, lists, shelved, completed])).toEqual([a, b, arcs, questions, lists]);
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

  test("a shown map holds one open arc, the last opened; one put away holds any number", () => {
    const [x, y] = [cycleArcsSet("a"), cycleArcsSet("b")];
    const away = withSet(withSet(withMapsHidden(ARCS_OPEN_REST, ["a", "b"], true), x, ["e1", "e2"]), y, ["e3", "e4"]);
    const shown = withMapsHidden(away, ["a"], false);
    expect(setOf(shown, x)).toEqual(["e2"]);
    expect(setOf(shown, y), "a map still away keeps every open arc").toEqual(["e3", "e4"]);
    const saved = { ...away, mapsHidden: ["b"] };
    expect(parseArcsOpen(saved).sets, "what was saved before the rule is read back by it").toEqual({ [x]: ["e2"], [y]: ["e3", "e4"] });
  });

  test("a map's height, set by hand per cycle, and put back to the whole map", () => {
    const set = withMapHeight(withMapHeight(ARCS_OPEN_REST, "a", 480), "b", "cap");
    expect(set.mapHeights).toEqual({ a: 480, b: "cap" });
    expect(withMapHeight(set, "a", null).mapHeights).toEqual({ b: "cap" });
    // The whole map is what a cycle with no height has, so it is held as none.
    expect(withMapHeight(set, "b", "whole").mapHeights).toEqual({ a: 480 });
    expect(ARCS_OPEN_REST.mapHeights).toEqual({});
  });
});

describe("a relaunch", () => {
  test("what was saved reads back whole", () => {
    const saved = withMapsHidden(withSet(withOuterOpen(ARCS_OPEN_REST, [a, shelved], [shelved]), "x", ["e1"]), ["a"], true);
    const ordered = withMapHeight(withOrder(saved, [arcs, b, a]), "a", 512);
    expect(parseArcsOpen(JSON.parse(JSON.stringify(ordered)))).toEqual(ordered);
  });

  test("anything not of the saved shape is dropped, part by part", () => {
    expect(parseArcsOpen(undefined)).toBe(ARCS_OPEN_REST);
    expect(
      parseArcsOpen({ flipped: [1], sets: { x: "e1", y: ["e2"] }, mapsHidden: "a", mapHeights: { a: -4, b: "tall", c: 300, d: "whole" } }),
    ).toEqual({
      flipped: [],
      sets: { y: ["e2"] },
      mapsHidden: [],
      mapHeights: { c: 300, d: "whole" },
      order: [],
    });
  });
});

describe("the order", () => {
  const projected = [a, b, c, arcs, shelved, completed];

  test("every section moves but the foot's", () => {
    expect(sectionMoves(a)).toBe(true);
    for (const section of [arcs, questions, lists]) expect(sectionMoves(section)).toBe(true);
    expect(sectionMoves(shelved)).toBe(false);
    expect(sectionMoves(completed)).toBe(false);
  });

  test("with no order saved, the card stands in projection order", () => {
    expect(arrangeSections(ARCS_OPEN_REST, projected)).toEqual(projected);
  });

  test("a drop sets the movable sections down, and the foot stays at the foot in its order", () => {
    const open = withOrder(ARCS_OPEN_REST, [arcs, c, a, b]);
    expect(arrangeSections(open, projected)).toEqual([arcs, c, a, b, shelved, completed]);
  });

  test("a cycle the order does not name stands at the top, in projection order", () => {
    const open = withOrder(ARCS_OPEN_REST, [arcs, b]);
    expect(arrangeSections(open, [a, b, c, arcs])).toEqual([a, c, arcs, b]);
  });

  test("Arcs unnamed stands after the named sections, where it starts", () => {
    const open = withOrder(ARCS_OPEN_REST, [b, a]);
    expect(arrangeSections(open, [a, b, arcs, completed])).toEqual([b, a, arcs, completed]);
  });

  test("the project's own questions and lists, unnamed, stand under the cycles and Arcs", () => {
    const open = withOrder(ARCS_OPEN_REST, [arcs, b]);
    expect(arrangeSections(open, [a, b, arcs, questions, lists, shelved])).toEqual([a, arcs, b, questions, lists, shelved]);
    expect(arrangeSections(withOrder(open, [lists, arcs, b]), [a, b, arcs, questions, lists])).toEqual([a, lists, arcs, b, questions]);
  });

  test("a named cycle that leaves drops out of the drawn order and comes back to its place", () => {
    const open = withOrder(ARCS_OPEN_REST, [c, a, b]);
    expect(arrangeSections(open, [a, c, shelved])).toEqual([c, a, shelved]);
    expect(arrangeSections(open, [a, b, c, shelved])).toEqual([c, a, b, shelved]);
  });

  test("a drop made while a named cycle is away keeps the absent cycle's place", () => {
    // b followed a; b is away. A drop of [a, c] keeps b after a.
    const open = withOrder(ARCS_OPEN_REST, [c, a, b]);
    const away = withOrder(open, [a, c]);
    expect(away.order).toEqual([a, b, c]);
    // b followed c; a drop of [a, c] keeps b after c.
    const awayB = withOrder(withOrder(ARCS_OPEN_REST, [c, b, a]), [a, c]);
    expect(awayB.order).toEqual([a, c, b]);
    expect(arrangeSections(awayB, [a, b, c])).toEqual([a, c, b]);
  });

  test("an absent cycle that led keeps leading", () => {
    const open = withOrder(withOrder(ARCS_OPEN_REST, [b, a, c]), [c, a]);
    expect(open.order).toEqual([b, c, a]);
  });

  test("an order that is not a list of strings reads back as none", () => {
    expect(parseArcsOpen({ order: [1, "a"] }).order).toEqual([]);
  });

  test("Move Up and Move Down swap a section with its neighbour, and stop at the ends", () => {
    expect(movedSection([a, b, arcs], b, "up")).toEqual([b, a, arcs]);
    expect(movedSection([a, b, arcs], b, "down")).toEqual([a, arcs, b]);
    expect(movedSection([a, b, arcs], a, "up")).toBeNull();
    expect(movedSection([a, b, arcs], arcs, "down")).toBeNull();
    expect(movedSection([a, b, arcs], shelved, "up"), "the foot does not move").toBeNull();
  });
});
