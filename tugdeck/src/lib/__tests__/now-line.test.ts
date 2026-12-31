/**
 * What the now line says, at every beat of two real turns and in every state
 * a running turn can be in.
 */

import { describe, expect, test } from "bun:test";

import { type NowLine, nowLine, type NowLineInput, nowLineWords } from "@/lib/now-line";
import CASES from "./fixtures/session-present.json";
import type { Message, ToolUseMessage } from "@/lib/code-session-store";
import {
  bash,
  beatsOf,
  GREEN,
  read,
  say,
  think,
  tool,
  TROUBLED,
} from "@/lib/transcript-rows/__tests__/recorded-turns";

const NOW = 100_000;

const state = (more: Partial<NowLineInput> = {}): NowLineInput => ({
  phase: "streaming",
  transportState: "online",
  transportDowntimeSegmentStartedAt: null,
  interruptInFlight: false,
  interruptInFlightSegmentStartedAt: null,
  interruptInFlightIntervals: [],
  stopStalled: false,
  streamStalled: false,
  apiRetry: null,
  compacting: false,
  compactingSince: null,
  pendingApproval: null,
  pendingQuestion: null,
  pendingAsk: null,
  pendingAskSince: null,
  awaitingApprovalSegmentStartedAt: null,
  commandDescriptions: {},
  submitAt: 0,
  messages: [],
  inputProgress: {},
  inputLandedAt: {},
  lastHeardAt: null,
  ...more,
});

/** The line, with how long it has stood at `NOW` in place of since when. */
const line = (more: Partial<NowLineInput> = {}): (Omit<NowLine, "since"> & { elapsedMs: number | null }) | null => {
  const said = nowLine(state(more));
  if (said === null) return null;
  const { since, ...words } = said;
  return { ...words, elapsedMs: since === null ? null : NOW - since };
};
const at = (message: Message, createdAt: number): Message => ({ ...message, createdAt });

/** The session one of the shared cases describes. */
function caseState({ stage, tool: name, input, path }: (typeof CASES)[number]): Partial<NowLineInput> {
  const asked = { request_id: "r", tool_name: name, tool_use_id: "a", input };
  switch (stage) {
    case "running":
      return { messages: [tool("a", name, input)] };
    case "writing":
      return { messages: [tool("a", name, {})], inputProgress: { a: { path } } };
    case "permission":
      return {
        phase: "awaiting_approval",
        messages: [tool("a", name, input)],
        pendingApproval: { ...asked, is_question: false },
      };
    case "question":
      return { phase: "awaiting_approval", pendingQuestion: { ...asked, is_question: true } };
    default:
      throw new Error(`no such stage: ${stage}`);
  }
}

/** The digest's own suite reads the same cases, so neither side's words can move alone. */
describe("the words the session digest uses too", () => {
  for (const one of CASES) {
    test(one.name, () => {
      const said = nowLine(state(caseState(one)));
      expect(said && nowLineWords(said)).toBe(one.line);
    });
  }
});

describe("at every beat of a real turn", () => {
  for (const [name, script] of [
    ["the green turn", GREEN],
    ["the troubled turn", TROUBLED],
  ] as const) {
    test(`${name}: the line is never empty, and names the call at work and no other`, () => {
      let messages: Message[] = [];
      expect(line({ messages })?.state).toBe("Thinking");
      for (const beat of beatsOf(script)) {
        messages = beat(messages);
        const said = line({ messages });
        expect(said?.state).not.toBe("");
        expect(said?.elapsedMs).not.toBeNull();
        const last = messages[messages.length - 1];
        const open = last.kind === "tool_use" && last.status === "pending" ? last.toolUseId : undefined;
        expect(said?.callId).toBe(open);
        if (open === undefined) {
          expect(said?.state).toBe(last.kind === "tool_use" ? "Thinking" : "Answering");
          expect(said?.subject).toBeUndefined();
        }
      }
    });
  }
});

describe("a call being written", () => {
  test("is named from the moment it is minted", () => {
    expect(line({ messages: [at(tool("a", "Bash", {}), NOW - 14_000)] })).toEqual({
      state: "Preparing a command",
      foot: "Preparing a command",
      callId: "a",
      elapsedMs: 14_000,
    });
  });

  test("shows its file, away from the foot", () => {
    const said = line({
      messages: [tool("a", "Write", {})],
      inputProgress: { a: { path: "/p/src/app.ts" } },
    });
    expect(said).toMatchObject({ state: "Writing", subject: "app.ts", join: "object", foot: "Writing a file" });
  });

  test("is the news over a call already running", () => {
    expect(line({ messages: [read("a"), tool("b", "Bash", {})] })?.callId).toBe("b");
  });
});

