//! SessionIndex — the machine-wide index of where sessions live.
//!
//! One row per session **segment** (one claude session uuid), holding only
//! the facts needed to *find* that session from outside the instance that
//! owns it: its uuid, the line it belongs to, its callsign, the project
//! directory it was opened on, and the instance that recorded it. Nothing
//! about its state, its transcript, or its work.
//!
//! **Machine-global**, beside `changes.db` and `prompt_history.db` rather
//! than inside an instance directory
//! (`tugcore::instance::session_index_db_path`). That placement is the
//! whole feature: a session's real ledger, `sessions.db`, is per-instance,
//! and a callsign is unique only within one of those, so a reference to a
//! session recorded by another instance — or in a project this instance
//! has never opened — is unanswerable from inside. The index is what lets
//! a reference resolve to "elsewhere on this machine" instead of to
//! nothing. Instance isolation of `sessions.db` is untouched: this file
//! holds the finding facts and never the session's truth.
//!
//! It lives in tugcore, not tugcast, because tugtool reads it and cannot
//! link tugcast (a binary crate).
//!
//! **Writers are tugcast only**, at spawn, rename, auto-title, and trash,
//! and their writes are telemetry-grade: a failed index write is logged
//! and never fails the ledger operation it rides. **Readers open
//! read-only** — the free functions at the bottom of this module — and a
//! missing file, a missing table, or an unreadable row is an empty answer
//! rather than an error, because a machine that has never run a build
//! carrying this index is exactly the machine a reference may be asked
//! about.
//!
//! The schema is gated on `PRAGMA user_version` with a registered
//! migration list, the regime of `tugcast::prompt_ledger`: a schema change
//! adds a migration and bumps [`SESSION_INDEX_SCHEMA_VERSION`], never
//! edits the DDL alone.

use parking_lot::Mutex;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OpenFlags, params};

/// Current on-disk schema version, stamped into `PRAGMA user_version`.
pub const SESSION_INDEX_SCHEMA_VERSION: i64 = 2;

/// Registered migrations, each keyed by the on-disk version it upgrades
/// *from*. Every migration whose `from` is at or above the version found
/// on disk is applied in order.
///
/// - **1 → 2**: `engine`, the engine the segment runs on
///   ([`crate::engine::Engine`]). Every row written before it is a Claude
///   session, which is what the default says.
const SESSION_INDEX_MIGRATIONS: &[(i64, &str)] = &[(
    1,
    "ALTER TABLE session_index ADD COLUMN engine TEXT NOT NULL DEFAULT 'claude';",
)];

/// A crash between the migration and the version stamp re-runs the column
/// add, which then finds the column already there.
fn migration_already_applied(err: &rusqlite::Error) -> bool {
    err.to_string().contains("duplicate column name")
}

const CREATE_SESSION_INDEX_SQL: &str = "
    CREATE TABLE IF NOT EXISTS session_index (
        session_id    TEXT PRIMARY KEY,
        line_id       TEXT NOT NULL DEFAULT '',
        callsign      TEXT,
        project_dir   TEXT NOT NULL,
        project_leaf  TEXT NOT NULL,
        instance      TEXT NOT NULL,
        title         TEXT,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        engine        TEXT NOT NULL DEFAULT 'claude'
    );
    CREATE INDEX IF NOT EXISTS session_index_callsign ON session_index(callsign);
";

/// The column list, spelled once so the reads and the row decoder cannot
/// drift apart in order.
const INDEX_COLUMNS: &str = "session_id, line_id, callsign, project_dir, project_leaf, \
     instance, title, created_at_ms, updated_at_ms, engine";

/// The same list against an index still at version 1, which has no `engine`.
/// tugcast migrates the file when it opens it, but a reader opens read-only
/// and migrates nothing, so a file no tugcast of this build has opened yet is
/// read with this: every one of its rows is a Claude session.
const INDEX_COLUMNS_V1: &str = "session_id, line_id, callsign, project_dir, project_leaf, \
     instance, title, created_at_ms, updated_at_ms, 'claude' AS engine";

#[derive(Debug, thiserror::Error)]
pub enum SessionIndexError {
    #[error("sqlite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("session index schema on disk is v{on_disk}, newer than this build's v{supported}")]
    SchemaTooNew { on_disk: i64, supported: i64 },
}

