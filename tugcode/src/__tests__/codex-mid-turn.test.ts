// A message sent while a Codex turn is in flight.
//
// The deck discourages one and cannot prevent it: a second card on the line,
// a reconnect, or a queue the user filled on purpose all send a message into
// a running turn. The engine is the writer, so it is the one that must not
// replace the turn. It holds the message, as a Claude session does, and
// reports where the message went with the same frames.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { LIVE_OUTPUT_CAP, type OutboundMessage } from "@tugproto/outbound";

import { translateJsonlSession } from "../replay.ts";
import { ScriptedTransport, openedEngine, settle } from "./codex-fixture.ts";

type Loose = Record<string, any>;

const FIRST = "11111111-1111-4111-8111-111111111111";
const SECOND = "22222222-2222-4222-8222-222222222222";
const THIRD = "33333333-3333-4333-8333-333333333333";

const message = (text: string, submission_id?: string) => ({
  type: "user_message" as const,
  content: [{ type: "text" as const, text }],
  ...(submission_id !== undefined ? { submission_id } : {}),
});

const lifecycle = (frames: OutboundMessage[]) =>
  frames
    .filter((f) => f.type === "command_lifecycle")
    .map((f) => `${(f as Loose).submissionId} ${(f as Loose).state}`);

const textOf = (request: Loose) => request.params.input.map((part: Loose) => part.text).join("");

/** An engine with one turn running, named `turn-1`. */
async function running(transport = new ScriptedTransport()) {
  const opened = await openedEngine({ transport });
  opened.frames.length = 0;
  opened.engine.submitUserMessage(message("first", FIRST));
  await settle();
  transport.push("turn/started", { turn: { id: "turn-1" } });
  return opened;
}

describe("a message sent after Codex reports on a finished turn", () => {
  test("opens a turn of its own, as Codex reports when a resumed thread is about to run", async () => {
    const transport = new ScriptedTransport();
    const { engine, frames } = await openedEngine({ transport });
    frames.length = 0;
    // The thread's last turn, reported again with no turn running.
    transport.push("thread/tokenUsage/updated", {
      turnId: "turn-before-the-restart",
      tokenUsage: { last: { inputTokens: 10, outputTokens: 2 }, modelContextWindow: 258_400 },
    });
    await settle();
    expect(frames.filter((f) => f.type === "streaming_usage")).toEqual([]);

    expect(engine.submitUserMessage(message("carry on", FIRST))).toBe("taken");
    await settle();
    expect(transport.requests("turn/start")).toHaveLength(1);
    expect(transport.requests("turn/steer")).toHaveLength(0);
    expect(lifecycle(frames)).not.toContain(`${FIRST} queued`);
  });
});

describe("a compaction Codex begins by itself in the middle of a turn", () => {
  const item = { id: "compact-1", type: "contextCompaction" };
  const said = (frames: OutboundMessage[]) =>
    frames.flatMap((f) => (f.type === "compaction_status" ? [f.active] : []));

  test("is said when it starts and when it ends", async () => {
    const { transport, frames } = await running();
    transport.push("item/started", { turnId: "turn-1", item });
    await settle();
    expect(said(frames)).toEqual([true]);
    expect(frames.some((f) => f.type === "compact_boundary")).toBe(false);

    transport.push("item/completed", { turnId: "turn-1", item });
    await settle();
    expect(said(frames)).toEqual([true, false]);
    expect(frames.find((f) => f.type === "compact_boundary")).toMatchObject({ trigger: "auto" });
  });

  test("is told to a card that connects while it runs, and reads as over to one that connects after", async () => {
    const { engine, transport, frames } = await running();
    transport.push("item/started", { turnId: "turn-1", item });
    await settle();
    frames.length = 0;
    engine.requestInflight();
    expect(said(frames).at(-1)).toBe(true);

    transport.push("item/completed", { turnId: "turn-1", item });
    await settle();
    frames.length = 0;
    engine.requestInflight();
    expect(said(frames).at(-1)).toBe(false);
  });
});

