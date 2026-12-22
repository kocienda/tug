import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { OutboundMessage } from "@tugproto/outbound";

import {
  CodexClient,
  CodexDeadlineError,
  KILL_AFTER_TERM_MS,
  REQUEST_DEADLINE_MS,
  type Transport,
} from "../codex/client.ts";
import { CODEX_DEADLINES, CodexEngine } from "../codex/engine.ts";
import { HeldClock, ScriptedTransport, recordedResult, type Json } from "./codex-fixture.ts";

// Horizons told apart by their length, so a test lets one run out by name.
const REQUEST_MS = 30_000;
const TURN_START_MS = 31_000;
const RESULT_MS = 12_000;
const INTERRUPT_MS = 2_000;

function build() {
  const transport = new ScriptedTransport();
  const clock = new HeldClock();
  const frames: OutboundMessage[] = [];
  const engine = new CodexEngine({
    projectDir: "/work/project",
    sessionId: "tug-session-1",
    sessionMode: "new",
    accessToken: "a-token",
    emit: (msg) => frames.push(msg),
    openTransport: () => transport,
    pluginDir: "/nonexistent-tug-plugin",
    journalPath: null,
    sessionsDbPath: null,
    after: clock.after,
    deadlines: {
      requestMs: REQUEST_MS,
      turnStartMs: TURN_START_MS,
      resultMs: RESULT_MS,
      interruptMs: INTERRUPT_MS,
    },
  });
  return { engine, transport, clock, frames };
}

/** An engine past its handshake, with the handshake's frames dropped. */
async function opened() {
  const built = build();
  await built.engine.handshake(1);
  built.frames.length = 0;
  return built;
}

const flush = () => new Promise<void>((resolve) => queueMicrotask(resolve));
const GO = { type: "user_message" as const, content: [{ type: "text" as const, text: "go" }] };
const THREAD = recordedResult("thread/start").thread.id as string;

describe("a quiesce with Codex hung", () => {
  test("has killed it with a quarter of the flush budget left for the drain", () => {
    // `main.ts` runs on import, so its budget is read from its text.
    const main = readFileSync(join(import.meta.dir, "..", "main.ts"), "utf8");
    const budget = Number(/^const QUIESCE_FLUSH_BUDGET_MS = (\d+);$/m.exec(main)?.[1]);
    expect(main).toContain("engine?.shutdown({ graceMs: QUIESCE_FLUSH_BUDGET_MS / 2 })");
    expect(budget / 2 + KILL_AFTER_TERM_MS).toBeLessThanOrEqual(budget * 0.75);
  });
});

describe("a request's deadline", () => {
  function wire() {
    const sent: Json[] = [];
    const transport: Transport = {
      send: (line) => sent.push(JSON.parse(line)),
      onLine: () => {},
      onClose: () => {},
      close: async () => {},
    };
    const clock = new HeldClock();
    return { client: new CodexClient(transport, { after: clock.after }), transport, clock };
  }

  test("fails a request Codex never answers, naming the method and the wait", async () => {
    const { client, clock } = wire();
    const pending = client.requestRaw("thing/slow");
    expect(clock.armed()).toEqual([REQUEST_DEADLINE_MS]);
    clock.expire(REQUEST_DEADLINE_MS);
    await expect(pending).rejects.toBeInstanceOf(CodexDeadlineError);
    await expect(pending).rejects.toThrow("thing/slow: codex gave no answer in 30 s");
  });

  test("is disarmed by the answer, and by the server going away", async () => {
    const { client, transport, clock } = wire();
    const answered = client.requestRaw("thing/quick");
    transport.onLine('{"id":1,"result":{"ok":true}}');
    expect(await answered).toEqual({ ok: true });
    expect(clock.armed()).toEqual([]);

    const orphaned = client.requestRaw("thing/orphaned", {}, 5_000);
    expect(clock.armed()).toEqual([5_000]);
    transport.onClose();
    await expect(orphaned).rejects.toThrow("codex app-server exited");
    expect(clock.armed()).toEqual([]);
  });

  test("drops an answer that comes after it", async () => {
    const { client, transport, clock } = wire();
    const pending = client.requestRaw("thing/late");
    clock.expire(REQUEST_DEADLINE_MS);
    await expect(pending).rejects.toBeInstanceOf(CodexDeadlineError);
    // The late answer settles nothing and throws nothing.
    transport.onLine('{"id":1,"result":{"ok":true}}');
  });
});

