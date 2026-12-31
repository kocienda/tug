/**
 * Changeset feed wire types — TS mirror of `tugcast-core/src/types.rs`.
 *
 * The per-workspace `ChangesetSnapshot` / `ChangesetEntry` / `ChangesetFile`
 * ride the CHANGESET feed (0x23); the account-global aggregate
 * `WorkspacesChangesetSnapshot` / `ProjectChangeset` ride the CHANGESET_ALL
 * feed (0x24).
 *
 * The Rust definitions are authoritative; both sides deserialize the shared
 * golden fixtures `src/__tests__/fixtures/changeset-snapshot.golden.json` and
 * `src/__tests__/fixtures/workspaces-changeset-snapshot.golden.json`, so drift
 * on either side fails a test.
 *
 * @module lib/changeset-types
 */

/**
 * One path the commit engine found staged that a commit was not asked to land
 * — a row of `changeset_commit_err.staged`. `status` is what the index holds
 * for it against `HEAD`: `created`, `modified` or `deleted`.
 */
export interface StagedPath {
  path: string;
  status: string;
}

/** Narrow one wire value to a {@link StagedPath}. */
function isStagedPath(value: unknown): value is StagedPath {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return typeof row.path === "string" && typeof row.status === "string";
}

/**
 * Read `changeset_commit_err.staged` off the wire: the staged paths, or null
 * when the frame carries none — which is every failure but the one the card
 * can clear by unstaging.
 */
export function stagedPathsOf(value: unknown): StagedPath[] | null {
  if (!Array.isArray(value)) return null;
  const rows = value.filter(isStagedPath);
  return rows.length > 0 ? rows : null;
}

/** One file inside a changeset entry. */
export interface ChangesetFile {
  /** Path relative to the repository root. */
  path: string;
  /** Porcelain-v2 XY status (working tree) or name-status letter (arc). */
  git_status: string;
  /** Attribution operation: write | edit | notebook | created | modified | deleted | renamed. */
  op: string;
  /** Attribution origin: exact | bash | turn | replay | arc. */
  origin: string;
  /** True when more than one changeset owns this file **and** their claimed
   *  regions overlap ([P12]). Two sessions editing disjoint parts of one file
   *  are co-owners without contending. */
  shared: boolean;
  /** Epoch milliseconds of the most recent attribution event for this file. */
  last_touched: number;
  /** The hunks this owner's evidence places it in, by [P06] id. Absent means
   *  file-level: nobody else owns the path, or this owner's evidence cannot
   *  say where it wrote and claims the file whole. */
  own_hunks?: string[];
  /** The hunks another owner claims too — where the contention actually is. */
  contested_hunks?: string[];
  /** Who else is claiming this file, when `shared` ([P06]). Absent on
   *  non-shared files and from pre-plan servers. */
  shared_with?: SharedOwner[];
  /** Lines added over the arc's `base...branch` range. Only an arc row
   *  carries it; absent for a binary file and from older servers. */
  added?: number;
  /** Lines deleted, on the same terms. */
  deleted?: number;
}

/** One co-owner named on a shared file's badge. */
export interface SharedOwner {
  id: string;
  name: string;
  /** Whether that session is still running. All-dead co-owners are what make
   *  the row releasable by hand. */
  live: boolean;
}

/** A dirty file no owner claims (hand edits, detached background writes). */
export interface UnattributedFile {
  path: string;
  git_status: string;
  /** Sessions whose live bracket rows saw the path change ([P13]) — a hint
   *  for the disposition decision, never an attribution. */
  hinted_by?: string[];
}

/** Why no card surfaces an orphaned file: its owner closed, or is rooted on
 *  another repo (its card composes that repo's changeset, never this one). */
export type OrphanReason = "closed" | "elsewhere";

/** A file no card surfaces — a claimable orphan ([D120]). Every owner of it
 *  is either a closed session (which keeps its proof rows but has no card)
 *  or a session rooted on another repo, live or not. */
export interface OrphanedFile {
  path: string;
  git_status: string;
  /** Attribution op/origin carried over from the dead owner's proof row. */
  op: string;
  origin: string;
  /** The session that last proof-owned this file, named on the row. */
  prior_owner_name: string;
  /** That session's tug id. */
  prior_owner_id: string;
  last_touched: number;
  /** Absent from an older server, which only ever lifted closed owners. */
  reason?: OrphanReason;
  /** The repo root the owner is rooted on, present for `elsewhere`. */
  prior_owner_project?: string;
}

/** The maintained commit-message draft for a changeset entry (Spec S10). */
export interface ChangesetDraft {
  /** Hash of the entry's scoped content the draft was generated for. */
  fingerprint: string;
  /** The maintained commit message (subject + terse bullets). */
  message: string;
  /** Epoch milliseconds of the last regeneration. */
  updated_at: number;
  /** True once a human has touched the message — never machine-clobbered. */
  edited?: boolean;
  /** Persisted selection dispositions against the default rule. */
  selection?: ChangesetDraftSelection;
}

/** Repo-relative path overrides riding a draft's persisted selection. */
export interface ChangesetDraftSelection {
  /** Paths elected into the landing beyond the default rule. */
  include?: string[];
  /** Paths excluded from the landing against the default rule. */
  exclude?: string[];
  /**
   * Per-path hunk election: the server-supplied hunk ids to land for a path
   * whose landing is partial. A path absent from this map lands whole, which
   * is what every landing did before hunks existed. Meaningful only for paths
   * that are in the landing set.
   */
  hunks?: { [path: string]: string[] };
}

/** Files attributed to one Claude session. */
export interface SessionChangesetEntry {
  kind: "session";
  /**
   * The tug session id that owns these files — the owning line's current
   * seat segment when the server knows the line, else the raw id the rows
   * were written under.
   */
  owner_id: string;
  /**
   * The line of work this owner is ([P01]), when the server knows one. The
   * stable key across id rotations: match an entry to a card by line first,
   * `owner_id` as the fallback.
   */
  line_id?: string | null;
  /** Session display name (name when user-set, else the id hash). */
  display_name: string;
  /** True when the session has a live relay right now. */
  live: boolean;
  files: ChangesetFile[];
  /** The maintained commit-message draft, when one exists (Spec S10). */
  draft?: ChangesetDraft;
}

/**
 * One row of an arc's plan ledger — the step list a surface renders.
 *
 * Two fields on purpose. The ledger row on disk also carries an anchor and a
 * commit cell; both belong to the Changes shade rather than to a placard, and a
 * list that shows a title and a state needs a title and a state.
 */
export interface ArcStep {
  /** The step's title, as the ledger table spells it. */
  title: string;
  /**
   * The status cell, lowercased: `pending` | `in progress` | `done` |
   * `withdrawn`. Carried as a bare string, so a new spelling rides the wire
   * with no schema bump.
   */
  status: string;
}

export function isArcStep(value: unknown): value is ArcStep {
  return (
    isRecord(value) &&
    typeof value.title === "string" &&
    typeof value.status === "string"
  );
}

/**
 * An arc's current generation in time, as its log recorded it — the windows
 * the TIME popup places a card's turns inside to say what each stage and step
 * cost. Every instant is epoch milliseconds.
 *
 * Windows only: how much of a window was the machine working and how much was
 * waiting on the user is the turns' to say (`lib/arc-time.ts` reads both).
 */
export interface ArcTimeline {
  /** Stage rotations, in log order. */
  stages?: ArcTimelineStage[];
  /** Steps the log has seen, in step order. */
  steps?: ArcTimelineStep[];
  /** Compactions, stops and resumes, in log order. */
  marks?: ArcTimelineMark[];
  /** The declared run's final step. */
  run_through?: number;
  /** When the arc reached `arc-done`. */
  done_at_ms?: number;
  /** The median of this project's most recent finished audits. Absent when
   *  the log remembers none — and then no audit is projected. */
  typical_audit_ms?: number;
  /** What the project's arc log says about how its arcs run, the same on
   *  every arc. Absent when the log has taught nothing yet. */
  history?: ArcTimelineHistory;
}

/** The project's pace, learned from its arc log; each part is sent only once
 *  the log holds enough to learn it from. */
export interface ArcTimelineHistory {
  /** The mean of the most recent step windows, wall time. */
  mean_step_ms?: number;
  /** How much of a step is typically left once it has run `at` of its arc's
   *  median steps, ascending `at`, in the same units. */
  left_curve?: { at: number; left: number }[];
  /** Actual over projected, 10th and 90th percentiles, per steps-done
   *  bucket: 0, 1, 2 (for 2–3), 4 (for 4+). */
  spread?: { done: number; lo: number; hi: number }[];
  /** `ln(audit_ms) = a + b · ln(implement_ms)`, fitted over `n` arcs. */
  audit_fit?: { a: number; b: number; n: number };
}

export interface ArcTimelineStage {
  /** `devise` | `review` | `implement` | `audit`. */
  stage: string;
  at_ms: number;
  /** Absent for the account default. */
  model?: string;
}

export interface ArcTimelineSpan {
  start_ms: number;
  /** Absent while the step is open. */
  end_ms?: number;
}

export interface ArcTimelineStep {
  n: number;
  total: number;
  title?: string;
  /** Each open → close; a reopened step has more than one. */
  spans: ArcTimelineSpan[];
  /** `done` | `withdrawn` | `reset`; absent while the step is open. */
  end?: string;
  /** The round a `step-done` named. */
  commit?: string;
}

