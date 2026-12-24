// Group a replay's frames into wire lines the page will accept.
//
// The cost of a cold replay is per wire line, not per frame, so frames travel
// several to a `replay_batch`. A page discards any frame over 16 MB, so a
// batch is limited by its encoded bytes as well as by how many frames it
// carries.

import type { OutboundMessage } from "./types.ts";
import { IPC_VERSION } from "./types.ts";
import { encodeMessage, writeEncoded } from "./ipc.ts";

/** The most frames one `replay_batch` carries. */
export const REPLAY_BATCH_MAX_FRAMES = 256;

/**
 * The most UTF-8 bytes one `replay_batch` line carries. A quarter of what the
 * page accepts: room for what tugcast adds to a line, and still large enough
 * that batching keeps its worth. A single frame past it travels alone.
 */
export const REPLAY_BATCH_MAX_BYTES = 4 * 1024 * 1024;

const ENVELOPE_HEAD = `{"type":"replay_batch","frames":[`;
const ENVELOPE_TAIL = `],"ipc_version":${IPC_VERSION}}`;
const ENVELOPE_BYTES = ENVELOPE_HEAD.length + ENVELOPE_TAIL.length;

/**
 * Buffers replay frames and writes them in order. Each frame is encoded once,
 * as it is pushed, so its size is known before it joins a batch and the batch
 * is assembled from the text already in hand.
 */
export class ReplayBatcher {
  /** Wire lines written. */
  lines = 0;
  /** Frames those lines carried. */
  frames = 0;

  private pending: string[] = [];
  private pendingBytes = ENVELOPE_BYTES;

  /**
   * Add a frame, writing whatever the limits say is due. Returns whether a
   * line was written, so a caller that can wait lets the write tail drain.
   */
  push(msg: OutboundMessage): boolean {
    const json = encodeMessage(msg);
    // One more for the comma that joins it to its neighbour.
    const bytes = Buffer.byteLength(json, "utf8") + 1;
    let wrote = false;
    if (this.pendingBytes + bytes > REPLAY_BATCH_MAX_BYTES) wrote = this.flush();
    this.pending.push(json);
    this.pendingBytes += bytes;
    if (
      this.pending.length >= REPLAY_BATCH_MAX_FRAMES ||
      this.pendingBytes >= REPLAY_BATCH_MAX_BYTES
    ) {
      wrote = this.flush() || wrote;
    }
    return wrote;
  }

  /** Write a frame as a line of its own, after everything buffered. */
  writeAlone(msg: OutboundMessage): void {
    this.flush();
    this.writeLineOf(encodeMessage(msg), 1);
  }

  /**
   * Write what is buffered: nothing when empty, a lone frame as itself, and
   * more than one as a `replay_batch`. Returns whether a line was written.
   */
  flush(): boolean {
    const count = this.pending.length;
    if (count === 0) return false;
    const line =
      count === 1
        ? this.pending[0]!
        : ENVELOPE_HEAD + this.pending.join(",") + ENVELOPE_TAIL;
    this.pending = [];
    this.pendingBytes = ENVELOPE_BYTES;
    this.writeLineOf(line, count);
    return true;
  }

  private writeLineOf(json: string, frames: number): void {
    writeEncoded(json);
    this.lines += 1;
    this.frames += frames;
  }
}
