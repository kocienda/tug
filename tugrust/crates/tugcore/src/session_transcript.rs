//! Reading a claude transcript back as turns.
//!
//! The one place in Tug that knows the shape of claude code's JSONL well
//! enough to *render* it, in two forms. [`read`] is what `tugtool session
//! show` prints, so that a model asked to read a session gets a stable face —
//! a header and numbered turns — rather than a path to a file whose record
//! shape is nobody's contract. [`conversation`] is the same turns as a person
//! reads them back: the words and the pictures, with the tool calls counted.
//!
//! It deliberately does not reuse tugcast's `external_sessions` engine:
//! that engine cannot be linked from tugtool (tugcast is a binary crate),
//! and it is built to *count* a transcript rather than show one.
//!
//! **Tolerant throughout.** A line that does not parse is skipped, a record
//! whose shape is unfamiliar contributes nothing, and a truncated file
//! renders as the turns it did hold. A transcript is written by another
//! program, concurrently, and refusing to read one because its last line is
//! half-written would be the wrong answer to a file that is simply live.
//!
//! **Read-only, always.** Nothing here opens a file for writing, and that is
//! load-bearing: `show` reads sessions belonging to other instances, and two
//! writers on one transcript is the failure the whole reach design rules out.

use std::path::Path;

pub mod conversation;

/// One turn: the user's words and what the assistant said back.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Turn {
    /// 1-based, counted over the whole transcript before any filtering — so
    /// `--turn 12` means the same thing whatever else is on screen.
    pub number: usize,
    pub user: String,
    /// The assistant's rendered lines: its prose, and one `→ Tool(…)` line
    /// per tool call.
    pub assistant: Vec<String>,
    /// The `timestamp` of the user record that opened the turn, verbatim,
    /// when it carried one: how a reader told that a turn ended at a given
    /// time finds that turn rather than a later one.
    pub opened_at: Option<String>,
}

impl Turn {
    /// Everything this turn renders as, for a substring search.
    fn searchable(&self) -> String {
        let mut text = self.user.clone();
        for line in &self.assistant {
            text.push('\n');
            text.push_str(line);
        }
        text
    }
}

/// A transcript read back.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Transcript {
    pub turns: Vec<Turn>,
    /// The `timestamp` of the last record that carried one, verbatim.
    pub last_timestamp: Option<String>,
}

/// Markers whose text block is Tug's own machinery rather than the user's
/// words, and is dropped from a rendered user turn.
///
/// Each is a block the deck writes and the deck's own synthesizer swallows
/// on replay; a reader of the raw JSONL has to know them, which is why they
/// are named here, in `tugplug/session-references.md` and in
/// `tugplug/arc-references.md`.
///
/// The `tug:landings` block ([`LANDINGS_MARKER`]) is deliberately absent:
/// it records what the user landed between turns, which a session read by
/// reference should show where it happened, so `show` renders it as
/// `[landing]` lines rather than dropping it.
const SWALLOWED_MARKERS: &[&str] = &[
    "<!-- tug:session-refs -->",
    "<!-- tug:arc-refs -->",
    "<!-- tug:sketch-refs -->",
    "<!-- tug:cycle-refs -->",
    "<!-- tug:commit-refs -->",
    "<!-- tug:compact-seed -->",
    HANDOVER_MARKER,
];

/// Opens the `tug:handover` block tugcode puts at the head of the first
/// ordinary message a session sends to Claude after an engine switch: the
/// turns of the line Claude has not seen, since Claude Code has no request
/// that adds history. Machinery, not the user's words, so every reader drops
/// it. Declared once in `tugproto/src/handover.ts`; a test below pins this
/// constant to that line.
pub const HANDOVER_MARKER: &str = "<!-- tug:handover -->";

/// Opens the `tug:landings` block tugcast appends to a user message when the
/// line holds landings its model has not been told. The deck strips the
/// block on replay and tugcode splits it back out of a journal row; both keep
/// a TypeScript copy of this string, and this is the source.
pub const LANDINGS_MARKER: &str = "<!-- tug:landings -->";

/// The block's second line, part of the wire contract: a reader keys on the
/// marker, a newline and this heading together, so a user who types the bare
/// marker in a sentence is never cut.
pub const LANDINGS_HEADING: &str =
    "Since your last turn (the user's acts; your view of the tree may be stale):";

