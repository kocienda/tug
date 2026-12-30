/**
 * call-kind — what a tool call did, in the few kinds a transcript groups by.
 *
 * A turn's calls are gathered into rows of one kind each, so this says the
 * kind: it only looked (`read`), it checked the work (`check`), it changed
 * files (`edit`), it kept a record of the work (`record`), or none of those
 * (`other`). Most tools say it by name. A shell command says it by the
 * commands in it, read by `shellPipelines` and looked up in the tables below.
 *
 * A miss is safe by construction: a command the tables do not know is `other`,
 * which stands alone as its own block. So a table errs toward leaving a
 * command out, and adding a head is one line.
 *
 * A call is minted before its input has arrived. Where the kind depends on the
 * input, the answer until then is `null`, and once given it does not change.
 *
 * Pure: no DOM, no state.
 *
 * @module lib/transcript-rows/call-kind
 */

import type { ToolUseMessage } from "@/lib/code-session-store";
import { stripCallIdPrefix } from "@/lib/call-id-prefix";
import { type ShellCommand, shellPipelines } from "@/lib/shell-statements";

export type CallKind = "read" | "check" | "edit" | "record" | "other";

/** Tools that only look, by lowercased name. */
const READ_TOOLS = new Set(["read", "grep", "glob", "ls", "webfetch", "websearch"]);

/** Tools that change one file, by lowercased name. */
const EDIT_TOOLS = new Set(["edit", "multiedit", "write", "notebookedit"]);

/** An arc's own documents, wherever the project stands. */
const ARC_DOCUMENT = /(?:^|\/)\.tug\/arcs\//;

/**
 * The kind of `call`, or `null` while the input it depends on has not arrived.
 * A call that is over without its input is `other`; `turnOver` says so for a
 * call the turn left behind.
 */
export function callKind(
  call: Pick<ToolUseMessage, "toolName" | "toolUseId" | "input" | "status">,
  turnOver = false,
): CallKind | null {
  const tool = call.toolName.toLowerCase();
  if (READ_TOOLS.has(tool)) return "read";
  const missing = call.status === "pending" && !turnOver ? null : "other";
  if (EDIT_TOOLS.has(tool)) {
    const path = textField(call.input, "file_path") ?? textField(call.input, "notebook_path");
    if (path === null) return missing;
    return ARC_DOCUMENT.test(path) ? "record" : "edit";
  }
  if (tool === "bash") {
    const command = textField(call.input, "command");
    if (command === null) return missing;
    return commandKind(stripCallIdPrefix(command, call.toolUseId));
  }
  return "other";
}

function textField(input: unknown, key: string): string | null {
  if (input === null || typeof input !== "object") return null;
  const value = (input as Record<string, unknown>)[key];
  return typeof value === "string" ? value : null;
}

// ---- Shell commands ----

/**
 * What one command is. `apart` keeps its whole call out of every row;
 * `neutral` says nothing about it.
 */
type Role = "apart" | "check" | "edit" | "read" | "record" | "neutral" | "unknown";

/** The kind of a shell command, by the strongest thing any part of it does. */
export function commandKind(command: string): CallKind {
  const pipelines = shellPipelines(command);
  if (pipelines === null) return "other";
  const roles = new Set<Role>();
  let writes = false;
  for (const pipeline of pipelines) {
    pipeline.forEach((one, at) => {
      if (one.writes) writes = true;
      const role = commandRole(one);
      // Past a pipe, a command that only looks is a filter on what came first.
      roles.add(at > 0 && role === "read" && !runsAnother(one) ? "neutral" : role);
    });
  }
  roles.delete("neutral");
  if (roles.has("apart")) return "other";
  if (roles.has("check")) return "check";
  if (roles.has("edit")) return "edit";
  if (roles.size === 0 || roles.has("unknown") || writes) return "other";
  return roles.has("record") ? "record" : "read";
}

/** Whether what a command does is the command in its arguments. */
const runsAnother = (command: ShellCommand): boolean => baseName(withoutAssignments(command.words)[0] ?? "") === "xargs";

const ASSIGNMENT = /^[A-Za-z_]\w*\+?=/;

/** A command's words after the assignments that lead it. */
export function withoutAssignments(words: readonly string[]): readonly string[] {
  const first = words.findIndex((word) => !ASSIGNMENT.test(word));
  return first === -1 ? [] : words.slice(first);
}

