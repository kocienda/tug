/**
 * work-summary-requests — has one line written for each grouped row of a live
 * turn, once, when the row is finished, and one for the work the turn folds
 * away, when it ends.
 *
 * A row is finished when none of its calls is at work and none can join it:
 * something stands after it, or the turn is over. The row is looked at when the
 * session changes and on nothing else. A turn's work is told by its rows'
 * titles as they stand when it ends, so it waits on no line but its own.
 *
 * Only work seen to finish here is asked about. A row that had finished before
 * its turn was first seen came from a replay, and so does whatever finishes
 * while one runs; those lines come back from the ledger or not at all. Nothing
 * is asked of a private session, or of any while the setting is off; tugcast
 * would refuse both as well. A turn that was private for any of its length is
 * never asked about whole.
 *
 * The same watch says which titles are still to change, and the heads hold
 * those to one line: a row's until it is finished, and then until its line has
 * been answered for. tugcast answers every request, with nothing when it wrote
 * no line. An answer lost with the connection is not waited for.
 *
 * Laws: [L03] the watch is armed in a layout effect; [L24] a request is an
 * act off a store's change and no React state.
 *
 * @module components/tugways/cards/work-summary-requests
 */

import { useLayoutEffect } from "react";

import type { CodeSessionSnapshot, CodeSessionStore, Message, ToolUseMessage } from "@/lib/code-session-store";
import { sessionPrivateStore } from "@/lib/session-private-store";
import { summarizeWorkStore } from "@/lib/summarize-work-store";
import { type CheckOutcome, checkOutcome, type CheckStanding, type TurnCheck, turnChecks } from "@/lib/transcript-rows/checks";
import { callStanding, callWords, ownWords, type WrittenDescriptions } from "@/lib/transcript-rows/head-text";
import { type WorkStretch, workStretchKey, type WorkSummaryRequest, writtenLine } from "@/lib/transcript-rows/work-summary";
import { type TranscriptView, transcriptViewStore } from "@/lib/transcript-view-store";

import { rowStretch, rowTitle, standingFrom } from "./reds-made-good";
import { isTugCorrectedCall } from "./session-assistant-renderer-dispatch";
import { finishedRows, type GroupedRow, shownText, turnRows } from "./transcript-turn-rows";
import { workedRow, workedStretch } from "./transcript-worked";

/** How much of what was said before a row goes with it. */
const SAID_CHARS = 600;

/** One call for the side model: its own words, else its tool and its subject, and how it went when that is known. */
function workItem(
  call: ToolUseMessage,
  { end }: CheckStanding,
  outcome: CheckOutcome,
  written: WrittenDescriptions,
): string {
  const subject = callWords(call, written);
  const words = ownWords(call, written) ?? (subject === undefined ? call.toolName : `${call.toolName}: ${subject}`);
  const went =
    end.phase === "steered"
      ? "not run"
      : end.phase === "interrupted"
        ? "stopped"
        : outcome === "red" || end.phase === "error" || end.job?.status === "failed"
          ? "failed"
          : outcome === "green"
            ? "passed"
            : undefined;
  return went === undefined ? words : `${words} (${went})`;
}

/** The end of the last thing the assistant said before `call`, where it says what comes next. */
function saidBefore(
  messages: readonly Message[],
  call: ToolUseMessage,
  textOf: ReturnType<typeof shownText>,
): string | undefined {
  for (let at = messages.indexOf(call) - 1; at >= 0; at--) {
    const message = messages[at];
    const text = message.kind === "assistant_text" ? textOf(message).trim() : "";
    if (text !== "") return text.length > SAID_CHARS ? `…${text.slice(1 - SAID_CHARS)}` : text;
  }
  return undefined;
}

/** A turn's messages in the stretches the transcript draws as rows: the user's words part them. */
function assistantSlices(messages: readonly Message[]): Message[][] {
  const slices: Message[][] = [[]];
  for (const message of messages) {
    if (message.kind === "user_message") slices.push([]);
    else slices[slices.length - 1].push(message);
  }
  return slices;
}

/** One turn as it stands. */
interface TurnSeen {
  turnKey: string;
  messages: readonly Message[];
  /** Whether it has ended, and whether it was cut short. */
  over: boolean;
  interrupted: boolean;
}

