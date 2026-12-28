//! How an arc or a sketch came about, and the talk while it was worked: an
//! excerpt of it, from the histories of the sessions its records name.
//!
//! **The caller names a record, never a session or a file.** It asks for one
//! entry of a cycle or for one sketch, and the sessions, the turns and the
//! pictures are worked out here from what those records say. A page cannot
//! use this to read a history of its choosing.
//!
//! **Privacy is asked now, of the ledger, for every session.** A private
//! session, or a session on a line any part of which is private, gives a
//! reason and nothing else: no words, no name, no id. One this instance holds
//! no row for cannot be vouched for, so its history is not read either.
//!
//! **Nothing is started and nothing is written.** The files are read with
//! [`tugcore::session_transcript::conversation`], whether the session is
//! open, closed or running.
//!
//! The answer has two halves. *How it came about* is the turns the sketch
//! names as its source, on through the turn that laid the arc out. *The work*
//! is each line of work that took the arc, from the instant it began it to the
//! landing, or to now. A turn in the first half is left out of the second.
//!
//! **What is sent is an excerpt, and it says what it leaves out.** Each half
//! shows the turns kept for it ([`tugarc_core::excerpt`]), or while nobody has
//! chosen any, the ones its records name. Every omission is a mark with its
//! count, and [`read_left_out`] answers with what one stands for. A kept turn
//! whose history is gone is sent from its copy.

use std::collections::{HashMap, HashSet};
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock};

use axum::extract::{ConnectInfo, Query, State};
use axum::http::StatusCode;
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE, X_CONTENT_TYPE_OPTIONS};
use axum::response::{IntoResponse, Response};
use base64::Engine as _;
use regex::Regex;
use serde::{Deserialize, Serialize};
use tugarc_core::cycle::{LinkStatus, link_log, link_status};
use tugarc_core::excerpt::{
    Checked, Choice, Half, Heard, HeardTurn, Pick as KeptPick, PickSubject, ShownHalf, ShownItem,
    ShownTurn, TurnAddress, ended_arc, entry_pick, left_out_items, shown_items, sketch_pick,
};
use tugcore::instance::Paths;
use tugcore::session_transcript::conversation::{
    Conversation, ConversationItem, ConversationTurn, Picture, PictureRef, conversation_str,
    read_picture,
};

use crate::external_sessions::parse_timestamp_millis;
use crate::fs_read::fs_error;
use crate::router::FeedRouter;
use crate::session_ledger::{SessionLedger, SessionStanding};

/// What the caller asks about: one entry of a cycle, or one sketch.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub(crate) enum Subject {
    Entry { cycle: String, n: u32 },
    Sketch { id: String },
}

/// Why a part, or some of it, could not be read.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Unreadable {
    /// The session is private.
    Private,
    /// The session is known and its history is no longer on disk.
    Missing,
    /// No record names a session, or this instance holds no row for it.
    Unrecorded,
}

/// The session a part is headed by.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(crate) struct PartSession {
    pub session_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub callsign: Option<String>,
    pub project_dir: String,
}

/// One turn, and which segment of the line holds it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PartTurn {
    pub session_id: String,
    pub turn: ConversationTurn,
}

/// What a sketch kept of its source, for a source that cannot be read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(crate) struct KeptWords {
    pub turn: u32,
    pub words: String,
}

/// One line of work's share of the conversation, whole.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct Part {
    /// Absent when no session may be named.
    pub session: Option<PartSession>,
    pub turns: Vec<PartTurn>,
    /// Set when the part, or one of the segments it runs over, could not be
    /// read. The turns that could be are still here.
    pub unreadable: Option<Unreadable>,
    pub kept: Vec<KeptWords>,
    /// The line is taking a turn on the arc now. The turn is not here: it is
    /// told whole when it has ended.
    pub working: bool,
}

impl Part {
    fn unreadable(why: Unreadable) -> Self {
        Part {
            unreadable: Some(why),
            ..Part::default()
        }
    }
}

/// The whole conversation, which an excerpt is taken from and never sent.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct WorkConversation {
    pub came_about: Vec<Part>,
    /// One part per line that worked the arc, in the order each began. Empty
    /// for a sketch, and for an arc that has not started.
    pub work: Vec<Part>,
}

// ── What the records say ─────────────────────────────────────────────────────

/// The turns a sketch names in one session, with the words it kept of them.
#[derive(Debug, Clone)]
struct Source {
    session: String,
    turns: Vec<(u32, Option<String>)>,
}

#[derive(Debug, Default)]
struct Records {
    sources: Vec<Source>,
    /// The session, and its turn, that stated the arc.
    stated: Option<(String, Option<u32>)>,
    arc: Option<ArcRecordRead>,
    /// What was chosen to be shown.
    pick: Option<KeptPick>,
    /// The pick was made after the arc's present ending, so its work is whole.
    work_picked: bool,
}

#[derive(Debug)]
struct ArcRecordRead {
    name: String,
    /// When its generation began, and when it ended if it has.
    began: Option<String>,
    ended: Option<String>,
    /// Each stage's session and the instant it was seated, oldest first.
    stages: Vec<(String, String)>,
    /// The arc log it was read from.
    log: PathBuf,
}

/// What the records say about `subject`, or `None` when there is no such one.
fn records_of(paths: &Paths, subject: &Subject) -> Option<Records> {
    let (cycle, n) = match subject {
        Subject::Sketch { id } => {
            let mut records = Records::default();
            add_sources(paths, id, &mut records.sources).then_some(())?;
            records.pick = sketch_pick(paths, id);
            return Some(records);
        }
        Subject::Entry { cycle, n } => (cycle, *n),
    };
    let (state, record) = tugarc_core::cycle::find_cycle(paths, cycle)
        .into_iter()
        .next()?;
    let entry = record.entry(n)?;
    let mut records = Records {
        stated: entry
            .stated_by
            .as_ref()
            .map(|by| (by.session.clone(), by.turn)),
        pick: entry_pick(&state, &record.id, n),
        ..Records::default()
    };
    for letter in &entry.from {
        if let Some(sketch) = record.sketches.iter().find(|s| s.letter == *letter) {
            add_sources(paths, &sketch.id, &mut records.sources);
        }
    }
    if let Some(link) = &entry.arc {
        let log_path = tugtool_core::paths::arc_log_path_at(paths, Path::new(&record.project_dir));
        let log = std::fs::read_to_string(&log_path).unwrap_or_default();
        let ended = ended_arc(log.as_str(), &record, &PickSubject::Entry { n });
        records.work_picked = ended.is_some()
            && records
                .pick
                .as_ref()
                .is_some_and(|p| p.made_from.ended == ended);
        let lines = link_log(&log, link);
        let began = link.created.clone();
        // An undone join is an arc that is running again.
        let ended = (link_status(&log, link) != LinkStatus::Open)
            .then(|| tugarc_core::log::arc_generations(lines, &link.name))
            .into_iter()
            .flatten()
            .find(|g| Some(&g.started_at) == began.as_ref())
            .and_then(|g| g.ended_at);
        records.arc = Some(ArcRecordRead {
            name: link.name.clone(),
            stages: tugarc_core::arc::generation_stages(lines, &link.name, began.as_deref())
                .into_iter()
                .map(|stage| (stage.session_id, stage.at))
                .collect(),
            began,
            ended,
            log: log_path,
        });
    }
    Some(records)
}

