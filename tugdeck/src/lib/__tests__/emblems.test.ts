/**
 * The emblem set: a hundred emblems in twenty families of five, each id
 * stable, lowercase and given once, and each name sayable.
 */

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { EMBLEM_FAMILIES, EMBLEM_TINTS, EMBLEMS, emblemById, emblemNode, emblemTint } from "../emblems";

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
    expect(emblemById("wind")?.name).toBe("Wind");
    // A retired id is no emblem: the record holding it is given a fresh one.
    expect(emblemById("hammer")).toBeUndefined();
    expect(emblemById("bulb")).toBeUndefined();
    expect(emblemById("no-such-emblem")).toBeUndefined();
    expect(emblemById(null)).toBeUndefined();
    expect(emblemById(undefined)).toBeUndefined();
  });
});

describe("an emblem means its owner and nothing else", () => {
  // The lucide components the set draws, by their import name.
  const SRC = join(import.meta.dir, "..", "..");
  const lucideImports = (source: string): string[] =>
    [...source.matchAll(/import\s*\{([^}]*)\}\s*from\s*"lucide-react"/g)].flatMap((m) =>
      m[1]
        .split(",")
        .map((raw) => raw.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0].trim())
        .filter((name) => name.length > 0 && name !== "LucideIcon"),
    );
  const emblemIcons = new Set(lucideImports(readFileSync(join(SRC, "lib", "emblems.ts"), "utf8")));

  const sources = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      // Mockups study the set, and tests read it; neither is the product.
      if (statSync(path).isDirectory()) return name === "mockups" || name === "__tests__" ? [] : sources(path);
      return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
    });

  test("no other surface draws an emblem's picture", () => {
    expect(emblemIcons.size).toBe(100);
    const drawn: string[] = [];
    for (const path of sources(SRC)) {
      if (path.endsWith(join("lib", "emblems.ts"))) continue;
      for (const name of lucideImports(readFileSync(path, "utf8"))) {
        const base = name.replace(/Icon$/, "");
        if (emblemIcons.has(name) || emblemIcons.has(base)) drawn.push(`${name} in ${path.slice(SRC.length + 1)}`);
      }
    }
    expect(drawn).toEqual([]);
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

describe("an emblem's tint", () => {
  test("is one of the eight series hues", () => {
    expect(EMBLEM_TINTS).toBe(8);
    for (let hue = 1; hue <= EMBLEM_TINTS; hue++) expect(emblemTint(hue)).toBe(hue);
  });

  test("is the ink for none, and for anything that is not a hue", () => {
    for (const value of [null, undefined, 0, 9, -1, 2.5, Number.NaN]) expect(emblemTint(value)).toBeNull();
  });
});
