/**
 * The arc track's model — what an arc's whole life reads as, derived from the
 * fields the changeset feed already carries.
 *
 * {@link arcTrackModel} reads `documents`, `arc`, `steps`, and `stage`, and
 * {@link arcTrackModelFromEntry} adapts a wire entry to it. Everything here is
 * pure, so the derivation is a table test rather than a DOM one. `TugArcTrack`
 * draws the model and re-exports it; lib readers that only need the model —
 * the arc session index, a document's arc entry — import it from here.
 *
 * @module lib/arc-track-model
 */

import type { ArcRunState, ArcChangesetEntry, ArcStep } from "@/lib/changeset-types";
import { PLANNED_KIND_SENTENCE } from "@/lib/arc-meta-facts";
import { ARC_ASK_STOP_WORD } from "@/lib/arc-ask-question";
import {
  ARC_ASKED_WORD,
  arcStopKind,
  arcStopReading,
  type ArcStopReading,
} from "@/lib/arc-stop-reading";

/** The phases, in lifecycle order. */
export type ArcPhase = "brief" | "devise" | "review" | "implement" | "audit" | "join";
export const ARC_PHASES: readonly ArcPhase[] = [
  "brief",
  "devise",
  "review",
  "implement",
  "audit",
  "join",
];

/**
 * The phases a direct arc draws.
 *
 * An arc with no arc still has a brief: `arc create` is given a topic, and
 * that topic is what the work is against. What it never had is the devising
 * and the reviewing of a plan, so those two are the cells it does not draw.
 *
 * Leading with the ticks made the strip say two wrong things at once — the
 * first tick wore the endcap a whole cell should wear, and the join was left
 * as the one pill on a row of slivers. A brief cell brackets the ticks the way
 * the join does, and it is a fact rather than a spacer.
 *
 * The audit cell is drawn on both routes, because both verify: what a run does
 * after its last commit is the same work whoever asked for it.
 */
export const DIRECT_PHASES: readonly ArcPhase[] = [
  "brief",
  "implement",
  "audit",
  "join",
];

/**
 * A cell's state. `paused` is a stop of the user's own, `stopped` a fault,
 * `asked` a question: three states of a stopped arc, never one in three tones.
 */
export type ArcCellState = "pending" | "active" | "done" | "paused" | "stopped" | "asked";

// An ask is a stop in the record and a question in every face: nothing is
// wrong, the arc is waiting on an answer. So the cell, the line, the compact
// mark's tooltip and the notice say `Asked` in the attention tone, never the
// red a fault earns.
export { ARC_ASKED_WORD };

/** Whether the arc is stopped on its question rather than on a fault. Pure. */
export function arcAsked(model: Pick<ArcTrackModel, "stopped">): boolean {
  return model.stopped === ARC_ASK_STOP_WORD;
}

/**
 * A tick's state. Only a tick can be withdrawn — a whole phase cannot — so the
 * fifth word rides its own union rather than widening {@link ArcCellState}.
 */
export type ArcTickState = ArcCellState | "withdrawn";

/** What the feed says about an arc, as the derivation reads it. */
export interface ArcTrackInput {
  /** Which documents exist. */
  documents?: { brief?: string; plan?: string } | undefined;
  /** Whether the plan above is a task list rather than a devised plan. */
  taskList?: boolean | undefined;
  /**
   * The arc's **recorded** kind, as its log wrote it when it opened. This is
   * what decides the cell set: `planned` draws the six, `plain` draws the
   * four, whatever the documents happen to say. Absent means the record does
   * not say — a pre-kind arc — and only then is the cell set derived.
   */
  arcKind?: "plain" | "planned" | undefined;
  arc?: ArcRunState | null | undefined;
  /** The plan's ledger, in source order. */
  steps?: readonly ArcStep[] | undefined;
  /** The derived git stage: `created` | `working` | `implementing` | `ready` | `built` | `audited` | `draft-ready` | `joining` | `landing`. */
  stage?: string | null | undefined;
  /**
   * Whether any session holding this arc is still working — mid-turn, or
   * waiting on a job it launched.
   *
   * The git stage says the last round is committed on a clean worktree, which
   * is all `ready` has ever meant; it cannot say whether the run that made
   * those commits has stopped. A test sweep launched after the final commit
   * runs for minutes with the arc reading `ready` the whole time, and the
   * strip lit the join cell over work nobody had finished.
   */
  holdersBusy?: boolean | undefined;
}

