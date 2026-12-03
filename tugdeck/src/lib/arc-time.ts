/**
 * arc-time — what an arc card's time went on, by the arc's own structure.
 *
 * The arc log says *when* (stage rotations, step spans, the marks between
 * them — {@link ArcTimeline}); the card's turns say *how much of that was the
 * machine working* (`activeMs`). This module places each turn inside the
 * windows and adds them up, so the TIME popup can say what each stage and
 * each step cost, and — while the arc is walking and has a pace to go by —
 * what is left.
 *
 * Placement rules, in order:
 *
 * - A turn belongs to the **last stage rotated at or before it ended**. A
 *   turn that ended before the first rotation is *before the arc* (the `/arc`
 *   conversation that opened it).
 * - A step's **window** is not its logged span — `step start` is not a
 *   reliable opening — but runs from the latest boundary before each span's
 *   end to that end. The boundaries are every implement rotation, every span
 *   end of every step, and every resume mark, so the windows tile the stage.
 * - In a stage that walks steps, a compaction mark claims **the compaction's
 *   turn** first: the earliest turn that opens after the step before the
 *   mark closed and ends within a minute of the mark is the mark's cost.
 * - Every other turn there is **shared by overlap**: each step takes
 *   `floor(active × overlap / wall)`, what no window covers sits **between
 *   steps**, and the rounding residue goes to the loose share when there is
 *   one, else to the largest step share — so the rows sum to the stage. A
 *   turn's **wrap-up** (the part after a step closed, when it closed within
 *   a minute of the turn's end) stays with that step.
 * - The turn in flight belongs to the open step, else to the current stage.
 *
 * A step's cost is its turns' active time, or — for turns restored without
 * telemetry — its windows' wall time.
 *
 * Projection, on an arc neither stopped nor done, goes by a **pace**: the
 * mean of the finished steps blended with the project's mean step, which
 * counts as two steps, so there is a pace from the first step when the
 * project has history, and from the second when it has none. The open step's
 * time left is read off the project's **time-left curve**, in units of the
 * arc's median step (or its pace, before there is a median), and falls back
 * to what is left of the pace when the project has no curve. Each pending
 * step projects the pace. An unstarted audit is projected from the project's
 * log-linear **audit fit** over the projected implement time, else from its
 * typical audit. The **range** scales the implement-onward part of the
 * projection by the band of actual-over-projected ratios the project's own
 * finished arcs show at this many steps done.
 *
 * Pure: no JSX, no clock of its own (`nowMs` is passed in), so it is a table
 * test.
 *
 * @module lib/arc-time
 */

import type {
  ArcStep,
  ArcTimeline,
  ArcTimelineHistory,
  ArcTimelineMark,
  ArcTimelineStep,
} from "@/lib/changeset-types";
import { formatTimeAlwaysHours } from "@/lib/session-telemetry-format";

/** A turn of the card's transcript, as much of it as placement reads. */
export interface ArcTimeTurnInput {
  endedAt: number;
  wallClockMs: number;
  activeMs: number;
}

/** A turn placed in the arc: its transcript index, or `-1` for the turn in flight. */
export interface ArcTimeTurn {
  index: number;
  activeMs: number;
  /** The turn's whole active time when `activeMs` is only its share of it
   *  (a turn covering several step windows), else `null`. */
  wholeMs: number | null;
}

export type ArcStepState = "done" | "open" | "withdrawn" | "reset" | "pending";

export interface ArcTimeStep {
  n: number;
  title: string | null;
  commit: string | null;
  state: ArcStepState;
  /** The step's turns' active time — the step's cost. */
  activeMs: number;
  /** Its windows' wall time, an open one read to `nowMs`. `null` for a step
   *  the log has not opened. */
  wallMs: number | null;
  turns: ArcTimeTurn[];
  /** Whether the turn in flight is this step's. */
  live: boolean;
  /** For an open step, what is likely left of it; for a pending one, the
   *  pace. `null` when nothing is being projected. */
  projectedMs: number | null;
  /** Past 1.5× the arc's median finished step. */
  slow: boolean;
}

export interface ArcTimeMark {
  kind: "compact" | "stop" | "resume";
  note: string;
  atMs: number;
}

/** One row of a stage's walk, in time order. */
export type ArcTimeItem =
  | { kind: "step"; step: ArcTimeStep }
  | { kind: "mark"; mark: ArcTimeMark; turns: ArcTimeTurn[]; activeMs: number }
  | { kind: "between"; turns: ArcTimeTurn[]; activeMs: number };

