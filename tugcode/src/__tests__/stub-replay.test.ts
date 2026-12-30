// stub-replay.test.ts — unit coverage for the deterministic transcript
// replay engine. The runtime path through tugcode's main.ts is
// covered end-to-end by `tests/app-test/smoke-tugcode-stub.test.ts`;
// these tests exercise the load + dispatch logic in isolation
// without spawning the binary.

import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  loadTranscript,
  StubReplayEngine,
  STUB_TRANSCRIPT_DIR_ENV,
  TRANSCRIPT_SCHEMA_VERSION,
  stubTranscriptForSession,
  type TranscriptOutboundMessage,
  type TugcodeTranscript,
} from "../stub-replay.ts";
import type { OutboundMessage } from "../types.ts";

let workdir: string;

beforeEach(() => {
  workdir = mkdtempSync(join(tmpdir(), "tugcode-stub-"));
});

afterEach(() => {
  rmSync(workdir, { recursive: true, force: true });
});

function writeTranscriptFile(content: unknown): string {
  const path = join(workdir, "t.json");
  writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
  return path;
}

function makeMinimalTranscript(): TugcodeTranscript {
  return {
    schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
    tugcodeVersion: "0.8.0",
    turns: [
      {
        index: 0,
        description: "hello",
        outputs: [
          {
            type: "assistant_text",
            msg_id: "m0",
            block_index: 0,
            seq: 0,
            rev: 0,
            text: "Hello, world.",
            is_partial: false,
            status: "complete",
            ipc_version: 2,
          },
          {
            type: "turn_complete",
            msg_id: "m0",
            seq: 1,
            result: "success",
            ipc_version: 2,
          },
        ],
      },
    ],
  };
}

describe("loadTranscript", () => {
  test("parses a well-formed transcript", () => {
    const path = writeTranscriptFile(makeMinimalTranscript());
    const t = loadTranscript(path);
    expect(t.schemaVersion).toBe(TRANSCRIPT_SCHEMA_VERSION);
    expect(t.tugcodeVersion).toBe("0.8.0");
    expect(t.turns).toHaveLength(1);
    expect(t.turns[0].outputs).toHaveLength(2);
  });

  test("throws on missing file", () => {
    expect(() => loadTranscript(join(workdir, "missing.json"))).toThrow(
      /failed to read transcript/,
    );
  });

  test("throws on invalid JSON", () => {
    const path = writeTranscriptFile("{not-json");
    expect(() => loadTranscript(path)).toThrow(/not valid JSON/);
  });

  test("throws on schema version mismatch", () => {
    const t = makeMinimalTranscript();
    t.schemaVersion = TRANSCRIPT_SCHEMA_VERSION + 99;
    const path = writeTranscriptFile(t);
    expect(() => loadTranscript(path)).toThrow(/schemaVersion .* not supported/);
  });

  test("throws when turn.index does not match array position", () => {
    const t = makeMinimalTranscript();
    t.turns[0].index = 5; // mismatch
    const path = writeTranscriptFile(t);
    expect(() => loadTranscript(path)).toThrow(/index=5/);
  });

  test("throws on missing tugcodeVersion", () => {
    const obj = { schemaVersion: TRANSCRIPT_SCHEMA_VERSION, turns: [] };
    const path = writeTranscriptFile(obj);
    expect(() => loadTranscript(path)).toThrow(/missing string tugcodeVersion/);
  });

  test("throws on missing turns array", () => {
    const obj = {
      schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
      tugcodeVersion: "0.8.0",
    };
    const path = writeTranscriptFile(obj);
    expect(() => loadTranscript(path)).toThrow(/missing turns/);
  });

  test("reads keepsTranscript, and refuses one that is not a boolean", () => {
    expect(loadTranscript(writeTranscriptFile({ ...makeMinimalTranscript(), keepsTranscript: true })).keepsTranscript).toBe(true);
    const path = writeTranscriptFile({ ...makeMinimalTranscript(), keepsTranscript: 1 });
    expect(() => loadTranscript(path)).toThrow(/keepsTranscript=1/);
  });

  test("reads answersCatchUp, and refuses one that is not a boolean", () => {
    expect(loadTranscript(writeTranscriptFile(makeMinimalTranscript())).answersCatchUp).toBeUndefined();
    expect(loadTranscript(writeTranscriptFile({ ...makeMinimalTranscript(), answersCatchUp: false })).answersCatchUp).toBe(false);
    const path = writeTranscriptFile({ ...makeMinimalTranscript(), answersCatchUp: "no" });
    expect(() => loadTranscript(path)).toThrow(/answersCatchUp=no/);
  });
});

