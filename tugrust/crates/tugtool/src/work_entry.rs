//! What `tugtool spike` and `tugtool checklist` share: putting either on a
//! cycle, saying where one stands, and the words `cycle show` prints for one.

use std::path::Path;

use serde::Serialize;
use tugarc_core::cycle::{self, CycleRecord, EntryState, EntryWork, NewEntry};
use tugarc_core::waits::{self, CycleViews};
use tugarc_core::work_state::WorkRecord;
use tugcore::instance::Paths;

use crate::changes::AppError;
use crate::cli::PlaceArgs;
use crate::cycle::split_waits;

/// The entry a spike or a checklist is.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct On {
    pub cycle: String,
    pub cycle_name: String,
    pub n: u32,
    pub state: EntryState,
    /// The entries a spike's answer suggests dropping that still can be.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub suggested: Vec<u32>,
}

/// A checkout's cycles, read once, to say which entry a record is.
pub(crate) struct Places<'a> {
    cycles: Vec<CycleRecord>,
    views: CycleViews<'a>,
}

impl<'a> Places<'a> {
    pub fn of(paths: &'a Paths, project_dir: &str) -> Self {
        let repo = Path::new(project_dir);
        Places {
            cycles: cycle::cycles(paths, repo),
            views: CycleViews::for_checkout(paths, repo),
        }
    }

    /// The entry that is record `id`, when it is on a cycle.
    pub fn on(&self, id: &str) -> Option<On> {
        let is = |e: &cycle::CycleEntry| e.work.as_ref().is_some_and(|w| w.id() == id);
        let record = self.cycles.iter().find(|c| c.entries.iter().any(is))?;
        let view = self.views.view(record);
        let entry = view.entries.into_iter().find(|e| is(&e.entry))?;
        Some(On {
            cycle: view.id,
            cycle_name: view.name,
            n: entry.entry.n,
            state: entry.state,
            suggested: entry.suggested,
        })
    }
}

/// Put `work` on cycle `cycle` as `place` says, and return its number.
pub(crate) fn place(
    paths: &Paths,
    repo: &Path,
    work: EntryWork,
    cycle: &str,
    place: PlaceArgs,
) -> Result<u32, AppError> {
    let (waits, records) = split_waits(paths, repo, place.wait)?;
    let entry = NewEntry {
        work: Some(work),
        waits,
        from: place.from,
        note: place.note,
        ..NewEntry::default()
    };
    let n = cycle::add_entry(paths, repo, cycle, entry)?;
    if !records.is_empty() {
        waits::add_waits(paths, repo, cycle, n, &records)?;
    }
    Ok(n)
}

/// [`place`] for a record this call just made. The record stays when it
/// cannot be placed, so a line says it is there and how to place it.
pub(crate) fn place_new(
    paths: &Paths,
    repo: &Path,
    work: EntryWork,
    cycle: &str,
    args: PlaceArgs,
) -> Result<(), AppError> {
    let (kind, id) = (work.kind().as_str(), work.id().to_string());
    let placed = place(paths, repo, work, cycle, args);
    if placed.is_err() {
        eprintln!(
            "{kind} {id} is recorded, but it is on no cycle: put it on one with `tugtool {kind} place {id} <cycle> --from <letter>`"
        );
    }
    placed.map(|_| ())
}

/// The one record of `found`, or why there is not one: exit 3 when it is
/// nowhere on this machine.
pub(crate) fn one<R>(
    kind: &str,
    id: &str,
    mut found: Vec<(std::path::PathBuf, R)>,
) -> Result<R, AppError> {
    if found.len() > 1 {
        return Err(AppError::Exit1(
            "record_ambiguous",
            format!("{kind} {id} is in more than one checkout"),
        ));
    }
    match found.pop() {
        Some((_, record)) => Ok(record),
        None => Err(AppError::Exit3(
            "record_absent",
            format!("no {kind} {id} is on this machine"),
        )),
    }
}

/// A line saying which entry a record is, for `show`.
pub(crate) fn on_line(on: &On) -> String {
    format!(
        "  entry {}/{} on {}  {}\n",
        on.cycle,
        on.n,
        on.cycle_name,
        on.state.as_str()
    )
}

/// What an entry that is `work` says of itself in `cycle show`.
pub(crate) fn words(work: &EntryWork, record: Option<&WorkRecord>) -> String {
    let (kind, id) = (work.kind().as_str(), work.id());
    match record {
        None => format!("{kind} {id}, whose record is gone"),
        Some(WorkRecord::Spike(s)) => {
            let answer = s
                .chosen()
                .map(|o| format!(": {}", o.label))
                .unwrap_or_default();
            format!("{kind} {id}  {}{answer}  {}", s.title(), s.effect.as_str())
        }
        Some(WorkRecord::Checklist(l)) => {
            let (settled, total) = l.counts();
            format!("{kind} {id}  {}  {settled}/{total} checked", l.name)
        }
    }
}

/// The line offering to drop or keep entry `n`, which the answer to `spike`
/// made pointless.
pub(crate) fn suggestion(cycle: &str, spike: &str, n: u32) -> String {
    format!(
        "       its answer suggests dropping {n}: `tugtool cycle drop {cycle} {n}`, or `tugtool spike keep {spike} {n}`\n"
    )
}
