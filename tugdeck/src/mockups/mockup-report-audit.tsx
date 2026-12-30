/**
 * mockup-report-audit.tsx — can every list in a report be one 24 px row, and a
 * call's runs a table of them?
 *
 * The product draws each run of a call as a whole figure: a head, a track and
 * a line held for what is in hand, with a ruled "All results" row under any
 * run that lists its units. Ten lanes of `just ci` are ten of those. This
 * mockup stands the product's own `ReportFigures` beside a proposal drawn
 * from the same model (`reportFigures`), and measures both.
 *
 * The proposal:
 *
 *   - **One row.** Dot, name, track, count, time. A run is that row, and so
 *     is a unit of it, a phase, a run under it, a counter and a red.
 *   - **One foot line for the call**, in place of a line held under every
 *     run: what is in hand now, and at the end how the call went.
 *   - **The row is the fold.** A press opens the run's results under it, and
 *     a result's wall time is a bar in its own row.
 *   - **A run that says it finished settles**, while its call goes on.
 *
 * Nothing here moves: the specimens are poses at one instant.
 */

import "./mockup.css";
import "./mockup-report-audit.css";

import { ChevronDown } from "lucide-react";
import React, { useId, useLayoutEffect, useRef, useState } from "react";

import { ReportFigures } from "@/components/tugways/cards/blocks/report-figures";
import { TugBadge } from "@/components/tugways/tug-badge";
import { TugFoldHeader } from "@/components/tugways/tug-fold-header";
import { TugMiddleCut } from "@/components/tugways/tug-middle-cut";
import {
  TugProgressIndicator,
  type TugProgressIndicatorState,
  type TugProgressIndicatorTone,
} from "@/components/tugways/tug-progress-indicator";
import {
  isProgressBand,
  overallProgressTrack,
  progressTrackMarks,
  type TugProgressSingleTrack,
  type TugProgressTrack,
} from "@/lib/progress-track";
import { reportFigures, type ReportFigure, type ReportFigureState } from "@/lib/report-figure-model";
import { failurePreview, formatSecs, unitWord, verdictSentence } from "@/lib/report-panel-model";
import type { RunUnit, RunUnitStatus } from "@/lib/report-store";

import { KINDS, NOW_MS, SCREENSHOT, type Specimen } from "./mockup-report-audit-fixtures";
import type { MockupDef } from "./mockup-registry";

// ---------------------------------------------------------------------------
// Reading the model
// ---------------------------------------------------------------------------

/**
 * A call's figures, with a run that said it finished read as finished though
 * its call still runs. The product reads every run of a live call as running.
 */
function figuresOf(s: Specimen): ReportFigure[] {
  const drawn = reportFigures(s.entry, s.live ? "running" : "finished", NOW_MS, { callFailed: s.callFailed === true });
  if (!s.live) return drawn;
  const ended = reportFigures(s.entry, "finished", NOW_MS);
  return drawn.map((f, i) => (f.model.run.finished === true && ended[i]?.runId === f.runId ? ended[i] : f));
}

/** `1m 30s · ~31s left` as the time taken and the time left. */
function timesOf(time: string | undefined): { spent: string; left: string | null } {
  const [spent = "", left = null] = (time ?? "").split(" · ");
  return { spent, left };
}

