/**
 * ReportFigures — what a call's command reported, as progress figures, from
 * its first report on.
 *
 * A call carries one figure per run (a build, then its files), stacked in the
 * order they first reported. Each is one {@link TugProgressFigure} with what
 * the run recorded behind it, top to bottom:
 *
 *   1. **The figure** — name, count in words, track, and one line for what is
 *      in hand or how it ended. It is as tall ended as running.
 *   2. **All results** — a fold, closed, there from the first report of a run
 *      that lists its units. Open, it is every unit in run order with how it
 *      went and what it took, a build's phases first, and a chart of the wall
 *      times. A test run lists only its reds, so it has none.
 *   3. **Nested runs** — a run that ran under one of this run's units is a
 *      line figure, which a press opens to its own line, results and reds.
 *   4. **Reds** — the first unit to fail stays open as a card, and the ones
 *      after it are counted in a fold beneath. A card is never swapped for
 *      another: the next failure may be shorter, and the block with it.
 *   5. **The next act** — on a failed run that is over, what the failures come
 *      to and the command, or the place, that names them.
 *
 * The same elements stand while the call runs and after it returns, so a
 * call's end changes colour and words, and whatever comes late is added at the
 * foot. The only things that make a block shorter are its folds, and a fold
 * moves only for a press. The rows in flight that the running panel once drew
 * are the figure's one line now, which names one unit and counts the rest.
 *
 * Colour is never the only reading: every dot stands beside a word.
 *
 * Laws: [L06] appearance via CSS and data attributes; [L16] every colour rule
 *       declares its surface; [L19] `.tsx`/`.css` pair, `data-slot`; [L20]
 *       composes the figure, step row, meta run, fold header and accordion,
 *       and owns `--tugx-report-*`; [L23] a fold the user opened stays open;
 *       [L26] one mount from the first report through the end.
 *
 * @module components/tugways/cards/blocks/report-figures
 */

import "./report-figures.css";

import React, { useCallback, useId, useRef, useState } from "react";

import {
  landingOrder,
  reportFigures,
  type ReportFigure,
  type ReportFigureChild,
} from "@/lib/report-figure-model";
import {
  failurePreview,
  formatSecs,
  unitWord,
  verdictSentence,
  type ReportPanelModel,
  type ReportPanelState,
} from "@/lib/report-panel-model";
import { reportFoldOpen, setReportFoldOpen } from "@/lib/report-folds";
import type { Report, RunUnit, RunUnitStatus } from "@/lib/report-store";

import { TugAccordion, TugAccordionItem } from "@/components/tugways/tug-accordion";
import { TugMiddleCut } from "@/components/tugways/tug-middle-cut";
import { TugFoldHeader } from "@/components/tugways/tug-fold-header";
import { TugMetaRun } from "@/components/tugways/tug-meta-run";
import { TugProgressFigure } from "@/components/tugways/tug-progress-figure";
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
import { BlockHeightCrossing } from "./block-height-crossing";

export interface ReportFiguresProps {
  /** The call's runs, as its latest reports left them. */
  entry: Report;
  /** Whether the call's command still runs. */
  state: ReportPanelState;
  /** The clock a running figure's times are read against (ms). */
  nowMs: number;
  /** Finished: whether the call itself failed. */
  callFailed?: boolean;
  /** Finished: whether the call's background job is known to have completed. */
  jobCompleted?: boolean;
  /** Keys the folds' open state, by the call. */
  foldKey: string;
}

