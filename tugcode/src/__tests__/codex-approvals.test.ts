import { describe, expect, test } from "bun:test";

import type { OutboundMessage } from "@tugproto/outbound";

import { openedEngine, recordedInbound, type Json } from "./codex-fixture.ts";

type Forward = Extract<OutboundMessage, { type: "control_request_forward" }>;

const forwards = (frames: OutboundMessage[]): Forward[] =>
  frames.filter((f): f is Forward => f.type === "control_request_forward");

const SESSION_ALLOW = { type: "addRules", behavior: "allow", destination: "session", rules: [] };

/**
 * Replay a recorded probe, answering each approval the moment it is asked,
 * as a person at the dialog would. Returns what was asked and what Codex was
 * told, in order.
 */
async function replay(
  probe: string,
  answer: (forward: Forward, n: number) => { decision: "allow" | "deny"; updatedPermissions?: unknown[] },
) {
  const { engine, transport, frames } = await openedEngine();
  const asked: Array<{ params: Json; forward: Forward; told: Json }> = [];
  for (const line of recordedInbound(probe)) {
    transport.deliver(line);
    if (line.id === undefined || !line.method.endsWith("/requestApproval")) continue;
    const forward = forwards(frames).at(-1)!;
    engine.handleToolApproval({ type: "tool_approval", request_id: forward.request_id, ...answer(forward, asked.length) });
    asked.push({ params: line.params, forward, told: transport.answerTo(line.id)?.result });
  }
  return { asked, frames };
}

describe("a recorded turn's approvals", () => {
  test("each opens the permission dialog as the tool it stands for", async () => {
    const { asked } = await replay("turn-shell-and-patch", () => ({ decision: "allow" }));

    expect(asked.map((a) => a.forward.tool_name)).toEqual(["Bash", "Write", "Bash"]);
    expect(asked[0]!.forward.input).toEqual({ command: "mkdir made-by-codex && ls -la ." });
    expect(asked[1]!.forward.input).toEqual({ file_path: "<project>/note.txt", content: "tug\n" });
    for (const { forward, params } of asked) {
      expect(forward.is_question).toBe(false);
      // The dialog is tied to the block the item drew.
      expect(forward.tool_use_id).toBe(params.itemId);
      // Every recorded request could be allowed for the session.
      expect(forward.permission_suggestions).toEqual([SESSION_ALLOW]);
    }
  });

  test("a plain allow answers accept", async () => {
    const { asked } = await replay("turn-shell-and-patch", () => ({ decision: "allow" }));
    expect(asked.map((a) => a.told)).toEqual([
      { decision: "accept" },
      { decision: "accept" },
      { decision: "accept" },
    ]);
  });

  test("a session allow answers with what Codex offered", async () => {
    const { asked } = await replay("turn-shell-and-patch", (forward) => ({
      decision: "allow",
      updatedPermissions: forward.permission_suggestions,
    }));

    // A command was never offered `acceptForSession`: it gets the amendment
    // Codex proposed, exactly as proposed.
    const amendment = asked[0]!.params.availableDecisions.find((d: Json) => typeof d === "object");
    expect(amendment).toEqual({
      acceptWithExecpolicyAmendment: { execpolicy_amendment: ["mkdir", "made-by-codex"] },
    });
    expect(asked[0]!.told).toEqual({ decision: amendment });
    // A patch request lists nothing, and takes the file-change set's own word.
    expect(asked[1]!.params.availableDecisions).toBeUndefined();
    expect(asked[1]!.told).toEqual({ decision: "acceptForSession" });
  });

  test("a deny answers cancel for a command not offered decline, and decline for a patch", async () => {
    const { asked } = await replay("turn-shell-and-patch", () => ({ decision: "deny" }));
    expect(asked[0]!.params.availableDecisions).not.toContain("decline");
    expect(asked[0]!.told).toEqual({ decision: "cancel" });
    expect(asked[1]!.told).toEqual({ decision: "decline" });
  });

  test("every mode that asked offered a command the same three decisions", async () => {
    for (const probe of ["mode-pairs:default", "mode-pairs:plan"]) {
      const { asked } = await replay(probe, () => ({ decision: "allow" }));
      const commands = asked.filter((a) => a.forward.tool_name === "Bash");
      expect(commands.length).toBeGreaterThan(0);
      for (const { params } of commands) {
        expect(params.availableDecisions.map((d: Json) => (typeof d === "string" ? d : Object.keys(d)[0]))).toEqual([
          "accept",
          "acceptWithExecpolicyAmendment",
          "cancel",
        ]);
      }
    }
  });

  test("Codex's reason for asking is shown", async () => {
    const { asked } = await replay("mode-pairs:plan", () => ({ decision: "allow" }));
    expect(asked[0]!.forward.decision_reason).toBe(
      "Allow creating the mode-plan directory in the read-only workspace?",
    );
  });
});

