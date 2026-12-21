//! Tests for the session-rows family (`control/rows.rs`), driven end-to-end
//! through `handle_control`.

use super::*;

/// Going private takes a session's chunks out of the semantic index and touches no one
/// else's. Going public again does not bring them back: that is deferred, not intended
/// (`briefs/semantic-search-fixups-brief.md`, [B09]).
#[tokio::test]
async fn set_session_private_removes_the_sessions_chunks_from_the_semantic_index() {
    let (mut sup, ledger, _rx) = make_supervisor_with_ledger();
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "sess",
            "ws-1",
            "/proj",
            "card-A",
            1_000,
            "sess",
            None,
        )
        .unwrap();
    let dir = tempfile::tempdir().unwrap();
    let index =
        Arc::new(crate::semantic::SemanticIndex::open(dir.path().join("semantic.db")).unwrap());
    for id in ["sess/u.0", "sess/u.1", "sess-other/u.0"] {
        index.store_for_test(crate::semantic::TRANSCRIPT_KIND, id);
    }
    Arc::get_mut(&mut sup)
        .expect("the test holds the only handle")
        .set_semantic_index(Arc::clone(&index));

    let payload = serde_json::to_vec(&serde_json::json!({
        "action": "set_session_private",
        "session_id": "sess",
        "private": true,
    }))
    .unwrap();
    sup.handle_control("set_session_private", &payload, 10)
        .await
        .expect_handled();

    assert_eq!(
        index.source_ids(crate::semantic::TRANSCRIPT_KIND).unwrap(),
        ["sess-other/u.0"]
    );
}

/// `set_session_private` writes the flag, acks, and pushes the row so the
/// chip can show a resting state ([P05], [Q01]). No fact is recorded for
/// the toggle — recording the act of hiding would leak the hiding.
#[tokio::test]
async fn set_session_private_acks_and_pushes_the_flag() {
    let (sup, ledger, mut rx) = make_supervisor_with_ledger();
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "sess",
            "ws-1",
            "/proj",
            "card-A",
            1_000,
            "sess",
            None,
        )
        .unwrap();
    let facts_before = ledger.facts_for_test().len();

    let payload = serde_json::to_vec(&serde_json::json!({
        "action": "set_session_private",
        "session_id": "sess",
        "private": true,
    }))
    .unwrap();
    sup.handle_control("set_session_private", &payload, 10)
        .await
        .expect_handled();

    let ack = drain_until_action(&mut rx, "set_session_private_ok");
    assert_eq!(ack["session_id"], "sess");
    assert_eq!(ack["private"], true);
    assert!(ledger.is_session_private("sess").unwrap());
    assert_eq!(
        ledger.facts_for_test().len(),
        facts_before,
        "the toggle itself is not a fact"
    );

    // Turning it back off is the same verb; the push carries the new value.
    let payload = serde_json::to_vec(&serde_json::json!({
        "action": "set_session_private",
        "session_id": "sess",
        "private": false,
    }))
    .unwrap();
    sup.handle_control("set_session_private", &payload, 10)
        .await
        .expect_handled();
    let pushed = drain_until_action(&mut rx, "session_updated");
    assert_eq!(pushed["fields"]["private"], false);
    assert!(!ledger.is_session_private("sess").unwrap());
}

/// `attend_session` stamps the user's attention and pushes the row, which is
/// what spends a standing unread mark on every surface ([B04]).
#[tokio::test]
async fn attend_session_spends_a_standing_mark_and_pushes_the_row() {
    let (sup, ledger, mut rx) = make_supervisor_with_ledger();
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "sess",
            "ws-1",
            "/proj",
            "card-A",
            1_000,
            "sess",
            None,
        )
        .unwrap();
    let ended = crate::session_ledger::now_millis();
    ledger.record_turn_end("sess", ended).unwrap();
    let row = ledger.get("sess").unwrap().unwrap();
    assert!(
        row.last_turn_end_at > row.last_attended_at,
        "the mark stands"
    );

    let payload = serde_json::to_vec(&serde_json::json!({
        "action": "attend_session",
        "session_id": "sess",
    }))
    .unwrap();
    sup.handle_control("attend_session", &payload, 10)
        .await
        .expect_handled();

    let pushed = drain_until_action(&mut rx, "session_updated");
    assert_eq!(pushed["session_id"], "sess");
    let attended = pushed["fields"]["last_attended_at"].as_i64().unwrap();
    let end = pushed["fields"]["last_turn_end_at"].as_i64().unwrap();
    assert!(attended >= end, "the pushed row reads as seen");
}

