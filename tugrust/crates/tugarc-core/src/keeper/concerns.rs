//! What the keeper may have to judge on a subject, keyed by the evidence it
//! rests on, and which of them an answer settled.

use super::*;
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::Path;
use tugcore::instance::Paths;

use crate::cycle::{
    CycleEntry, CycleRecord, EntryState, arc_log_text, cycles, entry_states, is_carried,
};
use crate::sketch::brief_sourced;
use crate::statement::read_statement;

/// Something on a subject the keeper may have to judge, keyed by the
/// evidence it rests on: a key the subject's settled list holds needs no
/// model turn.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Concern {
    /// One of `ungrounded-sketch`, `following-sketch`, `held-list`, `two-lists`, `name-mismatch`
    /// or `unlisted-elsewhere`.
    pub kind: &'static str,
    pub key: String,
    /// A sentence saying what was found, for the model's input.
    pub detail: String,
    /// What the concern is about, where its kind has more than one per
    /// subject: a sketch's letter, a carried entry's number, or the cycle an
    /// adopt would take from. A change answers it when it names the same.
    #[serde(skip)]
    pub about: Option<String>,
}

/// The change kind that answers a concern of `kind`.
fn answering_kind(kind: &str) -> Option<&'static str> {
    Some(match kind {
        "ungrounded-sketch" => "ground-sketch",
        "held-list" => "found-cycle",
        "two-lists" => "remove-queued",
        "name-mismatch" => "match-entry",
        "unlisted-elsewhere" => "adopt",
        "following-sketch" => "propose",
        _ => return None,
    })
}

/// What a change names that a concern of its kind can be about.
fn change_about(change: &Change) -> Option<String> {
    match change {
        Change::GroundSketch { letter, .. } => Some(letter.clone()),
        Change::MatchEntry { carried, .. } => Some(carried.to_string()),
        Change::Adopt { cycle, .. } => Some(cycle.clone()),
        Change::Propose { letter, .. } => Some(lettered(letter)),
        _ => None,
    }
}

/// The keys of `shown` a run's answer settled. `answer` is each change the
/// model returned with whether it was applied.
///
/// A concern is settled when a change that answers it was applied, or when
/// the model, shown it, returned no change that answers it. A change that
/// answers it and was dropped or refused leaves it open, so the next wake
/// asks again: a refusal is the record's word, not the user's.
pub fn answered_keys(shown: &[Concern], answer: &[(Change, bool)]) -> Vec<String> {
    shown
        .iter()
        .filter(|c| {
            let answering: Vec<bool> = answer
                .iter()
                .filter(|(change, _)| {
                    Some(change.kind()) == answering_kind(c.kind)
                        && (c.about.is_none() || change_about(change) == c.about)
                })
                .map(|(_, applied)| *applied)
                .collect();
            answering.is_empty() || answering.iter().any(|applied| *applied)
        })
        .map(|c| c.key.clone())
        .collect()
}

/// The concerns of `subject`, each keyed by what it rests on. A concern whose
/// change is pinned on its key is left out. `canon` maps a session id to one
/// id for its whole line, so two segments of one session are one list.
///
/// A cycle's concerns are a sketch written only from a brief, a sketch that
/// follows another and has never been proposed as a want of its own, unopened
/// listed entries stated by two or more sessions, an arc opened under a name
/// no list used on a brief a queued entry holds, and a cycle of one elsewhere
/// whose arc started after this run's first listed entry. A held list's
/// concern is that it holds an arc.
pub fn concerns(
    paths: &Paths,
    repo: &Path,
    subject: &Subject,
    canon: &dyn Fn(&str) -> String,
) -> Vec<Concern> {
    match subject {
        Subject::Held(session) => held_concerns(paths, repo, session),
        Subject::Cycle(id) => {
            let all = cycles(paths, repo);
            let Some(record) = all.iter().find(|r| &r.id == id) else {
                return Vec::new();
            };
            let log = arc_log_text(paths, repo);
            let mut out = Vec::new();
            out.extend(ungrounded_sketches(paths, repo, record));
            out.extend(following_sketches(record));
            out.extend(two_lists(&log, record, canon));
            out.extend(name_mismatches(&log, record));
            out.extend(unlisted_elsewhere(&log, record, &all));
            out
        }
    }
}

