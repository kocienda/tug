/**
 * A report as a progress figure — pure, so what a figure says of a run is a
 * function of the run and the clock, and testable without a DOM.
 *
 * Every run gets a figure, whether or not it names what it counts. Its shape
 * is read from what the run carries:
 *
 *   - `stages` — a run that counts phases, its rows in order
 *   - `items`  — a run that reports results: a row for every unit, or a tally
 *                when it sends only its reds and counts the rest
 *   - `levels` — loops inside loops, a track for each counter, counted by the
 *                outermost
 *   - `amount` — how much of how much, with no results: a count, bytes, or a
 *                job's download
 *   - `wait`   — a wait that says how long it may take
 *   - `open`   — no total: work, or a wait, whose end nobody has said
 *
 * The rules of what may be claimed are {@link ReportPanelModel}'s and are read
 * from it rather than made again: a unit nobody reported is `unreported`, and
 * only a finished, fully landed run has passed. A run that ended any other way
 * without a red was `stopped`.
 *
 * A figure has one line for what is in hand, so with several units in flight
 * it names one and counts the others. It names the first in run order, which
 * changes only when that one lands. The rest of what the run recorded is in
 * `model`, for the folds beneath the figure.
 *
 * @module lib/report-figure-model
 */

import type {
  TugProgressItemStatus,
  TugProgressItemsTrack,
  TugProgressLevel,
  TugProgressStage,
  TugProgressTrack,
} from "./progress-track";
import {
  formatSecs,
  groupedPanels,
  unitWord,
  type ReportPanelModel,
  type ReportPanelState,
} from "./report-panel-model";
import type { Report, RunLevel, RunUnit, RunUnitStatus } from "./report-store";
import { createNumberFormatter } from "./tug-format";
import { formatBytes } from "./transfer-rate";

/** Whether the work is going, or how it ended, as `TugProgressFigure` takes it. */
export type ReportFigureState = "running" | "passed" | "failed" | "stopped";

/** What `TugProgressFigure` is given to draw one run, and what is behind it. */
export interface ReportFigure {
  runId: string;
  label: string;
  state: ReportFigureState;
  /** How far along it is, in words; empty when the run counts nothing. */
  count: string;
  track: TugProgressTrack;
  /** What is in hand, or how it ended. */
  description: string;
  /** How many failed; 0 when the count already says it. */
  failed: number;
  time: string | undefined;
  /** The runs that ran under this one's units, in the order of those units. */
  children: ReportFigureChild[];
  /** Everything else the run recorded. */
  model: ReportPanelModel;
}

export interface ReportFigureChild {
  figure: ReportFigure;
  /** The unit it ran under, by index and by name. */
  underSlot: number;
  underName: string | null;
}

/** What a run that names no unit is said to count. */
const PLAIN_UNIT = "item";

/** A stage in hand is never drawn whole: that would say it had landed. */
const RUNNING_STAGE_MAX = 0.95;

/** Past this many places a counter's track is a tally: its places are too fine to see. */
const LEVEL_PLACES_MAX = 2000;

const NUMBER = createNumberFormatter({ decimals: 0, grouping: true });

const STATE: Record<ReportPanelModel["verdict"], ReportFigureState> = {
  running: "running",
  green: "passed",
  red: "failed",
  incomplete: "stopped",
};

/** A call's runs as figures, one for each run that ran under no other, in order. */
export function reportFigures(
  entry: Report,
  state: ReportPanelState,
  nowMs: number,
  opts: { callFailed?: boolean; jobCompleted?: boolean } = {},
): ReportFigure[] {
  return groupedPanels(entry.runs, state, nowMs, opts).map((m) => reportFigure(m, nowMs));
}

