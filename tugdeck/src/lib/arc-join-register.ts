/**
 * arc-join-register — what the join says, in one sentence, everywhere.
 *
 * An arc on its way to landing passes through its audit, a stale audit's
 * re-audit, ready, joining, blocked. Three surfaces show that: the Arcs card's
 * row, the Changes shade's arc row, and the composer's status row. Before
 * this, each derived its own words, which is how two surfaces come to disagree
 * about one arc — and one of the sentences named a control that had been
 * deleted.
 *
 * So the sentence is derived exactly once, here, and it is a **pure function of
 * its arguments**: no store reads, no clock, no imports from `components/`.
 * Every caller passes what it already subscribes to ([L02]), which is what
 * makes the whole state→sentence table unit-testable with no DOM — the same
 * shape `deriveJoinFace` has.
 *
 * The `phase` it returns is a {@link ToolCallPhase}, the transcript's own
 * lifecycle vocabulary, because the register wears the transcript's own chrome:
 * `BlockHeader`'s pulsing dot already means *work in flight*, *waiting on a
 * person*, *settled green*, *settled red*. Inventing a second status vocabulary
 * for the same kind of fact is how two surfaces drift; reusing this one means
 * they cannot.
 *
 * @module lib/arc-join-register
 */

import type { ToolCallPhase } from "@/lib/code-session-store/tool-call-phase-visual";
import {
  ARC_STAGE_AUDIT_STALE,
  type ArcAuditStaleness,
  type ArcChangesetEntry,
  type ArcJoinStateWire,
  type ArcRestampTriggerWire,
  type ArcRunState,
} from "@/lib/changeset-types";

/** What one arc's join reads as right now. */
export interface ArcJoinRegister {
  /** The lifecycle dot's phase — pulsing, settled, or quiet. */
  phase: ToolCallPhase;
  /** The sentence. Always says what is happening or what is wanted. */
  line: string;
  /** One word for the trailing summary slot — the state, named. */
  word: string;
}

/**
 * The stage words that mean "this arc can be joined" ([D147], Spec S04).
 *
 * The server derives readiness once and spends it on a single word; this is
 * the client's reading of that word, and it is deliberately a set rather than
 * an equality test — `ready` is the derived arm, `built` and `audited` are the
 * declarations that outrank it, and all three describe the same joinable arc.
 * A test against one of them alone leaves the register dark on the other two
 * while the join modal fires.
 */
export const JOINABLE_STAGES: ReadonlySet<string> = new Set([
  "ready",
  "built",
  "audited",
]);

/**
 * The register's word for an arc that can be joined.
 *
 * Named rather than spelled at each site because the Z2 ARC cell says it too
 * ([B08]): while a join offer stands the cell reads the register's word rather
 * than the lifecycle's `Finished`, and one constant is what keeps the cell,
 * the Arcs card row and the shade from saying two things about one arc.
 */
export const ARC_JOIN_READY_WORD = "ready";

/**
 * The Z2 ARC cell's rendering of that word.
 *
 * The register sets its word in a band of running prose, where the state of a
 * thing is named in lower case; the cell sets it where every neighbour is a
 * capitalized WORD — STATE's `Ready` two cells over, the lifecycle's
 * `Auditing` in this very box the moment the offer is withdrawn — so a lower
 * case `ready` read as the one reading in the row that had been left
 * unfinished. Derived from the constant above rather than spelled again, so
 * the cell cannot come to name a state the register has stopped naming.
 */
export const ARC_JOIN_READY_CELL_WORD =
  ARC_JOIN_READY_WORD.charAt(0).toUpperCase() + ARC_JOIN_READY_WORD.slice(1);

/**
 * The register's sentence for an arc that can be joined.
 *
 * The base is in it because on the Arcs card the sentence is the only thing
 * that names the branch the offer is about — see the ready arm below. Exported
 * for the masthead beat, which composes this line over the narration
 * digester's while the offer stands ([B10]); composing it there from the same
 * function is what keeps the two surfaces one sentence rather than two that
 * happen to match today.
 */
export function arcJoinReadyLine(base: string): string {
  return `Ready to join to ${base}`;
}

