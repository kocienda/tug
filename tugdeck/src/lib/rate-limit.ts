/**
 * rate-limit.ts — pure helpers for the app-level rate-limit banner ([#step-3.5]).
 *
 * The banner reads the account-global subscription quota (a {@link RateLimitInfo}
 * sourced from claude's per-turn `rate_limit_event`) and surfaces a single,
 * transient caution banner only when claude actually signals trouble. This
 * module holds the trigger decision and the reset-countdown formatter as pure
 * functions so the policy is unit-testable on its own, with no store / DOM /
 * React. It mirrors `model-label.ts`.
 *
 * **The status enum is confirmed**, read from the Claude Code CLI's own zod
 * schema (`v2.1.158`):
 *
 *   - `status: "allowed" | "allowed_warning" | "rejected"` — `allowed` = fine,
 *     `allowed_warning` = approaching, `rejected` = hard-limited (requests are
 *     refused; the terminal pops a blocking upgrade / extra-usage menu).
 *   - `overageStatus` mirrors the same enum. The benign default every captured
 *     payload carries is `overageStatus: "rejected"` (`overageDisabledReason:
 *     "org_level_disabled"`) — overage is simply off, NOT an alert. The CLI
 *     warns on overage only when `isUsingOverage && overageStatus ===
 *     "allowed_warning"` ("You're close to your usage limit").
 *
 * So `overageStatus` alone never escalates — keying off it is exactly the bug
 * that made the earlier Z4B chip paint red on a healthy session.
 *
 * Units: `resetsAt` is Unix epoch **seconds** (the wire shape); `now` is
 * milliseconds (`Date.now()`).
 *
 * Pure-functional: no DOM, no React, no module-mutable state.
 *
 * @module lib/rate-limit
 */

import type { RateLimitInfo } from "../protocol";

/** Confirmed `status` / `overageStatus` enum values (CLI v2.1.158 schema). */
const STATUS_WARNING = "allowed_warning";
const STATUS_REJECTED = "rejected";

/**
 * Banner state derived from the quota. `ok` shows no banner; `approaching`
 * shows a calm caution banner; `limited` shows a danger banner (requests are
 * being refused).
 */
export type RateLimitBannerState = "ok" | "approaching" | "limited";

/**
 * Derive the banner state from the account-global quota ([#step-3.5]):
 *  - `limited`     — `status === "rejected"` (hard limit, requests refused).
 *  - `approaching` — `status === "allowed_warning"`, or the overage-close case
 *                    (`isUsingOverage && overageStatus === "allowed_warning"`).
 *  - `ok`          — everything else, including the benign default
 *                    (`status: "allowed"`, `overageStatus: "rejected"`).
 *
 * `null` (no quota frame yet) is `ok`. `overageStatus` on its own never
 * escalates — only `isUsingOverage && overageStatus === "allowed_warning"`.
 */
export function rateLimitBannerState(
  info: RateLimitInfo | null,
): RateLimitBannerState {
  if (info === null) return "ok";
  if (info.status === STATUS_REJECTED) return "limited";
  if (info.status === STATUS_WARNING) return "approaching";
  if (info.isUsingOverage && info.overageStatus === STATUS_WARNING) {
    return "approaching";
  }
  return "ok";
}

/**
 * Format the time until the window resets as compact countdown text:
 *  - `> 1h`   → `"5h 23m"`
 *  - `< 1h`   → `"23m"`
 *  - `< 1m`   → `"<1m"`
 *  - elapsed  → `"now"`
 *
 * Pure: returns the exact string the banner message embeds. The banner
 * computes it at render from the live `resetsAt`; it does not tick on a timer
 * (one low-frequency app-level surface, refreshed whenever a fresh
 * `rate_limit_event` lands).
 */
