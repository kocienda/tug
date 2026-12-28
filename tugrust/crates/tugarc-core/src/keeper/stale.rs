//! The stale note, set from the records with no model turn, and the
//! instants it is read from.

use super::*;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use tugcore::instance::Paths;
use tugtool_core::paths::project_state_dir_at;
use tugtool_core::session::now_iso8601;

use crate::cycle::{CycleEntry, EntryState, arc_log_text, entry_states, hold_cycle, load, save};
use crate::error::ArcError;
use crate::log::arc_generations;

/// An instant from an ISO timestamp, whether it carries milliseconds or not.
pub(super) fn instant(at: &str) -> Option<chrono::DateTime<chrono::Utc>> {
    chrono::DateTime::parse_from_rfc3339(at.trim())
        .ok()
        .map(|t| t.with_timezone(&chrono::Utc))
}

/// When the generation an entry's link names ended, from the arc log.
fn joined_at(log: &str, e: &CycleEntry) -> Option<chrono::DateTime<chrono::Utc>> {
    let link = e.arc.as_ref()?;
    let started = link.created.as_deref()?;
    arc_generations(log, &link.name)
        .into_iter()
        .find(|g| g.started_at == started)
        .and_then(|g| g.ended_at)
        .and_then(|at| instant(&at))
}

/// When brief `id` last changed: its newest version after the versions are
/// brought up to date from git, else when its record was made.
fn brief_changed_at(paths: &Paths, repo: &Path, id: &str) -> Option<chrono::DateTime<chrono::Utc>> {
    let state = project_state_dir_at(paths, repo);
    let mut found = crate::brief::find_brief(paths, id);
    let at = found.iter().position(|(dir, _)| *dir == state).unwrap_or(0);
    if found.is_empty() {
        return None;
    }
    let (_, mut record) = found.swap_remove(at);
    let project = PathBuf::from(&record.project_dir);
    if let Err(e) = crate::brief::refresh_versions(paths, &project, &mut record) {
        eprintln!("could not bring brief {id}'s versions up to date: {e}");
    }
    record
        .versions
        .iter()
        .filter_map(|v| instant(&v.at))
        .max()
        .or_else(|| instant(&record.created))
}
/// Set cycle `cycle_id`'s stale note from the records, with no model turn,
/// and return whether the record was written.
///
/// The note names every unlisted entry that joined after the newest version
/// of the brief of some listed entry still ahead (ready or waiting), and the
/// briefs it outran; it is cleared when there is none. Listed work landing
/// is what those briefs were written for, so it never counts, and an entry
/// whose arc is pinned under `stale` is left out. A spike or a checklist is
/// neither: it has no brief to outrun, and finishing one lands nothing. The
/// record is written only when the note's entries or briefs change, and an
/// act is logged only when it gains an entry.
pub fn tend_stale(paths: &Paths, repo: &Path, cycle_id: &str) -> Result<bool, ArcError> {
    let Some(_held) = hold_cycle(paths, repo, cycle_id)? else {
        return Err(ArcError::Refused(format!(
            "this checkout has no cycle {cycle_id}"
        )));
    };
    let mut record = load(paths, repo, cycle_id)?;
    let log = arc_log_text(paths, repo);
    let states: BTreeMap<u32, EntryState> = entry_states(&log, &record).into_iter().collect();
    let state = |e: &CycleEntry| states.get(&e.n).copied();

    let mut ahead: BTreeMap<String, chrono::DateTime<chrono::Utc>> = BTreeMap::new();
    for e in record
        .entries
        .iter()
        .filter(|e| e.listed && matches!(state(e), Some(EntryState::Ready | EntryState::Waiting)))
    {
        if e.brief_id.is_empty() || ahead.contains_key(&e.brief_id) {
            continue;
        }
        if let Some(at) = brief_changed_at(paths, repo, &e.brief_id) {
            ahead.insert(e.brief_id.clone(), at);
        }
    }

    let mut landed: Vec<u32> = Vec::new();
    let mut briefs: BTreeSet<String> = BTreeSet::new();
    let mut landed_names: Vec<(u32, String)> = Vec::new();
    for e in record
        .entries
        .iter()
        .filter(|e| !e.listed && state(e) == Some(EntryState::Joined))
    {
        let Some(name) = arc_name_of(e) else { continue };
        if pinned(&record, STALE, &name) {
            continue;
        }
        let Some(joined) = joined_at(&log, e) else {
            continue;
        };
        let outran: Vec<&String> = ahead
            .iter()
            .filter(|(_, changed)| **changed < joined)
            .map(|(id, _)| id)
            .collect();
        if outran.is_empty() {
            continue;
        }
        landed.push(e.n);
        landed_names.push((e.n, called(e)));
        briefs.extend(outran.into_iter().cloned());
    }
    landed.sort_unstable();
    let briefs: Vec<String> = briefs.into_iter().collect();

    let stored = record
        .stale
        .as_ref()
        .map(|s| (s.landed.clone(), s.briefs.clone()));
    let now = (!landed.is_empty()).then(|| (landed.clone(), briefs.clone()));
    if stored == now {
        return Ok(false);
    }
    let before: BTreeSet<u32> = stored
        .map(|(l, _)| l)
        .unwrap_or_default()
        .into_iter()
        .collect();
    let gained: Vec<&(u32, String)> = landed_names
        .iter()
        .filter(|(n, _)| !before.contains(n))
        .collect();
    if !gained.is_empty() {
        let mut evidence: Vec<Evidence> = Vec::new();
        for (n, _) in &gained {
            let stages = record
                .entry(*n)
                .and_then(|e| e.arc.as_ref())
                .map(|link| {
                    crate::arc::generation_stages(&log, &link.name, link.created.as_deref())
                })
                .unwrap_or_default();
            for stage in stages {
                let ev = Evidence {
                    session: stage.session_id,
                    turn: None,
                };
                if !evidence.contains(&ev) {
                    evidence.push(ev);
                }
            }
        }
        let names: Vec<&str> = gained.iter().map(|(_, name)| name.as_str()).collect();
        record.acts.push(KeeperAct {
            extra: crate::record_version::Extra::new(),
            id: Some(super::record::act_id()),
            subject: Some(ActSubject::Cycle),
            at: now_iso8601(),
            kind: STALE.to_string(),
            what: format!(
                "Said the briefs ahead are stale: {} landed after they last changed",
                names.join(", ")
            ),
            why: None,
            evidence,
        });
    }
    record.stale = now.map(|(landed, briefs)| StaleNote {
        extra: crate::record_version::Extra::new(),
        at: now_iso8601(),
        landed,
        briefs,
    });
    save(&mut record)?;
    Ok(true)
}
