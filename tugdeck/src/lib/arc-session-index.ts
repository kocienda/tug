/**
 * arc-session-index — "what arc is this session on?", keyed by session.
 *
 * Two reads answered an arc question before this one and neither fits an
 * identity surface. `cardSessionBindingStore.getBinding(cardId)?.arc` is
 * keyed by *card*; `ArcChangesetEntry.bound_session` is keyed by *arc*. A
 * session atom, a Overview citation, or a Cards card row holds a session id and
 * nothing else, so it needs the inverse: session → arc.
 *
 * The inverse is derived, never stored ([D138]). The account-global
 * `CHANGESET_ALL` aggregate already carries every arc and the session bound
 * to it, so this module projects that snapshot into a map on read and
 * memoizes the result on snapshot identity — one build per snapshot, shared
 * by every reader. A bind or unbind moves the aggregate, the map rebuilds,
 * and every surface repaints at once.
 *
 * Both of the aggregate's arc lists are projected. A card can be bound to a
 * arc before its branch exists — the brief/devise/review half of an arc's
 * life — and a session whose binding only appeared once a worktree did would
 * have no arc to show for the half it spent planning.
 *
 * And each fact is filed under two keys, the bound segment and that segment's
 * line, because the caller's id is a segment of a conversation rather than the
 * conversation — see {@link buildArcSessionIndex} and {@link arcForSession}.
 */

import { useMemo } from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";

import { getChangesetAllStore, useChangesetAll } from "./changeset-all-store";
import {
  cardSessionBindingStore,
  seatedSegmentForSession,
} from "./card-session-binding-store";
import type {
  ArcRunState,
  ArcDocuments,
  ArcRestampWire,
  ArcStep,
  ArcTimeline,
  WorkspacesChangesetSnapshot,
} from "./changeset-types";
import { documentArcTrackModel } from "./document-arc-entry";
import {
  type ArcBranchFacts,
  arcBranchFacts,
} from "./arc-meta-facts";
import { sessionLineStore } from "./session-line-store";
import {
  type ArcTrackModel,
  arcIsRunning,
  arcTrackModelFromEntry,
} from "./arc-track-model";

