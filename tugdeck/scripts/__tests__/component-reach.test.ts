import { describe, expect, test } from "bun:test";

import {
  allClasses,
  compoundsOf,
  isLibraryStylesheet,
  libraryClasses,
  parseCss,
  PLACEMENT_PROPERTIES,
  reachSites,
  renderReach,
  splitTop,
  targetOf,
} from "../component-reach";

const TW = "tugdeck/src/components/tugways";

describe("isLibraryStylesheet", () => {
  test("the top level, internal/ and a split directory are the library's", () => {
    expect(isLibraryStylesheet(`${TW}/tug-badge.css`)).toBe(true);
    expect(isLibraryStylesheet(`${TW}/internal/tug-button.css`)).toBe(true);
    expect(isLibraryStylesheet(`${TW}/tug-text-editor/wave-caret.css`)).toBe(true);
    expect(isLibraryStylesheet(`${TW}/cards/session-card.css`)).toBe(false);
    expect(isLibraryStylesheet("tugdeck/src/components/chrome/pane-tab-bar.css")).toBe(false);
  });
});

describe("parseCss", () => {
  test("reads rules inside @media, skips @keyframes, and splits selector lists", () => {
    const rules = parseCss(`/* .tug-ghost {} */
.a, .b > .c { flex: 1; color: red }
@media (min-width: 1px) {
  .d { margin: 0; }
}
@keyframes spin { from { opacity: 0 } to { opacity: 1 } }
`);
    expect(rules.map((r) => [r.selector, r.declarations.map((d) => d.property), r.line])).toEqual([
      [".a", ["flex", "color"], 2],
      [".b > .c", ["flex", "color"], 2],
      [".d", ["margin"], 4],
    ]);
  });

  test("resolves native nesting", () => {
    const rules = parseCss(`.layer {\n  color: red;\n  & .tug-x { width: 1px }\n  .y { order: 1 }\n}\n`);
    expect(rules.map((r) => [r.selector, r.declarations.map((d) => d.property)])).toEqual([
      [".layer", ["color"]],
      [".layer .tug-x", ["width"]],
      [".layer .y", ["order"]],
    ]);
  });

  test("a grouping at-rule nested in a style rule declares for the enclosing selector", () => {
    const rules = parseCss(`.a > .tug-x {\n  flex: 1;\n  @media (forced-colors: active) {\n    color: red;\n  }\n}\n`);
    expect(rules.map((r) => [r.selector, r.declarations.map((d) => d.property)])).toEqual([[".a > .tug-x", ["flex", "color"]]]);
  });
});

describe("selector reading", () => {
  test("splitTop keeps a comma inside :is() whole", () => {
    expect(splitTop(".a:is(.b, .c), .d", ",").map((s) => s.trim())).toEqual([".a:is(.b, .c)", ".d"]);
  });

  test("compoundsOf names each combinator", () => {
    expect(compoundsOf(".a .b > .c + .d.e").map((c) => [c.combinator, c.compound])).toEqual([
      ["", ".a"],
      [" ", ".b"],
      [">", ".c"],
      ["+", ".d.e"],
    ]);
  });

  test("allClasses reads classes inside :not() but not inside attribute values", () => {
    expect(allClasses('.a:not(.b)[class*="tug-c"]')).toEqual(["a", "b"]);
  });

  test("targetOf takes the longest primitive name a class begins with", () => {
    expect(targetOf("tug-list-row-title", ["tug-list", "tug-list-row"])).toBe("tug-list-row");
    expect(targetOf("tug-pane-title-bar", ["tug-list-row"])).toBe("tug-pane-title-bar");
  });
});

