//! The keeper's third job: which turns of a conversation stand for it.
//!
//! An opened entry or sketch shows a few turns of the conversation behind it
//! ([`crate::work_conversation`]), and this is where a model chooses them. It
//! is one ask for one entry or sketch, and it answers with sessions and turn
//! numbers and a reason for each. **It writes no word a reader sees**: Rust
//! checks each turn against the ones this ask put before it and copies the
//! words from the history itself ([`tugarc_core::excerpt::keep_pick`]).
//!
//! **What is settled here is settled apart from the concerns.** A subject is
//! asked about when it has no current pick, which its own file says, so a
//! cycle whose every concern is settled can still be picked from, and one
//! whose concerns fail to run is picked from all the same.
//!
//! **A conversation too long for one ask is shown in part, and says so.** The
//! turns the records name go in first, then those nearest its two ends, and a
//! line stands where the rest are. A turn that was not shown cannot be chosen.

use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use parking_lot::Mutex;
use serde::Deserialize;
use serde_json::Value;
use tracing::{info, warn};
use tugarc_core::cycle::{CycleRecord, cycles, view_cycle};
use tugarc_core::excerpt::{
    Choice, Half, HeardTurn, MadeFrom, NotKept, PickSubject, Reason, ShownItem, TurnAddress,
    keep_pick, made_from, pick_subjects, read_excerpts, shown_items, stamp_nothing,
};
use tugarc_core::keeper::{Subject, keeps_of};
use tugarc_core::log::ArcLogIndex;
use tugarc_core::sketch::{latest_text, want_of};
use tugarc_core::waits::CycleViews;
use tugarc_core::work_log::{WorkKind, WorkLine, WorkObject};
use tugcore::instance::Paths;

use super::{KeeperPipeline, brief_title};
use crate::session_ledger::SessionStanding;
use crate::work_conversation::{self, Offer};

/// The job's name on the keeper's pool.
pub const EXCERPT_JOB: &str = "keeper-excerpt";

/// The most characters of conversation one ask holds.
const ASK_CHARS: usize = 60_000;
/// The most characters of one turn's user and of its answer.
const SAID_CHARS: usize = 1_200;
const ANSWER_CHARS: usize = 1_600;
/// How many of the notes given with a request to keep the cycle are shown,
/// newest last.
const NOTES: usize = 5;

/// How one ask ended, or the gate that kept it from being made.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Picked {
    /// The cycle, or the entry or sketch on it, is not here or was dropped.
    Absent,
    /// The cycle is closed or shelved, and is left alone.
    Closed,
    /// It has a current pick, or the ask for one has failed already since
    /// this process began.
    Current,
    /// The keeper's switch is off.
    Off,
    /// There is nothing to choose from, which was written down so that it is
    /// not looked at again.
    Nothing,
    /// There is nothing to choose from here, and a session it names is not in
    /// this ledger. It stays due, for a Tug that knows the session.
    Unknown,
    /// Nobody could be asked, or nothing in the answer could be kept.
    Failed(String),
    /// How many turns each half now shows, and how many chosen ones were not
    /// kept.
    Kept {
        came_about: usize,
        work: usize,
        dropped: usize,
    },
}

/// One entry or sketch of one cycle.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct PickFor {
    pub cycle: String,
    pub on: PickSubject,
}

/// The asks that failed since this process began, each with what it was made
/// from. One is made again when that changes, and otherwise at the next
/// launch.
#[derive(Debug, Default)]
pub struct FailedPicks(Mutex<HashMap<(PathBuf, PickFor), MadeFrom>>);

/// Whether a line of `kind` can leave something without a current pick: the
/// kinds that wake the keeper, and a recorded sketch, which wakes only this
/// job.
pub fn wakes_picks(kind: WorkKind) -> bool {
    super::wakes_keeper(kind) || kind == WorkKind::SketchRecorded
}

