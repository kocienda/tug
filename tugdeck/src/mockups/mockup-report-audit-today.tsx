
/**
 * TodayFigures — a call's report as the product drew it before its runs were
 * rows, kept as it was so the audit still has something to compare with: a
 * figure to a run, "All results" and its wall times in folds, nested runs as
 * lines, reds as cards. It reads the product's model, so a run that has
 * finished settles here too, which it did not then.
 *
 * @module mockups/mockup-report-audit-today
 */
import "./mockup-report-audit-today.css";

import React, { useCallback, useId, useRef, useState } from "react";

import {
  failurePreview,
  formatSecs,
  landingOrder,
  reportTable,
  unitWord,
  type ReportCallState,
  type ReportChildRow,
  type ReportRow,
} from "@/lib/report-model";
import { reportFoldOpen, setReportFoldOpen } from "@/lib/report-folds";
import type { Report, RunUnit, RunUnitStatus } from "@/lib/report-store";

import { TugAccordion, TugAccordionItem } from "@/components/tugways/tug-accordion";
import { TugMiddleCut } from "@/components/tugways/tug-middle-cut";
import { TugFoldHeader } from "@/components/tugways/tug-fold-header";
import { TugMetaRun } from "@/components/tugways/tug-meta-run";
import { TodayFigure } from "./mockup-report-audit-figure";
import {
  TugProgressIndicator,
  type TugProgressIndicatorState,
  type TugProgressIndicatorTone,
} from "@/components/tugways/tug-progress-indicator";
import { TugStepRow, type TugStepRowState } from "@/components/tugways/tug-step-row";
import {
  useComponentStatePreservation,
  useSavedComponentState,
} from "@/components/tugways/use-component-state-preservation";
import { BlockHeightCrossing } from "@/components/tugways/cards/blocks/block-height-crossing";

export interface TodayFiguresProps {
  /** The call's runs, as its latest reports left them. */
  entry: Report;
  /** Whether the call's command still runs. */
  state: ReportCallState;
  /** The clock a running figure's times are read against (ms). */
  nowMs: number;
  /** Finished: whether the call itself failed. */
  callFailed?: boolean;
  /** Finished: whether the call's background job is known to have completed. */
  jobCompleted?: boolean;
  /** Keys the folds' open state, by the call. */
  foldKey: string;
}

/** `2m 05s`, or `2m 05s · ~40s left` while it runs. */
const timeWords = ({ spent, left }: ReportRow): string | undefined =>
  spent !== undefined && left !== undefined ? `${spent} · ${left}` : spent;

/** A call's runs as a stack of figures, each keyed by its run. */
export function TodayFigures({
  entry,
  state,
  nowMs,
  callFailed = false,
  jobCompleted = false,
  foldKey,
}: TodayFiguresProps): React.ReactElement {
  return (
    <div className="mra-today-figures" data-slot="mra-today-figures" data-state={state}>
      {reportTable(entry, state, nowMs, { callFailed, jobCompleted }).rows.map((figure) => (
        <section
          key={figure.runId}
          className="mra-today"
          data-slot="mra-today"
          data-state={figure.state}
        >
          <TodayFigure
            label={figure.label}
            state={figure.state}
            count={figure.count}
            track={figure.track}
            description={figure.description}
            failed={figure.failed}
            time={timeWords(figure)}
          />
          <RunDetail figure={figure} nowMs={nowMs} foldKey={`${foldKey}-${figure.runId}`} />
        </section>
      ))}
    </div>
  );
}