export interface ArcTimeStage {
  stage: string;
  model: string | null;
  /** Every turn of the stage, steps' included, in transcript order. */
  turns: ArcTimeTurn[];
  activeMs: number;
  /** Steps, marks and between-step turns, in time order — empty for a stage
   *  that walked no steps and recorded no marks. */
  items: ArcTimeItem[];
  /** The stage the arc is in now (the last rotated, on an arc not done). */
  current: boolean;
  /** Whether the turn in flight is this stage's. */
  live: boolean;
  /** For a stage not yet started: its projected cost. */
  projectedMs: number | null;
  /** True for a stage the arc has not reached, drawn as a projection. */
  upcoming: boolean;
}

export interface ArcTimeReading {
  /** Turns before the first rotation, or null when there were none. */
  before: { turns: ArcTimeTurn[]; activeMs: number } | null;
  stages: ArcTimeStage[];
  /** Pending steps (never opened, or parked), in step order. */
  pending: ArcTimeStep[];
  stepsDone: number;
  /** The run's length when one was declared, else the plan's. */
  stepsTotal: number | null;
  medianStepMs: number | null;
  /** The blended pace a pending step projects, or null with no pace. */
  paceMs: number | null;
  slowestStep: number | null;
  /** Active time since the first rotation, the turn in flight included. */
  soFarMs: number;
  /** Projected total, or null when nothing is projected. */
  projectedTotalMs: number | null;
  /** The likely range of the total, from the project's spread at this many
   *  steps done; null with no projection or no band. */
  projectedRangeMs: { loMs: number; hiMs: number } | null;
  /** True while the projection rests on the project's history more than on
   *  this arc's own steps (fewer than two done). */
  restsOnHistory: boolean;
  /** Why nothing is projected, when nothing is. */
  noProjection: "stopped" | "done" | "too-early" | null;
}

export interface ArcTimeInput {
  timeline: ArcTimeline;
  /** The plan's ledger rows, in source order (row `i` is step `i + 1`). */
  ledger: readonly ArcStep[];
  stopped: boolean;
  done: boolean;
  transcript: readonly ArcTimeTurnInput[];
  /** The turn in flight's active time so far, or null when idle. */
  inflightMs: number | null;
  nowMs: number;
}

/** A turn ending this close to a compaction mark is the compaction's cost. */
const COMPACTION_SLACK_MS = 60_000;
/** A step past this multiple of the median is called slow. */
const SLOW_FACTOR = 1.5;

export function median(xs: readonly number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

/** The project's mean step counts as this many steps in the blended pace. */
const PROJECT_WEIGHT = 2;

/** The blended pace: the finished steps' mean, with the project's mean step
 *  weighted as two more. With no project mean, the arc's own mean once it has
 *  two finished steps; before that, no pace. */
export function blendedPace(finished: readonly number[], meanStepMs: number | null): number | null {
  const sum = finished.reduce((s, ms) => s + ms, 0);
  if (meanStepMs !== null) return (sum + PROJECT_WEIGHT * meanStepMs) / (finished.length + PROJECT_WEIGHT);
  return finished.length >= 2 ? sum / finished.length : null;
}

/** How much of a step is typically left once it has run `x` medians: the
 *  curve interpolated linearly, held at its last point past it. `null` for a
 *  curve that is empty or does not start at `at = 0`. */
export function curveLeft(curve: readonly { at: number; left: number }[], x: number): number | null {
  if (curve.length === 0 || curve[0].at !== 0) return null;
  if (x <= 0) return curve[0].left;
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1];
    const b = curve[i];
    if (x <= b.at) return a.left + ((b.left - a.left) * (x - a.at)) / (b.at - a.at);
  }
  return curve[curve.length - 1].left;
}

/** The audit the fit projects for an implement stage of `implementMs`. */
export function auditFromFit(fit: { a: number; b: number }, implementMs: number): number | null {
  if (!(implementMs > 0)) return null;
  return Math.exp(fit.a + fit.b * Math.log(implementMs));
}

