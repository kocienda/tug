// Replay batches are limited by encoded bytes as well as by frame count, and
// every batched frame, an arc's earlier stages included, goes through that one
// limit. A page discards a frame over 16 MB whole, so a batch with no byte
// limit is a restored transcript with a silent hole in it.
//
// Read on the raw lines written to stdout, because the grouping is what is
// under test and the shared capture helpers unwrap it.

import { ClaudeHome } from "../claude-home.ts";
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  REPLAY_BATCH_MAX_BYTES,
  REPLAY_BATCH_MAX_FRAMES,
  ReplayBatcher,
} from "../replay-batcher.ts";
import { type JsonlReadResult, SessionManager } from "../session.ts";
import type { OutboundMessage } from "../types.ts";
import { IPC_VERSION } from "../types.ts";
import { type CapturedLine as Line, captureLines, unwrapReplayBatches } from "./capture-ipc.ts";

const messagesOf = (lines: Line[]): OutboundMessage[] => lines.map((l) => l.message);

function framesIn(line: Line): number {
  return line.message.type === "replay_batch" ? line.message.frames.length : 1;
}

function result(id: number, output: string): OutboundMessage {
  return {
    type: "tool_result",
    tool_use_id: `tu-${id}`,
    output,
    is_error: false,
    ipc_version: IPC_VERSION,
  };
}

async function batched(frames: OutboundMessage[]): Promise<Line[]> {
  return captureLines(() => {
    const batcher = new ReplayBatcher();
    for (const frame of frames) batcher.push(frame);
    batcher.flush();
  });
}

describe("ReplayBatcher", () => {
  test("small frames are grouped by count, in order", async () => {
    const frames = Array.from({ length: 600 }, (_, i) => result(i, "ok"));
    const lines = await batched(frames);
    expect(lines.map(framesIn)).toEqual([
      REPLAY_BATCH_MAX_FRAMES,
      REPLAY_BATCH_MAX_FRAMES,
      600 - 2 * REPLAY_BATCH_MAX_FRAMES,
    ]);
    expect(unwrapReplayBatches(messagesOf(lines))).toEqual(frames);
  });

  test("large frames are grouped by bytes, well under the count", async () => {
    const image = "A".repeat(700_000);
    const frames = Array.from({ length: 40 }, (_, i) => result(i, image));
    const lines = await batched(frames);
    expect(Math.max(...lines.map((l) => l.bytes))).toBeLessThanOrEqual(REPLAY_BATCH_MAX_BYTES);
    // Five fit in 4 MB, so the limit still batches.
    expect(lines.map(framesIn)).toEqual(Array.from({ length: 8 }, () => 5));
    expect(unwrapReplayBatches(messagesOf(lines))).toEqual(frames);
  });

  test("text is measured in UTF-8 bytes, not characters", async () => {
    // Three bytes a character: 2.4 MB each, though two are 1.6 M characters.
    const frames = [0, 1, 2].map((i) => result(i, "漢".repeat(800_000)));
    const lines = await batched(frames);
    expect(lines.map(framesIn)).toEqual([1, 1, 1]);
    expect(messagesOf(lines)).toEqual(frames);
  });

  test("a frame over the limit travels alone, between its neighbours", async () => {
    const frames = [
      result(0, "before"),
      result(1, "also before"),
      result(2, "A".repeat(REPLAY_BATCH_MAX_BYTES + 1)),
      result(3, "after"),
      result(4, "also after"),
    ];
    const lines = await batched(frames);
    expect(lines.map(framesIn)).toEqual([2, 1, 2]);
    expect(unwrapReplayBatches(messagesOf(lines))).toEqual(frames);
  });
});

// ── The whole replay ────────────────────────────────────────────────────────

const ROOT = mkdtempSync(join(tmpdir(), "replay-batcher-"));
const PROJECT_DIR = join(ROOT, "proj");
const CLAUDE_HOME = ClaudeHome.at(join(ROOT, "claude-projects"));
mkdirSync(CLAUDE_HOME.projectDir(PROJECT_DIR), { recursive: true });

const ANCESTOR = "session-ancestor";
const TIP = "session-tip";

