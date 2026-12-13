/**
 * component-tokens — the token report over fixtures: which `--tugx-*` names
 * are the library's, which assignments in feature CSS are a feature's own,
 * and how the report reads.
 */

import { describe, expect, test } from "bun:test";

import { libraryTokens, renderTokens, tokenSites } from "../component-tokens";

const T = "tugdeck/src/components/tugways";

const STYLESHEETS = [
  // A library stylesheet that assigns one token and reads a knob it never sets.
  {
    path: `${T}/tug-list-row.css`,
    source: `.tug-list-row {
  --tugx-list-row-padding-block: 4px;
  padding-block: var(--tugx-list-row-padding-block);
  line-height: var(--tugx-line-box, 1.2);
}`,
  },
  // A split primitive's stylesheet is the library's too.
  {
    path: `${T}/tug-slot/tug-slot.css`,
    source: `.tug-slot { background: var(--tugx-slot-rest-bg); }`,
  },
  // A feature stylesheet: two library tokens, one its own, a selector list.
  {
    path: `${T}/cards/session-row.css`,
    source: `.session-row-list,
.session-row-grid {
  --tugx-list-row-padding-block: 2px;
}
.session-row-quiet {
  --tugx-session-row-gap: 6px;
  gap: var(--tugx-session-row-gap);
}
@media (min-width: 600px) {
  .session-row-wide { --tugx-line-box: 1.5; }
}`,
  },
  // Another feature stylesheet, assigning a split primitive's knob.
  {
    path: "tugdeck/src/components/arcs/arcs-card.css",
    source: `.arcs-card .tug-slot { --tugx-slot-rest-bg: transparent; }`,
  },
];

describe("libraryTokens", () => {
  test("a token the library assigns or reads is the library's, with its stylesheets", () => {
    const tokens = libraryTokens(STYLESHEETS);
    expect([...tokens.keys()].sort()).toEqual([
      "--tugx-line-box",
      "--tugx-list-row-padding-block",
      "--tugx-slot-rest-bg",
    ]);
    expect(tokens.get("--tugx-slot-rest-bg")).toEqual([`${T}/tug-slot/tug-slot.css`]);
  });

  test("a token only feature CSS names is not the library's", () => {
    expect(libraryTokens(STYLESHEETS).has("--tugx-session-row-gap")).toBe(false);
  });
});

describe("tokenSites", () => {
  const sites = tokenSites(STYLESHEETS);

  test("lists every feature assignment, telling the feature's own from the library's", () => {
    expect(sites.map((s) => [s.file.split("/").pop(), s.line, s.token, s.library])).toEqual([
      ["arcs-card.css", 1, "--tugx-slot-rest-bg", true],
      ["session-row.css", 1, "--tugx-list-row-padding-block", true],
      ["session-row.css", 5, "--tugx-session-row-gap", false],
      ["session-row.css", 10, "--tugx-line-box", true],
    ]);
  });

  test("a selector list is one assignment, naming every selector", () => {
    const list = sites.find((s) => s.token === "--tugx-list-row-padding-block");
    expect(list?.selector).toBe(".session-row-list, .session-row-grid");
    expect(list?.value).toBe("2px");
  });

  test("a token read without being assigned is no site", () => {
    expect(sites.filter((s) => s.token === "--tugx-session-row-gap")).toHaveLength(1);
  });

  test("a library stylesheet's own assignments are not listed", () => {
    expect(sites.some((s) => s.file.includes("tug-list-row.css"))).toBe(false);
  });
});

describe("renderTokens", () => {
  test("totals, then each library token with its owners and sites", () => {
    const report = renderTokens(tokenSites(STYLESHEETS), libraryTokens(STYLESHEETS)).split("\n");
    expect(report[0]).toBe(
      "tokens: 4 --tugx-* assignments in 2 feature stylesheets; 1 the features' own; 3 assign a library token, across 3 distinct tokens in 2 stylesheets",
    );
    expect(report).toContain("  --tugx-slot-rest-bg (1; library: tug-slot.css)");
    expect(report).toContain(
      `    ${T}/cards/session-row.css:1  .session-row-list, .session-row-grid  = 2px`,
    );
    expect(report.some((l) => l.includes("--tugx-session-row-gap"))).toBe(false);
  });
});
