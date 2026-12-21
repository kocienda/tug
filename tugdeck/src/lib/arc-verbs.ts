/**
 * arc-verbs.ts — the one verb set every arc surface offers, as a pure function.
 *
 * Three surfaces show an arc — the Arcs card's row, a Session card's `ARC`
 * popover, and the Changes shade's arc lane — and each used to assemble its own
 * controls around the same lifecycle block: an icon here, a word there, the
 * rare verbs behind a right-click on one and a `⋮` on another. That drift was
 * possible because nothing said what the set *was*. This module says it once:
 * given the arc, the surface, and what the surface may reach, it returns the
 * verbs in their one order ([B02]) — the arc's next step, the view, then the
 * housekeeping verbs — each with its word, its sentence, and its refusal.
 *
 * **Reach and refusal are two different answers, and the shape keeps them
 * apart** ([B09]). A verb the surface has no business performing is *absent*:
 * the caller passes null for it, and nothing the reader does here will ever
 * make it appear. A verb the arc's state refuses is *present* with a reason,
 * because the reader can do something about it — and a refusal nobody can read
 * is the failure [L31] names.
 *
 * Every rule here is one that already shipped somewhere: the transport face and
 * its actor are {@link transportFace} and {@link resolveTransportActor}, Replay's
 * terms are {@link replayDisabledReason}, Discard's reach is the lane's
 * `canDiscardFromHere`. What is new is only that one function now hands all of
 * them to every surface, plus Join… in the first slot for an arc that is
 * ready: a door onto the bound card's join mode, never a landing of its own
 * ([B04]).
 *
 * @module lib/arc-verbs
 */

import {
  hasAnyDocument,
  resolveTransportActor,
  transportFace,
  type FollowedCardFacts,
  type TransportActor,
} from "@/lib/arc-transport";
import type { ArcTransportVerb } from "@/lib/arc-press-store";
import {
  ARC_STAGE_AUDIT_STALE,
  type ArcDocuments,
  type ArcJoinStateWire,
  type ArcRestampWire,
  type ArcRunState,
} from "@/lib/changeset-types";
import { JOINABLE_STAGES, restampEndsBy, restampRunning } from "@/lib/arc-join-register";
import {
  deriveJoinOutcome,
  evaluateJoinGate,
  joinDisabledReason,
  joinRunLive,
} from "@/lib/join-mode-controller";
import type { ArcBranchFacts } from "@/lib/arc-meta-facts";

/**
 * Why Replay is unavailable for this arc, or null when it is available.
 *
 * Available whenever the arc is **diverged** — the base has moved past it, or
 * a previous replay stopped conflicted. Two no-ops the row's own facts prove
 * are disabled with their reason rather than hidden ([L31]): an arc already
 * current with its base has nothing to replay, and an arc with a dirty worktree
 * would have its replay declined server-side, since the move is a
 * `git reset --keep` that refuses over uncommitted work.
 *
 * **Boundness is not consulted.** `decide_for_arc` in the base-motion engine
 * gates the automatic replay on the autoreplay flags, an in-flight replay, the
 * join journal, and worktree dirt — never on whether a session holds the arc.
 * So "unbound" never meant "untended", and a bound diverged arc whose
 * repository has autoreplay off is precisely the population with no other
 * recourse. Neither autoreplay flag is on the wire and neither is put there:
 * a client predicting whether the engine is about to act would be
 * re-implementing that gate behind glass.
 */
export function replayDisabledReason(entry: {
  base: string;
  base_ahead?: number;
  worktree_dirty: boolean;
  replay_conflict_paths?: string[];
}): string | null {
  const diverged =
    (entry.base_ahead ?? 0) > 0 || (entry.replay_conflict_paths ?? []).length > 0;
  if (!diverged) return `already current with ${entry.base}`;
  if (entry.worktree_dirty) return "its worktree has uncommitted changes";
  return null;
}

/** Every verb an arc row can carry. */
export type ArcVerbKind =
  | ArcTransportVerb
  | "join"
  | "changes"
  | "diff"
  | "bind"
  | "unbind"
  | "replay"
  | "discard";

/** Which surface is asking. */
export type ArcVerbSurface = "arcs" | "popover" | "changes";

/** One verb as a surface draws it. */
export interface ArcVerb<K extends ArcVerbKind = ArcVerbKind> {
  kind: K;
  /** The button's word. */
  word: string;
  /** The sentence the hover and the screen reader both read, refusal and all. */
  label: string;
  /** Why the arc's state refuses it right now, or null when it is available. */
  refusal: string | null;
}