/// Add the turns sketch `id` came from, session by session. `false` when no
/// store holds the sketch.
fn add_sources(paths: &Paths, id: &str, into: &mut Vec<Source>) -> bool {
    let Some((_, sketch)) = tugarc_core::sketch::find_sketch(paths, id)
        .into_iter()
        .next()
    else {
        return false;
    };
    for named in tugarc_core::sketch::source_turns(&sketch) {
        let (session, turn, words) = (named.session, named.turn, named.words);
        let at = into.iter().position(|s| s.session == session);
        let source = match at {
            Some(at) => &mut into[at],
            None => {
                into.push(Source {
                    session,
                    turns: Vec::new(),
                });
                into.last_mut().expect("just pushed")
            }
        };
        match source.turns.iter_mut().find(|(t, _)| *t == turn) {
            Some((_, kept)) => *kept = kept.take().or(words),
            None => source.turns.push((turn, words)),
        }
    }
    true
}

// ── The histories ────────────────────────────────────────────────────────────

/// A session that may be read, by the id its row and its file wear.
#[derive(Debug, Clone)]
struct Seen {
    session: PartSession,
    line: String,
    path: PathBuf,
}

struct Histories<'a> {
    ledger: &'a SessionLedger,
    /// Each history read once, however many parts ask for it.
    read: HashMap<String, Option<Conversation>>,
    /// The segments a turn is being taken in now.
    working: HashSet<String>,
}

impl<'a> Histories<'a> {
    fn new(ledger: &'a SessionLedger) -> Self {
        Self {
            ledger,
            read: HashMap::new(),
            working: HashSet::new(),
        }
    }

    /// Whether `session` may be read here, and where it is.
    fn see(&self, session: &str) -> Result<Seen, Unreadable> {
        match self.ledger.session_standing(session) {
            SessionStanding::Private => Err(Unreadable::Private),
            SessionStanding::Unrecorded => Err(Unreadable::Unrecorded),
            SessionStanding::Public { line, row } => {
                let path = self
                    .ledger
                    .segment_history(&row.session_id, &row.project_dir)
                    .ok_or(Unreadable::Missing)?;
                Ok(Seen {
                    line: line.line_id,
                    path,
                    session: PartSession {
                        session_id: row.session_id,
                        callsign: line.tag,
                        project_dir: row.project_dir,
                    },
                })
            }
        }
    }

    /// The history of a session [`Self::see`] allowed, without the turn it is
    /// taking now; `None` when its file is gone.
    fn read(&mut self, seen: &Seen) -> Option<&Conversation> {
        let ledger = self.ledger;
        let working = &mut self.working;
        let id = &seen.session.session_id;
        self.read
            .entry(id.clone())
            .or_insert_with(|| {
                let text = std::fs::read_to_string(&seen.path).ok()?;
                let sent = ledger
                    .list_wheel_prompts_for_line(&seen.session.session_id)
                    .unwrap_or_default();
                let mut read = conversation_str(&text, &sent);
                // A history that stops inside a turn nobody is taking was cut
                // off there, and what it holds is all there will be.
                if ledger.turn_active(id) && read.keep_ended() {
                    working.insert(id.clone());
                }
                let rewound = rewound_records(&text);
                read.turns
                    .retain(|t| !t.record.as_ref().is_some_and(|r| rewound.contains(r)));
                Some(read)
            })
            .as_ref()
    }

    /// Every segment of `line`, oldest first, with when it was seated.
    fn segments(&self, line: &str) -> Vec<(String, i64)> {
        self.ledger
            .segments_of_line(line)
            .unwrap_or_default()
            .into_iter()
            .map(|s| (s.session_id, s.created_at))
            .collect()
    }
}

/// The records a rewind took off the live branch, by uuid. The file keeps
/// them; the Session card does not show them and neither does this.
fn rewound_records(text: &str) -> HashSet<String> {
    let records = crate::dead_branch::parse_chain_records(text);
    let dead = crate::dead_branch::compute_dead_entry_indices(&records);
    let uuid_at = |i: usize| records[i].as_ref().and_then(|r| r.uuid.clone());
    let live: HashSet<String> = (0..records.len())
        .filter(|i| !dead.contains(i))
        .filter_map(uuid_at)
        .collect();
    dead.iter()
        .filter_map(|i| uuid_at(*i))
        .filter(|uuid| !live.contains(uuid))
        .collect()
}

fn millis(stamp: Option<&str>) -> Option<i64> {
    stamp.and_then(parse_timestamp_millis)
}

/// The turn running at `at`, by its own first and last records. `None` when
/// none was, rather than the nearest one.
fn turn_running_at(read: &Conversation, at: i64) -> Option<usize> {
    read.turns
        .iter()
        .find(|t| {
            millis(t.opened_at.as_deref()).is_some_and(|opened| opened <= at)
                && millis(t.last_at.as_deref()).is_some_and(|last| at <= last)
        })
        .map(|t| t.number)
}

// ── The two halves ───────────────────────────────────────────────────────────

/// A session and the turns wanted of it, each range inclusive.
#[derive(Debug)]
struct Pick {
    session: String,
    ranges: Vec<(usize, usize)>,
    kept: Vec<KeptWords>,
}

/// Read `subject`'s conversation, or `None` when no such record exists.
pub(crate) fn read_work(
    paths: &Paths,
    ledger: &SessionLedger,
    subject: &Subject,
) -> Option<WorkConversation> {
    let records = records_of(paths, subject)?;
    Some(tell(&mut Histories::new(ledger), &records))
}

/// The conversation `records` lead to.
fn tell(histories: &mut Histories, records: &Records) -> WorkConversation {
    let came_about = came_about(histories, records);
    let told: HashSet<(String, usize)> = came_about
        .iter()
        .flat_map(|p| &p.turns)
        .map(|t| (t.session_id.clone(), t.turn.number))
        .collect();
    let told_records: HashSet<String> = came_about
        .iter()
        .flat_map(|p| &p.turns)
        .filter_map(|t| t.turn.record.clone())
        .collect();
    let mut work = records
        .arc
        .as_ref()
        .map(|arc| work_of(histories, arc))
        .unwrap_or_default();
    for part in &mut work {
        part.turns.retain(|t| {
            !told.contains(&(t.session_id.clone(), t.turn.number))
                && !t
                    .turn
                    .record
                    .as_ref()
                    .is_some_and(|r| told_records.contains(r))
        });
    }
    WorkConversation { came_about, work }
}