/// What `line` may have left without a current pick, on cycles neither closed
/// nor shelved. A stated list and a request to keep name whole cycles; every
/// other line, the entries and the sketches it is about.
pub fn picks_for(paths: &Paths, root: &Path, line: &WorkLine) -> Vec<PickFor> {
    if !wakes_picks(line.kind) {
        return Vec::new();
    }
    let stated: Vec<&str> = match line.detail.get("cycles").and_then(Value::as_array) {
        Some(ids) if line.kind == WorkKind::ArcsStated => {
            ids.iter().filter_map(Value::as_str).collect()
        }
        _ => Vec::new(),
    };
    let is_about = |record: &CycleRecord, on: &PickSubject| match (line.kind, &line.object) {
        (WorkKind::ArcsStated, _) => stated.contains(&record.id.as_str()),
        (WorkKind::CycleKeep, WorkObject::Cycle { cycle, .. }) => record.id == *cycle,
        (WorkKind::BriefCommitted, WorkObject::Brief { brief }) => match on {
            PickSubject::Entry { n } => record.entry(*n).is_some_and(|e| e.of_brief(brief)),
            PickSubject::Sketch { id } => record.sketches.iter().any(|s| {
                let led_to = |e: &tugarc_core::cycle::CycleEntry| {
                    e.of_brief(brief) && e.from.contains(&s.letter)
                };
                s.id == *id
                    && (s.brief_id.as_ref() == Some(brief) || record.entries.iter().any(led_to))
            }),
        },
        (WorkKind::ArcJoined | WorkKind::ArcDiscarded, WorkObject::Arc { arc, .. }) => match on {
            PickSubject::Entry { n } => record
                .entry(*n)
                .and_then(|e| e.arc.as_ref())
                .is_some_and(|link| link.name == *arc),
            PickSubject::Sketch { .. } => false,
        },
        (WorkKind::SketchRecorded, WorkObject::Sketch { sketch }) => match on {
            PickSubject::Sketch { id } => id == sketch,
            PickSubject::Entry { n } => record.entry(*n).is_some_and(|e| {
                let mut sketches = record.sketches.iter();
                sketches.any(|s| s.id == *sketch && e.from.contains(&s.letter))
            }),
        },
        _ => false,
    };
    on_open_cycles(paths, root, is_about)
}

/// What a run over `subject` that changed its records may have left without a
/// current pick: everything on the cycle, or on the cycles its held list
/// went to.
pub fn picks_after(paths: &Paths, root: &Path, subject: &Subject) -> Vec<PickFor> {
    on_open_cycles(paths, root, |record, _| match subject {
        Subject::Cycle(id) => record.id == *id,
        Subject::Held(session) => record.entries.iter().any(|e| {
            e.stated_by
                .as_ref()
                .is_some_and(|by| by.session == *session)
        }),
    })
}

/// Everything in the project at `root` with no current pick, on cycles
/// neither closed nor shelved, each with when its cycle last changed; the
/// cycle changed last comes first. A finished cycle is here, since it is
/// still on every surface.
pub fn due_picks(paths: &Paths, root: &Path) -> Vec<(String, PickFor)> {
    let all = cycles(paths, root);
    if all.is_empty() {
        return Vec::new();
    }
    let log = ArcLogIndex::read(paths, root);
    let views = CycleViews::for_checkout(paths, root);
    let mut out = Vec::new();
    for record in &all {
        if record.shelved.is_some() || views.view(record).closed {
            continue;
        }
        let kept = read_excerpts(paths, root, &record.id);
        let due = pick_subjects(record)
            .into_iter()
            .filter(|on| kept.is_due(on, &made_from(paths, &log, record, on)));
        out.extend(due.map(|on| {
            let cycle = record.id.clone();
            (record.updated.clone(), PickFor { cycle, on })
        }));
    }
    out
}

fn on_open_cycles(
    paths: &Paths,
    root: &Path,
    wanted: impl Fn(&CycleRecord, &PickSubject) -> bool,
) -> Vec<PickFor> {
    let mut out = Vec::new();
    for record in cycles(paths, root) {
        let wanted: Vec<PickFor> = pick_subjects(&record)
            .into_iter()
            .filter(|on| wanted(&record, on))
            .map(|on| PickFor {
                cycle: record.id.clone(),
                on,
            })
            .collect();
        if !wanted.is_empty() && record.shelved.is_none() && !view_cycle(paths, &record).closed {
            out.extend(wanted);
        }
    }
    out
}

// ── The ask ──────────────────────────────────────────────────────────────────

