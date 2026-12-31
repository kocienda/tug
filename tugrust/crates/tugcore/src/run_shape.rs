//! What kind of progress a run makes, as its reporter says it.
//!
//! The verb that posts a report knows which kind it is, so it says so and
//! the block reads it, rather than guessing from the word the run counts in.
//! `tugtool` sets it, tugcast's fold carries it, and the deck draws by it.

use serde::{Deserialize, Serialize};

/// The six kinds of progress. The wire words are the lowercase names.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RunShape {
    /// Named things, each with a result.
    Items,
    /// A fixed order of unlike steps.
    Stages,
    /// Loops inside loops, a counter for each.
    Levels,
    /// How much of how much, with no results.
    Amount,
    /// A condition nothing announces, against the time it may take.
    Wait,
    /// Work of unknown size.
    Open,
}

impl RunShape {
    /// The shape a wire word names, or `None` for a word this build does not
    /// know: a newer reporter's report is then drawn as one that said nothing.
    pub fn from_word(word: &str) -> Option<RunShape> {
        Some(match word {
            "items" => RunShape::Items,
            "stages" => RunShape::Stages,
            "levels" => RunShape::Levels,
            "amount" => RunShape::Amount,
            "wait" => RunShape::Wait,
            "open" => RunShape::Open,
            _ => return None,
        })
    }

    /// The shape a run held as `held` has once a report says `self`. A count
    /// may learn its total, and then that it has results, but a later report
    /// that leaves one out takes neither back, as the fold keeps both numbers.
    pub fn after(self, held: Option<RunShape>) -> RunShape {
        match held {
            Some(held) if held.count_rank() > self.count_rank() && self.count_rank() > 0 => held,
            _ => self,
        }
    }

    /// How much a counting run says of itself; 0 for a shape that is no count.
    fn count_rank(self) -> u8 {
        match self {
            RunShape::Open => 1,
            RunShape::Amount => 2,
            RunShape::Items => 3,
            RunShape::Stages | RunShape::Levels | RunShape::Wait => 0,
        }
    }
}

/// Where a wait stands, beside the sentence that says the same: fields, so
/// nothing has to be read back out of the words.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct WaitReading {
    /// How long it has waited.
    pub elapsed_ms: u64,
    /// How long a watched size has to go at its present rate, when it has an
    /// end and a rate.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub left_ms: Option<u64>,
    /// The last thing it heard: its probe's last output, after a watched
    /// size's rate.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub said: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL: [RunShape; 6] = [
        RunShape::Items,
        RunShape::Stages,
        RunShape::Levels,
        RunShape::Amount,
        RunShape::Wait,
        RunShape::Open,
    ];

    #[test]
    fn every_shape_reads_back_from_its_own_word_and_no_other_word_does() {
        for shape in ALL {
            let word = serde_json::to_value(shape).unwrap();
            assert_eq!(RunShape::from_word(word.as_str().unwrap()), Some(shape));
        }
        assert_eq!(RunShape::from_word("pie"), None);
        assert_eq!(RunShape::from_word(""), None);
    }

    #[test]
    fn a_count_never_takes_back_what_it_said_and_any_other_shape_is_taken() {
        use RunShape::*;
        assert_eq!(Open.after(None), Open);
        assert_eq!(Amount.after(Some(Open)), Amount);
        assert_eq!(Items.after(Some(Amount)), Items);
        assert_eq!(Open.after(Some(Amount)), Amount);
        assert_eq!(Amount.after(Some(Items)), Items);
        assert_eq!(Wait.after(Some(Items)), Wait);
        assert_eq!(Open.after(Some(Wait)), Open);
    }
}
