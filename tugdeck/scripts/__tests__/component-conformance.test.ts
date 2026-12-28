import fs from "fs";
import path from "path";

import { describe, expect, test } from "bun:test";

import {
  allowlistBaseline,
  baselineStaleness,
  bornClean,
  checkTopLevelPlace,
  heldCovers,
  LIBRARY_MACHINERY,
  LOOK_WORDS,
  machineryStaleness,
  patternWinner,
  reachesPrimitive,
  uncoveredFloor,
  kitDoorFloor,
  kitDoorReaches,
  checkApiType,
  checkCallbacks,
  checkPressCallbacks,
  checkUsageModel,
  checkConsumerCss,
  checkFeatureBare,
  checkFeaturePrefix,
  checkNewPrimitiveTests,
  coversOf,
  primitiveOf,
  uncoveredPrimitives,
  checkPartsStore,
  checkRawControls,
  checkDelegateMethods,
  checkHandleName,
  checkStateKey,
  checkPartProps,
  checkAttributeNames,
  checkFile,
  checkGuide,
  checkGallery,
  showsOf,
  checkInternalImport,
  checkPrefixPlacement,
  checkPrimitiveStore,
  checkRootOrder,
  checkStructure,
  checkSplitDoor,
  checkTier,
  checkTree,
  inLibrary,
  isKitModule,
  checkVocabulary,
  checkVocabularyWinners,
  delegateNoun,
  componentName,
  importSpecifiers,
  isDomainStore,
  isPrimitive,
  isPrimitiveModule,
  leadingDocblock,
  ownParts,
  ratchet,
  resolveSpecifier,
  restSpreadTags,
  withPropsModule,
} from "../component-conformance";
import type { BareName, PrefixName, ReachSite } from "../component-reach";
import type { TokenSite } from "../component-tokens";

const TW = "tugdeck/src/components/tugways";

describe("importSpecifiers", () => {
  test("reads named, multi-line, side-effect, type and re-export imports", () => {
    const source = [
      'import React from "react";',
      "import {",
      "  a,",
      "  b,",
      '} from "./internal/scroller-context";',
      'import "./tug-pane.css";',
      'import type { X } from "@/lib/x";',
      'export { y } from "../y";',
      'const s = "import z from \\"nope\\"";',
    ].join("\n");
    expect(importSpecifiers(source)).toEqual([
      "react",
      "./internal/scroller-context",
      "./tug-pane.css",
      "@/lib/x",
      "../y",
    ]);
  });
});

describe("resolveSpecifier", () => {
  test("resolves relative and alias specifiers and ignores packages", () => {
    expect(resolveSpecifier(`${TW}/tug-bulletin.tsx`, "../../lib/page-zoom-store")).toBe(
      "tugdeck/src/lib/page-zoom-store",
    );
    expect(resolveSpecifier(`${TW}/cards/x.tsx`, "@/components/tugways/internal/tug-button")).toBe(
      `${TW}/internal/tug-button`,
    );
    expect(resolveSpecifier(`${TW}/x.tsx`, "./y.tsx")).toBe(`${TW}/y`);
    expect(resolveSpecifier(`${TW}/x.tsx`, "react")).toBeNull();
  });
});

describe("T01 internal-import", () => {
  const reach = 'import { TugButton } from "./internal/tug-button";';

  test("feature code that reaches into internal/ fails, by resolved path", () => {
    expect(checkInternalImport(`${TW}/session-masthead.tsx`, reach)).toEqual([
      { rule: "T01", path: `${TW}/session-masthead.tsx`, detail: `${TW}/internal/tug-button` },
    ]);
    const viaAlias = 'import { X } from "@/components/tugways/internal/scroller-context";';
    expect(checkInternalImport("tugdeck/src/components/overview/overview-card.tsx", viaAlias)).toHaveLength(1);
  });

  test("a public import passes, and primitives and the exempt set are not read", () => {
    expect(checkInternalImport(`${TW}/session-masthead.tsx`, 'import { TugIconButton } from "./tug-icon-button";')).toEqual([]);
    expect(checkInternalImport(`${TW}/tug-icon-button.tsx`, reach)).toEqual([]);
    expect(checkInternalImport(`${TW}/internal/list-view-window.ts`, reach)).toEqual([]);
    expect(checkInternalImport(`${TW}/cards/gallery-buttons.tsx`, 'import "../internal/tug-button";')).toEqual([]);
    expect(checkInternalImport("tugdeck/src/mockups/mockup-x.tsx", 'import "@/components/tugways/internal/tug-button";')).toEqual([]);
    expect(checkInternalImport(`${TW}/__tests__/x.test.tsx`, 'import "../internal/tug-button";')).toEqual([]);
  });

  test("a primitive's own module reads as the primitive; a feature directory does not", () => {
    const up = 'import { suppressButtonFocusShift } from "../internal/safari-focus-shift";';
    expect(isPrimitiveModule(`${TW}/tug-sheet/sheet-content.tsx`)).toBe(true);
    expect(isPrimitiveModule(`${TW}/tug-sheet/sheet-motion.ts`)).toBe(true);
    expect(isPrimitiveModule(`${TW}/tug-sheet/sheet-motion.test.ts`)).toBe(false);
    expect(isPrimitiveModule(`${TW}/tug-sheet/__tests__/x.ts`)).toBe(false);
    expect(isPrimitiveModule(`${TW}/cycle-surface/cycle-map.tsx`)).toBe(false);
    expect(isPrimitiveModule(`${TW}/tug-sheet.tsx`)).toBe(false);
    expect(checkInternalImport(`${TW}/tug-sheet/sheet-content.tsx`, up)).toEqual([]);
    expect(checkInternalImport(`${TW}/cycle-surface/cycle-map.tsx`, up)).toHaveLength(1);
  });
});

describe("T02 primitive-store", () => {
  test("an environment store passes: page-zoom-store", () => {
    expect(checkPrimitiveStore(`${TW}/tug-sheet.tsx`, 'import { pageZoomStore } from "@/lib/page-zoom-store";')).toEqual([]);
    expect(isDomainStore("tugdeck/src/lib/tug-dev-log-store/tug-dev-log-store")).toBe(false);
    expect(isDomainStore("tugdeck/src/lib/property-store")).toBe(false);
    expect(isDomainStore("tugdeck/src/lib/card-modal-hold-store")).toBe(false);
  });

  test("a domain store fails: card-title-store", () => {
    expect(checkPrimitiveStore(`${TW}/tug-tab-bar.tsx`, 'import { cardTitleStore } from "../../lib/card-title-store";')).toEqual([
      { rule: "T02", path: `${TW}/tug-tab-bar.tsx`, detail: "tugdeck/src/lib/card-title-store" },
    ]);
    expect(isDomainStore("tugdeck/src/lib/deck-store-registry")).toBe(true);
    expect(isDomainStore("tugdeck/src/lib/connection-singleton")).toBe(true);
    expect(isDomainStore("tugdeck/src/lib/code-session-store/hooks/use-session-fields")).toBe(true);
    expect(isDomainStore("tugdeck/src/lib/markdown/parse")).toBe(false);
  });

  test("every primitive, library hook and top-level module is read; feature code is not", () => {
    const store = 'import { cardTitleStore } from "@/lib/card-title-store";';
    for (const file of [
      `${TW}/focus-manager.ts`,
      `${TW}/use-card-title.ts`,
      `${TW}/hooks/use-card-data.ts`,
      `${TW}/internal/tug-button.tsx`,
    ]) {
      expect(checkPrimitiveStore(file, store)).toEqual([{ rule: "T02", path: file, detail: "tugdeck/src/lib/card-title-store" }]);
    }
    expect(checkPrimitiveStore(`${TW}/cards/session-card.tsx`, store)).toEqual([]);
    expect(checkPrimitiveStore(`${TW}/hooks/__tests__/use-card-data.test.ts`, store)).toEqual([]);
  });

  test("a primitive or hook importing a feature directory fails T02", () => {
    const feature = 'import { FindWrapOverlay } from "@/components/tugways/chrome/find-wrap-overlay";\nimport { X } from "../chrome/tug-pane";';
    expect(checkPrimitiveStore(`${TW}/tug-find-bar.tsx`, feature).map((v) => v.detail)).toEqual([
      "tugdeck/src/components/tugways/chrome/find-wrap-overlay",
      "tugdeck/src/components/chrome/tug-pane",
    ]);
    expect(checkPrimitiveStore(`${TW}/use-pane-scrim.ts`, feature)).toHaveLength(2);
  });

  test("a top-level module's feature reach is T04's, not T02's", () => {
    const feature = 'import { SessionCitation } from "@/components/tugways/cards/session-identity";';
    expect(checkPrimitiveStore(`${TW}/annotation-scope.tsx`, feature)).toEqual([]);
    expect(checkTier(`${TW}/annotation-scope.tsx`, feature)).toHaveLength(1);
  });

  test("a feature module a primitive's part imports is charged to the primitive", () => {
    const sources = new Map([
      [`${TW}/tug-x.tsx`, 'import { Content } from "./tug-x/content";'],
      [`${TW}/tug-x/content.tsx`, 'import { paneCanvasOf } from "@/components/chrome/space-layer";'],
    ]);
    expect(checkPartsStore(`${TW}/tug-x.tsx`, sources)).toEqual([
      { rule: "T02", path: `${TW}/tug-x.tsx`, detail: "tugdeck/src/components/chrome/space-layer" },
    ]);
  });
});

describe("T03 prefix-placement", () => {
  test("a tug- file outside the primitive tier fails", () => {
    expect(checkPrefixPlacement(`${TW}/cards/tug-attachment-preview.tsx`)).toHaveLength(1);
  });

  test("primitives, unprefixed files and tests pass", () => {
    expect(checkPrefixPlacement(`${TW}/tug-badge.tsx`)).toEqual([]);
    expect(checkPrefixPlacement(`${TW}/internal/tug-button.tsx`)).toEqual([]);
    expect(checkPrefixPlacement(`${TW}/cards/attachment-preview.tsx`)).toEqual([]);
    expect(checkPrefixPlacement(`${TW}/__tests__/tug-bulletin-relay.test.tsx`)).toEqual([]);
  });
});

describe("T05 split-door", () => {
  const LIST = "tugdeck/src/components/tugways/tug-list-view";
  const OVERVIEW = "tugdeck/src/components/overview/overview-window.ts";

  test("a consumer outside the directory that imports a part is flagged", () => {
    const v = checkSplitDoor(OVERVIEW, `import { computeWindow } from "@/components/tugways/tug-list-view/list-view-window";`);
    expect(v.map((x) => x.rule)).toEqual(["T05"]);
    expect(v[0].detail).toContain(`${LIST}/list-view-window`);
  });

  test("a consumer that imports the entry passes", () => {
    expect(checkSplitDoor(OVERVIEW, `import { computeWindow } from "@/components/tugways/tug-list-view";`)).toEqual([]);
  });

  test("the entry and the directory's own modules read the parts freely", () => {
    expect(checkSplitDoor(`${LIST}.tsx`, `import { useListViewWindow } from "./tug-list-view/use-window";`)).toEqual([]);
    expect(checkSplitDoor(`${LIST}/use-window.ts`, `import { computeWindow } from "./list-view-window";`)).toEqual([]);
  });

  test("a part of another split directory is outside this one", () => {
    const v = checkSplitDoor(
      "tugdeck/src/components/tugways/tug-text-card-editor/file-drop.ts",
      `import { padInsert } from "../tug-text-editor/smart-insert";`,
    );
    expect(v.map((x) => x.rule)).toEqual(["T05"]);
  });

  test("tests read a part to test it", () => {
    const src = `import { computeWindow } from "../tug-list-view/list-view-window";`;
    expect(checkSplitDoor("tugdeck/src/components/tugways/__tests__/window.test.ts", src)).toEqual([]);
    expect(checkSplitDoor("tugdeck/src/components/tugways/window.test.ts", src)).toEqual([]);
  });
});