/// Everything one ask is made from, read before it and used again after it.
struct Ask {
    offer: Offer,
    made_from: MadeFrom,
    input: String,
    /// Whether the input leaves anything to choose: a turn that may be chosen
    /// and is not shown already.
    open: bool,
}

/// `text` whole, or its first `most` characters and how many follow.
fn clip(text: &str, most: usize) -> String {
    let text = text.trim();
    let length = text.chars().count();
    if length <= most {
        return text.to_string();
    }
    let head: String = text.chars().take(most).collect();
    format!("{head} [{} more characters, not shown here]", length - most)
}

/// `text` as lines no heading of the ask can be mistaken for.
fn quoted(who: &str, text: &str, out: &mut String) {
    let _ = writeln!(out, "  {who}:");
    for line in text.lines() {
        let _ = writeln!(out, "  | {line}");
    }
}

/// One turn as the ask shows it: what a reader would be shown of it, cut
/// short. `None` for a turn that holds no words, which cannot be chosen.
fn turn_block(heard: &HeardTurn, always: bool) -> Option<String> {
    let (mut said, mut answer, mut other) = (Vec::new(), Vec::new(), Vec::new());
    for item in shown_items(&heard.turn) {
        match item {
            ShownItem::Said { text } => said.push(text),
            ShownItem::Prose { text } => answer.push(text),
            ShownItem::Stage { stage, arc, .. } => other.push(format!("the {stage} of arc {arc}")),
            ShownItem::Landing { text } => other.push(text),
            ShownItem::Picture { .. } => other.push("a picture".into()),
            ShownItem::LeftOut { .. } => {}
        }
    }
    if said.is_empty() && answer.is_empty() {
        return None;
    }
    let mut out = format!("turn {}", heard.turn.number);
    if always {
        out.push_str(" (always shown)");
    }
    out.push('\n');
    if !other.is_empty() {
        quoted("also in it", &clip(&other.join("; "), SAID_CHARS), &mut out);
    }
    if !said.is_empty() {
        quoted("user", &clip(&said.join("\n\n"), SAID_CHARS), &mut out);
    }
    if !answer.is_empty() {
        quoted(
            "answer",
            &clip(&answer.join("\n\n"), ANSWER_CHARS),
            &mut out,
        );
    }
    Some(out)
}

/// Which of `blocks` fit in `room` characters: those at `first`, in that
/// order, then from the two ends inwards until one does not fit.
fn that_fit(blocks: &[Option<String>], first: &[usize], room: usize) -> HashSet<usize> {
    let size = |at: usize| blocks[at].as_ref().map(|b| b.chars().count());
    let mut fit = HashSet::new();
    let mut held = 0;
    for at in first {
        if let Some(size) = size(*at)
            && held + size <= room
            && fit.insert(*at)
        {
            held += size;
        }
    }
    let ends = (0..blocks.len().div_ceil(2)).flat_map(|i| [blocks.len() - 1 - i, i]);
    for at in ends {
        let Some(size) = size(at).filter(|_| !fit.contains(&at)) else {
            continue;
        };
        if held + size > room {
            break;
        }
        held += size;
        fit.insert(at);
    }
    fit
}

/// One half of the conversation as the ask shows it, marking each turn read
/// that is there. Returns its text.
fn compose_half(half: Half, turns: &mut [HeardTurn], offer: &FirstTurns, room: usize) -> String {
    let at = |a: &TurnAddress| {
        let mut turns = turns.iter();
        turns.position(|h| a.half == half && h.session == a.session && h.turn.number == a.turn)
    };
    let always: Vec<usize> = offer.always.iter().filter_map(at).collect();
    let first: Vec<usize> = always
        .iter()
        .copied()
        .chain(offer.named.iter().filter_map(at))
        .collect();
    let blocks: Vec<Option<String>> = turns
        .iter()
        .enumerate()
        .map(|(i, heard)| turn_block(heard, always.contains(&i)))
        .collect();
    let fit = that_fit(&blocks, &first, room);
    let mut out = String::new();
    let mut session: Option<&str> = None;
    // The turns since the last one shown that are not, by why.
    let (mut long, mut wordless) = (0, 0);
    let tell = |out: &mut String, long: &mut usize, wordless: &mut usize| {
        if *long > 0 {
            let _ = writeln!(
                out,
                "[{long} turns stood here and are not shown to you, because the conversation is too long. They cannot be chosen.]"
            );
        }
        if *wordless > 0 {
            let _ = writeln!(
                out,
                "[{wordless} turns here hold no words and cannot be chosen.]"
            );
        }
        (*long, *wordless) = (0, 0);
    };
    for (i, (heard, block)) in turns.iter_mut().zip(&blocks).enumerate() {
        heard.read = fit.contains(&i);
        match block {
            Some(block) if heard.read => {
                tell(&mut out, &mut long, &mut wordless);
                if session != Some(heard.session.as_str()) {
                    let _ = writeln!(out, "session {}", heard.session);
                    session = Some(heard.session.as_str());
                }
                out.push_str(block);
            }
            Some(_) => long += 1,
            None => wordless += 1,
        }
    }
    tell(&mut out, &mut long, &mut wordless);
    out
}

