import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { OutboundMessage } from "@tugproto/outbound";

import { CodexClient, DEFERRED, codexSpawnEnv, type Transport } from "../codex/client.ts";
import { CodexEngine, type CodexEngineOptions } from "../codex/engine.ts";
import { ScriptedTransport, recordedNotifications, recordedResult, type Json } from "./codex-fixture.ts";

const TOKEN = "token-that-must-not-leak";


let pluginDir: string;

beforeEach(() => {
  // Claude Code's plugin and Codex's folder, side by side as the bundle has them.
  const resources = mkdtempSync(join(tmpdir(), "tug-codex-plugin-"));
  pluginDir = join(resources, "tugplug");
  const codexDir = join(resources, "tugplug-codex");
  mkdirSync(pluginDir);
  mkdirSync(codexDir);
  writeFileSync(join(pluginDir, "transcript-prose.md"), "Claude Code's rendering.\n");
  writeFileSync(join(codexDir, "transcript-prose.md"), "Backtick every path.\n");
  writeFileSync(join(codexDir, "graphics.md"), "Charts are a fence.\n");
  // Claude Code's alone, present to prove it is left out.
  writeFileSync(join(codexDir, "claude-code-tools.md"), "Use the Edit tool.\n");
});

afterEach(() => {
  rmSync(dirname(pluginDir), { recursive: true, force: true });
});