// Real selectors from the tree, each with the library stylesheet and the
// feature code that make it what it is.
const LIBRARY = [
  { path: `${TW}/tug-file-chooser.css`, source: ".tug-file-chooser { display: flex }" },
  { path: `${TW}/tug-badge.css`, source: ".tug-badge { display: inline-flex }" },
  { path: `${TW}/tug-commit-atom.css`, source: '.tug-session-identity[data-tier="chip"][data-slot="tug-commit-atom"] { gap: 2px }' },
  { path: `${TW}/tug-markdown-block.css`, source: ".tug-markdown-block { margin: 0 }" },
];
const FEATURES = [
  {
    path: `${TW}/cards/settings-general-body.css`,
    source: ".settings-general-field > .tug-file-chooser {\n  flex: 1 1 auto;\n  min-width: 0;\n}\n",
  },
  {
    path: `${TW}/cards/session-cycle-shade.css`,
    source: ".tug-badge.session-cycle-shelved-mark {\n  flex: none;\n  color: var(--tug7-element-global-text-normal-muted-rest);\n}\n",
  },
  {
    path: `${TW}/cards/session-identity.css`,
    source: ".tug-session-identity {\n  display: inline-flex;\n  align-items: center;\n}\n",
  },
  {
    path: "tugdeck/src/components/arcs/arc-lifecycle-block.css",
    source: ".tug-arc-lifecycle-line-row > .tug-arc-lifecycle-line {\n  flex: 1 1 auto;\n}\n",
  },
  {
    path: `${TW}/cards/session-boundary.css`,
    source: ".session-boundary + .tug-markdown-block {\n  margin-top: 0;\n}\n",
  },
  {
    path: `${TW}/chrome/session-thinking-block.css`,
    source: ".session-thinking-block ~ .tug-markdown-block {\n  margin-top: 0;\n}\n",
  },
  {
    path: `${TW}/blocks/block-chrome.css`,
    source: ".tool-block-chrome + .tug-markdown-block {\n  color: red;\n}\n",
  },
];
const SOURCES = new Map([
  [`${TW}/tug-commit-atom.tsx`, 'const c = cn("tug-session-identity", className);'],
  [`${TW}/tug-file-chooser.tsx`, 'className={cn("tug-file-chooser", className)}'],
  [`${TW}/tug-badge.tsx`, 'className={cn("tug-badge", className)}'],
  [`${TW}/cards/session-identity.tsx`, 'className={cn("tug-session-identity", className)}'],
  // A feature that queries a library class does not own it.
  [`${TW}/cards/settings-general-body.tsx`, 'import { TugFileChooser } from "../tug-file-chooser";\nel.querySelector(".tug-file-chooser");'],
]);
const PRIMITIVES = ["tug-file-chooser", "tug-badge", "tug-commit-atom", "tug-markdown-block"];

describe("reachSites over real selectors", () => {
  const sites = reachSites([...LIBRARY, ...FEATURES], SOURCES, PRIMITIVES);
  const kindOf = (file: string) => sites.find((s) => s.file.endsWith(file))?.kind;

  test("reads the classes library selectors name, not a slot in an attribute", () => {
    expect([...libraryClasses(LIBRARY)].sort()).toEqual([
      "tug-badge",
      "tug-file-chooser",
      "tug-markdown-block",
      "tug-session-identity",
    ]);
  });

  test("a library root directly under the consumer's class, placed and sized, is placement", () => {
    expect(kindOf("settings-general-body.css")).toBe("placement");
  });

  test("a library root joined to the consumer's class that sets a colour is true reach", () => {
    expect(sites.find((s) => s.file.endsWith("session-cycle-shade.css"))).toMatchObject({ kind: "reach", targets: ["tug-badge"] });
  });

  test("a library root following the consumer's class (`+`, `~`), placed, is placement", () => {
    expect(kindOf("session-boundary.css")).toBe("placement");
    expect(kindOf("session-thinking-block.css")).toBe("placement");
  });

  test("a library root following the consumer's class that sets a colour is true reach", () => {
    expect(kindOf("block-chrome.css")).toBe("reach");
  });

  test("a feature styling the element its own module writes is not reach", () => {
    expect(kindOf("session-identity.css")).toBe("own");
  });

  test("a tug- class no library stylesheet defines is not reach", () => {
    expect(kindOf("arc-lifecycle-block.css")).toBe("prefix");
  });

  test("the report states its totals and the property list", () => {
    const report = renderReach(sites, FEATURES.length);
    expect(report.split("\n").slice(0, 5)).toEqual([
      "reach: 7 feature selectors name a tug- class, in 7 feature stylesheets; 5 stylesheets reach the library",
      "  not reach (a tug- class no library stylesheet defines): 1",
      "  not reach (the feature's own class): 1",
      "  placement: 3",
      "  true reach: 2",
    ]);
    expect(report).toContain(`placement properties: ${PLACEMENT_PROPERTIES.join(", ")}`);
    expect(report).toContain("  tug-badge (1): session-cycle-shade.css");
  });
});