describe("a message sent while a turn runs", () => {
  test("is steered into the running turn, which is never started again", async () => {
    const { engine, transport, frames } = await running();
    expect(engine.submitUserMessage(message("second", SECOND))).toBe("taken");
    await settle();

    expect(transport.requests("turn/start")).toHaveLength(1);
    const steers = transport.requests("turn/steer");
    expect(steers).toHaveLength(1);
    expect(steers[0].params.expectedTurnId).toBe("turn-1");
    expect(steers[0].params.clientUserMessageId).toBe(SECOND);
    expect(textOf(steers[0])).toBe("second");
    expect(lifecycle(frames)).toEqual([`${SECOND} queued`, `${SECOND} started`]);
    expect(frames.some((f) => f.type === "follow_on_started")).toBe(false);
  });

  test("leaves the running turn's own prompt as what a connecting card is shown", async () => {
    const { engine, frames } = await running();
    engine.submitUserMessage(message("second", SECOND));
    await settle();
    frames.length = 0;
    engine.requestInflight();
    const shown = frames.filter((f) => f.type === "add_user_message") as Loose[];
    expect(shown).toHaveLength(1);
    expect(shown[0]!.submissionId).toBe(FIRST);
  });

  test("shows a connecting card a running command's output so far as one frame, and none once it has ended", async () => {
    const { engine, transport, frames } = await running();
    const item = { id: "cmd-1", type: "commandExecution", command: "make check", commandActions: [] };
    transport.push("item/started", { turnId: "turn-1", item });
    transport.push("item/commandExecution/outputDelta", { turnId: "turn-1", itemId: "cmd-1", delta: "one\n" });
    transport.push("item/commandExecution/outputDelta", { turnId: "turn-1", itemId: "cmd-1", delta: "two\n" });
    await settle();
    expect(frames.filter((f) => f.type === "tool_output_delta")).toHaveLength(2);

    frames.length = 0;
    engine.requestInflight();
    expect(frames.filter((f) => f.type === "tool_output_delta")).toMatchObject([
      { tool_use_id: "cmd-1", delta: "one\ntwo\n" },
    ]);

    transport.push("item/completed", {
      turnId: "turn-1",
      item: { ...item, exitCode: 0, aggregatedOutput: "one\ntwo\n" },
    });
    await settle();
    frames.length = 0;
    engine.requestInflight();
    expect(frames.some((f) => f.type === "tool_output_delta")).toBe(false);
    expect(frames.filter((f) => f.type === "tool_result")).toMatchObject([{ tool_use_id: "cmd-1", output: "one\ntwo\n" }]);
  });

  test("keeps no more of a running command's output than a card draws, the newest", async () => {
    const { engine, transport, frames } = await running();
    const item = { id: "cmd-1", type: "commandExecution", command: "yes", commandActions: [] };
    transport.push("item/started", { turnId: "turn-1", item });
    for (const delta of ["a".repeat(LIVE_OUTPUT_CAP + 5), "b".repeat(10)]) {
      transport.push("item/commandExecution/outputDelta", { turnId: "turn-1", itemId: "cmd-1", delta });
    }
    frames.length = 0;
    engine.requestInflight();
    const [held] = frames.filter((f) => f.type === "tool_output_delta") as Loose[];
    expect(held!.delta).toHaveLength(LIVE_OUTPUT_CAP);
    expect(held!.delta.endsWith("ab" + "b".repeat(9))).toBe(true);
  });

  test("runs as its own turn when the last one ended and Codex is still reporting on it", async () => {
    const { engine, transport, frames } = await running();
    const item = { id: "cmd-1", type: "commandExecution", command: "x", commandActions: [] };
    transport.push("item/started", { turnId: "turn-1", item });
    transport.push("turn/completed", { turn: { id: "turn-1", status: "interrupted" } });
    frames.length = 0;
    transport.push("item/commandExecution/outputDelta", { turnId: "turn-1", itemId: "cmd-1", delta: "late\n" });
    transport.push("item/completed", { turnId: "turn-1", item: { ...item, exitCode: 137, aggregatedOutput: "" } });
    expect(frames).toEqual([]);
    engine.submitUserMessage(message("second", SECOND));
    // The old turn's end, told twice, is not the new turn's.
    transport.push("turn/completed", { turn: { id: "turn-1", status: "interrupted" } });
    engine.submitUserMessage(message("third", THIRD));
    await settle();
    expect(transport.requests("turn/start").map(textOf)).toEqual(["first", "second"]);
  });

  test("is a compaction when it is /compact: never steered, and run when the turn ends, in its order", async () => {
    const { engine, transport, frames } = await running();
    engine.submitUserMessage(message("/compact keep the names", SECOND));
    engine.submitUserMessage(message("third", THIRD));
    await settle();
    expect(transport.requests("turn/steer")).toHaveLength(0);
    expect(lifecycle(frames)).toEqual([`${SECOND} queued`, `${THIRD} queued`]);

    transport.push("turn/completed", { turn: { id: "turn-1", status: "completed" } });
    await settle();
    expect(transport.requests("thread/compact/start")).toHaveLength(1);
    expect(transport.requests("turn/start").map(textOf)).toEqual(["first"]);

    // A compaction takes no message, so the next waits for it to end.
    transport.refuse.add("turn/steer");
    transport.push("turn/started", { turn: { id: "turn-2" } });
    await settle();
    transport.push("turn/completed", { turn: { id: "turn-2", status: "completed" } });
    await settle();
    expect(transport.requests("turn/start").map(textOf)).toEqual(["first", "third"]);
  });

  test("waits for the turn's name when it arrives before Codex has given one", async () => {
    const transport = new ScriptedTransport();
    const { engine, frames } = await openedEngine({ transport });
    frames.length = 0;
    engine.submitUserMessage(message("first", FIRST));
    engine.submitUserMessage(message("second", SECOND));
    await settle();
    expect(transport.requests("turn/start")).toHaveLength(1);
    expect(transport.requests("turn/steer")).toHaveLength(0);
    expect(lifecycle(frames)).toEqual([`${SECOND} queued`]);

    transport.push("turn/started", { turn: { id: "turn-1" } });
    await settle();
    expect(transport.requests("turn/steer")).toHaveLength(1);
    expect(transport.requests("turn/steer")[0].params.expectedTurnId).toBe("turn-1");
    expect(lifecycle(frames)).toEqual([`${SECOND} queued`, `${SECOND} started`]);
  });

  test("with no submission id of its own is still held, under an id minted for it", async () => {
    const { engine, transport, frames } = await running();
    engine.submitUserMessage(message("second"));
    await settle();
    expect(transport.requests("turn/start")).toHaveLength(1);
    const states = lifecycle(frames);
    expect(states).toHaveLength(2);
    expect(states[0]!.endsWith(" queued")).toBe(true);
    expect(states[1]!.endsWith(" started")).toBe(true);
  });
});