describe("StubReplayEngine", () => {
  test("synthesizeHandshake emits protocol_ack + session_init in order", () => {
    const transcript = makeMinimalTranscript();
    const captured: OutboundMessage[] = [];
    const engine = new StubReplayEngine({
      transcript,
      sessionId: "sess-1",
      emit: (m) => captured.push(m),
    });
    engine.synthesizeHandshake(1);
    expect(captured).toHaveLength(2);
    expect(captured[0].type).toBe("protocol_ack");
    expect(captured[1].type).toBe("session_init");
    if (captured[0].type === "protocol_ack") {
      expect(captured[0].session_id).toBe("sess-1");
      expect(captured[0].version).toBe(1);
    }
  });

  test("dispatchTurn emits the matching turn's outputs in order", () => {
    const transcript = makeMinimalTranscript();
    const captured: OutboundMessage[] = [];
    const engine = new StubReplayEngine({
      transcript,
      sessionId: "sess-1",
      emit: (m) => captured.push(m),
    });
    expect(engine.currentTurnIndex).toBe(0);
    const ok = engine.dispatchTurn();
    expect(ok).toBe(true);
    expect(engine.currentTurnIndex).toBe(1);
    expect(captured.map((c) => c.type)).toEqual(["assistant_text", "turn_complete"]);
  });

  test("dispatchTurn after exhaustion emits error event and signals shutdown", () => {
    const transcript = makeMinimalTranscript();
    const captured: OutboundMessage[] = [];
    const engine = new StubReplayEngine({
      transcript,
      sessionId: "sess-1",
      emit: (m) => captured.push(m),
    });
    engine.dispatchTurn(); // 0 → 1, success
    captured.length = 0;
    const ok = engine.dispatchTurn(); // out of bounds
    expect(ok).toBe(false);
    expect(captured).toHaveLength(1);
    expect(captured[0].type).toBe("error");
    if (captured[0].type === "error") {
      expect(captured[0].recoverable).toBe(false);
      expect(captured[0].message).toContain("exceeds transcript length");
    }
  });

  test("multi-turn transcript dispatches each turn at its own index", () => {
    const t: TugcodeTranscript = {
      schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
      tugcodeVersion: "0.8.0",
      turns: [
        {
          index: 0,
          outputs: [
            {
              type: "assistant_text",
              msg_id: "a",
              block_index: 0,
              seq: 0,
              rev: 0,
              text: "first",
              is_partial: false,
              status: "complete",
              ipc_version: 2,
            },
          ],
        },
        {
          index: 1,
          outputs: [
            {
              type: "assistant_text",
              msg_id: "b",
              block_index: 0,
              seq: 0,
              rev: 0,
              text: "second",
              is_partial: false,
              status: "complete",
              ipc_version: 2,
            },
          ],
        },
      ],
    };
    const captured: OutboundMessage[] = [];
    const engine = new StubReplayEngine({
      transcript: t,
      sessionId: "sess-1",
      emit: (m) => captured.push(m),
    });
    expect(engine.dispatchTurn()).toBe(true);
    expect(engine.dispatchTurn()).toBe(true);
    expect(captured).toHaveLength(2);
    if (captured[0].type === "assistant_text") {
      expect(captured[0].text).toBe("first");
    }
    if (captured[1].type === "assistant_text") {
      expect(captured[1].text).toBe("second");
    }
  });
});