/** One run's figure, from its panel model. */
export function reportFigure(m: ReportPanelModel, nowMs: number): ReportFigure {
  const said =
    m.unit === "probe" || m.unit === "byte" || m.run.job === true
      ? waitLine(m.text)
      : { line: m.text ?? "", left: null };
  return {
    runId: m.runId,
    label: m.label.length > 0 ? m.label : "progress",
    state: STATE[m.verdict],
    count: countOf(m),
    track: trackOf(m, nowMs),
    description: m.verdict === "running" ? inHand(m, said.line) : howItEnded(m, said.line),
    // Errors are counted by nothing but their reds.
    failed: m.unit === "error" ? 0 : m.counts.red,
    time: timeOf(m, nowMs, said.left),
    children: m.children.map((c) => ({
      figure: reportFigure(c.model, nowMs),
      underSlot: c.underSlot,
      underName: c.underName,
    })),
    model: m,
  };
}

/**
 * The reds in the order they were first seen: those already in `seen` that
 * still stand, then the new ones. A run's rows are in run order, so a unit
 * that fails late but was planned early would otherwise take the first one's
 * place.
 */
export function landingOrder(seen: readonly string[], now: readonly string[]): string[] {
  return [...seen.filter((key) => now.includes(key)), ...now.filter((key) => !seen.includes(key))];
}

// ---------------------------------------------------------------------------
// The track
// ---------------------------------------------------------------------------

function itemStatus(status: RunUnitStatus): TugProgressItemStatus {
  return status === "error" ? "fail" : status;
}

function trackOf(m: ReportPanelModel, nowMs: number): TugProgressTrack {
  const levels = m.run.levels;
  if (levels !== undefined) return { kind: "levels", fill: levelsFill(m, levels), levels: levels.map((l) => levelOf(m, l)) };
  if (m.unit === "phase" && m.units.length > 0) return { kind: "stages", stages: stagesOf(m) };
  if (m.total === undefined || m.total <= 0 || m.unit === "error" || m.unit === "probe") {
    const spent = spentMs(m, nowMs);
    const limit = m.run.limitMs;
    return limit !== undefined && limit > 0 && spent !== undefined
      ? { kind: "wait", fill: Math.min(1, Math.max(0, spent / limit)) }
      : { kind: "open" };
  }
  if (m.unit === "byte" || !reportsResults(m)) {
    return { kind: "amount", fill: Math.min(1, Math.max(m.done / m.total, m.run.furthest ?? 0)) };
  }
  if (m.listed) return { kind: "items", items: m.units.map((u) => itemStatus(u.status)) };
  const failed = Math.min(m.counts.red, m.total);
  // A total that grew takes nothing back: the track stays at its furthest.
  const held = Math.floor((m.run.furthest ?? 0) * m.total) - failed;
  return { kind: "items", total: m.total, passed: Math.min(Math.max(m.counts.pass, held), m.total - failed), failed };
}

/**
 * How much of a nested run is done: each counter's place, and within that place
 * how far the counters inside it are. A counter's new pass takes nothing back,
 * since the one outside it has moved on by as much.
 */
function levelsFill(m: ReportPanelModel, levels: readonly RunLevel[]): number {
  if (m.run.finished === true) return m.total ? m.done / m.total : 0;
  return levels.reduceRight(
    (inside, { n, total }) => (n > 0 && total > 0 ? (n - 1 + inside) / total : 0),
    0,
  );
}

function levelOf(m: ReportPanelModel, level: RunLevel): TugProgressLevel {
  return {
    name: level.name.charAt(0).toUpperCase() + level.name.slice(1),
    description: level.item ?? "",
    track: levelTrack(m, level),
  };
}

/**
 * One counter's places in its present pass. The place in hand when the run ends
 * landed if the run said it finished, and failed if the call did and nothing
 * else was red. A counter that a finished run left early, as a retry that
 * worked does, keeps the places it did not need.
 */
