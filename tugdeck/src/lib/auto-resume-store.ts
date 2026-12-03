/**
 * AutoResumeStore — each session's auto-resume after a usage limit, as
 * tugcast's scheduler last published it ([B10]).
 *
 * A turn refused at a usage limit arms a resume at the reset, which the
 * scheduler owns: it fires whether or not a deck is showing the card, and
 * survives a relaunch. It publishes each line's state on SESSION_SIDEBAND as
 * an `auto_resume` frame (`state: "none"` when the line has none), and sends
 * it again when a card opens on the session. This store keeps the latest
 * entry per session, and the offer reads it beside the frozen notice or
 * receipt it is drawn on, never writing into either — the ask receipt's
 * precedent of live state read alongside frozen text.
 *
 * The presses (`auto_resume_cancel`, `auto_resume_arm`, `auto_resume_now`)
 * go out on the page's connection. The scheduler answers each by publishing
 * the line's new state, which is what moves the offer; nothing here guesses
 * the outcome.
 *
 * **Laws:** [L02] external state enters React through useSyncExternalStore.
 *
 * @module lib/auto-resume-store
 */

import type { ControlAction } from "@tugproto/control";
import { FeedId } from "../protocol";
import type { TugConnection } from "../connection";
import { getConnection } from "./connection-singleton";
import { defaultDecode } from "./feed-store";
import { Subscribable } from "./subscribable";

/** The four states the offer draws. */
export type AutoResumeState = "armed" | "off" | "missed" | "done";

/** One session's auto-resume. Times are epoch seconds. */
export interface AutoResumeEntry {
  state: AutoResumeState;
  /** A plain session's "continue", or an arc's resume. */
  kind: "turn" | "arc";
  /** The arc's name, for an arc's entry. */
  arc: string | null;
  /** When the limit resets; `null` when the refusal did not say. */
  resetsAt: number | null;
  rateLimitType: string | null;
  /** The refused turn's message id: the notice whose row carries controls. */
  anchor: string;
  /** When the entry last moved — for Done, when the resume fired. */
  at: number;
  /**
   * An armed entry's power fact: the battery floor Tug.app let go of
   * keep-awake below, so the Mac may sleep before the reset; `null` when it
   * is held, not wanted, or the entry is not armed.
   */
  macMaySleepBelow: number | null;
}

const STATES: ReadonlySet<string> = new Set(["armed", "off", "missed", "done"]);

/**
 * Read an `auto_resume` sideband payload: the session it is for, and its
 * entry (`null` for `state: "none"`). `null` for any other payload, or one
 * that does not parse. Pure and exported for the store's tests.
 */
export function parseAutoResumePayload(
  payload: unknown,
): { session: string; entry: AutoResumeEntry | null } | null {
  if (typeof payload !== "object" || payload === null) return null;
  const p = payload as Record<string, unknown>;
  if (p.type !== "auto_resume" || typeof p.tug_session_id !== "string") return null;
  const session = p.tug_session_id;
  if (p.state === "none") return { session, entry: null };
  if (typeof p.state !== "string" || !STATES.has(p.state)) return null;
  return {
    session,
    entry: {
      state: p.state as AutoResumeState,
      kind: p.kind === "arc" ? "arc" : "turn",
      arc: typeof p.arc === "string" ? p.arc : null,
      resetsAt: typeof p.resets_at === "number" && p.resets_at > 0 ? p.resets_at : null,
      rateLimitType: typeof p.rate_limit_type === "string" ? p.rate_limit_type : null,
      anchor: typeof p.anchor === "string" ? p.anchor : "",
      at: typeof p.at === "number" ? p.at : 0,
      macMaySleepBelow:
        p.state === "armed" && typeof p.mac_may_sleep_below === "number"
          ? p.mac_may_sleep_below
          : null,
    },
  };
}

/** Where a press goes: the page's connection, or null when it has none. */
export interface AutoResumeFrameSink {
  sendControlFrame: (action: ControlAction, payload: Record<string, unknown>) => void;
}

export class AutoResumeStore extends Subscribable {
  private _bySession = new Map<string, AutoResumeEntry>();
  private _sink: () => AutoResumeFrameSink | null = getConnection;

  /** The session's entry, or `null` when it has none. Stable until it moves. (L02) */
  get = (session: string): AutoResumeEntry | null => this._bySession.get(session) ?? null;

  /** Apply one sideband payload; anything that is not an `auto_resume` frame is ignored. */
  ingest = (payload: unknown): void => {
    const parsed = parseAutoResumePayload(payload);
    if (parsed === null) return;
    if (parsed.entry === null) {
      if (!this._bySession.delete(parsed.session)) return;
    } else {
      this._bySession.set(parsed.session, parsed.entry);
    }
    this.notify();
  };

