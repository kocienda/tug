/**
 * What the now line says, at every beat of two real turns and in every state
 * a running turn can be in.
 */

import { describe, expect, test } from "bun:test";

import { type NowLine, nowLine, type NowLineInput } from "@/lib/now-line";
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

describe("at every beat of a real turn", () => {
  for (const [name, script] of [
    ["the green turn", GREEN],
    ["the troubled turn", TROUBLED],
  ] as const) {
    test(`${name}: the line is never empty, and names the call at work and no other`, () => {
      let messages: Message[] = [];
      expect(line({ messages })?.state).toBe("Waiting for the model");
      for (const beat of beatsOf(script)) {
        messages = beat(messages);
        const said = line({ messages });
        expect(said?.state).not.toBe("");
        expect(said?.elapsedMs).not.toBeNull();
        const last = messages[messages.length - 1];
        const open = last.kind === "tool_use" && last.status === "pending" ? last.toolUseId : undefined;
        expect(said?.callId).toBe(open);
        if (open === undefined) {
          expect(said?.state).toBe(last.kind === "tool_use" ? "Waiting for the model" : "Answering");
          expect(said?.subject).toBeUndefined();
        }
      }
    });
  }
});

describe("a call being written", () => {
  test("is named from the moment it is minted", () => {
    expect(line({ messages: [at(tool("a", "Bash", {}), NOW - 14_000)] })).toEqual({
      state: "Writing a Bash call",
      callId: "a",
      elapsedMs: 14_000,
    });
    expect(line({ messages: [tool("a", "Edit", {})] })?.state).toBe("Writing an Edit call");
    expect(line({ messages: [tool("a", "mcp__my_mail__search", {})] })?.state).toBe("Writing a search call");
  });

  test("shows its file and how much is written", () => {
    const said = line({
      messages: [tool("a", "Write", {})],
      inputProgress: { a: { bytes: 2100, path: "/p/src/app.ts" } },
    });
    expect(said).toMatchObject({ state: "Writing a Write call", subject: "app.ts", size: "2.1 kB" });
  });

  test("shows no size before one is known", () => {
    expect(line({ messages: [tool("a", "Bash", {})], inputProgress: { a: { bytes: 0 } } })?.size).toBeUndefined();
  });

  test("is the news over a call already running", () => {
    expect(line({ messages: [read("a"), tool("b", "Bash", {})] })?.callId).toBe("b");
  });
});

describe("a call running", () => {
  test("says a command by its own words, and any other by its tool", () => {
    const described = tool("a", "Bash", { command: "bun test", description: "Run the deck's tests" });
    expect(line({ messages: [described] })).toMatchObject({ state: "Running", subject: "Run the deck's tests" });
    expect(line({ messages: [bash("a", "bun test")], commandDescriptions: { a: "Test" } })?.subject).toBe("Test");
    expect(line({ messages: [read("a", "/p/a.ts")] })).toMatchObject({ state: "Running a Read call", subject: "a.ts" });
    expect(line({ messages: [tool("a", "Odd", { n: 1 })] })?.state).toBe("Running an Odd call");
  });

  test("is timed from when its input was complete", () => {
    const messages = [at(bash("a", "ls"), NOW - 60_000)];
    expect(line({ messages })?.elapsedMs).toBe(60_000);
    expect(line({ messages, inputLandedAt: { a: NOW - 5_000 } })?.elapsedMs).toBe(5_000);
  });

  test("may take no input at all", () => {
    expect(line({ messages: [tool("a", "TaskList", {})], inputLandedAt: { a: 0 } })?.state).toBe(
      "Running a TaskList call",
    );
  });

  test("among several is counted, and the one waited on longest is named", () => {
    const messages = [at(read("a", "a.ts"), 2_000), at(bash("b", "bun test"), 1_000), at(read("c"), 3_000)];
    expect(line({ messages })).toEqual({
      state: "Running 3 calls",
      subject: "bun test",
      callId: "b",
      elapsedMs: NOW - 1_000,
    });
  });

  test("inside a subagent is the subagent's to show", () => {
    const agent = tool("a", "Agent", { description: "Look for callers" });
    const child = tool("b", "Bash", {}, { parentToolUseId: "a" });
    expect(line({ messages: [agent, child] })).toMatchObject({ state: "Running an Agent call", callId: "a" });
  });
});

describe("the model at work", () => {
  test("thinks, answers, or is waited on since the last call ended", () => {
    expect(line({ messages: [at(think("Hm."), NOW - 3_000)] })).toEqual({ state: "Thinking", elapsedMs: 3_000 });
    expect(line({ messages: [at(say("So."), NOW - 2_000)] })).toEqual({ state: "Answering", elapsedMs: 2_000 });
    const done: ToolUseMessage = tool("a", "Read", {}, { createdAt: 50_000, status: "done", toolWallMs: 44_000 });
    expect(line({ messages: [done] })).toEqual({ state: "Waiting for the model", elapsedMs: 6_000 });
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
      state: "Waiting for you to allow a Bash call",
      subject: "rm -r build",
      callId: "a",
      elapsedMs: 9_000,
    });
    expect(
      line({ ...held, pendingQuestion: { request_id: "r", is_question: true, question: "Which one?" } }),
    ).toEqual({ state: "Waiting for your answer", subject: "Which one?", elapsedMs: 9_000 });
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
    expect(line(quiet)).toEqual({ state: "No word from the model", elapsedMs: 45_000 });
    expect(line({ ...quiet, messages })?.state).toBe("Running");
  });

  test("before its first word, is counted from the send", () => {
    const apiRetry = { attempt: 1, maxRetries: 10, deadline: NOW, error: "ECONNRESET", errorStatus: null };
    expect(line({ submitAt: NOW - 21_000, streamStalled: true })?.elapsedMs).toBe(21_000);
    expect(line({ submitAt: NOW - 21_000, apiRetry })?.elapsedMs).toBe(21_000);
  });

  test("stops, or does not answer the stop", () => {
    expect(line({ messages, interruptInFlight: true, interruptInFlightSegmentStartedAt: NOW - 1_000 })).toEqual({
      state: "Interrupting",
      elapsedMs: 1_000,
    });
    // Counted from when the stop was asked for, not from the model's last word.
    const interruptInFlightIntervals = [[NOW - 30_000, NOW - 5_000]] as const;
    expect(line({ messages, stopStalled: true, interruptInFlightIntervals, lastHeardAt: NOW - 2_000 })).toEqual({
      state: "Stop not answered",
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