fn came_about(histories: &mut Histories, records: &Records) -> Vec<Part> {
    let mut picks: Vec<Pick> = records
        .sources
        .iter()
        .map(|source| Pick {
            // The id its row wears, so an alias and its session are one.
            session: histories
                .see(&source.session)
                .map_or(source.session.clone(), |s| s.session.session_id),
            ranges: source
                .turns
                .iter()
                .map(|(t, _)| (*t as usize, *t as usize))
                .collect(),
            kept: source
                .turns
                .iter()
                .filter_map(|(turn, words)| {
                    let words = words.clone()?;
                    Some(KeptWords { turn: *turn, words })
                })
                .collect(),
        })
        .collect();
    if let Some((session, turn)) = laid_out(histories, records) {
        carry_through(histories, &mut picks, session, turn);
    }
    if picks.is_empty() {
        return vec![Part::unreadable(Unreadable::Unrecorded)];
    }
    parts_of(histories, picks)
}

/// The turn that laid the arc out: the one its entry says stated it, else the
/// one that was running in a source's line of work when the arc began.
fn laid_out(histories: &mut Histories, records: &Records) -> Option<(String, Option<usize>)> {
    let began = records
        .arc
        .as_ref()
        .and_then(|a| millis(a.began.as_deref()));
    if let Some((session, turn)) = &records.stated {
        let Ok(seen) = histories.see(session) else {
            // It is named so that its part can say why it is not here.
            return Some((session.clone(), None));
        };
        let turn = turn.map(|t| t as usize).or_else(|| {
            let read = histories.read(&seen)?;
            turn_running_at(read, began?)
        });
        return turn.map(|t| (seen.session.session_id, Some(t)));
    }
    let began = began?;
    let mut asked = HashSet::new();
    for source in &records.sources {
        let Ok(seen) = histories.see(&source.session) else {
            continue;
        };
        for (segment, _) in histories.segments(&seen.line) {
            if !asked.insert(segment.clone()) {
                continue;
            }
            let Ok(seen) = histories.see(&segment) else {
                continue;
            };
            let turn = histories
                .read(&seen)
                .and_then(|read| turn_running_at(read, began));
            if turn.is_some() {
                return Some((segment, turn));
            }
        }
    }
    None
}

/// Carry the last source of the same line on through `turn` of `session`. A
/// turn on a line no source is on stands alone: nothing says where the talk
/// before it began.
fn carry_through(
    histories: &mut Histories,
    picks: &mut Vec<Pick>,
    session: String,
    turn: Option<usize>,
) {
    let after = |pick: &Pick| pick.ranges.iter().map(|r| r.1).max().unwrap_or(0) + 1;
    let alone = |session: String, ranges| Pick {
        session,
        ranges,
        kept: Vec::new(),
    };
    if let Some(pick) = picks.iter_mut().find(|p| p.session == session) {
        let from = after(pick);
        if let Some(turn) = turn.filter(|t| *t >= from) {
            pick.ranges.push((from, turn));
        }
        return;
    }
    let Some(turn) = turn else {
        picks.push(alone(session, Vec::new()));
        return;
    };
    let line = histories.see(&session).ok().map(|s| s.line);
    let segments: Vec<String> = line
        .iter()
        .flat_map(|line| histories.segments(line))
        .map(|(id, _)| id)
        .collect();
    let place = |id: &str| segments.iter().position(|s| s == id);
    let to = place(&session);
    let from = picks
        .iter()
        .enumerate()
        .filter_map(|(i, p)| Some((place(&p.session)?, i)))
        .filter(|(at, _)| Some(*at) < to)
        .max();
    let (Some((from, pick)), Some(to)) = (from, to) else {
        picks.push(alone(session, vec![(turn, turn)]));
        return;
    };
    let rest = after(&picks[pick]);
    let on: Vec<Option<Conversation>> = segments[from..=to]
        .iter()
        .map(|id| {
            let seen = histories.see(id).ok()?;
            histories.read(&seen).cloned()
        })
        .collect();
    let copied = |i: usize| {
        let later = on[i + 1..].iter().flatten();
        on[i].as_ref().is_some_and(|read| copied_into(read, later))
    };
    // The source's turns, and what came before them, as a fork's copy has them.
    let past: HashSet<&String> = on[0]
        .iter()
        .flat_map(|read| &read.turns)
        .filter(|t| t.number < rest)
        .filter_map(|t| t.record.as_ref())
        .collect();
    if !copied(0) {
        picks[pick].ranges.push((rest, usize::MAX));
    }
    let carried: Vec<Pick> = (1..on.len())
        .filter(|i| !copied(*i))
        .map(|i| {
            let first = on[i]
                .iter()
                .flat_map(|read| &read.turns)
                .filter(|t| t.record.as_ref().is_some_and(|r| past.contains(r)))
                .map(|t| t.number + 1)
                .max()
                .unwrap_or(1);
            let last = if from + i == to { turn } else { usize::MAX };
            alone(segments[from + i].clone(), vec![(first, last)])
        })
        .collect();
    picks.splice(pick + 1..pick + 1, carried);
}

/// Whether a later segment of its line holds a copy of `read`. A fork's file
/// opens with a copy of its parent's, so the later one tells those turns,
/// without the ones the fork left behind.
fn copied_into<'a>(read: &Conversation, mut later: impl Iterator<Item = &'a Conversation>) -> bool {
    let first = read.turns.first().and_then(|t| t.record.as_ref());
    first.is_some_and(|first| {
        later.any(|later| later.turns.iter().any(|t| t.record.as_ref() == Some(first)))
    })
}

/// The picks read, neighbours on one line as one part.
fn parts_of(histories: &mut Histories, picks: Vec<Pick>) -> Vec<Part> {
    let mut parts: Vec<(Option<String>, Part)> = Vec::new();
    for pick in picks {
        let seen = match histories.see(&pick.session) {
            Ok(seen) => seen,
            Err(why) => {
                let part = Part {
                    // Words a sketch kept are its own record, and stand
                    // unless the session is known to be private.
                    kept: if why == Unreadable::Private {
                        Vec::new()
                    } else {
                        pick.kept
                    },
                    ..Part::unreadable(why)
                };
                // Two sessions that say the same nothing say it once.
                if !(part.kept.is_empty() && parts.iter().any(|(_, p)| *p == part)) {
                    parts.push((None, part));
                }
                continue;
            }
        };
        let turns = histories.read(&seen).map(|read| {
            let wanted = |n: usize| pick.ranges.iter().any(|(a, b)| (*a..=*b).contains(&n));
            in_part(&seen, read.turns.iter().filter(|t| wanted(t.number)))
        });
        if parts.last().map(|(line, _)| line.as_ref()) != Some(Some(&seen.line)) {
            parts.push((Some(seen.line.clone()), Part::default()));
        }
        let part = &mut parts.last_mut().expect("just pushed").1;
        part.session = Some(seen.session);
        match turns {
            Some(turns) => part.turns.extend(turns),
            None => {
                part.unreadable = Some(Unreadable::Missing);
                part.kept.extend(pick.kept);
            }
        }
    }
    parts.into_iter().map(|(_, part)| part).collect()
}

fn in_part<'a>(seen: &Seen, turns: impl Iterator<Item = &'a ConversationTurn>) -> Vec<PartTurn> {
    turns
        .map(|turn| PartTurn {
            session_id: seen.session.session_id.clone(),
            turn: turn.clone(),
        })
        .collect()
}

