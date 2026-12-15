/**
 * component-tokens — the token report over fixtures: which `--tugx-*` names
 * are the library's, which assignments in feature CSS are a feature's own,
 * and how the report reads.
 */

import { describe, expect, test } from "bun:test";

import {
  isDeckWideDefinition,
  knobInheritance,
  knobTokens,
  libraryTokens,
  publishedTokens,
  renderTokens,
  staleKnobs,
  stateWordKnobs,
  tokenSites,
} from "../component-tokens";

const T = "tugdeck/src/components/tugways";

const STYLESHEETS = [
  // A library stylesheet that assigns one token and reads a knob it never sets,
  // ruling that one a knob in its docblock.
  {
    path: `${T}/tug-list-row.css`,
    source: `/* The row.
 * @knob --tugx-line-box — the host's row height
 */
.tug-list-row {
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

  test("lists every feature assignment, telling the feature's own, a knob and an override apart", () => {
    expect(sites.map((s) => [s.file.split("/").pop(), s.line, s.token, s.library, s.knob])).toEqual([
      ["arcs-card.css", 1, "--tugx-slot-rest-bg", true, false],
      ["session-row.css", 1, "--tugx-list-row-padding-block", true, false],
      ["session-row.css", 5, "--tugx-session-row-gap", false, false],
      ["session-row.css", 10, "--tugx-line-box", true, true],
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

describe("knobs set through an alias, and deck-wide definitions", () => {
  const sheets = [
    ...STYLESHEETS,
    // A host that routes a knob through a token of its own.
    { path: `${T}/cards/commit-presentation.css`, source: `.commit-row { --tugx-line-box: var(--tugx-commit-line); }` },
    // The deck's global stylesheet defines a token the library reads, on the document.
    { path: "tugdeck/styles/focus-ring.css", source: `:root { --tugx-line-box: 1.25; }\n.deck-thing { --tugx-line-box: 2; }` },
  ];
  const sites = tokenSites(sheets);

  test("a knob whose value reads another --tugx- token is set through an alias", () => {
    const routed = sites.find((s) => s.file.endsWith("commit-presentation.css"));
    expect(routed).toMatchObject({ knob: true, alias: true });
    expect(sites.find((s) => s.file.endsWith("arcs-card.css"))?.alias).toBe(false);
  });

  test("a global stylesheet's assignment on the document is the deck's own, elsewhere in it a library one", () => {
    const global = sites.filter((s) => s.file.endsWith("focus-ring.css")).map((s) => [s.selector, s.library]);
    expect(global).toEqual([
      [":root", false],
      [".deck-thing", true],
    ]);
  });

  test("only the document itself, and only in a global stylesheet, defines deck-wide", () => {
    expect(isDeckWideDefinition("tugdeck/styles/x.css", ':root[data-theme-mode="light"]')).toBe(true);
    expect(isDeckWideDefinition("tugdeck/styles/x.css", "body")).toBe(true);
    expect(isDeckWideDefinition("tugdeck/styles/x.css", "body .x")).toBe(false);
    expect(isDeckWideDefinition(`${T}/cards/x.css`, ":root")).toBe(false);
  });
});

describe("renderTokens", () => {
  test("totals, then each library token with its owners and sites", () => {
    const report = renderTokens(tokenSites(STYLESHEETS), libraryTokens(STYLESHEETS)).split("\n");
    expect(report[0]).toBe(
      "tokens: 4 --tugx-* assignments in 2 feature stylesheets; 1 the features' own; 3 assign a library token, across 3 distinct tokens in 2 stylesheets",
    );
    expect(report[1]).toBe(
      "  1 set a knob the library offers; 2 override a library token, across 2 distinct tokens in 2 stylesheets",
    );
    expect(report).toContain("  --tugx-slot-rest-bg (1; library: tug-slot.css)");
    expect(report).toContain(
      `    ${T}/cards/session-row.css:1  .session-row-list, .session-row-grid  = 2px`,
    );
    expect(report.some((l) => l.includes("--tugx-session-row-gap"))).toBe(false);
  });
});

describe("knobTokens", () => {
  test("a tag in a library stylesheet's comment rules its token a knob", () => {
    expect([...knobTokens(STYLESHEETS)]).toEqual([["--tugx-line-box", [`${T}/tug-list-row.css`]]]);
  });

  test("a tag in a feature stylesheet, or outside a comment, rules nothing", () => {
    const sheets = [
      { path: "tugdeck/src/components/arcs/arcs-card.css", source: "/* @knob --tugx-line-box */" },
      { path: `${T}/tug-badge.css`, source: '.tug-badge { content: "@knob --tugx-badge-height"; }' },
    ];
    expect(knobTokens(sheets).size).toBe(0);
  });
});

describe("staleKnobs", () => {
  test("the fixtures' one tag names a token its stylesheet reads", () => {
    expect(staleKnobs(STYLESHEETS)).toEqual([]);
  });

  test("a tag for a token its stylesheet never names outside comments is stale", () => {
    const sheets = [{ path: `${T}/tug-badge.css`, source: "/* @knob --tugx-badge-gone */\n.tug-badge { height: 1rem; }" }];
    expect(staleKnobs(sheets)).toEqual([
      `knob: ${T}/tug-badge.css tags --tugx-badge-gone, which that stylesheet neither assigns nor reads`,
    ]);
  });
});

describe("renderTokens sections", () => {
  test("overrides come first, then knobs", () => {
    const report = renderTokens(tokenSites(STYLESHEETS), libraryTokens(STYLESHEETS)).split("\n");
    const overrides = report.indexOf("library tokens overridden in feature CSS:");
    const knobs = report.indexOf("knobs set in feature CSS:");
    expect(overrides).toBeGreaterThan(0);
    expect(knobs).toBeGreaterThan(overrides);
    expect(report.findIndex((l) => l.startsWith("  --tugx-line-box"))).toBeGreaterThan(knobs);
    expect(report.findIndex((l) => l.startsWith("  --tugx-slot-rest-bg"))).toBeLessThan(knobs);
  });
});

describe("what a knob may be set to", () => {
  const sheets = [
    ...STYLESHEETS,
    { path: `${T}/cards/a.css`, source: ".a { --tugx-line-box: var(--tugx-list-row-padding-block); }" },
    { path: `${T}/cards/b.css`, source: ".b { --tugx-line-box: calc(var(--tugx-pane-width, 0px) + 2px); }" },
    { path: `${T}/cards/c.css`, source: ".c { --tugx-line-box: var(--tugx-c-line, 1.25rem); }" },
  ];

  test("a library token is the library's number, and a published measurement has none to restate", () => {
    const sites = tokenSites(sheets, new Set(["--tugx-pane-width"]));
    const alias = (file: string) => sites.find((s) => s.file.endsWith(file))?.alias;
    expect(alias("a.css")).toBe(false);
    expect(alias("b.css")).toBe(false);
    expect(alias("c.css")).toBe(true);
    expect(tokenSites(sheets).find((s) => s.file.endsWith("b.css"))?.alias).toBe(true);
  });

  test("a token code writes by name, as a quoted string, is published", () => {
    expect([...publishedTokens(['el.style.setProperty("--tugx-pane-width", w);', "const K = `--tugx-k`;", "// --tugx-bare"])]).toEqual([
      "--tugx-pane-width",
      "--tugx-k",
    ]);
  });
});

describe("stateWordKnobs", () => {
  test("a knob whose name carries a state word is refused; a word inside a part is not one", () => {
    const sheet = {
      path: `${T}/tug-x.css`,
      source: `/*
 * @knob --tugx-x-bg-hover — no
 * @knob --tugx-x-engaged-fill — no
 * @knob --tugx-x-interactive-gap — yes
 */
.tug-x { color: var(--tugx-x-bg-hover); background: var(--tugx-x-engaged-fill); gap: var(--tugx-x-interactive-gap); }`,
    };
    expect(stateWordKnobs([sheet])).toEqual([
      `knob: ${T}/tug-x.css offers --tugx-x-bg-hover, a state colour (\`hover\`); the state is the component's to answer, so offer a prop instead`,
      `knob: ${T}/tug-x.css offers --tugx-x-engaged-fill, a state colour (\`engaged\`); the state is the component's to answer, so offer a prop instead`,
    ]);
  });
});

