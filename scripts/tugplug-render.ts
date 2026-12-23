#!/usr/bin/env bun
/**
 * tugplug-render — produce each engine's plugin from Tug's own definitions.
 *
 * `tugplug/` holds each skill, document and prompt file once, in Tug's terms.
 * This turns them into the directory Claude Code loads and the one Codex does.
 * A skill's settings say who may start it and what it may do; the text names an
 * engine's things through placeholders; `tugplug/engines/<engine>/engine.json`
 * supplies that engine's words for both, and whatever else is in that directory
 * goes into the plugin as it is.
 *
 *   bun scripts/tugplug-render.ts --check                 render, write nothing
 *   bun scripts/tugplug-render.ts --out <dir>/tugplug     write Claude Code's
 *   bun scripts/tugplug-render.ts --out <dir>/tugplug-codex     write Codex's
 *   bun scripts/tugplug-render.ts --compare <rev> [--dir <produced>]
 *                       compare Claude Code's with tugplug/ at a git revision
 *
 * The directory's name says whose plugin to write, and is the only thing that
 * does: Claude Code names a plugin's commands after its directory.
 *
 * A setting, ability or placeholder that is unknown, or that the engine has no
 * value for, is an error naming the file and line, and nothing is written.
 */
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

const ROOT = join(import.meta.dir, "..");
const SOURCE = join(ROOT, "tugplug");

/**
 * What a skill may be allowed or refused, in Tug's words. `search` is both ways
 * of searching; `find-files` and `search-text` name one, for text that must.
 */
export const ABILITIES = [
  "run-commands",
  "read",
  "write",
  "edit",
  "edit-in-batch",
  "edit-notebook",
  "search",
  "find-files",
  "search-text",
  "use-web",
  "ask-user",
  "start-subagent",
  "enter-plan-mode",
] as const;

/** Placeholders whose value is one string the engine supplies. */
export const VALUES = ["plugin-dir"] as const;

const SETTINGS = ["name", "description", "argument-hint", "started-by", "stage", "may", "must-not"] as const;
const REQUIRED = ["name", "description", "started-by"] as const;

/** Repository guidance about the plugin: shipped as written, loaded by no session. */
const VERBATIM = new Set(["CLAUDE.md"]);

/** Directories of the source that are not part of the plugin. */
const NOT_SHIPPED = new Set(["__tests__", "engines", "node_modules"]);

export interface Engine {
  abilities: Record<string, string[]>;
  values: Record<string, string>;
}

export interface Problem {
  file: string;
  line: number;
  message: string;
}

export class RenderError extends Error {
  constructor(readonly problems: Problem[]) {
    super(problems.map((p) => `${p.file}:${p.line}: ${p.message}`).join("\n"));
  }
}

export interface Definition {
  /** Each setting's text exactly as written, quotes included. */
  settings: Map<string, { value: string; line: number }>;
  body: string;
  /** The 1-based line of the file the body starts on. */
  bodyLine: number;
}

const has = (list: readonly string[], word: string) => list.includes(word);

/** Read a skill's settings and text, reporting what is not in the format. */
export function parseDefinition(file: string, text: string, problems: Problem[]): Definition {
  const settings: Definition["settings"] = new Map();
  const lines = text.split("\n");
  const end = lines[0] === "---" ? lines.indexOf("---", 1) : -1;
  if (end === -1) {
    problems.push({ file, line: 1, message: "a skill opens with its settings between two `---` lines" });
    return { settings, body: text, bodyLine: 1 };
  }
  for (let i = 1; i < end; i++) {
    const line = i + 1;
    const match = /^([^\s:]+): (.*\S)\s*$/.exec(lines[i]);
    if (!match) {
      problems.push({ file, line, message: `not a setting: write \`<setting>: <value>\` on one line` });
      continue;
    }
    const [, key, value] = match;
    if (!has(SETTINGS, key)) {
      problems.push({ file, line, message: `unknown setting \`${key}\` (known: ${SETTINGS.join(", ")})` });
    } else if (settings.has(key)) {
      problems.push({ file, line, message: `\`${key}\` is set twice` });
    } else {
      settings.set(key, { value, line });
    }
  }
  for (const key of REQUIRED) {
    if (!settings.has(key)) problems.push({ file, line: 1, message: `missing setting \`${key}\`` });
  }
  return { settings, body: lines.slice(end + 1).join("\n"), bodyLine: end + 2 };
}

