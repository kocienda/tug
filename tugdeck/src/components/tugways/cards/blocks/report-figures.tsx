/**
 * ReportFigures — what a call's command reported, as one table of rows,
 * from its first report on.
 *
 * A row is one line with its bar behind its words, and nothing stands under the
 * last of them. Top to bottom:
 *
 *   1. **A row per run**, in the order they first reported, with a nested
 *      run's counters and the runs under its units indented beneath it. After
 *      its name it says what is in hand, then how it went and the next act. A run
 *      that lists its units is a press, which opens them under it: a result to
 *      a row, the wall time behind its name against the longest in the list and
 *      a tick at what it usually takes. Past twelve the list scrolls.
 *      A phase that failed is a row under its run.
 *   2. **A row per red** among the things the runs counted, whichever run it is
 *      of, in the order they failed.
 *
 * The first red of the call, a phase or not, shows the first lines of its
 * failure under it; a later one says its first line in the row. A press opens
 * the whole text.
 *
 * The same rows stand while the call runs and after it returns. A run that
 * says it finished takes its verdict at once, and what comes late adds rows.
 * Only a press makes the table shorter. In a row of checks, one table holds
 * the rows of every call.
 *
 * Laws: [L06] appearance via CSS and data attributes; [L19] `.tsx`/`.css`
 *       pair, `data-slot`; [L20] seats the table, whose rows keep their own
 *       tokens; [L23] a fold the user opened stays open; [L26] one mount from
 *       the first report through the end; [L43] composes `TugProgressTable`;
 *       [L44] a row is one height, running and ended.
 *
 * @module components/tugways/cards/blocks/report-figures
 */

import "./report-figures.css";

import React, { useCallback, useId, useRef, useState } from "react";

import {
  failurePreview,
  failureRuns,
  formatSecs,
  landingOrder,
  reportTable,
  unitWord,
  type ReportCallState,
  type ReportChildRow,
  type ReportRow,
} from "@/lib/report-model";
import { useAnnotatedElement } from "@/components/tugways/annotation-scope";
import { reportFoldOpen, setReportFoldOpen } from "@/lib/report-folds";
import type { Report, RunUnit, RunUnitStatus } from "@/lib/report-store";

import {
  TugProgressRow,
  TugProgressRowGroup,
  TugProgressTable,
  type TugProgressRowWall,
} from "@/components/tugways/tug-progress-table";
import {
  useComponentStatePreservation,
  useSavedComponentState,
} from "@/components/tugways/use-component-state-preservation";
import { BlockHeightCrossing } from "./block-height-crossing";
import { ReportRunRow } from "./report-run-row";

export interface ReportFiguresProps {
  /** The call's runs, as its latest reports left them; `null` before its first. */
  entry: Report | null;
  /**
   * Draw the rows alone, for a table of the caller's that holds other calls'
   * too, so that all of them share its columns and alternate as one list.
   * @default false
   */
  rowsOnly?: boolean;
  /** Whether the call's command still runs. */
  state: ReportCallState;
  /** The clock a running row's times are read against (ms). */
  nowMs: number;
  /** Finished: whether the call itself failed. */
  callFailed?: boolean;
  /** Finished: whether the call's background job is known to have completed. */
  jobCompleted?: boolean;
  /** Keys the folds' open state, by the call. */
  foldKey: string;
}

/** How many results show before their list scrolls. */
const RESULTS_SHOWN = 12;

