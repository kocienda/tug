import { describe, expect, test } from "bun:test";

import type { OutboundMessage } from "@tugproto/outbound";

import {
  type CodexAccount,
  CodexMapper,
  KEY_REFUSED_TEXT,
  capabilityModels,
  commandText,
  engineError,
  usageFrom,
  withoutKey,
} from "../codex/mapping.ts";
import { keyModelIds } from "../codex/key-models.ts";
import { recordedNotifications, recordedProbeResult, recordedResult } from "./codex-fixture.ts";

/** Feed one probe's recorded notifications through a fresh mapper. */
function framesOf(probe: string, account: CodexAccount = "plan"): OutboundMessage[] {
  const mapper = new CodexMapper();
  mapper.account = account;
  mapper.model = "gpt-test";
  const frames: OutboundMessage[] = [];
  for (const { method, params } of recordedNotifications(probe)) {
    frames.push(...mapper.notification(method, params));
  }
  return frames;
}

function turnIdOf(probe: string): string {
  const started = recordedNotifications(probe).find((n) => n.method === "turn/started");
  if (started === undefined) throw new Error(`${probe} recorded no turn/started`);
  return started.params.turn.id as string;
}

function ofType<T extends OutboundMessage["type"]>(
  frames: OutboundMessage[],
  type: T,
): Array<Extract<OutboundMessage, { type: T }>> {
  return frames.filter((f): f is Extract<OutboundMessage, { type: T }> => f.type === type);
}

describe("a recorded compaction", () => {
  test("ends on the size it left, which Codex gives as a total and nothing else", () => {
    const frames = framesOf("compact");
    const boundary = frames.findIndex((f) => f.type === "compact_boundary");
    expect(boundary).toBeGreaterThan(-1);
    // It says it has started before it has anything to show for it.
    expect(ofType(frames, "compaction_status").map((f) => f.active)).toEqual([true, false]);
    expect(frames.findIndex((f) => f.type === "compaction_status")).toBeLessThan(boundary);
    const cost = frames.slice(boundary).find((f) => f.type === "cost_update");
    expect(cost).toMatchObject({
      usage: {
        input_tokens: 13793,
        output_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      },
    });
  });

  test("a report of nothing at all is still nothing", () => {
    expect(usageFrom({ totalTokens: 0 })).toMatchObject({ input_tokens: 0, output_tokens: 0 });
  });
});

describe("a recorded text turn", () => {
  const frames = framesOf("turn-text");
  const turnId = turnIdOf("turn-text");

  test("opens one text block and streams into it, keyed by the turn id", () => {
    expect(frames[0]).toMatchObject({
      type: "content_block_start",
      msg_id: turnId,
      block_index: 0,
      kind: "text",
    });
    const text = ofType(frames, "assistant_text");
    expect(text.map((t) => [t.text, t.is_partial])).toEqual([
      ["capture", true],
      [" ok", true],
      ["capture ok", false],
    ]);
    expect(text.every((t) => t.msg_id === turnId && t.block_index === 0)).toBe(true);
    expect(ofType(frames, "content_block_start")).toHaveLength(1);
  });

  test("reports usage with cached input taken out of the input count", () => {
    const [usage] = ofType(frames, "streaming_usage");
    expect(usage).toMatchObject({
      msg_id: turnId,
      usage: {
        input_tokens: 9154 - 7552,
        cache_read_input_tokens: 7552,
        cache_creation_input_tokens: 0,
        output_tokens: 6,
      },
    });
  });

  test("ends with the cost and a successful turn_complete", () => {
    const tail = frames.slice(-2);
    expect(tail[0]).toMatchObject({
      type: "cost_update",
      total_cost_usd: 0,
      num_turns: 1,
      modelUsage: { "gpt-test": { contextWindow: 258400 } },
    });
    expect(tail[1]).toMatchObject({ type: "turn_complete", msg_id: turnId, result: "success" });
    expect((tail[1] as { is_api_error?: boolean }).is_api_error).toBeUndefined();
  });

  test("drops what Tug has no frame for", () => {
    const types = new Set(frames.map((f) => f.type));
    expect([...types].sort()).toEqual([
      "assistant_text",
      "content_block_start",
      "cost_update",
      "streaming_usage",
      "turn_complete",
    ]);
  });
});

