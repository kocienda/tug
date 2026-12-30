/**
 * session-restore — re-assert per-card session bindings after a
 * page reload, and track in-flight restore expectations so the dev
 * card body can render a `SessionRestoring` placeholder instead of the
 * project picker.
 *
 * Why it matters. `cardSessionBindingStore` is in-memory. On
 * WKWebView reload the deck layout is restored from tugbank but every
 * session card comes up unbound. Without this module the picker sheet
 * would mount on the active session card (via the `cardDidActivate`
 * initial-sync) and only dismiss once the `spawn_session_ok` ack
 * arrives — a brief but ugly "half-dismissed sheet" flash.
 *
 * Server-side prerequisites:
 *   - Tugcast's sqlite-backed `SessionLedger` records each session's
 *     `(card_id, project_dir, session_id)` on `session_init` (via
 *     `LedgerSessionsRecorder::record_spawn`). The row's `card_id`
 *     column is preserved across the session's lifecycle (close/fail),
 *     so the binding persists across tugcast restarts.
 *   - `AgentSupervisor::rebind_from_ledger` re-materializes the
 *     in-memory ledger map from sqlite at startup.
 *   - `on_client_disconnect` explicitly does not touch the ledger, so
 *     sessions survive a WS drop.
 *
 * Client-side flow:
 *   1. `restoreSessions` sends a `list_card_bindings` CONTROL
 *      request and waits for the `list_card_bindings_ok` response.
 *      Each binding is matched against the deck's dev cards by
 *      `card_id`. The match's `has_jsonl`, `turn_count`, and `is_alive`
 *      decide the mode:
 *      - `has_jsonl` OR `turn_count > 0` OR `is_alive` →
 *        `spawn_session(mode=resume)` with the persisted `session_id`.
 *        Routes into resume: an on-disk JSONL transcript (`has_jsonl` —
 *        the reliable signal; claude reopens the JSONL and replays
 *        history), the ledger's live turn counter, or a live tugcode
 *        subprocess holding mid-turn state — the in-flight-first-turn
 *        case where a permission / question is pending and no JSONL has
 *        been written yet.
 *      - none of the above → `spawn_session(mode=new)` with a fresh-in-
 *        place session under the same `session_id` and `project_dir`. The
 *        card opens to its bound project with a fresh claude session.
 *   2. The expectation is recorded in `sessionRestoreRegistry` with a
 *      20-second timeout. `SessionCardContent` subscribes to the
 *      registry and renders `SessionRestoring` whenever a card has a
 *      pending restore.
 *   3. Happy path — the server acks with `spawn_session_ok`, the
 *      existing action-dispatch handler writes the binding into
 *      `cardSessionBindingStore`, and the registry subscribes to that
 *      store, clears the entry, and `SessionCardContent` flips to
 *      `SessionCardBody`.
 *   4. Server-error path — tugcast broadcasts `SESSION_STATE: errored`
 *      for the session. The module's `SESSION_STATE` subscriber picks
 *      it up, clears the registry entry, and either retries (see
 *      below) or sets a `resume_failed` picker notice carrying the
 *      `(tug_session_id, project_dir)` so the picker's Retry button
 *      can re-fire.
 *   5. Timeout path — no ack, no error within the timeout. Retries;
 *      the `restore_timed_out` notice is what the exhausted budget
 *      leaves behind.
 *   6. User-cancel path — `cancelSessionRestore(cardId)` clears the
 *      registry entry and sets a `restore_canceled` notice. Per
 *      design choice: server state is preserved (no `close_session`
 *      fires), so next reload will retry the restore.
 *
 * Retry policy. A restore that fails is retried automatically up to
 * three times, at roughly 2 s / 6 s / 15 s, before the card falls
 * through to the picker. The picker remains the honest terminal
 * state — it is simply no longer the *first* thing a slow restore
 * produces, which it was when the recovery plan amounted to "the user
 * restarts the app".
 *
 *   - **Re-query before re-spawn.** Each retry issues
 *     `list_card_bindings` and re-fires `spawn_session` only for a
 *     card the fresh listing shows as genuinely unbound. A timeout is
 *     not proof of failure — a resume-mode spawn faces a 5–10 s
 *     tugcode boot — so the common case is that the original spawn
 *     landed late, and a blind re-send would race a spawn about to
 *     succeed.
 *   - **Classified rejections.** A `SESSION_STATE errored` carrying a
 *     known gate token (`session_live_in_terminal`,
 *     `session_live_elsewhere`) is an answer, not a transient: it goes
 *     straight to the picker with no retry. Everything else, including
 *     an unrecognized detail, is retried.
 *   - **Every armed timer has a release** ([L27]): a binding landing,
 *     a user cancel, an outright `spawn_session_error`, and a card
 *     close all disarm any pending retry.
 *   - Attempts are logged as `restore.retry_scheduled`,
 *     `restore.retry_skipped_already_bound`, and
 *     `restore.retry_exhausted`, so the log distinguishes "retried"
 *     from "turned out to be fine".
 *
 * Resumability: every non-failed binding surfaces in
 * `list_card_bindings_ok` regardless of `turn_count`. Sessions with
 * a JSONL (`has_jsonl`) or a live subprocess (`is_alive`) take
 * the `mode=resume` path; everything else falls back to
 * `mode=new`-with-same-project_dir so the card still opens to its
 * bound project without dropping the user back to the picker.
 *
 * **Workspaces restore lazily, and reconnect does not change that.** Boot and
 * reconnect both restore the ACTIVE workspace's cards only ([B04]): ten
 * workspaces must not spawn ten sets of tugcode at launch, because a resume
 * starts the session's processes. A parked workspace's idle cards are
 * restored by {@link restoreSpaceSessions} at the moment it is activated,
 * reading `spaceBindingsLedgerStore` so the expectation is registered before
 * the cards mount. The exception is a bound card whose session is kept (not
 * Idle) or whose process already runs: make-ahead (`body-make-ahead.ts`)
 * resumes it ahead through {@link resumeAhead}, since its processes exist or
 * are about to, and the activation's pass passes over a card so resumed
 * whose binding has not landed yet rather than resuming it twice. A
 * reconnect to a RESTARTED tugcast clears every binding and re-runs this
 * pass for the active deck; the parked workspaces had their bindings cleared
 * too, so each re-restores at its next activation, which is the same path a
 * first activation takes. A reconnect to
 * the SAME tugcast clears nothing: {@link reassertOnReconnect} re-binds every
 * card whose stores stood through the drop ([B03]).
 *
 * @module lib/session-restore
 */

import type { DeckManager } from "../deck-manager";
import type { DeckState } from "../layout-tree";
import type { TugConnection } from "../connection";
import {
  provisionSpawnLine,
  provisionSpawnTag,
  resumeSpawnLine,
  sendSpawnSession,
} from "./session-lifecycle";
import { readCardEngine } from "./engine-settings";
import { logSessionLifecycle } from "./session-lifecycle-log";
import { forgetPendingReload, type ReloadReason } from "./reload-reasons";
import type { ReconnectKind } from "./server-identity";
import { Subscribable } from "./subscribable";
import { cardSessionBindingStore } from "./card-session-binding-store";
import { cardServicesStore } from "./card-services-store";
import { pickerNoticeStore } from "./picker-notice-store";
import { subscribeToListCardBindingsOk } from "./session-ledger-events";
import { spaceBindingsLedgerStore } from "./space-bindings-ledger-store";
import { handOffToBody, hostCapabilitiesStore, isBodyCard, isDeferredBody } from "./body-handoff";
import { bodyCardsStore } from "./body-cards-store";
import { restoreGateRoster } from "./restore-gate-roster";
import { page } from "../bus/page";
import { FeedId } from "../protocol";
import type { CardBinding } from "../protocol";
import {
  armRestoreRetry,
  cancelRestoreRetry,
  clearOpeningCommand,
  clearQueuedSends,
  drainOpeningCommand,
  drainQueuedSends,
  restoreAttemptsSpent,
  stashOpeningCommand,
  stashQueuedSends,
} from "./session-restore-holds";

// The per-card holds live in `session-restore-holds.ts`, so
// `card-services-store` can drain and clear them without importing this
// module, which reads that store. Re-exported for every caller.
export {
  cancelRestoreRetry,
  clearOpeningCommand,
  clearQueuedSends,
  drainOpeningCommand,
  drainQueuedSends,
  stashOpeningCommand,
  stashQueuedSends,
};