describe("a message Codex does not take into the running turn", () => {
  test("opens a turn of its own when that one ends, announced before its frames", async () => {
    const transport = new ScriptedTransport();
    transport.refuse.add("turn/steer");
    const { engine, frames } = await running(transport);
    engine.submitUserMessage(message("second", SECOND));
    await settle();
    expect(transport.requests("turn/start")).toHaveLength(1);
    expect(lifecycle(frames)).toEqual([`${SECOND} queued`]);
    expect(frames.some((f) => f.type === "error")).toBe(false);

    transport.push("turn/completed", { turn: { id: "turn-1", status: "completed" } });
    await settle();
    const starts = transport.requests("turn/start");
    expect(starts).toHaveLength(2);
    expect(textOf(starts[1])).toBe("second");

    const order = frames.map((f) => f.type);
    const ended = order.indexOf("turn_complete");
    const started = frames.findIndex((f) => f.type === "command_lifecycle" && (f as Loose).state === "started");
    const followOn = order.indexOf("follow_on_started");
    expect(ended).toBeGreaterThanOrEqual(0);
    expect(started).toBeGreaterThan(ended);
    expect(followOn).toBe(started + 1);
    const announced = frames[followOn] as Loose;
    expect(announced.submissionId).toBe(SECOND);
    expect(announced.content).toEqual([{ type: "text", text: "second" }]);
  });

  test("keeps its place: the held messages run one turn at a time, oldest first", async () => {
    const transport = new ScriptedTransport();
    transport.refuse.add("turn/steer");
    const { engine } = await running(transport);
    engine.submitUserMessage(message("second", SECOND));
    engine.submitUserMessage(message("third", THIRD));
    await settle();

    transport.push("turn/completed", { turn: { id: "turn-1", status: "completed" } });
    await settle();
    expect(transport.requests("turn/start").map(textOf)).toEqual(["first", "second"]);

    transport.push("turn/started", { turn: { id: "turn-2" } });
    await settle();
    transport.push("turn/completed", { turn: { id: "turn-2", status: "completed" } });
    await settle();
    expect(transport.requests("turn/start").map(textOf)).toEqual(["first", "second", "third"]);
  });

  test("is not overtaken by a message that arrives as the turn ends", async () => {
    const transport = new ScriptedTransport();
    transport.refuse.add("turn/steer");
    const { engine } = await running(transport);
    engine.submitUserMessage(message("second", SECOND));
    await settle();
    transport.push("turn/completed", { turn: { id: "turn-1", status: "completed" } });
    // The follow-on is asked for and not yet named.
    engine.submitUserMessage(message("third", THIRD));
    await settle();
    expect(transport.requests("turn/start").map(textOf)).toEqual(["first", "second"]);
  });

  test("runs after a turn Codex refused, rather than waiting on nothing", async () => {
    const transport = new ScriptedTransport();
    transport.refuse.add("turn/start");
    const { engine, frames } = await openedEngine({ transport });
    frames.length = 0;
    engine.submitUserMessage(message("first", FIRST));
    engine.submitUserMessage(message("second", SECOND));
    await settle();
    await settle();
    expect(transport.requests("turn/start").map(textOf)).toEqual(["first", "second"]);
    expect(lifecycle(frames)).toEqual([`${SECOND} queued`, `${SECOND} started`]);
  });
});