describe("T04 tier", () => {
  const FEATURE = [
    'import { SessionCitation } from "@/components/tugways/cards/session-identity";',
    'import { x } from "./blocks/diff-summary-badges";',
    'import { y } from "../chrome/tug-pane";',
  ].join("\n");

  test("a top-level module importing a feature directory fails, whatever its name", () => {
    expect(checkTier(`${TW}/annotation-scope.tsx`, FEATURE).map((v) => `${v.rule} ${v.detail.split(";")[0]}`)).toEqual([
      "T04 annotation-scope.tsx imports tugdeck/src/components/tugways/cards/session-identity",
      "T04 annotation-scope.tsx imports tugdeck/src/components/tugways/blocks/diff-summary-badges",
      "T04 annotation-scope.tsx imports tugdeck/src/components/chrome/tug-pane",
    ]);
    expect(checkTier(`${TW}/tug-vocabulary.ts`, FEATURE)).toHaveLength(3);
  });

  test("a top-level module importing only library code passes, whatever its name", () => {
    const source = 'import { TugTooltip } from "./tug-tooltip";\nimport { parse } from "@/lib/markdown/parse";';
    expect(checkTier(`${TW}/find-wrap-overlay.tsx`, source)).toEqual([]);
  });

  test("a store is T02's, not T04's", () => {
    expect(checkTier(`${TW}/focus-manager.ts`, 'import { getCardDeck } from "@/lib/deck-store-registry";')).toEqual([]);
  });

  test("primitives, hooks, tests and nested files are not read", () => {
    expect(checkTier(`${TW}/tug-badge.tsx`, FEATURE)).toEqual([]);
    expect(checkTier(`${TW}/use-responder.tsx`, FEATURE)).toEqual([]);
    expect(checkTier(`${TW}/tug-pane-bulletin.test.ts`, FEATURE)).toEqual([]);
    expect(checkTier(`${TW}/cards/session-masthead.tsx`, FEATURE)).toEqual([]);
    expect(checkTier(`${TW}/theme-pairings.css`, FEATURE)).toEqual([]);
  });

  test("an allowlist entry for it is refused", () => {
    const violations = checkTier(`${TW}/annotation-scope.tsx`, FEATURE);
    expect(ratchet(violations, { T04: { [`${TW}/annotation-scope.tsx`]: { count: 1, reason: "reason" } } })).toEqual([
      `T04 ${TW}/annotation-scope.tsx: the tier rule takes no allowlist; move the file instead`,
    ]);
  });
});

describe("the editor kit", () => {
  const KIT = `${TW}/editor-kit`;
  const STORE = 'import { arcCitationStore } from "@/lib/arc-citation-store";';
  const FEATURE = 'import { SessionCitation } from "@/components/tugways/cards/session-identity";';

  test("a kit module is library code, and a kit test is not a module", () => {
    expect(isKitModule(`${KIT}/clipboard-filters.ts`)).toBe(true);
    expect(isKitModule(`${KIT}/clipboard-filters.test.ts`)).toBe(false);
    expect(isKitModule(`${KIT}/wave-caret.css`)).toBe(false);
    expect(isKitModule(`${TW}/tug-text-editor/clipboard-filters.ts`)).toBe(false);
    expect(inLibrary(`${KIT}/clipboard-filters.ts`)).toBe(true);
    expect(inLibrary(`${KIT}/wave-caret.css`)).toBe(true);
  });

  test("a store a kit module reaches is T02's", () => {
    expect(checkPrimitiveStore(`${KIT}/atom-decoration.ts`, STORE)).toEqual([
      { rule: "T02", path: `${KIT}/atom-decoration.ts`, detail: "tugdeck/src/lib/arc-citation-store" },
    ]);
  });

  test("a feature a kit module reaches is T04's, not T02's", () => {
    expect(checkPrimitiveStore(`${KIT}/atom-decoration.ts`, FEATURE)).toEqual([]);
    expect(checkTier(`${KIT}/atom-decoration.ts`, FEATURE).map((v) => v.rule)).toEqual(["T04"]);
  });

  test("a kit module has no door, so importing one is not T05", () => {
    const src = 'import { clipboardFilters } from "@/components/tugways/editor-kit/clipboard-filters";';
    expect(checkSplitDoor(`${TW}/cards/prompt-entry.tsx`, src)).toEqual([]);
    expect(checkSplitDoor("tugdeck/src/lib/arc-atom.ts", src)).toEqual([]);
  });
});

describe("V01 vocabulary", () => {
  test("a local size or density union fails", () => {
    expect(checkVocabulary(`${TW}/tug-x.tsx`, 'export type TugXSize = "sm" | "md" | "lg";')).toHaveLength(1);
    expect(checkVocabulary(`${TW}/tug-x.tsx`, 'export type TugXDensity =\n  | "cozy"\n  | "compact";')).toHaveLength(1);
    expect(checkVocabulary(`${TW}/tug-x.tsx`, 'interface P {\n  size?: "sm" | "md";\n}')).toHaveLength(1);
  });

  test("a removed spelling on a props interface fails", () => {
    const source = 'export interface TugXProps {\n  /** The label. */\n  ariaLabel?: string;\n  visible: boolean;\n}';
    expect(checkVocabulary(`${TW}/tug-x.tsx`, source).map((v) => v.detail)).toEqual([
      "a props interface declares `ariaLabel`",
      "a props interface declares `visible`",
    ]);
  });

  test("the shared vocabulary, a type scale, an object field and non-primitives pass", () => {
    expect(checkVocabulary(`${TW}/tug-x.tsx`, 'export type TugXSize = Extract<TugSize, "sm" | "md">;')).toEqual([]);
    expect(checkVocabulary(`${TW}/tug-x.tsx`, 'export type TugXSize = "3xs" | "sm" | "md";')).toEqual([]);
    expect(checkVocabulary(`${TW}/tug-x.tsx`, 'export interface TugXConfirmation {\n  ariaLabel?: string;\n}')).toEqual([]);
    expect(checkVocabulary(`${TW}/tug-x.tsx`, 'export interface TugXProps {\n  onOpen?: (e: { visible: boolean }) => void;\n}')).toEqual([]);
    expect(checkVocabulary(`${TW}/cards/x.tsx`, 'export type XSize = "sm" | "md";')).toEqual([]);
  });
});

/** A primitive that passes every structural rule. */
const CONFORMING = [
  "/**",
  " * tug-x — a conforming primitive.",
  " *",
  " * Laws: [L19] component authoring guide",
  " */",
  'import { cn } from "@/lib/utils";',
  "export interface TugXProps extends React.ComponentPropsWithoutRef<\"div\"> {",
  "  size?: TugXSize;",
  "}",
  "export const TugX = React.forwardRef<HTMLDivElement, TugXProps>(function TugX(",
  "  { className, ...rest },",
  "  ref,",
  ") {",
  '  return <div ref={ref} data-slot="tug-x" className={cn("tug-x", className)} {...rest} />;',
  "});",
].join("\n");

