/**
 * session-time — reading a plain session's time by rows, stretches, model
 * and tools.
 */

import { describe, expect, test } from "bun:test";

import { AWAY_GAP_MS, SHOWN_ROWS, commandHead, computeSessionTime, runningCall } from "@/lib/session-time";
import type {
  Message,
  ShellExchangeMessage,
  ToolUseMessage,
  TurnEntry,
  TurnOrigin,
  UserMessage,
} from "@/lib/code-session-store/types";

const MIN = 60_000;
const SEC = 1_000;
const T0 = Date.parse("2026-12-03T09:00:00.000Z");
const at = (m: number, s = 0) => T0 + m * MIN + s * SEC;

let seq = 0;

const userMsg = (submitAt: number): UserMessage => ({
  kind: "user_message",
  messageKey: `u${seq++}`,
  createdAt: submitAt,
  text: "do it",
  attachments: [],
  origin: "user",
  submitAt,
});

const call = (
  createdAt: number,
  toolWallMs: number | null,
  opts: { name?: string; command?: string; parent?: string; status?: ToolUseMessage["status"] } = {},
): ToolUseMessage => ({
  kind: "tool_use",
  messageKey: `t${seq++}`,
  createdAt,
  toolUseId: `tu${seq}`,
  toolName: opts.name ?? "Bash",
  input: opts.command !== undefined ? { command: opts.command } : {},
  status: opts.status ?? "done",
  result: null,
  structuredResult: null,
  ...(opts.parent !== undefined ? { parentToolUseId: opts.parent } : {}),
  toolWallMs,
});

/** A turn starting at `start`, `wall` long, `active` of it working. */
const turn = (
  origin: TurnOrigin,
  start: number,
  wall: number,
  opts: { active?: number; awaiting?: number; offline?: number; messages?: Message[]; compacted?: boolean } = {},
): TurnEntry => {
  const awaiting = opts.awaiting ?? 0;
  const offline = opts.offline ?? 0;
  return {
    turnKey: `k${seq++}`,
    msgId: `m${seq}`,
    origin,
    messages: opts.messages ?? (origin === "user" ? [userMsg(start)] : []),
    result: "success",
    endedAt: start + wall,
    wallClockMs: wall,
    awaitingApprovalMs: awaiting,
    transportDowntimeMs: offline,
    activeMs: opts.active ?? wall - awaiting - offline,
    ttftMs: 1_000,
    ttftcMs: null,
    reconnectCount: 0,
    maxStreamGapMs: 0,
    turnEndReason: "complete",
    cost: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, totalCostUsd: 0 },
    ...(opts.compacted === true ? { compacted: true as const } : {}),
  };
};

const shell = (startedAt: number, command: string, output: string): TurnEntry => {
  const exchange: ShellExchangeMessage = {
    kind: "shell_exchange",
    messageKey: `s${seq++}`,
    createdAt: startedAt,
    exchangeId: `x${seq}`,
    command,
    output,
    exitCode: 0,
    cwd: "/",
    cwdAfter: "/",
    startedAtMs: startedAt,
    settledAtMs: startedAt + SEC,
  };
  return { ...turn("shell", startedAt, SEC, { messages: [exchange] }) };
};

const read = (transcript: TurnEntry[], inflight: Parameters<typeof computeSessionTime>[0]["inflight"] = null, nowMs = at(600)) =>
  computeSessionTime({ transcript, inflight, nowMs });

describe("computeSessionTime: model and tools", () => {
  test("tools are the union of top-level calls less waiting; the rest is the model's", () => {
    const t = turn("user", at(0), 10 * MIN, {
      awaiting: 2 * MIN,
      offline: MIN,
      messages: [
        userMsg(at(0)),
        call(at(1), 3 * MIN, { command: "cargo build" }),
        call(at(3), 3 * MIN, { name: "Agent" }),
        call(at(3, 30), MIN, { parent: "tu-agent" }),
      ],
    });
    const r = read([t]);
    expect(r.composition.toolsMs).toBe(3 * MIN);
    expect(r.composition.modelMs).toBe(4 * MIN);
    expect(r.composition.awaitingMs).toBe(2 * MIN);
    expect(r.composition.offlineMs).toBe(MIN);
    expect(r.composition.wholeMs).toBe(10 * MIN);
  });

  test("waiting longer than the calls leaves no tool time, and an untimed call counts nothing", () => {
    const waited = turn("user", at(0), 10 * MIN, {
      awaiting: 5 * MIN,
      messages: [userMsg(at(0)), call(at(1), 2 * MIN)],
    });
    expect(read([waited]).composition.toolsMs).toBe(0);
    const untimed = turn("user", at(0), 10 * MIN, { messages: [userMsg(at(0)), call(at(1), null)] });
    expect(read([untimed]).composition.toolsMs).toBe(0);
  });
});