/// One indexed session segment.
///
/// `project_leaf` is **derived, never supplied**: [`SessionIndex::upsert`]
/// computes it from `project_dir` and writes that, so a caller building an
/// entry to write can leave it empty. It is a field on the struct because
/// reads return it, and a reader wants the basename the callsign half of a
/// `<project>/<callsign>` reference is compared against.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IndexEntry {
    /// Full claude session uuid, lowercase.
    pub session_id: String,
    /// The line of work this segment belongs to; empty when unknown.
    pub line_id: String,
    /// `lines.tag` — the callsign. `None` on a row recorded without one.
    pub callsign: Option<String>,
    /// The project directory, as the recording ledger held it.
    pub project_dir: String,
    /// Basename of `project_dir`, trailing `/` ignored. Derived by `upsert`.
    pub project_leaf: String,
    /// `TUG_INSTANCE_ID` of the recording instance, or `""` when unset.
    pub instance: String,
    /// User-given name, else the auto title, else `None`.
    pub title: Option<String>,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
    /// The engine the segment runs on, as stored: a [`crate::engine::Engine`]
    /// name, or one a newer build wrote that this build does not know.
    pub engine: String,
}

/// Basename of a project directory, ignoring any trailing separators.
/// An empty or separator-only path has no leaf and yields `""`.
pub fn project_leaf_of(project_dir: &str) -> String {
    let trimmed = project_dir.trim_end_matches('/');
    match trimmed.rsplit_once('/') {
        Some((_, leaf)) => leaf.to_string(),
        None => trimmed.to_string(),
    }
}

/// Milliseconds since the Unix epoch — the clock index writers stamp with.
pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// A writable handle on the index. Held by tugcast; every other reader
/// goes through the read-only free functions below.
#[derive(Debug)]
pub struct SessionIndex {
    db: Mutex<Connection>,
}

impl SessionIndex {
    /// The machine-global index path.
    pub fn default_path() -> PathBuf {
        crate::instance::session_index_db_path()
    }

    pub fn open(path: impl AsRef<Path>) -> Result<Self, SessionIndexError> {
        if let Some(dir) = path.as_ref().parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let conn = crate::ledger_db::open(path)?;
        Self::from_conn(conn)
    }

    /// In-memory index for tests.
    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self, SessionIndexError> {
        let conn = Connection::open_in_memory()?;
        Self::from_conn(conn)
    }

    fn from_conn(conn: Connection) -> Result<Self, SessionIndexError> {
        crate::ledger_db::apply_pragmas(&conn)?;
        // A version newer than this build means a newer instance owns the
        // shape: refuse the open rather than write rows against a schema
        // this build cannot describe. Callers treat an unopenable index as
        // absent, which costs a verdict its `elsewhere` arm and nothing
        // more.
        let schema = crate::ledger_db::LedgerSchema {
            db: rusqlite::DatabaseName::Main,
            version: SESSION_INDEX_SCHEMA_VERSION,
            migrations: SESSION_INDEX_MIGRATIONS,
            already_applied: migration_already_applied,
        };
        let migrated = crate::ledger_db::migrate(&conn, &schema, |conn| {
            conn.execute_batch(CREATE_SESSION_INDEX_SQL)
        })?;
        if let crate::ledger_db::Migrated::TooNew { on_disk } = migrated {
            return Err(SessionIndexError::SchemaTooNew {
                on_disk,
                supported: SESSION_INDEX_SCHEMA_VERSION,
            });
        }
        Ok(Self {
            db: Mutex::new(conn),
        })
    }

    /// The row recorded under one full session uuid, through this handle's
    /// own connection — the ledger's way to ask the index what it knew about
    /// a session before asking nothing and minting fresh.
    pub fn lookup_uuid(&self, uuid: &str) -> Option<IndexEntry> {
        let conn = self.db.lock();
        let sql = format!("SELECT {INDEX_COLUMNS} FROM session_index WHERE session_id = ?1");
        let mut stmt = conn.prepare(&sql).ok()?;
        let mut rows = stmt.query_map([uuid], |r| Ok(decode(r))).ok()?;
        rows.next().and_then(|r| r.ok())
    }

