//! The cycle keeper's records: what it did to a cycle, and what it has
//! already looked at.
//!
//! The keeper is a model pass that tends one cycle at a time. It never writes
//! a record itself: it names changes, and this module's functions apply them.
//! What it did is kept on the cycle record, in the same write as the change
//! ([`KeeperAct`], [`StaleNote`], [`KeeperPin`], [`TakenOff`]), so a change can
//! never land unlogged. What it has already looked at is kept beside the
//! records, one file per subject:
//!
//! ```text
//! <project_state_dir>/keeper/<stem>.json        the settled concern keys
//! <project_state_dir>/keeper/keeper.lock        held while that file is written
//! <project_state_dir>/keeper/<stem>.tend.lock   held for the whole of one run
//! ```
//!
//! The settled list lives outside the cycle record because a run that
//! changes nothing must not rewrite `cycle.json`: a save moves `updated`,
//! which orders every listing, and the file watch redraws every surface.
//!
//! Nothing here stores what a run cost: no tokens, no model, no duration.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use tugcore::instance::Paths;
use tugtool_core::paths::project_state_dir_at;
use tugtool_core::session::now_iso8601;

use crate::cycle::{
    CycleArc, CycleEntry, CycleRecord, CycleSketch, EntryState, QueueArc, add_sketch, arc_log_text,
    create_cycle, cycles, entry_states, hold_cycle, is_carried, letter_for, load, next_number,
    queue_arc, remove_entry, save, wait_loop,
};
use crate::error::ArcError;
use crate::log::{arc_generations, validate_arc_name};
use crate::record_lock::{Held, LockMode, hold};
use crate::sketch::{
    SketchSource, Words, brief_sourced, record_grounded, shape_problems, write_atomically,
};
use crate::statement::{ground_statement, read_statement, stated_by};
use crate::work_log::By;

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
}

/// A queued arc the keeper took off, and the session whose list had named it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TakenOff {
    pub arc_name: String,
    pub session: String,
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
}

fn settled_path(paths: &Paths, repo: &Path, subject: &Subject) -> PathBuf {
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

/// The most of a model's reason an act keeps.
const WHY_LIMIT: usize = 120;

/// The names of the changes the keeper may ask for.
pub const CHANGE_KINDS: [&str; 6] = [
    "ground-sketch",
    "found-cycle",
    "adopt",
    "match-entry",
    "remove-queued",
    "pin",
];

/// The kind a pin of the stale note, and the stale note's own act, is
/// written under.
pub const STALE: &str = "stale";

/// One change the keeper's deciding job may return. The model only picks
/// among these; each is applied by this module under the record's lock.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "change", rename_all = "kebab-case")]
pub enum Change {
    /// Fill in a brief-sourced sketch from the turns that settled it.
    GroundSketch {
        letter: String,
        text: String,
        #[serde(default)]
        evidence: Vec<Evidence>,
        #[serde(default)]
        why: Option<String>,
    },
    /// Give a held list a sketch and a cycle of its own.
    FoundCycle {
        session: String,
        name: String,
        text: String,
        #[serde(default)]
        evidence: Vec<Evidence>,
        #[serde(default)]
        why: Option<String>,
    },
    /// Move the one entry of another cycle onto this one, unlisted.
    Adopt {
        cycle: String,
        #[serde(default)]
        evidence: Vec<Evidence>,
        #[serde(default)]
        why: Option<String>,
    },
    /// Join an arc opened under another name to the queued entry it is.
    MatchEntry {
        queued: u32,
        carried: u32,
        #[serde(default)]
        evidence: Vec<Evidence>,
        #[serde(default)]
        why: Option<String>,
    },
    /// Take a queued arc off the queue.
    RemoveQueued {
        n: u32,
        #[serde(default)]
        evidence: Vec<Evidence>,
        #[serde(default)]
        why: Option<String>,
    },
    /// Record that a change the user said was wrong is not to be made again.
    Pin {
        pinned: String,
        key: String,
        #[serde(default)]
        evidence: Vec<Evidence>,
        #[serde(default)]
        why: Option<String>,
    },
}

impl Change {
    /// The change's name, as the envelope spells it.
    pub fn kind(&self) -> &'static str {
        match self {
            Change::GroundSketch { .. } => "ground-sketch",
            Change::FoundCycle { .. } => "found-cycle",
            Change::Adopt { .. } => "adopt",
            Change::MatchEntry { .. } => "match-entry",
            Change::RemoveQueued { .. } => "remove-queued",
            Change::Pin { .. } => "pin",
        }
    }

    /// The turns the change rests on.
    pub fn evidence(&self) -> &[Evidence] {
        match self {
            Change::GroundSketch { evidence, .. }
            | Change::FoundCycle { evidence, .. }
            | Change::Adopt { evidence, .. }
            | Change::MatchEntry { evidence, .. }
            | Change::RemoveQueued { evidence, .. }
            | Change::Pin { evidence, .. } => evidence,
        }
    }

    /// The model's reason, trimmed and cut to what an act keeps.
    pub fn why(&self) -> Option<String> {
        let why = match self {
            Change::GroundSketch { why, .. }
            | Change::FoundCycle { why, .. }
            | Change::Adopt { why, .. }
            | Change::MatchEntry { why, .. }
            | Change::RemoveQueued { why, .. }
            | Change::Pin { why, .. } => why.as_deref(),
        }?
        .trim();
        (!why.is_empty()).then(|| why.chars().take(WHY_LIMIT).collect())
    }
}

/// What became of one change: the act it left on the record, or why it was
/// refused. A refused change writes nothing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Applied {
    pub change: Change,
    pub outcome: Result<KeeperAct, String>,
    /// The cycle a `found-cycle` started, so the caller can settle its
    /// concerns; `None` for every other change.
    pub cycle: Option<String>,
}

/// Apply `changes` to `subject` in order, each against the record as the
/// ones before it left it, and say what became of each.
///
/// For a cycle, the record is held and loaded once; every change is checked
/// against its preconditions under that lock and applied to a copy, which
/// becomes the record only when the change passed; one act is pushed for
/// each change that applied; and the record is saved once when any did. A
/// refused change does not stop the rest, and a change pinned on its key is
/// refused. No change writes the arc link of an entry an open or joined arc
/// carries. `words` reads the user's words of a turn a source keeps.
pub fn apply(
    paths: &Paths,
    repo: &Path,
    subject: &Subject,
    changes: Vec<Change>,
    words: &Words,
) -> Vec<Applied> {
    let refuse_all = |changes: Vec<Change>, reason: &dyn Fn(&Change) -> String| -> Vec<Applied> {
        changes
            .into_iter()
            .map(|change| Applied {
                outcome: Err(reason(&change)),
                change,
                cycle: None,
            })
            .collect()
    };
    let id = match subject {
        Subject::Cycle(id) => id.clone(),
        Subject::Held(session) => return apply_held(paths, repo, session, changes, words),
    };
    // Every cycle an adopt takes from is held too, all in ascending id
    // order, so two runs adopting in opposite directions never wait on each
    // other.
    let mut ids: BTreeSet<String> = changes
        .iter()
        .filter_map(|c| match c {
            Change::Adopt { cycle, .. } => Some(cycle.clone()),
            _ => None,
        })
        .collect();
    ids.insert(id.clone());
    let mut locks: Vec<Held> = Vec::new();
    let mut held = BTreeSet::new();
    for each in &ids {
        match hold_cycle(paths, repo, each) {
            Ok(Some(lock)) => {
                locks.push(lock);
                held.insert(each.clone());
            }
            Ok(None) if *each == id => {
                return refuse_all(changes, &|_| format!("this checkout has no cycle {id}"));
            }
            Ok(None) => {}
            Err(e) if *each == id => return refuse_all(changes, &|_| e.to_string()),
            Err(e) => eprintln!("could not hold cycle {each}: {e}"),
        }
    }
    let mut record = match load(paths, repo, &id) {
        Ok(record) => record,
        Err(e) => return refuse_all(changes, &|_| e.to_string()),
    };
    let log = arc_log_text(paths, repo);
    let on = OnCycle {
        paths,
        repo,
        log: &log,
        words,
        held: &held,
    };
    let mut out = Vec::new();
    let mut any = false;
    // The cycles an adopt emptied, as they are to be saved after this one.
    let mut emptied: BTreeMap<String, CycleRecord> = BTreeMap::new();
    for change in changes {
        let outcome = on
            .apply_one(&record, &change, &emptied)
            .map(|(next, act, source)| {
                record = next;
                record.acts.push(act.clone());
                if let Some(source) = source {
                    emptied.insert(source.id.clone(), source);
                }
                act
            });
        any |= outcome.is_ok();
        out.push(Applied {
            change,
            outcome,
            cycle: None,
        });
    }
    if any {
        // The cycle that gains an entry is written first, so an adopted arc
        // is never on no cycle.
        if let Err(e) = save(&mut record) {
            let reason = format!("could not save cycle {id}: {e}");
            for applied in out.iter_mut().filter(|a| a.outcome.is_ok()) {
                applied.outcome = Err(reason.clone());
            }
            return out;
        }
        for (other, mut source) in emptied {
            if let Err(e) = save(&mut source) {
                eprintln!("could not take the adopted entry off cycle {other}: {e}");
            }
        }
    }
    drop(locks);
    out
}

/// What one cycle's changes are applied with.
struct OnCycle<'a> {
    paths: &'a Paths,
    repo: &'a Path,
    log: &'a str,
    words: &'a Words,
    /// The cycles this run holds the lock of.
    held: &'a BTreeSet<String>,
}

