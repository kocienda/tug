/**
 * session-time — what a plain session's time went on, by its own structure.
 *
 * A session that is not an arc still has a shape: the user asks, the machine
 * works (thinking and running tools), the user answers dialogs, and between
 * asks the user is away. This module reads that shape from the transcript so
 * the TIME popup can say where the time went, not only how much there was.
 *
 * Rules:
 *
 * - **Rows.** Non-ink turns are grouped in transcript order: a turn the user
 *   or the wheel opened starts a row, and a wake (an `assistant`-origin turn)
 *   joins the open row, or starts its own when none is open. Ink turns
 *   (shell, refs) are never rows. [B10]
 * - **Model and tools.** A turn's tool time is the length of the union of
 *   its top-level tool calls' intervals, clipped to the turn, less the time
 *   it waited on a dialog, clamped to its active time; the rest of its active
 *   time is the model's. The union keeps parallel calls and an agent's inner
 *   calls from counting twice. [B07] [B08]
 * - **The whole.** Model + tools + waiting on the user + offline is the turns'
 *   wall time; time *between* turns is away, and is kept apart from it. [B08]
 * - **Stretches.** A stretch closes after a row that compacted, at a
 *   `/commit` run from the shell, and between two rows more than
 *   {@link AWAY_GAP_MS} apart; each close is a mark. [B09] [B12]
 * - **Slow.** A row past 1.5× the median committed row is slow. [B10]
 * - **The turn in flight** opens its own live row when it opens with a user
 *   message, and otherwise joins the last row as a live wake; its pending
 *   top-level call is the one running. [B13]
 * - **The window.** The list shows the newest {@link SHOWN_ROWS} rows (the
 *   turn in flight counting as one), and earlier rows fold into one count
 *   and one working time. Only the list is windowed: the strip, the away
 *   time, the summary and the copy text are over every loaded turn. When the
 *   loaded transcript does not start at the session's first turn, the
 *   reading names the turn it starts at.
 *
 * Pure: no JSX, no clock of its own (`nowMs` is passed in), so it is a table
 * test.
 *
 * @module lib/session-time
 */

import { median } from "@/lib/arc-time";
import { turnHasTiming } from "@/lib/code-session-store/telemetry";
import {
  isInkOrigin,
  type Message,
  type ToolUseMessage,
  type TurnEntry,
} from "@/lib/code-session-store/types";

/** Two rows further apart than this close a stretch as time away. Checked
 *  against the twenty most recent transcripts of this project, where no
 *  gap between prompts ran past it. */
export const AWAY_GAP_MS = 30 * 60_000;

/** A row past this multiple of the median row is called slow. */
const SLOW_FACTOR = 1.5;

/** How many of a row's longest calls it names. */
const TOP_CALLS = 3;

/** How many of the newest rows the list opens on. */
export const SHOWN_ROWS = 5;

/** The mark tugtool's hook writes as a Bash command's first line. */
const CALL_MARK = "# tug-call: ";

/**
 * A command's head: its first two words, read past the hook's call mark, any
 * leading `cd <dir> &&` or `cd <dir>;` and environment assignments.
 *
 * Mirrors `tugcore::report_gaps::command_head` (with
 * `tugcore::call_id::past_call_mark` for the `# tug-call: ` line), the one
 * the server keys its call times by, so a head read here finds the same row.
 */
export function commandHead(command: string): string {
  let rest = command.trim();
  if (rest.startsWith(CALL_MARK)) {
    const nl = rest.indexOf("\n");
    rest = nl < 0 ? "" : rest.slice(nl + 1);
  }
  rest = rest.trim();
  while (rest.startsWith("cd ")) {
    // Past the first `&&` or `;`, whichever comes first.
    const and = rest.indexOf("&&");
    const semi = rest.indexOf(";");
    const cut = and < 0 ? semi : semi < 0 ? and : Math.min(and, semi);
    if (cut < 0) break;
    rest = rest.slice(cut + (cut === and ? 2 : 1)).trim();
  }
  const words = rest.split(/\s+/).filter((w) => w.length > 0);
  let k = 0;
  while (k < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[k])) k++;
  return words.slice(k, k + 2).join(" ");
}

function isTopLevelCall(m: Message): m is ToolUseMessage {
  return m.kind === "tool_use" && m.parentToolUseId === undefined;
}

