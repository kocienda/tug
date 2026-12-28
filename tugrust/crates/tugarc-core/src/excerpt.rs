//! The turns of the conversation kept for each entry and sketch of a cycle:
//! what an opened mark shows once somebody has chosen, in one file beside the
//! cycle's record.
//!
//! ```text
//! <project_state_dir>/cycles/<id>/excerpts.json        the picks
//! <project_state_dir>/cycles/<id>/excerpts.json.lock   held while it is written
//! ```
//!
//! **A choice names turns and never words.** [`keep_pick`] is given what was
//! chosen as a session and a turn number, and takes the words from the
//! conversation it was chosen from, so nothing a model writes can reach a
//! reader as something that was said.
//!
//! **What is kept is what is shown.** A [`ShownTurn`] is the user's words and
//! the model's answer, byte for byte, with a mark wherever anything between
//! them was left out. The words are copied so that they outlive the history,
//! which the engine sweeps; a picture is only named. How many turns stand
//! between two kept ones is counted here too, for the same reason.
//!
//! **The file is not part of the cycle's record.** The record carries a
//! version, and an older binary refuses one newer than it knows; a file of
//! its own leaves the record exactly as every binary on the machine reads it,
//! and leaves `updated`, which orders every listing, alone.
//!
//! **Privacy is asked again when a pick is read.** What is kept here was
//! public when it was chosen. Nothing in this file says it still is.

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use tugcore::instance::Paths;
use tugcore::session_transcript::conversation::{ConversationItem, ConversationTurn, PictureRef};
use tugtool_core::session::now_iso8601;

use crate::cycle::{
    CycleRecord, LinkStatus, REASON_LIMIT, cycle_root, link_join_commit, link_status, read_at,
    record_files,
};
use crate::error::ArcError;
use crate::keeper::keeps_of;
use crate::log::ArcLogLines;
use crate::record_lock::{LockMode, hold};
use crate::record_store::{valid_id, write_atomically};
use crate::record_version::Extra;
use crate::sketch::{find_sketch, source_turns};

/// The file a cycle's picks are kept in, in the cycle's own directory.
pub const EXCERPTS_JSON: &str = "excerpts.json";

/// The file a writer of the picks locks.
const EXCERPTS_LOCK: &str = "excerpts.json.lock";

/// The newest shape of the file this binary writes.
const EXCERPTS_VERSION: u32 = 1;

/// The number of the rules a pick is made by. A pick made under a lower one
/// is due again, so raising it has every open cycle picked again, once, on
/// whichever release or build a person next opens. Raise it when picking
/// changes, the budgets below included, and at no other time.
pub const PICK_RULES: u32 = 1;

/// The most turns shown of how the work came about.
pub const CAME_ABOUT_TURNS: usize = 6;

/// The most turns shown of the work itself.
pub const WORK_TURNS: usize = 4;

/// The two halves of a conversation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Half {
    /// How the work came about.
    CameAbout,
    /// The work itself.
    Work,
}

impl Half {
    /// The most turns this half shows.
    pub fn budget(self) -> usize {
        match self {
            Half::CameAbout => CAME_ABOUT_TURNS,
            Half::Work => WORK_TURNS,
        }
    }
}

/// What a pick was made for. A sketch goes by its store id, since its letter
/// can change when cycles are merged; an entry's number is never given again.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "on", rename_all = "snake_case")]
pub enum PickSubject {
    Entry { n: u32 },
    Sketch { id: String },
}

impl PickSubject {
    fn is_on(&self, record: &CycleRecord) -> bool {
        match self {
            PickSubject::Entry { n } => record.entry(*n).is_some(),
            PickSubject::Sketch { id } => record.sketches.iter().any(|s| s.id == *id),
        }
    }
}

/// Everything on `record` a pick is made for, in the order it stands there:
/// each sketch and each entry that has a brief. What was dropped is not, and
/// nor is an entry with no conversation to open: a stub, a spike or a
/// checklist.
pub fn pick_subjects(record: &CycleRecord) -> Vec<PickSubject> {
    let sketches = record
        .sketches
        .iter()
        .filter(|s| s.dropped.is_none())
        .map(|s| PickSubject::Sketch { id: s.id.clone() });
    let entries = record
        .entries
        .iter()
        .filter(|e| e.dropped.is_none() && e.work.is_none() && e.stub.is_none())
        .map(|e| PickSubject::Entry { n: e.n });
    sketches.chain(entries).collect()
}