function levelTrack(m: ReportPanelModel, { n, total, failed }: RunLevel): TugProgressItemsTrack {
  const running = m.verdict === "running";
  const finished = m.run.finished === true;
  const inHand: TugProgressItemStatus = finished
    ? "pass"
    : running
      ? "running"
      : m.verdict === "red" && m.counts.red === 0
        ? "fail"
        : "unreported";
  const ahead: TugProgressItemStatus = running || finished ? "pending" : "unreported";
  if (total > LEVEL_PLACES_MAX) {
    const reds = failed.length + (inHand === "fail" && n > 0 ? 1 : 0);
    const landed = finished || inHand === "fail" ? n : Math.max(0, n - 1);
    return { kind: "items", total, passed: Math.max(0, landed - reds), failed: reds };
  }
  const red = new Set(failed);
  return {
    kind: "items",
    items: Array.from({ length: total }, (_, i) => {
      const place = i + 1;
      if (red.has(place)) return "fail";
      return place < n ? "pass" : place === n ? inHand : ahead;
    }),
  };
}

/** `h1, base, run 2`: where every counter is. */
function levelPlaces(levels: readonly RunLevel[]): string {
  return levels.flatMap((l) => l.item ?? []).join(", ");
}

/**
 * Whether a run says how its units went, or only how many are done. One that
 * does sends rows or a count of reds from its first report, so its shape does
 * not change when something fails.
 */
function reportsResults(m: ReportPanelModel): boolean {
  return m.run.units !== undefined || m.run.failures !== undefined;
}

/**
 * The phases, each as wide as its recorded median. A phase with none takes the
 * typical one, and never the time it has just taken: that is known only when
 * it lands, and would move every phase beside it. A phase the run counts and
 * has not named yet holds its place.
 */
function stagesOf(m: ReportPanelModel): TugProgressStage[] {
  const known = m.units.map((u) => u.median).filter((s): s is number => s !== undefined && s > 0);
  const typical = known.length > 0 ? known.reduce((a, b) => a + b, 0) / known.length : 1;
  const stages = m.units.map((u): TugProgressStage => {
    const stage = { name: u.name, weight: u.median || typical, status: itemStatus(u.status) };
    const elapsed = m.lanes.find((l) => l.unit === u)?.elapsedSecs;
    return u.median && elapsed !== undefined
      ? { ...stage, fill: Math.min(RUNNING_STAGE_MAX, elapsed / u.median) }
      : stage;
  });
  for (let i = stages.length; i < (m.total ?? 0); i += 1) {
    stages.push({ name: "", weight: typical, status: "pending" });
  }
  return stages;
}

// ---------------------------------------------------------------------------
// The words
// ---------------------------------------------------------------------------

/** `12 of 28 files`, `28 files`, `412 pages so far`. */
function countOf(m: ReportPanelModel): string {
  const running = m.verdict === "running";
  const soFar = running ? " so far" : "";
  if (m.unit === "error") return m.countWords ?? "";
  if (m.unit === "byte") {
    if (m.total === undefined) return `${formatBytes(m.done)}${soFar}`;
    return m.done >= m.total ? formatBytes(m.done) : `${formatBytes(m.done)} of ${formatBytes(m.total)}`;
  }
  if (m.unit === "percent") return `${NUMBER.format(m.done)}%`;
  if (m.unit === "probe") {
    const tries = `${NUMBER.format(m.done)} ${unitWord("try", m.done)}`;
    return m.verdict === "green" ? `held after ${tries}` : tries;
  }
  const unit = m.run.levels?.[0]?.name ?? m.run.unit ?? PLAIN_UNIT;
  if (m.total === undefined || m.total <= 0) {
    if (m.run.done === undefined && m.units.length === 0) return "";
    if (m.done === 0 && !running) return `no ${unitWord(unit, 0)}`;
    return `${NUMBER.format(m.done)} ${unitWord(unit, m.done)}${soFar}`;
  }
  // A phase the call's end landed is done, though no report said so.
  const done = unit === "phase" ? Math.max(m.done, m.counts.pass) : m.done;
  return done >= m.total
    ? `${NUMBER.format(done)} ${unitWord(unit, done)}`
    : `${NUMBER.format(done)} of ${NUMBER.format(m.total)} ${unitWord(unit, m.total)}`;
}

/** One unit in flight and how many more, else the phase before them, else the run's own line. */
function inHand(m: ReportPanelModel, line: string): string {
  if (m.run.levels !== undefined) return levelPlaces(m.run.levels) || line;
  const [first, ...more] = m.lanes;
  if (first !== undefined) {
    return more.length > 0 ? `${first.unit.name} and ${more.length} more` : first.unit.name;
  }
  return m.phases.find((u) => u.status === "running")?.name ?? line;
}

