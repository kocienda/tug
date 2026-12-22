/**
 * An engine switch's handover, on both engines: Codex injects the turns as
 * real history before the next turn, Claude carries them once on the next
 * ordinary message as a leading `tug:handover` block.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { OutboundMessage } from "@tugproto/outbound";

import { CodexEngine, handoverItems } from "../codex/engine.ts";
import { HANDOVER_MARKER, handoverBlockText, withHandover } from "../handover.ts";
import { VERB_ENGINE_METHODS } from "../engine.ts";
import type { EngineHandover, UserMessage } from "../types.ts";
import { ScriptedTransport } from "./codex-fixture.ts";

const HANDOVER: EngineHandover = {
  type: "engine_handover",
  turns: [
    { role: "user", text: "Remember the word HALYARD." },
    { role: "assistant", text: "Noted: HALYARD.\n→ Read(notes.md)" },
  ],
};

function message(text: string): UserMessage {
  return { type: "user_message", content: [{ type: "text", text }], submission_id: "sub-1" } as UserMessage;
}

let pluginDir: string;

beforeEach(() => {
  pluginDir = mkdtempSync(join(tmpdir(), "tug-codex-handover-"));
});

afterEach(() => {
  rmSync(pluginDir, { recursive: true, force: true });
});

function codex() {
  const transport = new ScriptedTransport();
  const frames: OutboundMessage[] = [];
  const engine = new CodexEngine({
    projectDir: "/work/project",
    sessionId: "tug-session-1",
    sessionMode: "new",
    initialPermissionMode: "auto",
    initialEffort: "high",
    accessToken: "token",
    emit: (msg) => frames.push(msg),
    openTransport: () => transport,
    pluginDir,
    journalPath: null,
    sessionsDbPath: null,
  });
  return { engine, transport, frames };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("the handover verb", () => {
  test("is routed to handleHandover", () => {
    expect(VERB_ENGINE_METHODS.engine_handover).toBe("handleHandover");
  });
});

describe("Codex", () => {
  test("items are the recorded Responses shape", () => {
    expect(handoverItems(HANDOVER)).toEqual([
      { type: "message", role: "user", content: [{ type: "input_text", text: "Remember the word HALYARD." }] },
      {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: "Noted: HALYARD.\n→ Read(notes.md)" }],
      },
    ]);
  });

  test("a summary is one user item", () => {
    const items = handoverItems({ type: "engine_handover", turns: [], summary: "the gist" });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ role: "user" });
    expect(JSON.stringify(items[0])).toContain("the gist");
  });

  test("injects the turns into the thread before the next turn starts", async () => {
    const { engine, transport } = codex();
    await engine.handshake(1);
    engine.handleHandover(HANDOVER);
    engine.submitUserMessage(message("What was the word?"));
    await flush();
    await flush();

    const methods = transport.sent.map((m) => m.method).filter((m) => m !== undefined);
    const inject = methods.indexOf("thread/inject_items");
    const start = methods.indexOf("turn/start");
    expect(inject).toBeGreaterThan(-1);
    expect(start).toBeGreaterThan(inject);
    const sent = transport.sent[transport.sent.findIndex((m) => m.method === "thread/inject_items")];
    expect((sent.params as { items: unknown }).items).toEqual(handoverItems(HANDOVER));
  });

  test("a handover that arrives before the thread opens waits for it", async () => {
    const { engine, transport } = codex();
    engine.handleHandover(HANDOVER);
    expect(transport.sent.some((m) => m.method === "thread/inject_items")).toBe(false);
    await engine.handshake(1);
    await flush();
    const methods = transport.sent.map((m) => m.method);
    expect(methods.indexOf("thread/inject_items")).toBeGreaterThan(methods.indexOf("thread/start"));
  });

  const taken = (frames: OutboundMessage[]) => frames.filter((f) => f.type === "handover_taken").length;

  test("says it took the handover once Codex has the turns", async () => {
    const { engine, frames } = codex();
    await engine.handshake(1);
    engine.handleHandover(HANDOVER);
    expect(taken(frames)).toBe(0);
    await flush();
    expect(taken(frames)).toBe(1);
  });

  test("says nothing when Codex refuses the turns, so they stay owed", async () => {
    const { engine, transport, frames } = codex();
    transport.refuse.add("thread/inject_items");
    await engine.handshake(1);
    engine.handleHandover(HANDOVER);
    await flush();
    await flush();
    expect(taken(frames)).toBe(0);
  });

  test("a handover held for the thread is not taken until it is injected", async () => {
    const { engine, frames } = codex();
    engine.handleHandover(HANDOVER);
    await flush();
    expect(taken(frames)).toBe(0);
    await engine.handshake(1);
    await flush();
    expect(taken(frames)).toBe(1);
  });

  test("a handover with nothing to say is taken as it stands", async () => {
    const { engine, transport, frames } = codex();
    await engine.handshake(1);
    engine.handleHandover({ type: "engine_handover", turns: [] });
    expect(taken(frames)).toBe(1);
    expect(transport.sent.some((m) => m.method === "thread/inject_items")).toBe(false);
  });
});

describe("Claude", () => {
  test("the block leads with the marker and holds every turn", () => {
    const block = handoverBlockText(HANDOVER);
    expect(block).not.toBeNull();
    expect(block!.startsWith(`${HANDOVER_MARKER}\nEarlier in this session, on another engine:`)).toBe(true);
    expect(block).toContain("## user\nRemember the word HALYARD.");
    expect(block).toContain("## assistant\nNoted: HALYARD.");
  });

  test("nothing to say is no block", () => {
    expect(handoverBlockText({ type: "engine_handover", turns: [] })).toBeNull();
  });

  test("the next ordinary message carries the block as its first content block", () => {
    const block = handoverBlockText(HANDOVER)!;
    const carried = withHandover(message("What was the word?"), block);
    expect(carried?.content).toEqual([
      { type: "text", text: block },
      { type: "text", text: "What was the word?" },
    ]);
  });

  test("a slash command does not carry it", () => {
    expect(withHandover(message("/compact"), handoverBlockText(HANDOVER)!)).toBeNull();
  });
});