export interface ArcTimelineMark {
  /** `compact` | `stop` | `resume`. */
  kind: string;
  at_ms: number;
  /** The log line's note verbatim. */
  note: string;
}

const isOptionalString = (v: unknown): boolean => v === undefined || typeof v === "string";
const isOptionalNumber = (v: unknown): boolean => v === undefined || typeof v === "number";

function isArcTimelineStep(value: unknown): value is ArcTimelineStep {
  return (
    isRecord(value) &&
    typeof value.n === "number" &&
    typeof value.total === "number" &&
    isOptionalString(value.title) &&
    Array.isArray(value.spans) &&
    value.spans.every(
      (s) => isRecord(s) && typeof s.start_ms === "number" && isOptionalNumber(s.end_ms),
    ) &&
    isOptionalString(value.end) &&
    isOptionalString(value.commit)
  );
}

function isOptionalArcTimelineHistory(value: unknown): boolean {
  if (value === undefined) return true;
  if (!isRecord(value)) return false;
  const numbers = (v: unknown, keys: readonly string[]) =>
    isRecord(v) && keys.every((k) => typeof v[k] === "number");
  const optionalArrayOf = (v: unknown, keys: readonly string[]) =>
    v === undefined || (Array.isArray(v) && v.every((x) => numbers(x, keys)));
  return (
    isOptionalNumber(value.mean_step_ms) &&
    optionalArrayOf(value.left_curve, ["at", "left"]) &&
    optionalArrayOf(value.spread, ["done", "lo", "hi"]) &&
    (value.audit_fit === undefined || numbers(value.audit_fit, ["a", "b", "n"]))
  );
}

function isOptionalArcTimeline(value: unknown): boolean {
  if (value === undefined) return true;
  if (!isRecord(value)) return false;
  const arrayOf = (v: unknown, each: (x: unknown) => boolean) =>
    v === undefined || (Array.isArray(v) && v.every(each));
  return (
    arrayOf(
      value.stages,
      (s) =>
        isRecord(s) &&
        typeof s.stage === "string" &&
        typeof s.at_ms === "number" &&
        isOptionalString(s.model),
    ) &&
    arrayOf(value.steps, isArcTimelineStep) &&
    arrayOf(
      value.marks,
      (m) =>
        isRecord(m) &&
        typeof m.kind === "string" &&
        typeof m.at_ms === "number" &&
        typeof m.note === "string",
    ) &&
    isOptionalNumber(value.run_through) &&
    isOptionalNumber(value.done_at_ms) &&
    isOptionalNumber(value.typical_audit_ms) &&
    isOptionalArcTimelineHistory(value.history)
  );
}

/**
 * What a server-driven arc is doing on one arc, when one is running it.
 *
 * Absent for every hand-driven arc — which is most of them — and from a
 * server that predates arcs. Read **beside** {@link ArcChangesetEntry.stage},
 * never instead of it: `stage` says what the arc is doing in git, this says
 * which stage of the arc is driving it, and a stopped arc is precisely the
 * state where both have to be sayable at once.
 */
export interface ArcRunState {
  /** The stage last rotated: `devise` | `review` | `implement` | `audit`. */
  stage?: string;
  /** Why the arc stopped, when it did. Cleared by the next rotation, because
   *  resuming a stopped arc *is* rotating it again. */
  stopped?: string;
  /** The stage it stopped *in* — not necessarily `stage`, since a refused
   *  rotation stops in the stage it was trying to leave. */
  stopped_stage?: string;
  /** The stop's own sentence, as the tail of "the arc stopped … because …" —
   *  the English for `stopped`'s log word, composed server-side so no face
   *  keeps a second table of a closed vocabulary. */
  stopped_why?: string;
  /** Whether the arc reached its terminal line. */
  done?: boolean;
  /** The arc's most recent note — what it last did, in its own words
   *  (`compacted at 0.73 > 0.60`). */
  note?: string;
  /** The question the arc is stopped on, in the stage's own words; absent
   *  unless it is stopped on one. Never read from `note`: a Keep Stopped is a
   *  later note, and leaves the question standing. */
  question?: string;
  /** **What the wheel is waiting for, whenever it waits** — one composed
   *  sentence, absent when it is not waiting.
   *
   *  The wheel judges an arc only at a settled idle edge, so an arc whose
   *  step boundary is held open by a background job is one it cannot reach —
   *  which is correct and also indistinguishable, from any face, from a wheel
   *  that has stopped working. Never present for a turn in flight: a stage
   *  working is not a wheel waiting. Composed server-side, in one place, so
   *  no face words the same fact a second way. */
  waiting?: string;
}

/** The stage word for an audit whose head or base has moved since it was
 *  made — tugarc-core's `ArcStageWord::AuditStale`. A stage is compared
 *  against this rather than against the word spelled out, so a renamed word
 *  is one edit and not a set of comparisons that silently turn false. */
export const ARC_STAGE_AUDIT_STALE = "audit-stale";

/** An arc worktree branch and its accumulated base..branch changes. */
export interface ArcChangesetEntry {
  kind: "arc";
  /**
   * The arc's **owner key** and its identity: `tugarc/<name>#<tugid>`, or
   * the bare branch ref for an arc created before ids existed.
   *
   * Opaque — never a git ref, never displayed. Draft rows, session bindings,
   * and this entry's `(workspace_key, owner_kind, owner_id)` draft-overlay key
   * are all this same string. Display uses `display_name`; anything needing a
   * ref reads `branch`.
   */
  owner_id: string;
  /** The arc's short name (branch name without the `tugarc/` prefix). */
  display_name: string;
  /** The arc branch ref name (e.g. `tugarc/fix-join`). Absent from an older
   *  sender, where `tugarc/${display_name}` is the fallback. */
  branch?: string;
  /**
   * The arc's *recorded* kind — what its log wrote when it opened, never a
   * sniff of what documents happen to be on disk. Absent means the record
   * does not say (a pre-kind arc, or an older sender); absent is never
   * `"plain"`.
   *
   * `arc_kind` rather than `kind` because `kind` is this union's own
   * discriminant, which the server's internally-tagged enum writes.
   */
  arc_kind?: "plain" | "planned";
  /** Derived lifecycle stage: `created` | `working` | `draft-ready` |
   *  `landing`. */
  stage?: string;
  /** The run driving this arc, when one is — see {@link ArcRunState}. */
  arc?: ArcRunState;
  /**
   * The live session mated to this arc — one arc, one card. Absent is how
   * *unbound* reads.
   *
   * The guard below rejects an entry still carrying the old `bound_sessions`
   * array, and that conjunct is load-bearing: an entry with the array and no
   * scalar would otherwise pass and read as unbound, which is the silent
   * version of the bug this rename exists to make impossible.
   */
  bound_session?: string;
  /** The bound card's callsign, so a sentence about where the arc works can
   *  name the card on screen. Absent when unbound or not yet named. */
  bound_callsign?: string;
  /**
   * Whether any session holding this arc is still working — mid-turn, or
   * waiting on a background job it launched (a test sweep, an agent).
   *
   * Read beside `stage`, never folded into it. An arc whose last step is
   * committed on a clean worktree genuinely reads `ready` by its own git
   * facts; this says whether the session that built it has actually stopped.
   * Every surface that offers a join holds it shut while this is true, so a
   * join is never presented before the work behind it is finished.
   */
  holders_busy?: boolean;
  /** Declared step counters, from the latest step declaration. Plan-absolute:
   *  the step's number in the plan, and how many rows the plan holds. The ring
   *  draws its segments from this pair. */
  step_current?: number;
  step_total?: number;
  /** How far through the *declared run* — position within the selection
   *  somebody asked for, and that selection's length. This is the pair the
   *  numerals show: a run of steps 5–7 reads `2/3` here while `step_current`
   *  reads 6. Absent for a generation that declared no run, where the numerals
   *  fall back to the plan pair. */
  run_position?: number;
  run_length?: number;
  /** Whether the declared run has finished — every step through the run's
   *  end is closed. The server's own reading of the arc log, never derived
   *  here from the counters, so the deck and the server cannot disagree about
   *  one arc. Absent when false. Distinct from readiness: a finished run
   *  under a wheel is not offered until its audit marks. */
  run_complete?: boolean;
  /** What `step_current` *is* — the latest `step-start` declaration's title. */
  step_title?: string;
  /** When the arc was last touched — the newest arc-log line's timestamp for
   *  its current generation, as an ISO-8601 UTC instant. Absent for an arc
   *  whose generation has logged nothing, which for one created before
   *  creation wrote a birth record is the ordinary case; a surface shows no
   *  age rather than guessing one. */
  last_activity?: string;
  /** Which of this arc's documents exist, as **absolute** paths. The server
   *  resolves them where the main repository root is known and hands them over
   *  whole; nothing here composes a path. Absent when the arc has neither. */
  documents?: ArcDocuments;
  /** What that plan's Review Record says about the document on disk now — one
   *  of `reviewed` | `stale` | `never-reviewed`, the same spellings
   *  `tugtool plan status` reports. Absent when the arc records no plan, or
   *  when the file cannot be read or parsed: absence means *nothing to say*,
   *  and a surface paints nothing for it. */
  review?: string;
  /** True when that plan is a **task list** — the steps and the ledger and
   *  nothing else — rather than a document devised against the skeleton. A
   *  arc worked directly writes one for itself before its first round, and
   *  the two documents are otherwise identical here, so this is what tells
   *  the faces which phases the arc actually has. Absent means false. */
  task_list?: boolean;
  /** That plan's ledger, in source order — one entry per declared step.
   *
   *  The counters above say *where* the run is; this says what the walk *is*,
   *  and it is the only source for that. Read off the same parse `review` comes
   *  from, so an arc's fraction and its step list cannot come from two readings
   *  of two different bytes. Absent when the arc records no plan, or when the
   *  file cannot be read or parsed — the same silence `review` keeps. */
  steps?: ArcStep[];
  /** The arc's stages and steps in time — {@link ArcTimeline}. Absent when
   *  the log holds no current generation for the arc. */
  timeline?: ArcTimeline;
  /** The base branch the arc was created from. */
  base: string;
  /** Number of commits on the arc branch past its base. */
  rounds: number;
  /** The arc worktree's **absolute** path, resolved on the server against the
   *  main repository root — which is not necessarily this card's project root,
   *  since a project directory may itself be a linked worktree. Never compose
   *  it with `projectDir`; use it as it arrives. */
  worktree: string;
  /** True when the arc worktree has uncommitted changes. */
  worktree_dirty: boolean;
  files: ChangesetFile[];
  /** Round commit subjects, newest first — the lane's expanded row lists them. */
  round_subjects?: string[];
  /** The maintained draft — the arc's eventual join message ([P23]). */
  draft?: ChangesetDraft;
  /** Commits the base branch has gained past this arc's merge-base. Absent
   *  means the arc already contains the base tip. */
  base_ahead?: number;
  /** Base-checkout uncommitted paths this arc also changes — the landing's
   *  `base-dirt` refusal, said the moment it becomes true. */
  base_overlap?: string[];
  /** Where this arc's rounds went the last time its base moved under it. */
  last_replay?: string;
  /** What the last green verify said about the tree a join would land: the
   *  head, the base it was verified onto, and whether both still stand.
   *  `head_moved` and `base_moved` say which endpoint no longer stands when
   *  `current` is false. Absent when nothing has verified this arc. It says;
   *  it gates nothing. */
  fit?: ArcFitWire;
  /** The checks the last verify left red at the arc's head — sent only while
   *  the arc is stopped on its question, for the line the asking card shows
   *  toward the join. Absent for every other arc, and for an ask with none. */
  red_checks?: string[];
  /** Paths the last replay attempt stopped on, when it conflicted. */
  replay_conflict_paths?: string[];
  /** The engine's quiet re-stamp on this arc: a job running now and its
   *  horizon, or why the last one seated the audit. Absent when there is
   *  nothing to say. */
  restamp?: ArcRestampWire;
  /** Why the audit no longer stands, when the arc is `audit-stale`: a round
   *  landed after it (`head`), the base moved (`base`), or both. */
  audit_staleness?: ArcAuditStaleness;
  /**
   * The join pipeline's entire durable state for this arc.
   *
   * This is the join's single source of truth. The client keeps no durable
   * copy of any of it — what remains client-side is the in-flight resolve's
   * progress and the draft message, both genuinely ephemeral. Absent from an
   * older server, which reads as *nothing to say*.
   */
  join?: ArcJoinStateWire;
}

