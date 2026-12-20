/**
 * LookoutStore — the user's open GitHub pull requests, as tugcast last read
 * them.
 *
 * tugcast publishes one `LOOKOUT` frame (0xe0) per read on a snapshot watch,
 * so a page that connects later is handed the latest reading the moment it
 * subscribes, and every page holds the same one. This store parses that frame
 * into {@link LookoutSnapshot}; the card, the notifier and the hand-off all
 * read this one snapshot and ask GitHub nothing of their own.
 *
 * A read runs only when one is asked for, on `LOOKOUT_INPUT` (0xe1):
 * {@link LookoutStore.requestFirstRead} on the card's first load and
 * {@link LookoutStore.refresh} on Refresh. tugcast coalesces asks that arrive
 * while a read is running, so pressing Refresh twice is still one read after
 * the one in flight.
 *
 * **Laws:** [L02] external state enters React through `useSyncExternalStore`;
 * the snapshot is replaced, never mutated, so `getSnapshot` is stable between
 * frames.
 *
 * @module lib/lookout-store
 */

import { Subscribable } from "./subscribable";
import { FeedId } from "../protocol";
import type { TugConnection } from "../connection";
import { getConnection } from "./connection-singleton";

/** What the host's `gh` can do, as tugcast's probe found it. */
export type GhStateName = "missing" | "signedOut" | "signedIn" | "unknown";

export interface LookoutGh {
  state: GhStateName;
  /** Where `gh` is; absent when it is missing. */
  path: string | null;
  /** The signed-in account, when `gh` named one. */
  account: string | null;
  /** `gh`'s own words when it is signed out or did not say. */
  detail: string | null;
  /** The command that fixes this state, run in a terminal. */
  offer: string | null;
}

export type CheckOutcome = "pending" | "passed" | "failed" | "cancelled" | "skipped" | "neutral";

export interface LookoutCheck {
  name: string;
  workflow: string | null;
  outcome: CheckOutcome;
  /** The job id `gh run view --job` takes; null for a commit status. */
  jobId: number | null;
  runId: number | null;
  url: string | null;
}

export interface LookoutPr {
  /** `owner/repo`. */
  repo: string;
  number: number;
  title: string;
  url: string;
  isDraft: boolean;
  headRef: string;
  headOid: string;
  baseRef: string;
  /** `MERGEABLE`, `CONFLICTING` or `UNKNOWN`. */
  mergeable: string;
  /** `APPROVED`, `CHANGES_REQUESTED`, `REVIEW_REQUIRED`, or null. */
  reviewDecision: string | null;
  updatedAt: string;
  /** GitHub's roll-up of every check, or null when there are none. */
  checksState: string | null;
  checks: LookoutCheck[];
  /** Checks past the 100 a read carries, counted rather than shown. */
  checksHidden: number;
  /** The open projects whose `origin` is this PR's repo. */
  projects: string[];
  /** The session this PR is tied to, or null when nothing ties it. */
  session: LookoutSession | null;
}

/**
 * How the card's reads are caused: GitHub's event stream for each open PR
 * and a read every 30 s while a PR's checks are running (`automatic`), or
 * only the first load and Refresh (`manual`).
 */
export type LookoutMode = "automatic" | "manual";

/**
 * How the checks timer stands in Automatic: reading every 30 s while checks
 * run (`running`), waiting for checks to start (`idle`), or stopped at its
 * 6 h horizon until Refresh (`stopped`).
 */
export type LookoutTimer = "running" | "idle" | "stopped";

/**
 * The session a PR is tied to: the one whose `gh pr create` opened it
 * (`created`), else the line whose `/push` receipt named its head branch
 * (`pushed`). A private session is never named.
 */
export interface LookoutSession {
  /** The segment that did the act. */
  sessionId: string;
  lineId: string;
  callsign: string | null;
  name: string | null;
  via: "created" | "pushed";
}

export interface LookoutRepo {
  nameWithOwner: string;
  projects: string[];
}

export interface LookoutSnapshot {
  /** A frame has arrived from tugcast. False until the first one does. */
  received: boolean;
  /** A read is running now. */
  reading: boolean;
  /** When the last read finished, ms since the epoch; null before the first. */
  readAtMs: number | null;
  /**
   * When the PRs on show were read; null while none came from a good read.
   * A failed read keeps the last PRs, and this says how old they are.
   */
  prsReadAtMs: number | null;
  /** Null until the first read probes `gh`. */
  gh: LookoutGh | null;
  repos: LookoutRepo[];
  prs: LookoutPr[];
  /** Open PRs the search matched past those a read carries. */
  prsHidden: number;
  /** Why the last read failed, in the words that came back. */
  error: string | null;
  rateLimit: { cost: number; remaining: number } | null;
  /** The update mode, or null before the first frame says. */
  mode: LookoutMode | null;
  /** How the timer stands; null in Manual. */
  timer: LookoutTimer | null;
  /**
   * Why GitHub's event stream is off in Automatic, in GitHub's words, while
   * the timer runs alone; null while it listens, and in Manual.
   */
  eventsOff: string | null;
}

