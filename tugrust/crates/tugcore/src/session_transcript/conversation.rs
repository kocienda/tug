//! The same history, read as a conversation rather than as a listing.
//!
//! [`super::read`] answers `tugtool session show`: every tool call a line, and
//! no pictures. This form answers a person who wants to remember what a piece
//! of work was for: the user's words and the model's prose whole and in order,
//! each run of tool calls folded to a count, and every picture, pasted or
//! returned by a tool, named where it stood.
//!
//! **What Tug wrote is never shown as the user's words.** A stage's opening
//! prompt is a [`ConversationItem::Stage`], a landing between turns is one
//! line, and a compaction, a wake, an interrupt marker and the blocks Tug
//! appends to a message contribute nothing.
//!
//! **Turn numbers are `session show`'s.** Both forms decide what opens a turn
//! with [`super::user_record_opens_turn`], so a sketch that names turns 1–6
//! names the same turns here. A turn that holds nothing to show is left out,
//! and leaves its number unused.
//!
//! **A picture is named, not carried.** Its [`PictureRef`] says which record
//! and block hold it, and [`picture`] reads the bytes when they are wanted.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{
    ARC_BLOCK_HEADING, ARC_BLOCK_MARKER, LANDINGS_HEADING, LANDINGS_MARKER, keep_user_text,
    landings, main_line_records, user_record_opens_turn,
};

/// The picture types a history's reader will name or serve. Anything else is
/// a type no surface draws, or one that can carry script.
const PICTURE_TYPES: [&str; 4] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

/// The `stop_reason` values an `assistant` record ends a turn with, as the
/// transcript contract lists them.
pub const TERMINAL_STOP_REASONS: [&str; 4] = ["end_turn", "stop_sequence", "max_tokens", "refusal"];

/// A session's history as a conversation.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Conversation {
    pub turns: Vec<ConversationTurn>,
    /// Set when the history stops inside its last turn: how many of that
    /// turn's items stood when it last ended, or 0 when it never has. Whether
    /// the turn is still being taken, or was cut off, the file cannot say.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unended: Option<usize>,
}

impl Conversation {
    /// Leave out what the turn being taken now has said since it last ended.
    /// True when there was such a turn.
    pub fn keep_ended(&mut self) -> bool {
        let Some(stood) = self.unended.take() else {
            return false;
        };
        if let Some(turn) = self.turns.last_mut() {
            turn.items.truncate(stood);
        }
        self.turns.retain(|turn| !turn.items.is_empty());
        true
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConversationTurn {
    /// The turn's number as `tugtool session show` prints it.
    pub number: usize,
    /// The `uuid` of the user record that opened it: the submission's id, by
    /// which the Session card knows the same turn.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub record: Option<String>,
    /// That record's `timestamp`, verbatim.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opened_at: Option<String>,
    /// The `timestamp` of the last record in the turn: how a reader tells a
    /// turn that was running at an instant from one that had already ended.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_at: Option<String>,
    /// The model that answered, by the id the history gives it: the last of
    /// them, should the turn have had more than one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    /// Never empty.
    pub items: Vec<ConversationItem>,
}

/// One thing in a turn, in the order it happened.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ConversationItem {
    /// The user's own words, whole.
    Said { text: String },
    /// A stage of an arc began here. Drawn as a heading.
    Stage {
        stage: String,
        arc: String,
        /// The step the stage was given, when it was given one by number.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        step: Option<usize>,
    },
    /// Something the user landed since the turn before.
    Landing { text: String },
    /// The model's prose, whole, as markdown.
    Prose { text: String },
    /// A run of tool calls with nothing said or shown between them.
    Tools { count: usize },
    /// A picture.
    Picture {
        picture: PictureRef,
        media_type: String,
        /// Whether the user pasted it, rather than a tool returning it.
        pasted: bool,
    },
}

/// Which picture of a history: `<record uuid>:<block>`, or
/// `<record uuid>:<block>.<part>` for one inside a tool's result. It holds
/// for the life of the file, since a record's uuid and content never change.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct PictureRef(pub String);

/// A picture's bytes, still in the base64 the history holds them in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Picture {
    pub media_type: String,
    pub base64: String,
}

