//! Tests for the spawn path (`spawn.rs`): bind-time replay, the spawn budget,
//! the directory change, and the terminal-liveness gate on a resume.

use super::*;

// ---- handle_control: spawn_session ----

// ---- bind-time persisted-metadata replay (Step 2a.1) ----
//
// claude is silent in stream-json mode until the first user message,
// so a resumed / known session must surface its last-known metadata
// from the persisted sqlite row on bind. These pin
// `persisted_metadata_replay_frame`'s three branches against a real
// in-memory `SessionLedger`: persisted row replays when the in-memory
// slot is empty; brand-new (no row, no slot) replays nothing; the
// in-memory slot wins over the persisted row when both exist.

/// A supervisor wired with a real in-memory `SessionLedger` (the
/// sqlite read/write handle), a stall spawner (eager spawn installs
/// plumbing but never produces claude output), and the metadata
/// broadcast receiver. Mirrors `make_supervisor_with_store` but
/// threads `Some(ledger)` so `persisted_metadata_replay_frame` can
/// read the persisted row.
fn make_supervisor_with_real_ledger() -> (
    AgentSupervisor,
    broadcast::Receiver<Frame>,
    Arc<crate::session_ledger::SessionLedger>,
) {
    let (state_tx, _state_rx) = broadcast::channel(512);
    let (meta_tx, meta_rx) = broadcast::channel(32);
    let (code_tx, _code_rx) = broadcast::channel(32);
    let (control_tx, _control_rx) = broadcast::channel(512);
    let registry = Arc::new(WorkspaceRegistry::new_for_test());
    let cancel = CancellationToken::new();
    let ledger = Arc::new(SessionLedger::open_in_memory().expect("ledger open"));
    let recorder: Arc<dyn SessionsRecorder> =
        Arc::new(LedgerSessionsRecorder::new(Arc::clone(&ledger)));
    let (sup, mut register_rx) = AgentSupervisor::new_with_ledger(
        SessionScopedFeed::from_sender(FeedId::SESSION_STATE, state_tx, LagPolicy::Warn),
        SessionScopedFeed::from_sender(FeedId::SESSION_SIDEBAND, meta_tx, LagPolicy::Warn),
        SessionScopedFeed::from_sender(FeedId::CODE_OUTPUT, code_tx, LagPolicy::Warn),
        SessionScopedFeed::new(FeedId::ACTIVITY, 64, LagPolicy::Warn),
        control_tx,
        recorder,
        Some(Arc::clone(&ledger)),
        stall_spawner_factory(),
        AgentSupervisorConfig::default(),
        registry,
        cancel,
        SupervisorDeps::default(),
    );
    tokio::spawn(async move { while register_rx.recv().await.is_some() {} });
    (sup, meta_rx, ledger)
}

/// A persisted `system_metadata` payload carrying model / version /
/// mode — the shape the bridge merges and writes per turn.
fn persisted_metadata_payload(model: &str) -> Vec<u8> {
    serde_json::to_vec(&serde_json::json!({
        "type": "system_metadata",
        "model": model,
        "version": "2.1.157",
        "permissionMode": "acceptEdits",
    }))
    .unwrap()
}

#[tokio::test]
async fn test_spawn_session_replays_persisted_metadata_when_slot_empty() {
    let (sup, mut meta_rx, ledger) = make_supervisor_with_real_ledger();

    // Persist a row keyed by the (un-forked) session id, then bind a
    // ledger entry whose in-memory slot is empty — the fresh-process
    // resume case.
    let payload = persisted_metadata_payload("claude-opus-4-8[1m]");
    ledger
        .record_session_metadata("sess-1", &payload, 1_000)
        .unwrap();
    let entry = insert_ledger_entry(&sup, &TugSessionId::new("sess-1")).await;
    assert!(
        entry.lock().await.latest_metadata.is_none(),
        "precondition: in-memory slot is empty",
    );

    sup.handle_control("spawn_session", &spawn_payload("card-1", "sess-1"), 10)
        .await
        .expect_handled();

    let received = meta_rx.try_recv().expect("persisted replay frame present");
    assert_eq!(received.feed_id, FeedId::SESSION_SIDEBAND);
    // The replay is the persisted row stamped with the bound session's
    // tug id — the persisted payload itself is untagged (the bridge
    // merges the raw line, pre-splice), and the client drops untagged
    // sideband frames per the [D06]/[D11] session filter.
    let received_json: serde_json::Value = serde_json::from_slice(&received.payload).unwrap();
    assert_eq!(
        received_json.get("tug_session_id").and_then(|v| v.as_str()),
        Some("sess-1"),
        "replay frame is stamped with the bound tug session id",
    );
    let mut expected: serde_json::Value = serde_json::from_slice(&payload).unwrap();
    expected["tug_session_id"] = serde_json::Value::String("sess-1".into());
    assert_eq!(
        received_json, expected,
        "replay frame is the persisted row payload plus the stamp",
    );
    assert!(
        meta_rx.try_recv().is_err(),
        "only a single replay frame is emitted",
    );
}

#[test]
fn stamp_tug_session_id_adds_field_to_untagged_payload() {
    let payload = br#"{"type":"system_metadata","model":"claude-opus-4-8"}"#.to_vec();
    let out = stamp_tug_session_id(payload, "sess-9");
    let v: serde_json::Value = serde_json::from_slice(&out).unwrap();
    assert_eq!(v["tug_session_id"], "sess-9");
    assert_eq!(v["model"], "claude-opus-4-8");
}

#[test]
fn stamp_tug_session_id_overwrites_stale_tag() {
    let payload = br#"{"tug_session_id":"old-sess","type":"system_metadata"}"#.to_vec();
    let out = stamp_tug_session_id(payload, "new-sess");
    let v: serde_json::Value = serde_json::from_slice(&out).unwrap();
    assert_eq!(v["tug_session_id"], "new-sess");
}