/** The first slot's verb when it is a transport act, which needs a destination. */
export interface ArcTransportVerbEntry extends ArcVerb<ArcTransportVerb> {
  /** Which card the press acts as ({@link resolveTransportActor}). */
  actor: TransportActor;
}

/** The row, in its one order. */
export interface ArcVerbSet {
  /** The arc's next step, or null when its state names none ([B04]). */
  next: ArcTransportVerbEntry | ArcVerb<"join"> | null;
  /** The view, or null when there is nothing to open ([B06]). */
  view: ArcVerb<"changes" | "diff"> | null;
  /** Bind or Unbind, Replay, Discard — whichever the surface may reach. */
  housekeeping: ArcVerb<"bind" | "unbind" | "replay" | "discard">[];
}

/** A housekeeping verb the surface may reach, with its surface-level refusal. */
export interface ArcVerbReach {
  /** Why the surface refuses it right now (a turn running, a round trip in
   *  flight, no card to aim at), or null. */
  refusal: string | null;
}

/** The live facts the join gate judges, beyond the arc's stage and draft. */
export interface ArcVerbJoinGate {
  /** The arc's server-owned join state, or null when the feed sends none. */
  state: ArcJoinStateWire | null;
  /** Whether any session holding the arc is still working (`holders_busy`). */
  holderBusy: boolean;
  /** Whether the bound card is mid-turn, where the surface can see it. */
  turnInProgress: boolean;
  /** Whether a join round trip is already out for the bound card. */
  pending: boolean;
}

/** The gate's facts for an arc that cannot be joined at all — one that is
 *  documents alone, whose first slot is never Join. */
export const NO_JOIN_GATE: ArcVerbJoinGate = {
  state: null,
  holderBusy: false,
  turnInProgress: false,
  pending: false,
};

/** What {@link arcVerbs} reads. */
export interface ArcVerbInput {
  surface: ArcVerbSurface;
  /** The arc's display name. */
  arc: string;
  /** The project the arc belongs to. */
  projectDir: string;
  /** The run driving the arc, or null when none is. */
  run: ArcRunState | null;
  /** Which of the arc's documents exist. */
  documents: ArcDocuments | undefined;
  /** The one live session holding the arc, or null. */
  boundSession: string | null;
  /** Whether a card bound to {@link boundSession} is open in the deck. */
  boundCardOpen: boolean;
  /** The arc's derived stage word (`ready`, `built`, `audited`, …). */
  stage: string | undefined;
  /**
   * The engine's re-audit on this arc, off the feed's `restamp`, or
   * absent. A job running refuses the Re-audit press, as the server does:
   * the machine is already answering the stale audit.
   */
  restamp?: ArcRestampWire | null;
  /** The join message drafted for the arc — what the join would land — or null. */
  draft: string | null;
  /**
   * What the composer's join gate reads besides the message
   * ({@link evaluateJoinGate}). Join… opens the bound card's join mode, whose
   * own Join lands, so it refuses exactly what that Join would refuse rather
   * than open a mode whose press is already doomed ([B09]).
   */
  joinGate: ArcVerbJoinGate;
  /**
   * The arc's branch facts, or null for an arc that is documents alone. A
   * branchless arc has nothing to replay and no range to diff, and its
   * Discard is the documents' delete ([B07]).
   */
  branch: ArcBranchFacts | null;
  /** The card a Start or a Resume falls through to — the Arcs card's followed
   *  card, the lane's own card — or null. */
  followed: FollowedCardFacts | null;
  /** The housekeeping verbs this surface may reach; null is absent. */
  reach: {
    /** Bind or Unbind; `bound` picks the word ([B09]: every surface carries
     *  the binding verb in whichever word the arc's state reads). */
    binding: (ArcVerbReach & { bound: boolean }) | null;
    replay: ArcVerbReach | null;
    discard: ArcVerbReach | null;
  };
}

const TRANSPORT_WORD: Record<ArcTransportVerb, string> = {
  start: "Start",
  resume: "Resume",
  stop: "Stop",
};

/**
 * The word a transport verb reads while its press is out: the verb in
 * progress, in the label's own case. A Resume that is the re-audit reads
 * "Re-auditing", since that is the act the press named.
 */
