/**
 * SessionLedgerStore — tugdeck-side cache for the tugcast session ledger.
 *
 * Backs the picker's session list view. Cached by raw user-typed
 * `projectDir` — the server matches the request against the ledger's
 * `project_dir` column (no client-side canonicalization needed). Sources:
 *
 * 1. **Initial load** — first time `getSnapshot(projectDir)` is called for
 *    a path, the store dispatches a `list_sessions` CONTROL request and
 *    returns `{ status: "pending", rows: [] }`. The server's
 *    `list_sessions_ok` ack settles the entry to `{ status: "ready", rows }`.
 *
 * 2. **Live updates** — the supervisor broadcasts `session_updated` push
 *    frames after every successful ledger write. The store patches the
 *    matching row in place (or removes it on `removed: true`), re-sorts by
 *    `last_used_at DESC`, and emits a listener tick.
 *
 * 3. **Connection bounce** — `connectionDidReconnect` invalidates every
 *    cached entry back to `idle`; the next `getSnapshot` for each workspace
 *    re-issues `list_sessions`. This catches any push the server emitted
 *    while the wire was down.
 *
 * 4. **Picker-open refresh** — `refresh(projectDir)` re-issues
 *    `list_sessions` for an already-settled path without dropping the
 *    cached rows (stale-while-revalidate). Terminal sessions and other
 *    out-of-band JSONL writers never emit `session_updated`, so the
 *    picker re-validates every time it opens.
 *
 * **Laws:** [L02] Picker reads enter React via `useSyncExternalStore` only.
 * The hook `useSessionLedger(workspaceKey)` wraps that contract.
 *
 * @module lib/session-ledger-store
 */

import { useMemo } from "react";

import { createSubscribable, Subscribable } from "@/lib/subscribable";
import { useSyncExternalStore } from "@/lib/gesture-scope";

import type { TugConnection } from "../connection";
import type { SessionRow } from "../protocol";
import {
  encodeTrashSession,
  encodeListSessions,
} from "../protocol";
import {
  subscribeToTrashSessionErr,
  subscribeToTrashSessionOk,
  subscribeToListSessionsErr,
  subscribeToListSessionsOk,
  subscribeToListSessionsProgress,
  subscribeToSessionUpdated,
} from "./session-ledger-events";
import { getConnectionLifecycle } from "./connection-lifecycle";
import { tugDevLogStore } from "./tug-dev-log-store/tug-dev-log-store";

/**
 * A session that holds nothing: no turns, no recorded user prompt, and no
 * title. Claude writes a transcript for every launch, so a session abandoned
 * before its first prompt has nothing to resume into. The host drops these
 * from `list_sessions`; this mirrors the rule for the `session_updated` push
 * path, which would otherwise insert a just-spawned empty row into the list.
 */
export function isEmptySessionRow(row: SessionRow): boolean {
  const blank = (s: string | null): boolean => (s ?? "").trim().length === 0;
  return (
    row.turn_count === 0 && blank(row.last_user_prompt) && blank(row.name)
  );
}

export type WorkspaceLoadStatus = "idle" | "pending" | "ready" | "error";

export interface WorkspaceSnapshot {
  status: WorkspaceLoadStatus;
  rows: readonly SessionRow[];
  error?: { reason: string };
  /**
   * Whether `projectDir` is an existing directory on the tugcast host,
   * from `list_sessions_ok.dir_exists`. `undefined` until the first
   * settle. The picker reads it to disable Open before a doomed
   * `spawn_session` is sent.
   */
  dirExists?: boolean;
  /**
   * `true` while the host is still scanning on-disk JSONLs for external
   * (terminal-created) sessions — the phase-1 `list_sessions_ok` carries
   * the ledger rows immediately with `scanning: true`, then a phase-2
   * emit replaces this snapshot with the full union and `scanning: false`.
   * The picker shows a "scanning terminal sessions…" indicator while
   * `true` so a large project dir's multi-second scan reads as progress,
   * never a freeze. `false` once settled.
   */
  scanning?: boolean;
  /**
   * Determinate scan progress: `parsed` of `total` JSONLs streamed so
   * far, from the host's throttled `list_sessions_progress` ticks.
   * Present only while `scanning` and only when the scan actually had
   * files to parse (a warm pure-hit scan emits no ticks); cleared by
   * the phase-2 settle.
   */
  scanProgress?: { parsed: number; total: number };
}

