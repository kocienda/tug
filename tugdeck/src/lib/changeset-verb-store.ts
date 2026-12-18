/**
 * Changeset card CONTROL verbs — app-level round-trip store.
 *
 * Two verbs ride here. `changeset_git_init { project_dir }` is the non-repo
 * "Initialize git" affordance: the deck sends the CONTROL request and
 * tugcast's supervisor replies `changeset_git_init_ok { project_dir }` /
 * `changeset_git_init_err { project_dir, detail }` (Spec S07). On success the
 * server fires the aggregate recompute, so the project's section self-heals to
 * a clean repo and drops its Init affordance — there is no client-side flip;
 * this store only tracks the in-flight request and any error to surface.
 *
 * `changeset_commit { project_dir, files, message }` commits exactly the
 * card-selected files (Spec S03, [P15]); the reply carries the new HEAD sha
 * and the numstat receipt (`_ok {sha, receipt}`) or the git stderr detail
 * (`_err {detail}`). Commit state is keyed by the initiating card *entry*
 * (the response only names the project, so the store correlates through a
 * project→entry in-flight map).
 *
 * `changeset_claim { project_dir, session_id, files }` promotes hinted files
 * into a session's changeset ([D120]); the reply carries the count actually
 * written (`_ok {claimed}`) or a guard's refusal (`_err {detail}`). Success
 * shows itself — the rows migrate on the next aggregate recompute — but a
 * refusal has no other surface, so the round trip is tracked and keyed by the
 * initiating card entry the way commit is.
 *
 * `changeset_disclaim { project_dir, session_id, files }` is claim's inverse:
 * the session renounces the listed files and they fall to another live owner or
 * back to unattributed. The reply carries the ledger rows deleted
 * (`_ok {disclaimed}`) or a guard's refusal (`_err {detail}`), and is tracked
 * and keyed exactly as claim is.
 *
 * `changeset_replay { project_dir, arc, session_id? }` replays an arc's rounds
 * onto its base branch's current tip. Its reply carries the server's own
 * outcome word plus that outcome's fields (`_ok {outcome, …}`) or a guard's
 * refusal (`_err {detail}`). Three of the five outcomes — `current`,
 * `deferred`, `conflicted` — move nothing an arc row can show, so the outcome
 * is also reported to {@link arcReplayOutcomeStore}, which the card's notice
 * controller turns into a pane bulletin. Without that a press whose answer was
 * "I declined, and here is why" would be indistinguishable from a dead button.
 *
 * Git-init state is keyed by `project_dir` (several non-repo projects can be
 * open at once). Consumed via {@link useChangesetGitInit} /
 * {@link useChangesetCommit} / {@link useChangesetClaim} /
 * {@link useChangesetDisclaim}; attached once at app boot with
 * {@link attachChangesetVerbStore}.
 *
 * Laws: [L02] external state enters React through useSyncExternalStore only.
 *
 * @module lib/changeset-verb-store
 */

import { Subscribable } from "@/lib/subscribable";
import { useSyncExternalStore } from "@/lib/gesture-scope";


import type { TugConnection } from "../connection";
import { FeedId } from "../protocol";
import { stagedPathsOf, type StagedPath } from "./changeset-types";
import {
  ANOTHER_PAGE_ENTRY_KEY,
  arcReplayOutcomeStore,
  type ArcReplayOutcomeWord,
} from "./arc-replay-outcome-store";
import { gitLogStore } from "./git-log-store";
import { getChangesetJoinStore, pressAcknowledgementMs } from "./changeset-join-store";
import { getChangesetAllStore } from "./changeset-all-store";

export type GitInitPhase = "idle" | "pending" | "error";

export interface GitInitState {
  phase: GitInitPhase;
  error: string | null;
}

/** Shared idle state — a stable reference so `useSyncExternalStore` is quiet. */
const IDLE: GitInitState = Object.freeze({ phase: "idle", error: null });

export type CommitPhase = "idle" | "pending" | "error" | "done";

/** One commit round trip's state, keyed by the initiating card entry. */
export interface CommitState {
  phase: CommitPhase;
  error: string | null;
  /**
   * The staged paths a refused commit named, when the refusal was the index
   * holding content the commit was not asked to land. Null for every other
   * failure and every other phase. Held as the wire's own array so a reader
   * comparing by identity sees one value for one failure.
   */
  staged: readonly StagedPath[] | null;
  /** New HEAD sha when `phase === "done"`. */
  sha: string | null;
  /** `git show --numstat --format= HEAD` receipt when `phase === "done"`. */
  receipt: string | null;
  /** Server-formatted standard commit summary (S02) when `phase === "done"`. */
  summary: string | null;
  /**
   * The shell-ledger row the server persisted this landing's receipt as, when
   * it persisted one. The live transcript row is painted under that identity,
   * so a later restore of the same ledger row settles it in place instead of
   * seating a second copy of one landing. `null` when nothing was persisted
   * (no session id, no ledger, a ledger error) — the row then takes a local
   * identity and the pre-existing duplication risk stands for that case alone.
   */
  receiptId: number | null;
}

const COMMIT_IDLE: CommitState = Object.freeze({
  phase: "idle",
  error: null,
  staged: null,
  sha: null,
  receipt: null,
  summary: null,
  receiptId: null,
});

export type PushPhase = "idle" | "pending" | "done" | "error";

/**
 * One push round trip's state, keyed by the initiating card entry.
 *
 * A push elects nothing and produces no sha of its own — the commits it moved
 * already existed — so unlike {@link CommitState} there is no `sha` and no
 * `receipt` numstat. What it has to say is the server-formatted summary (Spec
 * S01) and how many commits went.
 */
export interface PushState {
  phase: PushPhase;
  error: string | null;
  /** Server-formatted push summary (Spec S01) when `phase === "done"`. */
  summary: string | null;
  /** The persisted receipt's ledger row id — see {@link CommitState.receiptId}. */
  receiptId: number | null;
  /** How many commits the push moved, when `phase === "done"`. */
  commits: number | null;
}

const PUSH_IDLE: PushState = Object.freeze({
  phase: "idle",
  error: null,
  summary: null,
  receiptId: null,
  commits: null,
});

/**
 * One arc-landing round trip's state, keyed by the initiating card entry.
 *
 * This is the *execute* round trip and nothing else. What a landing would do —
 * blockers, conflicts, the offer — arrives on the arc's feed
 * entry as server-owned state, so the card asks nothing and the phases here
 * describe only a landing the user pressed for.
 *
 * `pending` is an execute in flight; `done` means a commit was made and the
 * entry will drop on the next aggregate recompute; `error` carries a refusal
 * (e.g. "Nothing to join"), including a join that landed nothing because its
 * merge conflicted — that one names the paths and carries the receipt the
 * transcript keeps.
 */
export type JoinPhase = "idle" | "pending" | "done" | "error";

export interface JoinState {
  phase: JoinPhase;
  error: string | null;
  /** Conflicting paths a refused join named; empty otherwise. */
  conflicts: readonly string[];
  /** The landing commit sha when `phase === "done"`. */
  commitHash: string | null;
  /**
   * The server-formatted receipt (Spec S01): the landing's when `done`, and a
   * refused join's when the server recorded one for it.
   */
  summary: string | null;
  /** The persisted receipt's ledger row id — see {@link CommitState.receiptId}. */
  receiptId: number | null;
}

const JOIN_IDLE: JoinState = Object.freeze({
  phase: "idle",
  error: null,
  conflicts: Object.freeze([]) as readonly string[],
  commitHash: null,
  summary: null,
  receiptId: null,
});

/**
 * The sentence a join press ends on when nothing answered it by the press
 * horizon. It claims no outcome: the join may have run, and the arc's feed
 * entry is what says whether it landed.
 */
export const JOIN_UNACKNOWLEDGED =
  "Join got no answer in 60 seconds — it may still have run; this updates when the feed does.";

