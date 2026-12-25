/**
 * The track's derivation is pure, so it is a table: the feed's fields in, the
 * phase and states out.
 */

import { describe, expect, test } from "bun:test";

import {
  ARC_ASKED_WORD,
  ARC_CELL_WIDEST_FRACTION,
  ARC_CELL_NONE_WORD,
  ARC_CELL_WIDEST_WORD,
  arcCellRestClause,
  arcCellState,
  arcCellWord,
  arcCellTip,
  arcModelStop,
  arcReading,
  arcSessionPurpose,
  arcTrackModel,
  arcTrackSteps,
  arcWordCountsSteps,
  tickState,
  type ArcPhase,
  type ArcTrackInput,
  type ArcTrackModel,
} from "../tug-arc-track";
import { arcPhaseWord } from "@/components/arcs/arc-phase-mark";
import { ARC_JOIN_READY_CELL_WORD } from "@/lib/arc-join-register";
import { reauditCellReading } from "@/lib/reaudit-row";
import { PLANNED_KIND_SENTENCE } from "@/lib/arc-meta-facts";

const PLAN = { brief: "/b", plan: "/p" };
const steps = (done: number, current: number | null, total: number) =>
  Array.from({ length: total }, (_, i) => ({
    title: `s${i + 1}`,
    status: i < done ? "done" : i + 1 === current ? "in progress" : "pending",
  }));

describe("arcTrackModel", () => {
  const cases: Array<[string, ArcTrackInput, ArcPhase, boolean]> = [
    ["a brief alone is the brief phase", { documents: { brief: "/b" } }, "brief", false],
    ["devise on the arc", { documents: { brief: "/b" }, arc: { stage: "devise" } }, "devise", false],
    ["review on the arc", { documents: PLAN, arc: { stage: "review" }, steps: steps(0, null, 4) }, "review", false],
    ["a plan nobody has begun, no arc, is review", { documents: PLAN, steps: steps(0, null, 4) }, "review", false],
    ["implement, a step in progress", { documents: PLAN, arc: { stage: "implement" }, steps: steps(1, 2, 4), stage: "implementing" }, "implement", false],
    ["a hand-driven walk is implement", { documents: PLAN, steps: steps(1, 2, 4), stage: "working" }, "implement", false],
    ["every step done is the join", { documents: PLAN, steps: steps(4, null, 4), stage: "draft-ready" }, "join", false],
    ["a walked plan is under audit until the stage moves", { documents: PLAN, steps: steps(4, null, 4), stage: "working" }, "audit", false],
    // The one the report was about: every git fact says joinable, and the run
    // that produced them is still in its test sweep.
    ["a joinable arc whose holder is still working is under audit", { documents: PLAN, steps: steps(4, null, 4), stage: "ready", holdersBusy: true }, "audit", false],
    ["and reads the join the moment that holder goes quiet", { documents: PLAN, steps: steps(4, null, 4), stage: "ready", holdersBusy: false }, "join", false],
    // The seam the wheel leaves: implement's last step is committed and the
    // audit stage is not seated yet, so nobody is busy and git says joinable.
    ["an arc still rotating has not arrived", { documents: PLAN, arc: { stage: "implement" }, steps: steps(4, null, 4), stage: "ready" }, "audit", false],
    ["the audit stage draws in the audit cell", { documents: PLAN, arc: { stage: "audit" }, steps: steps(4, null, 4), stage: "ready" }, "audit", false],
    ["and the arc calling itself done is the join", { documents: PLAN, arc: { stage: "audit", done: true }, steps: steps(4, null, 4), stage: "audited" }, "join", false],
    // Every git fact says joinable, and the stop says where it happened: the
    // strip lights the cell the stop names, not the one git would.
    ["a stopped audit lights the audit cell, not the join", { documents: PLAN, arc: { stage: "audit", stopped: "audit did not mark", stopped_stage: "audit" }, steps: steps(4, null, 4), stage: "ready" }, "audit", false],
    ["a stopped implement at a joinable stage stays in implement", { documents: PLAN, arc: { stage: "implement", stopped: "stopped by user", stopped_stage: "implement" }, steps: steps(4, null, 4), stage: "ready" }, "implement", false],
    ["no documents and no arc is direct, in implement", { stage: "working" }, "implement", true],
    ["a direct arc offered its join", { stage: "draft-ready" }, "join", true],
    // A direct arc's task list IS a plan document, so nothing about the
    // documents' presence can tell the two routes apart. `taskList` is the
    // server's reading of the document's own shape, and it is what does.
    ["a task list is direct, in implement before any step opens", { documents: { plan: "/p" }, taskList: true, steps: steps(0, null, 3), stage: "working" }, "implement", true],
    ["a direct arc mid-walk", { documents: { plan: "/p" }, taskList: true, steps: steps(1, 2, 3), stage: "implementing" }, "implement", true],
    ["a direct arc that walked its list is under audit", { documents: { plan: "/p" }, taskList: true, steps: steps(3, null, 3), stage: "working" }, "audit", true],
    ["a direct arc still under audit while its holder works", { documents: { plan: "/p" }, taskList: true, steps: steps(3, null, 3), stage: "ready", holdersBusy: true }, "audit", true],
    // The same document shape WITHOUT the task-list reading is a devised plan
    // adopted onto a briefless arc — which stands at review, as it always has.
    ["a devised plan with no brief still reads review", { documents: { plan: "/p" }, steps: steps(0, null, 3), stage: "working" }, "review", false],
  ];
  for (const [name, input, phase, direct] of cases) {
    test(name, () => {
      const model = arcTrackModel(input);
      expect(model.phase).toBe(phase);
      expect(model.direct).toBe(direct);
    });
  }

  test("a stop lands in the stage it stopped in, and paints that cell", () => {
    const model = arcTrackModel({
      documents: PLAN,
      arc: { stage: "implement", stopped: "card closed", stopped_stage: "implement" },
      steps: steps(6, 7, 10),
      stage: "working",
    });
    expect(model.phase).toBe("implement");
    expect(model.stopped).toBe("card closed");
    expect(arcCellState(model, "implement")).toBe("stopped");
    expect(arcCellState(model, "review")).toBe("done");
    expect(arcCellState(model, "join")).toBe("pending");
    expect(model.steps).toEqual({
      total: 10,
      done: 6,
      current: 7,
      withdrawn: new Set(),
      closed: new Set([1, 2, 3, 4, 5, 6]),
    });
  });
});

