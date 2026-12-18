//! The unit-test results ledger — what every recorded test-suite run leaves
//! behind.
//!
//! One row per recorded invocation (`bun test` in one directory, one
//! `cargo nextest run`), one row per test file or test binary in it, and one
//! row per failing case. The question it exists to answer is asked right after
//! a red run whose output was filtered, redirected or scrolled away: *which
//! tests failed?* [`latest_per_suite`] answers it without running the suite
//! a second time.
//!
//! Passing cases are deliberately not kept. A deck run is ten thousand of
//! them, and no reader asks which ones passed — only how many, and how long
//! each file took, which the per-file rows hold.
//!
//! **Machine-global**, beside `apptest_results.db`
//! (`tugcore::instance::test_results_db_path`), and keyed by the **resolved
//! base checkout** of the run's project root, so a run recorded from a
//! subdirectory of an arc worktree answers a read made at the root of the
//! checkout it forked from.

use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension as _, params};
use serde::Serialize;

use crate::apptest_ledger::resolve_base_root;

/// Current on-disk schema version, stamped into `PRAGMA user_version`.
pub const TEST_RESULTS_SCHEMA_VERSION: i64 = 4;

/// Registered migrations, each keyed by the on-disk version it upgrades
/// *from*. A schema change adds an entry here and bumps
/// [`TEST_RESULTS_SCHEMA_VERSION`] — never edits the DDL alone.
const TEST_RESULTS_MIGRATIONS: &[(i64, &str)] = &[
    // v1 → v2: a run remembers the Bash call it ran under, so every suite a
    // verify ran is read back together.
    (1, "ALTER TABLE runs ADD COLUMN tool_use_id TEXT;"),
    // v2 → v3: a run remembers the content key of the check it ran under, and
    // the `checks` table (created by the DDL that follows every migration)
    // keeps one row per check a verify ran.
    (2, "ALTER TABLE runs ADD COLUMN input_key TEXT;"),
    // v3 → v4: a check remembers the checkout it ran in, so a verify reads
    // its own worktree's history, and a carried check names the real run it
    // rests on. A ledger coming from before v3 has no `checks` table yet, so
    // the v3 shape is made first and then grown.
    (
        3,
        "CREATE TABLE IF NOT EXISTS checks (
             id          INTEGER PRIMARY KEY,
             recorded_at INTEGER NOT NULL,
             base_root   TEXT    NOT NULL,
             head_sha    TEXT    NOT NULL,
             command     TEXT    NOT NULL,
             input_key   TEXT    NOT NULL,
             exit_code   INTEGER,
             status      TEXT    NOT NULL,
             wall_secs   REAL    NOT NULL,
             tool_use_id TEXT
         );
         ALTER TABLE checks ADD COLUMN run_root TEXT;
         ALTER TABLE checks ADD COLUMN rests_on INTEGER;",
    ),
];

/// How many runs are kept per base root. Older runs are deleted at record
/// time, and their file and failure rows follow by cascade.
pub const MAX_RUNS_PER_ROOT: i64 = 200;

/// How many check rows are kept per base root. A verify of every surface is
/// a dozen checks, so this is some forty verifies — far more than the
/// [`CHECK_REUSE_SECS`] window ever reads.
pub const MAX_CHECKS_PER_ROOT: i64 = 500;

/// How old a green check may be and still let a verify rely on it. The key
/// covers the bytes in the tree, not a compiler, an Xcode or an OS update;
/// this limit bounds that, and `--fresh` overrides it by hand.
pub const CHECK_REUSE_SECS: i64 = 24 * 60 * 60;

/// The variable verify sets for each check it runs: the content key of that
/// check's inputs. `tugtool test run` and `tugtool test record` read it into
/// the run's `input_key`, so a run can be traced to the check and the bytes it
/// was part of.
pub const CHECK_INPUT_KEY_ENV: &str = "TUG_CHECK_INPUT_KEY";

/// A failure's body is kept to this many characters. A panic with a long
/// backtrace or a snapshot diff says what it needs to in far less.
pub const DETAIL_MAX_CHARS: usize = 4_000;

const CREATE_TEST_RESULTS_SQL: &str = "
    CREATE TABLE IF NOT EXISTS runs (
        id          INTEGER PRIMARY KEY,
        started_at  INTEGER NOT NULL,
        ended_at    INTEGER NOT NULL,
        base_root   TEXT    NOT NULL,
        run_root    TEXT    NOT NULL,
        branch      TEXT    NOT NULL,
        head_sha    TEXT    NOT NULL,
        dirty       INTEGER NOT NULL,
        suite       TEXT    NOT NULL,
        session_id  TEXT,
        tool_use_id TEXT,
        input_key   TEXT,
        command     TEXT    NOT NULL,
        exit_code   INTEGER NOT NULL,
        wall_secs   REAL    NOT NULL,
        tests       INTEGER NOT NULL,
        failed      INTEGER NOT NULL,
        skipped     INTEGER NOT NULL,
        has_record  INTEGER NOT NULL,
        verdict     TEXT    NOT NULL
    );
    CREATE INDEX IF NOT EXISTS runs_by_suite ON runs (base_root, suite, id);
    CREATE INDEX IF NOT EXISTS runs_by_call ON runs (tool_use_id, id);
    CREATE TABLE IF NOT EXISTS files (
        run_id      INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        file        TEXT    NOT NULL,
        tests       INTEGER NOT NULL,
        failed      INTEGER NOT NULL,
        secs        REAL    NOT NULL
    );
    CREATE INDEX IF NOT EXISTS files_by_run ON files (run_id);
    CREATE TABLE IF NOT EXISTS failures (
        run_id      INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        file        TEXT    NOT NULL,
        name        TEXT    NOT NULL,
        classname   TEXT    NOT NULL,
        message     TEXT    NOT NULL,
        detail      TEXT    NOT NULL
    );
    CREATE INDEX IF NOT EXISTS failures_by_run ON failures (run_id);
    CREATE TABLE IF NOT EXISTS checks (
        id          INTEGER PRIMARY KEY,
        recorded_at INTEGER NOT NULL,
        base_root   TEXT    NOT NULL,
        head_sha    TEXT    NOT NULL,
        command     TEXT    NOT NULL,
        input_key   TEXT    NOT NULL,
        exit_code   INTEGER,
        status      TEXT    NOT NULL,
        wall_secs   REAL    NOT NULL,
        tool_use_id TEXT,
        run_root    TEXT,
        rests_on    INTEGER
    );
    CREATE INDEX IF NOT EXISTS checks_by_command ON checks (base_root, command, input_key, id);
    CREATE INDEX IF NOT EXISTS checks_by_checkout ON checks (run_root, command, id);
";

#[derive(Debug, thiserror::Error)]
pub enum TestLedgerError {
    #[error("sqlite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("test results schema on disk is v{on_disk}, newer than this build's v{supported}")]
    SchemaTooNew { on_disk: i64, supported: i64 },
    #[error("not a junit document: {0}")]
    Junit(String),
}

/// One test file (bun) or test binary (nextest) within a run.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct JunitFile {
    pub file: String,
    pub tests: i64,
    pub failed: i64,
    pub secs: f64,
}

/// One failing or erroring case.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct JunitFailure {
    pub file: String,
    pub name: String,
    pub classname: String,
    /// The one-line reason. Empty when the document carries none — bun's
    /// junit writes a bare `<failure type="AssertionError" />`, so a bun
    /// failure's message has to come from somewhere other than the document.
    pub message: String,
    /// The failure's body, truncated to [`DETAIL_MAX_CHARS`].
    pub detail: String,
}

/// What a junit document says about one run.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct JunitRun {
    pub tests: i64,
    pub failed: i64,
    pub skipped: i64,
    pub files: Vec<JunitFile>,
    pub failures: Vec<JunitFailure>,
}