const EMPTY_ROWS: readonly SessionRow[] = Object.freeze([]);
const IDLE_SNAPSHOT: WorkspaceSnapshot = Object.freeze({
  status: "idle",
  rows: EMPTY_ROWS,
});

/** Stable no-op subscribe for a ledger read whose answer cannot change. */
const NOOP_SUBSCRIBE = (): (() => void) => () => {};
const PENDING_SNAPSHOT: WorkspaceSnapshot = Object.freeze({
  status: "pending",
  rows: EMPTY_ROWS,
});

type TrashSessionResult = { ok: true } | { error: { reason: string } };

/**
 * Per-session-id index entry. Tracks which `projectDir` cache currently
 * holds the row so a `session_updated` push can locate the cached entry
 * without scanning every workspace. Used during patch + remove paths.
 */
interface RowLocation {
  projectDir: string;
}

/**
 * How many paced listings may be on the wire at once. A folder projects live
 * in can hold a hundred repositories, and each listing scans a directory of
 * transcripts on the host.
 */
export const PACED_LISTINGS = 4;

/** Whether a listing has been asked for and has not finished arriving. */
export function listingInFlight(snapshot: WorkspaceSnapshot | undefined): boolean {
  return snapshot?.status === "pending" || snapshot?.scanning === true;
}

export class SessionLedgerStore extends Subscribable {
  private readonly conn: TugConnection;
  private readonly snapshots = new Map<string, WorkspaceSnapshot>();
  /** Reverse index from session_id → workspace, kept in lockstep with snapshots. */
  private readonly rowLocations = new Map<string, RowLocation>();
  /**
   * Rows the LIST deliberately does not carry — a just-spawned session's
   * ({@link isEmptySessionRow}).
   *
   * Dropping them from the list is the picker's rule and it stays: nobody
   * should be offered an abandoned empty session to resume into. But the
   * drop threw away the only record the deck ever gets of WHEN a fresh
   * session was made — the spawn-time `session_updated` push carries the
   * full row, `created_at` and all, and the card's other source (the
   * replay anchor) reads the first turn's timestamp out of a JSONL that a
   * zero-turn session has not written. So the row is kept here instead of
   * discarded, and a surface that holds a session id and asks about THAT
   * session ({@link findRow}) is answered. A browse still sees nothing.
   */
  private readonly detachedRows = new Map<string, SessionRow>();

  /**
   * Fields a test seeded over a session's row ({@link seedRow}), applied to
   * every push and listing for that session from then on. Empty in the
   * product: only the test surface writes it, for a stub-bound card whose
   * session has no engine transcript and so no turn count of its own.
   */
  private readonly seededFields = new Map<string, Partial<SessionRow>>();

  /** Resolves attached to in-flight `trash_session` calls, keyed by id. */
  private readonly pendingTrash = new Map<string, (r: TrashSessionResult) => void>();

  private readonly disposers: Array<() => void> = [];

  constructor(conn: TugConnection) {
    super();
    this.conn = conn;
    this.installSubscriptions();
  }

  /**
   * Free every subscription this store holds. Tests call this to keep the
   * pub/sub bus clean between cases; production discards the store at
   * process shutdown so this is rarely exercised.
   */
  dispose(): void {
    for (const fn of this.disposers) fn();
    this.disposers.length = 0;
    this.clearListeners();
  }