/// A report about a session the ledger has no row for is dropped: there is
/// no ack to send and nothing for the deck to undo.
#[tokio::test]
async fn attend_session_on_an_unknown_session_is_quietly_handled() {
    let (sup, _ledger, _rx) = make_supervisor_with_ledger();
    let payload = serde_json::to_vec(&serde_json::json!({
        "action": "attend_session",
        "session_id": "nope",
    }))
    .unwrap();
    sup.handle_control("attend_session", &payload, 10)
        .await
        .expect_handled();
}

/// A report names the session the user is attending now, and a `null` report
/// says nobody: a turn that completes on the attended session is seen as it
/// ends, and one that completes after the user looked away raises the mark.
#[tokio::test]
async fn attend_session_names_the_attended_session_for_the_turn_end() {
    let (sup, ledger, _rx) = make_supervisor_with_ledger();
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "sess",
            "ws-1",
            "/proj",
            "card-A",
            1_000,
            "sess",
            None,
        )
        .unwrap();
    let attend = |id: serde_json::Value| {
        serde_json::to_vec(&serde_json::json!({ "action": "attend_session", "session_id": id }))
            .unwrap()
    };

    sup.handle_control("attend_session", &attend("sess".into()), 10)
        .await
        .expect_handled();
    ledger
        .record_turn_end("sess", crate::session_ledger::now_millis())
        .unwrap();
    let row = ledger.get("sess").unwrap().unwrap();
    assert!(
        row.last_turn_end_at <= row.last_attended_at,
        "seen as it ended"
    );

    sup.handle_control("attend_session", &attend(serde_json::Value::Null), 10)
        .await
        .expect_handled();
    ledger
        .record_turn_end("sess", crate::session_ledger::now_millis() + 1)
        .unwrap();
    let row = ledger.get("sess").unwrap().unwrap();
    assert!(
        row.last_turn_end_at > row.last_attended_at,
        "the mark stands"
    );
}

#[tokio::test]
async fn set_session_private_on_an_unknown_session_errs() {
    let (sup, _ledger, mut rx) = make_supervisor_with_ledger();
    let payload = serde_json::to_vec(&serde_json::json!({
        "action": "set_session_private",
        "session_id": "nope",
        "private": true,
    }))
    .unwrap();
    sup.handle_control("set_session_private", &payload, 10)
        .await
        .expect_handled();
    let err = drain_until_action(&mut rx, "set_session_private_err");
    assert_eq!(err["reason"], "not_found");
}

/// A refusal names the value it refused in either direction. The client
/// puts back the negation of that value, so an omitted or one-sided field
/// would leave a failed un-private toggle showing "public" over a session
/// the ledger still holds private.
#[tokio::test]
async fn a_refused_toggle_names_the_value_it_refused() {
    let (sup, _ledger, mut rx) = make_supervisor_with_ledger();
    for requested in [true, false] {
        let payload = serde_json::to_vec(&serde_json::json!({
            "action": "set_session_private",
            "session_id": "nope",
            "private": requested,
        }))
        .unwrap();
        sup.handle_control("set_session_private", &payload, 10)
            .await
            .expect_handled();
        let err = drain_until_action(&mut rx, "set_session_private_err");
        assert_eq!(err["session_id"], "nope");
        assert_eq!(err["private"], requested);
    }
}