export const EMPTY_LOOKOUT_SNAPSHOT: LookoutSnapshot = Object.freeze({
  mode: null,
  timer: null,
  eventsOff: null,
  received: false,
  reading: false,
  readAtMs: null,
  prsReadAtMs: null,
  gh: null,
  repos: [],
  prs: [],
  prsHidden: 0,
  error: null,
  rateLimit: null,
}) as LookoutSnapshot;

type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const strs = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : [];

const GH_STATES: ReadonlySet<string> = new Set(["missing", "signedOut", "signedIn", "unknown"]);
const OUTCOMES: ReadonlySet<string> = new Set([
  "pending",
  "passed",
  "failed",
  "cancelled",
  "skipped",
  "neutral",
]);

function parseGh(v: unknown): LookoutGh | null {
  if (!isRec(v) || typeof v.state !== "string" || !GH_STATES.has(v.state)) return null;
  return {
    state: v.state as GhStateName,
    path: str(v.path),
    account: str(v.account),
    detail: str(v.detail),
    offer: str(v.offer),
  };
}

function parseCheck(v: unknown): LookoutCheck | null {
  if (!isRec(v)) return null;
  const name = str(v.name);
  if (name === null) return null;
  const outcome = typeof v.outcome === "string" && OUTCOMES.has(v.outcome) ? v.outcome : "neutral";
  return {
    name,
    workflow: str(v.workflow),
    outcome: outcome as CheckOutcome,
    jobId: num(v.jobId),
    runId: num(v.runId),
    url: str(v.url),
  };
}

function parseSession(v: unknown): LookoutSession | null {
  if (!isRec(v)) return null;
  const sessionId = str(v.sessionId);
  const via = v.via === "created" || v.via === "pushed" ? v.via : null;
  if (sessionId === null || via === null) return null;
  return {
    sessionId,
    lineId: str(v.lineId) ?? sessionId,
    callsign: str(v.callsign),
    name: str(v.name),
    via,
  };
}

function parsePr(v: unknown): LookoutPr | null {
  if (!isRec(v)) return null;
  const repo = str(v.repo);
  const number = num(v.number);
  if (repo === null || number === null) return null;
  return {
    repo,
    number,
    title: str(v.title) ?? "",
    url: str(v.url) ?? "",
    isDraft: v.isDraft === true,
    headRef: str(v.headRef) ?? "",
    headOid: str(v.headOid) ?? "",
    baseRef: str(v.baseRef) ?? "",
    mergeable: str(v.mergeable) ?? "UNKNOWN",
    reviewDecision: str(v.reviewDecision),
    updatedAt: str(v.updatedAt) ?? "",
    checksState: str(v.checksState),
    checks: Array.isArray(v.checks)
      ? v.checks.map(parseCheck).filter((c): c is LookoutCheck => c !== null)
      : [],
    checksHidden: num(v.checksHidden) ?? 0,
    projects: strs(v.projects),
    session: parseSession(v.session),
  };
}

/** The mode a wire value names, or null for any other. */
export function parseMode(v: unknown): LookoutMode | null {
  return v === "automatic" || v === "manual" ? v : null;
}

/** The timer state a wire value names, or null for any other. */
export function parseTimer(v: unknown): LookoutTimer | null {
  return v === "running" || v === "idle" || v === "stopped" ? v : null;
}

/**
 * Parse one `LOOKOUT` frame's JSON into a snapshot, or null when it is not
 * one. Tolerant field by field: a row missing what identifies it is dropped,
 * and a missing optional field reads as absent, so a frame from a tugcast a
 * field ahead or behind still draws.
 */
export function parseLookoutFrame(payload: unknown): LookoutSnapshot | null {
  if (!isRec(payload) || typeof payload.reading !== "boolean") return null;
  const rate = isRec(payload.rateLimit) ? payload.rateLimit : null;
  const cost = rate ? num(rate.cost) : null;
  const remaining = rate ? num(rate.remaining) : null;
  return {
    received: true,
    reading: payload.reading,
    readAtMs: num(payload.readAtMs),
    prsReadAtMs: num(payload.prsReadAtMs),
    gh: parseGh(payload.gh),
    repos: Array.isArray(payload.repos)
      ? payload.repos
          .filter(isRec)
          .map((r) => ({ nameWithOwner: str(r.nameWithOwner) ?? "", projects: strs(r.projects) }))
          .filter((r) => r.nameWithOwner.length > 0)
      : [],
    prs: Array.isArray(payload.prs)
      ? payload.prs.map(parsePr).filter((p): p is LookoutPr => p !== null)
      : [],
    prsHidden: num(payload.prsHidden) ?? 0,
    error: str(payload.error),
    rateLimit: cost !== null && remaining !== null ? { cost, remaining } : null,
    mode: parseMode(payload.mode),
    timer: parseTimer(payload.timer),
    eventsOff: str(payload.eventsOff),
  };
}