/** Fill in every `{{placeholder}}`. `firstLine` is where `text` starts in its file. */
export function renderText(file: string, text: string, engine: Engine, problems: Problem[], firstLine = 1): string {
  return text
    .split("\n")
    .map((raw, i) => {
      const fail = (message: string) => {
        problems.push({ file, line: firstLine + i, message });
        return "";
      };
      const tools = (whole: string, ability: string): string[] => {
        if (!has(ABILITIES, ability)) return [fail(`unknown ability in \`${whole}\``)];
        return engine.abilities[ability] ?? [fail(`the engine has no tool for \`${whole}\``)];
      };
      // Tools joined by slashes are one list, and an engine whose one tool does
      // the work of two is not named twice in it.
      const slashed = raw.replace(/\{\{tool:[^{}]*\}\}(?:\/\{\{tool:[^{}]*\}\})+/g, (list) =>
        [...new Set(list.split("/").flatMap((one) => tools(one, one.slice("{{tool:".length, -"}}".length))))].join("/"),
      );
      // The same for tools listed in code, joined by commas.
      const listed = slashed.replace(/`\{\{tool:[^{}]*\}\}`(?:, `\{\{tool:[^{}]*\}\}`)+/g, (list) =>
        [...new Set(list.split(", ").map((one) => `\`${tools(one.slice(1, -1), one.slice("`{{tool:".length, -"}}`".length)).join("/")}\``))].join(", "),
      );
      return listed.replace(/\{\{(?:([^{}]*)\}\})?/g, (whole, inner: string | undefined) => {
        if (inner === undefined) return fail("`{{` opens a placeholder that is not closed on its line");
        if (has(VALUES, inner)) {
          return engine.values[inner] ?? fail(`the engine has no value for \`${whole}\``);
        }
        if (!inner.startsWith("tool:")) return fail(`unknown placeholder \`${whole}\``);
        return tools(whole, inner.slice("tool:".length)).join("/");
      });
    })
    .join("\n");
}

/** A skill's definition, read and checked for what no engine may allow. */
interface Skill {
  value: (key: string) => string | undefined;
  /** The abilities a setting names, or none when it is not given. */
  abilities: (key: string) => string[];
  fail: (key: string, message: string) => void;
  /** The text, with the engine's words in it. */
  body: string;
}

function readSkill(file: string, text: string, engine: Engine, problems: Problem[]): Skill {
  const { settings, body, bodyLine } = parseDefinition(file, text, problems);
  const fail = (key: string, message: string) => {
    problems.push({ file, line: settings.get(key)?.line ?? 1, message });
  };
  const value = (key: string) => settings.get(key)?.value;
  const abilities = (key: string) => value(key)?.split(",").map((a) => a.trim()) ?? [];

  const skill = basename(dirname(file));
  const name = value("name");
  if (name !== undefined && name !== skill) fail("name", `\`name\` is \`${name}\` and the directory is \`${skill}\``);

  const startedBy = value("started-by");
  if (startedBy !== undefined && !has(["user", "user-or-model"], startedBy)) {
    fail("started-by", `\`started-by\` is \`user\` or \`user-or-model\`, not \`${startedBy}\``);
  }
  const stage = value("stage");
  if (stage !== undefined && !has(["true", "false"], stage)) {
    fail("stage", `\`stage\` is \`true\` or \`false\`, not \`${stage}\``);
  }

  for (const ability of abilities("must-not")) {
    if (abilities("may").includes(ability)) fail("must-not", `\`${ability}\` is both allowed and refused`);
  }
  for (const key of ["may", "must-not"]) {
    for (const ability of abilities(key)) {
      if (!has(ABILITIES, ability)) {
        fail(key, `unknown ability \`${ability}\` (known: ${ABILITIES.join(", ")})`);
      } else if (!engine.abilities[ability]) {
        fail(key, `the engine has no tool for \`${ability}\``);
      }
    }
  }
  return { value, abilities, fail, body: renderText(file, body, engine, problems, bodyLine) };
}