/** Component id for Session cards. Matches `registerSessionCard`'s registration. */
export const SESSION_COMPONENT_ID = "session";

/**
 * Per-card restore timeout.
 *
 * A resume-mode spawn faces a documented 5–10 s tugcode boot, so the
 * previous 10 s left no margin at all above the cost it was meant to
 * tolerate — the timeout fired while the first spawn was legitimately
 * still in flight more often than not. 20 s removes most of that race
 * outright.
 *
 * Crossing it is no longer terminal: the timeout routes into
 * {@link scheduleRestoreRetry}, which re-queries before it re-spawns.
 * The picker notice is what happens after the retry budget is spent,
 * not what happens at the first timeout.
 */
const RESTORE_TIMEOUT_MS = 20_000;

/**
 * Backoff before each automatic retry of a failed restore. Three
 * entries = three retries after the initial attempt, then the card
 * falls to the picker, which stays the honest terminal state.
 *
 * Spread wide on purpose: the failures worth retrying are transient by
 * nature (tugcast still rebinding its ledger, the tugcode subprocess
 * still booting, a timeout that simply lost a race), and each of those
 * wants more time rather than a faster poll.
 */
const RESTORE_RETRY_BACKOFF_MS = [2_000, 6_000, 15_000] as const;

/**
 * Rejection details that are answers, not failures. A session held
 * open in a terminal will still be held open on the third attempt, so
 * retrying only turns a fast, legible message into three slow ones.
 * Everything else — including an unrecognized detail — is treated as
 * possibly transient and retried.
 */
const TERMINAL_REJECTION_DETAILS: ReadonlySet<string> = new Set([
  "session_live_in_terminal",
  "session_live_elsewhere",
]);

/**
 * Backstop for the startup restore pass: if `list_card_bindings_ok`
 * never lands, settle the pass gate anyway after this long so an
 * unbound session card is not stranded on the restore placeholder. The
 * `list_card_bindings` query reads the supervisor's in-memory ledger
 * and answers in tens of ms in the healthy case; a response past this
 * window means the server is effectively dead, at which point the
 * card should fall through to the picker.
 */
const RESTORE_PASS_SETTLE_TIMEOUT_MS = 5_000;

/** Per-card restore context — enough to drive Retry and Cancel copy. */
export interface RestoreExpectation {
  readonly tugSessionId: string;
  readonly projectDir: string;
  /** Why the spawn was sent, so a retry of it reloads for the same reason. */
  readonly reason: ReloadReason;
  /**
   * A fresh spawn's expectation, not a resume's: the card waits on its
   * binding the same way, and has no restore to come. The restore gate and
   * a body's skeleton wait for a resume only ({@link SessionRestoreRegistry.resuming}).
   */
  readonly fresh?: true;
}

/**
 * Tracks in-flight restore expectations. Subscribable via
 * `useSyncExternalStore` so `SessionCardContent` can render
 * `SessionRestoring` reactively.
 */
class SessionRestoreRegistry extends Subscribable {
  private entries: Map<string, RestoreExpectation> = new Map();
  private timeouts: Map<string, ReturnType<typeof setTimeout>> = new Map();

  getSnapshot = (): Map<string, RestoreExpectation> => this.entries;

  has = (cardId: string): boolean => this.entries.has(cardId);

  /**
   * Whether `cardId` waits on a resume: an expectation stands for it and
   * is not a fresh spawn's. What "a restore still to come" means to the
   * restore gate's hold and to a body's paint, neither of which a new
   * session has any part in.
   */
  resuming = (cardId: string): boolean => {
    const expectation = this.entries.get(cardId);
    return expectation !== undefined && expectation.fresh !== true;
  };

  get = (cardId: string): RestoreExpectation | undefined =>
    this.entries.get(cardId);

  /**
   * Record an in-flight restore and arm the timeout. `onTimeout` runs
   * on the `setTimeout` macrotask unless `clear(cardId)` is called
   * first — binding arrival, SESSION_STATE errored, and user cancel
   * all clear the entry before the timer fires.
   */
  _register(
    cardId: string,
    expectation: RestoreExpectation,
    onTimeout: () => void,
  ): void {
    const next = new Map(this.entries);
    next.set(cardId, expectation);
    this.entries = next;
    const handle = setTimeout(onTimeout, RESTORE_TIMEOUT_MS);
    this.timeouts.set(cardId, handle);
    this.notify();
  }

  _clear(cardId: string): void {
    if (!this.entries.has(cardId)) return;
    const next = new Map(this.entries);
    next.delete(cardId);
    this.entries = next;
    const handle = this.timeouts.get(cardId);
    if (handle !== undefined) {
      clearTimeout(handle);
      this.timeouts.delete(cardId);
    }
    this.notify();
  }
}

export const sessionRestoreRegistry = new SessionRestoreRegistry();

// ---------------------------------------------------------------------------
// Restore-start clock
// ---------------------------------------------------------------------------

/**
 * Per-card `Date.now()` of when the current restore began — stamped by
 * `fireRestore` the moment `spawn_session(mode=resume)` is sent.
 *
 * The `SessionRestoring` placeholder delay-gates its centered panel on
 * this: the panel appears only once the restore has run longer than
 * the budget, so a fast restore shows nothing and a slow one explains
 * itself. The stamp must outlive the `sessionRestoreRegistry` entry —
 * that entry clears the instant the binding lands, well before the
 * post-services replay window finishes — and it must survive the
 * `SessionRestoring` remount at the `services`-null boundary, so a
 * component-local timer cannot hold it. A module-level map keyed by
 * `cardId` is the one reference both the pre-services and the
 * cold-restore-in-body renders of `SessionRestoring` can read.
 *
 * Lifecycle: stamped (and re-stamped) by every `fireRestore`; cleared
 * by `clearRestoreStartedAt` when the card body reveals. Every path
 * that shows `SessionRestoring` is preceded by a `fireRestore`, so a
 * missing stamp (`getRestoreStartedAt` → `undefined`) means "treat as
 * just started" — the safe fallback that arms the full budget.
 */
const restoreStartedAt = new Map<string, number>();

/** `Date.now()` of the in-flight restore for `cardId`, if any. */
export function getRestoreStartedAt(cardId: string): number | undefined {
  return restoreStartedAt.get(cardId);
}

/** Drop the restore-start stamp once the card body has revealed. */
export function clearRestoreStartedAt(cardId: string): void {
  restoreStartedAt.delete(cardId);
  resumeDisplayMetadata.delete(cardId);
}

// ---------------------------------------------------------------------------
// Resume display metadata — the t=0 progress facts
// ---------------------------------------------------------------------------

/**
 * What the replay progress affordance can say about the session BEFORE
 * any frame arrives ("Restoring <title> — … of 106 turns"). Both
 * resume entry paths know it at fire time: the picker has the selected
 * ledger row (name, prompt snippet, turn count); the cold-boot restore
 * pass has the `list_card_bindings` row (turn count). Same
 * module-level lifecycle as the restore-start stamp above — stamped by
 * `fireRestore`, read by the in-body progress strip across the whole
 * replay window (which outlives the `sessionRestoreRegistry` entry),
 * cleared with the stamp when the restore settles.
 */
export interface ResumeDisplayMetadata {
  /** Session display title (name or prompt snippet); null when unknown. */
  readonly title: string | null;
  /** Expected committed-turn total from the ledger; null when unknown. */
  readonly turnCount: number | null;
}

const resumeDisplayMetadata = new Map<string, ResumeDisplayMetadata>();

/** The in-flight resume's display metadata for `cardId`, if any. */
export function getResumeDisplayMetadata(
  cardId: string,
): ResumeDisplayMetadata | undefined {
  return resumeDisplayMetadata.get(cardId);
}

// ---------------------------------------------------------------------------
// Restore-pass gate
// ---------------------------------------------------------------------------

