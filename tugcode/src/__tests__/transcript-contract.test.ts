// The transcript contract, read by replay.
//
// `tuglaws/transcript-contract.md` states the record shape every reader of a
// session's history takes, and the fixture beside this test holds that shape
// and nothing more: written by hand rather than by Claude Code, with message
// ids and a model name no Claude transcript carries. Replay is the reader that
// paints the transcript, so it is the one a second engine's history depends on
// most. Each Rust reader has the same fixture under its own test.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import {
  jsonlHoldsMsgId,
  segmentJsonlOrigins,
  translateJsonlSession,
} from "../replay.ts";
import type { ReplayTelemetry } from "../replay.ts";
import type { OutboundMessage } from "../types.ts";

const SESSION = "11111111-2222-4333-8444-555555555555";
const FIXTURE = join(
  import.meta.dir,
  "fixtures",
  "transcript-contract",
  `${SESSION}.jsonl`,
);

async function replay(): Promise<{
  frames: OutboundMessage[];
  unknown: unknown[];
  malformed: unknown[];
}> {
  const jsonl = await Bun.file(FIXTURE).text();
  const unknown: unknown[] = [];
  const malformed: unknown[] = [];
  const telemetry: ReplayTelemetry = {
    unknownShape: (detail) => unknown.push(detail),
    malformedLine: (detail) => malformed.push(detail),
  };
  const frames: OutboundMessage[] = [];
  for await (const frame of translateJsonlSession(
    { kind: "ok", jsonl, claudeSessionId: SESSION },
    {
      telemetry,
      disableYield: true,
      synthesizeDanglingTerminal: true,
      window: { lastTurns: 10 },
    },
  )) {
    frames.push(frame);
  }
  return { frames, unknown, malformed };
}

type Loose = Record<string, unknown>;

describe("a transcript holding only the contract's fields", () => {
  test("replays to the frames a Claude transcript of the same turns would", async () => {
    const { frames, unknown, malformed } = await replay();
    expect(unknown).toEqual([]);
    expect(malformed).toEqual([]);
    expect(frames.map((f) => f.type)).toEqual([
      "replay_started",
      "add_user_message",
      "system_metadata",
      "content_block_start",
      "thinking_text",
      "content_block_start",
      "assistant_text",
      "content_block_start",
      "tool_use",
      "tool_result",
      "tool_use_structured",
      "content_block_start",
      "assistant_text",
      "turn_complete",
      "add_user_message",
      "content_block_start",
      "assistant_text",
      "turn_complete",
      "replay_complete",
    ]);
  });

  test("carries the model, the submission ids, and a closed turn per stop_reason", async () => {
    const { frames } = await replay();
    const meta = frames.find((f) => f.type === "system_metadata") as unknown as Loose;
    expect(meta.model).toBe("gpt-6.2-sol");

    const submissions = frames
      .filter((f) => f.type === "add_user_message")
      .map((f) => (f as unknown as Loose).submissionId);
    expect(submissions).toEqual([
      "00000000-0000-4000-8000-000000000001",
      "00000000-0000-4000-8000-000000000005",
    ]);

    const tool = frames.find((f) => f.type === "tool_use") as unknown as Loose;
    expect(tool.tool_name).toBe("Bash");
    expect(tool.tool_use_id).toBe("call_1");

    const terminals = frames
      .filter((f) => f.type === "turn_complete")
      .map((f) => ({ msg_id: (f as unknown as Loose).msg_id, result: (f as unknown as Loose).result }));
    expect(terminals).toEqual([
      { msg_id: "resp_a2", result: "success" },
      { msg_id: "resp_a3", result: "success" },
    ]);

    const done = frames.at(-1) as unknown as Loose;
    expect(done.count).toBe(2);
    expect(done.totalTurns).toBe(2);
  });

  test("segments into two user turns and holds its last message id", async () => {
    const jsonl = await Bun.file(FIXTURE).text();
    const origins = segmentJsonlOrigins(jsonl);
    expect(origins.length).toBe(2);
    expect(jsonlHoldsMsgId(jsonl, "resp_a3")).toBe(true);
    expect(jsonlHoldsMsgId(jsonl, "resp_a9")).toBe(false);
  });
});
