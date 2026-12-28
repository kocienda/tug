//! The changes the keeper may name, and [`apply`], which carries one out on
//! a cycle in the same write as the act that logs it.

use super::*;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;
use tugcore::instance::Paths;
use tugtool_core::session::now_iso8601;

use crate::cycle::{
    CycleArc, CycleEntry, CycleRecord, PROPOSED_BY_KEEPER, QueueArc, add_sketch, arc_log_text,
    create_cycle, cycles, entry_states, hold_cycle, is_carried, load, log_lineage, mint_sketch,
    next_number, one_sentence, propose_held, queue_arc, remove_entry, save, wait_loop,
};
use crate::error::ArcError;
use crate::excerpt::{PickSubject, carry_picks};
use crate::log::validate_arc_name;
use crate::record_lock::Held;
use crate::sketch::{SketchSource, Words, brief_sourced, record_grounded, shape_problems};
use crate::statement::{ground_statement, read_statement, stated_by};
use crate::work_log::{By, WorkKind};

/// The names of the changes the keeper may ask for.
pub const CHANGE_KINDS: [&str; 8] = [
    "ground-sketch",
    "found-cycle",
    "adopt",
    "match-entry",
    "remove-queued",
    "propose",
    "pin",
    "unpin",
];

/// The kind a pin of the stale note, and the stale note's own act, is
/// written under.
pub const STALE: &str = "stale";

/// The session an `ASKED` note is cited by when it carries no public
/// session of its own: a note typed in a terminal, or from a private
/// session. The turn is the note's place in the list, from 1. Rust writes
/// the citation into the model's input, so a pin may rest on it.
pub const KEEP_EVIDENCE: &str = "cycle-keep";

/// The longest key a pin may hold: an arc's name or a sketch's letter.
pub(super) const PIN_KEY_LIMIT: usize = 64;

/// The most characters of sketch text the keeper may write.
pub const SKETCH_TEXT_LIMIT: usize = 4000;

/// The most characters of a cycle's name the keeper may give it.
pub const CYCLE_NAME_LIMIT: usize = 80;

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
    /// Propose that a sketch following another is a want of its own. It asks
    /// the user and moves nothing: only the user's confirmation, made from a
    /// cycle surface, stops the sketch following.
    Propose {
        letter: String,
        /// Why, in one sentence.
        reason: String,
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
    /// Take back a pin, when the user says the change may be made again.
    Unpin {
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
            Change::Propose { .. } => "propose",
            Change::Pin { .. } => "pin",
            Change::Unpin { .. } => "unpin",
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
            | Change::Propose { evidence, .. }
            | Change::Pin { evidence, .. }
            | Change::Unpin { evidence, .. } => evidence,
        }
    }

    /// The model's reason as an act keeps it: one whole sentence, or none
    /// when it gave none. One that runs past a line or past
    /// [`crate::cycle::REASON_LIMIT`] is an error, since a reason is refused
    /// and never cut. A proposal that gives no other is acted on for the
    /// reason it proposes.
    pub fn why(&self) -> Result<Option<String>, String> {
        let why = match self {
            Change::GroundSketch { why, .. }
            | Change::FoundCycle { why, .. }
            | Change::Adopt { why, .. }
            | Change::MatchEntry { why, .. }
            | Change::RemoveQueued { why, .. }
            | Change::Pin { why, .. }
            | Change::Unpin { why, .. } => why.as_deref(),
            Change::Propose { why, reason, .. } => why.as_deref().or(Some(reason.as_str())),
        };
        match why.map(str::trim).filter(|why| !why.is_empty()) {
            None => Ok(None),
            Some(why) => one_sentence("a change", why).map(Some).map_err(refusal),
        }
    }
}

