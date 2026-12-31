/**
 * A call's report as rows and a foot — pure, so what is said of a run is a
 * function of the run and the clock, and testable without a DOM.
 *
 * {@link reportTable} is the one reading of a {@link Report}. Every place that
 * draws a run takes its rows from it and chooses only how much of them to show.
 *
 * **What kind of run it is** comes off the wire. {@link readRun} is the one
 * function that looks at the word a run counts in: for the noun's own sake (a
 * byte is written as a size), and, for a run recorded before reporters said
 * their shape, to work the shape out.
 *
 * **What a row may claim.** A unit its run ended without hearing from is
 * `unreported`, never guessed into a pass or a fail by the call's exit status.
 * A run has passed only when it said it finished, its call did not fail,
 * nothing is red and every unit landed; one that ended any other way without a
 * red was `stopped`. Two kinds of run end without saying so. Stages end with
 * their call, so the stage in hand then takes the call's own outcome. A job's
 * download is over when its last reading was the whole of it, or, where nobody
 * said how much there was, when its job completed.
 *
 * **When a run is over.** With its call, or when it says so: a run that
 * finished has its verdict, its last count and a stopped clock while the rest
 * of the call goes on.
 *
 * **Runs beside runs.** A run under another's unit is that row's child, with a
 * verdict of its own. A run of phases beside a counting run is one row with it,
 * and the row counts what a press on it lists: the units, where the run lists
 * them, else the phases.
 *
 * @module lib/report-model
 */

import type {
  TugProgressItemStatus,
  TugProgressItemsTrack,
  TugProgressLevel,
  TugProgressStage,
  TugProgressTrack,
} from "./progress-track";
import type { Report, Run, RunLevel, RunUnit, RunUnitStatus } from "./report-store";
import type { RunShape } from "./run-shape";
import { createNumberFormatter } from "./tug-format";
import { formatBytes } from "./transfer-rate";

/** Whether the call's command still runs. */
export type ReportCallState = "running" | "finished";

/** Whether a run is going, or how it ended. */
export type ReportRowState = "running" | "passed" | "failed" | "stopped";

/** What the call's end says of its runs. */
export interface ReportCallEnd {
  callFailed?: boolean;
  /** Whether the call's background job is known to have completed. */
  jobCompleted?: boolean;
}

/** One run, as its row says it and as a press on the row opens it. */
export interface ReportRow {
  runId: string;
  /** Its identity: the run of the row that reported first, which a partner joining it does not change. */
  key: string;
  /** The run itself, as it was reported. */
  run: Run;
  label: string;
  state: ReportRowState;
  /** How far along it is, in words; empty when the run counts nothing. */
  count: string;
  /** How many failed; 0 when the count already says it. */
  failed: number;
  track: TugProgressTrack;
  /** What is in hand, or how it ended. */
  description: string;
  /** The time taken; absent when nobody knows when it began. */
  spent: string | undefined;
  /** `~31s left`, while it runs and something says so. */
  left: string | undefined;
  /** The phases that ran beside its units, in order. */
  phases: RunUnit[];
  /** The units it sent, in run order, with a finished run's leftovers resolved. */
  units: RunUnit[];
  /** Whether those are all of them: a test run sends its reds and counts the rest. */
  listed: boolean;
  /**
   * What a press on the row opens: the phases, then the units of a run that
   * lists them. A run whose every row is a red lists nothing here, since each
   * is a row already. So a run may stop listing, and what stood open for it
   * must be kept open by what drew it.
   */
  results: RunUnit[];
  reds: RunUnit[];
  /** How many units are red, which a run that sends only some may put past `reds`. */
  redCount: number;
  /**
   * Green units with a history line. A reporter adds one to a green only when
   * the record had it red, so each is a recovery: a flake, or a fix.
   */
  recovered: RunUnit[];
  /** How an ended run went, in a sentence that names what it counts. */
  verdict: string;
  /** The usual time in all, when every unit has a recorded one. */
  usualSecs: number | undefined;
  /** A failed run's next act: the command, or the place, that names its reds. */
  nextAct: string | null;
  /** The runs that ran under this one's units, in the order of those units. */
  children: ReportChildRow[];
}

export interface ReportChildRow {
  row: ReportRow;
  /** The parent's unit it ran under, by name. */
  underName: string | null;
}

/** A call's report: a row for each run that ran under no other, and one line for them all. */
export interface ReportTable {
  rows: ReportRow[];
  foot: string;
}

export function reportTable(
  entry: Pick<Report, "runs">,
  state: ReportCallState,
  nowMs: number,
  end: ReportCallEnd = {},
): ReportTable {
  const rows = reportRows(entry, state, nowMs, end);
  return { rows, foot: footOf(rows) };
}