    /// Record a segment, or update the one already recorded under its uuid.
    ///
    /// An update keeps `created_at_ms` — when the segment was first seen is
    /// a fact about the past — and takes everything else from `entry`,
    /// because a rename, an auto-title, and a re-scan all arrive this way.
    /// `project_leaf` is computed here from `project_dir`, whatever the
    /// entry carries.
    pub fn upsert(&self, entry: &IndexEntry) -> Result<(), SessionIndexError> {
        let leaf = project_leaf_of(&entry.project_dir);
        let conn = self.db.lock();
        conn.execute(
            "INSERT INTO session_index
                (session_id, line_id, callsign, project_dir, project_leaf,
                 instance, title, created_at_ms, updated_at_ms, engine)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(session_id) DO UPDATE SET
                line_id       = excluded.line_id,
                callsign      = excluded.callsign,
                project_dir   = excluded.project_dir,
                project_leaf  = excluded.project_leaf,
                instance      = excluded.instance,
                title         = excluded.title,
                updated_at_ms = excluded.updated_at_ms,
                engine        = excluded.engine",
            params![
                entry.session_id,
                entry.line_id,
                entry.callsign,
                entry.project_dir,
                leaf,
                entry.instance,
                entry.title,
                entry.created_at_ms,
                entry.updated_at_ms,
                entry.engine,
            ],
        )?;
        Ok(())
    }

    /// Retitle every segment of one line. Scoped by `(instance, line_id)`
    /// because a line id is unique within the instance that minted it, and
    /// a bare `line_id` match could retitle a stranger's line.
    pub fn retitle_line(
        &self,
        instance: &str,
        line_id: &str,
        title: Option<&str>,
    ) -> Result<usize, SessionIndexError> {
        let conn = self.db.lock();
        let touched = conn.execute(
            "UPDATE session_index SET title = ?3, updated_at_ms = ?4
             WHERE instance = ?1 AND line_id = ?2",
            params![instance, line_id, title, now_ms()],
        )?;
        Ok(touched)
    }

    /// Whether any segment of `instance` is still recorded on `line_id`.
    pub fn names_line(&self, instance: &str, line_id: &str) -> Result<bool, SessionIndexError> {
        let conn = self.db.lock();
        Ok(conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM session_index
                            WHERE instance = ?1 AND line_id = ?2)",
            params![instance, line_id],
            |row| row.get(0),
        )?)
    }

    /// Move every segment of one line onto `became`, the line it was folded
    /// into, under the callsign that line wears. Scoped by instance as
    /// [`retitle_line`](Self::retitle_line) is, and for its reason.
    pub fn rejoin_line(
        &self,
        instance: &str,
        line_id: &str,
        became: &str,
        callsign: &str,
    ) -> Result<usize, SessionIndexError> {
        let conn = self.db.lock();
        let moved = conn.execute(
            "UPDATE session_index SET line_id = ?3, callsign = ?4, updated_at_ms = ?5
             WHERE instance = ?1 AND line_id = ?2",
            params![instance, line_id, became, callsign, now_ms()],
        )?;
        Ok(moved)
    }

    /// Refile every segment recorded under instance `from` as `to`'s.
    ///
    /// For an instance whose data dir was renamed: the ledger that minted
    /// those rows' line ids is now `to`'s ledger, so the rows are `to`'s
    /// own, and left under the old name they would read as another
    /// instance's — a retitle scoped to `(instance, line_id)` would miss
    /// them, and the crash-debris demote would refuse their sessions.
    /// Idempotent: with no row under `from` it changes nothing.
    pub fn adopt_instance(&self, from: &str, to: &str) -> Result<usize, SessionIndexError> {
        let conn = self.db.lock();
        let moved = conn.execute(
            "UPDATE session_index SET instance = ?2 WHERE instance = ?1",
            params![from, to],
        )?;
        Ok(moved)
    }

    /// Set the engine one segment runs on. A segment the index has no row for
    /// is left alone: the next upsert writes the engine with everything else.
    pub fn set_engine(&self, session_id: &str, engine: &str) -> Result<usize, SessionIndexError> {
        let conn = self.db.lock();
        let touched = conn.execute(
            "UPDATE session_index SET engine = ?2, updated_at_ms = ?3 WHERE session_id = ?1",
            params![session_id, engine, now_ms()],
        )?;
        Ok(touched)
    }

    /// Forget one segment. The only delete there is — trash is what calls
    /// it, and the index carries no retention policy.
    pub fn remove(&self, session_id: &str) -> Result<usize, SessionIndexError> {
        let conn = self.db.lock();
        let removed = conn.execute(
            "DELETE FROM session_index WHERE session_id = ?1",
            params![session_id],
        )?;
        Ok(removed)
    }

    #[cfg(test)]
    fn all(&self) -> Vec<IndexEntry> {
        let conn = self.db.lock();
        let sql = format!("SELECT {INDEX_COLUMNS} FROM session_index ORDER BY session_id");
        let mut stmt = conn.prepare(&sql).expect("prepare");
        stmt.query_map([], |r| Ok(decode(r)))
            .expect("query")
            .filter_map(|r| r.ok())
            .collect()
    }
}

