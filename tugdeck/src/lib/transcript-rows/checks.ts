/**
 * checks — which of a turn's checks are the same check run again, and how each
 * one went.
 *
 * Two calls ran the same check when they ran the same commands in the same
 * directory. The commands are read as the shell would: a leading assignment,
 * a redirection and whatever the output was piped through are not part of
 * them, so `bun test 2>&1 | tail -3` is `bun test`. The arguments are, since
 * one suite's green says nothing of another's. The directory is the last `cd`
 * before the check, in its own command or in the turn's calls before it; with
 * none of those it is unknown, and unknown is the same only as unknown.
 *
 * How a check went is what its command reported, where it reported anything.
 * Where it did not, the call's exit status stands in, and only when it is the
 * check's own: a pipe gives the last filter's, and `tsc; echo done` echo's.
 * Otherwise nobody can say how it went, and the answer is `null`.
 *
 * A red is made good by a later run of the turn: the same check gone green, or
 * later runs that report as passed every unit the red ones named. The second
 * is a batch that went red and had its red files run again alone, so it asks
 * for the same label in the same directory. A label alone is never enough,
 * since one label covers any selection.
 *
 * Pure.
 *
 * @module lib/transcript-rows/checks
 */

import { stripCallIdPrefix } from "@/lib/call-id-prefix";
import type { Message, ToolUseMessage } from "@/lib/code-session-store";
import type { JobItem } from "@/lib/code-session-store/select-jobs";
import type { ToolCallPhase } from "@/lib/code-session-store/tool-call-phase-visual";
import { reportTable, type ReportRow } from "@/lib/report-model";
import type { Report } from "@/lib/report-store";
import { shellPipelines } from "@/lib/shell-statements";

import { callKind, checkName, isCheckCommand, withoutAssignments } from "./call-kind";

/** A directory as the commands name it, or `null` when they do not say. */
type Directory = string | null;

/** What one call's command says of checks and directories. */
interface CommandReading {
  /** The checks it runs; `dir` is absent when no `cd` comes before one. */
  checks: readonly { words: readonly string[]; dir?: Directory }[];
  /** Where it ends up; absent when it never moves. */
  dir?: Directory;
  /** A check's output goes through another command, which has the exit status. */
  piped: boolean;
  /** Its success is its one check's success. */
  statusIsCheck: boolean;
}

const NOTHING: CommandReading = { checks: [], piped: false, statusIsCheck: false };

/** Where `cd` with these arguments leads, from `from`. */
function directoryAfter(args: readonly string[], from: Directory | undefined): Directory {
  const target = args.filter((arg) => arg === "-" || !arg.startsWith("-")).pop();
  if (target === undefined || target === "-") return null;
  const named = target.length > 1 ? target.replace(/\/+$/, "") : target;
  return typeof from === "string" && !/^[/~$]/.test(named) ? `${from}/${named}` : named;
}

function readCommand(command: string): CommandReading {
  const pipelines = shellPipelines(command);
  if (pipelines === null) return NOTHING;
  const checks: { words: readonly string[]; dir?: Directory }[] = [];
  let dir: Directory | undefined;
  let piped = false;
  let lastIsCheck = false;
  for (const pipeline of pipelines) {
    lastIsCheck = false;
    pipeline.forEach((one, at) => {
      const words = withoutAssignments(one.words);
      if (words[0] === "cd" && pipeline.length === 1) dir = directoryAfter(words.slice(1), dir);
      if (!isCheckCommand(one)) return;
      checks.push(dir === undefined ? { words } : { words, dir });
      if (at < pipeline.length - 1) piped = true;
      else lastIsCheck = true;
    });
  }
  return {
    checks,
    ...(dir === undefined ? {} : { dir }),
    piped,
    statusIsCheck: !piped && lastIsCheck && checks.length === 1,
  };
}

/** Messages are never changed in place, so a command is read once. */
const readings = new WeakMap<ToolUseMessage, CommandReading>();

function readingOf(call: ToolUseMessage): CommandReading {
  const known = readings.get(call);
  if (known !== undefined) return known;
  const command = (call.input as { command?: unknown } | null)?.command;
  const reading =
    call.toolName.toLowerCase() === "bash" && typeof command === "string"
      ? readCommand(stripCallIdPrefix(command, call.toolUseId))
      : NOTHING;
  readings.set(call, reading);
  return reading;
}

/** One call of a turn that ran a check. */
export interface TurnCheck {
  call: ToolUseMessage;
  /** Equal for two calls that ran the same check. */
  key: string;
  /** Equal for two calls whose checks ran in the same directories. */
  place: string;
  /** The turn's earlier calls with this key, oldest first. */
  earlierRuns: readonly ToolUseMessage[];
}

