import { describe, expect, test } from "bun:test";

import {
  allClasses,
  CODEMIRROR_TARGET,
  compoundsOf,
  featureBareNames,
  featurePrefixNames,
  FOREIGN_BARE_NAMES,
  isLibraryStylesheet,
  libraryClasses,
  libraryReachSites,
  namesInUse,
  ownerOf,
  parseCss,
  PLACEMENT_PROPERTIES,
  prefixRenames,
  reachSites,
  renderPrefix,
  renderReach,
  slotsAsClasses,
  splitTop,
  subjectElement,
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
      "reach: 7 feature selectors land on the library, in 7 feature stylesheets; 5 stylesheets reach the library",
      "  not reach (the feature's own element): 2",
      "  placement: 3",
      "  true reach: 2",
      "  feature names, prefixed or one segment (U04): 4",
    ]);
    expect(report).toContain(`placement properties: ${PLACEMENT_PROPERTIES.join(", ")}`);
    expect(report).toContain("  tug-badge (1): session-cycle-shade.css");
  });
});

describe("what else lands on the library", () => {
  const library = [
    ...LIBRARY,
    { path: `${TW}/tug-filter-field.css`, source: ".tug-filter-field { display: flex }" },
    { path: `${TW}/tug-pane.css`, source: ".tug-pane { display: flex }" },
  ];
  const sources = new Map([
    ...SOURCES,
    [`${TW}/tug-filter-field.tsx`, '<div data-slot="tug-filter-field" />'],
  ]);
  const features = [
    // A knob set through a library slot, from the rail toolbar.
    {
      path: "tugdeck/src/components/cards/cards-card.css",
      source: '.cards-toolbar > [data-slot="tug-filter-field"] {\n  --tugx-filter-field-width: 12rem;\n}\n',
    },
    // A slot placed and sized, joined to the consumer's class, is placement still.
    {
      path: `${TW}/cards/rail.css`,
      source: '.rail-toolbar > [data-slot="tug-filter-field"] {\n  flex: 1;\n}\n',
    },
    // The editor's CodeMirror lines, from a feature.
    {
      path: `${TW}/cards/prompt-entry.css`,
      source: ".prompt-entry[data-landing] .cm-line.cm-landing-gap {\n  height: 4px;\n}\n",
    },
    // A segmented control's inner button, and an input by its element.
    {
      path: `${TW}/cards/route.css`,
      source:
        '.route-group button[data-segment-value="changes"] {\n  color: red;\n}\ninput.route-search {\n  width: 10rem;\n}\n.route-group .route-label {\n  color: red;\n}\n',
    },
    // A deck global stylesheet styling the pane.
    { path: "tugdeck/styles/chrome.css", source: ".tug-pane[data-focused] {\n  outline: none;\n}\n" },
  ];
  const sites = reachSites([...library, ...features], sources, [...PRIMITIVES, "tug-filter-field"]);
  const of = (file: string) => sites.filter((s) => s.file.endsWith(file)).map((s) => [s.kind, s.targets]);

  test("a library slot by attribute is read as its class", () => {
    expect(slotsAsClasses('.a > [data-slot="tug-filter-field"]:hover')).toBe(".a > .tug-filter-field:hover");
    expect(of("cards-card.css")).toEqual([["reach", ["tug-filter-field"]]]);
    expect(of("rail.css")).toEqual([["placement", ["tug-filter-field"]]]);
  });

  test("a CodeMirror class is reach into the editor kit", () => {
    expect(of("prompt-entry.css")).toEqual([["reach", [CODEMIRROR_TARGET]]]);
  });

  test("a bare library element as the subject is reach; a feature's own class is not counted", () => {
    expect(subjectElement('.a button[data-x="y"]::after')).toBe("button");
    expect(subjectElement(".a button .b")).toBeNull();
    expect(subjectElement(".a buttons")).toBeNull();
    expect(of("route.css")).toEqual([
      ["reach", ["<button>"]],
      ["reach", ["<input>"]],
    ]);
  });

  test("the deck's global stylesheets are feature stylesheets", () => {
    expect(of("chrome.css")).toEqual([["reach", ["tug-pane"]]]);
  });
});