/**
 * Per-app gate: has the startup restore pass settled?
 *
 * `restoreSessions` sends `list_card_bindings` and only learns
 * which cards have a session to restore when the response lands. In
 * the window before that, a session card that mounts unbound has no
 * `sessionRestoreRegistry` entry yet — and `SessionCardContent` would fall
 * through to the project picker, dropping its `TugSheet` for the
 * round-trip until `fireRestore` flips the card to `SessionRestoring`.
 * That is the picker-sheet flash.
 *
 * This gate closes the window. `SessionCardContent` holds an unbound
 * card on the restore placeholder until the gate is settled; only
 * then does an unbound card with no restore expectation fall through
 * to the picker — by which point it is genuinely a fresh card, not
 * one mid-restore.
 *
 * One-shot: `false` at boot, `true` once the first `restoreSessions`
 * pass resolves, never back. Settled on every exit path of
 * `restoreSessions` — the no-session-cards early-out, the
 * `list_card_bindings_ok` handler, and a timeout backstop for a
 * response that never lands.
 *
 * Exported as a class (not just the `restorePassGate` singleton) so
 * the idempotency invariant — a reconnect re-fire or a timeout racing
 * the response must not re-notify — is unit-testable on a fresh
 * instance.
 */
export class RestorePassGate extends Subscribable {
  private settled = false;

  getSnapshot = (): boolean => this.settled;

  /**
   * Mark the startup restore pass resolved. Idempotent — the first
   * settle wins; later calls (a reconnect pass, a timeout racing the
   * response) are no-ops.
   */
  _settle(): void {
    if (this.settled) return;
    this.settled = true;
    this.notify();
  }
}

export const restorePassGate = new RestorePassGate();

/**
 * The cards a `restoreSessions` pass has asked the ledger about and not yet
 * heard back on. The gate above answers for the startup pass alone; a later
 * pass (a workspace's cards the bindings cache could not answer for) decides
 * for its cards just as late, and the shell's deck scan hands an unbound
 * Session card to its body as a `restore` only once no pass is still deciding
 * for it — otherwise the pass's resume would follow the body's own restore,
 * and the card would be resumed twice.
 */
export class RestorePassCards extends Subscribable {
  private counts = new Map<string, number>();

  has = (cardId: string): boolean => this.counts.has(cardId);

  /** Whether any pass is still deciding for some card. */
  pending = (): boolean => this.counts.size > 0;

  /** Hold `cardIds` for one pass; the returned release is idempotent. */
  _hold(cardIds: Iterable<string>): () => void {
    const held = [...cardIds];
    for (const id of held) this.counts.set(id, (this.counts.get(id) ?? 0) + 1);
    this.notify();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      for (const id of held) {
        const n = (this.counts.get(id) ?? 1) - 1;
        if (n <= 0) this.counts.delete(id);
        else this.counts.set(id, n);
      }
      this.notify();
    };
  }
}

export const restorePassCards = new RestorePassCards();

// ---------------------------------------------------------------------------
// Automatic restore retry
// ---------------------------------------------------------------------------

/** What a retry needs to know to re-fire the right kind of spawn. */
interface RestoreRetryContext {
  readonly cardId: string;
  readonly tugSessionId: string;
  readonly projectDir: string;
  readonly connection: TugConnection;
  readonly mode: "resume" | "new";
  /** The reason the attempt being retried was made, which a retry keeps. */
  readonly reason: ReloadReason;
  readonly display?: ResumeDisplayMetadata;
  /** Run when the budget is spent — the card's honest terminal state. */
  readonly onExhausted: () => void;
}

/**
 * Schedule the next automatic retry of a failed restore, or give up.
 *
 * This is the change that answers the actual complaint. Before it, a
 * restore that timed out or was rejected just dropped the card to the
 * picker, on the stated assumption that "the next reload retries" —
 * i.e. the recovery plan was *the user restarts the app*, which is
 * precisely what makes walking away from a long turn unsafe.
 *
 * The retry does NOT blindly re-send `spawn_session`. See
 * {@link fireRestoreRetry} — a timeout is not proof of failure, and a
 * second concurrent spawn for a session that is about to bind has no
 * established contract making it safe.
 */
function scheduleRestoreRetry(ctx: RestoreRetryContext): void {
  const attempts = restoreAttemptsSpent(ctx.cardId);
  if (attempts >= RESTORE_RETRY_BACKOFF_MS.length) {
    logSessionLifecycle("restore.retry_exhausted", {
      card_id: ctx.cardId,
      tug_session_id: ctx.tugSessionId,
      attempts,
    });
    cancelRestoreRetry(ctx.cardId);
    ctx.onExhausted();
    return;
  }

  const delayMs = RESTORE_RETRY_BACKOFF_MS[attempts];
  logSessionLifecycle("restore.retry_scheduled", {
    card_id: ctx.cardId,
    tug_session_id: ctx.tugSessionId,
    attempt: attempts + 1,
    delay_ms: delayMs,
  });

  armRestoreRetry(ctx.cardId, attempts + 1, delayMs, () => fireRestoreRetry(ctx));
}

/**
 * Run one retry: re-query first, and re-spawn only if the listing says
 * the card is genuinely still unbound.
 *
 * Asking before acting is the whole point. A resume-mode spawn faces a
 * 5–10 s tugcode boot, so the common failure is not failure at all —
 * it is impatience, and the original spawn lands a moment later.
 * Re-sending `spawn_session` on top of that would race a spawn that is
 * about to succeed. `list_card_bindings` is authoritative about what
 * actually landed server-side, so asking it turns the guess into a
 * fact and makes the common case cost one CONTROL round-trip instead
 * of a duplicate spawn.
 *
 * Subscribing to the authoritative listing and responding to what it
 * publishes is also the direction [L28] requires — reaching into the
 * live spawn to re-drive it would be the source→delegate inversion the
 * law forbids.
 */
function fireRestoreRetry(ctx: RestoreRetryContext): void {
  const { cardId, connection } = ctx;

  // Cheapest authority first: if this client already holds the
  // binding, the spawn landed while we were waiting.
  if (cardSessionBindingStore.getBinding(cardId) !== undefined) {
    logSessionLifecycle("restore.retry_skipped_already_bound", {
      card_id: cardId,
      tug_session_id: ctx.tugSessionId,
      source: "binding_store",
    });
    cancelRestoreRetry(cardId);
    return;
  }

  // Backstop the query itself: no answer means the server is
  // effectively dead, which is a reason to back off and try again
  // rather than to re-spawn into the dark.
  let settled = false;
  const queryTimeout = setTimeout(() => {
    if (settled) return;
    settled = true;
    unsubscribe();
    logSessionLifecycle("restore.retry_query_timed_out", {
      card_id: cardId,
      tug_session_id: ctx.tugSessionId,
    });
    scheduleRestoreRetry(ctx);
  }, RESTORE_PASS_SETTLE_TIMEOUT_MS);

  const unsubscribe = subscribeToListCardBindingsOk(({ bindings }) => {
    if (settled) return;
    settled = true;
    unsubscribe();
    clearTimeout(queryTimeout);

    const row = bindings
      .filter(isCardBinding)
      .find((b) => b.card_id === cardId);

    // A live subprocess for this card means the original spawn landed
    // late. Clear the retry rather than duplicating it.
    if (row?.is_alive === true) {
      logSessionLifecycle("restore.retry_skipped_already_bound", {
        card_id: cardId,
        tug_session_id: ctx.tugSessionId,
        source: "list_card_bindings",
      });
      cancelRestoreRetry(cardId);
      return;
    }

    // Genuinely unbound. Re-fire, preferring the fresh listing's view
    // of the row over the stale one this retry was scheduled with.
    if (row !== undefined) {
      // `is_alive` is not consulted here — a live row returned above.
      const resumable = row.has_jsonl === true || row.turn_count > 0;
      if (resumable) {
        fireRestore(cardId, row.session_id, row.project_dir, connection, ctx.reason, {
          title: null,
          turnCount: row.turn_count,
        });
      } else {
        fireFreshSpawn(cardId, row.session_id, row.project_dir, connection, ctx.reason);
      }
      return;
    }

    // No row at all — fall back to what the original attempt knew.
    if (ctx.mode === "resume") {
      fireRestore(
        cardId,
        ctx.tugSessionId,
        ctx.projectDir,
        connection,
        ctx.reason,
        ctx.display,
      );
    } else {
      fireFreshSpawn(cardId, ctx.tugSessionId, ctx.projectDir, connection, ctx.reason);
    }
  });

  connection.sendControlFrame("list_card_bindings", {});
}