/** The bytes of one ask on `LOOKOUT_INPUT`. */
export function encodeRefreshAsk(): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ kind: "refresh" }));
}

/** The bytes of the ask that picks an update mode. */
export function encodeModeAsk(mode: LookoutMode): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ kind: "mode", mode }));
}

/** The bytes of the ask that says whether the card is on screen. */
export function encodeShownAsk(shown: boolean): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ kind: "shown", shown }));
}

export class LookoutStore extends Subscribable {
  private _snapshot: LookoutSnapshot = EMPTY_LOOKOUT_SNAPSHOT;
  private readonly _connection: TugConnection | null;
  private _unsubscribeFeed: (() => void) | null = null;
  private _unsubscribeWire: (() => void) | null = null;
  private _askedFirstRead = false;
  /** What the card last said of being on screen, or null before it said. */
  private _shown: boolean | null = null;

  constructor(connection: TugConnection | null) {
    super();
    this._connection = connection;
    if (connection === null) return;
    // The watch hands a late subscriber the latest frame, so subscribing at
    // construction misses nothing.
    this._unsubscribeFeed = connection.onFrame(FeedId.LOOKOUT, (payload) =>
      this._onFrame(payload),
    );
    // tugcast forgets whether the card is on screen when it restarts, so a
    // reconnect says it again.
    this._unsubscribeWire = connection.onDisconnectState((state) => {
      if (!state.disconnected && this._shown !== null) this._sendShown(this._shown);
    });
  }

  private _onFrame(payload: Uint8Array): void {
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder().decode(payload));
    } catch {
      return;
    }
    this.applyFrame(json);
  }

  /**
   * Fold one parsed frame into the snapshot. Public as the seam the card's
   * fixture and the tests drive; the feed calls it for every frame.
   */
  applyFrame(json: unknown): void {
    const next = parseLookoutFrame(json);
    if (next === null) return;
    this._snapshot = next;
    this.notify();
  }

  /**
   * Ask for the read a card's first load causes. Once per store: every
   * mount after the first finds the reading the first one asked for, and a
   * reload of the page is a new store and asks again.
   */
  requestFirstRead(): void {
    if (this._askedFirstRead) return;
    this._askedFirstRead = true;
    this.refresh();
  }

  /** Whether the first-load read has been asked for. */
  get askedFirstRead(): boolean {
    return this._askedFirstRead;
  }

  /** Ask for a read now: the Refresh button. */
  refresh(): void {
    this._connection?.trySend(FeedId.LOOKOUT_INPUT, encodeRefreshAsk());
  }

  /**
   * Ask for an update mode: a row of the card's `⋯` menu. tugcast checks
   * Live with GitHub first, and the next frame carries the mode that holds
   * and, when Live was refused, why.
   */
  setMode(mode: LookoutMode): void {
    this._connection?.trySend(FeedId.LOOKOUT_INPUT, encodeModeAsk(mode));
  }

  /**
   * Say whether the card is on screen. While it is, Automatic keeps its
   * timer armed and reads each tick the user is at the machine, since a PR
   * opened anywhere can only be found by asking GitHub; showing it reads at
   * once. Only a change is sent.
   */
  reportShown(shown: boolean): void {
    if (this._shown === shown) return;
    this._shown = shown;
    this._sendShown(shown);
  }

  private _sendShown(shown: boolean): void {
    this._connection?.trySend(FeedId.LOOKOUT_INPUT, encodeShownAsk(shown));
  }

  getSnapshot = (): LookoutSnapshot => this._snapshot;

  dispose(): void {
    this._unsubscribeFeed?.();
    this._unsubscribeFeed = null;
    this._unsubscribeWire?.();
    this._unsubscribeWire = null;
    this.clearListeners();
  }
}

// ── Module singleton ───────────────────────────────────────────────────────

let instance: LookoutStore | null = null;

/**
 * The page's one Lookout store, made on first use over the page's
 * connection. A card's page holds one, so every mount in it reads the same
 * snapshot and the first-read ask is made once per page.
 */
export function getLookoutStore(): LookoutStore {
  if (instance === null) {
    instance = new LookoutStore(getConnection());
  }
  return instance;
}