/// One line that worked an arc, or why it is not said.
struct Line {
    who: Result<String, Unreadable>,
    began: Option<i64>,
    stages: Vec<String>,
}

/// Each line that worked `arc`, in the order it began.
fn lines_of(histories: &Histories, arc: &ArcRecordRead) -> Vec<Line> {
    let mut lines: Vec<Line> = Vec::new();
    for (i, (session, at)) in arc.stages.iter().enumerate() {
        let seen = histories.see(session);
        let id = seen
            .as_ref()
            .map_or(session.clone(), |s| s.session.session_id.clone());
        let who = seen.map(|s| s.line);
        match lines.iter_mut().find(|l| l.who == who) {
            Some(line) => line.stages.push(id),
            None => lines.push(Line {
                who,
                // The arc's own start stands for its first stage.
                began: millis(arc.began.as_deref().filter(|_| i == 0).or(Some(at))),
                stages: vec![id],
            }),
        }
    }
    lines
}

fn work_of(histories: &mut Histories, arc: &ArcRecordRead) -> Vec<Part> {
    if arc.stages.is_empty() {
        return vec![Part::unreadable(Unreadable::Unrecorded)];
    }
    lines_of(histories, arc)
        .into_iter()
        .map(|line| match &line.who {
            Err(why) => Part::unreadable(*why),
            Ok(id) => line_part(histories, arc, id, &line),
        })
        .collect()
}

/// Whether an instant is in `line`'s share of `arc`.
fn within(arc: &ArcRecordRead, line: &Line) -> impl Fn(i64) -> bool + use<> {
    let (began, ended) = (line.began, millis(arc.ended.as_deref()));
    move |at| began.is_none_or(|b| at >= b) && ended.is_none_or(|e| at <= e)
}

/// The segments of line `id` that hold its share of `arc`, oldest first:
/// every one a stage ran in or that the line moved onto meanwhile.
fn segments_on(histories: &Histories, arc: &ArcRecordRead, id: &str, line: &Line) -> Vec<Seen> {
    let within = within(arc, line);
    histories
        .segments(id)
        .into_iter()
        .filter(|(segment, seated)| line.stages.contains(segment) || within(*seated))
        .filter_map(|(segment, _)| histories.see(&segment).ok())
        .collect()
}

/// What a reader following a running arc watches.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Followed {
    /// The arc log, which says where the arc moves on to and when it ends.
    pub log: PathBuf,
    /// The histories of the segments working it, oldest first.
    pub histories: Vec<PathBuf>,
}

/// What to watch for `subject`'s work, or `None` when it is no running arc.
pub(crate) fn followed(
    paths: &Paths,
    ledger: &SessionLedger,
    subject: &Subject,
) -> Option<Followed> {
    let arc = records_of(paths, subject)?
        .arc
        .filter(|arc| arc.ended.is_none())?;
    let histories = Histories::new(ledger);
    let files = lines_of(&histories, &arc)
        .iter()
        .filter_map(|line| Some((line.who.as_ref().ok()?, line)))
        .flat_map(|(id, line)| segments_on(&histories, &arc, id, line))
        .map(|seen| seen.path)
        .collect();
    Some(Followed {
        log: arc.log,
        histories: files,
    })
}

/// One line's share of the work.
fn line_part(histories: &mut Histories, arc: &ArcRecordRead, id: &str, line: &Line) -> Part {
    let began = line.began;
    let within = within(arc, line);
    let mut part = Part::default();
    let mut read: Vec<(Seen, Conversation)> = Vec::new();
    for seen in segments_on(histories, arc, id, line) {
        part.session = Some(seen.session.clone());
        match histories.read(&seen).cloned() {
            Some(history) => read.push((seen, history)),
            None => part.unreadable = Some(Unreadable::Missing),
        }
    }
    let copied = |i: usize| copied_into(&read[i].1, read[i + 1..].iter().map(|(_, later)| later));
    for (i, (seen, history)) in read.iter().enumerate() {
        if copied(i) {
            continue;
        }
        // The turn running when the arc began is the work's only when it is
        // the arc's own stage. Otherwise it is the talk that opened the arc.
        let opening = began.and_then(|at| turn_running_at(history, at));
        let turns = history.turns.iter().filter(|t| {
            let opened = millis(t.opened_at.as_deref());
            opened.is_some_and(&within) || (Some(t.number) == opening && opens_stage(t, &arc.name))
        });
        part.turns.extend(in_part(seen, turns));
    }
    part.working = arc.ended.is_none()
        && read
            .last()
            .is_some_and(|(seen, _)| histories.working.contains(&seen.session.session_id));
    part
}

fn opens_stage(turn: &ConversationTurn, name: &str) -> bool {
    turn.items
        .iter()
        .any(|item| matches!(item, ConversationItem::Stage { arc, .. } if arc == name))
}

/// A picture of `subject`'s conversation. `None` alike for one that does not
/// exist and one in a turn the conversation does not hold.
pub(crate) fn read_work_picture(
    paths: &Paths,
    ledger: &SessionLedger,
    subject: &Subject,
    session: &str,
    picture: &PictureRef,
) -> Option<Picture> {
    let work = read_work(paths, ledger, subject)?;
    let shown = work
        .came_about
        .iter()
        .chain(&work.work)
        .flat_map(|part| &part.turns)
        .filter(|turn| turn.session_id == session)
        .flat_map(|turn| &turn.turn.items)
        .any(|item| matches!(item, ConversationItem::Picture { picture: p, .. } if p == picture));
    if !shown {
        return None;
    }
    let seen = Histories::new(ledger).see(session).ok()?;
    read_picture(&seen.path, picture)
}

// ── The excerpt ──────────────────────────────────────────────────────────────

/// The turns between two shown ones that are not shown.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub(crate) struct Gap {
    /// How many there are.
    pub turns: usize,
    /// How many of them are in a history that is no longer on disk.
    #[serde(skip_serializing_if = "is_zero")]
    pub gone: usize,
    /// Where the rest are: what [`read_left_out`] is asked for, in order.
    pub spans: Vec<Span>,
}

/// Turns `first` to `last` of one session, all of them in the gap.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(crate) struct Span {
    pub session_id: String,
    pub first: usize,
    pub last: usize,
}

fn is_zero(n: &usize) -> bool {
    *n == 0
}

impl Gap {
    fn add(&mut self, turn: &PartTurn) {
        let number = turn.turn.number;
        self.turns += 1;
        match self.spans.last_mut() {
            Some(span) if span.session_id == turn.session_id && span.last + 1 == number => {
                span.last = number;
            }
            _ => self.spans.push(Span {
                session_id: turn.session_id.clone(),
                first: number,
                last: number,
            }),
        }
    }

    fn add_gone(&mut self, turns: usize) {
        self.turns += turns;
        self.gone += turns;
    }

    /// The gap gathered so far, leaving none.
    fn take(&mut self) -> Option<Gap> {
        let gap = std::mem::take(self);
        (gap.turns > 0).then_some(gap)
    }
}

