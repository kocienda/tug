/**
 * figures — the charts drawn from a transcript's own record, as `tugchart`
 * specs.
 *
 * Each builder answers `null` when what it would draw has no shape, so a
 * chart that is there always has something to show.
 *
 * Pure.
 *
 * @module lib/transcript-rows/figures
 */

import type { TurnEntry } from "@/lib/code-session-store";
import { isInkOrigin } from "@/lib/code-session-store/types";
import { formatDurationMs } from "@/lib/session-telemetry-format";

/** The most turns the session's chart shows, the latest of them. */
const MAX_TURNS = 60;
/** How many settled turns a session needs before its turns are drawn. */
const MIN_SETTLED = 2;

const seconds = (ms: number): number => Math.round(ms / 100) / 10;

/** One finished turn as the session's chart sees it. */
export interface SessionTurn extends Pick<TurnEntry, "origin" | "activeMs"> {
  /** The user has sent a prompt since it ended. */
  settled: boolean;
}

/** The fewest of `times` that come to more than half of them all, or 0 when they come to nothing. */
function fewestOverHalf(times: readonly number[]): number {
  const half = times.reduce((sum, ms) => sum + ms, 0) / 2;
  if (half === 0) return 0;
  let held = 0;
  return [...times].sort((a, b) => b - a).findIndex((ms) => (held += ms) > half) + 1;
}

/**
 * How long each of the session's turns worked, as a `tugchart` spec, or
 * `null` until two of them have settled. That comes with a press, so a chart
 * at the head of the transcript never arrives under a reader. Once it has,
 * every finished turn is in it.
 *
 * `turns` are the loaded ones, oldest first, and `firstTurnNumber` the
 * session's number for the first. A shell or a refs exchange has a number and
 * did no work, so it is left out. The size is stated, so the chart is as tall
 * for two turns as for sixty.
 */
export function sessionHeadSpec(turns: readonly SessionTurn[], firstTurnNumber: number): string | null {
  const worked = turns
    .map((turn, index) => ({ ...turn, number: firstTurnNumber + index }))
    .filter((turn) => !isInkOrigin(turn.origin));
  if (worked.filter((turn) => turn.settled).length < MIN_SETTLED) return null;
  const earlier = firstTurnNumber > 1 || worked.length > MAX_TURNS;
  const shown = worked.slice(-MAX_TURNS);
  const times = shown.map((turn) => turn.activeMs);
  const few = fewestOverHalf(times);
  return JSON.stringify({
    tugchart: 1,
    form: "bar",
    title:
      few > 0 && few <= shown.length / 3
        ? `${few} of these ${shown.length} turns took over half the time`
        : `${shown.length} turns, ${formatDurationMs(times.reduce((sum, ms) => sum + ms, 0))} of work`,
    subtitle: earlier ? `Turns ${shown[0].number} to ${shown[shown.length - 1].number}` : undefined,
    unit: "time in the turn",
    format: "secs",
    motion: "none",
    size: { w: 560, h: 160 },
    categories: shown.map((turn) => String(turn.number)),
    series: [{ name: "time", values: times.map(seconds) }],
  });
}