describe("structure C01–C09", () => {
  const rulesOf = (file: string, source: string) => checkStructure(file, source).map((v) => v.rule);

  test("names and the leading docblock are read from the file", () => {
    expect(componentName(`${TW}/tug-combo-box.tsx`)).toBe("TugComboBox");
    expect(leadingDocblock("/** a */\nconst b = 1;")).toBe("/** a */");
    expect(leadingDocblock("const b = 1;\n/** a */")).toBe("");
  });

  test("a conforming primitive passes, and non-primitives are not read", () => {
    expect(checkStructure(`${TW}/tug-x.tsx`, CONFORMING)).toEqual([]);
    expect(checkStructure(`${TW}/cards/x.tsx`, "const x = 1;")).toEqual([]);
  });

  test("a module that exports no component named for its file is held to its docblock alone", () => {
    const f = `${TW}/tug-x.tsx`;
    const doc = "/**\n * tug-x — helpers.\n *\n * Laws: [L19] component authoring guide\n */\n";
    expect(rulesOf(f, `${doc}export function roleStyle(): string { return ""; }`)).toEqual([]);
    expect(rulesOf(f, `${doc}export const TugX = React.createContext<number>(0);`)).toEqual([]);
    expect(rulesOf(f, "export function roleStyle(): string { return \"\"; }")).toEqual(["C07"]);
    expect(rulesOf(f, `${doc}export function TugX(): React.ReactElement { return <div />; }`)).toEqual([
      "C01",
      "C03",
      "C04",
      "C06",
    ]);
  });

  test("an alternate data-slot spelling passes", () => {
    const viaProp = CONFORMING.replace('data-slot="tug-x"', 'data-slot={dataSlot ?? "tug-x"}');
    expect(rulesOf(`${TW}/tug-x.tsx`, viaProp)).toEqual([]);
    const viaDefault = CONFORMING.replace('data-slot="tug-x"', "data-slot={slot}") + '\nconst { "data-slot": slot = "tug-x" } = props;';
    expect(rulesOf(`${TW}/tug-x.tsx`, viaDefault)).toEqual([]);
  });

  test("each missing piece fails its own rule", () => {
    const f = `${TW}/tug-x.tsx`;
    expect(rulesOf(f, CONFORMING.replace("export interface TugXProps", "interface TugXProps"))).toEqual(["C01"]);
    expect(rulesOf(f, CONFORMING.replace(' extends React.ComponentPropsWithoutRef<"div">', ""))).toEqual(["C02"]);
    const noElement = CONFORMING.replace(
      'export interface TugXProps extends React.ComponentPropsWithoutRef<"div">',
      "/**\n * Holds state for its parts.\n *\n * @no-element\n */\nexport interface TugXProps",
    )
      .replace(' data-slot="tug-x"', "")
      .replace('cn("tug-x", className)', "className");
    expect(rulesOf(f, noElement)).toEqual([]);
    expect(rulesOf(f, noElement.replace("React.forwardRef", "React.memo"))).toEqual([]);
    expect(rulesOf(f, noElement.replace(" {...rest}", ""))).toEqual(["C06"]);
    const elsewhere = CONFORMING.replace(' extends React.ComponentPropsWithoutRef<"div">', "") + "\n/** @no-element */\ninterface Other {}";
    expect(rulesOf(f, elsewhere)).toEqual(["C02"]);
    const union = CONFORMING.replace(
      "export interface TugXProps",
      "export type TugXProps = (TugXOneProps | TugXTwoProps) & TugXSharedProps;\nexport interface TugXSharedProps",
    );
    expect(rulesOf(f, union)).toEqual([]);
    expect(rulesOf(f, union.replace(' extends React.ComponentPropsWithoutRef<"div">', ""))).toEqual(["C02"]);
    expect(rulesOf(f, CONFORMING.replace("React.forwardRef", "React.memo"))).toEqual(["C03"]);
    const named = CONFORMING.replace("React.forwardRef", "React.memo").replace(' data-slot="tug-x"', "") +
      '\n// forwardRef, {...rest}\n/** data-slot="tug-x" */';
    expect(rulesOf(f, named)).toEqual(["C03", "C04"]);
    expect(rulesOf(f, CONFORMING.replace('data-slot="tug-x"', 'data-slot="tug-y"'))).toEqual(["C04"]);
    expect(rulesOf(f, CONFORMING.replace('cn("tug-x", className)', "className").replace('import { cn } from "@/lib/utils";', ""))).toEqual(["C05"]);
    expect(rulesOf(f, CONFORMING.replace(" {...rest}", ""))).toEqual(["C06"]);
    expect(rulesOf(f, CONFORMING.replace("[L19]", "[L06]"))).toEqual([]);
    expect(rulesOf(f, CONFORMING.replace("/**\n", "/*\n"))).toEqual(["C07"]);
  });

  test("each piece passes only where the guide puts it", () => {
    const f = `${TW}/tug-x.tsx`;
    // C02: the props extend native props, not a local shape.
    expect(rulesOf(f, CONFORMING.replace('React.ComponentPropsWithoutRef<"div">', "Local"))).toEqual(["C02"]);
    expect(rulesOf(f, CONFORMING.replace('React.ComponentPropsWithoutRef<"div">', "TugYProps"))).toEqual([]);
    const lucide = CONFORMING.replace('React.ComponentPropsWithoutRef<"div">', 'Omit<LucideProps, "name">').replace(
      'import { cn } from "@/lib/utils";',
      'import { cn } from "@/lib/utils";\nimport { type LucideProps } from "lucide-react";',
    );
    expect(rulesOf(f, lucide)).toEqual([]);
    // C03: the exported binding is the forwardRef component, or a cast of one.
    const elsewhere = CONFORMING.replace("React.forwardRef", "React.memo") + "\nconst Other = React.forwardRef(() => null);";
    expect(rulesOf(f, elsewhere)).toEqual(["C03"]);
    const cast = CONFORMING.replace("export const TugX = React.forwardRef", "const TugXInner = React.forwardRef") +
      "\nexport const TugX = TugXInner as unknown as typeof TugXInner;";
    expect(rulesOf(f, cast)).toEqual([]);
    // C04: the slot is an element's attribute, not text in a selector.
    const selector = CONFORMING.replace(' data-slot="tug-x"', "") + "\nconst sel = '[data-slot=\"tug-x\"]';";
    expect(rulesOf(f, selector)).toEqual(["C04"]);
    // C05: the element that carries the slot composes its class with cn().
    const elsewhereCn = CONFORMING.replace('className={cn("tug-x", className)}', "className={className}") + '\nconst other = cn("a");';
    expect(rulesOf(f, elsewhereCn)).toEqual(["C05"]);
    const childCn = CONFORMING.replace(
      'className={cn("tug-x", className)} {...rest} />',
      'className={className} {...rest}><span className={cn("a")} /></div>',
    );
    expect(rulesOf(f, childCn)).toEqual(["C05"]);
    const viaName = CONFORMING.replace('className={cn("tug-x", className)}', "className={classes}") +
      '\nconst classes = unstyled ? className : cn("tug-x", className);';
    expect(rulesOf(f, viaName)).toEqual([]);
    const viaBuilder = CONFORMING.replace('className={cn("tug-x", className)}', "className={build(className)}") +
      '\nfunction build(c?: string): string {\n  return cn("tug-x", c);\n}';
    expect(rulesOf(f, viaBuilder)).toEqual([]);
    // C06: `{...rest}` is spread on an element, not into an object.
    expect(rulesOf(f, CONFORMING.replace(" {...rest}", "") + "\nconst p = { ...rest };")).toEqual(["C06"]);
  });

  test("history in the leading docblock fails C08", () => {
    const f = `${TW}/tug-x.tsx`;
    for (const marker of ["Phase 3", "Spec S04", "[tugplan-x D16]", "A2.4", "`1a2b3c4d5`"]) {
      expect(rulesOf(f, CONFORMING.replace("a conforming primitive.", `a conforming primitive. ${marker}`))).toEqual(["C08"]);
    }
    expect(rulesOf(f, CONFORMING + "\n/** Spec S04, after the docblock. */")).toEqual([]);
  });

  test("a named appearance setter in useState fails C09", () => {
    const held = CONFORMING + "\nconst [activeIndex, setActiveIndex] = useState(0);";
    expect(rulesOf(`${TW}/tug-combo-box.tsx`, held.replaceAll("tug-x", "tug-combo-box").replaceAll("TugX", "TugComboBox"))).toEqual(["C09"]);
    expect(rulesOf(`${TW}/tug-x.tsx`, held)).toEqual([]);
  });
});

describe("L11 callbacks", () => {
  test("a command callback on an exported props interface fails", () => {
    const source = "export interface TugXProps {\n  onClose?: () => void;\n  onSettle?: (v: string) => void;\n}";
    expect(checkCallbacks(`${TW}/tug-x.tsx`, source).map((v) => v.detail)).toEqual([
      "a props interface declares `onClose`",
      "a props interface declares `onSettle`",
    ]);
  });

  test("a private press's onClick passes, by the chain law", () => {
    const source = "export interface TugXProps {\n  onClick?: () => void;\n}";
    expect(checkCallbacks(`${TW}/tug-x.tsx`, source)).toEqual([]);
  });

  test("an Omit, a mirror callback, a private interface and non-primitives pass", () => {
    const omitted = 'export interface TugXProps extends Omit<React.ComponentPropsWithoutRef<"button">, "onClick"> {\n  onOpenChange?: (open: boolean) => void;\n}';
    expect(checkCallbacks(`${TW}/tug-x.tsx`, omitted)).toEqual([]);
    expect(checkCallbacks(`${TW}/tug-x.tsx`, "interface RowProps {\n  onClick: () => void;\n}")).toEqual([]);
    expect(checkCallbacks(`${TW}/cards/x.tsx`, "export interface XProps {\n  onClick: () => void;\n}")).toEqual([]);
  });
});

describe("M01 usage model", () => {
  const SRC_FILE = "tugdeck/src/components/tugways/cards/x.tsx";

  test("each replaced spelling fails, named with its line", () => {
    const source = [
      'import { presentAlertSheetChoice } from "../tug-alert-sheet";',
      'import { TugRadioGroup, TugRadioItem } from "../tug-radio-group";',
      "let api: TugPaneBulletinApi;",
      'bulletin.success("Saved");',
      "bulletin . caution(text);",
    ].join("\n");
    expect(checkUsageModel(SRC_FILE, source).map((v) => v.detail.split(";")[0])).toEqual([
      "`presentAlertSheetChoice` at line 1",
      "`TugRadioItem` at line 2",
      "`TugPaneBulletinApi` at line 3",
      "`bulletin.success` at line 4",
      "`bulletin . caution` at line 5",
    ]);
  });

  test("the one models, comments and files outside the source tree pass", () => {
    const source = [
      "// a TugRadioItem used to be a child; presentAlertSheet was a free function",
      "/* bulletin.success( once raised a notice */",
      'bulletin("Saved", { tone: "success" });',
      "const raise = useTugPaneBulletin();",
      'raise("Copied", { tone: "success" });',
      "const { ask } = useTugConfirm();",
      'items.push({ value: "a", label: "Alpha" });',
    ].join("\n");
    expect(checkUsageModel(SRC_FILE, source)).toEqual([]);
    expect(checkUsageModel("tugdeck/scripts/x.ts", "TugRadioItem")).toEqual([]);
  });

  test("a bulletin primitive's exported interface may not declare a tone method", () => {
    const methods = "export interface TugPaneBulletinX {\n  success(message: string): string;\n  dismiss(id: string): void;\n}";
    expect(checkUsageModel(`${TW}/tug-pane-bulletin.tsx`, methods).map((v) => v.detail)).toEqual([
      "an exported interface declares the tone method `success`; tone is an option",
    ]);
    const options = "export interface PaneBulletinOptions {\n  tone?: BulletinTone;\n  sticky?: boolean;\n}";
    expect(checkUsageModel(`${TW}/tug-pane-bulletin.tsx`, options)).toEqual([]);
    expect(checkUsageModel(`${TW}/tug-badge.tsx`, methods)).toEqual([]);
  });

  test("a feature file may not import the handles the ask door is built from", () => {
    const source = [
      'import { TugAlertProvider, useTugAlert } from "../tug-alert";',
      "import {",
      "  TugConfirmPopover,",
      "  type TugConfirmPopoverHandle,",
      '} from "../tug-confirm-popover";',
      'import type { TugAlertHandle } from "@/components/tugways/tug-alert";',
      "// useOptionalTugAlert is not imported, only named",
    ].join("\n");
    expect(checkUsageModel(SRC_FILE, source).map((v) => v.detail.split(";")[0])).toEqual([
      "imports `useTugAlert` at line 1",
      "imports `TugConfirmPopoverHandle` at line 2",
      "imports `TugAlertHandle` at line 6",
    ]);
    // The library, its tests and the gallery build the door, so they may.
    expect(checkUsageModel(`${TW}/use-tug-confirm.tsx`, source)).toEqual([]);
    expect(checkUsageModel(`${TW}/__tests__/tug-alert.test.tsx`, source)).toEqual([]);
    expect(checkUsageModel(`${TW}/cards/gallery-alert.tsx`, source)).toEqual([]);
    expect(checkUsageModel(SRC_FILE, 'import { useTugConfirm } from "../use-tug-confirm";')).toEqual([]);
  });

  test("takes no allowlist", () => {
    const v = checkUsageModel(SRC_FILE, "TugRadioItem");
    expect(ratchet(v, { M01: { [SRC_FILE]: { count: 1, reason: "reason" } } })).toEqual([
      `M01 ${SRC_FILE}: a removed usage-model spelling takes no allowlist; move the caller to the one model`,
    ]);
  });
});

describe("M02 api type", () => {
  test("an exported …Api type or interface in the library fails", () => {
    const source = "export interface TugPaneBulletinApi {\n  dismiss(id: string): void;\n}\nexport type FooApi = { a(): void };";
    expect(checkApiType(`${TW}/use-x.ts`, source).map((v) => v.detail)).toEqual([
      "exports `TugPaneBulletinApi`",
      "exports `FooApi`",
    ]);
  });

  test("a private type, a feature module and a commented mention pass", () => {
    expect(checkApiType(`${TW}/use-x.ts`, "interface LocalApi {}\n// export type OldApi")).toEqual([]);
    expect(checkApiType(`${TW}/cards/x.ts`, "export type CardApi = {};")).toEqual([]);
  });

  test("takes no allowlist", () => {
    const v = checkApiType(`${TW}/use-x.ts`, "export type FooApi = {};");
    expect(ratchet(v, { M02: { [`${TW}/use-x.ts`]: { count: 1, reason: "reason" } } })).toEqual([
      `M02 ${TW}/use-x.ts: an \`…Api\` type takes no allowlist; return the function or name the values`,
    ]);
  });
});

