//! Applying a statement: making a session's queued arcs on each cycle
//! match the run it stated, as one unit per cycle.

use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;
use tugcore::instance::Paths;
use tugtool_core::paths::project_state_dir_at;
use tugtool_core::session::now_iso8601;

use crate::cycle::{
    CycleEntry, CycleRecord, EntryState, NewEntry, StatedBy, add_entry_held, arc_log_text, cycles,
    entry_states, hold_cycle, is_carried, load, log_work, next_number, normal_brief,
    queued_letters, save, wait_loop,
};
use crate::error::ArcError;
use crate::log::validate_arc_name;
use crate::record_lock::{LockMode, hold};
use crate::record_store::write_atomically;
use crate::work_log::{By, Privacy, WorkKind, WorkObject};

use super::parse::*;
use super::store::*;

/// Make the session's queued arcs match `statement`, as one unit per cycle.
///
/// A fence is the whole of the session's run on each cycle it touches. A
/// prose statement only ever adds: each command line queues its arc or names
/// it as next and removes nothing, however many lines there are, since a
/// recap is the commonest thing a model writes. On a fence, every replaced
/// arc's entry is removed when the statement added
/// it and returned to what it was when it only named it; an entry whose arc
/// is open or joined, one another session stated, and one queued by hand are
/// never touched. A statement none of whose arcs is on a cycle is held, in
/// the session's statement record. Nothing is written for a private session,
/// and a statement equal to the stored one that moves nothing appends no
/// line. A statement that names one brief for two arcs, or a brief another
/// arc already holds, is refused whole and writes nothing: every arc has a
/// brief of its own.
///
/// A statement lists arcs and replaces only arcs. A spike or a checklist on
/// the cycle is never removed by one, and a wait an arc has on one stays,
/// whether or not the list repeats it.
pub fn state_arcs(
    paths: &Paths,
    repo: &Path,
    statement: &Statement,
    by: &By,
) -> Result<Stated, ArcError> {
    apply(paths, repo, statement, by, false)
}

/// Re-apply every stored statement that holds an arc and names `arc`: the
/// door has just placed `arc`, so the rest of its list joins that cycle.
pub fn ground_statements(paths: &Paths, repo: &Path, arc: &str) -> Result<Vec<Stated>, ArcError> {
    let mut out = Vec::new();
    for record in statements(paths, repo) {
        if record.held().next().is_none() || !record.arcs.iter().any(|a| a.name == arc) {
            continue;
        }
        out.push(reapply(paths, repo, &record)?);
    }
    Ok(out)
}

/// Re-apply the stored statement of `session` when it holds an arc: a cycle
/// has just been given to one of its arcs, so the rest of its list joins it.
/// `None` when the session has no stored statement or it holds nothing.
pub fn ground_statement(
    paths: &Paths,
    repo: &Path,
    session: &str,
) -> Result<Option<Stated>, ArcError> {
    match read_statement(paths, repo, session) {
        Some(record) if record.held().next().is_some() => reapply(paths, repo, &record).map(Some),
        _ => Ok(None),
    }
}

/// The session who stated `record`, as the apply that re-applies it: its
/// latest segment, wearing every other id of the line it stated under.
pub fn stated_by(record: &StatementRecord) -> By {
    // A private session's statement is never stored, so this one is public.
    let mut segments: Vec<String> = Vec::new();
    for id in std::iter::once(record.key()).chain(record.stated_by.iter().map(String::as_str)) {
        if id != record.session && !segments.iter().any(|s| s == id) {
            segments.push(id.to_string());
        }
    }
    By {
        session: Some(record.session.clone()),
        turn: record.turn,
        privacy: Privacy::Public,
        segments,
    }
}

/// What a list means, compared across two statements of it: each live arc's
/// name, its brief in one spelling, and the arcs it waits on, the one before
/// it when it names none.
fn meaning<'a>(
    arcs: impl Iterator<Item = (&'a str, &'a str, Option<&'a Vec<String>>)>,
) -> BTreeSet<(String, String, Vec<String>)> {
    let mut previous: Option<&str> = None;
    let mut out = BTreeSet::new();
    for (name, brief, after) in arcs {
        let mut waits: Vec<String> = match after {
            Some(after) => after.clone(),
            None => previous.map(String::from).into_iter().collect(),
        };
        waits.sort();
        waits.dedup();
        out.insert((name.to_string(), normal_brief(brief).to_string(), waits));
        previous = Some(name);
    }
    out
}

fn reapply(paths: &Paths, repo: &Path, record: &StatementRecord) -> Result<Stated, ArcError> {
    apply(paths, repo, &record.statement(), &stated_by(record), true)
}

/// One stated arc on its way through an apply.
struct Plan {
    arc: StatedArc,
    brief_id: String,
    /// The brief's path as this checkout names it: absolute for a brief in
    /// another project.
    brief_path: String,
    class: Class,
    /// The index of its cycle among the loaded records.
    cycle: Option<usize>,
    /// Its entry on that cycle.
    n: Option<u32>,
    skip: Option<String>,
    /// Taken off its cycle by the keeper or by hand, and stated again as the
    /// same list:
    /// kept in the statement record and placed on no entry.
    taken: bool,
    /// The records outside its cycle its `after` names
    /// ([`crate::waits::Wait`]), resolved before any cycle is held.
    outside: Vec<crate::waits::Wait>,
}

impl Plan {
    fn skipped(arc: &StatedArc, reason: String) -> Plan {
        Plan {
            arc: arc.clone(),
            brief_id: String::new(),
            brief_path: String::new(),
            class: Class::New,
            cycle: None,
            n: None,
            skip: Some(reason),
            taken: false,
            outside: Vec::new(),
        }
    }

    fn live(&self) -> bool {
        self.skip.is_none()
    }

    fn moves(&self) -> bool {
        self.live() && !self.taken && matches!(self.class, Class::Mine | Class::New)
    }
}

/// An entry named or added by an apply, for its `arc.queued` line.
struct Queued {
    cycle: String,
    n: u32,
    arc: String,
    brief_id: String,
    label: Option<String>,
}

