/**
 * transcript-type-fixture.ts — one transcript holding every kind of block, for
 * the drawn-text probe (`at1065`).
 *
 * Each batch is one turn or one record between turns, in the shape the bridge
 * sends it. The tools are every one with a block of its own, which the probe
 * checks against the registrations, so a new tool joins this list or fails.
 *
 * @module tests/app-test/transcript-type-fixture
 */

import type { SessionDriveAction } from "./_harness";
import { picture } from "./conversation-fixture";
import {
  ANSI_OUTPUT,
  CHART_MARKDOWN,
  COMMIT_OUTPUT,
  COMMIT_RECEIPT,
  DIFF_OUTPUT,
  JOIN_RECEIPT,
  WHEEL_PROMPT,
  readFileBody,
} from "./find-fidelity-fixture";
import { ingest } from "./find-probes";

type Frame = Record<string, unknown>;

/** One tool call, as it began and as it came back. */
export interface FixtureCall {
  id: string;
  tool: string;
  input: Frame;
  output: string;
  failed?: true;
  structured?: Frame;
  /** What the command reported while it ran. */
  report?: Frame;
  /** The agent call this one ran inside. */
  parent?: string;
}

const CWD = "/tmp/at1065";
const SHA = "0123456789abcdef0123456789abcdef01234567";

/** Markdown with every element the renderer draws text in. */
const MARKDOWN = [
  "# A first heading with `code`",
  "",
  "Prose with **a bold lead**, *a slanted word*, `inline code`, ~~a struck one~~ and [a link](https://example.test/).",
  "",
  "### A third heading",
  "",
  "- a list item with `code` in it",
  "  1. an ordered one inside",
  "- [x] a task that is done",
  "",
  "> A quotation with **bold** and `code`.",
  "",
  "#### A fourth heading",
  "",
  "| column | other |",
  "|---|---|",
  "| cell | `code` |",
  "",
  "```ts",
  "const three = 3; // a comment",
  "```",
  "",
  "```tugrun",
  "git status",
  "```",
  "",
  "```tugprompt",
  "Read the parser and say what it drops.",
  "```",
].join("\n");

const DIAGRAM = [
  "```tugdiagram",
  JSON.stringify({
    tugdiagram: 1,
    form: "flow",
    title: "A request is checked first",
    columns: [
      [{ id: "a", name: "Client", key: 1, what: "Sends a request.", where: "src/client.ts" }],
      [{ id: "b", name: "Server", sub: "answers" }],
    ],
    edges: [{ from: "a", to: "b", label: "asks" }],
  }),
  "```",
].join("\n");

const LONG_OUTPUT = Array.from({ length: 30 }, (_, i) => `line ${i + 1} of the job's output`).join("\n");

/** A run with a pass, a red that says why, and one that was skipped. */
const REPORT: Frame = {
  run_id: "checks-run",
  label: "checks",
  text: "done",
  done: 3,
  total: 3,
  failures: 1,
  unit: "file",
  units: [
    { name: "lexer.test.ts", index: 0, status: "pass", passed: 4, total: 4, ms: 1200 },
    {
      name: "parser.test.ts",
      index: 1,
      status: "fail",
      passed: 2,
      total: 3,
      ms: 2400,
      title: "keeps a trailing comma",
      message: "src/parser.ts:12:3 expected 3, got 2\n  at parse (src/parser.ts:12:3)",
    },
    { name: "tokens.test.ts", index: 2, status: "skipped" },
  ],
  seq: 4,
  ord: 1,
  finished: true,
};

