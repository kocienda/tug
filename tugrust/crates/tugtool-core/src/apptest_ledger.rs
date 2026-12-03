//! The app-test results ledger — what every app-test run leaves behind.
//!
//! One row per run and one row per file in it: the verdict, the counts, the
//! wall time, the `HEAD` it ran against and whether that tree was dirty, how
//! the run was selected, and whether the file took the screen. The runner
//! already computes all of it to render its summary; this module is where it
//! stops dying with the shell.
//!
//! The question it exists to answer is asked at exactly one moment — a file
//! is red and the reader wants to know whether it was red before they touched
//! it. [`file_history`] answers it in one of three ways, and the report prints
//! the answer beside the failure.
//!
//! **Machine-global**, beside `changes.db` rather than inside an instance
//! directory (`tugcore::instance::apptest_results_db_path`), and keyed by the
//! **resolved base checkout** rather than the directory the run executed in.
//! An arc worktree and the checkout it forked from are one project, and the
//! motivating incident lived in exactly that split: the run that hit the red
//! file was on an arc, and the runs that could have exonerated it were on
//! `main`. History keyed by raw root would have kept those apart.

use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;

/// Current on-disk schema version, stamped into `PRAGMA user_version`.
pub const APPTEST_RESULTS_SCHEMA_VERSION: i64 = 3;

/// Registered migrations, each keyed by the on-disk version it upgrades
/// *from*. Every migration whose `from` is at or above the version found on
/// disk is applied in order. A schema change adds an entry here and bumps
/// [`APPTEST_RESULTS_SCHEMA_VERSION`] — never edits the DDL alone.
///
/// - v1 → v2: the `reach` table, one executed-function map per test file.
/// - v2 → v3: `runs.stopped_reason`, why a run was stopped before it ran
///   every file it was asked to.
const APPTEST_RESULTS_MIGRATIONS: &[(i64, &str)] =
    &[(1, CREATE_REACH_SQL), (2, ADD_STOPPED_REASON_SQL)];

/// The column a stopped run's reason lives in. Null on every run that was
/// not stopped, which is all of them before v3.
const ADD_STOPPED_REASON_SQL: &str = "ALTER TABLE runs ADD COLUMN stopped_reason TEXT;";

/// Which functions each test file executed, as the instrumented deck recorded
/// them. One row per `(base_root, file)`, replaced by whichever run last
/// executed that file; `head_sha` is the tree the map was recorded against,
/// so a reader can tell a function the map never knew from one it did not
/// reach. `map` is JSON: `{ "<path>": { "n": <int>, "hit": ["<name>", …] } }`.
const CREATE_REACH_SQL: &str = "
    CREATE TABLE IF NOT EXISTS reach (
        base_root   TEXT    NOT NULL,
        file        TEXT    NOT NULL,
        head_sha    TEXT    NOT NULL,
        recorded_at INTEGER NOT NULL,
        map         TEXT    NOT NULL,
        PRIMARY KEY (base_root, file)
    );
";

/// How many runs are kept per base root. Older runs are deleted at record
/// time, and their result rows follow by cascade. Diagnostic telemetry whose
/// value is recency, not completeness — at the observed selective-run cadence
/// this is months of history.
pub const MAX_RUNS_PER_ROOT: i64 = 500;

const CREATE_APPTEST_RESULTS_SQL: &str = "
    CREATE TABLE IF NOT EXISTS runs (
        id          INTEGER PRIMARY KEY,
        started_at  INTEGER NOT NULL,
        ended_at    INTEGER NOT NULL,
        base_root   TEXT    NOT NULL,
        run_root    TEXT    NOT NULL,
        branch      TEXT    NOT NULL,
        head_sha    TEXT    NOT NULL,
        dirty       INTEGER NOT NULL,
        sweep       TEXT    NOT NULL,
        selection   TEXT    NOT NULL,
        wall_secs   INTEGER NOT NULL,
        verdict     TEXT    NOT NULL,
        stopped_reason TEXT
    );
    CREATE TABLE IF NOT EXISTS results (
        run_id      INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        file        TEXT    NOT NULL,
        status      TEXT    NOT NULL,
        passed      INTEGER NOT NULL,
        total       INTEGER NOT NULL,
        secs        INTEGER NOT NULL,
        foreground  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS results_by_file ON results (file, run_id);
    CREATE INDEX IF NOT EXISTS runs_by_base ON runs (base_root, id);
";

#[derive(Debug, thiserror::Error)]
pub enum ApptestLedgerError {
    #[error("sqlite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("app-test results schema on disk is v{on_disk}, newer than this build's v{supported}")]
    SchemaTooNew { on_disk: i64, supported: i64 },
}

/// One file's outcome within a run, as the runner's `RESULT_ROWS` hold it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FileResult {
    pub file: String,
    /// `PASS` | `FAIL` | `ERR` | `SKIP` | `OVERTIME` | `STALLED`, or the
    /// `WEDGED` older runs recorded for what is now `STALLED`.
    pub status: String,
    pub passed: i64,
    pub total: i64,
    pub secs: i64,
    /// Whether the file ran from the foreground queue.
    #[serde(default)]
    pub foreground: bool,
    /// A red file's failures, as the report's `Failures:` section names them.
    /// They ride the payload so the run can also be recorded where `tugtool
    /// test last` reads it ([`crate::test_ledger::apptest_run`]); this ledger
    /// keeps the file's status and counts, not its failures.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub failures: Vec<FileFailure>,
}

/// One failure of a red app-test file: the test's title, the assertion's
/// message, and where in the test file it failed.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct FileFailure {
    pub title: String,
    #[serde(default)]
    pub message: String,
    #[serde(default)]
    pub location: String,
}

/// A whole run, ready to record.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunRecord {
    pub started_at: i64,
    pub ended_at: i64,
    /// The literal root the run executed in; the base root is resolved from
    /// it here, so the resolution rule lives in exactly one language.
    pub run_root: String,
    pub branch: String,
    pub head_sha: String,
    pub dirty: bool,
    /// The runner's own sweep label (`core` | `explicit-files`).
    pub sweep: String,
    /// How the run was selected (`changed` | `all` | `core` | `explicit`).
    /// Absent means `explicit` — the runner never guesses.
    #[serde(default = "default_selection")]
    pub selection: String,
    pub wall_secs: i64,
    /// `PASS` | `FAIL` | `STOPPED`. A run is `STOPPED` when the runner
    /// halted it before every file ran because the machine could not run
    /// them — today only a wedged GPU service — and `stopped_reason` says
    /// why. Its files that did not pass are recorded `STALLED`, a machine
    /// state rather than a test result, and the files it never launched are
    /// not recorded at all.
    pub verdict: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stopped_reason: Option<String>,
    pub files: Vec<FileResult>,
}

fn default_selection() -> String {
    "explicit".to_string()
}

/// What a record left behind.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordedRun {
    pub run_id: i64,
    /// How many runs retention removed to make room for this one.
    pub pruned: usize,
}