/// Parse a junit document as bun or nextest writes it.
///
/// Both put one `<testsuite>` per file (bun) or per test binary (nextest)
/// directly under `<testsuites>`, and that suite is the per-file aggregate.
/// Bun nests a further `<testsuite>` per `describe` inside it; nextest does
/// not nest. So the aggregate is always the root's child, and the cases are
/// every `<testcase>` beneath it, at whatever depth. Counts are taken from
/// the cases themselves rather than from the suites' attributes, so a
/// producer that writes no totals is read the same as one that does.
pub fn parse_junit(xml: &str) -> Result<JunitRun, TestLedgerError> {
    let doc = roxmltree::Document::parse(xml).map_err(|e| TestLedgerError::Junit(e.to_string()))?;
    let root = doc.root_element();
    let suites: Vec<roxmltree::Node> = match root.tag_name().name() {
        "testsuites" => root
            .children()
            .filter(|n| n.has_tag_name("testsuite"))
            .collect(),
        // A producer that writes a single suite with no wrapper.
        "testsuite" => vec![root],
        other => {
            return Err(TestLedgerError::Junit(format!(
                "root element is <{other}>, not <testsuites>"
            )));
        }
    };

    let mut run = JunitRun::default();
    for suite in suites {
        let file = suite
            .attribute("file")
            .or_else(|| suite.attribute("name"))
            .unwrap_or("")
            .to_string();
        let mut tests = 0;
        let mut failed = 0;
        let mut case_secs = 0.0;
        for case in suite.descendants().filter(|n| n.has_tag_name("testcase")) {
            tests += 1;
            case_secs += seconds(case.attribute("time"));
            if case.children().any(|n| n.has_tag_name("skipped")) {
                run.skipped += 1;
                continue;
            }
            let Some(fail) = case
                .children()
                .find(|n| n.has_tag_name("failure") || n.has_tag_name("error"))
            else {
                continue;
            };
            failed += 1;
            run.failures.push(failure_of(case, fail, &file));
        }
        let secs = suite
            .attribute("time")
            .and_then(|t| t.parse::<f64>().ok())
            .unwrap_or(case_secs);
        run.tests += tests;
        run.failed += failed;
        run.files.push(JunitFile {
            file,
            tests,
            failed,
            secs,
        });
    }
    Ok(run)
}

fn seconds(attr: Option<&str>) -> f64 {
    attr.and_then(|t| t.parse::<f64>().ok()).unwrap_or(0.0)
}

fn failure_of(case: roxmltree::Node, fail: roxmltree::Node, suite_file: &str) -> JunitFailure {
    let body = text_of(fail);
    // nextest puts the panic in the failure body; a producer that writes an
    // empty body may still have said it on stderr.
    let detail = if body.trim().is_empty() {
        case.children()
            .find(|n| n.has_tag_name("system-err"))
            .map(text_of)
            .unwrap_or_default()
    } else {
        body
    };
    let message = fail
        .attribute("message")
        .map(str::trim)
        .filter(|m| !m.is_empty())
        .map(str::to_string)
        .or_else(|| first_line(&detail))
        .unwrap_or_default();
    JunitFailure {
        file: case.attribute("file").unwrap_or(suite_file).to_string(),
        name: case.attribute("name").unwrap_or("").to_string(),
        // bun escapes the `>` it joins nested describes with twice, so the
        // document's `&amp;gt;` decodes to a literal `&gt;`.
        classname: case
            .attribute("classname")
            .unwrap_or("")
            .replace("&gt;", ">"),
        message,
        detail: truncate_chars(&detail, DETAIL_MAX_CHARS),
    }
}

fn text_of(node: roxmltree::Node) -> String {
    node.descendants()
        .filter(|n| n.is_text())
        .filter_map(|n| n.text())
        .collect()
}

fn first_line(text: &str) -> Option<String> {
    text.lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .map(str::to_string)
}

fn truncate_chars(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((idx, _)) => text[..idx].to_string(),
        None => text.to_string(),
    }
}

/// The root a run is recorded under: the **project root** of the directory it
/// ran in — the nearest `.tugtool/`, else the nearest git checkout — and the
/// directory itself when it is inside neither (a scratch directory).
///
/// Never the raw cwd. A suite run from `tugdeck/` in a main checkout would
/// otherwise be keyed under `tugdeck/`, which is its own base root, and a
/// read made from the repository root would never find it.
pub fn run_root_for(cwd: &Path) -> PathBuf {
    crate::config::find_project_root_from(cwd.to_path_buf()).unwrap_or_else(|_| cwd.to_path_buf())
}

/// The machine-global ledger path.
pub fn default_path() -> PathBuf {
    tugcore::instance::test_results_db_path()
}

/// The content key a verify set for the check this process runs under
/// ([`CHECK_INPUT_KEY_ENV`]), when one did.
pub fn input_key_from_env() -> Option<String> {
    std::env::var(CHECK_INPUT_KEY_ENV)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// Open (or create) the ledger, bringing the schema to the current version.
pub fn open_ledger(path: impl AsRef<Path>) -> Result<Connection, TestLedgerError> {
    if let Some(dir) = path.as_ref().parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let conn = tugcore::ledger_db::open(path)?;
    prepare(&conn)?;
    Ok(conn)
}

/// Bring a connection's schema to the current version. Split out so tests can
/// exercise it against an in-memory connection.
fn prepare(conn: &Connection) -> Result<(), TestLedgerError> {
    // `files` and `failures` cascade from `runs`; SQLite leaves foreign keys
    // off per connection unless asked.
    conn.pragma_update(None, "foreign_keys", true)?;
    let schema = tugcore::ledger_db::LedgerSchema {
        db: rusqlite::DatabaseName::Main,
        version: TEST_RESULTS_SCHEMA_VERSION,
        migrations: TEST_RESULTS_MIGRATIONS,
        already_applied: tugcore::ledger_db::no_migration_error_absorbed,
    };
    let migrated = tugcore::ledger_db::migrate(conn, &schema, |conn| {
        conn.execute_batch(CREATE_TEST_RESULTS_SQL)
    })?;
    if let tugcore::ledger_db::Migrated::TooNew { on_disk } = migrated {
        return Err(TestLedgerError::SchemaTooNew {
            on_disk,
            supported: TEST_RESULTS_SCHEMA_VERSION,
        });
    }
    Ok(())
}

/// One invocation, ready to record. The counts come from its junit document.
#[derive(Debug, Clone, PartialEq)]
pub struct TestRun {
    pub started_at: i64,
    pub ended_at: i64,
    /// The project root the run is recorded under ([`run_root_for`]); its
    /// base root is resolved here.
    pub run_root: String,
    pub branch: String,
    pub head_sha: String,
    pub dirty: bool,
    pub suite: String,
    /// The live session segment that ran it, when one was reachable.
    pub session_id: Option<String>,
    /// The Bash call the run ran under (`TUG_TOOL_USE_ID`), when the harness
    /// said so. Every child a verify wraps inherits the same one, which is
    /// what lets [`runs_for_call`] read a whole verify back as one.
    pub tool_use_id: Option<String>,
    /// The content key of the check the run ran under ([`CHECK_INPUT_KEY_ENV`]),
    /// when a verify ran it.
    pub input_key: Option<String>,
    pub command: String,
    pub exit_code: i64,
    pub wall_secs: f64,
}

/// What a record left behind.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordedRun {
    pub run_id: i64,
    /// How many runs retention removed to make room for this one.
    pub pruned: usize,
}

/// `PASS` only when the command exited 0 and the document names no failure.
pub fn verdict_of(exit_code: i64, failed: i64) -> &'static str {
    if exit_code == 0 && failed == 0 {
        "PASS"
    } else {
        "FAIL"
    }
}

/// The suite an app-test run is recorded under in this ledger.
pub const APPTEST_SUITE: &str = "app-test";

/// One app-test run as this ledger records it, so `tugtool test last` names
/// a red file's failures the way it names a unit suite's, and `--call <id>`
/// reads them back from a verify that ran the app-test check without running
/// the batch again.
///
/// Each file is one junit file. A file whose status is not `PASS` or `SKIP`
/// is red: it contributes one failure row per failure the report named, each
/// under the file with the test's title, its message and its location, or
/// one row naming its status when the report named none (an `OVERTIME`, an
/// `ERR`, a `STALLED` file). A red file counts as many failed tests as it
/// failed, and at least one. The run's exit code is 0 only for a `PASS` run.
pub fn apptest_run(
    record: &crate::apptest_ledger::RunRecord,
    tool_use_id: Option<String>,
    input_key: Option<String>,
) -> (TestRun, JunitRun) {
    let mut doc = JunitRun::default();
    for file in &record.files {
        let red = !matches!(file.status.as_str(), "PASS" | "SKIP");
        let failed = if red {
            (file.total - file.passed).max(1)
        } else {
            0
        };
        doc.tests += file.total;
        doc.failed += failed;
        if file.status == "SKIP" {
            doc.skipped += 1;
        }
        doc.files.push(JunitFile {
            file: file.file.clone(),
            tests: file.total,
            failed,
            secs: file.secs as f64,
        });
        if !red {
            continue;
        }
        if file.failures.is_empty() {
            doc.failures.push(JunitFailure {
                file: file.file.clone(),
                name: file.status.clone(),
                classname: file.file.clone(),
                message: format!(
                    "ended {} with {} of {} passed",
                    file.status, file.passed, file.total
                ),
                detail: String::new(),
            });
        }
        for failure in &file.failures {
            doc.failures.push(JunitFailure {
                file: file.file.clone(),
                name: failure.title.clone(),
                classname: file.file.clone(),
                message: failure.message.clone(),
                detail: failure.location.clone(),
            });
        }
    }
    let run = TestRun {
        started_at: record.started_at,
        ended_at: record.ended_at,
        run_root: record.run_root.clone(),
        branch: record.branch.clone(),
        head_sha: record.head_sha.clone(),
        dirty: record.dirty,
        suite: APPTEST_SUITE.to_string(),
        session_id: None,
        tool_use_id,
        input_key,
        command: format!("app-test ({})", record.selection),
        exit_code: if record.verdict == "PASS" { 0 } else { 1 },
        wall_secs: record.wall_secs as f64,
    };
    (run, doc)
}