/// A turn as it is shown: the user's words and the answer, with a mark
/// wherever anything between was left out.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(crate) struct ExcerptTurn {
    /// The segment that holds it: what a link to the turn and a request for
    /// one of its pictures both name.
    pub session_id: String,
    pub number: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub record: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub opened_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub left_out_before: Option<Gap>,
    /// Its history is no longer on disk and this is the copy that was kept,
    /// so nothing its marks stand for can be read.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub gone: bool,
    pub items: Vec<ShownItem>,
}

impl ExcerptTurn {
    fn of(turn: &PartTurn, items: Vec<ShownItem>) -> Self {
        ExcerptTurn {
            session_id: turn.session_id.clone(),
            number: turn.turn.number,
            record: turn.turn.record.clone(),
            opened_at: turn.turn.opened_at.clone(),
            last_at: turn.turn.last_at.clone(),
            model: turn.turn.model.clone(),
            left_out_before: None,
            gone: false,
            items,
        }
    }
}

/// What is shown of one line of work's share: a [`Part`], with gaps.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub(crate) struct ExcerptPart {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session: Option<PartSession>,
    pub turns: Vec<ExcerptTurn>,
    /// What is not shown after the last shown turn, or of the whole part when
    /// none is.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub left_out_after: Option<Gap>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unreadable: Option<Unreadable>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub kept: Vec<KeptWords>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub working: bool,
}

/// One picture, and the turn it was shown in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(crate) struct ExcerptPicture {
    pub half: Half,
    pub session_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub callsign: Option<String>,
    pub number: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub record: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub opened_at: Option<String>,
    /// Always a [`ConversationItem::Picture`].
    pub picture: ConversationItem,
}

/// The whole answer.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub(crate) struct Excerpt {
    pub came_about: Vec<ExcerptPart>,
    /// When the turns kept for how it came about were chosen, while they are
    /// what is shown: how the page tells a newer choice from more said, and
    /// leaves what is being read alone.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub came_about_picked: Option<String>,
    pub work: Vec<ExcerptPart>,
    /// Every picture of the conversation, those in turns not shown included:
    /// the recap shows the work's, whichever turns were chosen.
    pub pictures: Vec<ExcerptPicture>,
}

/// Read the excerpt of `subject`'s conversation, or `None` when no such
/// record exists.
pub(crate) fn read_excerpt(
    paths: &Paths,
    ledger: &SessionLedger,
    subject: &Subject,
) -> Option<Excerpt> {
    let records = records_of(paths, subject)?;
    Some(choose(&mut Histories::new(ledger), &records).lay_out())
}

/// A turn by its session and its number there.
type TurnKey = (String, usize);

fn key(turn: &PartTurn) -> TurnKey {
    (turn.session_id.clone(), turn.turn.number)
}

/// How many turns once stood unshown in a half and are gone from disk.
#[derive(Debug, Default)]
struct Swept {
    before: HashMap<TurnKey, usize>,
    after: usize,
}

/// The conversation, and which turns of it are shown.
struct Chosen {
    /// The conversation as its histories tell it, with the copy of each kept
    /// turn whose history is gone put back in its place.
    told: WorkConversation,
    /// What those copies show.
    copies: HashMap<TurnKey, Vec<ShownItem>>,
    checked: Checked,
    came_about_picked: Option<String>,
    came_about_swept: Swept,
    work_swept: Swept,
}

/// Choose what is shown: the turns kept for each half, or where none are, the
/// ones the records name.
///
/// **No model has a part in the second.** They are the turn that laid the arc
/// out, the sketch's sources, and the first turn of each session that worked
/// the arc. Work that has gone on since a pick was made is always shown so,
/// and a running arc's with it. Either way the turns the recap quotes come
/// first, the last answer among them, so a link from the recap always lands.
fn choose(histories: &mut Histories, records: &Records) -> Chosen {
    let mut told = tell(histories, records);
    let mut copies = HashMap::new();
    let pick = records.pick.as_ref();
    let mut kept = |half, parts: &mut Vec<Part>, kept: Option<&ShownHalf>| {
        let Some(kept) = kept else {
            return (Vec::new(), Swept::default());
        };
        let found = find_kept(histories, half, parts, kept, &mut copies);
        let swept = swept(parts, kept, &found);
        (found.into_iter().flatten().collect(), swept)
    };
    let (mut chosen, came_about_swept) = kept(
        Half::CameAbout,
        &mut told.came_about,
        pick.map(|p| &p.came_about),
    );
    let (mut work, work_swept) = kept(
        Half::Work,
        &mut told.work,
        pick.filter(|_| records.work_picked).map(|p| &p.work),
    );
    let came_about_picked = pick.filter(|_| !chosen.is_empty()).map(|p| p.at.clone());
    if chosen.is_empty() {
        chosen = named_turns(histories, records);
    }
    if work.is_empty() {
        work = first_turns(&told.work);
    }
    chosen.extend(work);
    let checked = Choice {
        heard: &heard(&told),
        always: &always_shown(&told),
        chosen: &chosen,
        reasons: &[],
        stands: &[],
    }
    .check();
    Chosen {
        told,
        copies,
        checked,
        came_about_picked,
        came_about_swept,
        work_swept,
    }
}

/// Where each turn of `kept` stands in `parts` now. One whose history is gone
/// is put back from its copy. `None` for one that may not be shown: its
/// session is private now, or not on record, or its history no longer tells it.
fn find_kept(
    histories: &mut Histories,
    half: Half,
    parts: &mut Vec<Part>,
    kept: &ShownHalf,
    copies: &mut HashMap<TurnKey, Vec<ShownItem>>,
) -> Vec<Option<TurnAddress>> {
    let mut found = Vec::new();
    for one in &kept.turns {
        // By its record too: a fork's history tells its parent's turns.
        let here = parts.iter().flat_map(|part| &part.turns).find(|turn| {
            (turn.session_id == one.session && turn.turn.number == one.turn)
                || (one.record.is_some() && turn.turn.record == one.record)
        });
        if let Some(turn) = here {
            found.push(Some(address(half, turn)));
            continue;
        }
        let gone = histories
            .see(&one.session)
            .ok()
            .filter(|seen| histories.read(seen).is_none());
        found.push(gone.map(|seen| {
            let turn = copied_turn(&seen, one);
            let at = address(half, &turn);
            copies.insert(key(&turn), one.items.clone());
            put_back(histories, parts, seen, turn);
            at
        }));
    }
    found
}

/// A kept turn as its history told it, but for what was left out.
fn copied_turn(seen: &Seen, kept: &ShownTurn) -> PartTurn {
    let items = kept.items.iter().filter_map(|item| {
        Some(match item.clone() {
            ShownItem::Said { text } => ConversationItem::Said { text },
            ShownItem::Stage { stage, arc, step } => ConversationItem::Stage { stage, arc, step },
            ShownItem::Landing { text } => ConversationItem::Landing { text },
            ShownItem::Prose { text } => ConversationItem::Prose { text },
            ShownItem::Picture {
                picture,
                media_type,
                pasted,
            } => ConversationItem::Picture {
                picture,
                media_type,
                pasted,
            },
            ShownItem::LeftOut { .. } => return None,
        })
    });
    PartTurn {
        session_id: seen.session.session_id.clone(),
        turn: ConversationTurn {
            number: kept.turn,
            record: kept.record.clone(),
            opened_at: kept.opened_at.clone(),
            last_at: kept.last_at.clone(),
            model: kept.model.clone(),
            items: items.collect(),
        },
    }
}

