use super::*;
use std::path::PathBuf;

fn fixture(path: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(path)
}

/// A Claude Code history in the shapes that program writes, with every kind
/// of record this reader keeps, folds or leaves out.
fn claude_history() -> PathBuf {
    fixture("src/session_transcript/fixtures/claude-with-pictures.jsonl")
}

fn said(text: &str) -> ConversationItem {
    ConversationItem::Said { text: text.into() }
}

fn prose(text: &str) -> ConversationItem {
    ConversationItem::Prose { text: text.into() }
}

fn tools(count: usize) -> ConversationItem {
    ConversationItem::Tools { count }
}

fn stage(stage: &str, arc: &str, step: Option<usize>) -> ConversationItem {
    ConversationItem::Stage {
        stage: stage.into(),
        arc: arc.into(),
        step,
    }
}

fn pic(record: usize, place: &str, media_type: &str, pasted: bool) -> ConversationItem {
    ConversationItem::Picture {
        picture: PictureRef(format!("00000000-0000-4000-8000-{record:012}:{place}")),
        media_type: media_type.into(),
        pasted,
    }
}

fn user(content: Value) -> String {
    serde_json::json!({ "type": "user", "message": { "content": content } }).to_string()
}

#[test]
fn a_claude_history_reads_as_its_conversation() {
    let read = read_conversation(&claude_history(), &[]);
    let turns: Vec<_> = read.turns.iter().map(|t| (t.number, &t.items)).collect();
    assert_eq!(
        turns,
        [
            (
                1,
                &vec![
                    said("The list has no empty state. Here is what I see."),
                    pic(1, "1", "image/png", true),
                    prose("I'll look at it."),
                    tools(2),
                    pic(8, "0.1", "image/png", false),
                    tools(1),
                    said("Keep it quiet, no button."),
                    pic(11, "1", "image/jpeg", true),
                    prose("One line, then:\n\n```tugchart\n{}\n```"),
                ]
            ),
            (
                4,
                &vec![
                    stage("implement", "empty-list", Some(2)),
                    said("One line is enough."),
                    prose("Step 2 closed."),
                ]
            ),
            (
                6,
                &vec![
                    ConversationItem::Landing {
                        text: "committed 302d43b5d1 · 1 file(s) · +3 −0 · \"Fix it\"".into()
                    },
                    said("Looks right."),
                    prose("Good."),
                ]
            ),
        ]
    );
    assert_eq!(
        read.turns[0].record.as_deref(),
        Some("00000000-0000-4000-8000-000000000001")
    );
    assert_eq!(
        read.turns[0].opened_at.as_deref(),
        Some("2026-12-20T10:00:01.000Z")
    );
}

#[test]
fn a_turns_number_is_the_one_session_show_prints() {
    for path in [
        claude_history(),
        fixture(
            "../../../tugcode/src/__tests__/fixtures/compact-native/0967f3f0-013d-4849-b967-4b66dc702146.jsonl",
        ),
    ] {
        let listed = super::super::read(&path);
        let read = read_conversation(&path, &[]);
        assert!(!read.turns.is_empty());
        for turn in &read.turns {
            let same = &listed.turns[turn.number - 1];
            assert_eq!(same.number, turn.number);
            assert_eq!(same.opened_at, turn.opened_at, "turn {}", turn.number);
        }
    }
}

#[test]
fn a_codex_journal_reads_as_its_conversation() {
    let path = fixture(
        "../../../tugcode/src/__tests__/fixtures/codex-journal/01a29a19-d3bd-7cd0-b1ac-5bba48684d93.jsonl",
    );
    let read = read_conversation(&path, &[]);
    assert_eq!(read.turns.len(), 2);
    assert_eq!(
        read.turns[0].items,
        [
            said("Reply with exactly these two words: capture ok"),
            prose("capture ok"),
        ]
    );
    assert_eq!(
        read.turns[1].items[1..],
        [
            prose("I’ll run the command first, then create `note.txt`."),
            tools(3),
            prose("done"),
        ]
    );
}

#[test]
fn a_call_told_again_under_its_id_is_one_call() {
    let call = |id: &str| {
        serde_json::json!({
            "type": "assistant",
            "message": { "content": [{ "type": "tool_use", "id": id, "name": "Edit" }] },
        })
        .to_string()
    };
    let text = [user("go".into()), call("x"), call("x"), call("y")].join("\n");
    assert_eq!(
        conversation_str(&text, &[]).turns[0].items,
        [said("go"), tools(2)]
    );
}

