/**
 * grouped-turn-fixture.ts — turns of real-looking work for the tests of the
 * transcript's grouped rows (`at1053` to `at1056`): what each turn
 * did, and the frames that tell it, live or replayed.
 *
 * A turn is written once and told both ways, so a test that compares a live
 * turn with the same turn reopened compares two tellings of one thing. What a
 * check reported carries its own place in line, as tugcast's record does, so
 * the two draw the same figure.
 *
 * @module tests/app-test/grouped-turn-fixture
 */

import { randomUUID } from "node:crypto";

import type { App } from "./_harness";
import type { SessionDriveAction } from "./_harness/client";
import { ingest } from "./find-probes";

/** What a check's command reported about itself. */
export interface Reported {
  label: string;
  unit: string;
  units: readonly { name: string; status: "pass" | "fail"; title?: string; message?: string }[];
}

export interface Call {
  id: string;
  tool: string;
  input: Record<string, unknown>;
  output: string;
  failed?: boolean;
  structured?: Record<string, unknown>;
  reported?: Reported;
}

export type Step = Call | { say: string };

export interface Turn {
  id: string;
  prompt: string;
  steps: readonly Step[];
}

type Decoded = Record<string, unknown>;

/** When a replayed session began. */
const EPOCH_MS = Date.UTC(2026, 10, 2, 9, 0, 0);
/** How long each step of a replayed turn took. */
const STEP_MS = 12_000;

/** One reading of a run, with its first `landed` units done. */
const reportOf = (call: Call, reported: Reported, atMs: number, landed: number): Decoded => {
  const over = landed >= reported.units.length;
  return {
    run_id: `${call.id}-run`,
    label: reported.label,
    text: over ? "done" : reported.units[landed]!.name,
    done: landed,
    total: reported.units.length,
    failures: reported.units.slice(0, landed).filter((unit) => unit.status === "fail").length,
    unit: reported.unit,
    units: reported.units.map((unit, index) =>
      index < landed ? { ...unit, index } : { name: unit.name, index, status: index === landed ? "running" : "pending" },
    ),
    seq: landed + 1,
    ord: 1,
    first_at_ms: atMs,
    ...(over ? { finished: true } : {}),
  };
};

/** The bridge announces every call, live and replayed, before it tells it. */
const announce = (call: Call, msgId: string): Decoded => ({
  type: "content_block_start",
  msg_id: msgId,
  block_index: 0,
  kind: "tool_use",
  tool_use_id: call.id,
  tool_name: call.tool,
});

const callFrame = (call: Call, msgId: string, seq: number, input: Decoded): Decoded => ({
  type: "tool_use",
  msg_id: msgId,
  tool_use_id: call.id,
  tool_name: call.tool,
  input,
  seq,
});

const resultOf = (call: Call): Decoded[] => [
  { type: "tool_result", tool_use_id: call.id, is_error: call.failed === true, output: call.output },
  ...(call.structured === undefined
    ? []
    : [{ type: "tool_use_structured", tool_use_id: call.id, tool_name: call.tool, structured_result: call.structured }]),
];

const textOf = (msgId: string, body: string): Decoded => ({
  type: "assistant_text",
  seq: 0,
  rev: 0,
  status: "complete",
  msg_id: msgId,
  block_index: 0,
  text: body,
  is_partial: false,
});

/** The frames of one step told live. */
function liveStep(turn: Turn, at: number): Decoded[] {
  const step = turn.steps[at]!;
  const msgId = `${turn.id}-m${at}`;
  if ("say" in step) {
    return [{ type: "content_block_start", msg_id: msgId, block_index: 0, kind: "text" }, textOf(msgId, step.say)];
  }
  const { reported } = step;
  const readings = reported === undefined ? 0 : reported.units.length + 1;
  return [
    announce(step, msgId),
    // The call comes first with no input, and then with it.
    callFrame(step, msgId, at + 1, {}),
    callFrame(step, msgId, at + 1, step.input),
    ...Array.from({ length: readings }, (_, landed) => ({
      type: "report",
      tool_use_id: step.id,
      ...reportOf(step, reported!, Date.now(), landed),
    })),
    ...resultOf(step),
  ];
}

function callAt(turn: Turn, at: number): Call {
  const step = turn.steps[at];
  if (step === undefined || "say" in step) throw new Error(`step ${at} of ${turn.id} is not a call`);
  return step;
}

const endOf = (turn: Turn): Decoded => ({
  type: "turn_complete",
  seq: 0,
  msg_id: `${turn.id}-m${turn.steps.length - 1}`,
  result: "success",
});

/** How many frames the stub sends while a call that reports runs, so its command has time to report. */
const FRAMES_WHILE_REPORTING = 20;