/**
 * Which cells the strip draws, and what decides it.
 *
 * The two sets differ by devise and review alone, and an arc's kind is a
 * recorded fact its log wrote when it opened. It used to be inferred from
 * `direct` — no run record, no brief, no devised plan — on the premise that
 * only the planned route wrote a brief. Both doors write one now, and a
 * wheel-driven arc always has a run record, so that inference read every arc
 * as planned and drew a plain one two cells it never had.
 *
 * So the recorded kind is taken at its word over any document reading, and
 * the old derivation survives only where there is no record to read.
 */
describe("the cell set the recorded kind chooses", () => {
  const cases: Array<[string, ArcTrackInput, boolean]> = [
    // The kind is taken at its word, against documents that say otherwise.
    ["planned with no brief and no plan still draws six", { arcKind: "planned", stage: "working" }, true],
    ["planned over a task list still draws six", { arcKind: "planned", documents: { plan: "/p" }, taskList: true, stage: "working" }, true],
    ["plain with a brief and a devised plan still draws four", { arcKind: "plain", documents: PLAN, stage: "working" }, false],
    // [F04]'s consequence, at the shape that produced it: an arc off the plain
    // door has a brief AND a run record, so every clause of `direct` is false.
    ["plain with the brief and run record its door writes draws four", { arcKind: "plain", documents: { brief: "/b", plan: "/p" }, taskList: true, arc: { stage: "implement" }, steps: steps(1, 2, 3), stage: "implementing" }, false],
    // And with no record, the derivation is exactly what it always was.
    ["a pre-kind arc with a brief and a devised plan falls back to six", { documents: PLAN, stage: "working" }, true],
    ["a pre-kind arc with nothing falls back to four", { stage: "working" }, false],
    ["a pre-kind arc on a task list falls back to four", { documents: { plan: "/p" }, taskList: true, stage: "working" }, false],
  ];
  for (const [name, input, planned] of cases) {
    test(name, () => {
      expect(arcTrackModel(input).planned).toBe(planned);
    });
  }

  test("the kind moves the cell set without moving `direct`", () => {
    // The two axes are independent, and this is the pair that proves it: the
    // same hand-worked input reads `direct` both times, and only the recorded
    // kind decides whether devise and review are drawn.
    const hand: ArcTrackInput = { documents: { plan: "/p" }, taskList: true, stage: "working" };
    const plain = arcTrackModel({ ...hand, arcKind: "plain" });
    const planned = arcTrackModel({ ...hand, arcKind: "planned" });
    expect(plain.direct).toBe(true);
    expect(planned.direct).toBe(true);
    expect(plain.planned).toBe(false);
    expect(planned.planned).toBe(true);
    // The phase arm still reads off `direct`, so it is unmoved by the kind.
    expect(plain.phase).toBe(planned.phase);
  });
});

/**
 * A withdrawn step is closed but not worked, and closed rows are no longer a
 * prefix — so the count and the positions are two separate facts.
 */
