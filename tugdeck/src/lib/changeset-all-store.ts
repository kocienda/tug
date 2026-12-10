/**
 * Account-global changeset store — the aggregate CHANGESET_ALL feed (0x24)
 * as app-level external state.
 *
 * Modeled on `UsageStore` / `DigestStore`: an app-level singleton holding a
 * `FeedStore` over CHANGESET_ALL with **no workspace filter**. The aggregate
 * frame carries every open project at once (server-composed over the
 * `WorkspaceRegistry` entries), so there is nothing to filter and it must not
 * go through `useCardData` → `useCardWorkspaceKey`: a `FeedStore` holds one
 * value per feed id, so per-workspace filtering would collapse the aggregate
 * to a single project.
 *
 * Consumed via {@link useChangesetAll}; attached once at app boot with
 * {@link attachChangesetAllStore}. Returns the idle (empty) snapshot when no
 * store is attached (gallery / fixtures).
 *
 * Laws: [L02] external state enters React through useSyncExternalStore only.
 *
 * @module lib/changeset-all-store
 */

import { Subscribable } from "./subscribable";
import { useMemo } from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";

import type { TugConnection } from "../connection";
import { FeedId } from "../protocol";
import { FeedStore } from "./feed-store";
import { sessionLineStore } from "./session-line-store";
import {
  isWorkspacesChangesetSnapshot,
  type ChangesetFile,
  type ProjectChangeset,
  type SessionChangesetEntry,
  type WorkspacesChangesetSnapshot,
} from "./changeset-types";

/** The empty aggregate — no open projects yet. Frozen and shared. */
const IDLE_SNAPSHOT: WorkspacesChangesetSnapshot = Object.freeze({
  projects: [] as ProjectChangeset[],
});

/**
 * A claim sent and not yet reflected by the feed. While it stands, its paths
 * are drawn in the claimant's entry rather than in the unattributed or
 * orphaned bucket, so a claim moves the rows the moment it is pressed instead
 * of after the server's whole recompose.
 */
export interface PendingClaim {
  /** The workspace the claim was sent for — the reply's `project_dir`. */
  workspaceKey: string;
  /** The id the claim was sent under; its line finds a rotated entry. */
  ownerId: string;
  /** The repo-relative paths still waiting for the feed to move them. */
  paths: readonly string[];
  /** True once the server answered ok: the next frame is the truth. */
  replied: boolean;
  /** When the claim was sent, epoch ms — the moved rows' `last_touched`. */
  at: number;
}

/**
 * Draw `pending` claims over the feed's snapshot: each claimed path leaves the
 * unattributed and orphaned buckets and joins its claimant's entry, as the
 * server's next frame will draw it. A project whose claimant has no entry yet
 * is left as the feed drew it, since there is no row to move the files into.
 * Returns `data` itself when nothing changes. Exported for unit tests.
 */
export function applyPendingClaims(
  data: WorkspacesChangesetSnapshot,
  pending: readonly PendingClaim[],
  lineOf: (sessionId: string) => string | null = (id) => sessionLineStore.lineOf(id),
): WorkspacesChangesetSnapshot {
  if (pending.length === 0) return data;
  let changed = false;
  const projects = data.projects.map((project) => {
    const claims = pending.filter((p) => p.workspaceKey === project.workspace_key);
    if (claims.length === 0) return project;
    let next = project;
    for (const claim of claims) next = moveClaimed(next, claim, lineOf);
    if (next !== project) changed = true;
    return next;
  });
  return changed ? { ...data, projects } : data;
}

function moveClaimed(
  project: ProjectChangeset,
  claim: PendingClaim,
  lineOf: (sessionId: string) => string | null,
): ProjectChangeset {
  const line = lineOf(claim.ownerId);
  // Exact id first, then the line — the same match the card's own entry uses.
  let index = project.changesets.findIndex(
    (c) => c.kind === "session" && c.owner_id === claim.ownerId,
  );
  if (index < 0 && line !== null) {
    index = project.changesets.findIndex((c) => c.kind === "session" && c.line_id === line);
  }
  if (index < 0) return project;
  const entry = project.changesets[index] as SessionChangesetEntry;
  const wanted = new Set(claim.paths);
  const held = new Set(entry.files.map((f) => f.path));
  const moved: ChangesetFile[] = [];
  const take = (path: string, git_status: string): void => {
    if (held.has(path)) return;
    held.add(path);
    moved.push({
      path,
      git_status,
      op: "claimed",
      origin: "claim",
      shared: false,
      last_touched: claim.at,
    });
  };
  const unattributed = project.unattributed.filter((f) => {
    if (!wanted.has(f.path)) return true;
    take(f.path, f.git_status);
    return false;
  });
  const orphanedIn = project.orphaned ?? [];
  const orphaned = orphanedIn.filter((f) => {
    if (!wanted.has(f.path)) return true;
    take(f.path, f.git_status);
    return false;
  });
  if (unattributed.length === project.unattributed.length && orphaned.length === orphanedIn.length) {
    return project;
  }
  const files = [...entry.files, ...moved].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
  const changesets = project.changesets.slice();
  changesets[index] = { ...entry, files };
  return { ...project, changesets, unattributed, orphaned };
}