/// The green a file was last recorded at.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LastGreen {
    pub sha: String,
    /// UTC date of the run's `ended_at`, `YYYY-MM-DD`.
    pub date: String,
    /// How many **recorded** runs ago it was — an interrupted run leaves no
    /// row, so this is not a count of runs attempted, and the rendering says
    /// "recorded" in those words.
    pub runs_ago: i64,
    /// Whether that green was recorded on a dirty tree. Materially weaker
    /// evidence than a clean one, so it rides the answer rather than being
    /// flattened away.
    pub dirty: bool,
    /// How many files actually ran in that run — the run's **batch size**.
    ///
    /// The fact that tells a defect from contention. Some files pass alone in
    /// six seconds and time out at eighty in a sixteen-file batch, and until
    /// this rode the answer the `history:` line recorded *the run* without
    /// recording *the run's size*, so the two shapes read identically. A file
    /// red only in large batches and green alone is contention; one red alone
    /// too is a defect.
    ///
    /// Derived — `COUNT(*)` over the run's non-`SKIP` result rows — rather
    /// than stored as a column, so it cannot disagree with the rows it counts.
    /// A skipped file never ran and so never contended.
    pub files_in_run: i64,
}

/// One of the three answers ([P06]).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "answer", rename_all = "kebab-case")]
pub enum History {
    /// The file's most recent recorded outcome was a pass.
    LastGreen {
        #[serde(flatten)]
        green: LastGreen,
    },
    /// The file's most recent recorded outcomes are a run of failures.
    #[serde(rename_all = "camelCase")]
    RedStreak {
        /// Length of the consecutive failing tail — not every red ever
        /// recorded.
        count: i64,
        back_to_sha: String,
        back_to_date: String,
        /// The smallest and largest batch size across the streak. Equal when
        /// every red ran at the same size, which is the common case and reads
        /// as one number.
        min_files_in_run: i64,
        max_files_in_run: i64,
        /// The green before the streak, when there is one.
        #[serde(skip_serializing_if = "Option::is_none")]
        last_green: Option<LastGreen>,
    },
    /// Nothing recorded for this file on this base root.
    NoHistory,
}

/// A file paired with its answer.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FileHistory {
    pub file: String,
    #[serde(flatten)]
    pub history: History,
    /// The newest recorded outcome's duration in seconds — what a selection
    /// that must cut can break its last tie on. `None` with no outcomes.
    #[serde(rename = "lastSecs", skip_serializing_if = "Option::is_none")]
    pub last_secs: Option<i64>,
    /// The newest [`RECENT_SECS_LEN`] recorded outcomes' durations, newest
    /// first — what the runner's wedge cap takes a median of, so one slow run
    /// does not triple the next cap. Empty, and omitted, with no outcomes.
    #[serde(rename = "recentSecs", skip_serializing_if = "Vec::is_empty")]
    pub recent_secs: Vec<i64>,
}

/// How many recorded durations [`FileHistory::recent_secs`] carries: enough
/// to shrug off one slow run, few enough that a file made slower on purpose
/// moves its cap within a handful of runs.
pub const RECENT_SECS_LEN: usize = 5;

/// The machine-global ledger path.
pub fn default_path() -> PathBuf {
    tugcore::instance::apptest_results_db_path()
}

/// Open (or create) the ledger, bringing the schema to the current version.
pub fn open_ledger(path: impl AsRef<Path>) -> Result<Connection, ApptestLedgerError> {
    if let Some(dir) = path.as_ref().parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let conn = tugcore::ledger_db::open(path)?;
    prepare(&conn)?;
    Ok(conn)
}

/// Bring a connection's schema to the current version. Split out so tests can
/// exercise it against an in-memory connection.
fn prepare(conn: &Connection) -> Result<(), ApptestLedgerError> {
    // `results` cascades from `runs`, and SQLite leaves foreign keys off per
    // connection unless asked — asserted here rather than assumed of
    // `ledger_db::apply_pragmas`, whose contract is journaling.
    conn.pragma_update(None, "foreign_keys", true)?;
    // A version newer than this build means a newer tugtool owns the shape:
    // refuse the open rather than writing rows against an unknown schema. The
    // recipe treats an unopenable ledger as absent, and absence is loud.
    let schema = tugcore::ledger_db::LedgerSchema {
        db: rusqlite::DatabaseName::Main,
        version: APPTEST_RESULTS_SCHEMA_VERSION,
        migrations: APPTEST_RESULTS_MIGRATIONS,
        already_applied: tugcore::ledger_db::no_migration_error_absorbed,
    };
    let migrated = tugcore::ledger_db::migrate(conn, &schema, |conn| {
        conn.execute_batch(CREATE_APPTEST_RESULTS_SQL)?;
        conn.execute_batch(CREATE_REACH_SQL)
    })?;
    if let tugcore::ledger_db::Migrated::TooNew { on_disk } = migrated {
        return Err(ApptestLedgerError::SchemaTooNew {
            on_disk,
            supported: APPTEST_RESULTS_SCHEMA_VERSION,
        });
    }
    Ok(())
}

/// Resolve a run root to the base checkout every history query keys on: a
/// linked worktree resolves to the checkout it was forked from, and anything
/// else is its own base.
pub fn resolve_base_root(run_root: &Path) -> String {
    tugcore::registry::base_checkout(run_root)
        .to_string_lossy()
        .into_owned()
}

