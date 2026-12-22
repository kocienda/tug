// Every notification Codex can send is either acted on or named.
//
// The schema of the captured Codex release lists every notification its
// app-server sends. The engine acts on the ones in
// `SERVER_NOTIFICATION_METHODS`; each of the rest has a row in
// `tuglaws/engine-divergences.md` saying why not. One that is in neither
// place is dropped in silence, and the first test here fails on it. The rest
// hold the streamed notifications to the frames they become.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { OutboundMessage } from "@tugproto/outbound";

import { CodexJournal } from "../codex/journal-writer.ts";
import { CodexMapper } from "../codex/mapping.ts";
import { SERVER_NOTIFICATION_METHODS } from "../codex/protocol.ts";
import { translateJsonlSession } from "../replay.ts";
import { recordedNotifications } from "./codex-fixture.ts";

const REPO = join(import.meta.dir, "..", "..", "..");
const CAPTURES = join(REPO, "capabilities-codex");

/** Every notification method the captured release's schema declares. */
function schemaNotifications(): string[] {
  const latest = readFileSync(join(CAPTURES, "LATEST"), "utf8").trim();
  const schema = JSON.parse(readFileSync(join(CAPTURES, latest, "protocol.v2.schema.json"), "utf8"));
  const variants: Array<{ properties: { method: { enum: string[] } } }> =
    schema.definitions.ServerNotification.oneOf;
  return variants.map((variant) => variant.properties.method.enum[0]!);
}