export interface ArcTrackSteps {
  total: number;
  /**
   * How many steps are **closed** — `done` plus `withdrawn`. A withdrawn step
   * is over, so the fraction and the ticks on screen agree about how much of
   * the plan is behind the run.
   */
  done: number;
  /** The step in progress, 1-based, or null when none is. */
  current: number | null;
  /**
   * The 1-based positions of the withdrawn steps.
   *
   * A count cannot answer which tick is which: closed rows are no longer a
   * prefix, so with step 7 of 8 withdrawn and step 8 done, `done` alone paints
   * all eight alike and the withdrawal disappears.
   */
  withdrawn: ReadonlySet<number>;
  /**
   * The 1-based positions of the `done` steps.
   *
   * The same reason {@link withdrawn} is a set: a run that closes step 5 before
   * step 4 leaves `done` counting two rows that are not the first two, and
   * `n <= done` then paints the step in hand as finished — which is the one
   * reading this strip must never give.
   */
  closed: ReadonlySet<number>;
}

export interface ArcTrackModel {
  /**
   * No arc is driving this arc: the work is being done in the user's own
   * conversation, against the task list that session wrote.
   *
   * This is the *hand-worked* axis, and it is not the kind: it decides which
   * phase an arc reads as, never how many cells the strip draws. See
   * {@link planned} for the cell set, which the record answers directly.
   */
  direct: boolean;
  /**
   * Whether the strip draws the devise and review cells — the only two the
   * kinds differ by.
   *
   * Taken from the arc's recorded kind, which is the fact itself rather than
   * a reading of one. It used to be inferred from `direct`, on the premise
   * that a brief was the planned route's own artifact; both doors write a
   * brief now, and a wheel-driven arc always has a run record, so that
   * inference marked every arc planned and drew a plain one two cells it
   * never had. An arc whose log predates the record still falls back to it,
   * which is the only place the old derivation survives.
   */
  planned: boolean;
  phase: ArcPhase;
  /** Why the arc stopped, when it did. */
  stopped: string | null;
  /**
   * The stop's own sentence — the English for {@link stopped}'s log word,
   * composed server-side so no face keeps a second table of a vocabulary the
   * compiler already closes ([B06]). The line says the word; a hover says
   * this. `null` when the arc has not stopped, and for a word an older
   * server sent without its sentence.
   */
  stoppedWhy: string | null;
  /**
   * What the wheel is waiting for on this arc's seat, composed server-side
   * into one sentence, or `null` when it is waiting on nothing.
   *
   * The runner publishes it on every tick that decides nothing on a session
   * that is not idle, which is exactly the reading a face cannot derive: the
   * strip can see `implementing` and the step count, and neither of them says
   * that a background job launched two steps ago is what the boundary is
   * held on. There is one author for the sentence ([P02]) and this is one of
   * its two readers.
   */
  waiting: string | null;
  /**
   * Whether anybody is working this arc right now — a run in flight, or a
   * holder mid-turn.
   *
   * Read by the two phases that are things done *to* an arc rather than by
   * it ([B04]): review and audit can sit for days with nobody reading the
   * plan, and without this bit the line said `Reviewing` over exactly that.
   * Every other phase reads the same live or at rest — implement between
   * turns is still implementing.
   */
  live: boolean;
  steps: ArcTrackSteps | null;
}

/**
 * The stages that mean the work is over and the join is what is left.
 *
 * Read off `stage`, which the server derives, and never off the presence of a
 * `join` record: the join engine computes a state for every arc it can reach,
 * so an arc three steps into its plan carries one too. Presence there says the
 * engine looked, not that the arc is done.
 */
const JOIN_STAGES: ReadonlySet<string> = new Set([
  "ready",
  "built",
  "audited",
  "draft-ready",
  "joining",
  "landing",
]);

export function arcTrackSteps(steps: readonly ArcStep[] | undefined): ArcTrackSteps | null {
  if (steps === undefined || steps.length === 0) return null;
  let current: number | null = null;
  let done = 0;
  const withdrawn = new Set<number>();
  const closed = new Set<number>();
  steps.forEach((s, i) => {
    if (s.status === "done") {
      done += 1;
      closed.add(i + 1);
    } else if (s.status === "withdrawn") {
      done += 1;
      withdrawn.add(i + 1);
    } else if (s.status === "in progress" && current === null) current = i + 1;
  });
  return { total: steps.length, done, current, withdrawn, closed };
}

