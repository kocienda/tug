//! Waits that name a record outside the cycle.
//!
//! An entry's `waits` are entry numbers of its own cycle. Beside them, an
//! entry may wait on a record anywhere on the machine (`CycleEntry::waits_on`):
//!
//! - `brief:<id>`: the brief's work has landed, which is the brief reading
//!   done ([`OutsideReader::standing`]): settled done or replaced, or done by
//!   its entries, on whichever checkout's cycles they are.
//! - `<cycle>/<n>`: entry `n` of another cycle meets a wait, by the same rule
//!   as a numbered wait inside a cycle ([`crate::work_state::wait_met`]).
//! - `sketch:<id>`: the work the sketch became has landed: some entry that
//!   came from it meets a wait and none is still unsettled.
//!
//! A brief that a spike was written up in is met as that spike is, since no
//! arc will ever land it.
//!
//! Each is met when that record's work has landed, and an entry is ready
//! only when every wait it has, numbered or named, is met. The facts are the
//! records' own, read on every view and never stored on the waiting entry.
//! What reads "landed" never depends on waits: a joined arc and an answered
//! spike are what they are whatever they waited on. The one reading that
//! follows a wait onward is of a spike that informs, whose own waits stand in
//! for it, and a loop of those is met by nothing.

use std::cell::{OnceCell, RefCell};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::path::{Path, PathBuf};
use std::rc::Rc;

use serde::{Deserialize, Serialize};
use tugcore::instance::Paths;
use tugtool_core::paths::project_state_dir_at;

use crate::brief::{BriefRecord, Outcome, Standing};
use crate::cycle::{
    CycleEntry, CycleRecord, EntryState, Outside, cycles, entry_states_with, find_cycle,
};
use crate::error::ArcError;
use crate::log::ArcLogIndex;
use crate::record_store::valid_id;
use crate::spike_record::{Effect, SpikeRecord, spike_on_brief};
use crate::work_state::{WorkRecord, WorkRecords, wait_met, work_records};

/// A record an entry waits on, outside its own cycle's entry numbers.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub enum Wait {
    /// A brief, by record id.
    Brief(String),
    /// An entry of a cycle, by the cycle's id and the entry's number.
    Entry(String, u32),
    /// A sketch, by id.
    Sketch(String),
}

impl fmt::Display for Wait {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Wait::Brief(id) => write!(f, "brief:{id}"),
            Wait::Entry(cycle, n) => write!(f, "{cycle}/{n}"),
            Wait::Sketch(id) => write!(f, "sketch:{id}"),
        }
    }
}

impl From<Wait> for String {
    fn from(w: Wait) -> String {
        w.to_string()
    }
}

impl TryFrom<String> for Wait {
    type Error = String;
    /// The stored spelling: ids only, never a path.
    fn try_from(s: String) -> Result<Self, String> {
        match spelled(&s) {
            Some(Spelled::Brief(id)) if valid_id(id) => Ok(Wait::Brief(id.to_string())),
            Some(Spelled::Sketch(id)) if valid_id(id) => Ok(Wait::Sketch(id.to_string())),
            Some(Spelled::Entry(cycle, n)) if valid_id(cycle) => Ok(Wait::Entry(cycle.into(), n)),
            _ => Err(format!("not a stored wait: {s}")),
        }
    }
}

/// A wait as it is written: an entry number of the cycle, or a record.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WaitName {
    Number(u32),
    Record(Wait),
}