function build(overrides: Partial<CodexEngineOptions> = {}) {
  const transport = new ScriptedTransport();
  const frames: OutboundMessage[] = [];
  const tokensSeen: string[] = [];
  const engine = new CodexEngine({
    projectDir: "/work/project",
    sessionId: "tug-session-1",
    sessionMode: "new",
    initialPermissionMode: "auto",
    initialEffort: "high",
    accessToken: TOKEN,
    emit: (msg) => frames.push(msg),
    openTransport: (token) => {
      tokensSeen.push(token);
      return transport;
    },
    pluginDir,
    journalPath: null,
    sessionsDbPath: null,
    ...overrides,
  });
  return { engine, transport, frames, tokensSeen };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("the handshake", () => {
  test("opens a thread and announces the session in Tug's frames", async () => {
    const { engine, transport, frames } = build();
    await engine.handshake(1);

    expect(transport.sent.map((m) => m.method)).toEqual([
      "initialize",
      "initialized",
      "model/list",
      "thread/start",
    ]);
    expect(frames.map((f) => f.type)).toEqual([
      "protocol_ack",
      "system_metadata",
      "session_capabilities",
      "session_init",
      "system_metadata",
    ]);

    const threadId = recordedResult("thread/start").thread.id as string;
    const init = frames[3] as Extract<OutboundMessage, { type: "session_init" }>;
    expect(init.session_id).toBe(threadId);

    const caps = frames[2] as Extract<OutboundMessage, { type: "session_capabilities" }>;
    const listed = recordedResult("model/list").data as Array<{ id: string; hidden: boolean }>;
    expect(caps.models.map((m) => m.value)).toEqual(listed.filter((m) => !m.hidden).map((m) => m.id));
    expect(listed.some((m) => m.hidden)).toBe(true);
    expect(caps.effort).toBe("high");
    expect(caps.version).toBe(recordedResult("thread/start").thread.cliVersion);
    // The output stream, and none of Claude Code's own surfaces.
    expect(caps.features).toEqual(["auto_review", "tool_output_stream"]);

    expect(frames[1]).toMatchObject({ type: "system_metadata", engine: "codex", account: "plan" });
    expect(frames[4]).toMatchObject({
      type: "system_metadata",
      engine: "codex",
      cwd: "/work/project",
      session_id: threadId,
      model: recordedResult("thread/start").model,
      permissionMode: "auto",
    });
  });

  test("on a key, every metadata frame says so", async () => {
    const { engine, frames } = build({ account: "key" });
    await engine.handshake(1);
    const metadata = frames.filter((f) => f.type === "system_metadata");
    expect(metadata.length).toBeGreaterThan(0);
    for (const frame of metadata) expect(frame).toMatchObject({ account: "key" });
  });

  test("on a key, offers the models the key can call, and Codex's list when OpenAI does not say", async () => {
    const offered = async (overrides: Partial<CodexEngineOptions>) => {
      const { engine, frames } = build(overrides);
      await engine.handshake(1);
      const caps = frames.find((f) => f.type === "session_capabilities");
      return (caps as Extract<OutboundMessage, { type: "session_capabilities" }>).models.map((m) => m.value);
    };
    const all = await offered({});
    const asked: string[] = [];
    const keyModels = async (key: string) => {
      asked.push(key);
      return new Set([all[1]!]);
    };
    expect(await offered({ account: "key", keyModels })).toEqual([all[1]!]);
    expect(asked).toEqual([TOKEN]);
    expect(await offered({ account: "key", keyModels: () => Promise.reject(new Error("no network")) })).toEqual(all);
    // The plan is never asked about.
    expect(await offered({ account: "plan", keyModels })).toEqual(all);
    expect(asked).toHaveLength(1);
  });

  test("starts the thread under the mode's row with the card's prompt files", async () => {
    const { engine, transport } = build();
    await engine.handshake(1);
    const [start] = transport.requests("thread/start");
    expect(start.params).toMatchObject({
      cwd: "/work/project",
      approvalPolicy: "untrusted",
      sandbox: "danger-full-access",
      approvalsReviewer: "user",
    });
    expect(start.params.developerInstructions).toBe("Backtick every path.\n\nCharts are a fence.");
  });

  test("resumes the named thread instead of starting one", async () => {
    const { engine, transport, frames } = build({
      sessionMode: "resume",
      resumeThreadId: "thread-to-resume",
      initialPermissionMode: "plan",
    });
    await engine.handshake(1);
    expect(transport.requests("thread/start")).toHaveLength(0);
    expect(transport.requests("thread/resume")[0].params).toMatchObject({
      threadId: "thread-to-resume",
      approvalPolicy: "on-request",
      sandbox: "read-only",
      approvalsReviewer: "user",
    });
    expect(frames.some((f) => f.type === "session_init")).toBe(true);
  });

  test("a thread that has had no turns is replaced by a new one, and a lost conversation is not", async () => {
    const resume = { sessionMode: "resume", resumeThreadId: "thread-with-no-turns" } as const;
    const journalPath = join(pluginDir, "journal.jsonl");
    const empty = build({ ...resume, journalPath });
    empty.transport.refuse.add("thread/resume");
    await empty.engine.handshake(1);
    expect(empty.transport.requests("thread/start")).toHaveLength(1);
    expect(empty.frames.find((f) => f.type === "session_init")).toMatchObject({
      session_id: recordedResult("thread/start").thread.id,
    });

    writeFileSync(journalPath, "{}\n");
    const lost = build({ ...resume, journalPath });
    lost.transport.refuse.add("thread/resume");
    await expect(lost.engine.handshake(1)).rejects.toThrow("refused by the script");
    expect(lost.transport.requests("thread/start")).toHaveLength(0);
  });

  test("a refused handshake is an error frame and a throw", async () => {
    const { engine, transport, frames } = build();
    transport.refuse.add("thread/start");
    await expect(engine.handshake(1)).rejects.toThrow();
    expect(frames.at(-1)).toMatchObject({ type: "error", site: "codex_spawn_failed", recoverable: false });
    expect(frames.some((f) => f.type === "session_init")).toBe(false);
    expect(engine.submitUserMessage({ type: "user_message", content: [] })).toBe("exhausted");
  });

  test("the token goes to the transport and into no frame or request", async () => {
    const { engine, transport, frames, tokensSeen } = build();
    await engine.handshake(1);
    engine.submitUserMessage({ type: "user_message", content: [{ type: "text", text: "hi" }] });
    await flush();
    expect(tokensSeen).toEqual([TOKEN]);
    expect(JSON.stringify(frames)).not.toContain(TOKEN);
    expect(JSON.stringify(transport.sent)).not.toContain(TOKEN);
  });
});

describe("a turn", () => {
  test("is started with the model, the effort and the mode's row", async () => {
    const { engine, transport } = build();
    await engine.handshake(1);
    const outcome = engine.submitUserMessage({
      type: "user_message",
      content: [{ type: "text", text: "Say hello." }],
    });
    expect(outcome).toBe("taken");
    const [turn] = transport.requests("turn/start");
    expect(turn.params).toEqual({
      threadId: recordedResult("thread/start").thread.id,
      input: [{ type: "text", text: "Say hello.", text_elements: [] }],
      model: recordedResult("thread/start").model,
      effort: "high",
      approvalPolicy: "untrusted",
      sandboxPolicy: { type: "dangerFullAccess" },
      approvalsReviewer: "user",
    });
  });

  test("carries a changed model and effort on the next turn, and says so at once", async () => {
    const { engine, transport, frames } = build();
    await engine.handshake(1);
    frames.length = 0;
    engine.handleModelChange("gpt-6.2-astra");
    await engine.handleEffortChange("low");
    expect(frames.map((f) => f.type)).toEqual(["system_metadata", "system_metadata"]);
    expect(frames[0]).toMatchObject({ model: "gpt-6.2-astra", engine: "codex" });

    engine.submitUserMessage({ type: "user_message", content: [{ type: "text", text: "again" }] });
    expect(transport.requests("turn/start")[0].params).toMatchObject({
      model: "gpt-6.2-astra",
      effort: "low",
    });
    const runTurn = (id: string) => {
      transport.push("turn/started", { turn: { id } });
      transport.push("turn/completed", { turn: { id, status: "completed" } });
    };

    runTurn("turn-1");
    engine.handleModelOverride("gpt-6-luna");
    engine.submitUserMessage({ type: "user_message", content: [{ type: "text", text: "once" }] });
    expect(transport.requests("turn/start")[1].params.model).toBe("gpt-6-luna");
    runTurn("turn-2");
    engine.handleModelOverride(null);
    engine.submitUserMessage({ type: "user_message", content: [{ type: "text", text: "back" }] });
    expect(transport.requests("turn/start")[2].params.model).toBe("gpt-6.2-astra");
  });

  test("streams the recorded traffic out as frames", async () => {
    const { engine, transport, frames } = build();
    await engine.handshake(1);
    frames.length = 0;
    engine.submitUserMessage({ type: "user_message", content: [{ type: "text", text: "go" }] });
    for (const { method, params } of recordedNotifications("turn-text")) transport.push(method, params);
    expect(frames[0]).toMatchObject({ type: "content_block_start", kind: "text" });
    expect(frames.at(-1)).toMatchObject({ type: "turn_complete", result: "success" });
  });

  test("an image rides the turn as a data URL", async () => {
    const { engine, transport } = build();
    await engine.handshake(1);
    engine.submitUserMessage({
      type: "user_message",
      content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } }],
    });
    expect(transport.requests("turn/start")[0].params.input).toEqual([
      { type: "image", url: "data:image/png;base64,AAAA" },
    ]);
  });

  test("a refused turn is a recoverable error frame", async () => {
    const { engine, transport, frames } = build();
    await engine.handshake(1);
    frames.length = 0;
    transport.refuse.add("turn/start");
    expect(engine.submitUserMessage({ type: "user_message", content: [] })).toBe("taken");
    await flush();
    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatchObject({ type: "error", site: "codex_protocol_error", recoverable: true });
  });
});