describe("a withdrawn step", () => {
  const ledger = (...statuses: string[]) =>
    statuses.map((status, i) => ({ title: `s${i + 1}`, status }));

  test("counts as closed and names its own position", () => {
    expect(arcTrackSteps(ledger("done", "withdrawn", "done"))).toEqual({
      total: 3,
      done: 3,
      current: null,
      withdrawn: new Set([2]),
      closed: new Set([1, 3]),
    });
  });

  test("is closed even when it is not the last row", () => {
    const statuses = Array.from({ length: 8 }, (_, i) => (i === 6 ? "withdrawn" : "done"));
    const steps = arcTrackSteps(ledger(...statuses));
    expect(steps?.done).toBe(8);
    expect(steps?.withdrawn).toEqual(new Set([7]));
  });

  test("wears its own tick while its neighbours read done", () => {
    const statuses = Array.from({ length: 8 }, (_, i) => (i === 6 ? "withdrawn" : "done"));
    const model = arcTrackModel({ documents: PLAN, steps: ledger(...statuses), stage: "working" });
    expect(tickState(model, 6)).toBe("done");
    expect(tickState(model, 7)).toBe("withdrawn");
    expect(tickState(model, 8)).toBe("done");
  });

  test("still leaves the plan walked, so the phase is the audit", () => {
    const statuses = Array.from({ length: 8 }, (_, i) => (i === 6 ? "withdrawn" : "done"));
    const model = arcTrackModel({ documents: PLAN, steps: ledger(...statuses), stage: "working" });
    expect(model.phase).toBe("audit");
  });
});

/**
 * The step in hand is the one reading the strip must never lose. A count
 * cannot carry it: a run that closes a later step first leaves `done` counting
 * rows that are not the first rows, and a prefix test then paints the tick
 * somebody is working as finished.
 */
describe("a step closed out of order", () => {
  const ledger = (...statuses: string[]) =>
    statuses.map((status, i) => ({ title: `s${i + 1}`, status }));

  test("does not take the tick in hand down with it", () => {
    // 1-3 done, 4 in hand, 5 closed early: `done` counts 4, so `n <= done`
    // would call tick 4 finished while it is the live one.
    const model = arcTrackModel({
      documents: PLAN,
      steps: ledger("done", "done", "done", "in progress", "done", "pending"),
      stage: "working",
    });
    expect(model.steps?.done).toBe(4);
    expect(tickState(model, 4)).toBe("active");
    expect(tickState(model, 5)).toBe("done");
    expect(tickState(model, 6)).toBe("pending");
  });
});

/**
 * The one derivation every face that speaks the phase reads. Pure over the
 * model, so the words are a table and the `live` bit is read off inputs
 * separately — the two questions are "which word for this phase and state"
 * and "which state is this arc in", and conflating them was the old line's
 * whole fault.
 */