describe("a recorded turn that runs commands and writes a file", () => {
  const frames = framesOf("turn-shell-and-patch");
  const turnId = turnIdOf("turn-shell-and-patch");
  const uses = ofType(frames, "tool_use");
  const results = ofType(frames, "tool_result");

  test("a command is a Bash tool use with the command as typed", () => {
    const bash = uses.filter((u) => u.tool_name === "Bash");
    expect(bash).toHaveLength(2);
    expect(bash[0]!.input).toEqual({ command: "mkdir made-by-codex && ls -la ." });
    expect(bash[0]!.msg_id).toBe(turnId);
    const result = results.find((r) => r.tool_use_id === bash[0]!.tool_use_id);
    expect(result).toMatchObject({ is_error: false });
    expect(result!.output).toContain("made-by-codex");
  });

  test("an added file is one Write tool use", () => {
    const writes = uses.filter((u) => u.tool_name === "Write");
    expect(writes).toHaveLength(1);
    const input = writes[0]!.input as { file_path: string; content: string };
    expect(input.file_path.endsWith("/note.txt")).toBe(true);
    expect(input.content).toBe("tug\n");
    expect(results.find((r) => r.tool_use_id === writes[0]!.tool_use_id)).toMatchObject({
      is_error: false,
    });
  });

  test("every tool use has a block start before it and a result after it", () => {
    for (const use of uses) {
      const startAt = frames.findIndex(
        (f) => f.type === "content_block_start" && f.kind === "tool_use" && f.tool_use_id === use.tool_use_id,
      );
      const useAt = frames.indexOf(use);
      const resultAt = frames.findIndex((f) => f.type === "tool_result" && f.tool_use_id === use.tool_use_id);
      expect(startAt).toBeGreaterThanOrEqual(0);
      expect(startAt).toBeLessThan(useAt);
      expect(resultAt).toBeGreaterThan(useAt);
    }
  });

  test("blocks are numbered in arrival order with no gap", () => {
    const indices = ofType(frames, "content_block_start").map((b) => b.block_index);
    expect(indices).toEqual(indices.map((_, n) => n));
    expect(indices.length).toBe(5);
  });

  test("the turn completes", () => {
    expect(frames.at(-1)).toMatchObject({ type: "turn_complete", msg_id: turnId, result: "success" });
  });
});

describe("a recorded turn on another model and effort", () => {
  test("streams and completes like any other", () => {
    const frames = framesOf("turn-model-and-effort");
    const final = ofType(frames, "assistant_text").filter((t) => !t.is_partial);
    expect(final).toHaveLength(1);
    expect(final[0]!.text.toLowerCase()).toContain("switched");
    expect(frames.at(-1)).toMatchObject({
      type: "turn_complete",
      msg_id: turnIdOf("turn-model-and-effort"),
      result: "success",
    });
  });
});

describe("a recorded turn on a refused token", () => {
  const frames = framesOf("spent-token");

  test("each reconnect is a retry notice carrying the status", () => {
    const retries = ofType(frames, "api_retry");
    expect(retries.map((r) => r.attempt)).toEqual([1, 2, 3, 4, 5]);
    expect(retries.every((r) => r.max_retries === 5 && r.error_status === 401)).toBe(true);
  });

  test("the turn ends as an API error that names the 401", () => {
    expect(frames.at(-1)).toMatchObject({
      type: "turn_complete",
      result: "error",
      is_api_error: true,
      engine_error: { kind: "httpConnectionFailed", http_status: 401 },
    });
  });

  test("the failure is said in the transcript", () => {
    const start = ofType(frames, "content_block_start").at(-1);
    expect(start).toMatchObject({ kind: "text", api_error: { error: "httpConnectionFailed" } });
    const text = ofType(frames, "assistant_text").at(-1);
    expect(text!.text).toContain("401");
    expect(text!.is_partial).toBe(false);
  });
});