impl OnCycle<'_> {
    /// `change` applied to a copy of `record`: the record it leaves, the act
    /// it logs, and the cycle an adopt emptied; or why it was refused.
    /// `emptied` holds the cycles earlier adopts of this run emptied.
    fn apply_one(
        &self,
        record: &CycleRecord,
        change: &Change,
        emptied: &BTreeMap<String, CycleRecord>,
    ) -> Result<(CycleRecord, KeeperAct, Option<CycleRecord>), String> {
        if let Some(key) = pin_key(record, change) {
            if pinned(record, change.kind(), &key) {
                return Err("pinned".into());
            }
        }
        let carried_before: Vec<(u32, Option<CycleArc>)> = record
            .entries
            .iter()
            .filter(|e| is_carried(self.log, e))
            .map(|e| (e.n, e.arc.clone()))
            .collect();
        let mut next = record.clone();
        let mut source = None;
        let what = match change {
            Change::GroundSketch {
                letter,
                text,
                evidence,
                ..
            } => self.ground_sketch(record, letter, text, evidence)?,
            Change::MatchEntry {
                queued, carried, ..
            } => match_entry(&mut next, self.log, *queued, *carried)?,
            Change::RemoveQueued { n, .. } => remove_queued(&mut next, self.log, *n)?,
            Change::Pin {
                pinned,
                key,
                evidence,
                ..
            } => pin(&mut next, pinned, key, evidence)?,
            Change::Adopt { cycle, .. } => {
                let (what, emptied) = self.adopt(&mut next, cycle, emptied)?;
                source = Some(emptied);
                what
            }
            Change::FoundCycle { .. } => {
                return Err("found-cycle tends a held list, not a cycle".into());
            }
        };
        // The rule every change keeps: the link of an entry an arc carries
        // is never written.
        for (n, link) in carried_before {
            if next.entry(n).is_some_and(|e| e.arc != link) {
                return Err(format!("entry {n} is carried by an arc and is left alone"));
            }
        }
        let act = KeeperAct {
            at: now_iso8601(),
            kind: change.kind().to_string(),
            what,
            why: change.why(),
            evidence: change.evidence().to_vec(),
        };
        Ok((next, act, source))
    }

    /// Move the one entry of cycle `from` onto `target`, unlisted: a new
    /// number, no waits, its sketches added to `target` under new letters,
    /// and every other field, the arc link included, as it was. Returns the
    /// sentence and `from` emptied, with `moved_to` naming `target`.
    fn adopt(
        &self,
        target: &mut CycleRecord,
        from: &str,
        emptied: &BTreeMap<String, CycleRecord>,
    ) -> Result<(String, CycleRecord), String> {
        if from == target.id {
            return Err("a cycle cannot adopt its own entry".into());
        }
        if !self.held.contains(from) {
            return Err(format!("this checkout has no cycle {from}"));
        }
        let mut source = match emptied.get(from) {
            Some(source) => source.clone(),
            None => load(self.paths, self.repo, from).map_err(|e| e.to_string())?,
        };
        let [entry] = source.entries.as_slice() else {
            return Err(format!(
                "cycle {from} has {} entries; only a cycle of one is adopted",
                source.entries.len()
            ));
        };
        let entry = entry.clone();
        if !is_carried(self.log, &entry) {
            return Err(format!(
                "the entry of cycle {from} is not carried by an arc"
            ));
        }
        if let Some(name) = arc_name_of(&entry) {
            if pinned(target, "adopt", &name) {
                return Err("pinned".into());
            }
        }
        let mut letters = Vec::new();
        for letter in &entry.from {
            let Some(s) = source.sketches.iter().find(|s| &s.letter == letter) else {
                continue;
            };
            let mapped = match target.sketches.iter().find(|t| t.id == s.id) {
                Some(t) => t.letter.clone(),
                None => {
                    let mapped = letter_for(target.sketches.len());
                    target.sketches.push(CycleSketch {
                        letter: mapped.clone(),
                        id: s.id.clone(),
                        brief: s.brief.clone(),
                        brief_id: s.brief_id.clone(),
                        added: s.added.clone(),
                        dropped: None,
                    });
                    mapped
                }
            };
            if !letters.contains(&mapped) {
                letters.push(mapped);
            }
        }
        let n = next_number(target);
        target.entries.push(CycleEntry {
            n,
            listed: false,
            waits: Vec::new(),
            from: letters,
            adopted_from: Some(source.id.clone()),
            ..entry.clone()
        });
        target.next_n = n + 1;
        // A cycle that gains an entry is no longer one whose work moved away.
        target.moved_to = None;
        remove_entry(&mut source, entry.n);
        source.sketches.clear();
        source.moved_to = Some(target.id.clone());
        let title = fs::read_to_string(self.repo.join(&entry.brief))
            .ok()
            .and_then(|text| crate::ops::first_heading(&text))
            .or_else(|| arc_name_of(&entry))
            .unwrap_or_else(|| entry.brief.clone());
        Ok((format!("Put {title} where it landed, on no list"), source))
    }

    fn ground_sketch(
        &self,
        record: &CycleRecord,
        letter: &str,
        text: &str,
        evidence: &[Evidence],
    ) -> Result<String, String> {
        let on = record
            .sketches
            .iter()
            .find(|s| s.letter == letter && s.dropped.is_none())
            .ok_or_else(|| format!("cycle {} has no sketch {letter}", record.id))?;
        let here = crate::sketch::sketch_root(self.paths, self.repo).join(&on.id);
        let found = crate::sketch::find_sketch(self.paths, &on.id)
            .into_iter()
            .map(|(_, r)| r)
            .find(|r| r.dir == here)
            .ok_or_else(|| format!("sketch {letter} is not in this checkout's store"))?;
        if !brief_sourced(&found) {
            return Err(format!(
                "sketch {letter} already names the turns it came from"
            ));
        }
        let problems = shape_problems(text);
        if !problems.is_empty() {
            return Err(format!(
                "the sketch is not in its shape: {}",
                problems.join("; ")
            ));
        }
        let sources = sources_of(evidence, self.words);
        if sources.is_empty() {
            return Err("a sketch needs at least one turn it came from".into());
        }
        record_grounded(
            self.paths,
            self.repo,
            Some(&on.id),
            text,
            sources,
            &By::none(),
        )
        .map_err(|e| e.to_string())?;
        Ok(format!(
            "Wrote sketch {letter} from the turns that settled it"
        ))
    }
}

/// The sources a sketch keeps from `evidence`: each pair that names a turn,
/// once, with the user's words of that turn.
fn sources_of(evidence: &[Evidence], words: &Words) -> Vec<SketchSource> {
    let read_at = now_iso8601();
    let mut seen = BTreeSet::new();
    evidence
        .iter()
        .filter_map(|e| Some((e.session.clone(), e.turn?)))
        .filter(|pair| seen.insert(pair.clone()))
        .map(|(session, turn)| SketchSource {
            words: words(&session, turn),
            session,
            turn,
            read_at: read_at.clone(),
        })
        .collect()
}

/// Apply `changes` to the held list of `session`. Only `found-cycle` tends a
/// held list; every other change is refused.
fn apply_held(
    paths: &Paths,
    repo: &Path,
    session: &str,
    changes: Vec<Change>,
    words: &Words,
) -> Vec<Applied> {
    changes
        .into_iter()
        .map(|change| {
            let (outcome, cycle) = match &change {
                Change::FoundCycle {
                    session: named,
                    name,
                    text,
                    evidence,
                    ..
                } if named == session => {
                    match found_cycle(paths, repo, session, name, text, evidence, words) {
                        Ok(id) => match log_act(paths, repo, &id, &change, FOUNDED) {
                            Ok(act) => (Ok(act), Some(id)),
                            Err(e) => (Err(e), Some(id)),
                        },
                        Err(e) => (Err(e), None),
                    }
                }
                Change::FoundCycle { session: named, .. } => (
                    Err(format!(
                        "the held list is session {session}'s, not {named}'s"
                    )),
                    None,
                ),
                other => (
                    Err(format!("{} tends a cycle, not a held list", other.kind())),
                    None,
                ),
            };
            Applied {
                change,
                outcome,
                cycle,
            }
        })
        .collect()
}

/// The sentence a `found-cycle` act shows.
const FOUNDED: &str = "Started this cycle for a stated list, from the turns that settled it";

/// Give the held list of `session` a cycle: a free sketch from `text` with
/// the turns of `evidence` as its sources, a cycle named `name` with that
/// sketch as A, the list's first arc queued on it, and the stored list
/// applied again so the rest of it joins. Returns the cycle's id.
///
/// Everything that can be checked without the cycle is checked before it is
/// made, so a refusal leaves no cycle behind. The sketch, once recorded,
/// stays: a sketch on no cycle is a record the store may hold.
fn found_cycle(
    paths: &Paths,
    repo: &Path,
    session: &str,
    name: &str,
    text: &str,
    evidence: &[Evidence],
    words: &Words,
) -> Result<String, String> {
    let stored = read_statement(paths, repo, session)
        .ok_or_else(|| format!("session {session} has no stored list"))?;
    let first = stored
        .held()
        .next()
        .cloned()
        .ok_or_else(|| format!("the list of session {session} holds no arc"))?;
    let name = name.trim();
    if name.is_empty() {
        return Err("a cycle needs a name".into());
    }
    let problems = shape_problems(text);
    if !problems.is_empty() {
        return Err(format!(
            "the sketch is not in its shape: {}",
            problems.join("; ")
        ));
    }
    let sources = sources_of(evidence, words);
    if sources.is_empty() {
        return Err("a sketch needs at least one turn it came from".into());
    }
    validate_arc_name(&first.name).map_err(|e| e.to_string())?;
    if !repo.join(&first.brief).is_file() {
        return Err(format!("the brief {} is not on disk", first.brief));
    }
    let log = arc_log_text(paths, repo);
    for record in cycles(paths, repo) {
        for (e, (_, state)) in record.entries.iter().zip(entry_states(&log, &record)) {
            if e.arc_name.as_deref() == Some(first.name.as_str()) && !state.is_settled() {
                return Err(format!(
                    "arc {} is already queued on cycle {}",
                    first.name, record.id
                ));
            }
        }
    }

    let sketch = record_grounded(paths, repo, None, text, sources, &By::none())
        .map_err(|e| e.to_string())?;
    let cycle = create_cycle(paths, repo, name, None).map_err(|e| e.to_string())?;
    // A cycle this call just made, and that holds nothing, is taken back
    // when what follows is refused.
    let undo = |e: ArcError| {
        if let Err(gone) = fs::remove_dir_all(&cycle.dir) {
            eprintln!("could not take back the cycle {}: {gone}", cycle.id);
        }
        e.to_string()
    };
    let letter = add_sketch(paths, repo, &cycle.id, &sketch.id, None).map_err(undo)?;
    let by = stated_by(&stored);
    queue_arc(
        paths,
        repo,
        QueueArc {
            arc: &first.name,
            brief: &first.brief,
            cycle: Some(&cycle.id),
            label: first.label.as_deref(),
            waits: Vec::new(),
            after: None,
            from: vec![letter],
            by: &by,
        },
    )
    .map_err(undo)?;
    // The first arc is on the cycle from here, so a failure to place the rest
    // leaves a cycle that is true as far as it goes.
    if let Err(e) = ground_statement(paths, repo, session) {
        eprintln!("could not place the rest of session {session}'s list: {e}");
    }
    Ok(cycle.id)
}