export function transportPendingWord(kind: ArcTransportVerb, word: string): string {
  if (kind === "resume" && word === "Re-audit") return "Re-auditing";
  return TRANSPORT_PENDING_WORD[kind];
}

const TRANSPORT_PENDING_WORD: Record<ArcTransportVerb, string> = {
  start: "Starting",
  resume: "Resuming",
  stop: "Stopping",
};

/**
 * Every word the next-step slot can wear. The slot's button reserves the width
 * of the widest, so an answer that moves the arc from Stop to Resume, or on to
 * Re-audit or Join…, never moves the row (`briefs/stable-verb-buttons-brief.md`
 * [B03]).
 */
export const NEXT_STEP_WORDS: readonly string[] = [
  TRANSPORT_WORD.start,
  TRANSPORT_WORD.stop,
  TRANSPORT_WORD.resume,
  "Re-audit",
  "Join…",
];

/**
 * What a verb's hover bubble says: its bare word, or, while it is refused, its
 * word and why ("Unbind: a turn is running"). The sentence the screen reader
 * hears is the verb's `label`; the bubble is the short form
 * (`briefs/stable-verb-buttons-brief.md` [B06], [B07]).
 */
export function verbTip(verb: Pick<ArcVerb, "word" | "refusal">): string {
  if (verb.refusal === null) return verb.word;
  // "Join…" names a door; before a reason its ellipsis reads as a stutter.
  return `${verb.word.replace(/…$/, "")}: ${verb.refusal}`;
}

/** The sentence a verb labels itself with, its refusal appended when it has one. */
function withRefusal(sentence: string, refusal: string | null): string {
  return refusal === null ? sentence : `${sentence} — ${refusal}`;
}

/**
 * Why Join… is refused, or null.
 *
 * Join… opens the arc's bound card in join mode, where that card's own Join
 * lands — so the session it acts for is the arc's bound one, and the press
 * needs a message to land. An arc with no live bound session refuses "no
 * card holds it" — a card the user closed released it ([L27]). A bound
 * session no card shows is not a refusal: the press seats the session and the
 * card opens into join mode. One that names no
 * project has nowhere to be seated, and says so. Past those, it is the
 * composer's own gate over the same facts, in the same sentences: a conflict,
 * a blocker, a stale resolution, a holder still working, or a join already
 * out refuses Join… exactly as it refuses the card's own Join.
 */
function joinRefusal(input: ArcVerbInput): string | null {
  if (input.boundSession === null) return "no card holds it";
  if (!input.boundCardOpen && input.projectDir === "") {
    return "its card is closed and its project is unknown";
  }
  if (input.draft === null || input.draft.trim() === "") {
    return "it has no join message yet";
  }
  const { state, holderBusy, turnInProgress, pending } = input.joinGate;
  const outcome = deriveJoinOutcome(state);
  const gate = evaluateJoinGate({
    turnInProgress,
    holderBusy,
    runLive: joinRunLive(state),
    auditStale: input.stage === ARC_STAGE_AUDIT_STALE,
    joinPhase: pending ? "pending" : "idle",
    outcome,
    message: input.draft,
  });
  if (gate.ok) return null;
  return joinDisabledReason(gate.reason, outcome);
}

/** The first slot ([B04]). */
function nextVerb(input: ArcVerbInput): ArcVerbSet["next"] {
  const auditStale = input.stage === ARC_STAGE_AUDIT_STALE;
  const face = transportFace({
    arc: input.run,
    boundSession: input.boundSession,
    hasDocument: hasAnyDocument(input.documents),
    auditStale,
  });
  // A live wheel outranks the offer, as it does in the join register: the
  // arc's next act while it runs is ending the run, whatever its stage word
  // says. Past that, a joinable arc's next act is the join — over a Resume
  // too, because an arc already ready is not waiting on its walk.
  // The verb is a door: it opens the bound card's join mode, where Z5's
  // bare "Join" lands, so it reads "Join…" — more follows before the act.
  if (face !== "stop" && JOINABLE_STAGES.has(input.stage ?? "")) {
    const refusal = joinRefusal(input);
    const base = input.branch?.base ?? "main";
    return {
      kind: "join",
      word: "Join…",
      label: withRefusal(`Join arc ${input.arc} onto ${base}…`, refusal),
      refusal,
    };
  }
  if (face === "none") return null;
  const actor = resolveTransportActor({
    face,
    boundSession: input.boundSession,
    surface: input.surface,
    followed: input.followed,
    projectDir: input.projectDir,
    arc: input.arc,
  });
  // A Resume on a done arc is the re-audit: the same press and the same
  // door, named for what it does.
  const reaudit = face === "resume" && auditStale && input.run?.done === true;
  const word = reaudit ? "Re-audit" : TRANSPORT_WORD[face];
  // …and refused while the engine's re-audit holds the arc, in the server's own
  // terms: a press then would seat a second answer beside the machine's.
  const refusal =
    reaudit && restampRunning(input)
      ? restampRefusal(input.restamp?.deadline)
      : actor.reason;
  return {
    kind: face,
    word,
    label: withRefusal(`${word} arc ${input.arc}`, refusal),
    refusal,
    actor,
  };
}