/// The shapes a written wait can take, before anything is resolved.
enum Spelled<'a> {
    Number(u32),
    Brief(&'a str),
    Sketch(&'a str),
    Entry(&'a str, u32),
}

fn spelled(text: &str) -> Option<Spelled<'_>> {
    let text = text.trim();
    if let Ok(n) = text.parse::<u32>() {
        return Some(Spelled::Number(n));
    }
    if let Some(rest) = text.strip_prefix("brief:") {
        return Some(Spelled::Brief(rest.trim()));
    }
    if let Some(rest) = text.strip_prefix("sketch:") {
        return Some(Spelled::Sketch(rest.trim()));
    }
    let entry = text.strip_prefix("entry:").unwrap_or(text);
    let (cycle, n) = entry.split_once('/')?;
    Some(Spelled::Entry(cycle.trim(), n.trim().parse().ok()?))
}

/// Whether `text` is spelled as a record rather than an arc's name: a
/// `brief:`, `sketch:` or `entry:` prefix, or a `/`, none of which an arc
/// name can hold.
pub fn names_a_record(text: &str) -> bool {
    let t = text.trim();
    t.starts_with("brief:")
        || t.starts_with("sketch:")
        || t.starts_with("entry:")
        || t.contains('/')
}

/// The help every refusal of a wait ends with.
const SPELLINGS: &str = "an entry number, brief:<id or path>, <cycle>/<n> or sketch:<id>";

/// Resolve a written wait for an entry of cycle `own`, against the records
/// on this machine. An entry number stays a number, and so does an entry of
/// `own` itself named as `<own>/<n>`. A brief may be named by its path, an
/// absolute one when it is another checkout's, and is stored by id. Refused
/// when the text is none of the spellings, or names
/// a brief, cycle, entry or sketch that is not there.
pub fn resolve(paths: &Paths, repo: &Path, own: &str, text: &str) -> Result<WaitName, ArcError> {
    let refuse = |why: String| ArcError::Refused(format!("{why}; a wait is {SPELLINGS}"));
    match spelled(text) {
        Some(Spelled::Number(n)) => Ok(WaitName::Number(n)),
        Some(Spelled::Brief(b)) => {
            let id = if valid_id(b) && !crate::brief::find_brief(paths, b).is_empty() {
                b.to_string()
            } else {
                crate::brief::resolve_anywhere(paths, repo, b)
                    .map(|r| r.id)
                    .ok_or_else(|| refuse(format!("no brief is recorded as {b}")))?
            };
            Ok(WaitName::Record(Wait::Brief(id)))
        }
        Some(Spelled::Sketch(id)) => {
            if !valid_id(id) || crate::sketch::find_sketch(paths, id).is_empty() {
                return Err(refuse(format!("no sketch {id} is on this machine")));
            }
            Ok(WaitName::Record(Wait::Sketch(id.to_string())))
        }
        Some(Spelled::Entry(cycle, n)) => {
            if cycle == own {
                return Ok(WaitName::Number(n));
            }
            let found = if valid_id(cycle) {
                find_cycle(paths, cycle)
            } else {
                Vec::new()
            };
            let Some((_, record)) = found.first() else {
                return Err(refuse(format!("no cycle {cycle} is on this machine")));
            };
            if record.entry(n).is_none() {
                return Err(refuse(format!("cycle {cycle} has no entry {n}")));
            }
            Ok(WaitName::Record(Wait::Entry(cycle.to_string(), n)))
        }
        None => Err(refuse(format!("{text} is not a wait"))),
    }
}

/// Whether `wait` names a spike or a checklist and no arc: such an entry, the
/// brief a spike was written up in, or a sketch that only such entries came
/// from. A list of arcs has no say over one, nor over a wait on it.
pub(crate) fn names_work(paths: &Paths, repo: &Path, wait: &Wait) -> bool {
    match wait {
        Wait::Entry(id, n) => find_cycle(paths, id)
            .first()
            .and_then(|(_, r)| r.entry(*n))
            .is_some_and(|e| e.work.is_some()),
        Wait::Brief(id) => crate::brief::find_brief(paths, id)
            .first()
            .is_some_and(|(_, b)| {
                spike_on_brief(paths, Path::new(&b.project_dir), &b.id).is_some()
            }),
        Wait::Sketch(id) => {
            let mut any = false;
            for c in cycles(paths, repo) {
                for s in c.sketches.iter().filter(|s| s.id == *id) {
                    for e in c.entries.iter().filter(|e| e.from.contains(&s.letter)) {
                        if e.work.is_none() {
                            return false;
                        }
                        any = true;
                    }
                }
            }
            any
        }
    }
}

/// Add `names` to the waits of entry `n` of cycle `id`: numbers to its
/// entry waits, records to the ones outside. Every name is resolved before
/// anything is written, and a name already there is not added twice.
/// Refused when the entry is not there, when it would wait on itself, and
/// when the numbered waits would close a loop. Returns whether the record
/// changed.
pub fn add_waits(
    paths: &Paths,
    repo: &Path,
    id: &str,
    n: u32,
    names: &[String],
) -> Result<bool, ArcError> {
    let _held = crate::cycle::hold_cycle(paths, repo, id)?;
    let mut record = crate::cycle::load(paths, repo, id)?;
    let resolved: Vec<WaitName> = names
        .iter()
        .map(|t| resolve(paths, repo, &record.id, t))
        .collect::<Result<_, _>>()?;
    let changed = put_waits(&mut record, n, resolved)?;
    if changed {
        crate::cycle::save(&mut record)?;
    }
    Ok(changed)
}

/// [`add_waits`] on a record whose lock the caller holds, over waits already
/// resolved, without the save. An entry of `record` itself named as a record
/// becomes the number it is.
pub(crate) fn put_waits(
    record: &mut CycleRecord,
    n: u32,
    waits: Vec<WaitName>,
) -> Result<bool, ArcError> {
    let id = record.id.clone();
    let numbers: BTreeSet<u32> = record.entries.iter().map(|e| e.n).collect();
    let Some(entry) = record.entries.iter_mut().find(|e| e.n == n) else {
        return Err(ArcError::Refused(format!("cycle {id} has no entry {n}")));
    };
    let mut changed = false;
    for name in waits {
        let name = match name {
            WaitName::Record(Wait::Entry(cycle, w)) if cycle == id => WaitName::Number(w),
            name => name,
        };
        match name {
            WaitName::Number(w) if w == n => {
                return Err(ArcError::Refused(format!(
                    "entry {n} cannot wait on itself"
                )));
            }
            WaitName::Number(w) if !numbers.contains(&w) => {
                return Err(ArcError::Refused(format!("cycle {id} has no entry {w}")));
            }
            WaitName::Number(w) => {
                if !entry.waits.contains(&w) {
                    entry.waits.push(w);
                    changed = true;
                }
            }
            WaitName::Record(w) => {
                if !entry.waits_on.contains(&w) {
                    entry.waits_on.push(w);
                    changed = true;
                }
            }
        }
    }
    if !changed {
        return Ok(false);
    }
    if let Some(at) = crate::cycle::wait_loop(&record.entries) {
        return Err(ArcError::Refused(format!(
            "the waits would close a loop through entry {at}"
        )));
    }
    Ok(true)
}

/// Take `names` off the waits of entry `n` of cycle `id`: the one way a wait
/// leaves an entry, for work that no longer depends on what it named, such
/// as an entry the user dropped. A name is read as [`add_waits`] reads it,
/// and one whose record is gone from the machine is read as it is stored, so
/// a wait on a record that no longer exists can still be taken off. Every
/// name is checked before anything is written. Refused when the entry is not
/// there, and when it does not wait on a name, with the waits it has.
/// Removing a wait can close no loop, so nothing else is checked.
pub fn remove_waits(
    paths: &Paths,
    repo: &Path,
    id: &str,
    n: u32,
    names: &[String],
) -> Result<(), ArcError> {
    let _held = crate::cycle::hold_cycle(paths, repo, id)?;
    let mut record = crate::cycle::load(paths, repo, id)?;
    let resolved: Vec<WaitName> = names
        .iter()
        .map(|t| {
            resolve(paths, repo, &record.id, t).or_else(|refused| {
                Wait::try_from(t.trim().to_string())
                    .map(WaitName::Record)
                    .map_err(|_| refused)
            })
        })
        .collect::<Result<_, _>>()?;
    take_waits(&mut record, n, resolved)?;
    crate::cycle::save(&mut record)
}

/// [`remove_waits`] on a record whose lock the caller holds, over waits
/// already resolved, without the save.
pub(crate) fn take_waits(
    record: &mut CycleRecord,
    n: u32,
    waits: Vec<WaitName>,
) -> Result<(), ArcError> {
    let id = record.id.clone();
    let Some(entry) = record.entries.iter_mut().find(|e| e.n == n) else {
        return Err(ArcError::Refused(format!("cycle {id} has no entry {n}")));
    };
    let waits: Vec<WaitName> = waits
        .into_iter()
        .map(|name| match name {
            WaitName::Record(Wait::Entry(cycle, w)) if cycle == id => WaitName::Number(w),
            name => name,
        })
        .collect();
    for name in &waits {
        let has = match name {
            WaitName::Number(w) => entry.waits.contains(w),
            WaitName::Record(w) => entry.waits_on.contains(w),
        };
        if !has {
            let named = match name {
                WaitName::Number(w) => w.to_string(),
                WaitName::Record(w) => w.to_string(),
            };
            let has: Vec<String> = entry
                .waits
                .iter()
                .map(u32::to_string)
                .chain(entry.waits_on.iter().map(ToString::to_string))
                .collect();
            let has = if has.is_empty() {
                "it waits on nothing".to_string()
            } else {
                format!("it waits on {}", has.join(", "))
            };
            return Err(ArcError::Refused(format!(
                "entry {n} does not wait on {named}; {has}"
            )));
        }
    }
    for name in waits {
        match name {
            WaitName::Number(w) => entry.waits.retain(|&x| x != w),
            WaitName::Record(w) => entry.waits_on.retain(|x| *x != w),
        }
    }
    Ok(())
}

/// One checkout's cycles, viewed against one reading of its arc log and of
/// what lies outside them.
///
/// [`crate::cycle::view_cycle`] reads the log and every cycle of the
/// checkout to view one record, so a reader viewing many of a checkout's
/// records through it reads all of that once per record. This reads it once
/// and gives each record the same view.
pub struct CycleViews<'a> {
    log: crate::log::ArcLogIndex,
    outside: OutsideReader<'a>,
}

