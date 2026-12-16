//! ReportGaps — the record of long Bash calls that reported nothing.
//!
//! The Bash block's report panel draws for a command that reports with a unit
//! (`tugtool report unit`, `tugtool test run`), and nothing draws for
//! one that does not. This ledger is the feedback loop that says where the
//! next report is due: one row per Bash call that ran past
//! [`GAP_THRESHOLD_MS`] and ended with no unit report attached to it,
//! carrying the command's head, the project it ran in and its wall time.
//! `tugtool report gaps` ranks the heads by count and total time.
//!
//! Beside the gaps it keeps every foreground call's head and wall time, long
//! or short, in `call_times`, which is what a head's median is read from: a
//! head whose calls are honestly quick and one of which sat for minutes is a
//! stalled call — a hang — rather than a gap where a report is due.
//!
//! **Machine-global**, beside `changes.db` and `session_index.db`
//! (`tugcore::instance::report_gaps_db_path`): the question it answers — which
//! long runs go unreported — is about the user's habits across every
//! project, not about one instance.
//!
//! It lives in tugcore because tugtool reads it and cannot link tugcast.
//! **tugcast is the only writer**, at the `tool_result` that ends a call,
//! and its writes are telemetry: a failed write is logged and never touches
//! the call it was about. **Readers open read-only**, and a missing file or
//! table is an empty answer rather than an error.
//!
//! Retention is bounded: the most recent [`RETAINED_ROWS`] rows are kept,
//! pruned at record time. The schema is gated on `PRAGMA user_version` with
//! a registered migration list, the regime of every shared ledger here.
//!
//! The Jobs placard's Clear is kept here too, in `session_clears`: one row
//! per session saying it was cleared through the newest call the card showed.
//! A clear destroys nothing. Every gap row stays, `tugtool report gaps` still
//! ranks it, and only [`ReportGaps::session`], the card's own read, leaves
//! out the calls a clear covered.

use parking_lot::Mutex;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OpenFlags, params};

/// Current on-disk schema version, stamped into `PRAGMA user_version`.
pub const REPORT_GAPS_SCHEMA_VERSION: i64 = 3;

/// Registered migrations, each keyed by the on-disk version it upgrades
/// *from*.
const REPORT_GAPS_MIGRATIONS: &[(i64, &str)] =
    &[(1, CREATE_CALL_TIMES_SQL), (2, CREATE_SESSION_CLEARS_SQL)];

/// How long a Bash call runs before its silence is worth a row.
pub const GAP_THRESHOLD_MS: i64 = 20_000;

/// The most rows kept; the oldest go first.
pub const RETAINED_ROWS: i64 = 5_000;

/// The most call times kept; the oldest go first. Every foreground call
/// leaves one, so this holds more than the gaps do.
pub const RETAINED_CALL_TIMES: i64 = 20_000;

/// How long a call of a head whose median is short must run to be a stalled
/// call rather than a gap: a command that is honestly quick, and that once
/// sat for a minute or more, hung — it wants a look, not a report.
pub const STALLED_MAX_MS: i64 = 60_000;

/// The fewest recorded calls a head needs before its median is answered: two
/// calls are an anecdote, and a running call set against one would read as a
/// promise.
pub const MEDIAN_MIN_CALLS: i64 = 3;

/// The most of a command's text one row keeps.
const COMMAND_KEPT: usize = 500;

