/**
 * skills — Tug's skills as a Codex session runs them.
 *
 * The app ships a folder of Tug's skills in Codex's form beside the Claude
 * Code plugin (`tugplug-codex`, made by `scripts/tugplug-render.ts`). Codex is
 * pointed at its `skills/` when a session starts, and lists each skill as
 * `tugplug:<name>`, which is Tug's own name for the command on every engine
 * (`tuglaws/slash-commands.md`). What Codex has no setting for is in the
 * folder's `skills.json`, in Tug's words.
 *
 * Codex does not read a slash command out of a message. A skill is started by
 * a piece of input that names it, so a message opening with `/tugplug:<name>`
 * is turned into that piece and its arguments here, at the point of sending.
 *
 * @module codex/skills
 */

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";

import { TUG_COMMAND_PREFIX, type CapabilityCommand } from "@tugproto/outbound";

import type { ContentBlock } from "../types.ts";

/** The variable the skills' text names their folder by. Codex fills in no path itself. */
export const CODEX_PLUGIN_DIR_ENV = "TUG_CODEX_PLUGIN_DIR";

/** One of Tug's skills, as the folder describes it. */
export interface CodexSkill {
  /** Tug's name for the command, and Codex's for the skill: `tugplug:<name>`. */
  command: string;
  /** The skill's `SKILL.md`, which Codex takes beside the name. */
  path: string;
  description: string;
  argumentHint: string | null;
  /** What it may do unasked, and what it must not do at all, in Tug's words. */
  may: string[];
  mustNot: string[];
}

/** The words of a list the folder gives, or none when it gives no list. */
function words(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((word): word is string => typeof word === "string") : [];
}

/**
 * The Codex folder of the bundle `pluginDir` is in: the two are shipped side
 * by side. Links in the path are resolved, because Codex knows a skill by its
 * resolved path, and one sent by any other is taken without a word and starts
 * nothing.
 */
export function codexPluginDir(pluginDir: string): string {
  const dir = join(dirname(pluginDir), "tugplug-codex");
  try {
    return realpathSync(dir);
  } catch {
    // Not there: reading it says so.
    return dir;
  }
}

/** The folder Codex is told to look for skills in. */
export function codexSkillsRoot(dir: string): string {
  return join(dir, "skills");
}

/**
 * The skills in a Codex folder, in its own order. A folder that is missing or
 * cannot be read has none, which is said in the log: a session without Tug's
 * skills still converses and edits.
 */
export function readCodexSkills(dir: string): CodexSkill[] {
  let entries: unknown;
  try {
    entries = JSON.parse(readFileSync(join(dir, "skills.json"), "utf8"));
  } catch (err) {
    console.error(`[codex] no skills from ${dir}: ${err instanceof Error ? err.message : String(err)}`);
    return [];
  }
  const skills: CodexSkill[] = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (typeof entry?.name !== "string" || entry.name.length === 0) continue;
    const path = join(codexSkillsRoot(dir), entry.name, "SKILL.md");
    if (!existsSync(path)) {
      console.error(`[codex] ${path} is missing, so ${entry.name} is not offered`);
      continue;
    }
    skills.push({
      command: `${TUG_COMMAND_PREFIX}${entry.name}`,
      path,
      description: typeof entry.description === "string" ? entry.description : "",
      argumentHint: typeof entry.argumentHint === "string" ? entry.argumentHint : null,
      may: words(entry.may),
      mustNot: words(entry.mustNot),
    });
  }
  return skills;
}

/** The skills as the commands a session reports to the card. */
export function skillCommands(skills: readonly CodexSkill[]): CapabilityCommand[] {
  return skills.map((skill) => ({
    name: skill.command,
    ...(skill.description.length > 0 ? { description: skill.description } : {}),
    ...(skill.argumentHint !== null ? { argumentHint: skill.argumentHint } : {}),
  }));
}

/** A message that starts a skill: which, and the message without the command. */
export interface SkillCall {
  skill: CodexSkill;
  /** What came after the command, as it was typed. */
  rest: ContentBlock[];
}

/** A command at the head of a message, and the space after it. */
const LEADING_COMMAND = /^\s*\/(\S+)(?:\s+|$)/;

/**
 * The skill a message opens with, or `null` when it opens with none of
 * `skills`. A command anywhere else in a message is words, as it is to Claude
 * Code.
 */
export function skillCall(content: readonly ContentBlock[], skills: readonly CodexSkill[]): SkillCall | null {
  const [first, ...after] = content;
  if (first === undefined || first.type !== "text") return null;
  const head = LEADING_COMMAND.exec(first.text);
  const skill = head === null ? undefined : skills.find((s) => s.command === head[1]);
  if (head === null || skill === undefined) return null;
  const args = first.text.slice(head[0].length);
  return { skill, rest: args.length > 0 ? [{ ...first, text: args }, ...after] : after };
}