/** Everything the register reads. Nothing here is fetched; it is all passed. */
export interface ArcJoinRegisterInput {
  /** The arc's display name. */
  arc: string;
  /** The base branch it joins onto. */
  base: string;
  /** The arc's stage — `ready`, `built` and `audited` reach the decision states. */
  stage?: string | null;
  /** The `join` block from the arc's feed entry. */
  join?: ArcJoinStateWire | null;
  /** The client's resolve overlay phase for this arc. */
  resolvePhase?: "idle" | "resolving" | "error";
  /**
   * Which act the client's overlay is running, when one is.
   *
   * The one act is the fold that commits base work. Read beside `join.run` so
   * the register speaks from the press rather than waiting for the recompute
   * that confirms it.
   */
  resolveAct?: "resolve-base";
  /**
   * What a join last reported ([P03]) — a beat while it runs, its result once
   * it is over (`terminal`).
   */
  landBeat?: { beat: string; status: string; terminal?: boolean } | null;
  /** Whether the deck's wire is up. */
  connected?: boolean;
  /**
   * Whether a session holding this arc is still working — mid-turn, or
   * waiting on a background job it launched. Straight off the feed's
   * `holders_busy`.
   *
   * A join is an offer to land finished work, so it is not made until the work
   * is finished. The turn ending is not that: the model stops speaking while
   * the tests it backgrounded are still deciding whether the arc is any good,
   * and a "Ready to join" shown in that window invites the user to land
   * something nobody has finished checking.
   */
  holdersBusy?: boolean;
  /**
   * Whether any live session holds this arc.
   *
   * The wheel drives only bound arcs ([D147]), so an unbound one is not
   * mid-check — nothing is going to happen to it at all. Defaults to `true`
   * for the callers that only ever render an arc they are holding.
   */
  bound?: boolean;
  /**
   * The bound card's callsign, straight off the feed's `bound_callsign`. A
   * stale audit's waiting states name the card the re-audit runs on, so the
   * reader knows which card to look at; absent, they say "its card".
   */
  boundCallsign?: string | null;
  /**
   * Whether the engine's re-audit is running on the arc right now — the feed's
   * `restamp.running_since` is present. A stale audit the machine is already
   * answering says so, rather than reading as a wait on a card.
   */
  restampRunning?: boolean;
  /**
   * The engine's re-audit is waiting to start — the feed's `restamp.phase` is
   * `waiting` — and the server's sentence for what it waits on.
   */
  restampWaiting?: string | null;
  /** What moved the base under the engine's re-audit, off `restamp.trigger`. */
  restampTrigger?: ArcRestampTriggerWire | null;
  /** When the running re-audit's horizon falls, RFC 3339. */
  restampDeadline?: string | null;
  /**
   * Which side moved under a stale audit, straight off the feed's
   * `audit_staleness`: a round landed after it (`head`), the base moved
   * under it (`base`), or `both`. The waiting states lead with it, so the
   * reader knows what the re-audit has to look at.
   */
  auditStaleness?: ArcAuditStaleness | null;
  /**
   * The run driving this arc, when one is — the wheel's own record of which
   * stage is seated and whether it has finished ([P06]).
   *
   * Optional, and absent is not "there is no run": two of the five call sites
   * pass nothing on purpose, and the arm that reads this does not fire on
   * `undefined`, so those two keep today's behavior exactly.
   */
  run?: ArcRunState | null;
  /**
   * Whether the run's declared walk is over — every step through its end
   * closed. Straight off the feed's `run_complete`, the server's own reading
   * of the arc log; never derived here from the step counters.
   *
   * Read only beside a stop. A stop in the audit stage implies the walk is
   * over; a stop in an earlier stage needs this to tell a stop mid-walk —
   * where the arc is simply unfinished and the register stays silent — from a
   * stop at the seam between the last step and the audit, where a person now
   * has to choose between resuming and landing unaudited.
   */
  runComplete?: boolean;
}

/**
 * How long a landed join rests on its own last word before the surface
 * carrying it stands down.
 *
 * A success that vanished on the terminal frame would be a progress surface
 * that erases its own result — the failure `LandProgress.terminal` exists to
 * prevent one layer down. A failure never rests out: it is the one outcome the
 * user has something to do about.
 *
 * One constant for both surfaces that settle — the inline join surface departs
 * on it, and the composer register retires its narration on it — so the two
 * cannot leave the screen at different moments telling the same story.
 */
