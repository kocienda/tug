/**
 * engine.test.ts — both producers stand on the one engine interface, and
 * every inbound verb has a home on it or is answered without an engine.
 */

import { describe, expect, test } from "bun:test";
import { INBOUND_VERBS } from "@tugproto/inbound";
import {
  REQUIRED_ENGINE_METHODS,
  VERB_ENGINE_METHODS,
  type SessionEngine,
} from "../engine.ts";
import { SessionManager } from "../session.ts";
import { StubReplayEngine, type TugcodeTranscript } from "../stub-replay.ts";
import { INBOUND_HANDLERS } from "../inbound-dispatch.ts";
import type { OutboundMessage } from "../types.ts";

// The compile-time half: each class is assignable to the interface.
const _claude: (m: SessionManager) => SessionEngine = (m) => m;
const _stub: (s: StubReplayEngine) => SessionEngine = (s) => s;
void _claude;
void _stub;

function stub(emitted: OutboundMessage[]): StubReplayEngine {
  const transcript: TugcodeTranscript = {
    schemaVersion: 1,
    tugcodeVersion: "test",
    turns: [],
  } as unknown as TugcodeTranscript;
  return new StubReplayEngine({ transcript, sessionId: "sess-engine", emit: (m) => emitted.push(m) });
}

describe("the engine interface", () => {
  test("every inbound verb is answered by an engine method or without an engine", () => {
    expect(Object.keys(VERB_ENGINE_METHODS).sort()).toEqual([...INBOUND_VERBS].sort());
  });

  test("both producers carry every required method", () => {
    for (const method of REQUIRED_ENGINE_METHODS) {
      expect(typeof SessionManager.prototype[method]).toBe("function");
      expect(typeof StubReplayEngine.prototype[method]).toBe("function");
    }
  });

  test("Claude's engine answers every verb the table gives an engine", () => {
    for (const method of Object.values(VERB_ENGINE_METHODS)) {
      if (method === null) continue;
      expect(typeof (SessionManager.prototype as unknown as Record<string, unknown>)[method]).toBe(
        "function",
      );
    }
  });

  test("a verb the engine has no method for is dropped", () => {
    const emitted: OutboundMessage[] = [];
    const engine: SessionEngine = stub(emitted);
    expect(engine.handleToolApproval).toBeUndefined();
    INBOUND_HANDLERS.tool_approval(
      { type: "tool_approval", request_id: "r1", decision: "allow" } as never,
      { engine, sessionId: "sess-engine", projectDir: "/tmp", writeLine: () => {} },
    );
    expect(emitted).toEqual([]);
  });

  test("an interrupt reaches the stub engine through the registry", () => {
    const emitted: OutboundMessage[] = [];
    const engine = stub(emitted);
    INBOUND_HANDLERS.interrupt(
      { type: "interrupt" },
      { engine, sessionId: "sess-engine", projectDir: "/tmp", writeLine: () => {} },
    );
    expect(emitted.map((m) => m.type)).toEqual(["interrupt_noop"]);
  });

  test("the stub engine is exhausted past its last turn", async () => {
    const emitted: OutboundMessage[] = [];
    const engine = stub(emitted);
    const outcome = await engine.submitUserMessage({
      type: "user_message",
      content: [{ type: "text", text: "hi" }],
    } as never);
    expect(outcome).toBe("exhausted");
    expect(emitted.map((m) => m.type)).toEqual(["error"]);
  });
});