describe("a recorded turn on a refused API key", () => {
  const frames = framesOf("key-refused", "key");

  test("ends as an API error that names the 401, said in Tug's words", () => {
    expect(frames.at(-1)).toMatchObject({
      type: "turn_complete",
      result: "error",
      is_api_error: true,
      engine_error: { http_status: 401 },
    });
    expect(ofType(frames, "assistant_text").at(-1)!.text).toBe(KEY_REFUSED_TEXT);
  });

  test("no frame carries OpenAI's text, which quotes the key", () => {
    expect(ofType(frames, "api_retry")).toHaveLength(5);
    expect(JSON.stringify(frames)).not.toContain("Incorrect API key");
  });
});

test("withoutKey takes out a key, whole or starred, and leaves other words", () => {
  expect(withoutKey("provided: sk-proj-abc_DEF123. Retry the task-list")).toBe("provided: [API key]. Retry the task-list");
  expect(withoutKey("provided: sk-proj-****wxyz.")).toBe("provided: [API key].");
});

describe("an interrupted turn", () => {
  test("is a turn_cancelled carrying what was written", () => {
    const frames = framesOf("turn-interrupt");
    const last = frames.at(-1);
    expect(last).toMatchObject({ type: "turn_cancelled", msg_id: turnIdOf("turn-interrupt") });
    expect(ofType(frames, "turn_complete")).toHaveLength(0);
    expect(ofType(frames, "cost_update")).toHaveLength(0);
  });
});

describe("the model list", () => {
  test("leaves out hidden models and carries each model's effort levels", () => {
    const data = recordedResult("model/list").data as Array<{ id: string; hidden: boolean }>;
    const hidden = data.filter((m) => m.hidden).map((m) => m.id);
    expect(hidden.length).toBeGreaterThan(0);
    const models = capabilityModels(data);
    expect(models.map((m) => m.value)).toEqual(data.filter((m) => !m.hidden).map((m) => m.id));
    for (const id of hidden) expect(models.some((m) => m.value === id)).toBe(false);
    expect(models[0]).toMatchObject({ supportsEffort: true });
    expect(models[0]!.supportedEffortLevels).toContain("high");
    expect(models[0]!.displayName.length).toBeGreaterThan(0);
  });

  test("on a key, holds only the models the key's own list has too", () => {
    const data = recordedProbeResult("key-models", "K-models", "model/list").data as Array<{ id: string }>;
    const allowed = keyModelIds({
      object: "list",
      data: [
        { id: "gpt-5.5", object: "model" },
        { id: "codex-auto-review", object: "model" },
        { id: "whisper-1", object: "model" },
      ],
    });
    // Codex hides `codex-auto-review`, and does not know `whisper-1`.
    expect(capabilityModels(data, allowed).map((m) => m.value)).toEqual(["gpt-5.5"]);
    expect(capabilityModels(data, null).length).toBeGreaterThan(1);
  });

  test("an answer that lists nothing is no answer", () => {
    expect(keyModelIds({ error: { message: "no" } })).toBeNull();
    expect(keyModelIds({ data: [] })).toBeNull();
    expect(keyModelIds(null)).toBeNull();
  });
});

describe("a recorded turn on a key", () => {
  test("ends as any other does, with its tokens and no cost", () => {
    const frames = framesOf("key-turn", "key");
    expect(ofType(frames, "turn_complete").map((f) => f.result)).toEqual(["success", "success"]);
    const costs = ofType(frames, "cost_update");
    expect(costs.map((f) => f.total_cost_usd)).toEqual([null, null]);
    expect(costs[0]!.usage.output_tokens).toBeGreaterThan(0);
  });
});

