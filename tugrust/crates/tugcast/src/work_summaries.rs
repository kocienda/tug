//! **One line for a stretch of finished work**: what a grouped row of the
//! transcript was for, or a whole finished turn, written by a side model.
//!
//! Only the deck knows the rows, so the deck asks. When a row is finished, and
//! when a turn ends, it sends one `write_work_summary` request that names the
//! stretch by its first and last call and says, in a few words each, what was
//! done in it: a row by its calls, a turn by its rows. The
//! `summarize_work` job on the auxiliary shared agent writes the line. It is
//! asked once for a stretch, never in a private session, never while a session
//! is replayed, and never while the setting is off. The deck reads the same
//! setting, before it asks and before it shows a line.
//!
//! The answer is kept in the session ledger by the stretch, sent to the deck
//! in a `work_summaries` frame, and given back from the ledger when the last
//! call of the stretch is replayed. A stretch that gained a call has a new
//! last call, so a line is never shown over work it did not see. A timeout, a
//! cold lane or a refusal leaves the deck its own counted line, and nothing
//! asks again.
//!
//! Every request is answered, one that no line comes of with an empty text,
//! because the deck holds a title to one line for as long as it may be
//! replaced. The empty answer is never kept in the ledger.

use std::sync::Arc;

use tugbank_core::{TugbankClient, Value};

use crate::describe_commands::whole_line;
use crate::feeds::session_digest::clip;
use crate::shared_agent::SharedAgentPool;

/// The tugbank domain and key of **Summarize finished work in plain words**.
/// The deck names the same pair in its settings API.
pub const SUMMARIZE_WORK_DOMAIN: &str = "dev.tugapp.transcript";
pub const SUMMARIZE_WORK_KEY: &str = "summarize_work";

/// The shared-agent job that writes the line.
pub const SUMMARIZE_WORK_JOB: &str = "summarize_work";

/// The longest answer taken as a title, in characters: twice what the job is
/// told to keep to. A title is shown whole, so an answer is never cut to fit.
/// One past this is no title, and the deck keeps its counted line.
const MAX_SUMMARY_CHARS: usize = 240;

/// How much of one call's words, and of the prose before the work, the side
/// model is shown.
const MAX_WORDS_CHARS: usize = 200;
const MAX_SAID_CHARS: usize = 600;

/// How many calls are told from each end of a stretch. Those between are
/// counted: a stretch says what it was for where it starts and where it ends.
const TOLD_FROM_EACH_END: usize = 30;

/// An app-test's stand-in for the side model's answer, read only in an
/// app-test launch, where the shared agent spawns no worker.
const SCRIPT_ENV: &str = "TUG_SUMMARIZE_WORK_SCRIPT";

/// What the job is told. One line back, and nothing else.
pub const SUMMARIZE_WORK_INSTRUCTIONS: &str = "\
You write the one-line title a person reads over a finished stretch of an AI coding assistant's work. You are given what was done, one item to a line, in order. Say what the whole stretch did and what it was for, in plain words, in the past tense, starting with a verb: \"Traced where the row's left inset comes from, across the cell and both stylesheets\", \"Fixed the parser's trailing comma and its tests\", \"Checked that the change builds and passes\".

Answer with that one line and nothing else. At most 120 characters. Cover all of the work, never the last item alone. Do not count the items, list them, or quote a command. No trailing period, no explanation. If you were given what the assistant said just before the work, use it to name the purpose; never repeat it.

Claim nothing the items do not say: not that a search found something, nor that a check passed, unless an item says so. If you cannot tell what the work was for, name what was done in the plainest words you can.

Answer only from this message.";

/// What a stored value says: off only for a stored `false`. Absent and wrongly
/// typed both read as on, because the setting is on by default.
pub fn parse_summarize_work(stored: Option<&Value>) -> bool {
    !matches!(stored, Some(Value::Bool(false)))
}

/// Whether the setting is on. No bank, or a bank that cannot be read, is off:
/// nothing then says the user has not turned it off.
pub fn summarize_work_enabled(bank: Option<&TugbankClient>) -> bool {
    bank.and_then(|bank| bank.get(SUMMARIZE_WORK_DOMAIN, SUMMARIZE_WORK_KEY).ok())
        .is_some_and(|stored| parse_summarize_work(stored.as_ref()))
}

/// What kind of stretch a line is written for. A turn whose work is one row
/// has the same first and last call as that row, so the kind is part of the
/// key.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum WorkScope {
    Row,
    Turn,
}

impl WorkScope {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Row => "row",
            Self::Turn => "turn",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "row" => Some(Self::Row),
            "turn" => Some(Self::Turn),
            _ => None,
        }
    }
}

/// The stretch of work a line speaks for.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct WorkKey {
    pub scope: WorkScope,
    /// The `tool_use_id` of the first call in the stretch, and of the last.
    pub first_call: String,
    pub last_call: String,
}