/// Put `turn` where it stood in its line's part, by its segment and number.
fn put_back(histories: &Histories, parts: &mut Vec<Part>, seen: Seen, turn: PartTurn) {
    let on_line = |part: &Part| {
        let session = part.session.as_ref().map(|s| &s.session_id);
        session.is_some_and(|id| histories.see(id).is_ok_and(|s| s.line == seen.line))
    };
    // A line may have several parts, and the one it is gone from says so.
    let at = parts
        .iter()
        .position(|part| part.unreadable.is_some() && on_line(part))
        .or_else(|| parts.iter().position(on_line));
    let part = match at {
        Some(at) => &mut parts[at],
        None => {
            parts.push(Part {
                session: Some(seen.session.clone()),
                ..Part::unreadable(Unreadable::Missing)
            });
            parts.last_mut().expect("just pushed")
        }
    };
    let segments = histories.segments(&seen.line);
    let place = |turn: &PartTurn| {
        let segment = segments.iter().position(|(id, _)| *id == turn.session_id);
        (segment, turn.turn.number)
    };
    let after = part.turns.partition_point(|one| place(one) < place(&turn));
    // The sketch's words of a turn are not shown beside the turn itself.
    part.kept.retain(|kept| {
        kept.turn as usize != turn.turn.number
            || !turn.turn.items.iter().any(|item| {
                matches!(item, ConversationItem::Said { text } if text.contains(kept.words.trim()))
            })
    });
    part.turns.insert(after, turn);
}

/// How many of the turns that stood between those of `kept` are no longer
/// told. Nothing is said of it unless a history is gone, nor while a session
/// of this half may not be spoken of, since the missing may be its turns.
fn swept(parts: &[Part], kept: &ShownHalf, found: &[Option<TurnAddress>]) -> Swept {
    let mut out = Swept::default();
    let why = |why| parts.iter().any(|part| part.unreadable == Some(why));
    if !why(Unreadable::Missing) || why(Unreadable::Private) || why(Unreadable::Unrecorded) {
        return out;
    }
    let told: Vec<TurnKey> = parts.iter().flat_map(|p| &p.turns).map(key).collect();
    // The place after the last kept turn; `None` past one that is not found.
    let mut from = Some(0);
    for (one, address) in kept.turns.iter().zip(found) {
        let at = address.as_ref().and_then(|address| {
            told.iter()
                .position(|(session, turn)| *session == address.session && *turn == address.turn)
        });
        if let (Some(from), Some(at)) = (from, at)
            && let Some(still) = at.checked_sub(from)
        {
            let gone = one.left_out_before.saturating_sub(still);
            out.before.insert(told[at].clone(), gone);
        }
        from = at.map(|at| at + 1);
    }
    if let Some(from) = from {
        out.after = kept.left_out_after.saturating_sub(told.len() - from);
    }
    out
}

impl Chosen {
    fn lay_out(self) -> Excerpt {
        let pictures = [
            (Half::CameAbout, &self.told.came_about),
            (Half::Work, &self.told.work),
        ]
        .into_iter()
        .flat_map(|(half, parts)| parts.iter().map(move |part| (half, part)))
        .flat_map(|(half, part)| part.turns.iter().map(move |turn| (half, part, turn)))
        // A copy only names its pictures, and their bytes went with the history.
        .filter(|(_, _, turn)| !self.copies.contains_key(&key(turn)))
        .flat_map(|(half, part, turn)| {
            turn.turn
                .items
                .iter()
                .filter(|item| matches!(item, ConversationItem::Picture { .. }))
                .map(move |item| ExcerptPicture {
                    half,
                    session_id: turn.session_id.clone(),
                    callsign: part.session.as_ref().and_then(|s| s.callsign.clone()),
                    number: turn.turn.number,
                    record: turn.turn.record.clone(),
                    opened_at: turn.turn.opened_at.clone(),
                    picture: item.clone(),
                })
        })
        .collect();
        let Checked {
            came_about, work, ..
        } = self.checked;
        Excerpt {
            came_about_picked: self.came_about_picked,
            came_about: lay_out_half(
                self.told.came_about,
                came_about,
                &self.copies,
                self.came_about_swept,
            ),
            work: lay_out_half(self.told.work, work, &self.copies, self.work_swept),
            pictures,
        }
    }
}

/// Each part with the turns of it that are shown, and a gap for the rest.
fn lay_out_half(
    parts: Vec<Part>,
    shown: ShownHalf,
    copies: &HashMap<TurnKey, Vec<ShownItem>>,
    swept: Swept,
) -> Vec<ExcerptPart> {
    let mut shown: HashMap<TurnKey, Vec<ShownItem>> = shown
        .turns
        .into_iter()
        .map(|turn| ((turn.session, turn.turn), turn.items))
        .collect();
    let last = parts.len().saturating_sub(1);
    parts
        .into_iter()
        .enumerate()
        .map(|(i, part)| {
            let mut gap = Gap::default();
            let mut turns = Vec::new();
            for turn in &part.turns {
                let key = key(turn);
                gap.add_gone(swept.before.get(&key).copied().unwrap_or(0));
                let copy = copies.get(&key);
                match shown.remove(&key) {
                    Some(items) => turns.push(ExcerptTurn {
                        left_out_before: gap.take(),
                        gone: copy.is_some(),
                        ..ExcerptTurn::of(turn, copy.cloned().unwrap_or(items))
                    }),
                    None if copy.is_some() => gap.add_gone(1),
                    None => gap.add(turn),
                }
            }
            if i == last {
                gap.add_gone(swept.after);
            }
            ExcerptPart {
                session: part.session,
                turns,
                left_out_after: gap.take(),
                unreadable: part.unreadable,
                kept: part.kept,
                working: part.working,
            }
        })
        .collect()
}

/// What one mark stands for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub(crate) enum LeftOut {
    /// The turns of one span of a gap, each as a shown turn is.
    Turns { turns: Vec<ExcerptTurn> },
    /// The passages and the calls left out at a mark inside a turn.
    Items { items: Vec<ConversationItem> },
    /// It can no longer be read here: its history is gone, or its session was
    /// made private. Which of them is not said, since the caller names the
    /// session.
    Gone,
}

