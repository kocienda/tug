/**
 * tugplug-stages: the deck's list and the wheel's prompts each name exactly the
 * skills marked as stages, and a missing or an extra one is caught in either.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkStages, deckStages, markedStages, stageDisagreements, wheelStages } from "../tugplug-stages";

const STAGES = ["arc-audit", "arc-implement"];

const wheel = (...names: string[]) =>
  [
    "/// The ask is `/tugplug:in-a-doc-comment`.",
    "fn ask(arc: &str) -> String {",
    ...names.map((n) => `    format!("/tugplug:${n} {arc}");`),
    "}",
    "#[cfg(test)]",
    'const ASK: &str = "/tugplug:in-a-test";',
  ].join("\n");

const deck = (...names: string[]) => deckStages(new Set([...names, "__internal"]), ["__internal"]);

describe("stage names", () => {
  test("are read from the skills' own directories, past a file Finder left", () => {
    const skills = mkdtempSync(join(tmpdir(), "tugplug-stages-"));
    mkdirSync(join(skills, "arc-audit"));
    writeFileSync(
      join(skills, "arc-audit/SKILL.md"),
      "---\nname: arc-audit\ndescription: d\nstarted-by: user\nstage: true\n---\n",
    );
    writeFileSync(join(skills, ".DS_Store"), "");
    expect(markedStages(skills)).toEqual(["arc-audit"]);
    rmSync(skills, { recursive: true });
  });

  test("this checkout's deck and wheel agree with the skills", () => {
    expect(checkStages()).toEqual([]);
  });

  for (const [where, read] of [
    ["deck", deck],
    ["wheel", (...names: string[]) => wheelStages(wheel(...names))],
  ] as const) {
    test(`the ${where} naming exactly the stages passes`, () => {
      expect(stageDisagreements(STAGES, where, read("arc-implement", "arc-audit"))).toEqual([]);
    });

    test(`a stage the ${where} leaves out is named`, () => {
      expect(stageDisagreements(STAGES, where, read("arc-implement"))).toEqual([
        `${where}: does not name \`arc-audit\`, which is marked \`stage: true\``,
      ]);
    });

    test(`a stage the ${where} adds is named`, () => {
      expect(stageDisagreements(STAGES, where, read("arc-implement", "arc-audit", "arc-polish"))).toEqual([
        `${where}: names \`arc-polish\`, which no skill marked \`stage: true\` is called`,
      ]);
    });
  }
});