#[test]
fn stamp_tug_session_id_splices_unparseable_blob() {
    // Truncated JSON: serde refuses, the splice fallback still lands the
    // tag after the first brace (matching the live relay's behavior).
    let payload = br#"{"type":"system_metadata","model":"clau"#.to_vec();
    let out = stamp_tug_session_id(payload, "sess-9");
    let s = String::from_utf8(out).unwrap();
    assert!(s.starts_with(r#"{"tug_session_id":"sess-9","#));
}

#[tokio::test]
async fn test_spawn_session_no_persisted_row_fires_no_replay() {
    let (sup, mut meta_rx, _ledger) = make_supervisor_with_real_ledger();

    // Ledger handle present but no persisted row and no in-memory slot
    // (a genuinely brand-new session) → no replay.
    insert_ledger_entry(&sup, &TugSessionId::new("sess-1")).await;

    sup.handle_control("spawn_session", &spawn_payload("card-1", "sess-1"), 10)
        .await
        .expect_handled();

    assert!(
        meta_rx.try_recv().is_err(),
        "no replay for a session with no persisted row and no in-memory slot",
    );
}

#[tokio::test]
async fn test_spawn_session_clears_errored_state_on_retry() {
    // Regression for the 2026-07-22 commit-xp incident: after a
    // (mis)classified resume_failed left the entry `Errored`, the picker's
    // Retry re-spawned but the entry stayed terminal, so the dispatcher
    // dropped every frame and replay was skipped — the card came back
    // empty even though the JSONL was intact. A spawn request for an
    // `Errored` entry must clear it back so the eager spawn proceeds,
    // WITHOUT wiping the resume identity.
    let (sup, _meta_rx, _ledger) = make_supervisor_with_real_ledger();

    let entry = insert_ledger_entry(&sup, &TugSessionId::new("sess-1")).await;
    {
        let mut e = entry.lock().await;
        e.spawn_state = SpawnState::Errored;
        e.engine_session_id = Some("sess-1".to_string());
        e.session_mode = SessionMode::Resume;
    }

    sup.handle_control("spawn_session", &spawn_payload("card-1", "sess-1"), 10)
        .await
        .expect_handled();

    let e = entry.lock().await;
    assert_ne!(
        e.spawn_state,
        SpawnState::Errored,
        "Retry must clear the errored state so the respawn can proceed",
    );
    assert_eq!(
        e.engine_session_id.as_deref(),
        Some("sess-1"),
        "the resume identity is preserved — recovery resumes the intact JSONL",
    );
    assert_eq!(
        e.session_mode,
        SessionMode::Resume,
        "the session mode is preserved (unlike a New-session discard)",
    );
}

#[tokio::test]
async fn test_spawn_session_replays_persisted_capabilities_when_slot_empty() {
    let (sup, mut meta_rx, ledger) = make_supervisor_with_real_ledger();

    // Persist ONLY a capabilities row (no metadata row, no in-memory
    // slots) — the app-restart resume case: the old process's
    // `latest_capabilities` died with it, and the health-gated resume
    // handshake hasn't answered yet. The persisted payload carries the
    // ORIGINAL spawn's tag; the replay must re-stamp with the bound id.
    let payload = serde_json::to_vec(&serde_json::json!({
        "type": "session_capabilities",
        "tug_session_id": "sess-original",
        "version": "2.1.207",
        "models": [{ "value": "default", "displayName": "Default" }],
        "commands": ["tugplug:implement", "commit"],
    }))
    .unwrap();
    ledger
        .record_session_capabilities("sess-1", &payload, 1_000)
        .unwrap();
    let entry = insert_ledger_entry(&sup, &TugSessionId::new("sess-1")).await;
    assert!(
        entry.lock().await.latest_capabilities.is_none(),
        "precondition: in-memory capabilities slot is empty",
    );

    sup.handle_control("spawn_session", &spawn_payload("card-1", "sess-1"), 10)
        .await
        .expect_handled();

    let received = meta_rx
        .try_recv()
        .expect("persisted capabilities replay present");
    assert_eq!(received.feed_id, FeedId::SESSION_SIDEBAND);
    let received_json: serde_json::Value = serde_json::from_slice(&received.payload).unwrap();
    assert_eq!(
        received_json.get("type").and_then(|v| v.as_str()),
        Some("session_capabilities"),
    );
    assert_eq!(
        received_json.get("tug_session_id").and_then(|v| v.as_str()),
        Some("sess-1"),
        "replay is stamped with the BOUND tug id, overwriting the original spawn's tag",
    );
    assert_eq!(
        received_json
            .get("commands")
            .and_then(|v| v.as_array())
            .map(|a| a.len()),
        Some(2),
        "the persisted command catalog rides the replay intact",
    );
    assert!(
        meta_rx.try_recv().is_err(),
        "only the capabilities frame is replayed (no metadata row exists)",
    );
}

#[tokio::test]
async fn test_spawn_session_in_memory_capabilities_wins_over_persisted() {
    let (sup, mut meta_rx, ledger) = make_supervisor_with_real_ledger();

    // Both a persisted capabilities row AND an in-memory slot exist;
    // the freshest (in-memory, captured this process) wins.
    let persisted = serde_json::to_vec(&serde_json::json!({
        "type": "session_capabilities",
        "version": "2.1.204",
        "commands": ["stale"],
    }))
    .unwrap();
    ledger
        .record_session_capabilities("sess-1", &persisted, 1_000)
        .unwrap();
    let entry = insert_ledger_entry(&sup, &TugSessionId::new("sess-1")).await;
    let in_memory = Frame::new(
        FeedId::SESSION_SIDEBAND,
        serde_json::to_vec(&serde_json::json!({
            "type": "session_capabilities",
            "tug_session_id": "sess-1",
            "version": "2.1.207",
            "commands": ["tugplug:implement", "fresh"],
        }))
        .unwrap(),
    );
    entry.lock().await.latest_capabilities = Some(in_memory.clone());

    sup.handle_control("spawn_session", &spawn_payload("card-1", "sess-1"), 10)
        .await
        .expect_handled();

    let received = meta_rx.try_recv().expect("capabilities replay present");
    assert_eq!(
        received.payload, in_memory.payload,
        "the in-memory slot is replayed verbatim; the persisted row is not consulted",
    );
    assert!(meta_rx.try_recv().is_err(), "single replay frame only");
}

#[tokio::test]
async fn test_spawn_session_in_memory_slot_wins_over_persisted() {
    let (sup, mut meta_rx, ledger) = make_supervisor_with_real_ledger();

    // Both a persisted row AND an in-memory slot exist; the freshest
    // (in-memory) wins, and the persisted row is not consulted.
    let persisted = persisted_metadata_payload("claude-opus-4-6");
    ledger
        .record_session_metadata("sess-1", &persisted, 1_000)
        .unwrap();
    let entry = insert_ledger_entry(&sup, &TugSessionId::new("sess-1")).await;
    let in_memory = fake_metadata_frame("sess-1");
    entry.lock().await.latest_metadata = Some(in_memory.clone());

    sup.handle_control("spawn_session", &spawn_payload("card-1", "sess-1"), 10)
        .await
        .expect_handled();

    let received = meta_rx.try_recv().expect("replay frame present");
    assert_eq!(
        received, in_memory,
        "in-memory slot wins over the persisted row",
    );
    assert_ne!(
        received.payload, persisted,
        "persisted row is not consulted when the slot is populated",
    );
    assert!(meta_rx.try_recv().is_err(), "single replay frame");
}

/// A `session_capabilities` payload — the turn-free `initialize` model
/// list / command catalog, tagged so the merger and the client route
/// it apart from `system_metadata`.
fn fake_capabilities_frame() -> Frame {
    let body = serde_json::json!({
        "type": "session_capabilities",
        "models": [{ "value": "default", "displayName": "Default (recommended)" }],
        "commands": [],
    });
    Frame::new(FeedId::SESSION_SIDEBAND, serde_json::to_vec(&body).unwrap())
}

#[tokio::test]
async fn test_spawn_session_replays_capabilities_on_bind() {
    // Capabilities are broadcast once per spawn; a reconnect / HMR
    // remount that binds afterward must still get them replayed so the
    // /model picker keeps its data. They replay independently of the
    // metadata slot (here: capabilities present, no metadata) and
    // carry the SESSION_SIDEBAND feed id.
    let (sup, mut meta_rx, _ledger) = make_supervisor_with_real_ledger();

    let entry = insert_ledger_entry(&sup, &TugSessionId::new("sess-1")).await;
    let caps = fake_capabilities_frame();
    entry.lock().await.latest_capabilities = Some(caps.clone());

    sup.handle_control("spawn_session", &spawn_payload("card-1", "sess-1"), 10)
        .await
        .expect_handled();

    let received = meta_rx
        .try_recv()
        .expect("capabilities replay frame present");
    assert_eq!(received, caps, "the capabilities slot replays on bind");
    assert_eq!(received.feed_id, FeedId::SESSION_SIDEBAND);
    assert!(meta_rx.try_recv().is_err(), "only the capabilities frame");
}

#[tokio::test]
async fn test_spawn_session_replays_metadata_and_capabilities_together() {
    // When both slots are populated (a reconnect to a session that has
    // run a turn AND handshaken), bind replays BOTH — one
    // system_metadata frame and one session_capabilities frame.
    let (sup, mut meta_rx, _ledger) = make_supervisor_with_real_ledger();

    let entry = insert_ledger_entry(&sup, &TugSessionId::new("sess-1")).await;
    let metadata = fake_metadata_frame("sess-1");
    let caps = fake_capabilities_frame();
    {
        let mut e = entry.lock().await;
        e.latest_metadata = Some(metadata.clone());
        e.latest_capabilities = Some(caps.clone());
    }

    sup.handle_control("spawn_session", &spawn_payload("card-1", "sess-1"), 10)
        .await
        .expect_handled();

    // Metadata replays first (it is the on-bind chip source), then
    // capabilities. Both ride SESSION_SIDEBAND; the client routes them
    // by payload `type`.
    let first = meta_rx.try_recv().expect("metadata replay frame");
    assert_eq!(first, metadata, "metadata replays first");
    let second = meta_rx.try_recv().expect("capabilities replay frame");
    assert_eq!(second, caps, "capabilities replays second");
    assert!(meta_rx.try_recv().is_err(), "exactly two replay frames");
}

/// A `rate_limit_event` payload — the per-turn subscription-quota
/// broadcast, tagged so the merger and the client route it apart from
/// `system_metadata` / `session_capabilities`.
fn fake_rate_limit_frame() -> Frame {
    let body = serde_json::json!({
        "type": "rate_limit_event",
        "rate_limit_info": {
            "status": "warning",
            "resetsAt": 1_700_000_000,
            "rateLimitType": "five_hour",
            "overageStatus": "accepted",
            "isUsingOverage": false,
        },
        "ipc_version": 2,
    });
    Frame::new(FeedId::SESSION_SIDEBAND, serde_json::to_vec(&body).unwrap())
}

#[tokio::test]
async fn test_spawn_session_replays_rate_limit_on_bind() {
    // The per-turn quota broadcast is in-memory only, like capabilities;
    // a reconnect / HMR remount that binds after the last broadcast flew
    // must still get it replayed so the Z4B rate-limit chip keeps its
    // state — which matters most when the session is hard rate-limited
    // and cannot start a turn to refresh it. It replays independently of
    // the metadata / capabilities slots and carries the SESSION_SIDEBAND
    // feed id.
    let (sup, mut meta_rx, _ledger) = make_supervisor_with_real_ledger();

    let entry = insert_ledger_entry(&sup, &TugSessionId::new("sess-1")).await;
    let rate_limit = fake_rate_limit_frame();
    entry.lock().await.latest_rate_limit = Some(rate_limit.clone());

    sup.handle_control("spawn_session", &spawn_payload("card-1", "sess-1"), 10)
        .await
        .expect_handled();

    let received = meta_rx.try_recv().expect("rate-limit replay frame present");
    assert_eq!(received, rate_limit, "the rate-limit slot replays on bind");
    assert_eq!(received.feed_id, FeedId::SESSION_SIDEBAND);
    assert!(meta_rx.try_recv().is_err(), "only the rate-limit frame");
}

// ---- P13: spawn budget (concurrent cap + rate limit) ----

/// Shared helper: insert a synthetic ledger entry and set its
/// `spawn_state` to the given value under the per-entry mutex. Used
/// by the P13 tests to preload the ledger without driving the
/// dispatcher + bridge stack end-to-end.
async fn preload_entry_in_state(
    sup: &AgentSupervisor,
    tug_session_id: &TugSessionId,
    state: SpawnState,
) {
    let entry_arc = insert_ledger_entry(sup, tug_session_id).await;
    let mut entry = entry_arc.lock().await;
    entry.spawn_state = state;
}

#[tokio::test]
async fn test_spawn_session_cap_excludes_idle_and_errored_entries() {
    // Cap = 2. Preload one `Idle` + one `Errored` entry. Neither
    // counts against the budget, so a third fresh spawn succeeds.
    let config = AgentSupervisorConfig {
        max_concurrent_sessions: 2,
        max_spawns_per_minute: 100,
        ..Default::default()
    };
    let (sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store_config(config);

    preload_entry_in_state(&sup, &TugSessionId::new("sess-idle"), SpawnState::Idle).await;
    preload_entry_in_state(&sup, &TugSessionId::new("sess-err"), SpawnState::Errored).await;

    // Fresh spawn of a third tug_session_id succeeds because active
    // (Spawning+Live) count is 0.
    sup.handle_control("spawn_session", &spawn_payload("card-new", "sess-new"), 10)
        .await
        .expect_handled_with("Idle+Errored do not consume cap slots");
}

#[tokio::test]
async fn test_spawn_session_reconnect_bypasses_cap() {
    // Cap = 1. Preload a single `Live` entry at the cap. A
    // *reconnect* `spawn_session` for the SAME tug_session_id must
    // succeed — the existing entry is reused and no new subprocess
    // is implied.
    let config = AgentSupervisorConfig {
        max_concurrent_sessions: 1,
        max_spawns_per_minute: 100,
        ..Default::default()
    };
    let (sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store_config(config);

    preload_entry_in_state(&sup, &TugSessionId::new("sess-1"), SpawnState::Live).await;

    // Reconnect: same tug_session_id as the preloaded entry.
    sup.handle_control("spawn_session", &spawn_payload("card-1", "sess-1"), 10)
        .await
        .expect_handled_with("reconnect must bypass the concurrent cap");

    // A *fresh* spawn for a different tsid with cap=1 still trips.
    let err = sup
        .handle_control("spawn_session", &spawn_payload("card-2", "sess-2"), 10)
        .await
        .expect_error();
    assert_eq!(
        err,
        ControlError::CapExceeded {
            reason: "concurrent_session_cap_exceeded"
        }
    );
}

#[tokio::test]
async fn a_spawn_for_a_live_entry_broadcasts_live_not_pending() {
    // A relaunched shell's restore, a workspace shown again and a reconnect
    // all send `spawn_session` for a session this process already runs. The
    // SESSION_STATE word that spawn broadcasts has to be the entry's own:
    // `pending` here, with no `session_init` ever coming to say `live`
    // again, left the shell reading the child as gone, and a dormant body
    // revealed over it skipped its catch-up and woke frozen where it slept
    // (the 2026-10-25 stuck `comely-peach` card).
    let (sup, mut state_rx, _meta_rx, _control_rx) = make_supervisor_with_store();
    preload_entry_in_state(&sup, &TugSessionId::new("sess-1"), SpawnState::Live).await;

    sup.handle_control("spawn_session", &spawn_payload("card-1", "sess-1"), 10)
        .await
        .expect_handled_with("a spawn for a live entry is a reconnect");

    let (session, state) =
        session_state_of(&state_rx.try_recv().expect("the spawn broadcasts a state"));
    assert_eq!(session, "sess-1");
    assert_eq!(state, "live");
    // No `spawning` follows: nothing was spawned.
    assert!(
        state_rx.try_recv().is_err(),
        "a live entry's spawn broadcasts one word"
    );
}

#[tokio::test]
async fn a_fresh_spawn_still_broadcasts_pending_first() {
    let (sup, mut state_rx, _meta_rx, _control_rx) = make_supervisor_with_store();
    sup.handle_control("spawn_session", &spawn_payload("card-1", "sess-1"), 10)
        .await
        .expect_handled();
    let (_, state) = session_state_of(&state_rx.try_recv().expect("the spawn broadcasts a state"));
    assert_eq!(state, "pending");
}

#[tokio::test]
async fn test_spawn_session_rate_limit_rejects_after_budget_exhausted() {
    // Cap very high, rate = 2. The third fresh spawn within 60s
    // trips the leaky bucket even though the concurrent cap has
    // plenty of room.
    let config = AgentSupervisorConfig {
        max_concurrent_sessions: 100,
        max_spawns_per_minute: 2,
        ..Default::default()
    };
    let (sup, mut state_rx, _meta_rx, _control_rx) = make_supervisor_with_store_config(config);

    sup.handle_control("spawn_session", &spawn_payload("card-1", "sess-1"), 10)
        .await
        .expect_handled_with("first spawn admitted");
    sup.handle_control("spawn_session", &spawn_payload("card-2", "sess-2"), 10)
        .await
        .expect_handled_with("second spawn admitted");

    let err = sup
        .handle_control("spawn_session", &spawn_payload("card-3", "sess-3"), 10)
        .await
        .expect_error();
    assert_eq!(
        err,
        ControlError::CapExceeded {
            reason: "spawn_rate_limited"
        }
    );

    // Eager spawn produces `pending` then `spawning` per successful
    // spawn; the third spawn (rejected by rate limit) emits exactly
    // one `errored` frame. Drain everything until we find the
    // rate-limited errored frame (anchored by tsid + detail).
    let mut errored: Option<serde_json::Value> = None;
    while let Ok(f) = state_rx.try_recv() {
        let v: serde_json::Value = serde_json::from_slice(&f.payload).unwrap();
        if v["state"].as_str() == Some("errored") && v["tug_session_id"].as_str() == Some("sess-3")
        {
            errored = Some(v);
            break;
        }
    }
    let v = errored.expect("rate-limited errored frame published");
    assert_eq!(v["detail"].as_str(), Some("spawn_rate_limited"));
}

#[tokio::test]
async fn test_spawn_session_rate_limit_window_ejects_old_timestamps() {
    // cap_check_reason trims timestamps older than 60s from the
    // front of the deque on every call. Seed the deque with two
    // ancient timestamps (simulating spawns from 2 minutes ago),
    // then verify fresh spawns succeed because the trim empties the
    // window before the length check.
    let config = AgentSupervisorConfig {
        max_concurrent_sessions: 100,
        max_spawns_per_minute: 2,
        ..Default::default()
    };
    let (sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store_config(config);

    {
        let ancient = Instant::now()
            .checked_sub(Duration::from_secs(120))
            .expect("test runs with monotonic clock well past 120s");
        let mut ts = sup.spawn_timestamps.lock();
        ts.push_back(ancient);
        ts.push_back(ancient);
    }

    // Two fresh spawns succeed. The trim at the top of cap_check_reason
    // pops the ancient timestamps before the length check, so the
    // rate budget is effectively empty.
    sup.handle_control("spawn_session", &spawn_payload("card-1", "sess-1"), 10)
        .await
        .expect_handled_with("first spawn admitted after trim");
    sup.handle_control("spawn_session", &spawn_payload("card-2", "sess-2"), 10)
        .await
        .expect_handled_with("second spawn admitted after trim");

    // After the two admits, the deque holds exactly two fresh
    // timestamps (the ancient ones were trimmed).
    let ts = sup.spawn_timestamps.lock();
    assert_eq!(ts.len(), 2);
}

#[tokio::test]
async fn test_spawn_session_reconnect_does_not_consume_rate_budget() {
    // Reconnects (existing ledger entry) must not push a timestamp
    // onto the leaky-bucket deque. Set rate=1, preload one entry,
    // reconnect to it → must succeed; then a single fresh spawn of
    // a different tsid must also succeed (budget still has 1 slot).
    let config = AgentSupervisorConfig {
        max_concurrent_sessions: 100,
        max_spawns_per_minute: 1,
        ..Default::default()
    };
    let (sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store_config(config);

    preload_entry_in_state(&sup, &TugSessionId::new("sess-pre"), SpawnState::Idle).await;

    // Reconnect — must NOT push a timestamp.
    sup.handle_control("spawn_session", &spawn_payload("card-pre", "sess-pre"), 10)
        .await
        .expect_handled_with("reconnect admitted");
    assert_eq!(
        sup.spawn_timestamps.lock().len(),
        0,
        "reconnect must not consume rate budget"
    );

    // Fresh spawn — consumes the one and only budget slot.
    sup.handle_control("spawn_session", &spawn_payload("card-new", "sess-new"), 10)
        .await
        .expect_handled_with("fresh spawn admitted (first of the window)");
    assert_eq!(
        sup.spawn_timestamps.lock().len(),
        1,
        "fresh spawn consumes exactly one budget slot"
    );

    // A second fresh spawn now trips the rate limit.
    let err = sup
        .handle_control("spawn_session", &spawn_payload("card-3", "sess-3"), 10)
        .await
        .expect_error();
    assert_eq!(
        err,
        ControlError::CapExceeded {
            reason: "spawn_rate_limited"
        }
    );
}

// ---- directory change ([P01], [P03], [P07]) ----

/// A `mode=new` spawn that moves a card: the new session in `project_dir`,
/// on a fresh line, naming the tug session it moves away from.
fn relocate_payload(
    card_id: &str,
    tug_session_id: &str,
    project_dir: &str,
    relocate_from: &str,
) -> Vec<u8> {
    serde_json::to_vec(&serde_json::json!({
        "action": "spawn_session",
        "card_id": card_id,
        "tug_session_id": tug_session_id,
        "project_dir": project_dir,
        "line_id": format!("line-{tug_session_id}"),
        "relocate_from": relocate_from,
    }))
    .unwrap()
}

/// Write `<id>.jsonl` where claude would: under the claude-form folder of
/// `project_dir` in the ledger's claude root.
fn seed_transcript(ledger: &SessionLedger, project_dir: &str, id: &str) {
    let (dir, _) = tugcore::transcript_source::history_dir(
        tugcore::engine::Engine::Claude,
        ledger.history_roots(),
        project_dir,
    );
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join(format!("{id}.jsonl")), "{}\n").unwrap();
}

fn ledger_in(tmp: &tempfile::TempDir) -> Arc<SessionLedger> {
    Arc::new(
        SessionLedger::open_with_claude_home(
            tmp.path().join("sessions.db"),
            tugcore::claude_home::ClaudeHome::at(tmp.path()),
        )
        .unwrap(),
    )
}

fn two_project_dirs(tmp: &tempfile::TempDir) -> (String, String) {
    // In the gateway's spelling ([L29]): the ledger stores a project dir as
    // the Claude form, so the fixtures name the dirs the way rows read back
    // (`/var` → `/private/var` on macOS).
    let root = crate::path_resolver::resolve_to_claude_form(tmp.path());
    let a = root.join("dir-a");
    let b = root.join("dir-b");
    std::fs::create_dir_all(&a).unwrap();
    std::fs::create_dir_all(&b).unwrap();
    (a.display().to_string(), b.display().to_string())
}

async fn relocate_from_of(sup: &AgentSupervisor, id: &str) -> Option<RelocateOrigin> {
    let live = sup.ledger.lock().await;
    let entry = live
        .get(&TugSessionId::new(id))
        .expect("entry")
        .lock()
        .await;
    entry.relocate_from.clone()
}

#[test]
fn parse_control_payload_owned_reads_relocate_from() {
    let parsed =
        parse_control_payload_owned(&relocate_payload("card-1", "m", "/proj/b", "p")).unwrap();
    assert_eq!(parsed.relocate_from.as_deref(), Some("p"));

    let empty =
        parse_control_payload_owned(&relocate_payload("card-1", "m", "/proj/b", "")).unwrap();
    assert_eq!(
        empty.relocate_from, None,
        "an empty relocate_from is absent"
    );

    let plain = parse_control_payload_owned(&spawn_payload("card-1", "m")).unwrap();
    assert_eq!(plain.relocate_from, None);
}

/// `relocate_from` names the live session the card moves away from; the
/// entry is the authority for its claude id and directory, and a parent
/// with no transcript on disk carries nothing, so the move spawns plain.
#[tokio::test]
async fn spawn_session_relocate_from_resolves_the_live_parent() {
    let tmp = tempfile::tempdir().unwrap();
    let (sup, ledger, _rx) = make_supervisor_for_ledger(ledger_in(&tmp), None);
    let (a, b) = two_project_dirs(&tmp);

    // Each move on a card of its own: a card holds one session, so a second
    // parent spawned on the same card would retire the first.
    for (card, parent) in [("card-1", "p-full"), ("card-2", "p-empty")] {
        sup.handle_control("spawn_session", &spawn_payload_in(card, parent, &a), 10)
            .await
            .expect_handled();
        let live = sup.ledger.lock().await;
        live.get(&TugSessionId::new(parent))
            .expect("parent entry")
            .lock()
            .await
            .engine_session_id = Some(format!("{parent}-claude"));
    }
    seed_transcript(&ledger, &a, "p-full-claude");

    sup.handle_control(
        "spawn_session",
        &relocate_payload("card-1", "m-full", &b, "p-full"),
        10,
    )
    .await
    .expect_handled();
    sup.handle_control(
        "spawn_session",
        &relocate_payload("card-2", "m-empty", &b, "p-empty"),
        10,
    )
    .await
    .expect_handled();

    assert_eq!(
        relocate_from_of(&sup, "m-full").await,
        Some(RelocateOrigin {
            parent_session_id: "p-full-claude".to_string(),
            parent_project_dir: a.clone(),
        }),
        "the origin is the parent's claude id and its directory"
    );
    assert_eq!(
        relocate_from_of(&sup, "m-empty").await,
        None,
        "a parent with no transcript has no context to carry"
    );
}

/// A move stays on the engine of the session it leaves, whatever the frame
/// names: a deck that names the app's default would otherwise ask Claude to
/// fork a Codex conversation. A parent that never had a turn has nothing to
/// fork, and its engine is kept all the same.
#[tokio::test]
async fn a_move_keeps_the_engine_of_the_session_it_leaves() {
    let tmp = tempfile::tempdir().unwrap();
    let (sup, ledger, _rx) = make_supervisor_for_ledger(ledger_in(&tmp), None);
    let (a, b) = two_project_dirs(&tmp);
    let codex = tugcore::engine::Engine::Codex;

    for (card, parent) in [("card-1", "p-full"), ("card-2", "p-empty")] {
        sup.handle_control("spawn_session", &spawn_payload_in(card, parent, &a), 10)
            .await
            .expect_handled();
        let live = sup.ledger.lock().await;
        let mut entry = live
            .get(&TugSessionId::new(parent))
            .expect("parent entry")
            .lock()
            .await;
        entry.engine = codex;
        entry.engine_session_id = Some(format!("{parent}-thread"));
    }
    let journal = tugcore::transcript_source::history_path(
        codex,
        ledger.history_roots(),
        &a,
        "p-full-thread",
    );
    std::fs::create_dir_all(journal.parent().unwrap()).unwrap();
    std::fs::write(&journal, "{}\n").unwrap();

    for (card, moved, parent) in [
        ("card-1", "m-full", "p-full"),
        ("card-2", "m-empty", "p-empty"),
    ] {
        let mut payload: serde_json::Value =
            serde_json::from_slice(&relocate_payload(card, moved, &b, parent)).unwrap();
        payload["engine"] = "claude".into();
        sup.handle_control("spawn_session", &serde_json::to_vec(&payload).unwrap(), 10)
            .await
            .expect_handled();
        let live = sup.ledger.lock().await;
        let entry = live.get(&TugSessionId::new(moved)).expect("moved entry");
        assert_eq!(entry.lock().await.engine, codex, "{moved}");
    }

    assert_eq!(
        relocate_from_of(&sup, "m-full").await,
        Some(RelocateOrigin {
            parent_session_id: "p-full-thread".to_string(),
            parent_project_dir: a.clone(),
        }),
        "the origin is found in the Codex journals"
    );
    assert_eq!(relocate_from_of(&sup, "m-empty").await, None);
}

/// Two moves before a turn: the first move's fork is unwritten, so the
/// session it made has no transcript of its own, and its whole context is
/// still the original parent's. The second move forks from that parent
/// rather than spawning empty.
#[tokio::test]
async fn a_second_move_before_a_turn_forks_from_the_first_moves_origin() {
    let tmp = tempfile::tempdir().unwrap();
    let (sup, ledger, _rx) = make_supervisor_for_ledger(ledger_in(&tmp), None);
    let (a, b) = two_project_dirs(&tmp);
    let c = tmp.path().join("dir-c");
    std::fs::create_dir_all(&c).unwrap();
    let c = c.display().to_string();

    sup.handle_control("spawn_session", &spawn_payload_in("card-1", "p", &a), 10)
        .await
        .expect_handled();
    seed_transcript(&ledger, &a, "p");
    sup.handle_control(
        "spawn_session",
        &relocate_payload("card-1", "m1", &b, "p"),
        10,
    )
    .await
    .expect_handled();
    sup.handle_control(
        "spawn_session",
        &relocate_payload("card-1", "m2", &c, "m1"),
        10,
    )
    .await
    .expect_handled();

    assert_eq!(
        relocate_from_of(&sup, "m2").await,
        Some(RelocateOrigin {
            parent_session_id: "p".to_string(),
            parent_project_dir: a.clone(),
        }),
        "the second move carries the conversation the first one carried"
    );
}

/// A move carries the card's prompt history before tugcode has started:
/// the history page the composer reads under the new id — the moment the
/// ack re-binds it, before any fork edge exists — already holds the
/// prompts typed before the move. The parent here never held a
/// conversation, so nothing is forked, and the history still follows;
/// and a second move before any turn reaches back through the first.
#[tokio::test]
async fn a_move_records_the_prompt_lineage_before_it_is_acknowledged() {
    let tmp = tempfile::tempdir().unwrap();
    let prompts = Arc::new(crate::prompt_ledger::PromptLedger::open_in_memory().unwrap());
    let (sup, ledger, _rx) = make_supervisor_for_ledger_with_prompts(
        ledger_in(&tmp),
        None,
        Some(Arc::clone(&prompts)),
        None,
    );
    let (a, b) = two_project_dirs(&tmp);
    let c = tmp.path().join("dir-c");
    std::fs::create_dir_all(&c).unwrap();
    let c = c.display().to_string();
    let typed = |session: &str, text: &str, at: i64| {
        prompts
            .append(&crate::prompt_ledger::NewPromptEntry {
                session_id: session.to_owned(),
                route: ">".to_owned(),
                text: text.to_owned(),
                atoms_json: "[]".to_owned(),
                project_path: String::new(),
                submitted_at_ms: at,
                client_entry_id: format!("{session}-{at}"),
            })
            .unwrap();
    };
    // What the history route answers: the page under `session`, read
    // through its lineage.
    let page = |session: &str| -> Vec<String> {
        let lineage = crate::prompt_lineage::LineageSource::new(Some(Arc::clone(&ledger)));
        let chain = crate::prompt_lineage::chain_for(&lineage, &prompts, session);
        let (rows, _) = prompts.list_page(&chain, None, 50).unwrap();
        rows.into_iter().map(|row| row.text).collect()
    };

    sup.handle_control("spawn_session", &spawn_payload_in("card-1", "p", &a), 10)
        .await
        .expect_handled();
    typed("p", "first", 1);
    typed("p", "/cd dir-b", 2);

    sup.handle_control(
        "spawn_session",
        &relocate_payload("card-1", "m1", &b, "p"),
        10,
    )
    .await
    .expect_handled();
    assert_eq!(
        page("m1"),
        vec!["first", "/cd dir-b"],
        "the moved card's first read already holds the prompts typed before the move"
    );

    typed("m1", "/cd dir-c", 3);
    sup.handle_control(
        "spawn_session",
        &relocate_payload("card-1", "m2", &c, "m1"),
        10,
    )
    .await
    .expect_handled();
    assert_eq!(
        page("m2"),
        vec!["first", "/cd dir-b", "/cd dir-c"],
        "a second move before any turn reaches back through the first"
    );
}

/// The ledger's `relocate` edge answers a pending relocation only while
/// it crosses directories and the fork has not been written.
#[tokio::test]
async fn pending_relocation_from_ledger_needs_a_cross_directory_edge_and_no_fork() {
    let tmp = tempfile::tempdir().unwrap();
    let (sup, ledger, _rx) = make_supervisor_for_ledger(ledger_in(&tmp), None);
    let (a, b) = two_project_dirs(&tmp);

    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "parent",
            "ws-a",
            &a,
            "card-1",
            1_000,
            "line-a",
            None,
        )
        .unwrap();
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "moved",
            "ws-b",
            &b,
            "card-1",
            2_000,
            "line-b",
            None,
        )
        .unwrap();
    ledger.set_fork_provenance("moved", "parent", None).unwrap();
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "sibling",
            "ws-a",
            &a,
            "card-2",
            3_000,
            "line-c",
            None,
        )
        .unwrap();
    ledger
        .set_fork_provenance("sibling", "parent", None)
        .unwrap();

    assert_eq!(
        sup.pending_relocation_from_ledger(&TugSessionId::new("moved"), &b),
        Some(RelocateOrigin {
            parent_session_id: "parent".to_string(),
            parent_project_dir: a.clone(),
        }),
        "a fork in another directory with no transcript of its own is pending"
    );
    assert_eq!(
        sup.pending_relocation_from_ledger(&TugSessionId::new("sibling"), &a),
        None,
        "a fork in the same directory is no move"
    );
    assert_eq!(
        sup.pending_relocation_from_ledger(&TugSessionId::new("parent"), &a),
        None,
        "a root session has no edge"
    );

    seed_transcript(&ledger, &b, "moved");
    assert_eq!(
        sup.pending_relocation_from_ledger(&TugSessionId::new("moved"), &b),
        None,
        "once claude writes the fork the session is an ordinary one"
    );

    // The fork's own history is read with the engine its row names: on an
    // engine this build does not know, the Claude file beside it is not its
    // history, so the move still reads as unwritten.
    ledger.give_session_an_unknown_engine_for_test("moved", "from-the-future");
    assert_eq!(
        sup.pending_relocation_from_ledger(&TugSessionId::new("moved"), &b),
        Some(RelocateOrigin {
            parent_session_id: "parent".to_string(),
            parent_project_dir: a.clone(),
        }),
        "a segment on an unknown engine has no history here"
    );
}

/// A relaunch before the moved session's first turn: the entry comes back
/// `Idle` from the ledger holding a claude id, the deck asks to resume it,
/// and the row's turn count — stamped from the pending replay of the
/// parent — makes it read non-empty. The spawn must still re-fork (`New`
/// with the origin), not `--resume` an id that has no transcript.
#[tokio::test]
async fn relaunch_of_a_pending_relocation_spawns_new_with_its_origin() {
    let tmp = tempfile::tempdir().unwrap();
    let (sup, ledger, _rx) = make_supervisor_for_ledger(ledger_in(&tmp), None);
    let (a, b) = two_project_dirs(&tmp);

    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "parent",
            "ws-a",
            &a,
            "card-p",
            1_000,
            "line-a",
            None,
        )
        .unwrap();
    seed_transcript(&ledger, &a, "parent");
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "moved",
            "ws-b",
            &b,
            "card-m",
            2_000,
            "line-b",
            None,
        )
        .unwrap();
    ledger.set_fork_provenance("moved", "parent", None).unwrap();
    ledger.set_turn_count("moved", 2, 3_000).unwrap();

    // What a relaunch leaves: an `Idle` `Resume` entry with its claude id.
    let sid = TugSessionId::new("moved");
    let mut entry = LedgerEntry::new(
        sid.clone(),
        WorkspaceKey::from_canonical(&b),
        PathBuf::from(&b),
        SessionMode::Resume,
        CrashBudget::new(3, Duration::from_secs(60)),
    );
    entry.card_id = Some("card-m".to_string());
    entry.engine_session_id = Some("moved".to_string());
    sup.ledger
        .lock()
        .await
        .insert(sid.clone(), Arc::new(Mutex::new(entry)));

    sup.handle_control(
        "spawn_session",
        &resume_payload_in("card-m", "moved", &b),
        10,
    )
    .await
    .expect_handled();

    let (mode, origin) = {
        let live = sup.ledger.lock().await;
        let entry = live.get(&sid).expect("entry").lock().await;
        (entry.session_mode, entry.relocate_from.clone())
    };
    assert_eq!(
        mode,
        SessionMode::New,
        "a pending relocation re-forks rather than resuming"
    );
    assert_eq!(
        origin,
        Some(RelocateOrigin {
            parent_session_id: "parent".to_string(),
            parent_project_dir: a.clone(),
        })
    );
}

