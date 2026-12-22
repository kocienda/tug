#!/usr/bin/env bun
/**
 * tugplug-lint — two contracts over the plugin's text.
 *
 * It ships inside Tug.app to projects that are not this one, so nothing in it
 * may lean on this repository or this machine. Those rules read the source and
 * the plugin rendered from it, since the rendering is what ships.
 *
 * Its source is written for any engine, so outside `engines/` it may not spell
 * an engine's variables, tools or name; a definition says `{{tool:read}}` and
 * the engine's own table supplies the word. Those rules read the source alone.
 *
 * Contract: tugplug/CLAUDE.md, "The standalone contract". That file is repo
 * guidance about the plugin rather than a skill the model runs, and it is the
 * one file here allowed to name what the rules forbid.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { directoriesIn, readEngine, renderPlugin } from "./tugplug-render";

const ROOT = join(import.meta.dir, "..");
const CAPABILITIES = join(ROOT, "capabilities");
const PLUGIN = join(ROOT, "tugplug");

interface Rule {
  name: string;
  /** Tested per line, against the line with any shell comment stripped. */
  pattern: RegExp;
  /** Only files with one of these extensions. */
  only?: string[];
  why: string;
}

const RULES: Rule[] = [
  {
    name: "just-recipe",
    pattern: /`just\s|^\s*just\s+[a-z][a-z0-9-]*\b/,
    why: "a `just` recipe exists only in this checkout; the build and the checks are the project's to declare in .tugtool/config.toml",
  },
  {
    name: "repo-source-path",
    pattern: /\b(tugdeck|tugrust|tugcode|tugapp|tests\/app-test)\//,
    why: "a path into this source tree does not exist in a user's project",
  },
  {
    name: "machine-path",
    pattern: /\/Users\/|kocienda|~\/\.local\/bin/,
    why: "a path on the author's machine",
  },
  {
    name: "this-repository",
    pattern: /[Ii]n this (repository|repo)\b|[Ii]n Tug(tool)?(?![\w.])|\bexemplar\b/,
    why: "a skill runs in the user's project; what is true here is not true there",
  },
  {
    name: "tuglaws",
    pattern: /tuglaws\//,
    why: "tuglaws/ exists only in this checkout; doctrine ships in the plugin, and a project's own supplement and laws arrive through `tugtool arc config`",
  },
  {
    name: "jq",
    pattern: /(^|[\s|(;&])jq(\s|$)/,
    only: [".sh"],
    why: "jq is not in the bundle; hook decisions are computed by `tugtool hook`",
  },
];

/** Text that names Claude and has to, with why. Only the quoted text is excused. */
export interface Exception {
  file: string;
  text: string;
  why: string;
}

export const EXCEPTIONS: Exception[] = [
  {
    file: "ask-user-question.md",
    text: "**upstream by Claude Code's own schema**",
    why: "says whose limit the question's shape is, so nobody looks for it in Tug",
  },
  {
    file: "ask-user-question.md",
    text: "inside Claude Code *before* the request",
    why: "says where an oversized call fails, which is before Tug sees it",
  },
  {
    file: "tool-calls.md",
    text: "Claude Code moves it to the background instead of ending it",
    why: "describes what Claude Code does to a call that outlives its timeout",
  },
  {
    file: "skills/arc-devise/SKILL.md",
    text: "to avoid colliding with Claude Code's built-in",
    why: "the reason for the skill's name is a command of Claude Code's",
  },
  {
    file: "skills/arc/SKILL.md",
    text: "on a fresh claude session",
    why: "the text a session is given today, kept to the byte",
  },
  {
    file: "skills/draft/SKILL.md",
    text: '"Co-Authored-By: Claude <noreply@anthropic.com>"',
    why: "quotes the attribution line a draft must not carry",
  },
];

/** Claude tools the capture does not list because a setting or version hides them. */
const UNCAPTURED_TOOLS = ["Agent", "BashOutput", "KillShell", "TodoWrite"];

/** Every tool name: the engines' tables, and the tools the latest claude reported. */
export function toolNames(pluginDir = PLUGIN): string[] {
  const names = new Set(UNCAPTURED_TOOLS);
  for (const engine of directoriesIn(join(pluginDir, "engines"))) {
    for (const tools of Object.values(readEngine(join(pluginDir, "engines", engine)).abilities)) {
      for (const tool of tools) names.add(tool);
    }
  }
  const latest = readFileSync(join(CAPABILITIES, "LATEST"), "utf8").trim();
  const captured = readFileSync(join(CAPABILITIES, latest, "system-metadata.jsonl"), "utf8");
  const tools = captured.split("\n").filter(Boolean).flatMap((l) => (JSON.parse(l) as { tools?: string[] }).tools ?? []);
  if (tools.length === 0) throw new Error(`capabilities/${latest} lists no tools`);
  for (const tool of tools) if (!tool.startsWith("mcp__")) names.add(tool);
  return [...names].sort();
}

/** One-word names that are not also English words, so any use is the tool. */
const ONLY_A_TOOL = new Set(["Bash", "Glob", "Grep"]);

/**
 * Whether a line names `tool`. `MultiEdit` can only be a tool; `Read` also opens
 * sentences, so it counts in code, joined to another by a slash, before a word
 * like "tool" or "call", as a possessive, or capitalized after a lower-case word
 * or one that opens a sentence about a tool, as in "Use Read".
 */
export function namesTool(line: string, tool: string): boolean {
  if (!/^[A-Z][a-z]+$/.test(tool) || ONLY_A_TOOL.has(tool)) return new RegExp(`\\b${tool}\\b`).test(line);
  return new RegExp(
    [
      `\`${tool}[\`(]`,
      `(?:\\b[A-Z][A-Za-z]+|\\}\\})/${tool}\\b`,
      `\\b${tool}/(?:[A-Z]|\\{\\{)`,
      `\\b${tool} (?:tool|call|block|input)s?\\b`,
      `\\b${tool}['’]s\\b`,
      `(?<![\\w/-])(?:[a-z]+,?|An?|Call|Run|The|Use|With) ${tool}\\b`,
    ].join("|"),
  ).test(line);
}

