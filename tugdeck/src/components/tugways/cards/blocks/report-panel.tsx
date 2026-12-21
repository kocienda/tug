/**
 * ReportPanel — a test batch, a unit suite or a build, drawn as it runs and
 * as it ended.
 *
 * A run counts **units** — a file, a test, a phase — and reports them as it
 * goes (`tugtool report unit`, `tugtool test run`). The panel is one
 * shape for every run, in one column, top to bottom:
 *
 *   1. **Masthead** — the verdict word, PASS or FAIL, once the run is over;
 *      the label, the fraction with its unit word, the tally as words, and
 *      the run's facts: jobs and the projection
 *      while running, wall time once over. A test run's line before it has a
 *      count (a crate compiling) is a fact too.
 *   2. **Track** — a cell per unit in run order, coloured as it lands, in one
 *      row whose cells shrink as the count grows, up to {@link CELLS_UP_TO};
 *      a density band past that, or whenever the report carries only some of
 *      its units, with each red as a mark.
 *   3. **In flight** — a row per unit in flight, its name in full; a row is
 *      never emptied while the run goes, so the panel does not jump between
 *      units. A run counting phases shows every phase as a compact step row,
 *      its time on the right. A run counting tests has no row here: it lists
 *      only its reds, so the masthead's fraction and the band are its
 *      progress, and its total is the runner's own count, never an estimate.
 *      A run that **nests** — a verify whose surfaces are checks that are
 *      runs themselves — draws each run that ran under one of its units
 *      beneath these rows, indented under the parent band. While its unit
 *      runs a child is open: its own masthead, track, in-flight rows and
 *      reds. Once its unit lands it stays drawn where it stood, its masthead
 *      now the line of a finished run — the unit's name, the child's verdict
 *      word, label, fraction, tally and wall time — over its finished track,
 *      rows and reds. A "Finished runs" header over the children folds every
 *      landed child to that one line, and opens them again; nothing folds by
 *      itself. A finished panel and its strip keep the children the same
 *      way: a track a child completed is part of the record and never
 *      disappears, and the call's return moves none of them.
 *   4. **Reds** — the most recent failed or stalled unit open as a card, its
 *      first failure and what the record said of it before this run, and
 *      every earlier red folded under it, newest first, one tap away. While
 *      the run goes they land at the foot, under the folds, so a red
 *      arriving changes the card and the fold's count and moves nothing
 *      above them; once over they lead the body.
 *   5. **Folds**, collapsed: what passed (standing from the first report,
 *      for a run that lists its units — a test run counts its passes and has
 *      none to fold), the wall-time chart (one bar per unit, the recorded
 *      median a ghost tick, said in the chart's own tooltip), and the run's
 *      own output. Every fold is one line of its own text.
 *
 * {@link ReportStrip} is the finished run for a collapsed block, and it is
 * the running panel settled in place: the verdict word and wall time on the
 * masthead, the completed track, the in-flight rows as the run left them,
 * an "All results" fold where the Passed fold stood that opens those rows to
 * every unit (scrolling past twenty), and the reds at the foot where they
 * landed. So the call's return leaves the block as tall as it was, and what
 * height does go is crossed rather than cut ({@link BlockHeightCrossing}).
 * Running panel, strip and expanded result all open on the same masthead
 * and track.
 * The strip draws the children as the running panel left them, between
 * its rows and the "All results" header.
 *
 * Colour is never the only reading: every cell has a title, every row's dot
 * is labelled and stands beside a word, and the tally is words.
 *
 * Laws: [L06] appearance via CSS and data attributes — status is
 *       `data-status`, a bar's length an inline width; [L16] every color
 *       rule declares its surface; [L19] `.tsx`/`.css` pair, `data-slot`;
 *       [L20] composes the step row, meta run and accordion,
 *       and owns `--tugx-report-*`.
 *
 * @module components/tugways/cards/blocks/report-panel
 */

import "./report-panel.css";