/** Every call of the transcript, in the turns they are told in. */
export const CALL_TURNS: readonly (readonly FixtureCall[])[] = [
  [
    {
      id: "read",
      tool: "Read",
      input: { file_path: `${CWD}/elements.ts`, offset: 1, limit: 60 },
      output: "ok",
      structured: {
        type: "text",
        file: { content: readFileBody(), filePath: `${CWD}/elements.ts`, startLine: 1, numLines: 60, totalLines: 90 },
      },
    },
    {
      id: "glob",
      tool: "Glob",
      input: { pattern: "src/**/*.ts", path: CWD },
      output: "src/a.ts\nsrc/b.ts",
      structured: { filenames: ["src/a.ts", "src/deep/b.ts"], numFiles: 3, truncated: true, durationMs: 12 },
    },
    {
      id: "grep",
      tool: "Grep",
      input: { pattern: "comma", path: CWD, glob: "*.ts", output_mode: "content" },
      output: "src/a.ts:2:// a comma here",
      structured: {
        mode: "content",
        numFiles: 1,
        numMatches: 2,
        truncated: false,
        files: [
          {
            path: "src/a.ts",
            matches: [
              { line: 2, text: "// a comma here", spans: [[5, 10]] },
              { line: 9, text: "const comma = 1;", spans: [[6, 11]] },
            ],
          },
        ],
      },
    },
    {
      id: "grep-files",
      tool: "Grep",
      input: { pattern: "lexer", path: CWD },
      output: "src/lexer.ts",
      structured: { mode: "files_with_matches", filenames: ["src/lexer.ts"], numFiles: 1 },
    },
  ],
  [
    {
      id: "edit",
      tool: "Edit",
      input: { file_path: `${CWD}/a.ts`, old_string: "const a = 1;", new_string: "const a = 2;\nconst b = 3;" },
      output: "updated",
      structured: {
        filePath: `${CWD}/a.ts`,
        oldString: "const a = 1;",
        newString: "const a = 2;\nconst b = 3;",
        originalFile: "const a = 1;\n",
        structuredPatch: [
          { oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines: ["-const a = 1;", "+const a = 2;", "+const b = 3;"] },
        ],
      },
    },
    {
      id: "write",
      tool: "Write",
      input: { file_path: `${CWD}/new.md`, content: "# New\n\nA file.\n" },
      output: "created",
      structured: { filePath: `${CWD}/new.md`, content: "# New\n\nA file.\n", created: true },
    },
    {
      id: "notebook",
      tool: "NotebookEdit",
      input: { notebook_path: `${CWD}/study.ipynb`, cell_id: "c3", cell_type: "code", edit_mode: "replace", new_source: "print(2)" },
      output: "updated",
      structured: {
        notebookPath: `${CWD}/study.ipynb`,
        cellId: "c3",
        cellType: "code",
        editMode: "replace",
        oldSource: "print(1)",
        newSource: "print(2)",
      },
    },
    { id: "edit-failed", tool: "Edit", input: { file_path: `${CWD}/b.ts`, old_string: "x", new_string: "y" }, output: "String to replace not found in file.", failed: true },
  ],
  [
    { id: "bash", tool: "Bash", input: { command: "ls --color=always", description: "List the files" }, output: ANSI_OUTPUT },
    { id: "bash-long", tool: "Bash", input: { command: "cat one.log &&\n  cat two.log", description: "Print the logs" }, output: LONG_OUTPUT },
    { id: "bash-failed", tool: "Bash", input: { command: "cat missing" }, output: "Exit code 1\ncat: missing: No such file or directory", failed: true },
    { id: "bash-diff", tool: "Bash", input: { command: "git diff -- src/one.ts" }, output: DIFF_OUTPUT },
    { id: "bash-commit", tool: "Bash", input: { command: 'git commit -m "settle the element"' }, output: COMMIT_OUTPUT },
  ],
  [
    {
      id: "bash-report",
      tool: "Bash",
      input: { command: "./run-checks", description: "Run the checks" },
      output: "Exit code 1\n1 failed",
      failed: true,
      report: REPORT,
    },
    {
      id: "monitor",
      tool: "Monitor",
      input: { command: "tail -f build.log", until: "done", timeout: 60_000 },
      output: LONG_OUTPUT,
    },
  ],
  [
    {
      id: "agent",
      tool: "Agent",
      input: { description: "Find the callers", prompt: "Look for every caller.", subagent_type: "Explore" },
      output: "Two callers.",
      structured: {
        agentType: "Explore",
        status: "completed",
        content: [{ type: "text", text: "Two callers, both in `src/a.ts`." }],
        totalDurationMs: 3566,
        totalTokens: 15_700,
        totalToolUseCount: 1,
      },
    },
    { id: "agent-child", tool: "Bash", parent: "agent", input: { command: "git grep caller" }, output: "src/a.ts: caller()" },
    {
      id: "send",
      tool: "SendMessage",
      input: { to: "explorer", summary: "one more look", message: "Look in **tests** too.", notify_when_idle: true },
      output: "Message sent.",
    },
    { id: "list-agents", tool: "ListAgents", input: {}, output: "explorer: running\nreviewer: idle" },
    { id: "skill", tool: "Skill", input: { skill: "tugplug:draft", args: "write the landing draft" }, output: "done" },
  ],
  [
    {
      id: "question",
      tool: "AskUserQuestion",
      input: {
        questions: [
          {
            question: "Which cover hides the band?",
            header: "Cover",
            multiSelect: false,
            options: [
              { label: "a new one", description: "adds a cover of its own" },
              { label: "the neighbor", description: "widens the neighbor over the band" },
            ],
          },
        ],
      },
      output: "answered",
      structured: { answers: { "Which cover hides the band?": "a new one" } },
    },
    {
      id: "findings",
      tool: "ReportFindings",
      input: {
        level: "high",
        findings: [
          {
            file: "src/parser.ts",
            line: 12,
            summary: "The comma is dropped.",
            short_summary: "Comma dropped",
            failure_scenario: "A list ending in `,` loses it.",
            category: "correctness",
            verdict: "CONFIRMED",
            outcome: "fixed",
          },
        ],
      },
      output: "reported",
    },
  ],
  [
    { id: "fetch", tool: "WebFetch", input: { url: "https://example.test/page", prompt: "Summarize it" }, output: "### Fetched\n\n- one thing\n- `another`" },
    {
      id: "search",
      tool: "WebSearch",
      input: { query: "trailing commas", allowed_domains: ["example.test"] },
      output: "- [Commas](https://example.test/commas) — where they go\n- [Lists](https://example.test/lists) — what ends them",
    },
    { id: "default", tool: "SomeNewTool", input: { a: 1, b: { c: "two", d: [true, null] } }, output: '{"ok": true}' },
  ],
  [
    { id: "enter-tree", tool: "EnterWorktree", input: { branch: "side", path: `${CWD}/side` }, output: "Entered the worktree." },
    { id: "task-list", tool: "TaskList", input: {}, output: "#1 [completed] Read it\n#2 [in_progress] Write it" },
    { id: "task-get", tool: "TaskGet", input: { taskId: "2" }, output: "Task #2: Write it\nStatus: in_progress" },
    { id: "task-output", tool: "TaskOutput", input: { taskId: "b1", block: true, timeout: 5000 }, output: LONG_OUTPUT },
    { id: "task-create", tool: "TaskCreate", input: { subject: "Write the parser", description: "All of it" }, output: "Task #3 created successfully: Write the parser" },
    { id: "task-update", tool: "TaskUpdate", input: { taskId: "3", status: "completed" }, output: "Updated task #3 status" },
  ],
  [
    { id: "cron-create", tool: "CronCreate", input: { cron: "0 9 * * 1", prompt: "check the build", recurring: true, durable: true }, output: "Scheduled job c1." },
    { id: "cron-list", tool: "CronList", input: {}, output: "c1: 0 9 * * 1 — check the build" },
    { id: "trigger", tool: "RemoteTrigger", input: { action: "run", trigger_id: "t1", body: { ref: "main" } }, output: '{"status": "queued"}' },
    { id: "guide", tool: "ShareOnboardingGuide", input: { mode: "create" }, output: "Created https://example.test/guide/abc" },
    {
      id: "workflow",
      tool: "Workflow",
      input: { script: "export const meta = { name: 'sweep', description: 'Sweep the tree' };\nawait agent('look');" },
      output: "Started workflow wf_abcdef.",
    },
    { id: "design", tool: "DesignSync", input: { method: "upload", projectId: "p1", path: "tokens", files: ["a.css"] }, output: "Uploaded 1 file." },
    {
      id: "plugin",
      tool: "SavePlugin",
      input: { path: "./plugin", description: "A plugin", pluginName: "sweeper", pluginVersion: "1.0.0", mode: "create", sendsFiles: 3, sendsBytes: 2048 },
      output: "Saved.",
    },
  ],
];