describe("computeSessionTime: rows and stretches", () => {
  test("a user turn and the wakes after it are one row; a shell turn is no row", () => {
    const r = read([
      turn("user", at(0), MIN),
      turn("assistant", at(2), MIN),
      turn("assistant", at(4), MIN),
      shell(at(5, 30), "ls", ""),
      turn("user", at(6), MIN),
    ]);
    expect(r.stretches).toHaveLength(1);
    const rows = r.stretches[0].rows;
    expect(rows.map((row) => row.index)).toEqual([0, 4]);
    expect(rows[0].wakes).toEqual([1, 2]);
    expect(rows[0].activeMs).toBe(3 * MIN);
    expect(r.turns).toBe(2);
  });

  test("a leading wake opens its own row", () => {
    const r = read([turn("assistant", at(0), MIN), turn("user", at(2), MIN)]);
    expect(r.stretches[0].rows.map((row) => [row.index, row.wakes])).toEqual([
      [0, []],
      [1, []],
    ]);
  });

  test("a compaction, a /commit and a long gap each close a stretch; a short gap does not", () => {
    const r = read([
      turn("user", at(0), MIN, { compacted: true }),
      turn("user", at(2), MIN),
      shell(at(3, 30), "/commit", "[main 1a2b3c4d5e] Add the thing\n 2 files changed"),
      turn("user", at(5), MIN),
      turn("user", at(51), MIN),
      turn("user", at(62), MIN),
    ]);
    expect(r.stretches.map((s) => s.rows.map((row) => row.index))).toEqual([[0], [1], [3], [4, 5]]);
    expect(r.stretches[0].closedBy).toEqual({ kind: "compact", atMs: at(1), gapMs: null, sha: null });
    expect(r.stretches[1].closedBy).toEqual({ kind: "commit", atMs: at(3, 31), gapMs: null, sha: "1a2b3c4" });
    expect(r.stretches[2].closedBy).toEqual({ kind: "away", atMs: at(6), gapMs: 45 * MIN, sha: null });
    expect(r.stretches[3].closedBy).toBeNull();
    expect(r.stretches[3].workingMs).toBe(2 * MIN);
    // Every gap between turns counts as away: 1 + 2 + 45 + 10 minutes (the
    // shell turn is ink, so the gap runs from turn 1's end to turn 3's start).
    expect(r.composition.awayMs).toBe(58 * MIN);
    expect(45 * MIN).toBeGreaterThan(AWAY_GAP_MS);
  });

  test("one stretch when nothing closes one", () => {
    const r = read([turn("user", at(0), MIN), turn("user", at(10), MIN)]);
    expect(r.stretches).toHaveLength(1);
    expect(r.stretches[0].closedBy).toBeNull();
  });
});

describe("computeSessionTime: median, slow and calls", () => {
  test("the median committed row, the slow row and the slowest", () => {
    const r = read([
      turn("user", at(0), MIN),
      turn("user", at(10), 2 * MIN),
      turn("user", at(20), 3 * MIN),
      turn("user", at(30), 10 * MIN),
    ]);
    expect(r.medianTurnMs).toBe(2.5 * MIN);
    const rows = r.stretches[0].rows;
    expect(rows.filter((row) => row.slow).map((row) => row.index)).toEqual([3]);
    expect(r.slowestRow).toBe(3);
    expect(r.workingMs).toBe(16 * MIN);
  });

  test("a row names its three longest top-level calls, and the session its longest", () => {
    const t = turn("user", at(0), 20 * MIN, {
      messages: [
        userMsg(at(0)),
        call(at(1), MIN, { command: "ls -la" }),
        call(at(2), 4 * MIN, { command: "cd tugrust && cargo nextest run" }),
        call(at(7), 2 * MIN, { name: "Read" }),
        call(at(10), 3 * MIN, { command: "just app-test x.ts" }),
        call(at(10), 9 * MIN, { parent: "agent" }),
      ],
    });
    const r = read([turn("user", at(-30), MIN), t]);
    const row = r.stretches[0].rows[1];
    expect(row.topCalls).toEqual([
      { name: "Bash", head: "cargo nextest", ms: 4 * MIN, turnIndex: 1 },
      { name: "Bash", head: "just app-test", ms: 3 * MIN, turnIndex: 1 },
      { name: "Read", head: null, ms: 2 * MIN, turnIndex: 1 },
    ]);
    expect(r.longestCall).toEqual({ name: "Bash", head: "cargo nextest", ms: 4 * MIN, turnIndex: 1 });
  });
});

