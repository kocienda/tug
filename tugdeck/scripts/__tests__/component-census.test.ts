import { describe, expect, test } from "bun:test";

import {
  callerCounts,
  census,
  censusEntryHash,
  jsxAttributes,
  normalizeType,
  parseMembers,
  propNames,
  renderPropNames,
  renderPrimitive,
  renderSurface,
  slotLiterals,
  surfaceId,
  surfaceJson,
  surfaceStaleness,
  surfaceTypesOf,
} from "../component-census";

const TW = "tugdeck/src/components/tugways";

const BUTTON = `/**
 * TugWidget — a widget.
 */
import React from "react";
import { cn } from "@/lib/utils";

export interface TugWidgetProps extends React.ComponentPropsWithoutRef<"div"> {
  /** The size. */
  size?: "sm" | "md";
  onWidgetChange?: (
    value: number,
    reason: string,
  ) => void;
  tone?:
    | "quiet"
    | "loud";
  readonly label: string;
  measure(width: number): number;
}

export interface TugWidgetHandle {
  focus(): void;
}

interface LocalProps {
  hidden: boolean;
}

export type TugWidgetMode = "a" | "b";

export const TugWidget = React.forwardRef<TugWidgetHandle, TugWidgetProps>(function TugWidget(props, ref) {
  const { className, ...rest } = props;
  return (
    <div data-slot="tug-widget" className={cn("tug-widget", className)} {...rest}>
      <span data-slot={open ? "tug-widget-open" : "tug-widget-shut"} />
    </div>
  );
});
`;

describe("normalizeType", () => {
  test("collapses whitespace and the spacing brackets leave", () => {
    expect(normalizeType("(\n  value: number,\n  reason: string,\n) => void")).toBe("(value: number, reason: string) => void");
  });

  test("drops a leading union bar", () => {
    expect(normalizeType("\n  | \"a\"\n  | \"b\"")).toBe('"a" | "b"');
    expect(normalizeType('tone?:\n    | "quiet"\n    | "loud"')).toBe('tone?: "quiet" | "loud"');
  });
});

describe("parseMembers", () => {
  test("keeps a multi-line callback and a multi-line union whole", () => {
    const members = surfaceTypesOf(`${TW}/tug-widget.tsx`, BUTTON).find((t) => t.name === "TugWidgetProps")?.members ?? [];
    expect(members.map((m) => m.text)).toEqual([
      'size?: "sm" | "md"',
      "onWidgetChange?: (value: number, reason: string) => void",
      'tone?: "quiet" | "loud"',
      "readonly label: string",
      "measure(width: number): number",
    ]);
    expect(members.map((m) => [m.name, m.optional])).toEqual([
      ["size", true],
      ["onWidgetChange", true],
      ["tone", true],
      ["label", false],
      ["measure", false],
    ]);
  });

  test("reads a quoted member's name without its quotes", () => {
    expect(parseMembers('\n  "data-testid"?: string;\n')[0]).toMatchObject({ name: "data-testid", text: '"data-testid"?: string' });
  });

  test("splits members with no semicolons on their line breaks", () => {
    expect(parseMembers("\n  a: string\n  b?: number\n").map((m) => m.text)).toEqual(["a: string", "b?: number"]);
  });

  test("does not split inside an object type", () => {
    expect(parseMembers("\n  opts?: {\n    a: string;\n    b: number;\n  };\n").map((m) => m.text)).toEqual([
      "opts?: {a: string; b: number}",
    ]);
  });
});