/** How much of a run is done, 0…1, for the one segment it gets in a rollup. */
function fractionOf(track: TugProgressTrack): number {
  switch (track.kind) {
    case "levels":
    case "amount":
    case "wait":
      return track.fill;
    case "stages":
      return track.stages.filter((s) => s.status === "pass").length / Math.max(1, track.stages.length);
    case "items":
      if (!("items" in track)) return (track.passed + track.failed) / Math.max(1, track.total);
      return track.items.filter((i) => i !== "pending" && i !== "running").length / Math.max(1, track.items.length);
    case "open":
      return 0;
  }
}

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The call's one line: what is in hand, or how it went. */
function footOf(figures: readonly ReportFigure[], live: boolean): string {
  const many = figures.length > 1;
  const flying = figures.filter((f) => f.state === "running");
  if (live && flying.length > 0) {
    const now = flying.find((f) => f.description.length > 0) ?? flying[0];
    const parts: string[] = [];
    if (many) parts.push(`${figures.length - flying.length} of ${figures.length} runs done`);
    if (now.description.length > 0) parts.push(many ? `${now.label}: ${now.description}` : now.description);
    const { left } = timesOf(now.time);
    if (left !== null) parts.push(left);
    return parts.join(" · ");
  }
  if (many) {
    const failed = figures.filter((f) => f.state === "failed").length;
    const passed = figures.filter((f) => f.state === "passed").length;
    return [`${figures.length} runs`, `${passed} passed`, failed > 0 ? `${failed} failed` : null]
      .filter((p) => p !== null)
      .join(" · ");
  }
  const [only] = figures;
  if (only === undefined) return "";
  const m = only.model;
  const counted = m.run.unit !== undefined && m.unit !== "error" && m.run.levels === undefined;
  // A red's own row says what it was; the foot does not say it again.
  const said = only.state === "failed" && m.reds.length > 0 ? "The command failed" : only.description;
  const parts = [counted ? capital(verdictSentence(m)) : said];
  const medians = m.units.map((u) => u.median);
  if (only.state === "passed" && medians.length > 0 && medians.every((s) => s !== undefined)) {
    parts.push(`usually ${formatSecs(medians.reduce<number>((a, b) => a + (b ?? 0), 0))}`);
  }
  if (m.nextAct !== null) parts.push(`→ ${m.nextAct}`);
  return parts.join(" · ");
}

// ---------------------------------------------------------------------------
// The one row
// ---------------------------------------------------------------------------

type Dot = { tone: TugProgressIndicatorTone; state: TugProgressIndicatorState };

const RUN_DOT: Record<ReportFigureState, Dot> = {
  running: { tone: "action", state: "running" },
  passed: { tone: "success", state: "completed" },
  failed: { tone: "danger", state: "aborted" },
  stopped: { tone: "caution", state: "stopped" },
};