const CREATE_REPORT_GAPS_SQL: &str = "
    CREATE TABLE IF NOT EXISTS report_gaps (
        id          INTEGER PRIMARY KEY,
        head        TEXT NOT NULL,
        command     TEXT NOT NULL,
        project_dir TEXT NOT NULL,
        session_id  TEXT NOT NULL,
        wall_ms     INTEGER NOT NULL,
        ended_at_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS report_gaps_head ON report_gaps(head);
";

/// Every foreground call's head and wall time, long or short, reported or
/// not: what a head's median is read from, since the gap rows alone are all
/// past the threshold by construction.
const CREATE_CALL_TIMES_SQL: &str = "
    CREATE TABLE IF NOT EXISTS call_times (
        id          INTEGER PRIMARY KEY,
        head        TEXT NOT NULL,
        wall_ms     INTEGER NOT NULL,
        ended_at_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS call_times_head ON call_times(head);
";

/// Each session's Clear: the newest `ended_at_ms` it covered, and when it was
/// asked for. A request, never a deletion: the gap rows it covers stay.
const CREATE_SESSION_CLEARS_SQL: &str = "
    CREATE TABLE IF NOT EXISTS session_clears (
        session_id         TEXT PRIMARY KEY,
        cleared_through_ms INTEGER NOT NULL,
        cleared_at_ms      INTEGER NOT NULL
    );
";

/// One long, unreported Bash call.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GapRow {
    /// The command's head, as [`command_head`] reads it.
    pub head: String,
    /// The command as the call spelled it, cut to [`COMMAND_KEPT`] chars.
    pub command: String,
    pub project_dir: String,
    pub session_id: String,
    pub wall_ms: i64,
    pub ended_at_ms: i64,
}

/// One of a session's dark calls, as the Session card's Jobs popover lists
/// it: what ran, for how long, and when it ended.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionGap {
    pub head: String,
    pub wall_ms: i64,
    pub ended_at_ms: i64,
}

/// How many of a session's dark calls the card is handed, newest first.
pub const SESSION_GAPS_SHOWN: i64 = 20;

/// One head's standing in the record.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GapSummary {
    pub head: String,
    pub count: i64,
    pub total_ms: i64,
    pub last_ended_at_ms: i64,
    /// The longest gap.
    pub max_ms: i64,
    /// The head's median wall time over every call it made, long or short,
    /// from the call times; over its gaps alone when it has none recorded.
    pub median_ms: i64,
    /// How many recorded calls (`call_times`) the median was read from: 0
    /// when the head has none and the median is its gaps' own. A gap is
    /// past the threshold by construction, so a median read from the gaps
    /// alone says nothing about how long the head usually takes, and a
    /// reader that asks for evidence (`scripts/recipe-lint.ts`) must not
    /// take it as any. A head's quick calls age out of the capped
    /// `call_times` long before its gap rows do.
    pub calls: i64,
    /// The latest gap's command and the project it ran in, for a reader that
    /// asks what the hook would have made of it.
    pub last_command: String,
    pub last_project_dir: String,
}

impl GapSummary {
    /// A stalled call rather than a gap: the head is honestly quick — its
    /// median is under the threshold — and a call of it sat for
    /// [`STALLED_MAX_MS`] or more. That is a hang, and the adoption list is no
    /// place for it.
    pub fn stalled(&self) -> bool {
        self.median_ms < GAP_THRESHOLD_MS && self.max_ms >= STALLED_MAX_MS
    }
}

#[derive(Debug, thiserror::Error)]
pub enum ReportGapsError {
    #[error("sqlite: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("report gaps schema on disk is v{on_disk}, newer than this build's v{supported}")]
    SchemaTooNew { on_disk: i64, supported: i64 },
}

/// The head of a command: its first two words, read past the hook's call-id
/// mark (`# tug-call: <id>`, `crate::call_id`), a leading `cd <dir> &&` and
/// environment assignments, so a marked `cd tugrust && cargo nextest run` and
/// `RUST_LOG=x cargo nextest run` both group under `cargo nextest`, and
/// `just app-test x.test.ts` under `just app-test`.
pub fn command_head(command: &str) -> String {
    command_words(command)
        .into_iter()
        .take(2)
        .collect::<Vec<_>>()
        .join(" ")
}

/// Every word of a command past what [`command_head`] reads past: the hook's
/// call mark, a leading `cd <dir> &&` or `cd <dir>;` and environment
/// assignments. `commandHead` in tugdeck's `session-time.ts` is the same
/// rule, so the head a reading shows is the key its median is kept under.
pub fn command_words(command: &str) -> Vec<&str> {
    let mut rest = crate::call_id::past_call_mark(command.trim()).trim();
    while let Some(after) = rest.strip_prefix("cd ")
        && let Some(tail) = past_cd_separator(after)
    {
        rest = tail.trim();
    }
    rest.split_whitespace()
        .skip_while(|w| is_assignment(w))
        .collect()
}

