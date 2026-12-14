import { describe, expect, test } from "bun:test";

import {
  allClasses,
  compoundsOf,
  featurePrefixNames,
  isLibraryStylesheet,
  libraryClasses,
  namesInUse,
  parseCss,
  PLACEMENT_PROPERTIES,
  prefixRenames,
  reachSites,
  renderPrefix,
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
    expect(isLibraryStylesheet(`${TW}/editor-kit/wave-caret.css`)).toBe(true);
    expect(isLibraryStylesheet(`${TW}/editor-kit/nested/x.css`)).toBe(false);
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

  test("a tug- class no library stylesheet defines is not reach; U04 counts it", () => {
    expect(kindOf("arc-lifecycle-block.css")).toBe("own");
  });

  test("the report states its totals and the property list", () => {
    const report = renderReach(sites, FEATURES.length, 4);
    expect(report.split("\n").slice(0, 5)).toEqual([
      "reach: 7 feature selectors name a tug- class, in 7 feature stylesheets; 5 stylesheets reach the library",
      "  not reach (the feature's own element): 2",
      "  placement: 3",
      "  true reach: 2",
      "  feature prefix (U04): 4",
    ]);
    expect(report).toContain(`placement properties: ${PLACEMENT_PROPERTIES.join(", ")}`);
    expect(report).toContain("  tug-badge (1): session-cycle-shade.css");
  });
});

describe("featurePrefixNames over real shapes", () => {
  const CHROME = "tugdeck/src/components/chrome";
  const sheets = [
    { path: `${TW}/tug-pane.css`, source: ".tug-pane-accessory { display: flex; }" },
    { path: `${TW}/cycle-surface/cycle-map.css`, source: ".tug-cycle-map__block { margin: 0; }\n.tug-seal.tug-cycle-map-seal-face { color: red; }" },
    { path: `${CHROME}/pane-tab-bar.css`, source: ".tug-pane-accessory[data-drop-target=\"true\"] { outline: 0; }" },
    { path: `${CHROME}/margin-cap.css`, source: ".tug-margin-cap--left { left: 0; }" },
  ];
  const sources = new Map([
    // A library module writes a class: it is the library's, wherever it is styled.
    [`${TW}/tug-seal.tsx`, 'export const S = () => <div className="tug-seal" />;'],
    [`${TW}/cards/attachment-preview.tsx`, '<div className="tug-attachment-strip" data-slot="tug-attachment-preview__tile" data-testid="tug-attachment-tile" />'],
    [`${CHROME}/deck-canvas.tsx`, "<div className={`tug-margin-cap tug-margin-cap--${side}`} />;\nimport { x } from \"./tug-pane\";"],
    [`${CHROME}/pane-chrome.tsx`, '<div className="tug-pane-accessory" />'],
    // A class built on its file's own stem holds `tug-` without wearing it.
    [`${CHROME}/configure-tug.tsx`, '<div className="configure-tug-chooser configure-tug-step-check" />'],
    // A test queries; it is not read.
    [`${CHROME}/pane-chrome.test.tsx`, 'q(".tug-only-in-a-test")'],
    // A prop that hands a class or a slot on to a library component writes it.
    [`${CHROME}/workspace-name-dialog.tsx`, '<TugModalPanel overlayClassName="tug-name-scrim" overlaySlot="tug-name-scrim" />'],
    [`${CHROME}/report-panel.tsx`, '<Verdict m={m} slot="tug-child-verdict" />'],
  ]);
  const names = featurePrefixNames(sheets, sources);
  const of = (kind: string) => names.filter((n) => n.kind === kind).map((n) => n.name);

  test("a class a feature styles or writes, that the library neither styles nor writes, is a feature's", () => {
    expect(of("class")).toEqual([
      "tug-attachment-strip",
      "tug-cycle-map-seal-face",
      "tug-cycle-map__block",
      "tug-margin-cap",
      "tug-margin-cap--left",
      "tug-name-scrim",
    ]);
  });

  test("a feature-written data-slot value is read, a data-testid is not", () => {
    expect(of("slot")).toEqual(["tug-attachment-preview__tile", "tug-child-verdict", "tug-name-scrim"]);
  });

  test("a template head is a stem when it expands to a feature's class", () => {
    expect(of("stem")).toEqual(["tug-margin-cap--"]);
  });

  test("`tug-` inside a longer name is not a prefix", () => {
    expect(names.filter((n) => n.sites.some((s) => s.file.endsWith("configure-tug.tsx")))).toEqual([]);
  });

  test("each name carries its sites, stylesheets first", () => {
    expect(names.find((n) => n.name === "tug-cycle-map-seal-face")?.sites).toEqual([
      { file: `${TW}/cycle-surface/cycle-map.css`, line: 2 },
    ]);
  });
});

describe("prefixRenames", () => {
  const names = [
    { name: "tug-cycle-map", kind: "class" as const, sites: [{ file: `${TW}/cycle-surface/cycle-map.css`, line: 1 }] },
    { name: "tug-info", kind: "class" as const, sites: [{ file: "tugdeck/src/components/chrome/configure-tug.tsx", line: 9 }] },
    { name: "tug-cycle-map", kind: "slot" as const, sites: [{ file: `${TW}/cycle-surface/cycle-map.tsx`, line: 3 }] },
  ];

  test("a name drops tug- and keeps the rest, owned by its first site's directory", () => {
    const [row] = prefixRenames(names, { classes: new Set(), slots: new Set() });
    expect(row).toEqual({ from: "tug-cycle-map", to: "cycle-map", kind: "class", owner: `${TW}/cycle-surface` });
  });

  test("a bare name taken in its own namespace takes the owning file's stem in front", () => {
    const rows = prefixRenames(names, { classes: new Set(["info"]), slots: new Set(["cycle-map"]) });
    expect(rows.map((r) => [r.to, r.collision])).toEqual([
      ["cycle-map", undefined],
      ["configure-tug-info", "info"],
      ["cycle-map-cycle-map", "cycle-map"],
    ]);
  });

  test("a slot of the bare name does not take a class's bare name, nor the reverse", () => {
    const inUse = namesInUse(
      [{ path: `${TW}/cards/x.css`, source: ".plain { color: red; }" }],
      new Map([[`${TW}/cards/x.tsx`, '<div className="tug-cycle-map" data-slot="cycle-map" />']]),
    );
    expect(inUse).toEqual({ classes: new Set(["plain", "tug-cycle-map"]), slots: new Set(["cycle-map"]) });
    expect(prefixRenames(names.slice(0, 1), inUse)[0].collision).toBeUndefined();
  });

  test("the report counts by kind and lists collisions first", () => {
    const report = renderPrefix(prefixRenames(names, { classes: new Set(["info"]), slots: new Set() }));
    expect(report.split("\n").slice(0, 3)).toEqual([
      "prefix: 3 feature names wear tug- (2 classes, 1 data-slot values, 0 stems)",
      "collisions: 1",
      "  tug-info -> configure-tug-info (info is in use)",
    ]);
  });
});