/** What stands beneath a run's figure: its results, the runs under it, its reds. */
function RunDetail({
  figure,
  nowMs,
  foldKey,
}: {
  figure: ReportRow;
  nowMs: number;
  foldKey: string;
}): React.ReactElement {
  // Not appearance state: that the run has once listed its units. A reporter
  // that finds one more than it planned does not list them all for a moment,
  // and the fold holds its place through it.
  const listed = useRef(false);
  listed.current ||= figure.results.length > 0;
  return (
    <>
      {listed.current ? <Results m={figure} nowMs={nowMs} foldKey={`${foldKey}-results`} /> : null}
      {figure.children.length > 0 ? (
        <div className="mra-today-children" data-slot="mra-today-children">
          {figure.children.map((child) => (
            <NestedRun
              key={child.row.runId}
              child={child}
              nowMs={nowMs}
              foldKey={`${foldKey}-child-${child.row.runId}`}
            />
          ))}
        </div>
      ) : null}
      <Reds reds={figure.reds} foldKey={foldKey} />
      <NextAct m={figure} />
    </>
  );
}

// ---------------------------------------------------------------------------
// Folds
// ---------------------------------------------------------------------------

/** A fold's open state: the user's own, kept past the row's unmount and a reload. */
function useReportFold(key: string): [boolean, (open: boolean) => void] {
  const saved = useSavedComponentState<{ open?: boolean }>(key);
  const [open, setOpen] = useState(() => reportFoldOpen(key) ?? saved?.open === true);
  useComponentStatePreservation({ componentStatePreservationKey: key, captureState: () => ({ open }) });
  const choose = useCallback(
    (next: boolean) => {
      setReportFoldOpen(key, next);
      setOpen(next);
    },
    [key],
  );
  return [open, choose];
}

/** What a fold header opens. It crosses by height, since a press asked for it [L13]. */
function FoldBody({
  id,
  open,
  children,
}: {
  id: string;
  open: boolean;
  children: () => React.ReactNode;
}): React.ReactElement {
  return (
    <BlockHeightCrossing crossKey={open} grow data-slot="mra-today-fold-body">
      <div id={id}>{open ? children() : null}</div>
    </BlockHeightCrossing>
  );
}

function FoldTitle({ label, count }: { label: string; count?: string }): React.ReactElement {
  return (
    <span className="mra-today-fold-title">
      <span className="mra-today-fold-label">{label}</span>
      {count !== undefined ? <span className="mra-today-fold-count">{count}</span> : null}
    </span>
  );
}

// ---------------------------------------------------------------------------
// All results
// ---------------------------------------------------------------------------

/** `2 phases · 4 files · 2 at once`. */
function resultsCount(m: ReportRow): string {
  const parts: string[] = [];
  const counted = (n: number, unit: string): string => `${n} ${unitWord(unit, n)}`;
  if (m.phases.length > 0) parts.push(counted(m.phases.length, "phase"));
  if (m.listed && m.units.length > 0) parts.push(counted(m.units.length, m.run.unit ?? "item"));
  if (m.run.jobs !== undefined && m.run.jobs > 1) parts.push(`${m.run.jobs} at once`);
  return parts.join(" · ");
}

function Results({
  m,
  nowMs,
  foldKey,
}: {
  m: ReportRow;
  nowMs: number;
  foldKey: string;
}): React.ReactElement {
  const [open, setOpen] = useReportFold(foldKey);
  const id = useId();
  // Reds a run sent in place of its units are cards beneath, and no list.
  const units = m.listed ? m.units : [];
  return (
    <div className="mra-today-results" data-slot="mra-today-results">
      <TugFoldHeader
        open={open}
        onOpenChange={setOpen}
        controls={id}
        chevron="trailing"
        chevronSize="sm"
        className="mra-today-results-header"
        data-slot="mra-today-results-header"
      >
        <FoldTitle label="All results" count={resultsCount(m)} />
      </TugFoldHeader>
      <FoldBody id={id} open={open}>
        {() => (
          <div className="mra-today-results-body">
            {m.phases.length > 0 ? <PhaseSteps units={m.phases} nowMs={nowMs} /> : null}
            {m.track.kind === "stages" && m.phases.length === 0 ? (
              <PhaseSteps units={units} nowMs={nowMs} />
            ) : (
              <>
                {units.length > 0 ? (
                  <div className="mra-today-rows" data-slot="mra-today-rows">
                    {units.map((u) => (
                      <ResultRow key={keyOf(u)} unit={u} />
                    ))}
                  </div>
                ) : null}
                <WallTimes units={units} foldKey={`${foldKey}-wall`} />
              </>
            )}
          </div>
        )}
      </FoldBody>
    </div>
  );
}