/// Record one run and its document, then prune this base root's history back
/// to [`MAX_RUNS_PER_ROOT`]. `junit` is `None` when no document was readable;
/// the run is still recorded, with no per-test rows, so a reader can say the
/// record is missing rather than say nothing failed.
pub fn record_run(
    conn: &mut Connection,
    run: &TestRun,
    junit: Option<&JunitRun>,
) -> Result<RecordedRun, TestLedgerError> {
    let base_root = resolve_base_root(Path::new(&run.run_root));
    let empty = JunitRun::default();
    let doc = junit.unwrap_or(&empty);
    let tx = conn.transaction()?;
    tx.execute(
        "INSERT INTO runs
            (started_at, ended_at, base_root, run_root, branch, head_sha, dirty,
             suite, session_id, tool_use_id, input_key, command, exit_code, wall_secs,
             tests, failed, skipped, has_record, verdict)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14,
                 ?15, ?16, ?17, ?18, ?19)",
        params![
            run.started_at,
            run.ended_at,
            base_root,
            run.run_root,
            run.branch,
            run.head_sha,
            i64::from(run.dirty),
            run.suite,
            run.session_id,
            run.tool_use_id,
            run.input_key,
            run.command,
            run.exit_code,
            run.wall_secs,
            doc.tests,
            doc.failed,
            doc.skipped,
            i64::from(junit.is_some()),
            verdict_of(run.exit_code, doc.failed),
        ],
    )?;
    let run_id = tx.last_insert_rowid();
    {
        let mut insert = tx.prepare(
            "INSERT INTO files (run_id, file, tests, failed, secs)
             VALUES (?1, ?2, ?3, ?4, ?5)",
        )?;
        for f in &doc.files {
            insert.execute(params![run_id, f.file, f.tests, f.failed, f.secs])?;
        }
        let mut insert = tx.prepare(
            "INSERT INTO failures (run_id, file, name, classname, message, detail)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        )?;
        for f in &doc.failures {
            insert.execute(params![
                run_id,
                f.file,
                f.name,
                f.classname,
                f.message,
                truncate_chars(&f.detail, DETAIL_MAX_CHARS),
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

/// How a check a verify ran ended, as the `checks` table spells it.
pub mod check_status {
    /// Exited 0, and the key over its inputs did not move while it ran.
    pub const PASS: &str = "pass";
    /// Exited non-zero.
    pub const FAIL: &str = "fail";
    /// Stopped at the verify's deadline.
    pub const TIMED_OUT: &str = "timed-out";
    /// Never began, because the deadline had already passed.
    pub const NOT_STARTED: &str = "not-started";
    /// Not run, because nothing it reads moved since a green run it rests on.
    /// Green, and never the run itself: `rests_on` names that run.
    pub const CARRIED: &str = "carried";
}

/// One check a verify ran, ready to record: the unit verify plans and
/// judges, which a run row cannot stand for (a check may leave six runs, or
/// none).
#[derive(Debug, Clone, PartialEq)]
pub struct CheckRun {
    pub recorded_at: i64,
    /// The checkout the verify ran in; its base root is resolved here, so an
    /// arc worktree and its base share one record.
    pub run_root: String,
    pub head_sha: String,
    /// The command's identity, exactly as verify compares it: expanded but
    /// for `{moved}`, which differs from verify to verify by design.
    pub command: String,
    /// The content key of the check's inputs, the same before and after it ran.
    pub input_key: String,
    /// `None` when the check never started.
    pub exit_code: Option<i64>,
    /// One of [`check_status`].
    pub status: String,
    pub wall_secs: f64,
    pub tool_use_id: Option<String>,
    /// The id of the real run a carried check rests on; `None` for a run.
    pub rests_on: Option<i64>,
}

/// A recorded check, as the read that lets a verify rely on it returns it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordedCheck {
    pub id: i64,
    pub recorded_at: i64,
    pub head_sha: String,
    pub command: String,
    pub input_key: String,
    pub exit_code: Option<i64>,
    pub status: String,
    pub wall_secs: f64,
    pub tool_use_id: Option<String>,
    /// The checkout the check was recorded from; `None` on rows from before
    /// it was kept.
    pub run_root: Option<String>,
    /// The real run a carried row rests on.
    pub rests_on: Option<i64>,
}

/// Record one check, then prune this base root's checks back to
/// [`MAX_CHECKS_PER_ROOT`]. Returns the row's id.
pub fn record_check(conn: &mut Connection, check: &CheckRun) -> Result<i64, TestLedgerError> {
    let base_root = resolve_base_root(Path::new(&check.run_root));
    let tx = conn.transaction()?;
    tx.execute(
        "INSERT INTO checks
            (recorded_at, base_root, head_sha, command, input_key, exit_code,
             status, wall_secs, tool_use_id, run_root, rests_on)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            check.recorded_at,
            base_root,
            check.head_sha,
            check.command,
            check.input_key,
            check.exit_code,
            check.status,
            check.wall_secs,
            check.tool_use_id,
            check.run_root,
            check.rests_on,
        ],
    )?;
    let id = tx.last_insert_rowid();
    tx.execute(
        "DELETE FROM checks
          WHERE base_root = ?1
            AND id NOT IN (
                SELECT id FROM checks WHERE base_root = ?1
                 ORDER BY id DESC LIMIT ?2
            )",
        params![base_root, MAX_CHECKS_PER_ROOT],
    )?;
    tx.commit()?;
    Ok(id)
}

/// The checks a verify left red at `head_sha` under the checkout `run_root`
/// belongs to: every command whose newest row at that head is not a pass, in
/// the order they were recorded. A red row with a later pass for the same
/// command at the same head is answered by the pass; a head with no rows is
/// not red. What `arc ask` reads to know the arc's last verify was red, since
/// a red verify writes nothing to the arc log.
pub fn red_checks_at(
    conn: &Connection,
    run_root: &Path,
    head_sha: &str,
) -> Result<Vec<String>, TestLedgerError> {
    let base_root = resolve_base_root(run_root);
    let mut stmt = conn.prepare(
        "SELECT c.command
           FROM checks c
          WHERE c.base_root = ?1 AND c.head_sha = ?2
            AND c.id = (SELECT MAX(id) FROM checks
                         WHERE base_root = ?1 AND head_sha = ?2 AND command = c.command)
            AND c.status NOT IN (?3, ?4)
          ORDER BY c.id",
    )?;
    let commands = stmt
        .query_map(
            params![
                base_root,
                head_sha,
                check_status::PASS,
                check_status::CARRIED
            ],
            |row| row.get(0),
        )?
        .collect::<rusqlite::Result<Vec<String>>>()?;
    Ok(commands)
}

/// A check's standing in one checkout's record: the newest row its command
/// has there, whatever it says, and the newest green one with the real run
/// it rests on.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct CheckHistory {
    /// The newest row of the command recorded from this checkout.
    pub newest: Option<RecordedCheck>,
    /// The newest green row — a pass that exited 0, or a carry — whose real
    /// run is within [`CHECK_REUSE_SECS`] of now, with that run.
    pub last_green: Option<GreenCheck>,
}

/// A green row and the real run it stands for: the row itself when it is a
/// pass, the run its `rests_on` names when it is a carry.
#[derive(Debug, Clone, PartialEq)]
pub struct GreenCheck {
    pub row: RecordedCheck,
    pub run: RecordedCheck,
}

impl CheckHistory {
    /// True when the newest row is itself the last green one: no red, no
    /// timed-out and no not-started row came after it.
    pub fn newest_is_green(&self) -> bool {
        match (&self.newest, &self.last_green) {
            (Some(newest), Some(green)) => newest.id == green.row.id,
            _ => false,
        }
    }
}

const CHECK_COLUMNS: &str = "id, recorded_at, head_sha, command, input_key, exit_code, status,
     wall_secs, tool_use_id, run_root, rests_on";

fn recorded_check(row: &rusqlite::Row<'_>) -> rusqlite::Result<RecordedCheck> {
    Ok(RecordedCheck {
        id: row.get(0)?,
        recorded_at: row.get(1)?,
        head_sha: row.get(2)?,
        command: row.get(3)?,
        input_key: row.get(4)?,
        exit_code: row.get(5)?,
        status: row.get(6)?,
        wall_secs: row.get(7)?,
        tool_use_id: row.get(8)?,
        run_root: row.get(9)?,
        rests_on: row.get(10)?,
    })
}

/// What the record holds of `command` recorded from the checkout `run_root`,
/// as of `now`. A carried row's green rests on the run it names, so the
/// reuse window is measured from that run, never from the carry — a chain of
/// carries always ends at a real run inside the window. A carry whose run is
/// gone, red, or out of the window leaves no last green at all.
pub fn check_history(
    conn: &Connection,
    run_root: &Path,
    command: &str,
    now: i64,
) -> Result<CheckHistory, TestLedgerError> {
    let run_root = run_root.to_string_lossy();
    let newest = conn
        .query_row(
            &format!(
                "SELECT {CHECK_COLUMNS} FROM checks
                  WHERE run_root = ?1 AND command = ?2
                  ORDER BY id DESC LIMIT 1"
            ),
            params![run_root, command],
            recorded_check,
        )
        .optional()?;
    let green_row = conn
        .query_row(
            &format!(
                "SELECT {CHECK_COLUMNS} FROM checks
                  WHERE run_root = ?1 AND command = ?2
                    AND ((status = ?3 AND exit_code = 0) OR status = ?4)
                  ORDER BY id DESC LIMIT 1"
            ),
            params![run_root, command, check_status::PASS, check_status::CARRIED],
            recorded_check,
        )
        .optional()?;
    let last_green = match green_row {
        None => None,
        Some(row) => {
            let run = if row.status == check_status::CARRIED {
                match row.rests_on {
                    Some(id) => conn
                        .query_row(
                            &format!(
                                "SELECT {CHECK_COLUMNS} FROM checks
                                  WHERE id = ?1 AND status = ?2 AND exit_code = 0"
                            ),
                            params![id, check_status::PASS],
                            recorded_check,
                        )
                        .optional()?,
                    None => None,
                }
            } else {
                Some(row.clone())
            };
            run.filter(|run| run.recorded_at >= now - CHECK_REUSE_SECS)
                .map(|run| GreenCheck { row, run })
        }
    };
    Ok(CheckHistory { newest, last_green })
}

/// The files a red check's own runs failed, as each run recorded them: every
/// run under the check's Bash call, with its input key, inside the span the
/// check ran. A verify's checks run one after another, so the span tells a
/// check's runs from its siblings' under the same call.
///
/// `None` whenever the answer could be partial — the check is not a red that
/// ran to its exit, it names no call, no run is recorded, a run has no
/// document, or a red run names no failing file — so a caller never narrows
/// what it re-runs on half a record.
pub fn failing_files_of_check(
    conn: &Connection,
    check: &RecordedCheck,
) -> Result<Option<Vec<String>>, TestLedgerError> {
    if check.status != check_status::FAIL || check.exit_code.is_none_or(|code| code == 0) {
        return Ok(None);
    }
    let Some(call) = check.tool_use_id.as_deref() else {
        return Ok(None);
    };
    // Second-resolution clocks on both sides: a second of slack each way.
    let from = check.recorded_at - check.wall_secs.ceil() as i64 - 1;
    let to = check.recorded_at + 1;
    let mut stmt = conn.prepare(
        "SELECT id, exit_code, failed, has_record FROM runs
          WHERE tool_use_id = ?1 AND input_key = ?2
            AND started_at >= ?3 AND ended_at <= ?4
          ORDER BY id",
    )?;
    let runs = stmt
        .query_map(params![call, check.input_key, from, to], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)? != 0,
            ))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    if runs.is_empty() {
        return Ok(None);
    }
    let mut files: Vec<String> = Vec::new();
    let mut failures = conn.prepare("SELECT DISTINCT file FROM failures WHERE run_id = ?1")?;
    for (id, exit_code, failed, has_record) in runs {
        if !has_record {
            return Ok(None);
        }
        let named = failures
            .query_map(params![id], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        if (exit_code != 0 || failed > 0) && named.is_empty() {
            return Ok(None);
        }
        for file in named {
            if !files.contains(&file) {
                files.push(file);
            }
        }
    }
    Ok((!files.is_empty()).then_some(files))
}

/// A suite's latest recorded run, as `test last` reads it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SuiteRun {
    pub run_id: i64,
    pub suite: String,
    pub started_at: i64,
    pub ended_at: i64,
    pub run_root: String,
    pub branch: String,
    pub head_sha: String,
    pub dirty: bool,
    pub session_id: Option<String>,
    /// The Bash call the run ran under, when one was known.
    pub tool_use_id: Option<String>,
    pub command: String,
    pub exit_code: i64,
    pub wall_secs: f64,
    pub tests: i64,
    pub failed: i64,
    pub skipped: i64,
    /// False when the run left no readable junit document — its counts are
    /// then zero and say nothing.
    pub has_record: bool,
    pub verdict: String,
    pub files: Vec<JunitFile>,
    pub failures: Vec<JunitFailure>,
}