/// What [`compose_half`] reads of an [`Offer`] while its turns are marked.
struct FirstTurns {
    always: Vec<TurnAddress>,
    named: Vec<TurnAddress>,
}

/// The whole ask, under its fixed headings.
fn compose_ask(what: &str, notes: &[String], offer: &mut Offer) -> String {
    let mut out = format!("CHOOSING FOR:\n{what}\n");
    if !notes.is_empty() {
        out.push_str("\nASKED:\n");
        for note in notes {
            let _ = writeln!(out, "- {note}");
        }
    }
    let of = FirstTurns {
        always: offer.always.clone(),
        named: offer.named.clone(),
    };
    let mut room = ASK_CHARS;
    let work_waits = !offer.heard.work.is_empty();
    for half in [Half::CameAbout, Half::Work] {
        let (heading, turns) = match half {
            Half::CameAbout => (
                "HOW IT CAME ABOUT (came_about)",
                &mut offer.heard.came_about,
            ),
            Half::Work => ("THE WORK (work)", &mut offer.heard.work),
        };
        if turns.is_empty() {
            let _ = write!(out, "\n{heading}: nothing to choose from.\n");
            continue;
        }
        let always = of.always.iter().filter(|a| a.half == half).count();
        let most = half.budget().saturating_sub(always);
        let _ = write!(out, "\n{heading}, at most {most} turns:\n");
        let share = if half == Half::CameAbout && work_waits {
            room / 2
        } else {
            room
        };
        let text = compose_half(half, turns, &of, share);
        room = room.saturating_sub(text.chars().count());
        out.push_str(&text);
    }
    out
}

/// What the ask says it is choosing for: the entry with its brief's title, or
/// the sketch, and what was wanted.
fn describe(paths: &Paths, repo: &Path, record: &CycleRecord, on: &PickSubject) -> String {
    let mut out = String::new();
    let from: Vec<&str> = match on {
        PickSubject::Entry { n } => {
            let _ = write!(out, "entry {n} of the cycle \"{}\"", record.name);
            let Some(e) = record.entry(*n) else {
                return out;
            };
            if let Some(arc) = e.arc.as_ref().map(|a| &a.name).or(e.arc_name.as_ref()) {
                let _ = write!(out, ", arc {arc}");
            }
            if let Some(title) = brief_title(repo, e) {
                let _ = write!(out, ", brief \"{title}\"");
            }
            let sketches = record.sketches.iter();
            sketches
                .filter(|s| e.from.contains(&s.letter))
                .map(|s| s.id.as_str())
                .collect()
        }
        PickSubject::Sketch { id } => {
            let _ = write!(out, "a sketch of the cycle \"{}\"", record.name);
            vec![id]
        }
    };
    for id in from {
        if let Some(want) = latest_text(paths, repo, id).and_then(|text| want_of(&text)) {
            let _ = write!(out, "\nwhat was wanted: {want}");
        }
    }
    out
}

// ── The answer ───────────────────────────────────────────────────────────────