/** An arc's fit fact — {@link ArcChangesetEntry.fit}. */
export interface ArcFitWire {
  head: string;
  base: string;
  current: boolean;
  /** The arc branch has moved past `head` since the verify. */
  head_moved?: boolean;
  /** The base branch has moved past `base` since the verify. */
  base_moved?: boolean;
}

/** The engine's re-audit — {@link ArcChangesetEntry.restamp}. A run that is
 *  going carries `running_since` and `deadline` (RFC 3339), its `run_id`,
 *  `phase`, `trigger` and one row per planned surface; one that handed the
 *  arc to its audit stage carries `seated_why`; `last_run_id` names the run
 *  that most recently ended. */
export interface ArcRestampWire {
  running_since?: string;
  /** When the running job's horizon falls: its verify is killed there, and
   *  past it a Re-audit press takes the arc back. */
  deadline?: string;
  seated_why?: string;
  /** The re-audit's identity, shared by the transcript row that tells it. */
  run_id?: string;
  /** `waiting` | `replaying` | `verifying` | `marking` | `seating`. */
  phase?: string;
  /** The wait's sentence while `phase` is `waiting`. */
  waiting?: string;
  /** When the wait began, RFC 3339. */
  waiting_since?: string;
  /** What moved the base. */
  trigger?: ArcRestampTriggerWire;
  /** One row per surface the verify planned, in plan order. */
  surfaces?: ArcRestampSurfaceWire[];
  /** The run that most recently ended on this arc. */
  last_run_id?: string;
}

/** What moved the base under a re-audit — {@link ArcRestampWire.trigger}. */
export interface ArcRestampTriggerWire {
  sha: string;
  subject: string;
  /** The arc the tip joined, when the tip is a join's squash. */
  arc?: string;
}

/** One surface of a re-audit's verify — {@link ArcRestampWire.surfaces}. */
export interface ArcRestampSurfaceWire {
  name: string;
  /** `pending` | `running` | `pass` | `fail` | `skipped`. */
  status: string;
  passed?: number;
  total?: number;
  /** What the counts count: `test` or `check`. */
  unit?: string;
  /** Every check stood on an earlier green record, so nothing ran. */
  reused?: boolean;
  /** Wall time in whole milliseconds, once it lands. */
  ms?: number;
  /** When the surface started, RFC 3339. */
  started_at?: string;
  title?: string;
  message?: string;
}

/** One reason a join would be refused right now. */
export interface ArcJoinBlockerWire {
  /** `off-base` | `base-dirt` | `stale-journal` | `empty`. */
  kind: string;
  /** The situation as a short phrase — the dialog's title row. */
  title: string;
  /** The human sentence — the same one the CLI's execute path returns. */
  detail: string;
  /** The offending paths, for `base-dirt`; empty otherwise. */
  paths?: string[];
  /**
   * What a `Resolve` on this blocker would do, when one can. Absent on the
   * kinds nothing at the card can clear, which are reported all the same.
   *
   * The deck composes none of this. The remedy is the server's sentence for
   * the same reason `detail` is: a second copy here would be free to disagree
   * with the act the server actually performs.
   */
  remedy?: ArcJoinRemedyWire;
}

/** The one way out of a blocker, and the sentence that explains it. */
export interface ArcJoinRemedyWire {
  /** What Resolve will do, as one sentence the reader weighs before pressing. */
  explain: string;
}

/**
 * The join pipeline's server-owned state for one arc.
 *
 * Every field is computed fresh server-side on each recompute; nothing here is
 * a client-held accumulation, which is what makes two cards on one arc, a
 * reloaded deck, and a relaunched app agree by construction.
 */
export interface ArcJoinStateWire {
  /** `blocked` | `previewed` | `conflicted`. Derived, never stored. */
  phase: string;
  /** Non-empty means `phase` is `blocked`. */
  blockers?: ArcJoinBlockerWire[];
  /** Conflicted paths from the in-memory merge probe. */
  conflicts?: string[];
  /**
   * What is running on this arc right now — `join` or `resolve-base` —
   * absent when nothing is.
   *
   * The one join fact that is not durable: occupancy is the server's
   * in-process state, so a restart clears it. It is on the wire because a
   * reload mid-fold would otherwise render a running fold as absence.
   */
  run?: string;
  /**
   * The join this arc is ready for, standing until it is taken or the work
   * moves on.
   *
   * Raised while the arc is ready — its audit stands on the live base — and
   * nothing refuses or occupies it. Absent is the ordinary case: an arc still
   * being worked, or one whose audit has gone stale.
   */
  offer?: ArcJoinOfferWire;
  /**
   * What this ready arc needs from the user: present while its offer stands,
   * keyed by the arc's work. The reveal keys on it.
   */
  attention?: ArcJoinAttentionWire;
  /**
   * The fold that stands over this arc — the base work committed to clear its
   * join, when one has been and has not been undone or superseded.
   *
   * Durable and read from the op log, so a reload and a second deck see the
   * same receipt as the deck that pressed. Present on the blocked and
   * unblocked arms alike: a fold is a thing that happened, not a state the arc
   * is in.
   */
  resolved_base?: ArcResolvedBaseWire;
}

/** What a fold did, for the receipt the report renders (Spec S02). */
export interface ArcResolvedBaseWire {
  /** The op's sequence number — what an Undo names when it reverses it. */
  seq: number;
  /** The commit made on the base. Absent when the fold only dropped copies. */
  commit?: string;
  /** The base branch the fold committed onto. */
  base: string;
  /** Paths folded into that commit. */
  folded?: string[];
  /** Paths dropped as the arc's own bytes. */
  dropped?: string[];
  /** Folded paths that were another live session's work, by holder name. */
  folded_from?: Record<string, string>;
}

/** Why a ready arc needs the user — its standing offer — keyed on the work. */
export interface ArcJoinAttentionWire {
  kind: "offer";
  key: string;
}

/**
 * The join an arc is ready for, as a fact rather than an ask.
 *
 * The decision surface is the Changes shade, so this carries what the shade
 * shows and what summons it — nothing that belongs to a dialog.
 */