/// The columns every run query selects, in the order [`suite_run_of`] reads.
const RUN_COLUMNS: &str = "r.id, r.suite, r.started_at, r.ended_at, r.run_root, r.branch,
                r.head_sha, r.dirty, r.session_id, r.tool_use_id, r.command,
                r.exit_code, r.wall_secs, r.tests, r.failed, r.skipped,
                r.has_record, r.verdict";

/// One `runs` row as a [`SuiteRun`], its file and failure rows still to come.
fn suite_run_of(row: &rusqlite::Row<'_>) -> rusqlite::Result<SuiteRun> {
    Ok(SuiteRun {
        run_id: row.get(0)?,
        suite: row.get(1)?,
        started_at: row.get(2)?,
        ended_at: row.get(3)?,
        run_root: row.get(4)?,
        branch: row.get(5)?,
        head_sha: row.get(6)?,
        dirty: row.get::<_, i64>(7)? != 0,
        session_id: row.get(8)?,
        tool_use_id: row.get(9)?,
        command: row.get(10)?,
        exit_code: row.get(11)?,
        wall_secs: row.get(12)?,
        tests: row.get(13)?,
        failed: row.get(14)?,
        skipped: row.get(15)?,
        has_record: row.get::<_, i64>(16)? != 0,
        verdict: row.get(17)?,
        files: Vec::new(),
        failures: Vec::new(),
    })
}

/// The newest run of each suite recorded for `base_root`, newest first —
/// or of one suite, when `suite` names it.
pub fn latest_per_suite(
    conn: &Connection,
    base_root: &str,
    suite: Option<&str>,
) -> Result<Vec<SuiteRun>, TestLedgerError> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {RUN_COLUMNS}
           FROM runs r
          WHERE r.base_root = ?1
            AND (?2 IS NULL OR r.suite = ?2)
            AND r.id = (SELECT MAX(id) FROM runs
                         WHERE base_root = ?1 AND suite = r.suite)
          ORDER BY r.id DESC"
    ))?;
    let mut runs: Vec<SuiteRun> = stmt
        .query_map(params![base_root, suite], suite_run_of)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    attach_rows(conn, &mut runs)?;
    Ok(runs)
}

/// The newest `per_suite` runs of every suite recorded for `base_root` — or
/// of one suite, when `suite` names it — newest first across suites. What
/// `test last --chart` plots: a wall-time trend per suite. The runs come
/// without their file and failure rows, which a trend does not read.
pub fn recent_runs(
    conn: &Connection,
    base_root: &str,
    suite: Option<&str>,
    per_suite: usize,
) -> Result<Vec<SuiteRun>, TestLedgerError> {
    recent_runs_until(conn, base_root, suite, per_suite, None)
}

/// [`recent_runs`] as the ledger stood at `until` (epoch seconds): only runs
/// that had ended by then are read, so a chart drawn earlier re-reads the
/// runs it drew. `None` reads every run.
pub fn recent_runs_until(
    conn: &Connection,
    base_root: &str,
    suite: Option<&str>,
    per_suite: usize,
    until: Option<i64>,
) -> Result<Vec<SuiteRun>, TestLedgerError> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {RUN_COLUMNS}
           FROM (SELECT runs.*,
                        ROW_NUMBER() OVER (PARTITION BY suite ORDER BY id DESC) AS nth
                   FROM runs
                  WHERE base_root = ?1
                    AND (?2 IS NULL OR suite = ?2)
                    AND (?4 IS NULL OR ended_at <= ?4)) r
          WHERE r.nth <= ?3
          ORDER BY r.id DESC"
    ))?;
    let runs: Vec<SuiteRun> = stmt
        .query_map(
            params![base_root, suite, per_suite as i64, until],
            suite_run_of,
        )?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(runs)
}