describe("an interrupt", () => {
  test("stops the turn in flight by its id", async () => {
    const { engine, transport } = build();
    await engine.handshake(1);
    engine.submitUserMessage({ type: "user_message", content: [{ type: "text", text: "go" }] });
    transport.push("turn/started", { turn: { id: "turn-live" } });
    engine.handleInterrupt(false);
    expect(transport.requests("turn/interrupt")[0].params).toEqual({
      threadId: recordedResult("thread/start").thread.id,
      turnId: "turn-live",
    });
  });

  test("that beats the turn's id is sent the moment the turn is named", async () => {
    const { engine, transport } = build();
    await engine.handshake(1);
    engine.submitUserMessage({ type: "user_message", content: [{ type: "text", text: "go" }] });
    engine.handleInterrupt(false);
    expect(transport.requests("turn/interrupt")).toHaveLength(0);
    transport.push("turn/started", { turn: { id: "turn-late" } });
    expect(transport.requests("turn/interrupt")[0].params.turnId).toBe("turn-late");
  });

  test("with nothing running is answered with a receipt", async () => {
    const { engine, transport, frames } = build();
    await engine.handshake(1);
    frames.length = 0;
    engine.handleInterrupt(false);
    expect(transport.requests("turn/interrupt")).toHaveLength(0);
    expect(frames).toEqual([
      { type: "interrupt_noop", tug_session_id: "tug-session-1", reason: "no_turn", ipc_version: 2 },
    ]);
  });
});

