/**
 * icons.test — slim's icon table holds what lucide-react and Tug draw.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/* The ES build, whose components are the icon modules' own. */
import { icons as deckIcons } from "../../../tugdeck/node_modules/lucide-react/dist/esm/lucide-react.mjs";
import {
  LUCIDE_ICONS,
  OUT,
  compilePart,
  emit,
  foldName,
  isStale,
  lucideVersion,
  nameTable,
  parsePath,
  readAll,
  readLucide,
} from "../icons";

const lucide = await readLucide();
const all = await readAll();

/** A folder of one module, for what the reader does with it. */
function moduleDir(source: string): string {
  const dir = mkdtempSync(join(tmpdir(), "slim-icons-"));
  writeFileSync(join(dir, "odd.mjs"), source);
  return dir;
}

/** The points of a path of cubics, sampled along each curve. */
function sample(ops: string[], coords: number[]): [number, number][] {
  const out: [number, number][] = [];
  let [x, y, c] = [0, 0, 0];
  for (const op of ops) {
    if (op === "CUBIC") {
      const [ax, ay, bx, by, ex, ey] = coords.slice(c, c + 6);
      for (let t = 0; t <= 1; t += 0.125) {
        const s = 1 - t;
        const [p, q, r, w] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
        out.push([p * x + q * ax + r * bx + w * ex, p * y + q * ay + r * by + w * ey]);
      }
      [x, y] = [ex, ey];
      c += 6;
    } else if (op !== "CLOSE") {
      [x, y] = [coords[c], coords[c + 1]];
      c += 2;
    }
  }
  return out;
}

describe("what is read", () => {
  test("every lucide icon and old name, and Tug's operator", () => {
    expect(lucideVersion()).toBe("1.21.0");
    expect(lucide.icons.size).toBe(1737);
    expect(lucide.aliases.size).toBe(248);
    expect([...lucide.icons.values()].reduce((n, node) => n + node.length, 0)).toBe(6933);
    expect(all.icons.size).toBe(1738);
    expect(all.icons.get("operator")).toHaveLength(7);
  });

  test("every name in the deck's own table finds the deck's icon", async () => {
    const rows = new Map(nameTable(all).map((r) => [foldName(r.name), r.icon]));
    const wrong: string[] = [];
    for (const [name, component] of Object.entries(deckIcons)) {
      const icon = rows.get(foldName(name));
      const own = icon && (await import(join(LUCIDE_ICONS, `${icon}.mjs`))).default;
      if (own !== component) wrong.push(name);
    }
    expect(wrong).toEqual([]);
  });

  test("a module with neither shapes nor a name it re-exports is an error", async () => {
    await expect(readLucide(moduleDir("export default 1;\n"))).rejects.toThrow("odd.mjs has neither shapes");
    await expect(readLucide(moduleDir("export const __iconNode = [];\n"))).rejects.toThrow("neither shapes");
  });

  test("an old name for no icon, or one name for two icons, is an error", () => {
    const node = [["path", { d: "M0 0h1" }]] as [string, { d: string }][];
    expect(() => nameTable({ icons: new Map([["a", node]]), aliases: new Map([["b", "c"]]) })).toThrow(
      "b re-exports c",
    );
    expect(() => nameTable({ icons: new Map([["a-b", node], ["ab", node]]), aliases: new Map() })).toThrow(
      "two icons",
    );
  });
});