fn apply(
    paths: &Paths,
    repo: &Path,
    statement: &Statement,
    by: &By,
    grounded: bool,
) -> Result<Stated, ArcError> {
    let mut out = Stated {
        status: StatedStatus::Unrecorded,
        arcs: Vec::new(),
        removed: BTreeMap::new(),
        warnings: Vec::new(),
        refused: None,
    };
    let session = match by.public_session() {
        None => return Ok(out),
        Some(s) => s.to_owned(),
    };
    // The rule the check and the reader hold a statement to, held here too,
    // so a stored statement re-applied keeps to it as well.
    let vetted = match vet(statement.arcs.clone()) {
        Ok((arcs, warnings)) => {
            out.warnings.extend(warnings);
            Statement {
                arcs,
                source: statement.source,
            }
        }
        Err(e) => {
            out.warnings.push(e.clone());
            out.status = StatedStatus::Refused;
            out.refused = Some(e);
            return Ok(out);
        }
    };
    let statement = &vetted;
    // A brief another arc holds refuses the statement whole, before any
    // brief is minted or any cycle is touched.
    if let Err(e) = held(paths, repo, statement, by) {
        out.warnings.push(e.clone());
        out.status = StatedStatus::Refused;
        out.refused = Some(e);
        return Ok(out);
    }
    if !valid_session_id(&session) {
        return Err(ArcError::Refused(format!(
            "{session} is not a session id a statement can be kept under"
        )));
    }
    let state_dir = project_state_dir_at(paths, repo);
    fs::create_dir_all(&state_dir)
        .map_err(|e| ArcError::io("could not create the state dir", &state_dir, e))?;
    let _statements = hold(&state_dir, STATEMENTS_LOCK, LockMode::Wait)?;
    // The line's record, found under any segment the session has worn.
    let ids: Vec<&str> = std::iter::once(session.as_str())
        .chain(by.segments.iter().map(String::as_str))
        .collect();
    let stored = line_record(paths, repo, &ids);

    // Every arc that can be applied has a valid name and a brief on disk,
    // in this project or another, and its brief's record in that project's
    // store, before any cycle lock is taken.
    let mut plans: Vec<Plan> = Vec::new();
    for arc in &statement.arcs {
        if let Err(e) = validate_arc_name(&arc.name) {
            plans.push(Plan::skipped(arc, format!("not a valid arc name: {e}")));
            continue;
        }
        if let Some(why) = unplaceable(repo, &arc.brief) {
            plans.push(Plan::skipped(arc, why));
            continue;
        }
        match crate::brief::ensure(paths, repo, &arc.brief, by) {
            Ok(found) => {
                // An `after` that names a record rather than an arc is a
                // wait outside the cycle; one that names nothing is said and
                // left out, as an arc with no entry is.
                let mut outside = Vec::new();
                for name in arc.after.iter().flatten() {
                    if !crate::waits::names_a_record(name) {
                        continue;
                    }
                    match crate::waits::resolve(paths, repo, "", name) {
                        Ok(crate::waits::WaitName::Record(w)) => outside.push(w),
                        Ok(crate::waits::WaitName::Number(_)) => {}
                        Err(e) => out.warnings.push(format!("{}: {e}", arc.name)),
                    }
                }
                plans.push(Plan {
                    arc: arc.clone(),
                    brief_path: found.path_here(),
                    brief_id: found.id,
                    class: Class::New,
                    cycle: None,
                    n: None,
                    skip: None,
                    taken: false,
                    outside,
                })
            }
            Err(e) => plans.push(Plan::skipped(arc, e.to_string())),
        }
    }
    for p in plans.iter().filter(|p| !p.live()) {
        out.warnings.push(format!(
            "{}: {}",
            p.arc.name,
            p.skip.clone().unwrap_or_default()
        ));
    }
    if !plans.iter().any(Plan::live) {
        out.arcs = results(&plans, &[]);
        return Ok(out);
    }
    // Whether this is the stored list again: the same live arcs, briefs and
    // waits, however the briefs were spelled and whichever arcs were skipped.
    let restated = stored.as_ref().is_some_and(|s| {
        meaning(
            s.arcs
                .iter()
                .map(|a| (a.name.as_str(), a.brief.as_str(), a.after.as_ref())),
        ) == meaning(plans.iter().filter(|p| p.live()).map(|p| {
            (
                p.arc.name.as_str(),
                p.brief_path.as_str(),
                p.arc.after.as_ref(),
            )
        }))
    });

    // Every cycle of the checkout, held in ascending id order and loaded
    // under its lock, the most recently changed first.
    let listed = cycles(paths, repo);
    let mut ids: Vec<&str> = listed.iter().map(|r| r.id.as_str()).collect();
    ids.sort_unstable();
    let mut held = Vec::new();
    for id in &ids {
        held.push(hold_cycle(paths, repo, id)?);
    }
    let mut records: Vec<CycleRecord> = listed
        .iter()
        .filter_map(|r| load(paths, repo, &r.id).ok())
        .collect();
    let log = arc_log_text(paths, repo);
    let states: Vec<BTreeMap<u32, EntryState>> = records
        .iter()
        .map(|r| entry_states(&log, r).into_iter().collect())
        .collect();
    let own = |e: &CycleEntry| e.stated_by.as_ref().is_some_and(|s| by.is_own(&s.session));

    // Classify each arc, and give it a cycle.
    for p in plans.iter_mut().filter(|p| p.skip.is_none()) {
        let name = p.arc.name.as_str();
        let mut carried = None;
        let mut open = None;
        for (ri, r) in records.iter().enumerate() {
            for e in &r.entries {
                let named = e.arc_name.as_deref() == Some(name)
                    || e.arc.as_ref().is_some_and(|l| l.name == name)
                    || e.listed_as.as_deref() == Some(name);
                if !named {
                    continue;
                }
                if is_carried(&log, e) {
                    carried.get_or_insert((ri, e.n));
                } else if e.arc_name.as_deref() == Some(name)
                    && !states[ri].get(&e.n).is_some_and(|s| s.is_settled())
                {
                    open.get_or_insert((ri, e.n, own(e)));
                }
            }
        }
        (p.class, p.cycle, p.n) = match (carried, open) {
            (Some((ri, n)), _) => (Class::Carried, Some(ri), Some(n)),
            (None, Some((ri, n, true))) => (Class::Mine, Some(ri), Some(n)),
            (None, Some((ri, n, false))) => (Class::Foreign, Some(ri), Some(n)),
            (None, None) => {
                let id = p.brief_id.as_str();
                let holding = records.iter().position(|r| {
                    r.entries.iter().any(|e| e.of_brief(id))
                        || r.sketches.iter().any(|s| s.brief_id.as_deref() == Some(id))
                });
                (Class::New, holding, None)
            }
        };
    }
    let anchor = plans.iter().filter(|p| p.live()).find_map(|p| p.cycle);

    let names: BTreeSet<&str> = statement.arcs.iter().map(|a| a.name.as_str()).collect();
    let mut queued: Vec<Queued> = Vec::new();
    let mut touched: BTreeSet<usize> = BTreeSet::new();
    let mut changed = false;
    // A fence replaces the line's held list whether or not a name overlaps;
    // a prose list only adds to it.
    let restates = statement.source == Source::Fence;

    if let Some(anchor) = anchor {
        for p in plans.iter_mut().filter(|p| p.live() && p.cycle.is_none()) {
            p.cycle = Some(anchor);
        }
        // An arc the keeper or the user took off stays off while the session
        // states the same list; a different list is a fresh decision, and
        // clears the session's marks on every cycle it touches.
        for p in plans
            .iter_mut()
            .filter(|p| p.live() && p.class == Class::New)
        {
            let Some(ri) = p.cycle else { continue };
            let marked = records[ri].taken_off.iter().any(|t| {
                t.arc_name == p.arc.name
                    && by.is_own(&t.session)
                    && t.brief_id.as_ref().is_none_or(|b| *b == p.brief_id)
            });
            if marked && restated {
                p.taken = true;
            }
        }
        touched = plans
            .iter()
            .filter(|p| p.live())
            .filter_map(|p| p.cycle)
            .collect();
        for &ri in &touched {
            let replaces = statement.source == Source::Fence;
            let pass = CyclePass {
                paths,
                repo,
                by,
                session: &session,
                log: &log,
                states: &states[ri],
                names: &names,
                fence: statement.source == Source::Fence,
                replaces,
                clears_taken: !restated,
                ri,
            };
            let (saved, removed, mut named) =
                pass.run(&mut records[ri], &mut plans, &mut out.warnings)?;
            changed |= saved;
            if !removed.is_empty() {
                out.removed.insert(records[ri].id.clone(), removed);
            }
            queued.append(&mut named);
        }
    }
    drop(held);

    for q in &queued {
        let mut detail = serde_json::json!({ "arc": q.arc, "brief": q.brief_id });
        if let Some(label) = &q.label {
            detail["label"] = Value::String(label.clone());
        }
        log_work(
            paths,
            repo,
            WorkKind::ArcQueued,
            WorkObject::Cycle {
                cycle: q.cycle.clone(),
                n: q.n,
            },
            detail,
            by,
        );
    }

    let cycle_ids: Vec<String> = records.iter().map(|r| r.id.clone()).collect();
    out.arcs = results(&plans, &cycle_ids);
    let mut arcs: Vec<RecordedArc> = plans
        .iter()
        .filter(|p| p.live())
        .map(|p| RecordedArc {
            name: p.arc.name.clone(),
            brief: p.brief_path.clone(),
            brief_id: p.brief_id.clone(),
            label: p.arc.label.clone(),
            after: p.arc.after.clone(),
            // A taken-off arc keeps its cycle and no entry, so it does not
            // read as held.
            cycle: if p.taken { p.cycle } else { p.n.and(p.cycle) }.map(|ri| cycle_ids[ri].clone()),
            n: p.cycle.and(p.n),
        })
        .collect();
    if !restates {
        // An additive list does not erase the arcs an earlier one left held.
        if let Some(s) = &stored {
            for a in s.held().filter(|a| !names.contains(a.name.as_str())) {
                arcs.push(a.clone());
            }
        }
    }
    // The line keeps one record, filed under its first stating segment, and
    // names every segment that has stated into it.
    let key = stored
        .as_ref()
        .map_or_else(|| session.clone(), |s| s.key().to_string());
    let mut segments: Vec<String> = stored
        .as_ref()
        .map(|s| {
            let mut ids = s.stated_by.clone();
            if !ids.contains(&s.session) {
                ids.push(s.session.clone());
            }
            ids
        })
        .unwrap_or_default();
    let new_segment = !segments.contains(&session);
    if new_segment {
        segments.push(session.clone());
    }
    let unchanged =
        !changed && queued.is_empty() && stored.as_ref().is_some_and(|s| s.arcs == arcs);
    if unchanged && !new_segment {
        out.status = StatedStatus::Unchanged;
        return Ok(out);
    }

    let record = StatementRecord {
        v: STATEMENT_VERSION,
        session: session.clone(),
        line: Some(key.clone()),
        stated_by: segments,
        turn: by.turn,
        at: now_iso8601(),
        source: statement.source,
        arcs,
    };
    let dir = statements_dir(paths, repo);
    fs::create_dir_all(&dir)
        .map_err(|e| ArcError::io("could not create the statement store", &dir, e))?;
    let json = serde_json::to_string_pretty(&record)
        .map_err(|e| ArcError::Refused(format!("could not serialize the statement: {e}")))?;
    write_atomically(
        &dir.join(format!("{key}.json")),
        (json + "\n").as_bytes(),
        "statement",
    )?;
    if unchanged {
        // A new segment of the line stated the same list: the record now
        // names it, and nothing moved, so no line is appended.
        out.status = StatedStatus::Unchanged;
        return Ok(out);
    }

    let mut detail = serde_json::json!({
        "arcs": statement.arcs.iter().map(|a| a.name.as_str()).collect::<Vec<_>>(),
        "source": statement.source,
        "cycles": touched.iter().map(|&ri| cycle_ids[ri].as_str()).collect::<Vec<_>>(),
        "added": queued.iter().map(|q| q.arc.as_str()).collect::<Vec<_>>(),
        "removed": out.removed.values().flatten().map(String::as_str).collect::<Vec<_>>(),
        "held": record.held().map(|a| a.name.as_str()).collect::<Vec<_>>(),
    });
    if grounded {
        detail["grounded"] = Value::Bool(true);
    }
    log_work(
        paths,
        repo,
        WorkKind::ArcsStated,
        WorkObject::Stated { stated: session },
        detail,
        by,
    );
    out.status = StatedStatus::Stated;
    Ok(out)
}

/// Each plan's result, in statement order.
fn results(plans: &[Plan], cycle_ids: &[String]) -> Vec<ArcResult> {
    plans
        .iter()
        .map(|p| {
            let outcome = match (&p.skip, p.cycle, p.n) {
                (None, _, _) if p.taken => ArcOutcome::Skipped {
                    reason: "taken off by the keeper".into(),
                },
                (Some(reason), _, _) => ArcOutcome::Skipped {
                    reason: reason.clone(),
                },
                (None, Some(ri), Some(n)) => {
                    let cycle = cycle_ids[ri].clone();
                    match p.class {
                        Class::Carried | Class::Foreign => ArcOutcome::Untouched { cycle, n },
                        Class::Mine | Class::New => ArcOutcome::Queued { cycle, n },
                    }
                }
                _ => ArcOutcome::Held,
            };
            ArcResult {
                name: p.arc.name.clone(),
                class: p.skip.is_none().then_some(p.class),
                outcome,
            }
        })
        .collect()
}

/// One cycle's share of an apply: what it removes, names, adds and waits.
struct CyclePass<'a> {
    paths: &'a Paths,
    repo: &'a Path,
    by: &'a By,
    session: &'a str,
    log: &'a str,
    /// Each entry's state as the record was loaded.
    states: &'a BTreeMap<u32, EntryState>,
    /// Every name the statement gives.
    names: &'a BTreeSet<&'a str>,
    fence: bool,
    replaces: bool,
    /// Whether the statement differs from the stored one, so the keeper's
    /// marks of this session's taken-off arcs are cleared.
    clears_taken: bool,
    /// The cycle's index among the loaded records.
    ri: usize,
}