describe("a Codex that exits mid-session", () => {
  test("is one error frame, and the next message finds the engine exhausted", async () => {
    const { engine, transport, frames } = build();
    await engine.handshake(1);
    frames.length = 0;
    engine.submitUserMessage({ type: "user_message", content: [{ type: "text", text: "go" }] });
    transport.onClose();
    await flush();
    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatchObject({ type: "error", site: "codex_protocol_error", recoverable: false });
    expect(engine.submitUserMessage({ type: "user_message", content: [] })).toBe("exhausted");
    engine.handleInterrupt(false);
    expect(frames.at(-1)).toMatchObject({ type: "interrupt_noop", reason: "no_process" });
  });

  test("is not an error when the engine asked for it", async () => {
    const { engine, transport, frames } = build();
    await engine.handshake(1);
    frames.length = 0;
    await engine.shutdown({ graceMs: 250 });
    expect(transport.closedWith).toBe(250);
    transport.onClose();
    expect(frames).toHaveLength(0);
  });
});

describe("reading back", () => {
  test("with no turn, the in-flight bracket is empty", async () => {
    const { engine, frames } = build();
    await engine.handshake(1);
    frames.length = 0;
    engine.requestInflight();
    expect(frames).toEqual([
      { type: "replay_started", inflight_only: true, ipc_version: 2 },
      { type: "replay_complete", count: 0, ipc_version: 2 },
    ]);
  });

  test("a card that connects mid-turn is shown the prompt and the turn so far", async () => {
    const { engine, transport, frames } = build();
    await engine.handshake(1);
    engine.submitUserMessage({
      type: "user_message",
      content: [{ type: "text", text: "say hello" }],
      submission_id: "sub-1",
    });
    transport.push("turn/started", { turn: { id: "turn-1" } });
    transport.push("item/agentMessage/delta", { turnId: "turn-1", itemId: "m1", delta: "Hel" });
    transport.push("item/agentMessage/delta", { turnId: "turn-1", itemId: "m1", delta: "lo" });
    frames.length = 0;

    engine.requestInflight();
    expect(frames.map((f) => f.type)).toEqual([
      "replay_started",
      "add_user_message",
      "content_block_start",
      "assistant_text",
      "replay_complete",
    ]);
    expect(frames[1]).toMatchObject({ submissionId: "sub-1", inflightSnapshot: true });
    // The streamed pieces arrive as the text so far, in one frame.
    expect(frames[3]).toMatchObject({ text: "Hello", is_partial: true });
    await flush();
  });
});