export const SETTLED_REST_MS = 1600;

/**
 * The words each beat of a join in flight reads as.
 *
 * Exported because the inline join surface's landing phase narrates the same
 * beats from the same store, and two tables for one vocabulary drift the
 * moment one of them gains a beat.
 */
export const BEAT_WORDS: Record<string, string> = {
  // The front of the run: `requested` is written by the press itself and
  // `preflight` by the server the moment it accepts one, so the span before
  // the squash — occupancy, the identity reads, the join's own preflight —
  // has words of its own instead of resting on "Ready to join" ([P01], [P03]).
  requested: "starting",
  preflight: "checking the base",
  squash: "squashing",
  teardown: "removing the arc worktree",
  release: "releasing the branch",
  record: "recording the landing",
};

/**
 * The three facts a stale audit's sentences read off an arc's feed entry —
 * the card the re-audit runs on, what the engine's own re-audit is doing
 * (running, with its trigger and horizon, or waiting, with its reason), and
 * which side moved. One reader, so the rows, the lane and the composer cannot
 * spell them differently.
 */
export function staleAuditFacts(
  entry: Pick<ArcChangesetEntry, "bound_callsign" | "restamp" | "audit_staleness">,
): Pick<
  ArcJoinRegisterInput,
  | "boundCallsign"
  | "restampRunning"
  | "restampWaiting"
  | "restampTrigger"
  | "restampDeadline"
  | "auditStaleness"
> {
  return {
    boundCallsign: entry.bound_callsign ?? null,
    restampRunning: restampRunning(entry),
    restampWaiting: restampWaiting(entry) ? (entry.restamp?.waiting ?? null) : null,
    restampTrigger: entry.restamp?.trigger ?? null,
    restampDeadline: entry.restamp?.deadline ?? null,
    auditStaleness: entry.audit_staleness ?? null,
  };
}

/** Whether the engine's re-audit is running on the arc right now. */
export function restampRunning(entry: { restamp?: ArcChangesetEntry["restamp"] | null }): boolean {
  return entry.restamp?.running_since !== undefined;
}

/** Whether the engine's re-audit is waiting to start on the arc. */
export function restampWaiting(entry: { restamp?: ArcChangesetEntry["restamp"] | null }): boolean {
  return entry.restamp?.phase === "waiting";
}

/**
 * When a running re-audit ends by, as a local clock time, or null without a
 * horizon. The Re-audit refusal and the register's line share it.
 */