/** The id a call is drawn under. */
export const callId = (sessionId: string, call: string): string => `${sessionId}-${call}`;

/** Dated after the turns, since the transcript seats a record by its time. */
const shell = (sessionId: string, name: string, command: string, output: string, exitCode = 0): SessionDriveAction[] => [
  { op: "shellExchange", exchangeId: `${sessionId}-${name}`, command, output, cwd: CWD, exitCode, startedAtMs: Date.now() + 60_000 },
];

/** The records between the turns, each its own batch. */
function records(sessionId: string): SessionDriveAction[][] {
  const run = (name: string, command: string, output: string, exitCode = 0) => shell(sessionId, name, command, output, exitCode);
  return [
    run("sh", "ls -la", "total 0\n-rw-r--r-- a.ts"),
    run("sh-failed", "false", "nothing to say", 1),
    run("commit", "/commit", COMMIT_RECEIPT),
    run("push", "/push", `pushed main → origin/main · 1 commit(s) · 1111111..${SHA.slice(0, 7)}\nLand the census`),
    run("join", "/arc-join", JOIN_RECEIPT),
    run("discard", "/arc-discard", "discarded spike · 2 round(s), 3 file(s)\nfirst round\nsecond round"),
    run("note", "arc step demo start", "demo: step 1/3 started — carve the first slice"),
    run("notice", "tug notice usage", "The limit resets at 9:10pm."),
    run(
      "stopped",
      "/arc-run demo",
      [
        "arc stopped · demo · in implement — it met a decision that is yours to make, so it stopped rather than asking",
        "opened on .tug/arcs/demo/brief.md",
        "implement · opus · sess-implement",
        "plan 1 of 3 steps done",
        "Which cover hides the band?",
        "found · the neighbor reaches the band",
        "guessed · the flash is the band",
        "tried · widening the neighbor",
        "choice · the neighbor",
        "does · widens it over the band",
        "choice · a new one",
        "recommended · a new one",
      ].join("\n"),
    ),
    run("complete", "/arc-run done", "arc complete · done\nopened on .tug/arcs/done/brief.md\naudit · opus · sess-audit\nplan 3 of 3 steps done"),
    run(
      "reaudit",
      "/arc-reaudit demo",
      [
        "arc: demo",
        "run: r1",
        `base: main ${SHA}`,
        "subject: Land the census",
        "state: seated",
        "why: the deck went red",
        "started: 2026-12-30T10:00:00Z",
        "ended: 2026-12-30T10:04:00Z",
        "surface: deck\tfail\t11\t12\t60000\tkeeps a comma\texpected 3, got 2\tcheck\t",
        "surface: rust\tpass\t9\t9\t30000\t\t\tcheck\treused",
      ].join("\n"),
    ),
  ];
}