/// Read what a mark in `subject`'s conversation stands for: the turns of
/// `span`, or the mark numbered `mark` in its first turn. Only turns the
/// conversation holds are answered with, whatever is asked for. `None` when
/// no such record exists.
pub(crate) fn read_left_out(
    paths: &Paths,
    ledger: &SessionLedger,
    subject: &Subject,
    span: &Span,
    mark: Option<usize>,
) -> Option<LeftOut> {
    let told = read_work(paths, ledger, subject)?;
    let mut turns = told
        .came_about
        .iter()
        .chain(&told.work)
        .flat_map(|part| &part.turns)
        .filter(|turn| turn.session_id == span.session_id)
        .filter(|turn| (span.first..=span.last).contains(&turn.turn.number));
    if let Some(mark) = mark {
        let items = turns.next().and_then(|t| left_out_items(&t.turn, mark));
        return Some(items.map_or(LeftOut::Gone, |items| LeftOut::Items { items }));
    }
    let turns: Vec<ExcerptTurn> = turns
        .map(|turn| ExcerptTurn::of(turn, shown_items(&turn.turn)))
        .collect();
    Some(if turns.is_empty() {
        LeftOut::Gone
    } else {
        LeftOut::Turns { turns }
    })
}

/// The conversation of one entry or sketch, put before whoever is to choose
/// from it.
#[derive(Debug, Clone, Default)]
pub(crate) struct Offer {
    /// Every turn that may be chosen, each still to be marked unread by a
    /// reader that is not shown it.
    pub heard: Heard,
    /// The turns shown whoever chooses.
    pub always: Vec<TurnAddress>,
    /// The turns the records name, which would be shown if nobody chose: what
    /// a reader with room for only some of them reads first.
    pub named: Vec<TurnAddress>,
    /// The halves that are not offered, since a history their kept turns came
    /// from is gone and what was kept is all there will be.
    pub stands: Vec<Half>,
    /// A session the records name has no row in this ledger. Records are
    /// shared by every Tug on the machine and ledgers are not, so another one
    /// may hold it.
    pub unknown_here: bool,
}

/// What there is to choose from for `subject`, or `None` when no such record
/// exists. The work of an arc that is still running is not offered: it is
/// chosen from once, when it is whole.
pub(crate) fn offer(paths: &Paths, ledger: &SessionLedger, subject: &Subject) -> Option<Offer> {
    let records = records_of(paths, subject)?;
    let histories = &mut Histories::new(ledger);
    let sources = records.sources.iter().map(|s| &s.session);
    let stated = records.stated.iter().map(|(session, _)| session);
    let stages = records.arc.iter().flat_map(|arc| &arc.stages);
    let unknown_here = sources
        .chain(stated)
        .chain(stages.map(|(session, _)| session))
        .any(|session| matches!(histories.see(session), Err(Unreadable::Unrecorded)));
    let mut told = tell(histories, &records);
    if records.arc.as_ref().is_some_and(|arc| arc.ended.is_none()) {
        told.work.clear();
    }
    let mut stands = Vec::new();
    if let Some(pick) = &records.pick {
        let halves = [
            (Half::CameAbout, &pick.came_about, &mut told.came_about),
            (Half::Work, &pick.work, &mut told.work),
        ];
        for (half, kept, parts) in halves {
            let gone = kept.turns.iter().any(|turn| {
                histories
                    .see(&turn.session)
                    .is_ok_and(|seen| histories.read(&seen).is_none())
            });
            if gone {
                stands.push(half);
                parts.clear();
            }
        }
    }
    let mut named = if stands.contains(&Half::CameAbout) {
        Vec::new()
    } else {
        named_turns(histories, &records)
    };
    named.extend(first_turns(&told.work));
    Some(Offer {
        heard: heard(&told),
        always: always_shown(&told),
        named,
        stands,
        unknown_here,
    })
}

/// `told` as what a choice is made from, all of it open to be chosen.
fn heard(told: &WorkConversation) -> Heard {
    let half = |parts: &[Part]| {
        parts
            .iter()
            .flat_map(|part| &part.turns)
            .map(|turn| HeardTurn {
                session: turn.session_id.clone(),
                turn: turn.turn.clone(),
                read: true,
            })
            .collect()
    };
    Heard {
        came_about: half(&told.came_about),
        work: half(&told.work),
        private: Vec::new(),
    }
}

fn address(half: Half, turn: &PartTurn) -> TurnAddress {
    TurnAddress {
        half,
        session: turn.session_id.clone(),
        turn: turn.turn.number,
    }
}

/// The turns the records name for how the work came about: the one that laid
/// the arc out, which every other led to, then the sketch's sources.
fn named_turns(histories: &mut Histories, records: &Records) -> Vec<TurnAddress> {
    let laid_out = laid_out(histories, records)
        .and_then(|(session, turn)| Some((session, turn?)))
        .into_iter();
    let sources = records.sources.iter().flat_map(|source| {
        // The id its row wears, as the told turns have it.
        let session = histories
            .see(&source.session)
            .map_or(source.session.clone(), |s| s.session.session_id);
        source
            .turns
            .iter()
            .map(move |(turn, _)| (session.clone(), *turn as usize))
    });
    let mut named: Vec<TurnAddress> = Vec::new();
    for (session, turn) in laid_out.chain(sources) {
        let one = TurnAddress {
            half: Half::CameAbout,
            session,
            turn,
        };
        if !named.contains(&one) {
            named.push(one);
        }
    }
    named
}

/// The first turn of each session that worked the arc, passing over one that
/// holds no words to show.
fn first_turns(work: &[Part]) -> Vec<TurnAddress> {
    let mut sessions: HashSet<&str> = HashSet::new();
    work.iter()
        .flat_map(|part| &part.turns)
        .filter(|turn| {
            turn.turn.items.iter().any(|item| {
                matches!(
                    item,
                    ConversationItem::Said { .. } | ConversationItem::Prose { .. }
                )
            })
        })
        .filter(|turn| sessions.insert(&turn.session_id))
        .map(|turn| address(Half::Work, turn))
        .collect()
}

/// The turns shown whoever chooses: the first thing the user said on the way
/// to the work, and the last answer on it. They are the turns the page's recap
/// quotes (`arc-recap.ts`), which links to each where it stands, so the two
/// rules are held to one fixture, `recap-turns.json`.
fn always_shown(told: &WorkConversation) -> Vec<TurnAddress> {
    let wanted = first_said(&told.came_about).map(|turn| address(Half::CameAbout, turn));
    let last = last_answer(&told.work).map(|turn| address(Half::Work, turn));
    wanted.into_iter().chain(last).collect()
}

/// A command that carries no words of the user's: `/compact`, or
/// `/arc live-list @briefs/live-list-brief.md`.
static BARE_COMMAND: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^/\S+(\s+[A-Za-z0-9_-]+)?(\s+@\S+)*$").expect("the pattern is well formed")
});

/// The turn that holds the first words of the user's own. `None` as well when
/// those are words a sketch kept, which stand in no turn.
fn first_said(came_about: &[Part]) -> Option<&PartTurn> {
    let quotable = |text: &str| !BARE_COMMAND.is_match(text.trim()) && has_unfenced(text);
    for part in came_about {
        if part.unreadable == Some(Unreadable::Private) {
            continue;
        }
        if part.kept.iter().any(|kept| quotable(&kept.words)) {
            return None;
        }
        let said = part.turns.iter().find(|turn| {
            turn.turn
                .items
                .iter()
                .any(|item| matches!(item, ConversationItem::Said { text } if quotable(text)))
        });
        if said.is_some() {
            return said;
        }
    }
    None
}