/** A call's runs and its reds, as a table. */
export function ReportFigures({
  entry,
  rowsOnly = false,
  state,
  nowMs,
  callFailed = false,
  jobCompleted = false,
  foldKey,
}: ReportFiguresProps): React.ReactElement {
  const { rows } = reportTable(entry ?? { runs: [] }, state, nowMs, { callFailed, jobCompleted });
  // Not appearance state: the order the reds were first seen in, which the
  // rows, being in run order, do not carry.
  const seen = useRef<readonly string[]>([]);
  const reds = redsOf(rows);
  seen.current = landingOrder(seen.current, reds.map((red) => red.key));
  const [firstRed] = seen.current;
  const all = (
    <>
      {rows.map((row) => (
        <RunRows key={row.key} row={row} nowMs={nowMs} foldKey={foldKey} firstRed={firstRed} />
      ))}
      <Reds reds={reds} order={seen.current} foldKey={foldKey} />
    </>
  );
  if (rowsOnly) return all;
  return (
    <TugProgressTable className="report-figures" data-slot="report-figures" data-state={state}>
      {all}
    </TugProgressTable>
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

/** What stands under a row a press opens. It crosses by height, since a press asked for it [L13]. */
function Opened({ open, children }: { open: boolean; children: React.ReactNode }): React.ReactElement {
  return (
    <BlockHeightCrossing crossKey={open} grow className="report-figure-opened" data-slot="report-figure-opened">
      {children}
    </BlockHeightCrossing>
  );
}

// ---------------------------------------------------------------------------
// A run
// ---------------------------------------------------------------------------

/** A run, then what a press on it opens, its phases that failed, its counters, and the runs under it. */
function RunRows({
  row,
  nowMs,
  foldKey,
  firstRed,
  depth = 0,
  underName = null,
}: {
  row: ReportRow;
  nowMs: number;
  foldKey: string;
  /** The key of the call's first red, which alone shows its failure's first lines. */
  firstRed: string | undefined;
  depth?: number;
  underName?: ReportChildRow["underName"];
}): React.ReactElement {
  const [open, setOpen] = useReportFold(`${foldKey}-${row.key}-results`);
  const id = useId();
  // Not appearance state: that the run has once listed its units. A reporter
  // that finds one more than it planned, or whose every unit turns out red,
  // no longer lists them, and what stood open stays.
  const listed = useRef(false);
  listed.current ||= row.results.length > row.phases.length;
  const results = listed.current ? [...row.phases, ...row.units] : row.results;
  return (
    <>
      <ReportRunRow
        row={row}
        underName={underName}
        data-slot={depth === 0 ? "report-figure" : "report-figure-child"}
        data-under={underName ?? undefined}
        depth={depth}
        {...(results.length > 0 ? { open, onOpenChange: setOpen, controls: id } : {})}
      />
      {results.length > 0 ? (
        <Opened open={open}>
          <Results id={id} open={open} units={results} nowMs={nowMs} depth={depth + 1} />
        </Opened>
      ) : null}
      {row.redsArePhases
        ? row.reds.map((unit) => {
            const key = redKeyOf(row, unit);
            return (
              <RedRows
                key={key}
                unit={unit}
                first={key === firstRed}
                foldKey={`${foldKey}-red-full-${key}`}
                depth={depth + 1}
              />
            );
          })
        : null}
      {row.track.kind === "levels"
        ? row.track.levels.map((level) => (
            <TugProgressRow
              key={level.name}
              data-slot="report-figure-level"
              label={level.name}
              state={row.state}
              showDot={false}
              depth={depth + 1}
              track={level.track}
              description={level.description}
            />
          ))
        : null}
      {row.children.map((child) => (
        <RunRows
          key={child.row.key}
          row={child.row}
          underName={child.underName}
          nowMs={nowMs}
          foldKey={foldKey}
          firstRed={firstRed}
          depth={depth + 1}
        />
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

const keyOf = (u: RunUnit): string => `${u.index ?? 0}-${u.name}`;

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

/** Whether a unit is a green the record had red. */
const hasRecovered = (u: RunUnit): boolean => u.status === "pass" && u.history !== undefined;

/** What a result says after its verdict: `2/2 tests`. */
const testsOf = (u: RunUnit): string | undefined =>
  u.total === undefined ? undefined : `${u.passed ?? 0}/${u.total} ${unitWord("test", u.total)}`;

/** What a unit took, or how long it has run. */
function timeOf(u: RunUnit, nowMs: number): string | undefined {
  if (u.secs !== undefined) return formatSecs(u.secs);
  if (u.status !== "running" || u.startedAtMs === undefined) return undefined;
  return formatSecs((nowMs - u.startedAtMs) / 1000);
}

function Results({
  id,
  open,
  units,
  nowMs,
  depth,
}: {
  id: string;
  open: boolean;
  units: readonly RunUnit[];
  nowMs: number;
  depth: number;
}): React.ReactElement {
  const longest = Math.max(1, ...units.map((u) => Math.max(u.secs ?? 0, u.median ?? 0)));
  return (
    <TugProgressRowGroup id={id} hidden={!open} data-slot="report-figure-rows" maxRows={RESULTS_SHOWN}>
      {open
        ? units.map((u) => <ResultRow key={keyOf(u)} unit={u} longest={longest} nowMs={nowMs} depth={depth} />)
        : null}
    </TugProgressRowGroup>
  );
}

/**
 * One unit: its name, `PASS · 2/2 tests` and its time, with its wall time behind
 * them. A green the record had red says so after its name, with what the record
 * said of it.
 */
function ResultRow({
  unit,
  longest,
  nowMs,
  depth,
}: {
  unit: RunUnit;
  longest: number;
  nowMs: number;
  depth: number;
}): React.ReactElement {
  const recovered = hasRecovered(unit);
  const wall: TugProgressRowWall | undefined =
    unit.secs === undefined
      ? undefined
      : {
          spent: unit.secs / longest,
          ...(unit.median !== undefined ? { usual: unit.median / longest } : {}),
        };
  return (
    <TugProgressRow
      data-slot="report-figure-row"
      data-recovered={recovered ? "" : undefined}
      mono
      depth={depth}
      label={unit.name}
      state={unit.status}
      verdict={WORD[unit.status]}
      count={testsOf(unit)}
      time={timeOf(unit, nowMs)}
      description={recovered ? `recovered · ${unit.history}` : undefined}
      wall={wall}
    />
  );
}

// ---------------------------------------------------------------------------
// Reds
// ---------------------------------------------------------------------------

interface Red {
  key: string;
  unit: RunUnit;
  /** Whether it is a phase, which stands under its run. */
  phase: boolean;
}

const redKeyOf = (row: ReportRow, unit: RunUnit): string => `${row.key}-${keyOf(unit)}`;

/** Every red of a call, a nested run's among them. */
const redsOf = (rows: readonly ReportRow[]): Red[] =>
  rows.flatMap((row) => [
    ...row.reds.map((unit) => ({ key: redKeyOf(row, unit), unit, phase: row.redsArePhases })),
    ...redsOf(row.children.map((child) => child.row)),
  ]);

/** The reds that are no phase, in the order they failed. */
function Reds({
  reds,
  order,
  foldKey,
}: {
  reds: readonly Red[];
  /** The key of every red of the call, in the order they failed. */
  order: readonly string[];
  foldKey: string;
}): React.ReactElement | null {
  const units = new Map(reds.filter((red) => !red.phase).map((red) => [red.key, red.unit]));
  if (units.size === 0) return null;
  return (
    <TugProgressRowGroup data-slot="report-figure-reds">
      {order.map((key, i) => {
        const unit = units.get(key);
        return unit === undefined ? null : (
          <RedRows key={key} unit={unit} first={i === 0} foldKey={`${foldKey}-red-full-${key}`} />
        );
      })}
    </TugProgressRowGroup>
  );
}

/**
 * A red and, under it, its failure: the first lines of the first one until a
 * press opens the whole, and nothing of a later one, whose row says its first
 * line. A failure already whole under its row has nothing to open.
 */
function RedRows({
  unit,
  first,
  foldKey,
  depth = 0,
}: {
  unit: RunUnit;
  first: boolean;
  foldKey: string;
  depth?: number;
}): React.ReactElement {
  const [chosen, setOpen] = useReportFold(foldKey);
  const id = useId();
  const preview = failurePreview(unit.title, unit.message);
  const says = preview.title !== undefined || preview.message !== undefined;
  const opens = first ? preview.cut : says;
  const open = opens && chosen;
  const why = `${unit.title ?? ""}\n${unit.message ?? ""}`.trim().split("\n", 1)[0];
  return (
    <>
      <TugProgressRow
        data-slot="report-figure-red"
        mono
        depth={depth}
        label={unit.name}
        state={unit.status}
        verdict={WORD[unit.status]}
        time={unit.secs !== undefined ? formatSecs(unit.secs) : undefined}
        description={first ? unit.history : why || unit.history}
        failureWords={!first && why !== ""}
        {...(opens ? { open, onOpenChange: setOpen, controls: id } : {})}
      />
      {says ? (
        <Opened open={open}>
          <div id={id} style={{ "--tugx-report-figures-depth": depth } as React.CSSProperties}>
            {open ? (
              <Failure title={unit.title} message={unit.message} history={first ? undefined : unit.history} whole />
            ) : first ? (
              <Failure title={preview.title} message={preview.message} />
            ) : null}
          </div>
        </Opened>
      ) : null}
    </>
  );
}

/**
 * A failure's own words, then what was printed, then what the record says of
 * it. A file either of the first two names opens, at the line it gives.
 */
function Failure({
  title,
  message,
  history,
  whole = false,
}: {
  title: string | undefined;
  message: string | undefined;
  history?: string;
  whole?: boolean;
}): React.ReactElement {
  const ref = useAnnotatedElement<HTMLDivElement>([title, message]);
  return (
    <div
      // The annotator marks the text in place, so new text is a new element.
      key={`${title ?? ""}\n${message ?? ""}`}
      ref={ref}
      className="report-figure-red-text"
      data-slot={whole ? "report-figure-red-full" : "report-figure-red-preview"}
      data-whole={whole ? "" : undefined}
    >
      {title !== undefined ? (
        <div data-type-role="line">
          {failureRuns(title).map((run, i) =>
            run.location ? (
              <span key={i} data-type-role="literal">
                {run.text}
              </span>
            ) : (
              run.text
            ),
          )}
        </div>
      ) : null}
      {message !== undefined ? (
        <div data-type-role="literal" data-type-tone="muted">
          {message}
        </div>
      ) : null}
      {history !== undefined ? <div data-type-role="aside">{history}</div> : null}
    </div>
  );
}