function bashCommand(call: ToolUseMessage): string | null {
  if (call.toolName !== "Bash") return null;
  const input = call.input as { command?: unknown } | null;
  return typeof input?.command === "string" ? input.command : null;
}

function headOf(call: ToolUseMessage): string | null {
  const command = bashCommand(call);
  return command === null ? null : commandHead(command);
}

/** The running call of the turn in flight: its last pending top-level call. */
export function runningCall(
  messages: readonly Message[],
): { toolName: string; command: string | null; startedAt: number } | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (isTopLevelCall(m) && m.status === "pending") {
      return { toolName: m.toolName, command: bashCommand(m), startedAt: m.createdAt };
    }
  }
  return null;
}

export interface SessionCall {
  name: string;
  head: string | null;
  ms: number;
  /** The call's turn's transcript index, or `-1` for the turn in flight. */
  turnIndex: number;
}

export interface SessionTimeRow {
  /** The head turn's transcript index; `-1` for the turn in flight. */
  index: number;
  /** Transcript indices of the wakes folded in (`-1` for a live wake). */
  wakes: number[];
  activeMs: number;
  modelMs: number;
  toolsMs: number;
  awaitingMs: number;
  /** Whether any turn of the row carries timing. */
  timed: boolean;
  /** Past 1.5× the median committed row. */
  slow: boolean;
  live: boolean;
  /** Up to three of the row's longest top-level calls. */
  topCalls: SessionCall[];
  running: { name: string; head: string | null; command: string | null; elapsedMs: number } | null;
}

export interface SessionTimeMark {
  kind: "compact" | "commit" | "away";
  atMs: number;
  gapMs: number | null;
  sha: string | null;
}

export interface SessionStretch {
  n: number;
  rows: SessionTimeRow[];
  workingMs: number;
  closedBy: SessionTimeMark | null;
  /** How many of the stretch's rows the list shows: its last `shown` rows.
   *  `0` when the stretch is folded whole, `rows.length` when shown whole. */
  shown: number;
}

export interface SessionTimeReading {
  composition: {
    modelMs: number;
    toolsMs: number;
    awaitingMs: number;
    offlineMs: number;
    wholeMs: number;
    awayMs: number;
  };
  stretches: SessionStretch[];
  /** Committed rows. */
  turns: number;
  /** Over committed timed rows' active time, with two or more. */
  medianTurnMs: number | null;
  /** The head index of the costliest committed row, with two or more. */
  slowestRow: number | null;
  /** All rows' active time, the turn in flight included. */
  workingMs: number;
  longestCall: SessionCall | null;
  /** The rows the list does not show, the earliest ones, and their working
   *  time. `rows` is `0` when every row is shown. */
  folded: { rows: number; workingMs: number };
  /** The session's turn number the loaded transcript starts at, when it does
   *  not start at the first; `null` for a whole load. */
  sinceTurn: number | null;
}

export interface SessionTimeInput {
  transcript: readonly TurnEntry[];
  inflight: { activeMs: number; messages: readonly Message[] } | null;
  nowMs: number;
  /** How many of the newest rows to show; {@link SHOWN_ROWS} by default. */
  shownRows?: number;
  /** The loaded window's first turn index (`firstLoadedTurnIndex`); `0`, the
   *  default, for a transcript loaded from the session's first turn. */
  turnNumberBase?: number;
}

/** One turn's reading, committed or in flight. */
interface TurnTime {
  index: number;
  startMs: number;
  endMs: number;
  activeMs: number;
  modelMs: number;
  toolsMs: number;
  awaitingMs: number;
  offlineMs: number;
  timed: boolean;
  compacted: boolean;
  calls: SessionCall[];
}

/** The union of the top-level calls' intervals inside `[start, end]`. */
function callUnion(calls: readonly [number, number][], start: number, end: number): number {
  const clipped = calls
    .map(([a, b]) => [Math.max(a, start), Math.min(b, end)] as [number, number])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  let total = 0;
  let cur: [number, number] | null = null;
  for (const iv of clipped) {
    if (cur === null || iv[0] > cur[1]) {
      if (cur !== null) total += cur[1] - cur[0];
      cur = [iv[0], iv[1]];
    } else {
      cur[1] = Math.max(cur[1], iv[1]);
    }
  }
  if (cur !== null) total += cur[1] - cur[0];
  return total;
}