const baseName = (word: string): string => word.slice(word.lastIndexOf("/") + 1);

/** Shell furniture: it moves about, says a line, waits, or tests. */
const NEUTRAL = new Set([
  "cd", "pushd", "popd", "echo", "printf", "true", "false", ":", "set", "unset", "export", "local", "sleep", "wait",
  "read", "test", "[", "[[", "break", "continue", "exit", "return", "shift", "trap",
]);

/** Commands that look, unless `namesOutput` finds a file they were told to write. */
const LOOKS = new Set([
  "cat", "head", "tail", "less", "ls", "grep", "egrep", "fgrep", "rg", "awk", "wc", "file", "stat", "tree", "diff",
  "cmp", "comm", "jq", "which", "type", "pwd", "sort", "uniq", "cut", "tr", "nl", "column", "du", "date", "realpath",
  "basename", "dirname", "printenv", "shasum", "strings", "xxd",
]);

/** Whether a command that looks was given a file to write, with no redirect to show it. */
function namesOutput(head: string, args: readonly string[]): boolean {
  switch (head) {
    case "sort":
      return args.some((arg) => /^-[bdfghimnrsuzCMRV]*o/.test(arg) || /^--output(?:=|$)/.test(arg));
    case "tree":
      return args.includes("-o");
    // Their second file is the one they write.
    case "uniq":
      return pastOptions(args, new Set(["-f", "-s", "-w"])).length > 1;
    case "xxd":
      return pastOptions(args, new Set(["-c", "-g", "-l", "-n", "-o", "-R", "-s"])).length > 1;
  }
  return false;
}

/** Programs that check a project when run by name, or through a package runner. */
const CHECKERS = new Set(["tsc", "vitest", "jest", "eslint", "oxlint", "pytest", "mypy", "ruff"]);

/** A script's or a target's name that says it checks. */
const CHECKING_NAME = /^(?:app-test|build|check|ci(?![a-z])|lint|test|typecheck)/;

/** Options that take the next word as their value, by the command they are on. */
const VALUED: Readonly<Record<string, ReadonlySet<string>>> = {
  bun: new Set(["--cwd", "--filter", "-F"]),
  cargo: new Set(["--manifest-path", "-C", "--config", "--color", "-Z"]),
  git: new Set(["-C", "-c", "--git-dir", "--work-tree"]),
  just: new Set(["-f", "--justfile", "-d", "--working-directory", "--set"]),
  make: new Set(["-C", "-f", "-j", "-I"]),
  npm: new Set(["--prefix", "-w", "--workspace"]),
  pnpm: new Set(["-C", "--dir", "--filter", "-F"]),
  yarn: new Set(["--cwd"]),
  go: new Set(["-C"]),
};

/** `args` from its first word that is neither an option nor an option's value. */
function fromOperand(head: string, args: readonly string[]): readonly string[] {
  const valued = VALUED[head];
  let i = 0;
  while (i < args.length && args[i].startsWith("-")) i += valued?.has(args[i]) === true ? 2 : 1;
  return args.slice(i);
}