fn held_concerns(paths: &Paths, repo: &Path, session: &str) -> Vec<Concern> {
    let Some(stored) = read_statement(paths, repo, session) else {
        return Vec::new();
    };
    let held = stored.held().count();
    if held == 0 {
        return Vec::new();
    }
    let turn = stored.turn.map(|t| t.to_string()).unwrap_or_default();
    vec![Concern {
        kind: "held-list",
        key: format!("held-list:{session}:{turn}"),
        detail: format!(
            "session {session} stated a list of {held} arcs whose briefs are on no cycle"
        ),
        about: None,
    }]
}

fn ungrounded_sketches(paths: &Paths, repo: &Path, record: &CycleRecord) -> Vec<Concern> {
    let root = crate::sketch::sketch_root(paths, repo);
    record
        .sketches
        .iter()
        .filter(|s| s.dropped.is_none())
        .filter(|s| !pinned(record, "ground-sketch", &s.letter))
        .filter(|s| {
            crate::sketch::find_sketch(paths, &s.id)
                .into_iter()
                .any(|(_, r)| r.dir == root.join(&s.id) && brief_sourced(&r))
        })
        .map(|s| Concern {
            kind: "ungrounded-sketch",
            key: format!("ungrounded-sketch:{}", s.id),
            detail: format!(
                "sketch {} was written from a brief and names no turn",
                s.letter
            ),
            about: Some(s.letter.clone()),
        })
        .collect()
}

/// A sketch that follows another and that nobody has proposed as a want of
/// its own. The record is the whole test: a proposal waiting on the user
/// answers it, a declined one is never offered to the model again, and a
/// confirmed sketch follows nothing.
fn following_sketches(record: &CycleRecord) -> Vec<Concern> {
    record
        .sketches
        .iter()
        .filter(|s| s.dropped.is_none() && s.proposal.is_none())
        .filter_map(|s| s.follows.as_ref().map(|follows| (s, follows)))
        .map(|(s, follows)| Concern {
            kind: "following-sketch",
            key: format!("following-sketch:{}", s.id),
            detail: format!(
                "sketch {} follows sketch {follows}; it may be a want of its own",
                s.letter
            ),
            about: Some(s.letter.clone()),
        })
        .collect()
}

/// The listed entries of `record` no arc has opened. A spike or a checklist
/// is none of them: no arc opens on one, and no list states one.
pub(super) fn unopened_listed<'a>(log: &str, record: &'a CycleRecord) -> Vec<&'a CycleEntry> {
    let states: BTreeMap<u32, EntryState> = entry_states(log, record).into_iter().collect();
    record
        .entries
        .iter()
        .filter(|e| e.listed && e.work.is_none())
        .filter(|e| {
            matches!(
                states.get(&e.n),
                Some(EntryState::Ready | EntryState::Waiting)
            )
        })
        .collect()
}

fn two_lists(log: &str, record: &CycleRecord, canon: &dyn Fn(&str) -> String) -> Vec<Concern> {
    // Each line's latest statement turn among the entries it stated. An
    // entry pinned against removal is no longer in contention.
    let mut lines: BTreeMap<String, Option<u32>> = BTreeMap::new();
    for e in unopened_listed(log, record) {
        let Some(stated) = &e.stated_by else { continue };
        if arc_name_of(e).is_some_and(|name| pinned(record, "remove-queued", &name)) {
            continue;
        }
        let turn = lines.entry(canon(&stated.session)).or_insert(None);
        *turn = (*turn).max(stated.turn);
    }
    if lines.len() < 2 {
        return Vec::new();
    }
    let parts: Vec<String> = lines
        .iter()
        .map(|(session, turn)| {
            format!(
                "{session}@{}",
                turn.map(|t| t.to_string()).unwrap_or_default()
            )
        })
        .collect();
    vec![Concern {
        kind: "two-lists",
        key: format!("two-lists:{}", parts.join(",")),
        detail: format!(
            "{} sessions stated the queued arcs of this cycle",
            lines.len()
        ),
        about: None,
    }]
}