/// The turns an answer names, each with its reason, in the order it named
/// them; `None` when it names no half at all.
pub fn parse_picks(raw: &str) -> Option<Vec<Reason>> {
    #[derive(Deserialize)]
    struct Envelope {
        came_about: Option<Vec<Value>>,
        work: Option<Vec<Value>>,
    }
    #[derive(Deserialize)]
    struct Named {
        session: String,
        turn: usize,
        #[serde(default)]
        reason: String,
    }
    let spans = crate::feeds::observer_wake::json_object_spans(raw.trim());
    let envelope = spans
        .iter()
        .rev()
        .filter_map(|span| serde_json::from_str::<Envelope>(span).ok())
        .find(|e| e.came_about.is_some() || e.work.is_some())?;
    let halves = [
        (Half::CameAbout, envelope.came_about),
        (Half::Work, envelope.work),
    ];
    let named = halves.into_iter().flat_map(|(half, named)| {
        let named = named.unwrap_or_default().into_iter();
        named
            .filter_map(|one| serde_json::from_value::<Named>(one).ok())
            .map(move |one| Reason {
                turn: TurnAddress {
                    half,
                    session: one.session,
                    turn: one.turn,
                },
                why: one.reason,
            })
    });
    Some(named.collect())
}

impl KeeperPipeline {
    /// Choose the turns shown for `pick`, if it has no current ones.
    pub async fn pick(&self, root: &Path, pick: &PickFor) -> Picked {
        let picked = self.pick_once(root, pick).await;
        match &picked {
            Picked::Failed(error) => {
                warn!(cycle = %pick.cycle, on = ?pick.on, error = %error, "cycle keeper: no turns were chosen");
            }
            Picked::Nothing | Picked::Kept { .. } => {
                info!(cycle = %pick.cycle, on = ?pick.on, picked = ?picked, "cycle keeper chose turns");
            }
            _ => {}
        }
        picked
    }

    async fn pick_once(&self, root: &Path, pick: &PickFor) -> Picked {
        // Two instances that both woke take turns, and the second finds the
        // pick made.
        let _tend = match self.hold(root, &Subject::Cycle(pick.cycle.clone())).await {
            Ok(held) => held,
            Err(e) => return Picked::Failed(e),
        };
        let read = {
            let (paths, ledger) = (Arc::clone(&self.paths), Arc::clone(&self.ledger));
            let (enabled, failed) = (Arc::clone(&self.enabled), Arc::clone(&self.failed_picks));
            let (root, pick) = (root.to_path_buf(), pick.clone());
            tokio::task::spawn_blocking(move || {
                read_ask(&paths, &ledger, &root, &pick, &*enabled, &failed)
            })
            .await
        };
        let ask = match read {
            Ok(Ok(ask)) => ask,
            Ok(Err(gate)) => return gate,
            Err(e) => return Picked::Failed(format!("the reading task failed: {e}")),
        };
        let made = ask.made_from.clone();
        let picked = self.ask_and_keep(root, pick, ask).await;
        if matches!(picked, Picked::Failed(_)) {
            let key = (root.to_path_buf(), pick.clone());
            self.failed_picks.0.lock().insert(key, made);
        }
        picked
    }

    async fn ask_and_keep(&self, root: &Path, pick: &PickFor, ask: Ask) -> Picked {
        let named = if ask.open {
            let raw = match self.pool.run(EXCERPT_JOB, ask.input).await {
                Ok(raw) => raw,
                Err(e) => return Picked::Failed(e),
            };
            self.round(&format!("{EXCERPT_JOB}: {raw}"));
            match parse_picks(&raw) {
                Some(named) => named,
                None => return Picked::Failed("the answer could not be read".into()),
            }
        } else {
            Vec::new()
        };
        let (paths, ledger) = (Arc::clone(&self.paths), Arc::clone(&self.ledger));
        let (root, pick) = (root.to_path_buf(), pick.clone());
        let (mut offer, made_from) = (ask.offer, ask.made_from);
        let kept = tokio::task::spawn_blocking(move || {
            // Asked again now: a session can be made private while the model
            // is choosing, and any segment of its line hides it.
            let heard = &offer.heard;
            let sessions: HashSet<&String> = heard
                .came_about
                .iter()
                .chain(&heard.work)
                .map(|h| &h.session)
                .chain(named.iter().map(|n| &n.turn.session))
                .collect();
            let hidden: Vec<String> = sessions
                .into_iter()
                .filter(|s| matches!(ledger.session_standing(s), SessionStanding::Private))
                .cloned()
                .collect();
            offer.heard.private = hidden;
            // Naming a turn that is shown anyway is no mistake.
            let named: Vec<Reason> = named
                .into_iter()
                .filter(|n| !offer.always.contains(&n.turn))
                .collect();
            let chosen: Vec<TurnAddress> = named.iter().map(|n| n.turn.clone()).collect();
            keep_pick(
                &paths,
                &root,
                &pick.cycle,
                &pick.on,
                made_from,
                Choice {
                    heard: &offer.heard,
                    always: &offer.always,
                    chosen: &chosen,
                    reasons: &named,
                    stands: &offer.stands,
                },
            )
        })
        .await;
        let kept = match kept {
            Ok(Ok(kept)) => kept,
            Ok(Err(e)) => return Picked::Failed(e.to_string()),
            Err(e) => return Picked::Failed(format!("the keeping task failed: {e}")),
        };
        for (turn, why) in &kept.dropped {
            self.round(&format!("dropped {turn:?}: {}", NotKept::as_str(*why)));
        }
        match kept.pick {
            Some(pick) => Picked::Kept {
                came_about: pick.came_about.turns.len(),
                work: pick.work.turns.len(),
                dropped: kept.dropped.len(),
            },
            None => Picked::Failed("no turn it named could be kept".into()),
        }
    }
}