/// What follows a leading `cd`'s directory: the text past the first `&&` or
/// `;`, whichever comes first, or `None` when there is neither.
fn past_cd_separator(after: &str) -> Option<&str> {
    let and = after.find("&&").map(|i| (i, 2));
    let semi = after.find(';').map(|i| (i, 1));
    let (i, len) = [and, semi].into_iter().flatten().min_by_key(|(i, _)| *i)?;
    Some(&after[i + len..])
}

/// `NAME=value`, where the name is a shell variable name.
fn is_assignment(word: &str) -> bool {
    match word.split_once('=') {
        Some((name, _)) => {
            !name.is_empty()
                && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
                && !name.starts_with(|c: char| c.is_ascii_digit())
        }
        None => false,
    }
}

/// Cut a command to what a row keeps, on a char boundary.
pub fn command_kept(command: &str) -> String {
    command.chars().take(COMMAND_KEPT).collect()
}

/// A writable handle on the record. Held by tugcast; every other reader
/// goes through [`summarize`].
#[derive(Debug)]
pub struct ReportGaps {
    db: Mutex<Connection>,
}

impl ReportGaps {
    /// The machine-global record path.
    pub fn default_path() -> PathBuf {
        crate::instance::report_gaps_db_path()
    }

    pub fn open(path: impl AsRef<Path>) -> Result<Self, ReportGapsError> {
        if let Some(dir) = path.as_ref().parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let conn = crate::ledger_db::open(path)?;
        Self::from_conn(conn)
    }

    fn from_conn(conn: Connection) -> Result<Self, ReportGapsError> {
        crate::ledger_db::apply_pragmas(&conn)?;
        let schema = crate::ledger_db::LedgerSchema {
            db: rusqlite::DatabaseName::Main,
            version: REPORT_GAPS_SCHEMA_VERSION,
            migrations: REPORT_GAPS_MIGRATIONS,
            already_applied: crate::ledger_db::no_migration_error_absorbed,
        };
        let migrated = crate::ledger_db::migrate(&conn, &schema, |conn| {
            conn.execute_batch(CREATE_REPORT_GAPS_SQL)?;
            conn.execute_batch(CREATE_CALL_TIMES_SQL)?;
            conn.execute_batch(CREATE_SESSION_CLEARS_SQL)
        })?;
        if let crate::ledger_db::Migrated::TooNew { on_disk } = migrated {
            return Err(ReportGapsError::SchemaTooNew {
                on_disk,
                supported: REPORT_GAPS_SCHEMA_VERSION,
            });
        }
        Ok(Self {
            db: Mutex::new(conn),
        })
    }

