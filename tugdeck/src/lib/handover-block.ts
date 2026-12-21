/**
 * handover-block.ts — the leading block that carries a switched session's
 * earlier turns to Claude.
 *
 * When a card's line moves to Claude from another engine, tugcode puts the
 * turns Claude has not seen into one `tug:handover` text block at the head
 * of the next ordinary message, because Claude Code has no request that adds
 * history. The deck never writes the block and never reads its content; its
 * one part is to strip it on replay, so the user's row reads as they typed it.
 *
 * @module lib/handover-block
 */

/**
 * The HTML comment that opens the block — a copy of `HANDOVER_MARKER` in
 * `tugrust/crates/tugcore/src/session_transcript.rs`, which is the source.
 */
export const HANDOVER_MARKER = "<!-- tug:handover -->";

/** Whether a text block is the handover block. */
export function isHandoverBlock(text: string): boolean {
  return text.startsWith(`${HANDOVER_MARKER}\n`);
}
