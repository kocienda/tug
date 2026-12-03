/**
 * arc-time — placing a card's turns inside its arc's windows.
 *
 * The fixture is `resolve-ledger-rollout` as its arc log read on 2026-10-27:
 * devise, review, five steps done with a compaction after steps 3 and 5, and
 * step 6 open. Turn times are a few seconds inside each window.
 */

import { describe, expect, test } from "bun:test";

import {
  arcProjectionHint,
  auditFromFit,
  blendedPace,
  compactNoteText,
  computeArcTime,
  curveLeft,
  median,
  type ArcTimeInput,
  type ArcTimeTurnInput,
} from "@/lib/arc-time";
import type { ArcStep, ArcTimeline } from "@/lib/changeset-types";
import { formatTimeAlwaysHours } from "@/lib/session-telemetry-format";

const MIN = 60_000;
const SEC = 1_000;
const T0 = Date.parse("2026-10-27T15:42:05.922Z");
const at = (m: number, s = 0) => T0 + m * MIN + s * SEC;

const timeline: ArcTimeline = {
  stages: [
    { stage: "devise", at_ms: at(0), model: "opus" },
    { stage: "review", at_ms: at(15, 30), model: "opus" },
    { stage: "implement", at_ms: at(26, 39), model: "opus" },
  ],
  steps: [
    { n: 1, total: 10, title: "Sheets, register and DOCUMENTS", spans: [{ start_ms: at(27, 7), end_ms: at(34, 55) }], end: "done", commit: "315f6074a" },
    { n: 2, total: 10, title: "The fold receipt, answered", spans: [{ start_ms: at(35, 9), end_ms: at(41, 29) }], end: "done", commit: "c58caa002" },
    { n: 3, total: 10, title: "REPORT as a ledger of blocks", spans: [{ start_ms: at(41, 45), end_ms: at(49, 17) }], end: "done", commit: "141592268" },
    { n: 4, total: 10, title: "Every rung reports", spans: [{ start_ms: at(50, 36), end_ms: at(64, 38) }], end: "done", commit: "f6c778d6c" },
    { n: 5, total: 10, title: "The resolver's stream is relayed", spans: [{ start_ms: at(64, 54), end_ms: at(72, 2) }], end: "done", commit: "86ce45a3a" },
    { n: 6, total: 10, title: "Resolve again", spans: [{ start_ms: at(73, 15) }] },
  ],
  marks: [
    { kind: "compact", at_ms: at(49, 29), note: "397050 > 300000" },
    { kind: "compact", at_ms: at(72, 10), note: "381982 > 300000" },
  ],
  run_through: 10,
  typical_audit_ms: 19 * MIN + 42 * SEC,
};

const ledger: ArcStep[] = [
  "Sheets, register and DOCUMENTS",
  "The fold receipt, answered",
  "REPORT as a ledger of blocks",
  "Every rung reports",
  "The resolver's stream is relayed",
  "Resolve again",
  "The durable ledger",
  "The base-motion receipt",
  "Migrate the spike's CSS and delete the spike",
  "Integration Checkpoint",
].map((title, i) => ({ title, status: i < 5 ? "done" : i === 5 ? "in progress" : "pending" }));

/** A turn that started at `start` and ran `wall`, `active` of it working. */
const turn = (start: number, wall: number, active = wall - 5 * SEC): ArcTimeTurnInput => ({
  endedAt: start + wall,
  wallClockMs: wall,
  activeMs: active,
});

const transcript: ArcTimeTurnInput[] = [
  turn(at(-3), 2 * MIN), // the /arc conversation, before the first rotation
  turn(at(0, 1), 15 * MIN + 25 * SEC), // devise
  turn(at(15, 31), 11 * MIN + 5 * SEC), // review
  turn(at(26, 40), 8 * MIN + 20 * SEC, 7 * MIN + 41 * SEC), // step 1
  turn(at(35, 0), 6 * MIN + 35 * SEC, 6 * MIN + 14 * SEC), // step 2
  turn(at(41, 30), 7 * MIN + 50 * SEC, 7 * MIN + 27 * SEC), // step 3
  turn(at(49, 25), 60 * SEC), // compaction
  turn(at(50, 30), 9 * MIN + 30 * SEC, 9 * MIN + 20 * SEC), // step 4, ends on a question
  turn(at(61, 10), 3 * MIN + 35 * SEC, 3 * MIN + 24 * SEC), // step 4, answered
  turn(at(64, 50), 7 * MIN + 20 * SEC, 7 * MIN + 2 * SEC), // step 5
  turn(at(72, 8), 60 * SEC), // compaction
];