export type ClaimPhase = "idle" | "pending" | "error" | "done";

/**
 * One claim round trip's state, keyed by the initiating card entry.
 *
 * `claimed` is the server's receipt — how many of the requested paths it wrote
 * a proof row for. The server writes the whole gesture as one transactional
 * batch, so this is the full count or zero; the shortfall rule stays as the
 * guard that catches any other way a claim could silently do nothing (a path
 * skipped before the batch for landing outside the repo, most of all).
 */
export interface ClaimState {
  phase: ClaimPhase;
  error: string | null;
  /** Paths the server reports it claimed; null until a reply lands. */
  claimed: number | null;
  /** Paths this round trip asked for; null when idle. */
  requested: number | null;
}

const CLAIM_IDLE: ClaimState = Object.freeze({
  phase: "idle",
  error: null,
  claimed: null,
  requested: null,
});

export type DisclaimPhase = "idle" | "pending" | "error" | "done";

/**
 * One disclaim round trip's state, keyed by the initiating card entry — the
 * inverse of {@link ClaimState}.
 *
 * `disclaimed` is the server's receipt: the number of ledger **rows** deleted,
 * not paths. One path can carry several rows (a proof row and a bracket row
 * for the same file), and a path the session no longer holds carries none, so
 * there is no shortfall rule to run against `requested` — a count under the
 * request is an ordinary outcome, not a silent failure. `changeset_disclaim_err`
 * is the only failure signal, and it is explicit.
 */
export interface DisclaimState {
  phase: DisclaimPhase;
  error: string | null;
  /** Ledger rows the server reports it deleted; null until a reply lands. */
  disclaimed: number | null;
  /** Paths this round trip asked for; null when idle. */
  requested: number | null;
}

const DISCLAIM_IDLE: DisclaimState = Object.freeze({
  phase: "idle",
  error: null,
  disclaimed: null,
  requested: null,
});

/**
 * One arc-discard round trip's state, keyed by the initiating card entry.
 *
 * `done` is a terminal phase rather than a return to idle: the discard's
 * receipt hangs off that edge, and pending → idle would be indistinguishable
 * from a manual clear. `clearDiscard` is still the way back to idle.
 */
export type DiscardPhase = "idle" | "pending" | "error" | "done";

export interface DiscardState {
  phase: DiscardPhase;
  error: string | null;
  /** The server-formatted discard summary (Spec S02) when `phase === "done"`. */
  summary: string | null;
  /** The persisted receipt's ledger row id — see {@link CommitState.receiptId}. */
  receiptId: number | null;
}

const DISCARD_IDLE: DiscardState = Object.freeze({
  phase: "idle",
  error: null,
  summary: null,
  receiptId: null,
});

/**
 * One documents-delete round trip's state, keyed by the initiating card entry.
 *
 * The discard's shape over a different verb, and deliberately its own state
 * rather than a second meaning for `DiscardState`: a delete destroys a brief
 * and touches no branch, so the two can never be read for one another — not on
 * the wire, not in the store, and not in the receipt a row shows.
 */
export type DeleteDocumentsPhase = "idle" | "pending" | "error" | "done";

export interface DeleteDocumentsState {
  phase: DeleteDocumentsPhase;
  error: string | null;
  /** The server-formatted delete summary when `phase === "done"`. */
  summary: string | null;
  /** The persisted receipt's ledger row id — see {@link CommitState.receiptId}. */
  receiptId: number | null;
}

const DELETE_DOCUMENTS_IDLE: DeleteDocumentsState = Object.freeze({
  phase: "idle",
  error: null,
  summary: null,
  receiptId: null,
});

/**
 * An arc's terminal receipt, as the server announced it ([P12]).
 *
 * Not a round-trip state and deliberately not shaped like one: it has no
 * phases, because nothing here asked for it and nothing is waiting on it. The
 * arc ended on a server tick, the durable row was written before this frame
 * was sent, and this is the announcement that lets the card paint its live
 * copy under the same row identity instead of waiting for a restore.
 */
export interface ArcReceipt {
  /** The arc whose arc ended. */
  arc: string;
  /** The server-formatted receipt text — the one source both copies read. */
  summary: string;
  /** The persisted ledger row's id — see {@link CommitState.receiptId}. */
  receiptId: number | null;
  /** The ledger row's clock — see {@link startedAtMsOf}. */
  startedAtMs: number | null;
}

/**
 * One announced arc ledger gesture — a step opened, closed, withdrawn, reset
 * or reopened, a run declared, an arc created, a round committed, a mark made.
 *
 * Unlike {@link ArcReceipt} these are a **sequence**: a run makes dozens, and
 * every one is meant to be read. `seq` is this store's own monotonic counter,
 * which is what lets a card append only the notes that arrived after it
 * started watching — a receipt id cannot serve, because the server writes
 * `null` for it whenever no shell ledger is configured.
 */
export interface ArcNote {
  /** The verb as it was typed, rendered after the row's `$` sigil. */
  command: string;
  /** The one sentence announcing what the gesture did. */
  note: string;
  /** The persisted ledger row's id — see {@link CommitState.receiptId}. */
  receiptId: number | null;
  /** The ledger row's clock — see {@link startedAtMsOf}. */
  startedAtMs: number | null;
  /** This store's arrival order. Strictly increasing, never reused. */
  seq: number;
}

/**
 * One write of the engine's re-audit row, as its frame announced it.
 *
 * A re-audit is one ledger row the server rewrites as it waits, runs and
 * ends; each rewrite sends a frame with the same `receiptId`, and the card
 * upserts the turn by it. Like {@link ArcNote} these are a sequence, and
 * `seq` is what a card reads to append only what arrived after it began
 * watching.
 */
export interface ArcReaudit {
  /** The arc the re-audit is of. */
  arc: string;
  /** The server-formatted row — the one source both copies read. */
  summary: string;
  /** The persisted ledger row's id — see {@link CommitState.receiptId}. */
  receiptId: number | null;
  /** The row's first write's clock, so every rewrite keeps the row's seat. */
  startedAtMs: number | null;
  /** This store's arrival order. Strictly increasing, never reused. */
  seq: number;
}

/**
 * One arc-replay round trip's state, keyed by the initiating card entry.
 *
 * `outcome` is the server's own word — `current`, `replayed`, `recorded`,
 * `deferred`, `conflicted` — and `detail` the text that goes with a `deferred`.
 * Three of those five move nothing the row can show, which is why the outcome
 * also reports to {@link arcReplayOutcomeStore} for the pane bulletin.
 */
export type ReplayPhase = "idle" | "pending" | "error" | "done";

export interface ReplayState {
  phase: ReplayPhase;
  /** The server's outcome word when `phase === "done"`. */
  outcome: string | null;
  /** A `deferred` outcome's detail. */
  detail: string | null;
  error: string | null;
}

const REPLAY_IDLE: ReplayState = Object.freeze({
  phase: "idle",
  outcome: null,
  detail: null,
  error: null,
});

/**
 * Correlation key for a join/discard reply.
 *
 * The workspace's canonical key ([L29]), never a raw binding path — the server
 * echoes `project_dir` back exactly as it was sent, so keying on what was sent
 * is what makes the correlation exact rather than approximately right.
 */
function verbKey(workspaceKey: string, arc: string): string {
  return `${workspaceKey}\x00${arc}`;
}

/**
 * The `receipt_id` a landing's `_ok` frame carries — the shell-ledger row the
 * server persisted the receipt as. Absent (an older tugcast) or non-numeric
 * reads as `null`, which is the same answer as "nothing was persisted".
 */
function receiptIdOf(body: Record<string, unknown>): number | null {
  return typeof body.receipt_id === "number" ? body.receipt_id : null;
}