/** What one session's arc binding looks like to an identity surface. */
export interface ArcSessionFact {
  /** The arc's owner key — unique per incarnation of a reused name. */
  readonly ownerId: string;
  /** The arc's display name. */
  readonly name: string;
  /** Derived lifecycle stage, or null from a sender that sends none. */
  readonly stage: string | null;
  /** The run driving this arc, or null when none is — which is every arc
   *  somebody started by hand. Beside {@link stage}, never folded into it. */
  readonly arc: ArcRunState | null;
  /** `reviewed` | `stale` | `never-reviewed`, or null when unknown / no plan. */
  readonly review: string | null;
  /** Whether the plan is a task list the arc wrote for itself rather than a
   *  devised document — what keeps {@link review} from painting on an arc
   *  that was never going to be reviewed. */
  readonly taskList: boolean;
  /** The owning project's directory (`project_dir` from the snapshot). */
  readonly projectDir: string;
  /** The key the project's verb traffic is addressed by (`workspace_key`). */
  readonly workspaceKey: string;
  /** The step being worked, or null when the sender declared no counters.
   *  Plan-absolute — what the ring draws its segments from. */
  readonly stepCurrent: number | null;
  /** How many steps the plan holds, or null when none was declared. */
  readonly stepTotal: number | null;
  /** Position within the *declared run* — the selection somebody asked for,
   *  which is what the numerals count. Null when no run was declared. */
  readonly runPosition: number | null;
  /** That selection's length, or null when no run was declared. */
  readonly runLength: number | null;
  /** What the current step *is* — the latest declaration's title, or null. */
  readonly stepTitle: string | null;
  /** Whether the arc drives a plan at all — what makes a missing step loud. */
  readonly hasPlan: boolean;
  /**
   * The arc's track model — the strip, the phase word, the fraction — built
   * here so every surface that finds an arc by session draws the same one.
   *
   * It is derived here and not by the consumer because the two arc lists do
   * not answer the same way, and only this module knows which list a fact
   * came from. A branched arc carries per-row `steps`, so
   * {@link arcTrackModelFromEntry} reads it whole; a documents-only arc
   * carries counters instead, and {@link documentArcTrackModel} is what
   * reads those. A consumer handed the raw shapes could not tell which to
   * call, and the wrong one draws an arc mid-plan as bare stage cells.
   *
   * Memoized with the index, so it is built once per snapshot beat and is
   * reference-stable for every reader between beats.
   */
  readonly track: ArcTrackModel;
  /** The arc's documents — what a transport control reads to know what a
   *  press would open. */
  readonly documents: ArcDocuments | undefined;
  /** The session mated to this arc. Present by construction: an unbound arc
   *  never enters this index. Spelled out so a consumer needs no entry. */
  readonly boundSession: string;
  /**
   * The plan's rows, as a ledger with titles — empty when there are none to
   * show, which includes every documents-only arc: its progress is on the
   * wire as counters, and the titles are not on the wire at all. A surface
   * rendering this list renders what the sender sent, never a title nobody
   * wrote.
   */
  readonly steps: readonly ArcStep[];
  /** The arc's stages and steps in time, or null when the sender sent none —
   *  which is every documents-only arc, since the log's windows ride only a
   *  branched entry. What the TIME popup reads an arc card's turns against. */
  readonly timeline: ArcTimeline | null;
  /** Whether a join message is drafted for the arc — what a Join from a row
   *  would land. Always false for an arc that is documents alone. */
  readonly hasDraft: boolean;
  /** The arc's standing against its base, or null for an arc that is
   *  documents alone — what the verb row's Replay and Diff read. */
  readonly branch: ArcBranchFacts | null;
  /** The engine's re-audit on the arc — the run going on, its wait, or the
   *  run that last ended — or null when it has nothing to say. What the
   *  card's re-audit block reads live. Always null for an arc that is
   *  documents alone: the engine re-audits only a branched arc. */
  readonly restamp: ArcRestampWire | null;
  /** The checks the last verify left red at the arc's head, sent only while
   *  the arc is stopped on its question — what the asking card's line toward
   *  the join counts. Empty for every other arc, and always for one that is
   *  documents alone. */
  readonly redChecks: readonly string[];
}

/**
 * Build the session → arc map from a snapshot. Pure; exported for tests.
 *
 * A session is bound to at most one arc, so the first arc claiming a session
 * wins. "First" is snapshot order — projects in the order the aggregate lists
 * them, entries in the order the project lists them — which makes the tie
 * deterministic rather than merely arbitrary.
 *
 * **Each fact is filed twice: under its bound segment, and under that
 * segment's line** ([B02]). The segment key is the exact answer and stays the
 * first one tried; the line key is what answers for a *sibling* segment of the
 * same conversation — the address a rotation left behind, which is exactly the
 * id a reconnected card carries. The aggregate names only the segment, so the
 * line comes from `lineOf`, which the deck durably holds from the row push and
 * the spawn ack rather than from a memory-only seat.
 *
 * Still pure: the lookup is a parameter, defaulted to the store every caller
 * but a test passes.
 */
