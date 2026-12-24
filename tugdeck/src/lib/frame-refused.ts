/**
 * `frame_refused` — tugcast's notice that it did not send a frame.
 *
 * A page discards any frame over `MAX_PAYLOAD_SIZE`, so tugcast never sends
 * one: it logs what the frame was and sends this on CONTROL in its place
 * (`refusal_notice` in `tugrust/crates/tugcast/src/frame_limit.rs`). It is
 * the only word a page gets that something it was waiting for is not coming.
 *
 * Two readers take it: a session's engine, for a lost piece of its
 * transcript, and a `GitDiffStore`, for the reply to its own request.
 *
 * Pure, and loaded by the ingest Worker, so it imports nothing.
 *
 * @module lib/frame-refused
 */

/** The notice's `type`. */
export const FRAME_REFUSED = "frame_refused";

/** One refused frame, as the notice describes it. */
export interface FrameRefusal {
  /** The feed the frame was on. */
  feed: number;
  /** The refused frame's own `type`, when it named one. */
  frameType?: string;
  /** The request the frame answered, when it named one. */
  requestId?: string;
  /** The refused payload's size in bytes. */
  size: number;
}

/** Read a decoded CONTROL payload as a refusal; `null` for anything else. */
export function readFrameRefusal(decoded: unknown): FrameRefusal | null {
  if (typeof decoded !== "object" || decoded === null) return null;
  const d = decoded as Record<string, unknown>;
  if (d.type !== FRAME_REFUSED || typeof d.feed !== "number") return null;
  return {
    feed: d.feed,
    ...(typeof d.frame_type === "string" ? { frameType: d.frame_type } : {}),
    ...(typeof d.request_id === "string" ? { requestId: d.request_id } : {}),
    size: typeof d.size === "number" ? d.size : 0,
  };
}