describe("computeSessionTime: the turn in flight", () => {
  test("a pending top-level Bash call is the running one", () => {
    const nowMs = at(10);
    const messages: Message[] = [
      userMsg(at(8)),
      call(nowMs - 80 * SEC, null, { command: "cd tugdeck && bun test x.ts", status: "pending" }),
    ];
    const r = read([turn("user", at(0), MIN)], { activeMs: 2 * MIN, messages }, nowMs);
    const live = r.stretches[0].rows[1];
    expect(live.index).toBe(-1);
    expect(live.live).toBe(true);
    expect(live.running).toEqual({ name: "Bash", head: "bun test", command: "cd tugdeck && bun test x.ts", elapsedMs: 80_000 });
    expect(r.turns).toBe(1);
    expect(r.workingMs).toBe(3 * MIN);
    expect(runningCall(messages)?.startedAt).toBe(nowMs - 80 * SEC);
  });

  test("a turn in flight with no user message joins the last row as a live wake", () => {
    const messages: Message[] = [call(at(9), null, { name: "Read", status: "pending" })];
    const r = read([turn("user", at(0), MIN)], { activeMs: 30 * SEC, messages }, at(10));
    expect(r.stretches[0].rows).toHaveLength(1);
    const row = r.stretches[0].rows[0];
    expect(row.wakes).toEqual([-1]);
    expect(row.live).toBe(true);
    expect(row.running?.head).toBeNull();
    expect(row.activeMs).toBe(MIN + 30 * SEC);
  });
});

describe("computeSessionTime: the window", () => {
  /** `n` user turns a minute long, ten minutes apart, the i-th `i + 1` minutes active. */
  const turns = (n: number): TurnEntry[] =>
    Array.from({ length: n }, (_, i) => turn("user", at(i * 10), (i + 1) * MIN));

  test("the newest five rows are shown; the earlier ones fold, with their working time", () => {
    const r = read(turns(8));
    expect(SHOWN_ROWS).toBe(5);
    expect(r.stretches).toHaveLength(1);
    expect(r.stretches[0].shown).toBe(5);
    expect(r.folded).toEqual({ rows: 3, workingMs: (1 + 2 + 3) * MIN });
  });

  test("totals stay whole whatever the list shows", () => {
    const whole = read(turns(8));
    const narrow = computeSessionTime({ transcript: turns(8), inflight: null, nowMs: at(600), shownRows: 2 });
    expect(narrow.folded.rows).toBe(6);
    expect(narrow.workingMs).toBe(whole.workingMs);
    expect(narrow.composition).toEqual(whole.composition);
    expect(narrow.medianTurnMs).toBe(whole.medianTurnMs);
    expect(narrow.turns).toBe(whole.turns);
  });

  test("a short session folds nothing", () => {
    const r = read(turns(3));
    expect(r.stretches[0].shown).toBe(3);
    expect(r.folded).toEqual({ rows: 0, workingMs: 0 });
  });

  test("the turn in flight counts as one of the five", () => {
    const messages: Message[] = [userMsg(at(60))];
    const r = read(turns(6), { activeMs: 2 * MIN, messages }, at(62));
    const rows = r.stretches[0].rows;
    expect(rows).toHaveLength(7);
    expect(r.stretches[0].shown).toBe(5);
    expect(rows[rows.length - 1].live).toBe(true);
    expect(r.folded).toEqual({ rows: 2, workingMs: (1 + 2) * MIN });
  });

  test("a stretch shown in part says how many of its rows show; earlier stretches fold whole", () => {
    // Three stretches, closed by long gaps: 3 rows, 4 rows, 3 rows.
    const r = read([
      turn("user", at(0), MIN),
      turn("user", at(5), MIN),
      turn("user", at(10), MIN),
      turn("user", at(60), MIN),
      turn("user", at(65), MIN),
      turn("user", at(70), MIN),
      turn("user", at(75), MIN),
      turn("user", at(120), MIN),
      turn("user", at(125), MIN),
      turn("user", at(130), MIN),
    ]);
    expect(r.stretches.map((s) => [s.rows.length, s.shown])).toEqual([
      [3, 0],
      [4, 2],
      [3, 3],
    ]);
    expect(r.folded).toEqual({ rows: 5, workingMs: 5 * MIN });
    expect(r.stretches[1].workingMs).toBe(4 * MIN);
  });

  test("a load that starts past the first turn names the turn it starts at", () => {
    expect(read(turns(2)).sinceTurn).toBeNull();
    const partial = computeSessionTime({ transcript: turns(2), inflight: null, nowMs: at(600), turnNumberBase: 40 });
    expect(partial.sinceTurn).toBe(41);
  });
});

describe("commandHead", () => {
  test("reads past the call mark, cd and assignments", () => {
    expect(commandHead("# tug-call: x\ncd tugrust && RUST_LOG=1 cargo nextest run")).toBe("cargo nextest");
    expect(commandHead("just app-test x.ts")).toBe("just app-test");
    expect(commandHead("ls")).toBe("ls");
  });

  // The same cases as `tugcore::report_gaps`'s head test: the head shown is
  // the key a command's median is looked up by.
  test("reads past a leading cd followed by `;` as by `&&`", () => {
    const cases: Array<[string, string]> = [
      ["cd /Users/x/liven; cargo test -p y", "cargo test"],
      ["cd x;cargo nextest run", "cargo nextest"],
      ["cd a; cd b && cargo build", "cargo build"],
      ["cd a && cd b; just test", "just test"],
      ["cd x; FOO=1 cargo test", "cargo test"],
      ["cd only", "cd only"],
    ];
    for (const [command, head] of cases) expect(commandHead(command), command).toBe(head);
  });
});