/// Push the act of `change` on cycle `id`, with `what` as its sentence.
fn log_act(
    paths: &Paths,
    repo: &Path,
    id: &str,
    change: &Change,
    what: &str,
) -> Result<KeeperAct, String> {
    let _held = hold_cycle(paths, repo, id).map_err(|e| e.to_string())?;
    let mut record = load(paths, repo, id).map_err(|e| e.to_string())?;
    let act = KeeperAct {
        at: now_iso8601(),
        kind: change.kind().to_string(),
        what: what.to_string(),
        why: change.why(),
        evidence: change.evidence().to_vec(),
    };
    record.acts.push(act.clone());
    save(&mut record).map_err(|e| e.to_string())?;
    Ok(act)
}

/// The key a change is pinned under, when its kind has one.
fn pin_key(record: &CycleRecord, change: &Change) -> Option<String> {
    match change {
        Change::GroundSketch { letter, .. } => Some(letter.clone()),
        Change::MatchEntry { carried, .. } => record.entry(*carried).and_then(arc_name_of),
        Change::RemoveQueued { n, .. } => record.entry(*n).and_then(arc_name_of),
        Change::Adopt { .. } | Change::FoundCycle { .. } | Change::Pin { .. } => None,
    }
}

/// The arc name an entry is known by: its link's, else the name it was
/// queued under.
fn arc_name_of(e: &CycleEntry) -> Option<String> {
    e.arc
        .as_ref()
        .map(|l| l.name.clone())
        .or_else(|| e.arc_name.clone())
}

/// What an entry is called in a sentence: its label, else its arc's name,
/// else its number.
fn called(e: &CycleEntry) -> String {
    e.label
        .clone()
        .or_else(|| arc_name_of(e))
        .unwrap_or_else(|| format!("entry {}", e.n))
}

/// Whether `record` holds a pin of `change` on `key`.
pub fn pinned(record: &CycleRecord, change: &str, key: &str) -> bool {
    record
        .pins
        .iter()
        .any(|p| p.change == change && p.key == key)
}

/// Join the unlisted carried entry `carried` to the queued entry `queued` of
/// the same brief: the carried entry takes the queued one's place in the
/// list, its label, its statement and its waits; every wait on the queued
/// entry moves to it; it remembers the name the list used; and the queued
/// entry goes. The carried entry's link is not touched.
fn match_entry(
    record: &mut CycleRecord,
    log: &str,
    queued: u32,
    carried: u32,
) -> Result<String, String> {
    let id = record.id.clone();
    let q = record
        .entry(queued)
        .cloned()
        .ok_or_else(|| format!("cycle {id} has no entry {queued}"))?;
    let m = record
        .entry(carried)
        .cloned()
        .ok_or_else(|| format!("cycle {id} has no entry {carried}"))?;
    if is_carried(log, &q) {
        return Err(format!("entry {queued} is carried by an arc, not queued"));
    }
    let Some(listed_name) = q.arc_name.clone() else {
        return Err(format!("entry {queued} is not queued for an arc"));
    };
    if !is_carried(log, &m) {
        return Err(format!("entry {carried} is not carried by an arc"));
    }
    if m.listed {
        return Err(format!("entry {carried} is already on the list"));
    }
    if q.brief_id.is_empty() || q.brief_id != m.brief_id {
        return Err(format!(
            "entries {queued} and {carried} hold different briefs"
        ));
    }
    record.entries.retain(|e| e.n != queued);
    record.next_n = record.next_n.max(queued + 1);
    for e in &mut record.entries {
        if e.n == carried {
            e.listed = true;
            e.label = q.label.clone();
            e.stated_by = q.stated_by.clone();
            e.waits = q.waits.iter().copied().filter(|&w| w != carried).collect();
            e.listed_as = Some(listed_name.clone());
        } else if e.waits.contains(&queued) {
            e.waits.retain(|&w| w != queued);
            if !e.waits.contains(&carried) {
                e.waits.push(carried);
            }
        }
    }
    if let Some(at) = wait_loop(&record.entries) {
        return Err(format!("the waits would close a loop through entry {at}"));
    }
    Ok(format!(
        "Matched arc {} to the queued {}",
        arc_name_of(&m).unwrap_or_else(|| format!("entry {carried}")),
        called(&q)
    ))
}

/// Take queued entry `n` off the cycle, and keep the arc and its session as
/// taken off, so the same list stated again does not bring it back.
fn remove_queued(record: &mut CycleRecord, log: &str, n: u32) -> Result<String, String> {
    let e = record
        .entry(n)
        .cloned()
        .ok_or_else(|| format!("cycle {} has no entry {n}", record.id))?;
    if is_carried(log, &e) {
        return Err(format!("entry {n} is carried by an arc, not queued"));
    }
    let Some(stated) = &e.stated_by else {
        return Err(format!("entry {n} was not stated by a session"));
    };
    let Some(arc_name) = e.arc_name.clone() else {
        return Err(format!("entry {n} is not queued for an arc"));
    };
    remove_entry(record, n);
    record.taken_off.push(TakenOff {
        arc_name,
        session: stated.session.clone(),
    });
    Ok(format!("Took {} off the queue", called(&e)))
}

/// Pin `pinned` on `key`: the keeper refuses that change on that key from now.
fn pin(
    record: &mut CycleRecord,
    pinned_kind: &str,
    key: &str,
    evidence: &[Evidence],
) -> Result<String, String> {
    if !CHANGE_KINDS.contains(&pinned_kind) && pinned_kind != STALE {
        return Err(format!("{pinned_kind} is not a change that can be pinned"));
    }
    let key = key.trim();
    if key.is_empty() {
        return Err("a pin needs the key it holds".into());
    }
    let Some(evidence) = evidence.first() else {
        return Err("a pin needs the turn the user said it in".into());
    };
    if pinned(record, pinned_kind, key) {
        return Err(format!("{pinned_kind} {key} is already pinned"));
    }
    record.pins.push(KeeperPin {
        at: now_iso8601(),
        change: pinned_kind.to_string(),
        key: key.to_string(),
        evidence: evidence.clone(),
    });
    Ok(format!("Will not {pinned_kind} {key} again"))
}

/// An instant from an ISO timestamp, whether it carries milliseconds or not.
fn instant(at: &str) -> Option<chrono::DateTime<chrono::Utc>> {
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
    if let Err(e) = crate::brief::refresh_versions(paths, repo, &mut record) {
        eprintln!("could not bring brief {id}'s versions up to date: {e}");
    }
    record
        .versions
        .iter()
        .filter_map(|v| instant(&v.at))
        .max()
        .or_else(|| instant(&record.created))
}

/// Something on a subject the keeper may have to judge, keyed by the
/// evidence it rests on: a key the subject's settled list holds needs no
/// model turn.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Concern {
    /// One of `ungrounded-sketch`, `held-list`, `two-lists`, `name-mismatch`
    /// or `unlisted-elsewhere`.
    pub kind: &'static str,
    pub key: String,
    /// A sentence saying what was found, for the model's input.
    pub detail: String,
}

/// The concerns of `subject`, each keyed by what it rests on. A concern whose
/// change is pinned on its key is left out. `canon` maps a session id to one
/// id for its whole line, so two segments of one session are one list.
///
/// A cycle's concerns are a sketch written only from a brief, unopened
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
        })
        .collect()
}

/// The listed entries of `record` no arc has opened, with their states.
fn unopened_listed<'a>(log: &str, record: &'a CycleRecord) -> Vec<&'a CycleEntry> {
    let states: BTreeMap<u32, EntryState> = entry_states(log, record).into_iter().collect();
    record
        .entries
        .iter()
        .filter(|e| e.listed)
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
    }]
}

fn name_mismatches(log: &str, record: &CycleRecord) -> Vec<Concern> {
    let queued = unopened_listed(log, record);
    record
        .entries
        .iter()
        .filter(|e| !e.listed && e.listed_as.is_none() && is_carried(log, e))
        .filter(|e| !e.brief_id.is_empty() && queued.iter().any(|q| q.brief_id == e.brief_id))
        .filter_map(arc_name_of)
        .filter(|name| !pinned(record, "match-entry", name))
        .map(|name| Concern {
            kind: "name-mismatch",
            detail: format!(
                "arc {name} opened under a name no list used, on a brief a queued entry holds"
            ),
            key: format!("name-mismatch:{name}"),
        })
        .collect()
}