function commandRole({ words: written }: ShellCommand): Role {
  const words = withoutAssignments(written);
  if (words.length === 0) return "neutral";
  const head = baseName(words[0]);
  const args = words.slice(1);
  if (NEUTRAL.has(head)) return "neutral";

  // A formatter or a linter asked to fix is an edit before it is a check.
  const has = (...flags: string[]): boolean => args.some((arg) => flags.includes(arg));
  switch (head) {
    case "prettier":
      return has("--write", "-w") ? "edit" : has("--check", "-c", "--list-different", "-l") ? "check" : "read";
    case "rustfmt":
      return has("--check") ? "check" : "edit";
    case "gofmt":
      return has("-w") ? "edit" : "read";
    case "black":
      return has("--check", "--diff") ? "check" : "edit";
    case "biome":
      return has("--write", "--fix") ? "edit" : has("--help") ? "read" : "check";
    case "ruff":
      if (has("--fix") || (args[0] === "format" && !has("--check", "--diff"))) return "edit";
      return "check";
  }
  if (CHECKERS.has(head)) return has("--fix") ? "edit" : "check";
  if (LOOKS.has(head)) return namesOutput(head, args) ? "unknown" : "read";

  switch (head) {
    case "sed":
      return args.some((arg) => /^-[nErsuz]*i/.test(arg) || arg.startsWith("--in-place")) ? "edit" : "read";
    case "perl":
      return args.some((arg) => /^-[0-9pnlaesw]*i/.test(arg)) ? "edit" : "unknown";
    case "find":
      return args.some((arg) => /^-(?:exec|execdir|ok|okdir|delete|fprint|fprintf|fls)$/.test(arg)) ? "unknown" : "read";
    case "command":
      return has("-v", "-V") ? "read" : roleOf(args);
    case "xargs":
      return roleOf(pastOptions(args, new Set(["-I", "-n", "-P", "-L", "-s", "-d", "-E"])));
    case "env":
    case "nohup":
    case "nice":
      return roleOf(pastOptions(args, new Set(["-n", "-u"])));
    case "timeout":
      return roleOf(pastOptions(args, new Set(["-s", "-k"])).slice(1));
    case "bunx":
    case "npx":
    case "pnpx":
      return packageRole(pastOptions(args, new Set(["-p", "--package"])));
    case "vite":
      return args[0] === "build" ? "check" : "unknown";
    case "python":
    case "python3":
      return args[0] === "-m" ? roleOf(args.slice(1)) : "unknown";
    case "xcodebuild":
      return "check";
    case "cargo":
      return cargoRole(fromOperand(head, args.filter((arg) => !arg.startsWith("+"))));
    case "go":
      return ["test", "build", "vet"].includes(fromOperand(head, args)[0]) ? "check" : "unknown";
    case "swift":
      return ["test", "build"].includes(args[0]) ? "check" : "unknown";
    case "just":
    case "make":
      return fromOperand(head, args).some((target) => CHECKING_NAME.test(target)) ? "check" : "unknown";
    case "bun":
    case "npm":
    case "pnpm":
    case "yarn":
      return scriptRole(head, fromOperand(head, args));
    case "git":
      return gitRole(fromOperand(head, args));
    case "tugedit":
      return "edit";
    case "tugtool":
      return tugtoolRole(args);
  }
  return "unknown";
}

const roleOf = (words: readonly string[]): Role => commandRole({ words, writes: false });

/** Whether one command of a pipeline checks the project. */
export const isCheckCommand = (command: ShellCommand): boolean => commandRole(command) === "check";

/** `typescript@5` and the like name a version after the package. */
const unversioned = (name: string): string => name.replace(/(.)@[^/]*$/, "$1");

/** What a word of a check's command says it checks, the more telling first. */
const CHECK_NAMES: readonly (readonly [RegExp, string])[] = [
  [/^(?:tsc|mypy)$|type-?check/, "type check"],
  [/lint|^(?:clippy|vet|ruff|biome)$/, "lint"],
  [/^(?:fmt|prettier|rustfmt|black|format)$/, "format check"],
  [/build$|^build/, "build"],
  [/(?:^|[-:_])test|^(?:vitest|pytest|nextest|jest)$/, "tests"],
];

/** What the check these words run is called: its tests, its build, or just its checks. */
export function checkName(words: readonly string[]): string {
  const [first = "", ...args] = words;
  const head = baseName(first);
  // `xcodebuild` tests as readily as it builds, so its action says which.
  const said = [...(head === "xcodebuild" ? [] : [head]), ...fromOperand(head, args), head];
  if (head === "cargo" && said.includes("check")) return "type check";
  for (const word of said) {
    // A path or an option says what was checked, or how, and not what the check is.
    if (word.startsWith("-") || word.includes("/")) continue;
    const name = CHECK_NAMES.find(([pattern]) => pattern.test(unversioned(word)))?.[1];
    if (name !== undefined) return name;
  }
  return "checks";
}

function pastOptions(args: readonly string[], valued: ReadonlySet<string>): readonly string[] {
  let i = 0;
  while (i < args.length && args[i].startsWith("-")) i += valued.has(args[i]) ? 2 : 1;
  return args.slice(i);
}

/** A package run by name is what it would be on the path. */
function packageRole(words: readonly string[]): Role {
  const [name = "", ...rest] = words;
  return roleOf([unversioned(name), ...rest]);
}