function firstLine(text: string | undefined): string {
  return text?.trim().split("\n", 1)[0] ?? "";
}

/** `at0339: timed out`. */
function redWords(u: RunUnit): string {
  const why = firstLine(u.title) || firstLine(u.message);
  if (why.length > 0) return `${u.name}: ${why}`;
  return `${u.name} ${u.status === "stalled" ? "stalled" : "failed"}`;
}

function howItEnded(m: ReportPanelModel, line: string): string {
  const waits = m.unit === "probe";
  // A run that reports results left its line at whichever unit landed last,
  // and a size's line is its last rate. Only a bare count wrote its line to
  // be read once it is over.
  // Nested counters stand where they stopped.
  const own =
    m.run.levels !== undefined && m.verdict !== "green"
      ? levelPlaces(m.run.levels)
      : m.unit === "byte" || m.run.job === true || reportsResults(m)
        ? ""
        : line;
  switch (m.verdict) {
    case "green": {
      if (waits) return line || "The condition held";
      const parts = [own || "Finished"];
      if (m.recovered.length > 0) parts.push(`${m.recovered.length} recovered`);
      if (m.counts.skipped > 0) parts.push(`${m.counts.skipped} skipped`);
      return parts.join(" · ");
    }
    case "red": {
      const red = m.reds[0];
      if (red !== undefined) return redWords(red);
      if (waits) return line ? `Did not hold: ${line}` : "Did not hold";
      if (m.unit === "byte" && m.run.job !== true) return "Ended before it finished";
      // Reds that came with no rows: the line is all that says which.
      if (m.counts.red > 0) return line || "The command failed";
      return own ? `Failed at ${own}` : "The command failed";
    }
    default: {
      if (waits) return "Stopped before it held";
      // A job that did not fail may have gone on to print past its bar.
      if (m.run.job === true) return "The job ended at this reading";
      if (m.counts.unreported > 0) return `${m.counts.unreported} never reported`;
      if (m.counts.pending > 0) return `${m.counts.pending} never started`;
      if (m.total !== undefined && m.done < m.total) {
        return own ? `Stopped at ${own}` : "Stopped before the end";
      }
      return "The run did not say it finished";
    }
  }
}

/** From the run's first report, to now and then to its last. */
function spentMs(m: ReportPanelModel, nowMs: number): number | undefined {
  const from = m.run.firstAtMs;
  const to = m.verdict === "running" ? nowMs : m.run.reportAtMs;
  return from === undefined || to === undefined ? undefined : to - from;
}

/** `2m 05s`, or `2m 05s · ~40s left` while it runs. */
function timeOf(m: ReportPanelModel, nowMs: number, left: string | null): string | undefined {
  const ms = spentMs(m, nowMs);
  if (ms === undefined) return undefined;
  const spent = formatSecs(ms / 1000);
  if (m.verdict !== "running") return spent;
  const remaining = m.projectionSecs !== null ? `~${formatSecs(m.projectionSecs)} left` : left;
  return remaining !== null ? `${spent} · ${remaining}` : spent;
}

const WAITED = /^(waiting|held after) \d/;
const SIZE = /^[\d.]+ [kKMGT]?B( of [\d.]+ [kKMGT]?B)?$/;
const TIME_LEFT = /^~\d.* left$/;

/**
 * What `tugtool report wait` said, less what the figure says elsewhere: its
 * line opens with the time waited, and a watched size follows with the size
 * and ends with the time left. What remains is the probe's own last word.
 */
function waitLine(text: string | undefined): { line: string; left: string | null } {
  const parts = (text ?? "").split(" · ");
  return {
    line: parts
      .filter((part, i) => !(i === 0 && WAITED.test(part)) && !SIZE.test(part) && !TIME_LEFT.test(part))
      .join(" · "),
    left: parts.find((part) => TIME_LEFT.test(part)) ?? null,
  };
}