/// Both rename acks name the rename they answer. The client renames
/// optimistically off a broadcast feed, so an ack it cannot place is one it
/// cannot act on — and the refusal is the only thing that puts the replaced
/// name back.
#[tokio::test]
async fn rename_acks_carry_the_name_they_answer() {
    let (sup, ledger, mut rx) = make_supervisor_with_ledger();
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "sess",
            "ws-1",
            "/proj",
            "card-A",
            1_000,
            "line-A",
            None,
        )
        .unwrap();

    let payload = serde_json::to_vec(&serde_json::json!({
        "action": "rename_session",
        "line_id": "line-A",
        "name": "harbor light",
    }))
    .unwrap();
    sup.handle_control("rename_session", &payload, 10)
        .await
        .expect_handled();
    let ack = drain_until_action(&mut rx, "rename_session_ok");
    assert_eq!(ack["line_id"], "line-A");
    assert_eq!(ack["name"], "harbor light");

    // A cleared name acks as null — the same value the request carried.
    let payload = serde_json::to_vec(&serde_json::json!({
        "action": "rename_session",
        "line_id": "line-A",
        "name": "   ",
    }))
    .unwrap();
    sup.handle_control("rename_session", &payload, 10)
        .await
        .expect_handled();
    let ack = drain_until_action(&mut rx, "rename_session_ok");
    assert!(ack["name"].is_null());

    // And the refusal names it too.
    let payload = serde_json::to_vec(&serde_json::json!({
        "action": "rename_session",
        "line_id": "nope",
        "name": "harbor light",
    }))
    .unwrap();
    sup.handle_control("rename_session", &payload, 10)
        .await
        .expect_handled();
    let err = drain_until_action(&mut rx, "rename_session_err");
    assert_eq!(err["reason"], "not_found");
    assert_eq!(err["name"], "harbor light");
}

/// A rename onto a name another line wears TAKES it ([P11]): the newest
/// gesture wins, the previous holder falls back to its callsign, and the
/// ack names whom the name was taken from so the gesture can say so.
#[tokio::test]
async fn rename_by_line_takes_a_taken_name() {
    let (sup, ledger, mut rx) = make_supervisor_with_ledger();
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "first",
            "ws-1",
            "/proj",
            "card-A",
            1_000,
            "line-A",
            None,
        )
        .unwrap();
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "second",
            "ws-1",
            "/proj",
            "card-B",
            1_000,
            "line-B",
            None,
        )
        .unwrap();
    ledger.rename("line-A", Some("harbor light")).unwrap();

    let payload = serde_json::to_vec(&serde_json::json!({
        "action": "rename_session",
        "line_id": "line-B",
        "name": "harbor light",
    }))
    .unwrap();
    sup.handle_control("rename_session", &payload, 10)
        .await
        .expect_handled();

    let ack = drain_until_action(&mut rx, "rename_session_ok");
    assert_eq!(ack["line_id"], "line-B");
    assert_eq!(ack["displaced"][0]["line_id"], serde_json::json!("line-A"));
    assert_eq!(
        ack["displaced"][0]["tag"],
        serde_json::json!(
            ledger
                .get("first")
                .unwrap()
                .unwrap()
                .tag
                .expect("the displaced line wears a callsign")
        )
    );

    // The name moved: the previous holder lost it, the renamed line wears
    // it.
    assert_eq!(ledger.get("first").unwrap().unwrap().name, None);
    assert!(!ledger.get("first").unwrap().unwrap().name_user_set);
    assert_eq!(
        ledger.get("second").unwrap().unwrap().name.as_deref(),
        Some("harbor light")
    );
}

/// The name lands on the **line**, so every segment of it reads the new
/// name — including one recorded after the rename. That is the whole
/// point of addressing the write by line: a card that rotates its claude
/// id mid-conversation does not go back to being untitled.
#[tokio::test]
async fn a_rename_lands_on_the_line_and_every_segment_reads_it() {
    let (sup, ledger, mut rx) = make_supervisor_with_ledger();
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "root",
            "ws-1",
            "/proj",
            "card-A",
            1_000,
            "line-A",
            None,
        )
        .unwrap();

    let payload = serde_json::to_vec(&serde_json::json!({
        "action": "rename_session",
        "line_id": "line-A",
        "name": "harbor light",
    }))
    .unwrap();
    sup.handle_control("rename_session", &payload, 10)
        .await
        .expect_handled();
    drain_until_action(&mut rx, "rename_session_ok");

    // A rotation joins the line after the rename has already landed.
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "stage",
            "ws-1",
            "/proj",
            "card-A",
            2_000,
            "line-A",
            None,
        )
        .unwrap();
    assert_eq!(
        ledger.get("stage").unwrap().unwrap().name.as_deref(),
        Some("harbor light"),
        "the segment reads the line's name through the join"
    );
    assert_eq!(
        ledger.get("root").unwrap().unwrap().name.as_deref(),
        Some("harbor light")
    );
}