/** Every batch of the settled transcript, in order. */
export function typeFixtureBatches(sessionId: string): SessionDriveAction[][] {
  const f = (frame: Frame): SessionDriveAction => ingest(sessionId, frame);
  const open = (n: string, text: string): SessionDriveAction[] => [
    { op: "send", text },
    f({ type: "prompt_anchor", promptUuid: `${sessionId}-u-${n}` }),
  ];
  const close = (n: string): SessionDriveAction => f({ type: "turn_complete", seq: 0, msg_id: `${sessionId}-m-${n}`, result: "success" });
  const say = (n: string, text: string, block = 0): SessionDriveAction[] => [
    f({ type: "content_block_start", msg_id: `${sessionId}-m-${n}`, block_index: block, kind: "text" }),
    f({ type: "assistant_text", seq: block, rev: 0, status: "complete", msg_id: `${sessionId}-m-${n}`, block_index: block, text, is_partial: false }),
  ];
  const tell = (n: string, call: FixtureCall, seq: number): SessionDriveAction[] => {
    const id = callId(sessionId, call.id);
    return [
      f({
        type: "tool_use",
        msg_id: `${sessionId}-m-${n}`,
        tool_use_id: id,
        tool_name: call.tool,
        input: call.input,
        seq,
        ...(call.parent === undefined ? {} : { parent_tool_use_id: callId(sessionId, call.parent) }),
      }),
      ...(call.report === undefined ? [] : [f({ type: "report", tool_use_id: id, first_at_ms: Date.now(), ...call.report })]),
      f({ type: "tool_result", tool_use_id: id, is_error: call.failed === true, output: call.output }),
      ...(call.structured === undefined
        ? []
        : [f({ type: "tool_use_structured", tool_use_id: id, tool_name: call.tool, structured_result: call.structured })]),
    ];
  };

  return [
    // A picture on a prompt. Replayed, since a replayed prompt brings its
    // picture with it, and so before anything live.
    [
      f({ type: "replay_started" }),
      f({ type: "add_user_message", content: [{ type: "text", text: "look at this " }, picture()] }),
      ...say("shot", "Seen."),
      close("shot"),
      f({ type: "replay_complete", count: 1, firstLoadedTurnIndex: 0, totalTurns: 1, hasOlder: false }),
    ],
    // Next, so that the thought is on screen at the top of the transcript.
    [
      ...open("think", "think about it"),
      f({ type: "content_block_start", msg_id: `${sessionId}-m-think`, block_index: 0, kind: "thinking" }),
      f({
        type: "thinking_text",
        msg_id: `${sessionId}-m-think`,
        block_index: 0,
        seq: 1,
        rev: 0,
        text: "The **first** line of a thought with `code` in it.\n\nAnd a second.",
        is_partial: false,
        status: "complete",
      }),
      ...say("think", "So that is that.", 1),
      close("think"),
    ],
    [...open("prose", "> a quoted line\n\nShow me `everything`, **please**"), ...say("prose", MARKDOWN), close("prose")],
    ...CALL_TURNS.map((calls, at) => [
      ...open(`calls${at}`, `do the work of turn ${at}`),
      ...calls.flatMap((call, i) => tell(`calls${at}`, call, i + 1)),
      ...say(`calls${at}`, `Turn ${at} is done.`, calls.length + 1),
      close(`calls${at}`),
    ]),
    // More pictures than the turn's strip shows. None is on disk, which leaves
    // each its place, and the count of the rest.
    [
      ...open("pictures", "compare them"),
      ...Array.from({ length: 10 }, (_, i) =>
        tell("pictures", { id: `picture${i}`, tool: "Read", input: { file_path: `${CWD}/sheet-${i}.png` }, output: "ok" }, i + 1),
      ).flat(),
      ...say("pictures", "They differ.", 11),
      close("pictures"),
    ],
    // What Tug and an arc say while a turn is open. The turn is a batch of its
    // own: a note that outruns it is seated between turns.
    [...open("notes", "carry on"), ...say("notes", "Carrying on.")],
    [
      { op: "arcNote", exchangeId: `${sessionId}-live-note`, command: "arc commit demo", text: "demo: round 0ae618a02 — remove the wiring", cwd: CWD },
      f({ type: "tug_notice", origin: "usage", text: "A notice while the turn runs." }),
      close("notes"),
    ],
    [
      f({ type: "wake_started", wake_trigger: { task_id: "wake-1", tool_use_id: "tc-wake", status: "completed", summary: "loop pacing", output_file: "" } }),
      ...say("wake", "Awake."),
      close("wake"),
    ],
    [f({ type: "compact_boundary", trigger: "manual", pre_tokens: 605_470, post_tokens: 9_205 })],
    [f({ type: "replay_stage", stage: "implement", model: "opus", document: ".tug/arcs/demo/tasks.md", arc: "demo" })],
    [f({ type: "replay_relocation", from_dir: "/tmp/old", to_dir: "/tmp/new" })],
    [
      f({
        type: "tug_notice",
        origin: "base-motion",
        text: 'Arc "demo" was replayed onto main at fd5978f4e while you were between turns.',
        facts: { kind: "replayed", arc: "demo", base: "main", sha: SHA, paths: ["src/moved.rs", "docs/notes.md"], rounds: 3 },
      }),
      ...say("motion", "Noted."),
      close("motion"),
    ],
    ...records(sessionId),
    [f({ type: "tug_notice", origin: "wheel", text: WHEEL_PROMPT }), ...say("wheel", "The step is done."), close("wheel")],
    [
      ...open("limit", "one more"),
      f({
        type: "content_block_start",
        msg_id: `${sessionId}-m-limit`,
        block_index: 0,
        kind: "text",
        api_error: {
          error: "rate_limit",
          rate_limit_info: { status: "rejected", resetsAt: 1_893_074_200, rateLimitType: "five_hour", overageStatus: "rejected", isUsingOverage: false },
        },
      }),
      f({
        type: "assistant_text",
        seq: 0,
        rev: 0,
        status: "complete",
        msg_id: `${sessionId}-m-limit`,
        block_index: 0,
        text: "You've hit your session limit · resets 9:10pm",
        is_partial: false,
      }),
      close("limit"),
    ],
    [...open("figures", "draw it"), ...say("figures", `${CHART_MARKDOWN}\n${DIAGRAM}`), close("figures")],
  ];
}

