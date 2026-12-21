// The Codex journal, written to the transcript contract and read by replay.
//
// A Codex session's history is written by Tug, to the record shape every
// reader of a session's history takes (`tuglaws/transcript-contract.md`). The
// proof is that the frames a live turn emitted are the frames replay reads
// back from what the writer wrote. The same journal is checked in as a
// fixture, and each Rust reader has a test that reads it.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { OutboundMessage } from "@tugproto/outbound";

import { CodexJournal, STOPPED_TEXT } from "../codex/journal-writer.ts";
import { CodexMapper } from "../codex/mapping.ts";
import { translateJsonlSession } from "../replay.ts";
import { openedEngine, recordedInbound, recordedNotifications, recordedSent } from "./codex-fixture.ts";

const SESSION = "01a29a19-d3bd-7cd0-b1ac-5bba48684d93";
const FIXTURE = join(import.meta.dir, "fixtures", "codex-journal", `${SESSION}.jsonl`);

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "tug-codex-journal-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

type Loose = Record<string, any>;

const records = (path: string): Loose[] =>
  readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Loose);

/** What a card would hold of a run of frames: the finished prose, the tools and how each turn ended. */
function shape(frames: OutboundMessage[]): string[] {
  const out: string[] = [];
  for (const f of frames) {
    if (f.type === "assistant_text" && !f.is_partial) out.push(`text:${f.msg_id}:${f.text}`);
    if (f.type === "tool_use") out.push(`use:${f.tool_name}:${f.tool_use_id}:${JSON.stringify(f.input)}`);
    if (f.type === "tool_result") out.push(`result:${f.tool_use_id}:${f.is_error}:${f.output}`);
    if (f.type === "turn_complete") out.push(`done:${f.msg_id}`);
  }
  return out;
}

async function replay(path: string): Promise<OutboundMessage[]> {
  const frames: OutboundMessage[] = [];
  for await (const frame of translateJsonlSession(
    { kind: "ok", jsonl: readFileSync(path, "utf8"), claudeSessionId: SESSION },
    { disableYield: true, synthesizeDanglingTerminal: true },
  )) {
    frames.push(frame);
  }
  return frames;
}

/** The prompt the capture sent to open a probe's turn. */
const promptOf = (probe: string): string => recordedSent(probe, "turn/start")[0]!.input[0].text;

/**
 * Two recorded turns written as a journal, with a fixed clock and fixed
 * record ids so the bytes are the same on every run.
 */
function writeTwoTurns(path: string): OutboundMessage[] {
  let tick = 0;
  let id = 0;
  const journal = new CodexJournal({
    path,
    sessionId: SESSION,
    cwd: "/work/project",
    now: () => new Date(Date.UTC(2026, 11, 21, 9, 0, tick++)),
    newId: () => `00000000-0000-4000-8000-${String(++id).padStart(12, "0")}`,
  });
  journal.model = "gpt-5.2-codex";
  const mapper = new CodexMapper();
  mapper.model = journal.model;
  const live: OutboundMessage[] = [];
  const turns = [
    ["turn-text", "aaaaaaaa-0000-4000-8000-000000000001"],
    ["turn-shell-and-patch", "aaaaaaaa-0000-4000-8000-000000000002"],
  ] as const;
  for (const [probe, submissionId] of turns) {
    journal.userTurn([{ type: "text", text: promptOf(probe) }], "default", submissionId);
    for (const { method, params } of recordedNotifications(probe)) {
      for (const frame of mapper.notification(method, params)) {
        journal.frame(frame);
        live.push(frame);
      }
    }
  }
  journal.close();
  return live;
}

describe("a journal of two recorded turns", () => {
  test("replays to what the live turns emitted", async () => {
    const path = join(dir, `${SESSION}.jsonl`);
    const live = writeTwoTurns(path);
    const replayed = await replay(path);

    expect(shape(live).length).toBeGreaterThan(6);
    expect(shape(replayed)).toEqual(shape(live));
    // The prompts come back under the ids the deck minted for them.
    const openers = replayed.filter((f) => f.type === "add_user_message") as Loose[];
    expect(openers.map((f) => f.submissionId)).toEqual([
      "aaaaaaaa-0000-4000-8000-000000000001",
      "aaaaaaaa-0000-4000-8000-000000000002",
    ]);
  });

  test("holds the contract's rules for how a file is written", () => {
    const path = join(dir, `${SESSION}.jsonl`);
    writeTwoTurns(path);
    const text = readFileSync(path, "utf8");
    const all = records(path);

    for (const line of text.split("\n").filter((l) => l.length > 0)) {
      // Compact JSON: the line is exactly what `JSON.stringify` writes.
      expect(line).toBe(JSON.stringify(JSON.parse(line)));
    }
    for (const record of all) {
      expect(record.cwd).toBe("/work/project");
      expect(record.sessionId).toBe(SESSION);
      expect(typeof record.timestamp).toBe("string");
    }
    // One chain, each record hung from the one before it.
    expect(all[0]!.parentUuid).toBeNull();
    for (let i = 1; i < all.length; i++) expect(all[i]!.parentUuid).toBe(all[i - 1]!.uuid);
    // Each turn is closed by exactly one reply, and it names the turn.
    const closers = all.filter((r) => r.message?.stop_reason !== undefined);
    expect(closers).toHaveLength(2);
    for (const closer of closers) {
      expect(closer.type).toBe("assistant");
      expect(closer.message.stop_reason).toBe("end_turn");
      expect(typeof closer.message.id).toBe("string");
      expect(closer.message.model).toBe("gpt-5.2-codex");
      expect(typeof closer.message.usage.input_tokens).toBe("number");
    }
    // What the user typed carries the mode, which is what marks it as typed.
    const typed = all.filter((r) => r.type === "user" && r.permissionMode !== undefined);
    expect(typed).toHaveLength(2);
  });

  test("is the fixture the Rust readers are tested against", () => {
    const path = join(dir, `${SESSION}.jsonl`);
    writeTwoTurns(path);
    const written = readFileSync(path, "utf8");
    if (process.env.TUG_UPDATE_FIXTURES === "1") {
      mkdirSync(dirname(FIXTURE), { recursive: true });
      writeFileSync(FIXTURE, written);
    }
    expect(readFileSync(FIXTURE, "utf8")).toBe(written);
  });
});

