//! The engine switch's two readings of a line's runs ([P14], [P16]).
//!
//! A line that moved between engines is a sequence of runs, each a stretch of
//! time one segment held the line. Two questions read that record: a replay
//! asks for every run in order, and a switch asks which turns the incoming
//! segment did not see. Both are answered here from the runs alone, so the
//! I/O around them (the ledger, the history door) stays in the supervisor.

use crate::session_ledger::LineRun;

/// The window every Codex turn of the 0.179.0 capture reported
/// (`capabilities-codex/0.179.0/traffic.jsonl`). A recorded value, not a
/// constant of the engine: it is read only when no Codex model has reported
/// a window on this ledger, because Codex names none before a turn (the
/// capture's `context-window` probe).
pub(super) const CODEX_RECORDED_WINDOW_TOKENS: usize = 258_400;

/// The window Claude Code's models have reported at their smallest, read
/// only when no Claude model has reported one on this ledger.
pub(super) const CLAUDE_RECORDED_WINDOW_TOKENS: usize = 200_000;

/// The window a handover into `engine` is sized against: `reported`, the one
/// the ledger holds for the incoming model or its engine, and without one
/// the engine's recorded value.
pub(super) fn window_for(engine: tugcore::engine::Engine, reported: Option<i64>) -> usize {
    match reported.and_then(|window| usize::try_from(window).ok()) {
        Some(window) if window > 0 => window,
        _ => match engine {
            tugcore::engine::Engine::Codex => CODEX_RECORDED_WINDOW_TOKENS,
            tugcore::engine::Engine::Claude => CLAUDE_RECORDED_WINDOW_TOKENS,
        },
    }
}

/// One turn handed to the incoming engine, as `engine_handover` carries it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub(super) struct HandoverTurn {
    pub role: &'static str,
    pub text: String,
}

/// One run to read for a handover: its segment and engine, and the window of
/// time its turns opened in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct RunWindow {
    pub session_id: String,
    pub engine: String,
    pub since: i64,
    pub until: Option<i64>,
}

/// The replay lineage of a line with runs: one entry per run, oldest first,
/// `{ sessionId, engine, since, until? }`, `until` absent on the open run.
/// `None` for a line with no runs, which replays by its fork edges as before.
pub(super) fn runs_lineage(runs: &[LineRun]) -> Option<Vec<serde_json::Value>> {
    if runs.is_empty() {
        return None;
    }
    Some(
        windows(runs)
            .into_iter()
            .map(|run| {
                let mut entry = serde_json::Map::new();
                entry.insert("sessionId".into(), serde_json::json!(run.session_id));
                entry.insert("engine".into(), serde_json::json!(run.engine));
                entry.insert("since".into(), serde_json::json!(run.since));
                if let Some(until) = run.until {
                    entry.insert("until".into(), serde_json::json!(until));
                }
                serde_json::Value::Object(entry)
            })
            .collect(),
    )
}

fn windows(runs: &[LineRun]) -> Vec<RunWindow> {
    runs.iter()
        .enumerate()
        .map(|(i, run)| RunWindow {
            session_id: run.session_id.clone(),
            engine: run.engine.clone(),
            since: run.started_at,
            until: runs.get(i + 1).map(|next| next.started_at),
        })
        .collect()
}

/// The runs whose turns a switch hands to `incoming`, read after the switch's
/// own run is written (so the last run is the incoming segment's, and is
/// skipped): every run after the incoming segment's last earlier run, or every
/// earlier run when the incoming segment never held the line.
pub(super) fn handover_runs(runs: &[LineRun], incoming: &str) -> Vec<RunWindow> {
    let all = windows(runs);
    let Some((_, prior)) = all.split_last() else {
        return Vec::new();
    };
    let from = prior
        .iter()
        .rposition(|run| run.session_id == incoming)
        .map(|i| i + 1)
        .unwrap_or(0);
    prior[from..]
        .iter()
        .filter(|run| run.session_id != incoming)
        .cloned()
        .collect()
}