describe("a Codex that hangs in the handshake", () => {
  for (const method of ["initialize", "model/list", "thread/start"]) {
    test(`fails the spawn when ${method} is never answered, saying which, and stops the process`, async () => {
      const { engine, transport, clock, frames } = build();
      transport.silent.add(method);
      const handshake = engine.handshake(1);
      // The requests before the silent one are answered a tick at a time.
      for (let n = 0; n < 8; n++) await flush();
      clock.expire(REQUEST_MS);
      await expect(handshake).rejects.toBeInstanceOf(CodexDeadlineError);
      expect(frames.at(-1)).toMatchObject({
        type: "error",
        site: "codex_spawn_failed",
        recoverable: false,
        message: `Codex could not be started: ${method}: codex gave no answer in 30 s`,
      });
      expect(transport.closedWith).not.toBeNull();
      expect(engine.submitUserMessage(GO)).toBe("exhausted");
    });
  }
});

describe("a Codex that hangs on a turn", () => {
  /** The two frames a hang ends in: the turn closed, then the session said to be over. */
  function expectStopped(frames: OutboundMessage[], msgId: string, why: string) {
    expect(frames.slice(-2)).toMatchObject([
      { type: "turn_cancelled", msg_id: msgId },
      { type: "error", site: "codex_protocol_error", recoverable: false, message: why },
    ]);
  }

  test("that never answers turn/start closes the turn and stops Codex", async () => {
    const { engine, transport, clock, frames } = await opened();
    transport.silent.add("turn/start");
    expect(engine.submitUserMessage(GO)).toBe("taken");
    clock.expire(REQUEST_MS);
    await flush();
    await flush();
    expectStopped(frames, "codex-turn-tug-session-1", "Codex did not answer the turn within 30 s, so it was stopped.");
    expect(transport.closedWith).not.toBeNull();
    expect(clock.armed()).toEqual([]);
    expect(engine.submitUserMessage(GO)).toBe("exhausted");
  });

  test("that answers turn/start and never starts the turn is stopped", async () => {
    const { engine, transport, clock, frames } = await opened();
    engine.submitUserMessage(GO);
    await flush();
    expect(clock.armed()).toEqual([TURN_START_MS]);
    clock.expire(TURN_START_MS);
    expectStopped(frames, "codex-turn-tug-session-1", "Codex did not start the turn within 31 s, so it was stopped.");
    expect(transport.closedWith).not.toBeNull();
  });

  test("that never answers a compaction is stopped", async () => {
    const { engine, transport, clock, frames } = await opened();
    transport.silent.add("thread/compact/start");
    engine.submitUserMessage({ type: "user_message", content: [{ type: "text", text: "/compact" }] });
    clock.expire(REQUEST_MS);
    await flush();
    await flush();
    expectStopped(
      frames,
      "codex-turn-tug-session-1",
      "Codex did not answer the compaction within 30 s, so it was stopped.",
    );
  });

  test("that goes idle with the turn open and never ends it is stopped", async () => {
    const { engine, transport, clock, frames } = await opened();
    engine.submitUserMessage(GO);
    await flush();
    transport.push("turn/started", { turn: { id: "turn-live" } });
    expect(clock.armed()).toEqual([]);
    transport.push("thread/status/changed", { threadId: THREAD, status: { type: "idle" } });
    expect(clock.armed()).toEqual([RESULT_MS]);
    clock.expire(RESULT_MS);
    expectStopped(frames, "turn-live", "Codex did not end the turn within 12 s of going idle, so it was stopped.");
  });

  test("that is asked to stop and never does is stopped, so the user's stop wins", async () => {
    const { engine, transport, clock, frames } = await opened();
    engine.submitUserMessage(GO);
    await flush();
    transport.push("turn/started", { turn: { id: "turn-live" } });
    engine.handleInterrupt(false);
    expect(transport.requests("turn/interrupt")).toHaveLength(1);
    clock.expire(INTERRUPT_MS);
    expectStopped(frames, "turn-live", "Codex did not stop the turn within 2 s, so it was stopped.");
    expect(transport.closedWith).not.toBeNull();
  });

  test("is stopped once when two horizons run out for one hang", async () => {
    const { engine, transport, clock, frames } = await opened();
    engine.submitUserMessage(GO);
    await flush();
    transport.push("turn/started", { turn: { id: "turn-live" } });
    transport.push("thread/status/changed", { threadId: THREAD, status: { type: "idle" } });
    engine.handleInterrupt(false);
    clock.expire(INTERRUPT_MS);
    clock.expire(RESULT_MS);
    expect(frames.filter((f) => f.type === "turn_cancelled")).toHaveLength(1);
    expect(frames.filter((f) => f.type === "error")).toHaveLength(1);
  });
});