describe("P01 press callback", () => {
  test("a replaced press name on an exported props interface fails", () => {
    const source = "export interface TugXProps {\n  onOpen?: () => void;\n  onDismiss?: () => void;\n  onActivate?: () => void;\n}";
    expect(checkPressCallbacks(`${TW}/tug-x.tsx`, source).map((v) => v.detail.split(";")[0])).toEqual([
      "a props interface declares `onActivate`",
      "a props interface declares `onOpen`",
      "a props interface declares `onDismiss`",
    ]);
  });

  test("onPress, on<Part>Press, onClick, onOpenChange, private interfaces and features pass", () => {
    const source = "export interface TugXProps {\n  onPress?: () => void;\n  onDismissPress?: () => void;\n  onClick?: () => void;\n  onOpenChange?: (open: boolean) => void;\n}";
    expect(checkPressCallbacks(`${TW}/tug-x.tsx`, source)).toEqual([]);
    expect(checkPressCallbacks(`${TW}/tug-x.tsx`, "interface RowProps {\n  onActivate: (id: string) => void;\n}")).toEqual([]);
    expect(checkPressCallbacks(`${TW}/cards/x.tsx`, "export interface XProps {\n  onOpen: () => void;\n}")).toEqual([]);
  });
});

describe("V02 vocabulary winners", () => {
  test("a removed spelling fails, naming its winner", () => {
    const source = "export interface TugXProps {\n  selectionStyle?: \"check\" | \"radio\";\n  accessory?: React.ReactNode;\n}";
    expect(checkVocabularyWinners(`${TW}/tug-x.tsx`, source).map((v) => v.detail)).toEqual([
      "a props interface declares `selectionStyle` where the vocabulary says `selectedGlyph`",
      "a props interface declares `accessory` where the vocabulary says `trailing`",
    ]);
  });

  test("a spelling whose winner keeps the name fails only in its old type", () => {
    const old = "export interface TugXProps {\n  commitOnEnter?: boolean;\n  columns?: \"equal\" | \"proportional\";\n  position?: \"top-right\" | \"top-left\";\n}";
    expect(checkVocabularyWinners(`${TW}/tug-x.tsx`, old).map((v) => v.detail)).toEqual([
      "a props interface declares `commitOnEnter` where the vocabulary says `commitOnEnter?: TugEnterCommit`",
      "a props interface declares `columns` where the vocabulary says `columns?: number`",
      "a props interface declares `position` where the vocabulary says `placement`",
    ]);
    const won = "export interface TugXProps {\n  commitOnEnter?: TugEnterCommit;\n  columns?: number;\n  position?: Point;\n}";
    expect(checkVocabularyWinners(`${TW}/tug-x.tsx`, won)).toEqual([]);
  });

  test("a file-scoped spelling fails only in its own primitive", () => {
    const source = "export interface TugLabelProps {\n  emphasis?: TugLabelEmphasis;\n}";
    expect(checkVocabularyWinners(`${TW}/tug-label.tsx`, source).map((v) => v.detail)).toEqual([
      "a props interface declares `emphasis` where the vocabulary says `volume`",
    ]);
    expect(checkVocabularyWinners(`${TW}/tug-badge.tsx`, source)).toEqual([]);
    const detail = "export interface TugXProps {\n  detail?: React.ReactNode;\n}";
    expect(checkVocabularyWinners(`${TW}/tug-inline-alert.tsx`, detail).map((v) => v.detail)).toEqual([
      "a props interface declares `detail` where the vocabulary says `description`",
    ]);
    expect(checkVocabularyWinners(`${TW}/tug-step-row.tsx`, detail)).toEqual([]);
  });

  test("a hidden part and a start slot fail under their show and leading winners", () => {
    const source =
      "export interface TugXProps {\n  hideHeader?: boolean;\n  arrow?: boolean;\n  lead?: \"rule\" | \"none\";\n  leadingIcon?: React.ReactNode;\n  trailingIcon?: React.ReactNode;\n}";
    expect(checkVocabularyWinners(`${TW}/tug-x.tsx`, source).map((v) => v.detail)).toEqual([
      "a props interface declares `hideHeader` where the vocabulary says `showHeader`",
      "a props interface declares `arrow` where the vocabulary says `showArrow`",
      "a props interface declares `lead` where the vocabulary says `showRule`",
      "a props interface declares `leadingIcon` where the vocabulary says `leading`",
      "a props interface declares `trailingIcon` where the vocabulary says `trailing`",
    ]);
    const slot = "export interface TugXProps {\n  lead?: React.ReactNode;\n}";
    expect(checkVocabularyWinners(`${TW}/tug-x.tsx`, slot).map((v) => v.detail)).toEqual([
      "a props interface declares `lead` where the vocabulary says `leading`",
    ]);
    const won = "export interface TugXProps {\n  showHeader?: boolean;\n  showArrow?: boolean;\n  showRule?: boolean;\n  leading?: React.ReactNode;\n  trailing?: React.ReactNode;\n}";
    expect(checkVocabularyWinners(`${TW}/tug-x.tsx`, won)).toEqual([]);
  });

  test("a frame word, a condition word and a hidden border fail under variant, state and showBorder", () => {
    const frames: [string, string][] = [
      ["tug-pressable.tsx", "look"],
      ["tug-linear-gauge.tsx", "face"],
      ["tug-modal-panel.tsx", "chrome"],
      ["tug-seal.tsx", "shape"],
      ["tug-popup-list.tsx", "kind"],
      ["tug-slot.tsx", "state"],
    ];
    for (const [file, name] of frames) {
      const source = `export interface TugXProps {\n  ${name}?: "a" | "b";\n}`;
      expect(checkVocabularyWinners(`${TW}/${file}`, source).map((v) => v.detail)).toEqual([
        `a props interface declares \`${name}\` where the vocabulary says \`variant\``,
      ]);
      // A look word is refused on every component; the word stays where it
      // is not the look: `kind` on the state line, `shape` on the progress
      // indicator, `state` on a list row.
      expect(checkVocabularyWinners(`${TW}/tug-x.tsx`, source)).toHaveLength(LOOK_WORDS.includes(name) ? 1 : 0);
    }
    const layout = "export interface TugSlotLayoutProps {\n  states?: Record<string, string>;\n}";
    expect(checkVocabularyWinners(`${TW}/tug-slot-layout.tsx`, layout).map((v) => v.detail)).toEqual([
      "a props interface declares `states` where the vocabulary says `variants`",
    ]);
    const condition = "export interface TugXProps {\n  status?: TugXStatus;\n  borderless?: boolean;\n}";
    expect(checkVocabularyWinners(`${TW}/tug-x.tsx`, condition).map((v) => v.detail)).toEqual([
      "a props interface declares `status` where the vocabulary says `state`",
      "a props interface declares `borderless` where the vocabulary says `showBorder`",
    ]);
    // A `status` that takes a node is a slot, and keeps its name.
    const slot = "export interface TugXProps {\n  status?: React.ReactNode;\n}";
    expect(checkVocabularyWinners(`${TW}/tug-x.tsx`, slot)).toEqual([]);
    const bareSlot = "export interface TugXProps {\n  status?: ReactNode;\n}";
    expect(checkVocabularyWinners(`${TW}/tug-x.tsx`, bareSlot)).toEqual([]);
    const step = "export interface TugXStep {\n  id: string;\n  status: string;\n}";
    expect(checkVocabularyWinners(`${TW}/tug-x.tsx`, step).map((v) => v.detail)).toEqual([
      "`TugXStep` declares `status` where the vocabulary says `state`",
    ]);
    const won = "export interface TugXProps {\n  variant?: \"a\";\n  state?: string;\n  showBorder?: boolean;\n}";
    expect(checkVocabularyWinners(`${TW}/tug-x.tsx`, won)).toEqual([]);
  });

  test("the quiet line's second line fails under detail, and its detail passes", () => {
    const old = "export interface TugQuietLineProps {\n  subject?: React.ReactNode;\n  meta?: React.ReactNode;\n}";
    expect(checkVocabularyWinners(`${TW}/tug-quiet-line.tsx`, old).map((v) => v.detail)).toEqual([
      "a props interface declares `subject` where the vocabulary says `description`",
      "a props interface declares `meta` where the vocabulary says `detail`",
    ]);
    const won = "export interface TugQuietLineProps {\n  description?: React.ReactNode;\n  detail?: React.ReactNode;\n}";
    expect(checkVocabularyWinners(`${TW}/tug-quiet-line.tsx`, won)).toEqual([]);
  });

  test("an inline dialog's options and selectedOption fail under items and value", () => {
    const source =
      "export interface TugXProps {\n  options?: ReadonlyArray<TugXItem>;\n  selectedOption?: string;\n}";
    expect(checkVocabularyWinners(`${TW}/tug-x.tsx`, source).map((v) => v.detail)).toEqual([
      "a props interface declares `options` where the vocabulary says `items`",
      "a props interface declares `selectedOption` where the vocabulary says `value`",
    ]);
    const notChoices = "export interface TugXProps {\n  options?: TugXOpenOptions;\n}";
    expect(checkVocabularyWinners(`${TW}/tug-x.tsx`, notChoices)).toEqual([]);
    const won = "export interface TugXProps {\n  items?: ReadonlyArray<TugXItem>;\n  value?: string;\n}";
    expect(checkVocabularyWinners(`${TW}/tug-x.tsx`, won)).toEqual([]);
  });

  test("an item type's hint, key and Option name fail under description, id and Item", () => {
    const source = [
      "export interface TugXOption {\n  value: string;\n  label: string;\n}",
      "export interface TugXMenuItem {\n  id: string;\n  /** hint: the old name */\n  hint?: string;\n}",
      "export interface TugXStep {\n  key: string;\n  state: TugStepRowState;\n}",
    ].join("\n");
    expect(checkVocabularyWinners(`${TW}/tug-x.tsx`, source).map((v) => v.detail)).toEqual([
      "an item type is named `TugXOption` where the vocabulary says `TugXItem`",
      "`TugXMenuItem` declares `hint` where the vocabulary says `description`",
      "`TugXStep` declares `key` where the vocabulary says `id`",
    ]);
    const won = [
      "export interface TugXItem {\n  value: string;\n  label: string;\n}",
      "export interface TugXMenuItem {\n  id: string;\n  description?: string;\n}",
      "export interface TugXStep {\n  id: string;\n  meta: { key: string };\n}",
    ].join("\n");
    expect(checkVocabularyWinners(`${TW}/tug-x.tsx`, won)).toEqual([]);
    expect(checkVocabularyWinners(`${TW}/cards/x.tsx`, source)).toEqual([]);
  });

  test("a non-primitive and a JSDoc line pass", () => {
    expect(checkVocabularyWinners(`${TW}/cards/x.tsx`, "export interface XProps {\n  accessory?: string;\n}")).toEqual([]);
    const doc = "export interface TugXProps {\n  /**\n   * hint: the old name\n   */\n  description?: string;\n}";
    expect(checkVocabularyWinners(`${TW}/tug-x.tsx`, doc)).toEqual([]);
  });
});

describe("V03 state-preservation key", () => {
  test("any key but componentStatePreservationKey fails", () => {
    const source = "export interface TugXProps {\n  scrollKey?: string;\n  persistKey?: string;\n}";
    expect(checkStateKey(`${TW}/tug-x.tsx`, source).map((v) => v.detail)).toEqual([
      "a props interface declares `scrollKey` where the key is `componentStatePreservationKey`",
      "a props interface declares `persistKey` where the key is `componentStatePreservationKey`",
    ]);
    const won = "export interface TugXProps {\n  componentStatePreservationKey?: string;\n}";
    expect(checkStateKey(`${TW}/tug-x.tsx`, won)).toEqual([]);
  });

  test("a props interface moved into a primitive's module is still read", () => {
    const source = "export interface TugXContentProps {\n  persistKey?: string;\n}";
    expect(checkStateKey(`${TW}/tug-x/x-content.tsx`, source)).toHaveLength(1);
    expect(checkStructure(`${TW}/tug-x/x-content.tsx`, source)).toEqual([]);
  });
});