/**
 * What the stub engine says for a turn (`tugcode/src/stub-replay.ts`), one
 * frame at a time through the real tugcast. A call that reports is held open
 * long enough for the test to run {@link reportCommands} for it.
 */
export function stubOutputs(turn: Turn): Decoded[] {
  const frames = turn.steps.flatMap((step, at): Decoded[] => {
    const msgId = `${turn.id}-m${at}`;
    if ("say" in step) return liveStep(turn, at);
    return [
      announce(step, msgId),
      callFrame(step, msgId, at + 1, step.input),
      ...Array.from({ length: step.reported === undefined ? 0 : FRAMES_WHILE_REPORTING }, () => ({
        type: "tool_progress",
        tool_use_id: step.id,
        tool_name: step.tool,
        elapsed_time_seconds: 1,
        parent_tool_use_id: null,
      })),
      ...resultOf(step),
    ];
  });
  return [...frames, endOf(turn)].map((frame) => ({ ...frame, ipc_version: 2 }));
}

/** The `tugtool` commands by which a call's own command would report, in order. */
export function reportCommands(call: Call): string[][] {
  if (call.reported === undefined) return [];
  const { label, unit, units } = call.reported;
  return [
    ["plan", label, "--unit", unit, "--of", ...units.map(({ name }) => name)],
    ...units.flatMap(({ name, status, title, message }) => [
      ["start", label, name],
      [
        "done",
        label,
        name,
        status,
        ...(title === undefined ? [] : ["--title", title]),
        ...(message === undefined ? [] : ["--message", message]),
      ],
    ]),
    ["finish", label],
  ].map((args) => ["report", "unit", ...args]);
}

/** A turn as it ran: the id its prompt was sent under, and when it began and ended. */
export interface RanTurn {
  turn: Turn;
  submissionId: string;
  beganMs: number;
  endedMs: number;
}

/** The transcript Claude Code would have left on disk for these turns. */
export function onDisk(cwd: string, sessionId: string, ran: readonly RanTurn[]): string {
  let parentUuid: string | null = null;
  const lines: Decoded[] = [];
  const entry = (type: "user" | "assistant", uuid: string, atMs: number, message: Decoded, rest: Decoded = {}): void => {
    lines.push({
      isSidechain: false,
      userType: "external",
      cwd,
      sessionId,
      version: "2.1.105",
      gitBranch: "main",
      parentUuid,
      type,
      uuid,
      timestamp: new Date(atMs).toISOString(),
      message: { role: type, ...message },
      ...rest,
    });
    parentUuid = uuid;
  };
  for (const { turn, submissionId, beganMs, endedMs } of ran) {
    entry("user", submissionId, beganMs, { content: [{ type: "text", text: turn.prompt }] });
    turn.steps.forEach((step, at) => {
      const atMs = beganMs + ((endedMs - beganMs) * (at + 1)) / turn.steps.length;
      entry("assistant", randomUUID(), atMs, {
        id: `${turn.id}-m${at}`,
        type: "message",
        model: "claude-opus-4-8",
        content: [
          "say" in step
            ? { type: "text", text: step.say }
            : { type: "tool_use", id: step.id, name: step.tool, input: step.input },
        ],
        stop_reason: at === turn.steps.length - 1 ? "end_turn" : "tool_use",
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      });
      if ("say" in step) return;
      entry(
        "user",
        randomUUID(),
        atMs,
        { content: [{ type: "tool_result", tool_use_id: step.id, is_error: step.failed === true, content: step.output }] },
        step.structured === undefined ? {} : { toolUseResult: step.structured },
      );
    });
  }
  return `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`;
}

/** Tells turns to one Session card. */
export class Teller {
  constructor(
    private readonly app: App,
    private readonly cardId: string,
    private readonly sessionId: string,
  ) {}

  private async drive(actions: readonly SessionDriveAction[]): Promise<void> {
    for (const action of actions) await this.app.driveSession(this.cardId, action);
  }

  frames(frames: readonly Decoded[]): Promise<void> {
    return this.drive(frames.map((frame) => ingest(this.sessionId, frame)));
  }

  async open(turn: Turn): Promise<void> {
    await this.drive([{ op: "send", text: turn.prompt }]);
    await this.frames([{ type: "prompt_anchor", promptUuid: `${turn.id}-u` }]);
  }

  /** Tell the steps `from` up to `to` of an open turn. */
  async steps(turn: Turn, from = 0, to = turn.steps.length): Promise<void> {
    for (let at = from; at < to; at += 1) await this.frames(liveStep(turn, at));
  }

