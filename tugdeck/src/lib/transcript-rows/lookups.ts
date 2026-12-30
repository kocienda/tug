/**
 * lookups — what a call that only looked went to look at: the files it read,
 * what it searched for, what it listed.
 *
 * Most tools say it in their input. A shell command says it by the commands
 * in it, one lookup for each that can be told apart. What only filters the
 * output of another is none. A file is named only when the command spells it
 * out, so one behind a glob or a variable leaves the call a command that ran.
 *
 * Pure.
 *
 * @module lib/transcript-rows/lookups
 */

import { stripCallIdPrefix } from "@/lib/call-id-prefix";
import type { ToolUseMessage } from "@/lib/code-session-store";
import { type ShellCommand, shellPipelines } from "@/lib/shell-statements";

import { withoutAssignments } from "./call-kind";

export interface Lookup {
  act: "read" | "search" | "list" | "fetch" | "run";
  /** The file, the pattern, the place, the address or the command, when it is known. */
  of?: string;
}

/** Options that take the next word as their value, by the command they are on. */
const VALUED: Readonly<Record<string, ReadonlySet<string>>> = {
  head: new Set(["-n", "-c"]),
  tail: new Set(["-n", "-c"]),
  awk: new Set(["-F", "-v"]),
  nl: new Set(["-b", "-w", "-s", "-n", "-v", "-i"]),
  tree: new Set(["-L", "-I", "-P"]),
};
const SEARCH_VALUED = new Set([
  "-A", "-B", "-C", "-m", "-g", "-t", "-T", "--glob", "--include", "--exclude", "--exclude-dir", "--type", "--max-count",
]);
/** Options that carry the pattern or the script, which then is no operand. */
const CARRIES_ITS_OWN = /^(?:-[a-zA-Z]*[ef]$|--(?:regexp|file|expression)\b)/;

function operands(args: readonly string[], valued: ReadonlySet<string> | undefined): string[] {
  const found: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--") return [...found, ...args.slice(i + 1)];
    if (!args[i].startsWith("-")) found.push(args[i]);
    else if (valued?.has(args[i]) === true) i += 1;
  }
  return found;
}

/** Whether a word is a path as written, with nothing left for the shell to fill in. */
const isPlain = (word: string): boolean => word !== "" && !/[$*?`[{<>\n]/.test(word);

const readsOf = (files: readonly string[]): Lookup[] =>
  files.length > 0 && files.every(isPlain) ? files.map((of) => ({ act: "read", of })) : [];

const listOf = (places: readonly string[]): Lookup[] => [
  places.length === 1 && isPlain(places[0]) && !/^[./~]+$/.test(places[0]) ? { act: "list", of: places[0] } : { act: "list" },
];

function searchOf(args: readonly string[]): Lookup[] {
  if (args.includes("--files")) return listOf(operands(args, SEARCH_VALUED));
  if (args.some((arg) => CARRIES_ITS_OWN.test(arg))) return [{ act: "search" }];
  const [of] = operands(args, SEARCH_VALUED);
  return [of === undefined ? { act: "search" } : { act: "search", of }];
}

/** What one command of a shell call looked at, or nothing when it cannot be told. */
function commandLookups(command: ShellCommand): Lookup[] {
  const [first = "", ...args] = withoutAssignments(command.words);
  const head = first.slice(first.lastIndexOf("/") + 1);
  switch (head) {
    case "cat":
    case "less":
    case "nl":
    case "head":
    case "tail":
      return readsOf(operands(args, VALUED[head]));
    case "sed":
    case "awk":
      // Its first operand is the script.
      return args.some((arg) => CARRIES_ITS_OWN.test(arg)) ? [] : readsOf(operands(args, VALUED[head]).slice(1));
    case "grep":
    case "egrep":
    case "fgrep":
    case "rg":
      return searchOf(args);
    case "ls":
    case "tree":
      return listOf(operands(args, VALUED[head]));
    case "find":
      return listOf(args[0] === undefined || args[0].startsWith("-") ? [] : [args[0]]);
    case "git":
      if (args[0] === "grep") return searchOf(args.slice(1));
      return args[0] === "ls-files" || args[0] === "ls-tree" ? [{ act: "list" }] : [];
  }
  return [];
}

function commandText(call: ToolUseMessage): string | undefined {
  return textField(call.input, "command", (text) => stripCallIdPrefix(text, call.toolUseId));
}

/** A shell call's command, its first line alone, or `undefined` when it has none. */
export const commandLine = (call: ToolUseMessage): string | undefined => commandText(call)?.split("\n")[0];

function textField(input: unknown, key: string, read = (text: string): string => text): string | undefined {
  if (input === null || typeof input !== "object") return undefined;
  const value = (input as Record<string, unknown>)[key];
  if (typeof value !== "string") return undefined;
  const text = read(value).trim();
  return text === "" ? undefined : text;
}

const lookup = (act: Lookup["act"], of: string | undefined): Lookup => (of === undefined ? { act } : { act, of });

/** What `call` looked at, in the order it looked. */
export function lookupsOf(call: ToolUseMessage): Lookup[] {
  const field = (key: string): string | undefined => textField(call.input, key);
  switch (call.toolName.toLowerCase()) {
    case "read": {
      const path = field("file_path");
      return path === undefined ? [] : [{ act: "read", of: path }];
    }
    case "grep":
    case "glob":
      return [lookup("search", field("pattern"))];
    case "websearch":
      return [lookup("search", field("query"))];
    case "ls":
      return [lookup("list", field("path"))];
    case "webfetch":
      return [lookup("fetch", field("url"))];
  }
  const command = commandText(call);
  if (command === undefined) return [];
  // Past a pipe, a command that looks is a filter on what came first.
  const found = (shellPipelines(command) ?? []).flatMap(([first]) => (first === undefined ? [] : commandLookups(first)));
  return found.length > 0 ? found : [lookup("run", commandLine(call))];
}