describe("a recorded patch that changes two files", () => {
  test("is asked about once, with every file and its diff", async () => {
    const { asked } = await replay("patch-approval", () => ({ decision: "allow" }));
    const patches = asked.filter((a) => a.params.command === undefined);
    expect(patches).toHaveLength(1);
    const { forward, params, told } = patches[0]!;

    expect(forward.changes).toEqual([
      {
        tool_name: "Write",
        tool_use_id: `${params.itemId}:0`,
        input: { file_path: "<project>/patch-a.txt", content: "alpha\n" },
      },
      {
        tool_name: "Edit",
        tool_use_id: `${params.itemId}:1`,
        input: { file_path: "<project>/patch-b.txt", diff: "@@ -1,3 +1,3 @@\n one\n-two\n+deux\n three\n" },
      },
    ]);
    // The request itself stands for the first file, and is tied to its block.
    expect(forward.tool_name).toBe("Write");
    expect(forward.input).toEqual(forward.changes![0]!.input);
    expect(forward.tool_use_id).toBe(`${params.itemId}:0`);
    expect(told).toEqual({ decision: "accept" });
  });

  test("a one-file patch lists its one file", async () => {
    const { asked } = await replay("turn-shell-and-patch", () => ({ decision: "allow" }));
    const patch = asked[1]!;
    expect(patch.forward.changes).toEqual([
      { tool_name: "Write", tool_use_id: patch.params.itemId, input: patch.forward.input },
    ]);
    // A command lists none.
    expect(asked[0]!.forward.changes).toBeUndefined();
  });
});

describe("a file a patch deletes or moves", () => {
  const patch = (changes: Json[]) => ({
    threadId: "t",
    turnId: "turn-1",
    item: { id: "fc-1", type: "fileChange", status: "inProgress", changes },
  });

  test("is an edit from its text to nothing, or a diff with where it went", async () => {
    const { transport, frames } = await openedEngine();
    transport.deliver({ method: "turn/started", params: { threadId: "t", turn: { id: "turn-1" } } });
    transport.deliver({
      method: "item/started",
      params: patch([
        { path: "/p/gone.txt", kind: { type: "delete" }, diff: "bye\n" },
        { path: "/p/old.txt", kind: { type: "update", move_path: "/p/new.txt" }, diff: "@@ -1 +1 @@\n-x\n+y\n" },
      ]),
    });
    transport.ask(12, "item/fileChange/requestApproval", { threadId: "t", turnId: "turn-1", itemId: "fc-1" });
    expect(forwards(frames).at(-1)!.changes!.map((c) => c.input)).toEqual([
      { file_path: "/p/gone.txt", old_string: "bye\n", new_string: "" },
      { file_path: "/p/old.txt", diff: "@@ -1 +1 @@\n-x\n+y\n", moved_to: "/p/new.txt" },
    ]);
  });
});

describe("decisions the recording never offered", () => {
  const params = (availableDecisions: Json[]) => ({
    threadId: "t",
    turnId: "turn-1",
    itemId: "item-1",
    command: "/bin/zsh -lc 'mkdir made'",
    commandActions: [{ type: "unknown", command: "mkdir made" }],
    availableDecisions,
  });

  test("acceptForSession and decline are used where they are offered", async () => {
    const offered = ["accept", "acceptForSession", "decline", "cancel"];
    const { engine, transport, frames } = await openedEngine();

    transport.ask(7, "item/commandExecution/requestApproval", params(offered));
    engine.handleToolApproval({
      type: "tool_approval",
      request_id: forwards(frames).at(-1)!.request_id,
      decision: "allow",
      updatedPermissions: [SESSION_ALLOW],
    });
    expect(transport.answerTo(7)?.result).toEqual({ decision: "acceptForSession" });

    transport.ask(8, "item/commandExecution/requestApproval", params(offered));
    engine.handleToolApproval({
      type: "tool_approval",
      request_id: forwards(frames).at(-1)!.request_id,
      decision: "deny",
    });
    expect(transport.answerTo(8)?.result).toEqual({ decision: "decline" });
  });

  test("a command with no session-wide decision offers only Allow once", async () => {
    const { transport, frames } = await openedEngine();
    transport.ask(9, "item/commandExecution/requestApproval", params(["accept", "cancel"]));
    expect(forwards(frames).at(-1)!.permission_suggestions).toBeUndefined();
  });

  test("an approval is answered once", async () => {
    const { engine, transport, frames } = await openedEngine();
    transport.ask(10, "item/commandExecution/requestApproval", params(["accept", "cancel"]));
    const request_id = forwards(frames).at(-1)!.request_id;
    engine.handleToolApproval({ type: "tool_approval", request_id, decision: "allow" });
    engine.handleToolApproval({ type: "tool_approval", request_id, decision: "deny" });
    expect(transport.sent.filter((m) => m.method === undefined && m.id === 10)).toHaveLength(1);
  });

  test("a request Tug has no dialog for is refused, not left hanging", async () => {
    const { transport } = await openedEngine();
    transport.ask(11, "mcpServer/elicitation/request", {});
    expect(transport.answerTo(11)?.error).toBeDefined();
  });
});