describe("a held message", () => {
  test("is withdrawn while it waits, and then never runs", async () => {
    const transport = new ScriptedTransport();
    const { engine, frames } = await openedEngine({ transport });
    frames.length = 0;
    engine.submitUserMessage(message("first", FIRST));
    engine.submitUserMessage(message("second", SECOND));
    engine.handleCancelAsyncMessage(SECOND);
    expect(lifecycle(frames)).toEqual([`${SECOND} queued`, `${SECOND} cancelled`]);

    await settle();
    transport.push("turn/started", { turn: { id: "turn-1" } });
    transport.push("turn/completed", { turn: { id: "turn-1", status: "completed" } });
    await settle();
    expect(transport.requests("turn/steer")).toHaveLength(0);
    expect(transport.requests("turn/start")).toHaveLength(1);
  });

  test("is not withdrawn once Codex has been asked to take it", async () => {
    const { engine, frames } = await running();
    engine.submitUserMessage(message("second", SECOND));
    engine.handleCancelAsyncMessage(SECOND);
    await settle();
    expect(lifecycle(frames)).toEqual([`${SECOND} queued`, `${SECOND} started`]);
  });

  test("is reported discarded when Codex goes away", async () => {
    const transport = new ScriptedTransport();
    transport.refuse.add("turn/steer");
    const { engine, frames } = await running(transport);
    engine.submitUserMessage(message("second", SECOND));
    await settle();
    transport.onClose();
    expect(lifecycle(frames)).toEqual([`${SECOND} queued`, `${SECOND} discarded`]);
    expect(engine.submitUserMessage(message("third", THIRD))).toBe("exhausted");
  });
});

describe("the journal", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "tug-codex-mid-turn-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("records a steered message inside the turn it joined, and replay opens no turn for it", async () => {
    const path = join(dir, "journal.jsonl");
    const transport = new ScriptedTransport();
    const { engine } = await openedEngine({ transport, journalPath: path });
    engine.submitUserMessage(message("first", FIRST));
    await settle();
    transport.push("turn/started", { turn: { id: "turn-1" } });
    engine.submitUserMessage(message("second", SECOND));
    await settle();
    transport.push("turn/completed", { turn: { id: "turn-1", status: "completed" } });

    const text = readFileSync(path, "utf8");
    const records = text
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as Loose);
    expect(records.filter((r) => r.type === "user" && r.uuid !== undefined).map((r) => r.uuid)).toEqual([FIRST]);
    const steered = records.filter((r) => r.type === "attachment");
    expect(steered).toHaveLength(1);
    expect(steered[0]!.attachment.source_uuid).toBe(SECOND);

    const replayed: Loose[] = [];
    for await (const frame of translateJsonlSession(
      { kind: "ok", jsonl: text, claudeSessionId: "tug-session-1" },
      { disableYield: true, synthesizeDanglingTerminal: true },
    )) {
      if (frame.type === "add_user_message") replayed.push(frame);
    }
    expect(replayed.map((f) => f.content[0].text)).toEqual(["first", "second"]);
    expect(replayed[1]!.submissionId).toBe(SECOND);
    expect(replayed[1]!.promptUuid).toBeUndefined();
  });
});
