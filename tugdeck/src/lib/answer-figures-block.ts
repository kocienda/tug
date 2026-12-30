/**
 * answer-figures-block.ts — the trailing block that tells the model the user
 * wants this answer to draw what it describes.
 *
 * While **Let the answer draw what it describes** is on, tugcast appends one
 * `tug:answer-figures` text block to every ordinary user message, before any
 * `tug:arc` or `tug:landings` block.
 *
 * The deck never writes the block and never reads its content. Its one part
 * is to strip it on replay, so the user's row renders as they wrote it.
 *
 * @module lib/answer-figures-block
 */

/**
 * The HTML comment that opens the block — a copy of `ANSWER_FIGURES_MARKER`
 * in `tugrust/crates/tugcore/src/session_transcript.rs`, which is the source.
 */
export const ANSWER_FIGURES_MARKER = "<!-- tug:answer-figures -->";

/**
 * The block's second line — a copy of `ANSWER_FIGURES_HEADING` in the same
 * file. The strip keys on the marker, a newline and this heading together, so
 * a user who types the bare marker is never cut.
 */
export const ANSWER_FIGURES_HEADING = "The user wants this answer to draw what it describes:";

/** Whether a text block is the answer-figures block. */
export function isAnswerFiguresBlock(text: string): boolean {
  return text.startsWith(ANSWER_FIGURES_MARKER + "\n" + ANSWER_FIGURES_HEADING);
}