    /// Record one gap, and prune the record to [`RETAINED_ROWS`].
    pub fn record(&self, row: &GapRow) -> Result<(), ReportGapsError> {
        let conn = self.db.lock();
        conn.execute(
            "INSERT INTO report_gaps (head, command, project_dir, session_id, wall_ms, ended_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                row.head,
                command_kept(&row.command),
                row.project_dir,
                row.session_id,
                row.wall_ms,
                row.ended_at_ms,
            ],
        )?;
        conn.execute(
            "DELETE FROM report_gaps WHERE id NOT IN
                (SELECT id FROM report_gaps ORDER BY id DESC LIMIT ?1)",
            params![RETAINED_ROWS],
        )?;
        Ok(())
    }

    /// Record one foreground call's wall time under its head, and prune the
    /// call times to [`RETAINED_CALL_TIMES`].
    pub fn time(&self, head: &str, wall_ms: i64, ended_at_ms: i64) -> Result<(), ReportGapsError> {
        let conn = self.db.lock();
        conn.execute(
            "INSERT INTO call_times (head, wall_ms, ended_at_ms) VALUES (?1, ?2, ?3)",
            params![head, wall_ms, ended_at_ms],
        )?;
        conn.execute(
            "DELETE FROM call_times WHERE id NOT IN
                (SELECT id FROM call_times ORDER BY id DESC LIMIT ?1)",
            params![RETAINED_CALL_TIMES],
        )?;
        Ok(())
    }

    /// Record that `session_id`'s dark calls were cleared through
    /// `through_ms`, the newest `ended_at_ms` the card showed. A clear only
    /// ever moves forward, and it deletes no gap row. The clears are pruned
    /// to [`RETAINED_ROWS`], the oldest first.
    pub fn clear_session(
        &self,
        session_id: &str,
        through_ms: i64,
        cleared_at_ms: i64,
    ) -> Result<(), ReportGapsError> {
        let conn = self.db.lock();
        conn.execute(
            "INSERT INTO session_clears (session_id, cleared_through_ms, cleared_at_ms)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(session_id) DO UPDATE SET
                cleared_through_ms = MAX(cleared_through_ms, excluded.cleared_through_ms),
                cleared_at_ms = excluded.cleared_at_ms",
            params![session_id, through_ms, cleared_at_ms],
        )?;
        conn.execute(
            "DELETE FROM session_clears WHERE session_id NOT IN
                (SELECT session_id FROM session_clears ORDER BY cleared_at_ms DESC LIMIT ?1)",
            params![RETAINED_ROWS],
        )?;
        Ok(())
    }

    /// One session's dark calls, newest first, at most
    /// [`SESSION_GAPS_SHOWN`] of them, leaving out the calls its last Clear
    /// covered. A read that fails answers with nothing: the list is a view,
    /// never a reason to fail the card.
    pub fn session(&self, session_id: &str) -> Vec<SessionGap> {
        let conn = self.db.lock();
        let Ok(mut stmt) = conn.prepare(
            "SELECT head, wall_ms, ended_at_ms FROM report_gaps
             WHERE session_id = ?1
               AND ended_at_ms > COALESCE(
                   (SELECT cleared_through_ms FROM session_clears WHERE session_id = ?1),
                   -1)
             ORDER BY id DESC LIMIT ?2",
        ) else {
            return Vec::new();
        };
        let Ok(rows) = stmt.query_map(params![session_id, SESSION_GAPS_SHOWN], |r| {
            Ok(SessionGap {
                head: r.get(0)?,
                wall_ms: r.get(1)?,
                ended_at_ms: r.get(2)?,
            })
        }) else {
            return Vec::new();
        };
        rows.filter_map(|r| r.ok()).collect()
    }

    /// A head's usual wall time and how many calls it rests on: the median
    /// (lower middle) of its `call_times`, or `None` under
    /// [`MEDIAN_MIN_CALLS`]. A read that fails answers `(None, 0)`.
    pub fn head_median(&self, head: &str) -> (Option<i64>, i64) {
        let conn = self.db.lock();
        let Ok(mut stmt) = conn.prepare("SELECT wall_ms FROM call_times WHERE head = ?1") else {
            return (None, 0);
        };
        let Ok(rows) = stmt.query_map(params![head], |r| r.get::<_, i64>(0)) else {
            return (None, 0);
        };
        let times: Vec<i64> = rows.filter_map(|r| r.ok()).collect();
        let calls = times.len() as i64;
        if calls < MEDIAN_MIN_CALLS {
            return (None, calls);
        }
        (Some(median(times)), calls)
    }

    #[cfg(test)]
    fn count(&self) -> i64 {
        self.db
            .lock()
            .query_row("SELECT COUNT(*) FROM report_gaps", [], |r| r.get(0))
            .unwrap_or(0)
    }
}

const SUMMARY_SQL: &str = "
    SELECT head, COUNT(*), SUM(wall_ms), MAX(ended_at_ms), MAX(wall_ms),
           (SELECT command FROM report_gaps g WHERE g.head = report_gaps.head ORDER BY id DESC LIMIT 1),
           (SELECT project_dir FROM report_gaps g WHERE g.head = report_gaps.head ORDER BY id DESC LIMIT 1)
    FROM report_gaps
    GROUP BY head
    ORDER BY COUNT(*) DESC, SUM(wall_ms) DESC, head ASC
";

/// The middle of a set of wall times; the lower middle of an even set, so a
/// head with one quick call and one hang reads as quick.
fn median(mut times: Vec<i64>) -> i64 {
    times.sort_unstable();
    times
        .get(times.len().saturating_sub(1) / 2)
        .copied()
        .unwrap_or(0)
}