fn decode(row: &rusqlite::Row<'_>) -> IndexEntry {
    IndexEntry {
        session_id: row.get(0).unwrap_or_default(),
        line_id: row.get(1).unwrap_or_default(),
        callsign: row.get(2).ok().flatten(),
        project_dir: row.get(3).unwrap_or_default(),
        project_leaf: row.get(4).unwrap_or_default(),
        instance: row.get(5).unwrap_or_default(),
        title: row.get(6).ok().flatten(),
        created_at_ms: row.get(7).unwrap_or_default(),
        updated_at_ms: row.get(8).unwrap_or_default(),
        engine: row
            .get(9)
            .unwrap_or_else(|_| crate::engine::Engine::default().as_str().to_string()),
    }
}

/// Open the index read-only, or `None` when there is nothing to read.
///
/// Read-only is the contract for every reader outside tugcast: a second
/// writable connection on a shared WAL file is the failure neighborhood
/// `tugcore::ledger_db` exists to close, and nothing outside the recording
/// instance has business writing here. A file that does not exist yet is
/// not an error — it is the state of every machine before its first
/// session is recorded.
fn open_reader(path: &Path) -> Option<Connection> {
    if !path.exists() {
        return None;
    }
    Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).ok()
}

fn query(path: &Path, sql: &str, args: &[&dyn rusqlite::ToSql]) -> Vec<IndexEntry> {
    let Some(conn) = open_reader(path) else {
        return Vec::new();
    };
    // An index still at version 1 has no `engine` column, and this read-only
    // open cannot add one: read it with the version-1 list.
    let v1 = sql.replacen(INDEX_COLUMNS, INDEX_COLUMNS_V1, 1);
    let Some(mut stmt) = conn.prepare(sql).or_else(|_| conn.prepare(&v1)).ok() else {
        // A missing table is an index written by a build that had none —
        // the same empty answer as a missing file.
        return Vec::new();
    };
    let Ok(rows) = stmt.query_map(args, |r| Ok(decode(r))) else {
        return Vec::new();
    };
    rows.filter_map(|r| r.ok()).collect()
}

/// The row for one full session uuid: at most one, by primary key.
pub fn lookup_uuid(path: &Path, uuid: &str) -> Vec<IndexEntry> {
    let sql = format!("SELECT {INDEX_COLUMNS} FROM session_index WHERE session_id = ?1");
    query(path, &sql, &[&uuid])
}

/// Every row the index holds, in no particular order — the machine-wide
/// half of the Overview's session surface, which merges it with the asking
/// ledger's own rows and scopes it in memory. An unreadable index is an
/// empty answer, as for every other read here.
pub fn all_entries(path: &Path) -> Vec<IndexEntry> {
    let sql = format!("SELECT {INDEX_COLUMNS} FROM session_index");
    query(path, &sql, &[])
}

/// Every project directory a session has been opened on, the one used most
/// recently first, spelled as the recording ledger held it. Whether each is
/// still on disk is the caller's to ask.
pub fn project_dirs(path: &Path) -> Vec<String> {
    strings(
        path,
        "SELECT project_dir FROM session_index WHERE project_dir <> '' \
         GROUP BY project_dir ORDER BY MAX(updated_at_ms) DESC, project_dir",
        &[],
    )
}

