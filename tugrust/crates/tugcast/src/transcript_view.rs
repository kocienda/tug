//! **Transcript view**, Condensed or Verbose: the one app-wide setting that
//! says how the deck draws a turn's work.
//!
//! Three parts of a condensed transcript are tugcast's to do, because they
//! spend a side model's turn or change what the session's model is told: the
//! line written for a shell command with no description
//! (`describe_commands`), the line written for finished work
//! (`work_summaries`), and the note that asks an answer to draw what it
//! describes (`answer_figures`). Each asks here first, and a verbose
//! transcript has none of them.

use tugbank_core::{TugbankClient, Value};

/// The tugbank domain and key of the setting. The deck names the same pair in
/// its settings API, and tugbank's own migration writes it for a bank made
/// before the setting was.
pub const TRANSCRIPT_DOMAIN: &str = "dev.tugapp.transcript";
pub const TRANSCRIPT_VIEW_KEY: &str = "view";

/// The setting's two values, as stored. Only a test needs to name the default.
#[cfg(test)]
pub const CONDENSED: &str = "condensed";
pub const VERBOSE: &str = "verbose";

/// What a stored value says: condensed unless it is `verbose`. Absent and
/// unknown values read as the default.
pub fn parse_condensed(stored: Option<&Value>) -> bool {
    !matches!(stored, Some(Value::String(view)) if view == VERBOSE)
}

/// Whether transcripts are condensed. No bank, or a bank that cannot be read,
/// is not: nothing then says the user has not chosen Verbose, and a wrong yes
/// would spend a model's turn.
pub fn condensed(bank: Option<&TugbankClient>) -> bool {
    bank.and_then(|bank| bank.get(TRANSCRIPT_DOMAIN, TRANSCRIPT_VIEW_KEY).ok())
        .is_some_and(|stored| parse_condensed(stored.as_ref()))
}

/// Store the setting in `bank`, as the deck does.
#[cfg(test)]
pub fn store_view(bank: &TugbankClient, view: &str) {
    bank.set(
        TRANSCRIPT_DOMAIN,
        TRANSCRIPT_VIEW_KEY,
        Value::String(view.to_owned()),
    )
    .expect("set");
    bank.refresh_domain(TRANSCRIPT_DOMAIN);
}

/// A bank with the setting stored as given, in a directory that has to
/// outlive it.
#[cfg(test)]
pub fn bank_with_view(view: &str) -> (std::sync::Arc<TugbankClient>, tempfile::TempDir) {
    let dir = tempfile::tempdir().expect("tempdir");
    let bank = TugbankClient::open(dir.path().join("bank.db")).expect("open a bank");
    store_view(&bank, view);
    (std::sync::Arc::new(bank), dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn condensed_unless_verbose_is_stored() {
        assert!(parse_condensed(None));
        assert!(parse_condensed(Some(&Value::String(CONDENSED.to_owned()))));
        assert!(parse_condensed(Some(&Value::String("sideways".to_owned()))));
        assert!(parse_condensed(Some(&Value::Bool(false))));
        assert!(!parse_condensed(Some(&Value::String(VERBOSE.to_owned()))));
    }

    #[test]
    fn a_bank_says_what_it_holds_and_a_new_one_is_condensed() {
        let dir = tempfile::tempdir().expect("tempdir");
        let new = TugbankClient::open(dir.path().join("bank.db")).expect("open a bank");
        assert!(condensed(Some(&new)));
        for (view, expected) in [(CONDENSED, true), (VERBOSE, false)] {
            let (bank, _dir) = bank_with_view(view);
            assert_eq!(condensed(Some(&bank)), expected, "{view}");
        }
    }

    #[test]
    fn no_bank_is_not_condensed() {
        assert!(!condensed(None));
    }
}