export function restampEndsBy(deadline: string | null | undefined): string | null {
  const at = deadline === undefined || deadline === null ? Number.NaN : Date.parse(deadline);
  if (Number.isNaN(at)) return null;
  return new Date(at).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

/** How a stale audit's sentence opens, by which side moved. */
function staleLead(
  arc: string,
  base: string,
  staleness: ArcAuditStaleness | null | undefined,
): string {
  switch (staleness) {
    case "head":
      return `a round landed on ${arc} after its audit`;
    case "base":
      return `${base} moved under ${arc}'s audit`;
    default:
      return `${arc}'s audit is stale`;
  }
}

/**
 * What the arc says about one arc.
 *
 * **The arm order is the whole derivation**, and it is the part a later reader
 * will re-derive wrongly, so it is stated here rather than left to be inferred
 * from the `if`s:
 *
 * 1. **wire-drop** — nothing below can be trusted when the feed is not
 *    arriving. Every other state is a claim about a moment that may be past.
 * 2. **joining** — a live join is the most specific thing happening, and it
 *    outranks any blocker. A blocker answers *may this arc be joined*; a join
 *    in flight is past that question, so a refusal painted over a running
 *    join reports a decision that has already been made.
 * 3. **audit-stale** — the head or the base moved out from under the audit,
 *    so the offer is down and the arc goes back to its audit: re-auditing,
 *    about to be seated on its card, or waiting for a card. Above the
 *    blockers, because the join is not on offer and a join-time blocker is
 *    not the sentence that explains the arc.
 * 4. **question** — the arc stopped to ask the user something, which is
 *    answered on its own card. Nothing moves until it is.
 * 5. **folding** — the fold that commits the base-side work refusing this
 *    join, from the feed's `run` fact or the client's own act. The fold is
 *    past the question the blocker it is clearing asks, so the blocker's
 *    refusal must not paint over the act clearing it.
 * 6. **blocked** — an act somebody must take elsewhere, in the blocker's own
 *    sentence. The `not-ready` blocker is not one of these: it restates why
 *    `join_ready` is shut, which 8–10 explain, so it speaks after 10 and only
 *    when none of them did.
 * 7. **the join's last word** — joined, or failed with the arc still here,
 *    resting until a new press replaces it.
 * 8. **still working** — above the offer only. An arc whose holder has not
 *    stopped is not being offered.
 * 9. **the arc is still running** — beside 8 and for the same reason: a live
 *    wheel means a stage is seated, and the audit commits fixup rounds, so
 *    the tree the join would land is still moving. That holds after the
 *    audit's mark too: the mark is written mid-turn, and the server offers
 *    nothing until `arc-done` ends the wheel.
 * 10. **the arc stopped before its audit marked** — the stop *means* nothing
 *    audited the tree, so the server holds `join_ready` shut, and this arm
 *    says why, as a wait on a person rather than as readiness.
 * 11. **the offer** — the audit stands on the live base, so the fit was
 *    verified against exactly the tree the join lands.
 * 12. **nothing** — an arc still being worked has no join yet, and `null`
 *    is how that is said. A register with nothing to report does not mount.
 */
export function arcJoinRegister(
  input: ArcJoinRegisterInput,
): ArcJoinRegister | null {
  const { arc, base, join, landBeat } = input;
  const connected = input.connected ?? true;

  // **The arc begins where the arc is joinable.** The server derives that and
  // says it in one word — `ready` for an arc whose facts arm it, `built` or
  // `audited` for one somebody declared finished ([D147]). Before that there is
  // nothing to say: an arc being worked is not trying to join, and its blockers
  // are not a join failure — a freshly created arc with no rounds carries an
  // `empty` blocker that means "nothing here yet", which read as a join refusal
  // would put a red register on every new arc in the Arcs card.
  //
  // The exception is anything that implies somebody already acted. A live
  // join, a fold in flight, a stale audit or a stopped arc cannot happen to an
  // arc nobody has touched, and each of them is worth saying whatever the
  // stage reads.
  //
  // A stop with the walk over and no audit mark is the same kind of
  // exception. The server holds `join_ready` shut over it, so its stage reads
  // below joinable — and that is exactly the arc this register has a sentence
  // for, because the stop means somebody has to choose between resuming the
  // audit and landing without one. Silence here would be the gate hiding the
  // one wait it was built to surface. The walk is over by implication for a
  // stop in the audit, and by the feed's `run_complete` for a stop in an
  // earlier stage; a stop mid-walk stays silent, because that arc is simply
  // unfinished.
  const run = input.run ?? null;
  // An audit the head or the base has moved out from under. Not joinable —
  // the server holds `join_ready` shut over it — and not silent either: the
  // offer came down because the arc goes back to its audit, and the register
  // says where that stands.
  const auditStale = input.stage === ARC_STAGE_AUDIT_STALE;
  // An arc its stage stopped to ask the user something. The third of the
  // fold's waiting states: nothing can move until the question is answered,
  // and it is answered on the arc's own card.
  const asked = run !== null && run.done !== true && run.stopped === "needs a decision";
  const stoppedUnaudited =
    run !== null &&
    run.done !== true &&
    (run.stopped ?? "") !== "" &&
    input.stage !== "audited" &&
    (run.stopped_stage === "audit" || input.runComplete === true);
  const acted =
    (landBeat !== null && landBeat !== undefined) ||
    (join?.run ?? null) !== null ||
    input.resolvePhase === "resolving" ||
    input.resolveAct === "resolve-base" ||
    stoppedUnaudited ||
    asked ||
    auditStale;
  if (!JOINABLE_STAGES.has(input.stage ?? "") && !acted) return null;

  if (!connected) {
    return {
      phase: "idle",
      line: "Connection dropped — the run continues on the server",
      word: "offline",
    };
  }

  // Above the blockers, deliberately. A press that is refused on the live
  // re-check has its beat retracted (`JoinModeController.retractNarration`), so
  // a standing non-terminal beat means a join really is running — and a running
  // join is past the question blockers answer.
  const landing = landBeat ?? null;
  if (landing !== null && landing.terminal !== true) {
    const beat = BEAT_WORDS[landing.beat] ?? landing.beat;
    return {
      phase: "in_flight",
      line: `Joining ${arc} into ${base} — ${beat}`,
      word: "joining",
    };
  }

  // A stale audit, above the blockers: the join is not on offer, so a
  // join-time blocker is not the sentence that explains the arc. Three
  // waiting readings — the re-audit is running, a card holds the arc and the re-audit
  // is about to be seated on it, or nobody holds it and it waits for a card.
  // Each names its card and its door, so the reader knows where to look and
  // what to press. Beside them the machine's own answer: the engine's
  // re-audit, running or waiting to start, needs no card at all. A stop
  // inside the re-audit falls through to the stop's own sentence.
  if (auditStale && (run?.stopped ?? "") === "") {
    const lead = staleLead(arc, input.base, input.auditStaleness);
    const card =
      input.boundCallsign !== undefined && input.boundCallsign !== null && input.boundCallsign !== ""
        ? input.boundCallsign
        : "its card";
    if (run !== null && run.done !== true) {
      return {
        phase: "in_flight",
        line: `${lead} — re-auditing on ${card}`,
        word: "re-auditing",
      };
    }
    if (input.restampRunning === true) {
      const trigger = input.restampTrigger ?? null;
      const on =
        trigger === null || trigger.sha === ""
          ? input.base
          : `${input.base} ${trigger.sha.slice(0, 7)}`;
      const after =
        trigger?.arc !== undefined && trigger.arc !== "" ? ` (after ${trigger.arc} joined)` : "";
      const by = restampEndsBy(input.restampDeadline);
      return {
        phase: "in_flight",
        line: `${lead} — re-auditing it on ${on}${after}${by === null ? "" : `, ends by ${by}`}`,
        word: "re-auditing",
      };
    }
    if (input.restampWaiting !== undefined && input.restampWaiting !== null) {
      return {
        phase: "in_flight",
        line: `${lead} — the re-audit is ${input.restampWaiting}`,
        word: "waiting",
      };
    }
    return input.bound === false
      ? {
          phase: "awaiting",
          line: `${lead} — waiting for a card: bind one, or tugtool arc run ${arc}`,
          word: "audit-stale",
        }
      : {
          phase: "in_flight",
          line: `${lead} — the re-audit starts on ${card}, or press Re-audit`,
          word: "audit-stale",
        };
  }

  if (asked) {
    return {
      phase: "awaiting",
      line: `${arc} asked a question — answer it on its card`,
      word: "asked",
    };
  }

  const blockers = join?.blockers ?? [];
  // The `not-ready` blocker is the server restating that `join_ready` is shut,
  // and the arms below the blockers are the register's readings of why — a
  // holder still working, a wheel still running, a stop before the audit
  // marked. So it waits beneath them, and speaks only when none of them does
  // (a dirty worktree, say); every other blocker names an act elsewhere and
  // outranks them as before.
  const notReady = blockers.find((blocker) => blocker.kind === "not-ready") ?? null;
  const gating = blockers.filter((blocker) => blocker.kind !== "not-ready");
  // The fold, above the blocker it is clearing (2a). Its own act is read
  // beside the feed's, because the recompute that puts `run` on the entry
  // lands a moment after the press and the register may not go quiet in
  // between — a sentence that arrives late is the seam this whole round is
  // about.
  if (join?.run === "resolve-base" || input.resolveAct === "resolve-base") {
    const files = blockers
      .filter((blocker) => blocker.kind === "base-dirt")
      .reduce((sum, blocker) => sum + (blocker.paths?.length ?? 0), 0);
    return {
      phase: "in_flight",
      line:
        files > 0
          ? `Committing base work · ${files} ${files === 1 ? "file" : "files"}`
          : "Committing base work",
      word: "committing",
    };
  }

  if (gating.length > 0) {
    return {
      phase: "error",
      // The blocker's own sentence, which names the act that clears it — a
      // sentence composed here instead would be a second, worse copy.
      line: gating[0]?.detail ?? "This join is blocked",
      word: "blocked",
    };
  }

  // The run's last word, which rests until a new press replaces it. Below the
  // blocker — which explains a failure better than "Join failed" does — and
  // above the readiness line,
  // because a "ready to join" left standing over a join that did not land
  // would read as an invitation to do the thing that just failed.
  if (landing !== null) {
    const ok = landing.status !== "error";
    return {
      phase: ok ? "success" : "error",
      line: ok ? `Joined ${arc} into ${base}` : `Join failed — ${arc} is still here`,
      word: ok ? "joined" : "join-failed",
    };
  }

  // Everything above reports something already in motion. Everything below
  // *offers* the join — and an offer waits for the work to be finished, which
  // the turn ending does not mean on its own.
  if (input.holdersBusy === true) {
    return {
      phase: "in_flight",
      line: `${arc} is still working — the join waits for it to finish`,
      word: "working",
    };
  }

  // A live wheel is the same category as a busy holder: the work is not
  // finished, so the join is not offered. It sits here rather than below the
  // offer because everything above this line reports something in motion
  // and everything below it makes an offer. A running audit is a fact about
  // the work, so it is said whoever is holding the arc.
  //
  // **An audit that has signed off is still running.** The audit writes its
  // mark mid-turn, and the stage that could still change the tree ends only
  // when `arc-done` lands. The server holds `join_ready` shut until it does,
  // so this arm speaks over an `audited` stage too — as the arc finishing,
  // since "is being audited" would be untrue once the mark stands. A record
  // carrying no rotated stage is the one thing it does not speak over: it has
  // no seat to name, nothing running to wait for, and the sentence below
  // would interpolate the absence into the user's face.
  const runStage = run?.stage ?? "";
  if (run !== null && run.done !== true && (run.stopped ?? "") === "" && runStage !== "") {
    if (input.stage === "audited") {
      return {
        phase: "in_flight",
        line: `${arc} is finishing its audit — the join opens when it is done`,
        word: "finishing",
      };
    }
    return run.stage === "audit"
      ? {
          phase: "in_flight",
          line: `${arc} is being audited — the join waits for it`,
          word: "auditing",
        }
      : {
          phase: "in_flight",
          line: `${arc} is in ${run.stage} — the join waits for the audit`,
          word: "arc-running",
        };
  }

  // A stop before the audit marked is not a released offer. Whatever its
  // reason, whoever stopped it, and whichever stage it names, it is an arc
  // whose audit did not mark, and the sentence that fits is the caution pulse
  // the register already defines for work that has stopped for somebody. The
  // join stays possible (`/arc-join` lands an unaudited branch, and its
  // receipt says so); what this line never does is call it ready. A derived
  // `audited` stage outranks it: a stop after the mark leaves the wheel
  // stopped, and the server answers a stopped wheel from the mark alone.
  // Two sentences, because the two stops read differently on the arc track —
  // one lights the audit cell, the other the stage the stop landed in — and
  // the register is where "the audit is what is owed" gets said for the
  // second.
  if (stoppedUnaudited) {
    return {
      phase: "awaiting",
      line:
        run.stopped_stage === "audit"
          ? `${arc}'s audit stopped — resume it, or land it unaudited`
          : `${arc} stopped before its audit — resume it, or land it unaudited`,
      word: "unaudited",
    };
  }

  // The server's not-ready reason, when no reading above explains it.
  if (notReady !== null) {
    return { phase: "error", line: notReady.detail, word: "blocked" };
  }

  // The offer is the whole readiness fact. The server raises it only while
  // the arc's audit stands on the live base, so the fit was verified against
  // exactly the tree the join lands: there is nothing left to reconcile.
  //
  // The sentence names the base because on the Arcs card it is now the only
  // thing that does: a ready arc reads in the lifecycle line's own words and
  // the register band under it is not drawn at all ([P08]), so "Ready to join"
  // alone would have dropped the branch the offer is about. It is derived here
  // rather than composed at any surface, which is what keeps the shade, the
  // composer and the card reading one sentence.
  if (join?.offer !== undefined && join.offer !== null) {
    return {
      phase: "success",
      line: arcJoinReadyLine(base),
      word: ARC_JOIN_READY_WORD,
    };
  }

  // Reachable only through the `acted` exception above: a run that has ended
  // on an arc that never became joinable. Nothing to report.
  return null;
}