/// Each head's wall times in `table`: `call_times`, or `report_gaps` for a
/// head with none there. A record from before a table, or one that will not
/// answer, has none.
fn times_by_head(conn: &Connection, table: &str) -> HashMap<String, Vec<i64>> {
    let mut times: HashMap<String, Vec<i64>> = HashMap::new();
    let Ok(mut stmt) = conn.prepare(&format!("SELECT head, wall_ms FROM {table}")) else {
        return times;
    };
    let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))) else {
        return times;
    };
    for (head, wall_ms) in rows.flatten() {
        times.entry(head).or_default().push(wall_ms);
    }
    times
}

/// Every head in the record, most frequent first. Read-only; a missing
/// file or table answers with nothing.
pub fn summarize(path: &Path) -> Vec<GapSummary> {
    if !path.exists() {
        return Vec::new();
    }
    let Ok(conn) = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY) else {
        return Vec::new();
    };
    let Ok(mut stmt) = conn.prepare(SUMMARY_SQL) else {
        return Vec::new();
    };
    let Ok(rows) = stmt.query_map([], |r| {
        Ok(GapSummary {
            head: r.get(0)?,
            count: r.get(1)?,
            total_ms: r.get(2)?,
            last_ended_at_ms: r.get(3)?,
            max_ms: r.get(4)?,
            median_ms: 0,
            calls: 0,
            last_command: r.get(5)?,
            last_project_dir: r.get(6)?,
        })
    }) else {
        return Vec::new();
    };
    let mut summaries: Vec<GapSummary> = rows.filter_map(|r| r.ok()).collect();
    drop(stmt);
    let mut calls = times_by_head(&conn, "call_times");
    let mut gaps = times_by_head(&conn, "report_gaps");
    for summary in &mut summaries {
        match calls.remove(&summary.head) {
            Some(times) => {
                summary.calls = times.len() as i64;
                summary.median_ms = median(times);
            }
            None => {
                summary.calls = 0;
                summary.median_ms = median(gaps.remove(&summary.head).unwrap_or_default());
            }
        }
    }
    summaries
}

/// The record at `path` opened read-only, or `None` when there is no file
/// to open: a read never creates one.
fn open_read_only(path: &Path) -> Option<Connection> {
    if !path.exists() {
        return None;
    }
    Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).ok()
}

/// Every recorded call's head and wall time, newest first, of the calls
/// that ended before `before_ms` when it is given, so a chart drawn earlier
/// re-reads the calls it drew. Read-only; a missing file or table answers
/// with nothing.
pub fn call_rows(path: &Path, before_ms: Option<i64>) -> Vec<(String, i64)> {
    let Some(conn) = open_read_only(path) else {
        return Vec::new();
    };
    let Ok(mut stmt) = conn.prepare(
        "SELECT head, wall_ms FROM call_times
          WHERE ?1 IS NULL OR ended_at_ms < ?1
          ORDER BY id DESC",
    ) else {
        return Vec::new();
    };
    let Ok(rows) = stmt.query_map([before_ms], |r| Ok((r.get(0)?, r.get(1)?))) else {
        return Vec::new();
    };
    rows.flatten().collect()
}

