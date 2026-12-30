//! **Describe shell commands in plain words**: the app-wide setting behind the
//! plain-words Bash header, and the one line tugcast has written for a call
//! that arrived with no description of its own.
//!
//! The deck reads the key to choose what a Bash block's header shows. tugcast
//! reads the same key before it spends a side model's turn, so nothing is
//! asked while the setting is off.
//!
//! A Bash call from Claude Code usually carries a `description`. One that does
//! not, and every call from an engine whose shell tool has no such argument,
//! is described by the `describe_command` job on the auxiliary shared agent:
//! asked once, when the live `tool_use` arrives, and never on a timer. The
//! answer is kept in the session ledger by call, sent to the deck in a
//! `command_descriptions` frame, and given back from the ledger when the
//! call is replayed. A timeout, a cold lane or a refusal leaves the call with
//! its command, and nothing asks again.

use std::sync::Arc;

use tugbank_core::{TugbankClient, Value};

use crate::feeds::session_digest::{DigestKind, SessionDigest, clip};
use crate::shared_agent::SharedAgentPool;

/// The tugbank domain and key of the setting. The deck names the same pair in
/// its settings API.
pub const DESCRIBE_COMMANDS_DOMAIN: &str = "dev.tugapp.transcript";
pub const DESCRIBE_COMMANDS_KEY: &str = "describe_commands";

/// The shared-agent job that writes the line.
pub const DESCRIBE_COMMAND_JOB: &str = "describe_command";

/// The longest line a header is given, in characters.
pub const MAX_DESCRIPTION_CHARS: usize = 80;

/// How much of a command the side model is shown. A command identifies
/// itself at its head, and a heredoc's body says little about its purpose.
const MAX_COMMAND_CHARS: usize = 600;

/// An app-test's stand-in for the side model's answer. The shared agent
/// spawns no worker under an app-test, so a test that needs a written line
/// names it here; read only in an app-test launch.
const SCRIPT_ENV: &str = "TUG_DESCRIBE_COMMAND_SCRIPT";

/// What the job is told. One line back, and nothing else.
pub const DESCRIBE_COMMAND_INSTRUCTIONS: &str = "\
You write the one-line heading a person reads above a shell command an AI coding assistant is about to run. Say what the command is for, in plain words, as a short imperative phrase: \"Run the parser's tests\", \"See what changed since the last commit\", \"Install the project's dependencies\".

Answer with that one line and nothing else. At most 80 characters. No flags, no file paths, no quoting of the command, no trailing period, no explanation. If you were given what the assistant said just before the command, use it to name the purpose; never repeat it.

If you cannot tell what the command is for, name what it does in the plainest words you can.

Answer only from this message.";

/// What a stored value says: on only for a stored `true`. Absent, `false` and
/// wrongly typed all read as off, because the setting is off by default.
pub fn parse_describe_commands(stored: Option<&Value>) -> bool {
    matches!(stored, Some(Value::Bool(true)))
}

/// Whether the setting is on. No bank, or a bank that cannot be read, is off.
pub fn describe_commands_enabled(bank: Option<&TugbankClient>) -> bool {
    let Some(bank) = bank else {
        return false;
    };
    match bank.get(DESCRIBE_COMMANDS_DOMAIN, DESCRIBE_COMMANDS_KEY) {
        Ok(stored) => parse_describe_commands(stored.as_ref()),
        Err(_) => false,
    }
}

/// A Bash `tool_use` as this module reads it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BashCall {
    pub tool_use_id: String,
    pub command: String,
    /// Whether the call came with a description of its own.
    pub described: bool,
}