function turn(name: string, answer: string): string {
  return [
    { type: "user", message: { role: "user", content: [{ type: "text", text: name }] } },
    {
      type: "assistant",
      message: {
        id: `msg-${name}`,
        model: "claude-opus-4-8",
        stop_reason: "end_turn",
        content: [{ type: "text", text: answer }],
      },
    },
  ]
    .map((entry) => JSON.stringify(entry))
    .join("\n");
}

function manager(files: Record<string, string>): SessionManager {
  const jsonlReader = async (path: string): Promise<JsonlReadResult> => {
    for (const [id, jsonl] of Object.entries(files)) {
      if (path.includes(id)) return { kind: "ok", jsonl };
    }
    return { kind: "missing", message: `no JSONL for ${path}` };
  };
  return new SessionManager(PROJECT_DIR, TIP, "resume", undefined, {
    claudeHome: CLAUDE_HOME,
    jsonlReader,
  });
}

/** The first characters of every settled answer, in the order they arrive. */
function answers(lines: Line[]): string[] {
  return unwrapReplayBatches(messagesOf(lines)).flatMap((f) =>
    f.type === "assistant_text" && !f.is_partial ? [f.text.slice(0, 12)] : [],
  );
}

describe("runReplay", () => {
  test("an arc's earlier stage of thousands of events arrives in limited batches", async () => {
    const names = Array.from({ length: 1500 }, (_, i) => `a${String(i).padStart(5, "0")}`);
    const lines = await captureLines(() =>
      manager({
        [ANCESTOR]: names.map((n) => turn(n, `${n} ${"x".repeat(9_000)}`)).join("\n"),
        [TIP]: turn("tip", "tip answer"),
      }).runReplay(undefined, [
        { sessionId: ANCESTOR },
        { sessionId: TIP, stage: "implement", model: "opus", arc: "foo" },
      ]),
    );

    expect(Math.max(...lines.map((l) => l.bytes))).toBeLessThanOrEqual(REPLAY_BATCH_MAX_BYTES);
    expect(Math.max(...lines.map(framesIn))).toBeLessThanOrEqual(REPLAY_BATCH_MAX_FRAMES);
    expect(unwrapReplayBatches(messagesOf(lines)).length).toBeGreaterThan(3000);

    // Nothing lost and nothing moved, the divider standing between the two.
    expect(answers(lines).map((a) => a.split(" ")[0])).toEqual([...names, "tip"]);
    const order = unwrapReplayBatches(messagesOf(lines));
    const at = (test: (f: OutboundMessage) => boolean): number => order.findIndex(test);
    const divider = at((f) => f.type === "replay_stage");
    expect(divider).toBeGreaterThan(
      at((f) => f.type === "assistant_text" && f.text.startsWith(names.at(-1)!)),
    );
    expect(divider).toBeLessThan(
      at((f) => f.type === "assistant_text" && f.text === "tip answer"),
    );
  });

  test("brackets and metadata stay outside batches, and the bracket closes once", async () => {
    const names = Array.from({ length: 12 }, (_, i) => `t${String(i).padStart(2, "0")}`);
    const lines = await captureLines(() =>
      manager({
        [TIP]: names.map((n) => turn(n, `${n} ${"y".repeat(900_000)}`)).join("\n"),
      }).runReplay(),
    );

    expect(Math.max(...lines.map((l) => l.bytes))).toBeLessThanOrEqual(REPLAY_BATCH_MAX_BYTES);
    expect(answers(lines).map((a) => a.split(" ")[0])).toEqual(names);

    const alone = lines.map((l) => l.message.type);
    expect(alone.filter((t) => t === "replay_started")).toHaveLength(1);
    expect(alone.filter((t) => t === "replay_complete")).toHaveLength(1);
    expect(alone[0]).toBe("replay_started");
    expect(alone.at(-1)).toBe("replay_complete");
    expect(alone).toContain("system_metadata");
    const inside = lines.flatMap((l) =>
      l.message.type === "replay_batch" ? l.message.frames.map((f) => f.type) : [],
    );
    for (const type of ["replay_started", "replay_complete", "system_metadata"] as const) {
      expect(inside).not.toContain(type);
    }
  });
});