const keyOf = (u: RunUnit): string => `${u.index ?? 0}-${u.name}`;

/** The dot a unit wears: breathing while it runs, still in its verdict's colour after. */
const DOT: Record<RunUnitStatus, { tone: TugProgressIndicatorTone; state: TugProgressIndicatorState }> = {
  pending: { tone: "inherit", state: "stopped" },
  running: { tone: "action", state: "running" },
  pass: { tone: "success", state: "completed" },
  fail: { tone: "danger", state: "aborted" },
  error: { tone: "danger", state: "aborted" },
  stalled: { tone: "caution", state: "aborted" },
  skipped: { tone: "inherit", state: "stopped" },
  unreported: { tone: "caution", state: "stopped" },
};

const WORD: Record<RunUnitStatus, string> = {
  pending: "pending",
  running: "running",
  pass: "PASS",
  fail: "FAIL",
  error: "ERROR",
  stalled: "STALLED",
  skipped: "skipped",
  unreported: "no report",
};

function UnitDot({ status }: { status: RunUnitStatus }): React.ReactElement {
  return <TugProgressIndicator variant="pulsing-dot" size={10} {...DOT[status]} aria-label={WORD[status]} />;
}

/** `5s`, or `5s (~4s)` beside the recorded median. */
function secsWords(u: RunUnit): string | null {
  if (u.secs === undefined) return null;
  return u.median !== undefined ? `${u.secs}s (~${u.median}s)` : `${u.secs}s`;
}

/**
 * One unit: dot, name, and `PASS · 2 of 2 tests · 5s (~5s)`. A green unit the
 * record had red says it recovered, with what the record said.
 */
function ResultRow({ unit }: { unit: RunUnit }): React.ReactElement {
  const slow = unit.median !== undefined && unit.secs !== undefined && unit.secs > unit.median * 1.5;
  const timing = secsWords(unit);
  const recovered = unit.status === "pass" && unit.history !== undefined;
  return (
    <div
      className="mra-today-row"
      data-slot="mra-today-row"
      data-status={unit.status}
      data-recovered={recovered ? "" : undefined}
    >
      <UnitDot status={unit.status} />
      <TugMiddleCut text={unit.name} className="mra-today-name" />
      <TugMetaRun
        size="inherit"
        parts={[
          <span key="w" className="mra-today-word">{WORD[unit.status]}</span>,
          recovered ? <span key="r">recovered</span> : null,
          unit.total !== undefined ? (
            <span key="c">{unit.passed ?? 0} of {unit.total} {unitWord("test", unit.total)}</span>
          ) : null,
          timing !== null ? <span key="s" data-over={slow ? "" : undefined}>{timing}</span> : null,
        ]}
      />
      {recovered ? <div className="mra-today-history">{unit.history}</div> : null}
    </div>
  );
}

const STEP_STATE: Record<RunUnitStatus, TugStepRowState> = {
  pending: "pending",
  running: "busy",
  pass: "done",
  fail: "error",
  error: "error",
  stalled: "error",
  skipped: "pending",
  unreported: "pending",
};

/** A build's phases, each with its time: what it took, or how long it has run of its median. */
function PhaseSteps({ units, nowMs }: { units: readonly RunUnit[]; nowMs: number }): React.ReactElement {
  return (
    <ol className="mra-today-phases" data-slot="mra-today-phases">
      {units.map((u) => {
        const took = u.secs !== undefined ? formatSecs(u.secs) : undefined;
        const running =
          u.status === "running" && u.startedAtMs !== undefined
            ? formatSecs((nowMs - u.startedAtMs) / 1000)
            : undefined;
        const detail =
          running !== undefined && u.median !== undefined ? `${running} of ~${formatSecs(u.median)}` : (running ?? took);
        return (
          <TugStepRow
            key={keyOf(u)}
            state={STEP_STATE[u.status]}
            label={u.name}
            density="compact"
            detailPlacement="trailing"
            busyTone="action"
            {...(detail !== undefined ? { detail } : {})}
          />
        );
      })}
    </ol>
  );
}