/** Whether the wheel is still driving a run: it has neither finished nor stopped. */
export function arcIsRunning(arc: ArcRunState | null): boolean {
  return arc !== null && arc.done !== true && arc.stopped === undefined;
}

/** The model, from what the feed carries. Pure. */
export function arcTrackModel(input: ArcTrackInput): ArcTrackModel {
  const documents = input.documents ?? {};
  const arc = input.arc ?? null;
  // Direct means no arc is driving and neither document says otherwise: a
  // plan devised against the skeleton is a plan however it came to be
  // recorded, while a task list is what a working session wrote for itself,
  // and the server tells the two apart by the document's own shape. This
  // decides the phase arm below and nothing else — the cell set reads the
  // recorded kind, because a brief no longer distinguishes the routes.
  const direct =
    arc === null &&
    documents.brief === undefined &&
    (documents.plan === undefined || input.taskList === true);
  // The recorded kind answers the cell set outright. Only an arc whose log
  // never wrote one falls through to `direct`, which is the pre-kind arc's
  // fallback and the last place that inference is trusted.
  const planned = input.arcKind !== undefined ? input.arcKind === "planned" : !direct;
  const steps = arcTrackSteps(input.steps);
  const stage = input.stage ?? null;
  const stopped = arc?.stopped ?? null;
  const stoppedWhy = arc?.stopped_why ?? null;
  const waiting = arc?.waiting ?? null;
  const begun = steps !== null && (steps.done > 0 || steps.current !== null);
  const walked = steps !== null && steps.done === steps.total;

  let phase: ArcPhase;
  // An arc still rotating has not arrived, whatever git says. Between the
  // implement stage's last step and the audit stage being seated, the branch
  // is committed on a clean worktree and every git fact reads joinable — for
  // the seconds it takes the wheel to rotate, and with a whole stage still to
  // run. `holdersBusy` cannot cover that gap, because in it nobody is working.
  const arcRunning = arcIsRunning(arc);
  const arrived = (!arcRunning && stage !== null && JOIN_STAGES.has(stage)) || arc?.done === true;
  // The same two facts `arrived` is told from, read the other way round: one
  // says the arc has got where it is going, this says somebody is moving it.
  const live = arcRunning || input.holdersBusy === true;
  // A stop is a fact about the phase it happened in, and the record names
  // that phase. It outranks the git reading: an audit that stopped has every
  // git fact saying joinable — the walk is committed on a clean worktree —
  // and lighting the join cell over it says the arc arrived somewhere it did
  // not. The stage the stop names is where the strip lights.
  const stoppedIn =
    stopped !== null && arc?.stopped_stage !== undefined && arc.done !== true
      ? stoppedPhase(arc.stopped_stage)
      : null;
  if (stoppedIn !== null) {
    phase = stoppedIn;
  } else if (arrived) {
    // Arrived by its git facts, and the run that got it here is still going:
    // the audit a run ends with is the one part of it no commit records.
    phase = input.holdersBusy === true ? "audit" : "join";
  } else if (direct) {
    // Before the first step starts there is nothing else to read: a direct
    // arc's plan is its task list, so the plan-means-review arm below would
    // seat it in a phase it does not have.
    phase = walked ? "audit" : "implement";
  } else if (arc?.stage !== undefined) {
    phase = walked ? "audit" : arcPhase(arc.stage);
  } else if (begun || stage === "implementing") {
    phase = walked ? "audit" : "implement";
  } else if (documents.plan !== undefined) {
    phase = "review";
  } else {
    phase = "brief";
  }
  return { direct, planned, phase, stopped, stoppedWhy, waiting, live, steps };
}

/**
 * The stages an arc record can name — the arc log's own `ArcStage`, each drawn
 * by the strip as a cell of the same word. The two readings below are the only
 * places a stage word becomes a phase, and they share this set so they cannot
 * come to disagree about which words the strip knows.
 */
const RECORD_STAGES: ReadonlySet<string> = new Set(["devise", "review", "implement", "audit"]);