#[test]
fn a_picture_is_read_back_by_its_reference() {
    let path = claude_history();
    let read = read_conversation(&path, &[]);
    let named: Vec<_> = read
        .turns
        .iter()
        .flat_map(|t| &t.items)
        .filter_map(|item| match item {
            ConversationItem::Picture {
                picture,
                media_type,
                ..
            } => Some((picture, media_type)),
            _ => None,
        })
        .collect();
    assert_eq!(named.len(), 3);
    for (picture, media_type) in named {
        let held = read_picture(&path, picture).expect("the bytes are there");
        assert_eq!(&held.media_type, media_type);
        assert!(held.base64.starts_with("iVBOR"));
    }
}

#[test]
fn a_reference_to_no_picture_reads_nothing() {
    let path = claude_history();
    let at = |place: &str| PictureRef(format!("00000000-0000-4000-8000-{place}"));
    for wrong in [
        at("000000000001:0"),   // the words beside the picture
        at("000000000008:0"),   // the result, not the part
        at("000000000010:0.0"), // a PDF
        at("000000000001:9"),
        at("000000000099:1"),
        PictureRef(":0".into()),
        PictureRef("nonsense".into()),
    ] {
        assert_eq!(read_picture(&path, &wrong), None, "{wrong:?}");
    }
}

#[test]
fn a_type_no_surface_draws_is_neither_named_nor_served() {
    let text = serde_json::json!({
        "type": "user",
        "uuid": "u",
        "message": { "content": [
            { "type": "text", "text": "see" },
            { "type": "image", "source": { "type": "base64", "media_type": "image/svg+xml", "data": "x" } },
        ] },
    })
    .to_string();
    assert_eq!(conversation_str(&text, &[]).turns[0].items, [said("see")]);
    assert_eq!(picture_str(&text, &PictureRef("u:1".into())), None);
}

#[test]
fn what_tug_records_sending_is_not_the_users_words_and_is_spent_once() {
    let text = [user("Continue.".into()), user("Continue.".into())].join("\n");
    let read = conversation_str(&text, &["Continue.".to_owned()]);
    assert_eq!(read.turns.len(), 1);
    assert_eq!(
        (read.turns[0].number, &read.turns[0].items[..]),
        (2, &[said("Continue.")][..])
    );
}

#[test]
fn every_stage_reads_as_a_heading_and_a_typed_command_as_words() {
    let read = |words: &str| {
        conversation_str(&user(words.into()), &[]).turns[0]
            .items
            .clone()
    };
    let place = "\n\nwhere: worktree /w · session s bound · stage x";
    for (ask, expected) in [
        (
            "/tugplug:arc-devise a plan for /p/brief.md, honoring every [B##] decision it records 🢂 demo",
            stage("devise", "demo", None),
        ),
        ("/tugplug:arc-review demo", stage("review", "demo", None)),
        ("/tugplug:arc-audit demo", stage("audit", "demo", None)),
        (
            "/tugplug:arc-implement demo implement one step and end the turn",
            stage("implement", "demo", None),
        ),
        (
            "/tugplug:arc-implement demo Step 12 is still open: finish it, close it, and end the turn; Steps 12-14 remain on this arc",
            stage("implement", "demo", Some(12)),
        ),
    ] {
        assert_eq!(read(&format!("{ask}{place}")), [expected], "{ask}");
    }
    let typed = "/tugplug:arc-review demo";
    assert_eq!(read(typed), [said(typed)]);
    let door = "<command-message>tugplug:arc</command-message>\n<command-name>/tugplug:arc</command-name>\n<command-args>demo a new list</command-args>";
    assert_eq!(read(door), [said("/tugplug:arc demo a new list")]);
}

#[test]
fn a_wake_keeps_the_models_prose_and_shows_no_words() {
    let text = [
        user("<task-notification>\n<task-id>x</task-id>\n</task-notification>".into()),
        serde_json::json!({
            "type": "assistant",
            "message": { "content": [{ "type": "text", "text": "The build is done." }] },
        })
        .to_string(),
    ]
    .join("\n");
    assert_eq!(
        conversation_str(&text, &[]).turns[0].items,
        [prose("The build is done.")]
    );
}

fn reply(text: &str, stop_reason: &str) -> String {
    serde_json::json!({
        "type": "assistant",
        "message": { "stop_reason": stop_reason, "content": [{ "type": "text", "text": text }] },
    })
    .to_string()
}

fn interrupted() -> String {
    user(serde_json::json!([{ "type": "text", "text": "[Request interrupted by user]" }]))
}

/// The items of each turn that has ended, and whether one was being taken.
fn ended(records: &[String]) -> (Vec<Vec<ConversationItem>>, bool) {
    let mut read = conversation_str(&records.join("\n"), &[]);
    let taking = read.keep_ended();
    (read.turns.into_iter().map(|t| t.items).collect(), taking)
}

