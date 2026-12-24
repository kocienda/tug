// Shorten one event that is too large for the wire.
//
// A page discards a frame over 16 MB whole, and an event is never split across
// frames. So an event over the limit keeps its place, its type and its ids,
// and its bulky content becomes a short text saying it is too large to show
// and how large it was. The turn then still completes and a tool call still
// pairs with its result. Only the copy sent is shortened: the event the caller
// holds and the transcript on disk are left as they are.

import type { OutboundMessage } from "./types.ts";
import { logSessionLifecycle } from "./session-lifecycle-log.ts";

const MB = 1024 * 1024;

/**
 * The most UTF-8 bytes one event may take, encoded. The page accepts 16 MB;
 * the rest is room for what tugcast adds to a line on the way.
 */
export const MAX_EVENT_BYTES = 15 * MB;

/** A string shorter than this is never replaced: ids, paths and labels are. */
const BULKY_CHARS = 4096;

type Json = Record<string, unknown>;

/** One replaceable piece of content, and where it sits. */
interface Bulk {
  holder: Json | unknown[];
  key: string | number;
  /** The encoded bytes it takes in the event. */
  encodedBytes: number;
  replacement: unknown;
}

/**
 * `json`, the encoding of `msg`, or a shortened encoding when it is over
 * {@link MAX_EVENT_BYTES}. An ordinary event costs one comparison.
 */
export function fitEvent(msg: OutboundMessage, json: string): string {
  // No UTF-16 code unit takes more than three bytes of UTF-8.
  if (json.length * 3 <= MAX_EVENT_BYTES) return json;
  const bytes = Buffer.byteLength(json, "utf8");
  if (bytes <= MAX_EVENT_BYTES) return json;

  const event = JSON.parse(json) as Json;
  let over = bytes - MAX_EVENT_BYTES;
  // Largest first, so what is small enough to show is still shown.
  const bulks = collectBulk(event).sort((a, b) => b.encodedBytes - a.encodedBytes);
  for (const bulk of bulks) {
    if (over <= 0) break;
    (bulk.holder as Json)[bulk.key] = bulk.replacement;
    over -= bulk.encodedBytes - encodedBytes(bulk.replacement);
  }
  // Content that is large by being many small pieces.
  if (over > 0) collapseContent(event);

  const shortened = JSON.stringify(event);
  logSessionLifecycle("tugcode.event_shortened", {
    type: msg.type,
    bytes,
    sent_bytes: Buffer.byteLength(shortened, "utf8"),
  });
  return shortened;
}

/** The text that stands where content too large to show was. */
export function tooLargeNotice(bytes: number): string {
  const size =
    bytes >= MB ? `${(bytes / MB).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
  return `[Too large to show: ${size}]`;
}

function encodedBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

/** Every long string under `root`, an image's data standing for its block. */
function collectBulk(root: Json): Bulk[] {
  const found: Bulk[] = [];
  const visit = (holder: Json | unknown[], key: string | number, value: unknown): void => {
    if (typeof value === "string") {
      if (value.length < BULKY_CHARS) return;
      const replacement = tooLargeNotice(Buffer.byteLength(value, "utf8"));
      found.push({ holder, key, encodedBytes: encodedBytes(value), replacement });
      return;
    }
    if (value === null || typeof value !== "object") return;
    const data = imageData(value as Json);
    if (data !== null) {
      // The whole block, because an image whose data is a sentence is a
      // broken image, and one whose data the page cannot decode throws.
      if (data.length < BULKY_CHARS) return;
      const text = tooLargeNotice(Buffer.byteLength(data, "utf8"));
      found.push({
        holder,
        key,
        encodedBytes: encodedBytes(value),
        replacement: { type: "text", text },
      });
      return;
    }
    walk(value as Json | unknown[]);
  };
  const walk = (node: Json | unknown[]): void => {
    if (Array.isArray(node)) node.forEach((value, i) => visit(node, i, value));
    else for (const [key, value] of Object.entries(node)) visit(node, key, value);
  };
  walk(root);
  return found;
}

/** The data of an image content block, or `null` when `value` is not one. */
function imageData(value: Json): string | null {
  if (value.type !== "image") return null;
  const data = (value.source as Json | null | undefined)?.data;
  return typeof data === "string" ? data : null;
}

/**
 * Replace the fields that carry an event's content with a notice, each in a
 * shape its type allows. An event large in some other field is left as it is,
 * for tugcast to refuse and report.
 */
function collapseContent(event: Json): void {
  if (event.structured_result !== undefined) {
    event.structured_result = tooLargeNotice(encodedBytes(event.structured_result));
  }
  if (Array.isArray(event.content)) {
    event.content = [{ type: "text", text: tooLargeNotice(encodedBytes(event.content)) }];
  }
  if (event.input !== null && typeof event.input === "object") {
    const input = event.input as Json;
    const total = encodedBytes(input);
    for (const [key, value] of Object.entries(input)) {
      const size = encodedBytes(value);
      if (size >= BULKY_CHARS) input[key] = tooLargeNotice(size);
    }
    if (encodedBytes(input) > MAX_EVENT_BYTES / 2) {
      event.input = { notice: tooLargeNotice(total) };
    }
  }
}