describe("surfaceTypesOf", () => {
  test("reads exported Props, Handle and Delegate types, and nothing else", () => {
    const types = surfaceTypesOf(`${TW}/tug-widget.tsx`, BUTTON);
    expect(types.map((t) => t.name).sort()).toEqual(["TugWidgetHandle", "TugWidgetProps"]);
    expect(types.find((t) => t.name === "TugWidgetProps")?.heritage).toBe('React.ComponentPropsWithoutRef<"div">');
  });

  test("steps over generic parameters with defaults", () => {
    const src = `export interface TugGridProps<\n  T extends Row = Row,\n> extends React.HTMLAttributes<HTMLDivElement> {\n  rows: T[];\n}\n`;
    const [t] = surfaceTypesOf(`${TW}/tug-grid.tsx`, src);
    expect(t.heritage).toBe("React.HTMLAttributes<HTMLDivElement>");
    expect(t.members.map((m) => m.text)).toEqual(["rows: T[]"]);
  });

  test("reads an exported alias to its end", () => {
    const src = `export type TugPickProps =\n  | TugPickOneProps\n  | TugPickManyProps;\nexport const x = 1;\n`;
    const [t] = surfaceTypesOf(`${TW}/tug-pick.tsx`, src);
    expect(t).toMatchObject({ kind: "type", alias: "TugPickOneProps | TugPickManyProps" });
  });

  test("reads an unexported base a surface type extends, through an alias", () => {
    const src = [
      "interface TugPickCommonProps {\n  items: string[];\n}",
      "interface TugPickPrivateProps {\n  secret: string;\n}",
      "export interface TugPickOneProps extends TugPickCommonProps {\n  value: string;\n}",
      "export type TugPickProps = TugPickOneProps;",
    ].join("\n");
    const types = surfaceTypesOf(`${TW}/tug-pick.tsx`, src);
    expect(types.map((t) => t.name).sort()).toEqual(["TugPickCommonProps", "TugPickOneProps", "TugPickProps"]);
    expect(types.find((t) => t.name === "TugPickCommonProps")?.members.map((m) => m.name)).toEqual(["items"]);
  });
});

describe("slotLiterals", () => {
  test("reads literal, conditional and object-key slots, and ignores comments", () => {
    const src = `// data-slot="tug-ghost"\n<div data-slot="tug-a" />\n<i data-slot={on ? "tug-b" : "tug-c"} />\nconst p = { "data-slot": "tug-d" };\n`;
    expect(slotLiterals(src)).toEqual(["tug-a", "tug-b", "tug-c", "tug-d"]);
  });
});

describe("census", () => {
  test("records tier, component, ref, slots and surface types", () => {
    const [p] = census([{ path: `${TW}/tug-widget.tsx`, source: BUTTON }]);
    expect(p).toMatchObject({
      id: "tug-widget",
      tier: "primitive",
      component: "TugWidget",
      refs: ["TugWidgetHandle"],
      rootSlot: "tug-widget",
      slots: ["tug-widget-open", "tug-widget-shut"],
    });
  });

  test("names a building block under internal/ and skips non-primitives", () => {
    const out = census([
      { path: `${TW}/internal/tug-part.tsx`, source: "export const helper = 1;\n" },
      { path: `${TW}/cards/settings-card.tsx`, source: BUTTON },
    ]);
    expect(out.map((p) => [p.id, p.tier, p.component, p.rootSlot])).toEqual([["internal/tug-part", "internal", null, null]]);
  });

  test("reads a type a split primitive re-exports from its part, under its exported name", () => {
    const entry = `export type { TugSplitHandle as TugSplitApi, TugSplitProps, TugSplitRow } from "./tug-split/types";\n`;
    const types = `export interface TugSplitProps { rows: number }\nexport interface TugSplitHandle { reset(): void }\nexport interface TugSplitRow { id: string }\n`;
    const [p] = census([
      { path: `${TW}/tug-split.tsx`, source: entry },
      { path: `${TW}/tug-split/types.ts`, source: types },
    ]);
    expect(p.types.map((t) => [t.name, t.declaredIn])).toEqual([["TugSplitProps", `${TW}/tug-split/types.ts`]]);
  });

  test("surfaceId tells the two tiers apart", () => {
    expect(surfaceId(`${TW}/tug-box.tsx`)).toBe("tug-box");
    expect(surfaceId(`${TW}/internal/tug-box-context.tsx`)).toBe("internal/tug-box-context");
  });
});