/// One written line and the stretch it speaks for. An empty text in a frame
/// says that no line was written.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkSummary {
    pub key: WorkKey,
    pub text: String,
}

impl WorkSummary {
    /// The answer for a stretch no line was written for.
    pub fn none(key: WorkKey) -> Self {
        Self {
            key,
            text: String::new(),
        }
    }
}

/// A stretch the deck asks about.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkRequest {
    pub key: WorkKey,
    /// What was done, a few words for each part, oldest first. Never empty.
    pub work: Vec<String>,
    /// What the assistant said just before the work, when it said anything.
    pub said: Option<String>,
}

/// The request a `write_work_summary` payload makes, or `None` when it names
/// no stretch, a kind that is not known, or no work at all.
pub fn parse_request(value: &serde_json::Value) -> Option<WorkRequest> {
    let text_of = |key: &str| {
        value
            .get(key)
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(str::to_owned)
    };
    let work: Vec<String> = value
        .get("work")?
        .as_array()?
        .iter()
        .filter_map(|words| words.as_str())
        .map(|words| words.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|words| !words.is_empty())
        .collect();
    if work.is_empty() {
        return None;
    }
    Some(WorkRequest {
        key: WorkKey {
            scope: WorkScope::parse(&text_of("scope")?)?,
            first_call: text_of("first_call")?,
            last_call: text_of("last_call")?,
        },
        work,
        said: text_of("said"),
    })
}

/// Everything that decides whether a stretch is asked about.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Gates {
    /// The setting is on.
    pub switch_on: bool,
    /// The session is private, or its privacy could not be read.
    pub private: bool,
    /// The session is being replayed: its work ran in the past.
    pub replaying: bool,
    /// This stretch has been asked about already.
    pub already_asked: bool,
}

/// Whether to ask the side model: only for live work, in a session that is
/// not private, while the setting is on, and only once.
pub fn should_ask(gates: Gates) -> bool {
    gates.switch_on && !gates.private && !gates.replaying && !gates.already_asked
}

/// The job's input: what was said before the work when that is known, then
/// the work, an item to a line.
pub fn summary_input(request: &WorkRequest) -> String {
    let mut input = String::new();
    if let Some(said) = &request.said {
        let said = clip(said, MAX_SAID_CHARS);
        input.push_str(&format!(
            "What the assistant said just before the work:\n{said}\n\n"
        ));
    }
    input.push_str("The work, in order:\n");
    let items = &request.work;
    let left_out = items.len().saturating_sub(2 * TOLD_FROM_EACH_END);
    for (at, words) in items.iter().enumerate() {
        if left_out > 0 && at == TOLD_FROM_EACH_END {
            input.push_str(&format!("({left_out} more items)\n"));
        }
        if left_out > 0 && (TOLD_FROM_EACH_END..TOLD_FROM_EACH_END + left_out).contains(&at) {
            continue;
        }
        input.push_str(&format!("- {}\n", clip(words, MAX_WORDS_CHARS)));
    }
    input
}

/// The answer as a title shows it, whole, or `None` when it is no title.
fn title_of(answer: &str) -> Option<String> {
    whole_line(answer)
        .filter(|line| line.chars().count() <= MAX_SUMMARY_CHARS)
        .map(str::to_owned)
}

/// Ask for one stretch's line. `None` on any failure: the deck keeps its
/// counted line and nothing asks again.
pub async fn write_line(pool: &Arc<SharedAgentPool>, request: &WorkRequest) -> Option<String> {
    if crate::shared_agent::app_test_gated() {
        return std::env::var(SCRIPT_ENV)
            .ok()
            .and_then(|scripted| title_of(&scripted));
    }
    match pool.run(SUMMARIZE_WORK_JOB, summary_input(request)).await {
        Ok(answer) => title_of(&answer),
        Err(error) => {
            tracing::debug!(%error, "summarize_work gave no line; the counted title stays");
            None
        }
    }
}