const failure = (at: string, rule: string, why: string, line: string) =>
  `${at}: [${rule}] ${why}\n    ${line.trim().slice(0, 140)}`;

/** The engine rules over the source, `files` by path from the plugin's root. */
function lintEngineNames(files: Map<string, string>, tools: string[], exceptions: Exception[]): string[] {
  const failures: string[] = [];
  const unused = new Set(exceptions);
  for (const [rel, original] of files) {
    if (rel === "CLAUDE.md" || rel.startsWith("engines/")) continue;
    let text = original;
    for (const exception of exceptions) {
      if (exception.file !== rel || !text.includes(exception.text)) continue;
      unused.delete(exception);
      text = text.replaceAll(exception.text, "…");
    }
    const raw = original.split("\n");
    text.split("\n").forEach((line, i) => {
      const fail = (rule: string, why: string) => failures.push(failure(`${rel}:${i + 1}`, rule, why, raw[i]));
      const variable = /\bCLAUDE_\w*/.exec(line)?.[0];
      if (variable) fail("engine-variable", `\`${variable}\` is Claude's; write \`{{plugin-dir}}\`, or keep it under engines/claude/`);
      for (const tool of tools.filter((t) => namesTool(line, t))) {
        fail("engine-tool", `\`${tool}\` is Claude's name for a tool; write \`{{tool:<ability>}}\``);
      }
      // `CLAUDE.md` is a file a user's project keeps, not a name for the engine.
      if (/\bclaude\b(?!\.md\b)/i.test(line)) {
        fail("engine-name", "names one engine in text every engine is given; a sentence that must goes in EXCEPTIONS with its reason");
      }
    });
  }
  for (const { file, text } of unused) {
    failures.push(failure(file, "stale-exception", "the lint excuses text this file does not have", text));
  }
  return failures;
}

const LINTED = /\.(md|sh|json)$/;

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) {
      if (entry === "__tests__" || entry === "node_modules") continue;
      walk(p, out);
    } else if (LINTED.test(entry)) {
      out.push(p);
    }
  }
  return out;
}

function stripShellComment(line: string, ext: string): string {
  return ext === ".sh" ? line.replace(/^\s*#.*$/, "") : line;
}

/** The standalone rules over `files`, by path from the plugin's root. */
function lintStandalone(files: Map<string, string>): string[] {
  const failures: string[] = [];
  for (const [rel, text] of files) {
    if (rel === "CLAUDE.md") continue;
    const ext = rel.slice(rel.lastIndexOf("."));
    const lines = text.split("\n");
    for (const rule of RULES) {
      if (rule.only && !rule.only.includes(ext)) continue;
      lines.forEach((raw, i) => {
        const line = stripShellComment(raw, ext);
        if (rule.pattern.test(line)) {
          failures.push(failure(`${rel}:${i + 1}`, rule.name, rule.why, raw));
        }
      });
    }
  }
  return failures;
}

export function lintPlugin(pluginDir = PLUGIN, exceptions = EXCEPTIONS): string[] {
  const source = new Map(walk(pluginDir).map((file) => [relative(pluginDir, file), readFileSync(file, "utf8")]));
  const failures = [...lintStandalone(source), ...lintEngineNames(source, toolNames(pluginDir), exceptions)];
  const produced = new Map<string, string>();
  try {
    for (const [path, file] of renderPlugin(pluginDir)) {
      if (LINTED.test(path)) produced.set(path, file.bytes.toString("utf8"));
    }
  } catch (error) {
    return [...failures, `the plugin does not render, so what ships was not checked\n    ${(error as Error).message}`];
  }
  // A line the source already failed on is not reported a second time.
  const known = new Set(failures);
  return [...failures, ...lintStandalone(produced).filter((f) => !known.has(f)).map((f) => `produced ${f}`)];
}

if (import.meta.main) {
  const failures = lintPlugin();
  if (failures.length > 0) {
    console.error(`tugplug-lint: ${failures.length} violation(s) in tugplug/\n`);
    for (const f of failures) console.error(f);
    process.exit(1);
  }
  console.log("tugplug-lint: tugplug/ depends on nothing outside the bundle, and names no engine outside engines/");
}