describe("a healthy turn", () => {
  test("leaves nothing armed once it has ended", async () => {
    const { engine, transport, clock, frames } = await opened();
    engine.submitUserMessage(GO);
    await flush();
    transport.push("turn/started", { turn: { id: "turn-live" } });
    transport.push("thread/status/changed", { threadId: THREAD, status: { type: "active", activeFlags: [] } });
    engine.handleInterrupt(false);
    await flush();
    transport.push("thread/status/changed", { threadId: THREAD, status: { type: "idle" } });
    expect(clock.armed().sort()).toEqual([RESULT_MS, INTERRUPT_MS].sort());
    transport.push("turn/completed", { turn: { id: "turn-live", status: "interrupted" } });
    expect(clock.armed()).toEqual([]);
    expect(frames.filter((f) => f.type === "error")).toEqual([]);
    expect(transport.closedWith).toBeNull();
  });

  test("is not watched for its result while the thread is idle between turns", async () => {
    const { transport, clock } = await opened();
    transport.push("thread/status/changed", { threadId: THREAD, status: { type: "idle" } });
    expect(clock.armed()).toEqual([]);
  });

  test("a thread that goes active again is no longer waited on", async () => {
    const { engine, transport, clock } = await opened();
    engine.submitUserMessage(GO);
    await flush();
    transport.push("turn/started", { turn: { id: "turn-live" } });
    transport.push("thread/status/changed", { threadId: THREAD, status: { type: "idle" } });
    transport.push("thread/status/changed", { threadId: THREAD, status: { type: "active", activeFlags: [] } });
    expect(clock.armed()).toEqual([]);
  });
});

describe("a refused turn", () => {
  test("answers a stop that was waiting for the turn to be named, and stops no later turn", async () => {
    const { engine, transport, clock, frames } = await opened();
    transport.refuse.add("turn/start");
    engine.submitUserMessage(GO);
    // The stop arrives before Codex has answered, so it waits for the turn's name.
    engine.handleInterrupt(false);
    await flush();
    await flush();
    expect(frames).toMatchObject([
      { type: "interrupt_noop", reason: "no_turn" },
      { type: "error", site: "codex_protocol_error", recoverable: true },
    ]);
    expect(clock.armed()).toEqual([]);
    // A turn Codex begins by itself afterwards is not the one that stop was for.
    transport.push("turn/started", { turn: { id: "turn-own" } });
    expect(transport.requests("turn/interrupt")).toHaveLength(0);
    // With nothing running, a further stop is answered at once.
    transport.push("turn/completed", { turn: { id: "turn-own", status: "completed" } });
    frames.length = 0;
    engine.handleInterrupt(false);
    expect(frames).toMatchObject([{ type: "interrupt_noop", reason: "no_turn" }]);
  });
});

describe("the horizons", () => {
  test("are the ones a Claude session is held to", () => {
    expect(CODEX_DEADLINES).toEqual({
      requestMs: 30_000,
      turnStartMs: 30_000,
      resultMs: 12_000,
      interruptMs: 2_000,
    });
  });
});