/**
 * The `started_at_ms` an arc frame carries — the clock of the ledger row it
 * announces. A card seats its live copy by it, so the live seat and the one a
 * restore computes from the same row agree. Absent (an older tugcast) or
 * non-numeric reads as `null`, and the card falls back to arrival time.
 */
function startedAtMsOf(body: Record<string, unknown>): number | null {
  return typeof body.started_at_ms === "number" ? body.started_at_ms : null;
}

/**
 * How many announced arc gestures this store keeps per session.
 *
 * The transcript is where they live; this is only the hand-off between the
 * frame arriving and each card's next `onChange`, so a bound well above any
 * one run's burst is generous.
 */
const ARC_NOTE_CAP = 500;

/** The shared empty answer, so a session with no notes allocates nothing. */
const EMPTY_ARC_NOTES: readonly ArcNote[] = Object.freeze([]);

/** The shared empty answer for a session with no re-audit frames. */
const EMPTY_ARC_REAUDITS: readonly ArcReaudit[] = Object.freeze([]);

export interface JoinArgs {
  preview: boolean;
  strategy?: "squash" | "merge" | "rebase";
  message?: string;
  /** Resume an interrupted teardown from the journal (Spec S04). */
  continueJoin?: boolean;
  /** The card's tug session id, so the landing leaves a receipt ([P06]). */
  sessionId?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** The detail for a claim the server accepted but under-delivered on. */
function claimShortfallDetail(claimed: number, requested: number): string {
  const files = requested === 1 ? "file" : "files";
  if (claimed === 0) {
    return `The ledger refused all ${requested} ${files}. Attribution may be degraded — check the log and restart Tug if it persists.`;
  }
  return `Only ${claimed} of ${requested} ${files} were claimed; the ledger refused the rest.`;
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === "string");
}

export class ChangesetVerbStore extends Subscribable {
  private readonly _connection: TugConnection;
  private readonly _unsubscribe: () => void;
  /** project_dir → git-init request state. Absent ⇒ idle. */
  private _gitInit = new Map<string, GitInitState>();
  /** entry key → commit round-trip state. Absent ⇒ idle. */
  private _commits = new Map<string, CommitState>();
  /** project_dir → the entry key whose commit is in flight. */
  private _commitInflight = new Map<string, string>();
  /** entry key → push round-trip state. Absent ⇒ idle. */
  private _pushes = new Map<string, PushState>();
  /** project_dir → the entry key whose push is in flight. */
  private _pushInflight = new Map<string, string>();
  /** entry key → join round-trip state. Absent ⇒ idle. */
  private _joins = new Map<string, JoinState>();
  /** `verbKey(project_dir, arc)` → the entry key whose join is in flight. */
  private _joinInflight = new Map<string, string>();
  /**
   * `verbKey(project_dir, arc)` → the unacknowledged-press timer of a join
   * in flight, armed at the press and cleared by the first frame naming the
   * join — a beat of its narration, or its ending.
   */
  private _joinDeadlines = new Map<string, ReturnType<typeof setTimeout>>();
  /** entry key → claim round-trip state. Absent ⇒ idle. */
  private _claims = new Map<string, ClaimState>();
  /** project_dir → the entry key whose claim is in flight. */
  private _claimInflight = new Map<string, string>();
  /** entry key → disclaim round-trip state. Absent ⇒ idle. */
  private _disclaims = new Map<string, DisclaimState>();
  /** project_dir → the entry key whose disclaim is in flight. */
  private _disclaimInflight = new Map<string, string>();
  /** entry key → discard round-trip state. Absent ⇒ idle. */
  private _discards = new Map<string, DiscardState>();
  /** `verbKey(project_dir, arc)` → the entry key whose discard is in flight. */
  private _discardInflight = new Map<string, string>();
  /** entry key → documents-delete round-trip state. Absent ⇒ idle. */
  private _deleteDocuments = new Map<string, DeleteDocumentsState>();
  /** `verbKey(project_dir, arc)` → the entry key whose delete is in flight. */
  private _deleteDocumentsInflight = new Map<string, string>();
  /** entry key → replay round-trip state. Absent ⇒ idle. */
  private _replays = new Map<string, ReplayState>();
  /** `verbKey(project_dir, arc)` → the entry key whose replay is in flight. */
  private _replayInflight = new Map<string, string>();
  /** tug session id → the newest arc receipt the server announced for it. */
  private _arcReceipts = new Map<string, ArcReceipt>();
  /** tug session id → the arc gestures announced for it, in arrival order. */
  private _arcNotes = new Map<string, ArcNote[]>();
  /** The monotonic arrival counter behind {@link ArcNote.seq}. */
  private _arcNoteSeq = 0;
  /** tug session id → the re-audit row writes announced for it, in arrival order. */
  private _arcReaudits = new Map<string, ArcReaudit[]>();
  /** The monotonic arrival counter behind {@link ArcReaudit.seq}. */
  private _arcReauditSeq = 0;
  private readonly _decoder = new TextDecoder();

  constructor(connection: TugConnection) {
    super();
    this._connection = connection;
    this._unsubscribe = connection.onFrame(FeedId.CONTROL, (payload) =>
      this._onControl(payload),
    );
  }

