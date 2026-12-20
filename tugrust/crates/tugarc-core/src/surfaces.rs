//! Resolving an arc's touched paths to the surfaces a project declared, and
//! those surfaces to the commands that check them.
//!
//! [`plan_verification`] and everything it calls are pure and total: functions
//! of a surface table, a range, and a list of touched paths. The decisions all
//! happen there, so [`verify_in`] — which reads git and runs commands — has
//! nothing left to work out but the doing.
//!
//! The table itself is already well-formed by the time it arrives: names are
//! unique, paths are relative and glob-free, no two surfaces claim the same
//! path, and every `checked_by` names a declared surface that does not itself
//! borrow. `ArcConfig::validate` refuses everything else at load, so the
//! resolution rules below can be stated without their error cases.

use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tugcore::instance::Paths;
use tugtool_core::config::file_name_filter_admits;
use tugtool_core::config::{Check, Config, Surface, check_reads};
use tugtool_core::test_ledger::{
    self, CheckHistory, CheckRun, GreenCheck, RecordedCheck, check_status,
};

use crate::error::ArcError;

/// What a verify run should do, decided before anything runs.
///
/// The four variants are checked in declaration order and the order is
/// load-bearing: an empty range is answered before the table is consulted, so
/// a project with neither a diff nor a table reports the range rather than the
/// table, which is the more specific fact.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Resolution {
    /// The range moved no paths. Neither a refusal nor a verification, and it
    /// records no fit: nothing was checked, so nothing is verified.
    NothingTouched,
    /// The project declares no surfaces. Not a refusal — a project that has
    /// not declared yet is in a state, and the ending degrades to the plan's
    /// own checkpoint commands.
    DeclaresNone,
    /// Paths the table claims nowhere. A refusal, before any check runs: a
    /// green report beside an unclaimed path is a report about the wrong
    /// thing.
    Unclaimed(Vec<String>),
    /// The surfaces the range actually touched, in declaration order, each
    /// with its commands already expanded.
    Planned(Vec<SurfacePlan>),
}

/// One surface the range touched, and what checking it comes to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SurfacePlan {
    /// The declared surface name.
    pub name: String,
    /// The touched paths that resolved here, in the order the diff reported
    /// them.
    pub paths: Vec<String>,
    /// The commands to run, own ones first and borrowed ones after, each with
    /// its placeholders already expanded.
    pub commands: Vec<PlannedCommand>,
    /// The surfaces this one borrows its checks from, in declaration order.
    /// Empty when it checks itself.
    pub borrowed_from: Vec<String>,
}

impl SurfacePlan {
    /// True when the surface claims its paths and declares nothing to run —
    /// prose, fixtures, generated artifacts. Counted separately from a checked
    /// surface, so the two can never be conflated in a receipt.
    pub fn is_claimed_unchecked(&self) -> bool {
        self.commands.is_empty()
    }
}

/// One command to run, expanded and attributed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PlannedCommand {
    /// The command as it will be handed to `sh -c`.
    pub command: String,
    /// The surface whose `check` list declared it, which is this plan's own
    /// surface unless it was borrowed.
    pub declared_by: String,
    /// The surface that already ran this exact expanded string earlier in the
    /// run, when one did. The runner skips it and the report says so.
    pub already_run_for: Option<String>,
    /// Run by itself, after every check that is not `alone` has ended.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub alone: bool,
    /// The repo-relative prefixes this check is keyed by — its own `reads`,
    /// else its declarer's `inputs`. Empty is the whole tree.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub reads: Vec<String>,
    /// The file-name patterns that narrow `reads`. Empty admits every file.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub only: Vec<String>,
}

/// Whether a declared path claims a touched path.
///
/// A declaration claims a path it equals, or one it is a directory prefix of.
/// The directory test is what keeps `tugdeck` from claiming `tugdeck-old/x.ts`:
/// the prefix must end at a path boundary, either because the declaration
/// carries the slash itself or because the touched path does.
pub fn claims(declared: &str, touched: &str) -> bool {
    if declared == touched {
        return true;
    }
    let Some(rest) = touched.strip_prefix(declared) else {
        return false;
    };
    declared.ends_with('/') || rest.starts_with('/')
}

/// The surface claiming a touched path with the longest declaration, if any.
///
/// Ties cannot occur: two surfaces declaring the same path are refused at
/// load, so among the claiming declarations exactly one is longest.
pub(crate) fn claiming_surface<'a>(surfaces: &'a [Surface], touched: &str) -> Option<&'a Surface> {
    surfaces
        .iter()
        .filter_map(|surface| {
            surface
                .paths
                .iter()
                .filter(|declared| claims(declared, touched))
                .map(String::len)
                .max()
                .map(|len| (len, surface))
        })
        .max_by_key(|(len, _)| *len)
        .map(|(_, surface)| surface)
}

/// Wrap a path so `sh -c` receives it as one word, whatever it contains.
///
/// Single quotes take everything literally, so the only character needing work
/// is the single quote itself: close the quoting, emit an escaped quote,
/// reopen.
pub fn shell_quote(path: &str) -> String {
    format!("'{}'", path.replace('\'', "'\\''"))
}

/// Substitute the three placeholders into a declared command. `{moved}` is
/// left in place: it names a check's reaching paths, which only the run knows,
/// and the command as compared against the record keeps it unexpanded.
///
/// `{paths}` is the *running* surface's touched paths — for a borrowed
/// command, the borrower's rather than the lender's, because a borrowed
/// command runs as the borrower's own and the paths it is about are the
/// borrower's.
pub(crate) fn expand(command: &str, base: &str, head: &str, paths: &[String]) -> String {
    if !command.contains('{') {
        return command.to_string();
    }
    let quoted = paths
        .iter()
        .map(|p| shell_quote(p))
        .collect::<Vec<_>>()
        .join(" ");
    command
        .replace("{base}", base)
        .replace("{head}", head)
        .replace("{paths}", &quoted)
}

/// Decide what a verify run does, from the table and the range alone.
///
/// `touched` is the paths the range moved, in the order the diff reported
/// them. The four outcomes are checked in [`Resolution`]'s own order.
pub fn plan_verification(
    surfaces: &[Surface],
    base: &str,
    head: &str,
    touched: &[String],
) -> Resolution {
    if touched.is_empty() {
        return Resolution::NothingTouched;
    }
    if surfaces.is_empty() {
        return Resolution::DeclaresNone;
    }

    let mut unclaimed = Vec::new();
    let mut assigned: Vec<(String, Vec<String>)> = surfaces
        .iter()
        .map(|s| (s.name.clone(), Vec::new()))
        .collect();
    for path in touched {
        match claiming_surface(surfaces, path) {
            Some(surface) => {
                if let Some(slot) = assigned.iter_mut().find(|(name, _)| *name == surface.name) {
                    slot.1.push(path.clone());
                }
            }
            None => unclaimed.push(path.clone()),
        }
    }
    if !unclaimed.is_empty() {
        return Resolution::Unclaimed(unclaimed);
    }

    // De-duplication is across the whole run, so the first surface to ask for
    // an expanded string is the one credited with running it.
    let mut ran_by: Vec<(String, String)> = Vec::new();
    let mut plans = Vec::new();
    for surface in surfaces {
        let paths = assigned
            .iter()
            .find(|(name, _)| *name == surface.name)
            .map(|(_, paths)| paths.clone())
            .unwrap_or_default();
        if paths.is_empty() {
            // A surface the range never touched is not in the run at all: it
            // is absent from the report and counted in neither total.
            continue;
        }

        let borrowed = surface.checked_by.iter().filter_map(|lender| {
            surfaces
                .iter()
                .find(|s| s.name == *lender)
                .map(|s| (lender.clone(), s.check.clone()))
        });
        let declared: Vec<(String, Check)> =
            surface
                .check
                .iter()
                .map(|c| (surface.name.clone(), c.clone()))
                .chain(borrowed.flat_map(|(lender, checks)| {
                    checks.into_iter().map(move |c| (lender.clone(), c))
                }))
                .collect();

        let mut commands = Vec::new();
        for (declared_by, command) in declared {
            let expanded = expand(&command.run, base, head, &paths);
            let reads = check_reads(surfaces, &declared_by, &command).to_vec();
            let already_run_for = ran_by
                .iter()
                .find(|(cmd, _)| *cmd == expanded)
                .map(|(_, owner)| owner.clone());
            if already_run_for.is_none() {
                ran_by.push((expanded.clone(), surface.name.clone()));
            }
            commands.push(PlannedCommand {
                command: expanded,
                declared_by,
                already_run_for,
                reads,
                only: command.only.clone(),
                alone: command.alone,
            });
        }

        plans.push(SurfacePlan {
            name: surface.name.clone(),
            paths,
            commands,
            borrowed_from: surface.checked_by.clone(),
        });
    }

    Resolution::Planned(plans)
}

// --- the run ---------------------------------------------------------------

/// A verify run's whole result: the range it covered, what it found, and the
/// one line that says so.
#[derive(Debug, Clone, Serialize)]
pub struct VerifyReport {
    /// The range's base sha, full.
    pub base: String,
    /// The range's head sha, full.
    pub head: String,
    /// What the resolution came to, as a word: `verified`, `red`,
    /// `timed-out`, `unclaimed`, `declares-none`, or `nothing-in-range`.
    pub verdict: String,
    /// The paths no surface claimed. Empty unless the verdict is `unclaimed`.
    pub unclaimed: Vec<String>,
    /// The surfaces the range touched, with each command's outcome.
    pub surfaces: Vec<SurfaceResult>,
    /// How many surfaces ran at least one command.
    pub checked: usize,
    /// How many surfaces claimed their paths and declared nothing to run.
    pub claimed_unchecked: usize,
    /// How many surfaces ran nothing because every one of their checks was
    /// already green on record over the same input bytes. Counted apart from
    /// `checked`, so a receipt never passes a skip off as a run.
    pub relied: usize,
    /// How many checks were carried on the record inside surfaces that ran
    /// at least one other check — the per-check carries `relied` does not
    /// already count.
    pub carried: usize,
    /// Why the record could not be read or written, when it could not. The
    /// verify then ran every check and recorded what it could; this says so
    /// rather than failing a verify over its memo.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub record_note: Option<String>,
    /// On a red verify, each failing test its checks recorded and what the
    /// records hold of it on the arc's base branch. Advice beside the red: it
    /// turns nothing green and leaves no check out. Empty on any other
    /// verdict, and when neither ledger recorded a failure.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub reds: Vec<tugtool_core::red_history::RedTest>,
    /// The arc's base branch the `reds` were read against.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_branch: Option<String>,
    /// The closing `TUG-VERIFY-RECEIPT:` line, verbatim, so the text output
    /// and the JSON cannot say different things.
    pub receipt: String,
}

impl VerifyReport {
    /// The process exit status: 0 verified / declared-none / nothing in
    /// range, 1 a red check or a run its deadline stopped, 2 an unclaimed
    /// path.
    pub fn exit_code(&self) -> u8 {
        match self.verdict.as_str() {
            "red" | "timed-out" => 1,
            "unclaimed" => 2,
            _ => 0,
        }
    }
}

/// One surface's outcome.
#[derive(Debug, Clone, Serialize)]
pub struct SurfaceResult {
    pub name: String,
    pub paths: Vec<String>,
    pub commands: Vec<CommandResult>,
    pub borrowed_from: Vec<String>,
    /// True when a command in this surface exited non-zero.
    pub red: bool,
    /// True when the surface ran nothing because every check, own and
    /// borrowed, had a green row on record over the same command and the same
    /// input bytes. Its commands read `recorded`, each naming the row.
    pub relied_on_record: bool,
    /// The tests its checks' children passed, summed over the checks whose
    /// child recorded; `None` when none did.
    pub passed: Option<u64>,
    /// The tests its checks' children ran, summed the same way.
    pub total: Option<u64>,
    /// The first red check's first failure, when its child recorded one.
    pub title: Option<String>,
    pub message: Option<String>,
}

/// One command's outcome.
#[derive(Debug, Clone, Default, Serialize)]
pub struct CommandResult {
    /// The command as declared and as the record compares it: expanded, but
    /// for `{moved}`, which only the run fills in.
    pub command: String,
    /// The surface whose `check` list declared it.
    pub declared_by: String,
    /// `ran`, `already-run`, `stopped` — a check still running when another
    /// went red, which was killed, or one not yet started then, which never
    /// ran — `not-reached`, any check after a deadline passed, `timed-out`,
    /// a check that was still running at the run's deadline and was killed,
    /// or `not-started`, the check the deadline had already passed before,
    /// which ran nothing — or `recorded`, a check carried on the record
    /// because nothing it reads moved, which carries the record's exit.
    pub status: String,
    /// The process exit code, when it ran.
    pub exit_code: Option<i32>,
    /// The surface credited with having already run this exact string.
    pub already_run_for: Option<String>,
    /// What the record keyed to the call says the child did: tests passed of
    /// total, and the first failure's title and message. `None` throughout
    /// when the child recorded nothing — a command no runner wrapped.
    pub passed: Option<u64>,
    pub total: Option<u64>,
    pub title: Option<String>,
    pub message: Option<String>,
    /// The real green run a carried check rests on: when it ran, at which
    /// head, and how long it took.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub relied_on: Option<ReliedOn>,
    /// The head `moved` is counted from: the check's newest red when that red
    /// named the files it failed (see `reds`), else its last green row;
    /// `None` when the check had neither to diff from.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub since_head: Option<String>,
    /// How many paths in the whole tree moved since `since_head`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub moved: Option<usize>,
    /// The moved paths this check reads — the ones that reached it, and the
    /// paths `{moved}` named when it ran. Empty on a carry: that is the carry's
    /// justification.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub reaching: Vec<String>,
    /// The files the check's newest run failed, when `moved` is counted from
    /// that red: they run again beside `reaching`, whatever moved.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub reds: Vec<String>,
}

impl CommandResult {
    /// A result that ran nothing and recorded nothing.
    fn idle(planned: PlannedCommand, status: &str) -> Self {
        Self {
            command: planned.command,
            declared_by: planned.declared_by,
            status: status.to_string(),
            already_run_for: planned.already_run_for,
            ..Self::default()
        }
    }
}

/// The recorded check a skipped one relied on.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ReliedOn {
    /// When the green run was recorded, in seconds since the epoch.
    pub recorded_at: i64,
    /// The head the green run was recorded at.
    pub head: String,
    /// How long the green run took.
    pub wall_secs: f64,
}

/// A check's verdict as its wrapped child recorded it: tests passed of total,
/// and the first red's title and message. The caller's `verdict` reads one
/// after each check exits — from the record keyed to the call, which this
/// crate does not open — and `None` says nothing was recorded.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ChildVerdict {
    pub passed: Option<u64>,
    pub total: Option<u64>,
    pub title: Option<String>,
    pub message: Option<String>,
}