export function buildArcSessionIndex(
  snapshot: WorkspacesChangesetSnapshot,
  lineOf: (sessionId: string) => string | null = sessionLineStore.lineOf,
): ReadonlyMap<string, ArcSessionFact> {
  const index = new Map<string, ArcSessionFact>();
  // First claim wins on both keys, so a second arc naming the same session —
  // or a second session of the same line — never displaces the first.
  const claim = (boundSession: string, fact: ArcSessionFact): void => {
    if (!index.has(boundSession)) index.set(boundSession, fact);
    const line = lineOf(boundSession);
    if (line !== null && line !== boundSession && !index.has(line)) {
      index.set(line, fact);
    }
  };
  for (const project of snapshot.projects) {
    for (const entry of project.changesets) {
      if (entry.kind !== "arc") continue;
      const boundSession = entry.bound_session;
      if (boundSession === undefined) continue;
      const fact: ArcSessionFact = {
        ownerId: entry.owner_id,
        name: entry.display_name,
        stage: entry.stage ?? null,
        arc: entry.arc ?? null,
        review: entry.review ?? null,
        taskList: entry.task_list ?? false,
        projectDir: project.project_dir,
        workspaceKey: project.workspace_key,
        stepCurrent: entry.step_current ?? null,
        stepTotal: entry.step_total ?? null,
        runPosition: entry.run_position ?? null,
        runLength: entry.run_length ?? null,
        stepTitle: entry.step_title ?? null,
        hasPlan: entry.documents?.plan !== undefined,
        track: arcTrackModelFromEntry(entry),
        documents: entry.documents,
        boundSession,
        steps: entry.steps ?? [],
        timeline: entry.timeline ?? null,
        hasDraft: entry.draft !== undefined,
        branch: arcBranchFacts(entry),
        restamp: entry.restamp ?? null,
        redChecks: entry.red_checks ?? [],
      };
      claim(boundSession, fact);
    }
    // The documents-only arcs of the same project, after its live entries so
    // the first-claim rule keeps the live reading for a session that somehow
    // appears on both. `stepTotal` is the one counter a branchless arc really
    // has; the run counters are positions within a declared run, which it has
    // none of.
    //
    // Nothing here adapts the arc into an `ArcChangesetEntry` shape. It used
    // to, and that adapter is why this index once handed every consumer a
    // branch entry with the counters filed off — see `track`.
    for (const arc of project.document_arcs ?? []) {
      const boundSession = arc.bound_session;
      if (boundSession === undefined) continue;
      const fact: ArcSessionFact = {
        ownerId: arc.owner_id,
        name: arc.display_name,
        stage: null,
        arc: arc.arc ?? null,
        review: arc.review ?? null,
        taskList: arc.task_list ?? false,
        projectDir: project.project_dir,
        workspaceKey: project.workspace_key,
        stepCurrent: null,
        stepTotal: arc.step_total,
        runPosition: null,
        runLength: null,
        stepTitle: null,
        hasPlan: arc.documents.plan !== undefined,
        // The counters' own builder, never the adapted entry's — see `track`.
        track: documentArcTrackModel(arc),
        documents: arc.documents,
        boundSession,
        steps: [],
        timeline: null,
        hasDraft: false,
        branch: null,
        restamp: null,
        redChecks: [],
      };
      claim(boundSession, fact);
    }
  }
  return index;
}

/**
 * The memoized map for a snapshot. Snapshot identity is the cache key, so the
 * projection runs once per aggregate beat no matter how many atoms read it,
 * and the returned map is reference-stable for the snapshot's whole life.
 *
 * The line store's version rides beside it, because the line keys are built
 * from that store and it moves on its own beat: a segment-to-line pair
 * arriving after the projection ran would otherwise leave the line key missing
 * from a map nothing ever rebuilds. The version is monotonic and bumps only on
 * a real write, so a quiet store costs the same one build it always did.
 */
const _cache = new WeakMap<
  WorkspacesChangesetSnapshot,
  { readonly version: number; readonly map: ReadonlyMap<string, ArcSessionFact> }
>();

export function arcSessionIndex(
  snapshot: WorkspacesChangesetSnapshot,
): ReadonlyMap<string, ArcSessionFact> {
  const version = sessionLineStore.getVersion();
  const hit = _cache.get(snapshot);
  if (hit !== undefined && hit.version === version) return hit.map;
  const built = buildArcSessionIndex(snapshot);
  _cache.set(snapshot, { version, map: built });
  return built;
}