/** Wall time per unit, thin bars in run order, the recorded median a tick on each. */
function WallTimes({
  units,
  foldKey,
}: {
  units: readonly RunUnit[];
  foldKey: string;
}): React.ReactElement | null {
  const landed = units.filter((u) => u.secs !== undefined);
  if (landed.length < 2) return null;
  const max = Math.max(1, ...landed.map((u) => Math.max(u.secs ?? 0, u.median ?? 0)));
  const at = (secs: number): string => `${(secs / max) * 100}%`;
  return (
    <TugAccordion type="multiple" variant="plain" density="compact" componentStatePreservationKey={foldKey}>
      <TugAccordionItem value="wall" trigger={<FoldTitle label="Wall time" />}>
        <div
          className="mra-today-durations"
          data-slot="mra-today-durations"
          role="img"
          aria-label="Wall time per unit; the tick is the recorded median"
          title="The tick is the recorded median"
        >
          {landed.map((u) => (
            <div key={keyOf(u)} className="mra-today-duration" data-status={u.status}>
              <TugMiddleCut text={u.name} className="mra-today-duration-name" />
              <span className="mra-today-duration-track">
                <span className="mra-today-duration-bar" style={{ width: at(u.secs ?? 0) }} />
                {u.median !== undefined ? (
                  <span className="mra-today-duration-tick" style={{ left: at(u.median) }} />
                ) : null}
              </span>
              <span className="mra-today-duration-secs">{u.secs}s</span>
            </div>
          ))}
        </div>
      </TugAccordionItem>
    </TugAccordion>
  );
}

// ---------------------------------------------------------------------------
// Nested runs
// ---------------------------------------------------------------------------

