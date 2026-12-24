// Shared capture-helper support for session-level stdout tests.
//
// The cold-replay emitter ships committed-turn content as `replay_batch`
// transport envelopes (one wire line carrying many frames). Session-level
// tests assert on individual replay frames, so a capture helper must
// expand those envelopes back into their inner frames — exactly as the
// browser does at its ingest boundary. This is the one place that unwrap
// lives; the per-file capture helpers run their parsed output through it.

import { drainPendingWrites } from "../ipc.ts";
import type { OutboundMessage } from "../types.ts";

/** One line written to stdout: its size in UTF-8 bytes and its message. */
export interface CapturedLine {
  bytes: number;
  message: OutboundMessage;
}

/**
 * Every IPC line `fn` writes, as the wire carries it: batches still whole, and
 * each line with its size. For a test of what a line holds or weighs.
 */
export async function captureLines(fn: () => void | Promise<void>): Promise<CapturedLine[]> {
  const lines: CapturedLine[] = [];
  const originalWrite = Bun.write;
  (Bun as unknown as { write: unknown }).write = (dest: unknown, data: unknown) => {
    if (dest === Bun.stdout && typeof data === "string") {
      const json = data.trimEnd();
      lines.push({
        bytes: Buffer.byteLength(json, "utf8"),
        message: JSON.parse(json) as OutboundMessage,
      });
    }
    return Promise.resolve(0);
  };
  try {
    await fn();
    await drainPendingWrites();
  } finally {
    (Bun as unknown as { write: typeof Bun.write }).write = originalWrite;
  }
  return lines;
}

/**
 * Expand any `replay_batch` envelopes in a captured IPC stream into their
 * inner frames. Non-batch frames pass through unchanged, so this is
 * identity on streams that contain no batches.
 */
export function unwrapReplayBatches(
  msgs: OutboundMessage[],
): OutboundMessage[] {
  const out: OutboundMessage[] = [];
  for (const m of msgs) {
    if (m.type === "replay_batch") {
      out.push(...m.frames);
    } else {
      out.push(m);
    }
  }
  return out;
}