  /** Begin the check at step `at` and leave it running, its first unit landed. */
  begin(turn: Turn, at: number): Promise<void> {
    return this.frames(liveStep(turn, at).slice(0, 5));
  }

  /** The model begins to write the call at step `at`. */
  announce(turn: Turn, at: number): Promise<void> {
    const call = callAt(turn, at);
    const msgId = `${turn.id}-m${at}`;
    return this.frames([announce(call, msgId), callFrame(call, msgId, at + 1, {})]);
  }

  /** It has written `bytes` of the call's input so far, the path included when it takes one. */
  write(turn: Turn, at: number, bytes: number): Promise<void> {
    const call = callAt(turn, at);
    return this.frames([
      {
        type: "tool_input_progress",
        msg_id: `${turn.id}-m${at}`,
        seq: at + 1,
        block_index: 0,
        tool_use_id: call.id,
        tool_name: call.tool,
        bytes,
        content_lines: 0,
        file_path: call.input.file_path ?? null,
      },
    ]);
  }

  /** The whole input has come, and the call runs. */
  run(turn: Turn, at: number): Promise<void> {
    const call = callAt(turn, at);
    return this.frames([callFrame(call, `${turn.id}-m${at}`, at + 1, call.input)]);
  }

  /** The call has ended. */
  finish(turn: Turn, at: number): Promise<void> {
    return this.frames(resultOf(callAt(turn, at)));
  }

  end(turn: Turn): Promise<void> {
    return this.frames([endOf(turn)]);
  }

  async live(turn: Turn): Promise<void> {
    await this.open(turn);
    await this.steps(turn);
    await this.end(turn);
  }

  /** The whole session, as a relaunched app is told it. */
  async replay(turns: readonly Turn[]): Promise<void> {
    const frames: Decoded[] = [{ type: "replay_started" }];
    let clock = EPOCH_MS;
    for (const turn of turns) {
      const began = clock;
      frames.push({ type: "add_user_message", content: [{ type: "text", text: turn.prompt }], timestamp: clock });
      turn.steps.forEach((step, at) => {
        clock += STEP_MS;
        const msgId = `${turn.id}-m${at}`;
        if ("say" in step) {
          frames.push(
            { type: "content_block_start", msg_id: msgId, block_index: 0, kind: "text", timestamp: clock },
            textOf(msgId, step.say),
          );
          return;
        }
        frames.push(
          { ...announce(step, msgId), timestamp: clock },
          { ...callFrame(step, msgId, at + 1, step.input), timestamp: clock },
          ...resultOf(step).map((frame) => ({ ...frame, timestamp: clock + 5_000 })),
        );
        if (step.reported !== undefined) {
          const run = reportOf(step, step.reported, clock, step.reported.units.length);
          frames.push({ type: "settled_runs", calls: [{ tool_use_id: step.id, runs: [{ ...run, at_ms: clock }] }] });
        }
      });
      clock += STEP_MS;
      frames.push({
        ...endOf(turn),
        timestamp: clock,
        telemetry: {
          cost: {
            inputTokens: 0,
            outputTokens: 0,
            cacheCreationInputTokens: 0,
            cacheReadInputTokens: 0,
            totalCostUsd: 0,
          },
          wallClockMs: clock - began,
          awaitingApprovalMs: 0,
          transportDowntimeMs: 0,
          activeMs: clock - began,
          ttftMs: null,
          ttftcMs: null,
          reconnectCount: 0,
          maxStreamGapMs: 0,
          sessionInitTokens: null,
        },
      });
      clock += STEP_MS;
    }
    frames.push({ type: "replay_complete", count: turns.length });
    await this.frames(frames);
  }
}

// ── The turns ────────────────────────────────────────────────────────────

/** The check every work turn runs, red and then green. */
export const CHECK_COMMAND = "bun test src/parser";

const tests = (red: boolean): Reported => ({
  label: "parser",
  unit: "file",
  units: [
    { name: "lexer.test.ts", status: "pass" },
    red
      ? { name: "parser.test.ts", status: "fail", title: "keeps a trailing comma", message: "expected 3, got 2" }
      : { name: "parser.test.ts", status: "pass" },
  ],
});

const edit = (id: string, path: string): Call => ({
  id,
  tool: "Edit",
  input: { file_path: path, old_string: "const a = 1;", new_string: "const a = 2;\nconst b = 3;" },
  output: `The file ${path} has been updated.`,
  structured: {
    filePath: path,
    oldString: "const a = 1;",
    newString: "const a = 2;\nconst b = 3;",
    originalFile: "const a = 1;\n",
    structuredPatch: [
      { oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines: ["-const a = 1;", "+const a = 2;", "+const b = 3;"] },
    ],
  },
});

