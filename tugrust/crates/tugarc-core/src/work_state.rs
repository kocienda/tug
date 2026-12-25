//! How the spikes and checklists on a cycle stand, and what a wait on any
//! entry means.
//!
//! An entry that is a spike or a checklist holds its record's id and nothing
//! about how far it has got. That is read from the record each time, as an
//! arc's is read from the arc log, so a cycle cannot disagree with the
//! question or the list it holds.
//!
//! What meets a wait depends on what is waited on:
//!
//! - **An arc** meets it by landing. A dropped one does not: it leaves behind
//!   work that will not exist, so what waited on it needs the user's eye.
//! - **A spike that blocks**, or **a checklist**, meets it by being finished
//!   or dropped. A question given up or a list set aside holds nothing back.
//! - **A spike that informs** holds nothing itself: a wait on it gives way to
//!   the spike's own waits, answered or not, so the order behind it still
//!   counts.

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use serde::Serialize;
use tugcore::instance::Paths;

use crate::checklist::{ChecklistRecord, checklist_here, checklists};
use crate::cycle::{CycleRecord, EntryState, EntryWork};
use crate::spike_record::{Effect, SpikeRecord, spike_here, spikes};
use crate::waits::Wait;

/// The record behind an entry that has no brief.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(untagged)]
pub enum WorkRecord {
    Spike(Box<SpikeRecord>),
    Checklist(Box<ChecklistRecord>),
}

/// A cycle's spikes and checklists, each under its entry's number. One whose
/// record is gone is absent.
pub type WorkRecords = BTreeMap<u32, WorkRecord>;

impl WorkRecord {
    /// The record `work` names, in the store of the checkout at `repo`.
    pub fn read(paths: &Paths, repo: &Path, work: &EntryWork) -> Option<WorkRecord> {
        match work {
            EntryWork::Spike { id } => spike_here(paths, repo, id)
                .map(Box::new)
                .map(WorkRecord::Spike),
            EntryWork::Checklist { id } => checklist_here(paths, repo, id)
                .map(Box::new)
                .map(WorkRecord::Checklist),
        }
    }

    /// Its own id.
    pub fn id(&self) -> &str {
        match self {
            WorkRecord::Spike(s) => &s.id,
            WorkRecord::Checklist(l) => &l.id,
        }
    }

    /// What to call it.
    pub fn title(&self) -> &str {
        match self {
            WorkRecord::Spike(s) => s.title(),
            WorkRecord::Checklist(l) => &l.name,
        }
    }

    /// When it was given up, if it was.
    pub fn dropped(&self) -> Option<&str> {
        match self {
            WorkRecord::Spike(s) => s.dropped.as_deref(),
            WorkRecord::Checklist(l) => l.dropped.as_deref(),
        }
    }

    /// When it was finished or dropped; `None` while it is open.
    pub fn settled_at(&self) -> Option<&str> {
        match self {
            WorkRecord::Spike(s) => s.settled_at(),
            WorkRecord::Checklist(l) => l.settled_at(),
        }
    }

    /// Whether it is finished or dropped.
    pub fn settled(&self) -> bool {
        match self {
            WorkRecord::Spike(s) => !s.open(),
            WorkRecord::Checklist(l) => !l.open(),
        }
    }

    /// Whether it holds nothing back itself, so that a wait on it gives way to its
    /// own waits. A dropped spike meets the wait outright.
    pub fn informs(&self) -> bool {
        matches!(self, WorkRecord::Spike(s) if s.effect == Effect::Informs && s.dropped.is_none())
    }
}

/// The spikes and checklists on `record`, read from its own checkout's store.
pub fn work_records(paths: &Paths, record: &CycleRecord) -> WorkRecords {
    let repo = Path::new(&record.project_dir);
    record
        .entries
        .iter()
        .filter_map(|e| Some((e.n, WorkRecord::read(paths, repo, e.work.as_ref()?)?)))
        .collect()
}