describe("rendering and staleness", () => {
  const before = census([{ path: `${TW}/tug-widget.tsx`, source: BUTTON }]);
  const text = renderSurface(before);

  test("each primitive is one block under its own heading", () => {
    const block = renderPrimitive(before[0]);
    expect(block.startsWith("## tug-widget\n")).toBe(true);
    expect(block).toContain("### TugWidgetProps extends `React.ComponentPropsWithoutRef<\"div\">`");
    expect(text).toContain(block);
  });

  test("an identical snapshot is current", () => {
    expect(surfaceStaleness(text, text)).toEqual([]);
  });

  test("a missing snapshot is a problem naming the command", () => {
    expect(surfaceStaleness(null, text)[0]).toContain("missing; run `bun run census:write`");
  });

  test("a stale snapshot names the primitives whose blocks moved", () => {
    const changed = renderSurface(
      census([
        { path: `${TW}/tug-widget.tsx`, source: BUTTON.replace('"sm" | "md"', '"sm" | "md" | "lg"') },
        { path: `${TW}/tug-other.tsx`, source: "export const x = 1;\n" },
      ]),
    );
    expect(surfaceStaleness(text, changed)).toEqual([
      "tugdeck/scripts/component-surface.md: stale (+tug-other, tug-widget); run `bun run census:write` in tugdeck and review the diff",
    ]);
    expect(surfaceStaleness(changed, text)[0]).toContain("(tug-widget, -tug-other)");
  });
});

describe("caller counts", () => {
  test("a tag's attributes are read past type arguments, values, spreads and comments", () => {
    const source = `
      <TugWidget<Row> size="sm" {...rest} onWidgetChange={(v) => { if (v > 1) go(); }} />
      <TugWidget
        // it's a comment with an apostrophe
        tone={x ? "quiet" : "loud"}
        label='a > b'
      >child</TugWidget>
      <TugWidgetHandle />`;
    expect(jsxAttributes(source, "TugWidget")).toEqual([
      ["size", "onWidgetChange"],
      ["tone", "label"],
    ]);
  });

  test("each props member counts the tags outside the gallery and the tests that pass it, extenders included", () => {
    const surface = census([{ path: `${TW}/tug-widget.tsx`, source: BUTTON }]);
    const files = [
      { path: `${TW}/tug-widget.tsx`, source: BUTTON },
      { path: "tugdeck/src/components/cards/a.tsx", source: `<TugWidget size="sm" label="a" /><TugWidget label="b" />` },
      {
        path: "tugdeck/src/components/cards/b.tsx",
        source: `export interface FancyWidgetProps extends Omit<TugWidgetProps, "tone"> { x?: number }\n<FancyWidget size="md" />`,
      },
      { path: `${TW}/cards/gallery-tug-widget.tsx`, source: `<TugWidget tone="loud" />` },
      { path: "tugdeck/src/components/cards/__tests__/a.test.tsx", source: `<TugWidget tone="loud" />` },
    ];
    const counts = callerCounts(surface, files);
    const key = (m: string) => `${TW}/tug-widget.tsx TugWidgetProps.${m}`;
    expect(counts.get(key("size"))).toBe(2);
    expect(counts.get(key("label"))).toBe(2);
    expect(counts.get(key("tone"))).toBe(0);
    expect(renderSurface(surface, counts)).toContain('size?: "sm" | "md" // 2 callers');
  });

  test("a snapshot whose counts alone moved is current", () => {
    const surface = census([{ path: `${TW}/tug-widget.tsx`, source: BUTTON }]);
    const key = `${TW}/tug-widget.tsx TugWidgetProps.size`;
    const one = renderSurface(surface, new Map([[key, 1]]));
    const five = renderSurface(surface, new Map([[key, 5]]));
    expect(one).toContain("// 1 caller\n");
    expect(surfaceStaleness(one, five)).toEqual([]);
    expect(surfaceStaleness(one, renderSurface(surface))).toEqual([]);
  });
});