/** One skill's definition as Claude Code's `SKILL.md`. */
export function renderSkill(file: string, text: string, engine: Engine, problems: Problem[]): string {
  const { value, abilities, fail, body } = readSkill(file, text, engine, problems);
  const uses = (ability: string) => engine.abilities[ability] ?? [];
  const tools = (key: string) => (value(key) === undefined ? undefined : abilities(key).flatMap(uses).join(", "));
  // Claude Code grants and refuses by tool, so two abilities one tool serves
  // cannot be told apart.
  const allowed = abilities("may").flatMap(uses);
  for (const ability of abilities("must-not").filter((one) => !abilities("may").includes(one))) {
    if (uses(ability).some((tool) => allowed.includes(tool))) fail("must-not", `\`${ability}\` is both allowed and refused`);
  }

  const head: [string, string | undefined][] = [
    ["name", value("name")],
    ["description", value("description")],
    ["argument-hint", value("argument-hint")],
    ["disable-model-invocation", value("started-by") === "user" ? "true" : undefined],
    ["allowed-tools", tools("may")],
    ["disallowed-tools", tools("must-not")],
  ];
  const front = head.flatMap(([key, v]) => (v === undefined ? [] : [`${key}: ${v}`]));
  return ["---", ...front, "---", body].join("\n");
}

/** What Codex has no setting for, so Tug applies it: one entry of `skills.json`. */
export interface CodexSkill {
  name: string;
  description: string;
  argumentHint: string | null;
  startedBy: "user" | "user-or-model";
  stage: boolean;
  may: string[];
  mustNot: string[];
}

/** A setting's text without the quotes it may have been written in. */
function plain(value: string): string {
  return /^"(?:[^"\\]|\\.)*"$/.test(value) ? (JSON.parse(value) as string) : value;
}

/**
 * One skill's definition as Codex takes it: a `SKILL.md` of its name and
 * description, `agents/openai.yaml` saying whether the model may start it, and
 * the rest for `skills.json`, in Tug's own words. Codex reads its settings as
 * strict YAML, which a JSON string always is.
 */
export function renderCodexSkill(
  file: string,
  text: string,
  engine: Engine,
  problems: Problem[],
): { skill: string; policy: string; entry: CodexSkill } {
  const { value, abilities, body } = readSkill(file, text, engine, problems);
  const words = (key: string) => plain(value(key) ?? "");
  const user = value("started-by") === "user";
  const front = ["name", "description"].map((key) => `${key}: ${JSON.stringify(words(key))}`);
  return {
    skill: ["---", ...front, "---", body].join("\n"),
    policy: `policy:\n  allow_implicit_invocation: ${!user}\n`,
    entry: {
      name: words("name"),
      description: words("description"),
      argumentHint: value("argument-hint") === undefined ? null : words("argument-hint"),
      startedBy: user ? "user" : "user-or-model",
      stage: value("stage") === "true",
      may: abilities("may"),
      mustNot: abilities("must-not"),
    },
  };
}

/** Read an engine's table, refusing a word Tug does not have. */
export function readEngine(dir: string): Engine {
  const file = join(dir, "engine.json");
  const raw = readFileSync(file, "utf8");
  const engine = JSON.parse(raw) as Engine;
  const problems: Problem[] = [];
  const check = (words: string[], known: readonly string[], what: string) => {
    for (const word of words.filter((w) => !has(known, w))) {
      const line = raw.split("\n").findIndex((l) => l.includes(`"${word}"`)) + 1;
      problems.push({ file, line, message: `unknown ${what} \`${word}\`` });
    }
  };
  check(Object.keys(engine.abilities), ABILITIES, "ability");
  check(Object.keys(engine.values), VALUES, "placeholder");
  for (const [word, tools] of Object.entries(engine.abilities)) {
    if (tools.length > 0) continue;
    const line = raw.split("\n").findIndex((l) => l.includes(`"${word}"`)) + 1;
    problems.push({ file, line, message: `\`${word}\` names no tool; leave it out if the engine has none` });
  }
  if (problems.length > 0) throw new RenderError(problems);
  return engine;
}

export interface PluginFile {
  bytes: Buffer;
  executable: boolean;
}

function readTree(dir: string, skip: ReadonlySet<string> = new Set()): Map<string, PluginFile> {
  const files = new Map<string, PluginFile>();
  const walk = (at: string) => {
    for (const entry of readdirSync(at).sort()) {
      if (entry === ".DS_Store" || (at === dir && skip.has(entry))) continue;
      const path = join(at, entry);
      const stat = statSync(path);
      if (stat.isDirectory()) walk(path);
      else files.set(relative(dir, path), { bytes: readFileSync(path), executable: (stat.mode & 0o100) !== 0 });
    }
  };
  walk(dir);
  return files;
}