fn name_mismatches(log: &str, record: &CycleRecord) -> Vec<Concern> {
    let queued = unopened_listed(log, record);
    record
        .entries
        .iter()
        .filter(|e| !e.listed && e.listed_as.is_none() && is_carried(log, e))
        .filter(|e| !e.brief_id.is_empty() && queued.iter().any(|q| q.brief_id == e.brief_id))
        .filter_map(|e| arc_name_of(e).map(|name| (e.n, name)))
        .filter(|(_, name)| !pinned(record, "match-entry", name))
        .map(|(n, name)| Concern {
            kind: "name-mismatch",
            detail: format!(
                "arc {name} opened under a name no list used, on a brief a queued entry holds"
            ),
            key: format!("name-mismatch:{name}"),
            about: Some(n.to_string()),
        })
        .collect()
}

fn unlisted_elsewhere(log: &str, record: &CycleRecord, all: &[CycleRecord]) -> Vec<Concern> {
    all.iter()
        .filter(|other| other.id != record.id)
        .filter_map(|other| {
            let e = adopt_candidate(log, record, other).ok()?;
            let link = e.arc.as_ref()?;
            let started = link.created.as_deref()?;
            Some(Concern {
                kind: "unlisted-elsewhere",
                key: format!("unlisted-elsewhere:{}@{started}", link.name),
                detail: format!(
                    "arc {} is alone on cycle {} and started after this run began",
                    link.name, other.id
                ),
                about: Some(other.id.clone()),
            })
        })
        .collect()
}

/// The one entry of `other` that `record` may adopt, or why it may not: the
/// whole test, which the concern that offers an adopt and the adopt itself
/// both run. `other` holds one entry, not moved away, stated by no list and
/// carried by an arc that started after `record`'s run began, which is at
/// least two listed entries, its spikes and checklists aside; and the adopt
/// is not pinned on the arc.
pub(super) fn adopt_candidate<'a>(
    log: &str,
    record: &CycleRecord,
    other: &'a CycleRecord,
) -> Result<&'a CycleEntry, String> {
    let from = &other.id;
    if other.moved_to.is_some() {
        return Err(format!(
            "cycle {from}'s work already moved to another cycle"
        ));
    }
    let [e] = other.entries.as_slice() else {
        return Err(format!(
            "cycle {from} has {} entries; only a cycle of one is adopted",
            other.entries.len()
        ));
    };
    if e.stated_by.is_some() {
        return Err(format!("the entry of cycle {from} is on a stated list"));
    }
    if !is_carried(log, e) {
        return Err(format!(
            "the entry of cycle {from} is not carried by an arc"
        ));
    }
    let listed: Vec<&CycleEntry> = record
        .entries
        .iter()
        .filter(|e| e.listed && e.work.is_none())
        .collect();
    let first = (listed.len() >= 2)
        .then(|| listed.iter().filter_map(|e| instant(&e.added)).min())
        .flatten();
    let started = e
        .arc
        .as_ref()
        .and_then(|l| l.created.as_deref())
        .and_then(instant);
    match (first, started) {
        (Some(first), Some(started)) if started > first => {}
        _ => {
            return Err(format!(
                "the arc of cycle {from} did not start after cycle {}'s run began",
                record.id
            ));
        }
    }
    if arc_name_of(e).is_some_and(|name| pinned(record, "adopt", &name)) {
        return Err("pinned".into());
    }
    Ok(e)
}