  private _onControl(payload: Uint8Array): void {
    let body: unknown;
    try {
      body = JSON.parse(this._decoder.decode(payload));
    } catch {
      return;
    }
    if (!isRecord(body) || typeof body.action !== "string") return;
    // Whatever this client put in `project_dir`: the server echoes the field
    // back verbatim, so every correlation below is against what was sent rather
    // than against a spelling the server chose. Each arc/join send now carries
    // the workspace's canonical key ([L29]), which is what makes it exact.
    const sentDir = typeof body.project_dir === "string" ? body.project_dir : null;
    if (sentDir === null) return;
    // Any frame naming a join is proof the press was heard: the server took
    // its occupancy hold before the first beat, however long the land runs.
    if (
      (body.action === "changeset_join_land_delta" ||
        body.action === "changeset_join_ok" ||
        body.action === "changeset_join_err") &&
      typeof body.arc === "string"
    ) {
      this._clearJoinDeadline(verbKey(sentDir, body.arc));
    }

    if (body.action === "changeset_git_init_ok") {
      // Success: the aggregate recompute (server bump) removes this project's
      // non-repo section shortly. Clear the in-flight state meanwhile.
      this._setGitInit(sentDir, IDLE);
      // The History shade rides a separate GIT_LOG singleton: a fresh `git
      // init` leaves an unborn HEAD that moves no HEAD, so no GIT_HEAD signal
      // arrives to shake its cached `no_repo` snapshot. Nudge it directly so
      // History flips off "Not a git repository" in lockstep with Changes.
      gitLogStore()?.onRepoInitialized(sentDir);
    } else if (body.action === "changeset_git_init_err") {
      const detail = typeof body.detail === "string" ? body.detail : "git init failed";
      this._setGitInit(sentDir, { phase: "error", error: detail });
    } else if (body.action === "changeset_commit_ok") {
      const entryKey = this._commitInflight.get(sentDir);
      if (entryKey === undefined) return;
      this._commitInflight.delete(sentDir);
      this._setCommit(entryKey, {
        phase: "done",
        error: null,
        staged: null,
        sha: typeof body.sha === "string" ? body.sha : null,
        receipt: typeof body.receipt === "string" ? body.receipt : null,
        summary: typeof body.summary === "string" ? body.summary : null,
        receiptId: receiptIdOf(body),
      });
    } else if (body.action === "changeset_commit_err") {
      const entryKey = this._commitInflight.get(sentDir);
      if (entryKey === undefined) return;
      this._commitInflight.delete(sentDir);
      const detail = typeof body.detail === "string" ? body.detail : "git commit failed";
      this._setCommit(entryKey, {
        phase: "error",
        error: detail,
        staged: stagedPathsOf(body.staged),
        sha: null,
        receipt: null,
        summary: null,
        receiptId: null,
      });
    } else if (body.action === "changeset_push_ok") {
      const entryKey = this._pushInflight.get(sentDir);
      if (entryKey === undefined) return;
      this._pushInflight.delete(sentDir);
      this._setPush(entryKey, {
        phase: "done",
        error: null,
        summary: typeof body.summary === "string" ? body.summary : null,
        receiptId: receiptIdOf(body),
        commits: typeof body.commits === "number" ? body.commits : null,
      });
    } else if (body.action === "changeset_push_err") {
      const entryKey = this._pushInflight.get(sentDir);
      if (entryKey === undefined) return;
      this._pushInflight.delete(sentDir);
      const detail = typeof body.detail === "string" ? body.detail : "git push failed";
      this._setPush(entryKey, {
        phase: "error",
        error: detail,
        summary: null,
        receiptId: null,
        commits: null,
      });
    } else if (body.action === "changeset_claim_ok") {
      // The rows were drawn moved when the claim was sent; the answer says
      // whether that drawing stands until the recompose's frame or comes down.
      getChangesetAllStore()?.settleClaim(
        sentDir,
        "ok",
        typeof body.claimed === "number" ? body.claimed : 0,
      );
      const entryKey = this._claimInflight.get(sentDir);
      if (entryKey === undefined) return;
      this._claimInflight.delete(sentDir);
      const requested = this._claims.get(entryKey)?.requested ?? null;
      const claimed = typeof body.claimed === "number" ? body.claimed : 0;
      // A shortfall is a failure with a receipt attached, not a success.
      const shortfall = requested !== null && claimed < requested;
      // The server's honesty check ([D120]): a claim whose rows landed but
      // whose claimant it cannot vouch for warns instead of handing back a
      // green count that undoes itself. Surfaced through the same error
      // path — a claim that will not hold is not a success.
      const warning = typeof body.warning === "string" ? body.warning : null;
      this._setClaim(entryKey, {
        phase: shortfall || warning !== null ? "error" : "done",
        error: shortfall ? claimShortfallDetail(claimed, requested) : warning,
        claimed,
        requested,
      });
    } else if (body.action === "changeset_claim_err") {
      getChangesetAllStore()?.settleClaim(sentDir, "err", 0);
      const entryKey = this._claimInflight.get(sentDir);
      if (entryKey === undefined) return;
      this._claimInflight.delete(sentDir);
      const requested = this._claims.get(entryKey)?.requested ?? null;
      const detail = typeof body.detail === "string" ? body.detail : "claim failed";
      this._setClaim(entryKey, {
        phase: "error",
        error: detail,
        claimed: 0,
        requested,
      });
    } else if (body.action === "changeset_disclaim_ok") {
      const entryKey = this._disclaimInflight.get(sentDir);
      if (entryKey === undefined) return;
      this._disclaimInflight.delete(sentDir);
      this._setDisclaim(entryKey, {
        phase: "done",
        error: null,
        disclaimed: typeof body.disclaimed === "number" ? body.disclaimed : 0,
        requested: this._disclaims.get(entryKey)?.requested ?? null,
      });
    } else if (body.action === "changeset_disclaim_err") {
      const entryKey = this._disclaimInflight.get(sentDir);
      if (entryKey === undefined) return;
      this._disclaimInflight.delete(sentDir);
      this._setDisclaim(entryKey, {
        phase: "error",
        error: typeof body.detail === "string" ? body.detail : "disclaim failed",
        disclaimed: 0,
        requested: this._disclaims.get(entryKey)?.requested ?? null,
      });
    } else if (body.action === "arc_receipt") {
      // The one unsolicited receipt in this store. Every other state here is
      // half of a round-trip this client started; an arc finishes on a server
      // tick with nobody waiting, so there is no in-flight entry to settle and
      // the frame is simply recorded under the session it names. The server
      // has already written the durable row — this is what lets the card paint
      // its copy now instead of at the next restore.
      const session = typeof body.tug_session_id === "string" ? body.tug_session_id : "";
      const summary = typeof body.summary === "string" ? body.summary : "";
      if (session.length === 0 || summary.length === 0) return;
      this._arcReceipts.set(session, {
        arc: typeof body.arc === "string" ? body.arc : "",
        summary,
        receiptId: receiptIdOf(body),
        startedAtMs: startedAtMsOf(body),
      });
      this.notify();
    } else if (body.action === "arc_note") {
      // The run's quiet lines. Unsolicited like `arc_receipt` and for the same
      // reason — a `tugtool arc` verb is a short-lived process with no client
      // waiting — but a sequence rather than a single value, because every one
      // of a run's gestures is meant to be read. The server has already
      // persisted each row, so this is the live copy; a card that mounts later
      // gets them from its restore.
      const session = typeof body.tug_session_id === "string" ? body.tug_session_id : "";
      const note = typeof body.note === "string" ? body.note : "";
      if (session.length === 0 || note.length === 0) return;
      const notes = this._arcNotes.get(session) ?? [];
      this._arcNoteSeq += 1;
      notes.push({
        command: typeof body.command === "string" ? body.command : "arc",
        note,
        receiptId: receiptIdOf(body),
        startedAtMs: startedAtMsOf(body),
        seq: this._arcNoteSeq,
      });
      // A long run makes hundreds; the transcript keeps them, this does not
      // need to. Trimming the head cannot lose a row a card still owed,
      // because a card consumes on every frame.
      if (notes.length > ARC_NOTE_CAP) notes.splice(0, notes.length - ARC_NOTE_CAP);
      this._arcNotes.set(session, notes);
      this.notify();
    } else if (body.action === "arc_reaudit") {
      // The engine's re-audit row, written at each of its transitions. No
      // client asked for it, so like `arc_note` it is recorded under the
      // session it names; the card upserts by the receipt id, so a rewrite
      // replaces its turn rather than adding one.
      const session = typeof body.tug_session_id === "string" ? body.tug_session_id : "";
      const summary = typeof body.summary === "string" ? body.summary : "";
      if (session.length === 0 || summary.length === 0) return;
      const writes = this._arcReaudits.get(session) ?? [];
      this._arcReauditSeq += 1;
      writes.push({
        arc: typeof body.arc === "string" ? body.arc : "",
        summary,
        receiptId: receiptIdOf(body),
        startedAtMs: startedAtMsOf(body),
        seq: this._arcReauditSeq,
      });
      if (writes.length > ARC_NOTE_CAP) writes.splice(0, writes.length - ARC_NOTE_CAP);
      this._arcReaudits.set(session, writes);
      this.notify();
    } else if (body.action === "changeset_join_ok") {
      const arc = typeof body.arc === "string" ? body.arc : null;
      if (arc === null) return;
      const key = verbKey(sentDir, arc);
      const entryKey = this._joinInflight.get(key);
      if (entryKey === undefined) return;
      this._joinInflight.delete(key);
      const conflicts = readStringArray(body.conflicts);
      const commitHash = typeof body.commit_hash === "string" ? body.commit_hash : null;
      if (body.previewed === true) {
        // Previews are the CLI's now. The arc's feed entry carries what a
        // landing would do, so a preview reply reaching this store describes a
        // question the card did not ask — it settles back to idle rather than
        // becoming a phase that outranks the feed's answer.
        this._setJoin(entryKey, JOIN_IDLE);
      } else if (commitHash !== null) {
        // The landed arc's overlay cell goes with it, so a reused arc name
        // never inherits a stale one. Done here rather than only by the
        // press's own subscriber, because an answer that arrives after the
        // press horizon finds that subscriber already gone.
        getChangesetJoinStore()?.clear(sentDir, arc);
        this._setJoin(entryKey, {
          phase: "done",
          error: null,
          conflicts: [],
          commitHash,
          // The landing's receipt, formatted by the server so the durable row
          // and the live one cannot drift (Spec S01) — and keyed by the server
          // so they are one transcript turn rather than two.
          summary: typeof body.summary === "string" ? body.summary : null,
          receiptId: receiptIdOf(body),
        });
      } else {
        // A real join that landed nothing. The server answers that with a
        // `changeset_join_err` naming the paths, so this frame is not one it
        // sends; it settles as the refusal it would be rather than as a
        // landing.
        this._setJoin(entryKey, {
          phase: "error",
          error: "The join landed nothing.",
          conflicts,
          commitHash: null,
          summary: null,
          receiptId: null,
        });
      }
    } else if (body.action === "changeset_join_err") {
      const arc = typeof body.arc === "string" ? body.arc : null;
      if (arc === null) return;
      const key = verbKey(sentDir, arc);
      const entryKey = this._joinInflight.get(key);
      if (entryKey === undefined) return;
      this._joinInflight.delete(key);
      const detail = typeof body.detail === "string" ? body.detail : "join failed";
      this._setJoin(entryKey, {
        phase: "error",
        error: detail,
        // A join refused over a conflicting merge names its paths and carries
        // the receipt the server recorded for it, so the transcript keeps the
        // row the shade's sentence is about.
        conflicts: readStringArray(body.conflicts),
        commitHash: null,
        summary: typeof body.summary === "string" ? body.summary : null,
        receiptId: receiptIdOf(body),
      });
    } else if (body.action === "changeset_discard_ok") {
      const arc = typeof body.arc === "string" ? body.arc : null;
      if (arc === null) return;
      const key = verbKey(sentDir, arc);
      const entryKey = this._discardInflight.get(key);
      if (entryKey === undefined) return;
      this._discardInflight.delete(key);
      // Success: the aggregate recompute drops this arc entry shortly (no
      // client-side flip). The phase settles on `done` carrying the receipt's
      // summary, which is the edge the transcript's discard row hangs off.
      this._setDiscard(entryKey, {
        phase: "done",
        error: null,
        summary: typeof body.summary === "string" ? body.summary : null,
        receiptId: receiptIdOf(body),
      });
    } else if (body.action === "changeset_discard_err") {
      const arc = typeof body.arc === "string" ? body.arc : null;
      if (arc === null) return;
      const key = verbKey(sentDir, arc);
      const entryKey = this._discardInflight.get(key);
      if (entryKey === undefined) return;
      this._discardInflight.delete(key);
      const detail = typeof body.detail === "string" ? body.detail : "discard failed";
      this._setDiscard(entryKey, { phase: "error", error: detail, summary: null, receiptId: null });
    } else if (body.action === "changeset_delete_documents_ok") {
      const arc = typeof body.arc === "string" ? body.arc : null;
      if (arc === null) return;
      const key = verbKey(sentDir, arc);
      const entryKey = this._deleteDocumentsInflight.get(key);
      if (entryKey === undefined) return;
      this._deleteDocumentsInflight.delete(key);
      // As on the discard path: the aggregate recompute drops the row, and
      // `done` carries the summary the transcript's receipt hangs off.
      this._setDeleteDocuments(entryKey, {
        phase: "done",
        error: null,
        summary: typeof body.summary === "string" ? body.summary : null,
        receiptId: receiptIdOf(body),
      });
    } else if (body.action === "changeset_delete_documents_err") {
      const arc = typeof body.arc === "string" ? body.arc : null;
      if (arc === null) return;
      const key = verbKey(sentDir, arc);
      const entryKey = this._deleteDocumentsInflight.get(key);
      if (entryKey === undefined) return;
      this._deleteDocumentsInflight.delete(key);
      const detail = typeof body.detail === "string" ? body.detail : "delete failed";
      this._setDeleteDocuments(entryKey, {
        phase: "error",
        error: detail,
        summary: null,
        receiptId: null,
      });
    } else if (body.action === "changeset_replay_ok") {
      const arc = typeof body.arc === "string" ? body.arc : null;
      if (arc === null) return;
      const key = verbKey(sentDir, arc);
      const outcome = typeof body.outcome === "string" ? body.outcome : null;
      const detail = typeof body.detail === "string" ? body.detail : null;
      // A press this page did not make is still this page's to hear when it
      // names a session the page shows: every card is its own page, and the
      // Arcs card presses Replay for a session whose card is another page
      // (at0469). Only a press answers `changeset_replay` — the base-motion
      // engine sends none — so the frame is always somebody's press.
      const inflight = this._replayInflight.get(key);
      if (inflight !== undefined) {
        this._replayInflight.delete(key);
        this._setReplay(inflight, { phase: "done", outcome, detail, error: null });
      }
      const entryKey = inflight ?? ANOTHER_PAGE_ENTRY_KEY;
      // The outcomes that move nothing have no other voice ([P06]). Stamped
      // with the entry the press went out under, so the Changes shade's band
      // and the card's corner lane can divide one slot by origin rather than
      // by whichever surface happens to be up when the answer lands.
      const sessionId = typeof body.session_id === "string" ? body.session_id : null;
      if (sessionId !== null && outcome !== null) {
        arcReplayOutcomeStore.report(sessionId, {
          arc,
          outcome: outcome as ArcReplayOutcomeWord,
          detail,
          roundSubject:
            typeof body.round_subject === "string" ? body.round_subject : null,
          paths: readStringArray(body.paths),
          entryKey,
        });
      }
    } else if (body.action === "changeset_replay_err") {
      const arc = typeof body.arc === "string" ? body.arc : null;
      if (arc === null) return;
      const key = verbKey(sentDir, arc);
      const detail = typeof body.detail === "string" ? body.detail : "replay failed";
      // As on `_ok`: another page's press is heard here too.
      const inflight = this._replayInflight.get(key);
      if (inflight !== undefined) {
        this._replayInflight.delete(key);
        this._setReplay(inflight, { phase: "error", outcome: null, detail: null, error: detail });
      }
      const entryKey = inflight ?? ANOTHER_PAGE_ENTRY_KEY;
      const sessionId = typeof body.session_id === "string" ? body.session_id : null;
      if (sessionId !== null) {
        arcReplayOutcomeStore.report(sessionId, {
          arc,
          outcome: "error",
          detail,
          roundSubject: null,
          paths: [],
          entryKey,
        });
      }
    }
  }