function cargoRole([verb, ...rest]: readonly string[]): Role {
  if (verb === "fmt") return rest.includes("--check") ? "check" : "edit";
  if (rest.includes("--fix")) return "edit";
  if (["test", "nextest", "clippy", "check", "build"].includes(verb)) return "check";
  return ["tree", "metadata"].includes(verb) ? "read" : "unknown";
}

function scriptRole(head: string, [verb = "", ...rest]: readonly string[]): Role {
  if (verb === "run" || verb === "run-script") {
    return CHECKING_NAME.test(fromOperand(head, rest)[0] ?? "") ? "check" : "unknown";
  }
  if (verb === "x" || verb === "exec" || verb === "dlx") {
    return packageRole(rest[0] === "--" ? rest.slice(1) : fromOperand(head, rest));
  }
  if (verb === "test") return "check";
  // `yarn lint` runs the script of that name. `ci` and `build` are verbs of
  // their own to npm and bun, and `npm ci` installs.
  const direct = head === "yarn" || head === "pnpm";
  return direct && verb !== "ci" && CHECKING_NAME.test(verb) ? "check" : "unknown";
}

const GIT_LOOKS = new Set([
  "status", "log", "diff", "show", "blame", "ls-files", "ls-tree", "rev-parse", "rev-list", "grep", "cat-file",
  "merge-base", "describe", "shortlog", "for-each-ref", "check-ignore", "name-rev", "show-ref",
]);

const GIT_WRITES = new Set([
  "add", "am", "apply", "checkout", "cherry-pick", "clean", "clone", "commit", "fetch", "init", "merge", "mv", "pull",
  "push", "rebase", "reset", "restore", "revert", "rm", "stash", "switch", "tag", "update-ref", "worktree",
]);

function gitRole([verb = "", ...rest]: readonly string[]): Role {
  if (GIT_LOOKS.has(verb)) return rest.some((arg) => /^--output(?:=|$)/.test(arg)) ? "unknown" : "read";
  if ((verb === "stash" || verb === "worktree") && ["list", "show"].includes(rest[0])) return "read";
  if (verb === "tag" && rest.every((arg) => arg.startsWith("-l") || arg === "--list")) return "read";
  if (verb === "branch") {
    // A name makes, moves or deletes a branch, unless it is what to list by.
    const lists = rest.some((arg) => /^--(?:list|contains|merged|no-merged|points-at)\b/.test(arg));
    return lists || rest.every((arg) => arg.startsWith("-")) ? "read" : "apart";
  }
  return GIT_WRITES.has(verb) ? "apart" : "unknown";
}

/** Verbs that only look, on any noun. */
const TUGTOOL_LOOKS = new Set([
  "show", "list", "find", "status", "config", "documents", "last", "history", "doctor", "gaps", "runners", "help",
]);

/** Nouns whose every verb that does not look keeps a record of work. */
const RECORD_NOUNS = new Set(["commit", "draft", "sketch", "brief", "cycle", "spike", "checklist"]);

const ARC_RECORDS = new Set(["commit", "step", "mark", "record", "bind"]);

function tugtoolRole(args: readonly string[]): Role {
  const from = pastOptions(args, new Set());
  const [noun = "", ...rest] = from;
  const verb = rest.find((arg) => !arg.startsWith("-")) ?? "";
  if (noun === "chart") return "apart";
  if (noun === "file") {
    const split = rest.indexOf("--");
    return verb === "probe" ? roleOf(split === -1 ? [] : rest.slice(split + 1)) : "edit";
  }
  if (noun === "test" && verb === "run") return "check";
  if (noun === "arc" && verb === "verify") return "check";
  if (noun === "plan" && verb === "lint") return "check";
  // `commit` takes no verb, so its words are never one that looks.
  if (noun === "commit") return "record";
  if (rest.includes("--help") || TUGTOOL_LOOKS.has(verb) || (noun === "work" && verb === "open")) return "read";
  // A run saying where it has got to is not work of its own.
  if (noun === "report") return "neutral";
  if (noun === "arc") return ARC_RECORDS.has(verb) ? "record" : "unknown";
  if (noun === "plan") return verb === "stamp" ? "record" : "unknown";
  if ((noun === "brief" && verb === "dir") || (noun === "cycle" && ["check", "statement", "stated"].includes(verb))) {
    return "read";
  }
  return RECORD_NOUNS.has(noun) ? "record" : "unknown";
}