describe("paced turns", () => {
  test("loadTranscript carries paceMs, and refuses a negative one", () => {
    const paced = writeTranscriptFile({ ...makeMinimalTranscript(), paceMs: 25 });
    expect(loadTranscript(paced).paceMs).toBe(25);
    expect(loadTranscript(writeTranscriptFile(makeMinimalTranscript())).paceMs).toBeUndefined();
    const bad = writeTranscriptFile({ ...makeMinimalTranscript(), paceMs: -1 });
    expect(() => loadTranscript(bad)).toThrow(/paceMs=-1/);
  });

  test("a paced turn returns before it finishes, and emits at the cadence", async () => {
    const captured: { type: string; at: number }[] = [];
    const engine = new StubReplayEngine({
      transcript: { ...makeMinimalTranscript(), paceMs: 30 },
      sessionId: "sess-1",
      emit: (m) => captured.push({ type: m.type, at: performance.now() }),
    });
    const start = performance.now();
    expect(engine.dispatchTurn()).toBe(true);
    // The dispatch returns before the turn has finished, so the IPC loop
    // keeps reading stdin while the turn streams.
    expect(captured.length).toBeLessThan(2);
    await engine.paced;
    expect(captured.map((c) => c.type)).toEqual(["assistant_text", "turn_complete"]);
    expect(captured[0].at - start).toBeLessThan(30);
    expect(captured[1].at - captured[0].at).toBeGreaterThanOrEqual(25);
  });

  test("a second paced turn waits for the first to finish", async () => {
    const turn = (index: number, msgId: string) => ({
      index,
      outputs: [
        {
          type: "assistant_text" as const,
          msg_id: msgId,
          block_index: 0,
          seq: 0,
          rev: 0,
          text: msgId,
          is_partial: false,
          status: "complete",
          ipc_version: 2,
        },
        {
          type: "turn_complete" as const,
          msg_id: msgId,
          seq: 1,
          result: "success",
          ipc_version: 2,
        },
      ],
    });
    const captured: string[] = [];
    const engine = new StubReplayEngine({
      transcript: {
        schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
        tugcodeVersion: "0.8.0",
        paceMs: 10,
        turns: [turn(0, "a"), turn(1, "b")],
      },
      sessionId: "sess-1",
      emit: (m) => captured.push(`${m.type}:${(m as { msg_id?: string }).msg_id}`),
    });
    engine.dispatchTurn();
    engine.dispatchTurn();
    await engine.paced;
    expect(captured).toEqual([
      "assistant_text:a",
      "turn_complete:a",
      "assistant_text:b",
      "turn_complete:b",
    ]);
  });

  test("an exhausted dispatch during a paced turn errors after the turn's last output", async () => {
    const captured: string[] = [];
    const engine = new StubReplayEngine({
      transcript: { ...makeMinimalTranscript(), paceMs: 10 },
      sessionId: "sess-1",
      emit: (m) => captured.push(m.type),
    });
    expect(engine.dispatchTurn()).toBe(true);
    expect(engine.dispatchTurn()).toBe(false);
    await engine.paced;
    expect(captured).toEqual(["assistant_text", "turn_complete", "error"]);
  });
});