function overlap(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

function stepState(step: ArcTimelineStep): ArcStepState {
  if (step.end === undefined) return "open";
  if (step.end === "done") return "done";
  if (step.end === "withdrawn") return "withdrawn";
  return "reset";
}

function markKind(kind: string): ArcTimeMark["kind"] | null {
  return kind === "compact" || kind === "stop" || kind === "resume" ? kind : null;
}

const sumActive = (turns: readonly ArcTimeTurn[]) => turns.reduce((s, t) => s + t.activeMs, 0);

/** A step's cost: its turns' active time, or its wall time when the turns
 *  carry none (restored without telemetry). */
function stepCost(step: ArcTimeStep): number {
  return step.activeMs > 0 ? step.activeMs : (step.wallMs ?? 0);
}

export function computeArcTime(input: ArcTimeInput): ArcTimeReading {
  const { timeline, ledger, stopped, done, transcript, inflightMs, nowMs } = input;
  const rotations = timeline.stages ?? [];
  const logSteps = timeline.steps ?? [];

  // Stage windows: each rotation to the next.
  const stageStart = rotations.map((r) => r.at_ms);
  const stageEnd = rotations.map((_, i) => rotations[i + 1]?.at_ms ?? Number.POSITIVE_INFINITY);
  const stageOf = (atMs: number): number => {
    let found = -1;
    for (let i = 0; i < stageStart.length; i++) if (stageStart[i] <= atMs) found = i;
    return found;
  };

  // Steps, each seated in the stage its first span opened in.
  const stepStage = logSteps.map((s) => (s.spans.length > 0 ? stageOf(s.spans[0].start_ms) : -1));

  // Step windows: each span runs from the latest boundary strictly before its
  // end to that end, never earlier than its stage's start. The boundaries
  // close or restart a unit of work: implement rotations, every span end,
  // and every resume.
  const spanEnds = logSteps.flatMap((s, i) =>
    s.spans.flatMap((sp) => (sp.end_ms === undefined ? [] : [{ at: sp.end_ms, step: i }])),
  );
  const boundaries = [
    ...rotations.filter((r) => r.stage === "implement").map((r) => r.at_ms),
    ...spanEnds.map((e) => e.at),
    ...(timeline.marks ?? []).filter((m) => m.kind === "resume").map((m) => m.at_ms),
  ];
  const windows: { start: number; end: number }[][] = logSteps.map((s, i) =>
    s.spans.map((sp) => {
      const end = sp.end_ms ?? nowMs;
      let start = stepStage[i] >= 0 ? stageStart[stepStage[i]] : sp.start_ms;
      for (const b of boundaries) if (b < end && b > start) start = b;
      return { start: Math.min(start, end), end };
    }),
  );

  const steps: ArcTimeStep[] = logSteps.map((s, i) => ({
    n: s.n,
    title: s.title ?? ledger[s.n - 1]?.title ?? null,
    commit: s.commit ?? null,
    state: stepState(s),
    activeMs: 0,
    wallMs: s.spans.length > 0 ? windows[i].reduce((sum, w) => sum + (w.end - w.start), 0) : null,
    turns: [],
    live: false,
    projectedMs: null,
    slow: false,
  }));

  const stageTurns: ArcTimeTurn[][] = rotations.map(() => []);
  const looseTurns: { turn: ArcTimeTurn; endedAt: number }[][] = rotations.map(() => []);
  const before: ArcTimeTurn[] = [];
  const stageWalks = rotations.map((_, si) => stepStage.includes(si));
  const seatedIn = (stage: number) => logSteps.flatMap((_, i) => (stepStage[i] === stage ? [i] : []));

  // A compaction's turn is the compaction's, whole: the earliest turn of the
  // mark's stage that opens at or after the latest span end before the mark
  // and ends within the slack of it.
  const claimed = new Set<number>();
  for (const m of timeline.marks ?? []) {
    if (m.kind !== "compact") continue;
    const stage = stageOf(m.at_ms);
    if (stage < 0 || !stageWalks[stage]) continue;
    const prior = spanEnds.reduce((p, e) => (e.at < m.at_ms && e.at > p ? e.at : p), Number.NEGATIVE_INFINITY);
    const index = transcript.findIndex(
      (t, i) =>
        !claimed.has(i) &&
        stageOf(t.endedAt) === stage &&
        t.endedAt - t.wallClockMs >= prior &&
        Math.abs(t.endedAt - m.at_ms) <= COMPACTION_SLACK_MS,
    );
    if (index >= 0) claimed.add(index);
  }

  transcript.forEach((t, index) => {
    const whole: ArcTimeTurn = { index, activeMs: t.activeMs, wholeMs: null };
    const stage = stageOf(t.endedAt);
    if (stage < 0) {
      before.push(whole);
      return;
    }
    stageTurns[stage].push(whole);
    if (!stageWalks[stage] || claimed.has(index)) {
      looseTurns[stage].push({ turn: whole, endedAt: t.endedAt });
      return;
    }
    const seated = seatedIn(stage);
    const start = t.endedAt - t.wallClockMs;
    const overlaps = new Map<number, number>();
    const add = (i: number, ms: number) => {
      if (ms > 0) overlaps.set(i, (overlaps.get(i) ?? 0) + ms);
    };

    if (t.wallClockMs <= 0) {
      const holder = seated.find((i) => windows[i].some((w) => w.start < t.endedAt && t.endedAt <= w.end));
      if (holder === undefined) looseTurns[stage].push({ turn: whole, endedAt: t.endedAt });
      else steps[holder].turns.push(whole);
      return;
    }

    // A step's wrap-up stays with it: the part of the turn after the latest
    // span end inside it, when that end lies within the slack of the turn's.
    let mainEnd = t.endedAt;
    let closer = -1;
    let closedAt = Number.NEGATIVE_INFINITY;
    for (const e of spanEnds) {
      if (stepStage[e.step] !== stage) continue;
      if (e.at > start && e.at <= t.endedAt && e.at > closedAt) {
        closedAt = e.at;
        closer = e.step;
      }
    }
    if (closer >= 0 && t.endedAt - closedAt <= COMPACTION_SLACK_MS) {
      add(closer, t.endedAt - closedAt);
      mainEnd = closedAt;
    }
    for (const i of seated) {
      for (const w of windows[i]) add(i, overlap(start, mainEnd, w.start, w.end));
    }

    const covered = [...overlaps.values()].reduce((s, o) => s + o, 0);
    const looseWall = Math.max(0, t.wallClockMs - covered);
    const denom = Math.max(t.wallClockMs, covered);
    if (t.activeMs <= 0) {
      // Untimed: no time to share, so the turn is listed whole where most of
      // it lies, which keeps it in the drill-down.
      let best = -1;
      let bestOverlap = looseWall;
      for (const [i, o] of overlaps) {
        if (o > bestOverlap) {
          best = i;
          bestOverlap = o;
        }
      }
      if (best >= 0) steps[best].turns.push(whole);
      else looseTurns[stage].push({ turn: whole, endedAt: t.endedAt });
      return;
    }
    const shares = new Map<number, number>();
    for (const [i, o] of overlaps) shares.set(i, Math.floor((t.activeMs * o) / denom));
    let loose = Math.floor((t.activeMs * looseWall) / denom);
    const residue = t.activeMs - loose - [...shares.values()].reduce((s, x) => s + x, 0);
    if (looseWall > 0 || shares.size === 0) {
      loose += residue;
    } else {
      let largest = -1;
      for (const [i, x] of shares) if (largest < 0 || x > (shares.get(largest) ?? 0)) largest = i;
      shares.set(largest, (shares.get(largest) ?? 0) + residue);
    }
    const part = (ms: number): ArcTimeTurn => ({
      index,
      activeMs: ms,
      wholeMs: ms === t.activeMs ? null : t.activeMs,
    });
    for (const [i, x] of [...shares].sort((a, b) => a[0] - b[0])) {
      if (x > 0) steps[i].turns.push(part(x));
    }
    if (loose > 0) looseTurns[stage].push({ turn: part(loose), endedAt: t.endedAt });
  });

  const lastStage = rotations.length - 1;
  const currentStage = done ? -1 : lastStage;
  let liveStage = -1;
  if (inflightMs !== null) {
    const live: ArcTimeTurn = { index: -1, activeMs: inflightMs, wholeMs: null };
    const open = steps.findIndex((s) => s.state === "open");
    if (open >= 0 && stepStage[open] >= 0) {
      steps[open].turns.push(live);
      steps[open].live = true;
      liveStage = stepStage[open];
    } else if (lastStage >= 0) {
      liveStage = lastStage;
      looseTurns[lastStage].push({ turn: live, endedAt: nowMs });
    } else {
      before.push(live);
    }
    if (liveStage >= 0) stageTurns[liveStage].push(live);
  }

  for (const s of steps) s.activeMs = sumActive(s.turns);

  // The median finished step, once there are two, judges which steps ran slow.
  const finished = steps.filter((s) => s.state === "done").map(stepCost).filter((ms) => ms > 0);
  const medianStepMs = finished.length >= 2 ? median(finished) : null;
  if (medianStepMs !== null) {
    for (const s of steps) {
      if (s.state === "done" && stepCost(s) > medianStepMs * SLOW_FACTOR) s.slow = true;
    }
  }
  const slowest = steps
    .filter((s) => s.state === "done")
    .reduce<ArcTimeStep | null>((a, b) => (a === null || stepCost(b) > stepCost(a) ? b : a), null);

  // The pace: the finished steps blended with the project's mean step.
  const history: ArcTimelineHistory | null = timeline.history ?? null;
  const pace = blendedPace(finished, history?.mean_step_ms ?? null);
  const paceMs = pace === null ? null : Math.round(pace);
  const noProjection: ArcTimeReading["noProjection"] = done
    ? "done"
    : stopped
      ? "stopped"
      : paceMs === null
        ? "too-early"
        : null;
  const projecting = noProjection === null && paceMs !== null;

  // The open step's time left: read off the project's curve in units of the
  // arc's median (its pace before it has one), else what is left of the pace.
  const curve = history?.left_curve ?? [];
  for (const s of steps) {
    if (s.state === "open" && projecting && paceMs !== null) {
      const unit = medianStepMs ?? paceMs;
      const left = unit > 0 ? curveLeft(curve, stepCost(s) / unit) : null;
      s.projectedMs = left !== null ? Math.round(left * unit) : Math.max(0, paceMs - stepCost(s));
    }
  }

  // Pending: every ledger row inside the run that the log has not closed or
  // opened — a parked step is owed again, so it is pending too.
  const through = timeline.run_through ?? null;
  // A run opens on its first logged step, so a run of 5–7 owes nothing for
  // steps 1–4, whatever the ledger says of them.
  const runStart = logSteps.length > 0 ? Math.min(...logSteps.map((s) => s.n)) : 1;
  const pending: ArcTimeStep[] = [];
  const seen = new Map(steps.map((s) => [s.n, s]));
  ledger.forEach((row, i) => {
    const n = i + 1;
    if (n < runStart || (through !== null && n > through)) return;
    const logged = seen.get(n);
    if (logged !== undefined && logged.state !== "reset") return;
    if (row.status === "done" || row.status === "withdrawn") return;
    pending.push({
      n,
      title: logged?.title ?? row.title,
      commit: null,
      state: "pending",
      activeMs: logged?.activeMs ?? 0,
      wallMs: logged?.wallMs ?? null,
      turns: logged?.turns ?? [],
      live: false,
      projectedMs: projecting ? paceMs : null,
      slow: false,
    });
  });
  const pendingSet = new Set(pending.map((p) => p.n));

  // Each stage's walk, in time order.
  const marks = (timeline.marks ?? [])
    .map((m: ArcTimelineMark) => {
      const kind = markKind(m.kind);
      return kind === null ? null : { kind, note: m.note, atMs: m.at_ms };
    })
    .filter((m): m is ArcTimeMark => m !== null);

  const stages: ArcTimeStage[] = rotations.map((r, si) => {
    type Timed = { at: number; item: ArcTimeItem };
    const timed: Timed[] = [];
    steps.forEach((s, i) => {
      if (stepStage[i] !== si || pendingSet.has(s.n)) return;
      timed.push({ at: logSteps[i].spans[0].start_ms, item: { kind: "step", step: s } });
    });
    const stageMarks = marks.filter((m) => m.atMs >= stageStart[si] && m.atMs < stageEnd[si]);
    const markItems = stageMarks.map((mark) => ({
      at: mark.atMs,
      item: { kind: "mark" as const, mark, turns: [] as ArcTimeTurn[], activeMs: 0 },
    }));
    const hasSteps = timed.length > 0;
    // Between-step turns only mean something in a stage that walks steps;
    // anywhere else they are simply the stage's turns.
    if (hasSteps) {
      let between: { at: number; item: Extract<ArcTimeItem, { kind: "between" }> } | null = null;
      for (const { turn, endedAt } of looseTurns[si]) {
        const compaction = markItems.find(
          (m) => m.item.mark.kind === "compact" && Math.abs(m.at - endedAt) <= COMPACTION_SLACK_MS,
        );
        if (compaction !== undefined) {
          compaction.item.turns.push(turn);
          compaction.item.activeMs += turn.activeMs;
          continue;
        }
        if (between === null || endedAt - between.at > COMPACTION_SLACK_MS * 10) {
          between = { at: endedAt, item: { kind: "between", turns: [], activeMs: 0 } };
          timed.push(between);
        }
        between.item.turns.push(turn);
        between.item.activeMs += turn.activeMs;
      }
    }
    timed.push(...markItems);
    timed.sort((a, b) => a.at - b.at);
    return {
      stage: r.stage,
      model: r.model ?? null,
      turns: stageTurns[si],
      activeMs: sumActive(stageTurns[si]),
      items: timed.map((t) => t.item),
      current: si === currentStage,
      live: si === liveStage,
      projectedMs: null,
      upcoming: false,
    };
  });

  const remainingSteps =
    steps.reduce((s, st) => s + (st.state === "open" ? (st.projectedMs ?? 0) : 0), 0) +
    pending.reduce((s, p) => s + (p.projectedMs ?? 0), 0);

  // The audit, once the walk is under way and the audit has not started:
  // from the project's fit over the projected implement time, else from its
  // typical audit.
  const implementActive = stages.reduce((s, st) => s + (st.stage === "implement" ? st.activeMs : 0), 0);
  const fitAudit =
    projecting && history?.audit_fit !== undefined
      ? auditFromFit(history.audit_fit, implementActive + remainingSteps)
      : null;
  const auditMs = fitAudit !== null ? Math.round(fitAudit) : (timeline.typical_audit_ms ?? null);
  const hasAudit = rotations.some((r) => r.stage === "audit");
  const walking = rotations.some((r) => r.stage === "implement");
  if (!hasAudit && walking && !done && !stopped && auditMs !== null) {
    stages.push({
      stage: "audit",
      model: null,
      turns: [],
      activeMs: 0,
      items: [],
      current: false,
      live: false,
      projectedMs: auditMs,
      upcoming: true,
    });
  }

  const soFarMs = stages.reduce((s, st) => s + st.activeMs, 0);
  const remainingAudit = stages.reduce((s, st) => s + (st.upcoming ? (st.projectedMs ?? 0) : 0), 0);
  const runEnd = through ?? (ledger.length > 0 ? ledger.length : (logSteps[0]?.total ?? null));
  const runLength = runEnd === null ? null : Math.max(0, runEnd - runStart + 1);
  const stepsDone = steps.filter((s) => s.state === "done" || s.state === "withdrawn").length;
  const projectedTotalMs = projecting ? soFarMs + remainingSteps + remainingAudit : null;

  // The range: the band for the most steps done not above this arc's, applied
  // to the part of the projection from the first implement rotation on.
  const band = (history?.spread ?? [])
    .filter((b) => b.done <= stepsDone)
    .reduce<{ done: number; lo: number; hi: number } | null>((a, b) => (a === null || b.done > a.done ? b : a), null);
  const firstImplement = rotations.findIndex((r) => r.stage === "implement");
  const pre = stages.reduce((s, st, i) => s + (firstImplement >= 0 && i < firstImplement ? st.activeMs : 0), 0);
  const projectedRangeMs =
    projectedTotalMs !== null && band !== null
      ? {
          loMs: Math.round(pre + band.lo * (projectedTotalMs - pre)),
          hiMs: Math.round(pre + band.hi * (projectedTotalMs - pre)),
        }
      : null;

  return {
    before: before.length > 0 ? { turns: before, activeMs: sumActive(before) } : null,
    stages,
    pending,
    stepsDone,
    stepsTotal: runLength,
    medianStepMs,
    paceMs,
    slowestStep: slowest !== null && finished.length >= 2 ? slowest.n : null,
    soFarMs,
    projectedTotalMs,
    projectedRangeMs,
    restsOnHistory: projectedTotalMs !== null && stepsDone < 2,
    noProjection,
  };
}

/** The projected row's hint: why nothing is projected, or what the
 *  projection rests on — the project's history before two steps are done,
 *  this arc's pace after — followed by its likely range when there is one. */
export function arcProjectionHint(reading: ArcTimeReading): string {
  if (reading.noProjection === "stopped") return "none while stopped";
  if (reading.noProjection === "done") return "the arc is done";
  if (reading.noProjection === "too-early") return "no step history yet";
  const basis = reading.restsOnHistory ? "as steps here run" : "at this arc's pace";
  const range = reading.projectedRangeMs;
  return range === null
    ? basis
    : `${basis} · likely ${formatTimeAlwaysHours(range.loMs)} – ${formatTimeAlwaysHours(range.hiMs)}`;
}

/** `397050 > 300000` → `397k > 300k`; any other note verbatim. */
export function compactNoteText(note: string): string {
  const m = /^(\d+)\s*>\s*(\d+)$/.exec(note.trim());
  if (m === null) return note;
  const k = (s: string) => `${Math.round(Number(s) / 1000)}k`;
  return `${k(m[1])} > ${k(m[2])}`;
}