/// Opens the `tug:arc` block tugcast appends to an ordinary user message on a
/// card bound to an arc: the arc's name, its worktree and its state, restated
/// on every message so a session that has lost its opening `where:` line
/// still knows where the arc's work belongs. It rides before any
/// `tug:landings` block, which stays last. The deck, tugcode and every reader
/// here cut it so the user's row reads as they typed it; the TypeScript
/// copies are marked as copies, and this is the source.
pub const ARC_BLOCK_MARKER: &str = "<!-- tug:arc -->";

/// The arc block's second line, part of the wire contract on the same terms
/// as [`LANDINGS_HEADING`]: a reader keys on the marker, a newline and this
/// heading together, so a user who types the bare marker is never cut.
pub const ARC_BLOCK_HEADING: &str =
    "This card is bound to an arc (changes asked for here belong on its worktree):";

/// Whether a text block is the `tug:arc` block — marker, newline and heading
/// at its head.
pub fn is_arc_block(raw: &str) -> bool {
    raw.trim_start()
        .strip_prefix(ARC_BLOCK_MARKER)
        .and_then(|rest| rest.strip_prefix('\n'))
        .is_some_and(|rest| rest.starts_with(ARC_BLOCK_HEADING))
}

/// Opens the `tug:answer-figures` block tugcast appends to an ordinary user
/// message while the user wants answers to draw what they describe. It rides
/// before any `tug:arc` and `tug:landings` block. Every reader cuts it, on the
/// same terms as the arc block; the TypeScript copies are marked as copies,
/// and this is the source.
pub const ANSWER_FIGURES_MARKER: &str = "<!-- tug:answer-figures -->";

/// The answer-figures block's second line, part of the wire contract on the
/// same terms as [`LANDINGS_HEADING`].
pub const ANSWER_FIGURES_HEADING: &str = "The user wants this answer to draw what it describes:";

/// Whether a text block is the `tug:answer-figures` block — marker, newline
/// and heading at its head.
pub fn is_answer_figures_block(raw: &str) -> bool {
    raw.trim_start()
        .strip_prefix(ANSWER_FIGURES_MARKER)
        .and_then(|rest| rest.strip_prefix('\n'))
        .is_some_and(|rest| rest.starts_with(ANSWER_FIGURES_HEADING))
}

/// The opening words of every consequence clause a landing line ends with —
/// what tugcast's formatter appends after a final ` — `. A reader drops a
/// tail only when it starts with one of these, so a commit subject carrying
/// its own em dash, or an `arc stopped` line's reason, is never cut.
pub const LANDING_CONSEQUENCE_PREFIXES: [&str; 4] = [
    "these changes are committed",
    "the upstream now has",
    "the arc's worktree and branch are gone",
    "its stages are finished",
];

/// The keys a tool call's one-line summary is taken from, in order. The
/// first one present wins; a tool whose input has none renders bare.
const TOOL_SUMMARY_KEYS: &[&str] = &["file_path", "command", "pattern", "description", "prompt"];

/// How much of a tool input a summary line shows.
const TOOL_SUMMARY_LEN: usize = 80;

/// Read a transcript's turns. A missing or unreadable file is an empty
/// transcript rather than an error — `show` has already said whether the
/// file is on disk, and a second failure mode here would say it twice.
pub fn read(path: &Path) -> Transcript {
    let Ok(text) = std::fs::read_to_string(path) else {
        return Transcript::default();
    };
    read_str(&text)
}

/// The same, over bytes already in hand. This is what the tests drive.
pub fn read_str(text: &str) -> Transcript {
    let mut out = Transcript::default();
    for record in main_line_records(text) {
        if let Some(stamp) = record.get("timestamp").and_then(|v| v.as_str()) {
            out.last_timestamp = Some(stamp.to_owned());
        }
        match record.get("type").and_then(|v| v.as_str()) {
            Some("user") => absorb_user(&mut out, &record),
            Some("assistant") => absorb_assistant(&mut out, &record),
            _ => {}
        }
    }
    out
}

/// Every record that parses and is this session's own.
///
/// A sidechain is a subagent's own conversation. It is not this session's
/// turns, and interleaving it would put another agent's words in the user's
/// mouth.
fn main_line_records(text: &str) -> impl Iterator<Item = serde_json::Value> + '_ {
    text.lines()
        .filter_map(|line| serde_json::from_str::<serde_json::Value>(line.trim()).ok())
        .filter(|record| record.get("isSidechain").and_then(|v| v.as_bool()) != Some(true))
}