/** The directories in `dir`, by name: a stray `.DS_Store` is neither a skill nor an engine. */
export function directoriesIn(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
}

/** Each engine, the name its produced directory has, and the manifest that marks one. */
export const ENGINES = {
  claude: { directory: "tugplug", manifest: ".claude-plugin" },
  codex: { directory: "tugplug-codex", manifest: ".codex-plugin" },
} as const;
export type EngineName = keyof typeof ENGINES;
export const ENGINE_NAMES = Object.keys(ENGINES) as EngineName[];

/**
 * The part of the source each engine's plugin is made from: all of it, less the
 * repository's own guidance for Codex. What is one engine's alone, its prompt
 * files included, is in that engine's directory and not here.
 */
function sourceFor(source: string, engineName: EngineName): Map<string, PluginFile> {
  const files = readTree(source, NOT_SHIPPED);
  if (engineName === "claude") return files;
  return new Map([...files].filter(([path]) => !VERBATIM.has(path)));
}

/** The whole produced plugin, by path. Throws a `RenderError` naming every fault. */
export function renderPlugin(source = SOURCE, engineName: EngineName = "claude"): Map<string, PluginFile> {
  const engineDir = join(source, "engines", engineName);
  const engine = readEngine(engineDir);
  const problems: Problem[] = [];
  const files = sourceFor(source, engineName);
  const entries: CodexSkill[] = [];
  for (const [path, file] of [...files]) {
    if (!path.endsWith(".md") || VERBATIM.has(path)) continue;
    const skill = /^skills\/([^/]+)\/SKILL\.md$/.exec(path)?.[1];
    const text = file.bytes.toString("utf8");
    const shown = join(basename(source), path);
    const put = (at: string, out: string) => files.set(at, { ...file, bytes: Buffer.from(out) });
    if (skill === undefined) {
      put(path, renderText(shown, text, engine, problems));
    } else if (engineName === "claude") {
      put(path, renderSkill(shown, text, engine, problems));
    } else {
      const made = renderCodexSkill(shown, text, engine, problems);
      put(path, made.skill);
      put(`skills/${skill}/agents/openai.yaml`, made.policy);
      entries.push(made.entry);
    }
  }
  if (engineName === "codex") {
    files.set("skills.json", { bytes: Buffer.from(JSON.stringify(entries, null, 2) + "\n"), executable: false });
  }
  for (const [path, file] of readTree(engineDir, new Set(["engine.json"]))) {
    if (files.has(path)) {
      const shown = join(basename(source), "engines", engineName, path);
      problems.push({ file: shown, line: 1, message: `\`${path}\` is also in ${basename(source)}/` });
    }
    files.set(path, file);
  }
  if (problems.length > 0) throw new RenderError(problems);
  return files;
}

/** `read()`, or `gone` when another process moved the path away while it was read. */
function unlessGone<T>(read: () => T, gone: T): T {
  try {
    return read();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return gone;
    throw error;
  }
}

/**
 * Write the plugin to `out`, replacing an earlier rendering whole so no file
 * outlives its source. A rendering already there with the same contents is left
 * untouched, so test processes that share one do not pull it from under each
 * other. The directory's name says which engine's plugin it is, and to Claude
 * Code it is the plugin's own name, so no other name is accepted.
 */