describe("interrupt", () => {
  test("a paced turn stops where it stands and closes as cancelled, with its text", async () => {
    const captured: OutboundMessage[] = [];
    const engine = new StubReplayEngine({
      transcript: { ...makeMinimalTranscript(), paceMs: 10 },
      sessionId: "sess-1",
      emit: (m) => captured.push(m),
    });
    engine.dispatchTurn();
    // The pacing chain starts on a microtask: let the first output go out.
    await Promise.resolve();
    expect(captured.map((m) => m.type)).toEqual(["assistant_text"]);
    engine.interrupt();
    await engine.paced;
    expect(captured.map((m) => m.type)).toEqual(["assistant_text", "turn_cancelled"]);
    const cancelled = captured[1] as unknown as { msg_id: string; seq: number; partial_result: string };
    expect(cancelled.msg_id).toBe("m0");
    expect(cancelled.seq).toBe(1);
    expect(cancelled.partial_result).toBe("Hello, world.");
    // The cancelled turn is a finished one: a replay of it reads its end.
    engine.answerReplay({ turnRange: [0, 1] });
    expect(captured.at(-2)?.type).toBe("turn_cancelled");
  });

  test("an interrupt with no turn in flight is receipted, not dropped", () => {
    const captured: OutboundMessage[] = [];
    const engine = new StubReplayEngine({
      transcript: makeMinimalTranscript(),
      sessionId: "sess-1",
      emit: (m) => captured.push(m),
    });
    engine.interrupt();
    expect(captured).toEqual([
      { type: "interrupt_noop", tug_session_id: "sess-1", reason: "no_turn", ipc_version: 2 } as unknown as OutboundMessage,
    ]);
  });
});

describe("request_inflight", () => {
  const out = (o: Record<string, unknown>) => ({ ipc_version: 2, ...o }) as unknown as TranscriptOutboundMessage;
  const streamed = [
    out({ type: "content_block_start", msg_id: "m", block_index: 0, kind: "text" }),
    out({ type: "assistant_text", msg_id: "m", block_index: 0, seq: 0, rev: 0, text: "Half ", is_partial: true, status: "partial" }),
    out({ type: "assistant_text", msg_id: "m", block_index: 0, seq: 0, rev: 1, text: "of it", is_partial: true, status: "partial" }),
    out({ type: "turn_complete", msg_id: "m", seq: 1, result: "success" }),
  ];

  test("mid-turn: the text so far, whole, in a bracket marked inflight_only, and no end", () => {
    const captured: OutboundMessage[] = [];
    // A turn whose end has not been sent yet: everything before it, unpaced.
    const sofar = streamed.slice(0, 3);
    const engine = new StubReplayEngine({
      transcript: { schemaVersion: TRANSCRIPT_SCHEMA_VERSION, tugcodeVersion: "stub", turns: [{ index: 0, outputs: sofar }] },
      sessionId: "sess-1",
      emit: (m) => captured.push(m),
    });
    engine.dispatchTurn();
    captured.length = 0;
    engine.requestInflight();
    expect(captured.map((m) => m.type)).toEqual([
      "replay_started",
      "add_user_message",
      "content_block_start",
      "assistant_text",
      "replay_complete",
    ]);
    expect(captured[0]).toMatchObject({ inflight_only: true });
    expect(captured[3]).toMatchObject({ text: "Half of it", is_partial: false });
  });

  test("after the turn ended: the snapshot carries its end", () => {
    const captured: OutboundMessage[] = [];
    const engine = new StubReplayEngine({
      transcript: {
        schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
        tugcodeVersion: "stub",
        turns: [{ index: 0, outputs: streamed }],
      },
      sessionId: "sess-1",
      emit: (m) => captured.push(m),
    });
    engine.dispatchTurn();
    captured.length = 0;
    engine.requestInflight();
    expect(captured.map((m) => m.type)).toContain("turn_complete");
    expect(captured[captured.length - 1].type).toBe("replay_complete");
  });
});