  /**
   * Return the cached snapshot for `projectDir`. The first call for a
   * path triggers a CONTROL `list_sessions` request and returns
   * `{ status: "pending", rows: [] }`; the `list_sessions_ok` push settles
   * the entry to `{ status: "ready", rows }`.
   *
   * Per `useSyncExternalStore`'s contract this method is referentially
   * stable when state hasn't changed — pending callers see the same frozen
   * snapshot until a settle happens.
   */
  getSnapshot = (projectDir: string): WorkspaceSnapshot => {
    const cached = this.snapshots.get(projectDir);
    if (cached !== undefined) return cached;
    // First observation: kick the request and seed pending.
    this.snapshots.set(projectDir, PENDING_SNAPSHOT);
    this.requestList(projectDir);
    return PENDING_SNAPSHOT;
  };

  /** The snapshot held for `projectDir`, asking for nothing. */
  peek = (projectDir: string): WorkspaceSnapshot | undefined => this.snapshots.get(projectDir);

  /**
   * {@link getSnapshot} over several paths, in order; the empty path is idle.
   * A path in `paced` that has never been asked about waits, idle, while
   * {@link PACED_LISTINGS} of them are in flight. Each settle notifies, and the
   * read that follows asks for the next.
   */
  getSnapshots(projectDirs: readonly string[], paced?: ReadonlySet<string>): WorkspaceSnapshot[] {
    let inFlight = 0;
    for (const dir of paced ?? []) if (listingInFlight(this.peek(dir))) inFlight += 1;
    return projectDirs.map((dir) => {
      if (dir.length === 0) return IDLE_SNAPSHOT;
      if (paced?.has(dir) === true && this.peek(dir) === undefined) {
        if (inFlight >= PACED_LISTINGS) return IDLE_SNAPSHOT;
        inFlight += 1;
      }
      return this.getSnapshot(dir);
    });
  }

  /**
   * Stale-while-revalidate re-fetch for an already-settled path. The
   * session list has out-of-band writers — terminal sessions append to
   * their JSONLs, new sessions appear on disk — that emit no
   * `session_updated` push, so a snapshot fetched once per connection
   * drifts stale. The picker calls this when it opens: the cached rows
   * stay on screen (status stays `ready`), `scanning` flips on for the
   * indicator, and the server's two-phase response refreshes the
   * snapshot in place (phase-1 ledger rows MERGE with the cached rows —
   * see `installSubscriptions` — so the list never flickers down to the
   * ledger-only subset while the JSONL scan runs).
   *
   * No-ops while a fetch is already in flight (pending or scanning);
   * unseen paths fall through to the normal `getSnapshot` request path.
   */
  refresh = (projectDir: string): void => {
    if (projectDir.length === 0) return;
    const cached = this.snapshots.get(projectDir);
    if (cached === undefined) {
      this.getSnapshot(projectDir);
      return;
    }
    if (cached.status !== "ready" || cached.scanning === true) return;
    this.snapshots.set(projectDir, { ...cached, scanning: true });
    this.notify();
    this.requestList(projectDir);
  };

  trashSession(sessionId: string, projectDir?: string): Promise<TrashSessionResult> {
    return new Promise((resolve) => {
      this.pendingTrash.set(sessionId, resolve);
      const frame = encodeTrashSession(sessionId, projectDir);
      this.conn.send(frame.feedId, frame.payload);
    });
  }

  /**
   * Flip every cached entry's status back to `idle` and discard rows. The
   * next `getSnapshot` for each workspace re-issues `list_sessions`.
   *
   * Called on `connectionDidReconnect` so a wire-bounce gap during which
   * the supervisor emitted unobserved `session_updated` pushes doesn't
   * leave the store advertising a stale view.
   */
  invalidateAll(): void {
    if (this.snapshots.size === 0 && this.detachedRows.size === 0) return;
    this.snapshots.clear();
    this.rowLocations.clear();
    this.detachedRows.clear();
    this.notify();
  }