/// Read what `pick` is to be chosen from, or the gate that says no model is to
/// be asked.
fn read_ask(
    paths: &Paths,
    ledger: &crate::session_ledger::SessionLedger,
    root: &Path,
    pick: &PickFor,
    enabled: &(dyn Fn() -> bool + Send + Sync),
    failed: &FailedPicks,
) -> Result<Ask, Picked> {
    let record = cycles(paths, root)
        .into_iter()
        .find(|r| r.id == pick.cycle)
        .filter(|r| pick_subjects(r).contains(&pick.on))
        .ok_or(Picked::Absent)?;
    if record.shelved.is_some() || view_cycle(paths, &record).closed {
        return Err(Picked::Closed);
    }
    // Before the histories, so that an arc that ends while they are read
    // leaves the pick due.
    let log = tugtool_core::paths::arc_log_path_at(paths, Path::new(&record.project_dir));
    let log = std::fs::read_to_string(log).unwrap_or_default();
    let made_from = made_from(paths, log.as_str(), &record, &pick.on);
    let key = (root.to_path_buf(), pick.clone());
    if !read_excerpts(paths, root, &pick.cycle).is_due(&pick.on, &made_from)
        || failed.0.lock().get(&key) == Some(&made_from)
    {
        return Err(Picked::Current);
    }
    if !enabled() {
        return Err(Picked::Off);
    }
    let subject = match &pick.on {
        PickSubject::Entry { n } => work_conversation::Subject::Entry {
            cycle: pick.cycle.clone(),
            n: *n,
        },
        PickSubject::Sketch { id } => work_conversation::Subject::Sketch { id: id.clone() },
    };
    let mut offer = work_conversation::offer(paths, ledger, &subject).ok_or(Picked::Absent)?;
    let notes: Vec<String> = keeps_of(paths, root, &pick.cycle)
        .into_iter()
        .filter_map(|keep| keep.note)
        .collect();
    let notes = &notes[notes.len().saturating_sub(NOTES)..];
    let what = describe(paths, root, &record, &pick.on);
    let input = compose_ask(&what, notes, &mut offer);
    let read: Vec<TurnAddress> = [
        (Half::CameAbout, &offer.heard.came_about),
        (Half::Work, &offer.heard.work),
    ]
    .into_iter()
    .flat_map(|(half, turns)| {
        turns.iter().filter(|h| h.read).map(move |h| TurnAddress {
            half,
            session: h.session.clone(),
            turn: h.turn.number,
        })
    })
    .collect();
    if read.is_empty() {
        if offer.unknown_here {
            return Err(Picked::Unknown);
        }
        return Err(
            match stamp_nothing(paths, root, &pick.cycle, &pick.on, made_from) {
                Ok(_) => Picked::Nothing,
                Err(e) => Picked::Failed(e.to_string()),
            },
        );
    }
    Ok(Ask {
        open: read.iter().any(|turn| !offer.always.contains(turn)),
        offer,
        made_from,
        input,
    })
}
