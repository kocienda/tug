import fs from "fs";
import path from "path";

import { describe, expect, test } from "bun:test";

import {
  checkCallbacks,
  checkPartsStore,
  checkDelegateMethods,
  checkHandleName,
  checkStateKey,
  checkFile,
  checkGuide,
  checkGallery,
  showsOf,
  checkInternalImport,
  checkPrefixPlacement,
  checkPrimitiveStore,
  checkRootOrder,
  checkStructure,
  checkTier,
  checkTree,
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
    expect(checkInternalImport("tugdeck/src/spikes/spike-x.tsx", 'import "@/components/tugways/internal/tug-button";')).toEqual([]);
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

  test("only top-level primitives are read", () => {
    const store = 'import { cardTitleStore } from "@/lib/card-title-store";';
    expect(checkPrimitiveStore(`${TW}/internal/tug-button.tsx`, store)).toEqual([]);
    expect(checkPrimitiveStore(`${TW}/cards/session-card.tsx`, store)).toEqual([]);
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

describe("T04 tier", () => {
  test("a feature file at the top level fails", () => {
    const found = checkTier(`${TW}/session-masthead.tsx`);
    expect(found).toHaveLength(1);
    expect(found[0].rule).toBe("T04");
  });

  test("primitives, hooks, named infrastructure, tests and nested files pass", () => {
    expect(checkTier(`${TW}/tug-badge.tsx`)).toEqual([]);
    expect(checkTier(`${TW}/tug-vocabulary.ts`)).toEqual([]);
    expect(checkTier(`${TW}/use-responder.tsx`)).toEqual([]);
    expect(checkTier(`${TW}/focus-manager.ts`)).toEqual([]);
    expect(checkTier(`${TW}/tug-pane-bulletin.test.ts`)).toEqual([]);
    expect(checkTier(`${TW}/cards/session-masthead.tsx`)).toEqual([]);
    expect(checkTier(`${TW}/theme-pairings.css`)).toEqual([]);
  });

  test("an allowlist entry for it is refused", () => {
    const violations = checkTier(`${TW}/session-masthead.tsx`);
    expect(ratchet(violations, { T04: { [`${TW}/session-masthead.tsx`]: "reason" } })).toEqual([
      `T04 ${TW}/session-masthead.tsx: the tier rule takes no allowlist; move the file instead`,
    ]);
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
      "C05",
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
    expect(rulesOf(f, CONFORMING.replace("[L19]", "[L06]"))).toEqual(["C07"]);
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

describe("R01/R02 root order", () => {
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
      '  data-label={x ? "data-slot=y" : undefined}',
      "  {...rest}",
      '  aria-label={`data-slot="z"`}',
      "  child={<span data-slot=\"inner\" />}",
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
    `/**\n * A gallery page.\n *\n${shows.map((s) => ` * @shows ${s}\n`).join("")} */\n${body}`;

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
    expect(ratchet(violations, { T01: { [`${TW}/cards/session-masthead.tsx`]: "reason" } })).toEqual([]);
    expect(ratchet(violations, {})).toEqual([
      `T01 ${TW}/cards/session-masthead.tsx: ${TW}/internal/tug-button`,
    ]);
  });

  test("a stale entry fails", () => {
    expect(ratchet([], { T02: { [`${TW}/tug-tab-bar.tsx`]: "reason" } })).toEqual([
      `T02 ${TW}/tug-tab-bar.tsx: allowlisted but no longer violates; remove the entry`,
    ]);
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
