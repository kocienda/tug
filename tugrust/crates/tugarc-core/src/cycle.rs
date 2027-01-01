//! The cycle record: a container of related arcs, briefs and sketches.
//!
//! A cycle is one file beside the sketch store:
//!
//! ```text
//! <project_state_dir>/cycles/<id>/cycle.json
//! ```
//!
//! The id is eight lowercase hex characters, unique across every checkout's
//! `cycles/` under the data root, minted the way sketch ids are. A cycle holds
//! numbered **entries** and lettered **sketches**, the sketch store's own ids.
//! An entry is one brief, and at most one arc once that brief's arc opens; or
//! a stub, work promised and not yet briefed; or a spike or a checklist, named
//! by its own record's id ([`EntryWork`]), which no arc runs on. Entries
//! are numbered 1, 2, 3 and sketches lettered A, B, C in the order added, and
//! neither is ever renumbered or re-lettered. One that will never run is
//! marked dropped by hand and stays where it is. The one removal is a queued
//! entry a session's statement added and a later statement of that session
//! no longer names ([`crate::statement`]); its number is never given again.
//!
//! An entry links its arc by name and generation start, the same shape a
//! sketch links its arc, because an arc name is unique only within one
//! generation. How far an entry has got is never stored: it is derived from
//! the arc log each time the record is read, and so is whether the cycle is
//! finished: every entry settled and no sketch still pending.
//!
//! Two facts about a whole cycle are stored, because only the user knows
//! them. Shelved is the statement that its work can wait: a shelved cycle is
//! open and keeps every entry and sketch as it was, and is left out of view
//! until it is unshelved by hand or by work being added to it. Completed is
//! the move of a finished cycle to Completed: a finished cycle is closed once
//! it is moved, or when nothing on it landed ([`cycle_closed`]).

use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};
use tugcore::instance::Paths;
use tugtool_core::paths::project_state_dir_at;
use tugtool_core::session::now_iso8601;

use crate::arc::{ArcStageLine, generation_stages, read_arc_in};
use crate::error::ArcError;
use crate::keeper::{KeeperAct, KeeperPin, KeeperRun, StaleNote, TakenOff};
use crate::log::{
    ArcFate, ArcLogIndex, ArcLogLines, arc_fates, generation_started_at, is_terminal,
    split_log_line, validate_arc_name,
};
use crate::ops::main_repo_root;
use crate::record_lock::{LockMode, hold};
use crate::record_store::{self, canonical_dir, project_dir_of, valid_id, write_atomically};
use crate::record_version::{BASE_VERSION, Extra, refuse_newer, unversioned};
use crate::sketch::find_sketch;
#[cfg(test)]
use crate::work_log::Privacy;
use crate::work_log::{self, By, WorkKind, WorkObject};
use crate::work_state::{WorkRecord, WorkRecords, suggested_drops, wait_met, work_records};

/// The record file in a cycle's directory.
pub const CYCLE_JSON: &str = "cycle.json";

/// The arc an entry is tied to: its name and its generation's start. The same
/// shape as a sketch's arc link.
pub type CycleArc = crate::sketch::SketchArc;

/// The record of its own an entry links in place of a brief.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum EntryWork {
    /// A question ([`crate::spike_record`]).
    Spike { id: String },
    /// A list of small things to do ([`crate::checklist`]).
    Checklist { id: String },
}

impl EntryWork {
    /// The linked record's id.
    pub fn id(&self) -> &str {
        match self {
            EntryWork::Spike { id } | EntryWork::Checklist { id } => id,
        }
    }

    /// The kind of entry it makes.
    pub fn kind(&self) -> EntryKind {
        match self {
            EntryWork::Spike { .. } => EntryKind::Spike,
            EntryWork::Checklist { .. } => EntryKind::Checklist,
        }
    }
}

/// What an entry is. A number names one thing on a cycle whatever its kind.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EntryKind {
    /// A brief, and the arc that runs on it.
    Arc,
    /// Work a brief promised and no brief of its own carries yet.
    Stub,
    Spike,
    Checklist,
}

impl EntryKind {
    /// The kind's name, as its serde form writes it.
    pub fn as_str(self) -> &'static str {
        match self {
            EntryKind::Arc => "arc",
            EntryKind::Stub => "stub",
            EntryKind::Spike => "spike",
            EntryKind::Checklist => "checklist",
        }
    }
}

/// One entry: a brief, and the arc that carries it once it is opened; or one
/// of the other kinds of work ([`CycleEntry::kind`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CycleEntry {
    /// The entry's number, from 1, in the order added.
    pub n: u32,
    /// The brief's path, relative to the project root: a display cache,
    /// refreshed from the brief record whenever the core writes the entry.
    pub brief: String,
    /// The brief record's id: the link every comparison goes through.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub brief_id: String,
    /// The checkout the brief belongs to, canonical, when it is not the
    /// cycle's own: `brief` is relative to its root, its record is in its
    /// store, and the entry's arc runs there. Absent for the cycle's own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
    /// The arc this entry was queued for, or the arc that carries it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub arc_name: Option<String>,
    /// A short label a person gave the queued arc.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// The session, and its turn, that stated the queued arc.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stated_by: Option<StatedBy>,
    /// Whether the entry was put on the cycle as planned work. An entry added
    /// because an arc opened on work no entry held is unlisted: it waits on
    /// nothing and is not counted against the run.
    #[serde(default = "listed_by_default")]
    pub listed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub arc: Option<CycleArc>,
    /// The entries this one waits on, by number.
    #[serde(default)]
    pub waits: Vec<u32>,
    /// The letters of the cycle's sketches this entry came from.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub from: Vec<String>,
    /// Free text, for a gate that is not an entry.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    pub added: String,
    /// When the entry was dropped by hand, as one that will never run. The
    /// one stored fact about how far an entry has got, because only the user
    /// knows it; an arc that is open or joined outranks it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dropped: Option<String>,
    /// The name a stated list used for this entry's arc, when the arc opened
    /// under another name and the keeper matched the two.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub listed_as: Option<String>,
    /// The cycle this entry was moved from, when the keeper adopted it onto
    /// the run its arc landed in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub adopted_from: Option<String>,
    /// The work a brief promised and no brief of its own carries yet. An
    /// entry holding one is a stub: it has no brief, holds its cycle open,
    /// never reads ready, and becomes an ordinary entry when a brief is
    /// recorded for it. A record written under an earlier name is read as
    /// this field and written back under its own.
    #[serde(
        default,
        alias = "promise",
        alias = "owed",
        skip_serializing_if = "Option::is_none"
    )]
    pub stub: Option<Stub>,
    /// A short label that sorts the entry among its neighbours, such as the
    /// stage of a roadmap it belongs to. Stored because nobody can derive it;
    /// bounded by [`group_label`]. A filled entry keeps it as history.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    /// Records outside this cycle the entry waits on, beside its numbered
    /// waits: a brief, another cycle's entry, or a sketch
    /// ([`crate::waits::Wait`]), each met when that record's work has landed.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub waits_on: Vec<crate::waits::Wait>,
    /// The spike or checklist this entry is, by its own record's id. Such an
    /// entry has no brief, no stub and no arc. Absent on every other entry.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub work: Option<EntryWork>,
    /// The id of the brief an entry that is a spike was written up in. Read
    /// from the spike's record when the cycle is read, never stored: the
    /// spike is what holds the link.
    #[serde(skip)]
    pub written_in: Option<String>,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
}

/// What a stub holds in place of a brief: the brief that promised it, and
/// the work in a few words.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Stub {
    /// The promising brief's path: a display cache, as an entry's is.
    pub brief: String,
    /// The promising brief's record id.
    pub brief_id: String,
    /// The work, as the user or a session stated it. Read from `piece` in a
    /// record written before the field had this name.
    #[serde(alias = "piece")]
    pub text: String,
    /// The session writing this entry's brief, once `/brief <cycle>/<n>`
    /// took it up ([`take_stub`]). It goes with the stub when the
    /// brief is recorded, and a reader shows it only while that session is
    /// live, so a session closed mid-brief leaves the entry to be taken
    /// again.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub taken: Option<Taken>,
}

/// Who took up a stub, and when.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Taken {
    /// The session writing the brief: its full uuid.
    pub session: String,
    /// When it took the entry up.
    pub at: String,
}

/// Every entry written before the mark existed was planned work.
fn listed_by_default() -> bool {
    true
}

impl Default for CycleEntry {
    fn default() -> Self {
        CycleEntry {
            n: 0,
            brief: String::new(),
            brief_id: String::new(),
            project: None,
            arc_name: None,
            label: None,
            stated_by: None,
            listed: true,
            arc: None,
            waits: Vec::new(),
            from: Vec::new(),
            note: None,
            added: String::new(),
            dropped: None,
            listed_as: None,
            adopted_from: None,
            stub: None,
            group: None,
            waits_on: Vec::new(),
            work: None,
            written_in: None,
            extra: Extra::new(),
        }
    }
}

impl CycleEntry {
    /// Whether brief `id` is what the entry carries: its own brief, or the
    /// one its spike was written up in.
    pub fn of_brief(&self, id: &str) -> bool {
        !id.is_empty() && (self.brief_id == id || self.written_in.as_deref() == Some(id))
    }

    /// The entry's brief on disk, for a cycle of the checkout at `cycle`.
    pub fn brief_file(&self, cycle: &Path) -> PathBuf {
        self.project
            .as_deref()
            .map_or(cycle, Path::new)
            .join(&self.brief)
    }

    /// Make the entry `work`, in place of the brief or the stub it was.
    /// `written_in` is the brief a spike was written up in.
    pub(crate) fn becomes(&mut self, work: EntryWork, written_in: Option<String>) {
        self.brief = String::new();
        self.brief_id = String::new();
        self.project = None;
        self.stub = None;
        // No arc runs on it, so none is queued on it.
        self.arc_name = None;
        self.stated_by = None;
        self.listed_as = None;
        self.work = Some(work);
        self.written_in = written_in;
    }

    /// What the entry is.
    pub fn kind(&self) -> EntryKind {
        match &self.work {
            Some(work) => work.kind(),
            None if self.stub.is_some() => EntryKind::Stub,
            None => EntryKind::Arc,
        }
    }

    /// Why no arc runs on this entry, when it is a spike or a checklist.
    fn no_arc(&self, cycle: &str) -> Option<String> {
        let how = match self.work.as_ref()? {
            EntryWork::Spike { .. } => "a spike: a question is answered, never run as an arc",
            EntryWork::Checklist { .. } => {
                "a checklist: its items are checked, and it is never run as an arc"
            }
        };
        Some(format!("entry {} of cycle {cycle} is {how}", self.n))
    }
}

/// Who stated a queued arc: a session and, when known, its turn.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StatedBy {
    pub session: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turn: Option<u32>,
    /// Whether the statement added the entry, rather than naming one the
    /// brief skill had recorded. A statement that no longer names the arc
    /// removes an entry it added and returns one it named to what it was.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub added: bool,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
}

/// The version a cycle's record takes when one of its sketches first holds a
/// lineage field ([`CycleSketch::follows`], `proposal` or `confirmed`). The
/// rule about those fields is kept by this writer, so a binary that predates
/// the rule reads such a cycle and is refused when it tries to save it.
pub const LINEAGE_VERSION: u32 = 2;

/// The version a cycle's record takes when it first holds a spike or a
/// checklist ([`CycleEntry::work`]).
pub const WORK_VERSION: u32 = 3;

/// A model's statement that a sketch is a want of its own, for the user to
/// confirm or decline.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SketchProposal {
    /// Why, in one sentence.
    pub reason: String,
    /// The session that proposed it, or the keeper; absent when that session
    /// is private or its privacy is unknown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<String>,
    pub at: String,
    /// When the user declined it. A declined proposal stays on the record so
    /// the same proposal is never raised again.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub declined: Option<String>,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
}

/// The user's confirmation that a sketch is a want of its own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SketchConfirmation {
    /// The reason of the proposal that was confirmed.
    pub reason: String,
    pub at: String,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
}

/// One sketch on a cycle: the sketch store's id under the cycle's letter.
///
/// Every sketch after a cycle's first either follows an earlier one or was
/// confirmed by the user as a want of its own. A sketch's want is the sketch
/// at the head of the line it follows ([`want_of`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CycleSketch {
    pub letter: String,
    pub id: String,
    /// The brief that wrote this sketch up, when that brief led to further
    /// briefs and has no arc of its own. It is a link to the sketch, never
    /// an entry: an entry with no arc would read as ready forever.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub brief: Option<String>,
    /// The record id of that brief: the link, beside the path it caches.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub brief_id: Option<String>,
    pub added: String,
    /// When the sketch was dropped by hand, as one no entry will come from.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dropped: Option<String>,
    /// The letter of the earlier sketch this one follows. The writer chooses
    /// it when the sketch is added; only a confirmation removes it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub follows: Option<String>,
    /// A proposal that this sketch is a want of its own, pending or declined.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proposal: Option<SketchProposal>,
    /// Set when the user confirmed this sketch as a want of its own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confirmed: Option<SketchConfirmation>,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
}

/// A cycle's record: its `cycle.json`, and where it lies.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CycleRecord {
    /// The record's version ([`crate::record_version`]); 1 when absent.
    #[serde(default = "unversioned")]
    pub version: u32,
    pub id: String,
    pub name: String,
    pub created: String,
    /// When the record was last written; what a listing orders by.
    pub updated: String,
    /// The checkout the cycle belongs to, canonical ([L29]).
    pub project_dir: String,
    /// The session that created the cycle, when one was known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created_by: Option<String>,
    /// The cycle's emblem: the id of one of the deck's hundred, which every
    /// arc on the cycle wears beside its lane number. Given out by tugcast,
    /// unique among everything open; absent until it is given.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub emblem: Option<String>,
    /// The series hue 1 to 8 the emblem wears; absent for the ink.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tint: Option<u8>,
    #[serde(default)]
    pub entries: Vec<CycleEntry>,
    #[serde(default)]
    pub sketches: Vec<CycleSketch>,
    /// The number the next entry is given. A removed entry's number is never
    /// given again, so this runs past every number the record has held.
    #[serde(default)]
    pub next_n: u32,
    /// The keeper's log of what it changed on this cycle, oldest first.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub acts: Vec<KeeperAct>,
    /// Set while unlisted work has landed since a brief still ahead last
    /// changed; cleared when there is none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stale: Option<StaleNote>,
    /// Changes the user said the keeper must not make again.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pins: Vec<KeeperPin>,
    /// Queued arcs the keeper took off, so an identical restatement of the
    /// list that named them does not bring them back.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub taken_off: Vec<TakenOff>,
    /// The cycle this record's one entry was adopted by. A record with this
    /// set and no entries is closed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub moved_to: Option<String>,
    /// When the cycle was shelved by hand: set aside whole, with nothing
    /// dropped. Stored, because only the user knows it; closed never reads
    /// it. Cleared by [`unshelve_cycle`] and by any write that adds work.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shelved: Option<String>,
    /// When the user moved the finished cycle to Completed. Stored, because
    /// only the user knows it, and read only against when the cycle last
    /// finished ([`cycle_closed`]): a mark older than that is stale and
    /// counts for nothing, so work added after the move needs no write to
    /// undo it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub completed: Option<String>,
    /// Whether the record has been read under the rule that a finished cycle
    /// waits for the user's move to Completed. A record written before that
    /// rule lacks it, and the first read stamps such a cycle that is already
    /// finished with something landed `completed` at its finish time
    /// ([`stamp_completion`]), so no cycle closed under the old rule
    /// reappears among the open ones. A new record holds it from the start.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub completion_rule: bool,
    /// The outcome of the keeper's most recent run on this cycle.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_run: Option<KeeperRun>,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
    /// The record's directory. Read from where it was found, never stored.
    #[serde(skip)]
    pub dir: PathBuf,
}

impl CycleRecord {
    /// The entry numbered `n`.
    pub fn entry(&self, n: u32) -> Option<&CycleEntry> {
        self.entries.iter().find(|e| e.n == n)
    }
}

/// What a new entry carries, before it is numbered.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct NewEntry {
    /// The entry's brief; empty for one that is `work`.
    pub brief: String,
    /// The spike or checklist the entry is, in place of a brief.
    pub work: Option<EntryWork>,
    pub waits: Vec<u32>,
    pub from: Vec<String>,
    pub note: Option<String>,
    /// The arc the entry is queued for.
    pub arc_name: Option<String>,
    pub label: Option<String>,
    pub stated_by: Option<StatedBy>,
    /// `Some(false)` for an entry nobody listed; `None` is listed.
    pub listed: Option<bool>,
}

/// `<project_state_dir>/cycles`.
pub fn cycle_root(paths: &Paths, repo: &Path) -> PathBuf {
    project_state_dir_at(paths, repo).join("cycles")
}

/// Create a cycle named `name` in this checkout, written by `created_by`.
pub fn create_cycle(
    paths: &Paths,
    repo: &Path,
    name: &str,
    created_by: Option<&str>,
) -> Result<CycleRecord, ArcError> {
    let record = new_cycle(paths, repo, name, created_by)?;
    write_record(&record)?;
    Ok(record)
}

/// A cycle named `name` for this checkout, minted and built but not yet
/// written. A placement that starts a cycle builds the whole record first
/// and writes it once, so a refusal on the way leaves no empty cycle.
fn new_cycle(
    paths: &Paths,
    repo: &Path,
    name: &str,
    created_by: Option<&str>,
) -> Result<CycleRecord, ArcError> {
    let name = name.trim();
    if name.is_empty() {
        return Err(ArcError::Refused("a cycle needs a name".into()));
    }
    let id = mint_id(paths);
    let now = now_iso8601();
    let record = CycleRecord {
        version: BASE_VERSION,
        extra: Extra::new(),
        dir: cycle_root(paths, repo).join(&id),
        id,
        name: name.to_string(),
        created: now.clone(),
        updated: now,
        project_dir: project_dir_of(repo),
        created_by: created_by
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from),
        emblem: None,
        tint: None,
        entries: Vec::new(),
        sketches: Vec::new(),
        next_n: 1,
        acts: Vec::new(),
        stale: None,
        pins: Vec::new(),
        taken_off: Vec::new(),
        moved_to: None,
        shelved: None,
        completed: None,
        completion_rule: true,
        last_run: None,
    };
    Ok(record)
}

/// Rename cycle `id`, keeping its id, and return the record as written.
///
/// A cycle is renamed only by hand: the skills name a cycle once, when they
/// create it, and never call this on their own judgment. An empty name is
/// refused.
pub fn rename_cycle(
    paths: &Paths,
    repo: &Path,
    id: &str,
    name: &str,
) -> Result<CycleRecord, ArcError> {
    let name = name.trim();
    if name.is_empty() {
        return Err(ArcError::Refused("a cycle needs a name".into()));
    }
    let _held = hold_cycle(paths, repo, id)?;
    let mut record = load(paths, repo, id)?;
    record.name = name.to_string();
    save(&mut record)?;
    Ok(record)
}

/// Give cycle `id` its emblem, unless it already has one, and return the
/// emblem the record wears afterwards.
///
/// tugcast is the one giver, the first time it projects a cycle with none;
/// nothing else calls this. A cycle that gained an emblem since the caller
/// read it keeps that one, so two projections racing over one cycle give it
/// one emblem. The write leaves `updated` where it was: an emblem is not
/// work, and a listing ordered by `updated` must not move for one.
pub fn give_emblem(paths: &Paths, repo: &Path, id: &str, emblem: &str) -> Result<String, ArcError> {
    let _held = hold_cycle(paths, repo, id)?;
    let mut record = load(paths, repo, id)?;
    // An emblem the set no longer holds (a retired id) is worn by nobody.
    if let Some(worn) = record
        .emblem
        .clone()
        .filter(|e| tugcore::emblems::is_emblem(e))
    {
        return Ok(worn);
    }
    record.emblem = Some(emblem.to_string());
    save_unmoved(&record)?;
    Ok(emblem.to_string())
}

/// Set cycle `id`'s look by hand: its emblem, one of the hundred, and its
/// tint, a series hue 1 to 8 or `None` for the ink. Returns the record as
/// written.
///
/// This is a person's choice, from the picker or the command line, so it is
/// written whatever the cycle wore before, and two open cycles may share an
/// emblem by choice. Like the emblem given at a projection, it leaves
/// `updated` where it was: a look is not work. An id that is not one of the
/// hundred and a tint outside the eight hues are refused.
pub fn set_look(
    paths: &Paths,
    repo: &Path,
    id: &str,
    emblem: &str,
    tint: Option<u8>,
) -> Result<CycleRecord, ArcError> {
    if !tugcore::emblems::is_emblem(emblem) {
        return Err(ArcError::Refused(format!(
            "`{emblem}` is not one of the hundred emblems"
        )));
    }
    if let Some(t) = tint
        && !(1..=tugcore::emblems::EMBLEM_TINTS).contains(&t)
    {
        return Err(ArcError::Refused(format!(
            "a tint is 1 to {}, or none for the ink",
            tugcore::emblems::EMBLEM_TINTS
        )));
    }
    let _held = hold_cycle(paths, repo, id)?;
    let mut record = load(paths, repo, id)?;
    record.emblem = Some(emblem.to_string());
    record.tint = tint;
    save_unmoved(&record)?;
    Ok(record)
}

/// Where a brief sits on a cycle: an entry that holds it, or a sketch it
/// wrote up.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BriefFound {
    /// The cycle's id.
    pub id: String,
    /// The entry that holds the brief, when one does.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub n: Option<u32>,
    /// The letter of the sketch the brief wrote up, when no entry holds it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub letter: Option<String>,
    /// The letters a new entry for the brief comes from, when every entry
    /// that holds it already has an arc, open or joined: the brief is being
    /// run again, and the run is a new entry.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub from: Vec<String>,
}

/// The cycle in this checkout that holds brief `brief`, named relative to
/// the project root: through an entry that holds it, or through a sketch
/// that carries it as the brief that wrote it up.
///
/// The path is resolved to its brief record first and every comparison is by
/// the record's id, so a brief that was renamed is still found; a path no
/// record answers for finds nothing.
///
/// The most recently changed cycle is asked first. Within a cycle the
/// earliest entry that can still take an arc answers: one with no arc, or
/// one whose arc was discarded. When every entry holding the brief already
/// has an arc, open or joined, no entry answers and `from` carries the
/// letters of the latest of them, for the new entry another run of the
/// brief is. A sketch answers only when no entry holds the brief. `None`
/// when neither does on any cycle.
pub fn find_by_brief(paths: &Paths, repo: &Path, brief: &str) -> Option<BriefFound> {
    let wanted = normal_brief(brief);
    if wanted.is_empty() {
        return None;
    }
    let id = crate::brief::resolve_anywhere(paths, repo, wanted)?.id;
    let log_path = tugtool_core::paths::arc_log_path_at(paths, repo);
    let log = fs::read_to_string(&log_path).unwrap_or_default();
    cycles(paths, repo).into_iter().find_map(|record| {
        let holding: Vec<&CycleEntry> = record.entries.iter().filter(|e| e.of_brief(&id)).collect();
        let free = holding
            .iter()
            .filter(|e| !is_carried(&log, e))
            .map(|e| e.n)
            .min();
        let letter = || {
            record
                .sketches
                .iter()
                .find(|s| s.brief_id.as_deref() == Some(id.as_str()))
                .map(|s| s.letter.clone())
        };
        let (n, letter, from) = match (free, holding.iter().max_by_key(|e| e.n)) {
            (Some(n), _) => (Some(n), None, Vec::new()),
            (None, Some(last)) => (None, None, last.from.clone()),
            (None, None) => (None, Some(letter()?), Vec::new()),
        };
        Some(BriefFound {
            id: record.id.clone(),
            n,
            letter,
            from,
        })
    })
}

/// Whether an arc already carries `entry`: its linked generation is open or
/// ended in a join. A discarded link is history, and leaves the entry free.
pub(crate) fn is_carried(log: &str, entry: &CycleEntry) -> bool {
    entry.arc.as_ref().is_some_and(|link| {
        matches!(
            link_status(log, link),
            LinkStatus::Open | LinkStatus::Joined
        )
    })
}

/// Whether `entry`'s arc link is a generation that ended in a discard.
fn is_discarded(log: &str, entry: &CycleEntry) -> bool {
    entry
        .arc
        .as_ref()
        .is_some_and(|link| link_status(log, link) == LinkStatus::Discarded)
}

/// The cycle in this checkout that holds sketch `sketch_id`, with the
/// letter it holds it under, the most recently changed cycle first. This is
/// how a brief finds its cycle from the sketch it comes from, never from the
/// session that writes it.
pub fn find_by_sketch(paths: &Paths, repo: &Path, sketch_id: &str) -> Option<BriefFound> {
    let wanted = sketch_id.trim();
    if wanted.is_empty() {
        return None;
    }
    cycles(paths, repo).into_iter().find_map(|record| {
        let letter = record
            .sketches
            .iter()
            .find(|s| s.id == wanted)
            .map(|s| s.letter.clone())?;
        Some(BriefFound {
            id: record.id.clone(),
            n: None,
            letter: Some(letter),
            from: Vec::new(),
        })
    })
}

/// A brief path in the one spelling entries are compared in: trimmed, with
/// any leading `./` taken off.
pub(crate) fn normal_brief(brief: &str) -> &str {
    let mut path = brief.trim();
    while let Some(rest) = path.strip_prefix("./") {
        path = rest;
    }
    path
}

/// An entry that holds a brief against another arc.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BriefHolder {
    /// The cycle the holding entry is on.
    pub cycle: String,
    /// The holding entry's number.
    pub n: u32,
    /// The arc that holds it: the linked arc when one is open or joined,
    /// else the name it was queued under.
    pub arc: String,
    /// Whether that arc is open or joined (false: queued, not yet opened).
    pub opened: bool,
}

/// A predicate over an entry that answers true for one that holds nothing,
/// because the caller is about to replace it.
pub type Released<'a> = &'a dyn Fn(&CycleRecord, &CycleEntry, EntryState) -> bool;

/// Whether `entry`, in state `state`, holds its brief against arc `arc`,
/// regardless of which brief that is.
///
/// Every arc has a brief of its own, so an entry spends its brief while an
/// arc is open on it, once its arc has joined, and while it is queued under
/// a name and not yet opened. A dropped entry, or one whose arc was
/// discarded, will never run and holds nothing; neither does a free entry,
/// with no arc and no name, which is a brief waiting for its arc. An entry
/// queued for `arc` itself (by its name or the name a list used for it)
/// never refuses that arc. A carried entry is never exempted by name: a
/// joined arc holds its brief against a new generation of its own name.
fn holds_against(
    log_text: &str,
    record: &CycleRecord,
    entry: &CycleEntry,
    state: EntryState,
    arc: &str,
    released: Released,
) -> Option<BriefHolder> {
    if state == EntryState::Dropped || released(record, entry, state) {
        return None;
    }
    let opened = is_carried(log_text, entry);
    let name = if opened {
        entry.arc.as_ref().map(|link| link.name.clone())
    } else {
        entry.arc_name.clone()
    }?;
    if !opened
        && matches!(state, EntryState::Ready | EntryState::Waiting)
        && (entry.arc_name.as_deref() == Some(arc) || entry.listed_as.as_deref() == Some(arc))
    {
        return None;
    }
    Some(BriefHolder {
        cycle: record.id.clone(),
        n: entry.n,
        arc: name,
        opened,
    })
}

/// The entry holding brief `brief_id` (or, for an entry written before ids,
/// path `brief_path`) against arc `arc`. An entry `released` answers true
/// for holds nothing.
///
/// Records are visited in the order given and entries in order; the first
/// holder answers. Pure over its inputs, so it is the whole of the one-brief
/// rule every refuser asks ([`holds_against`]).
pub fn brief_holder(
    log_text: &str,
    records: &[CycleRecord],
    brief_id: Option<&str>,
    brief_path: &str,
    arc: &str,
    released: Released,
) -> Option<BriefHolder> {
    let path = normal_brief(brief_path);
    let has_brief = |e: &CycleEntry| match brief_id {
        Some(id) if !e.brief_id.is_empty() => e.brief_id == id,
        _ => e.brief_id.is_empty() && !path.is_empty() && normal_brief(&e.brief) == path,
    };
    holder_where(log_text, records, arc, released, &has_brief)
}

/// The first entry `has_brief` accepts that holds its brief against arc
/// `arc` ([`holds_against`]), for a caller that knows the brief by something
/// other than its id or path: the door knows it by the bytes of its copy.
pub fn holder_where(
    log_text: &str,
    records: &[CycleRecord],
    arc: &str,
    released: Released,
    has_brief: &dyn Fn(&CycleEntry) -> bool,
) -> Option<BriefHolder> {
    records.iter().find_map(|record| {
        let states = entry_states(log_text, record);
        record
            .entries
            .iter()
            .zip(states)
            .filter(|(e, _)| has_brief(e))
            .find_map(|(e, (_, state))| holds_against(log_text, record, e, state, arc, released))
    })
}

/// [`brief_holder`] over the cycles of every project but `repo`'s, each read
/// against its own arc log and releasing nothing. Read-only.
///
/// Only a recorded brief is asked for: a path says nothing in a project whose
/// own brief may lie at the same one.
pub fn held_elsewhere(
    paths: &Paths,
    repo: &Path,
    brief_id: &str,
    arc: &str,
) -> Option<BriefHolder> {
    let here = [project_dir_of(repo)];
    cycles_naming(paths, &here, &[brief_id])
        .iter()
        .find_map(|record| {
            brief_holder(
                &arc_log_text(paths, Path::new(&record.project_dir)),
                std::slice::from_ref(record),
                Some(brief_id),
                "",
                arc,
                &|_, _, _| false,
            )
        })
}

/// Add an entry to cycle `id` and return its number.
///
/// An entry is exactly one kind of work: a brief, or the spike or checklist
/// `entry.work` names (a stub is added by [`add_stubs`]). Refused when it is
/// neither or both, when the brief is in no checkout, when the entry names no
/// sketch it came from, when a wait names an entry that does not exist, and
/// when a `from` letter names no sketch on the cycle. Every link of the chain
/// is refused here, by the record's one writer ([L40]), so no skill has to
/// remember it. A wait can only name an entry already there, so a new entry
/// cannot close a loop; the whole graph is checked all the same.
pub fn add_entry(paths: &Paths, repo: &Path, id: &str, entry: NewEntry) -> Result<u32, ArcError> {
    // Whether a spike or a list is on a cycle already is read from every
    // cycle, so it is read and written under the placement lock.
    let _placing = match entry.work {
        Some(_) => Some(hold_placement(paths, repo)?),
        None => None,
    };
    let _held = hold_cycle(paths, repo, id)?;
    let mut record = load(paths, repo, id)?;
    let n = add_entry_held(paths, repo, &mut record, entry, &By::none())?;
    save(&mut record)?;
    Ok(n)
}

/// [`add_entry`] on a record whose lock the caller holds, without the save.
/// The entry's brief is reached through its record ([`crate::brief::ensure`]),
/// so it carries the brief's id and its current path. The entry is numbered
/// past every number the record has given, removed entries' included.
pub(crate) fn add_entry_held(
    paths: &Paths,
    repo: &Path,
    record: &mut CycleRecord,
    entry: NewEntry,
    by: &By,
) -> Result<u32, ArcError> {
    push_entry(paths, repo, record, entry, |brief| {
        let found = crate::brief::ensure(paths, repo, brief, by)?;
        let work = crate::spike_brief::work_of(paths, repo, &found.id, by)?;
        Ok(Reached {
            path: found.path,
            id: found.id,
            project: found.project,
            work,
        })
    })
}

/// What a new entry keeps of its brief: the path, the record id, the brief's
/// checkout when it is not the cycle's, and the spike the entry is when the
/// brief's Exit is one.
struct Reached {
    path: String,
    id: String,
    project: Option<String>,
    work: Option<EntryWork>,
}

/// [`add_entry_held`], with `reach` answering for the entry's brief. A caller
/// that has yet to write the brief's record answers with what it will write.
fn push_entry(
    paths: &Paths,
    repo: &Path,
    record: &mut CycleRecord,
    entry: NewEntry,
    reach: impl FnOnce(&str) -> Result<Reached, ArcError>,
) -> Result<u32, ArcError> {
    let id = record.id.clone();
    let brief = match &entry.work {
        Some(work) => {
            checked_work(paths, repo, record, work, &entry)?;
            None
        }
        None => Some(crate::brief::placeable(repo, &entry.brief)?),
    };
    let n = next_number(record);
    let waits = checked_waits(record, n, entry.waits)?;
    let mut from: Vec<String> = Vec::new();
    merge_letters(record, &mut from, entry.from)?;
    if from.is_empty() {
        return Err(ArcError::Refused(format!(
            "an entry needs the sketch it came from: add one to cycle {id} and name its letter"
        )));
    }
    let mut entries = record.entries.clone();
    entries.push(CycleEntry {
        extra: Extra::new(),
        n,
        brief: String::new(),
        brief_id: String::new(),
        project: None,
        arc_name: entry.arc_name,
        label: entry
            .label
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        stated_by: entry.stated_by,
        listed: entry.listed.unwrap_or(true),
        arc: None,
        waits,
        from,
        note: entry
            .note
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        added: now_iso8601(),
        dropped: None,
        listed_as: None,
        adopted_from: None,
        stub: None,
        group: None,
        waits_on: Vec::new(),
        work: entry.work,
        written_in: None,
    });
    if let Some(at) = wait_loop(&entries) {
        return Err(ArcError::Refused(format!(
            "the waits would close a loop through entry {at}"
        )));
    }
    match brief {
        Some(brief) => {
            let Reached {
                path,
                id,
                project,
                work,
            } = reach(&brief)?;
            if let Some(last) = entries.last_mut() {
                match work {
                    Some(work) => {
                        if let Some(arc) = &last.arc_name {
                            return Err(ArcError::Refused(format!(
                                "arc {arc} cannot be queued on {path}: its Exit is a spike, and no arc runs on one"
                            )));
                        }
                        refuse_work_already_on_a_cycle(paths, repo, record, &work)?;
                        last.becomes(work, Some(id));
                        record.version = record.version.max(WORK_VERSION);
                    }
                    None => {
                        last.brief = path;
                        last.brief_id = id;
                        last.project = project;
                    }
                }
            }
        }
        None => record.version = record.version.max(WORK_VERSION),
    }
    record.entries = entries;
    record.next_n = n + 1;
    undrop_sketches(record, n);
    record.shelved = None;
    Ok(n)
}

/// Refuse `work` as a new entry of `record`: beside a brief or an arc, when
/// its record is not in this checkout's store, when it was dropped, when it
/// is a standing list, which belongs to its project, and when an entry of
/// this checkout's cycles already is it.
fn checked_work(
    paths: &Paths,
    repo: &Path,
    record: &CycleRecord,
    work: &EntryWork,
    entry: &NewEntry,
) -> Result<(), ArcError> {
    let kind = work.kind().as_str();
    let id = work.id();
    let refused = |why: String| Err(ArcError::Refused(why));
    if !entry.brief.trim().is_empty() {
        return refused(format!(
            "an entry is one kind of work: name {kind} {id} or the brief {}, not both",
            entry.brief
        ));
    }
    if let Some(arc) = &entry.arc_name {
        return refused(format!(
            "arc {arc} cannot be queued on {kind} {id}: no arc runs on a {kind}"
        ));
    }
    let dropped = match work {
        EntryWork::Spike { .. } => {
            crate::spike_record::spike_here(paths, repo, id).map(|s| s.dropped.is_some())
        }
        EntryWork::Checklist { .. } => match crate::checklist::checklist_here(paths, repo, id) {
            Some(list) if list.standing => {
                return refused(format!(
                    "checklist {id} is a standing list: it belongs to the project and never finishes, so it goes on no cycle"
                ));
            }
            list => list.map(|l| l.dropped.is_some()),
        },
    };
    match dropped {
        None => return refused(format!("{kind} {id} is not in this checkout's store")),
        Some(true) => return refused(format!("{kind} {id} was dropped")),
        Some(false) => {}
    }
    refuse_work_already_on_a_cycle(paths, repo, record, work)
}

/// Refuse `work` when an entry of `record`, or of any other of this
/// checkout's cycles, already is it.
fn refuse_work_already_on_a_cycle(
    paths: &Paths,
    repo: &Path,
    record: &CycleRecord,
    work: &EntryWork,
) -> Result<(), ArcError> {
    // The record in hand may hold an entry not yet written.
    let on = |r: &CycleRecord| {
        let e = r.entries.iter().find(|e| e.work.as_ref() == Some(work))?;
        Some((r.id.clone(), e.n))
    };
    let held = on(record).or_else(|| cycles(paths, repo).iter().find_map(on));
    match held {
        Some((cycle, n)) => Err(ArcError::Refused(format!(
            "{} {} is already entry {n} of cycle {cycle}",
            work.kind().as_str(),
            work.id()
        ))),
        None => Ok(()),
    }
}

/// Refuse running an arc on `brief` when a spike is what carries it.
fn refuse_a_spikes_brief(
    paths: &Paths,
    repo: &Path,
    brief: &crate::brief::BriefOutcome,
) -> Result<(), ArcError> {
    let record = crate::brief::brief_here(paths, &brief.home(repo), &brief.id);
    match record.and_then(|b| crate::spike_brief::refusal(paths, repo, &b)) {
        Some(why) => Err(ArcError::Refused(why)),
        None => Ok(()),
    }
}

/// Remove entry `n` from `record`: the entry dropped, every wait on it
/// scrubbed, and `next_n` kept past it so its number is never given again.
/// A number the record does not hold changes nothing.
pub(crate) fn remove_entry(record: &mut CycleRecord, n: u32) {
    if record.entry(n).is_none() {
        return;
    }
    record.entries.retain(|e| e.n != n);
    for e in &mut record.entries {
        e.waits.retain(|&w| w != n);
    }
    record.next_n = record.next_n.max(n + 1);
}

/// The number a new entry of `record` is given: past every number it holds
/// and every number it has given.
pub(crate) fn next_number(record: &CycleRecord) -> u32 {
    let past = record.entries.iter().map(|e| e.n).max().unwrap_or(0) + 1;
    past.max(record.next_n)
}

/// `waits` for entry `n` of `record`, each once. Refused when one names `n`
/// itself or an entry the record does not have.
pub(crate) fn checked_waits(
    record: &CycleRecord,
    n: u32,
    waits: Vec<u32>,
) -> Result<Vec<u32>, ArcError> {
    let mut out: Vec<u32> = Vec::new();
    for w in waits {
        if w == n {
            return Err(ArcError::Refused(format!(
                "entry {n} cannot wait on itself"
            )));
        }
        if record.entry(w).is_none() {
            return Err(ArcError::Refused(format!(
                "cycle {} has no entry {w} to wait on",
                record.id
            )));
        }
        if !out.contains(&w) {
            out.push(w);
        }
    }
    Ok(out)
}

/// Add `letters` to the sketches entry `n` of cycle `id` came from, and
/// return the entry's letters as written.
///
/// It only adds: a letter already named is kept where it is, nothing is
/// removed, and nothing is renumbered. Refused when no letter is given, when
/// the cycle has no entry `n`, and when a letter names no sketch on the
/// cycle. This is how an entry written before every entry had to name a
/// sketch is repaired.
pub fn add_from(
    paths: &Paths,
    repo: &Path,
    id: &str,
    n: u32,
    letters: Vec<String>,
) -> Result<Vec<String>, ArcError> {
    let _held = hold_cycle(paths, repo, id)?;
    let mut record = load(paths, repo, id)?;
    if letters.iter().all(|l| l.trim().is_empty()) {
        return Err(ArcError::Refused(
            "name the letter of a sketch to add".into(),
        ));
    }
    let Some(at) = record.entries.iter().position(|e| e.n == n) else {
        return Err(ArcError::Refused(format!("cycle {id} has no entry {n}")));
    };
    let mut from = record.entries[at].from.clone();
    merge_letters(&record, &mut from, letters)?;
    if from != record.entries[at].from {
        record.entries[at].from = from.clone();
        undrop_sketches(&mut record, n);
        save(&mut record)?;
    }
    Ok(from)
}

/// Clear the dropped mark on every sketch entry `n` came from: a sketch an
/// entry names is not one nothing will come from.
fn undrop_sketches(record: &mut CycleRecord, n: u32) {
    let from = record.entry(n).map(|e| e.from.clone()).unwrap_or_default();
    for sketch in &mut record.sketches {
        if from.contains(&sketch.letter) {
            sketch.dropped = None;
        }
    }
}

/// Append each of `letters`, normalized, to `from`, keeping one of each.
/// Refused when a letter names no sketch on `record`.
fn merge_letters(
    record: &CycleRecord,
    from: &mut Vec<String>,
    letters: Vec<String>,
) -> Result<(), ArcError> {
    for letter in letters {
        let letter = letter.trim().to_ascii_uppercase();
        if letter.is_empty() {
            continue;
        }
        if !record.sketches.iter().any(|s| s.letter == letter) {
            return Err(ArcError::Refused(format!(
                "cycle {} has no sketch {letter}",
                record.id
            )));
        }
        if !from.contains(&letter) {
            from.push(letter);
        }
    }
    Ok(())
}

/// Add sketch `sketch_id` from the sketch store to cycle `id` and return its
/// letter. A sketch already on the cycle keeps the letter it has.
///
/// `brief` is the brief that wrote the sketch up, when that brief has no arc
/// of its own. It is added to a sketch that carries none; the brief a sketch
/// already carries is never replaced, so naming a different one is refused.
///
/// A sketch added to a cycle that already has one follows an earlier sketch,
/// chosen by [`mint_sketch`]. No caller can add one as a want of its own.
pub fn add_sketch(
    paths: &Paths,
    repo: &Path,
    id: &str,
    sketch_id: &str,
    brief: Option<&str>,
) -> Result<String, ArcError> {
    let _held = hold_cycle(paths, repo, id)?;
    let mut record = load(paths, repo, id)?;
    let (letter, changed) = add_sketch_held(paths, repo, &mut record, sketch_id, brief, None)?;
    if changed {
        save(&mut record)?;
    }
    Ok(letter)
}

/// [`add_sketch`] on a record whose lock the caller holds, without the save.
/// Returns the sketch's letter and whether the record changed.
///
/// `written_from` is the record id of the brief the sketch was written from,
/// when the caller knows one. It is a fact about the sketch, and
/// [`mint_sketch`] reads it; it is never a choice of what to follow.
fn add_sketch_held(
    paths: &Paths,
    repo: &Path,
    record: &mut CycleRecord,
    sketch_id: &str,
    brief: Option<&str>,
    written_from: Option<&str>,
) -> Result<(String, bool), ArcError> {
    let found = brief
        .map(|b| {
            let b = crate::brief::placeable(repo, b)?;
            crate::brief::ensure(paths, repo, &b, &By::none())
        })
        .transpose()?;
    let brief = found.as_ref().map(|o| o.path_here());
    let brief_id = found.map(|o| o.id);
    if let Some(at) = record.sketches.iter().position(|s| s.id == sketch_id) {
        let letter = record.sketches[at].letter.clone();
        let held_id = record.sketches[at].brief_id.clone();
        return match (&record.sketches[at].brief, brief) {
            (_, None) => Ok((letter, false)),
            (Some(held), Some(given)) if *held == given || held_id == brief_id => {
                Ok((letter, false))
            }
            (Some(held), Some(_)) => Err(ArcError::Refused(format!(
                "sketch {letter} already carries the brief {held}"
            ))),
            (None, Some(given)) => {
                record.sketches[at].brief = Some(given);
                record.sketches[at].brief_id = brief_id;
                Ok((letter, true))
            }
        };
    }
    if find_sketch(paths, sketch_id).is_empty() {
        return Err(ArcError::Refused(format!(
            "sketch {sketch_id} is not in the sketch store"
        )));
    }
    let letter = mint_sketch(
        record,
        sketch_id,
        brief,
        brief_id,
        now_iso8601(),
        written_from,
    );
    Ok((letter, true))
}

/// Give sketch `sketch_id` the cycle's next letter: the one place a letter is
/// minted, and so the one place the rule about a new sketch's standing lives.
///
/// A cycle's first sketch is a want of its own. Every later one is added as
/// following an earlier sketch ([`followed`]), and the record becomes
/// [`LINEAGE_VERSION`]. Nothing here adds a later sketch as a want of its
/// own: that takes a proposal the user confirms.
pub(crate) fn mint_sketch(
    record: &mut CycleRecord,
    sketch_id: &str,
    brief: Option<String>,
    brief_id: Option<String>,
    added: String,
    written_from: Option<&str>,
) -> String {
    let letter = letter_for(record.sketches.len());
    let follows = followed(record, written_from);
    if follows.is_some() {
        holds_lineage(record);
    }
    record.sketches.push(CycleSketch {
        extra: Extra::new(),
        letter: letter.clone(),
        id: sketch_id.to_string(),
        brief,
        brief_id,
        added,
        dropped: None,
        follows,
        proposal: None,
        confirmed: None,
    });
    // A new sketch is the work being talked about again.
    record.shelved = None;
    letter
}

/// Mark `record` as holding a lineage field. Call it wherever a sketch gains
/// a follows link, a proposal or a confirmation.
pub(crate) fn holds_lineage(record: &mut CycleRecord) {
    record.version = record.version.max(LINEAGE_VERSION);
}

/// Whether the sketch at `index` is a want of its own: the cycle's first, or
/// one the user confirmed. A later sketch that follows nothing and carries no
/// confirmation is an old record's shape, and is not one.
fn is_own_want(sketches: &[CycleSketch], index: usize) -> bool {
    sketches
        .get(index)
        .is_some_and(|s| s.follows.is_none() && (index == 0 || s.confirmed.is_some()))
}

/// The letters of the sketches on `record` that stand alone with no
/// confirmation: every sketch after the first that follows nothing and that
/// the user never confirmed. It is the shape of a second letter written
/// before a later sketch had to follow, and [`repair_lineage`] mends it.
pub fn unconfirmed_wants(record: &CycleRecord) -> Vec<String> {
    record
        .sketches
        .iter()
        .enumerate()
        .skip(1)
        .filter(|(_, s)| s.follows.is_none() && s.confirmed.is_none())
        .map(|(_, s)| s.letter.clone())
        .collect()
}

/// One sketch [`repair_lineage`] made a follower.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LineageRepair {
    pub id: String,
    pub name: String,
    pub project_dir: String,
    pub letter: String,
    pub follows: String,
}

/// Make every unconfirmed want on this machine a follower, and return what
/// was changed.
///
/// Each sketch [`unconfirmed_wants`] names is given the link the writer would
/// have given it when it was added: the most recent sketch before it that is
/// a want of its own and not dropped. It keeps its letter, and the cycle
/// becomes [`LINEAGE_VERSION`]. Each cycle is read and written under its own
/// lock. A record that is whole is not written.
pub fn repair_lineage(paths: &Paths) -> Result<Vec<LineageRepair>, ArcError> {
    let mut repaired = Vec::new();
    for found in all_cycles(paths) {
        if unconfirmed_wants(&found).is_empty() {
            continue;
        }
        let _held =
            crate::record_lock::hold(&found.dir, CYCLE_LOCK, crate::record_lock::LockMode::Wait)?;
        let Some(mut record) = read_record(&found.dir) else {
            continue;
        };
        let mut changed = false;
        for at in 1..record.sketches.len() {
            let s = &record.sketches[at];
            if s.follows.is_some() || s.confirmed.is_some() {
                continue;
            }
            let Some(follows) = recent_want(&record.sketches[..at]) else {
                continue;
            };
            repaired.push(LineageRepair {
                id: record.id.clone(),
                name: record.name.clone(),
                project_dir: record.project_dir.clone(),
                letter: s.letter.clone(),
                follows: follows.clone(),
            });
            record.sketches[at].follows = Some(follows);
            changed = true;
        }
        if changed {
            holds_lineage(&mut record);
            save(&mut record)?;
        }
    }
    Ok(repaired)
}

/// The letter of the most recent of `sketches` that is a want of its own and
/// not dropped. When every want has been dropped, the most recent want all
/// the same; `None` only when there are no sketches.
fn recent_want(sketches: &[CycleSketch]) -> Option<String> {
    let first = sketches.first()?;
    let wants: Vec<&CycleSketch> = sketches
        .iter()
        .enumerate()
        .filter(|(i, _)| is_own_want(sketches, *i))
        .map(|(_, s)| s)
        .collect();
    let want = wants
        .iter()
        .rev()
        .find(|s| s.dropped.is_none())
        .or(wants.last())
        .copied()
        .unwrap_or(first);
    Some(want.letter.clone())
}

/// The letter a sketch about to be added to `record` follows; `None` only for
/// a cycle's first sketch.
///
/// It is the sketch of the brief the new one was written from, when that
/// brief's sketch is on this cycle and not dropped; otherwise the cycle's
/// most recent sketch that is a want of its own and not dropped. When every
/// want has been dropped, the most recent want is followed all the same, so a
/// later sketch never stands alone.
fn followed(record: &CycleRecord, written_from: Option<&str>) -> Option<String> {
    record.sketches.first()?;
    let live = |letter: &str| {
        record
            .sketches
            .iter()
            .any(|s| s.letter == letter && s.dropped.is_none())
    };
    let of_brief = written_from.and_then(|brief_id| {
        letters_of(record, brief_id)
            .into_iter()
            .rev()
            .find(|l| live(l))
    });
    if of_brief.is_some() {
        return of_brief;
    }
    recent_want(&record.sketches)
}

/// The most characters a reason may hold: a proposal's, and the one a
/// confirmation keeps. It is one sentence, and a longer one is refused, never
/// cut.
pub const REASON_LIMIT: usize = 240;

/// `reason` as a record may hold it: trimmed, on one line, and no longer than
/// [`REASON_LIMIT`]. `what` names the thing the reason is for.
pub fn one_sentence(what: &str, reason: &str) -> Result<String, ArcError> {
    let reason = reason.trim();
    if reason.is_empty() {
        return Err(ArcError::Refused(format!(
            "{what} needs its reason, in one sentence"
        )));
    }
    if reason.contains('\n') {
        return Err(ArcError::Refused(format!(
            "{what}'s reason is one sentence, on one line"
        )));
    }
    let length = reason.chars().count();
    if length > REASON_LIMIT {
        return Err(ArcError::Refused(format!(
            "{what}'s reason is one sentence of at most {REASON_LIMIT} characters, and this is {length}"
        )));
    }
    Ok(reason.to_string())
}

/// Who a proposal the cycle keeper made is by. The keeper is no session, so
/// its name is kept whatever any session's privacy.
pub const PROPOSED_BY_KEEPER: &str = "keeper";

/// What [`propose_want`] wrote.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Proposed {
    /// The cycle's id.
    pub cycle: String,
    pub letter: String,
    /// The sketch the proposed one follows until the user confirms.
    pub follows: String,
    pub reason: String,
}

/// Propose that the sketch lettered `letter` on cycle `id` is a want of its
/// own, for `reason`. It is a model's statement and changes nothing about
/// what the sketch follows: only the user's confirmation does that, from a
/// cycle surface.
///
/// Refused when the reason is missing or is not one bounded sentence
/// ([`one_sentence`]); when the cycle has no such sketch; when the sketch is
/// the cycle's first or already a want of its own; and when it already has a
/// proposal, waiting or declined. The proposer is named only when `by` is a
/// public session.
pub fn propose_want(
    paths: &Paths,
    repo: &Path,
    id: &str,
    letter: &str,
    reason: &str,
    by: &By,
) -> Result<Proposed, ArcError> {
    let _held = hold_cycle(paths, repo, id)?;
    let mut record = load(paths, repo, id)?;
    let letter = letter.trim().to_ascii_uppercase();
    if propose_held(&mut record, &letter, reason, by.public_session())? {
        save(&mut record)?;
        log_lineage(paths, repo, &record, &letter, WorkKind::SketchProposed, by);
    }
    let sketch = record.sketches.iter().find(|s| s.letter == letter);
    Ok(Proposed {
        cycle: record.id.clone(),
        follows: sketch.and_then(|s| s.follows.clone()).unwrap_or_default(),
        reason: sketch
            .and_then(|s| s.proposal.as_ref())
            .map(|p| p.reason.clone())
            .unwrap_or_default(),
        letter,
    })
}

/// [`propose_want`] on a record whose lock the caller holds, without the
/// save. Returns whether the record changed: stating again the proposal a
/// sketch already has waiting changes nothing and is not refused, so a
/// placement run twice is the same placement.
pub(crate) fn propose_held(
    record: &mut CycleRecord,
    letter: &str,
    reason: &str,
    proposer: Option<&str>,
) -> Result<bool, ArcError> {
    let reason = one_sentence("a proposal", reason)?;
    let refused = |why: String| Err(ArcError::Refused(why));
    let Some(at) = record.sketches.iter().position(|s| s.letter == letter) else {
        return refused(format!("cycle {} has no sketch {letter}", record.id));
    };
    if at == 0 {
        return refused(format!(
            "sketch {letter} is the cycle's first, and a want of its own already"
        ));
    }
    let sketch = &record.sketches[at];
    if sketch.dropped.is_some() {
        return refused(format!("sketch {letter} was dropped"));
    }
    if sketch.confirmed.is_some() {
        return refused(format!(
            "sketch {letter} was confirmed as a want of its own already"
        ));
    }
    if sketch.follows.is_none() {
        return refused(format!(
            "sketch {letter} follows no sketch: `tugtool cycle check --repair` makes it a follower first"
        ));
    }
    match &sketch.proposal {
        Some(p) if p.declined.is_some() => {
            return refused(format!(
                "sketch {letter} was proposed as a want of its own and the user declined"
            ));
        }
        Some(p) if p.reason == reason => return Ok(false),
        Some(_) => {
            return refused(format!(
                "sketch {letter} already has a proposal waiting on the user"
            ));
        }
        None => {}
    }
    record.sketches[at].proposal = Some(SketchProposal {
        reason,
        by: proposer.map(str::to_string),
        at: now_iso8601(),
        declined: None,
        extra: Extra::new(),
    });
    holds_lineage(record);
    Ok(true)
}

/// What [`confirm_want`] or [`decline_want`] left on the record.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Settled {
    /// The cycle's id.
    pub cycle: String,
    pub letter: String,
    /// The sketch it follows now: none once it is a want of its own.
    pub follows: Option<String>,
    /// Whether this call changed the record. Settling again what is already
    /// settled the same way changes nothing.
    pub changed: bool,
}

/// Confirm the proposal on the sketch lettered `letter` of cycle `id`: the
/// sketch stops following and is a want of its own from here on, with the
/// proposal's reason and the time kept as its confirmation.
///
/// This is the user's act, made from a cycle surface, so it names no session
/// and no model reaches it. Refused when the cycle has no such sketch, when
/// the sketch has no proposal, and when its proposal was declined.
pub fn confirm_want(
    paths: &Paths,
    repo: &Path,
    id: &str,
    letter: &str,
) -> Result<Settled, ArcError> {
    settle_want(paths, repo, id, letter, WorkKind::SketchConfirmed)
}

/// Decline the proposal on the sketch lettered `letter` of cycle `id`: the
/// sketch keeps following what it follows, and the declined proposal stays on
/// the record so the same proposal is never raised again.
///
/// The user's act, as [`confirm_want`] is. Refused when the cycle has no such
/// sketch, when the sketch has no proposal, and when it was confirmed.
pub fn decline_want(
    paths: &Paths,
    repo: &Path,
    id: &str,
    letter: &str,
) -> Result<Settled, ArcError> {
    settle_want(paths, repo, id, letter, WorkKind::SketchDeclined)
}

/// The user's answer to a proposal, `SketchConfirmed` or `SketchDeclined`,
/// written under the cycle's lock with its one work-log line.
fn settle_want(
    paths: &Paths,
    repo: &Path,
    id: &str,
    letter: &str,
    answer: WorkKind,
) -> Result<Settled, ArcError> {
    let _held = hold_cycle(paths, repo, id)?;
    let mut record = load(paths, repo, id)?;
    let letter = letter.trim().to_ascii_uppercase();
    let refused = |why: String| Err(ArcError::Refused(why));
    let Some(at) = record.sketches.iter().position(|s| s.letter == letter) else {
        return refused(format!("cycle {} has no sketch {letter}", record.id));
    };
    let confirming = answer == WorkKind::SketchConfirmed;
    let sketch = &mut record.sketches[at];
    let declined = sketch.proposal.as_ref().map(|p| p.declined.is_some());
    let changed = match (sketch.confirmed.is_some(), declined) {
        (true, _) if confirming => false,
        (true, _) => {
            return refused(format!(
                "sketch {letter} was confirmed as a want of its own already"
            ));
        }
        (false, None) => {
            return refused(format!(
                "sketch {letter} has no proposal: a sketch follows until a proposal for it is confirmed"
            ));
        }
        (false, Some(true)) if confirming => {
            return refused(format!(
                "the proposal for sketch {letter} was declined, and it keeps following"
            ));
        }
        (false, Some(true)) => false,
        (false, Some(false)) => {
            if confirming {
                sketch.follows = None;
                sketch.confirmed = sketch.proposal.take().map(|p| SketchConfirmation {
                    reason: p.reason,
                    at: now_iso8601(),
                    extra: Extra::new(),
                });
            } else if let Some(p) = sketch.proposal.as_mut() {
                p.declined = Some(now_iso8601());
            }
            true
        }
    };
    if changed {
        holds_lineage(&mut record);
        save(&mut record)?;
        log_lineage(paths, repo, &record, &letter, answer, &By::none());
    }
    Ok(Settled {
        cycle: record.id.clone(),
        follows: record.sketches[at].follows.clone(),
        letter,
        changed,
    })
}

/// Append the work-log line for a lineage act on the sketch lettered
/// `letter`: a proposal, a confirmation or a decline, read from the record
/// as the act left it.
pub(crate) fn log_lineage(
    paths: &Paths,
    repo: &Path,
    record: &CycleRecord,
    letter: &str,
    kind: WorkKind,
    by: &By,
) {
    let Some(sketch) = record.sketches.iter().find(|s| s.letter == letter) else {
        return;
    };
    let mut detail = serde_json::json!({
        "cycle": record.id,
        "letter": letter,
        "follows": sketch.follows,
    });
    // The reason is the proposer's words, so it rides only the proposer's
    // own line, which the ledger refuses when that session is private. The
    // user's answer names no session and carries no words of anybody's.
    if let (WorkKind::SketchProposed, Some(p)) = (kind, &sketch.proposal) {
        detail["reason"] = serde_json::Value::String(p.reason.clone());
    }
    let object = WorkObject::Sketch {
        sketch: sketch.id.clone(),
    };
    log_work(paths, repo, kind, object, detail, by);
}

/// The want of the sketch lettered `letter`: the sketch at the head of the
/// line it follows, which is itself when it follows nothing. `None` when the
/// cycle has no such letter.
pub fn want_of<'a>(record: &'a CycleRecord, letter: &str) -> Option<&'a CycleSketch> {
    let named = |l: &str| record.sketches.iter().find(|s| s.letter == l);
    let mut at = named(letter)?;
    // A line is at most as long as the cycle has sketches; the bound stops a
    // record whose links loop.
    for _ in 0..record.sketches.len() {
        match at.follows.as_deref().and_then(named) {
            Some(next) => at = next,
            None => break,
        }
    }
    Some(at)
}

/// Tie entry `n` of cycle `id` to arc `arc`'s current generation.
///
/// Refused when the arc log never recorded the arc, when the entry already
/// links a different arc generation that is open or has joined, and when
/// another entry of this checkout's cycles already carries the arc: an entry
/// has one arc and an arc one entry. Attaching the link an entry already
/// holds changes nothing; a link to a generation that was discarded is
/// replaced, so an entry whose arc was discarded can be carried by a new
/// one. A joined link is never replaced, because it is the record of what
/// landed: a brief run again is a new entry. Attaching clears a dropped
/// mark: an entry that is run after all is carried like any other.
pub fn attach(
    paths: &Paths,
    repo: &Path,
    id: &str,
    n: u32,
    arc: &str,
) -> Result<CycleArc, ArcError> {
    validate_arc_name(arc).map_err(ArcError::InvalidName)?;
    let _placing = hold_placement(paths, repo)?;
    let _held = hold_cycle(paths, repo, id)?;
    let mut record = load(paths, repo, id)?;
    let log_path = tugtool_core::paths::arc_log_path_at(paths, repo);
    let log = fs::read_to_string(&log_path).unwrap_or_default();
    let (link, changed) = attach_held(paths, repo, &mut record, n, arc, &log)?;
    if changed {
        save(&mut record)?;
    }
    Ok(link)
}

/// [`attach`] on a record whose lock the caller holds, against arc log text
/// already read, without the save. Returns the link and whether the record
/// changed. The entry takes the arc's name as its own.
fn attach_held(
    paths: &Paths,
    repo: &Path,
    record: &mut CycleRecord,
    n: u32,
    arc: &str,
    log: &str,
) -> Result<(CycleArc, bool), ArcError> {
    let Some(start) = generation_started_at(log, arc) else {
        return Err(ArcError::Refused(format!(
            "the arc log has no arc named {arc}"
        )));
    };
    let link = CycleArc {
        name: arc.to_string(),
        created: Some(start),
        ..Default::default()
    };
    attach_link_held(paths, repo, record, n, link, log)
}

/// [`attach_held`] for a link already made, which may name an arc in
/// another checkout. `log` is the arc log of `record`'s own checkout, which
/// any link the entry already holds is read against.
fn attach_link_held(
    paths: &Paths,
    repo: &Path,
    record: &mut CycleRecord,
    n: u32,
    link: CycleArc,
    log: &str,
) -> Result<(CycleArc, bool), ArcError> {
    let id = record.id.clone();
    let arc = link.name.clone();
    for other in cycles(paths, repo) {
        let held = other
            .entries
            .iter()
            .find(|e| e.arc.as_ref() == Some(&link) && !(other.id == record.id && e.n == n));
        if let Some(e) = held {
            return Err(ArcError::Refused(format!(
                "arc {arc} is already carried by entry {} of cycle {}",
                e.n, other.id
            )));
        }
    }
    let Some(entry) = record.entries.iter_mut().find(|e| e.n == n) else {
        return Err(ArcError::Refused(format!("cycle {id} has no entry {n}")));
    };
    if let Some(why) = entry.no_arc(&id) {
        return Err(ArcError::Refused(why));
    }
    match &entry.arc {
        Some(held) if *held == link && entry.dropped.is_none() => {
            let named = entry.arc_name.as_deref() != Some(arc.as_str());
            entry.arc_name = Some(arc.to_string());
            return Ok((link, named));
        }
        Some(held) if *held == link => {}
        Some(held) => match link_status(log, held) {
            LinkStatus::Open => {
                return Err(ArcError::Refused(format!(
                    "entry {n} is already carried by arc {}, which is still open",
                    held.name
                )));
            }
            LinkStatus::Joined => {
                return Err(ArcError::Refused(format!(
                    "entry {n} landed with arc {}: a brief run again is a new entry, so add one with `tugtool cycle add-entry {id} --brief {} --from {}` and attach {arc} to the number it prints",
                    held.name,
                    entry.brief,
                    entry.from.join(" --from ")
                )));
            }
            LinkStatus::Discarded | LinkStatus::NotStarted => {}
        },
        None => {}
    }
    entry.arc = Some(link.clone());
    entry.arc_name = Some(arc.to_string());
    entry.dropped = None;
    // An arc starting on a shelved cycle's entry brings the cycle back.
    record.shelved = None;
    Ok((link, true))
}

/// What a placement did.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Outcome {
    /// The work was already where it was asked to go; nothing was written.
    Already,
    /// An entry already on a cycle took the arc.
    Filled,
    /// A new entry was added to a cycle already there.
    Added,
    /// A new cycle was started for the work.
    Started,
    /// An entry already holding the brief was named for a queued arc.
    Named,
    /// A brief was recorded on a sketch as the brief that wrote it up.
    Linked,
}

/// Where a placement put the work.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Placed {
    /// The cycle's id.
    pub cycle: String,
    /// The cycle's name.
    pub name: String,
    /// The entry the work is, when it is one.
    pub n: Option<u32>,
    /// The first letter the entry came from, or the sketch a brief was linked to.
    pub letter: Option<String>,
    pub outcome: Outcome,
}

/// What the `/arc` door says when an arc opens: the arc, the brief it opened
/// on, the sketch it came from, and a name for a cycle it may have to start.
#[derive(Debug, Clone, Copy)]
pub struct PlaceArc<'a> {
    pub arc: &'a str,
    pub brief: &'a str,
    pub sketch: Option<&'a str>,
    pub name: Option<&'a str>,
    pub by: &'a By,
}

/// What the brief skill says when it writes a brief: the brief, the sketch it
/// came from or the brief it followed, the cycle when the caller knows it, a
/// name for a cycle it may have to start, and the entry's waits and note.
#[derive(Debug, Clone)]
pub struct PlaceBrief<'a> {
    pub brief: &'a str,
    pub sketch: Option<&'a str>,
    pub from_brief: Option<&'a str>,
    /// A proposal that the sketch this placement adds is a want of its own:
    /// the reason, in one sentence ([`propose_want`]).
    pub propose: Option<&'a str>,
    pub cycle: Option<&'a str>,
    pub name: Option<&'a str>,
    pub waits: Vec<u32>,
    /// Records outside the cycle the entry also waits on. They are added to
    /// whichever entry the brief lands on, one already there included.
    pub waits_on: Vec<crate::waits::Wait>,
    pub note: Option<&'a str>,
    /// The stub, by entry number, this brief is written for: the entry
    /// takes the brief and becomes an ordinary one ([`add_stubs`]).
    pub entry: Option<u32>,
    pub by: &'a By,
}

/// What a statement of queued work says: the arc to run, the brief it runs,
/// the cycle when the caller knows it, a label, what it waits on, and the
/// letters it came from.
#[derive(Debug, Clone)]
pub struct QueueArc<'a> {
    pub arc: &'a str,
    pub brief: &'a str,
    pub cycle: Option<&'a str>,
    pub label: Option<&'a str>,
    pub waits: Vec<u32>,
    /// The arc whose entry this one waits on, by name.
    pub after: Option<&'a str>,
    pub from: Vec<String>,
    pub by: &'a By,
}

/// Put an opened arc on the entry that is its work, the first rule that
/// answers winning:
///
/// 1. An entry already links the arc's current generation: nothing changes.
/// 2. An entry is queued under the arc's name and nothing carries it: the arc
///    fills it. The name is the match, never the brief, and an entry queued
///    for this name with another brief is refused rather than guessed past.
///    An entry that was dropped, or whose arc was a generation since
///    discarded, holds the name no longer, so a reused name is free.
/// 3. An entry queued under the arc's name, on the same brief, whose arc was
///    a generation since discarded: the arc is that work run again, and
///    refills it, so it stays listed.
/// 4. The brief is on a cycle: a free entry nobody queued takes the arc; a
///    sketch the brief wrote up, or the latest entry holding it, gives the
///    letters of a new entry. An entry queued under another name is never
///    taken.
/// 5. The sketch is on a cycle: a new entry from its letter.
/// 6. Otherwise a new cycle named `name`, with the sketch as A and the arc's
///    entry as 1.
///
/// Rules 1 to 4 read every project's cycles, each rule over all of them
/// before the next: the arc's own project, then the brief's, then any other
/// whose cycle holds this brief, matched by its record. An arc's name is
/// unique only in its own project, so under rules 2 and 3 an entry in that
/// last group counts only when it holds the brief. Rules 5 and 6 are the
/// arc's own project alone.
///
/// An entry added by rules 4 and 5 was on nobody's list, so it is unlisted
/// and waits on nothing.
///
/// A placement that moved anything grounds every held statement naming the
/// arc ([`crate::statement::ground_statements`]): the rest of its list joins
/// the cycle the arc is now on. A failure there is said on stderr and never
/// fails the placement.
pub fn place_arc(paths: &Paths, repo: &Path, req: PlaceArc) -> Result<Placed, ArcError> {
    let (placed, on) = place_arc_held(paths, repo, req)?;
    if placed.outcome != Outcome::Already {
        // A list is kept in the project it was stated in, which is the arc's
        // or the one whose cycle the arc went on.
        let mut stated_in = vec![repo];
        if project_dir_of(&on) != project_dir_of(repo) {
            stated_in.push(&on);
        }
        for project in stated_in {
            if let Err(e) = crate::statement::ground_statements(paths, project, req.arc) {
                eprintln!(
                    "could not place the statements holding arc {}: {e}",
                    req.arc
                );
            }
        }
    }
    Ok(placed)
}

/// One project a placement reads: its cycles and arc log, and the arc being
/// placed as a link on one of its entries.
struct Ground {
    repo: PathBuf,
    cycles: Vec<CycleRecord>,
    log: String,
    link: CycleArc,
    /// Whether the arc's name alone means something here: it does in the
    /// arc's own project and the brief's, and nowhere else.
    named: bool,
}

impl Ground {
    /// The first entry `wanted` accepts, with its cycle.
    fn find(&self, wanted: impl Fn(&CycleEntry) -> bool) -> Option<(&CycleRecord, &CycleEntry)> {
        self.cycles.iter().find_map(|r| {
            let e = r.entries.iter().find(|e| wanted(e))?;
            Some((r, e))
        })
    }

    /// The entry that already carries the arc.
    fn carrying(&self) -> Option<(&CycleRecord, &CycleEntry)> {
        self.find(|e| e.arc.as_ref() == Some(&self.link))
    }

    /// Whether `e` was queued under the arc's name and not dropped.
    fn is_named(&self, e: &CycleEntry) -> bool {
        e.arc_name.as_ref() == Some(&self.link.name) && e.dropped.is_none()
    }

    /// `brief`'s path as this project names it: relative in its own, absolute
    /// from any other. `repo` is where `brief` was looked up.
    fn path_of(&self, repo: &Path, brief: &crate::brief::BriefOutcome) -> String {
        let home = brief.home(repo);
        if project_dir_of(&home) == project_dir_of(&self.repo) {
            brief.path.clone()
        } else {
            Path::new(&project_dir_of(&home))
                .join(&brief.path)
                .display()
                .to_string()
        }
    }
}

/// The cycles of every project not in `except` whose record names one of
/// `texts`, ordered by project, the most recently changed first in each. A
/// checkout no longer on disk is left out: no work can be placed on it.
pub(crate) fn cycles_naming(paths: &Paths, except: &[String], texts: &[&str]) -> Vec<CycleRecord> {
    let mut found: Vec<CycleRecord> = record_files(paths)
        .into_iter()
        .filter(|(_, text)| texts.iter().any(|t| text.contains(t)))
        .filter_map(|(dir, _)| read_at(paths, &dir))
        .filter(|r| !except.contains(&r.project_dir) && Path::new(&r.project_dir).is_dir())
        .collect();
    found.sort_by(|a, b| {
        a.project_dir
            .cmp(&b.project_dir)
            .then_with(|| b.updated.cmp(&a.updated))
            .then_with(|| a.id.cmp(&b.id))
    });
    found
}

/// [`place_arc`]'s rules; every branch has released its cycle lock when it
/// returns. Answers the placement and the checkout whose cycle it is on.
fn place_arc_held(
    paths: &Paths,
    repo: &Path,
    req: PlaceArc,
) -> Result<(Placed, PathBuf), ArcError> {
    validate_arc_name(req.arc).map_err(ArcError::InvalidName)?;
    // A brief named by its path in another checkout whose store records it
    // is that checkout's brief, and its cycle is there.
    let elsewhere = crate::brief::home_elsewhere(paths, repo, req.brief);
    // Every placement decides under the checkout's placement lock and writes
    // before it lets go, so two doors placing at once cannot both read a
    // cycle as free and both write to it. A placement reaching another
    // checkout holds that checkout's lock too, the two always taken in the
    // same order.
    let mut near = vec![repo.to_path_buf()];
    if let Some((home, _)) = &elsewhere {
        near.push(home.clone());
    }
    let log = arc_log_text(paths, repo);
    let Some(start) = generation_started_at(&log, req.arc) else {
        return Err(ArcError::Refused(format!(
            "the arc log has no arc named {}",
            req.arc
        )));
    };
    let link = CycleArc {
        name: req.arc.to_string(),
        created: Some(start.clone()),
        ..Default::default()
    };
    // Any other project whose cycle names the brief, or already carries the
    // arc, is one the placement may write to. They are found before any lock
    // is taken, because the locks are taken in one order over all of them,
    // and read again under it.
    let known = crate::brief::resolve_anywhere(paths, repo, req.brief).map(|b| b.id);
    let texts: Vec<&str> = std::iter::once(start.as_str())
        .chain(known.as_deref())
        .collect();
    let except: Vec<String> = near.iter().map(|c| project_dir_of(c)).collect();
    let mut far: Vec<String> = cycles_naming(paths, &except, &texts)
        .into_iter()
        .map(|r| r.project_dir)
        .collect();
    far.dedup();
    let mut checkouts = near.clone();
    checkouts.extend(far.into_iter().map(PathBuf::from));
    let mut locked: Vec<&PathBuf> = checkouts.iter().collect();
    locked.sort_by_key(|c| project_dir_of(c));
    let _placing = locked
        .into_iter()
        .map(|c| hold_placement(paths, c))
        .collect::<Result<Vec<_>, _>>()?;
    let grounds: Vec<Ground> = checkouts
        .into_iter()
        .enumerate()
        .map(|(i, checkout)| Ground {
            cycles: cycles(paths, &checkout),
            log: arc_log_text(paths, &checkout),
            link: CycleArc {
                project: (i > 0).then(|| project_dir_of(repo)),
                ..link.clone()
            },
            named: i < near.len(),
            repo: checkout,
        })
        .collect();

    // A cycle of its own that this checkout started for the arc before it
    // could find the brief's cycle, its entry not naming the brief's project,
    // is released to that cycle; an arc on any other cycle of this checkout's
    // is where it was put.
    let here = grounds[0].carrying();
    let stray = here.filter(|(record, e)| {
        elsewhere.is_some() && e.project.is_none() && alone_with(record, &link)
    });
    if let (Some((record, e)), None) = (here, stray) {
        return Ok((
            placed(record, Some(e.n), Outcome::Already),
            repo.to_path_buf(),
        ));
    }
    let searched = if stray.is_some() {
        &grounds[1..]
    } else {
        &grounds[..]
    };
    let carried = searched.iter().find_map(|g| {
        let (record, e) = g.carrying()?;
        Some((placed(record, Some(e.n), Outcome::Already), g.repo.clone()))
    });
    let (found, brief) = match carried {
        Some(found) => (Some(found), None),
        None => {
            let brief = crate::brief::ensure(paths, repo, req.brief, req.by)?;
            refresh_brief(paths, &brief.home(repo), &brief.id);
            // A spike's brief is carried by its spike, never by an arc.
            refuse_a_spikes_brief(paths, repo, &brief)?;
            let found = place_on_brief_cycle(paths, repo, searched, &brief)?;
            (found, Some(brief))
        }
    };
    if let Some((found, on)) = found {
        if let Some((stray, _)) = stray {
            release_to(paths, repo, &stray.id, &link, &found.cycle)?;
        }
        return Ok((found, on));
    }
    // No cycle anywhere else holds the brief, so a stray one is its cycle.
    if let Some((record, e)) = here {
        return Ok((
            placed(record, Some(e.n), Outcome::Already),
            repo.to_path_buf(),
        ));
    }
    let Some(brief) = brief else {
        return Err(ArcError::Refused(format!("arc {} is on no cycle", req.arc)));
    };

    if let Some(found) = req.sketch.and_then(|s| find_by_sketch(paths, repo, s)) {
        let from = found.letter.into_iter().collect();
        let added = add_carried(
            paths,
            repo,
            &found.id,
            &brief.path_here(),
            from,
            &link,
            false,
            &log,
        )?;
        return Ok((added, repo.to_path_buf()));
    }

    let Some(sketch) = req.sketch else {
        return Err(ArcError::Refused(format!(
            "arc {} is on no cycle: name the sketch it came from to start one",
            req.arc
        )));
    };
    let Some(name) = req.name else {
        return Err(ArcError::Refused(format!(
            "arc {} is on no cycle: name the cycle to start for it",
            req.arc
        )));
    };
    let mut record = new_cycle(paths, repo, name, creator(req.by))?;
    let (letter, _) = add_sketch_held(paths, repo, &mut record, sketch, None, None)?;
    let n = add_entry_held(
        paths,
        repo,
        &mut record,
        NewEntry {
            brief: brief.path_here(),
            from: vec![letter],
            arc_name: Some(req.arc.to_string()),
            listed: Some(true),
            ..NewEntry::default()
        },
        &By::none(),
    )?;
    attach_link_held(paths, repo, &mut record, n, link, &log)?;
    save(&mut record)?;
    Ok((
        placed(&record, Some(n), Outcome::Started),
        repo.to_path_buf(),
    ))
}

/// [`place_arc`]'s rules 2 to 4, over `grounds` in order: the entry queued
/// under the arc's name, the entry its discarded generation left, or an entry
/// the brief already holds. An entry waiting for its arc in any project is
/// taken before a new one is added in one. `None` when no cycle there holds
/// the brief, which was looked up in `repo`.
fn place_on_brief_cycle(
    paths: &Paths,
    repo: &Path,
    grounds: &[Ground],
    brief: &crate::brief::BriefOutcome,
) -> Result<Option<(Placed, PathBuf)>, ArcError> {
    for rule in [queued_entry, retried_entry, free_entry, given_up_entry] {
        for g in grounds {
            if let Some((record, e)) = rule(g, brief)? {
                let filled = fill(paths, &g.repo, &record.id, e.n, &g.link, &g.log)?;
                return Ok(Some((filled, g.repo.clone())));
            }
        }
    }
    for g in grounds {
        let Some((id, from)) = g.cycles.iter().find_map(|record| {
            let from = letters_of(record, &brief.id);
            (!from.is_empty()).then_some((&record.id, from))
        }) else {
            continue;
        };
        let path = g.path_of(repo, brief);
        let added = add_carried(paths, &g.repo, id, &path, from, &g.link, false, &g.log)?;
        return Ok(Some((added, g.repo.clone())));
    }
    Ok(None)
}

/// An entry a rule found for the arc, with the cycle it is on.
type Waiting<'a> = Result<Option<(&'a CycleRecord, &'a CycleEntry)>, ArcError>;

/// The entry of `g`'s cycles queued under the arc's name for `brief`. Refused
/// when the name is queued there for another brief, one that would run where
/// the arc does.
///
/// An entry dropped, or whose arc was a generation since discarded, is
/// history: the name it was queued under is free for any brief. Where the
/// name alone means nothing, only an entry holding the brief is read.
fn queued_entry<'a>(g: &'a Ground, brief: &crate::brief::BriefOutcome) -> Waiting<'a> {
    let queued = g.find(|e| {
        g.is_named(e)
            && !is_carried(&g.log, e)
            && !is_discarded(&g.log, e)
            && (e.brief_id == brief.id || (g.named && runs_beside(g, e)))
    });
    match queued {
        Some((record, e)) if e.brief_id != brief.id => Err(ArcError::Refused(format!(
            "entry {} of cycle {} is queued for arc {} with the brief {}, not {}",
            e.n, record.id, g.link.name, e.brief, brief.path
        ))),
        found => Ok(found),
    }
}

/// The entry of `g`'s cycles whose arc was a discarded generation of this
/// one on the same brief. An arc opened again on the brief its discarded
/// generation was queued with is the same planned work run again: it refills
/// that entry, which stays listed, rather than leaving it to read dropped
/// beside a new unlisted one.
fn retried_entry<'a>(g: &'a Ground, brief: &crate::brief::BriefOutcome) -> Waiting<'a> {
    Ok(g.find(|e| g.is_named(e) && e.brief_id == brief.id && is_discarded(&g.log, e)))
}

/// The entry of `g`'s cycles that holds `brief` and that nobody queued.
fn free_entry<'a>(g: &'a Ground, brief: &crate::brief::BriefOutcome) -> Waiting<'a> {
    Ok(g.find(|e| {
        e.brief_id == brief.id
            && e.arc_name.is_none()
            && e.dropped.is_none()
            && !is_carried(&g.log, e)
    }))
}

/// [`free_entry`] for one that was dropped by hand, which an arc opened on
/// its brief takes up again when nothing else waits for it.
fn given_up_entry<'a>(g: &'a Ground, brief: &crate::brief::BriefOutcome) -> Waiting<'a> {
    Ok(g.find(|e| {
        e.brief_id == brief.id
            && e.arc_name.is_none()
            && e.dropped.is_some()
            && !is_carried(&g.log, e)
    }))
}

/// Whether the work of `e`, an entry in `g`, is in the project the arc being
/// placed is in, or in `g`'s own: where the arc's name could be the one `e`
/// was queued under.
fn runs_beside(g: &Ground, e: &CycleEntry) -> bool {
    let own = project_dir_of(&g.repo);
    let project = e.project.as_deref().unwrap_or(&own);
    project == own || g.link.project.as_deref() == Some(project)
}

/// Whether `record` holds nothing but the entry carrying `link` and the
/// sketches it came from: a cycle of its own, which a placement on the
/// cycle the work belongs to may empty.
fn alone_with(record: &CycleRecord, link: &CycleArc) -> bool {
    let [entry] = record.entries.as_slice() else {
        return false;
    };
    entry.arc.as_ref() == Some(link)
        && record
            .sketches
            .iter()
            .all(|s| s.dropped.is_some() || entry.from.contains(&s.letter))
}

/// Empty cycle `id` of this checkout, a cycle of its own for the arc
/// `link` names, now that the arc is on cycle `to` in another checkout: its
/// entry and sketches are taken off and it names where the work went, so it
/// reads closed ([`cycle_closed`]) and the arc is carried once. The sketches
/// stay in their store; the entry the arc filled says where the work came
/// from.
fn release_to(
    paths: &Paths,
    repo: &Path,
    id: &str,
    link: &CycleArc,
    to: &str,
) -> Result<(), ArcError> {
    let _held = hold_cycle(paths, repo, id)?;
    let mut record = load(paths, repo, id)?;
    let local = CycleArc {
        project: None,
        ..link.clone()
    };
    if !alone_with(&record, &local) {
        return Ok(());
    }
    let n = record.entries[0].n;
    remove_entry(&mut record, n);
    record.sketches.clear();
    record.moved_to = Some(to.to_string());
    save(&mut record)
}

/// Record a brief the brief skill wrote, and put it on its cycle as listed
/// work.
///
/// The brief is recorded ([`crate::brief::record`], which writes its id line
/// and names the sketch it came from) once nothing is left to refuse: the
/// whole placement is decided in memory, against the records it will write,
/// so a refusal leaves the brief, its record and every cycle as they were.
/// Its cycle is `cycle` when given,
/// else the one holding `sketch`, else the one holding `from_brief`, else a
/// new cycle named `name`. A `from_brief` that is on no cycle and is no arc's
/// brief is recorded on the sketch as the brief that wrote it up. The brief
/// then gets an entry from the sketch's letter, or from `from_brief`'s,
/// unless a free entry already holds it.
pub fn place_brief(paths: &Paths, repo: &Path, req: PlaceBrief) -> Result<Placed, ArcError> {
    let sketches: Vec<String> = req.sketch.map(str::to_string).into_iter().collect();
    record_and_place(paths, repo, req, &sketches).map(|(_, placed)| placed)
}

/// [`place_brief`], and what became of the brief's own record. `sketches` are
/// all the ones the brief came from, `req.sketch` among them.
pub fn record_and_place(
    paths: &Paths,
    repo: &Path,
    req: PlaceBrief,
    sketches: &[String],
) -> Result<(crate::brief::BriefOutcome, Placed), ArcError> {
    let _placing = hold_placement(paths, repo)?;
    // A writer that holds no placement lock can record one of these briefs
    // between the decision and the write, under another id. The decision is
    // then made again, against the record that is there.
    for _ in 0..3 {
        if let Some(done) = decide_and_place(paths, repo, req.clone(), sketches)? {
            return Ok(done);
        }
    }
    Err(ArcError::Refused(format!(
        "brief {} is being recorded by another writer: run this again",
        req.brief
    )))
}

/// The records a placement writes beside the cycle's own, decided and held
/// until nothing is left to refuse.
struct BriefWrites<'a> {
    /// The paths as the caller gave them.
    path: &'a str,
    from_path: Option<&'a str>,
    brief: &'a crate::brief::BriefRecord,
    from_brief: Option<&'a crate::brief::BriefRecord>,
    sketches: &'a [String],
    by: &'a By,
}

impl BriefWrites<'_> {
    /// Write them. `None` when a brief turned out to be recorded under
    /// another id than the one the placement was decided with.
    fn write(
        &self,
        paths: &Paths,
        repo: &Path,
    ) -> Result<Option<crate::brief::BriefOutcome>, ArcError> {
        let BriefWrites { brief, by, .. } = self;
        let outcome =
            crate::brief::record_as(paths, repo, self.path, self.sketches, by, Some(&brief.id))?;
        if let (Some(path), Some(from)) = (self.from_path, self.from_brief) {
            let found = crate::brief::ensure_as(paths, repo, path, by, Some(&from.id))?;
            if found.id != from.id {
                return Ok(None);
            }
        }
        Ok((outcome.id == brief.id).then_some(outcome))
    }
}

/// One pass of [`record_and_place`]: decide, then write. `None` when the
/// decision was overtaken and nothing of the cycle was written.
fn decide_and_place(
    paths: &Paths,
    repo: &Path,
    req: PlaceBrief,
    sketches: &[String],
) -> Result<Option<(crate::brief::BriefOutcome, Placed)>, ArcError> {
    let path = crate::brief::recordable(repo, req.brief, sketches)?;
    crate::brief::placeable(repo, &path)?;
    let here = project_dir_of(repo);
    // Read before the briefs are, because reading a cycle written before
    // briefs had records mints them.
    let all = cycles(paths, repo);
    let brief = crate::brief::foresee(paths, repo, req.brief, req.by)?;
    let from_brief = match req.from_brief {
        Some(path) => {
            let from = crate::brief::foresee(paths, repo, path, req.by)?;
            let same = (&from.project_dir, &from.path) == (&brief.project_dir, &brief.path);
            Some(if same { brief.clone() } else { from })
        }
        None => None,
    };
    let writes = BriefWrites {
        path: req.brief,
        from_path: req.from_brief,
        brief: &brief,
        from_brief: from_brief.as_ref(),
        sketches,
        by: req.by,
    };
    let outside: Vec<crate::waits::WaitName> = req
        .waits_on
        .iter()
        .cloned()
        .map(crate::waits::WaitName::Record)
        .collect();
    let holds = |record: &CycleRecord, id: &str| {
        record.entries.iter().any(|e| e.of_brief(id))
            || record
                .sketches
                .iter()
                .any(|s| s.brief_id.as_deref() == Some(id))
    };
    let from_placed = from_brief
        .as_ref()
        .and_then(|f| all.iter().find(|r| holds(r, &f.id)))
        .map(|r| r.id.clone());

    let mut started = false;
    let cycle_id = if let Some(id) = req.cycle {
        Some(load(paths, repo, id)?.id)
    } else if let Some(found) = req.sketch.and_then(|s| find_by_sketch(paths, repo, s)) {
        Some(found.id)
    } else if let Some(id) = &from_placed {
        Some(id.clone())
    } else {
        // A new cycle's entry comes from its sketch, and only `sketch` can
        // be one, so a cycle with nothing to come from is never started.
        if req.sketch.is_none() {
            return Err(ArcError::Refused(format!(
                "brief {} is on no cycle: name the sketch it was written from to start one",
                brief.path
            )));
        }
        if req.name.is_none() {
            return Err(ArcError::Refused(format!(
                "brief {} is on no cycle: name the cycle to start for it",
                brief.path
            )));
        }
        started = true;
        None
    };
    // A new cycle is built in memory and written once, at the end, so a
    // refusal on the way leaves no cycle behind; a cycle already there is
    // held for the whole read, change and write.
    let (_held, mut record) = match &cycle_id {
        Some(id) => (hold_cycle(paths, repo, id)?, load(paths, repo, id)?),
        None => {
            let name = req.name.unwrap_or_default();
            (None, new_cycle(paths, repo, name, creator(req.by))?)
        }
    };
    let cycle_id = record.id.clone();
    refuse_newer("cycle", &cycle_id, record.version)?;
    let log = arc_log_text(paths, repo);
    let mut changed = false;
    let mut proposed = false;
    let letter = match req.sketch {
        Some(s) => {
            let written_from = from_brief.as_ref().map(|f| f.id.as_str());
            let (letter, added) = add_sketch_held(paths, repo, &mut record, s, None, written_from)?;
            changed |= added;
            if let Some(reason) = req.propose {
                proposed = propose_held(&mut record, &letter, reason, req.by.public_session())?;
                changed |= proposed;
            }
            Some(letter)
        }
        None => {
            if req.propose.is_some() {
                return Err(ArcError::Refused(format!(
                    "brief {} names no sketch to propose as a want of its own",
                    brief.path
                )));
            }
            None
        }
    };

    let mut linked = false;
    if let Some(f) = &from_brief {
        let run = is_arcs_brief(repo, &log, &f.path_from(&here))
            || f.project_from(&here).is_some_and(|project| {
                let home = Path::new(&project);
                is_arcs_brief(home, &arc_log_text(paths, home), &f.path)
            });
        if from_placed.is_none() && !holds(&record, &f.id) && !run {
            let Some(letter) = &letter else {
                return Err(ArcError::Refused(format!(
                    "brief {} follows {}, which is on no cycle: name the sketch {} wrote up",
                    brief.path, f.path, f.path
                )));
            };
            let Some(s) = record.sketches.iter_mut().find(|s| &s.letter == letter) else {
                return Err(ArcError::Refused(format!(
                    "cycle {cycle_id} has no sketch {letter}"
                )));
            };
            match &s.brief_id {
                None => {
                    s.brief = Some(f.path_from(&here));
                    s.brief_id = Some(f.id.clone());
                    linked = true;
                }
                Some(held) if *held == f.id => {}
                Some(_) => {
                    return Err(ArcError::Refused(format!(
                        "sketch {letter} already carries the brief {}",
                        s.brief.clone().unwrap_or_default()
                    )));
                }
            }
        }
    }

    if let Some(n) = req.entry {
        let waits = match req.waits.is_empty() {
            true => None,
            false => Some(checked_waits(&record, n, req.waits.clone())?),
        };
        let spike = crate::spike_brief::foresee_work(paths, repo, &brief, req.by)?;
        if let Some(spike) = &spike {
            refuse_work_already_on_a_cycle(paths, repo, &record, &spike.work())?;
        }
        let Some(e) = record.entries.iter_mut().find(|e| e.n == n) else {
            return Err(ArcError::Refused(format!(
                "cycle {cycle_id} has no entry {n}"
            )));
        };
        if e.work.is_some() {
            return Err(ArcError::Refused(format!(
                "entry {n} of cycle {cycle_id} is a {}, not a stub",
                e.kind().as_str()
            )));
        }
        let Some(stub) = e
            .stub
            .clone()
            .filter(|_| e.dropped.is_none() && e.arc.is_none())
        else {
            return Err(ArcError::Refused(format!(
                "entry {n} of cycle {cycle_id} is not a stub"
            )));
        };
        if stub.brief_id == brief.id {
            return Err(ArcError::Refused(format!(
                "brief {} promised entry {n}; the entry's brief is a brief of its own",
                brief.path
            )));
        }
        e.brief = brief.path.clone();
        e.brief_id = brief.id.clone();
        e.project = brief.project_from(&here);
        e.label = e.label.take().or(Some(stub.text));
        e.stub = None;
        if let Some(spike) = &spike {
            e.becomes(spike.work(), Some(brief.id.clone()));
        }
        // A sketch this placement named comes into the entry, or it would
        // stay pending and hold the cycle open with nothing to come from it.
        if let Some(letter) = &letter {
            if !e.from.contains(letter) {
                e.from.push(letter.clone());
            }
        }
        if let Some(waits) = waits {
            e.waits = waits;
        }
        if let Some(note) = req.note.map(str::trim).filter(|s| !s.is_empty()) {
            e.note = Some(note.to_string());
        }
        if let Some(at) = wait_loop(&record.entries) {
            return Err(ArcError::Refused(format!(
                "the waits would close a loop through entry {at}"
            )));
        }
        record.shelved = None;
        crate::waits::put_waits(&mut record, n, outside)?;
        if spike.is_some() {
            record.version = record.version.max(WORK_VERSION);
        }
        let Some(outcome) = writes.write(paths, repo)? else {
            return Ok(None);
        };
        if let Some(spike) = &spike {
            spike.write(paths, repo)?;
        }
        save(&mut record)?;
        log_proposed(paths, repo, &record, proposed.then_some(&letter), req.by);
        return Ok(Some((outcome, placed(&record, Some(n), Outcome::Filled))));
    }

    let free = record
        .entries
        .iter()
        .find(|e| e.of_brief(&brief.id) && e.arc_name.is_none() && !is_carried(&log, e))
        // A brief recorded again while its entry is queued and has not
        // started is that entry: the queue named the work, it did not make
        // it other work. An entry dropped, or whose arc was a generation
        // since discarded, is history and is not waiting for this brief.
        .or_else(|| {
            record.entries.iter().find(|e| {
                e.brief_id == brief.id
                    && e.arc_name.is_some()
                    && e.dropped.is_none()
                    && !is_carried(&log, e)
                    && !is_discarded(&log, e)
            })
        })
        // And while its arc is open it is the entry that arc carries: a
        // brief changed under running work is still that work. Only a brief
        // recorded again after its arc joined is work to run again.
        .or_else(|| {
            record.entries.iter().find(|e| {
                e.brief_id == brief.id
                    && e.arc
                        .as_ref()
                        .is_some_and(|link| link_status(&log, link) == LinkStatus::Open)
            })
        })
        .map(|e| e.n);
    if let Some(n) = free {
        changed |= crate::waits::put_waits(&mut record, n, outside)?;
        let Some(recorded) = writes.write(paths, repo)? else {
            return Ok(None);
        };
        if linked || changed {
            save(&mut record)?;
        }
        log_proposed(paths, repo, &record, proposed.then_some(&letter), req.by);
        let outcome = if linked {
            Outcome::Linked
        } else {
            Outcome::Already
        };
        return Ok(Some((recorded, placed(&record, Some(n), outcome))));
    }

    let from: Vec<String> = match (&letter, &from_brief) {
        (Some(l), _) => vec![l.clone()],
        (None, Some(f)) => letters_of(&record, &f.id),
        (None, None) => Vec::new(),
    };
    if from.is_empty() {
        return Err(ArcError::Refused(format!(
            "brief {} has no sketch to come from: name the sketch it was written from",
            brief.path
        )));
    }
    let spike = crate::spike_brief::foresee_work(paths, repo, &brief, req.by)?;
    let n = push_entry(
        paths,
        repo,
        &mut record,
        NewEntry {
            brief: brief.path_from(&here),
            waits: req.waits,
            from,
            note: req.note.map(str::to_string),
            listed: Some(true),
            ..NewEntry::default()
        },
        |_| {
            Ok(Reached {
                path: brief.path.clone(),
                id: brief.id.clone(),
                project: brief.project_from(&here),
                work: spike.as_ref().map(|s| s.work()),
            })
        },
    )?;
    crate::waits::put_waits(&mut record, n, outside)?;
    let Some(recorded) = writes.write(paths, repo)? else {
        return Ok(None);
    };
    if let Some(spike) = &spike {
        spike.write(paths, repo)?;
    }
    save(&mut record)?;
    log_proposed(paths, repo, &record, proposed.then_some(&letter), req.by);
    let outcome = if started {
        Outcome::Started
    } else if linked {
        Outcome::Linked
    } else {
        Outcome::Added
    };
    Ok(Some((recorded, placed(&record, Some(n), outcome))))
}

/// The longest group label the writer takes, in characters.
pub const GROUP_MAX_CHARS: usize = 48;

/// `group` as the writer stores it: trimmed, one line, and at most
/// [`GROUP_MAX_CHARS`] characters. Refused when empty or longer, or when it
/// runs over a line.
pub fn group_label(group: &str) -> Result<String, ArcError> {
    let group = group.trim();
    if group.is_empty() {
        return Err(ArcError::Refused(
            "a group is a short label: name it in a few words".into(),
        ));
    }
    if group.contains(['\n', '\r']) {
        return Err(ArcError::Refused("a group is one line".into()));
    }
    if group.chars().count() > GROUP_MAX_CHARS {
        return Err(ArcError::Refused(format!(
            "a group is at most {GROUP_MAX_CHARS} characters: {group}"
        )));
    }
    Ok(group.to_string())
}

/// Record the work brief `brief` (a path or a record id) promised and no
/// brief of its own carries yet, each as a stub on the cycle
/// that holds the brief: `cycle` when given, else the most recently changed
/// one with an entry or a sketch holding it. `group`, when given, is set on
/// every entry the call names ([`group_label`]).
///
/// A stub comes from the letters the brief came from, has no
/// brief, waits on nothing, and is listed work. Work the brief already
/// promised on the cycle, and not dropped, is that entry again, so saying it
/// twice writes nothing beyond a group it did not have. Refused for empty
/// text, a brief with no record, and a brief no cycle holds. Nothing reads a
/// brief's Exit to guess what it promised, or how to group it: this is the
/// user's or a session's statement.
pub fn add_stubs(
    paths: &Paths,
    repo: &Path,
    brief: &str,
    texts: &[String],
    cycle: Option<&str>,
    group: Option<&str>,
) -> Result<Vec<Placed>, ArcError> {
    let texts: Vec<String> = texts.iter().map(|p| p.trim().to_string()).collect();
    if texts.is_empty() || texts.iter().any(String::is_empty) {
        return Err(ArcError::Refused(
            "name each piece of work the brief promises, in a few words".into(),
        ));
    }
    let group = group.map(group_label).transpose()?;
    let record = if valid_id(brief) {
        crate::brief::find_brief(paths, brief)
            .into_iter()
            .next()
            .map(|(_, r)| r)
    } else {
        crate::brief::resolve_anywhere(paths, repo, brief)
    }
    .ok_or_else(|| ArcError::Refused(format!("no brief record answers for {brief}")))?;
    let _placing = hold_placement(paths, repo)?;
    let holds = |r: &CycleRecord| {
        r.entries.iter().any(|e| e.of_brief(&record.id))
            || r.sketches
                .iter()
                .any(|s| s.brief_id.as_deref() == Some(record.id.as_str()))
    };
    let cycle_id = match cycle {
        Some(id) => {
            let found = load(paths, repo, id)?;
            if !holds(&found) {
                return Err(ArcError::Refused(format!(
                    "cycle {} does not hold brief {}",
                    found.id, record.path
                )));
            }
            found.id
        }
        None => cycles(paths, repo)
            .into_iter()
            .find(|r| holds(r))
            .map(|r| r.id)
            .ok_or_else(|| {
                ArcError::Refused(format!(
                    "brief {} is on no cycle: record it on its cycle before recording what it promises",
                    record.path
                ))
            })?,
    };
    let _held = hold_cycle(paths, repo, &cycle_id)?;
    let mut cycle = load(paths, repo, &cycle_id)?;
    let from = letters_of(&cycle, &record.id);
    if from.is_empty() {
        return Err(ArcError::Refused(format!(
            "brief {} has no sketch on cycle {cycle_id} for its promised work to come from",
            record.path
        )));
    }
    let mut placed_entries = Vec::new();
    let mut changed = false;
    for text in texts {
        let already = cycle.entries.iter_mut().find(|e| {
            e.dropped.is_none()
                && e.stub
                    .as_ref()
                    .is_some_and(|p| p.brief_id == record.id && p.text == text)
        });
        if let Some(e) = already {
            let n = e.n;
            if group.is_some() && e.group != group {
                e.group = group.clone();
                changed = true;
            }
            placed_entries.push(placed(&cycle, Some(n), Outcome::Already));
            continue;
        }
        let n = next_number(&cycle);
        cycle.entries.push(CycleEntry {
            n,
            from: from.clone(),
            added: now_iso8601(),
            stub: Some(Stub {
                brief: record.path_from(&cycle.project_dir),
                brief_id: record.id.clone(),
                text,
                taken: None,
            }),
            group: group.clone(),
            ..CycleEntry::default()
        });
        cycle.next_n = n + 1;
        undrop_sketches(&mut cycle, n);
        cycle.shelved = None;
        changed = true;
        placed_entries.push(placed(&cycle, Some(n), Outcome::Added));
    }
    if changed {
        save(&mut cycle)?;
    }
    Ok(placed_entries)
}

/// Set `group` on entries `entries` of cycle `cycle`, or clear it when
/// `group` is `None`, and return the numbers whose group changed. Any entry
/// may carry a group, whatever its state. Refused when no entry is named,
/// when the cycle has no entry of a number named, and for a group
/// [`group_label`] refuses. Writes nothing when nothing changes.
pub fn set_group(
    paths: &Paths,
    repo: &Path,
    cycle: &str,
    entries: &[u32],
    group: Option<&str>,
) -> Result<Vec<u32>, ArcError> {
    if entries.is_empty() {
        return Err(ArcError::Refused(
            "name the entries to group, by number".into(),
        ));
    }
    let group = group.map(group_label).transpose()?;
    let cycle_id = load(paths, repo, cycle)?.id;
    let _held = hold_cycle(paths, repo, &cycle_id)?;
    let mut record = load(paths, repo, &cycle_id)?;
    if let Some(n) = entries.iter().find(|n| record.entry(**n).is_none()) {
        return Err(ArcError::Refused(format!(
            "cycle {cycle_id} has no entry {n}"
        )));
    }
    let mut moved = Vec::new();
    for e in record.entries.iter_mut() {
        if entries.contains(&e.n) && e.group != group {
            e.group = group.clone();
            moved.push(e.n);
        }
    }
    if !moved.is_empty() {
        save(&mut record)?;
    }
    Ok(moved)
}

/// What [`take_stub`] did: the entry it marked and the work it holds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TakenUp {
    /// The cycle's id.
    pub cycle: String,
    /// The cycle's name.
    pub name: String,
    /// The entry's number.
    pub n: u32,
    /// The promised work, in the promising brief's words.
    pub text: String,
    /// The promising brief's path.
    pub promised_by: String,
    /// The promising brief's record id.
    pub promised_by_id: String,
    /// The entry's group, when it has one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    /// The session now writing the brief.
    pub session: String,
    /// The session that held it before, when another one had taken it up.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from_session: Option<String>,
}

/// Mark stub `n` of cycle `cycle` as taken up by `session`, the
/// one writing its brief, so a surface can say it is being briefed rather
/// than offer to brief it again. Taking it up again, from this session or
/// another, moves the mark: the latest session to take it up is the one
/// writing it. Refused when the cycle has no entry `n`, when the entry is
/// not a stub (it has a brief, an arc, or was dropped), and for an empty
/// session. The mark goes with the stub when `brief record --entry`
/// fills the entry.
pub fn take_stub(
    paths: &Paths,
    repo: &Path,
    cycle: &str,
    n: u32,
    session: &str,
) -> Result<TakenUp, ArcError> {
    let session = session.trim();
    if session.is_empty() {
        return Err(ArcError::Refused(
            "name the session taking the entry up".into(),
        ));
    }
    let cycle_id = load(paths, repo, cycle)?.id;
    let _held = hold_cycle(paths, repo, &cycle_id)?;
    let mut record = load(paths, repo, &cycle_id)?;
    let Some(entry) = record.entries.iter_mut().find(|e| e.n == n) else {
        return Err(ArcError::Refused(format!(
            "cycle {cycle_id} has no entry {n}"
        )));
    };
    if entry.dropped.is_some() {
        return Err(ArcError::Refused(format!(
            "entry {n} of cycle {cycle_id} was dropped"
        )));
    }
    if entry.arc.is_some() {
        return Err(ArcError::Refused(format!(
            "entry {n} of cycle {cycle_id} has an arc, so it is not a stub"
        )));
    }
    let kind = entry.kind();
    let Some(stub) = entry.stub.as_mut() else {
        return Err(ArcError::Refused(match kind {
            EntryKind::Spike | EntryKind::Checklist => format!(
                "entry {n} of cycle {cycle_id} is a {}, not a stub",
                kind.as_str()
            ),
            EntryKind::Arc | EntryKind::Stub => {
                format!("entry {n} of cycle {cycle_id} has a brief, so it is not a stub")
            }
        }));
    };
    let from_session = stub
        .taken
        .as_ref()
        .map(|t| t.session.clone())
        .filter(|s| s != session);
    let up = TakenUp {
        cycle: cycle_id.clone(),
        name: record.name.clone(),
        n,
        text: stub.text.clone(),
        promised_by: stub.brief.clone(),
        promised_by_id: stub.brief_id.clone(),
        group: entry.group.clone(),
        session: session.to_string(),
        from_session,
    };
    let unchanged = stub.taken.as_ref().is_some_and(|t| t.session == session);
    if !unchanged {
        stub.taken = Some(Taken {
            session: session.to_string(),
            at: now_iso8601(),
        });
        save(&mut record)?;
    }
    Ok(up)
}

/// The session that took up stub `n` of cycle `cycle`, live or
/// not, or none when nobody has it. Refused when the cycle has no entry `n`.
pub fn stub_taken_by(
    paths: &Paths,
    repo: &Path,
    cycle: &str,
    n: u32,
) -> Result<Option<String>, ArcError> {
    let record = load(paths, repo, cycle)?;
    let Some(entry) = record.entries.iter().find(|e| e.n == n) else {
        return Err(ArcError::Refused(format!(
            "cycle {} has no entry {n}",
            record.id
        )));
    };
    Ok(entry
        .stub
        .as_ref()
        .and_then(|p| p.taken.as_ref())
        .map(|t| t.session.clone()))
}

/// Take `session`'s mark off stub `n` of cycle `cycle`, the other
/// half of [`take_stub`]: the entry is offered to be briefed or dropped
/// again. True when the mark was there. Nothing is written when it was not:
/// another session may have taken the entry up since, or its brief may have
/// been recorded. Refused when the cycle has no entry `n`.
pub fn release_stub(
    paths: &Paths,
    repo: &Path,
    cycle: &str,
    n: u32,
    session: &str,
) -> Result<bool, ArcError> {
    let cycle_id = load(paths, repo, cycle)?.id;
    let _held = hold_cycle(paths, repo, &cycle_id)?;
    let mut record = load(paths, repo, &cycle_id)?;
    let Some(entry) = record.entries.iter_mut().find(|e| e.n == n) else {
        return Err(ArcError::Refused(format!(
            "cycle {cycle_id} has no entry {n}"
        )));
    };
    let Some(stub) = entry
        .stub
        .as_mut()
        .filter(|p| p.taken.as_ref().is_some_and(|t| t.session == session))
    else {
        return Ok(false);
    };
    stub.taken = None;
    save(&mut record)?;
    Ok(true)
}

/// The work-log line for a proposal a placement wrote, once the record that
/// holds it is saved. `letter` is the proposed sketch, when one was.
fn log_proposed(
    paths: &Paths,
    repo: &Path,
    record: &CycleRecord,
    letter: Option<&Option<String>>,
    by: &By,
) {
    if let Some(Some(letter)) = letter {
        log_lineage(paths, repo, record, letter, WorkKind::SketchProposed, by);
    }
}

/// Queue arc `arc` to run brief `brief` on its cycle, as listed work.
///
/// Refused when the name is not an arc name, or another entry of this
/// checkout holds it and is neither joined nor dropped: a name is held by one
/// unsettled entry at a time. The cycle is `cycle` when given, else the one
/// holding the brief. `after` names the arc whose entry this one waits on.
/// A free entry nobody queued that holds the brief is named in place;
/// otherwise a new entry is added, from `from` or from the letters the brief
/// already came from. Refused, before any cycle is written, when another arc
/// holds the brief ([`brief_holder`]), on any project's cycle: every arc has a
/// brief of its own, so a brief whose arc is queued, open or joined is never
/// queued again.
pub fn queue_arc(paths: &Paths, repo: &Path, req: QueueArc) -> Result<Placed, ArcError> {
    validate_arc_name(req.arc).map_err(ArcError::InvalidName)?;
    // The already-queued check reads every cycle, so it is made under the
    // placement lock and holds until the entry is written.
    let _placing = hold_placement(paths, repo)?;
    let log = arc_log_text(paths, repo);
    let all = cycles(paths, repo);
    for record in &all {
        let states = entry_states(&log, record);
        for (e, (_, state)) in record.entries.iter().zip(states) {
            if e.arc_name.as_deref() == Some(req.arc) && !state.is_settled() {
                return Err(ArcError::Refused(format!(
                    "arc {} is already queued as entry {} of cycle {}",
                    req.arc, e.n, record.id
                )));
            }
        }
    }
    let path = crate::brief::placeable(repo, req.brief)?;
    let brief = crate::brief::ensure(paths, repo, &path, req.by)?;
    refuse_a_spikes_brief(paths, repo, &brief)?;
    let (id, path) = (Some(brief.id.as_str()), brief.path.as_str());
    let holder = brief_holder(&log, &all, id, path, req.arc, &|_, _, _| false)
        .or_else(|| held_elsewhere(paths, repo, &brief.id, req.arc));
    if let Some(h) = holder {
        return Err(ArcError::Refused(format!(
            "brief {} already carries arc {} (entry {} of cycle {}); write a brief of its own for {}",
            brief.path, h.arc, h.n, h.cycle, req.arc
        )));
    }
    let cycle_id = match req.cycle {
        Some(id) => load(paths, repo, id)?.id,
        None => all
            .iter()
            .find(|r| {
                r.entries.iter().any(|e| e.brief_id == brief.id)
                    || r.sketches
                        .iter()
                        .any(|s| s.brief_id.as_deref() == Some(brief.id.as_str()))
            })
            .map(|r| r.id.clone())
            .ok_or_else(|| ArcError::Refused(format!("no cycle holds {}; name one", brief.path)))?,
    };

    let _held = hold_cycle(paths, repo, &cycle_id)?;
    let mut record = load(paths, repo, &cycle_id)?;
    let mut waits = req.waits;
    if let Some(after) = req.after {
        let Some(e) = record
            .entries
            .iter()
            .find(|e| e.arc_name.as_deref() == Some(after))
        else {
            return Err(ArcError::Refused(format!(
                "cycle {cycle_id} has no entry queued for arc {after}"
            )));
        };
        if !waits.contains(&e.n) {
            waits.push(e.n);
        }
    }
    let stated_by = req.by.public_session().map(|session| StatedBy {
        extra: Extra::new(),
        session: session.to_owned(),
        turn: req.by.turn,
        added: false,
    });
    let label = req
        .label
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let free = record
        .entries
        .iter()
        .position(|e| e.brief_id == brief.id && e.arc_name.is_none() && !is_carried(&log, e));
    let (n, outcome) = if let Some(at) = free {
        let n = record.entries[at].n;
        let waits = checked_waits(&record, n, waits)?;
        let mut entries = record.entries.clone();
        let e = &mut entries[at];
        e.arc_name = Some(req.arc.to_string());
        e.label = label.clone();
        e.stated_by = stated_by;
        e.listed = true;
        for w in waits {
            if !e.waits.contains(&w) {
                e.waits.push(w);
            }
        }
        if let Some(at) = wait_loop(&entries) {
            return Err(ArcError::Refused(format!(
                "the waits would close a loop through entry {at}"
            )));
        }
        record.entries = entries;
        record.shelved = None;
        (n, Outcome::Named)
    } else {
        let from = if req.from.is_empty() {
            queued_letters(paths, &record, &brief.id)
        } else {
            req.from
        };
        let stated_by = stated_by.map(|s| StatedBy { added: true, ..s });
        let n = add_entry_held(
            paths,
            repo,
            &mut record,
            NewEntry {
                brief: brief.path_here(),
                waits,
                from,
                arc_name: Some(req.arc.to_string()),
                label: label.clone(),
                stated_by,
                listed: Some(true),
                ..NewEntry::default()
            },
            req.by,
        )?;
        (n, Outcome::Added)
    };
    save(&mut record)?;
    let mut detail = serde_json::json!({ "arc": req.arc, "brief": brief.id });
    if let Some(label) = &label {
        detail["label"] = serde_json::Value::String(label.clone());
    }
    log_work(
        paths,
        repo,
        WorkKind::ArcQueued,
        WorkObject::Cycle {
            cycle: record.id.clone(),
            n,
        },
        detail,
        req.by,
    );
    Ok(placed(&record, Some(n), outcome))
}

/// The letters a queued arc for brief `brief_id` comes from on `record`: the
/// latest entry already holding the brief, else a sketch the brief's record
/// names as one it came from, else the sketch the brief wrote up.
pub(crate) fn queued_letters(paths: &Paths, record: &CycleRecord, brief_id: &str) -> Vec<String> {
    if let Some(e) = record
        .entries
        .iter()
        .filter(|e| e.of_brief(brief_id))
        .max_by_key(|e| e.n)
    {
        return e.from.clone();
    }
    let came_from: Vec<String> = crate::brief::find_brief(paths, brief_id)
        .into_iter()
        .flat_map(|(_, r)| r.sketches)
        .collect();
    if let Some(s) = record.sketches.iter().find(|s| came_from.contains(&s.id)) {
        return vec![s.letter.clone()];
    }
    letters_of(record, brief_id)
}

/// The letters brief `brief_id` came from on `record`: the latest entry
/// holding it, else the sketch it wrote up.
fn letters_of(record: &CycleRecord, brief_id: &str) -> Vec<String> {
    if let Some(e) = record
        .entries
        .iter()
        .filter(|e| e.of_brief(brief_id))
        .max_by_key(|e| e.n)
    {
        return e.from.clone();
    }
    record
        .sketches
        .iter()
        .find(|s| s.brief_id.as_deref() == Some(brief_id))
        .map(|s| vec![s.letter.clone()])
        .unwrap_or_default()
}

/// Attach the arc `link` names to entry `n` of cycle `id` under the cycle's
/// lock.
fn fill(
    paths: &Paths,
    repo: &Path,
    id: &str,
    n: u32,
    link: &CycleArc,
    log: &str,
) -> Result<Placed, ArcError> {
    let _held = hold_cycle(paths, repo, id)?;
    let mut record = load(paths, repo, id)?;
    let (_, changed) = attach_link_held(paths, repo, &mut record, n, link.clone(), log)?;
    if changed {
        save(&mut record)?;
    }
    Ok(placed(&record, Some(n), Outcome::Filled))
}

/// Add an entry for `brief` from `from` to cycle `id` and attach `arc` to it,
/// under one hold of the cycle's lock and in one write. An entry nobody
/// listed waits on nothing.
#[allow(clippy::too_many_arguments)]
fn add_carried(
    paths: &Paths,
    repo: &Path,
    id: &str,
    brief: &str,
    from: Vec<String>,
    link: &CycleArc,
    listed: bool,
    log: &str,
) -> Result<Placed, ArcError> {
    let _held = hold_cycle(paths, repo, id)?;
    let mut record = load(paths, repo, id)?;
    let n = add_entry_held(
        paths,
        repo,
        &mut record,
        NewEntry {
            brief: brief.to_string(),
            from,
            arc_name: Some(link.name.clone()),
            listed: Some(listed),
            ..NewEntry::default()
        },
        &By::none(),
    )?;
    attach_link_held(paths, repo, &mut record, n, link.clone(), log)?;
    save(&mut record)?;
    Ok(placed(&record, Some(n), Outcome::Added))
}

/// A placement's answer for entry `n` of `record`.
fn placed(record: &CycleRecord, n: Option<u32>, outcome: Outcome) -> Placed {
    Placed {
        cycle: record.id.clone(),
        name: record.name.clone(),
        n,
        letter: n
            .and_then(|n| record.entry(n))
            .and_then(|e| e.from.first().cloned()),
        outcome,
    }
}

/// Who a new cycle is created by: the caller's session, when it is public.
fn creator(by: &By) -> Option<&str> {
    by.public_session()
}

/// Add every commit that changed brief `id` and its record does not hold.
fn refresh_brief(paths: &Paths, repo: &Path, id: &str) {
    let root = crate::brief::brief_root(paths, repo);
    let found = crate::brief::find_brief(paths, id)
        .into_iter()
        .map(|(_, r)| r)
        .find(|r| r.dir.starts_with(&root));
    if let Some(mut record) = found {
        if let Err(e) = crate::brief::refresh_versions(paths, repo, &mut record) {
            eprintln!("could not read brief {id}'s commits: {e}");
        }
    }
}

/// Whether some arc in `log` was opened on the brief at `path`, the note's
/// path read through the path gateway as a record's is ([L29]).
fn is_arcs_brief(repo: &Path, log: &str, path: &str) -> bool {
    log.lines()
        .filter_map(split_log_line)
        .any(|(_, _, marker, note)| {
            if marker != "arc-start" {
                return false;
            }
            crate::brief::relative_path(repo, note).is_ok_and(|rel| rel == path)
        })
}

/// This checkout's arc log, as text.
pub(crate) fn arc_log_text(paths: &Paths, repo: &Path) -> String {
    fs::read_to_string(tugtool_core::paths::arc_log_path_at(paths, repo)).unwrap_or_default()
}

/// What [`drop_item`] marked: an entry by its number, or a sketch by its
/// letter.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum DroppedItem {
    Entry(u32),
    Sketch(String),
}

/// Mark entry `n` or sketch `letter` of cycle `id` as dropped: one that will
/// never run. `item` is the entry's number or the sketch's letter.
///
/// Nothing is removed and nothing is renumbered. An entry whose arc is open
/// or joined is refused: a running arc is ended by discarding it, and a
/// joined one is already settled. A sketch an entry came from is refused
/// too, because that entry is what there is to drop. Dropping what is
/// already dropped changes nothing. A spike or a checklist is given up on
/// its own record, and an answered or finished one is refused
/// ([`give_up_work`]).
pub fn drop_item(
    paths: &Paths,
    repo: &Path,
    id: &str,
    item: &str,
) -> Result<DroppedItem, ArcError> {
    let _held = hold_cycle(paths, repo, id)?;
    let mut record = load(paths, repo, id)?;
    let item = item.trim();
    if let Ok(n) = item.parse::<u32>() {
        let log_path = tugtool_core::paths::arc_log_path_at(paths, repo);
        let log = fs::read_to_string(&log_path).unwrap_or_default();
        let Some(at) = record.entries.iter().position(|e| e.n == n) else {
            return Err(ArcError::Refused(format!("cycle {id} has no entry {n}")));
        };
        let link = record.entries[at].arc.clone();
        let held = link.as_ref().map(|a| a.name.as_str()).unwrap_or_default();
        match link
            .as_ref()
            .map_or(LinkStatus::NotStarted, |link| link_status(&log, link))
        {
            LinkStatus::Open => {
                return Err(ArcError::Refused(format!(
                    "entry {n} is carried by arc {held}, which is still open: discard the arc instead"
                )));
            }
            LinkStatus::Joined => {
                return Err(ArcError::Refused(format!(
                    "entry {n} has landed: arc {held} joined"
                )));
            }
            LinkStatus::Discarded | LinkStatus::NotStarted => {}
        }
        if give_up_work(paths, &record, at)? {
            return Ok(DroppedItem::Entry(n));
        }
        if mark_entry_dropped(&mut record, at) {
            save(&mut record)?;
            log_entry_dropped(paths, repo, &record, at);
        }
        return Ok(DroppedItem::Entry(n));
    }
    let letter = item.to_ascii_uppercase();
    let Some(at) = record.sketches.iter().position(|s| s.letter == letter) else {
        return Err(ArcError::Refused(format!(
            "cycle {id} has no entry or sketch {item}"
        )));
    };
    if let Some(e) = record.entries.iter().find(|e| e.from.contains(&letter)) {
        return Err(ArcError::Refused(format!(
            "sketch {letter} has entry {}: drop the entry instead",
            e.n
        )));
    }
    if record.sketches[at].dropped.is_none() {
        record.sketches[at].dropped = Some(now_iso8601());
        save(&mut record)?;
    }
    Ok(DroppedItem::Sketch(letter))
}

/// Give up the spike or checklist at index `at`, on its own record, and say
/// whether there was one to give up. The drop is never stored on the entry
/// while the record is there, so one place says it; an entry whose record is
/// gone has nowhere else to hold it, and is marked as any other is.
fn give_up_work(paths: &Paths, record: &CycleRecord, at: usize) -> Result<bool, ArcError> {
    let Some(work) = &record.entries[at].work else {
        return Ok(false);
    };
    if WorkRecord::read(paths, Path::new(&record.project_dir), work).is_none() {
        return Ok(false);
    }
    match work {
        EntryWork::Spike { id } => {
            crate::spike_record::change_spike(paths, id, |s, now| s.give_up(now))?;
        }
        EntryWork::Checklist { id } => {
            crate::checklist::change_checklist(paths, id, |l, now| l.give_up(now))?;
        }
    }
    Ok(true)
}

/// Mark the entry at index `at` dropped, and say whether that changed the
/// record. An entry a session's list put there is remembered as taken off
/// for that arc and brief, so stating the list again does not bring it back.
fn mark_entry_dropped(record: &mut CycleRecord, at: usize) -> bool {
    if record.entries[at].dropped.is_some() {
        return false;
    }
    record.entries[at].dropped = Some(now_iso8601());
    let e = &record.entries[at];
    let mark = match (&e.stated_by, &e.arc_name) {
        (Some(stated), Some(arc_name)) => Some(TakenOff {
            extra: Extra::new(),
            arc_name: arc_name.clone(),
            session: stated.session.clone(),
            brief_id: Some(e.brief_id.clone()),
        }),
        _ => None,
    };
    if let Some(mark) = mark.filter(|m| {
        !record.taken_off.iter().any(|t| {
            (&t.arc_name, &t.session, &t.brief_id) == (&m.arc_name, &m.session, &m.brief_id)
        })
    }) {
        record.taken_off.push(mark);
    }
    true
}

/// The work-log line for the entry at index `at`, dropped by hand, once the
/// record that holds the mark is saved.
fn log_entry_dropped(paths: &Paths, repo: &Path, record: &CycleRecord, at: usize) {
    let e = &record.entries[at];
    log_work(
        paths,
        repo,
        WorkKind::EntryDropped,
        WorkObject::Cycle {
            cycle: record.id.clone(),
            n: e.n,
        },
        serde_json::json!({ "brief": e.brief_id }),
        &By::none(),
    );
}

/// What [`close_cycle`] did: every item it dropped, entries in number order
/// and then sketches in letter order, and whether the cycle now reads
/// closed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ClosedCycle {
    pub dropped: Vec<DroppedItem>,
    pub closed: bool,
}

/// Close cycle `id` by hand: drop everything on it that has not run and
/// never will.
///
/// Under one hold of the cycle's lock, every entry that has not started and
/// every pending sketch is marked dropped, as [`drop_item`] marks one, and
/// the record is written once. An open spike or checklist is given up on its
/// own record first. Dropping what was left is the user saying the
/// cycle is done, so when the drop leaves it finished ([`cycle_finished`])
/// the same write sets the `completed` mark, and it closes
/// ([`cycle_closed`]) with no second gesture to move it. The cycle still
/// reopens when work is added to it. A cycle with an arc open is refused,
/// naming the arc, and nothing is written: that arc ends by its own join or
/// discard. A closed cycle with nothing to drop changes nothing.
///
/// An entry whose arc was discarded already reads dropped, so it is left as
/// it stands and is not among what this returns.
pub fn close_cycle(paths: &Paths, repo: &Path, id: &str) -> Result<ClosedCycle, ArcError> {
    let _held = hold_cycle(paths, repo, id)?;
    let mut record = load(paths, repo, id)?;
    let log = arc_log_text(paths, repo);
    // A closed spike has landed and an entry waiting on a landed record is
    // ready, so both are read before anything is marked dropped: a spike
    // entry read alone looks unstarted, and dropping it would hide that it
    // landed.
    let outside = crate::waits::OutsideReader::for_checkout(paths, repo);
    let states = entry_states_with(&log, &record, &outside.outside(&record));
    let running = running_arcs(&record, &states);
    if !running.is_empty() {
        return Err(ArcError::Refused(format!(
            "cycle {id} cannot be closed while {}",
            still_open(&running)
        )));
    }
    let mut dropped = Vec::new();
    let mut entries = Vec::new();
    for (at, (n, state)) in states.iter().enumerate() {
        if state.is_settled() {
            continue;
        }
        if give_up_work(paths, &record, at)? {
            dropped.push(DroppedItem::Entry(*n));
        } else if mark_entry_dropped(&mut record, at) {
            entries.push(at);
            dropped.push(DroppedItem::Entry(*n));
        }
    }
    for letter in pending_sketches(&record) {
        if let Some(s) = record.sketches.iter_mut().find(|s| s.letter == letter) {
            s.dropped = Some(now_iso8601());
            dropped.push(DroppedItem::Sketch(letter));
        }
    }
    let around = outside.outside(&record);
    let after = entry_states_with(&log, &record, &around);
    let mark = cycle_finished(&record, &after) && !cycle_closed(&log, &record, &after, &around);
    if mark {
        record.completed = Some(now_iso8601());
    }
    if mark || !dropped.is_empty() {
        save(&mut record)?;
        for at in entries {
            log_entry_dropped(paths, repo, &record, at);
        }
    }
    let closed = cycle_closed(&log, &record, &after, &around);
    Ok(ClosedCycle { dropped, closed })
}

/// What [`shelve_cycle`] or [`unshelve_cycle`] left: the cycle, when it was
/// shelved if it still is, and whether the call changed the record.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Shelf {
    pub id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shelved: Option<String>,
    pub changed: bool,
}

/// Shelve cycle `id`: set it aside whole, because its work can wait.
///
/// Nothing is dropped and no entry or sketch changes; the record gains the
/// time it was shelved, and every reader leaves the cycle out of view until
/// it is unshelved ([`unshelve_cycle`]) or work is added to it. A cycle with
/// an arc open is refused, naming the arc, and nothing is written: running
/// work belongs in view. Shelving a cycle already shelved changes nothing
/// and keeps the time it was first shelved.
pub fn shelve_cycle(paths: &Paths, repo: &Path, id: &str) -> Result<Shelf, ArcError> {
    let _held = hold_cycle(paths, repo, id)?;
    let mut record = load(paths, repo, id)?;
    let log = arc_log_text(paths, repo);
    let running = running_arcs(&record, &entry_states(&log, &record));
    if !running.is_empty() {
        return Err(ArcError::Refused(format!(
            "cycle {id} cannot be shelved while {}",
            still_open(&running)
        )));
    }
    let changed = record.shelved.is_none();
    if changed {
        record.shelved = Some(now_iso8601());
        save(&mut record)?;
    }
    Ok(shelf(&record, changed))
}

/// Unshelve cycle `id` by hand: clear the mark [`shelve_cycle`] wrote, so
/// the cycle is back in view exactly as it was. It is never refused over
/// the cycle's arcs, since nothing about a cycle is a reason to keep it out
/// of view. Unshelving a cycle that is not shelved changes nothing.
pub fn unshelve_cycle(paths: &Paths, repo: &Path, id: &str) -> Result<Shelf, ArcError> {
    let _held = hold_cycle(paths, repo, id)?;
    let mut record = load(paths, repo, id)?;
    let changed = record.shelved.is_some();
    if changed {
        record.shelved = None;
        save(&mut record)?;
    }
    Ok(shelf(&record, changed))
}

fn shelf(record: &CycleRecord, changed: bool) -> Shelf {
    Shelf {
        id: record.id.clone(),
        name: record.name.clone(),
        shelved: record.shelved.clone(),
        changed,
    }
}

/// What [`complete_cycle`] or [`uncomplete_cycle`] left: the cycle, the
/// mark the record holds, whether it now reads closed, and whether the call
/// changed the record.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Completion {
    pub id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub completed: Option<String>,
    pub closed: bool,
    pub changed: bool,
}

/// Move cycle `id` to Completed: the user's statement that its finished
/// work has been looked at and can be filed.
///
/// Refused, naming why, when the cycle is not finished ([`cycle_finished`]),
/// and nothing is written. A cycle already closed changes nothing, and keeps
/// any mark it has. Otherwise the record gains the time of the move, which
/// counts for as long as the cycle stays finished ([`cycle_closed`]).
pub fn complete_cycle(paths: &Paths, repo: &Path, id: &str) -> Result<Completion, ArcError> {
    let _held = hold_cycle(paths, repo, id)?;
    let mut record = load(paths, repo, id)?;
    let log = arc_log_text(paths, repo);
    let outside = crate::waits::OutsideReader::for_checkout(paths, repo).outside(&record);
    let states = entry_states_with(&log, &record, &outside);
    if !cycle_finished(&record, &states) {
        return Err(ArcError::Refused(format!(
            "cycle {id} cannot be moved to Completed while {}",
            unfinished(&record, &states)
        )));
    }
    let changed = !cycle_closed(&log, &record, &states, &outside);
    if changed {
        record.completed = Some(now_iso8601());
        save(&mut record)?;
    }
    Ok(completion(&record, true, changed))
}

/// Move cycle `id` back from Completed: clear the mark [`complete_cycle`]
/// wrote, so a finished cycle returns to the open ones and waits for the
/// user again. Never refused over the cycle's state. A cycle with no mark
/// changes nothing, and a cycle where nothing landed stays closed, since it
/// closes on its own.
pub fn uncomplete_cycle(paths: &Paths, repo: &Path, id: &str) -> Result<Completion, ArcError> {
    let _held = hold_cycle(paths, repo, id)?;
    let mut record = load(paths, repo, id)?;
    let changed = record.completed.is_some();
    if changed {
        record.completed = None;
        save(&mut record)?;
    }
    let log = arc_log_text(paths, repo);
    let outside = crate::waits::OutsideReader::for_checkout(paths, repo).outside(&record);
    let states = entry_states_with(&log, &record, &outside);
    let closed = cycle_closed(&log, &record, &states, &outside);
    Ok(completion(&record, closed, changed))
}

fn completion(record: &CycleRecord, closed: bool, changed: bool) -> Completion {
    Completion {
        id: record.id.clone(),
        name: record.name.clone(),
        completed: record.completed.clone(),
        closed,
        changed,
    }
}

/// Why a cycle whose entries read `states` is not finished, as a refusal
/// ends: what is still running, waiting, a stub or pending.
fn unfinished(record: &CycleRecord, states: &[(u32, EntryState)]) -> String {
    let running = running_arcs(record, states);
    if !running.is_empty() {
        return still_open(&running);
    }
    let open: Vec<String> = states
        .iter()
        .filter(|(_, state)| !state.is_settled())
        .map(|(n, state)| match record.entry(*n).map(CycleEntry::kind) {
            Some(EntryKind::Stub) => format!("entry {n} is a stub"),
            Some(EntryKind::Spike) => format!("entry {n} is an open question"),
            Some(EntryKind::Checklist) => format!("entry {n} is a checklist with work left"),
            _ => format!("entry {n} is {}", state.as_str()),
        })
        .collect();
    let pending = pending_sketches(record);
    let mut why = open;
    if !pending.is_empty() {
        why.push(format!("sketch {} has no entry", pending.join(", ")));
    }
    if why.is_empty() {
        return "it has no entries".to_string();
    }
    why.join(", ")
}

/// Each entry of `record` whose arc is open, named as a refusal names it.
fn running_arcs(record: &CycleRecord, states: &[(u32, EntryState)]) -> Vec<String> {
    record
        .entries
        .iter()
        .zip(states)
        .filter(|(_, (_, state))| *state == EntryState::Running)
        .map(|(e, _)| {
            let arc = e.arc.as_ref().map(|a| a.name.as_str()).unwrap_or_default();
            format!("arc {arc} (entry {})", e.n)
        })
        .collect()
}

/// The end of a refusal over `running` arcs: which are still open, and what
/// to do about them first.
fn still_open(running: &[String]) -> String {
    format!(
        "{} still open: join or discard {} first",
        match running {
            [one] => format!("{one} is"),
            many => format!("{} are", many.join(", ")),
        },
        if running.len() == 1 { "it" } else { "them" },
    )
}

/// Every record of `id` under the data root, each with the project state dir
/// it was found in. More than one is an ambiguity the caller reports.
pub fn find_cycle(paths: &Paths, id: &str) -> Vec<(PathBuf, CycleRecord)> {
    let logs = ElsewhereLogs::default();
    record_store::find_in_projects(paths, "cycles", id, |dir| read_current(paths, dir, &logs))
}

/// Every cycle record on this machine as its file's text, beside its
/// directory, for a reader that picks the few it wants before reading them
/// ([`read_at`]).
pub(crate) fn record_files(paths: &Paths) -> Vec<(PathBuf, String)> {
    let Ok(projects) = fs::read_dir(paths.base_data_dir.join("projects")) else {
        return Vec::new();
    };
    projects
        .flatten()
        .filter_map(|project| fs::read_dir(project.path().join("cycles")).ok())
        .flat_map(|cycles| cycles.flatten())
        .filter(|cycle| valid_id(&cycle.file_name().to_string_lossy()))
        .filter_map(|cycle| {
            let dir = cycle.path();
            let text = fs::read_to_string(dir.join(CYCLE_JSON)).ok()?;
            Some((dir, text))
        })
        .collect()
}

/// The cycle in `dir`, as [`find_cycle`] reads one.
pub(crate) fn read_at(paths: &Paths, dir: &Path) -> Option<CycleRecord> {
    read_current(paths, dir, &ElsewhereLogs::default())
}

/// The spikes that are entries of this checkout's cycles, by id, read from
/// the records as they lie: nothing is brought forward.
pub(crate) fn spikes_held(paths: &Paths, repo: &Path) -> BTreeSet<String> {
    record_store::records_in(&cycle_root(paths, repo), read_record)
        .into_iter()
        .flat_map(|c| c.entries)
        .filter_map(|e| match e.work {
            Some(EntryWork::Spike { id }) => Some(id),
            _ => None,
        })
        .collect()
}

/// This checkout's cycles, the most recently changed first.
pub fn cycles(paths: &Paths, repo: &Path) -> Vec<CycleRecord> {
    let logs = ElsewhereLogs::default();
    let mut all = record_store::records_in(&cycle_root(paths, repo), |dir| {
        read_current(paths, dir, &logs)
    });
    all.sort_by(|a, b| b.updated.cmp(&a.updated).then_with(|| a.id.cmp(&b.id)));
    all
}

/// Every cycle on this machine, in every checkout's store, ordered by
/// checkout and then by id.
pub fn all_cycles(paths: &Paths) -> Vec<CycleRecord> {
    let projects = paths.base_data_dir.join("projects");
    let Ok(read) = fs::read_dir(&projects) else {
        return Vec::new();
    };
    let logs = ElsewhereLogs::default();
    let mut all: Vec<CycleRecord> = read
        .filter_map(|e| e.ok())
        .flat_map(|e| {
            record_store::records_in(&e.path().join("cycles"), |dir| {
                read_current(paths, dir, &logs)
            })
        })
        .collect();
    all.sort_by(|a, b| {
        a.project_dir
            .cmp(&b.project_dir)
            .then_with(|| a.id.cmp(&b.id))
    });
    all
}

/// A cycle that breaks the chain, and how.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ChainBreak {
    pub id: String,
    pub name: String,
    pub project_dir: String,
    /// One sentence per broken link.
    pub problems: Vec<String>,
}

/// The links `record` breaks by itself: an entry that is not exactly one of
/// a brief, a stub, a spike and a checklist, a spike or a checklist an arc is
/// on, an entry that names no sketch, an entry whose brief has no record, a
/// letter that names no sketch on the cycle, and a sketch after the first
/// that follows nothing and was never confirmed as a want of its own.
pub fn chain_breaks(record: &CycleRecord) -> Vec<String> {
    let mut problems = Vec::new();
    for e in &record.entries {
        let kind = e.kind().as_str();
        let has_brief = !e.brief.trim().is_empty() || !e.brief_id.is_empty();
        if e.work.is_some() {
            if e.stub.is_some() {
                problems.push(format!("entry {} is a {kind} and a stub", e.n));
            }
            if has_brief {
                problems.push(format!("entry {} is a {kind} and has a brief", e.n));
            }
            if e.arc.is_some() || e.arc_name.is_some() {
                problems.push(format!("entry {} is a {kind} and has an arc", e.n));
            }
        } else if e.stub.is_some() {
            if has_brief {
                problems.push(format!("entry {} is a stub and has a brief", e.n));
            }
        } else if e.brief.trim().is_empty() {
            problems.push(format!("entry {} has no brief", e.n));
        } else if e.brief_id.is_empty() {
            problems.push(format!("entry {} has no brief record", e.n));
        }
        if e.from.is_empty() {
            problems.push(format!("entry {} names no sketch", e.n));
        }
        for letter in &e.from {
            if !record.sketches.iter().any(|s| &s.letter == letter) {
                problems.push(format!(
                    "entry {} names sketch {letter}, which the cycle does not have",
                    e.n
                ));
            }
        }
    }
    for letter in unconfirmed_wants(record) {
        problems.push(format!(
            "sketch {letter} follows no sketch and was never confirmed as a want of its own"
        ));
    }
    problems
}

/// Every cycle on this machine that breaks the chain: what each breaks by
/// itself ([`chain_breaks`]), a sketch, spike or checklist its store no
/// longer holds, a standing list on a cycle, and an arc generation, a spike
/// or a checklist carried by more than one entry, on one cycle or across a
/// checkout's cycles. Empty when every record is whole.
pub fn check_cycles(paths: &Paths) -> Vec<ChainBreak> {
    let records = all_cycles(paths);
    // (checkout, arc, generation) → every (cycle id, entry) carrying it.
    let mut carriers: std::collections::BTreeMap<(String, String, String), Vec<(String, u32)>> =
        std::collections::BTreeMap::new();
    // (kind, record id) → every (cycle id, entry) that is it.
    let mut linked: std::collections::BTreeMap<(&str, &str), Vec<(String, u32)>> =
        std::collections::BTreeMap::new();
    for record in &records {
        for e in &record.entries {
            if let Some(work) = &e.work {
                linked
                    .entry((work.kind().as_str(), work.id()))
                    .or_default()
                    .push((record.id.clone(), e.n));
            }
            if let Some(arc) = &e.arc {
                carriers
                    .entry((
                        record.project_dir.clone(),
                        arc.name.clone(),
                        arc.created.clone().unwrap_or_default(),
                    ))
                    .or_default()
                    .push((record.id.clone(), e.n));
            }
        }
    }
    records
        .iter()
        .filter_map(|record| {
            let mut problems = chain_breaks(record);
            for s in &record.sketches {
                if find_sketch(paths, &s.id).is_empty() {
                    problems.push(format!(
                        "sketch {} ({}) is not in the sketch store",
                        s.letter, s.id
                    ));
                }
            }
            for (n, work) in record
                .entries
                .iter()
                .filter_map(|e| Some((e.n, e.work.as_ref()?)))
            {
                let (kind, id) = (work.kind().as_str(), work.id());
                let held = match work {
                    EntryWork::Spike { .. } => {
                        !crate::spike_record::find_spike(paths, id).is_empty()
                    }
                    EntryWork::Checklist { .. } => {
                        let lists = crate::checklist::find_checklist(paths, id);
                        if lists.iter().any(|(_, l)| l.standing) {
                            problems.push(format!(
                                "entry {n} is checklist {id}, a standing list, which goes on no cycle"
                            ));
                        }
                        !lists.is_empty()
                    }
                };
                if !held {
                    problems.push(format!(
                        "entry {n} is {kind} {id}, which is not in the {kind} store"
                    ));
                }
            }
            for ((kind, id), held) in &linked {
                if held.len() < 2 || !held.iter().any(|(c, _)| *c == record.id) {
                    continue;
                }
                let all: Vec<String> = held
                    .iter()
                    .map(|(id, n)| format!("{id} entry {n}"))
                    .collect();
                problems.push(format!(
                    "{kind} {id} is more than one entry: {}",
                    all.join(", ")
                ));
            }
            for ((dir, arc, _), held) in &carriers {
                if held.len() < 2 || *dir != record.project_dir {
                    continue;
                }
                if !held.iter().any(|(id, _)| *id == record.id) {
                    continue;
                }
                let all: Vec<String> = held
                    .iter()
                    .map(|(id, n)| format!("{id} entry {n}"))
                    .collect();
                problems.push(format!(
                    "arc {arc} is carried by more than one entry: {}",
                    all.join(", ")
                ));
            }
            (!problems.is_empty()).then(|| ChainBreak {
                id: record.id.clone(),
                name: record.name.clone(),
                project_dir: record.project_dir.clone(),
                problems,
            })
        })
        .collect()
}

/// A live arc that no cycle's entry carries: the gap between `arc run` and
/// `cycle attach` that a cycle of one's attach never closed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct UnattachedArc {
    pub arc: String,
    /// The open generation's start, when the log records one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created: Option<String>,
    /// The checkout whose arc log holds it, canonical ([L29]).
    pub project_dir: String,
}

/// Every live arc on this machine that no cycle's entry carries, ordered by
/// checkout and then by name.
///
/// The checkouts read are the ones that keep cycles, each read against its
/// own arc log once. A checkout with no cycle record at all has never used
/// them, so its arcs are not a gap in a chain it keeps; and a state dir's slug
/// cannot be turned back into the checkout it keys, so there is no other way
/// to name one.
pub fn unattached_arcs(paths: &Paths) -> Vec<UnattachedArc> {
    let records = all_cycles(paths);
    let mut dirs: Vec<&str> = records.iter().map(|r| r.project_dir.as_str()).collect();
    dirs.dedup();
    dirs.into_iter()
        .flat_map(|dir| {
            let log_path = tugtool_core::paths::arc_log_path_at(paths, Path::new(dir));
            let log = fs::read_to_string(&log_path).unwrap_or_default();
            let all: Vec<&CycleRecord> = records.iter().collect();
            unattached_arcs_in(&log, dir, &all)
        })
        .collect()
}

/// The live arcs in `log`, the arc log of `project_dir`, that no entry of
/// `records` carries. An entry carries an arc when it links the arc's name
/// and the open generation's start; a link with no start answers for the
/// name alone. A link answers only for the checkout whose log holds its arc:
/// its `project` when it names one, else its record's own checkout.
pub fn unattached_arcs_in(
    log: &str,
    project_dir: &str,
    records: &[&CycleRecord],
) -> Vec<UnattachedArc> {
    arc_fates(log)
        .into_iter()
        .filter(|(_, fate)| *fate == ArcFate::Live)
        .filter_map(|(name, _)| {
            let created = generation_started_at(log, &name);
            let carried = records.iter().any(|r| {
                r.entries.iter().any(|e| {
                    e.arc.as_ref().is_some_and(|link| {
                        link.project.as_deref().unwrap_or(&r.project_dir) == project_dir
                            && link.name == name
                            && (link.created.is_none() || link.created == created)
                    })
                })
            });
            (!carried).then(|| UnattachedArc {
                arc: name,
                created,
                project_dir: project_dir.to_owned(),
            })
        })
        .collect()
}

/// The letter of the sketch at 0-based `index`: A … Z, then AA, AB, ….
pub fn letter_for(index: usize) -> String {
    let mut n = index + 1;
    let mut out = Vec::new();
    while n > 0 {
        n -= 1;
        out.push(b'A' + (n % 26) as u8);
        n /= 26;
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

/// The first entry found on a loop through the waits, if the waits hold one.
pub fn wait_loop(entries: &[CycleEntry]) -> Option<u32> {
    // 0 unvisited, 1 on the current path, 2 finished.
    fn visit(n: u32, entries: &[CycleEntry], mark: &mut Vec<(u32, u8)>) -> Option<u32> {
        match mark.iter().find(|(m, _)| *m == n).map(|(_, s)| *s) {
            Some(1) => return Some(n),
            Some(2) => return None,
            _ => {}
        }
        mark.push((n, 1));
        let waits = entries
            .iter()
            .find(|e| e.n == n)
            .map(|e| e.waits.clone())
            .unwrap_or_default();
        for w in waits {
            if let Some(at) = visit(w, entries, mark) {
                return Some(at);
            }
        }
        if let Some(slot) = mark.iter_mut().find(|(m, _)| *m == n) {
            slot.1 = 2;
        }
        None
    }
    let mut mark = Vec::new();
    let numbers: BTreeSet<u32> = entries.iter().map(|e| e.n).collect();
    numbers
        .into_iter()
        .find_map(|n| visit(n, entries, &mut mark))
}

/// How far an entry has got, derived from the arc log each time it is read
/// and never stored.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EntryState {
    /// The linked arc's generation ended in a join.
    Joined,
    /// The entry's spike is answered, or its checklist is all settled.
    Done,
    /// The linked arc's generation is open.
    Running,
    /// The linked arc's generation was discarded, the entry was dropped by
    /// hand and no arc carries it, or its spike or checklist was given up.
    Dropped,
    /// None of those, and the entry is a stub, with no brief yet: work
    /// a brief promised that no brief of its own carries yet. Never ready and
    /// never settled; any waits it names apply once it has a brief.
    Stub,
    /// None of those, the entry is not a stub, and some wait is not met.
    Waiting,
    /// None of those, the entry is not a stub, and every wait is met.
    Ready,
}

impl EntryState {
    /// The state's wire spelling, the same word its serde form writes.
    pub fn as_str(self) -> &'static str {
        match self {
            EntryState::Joined => "joined",
            EntryState::Done => "done",
            EntryState::Running => "running",
            EntryState::Dropped => "dropped",
            EntryState::Stub => "stub",
            EntryState::Waiting => "waiting",
            EntryState::Ready => "ready",
        }
    }

    /// Whether the entry is finished with: landed, answered, all settled, or
    /// given up. A cycle closes when every entry is.
    pub fn is_settled(self) -> bool {
        matches!(
            self,
            EntryState::Joined | EntryState::Done | EntryState::Dropped
        )
    }
}

/// What the arc log says about one linked arc generation.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinkStatus {
    /// The generation is open.
    Open,
    /// The generation ended in a join that still stands.
    Joined,
    /// The generation ended in a discard that still stands. The link is
    /// kept, so the history is not lost, and its entry reads as dropped.
    Discarded,
    /// The log never recorded the generation, so its entry reads as not
    /// started.
    NotStarted,
}

/// Read the generation `link` names out of the arc log text.
///
/// The walk is the arc log's own: a name's first line opens its first
/// generation, a terminal line ([`is_terminal`]) ends it, and only an
/// `arc-start` after a terminal line opens the next. The generation is found
/// by its start, so a reused name never answers for an older link — the same
/// walk [`generation_started_at`] makes, which is what `attach` linked by.
///
/// Within the generation, the arc log's undo and redo lines move its ending:
/// an undo of a join or a discard rebuilds the arc, so the generation reads
/// open again, and a redo re-applies the ending it undid. Neither opens a new
/// generation, because the rebuilt arc is the same one.
///
/// A join stands against any later `discarded` or `released` line in the
/// same generation: the work is on the base, so such a line discards a
/// leftover of the arc and never the landed work. Only an undo that reverses
/// the join changes how the generation reads, after which a later discard
/// reads as discarded again. This is what `arc show` reads too, so the cycle
/// and the arc agree on a log where a stage was seated after the join.
pub fn link_status<L: ArcLogLines + ?Sized>(log_text: &L, link: &CycleArc) -> LinkStatus {
    link_ending(log_text, link).0
}

/// The commit the link's generation joined as, while it reads joined: the
/// sha the join wrote as its line's marker, in the log's short spelling. A
/// redo re-applies the join an undo reversed, so it answers with that join's
/// sha. `None` while the generation is open, discarded or not started, and
/// for a join whose line named no commit.
pub fn link_join_commit<'a, L: ArcLogLines + ?Sized>(
    log_text: &'a L,
    link: &'a CycleArc,
) -> Option<&'a str> {
    let reading = link_reading(log_text, link);
    (reading.status == LinkStatus::Joined)
        .then_some(reading.commit)
        .flatten()
}

/// An arc that landed, and the sessions its stages ran in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LandedArc {
    pub name: String,
    /// When the generation that landed began.
    pub created: String,
    /// When it landed.
    pub landed_at: String,
    /// The session of each stage rotation, oldest first.
    pub sessions: Vec<String>,
}

/// Every landed arc in `log_text` that a session `is_wanted` accepts worked,
/// newest landing first. A join that was undone is not a landing
/// ([`link_status`]), and neither is an arc still open under the same name.
pub fn landed_arcs(log_text: &str, is_wanted: impl Fn(&str) -> bool) -> Vec<LandedArc> {
    // Most arcs of a long log were worked by no wanted session, so only the
    // names that were are split out and read whole.
    let wanted: BTreeSet<&str> = log_text
        .lines()
        .filter_map(split_log_line)
        .filter(|(_, _, marker, note)| {
            *marker == "arc-stage" && note.split_whitespace().nth(1).is_some_and(&is_wanted)
        })
        .map(|(_, name, _, _)| name)
        .collect();
    let mut lines: std::collections::BTreeMap<&str, String> =
        wanted.iter().map(|name| (*name, String::new())).collect();
    for line in log_text.lines() {
        if let Some(text) = split_log_line(line).and_then(|(_, name, _, _)| lines.get_mut(name)) {
            text.push_str(line);
            text.push('\n');
        }
    }
    let mut landed: Vec<LandedArc> = Vec::new();
    for (name, text) in &lines {
        for generation in crate::log::arc_generations(text, name) {
            let link = CycleArc {
                name: (*name).to_owned(),
                created: Some(generation.started_at.clone()),
                ..CycleArc::default()
            };
            let reading = link_reading(text.as_str(), &link);
            let (LinkStatus::Joined, Some(at)) = (reading.status, reading.at) else {
                continue;
            };
            landed.push(LandedArc {
                name: (*name).to_owned(),
                landed_at: at.to_owned(),
                sessions: generation_stages(text, name, Some(&generation.started_at))
                    .into_iter()
                    .map(|line| line.session_id)
                    .collect(),
                created: generation.started_at,
            });
        }
    }
    landed.sort_by(|a, b| b.landed_at.cmp(&a.landed_at));
    landed
}

/// How a link's generation ended, read from its log ([`link_reading`]).
struct LinkReading<'a> {
    status: LinkStatus,
    /// When the ending was written.
    at: Option<&'a str>,
    /// The commit a join wrote, while the generation reads joined.
    commit: Option<&'a str>,
}

/// [`link_status`] with the time its ending was written: the timestamp of
/// the terminal line, or of the redo that re-applied it, while the
/// generation reads joined or discarded, and `None` otherwise.
fn link_ending<'a, L: ArcLogLines + ?Sized>(
    log_text: &'a L,
    link: &'a CycleArc,
) -> (LinkStatus, Option<&'a str>) {
    let reading = link_reading(log_text, link);
    (reading.status, reading.at)
}

/// The arc log `link` is read against: `log_text`, the log of the record's
/// own checkout, or for a link to an arc in another checkout that
/// checkout's log, which the record's read loaded onto the link
/// ([`load_links`]). A link elsewhere whose log was not read has
/// nothing to be read against, since its own checkout's log never holds it.
///
/// The answer holds every line naming the link's arc, in log order: the whole
/// log when `log_text` is plain text, and the arc's own lines when it is an
/// [`ArcLogIndex`], as a link elsewhere always is.
pub fn link_log<'a, L: ArcLogLines + ?Sized>(log_text: &'a L, link: &'a CycleArc) -> &'a str {
    match (&link.project, &link.log.0) {
        (Some(_), Some(elsewhere)) => elsewhere.lines_of(&link.name),
        (Some(_), None) => "",
        (None, _) => log_text.lines_of(&link.name),
    }
}

/// The walk behind [`link_status`], [`link_ending`] and [`link_join_commit`].
///
/// A link to an arc in another checkout is read against that checkout's
/// log, which the record's read loaded onto the link
/// ([`load_links`]), never against `log_text`, which is the log of
/// the record's own checkout.
fn link_reading<'a, L: ArcLogLines + ?Sized>(
    log_text: &'a L,
    link: &'a CycleArc,
) -> LinkReading<'a> {
    let log_text = link_log(log_text, link);
    let Some(want) = link.created.as_deref() else {
        return LinkReading {
            status: LinkStatus::NotStarted,
            at: None,
            commit: None,
        };
    };
    // (start of the generation being walked, whether a terminal line ended
    // it, how it stands now and when that ending was written, and the commit
    // of its latest join line, which an undo leaves for a redo to restore)
    type Ending<'a> = Option<(LinkStatus, &'a str)>;
    type Walked<'a> = (&'a str, bool, Ending<'a>, Option<&'a str>);
    let mut generation: Option<Walked> = None;
    let mut found: Option<(Ending, Option<&str>)> = None;
    for line in log_text.lines() {
        let Some((timestamp, name, marker, note)) = split_log_line(line) else {
            continue;
        };
        if name != link.name {
            continue;
        }
        let opens = match generation {
            None => true,
            Some((_, terminated, _, _)) => terminated && marker == "arc-start",
        };
        if opens {
            if let Some((start, _, ending, commit)) = generation {
                if start == want {
                    found = Some((ending, commit));
                }
            }
            generation = Some((timestamp, false, None, None));
        }
        let Some((_, terminated, ending, commit)) = generation.as_mut() else {
            continue;
        };
        if is_terminal(marker, note) {
            *terminated = true;
            let status = if marker == "discarded" || marker == "released" {
                LinkStatus::Discarded
            } else {
                LinkStatus::Joined
            };
            let joined = matches!(*ending, Some((LinkStatus::Joined, _)));
            if !(joined && status == LinkStatus::Discarded) {
                *ending = Some((status, timestamp));
            }
            if status == LinkStatus::Joined {
                // The join writes its squash's sha as the marker.
                *commit = (!marker.is_empty() && marker.bytes().all(|b| b.is_ascii_hexdigit()))
                    .then_some(marker);
            }
        } else if marker == "undone" {
            let reverses = match *ending {
                Some((LinkStatus::Joined, _)) => note.starts_with("reversed join"),
                Some((LinkStatus::Discarded, _)) => note.starts_with("reversed discard"),
                _ => false,
            };
            if reverses {
                *ending = None;
            }
        } else if marker == "redone" && ending.is_none() {
            if note.starts_with("re-applied join") {
                *ending = Some((LinkStatus::Joined, timestamp));
            } else if note.starts_with("re-applied discard") {
                *ending = Some((LinkStatus::Discarded, timestamp));
            }
        }
    }
    if let Some((start, _, ending, commit)) = generation {
        if start == want {
            found = Some((ending, commit));
        }
    }
    match found {
        None => LinkReading {
            status: LinkStatus::NotStarted,
            at: None,
            commit: None,
        },
        Some((None, _)) => LinkReading {
            status: LinkStatus::Open,
            at: None,
            commit: None,
        },
        Some((Some((status, at)), commit)) => LinkReading {
            status,
            at: Some(at),
            commit: (status == LinkStatus::Joined).then_some(commit).flatten(),
        },
    }
}

/// Every entry's state, in entry order, derived from the arc log text.
///
/// Pure over its inputs, so it is the whole of the rule: an entry whose arc
/// joined is joined, one whose arc is open is running, one whose arc was
/// discarded or that was dropped by hand is dropped, and any other is
/// waiting while some entry it waits on is not joined and ready once all
/// are. A dropped entry satisfies no wait. An entry with no brief yet
/// is a stub until one is recorded for it, so it never reads ready. It
/// reads nothing outside the cycle, so an entry waiting on a record reads
/// waiting: [`entry_states_with`] reads those.
pub fn entry_states<L: ArcLogLines + ?Sized>(
    log_text: &L,
    record: &CycleRecord,
) -> Vec<(u32, EntryState)> {
    entry_states_with(log_text, record, &Outside::default())
}

/// What lies outside a cycle that its entries' states read: the records of
/// the spikes and checklists on it ([`crate::work_state::work_records`]),
/// and which waits that leave the cycle are met
/// ([`crate::waits::OutsideReader::outside`]).
#[derive(Debug, Clone, Default)]
pub struct Outside {
    pub work: WorkRecords,
    pub met: BTreeSet<crate::waits::Wait>,
}

/// [`entry_states`], with what lies outside the cycle read.
///
/// An entry that is a spike or a checklist of its own reads its record in
/// `outside.work`: done when it is answered or all settled, dropped when it
/// was given up, and otherwise waiting or ready by its own waits. One whose
/// record is not there reads as open, so it is never taken for finished.
///
/// An entry is ready only when every wait it has by number is met
/// ([`wait_met`]) and every record it waits on is in `outside.met`.
pub fn entry_states_with<L: ArcLogLines + ?Sized>(
    log_text: &L,
    record: &CycleRecord,
    outside: &Outside,
) -> Vec<(u32, EntryState)> {
    let status = |e: &CycleEntry| {
        e.arc
            .as_ref()
            .map_or(LinkStatus::NotStarted, |link| link_status(log_text, link))
    };
    // What each entry is before any wait is read: what is settled, running or
    // a stub never depends on one.
    let mut states: Vec<(u32, EntryState)> = record
        .entries
        .iter()
        .map(|e| {
            let state = match status(e) {
                LinkStatus::Joined => EntryState::Joined,
                LinkStatus::Open => EntryState::Running,
                LinkStatus::Discarded => EntryState::Dropped,
                LinkStatus::NotStarted if e.dropped.is_some() => EntryState::Dropped,
                // A stub has no brief to run, whatever it waits on.
                LinkStatus::NotStarted if e.stub.is_some() => EntryState::Stub,
                LinkStatus::NotStarted => match outside.work.get(&e.n) {
                    Some(w) if w.dropped().is_some() => EntryState::Dropped,
                    Some(w) if w.settled() => EntryState::Done,
                    _ => EntryState::Waiting,
                },
            };
            (e.n, state)
        })
        .collect();
    let mut met = |w: &crate::waits::Wait| outside.met.contains(w);
    let ready: Vec<bool> = record
        .entries
        .iter()
        .map(|e| {
            e.waits
                .iter()
                .all(|w| wait_met(record, &states, &outside.work, *w, &mut met))
                && e.waits_on.iter().all(&mut met)
        })
        .collect();
    for ((_, state), ready) in states.iter_mut().zip(ready) {
        if ready && *state == EntryState::Waiting {
            *state = EntryState::Ready;
        }
    }
    states
}

/// The letters of the sketches still pending on `record`: no entry came from
/// one, and it has not been dropped.
pub fn pending_sketches(record: &CycleRecord) -> Vec<String> {
    record
        .sketches
        .iter()
        .filter(|s| s.dropped.is_none())
        .filter(|s| !record.entries.iter().any(|e| e.from.contains(&s.letter)))
        .map(|s| s.letter.clone())
        .collect()
}

/// Whether a cycle whose entries read `states` is finished: it has at least
/// one entry, every entry is settled ([`EntryState::is_settled`]), and no
/// sketch is pending ([`pending_sketches`]). A stub is never
/// settled until it is dropped or its arc lands, so it holds the cycle open
/// as a pending sketch does. So does a spike nobody has answered, whether it
/// blocks or informs, and a checklist with an item left.
///
/// Derived on every read, beside [`entry_states`], and never stored, so a
/// cycle cannot disagree with its arcs: adding an entry, relinking a dropped
/// one or undoing a join makes it false again with no reopening gesture. The
/// rule counts entries, never arcs, so a cycle with one entry landed and the
/// next not started stays open; and a cycle with no entries yet is open, or
/// it would close between its creation and its first entry.
///
/// A record whose one entry the keeper moved to another cycle is finished:
/// it names where its work went and holds nothing.
///
/// Finished is not closed. A finished cycle stays open until the user moves
/// it to Completed ([`cycle_closed`]).
pub fn cycle_finished(record: &CycleRecord, states: &[(u32, EntryState)]) -> bool {
    if record.moved_to.is_some() && record.entries.is_empty() {
        return true;
    }
    !states.is_empty()
        && states.iter().all(|(_, state)| state.is_settled())
        && pending_sketches(record).is_empty()
}

/// Whether a cycle whose entries read `states` is closed: finished
/// ([`cycle_finished`]), and either moved to Completed by the user since it
/// last finished, or finished with every entry on it dropped.
///
/// The move is the record's `completed` mark, and it counts only while it is
/// no older than the time the cycle last finished ([`cycle_finished_at`]).
/// Work added after the move makes the cycle unfinished, and when that work
/// settles the cycle has finished again after the mark, so it waits for the
/// user again with no write to clear the mark. A cycle where nothing landed,
/// was answered or was checked off is one the user emptied by dropping, and
/// it closes on its own, as does the record the keeper emptied by moving its
/// one entry away.
///
/// `log_text` and `outside` are what `states` were read from: the finish
/// time is read from them.
pub fn cycle_closed<L: ArcLogLines + ?Sized>(
    log_text: &L,
    record: &CycleRecord,
    states: &[(u32, EntryState)],
    outside: &Outside,
) -> bool {
    if !cycle_finished(record, states) {
        return false;
    }
    if states
        .iter()
        .all(|(_, state)| *state == EntryState::Dropped)
    {
        return true;
    }
    let Some(mark) = record.completed.as_deref() else {
        return false;
    };
    cycle_finished_at(log_text, record, true, outside)
        .is_none_or(|at| instant(mark) >= instant(&at))
}

/// An ISO 8601 UTC time as a key that orders by instant: its seconds, then
/// its milliseconds. The arc log writes whole seconds and the records write
/// milliseconds, so the plain strings of one instant do not compare equal.
fn instant(at: &str) -> (&str, u32) {
    let at = at.trim_end_matches('Z');
    let (secs, frac) = at.split_once('.').unwrap_or((at, ""));
    let millis: String = frac.chars().chain("000".chars()).take(3).collect();
    (secs, millis.parse().unwrap_or(0))
}

/// When a closed cycle closed ([`cycle_closed`]): the time it last finished
/// ([`cycle_finished_at`]), so the user's move does not reorder the cycles
/// already filed. `None` for an open cycle.
pub fn cycle_closed_at<L: ArcLogLines + ?Sized>(
    log_text: &L,
    record: &CycleRecord,
    closed: bool,
    outside: &Outside,
) -> Option<String> {
    cycle_finished_at(log_text, record, closed, outside)
}

/// When a finished cycle finished: the latest time anything on it settled.
/// An entry settles when its arc's generation joined or was discarded (the
/// arc log's line for it), or when it was dropped by hand; a sketch settles
/// when it was dropped, since a pending sketch holds a cycle open. A spike
/// settles when it was answered or dropped, and a checklist with its last
/// item or when it was dropped, as their records in `outside.work` say.
///
/// Derived from the record and the log on every read and never stored, as
/// finished itself is. `None` for an unfinished cycle, and for a finished one
/// nothing on it carries a time for, which is the record the keeper emptied
/// by moving its one entry away.
pub fn cycle_finished_at<L: ArcLogLines + ?Sized>(
    log_text: &L,
    record: &CycleRecord,
    finished: bool,
    outside: &Outside,
) -> Option<String> {
    if !finished {
        return None;
    }
    let entries = record.entries.iter().filter_map(|e| {
        let ended = e
            .arc
            .as_ref()
            .and_then(|link| match link_ending(log_text, link) {
                (LinkStatus::Joined | LinkStatus::Discarded, at) => at,
                _ => None,
            });
        // An arc that joined or was discarded outranks a hand drop, as it
        // does for the entry's state.
        ended
            .or(e.dropped.as_deref())
            .or_else(|| outside.work.get(&e.n)?.settled_at())
    });
    let sketches = record.sketches.iter().filter_map(|s| s.dropped.as_deref());
    entries.chain(sketches).max().map(str::to_owned)
}

/// One entry as a reader sees it: the record's entry, its derived state, and
/// the stage rotations of its arc's generation when that generation is the
/// one the arc record holds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct EntryView {
    #[serde(flatten)]
    pub entry: CycleEntry,
    pub state: EntryState,
    /// The commit the entry's arc joined as, while it reads joined
    /// ([`link_join_commit`]), in the arc log's short spelling.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub joined_as: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub stages: Vec<ArcStageLine>,
    /// The stage rotations of a joined entry's arc, oldest first, read from
    /// the generation that landed: who did the work, never who is doing it.
    /// Left out of what the CLI prints, because a session is named only
    /// through a reader that knows whether it is private.
    #[serde(skip)]
    pub worked: Vec<ArcStageLine>,
    /// The record behind an entry that is a spike or a checklist of its own
    /// (`entry.work`), when it is in the store.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub record: Option<WorkRecord>,
    /// The entries a spike's answer suggests dropping that can still be
    /// dropped ([`suggested_drops`]).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub suggested: Vec<u32>,
    /// The entries of `entry.waits` that are not met yet
    /// ([`crate::work_state::wait_met`]), so no reader works the rule out for
    /// itself.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub open_waits: Vec<u32>,
}

/// A cycle as a reader sees it: the record, with every entry's state.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CycleView {
    pub id: String,
    pub name: String,
    pub created: String,
    pub updated: String,
    pub project_dir: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_by: Option<String>,
    /// The cycle's emblem id, once it has been given one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub emblem: Option<String>,
    /// The series hue 1 to 8 the emblem wears; absent for the ink.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tint: Option<u8>,
    pub entries: Vec<EntryView>,
    pub sketches: Vec<CycleSketch>,
    /// How many entries have joined.
    pub landed: usize,
    /// How many listed entries have joined: the run's progress, which an
    /// entry nobody listed does not count toward.
    pub run_landed: usize,
    /// How many listed entries there are that were not dropped and are not
    /// stubs, spikes or checklists: the arcs the run is measured against.
    pub run_total: usize,
    /// How many entries are stubs: work promised and not yet scoped,
    /// counted beside the run rather than in it.
    pub stubs: usize,
    /// How many spikes on the cycle are still to be answered, counted beside
    /// the run as stubs are.
    pub questions: usize,
    /// How many items of the cycle's checklists are settled, and how many
    /// there are, leaving out a list that was dropped.
    pub checked: usize,
    pub items: usize,
    /// Whether the cycle's work is finished ([`cycle_finished`]): every entry
    /// settled and no sketch pending, whether or not it has been moved.
    pub finished: bool,
    /// Whether the cycle is closed ([`cycle_closed`]): finished, and moved
    /// to Completed or with nothing landed.
    pub closed: bool,
    /// When the cycle closed, while it is ([`cycle_closed_at`]).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub closed_at: Option<String>,
    /// When the cycle was shelved, while it is.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shelved: Option<String>,
    /// When the user moved the cycle to Completed, while the record holds
    /// the mark. A mark older than the cycle's last finish is stale and
    /// counts for nothing ([`cycle_closed`]).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub completed: Option<String>,
    /// The keeper's log, oldest first.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub acts: Vec<KeeperAct>,
    /// The keeper's note that work landed since a brief ahead last changed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stale: Option<StaleNote>,
    /// What the user told the keeper, or the queue, not to do again.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub corrections: Vec<crate::keeper::Correction>,
    /// The keeper's most recent run: when, whether it ran, and every change
    /// it dropped or had refused, with the reason.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_run: Option<KeeperRun>,
}

impl CycleView {
    /// How many entries the landed ones are counted against: every one but
    /// the stubs, spikes and checklists, which are counted beside them.
    pub fn scoped(&self) -> usize {
        let arcs = self.entries.iter().filter(|e| e.entry.work.is_none());
        arcs.count() - self.stubs
    }

    /// What stands beside the landed count, each part in words and left out
    /// when there is none of it: open questions, items checked, and stubs.
    pub fn beside(&self) -> Vec<String> {
        let mut out = Vec::new();
        match self.questions {
            0 => {}
            1 => out.push("1 open question".to_string()),
            n => out.push(format!("{n} open questions")),
        }
        if self.items > 0 {
            out.push(format!("{}/{} checked", self.checked, self.items));
        }
        match self.stubs {
            0 => {}
            1 => out.push("1 stub".to_string()),
            n => out.push(format!("{n} stubs")),
        }
        out
    }

    /// The whole count on one line, `2/5 landed, 1 open question, 1 stub`:
    /// the arcs landed of all of them, and what stands beside them.
    pub fn count_text(&self) -> String {
        let mut parts = vec![format!("{}/{} landed", self.landed, self.scoped())];
        parts.extend(self.beside());
        parts.join(", ")
    }
}

/// Read `record` against its own checkout's arc log.
///
/// The log is the one in the cycle's `project_dir`, so a cycle found in
/// another checkout reads its own arcs, not this one's.
pub fn view_cycle(paths: &Paths, record: &CycleRecord) -> CycleView {
    let repo = Path::new(&record.project_dir);
    crate::waits::CycleViews::for_checkout(paths, repo).view(record)
}

/// Read `record` against arc log text already in hand.
///
/// The text must be the log of the cycle's own `project_dir`. Every cycle of
/// one checkout reads the same log, so a caller composing all of them reads
/// it once and passes it to each; [`view_cycle`] is this over a fresh read.
/// It reads nothing outside the cycle, no spike and no named wait:
/// [`view_cycle_with`] does.
pub fn view_cycle_in<L: ArcLogLines + ?Sized>(log: &L, record: &CycleRecord) -> CycleView {
    view_cycle_with(log, record, &Outside::default())
}

/// [`view_cycle_in`], with what lies outside the cycle read
/// ([`crate::waits::OutsideReader::outside`]).
///
/// `log` is the log as plain text or split by name ([`ArcLogIndex`]); the
/// view is the same either way. A caller reading many cycles of one checkout
/// splits the log once and passes the index to each, so every reader walks
/// only the lines of the arc it asks about.
pub fn view_cycle_with<L: ArcLogLines + ?Sized>(
    log: &L,
    record: &CycleRecord,
    outside: &Outside,
) -> CycleView {
    let states = entry_states_with(log, record, outside);
    let finished = cycle_finished(record, &states);
    let closed = cycle_closed(log, record, &states, outside);
    let closed_at = cycle_closed_at(log, record, closed, outside);
    let (checked, items) = outside
        .work
        .values()
        .filter_map(|w| match w {
            WorkRecord::Checklist(l) if l.dropped.is_none() => Some(l.counts()),
            _ => None,
        })
        .fold((0, 0), |(done, all), (d, a)| (done + d, all + a));
    let entries: Vec<EntryView> = record
        .entries
        .iter()
        .zip(states.iter().copied())
        .map(|(entry, (_, state))| {
            let stages = entry
                .arc
                .as_ref()
                .filter(|link| {
                    generation_started_at(link_log(log, link), &link.name) == link.created
                })
                .and_then(|link| read_arc_in(link_log(log, link), &link.name))
                .map(|arc| arc.stages)
                .unwrap_or_default();
            let worked = entry
                .arc
                .as_ref()
                .filter(|_| state == EntryState::Joined)
                .map(|link| {
                    generation_stages(link_log(log, link), &link.name, link.created.as_deref())
                })
                .unwrap_or_default();
            EntryView {
                entry: entry.clone(),
                state,
                joined_as: entry
                    .arc
                    .as_ref()
                    .and_then(|link| link_join_commit(log, link))
                    .map(str::to_string),
                stages,
                worked,
                record: outside.work.get(&entry.n).cloned(),
                suggested: match outside.work.get(&entry.n) {
                    Some(WorkRecord::Spike(s)) => suggested_drops(s, &states),
                    _ => Vec::new(),
                },
                open_waits: entry
                    .waits
                    .iter()
                    .copied()
                    .filter(|w| record.entry(*w).is_some())
                    .filter(|w| {
                        let mut met = |wait: &crate::waits::Wait| outside.met.contains(wait);
                        !crate::work_state::wait_met(record, &states, &outside.work, *w, &mut met)
                    })
                    .collect(),
            }
        })
        .collect();
    CycleView {
        id: record.id.clone(),
        name: record.name.clone(),
        created: record.created.clone(),
        updated: record.updated.clone(),
        project_dir: record.project_dir.clone(),
        created_by: record.created_by.clone(),
        emblem: record.emblem.clone(),
        tint: tugcore::emblems::emblem_tint(record.tint.map(i64::from)),
        landed: entries
            .iter()
            .filter(|e| e.state == EntryState::Joined)
            .count(),
        run_landed: entries
            .iter()
            .filter(|e| e.entry.listed && e.state == EntryState::Joined)
            .count(),
        run_total: entries
            .iter()
            .filter(|e| {
                e.entry.listed
                    && e.entry.kind() == EntryKind::Arc
                    && !matches!(e.state, EntryState::Dropped | EntryState::Stub)
            })
            .count(),
        stubs: entries
            .iter()
            .filter(|e| e.state == EntryState::Stub)
            .count(),
        questions: entries
            .iter()
            .filter(|e| e.entry.kind() == EntryKind::Spike && !e.state.is_settled())
            .count(),
        checked,
        items,
        finished,
        closed,
        closed_at,
        shelved: record.shelved.clone(),
        completed: record.completed.clone(),
        entries,
        sketches: record.sketches.clone(),
        acts: record.acts.clone(),
        stale: record.stale.clone(),
        corrections: crate::keeper::corrections(record),
        last_run: record.last_run.clone(),
    }
}

/// The file a writer locks for the length of one read, change and write.
const CYCLE_LOCK: &str = "cycle.json.lock";

/// Hold cycle `id` against every other writer until the returned file drops.
///
/// Each verb that changes a record reads it, changes it and writes it whole,
/// and the write replaces the file, so two writers that both read before
/// either wrote would leave only the second one's change. The `/arc` door in
/// two sessions can do that, and so can anything else that keeps a cycle. The
/// lock is on a sibling file, never on `cycle.json` itself, because the write
/// renames a new file into place and a lock on the old one would guard
/// nothing. A cycle that is not here is not locked; `load` refuses it next.
///
/// A cycle still holding an old spike entry has it converted here, before the
/// caller reads it ([`crate::spike_brief::convert`]).
pub(crate) fn hold_cycle(
    paths: &Paths,
    repo: &Path,
    id: &str,
) -> Result<Option<crate::record_lock::Held>, ArcError> {
    let dir = cycle_root(paths, repo).join(id);
    if !valid_id(id) || !dir.is_dir() {
        return Ok(None);
    }
    let held = crate::record_lock::hold(&dir, CYCLE_LOCK, crate::record_lock::LockMode::Wait)?;
    if let Some(mut record) = read_record(&dir) {
        let mut changed = needs_bring_forward(&record) && bring_forward(paths, &mut record);
        changed |= crate::spike_brief::convert(paths, &mut record);
        if changed {
            write_record(&record)?;
        }
    }
    Ok(held)
}

/// The file every placement holds while it decides and writes.
const PLACEMENT_LOCK: &str = "placement.lock";

/// Hold this checkout's cycles against every other placement until the
/// returned file drops.
///
/// A placement decides from more than the cycle it writes: whether an arc is
/// queued or carried anywhere in the checkout, which cycle holds a brief.
/// Those reads and the write are made under this one lock, so two doors
/// placing at once cannot both decide from the same state. It is taken
/// before any cycle's own lock and never while one is held.
pub(crate) fn hold_placement(
    paths: &Paths,
    repo: &Path,
) -> Result<crate::record_lock::Held, ArcError> {
    let root = cycle_root(paths, repo);
    fs::create_dir_all(&root).map_err(|e| ArcError::io("could not create the cycles", &root, e))?;
    crate::record_lock::hold(&root, PLACEMENT_LOCK, crate::record_lock::LockMode::Wait)?
        .ok_or_else(|| ArcError::Refused("the placement lock was not granted".into()))
}

/// This checkout's cycle `id`; refused when it is not here.
///
/// The caller holds the cycle's lock, so a record that predates the brief
/// record is brought forward and written here.
pub(crate) fn load(paths: &Paths, repo: &Path, id: &str) -> Result<CycleRecord, ArcError> {
    if !valid_id(id) {
        return Err(ArcError::Refused(format!(
            "{id} is not a cycle id: eight lowercase hex characters"
        )));
    }
    let mut record = read_record(&cycle_root(paths, repo).join(id))
        .ok_or_else(|| ArcError::Refused(format!("this checkout has no cycle {id}")))?;
    let mut changed = needs_bring_forward(&record) && bring_forward(paths, &mut record);
    load_links(paths, &mut record, &ElsewhereLogs::default());
    changed |= stamp_completion(paths, &mut record);
    if changed {
        write_record(&record)?;
    }
    Ok(record)
}

/// Whether `record` names a brief by path alone, as records written before
/// the brief record did.
fn needs_bring_forward(record: &CycleRecord) -> bool {
    record
        .entries
        .iter()
        .any(|e| e.brief_id.is_empty() && !e.brief.trim().is_empty())
        || record
            .sketches
            .iter()
            .any(|s| s.brief.is_some() && s.brief_id.is_none())
}

/// Give every entry and sketch that names a brief by path alone the brief's
/// record ([`crate::brief::ensure`], which never touches the brief), and the
/// record's current path. Returns whether anything changed.
fn bring_forward(paths: &Paths, record: &mut CycleRecord) -> bool {
    let repo = PathBuf::from(&record.project_dir);
    let root = main_repo_root(&repo);
    // A brief renamed before it had a record is found where it went, over
    // all of history: a record minted at the old path would only look for
    // renames after its own minting, and never relink.
    let current = |brief: &str| -> String {
        if root.join(normal_brief(brief)).exists() {
            return brief.to_string();
        }
        crate::brief::follow_rename(&root, normal_brief(brief)).unwrap_or_else(|| brief.to_string())
    };
    let mut changed = false;
    for e in &mut record.entries {
        if !e.brief_id.is_empty() || e.brief.trim().is_empty() {
            continue;
        }
        match crate::brief::ensure(paths, &repo, &current(&e.brief), &By::none()) {
            Ok(found) => {
                e.brief = found.path;
                e.brief_id = found.id;
                changed = true;
            }
            Err(err) => eprintln!("could not record the brief of entry {}: {err}", e.n),
        }
    }
    for s in &mut record.sketches {
        let (Some(brief), None) = (&s.brief, &s.brief_id) else {
            continue;
        };
        match crate::brief::ensure(paths, &repo, &current(brief), &By::none()) {
            Ok(found) => {
                s.brief = Some(found.path);
                s.brief_id = Some(found.id);
                changed = true;
            }
            Err(err) => eprintln!("could not record the brief of sketch {}: {err}", s.letter),
        }
    }
    changed
}

/// The record in `dir`, brought forward for a reader that holds no lock.
///
/// The record's own lock is only tried, never waited on: a reader may hold
/// another cycle's lock already, and waiting here could leave two processes
/// each waiting on the other. When the lock is free the record is read again
/// under it, brought forward and written; when it is not, the record is
/// brought forward in memory and the write is left to its writer.
///
/// Only the locked read converts an old spike entry, because that makes a
/// spike's record as well. A reader that finds the lock taken sees the entry
/// as the brief it still is, until the writer's own write is seen.
fn read_current(paths: &Paths, dir: &Path, logs: &ElsewhereLogs) -> Option<CycleRecord> {
    let mut record = read_record(dir)?;
    if !needs_bring_forward(&record)
        && record.completion_rule
        && !crate::spike_brief::due(paths, &record)
    {
        load_links(paths, &mut record, logs);
        return Some(record);
    }
    if let Ok(Some(_held)) = hold(dir, CYCLE_LOCK, LockMode::Try) {
        let mut fresh = read_record(dir)?;
        let mut changed = bring_forward(paths, &mut fresh);
        changed |= crate::spike_brief::convert(paths, &mut fresh);
        load_links(paths, &mut fresh, logs);
        changed |= stamp_completion(paths, &mut fresh);
        if changed {
            if let Err(e) = write_record(&fresh) {
                eprintln!("could not write cycle {} brought forward: {e}", fresh.id);
            }
        }
        return Some(fresh);
    }
    bring_forward(paths, &mut record);
    load_links(paths, &mut record, logs);
    stamp_completion(paths, &mut record);
    Some(record)
}

/// Read a record written before the move to Completed under that rule, once.
///
/// A cycle that already finished with something landed was closed under the
/// old rule, which closed a cycle the moment it finished; it is stamped
/// `completed` at its finish time, so it stays where the user last saw it.
/// A cycle still open, or one where nothing landed, needs no stamp. Either
/// way the record now holds the rule, and is never read this way again.
/// Returns whether the record changed. The record's links to arcs elsewhere
/// are read first ([`load_links`]), since their states decide
/// whether the cycle finished.
fn stamp_completion(paths: &Paths, record: &mut CycleRecord) -> bool {
    // A record newer than this binary was written by one that knows the
    // rule, and this one may not save it.
    if record.completion_rule || record.version > crate::record_version::RECORD_VERSION {
        return false;
    }
    record.completion_rule = true;
    if record.completed.is_some() {
        return true;
    }
    let repo = PathBuf::from(&record.project_dir);
    let log = arc_log_text(paths, &repo);
    // Of what lies outside, only the records of its spikes and checklists
    // are read: a wait decides between ready
    // and waiting, and neither is settled, so it cannot decide whether the
    // cycle finished. Reading the waits would read every cycle, this one
    // among them.
    let outside = Outside {
        work: work_records(paths, record),
        met: BTreeSet::new(),
    };
    let states = entry_states_with(log.as_str(), record, &outside);
    let landed = states.iter().any(|(_, s)| *s != EntryState::Dropped);
    if landed && cycle_finished(record, &states) {
        record.completed = Some(
            cycle_finished_at(log.as_str(), record, true, &outside).unwrap_or_else(now_iso8601),
        );
    }
    true
}

/// Read onto `record` what its links lead to: onto each entry that is a
/// spike the brief it was written up in, and onto each link to an arc in
/// another checkout that checkout's arc log, once per checkout, so the
/// link's state is derived from the log that holds the arc
/// ([`link_ending`]).
///
/// Each checkout's log is read and split by name ([`ArcLogIndex`]) once per
/// `logs`, which a read of many records shares, so a checkout whose cycles
/// link a hundred arcs elsewhere reads that log once rather than once per
/// record, and each link walks only its own arc's lines.
fn load_links(paths: &Paths, record: &mut CycleRecord, logs: &ElsewhereLogs) {
    let repo = Path::new(&record.project_dir);
    for e in &mut record.entries {
        if let Some(EntryWork::Spike { id }) = &e.work {
            e.written_in =
                crate::spike_record::spike_here(paths, repo, id).and_then(|s| s.brief_id);
        }
    }
    for link in record.entries.iter_mut().filter_map(|e| e.arc.as_mut()) {
        let Some(project) = link.project.as_deref() else {
            continue;
        };
        let log = logs
            .0
            .borrow_mut()
            .entry(project.to_string())
            .or_insert_with(|| std::sync::Arc::new(ArcLogIndex::read(paths, Path::new(project))))
            .clone();
        link.log = crate::sketch::ElsewhereLog(Some(log));
    }
}

/// The logs of other checkouts one read of records has split, by checkout.
#[derive(Default)]
struct ElsewhereLogs(
    std::cell::RefCell<std::collections::BTreeMap<String, std::sync::Arc<ArcLogIndex>>>,
);

/// Append a work-log line, saying so on stderr rather than failing when it
/// cannot: the record is the decision, the line is evidence.
pub(crate) fn log_work(
    paths: &Paths,
    repo: &Path,
    kind: WorkKind,
    object: WorkObject,
    detail: serde_json::Value,
    by: &By,
) {
    if let Err(e) = work_log::append(paths, repo, kind, object, detail, by) {
        eprintln!("could not append {} to the work log: {e}", kind.as_str());
    }
}

pub(crate) fn save(record: &mut CycleRecord) -> Result<(), ArcError> {
    record.updated = now_iso8601();
    write_record(record)
}

/// Write `record` without moving its `updated` time: for what the keeper
/// notes about its own run, which changes nothing about the cycle's work.
pub(crate) fn save_unmoved(record: &CycleRecord) -> Result<(), ArcError> {
    write_record(record)
}

fn write_record(record: &CycleRecord) -> Result<(), ArcError> {
    refuse_newer("cycle", &record.id, record.version)?;
    fs::create_dir_all(&record.dir)
        .map_err(|e| ArcError::io("could not create the cycle", &record.dir, e))?;
    let json = serde_json::to_string_pretty(record)
        .map_err(|e| ArcError::Refused(format!("could not serialize {CYCLE_JSON}: {e}")))?;
    write_atomically(
        &record.dir.join(CYCLE_JSON),
        (json + "\n").as_bytes(),
        "cycle",
    )
}

/// A fresh id no checkout's cycles under the data root already hold.
fn mint_id(paths: &Paths) -> String {
    record_store::mint_id(|id| !find_cycle(paths, id).is_empty())
}

fn read_record(dir: &Path) -> Option<CycleRecord> {
    let text = fs::read_to_string(dir.join(CYCLE_JSON)).ok()?;
    let mut record: CycleRecord = serde_json::from_str(&text).ok()?;
    record.dir = dir.to_path_buf();
    record.project_dir = canonical_dir(Path::new(&record.project_dir));
    Some(record)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ops::documents_dir;
    use crate::record_version::RECORD_VERSION;
    use tempfile::TempDir;

    /// Landed arcs come newest first, one per generation that landed, with
    /// the sessions of that generation alone. An undone join, a discard and
    /// an arc still open are no landing.
    #[test]
    fn landed_arcs_are_the_joins_that_stand() {
        let log = "\
2026-11-01T00:00:00Z  old  arc-start  brief.md
2026-11-01T00:01:00Z  old  arc-stage  implement s1 -
2026-11-01T00:02:00Z  old  302d43b5d1  joined via card
2026-11-02T00:00:00Z  old  arc-start  brief.md
2026-11-02T00:01:00Z  old  arc-stage  implement s2 opus
2026-11-02T00:02:00Z  old  9ac1e0f2aa  joined
2026-11-02T00:03:00Z  taken-back  arc-start  brief.md
2026-11-02T00:04:00Z  taken-back  arc-stage  implement s1 -
2026-11-02T00:05:00Z  taken-back  302d43b5d2  joined
2026-11-02T00:06:00Z  taken-back  undone  reversed join (operation 1)
2026-11-03T00:00:00Z  gone  arc-start  brief.md
2026-11-03T00:01:00Z  gone  arc-stage  implement s1 -
2026-11-03T00:02:00Z  gone  discarded  -
2026-11-04T00:00:00Z  open  arc-start  brief.md
2026-11-04T00:01:00Z  open  arc-stage  implement s1 -
2026-11-05T00:00:00Z  other  arc-start  brief.md
2026-11-05T00:01:00Z  other  arc-stage  implement s9 -
2026-11-05T00:02:00Z  other  302d43b5d3  joined
";
        let landed = landed_arcs(log, |s| s == "s1" || s == "s2");
        let read: Vec<_> = landed
            .iter()
            .map(|a| (a.name.as_str(), a.landed_at.as_str(), a.sessions.join(",")))
            .collect();
        assert_eq!(
            read,
            [
                ("old", "2026-11-02T00:02:00Z", "s2".to_owned()),
                ("old", "2026-11-01T00:02:00Z", "s1".to_owned()),
            ]
        );
    }

    fn scratch() -> (TempDir, PathBuf, Paths) {
        let temp = TempDir::new().unwrap();
        let repo = temp.path().join("repo");
        fs::create_dir_all(&repo).unwrap();
        let paths = Paths::under(&temp.path().join("state"));
        (temp, repo, paths)
    }

    fn log_append(paths: &Paths, repo: &Path, line: &str) {
        let log = tugtool_core::paths::arc_log_path_at(paths, repo);
        fs::create_dir_all(log.parent().unwrap()).unwrap();
        let mut text = fs::read_to_string(&log).unwrap_or_default();
        text.push_str(line);
        text.push('\n');
        fs::write(&log, text).unwrap();
    }

    /// A cycle written by hand: no version field, a field at the top and one
    /// on the entry that this binary does not know.
    fn written_by_hand(paths: &Paths, repo: &Path, version: Option<u32>) -> PathBuf {
        let dir = cycle_root(paths, repo).join("0000abcd");
        fs::create_dir_all(&dir).unwrap();
        let mut record = serde_json::json!({
            "id": "0000abcd",
            "name": "by hand",
            "created": "2026-11-01T00:00:00Z",
            "updated": "2026-11-01T00:00:00Z",
            "project_dir": repo.display().to_string(),
            "entries": [{
                "n": 1, "brief": "", "added": "2026-11-01T00:00:00Z",
                "later_entry_field": [1, 2]
            }],
            "next_n": 2,
            "later_field": {"kept": true},
        });
        if let Some(v) = version {
            record["version"] = v.into();
        }
        fs::write(dir.join(CYCLE_JSON), record.to_string()).unwrap();
        dir
    }

    #[test]
    fn a_cycle_keeps_the_fields_this_binary_does_not_know() {
        let (_t, repo, paths) = scratch();
        let dir = written_by_hand(&paths, &repo, None);
        let mut record = load(&paths, &repo, "0000abcd").unwrap();
        assert_eq!(record.version, 1, "a record with no version is version 1");
        record.name = "renamed".into();
        save(&mut record).unwrap();
        let after: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join(CYCLE_JSON)).unwrap()).unwrap();
        assert_eq!(after["name"], "renamed");
        assert_eq!(after["version"], 1);
        assert_eq!(after["later_field"], serde_json::json!({"kept": true}));
        assert_eq!(
            after["entries"][0]["later_entry_field"],
            serde_json::json!([1, 2])
        );
    }

    #[test]
    fn the_keepers_nested_records_keep_fields_this_binary_does_not_know() {
        let (_t, repo, paths) = scratch();
        let dir = written_by_hand(&paths, &repo, None);
        let path = dir.join(CYCLE_JSON);
        let mut raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        raw["acts"] = serde_json::json!([{
            "at": "2026-11-01T00:00:00Z", "kind": "pin", "what": "w",
            "later_act_field": "kept"
        }]);
        raw["taken_off"] = serde_json::json!([{
            "arc_name": "a", "session": "s", "later_mark_field": 3
        }]);
        raw["last_run"] = serde_json::json!({
            "at": "2026-11-01T00:00:00Z", "outcome": "ran", "later_run_field": true
        });
        fs::write(&path, raw.to_string()).unwrap();
        let mut record = load(&paths, &repo, "0000abcd").unwrap();
        save(&mut record).unwrap();
        let after: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(after["acts"][0]["later_act_field"], "kept");
        assert_eq!(after["taken_off"][0]["later_mark_field"], 3);
        assert_eq!(after["last_run"]["later_run_field"], true);
    }

    #[test]
    fn a_newer_cycle_is_read_and_never_saved() {
        let (_t, repo, paths) = scratch();
        let dir = written_by_hand(&paths, &repo, Some(RECORD_VERSION + 1));
        let before = fs::read(dir.join(CYCLE_JSON)).unwrap();
        let mut record = load(&paths, &repo, "0000abcd").unwrap();
        assert_eq!(record.version, RECORD_VERSION + 1);
        let err = save(&mut record).unwrap_err();
        assert!(err.to_string().contains("too old"), "{err}");
        assert_eq!(fs::read(dir.join(CYCLE_JSON)).unwrap(), before);
    }

    fn entry(brief: &str, waits: &[u32]) -> NewEntry {
        NewEntry {
            brief: brief.into(),
            waits: waits.to_vec(),
            from: vec!["A".into()],
            ..NewEntry::default()
        }
    }

    fn record_sketch(paths: &Paths, repo: &Path, arc: &str) -> String {
        let dir = documents_dir(repo, arc);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("sketch.md"), format!("# Sketch\n\n{arc}\n")).unwrap();
        crate::sketch::record_arc_sketch(
            paths,
            repo,
            arc,
            &crate::work_log::By::none(),
            crate::sketch::Written::AtTheTime,
        )
        .unwrap()
        .id
    }

    /// A cycle named `name` with one sketch, A, for its entries to come from.
    fn sketched(paths: &Paths, repo: &Path, name: &str) -> String {
        let id = create_cycle(paths, repo, name, None).unwrap().id;
        let sketch = record_sketch(paths, repo, &format!("sketch-{id}"));
        assert_eq!(add_sketch(paths, repo, &id, &sketch, None).unwrap(), "A");
        id
    }

    #[test]
    fn create_writes_a_record_that_reads_back_from_anywhere() {
        let (_t, repo, paths) = scratch();
        let made = create_cycle(&paths, &repo, "  Cycles  ", Some("sess-1")).unwrap();
        assert!(valid_id(&made.id));
        assert_eq!(made.name, "Cycles");
        assert_eq!(made.created_by.as_deref(), Some("sess-1"));
        assert!(made.dir.join(CYCLE_JSON).is_file());

        let found = find_cycle(&paths, &made.id);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].1, made);
        assert_eq!(
            PathBuf::from(&found[0].1.project_dir),
            tugcore::pathform::resolve_to_claude_form(&repo)
        );
        assert_eq!(cycles(&paths, &repo), vec![made]);

        let anon = create_cycle(&paths, &repo, "Other", None).unwrap();
        assert_eq!(anon.created_by, None);
        assert!(matches!(
            create_cycle(&paths, &repo, "  ", None),
            Err(ArcError::Refused(_))
        ));
        assert!(find_cycle(&paths, "../etc").is_empty());
    }

    #[test]
    fn a_wait_on_a_dropped_entry_is_taken_off_and_the_entry_reads_ready() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap();
        add_entry(&paths, &repo, &id, entry("briefs/b.md", &[])).unwrap();
        add_entry(&paths, &repo, &id, entry("briefs/c.md", &[1, 2])).unwrap();
        let state = |n: u32| {
            let record = load(&paths, &repo, &id).unwrap();
            let view = view_cycle(&paths, &record);
            let e = view.entries.iter().find(|e| e.entry.n == n).unwrap();
            (e.state, e.open_waits.clone())
        };
        let remove = |n: u32, names: &[&str]| {
            let names: Vec<String> = names.iter().map(|s| s.to_string()).collect();
            crate::waits::remove_waits(&paths, &repo, &id, n, &names)
        };

        // The rule stands: a dropped arc's entry meets no wait.
        drop_item(&paths, &repo, &id, "1").unwrap();
        assert_eq!(state(3), (EntryState::Waiting, vec![1, 2]));

        // A name the entry does not wait on refuses the whole call, the
        // good name beside it included, and says what the entry waits on.
        let before = load(&paths, &repo, &id).unwrap();
        let err = remove(3, &["1", "9"]).unwrap_err().to_string();
        assert!(err.contains("does not wait on 9"), "{err}");
        assert!(err.contains("it waits on 1, 2"), "{err}");
        assert_eq!(load(&paths, &repo, &id).unwrap(), before);
        assert!(remove(7, &["1"]).is_err());

        // Taking the wait off is what frees the entry; its other wait stays.
        remove(3, &["1"]).unwrap();
        assert_eq!(
            load(&paths, &repo, &id).unwrap().entry(3).unwrap().waits,
            [2]
        );
        assert_eq!(state(3), (EntryState::Waiting, vec![2]));

        // The cycle's own entry spelled as a record is the number it is.
        remove(3, &[&format!("{id}/2")]).unwrap();
        assert_eq!(state(3), (EntryState::Ready, vec![]));
        let err = remove(3, &["2"]).unwrap_err().to_string();
        assert!(err.contains("it waits on nothing"), "{err}");
    }

    #[test]
    fn entries_number_in_order_and_waits_are_validated() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        assert_eq!(
            add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap(),
            1
        );
        assert_eq!(
            add_entry(&paths, &repo, &id, entry("briefs/b.md", &[1, 1])).unwrap(),
            2
        );

        for (bad, why) in [
            (entry("briefs/c.md", &[3]), "itself"),
            (entry("briefs/c.md", &[9]), "missing"),
            (entry("", &[]), "no brief"),
            (entry("/abs/brief.md", &[]), "absolute"),
            (
                NewEntry {
                    brief: "briefs/c.md".into(),
                    ..NewEntry::default()
                },
                "no sketch",
            ),
            (
                NewEntry {
                    brief: "briefs/c.md".into(),
                    from: vec!["  ".into()],
                    ..NewEntry::default()
                },
                "a blank letter is no sketch",
            ),
        ] {
            let err = add_entry(&paths, &repo, &id, bad).unwrap_err();
            assert!(matches!(err, ArcError::Refused(_)), "{why}: {err:?}");
        }

        let mut noted = entry("briefs/c.md", &[1, 2]);
        noted.note = Some("after the release".into());
        assert_eq!(add_entry(&paths, &repo, &id, noted).unwrap(), 3);

        let record = &find_cycle(&paths, &id)[0].1;
        let numbers: Vec<u32> = record.entries.iter().map(|e| e.n).collect();
        assert_eq!(numbers, vec![1, 2, 3], "refusals consume no number");
        assert_eq!(
            record.entry(2).unwrap().waits,
            vec![1],
            "a repeat wait is kept once"
        );
        assert_eq!(
            record.entry(3).unwrap().note.as_deref(),
            Some("after the release")
        );
    }

    #[test]
    fn a_loop_through_the_waits_is_found() {
        let at = |n: u32, waits: &[u32]| CycleEntry {
            n,
            brief: format!("b{n}.md"),
            waits: waits.to_vec(),
            ..CycleEntry::default()
        };
        assert_eq!(wait_loop(&[at(1, &[]), at(2, &[1]), at(3, &[1, 2])]), None);
        assert!(wait_loop(&[at(1, &[3]), at(2, &[1]), at(3, &[2])]).is_some());
        assert!(wait_loop(&[at(1, &[]), at(2, &[2])]).is_some());
    }

    #[test]
    fn sketches_letter_in_order_and_must_be_in_the_store() {
        let (_t, repo, paths) = scratch();
        let id = create_cycle(&paths, &repo, "C", None).unwrap().id;
        let s1 = record_sketch(&paths, &repo, "one");
        let s2 = record_sketch(&paths, &repo, "two");

        assert_eq!(add_sketch(&paths, &repo, &id, &s1, None).unwrap(), "A");
        assert_eq!(add_sketch(&paths, &repo, &id, &s2, None).unwrap(), "B");
        assert_eq!(
            add_sketch(&paths, &repo, &id, &s1, None).unwrap(),
            "A",
            "kept letter"
        );
        assert!(matches!(
            add_sketch(&paths, &repo, &id, "00000000", None),
            Err(ArcError::Refused(_))
        ));

        let mut from = entry("briefs/a.md", &[]);
        from.from = vec!["b".into(), "A".into()];
        add_entry(&paths, &repo, &id, from).unwrap();
        let mut stray = entry("briefs/b.md", &[]);
        stray.from = vec!["C".into()];
        assert!(add_entry(&paths, &repo, &id, stray).is_err());

        let record = &find_cycle(&paths, &id)[0].1;
        assert_eq!(record.sketches.len(), 2);
        assert_eq!(record.entry(1).unwrap().from, vec!["B", "A"]);
    }

    #[test]
    fn letters_run_past_z() {
        assert_eq!(letter_for(0), "A");
        assert_eq!(letter_for(25), "Z");
        assert_eq!(letter_for(26), "AA");
        assert_eq!(letter_for(27), "AB");
        assert_eq!(letter_for(26 + 26 * 26), "AAA");
    }

    /// Mark the sketch lettered `letter` as a want the user confirmed, as the
    /// confirming act will.
    fn confirm_by_hand(paths: &Paths, repo: &Path, id: &str, letter: &str) {
        let mut record = load(paths, repo, id).unwrap();
        let s = record
            .sketches
            .iter_mut()
            .find(|s| s.letter == letter)
            .unwrap();
        s.follows = None;
        s.confirmed = Some(SketchConfirmation {
            reason: "It is a separate want.".into(),
            at: T0.into(),
            extra: Extra::new(),
        });
        save(&mut record).unwrap();
    }

    fn follows(paths: &Paths, id: &str) -> Vec<Option<String>> {
        find_cycle(paths, id)[0]
            .1
            .sketches
            .iter()
            .map(|s| s.follows.clone())
            .collect()
    }

    #[test]
    fn a_first_sketch_stands_alone_and_the_cycle_stays_version_one() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        let record = &find_cycle(&paths, &id)[0].1;
        assert_eq!(record.sketches[0].follows, None);
        assert_eq!(record.version, BASE_VERSION);
        let raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(record.dir.join(CYCLE_JSON)).unwrap())
                .unwrap();
        assert_eq!(raw["version"], 1);
        let on_disk = raw["sketches"][0].as_object().unwrap();
        for absent in ["follows", "proposal", "confirmed"] {
            assert!(
                !on_disk.contains_key(absent),
                "{absent} is written only when held"
            );
        }
    }

    #[test]
    fn a_later_sketch_follows_the_most_recent_want_and_the_cycle_becomes_version_two() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        let b = record_sketch(&paths, &repo, "two");
        let c = record_sketch(&paths, &repo, "three");
        let d = record_sketch(&paths, &repo, "four");

        assert_eq!(add_sketch(&paths, &repo, &id, &b, None).unwrap(), "B");
        let record = &find_cycle(&paths, &id)[0].1;
        assert_eq!(record.sketches[1].follows.as_deref(), Some("A"));
        assert_eq!(record.sketches[1].confirmed, None);
        assert_eq!(record.version, LINEAGE_VERSION);

        // A follower is not a want, so the next sketch passes over it.
        assert_eq!(add_sketch(&paths, &repo, &id, &c, None).unwrap(), "C");
        assert_eq!(follows(&paths, &id)[2].as_deref(), Some("A"));

        // A sketch the user confirmed is a want, and the most recent one.
        confirm_by_hand(&paths, &repo, &id, "B");
        assert_eq!(add_sketch(&paths, &repo, &id, &d, None).unwrap(), "D");
        assert_eq!(
            follows(&paths, &id),
            vec![None, None, Some("A".into()), Some("B".into())]
        );

        // Adding a sketch the cycle already has changes nothing about it.
        assert_eq!(add_sketch(&paths, &repo, &id, &b, None).unwrap(), "B");
        assert_eq!(follows(&paths, &id)[1], None);
    }

    #[test]
    fn a_dropped_want_is_passed_over_and_an_unconfirmed_one_is_no_want() {
        let mut record = of(Vec::new());
        record.sketches = vec![sketch("A", false), sketch("B", true)];
        record.sketches[1].confirmed = Some(SketchConfirmation {
            reason: "r".into(),
            at: T0.into(),
            extra: Extra::new(),
        });
        assert_eq!(followed(&record, None).as_deref(), Some("A"));

        // An old record's second letter, following nothing and unconfirmed.
        record.sketches = vec![sketch("A", false), sketch("B", false)];
        assert_eq!(followed(&record, None).as_deref(), Some("A"));

        // Every want dropped: the most recent is followed all the same.
        record.sketches = vec![sketch("A", true)];
        assert_eq!(followed(&record, None).as_deref(), Some("A"));

        record.sketches.clear();
        assert_eq!(followed(&record, None), None);

        let mut record = of(Vec::new());
        assert_eq!(
            mint_sketch(&mut record, "0000aaaa", None, None, T0.into(), None),
            "A"
        );
        assert_eq!(record.version, BASE_VERSION);
        assert_eq!(
            mint_sketch(&mut record, "0000bbbb", None, None, T0.into(), None),
            "B"
        );
        assert_eq!(record.version, LINEAGE_VERSION);
        assert_eq!(record.sketches[1].follows.as_deref(), Some("A"));
    }

    #[test]
    fn a_sketch_written_from_a_brief_follows_that_briefs_sketch() {
        let (_t, repo, paths) = scratch();
        fs::create_dir_all(repo.join("briefs")).unwrap();
        fs::write(repo.join("briefs/up.md"), "# Up\n").unwrap();
        fs::write(repo.join("briefs/next.md"), "# Next\n").unwrap();
        fs::write(repo.join("briefs/apart.md"), "# Apart\n").unwrap();
        let id = sketched(&paths, &repo, "C");
        add_entry(&paths, &repo, &id, entry("briefs/up.md", &[])).unwrap();
        let b = record_sketch(&paths, &repo, "two");
        add_sketch(&paths, &repo, &id, &b, None).unwrap();
        confirm_by_hand(&paths, &repo, &id, "B");

        let by = By::none();
        let place = |brief: &'static str, sketch: &str, from: Option<&'static str>| {
            place_brief(
                &paths,
                &repo,
                PlaceBrief {
                    brief,
                    sketch: Some(sketch),
                    from_brief: from,
                    propose: None,
                    cycle: Some(&id),
                    name: None,
                    waits: Vec::new(),
                    waits_on: Vec::new(),
                    note: None,
                    entry: None,
                    by: &by,
                },
            )
            .unwrap()
        };
        // Written from the brief whose sketch is A: it follows A, though B is
        // the most recent want.
        let c = record_sketch(&paths, &repo, "three");
        place("briefs/next.md", &c, Some("briefs/up.md"));
        // Written from no brief on the cycle: it follows the most recent want.
        let d = record_sketch(&paths, &repo, "four");
        place("briefs/apart.md", &d, None);
        assert_eq!(
            follows(&paths, &id),
            vec![None, None, Some("A".into()), Some("B".into())]
        );
    }

    #[test]
    fn a_sketchs_want_is_the_head_of_the_line_it_follows() {
        let mut record = of(Vec::new());
        record.sketches = vec![
            sketch("A", false),
            sketch("B", false),
            sketch("C", false),
            sketch("D", false),
        ];
        record.sketches[1].follows = Some("A".into());
        record.sketches[2].follows = Some("B".into());
        let want = |r: &CycleRecord, l: &str| want_of(r, l).map(|s| s.letter.clone());
        assert_eq!(want(&record, "A").as_deref(), Some("A"));
        assert_eq!(want(&record, "C").as_deref(), Some("A"));
        assert_eq!(want(&record, "D").as_deref(), Some("D"));
        assert_eq!(want(&record, "Q"), None);

        // Links that loop end somewhere, and a link to no sketch ends at the
        // sketch that holds it.
        record.sketches[0].follows = Some("C".into());
        assert!(want(&record, "A").is_some());
        record.sketches[3].follows = Some("Q".into());
        assert_eq!(want(&record, "D").as_deref(), Some("D"));
    }

    #[test]
    fn an_old_two_sketch_cycle_reads_as_it_did_and_saves_at_its_version() {
        let (_t, repo, paths) = scratch();
        let dir = written_by_hand(&paths, &repo, None);
        let path = dir.join(CYCLE_JSON);
        let mut raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        raw["sketches"] = serde_json::json!([
            {"letter": "A", "id": "0000aaaa", "added": "2026-11-01T00:00:00Z"},
            {"letter": "B", "id": "0000bbbb", "added": "2026-11-02T00:00:00Z"},
        ]);
        fs::write(&path, raw.to_string()).unwrap();
        let mut record = load(&paths, &repo, "0000abcd").unwrap();
        assert_eq!(record.sketches[1].follows, None);
        assert_eq!(record.sketches[1].proposal, None);
        save(&mut record).unwrap();
        let after: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(after["version"], 1, "reading and saving adds no lineage");
        assert!(
            !after["sketches"][1]
                .as_object()
                .unwrap()
                .contains_key("follows")
        );
    }

    /// Put cycle `id` back in the shape it had before a later sketch had to
    /// follow: no sketch holds a lineage field, and the record is version 1.
    fn written_before_lineage(paths: &Paths, repo: &Path, id: &str) {
        let mut record = load(paths, repo, id).unwrap();
        for s in &mut record.sketches {
            s.follows = None;
        }
        record.version = BASE_VERSION;
        write_record(&record).unwrap();
    }

    /// A cycle with sketches A and B and one entry per letter in `from`, in
    /// the old shape.
    fn old_two_sketch_cycle(paths: &Paths, repo: &Path, name: &str, from: &[&str]) -> String {
        let id = sketched(paths, repo, name);
        let b = record_sketch(paths, repo, &format!("later-{id}"));
        assert_eq!(add_sketch(paths, repo, &id, &b, None).unwrap(), "B");
        for (i, letter) in from.iter().enumerate() {
            let mut e = entry(&format!("briefs/{name}-{i}.md"), &[]);
            e.from = vec![letter.to_string()];
            add_entry(paths, repo, &id, e).unwrap();
        }
        written_before_lineage(paths, repo, &id);
        id
    }

    #[test]
    fn the_check_reports_an_unconfirmed_want_and_the_repair_makes_it_a_follower() {
        let (_t, repo, paths) = scratch();
        // A second sketch written with a follow-up brief, after the run.
        let trailing = old_two_sketch_cycle(&paths, &repo, "records", &["A", "A", "A", "B"]);
        // A second sketch for a round that landed in the middle of the run.
        let amid = old_two_sketch_cycle(&paths, &repo, "cast", &["A", "A", "A", "B", "A", "A"]);
        let whole = sketched(&paths, &repo, "whole");

        let breaks = check_cycles(&paths);
        assert_eq!(breaks.len(), 2, "{breaks:?}");
        for id in [&trailing, &amid] {
            let b = breaks.iter().find(|b| &b.id == id).unwrap();
            assert_eq!(
                b.problems,
                vec![
                    "sketch B follows no sketch and was never confirmed as a want of its own"
                        .to_string()
                ]
            );
        }

        let repaired = repair_lineage(&paths).unwrap();
        let mut changed: Vec<(&str, &str, &str)> = repaired
            .iter()
            .map(|r| (r.id.as_str(), r.letter.as_str(), r.follows.as_str()))
            .collect();
        changed.sort();
        let mut expected = vec![(trailing.as_str(), "B", "A"), (amid.as_str(), "B", "A")];
        expected.sort();
        assert_eq!(changed, expected);

        for (id, entries) in [(&trailing, 4), (&amid, 6)] {
            let record = &find_cycle(&paths, id)[0].1;
            assert_eq!(record.sketches[1].letter, "B", "it keeps its letter");
            assert_eq!(record.sketches[1].follows.as_deref(), Some("A"));
            assert_eq!(record.sketches[1].confirmed, None);
            assert_eq!(record.version, LINEAGE_VERSION);
            assert_eq!(want_of(record, "B").unwrap().letter, "A");
            assert_eq!(record.entries.len(), entries);
            assert_eq!(
                record.entry(4).unwrap().from,
                vec!["B"],
                "entries are untouched"
            );
        }
        assert!(check_cycles(&paths).is_empty());

        // A whole machine is not written again.
        let before = find_cycle(&paths, &whole)[0].1.updated.clone();
        let settled = find_cycle(&paths, &trailing)[0].1.updated.clone();
        assert!(repair_lineage(&paths).unwrap().is_empty());
        assert_eq!(find_cycle(&paths, &whole)[0].1.updated, before);
        assert_eq!(find_cycle(&paths, &trailing)[0].1.updated, settled);
    }

    #[test]
    fn the_repair_follows_the_most_recent_want_and_leaves_a_confirmed_sketch_alone() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        for arc in ["two", "three", "four"] {
            let s = record_sketch(&paths, &repo, arc);
            add_sketch(&paths, &repo, &id, &s, None).unwrap();
        }
        written_before_lineage(&paths, &repo, &id);
        confirm_by_hand(&paths, &repo, &id, "C");
        assert_eq!(
            unconfirmed_wants(&find_cycle(&paths, &id)[0].1),
            vec!["B", "D"]
        );

        let repaired = repair_lineage(&paths).unwrap();
        assert_eq!(repaired.len(), 2);
        assert_eq!(
            follows(&paths, &id),
            vec![None, Some("A".into()), None, Some("C".into())],
            "B follows the first sketch, D the confirmed one before it"
        );
        let record = &find_cycle(&paths, &id)[0].1;
        assert!(record.sketches[2].confirmed.is_some());
        assert!(chain_breaks(record).is_empty());
    }

    /// A cycle with sketch A and a follower B.
    fn with_a_follower(paths: &Paths, repo: &Path) -> String {
        let id = sketched(paths, repo, "C");
        let b = record_sketch(paths, repo, "two");
        assert_eq!(add_sketch(paths, repo, &id, &b, None).unwrap(), "B");
        id
    }

    /// The work-log lines for proposals, confirmations and declines, in order.
    fn lineage_lines(paths: &Paths, repo: &Path) -> Vec<work_log::WorkLine> {
        work_log::read_lines(
            &fs::read_to_string(work_log::work_log_path(paths, repo)).unwrap_or_default(),
        )
        .into_iter()
        .filter(|l| {
            matches!(
                l.kind,
                WorkKind::SketchProposed | WorkKind::SketchConfirmed | WorkKind::SketchDeclined
            )
        })
        .collect()
    }

    fn public(session: &str) -> By {
        By {
            session: Some(session.into()),
            turn: None,
            privacy: Privacy::Public,
            segments: Vec::new(),
        }
    }

    #[test]
    fn a_proposal_is_kept_on_the_sketch_and_changes_nothing_it_follows() {
        let (_t, repo, paths) = scratch();
        let id = with_a_follower(&paths, &repo);
        let proposed = propose_want(
            &paths,
            &repo,
            &id,
            " b ",
            "  The round is separate work.  ",
            &public("sess-1"),
        )
        .unwrap();
        assert_eq!(
            proposed,
            Proposed {
                cycle: id.clone(),
                letter: "B".into(),
                follows: "A".into(),
                reason: "The round is separate work.".into(),
            }
        );
        let record = &find_cycle(&paths, &id)[0].1;
        let b = &record.sketches[1];
        assert_eq!(
            b.follows.as_deref(),
            Some("A"),
            "only a confirmation moves it"
        );
        assert_eq!(b.confirmed, None);
        let proposal = b.proposal.as_ref().unwrap();
        assert_eq!(proposal.reason, "The round is separate work.");
        assert_eq!(proposal.by.as_deref(), Some("sess-1"));
        assert_eq!(proposal.declined, None);
        assert_eq!(record.version, LINEAGE_VERSION);

        // The same proposal again is the same proposal; another is refused.
        let updated = record.updated.clone();
        propose_want(
            &paths,
            &repo,
            &id,
            "B",
            "The round is separate work.",
            &By::none(),
        )
        .unwrap();
        let record = &find_cycle(&paths, &id)[0].1;
        assert_eq!(record.updated, updated);
        assert_eq!(
            record.sketches[1].proposal.as_ref().unwrap().by.as_deref(),
            Some("sess-1")
        );
        let err =
            propose_want(&paths, &repo, &id, "B", "Another reason.", &By::none()).unwrap_err();
        assert!(err.to_string().contains("already has a proposal"), "{err}");
    }

    #[test]
    fn a_proposer_is_named_only_when_its_session_is_public() {
        for privacy in [Privacy::Private, Privacy::Unknown] {
            let (_t, repo, paths) = scratch();
            let id = with_a_follower(&paths, &repo);
            let by = By {
                privacy,
                ..public("sess-quiet")
            };
            propose_want(&paths, &repo, &id, "B", "It stands apart.", &by).unwrap();
            let record = &find_cycle(&paths, &id)[0].1;
            assert_eq!(record.sketches[1].proposal.as_ref().unwrap().by, None);
            let raw = fs::read_to_string(record.dir.join(CYCLE_JSON)).unwrap();
            assert!(!raw.contains("sess-quiet"), "{raw}");
        }
    }

    #[test]
    fn a_proposal_is_refused_without_one_bounded_sentence_or_a_sketch_that_can_take_it() {
        let (_t, repo, paths) = scratch();
        let id = with_a_follower(&paths, &repo);
        let refused = |letter: &str, reason: &str| {
            propose_want(&paths, &repo, &id, letter, reason, &By::none())
                .unwrap_err()
                .to_string()
        };
        assert!(refused("B", "  ").contains("needs its reason"));
        assert!(refused("B", "One.\nTwo.").contains("on one line"));
        let long = "r".repeat(REASON_LIMIT + 1);
        assert!(refused("B", &long).contains("at most"));
        assert!(refused("A", "A reason.").contains("the cycle's first"));
        assert!(refused("Q", "A reason.").contains("has no sketch Q"));
        assert_eq!(
            find_cycle(&paths, &id)[0].1.sketches[1].proposal,
            None,
            "a refusal writes nothing"
        );
        let exact = "r".repeat(REASON_LIMIT);
        propose_want(&paths, &repo, &id, "B", &exact, &By::none()).unwrap();

        // A proposal the user declined is never raised again.
        let mut record = load(&paths, &repo, &id).unwrap();
        record.sketches[1].proposal.as_mut().unwrap().declined = Some(T0.into());
        save(&mut record).unwrap();
        assert!(refused("B", &exact).contains("the user declined"));
        assert!(refused("B", "A new reason.").contains("the user declined"));

        // A sketch that is its own want already takes none.
        confirm_by_hand(&paths, &repo, &id, "B");
        assert!(refused("B", "A reason.").contains("confirmed as a want of its own"));

        // An old record's second letter is repaired before it is proposed.
        let old = old_two_sketch_cycle(&paths, &repo, "old", &["A"]);
        let err = propose_want(&paths, &repo, &old, "B", "A reason.", &By::none()).unwrap_err();
        assert!(err.to_string().contains("follows no sketch"), "{err}");
    }

    #[test]
    fn the_user_confirms_a_proposal_and_the_sketch_is_a_want_of_its_own() {
        let (_t, repo, paths) = scratch();
        let id = with_a_follower(&paths, &repo);
        propose_want(
            &paths,
            &repo,
            &id,
            "B",
            "The round is separate work.",
            &public("sess-1"),
        )
        .unwrap();
        let settled = confirm_want(&paths, &repo, &id, " b ").unwrap();
        assert_eq!(
            settled,
            Settled {
                cycle: id.clone(),
                letter: "B".into(),
                follows: None,
                changed: true,
            }
        );
        let record = &find_cycle(&paths, &id)[0].1;
        let b = &record.sketches[1];
        assert_eq!(b.follows, None);
        assert_eq!(b.proposal, None);
        let confirmed = b.confirmed.as_ref().unwrap();
        assert_eq!(confirmed.reason, "The round is separate work.");
        assert!(!confirmed.at.is_empty());
        assert!(unconfirmed_wants(record).is_empty());
        assert_eq!(want_of(record, "B").unwrap().letter, "B");

        let lines = lineage_lines(&paths, &repo);
        let kinds: Vec<WorkKind> = lines.iter().map(|l| l.kind).collect();
        assert_eq!(kinds, [WorkKind::SketchProposed, WorkKind::SketchConfirmed]);
        assert_eq!(lines[0].session.as_deref(), Some("sess-1"));
        assert_eq!(lines[0].detail["reason"], "The round is separate work.");
        assert_eq!(lines[0].detail["follows"], "A");
        assert_eq!(lines[1].session, None, "a confirmation names no session");
        assert_eq!(
            lines[1].object,
            WorkObject::Sketch {
                sketch: b.id.clone()
            }
        );
        assert_eq!(
            lines[1].detail,
            serde_json::json!({ "cycle": id, "letter": "B", "follows": null })
        );

        // Confirming again is the same confirmation, and it is past declining.
        let again = confirm_want(&paths, &repo, &id, "B").unwrap();
        assert!(!again.changed);
        assert_eq!(lineage_lines(&paths, &repo).len(), 2);
        let err = decline_want(&paths, &repo, &id, "B").unwrap_err();
        assert!(err.to_string().contains("confirmed as a want"), "{err}");
    }

    #[test]
    fn the_user_declines_a_proposal_and_the_sketch_keeps_following() {
        let (_t, repo, paths) = scratch();
        let id = with_a_follower(&paths, &repo);
        propose_want(&paths, &repo, &id, "B", "It stands apart.", &By::none()).unwrap();
        let settled = decline_want(&paths, &repo, &id, "B").unwrap();
        assert_eq!(
            settled,
            Settled {
                cycle: id.clone(),
                letter: "B".into(),
                follows: Some("A".into()),
                changed: true,
            }
        );
        let record = &find_cycle(&paths, &id)[0].1;
        let b = &record.sketches[1];
        assert_eq!(b.follows.as_deref(), Some("A"));
        assert_eq!(b.confirmed, None);
        let proposal = b.proposal.as_ref().unwrap();
        assert_eq!(proposal.reason, "It stands apart.");
        assert!(proposal.declined.is_some());

        let lines = lineage_lines(&paths, &repo);
        let kinds: Vec<WorkKind> = lines.iter().map(|l| l.kind).collect();
        assert_eq!(kinds, [WorkKind::SketchProposed, WorkKind::SketchDeclined]);
        assert_eq!(lines[1].session, None);
        assert_eq!(
            lines[1].detail,
            serde_json::json!({ "cycle": id, "letter": "B", "follows": "A" })
        );

        // Declining again changes nothing; it is never confirmed or raised again.
        assert!(!decline_want(&paths, &repo, &id, "B").unwrap().changed);
        assert_eq!(lineage_lines(&paths, &repo).len(), 2);
        let err = confirm_want(&paths, &repo, &id, "B").unwrap_err();
        assert!(err.to_string().contains("was declined"), "{err}");
        let err = propose_want(&paths, &repo, &id, "B", "Again.", &By::none()).unwrap_err();
        assert!(err.to_string().contains("the user declined"), "{err}");
    }

    #[test]
    fn a_sketch_nobody_proposed_is_neither_confirmed_nor_declined() {
        let (_t, repo, paths) = scratch();
        let id = with_a_follower(&paths, &repo);
        let before = find_cycle(&paths, &id)[0].1.clone();
        for letter in ["A", "B"] {
            for settle in [confirm_want, decline_want] {
                let err = settle(&paths, &repo, &id, letter).unwrap_err();
                assert!(err.to_string().contains("has no proposal"), "{err}");
            }
        }
        let err = confirm_want(&paths, &repo, &id, "Z").unwrap_err();
        assert!(err.to_string().contains("has no sketch Z"), "{err}");
        assert_eq!(find_cycle(&paths, &id)[0].1, before);
        assert!(lineage_lines(&paths, &repo).is_empty());
    }

    #[test]
    fn a_brief_is_placed_and_its_sketch_proposed_in_one_write() {
        let (_t, repo, paths) = scratch();
        fs::create_dir_all(repo.join("briefs")).unwrap();
        fs::write(repo.join("briefs/next.md"), "# Next\n").unwrap();
        fs::write(repo.join("briefs/first.md"), "# First\n").unwrap();
        let id = sketched(&paths, &repo, "C");
        let by = public("sess-brief");
        let place = |brief: &'static str,
                     sketch: Option<&str>,
                     cycle: Option<&str>,
                     name: Option<&'static str>| {
            place_brief(
                &paths,
                &repo,
                PlaceBrief {
                    brief,
                    sketch,
                    from_brief: None,
                    propose: Some("It is a separate want."),
                    cycle,
                    name,
                    waits: Vec::new(),
                    waits_on: Vec::new(),
                    note: None,
                    entry: None,
                    by: &by,
                },
            )
        };
        let later = record_sketch(&paths, &repo, "later");
        let placed = place("briefs/next.md", Some(&later), Some(&id), None).unwrap();
        assert_eq!((placed.n, placed.outcome), (Some(1), Outcome::Added));
        let record = &find_cycle(&paths, &id)[0].1;
        let b = &record.sketches[1];
        assert_eq!(b.follows.as_deref(), Some("A"));
        let proposal = b.proposal.as_ref().unwrap();
        assert_eq!(proposal.reason, "It is a separate want.");
        assert_eq!(proposal.by.as_deref(), Some("sess-brief"));

        // Recording the same brief again is the same placement.
        let again = place("briefs/next.md", Some(&later), Some(&id), None).unwrap();
        assert_eq!(again.outcome, Outcome::Already);
        let lines = lineage_lines(&paths, &repo);
        assert_eq!(lines.len(), 1, "the proposal is logged once");
        assert_eq!(lines[0].kind, WorkKind::SketchProposed);
        assert_eq!(lines[0].session.as_deref(), Some("sess-brief"));

        // A cycle's first sketch takes no proposal, and no cycle is started.
        let lone = record_sketch(&paths, &repo, "lone");
        let err = place("briefs/first.md", Some(&lone), None, Some("Lone")).unwrap_err();
        assert!(err.to_string().contains("the cycle's first"), "{err}");
        assert_eq!(cycles(&paths, &repo).len(), 1);

        // Nor does a brief that names no sketch.
        let err = place("briefs/first.md", None, Some(&id), None).unwrap_err();
        assert!(err.to_string().contains("names no sketch"), "{err}");
    }

    #[test]
    fn attach_links_the_current_generation_and_guards_an_open_one() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap();

        assert!(
            attach(&paths, &repo, &id, 1, "alpha").is_err(),
            "no such arc"
        );
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  alpha  arc-start  brief.md",
        );
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:01Z  beta  arc-start  brief.md",
        );
        assert!(
            attach(&paths, &repo, &id, 7, "alpha").is_err(),
            "no such entry"
        );

        let link = attach(&paths, &repo, &id, 1, "alpha").unwrap();
        assert_eq!(link.created.as_deref(), Some("2026-11-01T00:00:00Z"));
        assert_eq!(
            attach(&paths, &repo, &id, 1, "alpha").unwrap(),
            link,
            "idempotent"
        );
        assert!(
            attach(&paths, &repo, &id, 1, "beta").is_err(),
            "alpha is still open"
        );

        log_append(&paths, &repo, "2026-11-01T01:00:00Z  alpha  discarded");
        let beta = attach(&paths, &repo, &id, 1, "beta").unwrap();
        assert_eq!(beta.name, "beta");

        // A reused name is a new generation, and a new link.
        log_append(&paths, &repo, "2026-11-01T02:00:00Z  beta  discarded");
        log_append(
            &paths,
            &repo,
            "2026-11-02T00:00:00Z  alpha  arc-start  brief.md",
        );
        let again = attach(&paths, &repo, &id, 1, "alpha").unwrap();
        assert_eq!(again.created.as_deref(), Some("2026-11-02T00:00:00Z"));
        let record = &find_cycle(&paths, &id)[0].1;
        assert_eq!(record.entry(1).unwrap().arc.as_ref(), Some(&again));
    }

    #[test]
    fn writers_at_once_each_keep_their_change() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        std::thread::scope(|scope| {
            for i in 0..8 {
                let (paths, repo, id) = (&paths, &repo, &id);
                scope.spawn(move || {
                    add_entry(paths, repo, id, entry(&format!("briefs/{i}.md"), &[])).unwrap();
                });
            }
        });
        let record = cycles(&paths, &repo).remove(0);
        let mut numbers: Vec<u32> = record.entries.iter().map(|e| e.n).collect();
        numbers.sort_unstable();
        assert_eq!(
            numbers,
            (1..=8).collect::<Vec<u32>>(),
            "no writer's entry was lost"
        );
    }

    #[test]
    fn a_brief_run_again_is_a_new_entry_and_never_takes_a_landed_one() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap();
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  first  arc-start  brief.md",
        );
        let first = attach(&paths, &repo, &id, 1, "first").unwrap();
        assert_eq!(
            find_by_brief(&paths, &repo, "briefs/a.md"),
            Some(BriefFound {
                id: id.clone(),
                n: None,
                letter: None,
                from: vec!["A".into()],
            }),
            "an entry an open arc carries is not offered to another"
        );

        // The first arc lands, and the same brief is run as a second arc.
        log_append(
            &paths,
            &repo,
            "2026-11-01T01:00:00Z  first  abc1234  joined",
        );
        log_append(
            &paths,
            &repo,
            "2026-11-01T02:00:00Z  second  arc-start  brief.md",
        );
        let refused = attach(&paths, &repo, &id, 1, "second").unwrap_err();
        assert!(
            refused.to_string().contains("landed with arc first"),
            "{refused}"
        );
        let found = find_by_brief(&paths, &repo, "briefs/a.md").unwrap();
        assert_eq!((found.n, found.from.clone()), (None, vec!["A".to_string()]));
        let n = add_entry(
            &paths,
            &repo,
            &id,
            NewEntry {
                brief: "briefs/a.md".into(),
                from: found.from,
                ..NewEntry::default()
            },
        )
        .unwrap();
        assert_eq!(n, 2);
        assert_eq!(
            find_by_brief(&paths, &repo, "briefs/a.md"),
            Some(at_entry(&id, 2)),
            "the entry with no arc answers before the landed one"
        );
        let second = attach(&paths, &repo, &id, 2, "second").unwrap();

        // One arc, one entry: the second arc cannot be put on a third entry.
        add_entry(&paths, &repo, &id, entry("briefs/b.md", &[])).unwrap();
        let twice = attach(&paths, &repo, &id, 3, "second").unwrap_err();
        assert!(
            twice.to_string().contains("already carried by entry 2"),
            "{twice}"
        );
        let record = &find_cycle(&paths, &id)[0].1;
        assert_eq!(record.entry(1).unwrap().arc.as_ref(), Some(&first));
        assert_eq!(record.entry(2).unwrap().arc.as_ref(), Some(&second));
        assert_eq!(record.entry(3).unwrap().arc, None);
        assert_eq!(check_cycles(&paths), Vec::new());
    }

    #[test]
    fn a_cycle_in_another_checkout_is_not_written_here() {
        let (temp, repo, paths) = scratch();
        let other = temp.path().join("other");
        fs::create_dir_all(&other).unwrap();
        let id = create_cycle(&paths, &other, "C", None).unwrap().id;
        assert!(add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).is_err());
        assert!(cycles(&paths, &repo).is_empty());
        assert_eq!(find_cycle(&paths, &id).len(), 1);
    }

    #[test]
    fn the_most_recently_changed_cycle_lists_first() {
        let (_t, repo, paths) = scratch();
        create_cycle(&paths, &repo, "first", None).unwrap();
        let second = create_cycle(&paths, &repo, "second", None).unwrap();
        // Force the order rather than racing the clock.
        let mut older = second.clone();
        older.updated = "2000-01-01T00:00:00Z".into();
        write_record(&older).unwrap();
        let listed: Vec<String> = cycles(&paths, &repo).into_iter().map(|c| c.name).collect();
        assert_eq!(listed, vec!["first", "second"]);
    }

    #[test]
    fn rename_keeps_the_id_and_moves_updated() {
        let (_t, repo, paths) = scratch();
        let made = create_cycle(&paths, &repo, "Old name", Some("sess-1")).unwrap();
        let mut older = made.clone();
        older.updated = "2000-01-01T00:00:00Z".into();
        write_record(&older).unwrap();

        let renamed = rename_cycle(&paths, &repo, &made.id, "  New name ").unwrap();
        assert_eq!(renamed.id, made.id);
        assert_eq!(renamed.name, "New name");
        assert!(renamed.updated.as_str() > "2000-01-01T00:00:00Z");
        assert_eq!(renamed.created_by.as_deref(), Some("sess-1"));
        assert_eq!(find_cycle(&paths, &made.id)[0].1.name, "New name");

        assert!(matches!(
            rename_cycle(&paths, &repo, &made.id, "  "),
            Err(ArcError::Refused(_))
        ));
        assert_eq!(find_cycle(&paths, &made.id)[0].1.name, "New name");
        assert!(rename_cycle(&paths, &repo, "0000beef", "X").is_err());
    }

    #[test]
    fn an_entry_is_found_by_its_brief_in_the_most_recent_cycle() {
        let (temp, repo, paths) = scratch();
        let first = sketched(&paths, &repo, "first");
        add_entry(&paths, &repo, &first, entry("briefs/a.md", &[])).unwrap();
        add_entry(&paths, &repo, &first, entry("briefs/b.md", &[])).unwrap();
        assert_eq!(
            find_by_brief(&paths, &repo, "briefs/b.md"),
            Some(at_entry(&first, 2))
        );
        assert_eq!(
            find_by_brief(&paths, &repo, " ./briefs/a.md "),
            Some(at_entry(&first, 1)),
            "one spelling of the path"
        );
        assert_eq!(find_by_brief(&paths, &repo, "briefs/none.md"), None);
        assert_eq!(find_by_brief(&paths, &repo, ""), None);

        let mut older = find_cycle(&paths, &first).remove(0).1;
        older.updated = "2000-01-01T00:00:00Z".into();
        write_record(&older).unwrap();
        let second = sketched(&paths, &repo, "second");
        add_entry(&paths, &repo, &second, entry("briefs/a.md", &[])).unwrap();
        assert_eq!(
            find_by_brief(&paths, &repo, "briefs/a.md"),
            Some(at_entry(&second, 1)),
            "the most recently changed cycle answers"
        );

        let other = temp.path().join("other");
        fs::create_dir_all(&other).unwrap();
        assert_eq!(
            find_by_brief(&paths, &other, "briefs/a.md"),
            None,
            "another checkout's entries are not found here"
        );
    }

    fn at_entry(id: &str, n: u32) -> BriefFound {
        BriefFound {
            id: id.into(),
            n: Some(n),
            letter: None,
            from: Vec::new(),
        }
    }

    #[test]
    fn a_sketch_carries_the_brief_that_wrote_it_up_and_find_reaches_it() {
        let (_t, repo, paths) = scratch();
        let id = create_cycle(&paths, &repo, "C", None).unwrap().id;
        let s1 = record_sketch(&paths, &repo, "one");
        let s2 = record_sketch(&paths, &repo, "two");
        assert_eq!(
            add_sketch(&paths, &repo, &id, &s1, Some("./briefs/index.md")).unwrap(),
            "A"
        );
        assert_eq!(add_sketch(&paths, &repo, &id, &s2, None).unwrap(), "B");
        let record = &find_cycle(&paths, &id)[0].1;
        assert_eq!(record.sketches[0].brief.as_deref(), Some("briefs/index.md"));
        assert_eq!(record.sketches[1].brief, None);

        // A sketch already on the cycle takes a brief it lacks, keeps the one
        // it has, and refuses to trade it for another.
        assert_eq!(
            add_sketch(&paths, &repo, &id, &s2, Some("briefs/later.md")).unwrap(),
            "B"
        );
        assert_eq!(
            add_sketch(&paths, &repo, &id, &s1, Some("briefs/index.md")).unwrap(),
            "A"
        );
        assert!(add_sketch(&paths, &repo, &id, &s1, Some("briefs/other.md")).is_err());
        assert!(add_sketch(&paths, &repo, &id, &s1, Some("/abs/brief.md")).is_err());
        let record = &find_cycle(&paths, &id)[0].1;
        assert_eq!(record.sketches[0].brief.as_deref(), Some("briefs/index.md"));
        assert_eq!(record.sketches[1].brief.as_deref(), Some("briefs/later.md"));

        assert_eq!(
            find_by_brief(&paths, &repo, "briefs/index.md"),
            Some(BriefFound {
                id: id.clone(),
                n: None,
                letter: Some("A".into()),
                from: Vec::new(),
            }),
            "found through the sketch it wrote up"
        );

        // An entry holding the same brief answers before the sketch does.
        add_entry(&paths, &repo, &id, entry("briefs/later.md", &[])).unwrap();
        assert_eq!(
            find_by_brief(&paths, &repo, "briefs/later.md"),
            Some(at_entry(&id, 1))
        );
    }

    #[test]
    fn add_from_only_adds_letters_an_entry_came_from() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        let s2 = record_sketch(&paths, &repo, "two");
        assert_eq!(add_sketch(&paths, &repo, &id, &s2, None).unwrap(), "B");
        add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap();

        assert_eq!(
            add_from(&paths, &repo, &id, 1, vec!["b".into(), "A".into()]).unwrap(),
            vec!["A", "B"],
            "a letter already named keeps its place"
        );
        assert_eq!(
            add_from(&paths, &repo, &id, 1, vec!["B".into()]).unwrap(),
            vec!["A", "B"]
        );
        for (letters, n, why) in [
            (vec!["C".to_string()], 1, "no sketch C"),
            (vec![" ".to_string()], 1, "no letter"),
            (Vec::new(), 1, "nothing named"),
            (vec!["A".to_string()], 9, "no entry 9"),
        ] {
            assert!(add_from(&paths, &repo, &id, n, letters).is_err(), "{why}");
        }
        let record = &find_cycle(&paths, &id)[0].1;
        assert_eq!(record.entry(1).unwrap().from, vec!["A", "B"]);
        assert_eq!(record.entries.len(), 1, "nothing is renumbered or added");
    }

    #[test]
    fn check_lists_every_cycle_on_the_machine_that_breaks_the_chain() {
        let (temp, repo, paths) = scratch();
        let whole = sketched(&paths, &repo, "Whole");
        add_entry(&paths, &repo, &whole, entry("briefs/a.md", &[])).unwrap();
        assert_eq!(check_cycles(&paths), Vec::new(), "a whole record is clean");

        // An entry written before every entry had to name a sketch, in
        // another checkout: the check reads the whole machine.
        let other = temp.path().join("other");
        fs::create_dir_all(&other).unwrap();
        let old = create_cycle(&paths, &other, "Old", None).unwrap();
        let mut written = old.clone();
        written.entries.push(linked(1, &[], None));
        written.entries.push(CycleEntry {
            from: vec!["Q".into()],
            ..linked(2, &[], None)
        });
        write_record(&written).unwrap();

        // Two entries carrying one arc generation, on two cycles.
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  aa  arc-start  brief.md",
        );
        attach(&paths, &repo, &whole, 1, "aa").unwrap();
        let twin = sketched(&paths, &repo, "Twin");
        add_entry(&paths, &repo, &twin, entry("briefs/b.md", &[])).unwrap();
        let mut doubled = find_cycle(&paths, &twin).remove(0).1;
        doubled.entries[0].arc = find_cycle(&paths, &whole)[0].1.entries[0].arc.clone();
        write_record(&doubled).unwrap();

        let breaks = check_cycles(&paths);
        let by_id = |id: &str| {
            breaks
                .iter()
                .find(|b| b.id == id)
                .map(|b| b.problems.clone())
        };
        assert_eq!(
            by_id(&old.id).unwrap(),
            vec![
                "entry 1 names no sketch".to_string(),
                "entry 2 names sketch Q, which the cycle does not have".to_string(),
            ]
        );
        for id in [&whole, &twin] {
            let problems = by_id(id).unwrap();
            assert_eq!(problems.len(), 1, "{problems:?}");
            assert!(problems[0].starts_with("arc aa is carried by more than one entry"));
        }
        assert_eq!(breaks.len(), 3);

        // The repair verb mends the old record, and only what it was told.
        let s = record_sketch(&paths, &other, "old-sketch");
        assert_eq!(add_sketch(&paths, &other, &old.id, &s, None).unwrap(), "A");
        add_from(&paths, &other, &old.id, 1, vec!["A".into()]).unwrap();
        assert_eq!(
            by_id(&old.id).map(|p| p.len()),
            Some(2),
            "the earlier reading is unchanged"
        );
        let after = check_cycles(&paths);
        let old_after = after.iter().find(|b| b.id == old.id).unwrap();
        assert_eq!(
            old_after.problems,
            vec!["entry 2 names sketch Q, which the cycle does not have".to_string()]
        );
    }

    fn spike(paths: &Paths, repo: &Path, brief: Option<(String, String)>) -> EntryWork {
        let new = crate::spike_record::NewSpike {
            question: "One database, or a file each?".into(),
            brief,
            ..Default::default()
        };
        let id = crate::spike_record::create_spike(paths, repo, &new, &By::none())
            .unwrap()
            .id;
        EntryWork::Spike { id }
    }

    fn checklist(paths: &Paths, repo: &Path, standing: bool) -> EntryWork {
        let new = crate::checklist::NewChecklist {
            name: "Before the beta".into(),
            standing,
            items: vec!["Read offline".into()],
            ..Default::default()
        };
        let id = crate::checklist::create_checklist(paths, repo, &new, &By::none())
            .unwrap()
            .id;
        EntryWork::Checklist { id }
    }

    fn work(work: &EntryWork, waits: &[u32]) -> NewEntry {
        NewEntry {
            work: Some(work.clone()),
            ..entry("", waits)
        }
    }

    #[test]
    fn every_kind_of_entry_shares_one_number_sequence() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "Kinds");
        let (question, list) = (spike(&paths, &repo, None), checklist(&paths, &repo, false));
        add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap();
        assert_eq!(find_cycle(&paths, &id)[0].1.version, BASE_VERSION);
        assert_eq!(
            add_entry(&paths, &repo, &id, work(&question, &[1])).unwrap(),
            2
        );
        assert_eq!(add_entry(&paths, &repo, &id, work(&list, &[2])).unwrap(), 3);
        assert_eq!(
            add_entry(&paths, &repo, &id, entry("briefs/b.md", &[2, 3])).unwrap(),
            4
        );
        add_stubs(&paths, &repo, "briefs/a.md", &["Later".into()], None, None).unwrap();

        let dir = cycle_root(&paths, &repo).join(&id);
        let raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join(CYCLE_JSON)).unwrap()).unwrap();
        assert_eq!(raw["version"], WORK_VERSION);
        assert_eq!(raw["entries"][1]["work"]["kind"], "spike");
        assert_eq!(raw["entries"][1]["work"]["id"], question.id());
        assert_eq!(raw["entries"][2]["work"]["kind"], "checklist");
        assert!(raw["entries"][0].get("work").is_none());

        let record = &find_cycle(&paths, &id)[0].1;
        let kinds: Vec<EntryKind> = record.entries.iter().map(|e| e.kind()).collect();
        assert_eq!(
            kinds,
            [
                EntryKind::Arc,
                EntryKind::Spike,
                EntryKind::Checklist,
                EntryKind::Arc,
                EntryKind::Stub
            ]
        );
        assert_eq!(check_cycles(&paths), Vec::new());
    }

    #[test]
    fn a_wait_is_met_by_what_it_waits_on() {
        use crate::spike_record::{Effect, NewOption, SpikeRecord, change_spike};
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "Kinds");
        let (question, list) = (spike(&paths, &repo, None), checklist(&paths, &repo, false));
        let add = |e| add_entry(&paths, &repo, &id, e).unwrap();
        add(entry("briefs/a.md", &[]));
        add(work(&question, &[1]));
        add(work(&list, &[2]));
        add(entry("briefs/b.md", &[2]));
        add(entry("briefs/c.md", &[3]));
        let view = || view_cycle(&paths, &find_cycle(&paths, &id).remove(0).1);
        let states = || {
            view()
                .entries
                .iter()
                .map(|e| e.state.as_str())
                .collect::<Vec<_>>()
                .join(" ")
        };
        let ask = |change: &dyn Fn(&mut SpikeRecord, &str) -> Result<bool, ArcError>| {
            assert!(change_spike(&paths, question.id(), change).unwrap().1);
        };
        assert_eq!(states(), "ready waiting waiting waiting waiting");

        // One that informs gives way to its own waits: the arc before it is
        // what holds the work after it, answered or not.
        ask(&|s, _| s.set_effect(Effect::Informs));
        assert_eq!(states(), "ready waiting waiting waiting waiting");
        ask(&|s, at| {
            s.add_option(&NewOption {
                label: "One database".into(),
                drops: vec![1, 2, 5, 9],
                ..Default::default()
            })?;
            s.choose(1, at)
        });
        assert_eq!(states(), "ready done waiting waiting waiting");
        ask(&|s, _| s.ask_again());
        let log = |line: &str| log_append(&paths, &repo, line);
        log("2026-11-01T00:00:00Z  aa  arc-start  brief.md");
        attach(&paths, &repo, &id, 1, "aa").unwrap();
        log("2026-11-01T01:00:00Z  aa  302d43b5d1  joined");
        assert_eq!(states(), "joined ready ready ready waiting");

        // One that blocks holds it until it is answered.
        ask(&|s, _| s.set_effect(Effect::Blocks));
        assert_eq!(states(), "joined ready waiting waiting waiting");
        let v = view();
        assert_eq!((v.landed, v.run_landed, v.run_total), (1, 1, 3));
        assert_eq!((v.questions, v.checked, v.items), (1, 0, 1));
        ask(&|s, at| s.choose(1, at));
        assert_eq!(states(), "joined done ready ready waiting");
        let v = view();
        assert_eq!((v.landed, v.questions), (1, 0), "an answer is no landing");

        // The answer suggests only what can still be dropped, and a Keep is
        // remembered.
        assert_eq!(v.entries[1].suggested, [5]);
        ask(&|s, _| s.keep(5));
        assert_eq!(view().entries[1].suggested, Vec::<u32>::new());

        // Asked again after a drop it suggested, what it blocks waits again
        // and what was dropped stays dropped.
        ask(&|s, _| s.ask_again());
        ask(&|s, at| s.choose(1, at));
        assert_eq!(view().entries[1].suggested, [5]);
        drop_item(&paths, &repo, &id, "5").unwrap();
        assert_eq!(view().entries[1].suggested, Vec::<u32>::new());
        ask(&|s, _| s.ask_again());
        assert_eq!(states(), "joined ready waiting waiting dropped");
    }

    #[test]
    fn a_dropped_spike_or_checklist_meets_the_waits_on_it_and_a_dropped_arc_does_not() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "Kinds");
        let (question, list) = (spike(&paths, &repo, None), checklist(&paths, &repo, false));
        let add = |e| add_entry(&paths, &repo, &id, e).unwrap();
        add(work(&question, &[]));
        add(work(&list, &[]));
        add(entry("briefs/a.md", &[]));
        add(entry("briefs/b.md", &[1]));
        add(entry("briefs/c.md", &[2]));
        add(entry("briefs/d.md", &[3]));
        for n in ["1", "2", "3", "1", "2", "3"] {
            drop_item(&paths, &repo, &id, n).unwrap();
        }
        let record = find_cycle(&paths, &id).remove(0).1;
        let v = view_cycle(&paths, &record);
        let states: Vec<&str> = v.entries.iter().map(|e| e.state.as_str()).collect();
        assert_eq!(
            states,
            ["dropped", "dropped", "dropped", "ready", "ready", "waiting"]
        );
        assert_eq!((v.questions, v.checked, v.items), (0, 0, 0));
        assert!(
            record.entries[0].dropped.is_none() && record.entries[1].dropped.is_none(),
            "the drop is on their own records"
        );

        // Read with no records in hand, neither passes for settled.
        let bare = entry_states("", &record);
        assert_eq!(bare[0].1, EntryState::Ready);
        assert_eq!(bare[3].1, EntryState::Waiting);

        // One whose record is gone can still be dropped, on its entry.
        fs::remove_dir_all(crate::spike_record::spike_root(&paths, &repo).join(question.id()))
            .unwrap();
        let state = |n: usize| {
            view_cycle(&paths, &find_cycle(&paths, &id).remove(0).1).entries[n - 1].state
        };
        assert_eq!(state(4), EntryState::Waiting);
        drop_item(&paths, &repo, &id, "1").unwrap();
        assert_eq!(state(1), EntryState::Dropped);
        assert_eq!(state(4), EntryState::Ready);
    }

    #[test]
    fn an_open_question_or_an_unfinished_list_holds_its_cycle_open() {
        use crate::checklist::change_checklist;
        use crate::spike_record::{Effect, NewOption, change_spike};
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "Kinds");
        let (question, list) = (spike(&paths, &repo, None), checklist(&paths, &repo, false));
        change_spike(&paths, question.id(), |s, _| {
            s.add_option(&NewOption {
                label: "One database".into(),
                ..Default::default()
            })?;
            s.set_effect(Effect::Informs)
        })
        .unwrap();
        add_entry(&paths, &repo, &id, work(&question, &[])).unwrap();
        add_entry(&paths, &repo, &id, work(&list, &[])).unwrap();
        let view = || view_cycle(&paths, &find_cycle(&paths, &id).remove(0).1);
        let choose = |at: &str| {
            change_spike(&paths, question.id(), |s, _| s.choose(1, at)).unwrap();
        };

        let why = complete_cycle(&paths, &repo, &id).unwrap_err().to_string();
        assert!(
            why.contains("entry 1 is an open question")
                && why.contains("entry 2 is a checklist with work left"),
            "{why}"
        );
        change_checklist(&paths, list.id(), |l, _| l.check(1, "2026-11-02T00:00:00Z")).unwrap();
        assert!(!view().finished, "informing holds it open too");
        choose("2026-11-01T00:00:00Z");
        let v = view();
        assert!(v.finished && !v.closed, "it waits for the user's move");
        assert_eq!((v.checked, v.items), (1, 1));
        assert!(complete_cycle(&paths, &repo, &id).unwrap().closed);
        assert_eq!(
            view().closed_at.as_deref(),
            Some("2026-11-02T00:00:00Z"),
            "the last item settled after the answer"
        );

        // Asked again, the cycle is open; answered, it waits for a new move.
        change_spike(&paths, question.id(), |s, _| s.ask_again()).unwrap();
        assert!(!view().finished);
        choose("2999-01-01T00:00:00Z");
        let v = view();
        assert!(v.finished && !v.closed);
    }

    #[test]
    fn closing_a_cycle_gives_up_its_open_questions_and_lists() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "Kinds");
        let (question, list) = (spike(&paths, &repo, None), checklist(&paths, &repo, false));
        add_entry(&paths, &repo, &id, work(&question, &[])).unwrap();
        add_entry(&paths, &repo, &id, work(&list, &[1])).unwrap();
        let done = close_cycle(&paths, &repo, &id).unwrap();
        assert_eq!(done.dropped, [DroppedItem::Entry(1), DroppedItem::Entry(2)]);
        assert!(done.closed);
        let given_up = crate::spike_record::spike_here(&paths, &repo, question.id()).unwrap();
        assert!(given_up.dropped.is_some());
        let set_aside = crate::checklist::checklist_here(&paths, &repo, list.id()).unwrap();
        assert!(set_aside.dropped.is_some());
    }

    #[test]
    fn a_wait_from_another_cycle_reads_the_same_rules() {
        use crate::spike_record::{Effect, change_spike};
        let (_t, repo, paths) = scratch();
        let other = repo.parent().unwrap().join("other");
        fs::create_dir_all(&other).unwrap();
        let brief = crate::brief::ensure(&paths, &repo, "briefs/q.md", &By::none()).unwrap();
        let question = spike(&paths, &repo, Some((brief.path, brief.id.clone())));
        let asked = sketched(&paths, &repo, "Asked");
        add_entry(&paths, &repo, &asked, entry("briefs/a.md", &[])).unwrap();
        add_entry(&paths, &repo, &asked, work(&question, &[1])).unwrap();
        // The question came from a sketch of its own.
        let sketch = record_sketch(&paths, &repo, "question");
        assert_eq!(
            add_sketch(&paths, &repo, &asked, &sketch, None).unwrap(),
            "B"
        );
        let mut record = load(&paths, &repo, &asked).unwrap();
        record.entries[1].from = vec!["B".into()];
        save(&mut record).unwrap();

        // One waiting cycle beside it, and one in another checkout.
        let here = sketched(&paths, &repo, "Here");
        let there = sketched(&paths, &other, "There");
        let waits = [
            format!("{asked}/2"),
            format!("brief:{}", brief.id),
            format!("sketch:{sketch}"),
        ];
        for (n, wait) in (1..).zip(&waits) {
            add_entry(&paths, &repo, &here, entry(&format!("briefs/w{n}.md"), &[])).unwrap();
            crate::waits::add_waits(&paths, &repo, &here, n, std::slice::from_ref(wait)).unwrap();
        }
        add_entry(&paths, &other, &there, entry("briefs/z.md", &[])).unwrap();
        crate::waits::add_waits(&paths, &other, &there, 1, &waits[..1]).unwrap();
        let ready = || {
            [&here, &there]
                .iter()
                .flat_map(|id| view_cycle(&paths, &find_cycle(&paths, id).remove(0).1).entries)
                .map(|e| e.state == EntryState::Ready)
                .collect::<Vec<_>>()
        };
        assert_eq!(ready(), [false; 4]);

        // Informing, it gives way to the arc before it.
        change_spike(&paths, question.id(), |s, _| s.set_effect(Effect::Informs)).unwrap();
        assert_eq!(ready(), [false; 4]);
        let log = |line: &str| log_append(&paths, &repo, line);
        log("2026-11-01T00:00:00Z  aa  arc-start  brief.md");
        attach(&paths, &repo, &asked, 1, "aa").unwrap();
        log("2026-11-01T01:00:00Z  aa  302d43b5d1  joined");
        assert_eq!(ready(), [true; 4]);

        // Blocking, it holds each of them until it is settled.
        change_spike(&paths, question.id(), |s, _| s.set_effect(Effect::Blocks)).unwrap();
        assert_eq!(ready(), [false; 4]);
        drop_item(&paths, &repo, &asked, "2").unwrap();
        assert_eq!(ready(), [true; 4]);
    }

    #[test]
    fn waits_that_loop_through_informing_spikes_are_met_by_nothing() {
        use crate::spike_record::{Effect, change_spike};
        let (_t, repo, paths) = scratch();
        let ids = ["One", "Two"].map(|name| {
            let id = sketched(&paths, &repo, name);
            let question = spike(&paths, &repo, None);
            change_spike(&paths, question.id(), |s, _| s.set_effect(Effect::Informs)).unwrap();
            add_entry(&paths, &repo, &id, work(&question, &[])).unwrap();
            id
        });
        for (id, on) in [(&ids[0], &ids[1]), (&ids[1], &ids[0])] {
            crate::waits::add_waits(&paths, &repo, id, 1, &[format!("{on}/1")]).unwrap();
        }
        let v = view_cycle(&paths, &find_cycle(&paths, &ids[0]).remove(0).1);
        assert_eq!(v.entries[0].state, EntryState::Waiting);
    }

    #[test]
    fn a_cycle_with_neither_kind_is_saved_as_it_was() {
        let (_t, repo, paths) = scratch();
        for later_sketch in [false, true] {
            let id = sketched(&paths, &repo, "Older");
            add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap();
            if later_sketch {
                let second = record_sketch(&paths, &repo, "second");
                add_sketch(&paths, &repo, &id, &second, None).unwrap();
            }
            let file = cycle_root(&paths, &repo).join(&id).join(CYCLE_JSON);
            let before = fs::read_to_string(&file).unwrap();
            let record = load(&paths, &repo, &id).unwrap();
            let version = if later_sketch {
                LINEAGE_VERSION
            } else {
                BASE_VERSION
            };
            assert_eq!(record.version, version);
            write_record(&record).unwrap();
            assert_eq!(fs::read_to_string(&file).unwrap(), before);
        }
    }

    #[test]
    fn an_entry_that_is_not_exactly_one_kind_of_work_is_refused() {
        let (temp, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "Refused");
        let question = spike(&paths, &repo, None);
        let refusal = |entry: NewEntry| {
            add_entry(&paths, &repo, &id, entry)
                .unwrap_err()
                .to_string()
        };
        let both = NewEntry {
            brief: "briefs/a.md".into(),
            ..work(&question, &[])
        };
        assert!(refusal(both).contains("not both"));
        assert!(refusal(entry("", &[])).contains("needs a brief"));
        let queued = NewEntry {
            arc_name: Some("aa".into()),
            ..work(&question, &[])
        };
        assert!(refusal(queued).contains("no arc runs on a spike"));
        let unsketched = NewEntry {
            from: Vec::new(),
            ..work(&question, &[])
        };
        assert!(refusal(unsketched).contains("needs the sketch it came from"));
        let standing = checklist(&paths, &repo, true);
        assert!(refusal(work(&standing, &[])).contains("standing list"));

        let other = temp.path().join("other");
        fs::create_dir_all(&other).unwrap();
        let elsewhere = spike(&paths, &other, None);
        assert!(refusal(work(&elsewhere, &[])).contains("not in this checkout's store"));
        let dropped = spike(&paths, &repo, None);
        crate::spike_record::change_spike(&paths, dropped.id(), |s, at| s.give_up(at)).unwrap();
        assert!(refusal(work(&dropped, &[])).contains("was dropped"));

        let record = &find_cycle(&paths, &id)[0].1;
        assert!(record.entries.is_empty());
        assert_eq!(record.version, BASE_VERSION);

        add_entry(&paths, &repo, &id, work(&question, &[])).unwrap();
        let twin = sketched(&paths, &repo, "Twin");
        let err = add_entry(&paths, &repo, &twin, work(&question, &[])).unwrap_err();
        assert!(err.to_string().contains("is already entry 1"), "{err}");
    }

    #[test]
    fn no_arc_runs_on_a_spike_or_a_checklist() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "No arcs");
        add_entry(&paths, &repo, &id, work(&spike(&paths, &repo, None), &[])).unwrap();
        let list = checklist(&paths, &repo, false);
        add_entry(&paths, &repo, &id, work(&list, &[])).unwrap();
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  aa  arc-start  brief.md",
        );
        for (n, kind) in [(1, "a spike"), (2, "a checklist")] {
            let err = attach(&paths, &repo, &id, n, "aa").unwrap_err().to_string();
            assert!(err.contains(kind), "{err}");
            let err = take_stub(&paths, &repo, &id, n, "s1").unwrap_err();
            assert!(err.to_string().contains(kind), "{err}");
        }

        // A brief a spike was written up in is that spike's, not an arc's.
        let brief = crate::brief::ensure(&paths, &repo, "briefs/q.md", &By::none()).unwrap();
        let copy = format!("<!-- tug-brief: {} -->\n# Q\n", brief.id);
        spike(&paths, &repo, Some((brief.path, brief.id)));
        door_copy(&repo, "briefs/q.md", "# Q\n", "cc", &copy);
        let err = door_refusal(&paths, &repo, "cc");
        assert!(err.contains("a question is answered"), "{err}");
        let queue = QueueArc {
            brief: "briefs/q.md",
            arc: "bb",
            cycle: Some(&id),
            after: None,
            waits: Vec::new(),
            from: vec!["A".into()],
            label: None,
            by: &By::none(),
        };
        let err = queue_arc(&paths, &repo, queue).unwrap_err().to_string();
        assert!(err.contains("a question is answered"), "{err}");
        let place = PlaceArc {
            arc: "aa",
            brief: "briefs/q.md",
            sketch: None,
            name: None,
            by: &By::none(),
        };
        let err = place_arc(&paths, &repo, place).unwrap_err().to_string();
        assert!(err.contains("a question is answered"), "{err}");
        assert_eq!(find_cycle(&paths, &id)[0].1.entries.len(), 2);
    }

    #[test]
    fn check_names_a_spike_or_checklist_entry_that_breaks_the_chain() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "Broken");
        let question = spike(&paths, &repo, None);
        add_entry(&paths, &repo, &id, work(&question, &[])).unwrap();
        let mut record = find_cycle(&paths, &id).remove(0).1;
        let broken = |n: u32, work: EntryWork| CycleEntry {
            n,
            from: vec!["A".into()],
            work: Some(work),
            ..CycleEntry::default()
        };
        let gone = EntryWork::Checklist {
            id: "00ff00ff".into(),
        };
        let standing = checklist(&paths, &repo, true);
        record.entries.push(broken(2, question.clone()));
        record.entries.push(broken(3, gone));
        record.entries.push(broken(4, standing.clone()));
        record.entries.push(CycleEntry {
            brief: "briefs/a.md".into(),
            arc_name: Some("aa".into()),
            ..broken(
                5,
                EntryWork::Spike {
                    id: "0badc0de".into(),
                },
            )
        });
        write_record(&record).unwrap();
        let breaks = check_cycles(&paths);
        assert_eq!(breaks.len(), 1);
        assert_eq!(
            breaks[0].problems,
            [
                "entry 5 is a spike and has a brief".to_string(),
                "entry 5 is a spike and has an arc".to_string(),
                "entry 3 is checklist 00ff00ff, which is not in the checklist store".to_string(),
                format!(
                    "entry 4 is checklist {}, a standing list, which goes on no cycle",
                    standing.id()
                ),
                "entry 5 is spike 0badc0de, which is not in the spike store".to_string(),
                format!(
                    "spike {} is more than one entry: {id} entry 1, {id} entry 2",
                    question.id()
                ),
            ]
        );
    }

    #[test]
    fn chain_breaks_reads_one_record_alone() {
        let mut record = of(vec![linked(1, &[], None)]);
        assert_eq!(chain_breaks(&record), vec!["entry 1 names no sketch"]);
        record.sketches.push(CycleSketch {
            extra: Extra::new(),
            letter: "A".into(),
            id: "0000aaaa".into(),
            brief: None,
            brief_id: None,
            added: String::new(),
            dropped: None,
            follows: None,
            proposal: None,
            confirmed: None,
        });
        record.entries[0].from = vec!["A".into()];
        assert!(chain_breaks(&record).is_empty());
        record.entries[0].brief = " ".into();
        assert_eq!(chain_breaks(&record), vec!["entry 1 has no brief"]);
    }

    #[test]
    fn check_lists_a_live_arc_no_entry_carries_and_only_that() {
        let (_t, repo, paths) = scratch();
        assert!(
            unattached_arcs(&paths).is_empty(),
            "no cycles, nothing read"
        );
        let id = sketched(&paths, &repo, "Gap");
        add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap();
        // The fixture's sketch was recorded by an arc of its own; end it, so
        // the log's arcs are the ones below.
        let sketch_arc = format!("2026-11-01T00:00:00Z  sketch-{id}  discarded  by hand");
        log_append(&paths, &repo, &sketch_arc);
        for line in [
            "2026-11-01T00:00:00Z  attached  arc-start  briefs/a.md",
            "2026-11-01T00:01:00Z  loose  arc-start  briefs/b.md",
            "2026-11-01T00:02:00Z  landed  arc-start  briefs/c.md",
            "2026-11-01T00:03:00Z  landed  abc1234  joined",
        ] {
            log_append(&paths, &repo, line);
        }
        attach(&paths, &repo, &id, 1, "attached").unwrap();

        let found = unattached_arcs(&paths);
        assert_eq!(found.len(), 1, "{found:?}");
        assert_eq!(found[0].arc, "loose");
        assert_eq!(found[0].created.as_deref(), Some("2026-11-01T00:01:00Z"));
        let record = find_cycle(&paths, &id).remove(0).1;
        assert_eq!(found[0].project_dir, record.project_dir);

        // A reused name whose open generation is not the one an entry links
        // is on no cycle, though an older generation of it was.
        log_append(
            &paths,
            &repo,
            "2026-11-02T00:00:00Z  attached  discarded  by hand",
        );
        log_append(
            &paths,
            &repo,
            "2026-11-02T00:01:00Z  attached  arc-start  briefs/a.md",
        );
        let names: Vec<String> = unattached_arcs(&paths).into_iter().map(|u| u.arc).collect();
        assert_eq!(names, vec!["attached", "loose"]);
    }

    #[test]
    fn find_by_sketch_reads_the_record_not_the_session() {
        let (_t, repo, paths) = scratch();
        let one = create_cycle(&paths, &repo, "one", Some("sess-1")).unwrap();
        create_cycle(&paths, &repo, "two", Some("sess-2")).unwrap();
        let a = record_sketch(&paths, &repo, "first");
        let b = record_sketch(&paths, &repo, "second");
        add_sketch(&paths, &repo, &one.id, &a, None).unwrap();
        add_sketch(&paths, &repo, &one.id, &b, None).unwrap();
        let found = find_by_sketch(&paths, &repo, &b).unwrap();
        assert_eq!(found.id, one.id);
        assert_eq!(found.letter.as_deref(), Some("B"));
        assert_eq!(found.n, None);
        assert!(find_by_sketch(&paths, &repo, "0000cccc").is_none());
        assert!(find_by_sketch(&paths, &repo, " ").is_none());
    }

    /// Every reader answers the same over the arc log split by name as over
    /// its whole text: each generation of a reused name, a join's sha, a
    /// stray discard after a join, an undo and a redo of each ending, the
    /// historical `released` spelling and a first line that is not
    /// `arc-start`, a name the log never mentions, and a link to an arc in
    /// another checkout's log.
    #[test]
    fn the_indexed_log_reads_as_the_whole_text_does() {
        use crate::log::{arc_generations, generation_sketch_id};
        let own = "\
2026-11-01T00:00:00Z  alpha  arc-start  briefs/alpha.md
2026-11-01T00:00:10Z  beta  created  briefs/beta.md
2026-11-01T00:01:00Z  alpha  arc-stage  devise s-alpha-1 opus
2026-11-01T00:02:00Z  gamma  arc-start  briefs/gamma.md
2026-11-01T00:03:00Z  alpha  arc-sketch  3f9a1c2e
2026-11-01T00:04:00Z  alpha  302d43b5d1  joined
2026-11-01T00:05:00Z  beta  released
2026-11-01T00:06:00Z  alpha  undone  reversed join 302d43b5d1
2026-11-01T00:07:00Z  gamma  arc-stage  implement s-gamma-1 -
2026-11-01T00:08:00Z  alpha  redone  re-applied join 302d43b5d1
2026-11-01T00:09:00Z  alpha  discarded
2026-11-02T00:00:00Z  alpha  arc-start  briefs/alpha.md
2026-11-02T00:01:00Z  alpha  arc-stage  review s-alpha-2 sonnet
2026-11-02T00:02:00Z  alpha  discarded
2026-11-02T00:03:00Z  alpha  undone  reversed discard
2026-11-02T00:04:00Z  delta  arc-start  briefs/delta.md
2026-11-02T00:05:00Z  alpha  redone  re-applied discard
2026-11-02T00:06:00Z  delta  9ac1e0f2aa  joined via card
2026-11-03T00:00:00Z  alpha  arc-start  briefs/alpha.md
2026-11-03T00:00:30Z  alpha  arc-stage  implement s-alpha-3 opus
";
        let foreign = "\
2026-11-01T00:00:00Z  epsilon  arc-start  briefs/eps.md
2026-11-01T00:00:05Z  other  arc-start  x.md
2026-11-01T00:01:00Z  epsilon  arc-stage  audit s-eps opus
2026-11-01T00:02:00Z  epsilon  02e09cd  joined
";
        let index = ArcLogIndex::new(own);
        let link = |name: &str, created: Option<&str>| CycleArc {
            name: name.into(),
            created: created.map(str::to_owned),
            ..Default::default()
        };
        let links = [
            link("alpha", Some("2026-11-01T00:00:00Z")),
            link("alpha", Some("2026-11-02T00:00:00Z")),
            link("alpha", Some("2026-11-03T00:00:00Z")),
            link("alpha", Some("2026-10-01T00:00:00Z")),
            link("alpha", None),
            link("beta", Some("2026-11-01T00:00:10Z")),
            link("gamma", Some("2026-11-01T00:02:00Z")),
            link("delta", Some("2026-11-02T00:04:00Z")),
            link("zeta", Some("2026-11-01T00:00:00Z")),
        ];
        for l in &links {
            let at = format!("{} {:?}", l.name, l.created);
            assert_eq!(link_status(own, l), link_status(&index, l), "{at}");
            assert_eq!(link_ending(own, l), link_ending(&index, l), "{at}");
            assert_eq!(
                link_join_commit(own, l),
                link_join_commit(&index, l),
                "{at}"
            );
            let (whole, split) = (link_log(own, l), link_log(&index, l));
            assert_eq!(
                generation_started_at(whole, &l.name),
                generation_started_at(split, &l.name),
                "{at}"
            );
            assert_eq!(
                read_arc_in(whole, &l.name),
                read_arc_in(split, &l.name),
                "{at}"
            );
            assert_eq!(
                arc_generations(whole, &l.name),
                arc_generations(split, &l.name)
            );
            assert_eq!(
                generation_sketch_id(whole, &l.name),
                generation_sketch_id(split, &l.name)
            );
        }
        // The log exercises what it claims to.
        let status = |l: &CycleArc| link_status(&index, l);
        assert_eq!(
            status(&links[0]),
            LinkStatus::Joined,
            "a join stands a stray discard"
        );
        assert_eq!(link_join_commit(&index, &links[0]), Some("302d43b5d1"));
        assert_eq!(status(&links[1]), LinkStatus::Discarded, "redone discard");
        assert_eq!(status(&links[2]), LinkStatus::Open);
        assert_eq!(status(&links[3]), LinkStatus::NotStarted);
        assert_eq!(status(&links[5]), LinkStatus::Discarded, "released");
        assert_eq!(status(&links[6]), LinkStatus::Open);
        assert_eq!(link_join_commit(&index, &links[7]), Some("9ac1e0f2aa"));
        assert_eq!(status(&links[8]), LinkStatus::NotStarted);
        assert_eq!(
            read_arc_in(index.lines_of("alpha"), "alpha")
                .unwrap()
                .stages
                .len(),
            1
        );

        // A link elsewhere reads that checkout's log, split, as the link read
        // the whole of it when it carried the text.
        let elsewhere = CycleArc {
            project: Some("/elsewhere".into()),
            log: crate::sketch::ElsewhereLog(Some(std::sync::Arc::new(ArcLogIndex::new(foreign)))),
            ..link("epsilon", Some("2026-11-01T00:00:00Z"))
        };
        let at_home = link("epsilon", Some("2026-11-01T00:00:00Z"));
        assert_eq!(link_status(own, &elsewhere), link_status(foreign, &at_home));
        assert_eq!(link_status(&index, &elsewhere), LinkStatus::Joined);
        assert_eq!(link_join_commit(&index, &elsewhere), Some("02e09cd"));
        assert_eq!(
            link_ending(&index, &elsewhere),
            link_ending(foreign, &at_home)
        );
        assert_eq!(
            read_arc_in(link_log(&index, &elsewhere), "epsilon"),
            read_arc_in(foreign, "epsilon")
        );

        // A whole cycle reads the same, view for view.
        let mut entries: Vec<CycleEntry> = links
            .iter()
            .chain([&elsewhere])
            .enumerate()
            .map(|(i, l)| CycleEntry {
                arc: Some(l.clone()),
                ..linked(i as u32 + 1, &[], None)
            })
            .collect();
        entries.push(linked(20, &[1, 8], None));
        let record = of(entries);
        let outside = Outside::default();
        assert_eq!(
            entry_states_with(own, &record, &outside),
            entry_states_with(&index, &record, &outside)
        );
        assert_eq!(
            cycle_closed_at(own, &record, true, &outside),
            cycle_closed_at(&index, &record, true, &outside)
        );
        assert_eq!(
            view_cycle_with(own, &record, &outside),
            view_cycle_with(&index, &record, &outside)
        );
        assert_eq!(view_cycle_in(own, &record), view_cycle_in(&index, &record));
    }

    fn linked(n: u32, waits: &[u32], arc: Option<(&str, &str)>) -> CycleEntry {
        CycleEntry {
            n,
            brief: format!("briefs/{n}.md"),
            brief_id: format!("0000{n:04x}"),
            arc: arc.map(|(name, created)| CycleArc {
                name: name.into(),
                created: Some(created.into()),
                ..Default::default()
            }),
            waits: waits.to_vec(),
            ..CycleEntry::default()
        }
    }

    fn of(entries: Vec<CycleEntry>) -> CycleRecord {
        CycleRecord {
            version: BASE_VERSION,
            extra: Extra::new(),
            id: "00000001".into(),
            name: "C".into(),
            created: String::new(),
            updated: String::new(),
            project_dir: String::new(),
            created_by: None,
            emblem: None,
            tint: None,
            entries,
            sketches: Vec::new(),
            next_n: 0,
            acts: Vec::new(),
            stale: None,
            pins: Vec::new(),
            taken_off: Vec::new(),
            moved_to: None,
            shelved: None,
            completed: None,
            completion_rule: true,
            last_run: None,
            dir: PathBuf::new(),
        }
    }

    const T0: &str = "2026-11-01T00:00:00Z";
    const T2: &str = "2026-11-02T00:00:00Z";

    #[test]
    fn states_follow_joined_open_and_unstarted_arcs() {
        let log = "\
2026-11-01T00:00:00Z  a  arc-start  brief.md
2026-11-01T00:00:00Z  b  arc-start  brief.md
2026-11-01T00:00:00Z  c  arc-start  brief.md
2026-11-01T01:00:00Z  a  302d43b5d1  joined via card
2026-11-01T01:00:00Z  c  discarded
";
        let record = of(vec![
            linked(1, &[], Some(("a", T0))),
            linked(2, &[1], Some(("b", T0))),
            linked(3, &[1], Some(("c", T0))),
            linked(4, &[1], None),
            linked(5, &[1, 2], None),
            linked(6, &[], Some(("never", T0))),
        ]);
        assert_eq!(
            entry_states(log, &record),
            vec![
                (1, EntryState::Joined),
                (2, EntryState::Running),
                (3, EntryState::Dropped),
                (4, EntryState::Ready),
                (5, EntryState::Waiting),
                (6, EntryState::Ready),
            ],
            "a discarded arc reads as dropped, a never-logged one as not started"
        );
    }

    /// One entry on brief `0000b00f`, queued under `name` and, when `arc`
    /// is given, linked to that arc's generation started at `T0`.
    fn on_brief(n: u32, name: Option<&str>, arc: Option<&str>) -> CycleEntry {
        CycleEntry {
            n,
            brief: "briefs/held.md".into(),
            brief_id: "0000b00f".into(),
            arc_name: name.map(Into::into),
            arc: arc.map(|a| CycleArc {
                name: a.into(),
                created: Some(T0.into()),
                ..Default::default()
            }),
            ..CycleEntry::default()
        }
    }

    fn holder_of(log: &str, entries: Vec<CycleEntry>, arc: &str) -> Option<BriefHolder> {
        brief_holder(
            log,
            &[of(entries)],
            Some("0000b00f"),
            "briefs/held.md",
            arc,
            &|_, _, _| false,
        )
    }

    #[test]
    fn a_brief_is_held_by_the_arc_queued_or_carried_on_it() {
        let open = "2026-11-01T00:00:00Z  alpha  arc-start  brief.md\n";
        let joined = format!("{open}2026-11-01T01:00:00Z  alpha  302d43b5d1  joined via card\n");
        let discarded = format!("{open}2026-11-01T01:00:00Z  alpha  discarded\n");

        let queued = holder_of("", vec![on_brief(1, Some("alpha"), None)], "beta").unwrap();
        assert_eq!(
            queued,
            BriefHolder {
                cycle: "00000001".into(),
                n: 1,
                arc: "alpha".into(),
                opened: false,
            },
            "an entry queued under another name holds the brief"
        );
        assert_eq!(
            holder_of("", vec![on_brief(1, Some("alpha"), None)], "alpha"),
            None,
            "an entry queued for the arc never refuses it"
        );

        let carried = vec![on_brief(1, Some("alpha"), Some("alpha"))];
        let running = holder_of(open, carried.clone(), "beta").unwrap();
        assert_eq!((running.arc.as_str(), running.opened), ("alpha", true));
        assert!(holder_of(&joined, carried.clone(), "beta").unwrap().opened);
        assert_eq!(
            holder_of(&joined, carried.clone(), "alpha").map(|h| h.arc),
            Some("alpha".into()),
            "a joined arc holds its brief against a new generation of its own name"
        );
        assert_eq!(
            holder_of(open, carried.clone(), "alpha").map(|h| h.arc),
            Some("alpha".into()),
            "a carried entry is never exempted by name"
        );
        assert_eq!(holder_of(&discarded, carried.clone(), "beta"), None);
        assert_eq!(
            holder_of(&discarded, carried, "alpha"),
            None,
            "a discarded arc frees its brief, its own name included"
        );

        let mut dropped = on_brief(1, Some("alpha"), None);
        dropped.dropped = Some(T2.into());
        assert_eq!(
            holder_of("", vec![dropped], "beta"),
            None,
            "dropped by hand"
        );
        assert_eq!(
            holder_of("", vec![on_brief(1, None, None)], "beta"),
            None,
            "a free entry holds nothing"
        );

        let mut listed = on_brief(1, Some("alpha-v1"), None);
        listed.listed_as = Some("alpha".into());
        assert_eq!(
            holder_of("", vec![listed], "alpha"),
            None,
            "listed as the arc"
        );

        assert_eq!(
            holder_of(
                "",
                vec![
                    on_brief(1, Some("alpha"), None),
                    on_brief(2, Some("gamma"), None)
                ],
                "alpha"
            )
            .map(|h| h.arc),
            Some("gamma".into()),
            "the arc's own entry does not hide another arc's"
        );
    }

    #[test]
    fn a_released_entry_holds_nothing_and_an_unstamped_entry_matches_by_path() {
        let entries = vec![on_brief(1, Some("alpha"), None)];
        let released = |_: &CycleRecord, e: &CycleEntry, _: EntryState| e.n == 1;
        assert_eq!(
            brief_holder(
                "",
                &[of(entries)],
                Some("0000b00f"),
                "briefs/held.md",
                "beta",
                &released
            ),
            None
        );

        let mut old = on_brief(1, Some("alpha"), None);
        old.brief_id = String::new();
        let found = |id: Option<&str>, path: &str| {
            brief_holder(
                "",
                &[of(vec![old.clone()])],
                id,
                path,
                "beta",
                &|_, _, _| false,
            )
        };
        assert_eq!(
            found(Some("0000b00f"), "./briefs/held.md").map(|h| h.n),
            Some(1)
        );
        assert_eq!(found(None, "briefs/held.md").map(|h| h.n), Some(1));
        assert_eq!(found(Some("0000b00f"), "briefs/other.md"), None);

        let stamped = on_brief(1, Some("alpha"), None);
        assert_eq!(
            brief_holder(
                "",
                &[of(vec![stamped])],
                Some("0000cafe"),
                "briefs/held.md",
                "beta",
                &|_, _, _| false
            ),
            None,
            "an entry with an id is compared by id, never by path"
        );
    }

    #[test]
    fn a_reused_name_answers_only_for_its_own_generation() {
        let log = "\
2026-11-01T00:00:00Z  a  arc-start  brief.md
2026-11-01T01:00:00Z  a  discarded
2026-11-01T01:00:01Z  a  note  a late note for the ended generation
2026-11-02T00:00:00Z  a  arc-start  brief.md
2026-11-02T01:00:00Z  a  9ac1e0f2aa  joined
";
        let old = CycleArc {
            name: "a".into(),
            created: Some(T0.into()),
            ..Default::default()
        };
        let new = CycleArc {
            name: "a".into(),
            created: Some(T2.into()),
            ..Default::default()
        };
        assert_eq!(link_status(log, &old), LinkStatus::Discarded);
        assert_eq!(link_status(log, &new), LinkStatus::Joined);
        let stale = CycleArc {
            name: "a".into(),
            created: Some("2026-10-01T00:00:00Z".into()),
            ..Default::default()
        };
        assert_eq!(link_status(log, &stale), LinkStatus::NotStarted);
        let unstamped = CycleArc {
            name: "a".into(),
            created: None,
            ..Default::default()
        };
        assert_eq!(link_status(log, &unstamped), LinkStatus::NotStarted);

        let open_again = format!("{log}2026-11-03T00:00:00Z  a  arc-start  brief.md\n");
        assert_eq!(link_status(&open_again, &new), LinkStatus::Joined);
        let newest = CycleArc {
            name: "a".into(),
            created: Some("2026-11-03T00:00:00Z".into()),
            ..Default::default()
        };
        assert_eq!(link_status(&open_again, &newest), LinkStatus::Open);
    }

    #[test]
    fn an_undone_ending_reopens_the_arc_and_a_redo_restores_it() {
        let link = CycleArc {
            name: "a".into(),
            created: Some(T0.into()),
            ..Default::default()
        };
        // Undoing a join rebuilds the arc's branch and worktree, so the work
        // is off the base and the arc is live again.
        let joined = "\
2026-11-01T00:00:00Z  a  arc-start  brief.md
2026-11-01T01:00:00Z  a  302d43b5d1  joined
2026-11-01T02:00:00Z  a  undone  reversed join (operation 4)
";
        assert_eq!(link_status(joined, &link), LinkStatus::Open);
        let rejoined =
            format!("{joined}2026-11-01T03:00:00Z  a  redone  re-applied join (operation 4)\n");
        assert_eq!(link_status(&rejoined, &link), LinkStatus::Joined);

        let discarded = "\
2026-11-01T00:00:00Z  a  arc-start  brief.md
2026-11-01T01:00:00Z  a  discarded
2026-11-01T02:00:00Z  a  undone  reversed discard (operation 5)
";
        assert_eq!(link_status(discarded, &link), LinkStatus::Open);
        let rediscarded = format!(
            "{discarded}2026-11-01T03:00:00Z  a  redone  re-applied discard (operation 5)\n"
        );
        assert_eq!(link_status(&rediscarded, &link), LinkStatus::Discarded);

        // An undo of anything else leaves the ending as it was.
        let replayed = "\
2026-11-01T00:00:00Z  a  arc-start  brief.md
2026-11-01T01:00:00Z  a  302d43b5d1  joined
2026-11-01T02:00:00Z  a  undone  reversed replay (operation 3)
";
        assert_eq!(link_status(replayed, &link), LinkStatus::Joined);
    }

    #[test]
    fn a_joined_link_names_its_commit_and_a_redo_restores_it() {
        let link = CycleArc {
            name: "a".into(),
            created: Some(T0.into()),
            ..Default::default()
        };
        let opened = format!("{T0}  a  arc-start  briefs/a.md\n");
        assert_eq!(
            link_join_commit(&opened, &link),
            None,
            "an open arc has no commit"
        );
        let joined = format!("{opened}2026-11-01T01:00:00Z  a  02e09cd  joined via card\n");
        assert_eq!(link_join_commit(&joined, &link), Some("02e09cd"));
        let undone =
            format!("{joined}2026-11-01T02:00:00Z  a  undone  reversed join (operation 3)\n");
        assert_eq!(
            link_join_commit(&undone, &link),
            None,
            "an undone join names nothing"
        );
        let redone =
            format!("{undone}2026-11-01T03:00:00Z  a  redone  re-applied join (operation 3)\n");
        assert_eq!(link_join_commit(&redone, &link), Some("02e09cd"));
        let discarded = format!("{opened}2026-11-01T01:00:00Z  a  discarded  via card\n");
        assert_eq!(link_join_commit(&discarded, &link), None);

        // A link to an arc in another project reads that project's log,
        // never the one it is handed.
        let elsewhere = CycleArc {
            project: Some("/elsewhere".into()),
            log: crate::sketch::ElsewhereLog(Some(std::sync::Arc::new(ArcLogIndex::new(&joined)))),
            ..link.clone()
        };
        assert_eq!(link_join_commit("", &elsewhere), Some("02e09cd"));
        assert_eq!(link_status(&opened, &elsewhere), LinkStatus::Joined);
    }

    #[test]
    fn a_join_stands_against_a_later_discard_in_its_generation() {
        // The Liven arc log: a stage seated 300 ms after the join, and the
        // user discarding what it left ten minutes later. The work is on the
        // base, so the entry is joined and the cycle has landed it.
        let start = "2026-12-03T16:05:19.189Z";
        let log = format!(
            "{start}  liven-script-refinements  arc-start  brief.md\n\
2026-12-03T17:17:48.503Z  liven-script-refinements  559bc7e7  joined via card
2026-12-03T17:17:48.809Z  liven-script-refinements  created
2026-12-03T17:17:48.907Z  liven-script-refinements  arc-owner  release-main
2026-12-03T17:17:48.907Z  liven-script-refinements  arc-dispatch  audit
2026-12-03T17:17:49.157Z  liven-script-refinements  arc-stage  audit 1ac2c4c9-419a-4779-bddd-c6178be877c5 opus
2026-12-03T17:28:26.697Z  liven-script-refinements  discarded  via card
"
        );
        let link = CycleArc {
            name: "liven-script-refinements".into(),
            created: Some(start.into()),
            ..Default::default()
        };
        assert_eq!(link_status(&log, &link), LinkStatus::Joined);
        assert_eq!(link_ending(&log, &link).1, Some("2026-12-03T17:17:48.503Z"));
        assert_eq!(
            link_join_commit(&log, &link),
            Some("559bc7e7"),
            "the discard after the join leaves the join's commit"
        );
        let one = of(vec![linked(
            1,
            &[],
            Some(("liven-script-refinements", start)),
        )]);
        assert_eq!(entry_states(&log, &one), vec![(1, EntryState::Joined)]);
        let view = view_cycle_in(&log, &one);
        assert_eq!(view.landed, 1);
        assert!(view.finished);

        // The historical spelling of a discard is held to the same rule.
        let released = log.replace("discarded  via card", "released");
        assert_eq!(link_status(&released, &link), LinkStatus::Joined);

        // An undo that reverses the join clears it, and a discard after that
        // drops the entry as it always did.
        let undone = "\
2026-11-01T00:00:00Z  a  arc-start  brief.md
2026-11-01T01:00:00Z  a  302d43b5d1  joined
2026-11-01T02:00:00Z  a  undone  reversed join (operation 4)
2026-11-01T03:00:00Z  a  discarded
";
        let a = CycleArc {
            name: "a".into(),
            created: Some(T0.into()),
            ..Default::default()
        };
        assert_eq!(link_status(undone, &a), LinkStatus::Discarded);
        let one_a = of(vec![linked(1, &[], Some(("a", T0)))]);
        assert_eq!(entry_states(undone, &one_a), vec![(1, EntryState::Dropped)]);
    }

    #[test]
    fn a_wait_on_a_running_or_waiting_entry_keeps_waiting() {
        let log = "2026-11-01T00:00:00Z  a  arc-start  brief.md\n";
        let record = of(vec![
            linked(1, &[], Some(("a", T0))),
            linked(2, &[], None),
            linked(3, &[1], None),
            linked(4, &[3], None),
        ]);
        assert_eq!(
            entry_states(log, &record),
            vec![
                (1, EntryState::Running),
                (2, EntryState::Ready),
                (3, EntryState::Waiting),
                (4, EntryState::Waiting),
            ]
        );
    }

    fn sketch(letter: &str, dropped: bool) -> CycleSketch {
        CycleSketch {
            extra: Extra::new(),
            letter: letter.into(),
            id: "0000aaaa".into(),
            brief: None,
            brief_id: None,
            added: String::new(),
            dropped: dropped.then(|| T0.to_string()),
            follows: None,
            proposal: None,
            confirmed: None,
        }
    }

    #[test]
    fn a_cycle_finishes_when_every_entry_is_settled_and_reopens_with_work() {
        let closed = |log: &str, record: &CycleRecord| view_cycle_in(log, record).finished;
        let start = "2026-11-01T00:00:00Z  a  arc-start  brief.md\n";
        let joined = format!("{start}2026-11-01T01:00:00Z  a  302d43b5d1  joined\n");
        let undone =
            format!("{joined}2026-11-01T02:00:00Z  a  undone  reversed join (operation 4)\n");
        let redone =
            format!("{undone}2026-11-01T03:00:00Z  a  redone  re-applied join (operation 4)\n");

        // No entries yet: open, or it would close before its first entry.
        assert!(!closed(&joined, &of(Vec::new())));

        // A cycle of one follows its arc: open while it runs, closed when it
        // joins, open again when the join is undone.
        let one = of(vec![linked(1, &[], Some(("a", T0)))]);
        assert!(!closed(start, &one));
        assert!(closed(&joined, &one));
        assert!(!closed(&undone, &one));
        assert!(closed(&redone, &one));

        // The rule counts entries, not arcs: one landed and the next not
        // started has no open arc and stays open.
        let mut two = of(vec![linked(1, &[], Some(("a", T0))), linked(2, &[1], None)]);
        assert!(!closed(&joined, &two));
        // Dropped by hand, the second is settled, and is not landed.
        two.entries[1].dropped = Some(T0.into());
        let view = view_cycle_in(&joined, &two);
        assert_eq!(view.entries[1].state, EntryState::Dropped);
        assert!(view.finished);
        assert_eq!(view.landed, 1);
        let json = serde_json::to_value(&view).unwrap();
        assert_eq!(json["finished"], true);
        assert_eq!(json["entries"][1]["state"], "dropped");
        assert!(json["entries"][0].get("dropped").is_none());

        // A discarded arc settles its entry, and undoing the discard runs it.
        let discarded = format!("{start}2026-11-01T01:00:00Z  a  discarded\n");
        assert_eq!(
            entry_states(&discarded, &one),
            vec![(1, EntryState::Dropped)]
        );
        assert!(closed(&discarded, &one));
        let revived =
            format!("{discarded}2026-11-01T02:00:00Z  a  undone  reversed discard (operation 5)\n");
        assert_eq!(entry_states(&revived, &one), vec![(1, EntryState::Running)]);
        assert!(!closed(&revived, &one));

        // A wait on a dropped entry is not satisfied, so the waiter holds the
        // cycle open until it is settled too.
        let waiting = of(vec![linked(1, &[], Some(("a", T0))), linked(2, &[1], None)]);
        assert_eq!(
            entry_states(&discarded, &waiting),
            vec![(1, EntryState::Dropped), (2, EntryState::Waiting)]
        );
        assert!(!closed(&discarded, &waiting));

        // An open arc outranks a mark left on its entry.
        let mut marked = one.clone();
        marked.entries[0].dropped = Some(T0.into());
        assert_eq!(entry_states(start, &marked), vec![(1, EntryState::Running)]);
    }

    #[test]
    fn a_finished_cycle_finished_at_its_latest_settle() {
        let closed_at = |log: &str, record: &CycleRecord| {
            let finished = view_cycle_in(log, record).finished;
            cycle_finished_at(log, record, finished, &Outside::default())
        };
        let log = "\
2026-11-01T00:00:00Z  a  arc-start  brief.md
2026-11-01T00:00:00Z  b  arc-start  brief.md
2026-11-01T01:00:00Z  a  302d43b5d1  joined
2026-11-01T05:00:00Z  b  9ac1e0f2aa  joined
";
        // Open: no close time, whatever has settled.
        let open = of(vec![linked(1, &[], Some(("a", T0))), linked(2, &[1], None)]);
        assert_eq!(closed_at(log, &open), None);
        let json = serde_json::to_value(view_cycle_in(log, &open)).unwrap();
        assert!(json.get("closed_at").is_none());

        // The last settle a join: the later join's line.
        let joins = of(vec![
            linked(1, &[], Some(("a", T0))),
            linked(2, &[], Some(("b", T0))),
        ]);
        assert_eq!(
            closed_at(log, &joins).as_deref(),
            Some("2026-11-01T05:00:00Z")
        );

        // The last settle a drop by hand: the drop's own time.
        let mut dropped = open.clone();
        dropped.entries[1].dropped = Some(T2.into());
        assert_eq!(closed_at(log, &dropped).as_deref(), Some(T2));

        // A dropped sketch that was the last thing pending closes it then.
        let mut sketched = joins.clone();
        let mut late = sketch("A", true);
        late.dropped = Some("2026-11-03T00:00:00Z".into());
        sketched.sketches = vec![late];
        assert_eq!(
            closed_at(log, &sketched).as_deref(),
            Some("2026-11-03T00:00:00Z")
        );

        // A discard settles at its line, and a redone join at the redo.
        let more = format!(
            "{log}2026-11-06T00:00:00Z  b  undone  reversed join (operation 4)\n\
             2026-11-07T00:00:00Z  b  redone  re-applied join (operation 4)\n"
        );
        assert_eq!(
            closed_at(&more, &joins).as_deref(),
            Some("2026-11-07T00:00:00Z")
        );
        let discarded = "\
2026-11-01T00:00:00Z  a  arc-start  brief.md
2026-11-04T00:00:00Z  a  discarded
";
        let one = of(vec![linked(1, &[], Some(("a", T0)))]);
        assert_eq!(
            closed_at(discarded, &one).as_deref(),
            Some("2026-11-04T00:00:00Z")
        );
    }

    #[test]
    fn a_pending_sketch_holds_a_cycle_open() {
        let joined = "\
2026-11-01T00:00:00Z  a  arc-start  brief.md
2026-11-01T01:00:00Z  a  302d43b5d1  joined
";
        let mut record = of(vec![linked(1, &[], Some(("a", T0)))]);
        record.sketches = vec![sketch("A", false)];
        assert_eq!(pending_sketches(&record), vec!["A"]);
        assert!(
            !view_cycle_in(joined, &record).finished,
            "nothing came from A"
        );

        record.entries[0].from = vec!["A".into()];
        assert!(pending_sketches(&record).is_empty());
        assert!(view_cycle_in(joined, &record).finished);

        record.sketches.push(sketch("B", false));
        assert!(!view_cycle_in(joined, &record).finished);
        record.sketches[1] = sketch("B", true);
        assert!(
            view_cycle_in(joined, &record).finished,
            "a dropped sketch is not pending"
        );
    }

    #[test]
    fn a_finished_cycle_closes_only_once_it_is_moved_to_completed() {
        let log = "\
2026-11-01T00:00:00Z  a  arc-start  brief.md
2026-11-01T01:00:00Z  a  302d43b5d1  joined
";
        let mut one = of(vec![linked(1, &[], Some(("a", T0)))]);
        let v = view_cycle_in(log, &one);
        assert!(v.finished && !v.closed, "finished but unmarked: open");
        assert_eq!(v.closed_at, None);

        // Moved in the second it finished, in the records' own spelling of
        // the time: the mark is no older than the finish, so it counts.
        one.completed = Some("2026-11-01T01:00:00.000Z".into());
        let v = view_cycle_in(log, &one);
        assert!(v.finished && v.closed, "marked: closed");
        assert_eq!(
            v.closed_at.as_deref(),
            Some("2026-11-01T01:00:00Z"),
            "filed at its finish, not at the move"
        );
        let json = serde_json::to_value(&v).unwrap();
        assert_eq!(json["completed"], "2026-11-01T01:00:00.000Z");
        assert_eq!(json["finished"], true);

        // Work added after the move holds it open, and when that work lands
        // the cycle has finished again after the mark: the stale mark counts
        // for nothing, and the cycle waits for the user again.
        let mut more = one.clone();
        more.entries.push(linked(2, &[], Some(("b", T2))));
        let started = format!("{log}2026-11-02T00:00:00Z  b  arc-start  brief.md\n");
        let v = view_cycle_in(&started, &more);
        assert!(!v.finished && !v.closed);
        let landed = format!("{started}2026-11-02T01:00:00Z  b  9ac1e0f2aa  joined\n");
        let v = view_cycle_in(&landed, &more);
        assert!(v.finished && !v.closed, "a stale mark is open");
        more.completed = Some("2026-11-02T01:00:00.001Z".into());
        assert!(view_cycle_in(&landed, &more).closed, "moved again: closed");
    }

    #[test]
    fn a_cycle_where_nothing_landed_closes_on_its_own() {
        let log = "\
2026-11-01T00:00:00Z  a  arc-start  brief.md
2026-11-01T01:00:00Z  a  discarded
";
        let mut record = of(vec![linked(1, &[], Some(("a", T0))), linked(2, &[], None)]);
        let v = view_cycle_in(log, &record);
        assert!(!v.finished && !v.closed, "entry 2 is still ready");
        record.entries[1].dropped = Some(T2.into());
        let v = view_cycle_in(log, &record);
        assert!(v.finished && v.closed, "drop-only: closed with no mark");
        assert_eq!(v.completed, None);
        assert_eq!(v.closed_at.as_deref(), Some(T2));
    }

    #[test]
    fn a_cycle_closed_under_the_old_rule_is_stamped_once_at_its_finish() {
        let (_t, repo, paths) = scratch();
        let log = |line: &str| log_append(&paths, &repo, line);
        // A record as a binary before the move to Completed wrote it.
        let pre_cutover = |id: &str| {
            let mut r = read_record(&cycle_root(&paths, &repo).join(id)).unwrap();
            r.completion_rule = false;
            r.completed = None;
            save_unmoved(&r).unwrap();
        };
        let stored = |id: &str| read_record(&cycle_root(&paths, &repo).join(id)).unwrap();
        let view = |id: &str| view_cycle(&paths, &find_cycle(&paths, id).remove(0).1);

        let done = sketched(&paths, &repo, "Done");
        add_entry(&paths, &repo, &done, entry("briefs/a.md", &[])).unwrap();
        log("2026-11-01T00:00:00Z  aa  arc-start  brief.md");
        attach(&paths, &repo, &done, 1, "aa").unwrap();
        log("2026-11-01T01:00:00Z  aa  302d43b5d1  joined");
        let open = sketched(&paths, &repo, "Open");
        add_entry(&paths, &repo, &open, entry("briefs/b.md", &[])).unwrap();
        let dropped = sketched(&paths, &repo, "Dropped");
        add_entry(&paths, &repo, &dropped, entry("briefs/c.md", &[])).unwrap();
        drop_item(&paths, &repo, &dropped, "1").unwrap();
        assert!(stored(&done).completion_rule, "a new record holds the rule");
        for id in [&done, &open, &dropped] {
            pre_cutover(id);
        }

        // Finished with something landed: stamped at its finish, and closed.
        let v = view(&done);
        assert!(v.finished && v.closed);
        assert_eq!(v.completed.as_deref(), Some("2026-11-01T01:00:00Z"));
        let r = stored(&done);
        assert!(r.completion_rule);
        assert_eq!(r.completed.as_deref(), Some("2026-11-01T01:00:00Z"));

        // Still open: untouched but for the rule, so when it finishes later
        // it waits for the move like any other.
        let v = view(&open);
        assert!(!v.finished && !v.closed);
        let r = stored(&open);
        assert!(r.completion_rule && r.completed.is_none());
        log("2026-11-01T02:00:00Z  bb  arc-start  brief.md");
        attach(&paths, &repo, &open, 1, "bb").unwrap();
        log("2026-11-01T03:00:00Z  bb  402d43b5d1  joined");
        let v = view(&open);
        assert!(v.finished && !v.closed, "stamped once, never again");

        // Nothing landed: it closes on its own and needs no stamp.
        let v = view(&dropped);
        assert!(v.finished && v.closed);
        let r = stored(&dropped);
        assert!(r.completion_rule && r.completed.is_none());

        // A record read under its lock is stamped the same way.
        pre_cutover(&done);
        let r = load(&paths, &repo, &done).unwrap();
        assert_eq!(r.completed.as_deref(), Some("2026-11-01T01:00:00Z"));
        assert!(stored(&done).completion_rule);
    }

    #[test]
    fn drop_marks_what_will_never_run_and_running_it_after_all_clears_the_mark() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        let b = record_sketch(&paths, &repo, "second");
        assert_eq!(add_sketch(&paths, &repo, &id, &b, None).unwrap(), "B");
        add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap();
        add_entry(&paths, &repo, &id, entry("briefs/b.md", &[])).unwrap();
        let view = || view_cycle(&paths, &find_cycle(&paths, &id).remove(0).1);
        let refused = |item: &str| {
            let err = drop_item(&paths, &repo, &id, item).unwrap_err();
            assert!(matches!(err, ArcError::Refused(_)), "{item}: {err:?}");
            err.to_string()
        };
        let log = |line: &str| log_append(&paths, &repo, line);

        // A running arc is discarded, not dropped; a joined one is settled.
        log("2026-11-01T00:00:00Z  aa  arc-start  brief.md");
        attach(&paths, &repo, &id, 1, "aa").unwrap();
        assert!(refused("1").contains("still open"));
        log("2026-11-01T01:00:00Z  aa  302d43b5d1  joined");
        assert!(refused("1").contains("landed"));
        refused("9");
        refused("Z");
        assert!(refused("a").contains("entry 1"), "A has entries to drop");

        // Entry 2 is dropped where it stands; sketch B still holds the cycle.
        assert_eq!(
            drop_item(&paths, &repo, &id, " 2 ").unwrap(),
            DroppedItem::Entry(2)
        );
        let v = view();
        assert_eq!(v.entries.len(), 2, "nothing is removed or renumbered");
        assert_eq!(v.entries[1].state, EntryState::Dropped);
        assert!(!v.finished);
        assert_eq!(
            drop_item(&paths, &repo, &id, "b").unwrap(),
            DroppedItem::Sketch("B".into())
        );
        let v = view();
        assert!(v.sketches[1].dropped.is_some());
        assert!(v.finished);

        // Dropping the dropped writes nothing.
        let before = find_cycle(&paths, &id).remove(0).1;
        drop_item(&paths, &repo, &id, "2").unwrap();
        drop_item(&paths, &repo, &id, "B").unwrap();
        assert_eq!(find_cycle(&paths, &id).remove(0).1, before);

        // Run after all, the entry is carried like any other.
        log("2026-11-02T00:00:00Z  bb  arc-start  brief.md");
        attach(&paths, &repo, &id, 2, "bb").unwrap();
        let v = view();
        assert_eq!(v.entries[1].entry.dropped, None);
        assert_eq!(v.entries[1].state, EntryState::Running);
        assert!(!v.finished);

        // Its arc discarded, it is settled again; a new arc on the same
        // brief relinks it and reopens the cycle.
        log("2026-11-02T01:00:00Z  bb  discarded");
        let v = view();
        assert_eq!(v.entries[1].state, EntryState::Dropped);
        assert!(v.finished);
        drop_item(&paths, &repo, &id, "2").unwrap();
        log("2026-11-03T00:00:00Z  bb  arc-start  brief.md");
        attach(&paths, &repo, &id, 2, "bb").unwrap();
        let v = view();
        assert_eq!(v.entries[1].entry.dropped, None);
        assert_eq!(v.entries[1].state, EntryState::Running);
        assert!(!v.finished);
        log("2026-11-03T01:00:00Z  bb  9ac1e0f2aa  joined");
        assert!(view().finished);

        // An entry written from the dropped sketch reopens the cycle, and
        // the sketch is no longer one nothing came from.
        let mut from_b = entry("briefs/c.md", &[]);
        from_b.from = vec!["B".into()];
        assert_eq!(add_entry(&paths, &repo, &id, from_b).unwrap(), 3);
        let v = view();
        assert_eq!(v.sketches[1].dropped, None);
        assert_eq!(v.entries[2].state, EntryState::Ready);
        assert!(!v.finished);
    }

    #[test]
    fn close_drops_what_has_not_run_and_refuses_over_an_open_arc() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        let b = record_sketch(&paths, &repo, "second");
        assert_eq!(add_sketch(&paths, &repo, &id, &b, None).unwrap(), "B");
        add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap();
        add_entry(&paths, &repo, &id, entry("briefs/b.md", &[])).unwrap();
        add_entry(&paths, &repo, &id, entry("briefs/c.md", &[2])).unwrap();
        let stored = || find_cycle(&paths, &id).remove(0).1;
        let view = || view_cycle(&paths, &stored());
        let log = |line: &str| log_append(&paths, &repo, line);

        // With an arc open the close is refused, names the arc, and writes
        // nothing.
        log("2026-11-01T00:00:00Z  aa  arc-start  brief.md");
        attach(&paths, &repo, &id, 1, "aa").unwrap();
        let before = stored();
        let err = close_cycle(&paths, &repo, &id).unwrap_err();
        assert!(matches!(err, ArcError::Refused(_)), "{err:?}");
        assert!(err.to_string().contains("arc aa (entry 1) is still open"));
        assert_eq!(stored(), before);

        // The arc joined: one write drops the ready entry, the waiting one
        // and the pending sketch, and marks the cycle moved to Completed, so
        // it reads closed with no second gesture.
        log("2026-11-01T01:00:00Z  aa  302d43b5d1  joined");
        let done = close_cycle(&paths, &repo, &id).unwrap();
        assert_eq!(
            done.dropped,
            [
                DroppedItem::Entry(2),
                DroppedItem::Entry(3),
                DroppedItem::Sketch("B".into())
            ]
        );
        assert!(done.closed);
        let v = view();
        assert_eq!(v.entries.len(), 3, "nothing is removed or renumbered");
        assert_eq!(v.entries[0].state, EntryState::Joined);
        assert_eq!(v.entries[0].entry.dropped, None);
        assert_eq!(v.entries[1].state, EntryState::Dropped);
        assert_eq!(v.entries[2].state, EntryState::Dropped);
        assert!(v.sketches[1].dropped.is_some());
        assert!(v.closed);
        assert!(stored().completed.is_some(), "the same write marks it");

        // Closing the closed drops nothing and writes nothing.
        let before = stored();
        let again = close_cycle(&paths, &repo, &id).unwrap();
        assert!(again.dropped.is_empty());
        assert!(again.closed);
        assert_eq!(stored(), before);

        // Work added reopens it, as it does any closed cycle.
        add_entry(&paths, &repo, &id, entry("briefs/d.md", &[])).unwrap();
        assert!(!view().closed);

        // Dropped one at a time, the work leaves it finished after the old
        // mark, so it waits for the user; Drop All with nothing left to
        // drop is still the closing gesture, and marks it.
        let mut moved = stored();
        moved.completed = Some("2026-11-01T02:00:00.000Z".into());
        save_unmoved(&moved).unwrap();
        drop_item(&paths, &repo, &id, "4").unwrap();
        let v = view();
        assert!(v.finished && !v.closed, "the old mark is stale");
        let done = close_cycle(&paths, &repo, &id).unwrap();
        assert!(done.dropped.is_empty());
        assert!(done.closed);
        assert!(view().closed);
    }

    #[test]
    fn complete_moves_a_finished_cycle_and_uncomplete_brings_it_back() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap();
        let stored = || find_cycle(&paths, &id).remove(0).1;
        let view = || view_cycle(&paths, &stored());

        // Not finished: refused, naming why, and nothing is written.
        let before = stored();
        let err = complete_cycle(&paths, &repo, &id).unwrap_err();
        assert!(matches!(err, ArcError::Refused(_)), "{err:?}");
        assert!(err.to_string().contains("entry 1 is ready"), "{err}");
        assert_eq!(stored(), before);
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  aa  arc-start  brief.md",
        );
        attach(&paths, &repo, &id, 1, "aa").unwrap();
        let err = complete_cycle(&paths, &repo, &id).unwrap_err();
        assert!(
            err.to_string().contains("arc aa (entry 1) is still open"),
            "{err}"
        );

        // Finished, it waits; the move closes it.
        log_append(
            &paths,
            &repo,
            "2026-11-01T01:00:00Z  aa  302d43b5d1  joined",
        );
        let v = view();
        assert!(v.finished && !v.closed);
        let done = complete_cycle(&paths, &repo, &id).unwrap();
        assert!(done.closed && done.changed && done.completed.is_some());
        assert!(view().closed);

        // Moving the moved changes nothing and writes nothing.
        let before = stored();
        let again = complete_cycle(&paths, &repo, &id).unwrap();
        assert!(again.closed && !again.changed);
        assert_eq!(stored(), before);

        // Moved back, it is finished and open again; moving back what is
        // not moved changes nothing.
        let back = uncomplete_cycle(&paths, &repo, &id).unwrap();
        assert!(back.changed && !back.closed && back.completed.is_none());
        let v = view();
        assert!(v.finished && !v.closed);
        assert!(!uncomplete_cycle(&paths, &repo, &id).unwrap().changed);
    }

    #[test]
    fn close_leaves_a_discarded_entry_as_it_stands() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap();
        add_entry(&paths, &repo, &id, entry("briefs/b.md", &[])).unwrap();
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  aa  arc-start  brief.md",
        );
        attach(&paths, &repo, &id, 1, "aa").unwrap();
        log_append(&paths, &repo, "2026-11-01T01:00:00Z  aa  discarded");

        let done = close_cycle(&paths, &repo, &id).unwrap();
        assert_eq!(done.dropped, [DroppedItem::Entry(2)]);
        assert!(done.closed);
        let record = find_cycle(&paths, &id).remove(0).1;
        assert_eq!(
            record.entries[0].dropped, None,
            "already settled by its arc"
        );
    }

    #[test]
    fn shelving_keeps_everything_and_refuses_over_an_open_arc() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap();
        add_entry(&paths, &repo, &id, entry("briefs/b.md", &[1])).unwrap();
        let stored = || find_cycle(&paths, &id).remove(0).1;
        let log = |line: &str| log_append(&paths, &repo, line);

        // With an arc open the shelve is refused, names the arc, and writes
        // nothing.
        log("2026-11-01T00:00:00Z  aa  arc-start  brief.md");
        attach(&paths, &repo, &id, 1, "aa").unwrap();
        let before = stored();
        let err = shelve_cycle(&paths, &repo, &id).unwrap_err();
        assert!(matches!(err, ArcError::Refused(_)), "{err:?}");
        assert!(err.to_string().contains("cannot be shelved"), "{err}");
        assert!(err.to_string().contains("arc aa (entry 1) is still open"));
        assert_eq!(stored(), before);

        // The arc joined: the shelve stores when, and changes nothing else.
        log("2026-11-01T01:00:00Z  aa  302d43b5d1  joined");
        let done = shelve_cycle(&paths, &repo, &id).unwrap();
        assert!(done.changed);
        let after = stored();
        assert_eq!(after.shelved, done.shelved);
        assert!(after.shelved.is_some());
        assert_eq!(after.entries, before.entries);
        assert_eq!(after.sketches, before.sketches);
        let v = view_cycle(&paths, &after);
        assert_eq!(v.shelved, after.shelved);
        assert!(!v.closed, "a shelved cycle is open: closed never reads it");
        assert_eq!(v.entries[1].state, EntryState::Ready);

        // Shelving the shelved keeps the first time and writes nothing.
        let again = shelve_cycle(&paths, &repo, &id).unwrap();
        assert!(!again.changed);
        assert_eq!(stored(), after);

        // Unshelving by hand brings it back whole; twice changes nothing.
        let back = unshelve_cycle(&paths, &repo, &id).unwrap();
        assert!(back.changed);
        assert_eq!(back.shelved, None);
        let whole = stored();
        assert_eq!(whole.shelved, None);
        assert_eq!(whole.entries, before.entries);
        assert!(!unshelve_cycle(&paths, &repo, &id).unwrap().changed);
        assert_eq!(stored(), whole);
    }

    #[test]
    fn a_cycles_emblem_is_kept_across_a_save_and_shown_on_its_view() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        let stored = || find_cycle(&paths, &id).remove(0).1;

        // A cycle is made with no emblem; tugcast gives it one later.
        let mut record = stored();
        assert_eq!(record.emblem, None);
        assert_eq!(view_cycle(&paths, &record).emblem, None);

        record.emblem = Some("anchor".into());
        save(&mut record).unwrap();
        let after = stored();
        assert_eq!(after.emblem.as_deref(), Some("anchor"));
        assert_eq!(view_cycle(&paths, &after).emblem.as_deref(), Some("anchor"));

        // An unrelated write keeps it.
        rename_cycle(&paths, &repo, &id, "C again").unwrap();
        assert_eq!(stored().emblem.as_deref(), Some("anchor"));
    }

    #[test]
    fn a_cycles_tint_is_kept_across_a_save_and_shown_on_its_view() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        let stored = || find_cycle(&paths, &id).remove(0).1;

        // A cycle starts in the ink, and its record says nothing of a tint.
        let mut record = stored();
        assert_eq!(record.tint, None);
        assert_eq!(view_cycle(&paths, &record).tint, None);

        record.emblem = Some("anchor".into());
        record.tint = Some(3);
        save(&mut record).unwrap();
        let after = stored();
        assert_eq!(after.tint, Some(3));
        assert_eq!(view_cycle(&paths, &after).tint, Some(3));
        rename_cycle(&paths, &repo, &id, "C again").unwrap();
        assert_eq!(stored().tint, Some(3), "an unrelated write keeps it");

        // A tint outside the eight hues is shown as the ink.
        let mut odd = stored();
        odd.tint = Some(9);
        assert_eq!(view_cycle(&paths, &odd).tint, None);
    }

    #[test]
    fn a_cycles_look_is_set_by_hand_whatever_it_wore_and_leaves_updated_alone() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        let stored = || find_cycle(&paths, &id).remove(0).1;
        give_emblem(&paths, &repo, &id, "anchor").unwrap();
        let before = stored().updated;

        let set = set_look(&paths, &repo, &id, "sun", Some(4)).unwrap();
        assert_eq!((set.emblem.as_deref(), set.tint), (Some("sun"), Some(4)));
        let after = stored();
        assert_eq!(
            (after.emblem.as_deref(), after.tint),
            (Some("sun"), Some(4))
        );
        assert_eq!(after.updated, before, "a look is not work");

        // Back to the ink.
        set_look(&paths, &repo, &id, "sun", None).unwrap();
        assert_eq!(stored().tint, None);

        // Neither an unknown emblem nor a ninth hue is written.
        assert!(set_look(&paths, &repo, &id, "nonesuch", None).is_err());
        assert!(set_look(&paths, &repo, &id, "sun", Some(9)).is_err());
        assert!(set_look(&paths, &repo, &id, "sun", Some(0)).is_err());
        assert_eq!(stored().emblem.as_deref(), Some("sun"));
    }

    #[test]
    fn giving_a_cycle_its_emblem_writes_it_once_and_leaves_updated_alone() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        let stored = || find_cycle(&paths, &id).remove(0).1;
        let before = stored().updated;

        assert_eq!(give_emblem(&paths, &repo, &id, "anchor").unwrap(), "anchor");
        let after = stored();
        assert_eq!(after.emblem.as_deref(), Some("anchor"));
        assert_eq!(after.updated, before, "an emblem is not work");

        // A second giver finds it worn and keeps it.
        assert_eq!(give_emblem(&paths, &repo, &id, "sun").unwrap(), "anchor");
        assert_eq!(stored().emblem.as_deref(), Some("anchor"));
    }

    #[test]
    fn a_cycle_wearing_a_retired_emblem_is_given_a_fresh_one() {
        // `hammer` left the set; a cycle still wearing it wears nothing the
        // deck can draw, so the next giver's emblem replaces it.
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        let stored = || find_cycle(&paths, &id).remove(0).1;
        let mut record = stored();
        record.emblem = Some("hammer".to_string());
        save_unmoved(&record).unwrap();

        assert_eq!(give_emblem(&paths, &repo, &id, "sun").unwrap(), "sun");
        assert_eq!(stored().emblem.as_deref(), Some("sun"));
    }

    #[test]
    fn work_added_to_a_shelved_cycle_unshelves_it() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap();
        let shelved = || find_cycle(&paths, &id).remove(0).1.shelved.is_some();
        let shelve = || {
            shelve_cycle(&paths, &repo, &id).unwrap();
            assert!(shelved());
        };

        // A write that adds no work leaves the mark where it is.
        shelve();
        rename_cycle(&paths, &repo, &id, "C again").unwrap();
        assert!(shelved(), "a rename is not work");

        // An arc queued on a free entry.
        queue_arc(
            &paths,
            &repo,
            QueueArc {
                arc: "first-arc",
                brief: "briefs/a.md",
                cycle: None,
                label: None,
                waits: Vec::new(),
                after: None,
                from: Vec::new(),
                by: &By::none(),
            },
        )
        .unwrap();
        assert!(!shelved(), "a queued arc is work");

        // An entry added.
        shelve();
        add_entry(&paths, &repo, &id, entry("briefs/b.md", &[])).unwrap();
        assert!(!shelved(), "a new entry is work");

        // A sketch added, as the keeper files one.
        shelve();
        let b = record_sketch(&paths, &repo, "second");
        assert_eq!(add_sketch(&paths, &repo, &id, &b, None).unwrap(), "B");
        assert!(!shelved(), "a new sketch is work");
        shelve();
        assert_eq!(add_sketch(&paths, &repo, &id, &b, None).unwrap(), "B");
        assert!(shelved(), "a sketch already there adds nothing");

        // An arc opened on an entry.
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  first-arc  arc-start  brief.md",
        );
        attach(&paths, &repo, &id, 1, "first-arc").unwrap();
        assert!(!shelved(), "an arc starting is work");
    }

    #[test]
    fn view_reads_the_cycles_own_log_and_its_arcs_stages() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap();
        add_entry(&paths, &repo, &id, entry("briefs/b.md", &[1])).unwrap();
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  aa  arc-start  brief.md",
        );
        crate::arc::append_arc_stage(
            &paths,
            &repo,
            "aa",
            crate::arc::ArcStage::Implement,
            "sess-9",
            None,
        )
        .unwrap();
        attach(&paths, &repo, &id, 1, "aa").unwrap();

        let record = find_cycle(&paths, &id).remove(0).1;
        let view = view_cycle(&paths, &record);
        assert_eq!(view.landed, 0);
        assert_eq!(view.entries[0].state, EntryState::Running);
        assert_eq!(view.entries[0].stages[0].session_id, "sess-9");
        assert_eq!(view.entries[1].state, EntryState::Waiting);

        log_append(
            &paths,
            &repo,
            "2026-11-01T02:00:00Z  aa  302d43b5d1  joined",
        );
        let view = view_cycle(&paths, &record);
        assert_eq!(view.landed, 1);
        assert_eq!(view.entries[0].state, EntryState::Joined);
        assert_eq!(view.entries[1].state, EntryState::Ready);
        let json = serde_json::to_value(&view).unwrap();
        assert_eq!(json["entries"][0]["state"], "joined");
        assert_eq!(json["entries"][0]["n"], 1, "the entry is flattened");
    }

    #[test]
    fn a_brief_reads_done_once_its_joined_arc_leaves_nothing_holding_it_to_land() {
        use crate::brief::{Outcome, Standing, resolve, settle, standings};
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "Store");
        add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap();
        add_entry(&paths, &repo, &id, entry("briefs/b.md", &[])).unwrap();
        let a = resolve(&paths, &repo, "briefs/a.md").unwrap();
        let b = resolve(&paths, &repo, "briefs/b.md").unwrap();
        let open = Standing {
            outcome: Outcome::Open,
            derived: false,
        };
        let done = Standing {
            outcome: Outcome::Done,
            derived: true,
        };
        let read = || {
            let a = resolve(&paths, &repo, "briefs/a.md").unwrap();
            let b = resolve(&paths, &repo, "briefs/b.md").unwrap();
            standings(&paths, &repo, &[a, b])
        };
        assert_eq!(read(), [open, open], "nothing has run");

        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  aa  arc-start  brief.md",
        );
        attach(&paths, &repo, &id, 1, "aa").unwrap();
        assert_eq!(read(), [open, open], "a running arc is not done");
        log_append(
            &paths,
            &repo,
            "2026-11-01T02:00:00Z  aa  302d43b5d1  joined",
        );
        assert_eq!(read(), [done, open], "a joined arc carried a");

        // The brief is run again: the new entry is still to land, so the
        // brief is open until it does.
        add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap();
        assert_eq!(read()[0], open, "a second run is still to land");

        // A settlement is the user's word, and wins over the cycles.
        settle(&paths, &b.id, Outcome::Wontfix, None, &By::none()).unwrap();
        settle(&paths, &a.id, Outcome::Done, None, &By::none()).unwrap();
        assert_eq!(
            read(),
            [
                Standing {
                    outcome: Outcome::Done,
                    derived: false,
                },
                Standing {
                    outcome: Outcome::Wontfix,
                    derived: false,
                },
            ]
        );
    }

    #[test]
    fn a_wait_on_another_record_is_met_when_its_work_lands() {
        use crate::waits::{Wait, add_waits};
        let (_t, repo, paths) = scratch();
        let one = sketched(&paths, &repo, "One");
        add_entry(&paths, &repo, &one, entry("briefs/a.md", &[])).unwrap();
        let sketch_a = load(&paths, &repo, &one).unwrap().sketches[0].id.clone();
        let two = sketched(&paths, &repo, "Two");
        add_entry(&paths, &repo, &two, entry("briefs/b.md", &[])).unwrap();
        let gate = NewEntry {
            note: Some("after you approve the sheet".into()),
            ..entry("briefs/c.md", &[])
        };
        add_entry(&paths, &repo, &two, gate).unwrap();
        let names = |list: &[&str]| list.iter().map(|s| s.to_string()).collect::<Vec<_>>();

        let waits = names(&[
            &format!("{one}/1"),
            "brief:briefs/a.md",
            &format!("sketch:{sketch_a}"),
            &format!("entry:{two}/2"),
        ]);
        assert!(add_waits(&paths, &repo, &two, 1, &waits).unwrap());
        assert!(
            !add_waits(&paths, &repo, &two, 1, &waits).unwrap(),
            "said again, nothing changes"
        );
        let a = crate::brief::resolve(&paths, &repo, "briefs/a.md").unwrap();
        let stored = load(&paths, &repo, &two).unwrap();
        let e = stored.entry(1).unwrap();
        assert_eq!(e.waits, [2], "an entry of its own cycle is a numbered wait");
        assert_eq!(
            e.waits_on,
            [
                Wait::Entry(one.clone(), 1),
                Wait::Brief(a.id.clone()),
                Wait::Sketch(sketch_a.clone()),
            ]
        );

        // Each refusal names what is wrong, and writes nothing.
        for bad in [
            "brief:briefs/nowhere.md",
            "sketch:00000000",
            "00000000/1",
            &format!("{one}/9"),
            &format!("{two}/1"),
            "soon",
        ] {
            let err = add_waits(&paths, &repo, &two, 1, &names(&[bad])).unwrap_err();
            assert!(
                err.to_string().contains("a wait is") || err.to_string().contains("itself"),
                "{bad}: {err}"
            );
        }
        assert_eq!(load(&paths, &repo, &two).unwrap(), stored);

        let state = |n: u32| {
            let view = view_cycle(&paths, &load(&paths, &repo, &two).unwrap());
            view.entries.iter().find(|e| e.entry.n == n).unwrap().state
        };
        // An entry with a note and nothing to wait on reads ready, its note
        // beside it.
        assert_eq!(state(2), EntryState::Ready);
        assert!(view_cycle(&paths, &stored).entries[1].entry.note.is_some());
        // Nothing of cycle One has landed.
        assert_eq!(state(1), EntryState::Waiting);

        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  aa  arc-start  brief.md",
        );
        attach(&paths, &repo, &one, 1, "aa").unwrap();
        assert_eq!(state(1), EntryState::Waiting, "running is not landed");
        log_append(
            &paths,
            &repo,
            "2026-11-01T02:00:00Z  aa  302d43b5d1  joined",
        );
        // Its own wait on entry 2 still holds it: a note is no landing.
        assert_eq!(state(1), EntryState::Waiting);
        let mut held = load(&paths, &repo, &two).unwrap();
        held.entries[0].waits.clear();
        save(&mut held).unwrap();
        assert_eq!(
            state(1),
            EntryState::Ready,
            "the entry, the brief and the sketch landed"
        );
        // Read alone, a cycle cannot see outside itself.
        let log = arc_log_text(&paths, &repo);
        assert_eq!(entry_states(&log, &held)[0].1, EntryState::Waiting);
    }

    #[test]
    fn a_wait_on_another_projects_brief_is_met_when_its_work_joins() {
        use crate::waits::{Wait, add_waits};
        let (temp, repo, paths) = scratch();
        let other = temp.path().join("other");
        let third = temp.path().join("third");
        for root in [&repo, &other, &third] {
            fs::create_dir_all(root.join("briefs")).unwrap();
            crate::ops::test_support::init_git_repo(root);
        }
        fs::write(other.join("briefs/theirs.md"), "# Theirs\n").unwrap();
        fs::write(other.join("briefs/loose.md"), "# Loose\n").unwrap();
        let by = By::none();
        let record = |path: &str| crate::brief::record(&paths, &other, path, &[], &by).unwrap();
        let theirs = record("briefs/theirs.md");
        let at = |path: &str| format!("brief:{}", other.join(path).display());

        let here = sketched(&paths, &repo, "Here");
        add_entry(&paths, &repo, &here, entry("briefs/mine.md", &[])).unwrap();
        // One nobody recorded is refused, and so is one that is not there.
        for bad in ["briefs/loose.md", "briefs/none.md"] {
            let err = add_waits(&paths, &repo, &here, 1, &[at(bad)]).unwrap_err();
            assert!(err.to_string().contains("no brief is recorded"), "{err}");
        }
        add_waits(&paths, &repo, &here, 1, &[at("briefs/theirs.md")]).unwrap();
        let stored = load(&paths, &repo, &here).unwrap();
        assert_eq!(
            stored.entry(1).unwrap().waits_on,
            [Wait::Brief(theirs.id.clone())]
        );
        let state = || view_cycle(&paths, &load(&paths, &repo, &here).unwrap()).entries[0].state;
        let brief = || crate::brief::brief_here(&paths, &other, &theirs.id).unwrap();
        let done = || crate::brief::standings(&paths, &other, &[brief()])[0].derived;
        assert_eq!(state(), EntryState::Waiting, "on no cycle at all");

        // Its own project's cycle carries it: open, discarded, then joined.
        let there = sketched(&paths, &other, "There");
        add_entry(&paths, &other, &there, entry("briefs/theirs.md", &[])).unwrap();
        assert_eq!(state(), EntryState::Waiting);
        let log = |line: &str| log_append(&paths, &other, line);
        log("2026-11-01T00:00:00Z  aa  arc-start  brief.md");
        attach(&paths, &other, &there, 1, "aa").unwrap();
        assert_eq!(state(), EntryState::Waiting, "running is not landed");
        log("2026-11-01T01:00:00Z  aa  discarded");
        assert_eq!(state(), EntryState::Waiting, "a discard lands nothing");
        log("2026-11-02T00:00:00Z  bb  arc-start  brief.md");
        attach(&paths, &other, &there, 1, "bb").unwrap();
        log("2026-11-02T01:00:00Z  bb  302d43b5d1  joined");
        assert_eq!(state(), EntryState::Ready);
        assert!(done());

        // A third project's cycle holds it too: it is done when that work is.
        let far = sketched(&paths, &third, "Far");
        add_entry(&paths, &third, &far, entry("briefs/placeholder.md", &[])).unwrap();
        let mut held = load(&paths, &third, &far).unwrap();
        held.entries[0].brief_id = theirs.id.clone();
        save(&mut held).unwrap();
        assert_eq!(state(), EntryState::Waiting);
        assert!(!done());
        log_append(
            &paths,
            &third,
            "2026-11-03T00:00:00Z  cc  arc-start  brief.md",
        );
        attach(&paths, &third, &far, 1, "cc").unwrap();
        log_append(
            &paths,
            &third,
            "2026-11-03T01:00:00Z  cc  412d43b5d1  joined",
        );
        assert_eq!(state(), EntryState::Ready);
        assert!(done());
    }

    #[test]
    fn taking_up_a_stub_marks_its_session_and_refuses_anything_else() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "Frames");
        add_entry(&paths, &repo, &id, entry("briefs/frames.md", &[])).unwrap();
        let pieces = vec!["piece two".to_string()];
        add_stubs(
            &paths,
            &repo,
            "briefs/frames.md",
            &pieces,
            None,
            Some("Later"),
        )
        .unwrap();

        let up = take_stub(&paths, &repo, &id, 2, "s-one").unwrap();
        assert_eq!(
            (up.n, up.text.as_str(), up.group.as_deref()),
            (2, "piece two", Some("Later"))
        );
        assert_eq!((up.session.as_str(), up.from_session), ("s-one", None));
        let taken = |n| {
            load(&paths, &repo, &id)
                .unwrap()
                .entry(n)
                .unwrap()
                .stub
                .clone()
                .unwrap()
                .taken
        };
        assert_eq!(taken(2).unwrap().session, "s-one");

        // Again from the same session: nothing moves. From another: the mark
        // moves to it, and says whose it was.
        assert_eq!(
            take_stub(&paths, &repo, &id, 2, "s-one")
                .unwrap()
                .from_session,
            None
        );
        let moved = take_stub(&paths, &repo, &id, 2, "s-two").unwrap();
        assert_eq!(moved.from_session.as_deref(), Some("s-one"));
        assert_eq!(taken(2).unwrap().session, "s-two");

        // Released only by the session that has it, and then nobody's.
        let held = |n| stub_taken_by(&paths, &repo, &id, n);
        assert_eq!(held(2).unwrap().as_deref(), Some("s-two"));
        assert!(!release_stub(&paths, &repo, &id, 2, "s-one").unwrap());
        assert_eq!(held(2).unwrap().as_deref(), Some("s-two"));
        assert!(release_stub(&paths, &repo, &id, 2, "s-two").unwrap());
        assert_eq!(held(2).unwrap(), None);
        assert!(!release_stub(&paths, &repo, &id, 2, "s-two").unwrap());
        assert_eq!(held(1).unwrap(), None, "an entry with a brief is nobody's");
        assert!(held(9).is_err());
        assert!(release_stub(&paths, &repo, &id, 9, "s-two").is_err());

        // An entry with a brief, one that is missing, and an empty session are refused.
        assert!(take_stub(&paths, &repo, &id, 1, "s-one").is_err());
        assert!(take_stub(&paths, &repo, &id, 9, "s-one").is_err());
        assert!(take_stub(&paths, &repo, &id, 2, "  ").is_err());
    }

    #[test]
    fn a_stub_holds_its_cycle_open_until_a_brief_fills_it_or_it_drops() {
        use crate::brief::{Outcome as Settled, standings};
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "Frames");
        add_entry(&paths, &repo, &id, entry("briefs/frames.md", &[])).unwrap();
        let promising = crate::brief::resolve(&paths, &repo, "briefs/frames.md").unwrap();
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  aa  arc-start  brief.md",
        );
        attach(&paths, &repo, &id, 1, "aa").unwrap();
        log_append(
            &paths,
            &repo,
            "2026-11-01T02:00:00Z  aa  302d43b5d1  joined",
        );
        let read = || {
            let record = load(&paths, &repo, &id).unwrap();
            let log = arc_log_text(&paths, &repo);
            let states = entry_states(&log, &record);
            let closed = cycle_finished(&record, &states);
            let standing = standings(&paths, &repo, std::slice::from_ref(&promising))[0];
            (record, states, closed, standing.outcome)
        };
        assert!(read().2, "one entry, landed: finished");
        assert_eq!(read().3, Settled::Done);

        let pieces = vec!["piece five".to_string(), " piece six ".to_string()];
        let placed = add_stubs(&paths, &repo, "briefs/frames.md", &pieces, None, None).unwrap();
        let ns: Vec<_> = placed.iter().map(|p| (p.n, p.outcome)).collect();
        assert_eq!(ns, [(Some(2), Outcome::Added), (Some(3), Outcome::Added)]);
        let (record, states, closed, standing) = read();
        let promised = record.entry(3).unwrap().stub.clone().unwrap();
        assert_eq!(promised.text, "piece six");
        assert_eq!(promised.brief_id, promising.id);
        assert!(
            record.entry(3).unwrap().brief.is_empty(),
            "no brief of its own"
        );
        assert_eq!(record.entry(3).unwrap().from, ["A"]);
        assert_eq!(states[1].1, EntryState::Stub, "never ready");
        assert!(!closed, "a stub holds the cycle open");
        assert_eq!(standing, Settled::Open, "the brief promised work");
        assert!(
            chain_breaks(&record).is_empty(),
            "{:?}",
            chain_breaks(&record)
        );

        // Said again, the piece is the same entry.
        let again = add_stubs(&paths, &repo, &promising.id, &pieces[..1], None, None).unwrap();
        assert_eq!((again[0].n, again[0].outcome), (Some(2), Outcome::Already));
        assert_eq!(load(&paths, &repo, &id).unwrap().entries.len(), 3);
        assert!(add_stubs(&paths, &repo, "briefs/frames.md", &[" ".into()], None, None).is_err());
        assert!(add_stubs(&paths, &repo, "briefs/nowhere.md", &pieces, None, None).is_err());

        // A brief written for piece five fills its entry.
        fs::create_dir_all(repo.join("briefs")).unwrap();
        fs::write(repo.join("briefs/five.md"), "# Five\n").unwrap();
        let by = By::none();
        let fill = |brief: &'static str, n: u32| {
            place_brief(
                &paths,
                &repo,
                PlaceBrief {
                    brief,
                    sketch: None,
                    from_brief: Some("briefs/frames.md"),
                    propose: None,
                    cycle: None,
                    name: None,
                    waits: Vec::new(),
                    waits_on: Vec::new(),
                    note: None,
                    entry: Some(n),
                    by: &by,
                },
            )
        };
        let filled = fill("briefs/five.md", 2).unwrap();
        assert_eq!((filled.n, filled.outcome), (Some(2), Outcome::Filled));
        assert!(fill("briefs/five.md", 1).is_err(), "entry 1 is not a stub");
        let (record, states, closed, _) = read();
        let five = record.entry(2).unwrap();
        assert_eq!(five.brief, "briefs/five.md");
        assert!(five.stub.is_none());
        assert_eq!(five.label.as_deref(), Some("piece five"));
        assert_eq!(states[1].1, EntryState::Ready, "an ordinary entry now");
        assert!(!closed);

        // Piece six drops like any entry, and piece five's work is its own
        // brief's: the promising brief owes nothing more.
        drop_item(&paths, &repo, &id, "3").unwrap();
        drop_item(&paths, &repo, &id, "2").unwrap();
        let (_, _, closed, standing) = read();
        assert!(closed, "no stubs and nothing pending");
        assert_eq!(standing, Settled::Done);
    }

    #[test]
    fn a_brief_filling_a_stub_brings_the_sketch_it_names_into_the_entry() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "Frames");
        add_entry(&paths, &repo, &id, entry("briefs/frames.md", &[])).unwrap();
        add_stubs(
            &paths,
            &repo,
            "briefs/frames.md",
            &["piece five".into()],
            None,
            None,
        )
        .unwrap();
        fs::create_dir_all(repo.join("briefs")).unwrap();
        fs::write(repo.join("briefs/five.md"), "# Five\n").unwrap();
        let five = record_sketch(&paths, &repo, "five");
        let by = By::none();
        let filled = place_brief(
            &paths,
            &repo,
            PlaceBrief {
                brief: "briefs/five.md",
                sketch: Some(&five),
                from_brief: None,
                propose: None,
                cycle: Some(&id),
                name: None,
                waits: Vec::new(),
                waits_on: Vec::new(),
                note: None,
                entry: Some(2),
                by: &by,
            },
        )
        .unwrap();
        assert_eq!((filled.n, filled.outcome), (Some(2), Outcome::Filled));
        let record = load(&paths, &repo, &id).unwrap();
        let letter = record
            .sketches
            .iter()
            .find(|s| s.id == five)
            .unwrap()
            .letter
            .clone();
        assert_eq!(record.entry(2).unwrap().from, ["A".to_string(), letter]);
        assert!(
            pending_sketches(&record).is_empty(),
            "the sketch came into the entry, so nothing is left pending"
        );
    }

    #[test]
    fn a_stub_recorded_under_either_earlier_name_is_kept_whole_and_written_back_as_a_stub() {
        for (field, text) in [("owed", "piece"), ("promise", "text")] {
            let (_t, repo, paths) = scratch();
            let id = sketched(&paths, &repo, "Road");
            add_entry(&paths, &repo, &id, entry("briefs/road.md", &[])).unwrap();
            add_stubs(
                &paths,
                &repo,
                "briefs/road.md",
                &["rename stage one".into()],
                None,
                Some("rename stages"),
            )
            .unwrap();
            take_stub(&paths, &repo, &id, 2, "s-one").unwrap();

            // Put the file as the earlier binary left it.
            let file = cycle_root(&paths, &repo).join(&id).join(CYCLE_JSON);
            let read = || -> serde_json::Value {
                serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap()
            };
            let mut old = read();
            let e = old["entries"][1].as_object_mut().unwrap();
            e.insert("waits".into(), serde_json::json!([1]));
            let mut held = e.remove("stub").unwrap();
            let words = held.as_object_mut().unwrap().remove("text").unwrap();
            held[text] = words;
            e.insert(field.into(), held);
            fs::write(&file, old.to_string()).unwrap();

            let _held = hold_cycle(&paths, &repo, &id).unwrap();
            let mut record = load(&paths, &repo, &id).unwrap();
            let before = record.entry(2).unwrap().clone();
            assert!(before.extra.is_empty(), "{field}: {:?}", before.extra);
            save(&mut record).unwrap();
            let after = load(&paths, &repo, &id).unwrap().entry(2).unwrap().clone();
            assert_eq!(before, after, "{field}: a write changes nothing");

            let stub = after.stub.unwrap();
            assert_eq!(
                (after.n, stub.brief.as_str(), stub.text.as_str()),
                (2, "briefs/road.md", "rename stage one"),
                "{field}"
            );
            assert_eq!(stub.brief_id, record.entry(1).unwrap().brief_id);
            assert_eq!(stub.taken.unwrap().session, "s-one", "{field}");
            assert_eq!(after.group.as_deref(), Some("rename stages"), "{field}");
            assert_eq!(after.waits, [1], "{field}");

            let written = &read()["entries"][1];
            assert_eq!(written["stub"]["text"], "rename stage one");
            assert!(written.get(field).is_none(), "{field} is not written back");
            assert!(written["stub"].get("piece").is_none());
        }
    }

    #[test]
    fn a_stub_with_waits_reads_stub_and_is_counted_beside_the_run() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "Road");
        add_entry(&paths, &repo, &id, entry("briefs/road.md", &[])).unwrap();
        add_entry(&paths, &repo, &id, entry("briefs/two.md", &[])).unwrap();
        add_stubs(
            &paths,
            &repo,
            "briefs/road.md",
            &["stage three".into(), "stage four".into()],
            None,
            Some("  rename stages "),
        )
        .unwrap();
        // A stub that names a wait is still a stub.
        {
            let _held = hold_cycle(&paths, &repo, &id).unwrap();
            let mut record = load(&paths, &repo, &id).unwrap();
            record.entries.iter_mut().find(|e| e.n == 3).unwrap().waits = vec![1];
            save(&mut record).unwrap();
        }
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  aa  arc-start  brief.md",
        );
        attach(&paths, &repo, &id, 1, "aa").unwrap();
        log_append(
            &paths,
            &repo,
            "2026-11-01T02:00:00Z  aa  302d43b5d1  joined",
        );

        let record = load(&paths, &repo, &id).unwrap();
        assert_eq!(
            record.entry(3).unwrap().group.as_deref(),
            Some("rename stages")
        );
        let view = view_cycle_in(&arc_log_text(&paths, &repo), &record);
        let states: Vec<_> = view.entries.iter().map(|e| e.state).collect();
        assert_eq!(
            states,
            [
                EntryState::Joined,
                EntryState::Ready,
                EntryState::Stub,
                EntryState::Stub
            ]
        );
        assert_eq!(EntryState::Stub.as_str(), "stub");
        assert!(!EntryState::Stub.is_settled());
        assert_eq!(
            (view.landed, view.run_landed, view.run_total, view.stubs),
            (1, 1, 2, 2),
            "scoped work is two entries, with two stubs beside them"
        );
        assert!(!view.closed, "a stub still holds the cycle open");
    }

    #[test]
    fn a_group_is_set_and_cleared_by_the_writer_within_its_bound() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "Road");
        add_entry(&paths, &repo, &id, entry("briefs/road.md", &[])).unwrap();
        add_stubs(
            &paths,
            &repo,
            "briefs/road.md",
            &["one".into(), "two".into()],
            None,
            None,
        )
        .unwrap();
        let group = |n: u32| {
            load(&paths, &repo, &id)
                .unwrap()
                .entry(n)
                .unwrap()
                .group
                .clone()
        };
        assert_eq!(group(2), None);

        let moved = set_group(&paths, &repo, &id, &[2, 3], Some("CSS stages")).unwrap();
        assert_eq!(moved, [2, 3]);
        assert_eq!(group(3).as_deref(), Some("CSS stages"));
        // Saying it again changes nothing.
        assert!(
            set_group(&paths, &repo, &id, &[2, 3], Some("CSS stages"))
                .unwrap()
                .is_empty()
        );
        // A filled or ordinary entry may carry one too.
        assert_eq!(
            set_group(&paths, &repo, &id, &[1], Some("lead")).unwrap(),
            [1]
        );

        // Restating the stub with a group sets it on the entry it names.
        let again = add_stubs(
            &paths,
            &repo,
            "briefs/road.md",
            &["one".into()],
            None,
            Some("floor stages"),
        )
        .unwrap();
        assert_eq!((again[0].n, again[0].outcome), (Some(2), Outcome::Already));
        assert_eq!(group(2).as_deref(), Some("floor stages"));

        // Refusals: an empty group, one too long, one over two lines, no
        // entry named, an entry the cycle does not have.
        for bad in ["  ", &"x".repeat(GROUP_MAX_CHARS + 1), "a\nb"] {
            assert!(
                set_group(&paths, &repo, &id, &[2], Some(bad)).is_err(),
                "{bad:?}"
            );
            assert!(
                add_stubs(
                    &paths,
                    &repo,
                    "briefs/road.md",
                    &["three".into()],
                    None,
                    Some(bad)
                )
                .is_err(),
                "{bad:?}"
            );
        }
        assert!(set_group(&paths, &repo, &id, &[], Some("ok")).is_err());
        assert!(set_group(&paths, &repo, &id, &[2, 9], Some("ok")).is_err());
        assert_eq!(
            group(2).as_deref(),
            Some("floor stages"),
            "a refusal writes nothing"
        );
        assert_eq!(
            load(&paths, &repo, &id).unwrap().entries.len(),
            3,
            "nothing added"
        );

        // Cleared.
        assert_eq!(
            set_group(&paths, &repo, &id, &[2, 3], None).unwrap(),
            [2, 3]
        );
        assert_eq!(group(2), None);
    }

    #[test]
    fn several_cycles_view_from_one_log_text() {
        let (_t, repo, paths) = scratch();
        let first = sketched(&paths, &repo, "First");
        let second = sketched(&paths, &repo, "Second");
        add_entry(&paths, &repo, &first, entry("briefs/a.md", &[])).unwrap();
        add_entry(&paths, &repo, &second, entry("briefs/b.md", &[])).unwrap();
        add_entry(&paths, &repo, &second, entry("briefs/c.md", &[1])).unwrap();
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  aa  arc-start  brief.md",
        );
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:10:00Z  bb  arc-start  brief.md",
        );
        crate::arc::append_arc_stage(
            &paths,
            &repo,
            "bb",
            crate::arc::ArcStage::Implement,
            "sess-b",
            None,
        )
        .unwrap();
        attach(&paths, &repo, &first, 1, "aa").unwrap();
        attach(&paths, &repo, &second, 1, "bb").unwrap();
        log_append(
            &paths,
            &repo,
            "2026-11-01T02:00:00Z  aa  302d43b5d1  joined",
        );

        let log_path = tugtool_core::paths::arc_log_path_at(&paths, &repo);
        let log = fs::read_to_string(&log_path).unwrap();
        let records = cycles(&paths, &repo);
        assert_eq!(records.len(), 2);
        for record in &records {
            assert_eq!(
                view_cycle_in(&log, record),
                view_cycle(&paths, record),
                "the one-text view is the file-reading view"
            );
        }

        let by_id = |id: &str| records.iter().find(|r| r.id == id).unwrap();
        let one = view_cycle_in(&log, by_id(&first));
        assert_eq!(one.landed, 1);
        assert_eq!(one.entries[0].state, EntryState::Joined);
        assert!(one.entries[0].stages.is_empty());
        let two = view_cycle_in(&log, by_id(&second));
        assert_eq!(two.landed, 0);
        assert_eq!(two.entries[0].state, EntryState::Running);
        assert_eq!(two.entries[0].stages[0].session_id, "sess-b");
        assert_eq!(two.entries[1].state, EntryState::Waiting);
    }

    /// A cycle record in the shape written before entries carried a brief
    /// record: briefs by path alone, no listed mark.
    fn old_cycle(paths: &Paths, repo: &Path, id: &str, sketch: &str) -> PathBuf {
        let dir = cycle_root(paths, repo).join(id);
        fs::create_dir_all(&dir).unwrap();
        let json = format!(
            r#"{{
  "id": "{id}",
  "name": "Old",
  "created": "2026-11-01T00:00:00Z",
  "updated": "2026-11-01T00:00:00Z",
  "project_dir": "{}",
  "entries": [
    {{ "n": 1, "brief": "briefs/a.md", "waits": [], "from": ["A"], "added": "2026-11-01T00:00:00Z",
       "arc": {{ "name": "aa", "created": "2026-11-01T00:00:00Z" }} }},
    {{ "n": 2, "brief": "briefs/b.md", "waits": [1], "from": ["A"], "added": "2026-11-01T00:00:00Z" }}
  ],
  "sketches": [
    {{ "letter": "A", "id": "{sketch}", "brief": "briefs/up.md", "added": "2026-11-01T00:00:00Z" }}
  ]
}}
"#,
            repo.display()
        );
        fs::write(dir.join(CYCLE_JSON), json).unwrap();
        dir
    }

    fn work_kinds(paths: &Paths, repo: &Path) -> Vec<WorkKind> {
        work_log::read_lines(
            &fs::read_to_string(work_log::work_log_path(paths, repo)).unwrap_or_default(),
        )
        .into_iter()
        .map(|l| l.kind)
        .collect()
    }

    #[test]
    fn an_old_record_is_brought_forward_once_and_reads_the_same() {
        let (_t, repo, paths) = scratch();
        fs::create_dir_all(repo.join("briefs")).unwrap();
        fs::write(repo.join("briefs/a.md"), "# A\n").unwrap();
        let sketch = record_sketch(&paths, &repo, "old-sketch");
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  aa  arc-start  briefs/a.md",
        );
        let dir = old_cycle(&paths, &repo, "0ddc0de1", &sketch);
        let before = fs::read_to_string(dir.join(CYCLE_JSON)).unwrap();
        let log = fs::read_to_string(tugtool_core::paths::arc_log_path_at(&paths, &repo)).unwrap();
        let old: CycleRecord = serde_json::from_str(&before).unwrap();
        let old_states = entry_states(&log, &old);

        let record = cycles(&paths, &repo).remove(0);
        assert!(
            record
                .entries
                .iter()
                .all(|e| !e.brief_id.is_empty() && e.listed)
        );
        assert!(record.sketches[0].brief_id.is_some());
        assert_eq!(entry_states(&log, &record), old_states);
        let after = fs::read_to_string(dir.join(CYCLE_JSON)).unwrap();
        assert_ne!(after, before, "the record is written brought forward");
        assert!(after.contains("\"brief_id\""));
        assert_eq!(
            fs::read_to_string(repo.join("briefs/a.md")).unwrap(),
            "# A\n"
        );

        let minted = crate::brief::briefs(&paths, &repo).len();
        assert_eq!(minted, 3, "one record for each brief named");
        let again = cycles(&paths, &repo).remove(0);
        assert_eq!(again.entries, record.entries);
        assert_eq!(
            crate::brief::briefs(&paths, &repo).len(),
            minted,
            "a second read mints nothing"
        );
    }

    #[test]
    fn a_brief_renamed_before_it_had_a_record_relinks_where_it_went() {
        use crate::ops::test_support::{commit_all, git, init_git_repo};
        let (_t, repo, paths) = scratch();
        init_git_repo(&repo);
        let body = "# B\n\nLine one.\nLine two.\nLine three.\nLine four.\nLine five.\n";
        fs::create_dir_all(repo.join("briefs")).unwrap();
        fs::write(repo.join("briefs/b.md"), body).unwrap();
        commit_all(&repo, "Add the brief");
        git(&repo, &["mv", "briefs/b.md", "briefs/b-renamed.md"]);
        commit_all(&repo, "Rename the brief");

        let sketch = record_sketch(&paths, &repo, "renamed-sketch");
        old_cycle(&paths, &repo, "0ddc0de3", &sketch);
        let record = cycles(&paths, &repo).remove(0);
        let two = record.entry(2).unwrap();
        assert_eq!(two.brief, "briefs/b-renamed.md");
        let found = crate::brief::resolve(&paths, &repo, "briefs/b-renamed.md").unwrap();
        assert_eq!(found.id, two.brief_id);
    }

    #[test]
    fn an_arc_log_note_in_another_spelling_of_the_root_names_the_brief() {
        let (t, repo, _paths) = scratch();
        let alias = t.path().join("alias");
        std::os::unix::fs::symlink(&repo, &alias).unwrap();
        let note = alias.join("briefs/a.md");
        let log = format!("2026-11-01T00:00:00Z  aa  arc-start  {}\n", note.display());
        assert!(is_arcs_brief(&repo, &log, "briefs/a.md"));
        assert!(!is_arcs_brief(&repo, &log, "briefs/b.md"));
        let plain = "2026-11-01T00:00:00Z  aa  arc-start  ./briefs/a.md\n";
        assert!(is_arcs_brief(&repo, plain, "briefs/a.md"));
    }

    #[test]
    fn a_record_another_holds_is_brought_forward_in_memory_only() {
        let (_t, repo, paths) = scratch();
        let sketch = record_sketch(&paths, &repo, "held-sketch");
        let dir = old_cycle(&paths, &repo, "0ddc0de2", &sketch);
        let before = fs::read_to_string(dir.join(CYCLE_JSON)).unwrap();
        let held = hold(&dir, CYCLE_LOCK, LockMode::Wait).unwrap();
        let record = std::thread::scope(|scope| {
            scope
                .spawn(|| cycles(&paths, &repo).remove(0))
                .join()
                .unwrap()
        });
        assert!(record.entries.iter().all(|e| !e.brief_id.is_empty()));
        assert_eq!(fs::read_to_string(dir.join(CYCLE_JSON)).unwrap(), before);
        drop(held);
    }

    #[test]
    fn queue_names_an_arc_once_and_after_becomes_a_wait() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap();
        let by = By {
            session: Some("sess-q".into()),
            turn: Some(4),
            privacy: Privacy::Public,
            segments: Vec::new(),
        };
        let first = queue_arc(
            &paths,
            &repo,
            QueueArc {
                arc: "first-arc",
                brief: "briefs/a.md",
                cycle: None,
                label: Some("The first"),
                waits: Vec::new(),
                after: None,
                from: Vec::new(),
                by: &by,
            },
        )
        .unwrap();
        assert_eq!(
            (first.n, first.outcome),
            (Some(1), Outcome::Named),
            "the free entry is named"
        );

        let second = queue_arc(
            &paths,
            &repo,
            QueueArc {
                arc: "second-arc",
                brief: "briefs/b.md",
                cycle: Some(&id),
                label: None,
                waits: Vec::new(),
                after: Some("first-arc"),
                from: vec!["A".into()],
                by: &by,
            },
        )
        .unwrap();
        assert_eq!((second.n, second.outcome), (Some(2), Outcome::Added));
        let record = cycles(&paths, &repo).remove(0);
        let e = record.entry(2).unwrap();
        assert_eq!(e.arc_name.as_deref(), Some("second-arc"));
        assert!(e.listed);
        assert_eq!(e.waits, [1]);
        assert_eq!(e.from, ["A"]);
        assert_eq!(
            e.stated_by,
            Some(StatedBy {
                extra: Extra::new(),
                session: "sess-q".into(),
                turn: Some(4),
                added: true,
            })
        );
        assert_eq!(record.entry(1).unwrap().label.as_deref(), Some("The first"));

        let again = queue_arc(
            &paths,
            &repo,
            QueueArc {
                arc: "second-arc",
                brief: "briefs/b.md",
                cycle: None,
                label: None,
                waits: Vec::new(),
                after: None,
                from: Vec::new(),
                by: &by,
            },
        );
        assert!(matches!(again, Err(ArcError::Refused(m)) if m.contains("already queued")));

        // Every arc has a brief of its own: a third name on the first arc's
        // brief is refused, and nothing is written.
        let before = cycles(&paths, &repo).remove(0);
        let third = queue_arc(
            &paths,
            &repo,
            QueueArc {
                arc: "third-arc",
                brief: "briefs/a.md",
                cycle: Some(&id),
                label: None,
                waits: Vec::new(),
                after: None,
                from: vec!["A".into()],
                by: &by,
            },
        );
        assert!(
            matches!(&third, Err(ArcError::Refused(m)) if m.contains("already carries arc first-arc (entry 1 of cycle")),
            "{third:?}"
        );
        assert_eq!(cycles(&paths, &repo).remove(0), before);
        let queued = work_kinds(&paths, &repo)
            .into_iter()
            .filter(|k| *k == WorkKind::ArcQueued)
            .count();
        assert_eq!(queued, 2);
    }

    fn place<'a>(arc: &'a str, brief: &'a str, by: &'a By) -> PlaceArc<'a> {
        PlaceArc {
            arc,
            brief,
            sketch: None,
            name: None,
            by,
        }
    }

    #[test]
    fn place_fills_the_entry_queued_by_name_and_refuses_another_brief() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap();
        add_entry(&paths, &repo, &id, entry("briefs/b.md", &[])).unwrap();
        let by = By::none();
        let queued = QueueArc {
            arc: "named-arc",
            brief: "briefs/b.md",
            cycle: Some(&id),
            label: None,
            waits: Vec::new(),
            after: None,
            from: Vec::new(),
            by: &by,
        };
        queue_arc(&paths, &repo, queued).unwrap();

        log_append(
            &paths,
            &repo,
            "2026-11-02T00:00:00Z  named-arc  arc-start  briefs/b.md",
        );
        let wrong = place_arc(&paths, &repo, place("named-arc", "briefs/a.md", &by));
        assert!(
            matches!(&wrong, Err(ArcError::Refused(m)) if m.contains("briefs/b.md") && m.contains("briefs/a.md")),
            "{wrong:?}"
        );
        let filled = place_arc(&paths, &repo, place("named-arc", "briefs/b.md", &by)).unwrap();
        assert_eq!((filled.n, filled.outcome), (Some(2), Outcome::Filled));
        let again = place_arc(&paths, &repo, place("named-arc", "briefs/b.md", &by)).unwrap();
        assert_eq!((again.n, again.outcome), (Some(2), Outcome::Already));
        let record = cycles(&paths, &repo).remove(0);
        assert!(
            record.entry(1).unwrap().arc.is_none(),
            "the free entry is untouched"
        );
    }

    #[test]
    fn queue_refuses_a_brief_its_joined_arc_carries_even_under_the_same_name() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap();
        let by = By::none();
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  alpha  arc-start  briefs/a.md",
        );
        place_arc(&paths, &repo, place("alpha", "briefs/a.md", &by)).unwrap();
        log_append(&paths, &repo, "2026-11-01T01:00:00Z  alpha  abc123  joined");
        let before = cycles(&paths, &repo).remove(0);

        let again = queue_arc(
            &paths,
            &repo,
            QueueArc {
                arc: "alpha",
                brief: "briefs/a.md",
                cycle: None,
                label: None,
                waits: Vec::new(),
                after: None,
                from: Vec::new(),
                by: &by,
            },
        );
        assert!(
            matches!(&again, Err(ArcError::Refused(m)) if m.contains("already carries arc alpha")),
            "a landed brief run again is a second arc: {again:?}"
        );
        assert_eq!(
            cycles(&paths, &repo).remove(0),
            before,
            "nothing is written"
        );
    }

    /// Write `text` as the brief at `rel` in `repo`, and its copy as arc
    /// `arc`'s `brief.md`, as the `/arc` door copies a handed-in brief.
    fn door_copy(repo: &Path, rel: &str, text: &str, arc: &str, copy: &str) {
        let file = repo.join(rel);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, text).unwrap();
        let dir = documents_dir(repo, arc);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("brief.md"), copy).unwrap();
    }

    fn door_refusal(paths: &Paths, repo: &Path, arc: &str) -> String {
        match crate::ops::open_arc(paths, repo, arc) {
            Err(ArcError::Refused(m)) => {
                assert!(
                    crate::arc::read_arc(paths, repo, arc).is_none(),
                    "a refused opening writes no arc-start"
                );
                m
            }
            other => panic!("expected the door to refuse {arc}: {other:?}"),
        }
    }

    #[test]
    fn the_door_refuses_a_brief_queued_for_another_arc_and_opens_its_own() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        let by = By::none();
        door_copy(&repo, "briefs/x.md", "# X\n", "beta", "# X\n");
        queue_arc(
            &paths,
            &repo,
            QueueArc {
                arc: "alpha",
                brief: "briefs/x.md",
                cycle: Some(&id),
                label: None,
                waits: Vec::new(),
                after: None,
                from: vec!["A".into()],
                by: &by,
            },
        )
        .unwrap();

        let refused = door_refusal(&paths, &repo, "beta");
        assert!(
            refused.contains("its brief already carries arc 'alpha' (entry 1 of cycle"),
            "{refused}"
        );
        assert!(
            refused.ends_with(", or open the queued arc as /arc alpha"),
            "{refused}"
        );

        let dir = documents_dir(&repo, "alpha");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("brief.md"), "# X\n").unwrap();
        assert!(
            crate::ops::open_arc(&paths, &repo, "alpha")
                .unwrap()
                .started
        );
    }

    #[test]
    fn the_door_knows_a_brief_by_its_id_line_and_refuses_the_arc_it_carries() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        add_entry(&paths, &repo, &id, entry("briefs/y.md", &[])).unwrap();
        let brief_id = cycles(&paths, &repo)[0].entries[0].brief_id.clone();
        assert!(!brief_id.is_empty(), "the entry is stamped with its brief");
        let by = By::none();
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  alpha  arc-start  briefs/y.md",
        );
        place_arc(&paths, &repo, place("alpha", "briefs/y.md", &by)).unwrap();
        // The copy's bytes differ from the file; its id line is what names it.
        let copy = format!("<!-- tug-brief: {brief_id} -->\n# Y, edited since\n");
        door_copy(&repo, "briefs/y.md", "# Y\n", "beta", &copy);

        let refused = door_refusal(&paths, &repo, "beta");
        assert_eq!(
            refused,
            format!(
                "arc 'beta' cannot open: its brief already carries arc 'alpha' (entry 1 of cycle {id}); write a brief of its own for this piece with /tugplug:brief"
            )
        );
    }

    #[test]
    fn the_door_opens_on_a_brief_whose_arc_was_discarded() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        add_entry(&paths, &repo, &id, entry("briefs/z.md", &[])).unwrap();
        let by = By::none();
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  alpha  arc-start  briefs/z.md",
        );
        place_arc(&paths, &repo, place("alpha", "briefs/z.md", &by)).unwrap();
        door_copy(&repo, "briefs/z.md", "# Z\n", "beta", "# Z\n");
        assert!(door_refusal(&paths, &repo, "beta").contains("carries arc 'alpha'"));

        log_append(&paths, &repo, "2026-11-01T01:00:00Z  alpha  discarded");
        let dir = documents_dir(&repo, "alpha");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("brief.md"), "# Z\n").unwrap();
        assert!(
            crate::ops::open_arc(&paths, &repo, "alpha")
                .unwrap()
                .started
        );
        assert!(crate::ops::open_arc(&paths, &repo, "beta").unwrap().started);
    }

    #[test]
    fn the_door_refuses_a_landed_brief_run_again_under_its_own_name() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        add_entry(&paths, &repo, &id, entry("briefs/w.md", &[])).unwrap();
        let by = By::none();
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  alpha  arc-start  briefs/w.md",
        );
        place_arc(&paths, &repo, place("alpha", "briefs/w.md", &by)).unwrap();
        log_append(&paths, &repo, "2026-11-01T01:00:00Z  alpha  abc123  joined");
        door_copy(&repo, "briefs/w.md", "# W\n", "alpha", "# W\n");
        let log = tugtool_core::paths::arc_log_path_at(&paths, &repo);
        let before = fs::read_to_string(&log).unwrap();

        let refused = door_refusal(&paths, &repo, "alpha");
        assert!(refused.contains("already carries arc 'alpha'"), "{refused}");
        assert_eq!(fs::read_to_string(&log).unwrap(), before, "no arc-start");
    }

    #[test]
    fn the_door_opens_on_a_brief_no_entry_carries() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        add_entry(&paths, &repo, &id, entry("briefs/v.md", &[])).unwrap();
        let by = By::none();
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  alpha  arc-start  briefs/v.md",
        );
        place_arc(&paths, &repo, place("alpha", "briefs/v.md", &by)).unwrap();
        door_copy(&repo, "briefs/v.md", "# V\n", "beta", "# Written by hand\n");
        assert!(crate::ops::open_arc(&paths, &repo, "beta").unwrap().started);
    }

    #[test]
    fn an_arc_placed_on_a_worktree_spelling_of_its_brief_joins_the_briefs_cycle() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap();
        let by = By::none();
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  looks  arc-start  .tug/worktrees/other/briefs/a.md",
        );
        let placed = place_arc(
            &paths,
            &repo,
            place("looks", ".tug/worktrees/other/briefs/a.md", &by),
        )
        .unwrap();
        assert_eq!(
            (placed.cycle.as_str(), placed.n, placed.outcome),
            (id.as_str(), Some(1), Outcome::Filled)
        );
        assert_eq!(cycles(&paths, &repo).len(), 1, "no cycle of its own");
        assert_eq!(crate::brief::briefs(&paths, &repo).len(), 1);
    }

    #[test]
    fn place_adds_an_unlisted_entry_for_a_brief_run_again_and_starts_a_cycle_of_one() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap();
        let by = By::none();
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  aa  arc-start  briefs/a.md",
        );
        assert_eq!(
            place_arc(&paths, &repo, place("aa", "briefs/a.md", &by))
                .unwrap()
                .outcome,
            Outcome::Filled
        );
        log_append(&paths, &repo, "2026-11-01T01:00:00Z  aa  abc123  joined");

        log_append(
            &paths,
            &repo,
            "2026-11-02T00:00:00Z  again  arc-start  briefs/a.md",
        );
        let rerun = place_arc(&paths, &repo, place("again", "briefs/a.md", &by)).unwrap();
        assert_eq!((rerun.n, rerun.outcome), (Some(2), Outcome::Added));
        let record = cycles(&paths, &repo).remove(0);
        let e = record.entry(2).unwrap();
        assert!(!e.listed && e.waits.is_empty());
        assert_eq!(e.from, ["A"]);
        let view = view_cycle(&paths, &record);
        assert_eq!(
            (view.run_landed, view.run_total),
            (1, 1),
            "the rerun is not counted"
        );

        let fresh = record_sketch(&paths, &repo, "fresh-sketch");
        log_append(
            &paths,
            &repo,
            "2026-11-03T00:00:00Z  lone  arc-start  briefs/lone.md",
        );
        let refused = place_arc(&paths, &repo, place("lone", "briefs/lone.md", &by));
        assert!(matches!(refused, Err(ArcError::Refused(m)) if m.contains("sketch")));
        let started = place_arc(
            &paths,
            &repo,
            PlaceArc {
                sketch: Some(&fresh),
                name: Some("Lone"),
                ..place("lone", "briefs/lone.md", &by)
            },
        )
        .unwrap();
        assert_eq!((started.n, started.outcome), (Some(1), Outcome::Started));
        assert_eq!(started.name, "Lone");
        let lone = find_cycle(&paths, &started.cycle).remove(0).1;
        assert!(lone.entry(1).unwrap().listed);
        assert_eq!(lone.entry(1).unwrap().arc_name.as_deref(), Some("lone"));
    }

    #[test]
    fn place_brief_adds_listed_work_once_and_links_an_unplaced_brief() {
        let (_t, repo, paths) = scratch();
        fs::create_dir_all(repo.join("briefs")).unwrap();
        fs::write(repo.join("briefs/next.md"), "# Next\n").unwrap();
        fs::write(repo.join("briefs/up.md"), "# Up\n").unwrap();
        let id = sketched(&paths, &repo, "C");
        let sketch = cycles(&paths, &repo).remove(0).sketches[0].id.clone();
        let by = By::none();
        let req = PlaceBrief {
            brief: "briefs/next.md",
            sketch: Some(&sketch),
            from_brief: Some("briefs/up.md"),
            propose: None,
            cycle: None,
            name: None,
            waits: Vec::new(),
            waits_on: Vec::new(),
            note: None,
            entry: None,
            by: &by,
        };
        let first = place_brief(&paths, &repo, req.clone()).unwrap();
        assert_eq!(
            (first.cycle.as_str(), first.n, first.outcome),
            (id.as_str(), Some(1), Outcome::Linked)
        );
        let record = cycles(&paths, &repo).remove(0);
        assert!(record.entry(1).unwrap().listed);
        assert_eq!(record.sketches[0].brief.as_deref(), Some("briefs/up.md"));
        assert!(
            crate::brief::id_line(&fs::read_to_string(repo.join("briefs/next.md")).unwrap())
                .is_some(),
            "the brief skill's verb writes the id line"
        );
        assert_eq!(
            fs::read_to_string(repo.join("briefs/up.md")).unwrap(),
            "# Up\n"
        );

        let again = place_brief(&paths, &repo, req).unwrap();
        assert_eq!((again.n, again.outcome), (Some(1), Outcome::Already));
        assert_eq!(cycles(&paths, &repo).remove(0).entries.len(), 1);
    }

    #[test]
    fn a_brief_recorded_again_while_its_entry_is_queued_adds_no_entry() {
        let (_t, repo, paths) = scratch();
        fs::create_dir_all(repo.join("briefs")).unwrap();
        fs::write(repo.join("briefs/next.md"), "# Next\n").unwrap();
        let id = sketched(&paths, &repo, "C");
        let sketch = cycles(&paths, &repo).remove(0).sketches[0].id.clone();
        let by = By::none();
        let req = PlaceBrief {
            brief: "briefs/next.md",
            sketch: Some(&sketch),
            from_brief: None,
            propose: None,
            cycle: None,
            name: None,
            waits: Vec::new(),
            waits_on: Vec::new(),
            note: None,
            entry: None,
            by: &by,
        };
        let first = place_brief(&paths, &repo, req.clone()).unwrap();
        assert_eq!(first.n, Some(1));
        queue_arc(
            &paths,
            &repo,
            QueueArc {
                arc: "next",
                brief: "briefs/next.md",
                cycle: Some(&id),
                label: None,
                waits: Vec::new(),
                after: None,
                from: Vec::new(),
                by: &by,
            },
        )
        .unwrap();

        // The brief is settled and recorded again before its arc opens.
        let again = place_brief(&paths, &repo, req.clone()).unwrap();
        assert_eq!((again.n, again.outcome), (Some(1), Outcome::Already));
        assert_eq!(cycles(&paths, &repo).remove(0).entries.len(), 1);

        // The arc opens on the one entry there is.
        log_append(
            &paths,
            &repo,
            "2026-11-02T00:00:00Z  next  arc-start  briefs/next.md",
        );
        let filled = place_arc(&paths, &repo, place("next", "briefs/next.md", &by)).unwrap();
        assert_eq!((filled.n, filled.outcome), (Some(1), Outcome::Filled));

        // Recorded once more with its arc open, it is still that entry.
        let open = place_brief(&paths, &repo, req.clone()).unwrap();
        assert_eq!((open.n, open.outcome), (Some(1), Outcome::Already));

        // Recorded after the arc joined, it is a brief to run again.
        log_append(&paths, &repo, "2026-11-02T01:00:00Z  next  abc1234  joined");
        let rerun = place_brief(&paths, &repo, req).unwrap();
        assert_eq!((rerun.n, rerun.outcome), (Some(2), Outcome::Added));
    }

    #[test]
    fn place_brief_with_nothing_to_come_from_starts_no_cycle() {
        let (_t, repo, paths) = scratch();
        fs::create_dir_all(repo.join("briefs")).unwrap();
        fs::write(repo.join("briefs/next.md"), "# Next\n").unwrap();
        fs::write(repo.join("briefs/up.md"), "# Up\n").unwrap();
        let by = By::none();
        let refused = place_brief(
            &paths,
            &repo,
            PlaceBrief {
                brief: "briefs/next.md",
                sketch: None,
                from_brief: Some("briefs/up.md"),
                propose: None,
                cycle: None,
                name: Some("Nowhere"),
                waits: Vec::new(),
                waits_on: Vec::new(),
                note: None,
                entry: None,
                by: &by,
            },
        );
        assert!(refused.is_err(), "a new cycle needs a sketch for its entry");
        assert!(
            cycles(&paths, &repo).is_empty(),
            "the refusal leaves no empty cycle"
        );
    }

    #[test]
    fn a_refused_brief_record_changes_nothing() {
        let (_t, repo, paths) = scratch();
        fs::create_dir_all(repo.join("briefs")).unwrap();
        fs::write(repo.join("briefs/next.md"), "# Next\n").unwrap();
        fs::write(
            repo.join("briefs/ask.md"),
            "# Ask\n\n## Exit\n\n**A design spike.**\n",
        )
        .unwrap();
        fs::write(repo.join("briefs/up.md"), "# Up\n").unwrap();
        let id = sketched(&paths, &repo, "C");
        add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap();
        let sketch = cycles(&paths, &repo).remove(0).sketches[0].id.clone();
        let fresh = record_sketch(&paths, &repo, "fresh-sketch");
        let by = By::none();
        let base = PlaceBrief {
            brief: "briefs/next.md",
            sketch: Some(&sketch),
            from_brief: None,
            propose: None,
            cycle: None,
            name: None,
            waits: Vec::new(),
            waits_on: Vec::new(),
            note: None,
            entry: None,
            by: &by,
        };
        let refusals = [
            (
                "no name for a new cycle",
                PlaceBrief {
                    sketch: Some(&fresh),
                    ..base.clone()
                },
            ),
            (
                "no sketch, after another brief",
                PlaceBrief {
                    sketch: None,
                    from_brief: Some("briefs/up.md"),
                    ..base.clone()
                },
            ),
            (
                "a sketch that is not there",
                PlaceBrief {
                    sketch: Some("00ff00ff"),
                    cycle: Some(&id),
                    ..base.clone()
                },
            ),
            (
                "a cycle that is not there",
                PlaceBrief {
                    cycle: Some("00ff00ff"),
                    ..base.clone()
                },
            ),
            (
                "a wait on no entry",
                PlaceBrief {
                    waits: vec![9],
                    ..base.clone()
                },
            ),
            (
                "a wait on no entry, named as a record",
                PlaceBrief {
                    waits_on: vec![crate::waits::Wait::Entry(id.clone(), 9)],
                    ..base.clone()
                },
            ),
            (
                "a spike's wait on no entry",
                PlaceBrief {
                    brief: "briefs/ask.md",
                    waits_on: vec![crate::waits::Wait::Entry(id.clone(), 9)],
                    ..base.clone()
                },
            ),
            (
                "an entry that is no stub",
                PlaceBrief {
                    entry: Some(1),
                    ..base.clone()
                },
            ),
            (
                "a proposal for the first sketch",
                PlaceBrief {
                    propose: Some("It stands apart."),
                    ..base.clone()
                },
            ),
        ];
        let state = cycle_root(&paths, &repo).parent().unwrap().to_path_buf();
        let before = (files_under(&repo), files_under(&state));
        for (why, req) in refusals {
            let refused = place_brief(&paths, &repo, req);
            assert!(
                matches!(refused, Err(ArcError::Refused(_))),
                "{why}: {refused:?}"
            );
            assert_eq!(before, (files_under(&repo), files_under(&state)), "{why}");
        }

        // The same request with nothing to refuse writes one id everywhere.
        let placed = place_brief(&paths, &repo, base).unwrap();
        let text = fs::read_to_string(repo.join("briefs/next.md")).unwrap();
        let line = crate::brief::id_line(&text).unwrap();
        let record = cycles(&paths, &repo).remove(0);
        assert_eq!(record.entry(placed.n.unwrap()).unwrap().brief_id, line);
        assert_eq!(
            crate::brief::brief_here(&paths, &repo, line).unwrap().path,
            "briefs/next.md"
        );
    }

    #[test]
    fn another_checkouts_brief_is_recorded_there_and_its_entry_names_the_checkout() {
        let (temp, repo, paths) = scratch();
        let other = temp.path().join("other");
        for root in [&repo, &other] {
            fs::create_dir_all(root.join("briefs")).unwrap();
            crate::ops::test_support::init_git_repo(root);
        }
        fs::write(other.join("briefs/theirs.md"), "# Theirs\n").unwrap();
        let by = By::none();
        crate::brief::record(&paths, &other, "briefs/theirs.md", &[], &by).unwrap();
        let id = sketched(&paths, &repo, "C");
        let sketch = cycles(&paths, &repo).remove(0).sketches[0].id.clone();
        let theirs = other.join("briefs/theirs.md");

        let snapshot = || {
            (
                files_under(&other.join("briefs")),
                files_under(&crate::brief::brief_root(&paths, &repo)),
                files_under(&crate::brief::brief_root(&paths, &other)),
                files_under(&cycle_root(&paths, &repo)),
            )
        };
        let place = |brief: &Path, waits: Vec<u32>| {
            place_brief(
                &paths,
                &repo,
                PlaceBrief {
                    brief: brief.to_str().unwrap(),
                    sketch: Some(&sketch),
                    from_brief: None,
                    propose: None,
                    cycle: Some(&id),
                    name: None,
                    waits,
                    waits_on: Vec::new(),
                    note: None,
                    entry: None,
                    by: &by,
                },
            )
        };

        // Refused, with nothing written: no file, no checkout, a bad wait.
        fs::write(temp.path().join("loose.md"), "# Loose\n").unwrap();
        let before = snapshot();
        for (brief, waits, why) in [
            (other.join("briefs/none.md"), vec![], "no brief at"),
            (
                temp.path().join("loose.md"),
                vec![],
                "no project's checkout",
            ),
            (theirs.clone(), vec![9], "9"),
        ] {
            let err = place(&brief, waits).unwrap_err();
            assert!(matches!(err, ArcError::Refused(_)), "{err:?}");
            assert!(err.to_string().contains(why), "{err}");
            assert_eq!(before, snapshot());
        }

        // Accepted: the record it already has, in its own store, and an
        // entry that names the checkout.
        let known = crate::brief::resolve(&paths, &other, "briefs/theirs.md").unwrap();
        assert_eq!(place(&theirs, vec![]).unwrap().n, Some(1));
        let after = snapshot();
        assert_eq!((&before.0, &before.1), (&after.0, &after.1));
        let there = project_dir_of(&other);
        let record = load(&paths, &repo, &id).unwrap();
        let held = record.entry(1).unwrap();
        assert_eq!(
            (held.brief.as_str(), &held.brief_id, held.project.as_deref()),
            ("briefs/theirs.md", &known.id, Some(there.as_str()))
        );
        assert_eq!(held.brief_file(&repo), Path::new(&there).join(&held.brief));
        assert!(
            crate::brief::brief_here(&paths, &other, &known.id)
                .unwrap()
                .sketches
                .contains(&sketch)
        );
        assert_eq!(
            find_by_brief(&paths, &repo, theirs.to_str().unwrap())
                .unwrap()
                .n,
            Some(1)
        );
        // Again is the same entry, and the cycle's own brief names no project.
        assert_eq!(place(&theirs, vec![]).unwrap().n, Some(1));
        add_entry(&paths, &repo, &id, entry("briefs/mine.md", &[1])).unwrap();
        let record = load(&paths, &repo, &id).unwrap();
        let mine = serde_json::to_value(record.entry(2).unwrap()).unwrap();
        assert!(mine.get("project").is_none(), "{mine}");
        assert!(chain_breaks(&record).is_empty());

        // Renamed there, the entry here follows.
        fs::rename(&theirs, other.join("briefs/moved.md")).unwrap();
        crate::brief::rename(&paths, &known.id, "briefs/moved.md", true, &by).unwrap();
        let record = load(&paths, &repo, &id).unwrap();
        let held = record.entry(1).unwrap();
        assert_eq!(
            (held.brief.as_str(), held.project.as_deref()),
            ("briefs/moved.md", Some(there.as_str()))
        );
    }

    #[test]
    fn an_arc_finds_its_entry_on_another_projects_cycle() {
        let (temp, repo, paths) = scratch();
        let other = temp.path().join("other");
        let third = temp.path().join("third");
        for root in [&repo, &other, &third] {
            fs::create_dir_all(root.join("briefs")).unwrap();
            crate::ops::test_support::init_git_repo(root);
        }
        for name in ["first", "loose"] {
            let text = format!("# The {name} one\n");
            fs::write(other.join(format!("briefs/{name}.md")), text).unwrap();
        }
        fs::write(repo.join("briefs/second.md"), "# Second\n").unwrap();
        fs::write(third.join("briefs/apart.md"), "# Apart\n").unwrap();
        let by = By::none();
        let queue = |root: &Path, cycle: &str, arc: &str, brief: &str, waits: Vec<u32>| {
            queue_arc(
                &paths,
                root,
                QueueArc {
                    arc,
                    brief,
                    cycle: Some(cycle),
                    label: None,
                    waits,
                    after: None,
                    from: vec!["A".into()],
                    by: &by,
                },
            )
            .unwrap()
        };
        let at = |name: &str| format!("{}/briefs/{name}.md", other.display());

        // One cycle here: the first entry is the other project's work, and
        // the second, this project's, waits on it.
        let id = sketched(&paths, &repo, "Both");
        queue(&repo, &id, "first", &at("first"), vec![]);
        queue(&repo, &id, "second", "briefs/second.md", vec![1]);
        add_entry(&paths, &repo, &id, entry(&at("loose"), &[])).unwrap();

        // A third project's cycle has the same arc name queued on a brief of
        // its own, and once held the first brief, so its record is read.
        let far = sketched(&paths, &third, "Far");
        queue(&third, &far, "first", "briefs/apart.md", vec![]);
        let given_up = add_entry(&paths, &third, &far, entry(&at("first"), &[])).unwrap();
        drop_item(&paths, &third, &far, &given_up.to_string()).unwrap();

        // The door opens the arc its brief is queued for, and refuses one
        // under another name, though no cycle is in that project.
        let door = |arc: &str| {
            let docs = documents_dir(&other, arc);
            fs::create_dir_all(&docs).unwrap();
            fs::copy(other.join("briefs/first.md"), docs.join("brief.md")).unwrap();
            crate::ops::open_arc_by(&paths, &other, arc, &by, None)
        };
        let err = door("stranger").unwrap_err().to_string();
        assert!(err.contains("already carries arc 'first'"), "{err}");
        door("first").unwrap();

        let states = || {
            view_cycle(&paths, &load(&paths, &repo, &id).unwrap())
                .entries
                .iter()
                .map(|e| e.state)
                .collect::<Vec<_>>()
        };
        use EntryState::{Joined, Ready, Running, Waiting};
        assert_eq!(states(), [Ready, Waiting, Ready]);
        let untouched = files_under(&cycle_root(&paths, &third).join(&far));
        let put = |arc: &str, brief: &str| {
            let placed = place_arc(&paths, &other, place(arc, brief, &by)).unwrap();
            assert_eq!(placed.cycle, id);
            (placed.n, placed.outcome)
        };
        assert_eq!(
            put("first", "briefs/first.md"),
            (Some(1), Outcome::Filled),
            "matched by the brief's record"
        );
        assert_eq!(
            put("first", "briefs/first.md"),
            (Some(1), Outcome::Already),
            "asked again, nothing moves"
        );
        assert_eq!(states(), [Running, Waiting, Ready]);
        assert!(cycles(&paths, &other).is_empty(), "no cycle of its own");
        // Open work reads the arc as carried in the project it runs in, and
        // an arc of the same name in the cycle's own as carried by nothing.
        log_append(
            &paths,
            &repo,
            "2026-11-02T00:00:00Z  first  arc-start  brief.md",
        );
        let loose = |root: &Path| {
            crate::open_work::open_work(&paths, root, &root.join("briefs"))
                .items
                .into_iter()
                .filter(|i| i.kind == crate::open_work::ItemKind::Arc)
                .map(|i| i.what)
                .collect::<Vec<_>>()
        };
        assert_eq!(loose(&other), Vec::<String>::new());
        assert!(loose(&repo).contains(&"first".to_string()));
        let all = all_cycles(&paths);
        let all: Vec<&CycleRecord> = all.iter().collect();
        assert_eq!(
            unattached_arcs_in(&arc_log_text(&paths, &other), &project_dir_of(&other), &all),
            []
        );

        // An entry nobody queued takes the arc too.
        log_append(
            &paths,
            &other,
            "2026-11-02T00:00:00Z  loose  arc-start  brief.md",
        );
        assert_eq!(put("loose", "briefs/loose.md"), (Some(3), Outcome::Filled));

        // Landing in the other project makes the entry that waits ready.
        log_append(
            &paths,
            &other,
            "2099-11-01T01:00:00Z  first  302d43b5d1  joined",
        );
        assert_eq!(states(), [Joined, Ready, Running]);

        assert_eq!(
            untouched,
            files_under(&cycle_root(&paths, &third).join(&far)),
            "the unrelated project's cycle is not written"
        );
    }

    #[test]
    fn an_arc_opened_on_another_projects_brief_goes_on_the_cycle_there() {
        let (temp, repo, paths) = scratch();
        let site = temp.path().join("site");
        for root in [&repo, &site] {
            fs::create_dir_all(root.join("briefs")).unwrap();
            crate::ops::test_support::init_git_repo(root);
        }
        fs::write(repo.join("briefs/page.md"), "# Page\n").unwrap();
        let by = By::none();
        let id = sketched(&paths, &repo, "C");
        add_entry(&paths, &repo, &id, entry("briefs/page.md", &[])).unwrap();
        log_append(
            &paths,
            &site,
            "2026-11-02T00:00:00Z  page  arc-start  brief.md",
        );
        let brief = repo.join("briefs/page.md").display().to_string();
        let placed = place_arc(&paths, &site, place("page", &brief, &by)).unwrap();
        assert_eq!((placed.cycle, placed.n), (id.clone(), Some(1)));
        let link = load(&paths, &repo, &id).unwrap().entries.remove(0).arc;
        assert_eq!(link.unwrap().project, Some(project_dir_of(&site)));

        // With a cycle of the arc's own project holding the brief, it is
        // that one: the arc's project is read first.
        fs::write(repo.join("briefs/post.md"), "# Post\n").unwrap();
        let brief = repo.join("briefs/post.md").display().to_string();
        let near = sketched(&paths, &site, "Site");
        add_entry(&paths, &site, &near, entry(&brief, &[])).unwrap();
        log_append(
            &paths,
            &site,
            "2026-11-03T00:00:00Z  post  arc-start  brief.md",
        );
        for outcome in [Outcome::Filled, Outcome::Already] {
            let placed = place_arc(&paths, &site, place("post", &brief, &by)).unwrap();
            assert_eq!((placed.cycle, placed.outcome), (near.clone(), outcome));
        }
    }

    #[test]
    fn an_arc_is_queued_on_another_checkouts_brief() {
        let (temp, repo, paths) = scratch();
        let other = temp.path().join("other");
        for root in [&repo, &other] {
            fs::create_dir_all(root.join("briefs")).unwrap();
            crate::ops::test_support::init_git_repo(root);
        }
        fs::write(other.join("briefs/new.md"), "# New\n").unwrap();
        fs::write(other.join("briefs/taken.md"), "# Taken\n").unwrap();
        fs::write(
            other.join("briefs/ask.md"),
            "# Which way?\n\n## Exit\n\nA code spike, in `spikes/ask`.\n",
        )
        .unwrap();
        let by = By::none();
        let id = sketched(&paths, &repo, "C");
        let queue = |root: &Path, cycle: &str, arc: &str, brief: &str| {
            queue_arc(
                &paths,
                root,
                QueueArc {
                    arc,
                    brief,
                    cycle: Some(cycle),
                    label: None,
                    waits: Vec::new(),
                    after: None,
                    from: vec!["A".into()],
                    by: &by,
                },
            )
        };
        let at = |name: &str| other.join("briefs").join(name).display().to_string();
        let there = project_dir_of(&other);

        // One nobody recorded is recorded where it lies, and only there.
        assert_eq!(queue(&repo, &id, "one", &at("new.md")).unwrap().n, Some(1));
        let record = load(&paths, &repo, &id).unwrap();
        let held = record.entry(1).unwrap();
        assert_eq!(held.project.as_deref(), Some(there.as_str()));
        assert!(crate::brief::brief_here(&paths, &other, &held.brief_id).is_some());
        assert!(crate::brief::briefs(&paths, &repo).is_empty());

        // A brief carries one arc, whichever project's cycle names it.
        let far = sketched(&paths, &other, "Theirs");
        queue(&other, &far, "first", "briefs/taken.md").unwrap();
        for (arc, name) in [("two", "new.md"), ("second", "taken.md")] {
            let err = queue(&repo, &id, arc, &at(name)).unwrap_err();
            assert!(err.to_string().contains("already carries arc"), "{err}");
        }
        for bad in [at("none.md"), "/nowhere/x.md".to_string()] {
            assert!(matches!(
                queue(&repo, &id, "bad", &bad),
                Err(ArcError::Refused(_))
            ));
        }

        // A question's brief makes a spike of the cycle's own project, which
        // names the brief from there.
        let err = queue(&repo, &id, "ask", &at("ask.md")).unwrap_err();
        assert!(err.to_string().contains("spike"), "{err}");
        let n = add_entry(&paths, &repo, &id, entry(&at("ask.md"), &[])).unwrap();
        let record = load(&paths, &repo, &id).unwrap();
        let ask = record.entry(n).unwrap();
        assert_eq!((ask.kind(), &ask.project), (EntryKind::Spike, &None));
        let spikes = crate::spike_record::spikes(&paths, &repo);
        assert_eq!(
            spikes[0].brief.as_deref(),
            Some(format!("{there}/briefs/ask.md").as_str())
        );
    }

    /// Every file under `dir` with its bytes, lock files aside.
    fn files_under(dir: &Path) -> std::collections::BTreeMap<PathBuf, Vec<u8>> {
        let mut found = std::collections::BTreeMap::new();
        let mut dirs = vec![dir.to_path_buf()];
        while let Some(at) = dirs.pop() {
            for item in fs::read_dir(&at).into_iter().flatten().flatten() {
                let path = item.path();
                if path.is_dir() {
                    dirs.push(path);
                } else if path.extension().is_none_or(|e| e != "lock") {
                    found.insert(path.clone(), fs::read(&path).unwrap());
                }
            }
        }
        found
    }

    #[test]
    fn a_reused_name_is_free_once_its_entry_was_discarded_or_dropped() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        for brief in ["briefs/a.md", "briefs/b.md", "briefs/c.md", "briefs/d.md"] {
            add_entry(&paths, &repo, &id, entry(brief, &[])).unwrap();
        }
        let by = By::none();
        let queue = |arc: &'static str, brief: &'static str| {
            queue_arc(
                &paths,
                &repo,
                QueueArc {
                    arc,
                    brief,
                    cycle: Some(&id),
                    label: None,
                    waits: Vec::new(),
                    after: None,
                    from: Vec::new(),
                    by: &by,
                },
            )
            .unwrap()
        };

        queue("reused", "briefs/b.md");
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  reused  arc-start  briefs/b.md",
        );
        let first = place_arc(&paths, &repo, place("reused", "briefs/b.md", &by)).unwrap();
        assert_eq!((first.n, first.outcome), (Some(2), Outcome::Filled));
        log_append(&paths, &repo, "2026-11-01T01:00:00Z  reused  discarded");
        log_append(
            &paths,
            &repo,
            "2026-11-02T00:00:00Z  reused  arc-start  briefs/a.md",
        );
        let again = place_arc(&paths, &repo, place("reused", "briefs/a.md", &by)).unwrap();
        assert_eq!(
            (again.n, again.outcome),
            (Some(1), Outcome::Filled),
            "the discarded generation's entry no longer holds the name"
        );

        queue("gone", "briefs/c.md");
        drop_item(&paths, &repo, &id, "3").unwrap();
        log_append(
            &paths,
            &repo,
            "2026-11-03T00:00:00Z  gone  arc-start  briefs/d.md",
        );
        let placed = place_arc(&paths, &repo, place("gone", "briefs/d.md", &by)).unwrap();
        assert_eq!(
            (placed.n, placed.outcome),
            (Some(4), Outcome::Filled),
            "a dropped entry no longer holds the name"
        );
    }

    #[test]
    fn an_arc_opened_again_after_a_discard_refills_its_listed_entry() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        let by = By::none();
        queue_arc(
            &paths,
            &repo,
            QueueArc {
                arc: "retry",
                brief: "briefs/retry.md",
                cycle: Some(&id),
                label: None,
                waits: Vec::new(),
                after: None,
                from: vec!["A".into()],
                by: &by,
            },
        )
        .unwrap();
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  retry  arc-start  briefs/retry.md",
        );
        let first = place_arc(&paths, &repo, place("retry", "briefs/retry.md", &by)).unwrap();
        assert_eq!((first.n, first.outcome), (Some(1), Outcome::Filled));
        log_append(&paths, &repo, "2026-11-01T00:00:30Z  retry  discarded");
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:05:00Z  retry  arc-start  briefs/retry.md",
        );
        let again = place_arc(&paths, &repo, place("retry", "briefs/retry.md", &by)).unwrap();
        assert_eq!(
            (again.n, again.outcome),
            (Some(1), Outcome::Filled),
            "the same work run again refills its entry"
        );
        let record = load(&paths, &repo, &id).unwrap();
        assert_eq!(
            record.entries.len(),
            1,
            "no unlisted entry is added beside it"
        );
        assert!(record.entries[0].listed);
        assert_eq!(
            record.entries[0]
                .arc
                .as_ref()
                .and_then(|a| a.created.as_deref()),
            Some("2026-11-01T00:05:00Z"),
            "the entry links the new generation"
        );
    }

    #[test]
    fn a_refused_placement_writes_no_cycle() {
        let (_t, repo, paths) = scratch();
        let by = By::none();
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  lone  arc-start  briefs/lone.md",
        );
        let missing = place_arc(
            &paths,
            &repo,
            PlaceArc {
                sketch: Some("0badc0de"),
                name: Some("Lone"),
                ..place("lone", "briefs/lone.md", &by)
            },
        );
        assert!(
            matches!(&missing, Err(ArcError::Refused(m)) if m.contains("sketch store")),
            "{missing:?}"
        );
        assert!(
            cycles(&paths, &repo).is_empty(),
            "no cycle for a sketch not in the store"
        );

        fs::create_dir_all(repo.join("briefs")).unwrap();
        fs::write(repo.join("briefs/next.md"), "# Next\n").unwrap();
        let sketch = record_sketch(&paths, &repo, "unplaced");
        let waits = place_brief(
            &paths,
            &repo,
            PlaceBrief {
                brief: "briefs/next.md",
                sketch: Some(&sketch),
                from_brief: None,
                propose: None,
                cycle: None,
                name: Some("Next"),
                waits: vec![1],
                waits_on: Vec::new(),
                note: None,
                entry: None,
                by: &by,
            },
        );
        assert!(
            matches!(&waits, Err(ArcError::Refused(m)) if m.contains("wait")),
            "{waits:?}"
        );
        assert!(cycles(&paths, &repo).is_empty(), "no cycle for a bad wait");
    }

    #[test]
    fn two_doors_queueing_one_name_at_once_queue_it_once() {
        let (_t, repo, paths) = scratch();
        let id = sketched(&paths, &repo, "C");
        add_entry(&paths, &repo, &id, entry("briefs/a.md", &[])).unwrap();
        let by = By::none();
        let start = std::sync::Barrier::new(2);
        let results: Vec<Result<Placed, ArcError>> = std::thread::scope(|scope| {
            let runs: Vec<_> = (0..2)
                .map(|_| {
                    scope.spawn(|| {
                        start.wait();
                        queue_arc(
                            &paths,
                            &repo,
                            QueueArc {
                                arc: "once",
                                brief: "briefs/a.md",
                                cycle: None,
                                label: None,
                                waits: Vec::new(),
                                after: None,
                                from: Vec::new(),
                                by: &by,
                            },
                        )
                    })
                })
                .collect();
            runs.into_iter().map(|r| r.join().unwrap()).collect()
        });
        assert_eq!(
            results.iter().filter(|r| r.is_ok()).count(),
            1,
            "{results:?}"
        );
        let record = cycles(&paths, &repo).remove(0);
        let named = record
            .entries
            .iter()
            .filter(|e| e.arc_name.as_deref() == Some("once"))
            .count();
        assert_eq!(named, 1);
    }

    #[test]
    fn opening_and_joining_an_arc_each_leave_one_work_line() {
        let (_t, repo, paths) = scratch();
        crate::log::append_arc_log(&paths, &repo, "wl", "arc-start", "briefs/a.md").unwrap();
        crate::log::append_arc_log(&paths, &repo, "wl", "abc1234", "a round").unwrap();
        crate::log::append_arc_log(&paths, &repo, "wl", "def5678", "joined").unwrap();
        let lines = work_log::read_lines(
            &fs::read_to_string(work_log::work_log_path(&paths, &repo)).unwrap(),
        );
        let kinds: Vec<WorkKind> = lines.iter().map(|l| l.kind).collect();
        assert_eq!(kinds, [WorkKind::ArcOpened, WorkKind::ArcJoined]);
        let log = fs::read_to_string(tugtool_core::paths::arc_log_path_at(&paths, &repo)).unwrap();
        let start = generation_started_at(&log, "wl");
        for line in &lines {
            assert_eq!(
                line.object,
                WorkObject::Arc {
                    arc: "wl".into(),
                    created: start.clone()
                },
                "both name the generation by its start"
            );
        }
        assert_eq!(lines[1].detail["sha"], "def5678");
    }

    #[test]
    fn an_entry_with_no_brief_record_breaks_the_chain() {
        let mut record = of(vec![CycleEntry {
            from: vec!["A".into()],
            brief_id: String::new(),
            ..linked(1, &[], None)
        }]);
        record.sketches.push(sketch("A", false));
        assert_eq!(chain_breaks(&record), vec!["entry 1 has no brief record"]);
    }

    /// A record as it was written before the keeper's fields existed.
    const OLD_RECORD: &str = r#"{
  "id": "0000abcd",
  "name": "C",
  "created": "2026-11-01T00:00:00Z",
  "updated": "2026-11-01T00:00:00Z",
  "project_dir": "/x",
  "entries": [
    {
      "n": 1,
      "brief": "briefs/a.md",
      "brief_id": "0000beef",
      "listed": true,
      "waits": [],
      "from": [
        "A"
      ],
      "added": "2026-11-01T00:00:00Z"
    }
  ],
  "sketches": [
    {
      "letter": "A",
      "id": "1234abcd",
      "added": "2026-11-01T00:00:00Z"
    }
  ],
  "next_n": 2
}"#;

    #[test]
    fn a_record_from_before_the_keeper_reads_and_writes_back_unchanged() {
        let record: CycleRecord = serde_json::from_str(OLD_RECORD).unwrap();
        assert!(record.acts.is_empty() && record.pins.is_empty() && record.taken_off.is_empty());
        assert_eq!(
            (record.stale.clone(), record.moved_to.clone()),
            (None, None)
        );
        assert_eq!(record.entries[0].listed_as, None);
        assert_eq!(record.entries[0].adopted_from, None);
        // Written back, it gains the version every record now carries and
        // nothing else: no keeper field appears on a record that had none.
        assert_eq!(record.version, 1);
        assert_eq!(
            serde_json::to_string_pretty(&record).unwrap(),
            OLD_RECORD.replacen("{\n", "{\n  \"version\": 1,\n", 1)
        );
    }

    #[test]
    fn a_record_whose_entry_moved_away_is_closed() {
        let closed =
            |r: &CycleRecord| cycle_closed("", r, &entry_states("", r), &Outside::default());
        let mut moved = of(Vec::new());
        moved.moved_to = Some("00000002".into());
        assert!(closed(&moved));
        assert!(!closed(&of(Vec::new())), "an empty cycle is still open");

        let mut holding = of(vec![linked(1, &[], None)]);
        holding.moved_to = Some("00000002".into());
        assert!(!closed(&holding));
    }
}