/// One turn, chosen for one half.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct TurnAddress {
    pub half: Half,
    pub session: String,
    pub turn: usize,
}

// ── What a turn shows ────────────────────────────────────────────────────────

/// One thing a shown turn shows, in the order it happened.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ShownItem {
    /// The user's own words, whole.
    Said { text: String },
    /// A stage of an arc began here.
    Stage {
        stage: String,
        arc: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        step: Option<usize>,
    },
    /// Something the user landed since the turn before.
    Landing { text: String },
    /// A passage of the model's answer, whole, as markdown.
    Prose { text: String },
    /// A picture, named and not carried.
    Picture {
        picture: PictureRef,
        media_type: String,
        pasted: bool,
    },
    /// What was left out here: passages of the model's prose, and the tool
    /// calls they stood among.
    LeftOut { passages: usize, calls: usize },
}

/// What `turn` shows: everything but the model's working. The answer is the
/// model's prose after its last tool call, and where nothing follows that
/// call it is the last passage before it, so a turn cut off at a call still
/// shows the last thing the model said.
///
/// A picture a tool returned stays, and does not break the mark it stands
/// beside in two; anything the user did does, since what was left out before
/// it and after it happened at different times.
pub fn shown_items(turn: &ConversationTurn) -> Vec<ShownItem> {
    walk(turn).0
}

/// What the mark numbered `mark` in `turn` stands for, counting the marks of
/// [`shown_items`] from 0: the passages and the calls themselves, in order.
/// `None` when the turn has no such mark.
pub fn left_out_items(turn: &ConversationTurn, mark: usize) -> Option<Vec<ConversationItem>> {
    let (shown, marks) = walk(turn);
    let place = shown
        .iter()
        .enumerate()
        .filter(|(_, item)| matches!(item, ShownItem::LeftOut { .. }))
        .nth(mark)?
        .0;
    let items = turn.items.iter().zip(marks);
    Some(
        items
            .filter(|(_, at)| *at == Some(place))
            .map(|(item, _)| item.clone())
            .collect(),
    )
}

/// What `turn` shows, and for each of its own items the place among those of
/// the mark it is left out at, if it is.
fn walk(turn: &ConversationTurn) -> (Vec<ShownItem>, Vec<Option<usize>>) {
    let is_prose = |i: &ConversationItem| matches!(i, ConversationItem::Prose { .. });
    let after_calls = turn
        .items
        .iter()
        .rposition(|i| matches!(i, ConversationItem::Tools { .. }))
        .map_or(0, |at| at + 1);
    let answer = if turn.items[after_calls..].iter().any(is_prose) {
        after_calls
    } else {
        turn.items.iter().rposition(is_prose).unwrap_or(after_calls)
    };
    let mut shown = Vec::new();
    let mut marks = Vec::new();
    // Where the mark now being added to stands in `shown`.
    let mut mark: Option<usize> = None;
    for (at, item) in turn.items.iter().enumerate() {
        let left_out = match item {
            ConversationItem::Prose { .. } if at < answer => Some((1, 0)),
            ConversationItem::Tools { count } => Some((0, *count)),
            _ => None,
        };
        if let Some((passages, calls)) = left_out {
            let place = *mark.get_or_insert(shown.len());
            if place == shown.len() {
                shown.push(ShownItem::LeftOut { passages, calls });
            } else if let ShownItem::LeftOut {
                passages: p,
                calls: c,
            } = &mut shown[place]
            {
                *p += passages;
                *c += calls;
            }
            marks.push(mark);
            continue;
        }
        if !matches!(item, ConversationItem::Picture { pasted: false, .. }) {
            mark = None;
        }
        marks.push(None);
        shown.push(match item.clone() {
            ConversationItem::Said { text } => ShownItem::Said { text },
            ConversationItem::Stage { stage, arc, step } => ShownItem::Stage { stage, arc, step },
            ConversationItem::Landing { text } => ShownItem::Landing { text },
            ConversationItem::Prose { text } => ShownItem::Prose { text },
            ConversationItem::Tools { count } => ShownItem::LeftOut {
                passages: 0,
                calls: count,
            },
            ConversationItem::Picture {
                picture,
                media_type,
                pasted,
            } => ShownItem::Picture {
                picture,
                media_type,
                pasted,
            },
        });
    }
    (shown, marks)
}