/// A run's turns: those of `transcript` whose opening user record's timestamp
/// falls in `[since, until)`. A turn with no readable timestamp is kept, since
/// nothing says it belongs to another run.
pub(super) fn turns_in_window(
    transcript: &tugcore::session_transcript::Transcript,
    since: i64,
    until: Option<i64>,
) -> Vec<HandoverTurn> {
    let mut out = Vec::new();
    for turn in &transcript.turns {
        if let Some(at) = turn.opened_at.as_deref().and_then(timestamp_ms)
            && (at < since || until.is_some_and(|until| at >= until))
        {
            continue;
        }
        if !turn.user.trim().is_empty() {
            out.push(HandoverTurn {
                role: "user",
                text: turn.user.clone(),
            });
        }
        if !turn.assistant.is_empty() {
            out.push(HandoverTurn {
                role: "assistant",
                text: turn.assistant.join("\n"),
            });
        }
    }
    out
}

fn timestamp_ms(raw: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(raw)
        .ok()
        .map(|at| at.timestamp_millis())
}

/// Tokens at four characters each.
pub(super) fn estimate_tokens(turns: &[HandoverTurn]) -> usize {
    turns.iter().map(|t| t.text.chars().count()).sum::<usize>() / 4
}

/// The handover is too large when it passes half the incoming model's window.
pub(super) fn over_budget(turns: &[HandoverTurn], window_tokens: usize) -> bool {
    estimate_tokens(turns) > window_tokens / 2
}

/// The turns as one text, for the summary job.
pub(super) fn render_for_summary(turns: &[HandoverTurn]) -> String {
    let mut out = String::new();
    for turn in turns {
        out.push_str(if turn.role == "user" {
            "## user\n"
        } else {
            "## assistant\n"
        });
        out.push_str(&turn.text);
        out.push_str("\n\n");
    }
    out
}

/// The newest turns that fit in half of `window_tokens`, led by a user turn
/// saying how many earlier turns were left out. Used when the summary job
/// cannot answer.
pub(super) fn trim_to_fit(turns: &[HandoverTurn], window_tokens: usize) -> Vec<HandoverTurn> {
    let budget_chars = (window_tokens / 2) * 4;
    let mut used = 0usize;
    let mut keep = 0usize;
    for turn in turns.iter().rev() {
        let len = turn.text.chars().count();
        if used + len > budget_chars {
            break;
        }
        used += len;
        keep += 1;
    }
    let dropped = turns.len() - keep;
    let mut out = Vec::with_capacity(keep + 1);
    if dropped > 0 {
        out.push(HandoverTurn {
            role: "user",
            text: format!(
                "({dropped} earlier {} of this conversation {} left out to fit.)",
                if dropped == 1 { "turn" } else { "turns" },
                if dropped == 1 { "was" } else { "were" },
            ),
        });
    }
    out.extend_from_slice(&turns[dropped..]);
    out
}

/// The handover as it can be sent at once: the turns whole when they fit in
/// half the window, and past that the newest that fit.
pub(super) fn fitted(turns: &[HandoverTurn], window_tokens: usize) -> Vec<HandoverTurn> {
    if over_budget(turns, window_tokens) {
        trim_to_fit(turns, window_tokens)
    } else {
        turns.to_vec()
    }
}

/// The handover as it is sent: the turns whole when they fit in half the
/// window; past that a summary from `pool`'s `handover_summary` job, and when
/// that cannot answer, the newest turns that fit.
pub(super) async fn sized(
    turns: Vec<HandoverTurn>,
    window_tokens: usize,
    pool: Option<&std::sync::Arc<crate::shared_agent::SharedAgentPool>>,
) -> (Vec<HandoverTurn>, Option<String>) {
    if !over_budget(&turns, window_tokens) {
        return (turns, None);
    }
    let summary = match pool {
        Some(pool) => pool
            .run("handover_summary", render_for_summary(&turns))
            .await
            .ok()
            .and_then(|answer| summary_of(&answer)),
        None => None,
    };
    match summary {
        Some(summary) => (Vec::new(), Some(summary)),
        None => (trim_to_fit(&turns, window_tokens), None),
    }
}