// ---------------------------------------------------------------------------
// Subscription wiring — installed once at startup by `restoreSessions`.
// ---------------------------------------------------------------------------

let _subscriptionsInstalled = false;
/**
 * The connections whose SESSION_STATE this module listens to. A page has one,
 * but the listener belongs to the connection rather than to the process: one
 * installed on whichever connection asked first would never hear another's
 * rejection.
 */
const _sessionStateConnections = new WeakSet<TugConnection>();

function installRegistrySubscriptions(connection: TugConnection): void {
  installSessionStateSubscription(connection);
  if (_subscriptionsInstalled) return;
  _subscriptionsInstalled = true;

  // The bindings cache reads the same `list_card_bindings_ok` frame this
  // module already asks for, and holds every card id it names — including
  // the parked workspaces' — so a switch can restore without a round trip
  // ([P08], Spec S03).
  spaceBindingsLedgerStore.installOnce();
  // And kept current: a rotation mid-run moves a card's resume segment, and the
  // boot answer would go on naming the old one. The shell's alone — a body is
  // shown its own card's row, and the Cards body reads the shell's cache.
  if (!page.isBody) {
    spaceBindingsLedgerStore.refreshOnPushes(() =>
      connection.sendControlFrame("list_card_bindings", {}),
    );
  }

  // When a binding arrives for a restoring card, the restore succeeded.
  // Also notify the card's CodeSessionStore that the wire is settled,
  // so its `transportState` can flip from `restoring` back to `online`
  // (per [D04] / [D07]). The lookup runs here rather than inside
  // `cardServicesStore` because `cardServicesStore` is responsible only
  // for owning the per-card services bag — the "the supervisor has
  // re-acked, transport is settled" semantic belongs to this restore
  // module, which already owns the corresponding restore-registry
  // bookkeeping.
  cardSessionBindingStore.subscribe(() => {
    const bindings = cardSessionBindingStore.getSnapshot();
    for (const cardId of Array.from(sessionRestoreRegistry.getSnapshot().keys())) {
      if (bindings.has(cardId)) {
        sessionRestoreRegistry._clear(cardId);
        // The restore landed — possibly on an attempt we had already
        // stopped waiting for. Disarm any pending retry so it cannot
        // spawn a duplicate ([L27]).
        cancelRestoreRetry(cardId);
        const services = cardServicesStore.getServices(cardId);
        services?.codeSessionStore.notifyTransportSettled();
      }
    }
  });
}

function installSessionStateSubscription(connection: TugConnection): void {
  if (_sessionStateConnections.has(connection)) return;
  _sessionStateConnections.add(connection);

  // When tugcast reports an errored SESSION_STATE for a restoring
  // session, the restore failed.
  connection.onFrame(FeedId.SESSION_STATE, (payload) => {
    const msg = parseSessionStateFrame(payload);
    if (msg === null || msg.state !== "errored") return;
    for (const [cardId, expectation] of Array.from(
      sessionRestoreRegistry.getSnapshot(),
    )) {
      if (expectation.tugSessionId !== msg.tugSessionId) continue;
      sessionRestoreRegistry._clear(cardId);
      logSessionLifecycle("restore.server_rejected", {
        card_id: cardId,
        tug_session_id: expectation.tugSessionId,
        detail: msg.detail ?? null,
      });

      const toPicker = (): void => {
        pickerNoticeStore.set(cardId, {
          category: "resume_failed",
          message: resumeRejectionMessage(msg.detail, expectation.projectDir),
          staleTugSessionId: expectation.tugSessionId,
          staleProjectDir: expectation.projectDir,
        });
      };

      // A rejection with a known gate token is an answer, not a
      // failure: the session is held open somewhere else and will
      // still be held on the third attempt. Surface it immediately
      // rather than spending the budget to say the same thing slowly.
      if (msg.detail !== null && TERMINAL_REJECTION_DETAILS.has(msg.detail)) {
        cancelRestoreRetry(cardId);
        toPicker();
        break;
      }

      // Anything else — including an unrecognized detail — may be
      // transient (tugcast still rebinding, tugcode still booting).
      scheduleRestoreRetry({
        cardId,
        tugSessionId: expectation.tugSessionId,
        projectDir: expectation.projectDir,
        connection,
        mode: "resume",
        reason: expectation.reason,
        onExhausted: toPicker,
      });
      break;
    }
  });
}

/**
 * Map a resume-rejection `detail` token to picker-notice copy. Known
 * gate rejections get friendly lines (the terminal-live race — the
 * session was free at list time, then a terminal grabbed it before
 * Open); unknown tokens surface verbatim, matching the previous
 * behavior so new backend reasons stay legible.
 */
function resumeRejectionMessage(detail: string | null, projectDir: string): string {
  switch (detail) {
    case "session_live_in_terminal":
      return "This session is open in a terminal. Close it there, then resume.";
    case "session_live_elsewhere":
      return "This session is live on another card.";
    default:
      return detail ?? `Could not resume session for "${projectDir}".`;
  }
}

// SESSION_STATE payload shape lives in tugcast's `build_session_state_frame`:
// `{ tug_session_id: string, state: "pending"|"spawning"|"live"|"errored"|"closed", detail?: string }`.
interface SessionStateMessage {
  tugSessionId: string;
  state: string;
  detail: string | null;
}