/// The swap ([P01], [B05]): the move closes the session it left — the
/// deck sends no `close_session`, whose card-wide sweep would take the new
/// session too — so the moved session holds the target's workspace and
/// the source's is released with its last card.
#[tokio::test]
async fn relocation_moves_the_workspace_refcount() {
    use std::sync::atomic::Ordering;
    let tmp = tempfile::tempdir().unwrap();
    let (sup, ledger, _rx) = make_supervisor_for_ledger(ledger_in(&tmp), None);
    let (a, b) = two_project_dirs(&tmp);

    sup.handle_control("spawn_session", &spawn_payload_in("card-1", "old", &a), 10)
        .await
        .expect_handled();
    seed_transcript(&ledger, &a, "old");
    sup.handle_control(
        "spawn_session",
        &relocate_payload("card-1", "new", &b, "old"),
        10,
    )
    .await
    .expect_handled();
    assert!(relocate_from_of(&sup, "new").await.is_some());

    assert!(
        !sup.ledger
            .lock()
            .await
            .contains_key(&TugSessionId::new("old")),
        "the session the card moved away from is closed"
    );
    let new_key = {
        let live = sup.ledger.lock().await;
        let entry = live
            .get(&TugSessionId::new("new"))
            .expect("entry")
            .lock()
            .await;
        assert_eq!(entry.project_dir, PathBuf::from(&b));
        entry.workspace_key.clone()
    };
    let map = sup.registry.inner_for_test();
    assert_eq!(
        map.len(),
        1,
        "the source workspace is released with its last card"
    );
    let ws = map
        .get(&new_key)
        .expect("the target workspace is the one left");
    assert_eq!(ws.ref_count.load(Ordering::Relaxed), 1);
}