/// The summary in the job's `{"summary": …}` answer, or `None` for an answer
/// that is not that shape or says nothing.
fn summary_of(answer: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(answer.trim()).ok()?;
    let summary = value.get("summary")?.as_str()?.trim();
    (!summary.is_empty()).then(|| summary.to_owned())
}

/// The `engine_handover` frame body for `tugcode`.
pub(super) fn handover_payload(
    tug_session_id: &str,
    turns: &[HandoverTurn],
    summary: Option<&str>,
) -> serde_json::Value {
    let mut body = serde_json::json!({
        "type": "engine_handover",
        "tug_session_id": tug_session_id,
        "turns": turns,
    });
    if let Some(summary) = summary {
        body["summary"] = serde_json::json!(summary);
    }
    body
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(session: &str, engine: &str, at: i64) -> LineRun {
        LineRun {
            session_id: session.into(),
            engine: engine.into(),
            started_at: at,
        }
    }

    #[test]
    fn switch_lineage_names_each_run_with_its_window() {
        let runs = [
            run("A", "claude", 10),
            run("B", "codex", 20),
            run("A", "claude", 30),
        ];
        let lineage = runs_lineage(&runs).expect("a lineage");
        assert_eq!(
            lineage,
            vec![
                serde_json::json!({"sessionId": "A", "engine": "claude", "since": 10, "until": 20}),
                serde_json::json!({"sessionId": "B", "engine": "codex", "since": 20, "until": 30}),
                serde_json::json!({"sessionId": "A", "engine": "claude", "since": 30}),
            ]
        );
        assert!(runs_lineage(&[]).is_none());
    }

    #[test]
    fn switch_back_hands_only_the_runs_since_the_incoming_segment_left() {
        // A, then B, then A resumed, then B again: B sees only A's last run.
        let runs = [
            run("A", "claude", 10),
            run("B", "codex", 20),
            run("A", "claude", 30),
            run("B", "codex", 40),
        ];
        let handed = handover_runs(&runs, "B");
        assert_eq!(
            handed,
            vec![RunWindow {
                session_id: "A".into(),
                engine: "claude".into(),
                since: 30,
                until: Some(40),
            }]
        );
    }

    #[test]
    fn switch_to_a_new_segment_hands_every_earlier_run() {
        let runs = [run("A", "claude", 10), run("B", "codex", 20)];
        let handed = handover_runs(&runs, "B");
        assert_eq!(handed.len(), 1);
        assert_eq!(handed[0].session_id, "A");
        assert_eq!(handed[0].until, Some(20));
    }

    #[test]
    fn a_window_is_the_reported_one_and_else_the_engines_recorded_value() {
        use tugcore::engine::Engine;
        assert_eq!(window_for(Engine::Codex, Some(500_000)), 500_000);
        assert_eq!(
            window_for(Engine::Codex, None),
            CODEX_RECORDED_WINDOW_TOKENS
        );
        assert_eq!(
            window_for(Engine::Claude, None),
            CLAUDE_RECORDED_WINDOW_TOKENS
        );
        assert_eq!(
            window_for(Engine::Codex, Some(0)),
            CODEX_RECORDED_WINDOW_TOKENS
        );
    }

    fn transcript(turns: &[(&str, &str, &str)]) -> tugcore::session_transcript::Transcript {
        tugcore::session_transcript::Transcript {
            turns: turns
                .iter()
                .enumerate()
                .map(|(i, (at, user, said))| tugcore::session_transcript::Turn {
                    number: i + 1,
                    user: (*user).into(),
                    assistant: vec![(*said).into()],
                    opened_at: Some((*at).into()),
                })
                .collect(),
            last_timestamp: None,
        }
    }

    #[test]
    fn switch_window_keeps_only_the_turns_opened_inside_it() {
        let t = transcript(&[
            ("2026-12-21T10:00:00.000Z", "first", "one"),
            ("2026-12-21T10:05:00.000Z", "second", "two"),
            ("2026-12-21T10:10:00.000Z", "third", "three"),
        ]);
        let since = timestamp_ms("2026-12-21T10:05:00.000Z").unwrap();
        let until = timestamp_ms("2026-12-21T10:10:00.000Z").unwrap();
        let turns = turns_in_window(&t, since, Some(until));
        assert_eq!(
            turns,
            vec![
                HandoverTurn {
                    role: "user",
                    text: "second".into()
                },
                HandoverTurn {
                    role: "assistant",
                    text: "two".into()
                },
            ]
        );
    }

    #[test]
    fn switch_trim_keeps_the_newest_turns_and_counts_the_rest() {
        let turns: Vec<HandoverTurn> = (0..10)
            .map(|i| HandoverTurn {
                role: "user",
                text: format!("{i}").repeat(400),
            })
            .collect();
        // Half of a 400-token window is 800 characters: two turns fit.
        assert!(over_budget(&turns, 400));
        let trimmed = trim_to_fit(&turns, 400);
        assert_eq!(trimmed.len(), 3);
        assert_eq!(
            trimmed[0].text,
            "(8 earlier turns of this conversation were left out to fit.)"
        );
        assert_eq!(trimmed[1].text, "8".repeat(400));
        assert_eq!(trimmed[2].text, "9".repeat(400));
        assert!(!over_budget(&turns, CLAUDE_RECORDED_WINDOW_TOKENS));
    }

    fn summary_pool(
        answer: Result<String, String>,
    ) -> std::sync::Arc<crate::shared_agent::SharedAgentPool> {
        crate::shared_agent::SharedAgentPool::new(
            crate::shared_agent::AgentSpec {
                name: "overview",
                model: std::sync::Arc::new(|| "test-model".to_string()),
                jobs: crate::feeds::overview_agent::OVERVIEW_AGENT_JOBS,
                max_workers: 1,
            },
            crate::shared_agent::test_support::FakeSpawner::always(answer)
                as std::sync::Arc<dyn crate::shared_agent::AgentWorkerSpawner>,
        )
    }

    fn long_history() -> Vec<HandoverTurn> {
        (0..10)
            .map(|i| HandoverTurn {
                role: if i % 2 == 0 { "user" } else { "assistant" },
                text: format!("{i}").repeat(400),
            })
            .collect()
    }

    #[tokio::test]
    async fn switch_past_the_threshold_hands_over_the_summary() {
        let pool = summary_pool(Ok(r#"{"summary": "the gist"}"#.to_string()));
        let (turns, summary) = sized(long_history(), 400, Some(&pool)).await;
        assert!(turns.is_empty());
        assert_eq!(summary.as_deref(), Some("the gist"));
    }

    #[tokio::test]
    async fn switch_whose_summary_fails_trims_with_the_count_line() {
        for answer in [
            Err("model down".to_string()),
            Ok("Sure! Here is a summary.".to_string()),
        ] {
            let pool = summary_pool(answer);
            let (turns, summary) = sized(long_history(), 400, Some(&pool)).await;
            assert!(summary.is_none());
            assert_eq!(turns.len(), 3);
            assert!(turns[0].text.starts_with("(8 earlier turns"));
        }
    }

    #[tokio::test]
    async fn switch_under_the_threshold_hands_every_turn_without_asking() {
        let pool = summary_pool(Err("never asked".to_string()));
        let history = long_history();
        let (turns, summary) =
            sized(history.clone(), CLAUDE_RECORDED_WINDOW_TOKENS, Some(&pool)).await;
        assert_eq!(turns, history);
        assert!(summary.is_none());
    }

    #[test]
    fn switch_payload_is_the_engine_handover_verb() {
        let turns = [HandoverTurn {
            role: "user",
            text: "hi".into(),
        }];
        let body = handover_payload("s1", &turns, None);
        assert_eq!(
            body,
            serde_json::json!({
                "type": "engine_handover",
                "tug_session_id": "s1",
                "turns": [{"role": "user", "text": "hi"}],
            })
        );
        let summarized = handover_payload("s1", &[], Some("gist"));
        assert_eq!(summarized["summary"], "gist");
    }
}