describe("arcReading", () => {
  const model = (over: Partial<ArcTrackModel>): ArcTrackModel => ({
    direct: false,
    planned: true,
    phase: "implement",
    stopped: null,
    stoppedWhy: null,
    waiting: null,
    live: false,
    steps: null,
    ...over,
  });

  // Every phase, both ways. The four that read the same either way say so by
  // repeating themselves, which is the fact rather than an omission.
  const words: Array<[ArcPhase, string, string]> = [
    ["brief", "Briefed", "Briefed"],
    ["devise", "Devising", "Devising"],
    ["review", "Reviewing", "Awaiting review"],
    ["implement", "Executing", "Executing"],
    ["audit", "Auditing", "Awaiting audit"],
    ["join", "Finished", "Finished"],
  ];
  for (const [phase, alive, resting] of words) {
    test(`${phase} reads ${alive} live and ${resting} at rest`, () => {
      expect(arcReading(model({ phase, live: true })).word).toBe(alive);
      expect(arcReading(model({ phase, live: false })).word).toBe(resting);
    });
  }

  test("the fraction follows the verb while a step is in hand", () => {
    const reading = arcReading(
      model({ phase: "implement", live: true, steps: arcTrackSteps(steps(2, 3, 6)) }),
    );
    expect(reading.word).toBe("Executing");
    expect(reading.fraction).toBe("3/6");
  });

  // The case the fraction rule exists for: the ledger is walked, no step is
  // in hand, and a count after the verb would read as progress through an
  // audit that has no steps.
  test("a walked ledger under audit reads Auditing, not Auditing 6/6", () => {
    const walked = arcTrackModel({
      documents: PLAN,
      steps: steps(6, null, 6),
      stage: "ready",
      holdersBusy: true,
    });
    expect(walked.phase).toBe("audit");
    expect(walked.live).toBe(true);
    expect(arcReading(walked)).toEqual({ word: "Auditing", fraction: null });
  });

  // The worded mark's half of the same rule — the Workspaces rail row, which
  // read `6/6` under audit because the count kept its box and the word did not.
  test("a worded reading counts steps through the walk and not after it", () => {
    const walking = arcTrackModel({
      documents: PLAN,
      arc: { stage: "implement" },
      steps: steps(2, 3, 6),
      stage: "implementing",
    });
    expect(arcWordCountsSteps(walking)).toBe(true);
    // Between two steps nothing is in hand, and the count must not blink off.
    const seam = arcTrackModel({
      documents: PLAN,
      arc: { stage: "implement" },
      steps: steps(3, null, 6),
      stage: "implementing",
    });
    expect(seam.phase).toBe("implement");
    expect(arcWordCountsSteps(seam)).toBe(true);
    const auditing = arcTrackModel({
      documents: PLAN,
      steps: steps(6, null, 6),
      stage: "ready",
      holdersBusy: true,
    });
    expect(arcCellWord(auditing)).toBe("Auditing");
    expect(arcWordCountsSteps(auditing)).toBe(false);
    // A stop inside the walk keeps its count; one after the walk has none.
    const stoppedWalking = arcTrackModel({
      documents: PLAN,
      arc: { stage: "implement", stopped: "stalled", stopped_stage: "implement" },
      steps: steps(2, 3, 6),
      stage: "working",
    });
    expect(arcWordCountsSteps(stoppedWalking)).toBe(true);
    const stoppedAuditing = arcTrackModel({
      documents: PLAN,
      arc: { stage: "audit", stopped: "stalled", stopped_stage: "audit" },
      steps: steps(6, null, 6),
      stage: "ready",
    });
    expect(arcWordCountsSteps(stoppedAuditing)).toBe(false);
  });

  // A stop outranks the phase entirely: the word is `Stopped`, the reason is
  // the log's own word left as written, and where it stopped is the red cell
  // on the strip rather than anything on the line.
  test("a stop reads the reason word off the record, and where and why beside it", () => {
    const stopped = arcTrackModel({
      documents: PLAN,
      arc: {
        stage: "implement",
        stopped: "stalled",
        stopped_stage: "implement",
        stopped_why: "it went quiet past its idle horizon",
      },
      steps: steps(2, 3, 6),
      stage: "working",
    });
    expect(arcReading(stopped)).toEqual({ word: "Stalled", fraction: null });
    expect(arcModelStop(stopped)).toEqual({
      kind: "failed",
      word: "Stalled",
      why: "in implement, it went quiet past its idle horizon",
    });
    expect(stopped.stoppedWhy).toBe("it went quiet past its idle horizon");
    expect(stopped.live).toBe(false);
  });

  test("an older server's stop carries no sentence, and that is not an error", () => {
    const stopped = arcTrackModel({
      documents: PLAN,
      arc: { stage: "review", stopped: "lint", stopped_stage: "review" },
      steps: steps(0, null, 4),
      stage: "working",
    });
    expect(arcReading(stopped).word).toBe("Lint");
    expect(arcModelStop(stopped)?.why).toBe("in review");
    expect(stopped.stoppedWhy).toBeNull();
  });
});

/**
 * The wait rides the model the same way the stop's sentence does: composed
 * server-side, read here, and never derived from any other field.
 */
describe("the wait the wheel published", () => {
  const WAIT =
    "1 background job open (bash, 23 min) since a step closed — the wheel prompts past it at 2 min";

  test("an arc the wheel is waiting on carries the sentence", () => {
    const model = arcTrackModel({
      documents: PLAN,
      arc: { stage: "implement", waiting: WAIT },
      steps: steps(3, 4, 10),
      stage: "working",
    });
    expect(model.waiting).toBe(WAIT);
  });

  test("an arc nobody is waiting on carries null, and so does a card with no arc", () => {
    expect(
      arcTrackModel({ documents: PLAN, arc: { stage: "implement" }, stage: "working" }).waiting,
    ).toBeNull();
    expect(arcTrackModel({ documents: PLAN, stage: "working" }).waiting).toBeNull();
  });

  test("the active cell's hover carries it on its own line, and no other cell does", () => {
    const model = arcTrackModel({
      documents: PLAN,
      arc: { stage: "implement", waiting: WAIT },
      steps: steps(3, 4, 10),
      stage: "working",
    });
    expect(arcCellTip(model, "implement", "active")).toBe(
      `Executing · 3 of 10 steps closed\n${WAIT}`,
    );
    expect(arcCellTip(model, "review", "done")).toBe("Reviewed");
    expect(arcCellTip(model, "join", "pending")).toBe("Not yet joined");
  });
});

/**
 * `live` is the bit the two done-*to*-an-arc phases read, and it is derived
 * from the same two facts `arrived` is: a run in flight, or a holder mid-turn.
 */