function readTurn(
  index: number,
  messages: readonly Message[],
  startMs: number,
  endMs: number,
  activeMs: number,
  awaitingMs: number,
  offlineMs: number,
  timed: boolean,
  compacted: boolean,
  nowMs: number | null,
): TurnTime {
  const intervals: [number, number][] = [];
  const calls: SessionCall[] = [];
  for (const m of messages) {
    if (!isTopLevelCall(m)) continue;
    const ms =
      m.toolWallMs !== null ? m.toolWallMs : nowMs !== null && m.status === "pending" ? Math.max(0, nowMs - m.createdAt) : null;
    if (ms === null) continue;
    intervals.push([m.createdAt, m.createdAt + ms]);
    calls.push({ name: m.toolName, head: headOf(m), ms, turnIndex: index });
  }
  const union = callUnion(intervals, startMs, endMs);
  const toolsMs = Math.min(activeMs, Math.max(0, union - awaitingMs));
  return {
    index,
    startMs,
    endMs,
    activeMs,
    modelMs: activeMs - toolsMs,
    toolsMs,
    awaitingMs,
    offlineMs,
    timed,
    compacted,
    calls,
  };
}

function commitSha(turn: TurnEntry): string | null | undefined {
  const first = turn.messages[0];
  if (turn.origin !== "shell" || first?.kind !== "shell_exchange" || first.command.trim() !== "/commit") return undefined;
  const hex = /\b[0-9a-f]{7,40}\b/.exec(first.output);
  return hex === null ? null : hex[0].slice(0, 7);
}

interface RowBuild {
  head: TurnTime;
  turns: TurnTime[];
  wakes: number[];
  live: boolean;
  running: SessionTimeRow["running"];
}