function parseSessionStateFrame(payload: Uint8Array): SessionStateMessage | null {
  try {
    const json = new TextDecoder().decode(payload);
    const raw = JSON.parse(json) as Record<string, unknown>;
    const tugSessionId = raw.tug_session_id;
    const state = raw.state;
    const detail = raw.detail;
    if (typeof tugSessionId !== "string" || typeof state !== "string") {
      return null;
    }
    return {
      tugSessionId,
      state,
      detail: typeof detail === "string" ? detail : null,
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Reason a `restoreSessions` call is happening. Surfaced on the
 * `restore.fired_resume_spawns` lifecycle log so traces distinguish the
 * one-time startup pass from reconnect-driven re-asserts, and carried onto
 * every spawn the pass sends, so each card it restores reloads for it.
 */
export type RestoreReason = ReloadReason;

export interface RestoreOptions {
  readonly reason?: RestoreReason;
  /**
   * The cards this pass is for. Defaults to the ACTIVE deck's session cards,
   * which is every caller but one: {@link restoreSpaceSessions} passes the
   * subset of a just-activated workspace's cards the bindings cache could not
   * answer for, so the round trip asks about those and nothing else.
   */
  readonly cardIds?: ReadonlySet<string>;
  /**
   * A same-server reconnect's pass ([B03]). A card whose stores still stand
   * for the ledger row's session is re-bound — a `rebind` spawn that reads
   * nothing — instead of restored; the pass also covers every card this page
   * holds stores for, a parked workspace's included, since none of them is
   * held for the new socket until it asks. (A body page mirrors the shell's
   * bindings and holds stores for its own card alone, so it re-binds only
   * that one.) A card with no stores restores as before, for the
   * reason its own restore in flight was sent with, else `reason`; so does
   * one whose read the drop cut short, rebuilt and read again for the reason
   * its first read was made.
   */
  readonly rebind?: boolean;
  /**
   * The shell's reconnect pass ({@link reassertOnReconnect}). A body card is
   * passed over: its body reconnects and re-asserts the card on its own, so
   * the shell has nothing to send it.
   */
  readonly reassert?: boolean;
}

/**
 * Re-assert session bindings for every session card in the deck that the
 * server's ledger has a binding for. Sends a `list_card_bindings`
 * CONTROL request and dispatches `spawn_session(mode=resume)` per
 * matching deck card on the response. Callers should invoke after
 * `DeckManager` has loaded the layout — typically right after
 * `initActionDispatch` in `main.tsx`.
 *
 * Idempotent across calls. The module-level
 * `installRegistrySubscriptions` guard ensures the binding-arrival and
 * SESSION_STATE subscribers are wired exactly once even when this
 * function runs again on reconnect; `fireRestore` itself clears any
 * stale per-card timer before arming a new one, so a re-fire after a
 * previous restore is well-defined.
 */
export function restoreSessions(
  deck: Pick<DeckManager, "getSnapshot">,
  connection: TugConnection,
  opts?: RestoreOptions,
): void {
  installRegistrySubscriptions(connection);

  const rebind = opts?.rebind === true;
  const deckCardIds =
    opts?.cardIds ??
    new Set([
      ...deck
        .getSnapshot()
        .cards.filter((c) => c.componentId === SESSION_COMPONENT_ID)
        .map((c) => c.id),
      ...(rebind
        ? [...cardSessionBindingStore.getSnapshot().keys()].filter(
            (id) => cardServicesStore.getServices(id) !== null,
          )
        : []),
    ]);
  // A body acts for its own card alone ([L38]). Its deck can be its whole
  // workspace's (an arrangement body's, `createDeckView`), and the Cards
  // card's body is handed every card's bindings row, so a body pass that took
  // every Session card of its deck resumed sessions other pages own — and the
  // shell, sent acks it never asked for, built stores for a parked workspace's
  // cards that no page draws. A body only ever holds stores for its own card,
  // so nothing it re-asserted on purpose is lost.
  const sessionCardIds: ReadonlySet<string> = page.isBody
    ? page.cardId !== null && deckCardIds.has(page.cardId)
      ? new Set([page.cardId])
      : new Set()
    : deckCardIds;
  if (sessionCardIds.size === 0) {
    // No dev cards to restore — the pass is trivially settled.
    restorePassGate._settle();
    // Ask anyway, for the CACHE. `spaceBindingsLedgerStore` is filled by this
    // frame and by nothing else, and the case where the active workspace has
    // no session cards is exactly the case where a parked one's cards most
    // need answering ([P08]): without the request the cache stays empty, and
    // the first switch to a session-bearing workspace pays a round trip and
    // the picker flash the cache exists to prevent (Risk R02). The frame is
    // one control request at boot and the response is read by both.
    connection.sendControlFrame("list_card_bindings", {});
    return;
  }

  // Backstop: settle the pass gate even if `list_card_bindings_ok`
  // never lands, so an unbound session card is not stranded on the
  // restore placeholder. Cleared in the response handler below; a
  // late fire is a harmless no-op (`_settle` is idempotent).
  const releasePass = restorePassCards._hold(sessionCardIds);
  const passSettleTimeout = setTimeout(() => {
    restorePassGate._settle();
    releasePass();
  }, RESTORE_PASS_SETTLE_TIMEOUT_MS);

  // Subscribe once for the matching response, then drop the
  // subscription. The bus is process-global, so we filter by the
  // deck's dev cards here.
  const reason = opts?.reason ?? "launch";
  const unsubscribe = subscribeToListCardBindingsOk(({ bindings }) => {
    unsubscribe();
    clearTimeout(passSettleTimeout);
    let resumedCount = 0;
    let freshCount = 0;
    let rebindCount = 0;
    // Track which cards we've already fired for. Multiple ledger rows
    // can map to the same card_id (sequential sessions on that card);
    // the wire orders rows newest-first by `last_used_at`, so the
    // first match per card_id wins.
    const fired = new Set<string>();
    // The shown cards whose page this pass makes, for the restore gate's
    // total (`restore-gate-roster.ts`).
    const shown: string[] = [];
    // The card the user is looking at sends its spawn first, then the other
    // panes' shown cards, then the rest: tugcast starts a few sessions'
    // processes at a time in the order their spawns arrive, so this order is
    // the order the cards come up in.
    const rank = restoreRanks(deck.getSnapshot());
    const ordered = [...bindings].sort(
      (a, b) => rankOf(rank, a) - rankOf(rank, b),
    );
    for (const binding of ordered) {
      if (!isCardBinding(binding)) continue;
      if (!sessionCardIds.has(binding.card_id)) continue;
      if (fired.has(binding.card_id)) continue;
      fired.add(binding.card_id);
      if (opts?.reassert === true && isBodyCard(binding.card_id)) continue;
      let cardReason = rebind
        ? (sessionRestoreRegistry.get(binding.card_id)?.reason ?? reason)
        : reason;
      if (rebind && holdsStoresFor(binding.card_id, binding.session_id)) {
        const services = cardServicesStore.getServices(binding.card_id)!;
        // A session born on this card (`new`) has no transcript on disk for
        // the drop to have cut short: its stores hold every frame since its
        // spawn. Its first replay can close as a shadowed bracket over the
        // card's first turn, which is not a replay the card had, so
        // `replayEverCompleted` alone would rebuild a card that lost nothing.
        if (
          services.codeSessionStore.getSnapshot().replayEverCompleted ||
          cardSessionBindingStore.getBinding(binding.card_id)?.sessionMode === "new"
        ) {
          fireRebind(binding.card_id, binding.session_id, binding.project_dir, connection);
          rebindCount += 1;
          continue;
        }
        // The drop cut the card's read short: its stores hold part of a
        // transcript and will not be sent the rest. They are rebuilt and read
        // again, for the reason the first read was made.
        cardReason = cardServicesStore.transcriptReason(binding.card_id) ?? cardReason;
        cardSessionBindingStore.clearBinding(binding.card_id);
      }
      // Resume when ANY of: (a) an on-disk JSONL transcript exists
      // (`has_jsonl` — the exact file a `mode=resume` spawn targets),
      // (b) the ledger recorded live turns (`turn_count > 0`), or (c) the
      // live supervisor still holds a subprocess entry (`is_alive`). Case
      // (c) covers the **in-flight first turn**: the user submitted, claude
      // is mid-response or blocked on a permission/question control_request,
      // but no turn has committed to JSONL yet — resuming hands the card back
      // to the same tugcode subprocess so the in-flight snapshot path
      // delivers the partial assistant text and any pending
      // `control_request_forward`. Without `is_alive` we'd take the
      // fresh-spawn branch below and orphan the live session.
      //
      // `has_jsonl` is the primary, reliable content signal. `turn_count` was
      // the original proxy but is unsound: claude writes the JSONL itself, so
      // a session can carry a full transcript while the ledger's live
      // `record_turn` counter stays 0 (the turns never flowed through a live
      // `turn_complete`). Such a session has `turn_count === 0` yet is fully
      // resumable — gating on `turn_count` alone mis-routed it to `mode=new`,
      // whose `--session-id` collided with the existing JSONL and crash-looped
      // the card to `errored`. Keying on `has_jsonl` closes that hole; the
      // `turn_count`/`is_alive` clauses remain as conservative fallbacks for
      // an older server that emits neither the file-presence signal.
      const isAlive = binding.is_alive === true;
      const hasJsonl = binding.has_jsonl === true;
      if (hasJsonl || binding.turn_count > 0 || isAlive) {
        const made = restoreMakesShownPage(binding.card_id, () =>
          fireRestore(
            binding.card_id,
            binding.session_id,
            binding.project_dir,
            connection,
            cardReason,
            { title: null, turnCount: binding.turn_count },
          ),
        );
        if (made) shown.push(binding.card_id);
        resumedCount += 1;
      } else {
        // Card was bound to a project but no turn ever happened and
        // no live subprocess is holding mid-turn state (Start Fresh
        // + quit, or a shell-only / `/btw`-only session). claude has no
        // JSONL, so a `resume`-mode spawn would fail — but we still
        // PRESERVE the original `session_id`. A `new`-mode spawn under
        // the same id re-keys the session's durable non-JSONL content
        // (the shell ledger + the `/btw` history + the staged-context
        // queue, all keyed by `tug_session_id`) so a shell-only session's
        // rows survive relaunch instead of being orphaned under a fresh
        // UUID. Server-side `record_spawn` upserts on `session_id`, so the
        // existing row (name, created_at, tag) is updated in place.
        fireFreshSpawn(
          binding.card_id,
          binding.session_id,
          binding.project_dir,
          connection,
          cardReason,
        );
        freshCount += 1;
      }
    }
    // A card this page holds that the ledger no longer names has nothing to
    // re-bind to. It goes the way a restart takes every card: its binding is
    // cleared, its stores with it, and it falls to the picker.
    let unlistedCount = 0;
    if (rebind) {
      for (const cardId of sessionCardIds) {
        if (fired.has(cardId) || cardSessionBindingStore.getBinding(cardId) === undefined) continue;
        if (cardServicesStore.getServices(cardId) === null) continue;
        cardSessionBindingStore.clearBinding(cardId);
        unlistedCount += 1;
      }
    }
    restoreGateRoster.expect(shown);
    if (resumedCount > 0 || freshCount > 0 || rebindCount > 0 || unlistedCount > 0) {
      logSessionLifecycle("restore.fired_resume_spawns", {
        card_count: sessionCardIds.size,
        restore_count: resumedCount,
        fresh_spawn_count: freshCount,
        rebind_count: rebindCount,
        unlisted_count: unlistedCount,
        reason: rebind ? "same-server" : reason,
      });
    }
    // The startup restore pass has resolved: every card with a ledger
    // binding now has a `sessionRestoreRegistry` entry (or a fresh-spawn
    // in flight). An unbound card with neither is genuinely a fresh
    // card and may fall through to the picker.
    restorePassGate._settle();
    releasePass();
  });

  // Fire the request. `action-dispatch` decodes the response and
  // publishes onto `listCardBindingsOkBus`, which the subscription
  // above consumes.
  connection.sendControlFrame("list_card_bindings", {});
}

/**
 * Where each card of `deck` stands in a restore pass's order: the active
 * pane's active card at 0, every other pane's active card at 1. A card not
 * named is shown in no pane and comes after them all.
 */
export function restoreRanks(
  deck: Partial<Pick<DeckState, "panes" | "activePaneId">>,
): Map<string, number> {
  const rank = new Map<string, number>();
  for (const pane of deck.panes ?? []) {
    rank.set(pane.activeCardId, pane.id === deck.activePaneId ? 0 : 1);
  }
  return rank;
}

/** A binding row's place in a restore pass's order; the sort is stable, so
 *  rows of one rank keep the ledger's newest-first order. */
function rankOf(rank: ReadonlyMap<string, number>, row: unknown): number {
  const cardId = isCardBinding(row) ? row.card_id : undefined;
  return cardId === undefined ? 3 : (rank.get(cardId) ?? 2);
}

/**
 * Run `fire` — a `fireRestore` — and say whether it resumed a shown body
 * card: afterwards `cardId` is a body card its shell did not defer. Those
 * are the cards a restore pass names for the restore gate, which holds for
 * each from this moment and counts them in a total fixed when it opens. A
 * deferred card is not shown and does not restore until it is. A card whose
 * page already existed is named with the rest: it is handed its resume over
 * the page bus, and the gate waits for its page to say so
 * (`restore-gate-store.ts`), where leaving it out let its report arrive
 * after the gate had opened and move the total. In a body page there are no
 * body cards, so the body's own pass names nothing.
 */
function restoreMakesShownPage(cardId: string, fire: () => void): boolean {
  fire();
  return isBodyCard(cardId) && !isDeferredBody(cardId);
}

/**
 * Restore the session cards of a workspace that was just activated ([P08]).
 *
 * Called from `DeckManager.activateSpace` between the commit that swaps the
 * deck in and the `activateCard` that follows it — which is BEFORE React mounts
 * the incoming cards, and that timing is the whole point. `restorePassGate` is
 * one-shot and settled long ago, so a session card that mounts unbound with no
 * `sessionRestoreRegistry` expectation falls straight through to the project
 * picker. Firing from the cache here registers the expectation synchronously,
 * so the card's first paint is `SessionRestoring` rather than a picker that
 * flashes and is replaced (Risk R02).
 *
 * The cache is why this can be synchronous at all: the boot
 * `list_card_bindings_ok` lists every card id the ledger knows, not only the
 * active deck's, so a workspace nobody has opened this run is already answered
 * for. A card the cache CANNOT answer for is collected, and one round trip is
 * sent for exactly that set — the slow path, for a card bound in another app
 * run since this client's last frame.
 *
 * A card that is already bound, already restoring, or has no ledger row at all
 * is left alone. The last of those is a genuinely fresh card, and the picker is
 * the right answer for it.
 */
export function restoreSpaceSessions(
  deck: DeckManager,
  spaceDeck: DeckState,
  connection: TugConnection,
): void {
  installRegistrySubscriptions(connection);

  const unanswered = new Set<string>();
  let resumedCount = 0;
  let freshCount = 0;
  let aheadCount = 0;
  const shown: string[] = [];

  for (const card of spaceDeck.cards) {
    if (card.componentId !== SESSION_COMPONENT_ID) continue;
    const cardId = card.id;
    if (cardSessionBindingStore.getBinding(cardId) !== undefined) continue;
    // Resumed ahead while its workspace was parked, its binding not yet
    // landed: its page was handed the resume already, and a second would
    // replay it. Any other page with no binding (one a restarted tugcast
    // unbound) is handed its resume below, as before.
    if (resumedAhead(cardId)) {
      aheadCount += 1;
      continue;
    }
    // `fireFreshSpawn` registers a hold too, so this one test covers both a
    // restore and a fresh spawn already in flight.
    if (sessionRestoreRegistry.has(cardId)) continue;

    const row = spaceBindingsLedgerStore.get(cardId);
    if (row === undefined) {
      unanswered.add(cardId);
      continue;
    }
    // The same truth table `restoreSessions` reads a wire row by, and
    // deliberately the same: two answers to "resume or fresh-spawn?" would
    // eventually disagree, and the disagreement would be a card crash-looping
    // on a `--session-id` collision.
    if (rowResumes(row)) {
      const made = restoreMakesShownPage(cardId, () =>
        fireRestore(cardId, row.session_id, row.project_dir, connection, "restore-open", {
          title: null,
          turnCount: row.turn_count,
        }),
      );
      if (made) shown.push(cardId);
      resumedCount += 1;
    } else {
      fireFreshSpawn(cardId, row.session_id, row.project_dir, connection, "restore-open");
      freshCount += 1;
    }
  }
  restoreGateRoster.expect(shown);

  // Logged unconditionally, unlike the boot pass's line. A switch that fired
  // NOTHING is the interesting case here — it is what a card stranded on its
  // picker looks like from this side — and a line that only appears on the
  // happy path cannot tell "the pass decided to do nothing" from "the pass
  // never ran".
  logSessionLifecycle("restore.space_pass", {
    space_card_count: spaceDeck.cards.filter(
      (c) => c.componentId === SESSION_COMPONENT_ID,
    ).length,
    restore_count: resumedCount,
    fresh_spawn_count: freshCount,
    ahead_count: aheadCount,
    unanswered_count: unanswered.size,
    cached_rows: spaceBindingsLedgerStore.getSnapshot().size,
  });

  // The slow path: one round trip for the cards the cache could not answer.
  // `restoreSessions` settles the pass gate on the way through, which is
  // already settled and idempotent.
  if (unanswered.size > 0) {
    restoreSessions(deck, connection, {
      reason: "restore-open",
      cardIds: unanswered,
    });
  }
}

/**
 * Whether a card's ledger row is a session to resume rather than one to
 * spawn fresh: the one truth table a pass reads a cached row by.
 */
export function rowResumes(row: CardBinding): boolean {
  return row.has_jsonl === true || row.turn_count > 0 || row.is_alive === true;
}

/**
 * Cards make-ahead resumed ({@link resumeAhead}) whose binding has not
 * landed yet. Each leaves the set when its binding lands, so a card a
 * restarted tugcast later unbinds is restored again like any other.
 */
const aheadResumes = new Set<string>();
let aheadWatch: (() => void) | null = null;

/**
 * Resume a parked workspace's bound card ahead of its first visit: the
 * restore pass's own resume, handed to the card's page, and remembered so
 * the visit's pass does not resume it a second time.
 */
export function resumeAhead(cardId: string, row: CardBinding, connection: TugConnection): void {
  aheadResumes.add(cardId);
  aheadWatch ??= cardSessionBindingStore.subscribe(() => {
    for (const id of [...aheadResumes]) {
      if (cardSessionBindingStore.getBinding(id) !== undefined) aheadResumes.delete(id);
    }
  });
  fireRestore(cardId, row.session_id, row.project_dir, connection, "restore-open", {
    title: null,
    turnCount: row.turn_count,
  });
}

/** Whether `cardId` was resumed ahead and its page still stands to answer it. */
function resumedAhead(cardId: string): boolean {
  if (!aheadResumes.has(cardId) || !isBodyCard(cardId)) return false;
  const state = bodyCardsStore.stateOf(cardId);
  return state !== "failed" && state !== "evicted";
}

/**
 * Name, for the restore gate, the bound Session cards a workspace switch
 * has just asked for again after memory pressure evicted their pages
 * (`reviveWanted`, `body-shell.ts`). Their pages come back on the restore
 * path, each resuming its session, so the switch is an arrival like a
 * first visit: named here, they open one gate together, held to its floor
 * (`restore-gate-store.ts`), where each page raising it on its own opened
 * and dropped it once per card, a flash apiece. A card whose row would
 * spawn fresh holds nothing, as at a first visit.
 */
export function nameRevivedArrivals(cardIds: Iterable<string>): void {
  const named: string[] = [];
  for (const cardId of cardIds) {
    const row = spaceBindingsLedgerStore.get(cardId);
    if (row !== undefined && rowResumes(row) && isBodyCard(cardId) && !isDeferredBody(cardId)) named.push(cardId);
  }
  restoreGateRoster.expect(named);
}

/**
 * Answer a reconnect, as the shell and every body page do, by what it found
 * ([B03], [B04]). The connection classified it before the lifecycle fired the
 * event this runs from.
 *
 * - `same-server` — the bindings and stores the page holds are still good.
 *   Nothing is cleared or disposed; every card is re-asserted for the new
 *   socket, and a card whose stores stood is re-bound rather than reloaded.
 *   Each such store is in `restoring` from its own reconnect handler and
 *   settles on its rebind ack.
 * - `server-restart` — bindings held against a dead server would route frames
 *   the new one never sends, so they are cleared, every store with them, and
 *   the cards restore for that reason.
 *
 * In a body page it re-asserts the page's own card only (`restoreSessions`).
 *
 * Returns the kind it acted on.
 */
export function reassertOnReconnect(
  deck: Pick<DeckManager, "getSnapshot">,
  connection: TugConnection,
): ReconnectKind {
  const kind = connection.serverIdentity.lastReconnect() ?? "server-restart";
  if (kind === "same-server") {
    restoreSessions(deck, connection, { reason: "launch", rebind: true, reassert: true });
  } else {
    cardSessionBindingStore.clearAll();
    restoreSessions(deck, connection, { reason: "server-restart", reassert: true });
  }
  return kind;
}

/**
 * Whether this page holds stores for `cardId` built for `sessionId` — the
 * card's address or its seat — so a same-server reconnect can keep them.
 */
function holdsStoresFor(cardId: string, sessionId: string): boolean {
  const binding = cardSessionBindingStore.getBinding(cardId);
  if (binding === undefined) return false;
  if (binding.tugSessionId !== sessionId && binding.seatedSessionId !== sessionId) {
    return false;
  }
  return cardServicesStore.getServices(cardId) !== null;
}

/**
 * Re-assert a card whose stores stood through a same-server reconnect: a
 * `spawn_session(mode=resume)` the server answers by re-holding the session for
 * this socket ([B03]). Sent as a `rebind`, so the ack settles the store and
 * reads nothing. No restore hold is registered: the card is bound and shows its
 * transcript throughout, and a refusal or a lost ack leaves it as a dropped
 * socket would, for the next reconnect to answer.
 */
function fireRebind(
  cardId: string,
  tugSessionId: string,
  projectDir: string,
  connection: TugConnection,
): void {
  const lineId = resumeSpawnLine(tugSessionId);
  const tag = provisionSpawnTag(lineId ?? tugSessionId);
  sendSpawnSession(connection, cardId, tugSessionId, projectDir, "resume", "rebind", tag, lineId);
}

function isCardBinding(value: unknown): value is CardBinding {
  if (value === null || typeof value !== "object") return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.card_id === "string" &&
    obj.card_id.length > 0 &&
    typeof obj.session_id === "string" &&
    obj.session_id.length > 0 &&
    typeof obj.project_dir === "string" &&
    obj.project_dir.length > 0 &&
    typeof obj.turn_count === "number"
  );
}

/**
 * Spawn a fresh (JSONL-less) claude session on a card. Used by
 * `restoreSessions` for zero-turn rows: the previous session never had
 * any Claude turns (so there's no JSONL to resume), but the card was
 * bound to a session whose id keys durable non-JSONL content — the
 * shell ledger, the `/btw` history, the staged-context queue. Also used
 * by ConfigureTug's "Start" gesture, which hands the wizard's
 * projects folder straight to a freshly-added card (a minted session id)
 * rather than dropping the user into the picker to say it again.
 *
 * PRESERVES the original `session_id` (passed in, not minted): a
 * `new`-mode spawn re-uses the id so that content re-keys to the same
 * session on relaunch instead of being orphaned under a fresh UUID
 * (the shell-only-session data-loss bug). Server-side `record_spawn`
 * upserts on `session_id` (`ON CONFLICT(session_id) DO UPDATE`), so the
 * existing ledger row — name, created_at, tag — survives untouched.
 *
 * Registers a `sessionRestoreRegistry` hold for the pre-binding window.
 * Without it, `restorePassGate` settles the instant this pass
 * resolves and the still-unbound card falls straight through to the
 * project picker — its `TugSheet` flashing for the `spawn_session`
 * round-trip. The hold keeps the card on the quiet `SessionRestoring`
 * backdrop instead. It clears on binding arrival (success), on a
 * `spawn_session_error` via `notifySpawnRejected` (rejection), or on
 * the timeout backstop. A `new`-mode spawn has no JSONL to replay, so
 * the hold spans only the bind round-trip — typically single-digit
 * milliseconds, below the placeholder's panel-reveal budget, so a
 * healthy fresh spawn shows only the quiet backdrop.
 *
 * `provisioned` is the line and callsign the shell handed over with the card.
 * A card's page starts with an empty line store, so it cannot find them for
 * itself.
 */
export function fireFreshSpawn(
  cardId: string,
  tugSessionId: string,
  projectDir: string,
  connection: TugConnection,
  reason: ReloadReason,
  provisioned?: { lineId: string; tag: string },
): void {
  // A card that becomes a body spawns there, its opening command with it, on
  // the line the shell holds for the session.
  if (
    handOffToBody(cardId, () => {
      const openingCommand = drainOpeningCommand(cardId);
      const lineId = provisionSpawnLine(tugSessionId, provisioned?.lineId);
      return {
        kind: "fresh",
        tugSessionId,
        projectDir,
        reason,
        lineId,
        tag: provisionSpawnTag(lineId, provisioned?.tag),
        ...(openingCommand !== undefined ? { openingCommand } : {}),
      };
    })
  ) {
    return;
  }
  // Drop any prior in-flight restore timer before arming a new hold.
  sessionRestoreRegistry._clear(cardId);
  // Stamp the restore-start clock — the `SessionRestoring` placeholder
  // delay-gates its centered panel on this, so a fast fresh spawn
  // shows only the backdrop and a slow one explains itself.
  restoreStartedAt.set(cardId, Date.now());
  // A zero-turn binding is a conversation that has not started yet, and it
  // keeps the line and callsign it was born with: the ones handed over with
  // the card, else the ones this page's stores hold from the bindings. A line
  // is minted here only for a session neither knows, such as a card just added.
  const lineId = provisionSpawnLine(tugSessionId, provisioned?.lineId);
  const tag = provisionSpawnTag(lineId, provisioned?.tag);
  sendSpawnSession(
    connection,
    cardId,
    tugSessionId,
    projectDir,
    "new",
    reason,
    tag,
    lineId,
    undefined,
    undefined,
    // And its own engine. A card just added has none, and takes the default.
    readCardEngine(cardId) ?? undefined,
  );
  // The expectation is cleared by the binding that answers it, and that
  // subscription is this module's to stand wherever one is registered: a
  // body handed a `resume` or a `fresh` fires here without ever running a
  // restore pass, and without it the entry outlived the restore until its
  // timeout, the card saying its restore was still to come all that while.
  installRegistrySubscriptions(connection);
  sessionRestoreRegistry._register(
    cardId,
    { tugSessionId, projectDir, reason, fresh: true },
    () => {
      // Timeout backstop: no `spawn_session_ok`, no rejection. Drop
      // the hold and retry — the ledger row is preserved server-side,
      // and a card that has to wait for the user to relaunch the app
      // is a card that was lost.
      if (!sessionRestoreRegistry.has(cardId)) return;
      sessionRestoreRegistry._clear(cardId);
      logSessionLifecycle("restore.fresh_spawn_timed_out", {
        card_id: cardId,
        tug_session_id: tugSessionId,
        project_dir: projectDir,
        timeout_ms: RESTORE_TIMEOUT_MS,
      });
      scheduleRestoreRetry({
        cardId,
        tugSessionId,
        projectDir,
        connection,
        mode: "new",
        reason,
        onExhausted: () => {},
      });
    },
  );
}

/**
 * The picker's New: a fresh session in `cardId` on a new line. Provisions the
 * line and its callsign — or takes the ones `provisioned` names, when another
 * page already minted them for this spawn — and sends `spawn_session` with
 * `"new"`. No restore hold: the card is already showing its picker's
 * departure, and the spawn ack binds it.
 */
export function fireNewSpawn(
  cardId: string,
  tugSessionId: string,
  projectDir: string,
  connection: TugConnection,
  reason: ReloadReason,
  provisioned?: { lineId: string; tag: string },
): void {
  // A card that becomes a body spawns there, on the line minted here.
  if (
    handOffToBody(cardId, () => {
      const lineId = provisionSpawnLine(tugSessionId, provisioned?.lineId);
      return {
        kind: "new",
        tugSessionId,
        projectDir,
        reason,
        lineId,
        tag: provisionSpawnTag(lineId, provisioned?.tag),
      };
    })
  ) {
    return;
  }
  const lineId = provisionSpawnLine(tugSessionId, provisioned?.lineId);
  sendSpawnSession(
    connection,
    cardId,
    tugSessionId,
    projectDir,
    "new",
    reason,
    provisionSpawnTag(lineId, provisioned?.tag),
    lineId,
  );
}

/**
 * A `spawn_session_ok` this page sent no spawn for, for `cardId`: hand the
 * card to its body with a `restore`, so its session is held in its own page
 * rather than by stores the shell would build. True when the card is now a
 * body card. False — doing nothing — without body views, for a card already
 * a body card, for one a restore pass is still deciding (that pass hands it
 * off itself), and for one no workspace's deck holds.
 *
 * tugcast sends every spawn ack to every page, so the shell sees acks for
 * spawns another page sent. Written as the binding, such an ack built a
 * pageless card's stores in the shell, where under body views nothing draws
 * a card, and every later route to a page then refused the card as bound.
 * `restore` rather than the ack's ids: the body reads the ledger and resumes
 * the same session, which tugcast re-holds for the same card.
 */
export function handOffUnaskedAck(cardId: string): boolean {
  if (!hostCapabilitiesStore.get().bodyViews) return false;
  if (bodyCardsStore.has(cardId)) return false;
  if (restorePassCards.has(cardId) || sessionRestoreRegistry.has(cardId)) return false;
  return handOffToBody(cardId, () => ({ kind: "restore" }));
}

/**
 * Send the `spawn_session(mode=resume)` frame and register the
 * restore expectation. Shared between startup restore and the
 * picker's Retry button.
 */
export function fireRestore(
  cardId: string,
  tugSessionId: string,
  projectDir: string,
  connection: TugConnection,
  reason: ReloadReason,
  display?: ResumeDisplayMetadata,
): void {
  // A card that becomes a body resumes there.
  if (
    handOffToBody(cardId, () => ({
      kind: "resume",
      tugSessionId,
      projectDir,
      reason,
      ...(display !== undefined ? { display } : {}),
    }))
  ) {
    return;
  }
  // If a previous restore was in flight (Retry after cancel/timeout),
  // drop the old timer before arming a new one.
  sessionRestoreRegistry._clear(cardId);
  // Stamp the restore-start clock — the `SessionRestoring` placeholder
  // delay-gates its panel on this. Re-stamped on a Retry / reconnect
  // re-fire so the budget always runs from the live attempt.
  restoreStartedAt.set(cardId, Date.now());
  // Stamp the progress facts so the in-body affordance is informative
  // from its first paint, before any frame exists (Spec S03 of the
  // resume-performance plan).
  if (display !== undefined) {
    resumeDisplayMetadata.set(cardId, display);
  } else {
    resumeDisplayMetadata.delete(cardId);
  }
  // Resume: reuse the row's tag (from the store, seeded on listing/binding), or
  // mint one to backfill a legacy tagless row.
  //
  // The line is offered only when the deck knows one: a resume of a session
  // the external scan discovered has a line already, and the ledger is the one
  // that holds it ([P07]).
  const lineId = resumeSpawnLine(tugSessionId);
  const tag = provisionSpawnTag(lineId ?? tugSessionId);
  sendSpawnSession(
    connection,
    cardId,
    tugSessionId,
    projectDir,
    "resume",
    reason,
    tag,
    lineId,
  );
  // The expectation is cleared by the binding that answers it, and that
  // subscription is this module's to stand wherever one is registered: a
  // body handed a `resume` or a `fresh` fires here without ever running a
  // restore pass, and without it the entry outlived the restore until its
  // timeout, the card saying its restore was still to come all that while.
  installRegistrySubscriptions(connection);
  sessionRestoreRegistry._register(
    cardId,
    { tugSessionId, projectDir, reason },
    () => {
      // Timeout: no ack, no error. Retry rather than dropping the card
      // — the picker is where this ends only once the budget is spent.
      if (!sessionRestoreRegistry.has(cardId)) return;
      sessionRestoreRegistry._clear(cardId);
      logSessionLifecycle("restore.timed_out", {
        card_id: cardId,
        tug_session_id: tugSessionId,
        project_dir: projectDir,
        timeout_ms: RESTORE_TIMEOUT_MS,
      });
      scheduleRestoreRetry({
        cardId,
        tugSessionId,
        projectDir,
        connection,
        mode: "resume",
        reason,
        ...(display !== undefined ? { display } : {}),
        onExhausted: () => {
          pickerNoticeStore.set(cardId, {
            category: "restore_timed_out",
            message: `Could not restore "${projectDir}" after several attempts.`,
            staleTugSessionId: tugSessionId,
            staleProjectDir: projectDir,
          });
        },
      });
    },
  );
}

/**
 * User clicked Cancel in `SessionRestoring`. Clear the in-flight
 * expectation and drop to the picker with a `restore_canceled`
 * notice. Per design: server state is preserved — no `close_session`
 * frame fires, so next reload will retry the restore from the ledger.
 */
export function cancelSessionRestore(cardId: string): void {
  const expectation = sessionRestoreRegistry.get(cardId);
  if (expectation === undefined) return;
  sessionRestoreRegistry._clear(cardId);
  // The user asked to stop. An automatic retry firing after that
  // would be the card overruling them.
  cancelRestoreRetry(cardId);
  pickerNoticeStore.set(cardId, {
    category: "restore_canceled",
    message: `Canceled restore of "${expectation.projectDir}".`,
    staleTugSessionId: expectation.tugSessionId,
    staleProjectDir: expectation.projectDir,
  });
  logSessionLifecycle("restore.user_canceled", {
    card_id: cardId,
    tug_session_id: expectation.tugSessionId,
  });
}

/**
 * Drop a card's in-flight restore / fresh-spawn hold because tugcast
 * rejected its `spawn_session` outright — a `spawn_session_error`
 * CONTROL frame, e.g. the project directory no longer exists.
 *
 * Clears the `sessionRestoreRegistry` entry so `SessionCardContent` falls
 * through from the `SessionRestoring` placeholder to the project picker,
 * which surfaces the rejection (read live from `sessionSpawnErrorStore`) as
 * its own inline alert inside the sheet — one surface, not a banner layered
 * behind the picker.
 *
 * A no-op when the card has no registry entry: a rejection that races
 * a card the user never had on a restore hold simply does nothing.
 */
export function notifySpawnRejected(cardId: string): void {
  sessionRestoreRegistry._clear(cardId);
  // Refused: no ack will come to take the reason it was sent for.
  forgetPendingReload(cardId);
  // An outright `spawn_session_error` (e.g. the project directory is
  // gone) is a fact about the world, not a race — retrying it would
  // just re-ask a question already answered.
  cancelRestoreRetry(cardId);
}