describe("knobInheritance", () => {
  test("a stylesheet that scopes one knob says the kind of every other", () => {
    const sheet = {
      path: `${T}/tug-x.css`,
      source: `/*
 * @knob --tugx-x-gap — scoped
 * @knob --tugx-x-size (inherits) — meant for every instance
 * @knob --tugx-x-pad — unsaid
 */
@property --tugx-x-gap { syntax: "*"; inherits: false; }
.tug-x { gap: var(--tugx-x-gap, 0); width: var(--tugx-x-size); padding: var(--tugx-x-pad); }`,
    };
    expect(knobInheritance([sheet])).toEqual([
      `knob: ${T}/tug-x.css scopes its knobs to the instance but leaves --tugx-x-pad unsaid; register it inherits: false, or tag it (inherits)`,
    ]);
  });

  test("a knob tagged (inherits) and registered non-inheriting is refused", () => {
    const sheet = {
      path: `${T}/tug-x.css`,
      source: `/* @knob --tugx-x-gap (inherits) — both */
@property --tugx-x-gap { syntax: "*"; inherits: false; }
.tug-x { gap: var(--tugx-x-gap, 0); }`,
    };
    expect(knobInheritance([sheet])).toEqual([
      `knob: ${T}/tug-x.css tags --tugx-x-gap (inherits) and registers it inherits: false; it is one kind or the other`,
    ]);
  });

  test("a stylesheet that scopes none of its knobs, and a feature stylesheet, are left alone", () => {
    const library = { path: `${T}/tug-x.css`, source: `/* @knob --tugx-x-gap — inherits */\n.tug-x { gap: var(--tugx-x-gap); }` };
    const feature = {
      path: "tugdeck/src/components/cards/x.css",
      source: `/* @knob --tugx-y-gap — not a library sheet */\n@property --tugx-y-gap { syntax: "*"; inherits: false; }`,
    };
    expect(knobInheritance([library, feature])).toEqual([]);
  });
});