/// Whether `items` holds any words, of the user's or the model's.
fn has_words(items: &[ShownItem]) -> bool {
    items
        .iter()
        .any(|i| matches!(i, ShownItem::Said { .. } | ShownItem::Prose { .. }))
}

/// A turn as it is shown and kept.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ShownTurn {
    /// The session whose history holds the turn.
    pub session: String,
    /// The turn's number as `tugtool session show` prints it.
    pub turn: usize,
    /// The `uuid` of the record that opened it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub record: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opened_at: Option<String>,
    /// When the last thing in it was written, which is when it ended.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_at: Option<String>,
    /// The model that answered.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    /// How many turns of its half stand unshown between the shown one before
    /// it, or the half's beginning, and this one.
    #[serde(default)]
    pub left_out_before: usize,
    pub items: Vec<ShownItem>,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
}

/// The shown turns of one half, in the order they were taken.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ShownHalf {
    #[serde(default)]
    pub turns: Vec<ShownTurn>,
    /// How many turns stand unshown after the last shown one: every turn of
    /// the half when none is shown.
    #[serde(default)]
    pub left_out_after: usize,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
}

// ── What a pick is made from ─────────────────────────────────────────────────

/// The arc a pick was made after the end of.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EndedArc {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created: Option<String>,
    /// The commit it joined as; absent for an arc that was discarded.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commit: Option<String>,
}

/// What stood when a pick was made that a later pick would see differently.
/// The work is whole only once the arc has ended, so a pick made before that
/// is due again after it. An arc that is open says nothing here: its work is
/// not picked while it runs.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct MadeFrom {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ended: Option<EndedArc>,
    /// The turns the records name for how the work came about: those its
    /// sketches came from, or where they name none, the one that stated its
    /// arc. A sketch recorded again from other turns makes its pick due.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub named: Vec<NamedTurn>,
    /// The work-log id of the latest request to keep the cycle, so that a
    /// newer one makes every pick on it due.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub keep: Option<String>,
}

/// A turn a record names.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NamedTurn {
    pub session: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turn: Option<u32>,
}

/// What a pick for `subject` would be made from now. Read it before the
/// histories: an arc that ends while they are read then leaves the pick due
/// rather than current.
pub fn made_from<L: ArcLogLines + ?Sized>(
    paths: &Paths,
    log: &L,
    record: &CycleRecord,
    subject: &PickSubject,
) -> MadeFrom {
    let mut named: Vec<NamedTurn> = Vec::new();
    let of_entry = match subject {
        PickSubject::Entry { n } => record.entry(*n),
        PickSubject::Sketch { .. } => None,
    };
    let sketches = record.sketches.iter().filter(|s| match subject {
        PickSubject::Entry { .. } => of_entry.is_some_and(|e| e.from.contains(&s.letter)),
        PickSubject::Sketch { id } => s.id == *id,
    });
    for sketch in sketches {
        let found = find_sketch(paths, &sketch.id).into_iter().next();
        for source in found.iter().flat_map(|(_, sketch)| source_turns(sketch)) {
            let one = NamedTurn {
                session: source.session,
                turn: Some(source.turn),
            };
            if !named.contains(&one) {
                named.push(one);
            }
        }
    }
    if named.is_empty()
        && let Some(by) = of_entry.and_then(|e| e.stated_by.as_ref())
    {
        named.push(NamedTurn {
            session: by.session.clone(),
            turn: by.turn,
        });
    }
    MadeFrom {
        ended: ended_arc(log, record, subject),
        named,
        keep: keeps_of(paths, Path::new(&record.project_dir), &record.id)
            .pop()
            .map(|keep| keep.id),
    }
}

/// The arc of `subject`, once it has ended.
pub fn ended_arc<L: ArcLogLines + ?Sized>(
    log: &L,
    record: &CycleRecord,
    subject: &PickSubject,
) -> Option<EndedArc> {
    let link = match subject {
        PickSubject::Entry { n } => record.entry(*n).and_then(|e| e.arc.as_ref()),
        PickSubject::Sketch { .. } => None,
    };
    link.filter(|link| {
        matches!(
            link_status(log, link),
            LinkStatus::Joined | LinkStatus::Discarded
        )
    })
    .map(|link| EndedArc {
        name: link.name.clone(),
        created: link.created.clone(),
        commit: link_join_commit(log, link).map(str::to_string),
    })
}