/** A run under one of its parent's units: one line, there from its first report, which opens. */
function NestedRun({
  child,
  nowMs,
  foldKey,
}: {
  child: ReportChildRow;
  nowMs: number;
  foldKey: string;
}): React.ReactElement {
  const { row: figure, underName } = child;
  const [open, setOpen] = useReportFold(foldKey);
  const id = useId();
  const label =
    underName === null || underName === figure.label ? figure.label : `${underName} · ${figure.label}`;
  return (
    <div
      className="mra-today-child"
      data-slot="mra-today-child"
      data-state={figure.state}
      data-under={underName ?? undefined}
    >
      <TugFoldHeader
        open={open}
        onOpenChange={setOpen}
        controls={id}
        chevron="trailing"
        chevronSize="sm"
        className="mra-today-child-header"
        data-slot="mra-today-child-header"
      >
        <TodayFigure
          layout="line"
          className="mra-today-child-line"
          label={label}
          state={figure.state}
          count={figure.count}
          track={figure.track}
        />
      </TugFoldHeader>
      <FoldBody id={id} open={open}>
        {() => (
          <div className="mra-today-child-body">
            <div className="mra-today-child-words">
              <TugMiddleCut text={figure.description} className="mra-today-child-description" />
              {figure.spent !== undefined ? <span className="mra-today-child-time">{timeWords(figure)}</span> : null}
            </div>
            <RunDetail figure={figure} nowMs={nowMs} foldKey={foldKey} />
          </div>
        )}
      </FoldBody>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Reds
// ---------------------------------------------------------------------------

/** The first red open, the rest beneath it in a fold, in the order they failed. */
function Reds({ reds, foldKey }: { reds: readonly RunUnit[]; foldKey: string }): React.ReactElement | null {
  // Not appearance state: the order the reds were first seen in, which the
  // rows, being in run order, do not carry.
  const seen = useRef<readonly string[]>([]);
  seen.current = landingOrder(seen.current, reds.map(keyOf));
  const inOrder = seen.current.map((key) => reds.find((u) => keyOf(u) === key)!);
  const [first, ...later] = inOrder;
  if (first === undefined) return null;
  return (
    <div className="mra-today-reds" data-slot="mra-today-reds">
      <RedCard unit={first} foldKey={foldKey} />
      {later.length > 0 ? (
        <TugAccordion
          type="multiple"
          variant="plain"
          density="compact"
          data-slot="mra-today-more-reds"
          componentStatePreservationKey={`${foldKey}-more-reds`}
        >
          <TugAccordionItem value="more-reds" trigger={<FoldTitle label="More failures" count={String(later.length)} />}>
            <div className="mra-today-red-list">
              {later.map((u) => (
                <RedCard key={keyOf(u)} unit={u} foldKey={foldKey} />
              ))}
            </div>
          </TugAccordionItem>
        </TugAccordion>
      ) : null}
    </div>
  );
}

/**
 * A red unit: its head, its first failure, what the record said. The failure
 * is a few lines of itself, and when that held anything back a fold under them
 * opens the whole text in their place, in a box that scrolls. The swap is CSS
 * off the fold's open state [L06].
 */
function RedCard({ unit, foldKey }: { unit: RunUnit; foldKey: string }): React.ReactElement {
  const timing = secsWords(unit);
  const preview = failurePreview(unit.title, unit.message, 8, 640);
  return (
    <div className="mra-today-red" data-slot="mra-today-red" data-status={unit.status}>
      <div className="mra-today-red-head">
        <UnitDot status={unit.status} />
        <TugMiddleCut text={unit.name} className="mra-today-name" />
        <span className="mra-today-word">{WORD[unit.status]}</span>
        {timing !== null ? <span className="mra-today-red-secs">{timing}</span> : null}
      </div>
      {preview.title !== undefined || preview.message !== undefined ? (
        <div className="mra-today-red-preview" data-slot="mra-today-red-preview">
          {preview.title !== undefined ? <div className="mra-today-red-title">{preview.title}</div> : null}
          {preview.message !== undefined ? <div className="mra-today-red-message">{preview.message}</div> : null}
        </div>
      ) : null}
      {preview.cut ? (
        <TugAccordion
          type="multiple"
          variant="plain"
          density="compact"
          className="mra-today-red-full"
          data-slot="mra-today-red-full"
          componentStatePreservationKey={`${foldKey}-red-full-${keyOf(unit)}`}
        >
          <TugAccordionItem
            value="full"
            trigger={<FoldTitle label="Full output" count={`${preview.lines} ${unitWord("line", preview.lines)}`} />}
          >
            <div className="mra-today-red-full-box">
              {unit.title !== undefined ? <div className="mra-today-red-title">{unit.title}</div> : null}
              {unit.message !== undefined ? <div className="mra-today-red-message">{unit.message}</div> : null}
            </div>
          </TugAccordionItem>
        </TugAccordion>
      ) : null}
      {unit.history !== undefined ? <div className="mra-today-history">{unit.history}</div> : null}
    </div>
  );
}

/** What a failed run's reds come to, and what names them without running it again. */
function NextAct({ m }: { m: ReportRow }): React.ReactElement | null {
  if (m.state !== "failed" || m.redCount === 0) return null;
  // A run of errors has said its count, which is all its sentence would, and
  // nested counters count their failures in no unit of the run's own.
  const sentence =
    m.failed > 0 && m.run.unit !== undefined && m.run.levels === undefined ? m.verdict : null;
  if (sentence === null && m.nextAct === null) return null;
  return (
    <div className="mra-today-verdict" data-slot="mra-today-verdict">
      {sentence}
      {m.nextAct !== null ? (
        <span className="mra-today-next" data-slot="mra-today-next">
          {m.nextAct.startsWith("tugtool ") ? <code>{m.nextAct}</code> : m.nextAct}
        </span>
      ) : null}
    </div>
  );
}