/**
 * The arc a session is working on, or null.
 *
 * **Asked of the segment, answered for the line** ([P01]/[P02]). The
 * aggregate's `bound_session` names whichever segment holds the binding right
 * now, and the Wheel moves that forward every time it rotates a stage
 * (`seat_line_binding`) — while the caller is holding whatever segment id it
 * was minted with: a card's spawn address, a citation's cited id, a telemetry
 * row's own. A direct lookup answers those two ids only while they happen to
 * be the same string, which is to say until the first rotation. So a miss
 * walks segment → card → the card's announced seat and asks again, which is
 * `cardIdForSession`'s walk followed by the seat that walk's card wears.
 *
 * That the incident blanked the masthead sigil and the Z2 ARC cell together
 * is this one lookup failing twice: both are `useArcForSession` over an id the
 * rotation had left behind ([D167]).
 *
 * **Three doors, and the third is the line** ([B02]). Address, then the card's
 * announced seat, then the caller's own line — which the index is keyed by as
 * well as by the segment. With the seat restored on every spawn ack the third
 * door should never be reached; it is there for the failure this arc is about,
 * a seat frame that was lost and a card left keyed to a retired segment. The
 * seat walk is not replaced by it: a seat is what the server *said*, and a
 * line is what the deck can *derive*, so the said answer stays first.
 */
export function arcForSession(
  snapshot: WorkspacesChangesetSnapshot,
  sessionId: string | null,
): ArcSessionFact | null {
  if (sessionId === null || sessionId.length === 0) return null;
  const index = arcSessionIndex(snapshot);
  const direct = index.get(sessionId);
  if (direct !== undefined) return direct;
  const seated = seatedSegmentForSession(sessionId);
  if (seated !== sessionId) {
    const bySeat = index.get(seated);
    if (bySeat !== undefined) return bySeat;
  }
  const line = sessionLineStore.lineOf(sessionId);
  if (line !== null && line !== sessionId) return index.get(line) ?? null;
  return null;
}

/**
 * The same answer as a **snapshot, with no subscription** — for the callers
 * that have no render to subscribe from.
 *
 * There is one, and it is the composer's session chip: a Canvas bake inside an
 * `<img>`, which can neither subscribe nor cascade ([P14]), and which reaches
 * a fresh answer through the editor's widget regeneration exactly as a rename
 * does. Every React surface uses {@link useArcForSession} instead — this one
 * hands back a value that will not move on its own.
 *
 * Null before the aggregate store is attached, which is the honest answer: no
 * feed has said anything about any arc yet.
 */
export function arcForSessionNow(sessionId: string | null): ArcSessionFact | null {
  const store = getChangesetAllStore();
  if (store === null) return null;
  return arcForSession(store.getSnapshot(), sessionId);
}

/** The name of the arc running on a session, or `null` when none is: a stopped
 *  or finished arc holds nothing, and neither does one no run drives. */
export function runningArcName(fact: ArcSessionFact | null): string | null {
  return fact !== null && arcIsRunning(fact.arc) ? fact.name : null;
}

/**
 * React hook: the arc a session is working on, read from the account-global
 * aggregate ([L02]). The fact is reference-stable across beats that do not
 * touch this session's arc, so a subscriber repaints only when its own
 * binding moves.
 */
export function useArcForSession(
  sessionId: string | null,
): ArcSessionFact | null {
  const data = useChangesetAll();
  // The seat walk above reads the binding store, so this subscribes to it as
  // well as to the aggregate ([L02]). The two usually move in one beat — a seat
  // bumps `CHANGESET_ALL` and announces itself in the same breath — but
  // "usually" is not an ordering, and a surface that repainted only on the
  // aggregate would hold the pre-rotation answer until something unrelated
  // moved it.
  const seats = useSyncExternalStore(
    cardSessionBindingStore.subscribe,
    cardSessionBindingStore.getSnapshot,
  );
  // And the line store, for the same reason and by the same shape: the index's
  // line keys are built from it, and a pair landing after an aggregate beat
  // moves the answer with nothing else to notice.
  const lines = useSyncExternalStore(
    sessionLineStore.subscribe,
    sessionLineStore.getVersion,
  );
  return useMemo(
    () => arcForSession(data, sessionId),
    // `seats` and `lines` are change tokens, not values this derivation reads
    // — they are in the dependency list precisely so a seat move or a new
    // segment-to-line pair re-runs the walk. The binding store hands back a
    // fresh Map on every write and the line store a bumped counter, so
    // identity is the signal in both.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `seats` and `lines` are the invalidation keys named above
    [data, sessionId, seats, lines],
  );
}