  private _setGitInit(projectDir: string, state: GitInitState): void {
    if (state.phase === "idle") {
      this._gitInit.delete(projectDir);
    } else {
      this._gitInit.set(projectDir, state);
    }
    this.notify();
  }

  /** Send `changeset_git_init` for `projectDir` and mark it in-flight. */
  gitInit(projectDir: string): void {
    this._setGitInit(projectDir, { phase: "pending", error: null });
    this._connection.sendControlFrame("changeset_git_init", { project_dir: projectDir });
  }

  gitInitState(projectDir: string): GitInitState {
    return this._gitInit.get(projectDir) ?? IDLE;
  }

  private _setClaim(entryKey: string, state: ClaimState): void {
    if (state.phase === "idle") {
      this._claims.delete(entryKey);
    } else {
      this._claims.set(entryKey, state);
    }
    this.notify();
  }

  /**
   * Send `changeset_claim` and mark `entryKey` (the initiating card entry)
   * in-flight: the session claims the listed repo-relative files outright,
   * promoting them from "likely" hints into its changeset. On success the rows
   * migrate from the unattributed bucket into the session's entry when the
   * server's aggregate recompute lands — there is no client-side flip.
   *
   * The round trip is still tracked, because a claim that fails has nowhere
   * else to show: the reply names only the project, so the store keeps a
   * project→entry map for the duration (one in-flight claim per project, a
   * second send superseding the first's correlation — the same rule commit
   * follows).
   */
  claim(entryKey: string, workspaceKey: string, sessionId: string, files: string[]): void {
    if (files.length === 0) return;
    this._claimInflight.set(workspaceKey, entryKey);
    this._setClaim(entryKey, {
      phase: "pending",
      error: null,
      claimed: null,
      requested: files.length,
    });
    this._connection.sendControlFrame("changeset_claim", {
      project_dir: workspaceKey,
      session_id: sessionId,
      files,
    });
  }

