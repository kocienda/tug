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

import { CodexJournal, INTERRUPTED_TEXT, STOPPED_TEXT } from "../codex/journal-writer.ts";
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
    if (f.type === "turn_complete" && f.result === "interrupted") out.push("interrupted");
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
      // What the turn produced was on file before it; the close holds none of it.
      expect(closer.message.content).toEqual([]);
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

  test("a compaction is its command and its boundary on file, with no reply", async () => {
    const path = join(dir, `${SESSION}.jsonl`);
    const journal = journalAt(path);
    const mapper = new CodexMapper();
    mapper.manualCompact = true;
    journal.command("compact", "", "sub-compact");
    for (const { method, params } of recordedNotifications("compact")) {
      for (const frame of mapper.notification(method, params)) journal.frame(frame);
      if (method === "turn/completed") break;
    }
    journal.close();

    const all = records(path);
    expect(all.map((r) => r.type)).toEqual(["user", "system"]);
    expect(all[0]!.uuid).toBe("sub-compact");
    expect(all[0]!.message.content).toStartWith("<command-name>/compact</command-name>");
    expect(all[1]).toMatchObject({ subtype: "compact_boundary", compactMetadata: { trigger: "manual" } });
    const replayed = await replay(path);
    expect(replayed.filter((f) => f.type === "compact_boundary")).toHaveLength(1);
    // The command's turn closes as done, never as interrupted, and a journal
    // opened again finds nothing to close.
    expect(replayed.filter((f) => f.type === "turn_complete").map((f) => (f as Loose).result)).toEqual(["success"]);
    journalAt(path).recover();
    expect(records(path)).toHaveLength(2);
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

  test("what a turn produced is on file the moment it is produced", () => {
    const path = join(dir, `${SESSION}.jsonl`);
    const journal = journalAt(path);
    const mapper = new CodexMapper();
    journal.userTurn([{ type: "text", text: promptOf("turn-shell-and-patch") }], "default", "sub-live");
    let frames = 0;
    for (const { method, params } of recordedNotifications("turn-shell-and-patch")) {
      for (const frame of mapper.notification(method, params)) {
        journal.frame(frame);
        const recorded =
          (frame.type === "assistant_text" && !frame.is_partial) ||
          (frame.type === "thinking_text" && !frame.is_partial) ||
          frame.type === "tool_use" ||
          frame.type === "tool_result";
        if (!recorded) continue;
        frames += 1;
        // Read with the journal still open: nothing is kept back for later.
        expect(records(path)).toHaveLength(1 + frames);
      }
    }
    expect(frames).toBeGreaterThan(3);
    journal.close();
  });

  test("a turn cut off by a crash is closed as interrupted when the journal is next opened", async () => {
    const path = join(dir, `${SESSION}.jsonl`);
    const crashed = journalAt(path);
    const mapper = new CodexMapper();
    crashed.userTurn([{ type: "text", text: promptOf("turn-shell-and-patch") }], "default", "sub-crash");
    for (const { method, params } of recordedNotifications("turn-shell-and-patch")) {
      if (method === "turn/completed") break;
      for (const frame of mapper.notification(method, params)) crashed.frame(frame);
    }
    // The process dies here: no close is written, and nothing is flushed.
    const before = records(path);
    expect(before.some((r) => r.message?.stop_reason !== undefined)).toBe(false);
    expect(before.filter((r) => r.type === "assistant").length).toBeGreaterThan(1);

    journalAt(path).recover();
    const after = records(path);
    expect(after).toHaveLength(before.length + 1);
    expect(after.at(-1)).toMatchObject({
      type: "user",
      parentUuid: before.at(-1)!.uuid,
      message: { content: [{ type: "text", text: INTERRUPTED_TEXT }] },
    });
    expect(after.at(-1)!.permissionMode).toBeUndefined();

    // Everything the turn produced comes back, and the turn reads as interrupted.
    const replayed = await replay(path);
    const drawn = shape(replayed);
    expect(drawn.filter((line) => line.startsWith("use:")).length).toBeGreaterThan(0);
    expect(drawn.at(-1)).toBe("interrupted");
    expect(replayed.filter((f) => f.type === "add_user_message")).toHaveLength(1);

    // Opened once more, a journal already closed gains nothing; the next turn follows on.
    const resumed = journalAt(path);
    resumed.recover();
    expect(records(path)).toHaveLength(after.length);
    resumed.userTurn([{ type: "text", text: "and again" }], "default", "sub-next");
    resumed.close();
    expect(records(path).at(-1)).toMatchObject({ uuid: "sub-next", parentUuid: after.at(-1)!.uuid });
  });

  test("a line torn by a crash does not swallow the record after it", () => {
    const path = join(dir, `${SESSION}.jsonl`);
    const crashed = journalAt(path);
    crashed.userTurn([{ type: "text", text: "hello" }], "default", "sub-torn");
    crashed.close();
    writeFileSync(path, `${readFileSync(path, "utf8")}{"type":"assistant","message":{"id":"turn-1","cont`);

    journalAt(path).recover();
    const lines = readFileSync(path, "utf8").split("\n").filter((line) => line.length > 0);
    expect(lines).toHaveLength(3);
    expect(JSON.parse(lines[2]!)).toMatchObject({
      parentUuid: "sub-torn",
      message: { content: [{ type: "text", text: INTERRUPTED_TEXT }] },
    });
  });

  test("a journal with every turn closed is left as it is", () => {
    const path = join(dir, `${SESSION}.jsonl`);
    writeTwoTurns(path);
    const before = readFileSync(path, "utf8");
    journalAt(path).recover();
    expect(readFileSync(path, "utf8")).toBe(before);
    // And a thread with no journal yet is not given one.
    const fresh = join(dir, "none.jsonl");
    journalAt(fresh).recover();
    expect(() => readFileSync(fresh, "utf8")).toThrow();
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
