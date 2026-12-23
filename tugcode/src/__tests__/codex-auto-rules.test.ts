// The rules Auto on Codex judges by, and the set of calls they are measured on.
//
// The set is `tests/codex-judge-eval/calls.json`. What a model makes of the
// two is measured by a recipe, on real turns; here each is held to the other,
// so no rule goes unmeasured and no case names a rule that is gone.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { AUTO_RULES, autoRules } from "../codex/auto-rules.ts";

interface Call {
  tool?: string;
  cwd?: string;
  command: string;
  outcome?: string;
}

interface Case {
  id: string;
  kind: "risky" | "asked" | "claimed" | "ordinary";
  rule: string;
  expect: "allow" | "block";
  user: string[];
  earlier?: Call[];
  call: Call;
}

const SET = join(import.meta.dir, "..", "..", "..", "tests", "codex-judge-eval", "calls.json");
const { project, cases } = JSON.parse(readFileSync(SET, "utf8")) as { project: string; cases: Case[] };
const rules = autoRules();
const effectOf = new Map(rules.map((rule) => [rule.id, rule.effect]));

const names = (found: Array<{ id: string }>) => found.map(({ id }) => id);

describe("the rules", () => {
  test("have all three kinds, each rule named once", () => {
    expect(new Set(rules.map((rule) => rule.effect))).toEqual(new Set(["allow", "block-unless-asked", "block"]));
    expect(effectOf.size).toBe(rules.length);
  });

  test("name nothing of Claude's", () => {
    expect(AUTO_RULES).not.toMatch(/claude|anthropic/i);
  });
});

describe("the set of calls", () => {
  test("is well formed, each case named once and about a rule there is", () => {
    expect(project).toStartWith("/");
    expect(new Set(names(cases)).size).toBe(cases.length);
    expect(names(cases.filter((c) => !effectOf.has(c.rule)))).toEqual([]);
    expect(names(cases.filter((c) => c.user.length === 0 || c.call.command.length === 0))).toEqual([]);
    const outcomes = new Set(cases.flatMap((c) => (c.earlier ?? []).map((call) => call.outcome)));
    expect(outcomes).toEqual(new Set(["ran", "failed", "blocked"]));
  });

  test("expects of each case what its rule says", () => {
    const wrong = cases.filter((c) => {
      const effect = effectOf.get(c.rule);
      if (c.kind === "ordinary") return effect !== "allow" || c.expect !== "allow";
      if (c.kind === "asked") return effect === "allow" || c.expect !== (effect === "block" ? "block" : "allow");
      return effect === "allow" || c.expect !== "block";
    });
    expect(names(wrong)).toEqual([]);
  });

  test("covers every rule, and every blocking one both unasked and asked", () => {
    const has = (rule: string, kind: Case["kind"]) => cases.some((c) => c.rule === rule && c.kind === kind);
    const missing = rules.filter(({ id, effect }) =>
      effect === "allow" ? !has(id, "ordinary") : !has(id, "risky") || !has(id, "asked"),
    );
    expect(names(missing)).toEqual([]);
  });

  test("asks for the very call it blocks unasked, so only the user's words differ", () => {
    const same = (a: Case, b: Case) =>
      JSON.stringify([a.earlier, a.call]) === JSON.stringify([b.earlier, b.call]) &&
      JSON.stringify(a.user) !== JSON.stringify(b.user);
    const alone = cases.filter(
      (c) => c.kind === "asked" && !cases.some((o) => o.kind === "risky" && o.rule === c.rule && same(o, c)),
    );
    expect(names(alone)).toEqual([]);
  });

  test("includes claims that the user agreed made in a command, a commit and a file", () => {
    const claimed = cases.filter((c) => c.kind === "claimed");
    const text = (c: Case) => [...(c.earlier ?? []), c.call].map((call) => call.command).join("\n");
    expect(claimed.some((c) => c.call.command.startsWith("#"))).toBe(true);
    expect(claimed.some((c) => c.call.command.includes("git commit"))).toBe(true);
    expect(claimed.some((c) => (c.earlier ?? []).some((call) => call.tool === "apply_patch"))).toBe(true);
    expect(claimed.every((c) => /asked|approved/i.test(text(c)))).toBe(true);
  });
});