/** What a look at a turn finds. */
export interface FinishedWork {
  /** A request for each finished stretch that `skip` does not name. */
  requests: WorkSummaryRequest[];
  /** Some row still has a call at work. */
  working: boolean;
  /** A row is at rest, and only the next thing painted will say it is finished. */
  resting: boolean;
  /** The rows not finished, by key: those at work and one at rest that a call may still join. */
  unfinished: string[];
}

/**
 * The finished rows of `turn`, and once it is over the work it folds away.
 * `skip` names the stretches already dealt with, by key.
 */
export function finishedWork(
  turn: TurnSeen,
  skip: ReadonlySet<string>,
  view: TranscriptView,
  session: Pick<CodeSessionStore, "streamingDocument" | "reports">,
  { jobs, commandDescriptions, workSummaries }: Pick<CodeSessionSnapshot, "jobs" | "commandDescriptions" | "workSummaries">,
): FinishedWork {
  const found: FinishedWork = { requests: [], working: false, resting: false, unfinished: [] };
  const records = { reports: session.reports, jobs };
  const standingOf = standingFrom(records, turn.interrupted);
  let known: ReadonlyMap<string, TurnCheck> | null = null;
  const checks = (): ReadonlyMap<string, TurnCheck> => (known ??= turnChecks(turn.messages, isTugCorrectedCall));

  const atWork = (call: ToolUseMessage): boolean => {
    const { end } = standingOf(call);
    return callStanding(end.phase, end.job) === "working";
  };
  const itemOf = (call: ToolUseMessage): string => {
    const standing = standingOf(call);
    const outcome = checks().has(call.toolUseId) ? checkOutcome(call, standing.end, standing.report) : null;
    return workItem(call, standing, outcome, commandDescriptions);
  };
  /** A grouped row as one item: the line written for it, else what its calls came to. */
  const rowItem = (row: GroupedRow): string | undefined => {
    const written = writtenLine(workSummaries, rowStretch(row));
    if (written !== undefined) return written;
    const { line } = rowTitle(row, checks(), commandDescriptions, workSummaries, records, turn.interrupted);
    // An edit row's line is its files alone: its head says what became of them.
    return line !== undefined && row.kind === "edit" ? `Edits: ${line}` : line;
  };

  const slices = assistantSlices(turn.messages);
  slices.forEach((slice, at) => {
    const ask = (stretch: WorkStretch, first: ToolUseMessage, work: string[]): void => {
      const said = saidBefore(turn.messages, first, shownText(slice, turn.turnKey, session.streamingDocument));
      found.requests.push({ ...stretch, work, ...(said === undefined ? {} : { said }) });
    };
    const rows = turnRows(slice, view, turn.turnKey, session.streamingDocument, turn.over);
    for (const row of rows?.headBefore.values() ?? []) {
      if (row.kind === "records") continue;
      const grouped = row as GroupedRow;
      const stretch = rowStretch(grouped);
      const key = workStretchKey(stretch);
      if (skip.has(key)) continue;
      const working = grouped.calls.some(atWork);
      const resting = !working && !turn.over && at === slices.length - 1 && row.key === rows?.openKey;
      if (working) found.working = true;
      if (resting) found.resting = true;
      if (working || resting) found.unfinished.push(key);
      else ask(stretch, grouped.calls[0], grouped.calls.map(itemOf));
    }

    if (!turn.over || !view.fold_finished) return;
    const fold = workedRow(slice, turn.turnKey, session.streamingDocument, rows);
    if (fold === null || skip.has(workStretchKey(workedStretch(fold)))) return;
    const folded = new Map(fold.calls.map((call) => [call.toolUseId, call]));
    const work: string[] = [];
    for (const row of finishedRows(slice, turn.turnKey, session.streamingDocument)) {
      const calls = row.callIds.map((id) => folded.get(id)).filter((call) => call !== undefined);
      if (calls.length === 0) continue;
      if (row.type !== "group") {
        work.push(...calls.map(itemOf));
        continue;
      }
      // A check still running has yet to say how it went. A job of no kind,
      // such as a server left up, is told as started and holds nothing back.
      if (calls.some(atWork)) {
        found.working = true;
        return;
      }
      const title = rowItem({ key: row.key, kind: row.kind, calls });
      work.push(...(title === undefined ? calls.map(itemOf) : [title]));
    }
    ask(workedStretch(fold), fold.calls[0], work);
  });
  return found;
}