describe("commandText", () => {
  test("takes Codex's own parse when it is the whole command", () => {
    expect(
      commandText({ command: "/bin/zsh -lc 'ls -la'", commandActions: [{ type: "unknown", command: "ls -la" }] }),
    ).toBe("ls -la");
  });

  test("removes the shell wrapper when the parse is in pieces or missing", () => {
    expect(
      commandText({
        command: "/bin/zsh -lc 'cat a.txt && ls'",
        commandActions: [
          { type: "read", command: "cat a.txt" },
          { type: "listFiles", command: "ls" },
        ],
      }),
    ).toBe("cat a.txt && ls");
    expect(commandText({ command: "/bin/bash -lc 'echo '\\''hi'\\'''" })).toBe("echo 'hi'");
    expect(commandText({ command: '/bin/zsh -lc "echo \\"hi\\""' })).toBe('echo "hi"');
  });

  test("leaves a command with no wrapper alone", () => {
    expect(commandText({ command: "git status" })).toBe("git status");
  });
});

describe("a patch that changes several files", () => {
  test("is one tool use per file, each with its own result", () => {
    const mapper = new CodexMapper();
    const item = {
      type: "fileChange",
      id: "exec-1",
      status: "inProgress",
      changes: [
        { path: "/p/a.txt", kind: { type: "add" }, diff: "a\n" },
        { path: "/p/b.txt", kind: { type: "update" }, diff: "@@ -1 +1 @@\n-x\n+y\n" },
      ],
    };
    const frames = [
      ...mapper.notification("turn/started", { turn: { id: "turn-1" } }),
      ...mapper.notification("item/started", { turnId: "turn-1", item }),
      ...mapper.notification("item/completed", { turnId: "turn-1", item: { ...item, status: "completed" } }),
    ];
    const uses = ofType(frames, "tool_use");
    expect(uses.map((u) => [u.tool_name, u.tool_use_id])).toEqual([
      ["Write", "exec-1:0"],
      ["Edit", "exec-1:1"],
    ]);
    expect(uses[1]!.input).toEqual({
      file_path: "/p/b.txt",
      diff: "@@ -1 +1 @@\n-x\n+y\n",
    });
    expect(ofType(frames, "tool_result").map((r) => [r.tool_use_id, r.is_error])).toEqual([
      ["exec-1:0", false],
      ["exec-1:1", false],
    ]);
  });
});

describe("an item of a type Tug has no block for", () => {
  test("is a tool use under Codex's own name", () => {
    const mapper = new CodexMapper();
    const item = { type: "webSearch", id: "ws-1", query: "tug", status: "inProgress" };
    const frames = [
      ...mapper.notification("turn/started", { turn: { id: "turn-1" } }),
      ...mapper.notification("item/started", { turnId: "turn-1", item }),
      ...mapper.notification("item/completed", { turnId: "turn-1", item: { ...item, status: "completed" } }),
    ];
    expect(ofType(frames, "tool_use")[0]).toMatchObject({
      tool_name: "webSearch",
      tool_use_id: "ws-1",
      input: { query: "tug", status: "inProgress" },
    });
    expect(ofType(frames, "tool_result")[0]).toMatchObject({ tool_use_id: "ws-1", is_error: false });
  });
});

describe("an image the model looked at", () => {
  test("is a Read of the file, which the deck draws with its thumbnail", () => {
    const mapper = new CodexMapper();
    const item = { type: "imageView", id: "img-1", path: "/tmp/abe.png" };
    const frames = [
      ...mapper.notification("turn/started", { turn: { id: "turn-1" } }),
      ...mapper.notification("item/started", { turnId: "turn-1", item }),
      ...mapper.notification("item/completed", { turnId: "turn-1", item }),
    ];
    expect(ofType(frames, "tool_use")).toHaveLength(1);
    expect(ofType(frames, "tool_use")[0]).toMatchObject({
      tool_name: "Read",
      tool_use_id: "img-1",
      input: { file_path: "/tmp/abe.png" },
    });
    expect(ofType(frames, "tool_result")).toMatchObject([{ tool_use_id: "img-1", output: "", is_error: false }]);
  });
});

