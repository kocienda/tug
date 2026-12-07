/**
 * UsageStore — single-shot `/usage` request/response over the USAGE feeds.
 *
 * The `/usage` sheet asks tugcast for the subscription usage panel; tugcast runs
 * `claude -p "/usage"` and answers with a single `UsageSnapshot` on the USAGE
 * feed (0x90). This store sends the `USAGE_QUERY` (0x91) with a correlating
 * `requestId`, and resolves the response whose `request_id` matches. The panel
 * is account-global (not workspace-scoped), so a single app-level store serves
 * every card, reached through {@link UsageContext}.
 *
 * The raw panel text is parsed into {@link UsageData} by {@link parseUsageText}
 * so the reactive snapshot the sheet reads is already graphical-ready.
 *
 * Every open asks tugcast, which decides whether a kept result still answers:
 * it probes who is signed in first and reuses a result only for the account it
 * was fetched as, so a switch made outside Tug is never answered with the old
 * account's panel. A request is never left waiting: one made while the socket
 * is down is sent again when it comes back, and one with no answer by
 * {@link ANSWER_DEADLINE_MS} becomes an error the sheet's Refresh can retry.
 *
 * **Laws:** [L02] external state enters React through `useSyncExternalStore`.
 *
 * @module lib/usage-store
 */

import { Subscribable } from "./subscribable";
import { FeedStore } from "./feed-store";
import { FeedId } from "../protocol";
import type { TugConnection } from "../connection";
import { parseUsageText, type UsageData } from "./usage-parse";

/** Lifecycle of the current/last `/usage` request. */
export type UsagePhase = "idle" | "loading" | "ready" | "error";

/** Reactive snapshot the sheet renders via `useSyncExternalStore`. */
export interface UsageStoreSnapshot {
  phase: UsagePhase;
  /** Correlation id of the in-flight (or last) request; `null` before any. */
  requestId: string | null;
  /** Parsed panel when `phase === "ready"`. */
  data: UsageData | null;
  /** Raw `claude -p "/usage"` text when ready (for diagnostics / fallback). */
  rawText: string | null;
  /** Human-readable error when `phase === "error"`. */
  error: string | null;
  /**
   * The account the last answered fetch ran as — whose usage `data` is. Kept
   * across a reload, like `data`, so the line doesn't blink out on Refresh.
   */
  account: UsageAccount | null;
}

/** The Claude account a usage fetch ran as (from `claude auth status`). */
export interface UsageAccount {
  email: string | null;
  subscriptionType: string | null;
}

const IDLE_SNAPSHOT: UsageStoreSnapshot = Object.freeze({
  phase: "idle",
  requestId: null,
  data: null,
  rawText: null,
  error: null,
  account: null,
});

/** Wire shape of a `UsageSnapshot` frame (mirrors tugcast-core). */
interface UsageWireFrame {
  request_id: string;
  ok: boolean;
  text: string;
  error?: string;
  account: UsageAccount | null;
}

function parseWire(payload: unknown): UsageWireFrame | null {
  if (typeof payload !== "object" || payload === null) return null;
  const p = payload as Record<string, unknown>;
  if (typeof p.request_id !== "string") return null;
  return {
    request_id: p.request_id,
    ok: p.ok === true,
    text: typeof p.text === "string" ? p.text : "",
    error: typeof p.error === "string" ? p.error : undefined,
    account: parseAccount(p.account),
  };
}

function parseAccount(raw: unknown): UsageAccount | null {
  if (typeof raw !== "object" || raw === null) return null;
  const a = raw as Record<string, unknown>;
  const email = typeof a.email === "string" && a.email.length > 0 ? a.email : null;
  const subscriptionType =
    typeof a.subscription_type === "string" && a.subscription_type.length > 0
      ? a.subscription_type
      : null;
  if (email === null && subscriptionType === null) return null;
  return { email, subscriptionType };
}

/**
 * How long a request may go unanswered before it is an error. tugcast bounds
 * its own work at 35 s (a 5 s auth probe and a 30 s `/usage` run), so an
 * answer later than this is one that was lost, not one that is slow.
 */
export const ANSWER_DEADLINE_MS = 45_000;

/** What a request that ran past {@link ANSWER_DEADLINE_MS} reads as. */
export const NO_ANSWER_ERROR = "Usage didn't answer. Try Refresh.";

/** Arm a one-shot timer; returns its cancel. A seam for tests. */
export type ScheduleFn = (fn: () => void, ms: number) => () => void;

const defaultSchedule: ScheduleFn = (fn, ms) => {
  const id = setTimeout(fn, ms);
  return () => clearTimeout(id);
};

