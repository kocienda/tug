// One event too large for the wire keeps its place, its type and its ids, and
// loses only its bulk. Every shortened event is also run through the page's own
// decoder, because one the page drops as malformed is as lost as one it drops
// as too large.

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DecodeError } from "@tugproto/decode";
import { decodeTagged } from "@tugproto/outbound-decoders";

import { ClaudeHome } from "../claude-home.ts";
import { MAX_EVENT_BYTES } from "../fit-event.ts";
import { encodeMessage, writeLine } from "../ipc.ts";
import { ActiveTurn, SessionManager } from "../session.ts";
import type { OutboundMessage } from "../types.ts";
import { IPC_VERSION } from "../types.ts";
import { type CapturedLine, captureLines, unwrapReplayBatches } from "./capture-ipc.ts";

const MB = 1024 * 1024;
const TWENTY_MB = "x".repeat(20 * MB);
const NOTICE = "[Too large to show: 20.0 MB]";

/** Encode `msg`, and hold the result to the limit and to the page's decoder. */
function sent(msg: OutboundMessage): Record<string, unknown> {
  const json = encodeMessage(msg);
  expect(Buffer.byteLength(json, "utf8")).toBeLessThanOrEqual(MAX_EVENT_BYTES);
  const frame = JSON.parse(json) as Record<string, unknown>;
  expect(decodeTagged(frame)).not.toBeInstanceOf(DecodeError);
  return frame;
}

function toolResult(output: string): OutboundMessage {
  return {
    type: "tool_result",
    tool_use_id: "tu-1",
    output,
    is_error: false,
    timestamp: 7,
    ipc_version: IPC_VERSION,
  };
}