/** The notifications the divergence list names as not mapped. */
function namedNotifications(): Set<string> {
  const list = readFileSync(join(REPO, "tuglaws", "engine-divergences.md"), "utf8");
  const section = list.split("## Codex notifications Tug does not map")[1]?.split("\n## ")[0] ?? "";
  const named = new Set<string>();
  for (const row of section.split("\n").filter((line) => line.startsWith("| `"))) {
    const cell = row.split("|")[1] ?? "";
    for (const match of cell.matchAll(/`([^`]+)`/g)) named.add(match[1]!);
  }
  return named;
}

describe("the notifications Codex's schema declares", () => {
  const declared = schemaNotifications();
  const acted = new Set<string>(SERVER_NOTIFICATION_METHODS);
  const named = namedNotifications();

  test("each is acted on or named in the divergence list with why it is not", () => {
    expect(declared.length).toBeGreaterThan(0);
    expect(declared.filter((method) => !acted.has(method) && !named.has(method))).toEqual([]);
  });

  test("none is both acted on and named as not", () => {
    expect([...named].filter((method) => acted.has(method))).toEqual([]);
  });

  test("the list names nothing the schema does not declare", () => {
    expect([...named].filter((method) => !declared.includes(method))).toEqual([]);
    expect([...acted].filter((method) => !declared.includes(method))).toEqual([]);
  });
});

const TURN = { threadId: "th", turnId: "turn-1" };

function mapperInTurn(): CodexMapper {
  const mapper = new CodexMapper();
  mapper.notification("turn/started", { threadId: "th", turn: { id: "turn-1" } });
  return mapper;
}

function ofType<T extends OutboundMessage["type"]>(
  frames: OutboundMessage[],
  type: T,
): Array<Extract<OutboundMessage, { type: T }>> {
  return frames.filter((f): f is Extract<OutboundMessage, { type: T }> => f.type === type);
}

const command = (id: string, extra: object = {}) => ({
  id,
  type: "commandExecution",
  command: "/bin/zsh -lc 'make check'",
  commandActions: [],
  ...extra,
});

describe("a command's output as it is printed", () => {
  test("is a delta on the Bash tool use the command was drawn as", () => {
    const mapper = mapperInTurn();
    mapper.notification("item/started", { ...TURN, item: command("cmd-1") });
    const first = mapper.notification("item/commandExecution/outputDelta", { ...TURN, itemId: "cmd-1", delta: "one\n" });
    const second = mapper.notification("item/commandExecution/outputDelta", { ...TURN, itemId: "cmd-1", delta: "two\n" });
    expect([...first, ...second]).toEqual([
      { type: "tool_output_delta", tool_use_id: "cmd-1", delta: "one\n", ipc_version: expect.any(Number) },
      { type: "tool_output_delta", tool_use_id: "cmd-1", delta: "two\n", ipc_version: expect.any(Number) },
    ]);
  });

  test("the finished command's result carries the whole output", () => {
    const mapper = mapperInTurn();
    mapper.notification("item/started", { ...TURN, item: command("cmd-1") });
    mapper.notification("item/commandExecution/outputDelta", { ...TURN, itemId: "cmd-1", delta: "one\n" });
    const done = mapper.notification("item/completed", {
      ...TURN,
      item: command("cmd-1", { exitCode: 0, aggregatedOutput: "one\ntwo\n" }),
    });
    expect(ofType(done, "tool_result")).toMatchObject([{ tool_use_id: "cmd-1", output: "one\ntwo\n", is_error: false }]);
  });

  test("an empty delta is no frame", () => {
    const mapper = mapperInTurn();
    mapper.notification("item/started", { ...TURN, item: command("cmd-1") });
    expect(mapper.notification("item/commandExecution/outputDelta", { ...TURN, itemId: "cmd-1", delta: "" })).toEqual([]);
  });

  test("output for a command not yet named opens its block, and the command fills it in", () => {
    const mapper = mapperInTurn();
    const early = mapper.notification("item/commandExecution/outputDelta", { ...TURN, itemId: "cmd-9", delta: "x" });
    expect(early.map((f) => f.type)).toEqual(["content_block_start", "tool_use", "tool_output_delta"]);
    expect(ofType(early, "tool_use")[0]).toMatchObject({ tool_name: "Bash", tool_use_id: "cmd-9", input: { command: "" } });
    const named = mapper.notification("item/started", { ...TURN, item: command("cmd-9") });
    expect(named).toMatchObject([{ type: "tool_use", tool_use_id: "cmd-9", input: { command: "make check" } }]);
    expect(mapper.toolUsesFor("cmd-9")).toEqual([{ id: "cmd-9", name: "Bash", input: { command: "make check" } }]);
  });
});

describe("a recorded command that prints over several seconds", () => {
  const mapper = new CodexMapper();
  const frames: OutboundMessage[] = [];
  for (const { method, params } of recordedNotifications("stream-output")) {
    frames.push(...mapper.notification(method, params));
  }
  const bash = ofType(frames, "tool_use").find((use) => use.tool_name === "Bash")!;
  const deltas = ofType(frames, "tool_output_delta");
  const result = ofType(frames, "tool_result").find((r) => r.tool_use_id === bash.tool_use_id)!;

  test("streams its output onto its Bash tool use, between the tool use and its result", () => {
    expect(deltas.length).toBeGreaterThan(0);
    expect(deltas.every((delta) => delta.tool_use_id === bash.tool_use_id)).toBe(true);
    const first = frames.indexOf(deltas[0]!);
    const last = frames.indexOf(deltas[deltas.length - 1]!);
    expect(first).toBeGreaterThan(frames.indexOf(bash));
    expect(last).toBeLessThan(frames.indexOf(result));
  });

  test("ends on a result holding everything it streamed, and more", () => {
    // Codex does not stream what a command printed before its first delta,
    // so the stream is the end of the output and the result is all of it.
    const streamed = deltas.map((delta) => delta.delta).join("");
    expect(result.output.endsWith(streamed)).toBe(true);
    expect(result.output.length).toBeGreaterThanOrEqual(streamed.length);
  });
});

describe("the other streamed notifications", () => {
  test("a patch's own output is a delta on its tool use", () => {
    const mapper = mapperInTurn();
    mapper.notification("item/started", {
      ...TURN,
      item: { id: "fc-1", type: "fileChange", changes: [{ path: "a.txt", kind: { type: "update" }, diff: "@@ a" }] },
    });
    expect(mapper.notification("item/fileChange/outputDelta", { ...TURN, itemId: "fc-1", delta: "patched" })).toMatchObject([
      { type: "tool_output_delta", tool_use_id: "fc-1", delta: "patched" },
    ]);
  });

  test("an MCP tool call's progress is a line of its output", () => {
    const mapper = mapperInTurn();
    mapper.notification("item/started", { ...TURN, item: { id: "mcp-1", type: "mcpToolCall", server: "s", tool: "t" } });
    expect(mapper.notification("item/mcpToolCall/progress", { ...TURN, itemId: "mcp-1", message: "halfway" })).toMatchObject([
      { type: "tool_output_delta", tool_use_id: "mcp-1", delta: "halfway\n" },
    ]);
  });

  test("a plan's delta is output of the plan's tool use", () => {
    const mapper = mapperInTurn();
    const frames = mapper.notification("item/plan/delta", { ...TURN, itemId: "plan-1", delta: "1. Read" });
    expect(ofType(frames, "tool_use")[0]).toMatchObject({ tool_name: "plan", tool_use_id: "plan-1" });
    expect(ofType(frames, "tool_output_delta")).toMatchObject([{ tool_use_id: "plan-1", delta: "1. Read" }]);
  });

  test("a patch that changed tells each file again and opens a block for a new one", () => {
    const mapper = mapperInTurn();
    const opened = mapper.notification("item/started", {
      ...TURN,
      item: { id: "fc-1", type: "fileChange", changes: [{ path: "a.txt", kind: { type: "update" }, diff: "@@ a1" }] },
    });
    expect(ofType(opened, "content_block_start").map((f) => f.block_index)).toEqual([0]);
    const updated = mapper.notification("item/fileChange/patchUpdated", {
      ...TURN,
      itemId: "fc-1",
      changes: [
        { path: "a.txt", kind: { type: "update" }, diff: "@@ a2" },
        { path: "b.txt", kind: { type: "add" }, diff: "new" },
      ],
    });
    expect(updated.map((f) => f.type)).toEqual(["tool_use", "content_block_start", "tool_use"]);
    expect(ofType(updated, "tool_use")).toMatchObject([
      { tool_use_id: "fc-1", tool_name: "Edit", input: { file_path: "a.txt", diff: "@@ a2" } },
      { tool_use_id: "fc-1:1", tool_name: "Write", input: { file_path: "b.txt", content: "new" } },
    ]);
    expect(ofType(updated, "content_block_start")[0]).toMatchObject({ block_index: 1, tool_use_id: "fc-1:1" });
    // An approval that names the item is given the patch as it now stands.
    expect(mapper.toolUsesFor("fc-1").map((u) => [u.id, u.name])).toEqual([
      ["fc-1", "Edit"],
      ["fc-1:1", "Write"],
    ]);
    const done = mapper.notification("item/completed", {
      ...TURN,
      item: { id: "fc-1", type: "fileChange", status: "completed", changes: [] },
    });
    expect(ofType(done, "tool_result").map((f) => f.tool_use_id)).toEqual(["fc-1", "fc-1:1"]);
  });
});

describe("the journal of a tool use told twice", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "tug-codex-notifications-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("holds it as it was first told and as it now stands, and replays as one call", async () => {
    const path = join(dir, "session.jsonl");
    const journal = new CodexJournal({ path, sessionId: "session", cwd: "/work/project" });
    const mapper = mapperInTurn();
    journal.userTurn([{ type: "text", text: "patch it" }], "default", "sub-1");
    const feed = (method: string, params: object) => {
      for (const frame of mapper.notification(method, params)) journal.frame(frame);
    };
    feed("item/started", {
      ...TURN,
      item: { id: "fc-1", type: "fileChange", changes: [{ path: "a.txt", kind: { type: "update" }, diff: "@@ a1" }] },
    });
    feed("item/fileChange/patchUpdated", {
      ...TURN,
      itemId: "fc-1",
      changes: [{ path: "a.txt", kind: { type: "update" }, diff: "@@ a2" }],
    });
    // Told once more with nothing changed, it adds no record.
    feed("item/fileChange/patchUpdated", {
      ...TURN,
      itemId: "fc-1",
      changes: [{ path: "a.txt", kind: { type: "update" }, diff: "@@ a2" }],
    });
    feed("item/completed", {
      ...TURN,
      item: { id: "fc-1", type: "fileChange", status: "completed", changes: [] },
    });
    feed("turn/completed", { threadId: "th", turn: { id: "turn-1", status: "completed" } });
    journal.close();
    const uses = readFileSync(path, "utf8")
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line))
      .flatMap((record) => (Array.isArray(record.message?.content) ? record.message.content : []))
      .filter((block: { type?: string }) => block.type === "tool_use");
    // Each telling is on file as it arrived, the unchanged one once.
    expect(uses).toMatchObject([
      { id: "fc-1", input: { diff: "@@ a1" } },
      { id: "fc-1", input: { diff: "@@ a2" } },
    ]);
    // A reload draws one call, with its latest input.
    const replayed: OutboundMessage[] = [];
    for await (const frame of translateJsonlSession(
      { kind: "ok", jsonl: readFileSync(path, "utf8"), claudeSessionId: "session" },
      { disableYield: true, synthesizeDanglingTerminal: true },
    )) {
      replayed.push(frame);
    }
    const starts = replayed.filter((f) => f.type === "content_block_start" && f.kind === "tool_use");
    expect(starts).toHaveLength(1);
    expect(ofType(replayed, "tool_use").map((f) => [f.tool_use_id, f.input])).toEqual([
      ["fc-1", { file_path: "a.txt", diff: "@@ a1" }],
      ["fc-1", { file_path: "a.txt", diff: "@@ a2" }],
    ]);
    expect(ofType(replayed, "tool_result").map((f) => f.tool_use_id)).toEqual(["fc-1"]);
  });
});
