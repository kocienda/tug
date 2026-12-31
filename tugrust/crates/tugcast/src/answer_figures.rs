//! The block that asks a session's model to draw what its answer describes,
//! part of a condensed transcript (`transcript_view`).
//!
//! What the block asks for is explained to every session by the plugin's
//! `answer-figures.md`. That text is fixed when a session starts, so it cannot
//! say how transcripts are drawn now; the block can, and it rides each
//! ordinary message while they are condensed. Changing the setting therefore
//! takes effect on the next message, in a session of any age.

use tugcore::session_transcript::{ANSWER_FIGURES_HEADING, ANSWER_FIGURES_MARKER};

/// The block's text.
pub fn answer_figures_block() -> String {
    [
        ANSWER_FIGURES_MARKER,
        ANSWER_FIGURES_HEADING,
        "- Where the answer has a shape (a trend, a comparison, how parts fit, an order of \
         events), draw it as one tugchart or tugdiagram beside the sentence that states the \
         finding. Where it has none, write it plainly.",
    ]
    .join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_block_is_one_its_readers_know() {
        let block = answer_figures_block();
        assert!(tugcore::session_transcript::is_answer_figures_block(&block));
        assert_eq!(block.lines().count(), 3);
    }
}
