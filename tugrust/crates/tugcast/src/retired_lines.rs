//! Carries a rejoined arc into the ledgers kept apart from `sessions.db`.
//!
//! [`crate::line_rejoin`] folds a split arc's later line into the one it was
//! opened on and keeps the later id in `retired_lines`. The file changes, the
//! shell exchanges, the search runs, the machine-wide session index and the
//! settings a page files by line are databases of their own and still name the
//! retired line. This moves them over, from that record.
//!
//! **Each ledger is finished on its own, and the record is closed only when
//! all of them are.** A launch cut short between two, a ledger that would not
//! open, one that could not be copied, or a change ledger another instance
//! owns leaves the record open, and the next launch does what is left. A
//! finished ledger costs that launch a lookup: the shell and refs ledgers
//! mark each line they have moved, and the others have no row to find.
//!
//! **A receipt is placed after the turn it followed.** While an arc was
//! split, its receipts went to the opening line and were anchored to the
//! opener's last turn, because nothing after it was on that line. On the
//! rejoined line the stage that was running when each was written is known,
//! so its anchor is read from there ([`crate::ink_backfill::Seats`]).

use std::collections::{HashMap, HashSet};

use tugbank_core::TugbankClient;

use crate::ink_backfill::Seats;
use crate::refs_ledger::{RefsLedger, RefsLedgerError};
use crate::session_ledger::{LedgerError, SessionLedger};
use crate::shell_ledger::{ShellLedger, ShellLedgerError};

/// The settings domains a card's page keys by line: its `/btw` history and
/// the context it has staged (`SIDE_QUESTIONS_DOMAIN` and
/// `PENDING_CONTEXT_DOMAIN` in `tugdeck/src/settings-api.ts`).
const LINE_KEYED_DOMAINS: [&str; 2] = ["dev.tugapp.side-questions", "dev.tugapp.pending-context"];

/// A line folded into another, and the line it became.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RetiredLine {
    pub line_id: String,
    pub became: String,
}

impl RetiredLine {
    /// The name an ink ledger marks this line's move done under.
    pub(crate) fn pass_name(&self) -> String {
        format!("rejoin-line-{}", self.line_id)
    }
}

/// A ledger this pass changes, named so the caller can copy it first.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Follower {
    Changes,
    Shell,
    Refs,
    Index,
    Settings,
}

/// Move every other ledger's rows off the retired lines, and return whether
/// all of them are done.
///
/// `copy_first` is asked for each ledger that has something to change, before
/// it is changed; one it cannot copy is left as it is.
pub fn follow(
    sessions: &SessionLedger,
    shell: Option<&ShellLedger>,
    refs: Option<&RefsLedger>,
    settings: Option<&TugbankClient>,
    now: i64,
    mut copy_first: impl FnMut(Follower) -> bool,
) -> Result<bool, LedgerError> {
    let retired = sessions.retired_lines_to_follow()?;
    if retired.is_empty() {
        return Ok(true);
    }
    let mut seats = Seats::new(sessions);
    let mut all = true;
    let mut settle = |ledger: Follower, done: Result<bool, String>| {
        match done {
            Ok(true) => return,
            Ok(false) => tracing::warn!(?ledger, "rejoined arcs not carried over yet"),
            Err(error) => tracing::warn!(?ledger, error, "carrying rejoined arcs over failed"),
        }
        all = false;
    };

    settle(
        Follower::Changes,
        sessions
            .rejoin_file_events(|| copy_first(Follower::Changes))
            .map_err(|err| err.to_string()),
    );
    settle(
        Follower::Shell,
        shell.map_or(Ok(false), |shell| {
            follow_shell(shell, &retired, &mut seats, now, || {
                copy_first(Follower::Shell)
            })
            .map_err(|err| err.to_string())
        }),
    );
    settle(
        Follower::Refs,
        refs.map_or(Ok(false), |refs| {
            follow_refs(refs, &retired, &mut seats, now, || {
                copy_first(Follower::Refs)
            })
            .map_err(|err| err.to_string())
        }),
    );
    settle(
        Follower::Index,
        sessions
            .rejoin_index_rows(&retired, || copy_first(Follower::Index))
            .map_err(|err| err.to_string()),
    );
    settle(
        Follower::Settings,
        settings.map_or(Ok(false), |settings| {
            follow_settings(settings, &retired, || copy_first(Follower::Settings))
                .map_err(|err| err.to_string())
        }),
    );

    if all {
        sessions.mark_retired_lines_followed(now)?;
        tracing::info!(
            lines = retired.len(),
            "rejoined arcs carried over to every ledger"
        );
    }
    Ok(all)
}

