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
  narrowEditInput,
  narrowEditStructured,
} from "@/lib/diff/edit-diff";
import { stripAnsi } from "@/lib/ansi/strip-ansi";
import { receiptPaths } from "@/lib/annotator/written-paths";
import { stripCallIdPrefix } from "@/lib/call-id-prefix";
import type { ToolUseMessage } from "@/lib/code-session-store";
import { hookRefusalReason, type ToolCallPhase } from "@/lib/code-session-store/tool-call-phase-visual";
import { basename } from "@/lib/display-path";

import { callKind } from "./call-kind";
import type { CheckOutcome } from "./checks";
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

/**
 * One call in a few words: its own description, else the line written for it,
 * else what it is about, else the first line of its command. `undefined` while
 * nothing of its input has arrived.
 */
export function callWords(call: ToolUseMessage, written: WrittenDescriptions): string | undefined {
  const input = inputOf(call);
  const described = textOf(input.description) ?? textOf(written[call.toolUseId]);
  if (described !== undefined) return described;
  const subject = firstText(input, SUBJECT_FIELDS);
  if (subject !== undefined) return subject;
  const path = firstText(input, PATH_FIELDS);
  if (path !== undefined) return basename(path);
  if (typeof input.command !== "string") return undefined;
  return textOf(textOf(stripCallIdPrefix(input.command, call.toolUseId))?.split("\n")[0]);
}

/**
 * The call the row's line names: the latest that has words. A call can join
 * its row before its input has come, and leaves the line as it was until then.
 */
export function lineCall(calls: readonly ToolUseMessage[], written: WrittenDescriptions): ToolUseMessage | undefined {
  for (let i = calls.length - 1; i >= 0; i--) {
    if (callWords(calls[i], written) !== undefined) return calls[i];
  }
  return undefined;
}

/** The row's line: the words of the call it names. */
export function rowLine(calls: readonly ToolUseMessage[], written: WrittenDescriptions): string | undefined {
  const call = lineCall(calls, written);
  return call && callWords(call, written);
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

/** One file a row's calls changed, with its size when a call reported one. */
export interface ChangedFile {
  path: string;
  size?: { added: number; removed: number };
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
      changes = [{ path, size: composeEditChangeCounts(diff) ?? createdSize(call) }];
    } else if (typeof call.result === "string") {
      changes = receiptPaths(call.result).map((changed) => ({ path: changed }));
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
  for (const { path, size } of calls.flatMap(changesOf)) {
    const at = files.findIndex((file) => sameFile(file.path, path));
    if (at < 0) {
      files.push({ path, size });
      continue;
    }
    const before = files[at];
    files[at] = {
      path: before.path.length >= path.length ? before.path : path,
      size:
        before.size === undefined || size === undefined
          ? (before.size ?? size)
          : { added: before.size.added + size.added, removed: before.size.removed + size.removed },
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
  return line === "" ? undefined : line[0].toUpperCase() + line.slice(1);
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