// ---------------------------------------------------------------------------
// What a run is
// ---------------------------------------------------------------------------

/** What a run's count is written as. */
type Measure = "units" | "errors" | "bytes" | "percent" | "tries";

interface Reading {
  shape: RunShape;
  measure: Measure;
  /** Whether it is over when a condition holds, however far its count had got. */
  waits: boolean;
  /** Its own latest line, less what the row says elsewhere. */
  line: string;
  /** The time left, as the reporter gave it. */
  left: string | undefined;
  /** Where its failures are named without running it again. */
  record: string | null;
}

/**
 * What kind of run this is and how to write its numbers. The one place that
 * compares the word a run counts in against another.
 */
function readRun(run: Run): Reading {
  const { unit } = run;
  const job = run.job === true;
  const waits =
    !job && (run.shape === undefined ? unit === "probe" || unit === "byte" : run.shape === "wait" || run.wait !== undefined);
  const shape = run.shape ?? shapeUnsaid(unit);
  const measure: Measure =
    unit === "byte"
      ? "bytes"
      : unit === "percent"
        ? "percent"
        : unit === "error"
          ? "errors"
          : shape === "wait"
            ? "tries"
            : "units";
  const record =
    run.label === "app-test"
      ? "see the Failures section"
      : unit === "test" || unit === "file"
        ? "tugtool test last --failures"
        : null;
  return { shape, measure, waits, record, ...lineOf() };

  /** The shape of a run whose reporter is older than the word, from what it carries. */
  function shapeUnsaid(counts: string | undefined): RunShape {
    if (run.levels !== undefined) return "levels";
    if (counts === "phase" && (run.units?.length ?? 0) > 0) return "stages";
    if (counts === "probe") return "wait";
    if (run.total === undefined || run.total <= 0 || counts === "error") {
      return counts === "byte" && run.limitMs !== undefined ? "wait" : "open";
    }
    const results = run.units !== undefined || run.failures !== undefined;
    return results && counts !== "byte" ? "items" : "amount";
  }

  function lineOf(): Pick<Reading, "line" | "left"> {
    const left = (ms: number | undefined) => (ms === undefined ? undefined : `~${formatSecs(ms / 1000)} left`);
    if (run.wait !== undefined) return { line: run.wait.said ?? "", left: left(run.wait.leftMs) };
    if (waits && run.shape === undefined) return waitLine(run.text);
    return { line: run.text ?? "", left: left(run.leftMs) };
  }
}

const WAITED = /^(waiting|held after) \d/;
const SIZE = /^[\d.]+ [kKMGT]?B( of [\d.]+ [kKMGT]?B)?$/;
const TIME_LEFT = /^~\d.* left$/;

/**
 * What a wait older than its fields said, less what its row says elsewhere: the
 * sentence opens with the time waited, and a watched size follows with the size
 * and ends with the time left. What remains is the probe's own last word.
 */
function waitLine(text: string | undefined): Pick<Reading, "line" | "left"> {
  const parts = (text ?? "").split(" · ");
  return {
    line: parts
      .filter((part, i) => !(i === 0 && WAITED.test(part)) && !SIZE.test(part) && !TIME_LEFT.test(part))
      .join(" · "),
    left: parts.find((part) => TIME_LEFT.test(part)),
  };
}

// ---------------------------------------------------------------------------
// Which runs are one row, and which are under another
// ---------------------------------------------------------------------------

/** A run and the run of phases that shares its row. */
interface RunGroup {
  run: Run;
  phased?: Run;
}

/**
 * Runs that share one parent (or none), in list order, as rows: a run of phases
 * is one row with the counting run under another label beside it, the one after
 * it first, a build before its files, else the one before. A wait is never that
 * partner: it has no units for phases to precede, and its row would hide them.
 * Nor is a job's download, nor a run that names nothing it counts.
 */
function groupRuns(runs: readonly Run[]): RunGroup[] {
  const isPhased = (run: Run): boolean => readRun(run).shape === "stages";
  const pairs = (phased: Run, other: Run | undefined): other is Run =>
    other !== undefined &&
    other.unit !== undefined &&
    !isPhased(other) &&
    !readRun(other).waits &&
    other.job !== true &&
    other.label !== phased.label;
  const groups: RunGroup[] = [];
  const phasedFor = new Map<number, Run>();
  runs.forEach((run, i) => {
    if (!isPhased(run)) {
      const phased = phasedFor.get(i);
      groups.push(phased !== undefined ? { run, phased } : { run });
      return;
    }
    const prev = groups[groups.length - 1];
    if (pairs(run, runs[i + 1])) phasedFor.set(i + 1, run);
    else if (prev !== undefined && prev.phased === undefined && prev.run === runs[i - 1] && pairs(run, prev.run)) {
      prev.phased = run;
    } else groups.push({ run });
  });
  return groups;
}