/**
 * Why Re-audit is refused while the engine's re-audit runs: the job is the
 * answer already under way, and its horizon is when the press opens again.
 */
export function restampRefusal(deadline: string | undefined): string {
  const by = restampEndsBy(deadline);
  if (by === null) return "the re-audit is already running";
  return `the re-audit is already running — it ends by ${by}`;
}

/** The view slot ([B06]): Changes on the Arcs card and the popover, Diff in
 *  the lane. */
function viewVerb(input: ArcVerbInput): ArcVerbSet["view"] {
  if (input.surface === "changes") {
    // Absent rather than refused with nothing past the base: an empty range
    // would open an empty card, and no gesture here changes that.
    if (input.branch === null || !input.branch.hasRange) return null;
    return {
      kind: "diff",
      word: "Diff",
      label: `Open the ${input.arc} arc diff in a card`,
      refusal: null,
    };
  }
  // The popover is the bound card's own, so its Changes shade is always there.
  // The Arcs card reveals the bound card's shade, which needs that card.
  const refusal =
    input.surface === "popover"
      ? null
      : input.boundSession === null
        ? "no card holds it"
        : !input.boundCardOpen
          ? "its card is closed"
          : null;
  return {
    kind: "changes",
    word: "Changes",
    label: withRefusal(`Show arc ${input.arc} in Changes`, refusal),
    refusal,
  };
}

/** Bind or Unbind, Replay, Discard — in that order ([B02]). */
function housekeepingVerbs(input: ArcVerbInput): ArcVerbSet["housekeeping"] {
  const verbs: ArcVerbSet["housekeeping"] = [];
  const { binding, replay, discard } = input.reach;
  if (binding !== null) {
    const word = binding.bound ? "Unbind" : "Bind";
    verbs.push({
      kind: binding.bound ? "unbind" : "bind",
      word,
      label: withRefusal(`${word} arc ${input.arc}`, binding.refusal),
      refusal: binding.refusal,
    });
  }
  // A branchless arc has no rounds to replay, so Replay is absent there.
  if (replay !== null && input.branch !== null) {
    const refusal = replay.refusal ?? replayDisabledReason(input.branch);
    verbs.push({
      kind: "replay",
      // The bare word on the button; the destination rides the label, which
      // is the tooltip. "Replay onto main" was the widest verb in the row and
      // broke the housekeeping group at the sidebar's width.
      word: "Replay",
      label: withRefusal(
        `Replay arc ${input.arc} onto ${input.branch.base}`,
        refusal,
      ),
      refusal,
    });
  }
  if (discard !== null) {
    verbs.push({
      kind: "discard",
      word: "Discard",
      label: withRefusal(`Discard arc ${input.arc}`, discard.refusal),
      refusal: discard.refusal,
    });
  }
  return verbs;
}

/** The row's whole verb set, in its one order ([B10]). */
export function arcVerbs(input: ArcVerbInput): ArcVerbSet {
  return {
    next: nextVerb(input),
    view: viewVerb(input),
    housekeeping: housekeepingVerbs(input),
  };
}

/**
 * What Discard's confirm says, and the word on its button.
 *
 * One short question. The popover is anchored to the arc's own row, so it
 * names neither the arc nor the mechanics of teardown; a branchless arc's
 * discard is the documents' delete ([B07]).
 */
export function discardConfirm(branchless: boolean): { message: string; confirmLabel: string } {
  return branchless
    ? { message: "Delete this arc's documents?", confirmLabel: "Delete" }
    : { message: "Discard this arc?", confirmLabel: "Discard" };
}