describe("propNames", () => {
  const files = [
    {
      path: `${TW}/tug-alpha.tsx`,
      source: `export interface TugAlphaProps extends React.ComponentPropsWithoutRef<"div"> {\n  layout?: "row" | "column";\n  variant?: string;\n  onAlpha?: () => void;\n}\nexport interface TugAlphaItemProps {\n  layout?: string;\n}\nexport interface TugAlphaHandle {\n  layout(): void;\n}\ninterface LocalProps {\n  layout: string;\n}\n`,
    },
    {
      path: `${TW}/tug-beta.tsx`,
      source: `export interface TugBetaProps {\n  variant?: "a" | "b";\n  layout?: string;\n}\n`,
    },
    { path: `${TW}/tug-gamma.tsx`, source: `export type { TugBetaProps } from "./tug-beta";\nexport interface TugGammaProps { tone: string }\n` },
  ];
  const uses = propNames(census(files));

  test("counts each name by the Tug…Props interfaces that declare it, most first", () => {
    expect(uses.map((u) => [u.name, u.interfaces])).toEqual([
      ["layout", ["TugAlphaItemProps", "TugAlphaProps", "TugBetaProps"]],
      ["variant", ["TugAlphaProps", "TugBetaProps"]],
      ["onAlpha", ["TugAlphaProps"]],
      ["tone", ["TugGammaProps"]],
    ]);
  });

  test("reads no handle, no unexported interface, and counts a re-exported interface once", () => {
    expect(uses.find((u) => u.name === "layout")?.primitives).toEqual(["tug-alpha", "tug-beta", "tug-gamma"]);
  });

  test("the report opens on its counts", () => {
    expect(renderPropNames(uses).split("\n").slice(0, 2)).toEqual([
      "prop names: 4 distinct across 4 Tug…Props interfaces; 2 declared by one interface only",
      "layout (3): TugAlphaItemProps, TugAlphaProps, TugBetaProps",
    ]);
  });
});

describe("census JSON and entry hash", () => {
  const OTHER = `export interface TugOtherProps {\n  quiet?: boolean;\n}\nexport const TugOther = () => <span data-slot="tug-other" />;\n`;
  const build = (button: string, other: string) =>
    census([
      { path: `${TW}/tug-widget.tsx`, source: button },
      { path: `${TW}/tug-other.tsx`, source: other },
    ]);

  test("parses, keeps its keys in a fixed order, and is stable across calls", () => {
    const surface = build(BUTTON, OTHER);
    const text = surfaceJson(surface);
    expect(text.endsWith("}\n")).toBe(true);
    expect(surfaceJson(surface)).toBe(text);
    const doc = JSON.parse(text);
    expect(Object.keys(doc)).toEqual(["census", "primitives"]);
    expect(doc.census).toBe(1);
    expect(doc.primitives.map((p: { id: string }) => p.id)).toEqual(["tug-other", "tug-widget"]);
    const widget = doc.primitives[1];
    expect(Object.keys(widget)).toEqual(["id", "path", "tier", "component", "refs", "rootSlot", "slots", "types"]);
    expect(Object.keys(widget.types[0])).toEqual(["name", "kind", "declaredIn", "heritage", "members", "alias"]);
    const props = widget.types.find((t: { name: string }) => t.name === "TugWidgetProps");
    expect(Object.keys(props.members[0])).toEqual(["name", "optional", "text"]);
  });

  test("carries no caller counts", () => {
    expect(surfaceJson(build(BUTTON, OTHER))).not.toMatch(/caller/);
  });

  test("an entry's hash moves with its own member's type and not with another primitive", () => {
    const [, widget] = build(BUTTON, OTHER);
    const hash = censusEntryHash(widget);
    expect(hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(censusEntryHash(build(BUTTON, OTHER)[1])).toBe(hash);
    const [, retyped] = build(BUTTON.replace(`size?: "sm" | "md";`, `size?: "sm" | "md" | "lg";`), OTHER);
    expect(censusEntryHash(retyped)).not.toBe(hash);
    const [, beside] = build(BUTTON, OTHER.replace("quiet?: boolean;", "quiet?: boolean;\n  loud?: boolean;"));
    expect(censusEntryHash(beside)).toBe(hash);
  });
});