describe("a call running", () => {
  test("is said by the words written for it, and a file by its name", () => {
    const messages = [bash("a", "bun test")];
    expect(line({ messages })).toMatchObject({ state: "Running", subject: "bun test", join: "object" });
    const written = line({ messages, commandDescriptions: { a: "Test the deck" } });
    expect(written?.state).toBe("Test the deck");
    expect(written?.subject).toBeUndefined();
    expect(line({ messages: [read("a", "/p/a.ts")] })?.subject).toBe("a.ts");
  });

  test("is timed from when its input was complete", () => {
    const messages = [at(bash("a", "ls"), NOW - 60_000)];
    expect(line({ messages })?.elapsedMs).toBe(60_000);
    expect(line({ messages, inputLandedAt: { a: NOW - 5_000 } })?.elapsedMs).toBe(5_000);
  });

  test("may take no input at all", () => {
    expect(line({ messages: [tool("a", "TaskList", {})], inputLandedAt: { a: 0 } })?.state).toBe("Running TaskList");
  });

  test("among several is counted, and the latest is named, as its row names it", () => {
    const messages = [at(read("a", "a.ts"), 2_000), at(bash("b", "bun test"), 1_000), at(read("c", "c.ts"), 3_000)];
    expect(line({ messages })).toEqual({
      state: "Running 3 calls",
      subject: "c.ts",
      foot: "Running 3 calls",
      callId: "c",
      elapsedMs: NOW - 3_000,
    });
  });

  test("beside others of its kind is counted as what their row is called", () => {
    const edit = (id: string) => tool(id, "Edit", { file_path: `/p/${id}.ts` });
    const counted = (messages: Message[]) => line({ messages })?.state;
    expect(counted([bash("a", "bun test"), bash("b", "just lint")])).toBe("Running 2 checks");
    expect(counted([read("a"), tool("b", "Grep", { pattern: "x" })])).toBe("Running 2 reads");
    expect(counted([read("a"), read("b")])).toBe("Reading 2 files");
    expect(counted([edit("a"), edit("b")])).toBe("Making 2 changes");
    expect(counted([bash("a", "bun test"), edit("b")])).toBe("Running 2 calls");
  });

  test("inside a subagent is the subagent's to show", () => {
    const agent = tool("a", "Agent", { description: "Look for callers" });
    const child = tool("b", "Bash", {}, { parentToolUseId: "a" });
    expect(line({ messages: [agent, child] })).toMatchObject({ state: "Look for callers", callId: "a" });
  });
});

describe("at the foot of the turn, under the row that says which work it is", () => {
  const WORK: [name: string, input: object, writing: string, running: string][] = [
    ["Read", { file_path: "/p/a.ts" }, "Reading a file", "Reading a file"],
    ["Write", { file_path: "/p/a.ts", content: "x" }, "Writing a file", "Writing a file"],
    ["Edit", { file_path: "/p/a.ts" }, "Editing a file", "Editing a file"],
    ["Grep", { pattern: "x" }, "Searching", "Searching"],
    ["Glob", { pattern: "*.ts" }, "Finding files", "Finding files"],
    ["Bash", { command: "make", description: "Build it" }, "Preparing a command", "Running a command"],
    ["Bash", { command: "bun test", description: "Test it" }, "Preparing a command", "Running a check"],
    ["Agent", { description: "Look for callers" }, "Preparing an agent", "Running an agent"],
    ["Skill", { skill: "tugplug:brief" }, "Preparing a skill", "Running a skill"],
    ["tugplug:brief", { args: "x" }, "Preparing a skill", "Running a skill"],
    ["WebFetch", { url: "https://example.com" }, "Reading a web page", "Reading a web page"],
    ["WebSearch", { query: "x" }, "Searching the web", "Searching the web"],
    ["mcp__my_mail__search", { query: "invoices" }, "Preparing to use search", "Using search"],
  ];
  for (const [name, input, writing, running] of WORK) {
    test(`${name}: ${running}`, () => {
      expect(line({ messages: [tool("a", name, {})] })?.foot).toBe(writing);
      expect(line({ messages: [tool("a", name, input)], commandDescriptions: { a: "Its own words" } })?.foot).toBe(running);
    });
  }

  test("what nothing above says is left to the line", () => {
    const apiRetry = { attempt: 2, maxRetries: 10, deadline: NOW, error: "overloaded", errorStatus: 529 };
    expect(line({ apiRetry })?.foot).toBeUndefined();
    expect(line()?.foot).toBeUndefined();
  });
});

describe("the model at work", () => {
  test("answers, or thinks from the last thing that happened, its first thought sent or not", () => {
    expect(line({ submitAt: NOW - 4_000, messages: [at(think("Hm."), NOW - 3_000)] })).toEqual({ state: "Thinking", elapsedMs: 4_000 });
    expect(line({ messages: [at(say("So."), NOW - 2_000)] })).toEqual({ state: "Answering", elapsedMs: 2_000 });
    const done: ToolUseMessage = tool("a", "Read", {}, { createdAt: 50_000, status: "done", toolWallMs: 44_000 });
    expect(line({ messages: [done] })).toEqual({ state: "Thinking", elapsedMs: 6_000 });
  });

  test("a question it works on past is not a call at work", () => {
    const messages = [tool("q", "AskUserQuestion", { questions: [] }), say("Meanwhile.")];
    expect(line({ messages })?.state).toBe("Answering");
  });
});