describe("the live bit", () => {
  test("a run in flight is live", () => {
    expect(arcTrackModel({ documents: PLAN, arc: { stage: "review" } }).live).toBe(true);
  });

  test("a plan nobody is reading is not, and says Awaiting review", () => {
    const resting = arcTrackModel({ documents: PLAN, steps: steps(0, null, 4) });
    expect(resting.phase).toBe("review");
    expect(resting.live).toBe(false);
    expect(arcReading(resting).word).toBe("Awaiting review");
  });

  test("a busy holder with no run is live", () => {
    expect(
      arcTrackModel({ documents: PLAN, steps: steps(0, null, 4), holdersBusy: true }).live,
    ).toBe(true);
  });

  test("a stopped run is not live, and neither is a finished one", () => {
    expect(
      arcTrackModel({
        documents: PLAN,
        arc: { stage: "review", stopped: "lint", stopped_stage: "review" },
      }).live,
    ).toBe(false);
    expect(
      arcTrackModel({ documents: PLAN, arc: { stage: "audit", done: true }, stage: "audited" }).live,
    ).toBe(false);
  });

  // Implement is not one of the two: a hand-worked arc between turns is still
  // in its implementing phase, and nobody is waiting on anything.
  test("implement reads the same at rest as in flight", () => {
    const resting = arcTrackModel({
      documents: PLAN,
      steps: steps(1, 2, 4),
      stage: "working",
    });
    expect(resting.live).toBe(false);
    expect(arcReading(resting)).toEqual({ word: "Executing", fraction: "2/4" });
  });
});

/**
 * The cells' three-form grammar ([B09]): `Not yet <past participle>` before,
 * the verb in progress during, the participle after. Held as a table so a
 * reader learns the pattern once, and tested as one for the same reason.
 */
describe("arcCellTip", () => {
  const model = (over: Partial<ArcTrackModel>): ArcTrackModel => ({
    direct: false,
    planned: false,
    phase: "implement",
    stopped: null,
    stoppedWhy: null,
    waiting: null,
    live: false,
    steps: null,
    ...over,
  });

  const forms: Array<[ArcPhase, string, string, string]> = [
    ["brief", "Not yet briefed", "Briefed", "Briefed"],
    ["devise", "Not yet devised", "Devising", "Devised"],
    ["review", "Not yet reviewed", "Reviewing", "Reviewed"],
    ["implement", "Not yet executed", "Executing", "Executed"],
    ["audit", "Not yet audited", "Auditing", "Audited"],
    // The join cell says what is LEFT: `Finished` alone on a cell reads as
    // though the arc were over, and the arc is over when it has joined.
    ["join", "Not yet joined", "Finished — the join is next", "Joined"],
  ];
  for (const [phase, pending, active, done] of forms) {
    test(`${phase}: ${pending} · ${active} · ${done}`, () => {
      const live = model({ phase, live: true });
      expect(arcCellTip(live, phase, "pending")).toBe(pending);
      expect(arcCellTip(live, phase, "active")).toBe(active);
      expect(arcCellTip(live, phase, "done")).toBe(done);
    });
  }

  test("the two phases that rest say so on their cells too", () => {
    const resting = model({ live: false });
    expect(arcCellTip(resting, "review", "active")).toBe("Awaiting review");
    expect(arcCellTip(resting, "audit", "active")).toBe("Awaiting audit");
  });

  // The one cell with ticks under it is the one that counts them.
  test("the implement cell counts, in the participle's own grammar", () => {
    const walking = model({ live: true, steps: arcTrackSteps(steps(3, 4, 6)) });
    expect(arcCellTip(walking, "implement", "active")).toBe(
      "Executing · 3 of 6 steps closed",
    );
    expect(arcCellTip(walking, "implement", "done")).toBe("Executed · 6 steps");
    const one = model({ steps: arcTrackSteps(steps(1, null, 1)) });
    expect(arcCellTip(one, "implement", "done")).toBe("Executed · 1 step");
    // A plan the entry carries no ledger for keeps the bare participles.
    expect(arcCellTip(model({ live: true }), "implement", "active")).toBe("Executing");
    expect(arcCellTip(model({}), "implement", "done")).toBe("Executed");
  });

  /**
   * A stop happened while somebody was at it, so a stopped cell takes the
   * LIVE word whatever the model's `live` bit reads — `Reviewing — stopped: …`
   * and never `Awaiting review — stopped: …`, which would say nobody was
   * there when the thing that stopped was the person who was.
   */
  test("a stopped cell says what was being done, and the stop's own sentence", () => {
    const stopped = arcTrackModel({
      documents: PLAN,
      arc: {
        stage: "review",
        stopped: "lint",
        stopped_stage: "review",
        stopped_why: "the plan does not lint",
      },
      steps: steps(0, null, 4),
      stage: "working",
    });
    expect(stopped.live).toBe(false);
    expect(arcCellState(stopped, "review")).toBe("stopped");
    expect(arcCellTip(stopped, "review", "stopped")).toBe(
      "Reviewing — stopped: the plan does not lint",
    );
  });

  test("an older server's stop falls back to the log's word", () => {
    const stopped = arcTrackModel({
      documents: PLAN,
      arc: { stage: "review", stopped: "lint", stopped_stage: "review" },
      steps: steps(0, null, 4),
      stage: "working",
    });
    expect(arcCellTip(stopped, "review", "stopped")).toBe("Reviewing — stopped: lint");
  });

  test("the Devise cell of a planned arc says what the kind means, on a second line", () => {
    const planned = model({ planned: true });
    expect(arcCellTip(planned, "devise", "done")).toBe(`Devised\n${PLANNED_KIND_SENTENCE}`);
    expect(arcCellTip(planned, "review", "done")).toBe("Reviewed");
    expect(arcCellTip(model({ planned: false }), "devise", "pending")).toBe("Not yet devised");
  });
});

