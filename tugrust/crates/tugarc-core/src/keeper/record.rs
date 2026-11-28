//! The keeper's records: its log and its pins on a cycle, the settled keys
//! beside the records, the unanswered `cycle.keep` requests, and the tend
//! lock that holds for one run.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tugcore::instance::Paths;
use tugtool_core::paths::project_state_dir_at;
use tugtool_core::session::now_iso8601;

use crate::cycle::{hold_cycle, load};
use crate::error::ArcError;
use crate::record_lock::{Held, LockMode, hold};
use crate::record_version::Extra;
use crate::record_store::write_atomically;

/// A session, and the turn of it, a change rests on. An event with no turn,
/// such as a join, names its session alone.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Evidence {
    pub session: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turn: Option<u32>,
}

/// One change the keeper made to a cycle, as the cycle's log shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeeperAct {
    pub at: String,
    /// The change's kind: one of the change names, or `stale`.
    pub kind: String,
    /// The sentence the log shows, composed by the keeper's Rust, never by
    /// the model.
    pub what: String,
    /// The model's reason, at most 120 characters, when it gave one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub why: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub evidence: Vec<Evidence>,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
}

/// Unlisted work landed since the brief of some entry still ahead last
/// changed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StaleNote {
    pub at: String,
    /// The numbers of the unlisted entries that landed.
    #[serde(default)]
    pub landed: Vec<u32>,
    /// The ids of the briefs ahead that are older than one of those landings.
    #[serde(default)]
    pub briefs: Vec<String>,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
}

/// The outcome of the keeper's most recent run on a cycle, so a run that
/// failed or a change that was turned away is on the record rather than in a
/// log line alone.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeeperRun {
    pub at: String,
    /// `ran`, `failed` or `off`: whether the model was asked and answered.
    pub outcome: String,
    /// Why the run failed, for `failed`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// How many changes the model returned, and how many were applied.
    #[serde(default)]
    pub returned: usize,
    #[serde(default)]
    pub applied: usize,
    /// Every change dropped before apply or refused at it, with the reason.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rejected: Vec<RejectedChange>,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
}

/// A change the keeper did not make.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RejectedChange {
    /// The change's kind, or `unknown` for one the keeper does not make.
    pub change: String,
    /// `dropped` before apply, for evidence or a pin, or `refused` by the
    /// writer.
    pub how: String,
    pub reason: String,
}

/// The longest reason a rejected change keeps.
const REASON_LIMIT: usize = 200;

impl RejectedChange {
    pub fn new(change: &str, how: &str, reason: &str) -> RejectedChange {
        RejectedChange {
            change: change.to_string(),
            how: how.to_string(),
            reason: reason.chars().take(REASON_LIMIT).collect(),
        }
    }
}

/// Keep `run` as cycle `cycle_id`'s most recent keeper run. A cycle no longer
/// in this checkout has nothing to keep it on.
pub fn record_run(
    paths: &Paths,
    repo: &Path,
    cycle_id: &str,
    run: KeeperRun,
) -> Result<(), ArcError> {
    let Some(_held) = hold_cycle(paths, repo, cycle_id)? else {
        return Ok(());
    };
    let mut record = load(paths, repo, cycle_id)?;
    record.last_run = Some(run);
    crate::cycle::save_unmoved(&record)
}

/// A change the user said was wrong, which the keeper refuses to make again
/// on the same key.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeeperPin {
    pub at: String,
    /// The change's kind, or `stale`.
    pub change: String,
    pub key: String,
    pub evidence: Evidence,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
}

/// A queued arc the keeper or the user took off, the session whose list had
/// named it, and the brief it was queued with.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TakenOff {
    pub arc_name: String,
    pub session: String,
    /// The brief's record id. Absent on a mark made before it was kept,
    /// which holds for the arc under any brief.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub brief_id: Option<String>,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
}

/// What one keeper run tends: a cycle, or a stated list held with no cycle.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Subject {
    /// A cycle, by id.
    Cycle(String),
    /// The held statement of a session, by its uuid.
    Held(String),
}

impl Subject {
    /// The name its files go under: `cycle-<id>` or `held-<session>`.
    pub fn file_stem(&self) -> String {
        match self {
            Subject::Cycle(id) => format!("cycle-{id}"),
            Subject::Held(session) => format!("held-{session}"),
        }
    }
}

/// `<project_state_dir>/keeper`.
pub fn keeper_dir(paths: &Paths, repo: &Path) -> PathBuf {
    project_state_dir_at(paths, repo).join("keeper")
}

/// The lock held while a settled list is written.
const KEEPER_LOCK: &str = "keeper.lock";

/// A subject's settled list on disk.
#[derive(Debug, Default, Serialize, Deserialize)]
struct SettledFile {
    v: u32,
    #[serde(default)]
    settled: Vec<String>,
    #[serde(default)]
    at: String,
    /// The work-log id of the latest request to keep a completed run answered.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    answered: String,
}