/// A `resume` spawn for a session that holds nothing is spawned fresh
/// under the same id — the card opens instead of failing into the
/// picker's "couldn't resume the previous session" alert. A session with
/// content still resumes.
#[tokio::test]
async fn spawn_session_resume_of_an_empty_session_spawns_fresh() {
    let tmp = tempfile::tempdir().unwrap();
    let ledger = Arc::new(
        SessionLedger::open_with_claude_home(
            tmp.path().join("sessions.db"),
            tugcore::claude_home::ClaudeHome::at(tmp.path()),
        )
        .unwrap(),
    );
    let (sup, ledger, _rx) = make_supervisor_for_ledger(ledger, None);

    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "empty",
            "ws-1",
            test_project_dir(),
            "card-1",
            1_000,
            "empty",
            None,
        )
        .unwrap();
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "full",
            "ws-1",
            test_project_dir(),
            "card-2",
            2_000,
            "full",
            None,
        )
        .unwrap();
    ledger.record_user_prompt("full", "hello").unwrap();

    sup.handle_control("spawn_session", &resume_payload("card-1", "empty"), 10)
        .await
        .expect_handled();
    sup.handle_control("spawn_session", &resume_payload("card-2", "full"), 10)
        .await
        .expect_handled();

    let modes = {
        let live = sup.ledger.lock().await;
        let mut modes = Vec::new();
        for id in ["empty", "full"] {
            let entry = live
                .get(&TugSessionId::new(id))
                .expect("entry")
                .lock()
                .await;
            modes.push(entry.session_mode);
        }
        modes
    };
    assert_eq!(
        modes[0],
        SessionMode::New,
        "a session with no content and no transcript is spawned fresh"
    );
    assert_eq!(
        modes[1],
        SessionMode::Resume,
        "a session with recorded content is still resumed"
    );
}

/// The `Idle`-entry spawn-mode reconciliation ([`reconcile_idle_session_mode`]):
/// the client request normally wins, but a `New` request never downgrades an
/// entry that still holds a persisted `engine_session_id` (that spawn would
/// `--session-id`-collide with the existing transcript).
#[test]
fn reconcile_idle_session_mode_holds_resume_against_a_new_collision() {
    use SessionMode::{New, Resume};
    // The bug shape: rebound as Resume, client (mis)requests New while a
    // claude session id is persisted → hold Resume.
    assert_eq!(reconcile_idle_session_mode(Resume, New, true), Resume);
    // No persisted id (a genuine fresh/discarded session) → honor New.
    assert_eq!(reconcile_idle_session_mode(Resume, New, false), New);
    // A resume request is always honored, id present or not.
    assert_eq!(reconcile_idle_session_mode(New, Resume, true), Resume);
    assert_eq!(reconcile_idle_session_mode(New, Resume, false), Resume);
}