/// One turn of the conversation a pick is made from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HeardTurn {
    pub session: String,
    pub turn: ConversationTurn,
    /// Whether it was put before whoever chose. A conversation too long to
    /// show whole leaves some out, and a turn nobody read is nobody's choice.
    pub read: bool,
}

/// The conversation a pick is made from: every turn of each half that may be
/// read, in the order they are shown.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Heard {
    pub came_about: Vec<HeardTurn>,
    pub work: Vec<HeardTurn>,
    /// The sessions the records name that are private. Their turns are not
    /// here, and choosing one is refused by name.
    pub private: Vec<String>,
}

impl Heard {
    fn half(&self, half: Half) -> &[HeardTurn] {
        match half {
            Half::CameAbout => &self.came_about,
            Half::Work => &self.work,
        }
    }
}

// ── The file ─────────────────────────────────────────────────────────────────

/// What was chosen for one entry or sketch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Pick {
    pub subject: PickSubject,
    /// The [`PICK_RULES`] it was made by.
    pub rules: u32,
    #[serde(default)]
    pub made_from: MadeFrom,
    pub at: String,
    /// There was nothing to choose from: every history was gone, private or
    /// unknown. It stands as a pick so that it is not asked about again.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub nothing: bool,
    #[serde(default)]
    pub came_about: ShownHalf,
    #[serde(default)]
    pub work: ShownHalf,
    /// Why each turn was chosen, by whoever chose it: the keeper's log of the
    /// pick. It is never shown as part of the excerpt.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub reasons: Vec<Reason>,
    /// What was chosen and could not be kept.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub dropped: Vec<Dropped>,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
}

/// Why one kept turn was chosen.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Reason {
    #[serde(flatten)]
    pub turn: TurnAddress,
    pub why: String,
}

/// A chosen turn that was not kept.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Dropped {
    #[serde(flatten)]
    pub turn: TurnAddress,
    pub reason: String,
}

impl Pick {
    /// A pick made now, by the present rules, showing nothing yet.
    fn now(subject: &PickSubject, made_from: MadeFrom) -> Pick {
        Pick {
            subject: subject.clone(),
            rules: PICK_RULES,
            made_from,
            at: now_iso8601(),
            nothing: false,
            came_about: ShownHalf::default(),
            work: ShownHalf::default(),
            reasons: Vec::new(),
            dropped: Vec::new(),
            extra: Extra::new(),
        }
    }
}

/// A cycle's picks, as the file holds them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Excerpts {
    pub version: u32,
    #[serde(default)]
    pub picks: Vec<Pick>,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
}

impl Excerpts {
    /// The pick kept for `subject`, a stamp that there was nothing included.
    pub fn of(&self, subject: &PickSubject) -> Option<&Pick> {
        self.picks.iter().find(|p| p.subject == *subject)
    }

    /// Whether `subject` has no current pick: none, one made by older rules,
    /// before the arc's present ending, before its sketch was recorded from
    /// other turns, or before the latest request to keep the cycle. A file a
    /// newer binary wrote is that binary's to keep, so nothing on it is due
    /// here.
    pub fn is_due(&self, subject: &PickSubject, now: &MadeFrom) -> bool {
        if self.version > EXCERPTS_VERSION {
            return false;
        }
        self.of(subject).is_none_or(|pick| {
            let made = &pick.made_from;
            pick.rules < PICK_RULES
                || (now.ended.is_some() && made.ended != now.ended)
                || (!now.named.is_empty() && made.named != now.named)
                || (now.keep.is_some() && made.keep != now.keep)
        })
    }
}

fn read_file(path: &Path) -> Excerpts {
    let Ok(text) = fs::read_to_string(path) else {
        return Excerpts::default();
    };
    serde_json::from_str(&text).unwrap_or_else(|_| {
        // A newer shape this binary cannot read is still known to be newer,
        // so it is not written over. Anything else unreadable is no picks,
        // and they are made again.
        #[derive(Deserialize)]
        struct Versioned {
            version: u32,
        }
        Excerpts {
            version: serde_json::from_str::<Versioned>(&text).map_or(0, |v| v.version),
            ..Excerpts::default()
        }
    })
}

/// The directory of cycle `cycle` in this checkout, when it is here.
fn cycle_dir(paths: &Paths, repo: &Path, cycle: &str) -> Option<PathBuf> {
    let dir = cycle_root(paths, repo).join(cycle);
    (valid_id(cycle) && dir.is_dir()).then_some(dir)
}

