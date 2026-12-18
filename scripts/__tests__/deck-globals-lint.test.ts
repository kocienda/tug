/**
 * deck-globals-lint over fixture sources: each shape the lint must refuse is
 * one problem, and the checkout's own deck is none.
 */
import { describe, expect, test } from "bun:test";
import { ALLOWED, REGISTRY, findAssignments, lintGlobals, readDeckSources } from "../deck-globals-lint";

const FILE = "tugdeck/src/lib/probe.ts";

describe("deck-globals-lint", () => {
  test("the checkout's deck is clean", () => {
    expect(lintGlobals(readDeckSources())).toEqual([]);
  });

  test("an unlisted window.__ assignment is refused", () => {
    const problems = lintGlobals([{ path: FILE, text: "window.__probe = { read };\n" }], []);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(`${FILE}:1`);
    expect(problems[0]).toContain("window.__probe");
  });

  test("the cast form, globalThis, a guarded assignment and a split line are all found", () => {
    const text = [
      "(window as { __a?: { n: number } }).__a = { n: 1 };",
      "globalThis.__b = 2;",
      'if (typeof window !== "undefined") window.__c = 3;',
      "(window as unknown as { __d?: D }).__d =",
      "  make();",
      "(window as { __e?: { a: number; b: number } }).__e = { a: 1, b: 2 };",
    ].join("\n");
    expect(findAssignments([{ path: FILE, text }]).map((a) => a.global)).toEqual(["__a", "__b", "__c", "__d", "__e"]);
  });

  test("a window.tugdeck member assignment is found", () => {
    expect(findAssignments([{ path: FILE, text: "window.tugdeck.lab = lab;\n" }]).map((a) => a.global)).toEqual([
      "tugdeck.lab",
    ]);
  });

  test("a read, a comparison and a comment are not assignments", () => {
    const text = [
      "const x = window.__probe;",
      "if (window.__tugTestMode === true) go();",
      "// window.__probe = 1;",
      " * window.__tugChainDebug = true;",
      "const f = (window.__probe) => 1;",
    ].join("\n");
    expect(findAssignments([{ path: FILE, text }])).toEqual([]);
  });

  test("the registry may install anything", () => {
    expect(lintGlobals([{ path: REGISTRY, text: "window.__deckTrace = trace;\n" }], [])).toEqual([]);
  });

  test("a listed assignment passes, and an entry matching nothing is stale", () => {
    const allowed = [
      { file: FILE, global: "__probe", reason: "a reason" },
      { file: FILE, global: "__gone", reason: "a reason" },
    ];
    const problems = lintGlobals([{ path: FILE, text: "window.__probe = 1;\n" }], allowed);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("stale");
    expect(problems[0]).toContain("__gone");
  });

  test("every allowed entry carries a reason", () => {
    for (const e of ALLOWED) expect(e.reason.trim().length).toBeGreaterThan(0);
  });
});