describe("V04 part props", () => {
  test("a part prop with the part last is refused, with its part-first spelling", () => {
    const source =
      "export interface TugXProps {\n  ariaLabelExpand: string;\n  classNameInput?: string;\n  testIdDismiss?: string;\n}";
    expect(checkPartProps(`${TW}/tug-x.tsx`, source).map((v) => v.detail)).toEqual([
      "a props interface declares `ariaLabelExpand`, the part last; a part prop is `expandAriaLabel`",
      "a props interface declares `classNameInput`, the part last; a part prop is `inputClassName`",
      "a props interface declares `testIdDismiss`, the part last; a part prop is `dismissTestId`",
    ]);
  });

  test("the part first, the root's plain spellings, a test-id prefix and the label's own settings pass", () => {
    const won =
      "export interface TugXProps {\n  expandedAriaLabel: string;\n  inputClassName?: string;\n  dismissTestId?: string;\n  className?: string;\n  testIdPrefix?: string;\n  labelAlign?: string;\n  labelVolume?: string;\n}";
    expect(checkPartProps(`${TW}/tug-x.tsx`, won)).toEqual([]);
  });

  test("feature code is not read", () => {
    const source = "export interface XProps {\n  ariaLabelExpand: string;\n}";
    expect(checkPartProps(`${TW}/cards/x.tsx`, source)).toEqual([]);
  });
});

describe("V05 attribute names", () => {
  const props = "export interface TugXProps {\n  showRule?: boolean;\n  state?: string;\n  headerGap?: string;\n  stepKey?: string;\n}\n";

  test("a prop written straight to an attribute of another name is refused", () => {
    const source = `${props}const x = <li data-step={stepKey} data-lead={showRule} />;`;
    expect(checkAttributeNames(`${TW}/tug-x.tsx`, source).map((v) => v.detail)).toEqual([
      "`data-step` is written from `stepKey`; it takes the prop's name, `data-step-key`",
      "`data-lead` is written from `showRule`; it takes the prop's name, `data-show-rule`",
    ]);
  });

  test("the prop's name, a name ending in it, a part prop's last words and the hooks pass", () => {
    const source = `${props}const x = <li data-show-rule={showRule} data-row-state={state} data-gap={headerGap} data-testid={stepKey} />;`;
    expect(checkAttributeNames(`${TW}/tug-x.tsx`, source)).toEqual([]);
  });

  test("a computed value and a local that is no prop are left to review", () => {
    const source = `${props}const lead = "x";\nconst x = <li data-lead={showRule ? undefined : "false"} data-mark={lead} />;`;
    expect(checkAttributeNames(`${TW}/tug-x.tsx`, source)).toEqual([]);
  });
});

describe("D01 handle name", () => {
  test("a forwardRef exposing a …Delegate fails; a …Handle passes", () => {
    const bad = "export const TugX = React.forwardRef<\n  TugXDelegate,\n  TugXProps\n>(function TugX() {});";
    expect(checkHandleName(`${TW}/tug-x.tsx`, bad).map((v) => v.detail)).toEqual([
      "`forwardRef` exposes `TugXDelegate`, which names a handle as a delegate; call it `TugXHandle`",
    ]);
    expect(checkHandleName(`${TW}/tug-x.tsx`, "export const TugX = forwardRef<TugXHandle, TugXProps>(f);")).toEqual([]);
    expect(checkHandleName(`${TW}/tug-x.tsx`, "// forwardRef<TugXDelegate, P> in a comment\n")).toEqual([]);
  });
});

describe("D02 delegate methods", () => {
  test("the noun is the name between Tug and Delegate", () => {
    expect(delegateNoun("TugListViewDelegate")).toBe("listView");
    expect(delegateNoun("TugCardDelegate")).toBe("card");
  });

  test("members not named for the component, and on… members, fail", () => {
    const source = [
      "export interface TugListViewDelegate {",
      "  /** Before a row shows. */",
      "  willDisplay?(row: Row): void;",
      "  /** After a row is chosen (by click or Enter. */",
      "  listViewDidSelect?(row: Row): void;",
      "  listViewHeightForRow(row: Row): number;",
      "  onActivate?: (row: Row) => void;",
      "}",
    ].join("\n");
    expect(checkDelegateMethods(`${TW}/tug-list-view.tsx`, source).map((v) => v.detail)).toEqual([
      "`TugListViewDelegate.willDisplay` is not named `listViewWill…`, `listViewDid…` or `listView<Question>`",
      "`TugListViewDelegate.onActivate` is not named `listViewWill…`, `listViewDid…` or `listView<Question>`",
    ]);
  });

  test("a longer noun the name begins passes, outside the primitives too", () => {
    const source = "export interface TugAppDelegate {\n  applicationWillHide?(): void;\n  applicationDidHide?(): void;\n}";
    expect(checkDelegateMethods("tugdeck/src/lib/app-lifecycle.ts", source)).toEqual([]);
  });

  test("an interface the file's forwardRef exposes is D01's, not D02's", () => {
    const source = "export interface TugXDelegate {\n  focus(): void;\n}\nexport const TugX = forwardRef<TugXDelegate, TugXProps>(f);";
    expect(checkDelegateMethods(`${TW}/tug-x.tsx`, source)).toEqual([]);
  });
});

describe("R01–R03 root order", () => {
  const FILE = `${TW}/tug-x.tsx`;

  test("a data-slot after the spread fails R01", () => {
    const source = 'return <div\n  {...rest}\n  ref={ref}\n  data-slot="tug-x"\n/>;';
    expect(checkRootOrder(FILE, source)).toEqual([
      { rule: "R01", path: FILE, detail: "<div> at line 2 writes `data-slot` after `{...rest}`" },
    ]);
  });

  test("a handler before the spread fails R02, once per handler", () => {
    const source = '<Comp\n  onKeyDown={onKeyDown}\n  onBlur={(e) => { if (a > b) go(); }}\n  {...rest}\n>';
    expect(checkRootOrder(FILE, source).map((v) => `${v.rule} ${v.detail}`)).toEqual([
      "R02 <Comp> at line 4 writes `onKeyDown` before `{...rest}`",
      "R02 <Comp> at line 4 writes `onBlur` before `{...rest}`",
    ]);
  });

  test("the root order passes: identity, then the spread, then handlers and invariants", () => {
    const source = [
      "<LabelPrimitive.Root",
      "  ref={ref}",
      '  data-slot="tug-x"',
      '  className={cn("tug-x", className)}',
      "  {...rest}",
      "  // An on-handler named in a comment is not an attribute: onClick={x}",
      "  onKeyDown={composeEventHandlers(callerOnKeyDown, onKeyDown)}",
      '  role="status"',
      ">",
    ].join("\n");
    expect(checkRootOrder(FILE, source)).toEqual([]);
  });

  test("an attribute inside an expression or a string is not the tag's", () => {
    const source = [
      "<div",
      '  title="onClick=nothing"',
      '  label={x ? "data-slot=y" : undefined}',
      "  {...rest}",
      '  aria-label={`data-slot="z"`}',
      "  child={<span data-slot=\"inner\" />}",
      "/>",
    ].join("\n");
    expect(checkRootOrder(FILE, source)).toEqual([]);
  });

  test("a role, an aria-* or a data-* before the spread fails R03, once per attribute", () => {
    const source = [
      "<div",
      "  ref={ref}",
      '  data-slot="tug-x"',
      '  role="status"',
      "  aria-label={label}",
      "  aria-hidden",
      "  data-state={state}",
      '  data-slotted=""',
      '  className={cn("tug-x", className)}',
      "  {...rest}",
      "/>",
    ].join("\n");
    expect(checkRootOrder(FILE, source).map((v) => `${v.rule} ${v.detail}`)).toEqual([
      "R03 <div> at line 10 writes `role` before `{...rest}`",
      "R03 <div> at line 10 writes `aria-label` before `{...rest}`",
      "R03 <div> at line 10 writes `aria-hidden` before `{...rest}`",
      "R03 <div> at line 10 writes `data-state` before `{...rest}`",
      "R03 <div> at line 10 writes `data-slotted` before `{...rest}`",
    ]);
  });

  test("roles, ARIA and state data-* after the spread pass R03", () => {
    const source = [
      "<span",
      '  data-slot="tug-x"',
      "  {...rest}",
      '  role="progressbar"',
      "  aria-busy={busy}",
      "  data-state={state}",
      "/>",
    ].join("\n");
    expect(checkRootOrder(FILE, source)).toEqual([]);
  });

  test("an object spread of rest is not a tag", () => {
    const source = "const merged = {...rest};\nconst props = { a: 1, ...rest };\nuse({...rest});";
    expect(restSpreadTags(source)).toEqual([]);
  });

  test("a single-line tag splits at the spread", () => {
    const [tag] = restSpreadTags('<span ref={ref} data-slot="tug-x" {...rest}>');
    expect(tag.name).toBe("span");
    expect(tag.before).toContain("data-slot=");
    expect(tag.after.trim()).toBe("");
  });

  test("a non-primitive is not read", () => {
    expect(checkRootOrder(`${TW}/cards/x.tsx`, '<div {...rest} data-slot="x" />')).toEqual([]);
  });

  // Every primitive in the tree, one row each: the root order the rules hold
  // is the order every primitive writes, so a caller's `data-slot` reaches its
  // element and a caller's handler never replaces the control's.
  const tugways = path.resolve(import.meta.dir, "../../src/components/tugways");
  const primitives = [
    ...fs.readdirSync(tugways).map((f) => `${TW}/${f}`),
    ...fs.readdirSync(path.join(tugways, "internal")).map((f) => `${TW}/internal/${f}`),
  ].filter(isPrimitive);

  test("the table of primitives is the library", () => {
    expect(primitives.length).toBeGreaterThan(80);
  });

  for (const file of primitives) {
    test(`${path.posix.basename(file)} writes the root order`, () => {
      const source = fs.readFileSync(path.resolve(import.meta.dir, "../../..", file), "utf8");
      expect(checkRootOrder(file, source)).toEqual([]);
    });
  }
});