export interface ArcJoinOfferWire {
  /**
   * `<arc>:<base_sha>:<arc_head>` — stable across recomputes, and different
   * the moment any of those three facts moves, including a base-motion replay
   * that rewrites the head. Not what a surface reveals itself once per; that
   * is `work_id`.
   */
  request_id: string;
  base_sha: string;
  arc_head: string;
  /**
   * The arc's authored work, `<arc>:<rounds>:<hash of the round messages>`.
   * A replay onto a moved base keeps it and a new round moves it, so it is the
   * key a surface remembers "already shown" by.
   */
  work_id: string;
  /**
   * The message this join would land with, composed server-side by the same
   * code the landing itself uses, so the preview cannot drift from the act.
   * Deliberately absent from `request_id`: editing the draft while the offer
   * stands must not mint a new offer.
   */
  message?: string;
  /** `"draft"` | `"description"` | `"fallback"` — which arm the message came from. */
  message_source?: string;
}

export type ChangesetEntry = SessionChangesetEntry | ArcChangesetEntry;

/** The workspace-scoped changeset snapshot (CHANGESET feed, 0x23). */
export interface ChangesetSnapshot {
  /** Canonical key of the workspace the snapshot was computed in. */
  workspace_key: string;
  /** Current branch name, or "(detached)" if HEAD is detached. */
  branch: string;
  /** Number of commits ahead of upstream. */
  ahead: number;
  /** Number of commits behind upstream. */
  behind: number;
  /** SHA of HEAD commit. */
  head_sha: string;
  /** Subject line of HEAD commit. */
  head_message: string;
  /** One entry per owner (session or arc) with attributed files. */
  changesets: ChangesetEntry[];
  /** Dirty files no owner claims. */
  unattributed: UnattributedFile[];
  /** Dirty files owned only by non-live sessions — claimable orphans
   *  ([D120]). Optional: absent/empty in the common case. */
  orphaned?: OrphanedFile[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function isChangesetFile(value: unknown): value is ChangesetFile {
  return (
    isRecord(value) &&
    typeof value.path === "string" &&
    typeof value.git_status === "string" &&
    typeof value.op === "string" &&
    typeof value.origin === "string" &&
    typeof value.shared === "boolean" &&
    typeof value.last_touched === "number" &&
    isOptionalStringArray(value.own_hunks) &&
    isOptionalStringArray(value.contested_hunks) &&
    isOptionalSharedOwnerArray(value.shared_with)
  );
}

function isOptionalSharedOwnerArray(
  value: unknown,
): value is SharedOwner[] | undefined {
  return (
    value === undefined ||
    (Array.isArray(value) &&
      value.every(
        (owner) =>
          isRecord(owner) &&
          typeof owner.id === "string" &&
          typeof owner.name === "string" &&
          typeof owner.live === "boolean",
      ))
  );
}

function isOptionalStringArray(value: unknown): value is string[] | undefined {
  return (
    value === undefined ||
    (Array.isArray(value) && value.every((s) => typeof s === "string"))
  );
}

/**
 * The join block, checked field for field.
 *
 * Every member below `phase` is optional, so a server that sends a sparse block
 * — the common case, since the wire skips empty collections — passes, and so
 * does an older server that sends none at all.
 */
function isOptionalArcRunState(
  value: unknown,
): value is ArcRunState | undefined {
  if (value === undefined) return true;
  if (!isRecord(value)) return false;
  if (value.stage !== undefined && typeof value.stage !== "string")
    return false;
  if (value.stopped !== undefined && typeof value.stopped !== "string")
    return false;
  if (
    value.stopped_stage !== undefined &&
    typeof value.stopped_stage !== "string"
  ) {
    return false;
  }
  if (value.stopped_why !== undefined && typeof value.stopped_why !== "string")
    return false;
  if (value.done !== undefined && typeof value.done !== "boolean") return false;
  if (value.question !== undefined && typeof value.question !== "string")
    return false;
  if (value.waiting !== undefined && typeof value.waiting !== "string")
    return false;
  return true;
}

/** The fit fact, whose three fields travel together or not at all — a head
 *  without the base it was verified onto cannot name a tree. */
function isOptionalArcFit(
  value: unknown,
): value is ArcFitWire | undefined {
  if (value === undefined) return true;
  if (!isRecord(value)) return false;
  return (
    typeof value.head === "string" &&
    typeof value.base === "string" &&
    typeof value.current === "boolean" &&
    (value.head_moved === undefined || typeof value.head_moved === "boolean") &&
    (value.base_moved === undefined || typeof value.base_moved === "boolean")
  );
}

/** {@link ArcChangesetEntry.audit_staleness}'s three words. */
export type ArcAuditStaleness = "head" | "base" | "both";

function isOptionalArcAuditStaleness(
  value: unknown,
): value is ArcAuditStaleness | undefined {
  return (
    value === undefined || value === "head" || value === "base" || value === "both"
  );
}

function isOptionalArcRestamp(
  value: unknown,
): value is ArcRestampWire | undefined {
  if (value === undefined) return true;
  if (!isRecord(value)) return false;
  const optString = (v: unknown) => v === undefined || typeof v === "string";
  const optNumber = (v: unknown) => v === undefined || typeof v === "number";
  const trigger = value.trigger;
  if (
    trigger !== undefined &&
    !(
      isRecord(trigger) &&
      typeof trigger.sha === "string" &&
      typeof trigger.subject === "string" &&
      optString(trigger.arc)
    )
  ) {
    return false;
  }
  const surfaces = value.surfaces;
  if (
    surfaces !== undefined &&
    !(
      Array.isArray(surfaces) &&
      surfaces.every(
        (s) =>
          isRecord(s) &&
          typeof s.name === "string" &&
          typeof s.status === "string" &&
          optNumber(s.passed) &&
          optNumber(s.total) &&
          optString(s.unit) &&
          (s.reused === undefined || typeof s.reused === "boolean") &&
          optNumber(s.ms) &&
          optString(s.started_at) &&
          optString(s.title) &&
          optString(s.message),
      )
    )
  ) {
    return false;
  }
  return (
    optString(value.running_since) &&
    optString(value.deadline) &&
    optString(value.seated_why) &&
    optString(value.run_id) &&
    optString(value.phase) &&
    optString(value.waiting) &&
    optString(value.waiting_since) &&
    optString(value.last_run_id)
  );
}

function isOptionalArcJoinState(
  value: unknown,
): value is ArcJoinStateWire | undefined {
  if (value === undefined) return true;
  if (!isRecord(value)) return false;
  if (typeof value.phase !== "string") return false;
  if (value.run !== undefined && typeof value.run !== "string") return false;
  if (!isOptionalStringArray(value.conflicts)) return false;
  if (
    value.blockers !== undefined &&
    !(
      Array.isArray(value.blockers) &&
      value.blockers.every(
        (b) =>
          isRecord(b) &&
          typeof b.kind === "string" &&
          typeof b.detail === "string" &&
          isOptionalStringArray(b.paths) &&
          (b.remedy === undefined ||
            (isRecord(b.remedy) && typeof b.remedy.explain === "string")),
      )
    )
  ) {
    return false;
  }
  if (
    value.resolved_base !== undefined &&
    !(
      isRecord(value.resolved_base) &&
      typeof value.resolved_base.seq === "number" &&
      typeof value.resolved_base.base === "string" &&
      (value.resolved_base.commit === undefined ||
        typeof value.resolved_base.commit === "string") &&
      isOptionalStringArray(value.resolved_base.folded) &&
      isOptionalStringArray(value.resolved_base.dropped) &&
      (value.resolved_base.folded_from === undefined ||
        (isRecord(value.resolved_base.folded_from) &&
          Object.values(value.resolved_base.folded_from).every(
            (holder) => typeof holder === "string",
          )))
    )
  ) {
    return false;
  }
  return true;
}

export function isUnattributedFile(value: unknown): value is UnattributedFile {
  return (
    isRecord(value) &&
    typeof value.path === "string" &&
    typeof value.git_status === "string" &&
    (value.hinted_by === undefined ||
      (Array.isArray(value.hinted_by) &&
        value.hinted_by.every((s) => typeof s === "string")))
  );
}

export function isOrphanedFile(value: unknown): value is OrphanedFile {
  return (
    isRecord(value) &&
    typeof value.path === "string" &&
    typeof value.git_status === "string" &&
    typeof value.op === "string" &&
    typeof value.origin === "string" &&
    typeof value.prior_owner_name === "string" &&
    typeof value.prior_owner_id === "string" &&
    typeof value.last_touched === "number" &&
    (value.reason === undefined ||
      value.reason === "closed" ||
      value.reason === "elsewhere") &&
    (value.prior_owner_project === undefined ||
      typeof value.prior_owner_project === "string")
  );
}

/** A present draft must be well-formed; absent is valid (the field is optional). */
export function isOptionalChangesetDraft(value: unknown): boolean {
  if (value === undefined) return true;
  return (
    isRecord(value) &&
    typeof value.fingerprint === "string" &&
    typeof value.message === "string" &&
    typeof value.updated_at === "number" &&
    (value.edited === undefined || typeof value.edited === "boolean") &&
    isOptionalDraftSelection(value.selection)
  );
}

/**
 * A present selection must be include/exclude string arrays and, when present,
 * a `hunks` record of string arrays; absent is valid.
 */
function isOptionalDraftSelection(value: unknown): boolean {
  if (value === undefined) return true;
  if (!isRecord(value)) return false;
  const isPathArray = (v: unknown): boolean =>
    v === undefined ||
    (Array.isArray(v) && v.every((p) => typeof p === "string"));
  const isHunkMap = (v: unknown): boolean =>
    v === undefined ||
    (isRecord(v) &&
      Object.values(v).every(
        (ids) =>
          Array.isArray(ids) && ids.every((id) => typeof id === "string"),
      ));
  return (
    isPathArray(value.include) &&
    isPathArray(value.exclude) &&
    isHunkMap(value.hunks)
  );
}

export function isChangesetEntry(value: unknown): value is ChangesetEntry {
  if (
    !isRecord(value) ||
    typeof value.owner_id !== "string" ||
    typeof value.display_name !== "string" ||
    !Array.isArray(value.files) ||
    !value.files.every(isChangesetFile) ||
    !isOptionalChangesetDraft(value.draft)
  ) {
    return false;
  }
  if (value.kind === "session") {
    return (
      typeof value.live === "boolean" &&
      (value.line_id === undefined ||
        value.line_id === null ||
        typeof value.line_id === "string")
    );
  }
  if (value.kind === "arc") {
    // The added fields are all optional, so an entry from a sender that
    // predates them still passes.
    return (
      typeof value.base === "string" &&
      typeof value.rounds === "number" &&
      typeof value.worktree === "string" &&
      typeof value.worktree_dirty === "boolean" &&
      isOptionalStringArray(value.round_subjects) &&
      (value.branch === undefined || typeof value.branch === "string") &&
      (value.stage === undefined || typeof value.stage === "string") &&
      isOptionalArcRunState(value.arc) &&
      (value.bound_session === undefined ||
        typeof value.bound_session === "string") &&
      value.bound_sessions === undefined &&
      (value.bound_callsign === undefined ||
        typeof value.bound_callsign === "string") &&
      (value.holders_busy === undefined ||
        typeof value.holders_busy === "boolean") &&
      (value.step_current === undefined ||
        typeof value.step_current === "number") &&
      (value.step_total === undefined ||
        typeof value.step_total === "number") &&
      (value.run_position === undefined ||
        typeof value.run_position === "number") &&
      (value.run_length === undefined ||
        typeof value.run_length === "number") &&
      (value.run_complete === undefined ||
        typeof value.run_complete === "boolean") &&
      (value.step_title === undefined ||
        typeof value.step_title === "string") &&
      (value.last_activity === undefined ||
        typeof value.last_activity === "string") &&
      isOptionalArcDocuments(value.documents) &&
      (value.steps === undefined ||
        (Array.isArray(value.steps) && value.steps.every(isArcStep))) &&
      isOptionalArcTimeline(value.timeline) &&
      (value.base_ahead === undefined ||
        typeof value.base_ahead === "number") &&
      isOptionalStringArray(value.base_overlap) &&
      (value.last_replay === undefined ||
        typeof value.last_replay === "string") &&
      isOptionalArcFit(value.fit) &&
      isOptionalStringArray(value.replay_conflict_paths) &&
      isOptionalArcRestamp(value.restamp) &&
      isOptionalArcAuditStaleness(value.audit_staleness) &&
      isOptionalArcJoinState(value.join)
    );
  }
  return false;
}

export function isChangesetSnapshot(
  value: unknown,
): value is ChangesetSnapshot {
  return (
    isRecord(value) &&
    typeof value.workspace_key === "string" &&
    typeof value.branch === "string" &&
    typeof value.ahead === "number" &&
    typeof value.behind === "number" &&
    typeof value.head_sha === "string" &&
    typeof value.head_message === "string" &&
    Array.isArray(value.changesets) &&
    value.changesets.every(isChangesetEntry) &&
    Array.isArray(value.unattributed) &&
    value.unattributed.every(isUnattributedFile) &&
    (value.orphaned === undefined ||
      (Array.isArray(value.orphaned) && value.orphaned.every(isOrphanedFile)))
  );
}

/**
 * One project's slice of the account-global aggregate snapshot.
 *
 * Extends {@link ChangesetSnapshot} (the per-project payload is flattened on
 * the wire — Spec S06) with the project's identity. When `no_repo` is true the
 * project dir is not a git working tree: the snapshot fields are empty/zero
 * and the card renders an "Initialize git" affordance.
 */
/**
 * The newest arc of this project an open line has landed, for the session's
 * title. A record and never a binding, so it is no part of the arc's own row.
 */
export interface LandedArcWire {
  name: string;
  /** The line that landed it, which a continued session keeps. */
  line_id: string;
  /** The segment of that line that worked it last. */
  session_id: string;
  landed_at: string;
}

export interface ProjectChangeset extends ChangesetSnapshot {
  /** Absolute checkout root; also the base for the card's clickable links. */
  project_dir: string;
  /** Basename of `project_dir`, shown as the section title. */
  display_name: string;
  /** True when `project_dir` is not inside a git working tree. */
  no_repo: boolean;
  /** The maintained draft for this project's unattributed bucket (Spec S10). */
  unattributed_draft?: ChangesetDraft;
  /**
   * Arcs that exist only as documents — a `.tug/arcs/<name>/` with no
   * branch yet — sorted by name. Absent when there are none.
   */
  document_arcs?: DocumentArcEntry[];
  /**
   * The repository's cycles, most recently changed first. Listed only by the
   * project that lists the repository's arcs; absent when there are none, and
   * from a server older than cycles.
   */
  cycles?: CycleWire[];
  /**
   * The repository's most recent closed cycles, newest closed first, at most
   * twenty, each whole. A list apart from `cycles`, so a surface drawing open
   * cycles never meets one. Absent when there are none.
   */
  closed_cycles?: CycleWire[];
  /** How many closed cycles `closed_cycles` left out past its cap; absent when none. */
  closed_more?: number;
  /** What the open, public sessions have landed here, at most one per line; absent when none. */
  landed_arcs?: LandedArcWire[];
  /**
   * The repository's own open spikes, on no cycle, most recently changed
   * first. Listed by the project that lists `cycles`; absent when none.
   */
  spikes?: SpikeWire[];
  /**
   * The repository's own checklists, on no cycle, the standing ones among
   * them, most recently changed first. A finished or dropped one is left out.
   */
  checklists?: ChecklistWire[];
}

/**
 * Which of an arc's documents exist, with the first heading of each, and the
 * text of its sketch, the one record of where the work came from.
 *
 * Absolute paths. The title rides along because the deck has no filesystem: a
 * surface that wants to name a document cannot open it to find out. The
 * record rides as its text for the same reason, with its heading and its
 * `Source:` line taken off. A record is not a document.
 */
export interface ArcDocuments {
  /** Absolute path of `brief.md`, when it exists. */
  brief?: string;
  /** Its first heading's text. */
  brief_title?: string;
  /** Absolute path of `plan.md`, when it exists. */
  plan?: string;
  /** Its first heading's text. */
  plan_title?: string;
  /** Absolute path of `tasks.md` — the `/arc` door's task list — when it exists. */
  tasks?: string;
  /** Its first heading's text. */
  tasks_title?: string;
  /** The sketch record's text (`sketch.md`), when it holds any: what is wanted, then the shape of the work. */
  sketch_text?: string;
}

export function isArcDocuments(value: unknown): value is ArcDocuments {
  return (
    isRecord(value) &&
    (value.brief === undefined || typeof value.brief === "string") &&
    (value.brief_title === undefined ||
      typeof value.brief_title === "string") &&
    (value.plan === undefined || typeof value.plan === "string") &&
    (value.plan_title === undefined || typeof value.plan_title === "string") &&
    (value.tasks === undefined || typeof value.tasks === "string") &&
    (value.tasks_title === undefined || typeof value.tasks_title === "string") &&
    (value.sketch_text === undefined || typeof value.sketch_text === "string")
  );
}

function isOptionalArcDocuments(value: unknown): boolean {
  return value === undefined || isArcDocuments(value);
}

/**
 * An arc that exists only as documents: a `.tug/arcs/<name>/` with no
 * `tugarc/<name>` branch yet — the planning phase in flight.
 *
 * Deliberately not an `ArcChangesetEntry`: that carries a worktree, a base,
 * rounds, and files, none of which a branchless arc has. Creating the arc
 * turns this row into a live one rather than adding a second.
 */
export interface DocumentArcEntry {
  /** The arc's owner key — the same identity a live arc wears. */
  owner_id: string;
  /** The arc name, which is also its display identity. */
  display_name: string;
  /** The documents themselves. Never empty. */
  documents: ArcDocuments;
  /** `reviewed` | `stale` | `never-reviewed` for the plan, when there is one. */
  review?: string;
  /** True when that plan is a task list rather than a devised document — the
   *  same bit the branch-bearing entry carries. Absent means false. */
  task_list?: boolean;
  /** Ledger rows the plan declares. 0 when there is no plan yet. */
  step_total: number;
  /** Ledger rows reading `done`. */
  steps_done: number;
  /**
   * Ledger rows reading anything but `pending`. The gesture keys off this,
   * never off `steps_done`: a plan whose first row is in progress with nothing
   * finished has begun, and Resume is what it wants.
   */
  steps_begun: number;
  /**
   * The arc's *recorded* kind — the same fact the branch-bearing entry carries
   * as `arc_kind`, on the row an arc wears before its branch exists. That row
   * is where every plain arc begins, since its door creates no worktree.
   * Absent means the log does not say, never that the arc is plain.
   */
  arc_kind?: "plain" | "planned";
  /** The run driving this arc, when one is open. */
  arc?: ArcRunState;
  /** The session bound to this arc — at most one. */
  bound_session?: string;
}

export function isDocumentArcEntry(
  value: unknown,
): value is DocumentArcEntry {
  return (
    isRecord(value) &&
    typeof value.owner_id === "string" &&
    typeof value.display_name === "string" &&
    isArcDocuments(value.documents) &&
    (value.review === undefined || typeof value.review === "string") &&
    typeof value.step_total === "number" &&
    typeof value.steps_done === "number" &&
    typeof value.steps_begun === "number" &&
    (value.bound_session === undefined ||
      typeof value.bound_session === "string") &&
    value.bound_sessions === undefined
  );
}

/**
 * The state of a cycle entry, derived from the arc log on the server.
 * `dropped` is an entry whose arc was discarded or that was given up by
 * hand: settled, and never landed. `done` is a spike that is answered or a
 * checklist with every item settled: finished, and no landing either. `stub`
 * is an entry a brief promised and no brief has been written for; it waits
 * on that brief.
 */
export type CycleEntryState =
  | "joined"
  | "running"
  | "done"
  | "dropped"
  | "stub"
  | "ready"
  | "waiting";

/**
 * What a brief promised for a stub: the work, and the brief
 * that promised it, read on the server because the deck has no filesystem.
 */
export interface CycleStubWire {
  /** The promised work, in the promising brief's words. */
  text: string;
  /** The promising brief's path, relative to the project. */
  brief: string;
  /** The promising brief's absolute path, present only when the file is on disk. */
  brief_path?: string;
  /** The promising brief's first heading, read beside `brief_path`. */
  brief_title?: string;
  /** The session writing this entry's brief, present only while it is live. */
  taken_by?: string;
  /** That session's callsign, when the ledger has named it. */
  taken_callsign?: string;
}

/** The arc a cycle entry is tied to: its name and its generation's start. */
export interface CycleArcWire {
  name: string;
  /** The generation's start, ISO; absent when the log never recorded the arc. */
  created?: string;
  /** The checkout whose arc log holds the arc, when it is not the cycle's
   *  own: an arc opened in another project on this cycle's brief. */
  project?: string;
}

/** One stage rotation of an entry's arc. The session id travels bare. */
export interface CycleStageWire {
  /** `devise` | `review` | `implement` | `audit`. */
  stage: string;
  session_id: string;
  /** The model the stage was rotated with; null is the account default. */
  model: string | null;
  at: string;
}

/** Who stated a queued arc: a session and, when known, its turn. The session id travels bare. */
export interface CycleStatedByWire {
  session: string;
  turn?: number;
}

/** What an entry of a cycle is. One number sequence holds every kind. */
export type CycleEntryKind = "arc" | "stub" | "spike" | "checklist";

/**
 * A spike: a test made to answer one question. On a cycle's entry, or among
 * the project's own. A press names it by its id (`@/lib/work-press`).
 */
export interface SpikeWire {
  id: string;
  /** What to call it: its name, or its question when it has none. */
  title: string;
  question: string;
  state: "open" | "answered" | "dropped";
  /** Whether what waits on it waits. */
  effect: "blocks" | "informs";
  /** What was made to find out; absent until somebody says. */
  tried?: SpikeTriedWire;
  options: SpikeOptionWire[];
  /** The session that took the question up, when it may be named: its live segment while it has one. */
  taken_by?: string;
  taken_callsign?: string;
  /** That session's line, and when it took the question up, ISO. Present only with `taken_by`. */
  taken_line?: string;
  taken_at?: string;
  /** Whether that session is live, so the answer is being found out now. */
  taken_live?: boolean;
  /** The number of the option the findings point to, and why, while the question is open. */
  lean?: number;
  lean_why?: string;
  /** The number of the option chosen, while one is. */
  answer?: number;
  /** The entries the user said to keep when the answer suggested dropping them. */
  kept?: number[];
  /** When it was answered or dropped; absent while it is open. */
  settled_at?: string;
  /** The brief it was written up in, relative to the project. */
  brief?: string;
  /** That brief's absolute path, present only when the file is on disk. */
  brief_path?: string;
  created: string;
  updated: string;
  /** The session that recorded it, when one did. */
  created_by?: string;
}

/** What was made to answer a spike, and at most one of the places it is. */
export interface SpikeTriedWire {
  by: "mockup" | "code";
  name: string;
  /** The file it is in, as recorded. */
  file?: string;
  /** That file's absolute path, present only when it is on disk. */
  file_path?: string;
  commit?: string;
  session?: string;
}

/** One answer a spike's question could have. */
export interface SpikeOptionWire {
  n: number;
  label: string;
  /** What was found about it. */
  found?: string;
  /** The entries this answer would make pointless. */
  drops?: number[];
}

/**
 * A checklist: small things to do. On a cycle's entry, or among the
 * project's own. A standing one belongs to the project and never finishes.
 */
export interface ChecklistWire {
  id: string;
  name: string;
  state: "open" | "standing" | "settled" | "dropped";
  /** Whether its items are done in order. */
  ordered: boolean;
  items: ChecklistItemWire[];
  /** When its last item was settled or it was dropped; absent while it is open. */
  settled_at?: string;
  created: string;
  updated: string;
  /** The session that recorded it, when one did. */
  created_by?: string;
}

/** One thing to do on a checklist. */
export interface ChecklistItemWire {
  n: number;
  text: string;
  state: "open" | "done" | "dropped" | "sketched";
  /** Present and true while it can be checked: open, and first in an ordered list. */
  can_check?: boolean;
  /** The sketch it was made, by id. */
  sketch?: string;
}

/**
 * A session that worked a landed arc: one per line, however many of its
 * segments ran a stage. Only a public session the ledger knows is named.
 */
export interface CycleWorkedByWire {
  session_id: string;
  /** Its callsign, when the ledger has named it. */
  callsign?: string;
  /** When it first worked the arc; for the session that opened it, when the arc began. */
  at: string;
}

/** One entry of a cycle: a brief, the arc it is tied to, and its state. */
export interface CycleEntryWire {
  /** The entry's number, from 1, in the order added. */
  n: number;
  /** What the entry is; absent, a brief's. */
  kind?: CycleEntryKind;
  /** The id of the spike or checklist the entry is, present exactly on one. */
  work_id?: string;
  /** The spike the entry is, whole; absent on one whose record is gone. */
  spike?: SpikeWire;
  /** The checklist the entry is, whole; absent on one whose record is gone. */
  checklist?: ChecklistWire;
  /** The entries a spike's answer suggests dropping that can still be dropped. */
  suggested?: number[];
  /**
   * The brief's path as the record holds it, relative to its project; empty
   * on a spike or a checklist, which has none.
   */
  brief: string;
  /** The project the brief is in and its arc runs in, when it is not the cycle's own. */
  project?: string;
  /** The brief's absolute path, present only when the file is on disk. */
  brief_path?: string;
  /** The brief's first heading, read beside `brief_path`. */
  brief_title?: string;
  /** The brief record's id, the entry's link to its brief. */
  brief_id?: string;
  /** The arc the entry was queued for, or the one that carries it. */
  name?: string;
  /** A short label a person gave the queued arc. */
  label?: string;
  /** The session, and its turn, that stated the queued arc. */
  stated_by?: CycleStatedByWire;
  /**
   * Whether the entry was put on the cycle as planned work; an entry an arc
   * opened on with nobody listing it is not counted against the run. Absent
   * from an older server, which reads as listed.
   */
  listed?: boolean;
  arc?: CycleArcWire;
  /** The entries this one waits on, by number. */
  waits: number[];
  /** Those of `waits` not met yet, by the server's rule for each kind of entry. */
  open_waits?: number[];
  /** The letters of the cycle's sketches this entry came from. */
  from?: string[];
  /** Free text, for a gate that is not an entry. */
  note?: string;
  /** What a brief promised, present exactly on a stub. */
  stub?: CycleStubWire;
  /** The group a person gave the entry, a short label. */
  group?: string;
  added: string;
  state: CycleEntryState;
  /** The commit the linked arc joined as, in the arc log's short spelling;
   *  present exactly while the entry reads joined. */
  joined_as?: string;
  /** Every stage rotation of the linked arc's current generation, oldest first. */
  stages?: CycleStageWire[];
  /**
   * The linked arc's owner key, present only while the arc is running — the
   * key its arc row wears in the same frame.
   */
  owner_id?: string;
  /** The session bound to the running arc, this instance's view. */
  bound_session?: string;
  /** That session's callsign, absent when the ledger has not named it. */
  bound_callsign?: string;
  /** The name the arc was listed under, when it opened under another. */
  listed_as?: string;
  /**
   * The sessions that worked the arc, present only once it has joined. A
   * record of who did the work and never a binding: nothing is running there,
   * so nothing that asks what is live reads it.
   */
  worked_by?: CycleWorkedByWire[];
  /** The cycle the entry was adopted from, by id. */
  adopted_from?: string;
}

/**
 * One sketch on a cycle: the sketch store's id under the cycle's letter, with
 * the words a row shows for it. Both are composed on the server from the
 * store's newest version ([D138]) and absent when it holds no text.
 */
export interface CycleSketchWire {
  letter: string;
  id: string;
  added: string;
  /** What the sketch says is wanted: its first paragraph. */
  want?: string;
  /** The sketch's whole body, heading and `Source:` line taken off. */
  text?: string;
  /** The record id of the brief that wrote the sketch up, when one did. */
  brief_id?: string;
  /** When the sketch was dropped by hand. Absent, with no entry naming it, it is still pending. */
  dropped?: string;
  /**
   * Whether the sketch was written while its conversation went on or filled
   * in afterwards; absent when no sketch record answers for the id.
   */
  written?: "at-the-time" | "afterwards";
  /** The turns the sketch came from. */
  sources?: CycleSourceWire[];
  /** The letter of the earlier sketch this one follows. Absent, it is a want of its own. */
  follows?: string;
  /** A proposal that the sketch is a want of its own, while it waits on the user. */
  proposal?: CycleProposalWire;
  /** The user's confirmation that the sketch is a want of its own. */
  confirmed?: CycleConfirmationWire;
  /** The sketch's text as it stood before its newest version, newest first. */
  versions?: CycleSketchVersionWire[];
}

/** A proposal that a sketch is a want of its own, waiting on the user. */
export interface CycleProposalWire {
  /** Why, in one sentence. */
  reason: string;
  /** Who proposed it, as the record holds it: a session's id, or `keeper`. */
  by?: string;
  at: string;
}

/** The user's confirmation that a sketch is a want of its own. */
export interface CycleConfirmationWire {
  /** The reason of the proposal that was confirmed. */
  reason: string;
  at: string;
}

/** One earlier version of a sketch, whole. */
export interface CycleSketchVersionWire {
  n: number;
  at: string;
  /** The version's whole body, heading and `Source:` line taken off. */
  text: string;
}

/** One turn of a session a sketch came from. The session id travels bare. */
export interface CycleSourceWire {
  session: string;
  turn: number;
  /** What the user said in that turn, when it may be kept. */
  words?: string;
}

/** A session, and the turn of it, a keeper act rests on. */
export interface CycleEvidenceWire {
  session: string;
  turn?: number;
}

/**
 * What a keeper act or one of the user's corrections concerns: a sketch, by
 * its letter; an entry, by its number; or the cycle itself.
 */
export type CycleSubjectWire =
  | { on: "sketch"; letter: string }
  | { on: "entry"; n: number }
  | { on: "cycle" };

/**
 * One change the keeper made to a cycle, as its log shows it: what was done
 * and why, and nothing of what it cost.
 */
export interface CycleActWire {
  /** The act's id, which never changes. Absent on an act logged before acts had one. */
  id?: string;
  at: string;
  /** One of the keeper's change names, or `stale`. */
  kind: string;
  /** What the act changed. Absent on an act logged before acts said so. */
  subject?: CycleSubjectWire;
  /** The sentence the log shows. */
  what: string;
  /** The keeper's reason, one whole sentence, when it gave one. */
  why?: string;
  evidence?: CycleEvidenceWire[];
}

/**
 * Something the user told the keeper, or the queue, not to do again, on what
 * it concerns.
 */
export interface CycleCorrectionWire {
  /** `pin` for a change the keeper may not make again, `taken-off` for an arc its list may not bring back. */
  kind: string;
  subject: CycleSubjectWire;
  /** What will no longer be done, as one sentence composed on the server. */
  holds: string;
  at?: string;
  /** The session, and the turn of it, the correction rests on. */
  session?: string;
  turn?: number;
  /** What the user said in that turn, when it may be kept. */
  words?: string;
}

/** Unlisted work that landed since some brief ahead last changed. */
export interface CycleStaleWire {
  at: string;
  /** The numbers of the unlisted entries that landed. */
  landed: number[];
  /** The briefs ahead that are older than a landing, relative to the project. */
  briefs: string[];
}

/** A change the keeper did not make, and why. */
export interface CycleRejectedWire {
  /** The change's kind, or `unknown`. */
  change: string;
  /** `dropped` or `refused`. */
  how: string;
  reason: string;
}

/** The keeper's most recent run on a cycle. */
export interface CycleRunWire {
  at: string;
  /** `ran`, `failed` or `off`. */
  outcome: string;
  /** Why the run failed, for `failed`. */
  error?: string;
  returned?: number;
  applied?: number;
  /** Every change dropped before apply or refused at it. */
  rejected?: CycleRejectedWire[];
}

/**
 * A cycle: a set of briefs the user means to land together, each tied to the
 * arc that carries it. Everything here is composed on the server ([D138]).
 */
export interface CycleWire {
  /** Eight hex characters. */
  id: string;
  name: string;
  created: string;
  updated: string;
  /** The checkout the cycle belongs to, absolute. */
  project_dir: string;
  /** The session that wrote the cycle, when one did. */
  created_by?: string;
  /** The cycle's emblem id (`@/lib/emblems`), once tugcast has given it one. */
  emblem?: string;
  /** The emblem's tint, a series hue 1 to 8; absent for the ink. */
  tint?: number;
  entries: CycleEntryWire[];
  sketches?: CycleSketchWire[];
  /** How many entries have joined. */
  landed: number;
  /** How many listed entries have joined: the run's progress. */
  run_landed?: number;
  /** How many listed entries there are that were neither dropped nor stubs. */
  run_total?: number;
  /** How many entries are stubs, counted beside the scoped work. */
  stubs?: number;
  /** How many spikes are still to be answered, counted beside the scoped work. */
  questions?: number;
  /** How many items of the cycle's checklists are settled, of `items`. */
  checked?: number;
  /** How many items those checklists hold, a dropped list's left out. */
  items?: number;
  /**
   * The cycle is finished and waits for the user's move to Completed: every
   * entry settled, something landed, and not yet moved. Only ever on an open
   * cycle; absent otherwise.
   */
  finished?: boolean;
  /** When the cycle was shelved, while it is: set aside whole, and drawn in no tray. */
  shelved?: string;
  /** When the cycle closed, on a closed cycle: the latest time any entry settled. */
  closed_at?: string;
  /** The keeper's log, newest first, at most fifty acts. */
  acts?: CycleActWire[];
  /** The keeper's note that work landed ahead of a brief. */
  stale?: CycleStaleWire;
  /** Each pin, then each arc taken off: what the user said not to do again. */
  corrections?: CycleCorrectionWire[];
  /** The keeper's most recent run on the cycle. Carried, not drawn. */
  last_run?: CycleRunWire;
}

const CYCLE_ENTRY_STATES: ReadonlySet<string> = new Set([
  "joined",
  "running",
  "done",
  "dropped",
  "stub",
  "ready",
  "waiting",
]);

const CYCLE_ENTRY_KINDS: ReadonlySet<unknown> = new Set(["arc", "stub", "spike", "checklist"]);
const SPIKE_STATES: ReadonlySet<unknown> = new Set(["open", "answered", "dropped"]);
const CHECKLIST_STATES: ReadonlySet<unknown> = new Set(["open", "standing", "settled", "dropped"]);
const CHECKLIST_ITEM_STATES: ReadonlySet<unknown> = new Set(["open", "done", "dropped", "sketched"]);


const isOptionalNumbers = (value: unknown): value is number[] | undefined =>
  value === undefined || (Array.isArray(value) && value.every((n) => typeof n === "number"));

function isSpikeTriedWire(value: unknown): value is SpikeTriedWire {
  return (
    isRecord(value) &&
    (value.by === "mockup" || value.by === "code") &&
    typeof value.name === "string" &&
    isOptionalString(value.file) &&
    isOptionalString(value.file_path) &&
    isOptionalString(value.commit) &&
    isOptionalString(value.session)
  );
}

function isSpikeOptionWire(value: unknown): value is SpikeOptionWire {
  return (
    isRecord(value) &&
    typeof value.n === "number" &&
    typeof value.label === "string" &&
    isOptionalString(value.found) &&
    isOptionalNumbers(value.drops)
  );
}

export function isSpikeWire(value: unknown): value is SpikeWire {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.title === "string" &&
    typeof value.question === "string" &&
    SPIKE_STATES.has(value.state) &&
    (value.effect === "blocks" || value.effect === "informs") &&
    (value.tried === undefined || isSpikeTriedWire(value.tried)) &&
    Array.isArray(value.options) &&
    value.options.every(isSpikeOptionWire) &&
    isOptionalString(value.taken_by) &&
    isOptionalString(value.taken_line) &&
    isOptionalString(value.taken_at) &&
    isOptionalNumber(value.answer) &&
    isOptionalNumbers(value.kept) &&
    isOptionalString(value.settled_at) &&
    isOptionalString(value.brief) &&
    isOptionalString(value.brief_path) &&
    typeof value.created === "string" &&
    typeof value.updated === "string" &&
    isOptionalString(value.created_by)
  );
}

function isChecklistItemWire(value: unknown): value is ChecklistItemWire {
  return (
    isRecord(value) &&
    typeof value.n === "number" &&
    typeof value.text === "string" &&
    CHECKLIST_ITEM_STATES.has(value.state) &&
    (value.can_check === undefined || typeof value.can_check === "boolean") &&
    isOptionalString(value.sketch)
  );
}

export function isChecklistWire(value: unknown): value is ChecklistWire {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    CHECKLIST_STATES.has(value.state) &&
    typeof value.ordered === "boolean" &&
    Array.isArray(value.items) &&
    value.items.every(isChecklistItemWire) &&
    isOptionalString(value.settled_at) &&
    typeof value.created === "string" &&
    typeof value.updated === "string" &&
    isOptionalString(value.created_by)
  );
}