impl<'a> CycleViews<'a> {
    pub fn for_checkout(paths: &'a Paths, repo: &Path) -> Self {
        let log = crate::log::ArcLogIndex::read(paths, repo);
        let outside = OutsideReader::with_log(paths, repo, &log);
        CycleViews { log, outside }
    }

    /// [`crate::cycle::view_cycle`] of a record of this checkout.
    pub fn view(&self, record: &CycleRecord) -> crate::cycle::CycleView {
        crate::cycle::view_cycle_with(&self.log, record, &self.outside.outside(record))
    }
}

/// One checkout's reading of what lies outside each of its cycles: every
/// landing the waits it holds can name. Built once and asked of each cycle,
/// as the views and the feeds do.
pub struct OutsideReader<'a> {
    paths: &'a Paths,
    /// This checkout's cycles, each with its entries' states read without
    /// outside waits, which is all a landing needs.
    landed: Vec<(CycleRecord, Vec<(u32, EntryState)>)>,
    /// The spikes and checklists on each of them, in the same order.
    work: Vec<WorkRecords>,
    /// Where this checkout keeps its records.
    state: PathBuf,
    /// Every other checkout's cycles, read the first time one is wanted.
    others: OnceCell<Vec<OtherCycle>>,
    /// The arc logs of the other checkouts whose cycles were wanted.
    logs: RefCell<BTreeMap<String, Rc<ArcLogIndex>>>,
}