/// Every segment of the line of work `session_id` belongs to, itself always
/// among them: a session the index does not know, or one on no line, is a line
/// of one.
pub fn line_segments(path: &Path, session_id: &str) -> Vec<String> {
    let mut segments = strings(
        path,
        "SELECT session_id FROM session_index WHERE line_id <> '' AND line_id = \
         (SELECT line_id FROM session_index WHERE session_id = ?1) ORDER BY session_id",
        &[&session_id],
    );
    if !segments.iter().any(|segment| segment == session_id) {
        segments.push(session_id.to_owned());
    }
    segments
}

/// The first column of every row `sql` selects, empty when the index cannot
/// be read.
fn strings(path: &Path, sql: &str, args: &[&dyn rusqlite::ToSql]) -> Vec<String> {
    let Some(conn) = open_reader(path) else {
        return Vec::new();
    };
    let Ok(mut stmt) = conn.prepare(sql) else {
        return Vec::new();
    };
    stmt.query_map(args, |row| row.get(0))
        .map(|rows| rows.filter_map(Result::ok).collect())
        .unwrap_or_default()
}

/// Where the machine-wide record begins: the oldest segment's `created_at_ms`
/// and the row count, read through the same read-only open every other
/// reader takes. `None` is an index that cannot be read — no file yet, or a
/// file with no table — which a caller reports as unavailable rather than as
/// empty; an index with no rows answers `Some` with a count of zero.
pub fn horizon(path: &Path) -> Option<crate::ledger_db::RecordHorizon> {
    let conn = open_reader(path)?;
    conn.query_row(
        "SELECT MIN(created_at_ms), COUNT(*) FROM session_index",
        [],
        |row| {
            Ok(crate::ledger_db::RecordHorizon {
                oldest_ms: row.get(0)?,
                count: row.get(1)?,
            })
        },
    )
    .ok()
}

/// Every row whose uuid starts with `prefix` — the short-id arm, which is
/// ambiguous by construction and so answers with all of them.
pub fn lookup_prefix(path: &Path, prefix: &str) -> Vec<IndexEntry> {
    let sql = format!(
        "SELECT {INDEX_COLUMNS} FROM session_index \
         WHERE session_id LIKE ?1 ESCAPE '\\' ORDER BY session_id"
    );
    let pattern = format!("{}%", escape_like(prefix));
    query(path, &sql, &[&pattern])
}

/// Every row carrying `callsign`, narrowed to one project leaf when the
/// reference named one. A callsign is unique per ledger, not per machine,
/// so more than one row is the ordinary ambiguous case rather than a fault.
pub fn lookup_callsign(path: &Path, callsign: &str, project_leaf: Option<&str>) -> Vec<IndexEntry> {
    match project_leaf {
        Some(leaf) => {
            let sql = format!(
                "SELECT {INDEX_COLUMNS} FROM session_index \
                 WHERE callsign = ?1 AND project_leaf = ?2 ORDER BY session_id"
            );
            query(path, &sql, &[&callsign, &leaf])
        }
        None => {
            let sql = format!(
                "SELECT {INDEX_COLUMNS} FROM session_index \
                 WHERE callsign = ?1 ORDER BY session_id"
            );
            query(path, &sql, &[&callsign])
        }
    }
}

