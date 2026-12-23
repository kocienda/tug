// What Codex does around a PreToolUse hook that has to think.
//
// A judge that answers from the hook rests on facts about Codex that no
// schema states. The capture recorded each; a later Codex that changes one
// fails here once it is captured.

import { describe, expect, test } from "bun:test";

import { recordedInbound, recordedNote, recordedNotifications, type Json } from "./codex-fixture.ts";

describe("a hook's call and the approval request that follows", () => {
  const approvals = recordedInbound("hook-approval-match").filter((m) => m.method.endsWith("/requestApproval"));
  const { pairs, unpairedHooks } = recordedNote("hook-approval-match");
  const hookFor = (itemId: string): Json =>
    pairs.map((pair: Json) => pair.hook).find((hook: Json) => hook?.tool_use_id === itemId);

  test("carry one id, for a command and for a patch", () => {
    expect(new Set(approvals.map((a) => a.method))).toEqual(
      new Set(["item/commandExecution/requestApproval", "item/fileChange/requestApproval"]),
    );
    for (const { params } of approvals) {
      const hook = hookFor(params.itemId);
      expect(hook).toBeDefined();
      expect(hook.session_id).toBe(params.threadId);
      expect(hook.turn_id).toBe(params.turnId);
    }
    expect(unpairedHooks).toEqual([]);
  });

  test("the same command asked for twice has two ids", () => {
    const twice = approvals.filter((a) => a.params.command?.includes("echo again"));
    expect(twice).toHaveLength(2);
    expect(twice[0]!.params.itemId).not.toBe(twice[1]!.params.itemId);
  });

  test("the hook is sent the bare command and the directory it will run in", () => {
    const inner = approvals.find((a) => a.params.command?.includes("touch here"))!;
    const hook = hookFor(inner.params.itemId);
    expect(hook.tool_name).toBe("Bash");
    expect(hook.tool_input).toEqual({ command: "touch here" });
    expect(hook.cwd).toBe(inner.params.cwd);
    expect(hook.cwd).toEndWith("/inner");
  });

  test("the hook is sent the whole patch, which the approval is not", () => {
    const patch = approvals.find((a) => a.method === "item/fileChange/requestApproval")!;
    const hook = hookFor(patch.params.itemId);
    expect(hook.tool_name).toBe("apply_patch");
    expect(hook.tool_input.command).toStartWith("*** Begin Patch\n");
    expect(patch.params).not.toHaveProperty("changes");
  });
});

test("a second thread finishes a turn while the first waits in the hook", () => {
  const events = recordedNotifications("second-thread-in-hook");
  const at = (method: string, from = 0) => events.findIndex((e, i) => i >= from && e.method === method);
  const waiting = at("hook/started");
  const released = at("hook/completed");
  const firstThread = events[waiting]!.params.threadId;
  const ended = events.findIndex((e) => e.method === "turn/completed" && e.params.threadId !== firstThread);
  expect(waiting).toBeGreaterThanOrEqual(0);
  expect(ended).toBeGreaterThan(waiting);
  expect(released).toBeGreaterThan(ended);
  expect(events[ended]!.params.turn.status).toBe("completed");

  // It kept to the schema it was given, and the first turn then went on.
  const { second, first } = recordedNote("second-thread-in-hook");
  expect(JSON.parse(second.text)).toMatchObject({ answer: "yes" });
  expect(second.ephemeral).toBe(true);
  expect(first).toMatchObject({ status: "completed", made: true });
});

describe("a slow hook", () => {
  const { waited, outlived } = recordedNote("slow-hook");

  test("is waited for, with nothing said of a stall", () => {
    expect(waited.hooks).toMatchObject([{ status: "completed" }]);
    expect(waited.hooks[0].durationMs).toBeGreaterThanOrEqual(waited.holdMs);
    expect(waited.warnings).toEqual([]);
    expect(waited).toMatchObject({ status: "completed", approvalsToClient: 1, made: true });
  });

  test("that outlives its limit is given up on, and the call is still asked about", () => {
    expect(outlived.hooks).toMatchObject([{ status: "failed" }]);
    expect(outlived.hooks[0].durationMs).toBeLessThan(outlived.holdMs);
    expect(outlived).toMatchObject({ status: "completed", approvalsToClient: 1 });
  });
});