export function computeSessionTime(input: SessionTimeInput): SessionTimeReading {
  const { transcript, inflight, nowMs } = input;
  const shownRows = Math.max(0, input.shownRows ?? SHOWN_ROWS);
  const turnNumberBase = input.turnNumberBase ?? 0;

  // Rows and the commits between them, in transcript order.
  type Entry = { kind: "row"; row: RowBuild } | { kind: "commit"; atMs: number; sha: string | null };
  const entries: Entry[] = [];
  let open: RowBuild | null = null;
  let awayMs = 0;
  let lastEnd: number | null = null;
  let modelMs = 0;
  let toolsMs = 0;
  let awaitingMs = 0;
  let offlineMs = 0;

  const account = (t: TurnTime) => {
    if (lastEnd !== null && t.startMs > lastEnd) awayMs += t.startMs - lastEnd;
    lastEnd = Math.max(lastEnd ?? t.endMs, t.endMs);
    modelMs += t.modelMs;
    toolsMs += t.toolsMs;
    awaitingMs += t.awaitingMs;
    offlineMs += t.offlineMs;
  };

  transcript.forEach((turn, index) => {
    if (isInkOrigin(turn.origin)) {
      const sha = commitSha(turn);
      if (sha !== undefined) {
        entries.push({ kind: "commit", atMs: turn.endedAt, sha });
        open = null;
      }
      return;
    }
    const t = readTurn(
      index,
      turn.messages,
      turn.endedAt - turn.wallClockMs,
      turn.endedAt,
      turn.activeMs,
      turn.awaitingApprovalMs,
      turn.transportDowntimeMs,
      turnHasTiming(turn),
      turn.compacted === true,
      null,
    );
    account(t);
    if (turn.origin === "assistant" && open !== null) {
      open.turns.push(t);
      open.wakes.push(index);
      return;
    }
    open = { head: t, turns: [t], wakes: [], live: false, running: null };
    entries.push({ kind: "row", row: open });
  });

  if (inflight !== null) {
    const first = inflight.messages[0];
    const opener = first?.kind === "user_message" ? first : null;
    const earliest = inflight.messages.reduce<number | null>((a, m) => (a === null || m.createdAt < a ? m.createdAt : a), null);
    const startMs = opener !== null ? opener.submitAt : (earliest ?? nowMs - inflight.activeMs);
    const t = readTurn(-1, inflight.messages, startMs, nowMs, inflight.activeMs, 0, 0, true, false, nowMs);
    account(t);
    const call = runningCall(inflight.messages);
    const running =
      call === null
        ? null
        : {
            name: call.toolName,
            head: call.command === null ? null : commandHead(call.command),
            command: call.command,
            elapsedMs: Math.max(0, nowMs - call.startedAt),
          };
    // A row is only joined while it is the latest entry: a commit after it
    // has closed it.
    const last = entries[entries.length - 1];
    if (opener === null && last?.kind === "row") {
      last.row.turns.push(t);
      last.row.wakes.push(-1);
      last.row.live = true;
      last.row.running = running;
    } else {
      entries.push({ kind: "row", row: { head: t, turns: [t], wakes: [], live: true, running } });
    }
  }

  // Each row's figures.
  const rows = new Map<RowBuild, SessionTimeRow>();
  const allCalls: SessionCall[] = [];
  for (const e of entries) {
    if (e.kind !== "row") continue;
    const b = e.row;
    const calls = b.turns.flatMap((t) => t.calls);
    allCalls.push(...calls);
    rows.set(b, {
      index: b.head.index,
      wakes: b.wakes,
      activeMs: b.turns.reduce((s, t) => s + t.activeMs, 0),
      modelMs: b.turns.reduce((s, t) => s + t.modelMs, 0),
      toolsMs: b.turns.reduce((s, t) => s + t.toolsMs, 0),
      awaitingMs: b.turns.reduce((s, t) => s + t.awaitingMs, 0),
      timed: b.turns.some((t) => t.timed),
      slow: false,
      live: b.live,
      topCalls: [...calls].sort((x, y) => y.ms - x.ms).slice(0, TOP_CALLS),
      running: b.running,
    });
  }

  const committed = [...rows.values()].filter((r) => !r.live);
  const timedCommitted = committed.filter((r) => r.timed);
  const medianTurnMs = timedCommitted.length >= 2 ? median(timedCommitted.map((r) => r.activeMs)) : null;
  if (medianTurnMs !== null) {
    for (const r of rows.values()) if (r.timed && r.activeMs > medianTurnMs * SLOW_FACTOR) r.slow = true;
  }
  const slowest =
    timedCommitted.length >= 2
      ? timedCommitted.reduce((a, b) => (b.activeMs > a.activeMs ? b : a))
      : null;

  // Stretches.
  const stretches: SessionStretch[] = [];
  let current: SessionTimeRow[] = [];
  let prevEnd: number | null = null;
  const close = (mark: SessionTimeMark | null) => {
    stretches.push({
      n: stretches.length + 1,
      rows: current,
      workingMs: current.reduce((s, r) => s + r.activeMs, 0),
      closedBy: mark,
      shown: current.length,
    });
    current = [];
  };
  for (const e of entries) {
    if (e.kind === "commit") {
      if (current.length > 0) close({ kind: "commit", atMs: e.atMs, gapMs: null, sha: e.sha });
      continue;
    }
    const b = e.row;
    const start = b.turns[0].startMs;
    if (current.length > 0 && prevEnd !== null && start - prevEnd > AWAY_GAP_MS) {
      close({ kind: "away", atMs: prevEnd, gapMs: start - prevEnd, sha: null });
    }
    current.push(rows.get(b)!);
    const end = Math.max(...b.turns.map((t) => t.endMs));
    prevEnd = end;
    if (b.turns.some((t) => t.compacted)) close({ kind: "compact", atMs: end, gapMs: null, sha: null });
  }
  if (current.length > 0 || stretches.length === 0) close(null);

  // The window: the newest rows are shown, from the last stretch back.
  let left = shownRows;
  let foldedRows = 0;
  let foldedMs = 0;
  for (let i = stretches.length - 1; i >= 0; i--) {
    const st = stretches[i];
    st.shown = Math.min(left, st.rows.length);
    left -= st.shown;
    for (const r of st.rows.slice(0, st.rows.length - st.shown)) {
      foldedRows += 1;
      foldedMs += r.activeMs;
    }
  }

  const workingMs = [...rows.values()].reduce((s, r) => s + r.activeMs, 0);
  const longestCall = allCalls.reduce<SessionCall | null>((a, c) => (a === null || c.ms > a.ms ? c : a), null);

  return {
    composition: {
      modelMs,
      toolsMs,
      awaitingMs,
      offlineMs,
      wholeMs: modelMs + toolsMs + awaitingMs + offlineMs,
      awayMs,
    },
    stretches,
    turns: committed.length,
    medianTurnMs,
    slowestRow: slowest?.index ?? null,
    workingMs,
    longestCall,
    folded: { rows: foldedRows, workingMs: foldedMs },
    sinceTurn: turnNumberBase > 0 ? turnNumberBase + 1 : null,
  };
}