describe("how a turn closes", () => {
  const journalAt = (path: string) => new CodexJournal({ path, sessionId: SESSION, cwd: "/work/project" });

  test("a stopped turn is closed by a record that says so", async () => {
    const path = join(dir, `${SESSION}.jsonl`);
    const journal = journalAt(path);
    const mapper = new CodexMapper();
    journal.userTurn([{ type: "text", text: promptOf("turn-interrupt") }], "default", "sub-stop");
    for (const { method, params } of recordedNotifications("turn-interrupt")) {
      for (const frame of mapper.notification(method, params)) journal.frame(frame);
    }
    journal.close();

    const last = records(path).at(-1)!;
    expect(last.message.stop_reason).toBe("end_turn");
    expect(last.message.content).toEqual([{ type: "text", text: STOPPED_TEXT }]);
    expect(shape(await replay(path)).at(-1)).toStartWith("done:");
  });

  test("a compaction is a boundary on file, and replays as one", async () => {
    const path = join(dir, `${SESSION}.jsonl`);
    const journal = journalAt(path);
    const mapper = new CodexMapper();
    mapper.manualCompact = true;
    journal.userTurn([{ type: "text", text: "/compact" }], "default", "sub-compact");
    for (const { method, params } of recordedNotifications("compact")) {
      for (const frame of mapper.notification(method, params)) journal.frame(frame);
      if (method === "turn/completed") break;
    }
    journal.close();

    const all = records(path);
    expect(all.map((r) => r.type)).toEqual(["user", "system", "assistant"]);
    expect(all[1]).toMatchObject({ subtype: "compact_boundary", compactMetadata: { trigger: "manual" } });
    const replayed = await replay(path);
    expect(replayed.filter((f) => f.type === "compact_boundary")).toHaveLength(1);
    expect(replayed.filter((f) => f.type === "turn_complete")).toHaveLength(1);
  });

  test("a turn Codex ran by itself leaves no closing record behind", () => {
    const path = join(dir, `${SESSION}.jsonl`);
    const journal = journalAt(path);
    const mapper = new CodexMapper();
    for (const { method, params } of recordedNotifications("compact")) {
      for (const frame of mapper.notification(method, params)) journal.frame(frame);
      if (method === "turn/completed") break;
    }
    journal.close();
    expect(records(path).map((r) => r.type)).toEqual(["system"]);
  });

  test("a resumed thread's records continue the chain already on file", () => {
    const path = join(dir, `${SESSION}.jsonl`);
    writeTwoTurns(path);
    const before = records(path);

    const journal = journalAt(path);
    journal.userTurn([{ type: "text", text: "and again" }], "plan", "sub-3");
    journal.close();

    const after = records(path);
    expect(after).toHaveLength(before.length + 1);
    expect(after.at(-1)).toMatchObject({
      uuid: "sub-3",
      parentUuid: before.at(-1)!.uuid,
      permissionMode: "plan",
    });
  });
});

describe("the engine", () => {
  test("journals a turn as it runs, under the thread's id", async () => {
    const path = join(dir, "journals", "project", `${SESSION}.jsonl`);
    const { engine, transport, frames } = await openedEngine({ journalPath: path });
    frames.length = 0;
    engine.submitUserMessage({
      type: "user_message",
      content: [{ type: "text", text: promptOf("turn-shell-and-patch") }],
      submission_id: "sub-live",
    });
    for (const line of recordedInbound("turn-shell-and-patch")) {
      transport.deliver(line);
      if (line.id === undefined) continue;
      const asked = frames.filter((f) => f.type === "control_request_forward").at(-1) as Loose;
      engine.handleToolApproval({ type: "tool_approval", request_id: asked.request_id, decision: "allow" });
    }

    const all = records(path);
    expect(all[0]).toMatchObject({ type: "user", uuid: "sub-live", sessionId: SESSION });
    expect(shape(await replay(path))).toEqual(shape(frames));
    await engine.shutdown();
  });
});