  claimState(entryKey: string): ClaimState {
    return this._claims.get(entryKey) ?? CLAIM_IDLE;
  }

  /** Clear a terminal (done/error) claim state back to idle. */
  clearClaim(entryKey: string): void {
    this._setClaim(entryKey, CLAIM_IDLE);
  }

  private _setDisclaim(entryKey: string, state: DisclaimState): void {
    if (state.phase === "idle") {
      this._disclaims.delete(entryKey);
    } else {
      this._disclaims.set(entryKey, state);
    }
    this.notify();
  }

  /**
   * Send `changeset_disclaim` and mark `entryKey` in-flight: the session
   * renounces the listed repo-relative files. On success they leave this
   * session's entry when the server's aggregate recompute lands — falling to
   * another session that still holds proof of them, or to the unattributed
   * bucket. There is no client-side flip; the round trip is tracked only so a
   * refusal has somewhere to show, and correlates through the same
   * project→entry map claim uses.
   */
  disclaim(entryKey: string, workspaceKey: string, sessionId: string, files: string[]): void {
    if (files.length === 0) return;
    this._disclaimInflight.set(workspaceKey, entryKey);
    this._setDisclaim(entryKey, {
      phase: "pending",
      error: null,
      disclaimed: null,
      requested: files.length,
    });
    this._connection.sendControlFrame("changeset_disclaim", {
      project_dir: workspaceKey,
      session_id: sessionId,
      files,
    });
  }

  disclaimState(entryKey: string): DisclaimState {
    return this._disclaims.get(entryKey) ?? DISCLAIM_IDLE;
  }

  /** Clear a terminal (done/error) disclaim state back to idle. */
  clearDisclaim(entryKey: string): void {
    this._setDisclaim(entryKey, DISCLAIM_IDLE);
  }

  /**
   * Nudge the server to re-scan open projects' working trees and recompose the
   * aggregate. Fire-and-forget, no payload: the server fires the same bump its
   * internal triggers use, and emission is diff-suppressed, so a client sees a
   * frame only when the tree actually drifted from the cached snapshot. The
   * Changes shade fires this on open so an orphan created while no FS event
   * landed still surfaces the moment you look.
   */
  refresh(): void {
    this._connection.sendControlFrame("changeset_refresh", {});
  }

  private _setCommit(entryKey: string, state: CommitState): void {
    if (state.phase === "idle") {
      this._commits.delete(entryKey);
    } else {
      this._commits.set(entryKey, state);
    }
    this.notify();
  }

  /**
   * Send `changeset_commit` and mark `entryKey` (the initiating card entry)
   * in-flight. The response carries only `project_dir`, so the store keeps a
   * project→entry map for the duration of the round trip — one in-flight
   * commit per project (a second send for the same project supersedes the
   * first's correlation, matching git's own one-at-a-time reality).
   *
   * `hunks` names, per path, the hunk ids to land for a partial file (Spec
   * S03). Every key must also be in `files`; omitting it lands every path
   * whole, which is what every caller sent before hunks existed.
   *
   * `unstage` is the answer to a refusal that carried `staged`: the same
   * commit, with the paths the index held put back to unstaged first.
   */
  commit(
    entryKey: string,
    workspaceKey: string,
    files: string[],
    message: string,
    session?: { name?: string; id?: string },
    hunks?: Record<string, string[]>,
    unstage?: boolean,
  ): void {
    this._commitInflight.set(workspaceKey, entryKey);
    this._setCommit(entryKey, {
      phase: "pending",
      error: null,
      staged: null,
      sha: null,
      receipt: null,
      summary: null,
      receiptId: null,
    });
    // Optional `Tug-Session:` trailer fields (Spec S01) — appended server-side
    // by `do_changeset_commit`; omitted here keeps today's behavior byte-for-byte.
    const frame: Record<string, unknown> = {
      project_dir: workspaceKey,
      files,
      message,
    };
    if (session?.name !== undefined && session.name.length > 0) {
      frame.session_name = session.name;
    }
    if (session?.id !== undefined && session.id.length > 0) {
      frame.session_id = session.id;
    }
    if (hunks !== undefined && Object.keys(hunks).length > 0) {
      frame.hunks = hunks;
    }
    if (unstage === true) {
      frame.unstage = true;
    }
    this._connection.sendControlFrame("changeset_commit", frame);
  }

  commitState(entryKey: string): CommitState {
    return this._commits.get(entryKey) ?? COMMIT_IDLE;
  }

  /** Clear a terminal (done/error) commit state back to idle. */
  clearCommit(entryKey: string): void {
    this._setCommit(entryKey, COMMIT_IDLE);
  }

  private _setPush(entryKey: string, state: PushState): void {
    if (state.phase === "idle") {
      this._pushes.delete(entryKey);
    } else {
      this._pushes.set(entryKey, state);
    }
    this.notify();
  }

  /**
   * Send `changeset_push` and mark `entryKey` in-flight, on the same
   * project→entry correlation the commit path uses and for the same reason:
   * the reply carries only `project_dir`. One push per project at a time,
   * which is git's own reality.
   */
  push(entryKey: string, workspaceKey: string, sessionId?: string): void {
    this._pushInflight.set(workspaceKey, entryKey);
    this._setPush(entryKey, {
      phase: "pending",
      error: null,
      summary: null,
      receiptId: null,
      commits: null,
    });
    const frame: Record<string, unknown> = { project_dir: workspaceKey };
    if (sessionId !== undefined && sessionId.length > 0) {
      frame.session_id = sessionId;
    }
    this._connection.sendControlFrame("changeset_push", frame);
  }

  pushState(entryKey: string): PushState {
    return this._pushes.get(entryKey) ?? PUSH_IDLE;
  }

  /** Clear a terminal (done/error) push state back to idle. */
  clearPush(entryKey: string): void {
    this._setPush(entryKey, PUSH_IDLE);
  }

  private _setJoin(entryKey: string, state: JoinState): void {
    if (state.phase === "idle") {
      this._joins.delete(entryKey);
    } else {
      this._joins.set(entryKey, state);
    }
    this.notify();
  }

  /**
   * Send `changeset_join` for `(workspaceKey, arc)` and mark `entryKey`
   * in-flight. The card only ever executes: what a landing *would* do rides
   * the arc's feed entry, so `preview: true` is the CLI's path alone. One
   * in-flight landing per (workspace, arc).
   */
  join(entryKey: string, workspaceKey: string, arc: string, args: JoinArgs): void {
    this._joinInflight.set(verbKey(workspaceKey, arc), entryKey);
    this._armJoinDeadline(entryKey, workspaceKey, arc);
    this._setJoin(entryKey, {
      phase: "pending",
      error: null,
      conflicts: [],
      commitHash: null,
      summary: null,
      receiptId: null,
    });
    this._connection.sendControlFrame("changeset_join", {
      project_dir: workspaceKey,
      arc: arc,
      preview: args.preview,
      ...(args.strategy !== undefined ? { strategy: args.strategy } : {}),
      ...(args.message !== undefined ? { message: args.message } : {}),
      ...(args.continueJoin === true ? { continue: true } : {}),
      ...(args.sessionId !== undefined ? { session_id: args.sessionId } : {}),
    });
  }

  private _clearJoinDeadline(k: string): void {
    const timer = this._joinDeadlines.get(k);
    if (timer === undefined) return;
    clearTimeout(timer);
    this._joinDeadlines.delete(k);
  }