/// A user record either **opens** a turn or continues one.
///
/// It opens one when it is a genuine submission: a real `type: "user"`
/// record, not one of claude's own meta or compact-summary records, and
/// carrying actual words. A record whose content is only `tool_result`
/// blocks is the transport for a tool's answer, not a thing the user said,
/// so it continues the turn already open — otherwise a turn with six tool
/// calls would render as seven turns, none of which the user wrote.
pub fn user_record_opens_turn(record: &serde_json::Value) -> bool {
    if record.get("isMeta").and_then(|v| v.as_bool()) == Some(true)
        || record.get("isCompactSummary").and_then(|v| v.as_bool()) == Some(true)
    {
        return false;
    }
    match record.get("message").and_then(|m| m.get("content")) {
        Some(serde_json::Value::String(s)) => !keep_user_text(s).is_empty(),
        Some(serde_json::Value::Array(blocks)) => blocks
            .iter()
            .any(|block| block.get("type").and_then(|t| t.as_str()) == Some("text")),
        _ => false,
    }
}

/// A user record's words, as the turn it opens.
fn absorb_user(out: &mut Transcript, record: &serde_json::Value) {
    if !user_record_opens_turn(record) {
        return;
    }
    let Some(content) = record.get("message").and_then(|m| m.get("content")) else {
        return;
    };
    let text = match content {
        serde_json::Value::String(s) => keep_user_text(s),
        serde_json::Value::Array(blocks) => {
            let mut parts: Vec<String> = Vec::new();
            for block in blocks {
                if block.get("type").and_then(|t| t.as_str()) != Some("text") {
                    continue;
                }
                let raw = block.get("text").and_then(|t| t.as_str()).unwrap_or("");
                if let Some(landings) = landing_lines(raw) {
                    if !landings.is_empty() {
                        parts.push(landings);
                    }
                    continue;
                }
                let kept = keep_user_text(raw);
                if !kept.is_empty() {
                    parts.push(kept);
                }
            }
            parts.join("\n\n")
        }
        _ => return,
    };
    let number = out.turns.len() + 1;
    out.turns.push(Turn {
        number,
        user: text,
        assistant: Vec::new(),
        opened_at: record
            .get("timestamp")
            .and_then(|v| v.as_str())
            .map(str::to_owned),
    });
}

/// A user text block, or `""` when it is one of Tug's own swallowed blocks.
pub fn keep_user_text(raw: &str) -> String {
    let trimmed = raw.trim();
    if is_arc_block(trimmed)
        || is_answer_figures_block(trimmed)
        || SWALLOWED_MARKERS
            .iter()
            .any(|marker| trimmed.starts_with(marker))
    {
        return String::new();
    }
    trimmed.to_owned()
}

/// A `tug:landings` block as `show` prints it — one `[landing] …` line per
/// landing, with the consequence clause the model needed and a reader does
/// not dropped — or `None` when the block is not one.
///
/// A tail is cut only when it starts with one of the writer's own
/// [`LANDING_CONSEQUENCE_PREFIXES`], so a subject carrying its own em dash and
/// an `arc stopped` line's reason both survive whole.
fn landing_lines(raw: &str) -> Option<String> {
    let lines: Vec<String> = landings(raw)?
        .iter()
        .map(|landing| format!("[landing] {landing}"))
        .collect();
    Some(lines.join("\n"))
}

/// Each landing a `tug:landings` block records, one line apiece, or `None`
/// when the block is not one.
fn landings(raw: &str) -> Option<Vec<String>> {
    if !raw.trim().starts_with(LANDINGS_MARKER) {
        return None;
    }
    let landed = raw
        .lines()
        .filter_map(|line| line.strip_prefix("- "))
        .map(|landing| {
            let shown = match landing.rsplit_once(" — ") {
                Some((head, tail))
                    if LANDING_CONSEQUENCE_PREFIXES
                        .iter()
                        .any(|prefix| tail.starts_with(prefix)) =>
                {
                    head
                }
                _ => landing,
            };
            shown.to_owned()
        })
        .collect();
    Some(landed)
}