/**
 * The rows of a call, in the order its runs first reported. A run whose parent
 * is not in the list is a row of its own.
 *
 * The call's outcome is the last row's alone: the call ended there, so its exit
 * status speaks for that run. An earlier run ended before it, and its verdict is
 * its own units' and its own word that it finished, as a child's is. The last row
 * keeps its verdict too when it had passed while the call went on and another row
 * is red: runs side by side end in any order, and the red one failed the call.
 */
function reportRows(
  { runs }: Pick<Report, "runs">,
  state: ReportCallState,
  nowMs: number,
  end: ReportCallEnd,
): ReportRow[] {
  const ids = new Set(runs.map((run) => run.runId));
  const groups = groupRuns(runs.filter((run) => run.under === undefined || !ids.has(run.under.runId)));
  const jobCompleted = end.jobCompleted === true;
  const rows = groups.map((group) => rowOf(group, state, nowMs, runs, { jobCompleted }));
  const last = groups[groups.length - 1];
  if (end.callFailed !== true || last === undefined) return rows;
  const explained =
    rows.slice(0, -1).some((row) => row.state === "failed") &&
    rowOf(last, "running", nowMs, runs, {}).state === "passed";
  return explained ? rows : [...rows.slice(0, -1), rowOf(last, state, nowMs, runs, { callFailed: true, jobCompleted })];
}

/** The rows of the runs under `parent`, in the order of the units they ran under. */
function childRows(
  parent: Run,
  units: readonly RunUnit[],
  over: boolean,
  nowMs: number,
  runs: readonly Run[],
): ReportChildRow[] {
  const bySlot = new Map<number, Run[]>();
  for (const run of runs) {
    if (run.under?.runId !== parent.runId) continue;
    const { slot } = run.under;
    bySlot.set(slot, [...(bySlot.get(slot) ?? []), run]);
  }
  return [...bySlot]
    .sort(([a], [b]) => a - b)
    .flatMap(([slot, mine]) => {
      const under = units.find((u) => u.index === slot);
      const ended = over || (under !== undefined && hasLanded(under));
      return groupRuns(mine).map((group) => ({
        row: rowOf(group, ended ? "finished" : "running", nowMs, runs, {}),
        underName: under?.name ?? null,
      }));
    });
}

// ---------------------------------------------------------------------------
// One row
// ---------------------------------------------------------------------------

/** What a run that names no unit is said to count. */
const PLAIN_UNIT = "item";

/** What the row's words and track are made from. */
interface Facts {
  run: Run;
  reading: Reading;
  state: ReportRowState;
  units: readonly RunUnit[];
  /** The phases beside the units, and whether the row counts them in the units' place. */
  phases: readonly RunUnit[];
  countsPhases: boolean;
  done: number;
  total: number | undefined;
  redCount: number;
  passed: number;
  listed: boolean;
  nowMs: number;
}