#[tokio::test]
async fn trash_of_terminal_live_session_is_refused() {
    let tmp = tempfile::tempdir().unwrap();
    let registry_root = tmp.path().join("registry");
    write_registry_entry(&registry_root, "held-row", std::process::id(), "1");
    let ledger = Arc::new(SessionLedger::open_in_memory().expect("ledger open"));
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "held-row",
            "ws-1",
            "/proj/alpha",
            "c1",
            1_000,
            "held-row",
            None,
        )
        .unwrap();
    ledger.mark_closed("held-row").unwrap();
    let (sup, ledger, mut rx) = make_supervisor_for_ledger(ledger, Some(registry_root));

    let payload = serde_json::to_vec(&serde_json::json!({
        "action": "trash_session",
        "session_id": "held-row",
    }))
    .unwrap();
    sup.handle_control("trash_session", &payload, 10)
        .await
        .expect_handled();

    let response = drain_until_action(&mut rx, "trash_session_err");
    assert_eq!(response["reason"], "session_live_in_terminal");
    assert!(
        ledger.get("held-row").unwrap().is_some(),
        "refused trash must leave the row intact"
    );
}

#[tokio::test]
async fn trash_external_session_moves_jsonl_without_ledger_row() {
    let tmp = tempfile::tempdir().unwrap();
    let claude_root = tmp.path().join("projects");
    let ledger = Arc::new(
        SessionLedger::open_with_claude_home(
            tmp.path().join("sessions.db"),
            tugcore::claude_home::ClaudeHome::at(tmp.path()),
        )
        .unwrap(),
    );
    let (sup, _ledger, mut rx) = make_supervisor_for_ledger(ledger, None);
    let jsonl_path = seed_external_jsonl(&claude_root, "/proj/alpha", EXTERNAL_ID, "to trash");

    let payload = serde_json::to_vec(&serde_json::json!({
        "action": "trash_session",
        "session_id": EXTERNAL_ID,
        "project_dir": "/proj/alpha",
    }))
    .unwrap();
    sup.handle_control("trash_session", &payload, 10)
        .await
        .expect_handled();

    let response = drain_until_action(&mut rx, "trash_session_ok");
    assert_eq!(response["session_id"], EXTERNAL_ID);
    assert!(
        !jsonl_path.exists(),
        "JSONL must be moved out of the project dir"
    );
    let trash_root = claude_root
        .join(tugcore::claude_home::encode_project_dir("/proj/alpha"))
        .join(".tug-trash");
    assert!(trash_root.exists(), "JSONL must land in .tug-trash");

    // Second trash of the same id: nothing on disk, no row → not_found.
    sup.handle_control("trash_session", &payload, 10)
        .await
        .expect_handled();
    let response = drain_until_action(&mut rx, "trash_session_err");
    assert_eq!(response["reason"], "not_found");
}

#[tokio::test]
async fn trash_unledgered_session_without_project_dir_errors_cleanly() {
    let tmp = tempfile::tempdir().unwrap();
    let ledger = Arc::new(
        SessionLedger::open_with_claude_home(
            tmp.path().join("sessions.db"),
            tugcore::claude_home::ClaudeHome::at(tmp.path()),
        )
        .unwrap(),
    );
    let (sup, _ledger, mut rx) = make_supervisor_for_ledger(ledger, None);
    let payload = serde_json::to_vec(&serde_json::json!({
        "action": "trash_session",
        "session_id": "no-such-session",
    }))
    .unwrap();
    sup.handle_control("trash_session", &payload, 10)
        .await
        .expect_handled();
    let response = drain_until_action(&mut rx, "trash_session_err");
    assert_eq!(response["reason"], "not_found");
}

