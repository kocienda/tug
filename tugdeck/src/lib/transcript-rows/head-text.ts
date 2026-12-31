/**
 * head-text — what the head of a grouped row says: its name, its one line, the
 * facts beside it, the files behind it, and its dot.
 *
 * The head draws from here and Find projects from here, so the two cannot
 * disagree about the words on screen.
 *
 * Pure.
 *
 * @module lib/transcript-rows/head-text
 */

import type { ToolResultSummary } from "@/components/tugways/blocks/tool-result-summary";
import {
  composeEditChangeCounts,
  composeEditDiffData,
  firstChangedLineRange,
  type LineRange,
  narrowEditInput,
  narrowEditStructured,
  printedChanges,
} from "@/lib/diff/edit-diff";
import { stripAnsi } from "@/lib/ansi/strip-ansi";
import { receiptPaths } from "@/lib/annotator/written-paths";
import type { JobItem } from "@/lib/code-session-store/select-jobs";
import type { ToolUseMessage } from "@/lib/code-session-store";
import { hookRefusalReason, type ToolCallPhase } from "@/lib/code-session-store/tool-call-phase-visual";
import { basename } from "@/lib/display-path";

import { callKind } from "./call-kind";
import type { CheckHistory, CheckOutcome, CheckState } from "./checks";
import { commandLine, type Lookup, lookupsOf } from "./lookups";
import type { GroupKind } from "./rows";

/** The name each kind of row wears. */
export const ROW_NAMES: Readonly<Record<GroupKind, string>> = {
  read: "Read",
  check: "Checks",
  edit: "Changed",
};

/** The name over a finished turn's folded work. */
export const WORKED_NAME = "Worked";

/** The lines a side model wrote for calls that had none, by call. */
export type WrittenDescriptions = Readonly<Record<string, string>>;

/** Fields that say what a call is about, for a call that names no file. */
const SUBJECT_FIELDS = ["pattern", "query", "url"] as const;
const PATH_FIELDS = ["file_path", "notebook_path", "path"] as const;

function inputOf(call: ToolUseMessage): Readonly<Record<string, unknown>> {
  return call.input !== null && typeof call.input === "object" ? (call.input as Record<string, unknown>) : {};
}

function textOf(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  return text === "" ? undefined : text;
}

/** The first of `fields` that holds text. */
function firstText(input: Readonly<Record<string, unknown>>, fields: readonly string[]): string | undefined {
  for (const field of fields) {
    const text = textOf(input[field]);
    if (text !== undefined) return text;
  }
  return undefined;
}

/** The words a call has of its own: its description, else the line written for it. */
export function ownWords(call: ToolUseMessage, written: WrittenDescriptions): string | undefined {
  return textOf(inputOf(call).description) ?? textOf(written[call.toolUseId]);
}

/**
 * One call in a few words: its own, else what it is about, else the first line
 * of its command. `undefined` while nothing of its input has arrived.
 */
export function callWords(call: ToolUseMessage, written: WrittenDescriptions): string | undefined {
  const input = inputOf(call);
  const own = ownWords(call, written);
  if (own !== undefined) return own;
  const subject = firstText(input, SUBJECT_FIELDS);
  if (subject !== undefined) return subject;
  const path = firstText(input, PATH_FIELDS);
  return path !== undefined ? basename(path) : commandLine(call);
}

/** Whether a call is at work still, did what it set out to, or ended without. */
export type CallStanding = "working" | "done" | "undone";

/** Where a call stands, one that became a background job by its job. */
export function callStanding(phase: ToolCallPhase, job?: Pick<JobItem, "status">): CallStanding {
  if (phase === "in_flight" || phase === "awaiting" || job?.status === "running") return "working";
  return phase === "error" || phase === "interrupted" || phase === "steered" ? "undone" : "done";
}

/** What a grouped row's line is made from. */
export interface RowCalls {
  kind: GroupKind;
  calls: readonly ToolUseMessage[];
  /** Where each call stands, parallel to `calls`. */
  standings: readonly CallStanding[];
  /** How the row's checks went; none for a row of another kind. */
  checks: readonly CheckHistory[];
}

