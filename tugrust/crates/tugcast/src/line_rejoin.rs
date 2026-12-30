//! The one-time repair of arcs whose stages were recorded on another **line**
//! than the session that opened them.
//!
//! A card that restarted before its first prompt used to spawn its session
//! again under a line id its page had made up, and the server took that id
//! over the recorded one. The session's own row kept the right line, but the
//! next arc stage was recorded on the made-up one, and every stage after it.
//! The receipts and notes stayed behind on the opening line, where the card
//! no longer looked, and the card's callsign changed. A spawn can no longer
//! do that ([D167]); this puts back together what it split.
//!
//! **What counts as split.** An arc stage that is the first segment of its
//! line, whose parent is on a different line in the same directory. A move to
//! another directory starts a line on purpose, and is told apart twice: it is
//! no stage, and its directory differs. A stage that joined a line with
//! segments already on it is not this fault and is left alone.
//!
//! **What survives.** The opening line, with its callsign and its emblem. The
//! later line's segments, and everything else recorded on it, move there; its
//! row is deleted and its id is kept in `retired_lines`. Its callsign goes on
//! resolving through `minted_tags` and its short id through `retired_lines`,
//! because commits cite both.
//!
//! The statements here run inside one transaction that
//! [`SessionLedger::rejoin_split_lines`] opens, so the session ledger is
//! either wholly repaired or untouched.
//!
//! [`SessionLedger::rejoin_split_lines`]: crate::session_ledger::SessionLedger::rejoin_split_lines

use rusqlite::{Connection, OptionalExtension, params};

/// One split: the line an arc was opened on, and the one its stages went to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SplitLine {
    /// The line that survives.
    pub opening: String,
    /// The line folded into it.
    pub later: String,
    /// The segment of `opening` that `later`'s first stage came from.
    pub parent: String,
}

/// The oldest split still in the ledger, or `None` when there is none.
pub(crate) fn next_split(conn: &Connection) -> rusqlite::Result<Option<SplitLine>> {
    conn.query_row(
        "SELECT p.line_id, c.line_id, p.session_id
         FROM sessions c
         JOIN sessions p ON p.session_id = c.forked_from_session_id
         WHERE c.stage_label IS NOT NULL
           AND c.fork_point IS NULL
           AND c.line_id != p.line_id
           AND c.project_dir = p.project_dir
           AND NOT EXISTS (
               SELECT 1 FROM sessions e
               WHERE e.line_id = c.line_id
                 AND (e.created_at, e.rowid) < (c.created_at, c.rowid)
           )
         ORDER BY c.created_at, c.rowid
         LIMIT 1",
        [],
        |row| {
            Ok(SplitLine {
                opening: row.get(0)?,
                later: row.get(1)?,
                parent: row.get(2)?,
            })
        },
    )
    .optional()
}