/// This checkout's open spikes and then its open checklists that are on none
/// of `cycles`, the most recently changed first of each: the questions and
/// lists that belong to the project itself. `cycles` are every cycle of the
/// checkout, closed ones included, since a closed cycle still holds its own.
/// A standing list never finishes, so it is here for as long as it is wanted.
pub fn loose_work<'a>(
    paths: &Paths,
    repo: &Path,
    cycles: impl IntoIterator<Item = &'a CycleRecord>,
) -> Vec<WorkRecord> {
    let held: BTreeSet<&str> = cycles
        .into_iter()
        .flat_map(|c| &c.entries)
        .filter_map(|e| Some(e.work.as_ref()?.id()))
        .collect();
    let spikes = spikes(paths, repo).into_iter().map(Box::new);
    let lists = checklists(paths, repo).into_iter().map(Box::new);
    spikes
        .map(WorkRecord::Spike)
        .chain(lists.map(WorkRecord::Checklist))
        .filter(|w| !w.settled() && !held.contains(w.id()))
        .collect()
}

/// Put a question and then a list on cycle `id`, each from sketch A and each
/// waiting on `waits`: their entry numbers, for a test of what leaves them be.
#[cfg(test)]
pub(crate) fn add_question_and_list(
    paths: &Paths,
    repo: &Path,
    id: &str,
    waits: &[u32],
) -> (u32, u32) {
    let by = crate::work_log::By::none();
    let question = crate::spike_record::NewSpike {
        question: "One database, or a file each?".into(),
        ..Default::default()
    };
    let list = crate::checklist::NewChecklist {
        name: "Before the beta".into(),
        items: vec!["Read offline".into()],
        ..Default::default()
    };
    let spike = crate::spike_record::create_spike(paths, repo, &question, &by).unwrap();
    let list = crate::checklist::create_checklist(paths, repo, &list, &by).unwrap();
    let add = |work: EntryWork| {
        let entry = crate::cycle::NewEntry {
            work: Some(work),
            waits: waits.to_vec(),
            from: vec!["A".into()],
            ..Default::default()
        };
        crate::cycle::add_entry(paths, repo, id, entry).unwrap()
    };
    let spike = add(EntryWork::Spike { id: spike.id });
    (spike, add(EntryWork::Checklist { id: list.id }))
}

/// Whether a wait on entry `n` of `record` is met, by the rules this module
/// opens with.
///
/// `states` are the cycle's entries' states. Only what is settled is read
/// from them, never whether an entry is waiting or ready, so they may be a
/// reading made before waits were. `outside` says whether a wait that leaves
/// the cycle is met, and is asked only of a spike that informs. An entry that
/// is not there meets nothing, and neither does a loop.
pub fn wait_met(
    record: &CycleRecord,
    states: &[(u32, EntryState)],
    work: &WorkRecords,
    n: u32,
    outside: &mut dyn FnMut(&Wait) -> bool,
) -> bool {
    fn met(
        record: &CycleRecord,
        states: &[(u32, EntryState)],
        work: &WorkRecords,
        n: u32,
        outside: &mut dyn FnMut(&Wait) -> bool,
        path: &mut Vec<u32>,
    ) -> bool {
        let Some(entry) = record.entry(n) else {
            return false;
        };
        if work.get(&n).is_some_and(WorkRecord::informs) && entry.dropped.is_none() {
            if path.contains(&n) {
                return false;
            }
            path.push(n);
            let through = entry
                .waits
                .iter()
                .all(|w| met(record, states, work, *w, outside, path))
                && entry.waits_on.iter().all(&mut *outside);
            path.pop();
            return through;
        }
        match states.iter().find(|(m, _)| *m == n).map(|(_, s)| *s) {
            Some(EntryState::Joined | EntryState::Done) => true,
            Some(EntryState::Dropped) => entry.work.is_some(),
            _ => false,
        }
    }
    met(record, states, work, n, outside, &mut Vec::new())
}

/// The entries the answer to spike `spike` suggests dropping that can still
/// be dropped: on the cycle, neither settled nor running, and not ones the
/// user said to keep.
pub fn suggested_drops(spike: &SpikeRecord, states: &[(u32, EntryState)]) -> Vec<u32> {
    spike
        .suggested()
        .into_iter()
        .filter(|n| {
            states.iter().any(|(m, state)| {
                m == n
                    && matches!(
                        state,
                        EntryState::Stub | EntryState::Waiting | EntryState::Ready
                    )
            })
        })
        .collect()
}
