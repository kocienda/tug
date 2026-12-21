//! The follower that reads a session's arc statement when its answer ends.
//!
//! A session that lays out a run of arcs states it in its answer, as a
//! `tugarcs` fence or as whole `/arc <name> @<brief>` command lines. The
//! supervisor's merger sends the session id here at the live edge where a
//! turn ends (never for a replayed, cancelled or API-error turn), and this
//! reads the turn that ended from the session's transcript and hands the
//! statement it makes to `tugarc_core::statement::state_arcs`, which queues
//! the arcs on their cycle and appends the one `arcs.stated` work line the
//! work-log follower turns into a fact.
//!
//! The transcript, not the frames the merger forwards, is what is read: the
//! bridge sends a turn's settled text only for its last message, and sends
//! every block again on a reconnect, so text written before a tool call
//! would be missed and a reconnect would read a statement twice. The
//! transcript holds every assistant block of the turn once.
//!
//! **A private session states nothing**, and its words never reach the
//! core. Only a registry-open project is written to, so an `apptest-`
//! instance never writes the user's records. Nothing is sent to the card:
//! the cycle's file watch redraws it when the record moves.

use std::path::PathBuf;
use std::sync::Arc;

use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use tracing::{Level, debug, info, warn};
use tugarc_core::statement::{Stated, holds_fence, read_answer, state_arcs};
use tugarc_core::work_log::{By, Privacy};
use tugcore::instance::Paths;
use tugcore::session_transcript::{self, Transcript};

use super::workspace_registry::WorkspaceRegistry;
use crate::session_ledger::SessionLedger;

/// What the follower needs to run.
pub struct StatementContext {
    pub registry: Arc<WorkspaceRegistry>,
    pub sessions: Arc<SessionLedger>,
    pub cancel: CancellationToken,
}

/// A turn that ended: the session it is in and when it ended, which is how
/// the follower reads that turn rather than whatever turn the transcript
/// ends on by the time the tick is read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TurnEnded {
    pub session: String,
    /// Milliseconds since the epoch.
    pub ended_at_ms: i64,
}

/// Read each session whose turn ended, as the merger names them, and state
/// the arcs its answer declares.
pub async fn run_statement_follower(
    ctx: StatementContext,
    mut ticks: mpsc::UnboundedReceiver<TurnEnded>,
) {
    loop {
        let tick = tokio::select! {
            _ = ctx.cancel.cancelled() => {
                debug!("statement follower shutting down");
                return;
            }
            received = ticks.recv() => match received {
                Some(tick) => tick,
                None => return,
            },
        };
        let session = tick.session.clone();
        let roots: Vec<PathBuf> = ctx
            .registry
            .project_dirs()
            .into_iter()
            .map(|(root, _)| root)
            .collect();
        let ledger = Arc::clone(&ctx.sessions);
        match tokio::task::spawn_blocking(move || {
            read_tick(&ledger, &Paths::from_env(), &roots, &tick)
        })
        .await
        {
            Ok((segment, read)) => {
                let (level, what) = verdict(&read);
                if let Read::Failed(err) = &read {
                    warn!(session = %session, segment = %segment, error = %err, "{what}")
                } else if level == Level::WARN {
                    warn!(session = %session, segment = %segment, read = ?read, "{what}")
                } else if level == Level::INFO {
                    info!(session = %session, segment = %segment, read = ?read, "{what}")
                } else {
                    debug!(session = %session, segment = %segment, read = ?read, "{what}")
                }
            }
            Err(err) => warn!(session = %session, error = %err, "arc statement read failed"),
        }
    }
}