/// A cycle of another checkout: its record as it lies, and the record with
/// its landings once something asked about it.
///
/// Most cycles on a machine have nothing to do with the brief being asked
/// about, and the file's own text says so before anything is parsed or any
/// arc log is read.
struct OtherCycle {
    dir: PathBuf,
    text: String,
    landed: OnceCell<Option<(CycleRecord, States)>>,
}

impl<'a> OutsideReader<'a> {
    pub fn for_checkout(paths: &'a Paths, repo: &Path) -> Self {
        Self::with_log(paths, repo, &crate::log::ArcLogIndex::read(paths, repo))
    }

    /// [`Self::for_checkout`] over the checkout's arc log already split.
    fn with_log(paths: &'a Paths, repo: &Path, log: &crate::log::ArcLogIndex) -> Self {
        let (landed, work) = cycles(paths, repo)
            .into_iter()
            .map(|c| {
                let (states, work) = landings(paths, log, &c);
                ((c, states), work)
            })
            .unzip();
        OutsideReader {
            paths,
            landed,
            work,
            state: project_state_dir_at(paths, repo),
            others: OnceCell::new(),
            logs: RefCell::default(),
        }
    }

    /// The checkout's cycles beside their landings.
    pub fn landed(&self) -> &[(CycleRecord, Vec<(u32, EntryState)>)] {
        &self.landed
    }