describe("G01 gallery", () => {
  const page = (shows: string[], body = "") =>
    `/**\n * A gallery page.\n *\n${shows.map((s) => ` * @shows ${s}\n`).join("")} */\n${shows.map((s) => `import "../${s}";\n`).join("")}${body}`;

  test("a primitive one page shows passes; importing it is not showing it", () => {
    const files = [
      { path: `${TW}/tug-x.tsx`, source: CONFORMING },
      { path: `${TW}/tug-y.tsx`, source: CONFORMING },
      { path: `${TW}/internal/tug-z.tsx`, source: CONFORMING },
      { path: `${TW}/cards/gallery-x.tsx`, source: page(["tug-x"], 'import { TugY } from "../tug-y";') },
      { path: `${TW}/cards/session-card.tsx`, source: page(["tug-y"]) },
    ];
    expect(checkGallery(files)).toEqual([
      { rule: "G01", path: `${TW}/tug-y.tsx`, detail: "no gallery page shows it" },
    ]);
  });

  test("a family page shows each member it declares", () => {
    const files = [
      { path: `${TW}/tug-x.tsx`, source: CONFORMING },
      { path: `${TW}/tug-y.tsx`, source: CONFORMING },
      { path: `${TW}/cards/gallery-family.tsx`, source: page(["tug-x", "tug-y"]) },
    ];
    expect(checkGallery(files)).toEqual([]);
  });

  test("a primitive two pages show fails, naming both", () => {
    const files = [
      { path: `${TW}/tug-x.tsx`, source: CONFORMING },
      { path: `${TW}/cards/gallery-x.tsx`, source: page(["tug-x"]) },
      { path: `${TW}/cards/gallery-x-focus.tsx`, source: page(["tug-x"]) },
    ];
    expect(checkGallery(files)).toEqual([
      { rule: "G01", path: `${TW}/tug-x.tsx`, detail: "shown by 2 gallery pages: gallery-x-focus.tsx, gallery-x.tsx" },
    ]);
  });

  test("only the header docblock declares: a later comment or a string does not", () => {
    const body = '/**\n * @shows tug-y\n */\nconst SAMPLE = "\\n * @shows tug-y\\n";';
    expect(showsOf(page(["tug-x"], body))).toEqual(["tug-x"]);
    expect(showsOf('import x from "y";\n/**\n * @shows tug-x\n */')).toEqual([]);
  });

  test("a page declaring a name that is no top-level primitive fails", () => {
    const files = [
      { path: `${TW}/tug-x.tsx`, source: CONFORMING },
      { path: `${TW}/cards/gallery-x.tsx`, source: page(["tug-x", "tug-gone"]) },
    ];
    expect(checkGallery(files)).toEqual([
      { rule: "G01", path: `${TW}/cards/gallery-x.tsx`, detail: "shows tug-gone, which is no top-level primitive" },
    ]);
  });
});

describe("props declared in a re-exported module", () => {
  const primitive = 'export type { TugXProps } from "./tug-x/types";\nexport const TugX = 1;\n';
  const types = "export interface TugXProps extends Base {\n  onSelect?: () => void;\n}\n";
  const sources = new Map([[`${TW}/tug-x/types.ts`, types]]);

  test("the primitive is read with the module its props are re-exported from", () => {
    expect(withPropsModule(`${TW}/tug-x.tsx`, primitive, sources)).toBe(`${primitive}\n${types}`);
    expect(withPropsModule(`${TW}/tug-x.tsx`, "export const TugX = 1;\n", sources)).toBe("export const TugX = 1;\n");
    expect(withPropsModule(`${TW}/cards/x.tsx`, primitive, sources)).toBe(primitive);
  });

  test("the props rules reach the moved interface and charge the primitive", () => {
    const rules = checkTree([
      { path: `${TW}/tug-x.tsx`, source: primitive },
      { path: `${TW}/tug-x/types.ts`, source: types },
    ])
      .filter((v) => v.rule === "C01" || v.rule === "L11")
      .map((v) => `${v.rule} ${v.path}`);
    expect(rules).toEqual([`L11 ${TW}/tug-x.tsx`]);
  });
});

describe("T02 through a primitive's own parts", () => {
  const sources = new Map([
    [`${TW}/tug-x.tsx`, 'import { useA } from "./tug-x/use-a";\nimport { ok } from "@/lib/page-zoom-store";\n'],
    [`${TW}/tug-x/use-a.ts`, 'import { useB } from "./use-b";\nimport { getCardDeck } from "@/lib/deck-store-registry";\n'],
    [`${TW}/tug-x/use-b.ts`, 'import { s } from "@/lib/session-name-store";\nimport { y } from "../tug-y";\n'],
    [`${TW}/tug-y.tsx`, 'import { t } from "@/lib/text-card-store";\n'],
  ]);

  test("the parts are the modules under the primitive's own directory it reaches", () => {
    expect(ownParts(`${TW}/tug-x.tsx`, sources)).toEqual([`${TW}/tug-x/use-a.ts`, `${TW}/tug-x/use-b.ts`]);
    expect(ownParts(`${TW}/cards/x.tsx`, sources)).toEqual([]);
  });

  test("a store a part imports is charged to the primitive, and a sibling primitive's is not", () => {
    expect(checkPartsStore(`${TW}/tug-x.tsx`, sources)).toEqual([
      { rule: "T02", path: `${TW}/tug-x.tsx`, detail: "tugdeck/src/lib/deck-store-registry" },
      { rule: "T02", path: `${TW}/tug-x.tsx`, detail: "tugdeck/src/lib/session-name-store" },
    ]);
  });
});

describe("ratchet", () => {
  const violations = checkFile(`${TW}/cards/session-masthead.tsx`, 'import "../internal/tug-button";');

  test("an allowlisted violation passes and an unlisted one fails", () => {
    expect(ratchet(violations, { T01: { [`${TW}/cards/session-masthead.tsx`]: { count: 1, reason: "reason" } } })).toEqual([]);
    expect(ratchet(violations, {})).toEqual([
      `T01 ${TW}/cards/session-masthead.tsx: ${TW}/internal/tug-button`,
    ]);
  });

  test("a stale entry fails", () => {
    expect(ratchet([], { T02: { [`${TW}/tug-tab-bar.tsx`]: { count: 1, reason: "reason" } } })).toEqual([
      `T02 ${TW}/tug-tab-bar.tsx: allowlisted but no longer violates; remove the entry`,
    ]);
  });

  const MAST = `${TW}/cards/session-masthead.tsx`;
  const two = checkFile(MAST, 'import "../internal/tug-button";\nimport "../internal/scroller-context";');

  test("a file whose count rises fails, naming what it holds", () => {
    expect(ratchet(two, { T01: { [MAST]: { count: 1, reason: "reason" } } })).toEqual([
      `T01 ${MAST}: 2 violations where the allowlist records 1; fix what was added (${TW}/internal/tug-button; ${TW}/internal/scroller-context)`,
    ]);
  });

  test("a file whose count falls fails until the entry is lowered", () => {
    expect(ratchet(violations, { T01: { [MAST]: { count: 2, reason: "reason" } } })).toEqual([
      `T01 ${MAST}: 1 violations where the allowlist records 2; lower the count to 1`,
    ]);
    expect(ratchet(two, { T01: { [MAST]: { count: 2, reason: "reason" } } })).toEqual([]);
  });

  test("an entry without a positive count and a reason is refused", () => {
    const bad = (entry: unknown) => ratchet(violations, { T01: { [MAST]: entry as { count: number; reason: string } } });
    const refusal = [`T01 ${MAST}: an entry is { "count": <violations>, "reason": "<why>" }`];
    expect(bad("reason")).toEqual(refusal);
    expect(bad({ count: 0, reason: "reason" })).toEqual(refusal);
    expect(bad({ count: 1, reason: "" })).toEqual(refusal);
  });
});

describe("U01 raw-control", () => {
  const FEATURE = `${TW}/cards/some-card.tsx`;

  test("counts each raw control a feature file writes, with its line", () => {
    const source = `export function X() {
  return (
    <div>
      <button type="button" onClick={go}>Go</button>
      <input
        value={v}
      />
      <textarea/>
      <select>{options}</select>
      <div role="button" tabIndex={0} />
      <span role={"button"} />
    </div>
  );
}`;
    expect(checkRawControls(FEATURE, source).map((v) => v.detail)).toEqual([
      "raw <button> at line 4",
      "raw <input> at line 5",
      "raw <textarea> at line 8",
      "raw <select> at line 9",
      'hand-made role="button" at line 10',
      'hand-made role="button" at line 11',
    ]);
  });

  test("prose that names a control is not one, and the lines after it still count true", () => {
    const source = `/**
 * The field is a TugInput, not a bare \`<input>\`.
 */
// a <button> would be wrong here
export const X = () => <button />;`;
    expect(checkRawControls(FEATURE, source).map((v) => v.detail)).toEqual(["raw <button> at line 5"]);
  });

  test("a component whose name begins like a control is not one", () => {
    expect(checkRawControls(FEATURE, "const x = <buttonish /> && <inputs />;")).toEqual([]);
  });

  test("the library, a gallery card and a test are not feature code", () => {
    const source = "export const X = () => <button />;";
    for (const file of [
      `${TW}/tug-button.tsx`,
      `${TW}/internal/tug-pressable.tsx`,
      `${TW}/tug-sheet/sheet-root.tsx`,
      `${TW}/use-thing.tsx`,
      `${TW}/cards/gallery-tug-button.tsx`,
      `${TW}/cards/__tests__/some-card.test.tsx`,
      `${TW}/cards/some-card.test.tsx`,
    ]) {
      expect(checkRawControls(file, source)).toEqual([]);
    }
    const dom = 'const b = document.createElement("button");';
    expect(checkRawControls("tugdeck/src/lib/pressable-dom.ts", dom)).toEqual([]);
    expect(checkRawControls("tugdeck/src/lib/markdown/__tests__/x.test.ts", dom)).toEqual([]);
  });

  test("a .ts file is feature code: a control made in the DOM counts, JSX is not read", () => {
    const source = `export function build() {
  const b = document.createElement("button");
  const i = el.ownerDocument.createElement('input');
  const d = document.createElement("div");
  const x = "<button>";
}`;
    expect(checkRawControls("tugdeck/src/lib/markdown/enhance-x.ts", source).map((v) => v.detail)).toEqual([
      'createElement("button") at line 2',
      'createElement("input") at line 3',
    ]);
  });

  test("React.createElement of a control counts in a .tsx", () => {
    expect(checkRawControls(FEATURE, 'React.createElement("select", props)').map((v) => v.detail)).toEqual([
      'createElement("select") at line 1',
    ]);
  });

  test("a role set by script counts when it is a button or cannot be read", () => {
    const source = `el.setAttribute("role", "dialog");
el.setAttribute("role", "button");
el.setAttribute("role", kind);
el.setAttribute("role", open ? "dialog" : "group");`;
    expect(checkRawControls("tugdeck/src/lib/chart/x.ts", source).map((v) => v.detail)).toEqual([
      'hand-made role="button" at line 2',
      "non-literal role at line 3",
    ]);
  });

  test("a role on an element counts when it cannot be read; on a component it is the component's prop", () => {
    const source = `<>
  <div role={kind} />
  <div role={open ? "group" : "radiogroup"} />
  <section role={a?.b ? "alert" : "status"} />
  <li role={open ? "button" : "listitem"} />
  <TugButton role={tone} />
</>`;
    expect(checkRawControls(FEATURE, source).map((v) => v.detail)).toEqual([
      "non-literal role on <div> at line 2",
      'hand-made role="button" at line 5',
    ]);
  });

  test("onClick beside a tabIndex counts on a non-interactive element only", () => {
    const source = `<>
  <div className="x" tabIndex={0} onClick={() => go(a > b)} />
  <span onClick={go} />
  <a href="#" tabIndex={0} onClick={go} />
  <TugBox tabIndex={0} onClick={go} />
</>`;
    expect(checkRawControls(FEATURE, source).map((v) => v.detail)).toEqual(["onClick with tabIndex on <div> at line 2"]);
  });

  test("feature directories outside tugways are feature code", () => {
    expect(checkRawControls("tugdeck/src/components/chrome/pane-tab-bar.tsx", "<button />")).toHaveLength(1);
  });

  test("runs as one of the per-file rules", () => {
    expect(checkFile(`${TW}/cards/some-card.tsx`, "<button />").map((v) => v.rule)).toEqual(["U01"]);
  });
});