/**
 * Where in the row the call its line names is, or -1 for a row at rest, whose
 * line speaks for every call. It is the latest call at work that has words: one
 * whose input is still to come leaves the line as it was.
 */
export function namedCall({ calls, standings }: RowCalls, written: WrittenDescriptions): number {
  for (let i = calls.length - 1; i >= 0; i--) {
    if (standings[i] === "working" && callWords(calls[i], written) !== undefined) return i;
  }
  return -1;
}

/**
 * The row's line. At work it is the words of the call it names, in the
 * present. At rest it is what all its calls came to, in the past, so one
 * call's words never stand for the rest.
 */
export function rowLine(row: RowCalls, written: WrittenDescriptions): string | undefined {
  const named = namedCall(row, written);
  if (named >= 0) return callWords(row.calls[named], written);
  const ended = row.calls.filter((_, at) => row.standings[at] !== "working");
  const done = row.calls.filter((_, at) => row.standings[at] === "done");
  return cameTo(row, ended, done, written) ?? ended.map((call) => callWords(call, written)).filter((words) => words !== undefined).pop();
}

/** What a row's `ended` calls came to, by those of them that were `done`, or what they tried when none was. */
function cameTo(
  { kind, checks }: RowCalls,
  ended: readonly ToolUseMessage[],
  done: readonly ToolUseMessage[],
  written: WrittenDescriptions,
): string | undefined {
  switch (kind) {
    case "read":
      return lookedLine(done, LOOKED, written) ?? tried(lookedLine(ended, LOOK, written));
    case "edit":
      return changedLine(done, written) ?? tried(triedChange(ended, written));
    case "check":
      return checks.length === 0 ? undefined : capitalized(checks.map(checkWords).join(", "));
  }
}

const capitalized = (line: string): string => line[0].toUpperCase() + line.slice(1);

const tried = (line: string | undefined): string | undefined =>
  line === undefined ? undefined : `Tried to ${line[0].toLowerCase()}${line.slice(1)}`;

/** How many files a line names before it counts the rest. */
const NAMED_FILES = 3;