export class UsageStore extends Subscribable {
  private _snapshot: UsageStoreSnapshot = IDLE_SNAPSHOT;
  private readonly _connection: TugConnection;
  private readonly _feedStore: FeedStore;
  private readonly _unsubscribeFeed: () => void;
  private readonly _unsubscribeDisconnect: () => void;
  private _lastPayloadRef: unknown = undefined;
  private _seq = 0;
  private _force = false;
  private readonly _schedule: ScheduleFn;
  private _cancelDeadline: (() => void) | null = null;

  constructor(connection: TugConnection, schedule: ScheduleFn = defaultSchedule) {
    super();
    this._connection = connection;
    this._schedule = schedule;
    // USAGE carries no workspace_key — account-global, intentionally unfiltered.
    this._feedStore = new FeedStore(connection, [FeedId.USAGE]);
    this._unsubscribeFeed = this._feedStore.subscribe(() => this._onFeedUpdate());
    // An answer addressed to the page before a reconnect is gone with the old
    // socket, and a request made while it was down was never sent; either way
    // the request still waiting goes out again on the new one.
    this._unsubscribeDisconnect = connection.onDisconnectState((state) => {
      if (!state.disconnected && this._snapshot.phase === "loading") this._send();
    });
  }

  private _onFeedUpdate(): void {
    const payload = this._feedStore.getSnapshot().get(FeedId.USAGE);
    if (payload === this._lastPayloadRef) return;
    this._lastPayloadRef = payload;

    const wire = parseWire(payload);
    if (wire === null) return;
    // Only accept the response correlated to the in-flight request.
    if (wire.request_id !== this._snapshot.requestId) return;
    this._clearDeadline();

    if (!wire.ok) {
      this._set({
        phase: "error",
        requestId: wire.request_id,
        data: null,
        rawText: wire.text.length > 0 ? wire.text : null,
        error: wire.error ?? "Couldn't load usage.",
        account: wire.account,
      });
      return;
    }
    this._set({
      phase: "ready",
      requestId: wire.request_id,
      data: parseUsageText(wire.text),
      rawText: wire.text,
      error: null,
      account: wire.account,
    });
  }

  /**
   * Request the usage panel. tugcast answers a plain request from a result it
   * kept for the same account, if it is recent; `force` is an explicit
   * Refresh, which asks for a fresh run. A new request supersedes one still
   * waiting, so Refresh is never blocked by an answer that is not coming.
   */
  requestUsage(force = false): void {
    this._seq += 1;
    const requestId = `usage-${this._seq}`;
    this._force = force;
    this._set({
      phase: "loading",
      requestId,
      data: this._snapshot.data,
      rawText: this._snapshot.rawText,
      error: null,
      account: this._snapshot.account,
    });
    this._send();
    this._clearDeadline();
    this._cancelDeadline = this._schedule(() => this._onDeadline(requestId), ANSWER_DEADLINE_MS);
  }

  /** Send the waiting request. A refusal (socket down) is retried on reconnect. */
  private _send(): void {
    const requestId = this._snapshot.requestId;
    if (requestId === null) return;
    const bytes = new TextEncoder().encode(JSON.stringify({ requestId, force: this._force }));
    this._connection.trySend(FeedId.USAGE_QUERY, bytes);
  }

  private _onDeadline(requestId: string): void {
    this._cancelDeadline = null;
    if (this._snapshot.phase !== "loading" || this._snapshot.requestId !== requestId) return;
    this._set({ ...this._snapshot, phase: "error", error: NO_ANSWER_ERROR });
  }

  private _clearDeadline(): void {
    this._cancelDeadline?.();
    this._cancelDeadline = null;
  }

  private _set(next: UsageStoreSnapshot): void {
    this._snapshot = next;
    this.notify();
  }

  getSnapshot = (): UsageStoreSnapshot => this._snapshot;

  /**
   * Test seam — apply a `UsageSnapshot` as if it had landed on the feed,
   * bypassing the connection and the request_id gate. Mirrors
   * `GitDiffStore._ingestForTest`.
   * @internal
   */
  _ingestForTest(payload: unknown): void {
    const wire = parseWire(payload);
    if (wire === null) throw new Error("UsageStore._ingestForTest: malformed payload");
    if (!wire.ok) {
      this._set({
        phase: "error",
        requestId: wire.request_id,
        data: null,
        rawText: wire.text.length > 0 ? wire.text : null,
        error: wire.error ?? "Couldn't load usage.",
        account: wire.account,
      });
      return;
    }
    this._set({
      phase: "ready",
      requestId: wire.request_id,
      data: parseUsageText(wire.text),
      rawText: wire.text,
      error: null,
      account: wire.account,
    });
  }

  dispose(): void {
    this._clearDeadline();
    this._unsubscribeDisconnect();
    this._unsubscribeFeed();
    this._feedStore.dispose();
    this.clearListeners();
  }
}