/// Whether `text` has a line outside its fenced blocks, which is all the
/// recap quotes from.
fn has_unfenced(text: &str) -> bool {
    let mut open: Option<&str> = None;
    for line in text.split('\n') {
        let line = line.trim();
        let mark = line.chars().next().filter(|c| matches!(c, '`' | '~'));
        let run = mark.map_or(0, |mark| line.chars().take_while(|c| *c == mark).count());
        let fence = (run >= 3).then(|| &line[..run]);
        match (open, fence) {
            (Some(opened), Some(fence)) if fence == line && fence.starts_with(opened) => {
                open = None;
            }
            (Some(_), _) => {}
            (None, Some(_)) => open = fence,
            (None, None) if !line.is_empty() => return true,
            (None, None) => {}
        }
    }
    false
}

/// The newest turn in which the model said something. Lines that worked an arc
/// side by side are parts one after another, so the last in order need not be
/// the newest; one with no time holds its place after those before it.
fn last_answer(work: &[Part]) -> Option<&PartTurn> {
    let opened = |turn: &PartTurn| millis(turn.turn.opened_at.as_deref());
    work.iter()
        .flat_map(|part| &part.turns)
        .filter(|turn| {
            turn.turn.items.iter().any(
                |item| matches!(item, ConversationItem::Prose { text } if !text.trim().is_empty()),
            )
        })
        .reduce(|best, one| match (opened(best), opened(one)) {
            (Some(newest), Some(at)) if at < newest => best,
            _ => one,
        })
}

// ── The routes ───────────────────────────────────────────────────────────────

/// `?cycle=<id>&entry=<n>` or `?sketch=<id>`.
#[derive(Debug, Deserialize)]
pub(crate) struct SubjectQuery {
    cycle: Option<String>,
    entry: Option<u32>,
    sketch: Option<String>,
}

impl SubjectQuery {
    fn subject(self) -> Option<Subject> {
        match (self.cycle, self.entry, self.sketch) {
            (Some(cycle), Some(n), None) => Some(Subject::Entry { cycle, n }),
            (None, None, Some(id)) => Some(Subject::Sketch { id }),
            _ => None,
        }
    }
}

/// The subject again, with the picture: its turn's session, and its reference.
#[derive(Debug, Deserialize)]
pub(crate) struct PictureQuery {
    cycle: Option<String>,
    entry: Option<u32>,
    sketch: Option<String>,
    session: String,
    picture: PictureRef,
}

/// The subject again, with the turns of one session that a mark stands for,
/// or a turn and which of its own marks.
#[derive(Debug, Deserialize)]
pub(crate) struct LeftOutQuery {
    cycle: Option<String>,
    entry: Option<u32>,
    sketch: Option<String>,
    session: String,
    first: usize,
    last: usize,
    mark: Option<usize>,
}

/// `GET /api/conversation`: the excerpt, as JSON. `404` when no record
/// answers to the subject; a session that cannot be read is an answer.
pub(crate) async fn get_conversation(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    State(router): State<FeedRouter>,
    Query(query): Query<SubjectQuery>,
) -> Response {
    let (ledger, subject) = match admitted(addr, &router, query) {
        Ok(admitted) => admitted,
        Err((status, error)) => return refused(status, error),
    };
    answer(move || read_excerpt(&Paths::from_env(), &ledger, &subject)).await
}

/// `GET /api/conversation/left-out`: what one mark of the excerpt stands for.
/// What can no longer be read is an answer too.
pub(crate) async fn get_left_out(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    State(router): State<FeedRouter>,
    Query(query): Query<LeftOutQuery>,
) -> Response {
    let LeftOutQuery {
        cycle,
        entry,
        sketch,
        session,
        first,
        last,
        mark,
    } = query;
    let subject = SubjectQuery {
        cycle,
        entry,
        sketch,
    };
    let (ledger, subject) = match admitted(addr, &router, subject) {
        Ok(admitted) => admitted,
        Err((status, error)) => return refused(status, error),
    };
    let span = Span {
        session_id: session,
        first,
        last,
    };
    answer(move || read_left_out(&Paths::from_env(), &ledger, &subject, &span, mark)).await
}

/// What `read` finds, as JSON that nothing keeps, read off the runtime.
async fn answer<T: Serialize + Send + 'static>(
    read: impl FnOnce() -> Option<T> + Send + 'static,
) -> Response {
    match tokio::task::spawn_blocking(read).await {
        Ok(Some(found)) => ([(CACHE_CONTROL, "no-store")], axum::Json(found)).into_response(),
        Ok(None) => refused(StatusCode::NOT_FOUND, "not_found"),
        Err(_) => refused(StatusCode::INTERNAL_SERVER_ERROR, "internal"),
    }
}

/// `GET /api/conversation/picture`: one picture's bytes. Never cached, so a
/// session made private takes its pictures with it.
pub(crate) async fn get_conversation_picture(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    State(router): State<FeedRouter>,
    Query(query): Query<PictureQuery>,
) -> Response {
    let PictureQuery {
        cycle,
        entry,
        sketch,
        session,
        picture,
    } = query;
    let subject = SubjectQuery {
        cycle,
        entry,
        sketch,
    };
    let (ledger, subject) = match admitted(addr, &router, subject) {
        Ok(admitted) => admitted,
        Err((status, error)) => return refused(status, error),
    };
    let read = move || {
        let paths = Paths::from_env();
        let held = read_work_picture(&paths, &ledger, &subject, &session, &picture)?;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(held.base64)
            .ok()?;
        Some((held.media_type, bytes))
    };
    match tokio::task::spawn_blocking(read).await {
        Ok(Some((media_type, bytes))) => (
            [
                (CONTENT_TYPE, media_type.as_str()),
                (CACHE_CONTROL, "no-store"),
                (X_CONTENT_TYPE_OPTIONS, "nosniff"),
            ],
            bytes,
        )
            .into_response(),
        Ok(None) => refused(StatusCode::NOT_FOUND, "not_found"),
        Err(_) => refused(StatusCode::INTERNAL_SERVER_ERROR, "internal"),
    }
}

/// The ledger and the subject, for a request that may be answered at all.
fn admitted(
    addr: SocketAddr,
    router: &FeedRouter,
    query: SubjectQuery,
) -> Result<(Arc<SessionLedger>, Subject), (StatusCode, &'static str)> {
    if !addr.ip().is_loopback() {
        return Err((StatusCode::FORBIDDEN, "forbidden"));
    }
    let subject = query
        .subject()
        .ok_or((StatusCode::BAD_REQUEST, "bad_request"))?;
    let ledger = router
        .supervisor
        .as_ref()
        .and_then(|s| s.session_ledger.clone())
        .ok_or((StatusCode::SERVICE_UNAVAILABLE, "no_ledger"))?;
    Ok((ledger, subject))
}

fn refused(status: StatusCode, error: &str) -> Response {
    let (status, body) = fs_error(status, error);
    (status, axum::Json(body)).into_response()
}

#[cfg(test)]
#[path = "work_conversation_tests.rs"]
mod tests;