/** Files by name, in order, and the count of those there is no room for. */
function namedFiles(paths: readonly string[]): string {
  const bases = paths.map(basename);
  // Two files of one name are told apart by the directory each is in.
  const names = paths.map((path, at) =>
    bases.indexOf(bases[at]) === bases.lastIndexOf(bases[at]) ? bases[at] : path.split("/").slice(-2).join("/"),
  );
  const parts =
    names.length <= NAMED_FILES ? names : [...names.slice(0, NAMED_FILES - 1), `${names.length - NAMED_FILES + 1} more`];
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * A lone command that ran, as the line names it: by the words it has of its
 * own, and by its first line when it has none.
 */
function ranWords(call: ToolUseMessage, written: WrittenDescriptions): string | undefined {
  const own = ownWords(call, written);
  return own === undefined ? commandLine(call) : `a command: ${own}`;
}

type LookVerbs = Readonly<Record<Lookup["act"], string>>;
const LOOKED: LookVerbs = { read: "read", search: "searched", list: "listed", fetch: "fetched", run: "ran" };
const LOOK: LookVerbs = { read: "read", search: "search", list: "list", fetch: "fetch", run: "run" };

/** What `calls` looked at, by kind, and then the files by name when there are several. */
function lookedLine(
  calls: readonly ToolUseMessage[],
  verbs: LookVerbs,
  written: WrittenDescriptions,
): string | undefined {
  const lookups = calls.flatMap((call) =>
    lookupsOf(call).map((lookup) => (lookup.act === "run" ? { ...lookup, of: ranWords(call, written) } : lookup)),
  );
  const paths = lookups.flatMap(({ act, of }) => (act === "read" && of !== undefined ? [of] : []));
  const files = paths.filter((path, at) => paths.findIndex((other) => sameFile(other, path)) === at);
  const parts: string[] = [];
  const say = (act: Lookup["act"], one: (of: string) => string, many: (count: number) => string): void => {
    const found = lookups.filter((lookup) => lookup.act === act);
    if (found.length === 0) return;
    const of = found.length === 1 ? found[0].of?.replace(/\s+/g, " ") : undefined;
    parts.push(`${verbs[act]} ${of === undefined ? many(found.length) : one(of)}`);
  };
  /** After a part that says "times", the next one's number is enough. */
  const times = (count: number): string =>
    count === 1 ? "once" : parts[parts.length - 1]?.endsWith("times") === true ? String(count) : `${count} times`;
  if (files.length > 0) parts.push(`${verbs.read} ${files.length === 1 ? basename(files[0]) : `${files.length} files`}`);
  say("search", (of) => `for ${of}`, times);
  say("list", basename, times);
  say("fetch", (of) => of, (count) => (count === 1 ? "a page" : `${count} pages`));
  say("run", (of) => of, (count) => (count === 1 ? "a command" : `${count} commands`));
  if (parts.length === 0) return undefined;
  const line = capitalized(parts.join(", "));
  return files.length > 1 ? `${line} · ${namedFiles(files)}` : line;
}

/** The files `calls` changed, by name, and the commands that did not say what they changed. */
function changedLine(calls: readonly ToolUseMessage[], written: WrittenDescriptions): string | undefined {
  const files = rowFiles(calls).map(({ path }) => path);
  const silent = calls.filter((call) => changesOf(call).length === 0);
  const command = silent.length === 1 ? ranWords(silent[0], written) : undefined;
  const parts = files.length > 0 ? [namedFiles(files)] : [];
  if (silent.length > 0) parts.push(`${files.length > 0 ? "ran" : "Ran"} ${command ?? `${silent.length} commands`}`);
  return parts.length === 0 ? undefined : parts.join(" · ");
}

/** What a row whose every change failed set out to do. */
function triedChange(calls: readonly ToolUseMessage[], written: WrittenDescriptions): string | undefined {
  const paths = calls.map((call) => firstText(inputOf(call), PATH_FIELDS)).filter((path) => path !== undefined);
  if (paths.length > 0) return `change ${namedFiles([...new Set(paths)])}`;
  const command = calls.length === 1 ? ranWords(calls[0], written) : undefined;
  return calls.length === 0 ? undefined : `run ${command ?? `${calls.length} commands`}`;
}

const CHECK_STATES: Readonly<Record<CheckState, string>> = {
  green: "green",
  red: "red",
  stopped: "stopped",
  refused: "not run",
  unknown: "run",
};

/** One check and how it went, each change of its state in turn. */
function checkWords({ name, states }: CheckHistory): string {
  const turns = states.filter((state, at) => state !== states[at - 1]);
  const said = turns.map((state, at) => (state === "unknown" && at > 0 ? "run again" : CHECK_STATES[state]));
  return `${name} ${said.join(" then ")}`;
}

/** How long a row's current call runs before the head times it: a shorter one ends before its time says anything. */
export const CLOCK_FROM_MS = 5_000;

/**
 * When a call's input was complete, or `undefined` while the model still
 * writes it. `landedAt` holds the calls seen to land, one that takes no input
 * included. A call told again after a reload is in none of it, and one that
 * has its input counts from when it was made.
 */
export function inputCompleteAt(
  call: ToolUseMessage,
  landedAt: Readonly<Record<string, number>>,
): number | undefined {
  return landedAt[call.toolUseId] ?? (Object.keys(inputOf(call)).length > 0 ? call.createdAt : undefined);
}

/**
 * The row's current call: the latest still running, or `undefined` when none
 * is. One still being written is not running yet.
 */
export function currentCall(
  calls: readonly ToolUseMessage[],
  landedAt: Readonly<Record<string, number>>,
): ToolUseMessage | undefined {
  for (let i = calls.length - 1; i >= 0; i--) {
    if (calls[i].status === "pending" && inputCompleteAt(calls[i], landedAt) !== undefined) return calls[i];
  }
  return undefined;
}

/** The line for a stretch of work records: every call's words, in order. */
export function recordsLine(calls: readonly ToolUseMessage[], written: WrittenDescriptions): string {
  return calls
    .map((call) => callWords(call, written))
    .filter((words) => words !== undefined)
    .join(" · ");
}

/** The first line of `output` that says something; an exit code does when nothing else is there. */
function errorLine(output: string | undefined): string | undefined {
  const lines = stripAnsi(output ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  return lines.find((line) => !/^exit code \d+$/i.test(line)) ?? lines[0];
}

/**
 * Why a call that should have kept a record did not, in one line, or
 * `undefined` for one that did or still may. `output` is what it answered.
 */
function recordTrouble(phase: ToolCallPhase, output: string | undefined): string | undefined {
  switch (phase) {
    case "error":
      return errorLine(output) ?? "Failed";
    case "steered":
      return errorLine(hookRefusalReason(output) ?? output) ?? "Not run";
    case "interrupted":
      return "Interrupted";
    default:
      return undefined;
  }
}

/** How a stretch of records went: quiet, or in the danger tone when one failed or was stopped, and why. */
export function recordsTrouble(records: readonly { phase: ToolCallPhase; output: string | undefined }[]): {
  tone: "quiet" | "danger";
  detail?: string;
} {
  const troubles = records
    .map(({ phase, output }) => recordTrouble(phase, output))
    .filter((trouble) => trouble !== undefined);
  return {
    tone: records.some(({ phase }) => phase === "error" || phase === "interrupted") ? "danger" : "quiet",
    detail: troubles.length > 0 ? troubles.join(" · ") : undefined,
  };
}

/** One file a row's calls changed, with its size and the place when a call reported them. */
export interface ChangedFile {
  path: string;
  size?: { added: number; removed: number };
  /** Where the latest call to say so changed it first. */
  range?: LineRange;
}

/** A new file's lines are all added; no other write says what it replaced. */
function createdSize(call: ToolUseMessage): ChangedFile["size"] {
  const result = call.structuredResult;
  if (result === null || typeof result !== "object") return undefined;
  const { type, created, content } = result as { type?: unknown; created?: unknown; content?: unknown };
  if ((type !== "create" && created !== true) || typeof content !== "string") return undefined;
  const lines = content === "" ? 0 : content.split("\n").length - (content.endsWith("\n") ? 1 : 0);
  return { added: lines, removed: 0 };
}

/** Messages are never changed in place, so what one changed is worked out once. */
const changesByCall = new WeakMap<ToolUseMessage, readonly ChangedFile[]>();

/** The files one call changed. A call that failed changed none. */
function changesOf(call: ToolUseMessage): readonly ChangedFile[] {
  const known = changesByCall.get(call);
  if (known !== undefined) return known;
  let changes: ChangedFile[] = [];
  if (call.status !== "error") {
    const path = firstText(inputOf(call), ["file_path", "notebook_path"]);
    if (path !== undefined) {
      const diff = composeEditDiffData(narrowEditInput(call.input), narrowEditStructured(call.structuredResult));
      changes = [
        { path, size: composeEditChangeCounts(diff) ?? createdSize(call), range: firstChangedLineRange(diff) },
      ];
    } else if (typeof call.result === "string") {
      const paths = receiptPaths(call.result);
      const printed = paths.length > 0 ? printedChanges(call.result) : [];
      changes = paths.map((changed) => ({
        path: changed,
        range: printed.filter((one) => sameFile(one.path, changed)).pop()?.range,
      }));
    }
  }
  changesByCall.set(call, changes);
  return changes;
}

/** A receipt may name from the project's root the file an edit named in full. */
const sameFile = (a: string, b: string): boolean => a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);

/** The distinct files a row's calls changed, in the order they were first touched. */
export function rowFiles(calls: readonly ToolUseMessage[]): ChangedFile[] {
  const files: ChangedFile[] = [];
  for (const { path, size, range } of calls.flatMap(changesOf)) {
    const at = files.findIndex((file) => sameFile(file.path, path));
    if (at < 0) {
      files.push({ path, size, range });
      continue;
    }
    const before = files[at];
    files[at] = {
      path: before.path.length >= path.length ? before.path : path,
      size:
        before.size === undefined || size === undefined
          ? (before.size ?? size)
          : { added: before.size.added + size.added, removed: before.size.removed + size.removed },
      // The latest call's lines are the ones nearest to the file as it stands.
      range: range ?? before.range,
    };
  }
  return files;
}

/** The distinct files a row's calls opened by name. */
export function rowPaths(calls: readonly ToolUseMessage[]): string[] {
  const paths = calls.map((call) => textOf(inputOf(call).file_path)).filter((path) => path !== undefined);
  return [...new Set(paths)];
}

/**
 * The facts at the end of a row's head. `failed` is how many calls failed, and
 * `madeGood` whether later runs made every one of them good.
 */
export function rowSummary(
  kind: GroupKind,
  calls: readonly ToolUseMessage[],
  failed: number,
  madeGood = false,
): ToolResultSummary[] {
  const summary: ToolResultSummary[] = [];
  if (kind === "edit") {
    const files = rowFiles(calls);
    if (files.length > 0) summary.push({ kind: "count", count: files.length, noun: "file" });
    const sizes = files.map((file) => file.size).filter((size) => size !== undefined);
    if (sizes.length > 0) {
      summary.push({
        kind: "diff",
        added: sizes.reduce((sum, size) => sum + size.added, 0),
        removed: sizes.reduce((sum, size) => sum + size.removed, 0),
      });
    }
  } else if (calls.length > 1) {
    summary.push({ kind: "count", count: calls.length, noun: kind === "read" ? "call" : "run" });
  }
  if (failed > 0) summary.push({ kind: "text", text: `${failed} failed` });
  if (failed > 0 && madeGood) summary.push({ kind: "text", text: "made good later" });
  return summary;
}

/** `parts` as one sentence would list them. */
function listed(parts: readonly string[]): string {
  if (parts.length < 3) return parts.join(" and ");
  return `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}`;
}

/**
 * What a finished turn's folded calls came to, leaving out what there was none
 * of, or `undefined` when they neither read, changed nor checked anything.
 * `checks` is how they left the checks they ran.
 */
export function workedLine(calls: readonly ToolUseMessage[], checks: CheckOutcome): string | undefined {
  const kinds = calls.map((call) => callKind(call, true));
  const reads = kinds.filter((kind) => kind === "read").length;
  const files = rowFiles(calls.filter((_, at) => kinds[at] === "edit")).length;
  const parts: string[] = [];
  if (reads > 0) parts.push(reads === 1 ? "read once" : `read ${reads} times`);
  if (files > 0) parts.push(`changed ${files} ${files === 1 ? "file" : "files"}`);
  if (checks !== null) parts.push(`left the checks ${checks}`);
  const line = listed(parts);
  return line === "" ? undefined : capitalized(line);
}

/** One call as its row's dot sees it. */
export interface MemberState {
  phase: ToolCallPhase;
  /** The background job the call became is still running. */
  jobRunning?: boolean;
  /** A failed check that a later run made good. */
  madeGood?: boolean;
}

/**
 * The row's dot. A closed row hides its calls' own, so the one that wants the
 * reader wins: a call waiting to be allowed, then one still running. After
 * that a row of checks is red while any red stands, since a later pass of one
 * check says nothing of another, and any other row reads as its latest call.
 */
export function rowPhase(kind: GroupKind, members: readonly MemberState[]): ToolCallPhase {
  if (members.some((member) => member.phase === "awaiting")) return "awaiting";
  if (members.some((member) => member.phase === "in_flight" || member.jobRunning === true)) return "in_flight";
  const latest = members[members.length - 1]?.phase ?? "idle";
  if (kind !== "check") return latest;
  const reds = members.filter((member) => member.phase === "error");
  if (reds.some((red) => red.madeGood !== true)) return "error";
  return latest === "error" ? "idle" : latest;
}