/// Record one run and its per-file results, then prune this base root's
/// history back to [`MAX_RUNS_PER_ROOT`].
pub fn record_run(
    conn: &mut Connection,
    run: &RunRecord,
) -> Result<RecordedRun, ApptestLedgerError> {
    let base_root = resolve_base_root(Path::new(&run.run_root));
    let tx = conn.transaction()?;
    tx.execute(
        "INSERT INTO runs
            (started_at, ended_at, base_root, run_root, branch, head_sha,
             dirty, sweep, selection, wall_secs, verdict, stopped_reason)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        params![
            run.started_at,
            run.ended_at,
            base_root,
            run.run_root,
            run.branch,
            run.head_sha,
            i64::from(run.dirty),
            run.sweep,
            run.selection,
            run.wall_secs,
            run.verdict,
            run.stopped_reason,
        ],
    )?;
    let run_id = tx.last_insert_rowid();
    {
        let mut insert = tx.prepare(
            "INSERT INTO results (run_id, file, status, passed, total, secs, foreground)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        )?;
        for file in &run.files {
            insert.execute(params![
                run_id,
                file.file,
                file.status,
                file.passed,
                file.total,
                file.secs,
                i64::from(file.foreground),
            ])?;
        }
    }
    let pruned = tx.execute(
        "DELETE FROM runs
          WHERE base_root = ?1
            AND id NOT IN (
                SELECT id FROM runs WHERE base_root = ?1
                 ORDER BY id DESC LIMIT ?2
            )",
        params![base_root, MAX_RUNS_PER_ROOT],
    )?;
    tx.commit()?;
    Ok(RecordedRun { run_id, pruned })
}

/// One row of a file's recorded outcomes, newest first.
struct Outcome {
    status: String,
    head_sha: String,
    date: String,
    dirty: bool,
    /// How many recorded runs of this file separate it from the newest.
    runs_ago: i64,
    /// How many files actually ran in that run.
    files_in_run: i64,
    secs: i64,
}

/// The spelling the ledger stores a file under: relative to the app-test
/// directory, as the run's report names it. A path from the checkout root
/// (`tests/app-test/…`) names the same file, and answers its history; so does
/// an absolute path under any checkout's app-test directory, which is the
/// spelling a shell completes to.
pub fn ledger_file_name(file: &str) -> &str {
    if file.starts_with('/') {
        if let Some(at) = file.rfind("/tests/app-test/") {
            return &file[at + "/tests/app-test/".len()..];
        }
    }
    let file = file.strip_prefix("./").unwrap_or(file);
    file.strip_prefix("tests/app-test/").unwrap_or(file)
}

/// The three answers, per file, for the given base root.
///
/// `SKIP` rows are excluded from consideration entirely — a file the runner
/// skipped tells the reader nothing about whether it works.
///
/// So are `STALLED` rows, and the `WEDGED` rows older runs recorded under the
/// old word: the file was stopped because the app stopped answering, which
/// says nothing about the file either. Read as a red it would indict a file
/// for a machine state, and read as a duration it would inflate the median the
/// next run projects from — so it is neither. A stalled file *did* run,
/// though, and contended with its batch, so it still counts toward
/// `files_in_run`.
///
/// A file named from the checkout root is read under the spelling the ledger
/// stores ([`ledger_file_name`]), and answered under the name it was asked by.
pub fn file_history(
    conn: &Connection,
    base_root: &str,
    files: &[String],
) -> Result<Vec<FileHistory>, ApptestLedgerError> {
    file_history_on(conn, base_root, None, files)
}

/// [`file_history`] over the runs recorded on one branch only, when `branch`
/// names it — what a red verify asks of the base branch, where the arc's own
/// runs would otherwise answer for it.
pub fn file_history_on(
    conn: &Connection,
    base_root: &str,
    branch: Option<&str>,
    files: &[String],
) -> Result<Vec<FileHistory>, ApptestLedgerError> {
    let mut stmt = conn.prepare(
        "SELECT r.status, u.head_sha, DATE(u.ended_at, 'unixepoch'), u.dirty,
                (SELECT COUNT(*) FROM results b
                  WHERE b.run_id = u.id AND b.status <> 'SKIP'),
                r.secs
           FROM results r JOIN runs u ON u.id = r.run_id
          WHERE u.base_root = ?1 AND r.file = ?2
            AND (?3 IS NULL OR u.branch = ?3)
            AND r.status NOT IN ('SKIP', 'WEDGED', 'STALLED')
          ORDER BY u.id DESC",
    )?;
    let mut out = Vec::with_capacity(files.len());
    for file in files {
        let outcomes: Vec<Outcome> = stmt
            .query_map(params![base_root, ledger_file_name(file), branch], |row| {
                Ok(Outcome {
                    status: row.get(0)?,
                    head_sha: row.get(1)?,
                    date: row.get(2)?,
                    dirty: row.get::<_, i64>(3)? != 0,
                    runs_ago: 0,
                    files_in_run: row.get(4)?,
                    secs: row.get(5)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?
            .into_iter()
            .enumerate()
            .map(|(idx, mut o)| {
                o.runs_ago = idx as i64;
                o
            })
            .collect();
        out.push(FileHistory {
            file: file.clone(),
            history: answer_from(&outcomes),
            last_secs: outcomes.first().map(|o| o.secs),
            recent_secs: outcomes
                .iter()
                .take(RECENT_SECS_LEN)
                .map(|o| o.secs)
                .collect(),
        });
    }
    Ok(out)
}

/// One recorded outcome of a file — what `apptest history --chart` plots,
/// a dot per run.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FileRun {
    pub status: String,
    pub ended_at: i64,
    /// The tree the run stood on, as the run recorded it.
    pub head_sha: String,
    /// How long the file ran, in seconds.
    pub secs: i64,
    /// How many of the file's tests passed, and how many it has.
    pub passed: i64,
    pub total: i64,
}

/// The newest `n` outcomes of `file` under `base_root`, newest first by
/// the run's `ended_at`. `SKIP`, `STALLED` and the old `WEDGED` rows are
/// left out for the reasons [`file_history`] gives: neither says anything
/// about the file.
pub fn recent_file_runs(
    conn: &Connection,
    base_root: &str,
    file: &str,
    n: usize,
) -> Result<Vec<FileRun>, ApptestLedgerError> {
    recent_file_runs_until(conn, base_root, file, n, None)
}

/// [`recent_file_runs`] as of `until_secs`, a Unix time in seconds as a
/// run's `ended_at` is: runs that ended after it are left out, so a reading
/// taken at one moment can be taken again later. `None` is now.
pub fn recent_file_runs_until(
    conn: &Connection,
    base_root: &str,
    file: &str,
    n: usize,
    until_secs: Option<i64>,
) -> Result<Vec<FileRun>, ApptestLedgerError> {
    let mut stmt = conn.prepare(
        "SELECT r.status, u.ended_at, u.head_sha, r.secs, r.passed, r.total
           FROM results r JOIN runs u ON u.id = r.run_id
          WHERE u.base_root = ?1 AND r.file = ?2
            AND r.status NOT IN ('SKIP', 'WEDGED', 'STALLED')
            AND (?4 IS NULL OR u.ended_at <= ?4)
          ORDER BY u.ended_at DESC, u.id DESC
          LIMIT ?3",
    )?;
    let runs = stmt
        .query_map(
            params![base_root, ledger_file_name(file), n as i64, until_secs],
            |row| {
                Ok(FileRun {
                    status: row.get(0)?,
                    ended_at: row.get(1)?,
                    head_sha: row.get(2)?,
                    secs: row.get(3)?,
                    passed: row.get(4)?,
                    total: row.get(5)?,
                })
            },
        )?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(runs)
}

/// The `n` files whose newest red is most recent under `base_root`, newest
/// first. A `SKIP` is not a red and a `STALLED` or `WEDGED` row says nothing
/// about the file.
pub fn recent_red_files(
    conn: &Connection,
    base_root: &str,
    n: usize,
) -> Result<Vec<String>, ApptestLedgerError> {
    recent_red_files_until(conn, base_root, n, None)
}

/// [`recent_red_files`] as of `until_secs`: a red that ended after it is not
/// counted, so the files chosen at one moment are chosen again later.
pub fn recent_red_files_until(
    conn: &Connection,
    base_root: &str,
    n: usize,
    until_secs: Option<i64>,
) -> Result<Vec<String>, ApptestLedgerError> {
    let mut stmt = conn.prepare(
        "SELECT r.file, MAX(u.ended_at)
           FROM results r JOIN runs u ON u.id = r.run_id
          WHERE u.base_root = ?1
            AND r.status NOT IN ('PASS', 'SKIP', 'WEDGED', 'STALLED')
            AND (?3 IS NULL OR u.ended_at <= ?3)
          GROUP BY r.file
          ORDER BY 2 DESC, r.file
          LIMIT ?2",
    )?;
    let files = stmt
        .query_map(params![base_root, n as i64, until_secs], |row| row.get(0))?
        .collect::<rusqlite::Result<Vec<String>>>()?;
    Ok(files)
}

fn answer_from(outcomes: &[Outcome]) -> History {
    let Some(newest) = outcomes.first() else {
        return History::NoHistory;
    };
    let green = |o: &Outcome| LastGreen {
        sha: o.head_sha.clone(),
        date: o.date.clone(),
        runs_ago: o.runs_ago,
        dirty: o.dirty,
        files_in_run: o.files_in_run,
    };
    if newest.status == "PASS" {
        return History::LastGreen {
            green: green(newest),
        };
    }
    let streak: Vec<&Outcome> = outcomes.iter().take_while(|o| o.status != "PASS").collect();
    let oldest = streak.last().copied().unwrap_or(newest);
    History::RedStreak {
        count: streak.len() as i64,
        back_to_sha: oldest.head_sha.clone(),
        back_to_date: oldest.date.clone(),
        min_files_in_run: streak.iter().map(|o| o.files_in_run).min().unwrap_or(0),
        max_files_in_run: streak.iter().map(|o| o.files_in_run).max().unwrap_or(0),
        last_green: outcomes.iter().find(|o| o.status == "PASS").map(green),
    }
}

/// One test file's executed-function map, as the recipe hands it over.
#[derive(Debug, Clone, Deserialize)]
pub struct ReachFile {
    pub file: String,
    /// Stored verbatim: the ledger keeps the map, it does not interpret it.
    pub map: Box<RawValue>,
}

/// Every map one run recorded, read as JSON on stdin.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReachRecord {
    /// The literal root the run executed in; resolved to its base checkout.
    pub run_root: String,
    pub head_sha: String,
    pub recorded_at: i64,
    pub files: Vec<ReachFile>,
}

/// One file's stored map, as `reach show` prints it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReachRow {
    pub file: String,
    pub head_sha: String,
    pub recorded_at: i64,
    pub map: Box<RawValue>,
}

/// Store each file's map under the run root's base checkout, replacing the
/// map any earlier run left for that file. Returns how many were stored.
pub fn record_reach(conn: &mut Connection, rec: &ReachRecord) -> Result<usize, ApptestLedgerError> {
    let base_root = resolve_base_root(Path::new(&rec.run_root));
    let tx = conn.transaction()?;
    {
        let mut insert = tx.prepare(
            "INSERT OR REPLACE INTO reach (base_root, file, head_sha, recorded_at, map)
             VALUES (?1, ?2, ?3, ?4, ?5)",
        )?;
        for f in &rec.files {
            insert.execute(params![
                base_root,
                f.file,
                rec.head_sha,
                rec.recorded_at,
                f.map.get()
            ])?;
        }
    }
    tx.commit()?;
    Ok(rec.files.len())
}

/// The stored map for each named file that has one, in the order named.
pub fn reach_for(
    conn: &Connection,
    base_root: &str,
    files: &[String],
) -> Result<Vec<ReachRow>, ApptestLedgerError> {
    let mut stmt = conn.prepare(
        "SELECT head_sha, recorded_at, map FROM reach WHERE base_root = ?1 AND file = ?2",
    )?;
    let mut out = Vec::new();
    for file in files {
        let row = stmt
            .query_row(params![base_root, file], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, String>(2)?,
                ))
            })
            .optional()?;
        let Some((head_sha, recorded_at, map)) = row else {
            continue;
        };
        // A row that is not JSON was never written by `record_reach`; skip it
        // rather than fail the read, since the map is telemetry.
        let Ok(map) = RawValue::from_string(map) else {
            continue;
        };
        out.push(ReachRow {
            file: file.clone(),
            head_sha,
            recorded_at,
            map,
        });
    }
    Ok(out)
}