/// The level a read is logged at, and what the line says. A read that met
/// a `tugarcs` fence and applied nothing is at info, where the default log
/// keeps it, because a fence is the session saying a run was laid out; the
/// common answer, a turn that states nothing, stays at debug.
fn verdict(read: &Read) -> (Level, &'static str) {
    match read {
        Read::Failed(_) => (Level::WARN, "arc statement could not be applied"),
        Read::Stated(stated) if stated.refused.is_some() => (Level::INFO, "arc statement refused"),
        Read::Stated(_) => (Level::DEBUG, "arc statement applied"),
        Read::NoStatement { fenced: true } => {
            (Level::INFO, "arc statement fence read but nothing applied")
        }
        Read::NotOpen { fenced: true } => (
            Level::INFO,
            "arc statement fence read in a project not open here",
        ),
        _ => (Level::DEBUG, "no arc statement"),
    }
}

/// What reading one session's ended turn came to.
#[derive(Debug)]
enum Read {
    /// The session is private: nothing of it was read.
    Private,
    /// The session has no row in this instance's ledger.
    Unknown,
    /// The session's project is not open in this instance. `fenced` when
    /// the turn's text held a `tugarcs` fence all the same.
    NotOpen { fenced: bool },
    /// No transcript on disk, or one with no turn.
    NoTranscript,
    /// The turn's answer states no arcs. `fenced` when its text held a
    /// `tugarcs` fence all the same, which the reader could not take.
    NoStatement { fenced: bool },
    /// The statement was applied.
    Stated(Stated),
    /// The statement could not be applied.
    Failed(String),
}

/// Read the turn a tick says ended, and apply the statement it makes: the
/// segment that wrote it, and what reading it came to.
fn read_tick(
    ledger: &SessionLedger,
    paths: &Paths,
    roots: &[PathBuf],
    tick: &TurnEnded,
) -> (String, Read) {
    let segment = ended_segment(ledger, &tick.session, Some(tick.ended_at_ms));
    let read = state_session(ledger, paths, roots, &segment, Some(tick.ended_at_ms));
    (segment, read)
}

/// The segment of `key`'s line that wrote the turn ending at `ended_at_ms`.
///
/// `key` is the id the supervisor keys the card by, which is the card's
/// spawn id; once the card's line has rotated, the turn was written by the
/// line's live segment. A segment born after the turn ended did not write
/// it: the turn's end can set off a rotation, or close the card, before the
/// tick is read, so then the turn is the newest segment's born by then. An
/// id the ledger knows no line for is read as itself.
fn ended_segment(ledger: &SessionLedger, key: &str, ended_at_ms: Option<i64>) -> String {
    let born_by_then = |row: &crate::session_ledger::SessionRow| {
        ended_at_ms.is_none_or(|end| row.created_at <= end)
    };
    let live = ledger.live_segment_of(key).ok().flatten();
    if let Some(live) = live
        && ledger
            .get(&live)
            .ok()
            .flatten()
            .is_some_and(|row| born_by_then(&row))
    {
        return live;
    }
    ledger
        .line_segments_of(key)
        .iter()
        .filter_map(|id| ledger.get(id).ok().flatten())
        .filter(born_by_then)
        .max_by_key(|row| (row.created_at, row.last_used_at))
        .map(|row| row.session_id)
        .unwrap_or_else(|| key.to_owned())
}