/// Read a history as a conversation.
///
/// `sent_by_tug` is every prompt Tug's own record says it sent on this
/// session's line, as sent. A history cannot tell those from the user's words;
/// each one spends one matching prompt. A stage's opening prompt is known by
/// its shape as well, so an empty list still reads stages as stages.
///
/// A missing file is an empty conversation, as it is for [`super::read`].
pub fn read_conversation(path: &Path, sent_by_tug: &[String]) -> Conversation {
    match std::fs::read_to_string(path) {
        Ok(text) => conversation_str(&text, sent_by_tug),
        Err(_) => Conversation::default(),
    }
}

/// The same, over text already in hand.
pub fn conversation_str(text: &str, sent_by_tug: &[String]) -> Conversation {
    let mut reader = Reader::new(sent_by_tug);
    for record in main_line_records(text) {
        reader.absorb(&record);
    }
    let last = reader.turns.last();
    let unended = last
        .filter(|turn| !reader.ended && !turn.items.is_empty())
        .map(|_| reader.stood);
    reader.turns.retain(|turn| !turn.items.is_empty());
    Conversation {
        turns: reader.turns,
        unended,
    }
}

/// Whether a stretch of a history, in whole lines, opens a turn or ends one:
/// what tells a reader following the file that there is a turn to read.
pub fn opens_or_ends_a_turn(text: &str) -> bool {
    main_line_records(text).any(|record| {
        (kind(&record) == Some("user") && user_record_opens_turn(&record)) || ends_a_turn(&record)
    })
}

/// Whether a record is the end of a turn: a reply that stops for good, or the
/// marker written where one was interrupted.
fn ends_a_turn(record: &Value) -> bool {
    match kind(record) {
        Some("assistant") => record
            .get("message")
            .and_then(|m| m.get("stop_reason"))
            .and_then(Value::as_str)
            .is_some_and(|why| TERMINAL_STOP_REASONS.contains(&why)),
        Some("user") if record.get("permissionMode").is_none() => blocks(record)
            .into_iter()
            .flatten()
            .filter_map(|block| block.get("text")?.as_str())
            .any(|text| is_interrupt_marker(text.trim())),
        _ => false,
    }
}

/// One picture's bytes, or `None` when the history holds no such picture.
pub fn read_picture(path: &Path, picture: &PictureRef) -> Option<Picture> {
    picture_str(&std::fs::read_to_string(path).ok()?, picture)
}

/// The same, over text already in hand.
pub fn picture_str(text: &str, picture: &PictureRef) -> Option<Picture> {
    let (uuid, place) = picture.0.rsplit_once(':')?;
    if uuid.is_empty() {
        return None;
    }
    let (block, part) = match place.split_once('.') {
        Some((block, part)) => (block.parse().ok()?, Some(part.parse::<usize>().ok()?)),
        None => (place.parse::<usize>().ok()?, None),
    };
    // Only the lines naming the record are worth parsing: the file is
    // megabytes, and one line of it is wanted.
    let candidates: String = text
        .lines()
        .filter(|line| line.contains(uuid))
        .flat_map(|line| [line, "\n"])
        .collect();
    main_line_records(&candidates)
        .filter(|record| record.get("uuid").and_then(Value::as_str) == Some(uuid))
        .find_map(|record| {
            let block = blocks(&record)?.get(block)?;
            let image = match part {
                Some(part) => block.get("content")?.as_array()?.get(part)?,
                None => block,
            };
            let media_type = picture_type(image)?.to_owned();
            let base64 = image.get("source")?.get("data")?.as_str()?.to_owned();
            Some(Picture { media_type, base64 })
        })
}

/// What a record holds: a message's content, or the prompt of a message the
/// user sent while a turn was running. One string, or a list of blocks.
fn content(record: &Value) -> Option<&Value> {
    match kind(record) {
        Some("attachment") => record.get("attachment")?.get("prompt"),
        _ => record.get("message")?.get("content"),
    }
}

fn blocks(record: &Value) -> Option<&Vec<Value>> {
    content(record)?.as_array()
}

fn kind(value: &Value) -> Option<&str> {
    value.get("type").and_then(Value::as_str)
}

fn flag(value: &Value, key: &str) -> bool {
    value.get(key).and_then(Value::as_bool) == Some(true)
}

