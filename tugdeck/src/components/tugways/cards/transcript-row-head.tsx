/**
 * TranscriptRowHead — the head of a grouped row: a stretch of one kind of
 * call, drawn as one tool block above the calls themselves.
 *
 * It is a `BlockChrome` like any call's, so it reads as one more block in the
 * run. At work, its line is its current call's words. At rest, it is what all
 * its calls came to, and then the line written for them once that arrives.
 * Until that line is answered for, the title is held to one line; what stays
 * is shown whole (`TranscriptRowLine`).
 * Open, it lists the files behind the row, and the calls follow it. A file a
 * row changed is a reference wherever the head names it, in the line and in
 * the list, and opens at the lines that were changed.
 *
 * A row at work times its current call, in the header's own clock, once the
 * call has run long enough to be worth timing ({@link CLOCK_FROM_MS}).
 *
 * Closed, its line comes up from faint when it names a new call after standing
 * a while, so a row whose words change in place is seen to have moved
 * ({@link useLineBeat}). Calls that follow one another quickly change the words
 * with no mark, and so does a row coming to rest, which is no new call.
 *
 * A row of checks draws what each of its calls reported, running and ended
 * alike, with the rows the call's own block draws, all in one table. A check that ran earlier
 * in the turn has those runs above it, a row each, so the
 * latest row tells the check's whole story. A new call comes last, so the stack
 * only grows at its foot. Open, the calls show their own tables and these are
 * hidden.
 *
 * The words and the facts are `lib/transcript-rows/head-text`'s, which Find
 * projects from as well. The fold is the card's ({@link useTranscriptRowFold}).
 *
 * Laws: [L02] the fold, the jobs, the reports and the written lines through
 * `useSyncExternalStore`; [L06] a closed row's calls and an open row's tables
 * are hidden by the stylesheet, and the mark of a new line is written on its
 * element for the stylesheet to play;
 * [L23] the folds in these tables have keys of their own; [L26] the head is
 * keyed by its row and mounts beside its calls; [L43] composed from library
 * parts.
 *
 * @module components/tugways/cards/transcript-row-head
 */

import "./transcript-row-head.css";

import React from "react";

import { BlockChrome } from "@/components/tugways/blocks/block-chrome";
import { DiffMeasures } from "@/components/tugways/blocks/header-measure";
import { MadeGoodContext, MadeGoodMark } from "@/components/tugways/blocks/made-good-mark";
import { ToolCallMetaContext, type ToolCallMeta } from "@/components/tugways/blocks/collapse-context";
import { useReportStore } from "@/components/tugways/blocks/report-context";
import { useTranscriptRowFold } from "@/components/tugways/blocks/transcript-row-context";
import { PathListBlock } from "@/components/tugways/body-kinds/path-list-block";
import { TugAtomRef } from "@/components/tugways/tug-atom-ref";
import { TugBlockFoldCue } from "@/components/tugways/tug-block-fold-cue";
import { TugProgressTable } from "@/components/tugways/tug-progress-table";
import type { CodeSessionStore, ToolUseMessage } from "@/lib/code-session-store";
import type { ToolCallPhase } from "@/lib/code-session-store/tool-call-phase-visual";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { reportTable } from "@/lib/report-model";
import { checkOutcome, type TurnCheck } from "@/lib/transcript-rows/checks";
import {
  type ChangedFile,
  CLOCK_FROM_MS,
  currentCall,
  inputCompleteAt,
  ROW_NAMES,
  rowFiles,
  rowPaths,
  rowPhase,
  rowSummary,
} from "@/lib/transcript-rows/head-text";
import { useWorkUnsettled } from "@/lib/unsettled-work-store";

import { BashProgress, useCallRuns, useCommandStanding } from "./blocks/bash-tool-block";
import { ReportRunRow } from "./blocks/report-run-row";
import { rowStretch, useRowTitle } from "./reds-made-good";
import { TranscriptRowLine } from "./transcript-row-line";
import { TranscriptRowWords } from "./transcript-row-words";
import type { GroupedRow } from "./transcript-turn-rows";