/** The call left running at the end, with its report part-way. */
export const RUNNING_CALL = "running";

/** One beside it that has reported and printed nothing. */
export const SILENT_CALL = "silent";

/** A turn that does not end: a check part-way through its report, and a command that has said nothing. */
export function runningTurn(sessionId: string): SessionDriveAction[] {
  const id = callId(sessionId, RUNNING_CALL);
  return [
    { op: "send", text: "and check it" },
    ingest(sessionId, { type: "prompt_anchor", promptUuid: `${sessionId}-u-running` }),
    ingest(sessionId, {
      type: "tool_use",
      msg_id: `${sessionId}-m-running`,
      tool_use_id: id,
      tool_name: "Bash",
      input: { command: "./run-checks", description: "Run the checks again" },
      seq: 1,
    }),
    ingest(sessionId, {
      type: "report",
      tool_use_id: id,
      first_at_ms: Date.now(),
      ...REPORT,
      run_id: "running-run",
      done: 1,
      failures: 0,
      text: "parser.test.ts",
      finished: false,
      units: [
        { name: "lexer.test.ts", index: 0, status: "pass" },
        { name: "parser.test.ts", index: 1, status: "running" },
        { name: "tokens.test.ts", index: 2, status: "pending" },
      ],
    }),
    ingest(sessionId, {
      type: "tool_use",
      msg_id: `${sessionId}-m-running`,
      tool_use_id: callId(sessionId, SILENT_CALL),
      tool_name: "Bash",
      input: { command: "sleep 60", description: "Wait a minute" },
      seq: 2,
    }),
  ];
}