impl CyclePass<'_> {
    fn own(&self, e: &CycleEntry) -> bool {
        e.stated_by
            .as_ref()
            .is_some_and(|s| self.by.is_own(&s.session))
    }

    fn standing(&self, e: &CycleEntry) -> bool {
        !is_carried(self.log, e)
            && e.dropped.is_none()
            && !self.states.get(&e.n).is_some_and(|s| s.is_settled())
    }

    fn stated_by(&self, added: bool) -> StatedBy {
        StatedBy {
            extra: crate::record_version::Extra::new(),
            session: self.session.to_string(),
            turn: self.by.turn,
            added,
        }
    }

    /// Apply the plans on this cycle to `record`, and save it once when it
    /// changed. Returns whether it was saved, the names it removed, and the
    /// entries it named or added.
    fn run(
        &self,
        record: &mut CycleRecord,
        plans: &mut [Plan],
        warnings: &mut Vec<String>,
    ) -> Result<(bool, Vec<String>, Vec<Queued>), ArcError> {
        let before = record.entries.clone();
        let before_next = record.next_n;
        let before_taken = record.taken_off.clone();
        if self.clears_taken {
            record.taken_off.retain(|t| !self.by.is_own(&t.session));
        }
        let own_set: BTreeSet<u32> = record
            .entries
            .iter()
            .filter(|e| self.own(e))
            .map(|e| e.n)
            .collect();
        let here = |p: &Plan, ri: usize| p.live() && p.cycle == Some(ri);
        // The spikes and checklists, which no list of arcs speaks for.
        let work: BTreeSet<u32> = record
            .entries
            .iter()
            .filter(|e| e.work.is_some())
            .map(|e| e.n)
            .collect();
        let on_work = |w: &crate::waits::Wait| crate::waits::names_work(self.paths, self.repo, w);

        // A mine arc whose entry holds another brief starts over as new.
        for p in plans
            .iter_mut()
            .filter(|p| here(p, self.ri) && p.class == Class::Mine)
        {
            let entry = p.n.and_then(|n| record.entry(n));
            if entry.is_some_and(|e| e.brief_id != p.brief_id) {
                if self.replaces {
                    p.class = Class::New;
                } else {
                    warnings.push(format!(
                        "{}: queued with another brief, left as it is",
                        p.arc.name
                    ));
                    p.class = Class::Foreign;
                }
            }
        }

        // The replaced: every standing entry of this session's not named by
        // the statement, or named for an arc that starts over.
        let mut removed: BTreeSet<u32> = BTreeSet::new();
        let mut removed_names: Vec<String> = Vec::new();
        // The waits on spikes and checklists of each arc that starts over,
        // by its name, with the number of the entry it leaves.
        let mut left: BTreeMap<String, (u32, Vec<u32>, Vec<crate::waits::Wait>)> = BTreeMap::new();
        if self.replaces {
            let restarted: BTreeSet<u32> = plans
                .iter()
                .filter(|p| here(p, self.ri) && p.class == Class::New)
                .filter_map(|p| p.n)
                .collect();
            for i in 0..record.entries.len() {
                let e = &record.entries[i];
                let Some(name) = e.arc_name.clone() else {
                    continue;
                };
                if !self.own(e) || !self.standing(e) {
                    continue;
                }
                let restart = restarted.contains(&e.n);
                if self.names.contains(name.as_str()) && !restart {
                    continue;
                }
                if restart {
                    let waits = e.waits.iter().copied().filter(|w| work.contains(w));
                    let outside = e.waits_on.iter().filter(|w| on_work(w)).cloned();
                    left.insert(name, (e.n, waits.collect(), outside.collect()));
                } else {
                    removed_names.push(name);
                }
                if e.stated_by.as_ref().is_some_and(|s| s.added) {
                    removed.insert(e.n);
                } else {
                    let e = &mut record.entries[i];
                    e.arc_name = None;
                    e.label = None;
                    e.stated_by = None;
                    e.waits.retain(|w| !own_set.contains(w));
                }
            }
            record.entries.retain(|e| !removed.contains(&e.n));
            for p in plans
                .iter_mut()
                .filter(|p| here(p, self.ri) && p.class == Class::New)
            {
                p.n = None;
            }
        }

        // The new: a free entry holding the brief is named, else one is added.
        let mut named: Vec<Queued> = Vec::new();
        for pi in 0..plans.len() {
            if !(here(&plans[pi], self.ri) && plans[pi].class == Class::New) {
                continue;
            }
            if plans[pi].taken {
                continue;
            }
            let label = clean_label(plans[pi].arc.label.as_deref());
            let free = record.entries.iter().position(|e| {
                e.brief_id == plans[pi].brief_id
                    && e.arc_name.is_none()
                    && e.dropped.is_none()
                    && !is_carried(self.log, e)
            });
            let n = if let Some(at) = free {
                let e = &mut record.entries[at];
                e.arc_name = Some(plans[pi].arc.name.clone());
                e.label = label.clone();
                e.stated_by = Some(self.stated_by(false));
                e.listed = true;
                e.n
            } else {
                let mut from = queued_letters(self.paths, record, &plans[pi].brief_id);
                if from.is_empty() {
                    from = plans
                        .iter()
                        .filter(|p| here(p, self.ri))
                        .find_map(|p| p.n.and_then(|n| record.entry(n)))
                        .map(|e| e.from.clone())
                        .unwrap_or_default();
                }
                if from.is_empty() {
                    from = record
                        .sketches
                        .first()
                        .map(|s| vec![s.letter.clone()])
                        .unwrap_or_default();
                }
                let entry = NewEntry {
                    brief: plans[pi].brief_path.clone(),
                    from,
                    arc_name: Some(plans[pi].arc.name.clone()),
                    label: label.clone(),
                    stated_by: Some(self.stated_by(true)),
                    listed: Some(true),
                    ..NewEntry::default()
                };
                match add_entry_held(self.paths, self.repo, record, entry, self.by) {
                    Ok(n) => n,
                    Err(e) => {
                        warnings.push(format!("{}: {e}", plans[pi].arc.name));
                        plans[pi].skip = Some(e.to_string());
                        continue;
                    }
                }
            };
            plans[pi].n = Some(n);
            if let Some((old, waits, outside)) = left.remove(&plans[pi].arc.name) {
                for e in &mut record.entries {
                    if e.n == n {
                        for w in &waits {
                            if !e.waits.contains(w) {
                                e.waits.push(*w);
                            }
                        }
                        for w in &outside {
                            if !e.waits_on.contains(w) {
                                e.waits_on.push(w.clone());
                            }
                        }
                    } else if e.work.is_some() && removed.contains(&old) {
                        // A question or a list waiting on the arc still
                        // waits on it, under its new number.
                        for w in e.waits.iter_mut().filter(|w| **w == old) {
                            *w = n;
                        }
                    }
                }
            }
            named.push(Queued {
                cycle: record.id.clone(),
                n,
                arc: plans[pi].arc.name.clone(),
                brief_id: plans[pi].brief_id.clone(),
                label,
            });
        }

        // The mine: a fence sets each label; a prose line has none to give.
        for p in plans
            .iter()
            .filter(|p| here(p, self.ri) && p.class == Class::Mine)
        {
            let label = clean_label(p.arc.label.as_deref());
            if !(self.fence || label.is_some()) {
                continue;
            }
            if let Some(e) = record.entries.iter_mut().find(|e| Some(e.n) == p.n) {
                e.label = label;
            }
        }

        // The waits, in statement order.
        let order: Vec<usize> = (0..plans.len())
            .filter(|&pi| here(&plans[pi], self.ri) && plans[pi].n.is_some())
            .collect();
        let tail = record
            .entries
            .iter()
            .filter(|e| own_set.contains(&e.n) && self.standing(e))
            .filter(|e| {
                !e.arc_name
                    .as_deref()
                    .is_some_and(|n| self.names.contains(n))
            })
            .map(|e| e.n)
            .max();
        for (k, &pi) in order.iter().enumerate() {
            let p = &plans[pi];
            if !p.moves() {
                continue;
            }
            let Some(n) = p.n else { continue };
            let mut targets: Vec<u32> = match &p.arc.after {
                Some(after) => after
                    .iter()
                    .filter(|name| !crate::waits::names_a_record(name))
                    .filter_map(|name| {
                        let found = order
                            .iter()
                            .map(|&j| &plans[j])
                            .find(|q| q.arc.name == *name)
                            .and_then(|q| q.n)
                            .or_else(|| entry_named(record, name, self.states));
                        if found.is_none() {
                            warnings.push(format!(
                                "{}: waits on {name}, which has no entry on cycle {}",
                                p.arc.name, record.id
                            ));
                        }
                        found
                    })
                    .collect(),
                None if k > 0 => plans[order[k - 1]].n.into_iter().collect(),
                None if !self.replaces && p.class == Class::New => tail.into_iter().collect(),
                None => Vec::new(),
            };
            targets.retain(|&t| t != n);
            targets.dedup();
            // A wait on an entry of this same cycle is a numbered wait; the
            // rest wait outside it.
            let mut outside: Vec<crate::waits::Wait> = Vec::new();
            for w in &p.outside {
                match w {
                    crate::waits::Wait::Entry(c, t) if *c == record.id => {
                        if *t != n && !targets.contains(t) {
                            targets.push(*t);
                        }
                    }
                    _ if !outside.contains(w) => outside.push(w.clone()),
                    _ => {}
                }
            }
            let first_kept = !self.replaces && k == 0 && p.class == Class::Mine;
            let Some(e) = record.entries.iter_mut().find(|e| e.n == n) else {
                continue;
            };
            if self.replaces {
                let kept: Vec<crate::waits::Wait> = e
                    .waits_on
                    .iter()
                    .filter(|w| !outside.contains(w) && on_work(w))
                    .cloned()
                    .collect();
                e.waits_on = outside;
                e.waits_on.extend(kept);
                let mut waits: Vec<u32> = e
                    .waits
                    .iter()
                    .copied()
                    .filter(|w| !own_set.contains(w) || targets.contains(w))
                    .collect();
                for t in targets {
                    if !waits.contains(&t) {
                        waits.push(t);
                    }
                }
                e.waits = waits;
            } else if !first_kept {
                for t in targets {
                    if !e.waits.contains(&t) {
                        e.waits.push(t);
                    }
                }
                for w in outside {
                    if !e.waits_on.contains(&w) {
                        e.waits_on.push(w);
                    }
                }
            }
        }

        for e in &mut record.entries {
            e.waits.retain(|w| !removed.contains(w));
        }
        if let Some(at) = wait_loop(&record.entries) {
            warnings.push(format!(
                "cycle {} left as it was: the waits would close a loop through entry {at}",
                record.id
            ));
            record.entries = before;
            record.next_n = before_next;
            record.taken_off = before_taken;
            for p in plans.iter_mut().filter(|p| here(p, self.ri) && p.moves()) {
                p.skip = Some(format!("the waits would close a loop through entry {at}"));
            }
            return Ok((false, Vec::new(), Vec::new()));
        }

        let past_before = before.iter().map(|e| e.n).max().unwrap_or(0) + 1;
        record.next_n = next_number(record).max(past_before);
        let saved = record.entries != before
            || record.next_n != before_next
            || record.taken_off != before_taken;
        if saved {
            save(record)?;
        }
        Ok((saved, removed_names, named))
    }
}

/// A label as an entry keeps it: trimmed, and absent when empty.
fn clean_label(label: Option<&str>) -> Option<String> {
    label
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
}

/// The entry of `record` named for `name`: an unsettled one first, else the
/// highest numbered.
fn entry_named(
    record: &CycleRecord,
    name: &str,
    states: &BTreeMap<u32, EntryState>,
) -> Option<u32> {
    let named: Vec<&CycleEntry> = record
        .entries
        .iter()
        .filter(|e| e.arc_name.as_deref() == Some(name))
        .chain(
            record
                .entries
                .iter()
                .filter(|e| e.listed_as.as_deref() == Some(name)),
        )
        .collect();
    named
        .iter()
        .find(|e| !states.get(&e.n).is_some_and(|s| s.is_settled()))
        .or_else(|| named.iter().max_by_key(|e| e.n))
        .map(|e| e.n)
}

#[cfg(test)]
mod apply_tests {
    use super::*;
    use crate::cycle::{
        PlaceArc, QueueArc, add_entry, add_sketch, create_cycle, place_arc, queue_arc,
    };
    use crate::work_log::work_log_path;
    use std::path::PathBuf;
    use tempfile::TempDir;

    const S1: &str = "0f3c1e5a-9b27-4c1d-8e36-5a7f2d4b6c90";
    const S2: &str = "81acbce8-ec2c-4686-877f-c889f083424f";

    fn scratch() -> (TempDir, PathBuf, Paths) {
        let temp = TempDir::new().unwrap();
        let repo = temp.path().join("repo");
        fs::create_dir_all(repo.join("briefs")).unwrap();
        for stem in OWN {
            brief(&repo, stem);
        }
        let paths = Paths::under(&temp.path().join("state"));
        (temp, repo, paths)
    }

    /// The briefs these tests' arcs have of their own: every arc has a
    /// brief of its own, so each one a list names is on disk to read.
    const OWN: [&str; 16] = [
        "aa", "bb", "cc", "dd", "ee", "ff", "xx", "yy", "by-hand", "x-one", "x-two", "x-three",
        "x-six", "x-nine", "p-two", "p-six",
    ];