describe("U02 reach, U03 library-token and U05 library-restyle", () => {
  const site = (kind: ReachSite["kind"], line: number): ReachSite => ({
    file: `${TW}/cards/some-card.css`,
    line,
    selector: `.some-card .tug-badge-label`,
    kind,
    targets: kind === "reach" || kind === "placement" ? ["tug-badge"] : [],
  });
  const token = (library: boolean, knob: boolean, line: number, value = "red"): TokenSite => ({
    file: `${TW}/cards/some-card.css`,
    line,
    selector: ".some-card",
    token: "--tugx-list-row-pressed-bg",
    value,
    library,
    knob,
    alias: value.includes("var(--tugx-"),
  });

  test("true reach counts, placement and the features' own selectors do not", () => {
    const found = checkConsumerCss([site("reach", 3), site("placement", 7), site("own", 9)], []);
    expect(found).toEqual([
      { rule: "U02", path: `${TW}/cards/some-card.css`, detail: "`.some-card .tug-badge-label` at line 3 reaches into tug-badge" },
    ]);
  });

  test("an override counts, a knob and a feature's own token do not", () => {
    const found = checkConsumerCss([], [token(true, false, 2), token(true, true, 4), token(false, false, 6)]);
    expect(found.map((v) => [v.rule, v.detail])).toEqual([
      ["U03", "`--tugx-list-row-pressed-bg` at line 2 overrides a library token that is no knob"],
    ]);
  });

  test("a knob set through another --tugx- token counts as U03", () => {
    const found = checkConsumerCss([], [token(true, true, 4, "var(--tugx-some-card-wash)"), token(true, true, 6, "4px")]);
    expect(found.map((v) => [v.rule, v.detail])).toEqual([
      ["U03", "knob `--tugx-list-row-pressed-bg` at line 4 is set through an alias (`var(--tugx-some-card-wash)`); set it to a value"],
    ]);
  });

  test("each library restyle counts as U05", () => {
    const restyle: ReachSite = {
      file: `${TW}/tug-session-row.css`,
      line: 12,
      selector: ".tug-session-row .tug-list-row-title",
      kind: "reach",
      targets: ["tug-list-row"],
    };
    expect(checkConsumerCss([], [], [restyle])).toEqual([
      {
        rule: "U05",
        path: `${TW}/tug-session-row.css`,
        detail: "`.tug-session-row .tug-list-row-title` at line 12 restyles tug-list-row",
      },
    ]);
  });

  test("each is held per file by the ratchet at its starting count", () => {
    const found = checkConsumerCss([site("reach", 3), site("reach", 5)], [token(true, false, 2)]);
    const file = `${TW}/cards/some-card.css`;
    const allowlist = {
      U02: { [file]: { count: 2, reason: "a starting count" } },
      U03: { [file]: { count: 1, reason: "a starting count" } },
    };
    expect(ratchet(found, allowlist)).toEqual([]);
    expect(ratchet([...found, ...checkConsumerCss([site("reach", 9)], [])], allowlist)).toEqual([
      `U02 ${file}: 3 violations where the allowlist records 2; fix what was added (\`.some-card .tug-badge-label\` at line 3 reaches into tug-badge; \`.some-card .tug-badge-label\` at line 5 reaches into tug-badge; \`.some-card .tug-badge-label\` at line 9 reaches into tug-badge)`,
    ]);
    expect(ratchet(found.slice(1), allowlist)).toEqual([
      `U02 ${file}: 1 violations where the allowlist records 2; lower the count to 1`,
    ]);
  });
});

describe("U04 feature-prefix", () => {
  const CSS = `${TW}/cycle-surface/cycle-map.css`;
  const TSX = `${TW}/cycle-surface/cycle-map.tsx`;
  const names: PrefixName[] = [
    { name: "tug-cycle-map", kind: "class", sites: [{ file: CSS, line: 4 }, { file: CSS, line: 2 }, { file: TSX, line: 9 }] },
    { name: "tug-cycle-map", kind: "slot", sites: [{ file: TSX, line: 9 }] },
  ];

  test("each name counts once in each file that styles or writes it, at its first line there", () => {
    expect(checkFeaturePrefix(names)).toEqual([
      { rule: "U04", path: CSS, detail: "class `tug-cycle-map` at line 2 wears the library's prefix, and the library neither styles nor writes it" },
      { rule: "U04", path: TSX, detail: "class `tug-cycle-map` at line 9 wears the library's prefix, and the library neither styles nor writes it" },
      { rule: "U04", path: TSX, detail: "slot `tug-cycle-map` at line 9 wears the library's prefix, and the library neither styles nor writes it" },
    ]);
  });

  test("takes no allowlist", () => {
    const allowlist = { U04: { [CSS]: { count: 1, reason: "a starting count" } } };
    expect(ratchet(checkFeaturePrefix(names), allowlist)).toContain(
      `U04 ${CSS}: a feature name wearing the library's prefix, or of one segment, takes no allowlist; drop \`tug-\` and keep the rest of the name, or put the owner's stem in front`,
    );
  });
});

describe("U04 one segment", () => {
  const CSS = "tugdeck/src/components/chrome/pane-tab-bar.css";
  const TSX = "tugdeck/src/components/chrome/pane-tab-bar.tsx";
  const names: BareName[] = [
    { name: "tab", kind: "class", sites: [{ file: CSS, line: 7 }, { file: CSS, line: 3 }, { file: TSX, line: 12 }] },
    { name: "notice", kind: "slot", sites: [{ file: TSX, line: 20 }] },
  ];

  test("each name counts once in each file that styles or writes it, at its first line there", () => {
    expect(checkFeatureBare(names)).toEqual([
      { rule: "U04", path: CSS, detail: "class `tab` at line 3 is one segment; a feature name carries its owner's stem" },
      { rule: "U04", path: TSX, detail: "class `tab` at line 12 is one segment; a feature name carries its owner's stem" },
      { rule: "U04", path: TSX, detail: "slot `notice` at line 20 is one segment; a feature name carries its owner's stem" },
    ]);
  });

  test("takes no allowlist", () => {
    const allowlist = { U04: { [CSS]: { count: 1, reason: "a starting count" } } };
    expect(ratchet(checkFeatureBare(names), allowlist)).toContain(`U04 ${CSS}: a feature name wearing the library's prefix, or of one segment, takes no allowlist; drop \`tug-\` and keep the rest of the name, or put the owner's stem in front`);
  });
});

describe("born clean", () => {
  const OLD = `${TW}/tug-badge.tsx`;
  const NEW = `${TW}/tug-gizmo.tsx`;
  const baseline = new Set([OLD, `${TW}/internal/tug-button.tsx`]);
  const entry = { count: 1, reason: "a debt" };

  test("a file belongs to its primitive: itself, or the split primitive whose directory holds it", () => {
    expect(primitiveOf(NEW)).toBe(NEW);
    expect(primitiveOf(`${TW}/internal/tug-gizmo-part.tsx`)).toBe(`${TW}/internal/tug-gizmo-part.tsx`);
    expect(primitiveOf(`${TW}/tug-gizmo/gizmo-model.ts`)).toBe(NEW);
    expect(primitiveOf(`${TW}/cards/gizmo-card.tsx`)).toBeNull();
    expect(primitiveOf(`${TW}/use-gizmo.ts`)).toBeNull();
  });

  test("a baseline primitive's entries are its debts, and stand", () => {
    expect(bornClean({ C06: { [OLD]: entry }, T01: { [`${TW}/cards/some-card.tsx`]: entry } }, baseline)).toEqual([]);
  });

  test("a new primitive may hold no entry under any rule, nor may a module of one", () => {
    const allowlist = {
      C06: { [NEW]: entry },
      T02: { [`${TW}/tug-gizmo/gizmo-model.ts`]: entry },
      N01: { [`${TW}/internal/tug-widget.tsx`]: entry },
    };
    expect(bornClean(allowlist, baseline)).toEqual([
      `C06 ${NEW}: is a new primitive, and a new primitive is born clean; fix the violation rather than listing it`,
      `N01 ${TW}/internal/tug-widget.tsx: is a new primitive, and a new primitive is born clean; fix the violation rather than listing it`,
      `T02 ${TW}/tug-gizmo/gizmo-model.ts: belongs to the new primitive ${NEW}, and a new primitive is born clean; fix the violation rather than listing it`,
    ]);
  });

  test("a baseline entry whose primitive is gone must be removed", () => {
    expect(baselineStaleness(baseline, [{ path: OLD }, { path: NEW }])).toEqual([
      `baseline ${TW}/internal/tug-button.tsx: names no primitive in the tree; remove it from component-baseline.json`,
    ]);
  });

  test("a new primitive no app-test covers is an N01; a covered one and a baseline one are not", () => {
    const files = [{ path: OLD }, { path: NEW }, { path: `${TW}/tug-widget.tsx` }, { path: `${TW}/cards/gizmo-card.tsx` }];
    const covered = new Set([`${TW}/tug-widget.tsx`]);
    expect(checkNewPrimitiveTests(files, baseline, covered)).toEqual([
      { rule: "N01", path: NEW, detail: "a new primitive no app-test `@covers`" },
    ]);
  });

  test("the uncovered census names every primitive no app-test covers, baseline or not", () => {
    const files = [{ path: NEW }, { path: OLD }, { path: `${TW}/tug-widget.tsx` }, { path: `${TW}/cards/gizmo-card.tsx` }];
    const covered = new Set([`${TW}/tug-widget.tsx`]);
    expect(uncoveredPrimitives(files, covered)).toEqual([OLD, NEW].sort());
  });

  test("the uncovered census counts a cover on a split primitive's module, never one on its stylesheet", () => {
    const files = [{ path: `${TW}/tug-widget.tsx` }, { path: `${TW}/tug-gadget.tsx` }];
    const covered = new Set([`${TW}/tug-widget/widget-panel.tsx`, `${TW}/tug-gadget.css`]);
    expect(uncoveredPrimitives(files, covered)).toEqual([`${TW}/tug-gadget.tsx`]);
  });

  test("covers are read from a test's @covers lines", () => {
    const source = `/**
 * @covers ${NEW}
 * @covers tugdeck/src/lib/gizmo-store.ts
 */
const s = "@covers not-a-line";`;
    expect(coversOf(source)).toEqual([NEW, "tugdeck/src/lib/gizmo-store.ts"]);
  });

  test("the checked-in baseline is sorted, has no repeat, and names only primitives", () => {
    const repo = path.resolve(import.meta.dir, "../../..");
    const { primitives } = JSON.parse(fs.readFileSync(path.join(repo, "tugdeck/scripts/component-baseline.json"), "utf8")) as {
      primitives: string[];
    };
    expect(primitives).toEqual([...primitives].sort());
    expect(new Set(primitives).size).toBe(primitives.length);
    expect(primitives.every((p) => primitiveOf(p) === p)).toBe(true);
  });
});