/**
 * The Z2 ARC cell, which shows a word only when it has no numbers — the same
 * vocabulary as the line, cut to what 18ch will hold.
 */
describe("the Z2 cell's word", () => {
  const face = (over: Partial<ArcTrackModel>): ArcTrackModel => ({
    direct: false,
    planned: true,
    phase: "implement",
    stopped: null,
    stoppedWhy: null,
    waiting: null,
    live: false,
    steps: null,
    ...over,
  });

  test("it is the line's own word for a phase", () => {
    expect(arcCellWord(face({ phase: "review", live: true }))).toBe("Reviewing");
    expect(arcCellWord(face({ phase: "implement", live: true }))).toBe("Executing");
    expect(arcCellWord(face({ phase: "implement", live: false }))).toBe("Executing");
    expect(arcCellWord(face({ phase: "join" }))).toBe("Finished");
  });

  // The two resting clauses are the line's, not the cell's: the cell cannot
  // hold `Awaiting review`, so it says `Review`, and the line beside it keeps
  // the clause. Live, the cell reads the line's own verb.
  test("the two resting clauses are one word on the cell", () => {
    expect(arcCellWord(face({ phase: "review", live: false }))).toBe("Review");
    expect(arcCellWord(face({ phase: "audit", live: false }))).toBe("Audit");
    expect(arcReading(face({ phase: "review", live: false })).word).toBe("Awaiting review");
    expect(arcReading(face({ phase: "audit", live: false })).word).toBe("Awaiting audit");
    expect(arcCellWord(face({ phase: "audit", live: true }))).toBe("Auditing");
  });

  // What the cell cut is not lost: the clause it shortened is what the cell's
  // accessible label reads back ([B04]), and every reading the cell says in
  // the line's own words has nothing to read back.
  test("the shortened clause is available to the face that has room for it", () => {
    expect(arcCellRestClause(face({ phase: "review", live: false }))).toBe("Awaiting review");
    expect(arcCellRestClause(face({ phase: "audit", live: false }))).toBe("Awaiting audit");
    expect(arcCellRestClause(face({ phase: "review", live: true }))).toBeNull();
    expect(arcCellRestClause(face({ phase: "implement", live: false }))).toBeNull();
    expect(arcCellRestClause(face({ phase: "join" }))).toBeNull();
    // A stop's reason is already a run of the label's own; a cut is the whole
    // reading. Neither is a clause the cell shortened.
    expect(
      arcCellRestClause(face({ phase: "audit", live: false, stopped: "stalled" })),
    ).toBeNull();
    expect(
      arcCellRestClause(face({ phase: "audit", live: false, direct: true, steps: null })),
    ).toBeNull();
  });

  // The reading set is closed, and the cell's box is set from its widest
  // member ([D168]): every word the cell can be asked to hold is enumerated
  // here, against the declaration the cell sizes itself from. A word added to
  // a table that outgrows the declaration fails this, which is the one edit
  // the declaration exists to be one step away from. The other direction is
  // pinned too: the declared widest is a word the cell really says, so the
  // declaration cannot drift into a reservation for nothing.
  //
  // This is the CHEAP half of the guard, and it is cheap in a way worth
  // naming: characters are not pixels, and two words of a length can differ
  // by several of them in the cell's proportional face — `Reviewing` renders
  // 2.69px wider than `Executing`, which is how a box declared from the
  // second grew every time the first was live. The rendered box is pinned by
  // `at0484-arc-z2-instrument`, which walks the tie. What this test catches
  // is the other failure, and the more likely one: a word added to a table
  // that is simply longer than anything the declaration has seen.
  test("every reading the cell can show fits its declared widest word", () => {
    const PHASES: readonly ArcPhase[] = ["brief", "devise", "review", "implement", "audit", "join"];
    const readings = new Set<string>();
    for (const phase of PHASES) {
      readings.add(arcCellWord(face({ phase, live: true })));
      readings.add(arcCellWord(face({ phase, live: false })));
    }
    readings.add(arcCellWord(face({ stopped: "stalled", stoppedWhy: "why" })));
    readings.add(arcCellWord(face({ stopped: "needs a decision", stoppedWhy: "why" })));
    readings.add(arcCellWord(face({ direct: true, planned: false, steps: null })));
    readings.add(ARC_JOIN_READY_CELL_WORD);
    // The engine's re-audit readings, a run and a wait.
    for (const restamp of [{ running_since: "t", phase: "verifying" }, { phase: "waiting" }]) {
      const reading = reauditCellReading(restamp);
      if (reading !== null) readings.add(reading.word);
    }
    // And the word the cell says with no arc at all, which sits in the same
    // box: binding an arc changes the reading, never the cell.
    readings.add(ARC_CELL_NONE_WORD);
    expect(readings).toContain("None");
    expect(readings).toContain("Stopped");
    expect(readings).toContain("Cut");
    expect(readings).toContain("Review");
    expect(readings).toContain("Audit");
    expect(readings).toContain("Reviewing");
    expect(readings).toContain("Waiting");
    expect(readings).toContain(ARC_CELL_WIDEST_WORD);
    for (const word of readings) {
      expect(word.length, `${word} is wider than ${ARC_CELL_WIDEST_WORD}`).toBeLessThanOrEqual(
        ARC_CELL_WIDEST_WORD.length,
      );
    }
  });

  // The same closure for the numerals: every fraction shape up to `99/99` is
  // no wider, in characters, than the declared shape, and no fraction the
  // cell shows carries a zero numerator ([B03]) or a numerator past its total.
  test("every fraction shape up to 99/99 fits its declared widest shape", () => {
    for (let total = 1; total <= 99; total++) {
      for (let current = 1; current <= total; current++) {
        const shape = `${current}/${total}`;
        expect(shape.length, shape).toBeLessThanOrEqual(ARC_CELL_WIDEST_FRACTION.length);
      }
    }
    expect("99/99".length).toBe(ARC_CELL_WIDEST_FRACTION.length);
  });

  // The clause the cell cannot hold: the reason is on the placard one press
  // away, and the cell says only that there is one.
  test("a stop is one word here, not the line's whole clause", () => {
    const stopped = arcTrackModel({
      documents: PLAN,
      arc: { stage: "implement", stopped: "stalled", stopped_stage: "implement" },
      steps: steps(2, 3, 6),
      stage: "working",
    });
    expect(arcReading(stopped).word).toBe("Stalled");
    expect(arcCellWord(stopped)).toBe("Stopped");
  });

  // A stop the user made is no fault: no register calls it one, and the cell
  // and tick it stopped in are lit in ink rather than in danger.
  test("an arc the user stopped reads as theirs in every register", () => {
    const yours = arcTrackModel({
      documents: PLAN,
      arc: {
        stage: "implement",
        stopped: "stopped by user",
        stopped_stage: "implement",
        stopped_why: "you stopped it",
      },
      steps: steps(2, 3, 6),
      stage: "working",
    });
    expect(arcModelStop(yours)).toEqual({
      kind: "yours",
      word: "You stopped it",
      why: "in implement",
    });
    expect(arcCellState(yours, "implement")).toBe("paused");
    expect(tickState(yours, 3)).toBe("paused");
    expect(arcCellTip(yours, "implement", "paused")).toEndWith("— you stopped it");
    const taken = arcTrackModel({
      documents: PLAN,
      arc: { stage: "review", stopped: "card taken", stopped_stage: "review" },
    });
    expect(arcReading(taken).word).toBe("You took the card back");
    expect(arcCellState(taken, "review")).toBe("paused");
  });

  // An ask is a question waiting, not a fault: every register says `Asked`,
  // and the cell and tick it stopped in wear the attention state, never the
  // stop's.
  test("an arc stopped on its question reads Asked in every register", () => {
    const asked = arcTrackModel({
      documents: PLAN,
      arc: {
        stage: "audit",
        stopped: "needs a decision",
        stopped_stage: "audit",
        stopped_why: "it met a decision that is yours to make, so it stopped rather than asking",
      },
      steps: steps(6, null, 6),
      stage: "working",
    });
    expect(arcReading(asked)).toEqual({ word: ARC_ASKED_WORD, fraction: null });
    expect(arcCellWord(asked)).toBe("Asked");
    expect(arcPhaseWord(asked)).toBe("Asked · in audit");
    expect(arcSessionPurpose(asked)).toBe("Asked — waiting on your answer");
    expect(arcCellState(asked, "audit")).toBe("asked");
    expect(arcCellTip(asked, "audit", "asked")).toContain("asked: a decision waits on your answer");
    // Mid-walk, the step it asked on wears the same state.
    const midWalk = arcTrackModel({
      documents: PLAN,
      arc: { stage: "implement", stopped: "needs a decision", stopped_stage: "implement" },
      steps: steps(2, 3, 6),
      stage: "working",
    });
    expect(tickState(midWalk, 3)).toBe("asked");
    expect(arcCellState(midWalk, "implement")).toBe("asked");
  });

  test("an arc with no ledger at all reads Cut", () => {
    const direct = arcTrackModel({ documents: {}, stage: "working" });
    expect(direct.direct).toBe(true);
    expect(arcCellWord(direct)).toBe("Cut");
  });

  // `Cut` is the branch and nothing else. A hand-worked arc that wrote itself
  // a task list has a ledger, so the cell owes it the phase word — it shows a
  // fraction while it walks one, and this once it stops.
  test("a hand-worked arc that wrote a task list is not a cut", () => {
    const walked = arcTrackModel({
      documents: { plan: "/tasks" },
      taskList: true,
      steps: steps(4, null, 4),
      stage: "working",
    });
    expect(walked.direct).toBe(true);
    expect(walked.phase).toBe("audit");
    expect(arcCellWord(walked)).toBe("Audit");
  });
});