export function formatResetCountdown(resetsAtSec: number, nowMs: number): string {
  const deltaSec = resetsAtSec - Math.floor(nowMs / 1000);
  if (deltaSec <= 0) return "now";
  const totalMin = Math.floor(deltaSec / 60);
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m`;
  return "<1m";
}

// ---------------------------------------------------------------------------
// The usage-limit notice — the transcript's row for a refused turn.
// ---------------------------------------------------------------------------

/**
 * The notice's title for the window a turn was refused against. Claude Code
 * calls the five-hour window the "session" limit, and its own message says
 * so; the weekly windows name themselves.
 */
export function usageLimitTitle(rateLimitType: string | undefined): string {
  switch (rateLimitType) {
    case "five_hour":
      return "Session limit reached";
    case "seven_day":
      return "Weekly limit reached";
    case "seven_day_opus":
      return "Weekly Opus limit reached";
    case "seven_day_sonnet":
      return "Weekly Sonnet limit reached";
    default:
      return "Usage limit reached";
  }
}

/**
 * When the window resets, as the notice's line: `"Resets at 9:10 PM today"`,
 * `"… tomorrow"`, `"… on Thu, Oct 29"`, and once the time has passed,
 * `"Reset at 9:10 PM on Mon, Oct 26"`. Read against `nowMs` at render; it
 * does not tick. `null` when the quota carried no reset time.
 *
 * `resetsAtSec` is Unix epoch seconds (the wire shape); `nowMs` is
 * milliseconds. `locale` and `timeZone` exist for tests.
 */
export function usageLimitResetLine(
  resetsAtSec: number | undefined,
  nowMs: number,
  locale?: string,
  timeZone?: string,
): string | null {
  if (typeof resetsAtSec !== "number" || resetsAtSec <= 0) return null;
  const at = new Date(resetsAtSec * 1000);
  const time = at.toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  });
  const date = at.toLocaleDateString(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone,
  });
  if (at.getTime() <= nowMs) return `Reset at ${time} on ${date}`;
  const dayKey = (ms: number): string =>
    new Date(ms).toLocaleDateString("en-CA", { timeZone });
  if (dayKey(at.getTime()) === dayKey(nowMs)) return `Resets at ${time} today`;
  if (dayKey(at.getTime()) === dayKey(nowMs + 24 * 60 * 60 * 1000)) {
    return `Resets at ${time} tomorrow`;
  }
  return `Resets at ${time} on ${date}`;
}

// ---------------------------------------------------------------------------
// Usage bulletins — the non-blocking replacement for the old banner.
// ---------------------------------------------------------------------------

/**
 * The % barriers that each fire ONE bulletin per reset window. The UI
 * must never block on quota — the server enforces the real limit; the
 * deck's whole job is a calm heads-up at each barrier.
 */
export const USAGE_BULLETIN_THRESHOLDS = [80, 85, 90, 95, 100] as const;

/** One bulletin the policy wants fired. */
export interface UsageBulletinFire {
  /** `caution` below 100; `danger` at 100 / hard-rejected. */
  tone: "caution" | "danger";
  message: string;
}

/**
 * The policy's memory: which barriers already fired in the current
 * reset window. A window is keyed by `(rateLimitType, resetsAt)` — a key
 * never seen before is a new window, and every barrier in it is armed.
 *
 * Every window still open is remembered, not only the latest. Sessions
 * started under two accounts each report their own account's window, so
 * after an account switch the latest frame alternates between two keys;
 * remembering only the last one re-armed the other on every alternation
 * and fired its bulletin again and again. A window is forgotten once its
 * reset has passed.
 */
export interface UsageBulletinState {
  windows: readonly UsageBulletinWindow[];
}

/** One reset window's memory: its key, when it resets, and what fired in it. */
export interface UsageBulletinWindow {
  key: string;
  /** Unix epoch seconds; 0 when the frame carried none. */
  resetsAt: number;
  fired: readonly number[];
}

export const USAGE_BULLETIN_IDLE: UsageBulletinState = Object.freeze({
  windows: [],
});

/**
 * Decide whether a fresh quota frame fires a bulletin. Pure: feeds the
 * previous state and the frame, returns the next state plus at most
 * one fire — the HIGHEST newly-crossed barrier (a reconnect at 93%
 * fires 90 once, not 80/85/90 separately).
 *
 * `utilization` is the CLI's 0–1 fraction; when absent (older CLIs)
 * the status enum falls back: `allowed_warning` arms the 90 barrier,
 * `rejected` the 100 barrier.
 *
 * A frame whose window has already reset fires nothing: it is a report
 * about a window that no longer binds anyone, as a replayed frame or a
 * session still on the account the user switched away from can carry.
 */
export function nextUsageBulletin(
  state: UsageBulletinState,
  info: RateLimitInfo,
  nowMs: number,
): { state: UsageBulletinState; fire: UsageBulletinFire | null } {
  const key = `${info.rateLimitType}:${info.resetsAt}`;
  const nowSec = Math.floor(nowMs / 1000);
  const open = (w: UsageBulletinWindow): boolean => w.resetsAt <= 0 || w.resetsAt > nowSec;
  const others = state.windows.filter((w) => w.key !== key && open(w));
  if (info.resetsAt > 0 && info.resetsAt <= nowSec) {
    return { state: { windows: others }, fire: null };
  }
  const fired = state.windows.find((w) => w.key === key)?.fired ?? [];

  const pct =
    typeof info.utilization === "number"
      ? Math.round(info.utilization * 100)
      : info.status === STATUS_REJECTED
        ? 100
        : info.status === STATUS_WARNING
          ? 90
          : 0;

  let highestNew: number | null = null;
  const nextFired = [...fired];
  for (const threshold of USAGE_BULLETIN_THRESHOLDS) {
    if (pct < threshold || fired.includes(threshold)) continue;
    nextFired.push(threshold);
    highestNew = threshold;
  }
  const next: UsageBulletinState = {
    windows: [...others, { key, resetsAt: info.resetsAt, fired: nextFired }],
  };
  if (highestNew === null) {
    return { state: next, fire: null };
  }
  const resets = formatResetCountdown(info.resetsAt, nowMs);
  const limited = highestNew >= 100 || info.status === STATUS_REJECTED;
  return {
    state: next,
    fire: {
      tone: limited ? "danger" : "caution",
      message: limited
        ? `Usage limit reached — resets in ${resets}`
        : `Usage at ${pct}% — resets in ${resets}`,
    },
  };
}
