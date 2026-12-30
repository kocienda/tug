//! **Let the answer draw what it describes**: the app-wide setting, and the
//! block that tells a session's model about it.
//!
//! What the block asks for is explained to every session by the plugin's
//! `answer-figures.md`. That text is fixed when a session starts, so it cannot
//! say whether the setting is on; the block can, and it rides each ordinary
//! message while the setting is on. Turning the setting on or off therefore
//! takes effect on the next message, in a session of any age.

use tugbank_core::{TugbankClient, Value};
use tugcore::session_transcript::{ANSWER_FIGURES_HEADING, ANSWER_FIGURES_MARKER};

/// The tugbank domain and key of the setting. The deck names the same pair in
/// its settings API.
pub const ANSWER_FIGURES_DOMAIN: &str = "dev.tugapp.transcript";
pub const ANSWER_FIGURES_KEY: &str = "answer_figures";

/// What a stored value says: on only for a stored `true`. Absent, `false` and
/// wrongly typed all read as off, because the setting is off by default.
pub fn parse_answer_figures(stored: Option<&Value>) -> bool {
    matches!(stored, Some(Value::Bool(true)))
}

/// Whether the setting is on. No bank, or a bank that cannot be read, is off.
pub fn answer_figures_enabled(bank: Option<&TugbankClient>) -> bool {
    let Some(bank) = bank else {
        return false;
    };
    match bank.get(ANSWER_FIGURES_DOMAIN, ANSWER_FIGURES_KEY) {
        Ok(stored) => parse_answer_figures(stored.as_ref()),
        Err(_) => false,
    }
}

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
    fn only_a_stored_true_reads_on() {
        assert!(parse_answer_figures(Some(&Value::Bool(true))));
        assert!(!parse_answer_figures(None));
        assert!(!parse_answer_figures(Some(&Value::Bool(false))));
        assert!(!parse_answer_figures(Some(&Value::String(
            "true".to_owned()
        ))));
        assert!(!parse_answer_figures(Some(&Value::I64(1))));
    }

    #[test]
    fn no_bank_reads_off() {
        assert!(!answer_figures_enabled(None));
    }

    #[test]
    fn the_block_is_one_its_readers_know() {
        let block = answer_figures_block();
        assert!(tugcore::session_transcript::is_answer_figures_block(&block));
        assert_eq!(block.lines().count(), 3);
    }
}
