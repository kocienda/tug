/**
 * The Claude engine's half of an engine switch's handover.
 *
 * Codex takes the turns of the line it has not seen as real history
 * (`thread/inject_items`). Claude Code has no such request, so the same
 * turns ride the next ordinary message as one leading `tug:handover` text
 * block, the way tugcast's landings block rides one. Every reader of a
 * transcript drops the block by its marker, so the user's row reads as they
 * typed it.
 *
 * @module handover
 */

import type { ContentBlock, EngineHandover, UserMessage } from "./types.ts";

/**
 * Opens the block. A copy of `HANDOVER_MARKER` in
 * `tugrust/crates/tugcore/src/session_transcript.rs`, which is the source.
 */
export const HANDOVER_MARKER = "<!-- tug:handover -->";

/** The block's text, or `null` when the handover carries nothing to say. */
export function handoverBlockText(msg: EngineHandover): string | null {
  const summary = typeof msg.summary === "string" ? msg.summary.trim() : "";
  const turns = (msg.turns ?? []).filter((turn) => turn.text.length > 0);
  if (summary.length === 0 && turns.length === 0) return null;
  const lines = [HANDOVER_MARKER];
  if (summary.length > 0) {
    lines.push("Earlier in this session, on another engine (summarised):", "", summary);
  } else {
    lines.push("Earlier in this session, on another engine:", "");
  }
  for (const turn of turns) {
    lines.push(`## ${turn.role}`, turn.text, "");
  }
  return lines.join("\n").trimEnd();
}

/**
 * `msg` with the held block leading its content, unless the message is a
 * slash command: claude parses a command from the message's own text, so a
 * command keeps the block waiting for the next ordinary message.
 */
export function withHandover(msg: UserMessage, block: string): UserMessage | null {
  const first = msg.content.find((b) => b.type === "text");
  if (first !== undefined && first.type === "text" && first.text.trimStart().startsWith("/")) {
    return null;
  }
  const lead: ContentBlock = { type: "text", text: block };
  return { ...msg, content: [lead, ...msg.content] };
}