/// The line each involved line's rows end on: a retired one's survivor, and a
/// survivor itself, whose own rows were anchored while it was alone.
fn ends_on<'a>(owed: &[&'a RetiredLine]) -> HashMap<&'a str, &'a str> {
    let survivors: HashSet<&str> = owed.iter().map(|line| line.became.as_str()).collect();
    survivors
        .into_iter()
        .map(|line| (line, line))
        .chain(
            owed.iter()
                .map(|line| (line.line_id.as_str(), line.became.as_str())),
        )
        .collect()
}

fn follow_shell(
    shell: &ShellLedger,
    retired: &[RetiredLine],
    seats: &mut Seats<'_>,
    now: i64,
    copy_first: impl FnOnce() -> bool,
) -> Result<bool, ShellLedgerError> {
    let mut owed = Vec::new();
    let mut changes = false;
    for line in retired {
        if !shell.backfill_done(&line.pass_name())? {
            changes |= shell.names_line(&line.line_id)?;
            owed.push(line);
        }
    }
    if owed.is_empty() {
        return Ok(true);
    }
    let ends_on = ends_on(&owed);
    let mut anchors = Vec::new();
    for row in shell.anchored_rows()? {
        if let Some(line) = ends_on.get(row.line_id.as_str())
            && let Some(anchor) =
                seats.corrected_anchor(line, &row.tug_session_id, row.at_ms, &row.anchor_msg_id)
        {
            anchors.push((row.id, anchor));
        }
    }
    if (changes || !anchors.is_empty()) && !copy_first() {
        return Ok(false);
    }
    shell.rejoin_lines(&owed, &anchors, now)?;
    Ok(true)
}

fn follow_refs(
    refs: &RefsLedger,
    retired: &[RetiredLine],
    seats: &mut Seats<'_>,
    now: i64,
    copy_first: impl FnOnce() -> bool,
) -> Result<bool, RefsLedgerError> {
    let mut owed = Vec::new();
    let mut changes = false;
    for line in retired {
        if !refs.backfill_done(&line.pass_name())? {
            changes |= refs.names_line(&line.line_id)?;
            owed.push(line);
        }
    }
    if owed.is_empty() {
        return Ok(true);
    }
    let ends_on = ends_on(&owed);
    let mut anchors = Vec::new();
    for run in refs.anchored_runs()? {
        if let Some(line) = ends_on.get(run.line_id.as_str())
            && let Some(anchor) =
                seats.corrected_anchor(line, &run.tug_session_id, run.at_ms, &run.anchor_msg_id)
        {
            anchors.push((run.line_id, anchor));
        }
    }
    if (changes || !anchors.is_empty()) && !copy_first() {
        return Ok(false);
    }
    refs.rejoin_lines(&owed, &anchors, now)?;
    Ok(true)
}