/// An image block's type, when it is one that can be shown.
fn picture_type(block: &Value) -> Option<&str> {
    if kind(block) != Some("image") {
        return None;
    }
    let source = block.get("source")?;
    if kind(source) != Some("base64") {
        return None;
    }
    let media_type = source.get("media_type")?.as_str()?;
    PICTURE_TYPES.contains(&media_type).then_some(media_type)
}

struct Reader {
    turns: Vec<ConversationTurn>,
    /// Turns opened, counted as `session show` counts them.
    opened: usize,
    /// Records already read. A compaction writes the messages it keeps a
    /// second time, under the same uuids.
    seen: HashSet<String>,
    /// Tool calls already counted. Codex tells a call again when its input
    /// changes, under the same id.
    calls: HashSet<String>,
    /// What Tug sent and no record has yet matched.
    unspent: HashMap<String, usize>,
    /// Whether the open turn has ended, by the last thing that says.
    ended: bool,
    /// How many of the open turn's items stood when it last ended.
    stood: usize,
}

impl Reader {
    fn new(sent_by_tug: &[String]) -> Self {
        let mut unspent = HashMap::new();
        for prompt in sent_by_tug {
            *unspent.entry(prompt.trim().to_owned()).or_insert(0) += 1;
        }
        Self {
            turns: Vec::new(),
            opened: 0,
            seen: HashSet::new(),
            calls: HashSet::new(),
            unspent,
            ended: true,
            stood: 0,
        }
    }

    fn absorb(&mut self, record: &Value) {
        let uuid = record.get("uuid").and_then(Value::as_str);
        let again = uuid.is_some_and(|uuid| !self.seen.insert(uuid.to_owned()));
        let own = !flag(record, "isMeta") && !flag(record, "isCompactSummary");
        match kind(record) {
            Some("user") if user_record_opens_turn(record) => {
                self.opened += 1;
                if !again {
                    self.open(record, uuid);
                }
            }
            _ if again => {}
            Some("user") if own => self.pictures(record, uuid),
            Some("assistant") => self.reply(record),
            Some("attachment") => self.said_mid_turn(record, uuid),
            _ => return,
        }
        if !again {
            self.mark_end(record);
        }
        let stamp = record.get("timestamp").and_then(Value::as_str);
        if let (false, Some(turn), Some(stamp)) = (again, self.turns.last_mut(), stamp) {
            turn.last_at = Some(stamp.to_owned());
        }
    }

    /// Note whether the turn ends at this record. A turn that ended goes on
    /// when the model speaks in it again, after a wake.
    fn mark_end(&mut self, record: &Value) {
        if ends_a_turn(record) {
            self.ended = true;
            self.stood = self.turns.last().map_or(0, |turn| turn.items.len());
        } else if kind(record) == Some("assistant") {
            self.ended = false;
        }
    }

    /// Add to the open turn. Anything before the first turn is dropped, as
    /// [`super::read`] drops it.
    fn push(&mut self, item: ConversationItem) {
        if let Some(turn) = self.turns.last_mut() {
            turn.items.push(item);
        }
    }

    fn open(&mut self, record: &Value, uuid: Option<&str>) {
        self.turns.push(ConversationTurn {
            number: self.opened,
            record: uuid.map(str::to_owned),
            opened_at: record
                .get("timestamp")
                .and_then(Value::as_str)
                .map(str::to_owned),
            last_at: None,
            model: None,
            items: Vec::new(),
        });
        self.ended = false;
        self.stood = 0;
        self.submitted(record, uuid);
    }

    /// What a submission holds: its landings, which came before the words
    /// sent with them, then its words, then what was pasted.
    fn submitted(&mut self, record: &Value, uuid: Option<&str>) {
        let submission = Submission::of(record);
        for text in submission.landed {
            self.push(ConversationItem::Landing { text });
        }
        let by_tug = self.claim(&submission.words);
        for item in opening(&submission.words, by_tug) {
            self.push(item);
        }
        self.pictures(record, uuid);
    }

    /// Whether Tug's own record holds this prompt, which also spends it.
    fn claim(&mut self, words: &str) -> bool {
        match self.unspent.get_mut(words) {
            Some(left) if *left > 0 => {
                *left -= 1;
                true
            }
            _ => false,
        }
    }