const base: ArcTimeInput = {
  timeline,
  ledger,
  stopped: false,
  done: false,
  transcript,
  inflightMs: 2 * MIN + 14 * SEC,
  nowMs: at(75, 30),
};

describe("computeArcTime", () => {
  test("turns land in their stages, and the opening conversation sits before the arc", () => {
    const r = computeArcTime(base);
    expect(r.before?.turns.map((t) => t.index)).toEqual([0]);
    expect(r.stages.map((s) => s.stage)).toEqual(["devise", "review", "implement", "audit"]);
    expect(r.stages[0].turns.map((t) => t.index)).toEqual([1]);
    expect(r.stages[1].turns.map((t) => t.index)).toEqual([2]);
    expect(r.stages[2].current).toBe(true);
    expect(r.stages[2].live).toBe(true);
  });

  test("each step carries its own turns, and a question makes step 4 two", () => {
    const r = computeArcTime(base);
    const steps = r.stages[2].items.flatMap((i) => (i.kind === "step" ? [i.step] : []));
    expect(steps.map((s) => s.n)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(steps.map((s) => s.turns.length)).toEqual([1, 1, 1, 2, 1, 1]);
    expect(steps[3].activeMs).toBe(12 * MIN + 44 * SEC);
    // Step 4's window opens at step 3's done (49:17), not at its logged
    // start (50:36), and closes at its own done (64:38).
    expect(steps[3].wallMs).toBe(15 * MIN + 21 * SEC);
    expect(steps[0].commit).toBe("315f6074a");
  });

  test("compaction turns are the compaction marks' cost, in time order", () => {
    const r = computeArcTime(base);
    const kinds = r.stages[2].items.map((i) => (i.kind === "step" ? `s${i.step.n}` : i.kind));
    expect(kinds).toEqual(["s1", "s2", "s3", "mark", "s4", "s5", "mark", "s6"]);
    const marks = r.stages[2].items.flatMap((i) => (i.kind === "mark" ? [i] : []));
    expect(marks.map((m) => m.turns.map((t) => t.index))).toEqual([[6], [10]]);
    expect(r.stages[2].items.some((i) => i.kind === "between")).toBe(false);
  });

  test("the median is the finished steps', and step 4 is slow against it", () => {
    const r = computeArcTime(base);
    expect(r.medianStepMs).toBe(7 * MIN + 27 * SEC);
    expect(r.slowestStep).toBe(4);
    const steps = r.stages[2].items.flatMap((i) => (i.kind === "step" ? [i.step] : []));
    expect(steps.filter((s) => s.slow).map((s) => s.n)).toEqual([4]);
  });

  // With no project history the pace is the mean of the five finished steps
  // (7:41, 6:14, 7:27, 12:44, 7:02), not their median.
  const PACE = (461 + 374 + 447 + 764 + 422) * SEC / 5;

  test("the open step is live and, with no curve, projects what is left of the pace", () => {
    const r = computeArcTime(base);
    const open = r.stages[2].items.flatMap((i) => (i.kind === "step" && i.step.state === "open" ? [i.step] : []))[0];
    expect(open.live).toBe(true);
    expect(open.activeMs).toBe(2 * MIN + 14 * SEC);
    expect(r.paceMs).toBe(PACE);
    expect(open.projectedMs).toBe(PACE - (2 * MIN + 14 * SEC));
  });

  test("pending steps are the run's unopened rows, each at the pace", () => {
    const r = computeArcTime(base);
    expect(r.pending.map((p) => p.n)).toEqual([7, 8, 9, 10]);
    expect(r.pending.every((p) => p.projectedMs === PACE)).toBe(true);
    expect(r.stepsDone).toBe(5);
    expect(r.stepsTotal).toBe(10);
  });

  test("the projected total adds the open step's rest, the pending steps and the typical audit", () => {
    const r = computeArcTime(base);
    const audit = r.stages[3];
    expect(audit.upcoming).toBe(true);
    expect(audit.projectedMs).toBe(19 * MIN + 42 * SEC);
    const left = PACE - (2 * MIN + 14 * SEC) + 4 * PACE + 19 * MIN + 42 * SEC;
    expect(r.projectedTotalMs).toBe(r.soFarMs + left);
    expect(r.noProjection).toBeNull();
    expect(r.restsOnHistory).toBe(false);
    expect(r.projectedRangeMs).toBeNull();
  });

  test("a stopped arc projects nothing and says why", () => {
    const r = computeArcTime({ ...base, stopped: true, inflightMs: null });
    expect(r.projectedTotalMs).toBeNull();
    expect(r.noProjection).toBe("stopped");
    expect(r.pending.every((p) => p.projectedMs === null)).toBe(true);
    expect(r.stages.some((s) => s.upcoming)).toBe(false);
  });

  test("with no project history, one finished step is too early to take a pace from", () => {
    const early: ArcTimeline = { ...timeline, steps: timeline.steps!.slice(0, 2).map((s, i) => (i === 1 ? { ...s, end: undefined, commit: undefined, spans: [{ start_ms: s.spans[0].start_ms }] } : s)) };
    const r = computeArcTime({ ...base, timeline: early, transcript: transcript.slice(0, 5), nowMs: at(37) });
    expect(r.medianStepMs).toBeNull();
    expect(r.paceMs).toBeNull();
    expect(r.noProjection).toBe("too-early");
    expect(r.restsOnHistory).toBe(false);
    expect(r.slowestStep).toBeNull();
  });

  test("a run of 5–7 owes nothing for the steps before it", () => {
    const run: ArcTimeline = { ...timeline, run_through: 7, steps: timeline.steps!.slice(4) };
    const open = ledger.map((s, i) => ({ ...s, status: i < 4 ? "pending" : s.status }));
    const r = computeArcTime({ ...base, timeline: run, ledger: open });
    expect(r.pending.map((p) => p.n)).toEqual([7]);
    expect(r.stepsTotal).toBe(3);
  });

  test("a turn after the last step closed and away from every compaction sits between steps", () => {
    const closed: ArcTimeline = { ...timeline, steps: timeline.steps!.slice(0, 5) };
    const extra = [...transcript, turn(at(74), 10 * SEC)];
    const r = computeArcTime({ ...base, timeline: closed, transcript: extra, inflightMs: null });
    const between = r.stages[2].items.flatMap((i) => (i.kind === "between" ? [i] : []));
    expect(between).toHaveLength(1);
    expect(between[0].turns.map((t) => t.index)).toEqual([extra.length - 1]);
  });

  test("the implement stage's rows sum exactly to its active time", () => {
    const r = computeArcTime(base);
    const implement = r.stages[2];
    const rows = implement.items.reduce((s, i) => s + (i.kind === "step" ? i.step.activeMs : i.activeMs), 0);
    expect(rows).toBe(implement.activeMs);
    // Every fixture turn lands whole: the wrap-up rule keeps each step turn's
    // few seconds past its done with that step.
    expect(implement.items.every((i) => (i.kind === "step" ? i.step.turns : i.turns).every((t) => t.wholeMs === null))).toBe(true);
  });
});

describe("computeArcTime: projecting from the project's history", () => {
  const relClose = (actual: number | null, expected: number) => {
    expect(actual).not.toBeNull();
    expect(Math.abs((actual as number) - expected) / expected).toBeLessThan(1e-9);
  };

  test("the shared projection vector holds: pace, implement projection and audit", () => {
    const fit = { a: 2.0, b: 0.8 };
    // k = 0 of 5, project mean 400000.
    const p0 = blendedPace([], 400_000);
    expect(p0).toBe(400_000);
    expect(0 + (p0 as number) * 5).toBe(2_000_000);
    relClose(auditFromFit(fit, 2_000_000), Math.exp(2 + 0.8 * Math.log(2_000_000)));
    // k = 2 of 5, windows 300000 and 500000, 800000 so far.
    const p2 = blendedPace([300_000, 500_000], 400_000);
    expect(p2).toBe(400_000);
    expect(800_000 + (p2 as number) * 3).toBe(2_000_000);
    // k = 3 of 4, three windows of 600000, project mean 300000, no fit.
    const p3 = blendedPace([600_000, 600_000, 600_000], 300_000);
    expect(p3).toBe(480_000);
    expect(1_800_000 + (p3 as number) * 1).toBe(2_280_000);
  });

  test("with no project mean, the arc's own mean from two steps, and no pace before", () => {
    expect(blendedPace([100, 300], null)).toBe(200);
    expect(blendedPace([100], null)).toBeNull();
    expect(blendedPace([], null)).toBeNull();
  });

  const curve = [
    { at: 0, left: 1.0 },
    { at: 0.5, left: 0.6 },
    { at: 1, left: 0.44 },
    { at: 1.5, left: 0.3 },
    { at: 3, left: 0.12 },
  ];

  test("the curve interpolates, holds past its last point, and needs a point at zero", () => {
    expect(curveLeft(curve, 0)).toBe(1.0);
    expect(curveLeft(curve, 1)).toBe(0.44);
    expect(curveLeft(curve, 0.25)).toBeCloseTo(0.8, 12);
    expect(curveLeft(curve, 10)).toBe(0.12);
    expect(curveLeft([], 1)).toBeNull();
    expect(curveLeft([{ at: 0.5, left: 0.6 }], 1)).toBeNull();
  });

  test("an open step at the median still has the curve's time left, and one past it more than nothing", () => {
    const withCurve: ArcTimeline = { ...timeline, history: { left_curve: curve } };
    const median = 7 * MIN + 27 * SEC;
    const openOf = (r: ReturnType<typeof computeArcTime>) =>
      r.stages[2].items.flatMap((i) => (i.kind === "step" && i.step.state === "open" ? [i.step] : []))[0];
    const atMedian = computeArcTime({ ...base, timeline: withCurve, inflightMs: median });
    expect(atMedian.medianStepMs).toBe(median);
    expect(openOf(atMedian).projectedMs).toBe(Math.round(0.44 * median));
    const atTwice = computeArcTime({ ...base, timeline: withCurve, inflightMs: 2 * median });
    const twice = openOf(atTwice).projectedMs as number;
    expect(twice).toBe(Math.round((0.3 + ((0.12 - 0.3) * 0.5) / 1.5) * median));
    expect(twice).toBeGreaterThan(0);
  });

  test("with the project's mean step there is a projection before any step is done, resting on history", () => {
    const first: ArcTimeline = {
      ...timeline,
      steps: [{ ...timeline.steps![0], end: undefined, commit: undefined, spans: [{ start_ms: at(27, 7) }] }],
      history: { mean_step_ms: 6 * MIN },
    };
    const r = computeArcTime({ ...base, timeline: first, transcript: transcript.slice(0, 3), inflightMs: 2 * MIN, nowMs: at(30) });
    expect(r.stepsDone).toBe(0);
    expect(r.paceMs).toBe(6 * MIN);
    expect(r.noProjection).toBeNull();
    expect(r.projectedTotalMs).not.toBeNull();
    expect(r.restsOnHistory).toBe(true);
  });

  const threeDone: ArcTimeline = {
    ...timeline,
    steps: timeline.steps!.slice(0, 4).map((s, i) => (i === 3 ? { ...s, end: undefined, commit: undefined, spans: [{ start_ms: s.spans[0].start_ms }] } : s)),
  };
  const threeDoneInput: ArcTimeInput = { ...base, timeline: threeDone, transcript: transcript.slice(0, 8), inflightMs: MIN, nowMs: at(62) };

  test("the range takes the band for the most steps done not above the arc's, over the implement-onward part", () => {
    const spread = [
      { done: 0, lo: 0.5, hi: 3.0 },
      { done: 1, lo: 0.6, hi: 2.5 },
      { done: 2, lo: 0.8, hi: 1.5 },
      { done: 4, lo: 0.9, hi: 1.2 },
    ];
    const r = computeArcTime({ ...threeDoneInput, timeline: { ...threeDone, history: { spread } } });
    expect(r.stepsDone).toBe(3);
    const total = r.projectedTotalMs as number;
    const pre = r.stages[0].activeMs + r.stages[1].activeMs;
    expect(r.projectedRangeMs).toEqual({
      loMs: Math.round(pre + 0.8 * (total - pre)),
      hiMs: Math.round(pre + 1.5 * (total - pre)),
    });
    expect(computeArcTime(threeDoneInput).projectedRangeMs).toBeNull();
  });

  test("the projected row's hint says what the projection rests on, and its likely range", () => {
    const spread = [{ done: 2, lo: 0.8, hi: 1.5 }];
    const ranged = computeArcTime({ ...threeDoneInput, timeline: { ...threeDone, history: { spread } } });
    const range = ranged.projectedRangeMs!;
    expect(arcProjectionHint(ranged)).toBe(
      `at this arc's pace · likely ${formatTimeAlwaysHours(range.loMs)} – ${formatTimeAlwaysHours(range.hiMs)}`,
    );

    const oneDone: ArcTimeline = {
      ...timeline,
      steps: timeline.steps!.slice(0, 2).map((s, i) => (i === 1 ? { ...s, end: undefined, commit: undefined, spans: [{ start_ms: s.spans[0].start_ms }] } : s)),
    };
    const early = computeArcTime({ ...base, timeline: oneDone, transcript: transcript.slice(0, 5), nowMs: at(37) });
    expect(arcProjectionHint(early)).toBe("no step history yet");

    const first: ArcTimeline = {
      ...timeline,
      steps: [{ ...timeline.steps![0], end: undefined, commit: undefined, spans: [{ start_ms: at(27, 7) }] }],
      history: { mean_step_ms: 6 * MIN },
    };
    const fresh = computeArcTime({ ...base, timeline: first, transcript: transcript.slice(0, 3), inflightMs: 2 * MIN, nowMs: at(30) });
    expect(arcProjectionHint(fresh)).toBe("as steps here run");

    expect(arcProjectionHint(computeArcTime({ ...base, stopped: true, inflightMs: null }))).toBe("none while stopped");
    expect(arcProjectionHint(computeArcTime(base))).toBe("at this arc's pace");
  });

  test("with the audit fit, the upcoming audit is the fit's value over the projected implement time", () => {
    const fit = { a: 2.0, b: 0.8, n: 12 };
    const r = computeArcTime({ ...base, timeline: { ...timeline, history: { audit_fit: fit } } });
    const open = r.stages[2].items.flatMap((i) => (i.kind === "step" && i.step.state === "open" ? [i.step] : []))[0];
    const implement = r.stages[2].activeMs + (open.projectedMs as number) + r.pending.reduce((s, p) => s + (p.projectedMs as number), 0);
    const audit = r.stages[3];
    expect(audit.upcoming).toBe(true);
    expect(audit.projectedMs).toBe(Math.round(Math.exp(2.0 + 0.8 * Math.log(implement))));
    expect(computeArcTime(base).stages[3].projectedMs).toBe(19 * MIN + 42 * SEC);
  });
});

describe("computeArcTime: a turn shared across step windows", () => {
  const I0 = at(0);
  const im = (m: number, s = 0) => I0 + m * MIN + s * SEC;
  const implementOnly = (steps: ArcTimeline["steps"], marks: ArcTimeline["marks"] = []): ArcTimeline => ({
    stages: [{ stage: "implement", at_ms: im(0), model: "opus" }],
    steps,
    marks,
    run_through: steps!.length,
  });
  const rows = (n: number): ArcStep[] => Array.from({ length: n }, (_, i) => ({ title: `Step ${i + 1}`, status: "done" }));
  const stepItems = (r: ReturnType<typeof computeArcTime>) =>
    r.stages[0].items.flatMap((i) => (i.kind === "step" ? [i.step] : []));

  // Steps 3 and 4 were logged as started seconds before their done, and one
  // turn ran from just after step 2's done to step 5's done.
  const covering = implementOnly([
    { n: 1, total: 5, spans: [{ start_ms: im(0, 10), end_ms: im(5) }], end: "done" },
    { n: 2, total: 5, spans: [{ start_ms: im(5, 10), end_ms: im(10) }], end: "done" },
    { n: 3, total: 5, spans: [{ start_ms: im(29, 50), end_ms: im(30) }], end: "done" },
    { n: 4, total: 5, spans: [{ start_ms: im(39, 55), end_ms: im(40) }], end: "done" },
    { n: 5, total: 5, spans: [{ start_ms: im(49, 58), end_ms: im(50) }], end: "done" },
  ]);
  const active = 30 * MIN;
  const long: ArcTimeTurnInput = { endedAt: im(50), wallClockMs: im(50) - im(10, 5), activeMs: active };
  const coveringInput: ArcTimeInput = {
    timeline: covering,
    ledger: rows(5),
    stopped: false,
    done: false,
    transcript: [turn(im(1), 3 * MIN), long],
    inflightMs: null,
    nowMs: im(51),
  };

  test("each window it overlaps takes a share in proportion, and the shares sum to the turn", () => {
    const steps = stepItems(computeArcTime(coveringInput));
    const shares = steps.map((s) => s.turns.filter((t) => t.index === 1).reduce((a, t) => a + t.activeMs, 0));
    expect(shares[0]).toBe(0);
    expect(shares[2] + shares[3] + shares[4]).toBe(active);
    const wall = long.wallClockMs;
    // Steps 4 and 5 take their floors; the window fully covers the turn, so
    // the rounding residue goes to the largest share, step 3's.
    const tenMinutes = Math.floor((active * 10 * MIN) / wall);
    expect(shares[3]).toBe(tenMinutes);
    expect(shares[4]).toBe(tenMinutes);
    expect(shares[2]).toBe(active - 2 * tenMinutes);
    expect(shares[2] - Math.floor((active * (19 * MIN + 55 * SEC)) / wall)).toBeLessThanOrEqual(2);
    for (const s of steps.slice(2)) expect(s.turns[0].wholeMs).toBe(active);
  });

  test("a step logged as started just before its done still gets its whole window", () => {
    const steps = stepItems(computeArcTime(coveringInput));
    expect(steps[2].wallMs).toBe(20 * MIN);
    expect(steps[3].wallMs).toBe(10 * MIN);
  });

  test("a step no turn reaches has no active time and keeps its window's wall", () => {
    const r = computeArcTime({ ...coveringInput, transcript: [long] });
    const steps = stepItems(r);
    expect(steps[0].turns).toHaveLength(0);
    expect(steps[0].activeMs).toBe(0);
    expect(steps[0].wallMs).toBe(5 * MIN);
  });

  const twoSteps = (marks: ArcTimeline["marks"]) =>
    implementOnly(
      [
        { n: 1, total: 2, spans: [{ start_ms: im(1), end_ms: im(10) }], end: "done" },
        { n: 2, total: 2, spans: [{ start_ms: im(11), end_ms: im(20) }], end: "done" },
      ],
      marks,
    );
  const span = (from: number, to: number): ArcTimeTurnInput => turn(from, to - from);

  test("a compaction's turn is the mark's, and the step turn just before it is not", () => {
    const r = computeArcTime({
      ...coveringInput,
      timeline: twoSteps([{ kind: "compact", at_ms: im(10, 12), note: "397050 > 300000" }]),
      ledger: rows(2),
      // step 1's turn ends 5 s past its done; the compaction turn opens 4 s
      // before the mark and ends 56 s after it; step 2's turn.
      transcript: [span(im(0, 30), im(10, 5)), span(im(10, 8), im(11, 8)), span(im(11, 10), im(20, 5))],
    });
    const marks = r.stages[0].items.flatMap((i) => (i.kind === "mark" ? [i] : []));
    expect(marks.map((m) => m.turns.map((t) => t.index))).toEqual([[1]]);
    const steps = stepItems(r);
    expect(steps.map((s) => s.turns.map((t) => [t.index, t.wholeMs]))).toEqual([[[0, null]], [[2, null]]]);
  });

  test("a step turn's wrap-up stays with it; a long run past its done is shared with the next", () => {
    const short = computeArcTime({
      ...coveringInput,
      timeline: twoSteps([]),
      ledger: rows(2),
      transcript: [span(im(0, 30), im(10, 5))],
    });
    expect(stepItems(short)[1].turns).toHaveLength(0);

    const longer = span(im(0, 30), im(13));
    const r = computeArcTime({ ...coveringInput, timeline: twoSteps([]), ledger: rows(2), transcript: [longer] });
    const [one, two] = stepItems(r);
    expect(two.turns).toHaveLength(1);
    expect(two.turns[0].activeMs).toBeGreaterThan(0);
    expect(one.turns[0].activeMs + two.turns[0].activeMs).toBe(longer.activeMs);
    expect(two.turns[0].wholeMs).toBe(longer.activeMs);
  });
});

describe("median", () => {
  test("odd, even and empty", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(3);
    expect(median([])).toBeNull();
  });
});

describe("compactNoteText", () => {
  test("token counts read in thousands; anything else verbatim", () => {
    expect(compactNoteText("397050 > 300000")).toBe("397k > 300k");
    expect(compactNoteText("compacted at 0.73 > 0.60")).toBe("compacted at 0.73 > 0.60");
  });
});