describe("libraryReachSites", () => {
  const sheets = [
    { path: `${TW}/tug-list-row.css`, source: ".tug-list-row { display: flex }\n.tug-list-row-title { color: red }" },
    { path: `${TW}/tug-label.css`, source: ".tug-label { display: inline }" },
    { path: `${TW}/internal/tug-button.css`, source: ".tug-button { display: inline-flex }" },
    {
      path: `${TW}/tug-session-row.css`,
      source: [
        // Restyles a public primitive's part: counted.
        ".tug-session-row .tug-list-row-title { color: blue }",
        // Places the list row it holds: placement.
        ".tug-session-row > .tug-list-row { flex: 1 }",
        // Its own parts: composition.
        ".tug-session-row-name { color: green }",
        // An internal primitive is a part the library composes.
        ".tug-session-row .tug-button { color: green }",
        // A class the row's own module writes is its own.
        ".tug-session-row .tug-label-row-mark { color: green }",
      ].join("\n"),
    },
  ];
  const sources = new Map([[`${TW}/tug-session-row.tsx`, 'className="tug-label-row-mark"']]);
  const sites = libraryReachSites(
    sheets,
    sources,
    ["tug-list-row", "tug-label", "tug-button", "tug-session-row"],
    ["tug-list-row", "tug-label", "tug-session-row"],
  );

  test("a library stylesheet restyling another public primitive is counted, and nothing else", () => {
    expect(sites.map((s) => [s.file.split("/").pop(), s.selector, s.targets])).toEqual([
      ["tug-session-row.css", ".tug-session-row .tug-list-row-title", ["tug-list-row"]],
    ]);
  });

  test("a stylesheet belongs to the primitive it is named for, or its split directory", () => {
    expect(ownerOf(`${TW}/tug-session-row.css`)).toBe("tug-session-row");
    expect(ownerOf(`${TW}/internal/tug-button.css`)).toBe("tug-button");
    expect(ownerOf(`${TW}/tug-sheet/sheet-parts.css`)).toBe("tug-sheet");
    expect(ownerOf(`${TW}/editor-kit/wave-caret.css`)).toBeNull();
    expect(ownerOf(`${TW}/document-find.css`)).toBeNull();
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

describe("featureBareNames over real shapes", () => {
  const CHROME = "tugdeck/src/components/chrome";
  const sheets = [
    { path: `${TW}/internal/tug-button.css`, source: ".tug-petals > .petal { opacity: 0; }" },
    { path: `${CHROME}/pane-tab-bar.css`, source: ".tab[data-active=\"true\"] .pane-tab-close { color: red; }" },
    { path: `${TW}/cards/pdf-text-layer.css`, source: ".textLayer .highlight.selected { color: red; }" },
  ];
  const sources = new Map([
    // The library writes a bare name: it is the library's, wherever a feature copies it.
    [`${TW}/internal/tug-button.tsx`, '<span className="petal" />'],
    [`${TW}/cards/gallery-scale-timing.tsx`, '<span className="petal" /><div className="pole" />'],
    [`${CHROME}/pane-tab-bar.tsx`, '<div className={cn("tab", active && "pane-tab-active")} data-slot="notice" />'],
    // A prop named `slot` hands a fragment on; only `data-slot` is a slot.
    [`${CHROME}/arcs-card.tsx`, '<SectionTitle slot="arcs" /> type ResizeSlot = "keep";'],
    // A data object's `class:` key is no class.
    [`${CHROME}/opening-placement.ts`, 'const s = { class: "empty" as const };'],
    // A shadow root's names are its own.
    [`${CHROME}/error-overlay.ts`, 'host.attachShadow({ mode: "open" }); el.className = "backdrop";'],
    [`${CHROME}/pane-tab-bar.test.tsx`, 'q(".only-in-a-test")'],
  ]);
  const names = featureBareNames(sheets, sources);
  const of = (kind: string) => names.filter((n) => n.kind === kind).map((n) => n.name);

  test("a one-segment class a feature styles or writes is counted, the library's and a foreign renderer's are not", () => {
    expect(of("class")).toEqual(["pole", "tab"]);
    expect(Object.keys(FOREIGN_BARE_NAMES)).toContain("textLayer");
  });

  test("a one-segment data-slot value is counted, a prop named slot is not", () => {
    expect(of("slot")).toEqual(["notice"]);
  });

  test("each name carries its sites, stylesheets first", () => {
    expect(names.find((n) => n.name === "tab")?.sites).toEqual([
      { file: `${CHROME}/pane-tab-bar.css`, line: 1 },
      { file: `${CHROME}/pane-tab-bar.tsx`, line: 1 },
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