/// The user's own words from a flat text that may end in tugcast's appended
/// blocks — any of a `tug:answer-figures` block, a `tug:arc` block and a
/// `tug:landings` block, in that order. The journal stores a submission's text
/// with its blocks appended, and a reader listing what the user asked wants
/// it without. Each block is found by its marker, a newline and its heading
/// together, so a user who typed a bare marker in a sentence is never cut.
pub fn without_appended_blocks(text: &str) -> &str {
    // Cut from the end, so the last block written is the first one found.
    [
        (LANDINGS_MARKER, LANDINGS_HEADING),
        (ARC_BLOCK_MARKER, ARC_BLOCK_HEADING),
        (ANSWER_FIGURES_MARKER, ANSWER_FIGURES_HEADING),
    ]
    .iter()
    .fold(text, |own, (marker, heading)| {
        own.rfind(&format!("{marker}\n{heading}"))
            .map_or(own, |at| &own[..at])
    })
}

/// An assistant record's prose and tool calls, appended to the open turn.
///
/// `thinking` is omitted — it is the model's scratch, not the conversation —
/// and so is a `tool_result`'s content, which is a tool's output and can run
/// to megabytes. An assistant record arriving before any user turn (a
/// transcript whose head was truncated) is dropped: there is nowhere honest
/// to put it.
fn absorb_assistant(out: &mut Transcript, record: &serde_json::Value) {
    let Some(turn) = out.turns.last_mut() else {
        return;
    };
    let Some(blocks) = record
        .get("message")
        .and_then(|m| m.get("content"))
        .and_then(|c| c.as_array())
    else {
        return;
    };
    for block in blocks {
        match block.get("type").and_then(|t| t.as_str()) {
            Some("text") => {
                let text = block
                    .get("text")
                    .and_then(|t| t.as_str())
                    .unwrap_or("")
                    .trim();
                if !text.is_empty() {
                    turn.assistant.push(text.to_owned());
                }
            }
            Some("tool_use") => turn.assistant.push(tool_line(block)),
            _ => {}
        }
    }
}

/// One tool call as one line: the tool's name and the most identifying
/// thing in its input. The keys are tried in a fixed order so the same call
/// always summarizes the same way.
fn tool_line(block: &serde_json::Value) -> String {
    let name = block.get("name").and_then(|n| n.as_str()).unwrap_or("tool");
    let summary = block.get("input").and_then(|input| {
        TOOL_SUMMARY_KEYS
            .iter()
            .find_map(|key| input.get(*key).and_then(|v| v.as_str()))
    });
    match summary {
        Some(raw) => format!("→ {name}({})", truncate(raw.trim(), TOOL_SUMMARY_LEN)),
        None => format!("→ {name}()"),
    }
}

/// Truncate on a char boundary, with an ellipsis when anything was cut. The
/// count is characters rather than bytes, so a summary full of em dashes is
/// not cut to a third of the width.
fn truncate(raw: &str, max: usize) -> String {
    let flattened: String = raw
        .chars()
        .map(|c| if c == '\n' || c == '\r' { ' ' } else { c })
        .collect();
    if flattened.chars().count() <= max {
        return flattened;
    }
    let kept: String = flattened.chars().take(max).collect();
    format!("{kept}…")
}

/// How many turns an unfiltered `show` prints before it starts abridging.
pub const DEFAULT_TURN_CAP: usize = 40;

/// Apply a filter, returning the kept turns and — when an unfiltered read
/// was abridged — the total it was abridged from.
///
/// The order is **grep, then last**, because the other way round would
/// search only the tail and silently answer "no matches" about a transcript
/// that has them.
pub fn select<'a>(
    turns: &'a [Turn],
    turn: Option<usize>,
    last: Option<usize>,
    grep: Option<&str>,
) -> (Vec<&'a Turn>, Option<usize>) {
    if let Some(k) = turn {
        return (turns.iter().filter(|t| t.number == k).collect(), None);
    }
    let needle = grep.map(|g| g.to_lowercase());
    let matched: Vec<&Turn> = match &needle {
        Some(needle) => turns
            .iter()
            .filter(|t| t.searchable().to_lowercase().contains(needle))
            .collect(),
        None => turns.iter().collect(),
    };
    if let Some(n) = last {
        let start = matched.len().saturating_sub(n);
        return (matched[start..].to_vec(), None);
    }
    // The cap applies only to a read nobody narrowed: a `--grep` that
    // matches sixty turns asked for those sixty.
    if needle.is_none() && matched.len() > DEFAULT_TURN_CAP {
        let total = matched.len();
        let start = total - DEFAULT_TURN_CAP;
        return (matched[start..].to_vec(), Some(total));
    }
    (matched, None)
}

