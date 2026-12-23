/**
 * access — which of Codex's questions Tug answers itself.
 *
 * With no sandbox, Codex is told to ask before everything it does, a plain
 * read among them. Claude Code asks about far less, so what it would not have
 * asked is answered here and never reaches the card: what the running skill
 * `may` do, a plain read, and an edit in a mode that takes edits. A command
 * the hook approves on Claude Code is the fourth, and `tugtool` itself is
 * asked about that one ({@link askTugtool}).
 *
 * The rule throughout is that doubt asks. Codex's own word for a command
 * counts for nothing: it calls `find . -name x -delete` a search, and
 * `git status` unknown.
 *
 * @module codex/access
 */

import { mkdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

import type { ToolUse } from "./mapping.ts";

// ---------------------------------------------------------------------------
// Reading a command line
// ---------------------------------------------------------------------------

/** One command of a line, as the words the shell would hand it. */
type Words = string[];

/**
 * Characters that, bare, make a shell do more than split words: expand,
 * redirect, group, substitute. A line holding one is not read.
 */
const SHELL_SYNTAX = new Set("$`<>(){}!#^");

/** A redirect that keeps nothing: output thrown away, or one stream sent to the other. */
const HARMLESS_REDIRECT = /^>(?:&[12]| ?\/dev\/null)(?=[\s;|&]|$)/;

/** Characters that match file names, whose expansion is a word of its own. */
const GLOB = new Set("*?[");

/**
 * The commands of a line, split at `|`, `&&`, `||`, `;` and newlines, each as
 * its words with the quotes removed. `null` when the line holds anything this
 * reading is not certain of.
 */
export function shellCommands(line: string): Words[] | null {
  const commands: Words[] = [];
  let words: Words = [];
  let word: string | null = null;
  const endWord = () => {
    if (word !== null) words.push(word);
    word = null;
  };
  const endCommand = () => {
    endWord();
    if (words.length > 0) commands.push(words);
    words = [];
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === "'") {
      const end = line.indexOf("'", i + 1);
      if (end < 0) return null;
      word = (word ?? "") + line.slice(i + 1, end);
      i = end;
    } else if (c === '"') {
      word ??= "";
      for (i++; i < line.length && line[i] !== '"'; i++) {
        if (line[i] === "$" || line[i] === "`") return null;
        if (line[i] === "\\" && /["\\$`]/.test(line[i + 1] ?? "")) i++;
        else if (line[i] === "\\" && line[i + 1] === "\n") return null;
        word += line[i];
      }
      if (i >= line.length) return null;
    } else if (c === "\\") {
      const next = line[++i];
      if (next === undefined || next === "\n") return null;
      word = (word ?? "") + next;
    } else if (c === " " || c === "\t") {
      endWord();
    } else if (c === "|" || c === "&") {
      if (line[i + 1] === c) i++;
      // A lone `&` leaves a command running.
      else if (c === "&") return null;
      endCommand();
    } else if (c === ";" || c === "\n") {
      endCommand();
    } else if (c === ">" && (word === null || word === "1" || word === "2")) {
      const redirect = HARMLESS_REDIRECT.exec(line.slice(i));
      if (redirect === null) return null;
      word = null;
      i += redirect[0].length - 1;
    } else if (SHELL_SYNTAX.has(c)) {
      return null;
    } else if (GLOB.has(c)) {
      // A name it matches could be an option, unless the word already began.
      if (word === null || word.length === 0 || word.startsWith("-")) return null;
      word += c;
    } else {
      word = (word ?? "") + c;
    }
  }
  endCommand();
  return commands;
}

/**
 * The line a shell was given, out of the `/bin/zsh -lc '<line>'` Codex
 * reports. `null` when the report is not exactly that.
 */
export function shellScript(command: string): string | null {
  const commands = shellCommands(command);
  if (commands === null || commands.length !== 1 || commands[0]!.length !== 3) return null;
  const [shell, flag, script] = commands[0] as [string, string, string];
  if (!/^(?:\/\S+\/)?(?:zsh|bash|sh)$/.test(shell) || !/^-l?c$/.test(flag)) return null;
  return script;
}

// ---------------------------------------------------------------------------
// Plain reads
// ---------------------------------------------------------------------------

const always = () => true;

/** Options of git's reading commands that write a file or run a program, by any prefix git takes for them. */
const GIT_ACTS = /^--(?:o(?!neline$|thers$)|e(?!xclude|xit-code$))/;

const gitReads = (args: Words) => args.every((arg) => !GIT_ACTS.test(arg));
const only =
  (...allowed: string[]) =>
  (args: Words) =>
    args.every((arg) => allowed.includes(arg));

/**
 * Git's commands that only read. One that lists with some words and changes
 * the repository with others is given the words that list.
 */
const GIT_READERS: Readonly<Record<string, (args: Words) => boolean>> = {
  status: gitReads,
  log: gitReads,
  diff: gitReads,
  show: gitReads,
  "rev-parse": gitReads,
  "rev-list": gitReads,
  "merge-base": gitReads,
  "ls-files": gitReads,
  blame: gitReads,
  describe: gitReads,
  shortlog: gitReads,
  branch: only("-a", "-r", "-v", "-vv", "--all", "--list", "--show-current"),
  remote: only("-v"),
  stash: (args) => args[0] === "list" && gitReads(args),
  worktree: (args) => args[0] === "list" && args.slice(1).every((arg) => arg === "--porcelain"),
};

const FIND_WORDS =
  /^-(?:\d+|H|L|P|E|name|iname|path|ipath|regex|iregex|type|maxdepth|mindepth|not|o|or|a|and|print|print0|prune|size|mtime|mmin|newer|empty)$/;

const SEARCH_LONG =
  /^--(?:line-number|no-line-number|ignore-case|smart-case|case-sensitive|files|files-with-matches|files-without-match|count|only-matching|invert-match|word-regexp|line-regexp|fixed-strings|extended-regexp|perl-regexp|recursive|hidden|no-ignore|no-heading|heading|no-messages|with-filename|no-filename|max-count|max-depth|context|after-context|before-context|glob|iglob|type|type-not|include|exclude|exclude-dir|regexp|color|column|sort|multiline|pcre2|quiet)(?:=.*)?$/;

/**
 * The commands that can only read, each with what its words must be for that
 * to hold. One with an option that writes a file or runs a program is listed
 * with the options that do neither.
 */
const READERS: Readonly<Record<string, (args: Words) => boolean>> = {
  cat: always,
  head: always,
  tail: always,
  wc: always,
  nl: always,
  ls: always,
  pwd: always,
  cut: always,
  tr: always,
  echo: always,
  cd: always,
  stat: always,
  which: always,
  uname: always,
  true: always,
  basename: always,
  dirname: always,
  realpath: always,
  du: always,
  df: always,
  diff: always,
  jq: always,
  // `name=value` sets one, as `-w` and `-f` do.
  sysctl: (args) => args.every((arg) => (arg.startsWith("-") ? /^-[abdehin]+$/.test(arg) : !arg.includes("="))),
  // `-o` writes a file, and a long option can name a program to run.
  sort: (args) => args.every((arg) => !arg.startsWith("--") && !/^-.*[oT]/.test(arg)),
  // A second name is a file it writes, so it reads only what is piped to it.
  uniq: (args) => args.every((arg) => /^-[cdiu]+$/.test(arg)),
  // An option before the command can name another repository or its settings.
  git: ([command, ...args]) =>
    command !== undefined && Object.hasOwn(GIT_READERS, command) && GIT_READERS[command]!(args),
  // Only the form that prints lines: a sed script can write and run.
  sed: ([flag, script, ...files]) =>
    flag === "-n" &&
    /^(?:\d+|\$)(?:,(?:\d+|\$))?p(?:; ?(?:\d+|\$)(?:,(?:\d+|\$))?p)*$/.test(script ?? "") &&
    files.every((file) => !file.startsWith("-")),
  find: (args) => args.every((arg) => !arg.startsWith("-") || FIND_WORDS.test(arg)),
  grep: (args) => args.every((arg) => !arg.startsWith("--") || arg === "--" || SEARCH_LONG.test(arg)),
  // `-z` runs a decompressor.
  rg: (args) =>
    args.every((arg) =>
      arg.startsWith("--") ? arg === "--" || SEARCH_LONG.test(arg) : !/^-.*z/.test(arg),
    ),
};

/**
 * Whether a command only reads: every command on the line is one Tug knows to
 * read and nothing else. Git after a `cd` is not one: a repository's settings
 * can name a program for git to run, and the `cd` may leave the project.
 */
export function isPlainRead(command: string): boolean {
  const script = shellScript(command);
  return script !== null && onlyReads(script);
}

/** {@link isPlainRead} for a line as it was typed, with no shell around it. */
export function onlyReads(line: string): boolean {
  const commands = shellCommands(line);
  if (commands === null || commands.length === 0) return false;
  const names = commands.map(([name]) => name);
  if (names.includes("git") && names.includes("cd")) return false;
  return commands.every(([name, ...args]) => {
    const reads = Object.hasOwn(READERS, name!) ? READERS[name!] : undefined;
    return reads !== undefined && reads(args);
  });
}

// ---------------------------------------------------------------------------
// Edits
// ---------------------------------------------------------------------------

/** The paths a patch's tool uses touch, or `null` when one names none. */
function touched(uses: readonly ToolUse[]): string[] | null {
  const paths: string[] = [];
  for (const { input } of uses) {
    const { file_path, moved_to } = input as { file_path?: unknown; moved_to?: unknown };
    if (typeof file_path !== "string" || file_path.length === 0) return null;
    paths.push(file_path);
    if (typeof moved_to === "string") paths.push(moved_to);
  }
  return paths.length > 0 ? paths : null;
}

/** `path` with the links in the part of it that exists resolved. */
function resolved(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(resolved(parent), basename(path));
  }
}

/**
 * Whether every file a patch touches is one a mode that takes edits takes: in
 * the project, and not in git's own directory. Claude Code asks about the
 * rest in that mode too.
 */
export function editsWithin(projectDir: string, uses: readonly ToolUse[]): boolean {
  const root = resolved(projectDir);
  return (
    touched(uses)?.every((path) => {
      const at = relative(root, resolved(resolve(root, path)));
      if (at.length === 0 || isAbsolute(at)) return false;
      const parts = at.split("/");
      return parts[0] !== ".." && !parts.includes(".git");
    }) ?? false
  );
}

// ---------------------------------------------------------------------------
// What the running skill may do
// ---------------------------------------------------------------------------

/** What a turn a Tug command opened is held to, in Tug's own words. */
export interface SkillLimits {
  /** The command: `tugplug:<name>`. */
  skill: string;
  may: readonly string[];
  mustNot: readonly string[];
}

/** Whether a skill's `may` covers a patch: every file of it, added or changed. */
export function mayPatch(limits: SkillLimits | null, uses: readonly ToolUse[]): boolean {
  if (limits === null || touched(uses) === null) return false;
  return uses.every((use) => limits.may.includes(use.name === "Write" ? "write" : "edit"));
}

/** What a question from a skill that may not ask is answered with. */
export function noAskText(skill: string): string {
  return (
    `Nobody was shown this question: ${skill} runs without a person in front of it and may not ask. ` +
    "Settle it from the documents and the code, or stop the way the skill says to stop for a decision."
  );
}

/**
 * The variable that tells the hook where the running turn's limits are. Codex
 * hands its own environment to the hook, and the hook is what refuses.
 */
export const TURN_LIMITS_ENV = "TUG_CODEX_TURN_LIMITS";

/** Where the limits of a session's turn are kept, in the Codex home it runs in. */
export function turnLimitsPath(home: string, sessionId: string): string {
  return join(home, "turn-limits", `${sessionId.replace(/[^\w-]/g, "_")}.json`);
}

/**
 * Put a turn's limits where the hook reads them, or take away the last
 * turn's. Whole or not at all: the hook may be reading.
 */
export function writeTurnLimits(path: string, limits: SkillLimits | null): void {
  if (limits === null || limits.mustNot.length === 0) {
    rmSync(path, { force: true });
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.tmp`;
  writeFileSync(temp, `${JSON.stringify({ skill: limits.skill, mustNot: limits.mustNot })}\n`);
  renameSync(temp, path);
}

// ---------------------------------------------------------------------------
// What the hook approves on Claude Code
// ---------------------------------------------------------------------------

/** How long `tugtool` is given to say whether it approves a command. */
const APPROVES_TIMEOUT_MS = 5_000;

/**
 * Ask `tugtool` whether the hook approves a command on Claude Code, so one
 * test decides for both engines. Anything but a clear yes is a no, and a no
 * asks the user.
 */
export async function askTugtool(tugtool: string, command: string, cwd: string): Promise<boolean> {
  try {
    const child = Bun.spawn([tugtool, "hook", "approves"], {
      stdin: new TextEncoder().encode(JSON.stringify({ command, cwd })),
      stdout: "pipe",
      stderr: "ignore",
      timeout: APPROVES_TIMEOUT_MS,
    });
    const said = await new Response(child.stdout).text();
    return (await child.exited) === 0 && said.trim() === "allow";
  } catch (err) {
    console.error(`[codex] tugtool hook approves failed: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}
