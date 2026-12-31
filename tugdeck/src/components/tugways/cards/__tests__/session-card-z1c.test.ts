/**
 * What the now line draws of a session. Its words are tested where they are
 * made (`lib/__tests__/now-line.test.ts`); this holds what the line adds: that
 * it stands in every phase of a running turn and in no other, when its wave
 * moves, that text arriving does not change it, and which changes of it are
 * shown without waiting.
 */

import { describe, expect, test } from "bun:test";

import {
  sameReading,
  sessionZ1CMoves,
  sessionZ1CReading,
  type SessionZ1CReading,
  type SessionZ1CSnapshot,
  urgentReading,
} from "../session-card-z1c";
import type { ActiveTurnSnapshot, CodeSessionPhase } from "@/lib/code-session-store/types";
import { bash, say, tool } from "@/lib/transcript-rows/__tests__/recorded-turns";

const turn = (more: Partial<ActiveTurnSnapshot> = {}): ActiveTurnSnapshot => ({
  turnKey: "t",
  submitAt: 1_000,
  origin: "user",
  suppressed: false,
  messages: [],
  inputProgress: {},
  inputLandedAt: {},
  lastHeardAt: null,
  ...more,
});

const read = (more: Partial<SessionZ1CSnapshot> = {}): SessionZ1CReading | null =>
  sessionZ1CReading({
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
    activeTurn: turn(),
    ...more,
  });

const RUNNING: readonly CodeSessionPhase[] = [
  "submitting",
  "awaiting_first_token",
  "streaming",
  "tool_work",
  "waking",
  "awaiting_approval",
];
const SETTLED: readonly CodeSessionPhase[] = ["idle", "replaying", "errored"];

describe("the line stands while a turn runs", () => {
  test("in every phase of it, saying something", () => {
    for (const phase of RUNNING) expect([phase, (read({ phase })?.state ?? "") !== ""]).toEqual([phase, true]);
  });

  test("and in no other", () => {
    for (const phase of SETTLED) expect([phase, read({ phase })]).toEqual([phase, null]);
  });

  test("before the store holds the turn itself", () => {
    expect(read({ phase: "submitting", activeTurn: null })).toMatchObject({
      state: "Thinking",
      since: null,
    });
  });
});

describe("the parts of the line", () => {
  test("a call being written is named, with its file and how much is written", () => {
    const activeTurn = turn({
      messages: [tool("a", "Write", {}, { createdAt: 5_000 })],
      inputProgress: { a: { bytes: 2100, path: "/p/src/app.ts" } },
    });
    expect(read({ activeTurn })).toEqual({
      state: "Writing",
      subject: "app.ts",
      join: "object",
      size: "2.1 kB",
      since: 5_000,
      moving: true,
    });
  });

  test("a call running is timed from when its input landed", () => {
    const activeTurn = turn({ messages: [bash("a", "bun test")], inputLandedAt: { a: 7_000 } });
    expect(read({ activeTurn })).toMatchObject({ state: "Running", subject: "bun test", since: 7_000 });
  });

  test("a compaction is said in words, whatever phase it came in", () => {
    for (const phase of RUNNING.filter((one) => one !== "awaiting_approval")) {
      expect(read({ phase, compacting: true, compactingSince: 9_000 })).toMatchObject({
        state: "Compacting context",
        since: 9_000,
      });
    }
  });
});

describe("a turn that wants attention says so, and since when", () => {
  const heard = turn({ messages: [bash("a", "rm -r build")], lastHeardAt: 8_000 });

  test("waiting to be allowed a call", () => {
    expect(
      read({
        phase: "awaiting_approval",
        activeTurn: heard,
        awaitingApprovalSegmentStartedAt: 9_000,
        pendingApproval: { request_id: "r", is_question: false, tool_name: "Bash", tool_use_id: "a" },
      }),
    ).toMatchObject({ state: "Waiting for permission", subject: "Running rm -r build", since: 9_000 });
  });

  test("hearing nothing, and being retried with the reason", () => {
    const quiet = turn({ messages: [say("So")], lastHeardAt: 8_000 });
    expect(read({ activeTurn: quiet, streamStalled: true })).toMatchObject({
      state: "No word from the model",
      since: 8_000,
    });
    const apiRetry = { attempt: 2, maxRetries: 10, deadline: 0, error: "overloaded", errorStatus: 529 };
    expect(read({ activeTurn: quiet, apiRetry })).toMatchObject({
      state: "Retrying",
      subject: "Servers overloaded, try 2 of 10",
      since: 8_000,
    });
  });

  test("being stopped, and not answering the stop", () => {
    expect(
      read({ activeTurn: heard, interruptInFlight: true, interruptInFlightSegmentStartedAt: 9_500 }),
    ).toMatchObject({ state: "Interrupting", since: 9_500 });
    expect(
      read({ activeTurn: heard, stopStalled: true, interruptInFlightIntervals: [[9_500, 20_000]] }),
    ).toMatchObject({ state: "Stop not answered", since: 9_500 });
  });
});

describe("the wave", () => {
  test("the wave moves in every phase that is work, and in no other", () => {
    for (const phase of RUNNING) {
      expect([phase, sessionZ1CMoves(phase, false)]).toEqual([phase, phase !== "awaiting_approval"]);
    }
    for (const phase of SETTLED) expect([phase, sessionZ1CMoves(phase, false)]).toEqual([phase, false]);
  });

  test("a stop rests it in every phase", () => {
    for (const phase of [...RUNNING, ...SETTLED]) expect(sessionZ1CMoves(phase, true)).toBe(false);
    expect(read({ interruptInFlight: true })).toMatchObject({
      state: "Interrupting",
      moving: false,
    });
  });

  test("a question from outside the turn rests the wave, whatever the phase", () => {
    const pendingAsk = {
      requestId: "r",
      title: "Stop the build?",
      description: null,
      options: [],
      unattendedChoice: null,
      countdownSecs: null,
    };
    expect(read({ phase: "tool_work", pendingAsk, pendingAskSince: 9_000 })).toMatchObject({
      state: "Waiting for your answer",
      moving: false,
    });
  });

  test("and so does a turn waiting on the user", () => {
    expect(read({ phase: "awaiting_approval" })?.moving).toBe(false);
  });
});

describe("what makes it a new line", () => {
  const answering = (text: string): SessionZ1CReading | null => read({ activeTurn: turn({ messages: [say(text)] }) });

  test("not more of the same answer", () => {
    expect(sameReading(answering("So"), answering("So, the parser"))).toBe(true);
  });

  test("any part of it changing", () => {
    const base = answering("So");
    if (base === null) throw new Error("an answering turn has a line");
    const changes: Partial<SessionZ1CReading>[] = [
      { state: "Thinking" },
      { subject: "app.ts" },
      { join: "object" },
      { size: "1 kB" },
      { since: 1 },
      { moving: false },
    ];
    for (const change of changes) expect(sameReading(base, { ...base, ...change })).toBe(false);
    expect(sameReading(base, null)).toBe(false);
    expect(sameReading(null, null)).toBe(true);
  });
});

describe("what is shown without waiting", () => {
  const thinking = read();
  const running = read({ activeTurn: turn({ messages: [bash("a", "bun test")] }) });
  const waiting = read({ phase: "awaiting_approval" });

  test("the line coming and going, and the turn coming to wait on the user or going on from it", () => {
    for (const [shown, next] of [[null, thinking], [thinking, null], [running, waiting], [waiting, running]] as const) {
      expect(urgentReading(shown, next)).toBe(true);
    }
  });

  test("not one state of the work after another", () => {
    expect(urgentReading(thinking, running)).toBe(false);
  });
});