/**
 * The cell a stop lights. `null` for a stage the strip does not draw, which
 * no record can currently name; the arms below the stop answer then, as they
 * did before the stop was read at all.
 */
function stoppedPhase(stage: string): ArcPhase | null {
  return RECORD_STAGES.has(stage) ? (stage as ArcPhase) : null;
}

function arcPhase(stage: string): ArcPhase {
  // The audit stage is the audit cell: what it does — read the code against
  // the plan and fix what does not match — is the verification a direct arc
  // does for itself in the same place on the strip.
  return stoppedPhase(stage) ?? "implement";
}

/**
 * What the arc is doing, in words a person would say aloud — the one
 * derivation every face that speaks the phase reads ([B08]).
 *
 * The word is the stage's own name inflected as a verb in progress, in the
 * Title Case the cells and the Z2 instrument are already set in, never the
 * enum key the line used to print. Two phases read differently at rest
 * ([B04]); see {@link ArcTrackModel.live}. A stop outranks all of it: the
 * word is {@link arcModelStop}'s, the state in a word or two (`You stopped
 * it`, `Stalled`), and the line says the reading's `why` beside it.
 *
 * The fraction rides **after** the verb, where it reads as the verb's object
 * ([B02]), and only while a step is actually in hand — so a walked ledger
 * under audit reads `Auditing` rather than `Auditing 6/6`.
 */
export interface ArcReading {
  /** The clause: `Executing`, `Awaiting review`, `You stopped it`. */
  word: string;
  /** `3/6` while a step is in hand, `null` otherwise. */
  fraction: string | null;
}

/**
 * The phase words, live and at rest.
 *
 * A table rather than a chain of conditions, so the four phases that read the
 * same either way say so by having the same word twice — which is the fact,
 * not an omission. `devise` never rests without stopping, and a stopped arc
 * never reaches this table at all.
 */
const ARC_PHASE_READINGS: Record<ArcPhase, { live: string; rest: string }> = {
  brief: { live: "Briefed", rest: "Briefed" },
  devise: { live: "Devising", rest: "Devising" },
  review: { live: "Reviewing", rest: "Awaiting review" },
  implement: { live: "Executing", rest: "Executing" },
  audit: { live: "Auditing", rest: "Awaiting audit" },
  // The work is over and the join is what is left. The register one line
  // below says what the join is doing, and the line must not say it twice
  // ([B01]).
  join: { live: "Finished", rest: "Finished" },
};

/**
 * The cell-only short forms of the two resting clauses. The line reads the
 * clause; the cell, which cannot hold one, reads the word.
 */
const ARC_CELL_REST_WORDS = { review: "Review", audit: "Audit" } as const;

/**
 * The widest reading the Z2 ARC cell can show, declared beside the tables
 * that produce it so the cell's box is set from the word and never from a
 * `ch` count in a stylesheet ([D168]).
 *
 * **The widest word is the widest RENDERED word, not the longest one.**
 * `Executing` and `Reviewing` share the nine-letter ceiling of {@link
 * ARC_PHASE_READINGS} once the two resting clauses take their short forms,
 * and in the cell's proportional face they are not the same width:
 * `Reviewing` measures 126.41px between the cell's two dots against
 * `Executing`'s 123.72px, so a box sized on `Executing` grew by 2.69px every
 * time a plan went under review. It is declared here in pixels' own terms —
 * the widest reading — and a letter count is only the cheap half of the
 * guard. `Stopped`, `Cut` and the join register's `Ready` are shorter on both
 * counts. A word added to the table above that outgrows this one by letters
 * fails the unit test over every reading; one that outgrows it by pixels
 * alone fails `at0484-arc-z2-instrument`, which walks the tie in a rendered
 * box.
 *
 * **`Re-auditing` is wider than all of them, so it is the declaration.** The
 * cell reads it while the engine re-audits a finished arc whose base moved,
 * a reading no turn drives and so one the cell must hold without growing.
 * At eleven letters against `Reviewing`'s nine it widens the ARC cell for
 * every arc, not only one being re-audited, since the cell reserves its box
 * from this word; it still fits the cell between its two dots. `Waiting`, the
 * re-audit's other reading, is shorter on both counts.
 */
export const ARC_CELL_WIDEST_WORD = "Re-auditing";