/**
 * The compact register — the masthead's mark and the Arcs card's rows — reads
 * the same word, with the stop naming the phase its glyph gave up.
 */
describe("the mark's word", () => {
  test("it is the line's word while the arc runs", () => {
    const walking = arcTrackModel({
      documents: PLAN,
      arc: { stage: "implement" },
      steps: steps(1, 2, 4),
      stage: "implementing",
    });
    expect(arcPhaseWord(walking)).toBe("Executing");
    expect(
      arcPhaseWord(arcTrackModel({ documents: PLAN, steps: steps(4, null, 4), stage: "working" })),
    ).toBe("Awaiting audit");
  });

  // The glyph is the stop's own by then, so the phase is nowhere else in
  // the reading — unlike the line, whose track lights the cell it stopped in.
  test("a stop names the phase the glyph stopped showing", () => {
    const stopped = arcTrackModel({
      documents: PLAN,
      arc: { stage: "review", stopped: "stalled", stopped_stage: "review" },
      steps: steps(0, null, 4),
      stage: "working",
    });
    expect(arcPhaseWord(stopped)).toBe("Stalled · in review");
  });
});

/**
 * The description line's register: what the SESSION seated on the arc is here
 * to do. The rung exists because a wheel-seated stage session reaches it — the
 * two rungs above it are facts about the user typing, and a stage session's
 * only submission is the `/tugplug:arc-…` command neither of them reads.
 */