function isCycleStageWire(value: unknown): value is CycleStageWire {
  return (
    isRecord(value) &&
    typeof value.stage === "string" &&
    typeof value.session_id === "string" &&
    (value.model === null ||
      value.model === undefined ||
      typeof value.model === "string") &&
    typeof value.at === "string"
  );
}

function isCycleWorkedByWire(value: unknown): value is CycleWorkedByWire {
  return (
    isRecord(value) &&
    typeof value.session_id === "string" &&
    isOptionalString(value.callsign) &&
    typeof value.at === "string"
  );
}

export function isCycleEntryWire(value: unknown): value is CycleEntryWire {
  return (
    isRecord(value) &&
    typeof value.n === "number" &&
    (value.kind === undefined || CYCLE_ENTRY_KINDS.has(value.kind)) &&
    isOptionalString(value.work_id) &&
    (value.spike === undefined || isSpikeWire(value.spike)) &&
    (value.checklist === undefined || isChecklistWire(value.checklist)) &&
    isOptionalNumbers(value.suggested) &&
    isOptionalNumbers(value.open_waits) &&
    typeof value.brief === "string" &&
    isOptionalString(value.brief_path) &&
    isOptionalString(value.brief_title) &&
    isOptionalString(value.brief_id) &&
    isOptionalString(value.name) &&
    isOptionalString(value.label) &&
    (value.stated_by === undefined ||
      (isRecord(value.stated_by) &&
        typeof value.stated_by.session === "string" &&
        (value.stated_by.turn === undefined ||
          typeof value.stated_by.turn === "number"))) &&
    (value.listed === undefined || typeof value.listed === "boolean") &&
    (value.arc === undefined ||
      (isRecord(value.arc) &&
        typeof value.arc.name === "string" &&
        isOptionalString(value.arc.created) &&
        isOptionalString(value.arc.project))) &&
    Array.isArray(value.waits) &&
    value.waits.every((w) => typeof w === "number") &&
    isOptionalStringArray(value.from) &&
    isOptionalString(value.note) &&
    (value.stub === undefined ||
      (isRecord(value.stub) &&
        typeof value.stub.text === "string" &&
        typeof value.stub.brief === "string" &&
        isOptionalString(value.stub.brief_path) &&
        isOptionalString(value.stub.brief_title))) &&
    isOptionalString(value.group) &&
    typeof value.added === "string" &&
    typeof value.state === "string" &&
    CYCLE_ENTRY_STATES.has(value.state) &&
    (value.stages === undefined ||
      (Array.isArray(value.stages) && value.stages.every(isCycleStageWire))) &&
    isOptionalString(value.owner_id) &&
    isOptionalString(value.bound_session) &&
    isOptionalString(value.bound_callsign) &&
    (value.worked_by === undefined ||
      (Array.isArray(value.worked_by) && value.worked_by.every(isCycleWorkedByWire))) &&
    isOptionalString(value.listed_as) &&
    isOptionalString(value.adopted_from) &&
    isOptionalString(value.joined_as)
  );
}