/**
 * The widest fraction shape the same cell can show while a step is in hand.
 * Zeros because the cell sets digits `tabular-nums`, so every digit is one
 * width and the shape is what matters. A ledger past 99 steps would need a
 * wider declaration, and no arc has one.
 */
export const ARC_CELL_WIDEST_FRACTION = "00/00";

/**
 * What the cell reads when no arc is running in the session. One word, dimmed,
 * the way `JOBS` reads with nothing outstanding; it sits in the box
 * {@link ARC_CELL_WIDEST_WORD} reserves, so binding and releasing an arc
 * changes the reading and never the cell.
 */
export const ARC_CELL_NONE_WORD = "None";

/**
 * Whether a WORDED reading counts steps beside its word: only while the arc
 * is walking its plan.
 *
 * The count is the object of `Executing` and of nothing else. Once the ledger
 * is walked the phase moves on — `Auditing`, `Finished` — and a count left
 * standing beside that word reads as progress through a phase that has no
 * steps: `Auditing 6/6`. Worse on a narrow rail, where the word is the part
 * that elides and the count is what is left, so the row said `6/6` and never
 * said `Auditing` at all.
 *
 * Keyed on the PHASE and not on a step being in hand, which is the line's
 * stricter test: between one step closing and the next opening no step is in
 * hand, and a count that blinked off at every seam of the walk would move
 * the row each time. A stop inside the walk keeps the phase, so it keeps its
 * count; a stop after it does not. Pure.
 */
export function arcWordCountsSteps(model: ArcTrackModel): boolean {
  return model.phase === "implement";
}

/** What the arc's stop says, or `null` while it is not stopped. Pure. */
export function arcModelStop(model: ArcTrackModel): ArcStopReading | null {
  if (model.stopped === null) return null;
  return arcStopReading({ stopped: model.stopped, stage: model.phase, why: model.stoppedWhy });
}

/** {@link ArcReading} for a model. Pure. */
export function arcReading(model: ArcTrackModel): ArcReading {
  const stop = arcModelStop(model);
  if (stop !== null) return { word: stop.word, fraction: null };
  const reading = ARC_PHASE_READINGS[model.phase];
  const current = model.steps?.current ?? null;
  return {
    word: model.live ? reading.live : reading.rest,
    fraction: current !== null ? `${current}/${model.steps!.total}` : null,
  };
}

/**
 * The Z2 ARC cell's word, for the arc that has no numbers to show.
 *
 * The same vocabulary as the line, in the one register that cannot hold a
 * clause: the cell is 18ch and its reading is centred between two dots, so a
 * stop says `Stopped` and leaves its reason to the placard one press away.
 *
 * The two resting forms that are clauses — `Awaiting review` and `Awaiting
 * audit` — are shortened here to `Review` and `Audit`, and only here: the
 * line keeps the clause, and the cell's accessible label reads it back
 * through {@link arcCellRestClause}, so nothing is lost by the cut. These
 * and the two words below are the
 * cell's only departures from the line's table, which keeps the cell and the
 * line beside it from ever disagreeing about what the arc is doing.
 *
 * An arc with a branch and no ledger at all reads `Cut` — nothing else has
 * been declared, which is a past participle like every other resting word
 * here. It used to say `Working`, an -ing word for a phase the arc does not
 * have, which read as a claim somebody was at it. A hand-worked arc that
 * wrote itself a task list is not that arc: it has a ledger, so it shows a
 * fraction while it walks one and this cell's own phase word — `Audit` —
 * once it stops walking.
 */
export function arcCellWord(model: ArcTrackModel): string {
  if (arcAsked(model)) return ARC_ASKED_WORD;
  if (model.stopped !== null) return "Stopped";
  if (model.direct && model.steps === null) return "Cut";
  if (!model.live && model.phase in ARC_CELL_REST_WORDS) {
    return ARC_CELL_REST_WORDS[model.phase as keyof typeof ARC_CELL_REST_WORDS];
  }
  return arcReading(model).word;
}