  /**
   * Bound the press ([L33]): a join nothing ever answered ends at
   * {@link PRESS_ACKNOWLEDGEMENT_MS} in a named `error` the register and the
   * Join verb already render, so neither holds "Joining…" forever and every
   * subscription waiting on the phase releases. The correlation stays: an
   * answer that arrives late still settles the phase it names.
   *
   * Any frame naming the join clears this deadline (see the receive path), so
   * when it fires the server has said nothing at all. The only beat on the
   * arc is then the placeholder the press wrote itself
   * (`ChangesetJoinStore.beginLand`), which the register, the rows and the
   * reveal gate all read as a landing in flight — so it is retracted here,
   * and the named error is what every surface shows.
   */
  private _armJoinDeadline(entryKey: string, workspaceKey: string, arc: string): void {
    const k = verbKey(workspaceKey, arc);
    this._clearJoinDeadline(k);
    this._joinDeadlines.set(
      k,
      setTimeout(() => {
        this._joinDeadlines.delete(k);
        if (this.joinState(entryKey).phase !== "pending") return;
        getChangesetJoinStore()?.clearLand(workspaceKey, arc);
        this._setJoin(entryKey, {
          phase: "error",
          error: JOIN_UNACKNOWLEDGED,
          conflicts: [],
          commitHash: null,
          summary: null,
          receiptId: null,
        });
      }, pressAcknowledgementMs()),
    );
  }

  /**
   * Register the correlation for a join **this card did not send** — the
   * server-initiated landing a prompt-sheet "Join now" starts.
   *
   * The two terminal frames are dropped on a `_joinInflight` miss, and only
   * {@link join} ever wrote that map — so a prompt-route join used to arrive
   * at a store that had never heard of it, silencing the failure bulletin and
   * the live receipt row at once. This registers the same correlation a
   * composer press registers and sends nothing: the frame is already on its
   * way from the server, and a second one would be a second join.
   */
  expectServerJoin(entryKey: string, workspaceKey: string, arc: string): void {
    this._joinInflight.set(verbKey(workspaceKey, arc), entryKey);
    this._setJoin(entryKey, {
      phase: "pending",
      error: null,
      conflicts: [],
      commitHash: null,
      summary: null,
      receiptId: null,
    });
  }

  joinState(entryKey: string): JoinState {
    return this._joins.get(entryKey) ?? JOIN_IDLE;
  }

  /** Clear a join state back to idle (e.g. the user cancels the preview). */
  clearJoin(entryKey: string): void {
    this._setJoin(entryKey, JOIN_IDLE);
  }

  private _setDiscard(entryKey: string, state: DiscardState): void {
    if (state.phase === "idle") {
      this._discards.delete(entryKey);
    } else {
      this._discards.set(entryKey, state);
    }
    this.notify();
  }

  /**
   * Send `changeset_discard` for `(workspaceKey, arc)`; mark `entryKey`
   * in-flight. `sessionId` is the card's tug session id, which the server needs
   * to leave the discard's receipt ([P06]); absent, the discard still runs.
   */
  discard(entryKey: string, workspaceKey: string, arc: string, sessionId?: string): void {
    this._discardInflight.set(verbKey(workspaceKey, arc), entryKey);
    this._setDiscard(entryKey, { phase: "pending", error: null, summary: null, receiptId: null });
    this._connection.sendControlFrame("changeset_discard", {
      project_dir: workspaceKey,
      arc: arc,
      ...(sessionId !== undefined ? { session_id: sessionId } : {}),
    });
  }

  discardState(entryKey: string): DiscardState {
    return this._discards.get(entryKey) ?? DISCARD_IDLE;
  }

  clearDiscard(entryKey: string): void {
    this._setDiscard(entryKey, DISCARD_IDLE);
  }

  private _setDeleteDocuments(entryKey: string, state: DeleteDocumentsState): void {
    if (state.phase === "idle") {
      this._deleteDocuments.delete(entryKey);
    } else {
      this._deleteDocuments.set(entryKey, state);
    }
    this.notify();
  }

  /**
   * Send `changeset_delete_documents` for `(workspaceKey, arc)`; mark
   * `entryKey` in-flight. `sessionId` is the card's tug session id, which the
   * server needs to leave the receipt ([P06]); absent, the delete still runs.
   */
  deleteDocuments(entryKey: string, workspaceKey: string, arc: string, sessionId?: string): void {
    this._deleteDocumentsInflight.set(verbKey(workspaceKey, arc), entryKey);
    this._setDeleteDocuments(entryKey, {
      phase: "pending",
      error: null,
      summary: null,
      receiptId: null,
    });
    this._connection.sendControlFrame("changeset_delete_documents", {
      project_dir: workspaceKey,
      arc: arc,
      ...(sessionId !== undefined ? { session_id: sessionId } : {}),
    });
  }

  deleteDocumentsState(entryKey: string): DeleteDocumentsState {
    return this._deleteDocuments.get(entryKey) ?? DELETE_DOCUMENTS_IDLE;
  }

  clearDeleteDocuments(entryKey: string): void {
    this._setDeleteDocuments(entryKey, DELETE_DOCUMENTS_IDLE);
  }

  private _setReplay(entryKey: string, state: ReplayState): void {
    if (state.phase === "idle") {
      this._replays.delete(entryKey);
    } else {
      this._replays.set(entryKey, state);
    }
    this.notify();
  }

  /**
   * Send `changeset_replay` for `(workspaceKey, arc)`; mark `entryKey`
   * in-flight. `sessionId` names the card whose pane bulletin reports the
   * outcome ([P06]); absent, the replay still runs and simply says nothing.
   */
  replay(entryKey: string, workspaceKey: string, arc: string, sessionId?: string): void {
    this._replayInflight.set(verbKey(workspaceKey, arc), entryKey);
    this._setReplay(entryKey, { phase: "pending", outcome: null, detail: null, error: null });
    this._connection.sendControlFrame("changeset_replay", {
      project_dir: workspaceKey,
      arc: arc,
      ...(sessionId !== undefined ? { session_id: sessionId } : {}),
    });
  }

  replayState(entryKey: string): ReplayState {
    return this._replays.get(entryKey) ?? REPLAY_IDLE;
  }

  clearReplay(entryKey: string): void {
    this._setReplay(entryKey, REPLAY_IDLE);
  }

  /** The newest arc receipt announced for `tugSessionId`, or null. */
  arcReceipt(tugSessionId: string): ArcReceipt | null {
    return this._arcReceipts.get(tugSessionId) ?? null;
  }

  /** Every arc gesture announced for `tugSessionId`, oldest first. */
  arcNotes(tugSessionId: string): readonly ArcNote[] {
    return this._arcNotes.get(tugSessionId) ?? EMPTY_ARC_NOTES;
  }

  /** Every re-audit row write announced for `tugSessionId`, oldest first. */
  arcReaudits(tugSessionId: string): readonly ArcReaudit[] {
    return this._arcReaudits.get(tugSessionId) ?? EMPTY_ARC_REAUDITS;
  }

  dispose(): void {
    this._unsubscribe();
    for (const timer of this._joinDeadlines.values()) clearTimeout(timer);
    this._joinDeadlines.clear();
    this.clearListeners();
  }
}

// ---------------------------------------------------------------------------
// Singleton + hook
// ---------------------------------------------------------------------------

let _activeStore: ChangesetVerbStore | null = null;

export function attachChangesetVerbStore(conn: TugConnection): ChangesetVerbStore {
  if (_activeStore !== null) return _activeStore;
  _activeStore = new ChangesetVerbStore(conn);
  return _activeStore;
}

export function getChangesetVerbStore(): ChangesetVerbStore | null {
  return _activeStore;
}

/** Test-only: detach the singleton between cases. */
export function _resetChangesetVerbStoreForTest(): void {
  _activeStore?.dispose();
  _activeStore = null;
}

/**
 * React hook: the git-init round-trip state for one project plus its trigger.
 * Returns idle + a no-op `init` when no store is attached (gallery / fixtures).
 */