fn unlisted_elsewhere(log: &str, record: &CycleRecord, all: &[CycleRecord]) -> Vec<Concern> {
    let listed: Vec<&CycleEntry> = record.entries.iter().filter(|e| e.listed).collect();
    if listed.len() < 2 {
        return Vec::new();
    }
    let Some(first) = listed.iter().filter_map(|e| instant(&e.added)).min() else {
        return Vec::new();
    };
    all.iter()
        .filter(|other| other.id != record.id && other.moved_to.is_none())
        .filter_map(|other| {
            let [e] = other.entries.as_slice() else {
                return None;
            };
            if e.stated_by.is_some() || !is_carried(log, e) {
                return None;
            }
            let link = e.arc.as_ref()?;
            let started = link.created.as_deref()?;
            if instant(started)? <= first || pinned(record, "adopt", &link.name) {
                return None;
            }
            Some(Concern {
                kind: "unlisted-elsewhere",
                key: format!("unlisted-elsewhere:{}@{started}", link.name),
                detail: format!(
                    "arc {} is alone on cycle {} and started after this run began",
                    link.name, other.id
                ),
            })
        })
        .collect()
}

/// Set cycle `cycle_id`'s stale note from the records, with no model turn,
/// and return whether the record was written.
///
/// The note names every unlisted entry that joined after the newest version
/// of the brief of some listed entry still ahead (ready or waiting), and the
/// briefs it outran; it is cleared when there is none. Listed work landing
/// is what those briefs were written for, so it never counts, and an entry
/// whose arc is pinned under `stale` is left out. The record is written only
/// when the note's entries or briefs change, and an act is logged only when
/// it gains an entry.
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
        at: now_iso8601(),
        landed,
        briefs,
    });
    save(&mut record)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn scratch() -> (TempDir, PathBuf, Paths) {
        let temp = TempDir::new().unwrap();
        let repo = temp.path().join("repo");
        fs::create_dir_all(&repo).unwrap();
        let paths = Paths::under(&temp.path().join("state"));
        (temp, repo, paths)
    }

    #[test]
    fn a_subject_names_its_files() {
        assert_eq!(
            Subject::Cycle("bb8f39b5".into()).file_stem(),
            "cycle-bb8f39b5"
        );
        assert_eq!(Subject::Held("abc".into()).file_stem(), "held-abc");
    }

    #[test]
    fn settled_keys_are_kept_once() {
        let (_t, repo, paths) = scratch();
        let subject = Subject::Cycle("00000001".into());
        assert!(
            read_settled(&paths, &repo, &subject).is_empty(),
            "no file reads empty"
        );
        let keys = |ks: &[&str]| ks.iter().map(|k| k.to_string()).collect::<Vec<_>>();
        add_settled(&paths, &repo, &subject, &keys(&["a", "b"])).unwrap();
        add_settled(&paths, &repo, &subject, &keys(&["b", "c"])).unwrap();
        assert_eq!(read_settled(&paths, &repo, &subject), ["a", "b", "c"]);
        assert!(
            read_settled(&paths, &repo, &Subject::Held("s".into())).is_empty(),
            "another subject's list is its own"
        );
    }

    #[test]
    fn an_unreadable_settled_list_reads_empty() {
        let (_t, repo, paths) = scratch();
        let subject = Subject::Held("s".into());
        let path = settled_path(&paths, &repo, &subject);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, "not json").unwrap();
        assert!(read_settled(&paths, &repo, &subject).is_empty());
    }

    #[test]
    fn writers_at_once_lose_no_settled_key() {
        let (_t, repo, paths) = scratch();
        let subject = Subject::Cycle("00000002".into());
        std::thread::scope(|scope| {
            for i in 0..8 {
                let (paths, repo, subject) = (&paths, &repo, &subject);
                scope.spawn(move || {
                    add_settled(paths, repo, subject, &[format!("key-{i}")]).unwrap();
                });
            }
        });
        let mut settled = read_settled(&paths, &repo, &subject);
        settled.sort();
        let want: Vec<String> = (0..8).map(|i| format!("key-{i}")).collect();
        assert_eq!(settled, want);
    }

    use crate::cycle::{
        CYCLE_JSON, NewEntry, PlaceArc, add_entry, check_cycles, cycle_closed, find_by_brief,
        find_by_sketch, place_arc, unattached_arcs,
    };
    use crate::sketch::{Written, find_sketch, read_version, record_free_sketch};
    use crate::statement::{Source, StatedArc, Statement, state_arcs};
    use crate::work_log::Privacy;

    const S1: &str = "11111111-1111-4111-8111-111111111111";
    const S2: &str = "22222222-2222-4222-8222-222222222222";

    /// A sketch body in the doctrine's shape.
    const BODY: &str = "# Sketch\n\n\
        Let a drawing take on a chosen look.\n\n\
        A look is a file the drawing points at.\n\n\
        - A menu chooses the look\n\
        - An editor changes the colours\n\
        - A picture is saved at a chosen size\n";

    fn no_words(_: &str, _: u32) -> Option<String> {
        None
    }

    /// A scratch project with briefs `x`, `y` and `z` on disk, and one cycle
    /// whose sketch A came from brief `x` and whose entry 1 holds brief `x`.
    fn project() -> (TempDir, PathBuf, Paths, String) {
        let (t, repo, paths) = scratch();
        fs::create_dir_all(repo.join("briefs")).unwrap();
        for stem in ["x", "y", "z"] {
            fs::write(
                repo.join(format!("briefs/{stem}-brief.md")),
                format!("# {stem}\n"),
            )
            .unwrap();
        }
        let sketch = record_free_sketch(
            &paths,
            &repo,
            "# Sketch\n\nSeed.\n\nSource: brief briefs/x-brief.md\n",
            None,
            &By::none(),
            Written::AtTheTime,
        )
        .unwrap()
        .id;
        let id = create_cycle(&paths, &repo, "Run", None).unwrap().id;
        assert_eq!(add_sketch(&paths, &repo, &id, &sketch, None).unwrap(), "A");
        add_entry(
            &paths,
            &repo,
            &id,
            NewEntry {
                brief: "briefs/x-brief.md".into(),
                from: vec!["A".into()],
                ..NewEntry::default()
            },
        )
        .unwrap();
        (t, repo, paths, id)
    }

    fn by(session: &str, turn: u32) -> By {
        By {
            session: Some(session.into()),
            turn: Some(turn),
            privacy: Privacy::Public,
            segments: Vec::new(),
        }
    }

    fn fence(arcs: &[(&str, &str, Option<&[&str]>)]) -> Statement {
        Statement {
            arcs: arcs
                .iter()
                .map(|(name, stem, after)| StatedArc {
                    name: (*name).into(),
                    brief: format!("briefs/{stem}-brief.md"),
                    label: None,
                    after: after.map(|a| a.iter().map(|s| s.to_string()).collect()),
                })
                .collect(),
            source: Source::Fence,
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

    fn open(paths: &Paths, repo: &Path, arc: &str, stem: &str, at: &str) {
        let brief = format!("briefs/{stem}-brief.md");
        log_append(paths, repo, &format!("{at}  {arc}  arc-start  {brief}"));
        let none = By::none();
        place_arc(
            paths,
            repo,
            PlaceArc {
                arc,
                brief: &brief,
                sketch: None,
                name: None,
                by: &none,
            },
        )
        .unwrap();
    }

    fn join(paths: &Paths, repo: &Path, arc: &str, at: &str) {
        log_append(paths, repo, &format!("{at}  {arc}  302d43b5d1  joined"));
    }

    fn record(paths: &Paths, repo: &Path, id: &str) -> CycleRecord {
        cycles(paths, repo)
            .into_iter()
            .find(|r| r.id == id)
            .unwrap()
    }

    fn bytes(paths: &Paths, repo: &Path, id: &str) -> Vec<u8> {
        fs::read(record(paths, repo, id).dir.join(CYCLE_JSON)).unwrap()
    }

    fn ev(session: &str, turn: Option<u32>) -> Vec<Evidence> {
        vec![Evidence {
            session: session.into(),
            turn,
        }]
    }

    fn entry_named(record: &CycleRecord, name: &str) -> CycleEntry {
        record
            .entries
            .iter()
            .find(|e| arc_name_of(e).as_deref() == Some(name))
            .unwrap_or_else(|| panic!("no entry for {name}: {:?}", record.entries))
            .clone()
    }

    /// Every carried entry's link, by number.
    fn carried_links(
        paths: &Paths,
        repo: &Path,
        record: &CycleRecord,
    ) -> Vec<(u32, Option<CycleArc>)> {
        let log = arc_log_text(paths, repo);
        record
            .entries
            .iter()
            .filter(|e| is_carried(&log, e))
            .map(|e| (e.n, e.arc.clone()))
            .collect()
    }

    fn apply_cycle(paths: &Paths, repo: &Path, id: &str, changes: Vec<Change>) -> Vec<Applied> {
        apply(paths, repo, &Subject::Cycle(id.into()), changes, &no_words)
    }

    /// The project with q-x on entry 1 and q-y on entry 2 stated by S1, and
    /// real-y opened on brief y under a name no list used, as entry 3.
    fn matched_project() -> (TempDir, PathBuf, Paths, String) {
        let (t, repo, paths, id) = project();
        state_arcs(
            &paths,
            &repo,
            &fence(&[("q-x", "x", None), ("q-y", "y", None)]),
            &by(S1, 2),
        )
        .unwrap();
        open(&paths, &repo, "real-y", "y", "2026-11-01T00:00:00Z");
        let r = record(&paths, &repo, &id);
        assert_eq!(entry_named(&r, "q-y").n, 2);
        let real = entry_named(&r, "real-y");
        assert_eq!(real.n, 3);
        assert!(!real.listed, "an arc opened under a new name is unlisted");
        (t, repo, paths, id)
    }

    #[test]
    fn ground_sketch_fills_in_a_brief_sourced_sketch() {
        let (_t, repo, paths, id) = matched_project();
        let links = carried_links(&paths, &repo, &record(&paths, &repo, &id));
        let words = |session: &str, turn: u32| Some(format!("{session} said {turn}"));
        let evidence = vec![
            Evidence {
                session: S1.into(),
                turn: Some(3),
            },
            Evidence {
                session: S1.into(),
                turn: Some(1),
            },
            Evidence {
                session: S2.into(),
                turn: None,
            },
        ];
        let out = apply(
            &paths,
            &repo,
            &Subject::Cycle(id.clone()),
            vec![Change::GroundSketch {
                letter: "A".into(),
                text: BODY.into(),
                evidence: evidence.clone(),
                why: Some(format!("  {}  ", "w".repeat(200))),
            }],
            &words,
        );
        let act = out[0].outcome.clone().unwrap();
        assert_eq!(act.what, "Wrote sketch A from the turns that settled it");
        assert_eq!(act.evidence, evidence);
        assert_eq!(act.why.as_deref().map(str::len), Some(WHY_LIMIT));

        let r = record(&paths, &repo, &id);
        assert_eq!(r.acts, vec![act]);
        assert_eq!(carried_links(&paths, &repo, &r), links);
        let sketch = find_sketch(&paths, &r.sketches[0].id).remove(0).1;
        assert_eq!(sketch.written, Written::Afterwards);
        let sources = sketch.sources.clone().unwrap();
        assert_eq!(
            sources.iter().map(|s| s.turn).collect::<Vec<_>>(),
            [3, 1],
            "turns only"
        );
        assert_eq!(sources[0].words.as_deref(), Some(&*format!("{S1} said 3")));
        assert!(
            read_version(&sketch, None)
                .unwrap()
                .ends_with(&format!("Source: session {S1}, turns 1–3\n"))
        );
    }

    #[test]
    fn match_entry_puts_the_opened_arc_in_the_queued_ones_place() {
        let (_t, repo, paths, id) = matched_project();
        // An entry waiting on the queued one moves its wait across.
        state_arcs(
            &paths,
            &repo,
            &fence(&[("q-x", "x", None), ("q-y", "y", None), ("q-z", "z", None)]),
            &by(S1, 3),
        )
        .unwrap();
        let before = record(&paths, &repo, &id);
        let links = carried_links(&paths, &repo, &before);
        let q = entry_named(&before, "q-y");
        assert_eq!(entry_named(&before, "q-z").waits, [q.n]);

        let out = apply_cycle(
            &paths,
            &repo,
            &id,
            vec![Change::MatchEntry {
                queued: 2,
                carried: 3,
                evidence: ev(S1, Some(4)),
                why: None,
            }],
        );
        let act = out[0].outcome.clone().unwrap();
        assert_eq!(act.what, "Matched arc real-y to the queued q-y");
        assert_eq!(act.evidence, ev(S1, Some(4)));

        let r = record(&paths, &repo, &id);
        assert!(r.entry(2).is_none(), "the queued twin is gone");
        let m = r.entry(3).unwrap();
        assert!(m.listed);
        assert_eq!(m.listed_as.as_deref(), Some("q-y"));
        assert_eq!(m.stated_by, q.stated_by);
        assert_eq!(m.waits, q.waits);
        assert_eq!(
            entry_named(&r, "q-z").waits,
            [3],
            "the wait moved to the matched entry"
        );
        assert_eq!(carried_links(&paths, &repo, &r), links);
        assert!(r.next_n > 3);

        // The stating session's next list, word for word, adds and removes
        // nothing; one whose next arc waits on the list's old name waits on
        // the matched entry.
        let ns = |r: &CycleRecord| r.entries.iter().map(|e| e.n).collect::<Vec<_>>();
        let same = fence(&[("q-x", "x", None), ("q-y", "y", None), ("q-z", "z", None)]);
        state_arcs(&paths, &repo, &same, &by(S1, 5)).unwrap();
        assert_eq!(ns(&record(&paths, &repo, &id)), ns(&r));
        let after: &[&str] = &["q-y"];
        let next = fence(&[
            ("q-x", "x", None),
            ("q-y", "y", None),
            ("q-w", "z", Some(after)),
        ]);
        state_arcs(&paths, &repo, &next, &by(S1, 6)).unwrap();
        let r = record(&paths, &repo, &id);
        assert_eq!(entry_named(&r, "q-w").waits, [3]);
        assert!(
            r.entry(3).unwrap().listed,
            "the matched entry is not taken off"
        );
    }

    #[test]
    fn remove_queued_keeps_an_identical_list_from_bringing_the_arc_back() {
        let (_t, repo, paths, id) = project();
        let list = fence(&[("q-x", "x", None), ("q-y", "y", None)]);
        state_arcs(&paths, &repo, &list, &by(S1, 2)).unwrap();
        let out = apply_cycle(
            &paths,
            &repo,
            &id,
            vec![Change::RemoveQueued {
                n: 2,
                evidence: ev(S1, Some(3)),
                why: None,
            }],
        );
        assert_eq!(
            out[0].outcome.clone().unwrap().what,
            "Took q-y off the queue"
        );
        let r = record(&paths, &repo, &id);
        assert!(r.entry(2).is_none());
        assert_eq!(
            r.taken_off,
            vec![TakenOff {
                arc_name: "q-y".into(),
                session: S1.into()
            }]
        );

        let stated = state_arcs(&paths, &repo, &list, &by(S1, 4)).unwrap();
        let r = record(&paths, &repo, &id);
        assert!(
            r.entries
                .iter()
                .all(|e| e.arc_name.as_deref() != Some("q-y")),
            "{:?}",
            r.entries
        );
        assert!(stated.arcs.iter().any(|a| a.name == "q-y"
            && a.outcome
                == crate::statement::ArcOutcome::Skipped {
                    reason: "taken off by the keeper".into()
                }));
        assert!(
            crate::statement::read_statement(&paths, &repo, S1)
                .unwrap()
                .held()
                .next()
                .is_none(),
            "not held"
        );
        state_arcs(&paths, &repo, &list, &by(S1, 5)).unwrap();
        assert!(
            record(&paths, &repo, &id)
                .entries
                .iter()
                .all(|e| e.arc_name.as_deref() != Some("q-y"))
        );

        // Another list is a fresh decision.
        let other = fence(&[("q-x", "x", None), ("q-y", "y", None), ("q-z", "z", None)]);
        state_arcs(&paths, &repo, &other, &by(S1, 6)).unwrap();
        let r = record(&paths, &repo, &id);
        assert!(
            r.entries
                .iter()
                .any(|e| e.arc_name.as_deref() == Some("q-y"))
        );
        assert!(r.taken_off.is_empty());
    }

    #[test]
    fn each_change_refuses_its_preconditions_and_writes_nothing() {
        let (_t, repo, paths, id) = matched_project();
        // An entry nobody stated, and a sketch that names its turns.
        add_entry(
            &paths,
            &repo,
            &id,
            NewEntry {
                brief: "briefs/z-brief.md".into(),
                from: vec!["A".into()],
                arc_name: Some("by-hand".into()),
                ..NewEntry::default()
            },
        )
        .unwrap();
        let sourced = record_free_sketch(
            &paths,
            &repo,
            &format!("# Sketch\n\nSeed.\n\nSource: session {S1}, turn 1\n"),
            None,
            &By::none(),
            Written::AtTheTime,
        )
        .unwrap()
        .id;
        assert_eq!(add_sketch(&paths, &repo, &id, &sourced, None).unwrap(), "B");
        let before = bytes(&paths, &repo, &id);
        let hand = entry_named(&record(&paths, &repo, &id), "by-hand").n;

        let ground = |letter: &str, text: &str, evidence: Vec<Evidence>| Change::GroundSketch {
            letter: letter.into(),
            text: text.into(),
            evidence,
            why: None,
        };
        let matched = |queued: u32, carried: u32| Change::MatchEntry {
            queued,
            carried,
            evidence: ev(S1, Some(1)),
            why: None,
        };
        let removed = |n: u32| Change::RemoveQueued {
            n,
            evidence: ev(S1, Some(1)),
            why: None,
        };
        let pinned = |p: &str, key: &str, evidence: Vec<Evidence>| Change::Pin {
            pinned: p.into(),
            key: key.into(),
            evidence,
            why: None,
        };
        let changes = vec![
            ground("Z", BODY, ev(S1, Some(1))),
            ground("B", BODY, ev(S1, Some(1))),
            ground("A", "# Sketch\n\nToo thin.\n", ev(S1, Some(1))),
            ground("A", BODY, ev(S1, None)),
            matched(9, 3),
            matched(3, 3),
            matched(2, 1),
            matched(1, 3),
            removed(3),
            removed(hand),
            removed(9),
            pinned("explode", "k", ev(S1, Some(1))),
            pinned("adopt", "  ", ev(S1, Some(1))),
            pinned("adopt", "k", Vec::new()),
            Change::Adopt {
                cycle: "00000009".into(),
                evidence: ev(S1, None),
                why: None,
            },
        ];
        let n = changes.len();
        let out = apply_cycle(&paths, &repo, &id, changes);
        assert_eq!(out.len(), n);
        for applied in &out {
            assert!(applied.outcome.is_err(), "{:?} applied", applied.change);
        }
        assert_eq!(bytes(&paths, &repo, &id), before, "nothing was written");
    }

    #[test]
    fn a_pin_refuses_its_change_on_its_key_alone() {
        let (_t, repo, paths, id) = project();
        state_arcs(
            &paths,
            &repo,
            &fence(&[("q-x", "x", None), ("q-y", "y", None), ("q-z", "z", None)]),
            &by(S1, 2),
        )
        .unwrap();
        let out = apply_cycle(
            &paths,
            &repo,
            &id,
            vec![
                Change::Pin {
                    pinned: "remove-queued".into(),
                    key: "q-y".into(),
                    evidence: ev(S1, Some(3)),
                    why: None,
                },
                Change::RemoveQueued {
                    n: 2,
                    evidence: ev(S1, Some(3)),
                    why: None,
                },
                Change::RemoveQueued {
                    n: 3,
                    evidence: ev(S1, Some(3)),
                    why: None,
                },
            ],
        );
        assert_eq!(
            out[0].outcome.clone().unwrap().what,
            "Will not remove-queued q-y again"
        );
        assert_eq!(out[1].outcome, Err("pinned".into()));
        assert!(out[2].outcome.is_ok(), "another key is not pinned");
        let r = record(&paths, &repo, &id);
        assert!(r.entry(2).is_some() && r.entry(3).is_none());
        assert_eq!(r.acts.len(), 2);
    }

    #[test]
    fn writers_at_once_lose_no_pin() {
        let (_t, repo, paths, id) = project();
        std::thread::scope(|scope| {
            for i in 0..8 {
                let (paths, repo, id) = (&paths, &repo, &id);
                scope.spawn(move || {
                    let out = apply_cycle(
                        paths,
                        repo,
                        id,
                        vec![Change::Pin {
                            pinned: "adopt".into(),
                            key: format!("arc-{i}"),
                            evidence: ev(S1, Some(1)),
                            why: None,
                        }],
                    );
                    assert!(out[0].outcome.is_ok());
                });
            }
        });
        let r = record(&paths, &repo, &id);
        assert_eq!(r.pins.len(), 8);
        assert_eq!(r.acts.len(), 8);
    }

    /// Open arc `arc` on brief `stem` from a sketch of its own, so the door
    /// starts it a cycle of one; the cycle's id.
    fn open_alone(paths: &Paths, repo: &Path, arc: &str, stem: &str, at: &str) -> String {
        let brief = format!("briefs/{stem}-brief.md");
        let sketch = record_free_sketch(
            paths,
            repo,
            &format!("# Sketch\n\nAlone.\n\nSource: brief {brief}\n"),
            None,
            &By::none(),
            Written::AtTheTime,
        )
        .unwrap()
        .id;
        log_append(paths, repo, &format!("{at}  {arc}  arc-start  {brief}"));
        let none = By::none();
        place_arc(
            paths,
            repo,
            PlaceArc {
                arc,
                brief: &brief,
                sketch: Some(&sketch),
                name: Some("Alone"),
                by: &none,
            },
        )
        .unwrap()
        .cycle
    }

    fn adopt_from(cycle: &str) -> Change {
        Change::Adopt {
            cycle: cycle.into(),
            evidence: ev(S1, Some(4)),
            why: None,
        }
    }

    fn closed(paths: &Paths, repo: &Path, id: &str) -> bool {
        let r = record(paths, repo, id);
        cycle_closed(&r, &entry_states(&arc_log_text(paths, repo), &r))
    }

    #[test]
    fn adopt_puts_a_running_or_joined_arc_where_it_landed() {
        for joined in [false, true] {
            let (_t, repo, paths, id) = project();
            let side = open_alone(&paths, &repo, "side", "z", "2026-11-02T00:00:00Z");
            if joined {
                join(&paths, &repo, "side", "2026-11-02T01:00:00Z");
            }
            let before = record(&paths, &repo, &side);
            let link = before.entries[0].arc.clone();
            let sketch = before.sketches[0].id.clone();

            let out = apply_cycle(&paths, &repo, &id, vec![adopt_from(&side)]);
            let act = out[0].outcome.clone().unwrap();
            assert_eq!(act.what, "Put z where it landed, on no list");
            assert_eq!(out[0].cycle, None);

            let r = record(&paths, &repo, &id);
            let e = entry_named(&r, "side");
            assert_eq!(e.n, 2);
            assert!(!e.listed);
            assert!(e.waits.is_empty());
            assert_eq!(e.arc, link, "the arc link moves as it was");
            assert_eq!(e.adopted_from.as_deref(), Some(side.as_str()));
            assert_eq!(e.from, ["B"]);
            assert_eq!(r.sketches[1].id, sketch);
            assert_eq!(r.next_n, 3);
            assert_eq!(r.acts, vec![act]);

            let s = record(&paths, &repo, &side);
            assert!(s.entries.is_empty() && s.sketches.is_empty());
            assert_eq!(s.moved_to.as_deref(), Some(id.as_str()));
            assert!(closed(&paths, &repo, &side));
            assert_eq!(
                find_by_brief(&paths, &repo, "briefs/z-brief.md").map(|f| f.id),
                Some(id.clone())
            );
            assert_eq!(
                find_by_sketch(&paths, &repo, &sketch).map(|f| f.id),
                Some(id.clone())
            );
            assert!(
                check_cycles(&paths).is_empty(),
                "{:?}",
                check_cycles(&paths)
            );
            assert!(unattached_arcs(&paths).is_empty());
        }
    }

    #[test]
    fn adopt_refuses_what_is_not_a_cycle_of_one_carried_entry() {
        let (_t, repo, paths, id) = project();
        // A cycle of two.
        let two = open_alone(&paths, &repo, "two", "z", "2026-11-02T00:00:00Z");
        add_entry(
            &paths,
            &repo,
            &two,
            NewEntry {
                brief: "briefs/y-brief.md".into(),
                from: vec!["A".into()],
                ..NewEntry::default()
            },
        )
        .unwrap();
        // A cycle of one entry no arc carries.
        let idle = create_cycle(&paths, &repo, "Idle", None).unwrap().id;
        let seed = record_free_sketch(
            &paths,
            &repo,
            "# Sketch\n\nIdle.\n",
            None,
            &By::none(),
            Written::AtTheTime,
        )
        .unwrap()
        .id;
        add_sketch(&paths, &repo, &idle, &seed, None).unwrap();
        add_entry(
            &paths,
            &repo,
            &idle,
            NewEntry {
                brief: "briefs/y-brief.md".into(),
                from: vec!["A".into()],
                ..NewEntry::default()
            },
        )
        .unwrap();
        // A cycle in another checkout.
        let elsewhere = repo.parent().unwrap().join("other");
        fs::create_dir_all(&elsewhere).unwrap();
        let far = create_cycle(&paths, &elsewhere, "Far", None).unwrap().id;
        // A pinned arc.
        fs::write(repo.join("briefs/w-brief.md"), "# w\n").unwrap();
        let pinned_one = open_alone(&paths, &repo, "pinned-one", "w", "2026-11-03T00:00:00Z");
        let pin_it = Change::Pin {
            pinned: "adopt".into(),
            key: "pinned-one".into(),
            evidence: ev(S1, Some(9)),
            why: None,
        };
        assert!(
            apply_cycle(&paths, &repo, &id, vec![pin_it])[0]
                .outcome
                .is_ok()
        );

        let watched = [&id, &two, &idle, &pinned_one];
        let before: Vec<Vec<u8>> = watched.iter().map(|c| bytes(&paths, &repo, c)).collect();
        let out = apply_cycle(
            &paths,
            &repo,
            &id,
            vec![
                adopt_from(&two),
                adopt_from(&far),
                adopt_from(&idle),
                adopt_from(&pinned_one),
                adopt_from(&id),
            ],
        );
        let reasons: Vec<String> = out.iter().map(|a| a.outcome.clone().unwrap_err()).collect();
        assert!(reasons[0].contains("has 2 entries"), "{}", reasons[0]);
        assert!(reasons[1].contains("no cycle"), "{}", reasons[1]);
        assert!(reasons[2].contains("not carried"), "{}", reasons[2]);
        assert_eq!(reasons[3], "pinned");
        assert!(reasons[4].contains("its own"), "{}", reasons[4]);
        let after: Vec<Vec<u8>> = watched.iter().map(|c| bytes(&paths, &repo, c)).collect();
        assert_eq!(before, after, "a refused adopt writes nothing");
    }

    #[test]
    fn adopt_back_restores_the_entry_and_clears_moved_to() {
        let (_t, repo, paths) = scratch();
        fs::create_dir_all(repo.join("briefs")).unwrap();
        fs::write(repo.join("briefs/z-brief.md"), "# z\n").unwrap();
        let home = open_alone(&paths, &repo, "side", "z", "2026-11-02T00:00:00Z");
        let run = create_cycle(&paths, &repo, "Run", None).unwrap().id;
        let link = record(&paths, &repo, &home).entries[0].arc.clone();

        assert!(
            apply_cycle(&paths, &repo, &run, vec![adopt_from(&home)])[0]
                .outcome
                .is_ok()
        );
        assert_eq!(
            record(&paths, &repo, &home).moved_to.as_deref(),
            Some(run.as_str())
        );
        assert!(
            apply_cycle(&paths, &repo, &home, vec![adopt_from(&run)])[0]
                .outcome
                .is_ok()
        );

        let h = record(&paths, &repo, &home);
        assert_eq!(h.moved_to, None);
        assert!(!closed(&paths, &repo, &home));
        let e = entry_named(&h, "side");
        assert_eq!(e.arc, link);
        assert_eq!(e.n, 2, "an adopted entry takes a new number");
        assert_eq!(e.adopted_from.as_deref(), Some(run.as_str()));
        assert_eq!(
            h.sketches.len(),
            1,
            "the sketch keeps its letter on its old home"
        );
        assert_eq!(e.from, ["A"]);
        let r = record(&paths, &repo, &run);
        assert!(r.entries.is_empty());
        assert_eq!(r.moved_to.as_deref(), Some(home.as_str()));
        assert!(check_cycles(&paths).is_empty());
    }

    #[test]
    fn adopts_in_opposite_directions_at_once_both_return() {
        let (_t, repo, paths) = scratch();
        fs::create_dir_all(repo.join("briefs")).unwrap();
        for stem in ["y", "z"] {
            fs::write(
                repo.join(format!("briefs/{stem}-brief.md")),
                format!("# {stem}\n"),
            )
            .unwrap();
        }
        let a = open_alone(&paths, &repo, "arc-a", "y", "2026-11-02T00:00:00Z");
        let b = open_alone(&paths, &repo, "arc-b", "z", "2026-11-02T00:00:01Z");
        let threads: Vec<_> = [(a.clone(), b.clone()), (b.clone(), a.clone())]
            .into_iter()
            .map(|(tend, from)| {
                let (paths, repo) = (paths.clone(), repo.clone());
                std::thread::spawn(move || {
                    apply(
                        &paths,
                        &repo,
                        &Subject::Cycle(tend),
                        vec![adopt_from(&from)],
                        &no_words,
                    )
                })
            })
            .collect();
        let applied: Vec<bool> = threads
            .into_iter()
            .map(|t| t.join().unwrap()[0].outcome.is_ok())
            .collect();
        assert_eq!(applied.iter().filter(|ok| **ok).count(), 1, "{applied:?}");
        assert!(check_cycles(&paths).is_empty());
        let carried: usize = [&a, &b]
            .iter()
            .map(|c| record(&paths, &repo, c).entries.len())
            .sum();
        assert_eq!(carried, 2, "each arc is on exactly one entry");
    }

    /// A scratch project whose session S1 stated a list of three arcs over
    /// briefs on no cycle, so the list is held.
    fn held_project() -> (TempDir, PathBuf, Paths) {
        let (t, repo, paths) = scratch();
        fs::create_dir_all(repo.join("briefs")).unwrap();
        for stem in ["p", "q", "r"] {
            fs::write(
                repo.join(format!("briefs/{stem}-brief.md")),
                format!("# {stem}\n"),
            )
            .unwrap();
        }
        let list = fence(&[("a-p", "p", None), ("a-q", "q", None), ("a-r", "r", None)]);
        state_arcs(&paths, &repo, &list, &by(S1, 5)).unwrap();
        assert_eq!(read_statement(&paths, &repo, S1).unwrap().held().count(), 3);
        assert!(cycles(&paths, &repo).is_empty());
        (t, repo, paths)
    }

    fn found(name: &str, text: &str) -> Change {
        Change::FoundCycle {
            session: S1.into(),
            name: name.into(),
            text: text.into(),
            evidence: vec![
                Evidence {
                    session: S1.into(),
                    turn: Some(2),
                },
                Evidence {
                    session: S1.into(),
                    turn: Some(4),
                },
            ],
            why: None,
        }
    }

    #[test]
    fn found_cycle_gives_a_held_list_a_sketch_and_a_cycle() {
        let (_t, repo, paths) = held_project();
        let out = apply(
            &paths,
            &repo,
            &Subject::Held(S1.into()),
            vec![found("Picture looks", BODY)],
            &no_words,
        );
        let act = out[0].outcome.clone().unwrap();
        let id = out[0].cycle.clone().unwrap();

        let all = cycles(&paths, &repo);
        assert_eq!(all.len(), 1);
        let r = &all[0];
        assert_eq!(r.id, id);
        assert_eq!(r.name, "Picture looks");
        assert_eq!(r.acts, vec![act]);
        assert_eq!(r.sketches.len(), 1);
        assert_eq!(r.sketches[0].letter, "A");
        let sketch = find_sketch(&paths, &r.sketches[0].id).remove(0).1;
        assert_eq!(sketch.written, Written::Afterwards);
        let turns: Vec<u32> = sketch.sources.unwrap().iter().map(|s| s.turn).collect();
        assert_eq!(turns, [2, 4]);

        let names: Vec<String> = r.entries.iter().map(|e| arc_name_of(e).unwrap()).collect();
        assert_eq!(names, ["a-p", "a-q", "a-r"]);
        assert!(r.entries.iter().all(|e| e.listed));
        assert!(r.entries[0].waits.is_empty());
        assert_eq!(r.entries[1].waits, [r.entries[0].n]);
        assert_eq!(r.entries[2].waits, [r.entries[1].n]);
        assert_eq!(r.entries[0].from, ["A"]);

        let stored = read_statement(&paths, &repo, S1).unwrap();
        assert!(
            stored
                .arcs
                .iter()
                .all(|a| a.cycle.as_deref() == Some(id.as_str()))
        );
        // The list holds nothing now, so a second found-cycle is refused.
        let again = apply(
            &paths,
            &repo,
            &Subject::Held(S1.into()),
            vec![found("Again", BODY)],
            &no_words,
        );
        assert!(
            again[0]
                .outcome
                .as_ref()
                .unwrap_err()
                .contains("holds no arc")
        );
        assert_eq!(cycles(&paths, &repo).len(), 1);
    }

    #[test]
    fn found_cycle_refused_leaves_no_cycle() {
        let (_t, repo, paths) = held_project();
        let out = apply(
            &paths,
            &repo,
            &Subject::Held(S1.into()),
            vec![
                found("Picture looks", "# Sketch\n\nToo short.\n"),
                found("  ", BODY),
                Change::FoundCycle {
                    session: S2.into(),
                    name: "Theirs".into(),
                    text: BODY.into(),
                    evidence: ev(S2, Some(1)),
                    why: None,
                },
                adopt_from("0000beef"),
            ],
            &no_words,
        );
        assert!(
            out.iter().all(|a| a.outcome.is_err() && a.cycle.is_none()),
            "{out:?}"
        );
        assert!(out[0].outcome.as_ref().unwrap_err().contains("shape"));
        assert!(cycles(&paths, &repo).is_empty());
        assert_eq!(read_statement(&paths, &repo, S1).unwrap().held().count(), 3);
    }

    fn same(session: &str) -> String {
        session.to_string()
    }

    fn keys(paths: &Paths, repo: &Path, subject: &Subject) -> Vec<String> {
        concerns(paths, repo, subject, &same)
            .into_iter()
            .map(|c| c.key)
            .collect()
    }

    fn cycle_keys(paths: &Paths, repo: &Path, id: &str) -> Vec<String> {
        keys(paths, repo, &Subject::Cycle(id.into()))
    }

    fn pin_of(change: &str, key: &str) -> Change {
        Change::Pin {
            pinned: change.into(),
            key: key.into(),
            evidence: ev(S1, Some(9)),
            why: None,
        }
    }

    /// Change cycle `id`'s record in place, as a test's way of reaching a
    /// state no verb writes.
    fn rewrite(paths: &Paths, repo: &Path, id: &str, change: impl FnOnce(&mut CycleRecord)) {
        let _held = hold_cycle(paths, repo, id).unwrap();
        let mut record = load(paths, repo, id).unwrap();
        change(&mut record);
        save(&mut record).unwrap();
    }

    #[test]
    fn an_ungrounded_sketch_is_a_concern_until_grounded_or_pinned() {
        let (_t, repo, paths, id) = project();
        let sketch = record(&paths, &repo, &id).sketches[0].id.clone();
        let key = format!("ungrounded-sketch:{sketch}");
        assert_eq!(cycle_keys(&paths, &repo, &id), [key]);
        let grounded = Change::GroundSketch {
            letter: "A".into(),
            text: BODY.into(),
            evidence: ev(S1, Some(3)),
            why: None,
        };
        assert!(
            apply_cycle(&paths, &repo, &id, vec![grounded])[0]
                .outcome
                .is_ok()
        );
        assert!(cycle_keys(&paths, &repo, &id).is_empty());

        let (_t, repo, paths, id) = project();
        assert!(
            apply_cycle(&paths, &repo, &id, vec![pin_of("ground-sketch", "A")])[0]
                .outcome
                .is_ok()
        );
        assert!(cycle_keys(&paths, &repo, &id).is_empty());
    }

    #[test]
    fn a_held_list_is_a_concern_until_it_has_a_cycle() {
        let (_t, repo, paths) = held_project();
        let held = Subject::Held(S1.into());
        assert_eq!(keys(&paths, &repo, &held), [format!("held-list:{S1}:5")]);
        assert!(
            apply(
                &paths,
                &repo,
                &held,
                vec![found("Picture looks", BODY)],
                &no_words
            )[0]
            .outcome
            .is_ok()
        );
        assert!(keys(&paths, &repo, &held).is_empty());
        assert!(keys(&paths, &repo, &Subject::Held(S2.into())).is_empty());
    }

    /// The project with S1's list naming q-x and S2's naming r-x and r-y.
    fn two_list_project() -> (TempDir, PathBuf, Paths, String) {
        let (t, repo, paths, id) = project();
        state_arcs(&paths, &repo, &fence(&[("q-x", "x", None)]), &by(S1, 2)).unwrap();
        state_arcs(
            &paths,
            &repo,
            &fence(&[("r-x", "x", None), ("r-y", "y", None)]),
            &by(S2, 3),
        )
        .unwrap();
        (t, repo, paths, id)
    }

    #[test]
    fn two_lists_are_a_concern_until_one_session_is_left() {
        let two = |paths: &Paths, repo: &Path, id: &str| -> Vec<String> {
            cycle_keys(paths, repo, id)
                .into_iter()
                .filter(|k| k.starts_with("two-lists"))
                .collect()
        };
        let (_t, repo, paths, id) = two_list_project();
        let key = format!("two-lists:{S1}@2,{S2}@3");
        assert_eq!(two(&paths, &repo, &id), [key]);
        // Pinning S2's entries keeps them, and takes them out of contention.
        let pins = vec![
            pin_of("remove-queued", "r-x"),
            pin_of("remove-queued", "r-y"),
        ];
        assert!(
            apply_cycle(&paths, &repo, &id, pins)
                .iter()
                .all(|a| a.outcome.is_ok())
        );
        assert!(two(&paths, &repo, &id).is_empty());

        let (_t, repo, paths, id) = two_list_project();
        let r = record(&paths, &repo, &id);
        let off: Vec<Change> = ["r-x", "r-y"]
            .iter()
            .map(|name| Change::RemoveQueued {
                n: entry_named(&r, name).n,
                evidence: ev(S1, Some(4)),
                why: None,
            })
            .collect();
        assert!(
            apply_cycle(&paths, &repo, &id, off)
                .iter()
                .all(|a| a.outcome.is_ok())
        );
        assert!(two(&paths, &repo, &id).is_empty());
    }

    #[test]
    fn two_segments_of_one_session_are_one_list() {
        let (_t, repo, paths, id) = two_list_project();
        let canon = |s: &str| {
            if s == S2 {
                S1.to_string()
            } else {
                s.to_string()
            }
        };
        let all = concerns(&paths, &repo, &Subject::Cycle(id), &canon);
        assert!(!all.iter().any(|c| c.kind == "two-lists"), "{all:?}");
    }

    #[test]
    fn a_name_mismatch_is_a_concern_until_matched_or_pinned() {
        let (_t, repo, paths, id) = matched_project();
        assert!(cycle_keys(&paths, &repo, &id).contains(&"name-mismatch:real-y".to_string()));
        let r = record(&paths, &repo, &id);
        let matched = Change::MatchEntry {
            queued: entry_named(&r, "q-y").n,
            carried: entry_named(&r, "real-y").n,
            evidence: ev(S1, Some(4)),
            why: None,
        };
        assert!(
            apply_cycle(&paths, &repo, &id, vec![matched])[0]
                .outcome
                .is_ok()
        );
        assert!(
            !cycle_keys(&paths, &repo, &id)
                .iter()
                .any(|k| k.starts_with("name-mismatch"))
        );

        let (_t, repo, paths, id) = matched_project();
        assert!(
            apply_cycle(&paths, &repo, &id, vec![pin_of("match-entry", "real-y")])[0]
                .outcome
                .is_ok()
        );
        assert!(
            !cycle_keys(&paths, &repo, &id)
                .iter()
                .any(|k| k.starts_with("name-mismatch"))
        );
    }

    /// The project with two listed entries, q-x and q-y, and arc `side`
    /// alone on a cycle of its own, started at `at`.
    fn elsewhere_project(at: &str) -> (TempDir, PathBuf, Paths, String, String) {
        let (t, repo, paths, id) = project();
        state_arcs(
            &paths,
            &repo,
            &fence(&[("q-x", "x", None), ("q-y", "y", None)]),
            &by(S1, 2),
        )
        .unwrap();
        let side = open_alone(&paths, &repo, "side", "z", at);
        (t, repo, paths, id, side)
    }

    const LATER: &str = "2099-01-01T00:00:00Z";

    #[test]
    fn unlisted_work_elsewhere_is_a_concern_until_adopted_or_pinned() {
        let (_t, repo, paths, id, side) = elsewhere_project(LATER);
        let key = format!("unlisted-elsewhere:side@{LATER}");
        assert!(
            cycle_keys(&paths, &repo, &id).contains(&key),
            "{:?}",
            cycle_keys(&paths, &repo, &id)
        );
        assert!(
            !cycle_keys(&paths, &repo, &side)
                .iter()
                .any(|k| k.starts_with("unlisted")),
            "a cycle of one asks nothing"
        );
        assert!(
            apply_cycle(&paths, &repo, &id, vec![adopt_from(&side)])[0]
                .outcome
                .is_ok()
        );
        assert!(!cycle_keys(&paths, &repo, &id).contains(&key));

        let (_t, repo, paths, id, _side) = elsewhere_project(LATER);
        assert!(
            apply_cycle(&paths, &repo, &id, vec![pin_of("adopt", "side")])[0]
                .outcome
                .is_ok()
        );
        assert!(!cycle_keys(&paths, &repo, &id).contains(&key));
    }

    #[test]
    fn unlisted_elsewhere_leaves_out_earlier_moved_and_stated_work() {
        let unlisted = |paths: &Paths, repo: &Path, id: &str| {
            cycle_keys(paths, repo, id)
                .iter()
                .any(|k| k.starts_with("unlisted-elsewhere"))
        };
        // Started before the run's first listed entry was added.
        let (_t, repo, paths, id, _side) = elsewhere_project("2000-01-01T00:00:00Z");
        assert!(!unlisted(&paths, &repo, &id));

        // Its work already moved to another cycle.
        let (_t, repo, paths, id, side) = elsewhere_project(LATER);
        rewrite(&paths, &repo, &side, |r| {
            r.moved_to = Some("0000beef".into())
        });
        assert!(!unlisted(&paths, &repo, &id));

        // A session stated its entry.
        let (_t, repo, paths, id, side) = elsewhere_project(LATER);
        rewrite(&paths, &repo, &side, |r| {
            r.entries[0].stated_by = Some(crate::cycle::StatedBy {
                session: S2.into(),
                turn: Some(1),
                added: true,
            });
        });
        assert!(!unlisted(&paths, &repo, &id));
    }

    /// Give brief `stem` one version, at `at`.
    fn version(paths: &Paths, repo: &Path, stem: &str, at: &str) {
        let id = crate::brief::resolve(paths, repo, &format!("briefs/{stem}-brief.md"))
            .unwrap()
            .id;
        let (_, mut brief) = crate::brief::find_brief(paths, &id).remove(0);
        brief.versions.push(crate::brief::BriefVersion {
            sha: format!("{:040}", brief.versions.len() + 1),
            at: at.into(),
        });
        let json = serde_json::to_string_pretty(&brief).unwrap();
        fs::write(brief.dir.join(crate::brief::BRIEF_JSON), json + "\n").unwrap();
    }

    /// The project with q-x joined as listed, q-y ahead on brief y, and an
    /// unlisted arc on brief y that joins at `joined`.
    fn stale_project(brief_at: &str, joined: &str) -> (TempDir, PathBuf, Paths, String) {
        let (t, repo, paths, id) = project();
        state_arcs(
            &paths,
            &repo,
            &fence(&[("q-x", "x", None), ("q-y", "y", None)]),
            &by(S1, 2),
        )
        .unwrap();
        open(&paths, &repo, "q-x", "x", "2026-11-01T00:00:00Z");
        join(&paths, &repo, "q-x", "2026-11-02T00:00:00Z");
        assert!(
            !tend_stale(&paths, &repo, &id).unwrap(),
            "listed work landing is not stale"
        );
        assert_eq!(record(&paths, &repo, &id).stale, None);
        version(&paths, &repo, "y", brief_at);
        open(&paths, &repo, "side-y", "y", "2026-11-04T00:00:00Z");
        join(&paths, &repo, "side-y", joined);
        (t, repo, paths, id)
    }

    #[test]
    fn unlisted_work_landing_after_a_brief_ahead_marks_it_stale() {
        let (_t, repo, paths, id) = stale_project("2026-11-03T00:00:00Z", "2026-11-05T00:00:00Z");
        assert!(tend_stale(&paths, &repo, &id).unwrap());
        let r = record(&paths, &repo, &id);
        let side = entry_named(&r, "side-y");
        let y = crate::brief::resolve(&paths, &repo, "briefs/y-brief.md")
            .unwrap()
            .id;
        let note = r.stale.clone().unwrap();
        assert_eq!((note.landed, note.briefs), (vec![side.n], vec![y]));
        assert_eq!(r.acts.len(), 1);
        assert_eq!(r.acts[0].kind, STALE);
        assert!(r.acts[0].what.contains("side-y"), "{}", r.acts[0].what);

        let before = bytes(&paths, &repo, &id);
        assert!(!tend_stale(&paths, &repo, &id).unwrap(), "nothing new");
        assert_eq!(bytes(&paths, &repo, &id), before);

        version(&paths, &repo, "y", "2026-11-06T00:00:00Z");
        assert!(tend_stale(&paths, &repo, &id).unwrap());
        let r = record(&paths, &repo, &id);
        assert_eq!(r.stale, None, "a revised brief clears the note");
        assert_eq!(r.acts.len(), 1, "a clearing logs no act");
    }

    #[test]
    fn a_stale_pin_leaves_the_arc_out() {
        let (_t, repo, paths, id) = stale_project("2026-11-03T00:00:00Z", "2026-11-05T00:00:00Z");
        assert!(tend_stale(&paths, &repo, &id).unwrap());
        let out = apply_cycle(
            &paths,
            &repo,
            &id,
            vec![Change::Pin {
                pinned: STALE.into(),
                key: "side-y".into(),
                evidence: ev(S1, Some(9)),
                why: None,
            }],
        );
        assert!(out[0].outcome.is_ok());
        assert!(tend_stale(&paths, &repo, &id).unwrap());
        assert_eq!(record(&paths, &repo, &id).stale, None);
    }

    #[test]
    fn a_join_in_the_same_second_as_a_brief_version_is_compared_as_an_instant() {
        // As strings the join reads earlier: `.` sorts before `Z`.
        let (_t, repo, paths, id) =
            stale_project("2026-11-05T00:00:00Z", "2026-11-05T00:00:00.500Z");
        assert!(tend_stale(&paths, &repo, &id).unwrap());
        assert!(record(&paths, &repo, &id).stale.is_some());
    }

    #[test]
    fn a_join_before_the_brief_last_changed_is_not_stale() {
        let (_t, repo, paths, id) = stale_project("2026-11-06T00:00:00Z", "2026-11-05T00:00:00Z");
        assert!(!tend_stale(&paths, &repo, &id).unwrap());
        assert_eq!(record(&paths, &repo, &id).stale, None);
    }

    #[test]
    fn a_change_envelope_reads_by_its_change_name() {
        let change: Change = serde_json::from_str(
            r#"{"change": "match-entry", "queued": 7, "carried": 12, "evidence": [{"session": "s", "turn": 15}], "extra": 1}"#,
        )
        .unwrap();
        assert_eq!(change.kind(), "match-entry");
        assert_eq!(change.evidence(), ev("s", Some(15)).as_slice());
        assert!(serde_json::from_str::<Change>(r#"{"change": "rewrite-brief"}"#).is_err());
    }
}