function rowOf(
  { run, phased }: RunGroup,
  call: ReportCallState,
  nowMs: number,
  runs: readonly Run[],
  end: ReportCallEnd,
): ReportRow {
  const reading = readRun(run);
  const staged = reading.shape === "stages";
  const { total } = run;
  const sent = inOrder(run.units);
  // Nested counters send their reds alone, however many there are.
  const listed = run.levels === undefined && sent.length > 0 && sent.length === total;
  const countsPhases = phased !== undefined && !listed;

  // Phases a row counts are its own work, so it is not over before they are.
  const phasesOver =
    !countsPhases || call === "finished" || phased.finished === true || (phased.units ?? []).every(hasLanded);
  const over = call === "finished" || (run.finished === true && phasesOver);
  const callFailed = end.callFailed === true;

  const units = !over ? sent : sent.map((u) => (staged ? endStage(u, callFailed) : endUnit(u)));
  // The first listed unit to start ends the phase before it.
  const begun = listed && units.some((u) => u.status !== "pending");
  const phases = inOrder(phased?.units).map((u) => (begun || over ? endStage(u, callFailed && !begun) : u));

  const reds = units.filter((u) => isRed(u.status));
  const phaseReds = phases.filter((u) => isRed(u.status));
  // The reporter's own number where it gave one: a test run sends only its first reds.
  const unitReds = Math.max(reds.length, run.failures ?? 0);
  const redCount = (countsPhases && phaseReds.length) || unitReds || phaseReds.length;
  const greens = units.filter((u) => u.status === "pass");
  const recovered = greens.filter((u) => u.history !== undefined);
  const done = run.done ?? units.filter(hasLanded).length;
  // A job's download is no wait: it is whole or it is not.
  const landed = staged
    ? units.every((u) => u.status !== "pending")
    : reading.waits || (listed ? units.every(hasLanded) : total === undefined || done >= total);
  const ended = run.job === true ? total !== undefined || end.jobCompleted === true : run.finished === true || staged;
  const state: ReportRowState = !over
    ? "running"
    : redCount > 0 || callFailed
      ? "failed"
      : ended && landed
        ? "passed"
        : "stopped";

  const facts: Facts = {
    run,
    reading,
    state,
    units,
    phases,
    countsPhases,
    done,
    total,
    redCount: unitReds,
    passed: listed ? greens.length : Math.max(0, done - unitReds),
    listed,
    nowMs,
  };
  const medians = units.map((u) => u.median);
  const allMedians = medians.length > 0 && medians.every((s) => s !== undefined);
  const spentMs = spentOf(countsPhases ? [phased, run] : [run], state, nowMs);
  return {
    runId: run.runId,
    key: phased !== undefined && runs.indexOf(phased) < runs.indexOf(run) ? phased.runId : run.runId,
    run,
    label: run.label !== undefined && run.label.length > 0 ? run.label : "progress",
    state,
    count: countsPhases ? phasesCount(phases, "/") : countOf(facts, "/"),
    // Errors are counted by nothing but their reds.
    failed: reading.measure === "errors" ? 0 : redCount,
    track: countsPhases ? { kind: "stages", stages: stagesOf(phases, phases.length, nowMs) } : trackOf(facts, spentMs),
    description: state === "running" ? inHand(facts) : howItEnded(facts),
    spent: spentMs === undefined ? undefined : formatSecs(spentMs / 1000),
    left: state === "running" ? (projectedLeft(facts) ?? reading.left) : undefined,
    phases,
    units,
    listed,
    results: [...phases, ...(listed && units.some((u) => !isRed(u.status)) ? units : [])],
    // A phase that failed as its own checks did is named by those.
    reds: reds.length > 0 ? reds : phaseReds,
    redCount,
    recovered,
    verdict: verdictOf(facts, recovered.length),
    usualSecs: listed && allMedians ? sum(medians) / Math.max(1, run.jobs ?? 1) : undefined,
    nextAct: state === "failed" ? reading.record : null,
    children: childRows(run, units, over, nowMs, runs),
  };
}

const inOrder = (units: readonly RunUnit[] | undefined): RunUnit[] =>
  [...(units ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));

const sum = (ns: readonly (number | undefined)[]): number => ns.reduce<number>((a, b) => a + (b ?? 0), 0);

/** A unit whose status is a red. */
function isRed(status: RunUnitStatus): boolean {
  return status === "fail" || status === "error" || status === "stalled";
}

/** Whether a unit reported how it ended. */
function hasLanded(u: RunUnit): boolean {
  return u.status !== "pending" && u.status !== "running" && u.status !== "unreported";
}

/** A stage in hand when its run ended did as the call did. One not begun never was. */
function endStage(u: RunUnit, callFailed: boolean): RunUnit {
  return u.status === "running" ? { ...u, status: callFailed ? "fail" : "pass" } : u;
}

/** A unit still to land when its run ended never reported. */
function endUnit(u: RunUnit): RunUnit {
  return u.status === "pending" || u.status === "running" ? { ...u, status: "unreported" } : u;
}

/**
 * From the first report, to now and then to the last. A wait says how long it
 * had waited, which began before its first probe came back.
 */
function spentOf(runs: readonly Run[], state: ReportRowState, nowMs: number): number | undefined {
  const [only] = runs;
  if (runs.length === 1 && only.wait !== undefined && only.reportAtMs !== undefined) {
    return only.wait.elapsedMs + (state === "running" ? Math.max(0, nowMs - only.reportAtMs) : 0);
  }
  const began = runs.flatMap((run) => run.firstAtMs ?? []);
  const last = state === "running" ? [nowMs] : runs.flatMap((run) => run.reportAtMs ?? []);
  return began.length === 0 || last.length === 0 ? undefined : Math.max(...last) - Math.min(...began);
}

/** How long a unit in flight has run, in seconds. */
const elapsedOf = (u: RunUnit, nowMs: number): number =>
  u.startedAtMs === undefined ? 0 : Math.max(0, (nowMs - u.startedAtMs) / 1000);

/**
 * What the recorded medians leave to do, shared among the units that run at
 * once. A unit no median knows is taken at the typical one.
 */