  /**
   * The ledger's row for ONE session, wherever it is held: the workspace
   * listing if it is in one, else the detached spawn-time row the listing
   * deliberately omits ({@link detachedRows}).
   *
   * The question a card asks about its own session, which is not the
   * question the picker asks. Referentially stable while the row is
   * unchanged, so a `useSyncExternalStore` selector may return it directly.
   */
  findRow = (sessionId: string): SessionRow | null => {
    if (sessionId.length === 0) return null;
    const located = this.rowLocations.get(sessionId);
    if (located !== undefined) {
      const cached = this.snapshots.get(located.projectDir);
      const listed =
        cached?.rows.find((r) => r.session_id === sessionId) ?? null;
      if (listed !== null) return listed;
    }
    return this.detachedRows.get(sessionId) ?? null;
  };

  /**
   * The live row tugcast holds for `cardId`'s session, the most recently
   * used when more than one names it, or null. For a card the deck has made
   * no page for, whose binding nothing on this page has heard: the row's
   * `card_id` is the one link from the card to its session.
   */
  liveRowForCard = (cardId: string): SessionRow | null => {
    let found: SessionRow | null = null;
    const consider = (row: SessionRow): void => {
      if (row.card_id !== cardId || row.state !== "live") return;
      if (found === null || row.last_used_at > found.last_used_at) found = row;
    };
    for (const snapshot of this.snapshots.values()) for (const row of snapshot.rows) consider(row);
    for (const row of this.detachedRows.values()) consider(row);
    return found;
  };

  // ── internals ───────────────────────────────────────────────────────────

  private requestList(projectDir: string): void {
    const frame = encodeListSessions(projectDir);
    this.conn.send(frame.feedId, frame.payload);
  }

