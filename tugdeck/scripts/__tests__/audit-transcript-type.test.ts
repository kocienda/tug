/**
 * audit-transcript-type.test.ts — the guard's own calibration.
 *
 * A guard that does nothing and a clean tree print the same green, so these
 * feed the audit's pure functions fixtures: what must be refused, what looks
 * like it and must not be, and a ratchet that disagrees in each direction.
 */

import { describe, expect, test } from "bun:test";

import {
  MARKDOWN_FILE,
  countHits,
  holdToRatchet,
  readsRoleFileOnly,
  resolveReach,
  scanType,
  unexplained,
} from "../audit-transcript-type";

const FILE = "src/fixture.css";
const properties = (css: string, file = FILE) => scanType(css, file).map((hit) => hit.property);

describe("what is refused", () => {
  test("each of the six properties, and the shorthand", () => {
    const css = `.a {
      font-family: var(--tug-font-family-mono); font-size: 0.9em; font-weight: 600;
      font-style: italic; letter-spacing: 0.08em; text-transform: uppercase; font: inherit
    }`;
    expect(properties(css)).toEqual([
      "font-family",
      "font-size",
      "font-weight",
      "font-style",
      "letter-spacing",
      "text-transform",
      "font",
    ]);
  });

  test("a declaration beside a nested rule, and one inside an at-rule", () => {
    expect(properties(".a { font-size: 12px; &:hover { color: red; } font-weight: 500; }")).toEqual([
      "font-size",
      "font-weight",
    ]);
    expect(properties("@media (width > 1px) { .a { font-size: 12px } }")).toEqual(["font-size"]);
  });

  test("names the line the declaration is on, past comments", () => {
    const [hit] = scanType("/* one\n two */\n.a {\n  color: red;\n  font-size: 11px;\n}", FILE);
    expect(hit).toEqual({ file: FILE, line: 5, property: "font-size", value: "11px" });
  });
});

describe("what is not", () => {
  test("comments, strings, selectors, custom properties and other properties", () => {
    expect(properties("/* font-size: 12px; */ .a { color: red; }")).toEqual([]);
    expect(properties(`.a::before { content: "; font-size: 12px;"; }`)).toEqual([]);
    expect(properties("font:hover { color: red; }")).toEqual([]);
    expect(properties(".a { --tugx-x-font-size: 12px; line-height: 1.5; font-variant-numeric: tabular-nums; }")).toEqual([]);
  });
});

describe("the Markdown exception", () => {
  test("the role file's values are allowed there and nowhere else", () => {
    const css = "code { font-size: calc(var(--tug-type-size) - var(--tug-type-mono-drop)); }";
    expect(properties(css, MARKDOWN_FILE)).toEqual([]);
    expect(properties(css)).toEqual(["font-size"]);
  });

  test("a value of its own is refused there too", () => {
    expect(properties("h1 { font-size: 1.4em; font-weight: var(--tugx-md-weight); }", MARKDOWN_FILE)).toEqual([
      "font-size",
      "font-weight",
    ]);
    expect(readsRoleFileOnly("calc(var(--tug-type-size) * 1.2)")).toBe(false);
    expect(readsRoleFileOnly("var(--tug-type-size, 14px)")).toBe(false);
    expect(readsRoleFileOnly("inherit")).toBe(false);
  });
});

describe("the ratchet", () => {
  const hits = scanType(".a { font-size: 12px; } .b { font-size: 13px; }", FILE);

  test("agreement is silent", () => {
    expect(countHits(hits)).toEqual({ [FILE]: { "font-size": 2 } });
    expect(holdToRatchet(hits, { [FILE]: { "font-size": 2 } })).toEqual([]);
  });

  test("a new declaration fails and names every candidate", () => {
    const problems = holdToRatchet(hits, { [FILE]: { "font-size": 1 } });
    expect(problems[0]).toContain("the ratchet allows 1");
    expect(problems).toHaveLength(3);
    expect(holdToRatchet(hits, {})[0]).toContain("the ratchet allows 0");
  });

  test("a stale entry fails, lowered or gone", () => {
    expect(holdToRatchet(hits, { [FILE]: { "font-size": 3 } })[0]).toContain("lower the entry to 2");
    expect(holdToRatchet([], { [FILE]: { "font-size": 1 } })[0]).toContain("remove the entry");
    expect(holdToRatchet([], { [FILE]: { "font-size": 0 } })[0]).toContain("remove the entry");
  });
});

describe("the reason for an entry", () => {
  test("a file that draws nowhere else, or is read by its directory, may have none", () => {
    const entry = { "font-size": 1 };
    const reach = [{ path: "a.css", alsoDraws: "the shades" }, { path: "b.css" }, { path: "dir/" }];
    expect(unexplained({ "a.css": entry }, reach)).toEqual([]);
    expect(unexplained({ "b.css": entry, "dir/c.css": entry }, reach).map((line) => line.split(":")[0])).toEqual([
      "b.css",
      "dir/c.css",
    ]);
  });
});

describe("the reach", () => {
  test("a directory is read whole, the role file never, and a missing name is a problem", () => {
    const { files, problems } = resolveReach(
      [{ path: "src/blocks/" }, { path: "styles/tug-type.css" }, { path: "src/gone.css" }],
      ["src/blocks/b.css", "src/blocks/deep/a.css", "src/other.css", "styles/tug-type.css"],
    );
    expect(files).toEqual(["src/blocks/b.css", "src/blocks/deep/a.css"]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("src/gone.css");
  });
});
