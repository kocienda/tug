import { describe, expect, test } from "bun:test";

import type { OutboundMessage } from "@tugproto/outbound";

import type { UserMessage } from "../types.ts";
import { openedEngine, recordedInbound, settle } from "./codex-fixture.ts";

const say = (text: string) => ({ type: "user_message", content: [{ type: "text", text }] }) as UserMessage;

/** Tug's modes and the three settings each sends, written out rather than read from the code under test. */
const MODES = [
  ["default", "untrusted", "dangerFullAccess", "user"],
  ["acceptEdits", "untrusted", "dangerFullAccess", "user"],
  ["plan", "on-request", "readOnly", "user"],
  ["auto", "on-request", "dangerFullAccess", "auto_review"],
  ["bypassPermissions", "never", "dangerFullAccess", "user"],
] as const;

describe("a mode change", () => {
  for (const [mode, approvalPolicy, sandbox, approvalsReviewer] of MODES) {
    test(`${mode} rides the next turn/start`, async () => {
      const { engine, transport, frames } = await openedEngine();
      const before = frames.length;
      engine.handlePermissionMode({ type: "permission_mode", mode });

      // The card is told at once, before any turn.
      const told = frames.slice(before).filter((f) => f.type === "system_metadata");
      expect(told).toHaveLength(1);
      expect((told[0] as Extract<OutboundMessage, { type: "system_metadata" }>).permissionMode).toBe(mode);
      expect(transport.requests("turn/start")).toHaveLength(0);

      engine.submitUserMessage(say("hello"));
      const params = transport.requests("turn/start")[0]!.params;
      expect(params.approvalPolicy).toBe(approvalPolicy);
      expect(params.sandboxPolicy).toEqual({ type: sandbox });
      expect(params.approvalsReviewer).toBe(approvalsReviewer);
      await settle();
    });
  }

  test("each turn carries the mode in force when it starts", async () => {
    const { engine, transport } = await openedEngine({ initialPermissionMode: "plan" });
    engine.submitUserMessage(say("one"));
    endTurn(transport);
    engine.handlePermissionMode({ type: "permission_mode", mode: "bypassPermissions" });
    engine.submitUserMessage(say("two"));
    expect(transport.requests("turn/start").map((r) => r.params.approvalPolicy)).toEqual(["on-request", "never"]);
    await settle();
  });
});

/** Let the turn just asked for run and end, so the next message opens one. */
function endTurn(transport: { push(method: string, params: unknown): void }): void {
  transport.push("turn/started", { turn: { id: "turn-over" } });
  transport.push("turn/completed", { turn: { id: "turn-over", status: "completed" } });
}

describe("/compact", () => {
  test("asks Codex to compact instead of starting a turn", async () => {
    const { engine, transport } = await openedEngine();
    expect(engine.submitUserMessage(say("/compact"))).toBe("taken");
    endTurn(transport);
    expect(engine.submitUserMessage(say("/compact keep the plan"))).toBe("taken");
    expect(transport.requests("thread/compact/start")).toHaveLength(2);
    expect(transport.requests("thread/compact/start")[0]!.params).toEqual({
      threadId: transport.requests("thread/compact/start")[1]!.params.threadId,
    });
    expect(transport.requests("turn/start")).toHaveLength(0);
    await settle();
  });

  test("words that only begin like it are an ordinary message", async () => {
    const { engine, transport } = await openedEngine();
    engine.submitUserMessage(say("/compactly put, what does this do?"));
    endTurn(transport);
    engine.submitUserMessage(say("run /compact for me"));
    expect(transport.requests("thread/compact/start")).toHaveLength(0);
    expect(transport.requests("turn/start")).toHaveLength(2);
    await settle();
  });

  test("the recorded compaction marks its boundary and ends as a turn", async () => {
    const { engine, transport, frames } = await openedEngine();
    engine.submitUserMessage(say("/compact"));
    const before = frames.length;
    // The capture goes on to an ordinary turn; the compaction is its first.
    for (const line of recordedInbound("compact")) {
      transport.deliver(line);
      if (line.method === "turn/completed") break;
    }
    const after = frames.slice(before);
    const boundaries = after.filter((f) => f.type === "compact_boundary");
    expect(boundaries).toHaveLength(1);
    expect((boundaries[0] as Extract<OutboundMessage, { type: "compact_boundary" }>).trigger).toBe("manual");
    // A compaction is no tool call, and it ends the way a turn does.
    expect(after.some((f) => f.type === "tool_use")).toBe(false);
    expect(after.at(-1)!.type).toBe("turn_complete");
    await settle();
  });

  test("a compaction Codex started by itself is marked as its own", async () => {
    const { transport, frames } = await openedEngine();
    for (const line of recordedInbound("compact")) {
      transport.deliver(line);
      if (line.method === "turn/completed") break;
    }
    const boundary = frames.find((f) => f.type === "compact_boundary");
    expect((boundary as Extract<OutboundMessage, { type: "compact_boundary" }>).trigger).toBe("auto");
  });
});

describe("stop", () => {
  test("names the thread and the turn in flight", async () => {
    const { engine, transport } = await openedEngine();
    engine.submitUserMessage(say("hello"));
    transport.push("turn/started", { turn: { id: "turn-scripted" } });
    engine.handleInterrupt(false);
    const params = transport.requests("turn/interrupt")[0]!.params;
    expect(params.turnId).toBe("turn-scripted");
    expect(typeof params.threadId).toBe("string");
    await settle();
  });

  test("with no turn open it is reported as nothing to stop", async () => {
    const { engine, transport, frames } = await openedEngine();
    engine.handleInterrupt(false);
    expect(transport.requests("turn/interrupt")).toHaveLength(0);
    expect(frames.at(-1)).toMatchObject({ type: "interrupt_noop", reason: "no_turn" });
  });
});