/// Fold `split.later` into `split.opening`, in the caller's transaction.
pub(crate) fn rejoin(tx: &Connection, split: &SplitLine, now: i64) -> rusqlite::Result<()> {
    let SplitLine {
        opening,
        later,
        parent,
    } = split;

    // Read before the segments move, while each line's own are still apart.
    complete_line_runs(tx, opening, later, parent)?;

    for table in [
        "sessions",
        "external_scan_cache",
        "minted_tags",
        "wheel_prompts",
        "line_runs",
    ] {
        tx.execute(
            &format!("UPDATE {table} SET line_id = ?2 WHERE line_id = ?1"),
            params![later, opening],
        )?;
    }
    // One row per line, so the later line's, the newer state, replaces the
    // opening line's when both have one.
    tx.execute(
        "UPDATE OR REPLACE auto_resumes SET line_id = ?2 WHERE line_id = ?1",
        params![later, opening],
    )?;

    // The later line's row goes before its name is given away, because a name
    // the user set is unique across lines. Nothing it owned is left for the
    // delete to cascade to.
    let (name, user_set, card_id, last_used_at, emblem, tint) = tx.query_row(
        "SELECT name, name_user_set, card_id, last_used_at, emblem, tint
         FROM lines WHERE line_id = ?1",
        params![later],
        |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, bool>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, Option<String>>(4)?,
                row.get::<_, Option<i64>>(5)?,
            ))
        },
    )?;
    tx.execute("DELETE FROM lines WHERE line_id = ?1", params![later])?;
    // The card comes over with the segments a restore resumes. The later
    // name comes too, unless it would put a generated title over one the user
    // typed. The emblem is the opening line's for life, as its callsign is;
    // only a line born before emblems takes the other's.
    tx.execute(
        "UPDATE lines
         SET card_id = COALESCE(NULLIF(?2, ''), card_id),
             last_used_at = MAX(last_used_at, ?3),
             tint = CASE WHEN COALESCE(emblem, '') = '' THEN ?5 ELSE tint END,
             emblem = COALESCE(NULLIF(emblem, ''), ?4)
         WHERE line_id = ?1",
        params![opening, card_id, last_used_at, emblem, tint],
    )?;
    if let Some(name) = name.filter(|name| !name.is_empty()) {
        tx.execute(
            "UPDATE lines SET name = ?2, name_user_set = ?3
             WHERE line_id = ?1 AND (name_user_set = 0 OR ?3 = 1)",
            params![opening, name, user_set],
        )?;
    }

    // A line folded into the one now retiring became the survivor too.
    tx.execute(
        "UPDATE retired_lines SET became = ?2 WHERE became = ?1",
        params![later, opening],
    )?;
    tx.execute(
        "INSERT OR REPLACE INTO retired_lines (line_id, became, retired_at)
         VALUES (?1, ?2, ?3)",
        params![later, opening, now],
    )?;
    Ok(())
}

/// Give the half of the conversation that has no runs its own, when the other
/// half has some.
///
/// A line with any run replays by its runs and nothing else, so folding a
/// line that moved between engines together with one that never did would
/// drop the second from the transcript. Its segments are the ones a replay by
/// fork edges would have read: from the last one back, stopping at a rewind,
/// whose own history already holds the turns before it.
fn complete_line_runs(
    tx: &Connection,
    opening: &str,
    later: &str,
    parent: &str,
) -> rusqlite::Result<()> {
    let has_runs = |line: &str| -> rusqlite::Result<bool> {
        tx.query_row(
            "SELECT EXISTS (SELECT 1 FROM line_runs WHERE line_id = ?1)",
            params![line],
            |row| row.get(0),
        )
    };
    let (line, tip) = match (has_runs(opening)?, has_runs(later)?) {
        (false, true) => (opening, Some(parent.to_owned())),
        (true, false) => (
            later,
            tx.query_row(
                "SELECT session_id FROM sessions
                 WHERE line_id = ?1 AND state != 'failed'
                 ORDER BY created_at DESC, rowid DESC LIMIT 1",
                params![later],
                |row| row.get(0),
            )
            .optional()?,
        ),
        _ => return Ok(()),
    };
    let Some(tip) = tip else {
        return Ok(());
    };
    tx.execute(
        "WITH RECURSIVE held(session_id) AS (
             SELECT ?2
             UNION
             SELECT s.forked_from_session_id
             FROM held h JOIN sessions s ON s.session_id = h.session_id
             WHERE s.fork_point IS NULL AND s.forked_from_session_id IS NOT NULL
         )
         INSERT OR IGNORE INTO line_runs (line_id, session_id, engine, started_at)
         SELECT s.line_id, s.session_id, s.engine, s.created_at
         FROM held h JOIN sessions s ON s.session_id = h.session_id
         WHERE s.line_id = ?1",
        params![line, tip],
    )?;
    Ok(())
}

/// The line `line_id` became, when it was folded into another.
pub(crate) fn survivor_of(conn: &Connection, line_id: &str) -> rusqlite::Result<Option<String>> {
    conn.query_row(
        "SELECT became FROM retired_lines WHERE line_id = ?1",
        params![line_id],
        |row| row.get(0),
    )
    .optional()
}

