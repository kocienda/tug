//! How an arc or a sketch came about, and the talk while it was worked, read
//! from the histories of the sessions its records name.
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

use std::collections::{HashMap, HashSet};
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::extract::{ConnectInfo, Query, State};
use axum::http::StatusCode;
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE, X_CONTENT_TYPE_OPTIONS};
use axum::response::{IntoResponse, Response};
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use tugarc_core::cycle::{LinkStatus, link_log, link_status};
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

/// One turn, and which segment of the line holds it: what a link to the turn
/// and a request for one of its pictures both name.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(crate) struct PartTurn {
    pub session_id: String,
    #[serde(flatten)]
    pub turn: ConversationTurn,
}

/// What a sketch kept of its source, for a source that cannot be read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(crate) struct KeptWords {
    pub turn: u32,
    pub words: String,
}

/// One line of work's share of the conversation.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub(crate) struct Part {
    /// Absent when no session may be named.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session: Option<PartSession>,
    pub turns: Vec<PartTurn>,
    /// Set when the part, or one of the segments it runs over, could not be
    /// read. The turns that could be are still here.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unreadable: Option<Unreadable>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub kept: Vec<KeptWords>,
    /// The line is taking a turn on the arc now. The turn is not here: it is
    /// told whole when it has ended.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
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

/// The whole answer.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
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
            return Some(records);
        }
        Subject::Entry { cycle, n } => (cycle, *n),
    };
    let (_, record) = tugarc_core::cycle::find_cycle(paths, cycle)
        .into_iter()
        .next()?;
    let entry = record.entry(n)?;
    let mut records = Records {
        stated: entry
            .stated_by
            .as_ref()
            .map(|by| (by.session.clone(), by.turn)),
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
    let mut named: Vec<(String, u32, Option<String>)> = sketch
        .sources
        .iter()
        .flatten()
        .map(|s| (s.session.clone(), s.turn, s.words.clone()))
        .collect();
    if named.is_empty()
        && let Ok(text) = tugarc_core::sketch::read_version(&sketch, None)
    {
        let line = tugarc_core::sketch::parse_source_line(&text);
        if let Some(session) = line.session {
            named.extend(line.turns.iter().map(|t| (session.clone(), *t, None)));
        }
    }
    for (session, turn, words) in named {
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
    let mut histories = Histories::new(ledger);
    let came_about = came_about(&mut histories, &records);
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
        .map(|arc| work_of(&mut histories, arc))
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
    Some(WorkConversation { came_about, work })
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

/// `GET /api/conversation`: the conversation, as JSON. `404` when no record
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
    let read = move || read_work(&Paths::from_env(), &ledger, &subject);
    match tokio::task::spawn_blocking(read).await {
        Ok(Some(work)) => ([(CACHE_CONTROL, "no-store")], axum::Json(work)).into_response(),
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