    /// How `brief` stands, by every entry that holds it on this machine: a
    /// brief is in one checkout, and the cycle that runs it may be in
    /// another. `spikes` are the brief's checkout's.
    pub fn standing(&self, brief: &BriefRecord, spikes: &[SpikeRecord]) -> Standing {
        // The user's word needs no cycle read.
        let others = match brief.settled {
            Some(_) => Vec::new(),
            None => self.others_naming(&brief.id),
        };
        crate::brief::standing(brief, self.landed.iter().chain(others), spikes)
    }

    /// The entry of another checkout's cycle that holds brief `id`, when one
    /// does that was not dropped.
    pub fn holder_elsewhere(&self, id: &str) -> Option<(&CycleRecord, u32)> {
        self.others_naming(id).into_iter().find_map(|(c, _)| {
            let holds = |e: &&CycleEntry| e.of_brief(id) && e.dropped.is_none();
            Some((c, c.entries.iter().find(holds)?.n))
        })
    }

    /// The other checkouts' cycles whose record names `id`, with their
    /// landings.
    fn others_naming(&self, id: &str) -> Vec<&(CycleRecord, States)> {
        let all = self.others.get_or_init(|| {
            crate::cycle::record_files(self.paths)
                .into_iter()
                .filter(|(dir, _)| !dir.starts_with(&self.state))
                .map(|(dir, text)| OtherCycle {
                    dir,
                    text,
                    landed: OnceCell::new(),
                })
                .collect()
        });
        all.iter()
            .filter(|other| other.text.contains(id))
            .filter_map(|other| {
                let read = || {
                    let record = crate::cycle::read_at(self.paths, &other.dir)?;
                    let log = self.log_of(&record.project_dir);
                    let (states, _) = landings(self.paths, &log, &record);
                    Some((record, states))
                };
                other.landed.get_or_init(read).as_ref()
            })
            .collect()
    }

    fn log_of(&self, project: &str) -> Rc<ArcLogIndex> {
        self.logs
            .borrow_mut()
            .entry(project.to_string())
            .or_insert_with(|| Rc::new(ArcLogIndex::read(self.paths, Path::new(project))))
            .clone()
    }

    /// What lies outside `record`: the records of its spikes and checklists
    /// as they stand now, and which of the waits that leave the cycle are
    /// met.
    pub fn outside(&self, record: &CycleRecord) -> Outside {
        let met = record
            .entries
            .iter()
            .flat_map(|e| &e.waits_on)
            .filter(|w| self.met(w))
            .cloned()
            .collect();
        Outside {
            work: work_records(self.paths, record),
            met,
        }
    }

    /// Whether `wait` is met: the work it names has landed, or holds nothing
    /// back.
    pub fn met(&self, wait: &Wait) -> bool {
        self.met_in(wait, &mut Vec::new())
    }

    /// [`Self::met`], on the way through the waits in `path`: one that leads
    /// back to itself is met by nothing.
    fn met_in(&self, wait: &Wait, path: &mut Vec<Wait>) -> bool {
        if path.contains(wait) {
            return false;
        }
        path.push(wait.clone());
        let met = self.met_now(wait, path);
        path.pop();
        met
    }