#[tokio::test]
async fn trash_session_drops_row_and_broadcasts_removed() {
    let (sup, ledger, mut rx) = make_supervisor_with_ledger();

    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "s1",
            "ws-1",
            "/p",
            "c1",
            1_000,
            "s1",
            None,
        )
        .unwrap();
    ledger.mark_closed("s1").unwrap();
    // Drain whatever the seed wrote.
    while rx.try_recv().is_ok() {}

    let payload = serde_json::to_vec(&serde_json::json!({
        "action": "trash_session",
        "session_id": "s1",
    }))
    .unwrap();
    sup.handle_control("trash_session", &payload, 10)
        .await
        .expect_handled();

    // session_updated push first, then trash_session_ok ack.
    let push = drain_until_action(&mut rx, "session_updated");
    assert_eq!(push["session_id"], "s1");
    assert_eq!(push["removed"], true);

    // The receiver was reset by drain_until_action consuming the push;
    // re-drain to find the ok frame.
    let ack = drain_until_action(&mut rx, "trash_session_ok");
    assert_eq!(ack["session_id"], "s1");
    assert!(ledger.get("s1").unwrap().is_none());
}

/// An index holding `session`'s sources of every kind, and another session's.
fn index_holding(dir: &tempfile::TempDir, session: &str) -> Arc<crate::semantic::SemanticIndex> {
    let index =
        Arc::new(crate::semantic::SemanticIndex::open(dir.path().join("semantic.db")).unwrap());
    for kind in [
        crate::semantic::TRANSCRIPT_KIND,
        crate::semantic::FACT_KIND,
        crate::semantic::POST_KIND,
    ] {
        index.store_for_test(kind, &format!("{session}/1"));
        index.store_for_test(kind, "someone-else/1");
    }
    index
}

fn assert_only_someone_else_is_left(index: &crate::semantic::SemanticIndex) {
    for kind in [
        crate::semantic::TRANSCRIPT_KIND,
        crate::semantic::FACT_KIND,
        crate::semantic::POST_KIND,
    ] {
        assert_eq!(
            index.source_ids(kind).unwrap(),
            ["someone-else/1"],
            "{kind}"
        );
    }
}

/// Trashing a ledger row takes the session's text out of the semantic index.
#[tokio::test]
async fn trashing_a_row_removes_its_sources_from_the_semantic_index() {
    let (mut sup, ledger, mut rx) = make_supervisor_with_ledger();
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "s1",
            "ws-1",
            "/p",
            "c1",
            1_000,
            "s1",
            None,
        )
        .unwrap();
    ledger.mark_closed("s1").unwrap();
    let dir = tempfile::tempdir().unwrap();
    let index = index_holding(&dir, "s1");
    Arc::get_mut(&mut sup)
        .expect("the test holds the only handle")
        .set_semantic_index(Arc::clone(&index));

    let payload = serde_json::to_vec(&serde_json::json!({
        "action": "trash_session",
        "session_id": "s1",
    }))
    .unwrap();
    sup.handle_control("trash_session", &payload, 10)
        .await
        .expect_handled();

    drain_until_action(&mut rx, "trash_session_ok");
    assert_only_someone_else_is_left(&index);
}

/// Trashing an external session, which has no ledger row and whose JSONL move is the
/// whole operation, takes its text out of the semantic index too.
#[tokio::test]
async fn trashing_an_external_session_removes_its_sources_from_the_semantic_index() {
    let tmp = tempfile::tempdir().unwrap();
    let claude_root = tmp.path().join("projects");
    let ledger = Arc::new(
        SessionLedger::open_with_claude_home(
            tmp.path().join("sessions.db"),
            tugcore::claude_home::ClaudeHome::at(tmp.path()),
        )
        .unwrap(),
    );
    let (mut sup, _ledger, mut rx) = make_supervisor_for_ledger(ledger, None);
    seed_external_jsonl(&claude_root, "/proj/alpha", EXTERNAL_ID, "to trash");
    let index = index_holding(&tmp, EXTERNAL_ID);
    Arc::get_mut(&mut sup)
        .expect("the test holds the only handle")
        .set_semantic_index(Arc::clone(&index));

    let payload = serde_json::to_vec(&serde_json::json!({
        "action": "trash_session",
        "session_id": EXTERNAL_ID,
        "project_dir": "/proj/alpha",
    }))
    .unwrap();
    sup.handle_control("trash_session", &payload, 10)
        .await
        .expect_handled();

    drain_until_action(&mut rx, "trash_session_ok");
    assert_only_someone_else_is_left(&index);
}

