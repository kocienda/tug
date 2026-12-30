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

import type { CheckOutcome } from "./checks";
import type { TranscriptRow } from "./rows";

/** A turn with fewer calls than this, or less work, is said well enough by its duration. */
const MIN_CALLS = 3;
const MIN_ACTIVE_MS = 30_000;
/** Past this many stretches a timeline is a list of slivers, and totals say more. */
const MAX_STRETCHES = 10;
/** The most turns the session's chart shows, the latest of them. */
const MAX_TURNS = 60;
/** How many settled turns a session needs before its turns are drawn. */
const MIN_SETTLED = 2;

/** What a stretch of a turn went to. */
type StretchKind = "before" | "read" | "check" | "edit" | "records" | "other";

/** What the chart calls each kind, and how its title begins when that kind took the most. */
const KIND_WORDS: Readonly<Record<StretchKind, { label: string; subject: string }>> = {
  before: { label: "Before the first call", subject: "Getting to the first call" },
  read: { label: "Reading", subject: "Reading" },
  check: { label: "Checks", subject: "Checks" },
  edit: { label: "Edits", subject: "Edits" },
  records: { label: "Record keeping", subject: "Record keeping" },
  other: { label: "Other calls", subject: "Other calls" },
};

/** Milliseconds from the turn's start. */
interface Stretch {
  kind: StretchKind;
  start: number;
  end: number;
  callIds: readonly string[];
}

/** The turn as far as its time is concerned. */
export type TimedTurn = Pick<TurnEntry, "messages" | "endedAt" | "wallClockMs" | "activeMs">;

/**
 * The turn as stretches of one kind, end to end, or `null` when a call's time
 * is not known to be the turn's: a replayed call without a time of its own is
 * stamped with the present.
 */
function stretchesOf(turn: TimedTurn, rows: readonly TranscriptRow[]): Stretch[] | null {
  const began = turn.endedAt - turn.wallClockMs;
  const calledAt = new Map<string, number>();
  for (const message of turn.messages) {
    if (message.kind === "tool_use") calledAt.set(message.toolUseId, message.createdAt - began);
  }
  const stretches: Stretch[] = [{ kind: "before", start: 0, end: 0, callIds: [] }];
  for (const row of rows) {
    if (row.callIds.length === 0) continue;
    const times = row.callIds.map((id) => calledAt.get(id) ?? Number.NaN);
    if (!times.every((at) => at >= 0 && at <= turn.wallClockMs)) return null;
    const last = stretches[stretches.length - 1];
    const kind = row.type === "group" ? row.kind : row.type;
    if (last.kind === kind) {
      last.callIds = [...last.callIds, ...row.callIds];
      continue;
    }
    // Calls sent together can be stamped a moment out of order.
    const start = Math.max(last.start, times[0]);
    last.end = start;
    stretches.push({ kind, start, end: start, callIds: row.callIds });
  }
  stretches[stretches.length - 1].end = turn.wallClockMs;
  return stretches.filter(({ start, end }) => end > start);
}

/** Red when any of the stretch's checks was, green when every one was. */
function stretchStatus(
  { callIds }: Stretch,
  outcomes: ReadonlyMap<string, CheckOutcome>,
): "good" | "bad" | undefined {
  const went = callIds.map((id) => outcomes.get(id) ?? null);
  if (went.includes("red")) return "bad";
  return went.every((outcome) => outcome === "green") ? "good" : undefined;
}

const FRACTIONS: readonly (readonly [number, string])[] = [
  [1 / 4, "a quarter"],
  [1 / 3, "a third"],
  [1 / 2, "half"],
  [2 / 3, "two thirds"],
  [3 / 4, "three quarters"],
];

/** `share` of a whole in words where a plain fraction is true of it, else as a percentage. */
function shareWords(share: number): string {
  if (share >= 0.95) return "nearly all";
  const near = FRACTIONS.find(([fraction]) => Math.abs(share - fraction) <= 0.03);
  return near === undefined ? `${Math.round(share * 100)}%` : near[1];
}

const longest = (stretches: readonly Stretch[]): Stretch =>
  stretches.reduce((most, one) => (one.end - one.start > most.end - most.start ? one : most));

const seconds = (ms: number): number => Math.round(ms / 100) / 10;

/**
 * Where a finished turn's time went, as a `tugchart` spec, or `null` when the
 * turn was too short to have a shape or its times cannot be trusted.
 *
 * A stretch runs from its first call to the first call of another kind, so
 * what the model thought and wrote after a call is counted with it, the
 * answer with the last. `rows` are the whole turn's, whichever switches are
 * on, and `outcomes` how its checks went, by call.
 *
 * The title names the kind that took the most time in all, and the accent is
 * on that kind's longest stretch, so the two point at one thing. Checks keep
 * the colour of how they went.
 */
export function turnTimeSpec(
  turn: TimedTurn,
  rows: readonly TranscriptRow[],
  outcomes: ReadonlyMap<string, CheckOutcome>,
): string | null {
  const calls = rows.reduce((sum, row) => sum + row.callIds.length, 0);
  if (calls < MIN_CALLS || turn.activeMs < MIN_ACTIVE_MS || turn.wallClockMs <= 0) return null;
  const stretches = stretchesOf(turn, rows);
  if (stretches === null) return null;

  const totals = new Map<StretchKind, number>();
  for (const { kind, start, end } of stretches) totals.set(kind, (totals.get(kind) ?? 0) + end - start);
  const ranked = [...totals].sort(([, a], [, b]) => b - a);
  const [mostKind, mostMs] = ranked[0];
  const share = shareWords(mostMs / turn.wallClockMs);
  const common = {
    tugchart: 1,
    title: `${KIND_WORDS[mostKind].subject} took ${share} of the turn's ${formatDurationMs(turn.wallClockMs)}`,
    unit: "seconds",
    format: "secs",
    motion: "none",
  };

  if (stretches.length > MAX_STRETCHES) {
    return JSON.stringify({
      ...common,
      form: "bar",
      orient: "horizontal",
      categories: ranked.map(([kind]) => KIND_WORDS[kind].label),
      series: [{ name: "time", values: ranked.map(([, ms]) => seconds(ms)) }],
    });
  }
  const accented = longest(stretches.filter(({ kind }) => kind === mostKind));
  return JSON.stringify({
    ...common,
    form: "spans",
    items: stretches.map((stretch) => ({
      label: KIND_WORDS[stretch.kind].label,
      start: seconds(stretch.start),
      end: seconds(stretch.end),
      status:
        stretch.kind === "check" ? stretchStatus(stretch, outcomes) : stretch === accented ? "accent" : undefined,
    })),
  });
}

/** One finished turn as the session's chart sees it. */
export interface SessionTurn extends Pick<TurnEntry, "origin" | "activeMs"> {
  /** The user has sent a prompt since it ended, or reopened the session with it. */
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