/// The `work_summaries` frame. The same frame carries one live answer and the
/// lines a replayed line's calls end.
pub fn work_summaries_frame(summaries: &[WorkSummary]) -> Vec<u8> {
    let summaries: Vec<serde_json::Value> = summaries
        .iter()
        .map(|WorkSummary { key, text }| {
            serde_json::json!({
                "scope": key.scope.as_str(),
                "first_call": key.first_call,
                "last_call": key.last_call,
                "text": text,
            })
        })
        .collect();
    serde_json::to_vec(&serde_json::json!({"type": "work_summaries", "summaries": summaries}))
        .expect("plain json serializes")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shared_agent::test_support::scripted_aux_pool;

    fn request(work: &[&str], said: Option<&str>) -> WorkRequest {
        WorkRequest {
            key: WorkKey {
                scope: WorkScope::Row,
                first_call: "toolu_1".to_owned(),
                last_call: "toolu_9".to_owned(),
            },
            work: work.iter().map(|words| (*words).to_owned()).collect(),
            said: said.map(str::to_owned),
        }
    }

    #[test]
    fn a_request_names_its_stretch_and_its_work() {
        let body = serde_json::json!({
            "scope": "row",
            "first_call": "toolu_1",
            "last_call": "toolu_9",
            "work": ["Read a.ts", "  search\n for  x ", "", 4],
            "said": " Let me look. ",
        });
        assert_eq!(
            parse_request(&body),
            Some(request(
                &["Read a.ts", "search for x"],
                Some("Let me look.")
            )),
        );
    }

    #[test]
    fn a_request_that_names_no_stretch_or_no_work_is_none() {
        let good = serde_json::json!({
            "scope": "turn", "first_call": "a", "last_call": "b", "work": ["x"], "said": "",
        });
        assert_eq!(parse_request(&good).unwrap().said, None);
        for (key, value) in [
            ("scope", serde_json::json!("session")),
            ("first_call", serde_json::json!("")),
            ("last_call", serde_json::Value::Null),
            ("work", serde_json::json!([])),
            ("work", serde_json::json!([" "])),
            ("work", serde_json::json!("x")),
        ] {
            let mut bad = good.clone();
            bad[key] = value;
            assert_eq!(parse_request(&bad), None, "{key}");
        }
    }

    #[test]
    fn the_setting_is_on_unless_it_was_turned_off() {
        assert!(parse_summarize_work(None));
        assert!(parse_summarize_work(Some(&Value::Bool(true))));
        assert!(parse_summarize_work(Some(&Value::I64(0))));
        assert!(!parse_summarize_work(Some(&Value::Bool(false))));
        assert!(!summarize_work_enabled(None));
    }

    #[test]
    fn each_gate_alone_keeps_the_side_model_unasked() {
        let open = Gates {
            switch_on: true,
            private: false,
            replaying: false,
            already_asked: false,
        };
        assert!(should_ask(open));
        assert!(!should_ask(Gates {
            switch_on: false,
            ..open
        }));
        assert!(!should_ask(Gates {
            private: true,
            ..open
        }));
        assert!(!should_ask(Gates {
            replaying: true,
            ..open
        }));
        assert!(!should_ask(Gates {
            already_asked: true,
            ..open
        }));
    }

    #[test]
    fn the_input_tells_the_work_in_order_and_what_was_said() {
        assert_eq!(
            summary_input(&request(&["Read a.ts", "Read b.ts"], None)),
            "The work, in order:\n- Read a.ts\n- Read b.ts\n"
        );
        assert!(
            summary_input(&request(&["Read a.ts"], Some("Let me look."))).starts_with(
                "What the assistant said just before the work:\nLet me look.\n\nThe work"
            )
        );
    }

    #[test]
    fn a_long_stretch_is_told_from_both_ends_and_its_middle_counted() {
        let all: Vec<String> = (0..2 * TOLD_FROM_EACH_END + 5)
            .map(|at| format!("call {at}."))
            .collect();
        let words: Vec<&str> = all.iter().map(String::as_str).collect();
        let input = summary_input(&request(&words, None));
        assert_eq!(input.lines().count(), 2 * TOLD_FROM_EACH_END + 2);
        assert!(input.contains("- call 29.\n(5 more items)\n- call 35.\n"));
        let whole = summary_input(&request(&words[..2 * TOLD_FROM_EACH_END], None));
        assert!(!whole.contains("more items"));

        let long = "x".repeat(MAX_WORDS_CHARS + 50);
        assert!(summary_input(&request(&[&long], None)).contains('…'));
    }

    #[test]
    fn the_frame_names_each_stretch_and_its_line() {
        let frame = work_summaries_frame(&[WorkSummary {
            key: request(&["x"], None).key,
            text: "Traced the inset".to_owned(),
        }]);
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&frame).unwrap(),
            serde_json::json!({
                "type": "work_summaries",
                "summaries": [{
                    "scope": "row",
                    "first_call": "toolu_1",
                    "last_call": "toolu_9",
                    "text": "Traced the inset",
                }],
            })
        );
    }

    #[tokio::test]
    async fn an_answer_is_cleaned_and_a_refusal_leaves_no_line() {
        let work = request(&["Read a.ts"], None);
        let pool = scripted_aux_pool(Ok("\"Traced the inset.\"\n".to_owned()));
        assert_eq!(
            write_line(&pool, &work).await.as_deref(),
            Some("Traced the inset")
        );
        let long = "word ".repeat(40);
        let pool = scripted_aux_pool(Ok(long.clone()));
        assert_eq!(
            write_line(&pool, &work).await.as_deref(),
            Some(long.trim()),
            "an answer over what was asked for is kept whole"
        );
        let pool = scripted_aux_pool(Ok("word ".repeat(60)));
        assert_eq!(write_line(&pool, &work).await, None, "and never cut");
        let pool = scripted_aux_pool(Err("timed out".to_owned()));
        assert_eq!(write_line(&pool, &work).await, None);
    }
}