  private installSubscriptions(): void {
    this.disposers.push(
      subscribeToListSessionsOk(({ project_dir, sessions, dir_exists, scanning }) => {
        // Phase-1 frames (scanning: true) carry ledger rows only. When a
        // previous settle is on screen — the refresh-on-open path — keep
        // its rows for any session the phase-1 set doesn't cover, so the
        // list never collapses to the ledger subset while the JSONL scan
        // runs; and backfill content holes in the incoming rows from the
        // previous settle (same semantics as the host's union merge — a
        // sparser row never beats a richer one, so a zero-turn ledger
        // row can't transiently hide a session the last settle showed).
        // The phase-2 frame (scanning: false) is authoritative and
        // replaces wholesale.
        let merged: readonly SessionRow[] = sessions;
        const prev = this.snapshots.get(project_dir);
        if (
          scanning === true &&
          prev !== undefined &&
          prev.status === "ready" &&
          prev.rows.length > 0
        ) {
          const prevById = new Map(prev.rows.map((r) => [r.session_id, r]));
          const backfilled = sessions.map((row) => {
            const old = prevById.get(row.session_id);
            if (old === undefined) return row;
            prevById.delete(row.session_id);
            // `turn_count` is server-authoritative — the ledger value the
            // bridge reconciles to tugcode's `totalTurns` ([P02]/[P08]).
            // The old client `Math.max(incoming, old)` is dropped: it
            // pinned a stale-HIGH count over a correct downward reconcile
            // while a scan was in flight, so a session that legitimately
            // dropped from 10 → 5 stayed at 10 until phase-2. Now a
            // non-zero incoming count is taken AS-IS, reflecting the
            // reconcile immediately. The one exception is a *sparse* phase-1
            // ledger row that carries `0` (the count for this session lives
            // in the scan cache and lands at phase-2): a real reconcile
            // never yields 0 for a content-bearing session (totalTurns ≥ 1),
            // so a literal 0 is a hole, and we keep the prior settle's count
            // to avoid a "0 turns" flicker on refresh-on-open. Content holes
            // (prompt/name) are backfilled the same way.
            const turn_count =
              row.turn_count === 0 ? old.turn_count : row.turn_count;
            if (
              turn_count === row.turn_count &&
              row.last_user_prompt !== null &&
              row.name !== null
            ) {
              return row;
            }
            return {
              ...row,
              turn_count,
              last_user_prompt: row.last_user_prompt ?? old.last_user_prompt,
              name: row.name ?? old.name,
            };
          });
          merged = [...backfilled, ...prevById.values()];
        }
        // A seeded row's fields stand over the listing as over a push.
        const sorted = merged.map((row) => this.withSeed(row)).sort(
          (a, b) => b.last_used_at - a.last_used_at,
        );
        // Refresh the reverse index for this projectDir: drop any stale ids
        // that previously pointed here, then re-index the current rows.
        for (const [sid, loc] of this.rowLocations) {
          if (loc.projectDir === project_dir) this.rowLocations.delete(sid);
        }
        for (const row of sorted) {
          this.rowLocations.set(row.session_id, { projectDir: project_dir });
          // The listing is authoritative for everything it carries, so a row
          // held detached while this path had no listing is now a second,
          // staler answer to the same question.
          this.detachedRows.delete(row.session_id);
        }
        // Status settles to "ready" on the phase-1 emit already — the
        // ledger rows are usable immediately, so the picker is interactive
        // (pick "New session", resume a recent) while `scanning` is still
        // true and external rows are en route. Progress ticks survive the
        // phase-1 frame (they may have started arriving first) and clear
        // on the settled phase-2 frame.
        const settled: WorkspaceSnapshot = {
          status: "ready",
          rows: Object.freeze(sorted),
          dirExists: dir_exists,
          scanning,
          ...(scanning === true && prev?.scanProgress !== undefined
            ? { scanProgress: prev.scanProgress }
            : {}),
        };
        this.snapshots.set(project_dir, settled);
        tugDevLogStore.debug("arrival", `listing ${scanning ? "phase 1 (scanning)" : "phase 2 (settled)"}`, {
          project_dir,
          rows: sorted.length,
          withSynopsis: sorted.filter((r) => (r.synopsis ?? "").length > 0).length,
        });
        this.notify();
      }),
      subscribeToListSessionsErr(({ project_dir, reason }) => {
        const failed: WorkspaceSnapshot = {
          status: "error",
          rows: EMPTY_ROWS,
          error: { reason },
        };
        this.snapshots.set(project_dir, failed);
        this.notify();
      }),
      subscribeToListSessionsProgress(({ project_dir, parsed, total }) => {
        const cached = this.snapshots.get(project_dir);
        // Ticks only decorate an in-flight scan: pending (first fetch,
        // phase-1 not yet seen) or ready+scanning (refresh). A settled
        // snapshot ignores stragglers.
        if (cached === undefined) return;
        if (cached.status === "ready" && cached.scanning !== true) return;
        if (cached.status !== "ready" && cached.status !== "pending") return;
        this.snapshots.set(project_dir, {
          ...cached,
          scanProgress: { parsed, total },
        });
        this.notify();
      }),
      subscribeToSessionUpdated((push) => {
        if (push.removed) {
          this.removeRow(push.session_id);
          return;
        }
        if (push.fields !== undefined) {
          this.patchRow(push.session_id, push.fields);
        }
      }),
      subscribeToTrashSessionOk(({ session_id }) => {
        const resolve = this.pendingTrash.get(session_id);
        if (resolve === undefined) return;
        this.pendingTrash.delete(session_id);
        resolve({ ok: true });
      }),
      subscribeToTrashSessionErr(({ session_id, reason }) => {
        const resolve = this.pendingTrash.get(session_id);
        if (resolve === undefined) return;
        this.pendingTrash.delete(session_id);
        resolve({ error: { reason } });
      }),
    );
    // Connection-restore re-fetch hook: every reconnect (not the first
    // open) flips the cache back to idle so subsequent picker mounts
    // re-issue list_sessions and pick up any push frames missed during
    // the wire bounce. The lifecycle singleton may not be registered
    // yet (e.g., tests that mock the connection); skip the hook gracefully.
    const lifecycle = getConnectionLifecycle();
    if (lifecycle !== null) {
      this.disposers.push(
        lifecycle.observeConnectionDidReconnect(() => this.invalidateAll()),
      );
    }
  }

