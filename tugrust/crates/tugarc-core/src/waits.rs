//! Waits that name a record outside the cycle.
//!
//! An entry's `waits` are entry numbers of its own cycle. Beside them, an
//! entry may wait on a record anywhere on the machine (`CycleEntry::waits_on`):
//!
//! - `brief:<id>`: the brief's work has landed, which is the brief reading
//!   done ([`crate::brief::standing`]): settled done or replaced, or done by
//!   its entries.
//! - `<cycle>/<n>`: entry `n` of another cycle has landed, its arc joined or
//!   its spike closed.
//! - `sketch:<id>`: the work the sketch became has landed: some entry that
//!   came from it is joined and none is still unsettled.
//!
//! Each is met when that record's work has landed, and an entry is ready
//! only when every wait it has, numbered or named, is met. The facts are the
//! records' own, read on every view and never stored on the waiting entry.
//! What reads "landed" never depends on waits (a joined arc and a closed
//! spike are what they are whatever they waited on), so reading another
//! cycle's landings to settle this one's waits never loops.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::path::Path;

use serde::{Deserialize, Serialize};
use tugcore::instance::Paths;

use crate::brief::Outcome;
use crate::cycle::{CycleRecord, EntryState, Outside, cycles, entry_states_with, find_cycle};
use crate::error::ArcError;
use crate::record_store::valid_id;
use crate::spike::SpikeReader;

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
/// `own` itself named as `<own>/<n>`. A brief may be named by its path, and
/// is stored by id. Refused when the text is none of the spellings, or names
/// a brief, cycle, entry or sketch that is not there.
pub fn resolve(paths: &Paths, repo: &Path, own: &str, text: &str) -> Result<WaitName, ArcError> {
    let refuse = |why: String| ArcError::Refused(format!("{why}; a wait is {SPELLINGS}"));
    match spelled(text) {
        Some(Spelled::Number(n)) => Ok(WaitName::Number(n)),
        Some(Spelled::Brief(b)) => {
            let id = if valid_id(b) && !crate::brief::find_brief(paths, b).is_empty() {
                b.to_string()
            } else {
                crate::brief::resolve(paths, repo, b)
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
    let numbers: BTreeSet<u32> = record.entries.iter().map(|e| e.n).collect();
    let Some(entry) = record.entries.iter_mut().find(|e| e.n == n) else {
        return Err(ArcError::Refused(format!("cycle {id} has no entry {n}")));
    };
    let mut changed = false;
    for name in resolved {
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
    crate::cycle::save(&mut record)?;
    Ok(true)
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

/// One checkout's reading of what lies outside each of its cycles: its spike
/// reader, and every landing the waits it holds can name. Built once and
/// asked of each cycle, as the views and the feeds do.
pub struct OutsideReader<'a> {
    paths: &'a Paths,
    spikes: SpikeReader,
    /// This checkout's cycles, each with its entries' states read without
    /// outside waits, which is all a landing needs.
    landed: Vec<(CycleRecord, Vec<(u32, EntryState)>)>,
}

impl<'a> OutsideReader<'a> {
    pub fn for_checkout(paths: &'a Paths, repo: &Path) -> Self {
        Self::with_log(paths, repo, &crate::log::ArcLogIndex::read(paths, repo))
    }

    /// [`Self::for_checkout`] over the checkout's arc log already split.
    fn with_log(paths: &'a Paths, repo: &Path, log: &crate::log::ArcLogIndex) -> Self {
        let spikes = SpikeReader::for_checkout(paths, repo);
        let landed = cycles(paths, repo)
            .into_iter()
            .map(|c| {
                let outside = Outside {
                    spikes: spikes.entries(&c),
                    met: BTreeSet::new(),
                };
                let states = entry_states_with(log, &c, &outside);
                (c, states)
            })
            .collect();
        OutsideReader {
            paths,
            spikes,
            landed,
        }
    }

    /// The checkout's cycles beside their landings, for a reader that
    /// settles briefs ([`crate::brief::standing`]).
    pub fn landed(&self) -> &[(CycleRecord, Vec<(u32, EntryState)>)] {
        &self.landed
    }

    /// What lies outside `record`: its spike entries, and which of the
    /// records its entries wait on have landed.
    pub fn outside(&self, record: &CycleRecord) -> Outside {
        let met = record
            .entries
            .iter()
            .flat_map(|e| &e.waits_on)
            .filter(|w| self.met(w))
            .cloned()
            .collect();
        Outside {
            spikes: self.spikes.entries(record),
            met,
        }
    }

    /// Whether the work `wait` names has landed.
    pub fn met(&self, wait: &Wait) -> bool {
        match wait {
            Wait::Entry(cycle, n) => self
                .states_of(cycle)
                .is_some_and(|s| s.get(n) == Some(&EntryState::Joined)),
            Wait::Brief(id) => {
                let Some((_, brief)) = crate::brief::find_brief(self.paths, id).into_iter().next()
                else {
                    return false;
                };
                let standing = crate::brief::standing(&brief, &self.landed);
                matches!(standing.outcome, Outcome::Done | Outcome::Replaced)
            }
            Wait::Sketch(id) => {
                let mut any = false;
                for (c, states) in &self.landed {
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
                        if !state.is_settled() {
                            return false;
                        }
                        any |= *state == EntryState::Joined;
                    }
                }
                any
            }
        }
    }

    /// The landings of cycle `id`: this checkout's from the reading in hand,
    /// another checkout's read from its own log and spikes.
    fn states_of(&self, id: &str) -> Option<BTreeMap<u32, EntryState>> {
        if let Some((_, states)) = self.landed.iter().find(|(c, _)| c.id == id) {
            return Some(states.iter().copied().collect());
        }
        let (_, record) = find_cycle(self.paths, id).into_iter().next()?;
        let repo = Path::new(&record.project_dir);
        let log = crate::log::ArcLogIndex::read(self.paths, repo);
        let outside = Outside {
            spikes: SpikeReader::for_checkout(self.paths, repo).entries(&record),
            met: BTreeSet::new(),
        };
        Some(
            entry_states_with(&log, &record, &outside)
                .into_iter()
                .collect(),
        )
    }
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