/// What a caller puts around a verify's checks. `wrap` rewrites each check
/// before it runs; `verdict` is asked, after it exits, what its child
/// recorded; `watch` is told each surface as it starts and lands. This crate
/// knows no runner table and opens no record, so all three are the caller's,
/// and [`verify_in`] supplies the ones that do nothing.
pub struct VerifyHooks<'a> {
    pub wrap: &'a dyn Fn(&str) -> String,
    pub verdict: &'a mut dyn FnMut(&str) -> Option<ChildVerdict>,
    pub watch: &'a mut dyn FnMut(VerifyEvent<'_>),
    /// The record a verify may rely on and writes each check into; `None`
    /// runs every check and records nothing.
    pub memo: Option<&'a VerifyMemo>,
}

/// Where a verify keeps its record of checks, and whether it may rely on it.
///
/// Each check is decided on its own, from its own history in this worktree.
/// It is carried, and runs nothing, only when its newest row is green, the
/// real run that green rests on is within [`test_ledger::CHECK_REUSE_SECS`],
/// git can diff that row's head against the tree being verified, none of the
/// paths that moved since falls under what the check reads (its own `reads`
/// and `only`, else its declarer's `inputs`; a moved `.tugtool/config.toml`
/// reaches every check), and the content key over what it reads is the key
/// the row recorded. Everything else runs: no row, a red newest row, a
/// changed command, an undiffable head. A carried check is recorded as
/// carried, naming the run it rests on, so the chain always ends at a run. A
/// check that runs is keyed before and after, and is recorded only when the
/// two keys agree, so a check that rewrote its own inputs never vouches for
/// bytes it did not read.
#[derive(Debug, Clone)]
pub struct VerifyMemo {
    /// The test results ledger.
    pub ledger: PathBuf,
    /// Run every check whatever the record says — `--fresh`. What runs is
    /// still recorded.
    pub fresh: bool,
    /// The Bash call the verify runs under, written beside each check.
    pub tool_use_id: Option<String>,
}

/// One verify's use of the record: the open ledger and what it needs to key,
/// read and write a check.
struct MemoRun<'a> {
    worktree: &'a Path,
    conn: rusqlite::Connection,
    head: String,
    fresh: bool,
    tool_use_id: Option<String>,
    note: Option<String>,
    /// The paths moved since each head a check's last green ran at, by head;
    /// `None` for a head git could not diff against.
    moved: HashMap<String, Option<Vec<String>>>,
}

impl MemoRun<'_> {
    fn now() -> i64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0)
    }

    /// The key over what a check reads — `reads` filtered by `only` — or
    /// `None`, a miss that also records nothing, when it cannot be computed.
    fn key(&mut self, reads: &[String], only: &[String]) -> Option<String> {
        match crate::input_key::input_key_only(self.worktree, reads, only) {
            Ok(key) => Some(key),
            Err(e) => {
                self.note
                    .get_or_insert_with(|| format!("the input key could not be computed: {e}"));
                None
            }
        }
    }

    /// What this worktree's record holds of `command`; nothing when it
    /// cannot be read, which runs the check.
    fn history(&mut self, command: &str) -> CheckHistory {
        match test_ledger::check_history(&self.conn, self.worktree, command, Self::now()) {
            Ok(found) => found,
            Err(e) => {
                self.note
                    .get_or_insert_with(|| format!("the record could not be read: {e}"));
                CheckHistory::default()
            }
        }
    }

    /// The paths moved since `head`, once per head.
    fn moved_since(&mut self, head: &str) -> Option<Vec<String>> {
        if let Some(found) = self.moved.get(head) {
            return found.clone();
        }
        let found = moved_paths(self.worktree, head).ok();
        self.moved.insert(head.to_string(), found.clone());
        found
    }

    /// The files `red` failed, as paths in its head's tree, or `None` when
    /// any of them cannot be named — see
    /// [`test_ledger::failing_files_of_check`], and [`resolve_in`] for how a
    /// runner's file name becomes a path.
    fn reds_of(&mut self, red: &RecordedCheck) -> Option<Vec<String>> {
        let files = match test_ledger::failing_files_of_check(&self.conn, red) {
            Ok(found) => found?,
            Err(e) => {
                self.note
                    .get_or_insert_with(|| format!("the record could not be read: {e}"));
                return None;
            }
        };
        let tree = tugchanges_core::git::read_paths(
            self.worktree,
            &["ls-tree", "-r", "--name-only", &red.head_sha],
        )
        .ok()?;
        files.iter().map(|f| resolve_in(&tree, f)).collect()
    }

    fn record(&mut self, command: &str, key: String, ended: Ended) {
        let (exit_code, status, secs, rests_on) = match ended {
            Ended::Ran {
                exit_code,
                status,
                secs,
            } => (Some(exit_code), status, secs, None),
            Ended::Carried { rests_on } => (Some(0), check_status::CARRIED, 0.0, Some(rests_on)),
        };
        let check = CheckRun {
            recorded_at: Self::now(),
            run_root: self.worktree.to_string_lossy().into_owned(),
            head_sha: self.head.clone(),
            command: command.to_string(),
            input_key: key,
            exit_code,
            status: status.to_string(),
            wall_secs: secs,
            tool_use_id: self.tool_use_id.clone(),
            rests_on,
        };
        if let Err(e) = test_ledger::record_check(&mut self.conn, &check) {
            self.note
                .get_or_insert_with(|| format!("a check could not be recorded: {e}"));
        }
    }
}

/// How a recorded check ended: run, with its exit and status, or carried on
/// the real run `rests_on`.
enum Ended {
    Ran {
        exit_code: i64,
        status: &'static str,
        secs: f64,
    },
    Carried {
        rests_on: i64,
    },
}

/// Every path whose bytes in the worktree differ from `head`'s tree: tracked
/// changes, committed or not, additions and deletions alike, and files git
/// neither tracks nor ignores. Renames count as a deletion and an addition.
/// An error when `head` is not a commit git can find.
fn moved_paths(worktree: &Path, head: &str) -> Result<Vec<String>, ArcError> {
    crate::ops::git_stdout(
        worktree,
        &[
            "rev-parse",
            "--verify",
            "--quiet",
            &format!("{head}^{{commit}}"),
        ],
    )?;
    // Both listings come through tugchanges-core's `-z` door, so a path is
    // the bytes git holds and never a quoted spelling of them.
    let read = |args: &[&str]| {
        tugchanges_core::git::read_paths(worktree, args)
            .map_err(|e| ArcError::git("git could not list the moved paths", args, e.to_string()))
    };
    let tracked = read(&["diff", "--name-only", "--no-renames", head, "--"])?;
    let untracked = read(&["ls-files", "--others", "--exclude-standard"])?;
    let mut seen = HashSet::new();
    Ok(tracked
        .into_iter()
        .chain(untracked)
        .filter(|p| seen.insert(p.clone()))
        .collect())
}

/// A runner's name for a file, as a path in `tree`: the path itself, or else
/// the one path that ends in it, since a runner names its files from its own
/// directory (`at0939-….test.ts` for `tests/app-test/at0939-….test.ts`).
/// `None` when no path, or more than one, ends in it.
fn resolve_in(tree: &[String], file: &str) -> Option<String> {
    if tree.iter().any(|p| p == file) {
        return Some(file.to_string());
    }
    let suffix = format!("/{}", file.trim_start_matches("./"));
    let mut ends = tree.iter().filter(|p| p.ends_with(&suffix));
    match (ends.next(), ends.next()) {
        (Some(only), None) => Some(only.clone()),
        _ => None,
    }
}

/// The project config: a change to it reaches every check, because it can
/// change what any check is.
const CONFIG_PATH: &str = ".tugtool/config.toml";

/// Whether a moved path reaches a check: it is the project config, or it
/// falls under the check's reads (the whole tree when it has none) and its
/// file name passes the check's `only`.
fn reaches(planned: &PlannedCommand, path: &str) -> bool {
    if path == CONFIG_PATH {
        return true;
    }
    (planned.reads.is_empty() || planned.reads.iter().any(|read| claims(read, path)))
        && file_name_filter_admits(&planned.only, path)
}

/// Fill `{moved}` with `paths`, shell-quoted.
fn expand_moved(command: &str, paths: &[String]) -> String {
    if !command.contains("{moved}") {
        return command.to_string();
    }
    let quoted = paths
        .iter()
        .map(|p| shell_quote(p))
        .collect::<Vec<_>>()
        .join(" ");
    command.replace("{moved}", &quoted)
}

/// What the record says of one check, as its surface starts: whether it is
/// carried, and on what; the moved paths that reach it; and the head they
/// were counted from, with the files a red there failed.
struct Standing {
    carry: Option<GreenCheck>,
    since_head: Option<String>,
    moved: Option<usize>,
    reaching: Option<Vec<String>>,
    reds: Vec<String>,
}

impl Standing {
    const NONE: Standing = Standing {
        carry: None,
        since_head: None,
        moved: None,
        reaching: None,
        reds: Vec::new(),
    };
}

/// Decide one check against its history: carry it only on the justification
/// [`VerifyMemo`] states, and otherwise say what reached it.
///
/// A check that selects its own work (`{moved}`) and whose newest run was a
/// red that named the files it failed is counted from that red instead: every
/// file it ran and passed was green over the bytes it ran on, so what can
/// have changed since is what moved since, and what is still owed is the
/// files it failed. Counting from the last green, or from nothing, would run
/// again everything the red already passed.
fn standing(m: &mut MemoRun<'_>, planned: &PlannedCommand, key: Option<&str>) -> Standing {
    let history = m.history(&planned.command);
    let newest_is_green = history.newest_is_green();
    if !m.fresh
        && !newest_is_green
        && planned.command.contains("{moved}")
        && let Some(red) = history.newest.as_ref()
        && let Some(reds) = m.reds_of(red)
        && let Some(moved) = m.moved_since(&red.head_sha)
    {
        let reaching = moved
            .iter()
            .filter(|p| reaches(planned, p))
            .cloned()
            .collect();
        return Standing {
            carry: None,
            since_head: Some(red.head_sha.clone()),
            moved: Some(moved.len()),
            reaching: Some(reaching),
            reds,
        };
    }
    let Some(green) = history.last_green else {
        return Standing::NONE;
    };
    let Some(moved) = m.moved_since(&green.row.head_sha) else {
        return Standing::NONE;
    };
    let reaching: Vec<String> = moved
        .iter()
        .filter(|p| reaches(planned, p))
        .cloned()
        .collect();
    let carries = !m.fresh
        && newest_is_green
        && reaching.is_empty()
        && key.is_some_and(|k| k == green.row.input_key);
    Standing {
        since_head: Some(green.row.head_sha.clone()),
        moved: Some(moved.len()),
        reaching: Some(reaching),
        carry: carries.then_some(green),
        reds: Vec::new(),
    }
}

