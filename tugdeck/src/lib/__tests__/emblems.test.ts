/**
 * The emblem set: a hundred emblems in twenty families of five, each id
 * stable, lowercase and given once, and each name sayable.
 */

import { describe, expect, test } from "bun:test";

import { EMBLEM_FAMILIES, EMBLEMS, emblemById, emblemNode } from "../emblems";

describe("the emblem set", () => {
  test("is twenty families of five", () => {
    expect(EMBLEM_FAMILIES.length).toBe(20);
    for (const family of EMBLEM_FAMILIES) {
      expect(family.emblems.length).toBe(5);
    }
    expect(new Set(EMBLEM_FAMILIES.map((family) => family.name)).size).toBe(20);
  });

  test("holds a hundred unique lowercase ids", () => {
    expect(EMBLEMS.length).toBe(100);
    const ids = EMBLEMS.map((emblem) => emblem.id);
    expect(new Set(ids).size).toBe(100);
    for (const id of ids) {
      expect(id).toMatch(/^[a-z]+$/);
    }
  });

  test("gives every emblem a unique name and a picture", () => {
    expect(new Set(EMBLEMS.map((emblem) => emblem.name)).size).toBe(100);
    for (const emblem of EMBLEMS) {
      expect(emblem.name.length).toBeGreaterThan(0);
      expect(emblem.icon).toBeDefined();
    }
  });

  test("finds an emblem by its id, and nothing for an unknown one", () => {
    expect(emblemById("anchor")?.name).toBe("Anchor");
    expect(emblemById("bolt")?.name).toBe("Bolt");
    expect(emblemById("no-such-emblem")).toBeUndefined();
    expect(emblemById(null)).toBeUndefined();
    expect(emblemById(undefined)).toBeUndefined();
  });
});

describe("an emblem's picture as data", () => {
  test("every emblem's node is read from its own icon, in the four kinds the bake draws", () => {
    const drawn = new Set(["path", "circle", "ellipse", "rect"]);
    for (const emblem of EMBLEMS) {
      const node = emblemNode(emblem);
      expect(node.length).toBeGreaterThan(0);
      for (const [tag, attrs] of node) {
        expect(drawn.has(tag)).toBe(true);
        expect("key" in attrs).toBe(false);
      }
    }
  });

  test("is the icon's own geometry", () => {
    const anchor = emblemById("anchor");
    expect(anchor).toBeDefined();
    expect(emblemNode(anchor!)).toContainEqual(["circle", { cx: "12", cy: "4", r: "2" }]);
  });
});