/// Every recorded gap, newest first. Read-only; a missing file or table
/// answers with nothing.
pub fn gap_rows(path: &Path) -> Vec<GapRow> {
    let Some(conn) = open_read_only(path) else {
        return Vec::new();
    };
    let Ok(mut stmt) = conn.prepare(
        "SELECT head, command, project_dir, session_id, wall_ms, ended_at_ms
         FROM report_gaps ORDER BY id DESC",
    ) else {
        return Vec::new();
    };
    let Ok(rows) = stmt.query_map([], |r| {
        Ok(GapRow {
            head: r.get(0)?,
            command: r.get(1)?,
            project_dir: r.get(2)?,
            session_id: r.get(3)?,
            wall_ms: r.get(4)?,
            ended_at_ms: r.get(5)?,
        })
    }) else {
        return Vec::new();
    };
    rows.flatten().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(head: &str, wall_ms: i64, ended_at_ms: i64) -> GapRow {
        GapRow {
            head: head.to_string(),
            command: format!("{head} --flag"),
            project_dir: "/proj".into(),
            session_id: "sess".into(),
            wall_ms,
            ended_at_ms,
        }
    }

    #[test]
    fn the_head_reads_past_cd_and_assignments() {
        assert_eq!(command_head("cargo nextest run -p x"), "cargo nextest");
        assert_eq!(
            command_head("# tug-call: toolu_01A\ncd tugrust && cargo nextest run"),
            "cargo nextest"
        );
        assert_eq!(
            command_head("# tug-call: toolu_01A\njust app-test at0707.test.ts"),
            "just app-test"
        );
        assert_eq!(
            command_head("cd tugrust && cargo nextest run"),
            "cargo nextest"
        );
        assert_eq!(
            command_head("RUST_LOG=debug FOO=1 cargo test"),
            "cargo test"
        );
        assert_eq!(
            command_head("just app-test at0001.test.ts"),
            "just app-test"
        );
        assert_eq!(command_head("  sleep 30"), "sleep 30");
        assert_eq!(command_head("make"), "make");
        // A leading `cd <dir>;` is read past as `cd <dir> &&` is. The same
        // cases are tugdeck's `commandHead` table.
        for (command, head) in [
            ("cd /Users/x/liven; cargo test -p y", "cargo test"),
            ("cd x;cargo nextest run", "cargo nextest"),
            ("cd a; cd b && cargo build", "cargo build"),
            ("cd a && cd b; just test", "just test"),
            ("cd x; FOO=1 cargo test", "cargo test"),
            ("cd only", "cd only"),
        ] {
            assert_eq!(command_head(command), head, "{command}");
        }
        assert_eq!(command_head("a=b"), "");
        // `2>&1` is not an assignment, and neither is a path.
        assert_eq!(command_head("./run.sh 2>&1"), "./run.sh 2>&1");
    }

    #[test]
    fn a_sessions_dark_calls_are_its_own_newest_first() {
        let dir = tempfile::tempdir().unwrap();
        let gaps = ReportGaps::open(dir.path().join("report_gaps.db")).unwrap();
        gaps.record(&row("cargo nextest", 30_000, 100)).unwrap();
        gaps.record(&GapRow {
            session_id: "other".into(),
            ..row("just build-app", 90_000, 150)
        })
        .unwrap();
        gaps.record(&row("just app-test", 45_000, 200)).unwrap();
        assert_eq!(
            gaps.session("sess"),
            vec![
                SessionGap {
                    head: "just app-test".into(),
                    wall_ms: 45_000,
                    ended_at_ms: 200,
                },
                SessionGap {
                    head: "cargo nextest".into(),
                    wall_ms: 30_000,
                    ended_at_ms: 100,
                },
            ]
        );
        assert!(gaps.session("nobody").is_empty());
    }

    #[test]
    fn a_clear_hides_what_it_covered_and_keeps_every_row() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("report_gaps.db");
        let gaps = ReportGaps::open(&path).unwrap();
        gaps.record(&row("cargo nextest", 30_000, 100)).unwrap();
        gaps.record(&row("just app-test", 45_000, 200)).unwrap();
        gaps.clear_session("sess", 200, 1_000).unwrap();
        assert!(gaps.session("sess").is_empty());
        // A call that ends after the clear is shown.
        gaps.record(&row("swift build", 111_000, 300)).unwrap();
        assert_eq!(
            gaps.session("sess"),
            vec![SessionGap {
                head: "swift build".into(),
                wall_ms: 111_000,
                ended_at_ms: 300,
            }]
        );
        // A stale clear never moves the mark back.
        gaps.clear_session("sess", 100, 2_000).unwrap();
        assert_eq!(gaps.session("sess").len(), 1);
        drop(gaps);
        // Nothing was destroyed: every row is still in the record.
        assert_eq!(gap_rows(&path).len(), 3);
        assert_eq!(summarize(&path).len(), 3);
        // And the clear survives a reopen.
        let gaps = ReportGaps::open(&path).unwrap();
        assert_eq!(gaps.session("sess").len(), 1);
    }

    #[test]
    fn a_version_two_record_upgrades_to_take_clears() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("report_gaps.db");
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(CREATE_REPORT_GAPS_SQL).unwrap();
            conn.execute_batch(CREATE_CALL_TIMES_SQL).unwrap();
            conn.pragma_update(None, "user_version", 2i64).unwrap();
        }
        let gaps = ReportGaps::open(&path).unwrap();
        gaps.record(&row("cargo nextest", 30_000, 100)).unwrap();
        gaps.clear_session("sess", 100, 1).unwrap();
        assert!(gaps.session("sess").is_empty());
    }

    #[test]
    fn a_heads_median_needs_three_calls() {
        let dir = tempfile::tempdir().unwrap();
        let gaps = ReportGaps::open(dir.path().join("report_gaps.db")).unwrap();
        for (ms, at) in [(40_000, 1), (10_000, 2), (30_000, 3), (20_000, 4)] {
            gaps.time("cargo nextest", ms, at).unwrap();
        }
        gaps.time("just lint", 5_000, 5).unwrap();
        gaps.time("just lint", 6_000, 6).unwrap();
        assert_eq!(gaps.head_median("cargo nextest"), (Some(20_000), 4));
        assert_eq!(gaps.head_median("just lint"), (None, 2));
        assert_eq!(gaps.head_median("nobody"), (None, 0));
    }

    #[test]
    fn rows_are_recorded_summarized_and_pruned() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("report_gaps.db");
        let gaps = ReportGaps::open(&path).unwrap();
        gaps.record(&row("cargo nextest", 30_000, 100)).unwrap();
        gaps.record(&row("cargo nextest", 50_000, 200)).unwrap();
        gaps.record(&row("just build-app", 120_000, 150)).unwrap();
        let summary = summarize(&path);
        assert_eq!(
            summary,
            vec![
                GapSummary {
                    head: "cargo nextest".into(),
                    count: 2,
                    total_ms: 80_000,
                    last_ended_at_ms: 200,
                    max_ms: 50_000,
                    // No call times: the median is the gaps' own, lower middle,
                    // and it rests on no recorded call.
                    median_ms: 30_000,
                    calls: 0,
                    last_command: "cargo nextest --flag".into(),
                    last_project_dir: "/proj".into(),
                },
                GapSummary {
                    head: "just build-app".into(),
                    count: 1,
                    total_ms: 120_000,
                    last_ended_at_ms: 150,
                    max_ms: 120_000,
                    median_ms: 120_000,
                    calls: 0,
                    last_command: "just build-app --flag".into(),
                    last_project_dir: "/proj".into(),
                },
            ]
        );
        for i in 0..(RETAINED_ROWS + 10) {
            gaps.record(&row("sleep 60", 60_000, 1_000 + i)).unwrap();
        }
        assert_eq!(gaps.count(), RETAINED_ROWS, "the oldest rows are pruned");
    }

    #[test]
    fn a_quick_head_that_hung_is_stalled_and_a_slow_one_is_a_gap() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("report_gaps.db");
        let gaps = ReportGaps::open(&path).unwrap();
        // `grep -rn` answers in a second, nine times, and once sat 7 minutes.
        for i in 0..9 {
            gaps.time("grep -rn", 900, i).unwrap();
        }
        gaps.time("grep -rn", 420_000, 10).unwrap();
        gaps.record(&row("grep -rn", 420_000, 10)).unwrap();
        // `just build-app` takes two minutes every time.
        for i in 0..3 {
            gaps.time("just build-app", 120_000, 20 + i).unwrap();
            gaps.record(&row("just build-app", 120_000, 20 + i))
                .unwrap();
        }
        let summary = summarize(&path);
        let grep = summary.iter().find(|g| g.head == "grep -rn").unwrap();
        assert_eq!(
            (grep.median_ms, grep.calls, grep.max_ms),
            (900, 10, 420_000)
        );
        assert!(grep.stalled());
        let build = summary.iter().find(|g| g.head == "just build-app").unwrap();
        assert_eq!(build.median_ms, 120_000);
        assert!(!build.stalled());
    }

    #[test]
    fn a_head_whose_calls_aged_out_rests_on_no_calls() {
        // `just tugplug-lint` runs in milliseconds; four calls once stalled past
        // the threshold, and its quick calls have since aged out of the capped
        // `call_times`. Its gaps remain, and they are no evidence of its usual
        // time, however many there are.
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("report_gaps.db");
        let gaps = ReportGaps::open(&path).unwrap();
        for i in 0..4 {
            gaps.record(&row("just tugplug-lint", 25_000 + i * 1_000, i))
                .unwrap();
        }
        let summary = summarize(&path);
        assert_eq!(summary[0].head, "just tugplug-lint");
        assert_eq!((summary[0].count, summary[0].calls), (4, 0));
        assert_eq!(summary[0].median_ms, 26_000, "the gaps' own, for display");
        // A recorded call is evidence again, and the median is read from it.
        gaps.time("just tugplug-lint", 40, 10).unwrap();
        let summary = summarize(&path);
        assert_eq!((summary[0].calls, summary[0].median_ms), (1, 40));
    }

    #[test]
    fn a_version_one_record_upgrades_and_keeps_its_gaps() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("report_gaps.db");
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(CREATE_REPORT_GAPS_SQL).unwrap();
            conn.execute(
                "INSERT INTO report_gaps (head, command, project_dir, session_id, wall_ms, ended_at_ms)
                 VALUES ('cargo nextest', 'cargo nextest run', '/p', 's', 30000, 1)",
                [],
            )
            .unwrap();
            conn.pragma_update(None, "user_version", 1i64).unwrap();
        }
        // A reader of the old record has no call times and still answers.
        assert_eq!(summarize(&path)[0].median_ms, 30_000);
        let gaps = ReportGaps::open(&path).unwrap();
        gaps.time("cargo nextest", 25_000, 2).unwrap();
        let summary = summarize(&path);
        assert_eq!((summary[0].count, summary[0].calls), (1, 1));
        assert_eq!(summary[0].median_ms, 25_000);
    }

    #[test]
    fn a_missing_record_is_an_empty_answer() {
        let dir = tempfile::tempdir().unwrap();
        assert!(summarize(&dir.path().join("none.db")).is_empty());
        // A file that is not a ledger — no table — reads the same way.
        let other = dir.path().join("other.db");
        Connection::open(&other)
            .unwrap()
            .execute_batch("CREATE TABLE x (a)")
            .unwrap();
        assert!(summarize(&other).is_empty());
    }

    #[test]
    fn call_and_gap_rows_read_newest_first_and_a_missing_record_or_table_has_none() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("report_gaps.db");
        assert!(call_rows(&path, None).is_empty());
        assert!(gap_rows(&path).is_empty());
        assert!(!path.exists(), "a read creates nothing");

        let gaps = ReportGaps::open(&path).unwrap();
        gaps.time("cargo build", 30_000, 1).unwrap();
        gaps.time("git status", 40, 2).unwrap();
        gaps.record(&row("cargo build", 30_000, 1)).unwrap();
        gaps.record(&row("just app-test", 90_000, 2)).unwrap();
        drop(gaps);
        assert_eq!(
            call_rows(&path, None),
            vec![
                ("git status".to_string(), 40),
                ("cargo build".to_string(), 30_000)
            ]
        );
        // A read as of a moment leaves out the calls that ended at or after it.
        assert_eq!(
            call_rows(&path, Some(2)),
            vec![("cargo build".to_string(), 30_000)]
        );
        assert_eq!(
            gap_rows(&path),
            vec![
                row("just app-test", 90_000, 2),
                row("cargo build", 30_000, 1)
            ]
        );

        let old = dir.path().join("old.db");
        Connection::open(&old)
            .unwrap()
            .execute_batch(CREATE_REPORT_GAPS_SQL)
            .unwrap();
        assert!(call_rows(&old, None).is_empty());
        let other = dir.path().join("other.db");
        Connection::open(&other)
            .unwrap()
            .execute_batch("CREATE TABLE x (a)")
            .unwrap();
        assert!(gap_rows(&other).is_empty());
    }

    #[test]
    fn a_newer_schema_refuses_the_open() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("report_gaps.db");
        {
            let conn = Connection::open(&path).unwrap();
            conn.pragma_update(None, "user_version", 999i64).unwrap();
        }
        assert!(matches!(
            ReportGaps::open(&path),
            Err(ReportGapsError::SchemaTooNew { on_disk: 999, .. })
        ));
    }
}