/// The three blocks tugcast appends, run together after the words as one
/// flat string, which is how a submission is stored before its engine writes it.
#[test]
fn the_appended_blocks_run_together_leave_the_words_and_the_landing() {
    use super::super::{
        ANSWER_FIGURES_HEADING, ANSWER_FIGURES_MARKER, ARC_BLOCK_HEADING, ARC_BLOCK_MARKER,
    };
    let figures = format!("{ANSWER_FIGURES_MARKER}\n{ANSWER_FIGURES_HEADING}\n- draw it");
    let arc = format!("{ARC_BLOCK_MARKER}\n{ARC_BLOCK_HEADING}\n- arc lane");
    let landings = format!("{LANDINGS_MARKER}\n{LANDINGS_HEADING}\n- pushed main");
    let read = conversation_str(&user(format!("Next.{figures}{arc}{landings}").into()), &[]);
    let items = &read.turns[0].items;
    assert_eq!(items.last(), Some(&said("Next.")));
    assert_eq!(items.len(), 2, "{items:?}");
}

#[test]
fn a_turn_being_taken_is_told_from_one_that_has_ended() {
    let first = [user("One.".into()), reply("Done.", "end_turn")];
    let whole = vec![said("One."), prose("Done.")];
    assert_eq!(ended(&first), (vec![whole.clone()], false));

    let mut second = first.to_vec();
    second.extend([user("Two.".into()), reply("Looking.", "tool_use")]);
    assert_eq!(ended(&second), (vec![whole.clone()], true));

    second.push(interrupted());
    let cut = vec![said("Two."), prose("Looking.")];
    assert_eq!(ended(&second), (vec![whole, cut], false));
}

#[test]
fn a_turn_that_goes_on_after_it_ended_keeps_what_it_had_said() {
    let mut records = vec![
        user("One.".into()),
        reply("The build runs.", "end_turn"),
        reply("It finished.", "tool_use"),
    ];
    let had = vec![said("One."), prose("The build runs.")];
    assert_eq!(ended(&records), (vec![had.clone()], true));
    records.push(reply("All green.", "end_turn"));
    let all = [had, vec![prose("It finished."), prose("All green.")]].concat();
    assert_eq!(ended(&records), (vec![all], false));
}

#[test]
fn a_turn_with_nothing_to_show_is_not_one_being_taken() {
    let compact = "<command-name>/compact</command-name>";
    let records = [
        user("One.".into()),
        reply("Done.", "end_turn"),
        user(compact.into()),
    ];
    assert_eq!(
        ended(&records),
        (vec![vec![said("One."), prose("Done.")]], false)
    );
}

#[test]
fn a_stretch_that_opens_or_ends_a_turn_is_known_from_one_that_does_neither() {
    let result =
        user(serde_json::json!([{ "type": "tool_result", "tool_use_id": "t", "content": "ok" }]));
    let side = r#"{"type":"assistant","isSidechain":true,"message":{"stop_reason":"end_turn","content":[]}}"#;
    let quiet = [reply("Looking.", "tool_use"), result, side.to_owned()].join("\n");
    assert!(!opens_or_ends_a_turn(&quiet));
    for edge in [
        user("Two.".into()),
        reply("Done.", "end_turn"),
        interrupted(),
    ] {
        assert!(opens_or_ends_a_turn(&format!("{quiet}\n{edge}")), "{edge}");
    }
}

#[test]
fn a_missing_history_is_an_empty_conversation() {
    let nowhere = Path::new("/nonexistent/history.jsonl");
    assert_eq!(read_conversation(nowhere, &[]), Conversation::default());
    assert_eq!(read_picture(nowhere, &PictureRef("u:0".into())), None);
}

#[test]
fn a_turn_names_the_model_that_answered_last_and_never_the_programs_own_text() {
    let reply = |model: &str| {
        serde_json::json!({
            "type": "assistant",
            "message": { "model": model, "content": [{ "type": "text", "text": "Yes." }] },
        })
        .to_string()
    };
    let asked = |text: &str| {
        serde_json::json!({
            "type": "user", "permissionMode": "default",
            "message": { "content": [{ "type": "text", "text": text }] },
        })
        .to_string()
    };
    let text = [
        asked("One?"),
        reply("claude-opus-4-8"),
        reply("claude-sonnet-4-6"),
        reply("<synthetic>"),
        asked("Two?"),
        reply("<synthetic>"),
    ]
    .join("\n");
    let read = conversation_str(&text, &[]);
    let models: Vec<_> = read.turns.iter().map(|t| t.model.as_deref()).collect();
    assert_eq!(models, [Some("claude-sonnet-4-6"), None]);
}