describe("request_replay", () => {
  test("a stub session answers the read with an empty bracket", () => {
    const captured: OutboundMessage[] = [];
    const engine = new StubReplayEngine({
      transcript: makeMinimalTranscript(),
      sessionId: "sess-1",
      emit: (m) => captured.push(m),
    });
    engine.answerReplay();
    expect(captured.map((m) => m.type)).toEqual(["replay_started", "replay_complete"]);
    expect(captured[1]).toMatchObject({ count: 0 });
  });

  const out = (o: Record<string, unknown>) => ({ ipc_version: 2, ...o }) as unknown as TranscriptOutboundMessage;
  const turn = (id: string) => [
    out({ type: "content_block_start", msg_id: id, block_index: 0, kind: "text" }),
    out({ type: "assistant_text", msg_id: id, block_index: 0, seq: 0, rev: 0, text: "Half ", is_partial: true, status: "partial" }),
    out({ type: "assistant_text", msg_id: id, block_index: 0, seq: 0, rev: 1, text: `All of ${id}`, is_partial: false, status: "complete" }),
    out({ type: "turn_complete", msg_id: id, seq: 1, result: "success" }),
  ];

  test("a turn range is answered from the turns streamed: each finished turn whole, and the window", () => {
    const captured: OutboundMessage[] = [];
    const engine = new StubReplayEngine({
      transcript: {
        schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
        tugcodeVersion: "stub",
        turns: [
          { index: 0, outputs: turn("a") },
          { index: 1, outputs: turn("b") },
        ],
      },
      sessionId: "sess-1",
      emit: (m) => captured.push(m),
    });
    engine.dispatchTurn();
    engine.dispatchTurn();
    captured.length = 0;
    engine.answerReplay({ turnRange: [1, Number.MAX_SAFE_INTEGER] });
    expect(captured.map((m) => m.type)).toEqual([
      "replay_started",
      "add_user_message",
      "content_block_start",
      "assistant_text",
      "turn_complete",
      "replay_complete",
    ]);
    expect(captured[3]).toMatchObject({ msg_id: "b", text: "All of b", is_partial: false });
    expect(captured[5]).toMatchObject({ count: 1, firstLoadedTurnIndex: 1, totalTurns: 2, hasOlder: true });
  });

  test("a replayed opener carries the message that opened its turn, and its submission id", () => {
    const captured: OutboundMessage[] = [];
    const engine = new StubReplayEngine({
      transcript: {
        schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
        tugcodeVersion: "stub",
        turns: [
          { index: 0, outputs: turn("a") },
          { index: 1, outputs: turn("b").slice(0, 2) },
        ],
      },
      sessionId: "sess-1",
      emit: (m) => captured.push(m),
    });
    engine.dispatchTurn({ content: [{ type: "text", text: "first" }], submissionId: "sub-a" });
    engine.dispatchTurn({ content: [{ type: "text", text: "second" }], submissionId: "sub-b" });
    captured.length = 0;
    engine.answerReplay({ turnRange: [0, Number.MAX_SAFE_INTEGER] });
    const openers = captured.filter((m) => m.type === "add_user_message");
    expect(openers).toEqual([
      expect.objectContaining({ content: [{ type: "text", text: "first" }], submissionId: "sub-a" }),
      expect.objectContaining({ content: [{ type: "text", text: "second" }], submissionId: "sub-b", inflightSnapshot: true }),
    ]);
  });

  test("an afterTurn is placed after the newest finished turn it names, else by its count", () => {
    const captured: OutboundMessage[] = [];
    const engine = new StubReplayEngine({
      transcript: {
        schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
        tugcodeVersion: "stub",
        turns: [
          { index: 0, outputs: turn("a") },
          { index: 1, outputs: turn("b") },
          { index: 2, outputs: turn("c") },
        ],
      },
      sessionId: "sess-1",
      emit: (m) => captured.push(m),
    });
    engine.dispatchTurn();
    engine.dispatchTurn();
    engine.dispatchTurn();
    const textsOf = () =>
      captured.filter((m) => m.type === "assistant_text").map((m) => (m as { msg_id: string }).msg_id);

    captured.length = 0;
    engine.answerReplay({ afterTurn: { msgIds: ["older-than-this-engine", "a"], heldTurns: 9 } });
    expect(textsOf()).toEqual(["b", "c"]);
    expect(captured.at(-1)).toMatchObject({ count: 2, firstLoadedTurnIndex: 1, totalTurns: 3 });

    captured.length = 0;
    engine.answerReplay({ afterTurn: { msgIds: ["unknown"], heldTurns: 3 } });
    expect(textsOf()).toEqual(["c"]);

    // A count past what the engine finished is clamped as production clamps it.
    captured.length = 0;
    engine.answerReplay({ afterTurn: { msgIds: [], heldTurns: 40 } });
    expect(textsOf()).toEqual([]);
    expect(captured.at(-1)).toMatchObject({ count: 0, firstLoadedTurnIndex: 3, totalTurns: 3 });
  });

  test("answersCatchUp false leaves an afterTurn read unanswered, and answers every other read", () => {
    const captured: OutboundMessage[] = [];
    const engine = new StubReplayEngine({
      transcript: {
        schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
        tugcodeVersion: "stub",
        answersCatchUp: false,
        turns: [{ index: 0, outputs: turn("a") }],
      },
      sessionId: "sess-1",
      emit: (m) => captured.push(m),
    });
    engine.dispatchTurn();
    captured.length = 0;
    engine.answerReplay({ afterTurn: { msgIds: [], heldTurns: 0 } }, "ask-1");
    expect(captured).toEqual([]);
    engine.answerReplay({ turnRange: [0, 1] });
    expect(captured.at(-1)).toMatchObject({ type: "replay_complete", count: 1 });
    captured.length = 0;
    engine.answerReplay();
    expect(captured.map((m) => m.type)).toEqual(["replay_started", "replay_complete"]);
  });

  test("keepsTranscript answers a read of the session from its finished turns", () => {
    const captured: OutboundMessage[] = [];
    const engine = new StubReplayEngine({
      transcript: {
        schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
        tugcodeVersion: "stub",
        keepsTranscript: true,
        turns: [
          { index: 0, outputs: turn("a") },
          { index: 1, outputs: turn("b") },
        ],
      },
      sessionId: "sess-1",
      emit: (m) => captured.push(m),
    });
    engine.answerReplay({ lastTurns: 40 });
    expect(captured.at(-1)).toMatchObject({ type: "replay_complete", count: 0, totalTurns: 0 });
    engine.dispatchTurn();
    engine.dispatchTurn();
    const read = (window?: Parameters<typeof engine.answerReplay>[0]) => {
      captured.length = 0;
      engine.answerReplay(window);
      return captured.filter((m) => m.type === "assistant_text").map((m) => (m as { msg_id: string }).msg_id);
    };
    expect(read()).toEqual(["a", "b"]);
    expect(read({ lastTurns: 40 })).toEqual(["a", "b"]);
    expect(read({ lastTurns: 1 })).toEqual(["b"]);
    expect(captured.at(-1)).toMatchObject({ count: 1, firstLoadedTurnIndex: 1, hasOlder: true });
    // The deck refuses a replayed end that has timing and no cost.
    expect(captured.find((m) => m.type === "turn_complete")).toMatchObject({
      telemetry: { cost: { inputTokens: 0, totalCostUsd: 0 }, sessionInitTokens: null },
    });
  });

  test("a turn still streaming rides the bracket as its snapshot, after the finished turns", () => {
    const captured: OutboundMessage[] = [];
    const engine = new StubReplayEngine({
      transcript: {
        schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
        tugcodeVersion: "stub",
        turns: [{ index: 0, outputs: turn("a").slice(0, 2) }],
      },
      sessionId: "sess-1",
      emit: (m) => captured.push(m),
    });
    engine.dispatchTurn();
    captured.length = 0;
    engine.answerReplay({ turnRange: [0, Number.MAX_SAFE_INTEGER] });
    expect(captured.map((m) => m.type)).toEqual([
      "replay_started",
      "add_user_message",
      "content_block_start",
      "assistant_text",
      "replay_complete",
    ]);
    expect(captured[1]).toMatchObject({ inflightSnapshot: true });
    expect(captured[4]).toMatchObject({ count: 0, totalTurns: 0, hasOlder: false });
  });
});