/**
 * A turn's checks, by call. `messages` are the whole turn's, though a turn
 * the user spoke in is drawn as several rows: a check has one history.
 * `corrected` says Tug's hook declined a call, which then ran nothing.
 */
export function turnChecks(
  messages: readonly Message[],
  corrected: (call: ToolUseMessage) => boolean,
): ReadonlyMap<string, TurnCheck> {
  const checks = new Map<string, TurnCheck>();
  const runs = new Map<string, ToolUseMessage[]>();
  let carried: Directory = null;
  for (const call of messages) {
    // A subagent has a shell of its own, and its calls are in no row.
    if (call.kind !== "tool_use" || call.parentToolUseId !== undefined || corrected(call)) continue;
    const reading = readingOf(call);
    const before = carried;
    if (reading.dir !== undefined) carried = reading.dir;
    if (reading.checks.length === 0 || callKind(call) !== "check") continue;
    const key = JSON.stringify(reading.checks.map(({ words, dir = before }) => [dir, ...words]));
    const place = JSON.stringify([...new Set(reading.checks.map(({ dir = before }) => dir))]);
    const earlierRuns = runs.get(key) ?? [];
    checks.set(call.toolUseId, { call, key, place, earlierRuns });
    runs.set(key, [...earlierRuns, call]);
  }
  return checks;
}

/** How a check went, or `null` while it runs and where nobody can say. */
export type CheckOutcome = "green" | "red" | null;

/** How the call that ran a check stands, beside what its command reported. */
export interface CheckEnd {
  phase: ToolCallPhase;
  /** The background job the call became. */
  job?: Pick<JobItem, "status">;
}

/** Whether a call ran and has ended. One a hook declined is over and never ran. */
const hasRun = ({ phase, job }: CheckEnd): boolean =>
  phase !== "in_flight" && phase !== "awaiting" && phase !== "steered" && job?.status !== "running";

const hasFailed = ({ phase, job }: CheckEnd): boolean => phase === "error" || job?.status === "failed";

/** What an ended call's runs came to. */
const endedRuns = (end: CheckEnd, report: Report | null): ReportRow[] =>
  reportTable({ runs: report?.runs ?? [] }, "finished", 0, {
    callFailed: hasFailed(end),
    jobCompleted: end.job?.status === "completed",
  }).rows;

export function checkOutcome(call: ToolUseMessage, end: CheckEnd, report: Report | null): CheckOutcome {
  if (!hasRun(end)) return null;
  const { phase, job } = end;
  const callFailed = hasFailed(end);
  if (report !== null && report.runs.length > 0) {
    const states = endedRuns(end, report).map((row) => row.state);
    if (states.includes("failed")) return "red";
    return states.every((state) => state === "passed") ? "green" : null;
  }
  const { piped, statusIsCheck } = readingOf(call);
  if (piped || phase === "interrupted") return null;
  if (callFailed) return "red";
  // A background launch returns well whatever its command goes on to do.
  const launched = (call.input as { run_in_background?: unknown } | null)?.run_in_background === true;
  const ended = job === undefined ? phase === "success" && !launched : job.status === "completed";
  return ended && statusIsCheck ? "green" : null;
}

/** How a call stands, and what its command reported. */
export interface CheckStanding {
  end: CheckEnd;
  report: Report | null;
}

interface CheckThatWent extends CheckStanding {
  check: TurnCheck;
  outcome: CheckOutcome;
}

/** Every red unit a red call's runs named, or `null` when some red has no name. */
function namedReds({ end, report }: CheckThatWent): { label: string; name: string }[] | null {
  const failed = endedRuns(end, report).filter((row) => row.state === "failed");
  if (failed.length === 0) return null;
  const named = failed.map(({ run, reds, redCount }) =>
    run.label && reds.length > 0 && reds.length === redCount
      ? reds.map(({ name }) => ({ label: run.label ?? "", name }))
      : null,
  );
  return named.some((reds) => reds === null) ? null : named.flatMap((reds) => reds ?? []);
}

/** The mark's words: what the green run says of itself, when one does. */
function madeGoodWords({ end, report }: CheckThatWent, label?: string): string {
  const row = endedRuns(end, report)
    .filter((one) => one.state === "passed" && (label === undefined || one.label === label))
    .pop();
  return row === undefined ? "Made good later" : `Made good later: ${row.verdict}`;
}