/** Where a work turn's steps are, for a test that stops among them. */
export const AT = { red: 3, record: 6, green: 7 } as const;

export const answerOf = (id: string): string => `The parser keeps a trailing comma now, by ${id}.`;

/**
 * A turn that looks, runs a check that goes red, changes two files, keeps a
 * record, and runs the check again green. `id` keeps its calls its own.
 */
export function workTurn(id: string, prompt = `Fix the trailing comma, ${id}`): Turn {
  return {
    id,
    prompt,
    steps: [
      { id: `${id}-look1`, tool: "Read", input: { file_path: "/proj/src/parser.ts" }, output: "1\tconst a = 1;\n" },
      { id: `${id}-look2`, tool: "Grep", input: { pattern: "trailingComma", path: "/proj/src" }, output: "src/lexer.ts\n" },
      { say: "The comma is dropped in one place." },
      {
        id: `${id}-red`,
        tool: "Bash",
        input: { command: CHECK_COMMAND, description: "Run the parser's tests" },
        output: "Exit code 1\n1 failed",
        failed: true,
        reported: tests(true),
      },
      edit(`${id}-edit1`, "/proj/src/parser.ts"),
      edit(`${id}-edit2`, "/proj/src/lexer.ts"),
      {
        id: `${id}-record`,
        tool: "Bash",
        input: { command: 'tugtool arc commit comma --message "Keep the comma"', description: "Record the round" },
        output: "ok\n",
      },
      {
        id: `${id}-green`,
        tool: "Bash",
        input: { command: CHECK_COMMAND, description: "Run the parser's tests again" },
        output: "2 passed\n",
        reported: tests(false),
      },
      { say: answerOf(id) },
    ],
  };
}

export const callsOf = (turn: Turn): Call[] => turn.steps.filter((step): step is Call => "id" in step);

export const blockOf = (id: string): string => `[data-tool-use-id="${id}"].tool-block-chrome`;
export const HEAD = '[data-slot="transcript-row-head"]';
export const HEAD_FOLD = '[data-slot="transcript-row-fold"]';
export const WORKED = '[data-slot="transcript-worked-head"]';
export const WORKED_FOLD = '[data-slot="transcript-worked-fold"]';
export const RECORDS = ".transcript-records-line";
export const RUNS = '[data-slot="transcript-row-runs"]';
export const FIGURE = '[data-slot="report-figure"]';
export const MADE_GOOD = '[data-slot="made-good-mark-words"]';
export const SESSION_HEAD = '[data-slot="session-head-figure"]';
export const turnOf = (id: string): string =>
  `.session-card-transcript-assistant-turn:has([data-tool-use-id^="${id}-"])`;

/** What a person sees of one turn, less how long things took. */
export interface DrawnTurn {
  /** The "Worked" row's words, or `null` for a turn whose work stands. */
  worked: string | null;
  workedOpen: boolean;
  /** The grouped rows on screen: their words, whether each is open, and the cells of what they reported. */
  rows: { words: string; open: boolean; cells: (string | null)[] }[];
  /** The calls on screen as blocks of their own. */
  calls: string[];
  /** What the assistant said, where it is on screen. */
  said: string[];
}

/** An expression: every turn of the transcript as it is drawn, first to last. */
export const DRAWN_TURNS = `(function () {
  const shown = (el) => el.getBoundingClientRect().height > 0;
  const words = (el) => el.textContent.replace(/\\d+(\\.\\d+)?(ms|s)/g, "").replace(/\\s+/g, " ").trim();
  const open = (el, fold) => (el.querySelector(fold)?.getAttribute("aria-label") ?? "").startsWith("Hide");
  return Array.from(document.querySelectorAll(".session-card-transcript-assistant-turn")).map((turn) => {
    const all = (selector) => Array.from(turn.querySelectorAll(selector)).filter(shown);
    const worked = all(${JSON.stringify(WORKED)})[0] ?? null;
    return {
      worked: worked === null ? null : words(worked),
      workedOpen: worked !== null && open(worked, ${JSON.stringify(WORKED_FOLD)}),
      rows: all(${JSON.stringify(HEAD)}).map((row) => ({
        words: words(row),
        open: open(row, ${JSON.stringify(HEAD_FOLD)}),
        cells: Array.from(row.querySelectorAll(".tug-progress-row-cell"), (cell) => cell.getAttribute("data-status")),
      })),
      calls: all("[data-tool-use-id].tool-block-chrome").map((block) => block.getAttribute("data-tool-use-id")),
      said: all(".session-card-transcript-code-body").map(words),
    };
  });
})()`;