    /// A message the user sent into a running turn. It is on file as an
    /// attachment and nowhere else. A wake or another agent's report arrives
    /// the same way and is not the user speaking.
    fn said_mid_turn(&mut self, record: &Value, uuid: Option<&str>) {
        let Some(message) = record.get("attachment") else {
            return;
        };
        if kind(message) != Some("queued_command")
            || message.get("commandMode").and_then(Value::as_str) != Some("prompt")
            || flag(message, "isMeta")
        {
            return;
        }
        self.submitted(record, uuid);
    }

    /// Every picture in a user record, pasted or in a tool's result.
    fn pictures(&mut self, record: &Value, uuid: Option<&str>) {
        let (Some(uuid), Some(blocks)) = (uuid, blocks(record)) else {
            return;
        };
        for (i, block) in blocks.iter().enumerate() {
            if let Some(media_type) = picture_type(block) {
                self.push(ConversationItem::Picture {
                    picture: PictureRef(format!("{uuid}:{i}")),
                    media_type: media_type.to_owned(),
                    pasted: true,
                });
            }
            if kind(block) != Some("tool_result") {
                continue;
            }
            let parts = block.get("content").and_then(Value::as_array);
            for (j, part) in parts.into_iter().flatten().enumerate() {
                if let Some(media_type) = picture_type(part) {
                    self.push(ConversationItem::Picture {
                        picture: PictureRef(format!("{uuid}:{i}.{j}")),
                        media_type: media_type.to_owned(),
                        pasted: false,
                    });
                }
            }
        }
    }

    fn reply(&mut self, record: &Value) {
        // Claude Code's own text standing where a reply would: a usage limit,
        // or "No response requested." The model said none of it.
        let model = record.get("message").and_then(|m| m.get("model"));
        let model = model.and_then(Value::as_str);
        if model == Some("<synthetic>") {
            return;
        }
        if let (Some(turn), Some(model)) = (self.turns.last_mut(), model) {
            turn.model = Some(model.to_owned());
        }
        for block in blocks(record).into_iter().flatten() {
            match kind(block) {
                Some("text") => {
                    let text = block.get("text").and_then(Value::as_str).unwrap_or("");
                    if !text.trim().is_empty() {
                        self.push(ConversationItem::Prose {
                            text: text.trim().to_owned(),
                        });
                    }
                }
                Some("tool_use") => {
                    let id = block.get("id").and_then(Value::as_str);
                    if id.is_none_or(|id| self.calls.insert(id.to_owned())) {
                        self.count_call();
                    }
                }
                _ => {}
            }
        }
    }

    fn count_call(&mut self) {
        let last = self.turns.last_mut().and_then(|t| t.items.last_mut());
        if let Some(ConversationItem::Tools { count }) = last {
            *count += 1;
        } else {
            self.push(ConversationItem::Tools { count: 1 });
        }
    }
}

/// What a user record submitted, with Tug's own blocks taken out of it.
#[derive(Default)]
struct Submission {
    words: String,
    landed: Vec<String>,
}

impl Submission {
    fn of(record: &Value) -> Self {
        let mut out = Self::default();
        let mut words: Vec<String> = Vec::new();
        match blocks(record) {
            Some(blocks) => {
                // The marker Claude Code writes for a stopped turn carries no
                // `permissionMode`; the same words typed by the user do.
                let typed = record.get("permissionMode").is_some();
                for block in blocks.iter().filter(|b| kind(b) == Some("text")) {
                    let raw = block.get("text").and_then(Value::as_str).unwrap_or("");
                    if typed || !is_interrupt_marker(raw.trim()) {
                        out.take(raw, &mut words);
                    }
                }
            }
            None => {
                let raw = content(record).and_then(Value::as_str).unwrap_or("");
                if let Some(sent) = typed_string(raw.trim()) {
                    out.take(&sent, &mut words);
                }
            }
        }
        out.words = words.join("\n\n");
        out
    }

    /// One text block: a landings block, one of Tug's other blocks, or words,
    /// which may have Tug's blocks run on at their end.
    fn take(&mut self, raw: &str, words: &mut Vec<String>) {
        if let Some(landed) = landings(raw) {
            self.landed.extend(landed);
            return;
        }
        let landings_key = format!("{LANDINGS_MARKER}\n{LANDINGS_HEADING}");
        let (raw, tail) = match raw.rfind(&landings_key) {
            Some(at) => raw.split_at(at),
            None => (raw, ""),
        };
        self.landed.extend(landings(tail).unwrap_or_default());
        let arc_key = format!("{ARC_BLOCK_MARKER}\n{ARC_BLOCK_HEADING}");
        let own = raw.rfind(&arc_key).map_or(raw, |at| &raw[..at]);
        let kept = keep_user_text(own);
        if !kept.is_empty() {
            words.push(kept);
        }
    }
}