export class ChangesetAllStore extends Subscribable {
  /** What the feed last said — the server's truth, with no claim drawn over it. */
  private _feedSnapshot: WorkspacesChangesetSnapshot = IDLE_SNAPSHOT;
  /** The feed's truth with every pending claim drawn over it. */
  private _snapshot: WorkspacesChangesetSnapshot = IDLE_SNAPSHOT;
  private _pending: PendingClaim[] = [];
  private readonly _feedStore: FeedStore;
  private readonly _unsubscribeFeed: () => void;
  private _lastPayloadRef: unknown = undefined;

  constructor(connection: TugConnection) {
    super();
    // CHANGESET_ALL carries no workspace_key scoping — account-global,
    // intentionally unfiltered.
    this._feedStore = new FeedStore(connection, [FeedId.CHANGESET_ALL]);
    this._unsubscribeFeed = this._feedStore.subscribe(() => this._onFeedUpdate());
    // Pull whatever the FeedStore already holds. CHANGESET_ALL is a
    // deliver-on-connect snapshot feed, so its retained frame can be
    // replayed into the FeedStore *during* the `new FeedStore(...)` call
    // above — before this `subscribe` was in place. That notification is
    // then lost, and because the aggregate is diff-suppressed no further
    // frame arrives to re-trigger it. This initial drain adopts the cached
    // value so the store isn't stuck on the idle snapshot.
    this._onFeedUpdate();
  }

  private _onFeedUpdate(): void {
    const payload = this._feedStore.getSnapshot().get(FeedId.CHANGESET_ALL);
    if (payload === this._lastPayloadRef) return;
    this._lastPayloadRef = payload;
    if (!isWorkspacesChangesetSnapshot(payload)) return;
    this._feedSnapshot = payload;
    this._settleAgainstFeed();
    this._redraw();
  }

  /**
   * A frame is the server's word on every path it lists. A claimed path the
   * frame no longer has in either claimable bucket has moved (or gone clean),
   * so it needs drawing no longer; a claim the server already answered is
   * settled outright by the first frame after the answer, which is the
   * recompose that answer fired.
   */
  private _settleAgainstFeed(): void {
    if (this._pending.length === 0) return;
    const next: PendingClaim[] = [];
    for (const claim of this._pending) {
      if (claim.replied) continue;
      const project = this._feedSnapshot.projects.find(
        (p) => p.workspace_key === claim.workspaceKey,
      );
      if (project === undefined) {
        next.push(claim);
        continue;
      }
      const claimable = new Set([
        ...project.unattributed.map((f) => f.path),
        ...(project.orphaned ?? []).map((f) => f.path),
      ]);
      const paths = claim.paths.filter((path) => claimable.has(path));
      if (paths.length > 0) next.push({ ...claim, paths });
    }
    this._pending = next;
  }

  private _redraw(): void {
    this._snapshot = applyPendingClaims(this._feedSnapshot, this._pending);
    this.notify();
  }

  /**
   * Draw a claim at once, before the server has answered it. Called by the
   * card that sends the claim, beside the send.
   */
  claimPending(workspaceKey: string, ownerId: string, paths: readonly string[]): void {
    if (paths.length === 0) return;
    this._pending = [
      ...this._pending,
      { workspaceKey, ownerId, paths: [...paths], replied: false, at: Date.now() },
    ];
    this._redraw();
  }

  /**
   * The server answered the oldest outstanding claim for `workspaceKey`. A
   * refusal, or an ok that claimed nothing, takes the drawing down now; an ok
   * that claimed files leaves it standing until the frame its recompose sends.
   */
  settleClaim(workspaceKey: string, outcome: "ok" | "err", claimed: number): void {
    const index = this._pending.findIndex(
      (p) => p.workspaceKey === workspaceKey && !p.replied,
    );
    if (index < 0) return;
    const next = this._pending.slice();
    if (outcome === "err" || claimed === 0) {
      next.splice(index, 1);
    } else {
      next[index] = { ...next[index], replied: true };
    }
    this._pending = next;
    this._redraw();
  }