/// Render turns in the shape [Spec S05] prints.
pub fn render(turns: &[&Turn]) -> String {
    let mut out = String::new();
    for turn in turns {
        out.push_str(&format!("## Turn {} — user\n", turn.number));
        out.push_str(&turn.user);
        out.push_str("\n\n");
        if turn.assistant.is_empty() {
            continue;
        }
        out.push_str(&format!("## Turn {} — assistant\n", turn.number));
        for line in &turn.assistant {
            out.push_str(line);
            out.push('\n');
        }
        out.push('\n');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The marker is declared once, in `tugproto`; this constant is pinned to
    /// that declaration, so the two cannot drift.
    #[test]
    fn the_handover_marker_is_tugprotos() {
        let declaration = include_str!("../../../../tugproto/src/handover.ts");
        let line = format!("export const HANDOVER_MARKER = {HANDOVER_MARKER:?};");
        assert!(
            declaration.lines().any(|l| l == line),
            "tugproto/src/handover.ts no longer declares {line}"
        );
    }

    fn user(text: &str) -> String {
        serde_json::json!({
            "type": "user",
            "timestamp": "2026-09-21T10:00:00.000Z",
            "message": { "role": "user", "content": text },
        })
        .to_string()
    }

    fn user_blocks(blocks: serde_json::Value) -> String {
        serde_json::json!({
            "type": "user",
            "message": { "role": "user", "content": blocks },
        })
        .to_string()
    }

    fn assistant(blocks: serde_json::Value) -> String {
        serde_json::json!({
            "type": "assistant",
            "timestamp": "2026-09-21T10:01:00.000Z",
            "message": { "role": "assistant", "content": blocks },
        })
        .to_string()
    }

    #[test]
    fn a_transcript_reads_back_as_turns() {
        let jsonl = [
            user("first question"),
            assistant(serde_json::json!([
                { "type": "thinking", "thinking": "not the conversation" },
                { "type": "text", "text": "first answer" },
                { "type": "tool_use", "name": "Read", "input": { "file_path": "/u/src/tug/a.rs" } },
            ])),
            user("second question"),
            assistant(serde_json::json!([{ "type": "text", "text": "second answer" }])),
        ]
        .join("\n");

        let t = read_str(&jsonl);
        assert_eq!(t.turns.len(), 2);
        assert_eq!(t.turns[0].number, 1);
        assert_eq!(t.turns[0].user, "first question");
        assert_eq!(
            t.turns[0].assistant,
            vec!["first answer", "→ Read(/u/src/tug/a.rs)"],
            "thinking is omitted and a tool call is one line"
        );
        assert_eq!(t.turns[1].user, "second question");
        assert_eq!(
            t.turns[1].opened_at.as_deref(),
            Some("2026-09-21T10:00:00.000Z"),
            "a turn keeps the time its user record was written"
        );
        assert_eq!(
            t.last_timestamp.as_deref(),
            Some("2026-09-21T10:01:00.000Z")
        );
    }

    // ── the landings block ───────────────────────────────────────────────────

    fn landings_block(lines: &[&str]) -> String {
        let mut block = vec![LANDINGS_MARKER, LANDINGS_HEADING];
        block.extend_from_slice(lines);
        block.join("\n")
    }

    #[test]
    fn a_landings_block_prints_as_landing_lines_under_its_turn() {
        let block = landings_block(&[
            "- committed 302d43b5d1 · 1 file(s) · +3 −0 · \"Fix it\" — paths: a.rs — these changes are committed and no longer uncommitted in the working tree",
            "- joined 9ac1e0f2aa · lane → main · 3 round(s) — the arc's worktree and branch are gone; its work is on main",
        ]);
        let jsonl = [
            user_blocks(serde_json::json!([
                { "type": "text", "text": "next thing" },
                { "type": "text", "text": block },
            ])),
            assistant(serde_json::json!([{ "type": "text", "text": "ok" }])),
        ]
        .join("\n");

        let t = read_str(&jsonl);
        assert_eq!(t.turns.len(), 1);
        assert_eq!(
            t.turns[0].user,
            "next thing\n\n\
             [landing] committed 302d43b5d1 · 1 file(s) · +3 −0 · \"Fix it\" — paths: a.rs\n\
             [landing] joined 9ac1e0f2aa · lane → main · 3 round(s)"
        );
        assert!(!t.turns[0].user.contains(LANDINGS_MARKER));
        assert!(!t.turns[0].user.contains(LANDINGS_HEADING));
    }

    #[test]
    fn a_user_mentioning_the_landings_marker_is_kept_verbatim() {
        let jsonl = user_blocks(serde_json::json!([
            { "type": "text", "text": "what does <!-- tug:landings --> mean?" },
        ]));
        assert_eq!(
            read_str(&jsonl).turns[0].user,
            "what does <!-- tug:landings --> mean?"
        );
    }

    #[test]
    fn only_a_published_consequence_is_cut_from_a_landing_line() {
        let block = landings_block(&[
            "- committed 0123456789 · 0 file(s) · +0 −0 · \"Fold the rail — at last\" — these changes are committed and no longer uncommitted in the working tree",
            "- arc stopped · x · in review — the arc was discarded",
        ]);
        let jsonl = user_blocks(serde_json::json!([{ "type": "text", "text": block }]));
        assert_eq!(
            read_str(&jsonl).turns[0].user,
            "[landing] committed 0123456789 · 0 file(s) · +0 −0 · \"Fold the rail — at last\"\n\
             [landing] arc stopped · x · in review — the arc was discarded"
        );
    }

    #[test]
    fn without_appended_blocks_cuts_a_landings_block() {
        let block = landings_block(&["- arc complete · x — its stages are finished"]);
        assert_eq!(without_appended_blocks(&format!("hello{block}")), "hello");
        let prose = "what does <!-- tug:landings --> mean?";
        assert_eq!(without_appended_blocks(prose), prose);
    }

    // ── the arc block ────────────────────────────────────────────────────────

    fn arc_block() -> String {
        [
            ARC_BLOCK_MARKER,
            ARC_BLOCK_HEADING,
            "- arc lane — worktree /tmp/w/lane — ready to join",
        ]
        .join("\n")
    }

    #[test]
    fn an_arc_block_is_dropped_from_its_turn() {
        let jsonl = user_blocks(serde_json::json!([
            { "type": "text", "text": "make the ring pulse" },
            { "type": "text", "text": arc_block() },
        ]));
        assert_eq!(read_str(&jsonl).turns[0].user, "make the ring pulse");
    }

    #[test]
    fn an_arc_block_before_a_landings_block_leaves_the_words_and_the_landings() {
        let landings = landings_block(&["- arc complete · x — its stages are finished"]);
        let jsonl = user_blocks(serde_json::json!([
            { "type": "text", "text": "next thing" },
            { "type": "text", "text": arc_block() },
            { "type": "text", "text": landings },
        ]));
        assert_eq!(
            read_str(&jsonl).turns[0].user,
            "next thing\n\n[landing] arc complete · x"
        );
    }

    #[test]
    fn a_user_mentioning_the_arc_marker_is_kept_verbatim() {
        let prose = "what does <!-- tug:arc --> mean?";
        let jsonl = user_blocks(serde_json::json!([{ "type": "text", "text": prose }]));
        assert_eq!(read_str(&jsonl).turns[0].user, prose);
        // Even at the head of a block, the marker alone is not the block.
        let lead = "<!-- tug:arc -->\nwhat is this?";
        let jsonl = user_blocks(serde_json::json!([{ "type": "text", "text": lead }]));
        assert_eq!(read_str(&jsonl).turns[0].user, lead);
        assert_eq!(without_appended_blocks(prose), prose);
    }

    #[test]
    fn without_appended_blocks_cuts_the_arc_block_alone_and_before_landings() {
        let arc = arc_block();
        let landings = landings_block(&["- arc complete · x — its stages are finished"]);
        assert_eq!(without_appended_blocks(&format!("hello{arc}")), "hello");
        assert_eq!(
            without_appended_blocks(&format!("hello{arc}{landings}")),
            "hello"
        );
    }

    #[test]
    fn the_answer_figures_block_is_dropped_and_a_bare_marker_is_kept() {
        let figures = format!("{ANSWER_FIGURES_MARKER}\n{ANSWER_FIGURES_HEADING}\n- draw it");
        let landings = landings_block(&["- arc complete · x — its stages are finished"]);
        let jsonl = user_blocks(serde_json::json!([
            { "type": "text", "text": "next thing" },
            { "type": "text", "text": figures },
            { "type": "text", "text": arc_block() },
            { "type": "text", "text": landings },
        ]));
        assert_eq!(
            read_str(&jsonl).turns[0].user,
            "next thing\n\n[landing] arc complete · x"
        );
        let arc = arc_block();
        for appended in [
            figures.clone(),
            format!("{figures}{landings}"),
            format!("{figures}{arc}"),
            format!("{figures}{arc}{landings}"),
        ] {
            assert_eq!(
                without_appended_blocks(&format!("hello{appended}")),
                "hello"
            );
        }
        for typed in [
            "what does <!-- tug:answer-figures --> mean?",
            "<!-- tug:answer-figures -->\nwhat is this?",
        ] {
            assert_eq!(keep_user_text(typed), typed);
            assert_eq!(without_appended_blocks(typed), typed);
        }
    }

    #[test]
    fn a_tool_result_carrier_continues_the_turn_rather_than_opening_one() {
        let jsonl = [
            user("do the thing"),
            assistant(serde_json::json!([
                { "type": "tool_use", "name": "Bash", "input": { "command": "ls" } },
            ])),
            user_blocks(serde_json::json!([
                { "type": "tool_result", "content": "a\nb\nc" },
            ])),
            assistant(serde_json::json!([{ "type": "text", "text": "done" }])),
        ]
        .join("\n");

        let t = read_str(&jsonl);
        assert_eq!(t.turns.len(), 1, "one thing the user said, one turn");
        assert_eq!(t.turns[0].assistant, vec!["→ Bash(ls)", "done"]);
    }

    #[test]
    fn tug_own_blocks_and_claudes_meta_records_are_swallowed() {
        let jsonl = [
            serde_json::json!({
                "type": "user",
                "isMeta": true,
                "message": { "role": "user", "content": "a caveat claude wrote" },
            })
            .to_string(),
            serde_json::json!({
                "type": "user",
                "isCompactSummary": true,
                "message": { "role": "user", "content": "the summary" },
            })
            .to_string(),
            user_blocks(serde_json::json!([
                { "type": "text", "text": "what I actually asked" },
                { "type": "text", "text": "<!-- tug:session-refs -->\nSession references in this message:\n- @session:tug/curly-apple" },
                { "type": "text", "text": "<!-- tug:arc-refs -->\nArc references in this message:\n- @arc:tug/gpu-wedge — verdict: absent" },
                { "type": "text", "text": "<!-- tug:sketch-refs -->\nSketch references in this message:\n- @sketch:3f9a1c2e — verdict: absent" },
                { "type": "text", "text": "<!-- tug:cycle-refs -->\nCycle references in this message:\n- @cycle:7a1b2c3d — verdict: absent" },
                { "type": "text", "text": "<!-- tug:commit-refs -->\nCommits in this message:\n- @63de5762 — project /work/arthur" },
            ])),
            serde_json::json!({
                "type": "assistant",
                "isSidechain": true,
                "message": { "role": "assistant", "content": [{ "type": "text", "text": "a subagent" }] },
            })
            .to_string(),
        ]
        .join("\n");

        let t = read_str(&jsonl);
        assert_eq!(t.turns.len(), 1);
        assert_eq!(t.turns[0].user, "what I actually asked");
        assert!(
            t.turns[0].assistant.is_empty(),
            "a sidechain is another agent's conversation"
        );
    }

    #[test]
    fn an_unparseable_line_is_skipped_rather_than_fatal() {
        let jsonl = [
            user("one"),
            "{not json at all".to_string(),
            String::new(),
            user("two"),
        ]
        .join("\n");
        assert_eq!(read_str(&jsonl).turns.len(), 2);
    }

    #[test]
    fn a_tool_summary_takes_the_first_key_it_finds_and_truncates() {
        let long = "x".repeat(200);
        let block = serde_json::json!({
            "type": "tool_use",
            "name": "Grep",
            "input": { "pattern": long, "description": "never reached" },
        });
        let line = tool_line(&block);
        assert!(line.starts_with("→ Grep(x"));
        assert!(line.ends_with("…)"), "{line}");
        assert_eq!(line.chars().count(), "→ Grep(".chars().count() + 80 + 2);

        let bare = serde_json::json!({ "type": "tool_use", "name": "TodoWrite", "input": {} });
        assert_eq!(tool_line(&bare), "→ TodoWrite()");
    }

    fn turns(n: usize) -> Vec<Turn> {
        (1..=n)
            .map(|number| Turn {
                number,
                user: format!("question {number}"),
                assistant: vec![format!("answer {number}")],
                opened_at: None,
            })
            .collect()
    }

    #[test]
    fn a_filter_narrows_and_an_unnarrowed_read_abridges() {
        let all = turns(50);

        let (kept, total) = select(&all, None, None, None);
        assert_eq!(kept.len(), DEFAULT_TURN_CAP);
        assert_eq!(kept[0].number, 11, "the last forty");
        assert_eq!(total, Some(50), "and it says what it abridged from");

        let (kept, total) = select(&all, None, Some(2), None);
        assert_eq!(
            kept.iter().map(|t| t.number).collect::<Vec<_>>(),
            vec![49, 50]
        );
        assert_eq!(total, None);

        let (kept, _) = select(&all, Some(7), None, None);
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0].number, 7);

        // Grep is case-insensitive, searches the assistant's lines too, and
        // is never capped — a grep that matches sixty turns asked for sixty.
        let (kept, total) = select(&all, None, None, Some("ANSWER 4"));
        assert_eq!(
            kept.iter().map(|t| t.number).collect::<Vec<_>>(),
            vec![4, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49]
        );
        assert_eq!(total, None);

        // The filters compose grep-first, so `last` takes the tail of the
        // matches rather than searching only the tail.
        let (kept, _) = select(&all, None, Some(2), Some("question 1"));
        assert_eq!(
            kept.iter().map(|t| t.number).collect::<Vec<_>>(),
            vec![18, 19]
        );
    }

    #[test]
    fn rendering_numbers_turns_over_the_whole_transcript() {
        let all = turns(3);
        let (kept, _) = select(&all, Some(2), None, None);
        assert_eq!(
            render(&kept),
            "## Turn 2 — user\nquestion 2\n\n## Turn 2 — assistant\nanswer 2\n\n"
        );
    }

    /// A Codex journal, as tugcode's writer wrote it, reads as its two
    /// numbered turns, each command and each file written drawn as one line.
    #[test]
    fn a_codex_journal_reads_as_two_numbered_turns() {
        let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(
            "../../../tugcode/src/__tests__/fixtures/codex-journal/01a29a19-d3bd-7cd0-b1ac-5bba48684d93.jsonl",
        );
        let transcript = read(&path);
        assert_eq!(transcript.turns.len(), 2);
        let first = &transcript.turns[0];
        assert_eq!(first.number, 1);
        assert_eq!(first.user, "Reply with exactly these two words: capture ok");
        assert_eq!(first.assistant, ["capture ok".to_string()]);
        let second = &transcript.turns[1];
        assert_eq!(second.number, 2);
        assert!(second.user.starts_with("Do these two things in order."));
        assert!(
            second
                .assistant
                .iter()
                .any(|line| line.starts_with("→ Bash(mkdir made-by-codex")),
            "the command is one line: {:?}",
            second.assistant
        );
        assert!(
            second
                .assistant
                .iter()
                .any(|line| line.starts_with("→ Write(")),
            "the file written is one line: {:?}",
            second.assistant
        );
        assert_eq!(second.assistant.last().map(String::as_str), Some("done"));
        assert_eq!(
            transcript.last_timestamp.as_deref(),
            Some("2026-12-21T09:00:12.000Z")
        );
    }

    /// The transcript contract's fixture (`tuglaws/transcript-contract.md`):
    /// a file written by hand with only the contract's fields reads as its two
    /// numbered turns, the tool call drawn as one line.
    #[test]
    fn the_contract_fixture_reads_as_two_numbered_turns() {
        let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(
            "../../../tugcode/src/__tests__/fixtures/transcript-contract/11111111-2222-4333-8444-555555555555.jsonl",
        );
        let transcript = read(&path);
        let turns: Vec<_> = transcript
            .turns
            .iter()
            .map(|t| (t.number, t.user.as_str(), t.assistant.clone()))
            .collect();
        assert_eq!(
            turns,
            [
                (
                    1,
                    "List the files here.",
                    vec![
                        "Looking.".to_string(),
                        "→ Bash(ls)".to_string(),
                        "Two files: a.txt and b.txt.".to_string(),
                    ]
                ),
                (2, "Thanks. Which is larger?", vec!["b.txt.".to_string()]),
            ]
        );
        assert_eq!(
            transcript.last_timestamp.as_deref(),
            Some("2026-12-21T15:00:06.000Z")
        );
    }
}