/// The picks of cycle `cycle`; none for a cycle that has none or is not here.
pub fn read_excerpts(paths: &Paths, repo: &Path, cycle: &str) -> Excerpts {
    cycle_dir(paths, repo, cycle)
        .map(|dir| read_file(&dir.join(EXCERPTS_JSON)))
        .unwrap_or_default()
}

/// The pick kept for entry `n` of cycle `cycle` in the project whose state
/// dir is `state`, as [`crate::cycle::find_cycle`] names both.
pub fn entry_pick(state: &Path, cycle: &str, n: u32) -> Option<Pick> {
    read_file(&state.join("cycles").join(cycle).join(EXCERPTS_JSON))
        .of(&PickSubject::Entry { n })
        .cloned()
}

/// The pick kept for sketch `id`, on whichever cycle holds it: the newest,
/// should more than one.
pub fn sketch_pick(paths: &Paths, id: &str) -> Option<Pick> {
    let subject = PickSubject::Sketch { id: id.into() };
    record_files(paths)
        .into_iter()
        .filter(|(_, record)| record.contains(id))
        .filter_map(|(dir, _)| read_file(&dir.join(EXCERPTS_JSON)).of(&subject).cloned())
        .max_by(|a, b| a.at.cmp(&b.at))
}

// ── The writer ───────────────────────────────────────────────────────────────

/// Why a chosen turn was not kept.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum NotKept {
    /// The half holds no such turn.
    NotThere,
    /// The turn was not put before whoever chose it.
    NotRead,
    /// Its session is private.
    Private,
    /// It holds no words, of the user's or the model's.
    NoWords,
    /// It was already chosen, for this half or the other.
    Repeated,
    /// The half already holds all it may.
    OverBudget,
}

impl NotKept {
    /// The reason, as a clause a log can end a sentence with.
    pub fn as_str(self) -> &'static str {
        match self {
            NotKept::NotThere => "that half of the conversation has no such turn",
            NotKept::NotRead => "the turn was not among those read",
            NotKept::Private => "its session is private",
            NotKept::NoWords => "the turn holds no words",
            NotKept::Repeated => "the turn was already chosen",
            NotKept::OverBudget => "the half already holds as many turns as it may",
        }
    }
}

/// The turns to keep, out of the conversation they were chosen from.
#[derive(Debug, Clone, Copy)]
pub struct Choice<'a> {
    pub heard: &'a Heard,
    /// What is shown whoever chooses, such as the turns the recap quotes.
    /// They count against the budget first, and need not have been read.
    pub always: &'a [TurnAddress],
    /// What was chosen, the most wanted first.
    pub chosen: &'a [TurnAddress],
    /// Why any of them were, for the log of the pick.
    pub reasons: &'a [Reason],
    /// The halves that stay as they were kept before, since a history they
    /// were chosen from is gone and choosing again could only lose words.
    pub stands: &'a [Half],
}

/// What a [`Choice`] comes to once it is checked: what each half shows, and
/// every turn that could not be kept, with the reason.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Checked {
    pub came_about: ShownHalf,
    pub work: ShownHalf,
    pub dropped: Vec<(TurnAddress, NotKept)>,
}