function isCycleSourceWire(value: unknown): value is CycleSourceWire {
  return (
    isRecord(value) &&
    typeof value.session === "string" &&
    typeof value.turn === "number" &&
    isOptionalString(value.words)
  );
}

function isCycleEvidenceWire(value: unknown): value is CycleEvidenceWire {
  return (
    isRecord(value) &&
    typeof value.session === "string" &&
    (value.turn === undefined || typeof value.turn === "number")
  );
}

function isCycleSubjectWire(value: unknown): value is CycleSubjectWire {
  if (!isRecord(value)) return false;
  if (value.on === "sketch") return typeof value.letter === "string";
  if (value.on === "entry") return typeof value.n === "number";
  return value.on === "cycle";
}

function isCycleActWire(value: unknown): value is CycleActWire {
  return (
    isRecord(value) &&
    isOptionalString(value.id) &&
    typeof value.at === "string" &&
    typeof value.kind === "string" &&
    (value.subject === undefined || isCycleSubjectWire(value.subject)) &&
    typeof value.what === "string" &&
    isOptionalString(value.why) &&
    (value.evidence === undefined ||
      (Array.isArray(value.evidence) &&
        value.evidence.every(isCycleEvidenceWire)))
  );
}

function isCycleCorrectionWire(value: unknown): value is CycleCorrectionWire {
  return (
    isRecord(value) &&
    typeof value.kind === "string" &&
    isCycleSubjectWire(value.subject) &&
    typeof value.holds === "string" &&
    isOptionalString(value.at) &&
    isOptionalString(value.session) &&
    (value.turn === undefined || typeof value.turn === "number") &&
    isOptionalString(value.words)
  );
}