describe("CodexClient", () => {
  function wire() {
    const sent: Json[] = [];
    const transport: Transport = {
      send: (line) => sent.push(JSON.parse(line)),
      onLine: () => {},
      onClose: () => {},
      close: async () => {},
    };
    return { client: new CodexClient(transport), transport, sent };
  }

  test("pairs an answer with its request and writes no jsonrpc member", async () => {
    const { client, transport, sent } = wire();
    const answer = client.requestRaw("thing/do", { a: 1 });
    expect(sent).toEqual([{ id: 1, method: "thing/do", params: { a: 1 } }]);
    transport.onLine('{"id":1,"result":{"ok":true}}');
    expect(await answer).toEqual({ ok: true });
  });

  test("answers a server request by its id, refuses one it has no answer for, and can answer later", () => {
    const { client, transport, sent } = wire();
    client.onRequest = (method) =>
      method === "ask/now" ? { decision: "accept" } : method === "ask/later" ? DEFERRED : undefined;
    transport.onLine('{"id":7,"method":"ask/now","params":{}}');
    transport.onLine('{"id":8,"method":"ask/unknown","params":{}}');
    transport.onLine('{"id":9,"method":"ask/later","params":{}}');
    expect(sent[0]).toEqual({ id: 7, result: { decision: "accept" } });
    expect(sent[1]).toMatchObject({ id: 8, error: { code: -32601 } });
    expect(sent).toHaveLength(2);
    client.respond(9, { decision: "decline" });
    expect(sent[2]).toEqual({ id: 9, result: { decision: "decline" } });
  });

  test("fails what is pending when the server goes away, and ignores a stray line", async () => {
    const { client, transport } = wire();
    const pending = client.requestRaw("thing/slow");
    transport.onLine("not json at all");
    transport.onClose();
    await expect(pending).rejects.toThrow("codex app-server exited");
    await expect(client.requestRaw("thing/after")).rejects.toThrow("codex app-server exited");
  });
});

describe("codexSpawnEnv", () => {
  test("gives Codex an API key under its own name and none of tugcode's", () => {
    const env = codexSpawnEnv(
      {
        PATH: "/usr/bin",
        TUG_OPENAI_ACCESS_TOKEN: TOKEN,
        TUG_OPENAI_ACCOUNT: "key",
        UNSET: undefined,
      },
      TOKEN,
      "/data/codex/home",
      "/app/tugplug-codex",
      { limits: "/data/codex/home/turn-limits/s.json", door: "/tmp/tug-hook-a/door" },
      { id: "the-thread", arc: null },
    );
    expect(env).toEqual({
      PATH: "/usr/bin",
      ACCESS_TOKEN: TOKEN,
      CODEX_HOME: "/data/codex/home",
      TUG_CODEX_PLUGIN_DIR: "/app/tugplug-codex",
      TUG_CODEX_HOOK_DOOR: "/tmp/tug-hook-a/door",
      TUG_CODEX_TURN_LIMITS: "/data/codex/home/turn-limits/s.json",
      TUG_SESSION_ID: "the-thread",
    });
  });

  test("gives a plan's Codex no token, which would die under a turn longer than its hour", () => {
    const env = codexSpawnEnv(
      {
        PATH: "/usr/bin",
        ACCESS_TOKEN: "somebody-else's",
        TUG_OPENAI_ACCESS_TOKEN: TOKEN,
        TUG_OPENAI_ACCOUNT: "plan",
        TUG_OPENAI_TOKEN_EXPIRES_AT: "1800000000",
      },
      null,
      "/data/codex/home",
      "/app/tugplug-codex",
      { limits: "/data/codex/home/turn-limits/s.json", door: null },
      { id: "the-thread", arc: null },
    );
    expect(env).toEqual({
      PATH: "/usr/bin",
      CODEX_HOME: "/data/codex/home",
      TUG_CODEX_PLUGIN_DIR: "/app/tugplug-codex",
      TUG_CODEX_TURN_LIMITS: "/data/codex/home/turn-limits/s.json",
      TUG_SESSION_ID: "the-thread",
    });
  });
});