/// The median wall time, in seconds, of a suite's newest `recent` runs under
/// `base_root` — what the suite usually takes here, which is what a
/// foreground timeout for it is read from. `None` when no run is recorded.
pub fn median_wall_secs(
    conn: &Connection,
    base_root: &str,
    suite: &str,
    recent: usize,
) -> Result<Option<f64>, TestLedgerError> {
    let mut stmt = conn.prepare(
        "SELECT wall_secs FROM runs
          WHERE base_root = ?1 AND suite = ?2
          ORDER BY id DESC LIMIT ?3",
    )?;
    let mut secs: Vec<f64> = stmt
        .query_map(params![base_root, suite, recent as i64], |row| row.get(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    if secs.is_empty() {
        return Ok(None);
    }
    secs.sort_by(|a, b| a.total_cmp(b));
    let mid = secs.len() / 2;
    Ok(Some(if secs.len() % 2 == 0 {
        (secs[mid - 1] + secs[mid]) / 2.0
    } else {
        secs[mid]
    }))
}

/// Every run recorded under one Bash call, oldest first — the order the
/// call ran them in, which for a verify is its surface order. A call id is
/// the harness's and unique on its own, so no root narrows it; `suite`
/// narrows to one suite's runs under the call when it names one.
pub fn runs_for_call(
    conn: &Connection,
    tool_use_id: &str,
    suite: Option<&str>,
) -> Result<Vec<SuiteRun>, TestLedgerError> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {RUN_COLUMNS}
           FROM runs r
          WHERE r.tool_use_id = ?1
            AND (?2 IS NULL OR r.suite = ?2)
          ORDER BY r.id ASC"
    ))?;
    let mut runs: Vec<SuiteRun> = stmt
        .query_map(params![tool_use_id, suite], suite_run_of)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    attach_rows(conn, &mut runs)?;
    Ok(runs)
}

/// One check's verdict as its child recorded it: tests passed of total, and
/// the first failure's name and message. Plain data, so a caller maps it onto
/// whatever row type its own report carries.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CallVerdict {
    pub passed: Option<u64>,
    pub total: Option<u64>,
    pub title: Option<String>,
    pub message: Option<String>,
}

/// One check's verdict from the runs its child recorded: tests passed of
/// total when any run counted tests, and the first failure's name and message
/// across them. `None` when no run was recorded.
pub fn verdict_of_runs(runs: &[SuiteRun]) -> Option<CallVerdict> {
    if runs.is_empty() {
        return None;
    }
    let total: i64 = runs.iter().map(|r| r.tests).sum();
    let failed: i64 = runs.iter().map(|r| r.failed).sum();
    let first = runs.iter().find_map(|r| r.failures.first());
    Some(CallVerdict {
        passed: (total > 0).then(|| (total - failed).max(0) as u64),
        total: (total > 0).then_some(total as u64),
        title: first.map(|f| f.name.clone()),
        message: first.map(|f| f.message.clone()).filter(|m| !m.is_empty()),
    })
}

/// The reader a verify asks after each check exits: what the check's child
/// recorded, read from the test ledger under `call`. The runs under the call
/// are read in order and each check is credited with the ones recorded since
/// the last ask, so a check whose runner wrote two records carries both, and
/// runs already under the call when the reader was made are nobody's. With no
/// call id, or no ledger, every answer is `None`. The read is
/// telemetry-grade: a ledger that cannot be opened or read never fails the
/// verify that asks.
pub fn call_verdicts(call: Option<String>) -> impl FnMut(&str) -> Option<CallVerdict> {
    let conn = call.as_ref().and_then(|_| open_ledger(default_path()).ok());
    let mut seen = match (&conn, &call) {
        (Some(conn), Some(call)) => runs_for_call(conn, call, None)
            .map(|r| r.len())
            .unwrap_or(0),
        _ => 0,
    };
    move |_command: &str| {
        let (conn, call) = (conn.as_ref()?, call.as_deref()?);
        let runs = runs_for_call(conn, call, None).ok()?;
        let fresh = runs.get(seen..).unwrap_or(&[]);
        seen = runs.len();
        verdict_of_runs(fresh)
    }
}