function projectedLeft({ run, units, listed, nowMs }: Facts): string | undefined {
  const known = units.flatMap((u) => u.median ?? []);
  if (!listed || known.length === 0) return undefined;
  const typical = sum(known) / known.length;
  const left = units.map((u) => {
    if (u.status === "pending") return u.median ?? typical;
    return u.status === "running" ? Math.max(0, (u.median ?? typical) - elapsedOf(u, nowMs)) : 0;
  });
  return `~${formatSecs(sum(left) / Math.max(1, run.jobs ?? 1))} left`;
}

// ---------------------------------------------------------------------------
// The track
// ---------------------------------------------------------------------------

/** A stage in hand is never drawn whole: that would say it had landed. */
const RUNNING_STAGE_MAX = 0.95;

/** Past this many places a counter's track is a tally: its places are too fine to see. */
const LEVEL_PLACES_MAX = 2000;

const share = (fraction: number): number => Math.min(1, Math.max(0, fraction));

const itemStatus = (status: RunUnitStatus): TugProgressItemStatus => (status === "error" ? "fail" : status);

/** The run's shape, drawn. One that lacks what its shape is drawn from is open. */
function trackOf(facts: Facts, spentMs: number | undefined): TugProgressTrack {
  const { run, reading, units, done, total, redCount, passed, listed, nowMs } = facts;
  const open: TugProgressTrack = { kind: "open" };
  switch (reading.shape) {
    case "levels": {
      const { levels } = run;
      if (levels === undefined) return open;
      return { kind: "levels", fill: levelsFill(facts, levels), levels: levels.map((level) => levelOf(facts, level)) };
    }
    case "stages":
      return units.length === 0 ? open : { kind: "stages", stages: stagesOf(units, total ?? 0, nowMs) };
    case "wait":
      return run.limitMs !== undefined && run.limitMs > 0 && spentMs !== undefined
        ? { kind: "wait", fill: share(spentMs / run.limitMs) }
        : open;
    case "amount":
      return total === undefined || total <= 0
        ? open
        : { kind: "amount", fill: share(Math.max(done / total, run.furthest ?? 0)) };
    case "items": {
      if (total === undefined || total <= 0) return open;
      if (listed) return { kind: "items", items: units.map((u) => itemStatus(u.status)) };
      const failed = Math.min(redCount, total);
      // A total that grew takes nothing back: the track stays at its furthest.
      const held = Math.floor((run.furthest ?? 0) * total) - failed;
      return { kind: "items", total, passed: Math.min(Math.max(passed, held), total - failed), failed };
    }
    case "open":
      return open;
  }
}

/**
 * The stages, each as wide as its recorded median. A stage with none takes the
 * typical one, and never the time it has just taken: that is known only when it
 * lands, and would move every stage beside it. A stage the run counts and has
 * not named yet holds its place.
 */
function stagesOf(units: readonly RunUnit[], total: number, nowMs: number): TugProgressStage[] {
  const known = units.map((u) => u.median).filter((s): s is number => s !== undefined && s > 0);
  const typical = known.length > 0 ? sum(known) / known.length : 1;
  const stages = units.map((u): TugProgressStage => {
    const stage = { name: u.name, weight: u.median || typical, status: itemStatus(u.status) };
    return u.median && u.status === "running"
      ? { ...stage, fill: Math.min(RUNNING_STAGE_MAX, elapsedOf(u, nowMs) / u.median) }
      : stage;
  });
  while (stages.length < total) stages.push({ name: "", weight: typical, status: "pending" });
  return stages;
}

/**
 * How much of a nested run is done: each counter's place, and within that place
 * how far the counters inside it are. A counter's new pass takes nothing back,
 * since the one outside it has moved on by as much.
 */
