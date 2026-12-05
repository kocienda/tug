//! The statement store: each session line's latest statement, kept as
//! `<project_state_dir>/statements/<line>.json`.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use tugcore::instance::Paths;
use tugtool_core::paths::project_state_dir_at;

use super::parse::*;

/// The statement record's format version.
pub const STATEMENT_VERSION: u32 = 1;

/// The directory of statement records in the project state dir.
const STATEMENTS_DIR: &str = "statements";

/// The lock every apply of a statement holds for its whole length.
pub(super) const STATEMENTS_LOCK: &str = "statements.lock";

/// One arc of a statement record: the arc as stated, its brief's record id,
/// and where it went. `cycle` and `n` are absent on a held arc.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecordedArc {
    pub name: String,
    pub brief: String,
    pub brief_id: String,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub after: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cycle: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub n: Option<u32>,
}

impl RecordedArc {
    /// Whether the arc is held: stated, and placed on no cycle.
    pub fn is_held(&self) -> bool {
        self.cycle.is_none()
    }
}

/// A session line's latest statement, as `<project_state_dir>/statements/<line>.json`
/// keeps it. A held arc is held here and nowhere else.
///
/// The record belongs to the line, never to one segment of it: a rotation or
/// a `/cd` fork goes on stating into the same record, and `stated_by` names
/// every segment that has.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StatementRecord {
    pub v: u32,
    /// The segment that stated the list most recently.
    pub session: String,
    /// The id the line's record is filed under: the first of its segments
    /// to state a list. Absent on a record written before the key, whose
    /// file is named for `session`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line: Option<String>,
    /// Every segment of the line that has stated into the record.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub stated_by: Vec<String>,
    #[serde(default)]
    pub turn: Option<u32>,
    pub at: String,
    pub source: Source,
    pub arcs: Vec<RecordedArc>,
}

impl StatementRecord {
    /// The id the record is filed under.
    pub fn key(&self) -> &str {
        self.line.as_deref().unwrap_or(&self.session)
    }

    /// Whether `id` is the record's key or a segment that stated into it.
    pub fn is_stated_by(&self, id: &str) -> bool {
        self.key() == id || self.session == id || self.stated_by.iter().any(|s| s == id)
    }

    /// The arcs of the record that are held.
    pub fn held(&self) -> impl Iterator<Item = &RecordedArc> {
        self.arcs.iter().filter(|a| a.is_held())
    }

    /// The record read back as the statement it keeps.
    pub fn statement(&self) -> Statement {
        Statement {
            arcs: self
                .arcs
                .iter()
                .map(|a| StatedArc {
                    name: a.name.clone(),
                    brief: a.brief.clone(),
                    label: a.label.clone(),
                    after: a.after.clone(),
                })
                .collect(),
            source: self.source,
        }
    }
}

/// How a stated arc stood against the cycles when the statement was applied.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Class {
    /// An arc that is open or has joined carries its entry.
    Carried,
    /// Its entry was stated by another session, or queued by hand.
    Foreign,
    /// Its entry was stated by this session.
    Mine,
    /// No entry is named for it.
    New,
}

/// Where one stated arc went.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "outcome", rename_all = "lowercase")]
pub enum ArcOutcome {
    /// Queued as entry `n` of the cycle: named, added, or already there.
    Queued { cycle: String, n: u32 },
    /// Left exactly as it was: an entry the statement may not move.
    Untouched { cycle: String, n: u32 },
    /// Placed nowhere: none of the statement's arcs is on a cycle.
    Held,
    /// Not applied, for the reason given.
    Skipped { reason: String },
}

/// One stated arc's class and outcome.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ArcResult {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub class: Option<Class>,
    #[serde(flatten)]
    pub outcome: ArcOutcome,
}

/// What an apply did as a whole.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum StatedStatus {
    /// Nothing was recorded: a private session, no session, or no arc left.
    Unrecorded,
    /// The statement is the one stored and moved nothing.
    Unchanged,
    /// The statement was recorded, with its work-log line.
    Stated,
    /// The statement was refused whole and nothing was written: it named a
    /// brief twice, held a brief another arc carries, or its waits loop.
    Refused,
}

/// What [`state_arcs`] did: per arc its class and outcome, and per cycle the
/// names it removed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Stated {
    pub status: StatedStatus,
    pub arcs: Vec<ArcResult>,
    pub removed: BTreeMap<String, Vec<String>>,
    pub warnings: Vec<String>,
    /// Why the statement was refused, when it was.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub refused: Option<String>,
}

/// `<project_state_dir>/statements`.
pub fn statements_dir(paths: &Paths, repo: &Path) -> PathBuf {
    project_state_dir_at(paths, repo).join(STATEMENTS_DIR)
}

/// Whether `session` can name a statement record: a uuid's characters,
/// lowercase hex and hyphens, at most 36 of them.
pub(super) fn valid_session_id(session: &str) -> bool {
    !session.is_empty()
        && session.len() <= 36
        && session
            .chars()
            .all(|c| matches!(c, '0'..='9' | 'a'..='f' | '-'))
}

/// The stored statement of the line `session` is a segment of, when there is
/// one: the record filed under `session`, else the one it stated into.
pub fn read_statement(paths: &Paths, repo: &Path, session: &str) -> Option<StatementRecord> {
    line_record(paths, repo, &[session])
}

/// The record of the line any of `ids` belongs to: the one filed under the
/// first id that names a file, else the most recent that one of them stated
/// into.
pub(super) fn line_record(paths: &Paths, repo: &Path, ids: &[&str]) -> Option<StatementRecord> {
    let ids: Vec<&str> = ids
        .iter()
        .copied()
        .filter(|s| valid_session_id(s))
        .collect();
    let dir = statements_dir(paths, repo);
    for id in &ids {
        if let Some(record) = fs::read_to_string(dir.join(format!("{id}.json")))
            .ok()
            .and_then(|text| serde_json::from_str::<StatementRecord>(&text).ok())
        {
            return Some(record);
        }
    }
    statements(paths, repo)
        .into_iter()
        .filter(|r| ids.iter().any(|id| r.is_stated_by(id)))
        .max_by(|a, b| a.at.cmp(&b.at))
}

/// Every statement record of this checkout, by session.
pub fn statements(paths: &Paths, repo: &Path) -> Vec<StatementRecord> {
    let Ok(read) = fs::read_dir(statements_dir(paths, repo)) else {
        return Vec::new();
    };
    let mut all: Vec<StatementRecord> = read
        .filter_map(|e| e.ok())
        .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
        .filter_map(|e| fs::read_to_string(e.path()).ok())
        .filter_map(|text| serde_json::from_str(&text).ok())
        .collect();
    all.sort_by(|a, b| a.key().cmp(b.key()));
    all
}