#[tokio::test]
async fn resume_of_terminal_live_session_is_rejected_on_fresh_insert() {
    // The primary gate case: no prior in-memory entry for the
    // session (first-ever resume of an external session), so the
    // gate must fire on the fresh-insert path, not just reconnects.
    let tmp = tempfile::tempdir().unwrap();
    let registry_root = tmp.path().join("registry");
    write_registry_entry(&registry_root, "ext-held", std::process::id(), "1");
    let config = AgentSupervisorConfig {
        terminal_registry_root: Some(registry_root),
        ..AgentSupervisorConfig::default()
    };
    let (sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store_config(config);

    let err = sup
        .handle_control("spawn_session", &resume_payload("card-1", "ext-held"), 10)
        .await
        .expect_error();
    assert_eq!(
        err,
        ControlError::CapExceeded {
            reason: "session_live_in_terminal"
        }
    );
    // Bookkeeping fully undone: no in-memory entry, no affinity row.
    assert!(
        !sup.ledger
            .lock()
            .await
            .contains_key(&TugSessionId("ext-held".to_string())),
        "rejected fresh insert must not leave a ledger entry behind"
    );
    let cs = sup.client_sessions.lock().await;
    assert!(
        cs.values()
            .all(|set| !set.contains(&TugSessionId("ext-held".to_string()))),
        "rejected resume must not leave an affinity row behind"
    );
}

#[tokio::test]
async fn resume_with_dead_pid_registry_entry_proceeds() {
    let tmp = tempfile::tempdir().unwrap();
    let registry_root = tmp.path().join("registry");
    // macOS pids cap below 100000; this entry is a crash leftover.
    write_registry_entry(&registry_root, "ext-stale", 999_999, "1");
    let config = AgentSupervisorConfig {
        terminal_registry_root: Some(registry_root),
        ..AgentSupervisorConfig::default()
    };
    let (sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store_config(config);

    sup.handle_control("spawn_session", &resume_payload("card-1", "ext-stale"), 10)
        .await
        .expect_handled_with("stale registry entry must not block resume");
}

#[tokio::test]
async fn new_mode_spawn_ignores_terminal_liveness() {
    // A `new` spawn mints a fresh id; even a (pathological)
    // registry entry with the same id must not gate it — the gate
    // is resume-only by design.
    let tmp = tempfile::tempdir().unwrap();
    let registry_root = tmp.path().join("registry");
    write_registry_entry(&registry_root, "fresh-id", std::process::id(), "1");
    let config = AgentSupervisorConfig {
        terminal_registry_root: Some(registry_root),
        ..AgentSupervisorConfig::default()
    };
    let (sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store_config(config);

    sup.handle_control("spawn_session", &spawn_payload("card-1", "fresh-id"), 10)
        .await
        .expect_handled_with("new-mode spawn is not gated on terminal liveness");
}

/// [`AgentSupervisor::session_is_content_empty`] — the predicate that
/// routes a spawn away from `resume`. It answers `true` only when the
/// ledger row holds nothing AND no transcript exists on disk; either
/// signal of content keeps the session resumable.
#[tokio::test]
async fn session_is_content_empty_needs_both_a_blank_row_and_no_transcript() {
    let tmp = tempfile::tempdir().unwrap();
    let claude_root = tmp.path().join("projects");
    let ledger = Arc::new(
        SessionLedger::open_with_claude_home(
            tmp.path().join("sessions.db"),
            tugcore::claude_home::ClaudeHome::at(tmp.path()),
        )
        .unwrap(),
    );
    let (sup, ledger, _rx) = make_supervisor_for_ledger(ledger, None);

    // Never prompted, no transcript — the abandoned session.
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "blank",
            "ws-1",
            "/proj/blank",
            "card-1",
            1_000,
            "blank",
            None,
        )
        .unwrap();
    // Never prompted per the ledger, but claude wrote a transcript.
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "ondisk",
            "ws-1",
            "/proj/ondisk",
            "card-2",
            2_000,
            "ondisk",
            None,
        )
        .unwrap();
    seed_external_jsonl(&claude_root, "/proj/ondisk", "ondisk", "resume me");
    // No transcript yet, but the ledger recorded the user's prompt.
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "prompted",
            "ws-1",
            "/proj/prompted",
            "card-3",
            3_000,
            "prompted",
            None,
        )
        .unwrap();
    ledger.record_user_prompt("prompted", "hello").unwrap();

    assert!(
        sup.session_is_content_empty(&TugSessionId("blank".into()), "/proj/blank"),
        "a blank row with no transcript holds nothing to resume"
    );
    assert!(
        !sup.session_is_content_empty(&TugSessionId("ondisk".into()), "/proj/ondisk"),
        "an on-disk transcript keeps the session resumable"
    );
    assert!(
        !sup.session_is_content_empty(&TugSessionId("prompted".into()), "/proj/prompted"),
        "a recorded prompt keeps the session resumable"
    );
    assert!(
        !sup.session_is_content_empty(&TugSessionId("unknown".into()), "/proj/unknown"),
        "a session the ledger has never seen is left to the request's mode"
    );

    // The transcript is read with the engine the row names, so a Claude file
    // is no history for a row on an engine this build does not know.
    ledger.give_session_an_unknown_engine_for_test("ondisk", "from-the-future");
    assert!(
        sup.session_is_content_empty(&TugSessionId("ondisk".into()), "/proj/ondisk"),
        "a segment on an unknown engine has no transcript here"
    );
}

// ---- granted folders reach the spawn of a resumed session ----

/// Records the `--granted-dir` folders every spawn is handed, then stalls —
/// the spawn happens in a detached bridge task, so they arrive on a channel.
struct GrantRecordingSpawner {
    granted: mpsc::UnboundedSender<Vec<String>>,
}

impl ChildSpawner for GrantRecordingSpawner {
    fn spawn_child(&self, request: crate::feeds::agent_bridge::SpawnRequest) -> SpawnFuture {
        let _ = self.granted.send(request.granted_dirs.clone());
        Box::pin(async { std::future::pending::<std::io::Result<SessionChild>>().await })
    }
}

/// A session granted folders in an earlier launch is resumed holding them:
/// the bridge reads them off the session's ledger row and hands them to the
/// spawn, which forwards one `--granted-dir` each to tugcode.
#[tokio::test]
async fn a_resumed_session_is_spawned_with_the_folders_its_row_holds() {
    let (state_tx, _state_rx) = broadcast::channel(512);
    let (meta_tx, _meta_rx) = broadcast::channel(32);
    let (code_tx, _code_rx) = broadcast::channel(32);
    let (control_tx, _control_rx) = broadcast::channel(512);
    let ledger = Arc::new(SessionLedger::open_in_memory().expect("ledger open"));
    let recorder: Arc<dyn SessionsRecorder> =
        Arc::new(LedgerSessionsRecorder::new(Arc::clone(&ledger)));
    let (tx, mut granted_rx) = mpsc::unbounded_channel::<Vec<String>>();
    let factory: SpawnerFactory = Arc::new(move || {
        Arc::new(GrantRecordingSpawner {
            granted: tx.clone(),
        }) as Arc<dyn ChildSpawner>
    });
    let (sup, mut register_rx) = AgentSupervisor::new_with_ledger(
        SessionScopedFeed::from_sender(FeedId::SESSION_STATE, state_tx, LagPolicy::Warn),
        SessionScopedFeed::from_sender(FeedId::SESSION_SIDEBAND, meta_tx, LagPolicy::Warn),
        SessionScopedFeed::from_sender(FeedId::CODE_OUTPUT, code_tx, LagPolicy::Warn),
        SessionScopedFeed::new(FeedId::ACTIVITY, 64, LagPolicy::Warn),
        control_tx,
        recorder,
        Some(Arc::clone(&ledger)),
        factory,
        AgentSupervisorConfig::default(),
        Arc::new(WorkspaceRegistry::new_for_test()),
        CancellationToken::new(),
        SupervisorDeps::default(),
    );
    tokio::spawn(async move { while register_rx.recv().await.is_some() {} });

    // The row the earlier launch left: a session granted two folders.
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "sess-granted",
            test_project_dir(),
            test_project_dir(),
            "card-1",
            crate::session_ledger::now_millis(),
            "sess-granted",
            None,
        )
        .expect("record_spawn");
    let dirs = vec!["/Users/me/notes".to_string(), "/Users/me/specs".to_string()];
    ledger
        .set_granted_dirs("sess-granted", &dirs)
        .expect("set_granted_dirs");

    sup.handle_control(
        "spawn_session",
        &resume_payload("card-1", "sess-granted"),
        10,
    )
    .await
    .expect_handled();

    let spawned = tokio::time::timeout(Duration::from_secs(5), granted_rx.recv())
        .await
        .expect("a spawn reached the spawner within 5s")
        .expect("the spawner channel is open");
    assert_eq!(
        spawned, dirs,
        "the resume spawn carries the folders the row holds, in order"
    );
}

// ---- the engine a resumed session runs on ----

#[tokio::test]
async fn a_session_on_an_engine_this_build_does_not_know_is_refused_before_anything_starts() {
    // A newer build's session: listed in the ledger like any other, and never
    // run — above all, never run on Claude by default.
    let (sup, _meta_rx, ledger) = make_supervisor_with_real_ledger();
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "sess-newer",
            test_project_dir(),
            test_project_dir(),
            "card-1",
            crate::session_ledger::now_millis(),
            "sess-newer",
            None,
        )
        .expect("record_spawn");
    ledger.give_session_an_unknown_engine_for_test("sess-newer", "from-the-future");

    let err = sup
        .handle_control("spawn_session", &resume_payload("card-1", "sess-newer"), 10)
        .await
        .expect_error();
    assert_eq!(
        err,
        ControlError::UnknownEngine(tugcore::engine::UnknownEngine(
            "from-the-future".to_string()
        ))
    );
    assert!(
        sup.ledger.lock().await.is_empty(),
        "a refused session leaves nothing in the supervisor"
    );
    assert_eq!(
        ledger
            .get("sess-newer")
            .expect("get")
            .expect("the row is kept")
            .engine,
        "from-the-future"
    );
}

#[tokio::test]
async fn a_closed_session_resumes_on_the_engine_its_row_records() {
    // A Codex segment the card left: no entry in the supervisor, only its row.
    // Resuming it builds a fresh entry, which must not run on the default.
    let (sup, _meta_rx, ledger) = make_supervisor_with_real_ledger();
    ledger
        .record_spawn(
            tugcore::engine::Engine::Codex,
            "sess-codex",
            test_project_dir(),
            test_project_dir(),
            "card-1",
            crate::session_ledger::now_millis(),
            "sess-codex",
            None,
        )
        .expect("record_spawn");

    let _ = sup
        .handle_control("spawn_session", &resume_payload("card-1", "sess-codex"), 10)
        .await;

    let entry = sup
        .ledger
        .lock()
        .await
        .get(&TugSessionId::new("sess-codex"))
        .expect("the resume built an entry")
        .clone();
    assert_eq!(entry.lock().await.engine, tugcore::engine::Engine::Codex);
}

#[tokio::test]
async fn a_session_reopened_before_its_first_turn_keeps_its_engine() {
    // A Codex session closed with no turns comes back as a `new` spawn under
    // the id it had, and the deck names the app's default engine on it. The
    // row is what says which engine the session is on.
    let (sup, _meta_rx, ledger) = make_supervisor_with_real_ledger();
    ledger
        .record_spawn(
            tugcore::engine::Engine::Codex,
            "sess-codex",
            test_project_dir(),
            test_project_dir(),
            "card-1",
            crate::session_ledger::now_millis(),
            "sess-codex",
            None,
        )
        .expect("record_spawn");

    let payload = |id: &str, engine: &str| {
        let mut payload: serde_json::Value =
            serde_json::from_slice(&spawn_payload_on_line("card-1", id, id)).unwrap();
        payload["session_mode"] = "new".into();
        payload["engine"] = engine.into();
        serde_json::to_vec(&payload).unwrap()
    };
    let engine_of = async |id: &str| {
        let entry = sup
            .ledger
            .lock()
            .await
            .get(&TugSessionId::new(id))
            .expect("the spawn built an entry")
            .clone();
        entry.lock().await.engine
    };

    let _ = sup
        .handle_control("spawn_session", &payload("sess-codex", "claude"), 10)
        .await;
    assert_eq!(
        engine_of("sess-codex").await,
        tugcore::engine::Engine::Codex
    );

    // A session nothing has recorded runs on the engine the frame names.
    let _ = sup
        .handle_control("spawn_session", &payload("sess-fresh", "codex"), 10)
        .await;
    assert_eq!(
        engine_of("sess-fresh").await,
        tugcore::engine::Engine::Codex
    );
}