/** The words for a red that a call in `later` made good, or `null` while none has. */
function laterGood(red: CheckThatWent, later: readonly CheckThatWent[]): string | null {
  let left = namedReds(red);
  for (const one of later) {
    if (one.check.key === red.check.key && one.outcome === "green") return madeGoodWords(one);
    if (left === null || one.check.place !== red.check.place || !hasRun(one.end)) continue;
    const { label } = left[0];
    const finished = one.report?.runs.filter((run) => run.finished === true) ?? [];
    left = left.filter(
      (unit) =>
        !finished.some(
          (run) =>
            run.label === unit.label &&
            run.units?.some(({ name, status }) => name === unit.name && status === "pass") === true,
        ),
    );
    if (left.length === 0) return madeGoodWords(one, label);
  }
  return null;
}

/**
 * The turn's red calls that a later one made good, each with the words that
 * say so. `checks` are the turn's in order, as {@link turnChecks} gives them.
 */
export function madeGood(
  checks: ReadonlyMap<string, TurnCheck>,
  standingOf: (call: ToolUseMessage) => CheckStanding,
): ReadonlyMap<string, string> {
  return marksOf(howEachWent(checks, standingOf));
}

/**
 * How `calls`, some of the turn's, left the checks they ran: red while any
 * check's latest known outcome is a red that no later run made good, green
 * when none is, and `null` when nobody can say of any.
 */
export function checksLeft(
  checks: ReadonlyMap<string, TurnCheck>,
  standingOf: (call: ToolUseMessage) => CheckStanding,
  calls: ReadonlySet<string>,
): CheckOutcome {
  const went = howEachWent(checks, standingOf);
  const marks = marksOf(went);
  const latest = new Map<string, CheckOutcome>();
  for (const { check, outcome } of went) {
    const id = check.call.toolUseId;
    if (outcome !== null && calls.has(id)) latest.set(check.key, marks.has(id) ? "green" : outcome);
  }
  if (latest.size === 0) return null;
  return [...latest.values()].includes("red") ? "red" : "green";
}

/** Where one check stood after a call ran it. */
export type CheckState = "green" | "red" | "stopped" | "refused" | "unknown";

/** One check a row ran, by name, and where it stood after each of its calls. */
export interface CheckHistory {
  name: string;
  states: readonly CheckState[];
}

const isOver = ({ phase, job }: CheckEnd): boolean =>
  phase !== "in_flight" && phase !== "awaiting" && job?.status !== "running";

/**
 * How each check that `calls` ran went, in the order they were first run,
 * leaving out a call that still runs. Two selections of one check share a
 * name, so the name stands red until every red under it was made good, and
 * only by these calls: what a later row did is no part of this one.
 */
export function checkHistories(
  calls: readonly ToolUseMessage[],
  checks: ReadonlyMap<string, TurnCheck>,
  standingOf: (call: ToolUseMessage) => CheckStanding,
): CheckHistory[] {
  const own = new Map(
    calls.flatMap(({ toolUseId }): [string, TurnCheck][] => {
      const check = checks.get(toolUseId);
      return check === undefined ? [] : [[toolUseId, check]];
    }),
  );
  const went = howEachWent(own, standingOf)
    .filter(({ end }) => isOver(end))
    .map((one) => ({ ...one, name: nameOf(one.check.call) }));
  const histories = new Map<string, CheckState[]>();
  went.forEach((one, at) => {
    const states = histories.get(one.name) ?? [];
    histories.set(one.name, states);
    const redStands = (): boolean =>
      went.some(
        (red, from) =>
          from <= at &&
          red.name === one.name &&
          red.outcome === "red" &&
          laterGood(red, went.slice(from + 1, at + 1)) === null,
      );
    if (one.outcome !== null) states.push(redStands() ? "red" : "green");
    else if (one.end.phase === "steered") states.push("refused");
    else states.push(one.end.phase === "interrupted" ? "stopped" : "unknown");
  });
  return [...histories].map(([name, states]) => ({ name, states }));
}

/** What a call's checks are called, one that runs several at once by all of them. */
const nameOf = (call: ToolUseMessage): string =>
  [...new Set(readingOf(call).checks.map(({ words }) => checkName(words)))].join(" and ");

function howEachWent(
  checks: ReadonlyMap<string, TurnCheck>,
  standingOf: (call: ToolUseMessage) => CheckStanding,
): CheckThatWent[] {
  return [...checks.values()].map((check) => {
    const { end, report } = standingOf(check.call);
    return { check, end, report, outcome: checkOutcome(check.call, end, report) };
  });
}

function marksOf(went: readonly CheckThatWent[]): ReadonlyMap<string, string> {
  const marks = new Map<string, string>();
  went.forEach((one, at) => {
    const words = one.outcome === "red" ? laterGood(one, went.slice(at + 1)) : null;
    if (words !== null) marks.set(one.check.call.toolUseId, words);
  });
  return marks;
}