/// The words of a refusal, without the error's own framing.
fn refusal(e: ArcError) -> String {
    match e {
        ArcError::Refused(why) => why,
        e => e.to_string(),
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
    // The sketch versions applied changes write, after the cycle is saved.
    let mut writes: Vec<(usize, Grounding)> = Vec::new();
    // The letters applied proposals named, logged once the cycle is saved.
    let mut proposed: Vec<String> = Vec::new();
    for change in changes {
        let outcome =
            on.apply_one(&record, &change, &emptied)
                .map(|(next, mut act, source, grounding)| {
                    // A change that added work to a shelved cycle unshelved
                    // it in the same write, and its act says both.
                    if record.shelved.is_some() && next.shelved.is_none() {
                        act.what = format!("{}, and took the cycle off the shelf", act.what);
                    }
                    record = next;
                    record.acts.push(act.clone());
                    if let Some(source) = source {
                        emptied.insert(source.id.clone(), source);
                    }
                    if let Some(grounding) = grounding {
                        writes.push((out.len(), grounding));
                    }
                    if let Change::Propose { letter, .. } = &change {
                        proposed.push(lettered(letter));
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
        for letter in &proposed {
            let kind = WorkKind::SketchProposed;
            log_lineage(paths, repo, &record, letter, kind, &By::none());
        }
        for (other, mut source) in emptied {
            // Read before it is emptied, for which entry and sketches moved.
            if let Ok(was) = load(paths, repo, &other) {
                if let Err(e) = carry_picks(paths, repo, &other, &id, &moved_onto(&record, &was)) {
                    eprintln!("could not carry the turns kept on cycle {other}: {e}");
                }
            }
            if let Err(e) = save(&mut source) {
                eprintln!("could not take the adopted entry off cycle {other}: {e}");
            }
        }
        // A sketch's version is written after the cycle that logs it, so a
        // failed save leaves no version the cycle never claimed. A version
        // that then fails to write refuses its change, and its concern stays
        // open for the next run.
        for (at, g) in writes {
            if let Err(e) =
                record_grounded(paths, repo, Some(&g.id), &g.text, g.sources, &By::none())
            {
                out[at].outcome = Err(format!("could not write the sketch: {e}"));
            }
        }
    }
    drop(locks);
    out
}

/// What of `was`, a cycle whose one entry `record` adopted, turns are kept
/// for, each with what it is on `record`.
fn moved_onto(record: &CycleRecord, was: &CycleRecord) -> Vec<(PickSubject, PickSubject)> {
    let adopted = |e: &&CycleEntry| e.adopted_from.as_ref() == Some(&was.id);
    let entry = was
        .entries
        .first()
        .zip(record.entries.iter().rfind(adopted));
    let entry = entry.map(|(old, new)| {
        (
            PickSubject::Entry { n: old.n },
            PickSubject::Entry { n: new.n },
        )
    });
    let sketches = was.sketches.iter().map(|s| {
        let on = PickSubject::Sketch { id: s.id.clone() };
        (on.clone(), on)
    });
    entry.into_iter().chain(sketches).collect()
}

/// A sketch version a `ground-sketch` writes once its cycle is saved.
struct Grounding {
    id: String,
    text: String,
    sources: Vec<SketchSource>,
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
    /// it logs, the cycle an adopt emptied and the sketch version a
    /// ground-sketch writes; or why it was refused.
    /// `emptied` holds the cycles earlier adopts of this run emptied.
    fn apply_one(
        &self,
        record: &CycleRecord,
        change: &Change,
        emptied: &BTreeMap<String, CycleRecord>,
    ) -> Result<
        (
            CycleRecord,
            KeeperAct,
            Option<CycleRecord>,
            Option<Grounding>,
        ),
        String,
    > {
        let why = change.why()?;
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
        let mut grounding = None;
        let what = match change {
            Change::GroundSketch {
                letter,
                text,
                evidence,
                ..
            } => {
                let (what, g) = self.ground_sketch(record, letter, text, evidence)?;
                grounding = Some(g);
                what
            }
            Change::MatchEntry {
                queued, carried, ..
            } => match_entry(&mut next, self.log, *queued, *carried)?,
            Change::RemoveQueued { n, .. } => remove_queued(&mut next, self.log, *n)?,
            Change::Propose { letter, reason, .. } => {
                let letter = lettered(letter);
                let by = Some(PROPOSED_BY_KEEPER);
                match propose_held(&mut next, &letter, reason, by) {
                    Ok(true) => format!("Proposed sketch {letter} as a want of its own"),
                    Ok(false) => {
                        return Err(format!(
                            "sketch {letter} already has that proposal waiting on the user"
                        ));
                    }
                    Err(e) => return Err(refusal(e)),
                }
            }
            Change::Pin {
                pinned,
                key,
                evidence,
                ..
            } => pin(&mut next, pinned, key, evidence, self.words)?,
            Change::Unpin {
                pinned,
                key,
                evidence,
                ..
            } => unpin(&mut next, pinned, key, evidence)?,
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
        let subject = match change {
            Change::GroundSketch { letter, .. } => ActSubject::Sketch {
                letter: letter.clone(),
            },
            Change::Propose { letter, .. } => ActSubject::Sketch {
                letter: lettered(letter),
            },
            Change::MatchEntry { carried, .. } => ActSubject::Entry { n: *carried },
            Change::RemoveQueued { n, .. } => ActSubject::Entry { n: *n },
            // The adopted entry is the one the change just put last.
            Change::Adopt { .. } => next
                .entries
                .last()
                .map_or(ActSubject::Cycle, |e| ActSubject::Entry { n: e.n }),
            Change::Pin { key, .. } | Change::Unpin { key, .. } => {
                subject_of_key(&next, key.trim())
            }
            Change::FoundCycle { .. } => ActSubject::Cycle,
        };
        let act = KeeperAct {
            extra: crate::record_version::Extra::new(),
            id: Some(act_id()),
            subject: Some(subject),
            at: now_iso8601(),
            kind: change.kind().to_string(),
            what,
            why,
            evidence: change.evidence().to_vec(),
        };
        Ok((next, act, source, grounding))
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
        let entry = adopt_candidate(self.log, target, &source)?.clone();
        if let Some(s) = source
            .sketches
            .iter()
            .find(|s| s.dropped.is_none() && !entry.from.contains(&s.letter))
        {
            return Err(format!(
                "cycle {from} has sketch {} its entry does not come from, which adopting would leave on no cycle",
                s.letter
            ));
        }
        let mut letters = Vec::new();
        for letter in &entry.from {
            let Some(s) = source.sketches.iter().find(|s| &s.letter == letter) else {
                continue;
            };
            let mapped = match target.sketches.iter().find(|t| t.id == s.id) {
                Some(t) => t.letter.clone(),
                None => {
                    // An adopted sketch joins the target as every later
                    // sketch does: following, by the writer's rule.
                    mint_sketch(
                        target,
                        &s.id,
                        s.brief.clone(),
                        s.brief_id.clone(),
                        s.added.clone(),
                        None,
                    )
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
        // Nor one set aside: an entry added is work.
        target.shelved = None;
        remove_entry(&mut source, entry.n);
        source.sketches.clear();
        source.moved_to = Some(target.id.clone());
        let title = fs::read_to_string(entry.brief_file(self.repo))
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
    ) -> Result<(String, Grounding), String> {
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
        sketch_text_problems(text)?;
        let sources = sources_of(evidence, self.words);
        if sources.is_empty() {
            return Err("a sketch needs at least one turn it came from".into());
        }
        Ok((
            format!("Wrote sketch {letter} from the turns that settled it"),
            Grounding {
                id: on.id.clone(),
                text: text.to_string(),
                sources,
            },
        ))
    }
}

/// Why `text` may not be written as a sketch: past [`SKETCH_TEXT_LIMIT`], or
/// not in the sketch's shape.
fn sketch_text_problems(text: &str) -> Result<(), String> {
    if text.chars().count() > SKETCH_TEXT_LIMIT {
        return Err(format!(
            "a sketch is at most {SKETCH_TEXT_LIMIT} characters"
        ));
    }
    let problems = shape_problems(text);
    if !problems.is_empty() {
        return Err(format!(
            "the sketch is not in its shape: {}",
            problems.join("; ")
        ));
    }
    Ok(())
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
                    // The reason is checked before the cycle is made, so a
                    // refusal leaves none behind.
                    match change.why().and_then(|why| {
                        found_cycle(paths, repo, session, name, text, evidence, words)
                            .map(|id| (id, why))
                    }) {
                        Ok((id, why)) => match log_act(paths, repo, &id, &change, FOUNDED, why) {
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
    if name.chars().count() > CYCLE_NAME_LIMIT {
        return Err(format!(
            "a cycle's name is at most {CYCLE_NAME_LIMIT} characters"
        ));
    }
    sketch_text_problems(text)?;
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

    // The cycle is written before the sketch, so a sketch never stands for a
    // cycle that was not made.
    let cycle = create_cycle(paths, repo, name, None).map_err(|e| e.to_string())?;
    // A cycle this call just made, and that holds nothing, is taken back
    // when what follows is refused.
    let undo = |e: ArcError| {
        if let Err(gone) = fs::remove_dir_all(&cycle.dir) {
            eprintln!("could not take back the cycle {}: {gone}", cycle.id);
        }
        e.to_string()
    };
    let sketch = record_grounded(paths, repo, None, text, sources, &By::none()).map_err(undo)?;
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

/// Push the act of `change` on cycle `id`, with `what` as its sentence and
/// `why` as its reason. The act is the cycle's own.
fn log_act(
    paths: &Paths,
    repo: &Path,
    id: &str,
    change: &Change,
    what: &str,
    why: Option<String>,
) -> Result<KeeperAct, String> {
    let _held = hold_cycle(paths, repo, id).map_err(|e| e.to_string())?;
    let mut record = load(paths, repo, id).map_err(|e| e.to_string())?;
    let act = KeeperAct {
        extra: crate::record_version::Extra::new(),
        id: Some(act_id()),
        subject: Some(ActSubject::Cycle),
        at: now_iso8601(),
        kind: change.kind().to_string(),
        what: what.to_string(),
        why,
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
        Change::Adopt { .. }
        | Change::Propose { .. }
        | Change::FoundCycle { .. }
        | Change::Pin { .. }
        | Change::Unpin { .. } => None,
    }
}

/// A sketch's letter as the record spells it.
pub(super) fn lettered(letter: &str) -> String {
    letter.trim().to_ascii_uppercase()
}

/// The arc name an entry is known by: its link's, else the name it was
/// queued under.
pub(super) fn arc_name_of(e: &CycleEntry) -> Option<String> {
    e.arc
        .as_ref()
        .map(|l| l.name.clone())
        .or_else(|| e.arc_name.clone())
}

/// What an entry is called in a sentence: its label, else its arc's name,
/// else its number.
pub(super) fn called(e: &CycleEntry) -> String {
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
/// list, its label, its statement and its waits, keeping any wait of its own
/// on a spike or a checklist; every wait on the queued entry moves to it; it
/// remembers the name the list used; and the queued entry goes. The carried
/// entry's link is not touched.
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
    let work: BTreeSet<u32> = record
        .entries
        .iter()
        .filter(|e| e.work.is_some())
        .map(|e| e.n)
        .collect();
    record.entries.retain(|e| e.n != queued);
    record.next_n = record.next_n.max(queued + 1);
    for e in &mut record.entries {
        if e.n == carried {
            e.listed = true;
            e.label = q.label.clone();
            e.stated_by = q.stated_by.clone();
            let own = std::mem::take(&mut e.waits);
            e.waits = q.waits.iter().copied().filter(|&w| w != carried).collect();
            for w in own {
                if work.contains(&w) && !e.waits.contains(&w) {
                    e.waits.push(w);
                }
            }
            for w in &q.waits_on {
                if !e.waits_on.contains(w) {
                    e.waits_on.push(w.clone());
                }
            }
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
///
/// Only where two sessions' lists contend: some other unopened listed entry
/// of the cycle was stated by a session other than this entry's. A cycle
/// stated by one list is that list's to change.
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
    let contended = unopened_listed(log, record).iter().any(|other| {
        other.n != n
            && other
                .stated_by
                .as_ref()
                .is_some_and(|s| s.session != stated.session)
    });
    if !contended {
        return Err(format!(
            "entry {n} is on a cycle only one session's list stated"
        ));
    }
    remove_entry(record, n);
    record.taken_off.push(TakenOff {
        extra: crate::record_version::Extra::new(),
        arc_name,
        session: stated.session.clone(),
        brief_id: Some(e.brief_id.clone()),
    });
    Ok(format!("Took {} off the queue", called(&e)))
}

/// Pin `pinned` on `key`: the keeper refuses that change on that key from now.
///
/// The kind must be one a pin can hold, the key an arc or a sketch letter on
/// the record and no longer than [`PIN_KEY_LIMIT`], and the evidence a turn:
/// the turn the user said it in, or the `ASKED` note that said it.
/// `words` reads what the user said in that turn, which the pin keeps.
fn pin(
    record: &mut CycleRecord,
    pinned_kind: &str,
    key: &str,
    evidence: &[Evidence],
    words: &Words,
) -> Result<String, String> {
    let (key, evidence) = pin_terms(record, pinned_kind, key, evidence)?;
    if pinned(record, pinned_kind, key) {
        return Err(format!("{pinned_kind} {key} is already pinned"));
    }
    // A note with no session of its own has no turn to read.
    let said = evidence
        .turn
        .filter(|_| evidence.session != KEEP_EVIDENCE)
        .and_then(|turn| words(&evidence.session, turn));
    record.pins.push(KeeperPin {
        extra: crate::record_version::Extra::new(),
        at: now_iso8601(),
        change: pinned_kind.to_string(),
        key: key.to_string(),
        evidence: evidence.clone(),
        words: said,
    });
    Ok(format!("Will not {pinned_kind} {key} again"))
}

/// Take back the pin of `pinned` on `key`, under the same terms a pin is
/// made on.
fn unpin(
    record: &mut CycleRecord,
    pinned_kind: &str,
    key: &str,
    evidence: &[Evidence],
) -> Result<String, String> {
    let (key, _) = pin_terms(record, pinned_kind, key, evidence)?;
    let before = record.pins.len();
    record
        .pins
        .retain(|p| !(p.change == pinned_kind && p.key == key));
    if record.pins.len() == before {
        return Err(format!("{pinned_kind} {key} is not pinned"));
    }
    Ok(format!("May {pinned_kind} {key} again"))
}

/// The key and the evidence a pin or an unpin rests on, or why it is refused.
fn pin_terms<'a>(
    record: &CycleRecord,
    pinned_kind: &str,
    key: &'a str,
    evidence: &'a [Evidence],
) -> Result<(&'a str, &'a Evidence), String> {
    let pinnable = [
        "ground-sketch",
        "adopt",
        "match-entry",
        "remove-queued",
        STALE,
    ];
    if !pinnable.contains(&pinned_kind) {
        return Err(format!("{pinned_kind} is not a change that can be pinned"));
    }
    let key = key.trim();
    if key.is_empty() {
        return Err("a pin needs the key it holds".into());
    }
    if key.chars().count() > PIN_KEY_LIMIT {
        return Err(format!("a pin's key is at most {PIN_KEY_LIMIT} characters"));
    }
    // An adopt's arc lives on another cycle until it is adopted, so its key
    // need only be an arc's name; every other key names something here.
    let on_record = if pinned_kind == "adopt" {
        validate_arc_name(key).is_ok()
    } else {
        record.sketches.iter().any(|s| s.letter == key)
            || record.entries.iter().any(|e| {
                arc_name_of(e).as_deref() == Some(key) || e.listed_as.as_deref() == Some(key)
            })
    };
    if !on_record {
        return Err(format!(
            "{key} names no arc and no sketch of cycle {}",
            record.id
        ));
    }
    let Some(evidence) = evidence.iter().find(|e| e.turn.is_some()) else {
        return Err("a pin needs the turn the user said it in".into());
    };
    Ok((key, evidence))
}