  /**
   * Patch a single row by id. The push carries the post-write row state;
   * we drop into the matching `projectDir` snapshot, replace or insert by
   * id, re-sort, and emit. A path with no settled listing has no list to
   * patch, so the row is held detached instead of dropped — see the branch's
   * own note, and {@link detachedRows}.
   */
  private patchRow(sessionId: string, row: SessionRow): void {
    row = this.withSeed(row);
    // A content-empty row never enters the list — see `isEmptySessionRow`.
    // Spawn-time pushes carry exactly this shape, and the host already
    // filters them out of `list_sessions`. It is KEPT rather than dropped
    // (see `detachedRows`): the list must not carry it, and the card whose
    // session it is still has to be able to ask when it was made.
    if (isEmptySessionRow(row)) {
      this.detachedRows.set(sessionId, row);
      this.rowLocations.set(sessionId, {
        projectDir: this.rowLocations.get(sessionId)?.projectDir ?? row.project_dir,
      });
      this.notify();
      return;
    }
    // Locate the cache slot via the reverse index, falling back to the
    // payload's `project_dir` if the index doesn't yet know about this
    // session (the row was created on the server before the picker ever
    // fetched the path).
    const located = this.rowLocations.get(sessionId);
    const projectDir = located?.projectDir ?? row.project_dir;
    const cached = this.snapshots.get(projectDir);
    if (cached === undefined || cached.status !== "ready") {
      // No listing to patch into — but the push carried the whole row, and a
      // card bound to this session is asking about THIS session, not browsing
      // the workspace. Held detached ({@link detachedRows}) so `findRow`
      // answers it: dropping it left every masthead in an unlisted project
      // with no turn count, no size, and no last-used stamp, which is the
      // entire rest form of the activity line. The browse still sees nothing
      // until a real listing settles, and that settle takes the row over.
      this.detachedRows.set(sessionId, row);
      this.rowLocations.set(sessionId, { projectDir });
      this.notify();
      return;
    }
    // The listing is its home now, and `findRow` answers from it first. The
    // pushed row is still kept detached, as the latest word on it: a listing
    // requested before this session had content can settle after this push
    // and replace the rows without it, and then the detached copy is the one
    // answer left until the next push. Dropping it left a just-opened turn
    // with no row at all until the turn ended.
    this.detachedRows.set(sessionId, row);
    const existingIdx = cached.rows.findIndex((r) => r.session_id === sessionId);
    let nextRows: SessionRow[];
    if (existingIdx >= 0) {
      nextRows = cached.rows.slice();
      nextRows[existingIdx] = row;
    } else {
      nextRows = [...cached.rows, row];
    }
    nextRows.sort((a, b) => b.last_used_at - a.last_used_at);
    this.rowLocations.set(sessionId, { projectDir });
    this.snapshots.set(projectDir, {
      status: "ready",
      rows: Object.freeze(nextRows),
      dirExists: cached.dirExists,
      scanning: cached.scanning,
      scanProgress: cached.scanProgress,
    });
    this.notify();
  }

  /**
   * Lay `fields` over `sessionId`'s row, now and on every later push or
   * listing: a frame that would knock a seeded fact back to the ledger's own
   * is re-seeded as it lands. Returns whether a row was there to patch; the
   * seed stands either way, for the row's first push. A test-surface door
   * for a stub-bound card, whose session writes no engine transcript and so
   * reads `No turns` in the masthead however many turns the stub ran.
   */
  seedRow(sessionId: string, fields: Partial<SessionRow>): boolean {
    const merged = { ...this.seededFields.get(sessionId), ...fields };
    this.seededFields.set(sessionId, merged);
    const row = this.findRow(sessionId);
    if (row === null) return false;
    this.patchRow(sessionId, row);
    return true;
  }

  /** `row` with any fields {@link seedRow} laid over its session, or `row` itself. */
  private withSeed(row: SessionRow): SessionRow {
    const seeded = this.seededFields.get(row.session_id);
    return seeded === undefined ? row : { ...row, ...seeded };
  }