describe("a seated session's purpose", () => {
  const model = (over: Partial<ArcTrackModel>): ArcTrackModel => ({
    direct: false,
    planned: true,
    phase: "implement",
    stopped: null,
    stoppedWhy: null,
    waiting: null,
    live: false,
    steps: null,
    ...over,
  });

  // Every phase, so a phase added to the union cannot reach the description
  // line with nothing to say — which is the failure this rung was added for.
  const purposes: Array<[ArcPhase, string]> = [
    ["brief", "Writing the brief"],
    ["devise", "Devising a plan"],
    ["review", "Reviewing the plan"],
    ["implement", "Executing the plan"],
    ["audit", "Auditing the branch"],
    ["join", "Finished — the join is next"],
  ];
  for (const [phase, purpose] of purposes) {
    test(`${phase} is for ${purpose.toLowerCase()}`, () => {
      expect(arcSessionPurpose(model({ phase }))).toBe(purpose);
    });
  }

  // Both ways round, because a purpose is what the session is FOR and that
  // does not change when the work pauses — unlike the cell's own reading,
  // where two phases read differently at rest.
  test("it reads the same live and at rest", () => {
    for (const [phase] of purposes) {
      expect(arcSessionPurpose(model({ phase, live: true }))).toBe(
        arcSessionPurpose(model({ phase, live: false })),
      );
    }
  });

  // The one phase where the two kinds do different work under one phase word.
  test("a plain arc walks a task list where a planned one implements a plan", () => {
    expect(arcSessionPurpose(model({ phase: "implement", planned: false }))).toBe(
      "Walking the task list",
    );
    expect(arcSessionPurpose(model({ phase: "implement", planned: true }))).toBe(
      "Executing the plan",
    );
  });

  // Only at implement: the kind is what the ledger IS, and no other stage
  // reads it.
  test("the kind changes no other stage's sentence", () => {
    for (const [phase, purpose] of purposes) {
      if (phase === "implement") continue;
      expect(arcSessionPurpose(model({ phase, planned: false }))).toBe(purpose);
    }
  });

  // A stopped session is not doing the thing its stage is named for, and it
  // says so in the same words the line does.
  test("a stop outranks the purpose, in the line's own words", () => {
    const stopped = model({ phase: "devise", stopped: "stalled" });
    expect(arcSessionPurpose(stopped)).toBe("Stalled · in devise");
    expect(arcSessionPurpose(stopped).startsWith(arcReading(stopped).word)).toBe(true);
  });

  // The floor is a floor: no model reaches the description line empty.
  test("no phase, kind, or liveness yields an empty line", () => {
    for (const [phase] of purposes) {
      for (const planned of [true, false]) {
        for (const live of [true, false]) {
          expect(arcSessionPurpose(model({ phase, planned, live })).length).toBeGreaterThan(0);
        }
      }
    }
  });
});