/// A Bash `tool_use` frame's call, or `None` for any other frame and for one
/// with no id. A call's first frame may carry no input yet; its command is
/// then empty, and the frame that follows carries the whole of it.
pub fn parse_bash_call(payload: &[u8]) -> Option<BashCall> {
    let value: serde_json::Value = serde_json::from_slice(payload).ok()?;
    if value.get("type")?.as_str()? != "tool_use" || value.get("tool_name")?.as_str()? != "Bash" {
        return None;
    }
    let tool_use_id = value.get("tool_use_id")?.as_str()?;
    if tool_use_id.is_empty() {
        return None;
    }
    let input = value.get("input");
    let text_of = |key: &str| {
        input
            .and_then(|i| i.get(key))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_owned()
    };
    Some(BashCall {
        tool_use_id: tool_use_id.to_owned(),
        command: text_of("command"),
        described: !text_of("description").is_empty(),
    })
}

/// Everything that decides whether a call is asked about.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Gates {
    /// The setting is on.
    pub switch_on: bool,
    /// The session is private, or its privacy could not be read.
    pub private: bool,
    /// The frame is a replayed one: the call ran in the past.
    pub replaying: bool,
    /// This call has been asked about already.
    pub already_asked: bool,
}

/// Whether to ask the side model about `call`. Only a live call with a
/// command and no description of its own, in a session that is not private,
/// while the setting is on, and only once.
pub fn should_ask(call: &BashCall, gates: Gates) -> bool {
    gates.switch_on
        && !gates.private
        && !gates.replaying
        && !gates.already_asked
        && !call.described
        && !call.command.is_empty()
}

/// The newest thing the assistant said in a session's digest, without the
/// digest's own `said: ` prefix. `None` when it has said nothing lately.
pub fn last_said(digest: &SessionDigest) -> Option<String> {
    digest
        .tail(digest.len())
        .into_iter()
        .rev()
        .find(|line| line.kind == DigestKind::Said)
        .map(|line| {
            line.text
                .strip_prefix("said: ")
                .unwrap_or(&line.text)
                .to_owned()
        })
}

/// The job's input: the command, clipped, and what the assistant said before
/// it when that is known.
pub fn describe_input(command: &str, said: Option<&str>) -> String {
    let command = clip(command, MAX_COMMAND_CHARS);
    match said.map(str::trim).filter(|s| !s.is_empty()) {
        Some(said) => format!(
            "What the assistant said just before the command:\n{said}\n\nThe command:\n{command}\n"
        ),
        None => format!("The command:\n{command}\n"),
    }
}

/// The answer as a header shows it: its first line that says anything, with
/// wrapping quotes and a trailing period removed, held to
/// [`MAX_DESCRIPTION_CHARS`]. `None` when nothing is left to show.
pub fn clean_line(raw: &str) -> Option<String> {
    clean_line_within(raw, MAX_DESCRIPTION_CHARS)
}

/// [`clean_line`], held to `max_chars`.
pub fn clean_line_within(raw: &str, max_chars: usize) -> Option<String> {
    let line = raw.lines().map(str::trim).find(|line| !line.is_empty())?;
    let line = line
        .trim_matches(|c: char| matches!(c, '"' | '\'' | '`' | '“' | '”'))
        .trim()
        .trim_end_matches('.')
        .trim();
    if line.is_empty() {
        return None;
    }
    // `clip` adds an ellipsis past its budget, so the budget leaves it room.
    Some(if line.chars().count() > max_chars {
        clip(line, max_chars - 1)
    } else {
        line.to_owned()
    })
}

/// Ask for one call's line. `None` on any failure: the caller leaves the
/// call with its command and asks nothing more.
pub async fn write_line(
    pool: &Arc<SharedAgentPool>,
    command: &str,
    said: Option<&str>,
) -> Option<String> {
    if crate::shared_agent::app_test_gated() {
        return std::env::var(SCRIPT_ENV)
            .ok()
            .and_then(|scripted| clean_line(&scripted));
    }
    match pool
        .run(DESCRIBE_COMMAND_JOB, describe_input(command, said))
        .await
    {
        Ok(answer) => clean_line(&answer),
        Err(error) => {
            tracing::debug!(%error, "describe_command gave no line; the command stays in the header");
            None
        }
    }
}