/// Read the turn of session `session` that ended at `ended_at_ms`, or its
/// last turn when no time is given, and apply the statement it makes, in a
/// project among `roots`.
fn state_session(
    ledger: &SessionLedger,
    paths: &Paths,
    roots: &[PathBuf],
    session: &str,
    ended_at_ms: Option<i64>,
) -> Read {
    if ledger.is_session_private(session).unwrap_or(true) {
        return Read::Private;
    }
    let Ok(Some(row)) = ledger.get(session) else {
        return Read::Unknown;
    };
    let project_dir = PathBuf::from(&row.project_dir);
    // A segment on an engine this build does not know has no transcript here.
    let path = row.known_engine().map(|engine| {
        tugcore::transcript_source::history_path(
            engine,
            ledger.history_roots(),
            &row.project_dir,
            session,
        )
    });
    let ended = path
        .filter(|path| path.is_file())
        .and_then(|path| ended_turn_text(&session_transcript::read(&path), ended_at_ms));
    if !super::work_log::is_open(paths, roots, &project_dir) {
        return Read::NotOpen {
            fenced: ended.is_some_and(|(_, text)| holds_fence(&text)),
        };
    }
    let Some((turn, text)) = ended else {
        return Read::NoTranscript;
    };
    // The cheap test first: most answers name no arc at all.
    let fenced = holds_fence(&text);
    if !text.contains("/arc") && !fenced {
        return Read::NoStatement { fenced: false };
    }
    let Some((statement, warnings)) = read_answer(&text) else {
        return Read::NoStatement { fenced };
    };
    for warning in &warnings {
        debug!(session, warning = %warning, "arc statement repaired");
    }
    let by = By {
        session: Some(session.to_owned()),
        turn: Some(turn),
        privacy: Privacy::Public,
        segments: ledger
            .line_segments_of(session)
            .into_iter()
            .filter(|id| id != session)
            .collect(),
    };
    match state_arcs(paths, &project_dir, &statement, &by) {
        Ok(stated) => Read::Stated(stated),
        Err(err) => Read::Failed(err.to_string()),
    }
}