    fn met_now(&self, wait: &Wait, path: &mut Vec<Wait>) -> bool {
        match wait {
            Wait::Entry(id, n) => {
                let at = self.landed.iter().position(|(c, _)| c.id == *id);
                let mut on = |w: &Wait| self.met_in(w, path);
                if let Some(at) = at {
                    let (record, states) = &self.landed[at];
                    return wait_met(record, states, &self.work[at], *n, &mut on);
                }
                self.elsewhere(id)
                    .is_some_and(|(r, states, work)| wait_met(&r, &states, &work, *n, &mut on))
            }
            Wait::Brief(id) => {
                let Some((_, brief)) = crate::brief::find_brief(self.paths, id).into_iter().next()
                else {
                    return false;
                };
                if let Some(spike) =
                    spike_on_brief(self.paths, Path::new(&brief.project_dir), &brief.id)
                {
                    return match self.entry_of_spike(&spike.id) {
                        Some(entry) => self.met_in(&entry, path),
                        None => !spike.open() || spike.effect == Effect::Informs,
                    };
                }
                let standing = self.standing(&brief, &[]);
                matches!(standing.outcome, Outcome::Done | Outcome::Replaced)
            }
            Wait::Sketch(id) => {
                let mut any = false;
                for ((c, states), work) in self.landed.iter().zip(&self.work) {
                    let letters: Vec<&str> = c
                        .sketches
                        .iter()
                        .filter(|s| s.id == *id)
                        .map(|s| s.letter.as_str())
                        .collect();
                    for (e, (_, state)) in c.entries.iter().zip(states) {
                        if !e.from.iter().any(|l| letters.contains(&l.as_str())) {
                            continue;
                        }
                        let mut on = |w: &Wait| self.met_in(w, path);
                        if wait_met(c, states, work, e.n, &mut on) {
                            any = true;
                        } else if !state.is_settled() {
                            return false;
                        }
                    }
                }
                any
            }
        }
    }

    /// The entry of this checkout's cycles that is spike `id`.
    fn entry_of_spike(&self, id: &str) -> Option<Wait> {
        self.landed
            .iter()
            .zip(&self.work)
            .find_map(|((c, _), work)| {
                let is = |w: &WorkRecord| matches!(w, WorkRecord::Spike(s) if s.id == id);
                let (n, _) = work.iter().find(|(_, w)| is(w))?;
                Some(Wait::Entry(c.id.clone(), *n))
            })
    }

    /// Cycle `id` of another checkout, with its landings read from that
    /// checkout's own log and records.
    fn elsewhere(&self, id: &str) -> Option<(CycleRecord, States, WorkRecords)> {
        let (_, record) = find_cycle(self.paths, id).into_iter().next()?;
        let log = self.log_of(&record.project_dir);
        let (states, work) = landings(self.paths, &log, &record);
        Some((record, states, work))
    }
}

/// Every entry's state, in entry order.
type States = Vec<(u32, EntryState)>;

/// The states of `record`'s entries with no outside wait read, and the
/// records of the spikes and checklists among them.
fn landings(
    paths: &Paths,
    log: &crate::log::ArcLogIndex,
    record: &CycleRecord,
) -> (States, WorkRecords) {
    let outside = Outside {
        work: work_records(paths, record),
        met: BTreeSet::new(),
    };
    (entry_states_with(log, record, &outside), outside.work)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_wait_is_spelled_and_stored_by_id() {
        let w: Wait = serde_json::from_str("\"brief:0a1b2c3d\"").unwrap();
        assert_eq!(w, Wait::Brief("0a1b2c3d".into()));
        assert_eq!(serde_json::to_string(&w).unwrap(), "\"brief:0a1b2c3d\"");
        let e: Wait = serde_json::from_str("\"0a1b2c3d/4\"").unwrap();
        assert_eq!(e, Wait::Entry("0a1b2c3d".into(), 4));
        assert_eq!(e.to_string(), "0a1b2c3d/4");
        let s: Wait = serde_json::from_str("\"sketch:fce767f1\"").unwrap();
        assert_eq!(s.to_string(), "sketch:fce767f1");
        // A path is a written wait, never a stored one.
        assert!(serde_json::from_str::<Wait>("\"brief:briefs/x.md\"").is_err());
        assert!(serde_json::from_str::<Wait>("\"3\"").is_err());

        assert!(names_a_record("brief:briefs/x.md"));
        assert!(names_a_record("0a1b2c3d/4"));
        assert!(names_a_record("sketch:fce767f1"));
        assert!(!names_a_record("search-index"));
    }
}