const UNIT_DOT: Record<RunUnitStatus, Dot> = {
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

const percent = (fraction: number): string => `${Math.min(1, Math.max(0, fraction)) * 100}%`;

/** One line of marks, 6 px tall, from the library's own reading of a track. */
function Track({ track, state }: { track: TugProgressSingleTrack; state: ReportFigureState }): React.ReactElement {
  return (
    <span
      className="mra-track"
      data-kind={track.kind}
      data-band={isProgressBand(track) ? "" : undefined}
      data-state={state}
      aria-hidden="true"
    >
      {progressTrackMarks(track).map((mark, i) => {
        if (mark.part === "cell") {
          return <span key={i} className="mra-cell" data-status={mark.status} style={{ flexGrow: mark.grow }} />;
        }
        if (mark.part === "stage") {
          return (
            <span key={i} className="mra-cell" data-status="pending" style={{ flexGrow: mark.grow }}>
              <span className="mra-fill" data-status={mark.status} style={{ width: percent(mark.fill) }} />
            </span>
          );
        }
        if (mark.part === "fill") return <span key={i} className="mra-fill" style={{ width: percent(mark.fill) }} />;
        return null;
      })}
      {track.kind === "open" ? <span className="mra-fill" style={{ width: state === "running" ? "38%" : "100%" }} /> : null}
    </span>
  );
}

interface RowProps {
  /** Absent for a counter, which has no verdict of its own. */
  dot?: Dot;
  name: string;
  /** A unit's name is in the code face; a run's is not. */
  mono?: boolean;
  /** The third column: a track, a wall-time bar, or a red's first line. */
  middle?: React.ReactNode;
  words?: React.ReactNode;
  time?: string;
  /** How far in it stands: a run under a run, a counter of a run. */
  depth?: number;
  state?: string;
  /**
   * A unit's row: its name and its middle stand together across the run rows'
   * first two columns, so a long file name never sets how wide a run's name is.
   */
  unit?: boolean;
  fold?: { open: boolean; onOpenChange: (open: boolean) => void; controls: string };
}

/** Dot, name, a middle, words, time. Every list in a report is this. */
function Row({ dot, name, mono, middle, words, time, depth = 0, state, unit, fold }: RowProps): React.ReactElement {
  const head = (
    <>
      <span className="mra-lead">
        {dot !== undefined ? (
          <TugProgressIndicator variant="pulsing-dot" size={10} {...dot} aria-label={dot.state} />
        ) : (
          <span className="mra-nodot" />
        )}
        <TugMiddleCut
          text={name}
          className="mra-name"
          data-mono={mono ? "" : undefined}
          data-quiet={dot === undefined ? "" : undefined}
        />
      </span>
      <span className="mra-middle">{middle}</span>
    </>
  );
  const cells = (
    <>
      {unit ? <span className="mra-unit">{head}</span> : head}
      <span className="mra-words">
        {words !== undefined ? <TugBadge emphasis="ghost" role="inherit" size="md">{words}</TugBadge> : null}
      </span>
      <span className="mra-time">
        {time !== undefined && time !== "" ? <TugBadge emphasis="ghost" role="inherit" size="md">{time}</TugBadge> : null}
      </span>
    </>
  );
  const style = { "--mra-depth": depth } as React.CSSProperties;
  if (fold !== undefined) {
    return (
      <TugFoldHeader
        open={fold.open}
        onOpenChange={fold.onOpenChange}
        controls={fold.controls}
        chevron="none"
        className="mra-row"
        data-state={state}
        style={style}
      >
        {cells}
        <ChevronDown className="mra-chevron" aria-hidden="true" />
      </TugFoldHeader>
    );
  }
  return (
    <div className="mra-row" data-state={state} style={style}>
      {cells}
      <span />
    </div>
  );
}

// ---------------------------------------------------------------------------
// A run, and what a press opens
// ---------------------------------------------------------------------------

function runWords(figure: ReportFigure): React.ReactNode {
  return (
    <>
      {figure.count}
      {figure.failed > 0 ? <span className="mra-failed"> · {figure.failed} failed</span> : null}
    </>
  );
}

/** The longest name of a list of units, in characters, which its rows share as one width. */
function nameWidth(units: readonly RunUnit[]): React.CSSProperties {
  return { "--mra-name-ch": Math.min(32, Math.max(0, ...units.map((u) => u.name.length))) } as React.CSSProperties;
}

/** A unit of a run: its wall time as a bar against the longest, a tick at its median. */
function UnitRow({ unit, longest, depth }: { unit: RunUnit; longest: number; depth: number }): React.ReactElement {
  const tests =
    unit.total !== undefined ? ` · ${unit.passed ?? 0} of ${unit.total} ${unitWord("test", unit.total)}` : "";
  return (
    <Row
      dot={UNIT_DOT[unit.status]}
      name={unit.name}
      mono
      unit
      depth={depth}
      state={unit.status}
      middle={
        unit.secs !== undefined ? (
          <span className="mra-wall" aria-hidden="true">
            <span className="mra-wall-bar" data-status={unit.status} style={{ width: percent(unit.secs / longest) }} />
            {unit.median !== undefined ? (
              <span className="mra-wall-tick" style={{ left: percent(unit.median / longest) }} />
            ) : null}
          </span>
        ) : null
      }
      words={
        <>
          <span className="mra-word" data-status={unit.status}>{WORD[unit.status]}</span>
          {tests}
        </>
      }
      time={unit.secs !== undefined ? formatSecs(unit.secs) : undefined}
    />
  );
}

function RunRows({ figure, depth = 0, under }: { figure: ReportFigure; depth?: number; under?: string | null }): React.ReactElement {
  const m = figure.model;
  const units = [...m.phases, ...(m.listed && m.unit !== "test" ? m.units : [])];
  const [open, setOpen] = useState(false);
  const id = useId();
  const longest = Math.max(1, ...units.map((u) => Math.max(u.secs ?? 0, u.median ?? 0)));
  const name = under !== undefined && under !== null && under !== figure.label ? `${under} · ${figure.label}` : figure.label;
  return (
    <>
      <Row
        dot={RUN_DOT[figure.state]}
        name={name}
        depth={depth}
        state={figure.state}
        middle={<Track track={overallProgressTrack(figure.track)} state={figure.state} />}
        words={runWords(figure)}
        time={timesOf(figure.time).spent}
        {...(units.length > 0 ? { fold: { open, onOpenChange: setOpen, controls: id } } : {})}
      />
      {figure.track.kind === "levels"
        ? figure.track.levels.map((level) => (
            <Row
              key={level.name}
              name={level.name}
              depth={depth + 1}
              middle={<Track track={level.track} state={figure.state} />}
              words={<span className="mra-quiet">{level.description}</span>}
            />
          ))
        : null}
      {units.length > 0 ? (
        <div id={id} className="mra-detail" hidden={!open} style={nameWidth(units)}>
          {open ? units.map((u) => <UnitRow key={`${u.index ?? 0}-${u.name}`} unit={u} longest={longest} depth={depth + 1} />) : null}
        </div>
      ) : null}
      {figure.children.map((child) => (
        <RunRows key={child.figure.runId} figure={child.figure} depth={depth + 1} under={child.underName} />
      ))}
    </>
  );
}

/** The first red open at a few lines; each one after it is a row. */
function Reds({ figures }: { figures: readonly ReportFigure[] }): React.ReactElement | null {
  const reds = figures.flatMap((f) => f.model.reds.map((unit) => ({ unit, run: f.label })));
  const [first] = reds;
  if (first === undefined) return null;
  const preview = failurePreview(first.unit.title, first.unit.message);
  const why = (u: RunUnit): string => (u.title ?? u.message ?? "").split("\n", 1)[0];
  return (
    <div className="mra-reds" style={nameWidth(reds.map((r) => r.unit))}>
      {reds.map(({ unit, run }, i) => (
        <React.Fragment key={`${run}-${unit.index ?? i}-${unit.name}`}>
          <Row
            dot={UNIT_DOT[unit.status]}
            name={unit.name}
            mono
            unit
            state={unit.status}
            middle={<span className="mra-why">{i === 0 ? (unit.history ?? "") : why(unit)}</span>}
            words={<span className="mra-word" data-status={unit.status}>{WORD[unit.status]}</span>}
            time={unit.secs !== undefined ? formatSecs(unit.secs) : undefined}
          />
          {i === 0 && (preview.title !== undefined || preview.message !== undefined) ? (
            <div className="mra-red-text">
              {preview.title !== undefined ? <div>{preview.title}</div> : null}
              {preview.message !== undefined ? <div className="mra-red-message">{preview.message}</div> : null}
            </div>
          ) : null}
        </React.Fragment>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The two proposals
// ---------------------------------------------------------------------------

/** Every run of the call a row, the reds, and one line for the call. */
function ProposedRows({ specimen }: { specimen: Specimen }): React.ReactElement {
  const figures = figuresOf(specimen);
  return (
    <div className="mra-report">
      {figures.map((figure) => (
        <RunRows key={figure.runId} figure={figure} />
      ))}
      <Reds figures={figures} />
      <TugMiddleCut text={footOf(figures, specimen.live)} className="mra-foot" />
    </div>
  );
}

const ROLLUP_STATUS = { running: "running", passed: "pass", failed: "fail", stopped: "stalled" } as const;

/** The call as one row, a segment for each of its runs, which a press opens to the rows. */
function ProposedRollup({ specimen }: { specimen: Specimen }): React.ReactElement {
  const figures = figuresOf(specimen);
  const [open, setOpen] = useState(false);
  const id = useId();
  const done = figures.filter((f) => f.state !== "running").length;
  const failed = figures.filter((f) => f.state === "failed" || f.failed > 0).length;
  const state: ReportFigureState =
    done < figures.length ? "running" : failed > 0 ? "failed" : figures.every((f) => f.state === "passed") ? "passed" : "stopped";
  const longest = figures.reduce((a, f) => Math.max(a, NOW_MS - (f.model.run.firstAtMs ?? NOW_MS)), 0);
  return (
    <div className="mra-report">
      <Row
        dot={RUN_DOT[state]}
        name="ci"
        state={state}
        middle={
          <Track
            state={state}
            track={{
              kind: "stages",
              stages: figures.map((f) => ({
                name: f.label,
                weight: 1,
                status: f.failed > 0 ? "fail" : ROLLUP_STATUS[f.state],
                fill: f.state === "running" ? Math.max(0.08, fractionOf(f.track)) : 1,
              })),
            }}
          />
        }
        words={
          <>
            {done >= figures.length ? `${figures.length} runs` : `${done} of ${figures.length} runs`}
            {failed > 0 ? <span className="mra-failed"> · {failed} failed</span> : null}
          </>
        }
        time={formatSecs(longest / 1000)}
        fold={{ open, onOpenChange: setOpen, controls: id }}
      />
      <div id={id} className="mra-detail" hidden={!open}>
        {open ? figures.map((figure) => <RunRows key={figure.runId} figure={figure} depth={1} />) : null}
      </div>
      <Reds figures={figures} />
      <TugMiddleCut text={footOf(figures, specimen.live)} className="mra-foot" />
    </div>
  );
}

function Today({ specimen }: { specimen: Specimen }): React.ReactElement {
  return (
    <ReportFigures
      entry={specimen.entry}
      state={specimen.live ? "running" : "finished"}
      nowMs={NOW_MS}
      callFailed={specimen.callFailed === true}
      foldKey={`mockup-report-audit-${specimen.id}`}
    />
  );
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

/** A drawing on the block's own ground, with its height written beside its name [L06]. */
function Plate({ label, tone, children }: { label: string; tone: "today" | "proposed"; children: React.ReactNode }): React.ReactElement {
  const box = useRef<HTMLDivElement | null>(null);
  const out = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) return;
    const write = (): void => {
      if (out.current !== null) out.current.textContent = `${Math.round(el.getBoundingClientRect().height)} px`;
    };
    const observer = new ResizeObserver(write);
    observer.observe(el);
    write();
    return () => observer.disconnect();
  }, []);
  return (
    <figure className="mra-plate" data-tone={tone}>
      <figcaption className="mra-plate-caption">
        <span className="mra-plate-label">{label}</span>
        <span ref={out} className="mra-plate-height" />
      </figcaption>
      <div ref={box} className="mra-plate-box">{children}</div>
    </figure>
  );
}

function Caption({ specimen }: { specimen: Specimen }): React.ReactElement {
  return (
    <div className="mra-caption">
      <span className="mra-kind">{specimen.kind}</span>
      <code className="mra-posts">{specimen.posts}</code>
      <span className="mra-note">{specimen.note}</span>
    </div>
  );
}

const DRIFT: readonly (readonly [string, string])[] = [
  ["Eight row layouts in one report", "The figure's head, its line layout, a counter's row, a result row, a phase's step row, a wall-time row, a red's head and a child's words are eight grids and flex rows with eight sets of columns."],
  ["Two fold mechanisms, five kinds of fold", "“All results” and a nested run fold by a header and a height crossing; “Wall time”, “More failures” and “Full output” are accordions, with a different chevron."],
  ["The shape is guessed from the unit's word", "`phase`, `error`, `probe`, `byte`, `percent`, `test`, `file`, the label `app-test` and a `job` flag are compared in about thirty places across four files. The wire never says which shape a run is, and a wait's words are parsed back out of its sentence."],
  ["Two models, one under the other", "`report-panel-model.ts` was written for the panel the figure replaced and still computes a `track` and a `band` nothing in the product reads; `report-figure-model.ts` reads it. The 64-cell limit is defined in both."],
  ["A finished run of a live call is drawn running", "A run's verdict is `running` for as long as its call is, whatever the run said: a lane that ended a minute ago breathes blue, its clock climbs, and its held line is empty."],
  ["The head and the fold count different things", "A phased run's head says `23 checks` and its fold says `7 phases`; the red under it is a phase."],
  ["Four places draw a run, each a different subset", "The block draws the whole figure; a check's earlier runs draw a line with no time and no failures; the Jobs popover draws the last run alone; a report no call claimed draws a line of its own."],
  ["Two sets of tokens for the same colours", "`--tugx-report-*-fill` and `--tugx-progress-figure-*-fill` resolve to the same three tokens, and the status-to-dot table is written twice."],
];

const PROPOSAL: readonly (readonly [string, string])[] = [
  ["One row, 24 px", "Dot, name, track, count, time. A run, a unit, a phase, a nested run, a counter and a red are all that row, in one set of columns."],
  ["One foot line for the call", "It replaces the line held under every run. While the call runs it says what is in hand; when it ends it says how the call went against its record, and the next act."],
  ["The row is the fold", "A press opens the run's results under it. Wall time is a bar in each result's row, so that fold goes; a later red is a row, so that one goes too."],
  ["A run that said it finished settles", "Its dot turns and its clock stops while the call goes on."],
  ["The wire says the shape", "The verb that posts a run names its shape, and one model reads it."],
  ["Nothing is written that the dot already says", "“Finished”, “All results” and “so far” go."],
];

function Findings({ rows }: { rows: readonly (readonly [string, string])[] }): React.ReactElement {
  return (
    <dl className="mra-findings">
      {rows.map(([term, text]) => (
        <React.Fragment key={term}>
          <dt>{term}</dt>
          <dd>{text}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

function MockupReportAudit(): React.ReactElement {
  return (
    <div className="mk-content">
      <section className="mk-section">
        <h2 className="mk-section-title">The two calls in the screenshot, measured</h2>
        {SCREENSHOT.map((specimen) => (
          <div key={specimen.id} className="mra-specimen">
            <Caption specimen={specimen} />
            <Plate label="Proposed · rows" tone="proposed">
              <ProposedRows specimen={specimen} />
            </Plate>
            {specimen.entry.runs.length > 2 ? (
              <Plate label="Proposed · rolled up, opens on a press" tone="proposed">
                <ProposedRollup specimen={specimen} />
              </Plate>
            ) : null}
            <Plate label="Today" tone="today">
              <Today specimen={specimen} />
            </Plate>
          </div>
        ))}
      </section>

      <section className="mk-section">
        <h2 className="mk-section-title">Every kind of run, as one row and as today</h2>
        {KINDS.map((specimen) => (
          <div key={specimen.id} className="mra-specimen">
            <Caption specimen={specimen} />
            <div className="mra-pair">
              <Plate label="Proposed" tone="proposed">
                <ProposedRows specimen={specimen} />
              </Plate>
              <Plate label="Today" tone="today">
                <Today specimen={specimen} />
              </Plate>
            </div>
          </div>
        ))}
      </section>

      <section className="mk-section">
        <h2 className="mk-section-title">What has drifted</h2>
        <Findings rows={DRIFT} />
      </section>

      <section className="mk-section">
        <h2 className="mk-section-title">What the consolidation is</h2>
        <Findings rows={PROPOSAL} />
      </section>
    </div>
  );
}

export const mockup: MockupDef = {
  name: "report-audit",
  title: "Report Audit",
  blurb: "Can every list in a report be one 24 px row, and a call's runs a table of them?",
  icon: "ListChecks",
  size: { min: { width: 520, height: 420 }, preferred: { width: 820, height: 860 } },
  component: () => <MockupReportAudit />,
};