/// Escape the `LIKE` metacharacters so a prefix carrying one matches
/// literally. Paired with `ESCAPE '\'` in the query.
fn escape_like(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        if matches!(ch, '%' | '_' | '\\') {
            out.push('\\');
        }
        out.push(ch);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(uuid: &str, callsign: &str, project_dir: &str) -> IndexEntry {
        IndexEntry {
            session_id: uuid.into(),
            line_id: "line-1".into(),
            callsign: Some(callsign.into()),
            project_dir: project_dir.into(),
            project_leaf: String::new(),
            instance: "debug-a".into(),
            title: None,
            created_at_ms: 1_000,
            updated_at_ms: 1_000,
            engine: "claude".into(),
        }
    }

    fn on_disk() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("session_index.db");
        (dir, path)
    }

    #[test]
    fn upsert_round_trips_and_derives_the_project_leaf() {
        let (_dir, path) = on_disk();
        let index = SessionIndex::open(&path).unwrap();
        index
            .upsert(&entry("aaaa1111", "curly-apple", "/u/src/eucit/"))
            .unwrap();

        let found = lookup_uuid(&path, "aaaa1111");
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].project_leaf, "eucit");
        assert_eq!(found[0].callsign.as_deref(), Some("curly-apple"));
        assert_eq!(found[0].instance, "debug-a");
    }

    #[test]
    fn project_dirs_are_named_once_the_most_recent_first() {
        let (_dir, path) = on_disk();
        assert!(project_dirs(&path).is_empty(), "no file is no projects");
        let index = SessionIndex::open(&path).unwrap();
        for (uuid, dir, at) in [
            ("aaaa1111", "/u/src/eucit", 1),
            ("bbbb2222", "/u/src/tug", 2),
            ("cccc3333", "/u/src/eucit", 3),
        ] {
            let mut row = entry(uuid, "curly-apple", dir);
            row.updated_at_ms = at;
            index.upsert(&row).unwrap();
        }
        assert_eq!(project_dirs(&path), ["/u/src/eucit", "/u/src/tug"]);
    }

    #[test]
    fn a_line_is_its_segments_and_an_unknown_session_is_a_line_of_one() {
        let (_dir, path) = on_disk();
        let index = SessionIndex::open(&path).unwrap();
        for (uuid, line) in [
            ("aaaa1111", "line-1"),
            ("bbbb2222", "line-1"),
            ("cccc3333", "line-2"),
            ("dddd4444", ""),
            ("eeee5555", ""),
        ] {
            let mut row = entry(uuid, "curly-apple", "/u/src/tug");
            row.line_id = line.into();
            index.upsert(&row).unwrap();
        }
        assert_eq!(line_segments(&path, "bbbb2222"), ["aaaa1111", "bbbb2222"]);
        assert_eq!(line_segments(&path, "dddd4444"), ["dddd4444"]);
        assert_eq!(line_segments(&path, "ffff6666"), ["ffff6666"]);
    }

    #[test]
    fn the_horizon_is_the_oldest_segment_and_the_count_and_a_missing_index_is_unavailable() {
        let (_dir, path) = on_disk();
        assert_eq!(horizon(&path), None, "no file is not an empty index");

        let index = SessionIndex::open(&path).unwrap();
        assert_eq!(
            horizon(&path),
            Some(crate::ledger_db::RecordHorizon {
                oldest_ms: None,
                count: 0
            }),
            "an index with no rows has no oldest row and says so"
        );

        let mut older = entry("aaaa1111", "curly-apple", "/u/src/eucit");
        older.created_at_ms = 500;
        index.upsert(&older).unwrap();
        index
            .upsert(&entry("bbbb2222", "odd-kiln", "/u/src/tug"))
            .unwrap();
        assert_eq!(
            horizon(&path),
            Some(crate::ledger_db::RecordHorizon {
                oldest_ms: Some(500),
                count: 2
            })
        );
    }

    #[test]
    fn a_second_upsert_updates_title_and_keeps_created_at() {
        let (_dir, path) = on_disk();
        let index = SessionIndex::open(&path).unwrap();
        index
            .upsert(&entry("aaaa1111", "curly-apple", "/u/src/eucit"))
            .unwrap();

        let mut again = entry("aaaa1111", "curly-apple", "/u/src/eucit");
        again.title = Some("Session Atom Reach".into());
        again.created_at_ms = 9_999; // ignored on an update
        again.updated_at_ms = 5_000;
        index.upsert(&again).unwrap();

        let found = lookup_uuid(&path, "aaaa1111");
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].title.as_deref(), Some("Session Atom Reach"));
        assert_eq!(
            found[0].created_at_ms, 1_000,
            "created_at is a fact about the past"
        );
        assert_eq!(found[0].updated_at_ms, 5_000);
    }

    #[test]
    fn lookup_callsign_with_and_without_a_project_half() {
        let (_dir, path) = on_disk();
        let index = SessionIndex::open(&path).unwrap();
        index
            .upsert(&entry("aaaa1111", "curly-apple", "/u/src/eucit"))
            .unwrap();
        index
            .upsert(&entry("bbbb2222", "curly-apple", "/u/src/tug"))
            .unwrap();

        let both = lookup_callsign(&path, "curly-apple", None);
        assert_eq!(
            both.len(),
            2,
            "a callsign is unique per ledger, not per machine"
        );

        let narrowed = lookup_callsign(&path, "curly-apple", Some("eucit"));
        assert_eq!(narrowed.len(), 1);
        assert_eq!(narrowed[0].session_id, "aaaa1111");

        assert!(lookup_callsign(&path, "curly-apple", Some("nosuch")).is_empty());
    }

    #[test]
    fn lookup_prefix_returns_every_row_sharing_it() {
        let (_dir, path) = on_disk();
        let index = SessionIndex::open(&path).unwrap();
        index
            .upsert(&entry("abcd1234ffff", "one", "/u/src/a"))
            .unwrap();
        index
            .upsert(&entry("abcd1234eeee", "two", "/u/src/b"))
            .unwrap();
        index
            .upsert(&entry("99991234eeee", "three", "/u/src/c"))
            .unwrap();

        let shared = lookup_prefix(&path, "abcd1234");
        assert_eq!(shared.len(), 2);
        assert_eq!(shared[0].session_id, "abcd1234eeee");
        assert_eq!(shared[1].session_id, "abcd1234ffff");

        // A prefix carrying a LIKE metacharacter matches literally.
        assert!(lookup_prefix(&path, "abcd%").is_empty());
    }

    #[test]
    fn adopt_instance_refiles_only_the_named_instances_rows() {
        let (_dir, path) = on_disk();
        let index = SessionIndex::open(&path).unwrap();

        let mut stranded = entry("aaaa1111", "curly-apple", "/u/src/eucit");
        stranded.instance = crate::instance::STRANDED_RELEASE_INSTANCE.into();
        index.upsert(&stranded).unwrap();

        let mut already = entry("bbbb2222", "zany-ghost", "/u/src/eucit");
        already.instance = crate::instance::RELEASE_INSTANCE.into();
        index.upsert(&already).unwrap();

        // `entry` files under `debug-a`: another instance's, left alone.
        index
            .upsert(&entry("cccc3333", "warm-grit", "/u/src/tug"))
            .unwrap();

        let moved = index
            .adopt_instance(
                crate::instance::STRANDED_RELEASE_INSTANCE,
                crate::instance::RELEASE_INSTANCE,
            )
            .unwrap();
        assert_eq!(moved, 1);

        let by_id = |id: &str| index.lookup_uuid(id).unwrap();
        assert_eq!(by_id("aaaa1111").instance, "release-main");
        assert_eq!(by_id("aaaa1111").callsign.as_deref(), Some("curly-apple"));
        assert_eq!(by_id("bbbb2222").instance, "release-main");
        assert_eq!(by_id("cccc3333").instance, "debug-a");

        // A retitle scoped to the adopting instance now reaches the row.
        assert_eq!(
            index
                .retitle_line("release-main", "line-1", Some("Named"))
                .unwrap(),
            2
        );

        // Idempotent.
        let again = index
            .adopt_instance(
                crate::instance::STRANDED_RELEASE_INSTANCE,
                crate::instance::RELEASE_INSTANCE,
            )
            .unwrap();
        assert_eq!(again, 0);
    }

    #[test]
    fn retitle_line_touches_only_that_instance_and_line() {
        let (_dir, path) = on_disk();
        let index = SessionIndex::open(&path).unwrap();
        index
            .upsert(&entry("aaaa1111", "curly-apple", "/u/src/eucit"))
            .unwrap();

        let mut other_line = entry("bbbb2222", "zany-ghost", "/u/src/eucit");
        other_line.line_id = "line-2".into();
        index.upsert(&other_line).unwrap();

        let mut other_instance = entry("cccc3333", "warm-grit", "/u/src/tug");
        other_instance.instance = "debug-b".into();
        index.upsert(&other_instance).unwrap();

        let touched = index
            .retitle_line("debug-a", "line-1", Some("Named"))
            .unwrap();
        assert_eq!(touched, 1);

        for row in index.all() {
            let expected = if row.session_id == "aaaa1111" {
                Some("Named")
            } else {
                None
            };
            assert_eq!(row.title.as_deref(), expected, "row {}", row.session_id);
        }
    }

    #[test]
    fn remove_forgets_one_segment() {
        let (_dir, path) = on_disk();
        let index = SessionIndex::open(&path).unwrap();
        index
            .upsert(&entry("aaaa1111", "curly-apple", "/u/src/eucit"))
            .unwrap();
        assert_eq!(index.remove("aaaa1111").unwrap(), 1);
        assert!(lookup_uuid(&path, "aaaa1111").is_empty());
        assert_eq!(index.remove("aaaa1111").unwrap(), 0);
    }

    /// An index a build before engines wrote: version 1, no `engine` column.
    fn a_version_one_index(path: &Path) {
        let conn = Connection::open(path).unwrap();
        conn.execute_batch(
            "CREATE TABLE session_index (
                session_id    TEXT PRIMARY KEY,
                line_id       TEXT NOT NULL DEFAULT '',
                callsign      TEXT,
                project_dir   TEXT NOT NULL,
                project_leaf  TEXT NOT NULL,
                instance      TEXT NOT NULL,
                title         TEXT,
                created_at_ms INTEGER NOT NULL,
                updated_at_ms INTEGER NOT NULL
            );
            CREATE INDEX session_index_callsign ON session_index(callsign);
            INSERT INTO session_index VALUES
                ('uuid-old', 'line-1', 'quiet-fox', '/w/tug', 'tug', 'debug-a', NULL, 1, 2);
            PRAGMA user_version = 1;",
        )
        .unwrap();
    }

    #[test]
    fn a_version_one_index_reads_as_claude_and_migrates_to_two() {
        let (_dir, path) = on_disk();
        a_version_one_index(&path);

        // A reader opens read-only and migrates nothing; it still answers.
        let before = lookup_uuid(&path, "uuid-old");
        assert_eq!(before.len(), 1);
        assert_eq!(before[0].engine, "claude");
        assert_eq!(before[0].callsign.as_deref(), Some("quiet-fox"));

        // The writer's open migrates it, and the row keeps everything it had.
        let index = SessionIndex::open(&path).expect("open migrates");
        let version: i64 = index
            .db
            .lock()
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .unwrap();
        assert_eq!(version, SESSION_INDEX_SCHEMA_VERSION);
        assert_eq!(version, 2);
        let after = index.lookup_uuid("uuid-old").expect("the row survives");
        assert_eq!(after.engine, "claude");
        assert_eq!(after.created_at_ms, 1);

        assert_eq!(index.set_engine("uuid-old", "from-the-future").unwrap(), 1);
        assert_eq!(
            lookup_uuid(&path, "uuid-old")[0].engine,
            "from-the-future",
            "a name this build does not know is kept as written"
        );
        assert_eq!(index.set_engine("uuid-none", "claude").unwrap(), 0);
    }

    #[test]
    fn a_newer_schema_refuses_to_open() {
        let (_dir, path) = on_disk();
        {
            let conn = crate::ledger_db::open(&path).unwrap();
            conn.pragma_update(None, "user_version", 999i64).unwrap();
        }
        let err = SessionIndex::open(&path).unwrap_err();
        assert!(
            matches!(
                err,
                SessionIndexError::SchemaTooNew {
                    on_disk: 999,
                    supported: SESSION_INDEX_SCHEMA_VERSION
                }
            ),
            "unexpected error: {err}"
        );
    }

    #[test]
    fn a_lookup_against_a_missing_file_is_empty_not_an_error() {
        let dir = tempfile::tempdir().unwrap();
        let nowhere = dir.path().join("never-written.db");
        assert!(lookup_uuid(&nowhere, "aaaa1111").is_empty());
        assert!(lookup_prefix(&nowhere, "aaaa1111").is_empty());
        assert!(lookup_callsign(&nowhere, "curly-apple", None).is_empty());
    }

    #[test]
    fn an_in_memory_index_takes_the_same_writes() {
        let index = SessionIndex::open_in_memory().unwrap();
        index
            .upsert(&entry("aaaa1111", "curly-apple", "/u/src/eucit"))
            .unwrap();
        let rows = index.all();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].project_leaf, "eucit");
    }

    #[test]
    fn project_leaf_of_ignores_trailing_separators() {
        assert_eq!(project_leaf_of("/u/src/tug"), "tug");
        assert_eq!(project_leaf_of("/u/src/tug/"), "tug");
        assert_eq!(project_leaf_of("/u/src/tug///"), "tug");
        assert_eq!(project_leaf_of("tug"), "tug");
        assert_eq!(project_leaf_of("/"), "");
        assert_eq!(project_leaf_of(""), "");
    }
}