describe("a turn held up", () => {
  const messages = [bash("a", "rm -r build")];

  test("waits for the user, saying for what", () => {
    const held = { phase: "awaiting_approval", awaitingApprovalSegmentStartedAt: NOW - 9_000, messages } as const;
    expect(
      line({ ...held, pendingApproval: { request_id: "r", is_question: false, tool_name: "Bash", tool_use_id: "a" } }),
    ).toEqual({
      state: "Waiting for permission",
      subject: "Running rm -r build",
      join: "awaited",
      foot: "Waiting for your permission",
      callId: "a",
      elapsedMs: 9_000,
    });
    expect(
      line({ ...held, pendingQuestion: { request_id: "r", is_question: true, question: "Which one?" } }),
    ).toEqual({
      state: "Waiting for your answer",
      subject: "Which one?",
      join: "awaited",
      foot: "Waiting for your answer",
      elapsedMs: 9_000,
    });
  });

  test("says what a subagent's call wants allowed, though the call is its block's to show", () => {
    const agent = tool("a", "Agent", { description: "Look for callers" });
    const child = tool("b", "Bash", { command: "rm -r build" }, { parentToolUseId: "a" });
    const asked = { request_id: "r", is_question: false, tool_name: "Bash", tool_use_id: "b", input: child.input };
    const held = { phase: "awaiting_approval", messages: [agent, child] } as const;
    expect(line({ ...held, pendingApproval: asked })?.subject).toBe("Running rm -r build");
    const written = { b: "Clear the build" };
    expect(line({ ...held, pendingApproval: asked, commandDescriptions: written })?.subject).toBe("Clear the build");
  });

  test("answers a question asked from outside the turn", () => {
    const pendingAsk = {
      requestId: "r",
      title: "Stop the build?",
      description: null,
      options: [],
      unattendedChoice: null,
      countdownSecs: null,
    };
    expect(line({ messages, pendingAsk, pendingAskSince: NOW - 12_000 })).toEqual({
      state: "Waiting for your answer",
      subject: "Stop the build?",
      join: "awaited",
      foot: "Waiting for your answer",
      elapsedMs: 12_000,
    });
  });

  test("compacts", () => {
    expect(line({ messages, compacting: true, compactingSince: NOW - 70_000 })).toEqual({
      state: "Compacting context",
      elapsedMs: 70_000,
    });
  });

  test("retries, with the reason", () => {
    const apiRetry = { attempt: 2, maxRetries: 10, deadline: NOW, error: "overloaded", errorStatus: 529 };
    expect(line({ apiRetry, lastHeardAt: NOW - 8_000 })).toEqual({
      state: "Retrying",
      subject: "Servers overloaded, try 2 of 10",
      elapsedMs: 8_000,
    });
  });

  test("hears nothing from the model, but never while a call runs", () => {
    const quiet = { streamStalled: true, lastHeardAt: NOW - 45_000 };
    expect(line(quiet)).toEqual({ state: "Waiting for the model to respond", elapsedMs: 45_000 });
    expect(line({ ...quiet, messages })?.state).toBe("Running");
  });

  test("before its first word, is counted from the send", () => {
    const apiRetry = { attempt: 1, maxRetries: 10, deadline: NOW, error: "ECONNRESET", errorStatus: null };
    expect(line({ submitAt: NOW - 21_000, streamStalled: true })?.elapsedMs).toBe(21_000);
    expect(line({ submitAt: NOW - 21_000, apiRetry })?.elapsedMs).toBe(21_000);
  });

  test("stops, or does not answer the stop", () => {
    expect(line({ messages, interruptInFlight: true, interruptInFlightSegmentStartedAt: NOW - 1_000 })).toEqual({
      state: "Stopping",
      elapsedMs: 1_000,
    });
    // Counted from when the stop was asked for, not from the model's last word.
    const interruptInFlightIntervals = [[NOW - 30_000, NOW - 5_000]] as const;
    expect(line({ messages, stopStalled: true, interruptInFlightIntervals, lastHeardAt: NOW - 2_000 })).toEqual({
      state: "Still trying to stop",
      elapsedMs: 30_000,
    });
    expect(line({ messages, stopStalled: true, lastHeardAt: NOW - 2_000 })?.elapsedMs).toBe(2_000);
  });

  test("loses its connection", () => {
    const transportDowntimeSegmentStartedAt = NOW - 4_000;
    expect(line({ transportState: "offline", transportDowntimeSegmentStartedAt })).toEqual({
      state: "Disconnected",
      elapsedMs: 4_000,
    });
    expect(line({ transportState: "restoring", transportDowntimeSegmentStartedAt })?.state).toBe("Reconnecting");
  });
});

test("between turns there is no line", () => {
  for (const phase of ["idle", "replaying", "errored"] as const) expect(line({ phase })).toBeNull();
});