/** A call's runs as a stack of figures, each keyed by its run. */
export function ReportFigures({
  entry,
  state,
  nowMs,
  callFailed = false,
  jobCompleted = false,
  foldKey,
}: ReportFiguresProps): React.ReactElement {
  return (
    <div className="report-figures" data-slot="report-figures" data-state={state}>
      {reportFigures(entry, state, nowMs, { callFailed, jobCompleted }).map((figure) => (
        <section
          key={figure.runId}
          className="report-figure"
          data-slot="report-figure"
          data-state={figure.state}
        >
          <TugProgressFigure
            label={figure.label}
            state={figure.state}
            count={figure.count}
            track={figure.track}
            description={figure.description}
            failed={figure.failed}
            time={figure.time}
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
  figure: ReportFigure;
  nowMs: number;
  foldKey: string;
}): React.ReactElement {
  const m = figure.model;
  // Not appearance state: that the run has once listed its units. A reporter
  // that finds one more than it planned does not list them all for a moment,
  // and the fold holds its place through it.
  const listed = useRef(false);
  listed.current ||= m.phases.length > 0 || (m.listed && m.units.length > 0 && m.unit !== "test");
  return (
    <>
      {listed.current ? <Results m={m} nowMs={nowMs} foldKey={`${foldKey}-results`} /> : null}
      {figure.children.length > 0 ? (
        <div className="report-figure-children" data-slot="report-figure-children">
          {figure.children.map((child) => (
            <NestedRun
              key={child.figure.runId}
              child={child}
              nowMs={nowMs}
              foldKey={`${foldKey}-child-${child.figure.runId}`}
            />
          ))}
        </div>
      ) : null}
      <Reds reds={m.reds} foldKey={foldKey} />
      <NextAct m={m} />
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
    <BlockHeightCrossing crossKey={open} grow data-slot="report-figure-fold-body">
      <div id={id}>{open ? children() : null}</div>
    </BlockHeightCrossing>
  );
}

function FoldTitle({ label, count }: { label: string; count?: string }): React.ReactElement {
  return (
    <span className="report-figure-fold-title">
      <span className="report-figure-fold-label">{label}</span>
      {count !== undefined ? <span className="report-figure-fold-count">{count}</span> : null}
    </span>
  );
}

// ---------------------------------------------------------------------------
// All results
// ---------------------------------------------------------------------------

/** `2 phases · 4 files · 2 at once`. */
function resultsCount(m: ReportPanelModel): string {
  const parts: string[] = [];
  const counted = (n: number, unit: string): string => `${n} ${unitWord(unit, n)}`;
  if (m.phases.length > 0) parts.push(counted(m.phases.length, "phase"));
  if (m.listed && m.units.length > 0) parts.push(counted(m.units.length, m.unit));
  if (m.jobs !== undefined && m.jobs > 1) parts.push(`${m.jobs} at once`);
  return parts.join(" · ");
}

function Results({
  m,
  nowMs,
  foldKey,
}: {
  m: ReportPanelModel;
  nowMs: number;
  foldKey: string;
}): React.ReactElement {
  const [open, setOpen] = useReportFold(foldKey);
  const id = useId();
  return (
    <div className="report-figure-results" data-slot="report-figure-results">
      <TugFoldHeader
        open={open}
        onOpenChange={setOpen}
        controls={id}
        chevron="trailing"
        chevronSize="sm"
        className="report-figure-results-header"
        data-slot="report-figure-results-header"
      >
        <FoldTitle label="All results" count={resultsCount(m)} />
      </TugFoldHeader>
      <FoldBody id={id} open={open}>
        {() => (
          <div className="report-figure-results-body">
            {m.phases.length > 0 ? <PhaseSteps units={m.phases} nowMs={nowMs} /> : null}
            {m.unit === "phase" ? (
              <PhaseSteps units={m.units} nowMs={nowMs} />
            ) : (
              <>
                {m.units.length > 0 ? (
                  <div className="report-figure-rows" data-slot="report-figure-rows">
                    {m.units.map((u) => (
                      <ResultRow key={keyOf(u)} unit={u} />
                    ))}
                  </div>
                ) : null}
                <WallTimes units={m.units} foldKey={`${foldKey}-wall`} />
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
      className="report-figure-row"
      data-slot="report-figure-row"
      data-status={unit.status}
      data-recovered={recovered ? "" : undefined}
    >
      <UnitDot status={unit.status} />
      <TugMiddleCut text={unit.name} className="report-figure-name" />
      <TugMetaRun
        size="inherit"
        parts={[
          <span key="w" className="report-figure-word">{WORD[unit.status]}</span>,
          recovered ? <span key="r">recovered</span> : null,
          unit.total !== undefined ? (
            <span key="c">{unit.passed ?? 0} of {unit.total} {unitWord("test", unit.total)}</span>
          ) : null,
          timing !== null ? <span key="s" data-over={slow ? "" : undefined}>{timing}</span> : null,
        ]}
      />
      {recovered ? <div className="report-figure-history">{unit.history}</div> : null}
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
    <ol className="report-figure-phases" data-slot="report-figure-phases">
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
          className="report-figure-durations"
          data-slot="report-figure-durations"
          role="img"
          aria-label="Wall time per unit; the tick is the recorded median"
          title="The tick is the recorded median"
        >
          {landed.map((u) => (
            <div key={keyOf(u)} className="report-figure-duration" data-status={u.status}>
              <TugMiddleCut text={u.name} className="report-figure-duration-name" />
              <span className="report-figure-duration-track">
                <span className="report-figure-duration-bar" style={{ width: at(u.secs ?? 0) }} />
                {u.median !== undefined ? (
                  <span className="report-figure-duration-tick" style={{ left: at(u.median) }} />
                ) : null}
              </span>
              <span className="report-figure-duration-secs">{u.secs}s</span>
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
  child: ReportFigureChild;
  nowMs: number;
  foldKey: string;
}): React.ReactElement {
  const { figure, underName } = child;
  const [open, setOpen] = useReportFold(foldKey);
  const id = useId();
  const label =
    underName === null || underName === figure.label ? figure.label : `${underName} · ${figure.label}`;
  return (
    <div
      className="report-figure-child"
      data-slot="report-figure-child"
      data-state={figure.state}
      data-under={underName ?? undefined}
    >
      <TugFoldHeader
        open={open}
        onOpenChange={setOpen}
        controls={id}
        chevron="trailing"
        chevronSize="sm"
        className="report-figure-child-header"
        data-slot="report-figure-child-header"
      >
        <TugProgressFigure
          layout="line"
          className="report-figure-child-line"
          label={label}
          state={figure.state}
          count={figure.count}
          track={figure.track}
        />
      </TugFoldHeader>
      <FoldBody id={id} open={open}>
        {() => (
          <div className="report-figure-child-body">
            <div className="report-figure-child-words">
              <TugMiddleCut text={figure.description} className="report-figure-child-description" />
              {figure.time !== undefined ? <span className="report-figure-child-time">{figure.time}</span> : null}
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
    <div className="report-figure-reds" data-slot="report-figure-reds">
      <RedCard unit={first} foldKey={foldKey} />
      {later.length > 0 ? (
        <TugAccordion
          type="multiple"
          variant="plain"
          density="compact"
          data-slot="report-figure-more-reds"
          componentStatePreservationKey={`${foldKey}-more-reds`}
        >
          <TugAccordionItem value="more-reds" trigger={<FoldTitle label="More failures" count={String(later.length)} />}>
            <div className="report-figure-red-list">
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
  const preview = failurePreview(unit.title, unit.message);
  return (
    <div className="report-figure-red" data-slot="report-figure-red" data-status={unit.status}>
      <div className="report-figure-red-head">
        <UnitDot status={unit.status} />
        <TugMiddleCut text={unit.name} className="report-figure-name" />
        <span className="report-figure-word">{WORD[unit.status]}</span>
        {timing !== null ? <span className="report-figure-red-secs">{timing}</span> : null}
      </div>
      {preview.title !== undefined || preview.message !== undefined ? (
        <div className="report-figure-red-preview" data-slot="report-figure-red-preview">
          {preview.title !== undefined ? <div className="report-figure-red-title">{preview.title}</div> : null}
          {preview.message !== undefined ? <div className="report-figure-red-message">{preview.message}</div> : null}
        </div>
      ) : null}
      {preview.cut ? (
        <TugAccordion
          type="multiple"
          variant="plain"
          density="compact"
          className="report-figure-red-full"
          data-slot="report-figure-red-full"
          componentStatePreservationKey={`${foldKey}-red-full-${keyOf(unit)}`}
        >
          <TugAccordionItem
            value="full"
            trigger={<FoldTitle label="Full output" count={`${preview.lines} ${unitWord("line", preview.lines)}`} />}
          >
            <div className="report-figure-red-full-box">
              {unit.title !== undefined ? <div className="report-figure-red-title">{unit.title}</div> : null}
              {unit.message !== undefined ? <div className="report-figure-red-message">{unit.message}</div> : null}
            </div>
          </TugAccordionItem>
        </TugAccordion>
      ) : null}
      {unit.history !== undefined ? <div className="report-figure-history">{unit.history}</div> : null}
    </div>
  );
}

/** What a failed run's reds come to, and what names them without running it again. */
function NextAct({ m }: { m: ReportPanelModel }): React.ReactElement | null {
  if (m.verdict !== "red" || m.counts.red === 0) return null;
  // A run of errors has said its count, which is all its sentence would, and
  // nested counters count their failures in no unit of the run's own.
  const sentence =
    m.countWords === null && m.run.unit !== undefined && m.run.levels === undefined ? verdictSentence(m) : null;
  if (sentence === null && m.nextAct === null) return null;
  return (
    <div className="report-figure-verdict" data-slot="report-figure-verdict">
      {sentence}
      {m.nextAct !== null ? (
        <span className="report-figure-next" data-slot="report-figure-next">
          {m.nextAct.startsWith("tugtool ") ? <code>{m.nextAct}</code> : m.nextAct}
        </span>
      ) : null}
    </div>
  );
}