pub(super) fn settled_path(paths: &Paths, repo: &Path, subject: &Subject) -> PathBuf {
    keeper_dir(paths, repo).join(format!("{}.json", subject.file_stem()))
}

fn read_settled_file(path: &Path) -> SettledFile {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

/// The concern keys the keeper has already settled for `subject`. A missing
/// or unreadable file is an empty list.
pub fn read_settled(paths: &Paths, repo: &Path, subject: &Subject) -> Vec<String> {
    read_settled_file(&settled_path(paths, repo, subject)).settled
}

/// Add `keys` to `subject`'s settled list, keeping each key once.
pub fn add_settled(
    paths: &Paths,
    repo: &Path,
    subject: &Subject,
    keys: &[String],
) -> Result<(), ArcError> {
    let dir = keeper_dir(paths, repo);
    fs::create_dir_all(&dir)
        .map_err(|e| ArcError::io("could not create the keeper's store", &dir, e))?;
    let _held = hold(&dir, KEEPER_LOCK, LockMode::Wait)?;
    let path = settled_path(paths, repo, subject);
    let mut file = read_settled_file(&path);
    let before = file.settled.len();
    for key in keys {
        if !file.settled.iter().any(|k| k == key) {
            file.settled.push(key.clone());
        }
    }
    if file.settled.len() == before && file.v == 1 {
        return Ok(());
    }
    file.v = 1;
    file.at = now_iso8601();
    let json = serde_json::to_string_pretty(&file)
        .map_err(|e| ArcError::Refused(format!("could not serialize the settled list: {e}")))?;
    write_atomically(&path, (json + "\n").as_bytes(), "keeper's settled list")
}

/// A request to keep a cycle no completed run has answered yet: a
/// `cycle.keep` line of the work log.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeepRequest {
    /// The work line's id.
    pub id: String,
    pub at: String,
    pub note: Option<String>,
    pub session: Option<String>,
    pub turn: Option<u32>,
}

/// Every request to keep `subject` that no completed run has answered,
/// oldest first. They are read from the work log, never held in memory, so a
/// run that failed, a switch that was off or a shutdown loses none of them.
/// A held list is never asked for.
pub fn unanswered_keeps(paths: &Paths, repo: &Path, subject: &Subject) -> Vec<KeepRequest> {
    let Subject::Cycle(id) = subject else {
        return Vec::new();
    };
    let answered = read_settled_file(&settled_path(paths, repo, subject)).answered;
    let path = crate::work_log::work_log_path(paths, repo);
    let text = fs::read_to_string(&path).unwrap_or_default();
    let keeps: Vec<crate::work_log::WorkLine> = crate::work_log::read_lines(&text)
        .into_iter()
        .filter(|l| l.kind == crate::work_log::WorkKind::CycleKeep)
        .filter(|l| matches!(&l.object, crate::work_log::WorkObject::Cycle { cycle, .. } if cycle == id))
        .collect();
    // The log is append-only, so the requests after the answered one are
    // the ones still open; an answered id the log no longer holds answers none.
    let after = keeps
        .iter()
        .position(|l| l.id == answered)
        .map_or(0, |at| at + 1);
    keeps
        .into_iter()
        .skip(after)
        .map(|l| KeepRequest {
            note: l
                .detail
                .get("note")
                .and_then(serde_json::Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string),
            at: l.at,
            id: l.id,
            session: l.session,
            turn: l.turn,
        })
        .collect()
}

/// Mark every request to keep `subject` up to the one with work-line id `id`
/// answered. Only a run that completed calls this.
pub fn mark_answered(
    paths: &Paths,
    repo: &Path,
    subject: &Subject,
    id: &str,
) -> Result<(), ArcError> {
    let dir = keeper_dir(paths, repo);
    fs::create_dir_all(&dir)
        .map_err(|e| ArcError::io("could not create the keeper's store", &dir, e))?;
    let _held = hold(&dir, KEEPER_LOCK, LockMode::Wait)?;
    let path = settled_path(paths, repo, subject);
    let mut file = read_settled_file(&path);
    if file.answered == id {
        return Ok(());
    }
    file.v = 1;
    file.answered = id.to_string();
    file.at = now_iso8601();
    let json = serde_json::to_string_pretty(&file)
        .map_err(|e| ArcError::Refused(format!("could not serialize the settled list: {e}")))?;
    write_atomically(&path, (json + "\n").as_bytes(), "keeper's settled list")
}

/// Hold `subject` for the whole of one keeper run, so two Tug instances that
/// both woke for one line tend it one after the other. Taken before any
/// record lock and never under one.
pub fn hold_tend(paths: &Paths, repo: &Path, subject: &Subject) -> Result<Held, ArcError> {
    let dir = keeper_dir(paths, repo);
    fs::create_dir_all(&dir)
        .map_err(|e| ArcError::io("could not create the keeper's store", &dir, e))?;
    let held = hold(
        &dir,
        &format!("{}.tend.lock", subject.file_stem()),
        LockMode::Wait,
    )?;
    held.ok_or_else(|| ArcError::Refused("the keeper's tend lock was not taken".into()))
}