export interface TranscriptRowHeadProps {
  row: GroupedRow;
  /** Each call's own dot, parallel to the row's calls. */
  phases: readonly ToolCallPhase[];
  /** The whole turn's checks, by call; read by a row of them. */
  checks: ReadonlyMap<string, TurnCheck> | null;
  /** The turn is over and did not finish, so a call still pending never will. */
  turnInterrupted: boolean;
  session: CodeSessionStore;
}

const NONE_LANDED: Readonly<Record<string, number>> = {};

/**
 * What the header's clock reads: the row's current call, counted from when its
 * input was complete, as the line at the turn's foot counts it. `null` when no
 * call is running, so a row at rest shows no time.
 */
function useCurrentCallMeta(row: GroupedRow, session: CodeSessionStore): ToolCallMeta | null {
  const landedAt = useSyncExternalStore(
    session.subscribe,
    () => session.getSnapshot().activeTurn?.inputLandedAt ?? NONE_LANDED,
  );
  const call = currentCall(row.calls, landedAt);
  return React.useMemo(
    () =>
      call === undefined
        ? null
        : {
            toolUseId: call.toolUseId,
            toolName: call.toolName,
            status: call.status,
            startedAtMs: inputCompleteAt(call, landedAt) ?? call.createdAt,
            clockFromMs: CLOCK_FROM_MS,
            toolWallMs: null,
          },
    [call, landedAt],
  );
}

/**
 * How long a line must have stood, in ms, for its next change to be marked.
 * Twice the mark's own length, so one mark is over, and the words have been
 * read at full ink, before another can start.
 */
const LINE_BEAT_QUIET_MS = 1_000;

/**
 * Marks the line's words when they come to name a new call, one further along
 * the row than any before it (`named`, -1 for a row at rest), and the words
 * they replace had stood for {@link LINE_BEAT_QUIET_MS}. A run of quick calls
 * is therefore marked once, at its start: a mark on every one of them starts
 * each fade before the last is over, and the line flashes. How long the words
 * stood is read when they change, and nothing waits on a clock. The mark is one
 * of two alike, written on the element in turn, and each names keyframes of its
 * own, so it plays again with nothing remounted. A row's first words are not a
 * change of them, and a row drawn anew, as by scrolling back to it, starts
 * unmarked.
 */
function useLineBeat(named: number, calls: number): React.RefObject<HTMLSpanElement | null> {
  const words = React.useRef<HTMLSpanElement>(null);
  // Drawn at rest, the row has spoken for every call it holds.
  const last = React.useRef(named >= 0 ? named : calls - 1);
  // When the words last changed to name a new call, marked or not.
  const changedAt = React.useRef(Number.NEGATIVE_INFINITY);
  React.useLayoutEffect(() => {
    if (named <= last.current) return;
    last.current = named;
    if (named === 0 || words.current === null) return;
    const now = performance.now();
    const stood = now - changedAt.current;
    changedAt.current = now;
    if (stood < LINE_BEAT_QUIET_MS) return;
    words.current.dataset.beat = words.current.dataset.beat === "0" ? "1" : "0";
  }, [named]);
  return words;
}

/** Whether a background job any of `calls` became is still running. */
export function useAnyJobRunning(session: CodeSessionStore, calls: readonly ToolUseMessage[]): boolean {
  const ids = React.useMemo(() => new Set(calls.map((call) => call.toolUseId)), [calls]);
  return useSyncExternalStore(session.subscribe, () =>
    session.getSnapshot().jobs.some((job) => job.status === "running" && ids.has(job.toolUseId)),
  );
}

const nothing = (): void => {};

/**
 * Each call's dot, a check's read from what it reported as well: a run can be
 * red under an exit status that is not its own, as behind a pipe.
 */