/**
 * The clause {@link arcCellWord} shortened, for a face with room for it —
 * `Awaiting review` behind the cell's `Review`, `Awaiting audit` behind its
 * `Audit` — and `null` for every reading the cell says in the line's own
 * words ([B04]).
 *
 * The cut is a cut only on the GLYPH: the Z2 cell's accessible label reads
 * this back, so a reader who hears the cell rather than sees it is told what
 * the arc is waiting for and not merely which stage it is parked in. `Stopped`
 * and `Cut` are not shortened clauses and are not here — a stop's reason is
 * already in the label's own run, and `Cut` is the whole reading.
 */
export function arcCellRestClause(model: ArcTrackModel): string | null {
  if (model.stopped !== null) return null;
  if (model.direct && model.steps === null) return null;
  if (!model.live && model.phase in ARC_CELL_REST_WORDS) {
    return arcReading(model).word;
  }
  return null;
}

/**
 * What a session seated on an arc is FOR — the description line's sentence.
 *
 * A third register beside {@link ARC_PHASE_READINGS} and {@link
 * ARC_CELL_PARTICIPLES}, and the one that describes the SESSION rather than
 * the arc. The other two answer "where is this arc"; a description line
 * answers "what is this session here to do", which is a clause rather than a
 * word, and the two cannot be the same string: `Devising` under a title is a
 * state, and `Devising a plan` beside a name is a purpose.
 *
 * It exists because a wheel-seated stage session has no other way to say it.
 * The description ladder's upper rungs are both facts about the user typing —
 * a synopsis composed from the session's asks, else the session's own first
 * prompt — and a stage session's only submission is its `/tugplug:arc-…`
 * command, which is deliberately not read as either. So every rung above this
 * one is empty for the whole of a stage's first turn, and this is the rung
 * that is never empty: the binding is what seated the session in the first
 * place.
 *
 * The arc's NAME is not here, for {@link ArcLifecycleMark}'s reason: the
 * identity run's own `^<arc>` is already on the line above.
 */
const ARC_STAGE_PURPOSES: Record<ArcPhase, string> = {
  brief: "Writing the brief",
  devise: "Devising a plan",
  review: "Reviewing the plan",
  implement: "Executing the plan",
  audit: "Auditing the branch",
  join: "Finished — the join is next",
};

/**
 * {@link ARC_STAGE_PURPOSES} for a model, with the two facts a table cannot
 * hold. Pure.
 *
 * A stop outranks the purpose exactly as it does in {@link arcReading}, and
 * opens with the same word, because a stopped session is not doing the thing
 * its stage is named for. And a plain arc walks a task list rather than a plan — the one
 * phase where the two kinds do different work under one phase word, so it is
 * the one place the sentence reads the kind.
 */
export function arcSessionPurpose(model: ArcTrackModel): string {
  if (arcAsked(model)) return `${ARC_ASKED_WORD} — waiting on your answer`;
  const stop = arcModelStop(model);
  if (stop !== null) return `${stop.word} · in ${model.phase}`;
  if (model.phase === "implement" && !model.planned) return "Walking the task list";
  return ARC_STAGE_PURPOSES[model.phase];
}

/** {@link arcTrackModel} over a wire entry. */
export function arcTrackModelFromEntry(entry: ArcChangesetEntry): ArcTrackModel {
  return arcTrackModel({
    documents: entry.documents,
    arc: entry.arc,
    taskList: entry.task_list,
    arcKind: entry.arc_kind,
    steps: entry.steps,
    stage: entry.stage,
    holdersBusy: entry.holders_busy,
  });
}

/** The state one cell wears under the model. */
export function arcCellState(model: ArcTrackModel, phase: ArcPhase): ArcCellState {
  const at = ARC_PHASES.indexOf(phase);
  const now = ARC_PHASES.indexOf(model.phase);
  if (at === now) return arcStopState(model);
  return at < now ? "done" : "pending";
}

const ARC_STOP_CELL_STATES = { yours: "paused", failed: "stopped", asked: "asked" } as const;

/** The state the cell or tick the arc is in wears: lit, or its kind of stop. */
function arcStopState(model: ArcTrackModel): ArcCellState {
  if (model.stopped === null) return "active";
  return ARC_STOP_CELL_STATES[arcStopKind(model.stopped)];
}

export function tickState(model: ArcTrackModel, n: number): ArcTickState {
  const steps = model.steps!;
  if (steps.withdrawn.has(n)) return "withdrawn";
  // The step in hand outranks the closed reading. Both are positional facts
  // off the ledger, so they cannot disagree about a truthful one — but a
  // ledger that does disagree is one where somebody is working the step, and
  // that is the reading to show.
  if (n === steps.current) return arcStopState(model);
  if (steps.closed.has(n)) return "done";
  return "pending";
}