  private removeRow(sessionId: string): void {
    this.seededFields.delete(sessionId);
    this.detachedRows.delete(sessionId);
    const located = this.rowLocations.get(sessionId);
    if (located === undefined) return;
    this.rowLocations.delete(sessionId);
    const cached = this.snapshots.get(located.projectDir);
    if (cached === undefined || cached.status !== "ready") return;
    const nextRows = cached.rows.filter((r) => r.session_id !== sessionId);
    if (nextRows.length === cached.rows.length) return;
    this.snapshots.set(located.projectDir, {
      status: "ready",
      rows: Object.freeze(nextRows),
      dirExists: cached.dirExists,
      scanning: cached.scanning,
      scanProgress: cached.scanProgress,
    });
    this.notify();
  }
}

/**
 * Module-level reference to the singleton store. Wired by the connection
 * boot path (similar to `cardServicesStore.attachDeckManager`). `null`
 * before wire-up; tests construct their own instances.
 */
let _activeStore: SessionLedgerStore | null = null;

/**
 * Hook subscriptions, held at MODULE level rather than on the store.
 *
 * A card's masthead mounts before the connection is up, so its first
 * `useSyncExternalStore` subscribe runs while {@link _activeStore} is still
 * null. A subscribe that resolved the store at call time had nothing to
 * subscribe to and returned a no-op teardown — and since React only re-subscribes
 * when the subscribe function's identity changes, that reader stayed deaf for the
 * life of the mount: it never re-read, so it never reached the `getSnapshot` that
 * kicks `list_sessions`, so a card bound without the picker never listed its own
 * workspace and the activity line had no turn count, size, or last-used stamp to
 * report. The bus outlives the store; {@link attachSessionLedgerStore} forwards
 * the store's ticks into it and wakes everyone already waiting.
 */
const hookListeners = createSubscribable();

function subscribeToLedger(listener: () => void): () => void {
  return hookListeners.subscribe(listener);
}

function notifyLedgerHooks(): void {
  hookListeners.notify();
}

export function attachSessionLedgerStore(conn: TugConnection): SessionLedgerStore {
  if (_activeStore !== null) return _activeStore;
  _activeStore = new SessionLedgerStore(conn);
  _activeStore.subscribe(notifyLedgerHooks);
  // The wake that lets a pre-connection reader re-read — and on that read,
  // kick the list it could not ask for before.
  notifyLedgerHooks();
  return _activeStore;
}

export function getSessionLedgerStore(): SessionLedgerStore | null {
  return _activeStore;
}

/**
 * Be told whenever the ledger store changes, whether or not it is attached
 * yet: the listener is held at module level, so a reader that subscribes
 * before the connection is up is woken when the store arrives and on every
 * change after.
 */
export function subscribeSessionLedger(listener: () => void): () => void {
  return subscribeToLedger(listener);
}

/**
 * Test-only: detach the singleton so each test can attach a fresh one
 * with its own mock connection.
 */
export function _resetSessionLedgerStoreForTest(): void {
  _activeStore?.dispose();
  _activeStore = null;
}

/**
 * React hook: subscribe to the ledger store and return the snapshot for
 * `projectDir` (the user-typed path). Returns the idle snapshot when no
 * store is attached (e.g., in a Storybook fixture or a minimal test
 * renderer). Empty string short-circuits to the idle snapshot — the
 * picker doesn't issue a request until the user has typed something.
 */
/**
 * React hook: the ledger's row for ONE session — the question every session
 * surface asks (its turn count, its size, when it was made, when it last
 * moved), as against the picker's browse of a whole workspace.
 *
 * It reads through {@link useSessionLedger} rather than beside it, so the
 * workspace listing is still kicked and subscribed exactly as before; what it
 * adds is the fallback to {@link SessionLedgerStore.findRow}, which also sees
 * the spawn-time row a fresh session's listing deliberately leaves out.
 *
 * @param held A row the CALLER already holds, when it does — the picker browses
 *   a whole workspace and has every row in hand before it mounts a single one.
 *   Given, it is the answer, and this hook registers no listener and issues no
 *   lookup: a surface that is already holding the row does not need to be woken
 *   to be told about it. That is the difference between a picker row costing two
 *   ledger subscriptions and costing none, times however many sessions the
 *   workspace has.
 */