import React, { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { TugLabel } from "../../tug-label";

import {
  CELLS_UP_TO,
  failurePreview,
  formatSecs,
  isRed,
  laneSlots,
  projectionText,
  reportPanels,
  unitWord,
  verdictSentence,
  type ReportPanelModel,
  type ReportPanelState,
  type ChildPanel,
} from "@/lib/report-panel-model";
import type { Report, RunUnit, RunUnitStatus } from "@/lib/report-store";

import { TugAccordion, TugAccordionItem } from "@/components/tugways/tug-accordion";
import { TugMetaRun } from "@/components/tugways/tug-meta-run";
import {
  TugProgressIndicator,
  type TugProgressIndicatorTone,
  type TugProgressIndicatorState,
} from "@/components/tugways/tug-progress-indicator";
import { TugStepFraction } from "@/components/tugways/tug-step-fraction";
import { TugStepRow, type TugStepRowState } from "@/components/tugways/tug-step-row";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { useMotionHold } from "@/lib/motion-guard";
import { childrenOpenFor, rememberLanes, setChildrenOpen, settledLanes, subscribeChildrenOpen } from "@/lib/report-lanes";
import { TugFoldHeader } from "@/components/tugways/tug-fold-header";
import {
  useComponentStatePreservation,
  useSavedComponentState,
} from "@/components/tugways/use-component-state-preservation";
import { BlockHeightCrossing } from "./block-height-crossing";

export { CELLS_UP_TO };

/**
 * The dot a unit wears, by status: the same pulsing dot in every row, which
 * breathes only while the unit runs and stands still in its verdict's colour
 * once the result is in. One glyph in one box, so a row's lead never changes
 * size as its unit lands.
 */
const DOT: Record<RunUnitStatus, { role: TugProgressIndicatorTone; state: TugProgressIndicatorState }> = {
  pending: { role: "inherit", state: "stopped" },
  running: { role: "action", state: "running" },
  pass: { role: "success", state: "completed" },
  fail: { role: "danger", state: "aborted" },
  error: { role: "danger", state: "aborted" },
  stalled: { role: "caution", state: "aborted" },
  skipped: { role: "inherit", state: "stopped" },
  unreported: { role: "caution", state: "stopped" },
};

/** The 10px dot at the head of a unit's row, still or breathing by its status. */
function UnitDot({ status }: { status: RunUnitStatus }) {
  const { role, state } = DOT[status];
  return <TugProgressIndicator variant="pulsing-dot" size={10} tone={role} state={state} aria-label={WORD[status]} />;
}

/** The word a status wears, so colour is never the only reading. */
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

const STEP_STATUS: Record<RunUnitStatus, TugStepRowState> = {
  pending: "pending",
  running: "busy",
  pass: "done",
  fail: "error",
  error: "error",
  stalled: "error",
  skipped: "pending",
  unreported: "pending",
};

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

function Fraction({ done, total, unit }: { done: number; total: number | undefined; unit: string }) {
  return (
    <span className="report-panel-fraction" data-slot="report-panel-fraction">
      {total !== undefined ? (
        <TugStepFraction current={done} total={total} />
      ) : (
        <span className="report-panel-count">{done}</span>
      )}
      <span className="report-panel-unit">{unitWord(unit, total ?? done)}</span>
    </span>
  );
}

function Tally({ m }: { m: ReportPanelModel }) {
  const failed = m.counts.red - m.counts.stalled;
  return (
    <span className="report-panel-tally" data-slot="report-panel-tally">
      <span className="report-panel-tally-word" data-status={m.counts.pass > 0 ? "pass" : undefined}>
        {m.counts.pass} pass
      </span>
      {failed > 0 && (
        <span className="report-panel-tally-word" data-status="fail">{failed} fail</span>
      )}
      {m.counts.stalled > 0 && (
        <span className="report-panel-tally-word" data-status="stalled">{m.counts.stalled} stalled</span>
      )}
      {m.counts.skipped > 0 && (
        <span className="report-panel-tally-word">{m.counts.skipped} skipped</span>
      )}
    </span>
  );
}

/**
 * The track: a cell per unit, or a band. A cell's `data-status` is what the
 * stylesheet paints. A band is either the run in order — each landed unit at
 * its place, neighbours of one tone merged, a red never narrower than a mark —
 * or, for a run that reports only some units, a pass segment then a red
 * segment, each its share of the total. Either way each red is painted once.
 *
 * The cells are one row at every count: each is 16px wide while the row has
 * room and shrinks toward 3px as the count grows, with the gap tightening past
 * {@link MANY_CELLS}, so more units cost width and never another row. Past
 * {@link CELLS_UP_TO} a cell is too thin to read and the band takes over.
 */
export function ReportTrack({ m }: { m: ReportPanelModel }): React.ReactElement | null {
  // A running cell breathes for as long as its unit runs, which is a loop the
  // motion probe has to see.
  useMotionHold(m.track === "cells" && m.units.some((u) => u.status === "running"));
  if (m.track === "none") return null;
  if (m.track === "cells") {
    return (
      <div
        className="report-panel-track"
        data-slot="report-panel-track"
        data-many={m.units.length > MANY_CELLS ? "" : undefined}
        role="img"
        aria-label={`${m.done} of ${m.total} ${unitWord(m.unit, m.total ?? 0)} done, ${m.counts.red} red`}
      >
        {m.units.map((u) => (
          <span
            key={`${u.index ?? 0}-${u.name}`}
            className="report-panel-cell"
            data-status={u.status}
            title={`${u.name} · ${WORD[u.status]}${u.secs !== undefined ? ` · ${u.secs}s` : ""}`}
          />
        ))}
      </div>
    );
  }
  const total = m.total ?? 1;
  return (
    <div
      className="report-panel-band"
      data-slot="report-panel-band"
      role="img"
      aria-label={`${m.done} of ${total} ${unitWord(m.unit, total)} done, ${m.counts.red} red`}
    >
      {m.band.kind === "order"
        ? m.band.segments.map((s) => (
            <span
              key={`${s.start}-${s.tone}`}
              className="report-panel-band-seg"
              data-tone={s.tone}
              style={{ left: `${s.start * 100}%`, width: `${s.width * 100}%` }}
            />
          ))
        : (
          <>
            <span className="report-panel-band-seg" data-tone="pass" style={{ left: 0, width: `${m.band.pass * 100}%` }} />
            {m.band.red > 0 && (
              <span
                className="report-panel-band-seg"
                data-tone="red"
                style={{ left: `${m.band.pass * 100}%`, width: `${m.band.red * 100}%` }}
              />
            )}
          </>
        )}
    </div>
  );
}

/** Past this many cells the track's gap tightens, so the cells keep their width longer. */
const MANY_CELLS = 24;

/**
 * One in-flight row: the unit it shows, by name. A running unit wears the
 * breathing dot; a unit that landed while no other has taken its row wears
 * the same dot, still, in its verdict's colour, so the row is never blank
 * between one unit and the next and its lead never changes size. No gauge
 * and no elapsed readout: a gauge that came and went with each unit made the
 * rows hop and cut the names short.
 */
function SlotRow({ name, unit }: { name: string; unit: RunUnit | undefined }) {
  const status = unit?.status ?? "running";
  return (
    <div className="report-panel-lane" data-slot="report-panel-lane" data-status={status}>
      <UnitDot status={status} />
      <span className="report-panel-name">{name}</span>
    </div>
  );
}

function secsOfMedian(u: RunUnit): string | null {
  if (u.secs === undefined) return null;
  return u.median !== undefined ? `${u.secs}s (~${u.median}s)` : `${u.secs}s`;
}

/** A landed unit: dot, name, and `PASS · 2/2 · 5s (~5s)`. */
function LandedRow({ unit }: { unit: RunUnit }) {
  const slow = unit.median !== undefined && unit.secs !== undefined && unit.secs > unit.median * 1.5;
  const timing = secsOfMedian(unit);
  return (
    <div className="report-panel-landed" data-slot="report-panel-landed" data-status={unit.status}>
      <UnitDot status={unit.status} />
      <span className="report-panel-name">{unit.name}</span>
      <TugMetaRun
        parts={[
          <span key="w" className="report-panel-word">{WORD[unit.status]}</span>,
          unit.total !== undefined ? <span key="c">{unit.passed ?? 0}/{unit.total}</span> : null,
          timing !== null ? <span key="s" data-over={slow ? "" : undefined}>{timing}</span> : null,
        ]}
      />
    </div>
  );
}

/**
 * A green unit the record had red: dot, name, `PASS · recovered`, and the
 * same history line a red card carries, since a flake is as much news as a
 * failure.
 */
function RecoveredRow({ unit }: { unit: RunUnit }) {
  const timing = secsOfMedian(unit);
  return (
    <div className="report-panel-recovered" data-slot="report-panel-recovered" data-status={unit.status}>
      <div className="report-panel-red-head">
        <UnitDot status={unit.status} />
        <span className="report-panel-name">{unit.name}</span>
        <span className="report-panel-word">{WORD[unit.status]}</span>
        <span className="report-panel-recovered-word">recovered</span>
        <span className="report-panel-spacer" />
        {timing !== null && <span className="report-panel-red-secs">{timing}</span>}
      </div>
      {unit.history !== undefined && <div className="report-panel-red-history">{unit.history}</div>}
    </div>
  );
}

/**
 * Phase rows as compact steps, each with its time on the right: a landed
 * phase its seconds, the running one how long it has run of its median.
 */
function PhaseSteps({ units, nowMs }: { units: readonly RunUnit[]; nowMs: number }) {
  return (
    <ol className="report-panel-phases" data-slot="report-panel-phases">
      {units.map((u) => {
        const elapsed =
          u.status === "running" && u.startedAtMs !== undefined
            ? Math.max(0, (nowMs - u.startedAtMs) / 1000)
            : undefined;
        const detail =
          elapsed !== undefined
            ? u.median !== undefined
              ? `${formatSecs(elapsed)} of ~${formatSecs(u.median)}`
              : formatSecs(elapsed)
            : u.secs !== undefined
              ? formatSecs(u.secs)
              : undefined;
        return (
          <TugStepRow
            key={`${u.index ?? 0}-${u.name}`}
            state={STEP_STATUS[u.status]}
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

/**
 * A red unit: head, first failure, what the record said. The failure is
 * shown capped: a few lines of it, and when that held anything back a fold
 * under them that opens the whole text in a box of its own height, in place
 * of the preview. The swap is CSS off the fold's open state [L06].
 */
function RedCard({ unit, foldKey }: { unit: RunUnit; foldKey: string | undefined }) {
  const timing = secsOfMedian(unit);
  const preview = failurePreview(unit.title, unit.message);
  return (
    <div className="report-panel-red" data-slot="report-panel-red" data-status={unit.status}>
      <div className="report-panel-red-head">
        <UnitDot status={unit.status} />
        <span className="report-panel-name">{unit.name}</span>
        <span className="report-panel-word">{WORD[unit.status]}</span>
        <span className="report-panel-spacer" />
        {timing !== null && <span className="report-panel-red-secs">{timing}</span>}
      </div>
      {(preview.title !== undefined || preview.message !== undefined) && (
        <div className="report-panel-red-preview" data-slot="report-panel-red-preview">
          {preview.title !== undefined && <div className="report-panel-red-title">{preview.title}</div>}
          {preview.message !== undefined && <div className="report-panel-red-message">{preview.message}</div>}
        </div>
      )}
      {preview.cut && (
        <TugAccordion
          type="multiple"
          variant="plain"
          density="compact"
          className="report-panel-red-full"
          data-slot="report-panel-red-full"
          {...(foldKey !== undefined
            ? { componentStatePreservationKey: `${foldKey}-red-full-${unit.index ?? 0}-${unit.name}` }
            : {})}
        >
          <TugAccordionItem
            value="full"
            trigger={<FoldTitle label="Full output" count={`${preview.lines} ${unitWord("line", preview.lines)}`} />}
          >
            <div className="report-panel-red-full-box">
              {unit.title !== undefined && <div className="report-panel-red-title">{unit.title}</div>}
              {unit.message !== undefined && <div className="report-panel-red-message">{unit.message}</div>}
            </div>
          </TugAccordionItem>
        </TugAccordion>
      )}
      {unit.history !== undefined && <div className="report-panel-red-history">{unit.history}</div>}
    </div>
  );
}

/**
 * The reds: the most recent one open, the earlier ones folded under it. A
 * run that goes red many times would otherwise stack a card per failure and
 * push everything else off the screen, and the one a reader acts on next is
 * the one that just landed. Run order is landing order, so the last red is
 * the most recent; the fold lists the rest newest first.
 */
function Reds({ reds, foldKey }: { reds: readonly RunUnit[]; foldKey: string | undefined }) {
  const latest = reds[reds.length - 1];
  if (latest === undefined) return null;
  const earlier = reds.slice(0, -1).reverse();
  return (
    <div className="report-panel-reds" data-slot="report-panel-reds">
      <RedCard unit={latest} foldKey={foldKey} />
      {earlier.length > 0 && (
        <TugAccordion
          type="multiple"
          variant="plain"
          density="compact"
          className="report-panel-folds report-panel-earlier-reds"
          {...(foldKey !== undefined ? { componentStatePreservationKey: `${foldKey}-earlier-reds` } : {})}
        >
          <TugAccordionItem
            value="earlier-reds"
            trigger={<FoldTitle label="Earlier failures" count={String(earlier.length)} />}
          >
            <div className="report-panel-red-list">
              {earlier.map((u) => <RedCard key={`${u.index ?? 0}-${u.name}`} unit={u} foldKey={foldKey} />)}
            </div>
          </TugAccordionItem>
        </TugAccordion>
      )}
    </div>
  );
}

/** Wall time per unit, thin bars in run order, the recorded median a ghost tick. */
function DurationChart({ units }: { units: readonly RunUnit[] }) {
  const landed = units.filter((u) => u.secs !== undefined);
  const max = Math.max(1, ...landed.map((u) => Math.max(u.secs ?? 0, u.median ?? 0)));
  return (
    <div
      className="report-panel-durations"
      data-slot="report-panel-durations"
      role="img"
      aria-label="wall time per unit; the ghost tick is the recorded median"
      title="ghost tick: the recorded median"
    >
      {landed.map((u) => (
        <div
          key={`${u.index ?? 0}-${u.name}`}
          className="report-panel-dur"
          data-status={u.status}
          title={`${u.name} · ${u.secs}s${u.median !== undefined ? ` (median ${u.median}s)` : ""}`}
        >
          <span className="report-panel-dur-name">{u.name}</span>
          <span className="report-panel-dur-track">
            <span className="report-panel-dur-bar" style={{ width: `${((u.secs ?? 0) / max) * 100}%` }} />
            {u.median !== undefined && (
              <span className="report-panel-dur-tick" style={{ left: `${(u.median / max) * 100}%` }} />
            )}
          </span>
          <span className="report-panel-dur-val">{u.secs}s</span>
        </div>
      ))}
    </div>
  );
}

function FoldTitle({ label, count }: { label: string; count?: string }) {
  return (
    <span className="report-panel-fold-title">
      <TugLabel size="2xs" volume="eyebrow">{label}</TugLabel>
      {count !== undefined && <span className="report-panel-fold-count">{count}</span>}
    </span>
  );
}

/**
 * What is running. A phased run is its step rows. Any other run is a set of
 * rows, one per unit in flight, kept by {@link laneSlots} so a row is never
 * emptied or removed while the run goes on — the rows grow to the most units
 * that ran at once and hold that height to the end. A run that names no
 * units in flight shows its progress line on one row, keeping the last line
 * it had rather than going blank.
 *
 * Given a `laneKey`, the rows it drew are remembered under it
 * ({@link rememberLanes}), so the run's settled strip draws the same rows
 * where they stood.
 */
function InFlight({
  m,
  text,
  nowMs,
  laneKey,
}: {
  m: ReportPanelModel;
  text: string | undefined;
  nowMs: number;
  laneKey?: string;
}) {
  // Not appearance state: what each row showed last, which the next render
  // reads to keep the rows where they were. laneSlots is idempotent, so a
  // second render pass writes the same thing.
  const slots = useRef<string[]>([]);
  const lastText = useRef("");
  useLayoutEffect(() => {
    if (laneKey !== undefined && m.unit !== "phase") rememberLanes(laneKey, slots.current);
  });
  if (m.unit === "phase") return <PhaseSteps units={m.units} nowMs={nowMs} />;
  slots.current = laneSlots(
    slots.current,
    m.lanes.map((l) => l.unit.name),
  );
  if (slots.current.length > 0) {
    return (
      <div className="report-panel-lanes" data-slot="report-panel-lanes">
        {slots.current.map((name, i) => (
          <SlotRow key={i} name={name} unit={m.units.find((u) => u.name === name)} />
        ))}
      </div>
    );
  }
  if (text !== undefined && text.length > 0) lastText.current = text;
  return (
    <div className="report-panel-lanes" data-slot="report-panel-now">
      <SlotRow name={lastText.current || "starting"} unit={undefined} />
    </div>
  );
}

/**
 * A child whose unit is running, beneath the parent band: a report panel's
 * own running rows — masthead, track, in-flight, reds — for the child,
 * indented under the row it runs for. The band above it is the parent's
 * masthead and track, which this never redraws. Its in-flight rows are
 * remembered under `laneKey`, so the child draws them where they stood once
 * its unit lands.
 */
function NestedRun({
  child,
  nowMs,
  laneKey,
}: {
  child: ChildPanel;
  nowMs: number;
  laneKey: string | undefined;
}): React.ReactElement {
  const { model: m, text, underName: under } = child;
  const counted = m.unit === "test";
  return (
    <div
      className="report-panel-child"
      data-slot="report-panel-child"
      data-folded="false"
      data-verdict={m.verdict}
      {...(under !== null ? { "data-under": under } : {})}
    >
      <Masthead m={m} state="running" wallSecs={undefined} text={counted && m.total === undefined ? text : undefined} />
      <ReportTrack m={m} />
      {!counted && (
        <InFlight m={m} text={text} nowMs={nowMs} {...(laneKey !== undefined ? { laneKey } : {})} />
      )}
      <Reds reds={m.reds} foldKey={undefined} />
    </div>
  );
}

/**
 * A child whose unit has landed, still drawn where it ran: its line — the
 * unit it ran under, its verdict word, its label, fraction and tally, and
 * its wall time — where its masthead stood, then its finished track, the
 * rows it ended on, a sentence when it is not green, and its reds. Folded
 * by the children's header, it is the line alone.
 */
function LandedChild({
  child,
  open,
  foldKey,
  laneKey,
}: {
  child: ChildPanel;
  open: boolean;
  foldKey: string | undefined;
  laneKey: string | undefined;
}): React.ReactElement {
  const { model: m, underName: under, wallSecs } = child;
  const key = foldKey !== undefined ? `${foldKey}-child-${m.runId}` : undefined;
  const rowed = m.unit !== "phase" && m.unit !== "test" && m.units.length > 0;
  const lanes = rowed ? settledLanes(m, laneKey) : [];
  return (
    <div
      className="report-panel-child"
      data-slot="report-panel-child"
      data-folded={open ? "false" : "true"}
      data-landed=""
      data-verdict={m.verdict}
      {...(under !== null ? { "data-under": under } : {})}
    >
      <ChildLine m={m} under={under} wallSecs={wallSecs} />
      {open && (
        <>
          <ReportTrack m={m} />
          {m.unit === "phase" && <PhaseSteps units={m.units} nowMs={0} />}
          {lanes.length > 0 && (
            <div className="report-panel-lanes" data-slot="report-panel-lanes">
              {lanes.map((name, i) => (
                <SlotRow key={i} name={name} unit={m.units.find((u) => u.name === name)} />
              ))}
            </div>
          )}
          {m.verdict !== "green" && <Verdict m={m} slot="report-panel-child-verdict" />}
          <Reds reds={m.reds} foldKey={key} />
        </>
      )}
    </div>
  );
}

/** A folded child's one line: unit, verdict word, label, fraction, tally, wall time. */
function ChildLine({
  m,
  under,
  wallSecs,
}: {
  m: ReportPanelModel;
  under: string | null;
  wallSecs: number | null;
}): React.ReactElement {
  return (
    <span className="report-panel-masthead report-panel-child-line">
      {under !== null && <span className="report-panel-child-under">{under}</span>}
      <span className="report-panel-verdict-word">{verdictWord(m)}</span>
      {m.label.length > 0 && <span className="report-panel-label">{m.label}</span>}
      {m.countWords !== null ? (
        <span className="report-panel-fraction" data-slot="report-panel-fraction">
          <span className="report-panel-unit">{m.countWords}</span>
        </span>
      ) : (
        <>
          <Fraction done={m.done} total={m.total} unit={m.unit} />
          <Tally m={m} />
        </>
      )}
      <span className="report-panel-spacer" />
      {wallSecs !== null && <span className="report-panel-child-wall">{formatSecs(wallSecs)}</span>}
    </span>
  );
}

/**
 * Every child of a panel, in parent slot order, drawn while the parent runs
 * and after it finishes, so a child never disappears with its unit and a
 * landed one keeps its height. Once any child has landed a "Finished runs"
 * header stands over them, which folds every landed child to its one line
 * and opens them again; a running child is always open. Open is the
 * default. The user's choice is kept by the call and the run under
 * `laneKey` ({@link setChildrenOpen}), so the running panel, the settled
 * strip and the expanded panel all show the one choice and a fold made
 * while the call ran holds when it returns; it is kept in the card's bag
 * under `foldKey` too, for a reload. The change crosses by height rather
 * than cutting.
 */
function Children({
  items,
  nowMs,
  foldKey,
  laneKey,
}: {
  items: readonly ChildPanel[];
  nowMs: number;
  foldKey: string | undefined;
  laneKey: string | undefined;
}): React.ReactElement | null {
  const stateKey = foldKey !== undefined ? `${foldKey}-children` : undefined;
  const saved = useSavedComponentState<{ open?: boolean }>(stateKey);
  const [local, setLocal] = useState(() => saved?.open !== false);
  const chosen = useSyncExternalStore(subscribeChildrenOpen, () =>
    laneKey !== undefined ? childrenOpenFor(laneKey) : undefined,
  );
  const open = chosen ?? local;
  const setOpen = useCallback(
    (next: boolean) => {
      setLocal(next);
      if (laneKey !== undefined) setChildrenOpen(laneKey, next);
    },
    [laneKey],
  );
  useComponentStatePreservation({ componentStatePreservationKey: stateKey, captureState: () => ({ open }) });
  const listId = useId();
  if (items.length === 0) return null;
  const landedCount = items.filter((c) => c.folded).length;
  const childLanes = (c: ChildPanel) => (laneKey !== undefined ? `${laneKey}-child-${c.model.runId}` : undefined);
  return (
    <div className="report-panel-children" data-slot="report-panel-children">
      {landedCount > 0 && (
        <TugFoldHeader
          open={open}
          onOpenChange={setOpen}
          controls={listId}
          chevron="trailing"
          chevronSize="sm"
          className="report-panel-results-header report-panel-children-header"
          data-slot="report-panel-children-header"
        >
          <FoldTitle label="Finished runs" count={`${landedCount} of ${items.length}`} />
        </TugFoldHeader>
      )}
      <BlockHeightCrossing crossKey={open} grow data-slot="report-panel-children-crossing">
        <div id={listId} className="report-panel-children-list">
          {items.map((c) =>
            c.folded ? (
              <LandedChild key={c.model.runId} child={c} open={open} foldKey={foldKey} laneKey={childLanes(c)} />
            ) : (
              <NestedRun key={c.model.runId} child={c} nowMs={nowMs} laneKey={childLanes(c)} />
            ),
          )}
        </div>
      </BlockHeightCrossing>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The panel
// ---------------------------------------------------------------------------

export interface ReportPanelProps {
  /** The panel's model: one run, with its phase band and its children. */
  m: ReportPanelModel;
  state: ReportPanelState;
  /** The clock the lanes' elapsed reads against (ms). */
  nowMs: number;
  /** Finished: the call's wall time, in seconds. */
  wallSecs?: number;
  /** Finished: the run's own output, folded at the foot. */
  output?: React.ReactNode;
  /** Keys the folds' open state in the card's saved bag. */
  foldKey?: string;
  /**
   * The key the in-flight rows are remembered under, so the run's settled
   * strip draws them where they stood. A finished panel reads its
   * children's rows from it.
   */
  laneKey?: string;
}

/**
 * The masthead: the label, the fraction, the tally, the facts — and, once
 * the run is over, the verdict word in front of them. While the run goes
 * there is no lead: the block's own dot, the count and the track already
 * say it is running, and a ring said it a fourth time. The panel and the
 * strip both open with it.
 */
function Masthead({
  m,
  state,
  wallSecs,
  text,
}: {
  m: ReportPanelModel;
  state: ReportPanelState;
  wallSecs: number | undefined;
  /** Running: the report's line, shown when the run has no rows to show it on. */
  text?: string | undefined;
}): React.ReactElement {
  const facts: React.ReactElement[] = [];
  if (state === "running" && text !== undefined && text.length > 0 && text !== "running") {
    facts.push(<span key="t" className="report-panel-now-text">{text}</span>);
  }
  if (m.jobs !== undefined && m.jobs > 1) facts.push(<span key="j">{m.jobs} jobs</span>);
  const projection = state === "running" ? projectionText(m) : null;
  if (projection !== null) {
    facts.push(
      <span
        key="p"
        className="report-panel-projection"
        title="from the recorded medians, over the job count; an unknown unit is taken at the typical median"
      >
        {projection}
      </span>,
    );
  }
  if (state === "finished" && wallSecs !== undefined) facts.push(<span key="w">wall {formatSecs(wallSecs)}</span>);
  return (
    <div className="report-panel-masthead">
      {state === "finished" && <span className="report-panel-verdict-word">{verdictWord(m)}</span>}
      {m.label.length > 0 && <span className="report-panel-label">{m.label}</span>}
      {m.countWords !== null ? (
        <span className="report-panel-fraction" data-slot="report-panel-fraction">
          <span className="report-panel-unit">{m.countWords}</span>
        </span>
      ) : (
        <>
          <Fraction done={m.done} total={m.total} unit={m.unit} />
          <Tally m={m} />
        </>
      )}
      <span className="report-panel-spacer" />
      {facts.length > 0 && <TugMetaRun parts={facts} />}
    </div>
  );
}

export function ReportPanel({
  m,
  state,
  nowMs,
  wallSecs,
  output,
  foldKey,
  laneKey,
}: ReportPanelProps): React.ReactElement {
  const landed = m.units.filter((u) => u.secs !== undefined);
  const running = state === "running";
  // A test run counts its passes and lists only its reds: it has no in-flight
  // rows, and no passing rows to fold. The masthead's fraction and the band
  // are its progress, and a line it has before it counts (a crate compiling)
  // rides the masthead, where it moves nothing.
  const counted = m.unit === "test";
  const passedFold = m.listed && (running || m.greens.length > 0);
  const reds = <Reds reds={m.reds} foldKey={foldKey} />;
  // The panel opens with the strip's two rows, so a finished block that
  // collapses to its strip keeps them where they were. While the run goes,
  // everything below them holds its place: the in-flight rows never empty,
  // the Passed fold stands from the first report, and reds land at the foot,
  // where arriving moves nothing above, and only the most recent stands open.
  // Once over, the reds lead the body.
  return (
    <div className="report-panel" data-slot="report-panel" data-state={state} data-verdict={m.verdict}>
      <Masthead m={m} state={state} wallSecs={wallSecs} text={counted && m.total === undefined ? m.text : undefined} />
      {m.phases.length > 0 && m.unit !== "phase" && <PhaseSteps units={m.phases} nowMs={nowMs} />}
      <ReportTrack m={m} />

      {!running && <Verdict m={m} />}
      {!running && <Children items={m.children} nowMs={nowMs} foldKey={foldKey} laneKey={laneKey} />}

      {running && !counted && <InFlight m={m} text={m.text} nowMs={nowMs} laneKey={laneKey} />}
      {running && <Children items={m.children} nowMs={nowMs} foldKey={foldKey} laneKey={laneKey} />}
      {!running && m.unit === "phase" && <InFlight m={m} text={undefined} nowMs={nowMs} />}

      {!running && reds}
      {!running && m.recovered.length > 0 && (
        <div className="report-panel-recovered-list" data-slot="report-panel-recovered-list">
          {m.recovered.map((u) => <RecoveredRow key={`${u.index ?? 0}-${u.name}`} unit={u} />)}
        </div>
      )}

      {(passedFold || (state === "finished" && landed.length > 1) || output !== undefined) && m.unit !== "phase" && (
        <TugAccordion
          type="multiple"
          variant="plain"
          density="compact"
          className="report-panel-folds"
          {...(foldKey !== undefined ? { componentStatePreservationKey: foldKey } : {})}
        >
          {passedFold && (
            <TugAccordionItem value="passed" trigger={<FoldTitle label="Passed" count={String(m.greens.length)} />}>
              <div className="report-panel-landed-list">
                {[...m.greens].reverse().map((u) => <LandedRow key={`${u.index ?? 0}-${u.name}`} unit={u} />)}
              </div>
            </TugAccordionItem>
          )}
          {state === "finished" && landed.length > 1 && (
            <TugAccordionItem value="wall" trigger={<FoldTitle label="Wall time" />}>
              <DurationChart units={m.units} />
            </TugAccordionItem>
          )}
          {output !== undefined && (
            <TugAccordionItem value="output" trigger={<FoldTitle label="Output" />}>
              {output}
            </TugAccordionItem>
          )}
        </TugAccordion>
      )}
      {m.unit === "phase" && output !== undefined && (
        <TugAccordion
          type="multiple"
          variant="plain"
          density="compact"
          className="report-panel-folds"
          {...(foldKey !== undefined ? { componentStatePreservationKey: foldKey } : {})}
        >
          <TugAccordionItem value="output" trigger={<FoldTitle label="Output" />}>
            {output}
          </TugAccordionItem>
        </TugAccordion>
      )}
      {running && reds}
    </div>
  );
}

/**
 * The verdict band: the sentence, and on a red the one act that names the
 * reds without a re-run — the command to type, or where the report put them.
 */
function Verdict({
  m,
  slot = "report-panel-verdict",
}: {
  m: ReportPanelModel;
  /** A child's sentence wears its own slot, so the panel's verdict stays the one `report-panel-verdict`. */
  slot?: string;
}): React.ReactElement {
  return (
    <div className="report-panel-verdict" data-slot={slot} data-verdict={m.verdict}>
      {verdictSentence(m)}
      {m.nextAct !== null && (
        <span className="report-panel-next" data-slot="report-panel-next">
          {m.nextAct.startsWith("tugtool ") ? <code>{m.nextAct}</code> : m.nextAct}
        </span>
      )}
    </div>
  );
}

/**
 * The verdict as the word a test runner says: PASS, FAIL, or INCOMPLETE for
 * a run that ended with no red and is not green.
 */
function verdictWord(m: ReportPanelModel): string {
  if (m.verdict === "red") return "FAIL";
  return m.verdict === "incomplete" ? "INCOMPLETE" : "PASS";
}

/**
 * The rows section of a settled run. Closed, it is the in-flight rows as the
 * running panel left them — each a dot in its outcome's colour and a name,
 * with no result text, which a long name leaves no room for — so the settle
 * moves nothing. Open, it is every unit in run order, dot and name, in a
 * list that scrolls past twenty rows. The header that opens it, "All
 * results", stands where the running panel's Passed fold stood. Opening and
 * closing cross by height rather than cutting.
 */
export function ReportResults({
  m,
  lanes,
  foldKey,
  between,
}: {
  m: ReportPanelModel;
  /** The rows the running panel ended on, by unit name. */
  lanes: readonly string[];
  /** Keys the section's open state in the card's saved bag. */
  foldKey?: string;
  /** Drawn between the rows and the header: the run's children, where the running panel drew them. */
  between?: React.ReactNode;
}): React.ReactElement {
  const saved = useSavedComponentState<{ open?: boolean }>(foldKey);
  const [open, setOpen] = useState(() => saved?.open === true);
  useComponentStatePreservation({ componentStatePreservationKey: foldKey, captureState: () => ({ open }) });
  const listId = useId();
  const rows = open
    ? m.units
    : lanes.map((name) => m.units.find((u) => u.name === name)).filter((u): u is RunUnit => u !== undefined);
  return (
    <>
      <BlockHeightCrossing crossKey={open} grow data-slot="report-panel-results-crossing">
        <div
          id={listId}
          className={open ? "report-panel-lanes report-panel-all" : "report-panel-lanes"}
          data-slot={open ? "report-panel-all" : "report-panel-lanes"}
        >
          {rows.map((u, i) => (
            <SlotRow key={`${u.index ?? i}-${u.name}`} name={u.name} unit={u} />
          ))}
        </div>
      </BlockHeightCrossing>
      {between}
      <TugFoldHeader
        open={open}
        onOpenChange={setOpen}
        controls={listId}
        chevron="trailing"
        chevronSize="sm"
        className="report-panel-results-header"
        data-slot="report-panel-results-header"
      >
        <FoldTitle label="All results" count={`${m.units.length} ${unitWord(m.unit, m.units.length)}`} />
      </TugFoldHeader>
    </>
  );
}

/**
 * A finished run for a collapsed block. It is the running panel settled in
 * place: the masthead with the verdict word where the run said nothing and
 * the wall time where the projection was, the completed track, the rows the
 * run ended on ({@link ReportResults}, which opens to every result where the
 * Passed fold stood), a build's phase steps, and the reds at the foot where
 * they landed. So the call's return changes no row the eye was reading and
 * leaves the block as tall as it was; whatever height does go is crossed by
 * the band, not cut. The block's own expand opens the finished panel.
 */
export function ReportStrip({
  m,
  wallSecs,
  foldKey,
  laneKey,
}: {
  m: ReportPanelModel;
  wallSecs?: number;
  /** Keys the earlier-failures fold's open state in the card's saved bag. */
  foldKey?: string;
  /** The key the running panel remembered its rows under. */
  laneKey?: string;
}): React.ReactElement {
  const rowed = m.unit !== "phase" && m.unit !== "test" && m.units.length > 0;
  const children = <Children items={m.children} nowMs={0} foldKey={foldKey} laneKey={laneKey} />;
  return (
    <div
      className="report-panel report-strip"
      data-slot="report-strip"
      data-state="finished"
      data-verdict={m.verdict}
    >
      <Masthead m={m} state="finished" wallSecs={wallSecs} />
      {m.phases.length > 0 && m.unit !== "phase" && <PhaseSteps units={m.phases} nowMs={0} />}
      <ReportTrack m={m} />
      {m.unit === "phase" && <PhaseSteps units={m.units} nowMs={0} />}
      {rowed ? (
        <ReportResults
          m={m}
          lanes={settledLanes(m, laneKey)}
          between={children}
          {...(foldKey !== undefined ? { foldKey: `${foldKey}-results` } : {})}
        />
      ) : (
        children
      )}
      <Reds reds={m.reds} foldKey={foldKey} />
    </div>
  );
}

/**
 * A call's runs as a stack of panels, one per run the model groups, in the
 * order the runs first reported. The call's wall time and its own output go
 * to the last panel, which is where the call ended; each panel's folds are
 * keyed by its run, so two panels never share an open state.
 */
export function ReportPanels({
  entry,
  state,
  nowMs,
  callFailed = false,
  wallSecs,
  output,
  foldKey,
  laneKey,
}: {
  entry: Report;
  state: ReportPanelState;
  nowMs: number;
  /** Finished: whether the call itself failed. */
  callFailed?: boolean;
  wallSecs?: number;
  output?: React.ReactNode;
  foldKey?: string;
  /** Running: the key each panel's in-flight rows are remembered under, with its run appended. */
  laneKey?: string;
}): React.ReactElement {
  const models = reportPanels(entry, state, nowMs, { callFailed });
  return (
    <>
      {models.map((m, i) => {
        const last = i === models.length - 1;
        return (
          <ReportPanel
            key={m.runId}
            m={m}
            state={state}
            nowMs={nowMs}
            {...(last && wallSecs !== undefined ? { wallSecs } : {})}
            {...(last && output !== undefined ? { output } : {})}
            {...(foldKey !== undefined ? { foldKey: `${foldKey}-${m.runId}` } : {})}
            {...(laneKey !== undefined ? { laneKey: `${laneKey}-${m.runId}` } : {})}
          />
        );
      })}
    </>
  );
}

/** A settled call's runs as a stack of strips, as {@link ReportPanels} stacks panels. */
export function ReportStrips({
  entry,
  callFailed = false,
  wallSecs,
  foldKey,
  laneKey,
}: {
  entry: Report;
  callFailed?: boolean;
  wallSecs?: number;
  foldKey?: string;
  /** The key the running panels remembered their rows under, as {@link ReportPanels} took it. */
  laneKey?: string;
}): React.ReactElement {
  const models = reportPanels(entry, "finished", 0, { callFailed });
  return (
    <>
      {models.map((m, i) => (
        <ReportStrip
          key={m.runId}
          m={m}
          {...(i === models.length - 1 && wallSecs !== undefined ? { wallSecs } : {})}
          {...(foldKey !== undefined ? { foldKey: `${foldKey}-${m.runId}` } : {})}
          {...(laneKey !== undefined ? { laneKey: `${laneKey}-${m.runId}` } : {})}
        />
      ))}
    </>
  );
}

/** Whether a call is drawn as report panels rather than the one line: any of its runs names a unit. */
export function isPanelReport(p: Report): boolean {
  return p.runs.some((r) => r.unit !== undefined);
}

export { isRed };