describe("a notification about a turn that is over", () => {
  const command = { type: "commandExecution", id: "c1", command: "x", commandActions: [] };
  const late: Array<[string, Record<string, unknown>]> = [
    ["item/commandExecution/outputDelta", { turnId: "turn-1", itemId: "c1", delta: "late\n" }],
    ["item/agentMessage/delta", { turnId: "turn-1", itemId: "m1", delta: "late" }],
    ["item/started", { turnId: "turn-1", item: command }],
    ["item/completed", { turnId: "turn-1", item: { ...command, exitCode: 137, aggregatedOutput: "" } }],
    ["thread/tokenUsage/updated", { turnId: "turn-1", tokenUsage: { last: { inputTokens: 9, outputTokens: 1 } } }],
    ["turn/started", { turn: { id: "turn-1" } }],
    ["turn/completed", { turn: { id: "turn-1", status: "completed" } }],
  ];
  for (const [method, params] of late) {
    for (const status of ["completed", "interrupted", "failed"]) {
      test(`${method} after a ${status} turn draws nothing, opens nothing and leaves the next turn alone`, () => {
        const mapper = new CodexMapper();
        mapper.notification("turn/started", { turn: { id: "turn-1" } });
        mapper.notification("turn/completed", { turn: { id: "turn-1", status } });
        expect(mapper.notification(method, params)).toEqual([]);
        expect(mapper.activeTurnId).toBeNull();
        mapper.notification("turn/started", { turn: { id: "turn-2" } });
        expect(mapper.notification(method, params)).toEqual([]);
        expect(mapper.activeTurnId).toBe("turn-2");
      });
    }
  }

  test("something about a turn never started opens none either", () => {
    const mapper = new CodexMapper();
    expect(mapper.notification("item/started", { turnId: "turn-9", item: command })).toEqual([]);
    expect(mapper.activeTurnId).toBeNull();
  });
});

describe("a failed command", () => {
  test("is an errored result", () => {
    const mapper = new CodexMapper();
    const item = { type: "commandExecution", id: "exec-9", command: "false", status: "inProgress" };
    const frames = [
      ...mapper.notification("turn/started", { turn: { id: "t" } }),
      ...mapper.notification("item/started", { turnId: "t", item }),
      ...mapper.notification("item/completed", {
        turnId: "t",
        item: { ...item, status: "failed", exitCode: 1, aggregatedOutput: "nope\n" },
      }),
    ];
    expect(ofType(frames, "tool_result")[0]).toMatchObject({ output: "nope\n", is_error: true });
  });
});

describe("engineError and usageFrom", () => {
  test("read Codex's error info in both of its shapes", () => {
    expect(engineError({ codexErrorInfo: "other" })).toEqual({ kind: "other" });
    expect(engineError({ codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 401 } } })).toEqual({
      kind: "httpConnectionFailed",
      http_status: 401,
    });
    expect(engineError(null)).toEqual({ kind: "other" });
  });

  test.each([
    "usageLimitExceeded",
    "apiKeySpendLimitExceeded",
    "projectSpendLimitExceeded",
    "organizationSpendLimitExceeded",
  ])("%s marks the turn as refused at a limit", (kind) => {
    const mapper = new CodexMapper();
    mapper.notification("turn/started", { turn: { id: "t" } });
    const frames = mapper.notification("turn/completed", {
      turn: { id: "t", status: "failed", error: { message: "limit", codexErrorInfo: kind } },
    });
    expect(frames.at(-1)).toMatchObject({
      type: "turn_complete",
      is_api_error: true,
      usage_limit: {},
      engine_error: { kind },
    });
  });

  test("usage of nothing is nothing", () => {
    expect(usageFrom(null)).toBeNull();
  });
});