// ---- an engine switch while a turn is in flight ----

/// A spawn that moves `card_id` off `from` onto a fresh Codex segment of the
/// same line, as the deck's engine switch sends it.
fn switch_payload(card_id: &str, to: &str, from: &str) -> Vec<u8> {
    serde_json::to_vec(&serde_json::json!({
        "action": "spawn_session",
        "card_id": card_id,
        "tug_session_id": to,
        "project_dir": test_project_dir(),
        "line_id": format!("line-{from}"),
        "engine": "codex",
        "switch_from": from,
    }))
    .unwrap()
}

#[tokio::test]
async fn a_switch_is_refused_while_the_session_it_leaves_has_a_turn_in_flight() {
    let (sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store();
    sup.handle_control("spawn_session", &spawn_payload("card-1", "sess-a"), 10)
        .await
        .expect_handled_with("the session the card starts on");
    let from = sup
        .ledger
        .lock()
        .await
        .get(&TugSessionId::new("sess-a"))
        .expect("sess-a has an entry")
        .clone();

    // A turn running.
    from.lock().await.stage_turn_active(true);
    let err = sup
        .handle_control(
            "spawn_session",
            &switch_payload("card-1", "sess-b", "sess-a"),
            10,
        )
        .await
        .expect_error();
    assert_eq!(err, ControlError::SwitchMidTurn);
    {
        let ledger = sup.ledger.lock().await;
        assert!(
            !ledger.contains_key(&TugSessionId::new("sess-b")),
            "a refused switch seats nothing"
        );
        assert!(
            ledger.contains_key(&TugSessionId::new("sess-a")),
            "a refused switch leaves the card's session where it was"
        );
    }

    // No turn running, and a message queued that is about to open one.
    {
        let mut entry = from.lock().await;
        entry.stage_turn_active(false);
        entry.queued_commands.insert("sub-queued".to_string());
    }
    let err = sup
        .handle_control(
            "spawn_session",
            &switch_payload("card-1", "sess-b", "sess-a"),
            10,
        )
        .await
        .expect_error();
    assert_eq!(err, ControlError::SwitchMidTurn);

    // Quiet: the switch is taken.
    from.lock().await.queued_commands.clear();
    sup.handle_control(
        "spawn_session",
        &switch_payload("card-1", "sess-b", "sess-a"),
        10,
    )
    .await
    .expect_handled_with("a switch between turns is taken");
    assert!(
        sup.ledger
            .lock()
            .await
            .contains_key(&TugSessionId::new("sess-b"))
    );
}

#[tokio::test]
async fn a_spawn_that_switches_from_nothing_live_is_not_a_mid_turn_switch() {
    // The session being left has no entry here, so it has no turn to protect.
    let (sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store();
    sup.handle_control(
        "spawn_session",
        &switch_payload("card-1", "sess-b", "sess-gone"),
        10,
    )
    .await
    .expect_handled_with("a switch from a session with no entry is taken");
}

/// An arc runs on one engine, so the card it runs on keeps its own until the
/// arc stops, between turns as much as during one. The deck may name an
/// earlier segment of the card's line than the one the arc is bound to.
#[tokio::test]
#[serial_test::serial]
async fn a_switch_is_refused_while_an_arc_runs_on_the_card() {
    use tugarc_core::arc::{ArcStage, ArcStopReason, append_arc_start, append_arc_stop};
    let data = tempfile::tempdir().unwrap();
    // SAFETY: `#[serial]`; no other thread reads the environment here.
    unsafe {
        std::env::set_var("TUG_DATA_DIR", data.path());
    }
    let paths = tugcore::instance::Paths::from_env();
    let project = tempfile::tempdir().unwrap();
    let root = project.path();

    let (mut sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store();
    let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
    sup.session_ledger = Some(Arc::clone(&ledger));
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "sess-a",
            "ws-test",
            &root.to_string_lossy(),
            "card-1",
            1_000,
            "line-sess-a",
            None,
        )
        .unwrap();
    ledger
        .set_arc_binding("sess-a", Some(("tugarc/demo#1", "demo")))
        .unwrap();
    append_arc_start(&paths, root, "demo", ".tug/arcs/demo/brief.md").unwrap();

    let switch = || switch_payload("card-1", "sess-b", "sess-a");
    let err = sup
        .handle_control("spawn_session", &switch(), 10)
        .await
        .expect_error();
    assert_eq!(err, ControlError::SwitchOnArc);
    assert!(
        !sup.ledger
            .lock()
            .await
            .contains_key(&TugSessionId::new("sess-b")),
        "a refused switch seats nothing"
    );

    append_arc_stop(
        &paths,
        root,
        "demo",
        ArcStage::Devise,
        ArcStopReason::StoppedByUser,
    )
    .unwrap();
    sup.handle_control("spawn_session", &switch(), 10)
        .await
        .expect_handled_with("a card whose arc has stopped may move");
}

// ---- the pay-per-token gate on session open ([B08]) ----

/// A Console-profile login, as the gate's seam would report one.
fn a_paid_login(identity: &str) -> crate::feeds::claude_auth::PaidLogin {
    crate::feeds::claude_auth::PaidLogin {
        identity: identity.to_string(),
        login_source: "console_profile",
        api_key_source: None,
        org_name: Some("Example Org".to_string()),
        profile_name: Some("default".to_string()),
        from_project: false,
    }
}

/// Wire a gate that answers `login` for every project and reads its
/// confirmation from `confirmed`, which the test moves.
fn gate_on(
    sup: &mut AgentSupervisor,
    login: Option<crate::feeds::claude_auth::PaidLogin>,
    confirmed: Arc<std::sync::Mutex<Option<String>>>,
) {
    sup.set_paid_login_gate(PaidLoginGate {
        login: Arc::new(move |_dir| {
            let login = login.clone();
            Box::pin(async move { login })
        }),
        confirmed: Arc::new(move || confirmed.lock().unwrap().clone()),
    });
}

#[tokio::test]
async fn a_session_on_an_unconfirmed_paid_login_is_refused_before_anything_starts() {
    let (mut sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store();
    let confirmed = Arc::new(std::sync::Mutex::new(None));
    gate_on(
        &mut sup,
        Some(a_paid_login("console_profile:default:org")),
        confirmed.clone(),
    );

    let err = sup
        .handle_control("spawn_session", &spawn_payload("card-1", "sess-1"), 10)
        .await
        .expect_error();
    assert_eq!(
        err,
        ControlError::PaidLoginUnconfirmed {
            login: Box::new(a_paid_login("console_profile:default:org")),
        }
    );
    assert!(
        sup.ledger.lock().await.is_empty(),
        "a refused session leaves nothing in the ledger"
    );

    // Confirming that login opens the session.
    *confirmed.lock().unwrap() = Some("console_profile:default:org".to_string());
    sup.handle_control("spawn_session", &spawn_payload("card-1", "sess-1"), 10)
        .await
        .expect_handled_with("a confirmed paid login opens the session");
}

#[tokio::test]
async fn a_changed_paid_login_asks_again() {
    let (mut sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store();
    let confirmed = Arc::new(std::sync::Mutex::new(Some(
        "console_profile:default:org".to_string(),
    )));
    gate_on(
        &mut sup,
        Some(a_paid_login("console_profile:work:org-2")),
        confirmed,
    );
    let err = sup
        .handle_control("spawn_session", &spawn_payload("card-1", "sess-1"), 10)
        .await
        .expect_error();
    assert!(matches!(err, ControlError::PaidLoginUnconfirmed { .. }));
}

#[tokio::test]
async fn a_subscription_session_and_a_reconnect_pass_the_gate() {
    // No paid login: the gate passes without asking.
    let (mut sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store();
    gate_on(&mut sup, None, Arc::new(std::sync::Mutex::new(None)));
    sup.handle_control("spawn_session", &spawn_payload("card-1", "sess-1"), 10)
        .await
        .expect_handled_with("a subscription session opens as before");

    // A session this process already runs is a reconnect, which starts no
    // new subprocess, so an unconfirmed login does not take it away.
    let (mut sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store();
    preload_entry_in_state(&sup, &TugSessionId::new("sess-1"), SpawnState::Live).await;
    gate_on(
        &mut sup,
        Some(a_paid_login("console_profile:default:org")),
        Arc::new(std::sync::Mutex::new(None)),
    );
    sup.handle_control("spawn_session", &spawn_payload("card-1", "sess-1"), 10)
        .await
        .expect_handled_with("a reconnect passes the gate");
}

// ---- `/clear`: a fresh spawn on a card that has a session (kocienda/tug#179) ----
//
// A `/clear` names nothing it leaves: it is a plain `mode=new` spawn, and the
// card's one-session rule closes what it held.

async fn holds(sup: &AgentSupervisor, id: &str) -> bool {
    sup.ledger.lock().await.contains_key(&TugSessionId::new(id))
}

/// A `/clear` is one spawn: the session the card held is closed once the new
/// one is acknowledged, and the new one is spared the card-wide sweep.
#[tokio::test]
async fn a_clear_closes_the_session_the_card_held_and_keeps_the_new_one() {
    let (sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store();

    sup.handle_control("spawn_session", &spawn_payload("card-1", "old"), 10)
        .await
        .expect_handled();
    sup.handle_control("spawn_session", &spawn_payload("card-1", "new"), 10)
        .await
        .expect_handled();

    assert!(!holds(&sup, "old").await, "the replaced session is closed");
    assert!(
        holds(&sup, "new").await,
        "the session the card was moved onto survives, so its next prompt is not `session_unknown`"
    );
    let live = sup.ledger.lock().await;
    let entry = live
        .get(&TugSessionId::new("new"))
        .expect("entry")
        .lock()
        .await;
    assert_ne!(entry.spawn_state, SpawnState::Closed);
    assert_eq!(entry.card_id.as_deref(), Some("card-1"));
}

/// **The shape `/clear` used to send, and why it must not.** A
/// `close_session` is resolved to the card, so one sent beside the spawn
/// takes the new session down with the old. This is the card-wide rule
/// ([B04]) doing its job; the swap has to be the spawn's, never the deck's.
#[tokio::test]
async fn a_close_sent_beside_a_spawn_takes_the_new_session_too() {
    let (sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store();

    sup.handle_control("spawn_session", &spawn_payload("card-1", "old"), 10)
        .await
        .expect_handled();
    sup.handle_control("spawn_session", &spawn_payload("card-1", "new"), 10)
        .await
        .expect_handled();
    sup.handle_control("close_session", &close_payload("card-1", "old"), 10)
        .await
        .expect_handled();

    assert!(
        sup.ledger.lock().await.is_empty(),
        "a close from the deck closes every bridge the card holds"
    );
}

/// A refused spawn closes nothing: the card stays on the session it had. The
/// refusal here is the rate bucket, which a swap is not spared.
#[tokio::test]
async fn a_refused_clear_leaves_the_card_on_its_session() {
    let config = AgentSupervisorConfig {
        max_concurrent_sessions: 64,
        max_spawns_per_minute: 1,
        ..Default::default()
    };
    let (sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store_config(config);
    sup.handle_control("spawn_session", &spawn_payload("card-1", "old"), 10)
        .await
        .expect_handled();
    hold_live(&sup, "old", "card-1").await;

    let err = sup
        .handle_control("spawn_session", &spawn_payload("card-1", "new"), 10)
        .await
        .expect_error();
    assert_eq!(
        err,
        ControlError::CapExceeded {
            reason: "spawn_rate_limited"
        }
    );
    assert!(
        holds(&sup, "old").await,
        "the session is still there to prompt"
    );
    assert!(!holds(&sup, "new").await);
}

/// The rule is the card's: another card's conversation is never closed.
#[tokio::test]
async fn a_clear_leaves_another_cards_session_open() {
    let (sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store();

    sup.handle_control("spawn_session", &spawn_payload("card-2", "theirs"), 10)
        .await
        .expect_handled();
    sup.handle_control("spawn_session", &spawn_payload("card-1", "new"), 10)
        .await
        .expect_handled();

    assert!(holds(&sup, "theirs").await, "card-2 is still sitting on it");
    assert!(holds(&sup, "new").await);
}

/// A reconnect re-sends the spawn after the swap has happened: the session
/// the card left is already gone, and nothing else is closed.
#[tokio::test]
async fn a_clear_sent_twice_closes_nothing_the_second_time() {
    let (sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store();

    sup.handle_control("spawn_session", &spawn_payload("card-1", "old"), 10)
        .await
        .expect_handled();
    for _ in 0..2 {
        sup.handle_control("spawn_session", &spawn_payload("card-1", "new"), 10)
            .await
            .expect_handled();
    }

    assert!(holds(&sup, "new").await);
    assert_eq!(sup.ledger.lock().await.len(), 1);
}

// ---- One session per card ----

/// The sessions the ledger holds for `card_id`, in no particular order.
async fn sessions_on_card(sup: &AgentSupervisor, card_id: &str) -> Vec<String> {
    let live = sup.ledger.lock().await;
    let mut held = Vec::new();
    for (id, entry) in live.iter() {
        if entry.lock().await.card_id.as_deref() == Some(card_id) {
            held.push(id.as_str().to_string());
        }
    }
    held
}

/// The Resume sheet's "New session" row on a card that already has one: a
/// plain `mode=new` spawn that names nothing it leaves. The card holds the
/// new session and nothing else once the spawn is acknowledged.
#[tokio::test]
async fn a_new_session_from_the_resume_sheet_leaves_the_card_one_session() {
    let (sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store();

    sup.handle_control("spawn_session", &spawn_payload("card-1", "old"), 10)
        .await
        .expect_handled();
    sup.handle_control("spawn_session", &spawn_payload("card-1", "new"), 10)
        .await
        .expect_handled();

    assert_eq!(
        sessions_on_card(&sup, "card-1").await,
        vec!["new".to_string()],
        "the card holds the session it moved onto and nothing else"
    );
}

// ---- A swap at the session cap ----

/// Mark `id` live on `card_id`, the state a card's running session is in.
async fn hold_live(sup: &AgentSupervisor, id: &str, card_id: &str) {
    let entry_arc = sup
        .ledger
        .lock()
        .await
        .get(&TugSessionId::new(id))
        .cloned()
        .expect("entry");
    let mut entry = entry_arc.lock().await;
    entry.card_id = Some(card_id.to_string());
    entry.spawn_state = SpawnState::Live;
}

/// A supervisor whose one session slot is taken by `old`, live on `card-1`.
async fn a_card_at_the_cap() -> AgentSupervisor {
    let config = AgentSupervisorConfig {
        max_concurrent_sessions: 1,
        max_spawns_per_minute: 100,
        ..Default::default()
    };
    let (sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store_config(config);
    sup.handle_control("spawn_session", &spawn_payload("card-1", "old"), 10)
        .await
        .expect_handled();
    hold_live(&sup, "old", "card-1").await;
    sup
}

/// A `/clear` at the cap leaves the count where it was, so it is admitted.
#[tokio::test]
async fn a_clear_at_the_cap_is_admitted() {
    let sup = a_card_at_the_cap().await;
    sup.handle_control("spawn_session", &spawn_payload("card-1", "new"), 10)
        .await
        .expect_handled();
    assert_eq!(
        sessions_on_card(&sup, "card-1").await,
        vec!["new".to_string()]
    );
}

/// So is a `/cd`, which forks the session it leaves and then closes it.
#[tokio::test]
async fn a_directory_change_at_the_cap_is_admitted() {
    let sup = a_card_at_the_cap().await;
    sup.handle_control(
        "spawn_session",
        &relocate_payload("card-1", "moved", test_project_dir(), "old"),
        10,
    )
    .await
    .expect_handled();
    assert_eq!(
        sessions_on_card(&sup, "card-1").await,
        vec!["moved".to_string()]
    );
}

/// And a Resume-sheet pick of another conversation.
#[tokio::test]
async fn a_resume_pick_at_the_cap_is_admitted() {
    let sup = a_card_at_the_cap().await;
    sup.handle_control("spawn_session", &resume_payload("card-1", "picked"), 10)
        .await
        .expect_handled();
    assert_eq!(
        sessions_on_card(&sup, "card-1").await,
        vec!["picked".to_string()]
    );
}

/// A card that holds nothing has nothing to give back: it is still refused.
#[tokio::test]
async fn a_fresh_card_at_the_cap_is_refused() {
    let sup = a_card_at_the_cap().await;
    let err = sup
        .handle_control("spawn_session", &spawn_payload("card-2", "new"), 10)
        .await
        .expect_error();
    assert_eq!(
        err,
        ControlError::CapExceeded {
            reason: "concurrent_session_cap_exceeded"
        }
    );
    assert!(holds(&sup, "old").await, "card-1's session is untouched");
}

// ---- Every door leaves the card one session ----

/// A `/cd` forks the session it leaves into the new directory, then closes it.
#[tokio::test]
async fn a_directory_change_leaves_the_card_one_session() {
    let (sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store();
    sup.handle_control("spawn_session", &spawn_payload("card-1", "old"), 10)
        .await
        .expect_handled();
    sup.handle_control(
        "spawn_session",
        &relocate_payload("card-1", "moved", test_project_dir(), "old"),
        10,
    )
    .await
    .expect_handled();
    assert_eq!(
        sessions_on_card(&sup, "card-1").await,
        vec!["moved".to_string()]
    );
}

/// A Resume-sheet pick of another conversation, on a line of its own.
#[tokio::test]
async fn a_resume_of_another_line_leaves_the_card_one_session() {
    let (sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store();
    sup.handle_control("spawn_session", &spawn_payload("card-1", "old"), 10)
        .await
        .expect_handled();
    sup.handle_control("spawn_session", &resume_payload("card-1", "picked"), 10)
        .await
        .expect_handled();
    assert_eq!(
        sessions_on_card(&sup, "card-1").await,
        vec!["picked".to_string()]
    );
}

/// A resume of an earlier segment of the line the card is on: the tip it
/// leaves goes, and the card holds the segment it asked for.
#[tokio::test]
async fn a_resume_of_the_same_line_leaves_the_card_one_session() {
    let (mut sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store();
    let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
    sup.session_ledger = Some(Arc::clone(&ledger));
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "root",
            "ws",
            "/proj",
            "card-1",
            1_000,
            "line-1",
            None,
        )
        .expect("the root segment");
    ledger.mark_closed("root").expect("closed");
    sup.handle_control(
        "spawn_session",
        &spawn_payload_on_line("card-1", "tip", "line-1"),
        10,
    )
    .await
    .expect_handled();
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "tip",
            "ws",
            "/proj",
            "card-1",
            2_000,
            "line-1",
            None,
        )
        .expect("the tip segment");

    sup.handle_control("spawn_session", &resume_payload("card-1", "root"), 10)
        .await
        .expect_handled();
    assert_eq!(
        sessions_on_card(&sup, "card-1").await,
        vec!["root".to_string()]
    );
}

/// A resume of the session the card already holds is not a swap: the card is
/// where it was, and the rule that closes every other session spares the one
/// the spawn names. From #181, which pinned it while the sheet still named
/// what it left.
#[tokio::test]
async fn a_resume_of_the_session_the_card_holds_closes_nothing() {
    let (sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store();

    sup.handle_control("spawn_session", &spawn_payload("card-1", "old"), 10)
        .await
        .expect_handled();
    sup.handle_control("spawn_session", &resume_payload("card-1", "old"), 10)
        .await
        .expect_handled();

    assert_eq!(
        sessions_on_card(&sup, "card-1").await,
        vec!["old".to_string()]
    );
    assert_eq!(sup.ledger.lock().await.len(), 1);
    let live = sup.ledger.lock().await;
    let entry = live
        .get(&TugSessionId::new("old"))
        .expect("entry")
        .lock()
        .await;
    assert_ne!(entry.spawn_state, SpawnState::Closed);
}

/// After a restart the supervisor holds an idle entry for every row that ever
/// carried a card's id, closed rows included. Those are the card's history,
/// not sessions it is leaving: a card restoring its session drops them and
/// leaves their lines alone. Here an old conversation of card-1's has gone on
/// under card-2, and card-1's restore must not close card-2's live row.
#[tokio::test]
async fn a_restore_leaves_a_line_the_card_once_had_to_the_card_that_has_it_now() {
    let (mut sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store();
    let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
    sup.session_ledger = Some(Arc::clone(&ledger));
    let dir = test_project_dir();
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "once-mine",
            "ws",
            dir,
            "card-1",
            1_000,
            "line-shared",
            None,
        )
        .expect("the segment card-1 had");
    ledger.mark_closed("once-mine").expect("closed");
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "theirs",
            "ws",
            dir,
            "card-2",
            2_000,
            "line-shared",
            None,
        )
        .expect("the segment card-2 has");
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "mine",
            "ws",
            dir,
            "card-1",
            3_000,
            "line-mine",
            None,
        )
        .expect("the session card-1 is on");
    sup.rebind_from_ledger().await.expect("rebound");

    sup.handle_control("spawn_session", &resume_payload("card-1", "mine"), 10)
        .await
        .expect_handled();

    assert_eq!(
        sessions_on_card(&sup, "card-1").await,
        vec!["mine".to_string()]
    );
    assert!(
        holds(&sup, "theirs").await,
        "card-2 still holds its session"
    );
    let theirs = ledger.get("theirs").unwrap().expect("card-2's row");
    assert!(
        matches!(theirs.state, crate::session_ledger::SessionState::Live),
        "card-2's row was closed by card-1's restore"
    );
}

/// A spawn refused before it is acknowledged closes nothing, whatever the
/// refusal: here the directory it names is not there.
#[tokio::test]
async fn a_spawn_refused_for_its_directory_closes_nothing() {
    let (sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store();
    sup.handle_control("spawn_session", &spawn_payload("card-1", "old"), 10)
        .await
        .expect_handled();
    sup.handle_control(
        "spawn_session",
        &spawn_payload_in("card-1", "new", "/no/such/directory/for/this/test"),
        10,
    )
    .await
    .expect_error();
    assert_eq!(
        sessions_on_card(&sup, "card-1").await,
        vec!["old".to_string()]
    );
}

/// A background owner's sessions are no card's, so a card's spawn leaves
/// them running.
#[tokio::test]
async fn a_background_owners_session_survives_a_cards_spawn() {
    let (sup, _state_rx, _meta_rx, _control_rx) = make_supervisor_with_store();
    let background = sup
        .spawn_headless_session("tugedit", Path::new(test_project_dir()), None, None)
        .await
        .expect("headless spawn succeeds");
    sup.handle_control("spawn_session", &spawn_payload("card-1", "old"), 10)
        .await
        .expect_handled();
    sup.handle_control("spawn_session", &spawn_payload("card-1", "new"), 10)
        .await
        .expect_handled();

    assert!(sup.ledger.lock().await.contains_key(&background));
    assert_eq!(
        sessions_on_card(&sup, "card-1").await,
        vec!["new".to_string()]
    );
}

// ---- The recorded line of a session is the one it is on ----

/// Every spawn hands back a child that has said `script`, then stays up.
struct ScriptedSpawner {
    script: &'static str,
}

impl ChildSpawner for ScriptedSpawner {
    fn spawn_child(&self, _request: crate::feeds::agent_bridge::SpawnRequest) -> SpawnFuture {
        use tokio::io::AsyncWriteExt;
        let script = self.script;
        Box::pin(async move {
            let (bridge_stdin, child_stdin) = tokio::io::duplex(1 << 16);
            let (mut child_stdout, bridge_stdout) = tokio::io::duplex(1 << 16);
            child_stdout.write_all(script.as_bytes()).await?;
            Ok(SessionChild {
                stdin: Box::new(bridge_stdin),
                stdout: Box::new(bridge_stdout),
                pid: None,
                // Both far ends stay open, so the child neither closes its
                // output nor refuses the handshake.
                _keepalive: Box::new((child_stdin, child_stdout)),
                stderr_tail: Arc::new(parking_lot::Mutex::new(std::collections::VecDeque::new())),
            })
        })
    }
}

/// A session nothing was typed in, as an app restart finds it: recorded on
/// `line-1` for `card-1`, and bound from its row.
async fn a_restart_before_the_first_prompt(sup: &AgentSupervisor, ledger: &SessionLedger) {
    a_restart_on(tugcore::engine::Engine::default(), sup, ledger).await;
}

async fn a_restart_on(
    engine: tugcore::engine::Engine,
    sup: &AgentSupervisor,
    ledger: &SessionLedger,
) {
    ledger
        .record_spawn(
            engine,
            "root",
            test_project_dir(),
            test_project_dir(),
            "card-1",
            crate::session_ledger::now_millis(),
            "line-1",
            None,
        )
        .expect("record_spawn");
    assert_eq!(sup.rebind_from_ledger().await.expect("rebound"), 1);
}

async fn line_in_memory(sup: &AgentSupervisor, id: &str) -> Option<String> {
    let live = sup.ledger.lock().await;
    let entry = live
        .get(&TugSessionId::new(id))
        .expect("entry")
        .lock()
        .await;
    entry.line_id.clone()
}

/// A card comes back after the restart and spawns its session again as `new`,
/// naming a line it made up. The session's row says which line it is on, and
/// the name the card sent does not replace it.
#[tokio::test]
async fn a_spawn_naming_another_line_keeps_the_recorded_one() {
    let (sup, _meta_rx, ledger) = make_supervisor_with_real_ledger();
    a_restart_before_the_first_prompt(&sup, &ledger).await;

    sup.handle_control(
        "spawn_session",
        &spawn_payload_on_line("card-1", "root", "line-2"),
        10,
    )
    .await
    .expect_handled();

    assert_eq!(ledger.line_of("root").as_deref(), Some("line-1"));
    assert_eq!(
        line_in_memory(&sup, "root").await.as_deref(),
        Some("line-1"),
        "the server's memory names the line the session is recorded on"
    );
}

/// A session the ledger has never seen is a conversation beginning, on the
/// line its page named.
#[tokio::test]
async fn a_session_the_ledger_does_not_know_starts_on_the_line_its_page_names() {
    let (sup, _meta_rx, ledger) = make_supervisor_with_real_ledger();
    assert_eq!(ledger.line_of("root"), None);

    sup.handle_control(
        "spawn_session",
        &spawn_payload_on_line("card-1", "root", "line-new"),
        10,
    )
    .await
    .expect_handled();

    assert_eq!(
        line_in_memory(&sup, "root").await.as_deref(),
        Some("line-new")
    );
}

/// A bridge that began a new conversation is still addressed by its first id,
/// whose row names the line it left. A spawn of that address stays on the line
/// the bridge is running.
#[tokio::test]
async fn a_spawn_of_a_bridge_that_began_another_conversation_stays_on_its_line() {
    let (sup, _meta_rx, ledger) = make_supervisor_with_real_ledger();
    a_restart_before_the_first_prompt(&sup, &ledger).await;
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            "next",
            test_project_dir(),
            test_project_dir(),
            "card-1",
            crate::session_ledger::now_millis(),
            "line-next",
            None,
        )
        .expect("the conversation the bridge went on to");
    {
        let live = sup.ledger.lock().await;
        let mut entry = live
            .get(&TugSessionId::new("root"))
            .expect("entry")
            .lock()
            .await;
        entry.engine_session_id = Some("next".to_string());
        entry.line_id = Some("line-next".to_string());
        entry.spawn_state = SpawnState::Live;
    }

    sup.handle_control("spawn_session", &resume_payload("card-1", "root"), 10)
        .await
        .expect_handled();

    assert_eq!(
        line_in_memory(&sup, "root").await.as_deref(),
        Some("line-next")
    );
}

/// `root` restarted before its first prompt on `engine`, then `spawn` sent to
/// a server whose child says `script`. Answers the ledger, once the bridge has
/// said that the card's seat moved to `seat`.
async fn seated_after_a_restart(
    engine: tugcore::engine::Engine,
    script: &'static str,
    spawn: &[u8],
    seat: &str,
) -> Arc<SessionLedger> {
    let (state_tx, _state_rx) = broadcast::channel(512);
    let (meta_tx, _meta_rx) = broadcast::channel(32);
    let (code_tx, _code_rx) = broadcast::channel(32);
    let (control_tx, mut control_rx) = broadcast::channel(512);
    let ledger = Arc::new(SessionLedger::open_in_memory().expect("ledger open"));
    let recorder: Arc<dyn SessionsRecorder> =
        Arc::new(LedgerSessionsRecorder::new(Arc::clone(&ledger)));
    let factory: SpawnerFactory =
        Arc::new(move || Arc::new(ScriptedSpawner { script }) as Arc<dyn ChildSpawner>);
    let (mut sup, mut register_rx) = AgentSupervisor::new_with_ledger(
        SessionScopedFeed::from_sender(FeedId::SESSION_STATE, state_tx, LagPolicy::Warn),
        SessionScopedFeed::from_sender(FeedId::SESSION_SIDEBAND, meta_tx, LagPolicy::Warn),
        SessionScopedFeed::from_sender(FeedId::CODE_OUTPUT, code_tx, LagPolicy::Warn),
        SessionScopedFeed::new(FeedId::ACTIVITY, 64, LagPolicy::Warn),
        control_tx,
        recorder,
        Some(Arc::clone(&ledger)),
        factory,
        AgentSupervisorConfig::default(),
        Arc::new(WorkspaceRegistry::new_for_test()),
        CancellationToken::new(),
        SupervisorDeps::default(),
    );
    sup.auth_probe = AuthProbe::Fixed(crate::feeds::agent_bridge::Readiness::Ready);
    // The registrations are held, not dropped, so the bridge's output has a
    // reader for as long as the test runs.
    tokio::spawn(async move {
        let mut held = Vec::new();
        while let Some(registration) = register_rx.recv().await {
            held.push(registration);
        }
    });
    a_restart_on(engine, &sup, &ledger).await;

    sup.handle_control("spawn_session", spawn, 10)
        .await
        .expect_handled();

    // The bridge says the card's seat moved once the segment's row is written.
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let frame = control_rx.recv().await.expect("the control feed is open");
            let said: serde_json::Value =
                serde_json::from_slice(&frame.payload).unwrap_or_default();
            if said["action"] == "session_line_seated" && said.to_string().contains(seat) {
                break;
            }
        }
    })
    .await
    .expect("the segment was seated within 5s");
    ledger
}

/// And the arc stage that follows such a spawn is recorded on the line of the
/// session it rotates away from.
#[tokio::test]
async fn a_stage_after_a_spawn_naming_another_line_joins_the_recorded_one() {
    let ledger = seated_after_a_restart(
        tugcore::engine::Engine::Claude,
        concat!(
            r#"{"type":"protocol_ack","version":1}"#,
            "\n",
            r#"{"type":"session_init","session_id":"root"}"#,
            "\n",
            r#"{"type":"session_segment","kind":"rotation","parentSessionId":"root","newSessionId":"stage-1","stage":"implement","ipc_version":2}"#,
            "\n",
            r#"{"type":"session_init","session_id":"stage-1"}"#,
            "\n",
        ),
        &spawn_payload_on_line("card-1", "root", "line-2"),
        "stage-1",
    )
    .await;
    assert_eq!(
        ledger.line_of("stage-1").as_deref(),
        Some("line-1"),
        "the stage is another segment of the line its parent is recorded on"
    );
}

#[tokio::test]
async fn a_rewind_after_a_spawn_naming_another_line_joins_the_recorded_one() {
    let ledger = seated_after_a_restart(
        tugcore::engine::Engine::Claude,
        concat!(
            r#"{"type":"protocol_ack","version":1}"#,
            "\n",
            r#"{"type":"session_init","session_id":"root"}"#,
            "\n",
            r#"{"type":"session_segment","kind":"rewind","parentSessionId":"root","newSessionId":"rewound","forkPoint":"prompt-uuid","ipc_version":2}"#,
            "\n",
            r#"{"type":"session_init","session_id":"rewound"}"#,
            "\n",
        ),
        &spawn_payload_on_line("card-1", "root", "line-2"),
        "rewound",
    )
    .await;
    assert_eq!(ledger.line_of("rewound").as_deref(), Some("line-1"));
}

#[tokio::test]
async fn a_fork_after_a_spawn_naming_another_line_joins_the_recorded_one() {
    let ledger = seated_after_a_restart(
        tugcore::engine::Engine::Claude,
        concat!(
            r#"{"type":"protocol_ack","version":1}"#,
            "\n",
            r#"{"type":"session_init","session_id":"root"}"#,
            "\n",
            r#"{"type":"session_segment","kind":"fork","parentSessionId":"root","newSessionId":"forked","ipc_version":2}"#,
            "\n",
            r#"{"type":"session_init","session_id":"forked"}"#,
            "\n",
        ),
        &spawn_payload_on_line("card-1", "root", "line-2"),
        "forked",
    )
    .await;
    assert_eq!(ledger.line_of("forked").as_deref(), Some("line-1"));
}

/// Codex keeps nothing of a thread with no turn in it, so the session comes
/// back under a new thread id that nothing announced.
#[tokio::test]
async fn an_empty_codex_session_back_under_a_new_thread_stays_on_its_line() {
    let ledger = seated_after_a_restart(
        tugcore::engine::Engine::Codex,
        concat!(
            r#"{"type":"protocol_ack","version":1}"#,
            "\n",
            r#"{"type":"session_init","session_id":"thread-2"}"#,
            "\n",
        ),
        &spawn_payload_on_line("card-1", "root", "line-2"),
        "thread-2",
    )
    .await;
    assert_eq!(ledger.line_of("thread-2").as_deref(), Some("line-1"));
}

/// The session a switch opens is one the ledger has never seen, and it is
/// still not a conversation beginning: it goes on with the one it leaves.
#[tokio::test]
async fn an_engine_switch_naming_another_line_joins_the_one_it_leaves() {
    let mut switch: serde_json::Value =
        serde_json::from_slice(&switch_payload("card-1", "switched", "root")).unwrap();
    switch["line_id"] = "line-2".into();
    let ledger = seated_after_a_restart(
        tugcore::engine::Engine::Claude,
        concat!(
            r#"{"type":"protocol_ack","version":1}"#,
            "\n",
            r#"{"type":"session_init","session_id":"thread-1"}"#,
            "\n",
        ),
        &serde_json::to_vec(&switch).unwrap(),
        "thread-1",
    )
    .await;
    assert_eq!(ledger.line_of("thread-1").as_deref(), Some("line-1"));
}

/// A move to another directory is the one spawn from a known session that
/// begins a line, and the page names it.
#[tokio::test]
async fn a_move_to_another_directory_after_a_restart_starts_its_own_line() {
    let elsewhere = tempfile::tempdir().unwrap();
    let ledger = seated_after_a_restart(
        tugcore::engine::Engine::Codex,
        concat!(
            r#"{"type":"protocol_ack","version":1}"#,
            "\n",
            r#"{"type":"session_segment","kind":"relocate","parentSessionId":"root","newSessionId":"thread-b","ipc_version":2}"#,
            "\n",
            r#"{"type":"session_init","session_id":"thread-b"}"#,
            "\n",
        ),
        &relocate_payload("card-1", "moved", &elsewhere.path().to_string_lossy(), "root"),
        "thread-b",
    )
    .await;
    assert_eq!(ledger.line_of("thread-b").as_deref(), Some("line-moved"));
    assert_eq!(ledger.line_of("root").as_deref(), Some("line-1"));
}