/// The built ledgers, for the tests of what follows a rejoin.
#[cfg(test)]
pub(crate) use tests::{Fixture, HOME, LATER, MOVED, OPENING, ORDINARY, open};

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auto_resume::{AutoResumeKind, AutoResumeRow, AutoResumeState};
    use crate::session_ledger::{DemoteScope, SessionLedger};
    use std::path::{Path, PathBuf};
    use tugcore::claude_home::ClaudeHome;
    use tugcore::engine::Engine;

    pub(crate) const OPENING: &str = "0be41a11-1111-4111-8111-111111111111";
    pub(crate) const LATER: &str = "1a7e2222-2222-4222-8222-222222222222";
    pub(crate) const ORDINARY: &str = "0d1a3333-3333-4333-8333-333333333333";
    pub(crate) const HOME: &str = "40e44444-4444-4444-8444-444444444444";
    pub(crate) const MOVED: &str = "a07e5555-5555-4555-8555-555555555555";

    pub(crate) struct Fixture {
        pub(crate) dir: tempfile::TempDir,
        pub(crate) ledger: SessionLedger,
    }

    impl Fixture {
        pub(crate) fn new() -> Self {
            let dir = tempfile::tempdir().expect("tempdir");
            let ledger = open(dir.path());
            Self { dir, ledger }
        }

        fn db(&self) -> PathBuf {
            self.dir.path().join("sessions.db")
        }

        fn spawn(&self, id: &str, line: &str, tag: &str, project: &str, at: i64) {
            self.ledger
                .record_spawn(
                    Engine::default(),
                    id,
                    project,
                    project,
                    &format!("card-of-{line}"),
                    at,
                    line,
                    Some(tag),
                )
                .expect("record_spawn");
        }

        fn stage(&self, id: &str, parent: &str, label: &str, line: &str, tag: &str, at: i64) {
            self.spawn(id, line, tag, "/proj", at);
            self.ledger
                .set_fork_provenance(id, parent, None)
                .expect("fork provenance");
            self.ledger
                .set_stage_provenance(id, label, None)
                .expect("stage provenance");
        }

        /// An arc opened on one line whose stages went to another.
        pub(crate) fn split_arc(&self) {
            self.spawn("opener", OPENING, "hale-gift", "/proj", 1_000);
            self.stage(
                "implement",
                "opener",
                "implement",
                LATER,
                "chic-rock",
                2_000,
            );
            self.stage("audit", "implement", "audit", LATER, "chic-rock", 3_000);
        }

        /// An arc whose stages stayed on its line, and a conversation that
        /// moved to another directory.
        pub(crate) fn sound_lines(&self) {
            self.spawn("whole", ORDINARY, "calm-fern", "/proj", 1_100);
            self.stage(
                "whole-1",
                "whole",
                "implement",
                ORDINARY,
                "calm-fern",
                2_100,
            );
            self.spawn("home", HOME, "warm-alder", "/proj", 1_200);
            self.spawn("moved", MOVED, "coral-otter", "/elsewhere", 2_200);
            self.ledger
                .set_fork_provenance("moved", "home", None)
                .expect("fork provenance");
        }

        /// The state a boot finds: nothing running.
        pub(crate) fn at_boot(&self) {
            self.ledger
                .demote_live_to_closed(DemoteScope::EveryLiveRow)
                .expect("demote");
        }

        pub(crate) fn rejoin(&self) -> Vec<SplitLine> {
            self.ledger
                .rejoin_split_lines(9_000, || true)
                .expect("rejoin")
        }

        fn cited(&self, spelling: &str) -> Option<String> {
            self.ledger
                .resolve_session_ids(&[spelling.to_owned()])
                .expect("resolve")
                .pop()
                .map(|(_, row)| row.session_id)
        }

        /// Every row of every table, but the record of retired lines, that
        /// names `line` in a `line_id` column.
        fn tables_naming(&self, line: &str) -> Vec<String> {
            let conn = Connection::open(self.db()).expect("open");
            let tables: Vec<String> = conn
                .prepare(
                    "SELECT m.name FROM sqlite_master m, pragma_table_info(m.name) c
                     WHERE m.type = 'table' AND c.name = 'line_id'
                       AND m.name != 'retired_lines'",
                )
                .unwrap()
                .query_map([], |r| r.get(0))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap();
            assert!(tables.len() >= 7, "the tables were found: {tables:?}");
            tables
                .into_iter()
                .filter(|table| {
                    conn.query_row(
                        &format!("SELECT EXISTS (SELECT 1 FROM {table} WHERE line_id = ?1)"),
                        params![line],
                        |r| r.get(0),
                    )
                    .unwrap()
                })
                .collect()
        }

        /// Everything the repair could change, as text.
        fn contents(&self) -> String {
            let conn = Connection::open(self.db()).expect("open");
            let mut out = String::new();
            for sql in [
                "SELECT json_array(session_id, line_id, arc_id, state) FROM sessions ORDER BY 1",
                "SELECT json_array(line_id, tag, name, card_id, created_at, last_used_at, emblem)
                 FROM lines ORDER BY 1",
                "SELECT json_array(tag, line_id) FROM minted_tags ORDER BY 1",
                "SELECT json_array(line_id, became, retired_at) FROM retired_lines ORDER BY 1",
                "SELECT json_array(line_id, session_id, started_at) FROM line_runs ORDER BY 1",
            ] {
                let mut stmt = conn.prepare(sql).unwrap();
                for row in stmt.query_map([], |r| r.get::<_, String>(0)).unwrap() {
                    out.push_str(&row.unwrap());
                    out.push('\n');
                }
            }
            out
        }
    }

    pub(crate) fn open(dir: &Path) -> SessionLedger {
        let mut ledger =
            SessionLedger::open_with_claude_home(dir.join("sessions.db"), ClaudeHome::at(dir))
                .expect("open the ledger");
        ledger.set_session_index_path(&dir.join("session_index.db"));
        ledger
    }

    fn refusal(session: &str, anchor: &str) -> AutoResumeRow {
        AutoResumeRow {
            line_id: String::new(),
            session_id: session.to_owned(),
            kind: AutoResumeKind::Turn,
            arc_name: None,
            project_dir: "/proj".to_owned(),
            resets_at: None,
            rate_limit_type: None,
            anchor: anchor.to_owned(),
            state: AutoResumeState::Armed,
            armed_at: 1,
        }
    }

    #[test]
    fn a_split_arc_is_rejoined_and_the_sound_lines_are_untouched() {
        let fx = Fixture::new();
        fx.split_arc();
        fx.sound_lines();
        fx.at_boot();
        let sound = |fx: &Fixture| {
            fx.contents()
                .lines()
                .filter(|row| {
                    [ORDINARY, HOME, MOVED]
                        .iter()
                        .any(|line| row.contains(line))
                })
                .map(str::to_owned)
                .collect::<Vec<_>>()
        };
        let before = sound(&fx);
        assert!(!before.is_empty());

        assert_eq!(
            fx.rejoin(),
            [SplitLine {
                opening: OPENING.to_owned(),
                later: LATER.to_owned(),
                parent: "opener".to_owned(),
            }]
        );

        for id in ["opener", "implement", "audit"] {
            assert_eq!(fx.ledger.line_of(id).as_deref(), Some(OPENING), "{id}");
        }
        assert_eq!(fx.tables_naming(LATER), Vec::<String>::new());
        assert_eq!(sound(&fx), before, "the other lines are as they were");

        let line = fx.ledger.get_line(OPENING).unwrap().expect("the line");
        assert_eq!(line.tag, "hale-gift", "the opening callsign survives");
        assert_eq!(
            line.card_id.as_deref(),
            Some(format!("card-of-{LATER}").as_str()),
            "and takes over the card"
        );
        assert_eq!((line.created_at, line.last_used_at), (1_000, 3_000));
        assert_eq!(
            fx.ledger
                .resume_segment_for_line(OPENING)
                .unwrap()
                .map(|row| row.session_id)
                .as_deref(),
            Some("audit"),
            "a restore resumes the newest stage"
        );

        // A second boot has nothing to do, and is not asked for a copy.
        let after = fx.contents();
        drop(fx.ledger);
        let again = open(fx.dir.path());
        let folded = again
            .rejoin_split_lines(10_000, || panic!("nothing to repair, so nothing to copy"))
            .unwrap();
        assert!(folded.is_empty());
        let fx = Fixture {
            dir: fx.dir,
            ledger: again,
        };
        assert_eq!(fx.contents(), after);
    }

    #[test]
    fn a_commit_citing_either_line_finds_the_conversation() {
        let fx = Fixture::new();
        fx.split_arc();
        fx.at_boot();
        fx.rejoin();
        for spelling in ["hale-gift", "0be41a11", "chic-rock", "1a7e2222"] {
            assert_eq!(fx.cited(spelling).as_deref(), Some("audit"), "{spelling}");
        }
    }

    #[test]
    fn what_was_recorded_by_line_comes_over_and_the_newer_offer_wins() {
        let fx = Fixture::new();
        fx.split_arc();
        fx.ledger
            .record_wheel_prompt("opener", "p1", "sharpen", 1_500)
            .unwrap();
        fx.ledger
            .record_wheel_prompt("implement", "p2", "implement", 2_500)
            .unwrap();
        fx.ledger
            .upsert_auto_resume(&refusal("opener", "older"))
            .unwrap();
        fx.ledger
            .upsert_auto_resume(&refusal("audit", "newer"))
            .unwrap();
        fx.ledger
            .set_arc_binding("audit", Some(("arc-id", "folded-card-forms")))
            .unwrap();
        fx.at_boot();
        fx.rejoin();

        assert_eq!(
            fx.ledger.list_wheel_prompts_for_line("audit").unwrap(),
            ["sharpen", "implement"]
        );
        let offers = fx.ledger.list_auto_resumes().unwrap();
        assert_eq!(offers.len(), 1);
        assert_eq!(offers[0].line_id, OPENING);
        assert_eq!(offers[0].anchor, "newer");
    }

    #[test]
    fn a_binding_left_on_the_opening_session_is_seated_on_the_newest_stage() {
        let fx = Fixture::new();
        fx.split_arc();
        fx.at_boot();
        Connection::open(fx.db())
            .unwrap()
            .execute(
                "UPDATE sessions SET arc_id = 'arc-id', arc_name = 'folded-card-forms'
                 WHERE session_id = 'opener'",
                [],
            )
            .unwrap();
        fx.rejoin();
        assert_eq!(fx.ledger.seat_line_bindings().unwrap(), 1);
        let audit = fx.ledger.get("audit").unwrap().expect("the stage");
        assert_eq!(audit.arc_name.as_deref(), Some("folded-card-forms"));
    }

    #[test]
    fn a_name_the_user_typed_is_never_replaced_by_a_generated_one() {
        let named = |opening: Option<&str>, later: Option<&str>, user_set: bool| {
            let fx = Fixture::new();
            fx.split_arc();
            fx.at_boot();
            if let Some(name) = opening {
                fx.ledger.rename(OPENING, Some(name)).unwrap();
            }
            if let Some(name) = later {
                fx.ledger.rename(LATER, Some(name)).unwrap();
                Connection::open(fx.db())
                    .unwrap()
                    .execute(
                        "UPDATE lines SET name_user_set = ?2 WHERE line_id = ?1",
                        params![LATER, user_set],
                    )
                    .unwrap();
            }
            fx.rejoin();
            let line = fx.ledger.get_line(OPENING).unwrap().expect("the line");
            (line.name, line.name_user_set)
        };
        let is = |name: &str, user_set| (Some(name.to_owned()), user_set);
        assert_eq!(
            named(Some("mine"), Some("A title"), false),
            is("mine", true)
        );
        assert_eq!(named(Some("mine"), Some("newer"), true), is("newer", true));
        assert_eq!(named(None, Some("newer"), true), is("newer", true));
        assert_eq!(named(None, Some("A title"), false), is("A title", false));
        assert_eq!(named(Some("mine"), None, false), is("mine", true));
    }

    /// A line with any run replays by its runs alone, so an opening session
    /// with none would leave the transcript once its later half had some.
    #[test]
    fn a_half_that_never_changed_engines_keeps_its_place_in_the_replay() {
        let held = |fx: &Fixture| -> Vec<String> {
            fx.ledger
                .line_runs(OPENING)
                .unwrap()
                .into_iter()
                .map(|run| run.session_id)
                .collect()
        };

        let fx = Fixture::new();
        fx.split_arc();
        fx.ledger
            .record_switch(LATER, ("implement", "claude"), ("audit", "codex"), 3_000)
            .unwrap();
        fx.at_boot();
        fx.rejoin();
        assert_eq!(held(&fx), ["opener", "implement", "audit"]);

        let fx = Fixture::new();
        fx.spawn("first", OPENING, "hale-gift", "/proj", 500);
        fx.spawn("opener", OPENING, "hale-gift", "/proj", 1_000);
        fx.ledger
            .record_switch(OPENING, ("first", "claude"), ("opener", "codex"), 1_000)
            .unwrap();
        fx.stage(
            "implement",
            "opener",
            "implement",
            LATER,
            "chic-rock",
            2_000,
        );
        fx.stage("audit", "implement", "audit", LATER, "chic-rock", 3_000);
        fx.at_boot();
        fx.rejoin();
        assert_eq!(held(&fx), ["first", "opener", "implement", "audit"]);

        // Neither half has any, so the line goes on replaying by its forks.
        let fx = Fixture::new();
        fx.split_arc();
        fx.at_boot();
        fx.rejoin();
        assert_eq!(held(&fx), Vec::<String>::new());
    }

    #[test]
    fn an_arc_split_twice_ends_on_the_line_it_was_opened_on() {
        const THIRD: &str = "7419d666-6666-4666-8666-666666666666";
        let fx = Fixture::new();
        fx.split_arc();
        fx.stage("again", "audit", "implement", THIRD, "zany-ghost", 4_000);
        fx.at_boot();
        assert_eq!(fx.rejoin().len(), 2);
        assert_eq!(fx.ledger.line_of("again").as_deref(), Some(OPENING));
        for spelling in ["1a7e2222", "7419d666", "chic-rock", "zany-ghost"] {
            assert_eq!(fx.cited(spelling).as_deref(), Some("again"), "{spelling}");
        }
    }

    /// The machine-wide index is written apart from this ledger and may still
    /// name the retired line. Every launch reads it to put lines back, which
    /// must not take the repair apart.
    #[test]
    fn an_index_naming_the_retired_line_does_not_undo_the_repair() {
        let fx = Fixture::new();
        fx.split_arc();
        fx.at_boot();
        fx.rejoin();
        let index =
            tugcore::session_index::SessionIndex::open(fx.dir.path().join("session_index.db"))
                .expect("open index");
        let entry = index.lookup_uuid("audit").expect("the index row");
        assert_eq!(entry.line_id, LATER, "the index was not told");

        let before = fx.contents();
        assert_eq!(fx.ledger.repair_lines_from_index().unwrap(), 0);
        assert_eq!(fx.contents(), before);
    }

    #[test]
    fn nothing_is_changed_without_a_copy() {
        let fx = Fixture::new();
        fx.split_arc();
        fx.at_boot();
        let before = fx.contents();
        assert!(
            fx.ledger
                .rejoin_split_lines(9_000, || false)
                .unwrap()
                .is_empty()
        );
        assert_eq!(fx.contents(), before);

        // The copy a boot keeps holds the ledger as it was.
        let db = fx.db();
        let folded = fx
            .ledger
            .rejoin_split_lines(9_000, || {
                crate::ledger_integrity::snapshot_backup("main", &db)
            })
            .unwrap();
        assert_eq!(folded.len(), 1);
        let copy = std::fs::read_dir(fx.dir.path().join("backups"))
            .unwrap()
            .next()
            .expect("a copy")
            .unwrap()
            .path();
        let line: String = Connection::open(copy)
            .unwrap()
            .query_row(
                "SELECT line_id FROM sessions WHERE session_id = 'audit'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(line, LATER);
    }
}