function useMemberPhases(
  row: GroupedRow,
  phases: readonly ToolCallPhase[],
  session: CodeSessionStore,
): readonly ToolCallPhase[] {
  const reports = useReportStore();
  const subscribe = React.useCallback(
    (changed: () => void): (() => void) => {
      if (row.kind !== "check") return nothing;
      const leave = [
        session.subscribe(changed),
        ...row.calls.map((call) => reports?.subscribe(call.toolUseId, changed) ?? nothing),
      ];
      return () => leave.forEach((one) => one());
    },
    [row, session, reports],
  );
  // One string, so an answer that has not changed renders nothing.
  const reds = useSyncExternalStore(subscribe, () => {
    if (row.kind !== "check") return "";
    const { jobs } = session.getSnapshot();
    return row.calls
      .map((call, at) => {
        const id = call.toolUseId;
        const live = reports?.get(id) ?? null;
        const report = live !== null && live.runs.length > 0 ? live : (reports?.getSettled(id) ?? null);
        const job = jobs.find((one) => one.toolUseId === id);
        return checkOutcome(call, { phase: phases[at], job }, report) === "red" ? "r" : "-";
      })
      .join("");
  });
  return phases.map((phase, at) => (reds[at] === "r" ? "error" : phase));
}

const standingOf = (call: ToolUseMessage): { pending: boolean; failed: boolean } => ({
  pending: call.status === "pending",
  failed: call.status === "error",
});

/** What one of the row's calls reported, under its check's earlier runs, and its mark. */
function CallRuns({
  call,
  earlier,
  session,
}: {
  call: ToolUseMessage;
  earlier: readonly ToolUseMessage[];
  session: CodeSessionStore;
}): React.ReactElement {
  const { live, callFailed, jobCompleted } = useCommandStanding(session, call.toolUseId, standingOf(call));
  return (
    <>
      {earlier.map((one) => (
        <EarlierRuns key={one.toolUseId} call={one} session={session} />
      ))}
      <BashProgress
        toolUseId={call.toolUseId}
        live={live}
        callFailed={callFailed}
        jobCompleted={jobCompleted}
        foldKey={`checks:${call.toolUseId}`}
        rowsOnly
      />
      <MadeGoodMark toolUseId={call.toolUseId} />
    </>
  );
}

/** What an earlier call of the same check reported, a row for each run. */
function EarlierRuns({ call, session }: { call: ToolUseMessage; session: CodeSessionStore }): React.ReactElement | null {
  const { live, callFailed, jobCompleted } = useCommandStanding(session, call.toolUseId, standingOf(call));
  const { entry, nowMs } = useCallRuns(call.toolUseId, live);
  if (entry === null) return null;
  return (
    <>
      {reportTable(entry, live ? "running" : "finished", nowMs, {
        callFailed: !live && callFailed,
        jobCompleted,
      }).rows.map((row) => (
        <ReportRunRow key={row.key} row={row} />
      ))}
    </>
  );
}

/** Every run so far of each check the row touched, in the order they ran, as one table. */
function CheckRuns({
  row,
  checks,
  open,
  session,
}: {
  row: GroupedRow;
  checks: ReadonlyMap<string, TurnCheck> | null;
  open: boolean;
  session: CodeSessionStore;
}): React.ReactElement {
  const told = new Set<string>();
  return (
    <TugProgressTable
      className="report-figures transcript-row-runs"
      data-slot="transcript-row-runs"
      data-open={open ? "" : undefined}
      data-tugx-find-hidden={open ? "" : undefined}
    >
      {row.calls.map((call) => {
        const check = checks?.get(call.toolUseId);
        // A second run in the same row stands under the first.
        const earlier = check === undefined || told.has(check.key) ? [] : check.earlierRuns;
        if (check !== undefined) told.add(check.key);
        return <CallRuns key={call.toolUseId} call={call} earlier={earlier} session={session} />;
      })}
    </TugProgressTable>
  );
}

