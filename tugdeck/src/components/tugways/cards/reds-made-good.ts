/**
 * reds-made-good — what a turn's calls came to, read from the session: how
 * each check went, which reds a later run made good, which calls reported, and
 * the line of a grouped row.
 * It reads the calls, the jobs they became and what each one reported.
 *
 * The transcript and Find's index both read a turn here, so the words that are
 * drawn are the words that are found.
 *
 * Laws: [L02] the jobs and the reports through `useSyncExternalStore`.
 *
 * @module components/tugways/cards/reds-made-good
 */

import React from "react";

import type { MadeGoodMarks } from "@/components/tugways/blocks/made-good-mark";
import type { CodeSessionStore, Message, ToolUseMessage } from "@/lib/code-session-store";
import type { JobItem } from "@/lib/code-session-store/select-jobs";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import type { ReportStore } from "@/lib/report-store";
import {
  checkHistories,
  type CheckStanding,
  madeGood,
  type TurnCheck,
  turnChecks,
} from "@/lib/transcript-rows/checks";
import { callStanding, namedCall, type RowCalls, rowLine, type WrittenDescriptions } from "@/lib/transcript-rows/head-text";
import { type WorkStretch, type WorkSummaries, writtenLine } from "@/lib/transcript-rows/work-summary";

import { isTugCorrectedCall, toolCallPhase } from "./session-assistant-renderer-dispatch";
import type { GroupedRow } from "./transcript-turn-rows";

/** What the marks are read from, beside the turn itself. */
export interface CheckRecords {
  reports: Pick<ReportStore, "get" | "getSettled">;
  jobs: readonly JobItem[];
}

/** How each call stands and what it reported, read from `records`. */
export function standingFrom(
  { reports, jobs }: CheckRecords,
  turnInterrupted: boolean,
): (call: ToolUseMessage) => CheckStanding {
  return (call) => {
    const live = reports.get(call.toolUseId);
    return {
      // A call held on a dialog has not ended either, so which it is does not matter.
      end: {
        phase: toolCallPhase(call, false, turnInterrupted),
        job: jobs.find((job) => job.toolUseId === call.toolUseId),
      },
      report: live !== null && live.runs.length > 0 ? live : reports.getSettled(call.toolUseId),
    };
  };
}

/** The marks of one turn, by call. `messages` are the whole turn's. */
export function redsMadeGood(
  messages: readonly Message[],
  records: CheckRecords,
  turnInterrupted: boolean,
): MadeGoodMarks {
  return madeGood(turnChecks(messages, isTugCorrectedCall), standingFrom(records, turnInterrupted));
}

/**
 * The calls among `messages` that reported, read from their recorded runs and
 * so the same live and replayed. A subagent's call is drawn inside its
 * parent's block, so the parent is among them too.
 */
export function reportedCalls(
  messages: readonly Message[],
  { reports }: Pick<CheckRecords, "reports">,
): ReadonlySet<string> {
  const parents = new Map<string, string | undefined>();
  for (const message of messages) {
    if (message.kind === "tool_use") parents.set(message.toolUseId, message.parentToolUseId);
  }
  const reported = new Set<string>();
  for (const id of parents.keys()) {
    if (![reports.get(id), reports.getSettled(id)].some((report) => report !== null && report.runs.length > 0)) continue;
    for (let at: string | undefined = id; at !== undefined && !reported.has(at); at = parents.get(at)) reported.add(at);
  }
  return reported;
}

/** The stretch of work a row is, so far. */
export const rowStretch = ({ calls }: GroupedRow): WorkStretch => ({
  scope: "row",
  firstCall: calls[0].toolUseId,
  lastCall: calls[calls.length - 1].toolUseId,
});

/** What a grouped row's head says in its line. */
export interface RowTitle {
  line?: string;
  /** Where in the row the call the line names is, or -1 when it speaks for them all. */
  named: number;
}

/**
 * The title of `row`. `checks` are the whole turn's; a row of another kind
 * needs none. At rest it is the line written for exactly these calls, and what
 * they came to until there is one.
 */