export function useSessionLedgerRow(
  sessionId: string,
  projectDir: string,
  held?: SessionRow | null,
): SessionRow | null {
  const haveHeld = held !== undefined && held !== null;
  // The workspace listing: read for the rows it holds, and — the reason it is
  // read even when the answer comes from elsewhere — to kick and subscribe the
  // listing for `projectDir` exactly as before. A caller holding its own row
  // wants neither, and the empty path is how this hook says so.
  const snapshot = useSessionLedger(haveHeld ? "" : projectDir);
  // The row as its OWN subscription, not a read taken beside the one above.
  // `useSyncExternalStore` re-renders on a changed SNAPSHOT, and a row held
  // detached ({@link SessionLedgerStore.detachedRows}) never enters the
  // workspace snapshot — so a push that moved only the detached row left the
  // workspace read referentially identical, React bailed out of the render, and
  // the surface kept showing the facts from before the turn. `findRow` is
  // referentially stable while the row is unchanged, which is the contract this
  // needs.
  const found = useSyncExternalStore(
    haveHeld ? NOOP_SUBSCRIBE : subscribeToLedger,
    () =>
      haveHeld || sessionId.length === 0
        ? null
        : (_activeStore?.findRow(sessionId) ?? null),
    () => null,
  );
  if (haveHeld) return held;
  const listed =
    sessionId.length === 0
      ? null
      : (snapshot.rows.find((r) => r.session_id === sessionId) ?? null);
  return listed ?? found;
}

export function useSessionLedger(projectDir: string): WorkspaceSnapshot {
  return useSyncExternalStore(
    // The module bus, not `_activeStore.subscribe` — see {@link hookListeners}
    // for why resolving the store at subscribe time left early readers deaf.
    //
    // The empty path registers nothing. Its snapshot is the idle constant
    // whatever the store holds, so a listener on it could only ever wake a
    // reader to hand it the same object back — and the empty path is what every
    // caller with no workspace to ask about passes, which on a picker row is
    // one dead listener per session in the list.
    projectDir.length === 0 ? NOOP_SUBSCRIBE : subscribeToLedger,
    () => {
      if (projectDir.length === 0) return IDLE_SNAPSHOT;
      const store = _activeStore;
      if (store === null) return IDLE_SNAPSHOT;
      return store.getSnapshot(projectDir);
    },
    () => IDLE_SNAPSHOT,
  );
}

/**
 * React hook: {@link useSessionLedger} over several paths at once — one
 * snapshot per path, in the order given. The grouped Choose Session sheet
 * fans out this way because there is no cross-project listing on the wire:
 * each path is its own `list_sessions`, kicked by its first read here, and
 * each settles on its own.
 *
 * One subscription for the lot. The returned array is the same reference
 * while every path's snapshot is, which is what `useSyncExternalStore` needs;
 * the store's snapshots are themselves stable until a settle. `projectDirs`
 * should itself be stable across renders that did not change it, or the read
 * is rebuilt each time and its first answer is a fresh array. So should
 * `paced`, the paths whose first listing may wait its turn
 * ({@link SessionLedgerStore.getSnapshots}).
 */
export function useSessionLedgers(
  projectDirs: readonly string[],
  paced?: ReadonlySet<string>,
): readonly WorkspaceSnapshot[] {
  const read = useMemo(() => {
    let last: readonly WorkspaceSnapshot[] = [];
    return (): readonly WorkspaceSnapshot[] => {
      const store = _activeStore;
      const next =
        store === null
          ? projectDirs.map(() => IDLE_SNAPSHOT)
          : store.getSnapshots(projectDirs, paced);
      if (
        next.length !== last.length ||
        next.some((snapshot, i) => snapshot !== last[i])
      ) {
        last = next;
      }
      return last;
    };
  }, [projectDirs, paced]);
  return useSyncExternalStore(
    projectDirs.length === 0 ? NOOP_SUBSCRIBE : subscribeToLedger,
    read,
    read,
  );
}