impl Choice<'_> {
    /// Check each turn and hold each half to its budget. A turn that cannot
    /// be kept is dropped on its own, and the rest stand.
    pub fn check(&self) -> Checked {
        // Each kept turn's items, by its half and its place in that half.
        let mut kept: HashMap<(Half, usize), Vec<ShownItem>> = HashMap::new();
        let mut taken: HashSet<(&str, usize)> = HashSet::new();
        let mut dropped = Vec::new();
        let always = self.always.iter().map(|a| (a, true));
        let chosen = self.chosen.iter().map(|a| (a, false));
        for (address, is_always) in always.chain(chosen) {
            let key = (address.session.as_str(), address.turn);
            let held = kept.keys().filter(|(h, _)| *h == address.half).count();
            let found = if taken.contains(&key) {
                Err(NotKept::Repeated)
            } else {
                self.find(address, is_always).and_then(|found| {
                    (held < address.half.budget())
                        .then_some(found)
                        .ok_or(NotKept::OverBudget)
                })
            };
            match found {
                Ok((at, items)) => {
                    kept.insert((address.half, at), items);
                    taken.insert(key);
                }
                Err(why) => dropped.push((address.clone(), why)),
            }
        }
        let mut shown = |half: Half| {
            let mut out = ShownHalf::default();
            for (at, heard) in self.heard.half(half).iter().enumerate() {
                let Some(items) = kept.remove(&(half, at)) else {
                    out.left_out_after += 1;
                    continue;
                };
                out.turns.push(ShownTurn {
                    session: heard.session.clone(),
                    turn: heard.turn.number,
                    record: heard.turn.record.clone(),
                    opened_at: heard.turn.opened_at.clone(),
                    last_at: heard.turn.last_at.clone(),
                    model: heard.turn.model.clone(),
                    left_out_before: std::mem::take(&mut out.left_out_after),
                    items,
                    extra: Extra::new(),
                });
            }
            out
        };
        Checked {
            came_about: shown(Half::CameAbout),
            work: shown(Half::Work),
            dropped,
        }
    }

    /// The place in its half of the turn at `address`, and what it shows.
    fn find(
        &self,
        address: &TurnAddress,
        is_always: bool,
    ) -> Result<(usize, Vec<ShownItem>), NotKept> {
        if self.heard.private.contains(&address.session) {
            return Err(NotKept::Private);
        }
        let half = self.heard.half(address.half);
        let at = half
            .iter()
            .position(|h| h.session == address.session && h.turn.number == address.turn)
            .ok_or(NotKept::NotThere)?;
        if !half[at].read && !is_always {
            return Err(NotKept::NotRead);
        }
        let items = shown_items(&half[at].turn);
        if !has_words(&items) {
            return Err(NotKept::NoWords);
        }
        Ok((at, items))
    }
}

/// What [`keep_pick`] did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Kept {
    /// The pick as it was written. `None` when no turn was kept, and then
    /// the file is as it was.
    pub pick: Option<Pick>,
    /// Every turn that was not kept, with the reason.
    pub dropped: Vec<(TurnAddress, NotKept)>,
}

/// Keep the turns chosen for `subject` on cycle `cycle`, in place of any kept
/// before. When none of them can be kept nothing is written, so what stood
/// still stands and the subject is still due.
pub fn keep_pick(
    paths: &Paths,
    repo: &Path,
    cycle: &str,
    subject: &PickSubject,
    made_from: MadeFrom,
    choice: Choice,
) -> Result<Kept, ArcError> {
    let Checked {
        came_about,
        work,
        dropped,
    } = choice.check();
    let pick = if came_about.turns.is_empty() && work.turns.is_empty() {
        None
    } else {
        let kept = |at: &TurnAddress| {
            let half = match at.half {
                Half::CameAbout => &came_about,
                Half::Work => &work,
            };
            let mut turns = half.turns.iter();
            turns.any(|t| t.session == at.session && t.turn == at.turn)
        };
        let reasons = choice.reasons.iter().filter(|r| kept(&r.turn));
        let pick = Pick {
            reasons: reasons.filter_map(Reason::as_logged).collect(),
            dropped: dropped
                .iter()
                .map(|(turn, why)| Dropped {
                    turn: turn.clone(),
                    reason: why.as_str().to_string(),
                })
                .collect(),
            came_about,
            work,
            ..Pick::now(subject, made_from)
        };
        Some(write_pick(paths, repo, cycle, pick, choice.stands)?)
    };
    Ok(Kept { pick, dropped })
}

/// Say that there is nothing to choose from for `subject`, so that it is not
/// asked about again until the rules change or its arc ends. Turns already
/// kept stay, since their words outlive the histories they came from, and
/// are stamped as looked at again.
pub fn stamp_nothing(
    paths: &Paths,
    repo: &Path,
    cycle: &str,
    subject: &PickSubject,
    made_from: MadeFrom,
) -> Result<Pick, ArcError> {
    let pick = Pick {
        nothing: true,
        ..Pick::now(subject, made_from)
    };
    write_pick(paths, repo, cycle, pick, &[])
}

impl Reason {
    /// The reason as the log keeps it: on one line, and left out rather than
    /// cut when it is longer than any the records keep.
    fn as_logged(&self) -> Option<Reason> {
        let why = self.why.split_whitespace().collect::<Vec<_>>().join(" ");
        (!why.is_empty() && why.chars().count() <= REASON_LIMIT).then(|| Reason {
            turn: self.turn.clone(),
            why,
        })
    }
}