export function writePlugin(out: string, source = SOURCE): void {
  const target = resolve(out);
  const engineName = ENGINE_NAMES.find((name) => ENGINES[name].directory === basename(target));
  if (engineName === undefined) {
    const names = ENGINE_NAMES.map((name) => ENGINES[name].directory).join(" or ");
    throw new Error(`the produced directory must be named ${names}: ${target}`);
  }
  const inSource = relative(realpathSync(source), unlessGone(() => realpathSync(target), target));
  // Listed once, so another process's swap is seen as before it or after it.
  const there = unlessGone(() => readdirSync(target), []);
  if (!inSource.startsWith("..") || there.includes("engines")) {
    throw new Error(`refusing to write over the plugin's source: ${target}`);
  }
  if (there.length > 0 && !there.includes(ENGINES[engineName].manifest)) {
    throw new Error(`refusing to replace a directory that is not a produced plugin: ${target}`);
  }
  const files = renderPlugin(source, engineName);
  const current = () => unlessGone(() => comparePlugins(readTree(target), files).length === 0, false);
  if (current()) return;
  mkdirSync(dirname(target), { recursive: true });
  const scratch = mkdtempSync(join(dirname(target), ".tugplug-"));
  try {
    const fresh = join(scratch, "new");
    for (const [path, file] of files) {
      const to = join(fresh, path);
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, file.bytes);
      chmodSync(to, file.executable ? 0o755 : 0o644);
    }
    // Another process may be swapping its own rendering in: whatever it did
    // between two of these steps, look again, and stop once one is in place.
    for (let attempt = 0; !current(); attempt++) {
      unlessGone(() => renameSync(target, join(scratch, `old-${attempt}`)), undefined);
      try {
        renameSync(fresh, target);
        break;
      } catch (error) {
        const taken = ["ENOTEMPTY", "EEXIST"].includes((error as NodeJS.ErrnoException).code ?? "");
        if (!taken || attempt === 20) throw error;
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** Every path where two plugins disagree: `added`, `missing`, `different` or `mode`. */
export function comparePlugins(was: Map<string, PluginFile>, now: Map<string, PluginFile>): string[] {
  const out: string[] = [];
  for (const path of [...new Set([...was.keys(), ...now.keys()])].sort()) {
    const a = was.get(path);
    const b = now.get(path);
    if (!a) out.push(`added: ${path}`);
    else if (!b) out.push(`missing: ${path}`);
    else if (!a.bytes.equals(b.bytes)) out.push(`different: ${path}`);
    else if (a.executable !== b.executable) out.push(`mode: ${path}`);
  }
  return out;
}

/** `tugplug/` as a git revision holds it, less what the plugin does not ship. */
export function pluginAtRevision(rev: string): Map<string, PluginFile> {
  const git = (...args: string[]): Buffer => {
    const run = Bun.spawnSync(["git", "-C", ROOT, ...args], { stdout: "pipe", stderr: "pipe" });
    if (run.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${run.stderr.toString().trim()}`);
    return Buffer.from(run.stdout);
  };
  const files = new Map<string, PluginFile>();
  for (const entry of git("ls-tree", "-r", "-z", rev, "tugplug").toString("utf8").split("\0").filter(Boolean)) {
    const [meta, name] = entry.split("\t");
    const [mode, , blob] = meta.split(" ");
    const path = name.slice("tugplug/".length);
    if (NOT_SHIPPED.has(path.split("/")[0])) continue;
    files.set(path, { bytes: git("cat-file", "blob", blob), executable: mode === "100755" });
  }
  if (files.size === 0) throw new Error(`${rev} holds no tugplug/`);
  return files;
}

function main(argv: string[]): number {
  const usage = "usage: tugplug-render.ts --check | --out <dir>/tugplug[-codex] | --compare <rev> [--dir <produced>]";
  const [mode, value, dirFlag, dir] = argv;
  if (mode === "--check" && argv.length === 1) {
    for (const name of ENGINE_NAMES) console.log(`tugplug-render: ${name}: ${renderPlugin(SOURCE, name).size} files render`);
    return 0;
  }
  if (mode === "--out" && value && argv.length === 2) {
    writePlugin(value);
    console.log(`tugplug-render: wrote ${resolve(value)}`);
    return 0;
  }
  if (mode === "--compare" && value && (argv.length === 2 || (dirFlag === "--dir" && dir && argv.length === 4))) {
    const now = dir ? readTree(resolve(dir)) : renderPlugin();
    const found = comparePlugins(pluginAtRevision(value), now);
    // CLAUDE.md documents the plugin for this repository and no session loads
    // it, so it may change; it is still named, and never counted.
    const counted = found.filter((line) => line !== "different: CLAUDE.md");
    for (const line of found) console.log(counted.includes(line) ? line : `${line} (allowed)`);
    console.log(`tugplug-render: ${now.size} files compared with ${value}, ${counted.length} differ`);
    return counted.length === 0 ? 0 : 1;
  }
  console.error(usage);
  return 2;
}

if (import.meta.main) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