    /// `briefs/<stem>-brief.md`, written to disk.
    fn brief(repo: &Path, stem: &str) -> String {
        let path = format!("briefs/{stem}-brief.md");
        fs::write(repo.join(&path), format!("# {stem}\n")).unwrap();
        path
    }

    /// A cycle with one sketch, A, and the sketch's id.
    fn sketched(paths: &Paths, repo: &Path) -> (String, String) {
        let id = create_cycle(paths, repo, "Run", None).unwrap().id;
        let dir = crate::ops::documents_dir(repo, "seed");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("sketch.md"), "# Sketch\n\nseed\n").unwrap();
        let sketch = crate::sketch::record_arc_sketch(
            paths,
            repo,
            "seed",
            &By::none(),
            crate::sketch::Written::AtTheTime,
        )
        .unwrap()
        .id;
        assert_eq!(add_sketch(paths, repo, &id, &sketch, None).unwrap(), "A");
        (id, sketch)
    }

    /// A cycle holding brief `stem` in a free entry, as the brief skill
    /// leaves one.
    fn cycle_with(paths: &Paths, repo: &Path, stem: &str) -> String {
        let (id, _) = sketched(paths, repo);
        free_entry(paths, repo, &id, stem);
        id
    }

    /// Brief `stem` added to cycle `id` in a free entry, as the brief skill
    /// records each brief of a run.
    fn free_entry(paths: &Paths, repo: &Path, id: &str, stem: &str) {
        let path = brief(repo, stem);
        add_entry(
            paths,
            repo,
            id,
            NewEntry {
                brief: path,
                from: vec!["A".into()],
                ..NewEntry::default()
            },
        )
        .unwrap();
    }

    fn by(session: &str, turn: u32) -> By {
        By {
            session: Some(session.into()),
            turn: Some(turn),
            privacy: Privacy::Public,
            segments: Vec::new(),
        }
    }

    fn statement(source: Source, arcs: &[(&str, &str)]) -> Statement {
        Statement {
            arcs: arcs
                .iter()
                .map(|(name, stem)| StatedArc {
                    name: (*name).into(),
                    brief: format!("briefs/{stem}-brief.md"),
                    label: None,
                    after: None,
                })
                .collect(),
            source,
        }
    }

    fn record(paths: &Paths, repo: &Path, id: &str) -> CycleRecord {
        cycles(paths, repo)
            .into_iter()
            .find(|r| r.id == id)
            .unwrap()
    }

    /// The queued entries of cycle `id`: named, not carried, in entry order.
    fn queued(paths: &Paths, repo: &Path, id: &str) -> Vec<CycleEntry> {
        let log = arc_log_text(paths, repo);
        record(paths, repo, id)
            .entries
            .into_iter()
            .filter(|e| e.arc_name.is_some() && !is_carried(&log, e))
            .collect()
    }

    fn names(entries: &[CycleEntry]) -> BTreeSet<String> {
        entries.iter().filter_map(|e| e.arc_name.clone()).collect()
    }

    fn held(paths: &Paths, repo: &Path, session: &str) -> BTreeSet<String> {
        read_statement(paths, repo, session)
            .map(|r| r.held().map(|a| a.name.clone()).collect())
            .unwrap_or_default()
    }

    /// Each of `chain` is queued on cycle `id`, the first waiting on no
    /// queued entry and each other on the one before, and nothing else is
    /// queued.
    fn assert_chain(paths: &Paths, repo: &Path, id: &str, chain: &[&str]) {
        let entries = queued(paths, repo, id);
        assert_eq!(
            names(&entries),
            chain.iter().map(|s| s.to_string()).collect::<BTreeSet<_>>(),
            "queued names"
        );
        let n_of = |name: &str| {
            entries
                .iter()
                .find(|e| e.arc_name.as_deref() == Some(name))
                .unwrap()
                .n
        };
        let queued_ns: BTreeSet<u32> = entries.iter().map(|e| e.n).collect();
        for (i, name) in chain.iter().enumerate() {
            let e = entries
                .iter()
                .find(|e| e.arc_name.as_deref() == Some(*name))
                .unwrap();
            let on: Vec<u32> = e
                .waits
                .iter()
                .copied()
                .filter(|w| queued_ns.contains(w))
                .collect();
            let want: Vec<u32> = if i == 0 {
                Vec::new()
            } else {
                vec![n_of(chain[i - 1])]
            };
            assert_eq!(on, want, "{name} waits");
        }
    }

    fn log_append(paths: &Paths, repo: &Path, line: &str) {
        let log = tugtool_core::paths::arc_log_path_at(paths, repo);
        fs::create_dir_all(log.parent().unwrap()).unwrap();
        let mut text = fs::read_to_string(&log).unwrap_or_default();
        text.push_str(line);
        text.push('\n');
        fs::write(log, text).unwrap();
    }

    fn work_lines(paths: &Paths, repo: &Path) -> Vec<crate::work_log::WorkLine> {
        let text = fs::read_to_string(work_log_path(paths, repo)).unwrap_or_default();
        crate::work_log::read_lines(&text)
    }

    fn open(paths: &Paths, repo: &Path, arc: &str, brief: &str, at: &str) {
        log_append(paths, repo, &format!("{at}  {arc}  arc-start  {brief}"));
        let none = By::none();
        place_arc(
            paths,
            repo,
            PlaceArc {
                arc,
                brief,
                sketch: None,
                name: None,
                by: &none,
            },
        )
        .unwrap();
    }

    const TURN_10: [&str; 12] = [
        "liven-cast-conversation",
        "liven-cast-devices",
        "liven-cast-interface",
        "liven-cast-files",
        "liven-cast-hardware",
        "liven-cast-making",
        "liven-cast-ideas",
        "liven-cast-signs",
        "liven-cast-numbers",
        "liven-cast-media",
        "liven-cast-places",
        "liven-cast-people",
    ];

    const TURN_2: [&str; 8] = [
        "liven-tooled-ground",
        "liven-neomod-spike",
        "liven-prop-rig-spike",
        "liven-tooled-one-look",
        "liven-default-style",
        "liven-neomod-style",
        "liven-prop-rig",
        "liven-rigged-cast",
    ];

    const TURN_4: [&str; 4] = [
        "liven-neomod-cast",
        "liven-figures-study",
        "liven-figures-default",
        "liven-figures-neomod",
    ];

    /// The seven liven statements, in order, each as `(turn, arcs)`. Every
    /// arc has a brief of its own, named for it.
    fn liven() -> Vec<(u32, Vec<(&'static str, &'static str)>)> {
        let own = |names: &[&'static str]| -> Vec<(&'static str, &'static str)> {
            names.iter().map(|n| (*n, *n)).collect()
        };
        let cast = own;
        let birds = ("liven-cast-birds", "liven-cast-birds");
        let beasts = ("liven-cast-beasts", "liven-cast-beasts");
        let trees = ("liven-cast-trees", "liven-cast-trees");
        let flowers = ("liven-cast-flowers", "liven-cast-flowers");
        let t2 = own(&TURN_2);
        let t4 = own(&TURN_4);
        let t10 = cast(&TURN_10);
        let t11 = vec![birds, beasts];
        let mut t12 = vec![birds, beasts];
        t12.extend(cast(&TURN_10));
        let mut t13 = vec![beasts];
        t13.extend(cast(&TURN_10));
        t13.extend([trees, flowers]);
        let mut t21 = cast(&TURN_10[3..]);
        t21.extend([trees, flowers]);
        vec![
            (2, t2),
            (4, t4),
            (10, t10),
            (11, t11),
            (12, t12),
            (13, t13),
            (21, t21),
        ]
    }

    /// A scratch project with every liven arc's brief on disk and a cycle
    /// holding the first of them and the cast's, as the brief skill records
    /// a run's briefs. The fourth and eleventh lists' briefs are on no
    /// cycle, so those lists are held.
    fn liven_project() -> (TempDir, PathBuf, Paths, String) {
        let (t, repo, paths) = scratch();
        for (_, arcs) in liven() {
            for (_, stem) in arcs {
                brief(&repo, stem);
            }
        }
        let id = cycle_with(&paths, &repo, "liven-tooled-one-look");
        for stem in TURN_10 {
            free_entry(&paths, &repo, &id, stem);
        }
        (t, repo, paths, id)
    }

    #[test]
    fn the_liven_sequence_in_prose_removes_nothing() {
        // The liven lists were written as prose, and a prose list only adds:
        // an arc once queued stays queued under its number through every
        // later list, recaps and shorter lists included.
        let (_t, repo, paths, id) = liven_project();
        let mut ever: BTreeMap<u32, String> = BTreeMap::new();
        for (turn, arcs) in liven() {
            let stated = state_arcs(
                &paths,
                &repo,
                &statement(Source::Prose, &arcs),
                &by(S1, turn),
            )
            .unwrap();
            let entries = queued(&paths, &repo, &id);
            for (n, name) in &ever {
                let e = entries.iter().find(|e| e.n == *n).unwrap_or_else(|| {
                    panic!("turn {turn}: entry {n} ({name}) was removed: {stated:?}")
                });
                assert_eq!(e.arc_name.as_deref(), Some(name.as_str()), "turn {turn}");
            }
            assert!(stated.removed.is_empty(), "turn {turn}: {stated:?}");
            for e in &entries {
                ever.entry(e.n)
                    .or_insert_with(|| e.arc_name.clone().unwrap());
            }
        }
        let record = record(&paths, &repo, &id);
        assert!(record.entries.iter().all(|e| e.dropped.is_none()));
    }

    #[test]
    fn the_liven_sequence_as_fences_leaves_the_last_list() {
        let (_t, repo, paths, id) = liven_project();
        let mut ever: BTreeMap<u32, String> = BTreeMap::new();
        for (turn, arcs) in liven() {
            let stated = state_arcs(
                &paths,
                &repo,
                &statement(Source::Fence, &arcs),
                &by(S1, turn),
            )
            .unwrap();
            assert_eq!(
                stated.status,
                StatedStatus::Stated,
                "turn {turn}: {stated:?}"
            );
            let entries = queued(&paths, &repo, &id);
            for e in &entries {
                let name = e.arc_name.clone().unwrap();
                let was = ever.entry(e.n).or_insert_with(|| name.clone());
                assert_eq!(
                    *was, name,
                    "turn {turn}: entry {} is never given again",
                    e.n
                );
            }
            let names_of =
                |v: &[(&str, &str)]| v.iter().map(|(n, _)| n.to_string()).collect::<Vec<_>>();
            let chain = names_of(&arcs);
            let chain: Vec<&str> = chain.iter().map(String::as_str).collect();
            match turn {
                // A list none of whose briefs is on a cycle is held, and
                // leaves the cycle as the list before it left it.
                4 => {
                    assert_eq!(entries.len(), 8);
                    assert_eq!(held(&paths, &repo, S1).len(), 4);
                }
                11 => {
                    assert_eq!(entries.len(), 12);
                    assert_eq!(held(&paths, &repo, S1).len(), 2);
                }
                // Every other fence is the whole of what remains.
                _ => {
                    assert_chain(&paths, &repo, &id, &chain);
                    assert!(held(&paths, &repo, S1).is_empty(), "turn {turn}");
                }
            }
        }
        let record = record(&paths, &repo, &id);
        assert!(
            record.entries.iter().all(|e| e.dropped.is_none()),
            "nothing is dropped"
        );
        assert!(chain_ok(&record));
        // The brief skill's entry is back to what it recorded.
        let first = record.entry(1).unwrap();
        assert_eq!(first.arc_name, None);
        assert_eq!(first.stated_by, None);
    }

    fn chain_ok(record: &CycleRecord) -> bool {
        crate::cycle::chain_breaks(record).is_empty()
            && record
                .entries
                .iter()
                .all(|e| e.waits.iter().all(|w| record.entry(*w).is_some()))
    }

    #[test]
    fn the_same_sequence_with_arcs_opening_never_touches_a_running_or_landed_entry() {
        let (_t, repo, paths, id) = liven_project();
        let mut kept: Vec<CycleEntry> = Vec::new();
        for (turn, arcs) in liven() {
            state_arcs(
                &paths,
                &repo,
                &statement(Source::Fence, &arcs),
                &by(S1, turn),
            )
            .unwrap();
            let now = record(&paths, &repo, &id);
            for e in &kept {
                let entry = now.entry(e.n).expect("a carried entry is never removed");
                assert_eq!(entry.arc, e.arc, "turn {turn}: entry {}", e.n);
                assert_eq!(entry.arc_name, e.arc_name);
            }
            if turn == 2 {
                // Two of turn 2's arcs open before the lists that drop them.
                open(
                    &paths,
                    &repo,
                    "liven-neomod-spike",
                    "briefs/liven-neomod-spike-brief.md",
                    "2026-11-02T00:00:00Z",
                );
                open(
                    &paths,
                    &repo,
                    "liven-prop-rig-spike",
                    "briefs/liven-prop-rig-spike-brief.md",
                    "2026-11-02T00:01:00Z",
                );
                log_append(
                    &paths,
                    &repo,
                    "2026-11-02T01:00:00Z  liven-prop-rig-spike  302d43b5d1  joined",
                );
                kept = record(&paths, &repo, &id)
                    .entries
                    .iter()
                    .filter(|e| e.arc.is_some())
                    .cloned()
                    .collect();
                assert_eq!(kept.len(), 2);
            }
        }
        assert_chain(
            &paths,
            &repo,
            &id,
            &[
                "liven-cast-files",
                "liven-cast-hardware",
                "liven-cast-making",
                "liven-cast-ideas",
                "liven-cast-signs",
                "liven-cast-numbers",
                "liven-cast-media",
                "liven-cast-places",
                "liven-cast-people",
                "liven-cast-trees",
                "liven-cast-flowers",
            ],
        );
    }

    #[test]
    fn a_statement_restated_word_for_word_writes_nothing() {
        let (_t, repo, paths) = scratch();
        let id = cycle_with(&paths, &repo, "p");
        let mut st = statement(Source::Fence, &[("aa", "p"), ("bb", "bb"), ("cc", "cc")]);
        st.arcs[1].label = Some("The second".into());
        state_arcs(&paths, &repo, &st, &by(S1, 1)).unwrap();
        let file = record(&paths, &repo, &id)
            .dir
            .join(crate::cycle::CYCLE_JSON);
        let bytes = fs::read(&file).unwrap();
        let lines = work_lines(&paths, &repo).len();
        let stmt = fs::read(statements_dir(&paths, &repo).join(format!("{S1}.json"))).unwrap();

        let again = state_arcs(&paths, &repo, &st, &by(S1, 2)).unwrap();
        assert_eq!(again.status, StatedStatus::Unchanged);
        assert_eq!(fs::read(&file).unwrap(), bytes);
        assert_eq!(work_lines(&paths, &repo).len(), lines);
        assert_eq!(
            fs::read(statements_dir(&paths, &repo).join(format!("{S1}.json"))).unwrap(),
            stmt
        );
    }

    #[test]
    fn a_fence_replaces_a_disjoint_list_and_a_prose_list_only_adds() {
        let (_t, repo, paths) = scratch();
        let id = cycle_with(&paths, &repo, "p");
        free_entry(&paths, &repo, &id, "ee");
        state_arcs(
            &paths,
            &repo,
            &statement(Source::Fence, &[("aa", "p"), ("bb", "bb")]),
            &by(S1, 1),
        )
        .unwrap();
        let stated = state_arcs(
            &paths,
            &repo,
            &statement(Source::Fence, &[("cc", "p"), ("dd", "dd")]),
            &by(S1, 2),
        )
        .unwrap();
        assert_chain(&paths, &repo, &id, &["cc", "dd"]);
        assert_eq!(
            stated.removed.get(&id).cloned().unwrap_or_default().len(),
            2
        );
        state_arcs(
            &paths,
            &repo,
            &statement(Source::Prose, &[("ee", "ee"), ("ff", "ff")]),
            &by(S1, 3),
        )
        .unwrap();
        assert_chain(&paths, &repo, &id, &["cc", "dd", "ee", "ff"]);
    }

    #[test]
    fn a_single_command_line_naming_a_standing_arc_removes_nothing() {
        let (_t, repo, paths) = scratch();
        let id = cycle_with(&paths, &repo, "p");
        let five = [
            ("aa", "p"),
            ("bb", "bb"),
            ("cc", "cc"),
            ("dd", "dd"),
            ("ee", "ee"),
        ];
        state_arcs(&paths, &repo, &statement(Source::Fence, &five), &by(S1, 1)).unwrap();
        let before = queued(&paths, &repo, &id);
        state_arcs(
            &paths,
            &repo,
            &statement(Source::Prose, &[("cc", "cc")]),
            &by(S1, 2),
        )
        .unwrap();
        let after = queued(&paths, &repo, &id);
        assert_eq!(names(&after).len(), 5);
        let waits = |v: &[CycleEntry]| {
            v.iter()
                .find(|e| e.arc_name.as_deref() == Some("cc"))
                .unwrap()
                .waits
                .clone()
        };
        assert_eq!(waits(&after), waits(&before));
        assert_chain(&paths, &repo, &id, &["aa", "bb", "cc", "dd", "ee"]);
    }

    #[test]
    fn a_replaced_added_entry_is_removed_and_its_number_is_never_reused() {
        let (_t, repo, paths) = scratch();
        let id = cycle_with(&paths, &repo, "p");
        state_arcs(
            &paths,
            &repo,
            &statement(Source::Fence, &[("aa", "p"), ("bb", "bb")]),
            &by(S1, 1),
        )
        .unwrap();
        let bb = queued(&paths, &repo, &id)
            .into_iter()
            .find(|e| e.arc_name.as_deref() == Some("bb"))
            .unwrap()
            .n;
        state_arcs(
            &paths,
            &repo,
            &statement(Source::Fence, &[("aa", "p")]),
            &by(S1, 2),
        )
        .unwrap();
        assert!(
            record(&paths, &repo, &id).entry(bb).is_none(),
            "bb's entry is removed"
        );
        state_arcs(
            &paths,
            &repo,
            &statement(Source::Fence, &[("aa", "p"), ("cc", "cc")]),
            &by(S1, 3),
        )
        .unwrap();
        let cc = queued(&paths, &repo, &id)
            .into_iter()
            .find(|e| e.arc_name.as_deref() == Some("cc"))
            .unwrap()
            .n;
        assert!(cc > bb, "cc is {cc}, bb was {bb}");
    }

    #[test]
    fn a_replaced_named_entry_goes_back_to_what_the_brief_skill_recorded() {
        let (_t, repo, paths) = scratch();
        let id = cycle_with(&paths, &repo, "p");
        brief(&repo, "q");
        let before = record(&paths, &repo, &id).entry(1).cloned().unwrap();
        let mut st = statement(Source::Fence, &[("aa", "p"), ("bb", "q")]);
        st.arcs[0].label = Some("First".into());
        state_arcs(&paths, &repo, &st, &by(S1, 1)).unwrap();
        let named = record(&paths, &repo, &id).entry(1).cloned().unwrap();
        assert_eq!(named.arc_name.as_deref(), Some("aa"));
        assert!(!named.stated_by.unwrap().added);
        state_arcs(
            &paths,
            &repo,
            &statement(Source::Fence, &[("bb", "q")]),
            &by(S1, 2),
        )
        .unwrap();
        let back = record(&paths, &repo, &id).entry(1).cloned().unwrap();
        assert_eq!(back, before);
    }

    #[test]
    fn a_wait_on_a_removed_entry_is_scrubbed() {
        let (_t, repo, paths) = scratch();
        let id = cycle_with(&paths, &repo, "p");
        state_arcs(
            &paths,
            &repo,
            &statement(Source::Fence, &[("aa", "p"), ("bb", "bb")]),
            &by(S1, 1),
        )
        .unwrap();
        let none = By::none();
        queue_arc(
            &paths,
            &repo,
            QueueArc {
                arc: "by-hand",
                brief: "briefs/by-hand-brief.md",
                cycle: Some(&id),
                label: None,
                waits: Vec::new(),
                after: Some("bb"),
                from: vec!["A".into()],
                by: &none,
            },
        )
        .unwrap();
        state_arcs(
            &paths,
            &repo,
            &statement(Source::Fence, &[("aa", "p")]),
            &by(S1, 2),
        )
        .unwrap();
        let record = record(&paths, &repo, &id);
        let hand = record
            .entries
            .iter()
            .find(|e| e.arc_name.as_deref() == Some("by-hand"))
            .unwrap();
        assert!(hand.waits.is_empty(), "{:?}", hand.waits);
        assert!(chain_ok(&record));
    }

    #[test]
    fn an_entry_another_session_stated_is_never_touched() {
        let (_t, repo, paths) = scratch();
        let id = cycle_with(&paths, &repo, "p");
        state_arcs(
            &paths,
            &repo,
            &statement(Source::Fence, &[("xx", "p"), ("yy", "yy")]),
            &by(S2, 1),
        )
        .unwrap();
        let theirs: Vec<CycleEntry> = queued(&paths, &repo, &id);
        let mut st = statement(Source::Fence, &[("xx", "p"), ("aa", "aa")]);
        st.arcs[0].label = Some("Mine now".into());
        let stated = state_arcs(&paths, &repo, &st, &by(S1, 1)).unwrap();
        assert_eq!(stated.arcs[0].class, Some(Class::Foreign));
        assert!(matches!(
            stated.arcs[0].outcome,
            ArcOutcome::Untouched { .. }
        ));
        state_arcs(
            &paths,
            &repo,
            &statement(Source::Fence, &[("aa", "aa")]),
            &by(S1, 2),
        )
        .unwrap();
        let record = record(&paths, &repo, &id);
        for e in &theirs {
            assert_eq!(record.entry(e.n), Some(e), "entry {}", e.n);
        }
    }

    #[test]
    fn an_entry_queued_by_hand_is_never_touched() {
        let (_t, repo, paths) = scratch();
        let id = cycle_with(&paths, &repo, "p");
        let none = By::none();
        queue_arc(
            &paths,
            &repo,
            QueueArc {
                arc: "by-hand",
                brief: "briefs/p-brief.md",
                cycle: Some(&id),
                label: Some("Hand"),
                waits: Vec::new(),
                after: None,
                from: Vec::new(),
                by: &none,
            },
        )
        .unwrap();
        let before = record(&paths, &repo, &id);
        let stated = state_arcs(
            &paths,
            &repo,
            &statement(Source::Fence, &[("by-hand", "p")]),
            &by(S1, 1),
        )
        .unwrap();
        assert_eq!(stated.arcs[0].class, Some(Class::Foreign));
        assert_eq!(record(&paths, &repo, &id).entries, before.entries);
    }

    #[test]
    fn briefs_on_no_cycle_join_the_first_ones_cycle() {
        let (_t, repo, paths) = scratch();
        let id = cycle_with(&paths, &repo, "p");
        brief(&repo, "q");
        let stated = state_arcs(
            &paths,
            &repo,
            &statement(Source::Prose, &[("aa", "p"), ("bb", "q")]),
            &by(S1, 1),
        )
        .unwrap();
        assert!(
            stated
                .arcs
                .iter()
                .all(|a| matches!(&a.outcome, ArcOutcome::Queued { cycle, .. } if *cycle == id))
        );
        assert_chain(&paths, &repo, &id, &["aa", "bb"]);
    }

    #[test]
    fn a_statement_with_no_cycle_is_held_and_writes_no_entry() {
        let (_t, repo, paths) = scratch();
        let id = cycle_with(&paths, &repo, "p");
        brief(&repo, "q");
        brief(&repo, "r");
        let before = record(&paths, &repo, &id);
        let stated = state_arcs(
            &paths,
            &repo,
            &statement(Source::Prose, &[("aa", "q"), ("bb", "r")]),
            &by(S1, 1),
        )
        .unwrap();
        assert_eq!(stated.status, StatedStatus::Stated);
        assert!(stated.arcs.iter().all(|a| a.outcome == ArcOutcome::Held));
        assert_eq!(record(&paths, &repo, &id), before);
        assert_eq!(held(&paths, &repo, S1).len(), 2);
        let line = work_lines(&paths, &repo).pop().unwrap();
        assert_eq!(line.kind, WorkKind::ArcsStated);
        assert_eq!(line.detail["held"], serde_json::json!(["aa", "bb"]));
    }

    #[test]
    fn the_door_grounds_a_held_statement_when_one_of_its_arcs_opens() {
        let (_t, repo, paths) = scratch();
        brief(&repo, "q");
        state_arcs(
            &paths,
            &repo,
            &statement(Source::Prose, &[("aa", "q"), ("bb", "bb")]),
            &by(S1, 1),
        )
        .unwrap();
        assert_eq!(held(&paths, &repo, S1).len(), 2);

        let (id, sketch) = sketched(&paths, &repo);
        log_append(
            &paths,
            &repo,
            "2026-11-02T00:00:00Z  aa  arc-start  briefs/q-brief.md",
        );
        let none = By::none();
        place_arc(
            &paths,
            &repo,
            PlaceArc {
                arc: "aa",
                brief: "briefs/q-brief.md",
                sketch: Some(&sketch),
                name: None,
                by: &none,
            },
        )
        .unwrap();
        let record = record(&paths, &repo, &id);
        let aa = record
            .entries
            .iter()
            .find(|e| e.arc_name.as_deref() == Some("aa"))
            .unwrap()
            .n;
        let bb = record
            .entries
            .iter()
            .find(|e| e.arc_name.as_deref() == Some("bb"))
            .expect("bb joins the cycle");
        assert_eq!(bb.waits, [aa]);
        assert!(held(&paths, &repo, S1).is_empty());
        let line = work_lines(&paths, &repo).pop().unwrap();
        assert_eq!(line.kind, WorkKind::ArcsStated);
        assert_eq!(line.detail["grounded"], true);
        assert_eq!(line.session.as_deref(), Some(S1));
    }

    #[test]
    fn after_sets_the_waits_and_an_empty_after_waits_on_nothing() {
        let (_t, repo, paths) = scratch();
        let id = cycle_with(&paths, &repo, "p");
        let mut st = statement(Source::Fence, &[("aa", "p"), ("bb", "bb"), ("cc", "cc")]);
        st.arcs[1].after = Some(Vec::new());
        st.arcs[2].after = Some(vec!["aa".into()]);
        state_arcs(&paths, &repo, &st, &by(S1, 1)).unwrap();
        let entries = queued(&paths, &repo, &id);
        let get = |n: &str| {
            entries
                .iter()
                .find(|e| e.arc_name.as_deref() == Some(n))
                .unwrap()
        };
        assert!(get("aa").waits.is_empty());
        assert!(get("bb").waits.is_empty());
        assert_eq!(get("cc").waits, [get("aa").n]);
    }

    #[test]
    fn after_names_a_record_outside_the_cycle_and_check_warns_on_one_that_is_not_there() {
        use crate::waits::Wait;
        let (_t, repo, paths) = scratch();
        let other = cycle_with(&paths, &repo, "xx");
        let yy = crate::brief::ensure(&paths, &repo, &brief(&repo, "yy"), &By::none()).unwrap();
        let id = cycle_with(&paths, &repo, "p");
        let mut st = statement(Source::Fence, &[("aa", "p"), ("bb", "bb")]);
        st.arcs[1].after = Some(vec![
            "aa".into(),
            format!("{id}/1"),
            format!("{other}/1"),
            "brief:briefs/yy-brief.md".into(),
            "sketch:00000000".into(),
        ]);
        // The parser takes the names; the check says which names nothing.
        let (parsed, warnings) = parse_fence(
            &serde_json::json!({
                "tugarcs": 1,
                "arcs": [
                {"name": "aa", "brief": "briefs/p-brief.md"},
                {"name": "bb", "brief": "briefs/bb-brief.md", "after": st.arcs[1].after},
            ],
            })
            .to_string(),
        )
        .unwrap();
        assert!(warnings.is_empty(), "{warnings:?}");
        let checked = check(&paths, &repo, &parsed);
        assert_eq!(checked.len(), 1, "{checked:?}");
        assert!(checked[0].contains("sketch:00000000"), "{checked:?}");

        let stated = state_arcs(&paths, &repo, &st, &by(S1, 1)).unwrap();
        assert!(
            stated
                .warnings
                .iter()
                .any(|w| w.contains("no sketch 00000000")),
            "{:?}",
            stated.warnings
        );
        let entries = queued(&paths, &repo, &id);
        let get = |n: &str| {
            entries
                .iter()
                .find(|e| e.arc_name.as_deref() == Some(n))
                .unwrap()
        };
        assert_eq!(get("bb").waits, [get("aa").n]);
        assert_eq!(
            get("bb").waits_on,
            [Wait::Entry(other.clone(), 1), Wait::Brief(yy.id.clone())]
        );

        // Stated again without them, a fence takes them off.
        st.arcs[1].after = Some(vec!["aa".into()]);
        state_arcs(&paths, &repo, &st, &by(S1, 2)).unwrap();
        assert!(
            queued(&paths, &repo, &id)
                .iter()
                .all(|e| e.waits_on.is_empty())
        );
    }

    #[test]
    fn a_restated_run_leaves_spikes_checklists_and_the_waits_on_them_alone() {
        use crate::waits::{Wait, add_waits};
        use crate::work_state::add_question_and_list;
        let (_t, repo, paths) = scratch();
        let other = cycle_with(&paths, &repo, "xx");
        let (far, _) = add_question_and_list(&paths, &repo, &other, &[]);
        let id = cycle_with(&paths, &repo, "p");
        let first = statement(Source::Fence, &[("aa", "p"), ("bb", "bb"), ("cc", "cc")]);
        state_arcs(&paths, &repo, &first, &by(S1, 1)).unwrap();
        let named = |n: &str| {
            queued(&paths, &repo, &id)
                .into_iter()
                .find(|e| e.arc_name.as_deref() == Some(n))
                .unwrap()
        };
        let (aa, bb, cc) = (named("aa").n, named("bb").n, named("cc").n);
        // The question and the list wait on aa; cc waits on both, on a
        // question of another cycle, and on that cycle's arc.
        let (spike, list) = add_question_and_list(&paths, &repo, &id, &[aa]);
        let waits = [
            spike.to_string(),
            list.to_string(),
            format!("{other}/{far}"),
            format!("{other}/1"),
        ];
        add_waits(&paths, &repo, &id, cc, &waits).unwrap();
        let work = |r: &CycleRecord| -> Vec<CycleEntry> {
            let on = r.entries.iter().filter(|e| e.work.is_some());
            on.cloned().collect()
        };
        let before = work(&record(&paths, &repo, &id));
        let far = [Wait::Entry(other.clone(), far)];

        // Without bb, cc follows aa. The wait on another cycle's arc is the
        // list's to take off; those on the question and the list are not.
        let shorter = statement(Source::Fence, &[("aa", "p"), ("cc", "cc")]);
        state_arcs(&paths, &repo, &shorter, &by(S1, 2)).unwrap();
        let r = record(&paths, &repo, &id);
        assert!(r.entry(bb).is_none());
        assert_eq!(work(&r), before);
        assert_eq!(
            named("cc").waits.iter().copied().collect::<BTreeSet<_>>(),
            [aa, spike, list].into()
        );
        assert_eq!(named("cc").waits_on, far);

        // Word for word again, nothing is written.
        let again = state_arcs(&paths, &repo, &shorter, &by(S1, 3)).unwrap();
        assert_eq!(again.status, StatedStatus::Unchanged);

        // cc on another brief is a new entry, which waits as the old one did.
        let rewritten = statement(Source::Fence, &[("aa", "p"), ("cc", "dd")]);
        state_arcs(&paths, &repo, &rewritten, &by(S1, 4)).unwrap();
        let new = named("cc");
        assert_ne!(new.n, cc);
        assert_eq!(
            new.waits.iter().copied().collect::<BTreeSet<_>>(),
            [aa, spike, list].into()
        );
        assert_eq!(new.waits_on, far);

        // A list that shares no arc with the last still leaves both there.
        let fresh = statement(Source::Fence, &[("ee", "p")]);
        state_arcs(&paths, &repo, &fresh, &by(S1, 5)).unwrap();
        assert_eq!(work(&record(&paths, &repo, &id)).len(), 2);
    }

    #[test]
    fn a_question_waiting_on_an_arc_that_starts_over_still_waits_on_it() {
        let (_t, repo, paths) = scratch();
        let id = cycle_with(&paths, &repo, "p");
        let run = statement(Source::Fence, &[("aa", "p"), ("bb", "bb")]);
        state_arcs(&paths, &repo, &run, &by(S1, 1)).unwrap();
        let bb = |r: &CycleRecord| {
            let on = |e: &&CycleEntry| e.arc_name.as_deref() == Some("bb");
            r.entries.iter().find(on).unwrap().n
        };
        let old = bb(&record(&paths, &repo, &id));
        let (spike, list) = crate::work_state::add_question_and_list(&paths, &repo, &id, &[old]);
        let run = statement(Source::Fence, &[("aa", "p"), ("bb", "cc")]);
        state_arcs(&paths, &repo, &run, &by(S1, 2)).unwrap();
        let r = record(&paths, &repo, &id);
        assert_ne!(bb(&r), old);
        for n in [spike, list] {
            assert_eq!(r.entry(n).unwrap().waits, [bb(&r)]);
        }
    }

    #[test]
    fn a_wait_loop_leaves_the_cycle_unwritten() {
        let (_t, repo, paths) = scratch();
        let id = cycle_with(&paths, &repo, "p");
        let file = record(&paths, &repo, &id)
            .dir
            .join(crate::cycle::CYCLE_JSON);
        let bytes = fs::read(&file).unwrap();
        let mut st = statement(Source::Fence, &[("aa", "p"), ("bb", "bb")]);
        st.arcs[0].after = Some(vec!["bb".into()]);
        let stated = state_arcs(&paths, &repo, &st, &by(S1, 1)).unwrap();
        assert_eq!(fs::read(&file).unwrap(), bytes);
        assert_eq!(stated.status, StatedStatus::Refused);
        assert!(
            stated
                .refused
                .as_deref()
                .is_some_and(|r| r.contains("loop"))
        );
        assert!(
            stated
                .arcs
                .iter()
                .all(|a| matches!(a.outcome, ArcOutcome::Skipped { .. }))
        );
        assert!(stated.warnings.iter().any(|w| w.contains("loop")));
    }

    #[test]
    fn a_private_session_states_nothing() {
        let (_t, repo, paths) = scratch();
        let id = cycle_with(&paths, &repo, "p");
        let before = record(&paths, &repo, &id);
        let lines = work_lines(&paths, &repo).len();
        // Unknown is private: a session nobody answered for states nothing.
        for privacy in [Privacy::Private, Privacy::Unknown] {
            let private = By {
                privacy,
                ..by(S1, 1)
            };
            let stated = state_arcs(
                &paths,
                &repo,
                &statement(Source::Fence, &[("aa", "p")]),
                &private,
            )
            .unwrap();
            assert_eq!(stated.status, StatedStatus::Unrecorded, "{privacy:?}");
        }
        assert_eq!(record(&paths, &repo, &id), before);
        assert_eq!(work_lines(&paths, &repo).len(), lines);
        assert!(!statements_dir(&paths, &repo).exists());
    }

    #[test]
    fn two_sessions_stating_at_once_lose_nothing() {
        let (_t, repo, paths) = scratch();
        let id = cycle_with(&paths, &repo, "p");
        // Each session's run starts on a brief of its own the cycle holds.
        for t in 0..8 {
            let stems = [format!("t{t}-aa"), format!("t{t}-bb"), format!("t{t}-cc")];
            for stem in &stems {
                brief(&repo, stem);
            }
            free_entry(&paths, &repo, &id, &stems[0]);
        }
        std::thread::scope(|scope| {
            for t in 0..8 {
                let (paths, repo) = (&paths, &repo);
                scope.spawn(move || {
                    let session = format!("0000000{t}-0000-0000-0000-000000000000");
                    let a = format!("t{t}-aa");
                    let b = format!("t{t}-bb");
                    let c = format!("t{t}-cc");
                    let st = statement(
                        Source::Fence,
                        &[
                            (a.as_str(), a.as_str()),
                            (b.as_str(), b.as_str()),
                            (c.as_str(), c.as_str()),
                        ],
                    );
                    state_arcs(paths, repo, &st, &by(&session, 1)).unwrap();
                });
            }
        });
        let entries = queued(&paths, &repo, &id);
        assert_eq!(entries.len(), 24);
        let ns: BTreeSet<u32> = entries.iter().map(|e| e.n).collect();
        assert_eq!(ns.len(), 24);
        assert_eq!(statements(&paths, &repo).len(), 8);
    }

    /// `session`, wearing the earlier segments of its line.
    fn rotated(session: &str, turn: u32, earlier: &[&str]) -> By {
        By {
            segments: earlier.iter().map(|s| s.to_string()).collect(),
            ..by(session, turn)
        }
    }

    #[test]
    fn a_rotated_segment_states_into_its_lines_record() {
        let (_t, repo, paths) = scratch();
        let list = statement(Source::Fence, &[("x-one", "x-one"), ("x-two", "x-two")]);
        state_arcs(&paths, &repo, &list, &by(S1, 2)).unwrap();
        assert_eq!(held(&paths, &repo, S1).len(), 2);

        // The rotation states a different list: it replaces the line's held
        // list, sharing no name with it, and leaves no second record.
        let other = statement(Source::Fence, &[("x-three", "x-three")]);
        state_arcs(&paths, &repo, &other, &rotated(S2, 1, &[S1])).unwrap();
        let all = statements(&paths, &repo);
        assert_eq!(all.len(), 1, "one record for the line");
        let record = &all[0];
        assert_eq!(record.key(), S1);
        assert_eq!(record.session, S2);
        assert_eq!(record.stated_by, vec![S1.to_string(), S2.to_string()]);
        let only: BTreeSet<String> = ["x-three".to_string()].into();
        assert_eq!(held(&paths, &repo, S2), only);
        assert_eq!(held(&paths, &repo, S1), only, "found under either segment");

        // Re-applied, the record answers as the line's latest segment.
        let again = stated_by(record);
        assert_eq!(again.session.as_deref(), Some(S2));
        assert!(again.is_own(S1));
    }

    #[test]
    fn a_fence_replaces_a_held_list_it_shares_no_name_with() {
        let (_t, repo, paths) = scratch();
        state_arcs(
            &paths,
            &repo,
            &statement(Source::Fence, &[("x-one", "x-one")]),
            &by(S1, 2),
        )
        .unwrap();
        state_arcs(
            &paths,
            &repo,
            &statement(Source::Fence, &[("x-two", "x-two")]),
            &by(S1, 3),
        )
        .unwrap();
        assert_eq!(held(&paths, &repo, S1), ["x-two".to_string()].into());

        // A prose line only adds to it.
        state_arcs(
            &paths,
            &repo,
            &statement(Source::Prose, &[("x-two", "x-two"), ("x-six", "x-six")]),
            &by(S1, 4),
        )
        .unwrap();
        state_arcs(
            &paths,
            &repo,
            &statement(Source::Prose, &[("x-nine", "x-nine")]),
            &by(S1, 5),
        )
        .unwrap();
        assert_eq!(
            held(&paths, &repo, S1),
            ["x-two", "x-six", "x-nine"]
                .iter()
                .map(|s| s.to_string())
                .collect()
        );
    }

    #[test]
    fn the_same_list_is_the_same_whatever_its_spelling() {
        let (_t, repo, paths) = scratch();
        let list = statement(Source::Fence, &[("x-one", "x-one"), ("x-two", "x-two")]);
        state_arcs(&paths, &repo, &list, &by(S1, 2)).unwrap();
        let lines = work_lines(&paths, &repo).len();

        // The same arcs, a brief spelled with `./`, an arc whose brief is
        // not on disk, and a label changed: the same list.
        let mut again = list.clone();
        again.arcs[1].brief = format!("./{}", again.arcs[1].brief);
        again.arcs[0].label = Some("First".into());
        again.arcs.push(StatedArc {
            name: "x-ghost".into(),
            brief: "briefs/ghost-brief.md".into(),
            label: None,
            after: None,
        });
        let stored = read_statement(&paths, &repo, S1).unwrap();
        let restated = meaning(
            stored
                .arcs
                .iter()
                .map(|a| (a.name.as_str(), a.brief.as_str(), a.after.as_ref())),
        ) == meaning(
            again.arcs[..2]
                .iter()
                .map(|a| (a.name.as_str(), a.brief.as_str(), a.after.as_ref())),
        );
        assert!(restated, "the briefs compare in one spelling");
        // An explicit wait on the arc before is the default wait.
        assert_eq!(
            meaning([("a", "b.md", None), ("c", "b.md", None)].into_iter()),
            meaning(
                [
                    ("a", "b.md", None),
                    ("c", "./b.md", Some(&vec!["a".to_string()]))
                ]
                .into_iter()
            )
        );
        state_arcs(&paths, &repo, &again, &by(S1, 3)).unwrap();
        let stored = read_statement(&paths, &repo, S1).unwrap();
        assert_eq!(stored.held().count(), 2);
        assert!(work_lines(&paths, &repo).len() > lines, "the label is news");
    }

    #[test]
    fn a_keeper_take_off_sticks_when_the_list_is_restated_in_another_spelling() {
        let (_t, repo, paths) = scratch();
        let id = cycle_with(&paths, &repo, "p");
        let list = statement(Source::Fence, &[("p-one", "p"), ("p-two", "p-two")]);
        state_arcs(&paths, &repo, &list, &by(S1, 2)).unwrap();
        let two = queued(&paths, &repo, &id)
            .into_iter()
            .find(|e| e.arc_name.as_deref() == Some("p-two"))
            .unwrap();
        {
            let _held = hold_cycle(&paths, &repo, &id).unwrap();
            let mut r = load(&paths, &repo, &id).unwrap();
            r.entries.retain(|e| e.n != two.n);
            r.taken_off.push(crate::keeper::TakenOff {
                extra: crate::record_version::Extra::new(),
                arc_name: "p-two".into(),
                session: S1.into(),
                brief_id: Some(two.brief_id.clone()),
            });
            save(&mut r).unwrap();
        }
        let mut again = list.clone();
        again.arcs[1].brief = format!("./{}", again.arcs[1].brief);
        state_arcs(&paths, &repo, &again, &rotated(S2, 1, &[S1])).unwrap();
        assert_eq!(
            names(&queued(&paths, &repo, &id)),
            ["p-one".to_string()].into()
        );
    }

    #[test]
    fn an_entry_dropped_by_hand_is_not_added_back_by_the_same_list() {
        let (_t, repo, paths) = scratch();
        let id = cycle_with(&paths, &repo, "p");
        let list = statement(Source::Fence, &[("p-one", "p"), ("p-two", "p-two")]);
        state_arcs(&paths, &repo, &list, &by(S1, 2)).unwrap();
        let two = queued(&paths, &repo, &id)
            .into_iter()
            .find(|e| e.arc_name.as_deref() == Some("p-two"))
            .unwrap();
        crate::cycle::drop_item(&paths, &repo, &id, &two.n.to_string()).unwrap();
        let marks = record(&paths, &repo, &id).taken_off;
        assert_eq!(marks.len(), 1);
        assert_eq!(marks[0].brief_id.as_deref(), Some(two.brief_id.as_str()));

        let live = |paths: &Paths, repo: &Path| -> BTreeSet<String> {
            let entries: Vec<CycleEntry> = queued(paths, repo, &id)
                .into_iter()
                .filter(|e| e.dropped.is_none())
                .collect();
            names(&entries)
        };
        state_arcs(&paths, &repo, &list, &by(S1, 3)).unwrap();
        assert_eq!(live(&paths, &repo), ["p-one".to_string()].into());

        // A different list is a fresh decision, and queues it again.
        let other = statement(
            Source::Fence,
            &[("p-one", "p"), ("p-two", "p-two"), ("p-six", "p-six")],
        );
        state_arcs(&paths, &repo, &other, &by(S1, 4)).unwrap();
        assert!(live(&paths, &repo).contains("p-two"));
    }

    #[test]
    fn a_cycle_closed_by_hand_is_not_reopened_by_the_same_list() {
        let (_t, repo, paths) = scratch();
        let id = cycle_with(&paths, &repo, "p");
        let list = statement(Source::Fence, &[("p-one", "p"), ("p-two", "p-two")]);
        state_arcs(&paths, &repo, &list, &by(S1, 2)).unwrap();

        let done = crate::cycle::close_cycle(&paths, &repo, &id).unwrap();
        assert!(done.closed);
        assert_eq!(
            record(&paths, &repo, &id).taken_off.len(),
            done.dropped.len()
        );

        state_arcs(&paths, &repo, &list, &by(S1, 3)).unwrap();
        let live: Vec<CycleEntry> = queued(&paths, &repo, &id)
            .into_iter()
            .filter(|e| e.dropped.is_none())
            .collect();
        assert!(live.is_empty(), "{:?}", names(&live));
    }

    /// The cycle file's bytes, the statement records and the work log's
    /// length: everything a refused statement must leave as it was.
    fn written(paths: &Paths, repo: &Path, id: &str) -> (Vec<u8>, usize, usize) {
        let file = record(paths, repo, id).dir.join(crate::cycle::CYCLE_JSON);
        (
            fs::read(file).unwrap(),
            statements(paths, repo).len(),
            work_lines(paths, repo).len(),
        )
    }

    #[test]
    fn a_brief_another_arc_holds_refuses_the_statement_whole() {
        let (_t, repo, paths) = scratch();
        let id = cycle_with(&paths, &repo, "p");
        state_arcs(
            &paths,
            &repo,
            &statement(Source::Fence, &[("alpha", "p")]),
            &by(S1, 1),
        )
        .unwrap();
        let before = written(&paths, &repo, &id);

        let stated = state_arcs(
            &paths,
            &repo,
            &statement(Source::Fence, &[("gamma", "cc"), ("beta", "p")]),
            &by(S2, 1),
        )
        .unwrap();
        assert_eq!(stated.status, StatedStatus::Refused);
        assert_eq!(
            stated.refused.as_deref(),
            Some(
                "arcs[1].brief: briefs/p-brief.md already carries arc alpha; write a brief of its own for beta"
            )
        );
        assert_eq!(written(&paths, &repo, &id), before, "nothing is written");
        assert!(
            crate::brief::resolve(&paths, &repo, "briefs/cc-brief.md").is_none(),
            "a refused statement mints no brief"
        );

        // Restating alpha on its own brief is its own entry again.
        let again = state_arcs(
            &paths,
            &repo,
            &statement(Source::Fence, &[("alpha", "p"), ("gamma", "cc")]),
            &by(S1, 2),
        )
        .unwrap();
        assert_eq!(again.status, StatedStatus::Stated, "{again:?}");
        assert!(
            crate::brief::resolve(&paths, &repo, "briefs/cc-brief.md").is_some(),
            "a brief with no record is new, and is minted"
        );
        assert_chain(&paths, &repo, &id, &["alpha", "gamma"]);
    }

    #[test]
    fn a_list_names_briefs_in_two_projects() {
        let (temp, repo, paths) = scratch();
        let other = temp.path().join("other");
        fs::create_dir_all(other.join("briefs")).unwrap();
        for root in [&repo, &other] {
            crate::ops::test_support::init_git_repo(root);
        }
        let at = |root: &Path, stem: &str| root.join(brief(root, stem)).display().to_string();
        let there = crate::record_store::project_dir_of(&other);
        let list = |arcs: &[(&str, String)]| Statement {
            arcs: arcs
                .iter()
                .map(|(name, brief)| StatedArc {
                    name: (*name).into(),
                    brief: brief.clone(),
                    label: None,
                    after: None,
                })
                .collect(),
            source: Source::Fence,
        };

        // The brief skill has put both briefs on the cycle already.
        let id = cycle_with(&paths, &repo, "p");
        let far = at(&other, "far");
        add_entry(
            &paths,
            &repo,
            &id,
            NewEntry {
                brief: far.clone(),
                from: vec!["A".into()],
                ..NewEntry::default()
            },
        )
        .unwrap();
        let run = list(&[
            ("far-arc", far.clone()),
            ("near-arc", "briefs/p-brief.md".into()),
        ]);
        assert_eq!(check(&paths, &repo, &run), Vec::<String>::new());
        let stated = state_arcs(&paths, &repo, &run, &by(S1, 1)).unwrap();
        assert_eq!(stated.status, StatedStatus::Stated, "{stated:?}");
        let entries = record(&paths, &repo, &id).entries;
        assert_eq!(entries.len(), 2, "each entry is named in place");
        let (near, far_entry) = (&entries[0], &entries[1]);
        assert_eq!(near.arc_name.as_deref(), Some("near-arc"));
        assert_eq!((near.project.as_ref(), &near.waits), (None, &vec![2]));
        assert_eq!(far_entry.arc_name.as_deref(), Some("far-arc"));
        assert_eq!(far_entry.project.as_deref(), Some(there.as_str()));

        // The same list again moves nothing, and a changed one adds an entry
        // for a brief nobody recorded, in its own project's store.
        let again = state_arcs(&paths, &repo, &run, &by(S1, 2)).unwrap();
        assert_eq!(again.status, StatedStatus::Unchanged, "{again:?}");
        let more = at(&other, "more");
        let longer = list(&[
            ("far-arc", far.clone()),
            ("near-arc", "briefs/p-brief.md".into()),
            ("more-arc", more.clone()),
        ]);
        state_arcs(&paths, &repo, &longer, &by(S1, 3)).unwrap();
        let entries = record(&paths, &repo, &id).entries;
        assert_eq!(entries[2].brief, "briefs/more-brief.md");
        assert_eq!(entries[2].project.as_deref(), Some(there.as_str()));
        assert!(crate::brief::brief_here(&paths, &other, &entries[2].brief_id).is_some());

        // One brief carries one arc, whichever way it is spelled and
        // whichever project's cycle holds it.
        let refused = |arcs: &[(&str, String)]| {
            let list = list(arcs);
            let checked = crate::statement::held(&paths, &repo, &list, &by(S2, 1));
            let said = checked.unwrap_err();
            let stated = state_arcs(&paths, &repo, &list, &by(S2, 1)).unwrap();
            assert_eq!(stated.refused.as_deref(), Some(said.as_str()));
            said
        };
        assert!(refused(&[("rival", far)]).contains("already carries arc far-arc"));
        let twice = [
            ("one", "briefs/aa-brief.md".into()),
            ("two", at(&repo, "aa")),
        ];
        assert!(refused(&twice).contains("is also the brief of one"));
        let theirs = cycle_with(&paths, &other, "taken");
        let own = statement(Source::Fence, &[("first", "taken")]);
        state_arcs(&paths, &other, &own, &by(S2, 1)).unwrap();
        assert_eq!(names(&queued(&paths, &other, &theirs)).len(), 1);
        let taken = other.join("briefs/taken-brief.md").display().to_string();
        assert!(refused(&[("second", taken)]).contains("already carries arc first"));

        // A brief in no project, or not there, skips its arc and says so.
        fs::write(temp.path().join("loose.md"), "# Loose\n").unwrap();
        let bad = list(&[
            ("loose", temp.path().join("loose.md").display().to_string()),
            ("gone", other.join("briefs/gone.md").display().to_string()),
        ]);
        let warned = check(&paths, &repo, &bad);
        assert!(warned[0].contains("no project's checkout"), "{warned:?}");
        assert!(warned[1].contains("no brief at"), "{warned:?}");
        let stated = state_arcs(&paths, &repo, &bad, &by(S2, 2)).unwrap();
        assert_eq!(stated.warnings, warned);
    }

    #[test]
    fn a_discarded_arc_frees_its_brief_and_a_joined_one_is_left_alone() {
        let (_t, repo, paths) = scratch();
        let id = cycle_with(&paths, &repo, "p");
        open(
            &paths,
            &repo,
            "alpha",
            "briefs/p-brief.md",
            "2026-11-02T00:00:00Z",
        );
        log_append(&paths, &repo, "2026-11-02T01:00:00Z  alpha  discarded");
        let stated = state_arcs(
            &paths,
            &repo,
            &statement(Source::Fence, &[("beta", "p")]),
            &by(S1, 1),
        )
        .unwrap();
        assert_eq!(stated.status, StatedStatus::Stated, "{stated:?}");
        assert!(names(&queued(&paths, &repo, &id)).contains("beta"));

        // A run whose first arc has joined is restated without refusal, and
        // the landed entry is untouched.
        let (_t, repo, paths) = scratch();
        let id = cycle_with(&paths, &repo, "p");
        let run = statement(Source::Fence, &[("alpha", "p"), ("bb", "bb")]);
        state_arcs(&paths, &repo, &run, &by(S1, 1)).unwrap();
        open(
            &paths,
            &repo,
            "alpha",
            "briefs/p-brief.md",
            "2026-11-02T00:00:00Z",
        );
        log_append(
            &paths,
            &repo,
            "2026-11-02T01:00:00Z  alpha  302d43b5d1  joined",
        );
        let landed = record(&paths, &repo, &id).entry(1).cloned().unwrap();
        let again = state_arcs(&paths, &repo, &run, &by(S1, 2)).unwrap();
        assert_ne!(again.status, StatedStatus::Refused, "{again:?}");
        assert_eq!(record(&paths, &repo, &id).entry(1), Some(&landed));
    }

    #[test]
    fn a_fence_releases_the_entries_it_replaces_and_only_its_own() {
        let (_t, repo, paths) = scratch();
        let id = cycle_with(&paths, &repo, "p");
        state_arcs(
            &paths,
            &repo,
            &statement(Source::Fence, &[("alpha", "p"), ("beta", "bb")]),
            &by(S1, 1),
        )
        .unwrap();
        let renamed = [("alpha", "p"), ("gamma", "bb")];

        // Another session's list, and a prose list, replace nothing, so
        // beta still holds its brief.
        let before = written(&paths, &repo, &id);
        for (source, who) in [(Source::Fence, by(S2, 1)), (Source::Prose, by(S1, 2))] {
            let stated = state_arcs(&paths, &repo, &statement(source, &renamed), &who).unwrap();
            assert_eq!(stated.status, StatedStatus::Refused, "{source:?}");
            assert!(
                stated
                    .refused
                    .as_deref()
                    .is_some_and(|r| r.contains("already carries arc beta")),
                "{stated:?}"
            );
        }
        assert_eq!(written(&paths, &repo, &id), before);

        // The same session's fence is the whole of what remains: beta's
        // entry goes, and gamma is queued on its brief.
        let stated = state_arcs(
            &paths,
            &repo,
            &statement(Source::Fence, &renamed),
            &by(S1, 3),
        )
        .unwrap();
        assert_eq!(stated.status, StatedStatus::Stated, "{stated:?}");
        assert_chain(&paths, &repo, &id, &["alpha", "gamma"]);
        let gamma = queued(&paths, &repo, &id)
            .into_iter()
            .find(|e| e.arc_name.as_deref() == Some("gamma"))
            .unwrap();
        assert_eq!(gamma.brief, "briefs/bb-brief.md");
    }
}