/// What a verify run tells whoever watches it, as it goes: the surfaces it
/// will run, then each one as it starts and as it lands. A watcher sees the
/// run's progress and changes nothing in it.
#[derive(Debug, Clone, Copy)]
pub enum VerifyEvent<'a> {
    /// The surfaces the run will check, in order, each with the number of
    /// checks it carries.
    Planned(&'a [(String, usize)]),
    /// A surface's checks begin.
    Started(&'a str),
    /// A surface has landed.
    Finished(&'a SurfaceResult),
}

/// The variable a verify sets on each check it starts: the name of the
/// surface the check runs for. A report the check posts carries it, so the
/// block nests the check's run under that surface's row however many surfaces
/// are running at once.
pub const REPORT_UNDER_ENV: &str = "TUG_REPORT_UNDER";

/// How long a check stopped by another check's red has to exit after its
/// process group is sent `SIGTERM`, before the group is killed.
const STOP_GRACE: Duration = Duration::from_secs(3);

/// Run a surface plan and report what happened. Each command is passed
/// through `wrap` before it runs — the caller's chance to put a reporting
/// wrapper in front of a runner it recognises — and is recorded as declared,
/// so the report reads the config's own words. After each command exits,
/// `verdict` is asked what its child recorded, and the answer rides the
/// command's result and, summed, its surface's.
///
/// Every check of every surface starts at once, each in a process group of
/// its own and each told its surface in [`REPORT_UNDER_ENV`]. A check declared
/// `alone` waits until all of those have ended and then runs by itself, the
/// `alone` checks one at a time in plan order. Each check's output is held in
/// a file of its own and printed whole when it ends, so checks running side
/// by side never interleave their lines.
///
/// The first red ends the run, in every surface: each check still running is
/// stopped — `SIGTERM` to its group, then `SIGKILL` after [`STOP_GRACE`] — and
/// every check not yet started is never started, and both read `stopped`. A
/// verify is red at its first red, so nothing is kept waiting behind it.
///
/// A `deadline` ends the whole run: a check still running when it passes is
/// killed and reads `timed-out`, a check the deadline had already passed
/// before it could start reads `not-started`, and every check after either is
/// `not-reached`.
///
/// With a `memo`, each check is decided on its own before anything starts, by
/// the rule [`VerifyMemo`] states: a carried check reads `recorded` and is
/// recorded as carried; any other runs, seeing its key in
/// [`test_ledger::CHECK_INPUT_KEY_ENV`], and is recorded once it ends, when
/// its key after is the key it started from. A stopped check is recorded not
/// at all. A surface whose every check was carried reads `relied_on_record`.
///
/// `{moved}` runs as the check's reaching paths when it has a green row to
/// count them from and some reached it, and beside them the files its newest
/// red failed when it is counted from that red (see [`standing`]); otherwise —
/// no row to count from, nothing to run for a check that runs for another
/// reason, `--fresh`, or no memo — it is `arc_paths`, the arc's whole path
/// list, so a selection that has never run runs whole.
#[allow(clippy::too_many_arguments)]
fn run_plans(
    worktree: &Path,
    plans: Vec<SurfacePlan>,
    arc_paths: &[String],
    quiet: bool,
    deadline: Option<Instant>,
    wrap: &dyn Fn(&str) -> String,
    verdict: &mut dyn FnMut(&str) -> Option<ChildVerdict>,
    watch: &mut dyn FnMut(VerifyEvent<'_>),
    mut memo: Option<&mut MemoRun<'_>>,
) -> Vec<SurfaceResult> {
    let planned: Vec<(String, usize)> = plans
        .iter()
        .map(|plan| (plan.name.clone(), plan.commands.len()))
        .collect();
    watch(VerifyEvent::Planned(&planned));

    // Decide every check before any starts: carried, already run under the
    // same string, or a job to run.
    let mut board = Board::default();
    let mut jobs: Vec<Option<Job>> = Vec::new();
    // The strings this verify will run, so a repeat is skipped only behind a
    // real run of the same string and never behind a carry.
    let mut scheduled: HashSet<String> = HashSet::new();
    for plan in plans {
        let surface = board.open.len();
        // Each check's key, over what that check reads; one computation per
        // distinct declaration of reads.
        let keys: Vec<Option<String>> = match memo.as_deref_mut() {
            Some(m) => {
                let mut by_reads: HashMap<(Vec<String>, Vec<String>), Option<String>> =
                    HashMap::new();
                plan.commands
                    .iter()
                    .map(|c| {
                        by_reads
                            .entry((c.reads.clone(), c.only.clone()))
                            .or_insert_with(|| m.key(&c.reads, &c.only))
                            .clone()
                    })
                    .collect()
            }
            None => vec![None; plan.commands.len()],
        };
        let standings: Vec<Standing> = match memo.as_deref_mut() {
            Some(m) => plan
                .commands
                .iter()
                .zip(&keys)
                .map(|(c, key)| standing(m, c, key.as_deref()))
                .collect(),
            None => plan.commands.iter().map(|_| Standing::NONE).collect(),
        };
        let relied_on_record =
            !plan.commands.is_empty() && standings.iter().all(|s| s.carry.is_some());

        let mut results = Vec::new();
        let mut owed = 0;
        for (position, ((planned, key), standing)) in plan
            .commands
            .into_iter()
            .zip(keys)
            .zip(standings)
            .enumerate()
        {
            let Standing {
                carry,
                since_head,
                moved,
                reaching,
                reds,
            } = standing;
            if let Some(green) = carry {
                if let (Some(m), Some(key)) = (memo.as_deref_mut(), key) {
                    m.record(
                        &planned.command,
                        key,
                        Ended::Carried {
                            rests_on: green.run.id,
                        },
                    );
                }
                results.push(Some(CommandResult {
                    status: "recorded".to_string(),
                    exit_code: Some(0),
                    relied_on: Some(ReliedOn {
                        recorded_at: green.run.recorded_at,
                        head: green.run.head_sha,
                        wall_secs: green.run.wall_secs,
                    }),
                    since_head,
                    moved,
                    ..CommandResult::idle(planned, "recorded")
                }));
                continue;
            }
            let reaching = reaching.unwrap_or_default();
            let owed_paths: Vec<String> = reaching
                .iter()
                .chain(reds.iter().filter(|r| !reaching.contains(r)))
                .cloned()
                .collect();
            let run_moved: &[String] =
                if owed_paths.is_empty() || memo.as_ref().is_none_or(|m| m.fresh) {
                    arc_paths
                } else {
                    &owed_paths
                };
            let run_string = expand_moved(&planned.command, run_moved);
            // An earlier surface that runs this very string covers it; one
            // that only carried it covers nothing.
            if planned.already_run_for.is_some() && scheduled.contains(&run_string) {
                results.push(Some(CommandResult::idle(planned, "already-run")));
                continue;
            }
            scheduled.insert(run_string.clone());
            results.push(None);
            owed += 1;
            jobs.push(Some(Job {
                surface,
                position,
                planned,
                run_string,
                key,
                since_head,
                moved,
                reaching,
                reds,
            }));
        }
        board.open.push(OpenSurface {
            name: plan.name,
            paths: plan.paths,
            borrowed_from: plan.borrowed_from,
            relied_on_record,
            results,
            owed,
            started: false,
        });
        board.landed.push(None);
    }
    for surface in 0..board.open.len() {
        if board.open[surface].owed == 0 {
            board.land(surface, watch);
        }
    }

    let (alone, together): (Vec<usize>, Vec<usize>) =
        (0..jobs.len()).partition(|&j| jobs[j].as_ref().is_some_and(|job| job.planned.alone));
    let batches = std::iter::once(together).chain(alone.into_iter().map(|j| vec![j]));
    let (tx, rx) = std::sync::mpsc::channel::<(usize, i32)>();
    let mut red = false;
    let mut expired = false;
    for batch in batches {
        let mut live: Vec<Live> = Vec::new();
        for j in batch {
            let Some(job) = jobs[j].take() else {
                continue;
            };
            let unstarted = if red {
                Some("stopped")
            } else if expired {
                Some("not-reached")
            } else if deadline.is_some_and(|d| Instant::now() >= d) {
                expired = true;
                Some("not-started")
            } else {
                None
            };
            if let Some(status) = unstarted {
                let (surface, position) = (job.surface, job.position);
                let result = CommandResult {
                    since_head: job.since_head,
                    moved: job.moved,
                    reaching: job.reaching,
                    reds: job.reds,
                    ..CommandResult::idle(job.planned, status)
                };
                board.settle(surface, position, result, watch);
                continue;
            }

            let surface_name = board.open[job.surface].name.clone();
            let mut cmd = Command::new("sh");
            cmd.arg("-c")
                .arg(wrap(&job.run_string))
                .current_dir(worktree)
                .env(REPORT_UNDER_ENV, &surface_name)
                .stdin(Stdio::null());
            // A check this verify did not key carries no key: one inherited
            // from an outer verify (this verify running inside its checks)
            // names bytes this check was never keyed over.
            match &job.key {
                Some(key) => cmd.env(test_ledger::CHECK_INPUT_KEY_ENV, key),
                None => cmd.env_remove(test_ledger::CHECK_INPUT_KEY_ENV),
            };
            let output = if quiet {
                cmd.stdout(Stdio::null()).stderr(Stdio::null());
                None
            } else {
                held_output(&mut cmd)
            };
            std::os::unix::process::CommandExt::process_group(&mut cmd, 0);
            board.start(job.surface, watch);
            let clock = Instant::now();
            match cmd.spawn() {
                Ok(mut child) => {
                    let group = child.id() as libc::pid_t;
                    let tx = tx.clone();
                    std::thread::spawn(move || {
                        let code = match child.wait() {
                            Ok(s) => s.code().unwrap_or(-1),
                            Err(_) => -1,
                        };
                        let _ = tx.send((j, code));
                    });
                    live.push(Live {
                        index: j,
                        job,
                        group,
                        clock,
                        output,
                        signalled: None,
                    });
                }
                Err(_) => {
                    red = true;
                    let (surface, position) = (job.surface, job.position);
                    let result =
                        finish_run(job, -1, CheckEnd::Exited, 0.0, None, &mut memo, verdict);
                    board.settle(surface, position, result, watch);
                }
            }
        }

        // A check that could not even start is a red like any other.
        let mut kill_at: Option<Instant> = None;
        if red {
            kill_at = stop_all(&mut live);
        }
        while !live.is_empty() {
            let wake = [deadline.filter(|_| !expired), kill_at]
                .into_iter()
                .flatten()
                .min();
            let got = match wake {
                Some(at) => rx.recv_timeout(at.saturating_duration_since(Instant::now())),
                None => rx
                    .recv()
                    .map_err(|_| std::sync::mpsc::RecvTimeoutError::Disconnected),
            };
            match got {
                Ok((j, code)) => {
                    let Some(at) = live.iter().position(|l| l.index == j) else {
                        continue;
                    };
                    let done = live.swap_remove(at);
                    let secs = done.clock.elapsed().as_secs_f64();
                    // A check stopped after it had already passed is a pass:
                    // its exit 0 is the run's own, not the signal's.
                    let ended = match done.signalled {
                        Some(CheckEnd::Stopped) if code == 0 => CheckEnd::Exited,
                        signalled => signalled.unwrap_or(CheckEnd::Exited),
                    };
                    if ended == CheckEnd::Exited && code != 0 && !red {
                        red = true;
                        kill_at = stop_all(&mut live);
                    }
                    let (surface, position) = (done.job.surface, done.job.position);
                    let result =
                        finish_run(done.job, code, ended, secs, done.output, &mut memo, verdict);
                    board.settle(surface, position, result, watch);
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                    let now = Instant::now();
                    if !expired && deadline.is_some_and(|d| now >= d) {
                        expired = true;
                        for l in live.iter_mut() {
                            signal_group(l.group, libc::SIGKILL);
                            l.signalled.get_or_insert(CheckEnd::Killed);
                        }
                    }
                    if kill_at.is_some_and(|at| now >= at) {
                        kill_at = None;
                        for l in &live {
                            signal_group(l.group, libc::SIGKILL);
                        }
                    }
                }
                // Unreachable while this loop holds `tx`.
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
    }
    board
        .landed
        .into_iter()
        .map(|r| r.expect("every surface lands once all its checks settle"))
        .collect()
}

/// One check this verify will start, with what its result will carry.
struct Job {
    surface: usize,
    position: usize,
    planned: PlannedCommand,
    run_string: String,
    key: Option<String>,
    since_head: Option<String>,
    moved: Option<usize>,
    reaching: Vec<String>,
    reds: Vec<String>,
}

/// A check while it runs.
struct Live {
    /// The job's index, which the waiting thread reports it by.
    index: usize,
    job: Job,
    group: libc::pid_t,
    clock: Instant,
    output: Option<std::fs::File>,
    /// Why the check was signalled, once it has been.
    signalled: Option<CheckEnd>,
}

/// A surface while its checks are out: its results by position, and how
/// many are still owed.
struct OpenSurface {
    name: String,
    paths: Vec<String>,
    borrowed_from: Vec<String>,
    relied_on_record: bool,
    results: Vec<Option<CommandResult>>,
    owed: usize,
    started: bool,
}

/// Every surface of a run, open and landed, in plan order.
#[derive(Default)]
struct Board {
    open: Vec<OpenSurface>,
    landed: Vec<Option<SurfaceResult>>,
}

impl Board {
    /// Say a surface has started, once.
    fn start(&mut self, surface: usize, watch: &mut dyn FnMut(VerifyEvent<'_>)) {
        let open = &mut self.open[surface];
        if !open.started {
            open.started = true;
            watch(VerifyEvent::Started(&open.name));
        }
    }

    /// Put one check's result in its place, and land its surface when that
    /// was the last one owed.
    fn settle(
        &mut self,
        surface: usize,
        position: usize,
        result: CommandResult,
        watch: &mut dyn FnMut(VerifyEvent<'_>),
    ) {
        let open = &mut self.open[surface];
        open.results[position] = Some(result);
        open.owed -= 1;
        if open.owed == 0 {
            self.land(surface, watch);
        }
    }

    /// Sum a surface whose every check has settled, and tell the watcher.
    fn land(&mut self, surface: usize, watch: &mut dyn FnMut(VerifyEvent<'_>)) {
        self.start(surface, watch);
        let open = &mut self.open[surface];
        let commands: Vec<CommandResult> = open
            .results
            .drain(..)
            .map(|r| r.expect("a landing surface owes nothing"))
            .collect();
        let red = commands.iter().any(|c| {
            c.status == "timed-out" || (c.status == "ran" && c.exit_code.is_some_and(|x| x != 0))
        });
        let recorded = commands.iter().filter(|c| c.total.is_some());
        let total = recorded.clone().map(|c| c.total.unwrap_or(0)).sum::<u64>();
        let passed = recorded.clone().map(|c| c.passed.unwrap_or(0)).sum::<u64>();
        let any_recorded = recorded.count() > 0;
        let first_red = commands
            .iter()
            .find(|c| c.exit_code.is_some_and(|code| code != 0));
        let result = SurfaceResult {
            name: open.name.clone(),
            paths: std::mem::take(&mut open.paths),
            passed: any_recorded.then_some(passed),
            total: any_recorded.then_some(total),
            title: first_red.and_then(|c| c.title.clone()),
            message: first_red.and_then(|c| c.message.clone()),
            commands,
            borrowed_from: std::mem::take(&mut open.borrowed_from),
            red,
            relied_on_record: open.relied_on_record,
        };
        watch(VerifyEvent::Finished(&result));
        self.landed[surface] = Some(result);
    }
}

/// A check's result once it has ended: print what it said, record it, and
/// ask what its child recorded. A stopped check says nothing, records
/// nothing and is asked nothing: it was cut short over another's red.
fn finish_run(
    job: Job,
    exit_code: i32,
    ended: CheckEnd,
    secs: f64,
    output: Option<std::fs::File>,
    memo: &mut Option<&mut MemoRun<'_>>,
    verdict: &mut dyn FnMut(&str) -> Option<ChildVerdict>,
) -> CommandResult {
    let stopped = ended == CheckEnd::Stopped;
    if let (Some(mut file), false) = (output, stopped) {
        use std::io::{Seek, Write};
        if file.seek(std::io::SeekFrom::Start(0)).is_ok() {
            let mut out = std::io::stdout().lock();
            let _ = std::io::copy(&mut file, &mut out);
            let _ = out.flush();
        }
    }
    if let (Some(m), Some(before), false) = (memo.as_deref_mut(), job.key.as_ref(), stopped) {
        // A check that moved its own inputs vouches for nothing.
        if m.key(&job.planned.reads, &job.planned.only).as_deref() == Some(before.as_str()) {
            let status = match ended {
                CheckEnd::Killed => check_status::TIMED_OUT,
                _ if exit_code == 0 => check_status::PASS,
                _ => check_status::FAIL,
            };
            m.record(
                &job.planned.command,
                before.clone(),
                Ended::Ran {
                    exit_code: i64::from(exit_code),
                    status,
                    secs,
                },
            );
        }
    }
    let child = if stopped {
        ChildVerdict::default()
    } else {
        verdict(&job.run_string).unwrap_or_default()
    };
    let status = match ended {
        CheckEnd::Exited => "ran",
        CheckEnd::Killed => "timed-out",
        CheckEnd::Stopped => "stopped",
    };
    CommandResult {
        exit_code: (!stopped).then_some(exit_code),
        already_run_for: None,
        passed: child.passed,
        total: child.total,
        title: child.title,
        message: child.message,
        since_head: job.since_head,
        moved: job.moved,
        reaching: job.reaching,
        reds: job.reds,
        ..CommandResult::idle(job.planned, status)
    }
}

/// Stop every running check not already signalled — `SIGTERM` to its group —
/// and answer when the ones still running after [`STOP_GRACE`] are killed.
fn stop_all(live: &mut [Live]) -> Option<Instant> {
    for l in live.iter_mut().filter(|l| l.signalled.is_none()) {
        signal_group(l.group, libc::SIGTERM);
        l.signalled = Some(CheckEnd::Stopped);
    }
    (!live.is_empty()).then(|| Instant::now() + STOP_GRACE)
}

/// Send `cmd`'s output, both streams in the order written, to a file of its
/// own, and answer that file; `None` leaves the streams inherited.
fn held_output(cmd: &mut Command) -> Option<std::fs::File> {
    let file = tempfile::tempfile().ok()?;
    let out = file.try_clone().ok()?;
    let err = file.try_clone().ok()?;
    cmd.stdout(out).stderr(err);
    Some(file)
}

/// Signal a check's whole process group: `sh -c` and everything the check
/// started.
fn signal_group(group: libc::pid_t, signal: libc::c_int) {
    // SAFETY: `killpg` takes plain integers and touches no memory of ours; the
    // group is the one `process_group(0)` made for a check whose exit this
    // run has not yet received.
    unsafe { libc::killpg(group, signal) };
}

/// How a check that started ended: on its own, killed at the deadline, or
/// stopped because another check went red.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CheckEnd {
    Exited,
    Killed,
    Stopped,
}

/// The paths a range moved, in the order git reported them, with a rename
/// reported at its destination.
fn touched_paths(repo: &Path, base: &str, head: &str) -> Result<Vec<String>, ArcError> {
    let range = format!("{base}..{head}");
    // `-c core.quotepath=false` used to sit here: a local discovery that
    // un-quotes a non-ASCII name and leaves a `"`, a `\`, a tab and a newline
    // quoted. The [B01] door supersedes it — `-z` is total where that was
    // partial — so the flag is gone rather than kept beside it.
    let args = ["diff", "--name-status", "-M", &range];
    let records = tugchanges_core::listing(repo, &args).map_err(|e| {
        ArcError::git(
            format!("git diff --name-status {range} failed"),
            &args,
            e.to_string(),
        )
    })?;
    Ok(crate::ops::name_status_paths(&records))
}

/// Verify the fit of an arc: resolve the range it would land, check every
/// surface it touched, and report. Each check runs as declared, unwrapped.
///
/// The range is derived live rather than remembered — `merge-base(base,
/// branch)..branch` is an arc's own contribution, which is what a join lands
/// and therefore what the fit is about. It is answerable for an arc that has
/// never been replayed, which a recorded range could not be.
pub fn verify_in(
    paths: &Paths,
    repo_root: &Path,
    name: &str,
    base_override: Option<&str>,
    head_override: Option<&str>,
) -> Result<VerifyReport, ArcError> {
    verify_run(
        paths,
        repo_root,
        name,
        base_override,
        head_override,
        VerifyHooks {
            wrap: &|command| command.to_string(),
            verdict: &mut |_| None,
            watch: &mut |_| {},
            memo: None,
        },
        None,
    )
}

/// [`verify_watched`] over the arc's own range, with a horizon: a check still
/// running at `deadline` is killed, nothing after it runs, and the report's
/// verdict is `timed-out`. This is the verify the base-motion engine's re-audit
/// runs, for which a wedged check would otherwise be a wait with no end; the
/// caller's [`VerifyHooks`] wrap its checks, read what their children
/// recorded, and watch each surface as it goes, exactly as they do for
/// [`verify_watched`].
pub fn verify_by(
    paths: &Paths,
    repo_root: &Path,
    name: &str,
    deadline: Instant,
    hooks: VerifyHooks<'_>,
) -> Result<VerifyReport, ArcError> {
    verify_run(paths, repo_root, name, None, None, hooks, Some(deadline))
}

/// [`verify_in`] with the caller's [`VerifyHooks`]: each check passes through
/// `wrap` before it runs, `verdict` is asked what its child recorded once it
/// exits, and `watch` is told each surface as it starts and lands, so a
/// caller can put its own reporting wrapper in front of the runners it knows,
/// read the record those runners write, and show the run while it is still
/// running. A check is recorded as the config declared it whatever `wrap`
/// ran.
pub fn verify_watched(
    paths: &Paths,
    repo_root: &Path,
    name: &str,
    base_override: Option<&str>,
    head_override: Option<&str>,
    hooks: VerifyHooks<'_>,
) -> Result<VerifyReport, ArcError> {
    verify_run(
        paths,
        repo_root,
        name,
        base_override,
        head_override,
        hooks,
        None,
    )
}

/// The one body behind [`verify_in`], [`verify_by`] and [`verify_watched`].
fn verify_run(
    paths: &Paths,
    repo_root: &Path,
    name: &str,
    base_override: Option<&str>,
    head_override: Option<&str>,
    hooks: VerifyHooks<'_>,
    deadline: Option<Instant>,
) -> Result<VerifyReport, ArcError> {
    let repo = crate::ops::main_repo_root(repo_root);
    let branch = crate::ops::branch_name(name);
    // Runs recorded from here on are this verify's; a red one's failures are
    // read back from the ledgers by this bound.
    let since = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    if crate::ops::git_stdout(
        &repo,
        &["rev-parse", "--verify", &format!("{branch}^{{commit}}")],
    )
    .is_err()
    {
        return Err(ArcError::NotFound {
            name: name.to_string(),
        });
    }
    let worktree = crate::ops::worktree_path(&repo, name);
    if !worktree.is_dir() {
        return Err(ArcError::Refused(format!(
            "arc '{name}' has no worktree at {} — checks run from the worktree root",
            worktree.display()
        )));
    }

    let head = match head_override {
        Some(h) => crate::ops::git_stdout(&repo, &["rev-parse", h])?,
        None => crate::ops::git_stdout(&repo, &["rev-parse", &branch])?,
    };
    // The base the fit line records is always the arc's fork at the verified
    // head, whatever range the checks were scoped to. The line is a fact
    // about a tree — this head on this base — which the audit's mark is
    // cross-checked against; a `--base` override narrows which paths ran, not
    // which base the head stands on, so recording the override would write a
    // pair no mark could ever match. The scope rides the line's tail instead.
    let base_branch = crate::ops::arc_base(&repo, name)?;
    let fork = crate::ops::git_stdout(&repo, &["merge-base", &base_branch, &head])?;
    let base = match base_override {
        Some(b) => crate::ops::git_stdout(&repo, &["rev-parse", b])?,
        None => fork.clone(),
    };
    let scope = if base == fork {
        String::new()
    } else {
        format!(" · scoped from {}", short(&base))
    };

    let touched = touched_paths(&repo, &base, &head)?;
    let config =
        Config::load_from_project(&worktree).map_err(|e| ArcError::Refused(e.to_string()))?;
    let surfaces = config.tugtool.arc.surfaces;

    let resolution = plan_verification(&surfaces, &base, &head, &touched);
    Ok(match resolution {
        Resolution::NothingTouched => VerifyReport {
            receipt: format!(
                "TUG-VERIFY-RECEIPT: nothing in range {}..{}",
                short(&base),
                short(&head)
            ),
            base,
            head,
            verdict: "nothing-in-range".to_string(),
            unclaimed: Vec::new(),
            surfaces: Vec::new(),
            checked: 0,
            claimed_unchecked: 0,
            relied: 0,
            carried: 0,
            record_note: None,
            reds: Vec::new(),
            base_branch: None,
        },
        Resolution::DeclaresNone => VerifyReport {
            base,
            head,
            verdict: "declares-none".to_string(),
            unclaimed: Vec::new(),
            surfaces: Vec::new(),
            checked: 0,
            claimed_unchecked: 0,
            relied: 0,
            carried: 0,
            record_note: None,
            reds: Vec::new(),
            base_branch: None,
            receipt: "TUG-VERIFY-RECEIPT: this project declares no surfaces".to_string(),
        },
        Resolution::Unclaimed(paths) => VerifyReport {
            base,
            head,
            verdict: "unclaimed".to_string(),
            receipt: format!("TUG-VERIFY-RECEIPT: unclaimed {} paths", paths.len()),
            unclaimed: paths,
            surfaces: Vec::new(),
            checked: 0,
            claimed_unchecked: 0,
            relied: 0,
            carried: 0,
            record_note: None,
            reds: Vec::new(),
            base_branch: None,
        },
        Resolution::Planned(plans) => {
            let mut record_note = None;
            let mut memo_run = match hooks.memo {
                Some(memo) => match test_ledger::open_ledger(&memo.ledger) {
                    Ok(conn) => Some(MemoRun {
                        worktree: &worktree,
                        conn,
                        head: head.clone(),
                        fresh: memo.fresh,
                        tool_use_id: memo.tool_use_id.clone(),
                        note: None,
                        moved: HashMap::new(),
                    }),
                    Err(e) => {
                        record_note = Some(format!("the record could not be opened: {e}"));
                        None
                    }
                },
                None => None,
            };
            let results = run_plans(
                &worktree,
                plans,
                &touched,
                false,
                deadline,
                hooks.wrap,
                hooks.verdict,
                hooks.watch,
                memo_run.as_mut(),
            );
            if let Some(note) = memo_run.and_then(|m| m.note) {
                record_note.get_or_insert(note);
            }
            let relied = results.iter().filter(|r| r.relied_on_record).count();
            let carried = results
                .iter()
                .filter(|r| !r.relied_on_record)
                .flat_map(|r| r.commands.iter())
                .filter(|c| c.status == "recorded")
                .count();
            let checked = results
                .iter()
                .filter(|r| !r.commands.is_empty() && !r.relied_on_record)
                .count();
            let claimed_unchecked = results.iter().filter(|r| r.commands.is_empty()).count();
            let mut relied_tail = String::new();
            if relied > 0 {
                relied_tail.push_str(&format!(" · {relied} relied on the record"));
            }
            if carried > 0 {
                relied_tail.push_str(&format!(" · {carried} checks carried"));
            }
            let reds: Vec<&SurfaceResult> = results.iter().filter(|r| r.red).collect();
            // A check the deadline killed names the horizon before one it
            // never let start, wherever each sits in the plan.
            let commands = || {
                results
                    .iter()
                    .flat_map(|r| r.commands.iter().map(move |c| (r, c)))
            };
            let expired = commands()
                .find(|(_, c)| c.status == "timed-out")
                .or_else(|| commands().find(|(_, c)| c.status == "not-started"));
            let receipt = if let Some((surface, command)) = expired {
                if command.status == "not-started" {
                    format!(
                        "TUG-VERIFY-RECEIPT: timed out · {}: the deadline passed before `{}` could start",
                        surface.name, command.command
                    )
                } else {
                    format!(
                        "TUG-VERIFY-RECEIPT: timed out · {}: `{}` was still running at the deadline and was stopped",
                        surface.name, command.command
                    )
                }
            } else if reds.is_empty() {
                format!(
                    "TUG-VERIFY-RECEIPT: verified {} · {} surfaces checked · {} claimed unchecked{}",
                    short(&head),
                    checked,
                    claimed_unchecked,
                    relied_tail
                )
            } else {
                format!(
                    "TUG-VERIFY-RECEIPT: red {} surfaces · {}",
                    reds.len(),
                    first_reds(&reds).join(" · ")
                )
            };
            if reds.is_empty() {
                // Only a green run records. A red or refused run writing "not
                // verified at <head>" would leave a durable fact about a state
                // the next fix erases; the absence of a line is the honest
                // record of not-verified.
                crate::log::append_arc_log(
                    paths,
                    &repo,
                    name,
                    "verified",
                    &format!(
                        "{head} onto {fork} · {checked} surfaces checked · {claimed_unchecked} claimed unchecked{relied_tail}{scope}"
                    ),
                )
                .map_err(|e| ArcError::arc_log(paths, &repo, e))?;
            }
            let red_tests = if reds.is_empty() {
                Vec::new()
            } else {
                let ledger = hooks
                    .memo
                    .map(|memo| memo.ledger.clone())
                    .unwrap_or_else(|| paths.test_results_db.clone());
                red_history_of(
                    &ledger,
                    &paths.apptest_results_db,
                    &worktree,
                    &base_branch,
                    &head,
                    since,
                )
            };
            VerifyReport {
                base,
                head,
                verdict: if expired.is_some() {
                    "timed-out"
                } else if reds.is_empty() {
                    "verified"
                } else {
                    "red"
                }
                .to_string(),
                unclaimed: Vec::new(),
                surfaces: results,
                checked,
                claimed_unchecked,
                relied,
                carried,
                record_note,
                base_branch: (!red_tests.is_empty()).then(|| base_branch.clone()),
                reds: red_tests,
                receipt,
            }
        }
    })
}

/// What the records hold, on the base branch, of each test a red verify's
/// checks failed — read from the test ledger at `test_ledger` and the app-test
/// ledger at `apptest_ledger`. A ledger file that does not exist is not
/// created, and one that cannot be opened answers nothing: this is advice
/// beside a red, never a reason for the verify to fail.
fn red_history_of(
    test_ledger: &Path,
    apptest_ledger: &Path,
    worktree: &Path,
    base_branch: &str,
    head: &str,
    since: i64,
) -> Vec<tugtool_core::red_history::RedTest> {
    let tests = test_ledger
        .is_file()
        .then(|| test_ledger::open_ledger(test_ledger).ok())
        .flatten();
    let apptests = apptest_ledger
        .is_file()
        .then(|| tugtool_core::apptest_ledger::open_ledger(apptest_ledger).ok())
        .flatten();
    let base_root =
        tugtool_core::apptest_ledger::resolve_base_root(&test_ledger::run_root_for(worktree));
    tugtool_core::red_history::attribute(
        tests.as_ref(),
        apptests.as_ref(),
        tugtool_core::red_history::Scope {
            base_root: &base_root,
            base_branch,
            head,
            since,
        },
    )
}

/// Each red surface's first failing check, as a report names it.
fn first_reds(reds: &[&SurfaceResult]) -> Vec<String> {
    reds.iter()
        .filter_map(|surface| {
            surface
                .commands
                .iter()
                .find(|c| c.exit_code.is_some_and(|code| code != 0))
                .map(|c| {
                    format!(
                        "{}: `{}` (exit {}){}",
                        surface.name,
                        c.command,
                        c.exit_code.unwrap_or(-1),
                        c.title
                            .as_deref()
                            .map(|t| format!(" · first red {t}"))
                            .unwrap_or_default()
                    )
                })
        })
        .collect()
}

/// A sha as a report shows it.
fn short(sha: &str) -> String {
    sha.chars().take(10).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn surface(name: &str, paths: &[&str], check: &[&str], checked_by: &[&str]) -> Surface {
        Surface {
            name: name.to_string(),
            paths: paths.iter().map(|p| p.to_string()).collect(),
            check: check.iter().map(|c| Check::bare(*c)).collect(),
            checked_by: checked_by.iter().map(|c| c.to_string()).collect(),
            commit_check: Vec::new(),
            commit_check_only: Vec::new(),
            inputs: Vec::new(),
        }
    }

    fn touched(paths: &[&str]) -> Vec<String> {
        paths.iter().map(|p| p.to_string()).collect()
    }

    fn planned(resolution: Resolution) -> Vec<SurfacePlan> {
        match resolution {
            Resolution::Planned(plans) => plans,
            other => panic!("expected a plan, got {other:?}"),
        }
    }

    #[test]
    fn the_longest_declaration_wins() {
        let table = [
            surface("deck", &["tugdeck/"], &["tsc"], &[]),
            surface("wasm", &["tugdeck/crates/"], &["just wasm"], &[]),
        ];
        let plans = planned(plan_verification(
            &table,
            "b",
            "h",
            &touched(&["tugdeck/crates/x/Cargo.toml", "tugdeck/src/main.tsx"]),
        ));
        assert_eq!(plans.len(), 2);
        assert_eq!(plans[0].name, "deck");
        assert_eq!(plans[0].paths, vec!["tugdeck/src/main.tsx".to_string()]);
        assert_eq!(plans[1].name, "wasm");
        assert_eq!(
            plans[1].paths,
            vec!["tugdeck/crates/x/Cargo.toml".to_string()]
        );
    }

    #[test]
    fn an_exact_path_claims_itself_and_nothing_that_merely_starts_with_it() {
        let table = [
            surface("prose", &["CLAUDE.md"], &[], &[]),
            surface("rest", &["src/"], &["true"], &[]),
        ];
        let plans = planned(plan_verification(
            &table,
            "b",
            "h",
            &touched(&["CLAUDE.md"]),
        ));
        assert_eq!(plans[0].name, "prose");

        assert_eq!(
            plan_verification(&table, "b", "h", &touched(&["CLAUDE.md.bak"])),
            Resolution::Unclaimed(vec!["CLAUDE.md.bak".to_string()])
        );
    }

    #[test]
    fn a_prefix_without_a_slash_does_not_claim_a_sibling_directory() {
        let table = [surface("deck", &["tugdeck"], &["tsc"], &[])];
        assert_eq!(
            plan_verification(&table, "b", "h", &touched(&["tugdeck-old/x.ts"])),
            Resolution::Unclaimed(vec!["tugdeck-old/x.ts".to_string()])
        );
        // The same declaration still claims the directory it names.
        let plans = planned(plan_verification(
            &table,
            "b",
            "h",
            &touched(&["tugdeck/x.ts"]),
        ));
        assert_eq!(plans[0].paths, vec!["tugdeck/x.ts".to_string()]);
    }

    #[test]
    fn an_unclaimed_path_refuses_and_plans_nothing() {
        let table = [surface("deck", &["tugdeck/"], &["tsc"], &[])];
        let resolution = plan_verification(
            &table,
            "b",
            "h",
            &touched(&["tugdeck/x.ts", "tugcode/y.ts", "tests/z.ts"]),
        );
        assert_eq!(
            resolution,
            Resolution::Unclaimed(vec!["tugcode/y.ts".to_string(), "tests/z.ts".to_string()])
        );
    }

    #[test]
    fn an_empty_table_declares_none_even_with_paths_in_range() {
        assert_eq!(
            plan_verification(&[], "b", "h", &touched(&["anything.ts"])),
            Resolution::DeclaresNone
        );
    }

    #[test]
    fn an_empty_range_is_answered_before_the_table_is_consulted() {
        let table = [surface("deck", &["tugdeck/"], &["tsc"], &[])];
        assert_eq!(
            plan_verification(&table, "b", "h", &[]),
            Resolution::NothingTouched
        );
        // And with no table either — the range is the more specific fact, so
        // this must not report DeclaresNone.
        assert_eq!(
            plan_verification(&[], "b", "h", &[]),
            Resolution::NothingTouched
        );
    }

    #[test]
    fn an_empty_check_list_is_a_surface_in_the_run_with_nothing_to_do() {
        let table = [
            surface("prose", &["docs/"], &[], &[]),
            surface("code", &["src/"], &["true"], &[]),
        ];
        // Only `prose` is touched, so `code` is absent from the run entirely —
        // which is a different thing from `prose`'s claimed-and-unchecked.
        let plans = planned(plan_verification(
            &table,
            "b",
            "h",
            &touched(&["docs/a.md"]),
        ));
        assert_eq!(plans.len(), 1);
        assert_eq!(plans[0].name, "prose");
        assert!(plans[0].commands.is_empty());
        assert!(plans[0].is_claimed_unchecked());
    }

    /// Each planned command carries what it is keyed by: its own `reads` and
    /// `only` when declared, else its declarer's `inputs` — for a borrowed
    /// command, the lender's.
    #[test]
    fn a_planned_command_carries_its_own_reads_or_its_declarers_inputs() {
        let mut deck = surface("deck", &["deck/"], &["tsc"], &[]);
        deck.inputs = vec!["deck/".to_string()];
        deck.check.push(Check {
            run: "lint".to_string(),
            reads: vec!["deck/styles/".to_string()],
            only: vec!["*.css".to_string()],
            alone: false,
        });
        let mut proto = surface("proto", &["proto/"], &[], &["deck"]);
        proto.inputs = vec!["proto/".to_string()];
        let plans = planned(plan_verification(
            &[deck, proto],
            "b",
            "h",
            &touched(&["deck/a.ts", "proto/a.ts"]),
        ));
        let deck = &plans[0].commands;
        assert_eq!(deck[0].reads, ["deck/"]);
        assert!(deck[0].only.is_empty());
        assert_eq!(deck[1].reads, ["deck/styles/"]);
        assert_eq!(deck[1].only, ["*.css"]);
        let proto = &plans[1].commands;
        assert_eq!(proto[0].declared_by, "deck");
        assert_eq!(
            proto[0].reads,
            ["deck/"],
            "a borrowed check reads its lender's"
        );
    }

    #[test]
    fn a_borrowed_check_runs_as_its_own_and_names_its_lender() {
        let table = [
            surface("a", &["a/"], &["check-a"], &[]),
            surface("b", &["b/"], &["check-b"], &[]),
            surface("proto", &["proto/"], &[], &["a", "b"]),
        ];
        let plans = planned(plan_verification(
            &table,
            "base",
            "head",
            &touched(&["proto/x.ts"]),
        ));
        assert_eq!(plans.len(), 1);
        let commands = &plans[0].commands;
        assert_eq!(commands.len(), 2);
        assert_eq!(commands[0].command, "check-a");
        assert_eq!(commands[0].declared_by, "a");
        assert_eq!(commands[1].command, "check-b");
        assert_eq!(commands[1].declared_by, "b");
        assert_eq!(
            plans[0].borrowed_from,
            vec!["a".to_string(), "b".to_string()]
        );
        assert!(!plans[0].is_claimed_unchecked());
    }

    #[test]
    fn a_surface_declaring_both_runs_its_own_commands_first() {
        let table = [
            surface("lender", &["l/"], &["borrowed"], &[]),
            surface("own", &["o/"], &["mine"], &["lender"]),
        ];
        let plans = planned(plan_verification(&table, "b", "h", &touched(&["o/x"])));
        let commands: Vec<&str> = plans[0]
            .commands
            .iter()
            .map(|c| c.command.as_str())
            .collect();
        assert_eq!(commands, vec!["mine", "borrowed"]);
    }

    #[test]
    fn paths_expand_to_the_borrowing_surfaces_own_paths_shell_quoted() {
        let table = [
            surface("lender", &["l/"], &["run {paths}"], &[]),
            surface("borrower", &["b/"], &[], &["lender"]),
        ];
        let plans = planned(plan_verification(
            &table,
            "base",
            "head",
            &touched(&["b/plain.ts", "b/with space.ts", "b/it's.ts"]),
        ));
        assert_eq!(
            plans[0].commands[0].command,
            "run 'b/plain.ts' 'b/with space.ts' 'b/it'\\''s.ts'"
        );
    }

    #[test]
    fn base_and_head_expand_verbatim_and_a_bare_command_is_untouched() {
        let table = [surface(
            "a",
            &["a/"],
            &["diff {base}..{head}", "cargo check --workspace"],
            &[],
        )];
        let plans = planned(plan_verification(
            &table,
            "91c4de70",
            "3f0a1c9e",
            &touched(&["a/x"]),
        ));
        assert_eq!(plans[0].commands[0].command, "diff 91c4de70..3f0a1c9e");
        assert_eq!(plans[0].commands[1].command, "cargo check --workspace");
    }

    #[test]
    fn an_identical_expanded_command_runs_once_and_differing_ones_do_not() {
        let table = [
            surface("first", &["f/"], &["shared"], &[]),
            surface("second", &["s/"], &["shared"], &[]),
        ];
        let plans = planned(plan_verification(
            &table,
            "b",
            "h",
            &touched(&["f/x", "s/y"]),
        ));
        assert_eq!(plans[0].commands[0].already_run_for, None);
        assert_eq!(
            plans[1].commands[0].already_run_for,
            Some("first".to_string())
        );

        // The de-dup key is the expanded string, so two surfaces scoping the
        // same declaration to their own paths both run.
        let scoped = [
            surface("first", &["f/"], &["shared {paths}"], &[]),
            surface("second", &["s/"], &["shared {paths}"], &[]),
        ];
        let plans = planned(plan_verification(
            &scoped,
            "b",
            "h",
            &touched(&["f/x", "s/y"]),
        ));
        assert_eq!(plans[0].commands[0].already_run_for, None);
        assert_eq!(plans[1].commands[0].already_run_for, None);
    }

    #[test]
    fn shell_quoting_survives_a_round_trip_through_sh() {
        assert_eq!(shell_quote("plain.ts"), "'plain.ts'");
        assert_eq!(shell_quote("with space.ts"), "'with space.ts'");
        assert_eq!(shell_quote("it's.ts"), "'it'\\''s.ts'");
    }
}

/// The fit fact: what a green verify records, what the other outcomes do not,
/// and how staleness is derived from both endpoints rather than one.
#[cfg(test)]
mod fit_tests {
    use super::*;
    use std::path::Path;
    use tugcore::test_fixtures::git::{GitFixture, git};

    /// A repo with an arc whose worktree declares `config` and whose one round
    /// touches `files`.
    fn project(root: &Path, config: &str, files: &[(&str, &str)]) -> std::path::PathBuf {
        GitFixture::init(root);
        std::fs::create_dir_all(root.join(".tugtool")).unwrap();
        std::fs::write(root.join(".tugtool/config.toml"), config).unwrap();
        std::fs::write(root.join("seed.txt"), "base\n").unwrap();
        git(root, &["add", "-A"]);
        git(root, &["commit", "-m", "base"]);

        let worktree = root.join(".tug/worktrees/demo");
        git(
            root,
            &[
                "worktree",
                "add",
                "-q",
                "-b",
                "tugarc/demo",
                worktree.to_str().unwrap(),
            ],
        );
        git(root, &["config", "branch.tugarc/demo.tugbase", "main"]);
        for (path, body) in files {
            let full = worktree.join(path);
            std::fs::create_dir_all(full.parent().unwrap()).unwrap();
            std::fs::write(full, body).unwrap();
        }
        git(&worktree, &["add", "-A"]);
        git(&worktree, &["commit", "-m", "round"]);
        worktree
    }

    const GREEN: &str =
        "[[tugtool.arc.surface]]\nname = \"src\"\npaths = [\"src/\"]\ncheck = [\"true\"]\n";
    const RED: &str =
        "[[tugtool.arc.surface]]\nname = \"src\"\npaths = [\"src/\"]\ncheck = [\"false\"]\n";

    /// The wrapper runs in place of the declared text and the report still
    /// reads the declaration: a `false` wrapped to `true` is a green surface
    /// whose command is `false`.
    #[test]
    fn a_check_runs_through_the_wrapper_and_is_recorded_as_declared() {
        let _state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(_state.path());
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        project(&root, RED, &[("src/a.rs", "a\n")]);

        let seen = std::cell::RefCell::new(Vec::new());
        let wrap = |command: &str| {
            seen.borrow_mut().push(command.to_string());
            command.replace("false", "true")
        };
        let hooks = VerifyHooks {
            wrap: &wrap,
            verdict: &mut |_| None,
            watch: &mut |_| {},
            memo: None,
        };
        let report = verify_watched(&paths, &root, "demo", None, None, hooks).unwrap();
        assert_eq!(
            *seen.borrow(),
            vec!["false".to_string()],
            "every check is offered"
        );
        assert_eq!(
            report.verdict, "verified",
            "the wrapped command is what ran"
        );
        let command = &report.surfaces[0].commands[0];
        assert_eq!(command.command, "false", "the report reads the declaration");
        assert_eq!(command.exit_code, Some(0));

        let report = verify_in(&paths, &root, "demo", None, None).unwrap();
        assert_eq!(
            report.verdict, "red",
            "unwrapped, the check runs as declared"
        );
    }

    /// A red check whose child recorded carries the child's verdict: its
    /// tests passed of total on the command and the surface, and the first
    /// failure's name where the receipt and the table read it.
    #[test]
    fn a_red_surface_carries_the_test_its_child_recorded_as_the_red() {
        let _state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(_state.path());
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        project(&root, RED, &[("src/a.rs", "a\n")]);

        let mut asked = Vec::new();
        let mut verdict = |command: &str| {
            asked.push(command.to_string());
            Some(ChildVerdict {
                passed: Some(3),
                total: Some(4),
                title: Some("b".into()),
                message: Some("expected 2, got 3".into()),
            })
        };
        let unwrapped = |command: &str| command.to_string();
        let hooks = VerifyHooks {
            wrap: &unwrapped,
            verdict: &mut verdict,
            watch: &mut |_| {},
            memo: None,
        };
        let report = verify_watched(&paths, &root, "demo", None, None, hooks).unwrap();
        assert_eq!(
            asked,
            vec!["false".to_string()],
            "asked once, after the check exits"
        );
        assert_eq!(report.verdict, "red");
        let surface = &report.surfaces[0];
        let command = &surface.commands[0];
        assert_eq!((command.passed, command.total), (Some(3), Some(4)));
        assert_eq!(command.title.as_deref(), Some("b"));
        assert_eq!((surface.passed, surface.total), (Some(3), Some(4)));
        assert_eq!(surface.title.as_deref(), Some("b"));
        assert_eq!(surface.message.as_deref(), Some("expected 2, got 3"));
        assert!(
            report
                .receipt
                .ends_with("src: `false` (exit 1) · first red b"),
            "the receipt names the test: {}",
            report.receipt
        );

        let report = verify_in(&paths, &root, "demo", None, None).unwrap();
        let surface = &report.surfaces[0];
        assert_eq!(
            (surface.passed, surface.total, surface.title.as_deref()),
            (None, None, None)
        );
        assert!(
            report.receipt.ends_with("src: `false` (exit 1)"),
            "{}",
            report.receipt
        );
    }

    fn verified_lines(paths: &Paths, root: &Path) -> Vec<String> {
        let log = tugtool_core::paths::project_state_dir_at(paths, root)
            .join(tugtool_core::paths::ARC_LOG);
        std::fs::read_to_string(log)
            .unwrap_or_default()
            .lines()
            .filter(|l| l.contains("  verified  "))
            .map(str::to_string)
            .collect()
    }

    #[test]
    fn a_green_verify_records_both_endpoints_in_full() {
        let _state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(_state.path());
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        let worktree = project(&root, GREEN, &[("src/a.rs", "a\n")]);

        let report = verify_in(&paths, &root, "demo", None, None).expect("the verify runs");
        assert_eq!(report.verdict, "verified");

        let head = git(&worktree, &["rev-parse", "HEAD"]).trim().to_string();
        let base = git(&root, &["rev-parse", "main"]).trim().to_string();
        let lines = verified_lines(&paths, &root);
        assert_eq!(lines.len(), 1, "exactly one line: {lines:?}");
        assert!(
            lines[0].contains(&format!("{head} onto {base}")),
            "the note must lead with the full head and name the full base: {}",
            lines[0]
        );
        assert!(lines[0].contains("1 surfaces checked · 0 claimed unchecked"));
    }

    #[test]
    fn a_watched_verify_names_each_surface_as_it_starts_and_lands() {
        let _state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(_state.path());
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        // Every surface starts at once; the red one is slow, so the green one
        // lands first and is not stopped by it.
        let config = "[[tugtool.arc.surface]]\nname = \"src\"\npaths = [\"src/\"]\ncheck = [\"true\", \"true -n\"]\n\
                      [[tugtool.arc.surface]]\nname = \"docs\"\npaths = [\"docs/\"]\ncheck = [\"sleep 0.5; false\"]\n";
        project(&root, config, &[("src/a.rs", "a\n"), ("docs/a.md", "a\n")]);

        let mut seen = Vec::new();
        let unwrapped = |command: &str| command.to_string();
        let mut watch = |event: VerifyEvent<'_>| {
            seen.push(match event {
                VerifyEvent::Planned(surfaces) => format!("planned {surfaces:?}"),
                VerifyEvent::Started(name) => format!("started {name}"),
                VerifyEvent::Finished(result) => {
                    format!("finished {} red={}", result.name, result.red)
                }
            })
        };
        let hooks = VerifyHooks {
            wrap: &unwrapped,
            verdict: &mut |_| None,
            watch: &mut watch,
            memo: None,
        };
        let report = verify_watched(&paths, &root, "demo", None, None, hooks).unwrap();
        assert_eq!(report.verdict, "red");
        assert_eq!(
            seen,
            vec![
                r#"planned [("src", 2), ("docs", 1)]"#.to_string(),
                "started src".into(),
                "started docs".into(),
                "finished src red=false".into(),
                "finished docs red=true".into(),
            ]
        );
    }

    #[test]
    fn a_red_a_refused_and_an_empty_range_each_record_nothing() {
        let _state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(_state.path());
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        let worktree = project(&root, RED, &[("src/a.rs", "a\n")]);

        assert_eq!(
            verify_in(&paths, &root, "demo", None, None)
                .unwrap()
                .verdict,
            "red"
        );
        assert!(
            verified_lines(&paths, &root).is_empty(),
            "a red run records nothing"
        );

        // An empty range, on the same arc.
        let head = git(&worktree, &["rev-parse", "HEAD"]).trim().to_string();
        assert_eq!(
            verify_in(&paths, &root, "demo", Some(&head), Some(&head))
                .unwrap()
                .verdict,
            "nothing-in-range"
        );
        assert!(
            verified_lines(&paths, &root).is_empty(),
            "an empty range records nothing"
        );

        // And a refusal, from a table that claims nothing this round touched.
        std::fs::write(
            worktree.join(".tugtool/config.toml"),
            "[[tugtool.arc.surface]]\nname = \"other\"\npaths = [\"other/\"]\ncheck = [\"true\"]\n",
        )
        .unwrap();
        assert_eq!(
            verify_in(&paths, &root, "demo", None, None)
                .unwrap()
                .verdict,
            "unclaimed"
        );
        assert!(
            verified_lines(&paths, &root).is_empty(),
            "a refused run records nothing"
        );
    }

    /// **A hung check ends at the deadline.** The quiet re-stamp runs its
    /// verify with nobody watching, so a check that never exits must not be
    /// a wait that never ends: at the deadline the check's whole process
    /// group is killed, nothing after it runs — in its surface or any other —
    /// and the report says it timed out, records no fit, and exits red.
    #[test]
    fn a_check_still_running_at_the_deadline_is_killed_and_nothing_after_it_runs() {
        let _state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(_state.path());
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        // The touches are `alone`, so they wait on the sleep: everything else
        // starts at once, and a deadline cannot stop what has already ended.
        let config = "[[tugtool.arc.surface]]\nname = \"src\"\npaths = [\"src/\"]\ncheck = [\"sleep 30 & wait\", { run = \"touch after-in-src\", alone = true }]\n\n\
                      [[tugtool.arc.surface]]\nname = \"docs\"\npaths = [\"docs/\"]\ncheck = [{ run = \"touch after-in-docs\", alone = true }]\n";
        let worktree = project(&root, config, &[("src/a.rs", "a\n"), ("docs/a.md", "a\n")]);

        let started = Instant::now();
        let report = verify_by(
            &paths,
            &root,
            "demo",
            started + std::time::Duration::from_millis(300),
            VerifyHooks {
                wrap: &|command| command.to_string(),
                verdict: &mut |_| None,
                watch: &mut |_| {},
                memo: None,
            },
        )
        .expect("the verify runs");
        // The verdict is the deadline's, not the check's: a check that ran to
        // its own end would have been read as passed or failed.
        assert_eq!(report.verdict, "timed-out");
        assert_eq!(report.exit_code(), 1);
        assert!(
            report
                .receipt
                .contains("src: `sleep 30 & wait` was still running at the deadline"),
            "{}",
            report.receipt
        );
        let statuses = |name: &str| -> Vec<String> {
            report
                .surfaces
                .iter()
                .find(|s| s.name == name)
                .map(|s| s.commands.iter().map(|c| c.status.clone()).collect())
                .unwrap_or_default()
        };
        assert_eq!(statuses("src"), ["timed-out", "not-reached"]);
        assert_eq!(statuses("docs"), ["not-reached"]);
        assert!(!worktree.join("after-in-src").exists());
        assert!(!worktree.join("after-in-docs").exists());
        assert!(
            verified_lines(&paths, &root).is_empty(),
            "a timed-out run records nothing"
        );
    }

    /// The first red stops every check still running, in every surface, and
    /// nothing after it starts: the verify is red at its first red.
    #[test]
    fn the_first_red_stops_every_check_still_running() {
        let _state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(_state.path());
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        let config = "[[tugtool.arc.surface]]\nname = \"src\"\npaths = [\"src/\"]\ncheck = [\"sleep 30 & wait\"]\n\n\
                      [[tugtool.arc.surface]]\nname = \"docs\"\npaths = [\"docs/\"]\ncheck = [\"sleep 0.2; false\", { run = \"touch after-the-red\", alone = true }]\n";
        let worktree = project(&root, config, &[("src/a.rs", "a\n"), ("docs/a.md", "a\n")]);

        let report = verify_in(&paths, &root, "demo", None, None).expect("the verify runs");
        assert_eq!(report.verdict, "red");
        let statuses = |name: &str| -> Vec<String> {
            report
                .surfaces
                .iter()
                .find(|s| s.name == name)
                .map(|s| s.commands.iter().map(|c| c.status.clone()).collect())
                .unwrap_or_default()
        };
        assert_eq!(statuses("src"), ["stopped"]);
        assert_eq!(statuses("docs"), ["ran", "stopped"]);
        let src = report.surfaces.iter().find(|s| s.name == "src").unwrap();
        assert!(!src.red, "a stopped surface is not a red one");
        assert_eq!(src.commands[0].exit_code, None);
        assert!(!worktree.join("after-the-red").exists());
        assert!(
            report.receipt.contains("red 1 surfaces"),
            "{}",
            report.receipt
        );
    }

    /// Checks run side by side, across surfaces and within one, and an
    /// `alone` check starts only once every other has ended.
    #[test]
    fn checks_run_side_by_side_and_an_alone_check_waits_for_them() {
        let _state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(_state.path());
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        // The slow check is still sleeping when the quick one looks for its
        // mark, so the quick one sees none only if the two run at once; the
        // `alone` check sees both marks only if it ran after both.
        let config = "[[tugtool.arc.surface]]\nname = \"src\"\npaths = [\"src/\"]\ncheck = [\"sleep 1; touch slow-done\", { run = \"test -e slow-done && test -e quick-saw-none\", alone = true }]\n\n\
                      [[tugtool.arc.surface]]\nname = \"docs\"\npaths = [\"docs/\"]\ncheck = [\"test ! -e slow-done && touch quick-saw-none\"]\n";
        project(&root, config, &[("src/a.rs", "a\n"), ("docs/a.md", "a\n")]);

        let report = verify_in(&paths, &root, "demo", None, None).expect("the verify runs");
        assert_eq!(report.verdict, "verified", "{}", report.receipt);
    }

    #[test]
    fn the_fact_is_collected_without_moving_the_stage() {
        let _state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(_state.path());
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        project(&root, GREEN, &[("src/a.rs", "a\n")]);

        let before = crate::log::read_declarations(&paths, &root, "demo");
        verify_in(&paths, &root, "demo", None, None).unwrap();
        let after = crate::log::read_declarations(&paths, &root, "demo");

        assert!(after.last_verified.is_some(), "the note is collected");
        assert_eq!(
            after.latest, before.latest,
            "verifying does not move the stage, exactly as replaying does not"
        );
        assert!(
            after.last_activity.is_some(),
            "a verify is still activity, and dates the arc"
        );
    }

    /// A scoped verify — the re-audit's fold rung, `--base <audited head>` —
    /// records the arc's fork as its base, not the scope, so the audit's mark
    /// can be cross-checked against it and goes through.
    #[test]
    fn a_scoped_verify_records_the_fork_and_the_mark_goes_through() {
        let _state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(_state.path());
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        let worktree = project(&root, GREEN, &[("src/a.rs", "a\n")]);
        let audited_head = git(&worktree, &["rev-parse", "HEAD"]).trim().to_string();
        std::fs::write(worktree.join("src/b.rs"), "b\n").unwrap();
        git(&worktree, &["add", "-A"]);
        git(&worktree, &["commit", "-m", "a round after the audit"]);
        let fork = git(&root, &["rev-parse", "main"]).trim().to_string();

        verify_in(&paths, &root, "demo", Some(&audited_head), None).unwrap();
        let note = crate::log::read_declarations(&paths, &root, "demo")
            .last_verified
            .expect("a green scoped verify records");
        let (_, base) = crate::log::parse_verified_note(&note).unwrap();
        assert_eq!(base, fork, "the line names the fork, not the scope: {note}");
        assert!(note.contains("scoped from"), "{note}");

        crate::ops::mark_in(&paths, &root, "demo", crate::log::MarkStage::Audited, None)
            .expect("the fold rung's mark is not refused by its own verify");
    }

    #[test]
    fn a_terminal_line_resets_the_fact_with_everything_else() {
        let _state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(_state.path());
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        project(&root, GREEN, &[("src/a.rs", "a\n")]);
        verify_in(&paths, &root, "demo", None, None).unwrap();
        assert!(
            crate::log::read_declarations(&paths, &root, "demo")
                .last_verified
                .is_some()
        );

        crate::log::append_arc_log(&paths, &root, "demo", "join", "joined into main").unwrap();
        assert!(
            crate::log::read_declarations(&paths, &root, "demo")
                .last_verified
                .is_none(),
            "a reused arc name must not be born verified"
        );
    }

    #[test]
    fn currency_needs_both_endpoints_to_still_stand() {
        let _state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(_state.path());
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        let worktree = project(&root, GREEN, &[("src/a.rs", "a\n")]);
        verify_in(&paths, &root, "demo", None, None).unwrap();

        let fit = crate::ops::status_in(&paths, &root, "demo").unwrap().fit;
        assert!(
            fit.as_ref().is_some_and(|f| f.current),
            "green at the recorded pair"
        );

        // The base alone gains a commit, with the arc untouched — the case a
        // head-only derivation could not see.
        std::fs::write(root.join("base-move.txt"), "moved\n").unwrap();
        git(&root, &["add", "-A"]);
        git(&root, &["commit", "-m", "base moves"]);
        let after_base = crate::ops::status_in(&paths, &root, "demo")
            .unwrap()
            .fit
            .unwrap();
        assert!(
            !after_base.current,
            "a base that moved makes the verified tree no longer the tree a join would land"
        );
        // And it says which endpoint moved, so a face can name it.
        assert!(after_base.base_moved && !after_base.head_moved);

        // And a round on the arc, with the recorded base back in place.
        git(&root, &["reset", "--hard", "HEAD~1"]);
        assert!(
            crate::ops::status_in(&paths, &root, "demo")
                .unwrap()
                .fit
                .unwrap()
                .current
        );
        std::fs::write(worktree.join("src/b.rs"), "b\n").unwrap();
        git(&worktree, &["add", "-A"]);
        git(&worktree, &["commit", "-m", "another round"]);
        let after_round = crate::ops::status_in(&paths, &root, "demo")
            .unwrap()
            .fit
            .unwrap();
        assert!(!after_round.current);
        assert!(after_round.head_moved && !after_round.base_moved);
    }

    #[test]
    fn a_note_that_names_no_pair_is_ignored_rather_than_half_believed() {
        let _state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(_state.path());
        assert_eq!(
            crate::log::parse_verified_note("abc onto def · 1 surfaces checked"),
            Some(("abc".to_string(), "def".to_string()))
        );
        assert_eq!(crate::log::parse_verified_note("abc"), None);
        assert_eq!(crate::log::parse_verified_note("abc onto"), None);
        assert_eq!(crate::log::parse_verified_note(""), None);

        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        project(&root, GREEN, &[("src/a.rs", "a\n")]);
        crate::log::append_arc_log(&paths, &root, "demo", "verified", "nonsense-with-no-base")
            .unwrap();

        assert!(
            crate::ops::status_in(&paths, &root, "demo")
                .unwrap()
                .fit
                .is_none(),
            "an unparseable note yields no fact, not a fact with an empty base"
        );
    }

    // --- the record a verify relies on ---------------------------------------

    /// A verify that may rely on the record kept in `ledger`.
    fn memo_verify(paths: &Paths, root: &Path, ledger: &Path, fresh: bool) -> VerifyReport {
        memo_verify_in(paths, root, ledger, fresh, None)
    }

    /// [`memo_verify`], run under the Bash call `call`.
    fn memo_verify_in(
        paths: &Paths,
        root: &Path,
        ledger: &Path,
        fresh: bool,
        call: Option<&str>,
    ) -> VerifyReport {
        let memo = VerifyMemo {
            ledger: ledger.to_path_buf(),
            fresh,
            tool_use_id: call.map(str::to_string),
        };
        verify_watched(
            paths,
            root,
            "demo",
            None,
            None,
            VerifyHooks {
                wrap: &|command| command.to_string(),
                verdict: &mut |_| None,
                watch: &mut |_| {},
                memo: Some(&memo),
            },
        )
        .expect("the verify runs")
    }

    /// How many times a counting check ran: one line per run, in a file
    /// outside the worktree so the count never moves a key.
    fn runs(counter: &Path) -> usize {
        std::fs::read_to_string(counter)
            .map(|t| t.lines().count())
            .unwrap_or(0)
    }

    fn counting(counter: &Path) -> String {
        format!("echo ran >> {}", shell_quote(&counter.to_string_lossy()))
    }

    fn surface_of<'a>(report: &'a VerifyReport, name: &str) -> &'a SurfaceResult {
        report
            .surfaces
            .iter()
            .find(|s| s.name == name)
            .unwrap_or_else(|| panic!("no surface {name}"))
    }

    /// An unchanged second verify runs nothing, names the record it relied
    /// on, still writes the verified line, and the audit's mark goes through.
    #[test]
    fn an_unchanged_second_verify_relies_on_the_record_and_the_mark_goes_through() {
        let state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(state.path());
        let ledger = state.path().join("test_results.db");
        let counter = state.path().join("src.count");
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        // No `inputs`: keyed by the whole tree.
        let config = format!(
            "[[tugtool.arc.surface]]\nname = \"src\"\npaths = [\"src/\"]\ncheck = [{:?}]\n",
            counting(&counter)
        );
        let worktree = project(&root, &config, &[("src/a.rs", "a\n")]);

        let first = memo_verify(&paths, &root, &ledger, false);
        assert_eq!(first.verdict, "verified");
        assert_eq!((first.checked, first.relied), (1, 0));
        assert_eq!(runs(&counter), 1);

        let second = memo_verify(&paths, &root, &ledger, false);
        assert_eq!(second.verdict, "verified");
        assert_eq!(runs(&counter), 1, "the relied-on check did not run");
        assert_eq!((second.checked, second.relied), (0, 1));
        let src = surface_of(&second, "src");
        assert!(src.relied_on_record && !src.red);
        let command = &src.commands[0];
        assert_eq!(command.status, "recorded");
        assert_eq!(command.exit_code, Some(0));
        let head = git(&worktree, &["rev-parse", "HEAD"]).trim().to_string();
        assert_eq!(
            command.relied_on.as_ref().map(|r| r.head.as_str()),
            Some(head.as_str()),
            "the row it relied on names its head"
        );
        assert!(
            second
                .receipt
                .ends_with("0 surfaces checked · 0 claimed unchecked · 1 relied on the record"),
            "{}",
            second.receipt
        );
        let lines = verified_lines(&paths, &root);
        assert_eq!(lines.len(), 2, "both verifies record the head: {lines:?}");
        assert!(lines[1].contains("1 relied on the record"), "{}", lines[1]);
        crate::ops::mark_in(&paths, &root, "demo", crate::log::MarkStage::Audited, None)
            .expect("a verify that relied on the record still lets the audit mark");

        // Without the memo, nothing is relied on and the check runs.
        verify_in(&paths, &root, "demo", None, None).unwrap();
        assert_eq!(runs(&counter), 2);
    }

    /// A change under one surface's declared inputs runs that surface again
    /// and relies on the record for the other.
    #[test]
    fn a_change_under_one_surfaces_inputs_runs_that_surface_only() {
        let state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(state.path());
        let ledger = state.path().join("test_results.db");
        let src_count = state.path().join("src.count");
        let docs_count = state.path().join("docs.count");
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        let config = format!(
            "[[tugtool.arc.surface]]\nname = \"src\"\npaths = [\"src/\"]\ncheck = [{:?}]\ninputs = [\"src/\"]\n\n\
             [[tugtool.arc.surface]]\nname = \"docs\"\npaths = [\"docs/\"]\ncheck = [{:?}]\ninputs = [\"docs/\"]\n",
            counting(&src_count),
            counting(&docs_count)
        );
        let worktree = project(&root, &config, &[("src/a.rs", "a\n"), ("docs/a.md", "a\n")]);
        assert_eq!(
            memo_verify(&paths, &root, &ledger, false).verdict,
            "verified"
        );

        std::fs::write(worktree.join("docs/a.md"), "a, revised\n").unwrap();
        git(&worktree, &["add", "-A"]);
        git(&worktree, &["commit", "-m", "a docs round"]);
        let second = memo_verify(&paths, &root, &ledger, false);
        assert_eq!(second.verdict, "verified");
        assert_eq!((runs(&src_count), runs(&docs_count)), (1, 2));
        assert!(surface_of(&second, "src").relied_on_record);
        assert!(!surface_of(&second, "docs").relied_on_record);
        assert_eq!((second.checked, second.relied), (1, 1));
    }

    /// A surface whose checks declare their own reads is decided check by
    /// check: a change only one check reads runs that check and carries its
    /// sibling on the record, and the surface is not relied on whole.
    #[test]
    fn a_change_one_check_reads_runs_that_check_and_carries_its_sibling() {
        let state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(state.path());
        let ledger = state.path().join("test_results.db");
        let code_count = state.path().join("code.count");
        let style_count = state.path().join("style.count");
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        let config = format!(
            "[[tugtool.arc.surface]]\nname = \"deck\"\npaths = [\"deck/\"]\ninputs = [\"deck/\"]\n\
             check = [{{ run = {:?}, only = [\"*.ts\"] }}, {{ run = {:?}, reads = [\"deck/styles/\"] }}]\n",
            counting(&code_count),
            counting(&style_count)
        );
        let worktree = project(
            &root,
            &config,
            &[("deck/a.ts", "a\n"), ("deck/styles/a.css", "a {}\n")],
        );
        let first = memo_verify(&paths, &root, &ledger, false);
        assert_eq!(first.verdict, "verified");
        assert_eq!((runs(&code_count), runs(&style_count)), (1, 1));

        // A style fix: the check that reads the styles runs, the one that
        // reads only `.ts` files is carried.
        std::fs::write(worktree.join("deck/styles/a.css"), "/* fixed */ a {}\n").unwrap();
        git(&worktree, &["add", "-A"]);
        git(&worktree, &["commit", "-m", "a style fix"]);
        let second = memo_verify(&paths, &root, &ledger, false);
        assert_eq!(second.verdict, "verified");
        assert_eq!((runs(&code_count), runs(&style_count)), (1, 2));
        let deck = surface_of(&second, "deck");
        assert!(!deck.relied_on_record, "one check ran, so the surface ran");
        assert_eq!(deck.commands[0].status, "recorded");
        assert!(deck.commands[0].relied_on.is_some());
        assert_eq!(deck.commands[1].status, "ran");
        assert_eq!((second.checked, second.relied, second.carried), (1, 0, 1));
        assert!(
            second.receipt.ends_with("· 1 checks carried"),
            "{}",
            second.receipt
        );

        // Nothing moved since: both checks are carried, and the surface is
        // relied on whole.
        let third = memo_verify(&paths, &root, &ledger, false);
        assert_eq!((runs(&code_count), runs(&style_count)), (1, 2));
        assert!(surface_of(&third, "deck").relied_on_record);
        assert_eq!((third.relied, third.carried), (1, 0));

        // A source fix moves what the `.ts` check reads and nothing the
        // style check reads.
        std::fs::write(worktree.join("deck/a.ts"), "b\n").unwrap();
        git(&worktree, &["add", "-A"]);
        git(&worktree, &["commit", "-m", "a source fix"]);
        memo_verify(&paths, &root, &ledger, false);
        assert_eq!((runs(&code_count), runs(&style_count)), (2, 2));

        // `--fresh` runs both whatever the record says.
        memo_verify(&paths, &root, &ledger, true);
        assert_eq!((runs(&code_count), runs(&style_count)), (3, 3));
    }

    /// The audit's two fix rounds, replayed against a table shaped like this
    /// project's: each check runs exactly when a path it reads moved since its
    /// last green, a check that declares nothing runs on every fix, `{moved}`
    /// names the reaching paths (the arc's whole list before any green), and
    /// a change to the project config reaches every check.
    #[test]
    fn a_fix_runs_the_checks_it_reaches_and_carries_the_rest() {
        let state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(state.path());
        let ledger = state.path().join("test_results.db");
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        let count = |name: &str| state.path().join(format!("{name}.count"));
        let selected = state.path().join("apptest.moved");
        let names = ["tsc", "lint", "build", "unit", "rust", "misc"];
        let config = format!(
            "[[tugtool.arc.surface]]\nname = \"deck\"\npaths = [\"deck/\"]\ncheck = [\
             {{ run = {tsc:?}, reads = [\"deck/src/\"], only = [\"*.ts\", \"*.tsx\"] }}, \
             {{ run = {lint:?}, reads = [\"deck/src/\", \"deck/styles/\"] }}, \
             {{ run = {build:?}, reads = [\"deck/src/\", \"deck/styles/\"] }}, \
             {{ run = {unit:?}, reads = [\"deck/src/\"], only = [\"*.ts\", \"*.tsx\"] }}, \
             {{ run = {apptest:?}, reads = [\"deck/\"] }}]\n\n\
             [[tugtool.arc.surface]]\nname = \"rust\"\npaths = [\"rust/\"]\ninputs = [\"rust/\"]\ncheck = [{rust:?}]\n\n\
             [[tugtool.arc.surface]]\nname = \"misc\"\npaths = [\"misc/\"]\ncheck = [{misc:?}]\n\n\
             [[tugtool.arc.surface]]\nname = \"project\"\npaths = [\".tugtool/\"]\ncheck = []\n",
            tsc = counting(&count("tsc")),
            lint = counting(&count("lint")),
            build = counting(&count("build")),
            unit = counting(&count("unit")),
            apptest = format!(
                "echo {{moved}} >> {}",
                shell_quote(&selected.to_string_lossy())
            ),
            rust = counting(&count("rust")),
            misc = counting(&count("misc")),
        );
        let worktree = project(
            &root,
            &config,
            &[
                ("deck/src/a.ts", "a\n"),
                ("deck/src/b.tsx", "b\n"),
                ("deck/styles/s.css", "s {}\n"),
                ("rust/lib.rs", "fn r() {}\n"),
                ("misc/notes.txt", "n\n"),
            ],
        );
        let tally = || names.map(|n| runs(&count(n)));
        let last_selection = || {
            let text = std::fs::read_to_string(&selected).unwrap();
            let mut words: Vec<String> = text
                .lines()
                .last()
                .unwrap_or("")
                .split_whitespace()
                .map(str::to_string)
                .collect();
            words.sort();
            words
        };
        let round = |edits: &[(&str, &str)], message: &str| {
            for (path, body) in edits {
                std::fs::write(worktree.join(path), body).unwrap();
            }
            git(&worktree, &["add", "-A"]);
            git(&worktree, &["commit", "-m", message]);
        };

        // The first verify has no green row anywhere: everything runs, and
        // `{moved}` is the arc's whole path list.
        assert_eq!(
            memo_verify(&paths, &root, &ledger, false).verdict,
            "verified"
        );
        assert_eq!(tally(), [1, 1, 1, 1, 1, 1]);
        assert_eq!(
            last_selection(),
            [
                "deck/src/a.ts",
                "deck/src/b.tsx",
                "deck/styles/s.css",
                "misc/notes.txt",
                "rust/lib.rs"
            ]
        );

        // A two-file source fix: every deck check reads `.ts`/`.tsx` under
        // `deck/src/`, so each runs; the app-test selector is handed exactly
        // the two files; `rust` is carried; `misc` declares nothing and so
        // reads the whole tree.
        round(
            &[("deck/src/a.ts", "a2\n"), ("deck/src/b.tsx", "b2\n")],
            "a source fix",
        );
        let source = memo_verify(&paths, &root, &ledger, false);
        assert_eq!(source.verdict, "verified");
        assert_eq!(tally(), [2, 2, 2, 2, 1, 2]);
        assert_eq!(last_selection(), ["deck/src/a.ts", "deck/src/b.tsx"]);
        let rust = &surface_of(&source, "rust").commands[0];
        assert_eq!(rust.status, "recorded");
        assert_eq!((rust.moved, rust.reaching.len()), (Some(2), 0));
        let tsc = &surface_of(&source, "deck").commands[0];
        assert_eq!(tsc.status, "ran");
        assert_eq!(tsc.reaching, ["deck/src/a.ts", "deck/src/b.tsx"]);

        // A comment-only style fix: the lint, the build and the app-tests
        // read the stylesheet and run; the type check and the unit suite
        // read only `.ts`/`.tsx` and are carried, as is the other surface.
        round(&[("deck/styles/s.css", "/* a: b */ s {}\n")], "a style fix");
        let style = memo_verify(&paths, &root, &ledger, false);
        assert_eq!(style.verdict, "verified");
        assert_eq!(tally(), [2, 3, 3, 2, 1, 3]);
        assert_eq!(last_selection(), ["deck/styles/s.css"]);
        let deck = surface_of(&style, "deck");
        let statuses: Vec<&str> = deck.commands.iter().map(|c| c.status.as_str()).collect();
        assert_eq!(statuses, ["recorded", "ran", "ran", "recorded", "ran"]);
        assert_eq!(style.carried, 2, "the two carried deck checks");
        assert_eq!(style.relied, 1, "rust is carried whole");

        // Nothing moved: every check is carried, chained on the runs above.
        let still = memo_verify(&paths, &root, &ledger, false);
        assert_eq!(tally(), [2, 3, 3, 2, 1, 3]);
        assert_eq!(still.relied, 3);

        // A change to the project config reaches every check.
        let config_path = worktree.join(".tugtool/config.toml");
        let mut text = std::fs::read_to_string(&config_path).unwrap();
        text.push_str("\n# a comment\n");
        round(&[(".tugtool/config.toml", text.as_str())], "a config edit");
        assert_eq!(
            memo_verify(&paths, &root, &ledger, false).verdict,
            "verified"
        );
        assert_eq!(tally(), [3, 4, 4, 3, 2, 4]);
    }

    /// The record a carry writes rests on the real run, so the carry's own
    /// row is never the run a later carry is measured from.
    #[test]
    fn a_carried_check_is_recorded_as_carried_on_the_run_it_rests_on() {
        let state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(state.path());
        let ledger = state.path().join("test_results.db");
        let counter = state.path().join("src.count");
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        let command = counting(&counter);
        let config = format!(
            "[[tugtool.arc.surface]]\nname = \"src\"\npaths = [\"src/\"]\ninputs = [\"src/\"]\ncheck = [{command:?}]\n\n\
             [[tugtool.arc.surface]]\nname = \"docs\"\npaths = [\"docs/\"]\ncheck = []\n"
        );
        let worktree = project(&root, &config, &[("src/a.rs", "a\n"), ("docs/a.md", "a\n")]);
        memo_verify(&paths, &root, &ledger, false);
        std::fs::write(worktree.join("docs/a.md"), "b\n").unwrap();
        git(&worktree, &["add", "-A"]);
        git(&worktree, &["commit", "-m", "docs"]);
        memo_verify(&paths, &root, &ledger, false);
        assert_eq!(
            runs(&counter),
            1,
            "the docs round reaches nothing src reads"
        );

        let conn = test_ledger::open_ledger(&ledger).unwrap();
        let history =
            test_ledger::check_history(&conn, &worktree, &command, MemoRun::now()).unwrap();
        let newest = history.newest.expect("the carry is recorded");
        assert_eq!(newest.status, check_status::CARRIED);
        let green = history.last_green.expect("a carry is green");
        assert_eq!(newest.rests_on, Some(green.run.id));
        assert_eq!(green.run.status, check_status::PASS);
        let head = git(&worktree, &["rev-parse", "HEAD"]).trim().to_string();
        assert_eq!(
            newest.head_sha, head,
            "the carry is recorded at the head it verified"
        );
    }

    /// A red verify, then a fix: the fixed surface runs again, the one that
    /// was already green relies on the record, and the verified line lands.
    #[test]
    fn a_fix_after_a_red_verify_reruns_only_what_moved() {
        let state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(state.path());
        let ledger = state.path().join("test_results.db");
        let docs_count = state.path().join("docs.count");
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        let config = format!(
            // The red is slow, so the green check has ended before it stops
            // anything: a check the red stopped is recorded not at all.
            "[[tugtool.arc.surface]]\nname = \"src\"\npaths = [\"src/\"]\ncheck = [\"sleep 0.5; grep -q good src/a.rs\"]\ninputs = [\"src/\"]\n\n\
             [[tugtool.arc.surface]]\nname = \"docs\"\npaths = [\"docs/\"]\ncheck = [{:?}]\ninputs = [\"docs/\"]\n",
            counting(&docs_count)
        );
        let worktree = project(
            &root,
            &config,
            &[("src/a.rs", "bad\n"), ("docs/a.md", "a\n")],
        );

        let red = memo_verify(&paths, &root, &ledger, false);
        assert_eq!(red.verdict, "red");
        assert!(verified_lines(&paths, &root).is_empty());

        std::fs::write(worktree.join("src/a.rs"), "good\n").unwrap();
        git(&worktree, &["add", "-A"]);
        git(&worktree, &["commit", "-m", "the fix"]);
        let fixed = memo_verify(&paths, &root, &ledger, false);
        assert_eq!(fixed.verdict, "verified");
        assert_eq!(
            runs(&docs_count),
            1,
            "the green surface relied on the record"
        );
        assert!(surface_of(&fixed, "docs").relied_on_record);
        let src = surface_of(&fixed, "src");
        assert!(!src.relied_on_record);
        assert_eq!(src.commands[0].status, "ran");
        assert_eq!(verified_lines(&paths, &root).len(), 1);

        // And the red row never answers: break it again, the check runs.
        std::fs::write(worktree.join("src/a.rs"), "bad\n").unwrap();
        git(&worktree, &["add", "-A"]);
        git(&worktree, &["commit", "-m", "broken again"]);
        let again = memo_verify(&paths, &root, &ledger, false);
        assert_eq!(again.verdict, "red", "a red key is never relied on");
    }

    /// A check that selects its own work and went red is counted from that
    /// red: the fix round hands it what moved since, and the files the red
    /// failed, named as the runner named them and resolved to their paths —
    /// never the whole arc again.
    #[test]
    fn a_red_selection_reruns_its_failed_files_and_what_moved_since() {
        let state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(state.path());
        let ledger = state.path().join("test_results.db");
        let selected = state.path().join("selected");
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        let command = format!(
            "echo {{moved}} >> {} && grep -q good app/a.ts",
            shell_quote(&selected.to_string_lossy())
        );
        let config = format!(
            "[[tugtool.arc.surface]]\nname = \"app\"\npaths = [\"app/\", \"tests/\"]\ncheck = [{command:?}]\n"
        );
        let worktree = project(
            &root,
            &config,
            &[
                ("app/a.ts", "bad\n"),
                ("app/b.ts", "b\n"),
                ("tests/t1.test.ts", "t1\n"),
                ("tests/t2.test.ts", "t2\n"),
            ],
        );
        let last_selection = || {
            let text = std::fs::read_to_string(&selected).unwrap();
            let mut words: Vec<String> = text
                .lines()
                .last()
                .unwrap_or("")
                .split_whitespace()
                .map(str::to_string)
                .collect();
            words.sort();
            words
        };
        let call = Some("call-1");

        let red = memo_verify_in(&paths, &root, &ledger, false, call);
        assert_eq!(red.verdict, "red");
        assert_eq!(last_selection().len(), 4, "no record: the whole arc");

        // What the check's runner recorded under the call: one file failed,
        // named from the runner's own directory.
        let mut conn = test_ledger::open_ledger(&ledger).unwrap();
        let row = test_ledger::check_history(&conn, &worktree, &command, MemoRun::now())
            .unwrap()
            .newest
            .expect("the red is recorded");
        let run = test_ledger::TestRun {
            started_at: row.recorded_at,
            ended_at: row.recorded_at,
            run_root: worktree.to_string_lossy().into_owned(),
            branch: "tugarc/demo".to_string(),
            head_sha: row.head_sha.clone(),
            dirty: false,
            suite: "app-test".to_string(),
            session_id: None,
            tool_use_id: call.map(str::to_string),
            input_key: Some(row.input_key.clone()),
            command: "app-test (changed)".to_string(),
            exit_code: 1,
            wall_secs: 1.0,
        };
        let doc = test_ledger::JunitRun {
            tests: 2,
            failed: 1,
            skipped: 0,
            files: Vec::new(),
            failures: vec![test_ledger::JunitFailure {
                file: "t1.test.ts".to_string(),
                name: "t1".to_string(),
                classname: "t1.test.ts".to_string(),
                message: "expected good".to_string(),
                detail: String::new(),
            }],
        };
        test_ledger::record_run(&mut conn, &run, Some(&doc)).unwrap();
        drop(conn);

        std::fs::write(worktree.join("app/a.ts"), "good\n").unwrap();
        git(&worktree, &["add", "-A"]);
        git(&worktree, &["commit", "-m", "the fix"]);
        let fixed = memo_verify_in(&paths, &root, &ledger, false, call);
        assert_eq!(fixed.verdict, "verified");
        assert_eq!(last_selection(), ["app/a.ts", "tests/t1.test.ts"]);
        let ran = &surface_of(&fixed, "app").commands[0];
        assert_eq!(ran.reds, ["tests/t1.test.ts"]);
        assert_eq!(ran.reaching, ["app/a.ts"]);
        assert_eq!(ran.since_head.as_deref(), Some(row.head_sha.as_str()));
    }

    /// A red that recorded no failing file is not counted from: the check
    /// falls back to what it would have run without it.
    #[test]
    fn a_red_with_no_failing_file_on_record_runs_as_before() {
        let state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(state.path());
        let ledger = state.path().join("test_results.db");
        let selected = state.path().join("selected");
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        let command = format!(
            "echo {{moved}} >> {} && grep -q good app/a.ts",
            shell_quote(&selected.to_string_lossy())
        );
        let config = format!(
            "[[tugtool.arc.surface]]\nname = \"app\"\npaths = [\"app/\"]\ncheck = [{command:?}]\n"
        );
        let worktree = project(
            &root,
            &config,
            &[("app/a.ts", "bad\n"), ("app/b.ts", "b\n")],
        );
        assert_eq!(
            memo_verify_in(&paths, &root, &ledger, false, Some("call-1")).verdict,
            "red"
        );
        std::fs::write(worktree.join("app/a.ts"), "good\n").unwrap();
        git(&worktree, &["add", "-A"]);
        git(&worktree, &["commit", "-m", "the fix"]);
        let fixed = memo_verify_in(&paths, &root, &ledger, false, Some("call-1"));
        assert_eq!(fixed.verdict, "verified");
        let ran = &surface_of(&fixed, "app").commands[0];
        assert!(ran.reds.is_empty());
        assert_eq!(
            ran.since_head, None,
            "no green and no named red: nothing to count from"
        );
        let text = std::fs::read_to_string(&selected).unwrap();
        let last: Vec<&str> = text.lines().last().unwrap().split_whitespace().collect();
        assert_eq!(last.len(), 2, "the arc's whole path list");
    }

    #[test]
    fn a_runners_file_name_resolves_to_the_one_path_ending_in_it() {
        let tree: Vec<String> = ["tests/app-test/at1.test.ts", "a/x.ts", "b/x.ts", "top.ts"]
            .map(str::to_string)
            .to_vec();
        assert_eq!(
            resolve_in(&tree, "at1.test.ts").as_deref(),
            Some("tests/app-test/at1.test.ts")
        );
        assert_eq!(resolve_in(&tree, "top.ts").as_deref(), Some("top.ts"));
        assert_eq!(resolve_in(&tree, "x.ts"), None, "two paths end in it");
        assert_eq!(resolve_in(&tree, "gone.ts"), None);
    }

    /// A red verify says, of each failing test its checks recorded, what the
    /// base branch's record holds; a green one says nothing of the kind.
    #[test]
    fn a_red_verify_says_whose_red_each_failure_is() {
        let state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(state.path());
        let ledger = state.path().join("test_results.db");
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        let config = "[[tugtool.arc.surface]]\nname = \"src\"\npaths = [\"src/\"]\ncheck = [\"grep -q good src/a.rs\"]\n";
        let worktree = project(&root, config, &[("src/a.rs", "bad\n")]);
        let head = git(&worktree, &["rev-parse", "HEAD"]).trim().to_string();
        let base_branch = git(&root, &["rev-parse", "--abbrev-ref", "HEAD"])
            .trim()
            .to_string();

        // What the check's runner would have recorded: the base failed the
        // test two runs ago and still does, and this verify's run failed it.
        // The verify's run is stamped after the verify begins, as a real
        // child's is.
        let mut conn = test_ledger::open_ledger(&ledger).unwrap();
        let record = |conn: &mut rusqlite::Connection, branch: &str, sha: &str, at: i64| {
            let run = test_ledger::TestRun {
                started_at: at,
                ended_at: at,
                run_root: worktree.to_string_lossy().into_owned(),
                branch: branch.to_string(),
                head_sha: sha.to_string(),
                dirty: false,
                suite: "rust".to_string(),
                session_id: None,
                tool_use_id: None,
                input_key: None,
                command: "cargo nextest run".to_string(),
                exit_code: 1,
                wall_secs: 1.0,
            };
            let doc = test_ledger::JunitRun {
                tests: 1,
                failed: 1,
                skipped: 0,
                files: Vec::new(),
                failures: vec![test_ledger::JunitFailure {
                    file: "crate".to_string(),
                    name: "t::typed_keys".to_string(),
                    classname: String::new(),
                    message: "noResponder".to_string(),
                    detail: String::new(),
                }],
            };
            test_ledger::record_run(conn, &run, Some(&doc)).unwrap();
        };
        record(&mut conn, &base_branch, "base1", 1_000);
        record(&mut conn, &base_branch, "base2", 2_000);
        record(&mut conn, "tugarc/demo", &head, i64::MAX / 2);
        drop(conn);

        let red = memo_verify(&paths, &root, &ledger, false);
        assert_eq!(red.verdict, "red");
        assert_eq!(red.base_branch.as_deref(), Some(base_branch.as_str()));
        assert_eq!(red.reds.len(), 1);
        assert_eq!(red.reds[0].name, "t::typed_keys");
        assert_eq!(
            red.reds[0].base,
            tugtool_core::red_history::BaseRecord::Red {
                since_sha: "base1".to_string(),
                since_date: "1970-01-01".to_string(),
                runs: 2,
            }
        );
        let json = serde_json::to_value(&red).unwrap();
        assert_eq!(json["reds"][0]["onBase"], "red");

        std::fs::write(worktree.join("src/a.rs"), "good\n").unwrap();
        git(&worktree, &["add", "-A"]);
        git(&worktree, &["commit", "-m", "the fix"]);
        let green = memo_verify(&paths, &root, &ledger, false);
        assert_eq!(green.verdict, "verified");
        assert!(green.reds.is_empty() && green.base_branch.is_none());
    }

    /// `--fresh` runs every check whatever the record says, and still
    /// records what it ran.
    #[test]
    fn a_fresh_verify_runs_every_check() {
        let state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(state.path());
        let ledger = state.path().join("test_results.db");
        let counter = state.path().join("src.count");
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        let config = format!(
            "[[tugtool.arc.surface]]\nname = \"src\"\npaths = [\"src/\"]\ncheck = [{:?}]\n",
            counting(&counter)
        );
        project(&root, &config, &[("src/a.rs", "a\n")]);

        memo_verify(&paths, &root, &ledger, false);
        let fresh = memo_verify(&paths, &root, &ledger, true);
        assert_eq!(runs(&counter), 2);
        assert_eq!((fresh.checked, fresh.relied), (1, 0));
        assert!(!fresh.receipt.contains("relied"), "{}", fresh.receipt);
        // What the fresh run recorded is relied on next.
        let after = memo_verify(&paths, &root, &ledger, false);
        assert_eq!(runs(&counter), 2);
        assert_eq!(after.relied, 1);
    }

    /// A check that moves its own inputs while it runs is recorded nowhere,
    /// so it is never relied on: its key after is not the key it read.
    #[test]
    fn a_check_whose_key_moved_while_it_ran_records_nothing() {
        let state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(state.path());
        let ledger = state.path().join("test_results.db");
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        let config = "[[tugtool.arc.surface]]\nname = \"src\"\npaths = [\"src/\"]\ncheck = [\"echo more >> src/generated.txt\", \"true\"]\ninputs = [\"src/\"]\n";
        project(&root, config, &[("src/a.rs", "a\n")]);

        let report = memo_verify(&paths, &root, &ledger, false);
        assert_eq!(report.verdict, "verified");
        let conn = test_ledger::open_ledger(&ledger).unwrap();
        let rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM checks", [], |r| r.get(0))
            .unwrap();
        assert_eq!(
            rows, 0,
            "neither check is recorded: the first moved the key the surface started from"
        );
        let second = memo_verify(&paths, &root, &ledger, false);
        assert_eq!(second.relied, 0);
    }

    /// The checks a verify runs see their key, which a wrapped runner records
    /// on its run.
    #[test]
    fn a_check_runs_with_its_input_key_in_the_environment() {
        let state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(state.path());
        let ledger = state.path().join("test_results.db");
        let seen = state.path().join("seen-key");
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        let check = format!(
            "printf %s \"${}\" > {}",
            test_ledger::CHECK_INPUT_KEY_ENV,
            shell_quote(&seen.to_string_lossy())
        );
        let config = format!(
            "[[tugtool.arc.surface]]\nname = \"src\"\npaths = [\"src/\"]\ncheck = [{check:?}]\ninputs = [\"src/\"]\n"
        );
        let worktree = project(&root, &config, &[("src/a.rs", "a\n")]);
        memo_verify(&paths, &root, &ledger, false);
        let expected = crate::input_key::input_key(&worktree, &["src/".to_string()]).unwrap();
        assert_eq!(std::fs::read_to_string(&seen).unwrap(), expected);
    }

    #[test]
    fn status_json_carries_the_fit_and_omits_it_when_there_is_none() {
        let _state = tempfile::TempDir::new().unwrap();
        let paths = Paths::under(_state.path());
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        project(&root, GREEN, &[("src/a.rs", "a\n")]);

        let unverified =
            serde_json::to_value(crate::ops::status_in(&paths, &root, "demo").unwrap()).unwrap();
        assert!(
            unverified.get("fit").is_none(),
            "an arc nobody verified says nothing about the fit"
        );

        verify_in(&paths, &root, "demo", None, None).unwrap();
        let verified =
            serde_json::to_value(crate::ops::status_in(&paths, &root, "demo").unwrap()).unwrap();
        assert_eq!(verified["fit"]["current"], true);
        assert!(
            verified["fit"]["head"]
                .as_str()
                .is_some_and(|h| h.len() == 40)
        );
        assert!(
            verified["fit"]["base"]
                .as_str()
                .is_some_and(|b| b.len() == 40)
        );
    }
}
