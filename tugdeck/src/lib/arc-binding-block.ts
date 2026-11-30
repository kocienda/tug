/**
 * arc-binding-block.ts — the trailing block that tells the model which arc
 * its card is bound to.
 *
 * A session on a card bound to an arc is told where the arc's worktree is
 * once, in its stage's opening prompt, and a compaction can take that away.
 * So tugcast appends one `tug:arc` text block to every ordinary user message
 * on a bound card — the arc's name, its worktree and its state — before any
 * `tug:landings` block, which stays last. It is composed where the binding is.
 *
 * The deck never writes the block and never reads its content. Its one part
 * is to strip it on replay, so the user's row renders as they wrote it.
 *
 * @module lib/arc-binding-block
 */

/**
 * The HTML comment that opens the block — a copy of `ARC_BLOCK_MARKER` in
 * `tugrust/crates/tugcore/src/session_transcript.rs`, which is the source.
 */
export const ARC_BLOCK_MARKER = "<!-- tug:arc -->";

/**
 * The block's second line — a copy of `ARC_BLOCK_HEADING` in the same file.
 * The strip keys on the marker, a newline and this heading together, so a
 * user who types the bare marker is never cut.
 */
export const ARC_BLOCK_HEADING =
  "This card is bound to an arc (changes asked for here belong on its worktree):";

/** Whether a text block is the arc block. */
export function isArcBindingBlock(text: string): boolean {
  return text.startsWith(ARC_BLOCK_MARKER + "\n" + ARC_BLOCK_HEADING);
}