/**
 * The past participle of each cell's own verb, for the two states that are
 * not the arc's present tense ([B09]).
 *
 * Held as a table rather than composed, so a reader learns the three forms
 * once — `Not yet <past participle>` before, the verb in progress during,
 * the participle after — and every cell says its own state in the same
 * grammar. The active form is not here: it is {@link ARC_PHASE_READINGS},
 * the same table the line's own clause reads, so a cell and the line beside
 * it cannot come to disagree about what the arc is doing.
 *
 * Two entries the strip never draws are spelled anyway rather than left as a
 * hole: brief is the first cell so nothing precedes it, and join is the last
 * so nothing follows it.
 */
const ARC_CELL_PARTICIPLES: Record<ArcPhase, { pending: string; done: string }> = {
  brief: { pending: "Not yet briefed", done: "Briefed" },
  devise: { pending: "Not yet devised", done: "Devised" },
  review: { pending: "Not yet reviewed", done: "Reviewed" },
  implement: { pending: "Not yet executed", done: "Executed" },
  audit: { pending: "Not yet audited", done: "Audited" },
  join: { pending: "Not yet joined", done: "Joined" },
};

/**
 * A cell's present tense — the line's own phase word, with the two
 * decorations a cell earns that the line does not.
 *
 * Implement counts what is behind it, because a cell whose ticks a reader is
 * squinting at is exactly where the count belongs; join says what is left,
 * because `Finished` alone on a cell reads as though the arc were over.
 *
 * `live` is a parameter rather than read off the model so the stopped form
 * can force it: a stop happened while somebody was at it, so a stopped
 * review cell reads `Reviewing — stopped: …` rather than `Awaiting review`.
 */
function arcCellActive(model: ArcTrackModel, phase: ArcPhase, live: boolean): string {
  const word = ARC_PHASE_READINGS[phase][live ? "live" : "rest"];
  if (phase === "join") return `${word} — the join is next`;
  if (phase === "implement" && model.steps !== null) {
    return `${word} · ${model.steps.done} of ${model.steps.total} steps closed`;
  }
  return word;
}

/**
 * One cell's hover sentence, in the three-form grammar of [B09].
 *
 * A stopped cell says what was being done and why it stopped, in the stop's
 * own **sentence** — the English the wire now carries beside the log's word,
 * which is what makes `lint` and `no stdin` readable at all ([B05]). An older
 * server sending the word alone falls back to it.
 *
 * The Devise cell of a planned arc also says what the kind means: the line
 * does not print the kind as a word (the cell set already draws it), so the
 * cell that exists BECAUSE the arc is planned is where the explanation
 * waits. A reader who wonders about the extra cells hovers a cell.
 */
export function arcCellTip(model: ArcTrackModel, phase: ArcPhase, state: ArcCellState): string {
  const participles = ARC_CELL_PARTICIPLES[phase];
  const steps = model.steps;
  let reading: string;
  if (state === "asked") {
    reading = `${arcCellActive(model, phase, true)} — asked: a decision waits on your answer`;
  } else if (state === "paused") {
    reading = `${arcCellActive(model, phase, true)} — ${model.stoppedWhy ?? "you stopped it"}`;
  } else if (state === "stopped") {
    const why = model.stoppedWhy ?? model.stopped ?? "";
    reading = `${arcCellActive(model, phase, true)} — stopped: ${why}`;
  } else if (state === "active") {
    reading = arcCellActive(model, phase, model.live);
    // The wait is content on the one cell that is currently being worked:
    // the cells behind and ahead of it are not what is held. Its own line,
    // the way the planned-kind sentence takes one.
    if (model.waiting !== null) reading = `${reading}\n${model.waiting}`;
  } else if (state === "pending") {
    reading = participles.pending;
  } else if (phase === "implement" && steps !== null) {
    reading = `${participles.done} · ${steps.total} ${steps.total === 1 ? "step" : "steps"}`;
  } else {
    reading = participles.done;
  }
  return phase === "devise" && model.planned ? `${reading}\n${PLANNED_KIND_SENTENCE}` : reading;
}