/** Each file a row changed, with its size where a call reported one. */
function ChangedFiles({ files }: { files: readonly ChangedFile[] }): React.ReactElement {
  return (
    <ul className="transcript-row-files" data-slot="transcript-row-files" data-type-depth="inner">
      {files.map((file) => (
        <li key={file.path} className="transcript-row-file">
          <span className="transcript-row-file-name" data-type-role="literal">
            <TugAtomRef entity={{ kind: "file", path: file.path, range: file.range }} ellipsis="end" />
          </span>
          {file.size !== undefined ? (
            <span className="transcript-row-file-size">
              <DiffMeasures added={file.size.added} removed={file.size.removed} />
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

const NO_FILES: readonly ChangedFile[] = [];

function rowBody(row: GroupedRow, changed: readonly ChangedFile[]): React.ReactNode {
  if (row.kind === "edit") return changed.length > 0 ? <ChangedFiles files={changed} /> : null;
  const paths = row.kind === "read" ? rowPaths(row.calls) : [];
  return paths.length > 0 ? <PathListBlock data={{ paths }} embedded /> : null;
}

export function TranscriptRowHead({
  row,
  phases,
  checks,
  turnInterrupted,
  session,
}: TranscriptRowHeadProps): React.ReactElement {
  const { open, setOpen } = useTranscriptRowFold(row.key);
  const jobRunning = useAnyJobRunning(session, row.calls);
  const written = useSyncExternalStore(session.subscribe, () => session.getSnapshot().commandDescriptions);
  const summaries = useSyncExternalStore(session.subscribe, () => session.getSnapshot().workSummaries);
  const { line, named } = useRowTitle(row, checks, written, summaries, session, turnInterrupted);
  const unsettled = useWorkUnsettled(session, rowStretch(row));
  const members = useMemberPhases(row, phases, session);
  const clock = useCurrentCallMeta(row, session);
  const words = useLineBeat(named, row.calls.length);
  const changed = React.useMemo(() => (row.kind === "edit" ? rowFiles(row.calls) : NO_FILES), [row]);
  const failed = members.filter((phase) => phase === "error").length;
  const marks = React.useContext(MadeGoodContext);
  const states = members.map((phase, at) => ({
    phase,
    jobRunning,
    madeGood: marks.has(row.calls[at].toolUseId),
  }));
  const allMadeGood = states.every(({ phase, madeGood }) => phase !== "error" || madeGood);
  const head = (
    <BlockChrome
      rootSlot="transcript-row-head"
      toolName={ROW_NAMES[row.kind]}
      command={
        line !== undefined ? (
          <TranscriptRowLine line={line} passing={named >= 0 || unsettled}>
            <span ref={words} className="transcript-row-words" data-open={open ? "" : undefined}>
              <TranscriptRowWords line={line} files={changed} />
            </span>
          </TranscriptRowLine>
        ) : undefined
      }
      flowTrailing
      resultSummary={rowSummary(row.kind, row.calls, failed, allMadeGood)}
      phase={rowPhase(row.kind, states)}
      progress={
        row.kind === "check" ? <CheckRuns row={row} checks={checks} open={open} session={session} /> : undefined
      }
      headerActionsTrailing={
        <TugBlockFoldCue
          open={open}
          onOpenChange={setOpen}
          subtype="icon"
          size="xs"
          collapsedLabel="Expand"
          expandedLabel="Collapse"
          collapsedAriaLabel={`Show the calls under ${ROW_NAMES[row.kind]}`}
          expandedAriaLabel={`Hide the calls under ${ROW_NAMES[row.kind]}`}
          data-slot="transcript-row-fold"
        />
      }
    >
      {open ? rowBody(row, changed) : null}
    </BlockChrome>
  );
  // Always here, whatever it holds, so a call's end remounts nothing.
  return <ToolCallMetaContext.Provider value={clock}>{head}</ToolCallMetaContext.Provider>;
}