function isCycleStaleWire(value: unknown): value is CycleStaleWire {
  return (
    isRecord(value) &&
    typeof value.at === "string" &&
    Array.isArray(value.landed) &&
    value.landed.every((n) => typeof n === "number") &&
    Array.isArray(value.briefs) &&
    value.briefs.every((b) => typeof b === "string")
  );
}

function isCycleRejectedWire(value: unknown): value is CycleRejectedWire {
  return (
    isRecord(value) &&
    typeof value.change === "string" &&
    typeof value.how === "string" &&
    typeof value.reason === "string"
  );
}

function isCycleRunWire(value: unknown): value is CycleRunWire {
  return (
    isRecord(value) &&
    typeof value.at === "string" &&
    typeof value.outcome === "string" &&
    isOptionalString(value.error) &&
    (value.returned === undefined || typeof value.returned === "number") &&
    (value.applied === undefined || typeof value.applied === "number") &&
    (value.rejected === undefined ||
      (Array.isArray(value.rejected) &&
        value.rejected.every(isCycleRejectedWire)))
  );
}

function isCycleProposalWire(value: unknown): value is CycleProposalWire {
  return (
    isRecord(value) &&
    typeof value.reason === "string" &&
    isOptionalString(value.by) &&
    typeof value.at === "string"
  );
}