function levelsFill({ run, done, total }: Facts, levels: readonly RunLevel[]): number {
  if (run.finished === true) return total ? done / total : 0;
  return levels.reduceRight((inside, { n, total: of }) => (n > 0 && of > 0 ? (n - 1 + inside) / of : 0), 0);
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

function levelOf(facts: Facts, level: RunLevel): TugProgressLevel {
  return { name: capital(level.name), description: level.item ?? "", track: levelTrack(facts, level) };
}

/**
 * One counter's places in its present pass. The place in hand when the run ends
 * landed if the run said it finished, and failed if the call did and nothing
 * else was red. A counter that a finished run left early, as a retry that
 * worked does, keeps the places it did not need.
 */
function levelTrack({ run, state, redCount }: Facts, { n, total, failed }: RunLevel): TugProgressItemsTrack {
  const running = state === "running";
  const finished = run.finished === true;
  const now: TugProgressItemStatus = finished
    ? "pass"
    : running
      ? "running"
      : state === "failed" && redCount === 0
        ? "fail"
        : "unreported";
  const ahead: TugProgressItemStatus = running || finished ? "pending" : "unreported";
  if (total > LEVEL_PLACES_MAX) {
    const reds = failed.length + (now === "fail" && n > 0 ? 1 : 0);
    const landed = finished || now === "fail" ? n : Math.max(0, n - 1);
    return { kind: "items", total, passed: Math.max(0, landed - reds), failed: reds };
  }
  const red = new Set(failed);
  return {
    kind: "items",
    items: Array.from({ length: total }, (_, i) => {
      const place = i + 1;
      if (red.has(place)) return "fail";
      return place < n ? "pass" : place === n ? now : ahead;
    }),
  };
}

// ---------------------------------------------------------------------------
// The words
// ---------------------------------------------------------------------------

const NUMBER = createNumberFormatter({ decimals: 0, grouping: true });

/** The plural a count reads: `25 files`, `1 test`, `6 passes`, `2 tries`. */
export function unitWord(unit: string, n: number): string {
  if (n === 1) return unit;
  if (/[^aeiou]y$/.test(unit)) return `${unit.slice(0, -1)}ies`;
  return /(ss|x|ch|sh)$/.test(unit) ? `${unit}es` : `${unit}s`;
}

/** `5s`, `2m 05s`. */
export function formatSecs(s: number): string {
  const whole = Math.max(0, Math.round(s));
  if (whole < 60) return `${whole}s`;
  return `${Math.floor(whole / 60)}m ${String(whole % 60).padStart(2, "0")}s`;
}

/** `1,204 tests`. */
const counted = (n: number, unit: string): string => `${NUMBER.format(n)} ${unitWord(unit, n)}`;

/** What stands between a part and its whole: a row's count has a slash, and a sentence has a word. */
type Between = "/" | " of ";

/** `12 of 28 files` or `12/28 files`, and `28 files` once they are all done. */
const fraction = (done: number, total: number, unit: string, between: Between = " of "): string =>
  done >= total ? counted(done, unit) : `${NUMBER.format(done)}${between}${counted(total, unit)}`;

const phasesCount = (phases: readonly RunUnit[], between: Between): string =>
  fraction(phases.filter(hasLanded).length, phases.length, "phase", between);

/** The noun a run counts in. */
const nounOf = (run: Run): string => run.levels?.[0]?.name ?? run.unit ?? PLAIN_UNIT;

/** `12/28 files`, `28 files`, `412 pages`, `408 MB/1.0 GB`; in a sentence, `12 of 28 files`. */
function countOf(facts: Facts, between: Between = " of "): string {
  const { run, reading, state, units, done, total, redCount } = facts;
  const running = state === "running";
  const noun = nounOf(run);
  switch (reading.measure) {
    case "errors":
      return redCount > 0 ? counted(redCount, noun) : `no ${unitWord(noun, 0)}${running ? " yet" : ""}`;
    case "bytes":
      return total === undefined || done >= total ? formatBytes(done) : `${formatBytes(done)}${between}${formatBytes(total)}`;
    case "percent":
      return `${NUMBER.format(done)}%`;
    case "tries": {
      const tries = counted(done, "try");
      return state === "passed" ? `held after ${tries}` : tries;
    }
    case "units":
      break;
  }
  if (total === undefined || total <= 0) {
    if (run.done === undefined && units.length === 0) return "";
    return done === 0 && !running ? `no ${unitWord(noun, 0)}` : counted(done, noun);
  }
  // A stage the call's end landed is done, though no report said so.
  const landed = reading.shape === "stages" ? Math.max(done, units.filter(hasLanded).length) : done;
  return fraction(landed, total, noun, between);
}

/** `h1, base, run 2`: where every counter is. */
const levelPlaces = (levels: readonly RunLevel[]): string => levels.flatMap((l) => l.item ?? []).join(", ");

/** One unit in flight and how many more, else the phase in hand, else the run's own line. */
function inHand(facts: Facts): string {
  const { run, reading, units, phases, countsPhases } = facts;
  if (run.levels !== undefined) return levelPlaces(run.levels) || reading.line;
  const phase = phases.find((u) => u.status === "running")?.name;
  if (countsPhases) {
    if (phase !== undefined) return phase;
    // The row counts phases, and they are done: how far the run beside them is.
    return [countOf(facts), reading.line].filter((part) => part.length > 0).join(" · ");
  }
  const [first, ...more] = units.filter((u) => u.status === "running");
  if (first === undefined) return phase ?? reading.line;
  return more.length > 0 ? `${first.name} and ${more.length} more` : first.name;
}

const firstLine = (text: string | undefined): string => text?.trim().split("\n", 1)[0] ?? "";

/** `at0339: timed out`. */
function redWords(u: RunUnit): string {
  const why = firstLine(u.title) || firstLine(u.message);
  if (why.length > 0) return `${u.name}: ${why}`;
  return `${u.name} ${u.status === "stalled" ? "stalled" : "failed"}`;
}

/** Whether a run says how its units went, or only how many are done. */
const reportsResults = (run: Run): boolean => run.units !== undefined || run.failures !== undefined;

/**
 * The line a run left to be read once it was over. One that reports results
 * left its line at whichever unit landed last, and a size's is its last rate:
 * only a bare count wrote its line to be kept. Nested counters stand where they
 * stopped.
 */
function ownLine({ run, reading, state }: Facts): string {
  if (run.levels !== undefined && state !== "passed") return levelPlaces(run.levels);
  return reading.measure === "bytes" || run.job === true || reportsResults(run) ? "" : reading.line;
}

function howItEnded(facts: Facts): string {
  const { run, reading, state, units, phases, done, total, redCount } = facts;
  const { line } = reading;
  const own = ownLine(facts);
  const tries = reading.measure === "tries";
  const how = (status: RunUnitStatus): number => units.filter((u) => u.status === status).length;
  switch (state) {
    case "running":
      return inHand(facts);
    case "passed": {
      if (tries) return line || "The condition held";
      const parts = [own || "Finished"];
      const recovered = units.filter((u) => u.status === "pass" && u.history !== undefined).length;
      if (recovered > 0) parts.push(`${recovered} recovered`);
      if (how("skipped") > 0) parts.push(`${how("skipped")} skipped`);
      return parts.join(" · ");
    }
    case "failed": {
      const red = units.find((u) => isRed(u.status)) ?? phases.find((u) => isRed(u.status));
      if (red !== undefined) return redWords(red);
      if (tries) return line ? `Did not hold: ${line}` : "Did not hold";
      if (reading.measure === "bytes" && run.job !== true) return "Ended before it finished";
      // Reds that came with no rows: the line is all that says which.
      if (redCount > 0) return line || "The command failed";
      return own ? `Failed at ${own}` : "The command failed";
    }
    case "stopped": {
      if (tries) return "Stopped before it held";
      // A job that did not fail may have gone on to print past its bar.
      if (run.job === true) return "The job ended at this reading";
      if (how("unreported") > 0) return `${how("unreported")} never reported`;
      if (how("pending") > 0) return `${how("pending")} never started`;
      if (total !== undefined && done < total) return own ? `Stopped at ${own}` : "Stopped before the end";
      return "The run did not say it finished";
    }
  }
}

/**
 * How an ended run went, in one sentence: `2 of 25 files failed, 1 stalled ·
 * 1 skipped`, `25 files passed`. One that stopped says what is missing, `3 of 5
 * files reported · 2 never reported`, and a red one says what never reported.
 */
function verdictOf(facts: Facts, recovered: number): string {
  const { run, reading, state, units, done, listed, redCount, passed } = facts;
  if (state === "running") return "";
  const noun = nounOf(run);
  const total = facts.total ?? done;
  const how = (status: RunUnitStatus): number => units.filter((u) => u.status === status).length;
  if (reading.measure === "tries") {
    return state === "passed" ? countOf(facts) : `did not hold after ${countOf(facts)}`;
  }
  if (reading.waits) return `${state === "passed" ? "held" : "did not hold"} at ${countOf(facts)}`;
  if (reading.measure !== "units" || (done === 0 && total === 0 && redCount === 0)) return countOf(facts);
  const never = how("unreported");
  if (state === "stopped") {
    if (never > 0) return `${fraction(units.filter(hasLanded).length, total, noun)} reported · ${never} never reported`;
    if (!listed && done < total) return `${fraction(done, total, noun)} reported`;
    return "the run did not say it finished";
  }
  const parts: string[] = [];
  if (redCount > 0) {
    const stalled = how("stalled");
    const failed = redCount - stalled;
    const of = `of ${counted(total, noun)}`;
    parts.push(failed > 0 ? `${NUMBER.format(failed)} ${of} failed${stalled > 0 ? `, ${stalled} stalled` : ""}` : `${stalled} ${of} stalled`);
  } else {
    parts.push(`${counted(passed, noun)} passed`);
  }
  if (recovered > 0) parts.push(`${recovered} recovered`);
  if (how("skipped") > 0) parts.push(`${how("skipped")} skipped`);
  if (never > 0) parts.push(`${never} never reported`);
  return parts.join(" · ");
}

// ---------------------------------------------------------------------------
// The foot
// ---------------------------------------------------------------------------

/**
 * The call's one line. While a run goes on: how many runs are done, what is in
 * hand and the time left. After the last: how it went, the usual time when it
 * passed, and the next act when there is one.
 */
function footOf(rows: readonly ReportRow[]): string {
  const many = rows.length > 1;
  const flying = rows.filter((row) => row.state === "running");
  const now = flying.find((row) => row.description.length > 0) ?? flying[0];
  const parts: (string | null | undefined)[] = [];
  if (now !== undefined) {
    if (many) parts.push(`${rows.length - flying.length} of ${rows.length} runs done`);
    if (now.description.length > 0) parts.push(many ? `${now.label}: ${now.description}` : now.description);
    parts.push(now.left);
  } else if (many) {
    parts.push(`${rows.length} runs`);
    for (const state of ["passed", "failed", "stopped"] as const) {
      const n = rows.filter((row) => row.state === state).length;
      if (n > 0) parts.push(`${n} ${state}`);
    }
  } else if (rows[0] !== undefined) {
    parts.push(footVerdict(rows[0]));
    if (rows[0].state === "passed" && rows[0].usualSecs !== undefined) {
      parts.push(`usually ${formatSecs(rows[0].usualSecs)}`);
    }
  }
  const act = now === undefined ? rows.find((row) => row.nextAct !== null)?.nextAct : null;
  if (act) parts.push(`→ ${act}`);
  return parts.filter((part) => part).join(" · ");
}

function footVerdict(row: ReportRow): string {
  const { run } = row;
  const { shape, measure } = readRun(run);
  // Only a run that said how its units went has them to speak of.
  const said = measure === "units" && run.unit !== undefined && (shape === "stages" || reportsResults(run));
  if (said && shape !== "levels" && (row.state !== "failed" || row.redCount > 0)) return capital(row.verdict);
  // A red has a row of its own, which says what it was.
  if (row.state === "failed" && row.reds.length > 0) return "The command failed";
  return row.description === "Finished" ? "Passed" : row.description;
}

// ---------------------------------------------------------------------------
// The reds
// ---------------------------------------------------------------------------

/**
 * The reds in the order they were first seen: those already in `seen` that
 * still stand, then the new ones. A run's units are in run order, so a unit
 * that fails late but was planned early would otherwise take the first one's
 * place.
 */
export function landingOrder(seen: readonly string[], now: readonly string[]): string[] {
  return [...seen.filter((key) => now.includes(key)), ...now.filter((key) => !seen.includes(key))];
}

/** The lines of a failure shown before its fold. */
export const FAILURE_PREVIEW_LINES = 4;
/** The characters of a failure shown before its fold. */
export const FAILURE_PREVIEW_CHARS = 320;

/** A failure's text as it is first shown. */
export interface FailurePreview {
  /** The title's share of the preview; absent when the unit has none. */
  title?: string;
  /** The message's share; absent when it has none or the title used the budget. */
  message?: string;
  /** Whether anything was held back, which is what earns the failure a fold. */
  cut: boolean;
  /** The lines of the whole text, title and message together. */
  lines: number;
}

function countLines(text: string): number {
  return text.length === 0 ? 0 : text.split("\n").length;
}

/** `text` within a budget of lines and characters, ending in `…` when cut. */
function clipText(text: string, maxLines: number, maxChars: number): { text: string; cut: boolean } {
  const all = text.split("\n");
  let out = all.slice(0, maxLines).join("\n");
  let cut = all.length > maxLines;
  if (out.length > maxChars) {
    out = out.slice(0, maxChars);
    // Never leave half of a surrogate pair at the cut.
    const last = out.charCodeAt(out.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1);
    cut = true;
  }
  return { text: cut ? `${out.trimEnd()}…` : out, cut };
}

/**
 * The capped reading of a failure: title then message, under one budget of
 * lines and characters, so a command line of two hundred paths and a dump of
 * diagnostics are each a few lines until the reader asks for the rest. A
 * failure inside the budget comes back whole and `cut` is false. The cap is
 * decided from the text and never from a measured box.
 */
export function failurePreview(
  title: string | undefined,
  message: string | undefined,
  maxLines: number = FAILURE_PREVIEW_LINES,
  maxChars: number = FAILURE_PREVIEW_CHARS,
): FailurePreview {
  const preview: FailurePreview = {
    cut: false,
    lines: countLines(title ?? "") + countLines(message ?? ""),
  };
  let lines = maxLines;
  let chars = maxChars;
  if (title !== undefined) {
    const t = clipText(title, lines, chars);
    preview.title = t.text;
    preview.cut = t.cut;
    lines -= countLines(t.text);
    chars -= t.text.length;
  }
  if (message !== undefined) {
    if (preview.cut || lines <= 0 || chars <= 0) {
      preview.cut = preview.cut || message.length > 0;
    } else {
      const m = clipText(message, lines, chars);
      preview.message = m.text;
      preview.cut = m.cut;
    }
  }
  return preview;
}