  /** True while a claim for `workspaceKey` is drawn ahead of the feed. */
  hasPendingClaim(workspaceKey: string): boolean {
    return this._pending.some((p) => p.workspaceKey === workspaceKey);
  }

  /** The feed's own snapshot, with no pending claim drawn over it. */
  getFeedSnapshot = (): WorkspacesChangesetSnapshot => this._feedSnapshot;

  dispose(): void {
    this._unsubscribeFeed();
    this._feedStore.dispose();
    this.clearListeners();
  }

  getSnapshot = (): WorkspacesChangesetSnapshot => this._snapshot;
}

// ---------------------------------------------------------------------------
// Singleton + hook
// ---------------------------------------------------------------------------

let _activeStore: ChangesetAllStore | null = null;

/** Who is waiting for the store to be attached. */
const _attachWaiters = new Set<() => void>();

export function attachChangesetAllStore(conn: TugConnection): ChangesetAllStore {
  if (_activeStore !== null) return _activeStore;
  _activeStore = new ChangesetAllStore(conn);
  const waiters = [..._attachWaiters];
  _attachWaiters.clear();
  for (const waiter of waiters) waiter();
  return _activeStore;
}

export function getChangesetAllStore(): ChangesetAllStore | null {
  return _activeStore;
}

/**
 * Call `waiter` once, when the store is attached: at once when it already
 * is. For a reader mounted before app boot attached it, which would
 * otherwise never hear from it. Returns a release that cancels the wait.
 */
export function whenChangesetAllStoreAttached(waiter: () => void): () => void {
  if (_activeStore !== null) {
    waiter();
    return () => {};
  }
  _attachWaiters.add(waiter);
  return () => {
    _attachWaiters.delete(waiter);
  };
}

/** Test-only: detach the singleton between cases. */
export function _resetChangesetAllStoreForTest(): void {
  _activeStore?.dispose();
  _activeStore = null;
  _attachWaiters.clear();
}

/**
 * React hook: the account-global aggregate changeset snapshot. Returns the
 * idle (empty) snapshot when no store is attached.
 */
export function useChangesetAll(): WorkspacesChangesetSnapshot {
  return useSyncExternalStore(
    (listener) => {
      const store = _activeStore;
      if (store === null) return () => {};
      return store.subscribe(listener);
    },
    () => _activeStore?.getSnapshot() ?? IDLE_SNAPSHOT,
    () => IDLE_SNAPSHOT,
  );
}

/** The current branch for a project dir in the aggregate, or null if unknown. */
export function branchForProject(
  data: WorkspacesChangesetSnapshot,
  projectDir: string | null,
): string | null {
  if (projectDir === null) return null;
  const project = data.projects.find((p) => p.project_dir === projectDir);
  const branch = project?.branch ?? "";
  return branch.length > 0 ? branch : null;
}

/**
 * React hook: the current branch for a project dir, read from the aggregate
 * ([L02]). Memoized to the branch string so a consumer re-renders only when
 * the branch actually changes.
 */
export function useSessionBranch(projectDir: string | null): string | null {
  const data = useChangesetAll();
  return useMemo(() => branchForProject(data, projectDir), [data, projectDir]);
}

/**
 * One arc's plan review state in the aggregate, or null when there is nothing
 * to say — no project, no arc, no plan, or a plan the server could not read.
 *
 * The arc is matched on its **owner key**, never on its name: a stale binding
 * to a dead incarnation of a reused name must not paint the wrong arc's mark.
 * This is the same rule the shade lane's `orderArcLane` states for choosing
 * its fronted row.
 */
export function arcReviewForProject(
  data: WorkspacesChangesetSnapshot,
  projectDir: string | null,
  arcOwnerId: string | null,
): string | null {
  if (projectDir === null || arcOwnerId === null) return null;
  const project = data.projects.find((p) => p.project_dir === projectDir);
  const arc = project?.changesets.find(
    (entry) => entry.kind === "arc" && entry.owner_id === arcOwnerId,
  );
  if (arc === undefined || arc.kind !== "arc") return null;
  return arc.review ?? null;
}

/**
 * React hook: a bound arc's plan review state, read from the account-global
 * aggregate ([L02]) rather than threaded down as a prop. Memoized to the state
 * string, so a consumer repaints only when the state itself moves.
 */
export function useArcReviewState(
  projectDir: string | null,
  arcOwnerId: string | null,
): string | null {
  const data = useChangesetAll();
  return useMemo(
    () => arcReviewForProject(data, projectDir, arcOwnerId),
    [data, projectDir, arcOwnerId],
  );
}