function isCycleConfirmationWire(value: unknown): value is CycleConfirmationWire {
  return isRecord(value) && typeof value.reason === "string" && typeof value.at === "string";
}

function isCycleSketchVersionWire(value: unknown): value is CycleSketchVersionWire {
  return (
    isRecord(value) &&
    typeof value.n === "number" &&
    typeof value.at === "string" &&
    typeof value.text === "string"
  );
}

export function isCycleSketchWire(value: unknown): value is CycleSketchWire {
  return (
    isRecord(value) &&
    typeof value.letter === "string" &&
    typeof value.id === "string" &&
    typeof value.added === "string" &&
    isOptionalString(value.text) &&
    isOptionalString(value.want) &&
    isOptionalString(value.brief_id) &&
    isOptionalString(value.dropped) &&
    (value.written === undefined ||
      value.written === "at-the-time" ||
      value.written === "afterwards") &&
    (value.sources === undefined ||
      (Array.isArray(value.sources) && value.sources.every(isCycleSourceWire))) &&
    isOptionalString(value.follows) &&
    (value.proposal === undefined || isCycleProposalWire(value.proposal)) &&
    (value.confirmed === undefined || isCycleConfirmationWire(value.confirmed)) &&
    (value.versions === undefined ||
      (Array.isArray(value.versions) && value.versions.every(isCycleSketchVersionWire)))
  );
}

export function isCycleWire(value: unknown): value is CycleWire {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.created === "string" &&
    typeof value.updated === "string" &&
    typeof value.project_dir === "string" &&
    isOptionalString(value.created_by) &&
    Array.isArray(value.entries) &&
    value.entries.every(isCycleEntryWire) &&
    (value.sketches === undefined ||
      (Array.isArray(value.sketches) &&
        value.sketches.every(isCycleSketchWire))) &&
    typeof value.landed === "number" &&
    (value.run_landed === undefined || typeof value.run_landed === "number") &&
    (value.run_total === undefined || typeof value.run_total === "number") &&
    (value.stubs === undefined || typeof value.stubs === "number") &&
    isOptionalNumber(value.questions) &&
    isOptionalNumber(value.checked) &&
    isOptionalNumber(value.items) &&
    isOptionalString(value.shelved) &&
    (value.acts === undefined ||
      (Array.isArray(value.acts) && value.acts.every(isCycleActWire))) &&
    (value.stale === undefined || isCycleStaleWire(value.stale)) &&
    (value.corrections === undefined ||
      (Array.isArray(value.corrections) &&
        value.corrections.every(isCycleCorrectionWire))) &&
    (value.last_run === undefined || isCycleRunWire(value.last_run))
  );
}

/** The account-global aggregate changeset snapshot (CHANGESET_ALL feed, 0x24). */
export interface WorkspacesChangesetSnapshot {
  /** One entry per open project, in registry-enumeration order. */
  projects: ProjectChangeset[];
  /**
   * True once any ledger statement in the serving tugcast has hit database
   * corruption. Claims must render as *unavailable*, never as an empty
   * "no session claims these" result. Optional for frames from older
   * tugcasts.
   */
  ledger_degraded?: boolean;
}

export function isProjectChangeset(value: unknown): value is ProjectChangeset {
  return (
    isRecord(value) &&
    typeof value.project_dir === "string" &&
    typeof value.display_name === "string" &&
    typeof value.no_repo === "boolean" &&
    isOptionalChangesetDraft(value.unattributed_draft) &&
    (value.document_arcs === undefined ||
      (Array.isArray(value.document_arcs) &&
        value.document_arcs.every(isDocumentArcEntry))) &&
    (value.cycles === undefined ||
      (Array.isArray(value.cycles) && value.cycles.every(isCycleWire))) &&
    (value.spikes === undefined ||
      (Array.isArray(value.spikes) && value.spikes.every(isSpikeWire))) &&
    (value.checklists === undefined ||
      (Array.isArray(value.checklists) &&
        value.checklists.every(isChecklistWire))) &&
    isChangesetSnapshot(value)
  );
}

export function isWorkspacesChangesetSnapshot(
  value: unknown,
): value is WorkspacesChangesetSnapshot {
  return (
    isRecord(value) &&
    Array.isArray(value.projects) &&
    value.projects.every(isProjectChangeset)
  );
}