  /**
   * Listen to the connection's SESSION_SIDEBAND frames. Every session's, not
   * one card's: the store is app-level and each offer reads its own
   * session's entry. Returns the unsubscribe.
   */
  attach(connection: TugConnection): () => void {
    return connection.onFrame(FeedId.SESSION_SIDEBAND, (bytes: Uint8Array) => {
      let payload: unknown;
      try {
        payload = defaultDecode(bytes);
      } catch {
        return;
      }
      this.ingest(payload);
    });
  }

  /** Turn an armed resume off, or answer a missed one with Not now. */
  cancel = (session: string): boolean => this.press("auto_resume_cancel", session);
  /** Arm the resume again from Off. */
  arm = (session: string): boolean => this.press("auto_resume_arm", session);
  /** Resume now. */
  resumeNow = (session: string): boolean => this.press("auto_resume_now", session);

  private press(action: ControlAction, session: string): boolean {
    const sink = this._sink();
    if (sink === null) {
      console.warn(`${action} not sent: no connection`, { session });
      return false;
    }
    sink.sendControlFrame(action, { tug_session_id: session });
    return true;
  }

  /** Test-only: where presses go. @internal */
  _setSinkForTest(sink: () => AutoResumeFrameSink | null): void {
    this._sink = sink;
  }
}

/** The page's one store, attached to its connection by the deck manager. */
export const autoResumeStore = new AutoResumeStore();

// ---------------------------------------------------------------------------
// What the offer says — pure, so the deck's `bun:test` suites read it.
// ---------------------------------------------------------------------------

/** A clock time, `9:10 PM`. `locale` and `timeZone` exist for tests. */
export function clockTime(epochSec: number, locale?: string, timeZone?: string): string {
  return new Date(epochSec * 1000).toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  });
}

/**
 * When a reset happened, said against now: the clock time on the same day,
 * the weekday and time within the week before, and the date and time
 * further back. A missed resume can be days old, and a bare time would read
 * as today's.
 */
export function resetMoment(
  epochSec: number,
  nowMs: number,
  locale?: string,
  timeZone?: string,
): string {
  const time = clockTime(epochSec, locale, timeZone);
  const day = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone });
  if (day(epochSec * 1000) === day(nowMs)) return `at ${time}`;
  const date = new Date(epochSec * 1000);
  if (nowMs - epochSec * 1000 < 6 * 86_400_000) {
    return `${date.toLocaleDateString(locale, { weekday: "long", timeZone })} at ${time}`;
  }
  return `on ${date.toLocaleDateString(locale, { month: "short", day: "numeric", timeZone })} at ${time}`;
}

/** Time left to `targetSec`, `2h 14m`, `14m`, `45s`, or `now`. */
export function autoResumeCountdown(targetSec: number, nowMs: number): string {
  const left = targetSec - Math.floor(nowMs / 1000);
  if (left <= 0) return "now";
  const totalMin = Math.floor(left / 60);
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m`;
  return `${left}s`;
}

/** The seconds past the reset the scheduler waits before it fires. */
export const AUTO_RESUME_GRACE_SECS = 60;

/** The time an armed entry fires at: its reset plus the scheduler's grace. */
export function autoResumeDueAt(entry: AutoResumeEntry): number | null {
  return entry.resetsAt === null ? null : entry.resetsAt + AUTO_RESUME_GRACE_SECS;
}

/**
 * The offer's line for an entry ([B04]). An armed entry's countdown is the
 * part a timer rewrites in place; this is its first text.
 */
export function autoResumeLine(
  entry: AutoResumeEntry,
  nowMs: number,
  locale?: string,
  timeZone?: string,
): string {
  const reset = entry.resetsAt === null ? null : clockTime(entry.resetsAt, locale, timeZone);
  switch (entry.state) {
    case "armed": {
      const due = autoResumeDueAt(entry);
      if (due === null || reset === null) return "Resumes automatically";
      return `Resumes automatically in ${autoResumeCountdown(due, nowMs)} (${reset})`;
    }
    case "off":
      return reset === null ? "" : `Resets at ${reset}`;
    case "missed":
      // Said when, never why: a sleep, a relaunch and a session that stayed
      // busy all end here, and the offer asks rather than posting anything.
      return entry.resetsAt === null
        ? "The limit has reset"
        : `The limit reset ${resetMoment(entry.resetsAt, nowMs, locale, timeZone)}`;
    case "done":
      return `Resumed automatically at ${clockTime(entry.at, locale, timeZone)}`;
  }
}

/**
 * The armed offer's quiet line when keep-awake was let go for a low battery,
 * or `""`. The countdown keeps running: a resume due while the Mac sleeps
 * fires on wake if the Mac wakes within ten minutes of it, and is Missed,
 * asking, if it wakes later.
 */
export function autoResumeSleepLine(entry: AutoResumeEntry): string {
  return entry.state === "armed" && entry.macMaySleepBelow !== null
    ? `Mac may sleep, battery below ${entry.macMaySleepBelow}%`
    : "";
}