/// The `command_descriptions` frame: each call's written line. The same
/// frame carries one live answer and the lines a replayed line's calls were
/// given.
pub fn command_descriptions_frame(calls: &[(String, String)]) -> Vec<u8> {
    let calls: Vec<serde_json::Value> = calls
        .iter()
        .map(|(id, text)| serde_json::json!({"tool_use_id": id, "text": text}))
        .collect();
    serde_json::to_vec(&serde_json::json!({"type": "command_descriptions", "calls": calls}))
        .expect("plain json serializes")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::feeds::session_digest::DigestLine;
    use crate::shared_agent::test_support::scripted_aux_pool;

    fn bash(input: serde_json::Value) -> Vec<u8> {
        serde_json::to_vec(&serde_json::json!({
            "type": "tool_use",
            "tool_name": "Bash",
            "tool_use_id": "toolu_1",
            "input": input,
        }))
        .unwrap()
    }

    fn call(command: &str, described: bool) -> BashCall {
        BashCall {
            tool_use_id: "toolu_1".to_owned(),
            command: command.to_owned(),
            described,
        }
    }

    const OPEN: Gates = Gates {
        switch_on: true,
        private: false,
        replaying: false,
        already_asked: false,
    };

    #[test]
    fn only_a_stored_true_reads_on() {
        assert!(parse_describe_commands(Some(&Value::Bool(true))));
    }

    #[test]
    fn absent_false_and_mistyped_read_off() {
        assert!(!parse_describe_commands(None));
        assert!(!parse_describe_commands(Some(&Value::Bool(false))));
        assert!(!parse_describe_commands(Some(&Value::String(
            "true".to_owned()
        ))));
        assert!(!parse_describe_commands(Some(&Value::I64(1))));
    }

    #[test]
    fn no_bank_reads_off() {
        assert!(!describe_commands_enabled(None));
    }

    #[test]
    fn a_bash_call_is_read_with_whether_it_was_described() {
        let bare = parse_bash_call(&bash(serde_json::json!({"command": " ls -la "}))).unwrap();
        assert_eq!(bare, call("ls -la", false));
        let described = parse_bash_call(&bash(
            serde_json::json!({"command": "ls", "description": "List the files"}),
        ))
        .unwrap();
        assert!(described.described);
        let blank = parse_bash_call(&bash(
            serde_json::json!({"command": "ls", "description": "  "}),
        ))
        .unwrap();
        assert!(!blank.described, "a blank description is none");
        let early = parse_bash_call(&bash(serde_json::json!({}))).unwrap();
        assert_eq!(early.command, "");
    }

    #[test]
    fn other_frames_are_not_bash_calls() {
        assert!(
            parse_bash_call(br#"{"type":"tool_use","tool_name":"Read","tool_use_id":"t"}"#)
                .is_none()
        );
        assert!(parse_bash_call(br#"{"type":"tool_result","tool_use_id":"t"}"#).is_none());
        assert!(
            parse_bash_call(br#"{"type":"tool_use","tool_name":"Bash","tool_use_id":""}"#)
                .is_none()
        );
        assert!(parse_bash_call(b"not json").is_none());
    }

    #[test]
    fn a_live_undescribed_call_is_asked_about_once() {
        assert!(should_ask(&call("ls", false), OPEN));
    }

    #[test]
    fn each_gate_alone_keeps_the_side_model_unasked() {
        let bare = call("ls", false);
        assert!(
            !should_ask(
                &bare,
                Gates {
                    switch_on: false,
                    ..OPEN
                }
            ),
            "the setting is off"
        );
        assert!(
            !should_ask(
                &bare,
                Gates {
                    private: true,
                    ..OPEN
                }
            ),
            "a private session"
        );
        assert!(
            !should_ask(
                &bare,
                Gates {
                    replaying: true,
                    ..OPEN
                }
            ),
            "a replayed call"
        );
        assert!(
            !should_ask(
                &bare,
                Gates {
                    already_asked: true,
                    ..OPEN
                }
            ),
            "asked already"
        );
        assert!(
            !should_ask(&call("ls", true), OPEN),
            "described by its author"
        );
        assert!(!should_ask(&call("", false), OPEN), "no command yet");
    }

    #[test]
    fn the_input_carries_the_command_and_what_was_said_when_known() {
        let alone = describe_input("ls -la", None);
        assert_eq!(alone, "The command:\nls -la\n");
        let with = describe_input("ls -la", Some(" Let me look at the files. "));
        assert!(with.starts_with(
            "What the assistant said just before the command:\nLet me look at the files.\n"
        ));
        assert!(with.ends_with("The command:\nls -la\n"));
        assert_eq!(describe_input("ls", Some("  ")), "The command:\nls\n");
    }

    #[test]
    fn a_long_command_is_clipped_at_its_head() {
        let long = "x".repeat(MAX_COMMAND_CHARS + 50);
        let input = describe_input(&long, None);
        assert!(input.contains('…'));
        assert!(input.chars().count() < MAX_COMMAND_CHARS + 40);
    }

    #[test]
    fn an_answer_is_cleaned_to_one_short_line() {
        assert_eq!(
            clean_line("Run the tests").as_deref(),
            Some("Run the tests")
        );
        assert_eq!(
            clean_line("\n  \"Run the tests.\"\nmore").as_deref(),
            Some("Run the tests")
        );
        assert_eq!(
            clean_line("`List the files`").as_deref(),
            Some("List the files")
        );
        assert_eq!(clean_line("  \n \n"), None);
        assert_eq!(clean_line("\"\""), None);
        let long = clean_line(&"word ".repeat(40)).unwrap();
        assert_eq!(long.chars().count(), MAX_DESCRIPTION_CHARS);
        assert!(long.ends_with('…'));
        let exact = "y".repeat(MAX_DESCRIPTION_CHARS);
        assert_eq!(clean_line(&exact).as_deref(), Some(exact.as_str()));
    }

    #[test]
    fn the_newest_said_line_is_read_without_its_prefix() {
        let mut digest = SessionDigest::default();
        assert_eq!(last_said(&digest), None);
        let line = |text: &str, kind: DigestKind, beat: u64| DigestLine {
            text: text.to_owned(),
            at_ms: beat,
            beat,
            kind,
            supersede_key: None,
        };
        digest.push(line(
            "said: First I will read the file.",
            DigestKind::Said,
            1,
        ));
        digest.push(line("said: Now the tests.", DigestKind::Said, 2));
        digest.push(line("Bash just test", DigestKind::Tool, 3));
        assert_eq!(last_said(&digest).as_deref(), Some("Now the tests."));
    }

    #[test]
    fn the_frame_names_each_call_and_its_line() {
        let frame =
            command_descriptions_frame(&[("toolu_1".to_owned(), "Run the tests".to_owned())]);
        let value: serde_json::Value = serde_json::from_slice(&frame).unwrap();
        assert_eq!(value["type"], "command_descriptions");
        assert_eq!(value["calls"][0]["tool_use_id"], "toolu_1");
        assert_eq!(value["calls"][0]["text"], "Run the tests");
    }

    #[tokio::test]
    async fn the_scripted_agent_writes_a_cleaned_line() {
        let pool = scripted_aux_pool(Ok("\"Run the parser's tests.\"".to_owned()));
        assert_eq!(
            write_line(
                &pool,
                "cargo nextest run -p parser",
                Some("Let me test it.")
            )
            .await
            .as_deref(),
            Some("Run the parser's tests"),
        );
    }

    #[tokio::test]
    async fn a_refusal_leaves_no_line() {
        let pool = scripted_aux_pool(Err("timed out".to_owned()));
        assert_eq!(write_line(&pool, "ls", None).await, None);
    }
}