export function useChangesetGitInit(projectDir: string): GitInitState & { init: () => void } {
  const state = useSyncExternalStore(
    (listener) => {
      const store = _activeStore;
      if (store === null) return () => {};
      return store.subscribe(listener);
    },
    () => _activeStore?.gitInitState(projectDir) ?? IDLE,
    () => IDLE,
  );
  const init = (): void => {
    _activeStore?.gitInit(projectDir);
  };
  return { ...state, init };
}

/**
 * React hook: the commit round-trip state for one card entry plus its
 * triggers. Returns idle + no-op triggers when no store is attached
 * (gallery / fixtures).
 */
export function useChangesetCommit(entryKey: string): CommitState & {
  commit: (workspaceKey: string, files: string[], message: string) => void;
  clear: () => void;
} {
  const state = useSyncExternalStore(
    (listener) => {
      const store = _activeStore;
      if (store === null) return () => {};
      return store.subscribe(listener);
    },
    () => _activeStore?.commitState(entryKey) ?? COMMIT_IDLE,
    () => COMMIT_IDLE,
  );
  const commit = (workspaceKey: string, files: string[], message: string): void => {
    _activeStore?.commit(entryKey, workspaceKey, files, message);
  };
  const clear = (): void => {
    _activeStore?.clearCommit(entryKey);
  };
  return { ...state, commit, clear };
}

/**
 * React hook: the push round-trip state for one card entry plus its trigger.
 * Returns idle and no-ops when no store is attached, like its neighbours.
 */
export function useChangesetPush(entryKey: string): PushState & {
  push: (workspaceKey: string, sessionId?: string) => void;
  clear: () => void;
} {
  const state = useSyncExternalStore(
    (listener) => {
      const store = _activeStore;
      if (store === null) return () => {};
      return store.subscribe(listener);
    },
    () => _activeStore?.pushState(entryKey) ?? PUSH_IDLE,
    () => PUSH_IDLE,
  );
  const push = (workspaceKey: string, sessionId?: string): void => {
    _activeStore?.push(entryKey, workspaceKey, sessionId);
  };
  const clear = (): void => {
    _activeStore?.clearPush(entryKey);
  };
  return { ...state, push, clear };
}

/**
 * React hook: the claim round-trip state for one card entry plus its clear
 * trigger. Claims are issued through `ChangesRouteController.claim` (which
 * owns the project/session identity), so this hook only reads and dismisses.
 * Returns idle + a no-op `clear` when no store is attached.
 */
export function useChangesetClaim(entryKey: string): ClaimState & { clear: () => void } {
  const state = useSyncExternalStore(
    (listener) => {
      const store = _activeStore;
      if (store === null) return () => {};
      return store.subscribe(listener);
    },
    () => _activeStore?.claimState(entryKey) ?? CLAIM_IDLE,
    () => CLAIM_IDLE,
  );
  const clear = (): void => {
    _activeStore?.clearClaim(entryKey);
  };
  return { ...state, clear };
}

/**
 * React hook: the disclaim round-trip state for one card entry plus its clear
 * trigger. Disclaims are issued through `ChangesRouteController.disclaim`
 * (which owns the project/session identity), so this hook only reads and
 * dismisses. Returns idle + a no-op `clear` when no store is attached.
 */
export function useChangesetDisclaim(entryKey: string): DisclaimState & { clear: () => void } {
  const state = useSyncExternalStore(
    (listener) => {
      const store = _activeStore;
      if (store === null) return () => {};
      return store.subscribe(listener);
    },
    () => _activeStore?.disclaimState(entryKey) ?? DISCLAIM_IDLE,
    () => DISCLAIM_IDLE,
  );
  const clear = (): void => {
    _activeStore?.clearDisclaim(entryKey);
  };
  return { ...state, clear };
}

/**
 * The client-local entry key a session's Changes controller records its verb
 * round trips under. A surface that shows an arc's bound card's join state —
 * an arc row, a lane row, the telemetry popover — reads that card's slot by
 * this key.
 */
export function sessionEntryKey(tugSessionId: string): string {
  return `session:${tugSessionId}`;
}

/**
 * React hook: the arc-join round-trip state for one arc entry plus its
 * triggers. Returns idle + no-op triggers when no store is attached.
 */
export function useChangesetJoin(entryKey: string): JoinState & {
  join: (workspaceKey: string, arc: string, args: JoinArgs) => void;
  clear: () => void;
} {
  const state = useSyncExternalStore(
    (listener) => {
      const store = _activeStore;
      if (store === null) return () => {};
      return store.subscribe(listener);
    },
    () => _activeStore?.joinState(entryKey) ?? JOIN_IDLE,
    () => JOIN_IDLE,
  );
  const join = (workspaceKey: string, arc: string, args: JoinArgs): void => {
    _activeStore?.join(entryKey, workspaceKey, arc, args);
  };
  const clear = (): void => {
    _activeStore?.clearJoin(entryKey);
  };
  return { ...state, join, clear };
}

/**
 * React hook: the arc-discard round-trip state for one arc entry plus its
 * triggers. Returns idle + no-op triggers when no store is attached.
 */
export function useChangesetDiscard(entryKey: string): DiscardState & {
  discard: (workspaceKey: string, arc: string, sessionId?: string) => void;
  clear: () => void;
} {
  const state = useSyncExternalStore(
    (listener) => {
      const store = _activeStore;
      if (store === null) return () => {};
      return store.subscribe(listener);
    },
    () => _activeStore?.discardState(entryKey) ?? DISCARD_IDLE,
    () => DISCARD_IDLE,
  );
  const discard = (workspaceKey: string, arc: string, sessionId?: string): void => {
    _activeStore?.discard(entryKey, workspaceKey, arc, sessionId);
  };
  const clear = (): void => {
    _activeStore?.clearDiscard(entryKey);
  };
  return { ...state, discard, clear };
}

/**
 * React hook: the documents-delete round-trip state for one arc entry plus its
 * triggers. Returns idle + no-op triggers when no store is attached.
 */
export function useChangesetDeleteDocuments(entryKey: string): DeleteDocumentsState & {
  deleteDocuments: (workspaceKey: string, arc: string, sessionId?: string) => void;
  clear: () => void;
} {
  const state = useSyncExternalStore(
    (listener) => {
      const store = _activeStore;
      if (store === null) return () => {};
      return store.subscribe(listener);
    },
    () => _activeStore?.deleteDocumentsState(entryKey) ?? DELETE_DOCUMENTS_IDLE,
    () => DELETE_DOCUMENTS_IDLE,
  );
  const deleteDocuments = (workspaceKey: string, arc: string, sessionId?: string): void => {
    _activeStore?.deleteDocuments(entryKey, workspaceKey, arc, sessionId);
  };
  const clear = (): void => {
    _activeStore?.clearDeleteDocuments(entryKey);
  };
  return { ...state, deleteDocuments, clear };
}

/**
 * React hook: the arc-replay round-trip state for one arc entry plus its
 * triggers. Returns idle + no-op triggers when no store is attached.
 */
export function useChangesetReplay(entryKey: string): ReplayState & {
  replay: (workspaceKey: string, arc: string, sessionId?: string) => void;
  clear: () => void;
} {
  const state = useSyncExternalStore(
    (listener) => {
      const store = _activeStore;
      if (store === null) return () => {};
      return store.subscribe(listener);
    },
    () => _activeStore?.replayState(entryKey) ?? REPLAY_IDLE,
    () => REPLAY_IDLE,
  );
  const replay = (workspaceKey: string, arc: string, sessionId?: string): void => {
    _activeStore?.replay(entryKey, workspaceKey, arc, sessionId);
  };
  const clear = (): void => {
    _activeStore?.clearReplay(entryKey);
  };
  return { ...state, replay, clear };
}