/// Fill each run's file and failure rows.
fn attach_rows(conn: &Connection, runs: &mut [SuiteRun]) -> Result<(), TestLedgerError> {
    let mut files = conn
        .prepare("SELECT file, tests, failed, secs FROM files WHERE run_id = ?1 ORDER BY rowid")?;
    let mut failures = conn.prepare(
        "SELECT file, name, classname, message, detail FROM failures
          WHERE run_id = ?1 ORDER BY rowid",
    )?;
    for run in runs.iter_mut() {
        run.files = files
            .query_map(params![run.run_id], |row| {
                Ok(JunitFile {
                    file: row.get(0)?,
                    tests: row.get(1)?,
                    failed: row.get(2)?,
                    secs: row.get(3)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        run.failures = failures
            .query_map(params![run.run_id], |row| {
                Ok(JunitFailure {
                    file: row.get(0)?,
                    name: row.get(1)?,
                    classname: row.get(2)?,
                    message: row.get(3)?,
                    detail: row.get(4)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// bun 1.3.9's document, as it writes it for two files: one with a
    /// `describe` nesting another, one with a skip and a thrown error. A
    /// failure is a bare `<failure type="AssertionError" />` — no message,
    /// no body.
    const BUN_JUNIT: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="bun test" tests="6" assertions="4" failures="2" skipped="1" time="0.011355">
  <testsuite name="b.test.ts" file="b.test.ts" tests="3" assertions="1" failures="1" skipped="1" time="0.5" hostname="h">
    <testcase name="top level" classname="" time="0" file="b.test.ts" line="2" assertions="1" />
    <testcase name="skipped" classname="" time="0" file="b.test.ts" line="3" assertions="0">
      <skipped />
    </testcase>
    <testcase name="throws" classname="" time="0" file="b.test.ts" line="4" assertions="0">
      <failure type="AssertionError" />
    </testcase>
  </testsuite>
  <testsuite name="a.test.ts" file="a.test.ts" tests="3" assertions="3" failures="1" skipped="0" time="1.25" hostname="h">
    <testsuite name="parser" file="a.test.ts" line="2" tests="3" assertions="3" failures="1" skipped="0" time="0" hostname="h">
      <testcase name="good one" classname="parser" time="0" file="a.test.ts" line="3" assertions="1" />
      <testcase name="bad two" classname="parser" time="0" file="a.test.ts" line="4" assertions="1">
        <failure message="expect(received).toBe(expected)" type="AssertionError">Expected: 2
Received: 1</failure>
      </testcase>
      <testsuite name="nested" file="a.test.ts" line="5" tests="1" assertions="1" failures="0" skipped="0" time="0" hostname="h">
        <testcase name="deep" classname="nested &amp;gt; parser" time="0" file="a.test.ts" line="5" assertions="1" />
      </testsuite>
    </testsuite>
  </testsuite>
</testsuites>
"#;

    /// nextest's document: one flat suite per test binary, no `file`
    /// attribute, the panic in the failure body.
    const NEXTEST_JUNIT: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="nextest-run" tests="3" failures="1" errors="0" time="0.4">
  <testsuite name="tugcore" tests="2" disabled="0" errors="0" failures="1">
    <testcase name="ledger_db::tests::opens" classname="tugcore" time="0.010"/>
    <testcase name="ledger_db::tests::fails" classname="tugcore" time="0.020">
      <failure type="test failure with exit code 101">thread 'ledger_db::tests::fails' panicked at crates/tugcore/src/ledger_db.rs:10:5:
assertion `left == right` failed
  left: 1
 right: 2</failure>
      <system-err>noise</system-err>
    </testcase>
  </testsuite>
  <testsuite name="tugtool::bin/tugtool" tests="1" disabled="0" errors="0" failures="0">
    <testcase name="cli::tests::parses" classname="tugtool::bin/tugtool" time="0.005"/>
  </testsuite>
</testsuites>
"#;

    fn ledger(dir: &Path) -> Connection {
        open_ledger(dir.join("test_results.db")).unwrap()
    }

    fn run(root: &str, suite: &str, at: i64, exit_code: i64) -> TestRun {
        TestRun {
            started_at: at - 10,
            ended_at: at,
            run_root: root.to_string(),
            branch: "main".into(),
            head_sha: "abc1234".into(),
            dirty: false,
            suite: suite.into(),
            session_id: None,
            tool_use_id: None,
            input_key: None,
            command: "bun test".into(),
            exit_code,
            wall_secs: 10.0,
        }
    }

    fn count(conn: &Connection, sql: &str) -> i64 {
        conn.query_row(sql, [], |r| r.get(0)).unwrap()
    }

    /// The median reads the newest runs of one suite under one root, and an
    /// unrecorded suite has none.
    #[test]
    fn a_suites_median_wall_time_is_read_from_its_newest_runs() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = ledger(dir.path());
        let root = dir.path().join("proj");
        std::fs::create_dir_all(&root).unwrap();
        let root = root.to_string_lossy().into_owned();
        for (at, secs) in [(1_000, 10.0), (2_000, 40.0), (3_000, 20.0), (4_000, 30.0)] {
            let mut run = run(&root, "rust", at, 0);
            run.wall_secs = secs;
            record_run(&mut conn, &run, None).unwrap();
        }
        let base = resolve_base_root(Path::new(&root));
        assert_eq!(
            median_wall_secs(&conn, &base, "rust", 10).unwrap(),
            Some(25.0)
        );
        assert_eq!(
            median_wall_secs(&conn, &base, "rust", 3).unwrap(),
            Some(30.0),
            "the newest three"
        );
        assert_eq!(median_wall_secs(&conn, &base, "tugdeck", 10).unwrap(), None);
        assert_eq!(
            median_wall_secs(&conn, "/elsewhere", "rust", 10).unwrap(),
            None
        );
    }

    #[test]
    fn a_bun_document_gives_one_row_per_file_and_one_per_failure() {
        let doc = parse_junit(BUN_JUNIT).unwrap();
        assert_eq!((doc.tests, doc.failed, doc.skipped), (6, 2, 1));
        assert_eq!(
            doc.files,
            vec![
                JunitFile {
                    file: "b.test.ts".into(),
                    tests: 3,
                    failed: 1,
                    secs: 0.5,
                },
                JunitFile {
                    file: "a.test.ts".into(),
                    tests: 3,
                    failed: 1,
                    secs: 1.25,
                },
            ],
            "the nested describe is part of its file, not a file of its own"
        );
        assert_eq!(doc.failures.len(), 2);
        let bare = &doc.failures[0];
        assert_eq!(
            (bare.file.as_str(), bare.name.as_str()),
            ("b.test.ts", "throws")
        );
        assert_eq!(bare.message, "", "bun writes no message; none is invented");
        let full = &doc.failures[1];
        assert_eq!(full.file, "a.test.ts");
        assert_eq!(full.name, "bad two");
        assert_eq!(full.classname, "parser");
        assert_eq!(full.message, "expect(received).toBe(expected)");
        assert_eq!(full.detail, "Expected: 2\nReceived: 1");
    }

    #[test]
    fn bun_s_doubly_escaped_describe_separator_reads_as_a_separator() {
        let doc = parse_junit(&BUN_JUNIT.replace(
            r#"<testcase name="deep" classname="nested &amp;gt; parser" time="0" file="a.test.ts" line="5" assertions="1" />"#,
            r#"<testcase name="deep" classname="nested &amp;gt; parser" time="0" file="a.test.ts" line="5" assertions="1"><failure type="AssertionError" /></testcase>"#,
        ))
        .unwrap();
        let deep = doc.failures.iter().find(|f| f.name == "deep").unwrap();
        assert_eq!(deep.classname, "nested > parser");
    }

    #[test]
    fn a_nextest_document_gives_one_row_per_binary_and_the_panic_as_message() {
        let doc = parse_junit(NEXTEST_JUNIT).unwrap();
        assert_eq!((doc.tests, doc.failed, doc.skipped), (3, 1, 0));
        assert_eq!(doc.files.len(), 2);
        assert_eq!(doc.files[0].file, "tugcore");
        assert_eq!((doc.files[0].tests, doc.files[0].failed), (2, 1));
        assert!(
            (doc.files[0].secs - 0.030).abs() < 1e-9,
            "no suite time, so the cases' times are summed"
        );
        assert_eq!(doc.files[1].file, "tugtool::bin/tugtool");
        let f = &doc.failures[0];
        assert_eq!(f.file, "tugcore");
        assert_eq!(f.name, "ledger_db::tests::fails");
        assert_eq!(f.classname, "tugcore");
        assert_eq!(
            f.message,
            "thread 'ledger_db::tests::fails' panicked at crates/tugcore/src/ledger_db.rs:10:5:"
        );
        assert!(f.detail.contains("left: 1"));
    }

    #[test]
    fn an_error_element_counts_as_a_failure_and_an_empty_body_falls_back_to_stderr() {
        let doc = parse_junit(
            r#"<testsuites><testsuite name="bin"><testcase name="t">
                 <error type="SIGSEGV"/><system-err>segfault at 0x0</system-err>
               </testcase></testsuite></testsuites>"#,
        )
        .unwrap();
        assert_eq!(doc.failed, 1);
        assert_eq!(doc.failures[0].message, "segfault at 0x0");
    }

    #[test]
    fn a_document_that_is_not_junit_is_refused() {
        assert!(matches!(
            parse_junit("<html/>"),
            Err(TestLedgerError::Junit(_))
        ));
        assert!(matches!(
            parse_junit("not xml"),
            Err(TestLedgerError::Junit(_))
        ));
    }

    #[test]
    fn a_long_body_is_truncated_on_a_character_boundary() {
        let body = "é".repeat(DETAIL_MAX_CHARS + 10);
        let doc = parse_junit(&format!(
            r#"<testsuites><testsuite name="s"><testcase name="t"><failure message="m">{body}</failure></testcase></testsuite></testsuites>"#
        ))
        .unwrap();
        assert_eq!(doc.failures[0].detail.chars().count(), DETAIL_MAX_CHARS);
    }

    #[test]
    fn recent_runs_until_reads_only_the_runs_ended_by_then() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let mut conn = ledger(dir.path());
        record_run(&mut conn, &run(&root, "rust", 1_000, 0), None).unwrap();
        record_run(&mut conn, &run(&root, "rust", 3_000, 0), None).unwrap();
        let base = resolve_base_root(Path::new(&root));
        let ended = |until| {
            recent_runs_until(&conn, &base, None, 10, until)
                .unwrap()
                .iter()
                .map(|r| r.ended_at)
                .collect::<Vec<_>>()
        };
        assert_eq!(ended(Some(2_000)), vec![1_000]);
        assert_eq!(ended(None), vec![3_000, 1_000]);
        assert_eq!(
            recent_runs(&conn, &base, None, 10).unwrap().len(),
            2,
            "recent_runs reads every run"
        );
    }

    #[test]
    fn the_latest_run_of_each_suite_comes_back_newest_first_with_its_failures() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let mut conn = ledger(dir.path());
        let doc = parse_junit(BUN_JUNIT).unwrap();
        let green = JunitRun {
            tests: 4,
            ..JunitRun::default()
        };
        record_run(&mut conn, &run(&root, "tugdeck", 1_000, 1), Some(&doc)).unwrap();
        record_run(&mut conn, &run(&root, "rust", 2_000, 0), Some(&green)).unwrap();
        record_run(&mut conn, &run(&root, "tugdeck", 3_000, 1), Some(&doc)).unwrap();

        let base = resolve_base_root(Path::new(&root));
        let latest = latest_per_suite(&conn, &base, None).unwrap();
        assert_eq!(
            latest
                .iter()
                .map(|r| (r.suite.as_str(), r.ended_at))
                .collect::<Vec<_>>(),
            vec![("tugdeck", 3_000), ("rust", 2_000)]
        );
        let deck = &latest[0];
        assert_eq!(deck.verdict, "FAIL");
        assert!(deck.has_record);
        assert_eq!((deck.tests, deck.failed, deck.skipped), (6, 2, 1));
        assert_eq!(deck.files.len(), 2);
        assert_eq!(
            deck.failures
                .iter()
                .map(|f| f.name.as_str())
                .collect::<Vec<_>>(),
            vec!["throws", "bad two"]
        );
        assert_eq!(latest[1].verdict, "PASS");

        let one = latest_per_suite(&conn, &base, Some("rust")).unwrap();
        assert_eq!(one.len(), 1);
        assert_eq!(one[0].suite, "rust");
    }

    #[test]
    fn the_runs_under_one_call_come_back_oldest_first_whatever_their_root() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let mut conn = ledger(dir.path());
        let doc = parse_junit(NEXTEST_JUNIT).unwrap();
        let green = JunitRun {
            tests: 4,
            ..JunitRun::default()
        };
        let under = |suite: &str, at: i64, exit_code: i64| TestRun {
            tool_use_id: Some("toolu_01A".into()),
            ..run(&root, suite, at, exit_code)
        };
        // A verify: rust red, then deck green, under one call; a later rust
        // run under another call, which the call read must not show.
        record_run(&mut conn, &under("rust", 1_000, 1), Some(&doc)).unwrap();
        record_run(&mut conn, &under("tugdeck", 2_000, 0), Some(&green)).unwrap();
        record_run(
            &mut conn,
            &TestRun {
                tool_use_id: Some("toolu_02B".into()),
                ..run(&root, "rust", 3_000, 0)
            },
            Some(&green),
        )
        .unwrap();

        let runs = runs_for_call(&conn, "toolu_01A", None).unwrap();
        assert_eq!(
            runs.iter()
                .map(|r| (r.suite.as_str(), r.verdict.as_str()))
                .collect::<Vec<_>>(),
            vec![("rust", "FAIL"), ("tugdeck", "PASS")],
            "the call's runs, in the order they ran"
        );
        assert_eq!(runs[0].tool_use_id.as_deref(), Some("toolu_01A"));
        assert_eq!(runs[0].failures.len(), 1, "the failures ride along");
        assert_eq!(runs[0].failures[0].name, "ledger_db::tests::fails");

        let one = runs_for_call(&conn, "toolu_01A", Some("tugdeck")).unwrap();
        assert_eq!(one.len(), 1);
        assert_eq!(one[0].suite, "tugdeck");
        assert!(runs_for_call(&conn, "toolu_none", None).unwrap().is_empty());

        // The per-suite read still answers the newest run, call or no call.
        let base = resolve_base_root(Path::new(&root));
        let latest = latest_per_suite(&conn, &base, Some("rust")).unwrap();
        assert_eq!(latest[0].tool_use_id.as_deref(), Some("toolu_02B"));
    }

    /// A ledger written before the call column existed opens, gains the
    /// column, and records a run that carries one.
    #[test]
    fn a_v1_ledger_gains_the_call_column_on_open() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test_results.db");
        {
            let conn = Connection::open(&path).unwrap();
            // A v1 ledger is the runs, files and failures tables, before
            // either the call column or the checks table existed.
            let (v1, _) = CREATE_TEST_RESULTS_SQL
                .split_once("    CREATE TABLE IF NOT EXISTS checks")
                .unwrap();
            conn.execute_batch(
                &v1.replace("        tool_use_id TEXT,\n", "")
                    .replace("        input_key   TEXT,\n", "")
                    .replace(
                        "    CREATE INDEX IF NOT EXISTS runs_by_call ON runs (tool_use_id, id);\n",
                        "",
                    ),
            )
            .unwrap();
            conn.pragma_update(None, "user_version", 1).unwrap();
            conn.execute(
                "INSERT INTO runs (started_at, ended_at, base_root, run_root, branch,
                    head_sha, dirty, suite, command, exit_code, wall_secs, tests,
                    failed, skipped, has_record, verdict)
                 VALUES (1, 2, 'r', 'r', 'main', 'abc', 0, 'old', 'x', 0, 1.0, 1, 0, 0, 1, 'PASS')",
                [],
            )
            .unwrap();
        }
        let mut conn = open_ledger(&path).unwrap();
        assert_eq!(
            count(&conn, "PRAGMA user_version"),
            TEST_RESULTS_SCHEMA_VERSION
        );
        let root = dir.path().to_string_lossy().into_owned();
        record_run(
            &mut conn,
            &TestRun {
                tool_use_id: Some("toolu_01A".into()),
                ..run(&root, "rust", 1_000, 0)
            },
            None,
        )
        .unwrap();
        assert_eq!(runs_for_call(&conn, "toolu_01A", None).unwrap().len(), 1);
        let old: Option<String> = conn
            .query_row(
                "SELECT tool_use_id FROM runs WHERE suite = 'old'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(old, None, "the row from before the column has none");
    }

    fn check(root: &str, key: &str, status: &str, exit_code: Option<i64>, at: i64) -> CheckRun {
        CheckRun {
            recorded_at: at,
            run_root: root.to_string(),
            head_sha: "abc1234".into(),
            command: "cd tugrust && cargo nextest run".into(),
            input_key: key.to_string(),
            exit_code,
            status: status.to_string(),
            wall_secs: 66.0,
            tool_use_id: Some("toolu_01A".into()),
            rests_on: None,
        }
    }

    /// A ledger written before checks were kept opens at the current version,
    /// gains the check table and the run's key column, and keeps its rows.
    #[test]
    fn a_v2_ledger_gains_the_check_table_and_the_key_column_on_open() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test_results.db");
        {
            let conn = Connection::open(&path).unwrap();
            let (v2, _) = CREATE_TEST_RESULTS_SQL
                .split_once("    CREATE TABLE IF NOT EXISTS checks")
                .unwrap();
            conn.execute_batch(&v2.replace("        input_key   TEXT,\n", ""))
                .unwrap();
            conn.pragma_update(None, "user_version", 2).unwrap();
            conn.execute(
                "INSERT INTO runs (started_at, ended_at, base_root, run_root, branch,
                    head_sha, dirty, suite, tool_use_id, command, exit_code, wall_secs,
                    tests, failed, skipped, has_record, verdict)
                 VALUES (1, 2, 'r', 'r', 'main', 'abc', 0, 'old', 't', 'x', 0, 1.0, 1, 0, 0, 1, 'PASS')",
                [],
            )
            .unwrap();
        }
        let mut conn = open_ledger(&path).unwrap();
        assert_eq!(
            count(&conn, "PRAGMA user_version"),
            TEST_RESULTS_SCHEMA_VERSION
        );
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM runs"), 1);
        let root = dir.path().to_string_lossy().into_owned();
        record_run(
            &mut conn,
            &TestRun {
                input_key: Some("k1".into()),
                ..run(&root, "rust", 1_000, 0)
            },
            None,
        )
        .unwrap();
        let keys: Vec<Option<String>> = conn
            .prepare("SELECT input_key FROM runs ORDER BY id")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(keys, vec![None, Some("k1".to_string())]);
        record_check(
            &mut conn,
            &check(&root, "k1", check_status::PASS, Some(0), 1_000),
        )
        .unwrap();
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM checks"), 1);
    }

    /// A head is red while some command's newest row there is not a pass: a
    /// later pass answers an earlier red, another head's red is not this
    /// one's, and a head with no rows is not red.
    #[test]
    fn a_head_is_red_while_a_commands_newest_check_there_is_not_a_pass() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let mut conn = ledger(dir.path());
        let reds =
            |conn: &Connection, head: &str| red_checks_at(conn, Path::new(&root), head).unwrap();
        assert!(reds(&conn, "abc1234").is_empty(), "no rows, not red");

        let at = |status: &str, command: &str, head: &str, when: i64| CheckRun {
            command: command.to_string(),
            head_sha: head.to_string(),
            ..check(
                &root,
                "k",
                status,
                Some(i64::from(status != check_status::PASS)),
                when,
            )
        };
        record_check(
            &mut conn,
            &at(check_status::FAIL, "just test-ts", "abc1234", 1),
        )
        .unwrap();
        record_check(
            &mut conn,
            &at(check_status::PASS, "cargo nextest run", "abc1234", 2),
        )
        .unwrap();
        assert_eq!(reds(&conn, "abc1234"), ["just test-ts"], "red at the head");

        record_check(
            &mut conn,
            &at(check_status::PASS, "just test-ts", "abc1234", 3),
        )
        .unwrap();
        assert!(
            reds(&conn, "abc1234").is_empty(),
            "a later pass answers the red"
        );

        record_check(
            &mut conn,
            &at(check_status::TIMED_OUT, "just test-ts", "def5678", 4),
        )
        .unwrap();
        assert!(
            reds(&conn, "abc1234").is_empty(),
            "another head's red is not this one's"
        );
        assert_eq!(reds(&conn, "def5678"), ["just test-ts"]);
    }

    /// A check's history in one checkout: the newest row whatever it says,
    /// the newest green one, a red after a green leaves the newest not green,
    /// and another checkout's or another command's rows are not this one's.
    #[test]
    fn a_checks_history_is_its_newest_row_and_its_newest_green_one() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let mut conn = ledger(dir.path());
        let now = 10_000;
        let cmd = "cd tugrust && cargo nextest run";
        let history =
            |conn: &Connection, root: &str| check_history(conn, Path::new(root), cmd, now).unwrap();
        let mine = |status: &str, exit: Option<i64>, at: i64| CheckRun {
            run_root: root.clone(),
            ..check(&root, "k", status, exit, at)
        };

        assert_eq!(history(&conn, &root), CheckHistory::default());

        // A pass over a non-zero exit is not green.
        record_check(&mut conn, &mine(check_status::PASS, Some(1), now - 30)).unwrap();
        assert!(history(&conn, &root).last_green.is_none());

        let green = record_check(&mut conn, &mine(check_status::PASS, Some(0), now - 20)).unwrap();
        let h = history(&conn, &root);
        assert!(h.newest_is_green());
        let found = h.last_green.unwrap();
        assert_eq!((found.row.id, found.run.id), (green, green));

        let red = record_check(&mut conn, &mine(check_status::FAIL, Some(1), now - 10)).unwrap();
        let h = history(&conn, &root);
        assert_eq!(h.newest.as_ref().map(|r| r.id), Some(red));
        assert!(!h.newest_is_green(), "a red after the green is the newest");
        assert_eq!(h.last_green.map(|g| g.row.id), Some(green));

        // Rows from another checkout, or with no checkout at all, are not
        // this one's.
        let elsewhere = dir.path().join("elsewhere");
        std::fs::create_dir_all(&elsewhere).unwrap();
        assert_eq!(
            history(&conn, &elsewhere.to_string_lossy()),
            CheckHistory::default()
        );
        assert_eq!(
            check_history(&conn, Path::new(&root), "another command", now).unwrap(),
            CheckHistory::default()
        );
    }

    /// A carry stands for the real run it rests on: the window is measured
    /// from that run, and a carry whose run is gone or too old is no green.
    #[test]
    fn a_carry_rests_on_its_real_run_and_its_window() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let mut conn = ledger(dir.path());
        let now = 1_000_000;
        let cmd = "cd tugrust && cargo nextest run";
        let mine = |status: &str, at: i64, rests_on: Option<i64>| CheckRun {
            run_root: root.clone(),
            rests_on,
            ..check(&root, "k", status, Some(0), at)
        };
        let history = |conn: &Connection| check_history(conn, Path::new(&root), cmd, now).unwrap();

        let run = record_check(
            &mut conn,
            &mine(check_status::PASS, now - CHECK_REUSE_SECS, None),
        )
        .unwrap();
        let carry =
            record_check(&mut conn, &mine(check_status::CARRIED, now - 5, Some(run))).unwrap();
        let h = history(&conn);
        assert!(h.newest_is_green(), "a carry is green");
        let green = h.last_green.unwrap();
        assert_eq!((green.row.id, green.run.id), (carry, run));
        assert_eq!(
            red_checks_at(&conn, Path::new(&root), "abc1234").unwrap(),
            Vec::<String>::new(),
            "a carry is never read as a red"
        );

        // A second later the real run is out of the window, carry or not.
        let later = check_history(&conn, Path::new(&root), cmd, now + 1).unwrap();
        assert!(later.last_green.is_none(), "the window is the run's");

        // A carry that names no run that is there is no green.
        record_check(
            &mut conn,
            &mine(check_status::CARRIED, now - 1, Some(9_999)),
        )
        .unwrap();
        assert!(history(&conn).last_green.is_none());
    }

    #[test]
    fn check_retention_keeps_the_newest_per_root() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("a");
        let other = dir.path().join("b");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::create_dir_all(&other).unwrap();
        let (root, other) = (
            root.to_string_lossy().into_owned(),
            other.to_string_lossy().into_owned(),
        );
        let mut conn = ledger(dir.path());
        record_check(
            &mut conn,
            &check(&other, "k", check_status::PASS, Some(0), 1),
        )
        .unwrap();
        for idx in 0..=MAX_CHECKS_PER_ROOT {
            record_check(
                &mut conn,
                &check(&root, &format!("k{idx}"), check_status::PASS, Some(0), idx),
            )
            .unwrap();
        }
        assert_eq!(
            count(&conn, "SELECT COUNT(*) FROM checks"),
            MAX_CHECKS_PER_ROOT + 1,
            "the root keeps its newest, the other root keeps its own"
        );
        assert_eq!(
            count(&conn, "SELECT COUNT(*) FROM checks WHERE input_key = 'k0'"),
            0,
            "the oldest went"
        );
    }

    #[test]
    fn a_run_with_no_document_is_recorded_as_missing_its_record() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let mut conn = ledger(dir.path());
        record_run(&mut conn, &run(&root, "tugcode", 1_000, 1), None).unwrap();
        let latest = latest_per_suite(&conn, &resolve_base_root(Path::new(&root)), None).unwrap();
        assert!(!latest[0].has_record);
        assert_eq!(latest[0].verdict, "FAIL", "the exit code still speaks");
        assert!(latest[0].failures.is_empty());
    }

    #[test]
    fn a_clean_exit_with_a_named_failure_is_still_a_fail() {
        assert_eq!(verdict_of(0, 0), "PASS");
        assert_eq!(verdict_of(0, 1), "FAIL");
        assert_eq!(verdict_of(1, 0), "FAIL");
    }

    #[test]
    fn retention_prunes_the_oldest_and_cascades_their_rows() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("a");
        let other = dir.path().join("b");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::create_dir_all(&other).unwrap();
        let mut conn = ledger(dir.path());
        let doc = parse_junit(BUN_JUNIT).unwrap();
        record_run(
            &mut conn,
            &run(&other.to_string_lossy(), "tugdeck", 1, 1),
            Some(&doc),
        )
        .unwrap();
        let mut pruned = 0;
        for idx in 0..=MAX_RUNS_PER_ROOT {
            pruned += record_run(
                &mut conn,
                &run(&root.to_string_lossy(), "tugdeck", 10 + idx, 1),
                Some(&doc),
            )
            .unwrap()
            .pruned;
        }
        assert_eq!(pruned, 1, "201 runs prune to 200");
        let base = resolve_base_root(&root);
        let kept: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM runs WHERE base_root = ?1",
                params![base],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(kept, MAX_RUNS_PER_ROOT);
        assert_eq!(
            count(
                &conn,
                "SELECT COUNT(*) FROM files WHERE run_id NOT IN (SELECT id FROM runs)"
            ),
            0,
            "file rows cascade with their run"
        );
        assert_eq!(
            count(
                &conn,
                "SELECT COUNT(*) FROM failures WHERE run_id NOT IN (SELECT id FROM runs)"
            ),
            0,
            "failure rows cascade with their run"
        );
        assert_eq!(
            count(&conn, "SELECT COUNT(*) FROM failures"),
            (MAX_RUNS_PER_ROOT + 1) * 2,
            "the kept runs and the other root's run keep theirs"
        );
    }

    #[test]
    fn fresh_open_creates_schema_and_reopen_is_idempotent() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test_results.db");
        {
            let conn = open_ledger(&path).unwrap();
            assert_eq!(
                count(&conn, "PRAGMA user_version"),
                TEST_RESULTS_SCHEMA_VERSION
            );
            assert_eq!(count(&conn, "PRAGMA foreign_keys"), 1);
        }
        let again = open_ledger(&path).unwrap();
        assert_eq!(
            count(&again, "PRAGMA user_version"),
            TEST_RESULTS_SCHEMA_VERSION
        );
    }

    #[test]
    fn a_newer_schema_is_refused() {
        let conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "user_version", TEST_RESULTS_SCHEMA_VERSION + 1)
            .unwrap();
        match prepare(&conn) {
            Err(TestLedgerError::SchemaTooNew { on_disk, supported }) => {
                assert_eq!(on_disk, TEST_RESULTS_SCHEMA_VERSION + 1);
                assert_eq!(supported, TEST_RESULTS_SCHEMA_VERSION);
            }
            other => panic!("expected SchemaTooNew, got {other:?}"),
        }
    }

    #[test]
    fn a_subdirectory_records_under_its_project_root() {
        let dir = tempfile::tempdir().unwrap();
        let checkout = dir.path().join("checkout");
        std::fs::create_dir_all(checkout.join(".git")).unwrap();
        std::fs::create_dir_all(checkout.join("tugdeck/src")).unwrap();
        assert_eq!(run_root_for(&checkout.join("tugdeck/src")), checkout);

        let scratch = dir.path().join("scratch");
        std::fs::create_dir_all(&scratch).unwrap();
        // The tempdir lives under the system temp dir, which is inside no
        // checkout — so a scratch directory is its own root.
        assert_eq!(run_root_for(&scratch), scratch);
    }

    fn suite_run(tests: i64, failed: i64, failures: Vec<JunitFailure>) -> SuiteRun {
        SuiteRun {
            run_id: 1,
            suite: "tugdeck".into(),
            started_at: 0,
            ended_at: 1,
            run_root: "/r".into(),
            branch: "main".into(),
            head_sha: "abc1234".into(),
            dirty: false,
            session_id: None,
            tool_use_id: Some("toolu_01A".into()),
            command: "bun test".into(),
            exit_code: if failed > 0 { 1 } else { 0 },
            wall_secs: 1.0,
            tests,
            failed,
            skipped: 0,
            has_record: true,
            verdict: if failed > 0 { "fail" } else { "pass" }.into(),
            files: Vec::new(),
            failures,
        }
    }

    fn failure(name: &str, message: &str) -> JunitFailure {
        JunitFailure {
            file: "a.test.ts".into(),
            name: name.into(),
            classname: String::new(),
            message: message.into(),
            detail: String::new(),
        }
    }

    #[test]
    fn no_runs_is_no_verdict() {
        assert_eq!(verdict_of_runs(&[]), None);
    }

    #[test]
    fn a_verdict_sums_its_runs_and_names_the_first_failure() {
        let runs = [
            suite_run(4, 0, Vec::new()),
            suite_run(
                6,
                2,
                vec![failure("bad two", "expected 2"), failure("bad three", "x")],
            ),
        ];
        assert_eq!(
            verdict_of_runs(&runs),
            Some(CallVerdict {
                passed: Some(8),
                total: Some(10),
                title: Some("bad two".into()),
                message: Some("expected 2".into()),
            })
        );
    }

    #[test]
    fn a_run_that_counted_nothing_carries_no_counts_and_an_empty_message_is_none() {
        let runs = [suite_run(0, 0, vec![failure("throws", "")])];
        assert_eq!(
            verdict_of_runs(&runs),
            Some(CallVerdict {
                passed: None,
                total: None,
                title: Some("throws".into()),
                message: None,
            })
        );
    }

    #[test]
    fn a_reader_with_no_call_answers_nothing() {
        let mut verdicts = call_verdicts(None);
        assert_eq!(verdicts("just test-ts"), None);
    }
}