describe("fitEvent", () => {
  test("an event within the limit is sent as it is, to the byte", () => {
    const room = MAX_EVENT_BYTES - Buffer.byteLength(JSON.stringify(toolResult("")));
    const atLimit = toolResult("x".repeat(room));
    expect(encodeMessage(atLimit) === JSON.stringify(atLimit)).toBe(true);
    expect(sent(toolResult("x".repeat(room + 1))).output).toBe("[Too large to show: 15.0 MB]");
  });

  test("the limit is in bytes, not characters", () => {
    // Six million characters, eighteen million bytes.
    expect(sent(toolResult("漢".repeat(6_000_000))).output).toBe("[Too large to show: 17.2 MB]");
  });

  test("a result keeps everything but its output", () => {
    expect(sent(toolResult(TWENTY_MB))).toEqual({
      type: "tool_result",
      tool_use_id: "tu-1",
      output: NOTICE,
      is_error: false,
      timestamp: 7,
      ipc_version: IPC_VERSION,
    });
  });

  test("a structured result loses the large part and keeps the rest", () => {
    const msg: OutboundMessage = {
      type: "tool_use_structured",
      tool_use_id: "tu-1",
      tool_name: "Read",
      structured_result: {
        type: "text",
        file: { filePath: "/p/big.txt", content: TWENTY_MB, numLines: 3 },
        note: "n".repeat(10_000),
      },
      ipc_version: IPC_VERSION,
    };
    expect(sent(msg).structured_result).toEqual({
      type: "text",
      file: { filePath: "/p/big.txt", content: NOTICE, numLines: 3 },
      note: "n".repeat(10_000),
    });
    // The caller's event is not the one shortened.
    const held = msg.type === "tool_use_structured" ? msg.structured_result : "";
    expect((held as { file: { content: string } }).file.content.length).toBe(20 * MB);
  });

  test("a structured result of many small pieces becomes the notice", () => {
    const lines = Array.from({ length: 400_000 }, (_, i) => `${i} ${"y".repeat(50)}`);
    const frame = sent({
      type: "tool_use_structured",
      tool_use_id: "tu-1",
      tool_name: "Grep",
      structured_result: { lines },
      ipc_version: IPC_VERSION,
    });
    expect(frame.tool_use_id).toBe("tu-1");
    expect(frame.structured_result).toMatch(/^\[Too large to show: [\d.]+ MB\]$/);
  });

  test("a call keeps its name and its path", () => {
    const frame = sent({
      type: "tool_use",
      msg_id: "m-1",
      seq: 0,
      tool_name: "Write",
      tool_use_id: "tu-1",
      input: { file_path: "/p/big.txt", content: TWENTY_MB },
      ipc_version: IPC_VERSION,
    });
    expect(frame.input).toEqual({ file_path: "/p/big.txt", content: NOTICE });
    expect(frame.tool_name).toBe("Write");
  });

  test("a call whose input is many small pieces keeps its path", () => {
    const edits = Array.from({ length: 300_000 }, (_, i) => ({ old: `${i}`, new: "z".repeat(50) }));
    const input = sent({
      type: "tool_use",
      msg_id: "m-1",
      seq: 0,
      tool_name: "MultiEdit",
      tool_use_id: "tu-1",
      input: { file_path: "/p/a.ts", edits },
      ipc_version: IPC_VERSION,
    }).input as Record<string, unknown>;
    expect(input.file_path).toBe("/p/a.ts");
    expect(input.edits).toMatch(/^\[Too large to show/);
  });

  test("an image in a prompt becomes text, never a broken image", () => {
    const image = (data: string) =>
      ({ type: "image", source: { type: "base64", media_type: "image/png", data } }) as const;
    const small = image("A".repeat(8_000));
    const frame = sent({
      type: "add_user_message",
      content: [{ type: "text", text: "look at this" }, image(TWENTY_MB), small],
      ipc_version: IPC_VERSION,
    });
    expect(frame.content).toEqual([
      { type: "text", text: "look at this" },
      { type: "text", text: NOTICE },
      small,
    ]);
  });
});

// ── A whole turn ────────────────────────────────────────────────────────────

const CALL = "tu-big";
const TOOL_CALL = {
  type: "assistant",
  message: {
    id: "msg-1",
    role: "assistant",
    model: "claude-opus-4-8",
    stop_reason: "tool_use",
    content: [{ type: "tool_use", id: CALL, name: "Bash", input: { command: "cat big" } }],
  },
};
const BIG_RESULT = {
  type: "user",
  message: {
    role: "user",
    content: [{ type: "tool_result", tool_use_id: CALL, content: TWENTY_MB }],
  },
};
const STRUCTURED = { stdout: TWENTY_MB, stderr: "" };
const ANSWER = {
  type: "assistant",
  message: {
    id: "msg-2",
    role: "assistant",
    model: "claude-opus-4-8",
    stop_reason: "end_turn",
    content: [{ type: "text", text: "It is a big file." }],
  },
};

/** The call, its shortened result in both forms, and the turn's one end. */
function expectWholeTurn(lines: CapturedLine[]): void {
  expect(Math.max(...lines.map((l) => l.bytes))).toBeLessThanOrEqual(MAX_EVENT_BYTES);
  const frames = unwrapReplayBatches(lines.map((l) => l.message));
  const only = (type: OutboundMessage["type"]): number => {
    expect(frames.filter((f) => f.type === type)).toHaveLength(1);
    return frames.findIndex((f) => f.type === type);
  };
  const call = only("tool_use");
  const result = only("tool_result");
  const structured = only("tool_use_structured");
  const end = only("turn_complete");
  expect(frames[call]).toMatchObject({ tool_use_id: CALL });
  expect(frames[result]).toMatchObject({ tool_use_id: CALL, output: NOTICE, is_error: false });
  expect(frames[structured]).toMatchObject({
    tool_use_id: CALL,
    structured_result: { stdout: NOTICE, stderr: "" },
  });
  expect(frames[end]).toMatchObject({ result: "success" });
  expect(call).toBeLessThan(result);
  expect(result).toBeLessThan(end);
}

describe("a turn holding a 20 MB tool result", () => {
  test("completes when it is replayed", async () => {
    const root = mkdtempSync(join(tmpdir(), "fit-event-"));
    const project = join(root, "proj");
    const claudeHome = ClaudeHome.at(join(root, "claude-projects"));
    mkdirSync(claudeHome.projectDir(project), { recursive: true });
    const jsonl = [
      { type: "user", message: { role: "user", content: [{ type: "text", text: "read it" }] } },
      TOOL_CALL,
      { ...BIG_RESULT, toolUseResult: STRUCTURED },
      ANSWER,
    ]
      .map((entry) => JSON.stringify(entry))
      .join("\n");
    const manager = new SessionManager(project, "session-fit", "resume", undefined, {
      claudeHome,
      jsonlReader: async () => ({ kind: "ok", jsonl }),
    });
    expectWholeTurn(await captureLines(() => manager.runReplay()));
  });

  test("completes when it is live", async () => {
    const manager = new SessionManager(join(tmpdir(), "fit-event-live"), crypto.randomUUID());
    const inner = manager as unknown as {
      activeTurn: ActiveTurn | null;
      handleClaudeLine(line: string): void;
    };
    inner.activeTurn = new ActiveTurn(0, []);
    expectWholeTurn(
      await captureLines(() => {
        for (const event of [
          TOOL_CALL,
          { ...BIG_RESULT, tool_use_result: STRUCTURED },
          ANSWER,
          { type: "result", subtype: "success", result: "", is_error: false },
        ]) {
          inner.handleClaudeLine(JSON.stringify(event));
        }
      }),
    );
  });

  test("what follows an oversized event arrives", async () => {
    const lines = await captureLines(() => {
      writeLine(toolResult(TWENTY_MB));
      writeLine(toolResult("next"));
    });
    expect(lines.map((l) => (l.message.type === "tool_result" ? l.message.output : ""))).toEqual([
      NOTICE,
      "next",
    ]);
  });
});