/// How many runs are recorded for a base root — the retention tests' witness,
/// and a cheap answer for anything that wants to know whether a checkout has
/// any history at all.
pub fn run_count(conn: &Connection, base_root: &str) -> Result<i64, ApptestLedgerError> {
    Ok(conn
        .query_row(
            "SELECT COUNT(*) FROM runs WHERE base_root = ?1",
            params![base_root],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or(0))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ledger(dir: &Path) -> Connection {
        open_ledger(dir.join("apptest_results.db")).unwrap()
    }

    fn run(root: &str, sha: &str, at: i64, files: Vec<FileResult>) -> RunRecord {
        let verdict = match files
            .iter()
            .all(|f| f.status != "FAIL" && f.status != "ERR")
        {
            true => "PASS",
            false => "FAIL",
        };
        RunRecord {
            started_at: at - 60,
            ended_at: at,
            run_root: root.to_string(),
            branch: "main".into(),
            head_sha: sha.into(),
            dirty: false,
            sweep: "explicit-files".into(),
            selection: "explicit".into(),
            wall_secs: 60,
            verdict: verdict.into(),
            stopped_reason: None,
            files,
        }
    }

    fn file(name: &str, status: &str) -> FileResult {
        FileResult {
            file: name.into(),
            status: status.into(),
            passed: if status == "PASS" { 3 } else { 1 },
            total: 3,
            secs: 20,
            foreground: false,
            failures: Vec::new(),
        }
    }

    fn history_of(conn: &Connection, root: &str, name: &str) -> History {
        file_history(conn, &resolve_base_root(Path::new(root)), &[name.into()])
            .unwrap()
            .remove(0)
            .history
    }

    #[test]
    fn recent_red_files_read_newest_red_first_and_skip_what_is_not_red() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let mut conn = ledger(dir.path());
        let runs = [
            vec![file("old.test.ts", "FAIL"), file("new.test.ts", "PASS")],
            vec![
                file("new.test.ts", "OVERTIME"),
                file("skipped.test.ts", "SKIP"),
            ],
            vec![
                file("wedged.test.ts", "WEDGED"),
                file("stalled.test.ts", "STALLED"),
            ],
        ];
        for (k, files) in runs.into_iter().enumerate() {
            record_run(
                &mut conn,
                &run(&root, "abc", 1_700_000_000 + k as i64, files),
            )
            .unwrap();
        }
        let base = resolve_base_root(Path::new(&root));

        assert_eq!(
            recent_red_files(&conn, &base, 5).unwrap(),
            vec!["new.test.ts".to_string(), "old.test.ts".to_string()]
        );
        assert_eq!(
            recent_red_files(&conn, &base, 1).unwrap(),
            vec!["new.test.ts".to_string()]
        );
        // As of the first run, the later red had not happened.
        assert_eq!(
            recent_red_files_until(&conn, &base, 5, Some(1_700_000_000)).unwrap(),
            vec!["old.test.ts".to_string()]
        );
    }

    #[test]
    fn recent_file_runs_carry_their_counts_and_stop_at_until() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let mut conn = ledger(dir.path());
        for (k, status) in ["PASS", "FAIL", "PASS"].into_iter().enumerate() {
            record_run(
                &mut conn,
                &run(
                    &root,
                    &format!("sha{k}"),
                    1_700_000_000 + k as i64,
                    vec![file("a.test.ts", status)],
                ),
            )
            .unwrap();
        }
        let base = resolve_base_root(Path::new(&root));

        let all = recent_file_runs(&conn, &base, "a.test.ts", 5).unwrap();
        let shas: Vec<&str> = all.iter().map(|r| r.head_sha.as_str()).collect();
        assert_eq!(shas, ["sha2", "sha1", "sha0"]);
        assert_eq!((all[1].secs, all[1].passed, all[1].total), (20, 1, 3));
        assert_eq!((all[0].passed, all[0].total), (3, 3));

        let earlier =
            recent_file_runs_until(&conn, &base, "a.test.ts", 5, Some(1_700_000_001)).unwrap();
        let shas: Vec<&str> = earlier.iter().map(|r| r.head_sha.as_str()).collect();
        assert_eq!(shas, ["sha1", "sha0"], "a run that ended later is left out");
    }

    /// A file named three times in one run is three results, each recorded
    /// under the plain file name: repeats add to one file's history rather
    /// than replacing one another, and the history read still answers.
    #[test]
    fn a_run_with_a_repeated_file_records_a_row_per_copy() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let mut conn = ledger(dir.path());
        record_run(
            &mut conn,
            &run(
                &root,
                "sha0",
                1_700_000_000,
                vec![
                    file("a.test.ts", "PASS"),
                    file("a.test.ts", "FAIL"),
                    file("a.test.ts", "PASS"),
                ],
            ),
        )
        .unwrap();
        let base = resolve_base_root(Path::new(&root));

        let rows = recent_file_runs(&conn, &base, "a.test.ts", 10).unwrap();
        let mut statuses: Vec<&str> = rows.iter().map(|r| r.status.as_str()).collect();
        statuses.sort_unstable();
        assert_eq!(statuses, ["FAIL", "PASS", "PASS"], "one row per copy");
        assert!(
            rows.iter().all(|r| r.head_sha == "sha0"),
            "every copy is the one run's"
        );
        assert!(
            !matches!(history_of(&conn, &root, "a.test.ts"), History::NoHistory),
            "the history read answers for a repeated file"
        );
    }

    /// **The batch-pressure fact.** Three files pass in isolation and fail in
    /// a sixteen-file batch, and until the run's size rode the answer the
    /// `history:` line recorded *the run* without recording *the run's size* —
    /// so a defect and a contention read identically. A file green alone and
    /// red only in batches is contention; one red alone too is a defect.
    ///
    /// Derived from the run's own result rows rather than stored beside them,
    /// so the count and the rows it counts cannot disagree. A `SKIP` never
    /// ran, so it never contended and is not counted.
    #[test]
    fn every_outcome_names_the_batch_it_ran_in() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let mut conn = ledger(dir.path());

        // Green alone.
        record_run(
            &mut conn,
            &run(
                &root,
                "aaa1111",
                1_700_000_000,
                vec![file("at0478.test.ts", "PASS")],
            ),
        )
        .unwrap();
        match history_of(&conn, &root, "at0478.test.ts") {
            History::LastGreen { green } => assert_eq!(green.files_in_run, 1),
            other => panic!("expected last-green, got {other:?}"),
        }

        // Red in a batch of four — one of which was skipped, so the batch it
        // actually contended with is three.
        let mut batch: Vec<FileResult> = (0..2)
            .map(|i| file(&format!("neighbour{i}.test.ts"), "PASS"))
            .collect();
        batch.push(file("skipped.test.ts", "SKIP"));
        batch.push(file("at0478.test.ts", "FAIL"));
        record_run(&mut conn, &run(&root, "bbb2222", 1_700_086_400, batch)).unwrap();

        // Red again, alone this time — which is what turns the reading from
        // contention into a defect, and the range is what shows it.
        record_run(
            &mut conn,
            &run(
                &root,
                "ccc3333",
                1_700_172_800,
                vec![file("at0478.test.ts", "FAIL")],
            ),
        )
        .unwrap();

        match history_of(&conn, &root, "at0478.test.ts") {
            History::RedStreak {
                count,
                min_files_in_run,
                max_files_in_run,
                last_green,
                ..
            } => {
                assert_eq!(count, 2);
                assert_eq!(min_files_in_run, 1, "the newer red ran alone");
                assert_eq!(
                    max_files_in_run, 3,
                    "the older red ran with two neighbours; the skip never ran"
                );
                assert_eq!(
                    last_green.expect("a green before the streak").files_in_run,
                    1
                );
            }
            other => panic!("expected red-streak, got {other:?}"),
        }
    }

    #[test]
    fn fresh_open_creates_schema_and_reopen_is_idempotent() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("apptest_results.db");
        {
            let conn = open_ledger(&path).unwrap();
            let version: i64 = conn
                .query_row("PRAGMA user_version", [], |r| r.get(0))
                .unwrap();
            assert_eq!(version, APPTEST_RESULTS_SCHEMA_VERSION);
            let fk: i64 = conn
                .query_row("PRAGMA foreign_keys", [], |r| r.get(0))
                .unwrap();
            assert_eq!(fk, 1, "the cascade needs foreign keys on");
        }
        let again = open_ledger(&path).unwrap();
        let version: i64 = again
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, APPTEST_RESULTS_SCHEMA_VERSION);
    }

    #[test]
    fn two_runs_record_and_the_newer_green_is_one_run_ago() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let mut conn = ledger(dir.path());
        record_run(
            &mut conn,
            &run(
                &root,
                "aaa1111",
                1_700_000_000,
                vec![file("at0001.test.ts", "PASS")],
            ),
        )
        .unwrap();
        record_run(
            &mut conn,
            &run(
                &root,
                "bbb2222",
                1_700_086_400,
                vec![file("at0002.test.ts", "PASS")],
            ),
        )
        .unwrap();
        assert_eq!(
            run_count(&conn, &resolve_base_root(Path::new(&root))).unwrap(),
            2
        );
        // at0001 passed in the older run, and one recorded run has happened
        // since — but `runs_ago` counts this file's recorded outcomes, and
        // at0001 appears in only one of the two runs.
        match history_of(&conn, &root, "at0001.test.ts") {
            History::LastGreen { green } => {
                assert_eq!(green.sha, "aaa1111");
                assert_eq!(green.runs_ago, 0);
                assert!(!green.dirty);
            }
            other => panic!("expected last-green, got {other:?}"),
        }
    }

    #[test]
    fn runs_ago_counts_this_files_recorded_outcomes() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let mut conn = ledger(dir.path());
        let name = "at0417.test.ts";
        record_run(
            &mut conn,
            &run(&root, "aaa1111", 1_700_000_000, vec![file(name, "PASS")]),
        )
        .unwrap();
        record_run(
            &mut conn,
            &run(&root, "bbb2222", 1_700_086_400, vec![file(name, "FAIL")]),
        )
        .unwrap();
        match history_of(&conn, &root, name) {
            History::RedStreak { last_green, .. } => {
                let green = last_green.expect("green before the streak");
                assert_eq!(green.sha, "aaa1111");
                assert_eq!(green.runs_ago, 1);
            }
            other => panic!("expected red-streak, got {other:?}"),
        }
    }

    #[test]
    fn the_streak_counts_only_the_consecutive_tail() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let mut conn = ledger(dir.path());
        let name = "at0417.test.ts";
        for (idx, status) in ["FAIL", "FAIL", "PASS", "FAIL"].iter().enumerate() {
            let at = 1_700_000_000 + (idx as i64 * 86_400);
            record_run(
                &mut conn,
                &run(&root, &format!("sha{idx}"), at, vec![file(name, status)]),
            )
            .unwrap();
        }
        match history_of(&conn, &root, name) {
            History::RedStreak {
                count,
                back_to_sha,
                last_green,
                ..
            } => {
                assert_eq!(count, 1, "only the newest FAIL is in the tail");
                assert_eq!(back_to_sha, "sha3");
                let green = last_green.expect("the PASS before the tail");
                assert_eq!(green.sha, "sha2");
                assert_eq!(green.runs_ago, 1);
            }
            other => panic!("expected red-streak, got {other:?}"),
        }
    }

    #[test]
    fn a_worktree_run_answers_a_base_keyed_query_and_the_reverse() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().join("checkout");
        let worktree = dir.path().join("wt");
        std::fs::create_dir_all(base.join(".git/worktrees/wt")).unwrap();
        std::fs::create_dir_all(&worktree).unwrap();
        // A linked worktree's `.git` is a file pointing at its gitdir, and
        // that gitdir's `commondir` points back at the base checkout's `.git`.
        std::fs::write(
            worktree.join(".git"),
            format!("gitdir: {}\n", base.join(".git/worktrees/wt").display()),
        )
        .unwrap();
        std::fs::write(base.join(".git/worktrees/wt/commondir"), "../..\n").unwrap();

        let mut conn = ledger(dir.path());
        let name = "at0417.test.ts";
        // Recorded from the worktree...
        record_run(
            &mut conn,
            &run(
                &worktree.to_string_lossy(),
                "aaa1111",
                1_700_000_000,
                vec![file(name, "PASS")],
            ),
        )
        .unwrap();
        // ...found by a query keyed from the base checkout.
        match history_of(&conn, &base.to_string_lossy(), name) {
            History::LastGreen { green } => assert_eq!(green.sha, "aaa1111"),
            other => panic!("base-keyed query missed the worktree run: {other:?}"),
        }
        // And the reverse: recorded from base, found from the worktree.
        record_run(
            &mut conn,
            &run(
                &base.to_string_lossy(),
                "bbb2222",
                1_700_086_400,
                vec![file(name, "FAIL")],
            ),
        )
        .unwrap();
        match history_of(&conn, &worktree.to_string_lossy(), name) {
            History::RedStreak { back_to_sha, .. } => assert_eq!(back_to_sha, "bbb2222"),
            other => panic!("worktree-keyed query missed the base run: {other:?}"),
        }
    }

    #[test]
    fn a_green_on_a_dirty_tree_says_so() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let mut conn = ledger(dir.path());
        let name = "at0001.test.ts";
        let mut rec = run(&root, "aaa1111", 1_700_000_000, vec![file(name, "PASS")]);
        rec.dirty = true;
        record_run(&mut conn, &rec).unwrap();
        match history_of(&conn, &root, name) {
            History::LastGreen { green } => assert!(green.dirty),
            other => panic!("expected last-green, got {other:?}"),
        }
    }

    #[test]
    fn retention_prunes_the_oldest_and_cascades_their_results() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("a");
        let other = dir.path().join("b");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::create_dir_all(&other).unwrap();
        let mut conn = ledger(dir.path());
        record_run(
            &mut conn,
            &run(
                &other.to_string_lossy(),
                "other",
                1_700_000_000,
                vec![file("at0001.test.ts", "PASS")],
            ),
        )
        .unwrap();
        let mut pruned_total = 0;
        for idx in 0..(MAX_RUNS_PER_ROOT + 2) {
            let recorded = record_run(
                &mut conn,
                &run(
                    &root.to_string_lossy(),
                    &format!("sha{idx}"),
                    1_700_000_000 + idx,
                    vec![file("at0001.test.ts", "PASS")],
                ),
            )
            .unwrap();
            pruned_total += recorded.pruned;
        }
        assert_eq!(pruned_total, 2, "the two oldest runs past the cap");
        let base = resolve_base_root(&root);
        assert_eq!(run_count(&conn, &base).unwrap(), MAX_RUNS_PER_ROOT);
        let orphans: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM results
                  WHERE run_id NOT IN (SELECT id FROM runs)",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(orphans, 0, "result rows must cascade with their run");
        assert_eq!(
            run_count(&conn, &resolve_base_root(&other)).unwrap(),
            1,
            "a second base root's runs are untouched"
        );
    }

    #[test]
    fn skip_rows_never_produce_or_influence_an_answer() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let mut conn = ledger(dir.path());
        let name = "at0001.test.ts";
        record_run(
            &mut conn,
            &run(&root, "aaa1111", 1_700_000_000, vec![file(name, "PASS")]),
        )
        .unwrap();
        record_run(
            &mut conn,
            &run(&root, "bbb2222", 1_700_086_400, vec![file(name, "SKIP")]),
        )
        .unwrap();
        match history_of(&conn, &root, name) {
            History::LastGreen { green } => {
                assert_eq!(green.sha, "aaa1111");
                assert_eq!(green.runs_ago, 0, "the SKIP is not a recorded outcome");
            }
            other => panic!("a SKIP must not become an answer: {other:?}"),
        }
        // A file with nothing but SKIPs has no history at all.
        record_run(
            &mut conn,
            &run(
                &root,
                "ccc3333",
                1_700_172_800,
                vec![file("at0002.test.ts", "SKIP")],
            ),
        )
        .unwrap();
        assert_eq!(
            history_of(&conn, &root, "at0002.test.ts"),
            History::NoHistory
        );
    }

    /// A stalled file is a machine state, not a result: it never becomes a
    /// red, never supplies a duration, and never hides the green before it.
    /// It still ran, so it still counts toward the size of the batch its
    /// neighbours ran in. The old word, `WEDGED`, reads exactly as `STALLED`.
    #[test]
    fn stalled_and_wedged_rows_are_neither_a_red_nor_a_duration() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let mut conn = ledger(dir.path());
        let name = "at0357.test.ts";
        let timed = |name: &str, status: &str, secs: i64| FileResult {
            secs,
            ..file(name, status)
        };
        record_run(
            &mut conn,
            &run(
                &root,
                "aaa1111",
                1_700_000_000,
                vec![timed(name, "PASS", 7)],
            ),
        )
        .unwrap();
        record_run(
            &mut conn,
            &run(
                &root,
                "bbb2222",
                1_700_086_400,
                vec![
                    timed(name, "WEDGED", 1125),
                    timed("at0563.test.ts", "FAIL", 9),
                ],
            ),
        )
        .unwrap();
        record_run(
            &mut conn,
            &run(
                &root,
                "bbb3333",
                1_700_090_000,
                vec![
                    timed(name, "STALLED", 900),
                    timed("at0563.test.ts", "FAIL", 9),
                ],
            ),
        )
        .unwrap();
        let base = resolve_base_root(Path::new(&root));
        let answers = file_history(&conn, &base, &[name.into(), "at0563.test.ts".into()]).unwrap();
        match &answers[0].history {
            History::LastGreen { green } => {
                assert_eq!(green.sha, "aaa1111");
                assert_eq!(green.runs_ago, 0, "the wedge is not a recorded outcome");
            }
            other => panic!("a STALLED or WEDGED row must not become a red: {other:?}"),
        }
        assert_eq!(
            answers[0].last_secs,
            Some(7),
            "the green's time, not the cap's"
        );
        match &answers[1].history {
            History::RedStreak {
                min_files_in_run, ..
            } => assert_eq!(*min_files_in_run, 2, "the wedged file ran beside it"),
            other => panic!("expected the neighbour's red: {other:?}"),
        }

        // A file that has only ever stalled has no history, under either word.
        record_run(
            &mut conn,
            &run(
                &root,
                "ccc3333",
                1_700_172_800,
                vec![
                    timed("at0597.test.ts", "WEDGED", 1015),
                    timed("at0598.test.ts", "STALLED", 1015),
                ],
            ),
        )
        .unwrap();
        assert_eq!(
            history_of(&conn, &root, "at0597.test.ts"),
            History::NoHistory
        );
        assert_eq!(
            history_of(&conn, &root, "at0598.test.ts"),
            History::NoHistory
        );
    }

    #[test]
    fn an_unrecorded_file_has_no_history() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let conn = ledger(dir.path());
        assert_eq!(
            history_of(&conn, &root, "at9999.test.ts"),
            History::NoHistory
        );
    }

    #[test]
    fn the_serialized_answer_is_the_shape_the_recipe_formats_from() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let mut conn = ledger(dir.path());
        let name = "at0417.test.ts";
        record_run(
            &mut conn,
            &run(&root, "0519182", 1_755_000_000, vec![file(name, "PASS")]),
        )
        .unwrap();
        record_run(
            &mut conn,
            &run(&root, "dac7cfc", 1_755_086_400, vec![file(name, "FAIL")]),
        )
        .unwrap();
        let answers =
            file_history(&conn, &resolve_base_root(Path::new(&root)), &[name.into()]).unwrap();
        let json = serde_json::to_value(&answers[0]).unwrap();
        assert_eq!(json["file"], name);
        assert_eq!(json["answer"], "red-streak");
        assert_eq!(json["count"], 1);
        assert_eq!(json["backToSha"], "dac7cfc");
        assert_eq!(json["backToDate"], "2025-08-13");
        assert_eq!(json["lastGreen"]["sha"], "0519182");
        assert_eq!(json["lastGreen"]["runsAgo"], 1);
        assert_eq!(json["lastGreen"]["dirty"], false);
        let none = serde_json::to_value(FileHistory {
            file: "at9999.test.ts".into(),
            history: History::NoHistory,
            last_secs: None,
            recent_secs: Vec::new(),
        })
        .unwrap();
        assert_eq!(none["answer"], "no-history");
    }

    #[test]
    fn a_file_named_from_the_checkout_root_answers_the_history_recorded_for_it() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let mut conn = ledger(dir.path());
        let name = "body-grounding/row-38-evicted.test.ts";
        record_run(
            &mut conn,
            &run(&root, "97a58cd", 1_755_000_000, vec![file(name, "PASS")]),
        )
        .unwrap();
        let base = resolve_base_root(Path::new(&root));
        let asked: Vec<String> = vec![
            format!("tests/app-test/{name}"),
            format!("./tests/app-test/{name}"),
            format!("{root}/tests/app-test/{name}"),
            format!("{root}/.tug/worktrees/an-arc/tests/app-test/{name}"),
            name.into(),
        ];
        let answers = file_history(&conn, &base, &asked).unwrap();
        for (answer, asked) in answers.iter().zip(&asked) {
            assert_eq!(
                &answer.file, asked,
                "answered under the name it was asked by"
            );
            assert_ne!(
                answer.history,
                History::NoHistory,
                "{asked} reads the recorded history"
            );
        }
        assert_eq!(ledger_file_name("at0417.test.ts"), "at0417.test.ts");
        assert_eq!(
            ledger_file_name("/u/src/tug/tests/app-test/at0417.test.ts"),
            "at0417.test.ts"
        );
        assert_eq!(
            ledger_file_name("/tmp/elsewhere/at0417.test.ts"),
            "/tmp/elsewhere/at0417.test.ts",
            "an absolute path outside any app-test directory is asked as written"
        );
    }

    /// A selection that has to cut breaks its last tie on cost, so the
    /// answer carries the newest outcome's duration — not an average, and
    /// never a `SKIP`'s, since a skipped file never ran.
    #[test]
    fn the_answer_carries_the_newest_outcomes_seconds() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let mut conn = ledger(dir.path());
        let timed = |name: &str, status: &str, secs: i64| FileResult {
            secs,
            ..file(name, status)
        };
        record_run(
            &mut conn,
            &run(
                &root,
                "aaa1111",
                1_700_000_000,
                vec![timed("at0001.test.ts", "PASS", 20)],
            ),
        )
        .unwrap();
        record_run(
            &mut conn,
            &run(
                &root,
                "bbb2222",
                1_700_086_400,
                vec![
                    timed("at0001.test.ts", "FAIL", 31),
                    timed("at0002.test.ts", "SKIP", 0),
                ],
            ),
        )
        .unwrap();
        let base = resolve_base_root(Path::new(&root));
        let answers = file_history(
            &conn,
            &base,
            &[
                "at0001.test.ts".into(),
                "at0002.test.ts".into(),
                "at0003.test.ts".into(),
            ],
        )
        .unwrap();
        assert_eq!(answers[0].last_secs, Some(31), "the newer run's seconds");
        assert_eq!(answers[1].last_secs, None, "a SKIP-only file never ran");
        assert_eq!(answers[2].last_secs, None);

        let red = serde_json::to_value(&answers[0]).unwrap();
        assert_eq!(red["answer"], "red-streak");
        assert_eq!(red["lastSecs"], 31);

        record_run(
            &mut conn,
            &run(
                &root,
                "ccc3333",
                1_700_172_800,
                vec![timed("at0001.test.ts", "PASS", 12)],
            ),
        )
        .unwrap();
        let green = serde_json::to_value(
            &file_history(&conn, &base, &["at0001.test.ts".into()]).unwrap()[0],
        )
        .unwrap();
        assert_eq!(green["answer"], "last-green");
        assert_eq!(green["lastSecs"], 12);

        let none = serde_json::to_value(&answers[2]).unwrap();
        assert_eq!(none["answer"], "no-history");
        assert!(none.get("lastSecs").is_none(), "omitted, not null: {none}");
    }

    /// The wedge cap takes a median of the recent durations, so the answer
    /// carries the newest five — newest first, skipping exactly what
    /// `lastSecs` skips — beside the one `lastSecs` it always carried.
    #[test]
    fn the_answer_carries_the_five_newest_durations() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let mut conn = ledger(dir.path());
        let timed = |status: &str, secs: i64| FileResult {
            secs,
            ..file("at0001.test.ts", status)
        };
        // Oldest first. The STALLED, WEDGED and SKIP rows are no durations at all.
        let outcomes = [
            ("PASS", 9),
            ("PASS", 10),
            ("FAIL", 11),
            ("WEDGED", 400),
            ("STALLED", 500),
            ("PASS", 12),
            ("SKIP", 0),
            ("PASS", 60),
            ("PASS", 13),
        ];
        for (i, (status, secs)) in outcomes.iter().enumerate() {
            record_run(
                &mut conn,
                &run(
                    &root,
                    &format!("sha{i:04}"),
                    1_700_000_000 + i as i64 * 86_400,
                    vec![timed(status, *secs)],
                ),
            )
            .unwrap();
        }
        let base = resolve_base_root(Path::new(&root));
        let answers = file_history(
            &conn,
            &base,
            &["at0001.test.ts".into(), "at0002.test.ts".into()],
        )
        .unwrap();
        assert_eq!(answers[0].recent_secs, vec![13, 60, 12, 11, 10]);
        assert_eq!(answers[0].last_secs, Some(13), "lastSecs is unchanged");
        assert!(answers[1].recent_secs.is_empty());

        let json = serde_json::to_value(&answers[0]).unwrap();
        assert_eq!(json["recentSecs"], serde_json::json!([13, 60, 12, 11, 10]));
        assert_eq!(json["lastSecs"], 13);
        let none = serde_json::to_value(&answers[1]).unwrap();
        assert!(
            none.get("recentSecs").is_none(),
            "omitted, not empty: {none}"
        );
    }

    fn reach_record(root: &str, sha: &str, at: i64, file: &str, map: &str) -> ReachRecord {
        serde_json::from_str(&format!(
            r#"{{"runRoot":{root:?},"headSha":{sha:?},"recordedAt":{at},"files":[{{"file":{file:?},"map":{map}}}]}}"#
        ))
        .unwrap()
    }

    /// A v1 ledger — the only shape every other checkout's `tugtool` knows —
    /// reaches v2 through the registered migration, and keeps its runs.
    #[test]
    fn a_v1_ledger_migrates_to_v2_with_the_reach_table() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(CREATE_APPTEST_RESULTS_SQL).unwrap();
        conn.execute_batch("ALTER TABLE runs DROP COLUMN stopped_reason")
            .unwrap();
        conn.pragma_update(None, "user_version", 1).unwrap();
        conn.execute(
            "INSERT INTO runs (started_at, ended_at, base_root, run_root, branch, head_sha,
                               dirty, sweep, selection, wall_secs, verdict)
             VALUES (1, 2, '/r', '/r', 'main', 'abc', 0, 'core', 'core', 1, 'PASS')",
            [],
        )
        .unwrap();
        prepare(&conn).unwrap();
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, APPTEST_RESULTS_SCHEMA_VERSION);
        let reach: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'reach'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(reach, 1);
        let runs: i64 = conn
            .query_row("SELECT COUNT(*) FROM runs", [], |r| r.get(0))
            .unwrap();
        assert_eq!(runs, 1, "the migration keeps what v1 recorded");
    }

    /// A v2 ledger gains the stopped-reason column and keeps its runs, which
    /// read back with no reason.
    #[test]
    fn a_v2_ledger_migrates_to_v3_with_a_stopped_reason() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(CREATE_APPTEST_RESULTS_SQL).unwrap();
        conn.execute_batch("ALTER TABLE runs DROP COLUMN stopped_reason")
            .unwrap();
        conn.execute_batch(CREATE_REACH_SQL).unwrap();
        conn.pragma_update(None, "user_version", 2).unwrap();
        conn.execute(
            "INSERT INTO runs (started_at, ended_at, base_root, run_root, branch, head_sha,
                               dirty, sweep, selection, wall_secs, verdict)
             VALUES (1, 2, '/r', '/r', 'main', 'abc', 0, 'core', 'core', 1, 'PASS')",
            [],
        )
        .unwrap();
        prepare(&conn).unwrap();
        let reason: Option<String> = conn
            .query_row("SELECT stopped_reason FROM runs", [], |r| r.get(0))
            .unwrap();
        assert_eq!(reason, None, "a run from before v3 was never stopped");
    }

    /// A stopped run keeps its reason, and the files it caught in the wedge
    /// are `STALLED`: no red in anybody's history, and no duration either.
    #[test]
    fn a_stopped_run_records_its_reason_and_no_red() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let mut conn = ledger(dir.path());
        let mut stopped = run(
            &root,
            "abc",
            1_700_000_000,
            vec![
                file("ok.test.ts", "PASS"),
                file("caught.test.ts", "STALLED"),
            ],
        );
        stopped.verdict = "STOPPED".into();
        stopped.stopped_reason = Some("the GPU service is wedged".into());
        let payload = serde_json::to_string(&stopped).unwrap();
        let parsed: RunRecord = serde_json::from_str(&payload).unwrap();
        assert_eq!(parsed, stopped, "the reason survives the runner's JSON");
        record_run(&mut conn, &parsed).unwrap();

        let (verdict, reason): (String, Option<String>) = conn
            .query_row("SELECT verdict, stopped_reason FROM runs", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(verdict, "STOPPED");
        assert_eq!(reason.as_deref(), Some("the GPU service is wedged"));
        assert_eq!(
            history_of(&conn, &root, "caught.test.ts"),
            History::NoHistory
        );
        let base = resolve_base_root(Path::new(&root));
        assert!(recent_red_files(&conn, &base, 5).unwrap().is_empty());
    }

    #[test]
    fn a_newer_schema_is_refused() {
        let conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "user_version", APPTEST_RESULTS_SCHEMA_VERSION + 1)
            .unwrap();
        match prepare(&conn) {
            Err(ApptestLedgerError::SchemaTooNew { on_disk, supported }) => {
                assert_eq!(on_disk, APPTEST_RESULTS_SCHEMA_VERSION + 1);
                assert_eq!(supported, APPTEST_RESULTS_SCHEMA_VERSION);
            }
            other => panic!("expected SchemaTooNew, got {other:?}"),
        }
    }

    #[test]
    fn a_reach_map_round_trips_verbatim_and_a_later_record_replaces_it() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let mut conn = ledger(dir.path());
        let base = resolve_base_root(Path::new(&root));
        let first = r#"{"tugdeck/src/a.ts":{"n":3,"hit":["alpha","Widget.bump"]}}"#;
        let stored = record_reach(
            &mut conn,
            &reach_record(&root, "aaa1111", 100, "at0001.test.ts", first),
        )
        .unwrap();
        assert_eq!(stored, 1);

        let rows = reach_for(
            &conn,
            &base,
            &["at0001.test.ts".into(), "at0002.test.ts".into()],
        )
        .unwrap();
        assert_eq!(rows.len(), 1, "only files with a row are answered");
        assert_eq!(rows[0].file, "at0001.test.ts");
        assert_eq!(rows[0].head_sha, "aaa1111");
        assert_eq!(rows[0].recorded_at, 100);
        assert_eq!(rows[0].map.get(), first);

        let second = r#"{"tugdeck/src/a.ts":{"n":3,"hit":[]}}"#;
        record_reach(
            &mut conn,
            &reach_record(&root, "bbb2222", 200, "at0001.test.ts", second),
        )
        .unwrap();
        let rows = reach_for(&conn, &base, &["at0001.test.ts".into()]).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].head_sha, "bbb2222");
        assert_eq!(rows[0].map.get(), second);

        let json = serde_json::to_value(&rows[0]).unwrap();
        assert_eq!(json["headSha"], "bbb2222");
        assert_eq!(json["recordedAt"], 200);
        assert_eq!(json["map"]["tugdeck/src/a.ts"]["n"], 3);
    }

    #[test]
    fn a_worktree_and_its_base_read_one_reach_row() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().join("checkout");
        let worktree = dir.path().join("wt");
        std::fs::create_dir_all(base.join(".git/worktrees/wt")).unwrap();
        std::fs::create_dir_all(&worktree).unwrap();
        std::fs::write(
            worktree.join(".git"),
            format!("gitdir: {}\n", base.join(".git/worktrees/wt").display()),
        )
        .unwrap();
        std::fs::write(base.join(".git/worktrees/wt/commondir"), "../..\n").unwrap();

        let mut conn = ledger(dir.path());
        let map = r#"{"a.ts":{"n":1,"hit":["f"]}}"#;
        record_reach(
            &mut conn,
            &reach_record(&worktree.to_string_lossy(), "aaa1111", 1, "x.test.ts", map),
        )
        .unwrap();
        let rows = reach_for(&conn, &resolve_base_root(&base), &["x.test.ts".into()]).unwrap();
        assert_eq!(
            rows.len(),
            1,
            "recorded from the worktree, found from the base"
        );
        assert_eq!(rows[0].map.get(), map);
    }

    #[test]
    fn a_missing_selection_records_as_explicit() {
        let payload = r#"{
            "startedAt": 1, "endedAt": 2, "runRoot": "/tmp/x", "branch": "main",
            "headSha": "abc", "dirty": false, "sweep": "core",
            "wallSecs": 1, "verdict": "PASS", "files": []
        }"#;
        let parsed: RunRecord = serde_json::from_str(payload).unwrap();
        assert_eq!(parsed.selection, "explicit");
    }
}