fn is_interrupt_marker(text: &str) -> bool {
    text.starts_with("[Request interrupted by user") && text.ends_with(']')
}

/// What the user typed, from a record whose content is one string. Claude Code
/// writes a slash command as an envelope of tags, and writes its own
/// bookkeeping the same way. `None` for the bookkeeping.
fn typed_string(raw: &str) -> Option<String> {
    let machinery = ["<local-command-", "<task-notification>"];
    if machinery.iter().any(|tag| raw.starts_with(tag)) {
        return None;
    }
    if !(raw.starts_with("<command-") && raw.contains("<command-name>")) {
        return Some(raw.to_owned());
    }
    let name = tagged(raw, "command-name")?;
    // A compaction is not part of the conversation, and `/model` is written
    // by the bridge, once for every change and every card mount.
    if matches!(name, "/compact" | "/model") {
        return None;
    }
    let args = tagged(raw, "command-args").unwrap_or("");
    Some(format!("{name} {args}").trim().to_owned())
}

fn tagged<'a>(raw: &'a str, tag: &str) -> Option<&'a str> {
    let open = format!("<{tag}>");
    let body = &raw[raw.find(&open)? + open.len()..];
    Some(body[..body.find(&format!("</{tag}>"))?].trim())
}

/// What a submission's words show as.
fn opening(words: &str, by_tug: bool) -> Vec<ConversationItem> {
    if words.is_empty() {
        return Vec::new();
    }
    if let Some(stage) = stage_opening(words) {
        return stage;
    }
    // `/compact` reaches a Codex journal, and a queued message, as plain text.
    let compaction = words == "/compact" || words.starts_with("/compact ");
    if by_tug || compaction || is_replay_notice(words) {
        return Vec::new();
    }
    vec![ConversationItem::Said {
        text: words.to_owned(),
    }]
}

/// The notice a session is sent when its arc was replayed between its turns
/// (tugcast's `compose_replay_notice`, whose test reads one back here).
fn is_replay_notice(words: &str) -> bool {
    words.starts_with("Arc \"") && words.contains("\nYour working tree moved under you. ")
}

/// A stage's opening prompt as its heading, and after it the user's answer
/// when the stage resumes from a question they answered: the one part of the
/// prompt that is theirs. `None` for anything the Wheel did not compose
/// (tugcast's `wheel::prompt`, whose test reads one back here); its `where:`
/// line is what tells a composed prompt from a command typed by hand.
fn stage_opening(words: &str) -> Option<Vec<ConversationItem>> {
    let (stage, rest) = words.strip_prefix("/tugplug:arc-")?.split_once(' ')?;
    if !matches!(stage, "devise" | "review" | "implement" | "audit") {
        return None;
    }
    let (ask, clauses) = rest.split_once("\n\nwhere: ")?;
    let arc = match stage {
        "devise" => ask.rsplit_once("🢂 ")?.1,
        _ => ask.split_whitespace().next()?,
    };
    let place = clauses.lines().next().unwrap_or("");
    let mut items = vec![ConversationItem::Stage {
        stage: stage.to_owned(),
        arc: arc.trim().to_owned(),
        step: numbered_step(ask).or_else(|| numbered_step(place)),
    }];
    let answer = clauses
        .split_once("\n\nthis arc was stopped in ")
        .and_then(|(_, stop)| stop.split_once("; the user answered: "))
        .and_then(|(_, answer)| answer.split_once("; it is resuming"));
    if let Some((answer, _)) = answer {
        items.push(ConversationItem::Said {
            text: answer.trim().to_owned(),
        });
    }
    Some(items)
}

/// The first `Step N` in a clause. `Steps N-M` is the remainder, not a step.
fn numbered_step(clause: &str) -> Option<usize> {
    clause.split("Step ").skip(1).find_map(|after| {
        let end = after
            .find(|c: char| !c.is_ascii_digit())
            .unwrap_or(after.len());
        after[..end].parse().ok()
    })
}

#[cfg(test)]
#[path = "conversation_tests.rs"]
mod tests;