export function rowTitle(
  row: GroupedRow,
  checks: ReadonlyMap<string, TurnCheck> | null,
  written: WrittenDescriptions,
  summaries: WorkSummaries,
  records: CheckRecords,
  turnInterrupted: boolean,
): RowTitle {
  const standingOf = standingFrom(records, turnInterrupted);
  const from: RowCalls = {
    kind: row.kind,
    calls: row.calls,
    standings: row.calls.map((call) => {
      const { phase, job } = standingOf(call).end;
      return callStanding(phase, job);
    }),
    checks: row.kind === "check" && checks !== null ? checkHistories(row.calls, checks, standingOf) : [],
  };
  const named = namedCall(from, written);
  const summary = named < 0 ? writtenLine(summaries, rowStretch(row)) : undefined;
  return { line: summary ?? rowLine(from, written), named };
}

const NO_MARKS = "[]";
const NO_CALLS = "[]";
const subscribeToNothing = (): (() => void) => () => {};

/**
 * What `read` makes of the session's records, or `null` while there is no
 * `read`. It is read again only when a call or a job ends, or an ended call
 * first reports, and it answers one string, so an answer that has not changed
 * renders nothing.
 */
export function useCheckReading(
  session: CodeSessionStore,
  read: ((records: CheckRecords) => string) | null,
): string | null {
  const subscribe = React.useCallback(
    (changed: () => void): (() => void) => {
      const leave = [session.subscribe(changed), session.reports.subscribeSettled(changed)];
      return () => leave.forEach((one) => one());
    },
    [session],
  );
  const getSnapshot = React.useMemo(() => {
    if (read === null) return () => null;
    let from: { jobs: readonly JobItem[]; settled: number } | null = null;
    let answer = "";
    // The session publishes far more often than a call ends.
    return () => {
      const { jobs } = session.getSnapshot();
      const settled = session.reports.getSettledVersion();
      if (from === null || from.jobs !== jobs || from.settled !== settled) {
        from = { jobs, settled };
        answer = read({ reports: session.reports, jobs });
      }
      return answer;
    };
  }, [read, session]);
  return useSyncExternalStore(read === null ? subscribeToNothing : subscribe, getSnapshot);
}

/** One turn's marks, or none while `on` is false. */
export function useRedsMadeGood(
  on: boolean,
  messages: readonly Message[],
  session: CodeSessionStore,
  turnInterrupted: boolean,
): MadeGoodMarks {
  const read = React.useMemo(
    () =>
      on ? (records: CheckRecords) => JSON.stringify([...redsMadeGood(messages, records, turnInterrupted)]) : null,
    [on, messages, turnInterrupted],
  );
  const marks = useCheckReading(session, read) ?? NO_MARKS;
  return React.useMemo(() => new Map(JSON.parse(marks) as [string, string][]), [marks]);
}

/** {@link rowTitle}, kept current. */
export function useRowTitle(
  row: GroupedRow,
  checks: ReadonlyMap<string, TurnCheck> | null,
  written: WrittenDescriptions,
  summaries: WorkSummaries,
  session: CodeSessionStore,
  turnInterrupted: boolean,
): RowTitle {
  const read = React.useMemo(
    () => (records: CheckRecords) => JSON.stringify(rowTitle(row, checks, written, summaries, records, turnInterrupted)),
    [row, checks, written, summaries, turnInterrupted],
  );
  const title = useCheckReading(session, read) ?? '{"named":-1}';
  return React.useMemo(() => JSON.parse(title) as RowTitle, [title]);
}

/** {@link reportedCalls}, kept current, or none while `on` is false. */
export function useReportedCalls(
  on: boolean,
  messages: readonly Message[],
  session: CodeSessionStore,
): ReadonlySet<string> {
  const read = React.useMemo(
    () => (on ? (records: CheckRecords) => JSON.stringify([...reportedCalls(messages, records)]) : null),
    [on, messages],
  );
  const reported = useCheckReading(session, read) ?? NO_CALLS;
  return React.useMemo(() => new Set(JSON.parse(reported) as string[]), [reported]);
}