#[tokio::test]
async fn trash_session_on_live_row_returns_error() {
    let (sup, ledger, mut rx) = make_supervisor_with_ledger();
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "live1",
            "ws-1",
            "/p",
            "c1",
            1_000,
            "live1",
            None,
        )
        .unwrap();
    while rx.try_recv().is_ok() {}

    let payload = serde_json::to_vec(&serde_json::json!({
        "action": "trash_session",
        "session_id": "live1",
    }))
    .unwrap();
    sup.handle_control("trash_session", &payload, 10)
        .await
        .expect_handled();

    let err = drain_until_action(&mut rx, "trash_session_err");
    assert_eq!(err["session_id"], "live1");
    assert_eq!(err["reason"], "session_is_live");
    assert!(ledger.get("live1").unwrap().is_some(), "row retained");
}

/// A pick on a line writes its emblem and tint, pushes the line's row so every
/// surface redraws it, and acks with what was asked; a pick the ledger cannot
/// place or the set does not hold is refused with nothing written.
#[tokio::test]
async fn set_emblem_on_a_line_writes_its_look_and_pushes_its_row() {
    let (sup, ledger, mut rx) = make_supervisor_with_ledger();
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "sess",
            "ws-1",
            "/proj",
            "card-A",
            1_000,
            "line-A",
            None,
        )
        .unwrap();
    let send = |body: serde_json::Value| serde_json::to_vec(&body).unwrap();

    sup.handle_control(
        "set_emblem",
        &send(serde_json::json!({"action": "set_emblem", "line_id": "line-A", "emblem": "crane", "tint": 3})),
        10,
    )
    .await
    .expect_handled();
    let pushed = drain_until_action(&mut rx, "session_updated");
    assert_eq!(pushed["fields"]["emblem"], "crane");
    assert_eq!(pushed["fields"]["tint"], 3);
    let ack = drain_until_action(&mut rx, "set_emblem_ok");
    assert_eq!(ack["line_id"], "line-A");
    assert_eq!(ack["emblem"], "crane");
    let row = ledger.get("sess").unwrap().unwrap();
    assert_eq!((row.emblem.as_deref(), row.tint), (Some("crane"), Some(3)));

    for (line, emblem, tint, reason) in [
        (
            "line-A",
            "nonesuch",
            serde_json::Value::Null,
            "not_an_emblem",
        ),
        ("line-A", "sun", serde_json::json!(0), "bad_tint"),
        ("nope", "sun", serde_json::Value::Null, "not_found"),
    ] {
        sup.handle_control(
            "set_emblem",
            &send(serde_json::json!({"action": "set_emblem", "line_id": line, "emblem": emblem, "tint": tint})),
            10,
        )
        .await
        .expect_handled();
        let err = drain_until_action(&mut rx, "set_emblem_err");
        assert_eq!(err["reason"], reason);
        assert_eq!(err["emblem"], emblem);
    }
    let row = ledger.get("sess").unwrap().unwrap();
    assert_eq!((row.emblem.as_deref(), row.tint), (Some("crane"), Some(3)));
}

/// The picker's read of the rotation answers, and says when it cannot: a
/// ledger with no rotation is `known: false` with nothing marked, so the
/// picker marks nothing rather than guessing.
#[tokio::test]
async fn emblem_marks_answers_what_the_rotation_has_used() {
    let (sup, _ledger, mut rx) = make_supervisor_with_ledger();
    sup.handle_control("emblem_marks", b"{\"action\":\"emblem_marks\"}", 10)
        .await
        .expect_handled();
    let ack = drain_until_action(&mut rx, "emblem_marks_ok");
    assert_eq!(ack["known"], false);
    assert_eq!(ack["used"], serde_json::json!([]));
}