describe("a session command", () => {
  function stubEngine(captured: OutboundMessage[], outputs: TranscriptOutboundMessage[]): StubReplayEngine {
    return new StubReplayEngine({
      transcript: {
        schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
        tugcodeVersion: "stub",
        turns: [
          { index: 0, outputs },
          { index: 1, outputs: makeMinimalTranscript().turns[0].outputs },
        ],
      },
      sessionId: "sess-1",
      emit: (m) => captured.push(m),
    });
  }

  test("a rotation announces its stage before the init, and each one names the last as its parent", async () => {
    const captured: OutboundMessage[] = [];
    const engine = stubEngine(captured, makeMinimalTranscript().turns[0].outputs);
    engine.dispatchTurn();
    captured.length = 0;
    await engine.handleSessionCommand("new", {
      name: "implement",
      arc: "an-arc",
      document: ".tug/arcs/an-arc/brief.md",
      prompt: "walk it",
      submission_id: "sub-1",
    });
    expect(captured.map((m) => m.type)).toEqual(["session_segment", "session_init"]);
    const [segment, init] = captured as unknown as Record<string, unknown>[];
    expect(segment).toMatchObject({
      kind: "rotation",
      parentSessionId: "sess-1",
      stage: "implement",
      model: "",
      arc: "an-arc",
      document: ".tug/arcs/an-arc/brief.md",
      prompt: "walk it",
      submission_id: "sub-1",
    });
    expect(segment).not.toHaveProperty("steps");
    expect(init.session_id).toBe(segment.newSessionId);

    captured.length = 0;
    await engine.handleSessionCommand("new", { name: "audit" });
    expect(captured[0]).toMatchObject({ stage: "audit", parentSessionId: init.session_id });
    // The transcript plays on across the rotations.
    expect(engine.dispatchTurn()).toBe(true);
    expect(engine.currentTurnIndex).toBe(2);
  });

  test("a plain new carries no stage, and ends a turn still streaming first", async () => {
    const captured: OutboundMessage[] = [];
    const engine = stubEngine(captured, makeMinimalTranscript().turns[0].outputs.slice(0, 1));
    engine.dispatchTurn();
    captured.length = 0;
    await engine.handleSessionCommand("new");
    expect(captured.map((m) => m.type)).toEqual(["turn_cancelled", "session_segment", "session_init"]);
    expect(captured[1]).toMatchObject({ kind: "new", parentSessionId: "sess-1" });
    expect(captured[1]).not.toHaveProperty("stage");
  });

  test("a fork or a continue is dropped", async () => {
    const captured: OutboundMessage[] = [];
    const engine = stubEngine(captured, []);
    await engine.handleSessionCommand("fork");
    await engine.handleSessionCommand("continue");
    expect(captured).toEqual([]);
  });
});

describe("stubTranscriptForSession", () => {
  test("finds the session's transcript in the named directory, and nothing else", () => {
    writeFileSync(join(workdir, "sess-stub.json"), JSON.stringify(makeMinimalTranscript()));
    const env = { [STUB_TRANSCRIPT_DIR_ENV]: workdir };
    expect(stubTranscriptForSession(env, "sess-stub")).toBe(join(workdir, "sess-stub.json"));
    expect(stubTranscriptForSession(env, "sess-live")).toBeUndefined();
    expect(stubTranscriptForSession({}, "sess-stub")).toBeUndefined();
    expect(stubTranscriptForSession({ [STUB_TRANSCRIPT_DIR_ENV]: "" }, "sess-stub")).toBeUndefined();
  });
});
