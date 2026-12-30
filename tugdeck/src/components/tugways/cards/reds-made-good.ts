/**
 * reds-made-good — how a turn's checks came out, read from the session: how
 * each one went, which reds a later run made good, and whether a turn's work
 * left its checks green.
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
import { type CheckOutcome, checkOutcome, checksLeft, type CheckStanding, madeGood, turnChecks } from "@/lib/transcript-rows/checks";

import { isTugCorrectedCall, toolCallPhase } from "./session-assistant-renderer-dispatch";

/** What the marks are read from, beside the turn itself. */
export interface CheckRecords {
  reports: Pick<ReportStore, "get" | "getSettled">;
  jobs: readonly JobItem[];
}

function standingFrom(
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

/** How each of a turn's checks went, by call. `messages` are the whole turn's. */
export function checkOutcomes(
  messages: readonly Message[],
  records: CheckRecords,
  turnInterrupted: boolean,
): ReadonlyMap<string, CheckOutcome> {
  const standingOf = standingFrom(records, turnInterrupted);
  return new Map(
    [...turnChecks(messages, isTugCorrectedCall)].map(([id, { call }]) => {
      const { end, report } = standingOf(call);
      return [id, checkOutcome(call, end, report)];
    }),
  );
}

/** How `calls`, some of the turn's, left the checks they ran. `messages` are the whole turn's. */
export function workLeftChecks(
  messages: readonly Message[],
  calls: readonly ToolUseMessage[],
  records: CheckRecords,
  turnInterrupted: boolean,
): CheckOutcome {
  return checksLeft(
    turnChecks(messages, isTugCorrectedCall),
    standingFrom(records, turnInterrupted),
    new Set(calls.map((call) => call.toolUseId)),
  );
}

const NO_MARKS = "[]";
const subscribeToNothing = (): (() => void) => () => {};

/**
 * What `read` makes of the session's records, or `null` while there is no
 * `read`. It is read again only when a call or a job ends, and it answers one
 * string, so an answer that has not changed renders nothing.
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

/** {@link workLeftChecks}, kept current. */
export function useWorkLeftChecks(
  messages: readonly Message[],
  calls: readonly ToolUseMessage[],
  session: CodeSessionStore,
  turnInterrupted: boolean,
): CheckOutcome {
  const read = React.useMemo(
    () => (records: CheckRecords) => workLeftChecks(messages, calls, records, turnInterrupted) ?? "",
    [messages, calls, turnInterrupted],
  );
  const left = useCheckReading(session, read);
  return left === "green" || left === "red" ? left : null;
}