describe("checkGuide — the authoring guide's code against [L11]", () => {
  const FENCE = "```";

  test("catches the onCheckedChange shape the guide carried", () => {
    const guide = [
      "### Props Interface",
      "",
      `${FENCE}typescript`,
      "export interface TugSwitchProps {",
      "  /** Whether the switch is on. @selector [data-state=\"checked\"] */",
      "  checked?: boolean;",
      "  /** Callback when toggled. */",
      "  onCheckedChange?: (checked: boolean) => void;",
      "}",
      FENCE,
    ].join("\n");
    expect(checkGuide(guide)).toEqual([
      "guide line 3: a props interface declares `onCheckedChange`, which [L11] sends through the chain",
    ]);
  });

  test("does not read a callback the interface omits in its extends clause", () => {
    const guide = [
      `${FENCE}typescript`,
      "export interface TugSwitchProps",
      "  extends Omit<React.ComponentPropsWithoutRef<typeof Root>, \"onCheckedChange\" | \"role\"> {",
      "  checked?: boolean;",
      "}",
      FENCE,
    ].join("\n");
    expect(checkGuide(guide)).toEqual([]);
  });

  test("passes the guide's own marked counter-example", () => {
    const guide = [
      `${FENCE}tsx`,
      "export interface TugCloseButtonProps {",
      "  onClose: () => void;  // ❌ callback for a user interaction",
      "}",
      FENCE,
    ].join("\n");
    expect(checkGuide(guide)).toEqual([]);
  });

  test("reads only TypeScript fences", () => {
    const guide = ["```css", "interface FakeProps {", "  onClose: () => void;", "}", FENCE].join("\n");
    expect(checkGuide(guide)).toEqual([]);
  });

  test("the guide in the tree is clean", () => {
    const guide = fs.readFileSync(path.resolve(import.meta.dir, "../../../tuglaws/component-authoring.md"), "utf8");
    expect(checkGuide(guide)).toEqual([]);
  });
});

describe("the baseline closes the feature rules' allowlist", () => {
  const entry = { count: 1, reason: "reason" };

  test("an entry for a file the baseline does not permit is refused, under U01 too", () => {
    const allowlist = { U01: { "tugdeck/src/a.ts": entry, "tugdeck/src/b.ts": entry }, U02: { "tugdeck/src/c.css": entry } };
    expect(allowlistBaseline(allowlist, { U01: ["tugdeck/src/a.ts"], U02: ["tugdeck/src/c.css"] })).toEqual([
      "U01 tugdeck/src/b.ts: not on the baseline, so it takes no allowlist entry; fix the violation",
    ]);
  });

  test("a permitted file whose entry is gone must leave the baseline", () => {
    expect(allowlistBaseline({ U05: {} }, { U05: ["tugdeck/src/d.css"] })).toEqual([
      "U05 tugdeck/src/d.css: on the baseline with no allowlist entry; remove it from component-baseline.json",
    ]);
  });

  test("other rules are not read", () => {
    expect(allowlistBaseline({ T02: { "tugdeck/src/e.ts": entry } }, {})).toEqual([]);
  });

  test("the baseline in the tree agrees with the allowlist in the tree", () => {
    const read = (name: string) => JSON.parse(fs.readFileSync(path.resolve(import.meta.dir, "..", name), "utf8"));
    expect(allowlistBaseline(read("component-conformance-allowlist.json"), read("component-baseline.json").allowlisted)).toEqual([]);
  });
});

describe("the uncovered floor", () => {
  test("a rise fails, a fall asks for the floor to be lowered, and the floor itself passes", () => {
    expect(uncoveredFloor(5, 4)).toHaveLength(1);
    expect(uncoveredFloor(3, 4)).toEqual([
      "N01: 3 primitive(s) no app-test reaches by name where the baseline records 4; lower `uncovered` to 3",
    ]);
    expect(uncoveredFloor(4, 4)).toEqual([]);
  });
});

describe("K01 kit door", () => {
  const KIT = "tugdeck/src/components/tugways/editor-kit";
  test("an import past the front door is counted; the door, the kit and tests are not", () => {
    const feature = [
      'import { tugCompletionExt } from "@/components/tugways/editor-kit/completion-extension";',
      'import { padInsert } from "@/components/tugways/editor-kit";',
      'import { revealCaret } from "../editor-kit/index";',
      "import {",
      "  lineBoxMetric,",
      '} from "../editor-kit/line-box-metric";',
      'export { waveCaretExtension } from "./editor-kit/wave-caret";',
      "// import { x } from \"./editor-kit/keymap\" is prose",
    ].join("\n");
    expect(
      kitDoorReaches([
        { path: "tugdeck/src/components/tugways/cards/x.tsx", source: feature },
        { path: `${KIT}/keymap.ts`, source: 'import { padInsert } from "./smart-insert";\nimport { x } from "../editor-kit/types";' },
        { path: "tugdeck/src/components/tugways/__tests__/x.test.ts", source: feature },
        { path: "tugdeck/scripts/x.ts", source: feature },
      ]),
    ).toEqual([
      "tugdeck/src/components/tugways/cards/x.tsx: ../editor-kit/line-box-metric",
      "tugdeck/src/components/tugways/cards/x.tsx: ./editor-kit/wave-caret",
      "tugdeck/src/components/tugways/cards/x.tsx: @/components/tugways/editor-kit/completion-extension",
    ]);
  });

  test("a rise fails, a fall asks for the floor to be lowered, and the floor itself passes", () => {
    expect(kitDoorFloor(92, 91)).toHaveLength(1);
    expect(kitDoorFloor(90, 91)).toEqual([
      "K01: 90 import(s) reach past editor-kit/index.ts where the baseline records 91; lower `kitPastDoor` to 90",
    ]);
    expect(kitDoorFloor(91, 91)).toEqual([]);
  });
});

describe("a cover is held by what the test reaches", () => {
  const PRIMS = new Set(["tug-popup", "tug-popup-menu", "tug-switch"]);
  const test_ = (body: string) => `/**\n * @covers ${TW}/tug-popup.tsx\n * @covers ${TW}/tug-popup.css\n */\n${body}`;

  test("a docblock line alone covers nothing; a stylesheet cover is held as written", () => {
    expect(heldCovers(test_("const x = 1;"), PRIMS)).toEqual([`${TW}/tug-popup.css`]);
  });

  test("the root slot, a part slot and a gallery test id each reach the primitive", () => {
    for (const body of ['q("[data-slot=\\"tug-popup\\"]")', 'q(".tug-popup-row")', 'q("gallery-tug-popup-tile")']) {
      expect(heldCovers(test_(body), PRIMS)).toContain(`${TW}/tug-popup.tsx`);
    }
  });

  test("another primitive's longer name is not a reach of the shorter", () => {
    expect(reachesPrimitive('q("tug-popup-menu")', "tug-popup", PRIMS)).toBe(false);
    expect(reachesPrimitive('q("tug-popup-menu-item")', "tug-popup", PRIMS)).toBe(false);
    expect(reachesPrimitive('q("my-tug-switch")', "tug-switch", PRIMS)).toBe(true);
  });

  test("a helper the test imports counts as the test's code", () => {
    expect(heldCovers(test_("import { open } from './popup-fixture';"), PRIMS, ['export const S = "tug-popup";'])).toContain(
      `${TW}/tug-popup.tsx`,
    );
  });
});

describe("G01 holds what a page draws", () => {
  const page = (shows: string, body: string) => `/**\n * A gallery page.\n *\n * @shows ${shows}\n */\n${body}`;

  test("a page that declares a primitive its code never draws fails", () => {
    const files = [
      { path: `${TW}/tug-x.tsx`, source: CONFORMING },
      { path: `${TW}/cards/gallery-x.tsx`, source: page("tug-x", "export const P = 1;") },
    ];
    expect(checkGallery(files).map((v) => `${v.path} ${v.detail}`)).toEqual([
      `${TW}/cards/gallery-x.tsx declares it shows tug-x but neither imports it nor names its slot`,
      `${TW}/tug-x.tsx no gallery page shows it`,
    ]);
  });

  test("a page built from a section it imports holds what the section draws", () => {
    const files = [
      { path: `${TW}/tug-x.tsx`, source: CONFORMING },
      { path: `${TW}/cards/gallery-x.tsx`, source: page("tug-x", 'import { Section } from "./gallery-x-section";') },
      { path: `${TW}/cards/gallery-x-section.tsx`, source: 'import { TugX } from "../tug-x";' },
    ];
    expect(checkGallery(files)).toEqual([]);
  });
});

describe("T04 from the other side", () => {
  test("a top-level module that is neither a primitive, a hook nor named machinery is refused", () => {
    expect(checkTopLevelPlace(`${TW}/session-masthead.tsx`).map((v) => v.rule)).toEqual(["T04"]);
    expect(checkTier(`${TW}/session-masthead.tsx`, "")).toHaveLength(1);
  });

  test("a primitive, a prefixed helper, a hook, named machinery, a test and a nested file stand", () => {
    for (const file of ["tug-badge.tsx", "tug-animator.ts", "use-responder.tsx", "focus-manager.ts", "x.test.ts", "cards/x.tsx"]) {
      expect(checkTopLevelPlace(`${TW}/${file}`)).toEqual([]);
    }
  });

  test("a named module the tree has lost must leave the list", () => {
    const files = LIBRARY_MACHINERY.filter((n) => n !== "tugcolor.ts").map((n) => ({ path: `${TW}/${n}` }));
    expect(machineryStaleness(files)).toEqual([
      `T04 ${TW}/tugcolor.ts: named library machinery that is not in the tree; remove it from LIBRARY_MACHINERY`,
    ]);
  });

  test("every components/ directory and the one-surface lib/ directories are feature code", () => {
    for (const dir of ["components/overview", "components/jots", "components/devtools", "components/cards", "lib/diff"]) {
      expect(checkTier(`${TW}/focus-manager.ts`, `import { x } from "@/${dir}/x";`)).toHaveLength(1);
    }
    expect(checkTier(`${TW}/focus-manager.ts`, 'import { x } from "@/lib/markdown/x";')).toEqual([]);
    expect(checkTier(`${TW}/focus-manager.ts`, 'import { x } from "@/lib/motion-guard";')).toEqual([]);
  });
});

describe("the vocabulary held by pattern", () => {
  test("a hiding boolean, an end node and a look word each name their winner", () => {
    expect(patternWinner("hideFooter", "boolean")).toBe("showFooter");
    expect(patternWinner("noDivider", "boolean")).toBe("showDivider");
    expect(patternWinner("withoutIcon", "boolean")).toBe("showIcon");
    expect(patternWinner("leadingBadge", "React.ReactNode")).toBe("leading");
    expect(patternWinner("trailingMeta", "ReactNode")).toBe("trailing");
    expect(patternWinner("appearance", '"a" | "b"')).toBe("variant");
  });

  test("a part prop, a non-boolean and a plain word are not refused", () => {
    expect(patternWinner("trailingClassName", "string")).toBeNull();
    expect(patternWinner("noticeText", "string")).toBeNull();
    expect(patternWinner("nodeId", "string")).toBeNull();
    expect(patternWinner("kind", '"a" | "b"')).toBeNull();
  });

  test("a type alias of props is read beside the interfaces", () => {
    const source = "export type TugXProps = Omit<Base, \"y\"> & {\n  hideFooter?: boolean;\n};";
    expect(checkVocabularyWinners(`${TW}/tug-x.tsx`, source).map((v) => v.detail)).toEqual([
      "a props interface declares `hideFooter` where the vocabulary says `showFooter`",
    ]);
  });

  test("a library hook's exported options are read; a feature's are not", () => {
    const source = "export interface UseXOptions {\n  hideHeader?: boolean;\n}";
    expect(checkVocabularyWinners(`${TW}/use-x.ts`, source)).toHaveLength(1);
    expect(checkVocabularyWinners(`${TW}/hooks/x.ts`, source)).toHaveLength(1);
    expect(checkVocabularyWinners(`${TW}/cards/use-x.ts`, source)).toEqual([]);
  });

  test("a declaration a table entry already names is reported once", () => {
    const source = "export interface TugXProps {\n  hideHeader?: boolean;\n}";
    expect(checkVocabularyWinners(`${TW}/tug-x.tsx`, source)).toHaveLength(1);
  });
});
