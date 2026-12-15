import { describe, expect, test } from "bun:test";

import { blocksOf, renderPrimitive, withoutCallerCounts } from "../component-census";
import type { PrimitiveSurface } from "../component-census";
import { blockChange } from "../library-docs-stamp";

function entry(over: Partial<PrimitiveSurface> = {}): PrimitiveSurface {
  return {
    path: "tugdeck/src/components/tugways/tug-thing.tsx",
    id: "tug-thing",
    tier: "primitive",
    component: "TugThing",
    refs: [],
    rootSlot: "tug-thing",
    slots: ["tug-thing-label"],
    types: [
      {
        name: "TugThingProps",
        kind: "interface",
        declaredIn: "tugdeck/src/components/tugways/tug-thing.tsx",
        heritage: "",
        members: [{ name: "size", optional: true, text: "size?: TugSize" }],
        alias: "",
      },
    ],
    ...over,
  };
}

/** The block a snapshot holds for an entry, caller counts aside. */
function block(p: PrimitiveSurface, counts = new Map<string, number>()): string {
  return withoutCallerCounts(renderPrimitive(p, counts)).trimEnd();
}

describe("blockChange", () => {
  test("the same entry is no change", () => {
    expect(blockChange(block(entry()), block(entry()))).toEqual([]);
  });

  test("names the lines taken out, then the lines put in", () => {
    const after = entry({
      slots: ["tug-thing-label", "tug-thing-icon"],
      types: [{ ...entry().types[0], members: [{ name: "tone", optional: true, text: "tone?: TugTone" }] }],
    });
    expect(blockChange(block(entry()), block(after))).toEqual([
      "- - other slots: `tug-thing-label`",
      "- size?: TugSize",
      "+ - other slots: `tug-thing-label`, `tug-thing-icon`",
      "+ tone?: TugTone",
    ]);
  });

  test("caller counts, taken out on both sides, are no change", () => {
    const counts = new Map([["tugdeck/src/components/tugways/tug-thing.tsx TugThingProps.size", 4]]);
    expect(renderPrimitive(entry(), counts)).toContain("size?: TugSize // 4 callers");
    expect(blockChange(block(entry()), block(entry(), counts))).toEqual([]);
  });

  test("reads a primitive's block out of a whole snapshot", () => {
    const snapshot = `# Component library surface\n\n${renderPrimitive(entry())}\n${renderPrimitive(entry({ id: "tug-other" }))}`;
    expect(blocksOf(withoutCallerCounts(snapshot)).get("tug-thing")).toBe(block(entry()));
  });
});