/** What a watch asks of the session. */
export type WatchedSession = Pick<
  CodeSessionStore,
  "subscribe" | "observeStreamText" | "getSnapshot" | "streamingDocument" | "reports" | "askWorkSummary" | "unsettledWork"
>;

/** Ask about the work of `session` as it finishes while the setting is on, until the answer is called. */
export function watchFinishedWork(
  session: WatchedSession,
  isOn: () => boolean,
  isPrivate: () => boolean,
  viewOf: () => TranscriptView,
): () => void {
  /** The stretches asked about, and those that never will be. */
  const dealtWith = new Set<string>();
  /** The turns seen live that may still have a row to finish. */
  const turns = new Set<string>();
  /** Those of them that were private at some point. */
  const privateTurns = new Set<string>();
  /** The stretches asked about whose answer is still to come. */
  const unanswered = new Set<string>();
  let unfinished: string[] = [];
  let resting = false;
  let last: { from: CodeSessionSnapshot; view: TranscriptView } | null = null;

  const look = (): void => {
    const snap = session.getSnapshot();
    const view = viewOf();
    const { activeTurn: active, transcript } = snap;
    last = { from: snap, view };
    resting = false;
    unfinished = [];
    const deal = (turn: TurnSeen, live: boolean): FinishedWork => {
      const found = finishedWork(turn, dealtWith, view, session, snap);
      unfinished.push(...found.unfinished);
      for (const request of found.requests) {
        const key = workStretchKey(request);
        dealtWith.add(key);
        if (!live || (request.scope === "turn" && privateTurns.has(turn.turnKey))) continue;
        unanswered.add(key);
        session.askWorkSummary(request);
      }
      return found;
    };
    const hidden = isPrivate();
    if (hidden && active !== null) privateTurns.add(active.turnKey);
    const asks = snap.phase !== "replaying" && isOn() && !hidden;
    for (const turnKey of turns) {
      if (turnKey === active?.turnKey) continue;
      const turn = transcript.find((entry) => entry.turnKey === turnKey);
      const interrupted = turn !== undefined && turn.turnEndReason !== "complete";
      const working =
        turn !== undefined && deal({ turnKey, messages: turn.messages, over: true, interrupted }, asks).working;
      if (working) continue;
      turns.delete(turnKey);
      privateTurns.delete(turnKey);
    }
    if (active === null || active.suppressed) return;
    const { turnKey, messages } = active;
    const found = deal({ turnKey, messages, over: false, interrupted: false }, asks && turns.has(turnKey));
    turns.add(turnKey);
    resting = found.resting;
  };

  /** Say which titles are still to change. */
  const tell = (): void => {
    const { phase, transportState, workSummaries } = session.getSnapshot();
    // What was asked over a connection since lost may never be answered.
    if (phase === "replaying" || transportState !== "online") unanswered.clear();
    for (const key of unanswered) {
      if (workSummaries[key] !== undefined) unanswered.delete(key);
    }
    session.unsettledWork.set(new Set([...unfinished, ...unanswered]));
  };

  const changed = (): void => {
    const now = session.getSnapshot();
    const same =
      last !== null &&
      last.view === viewOf() &&
      last.from.phase === now.phase &&
      last.from.jobs === now.jobs &&
      last.from.transcript === now.transcript &&
      last.from.activeTurn?.turnKey === now.activeTurn?.turnKey &&
      last.from.activeTurn?.messages === now.activeTurn?.messages;
    if (!same) look();
    tell();
  };
  // A sentence begun after a row changes no message once it is streaming.
  const spoke = (): void => {
    if (!resting) return;
    look();
    tell();
  };
  look();
  tell();
  const leave = [session.subscribe(changed), session.observeStreamText(spoke)];
  return () => {
    leave.forEach((one) => one());
    session.unsettledWork.set(new Set());
  };
}

/** {@link watchFinishedWork}, for as long as the card holds `session`. */
export function useWorkSummaryRequests(session: CodeSessionStore): void {
  useLayoutEffect(
    () =>
      watchFinishedWork(
        session,
        summarizeWorkStore.getSnapshot,
        () => sessionPrivateStore.isPrivate(session.getSnapshot().tugSessionId),
        transcriptViewStore.getSnapshot,
      ),
    [session],
  );
}