/// The number and assistant text, every block of it joined by a blank line,
/// of the turn that ended at `ended_at_ms`: the last turn opened before it.
/// A turn opened after it is a later turn the tick does not name. With no
/// time, or no turn that carries one, it is the last turn. `None` for a
/// transcript with no such turn.
fn ended_turn_text(transcript: &Transcript, ended_at_ms: Option<i64>) -> Option<(u32, String)> {
    let opened_by_then = |turn: &&session_transcript::Turn| {
        let opened = turn
            .opened_at
            .as_deref()
            .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
            .map(|t| t.timestamp_millis());
        match (ended_at_ms, opened) {
            (Some(end), Some(opened)) => opened <= end,
            _ => true,
        }
    };
    let turn = transcript.turns.iter().rev().find(opened_by_then)?;
    let number = u32::try_from(turn.number).ok()?;
    Some((number, turn.assistant.join("\n\n")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::TempDir;
    use tugarc_core::cycle::{NewEntry, add_entry, add_sketch, create_cycle, cycles};
    use tugarc_core::work_log::{WorkKind, read_lines, work_log_path};
    use tugcore::claude_home::ClaudeHome;

    const SESSION: &str = "0f3c1e5a-9b27-4c1d-8e36-5a7f2d4b6c90";

    struct Scratch {
        _temp: TempDir,
        repo: PathBuf,
        paths: Paths,
        ledger: SessionLedger,
        cycle: String,
    }

    /// A project with one cycle holding brief `a` in a free entry,
    /// briefs `b` and `c` on disk, and a ledger row for [`SESSION`].
    fn scratch() -> Scratch {
        let temp = TempDir::new().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let repo = root.join("repo");
        fs::create_dir_all(repo.join("briefs")).unwrap();
        for stem in ["a", "b", "c"] {
            fs::write(
                repo.join(format!("briefs/{stem}-brief.md")),
                format!("# {stem}\n"),
            )
            .unwrap();
        }
        let paths = Paths::under(&root.join("state"));
        let cycle = create_cycle(&paths, &repo, "Run", None).unwrap().id;
        let dir = tugarc_core::documents_dir(&repo, "seed");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("sketch.md"), "# Sketch\n\nseed\n").unwrap();
        let sketch = tugarc_core::sketch::record_arc_sketch(
            &paths,
            &repo,
            "seed",
            &By::none(),
            tugarc_core::sketch::Written::AtTheTime,
        )
        .unwrap()
        .id;
        add_sketch(&paths, &repo, &cycle, &sketch, None).unwrap();
        add_entry(
            &paths,
            &repo,
            &cycle,
            NewEntry {
                brief: "briefs/a-brief.md".into(),
                from: vec!["A".into()],
                ..NewEntry::default()
            },
        )
        .unwrap();
        let ledger =
            SessionLedger::open_in_memory_with_home(ClaudeHome::at(root.join("claude"))).unwrap();
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                SESSION,
                "ws",
                repo.to_str().unwrap(),
                "card-0",
                1_000,
                "line-0",
                None,
            )
            .unwrap();
        Scratch {
            _temp: temp,
            repo,
            paths,
            ledger,
            cycle,
        }
    }

    impl Scratch {
        /// Write the session's transcript, one JSON record per line.
        fn transcript(&self, records: &[serde_json::Value]) {
            self.transcript_of(SESSION, records);
        }

        /// Write `session`'s transcript, one JSON record per line.
        fn transcript_of(&self, session: &str, records: &[serde_json::Value]) {
            let path = tugcore::transcript_source::history_path(
                tugcore::engine::Engine::Claude,
                self.ledger.history_roots(),
                self.repo.to_str().unwrap(),
                session,
            );
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            let text: Vec<String> = records.iter().map(|r| r.to_string()).collect();
            fs::write(path, text.join("\n") + "\n").unwrap();
        }

        fn read(&self) -> Read {
            state_session(
                &self.ledger,
                &self.paths,
                std::slice::from_ref(&self.repo),
                SESSION,
                None,
            )
        }

        /// The arc names the cycle's entries carry, in entry order.
        fn named(&self) -> Vec<String> {
            let record = cycles(&self.paths, &self.repo)
                .into_iter()
                .find(|c| c.id == self.cycle)
                .unwrap();
            record
                .entries
                .iter()
                .filter_map(|e| e.arc_name.clone())
                .collect()
        }

        fn stated_lines(&self) -> Vec<tugarc_core::work_log::WorkLine> {
            let text =
                fs::read_to_string(work_log_path(&self.paths, &self.repo)).unwrap_or_default();
            read_lines(&text)
                .into_iter()
                .filter(|l| l.kind == WorkKind::ArcsStated)
                .collect()
        }
    }

    fn user(text: &str) -> serde_json::Value {
        serde_json::json!({"type": "user", "message": {"role": "user", "content": text}})
    }

    fn says(text: &str) -> serde_json::Value {
        serde_json::json!({"type": "assistant", "message": {"role": "assistant",
            "content": [{"type": "text", "text": text}]}})
    }

    fn calls_a_tool() -> serde_json::Value {
        serde_json::json!({"type": "assistant", "message": {"role": "assistant",
            "content": [{"type": "tool_use", "id": "t1", "name": "Bash", "input": {"command": "ls"}}]}})
    }

    fn tool_answer() -> serde_json::Value {
        serde_json::json!({"type": "user", "message": {"role": "user",
            "content": [{"type": "tool_result", "tool_use_id": "t1", "content": "ok"}]}})
    }

    const FENCE: &str = "The run:\n\n```tugarcs\n{\"tugarcs\": 1, \"arcs\": [\n  \
        {\"name\": \"alpha\", \"brief\": \"briefs/a-brief.md\"},\n  \
        {\"name\": \"beta\", \"brief\": \"briefs/b-brief.md\"}\n]}\n```";

    #[test]
    fn a_public_sessions_fence_queues_its_arcs_and_leaves_one_line() {
        let s = scratch();
        s.transcript(&[
            user("lay out the run"),
            says("one moment"),
            user("go on"),
            says(FENCE),
        ]);
        assert!(matches!(s.read(), Read::Stated(_)));
        assert_eq!(s.named(), ["alpha", "beta"]);
        let lines = s.stated_lines();
        assert_eq!(lines.len(), 1, "one line for one statement");
        assert_eq!(lines[0].session.as_deref(), Some(SESSION));
        assert_eq!(lines[0].turn, Some(2), "the transcript's own turn number");

        // The same answer read again is the same statement: nothing more.
        assert!(matches!(s.read(), Read::Stated(_)));
        assert_eq!(s.stated_lines().len(), 1);
    }

    #[test]
    fn text_before_a_tool_call_is_read() {
        let s = scratch();
        s.transcript(&[
            user("lay out the run"),
            says(FENCE),
            calls_a_tool(),
            tool_answer(),
            says("Done."),
        ]);
        assert!(matches!(s.read(), Read::Stated(_)));
        assert_eq!(s.named(), ["alpha", "beta"]);
    }

    #[test]
    fn only_the_last_turn_is_read() {
        let s = scratch();
        s.transcript(&[
            user("lay out the run"),
            says(FENCE),
            user("thanks"),
            says("You are welcome."),
        ]);
        assert!(matches!(s.read(), Read::NoStatement { fenced: false }));
        assert!(s.named().is_empty());
        assert!(s.stated_lines().is_empty());
    }

    #[test]
    fn the_turn_the_tick_names_is_read_not_a_later_one() {
        let s = scratch();
        let at = |text: &str, stamp: &str| {
            let mut record = user(text);
            record["timestamp"] = serde_json::json!(stamp);
            record
        };
        s.transcript(&[
            at("lay out the run", "2026-11-28T10:00:00.000Z"),
            says(FENCE),
            at("thanks", "2026-11-28T10:05:00.000Z"),
        ]);
        // The tick for the first turn is read after the user has already
        // typed the next prompt.
        let ended = chrono::DateTime::parse_from_rfc3339("2026-11-28T10:01:00.000Z")
            .unwrap()
            .timestamp_millis();
        let read = state_session(
            &s.ledger,
            &s.paths,
            std::slice::from_ref(&s.repo),
            SESSION,
            Some(ended),
        );
        assert!(matches!(read, Read::Stated(_)), "{read:?}");
        assert_eq!(s.named(), ["alpha", "beta"]);
        assert_eq!(s.stated_lines()[0].turn, Some(1));
    }

    #[test]
    fn a_private_sessions_fence_writes_nothing() {
        let s = scratch();
        s.ledger.set_session_private(SESSION, true).unwrap();
        s.transcript(&[user("lay out the run"), says(FENCE)]);
        assert!(matches!(s.read(), Read::Private));
        assert!(s.named().is_empty());
        assert!(s.stated_lines().is_empty());
        assert!(
            tugarc_core::statement::statements(&s.paths, &s.repo).is_empty(),
            "no statement record either"
        );
    }

    #[test]
    fn an_answer_with_no_statement_writes_nothing() {
        let s = scratch();
        s.transcript(&[
            user("how do I open one?"),
            says("Type `/arc alpha @briefs/a-brief.md` in the composer to open it."),
        ]);
        assert!(matches!(s.read(), Read::NoStatement { fenced: false }));
        assert!(s.named().is_empty());
        assert!(s.stated_lines().is_empty());
    }

    /// An arc's later stage session the user keeps talking in: the card was
    /// spawned as [`SESSION`] (the door), and the line has since rotated to
    /// a stage segment whose own Claude session wrote the turn.
    const STAGE: &str = "7d2b9e41-3c55-4f0a-a1d8-6b0e2f9c4a13";

    /// Record [`STAGE`] on the door's line, born at `created_at`.
    fn rotate_to_stage(s: &Scratch, created_at: i64) {
        s.ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                STAGE,
                "ws",
                s.repo.to_str().unwrap(),
                "card-0",
                created_at,
                "line-0",
                None,
            )
            .unwrap();
    }

    #[test]
    fn a_turn_ended_in_a_later_segment_states_from_that_segments_transcript() {
        let s = scratch();
        rotate_to_stage(&s, 2_000);
        // The door's transcript ends on its own last turn, which states
        // nothing; the stage's ends on the fence.
        s.transcript(&[user("open the arc"), says("Opened.")]);
        s.transcript_of(STAGE, &[user("lay out the run"), says(FENCE)]);

        // The tick the supervisor's merger sends at the turn's end: its
        // ledger is keyed by the card's spawn id, which is the door's.
        let tick = TurnEnded {
            session: SESSION.to_owned(),
            ended_at_ms: tugcore::session_index::now_ms(),
        };
        let (segment, read) = read_tick(&s.ledger, &s.paths, std::slice::from_ref(&s.repo), &tick);
        assert_eq!(segment, STAGE);
        assert!(matches!(read, Read::Stated(_)), "{read:?}");
        assert_eq!(s.named(), ["alpha", "beta"]);
        let lines = s.stated_lines();
        assert_eq!(lines.len(), 1);
        assert_eq!(
            lines[0].session.as_deref(),
            Some(STAGE),
            "the statement is the stage segment's, which wrote it"
        );
        let records = tugarc_core::statement::statements(&s.paths, &s.repo);
        assert_eq!(records.len(), 1, "one record for the line");
        assert_eq!(records[0].session, STAGE);
    }

    #[test]
    fn a_segment_born_after_the_turn_ended_did_not_write_it() {
        let s = scratch();
        // The door's last turn states the run, and its end seats the stage
        // on the card before the follower reads the tick.
        s.transcript(&[user("lay out the run"), says(FENCE)]);
        rotate_to_stage(&s, 3_000);
        s.transcript_of(STAGE, &[]);
        let tick = TurnEnded {
            session: SESSION.to_owned(),
            ended_at_ms: 2_000,
        };
        let (segment, read) = read_tick(&s.ledger, &s.paths, std::slice::from_ref(&s.repo), &tick);
        assert_eq!(segment, SESSION, "the door wrote the turn");
        assert!(matches!(read, Read::Stated(_)), "{read:?}");
        assert_eq!(s.named(), ["alpha", "beta"]);
        assert_eq!(s.stated_lines()[0].session.as_deref(), Some(SESSION));
    }

    #[test]
    fn a_fence_that_applies_nothing_is_logged_at_info() {
        let s = scratch();
        s.transcript(&[
            user("lay out the run"),
            says("The run:\n\n```tugarcs\n{\"tugarcs\": 1, \"arcs\": [\n```"),
        ]);
        let read = s.read();
        assert!(
            matches!(read, Read::NoStatement { fenced: true }),
            "{read:?}"
        );
        assert_eq!(verdict(&read).0, Level::INFO);
    }

    #[test]
    fn a_read_with_no_fence_is_logged_at_debug() {
        let s = scratch();
        s.transcript(&[user("thanks"), says("You are welcome.")]);
        assert_eq!(verdict(&s.read()).0, Level::DEBUG);
        assert_eq!(verdict(&Read::NotOpen { fenced: false }).0, Level::DEBUG);
        assert_eq!(verdict(&Read::Private).0, Level::DEBUG);
    }

    #[test]
    fn an_applied_statement_is_debug_and_a_failure_is_a_warning() {
        let s = scratch();
        s.transcript(&[user("lay out the run"), says(FENCE)]);
        assert_eq!(verdict(&s.read()).0, Level::DEBUG);
        assert_eq!(verdict(&Read::Failed("disk".into())).0, Level::WARN);
    }

    #[test]
    fn a_project_that_is_not_open_is_refused() {
        let s = scratch();
        s.transcript(&[user("lay out the run"), says(FENCE)]);
        let elsewhere = s.repo.parent().unwrap().join("other");
        fs::create_dir_all(&elsewhere).unwrap();
        assert!(matches!(
            state_session(
                &s.ledger,
                &s.paths,
                std::slice::from_ref(&elsewhere),
                SESSION,
                None
            ),
            Read::NotOpen { fenced: true }
        ));
        assert!(s.named().is_empty());
        assert!(s.stated_lines().is_empty());
        // The fence it could not apply is logged where it can be seen.
        let read = state_session(&s.ledger, &s.paths, &[elsewhere], SESSION, None);
        assert_eq!(verdict(&read).0, Level::INFO);
    }
}