/// Put `pick` in the file under the file's lock, in the place of the one kept
/// for its subject, whose halves named by `stands` it takes over.
fn write_pick(
    paths: &Paths,
    repo: &Path,
    cycle: &str,
    mut pick: Pick,
    stands: &[Half],
) -> Result<Pick, ArcError> {
    let dir = cycle_dir(paths, repo, cycle)
        .ok_or_else(|| ArcError::Refused(format!("this checkout has no cycle {cycle}")))?;
    let record = read_at(paths, &dir)
        .ok_or_else(|| ArcError::Refused(format!("cycle {cycle} could not be read")))?;
    if !pick.subject.is_on(&record) {
        let what = match &pick.subject {
            PickSubject::Entry { n } => format!("entry {n}"),
            PickSubject::Sketch { id } => format!("sketch {id}"),
        };
        return Err(ArcError::Refused(format!("cycle {cycle} has no {what}")));
    }
    let _held = hold(&dir, EXCERPTS_LOCK, LockMode::Wait)?;
    let mut file = read_to_write(&dir, cycle)?;
    match file.picks.iter_mut().find(|p| p.subject == pick.subject) {
        Some(old) => {
            if pick.nothing && !old.nothing {
                pick.nothing = false;
                pick.came_about = std::mem::take(&mut old.came_about);
                pick.work = std::mem::take(&mut old.work);
                pick.reasons = std::mem::take(&mut old.reasons);
                pick.dropped = std::mem::take(&mut old.dropped);
            }
            for half in stands {
                match half {
                    Half::CameAbout => pick.came_about = std::mem::take(&mut old.came_about),
                    Half::Work => pick.work = std::mem::take(&mut old.work),
                }
                let old = old.reasons.iter().filter(|r| r.turn.half == *half);
                pick.reasons.extend(old.cloned());
            }
            pick.extra = std::mem::take(&mut old.extra);
            *old = pick.clone();
        }
        None => file.picks.push(pick.clone()),
    }
    save_file(&dir, &file)?;
    Ok(pick)
}

/// Copy what cycle `from` kept onto cycle `to`, each pick under its subject
/// there, for work that moved from one to the other. The copied words may be
/// all there is of a history since swept. A subject `to` has a pick for keeps
/// its own.
pub(crate) fn carry_picks(
    paths: &Paths,
    repo: &Path,
    from: &str,
    to: &str,
    moved: &[(PickSubject, PickSubject)],
) -> Result<(), ArcError> {
    let kept = read_excerpts(paths, repo, from);
    let mut carried: Vec<Pick> = moved
        .iter()
        .filter_map(|(was, now)| {
            Some(Pick {
                subject: now.clone(),
                ..kept.of(was)?.clone()
            })
        })
        .collect();
    if carried.is_empty() {
        return Ok(());
    }
    let dir = cycle_dir(paths, repo, to)
        .ok_or_else(|| ArcError::Refused(format!("this checkout has no cycle {to}")))?;
    let _held = hold(&dir, EXCERPTS_LOCK, LockMode::Wait)?;
    let mut file = read_to_write(&dir, to)?;
    carried.retain(|pick| file.of(&pick.subject).is_none());
    file.picks.extend(carried);
    save_file(&dir, &file)
}

/// The picks in `dir`, for a writer that holds their lock. Refused when a
/// newer binary wrote them.
fn read_to_write(dir: &Path, cycle: &str) -> Result<Excerpts, ArcError> {
    let mut file = read_file(&dir.join(EXCERPTS_JSON));
    if file.version > EXCERPTS_VERSION {
        return Err(ArcError::Refused(format!(
            "the excerpts of cycle {cycle} are version {}, and this binary knows only version \
             {EXCERPTS_VERSION}: it is too old to save them",
            file.version
        )));
    }
    file.version = EXCERPTS_VERSION;
    Ok(file)
}

fn save_file(dir: &Path, file: &Excerpts) -> Result<(), ArcError> {
    let json = serde_json::to_string_pretty(file)
        .map_err(|e| ArcError::Refused(format!("could not serialize {EXCERPTS_JSON}: {e}")))?;
    write_atomically(
        &dir.join(EXCERPTS_JSON),
        (json + "\n").as_bytes(),
        "excerpts",
    )
}

#[cfg(test)]
#[path = "excerpt_tests.rs"]
mod tests;