describe("shapes to paths", () => {
  test("lines in every spelling come out absolute", () => {
    const p = parsePath("M1 2 3 4h2V9l-1-1m2.5.5.5.5z");
    expect(p.ops).toEqual(["MOVE", "LINE", "LINE", "LINE", "LINE", "MOVE", "LINE", "CLOSE"]);
    expect(p.coords).toEqual([1, 2, 3, 4, 5, 4, 5, 9, 4, 8, 6.5, 8.5, 7, 9]);
  });

  test("smooth curves reflect the last control, and only of their own kind", () => {
    expect(parsePath("M0 0C1 1 2 1 3 0s2-1 3 0").coords.slice(8)).toEqual([4, -1, 5, -1, 6, 0]);
    expect(parsePath("M0 0q1 1 2 0t2 0").coords.slice(6)).toEqual([3, -1, 4, 0]);
    expect(parsePath("M5 5S6 6 7 5").coords.slice(2)).toEqual([5, 5, 6, 6, 7, 5]);
  });

  test("what follows a close starts at the subpath's start", () => {
    const p = parsePath("M2 3h4v4zl1 1");
    expect(p.ops.slice(-3)).toEqual(["CLOSE", "MOVE", "LINE"]);
    expect(p.coords.slice(-4)).toEqual([2, 3, 3, 4]);
  });

  test("an arc stays on its circle and takes the side its flags name", () => {
    /* A quarter from the top to the right, and the three quarters the other
     * way, about the same centre. The flags run into the numbers. */
    for (const [d, curves] of [
      ["M12 2a10 10 0 0110 10", 1],
      ["M12 2a10 10 0 1010 10", 3],
    ] as const) {
      const p = parsePath(d);
      expect(p.ops.filter((op) => op === "CUBIC")).toHaveLength(curves);
      expect(p.coords.slice(-2)).toEqual([22, 12]);
      for (const [x, y] of sample(p.ops, p.coords)) {
        expect(Math.abs(Math.hypot(x - 12, y - 12) - 10)).toBeLessThan(0.01);
      }
    }
  });

  test("an arc whose radii cannot reach is scaled until they do", () => {
    const p = parsePath("M2 12a1 1 0 0 1 20 0");
    for (const [x, y] of sample(p.ops, p.coords)) {
      expect(Math.abs(Math.hypot(x - 12, y - 12) - 10)).toBeLessThan(0.01);
      expect(y).toBeLessThan(12.001);
    }
  });

  test("a rotated ellipse's arc stays on the ellipse", () => {
    const p = parsePath("M12 7a5 3 90 0 1 0 10");
    for (const [x, y] of sample(p.ops, p.coords)) {
      expect(Math.abs(((y - 12) / 5) ** 2 + ((x - 12) / 3) ** 2 - 1)).toBeLessThan(0.01);
      expect(x).toBeGreaterThan(11.999);
    }
  });

  test("circles, rectangles, lines and points", () => {
    const dot = compilePart("circle", { cx: "13.5", cy: "6.5", r: ".5", fill: "currentColor" });
    expect(dot.filled).toBe(true);
    for (const [x, y] of sample(dot.ops, dot.coords)) {
      expect(Math.abs(Math.hypot(x - 13.5, y - 6.5) - 0.5)).toBeLessThan(0.001);
    }
    /* One radius stands for both, held to half the shorter side. */
    const pill = compilePart("rect", { x: 2, y: 4, width: 10, height: 6, ry: 9, "stroke-width": 1.7 });
    expect(pill.strokeWidth).toBe(1.7);
    expect(pill.coords.slice(0, 2)).toEqual([7, 4]);
    expect(compilePart("rect", { x: 1, y: 1, width: 2, height: 2 }).ops).not.toContain("CUBIC");
    expect(compilePart("line", { x1: "1", y1: "2", x2: "3", y2: "4" }).coords).toEqual([1, 2, 3, 4]);
    expect(compilePart("polyline", { points: "1 2,3 4 5,6" }).ops).toEqual(["MOVE", "LINE", "LINE"]);
    expect(compilePart("polygon", { points: "1 2 3 4 5 6" }).ops.at(-1)).toBe("CLOSE");
  });

  test("what the table cannot hold is an error", () => {
    expect(() => compilePart("g", {})).toThrow("unknown tag");
    expect(() => compilePart("circle", { cx: 1, cy: 1 })).toThrow("has no r");
    expect(() => compilePart("circle", { cx: 1, cy: 1, r: "x" })).toThrow("not a number");
    expect(() => compilePart("path", { d: "M0 0h1", opacity: ".5" })).toThrow("cannot hold");
    expect(() => compilePart("path", { d: "M0 0h1", fill: "red" })).toThrow("cannot hold");
    expect(() => parsePath("h1")).toThrow("starts with a move");
    expect(() => parsePath("M0 0 1")).toThrow("expected a number");
    expect(() => parsePath("M0 0a1 1 0 2 0 1 1")).toThrow("arc flag");
  });
});

describe("the checked-in table", () => {
  test("is what the sources compile to, and an edit makes it stale", () => {
    const source = emit(all, lucideVersion());
    expect(isStale(OUT, source)).toBe(false);
    expect(isStale(OUT, `${source}\n`)).toBe(true);
    expect(isStale(join(tmpdir(), "no-such-icons.c"), source)).toBe(true);
  });
});
