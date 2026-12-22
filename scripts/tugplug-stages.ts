#!/usr/bin/env bun
/**
 * tugplug-stages — which skills are an arc's stages is said once, by
 * `stage: true` in the skill's own definition. The deck repeats it, to keep the
 * stages out of the popup, and the wheel repeats it, to name each one in its
 * prompts. This fails when either disagrees with the definitions.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CLAUDE_INTERNAL_SLASH_COMMANDS, UNLISTED_SLASH_COMMANDS } from "../tugdeck/src/lib/slash-supported";
import { directoriesIn, parseDefinition, type Problem, RenderError } from "./tugplug-render";

const ROOT = join(import.meta.dir, "..");
const WHEEL = "tugrust/crates/tugcast/src/wheel/prompt.rs";

/** The skills marked `stage: true`, by name. */
export function markedStages(skillsDir = join(ROOT, "tugplug/skills")): string[] {
  const problems: Problem[] = [];
  const stages: string[] = [];
  for (const name of directoriesIn(skillsDir)) {
    const file = join(skillsDir, name, "SKILL.md");
    const { settings } = parseDefinition(file, readFileSync(file, "utf8"), problems);
    if (settings.get("stage")?.value === "true") stages.push(name);
  }
  if (problems.length > 0) throw new RenderError(problems);
  return stages;
}

/** The deck's unlisted commands, less the ones that are claude's own. */
export function deckStages(unlisted: Iterable<string>, claudes: readonly string[]): string[] {
  return [...unlisted].filter((name) => !claudes.includes(name));
}

/** Every `/tugplug:<name>` the wheel's code sends; its comments and tests send none. */
export function wheelStages(rust: string): string[] {
  const code = rust.split("#[cfg(test)]")[0].replace(/^\s*\/\/.*$/gm, "");
  return [...new Set([...code.matchAll(/\/tugplug:([a-z0-9-]+)/g)].map((m) => m[1]))];
}

/** What `named` in `file` gets wrong about `stages`, a line for each. */
export function stageDisagreements(stages: string[], file: string, named: string[]): string[] {
  return [
    ...stages.filter((s) => !named.includes(s)).map((s) => `${file}: does not name \`${s}\`, which is marked \`stage: true\``),
    ...named.filter((s) => !stages.includes(s)).map((s) => `${file}: names \`${s}\`, which no skill marked \`stage: true\` is called`),
  ];
}

export function checkStages(): string[] {
  const stages = markedStages();
  if (stages.length === 0) return ["tugplug/skills: no skill is marked `stage: true`"];
  return [
    ...stageDisagreements(
      stages,
      "tugdeck/src/lib/slash-supported.ts",
      deckStages(UNLISTED_SLASH_COMMANDS, CLAUDE_INTERNAL_SLASH_COMMANDS),
    ),
    ...stageDisagreements(stages, WHEEL, wheelStages(readFileSync(join(ROOT, WHEEL), "utf8"))),
  ];
}

if (import.meta.main) {
  const failures = checkStages();
  for (const f of failures) console.error(f);
  if (failures.length > 0) process.exit(1);
  console.log("tugplug-stages: the deck and the wheel name the skills marked as stages");
}