/// Refile what a page keeps under a retired line. The later line's value, the
/// newer state, replaces the one the surviving line holds.
fn follow_settings(
    settings: &TugbankClient,
    retired: &[RetiredLine],
    copy_first: impl FnOnce() -> bool,
) -> Result<bool, tugbank_core::Error> {
    let mut owed = Vec::new();
    for domain in LINE_KEYED_DOMAINS {
        for line in retired {
            if let Some(value) = settings.get(domain, &line.line_id)? {
                owed.push((domain, line, value));
            }
        }
    }
    if owed.is_empty() {
        return Ok(true);
    }
    if !copy_first() {
        return Ok(false);
    }
    for (domain, line, value) in owed {
        settings.set(domain, &line.became, value)?;
        settings.delete(domain, &line.line_id)?;
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::line_rejoin::{Fixture, HOME, LATER, MOVED, OPENING, ORDINARY, open};
    use crate::refs_ledger::NewRefsRun;
    use crate::session_ledger::FileEventRow;
    use crate::shell_ledger::{NewShellExchange, PrLinkRow};
    use rusqlite::Connection;
    use tugbank_core::Value;
    use tugcore::engine::Engine;

    /// The built session ledger with every ledger that follows it, on disk.
    struct Followers {
        fx: Fixture,
        shell: ShellLedger,
        refs: RefsLedger,
        settings: TugbankClient,
    }

    /// Each following database's file, and its tables that name a line.
    const FILES: [(&str, &[&str]); 4] = [
        ("sessions.db.changes", &["file_events"]),
        (
            "shell.db",
            &["shell_exchanges", "landing_watermarks", "pr_links"],
        ),
        ("refs.db", &["refs_runs"]),
        ("session_index.db", &["session_index"]),
    ];

    impl Followers {
        /// A split arc, a sound one and a directory move, each with a row in
        /// every ledger, at the moment a boot has rejoined the session ledger.
        fn new() -> Self {
            let fx = Fixture::new();
            fx.split_arc();
            fx.sound_lines();
            let transcript = |id: &str, said: &[(&str, &str)]| {
                let (dir, _) = tugcore::transcript_source::history_dir(
                    Engine::Claude,
                    fx.ledger.history_roots(),
                    "/proj",
                );
                std::fs::create_dir_all(&dir).unwrap();
                let body: String = said
                    .iter()
                    .map(|(id, at)| {
                        format!(
                            "{{\"type\":\"assistant\",\"timestamp\":\"1970-01-01T00:00:0{at}Z\",\
                             \"message\":{{\"id\":\"{id}\"}}}}\n"
                        )
                    })
                    .collect();
                std::fs::write(dir.join(format!("{id}.jsonl")), body).unwrap();
            };
            transcript("opener", &[("msg_OPENER", "1.500")]);
            transcript("implement", &[("msg_IMPL", "2.500"), ("msg_DONE", "2.900")]);
            transcript("audit", &[("msg_AUDIT", "3.500")]);

            let shell = ShellLedger::open(fx.dir.path().join("shell.db")).unwrap();
            let refs = RefsLedger::open(fx.dir.path().join("refs.db")).unwrap();
            let settings = TugbankClient::open(fx.dir.path().join("tugbank.db")).unwrap();
            for line in [OPENING, LATER, ORDINARY] {
                for domain in LINE_KEYED_DOMAINS {
                    settings
                        .set(domain, line, Value::String(format!("kept on {line}")))
                        .unwrap();
                }
            }
            for (session, line, at) in [
                ("opener", OPENING, 1_700),
                ("implement", LATER, 2_700),
                ("whole", ORDINARY, 1_800),
                ("home", HOME, 1_800),
                ("moved", MOVED, 2_800),
            ] {
                fx.ledger
                    .record_file_event(&FileEventRow {
                        tug_session_id: session.into(),
                        tool_use_id: format!("tool-{session}"),
                        file_path: format!("src/{session}.rs"),
                        tool_name: "Write".into(),
                        op: "modified".into(),
                        origin: "exact".into(),
                        ambiguous: false,
                        parent_tool_use_id: None,
                        project_dir: "/proj".into(),
                        at,
                    })
                    .unwrap();
                shell
                    .record_pr_link(&PrLinkRow {
                        url: format!("https://example.com/{session}"),
                        repo: "o/r".into(),
                        number: 1,
                        tug_session_id: session.into(),
                        line_id: line.into(),
                        project_dir: "/proj".into(),
                        created_at_ms: at,
                    })
                    .unwrap();
                shell.mark_landings_told(line, at, at).unwrap();
                refs.record_run(&NewRefsRun {
                    tug_session_id: session.into(),
                    line_id: line.into(),
                    run_id: format!("run-{session}"),
                    op_kind: "search".into(),
                    command: "/search x".into(),
                    refs: Vec::new(),
                    settled_at_ms: at,
                    anchor_msg_id: None,
                })
                .unwrap();
            }
            for (command, session, line, at, anchor) in [
                ("/arc-run", "opener", OPENING, 1_600, "msg_OPENER"),
                ("ls", "implement", LATER, 2_600, "msg_IMPL"),
                ("round", "opener", OPENING, 2_600, "msg_OPENER"),
                ("audit starts", "opener", OPENING, 3_050, "msg_OPENER"),
                ("/arc-join", "opener", OPENING, 3_600, "msg_OPENER"),
                ("pwd", "whole", ORDINARY, 1_800, "msg_WHOLE"),
                ("date", "moved", MOVED, 2_800, "msg_MOVED"),
            ] {
                shell
                    .record_exchange(&NewShellExchange {
                        tug_session_id: session.into(),
                        line_id: line.into(),
                        command: command.into(),
                        output: String::new(),
                        exit_code: Some(0),
                        cwd: "/proj".into(),
                        cwd_after: None,
                        started_at_ms: at,
                        settled_at_ms: at,
                        anchor_msg_id: Some(anchor.into()),
                        offer_key: None,
                    })
                    .unwrap();
            }
            fx.at_boot();
            assert_eq!(fx.rejoin().len(), 1);
            Self {
                fx,
                shell,
                refs,
                settings,
            }
        }

        fn follow(&self, copy_first: impl FnMut(Follower) -> bool) -> bool {
            follow(
                &self.fx.ledger,
                Some(&self.shell),
                Some(&self.refs),
                Some(&self.settings),
                9_000,
                copy_first,
            )
            .unwrap()
        }

        /// The tables of the other ledgers with a row on `line`.
        fn naming(&self, line: &str) -> Vec<&'static str> {
            let mut naming = Vec::new();
            for (file, tables) in FILES {
                let conn = Connection::open(self.fx.dir.path().join(file)).unwrap();
                for table in tables {
                    let named: bool = conn
                        .query_row(
                            &format!("SELECT EXISTS (SELECT 1 FROM {table} WHERE line_id = ?1)"),
                            [line],
                            |row| row.get(0),
                        )
                        .unwrap();
                    if named {
                        naming.push(*table);
                    }
                }
            }
            for domain in LINE_KEYED_DOMAINS {
                if self.settings.get(domain, line).unwrap().is_some() {
                    naming.push(domain);
                }
            }
            naming
        }

        /// Every row on `line` in the other ledgers, as text.
        fn rows_on(&self, line: &str) -> Vec<String> {
            let mut rows = Vec::new();
            for (file, tables) in FILES {
                let conn = Connection::open(self.fx.dir.path().join(file)).unwrap();
                for table in tables {
                    let mut stmt = conn
                        .prepare(&format!("SELECT * FROM {table} WHERE line_id = ?1"))
                        .unwrap();
                    let width = stmt.column_count();
                    let found = stmt
                        .query_map([line], |row| {
                            (0..width)
                                .map(|i| row.get::<_, rusqlite::types::Value>(i))
                                .collect::<Result<Vec<_>, _>>()
                        })
                        .unwrap();
                    rows.extend(found.map(|row| format!("{table} {:?}", row.unwrap())));
                }
            }
            for domain in LINE_KEYED_DOMAINS {
                if let Some(value) = self.settings.get(domain, line).unwrap() {
                    rows.push(format!("{domain} {value:?}"));
                }
            }
            rows
        }

        /// Each receipt on the opening line, with the turn it is placed after.
        fn placed(&self) -> Vec<(String, String)> {
            self.shell
                .list_exchanges_since(OPENING, None)
                .unwrap()
                .into_iter()
                .map(|row| (row.command, row.anchor_msg_id.unwrap()))
                .collect()
        }

        fn is_right(&self) {
            assert_eq!(self.naming(LATER), Vec::<&str>::new());
            let placed = self.placed();
            let placed: Vec<(&str, &str)> = placed
                .iter()
                .map(|(command, anchor)| (command.as_str(), anchor.as_str()))
                .collect();
            assert_eq!(
                placed,
                [
                    ("/arc-run", "msg_OPENER"),
                    ("ls", "msg_IMPL"),
                    ("round", "msg_IMPL"),
                    // Written as the audit began and before it spoke, so it
                    // follows the last word of the stage before.
                    ("audit starts", "msg_DONE"),
                    ("/arc-join", "msg_AUDIT"),
                ]
            );
        }
    }

    #[test]
    fn every_ledger_follows_and_the_sound_lines_are_untouched() {
        let all = Followers::new();
        let sound = |all: &Followers| [ORDINARY, HOME, MOVED].map(|line| all.rows_on(line));
        let before = sound(&all);
        assert!(before.iter().all(|rows| rows.len() >= 4), "{before:?}");
        assert_eq!(all.naming(LATER).len(), 8, "every table names it first");

        let mut copied = Vec::new();
        assert!(all.follow(|ledger| {
            copied.push(ledger);
            true
        }));
        assert_eq!(
            copied,
            [
                Follower::Changes,
                Follower::Shell,
                Follower::Refs,
                Follower::Index,
                Follower::Settings
            ]
        );
        all.is_right();
        assert_eq!(sound(&all), before);
        for id in ["implement", "audit"] {
            let row = tugcore::session_index::lookup_uuid(
                &all.fx.dir.path().join("session_index.db"),
                id,
            )
            .remove(0);
            assert_eq!(row.line_id, OPENING);
            assert_eq!(row.callsign.as_deref(), Some("hale-gift"));
        }

        // The next boot changes nothing, and is asked for no copy.
        let after = all.rows_on(OPENING);
        assert!(all.follow(|_| panic!("nothing is owed")));
        assert_eq!(all.rows_on(OPENING), after);
    }

    #[test]
    fn a_pass_stopped_at_any_ledger_is_finished_by_the_next_boot() {
        for stopped in [
            Follower::Changes,
            Follower::Shell,
            Follower::Refs,
            Follower::Index,
            Follower::Settings,
        ] {
            let all = Followers::new();
            assert!(!all.follow(|ledger| ledger != stopped), "{stopped:?}");
            assert!(!all.naming(LATER).is_empty(), "{stopped:?} still names it");

            let mut copied = Vec::new();
            assert!(all.follow(|ledger| {
                copied.push(ledger);
                true
            }));
            assert_eq!(copied, [stopped], "only what was left is done");
            all.is_right();
        }
    }

    #[test]
    fn a_ledger_that_would_not_open_is_owed_until_it_does() {
        let all = Followers::new();
        let without = follow(
            &all.fx.ledger,
            None,
            Some(&all.refs),
            Some(&all.settings),
            9_000,
            |_| true,
        );
        assert!(!without.unwrap());
        assert!(all.follow(|_| true));
        all.is_right();
    }

    #[test]
    fn a_table_with_one_row_per_line_keeps_the_newer_state() {
        let all = Followers::new();
        assert!(all.follow(|_| true));
        let run = all.refs.list_refs(OPENING).unwrap().expect("a run");
        assert_eq!(run.run_id, "run-implement");
        let told = |all: &Followers| -> i64 {
            Connection::open(all.fx.dir.path().join("shell.db"))
                .unwrap()
                .query_row(
                    "SELECT told_through_id FROM landing_watermarks WHERE line_id = ?1",
                    [OPENING],
                    |row| row.get(0),
                )
                .unwrap()
        };
        assert_eq!(told(&all), 2_700);
        for domain in LINE_KEYED_DOMAINS {
            assert_eq!(
                all.settings.get(domain, OPENING).unwrap(),
                Some(Value::String(format!("kept on {LATER}"))),
                "{domain}"
            );
        }

        // The opening line told more: nothing it told is told again.
        let all = Followers::new();
        all.shell.mark_landings_told(OPENING, 5_000, 5_000).unwrap();
        assert!(all.follow(|_| true));
        assert_eq!(told(&all), 5_000);
    }

    /// A run is placed as a receipt is, by when it was made.
    #[test]
    fn a_search_run_is_placed_after_the_turn_it_followed() {
        let all = Followers::new();
        Connection::open(all.fx.dir.path().join("refs.db"))
            .unwrap()
            .execute_batch(&format!(
                "DELETE FROM refs_runs WHERE line_id = '{LATER}';
                 UPDATE refs_runs SET settled_at_ms = 3600, anchor_msg_id = 'msg_OPENER'
                 WHERE line_id = '{OPENING}';"
            ))
            .unwrap();
        assert!(all.follow(|_| true));
        let run = all.refs.list_refs(OPENING).unwrap().expect("the run");
        assert_eq!(run.anchor_msg_id.as_deref(), Some("msg_AUDIT"));
    }

    #[test]
    fn a_change_ledger_another_instance_owns_waits_for_a_launch_that_owns_it() {
        let Followers {
            fx,
            shell,
            refs,
            settings,
        } = Followers::new();
        let Fixture { dir, ledger } = fx;
        drop(ledger);
        let owner = SessionLedger::open_full_for_test(
            dir.path().join("other.db"),
            Some(dir.path().join("sessions.db.changes")),
            0,
        )
        .unwrap();
        let ledger = open(dir.path());
        assert!(!ledger.owns_changes_writer());
        let fx = Fixture { dir, ledger };
        let all = Followers {
            fx,
            shell,
            refs,
            settings,
        };
        assert!(!all.follow(|ledger| {
            assert_ne!(ledger, Follower::Changes, "not this instance's to copy");
            true
        }));
        assert_eq!(all.naming(LATER), ["file_events"]);

        let Followers {
            fx,
            shell,
            refs,
            settings,
        } = all;
        let Fixture { dir, ledger } = fx;
        drop(ledger);
        drop(owner);
        let ledger = open(dir.path());
        let fx = Fixture { dir, ledger };
        let all = Followers {
            fx,
            shell,
            refs,
            settings,
        };
        assert!(all.follow(|_| true));
        all.is_right();
    }
}
